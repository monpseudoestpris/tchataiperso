"""Tests unitaires d'étanchéité Point-in-Time (anti look-ahead) et de l'évaluateur AST."""

from __future__ import annotations

import datetime
import math
from pathlib import Path

import numpy as np
import pytest

from app.finance_backtest_ast import evaluate_custom_formula_on_bars
from app.finance_backtest_factors import build_ohlcv_panel, populate_pit_fundamentals
from app.finance_backtest_store import (
    extract_pit_filing_dates_map,
    load_bulk_eod_bars_for_backtest,
    load_bulk_fundamental_facts,
)
from app.finance_warehouse import save_snapshot, upsert_eod_bars, upsert_fundamental_facts, upsert_instrument


def _make_daily_bars(start: str, days: int, base_price: float = 100.0) -> list[dict]:
    cur = datetime.date.fromisoformat(start)
    out = []
    for i in range(days):
        while cur.weekday() >= 5:
            cur += datetime.timedelta(days=1)
        px = base_price + i * 0.5
        out.append(
            {
                "date": cur.isoformat(),
                "open": px - 0.2,
                "high": px + 1.0,
                "low": px - 1.0,
                "close": px,
                "adjusted_close": px,
                "volume": 100_000.0,
            }
        )
        cur += datetime.timedelta(days=1)
    return out


def test_pit_fundamentals_strictly_respect_eodhd_filing_date(tmp_path: Path) -> None:
    """Un bilan clos au 2023-12-31 mais publié le 2024-03-18 ne doit JAMAIS fuiter en janvier/février 2024."""
    db_path = tmp_path / "finance_warehouse.db"
    upsert_instrument(db_path, {"symbol": "AI.PA", "currency": "EUR", "short_name": "Air Liquide"})
    bars = _make_daily_bars("2023-06-01", 260, base_price=100.0)
    upsert_eod_bars(db_path, "AI.PA", bars, source="eodhd")

    # Exercice 2022 (publié le 2023-02-20) : NetIncome = 100, Equity = 1000 -> ROE = 10 %
    # Exercice 2023 (publié le 2024-03-18) : NetIncome = 250, Equity = 1000 -> ROE = 25 %
    series = {
        "TotalRevenue": {"2022-12-31": 1000.0, "2023-12-31": 1500.0},
        "EBIT": {"2022-12-31": 150.0, "2023-12-31": 350.0},
        "NetIncome": {"2022-12-31": 100.0, "2023-12-31": 250.0},
        "StockholdersEquity": {"2022-12-31": 1000.0, "2023-12-31": 1000.0},
        "TotalAssets": {"2022-12-31": 2000.0, "2023-12-31": 2200.0},
        "CommonStockSharesOutstanding": {"2022-12-31": 10.0, "2023-12-31": 10.0},
    }
    upsert_fundamental_facts(
        db_path,
        "AI.PA",
        "annual",
        series,
        {k: "income" for k in series},
        source="eodhd",
        currency="EUR",
    )
    raw_eod = {
        "Financials": {
            "Income_Statement": {
                "yearly": {
                    "2022-12-31": {"date": "2022-12-31", "filing_date": "2023-02-20"},
                    "2023-12-31": {"date": "2023-12-31", "filing_date": "2024-03-18"},
                }
            }
        }
    }
    save_snapshot(db_path, "AI.PA", "eodhd", "fundamentals", raw_eod, {"currency": "EUR"}, currency="EUR")

    bars_map, meta_map = load_bulk_eod_bars_for_backtest(db_path, ["AI.PA"])
    filings = extract_pit_filing_dates_map(db_path, ["AI.PA"])
    facts = load_bulk_fundamental_facts(db_path, ["AI.PA"])

    assert filings["AI.PA"]["annual"]["2023-12-31"] == "2024-03-18"

    panel = build_ohlcv_panel(bars_map, meta_map)
    populate_pit_fundamentals(panel, facts, filings)
    roe_df = panel.get_feature("roe_pct")

    # Avant la publication du 2024-03-18 (ex. 2024-02-15), le ROE visible DOIT rester celui de 2022 (10 %)
    roe_feb = roe_df.loc["2024-02-15", "AI.PA"]
    assert math.isclose(roe_feb, 10.0, rel_tol=1e-6)

    # Dès le 2024-03-18, le ROE passe à 25 %
    roe_mar = roe_df.loc["2024-03-18", "AI.PA"]
    assert math.isclose(roe_mar, 25.0, rel_tol=1e-6)


