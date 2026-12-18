"""Tests unitaires du module de valorisation intrinsèque (`backend/app/finance_intrinsic.py`)."""

from __future__ import annotations

from app.finance_intrinsic import (
    _buffett_ddm_bv,
    _pv_5y_plus_perpetuity,
    compute_intrinsic_valuations,
    compute_rcagr_67,
)


def test_guide_numerical_building_blocks():
    # Exemple DCF FCF : FCFF0 = 100M, g = 4%, WACC = 9%, NetDebt = 250M, NCI = 20M, N = 50M -> 20.88
    tot_pv, pv_5y, pv_tv = _pv_5y_plus_perpetuity(100e6, 0.04, 0.09)
    assert round(pv_5y / 1e6, 2) == 435.26
    assert round(pv_tv / 1e6, 2) == 878.60
    iv_dcf = (tot_pv - 270e6) / 50e6
    assert round(iv_dcf, 2) == 20.88

    # DCF No Growth : (100/0.09 - 270) / 50 = 16.82
    iv_ng = (100e6 / 0.09 - 270e6) / 50e6
    assert round(iv_ng, 2) == 16.82

    # Buffett DDM + BV : BVPS=30, Div=1.20, gD=3%, gB=5%, Ke=10% -> 8.51 + 18.84 = 27.35
    iv_b, pv_divs, pv_bv10 = _buffett_ddm_bv(1.20, 0.03, 30.0, 0.05, 0.10)
    assert round(pv_divs, 2) == 8.51
    assert round(pv_bv10, 2) == 18.84
    assert round(iv_b, 2) == 27.35

    # Residual Income : BVPS=30, EPS=4, Ke=10%, g=3% -> RI0=1 -> 30 + 4.12 + 7.20 = 41.32
    pv_ri, pv_ri5, pv_ritv = _pv_5y_plus_perpetuity(1.0, 0.03, 0.10)
    assert round(pv_ri5, 2) == 4.12
    assert round(pv_ritv, 2) == 7.20
    assert round(30.0 + pv_ri, 2) == 41.32


def test_rcagr_67_steady_and_volatile_series():
    steady = [100.0 * (1.10 ** i) for i in range(8)]
    g_prudent, g_raw = compute_rcagr_67(steady)
    assert g_raw is not None and abs(g_raw - 0.10) < 1e-4
    assert g_prudent is not None and abs(g_prudent - 0.10) < 1e-4

    # Série avec trop de zéros/négatifs -> refusé (< 67%)
    mostly_neg = [-10.0, -5.0, -2.0, 10.0]
    assert compute_rcagr_67(mostly_neg) == (None, None)


