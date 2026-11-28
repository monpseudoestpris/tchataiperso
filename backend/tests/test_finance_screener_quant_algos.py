"""Tests unitaires des algorithmes quantitatifs, forensiques, sectoriels et techniques (`finance_screener_quant_algos.py`)."""

from __future__ import annotations

import datetime

from app.finance_screener_metrics import convert_amount_to_eur
from app.finance_screener_quant_algos import compute_quant_algo_screener_metrics


def _make_steady_uptrend_bars(count: int = 420) -> list[dict]:
    """Construit une série haussière régulière (Frog-in-the-Pan continu, Phase 2 Weinstein, Minervini 7/7)."""
    start = datetime.date(2024, 1, 2)
    bars: list[dict] = []
    price = 50.0
    day_offset = 0
    for i in range(count):
        dt = start + datetime.timedelta(days=day_offset)
        while dt.weekday() >= 5:
            day_offset += 1
            dt = start + datetime.timedelta(days=day_offset)
        day_offset += 1
        # 4 petites hausses sur 5 séances -> information continue régulière
        step_pct = 0.0045 if (i % 5 != 0) else -0.0020
        prev = price
        price = round(price * (1.0 + step_pct), 4)
        # Compression progressive de volatilité sur les 60 dernières séances (VCP / Squeeze)
        tail = count - i
        amp = 0.008 if tail <= 10 else (0.018 if tail <= 30 else 0.032)
        vol = 90_000 if tail <= 5 else 150_000
        # Dernière séance : Pocket Pivot sur volume supérieur aux baisses récentes près de la SMA10
        if i == count - 1:
            vol = 260_000
        bars.append(
            {
                "date": dt.isoformat(),
                "open": round(prev, 4),
                "high": round(max(prev, price) * (1.0 + amp * 0.5), 4),
                "low": round(min(prev, price) * (1.0 - amp * 0.5), 4),
                "close": price,
                "adjusted_close": price,
                "volume": vol,
            }
        )
    return bars


def test_quant_algos_momentum_weinstein_minervini_amihud_and_forensic():
    bars = _make_steady_uptrend_bars(420)
    dates = ["2022-12-31", "2023-12-31", "2024-12-31", "2025-12-31"]
    ann_series = {
        "TotalRevenue": {d: v for d, v in zip(dates, [100e6, 120e6, 150e6, 195e6])},
        "GrossProfit": {d: v for d, v in zip(dates, [65e6, 80e6, 102e6, 136e6])},
        "EBIT": {d: v for d, v in zip(dates, [18e6, 24e6, 33e6, 48e6])},
        "NetIncome": {d: v for d, v in zip(dates, [14e6, 19e6, 26e6, 38e6])},
        "OperatingCashFlow": {d: v for d, v in zip(dates, [20e6, 26e6, 36e6, 52e6])},
        "CapitalExpenditure": {d: v for d, v in zip(dates, [-4e6, -5e6, -6e6, -7e6])},
        "DepreciationAndAmortization": {d: v for d, v in zip(dates, [5e6, 6e6, 7e6, 8e6])},
        "TotalAssets": {d: v for d, v in zip(dates, [110e6, 125e6, 145e6, 170e6])},
        "CurrentAssets": {d: v for d, v in zip(dates, [55e6, 65e6, 80e6, 102e6])},
        "CurrentLiabilities": {d: v for d, v in zip(dates, [25e6, 27e6, 30e6, 32e6])},
        "TotalLiabilitiesNetMinorityInterest": {d: v for d, v in zip(dates, [45e6, 46e6, 48e6, 48e6])},
        "StockholdersEquity": {d: v for d, v in zip(dates, [65e6, 79e6, 97e6, 122e6])},
        "RetainedEarnings": {d: v for d, v in zip(dates, [30e6, 44e6, 62e6, 88e6])},
        "LongTermDebt": {d: v for d, v in zip(dates, [15e6, 14e6, 12e6, 10e6])},
        "TotalDebt": {d: v for d, v in zip(dates, [18e6, 16e6, 14e6, 12e6])},
        "CashAndCashEquivalents": {d: v for d, v in zip(dates, [22e6, 25e6, 30e6, 35e6])},
        "CommonStockSharesOutstanding": {d: v for d, v in zip(dates, [10.0e6, 9.8e6, 9.6e6, 9.3e6])},
        "CashDividendsPaid": {d: v for d, v in zip(dates, [-3e6, -4e6, -5e6, -6e6])},
        "RepurchaseOfCapitalStock": {d: v for d, v in zip(dates, [-2e6, -4e6, -6e6, -10e6])},
        "StockBasedCompensation": {d: v for d, v in zip(dates, [2e6, 2.5e6, 3e6, 4e6])},
        "TaxProvision": {d: v for d, v in zip(dates, [4e6, 5e6, 7e6, 10e6])},
        "PretaxIncome": {d: v for d, v in zip(dates, [18e6, 24e6, 33e6, 48e6])},
    }
    eod_fund = {
        "Earnings": {
            "History": {
                "2025-03-31": {"date": "2025-03-31", "epsActual": 0.85, "epsEstimate": 0.80, "surprisePercent": 6.25},
                "2025-06-30": {"date": "2025-06-30", "epsActual": 0.92, "epsEstimate": 0.86, "surprisePercent": 6.98},
                "2025-09-30": {"date": "2025-09-30", "epsActual": 1.01, "epsEstimate": 0.95, "surprisePercent": 6.32},
                "2025-12-31": {"date": "2025-12-31", "epsActual": 1.28, "epsEstimate": 1.02, "surprisePercent": 25.49},
            }
        }
    }

    out = compute_quant_algo_screener_metrics(
        currency="EUR",
        sector="Technology",
        industry="Software - Infrastructure",
        cur_p=bars[-1]["close"],
        market_cap=650e6,
        altman_z=3.1,
        bars=bars,
        ann_series=ann_series,
        ann_dates=dates,
        eod_fund=eod_fund,
        rev_yoy_pct=30.0,
        convert_to_eur_fn=convert_amount_to_eur,
    )

    # Liquidité Amihud & cotation continue
    assert out["zero_vol_days_pct"] == 0.0
    assert out["amihud_illiq"] is not None and out["amihud_illiq"] > 0

    # Momentum 12-1, Volatilité 36M, Risk-Adj Momentum & Frog-in-the-Pan continu (< 0)
    assert out["mom_12_1_pct"] is not None and out["mom_12_1_pct"] > 30.0
    assert out["vol_36m_pct"] is not None and out["vol_36m_pct"] > 0
    assert out["risk_adj_mom_score"] is not None and out["risk_adj_mom_score"] > 1.0
    assert out["frog_in_pan_id"] is not None and out["frog_in_pan_id"] < -0.3

    # PEAD / SUE
    assert out["earnings_surprise_pct"] == 25.49
    assert out["sue_score"] is not None and out["sue_score"] > 1.5

    # Forensique & routage Z'' (Technology -> altman_z_double_prime retenu dans altman_z_adapted)
    assert out["altman_z_double_prime"] is not None and out["altman_z_double_prime"] > 6.0
    assert out["altman_z_adapted"] == out["altman_z_double_prime"]
    assert out["tata_accruals_pct"] is not None and out["tata_accruals_pct"] < 0  # CFO > RN -> accruals sains
    assert out["fs_score_10"] == 10.0
    assert out["roiic_3y_pct"] is not None and out["roiic_3y_pct"] > 30.0
    assert out["net_payout_yield_pct"] is not None and out["net_payout_yield_pct"] > 2.0
    assert out["rule_of_40_sbc_adj_pct"] is not None and out["rule_of_40_sbc_adj_pct"] > 45.0

    # Tendance structurelle : Minervini 7/7, Weinstein Phase 2, Mansfield RS > 0, Pocket Pivot
    assert out["minervini_7_rules"] == 7
    assert out["weinstein_stage"] == 2
    assert out["mansfield_rs"] is not None and out["mansfield_rs"] > 0
    assert out["pocket_pivot_signal"] == 1
    assert out["atr_ratio_5_60"] is not None and out["atr_ratio_5_60"] < 0.75


