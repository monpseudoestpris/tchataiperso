"""Module Sprout : collecte, cache local et normalisation des actualités générales & macro EODHD
pour Le Journal de la Bourse (`finance_journal.py`).

Invariants :
- Zéro migration DB : réutilise `finance_raw_snapshots` dans `finance_warehouse.db` sous
  `__EODHD_MARKET_NEWS__` et `__EODHD_MACRO_NEWS__` (`snapshot_type="news"`, `provider="eodhd"`).
- Mode Hors-Ligne `Local-DB-First` : 0 appel réseau sortant, lecture exclusive du cache SQLite.
- Zéro-écrasement : si EODHD échoue ou renvoie vide lors d'un refresh, conserve le cache précédent.
"""

from __future__ import annotations

import asyncio
import datetime
import logging
import re
import unicodedata
from pathlib import Path
from typing import Any

from .config import Settings
from .finance_news import fetch_eodhd_market_news, merge_stored_news_items
from .finance_warehouse import get_snapshot, save_snapshot, warehouse_db_path
from .offline_mode import is_offline_mode

_logger = logging.getLogger("uvicorn.error")

EODHD_MARKET_NEWS_SYMBOL = "__EODHD_MARKET_NEWS__"
EODHD_MACRO_NEWS_SYMBOL = "__EODHD_MACRO_NEWS__"
EODHD_MACRO_TOPIC = "economy"
_MARKET_NEWS_CACHE_TTL_SEC = 3 * 3600.0

_VALID_TICKER_RE = re.compile(r"^[A-Z0-9][A-Z0-9._-]{0,19}$")

_NON_EQUITY_HOLDING_RE = re.compile(
    r"\b("
    r"livret(?:\s+[a-z0-9]+)?|ldds|lep|pel|cel|"
    r"fonds?\s+(?:en\s+)?euros?|"
    r"compte\s+(?:bancaire|courant|individuel|especes?|titres?)|"
    r"comte\s+banque|"
    r"liquidites?|especes?|assurance[\s-]vie|epargne"
    r")\b",
    re.IGNORECASE,
)

_HOLDING_PREFIX_RE = re.compile(
    r"^(?:actions?|titres?|stocks?|shares?)\s+",
    re.IGNORECASE,
)

_LEGAL_AND_GENERIC_WORDS = {
    "se", "sa", "sas", "sarl", "spa", "nv", "ag", "plc", "ltd", "limited", "inc",
    "incorporated", "corp", "corporation", "co", "company", "group", "groupe",
    "holding", "holdings", "international", "intl", "global", "technologies",
    "technology", "systems", "solutions", "industries", "industrial", "services",
    "partners", "capital", "financial", "energy", "energies", "ep", "etf",
    "ucits", "acc", "dist", "eur", "usd", "hedged", "action", "actions",
    "the", "and", "for", "with", "from", "des", "les", "une", "pour", "sur",
    "par", "france", "europe", "world", "msci", "stoxx", "nasdaq", "sp500",
}


def _fold_ascii(text: str) -> str:
    return "".join(
        ch for ch in unicodedata.normalize("NFKD", text or "") if not unicodedata.combining(ch)
    ).lower()


def is_non_equity_journal_holding(
    symbol: str,
    name: str = "",
    asset_type: str = "",
) -> bool:
    """Retourne True pour les lignes non-boursières (livrets, fonds euros, comptes, `.EUFUND`)."""
    sym_up = (symbol or "").strip().upper()
    atype = (asset_type or "").strip().lower()
    if not sym_up or sym_up.startswith("CASH") or sym_up.startswith("MANUAL:"):
        return True
    if atype in {"other", "fund", "cash", "savings", "bond", "real_estate"}:
        return True
    if sym_up.endswith(".EUFUND"):
        return True
    combined = _fold_ascii(f"{symbol} {name}")
    return bool(_NON_EQUITY_HOLDING_RE.search(combined))