def test_compute_intrinsic_valuations_full_suite():
    dates = ["2021-12-31", "2022-12-31", "2023-12-31", "2024-12-31", "2025-12-31"]
    shares = 50_000_000.0
    ann_series = {
        "TotalRevenue": {d: 800e6 * (1.06 ** i) for i, d in enumerate(dates)},
        "GrossProfit": {d: 400e6 * (1.06 ** i) for i, d in enumerate(dates)},
        "OperatingIncome": {d: 110e6 * (1.05 ** i) for i, d in enumerate(dates)},
        "EBITDA": {d: 130e6 * (1.06 ** i) for i, d in enumerate(dates)},
        "InterestExpense": {d: 10e6 for d in dates},
        "PretaxIncome": {d: 100e6 * (1.05 ** i) for i, d in enumerate(dates)},
        "TaxProvision": {d: 25e6 * (1.05 ** i) for i, d in enumerate(dates)},
        "NetIncome": {d: 80e6 * (1.06 ** i) for i, d in enumerate(dates)},
        "DilutedEPS": {d: (80e6 * (1.06 ** i)) / shares for i, d in enumerate(dates)},
        "CommonStockSharesOutstanding": {d: shares for d in dates},
        "StockholdersEquity": {d: 500e6 + 60e6 * i for i, d in enumerate(dates)},
        "GoodwillAndIntangibleAssets": {d: 50e6 for d in dates},
        "TotalDebt": {d: 300e6 for d in dates},
        "CashCashEquivalentsAndShortTermInvestments": {d: 50e6 for d in dates},
        "OperatingCashFlow": {d: 120e6 * (1.05 ** i) for i, d in enumerate(dates)},
        "CapitalExpenditure": {d: -25e6 for d in dates},
        "FreeCashFlow": {d: 120e6 * (1.05 ** i) - 25e6 for i, d in enumerate(dates)},
        "CashDividendsPaid": {d: -20e6 * (1.04 ** i) for i, d in enumerate(dates)},
        "SellingGeneralAndAdministration": {d: 120e6 for d in dates},
    }
    bars = [
        {"date": "2021-12-30", "close": 16.0, "adjusted_close": 16.0},
        {"date": "2022-12-30", "close": 17.0, "adjusted_close": 17.0},
        {"date": "2023-12-29", "close": 18.0, "adjusted_close": 18.0},
        {"date": "2024-12-31", "close": 19.0, "adjusted_close": 19.0},
        {"date": "2025-12-31", "close": 20.0, "adjusted_close": 20.0},
    ]

    res = compute_intrinsic_valuations(
        ann_series=ann_series,
        dates=dates,
        current_price=20.0,
        currency="EUR",
        country_iso3="FRA",
        beta=1.1,
        minority_interest=20_000_000.0,
        preferred_stock=0.0,
        piotroski_score=7,
        bars=bars,
    )

    assert res["available"] is True
    assert res["cost_of_capital"]["wacc_pct"] >= res["cost_of_capital"]["wacc_floor_pct"]
    assert res["owner_returns"]["total_owner_return_pct"] is not None
    assert res["owner_returns"]["net_owner_return_pct"] is not None
    assert res["owner_returns"]["forward_rate_of_return_pct"] is not None

    # Vérifier la présence des 13 composantes pondérées + méthodes complémentaires
    by_id = {m["id"]: m for m in res["methods"]}
    weighted = [m for m in res["methods"] if m["category"] == "weighted"]
    assert sum(m["weight"] for m in weighted) == 30
    assert by_id["current_price"]["status_unclestock"] == "valid"
    assert by_id["current_price"]["status_corrected"] == "excluded"

    # Graham Formula distingue mode littéral vs parenthèses globales
    assert by_id["graham_formula"]["unclestock_value"] != by_id["graham_formula"]["corrected_value"]
    # EPV distingue pré-impôts (littéral) vs NOPAT (corrigé)
    assert by_id["epv"]["unclestock_value"] > by_id["epv"]["corrected_value"]
    # Value Driver retranche dette nette / minoritaires en mode corrigé
    assert by_id["value_driver"]["unclestock_value"] > by_id["value_driver"]["corrected_value"]

    assert res["summary"]["unclestock"]["intrinsic_value"] > 0
    assert res["summary"]["corrected"]["intrinsic_value"] > 0
    assert len(res["scenarios"]) == 3
    assert res["sensitivity"] is not None and len(res["sensitivity"]["rows"]) == 5


def test_compute_intrinsic_valuations_excludes_negative_earnings():
    dates = ["2024-12-31", "2025-12-31"]
    ann_series = {
        "NetIncome": {"2024-12-31": -10e6, "2025-12-31": -15e6},
        "DilutedEPS": {"2024-12-31": -1.0, "2025-12-31": -1.5},
        "CommonStockSharesOutstanding": {"2024-12-31": 10e6, "2025-12-31": 10e6},
        "StockholdersEquity": {"2024-12-31": 50e6, "2025-12-31": 35e6},
        "FreeCashFlow": {"2024-12-31": -5e6, "2025-12-31": -8e6},
        "EBITDA": {"2024-12-31": -2e6, "2025-12-31": -4e6},
    }
    res = compute_intrinsic_valuations(
        ann_series=ann_series,
        dates=dates,
        current_price=5.0,
        currency="USD",
    )
    by_id = {m["id"]: m for m in res["methods"]}
    assert by_id["dcf_fcf"]["status_corrected"] == "excluded"
    assert by_id["graham_formula"]["status_corrected"] == "excluded"
    assert by_id["graham_number"]["status_corrected"] == "excluded"
    assert by_id["ebitda_7_5x"]["status_corrected"] == "excluded"
    # Anti-Value Trap : les méthodes en échec économique (<= 0) gardent leur poids au dénominateur (contribution 0 €)
    corr_sum = res["summary"]["corrected"]
    assert corr_sum["methods_zeroed"] >= 8
    assert corr_sum["weight_used"] >= 23
    assert corr_sum["intrinsic_value"] < 1.0
    assert res["scenarios"] == []


