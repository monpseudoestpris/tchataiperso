"""Module Sprout : dédoublonnage canonique par ISIN, élection du listing domestique primaire
et filtrage des certificats ADR / lignes secondaires étrangères (IOB, GEM, OTC) dans le Screener.

Invariants d'architecture :
- **Zéro suppression destructive** : aucune barre EOD, aucun snapshot brut, aucun portefeuille ou
  watchlist utilisateur n'est supprimé. Les lignes secondaires reçoivent `is_primary_listing = 0`
  sur `finance_screener_snapshots`, ce qui assainit le Screener, la Heatmap Secteurs, le Générateur
  de Portefeuille et la file d'hydratation quotidienne EODHD tout en préservant l'accès direct par ticker.
- **Cœur fonctionnel pur** : les règles de classification et d'élection sont des fonctions pures,
  déterministes et testables hors-ligne sans base SQLite.
"""

from __future__ import annotations

from dataclasses import dataclass
import json
import logging
from pathlib import Path
import re
from typing import Any
import zlib

_logger = logging.getLogger("uvicorn.error")

# Places domestiques primaires associées au préfixe pays (2 lettres) de l'ISIN émetteur
HOME_EXCHANGES_BY_ISIN_PREFIX: dict[str, tuple[str, ...]] = {
    "FR": ("PA",),
    "NL": ("AS", "PA"),
    "DE": ("XETRA", "F", "DE"),
    "GB": ("LSE",),
    "JE": ("LSE",),
    "GG": ("LSE",),
    "IM": ("LSE",),
    "IE": ("IR", "LSE", "NYSE", "NASDAQ", "US"),
    "CH": ("SW",),
    "LI": ("SW",),
    "SE": ("ST",),
    "DK": ("CO",),
    "FI": ("HE",),
    "NO": ("OL",),
    "IT": ("MI",),
    "ES": ("MC",),
    "BE": ("BR", "AS", "PA"),
    "PT": ("LS",),
    "AT": ("VI", "XETRA"),
    "LU": ("AS", "PA", "XETRA", "MC"),
    "PL": ("WAR",),
    "HU": ("BUD",),
    "GR": ("AT",),
    "US": ("NASDAQ", "NYSE", "US"),
    "CA": ("TO", "V"),
    "JP": ("TSE",),
    "HK": ("HK",),
    "AU": ("AU",),
    "SG": ("SG",),
    "NZ": ("NZ",),
}

_EXCHANGE_LIQUIDITY_TIER: dict[str, int] = {
    "NASDAQ": 20,
    "NYSE": 20,
    "US": 19,
    "PA": 18,
    "AS": 18,
    "XETRA": 18,
    "LSE": 18,
    "SW": 18,
    "TO": 17,
    "MI": 16,
    "MC": 16,
    "ST": 17,
    "CO": 16,
    "HE": 16,
    "OL": 16,
    "BR": 15,
    "LS": 15,
    "VI": 14,
    "WAR": 13,
    "HK": 15,
    "TSE": 15,
    "AU": 15,
}

