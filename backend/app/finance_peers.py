"""Moteur local de découverte et comparaison des concurrents & pairs sectoriels.

Opère à **0 crédit API EODHD** sur l'entrepôt SQLite local (`finance_screener_snapshots`,
avec repli sur `finance_instruments`, `finance_index_constituents` et les snapshots
fondamentaux bruts `eodhd_fundamentals` / `yahoo_summary`).
"""

from __future__ import annotations

import json
import math
import re
import sqlite3
from pathlib import Path
from typing import Any

from .finance_geography import canonicalize_country, resolve_market_zone
from .finance_warehouse import _connect, get_snapshot, init_warehouse

_SECTOR_ALIAS_MAP: dict[str, str] = {
    "technology": "Technology",
    "information technology": "Technology",
    "tech": "Technology",
    "technologie": "Technology",
    "healthcare": "Healthcare",
    "health care": "Healthcare",
    "sante": "Healthcare",
    "santé": "Healthcare",
    "industrials": "Industrials",
    "industrial": "Industrials",
    "industrie": "Industrials",
    "consumer defensive": "Consumer Defensive",
    "consumer staples": "Consumer Defensive",
    "consommation defensive": "Consumer Defensive",
    "consumer cyclical": "Consumer Cyclical",
    "consumer discretionary": "Consumer Cyclical",
    "consommation cyclique": "Consumer Cyclical",
    "financial services": "Financial Services",
    "financials": "Financial Services",
    "financial": "Financial Services",
    "finance": "Financial Services",
    "energy": "Energy",
    "energie": "Energy",
    "énergie": "Energy",
    "utilities": "Utilities",
    "services aux collectivites": "Utilities",
    "basic materials": "Basic Materials",
    "materials": "Basic Materials",
    "materiaux": "Basic Materials",
    "communication services": "Communication Services",
    "telecommunication services": "Communication Services",
    "telecom": "Communication Services",
    "real estate": "Real Estate",
    "immobilier": "Real Estate",
}

_SECTOR_LABELS_FR: dict[str, str] = {
    "Technology": "Technologie",
    "Healthcare": "Santé",
    "Industrials": "Industrie",
    "Consumer Defensive": "Consommation défensive",
    "Consumer Cyclical": "Consommation cyclique",
    "Financial Services": "Services financiers",
    "Energy": "Énergie",
    "Utilities": "Services aux collectivités",
    "Basic Materials": "Matériaux & Chimie",
    "Communication Services": "Télécoms & Médias",
    "Real Estate": "Immobilier & Foncières",
}

_CANONICAL_TO_ALIASES: dict[str, tuple[str, ...]] = {}
for _alias, _canon in _SECTOR_ALIAS_MAP.items():
    _CANONICAL_TO_ALIASES.setdefault(_canon, ())
    _CANONICAL_TO_ALIASES[_canon] = (*_CANONICAL_TO_ALIASES[_canon], _alias)

_LEGAL_SUFFIX_RE = re.compile(
    r"\b("
    r"inc\.?|incorporated|corp\.?|corporation|co\.?|company|ltd\.?|limited|"
    r"plc|p\.l\.c\.?|s\.a\.?|sa|se|ag|nv|n\.v\.?|bv|b\.v\.?|ab|asa|oyj|kgaa|"
    r"spa|s\.p\.a\.?|gmbh|sarl|sas|holdings?|group|groupe|international|"
    r"adr|ads|class\s+[a-z]|cl\s+[a-z]|series\s+[a-z]|ordinary|shares"
    r")\b",
    re.IGNORECASE,
)
_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")

_SNAPSHOT_SELECT_COLS = """
    symbol, eod_ticker, yahoo_symbol, name, exchange, country, market_zone,
    currency, sector, industry, cap_category, market_cap, price,
    change_1d_pct, change_1m_pct, change_ytd_pct, change_1y_pct,
    pe_ttm, pe_forward, peg_ratio, ev_ebitda, pb_ratio, fcf_yield_pct,
    dividend_yield_pct, roic_pct, roe_pct, op_margin_pct, net_margin_pct,
    net_debt_ebitda, debt_to_equity_pct, rev_cagr_3y_pct, eps_cagr_3y_pct,
    beta, analyst_upside_pct, ih_score, piotroski_f, mos_intrinsic_pct,
    has_fundamentals, metrics_json
"""