def test_cyclical_loss_trap_stellantis_like_penalizes_failed_models_and_ma_book_jump():
    """Régression STLAP.PA : fusion M&A doublant les actions + bascule en pertes (-20 Md€, FCF -14 Md€)."""
    dates = ["2020-12-31", "2021-12-31", "2022-12-31", "2023-12-31", "2024-12-31", "2025-12-31"]
    shares_hist = [1.5e9, 3.1e9, 3.1e9, 3.0e9, 2.95e9, 2.89e9]  # Fusion 2021 doublant le nombre d'actions
    equity_hist = [25e9, 56e9, 72e9, 82e9, 81e9, 60e9]
    rev_hist = [48e9, 149e9, 180e9, 190e9, 157e9, 153.5e9]
    ni_hist = [2.2e9, 14.2e9, 16.8e9, 18.6e9, 5.5e9, -22.4e9]
    fcf_hist = [1.5e9, 8.5e9, 10.9e9, 12.3e9, -7.1e9, -13.8e9]
    ebitda_hist = [5.4e9, 21.7e9, 27.9e9, 30.5e9, 12.6e9, -15.3e9]
    div_hist = [-0.5e9, -3.0e9, -3.3e9, -4.2e9, -4.6e9, -2.0e9]

    ann_series = {
        "TotalRevenue": dict(zip(dates, rev_hist)),
        "OperatingIncome": dict(zip(dates, [2.8e9, 15.9e9, 21.1e9, 23.0e9, 5.4e9, -22.2e9])),
        "EBITDA": dict(zip(dates, ebitda_hist)),
        "NetIncome": dict(zip(dates, ni_hist)),
        "DilutedEPS": {d: ni / sh for d, ni, sh in zip(dates, ni_hist, shares_hist)},
        "CommonStockSharesOutstanding": dict(zip(dates, shares_hist)),
        "StockholdersEquity": dict(zip(dates, equity_hist)),
        "GoodwillAndIntangibleAssets": {d: 45e9 for d in dates},
        "TotalDebt": dict(zip(dates, [15e9, 33e9, 29e9, 29e9, 37e9, 46e9])),
        "NetDebt": dict(zip(dates, [-5e9, -18e9, -23e9, -19e9, 0.14e9, 14.6e9])),
        "OperatingCashFlow": dict(zip(dates, [6e9, 18.6e9, 20.0e9, 22.5e9, 4.0e9, -4.65e9])),
        "CapitalExpenditure": {d: -9e9 for d in dates},
        "FreeCashFlow": dict(zip(dates, fcf_hist)),
        "CashDividendsPaid": dict(zip(dates, div_hist)),
    }
    qtr_series = {
        "TotalRevenue": {
            "2025-06-30": 74.26e9,
            "2025-09-30": 37.21e9,
            "2025-12-31": 79.24e9,  # S2 2025 (6 mois : 74.26 + 79.24 = 153.50 = FY25)
            "2026-03-31": 38.13e9,
            "2026-06-30": 43.48e9,
            "2026-09-30": 37.61e9,
        },
        "DilutedEPS": {
            "2025-06-30": -0.78,
            "2025-09-30": 0.0,
            "2025-12-31": -6.96,
            "2026-03-31": 0.13,
            "2026-06-30": 0.09,
            "2026-09-30": -0.16,
        },
        "FreeCashFlow": {
            "2025-06-30": -3.1e9,
            "2025-12-31": -10.7e9,
            "2026-03-31": -4.8e9,
            "2026-06-30": -1.9e9,
            "2026-09-30": -2.4e9,
        },
        "TotalAssets": {"2026-09-30": 214.4e9},
        "StockholdersEquity": {"2026-09-30": 61.3e9},
        "CurrentAssets": {"2026-09-30": 73.1e9},
        "TotalDebt": {"2026-09-30": 56.0e9},
        "NetDebt": {"2026-09-30": 26.3e9},
    }
    res = compute_intrinsic_valuations(
        ann_series=ann_series,
        dates=dates,
        current_price=3.18,
        currency="EUR",
        country_iso3="NLD",
        beta=1.25,
        dividend_yield_pct=0.0,
        piotroski_score=2,
        qtr_series=qtr_series,
    )
    corr = res["summary"]["corrected"]
    # Plus jamais de VI aberrante à 52 € (+94 % MoS) sur une cyclique qui brûle 14+ Md€ de cash :
    assert corr["methods_zeroed"] >= 9
    assert corr["weight_used"] == 29
    assert corr["intrinsic_value"] < 8.0


