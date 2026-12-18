"""Calcul déterministe des niveaux d'achat, supports/résistances, Stop-Loss et R/R.

S'appuie exclusivement sur les barres OHLCV locales (`finance_warehouse.db`, 0 crédit EODHD)
et réutilise les indicateurs de `finance_technicals.py`.
"""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any

from .config import Settings
from .finance_technicals import (
    aggregate_bars,
    atr,
    bollinger,
    ema,
    iso_pressure,
    normalize_split_adjusted_bars,
    rex_oscillator,
    rsi,
    sma,
    supertrend,
)
from .finance_warehouse import get_stored_eod_bars, warehouse_db_path

_MAX_BATCH_SYMBOLS = 10
_SUPPORTED_TF = {"day", "week", "month", "quarter"}


def _r(val: float | None, digits: int = 2) -> float | None:
    if val is None:
        return None
    return round(float(val), digits)


def _norm_clean_bars(bars: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return normalize_split_adjusted_bars(bars)


def _find_swing_pivots(
    highs: list[float],
    lows: list[float],
    *,
    windows: tuple[int, ...] = (5, 12),
) -> tuple[list[float], list[float]]:
    n = len(highs)
    swing_lows: list[float] = []
    swing_highs: list[float] = []
    for w in windows:
        if n < (2 * w + 1):
            continue
        for i in range(w, n - w):
            lo_win = lows[i - w : i + w + 1]
            hi_win = highs[i - w : i + w + 1]
            if lows[i] <= min(lo_win):
                swing_lows.append(lows[i])
            if highs[i] >= max(hi_win):
                swing_highs.append(highs[i])
    return swing_lows, swing_highs


def _cluster_levels(levels: list[float], tolerance_pct: float = 0.015) -> list[float]:
    if not levels:
        return []
    ordered = sorted(levels)
    clusters: list[list[float]] = [[ordered[0]]]
    for val in ordered[1:]:
        anchor = sum(clusters[-1]) / len(clusters[-1])
        if anchor > 0 and abs(val - anchor) / anchor <= tolerance_pct:
            clusters[-1].append(val)
        else:
            clusters.append([val])
    # Garder les clusters triés par représentativité (taille puis proximité)
    return [sum(c) / len(c) for c in clusters]


def _resolve_symbol_in_warehouse(db_path: Path, raw_symbol: str) -> tuple[str, dict[str, Any]]:
    """Résout le ticker canonique dans `finance_warehouse.db` et lit son résumé fondamental."""
    clean = str(raw_symbol or "").strip().upper()
    if not clean or not db_path.exists():
        return clean, {}
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=30.0)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA mmap_size=0;")
        row = conn.execute(
            """
            SELECT symbol, eod_ticker, yahoo_symbol, name, currency, sector,
                   pe_ttm, roic_pct, piotroski_f, ih_score, mos_intrinsic_pct,
                   has_fundamentals, metrics_json
            FROM finance_screener_snapshots
            WHERE UPPER(symbol) = ? OR UPPER(eod_ticker) = ? OR UPPER(yahoo_symbol) = ?
            LIMIT 1
            """,
            (clean, clean, clean),
        ).fetchone()
        if row is None and "." not in clean:
            row = conn.execute(
                """
                SELECT symbol, eod_ticker, yahoo_symbol, name, currency, sector,
                       pe_ttm, roic_pct, piotroski_f, ih_score, mos_intrinsic_pct,
                       has_fundamentals, metrics_json
                FROM finance_screener_snapshots
                WHERE UPPER(symbol) LIKE ?
                ORDER BY market_cap DESC
                LIMIT 1
                """,
                (f"{clean}.%",),
            ).fetchone()

        snapshot_meta: dict[str, Any] = {}
        resolved_sym = clean
        if row is not None:
            resolved_sym = str(row["symbol"] or clean).upper()
            try:
                extra = json.loads(row["metrics_json"] or "{}")
                if not isinstance(extra, dict):
                    extra = {}
            except ValueError:
                extra = {}
            snapshot_meta = {
                "name": row["name"] or resolved_sym,
                "currency": row["currency"] or "",
                "sector": row["sector"] or "",
                "pe_ttm": _r(row["pe_ttm"], 2),
                "roic_pct": _r(row["roic_pct"], 2),
                "piotroski_f": row["piotroski_f"],
                "ih_score": _r(row["ih_score"], 1),
                "mos_intrinsic_pct": _r(row["mos_intrinsic_pct"], 2),
                "intrinsic_value_avg": _r(extra.get("intrinsic_value_avg"), 2)
                if isinstance(extra.get("intrinsic_value_avg"), (int, float))
                else None,
                "has_fundamentals": bool(row["has_fundamentals"]),
            }
        return resolved_sym, snapshot_meta
    except sqlite3.Error:
        return clean, {}
    finally:
        conn.close()