def resolve_holding_journal_symbol(
    conn: Any,
    raw_sym: str,
    name: str = "",
    *,
    eod_ticker: str = "",
    yahoo_symbol: str = "",
    isin: str = "",
) -> tuple[str, str] | None:
    """Résout un symbole de portefeuille/watchlist vers un ticker boursier exploitable.

    Gère notamment les libellés manuels avec espaces (ex. `"ACTION APPLE INC"` -> `"AAPL.US"`).
    Retourne `None` si le libellé n'est pas un ticker valide et ne correspond à aucun titre en base.
    """
    clean_eod = (eod_ticker or "").strip().upper()
    clean_sym = (raw_sym or "").strip().upper()
    clean_yahoo = (yahoo_symbol or "").strip().upper()
    clean_isin = (isin or "").strip().upper()
    clean_name = (name or raw_sym or "").strip()[:120]

    if clean_eod and _VALID_TICKER_RE.match(clean_eod) and not clean_eod.endswith(".EUFUND"):
        return clean_eod, clean_name or clean_eod

    if clean_sym and _VALID_TICKER_RE.match(clean_sym) and not clean_sym.endswith(".EUFUND"):
        return clean_sym, clean_name or clean_sym

    if clean_yahoo and _VALID_TICKER_RE.match(clean_yahoo) and not clean_yahoo.endswith(".EUFUND"):
        return clean_yahoo, clean_name or clean_yahoo

    if conn is None:
        return None

    # 1) Résolution par ISIN si disponible
    if clean_isin and len(clean_isin) >= 10:
        try:
            row = conn.execute(
                """
                SELECT eod_ticker, name FROM finance_exchange_symbols
                WHERE UPPER(COALESCE(isin, '')) = ? AND exchange_code != 'EUFUND'
                ORDER BY CASE WHEN exchange_code IN ('US','PA','DE','L','AS','SW') THEN 0 ELSE 1 END
                LIMIT 1
                """,
                (clean_isin,),
            ).fetchone()
            if row and row["eod_ticker"]:
                return str(row["eod_ticker"]).upper(), str(row["name"] or clean_name)[:120]
        except Exception:
            pass

    # 2) Résolution par nom nettoyé (ex. "ACTION APPLE INC" -> "APPLE INC" -> "APPLE")
    candidates: list[str] = []
    for raw_label in (clean_name, clean_sym):
        stripped = _HOLDING_PREFIX_RE.sub("", (raw_label or "").strip()).strip()
        stripped = " ".join(stripped.split())
        if len(stripped) >= 3 and stripped.upper() not in candidates:
            candidates.append(stripped.upper())
        # Variante sans suffixe juridique (INC, SE, SA...)
        words = [w for w in re.findall(r"[A-Za-z0-9]+", stripped) if w.lower() not in _LEGAL_AND_GENERIC_WORDS]
        short_name = " ".join(words).upper()
        if len(short_name) >= 3 and short_name not in candidates:
            candidates.append(short_name)

    for cand in candidates:
        cand_no_dot = cand.replace(".", "").strip()
        like_prefix = f"{cand_no_dot}%"
        try:
            row = conn.execute(
                """
                SELECT symbol, COALESCE(NULLIF(long_name, ''), NULLIF(short_name, ''), symbol) AS display_name
                FROM finance_instruments
                WHERE (
                    REPLACE(UPPER(COALESCE(long_name, '')), '.', '') = ?
                    OR REPLACE(UPPER(COALESCE(short_name, '')), '.', '') = ?
                    OR REPLACE(UPPER(COALESCE(long_name, '')), '.', '') LIKE ?
                    OR REPLACE(UPPER(COALESCE(short_name, '')), '.', '') LIKE ?
                )
                  AND UPPER(symbol) NOT LIKE '%.EUFUND'
                ORDER BY
                    CASE
                        WHEN REPLACE(UPPER(COALESCE(long_name, '')), '.', '') = ?
                          OR REPLACE(UPPER(COALESCE(short_name, '')), '.', '') = ? THEN 0
                        ELSE 1
                    END,
                    CASE
                        WHEN UPPER(symbol) LIKE '%.US' THEN 0
                        WHEN UPPER(symbol) LIKE '%.PA' THEN 1
                        WHEN UPPER(symbol) LIKE '%.DE' OR UPPER(symbol) LIKE '%.AS' OR UPPER(symbol) LIKE '%.SW' THEN 2
                        WHEN UPPER(symbol) LIKE '%.XETRA' OR UPPER(symbol) LIKE '0%.LSE' THEN 5
                        ELSE 3
                    END,
                    LENGTH(COALESCE(NULLIF(long_name, ''), NULLIF(short_name, ''), symbol)) ASC
                LIMIT 1
                """,
                (cand_no_dot, cand_no_dot, like_prefix, like_prefix, cand_no_dot, cand_no_dot),
            ).fetchone()
            if row and row["symbol"]:
                resolved = str(row["symbol"]).strip().upper()
                if _VALID_TICKER_RE.match(resolved):
                    return resolved, str(row["display_name"] or clean_name)[:120]
        except Exception as exc:
            _logger.debug("Résolution locale finance_instruments ignorée (%r): %s", cand, exc)

        try:
            row = conn.execute(
                """
                SELECT eod_ticker, name FROM finance_exchange_symbols
                WHERE exchange_code != 'EUFUND'
                  AND (
                    REPLACE(UPPER(name), '.', '') = ?
                    OR REPLACE(UPPER(name), '.', '') LIKE ?
                  )
                ORDER BY
                    CASE WHEN REPLACE(UPPER(name), '.', '') = ? THEN 0 ELSE 1 END,
                    CASE WHEN LOWER(COALESCE(type, '')) LIKE '%stock%' THEN 0 ELSE 1 END,
                    CASE
                        WHEN exchange_code = 'US' THEN 0
                        WHEN exchange_code = 'PA' THEN 1
                        WHEN exchange_code IN ('DE','AS','SW') THEN 2
                        WHEN exchange_code = 'XETRA' OR UPPER(eod_ticker) LIKE '0%.LSE' THEN 5
                        ELSE 3
                    END,
                    LENGTH(name) ASC
                LIMIT 1
                """,
                (cand_no_dot, like_prefix, cand_no_dot),
            ).fetchone()
            if row and row["eod_ticker"]:
                resolved = str(row["eod_ticker"]).strip().upper()
                if _VALID_TICKER_RE.match(resolved):
                    return resolved, str(row["name"] or clean_name)[:120]
        except Exception as exc:
            _logger.debug("Résolution locale finance_exchange_symbols ignorée (%r): %s", cand, exc)

    return None