def test_rcagr_67_incorporates_fractional_ttm_point():
    dates = ["2021-12-31", "2022-12-31", "2023-12-31", "2024-12-31", "2025-12-31"]
    vals = [100.0, 112.0, 125.0, 140.0, 157.0]
    g_ann_only, _ = compute_rcagr_67(vals, dates=dates)
    g_with_slowdown, _ = compute_rcagr_67(vals, dates=dates, ttm_point=("2026-09-30", 115.0))
    assert g_ann_only is not None and g_with_slowdown is not None
    assert g_with_slowdown < g_ann_only - 0.03
    # Si le TTM bascule dans le rouge sur une série courte (2 positifs / 4 = 50 % < 67 %), rCAGR est invalidé
    g_turned_neg, _ = compute_rcagr_67([100.0, 110.0, -5.0], dates=["2023-12-31", "2024-12-31", "2025-12-31"], ttm_point=("2026-09-30", -12.0))
    assert g_turned_neg is None


def test_ttm_cash_nopat_subtracts_da_and_graham_allows_negative_growth():
    dates = ["2021-12-31", "2022-12-31", "2023-12-31", "2024-12-31", "2025-12-31"]
    shares = 100_000_000.0
    ann_series = {
        "TotalRevenue": {d: 5000e6 for d in dates},
        "OperatingIncome": {d: 500e6 for d in dates},
        "EBITDA": {d: 900e6 for d in dates},
        "DepreciationAndAmortization": {d: 400e6 for d in dates},
        "InterestExpense": {d: 40e6 for d in dates},
        "PretaxIncome": {d: 460e6 for d in dates},
        "TaxProvision": {d: 115e6 for d in dates},
        "NetIncome": {d: 350e6 * (0.97 ** i) for i, d in enumerate(dates)},
        "DilutedEPS": {d: (350e6 * (0.97 ** i)) / shares for i, d in enumerate(dates)},
        "CommonStockSharesOutstanding": {d: shares for d in dates},
        "StockholdersEquity": {d: 2000e6 for d in dates},
        "TotalDebt": {d: 1000e6 for d in dates},
        "CashCashEquivalentsAndShortTermInvestments": {d: 200e6 for d in dates},
        "OperatingCashFlow": {d: 850e6 for d in dates},
        "CapitalExpenditure": {d: -420e6 for d in dates},
        "FreeCashFlow": {d: 430e6 for d in dates},
        "CashDividendsPaid": {d: -100e6 for d in dates},
    }
    qtr_series = {
        "OperatingCashFlow": {
            "2025-06-30": 212.5e6,
            "2025-09-30": 212.5e6,
            "2025-12-31": 212.5e6,
            "2026-03-31": 212.5e6,
        },
        "DepreciationAndAmortization": {
            "2025-06-30": 100e6,
            "2025-09-30": 100e6,
            "2025-12-31": 100e6,
            "2026-03-31": 100e6,
        },
    }
    res_ann = compute_intrinsic_valuations(
        ann_series=ann_series, dates=dates, current_price=30.0, currency="EUR", country_iso3="FRA", beta=1.0
    )
    res_ttm = compute_intrinsic_valuations(
        ann_series=ann_series, dates=dates, current_price=30.0, currency="EUR", country_iso3="FRA", beta=1.0, qtr_series=qtr_series
    )
    vd_ann = next(m for m in res_ann["methods"] if m["id"] == "value_driver")["corrected_value"]
    vd_ttm = next(m for m in res_ttm["methods"] if m["id"] == "value_driver")["corrected_value"]
    assert vd_ann is not None and vd_ttm is not None
    # Avec D&A soustrait en TTM, Value Driver ne doit plus doubler dès qu'un trimestre TTM existe
    assert abs(vd_ttm - vd_ann) / vd_ann < 0.05

    # Graham Formula sur BPA décroissant (-6%/an) : ne doit pas être artificiellement planché à g=0%
    gf = next(m for m in res_ann["methods"] if m["id"] == "graham_formula")
    assert gf["intermediates"]["g_capped_pct"] < 0.0
    assert gf["corrected_value"] is not None and gf["corrected_value"] < gf["intermediates"]["eps"] * 5.0


