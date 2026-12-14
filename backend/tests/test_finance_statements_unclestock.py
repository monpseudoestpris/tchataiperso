"""Tests unitaires pour la vue états financiers & synthèse Uncle Stock (`finance_statements_unclestock.py`)."""

from __future__ import annotations

import json
import sqlite3
import tempfile
from pathlib import Path

from app.finance_statements_unclestock import build_unclestock_statements


def _sample_annual_series() -> dict[str, dict[str, float | None]]:
    return {
        "TotalRevenue": {"2023-12-31": 27610e6, "2024-12-31": 27060e6, "2025-12-31": 26940e6},
        "CostOfRevenue": {"2023-12-31": 11150e6, "2024-12-31": 10010e6, "2025-12-31": 17300e6},
        "GrossProfit": {"2023-12-31": 16460e6, "2024-12-31": 17050e6, "2025-12-31": 9640e6},
        "ResearchAndDevelopment": {"2023-12-31": 309e6, "2024-12-31": 309e6, "2025-12-31": 430e6},
        "SellingGeneralAndAdministration": {"2023-12-31": 5100e6, "2024-12-31": 5170e6, "2025-12-31": 5080e6},
        "OperatingExpense": {"2023-12-31": 11890e6, "2024-12-31": 12100e6, "2025-12-31": 4060e6},
        "OperatingIncome": {"2023-12-31": 4570e6, "2024-12-31": 4950e6, "2025-12-31": 5580e6},
        "EBITDA": {"2023-12-31": 7100e6, "2024-12-31": 7500e6, "2025-12-31": 7880e6},
        "EBIT": {"2023-12-31": 4620e6, "2024-12-31": 5000e6, "2025-12-31": 5310e6},
        "InterestExpense": {"2023-12-31": 465.9e6, "2024-12-31": 468.5e6, "2025-12-31": 439.2e6},
        "PretaxIncome": {"2023-12-31": 4160e6, "2024-12-31": 4530e6, "2025-12-31": 4870e6},
        "TaxProvision": {"2023-12-31": 971e6, "2024-12-31": 1090e6, "2025-12-31": 1230e6},
        "NetIncome": {"2023-12-31": 3080e6, "2024-12-31": 3310e6, "2025-12-31": 3520e6},
        "DilutedEPS": {"2023-12-31": 5.89, "2024-12-31": 5.74, "2025-12-31": 6.10},
        "DilutedAverageShares": {"2023-12-31": 522.27e6, "2024-12-31": 576.46e6, "2025-12-31": 575.79e6},
        "CommonStockSharesOutstanding": {"2023-12-31": 522.27e6, "2024-12-31": 576.46e6, "2025-12-31": 575.79e6},
        # Balance Sheet
        "CashAndCashEquivalents": {"2023-12-31": 1620e6, "2024-12-31": 1920e6, "2025-12-31": 3560e6},
        "CashCashEquivalentsAndShortTermInvestments": {"2023-12-31": 1620e6, "2024-12-31": 1920e6, "2025-12-31": 3560e6},
        "AccountsReceivable": {"2023-12-31": 3040e6, "2024-12-31": 3000e6, "2025-12-31": 2500e6},
        "Inventory": {"2023-12-31": 2030e6, "2024-12-31": 2190e6, "2025-12-31": 2130e6},
        "CurrentAssets": {"2023-12-31": 7820e6, "2024-12-31": 8350e6, "2025-12-31": 9590e6},
        "NetPPE": {"2023-12-31": 23650e6, "2024-12-31": 25540e6, "2025-12-31": 24510e6},
        "GoodwillAndIntangibleAssets": {"2023-12-31": 15830e6, "2024-12-31": 16670e6, "2025-12-31": 15290e6},
        "TotalAssets": {"2023-12-31": 48330e6, "2024-12-31": 51870e6, "2025-12-31": 51910e6},
        "AccountsPayable": {"2023-12-31": 3310e6, "2024-12-31": 3320e6, "2025-12-31": 3000e6},
        "ShortTermDebt": {"2023-12-31": 2510e6, "2024-12-31": 2910e6, "2025-12-31": 2570e6},
        "CurrentLiabilities": {"2023-12-31": 8800e6, "2024-12-31": 9480e6, "2025-12-31": 8760e6},
        "LongTermDebt": {"2023-12-31": 8530e6, "2024-12-31": 8400e6, "2025-12-31": 10030e6},
        "TotalLiabilitiesNetMinorityInterest": {"2023-12-31": 23290e6, "2024-12-31": 24250e6, "2025-12-31": 24970e6},
        "TotalDebt": {"2023-12-31": 12110e6, "2024-12-31": 12450e6, "2025-12-31": 13600e6},
        "StockholdersEquity": {"2023-12-31": 24320e6, "2024-12-31": 26860e6, "2025-12-31": 26210e6},
        "RetainedEarnings": {"2023-12-31": 19140e6, "2024-12-31": 22270e6, "2025-12-31": 21010e6},
        # Cash Flow
        "DepreciationAndAmortization": {"2023-12-31": 2480e6, "2024-12-31": 2510e6, "2025-12-31": 2560e6},
        "StockBasedCompensation": {"2023-12-31": 39.6e6, "2024-12-31": 38.0e6, "2025-12-31": 0.0},
        "ChangeInWorkingCapital": {"2023-12-31": -184.4e6, "2024-12-31": -155.1e6, "2025-12-31": -226.0e6},
        "OperatingCashFlow": {"2023-12-31": 6260e6, "2024-12-31": 6320e6, "2025-12-31": 6350e6},
        "CapitalExpenditure": {"2023-12-31": -3390e6, "2024-12-31": -3530e6, "2025-12-31": -3840e6},
        "InvestingCashFlow": {"2023-12-31": -3080e6, "2024-12-31": -3580e6, "2025-12-31": -3790e6},
        "CashDividendsPaid": {"2023-12-31": -1580e6, "2024-12-31": -1770e6, "2025-12-31": -1960e6},
        "FinancingCashFlow": {"2023-12-31": -3480e6, "2024-12-31": -2810e6, "2025-12-31": -140.3e6},
        "FreeCashFlow": {"2023-12-31": 2870e6, "2024-12-31": 2790e6, "2025-12-31": 2510e6},
    }