def _build_company_relevance_patterns(symbol: str, company_name: str) -> list[re.Pattern[str]]:
    """Construit des motifs regex précis pour vérifier qu'une dépêche concerne bien la société."""
    patterns: list[re.Pattern[str]] = []
    seen: set[str] = set()

    def _add(expr: str) -> None:
        if expr and expr not in seen:
            seen.add(expr)
            patterns.append(re.compile(expr, re.IGNORECASE))

    sym_clean = (symbol or "").strip().upper()
    if sym_clean:
        base = sym_clean.split(".", 1)[0]
        if "." in sym_clean:
            _add(rf"(?<![a-z0-9]){re.escape(sym_clean.lower())}(?![a-z0-9])")
        if len(base) >= 3:
            _add(rf"\b{re.escape(base.lower())}\b")
        elif len(base) >= 1:
            # Ticker court (AI, EC, T, F...) : exige parenthèses ou préfixe boursier pour éviter les faux positifs
            _add(rf"(?:\({re.escape(base.lower())}\)|(?:epa|nyse|nasdaq|lon|etr):{re.escape(base.lower())}\b)")

    folded_name = _fold_ascii(_HOLDING_PREFIX_RE.sub("", company_name or ""))
    raw_words = re.findall(r"[a-z0-9]{2,}", folded_name)
    core_words = [w for w in raw_words if w not in _LEGAL_AND_GENERIC_WORDS]

    if len(core_words) >= 2:
        # Phrase complète (ex. "air liquide", "totalenergies gabon")
        phrase = r"\s+".join(re.escape(w) for w in core_words[:3])
        _add(rf"\b{phrase}\b")

    # Premier mot distinctif (ex. "totalenergies", "apple", "nvidia", "lvmh", "sanofi")
    for w in core_words:
        if len(w) >= 5:
            _add(rf"\b{re.escape(w)}\b")
            # Cas "TotalEnergies" -> accepte aussi "total energies"
            if w == "totalenergies":
                _add(r"\btotal\s+energies\b")
        elif len(core_words) == 1 and len(w) >= 3:
            _add(rf"\b{re.escape(w)}\b")

    return patterns


def is_article_relevant_to_company(
    article: dict[str, Any],
    symbol: str,
    company_name: str = "",
) -> bool:
    """Vérifie que le TITRE d'une dépêche concerne réellement l'entreprise suivie.

    Exiger la mention dans le titre (`title` ou `original_title`) écarte les roundups
    généralistes (Bitcoin, FTSE 100, Fed, Dow Jones Futures…) qui ne citent la société
    qu'en passant dans le corps ou les tags associés.
    """
    patterns = _build_company_relevance_patterns(symbol, company_name)
    if not patterns:
        return True

    title_text = _fold_ascii(f"{article.get('title') or ''} {article.get('original_title') or ''}").strip()
    if not title_text:
        return False

    return any(p.search(title_text) for p in patterns)