def test_bank_excludes_fcf_based_models():
    """Sur une banque, DCF FCF, DCF No Growth et Value Driver sont exclus (unavailable), mais Buffett & RIM restent actifs."""
    dates = ["2021-12-31", "2022-12-31", "2023-12-31", "2024-12-31", "2025-12-31"]
    shares = 1_000_000_000.0
    ann_series = {
        "TotalRevenue": {d: 50e9 for d in dates},
        "OperatingIncome": {d: 18e9 for d in dates},
        "EBITDA": {d: 20e9 for d in dates},
        "DepreciationAndAmortization": {d: 2e9 for d in dates},
        "InterestExpense": {d: 5e9 for d in dates},
        "PretaxIncome": {d: 15e9 for d in dates},
        "TaxProvision": {d: 3.5e9 for d in dates},
        "NetIncome": {d: 11.5e9 for d in dates},
        "DilutedEPS": {d: 11.5 for d in dates},
        "CommonStockSharesOutstanding": {d: shares for d in dates},
        "StockholdersEquity": {d: 100e9 for d in dates},
        "TotalDebt": {d: 300e9 for d in dates},
        "CashCashEquivalentsAndShortTermInvestments": {d: 250e9 for d in dates},
        "OperatingCashFlow": {d: 80e9 for d in dates},
        "CapitalExpenditure": {d: -1e9 for d in dates},
        "FreeCashFlow": {d: 79e9 for d in dates},
        "CashDividendsPaid": {d: -4e9 for d in dates},
    }
    res = compute_intrinsic_valuations(
        ann_series=ann_series,
        dates=dates,
        current_price=120.0,
        currency="SEK",
        country_iso3="SWE",
        beta=1.0,
        sector="Financial Services",
        industry="Banks - Regional",
    )
    by_id = {m["id"]: m for m in res["methods"]}
    for mid in ("dcf_fcf", "dcf_fcf_no_growth", "value_driver"):
        assert by_id[mid]["status_corrected"] == "unavailable"
        assert by_id[mid]["corrected_value"] is None
    assert by_id["buffett"]["corrected_value"] is not None
    assert by_id["residual_income"]["corrected_value"] is not None



