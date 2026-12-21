"""Tests unitaires et d'invariance causale (zéro look-ahead) du moteur de divergences."""

from __future__ import annotations

import datetime
import math

from app.finance_divergences import (
    SIGNAL_BEAR_HIDDEN,
    SIGNAL_BEAR_REGULAR,
    SIGNAL_BULL_HIDDEN,
    SIGNAL_BULL_REGULAR,
    SIGNAL_NONE,
    DivergenceConfig,
    build_causal_divergence_series,
    detect_oscillator_divergences,
    recent_divergence_signal,
)
from app.finance_technicals import compute_multi_timeframe_technicals, compute_technical_snapshot, rsi


def _piecewise_series(anchors: list[tuple[int, float]]) -> list[float]:
    """Interpole linéairement une série entre des points d'ancrage `(index, valeur)`."""
    last_idx = anchors[-1][0]
    out = [0.0] * (last_idx + 1)
    for (i0, v0), (i1, v1) in zip(anchors, anchors[1:]):
        span = max(1, i1 - i0)
        for k in range(i0, i1 + 1):
            out[k] = v0 + (v1 - v0) * ((k - i0) / float(span))
    return out


def _ohlc_from_closes(closes: list[float], spread: float = 0.8) -> tuple[list[float], list[float]]:
    highs = [c + spread for c in closes]
    lows = [c - spread for c in closes]
    return highs, lows


def test_regular_bullish_and_bearish_divergences() -> None:
    # 1) Divergence positive régulière : Prix Lower Low (90 -> 84), Oscillateur Higher Low (22 -> 31)
    closes_bull = _piecewise_series([(0, 110.0), (10, 90.0), (20, 106.0), (32, 84.0), (38, 96.0)])
    osc_bull: list[float | None] = _piecewise_series(
        [(0, 55.0), (10, 22.0), (20, 52.0), (32, 31.0), (38, 50.0)]
    )
    highs_b, lows_b = _ohlc_from_closes(closes_bull)

    divs_bull = detect_oscillator_divergences(highs_b, lows_b, closes_bull, osc_bull)
    reg_bull = [d for d in divs_bull if d.kind == "bullish_regular"]
    assert len(reg_bull) == 1
    d_b = reg_bull[0]
    assert d_b.signal == SIGNAL_BULL_REGULAR
    assert d_b.p1 == 10 and d_b.p2 == 32
    assert d_b.confirm_index == 34  # p2 + pivot_right (2)
    assert d_b.price2 < d_b.price1
    assert d_b.osc2 > d_b.osc1

    # 2) Divergence négative régulière : Prix Higher High (120 -> 128), Oscillateur Lower High (78 -> 66)
    closes_bear = _piecewise_series([(0, 100.0), (12, 120.0), (22, 105.0), (34, 128.0), (40, 112.0)])
    osc_bear: list[float | None] = _piecewise_series(
        [(0, 48.0), (12, 78.0), (22, 46.0), (34, 66.0), (40, 45.0)]
    )
    highs_s, lows_s = _ohlc_from_closes(closes_bear)

    divs_bear = detect_oscillator_divergences(highs_s, lows_s, closes_bear, osc_bear)
    reg_bear = [d for d in divs_bear if d.kind == "bearish_regular"]
    assert len(reg_bear) == 1
    d_s = reg_bear[0]
    assert d_s.signal == SIGNAL_BEAR_REGULAR
    assert d_s.p1 == 12 and d_s.p2 == 34
    assert d_s.confirm_index == 36
    assert d_s.price2 > d_s.price1
    assert d_s.osc2 < d_s.osc1


def test_hidden_bullish_and_bearish_divergences_and_toggle() -> None:
    # Divergence positive cachée : Prix Higher Low (90 -> 95), Oscillateur Lower Low (34 -> 24)
    closes_hb = _piecewise_series([(0, 108.0), (10, 90.0), (20, 112.0), (31, 95.0), (37, 110.0)])
    osc_hb: list[float | None] = _piecewise_series(
        [(0, 58.0), (10, 34.0), (20, 64.0), (31, 24.0), (37, 56.0)]
    )
    h_hb, l_hb = _ohlc_from_closes(closes_hb)

    with_hidden = detect_oscillator_divergences(
        h_hb, l_hb, closes_hb, osc_hb, DivergenceConfig(include_hidden=True)
    )
    assert any(d.kind == "bullish_hidden" and d.signal == SIGNAL_BULL_HIDDEN for d in with_hidden)

    without_hidden = detect_oscillator_divergences(
        h_hb, l_hb, closes_hb, osc_hb, DivergenceConfig(include_hidden=False)
    )
    assert not any(d.kind == "bullish_hidden" for d in without_hidden)

    # Divergence négative cachée : Prix Lower High (125 -> 119), Oscillateur Higher High (65 -> 77)
    closes_hs = _piecewise_series([(0, 102.0), (11, 125.0), (21, 104.0), (33, 119.0), (39, 101.0)])
    osc_hs: list[float | None] = _piecewise_series(
        [(0, 44.0), (11, 65.0), (21, 38.0), (33, 77.0), (39, 42.0)]
    )
    h_hs, l_hs = _ohlc_from_closes(closes_hs)
    divs_hs = detect_oscillator_divergences(
        h_hs, l_hs, closes_hs, osc_hs, DivergenceConfig(include_hidden=True)
    )
    assert any(d.kind == "bearish_hidden" and d.signal == SIGNAL_BEAR_HIDDEN for d in divs_hs)