def _cache_symbol_for_topic(topic: str | None) -> str:
    clean = (topic or "").strip().lower()
    if not clean:
        return EODHD_MARKET_NEWS_SYMBOL
    if clean == EODHD_MACRO_TOPIC:
        return EODHD_MACRO_NEWS_SYMBOL
    safe = "".join(ch if ch.isalnum() else "_" for ch in clean).upper()[:32]
    return f"__EODHD_TOPIC_NEWS_{safe}__"


def _demo_market_news(topic: str | None) -> list[dict[str, Any]]:
    now_str = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M")
    if (topic or "").strip().lower() == EODHD_MACRO_TOPIC:
        return [
            {
                "title": "Les banques centrales maintiennent une approche prudente face à l'inflation sous-jacente (démo EODHD)",
                "url": "https://eodhd.com/financial-news/demo-macro-central-banks",
                "source": "eodhd.com",
                "published_at": now_str,
                "snippet": "Dépêche macroéconomique de démonstration EODHD sur les taux directeurs et la croissance.",
                "tags": ["ECONOMY", "CENTRAL BANKS"],
                "symbols": [],
                "sentiment": {"polarity": 0.08, "pos": 0.25, "neu": 0.6, "neg": 0.15},
            }
        ]
    return [
        {
            "title": "Wall Street et les places européennes progressent au rythme des publications trimestrielles (démo EODHD)",
            "url": "https://eodhd.com/financial-news/demo-global-markets",
            "source": "eodhd.com",
            "published_at": now_str,
            "snippet": "Synthèse de démonstration du flux général d'actualités financières EODHD.",
            "tags": ["FINANCIAL RESULTS", "MARKETS"],
            "symbols": ["AAPL.US", "MSFT.US"],
            "sentiment": {"polarity": 0.34, "pos": 0.52, "neu": 0.38, "neg": 0.1},
        }
    ]


def _extract_snapshot_items(snap: dict[str, Any] | None) -> list[dict[str, Any]]:
    if not isinstance(snap, dict):
        return []
    norm = snap.get("normalized")
    if not isinstance(norm, dict):
        return []
    items = norm.get("items")
    return [it for it in items if isinstance(it, dict)] if isinstance(items, list) else []


async def get_cached_or_fetch_eodhd_market_news(
    settings: Settings,
    *,
    topic: str | None = None,
    refresh: bool = False,
    limit: int = 30,
) -> list[dict[str, Any]]:
    """Retourne le flux d'actualités générales ou thématiques EODHD (Cache-First, Hors-Ligne sûr)."""
    if settings.demo_mode:
        return _demo_market_news(topic)[:limit]

    db_path = warehouse_db_path(settings)
    cache_sym = _cache_symbol_for_topic(topic)
    offline = is_offline_mode(settings)
    if offline:
        refresh = False

    stored_snap = (
        get_snapshot(
            db_path,
            cache_sym,
            "news",
            provider="eodhd",
            max_age_seconds=None,
            include_raw=False,
        )
        if db_path.exists()
        else None
    )
    existing_items = _extract_snapshot_items(stored_snap)

    if offline:
        return existing_items[:limit]

    if not refresh and stored_snap is not None and existing_items:
        fresh_snap = get_snapshot(
            db_path,
            cache_sym,
            "news",
            provider="eodhd",
            max_age_seconds=_MARKET_NEWS_CACHE_TTL_SEC,
            include_raw=False,
        )
        if fresh_snap is not None:
            return existing_items[:limit]

    eod_key = (
        settings.eod_historical_data_key.get_secret_value()
        if settings.enabled(settings.eod_historical_data_key)
        else ""
    )
    if not eod_key:
        return existing_items[:limit]

    fetched = await fetch_eodhd_market_news(eod_key, topic=topic, limit=limit)
    if not fetched:
        return existing_items[:limit]

    merged = merge_stored_news_items(fetched, existing_items, limit=max(limit, 35))
    if db_path.parent.exists() and merged:
        try:
            await asyncio.to_thread(
                save_snapshot,
                db_path,
                cache_sym,
                "eodhd",
                "news",
                merged,
                {"source": "EOD Historical Data", "provider": "eodhd", "topic": topic or "", "items": merged},
            )
        except Exception as exc:
            _logger.debug("Sauvegarde cache news marchés EODHD ignorée (%s): %s", cache_sym, exc)

    return merged[:limit]


