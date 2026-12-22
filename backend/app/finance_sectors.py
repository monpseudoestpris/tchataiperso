"""Agrégation locale des tendances sectorielles et sous-sectorielles (0 crédit EODHD).

Calcule les performances agrégées (`1J`, `1S`, `1M`, `3M`, `YTD`, `1A`), la largeur
de marché (`% en hausse`), les sous-secteurs (`industry`) et les Top 5 / Flop 5
actions par secteur GICS à partir de `finance_screener_snapshots`.
"""

from __future__ import annotations

import logging
import math
import sqlite3
import statistics
from pathlib import Path
from typing import Any

from .finance_peers import _SECTOR_ALIAS_MAP, _SECTOR_LABELS_FR
from .finance_warehouse import _connect, get_snapshot, init_warehouse, save_snapshot

_logger = logging.getLogger("uvicorn.error")

VALID_AGGREGATION_MODES: frozenset[str] = frozenset({"cap_weighted", "median", "trimmed_mean"})
VALID_HORIZONS: tuple[str, ...] = ("1d", "1w", "1m", "3m", "ytd", "1y")
_HORIZON_COL_MAP: dict[str, str] = {
    "1d": "change_1d_pct",
    "1w": "change_1w_pct",
    "1m": "change_1m_pct",
    "3m": "change_3m_pct",
    "ytd": "change_ytd_pct",
    "1y": "change_1y_pct",
}

SCOPE_OPTIONS: tuple[dict[str, str], ...] = (
    {"key": "all", "label": "Monde (Tout)", "kind": "zone"},
    {"key": "US", "label": "États-Unis", "kind": "zone"},
    {"key": "Europe", "label": "Europe", "kind": "zone"},
    {"key": "France", "label": "France", "kind": "country"},
    {"key": "Asia", "label": "Asie-Pacifique", "kind": "zone"},
    {"key": "CAC40", "label": "CAC 40", "kind": "index"},
    {"key": "SP500", "label": "S&P 500", "kind": "index"},
    {"key": "NASDAQ100", "label": "NASDAQ 100", "kind": "index"},
    {"key": "EUROSTOXX50", "label": "EURO STOXX 50", "kind": "index"},
    {"key": "DAX40", "label": "DAX 40", "kind": "index"},
    {"key": "FTSE100", "label": "FTSE 100", "kind": "index"},
)

_SCOPE_KEYS: frozenset[str] = frozenset(item["key"] for item in SCOPE_OPTIONS)
_CAP_KEYS: frozenset[str] = frozenset({"all", "mega", "large", "mid", "small"})


def canonicalize_sector(raw: str | None) -> str:
    """Normalise un libellé sectoriel EODHD/Yahoo/FR vers son nom GICS canonique."""
    cleaned = str(raw or "").strip()
    if not cleaned:
        return ""
    return _SECTOR_ALIAS_MAP.get(cleaned.lower(), cleaned)


def sector_label_fr(canonical_sector: str) -> str:
    """Retourne le libellé français d'un secteur canonique."""
    return _SECTOR_LABELS_FR.get(canonical_sector, canonical_sector)


def _finite_float(value: Any) -> float | None:
    if value is None:
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def aggregate_returns(
    pairs: list[tuple[float, float | None]],
    mode: str = "cap_weighted",
) -> float | None:
    """Agrège une série de `(return_pct, market_cap)` selon le mode choisi.

    - `cap_weighted`: moyenne pondérée par capitalisation (repli sur `trimmed_mean` si aucune cap > 0).
    - `median`: médiane exacte.
    - `trimmed_mean`: moyenne tronquée 5 % de chaque côté (si >= 10 valeurs) pour amortir les outliers.
    """
    valid: list[tuple[float, float | None]] = [
        (ret, cap if (cap is not None and cap > 0) else None)
        for ret, cap in pairs
        if math.isfinite(ret)
    ]
    if not valid:
        return None

    values = [ret for ret, _ in valid]
    if mode == "median":
        return round(float(statistics.median(values)), 2)

    if mode == "cap_weighted":
        weighted = [(ret, cap) for ret, cap in valid if cap is not None and cap > 0]
        if weighted:
            total_cap = sum(cap for _, cap in weighted)
            if total_cap > 0:
                avg = sum(ret * cap for ret, cap in weighted) / total_cap
                return round(avg, 2)

    # trimmed_mean (ou repli si aucune capitalisation disponible)
    ordered = sorted(values)
    n = len(ordered)
    if n >= 10:
        cut = max(1, int(n * 0.05))
        if n - 2 * cut >= 1:
            ordered = ordered[cut : n - cut]
    return round(sum(ordered) / len(ordered), 2)