def _sample_semiannual_series() -> dict[str, dict[str, float | None]]:
    """Publications semestrielles (S1 2025, S2 2025, S1 2026) -> déclenche TTM 06/26 et Récent 06/26."""
    return {
        "TotalRevenue": {"2025-06-30": 13400e6, "2025-12-31": 13540e6, "2026-06-30": 13510e6},
        "OperatingIncome": {"2025-06-30": 2700e6, "2025-12-31": 2880e6, "2026-06-30": 2860e6},
        "NetIncome": {"2025-06-30": 1700e6, "2025-12-31": 1820e6, "2026-06-30": 1720e6},
        "OperatingCashFlow": {"2025-06-30": 3100e6, "2025-12-31": 3250e6, "2026-06-30": 3110e6},
        "CapitalExpenditure": {"2025-06-30": -1900e6, "2025-12-31": -1940e6, "2026-06-30": -1900e6},
        "TotalAssets": {"2025-12-31": 51910e6, "2026-06-30": 56280e6},
        "CurrentAssets": {"2025-12-31": 9590e6, "2026-06-30": 9960e6},
        "CurrentLiabilities": {"2025-12-31": 8760e6, "2026-06-30": 11460e6},
        "TotalLiabilitiesNetMinorityInterest": {"2025-12-31": 24970e6, "2026-06-30": 29020e6},
        "StockholdersEquity": {"2025-12-31": 26210e6, "2026-06-30": 26520e6},
        "CashAndCashEquivalents": {"2025-12-31": 3560e6, "2026-06-30": 2060e6},
        "CashCashEquivalentsAndShortTermInvestments": {"2025-12-31": 3560e6, "2026-06-30": 2060e6},
        "TotalDebt": {"2025-12-31": 13600e6, "2026-06-30": 17260e6},
    }


def _find_row(sections: list[dict], key: str) -> dict:
    for sec in sections:
        for row in sec["rows"]:
            if row["key"] == key:
                return row
    raise AssertionError(f"Row {key!r} not found")