_LONDON_IOB_RE = re.compile(r"^0[A-Z0-9]{3}\.LSE$")
_MILAN_GEM_RE = re.compile(r"^1[A-Z0-9]{2,}\.MI$")
_US_OTC_FOREIGN_RE = re.compile(r"^([A-Z]{4})([FYQ])\.(?:US|OTC|PINK)$")
_NORDIC_SECONDARY_CCY_RE = re.compile(r"-(?:SEK|DKK|NOK|EUR|USD)\.(?:ST|CO|HE|OL)$")
_SWEDISH_SDB_RE = re.compile(r"-SDB\.ST$")
_PREF_SYMBOL_RE = re.compile(r"(?:-PREF(?:-[A-Z0-9]+)?|-PF(?:-[A-Z0-9]+)?|\.PR[A-Z0-9]*)\.[A-Z0-9]+$")
_PREF_FIXED_INCOME_NAME_RE = re.compile(
    r"\b(?:CUM(?:ULATIVE)?\s+RED(?:EEMABLE)?\s+PREF|"
    r"PREF(?:ERRED)?\s+(?:SERIES|STOCK|FLOATING|VAR(?:IABLE)?|PERPETUAL|\d+(?:\.\d+)?%?)|"
    r"SERIES\s+[A-Z0-9]{1,3}\s+PREF(?:ERRED)?)\b|"
    r"(?:\s|\()PREF\.?\s*$",
    re.IGNORECASE,
)
_CDR_OR_FOREIGN_REGISTRY_RE = re.compile(
    r"\bCDR\b|CAD\s+HEDGED|NEW\s+YORK\s+REGISTRY\s+SHARES?|SWEDISH\s+DEPOSITARY",
    re.IGNORECASE,
)
_ADR_NAME_RE = re.compile(
    r"\b(?:ADR|ADS|GDR|CDR|EDR|SDR)\b|DEPOSITARY\s+(?:RECEIPTS?|SHARES?)",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class ListingCandidate:
    """Représentation immuable d'une ligne action candidate à l'élection primaire."""

    symbol: str
    eod_ticker: str
    exchange: str
    isin: str = ""
    name: str = ""
    currency: str = ""
    catalog_type: str = ""
    general_type: str = ""
    eodhd_primary_ticker: str = ""
    has_fundamentals: bool = False
    bars_count: int = 0


def _norm_ticker_alias(ticker: str) -> str:
    up = str(ticker or "").strip().upper()
    if up.endswith(".DE"):
        return up[:-3] + ".XETRA"
    if up.endswith(".L"):
        return up[:-2] + ".LSE"
    return up


def is_non_common_equity_type(
    catalog_type: str,
    general_type: str = "",
    *,
    symbol: str = "",
    name: str = "",
) -> bool:
    """Détecte les titres qui ne sont pas des actions ordinaires (`Preferred Stock`, `FUND`, `Warrant`, `Unit`, `-PREF`…)."""
    gt = str(general_type or "").strip().lower()
    if gt and gt != "common stock":
        return True
    ct = str(catalog_type or "").strip().lower()
    if ct and ct != "common stock":
        return True
    sym_up = str(symbol or "").strip().upper()
    if sym_up and _PREF_SYMBOL_RE.search(sym_up):
        return True
    raw_name = str(name or "").strip()
    if raw_name and _PREF_FIXED_INCOME_NAME_RE.search(raw_name):
        return True
    return False


def is_secondary_foreign_board_ticker(symbol: str, exchange: str, isin: str = "") -> bool:
    """Détecte les segments de cotation secondaire internationale (Londres IOB `0xxx.LSE`, Milan GEM `1xxx.MI`, OTC `*F.US`/`*Y.US`, `-SEK.ST`)."""
    sym = str(symbol or "").strip().upper()
    exch = str(exchange or "").strip().upper()
    isin_up = str(isin or "").strip().upper()
    if exch == "LSE" and _LONDON_IOB_RE.match(sym):
        return True
    if exch == "MI" and _MILAN_GEM_RE.match(sym):
        return True
    if _NORDIC_SECONDARY_CCY_RE.search(sym):
        home_exchs = HOME_EXCHANGES_BY_ISIN_PREFIX.get(isin_up[:2], ()) if len(isin_up) >= 2 else ()
        if not home_exchs or exch != home_exchs[0]:
            return True
    m_otc = _US_OTC_FOREIGN_RE.match(sym)
    if m_otc:
        suffix_letter = m_otc.group(2)
        if suffix_letter in ("Y", "Q"):
            return True
        # Sur le marché US, un ticker de 5 lettres finissant par `F.US` (sans ISIN US sur NYSE/NASDAQ) est un Foreign Ordinary OTC
        if suffix_letter == "F" and (exch in ("US", "OTC", "PINK") and (not isin_up or isin_up[:2] != "US")):
            return True
    return False


def is_adr_or_depositary_receipt(
    symbol: str,
    name: str,
    *,
    has_fundamentals: bool = False,
    eodhd_primary_ticker: str = "",
    isin: str = "",
) -> bool:
    """Détecte les certificats dépositaires ADR/ADS/GDR/CDR secondaires (risque d'échelle sur actions/dividendes).

    Exception explicite : conserve un ADS déjà hydraté lorsqu'EODHD le désigne lui-même comme `PrimaryTicker`
    unique de l'émetteur (ex. `ARM.US` sur le NASDAQ sans cotation ordinaire à Londres), mais rejette toujours
    les CDR canadiens (`GOOG.TO`, `LVMH.TO`) et les `New York Registry Shares` secondaires (`ASML.US`).
    """
    raw_name = str(name or "").strip()
    sym_norm = _norm_ticker_alias(symbol)
    isin_up = str(isin or "").strip().upper()
    if raw_name and _CDR_OR_FOREIGN_REGISTRY_RE.search(raw_name):
        return True
    if _SWEDISH_SDB_RE.search(sym_norm) and isin_up[:2] not in ("", "SE"):
        return True
    if not raw_name or not _ADR_NAME_RE.search(raw_name):
        return False
    prim_norm = _norm_ticker_alias(eodhd_primary_ticker)
    if has_fundamentals and not _US_OTC_FOREIGN_RE.match(sym_norm):
        if not prim_norm or prim_norm == sym_norm:
            return False
    return True


def is_eligible_common_listing(cand: ListingCandidate) -> bool:
    """Vérifie qu'une ligne est une action ordinaire éligible (hors Preferred, Fund, IOB, GEM, OTC étranger, CDR et ADR secondaire)."""
    if is_non_common_equity_type(
        cand.catalog_type,
        cand.general_type,
        symbol=cand.symbol,
        name=cand.name,
    ):
        return False
    if is_secondary_foreign_board_ticker(cand.symbol, cand.exchange, cand.isin):
        return False
    if is_adr_or_depositary_receipt(
        cand.symbol,
        cand.name,
        has_fundamentals=cand.has_fundamentals,
        eodhd_primary_ticker=cand.eodhd_primary_ticker,
        isin=cand.isin,
    ):
        return False
    return True


def elect_primary_symbol(
    candidates: list[ListingCandidate],
    *,
    prefer_hydrated_for_display: bool = True,
) -> str | None:
    """Élit le symbole canonique unique d'un groupe partageant le même ISIN.

    - `prefer_hydrated_for_display=True` (Screener) : si au moins une cotation éligible est déjà hydratée,
      élit la meilleure parmi les hydratées (évite de masquer temporairement une société tant que sa place
      domestique n'a pas encore été hydratée), tout en éliminant les doublons hydratés (`AIR.XETRA`, `ABB.ST`…).
    - `prefer_hydrated_for_display=False` (Planificateur d'hydratation EODHD) : élit toujours la vraie place
      domestique de l'ISIN afin de n'allouer des crédits EODHD qu'au listing principal.
    """
    eligible = [c for c in candidates if is_eligible_common_listing(c)]
    if not eligible:
        return None

    declared_primaries = {
        _norm_ticker_alias(c.eodhd_primary_ticker)
        for c in eligible
        if c.eodhd_primary_ticker
    }

    def _score(c: ListingCandidate) -> tuple[int, int, int, int, int, int, int]:
        isin_prefix = c.isin[:2].upper() if len(c.isin) >= 2 else ""
        home_exchs = HOME_EXCHANGES_BY_ISIN_PREFIX.get(isin_prefix, ())
        exch_up = c.exchange.upper()
        if home_exchs and exch_up == home_exchs[0]:
            home_rank = 2
        elif home_exchs and exch_up in home_exchs[1:]:
            home_rank = 1
        else:
            home_rank = 0

        sym_alias = _norm_ticker_alias(c.symbol)
        eod_alias = _norm_ticker_alias(c.eod_ticker)
        matches_declared_primary = 1 if (sym_alias in declared_primaries or eod_alias in declared_primaries) else 0
        hydrated_display = (1 if c.has_fundamentals else 0) if prefer_hydrated_for_display else 0
        hydrated_tiebreak = 1 if c.has_fundamentals else 0
        tier = _EXCHANGE_LIQUIDITY_TIER.get(exch_up, 5)
        return (
            hydrated_display,
            matches_declared_primary,
            home_rank,
            tier,
            hydrated_tiebreak,
            int(c.bars_count or 0),
            -len(c.symbol),
        )

    ordered = sorted(eligible, key=lambda c: (_score(c),), reverse=True)
    top_score = _score(ordered[0])
    tied = [c for c in ordered if _score(c) == top_score]
    tied.sort(key=lambda c: c.symbol)
    return tied[0].symbol


def compute_primary_listing_decisions(
    candidates: list[ListingCandidate],
    *,
    prefer_hydrated_for_display: bool = True,
) -> dict[str, bool]:
    """Calcule `{symbol: is_primary_listing}` sur l'ensemble d'un univers d'actions."""
    decisions: dict[str, bool] = {}
    by_isin: dict[str, list[ListingCandidate]] = {}

    for cand in candidates:
        clean_isin = cand.isin.strip().upper()
        if clean_isin:
            by_isin.setdefault(clean_isin, []).append(cand)
        else:
            decisions[cand.symbol] = is_eligible_common_listing(cand)

    for _isin, group in by_isin.items():
        winner = elect_primary_symbol(group, prefer_hydrated_for_display=prefer_hydrated_for_display)
        for cand in group:
            decisions[cand.symbol] = (winner is not None and cand.symbol == winner)

    return decisions


def reconcile_screener_primary_listings(
    db_path: Path,
    *,
    inspect_raw_snapshots: bool = False,
) -> dict[str, int]:
    """Met à jour `isin` et `is_primary_listing` sur `finance_screener_snapshots` en une passe rapide O(N)."""
    if not db_path.exists():
        return {"evaluated": 0, "primary": 0, "demoted": 0, "updated_rows": 0}

    from .finance_warehouse import _connect

    with _connect(db_path) as conn:
        cat_isin: dict[str, str] = {}
        cat_type: dict[str, str] = {}
        for r in conn.execute("SELECT eod_ticker, isin, type FROM finance_exchange_symbols"):
            et = str(r["eod_ticker"] or "").strip().upper()
            if not et:
                continue
            raw_i = str(r["isin"] or "").strip().upper()
            if raw_i and et not in cat_isin:
                cat_isin[et] = raw_i
            raw_t = str(r["type"] or "").strip()
            if raw_t and et not in cat_type:
                cat_type[et] = raw_t

        inst_isin: dict[str, str] = {}
        for r in conn.execute(
            "SELECT symbol, isin FROM finance_instruments WHERE isin IS NOT NULL AND TRIM(isin) != ''"
        ):
            inst_isin[str(r["symbol"] or "").strip().upper()] = str(r["isin"] or "").strip().upper()

        raw_meta: dict[str, tuple[str, str, str]] = {}
        backfill_inst_isin: list[tuple[str, str]] = []
        if inspect_raw_snapshots:
            for r in conn.execute(
                """
                SELECT rs.symbol, rs.raw_zlib
                FROM finance_raw_snapshots rs
                JOIN finance_screener_snapshots s ON s.symbol = rs.symbol
                WHERE rs.provider = 'eodhd' AND rs.payload_type = 'fundamentals'
                  AND COALESCE(s.asset_type, 'stock') != 'etf'
                """
            ):
                sym_r = str(r["symbol"] or "").strip().upper()
                if not sym_r or not r["raw_zlib"]:
                    continue
                try:
                    payload = json.loads(zlib.decompress(r["raw_zlib"]))
                except Exception:
                    continue
                gen = payload.get("General") if isinstance(payload, dict) else None
                if not isinstance(gen, dict):
                    continue
                g_isin = str(gen.get("ISIN") or "").strip().upper()
                g_type = str(gen.get("Type") or "").strip()
                g_prim = str(gen.get("PrimaryTicker") or "").strip().upper()
                raw_meta[sym_r] = (g_isin, g_type, g_prim)
                if g_isin and sym_r not in inst_isin:
                    inst_isin[sym_r] = g_isin
                    backfill_inst_isin.append((g_isin, sym_r))

        scr_rows = conn.execute(
            """
            SELECT symbol, eod_ticker, asset_type, name, exchange, currency,
                   has_fundamentals, bars_count, isin, is_primary_listing
            FROM finance_screener_snapshots
            """
        ).fetchall()

    candidates: list[ListingCandidate] = []
    existing_state: dict[str, tuple[str, int]] = {}
    etf_fixes: list[tuple[str, int, str]] = []

    for r in scr_rows:
        sym = str(r["symbol"] or "").strip().upper()
        if not sym:
            continue
        cur_isin = str(r["isin"] or "").strip().upper()
        cur_prim = int(r["is_primary_listing"] if r["is_primary_listing"] is not None else 1)
        existing_state[sym] = (cur_isin, cur_prim)

        if str(r["asset_type"] or "stock").strip().lower() == "etf":
            if cur_prim != 1:
                etf_fixes.append((cur_isin, 1, sym))
            continue

        et = str(r["eod_ticker"] or sym).strip().upper()
        g_isin, g_type, g_prim = raw_meta.get(sym, ("", "", ""))
        resolved_isin = g_isin or inst_isin.get(sym) or cur_isin or cat_isin.get(sym) or cat_isin.get(et) or ""
        c_type = cat_type.get(sym) or cat_type.get(et) or ""
        exch = str(r["exchange"] or "").strip().upper()
        if not exch and "." in et:
            exch = et.rsplit(".", 1)[-1]

        candidates.append(
            ListingCandidate(
                symbol=sym,
                eod_ticker=et,
                exchange=exch,
                isin=resolved_isin,
                name=str(r["name"] or ""),
                currency=str(r["currency"] or ""),
                catalog_type=c_type,
                general_type=g_type,
                eodhd_primary_ticker=g_prim,
                has_fundamentals=bool(r["has_fundamentals"]),
                bars_count=int(r["bars_count"] or 0),
            )
        )

    decisions = compute_primary_listing_decisions(candidates, prefer_hydrated_for_display=True)
    updates: list[tuple[str, int, str]] = list(etf_fixes)
    primary_cnt = 0
    demoted_cnt = 0

    for cand in candidates:
        is_prim = 1 if decisions.get(cand.symbol, True) else 0
        if is_prim:
            primary_cnt += 1
        else:
            demoted_cnt += 1
        prev_isin, prev_prim = existing_state.get(cand.symbol, ("", 1))
        if cand.isin != prev_isin or is_prim != prev_prim:
            updates.append((cand.isin, is_prim, cand.symbol))

    if backfill_inst_isin or updates:
        with _connect(db_path) as wconn:
            if backfill_inst_isin:
                wconn.executemany(
                    "UPDATE finance_instruments SET isin = ? WHERE symbol = ? AND (isin IS NULL OR TRIM(isin) = '')",
                    backfill_inst_isin,
                )
            for idx in range(0, len(updates), 500):
                wconn.executemany(
                    "UPDATE finance_screener_snapshots SET isin = ?, is_primary_listing = ? WHERE symbol = ?",
                    updates[idx : idx + 500],
                )

    return {
        "evaluated": len(candidates),
        "primary": primary_cnt,
        "demoted": demoted_cnt,
        "updated_rows": len(updates),
    }


def filter_primary_hydration_symbols(db_path: Path, symbols: list[str]) -> list[str]:
    """Filtre une liste de tickers d'échanges complets pour n'hydrater que les listings domestiques primaires."""
    if not symbols or not db_path.exists():
        return symbols
    from .finance_warehouse import _connect

    clean_syms = [str(s or "").strip().upper() for s in symbols if str(s or "").strip()]
    if not clean_syms:
        return []
    wanted = set(clean_syms)

    with _connect(db_path) as conn:
        rows = conn.execute(
            "SELECT eod_ticker, exchange_code, isin, name, currency, type FROM finance_exchange_symbols"
        ).fetchall()
        hydrated_syms = {
            str(r["symbol"] or "").strip().upper()
            for r in conn.execute("SELECT symbol FROM finance_screener_snapshots WHERE has_fundamentals = 1")
        }

    by_isin_all: dict[str, list[ListingCandidate]] = {}
    no_isin_eligible: set[str] = set()
    known_in_catalog: set[str] = set()

    for r in rows:
        et = str(r["eod_ticker"] or "").strip().upper()
        if not et:
            continue
        known_in_catalog.add(et)
        isin = str(r["isin"] or "").strip().upper()
        cand = ListingCandidate(
            symbol=et,
            eod_ticker=et,
            exchange=str(r["exchange_code"] or "").strip().upper(),
            isin=isin,
            name=str(r["name"] or ""),
            currency=str(r["currency"] or ""),
            catalog_type=str(r["type"] or ""),
            has_fundamentals=(et in hydrated_syms),
        )
        if isin:
            by_isin_all.setdefault(isin, []).append(cand)
        elif et in wanted and is_eligible_common_listing(cand):
            no_isin_eligible.add(et)

    allowed: set[str] = set(no_isin_eligible)
    for _isin, group in by_isin_all.items():
        if not any(c.symbol in wanted for c in group):
            continue
        winner = elect_primary_symbol(group, prefer_hydrated_for_display=False)
        if winner and winner in wanted:
            allowed.add(winner)

    return [s for s in clean_syms if s in allowed or s not in known_in_catalog]
