"""Enrichissement des listes de suivi (Watchlist) avec les indicateurs du Screener & Techniques multi-unités.

Lit en une seule requête SQL batch les snapshots fondamentaux (`finance_screener_snapshots`)
et les indicateurs techniques pré-calculés (`finance_screener_technicals`) pour l'unité demandée
(`day`, `week`, `month`, `quarter`), avec repli à la volée depuis `finance_eod_bars` lorsqu'un
titre suivi n'est pas encore indexé dans le Screener.
"""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any

from .finance_technicals import SUPPORTED_TIMEFRAMES, compute_technical_snapshot
from .finance_warehouse import (
    _connect,
    _norm_sym,
    get_stored_eod_bars,
    resolve_canonical_symbol,
)

# Colonnes fondamentales / valorisation / qualité / scores lues depuis finance_screener_snapshots
_SNAPSHOT_INDICATOR_KEYS: tuple[str, ...] = (
    "market_cap",
    "price",
    "volume",
    "change_1d_pct",
    "change_1w_pct",
    "change_1m_pct",
    "change_3m_pct",
    "change_ytd_pct",
    "change_1y_pct",
    "dist_52w_high_pct",
    "dist_52w_low_pct",
    "pe_ttm",
    "pe_forward",
    "peg_ratio",
    "ev_ebitda",
    "pb_ratio",
    "fcf_yield_pct",
    "dividend_yield_pct",
    "roic_pct",
    "roe_pct",
    "op_margin_pct",
    "net_margin_pct",
    "net_debt_ebitda",
    "debt_to_equity_pct",
    "current_ratio",
    "rev_cagr_3y_pct",
    "eps_cagr_3y_pct",
    "beta",
    "analyst_upside_pct",
    "ih_score",
    "piotroski_f",
    "altman_z",
    "mos_intrinsic_pct",
)

# Colonnes techniques multi-unités lues depuis finance_screener_technicals (repli snapshot en mode day)
_TECHNICAL_INDICATOR_KEYS: tuple[str, ...] = (
    "rel_volume_20d",
    "sma20",
    "sma50",
    "sma200",
    "ema20",
    "ema50",
    "dist_sma50_pct",
    "dist_sma200_pct",
    "rsi_14",
    "macd_line",
    "macd_signal",
    "macd_hist",
    "macd_cross",
    "sma_golden_cross",
    "boll_pct_b",
    "boll_width_pct",
    "adx_14",
    "stoch_k",
    "mfi_14",
    "atr_pct",
    "roc_12",
    "supertrend_dir",
    "isopressure_raw",
    "isopressure_p5",
    "isopressure_p20",
    "isopressure_p50",
    "isopressure_p100",
    "isopressure_p200",
    "isopressure_20_50_diff",
    "isopressure_20_50_dir",
    "isopressure_20_50_cross",
    "isopressure_5_20_cross",
    "rsi_div",
    "macd_div",
    "stoch_div",
    "cci_div",
    "mfi_div",
    "obv_div",
    "isopressure_div",
    "div_bull_count",
    "div_bear_count",
)

_SNAPSHOT_TECH_FALLBACK: frozenset[str] = frozenset(
    {
        "rel_volume_20d",
        "sma20",
        "sma50",
        "sma200",
        "ema20",
        "ema50",
        "dist_sma50_pct",
        "dist_sma200_pct",
        "rsi_14",
        "macd_line",
        "macd_signal",
        "macd_hist",
        "macd_cross",
        "sma_golden_cross",
        "boll_pct_b",
        "boll_width_pct",
        "adx_14",
        "stoch_k",
        "atr_pct",
        "roc_12",
        "supertrend_dir",
    }
)

_QUOTE_OVERRIDE_KEYS: tuple[str, ...] = (
    "price",
    "change_1d_pct",
    "change_1w_pct",
    "change_1m_pct",
    "change_3m_pct",
    "change_ytd_pct",
    "change_1y_pct",
)


def normalize_watchlist_timeframe(timeframe: str | None) -> str:
    """Normalise l'unité technique (`day`, `week`, `month`, `quarter`), repli sur `day`."""
    clean = str(timeframe or "day").strip().lower()
    return clean if clean in SUPPORTED_TIMEFRAMES else "day"


def _parse_sparkline(raw: Any) -> list[float]:
    if isinstance(raw, list):
        return [float(x) for x in raw if isinstance(x, (int, float))]
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list):
                return [float(x) for x in parsed if isinstance(x, (int, float))]
        except (ValueError, TypeError):
            return []
    return []


def _candidate_keys_for_item(db_path: Path, item: dict[str, Any]) -> list[str]:
    """Collecte les clés symboles candidates (canonique + aliases) pour retrouver un snapshot."""
    raw_syms = [
        item.get("eod_ticker"),
        item.get("symbol"),
        item.get("yahoo_symbol"),
    ]
    seen: list[str] = []
    for raw in raw_syms:
        norm = _norm_sym(str(raw or ""))
        if norm and norm not in seen:
            seen.append(norm)
            if db_path.exists():
                canon = _norm_sym(resolve_canonical_symbol(db_path, norm))
                if canon and canon not in seen:
                    seen.append(canon)
    return seen