def test_line_of_sight_rejects_broken_divergence() -> None:
    closes = _piecewise_series(
        [(0, 110.0), (10, 90.0), (16, 102.0), (22, 72.0), (28, 101.0), (34, 85.0), (40, 98.0)]
    )
    osc: list[float | None] = _piecewise_series(
        [(0, 55.0), (10, 20.0), (16, 52.0), (22, 18.0), (28, 54.0), (34, 32.0), (40, 50.0)]
    )
    highs, lows = _ohlc_from_closes(closes)

    divs_strict = detect_oscillator_divergences(
        highs, lows, closes, osc, DivergenceConfig(check_line_of_sight=True, include_hidden=False)
    )
    assert not any(d.p1 == 10 and d.p2 == 34 for d in divs_strict)

    divs_unfiltered = detect_oscillator_divergences(
        highs,
        lows,
        closes,
        osc,
        DivergenceConfig(check_line_of_sight=False, include_hidden=False, max_pivot_steps=3),
    )
    assert any(d.p1 == 10 and d.p2 == 34 and d.signal == SIGNAL_BULL_REGULAR for d in divs_unfiltered)


def test_one_bar_phase_shift_alignment_without_future_leak() -> None:
    closes = _piecewise_series([(0, 110.0), (10, 90.0), (20, 105.0), (32, 85.0), (38, 97.0)])
    osc: list[float | None] = _piecewise_series(
        [(0, 55.0), (10, 22.0), (20, 52.0), (31, 30.0), (32, 34.0), (38, 52.0)]
    )
    highs, lows = _ohlc_from_closes(closes)

    divs = detect_oscillator_divergences(highs, lows, closes, osc)
    reg = [d for d in divs if d.kind == "bullish_regular"]
    assert len(reg) == 1
    assert reg[0].p2 == 32
    assert reg[0].osc_idx2 == 31
    assert reg[0].osc2 == 30.0


def test_strict_zero_look_ahead_truncation_invariance() -> None:
    """Preuve déterministe zéro look-ahead : la valeur causale en `t` est identique sur `bars[:t+1]` et `bars[:N]`."""
    n = 130
    closes = [
        100.0 + 11.0 * math.sin(i * 0.34) - 0.12 * i + 3.5 * math.cos(i * 0.19)
        for i in range(n)
    ]
    highs = [c + 1.1 + 0.3 * abs(math.sin(i)) for i, c in enumerate(closes)]
    lows = [c - 1.1 - 0.3 * abs(math.cos(i)) for i, c in enumerate(closes)]
    rsi_full = rsi(closes, 14)

    cfg = DivergenceConfig(pivot_left=5, pivot_right=2, include_hidden=True)
    full_causal = build_causal_divergence_series(highs, lows, closes, rsi_full, cfg, hold_bars=3)

    for t in range(20, n):
        c_sub = closes[: t + 1]
        h_sub = highs[: t + 1]
        l_sub = lows[: t + 1]
        r_sub = rsi(c_sub, 14)
        sub_causal = build_causal_divergence_series(h_sub, l_sub, c_sub, r_sub, cfg, hold_bars=3)
        assert sub_causal[-1] == full_causal[t], f"Look-ahead détecté à l'indice t={t}"


def test_multi_timeframe_technicals_exposes_divergences_and_handles_zero_volume() -> None:
    closes = _piecewise_series(
        [(0, 120.0), (14, 108.0), (24, 92.0), (34, 106.0), (46, 86.0), (49, 94.0)]
    )
    start_dt = datetime.date(2026, 1, 5)
    bars_with_vol = []
    bars_no_vol = []
    for i, c in enumerate(closes):
        dt = (start_dt + datetime.timedelta(days=i)).isoformat()
        vol = 200_000.0 if i < 30 else 95_000.0
        bars_with_vol.append(
            {"date": dt, "open": c + 0.2, "high": c + 1.0, "low": c - 1.0, "close": c, "volume": vol}
        )
        bars_no_vol.append(
            {"date": dt, "open": c + 0.2, "high": c + 1.0, "low": c - 1.0, "close": c, "volume": 0.0}
        )

    snap = compute_technical_snapshot(bars_with_vol, interval="day")
    assert snap["mfi_14"] is not None
    assert snap["rsi_div"] in {SIGNAL_BULL_REGULAR, SIGNAL_BULL_HIDDEN, SIGNAL_NONE}
    assert isinstance(snap["div_bull_count"], int)
    assert isinstance(snap["div_bear_count"], int)

    snap_idx = compute_technical_snapshot(bars_no_vol, interval="day")
    assert snap_idx["mfi_14"] is None
    assert snap_idx["mfi_div"] is None
    assert snap_idx["obv_div"] is None
    assert snap_idx["rsi_div"] is not None

    mtf = compute_multi_timeframe_technicals(bars_with_vol)
    assert set(mtf) == {"day", "week", "month", "quarter"}
    assert mtf["month"]["rsi_div"] is None
    assert mtf["month"]["div_bull_count"] is None
    assert recent_divergence_signal([1.0] * 10, [0.9] * 10, [0.95] * 10, [50.0] * 10) is None