def test_extract_consensus_revenue_growth():
    from app.finance_intrinsic import extract_consensus_revenue_growth

    # Cas nominal 0y + +1y avec >= 2 analystes
    payload = {
        "Earnings": {
            "Trend": {
                "2026-12-31": {"period": "0y", "revenueEstimateGrowth": "-0.04", "earningsEstimateNumberOfAnalysts": "4"},
                "2027-12-31": {"period": "+1y", "revenueEstimateGrowth": "0.10", "earningsEstimateNumberOfAnalysts": "3"},
                "2026-09-30": {"period": "0q", "revenueEstimateGrowth": "0.50", "earningsEstimateNumberOfAnalysts": "4"},
            }
        }
    }
    rg, n = extract_consensus_revenue_growth(payload)
    assert rg == 0.03
    assert n == 4

    # Rejet si < 2 analystes
    low_cov = {"Earnings": {"Trend": {"2026-12-31": {"period": "0y", "revenueEstimateGrowth": "0.12", "earningsEstimateNumberOfAnalysts": "1"}}}}
    rg_low, n_low = extract_consensus_revenue_growth(low_cov)
    assert rg_low is None and n_low == 1

    # Bornage [-15%, +20%]
    extreme = {"Earnings": {"Trend": {"2026-12-31": {"period": "0y", "revenueEstimateGrowth": "0.85", "earningsEstimateNumberOfAnalysts": "6"}}}}
    rg_ext, _ = extract_consensus_revenue_growth(extreme)
    assert rg_ext == 0.20

    assert extract_consensus_revenue_growth(None) == (None, 0)


def test_dcf_consensus_blend_and_fallback():
    dates = ["2021-12-31", "2022-12-31", "2023-12-31", "2024-12-31", "2025-12-31"]
    shares = 100_000_000.0
    base = {
        "TotalRevenue": {d: 10e9 * (1.10**i) for i, d in enumerate(dates)},
        "OperatingIncome": {d: 2e9 * (1.10**i) for i, d in enumerate(dates)},
        "EBITDA": {d: 2.5e9 * (1.10**i) for i, d in enumerate(dates)},
        "DepreciationAndAmortization": {d: 0.5e9 for d in dates},
        "InterestExpense": {d: 0.1e9 for d in dates},
        "PretaxIncome": {d: 1.9e9 * (1.10**i) for i, d in enumerate(dates)},
        "TaxProvision": {d: 0.4e9 * (1.10**i) for i, d in enumerate(dates)},
        "NetIncome": {d: 1.5e9 * (1.10**i) for i, d in enumerate(dates)},
        "DilutedEPS": {d: 15.0 * (1.10**i) for i, d in enumerate(dates)},
        "CommonStockSharesOutstanding": {d: shares for d in dates},
        "StockholdersEquity": {d: 12e9 for d in dates},
        "TotalDebt": {d: 3e9 for d in dates},
        "CashCashEquivalentsAndShortTermInvestments": {d: 2e9 for d in dates},
        "OperatingCashFlow": {d: 2.2e9 * (1.15**i) for i, d in enumerate(dates)},
        "CapitalExpenditure": {d: -0.4e9 for d in dates},
        "FreeCashFlow": {d: 1.8e9 * (1.15**i) for i, d in enumerate(dates)},
        "CashDividendsPaid": {d: -0.5e9 for d in dates},
    }
    res_no_cons = compute_intrinsic_valuations(
        ann_series=base, dates=dates, current_price=250.0, currency="EUR", country_iso3="FRA", beta=1.0
    )
    res_blend = compute_intrinsic_valuations(
        ann_series=base, dates=dates, current_price=250.0, currency="EUR", country_iso3="FRA", beta=1.0,
        consensus_rev_growth=0.02, consensus_analysts=12,
    )
    dcf_no = next(m for m in res_no_cons["methods"] if m["id"] == "dcf_fcf")
    dcf_bl = next(m for m in res_blend["methods"] if m["id"] == "dcf_fcf")
    # Mode Uncle Stock littéral inchangé ; mode corrigé abaissé par le blend 50/50 avec consensus +2%
    assert dcf_bl["unclestock_value"] == dcf_no["unclestock_value"]
    assert dcf_bl["corrected_value"] < dcf_no["corrected_value"]
    assert dcf_bl["intermediates"]["consensus_analysts"] == 12

    # Cas FCF historiques majoritairement négatifs (g_fcff is None) -> fallback 100% consensus négatif
    broken = dict(base)
    broken["FreeCashFlow"] = {
        "2021-12-31": 1.0e9,
        "2022-12-31": -0.5e9,
        "2023-12-31": -0.8e9,
        "2024-12-31": -0.3e9,
        "2025-12-31": 1.2e9,
    }
    res_fb = compute_intrinsic_valuations(
        ann_series=broken, dates=dates, current_price=250.0, currency="EUR", country_iso3="FRA", beta=1.0,
        consensus_rev_growth=-0.04, consensus_analysts=4,
    )
    dcf_fb = next(m for m in res_fb["methods"] if m["id"] == "dcf_fcf")
    assert dcf_fb["intermediates"]["g_dcf_corrected_pct"] == -4.0
    assert dcf_fb["corrected_value"] < dcf_fb["unclestock_value"]