def normalize_eodhd_journal_articles(
    raw_items: list[dict[str, Any]],
    *,
    category: str,
    followed_company_names: dict[str, str] | None = None,
    extra_tags: tuple[str, ...] = (),
) -> list[dict[str, Any]]:
    """Normalise les dépêches EODHD générales/macro au format article du Journal de la Bourse."""
    from .finance_journal import (
        _PREFERRED_PRESS_DOMAINS,
        _extract_domain,
        _normalize_url,
        _sentiment_label,
        is_valid_journal_article,
    )

    names_map = followed_company_names or {}
    out: list[dict[str, Any]] = []
    for it in raw_items:
        if not isinstance(it, dict):
            continue
        url = str(it.get("url") or "").strip()
        title = str(it.get("title") or "").strip()
        snippet = str(it.get("snippet") or "").strip()
        if not is_valid_journal_article(url, title, snippet, strict_web_filter=False):
            continue
        domain = _extract_domain(url)
        sent = it.get("sentiment") if isinstance(it.get("sentiment"), dict) else None

        raw_syms = it.get("symbols") if isinstance(it.get("symbols"), list) else []
        symbols: list[str] = []
        for s in raw_syms:
            clean_s = str(s or "").strip().upper()[:24]
            if clean_s and clean_s not in symbols:
                symbols.append(clean_s)
            if len(symbols) >= 4:
                break
        company_names = {s: names_map[s] for s in symbols if s in names_map}

        tags: list[str] = []
        for t in (*extra_tags, *(it.get("tags") or [])):
            clean_t = str(t or "").strip()[:40]
            if clean_t and clean_t not in tags:
                tags.append(clean_t)
            if len(tags) >= 5:
                break

        entry: dict[str, Any] = {
            "id": _normalize_url(url),
            "title": title[:260],
            "url": url,
            "source": str(it.get("source") or domain or "EODHD")[:80],
            "published_at": str(it.get("published_at") or ""),
            "snippet": snippet[:360],
            "origin": "eodhd",
            "category": category,
            "preferred_domain": domain in _PREFERRED_PRESS_DOMAINS,
            "sentiment": sent,
            "sentiment_label": _sentiment_label(sent),
            "tags": tags,
            "symbols": symbols,
            "indices": [],
        }
        if company_names:
            entry["company_names"] = company_names
        out.append(entry)
    return out


def load_offline_eodhd_market_articles(
    db_path: Path,
    followed_company_names: dict[str, str] | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Lit en local (0 appel réseau) les snapshots SQLite généraux & macro EODHD."""
    if not db_path.exists():
        return [], []
    market_snap = get_snapshot(
        db_path,
        EODHD_MARKET_NEWS_SYMBOL,
        "news",
        provider="eodhd",
        max_age_seconds=None,
        include_raw=False,
    )
    macro_snap = get_snapshot(
        db_path,
        EODHD_MACRO_NEWS_SYMBOL,
        "news",
        provider="eodhd",
        max_age_seconds=None,
        include_raw=False,
    )
    press_eod = normalize_eodhd_journal_articles(
        _extract_snapshot_items(market_snap)[:30],
        category="press",
        followed_company_names=followed_company_names,
    )
    advisory_eod = normalize_eodhd_journal_articles(
        _extract_snapshot_items(macro_snap)[:15],
        category="advisory",
        followed_company_names=followed_company_names,
        extra_tags=("Macro EODHD",),
    )
    return press_eod, advisory_eod


async def collect_eodhd_journal_market_news(
    settings: Settings,
    followed_company_names: dict[str, str] | None = None,
    *,
    refresh: bool = False,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Collecte en parallèle le flux général EODHD (`press`) et le flux macro (`advisory`)."""
    market_raw, macro_raw = await asyncio.gather(
        get_cached_or_fetch_eodhd_market_news(settings, topic=None, refresh=refresh, limit=30),
        get_cached_or_fetch_eodhd_market_news(settings, topic=EODHD_MACRO_TOPIC, refresh=refresh, limit=15),
    )
    press_eod = normalize_eodhd_journal_articles(
        market_raw,
        category="press",
        followed_company_names=followed_company_names,
    )
    advisory_eod = normalize_eodhd_journal_articles(
        macro_raw,
        category="advisory",
        followed_company_names=followed_company_names,
        extra_tags=("Macro EODHD",),
    )
    return press_eod, advisory_eod