_MEDIAN_METRICS: tuple[str, ...] = (
    "market_cap",
    "pe_ttm",
    "pe_forward",
    "ev_ebitda",
    "pb_ratio",
    "fcf_yield_pct",
    "dividend_yield_pct",
    "op_margin_pct",
    "net_margin_pct",
    "roe_pct",
    "roic_pct",
    "rev_cagr_3y_pct",
    "eps_cagr_3y_pct",
    "net_debt_ebitda",
    "change_1y_pct",
    "ih_score",
    "mos_intrinsic_pct",
    "div_safety_score",
)

_AUTO_MIN_INDUSTRY_PEERS = 5


def _num(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def canonicalize_peer_sector(raw_sector: str | None) -> str:
    """Normalise un secteur vers le libellé canonique sans jamais inventer de défaut."""
    cleaned = str(raw_sector or "").strip()
    if not cleaned:
        return ""
    return _SECTOR_ALIAS_MAP.get(cleaned.lower(), cleaned)


def sector_label_fr(canonical_sector: str) -> str:
    if not canonical_sector:
        return ""
    return _SECTOR_LABELS_FR.get(canonical_sector, canonical_sector)


def _sector_sql_aliases(canonical_sector: str, raw_sector: str = "") -> list[str]:
    aliases: set[str] = set()
    if canonical_sector:
        aliases.add(canonical_sector.lower())
        for a in _CANONICAL_TO_ALIASES.get(canonical_sector, ()):
            aliases.add(a)
    if raw_sector.strip():
        aliases.add(raw_sector.strip().lower())
    return sorted(aliases)


def normalize_company_dedup_key(name: str | None, symbol: str) -> str:
    """Clé canonique de nom pour dédoublonner les cotations multiples d'un même émetteur."""
    raw = str(name or "").strip().lower()
    if raw:
        stripped = _LEGAL_SUFFIX_RE.sub(" ", raw)
        compact = _NON_ALNUM_RE.sub("", stripped)
        if len(compact) >= 3:
            return f"name:{compact}"
    sym_root = str(symbol or "").strip().upper().split(".")[0]
    return f"sym:{sym_root}"


def _extract_extra_metrics(metrics_json: Any) -> dict[str, float | None]:
    if not metrics_json:
        return {}
    raw: Any = metrics_json
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except (ValueError, TypeError):
            return {}
    if not isinstance(raw, dict):
        return {}
    return {
        "div_safety_score": _num(raw.get("div_safety_score")),
        "gross_margin_pct": _num(raw.get("gross_margin_pct")),
    }


def _row_to_peer_dict(row: sqlite3.Row | dict[str, Any]) -> dict[str, Any]:
    d = dict(row)
    sym = str(d.get("symbol") or "").strip().upper()
    eod = str(d.get("eod_ticker") or "").strip().upper() or sym
    yahoo = str(d.get("yahoo_symbol") or "").strip().upper() or None
    exch = str(d.get("exchange") or "").strip().upper()
    country = canonicalize_country(d.get("country"), exchange=exch, symbol=eod)
    market_zone = str(d.get("market_zone") or "").strip().lower() or resolve_market_zone(
        country, exchange=exch, symbol=eod
    )
    raw_sector = str(d.get("sector") or "").strip()
    canon_sector = canonicalize_peer_sector(raw_sector)
    industry = str(d.get("industry") or "").strip()
    extras = _extract_extra_metrics(d.get("metrics_json"))

    return {
        "symbol": sym,
        "eod_ticker": eod,
        "yahoo_symbol": yahoo,
        "name": str(d.get("name") or sym).strip(),
        "exchange": exch,
        "country": country,
        "market_zone": market_zone,
        "currency": str(d.get("currency") or "").strip().upper(),
        "sector": raw_sector or canon_sector,
        "canonical_sector": canon_sector,
        "sector_label": sector_label_fr(canon_sector),
        "industry": industry,
        "cap_category": str(d.get("cap_category") or "").strip(),
        "market_cap": _num(d.get("market_cap")),
        "price": _num(d.get("price")),
        "change_1d_pct": _num(d.get("change_1d_pct")),
        "change_1m_pct": _num(d.get("change_1m_pct")),
        "change_ytd_pct": _num(d.get("change_ytd_pct")),
        "change_1y_pct": _num(d.get("change_1y_pct")),
        "pe_ttm": _num(d.get("pe_ttm")),
        "pe_forward": _num(d.get("pe_forward")),
        "peg_ratio": _num(d.get("peg_ratio")),
        "ev_ebitda": _num(d.get("ev_ebitda")),
        "pb_ratio": _num(d.get("pb_ratio")),
        "fcf_yield_pct": _num(d.get("fcf_yield_pct")),
        "dividend_yield_pct": _num(d.get("dividend_yield_pct")),
        "roic_pct": _num(d.get("roic_pct")),
        "roe_pct": _num(d.get("roe_pct")),
        "gross_margin_pct": extras.get("gross_margin_pct"),
        "op_margin_pct": _num(d.get("op_margin_pct")),
        "net_margin_pct": _num(d.get("net_margin_pct")),
        "net_debt_ebitda": _num(d.get("net_debt_ebitda")),
        "debt_to_equity_pct": _num(d.get("debt_to_equity_pct")),
        "rev_cagr_3y_pct": _num(d.get("rev_cagr_3y_pct")),
        "eps_cagr_3y_pct": _num(d.get("eps_cagr_3y_pct")),
        "beta": _num(d.get("beta")),
        "analyst_upside_pct": _num(d.get("analyst_upside_pct")),
        "ih_score": _num(d.get("ih_score")),
        "piotroski_f": _num(d.get("piotroski_f")),
        "mos_intrinsic_pct": _num(d.get("mos_intrinsic_pct")),
        "div_safety_score": extras.get("div_safety_score"),
        "has_fundamentals": bool(int(d.get("has_fundamentals") or 0)),
    }


def compute_peer_similarity_score(
    target: dict[str, Any],
    candidate: dict[str, Any],
    *,
    match_level: str,
) -> float:
    """Score déterministe [0..105] mesurant la proximité concurrentielle d'un pair."""
    score = 50.0 if match_level == "industry" else 20.0

    t_mcap = _num(target.get("market_cap"))
    c_mcap = _num(candidate.get("market_cap"))
    if t_mcap and t_mcap > 0 and c_mcap and c_mcap > 0:
        log_diff = abs(math.log10(c_mcap) - math.log10(t_mcap))
        score += max(0.0, 30.0 - 10.0 * log_diff)
    elif c_mcap and c_mcap > 0:
        score += 5.0

    t_zone = str(target.get("market_zone") or "").strip().lower()
    c_zone = str(candidate.get("market_zone") or "").strip().lower()
    if t_zone and c_zone and t_zone == c_zone:
        score += 10.0

    t_country = str(target.get("country") or "").strip().lower()
    c_country = str(candidate.get("country") or "").strip().lower()
    if t_country and c_country and t_country == c_country:
        score += 5.0

    if candidate.get("has_fundamentals"):
        score += 10.0

    return round(score, 2)


def compute_median(values: list[float]) -> float | None:
    clean = sorted(v for v in values if isinstance(v, (int, float)) and math.isfinite(v))
    if not clean:
        return None
    n = len(clean)
    mid = n // 2
    med = clean[mid] if n % 2 == 1 else (clean[mid - 1] + clean[mid]) / 2.0
    return round(med, 2)


def compute_peers_medians(peers: list[dict[str, Any]]) -> dict[str, float | None]:
    out: dict[str, float | None] = {}
    for key in _MEDIAN_METRICS:
        vals: list[float] = []
        for p in peers:
            v = _num(p.get(key))
            if v is None:
                continue
            # Pour les multiples de valorisation, exclut les valeurs <= 0 ou aberrantes
            if key in ("pe_ttm", "pe_forward", "ev_ebitda", "pb_ratio") and (v <= 0 or v > 500):
                continue
            vals.append(v)
        out[key] = compute_median(vals)
    return out


def _rank_in_group(
    target_val: float | None,
    peers: list[dict[str, Any]],
    key: str,
    *,
    higher_is_better: bool,
    positive_only: bool = False,
) -> dict[str, int] | None:
    if target_val is None or (positive_only and target_val <= 0):
        return None
    pool = [target_val]
    for p in peers:
        v = _num(p.get(key))
        if v is None or (positive_only and v <= 0):
            continue
        pool.append(v)
    if len(pool) < 2:
        return None
    better_count = sum(
        1 for v in pool[1:] if (v > target_val if higher_is_better else v < target_val)
    )
    return {"rank": better_count + 1, "total": len(pool)}


def compute_target_positioning(
    target: dict[str, Any],
    peers: list[dict[str, Any]],
    medians: dict[str, float | None],
) -> dict[str, Any]:
    """Synthétise le positionnement relatif de la cible face à la médiane de ses pairs."""
    pe_t = _num(target.get("pe_ttm"))
    pe_m = _num(medians.get("pe_ttm"))
    pe_delta_pct = (
        round(((pe_t - pe_m) / pe_m) * 100.0, 1)
        if pe_t is not None and pe_t > 0 and pe_m is not None and pe_m > 0
        else None
    )
    ev_t = _num(target.get("ev_ebitda"))
    ev_m = _num(medians.get("ev_ebitda"))
    ev_delta_pct = (
        round(((ev_t - ev_m) / ev_m) * 100.0, 1)
        if ev_t is not None and ev_t > 0 and ev_m is not None and ev_m > 0
        else None
    )

    val_ref = pe_delta_pct if pe_delta_pct is not None else ev_delta_pct
    if val_ref is None:
        val_verdict = "na"
    elif val_ref <= -12.0:
        val_verdict = "discount"
    elif val_ref >= 12.0:
        val_verdict = "premium"
    else:
        val_verdict = "inline"

    op_t = _num(target.get("op_margin_pct"))
    op_m = _num(medians.get("op_margin_pct"))
    op_delta_pts = round(op_t - op_m, 1) if op_t is not None and op_m is not None else None

    roe_t = _num(target.get("roe_pct"))
    roe_m = _num(medians.get("roe_pct"))
    roe_delta_pts = round(roe_t - roe_m, 1) if roe_t is not None and roe_m is not None else None

    rev_t = _num(target.get("rev_cagr_3y_pct"))
    rev_m = _num(medians.get("rev_cagr_3y_pct"))
    rev_delta_pts = round(rev_t - rev_m, 1) if rev_t is not None and rev_m is not None else None

    ih_t = _num(target.get("ih_score"))
    ih_m = _num(medians.get("ih_score"))
    ih_delta_pts = round(ih_t - ih_m, 1) if ih_t is not None and ih_m is not None else None

    return {
        "valuation": {
            "verdict": val_verdict,
            "pe_delta_pct": pe_delta_pct,
            "ev_ebitda_delta_pct": ev_delta_pct,
            "pe_rank": _rank_in_group(pe_t, peers, "pe_ttm", higher_is_better=False, positive_only=True),
        },
        "profitability": {
            "op_margin_delta_pts": op_delta_pts,
            "roe_delta_pts": roe_delta_pts,
            "op_margin_rank": _rank_in_group(op_t, peers, "op_margin_pct", higher_is_better=True),
        },
        "growth": {
            "rev_cagr_3y_delta_pts": rev_delta_pts,
            "rev_cagr_3y_rank": _rank_in_group(rev_t, peers, "rev_cagr_3y_pct", higher_is_better=True),
        },
        "quality": {
            "ih_score_delta_pts": ih_delta_pts,
            "ih_score_rank": _rank_in_group(ih_t, peers, "ih_score", higher_is_better=True),
        },
    }


def _symbol_match_variants(symbol: str) -> list[str]:
    clean = str(symbol or "").strip().upper()
    if not clean:
        return []
    variants = [clean]
    if "." in clean:
        root = clean.split(".", 1)[0]
        if root and root not in variants:
            variants.append(root)
    else:
        variants.append(f"{clean}.US")
    return variants


def _resolve_target_snapshot(conn: sqlite3.Connection, db_path: Path, symbol: str) -> dict[str, Any]:
    variants = _symbol_match_variants(symbol)
    placeholders = ",".join("?" for _ in variants)
    row = conn.execute(
        f"""
        SELECT {_SNAPSHOT_SELECT_COLS}
        FROM finance_screener_snapshots
        WHERE UPPER(symbol) IN ({placeholders})
           OR UPPER(COALESCE(eod_ticker, '')) IN ({placeholders})
           OR UPPER(COALESCE(yahoo_symbol, '')) IN ({placeholders})
        ORDER BY has_fundamentals DESC, COALESCE(market_cap, 0) DESC
        LIMIT 1
        """,
        (*variants, *variants, *variants),
    ).fetchone()

    if row is not None:
        target = _row_to_peer_dict(row)
    else:
        inst = conn.execute(
            f"""
            SELECT symbol, eod_ticker, yahoo_symbol,
                   COALESCE(NULLIF(long_name, ''), NULLIF(short_name, ''), symbol) AS name,
                   exchange, country, currency, sector, industry
            FROM finance_instruments
            WHERE UPPER(symbol) IN ({placeholders})
               OR UPPER(COALESCE(eod_ticker, '')) IN ({placeholders})
               OR UPPER(COALESCE(yahoo_symbol, '')) IN ({placeholders})
            LIMIT 1
            """,
            (*variants, *variants, *variants),
        ).fetchone()
        if inst is not None:
            target = _row_to_peer_dict(dict(inst))
        else:
            idx_row = conn.execute(
                f"""
                SELECT symbol, eod_ticker, yahoo_symbol, name, exchange, sector, industry
                FROM finance_index_constituents
                WHERE UPPER(symbol) IN ({placeholders})
                   OR UPPER(COALESCE(eod_ticker, '')) IN ({placeholders})
                   OR UPPER(COALESCE(yahoo_symbol, '')) IN ({placeholders})
                LIMIT 1
                """,
                (*variants, *variants, *variants),
            ).fetchone()
            target = _row_to_peer_dict(dict(idx_row)) if idx_row is not None else _row_to_peer_dict({"symbol": symbol.upper()})

    # Complément secteur/industrie depuis le snapshot brut EODHD si encore manquant
    if not target["canonical_sector"] or not target["industry"]:
        for sym_try in _symbol_match_variants(target["eod_ticker"] or symbol):
            snap = get_snapshot(db_path, sym_try, "fundamentals", provider="eodhd", include_raw=True)
            raw_eod = snap.get("raw") if isinstance(snap, dict) else None
            if isinstance(raw_eod, dict):
                gen = raw_eod.get("General") if isinstance(raw_eod.get("General"), dict) else {}
                sec = str(gen.get("Sector") or gen.get("GicSector") or "").strip()
                ind = str(gen.get("Industry") or gen.get("GicSubIndustry") or gen.get("GicIndustry") or "").strip()
                if sec and not target["canonical_sector"]:
                    target["sector"] = sec
                    target["canonical_sector"] = canonicalize_peer_sector(sec)
                    target["sector_label"] = sector_label_fr(target["canonical_sector"])
                if ind and not target["industry"]:
                    target["industry"] = ind
                if not target["name"] or target["name"] == target["symbol"]:
                    gen_name = str(gen.get("Name") or "").strip()
                    if gen_name:
                        target["name"] = gen_name
                if target["canonical_sector"] and target["industry"]:
                    break

    return target


def _query_candidate_snapshots(
    conn: sqlite3.Connection,
    *,
    industry: str,
    sector_aliases: list[str],
) -> list[dict[str, Any]]:
    clauses: list[str] = []
    params: list[Any] = []
    if industry:
        clauses.append("LOWER(TRIM(industry)) = ?")
        params.append(industry.strip().lower())
    if sector_aliases:
        placeholders = ",".join("?" for _ in sector_aliases)
        clauses.append(f"LOWER(TRIM(sector)) IN ({placeholders})")
        params.extend(sector_aliases)
    if not clauses:
        return []

    sql = f"""
        SELECT {_SNAPSHOT_SELECT_COLS}
        FROM finance_screener_snapshots
        WHERE COALESCE(asset_type, 'stock') = 'stock'
          AND ({' OR '.join(clauses)})
    """
    rows = conn.execute(sql, tuple(params)).fetchall()
    return [_row_to_peer_dict(r) for r in rows]


def _query_fallback_instrument_peers(
    conn: sqlite3.Connection,
    *,
    industry: str,
    sector_aliases: list[str],
    seen_symbols: set[str],
) -> list[dict[str, Any]]:
    clauses: list[str] = []
    params: list[Any] = []
    if industry:
        clauses.append("LOWER(TRIM(COALESCE(industry, ''))) = ?")
        params.append(industry.strip().lower())
    if sector_aliases:
        placeholders = ",".join("?" for _ in sector_aliases)
        clauses.append(f"LOWER(TRIM(COALESCE(sector, ''))) IN ({placeholders})")
        params.extend(sector_aliases)
    if not clauses:
        return []

    rows = conn.execute(
        f"""
        SELECT symbol, eod_ticker, yahoo_symbol,
               COALESCE(NULLIF(long_name, ''), NULLIF(short_name, ''), symbol) AS name,
               exchange, country, currency, sector, industry
        FROM finance_instruments
        WHERE {' OR '.join(clauses)}
        LIMIT 250
        """,
        tuple(params),
    ).fetchall()
    out: list[dict[str, Any]] = []
    for r in rows:
        item = _row_to_peer_dict(dict(r))
        if item["symbol"] in seen_symbols or item["eod_ticker"] in seen_symbols:
            continue
        out.append(item)
    return out


def _is_same_issuer(target: dict[str, Any], candidate: dict[str, Any]) -> bool:
    target_ids = {
        v
        for v in (
            target.get("symbol"),
            target.get("eod_ticker"),
            target.get("yahoo_symbol"),
        )
        if v
    }
    cand_ids = {
        v
        for v in (
            candidate.get("symbol"),
            candidate.get("eod_ticker"),
            candidate.get("yahoo_symbol"),
        )
        if v
    }
    if target_ids & cand_ids:
        return True
    t_key = normalize_company_dedup_key(target.get("name"), str(target.get("symbol") or ""))
    c_key = normalize_company_dedup_key(candidate.get("name"), str(candidate.get("symbol") or ""))
    return t_key.startswith("name:") and t_key == c_key


def _dedupe_candidates(candidates: list[dict[str, Any]]) -> list[dict[str, Any]]:
    best_by_key: dict[str, dict[str, Any]] = {}
    for item in candidates:
        key = normalize_company_dedup_key(item.get("name"), str(item.get("symbol") or ""))
        prev = best_by_key.get(key)
        if prev is None:
            best_by_key[key] = item
            continue
        prev_rank = (
            1 if prev.get("has_fundamentals") else 0,
            1 if prev.get("match_level") == "industry" else 0,
            _num(prev.get("market_cap")) or -1.0,
        )
        curr_rank = (
            1 if item.get("has_fundamentals") else 0,
            1 if item.get("match_level") == "industry" else 0,
            _num(item.get("market_cap")) or -1.0,
        )
        if curr_rank > prev_rank:
            best_by_key[key] = item
    return list(best_by_key.values())


def get_stock_peers(
    db_path: Path,
    symbol: str,
    *,
    scope: str = "auto",
    geo: str = "all",
    limit: int = 25,
) -> dict[str, Any]:
    """Retourne les concurrents directs (industrie) et pairs sectoriels d'une action (0 crédit API)."""
    clean_scope = scope if scope in ("auto", "industry", "sector") else "auto"
    clean_geo = geo if geo in ("all", "zone", "country") else "all"
    safe_limit = max(1, min(60, int(limit or 25)))

    init_warehouse(db_path)
    with _connect(db_path) as conn:
        target = _resolve_target_snapshot(conn, db_path, symbol)
        canon_sector = target["canonical_sector"]
        industry = target["industry"]
        sector_aliases = _sector_sql_aliases(canon_sector, target["sector"])

        if not canon_sector and not industry:
            return {
                "symbol": target["eod_ticker"] or target["symbol"],
                "target": target,
                "scope_requested": clean_scope,
                "scope_used": "none",
                "geo_filter": clean_geo,
                "counts": {"industry_total": 0, "sector_total": 0, "returned": 0},
                "medians": {k: None for k in _MEDIAN_METRICS},
                "positioning": compute_target_positioning(target, [], {}),
                "peers": [],
            }

        raw_candidates = _query_candidate_snapshots(
            conn,
            industry=industry,
            sector_aliases=sector_aliases,
        )
        seen_syms = {c["symbol"] for c in raw_candidates} | {c["eod_ticker"] for c in raw_candidates}
        if len(raw_candidates) < safe_limit:
            raw_candidates.extend(
                _query_fallback_instrument_peers(
                    conn,
                    industry=industry,
                    sector_aliases=sector_aliases,
                    seen_symbols=seen_syms,
                )
            )

    ind_norm = industry.strip().lower()
    t_zone = str(target.get("market_zone") or "").strip().lower()
    t_country = str(target.get("country") or "").strip().lower()

    enriched: list[dict[str, Any]] = []
    for cand in raw_candidates:
        if _is_same_issuer(target, cand):
            continue
        if clean_geo == "zone" and t_zone and cand.get("market_zone") != t_zone:
            continue
        if clean_geo == "country" and t_country and str(cand.get("country") or "").lower() != t_country:
            continue

        c_ind = str(cand.get("industry") or "").strip().lower()
        c_sec = cand.get("canonical_sector") or ""
        is_same_ind = bool(ind_norm and c_ind and c_ind == ind_norm)
        is_same_sec = bool(canon_sector and c_sec and c_sec == canon_sector)
        if not is_same_ind and not is_same_sec:
            continue

        match_level = "industry" if is_same_ind else "sector"
        cand["match_level"] = match_level
        cand["similarity_score"] = compute_peer_similarity_score(target, cand, match_level=match_level)
        enriched.append(cand)

    deduped = _dedupe_candidates(enriched)
    industry_peers = [p for p in deduped if p["match_level"] == "industry"]
    sector_only_peers = [p for p in deduped if p["match_level"] == "sector"]

    def _sort_key(p: dict[str, Any]) -> tuple[float, float, str]:
        return (
            float(p.get("similarity_score") or 0.0),
            float(_num(p.get("market_cap")) or -1.0),
            str(p.get("symbol") or ""),
        )

    industry_peers.sort(key=_sort_key, reverse=True)
    sector_only_peers.sort(key=_sort_key, reverse=True)

    if clean_scope == "industry":
        selected = industry_peers[:safe_limit]
        scope_used = "industry"
    elif clean_scope == "sector":
        combined = industry_peers + sector_only_peers
        combined.sort(key=_sort_key, reverse=True)
        selected = combined[:safe_limit]
        scope_used = "sector"
    else:
        if len(industry_peers) >= _AUTO_MIN_INDUSTRY_PEERS:
            selected = industry_peers[:safe_limit]
            scope_used = "industry"
        elif industry_peers:
            needed = max(0, safe_limit - len(industry_peers))
            selected = industry_peers + sector_only_peers[:needed]
            scope_used = "mixed" if sector_only_peers[:needed] else "industry"
        else:
            selected = sector_only_peers[:safe_limit]
            scope_used = "sector" if selected else "none"

    medians = compute_peers_medians(selected)
    positioning = compute_target_positioning(target, selected, medians)

    return {
        "symbol": target["eod_ticker"] or target["symbol"],
        "target": target,
        "scope_requested": clean_scope,
        "scope_used": scope_used,
        "geo_filter": clean_geo,
        "counts": {
            "industry_total": len(industry_peers),
            "sector_total": len(industry_peers) + len(sector_only_peers),
            "returned": len(selected),
        },
        "medians": medians,
        "positioning": positioning,
        "peers": selected,
    }