def test_domicile_country_crp_ke_floor_and_quadratic_guard():
    from app.finance_intrinsic import country_risk_premium_for_iso2, resolve_domicile_country_iso2

    # EC.PA : coté en France mais ISIN GA... et siège au Gabon -> GA (+10% CRP)
    ec_fund = {"General": {"CountryISO": "FR", "ISIN": "GA0000121459", "AddressData": {"Country": "Gabon"}}}
    assert resolve_domicile_country_iso2(ec_fund) == "GA"
    assert country_risk_premium_for_iso2("GA") == 0.10

    # Holding Caïmans (KY) opérant en Chine -> privilégie AddressData.Country -> CN (+1.2% CRP)
    cn_fund = {"General": {"CountryISO": "KY", "ISIN": "KYG017191142", "AddressData": {"Country": "China"}}}
    assert resolve_domicile_country_iso2(cn_fund) == "CN"
    assert country_risk_premium_for_iso2("CN") == 0.012

    # Marché mature France -> CRP = 0%
    fr_fund = {"General": {"CountryISO": "FR", "ISIN": "FR0000120073", "AddressData": {"Country": "France"}}}
    assert resolve_domicile_country_iso2(fr_fund) == "FR"
    assert country_risk_premium_for_iso2("FR") == 0.0

    dates = ["2021-12-31", "2022-12-31", "2023-12-31", "2024-12-31", "2025-12-31"]
    shares = 4_500_000.0
    series = {
        "TotalRevenue": {d: 450e6 for d in dates},
        "OperatingIncome": {d: 120e6 for d in dates},
        "EBITDA": {d: 250e6 for d in dates},
        "DepreciationAndAmortization": {d: 130e6 for d in dates},
        "InterestExpense": {d: 3e6 for d in dates},
        "PretaxIncome": {d: 117e6 for d in dates},
        "TaxProvision": {d: 40e6 for d in dates},
        "NetIncome": {d: 77e6 for d in dates},
        "DilutedEPS": {d: 17.1 for d in dates},
        "CommonStockSharesOutstanding": {d: shares for d in dates},
        "StockholdersEquity": {d: 1.3e9 for d in dates},
        "TotalDebt": {d: 55e6 for d in dates},
        "CashCashEquivalentsAndShortTermInvestments": {d: 500e6 for d in dates},
        "OperatingCashFlow": {d: 180e6 for d in dates},
        "CapitalExpenditure": {d: -60e6 for d in dates},
        # Série quadratique explosive (courbure convexe forte)
        "FreeCashFlow": {
            "2021-12-31": 200e6,
            "2022-12-31": 80e6,
            "2023-12-31": 60e6,
            "2024-12-31": 150e6,
            "2025-12-31": 400e6,
        },
        "CashDividendsPaid": {d: -100e6 for d in dates},
    }

    # 1. Titre illiquide (beta=0.12) en pays mature (FR) -> Ke planché à rf + 3% (>= 7.2%)
    res_fr = compute_intrinsic_valuations(
        ann_series=series, dates=dates, current_price=220.0, currency="USD",
        country_iso3="FRA", beta=0.12, domicile_country_iso2="FR",
    )
    assert res_fr["cost_of_capital"]["country_risk_premium_pct"] == 0.0
    assert res_fr["cost_of_capital"]["cost_of_equity_capm_pct"] >= 7.2

    # 2. Même titre domicilié au Gabon (GA) -> CRP +10%, Ke >= 17.2%, WACC >= 17.2%, IV DCF nettement plus prudente
    res_ga = compute_intrinsic_valuations(
        ann_series=series, dates=dates, current_price=220.0, currency="USD",
        country_iso3="FRA", beta=0.12, domicile_country_iso2="GA",
    )
    assert res_ga["cost_of_capital"]["domicile_country_iso2"] == "GA"
    assert res_ga["cost_of_capital"]["country_risk_premium_pct"] == 10.0
    assert res_ga["cost_of_capital"]["cost_of_equity_capm_pct"] >= 17.2
    assert res_ga["cost_of_capital"]["wacc_pct"] >= 17.2
    dcf_fr = next(m for m in res_fr["methods"] if m["id"] == "dcf_fcf")
    dcf_ga = next(m for m in res_ga["methods"] if m["id"] == "dcf_fcf")
    assert dcf_ga["corrected_value"] < dcf_fr["corrected_value"]