def _pick_nearest_below(candidates: list[float], ref: float, max_count: int = 3) -> list[float]:
    below = sorted({round(v, 4) for v in candidates if 0 < v < ref * 0.997}, reverse=True)
    return below[:max_count]


def _pick_nearest_above(candidates: list[float], ref: float, max_count: int = 3) -> list[float]:
    above = sorted({round(v, 4) for v in candidates if v > ref * 1.003})
    return above[:max_count]


def _build_zone(label: str, anchors: list[float], last_close: float, atr_val: float, rationale: str) -> dict[str, Any] | None:
    valid = [a for a in anchors if a > 0]
    if not valid:
        return None
    mid = sum(valid) / len(valid)
    band = max(atr_val * 0.35, mid * 0.008) if atr_val > 0 else mid * 0.012
    low_b = max(0.01, mid - band)
    high_b = mid + band
    discount_pct = ((mid - last_close) / last_close) * 100.0 if last_close > 0 else 0.0
    return {
        "label": label,
        "entry_low": round(low_b, 2),
        "entry_high": round(high_b, 2),
        "entry_mid": round(mid, 2),
        "vs_current_pct": round(discount_pct, 2),
        "rationale": rationale,
    }


def compute_stock_buy_levels(
    settings: Settings,
    symbol: str,
    *,
    timeframe: str = "day",
) -> dict[str, Any]:
    """Calcule les zones d'achat, supports, résistances, Fibonacci, Stop-Loss ATR et R/R."""
    tf = (timeframe or "day").strip().lower()
    if tf not in _SUPPORTED_TF:
        tf = "day"

    db_path = warehouse_db_path(settings)
    resolved_sym, meta = _resolve_symbol_in_warehouse(db_path, symbol)
    raw_bars = get_stored_eod_bars(db_path, resolved_sym, limit=650)
    if not raw_bars and resolved_sym != symbol.strip().upper():
        raw_bars = get_stored_eod_bars(db_path, symbol.strip().upper(), limit=650)

    clean_daily = _norm_clean_bars(raw_bars)
    tf_bars = clean_daily if tf == "day" else aggregate_bars(clean_daily, tf)
    if len(tf_bars) < 20:
        return {
            "symbol": resolved_sym or symbol.strip().upper(),
            "timeframe": tf,
            "error": (
                f"Historique local insuffisant ({len(tf_bars)} barre(s) en '{tf}') pour calculer "
                "des niveaux techniques fiables (minimum 20 barres)."
            ),
            "fundamentals": meta or None,
        }

    window_bars = tf_bars[-260:]
    opens = [float(b.get("open") if b.get("open") is not None else b["close"]) for b in window_bars]
    closes = [b["close"] for b in window_bars]
    highs = [b["high"] for b in window_bars]
    lows = [b["low"] for b in window_bars]
    volumes = [float(b.get("volume") or 0.0) for b in window_bars]
    last_close = closes[-1]
    last_date = window_bars[-1]["date"]

    sma20_v = sma(closes, 20)[-1]
    sma50_v = sma(closes, 50)[-1]
    sma200_v = sma(closes, 200)[-1]
    ema20_v = ema(closes, 20)[-1]
    ema50_v = ema(closes, 50)[-1]
    rsi14_v = rsi(closes, 14)[-1]
    atr14_v = atr(highs, lows, closes, 14)[-1]
    atr_eff = float(atr14_v) if atr14_v and atr14_v > 0 else last_close * 0.02
    atr_pct = (atr_eff / last_close) * 100.0 if last_close > 0 else None

    boll_res = bollinger(closes, 20, 2.0)
    boll_low = boll_res["lower"][-1]
    boll_mid = boll_res["mid"][-1]
    boll_up = boll_res["upper"][-1]

    st_res = supertrend(highs, lows, closes, 10, 3.0)
    st_dir = st_res["direction"][-1]
    st_line = st_res["value"][-1]

    rex_res = rex_oscillator(opens, highs, lows, closes, 14, 14)
    rex_val = rex_res["rex"][-1]
    rex_sig = rex_res["signal"][-1]
    rex_dir = (
        "bullish"
        if (rex_val is not None and rex_sig is not None and rex_val > rex_sig)
        else (
            "bearish"
            if (rex_val is not None and rex_sig is not None and rex_val < rex_sig)
            else "neutral"
        )
    )

    iso_res = iso_pressure(highs, lows, closes, volumes)
    iso_p20 = iso_res["p20"][-1]
    iso_p50 = iso_res["p50"][-1]
    iso_diff = (iso_p20 - iso_p50) if (iso_p20 is not None and iso_p50 is not None) else None
    iso_dir = (
        "bullish"
        if (iso_diff is not None and iso_diff > 0)
        else ("bearish" if (iso_diff is not None and iso_diff < 0) else "neutral")
    )

    # Pivots / swings & clustering
    sw_lows, sw_highs = _find_swing_pivots(highs, lows)
    clustered_supports = _cluster_levels(sw_lows, tolerance_pct=0.015)
    clustered_resistances = _cluster_levels(sw_highs, tolerance_pct=0.015)
    supports = [round(v, 2) for v in _pick_nearest_below(clustered_supports, last_close, max_count=3)]
    resistances = [round(v, 2) for v in _pick_nearest_above(clustered_resistances, last_close, max_count=3)]

    # Retracements Fibonacci sur le range récent (120 dernières barres)
    fib_slice_hi = highs[-120:]
    fib_slice_lo = lows[-120:]
    swing_high_120 = max(fib_slice_hi)
    swing_low_120 = min(fib_slice_lo)
    span_120 = max(0.0, swing_high_120 - swing_low_120)
    fib_382 = swing_high_120 - 0.382 * span_120 if span_120 > 0 else None
    fib_500 = swing_high_120 - 0.500 * span_120 if span_120 > 0 else None
    fib_618 = swing_high_120 - 0.618 * span_120 if span_120 > 0 else None

    # Construction de 3 zones d'achat hiérarchisées sous le cours (ou proches du cours)
    z1_candidates: list[float] = []
    z1_reasons: list[str] = []
    for lbl, val in (("EMA20", ema20_v), ("SMA20", sma20_v), ("Support proche", supports[0] if supports else None), ("Fib 38,2%", fib_382)):
        if val is not None and val <= last_close * 1.015 and val >= last_close * 0.85:
            z1_candidates.append(float(val))
            z1_reasons.append(f"{lbl} ({val:.2f})")
    if not z1_candidates:
        fallback_z1 = supports[0] if supports else (last_close - 0.8 * atr_eff)
        z1_candidates.append(float(fallback_z1))
        z1_reasons.append("Repli -0,8×ATR" if not supports else f"Support ({supports[0]:.2f})")

    z2_candidates: list[float] = []
    z2_reasons: list[str] = []
    for lbl, val in (
        ("SMA50", sma50_v),
        ("EMA50", ema50_v),
        ("Bollinger basse", boll_low),
        ("Supertrend", st_line if st_dir == 1 else None),
        ("Fib 50%", fib_500),
        ("Support majeur", supports[1] if len(supports) > 1 else (supports[0] if supports else None)),
    ):
        if val is not None and val < last_close * 0.99:
            z2_candidates.append(float(val))
            z2_reasons.append(f"{lbl} ({val:.2f})")
    if not z2_candidates:
        z2_candidates.append(max(0.01, last_close - 2.0 * atr_eff))
        z2_reasons.append("Repli -2,0×ATR")

    z3_candidates: list[float] = []
    z3_reasons: list[str] = []
    for lbl, val in (
        ("SMA200", sma200_v),
        ("Fib 61,8%", fib_618),
        ("Support profond", supports[2] if len(supports) > 2 else None),
    ):
        if val is not None and val < last_close * 0.97:
            z3_candidates.append(float(val))
            z3_reasons.append(f"{lbl} ({val:.2f})")

    zone_1 = _build_zone("Zone 1 · Repli court terme", z1_candidates, last_close, atr_eff, ", ".join(z1_reasons[:3]))
    zone_2 = _build_zone("Zone 2 · Support intermédiaire", z2_candidates, last_close, atr_eff, ", ".join(z2_reasons[:3]))
    zone_3 = _build_zone("Zone 3 · Repli profond / Valeur", z3_candidates, last_close, atr_eff, ", ".join(z3_reasons[:3])) if z3_candidates else None

    # Stop-Loss & Objectifs par rapport à l'entrée principale (Zone 1 si proche, sinon Zone 2)
    primary_zone = zone_1 or zone_2
    entry_ref = float(primary_zone["entry_mid"]) if primary_zone else last_close
    below_supports = [s for s in supports if s < entry_ref * 0.985]
    if below_supports:
        stop_loss = min(below_supports[0] - 0.5 * atr_eff, entry_ref - 1.5 * atr_eff)
    else:
        stop_loss = entry_ref - 1.8 * atr_eff
    stop_loss = max(0.01, round(stop_loss, 2))
    risk = max(0.01, entry_ref - stop_loss)
    stop_dist_pct = ((stop_loss - entry_ref) / entry_ref) * 100.0 if entry_ref > 0 else 0.0

    tp_2r = round(entry_ref + 2.0 * risk, 2)
    tp_3r = round(entry_ref + 3.0 * risk, 2)
    nearest_res = resistances[0] if resistances else None
    rr_to_res = round((nearest_res - entry_ref) / risk, 2) if (nearest_res and nearest_res > entry_ref) else None

    # Estimation de valeur intrinsèque si mos_intrinsic_pct existe mais intrinsic_value_avg manque
    iv_avg = meta.get("intrinsic_value_avg")
    mos_pct = meta.get("mos_intrinsic_pct")
    if iv_avg is None and isinstance(mos_pct, (int, float)) and mos_pct < 95:
        denom = 1.0 - (float(mos_pct) / 100.0)
        if denom > 0.05:
            iv_avg = round(last_close / denom, 2)

    return {
        "symbol": resolved_sym,
        "name": meta.get("name") or resolved_sym,
        "currency": meta.get("currency") or "",
        "sector": meta.get("sector") or "",
        "timeframe": tf,
        "bars_count": len(tf_bars),
        "bars_date": last_date,
        "current_price": round(last_close, 2),
        "trend": {
            "supertrend_dir": "bullish" if st_dir == 1 else ("bearish" if st_dir == -1 else "neutral"),
            "supertrend_level": _r(st_line, 2),
            "rex": _r(rex_val, 3),
            "rex_signal": _r(rex_sig, 3),
            "rex_dir": rex_dir,
            "isopressure_p20": _r(iso_p20, 2),
            "isopressure_p50": _r(iso_p50, 2),
            "isopressure_20_50_diff": _r(iso_diff, 2),
            "isopressure_20_50_dir": iso_dir,
            "rsi_14": _r(rsi14_v, 2),
            "atr_14": round(atr_eff, 2),
            "atr_pct": _r(atr_pct, 2),
            "sma20": _r(sma20_v, 2),
            "sma50": _r(sma50_v, 2),
            "sma200": _r(sma200_v, 2),
            "ema20": _r(ema20_v, 2),
            "ema50": _r(ema50_v, 2),
            "bollinger": {"lower": _r(boll_low, 2), "mid": _r(boll_mid, 2), "upper": _r(boll_up, 2)},
        },
        "levels": {
            "supports": supports,
            "resistances": resistances,
            "fibonacci_120": {
                "swing_low": round(swing_low_120, 2),
                "swing_high": round(swing_high_120, 2),
                "fib_382": _r(fib_382, 2),
                "fib_500": _r(fib_500, 2),
                "fib_618": _r(fib_618, 2),
            },
        },
        "buy_zones": [z for z in (zone_1, zone_2, zone_3) if z is not None],
        "risk_plan": {
            "reference_entry": round(entry_ref, 2),
            "stop_loss": stop_loss,
            "stop_distance_pct": round(stop_dist_pct, 2),
            "targets": {
                "first_resistance": nearest_res,
                "rr_at_first_resistance": rr_to_res,
                "target_2r": tp_2r,
                "target_3r": tp_3r,
            },
        },
        "fundamentals": {
            "intrinsic_value_avg": iv_avg,
            "mos_intrinsic_pct": mos_pct,
            "pe_ttm": meta.get("pe_ttm"),
            "roic_pct": meta.get("roic_pct"),
            "piotroski_f": meta.get("piotroski_f"),
            "ih_score": meta.get("ih_score"),
        }
        if meta
        else None,
    }


def compute_batch_buy_levels(
    settings: Settings,
    symbols: list[str],
    *,
    timeframe: str = "day",
) -> dict[str, Any]:
    """Calcule les niveaux d'achat pour une liste de 1 à 10 tickers."""
    cleaned: list[str] = []
    for raw in symbols:
        s = str(raw or "").strip().upper()
        if s and s not in cleaned:
            cleaned.append(s)
        if len(cleaned) >= _MAX_BATCH_SYMBOLS:
            break
    if not cleaned:
        return {"error": "Fournissez au moins un ticker dans `symbols`."}
    items = [compute_stock_buy_levels(settings, sym, timeframe=timeframe) for sym in cleaned]
    return {
        "timeframe": (timeframe or "day").strip().lower(),
        "count": len(items),
        "items": items,
    }
