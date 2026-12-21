"""Tests du Studio de Backtesting Point-in-Time et de l'évaluateur AST sur les divergences."""

from __future__ import annotations

import datetime

import pytest

from app.finance_backtest_ast import evaluate_custom_formula_on_bars
from app.finance_backtest_factors import build_ohlcv_panel
from app.finance_backtest_strategy import (
    TECHNICAL_CATALOG,
    combine_rule_masks,
    convert_screener_config_to_backtest,
)


def _build_synthetic_bars() -> list[dict[str, object]]:
    anchors = [
        (0, 140.0),
        (16, 132.0),
        (22, 95.0),
        (34, 118.0),
        (46, 112.0),
        (68, 91.0),
        (74, 106.0),
    ]
    closes = [0.0] * (anchors[-1][0] + 1)
    for (i0, v0), (i1, v1) in zip(anchors, anchors[1:]):
        span = max(1, i1 - i0)
        for k in range(i0, i1 + 1):
            closes[k] = v0 + (v1 - v0) * ((k - i0) / float(span))

    base = datetime.date(2026, 1, 5)
    out: list[dict[str, object]] = []
    for idx, c in enumerate(closes):
        out.append(
            {
                "date": (base + datetime.timedelta(days=idx)).isoformat(),
                "open": c + 0.2,
                "high": c + 1.2,
                "low": c - 1.2,
                "close": c,
                "adjusted_close": c,
                "volume": 320_000.0 if idx < 30 else 110_000.0,
            }
        )
    return out


def test_backtest_divergence_factors_zero_look_ahead_and_catalog() -> None:
    catalog_ids = {item["key"] for item in TECHNICAL_CATALOG}
    for expected in (
        "mfi_14",
        "cci_20",
        "obv",
        "rsi_div",
        "macd_div",
        "stoch_div",
        "cci_div",
        "mfi_div",
        "obv_div",
        "isopressure_div",
        "div_bull_count",
        "div_bear_count",
    ):
        assert expected in catalog_ids

    bars_full = _build_synthetic_bars()
    panel_full = build_ohlcv_panel(
        {"DIV.PA": bars_full},
        {"DIV.PA": {"currency": "EUR"}},
    )
    rsi_div_full = panel_full.get_feature("rsi_div")["DIV.PA"]
    bull_cnt_full = panel_full.get_feature("div_bull_count")["DIV.PA"]

    # Le creux p2=68 ne doit JAMAIS déclencher à t=68 ni t=69 (avant pivot_right=2 -> t=70)
    assert float(rsi_div_full.iloc[68]) == 0.0
    assert float(rsi_div_full.iloc[69]) == 0.0
    assert float(rsi_div_full.iloc[70]) == 2.0
    assert float(bull_cnt_full.iloc[70]) >= 1.0

    # Preuve d'invariance Point-in-Time : un panneau tronqué à t=69 donne exactement les mêmes signaux passés
    panel_trunc = build_ohlcv_panel(
        {"DIV.PA": bars_full[:70]},
        {"DIV.PA": {"currency": "EUR"}},
    )
    rsi_div_trunc = panel_trunc.get_feature("rsi_div")["DIV.PA"]
    assert float(rsi_div_trunc.iloc[68]) == 0.0
    assert float(rsi_div_trunc.iloc[69]) == 0.0

    mask = combine_rule_masks(
        panel_full,
        [{"left": "rsi_div", "op": "eq", "value": 2}],
        "all",
        default_when_empty=False,
    )
    assert not bool(mask["DIV.PA"].iloc[69])
    assert bool(mask["DIV.PA"].iloc[70])


def test_screener_to_backtest_bridge_and_ast_divergence_functions() -> None:
    converted = convert_screener_config_to_backtest(
        {
            "rules": [
                {"kind": "signal", "field": "rsi_div", "op": "eq", "value": 2},
                {"kind": "metric", "field": "div_bull_count", "op": "gte", "value": 2},
                {"kind": "metric", "field": "roic_pct", "op": "gte", "value": 15.0},
            ],
            "sort_by": "mos_unclestock_pct",
            "sort_dir": "desc",
        },
        name="Qualité + Divergence RSI",
    )
    assert converted["config"]["mode"] == "hybrid"
    assert converted["dropped_fields"] == []
    entry_lefts = [r["left"] for r in converted["config"]["entry_rules"]]
    assert entry_lefts == ["rsi_div", "div_bull_count"]

    bars = _build_synthetic_bars()
    opens = [float(b["open"]) for b in bars]
    highs = [float(b["high"]) for b in bars]
    lows = [float(b["low"]) for b in bars]
    closes = [float(b["close"]) for b in bars]
    vols = [float(b["volume"]) for b in bars]

    bull_ast = evaluate_custom_formula_on_bars(
        "bull_div(rsi(close, 14), 5, 2)", opens, highs, lows, closes, vols
    )
    assert bull_ast[69] == 0.0
    assert bull_ast[70] == 1.0

    div_ast = evaluate_custom_formula_on_bars(
        "divergence(mfi(14), 5, 2)", opens, highs, lows, closes, vols
    )
    assert div_ast[70] in {0.0, 1.0, 2.0, -1.0, -2.0}

    with pytest.raises(ValueError):
        evaluate_custom_formula_on_bars("__import__('os')", opens, highs, lows, closes, vols)