def _load_snapshots_batch(
    db_path: Path,
    symbols: list[str],
    timeframe: str,
) -> dict[str, dict[str, Any]]:
    """Charge en une requête SQL les indicateurs snapshot + techniques multi-unités."""
    if not symbols or not db_path.exists():
        return {}

    select_parts: list[str] = [
        "s.symbol",
        "s.eod_ticker",
        "s.yahoo_symbol",
        "s.sector",
        "s.has_fundamentals",
        "s.sparkline_json",
    ]
    for col in _SNAPSHOT_INDICATOR_KEYS:
        select_parts.append(f"s.{col}")
    for col in _TECHNICAL_INDICATOR_KEYS:
        if timeframe == "day" and col in _SNAPSHOT_TECH_FALLBACK:
            select_parts.append(f"COALESCE(t.{col}, s.{col}) AS {col}")
        else:
            select_parts.append(f"t.{col} AS {col}")

    marks = ", ".join("?" for _ in symbols)
    sql = f"""
        SELECT {", ".join(select_parts)}
        FROM finance_screener_snapshots s
        LEFT JOIN finance_screener_technicals t
          ON t.symbol = s.symbol AND t.timeframe = ?
        WHERE UPPER(s.symbol) IN ({marks})
           OR UPPER(COALESCE(s.eod_ticker, '')) IN ({marks})
           OR UPPER(COALESCE(s.yahoo_symbol, '')) IN ({marks})
    """
    params: list[Any] = [timeframe, *symbols, *symbols, *symbols]

    by_key: dict[str, dict[str, Any]] = {}
    try:
        with _connect(db_path) as conn:
            rows = conn.execute(sql, params).fetchall()
    except sqlite3.OperationalError:
        return {}

    for row in rows:
        data = dict(row)
        for alias_col in ("symbol", "eod_ticker", "yahoo_symbol"):
            alias = _norm_sym(str(data.get(alias_col) or ""))
            if alias and alias not in by_key:
                by_key[alias] = data
    return by_key


def enrich_watchlist_items_with_indicators(
    db_path: Path,
    items: list[dict[str, Any]],
    *,
    timeframe: str = "day",
) -> list[dict[str, Any]]:
    """Enrichit chaque item de watchlist avec `indicators`, `sparkline`, `sector`, `has_fundamentals`, `timeframe`."""
    if not items:
        return items

    tf = normalize_watchlist_timeframe(timeframe)
    item_candidates: list[list[str]] = [_candidate_keys_for_item(db_path, it) for it in items]
    all_symbols = sorted({sym for cands in item_candidates for sym in cands})
    snapshots_by_key = _load_snapshots_batch(db_path, all_symbols, tf)

    for item, cands in zip(items, item_candidates):
        snap: dict[str, Any] | None = None
        for cand in cands:
            if cand in snapshots_by_key:
                snap = snapshots_by_key[cand]
                break

        indicators: dict[str, float | int | None] = {}
        sparkline: list[float] = []
        sector = ""
        has_fundamentals = False

        if snap is not None:
            sector = str(snap.get("sector") or "")
            has_fundamentals = bool(snap.get("has_fundamentals"))
            sparkline = _parse_sparkline(snap.get("sparkline_json"))
            for key in _SNAPSHOT_INDICATOR_KEYS:
                val = snap.get(key)
                if val is not None:
                    indicators[key] = val
            for key in _TECHNICAL_INDICATOR_KEYS:
                val = snap.get(key)
                if val is not None:
                    indicators[key] = val

        # Si aucun indicateur technique n'est présent (titre non encore indexé dans le screener),
        # calculer à la volée depuis les barres EOD locales de l'entrepôt.
        has_any_tech = any(indicators.get(k) is not None for k in ("rsi_14", "sma20", "isopressure_p20"))
        needs_div_hydrate = has_any_tech and indicators.get("rsi_div") is None and indicators.get("rsi_14") is not None
        if (not has_any_tech or needs_div_hydrate) and db_path.exists() and cands:
            bars: list[dict[str, Any]] = []
            for cand in cands:
                bars = get_stored_eod_bars(db_path, cand, limit=600)
                if bars:
                    break
            if len(bars) >= 5:
                computed = compute_technical_snapshot(bars, interval=tf)
                for key in (*_TECHNICAL_INDICATOR_KEYS, "dist_52w_high_pct", "dist_52w_low_pct", "volume"):
                    val = computed.get(key)
                    if val is not None and indicators.get(key) is None:
                        indicators[key] = val
                if not sparkline:
                    sparkline = _parse_sparkline(computed.get("sparkline"))

        # Priorité aux valeurs de cours / variations fraîches issues du quote watchlist
        for q_key in _QUOTE_OVERRIDE_KEYS:
            q_val = item.get(q_key)
            if q_val is not None:
                indicators[q_key] = q_val
            elif indicators.get(q_key) is not None and item.get(q_key) is None:
                item[q_key] = indicators[q_key]

        item["indicators"] = indicators
        item["sparkline"] = sparkline
        item["sector"] = sector
        item["has_fundamentals"] = has_fundamentals
        item["timeframe"] = tf

    return items