def test_sector_routing_financials_reits_disables_altman_and_computes_ffo_rotce():
    dates = ["2024-12-31", "2025-12-31"]
    ann_series = {
        "NetIncome": {dates[0]: 40e6, dates[1]: 50e6},
        "DepreciationAndAmortization": {dates[0]: 70e6, dates[1]: 80e6},
        "TotalAssets": {dates[0]: 1_800e6, dates[1]: 2_000e6},
        "TotalLiabilitiesNetMinorityInterest": {dates[0]: 900e6, dates[1]: 950e6},
        "StockholdersEquity": {dates[0]: 900e6, dates[1]: 1_050e6},
        "GoodwillAndIntangibleAssets": {dates[0]: 50e6, dates[1]: 50e6},
        "TotalDebt": {dates[0]: 820e6, dates[1]: 850e6},
        "CashAndCashEquivalents": {dates[0]: 90e6, dates[1]: 100e6},
        "RetainedEarnings": {dates[0]: 200e6, dates[1]: 220e6},
        "WorkingCapital": {dates[0]: 40e6, dates[1]: 50e6},
        "EBIT": {dates[0]: 90e6, dates[1]: 105e6},
    }
    out = compute_quant_algo_screener_metrics(
        currency="EUR",
        sector="Real Estate",
        industry="REIT - Retail",
        cur_p=25.0,
        market_cap=1_300e6,
        altman_z=1.4,
        bars=[],
        ann_series=ann_series,
        ann_dates=dates,
        eod_fund=None,
        rev_yoy_pct=8.0,
        convert_to_eur_fn=convert_amount_to_eur,
    )
    assert out["altman_z_double_prime"] is None
    assert out["altman_z_adapted"] is None
    # FFO = 50M + 80M = 130M -> P/FFO = 1300 / 130 = 10.0x
    assert out["p_ffo"] == 10.0
    # LTV = (850 - 100) / 2000 = 37.5 %
    assert out["ltv_pct"] == 37.5
    # ROTCE = 50 / (1050 - 50) = 5.0 %
    assert out["rotce_pct"] == 5.0