def test_pit_fundamentals_fallback_lag_when_filing_date_missing() -> None:
    """Sans filing_date, le lag prudentiel (+90j annuel) empêche tout usage prématuré du bilan."""
    bars = _make_daily_bars("2023-12-01", 120, base_price=50.0)
    panel = build_ohlcv_panel({"TEST.PA": bars}, {"TEST.PA": {"currency": "EUR", "name": "Test"}})
    facts = {
        "TEST.PA": {
            "annual": {
                "NetIncome": {"2023-12-31": 50.0},
                "StockholdersEquity": {"2023-12-31": 250.0},
                "TotalAssets": {"2023-12-31": 500.0},
                "CommonStockSharesOutstanding": {"2023-12-31": 10.0},
            },
            "quarterly": {},
        }
    }
    populate_pit_fundamentals(panel, facts, {}, annual_lag_days=90)
    roe_df = panel.get_feature("roe_pct")

    # Le 2024-02-15 (< +90j après 2023-12-31), aucune donnée ne doit être disponible
    assert np.isnan(roe_df.loc["2024-02-15", "TEST.PA"])
    # Après le 2024-04-02 (>= 2023-12-31 + 90j), ROE = 20 %
    assert math.isclose(roe_df.loc["2024-04-02", "TEST.PA"], 20.0, rel_tol=1e-6)


def test_total_return_adjustment_scales_intraday_ohlc_and_preserves_gbx() -> None:
    """Vérifie le facteur d'ajustement Total Return et la normalisation du pence britannique (GBX ÷ 100)."""
    bars = [
        {"date": f"2025-01-{d:02d}", "open": 200.0, "high": 220.0, "low": 180.0, "close": 200.0, "adjusted_close": 100.0, "volume": 1000.0}
        for d in range(2, 10)
    ]
    panel = build_ohlcv_panel({"ULVR.L": bars}, {"ULVR.L": {"currency": "GBX", "name": "Unilever"}})
    # 200 GBX ajusté à 100 GBX -> 1.00 GBP, high = 220 * 0.5 * 0.01 = 1.10 GBP, raw_close_major = 2.00 GBP
    assert math.isclose(panel.close_df["ULVR.L"].iloc[0], 1.00, rel_tol=1e-6)
    assert math.isclose(panel.high_df["ULVR.L"].iloc[0], 1.10, rel_tol=1e-6)
    assert math.isclose(panel.low_df["ULVR.L"].iloc[0], 0.90, rel_tol=1e-6)
    assert math.isclose(panel.raw_close_major_df["ULVR.L"].iloc[0], 2.00, rel_tol=1e-6)


def test_custom_ast_formula_evaluation_and_safety() -> None:
    """Vérifie l'évaluation des formules personnalisées et le rejet des syntaxes invalides."""
    bars = _make_daily_bars("2025-01-02", 90, base_price=100.0)
    opens = [b["open"] for b in bars]
    highs = [b["high"] for b in bars]
    lows = [b["low"] for b in bars]
    closes = [b["close"] for b in bars]
    vols = [b["volume"] for b in bars]

    res = evaluate_custom_formula_on_bars("((close - sma(close, 10)) / sma(close, 10)) * 100", opens, highs, lows, closes, vols)
    assert len(res) == 90
    assert res[5] is None
    assert res[-1] is not None and res[-1] > 0

    iso_res = evaluate_custom_formula_on_bars("isopressure(20) > isopressure(50)", opens, highs, lows, closes, vols)
    assert iso_res[-1] in (0.0, 1.0)

    with pytest.raises(ValueError):
        evaluate_custom_formula_on_bars("__import__('os').system('id')", opens, highs, lows, closes, vols)