def test_buffett_cash_burn_and_quality_prerevenue_cap():
    from app.finance_scores import compute_uncle_stock_scores

    dates = ["2022-12-31", "2023-12-31", "2024-12-31", "2025-12-31"]
    shares = 100_000_000.0
    # Biotech pré-revenus brûlant -35% de ses capitaux propres par an mais avec BVPS historique stable (AK)
    series = {
        "TotalRevenue": {"2022-12-31": 5e6, "2023-12-31": 4e6, "2024-12-31": 2e6, "2025-12-31": 0.0},
        "GrossProfit": {d: 0.0 for d in dates},
        "OperatingIncome": {d: -40e6 for d in dates},
        "EBIT": {d: -40e6 for d in dates},
        "EBITDA": {d: -38e6 for d in dates},
        "DepreciationAndAmortization": {d: 2e6 for d in dates},
        "InterestExpense": {d: 0.5e6 for d in dates},
        "PretaxIncome": {d: -40e6 for d in dates},
        "TaxProvision": {d: 0.0 for d in dates},
        "NetIncome": {d: -40e6 for d in dates},
        "DilutedEPS": {d: -0.40 for d in dates},
        "CommonStockSharesOutstanding": {d: shares for d in dates},
        "StockholdersEquity": {d: 100e6 for d in dates},  # BVPS = 1.00, EPS/BVPS = -40%
        "TotalAssets": {d: 110e6 for d in dates},
        "CurrentAssets": {d: 100e6 for d in dates},
        "CurrentLiabilities": {d: 10e6 for d in dates},
        "TotalLiabilitiesNetMinorityInterest": {d: 10e6 for d in dates},
        "TotalDebt": {d: 2e6 for d in dates},
        "CashCashEquivalentsAndShortTermInvestments": {d: 95e6 for d in dates},
        "OperatingCashFlow": {d: -35e6 for d in dates},
        "CapitalExpenditure": {d: -2e6 for d in dates},
        "FreeCashFlow": {d: -37e6 for d in dates},
        "CashDividendsPaid": {d: 0.0 for d in dates},
    }
    iv = compute_intrinsic_valuations(
        ann_series=series, dates=dates, current_price=1.20, currency="USD", country_iso3="NOR", beta=1.0
    )
    buf = next(m for m in iv["methods"] if m["id"] == "buffett")
    # Avec cash-burn -35%/an, l'IV Buffett chute très largement sous le cours (P/IV >> 1, plus de faux "sous-évalué")
    assert buf["corrected_value"] is not None and buf["corrected_value"] < 0.05
    assert buf["price_to_iv_corrected"] is not None and buf["price_to_iv_corrected"] > 10.0

    # Quality Score sur pré-revenus déficitaire doit être plafonné <= 25%
    sc = compute_uncle_stock_scores(
        ann_series=series, dates=dates, current_price=1.20, shares_override=shares,
    )
    by_id = {s["id"]: s for s in (sc.get("items") or []) if isinstance(s, dict) and s.get("id")}
    q_val = (by_id.get("quality_score") or {}).get("verified", {}).get("final_score")
    assert q_val is not None and q_val <= 25.0