def _breadth_pct(values: list[float]) -> float | None:
    if not values:
        return None
    positives = sum(1 for v in values if v > 0)
    return round((positives / len(values)) * 100.0, 1)


def _build_scope_where(scope: str, cap: str) -> tuple[str, list[Any]]:
    clauses: list[str] = ["asset_type = 'stock'", "COALESCE(is_primary_listing, 1) = 1", "TRIM(sector) != ''"]
    params: list[Any] = []

    if scope == "US":
        clauses.append("(LOWER(market_zone) IN ('us', 'north_america', 'usa') OR LOWER(country) IN ('usa', 'us', 'united states'))")
    elif scope == "Europe":
        clauses.append("LOWER(market_zone) IN ('europe', 'eurozone', 'europe_ex_euro', 'eu')")
    elif scope == "France":
        clauses.append("(LOWER(country) IN ('france', 'fr') OR UPPER(exchange) = 'PA')")
    elif scope == "Asia":
        clauses.append("LOWER(market_zone) IN ('asia', 'asia_pacific', 'apac')")
    elif scope in _SCOPE_KEYS and scope != "all":
        # Filtre par code indice dans indices_csv (ex. "CAC40,EUROSTOXX50")
        clauses.append("(',' || UPPER(indices_csv) || ',' LIKE ?)")
        params.append(f"%,{scope.upper()},%")

    if cap in _CAP_KEYS and cap != "all":
        clauses.append("LOWER(cap_category) = ?")
        params.append(cap)

    return " AND ".join(clauses), params


def _stock_summary(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "symbol": row["symbol"],
        "name": row["name"] or row["symbol"],
        "exchange": row["exchange"],
        "currency": row["currency"],
        "industry": row["industry"],
        "price": _finite_float(row["price"]),
        "market_cap": _finite_float(row["market_cap"]),
        "perf_1d": _finite_float(row["change_1d_pct"]),
        "perf_1w": _finite_float(row["change_1w_pct"]),
        "perf_1m": _finite_float(row["change_1m_pct"]),
        "perf_3m": _finite_float(row["change_3m_pct"]),
        "perf_ytd": _finite_float(row["change_ytd_pct"]),
        "perf_1y": _finite_float(row["change_1y_pct"]),
    }


def _aggregate_group(rows: list[dict[str, Any]], mode: str) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for horizon in VALID_HORIZONS:
        col = _HORIZON_COL_MAP[horizon]
        pairs: list[tuple[float, float | None]] = []
        raw_vals: list[float] = []
        for r in rows:
            val = _finite_float(r.get(col))
            if val is not None:
                pairs.append((val, _finite_float(r.get("market_cap"))))
                raw_vals.append(val)
        out[f"perf_{horizon}"] = aggregate_returns(pairs, mode=mode)
        if horizon in ("1d", "1m", "1y"):
            out[f"breadth_{horizon}_pct"] = _breadth_pct(raw_vals)
    return out