def test_build_unclestock_statements_sections_and_ttm_recent():
    payload = build_unclestock_statements(
        _sample_annual_series(),
        _sample_semiannual_series(),
        currency="EUR",
        reporting_currency="EUR",
        earnings_history=[{"date": "2025-12-31", "surprise_pct": -2.18}],
    )

    ann = payload["annual"]
    assert [c["key"] for c in ann["columns"]] == ["2023-12-31", "2024-12-31", "2025-12-31", "TTM"]
    assert ann["columns"][-1]["label"] == "TTM 06/26"
    assert [c["key"] for c in ann["balance_columns"]] == ["2023-12-31", "2024-12-31", "2025-12-31", "RECENT"]
    assert ann["balance_columns"][-1]["label"] == "Récent 06/26"

    # Vérifier le calcul TTM (S2 2025 + S1 2026)
    rev_row = _find_row(ann["income"], "us_inc_revenue")
    assert rev_row["label_en"] == "Revenue"
    assert rev_row["label_fr"] == "Chiffre d'affaires"
    assert rev_row["values"][-1] == 13540e6 + 13510e6

    # Vérifier CE = Total Assets - Current Liabilities (y compris sur Récent 06/26) + formula_terms
    ce_row = _find_row(ann["balance"], "us_bal_ce")
    assert ce_row["is_total"] is True
    assert ce_row["values"][-1] == 56280e6 - 11460e6
    assert ce_row["formula_terms"] is not None
    assert len(ce_row["formula_terms"]) == 2
    assert ce_row["formula_terms"][0]["values"][-1] == 56280e6
    assert ce_row["formula_terms"][1]["values"][-1] == 11460e6

    # Vérifier NIBCL, Net Cash, CFO Payout, SBC/Rev, Earnings Surprise
    nibcl_row = _find_row(ann["balance"], "us_bal_nibcl")
    assert nibcl_row["values"][2] == 8760e6 - 2570e6

    payout_row = _find_row(ann["cashflow"], "us_cf_payout")
    assert payout_row["values"][2] == round(1960e6 / 6350e6 * 100.0, 4)

    surp_row = _find_row(ann["income"], "us_inc_eps_surp")
    assert surp_row["values"][2] == -2.18


def test_build_unclestock_summary_with_warehouse_db():
    with tempfile.TemporaryDirectory() as tmp:
        db_path = Path(tmp) / "warehouse.db"
        conn = sqlite3.connect(str(db_path))
        conn.execute(
            """
            CREATE TABLE finance_screener_snapshots (
                symbol TEXT PRIMARY KEY, eod_ticker TEXT, yahoo_symbol TEXT,
                currency TEXT, market_cap REAL, price REAL, volume REAL,
                avg_volume_20d REAL, change_1d_pct REAL, change_ytd_pct REAL,
                pe_ttm REAL, peg_ratio REAL, ev_ebitda REAL, pb_ratio REAL,
                dividend_yield_pct REAL, net_debt_ebitda REAL, current_ratio REAL,
                beta REAL, analyst_upside_pct REAL, bars_date TEXT,
                scores_json TEXT, metrics_json TEXT
            )
            """
        )
        conn.execute(
            """
            INSERT INTO finance_screener_snapshots VALUES (
                'AI.PA', 'AI.PA', 'AI.PA', 'EUR', 120530000000, 189.50, 300600,
                855050, -1.80, 30.07, 32.4, 2.1, 17.37, 4.5,
                1.78, 2.3, 0.87, 0.55, -31.4, '2026-12-11', ?, ?
            )
            """,
            (
                json.dumps({"uncle_stock": 45}),
                json.dumps({"iv_unclestock": 75.52, "roce_pct": 21.21, "croic_pct": 9.75}),
            ),
        )
        conn.execute(
            """
            CREATE TABLE finance_eod_bars (
                symbol TEXT, bar_date TEXT, open REAL, high REAL, low REAL,
                close REAL, adjusted_close REAL, volume REAL
            )
            """
        )
        conn.executemany(
            "INSERT INTO finance_eod_bars VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            [
                ("AI.PA", "2026-01-02", 145.0, 146.5, 141.29, 145.69, 145.69, 800000),
                ("AI.PA", "2026-12-10", 191.0, 196.0, 190.0, 192.96, 192.96, 900000),
                ("AI.PA", "2026-12-11", 192.0, 193.24, 188.76, 189.50, 189.50, 300600),
            ],
        )
        conn.commit()
        conn.close()

        payload = build_unclestock_statements(
            _sample_annual_series(),
            _sample_semiannual_series(),
            currency="EUR",
            reporting_currency="EUR",
            db_path=db_path,
            canonical_symbol="AI.PA",
        )
        summary = payload["summary"]
        assert len(summary["stock"]) == 12
        assert len(summary["key_fundamentals"]) == 23

        st_last = next(r for r in summary["stock"] if r["key"] == "st_last")
        assert st_last["left"]["display"] == "2026-12-11"
        assert st_last["right"]["display"] == "189.50 EUR"

        kf_iv = next(r for r in summary["key_fundamentals"] if r["key"] == "kf_iv")
        assert kf_iv["left"]["display"] == "75.52 EUR"

        kf_fcf = next(r for r in summary["key_fundamentals"] if r["key"] == "kf_fcf_score")
        assert kf_fcf["right"]["display"] == "45"