def get_sector_heatmap(
    db_path: Path,
    *,
    mode: str = "cap_weighted",
    scope: str = "all",
    cap: str = "all",
    sort_horizon: str = "1m",
) -> dict[str, Any]:
    """Calcule la heatmap sectorielle complète depuis `finance_screener_snapshots`."""
    safe_mode = mode if mode in VALID_AGGREGATION_MODES else "cap_weighted"
    safe_scope = scope if scope in _SCOPE_KEYS else "all"
    safe_cap = cap if cap in _CAP_KEYS else "all"
    safe_horizon = sort_horizon if sort_horizon in VALID_HORIZONS else "1m"

    if not db_path.exists():
        init_warehouse(db_path)

    where_sql, params = _build_scope_where(safe_scope, safe_cap)
    query = f"""
        SELECT symbol, name, exchange, currency, country, market_zone,
               sector, industry, cap_category, market_cap, price,
               change_1d_pct, change_1w_pct, change_1m_pct,
               change_3m_pct, change_ytd_pct, change_1y_pct,
               computed_at
        FROM finance_screener_snapshots
        WHERE {where_sql}
    """

    with _connect(db_path) as conn:
        raw_rows = conn.execute(query, params).fetchall()

    rows = [dict(r) for r in raw_rows]
    latest_updated_at = max((str(r.get("computed_at") or "") for r in rows), default="") or None

    by_sector: dict[str, list[dict[str, Any]]] = {}
    for r in rows:
        canon = canonicalize_sector(r.get("sector"))
        if not canon:
            continue
        by_sector.setdefault(canon, []).append(r)

    sort_col = _HORIZON_COL_MAP[safe_horizon]
    sectors_payload: list[dict[str, Any]] = []

    for sec_name, sec_rows in by_sector.items():
        agg = _aggregate_group(sec_rows, safe_mode)
        total_cap = sum(
            c for c in (_finite_float(r.get("market_cap")) for r in sec_rows) if c is not None and c > 0
        )

        # Sous-secteurs (industries)
        by_ind: dict[str, list[dict[str, Any]]] = {}
        for r in sec_rows:
            ind_name = str(r.get("industry") or "").strip() or "Autres"
            by_ind.setdefault(ind_name, []).append(r)

        industries_payload: list[dict[str, Any]] = []
        for ind_name, ind_rows in by_ind.items():
            ind_agg = _aggregate_group(ind_rows, safe_mode)
            industries_payload.append(
                {
                    "industry": ind_name,
                    "stock_count": len(ind_rows),
                    "perf_1d": ind_agg["perf_1d"],
                    "perf_1w": ind_agg["perf_1w"],
                    "perf_1m": ind_agg["perf_1m"],
                    "perf_3m": ind_agg["perf_3m"],
                    "perf_ytd": ind_agg["perf_ytd"],
                    "perf_1y": ind_agg["perf_1y"],
                    "breadth_1m_pct": ind_agg["breadth_1m_pct"],
                }
            )
        industries_payload.sort(
            key=lambda it: (
                it.get(f"perf_{safe_horizon}") is None,
                -(it.get(f"perf_{safe_horizon}") or 0.0),
                -it["stock_count"],
            )
        )

        # Top 5 / Flop 5 sur l'horizon de tri
        scored_stocks = [
            (val, r)
            for r in sec_rows
            if (val := _finite_float(r.get(sort_col))) is not None
        ]
        scored_stocks.sort(key=lambda item: item[0], reverse=True)
        top_stocks = [_stock_summary(r) for _, r in scored_stocks[:5]]
        flop_candidates = list(reversed(scored_stocks[-5:])) if len(scored_stocks) > 5 else list(reversed(scored_stocks))
        top_syms = {s["symbol"] for s in top_stocks}
        flop_stocks = [_stock_summary(r) for _, r in flop_candidates if r["symbol"] not in top_syms][:5]

        sectors_payload.append(
            {
                "sector": sec_name,
                "label_fr": sector_label_fr(sec_name),
                "stock_count": len(sec_rows),
                "total_market_cap": round(total_cap, 2) if total_cap > 0 else None,
                "perf_1d": agg["perf_1d"],
                "perf_1w": agg["perf_1w"],
                "perf_1m": agg["perf_1m"],
                "perf_3m": agg["perf_3m"],
                "perf_ytd": agg["perf_ytd"],
                "perf_1y": agg["perf_1y"],
                "breadth_1d_pct": agg["breadth_1d_pct"],
                "breadth_1m_pct": agg["breadth_1m_pct"],
                "breadth_1y_pct": agg["breadth_1y_pct"],
                "industries": industries_payload[:25],
                "top_stocks": top_stocks,
                "flop_stocks": flop_stocks,
            }
        )

    sectors_payload.sort(
        key=lambda it: (
            it.get(f"perf_{safe_horizon}") is None,
            -(it.get(f"perf_{safe_horizon}") or 0.0),
            -it["stock_count"],
        )
    )

    payload: dict[str, Any] = {
        "mode": safe_mode,
        "scope": safe_scope,
        "cap": safe_cap,
        "sort_horizon": safe_horizon,
        "total_stocks": len(rows),
        "sector_count": len(sectors_payload),
        "as_of": latest_updated_at,
        "available_scopes": list(SCOPE_OPTIONS),
        "sectors": sectors_payload,
    }
    cache_key = f"__SECTORS_HEATMAP__:{safe_scope}:{safe_cap}:{safe_mode}"
    if payload["total_stocks"] > 0 and payload["sector_count"] > 0:
        try:
            save_snapshot(db_path, cache_key, "local_cache", "sectors_heatmap_cache", None, payload)
        except (sqlite3.Error, OSError) as exc:
            _logger.debug("Sauvegarde cache sectors_heatmap ignorée : %s", exc)
    else:
        cached = get_snapshot(db_path, cache_key, "sectors_heatmap_cache", max_age_seconds=None)
        if isinstance(cached, dict) and isinstance(cached.get("normalized"), dict):
            restored = dict(cached["normalized"])
            restored["sort_horizon"] = safe_horizon
            return restored
    return payload
