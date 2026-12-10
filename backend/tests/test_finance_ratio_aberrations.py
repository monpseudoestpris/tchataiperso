"""Tests de non-régression couvrant les 18 familles d'aberrations sur les ratios, imports EODHD et scores."""

from __future__ import annotations

from pathlib import Path

import pytest

from app.config import Settings
from app.finance_annual_store import ANNUAL_COMPUTED_SCHEMA_VERSION, compute_annual_computed_rows
from app.finance_dossier import _cap_category, _compute_annual_dossier_tables
from app.finance_ratio_guards import (
    dec_to_pct,
    recent_vec_value,
    safe_margin_pct,
    safe_positive_denom_ratio,
    sanitize_analyst_upside_pct,
    sanitize_beta,
    sanitize_dividend_yield_pct,
    sanitize_ownership_pct,
    sanitize_positive_multiple,
)
from app.finance_scores import compute_uncle_stock_scores
from app.finance_screener import (
    build_screener_snapshot_from_dossier,
    build_screener_snapshot_from_warehouse,
)
from app.finance_screener_metrics import (
    METRICS_SCHEMA_VERSION,
    _annual_dividends_per_share,
    compute_extended_screener_metrics,
)
from app.finance_screener_presets_uncle_stock import compute_uncle_stock_extra_metrics
from app.finance_screener_quant_algos import compute_quant_algo_screener_metrics
from app.finance_statements import (
    build_statement_type_map,
    compute_accounting_pe_ttm,
    parse_eodhd_fundamentals_to_series,
)
from app.finance_technicals import compute_technical_snapshot, normalize_split_adjusted_bars, sma
from app.finance_warehouse import (
    init_warehouse,
    save_snapshot,
    upsert_eod_bars,
    upsert_fundamental_facts,
    warehouse_db_path,
)
from app.finance_watchlist import compute_period_returns


def test_dilutive_equity_issuance_is_negative_net_payout_and_zero_fs_buyback_bonus():
    """#1 — salePurchaseOfStock > 0 (émission dilutive type ALSAF.PA) ne doit jamais être traité en rachat d'actions."""
    dates = ["2024-12-31", "2025-12-31"]
    ann_series = {
        "TotalRevenue": {"2024-12-31": 10e6, "2025-12-31": 12e6},
        "GrossProfit": {"2024-12-31": 4e6, "2025-12-31": 5e6},
        "NetIncome": {"2024-12-31": -2e6, "2025-12-31": -1e6},
        "OperatingCashFlow": {"2024-12-31": -1.5e6, "2025-12-31": -0.8e6},
        "CapitalExpenditure": {"2024-12-31": -0.5e6, "2025-12-31": -0.4e6},
        "FreeCashFlow": {"2024-12-31": -2.0e6, "2025-12-31": -1.2e6},
        "TotalAssets": {"2024-12-31": 25e6, "2025-12-31": 30e6},
        "CurrentAssets": {"2024-12-31": 10e6, "2025-12-31": 14e6},
        "CurrentLiabilities": {"2024-12-31": 8e6, "2025-12-31": 9e6},
        "LongTermDebt": {"2024-12-31": 5e6, "2025-12-31": 4e6},
        "StockholdersEquity": {"2024-12-31": 12e6, "2025-12-31": 17e6},
        "CommonStockSharesOutstanding": {"2024-12-31": 10e6, "2025-12-31": 20e6},
        # +12 M€ d'augmentation de capital dilutive dans salePurchaseOfStock (> 0)
        "RepurchaseOfCapitalStock": {"2024-12-31": 4e6, "2025-12-31": 12e6},
    }
    res = compute_quant_algo_screener_metrics(
        currency="EUR",
        cur_p=0.50,
        market_cap=10e6,
        bars=[],
        ann_series=ann_series,
        ann_dates=dates,
        eod_fund={},
        rev_yoy_pct=20.0,
        convert_to_eur_fn=lambda amt, *_a, **_kw: amt,
    )
    assert res["net_payout_yield_pct"] == -120.0
    # Sur les 10 points du FS-Score, aucun bonus no_eq_issuance ni net_buyback_pos ne doit être accordé
    assert res["fs_score_10"] is not None
    assert res["fs_score_10"] <= 5.0


def test_stale_historical_dividends_and_buybacks_are_not_revived_as_current():
    """#2 — Un dividende ou rachat payé il y a 8 ans (suivi de None sur les exercices récents) ne doit jamais être lu comme TTM."""
    vec_stale = [150e6, 180e6, None, None, None, None, None]
    assert recent_vec_value(vec_stale, max_stale=1) is None

    dates = [f"{y}-12-31" for y in range(2018, 2026)]
    ann_series = {
        "TotalRevenue": {d: 5e6 for d in dates},
        "NetIncome": {d: -1e6 for d in dates},
        "OperatingCashFlow": {d: -0.5e6 for d in dates},
        "FreeCashFlow": {d: -0.8e6 for d in dates},
        "TotalAssets": {d: 10e6 for d in dates},
        "StockholdersEquity": {d: 4e6 for d in dates},
        # Dividende exceptionnel payé uniquement en 2018, plus rien depuis 2019..2025
        "CashDividendsPaid": {"2018-12-31": -50e6},
        "RepurchaseOfCapitalStock": {"2018-12-31": -20e6},
    }
    ext = compute_extended_screener_metrics(
        symbol="SCOIN.OL",
        currency="NOK",
        reporting_currency="NOK",
        price=1.0,
        market_cap=2e6,
        dividend_yield_pct=None,
        op_margin_pct=-10.0,
        roic_pct=-15.0,
        piotroski_f=2.0,
        bars=[],
        ann_series=ann_series,
        ann_dates=dates,
    )
    assert ext["buyback_yield_pct"] is None
    assert ext["shareholder_yield_pct"] is None
    assert ext["net_payout_yield_pct"] is None
    assert ext["fcf_payout_pct"] is None
    assert ext["payout_ratio_pct"] is None


def test_negative_denominators_never_flip_roe_roic_debt_equity_or_net_debt_ebitda():
    """#3 & #4 — Aucun ratio (-/- = +) ni (+/- < 0 trompeur) sur capitaux propres, capital investi ou EBITDA négatifs."""
    assert safe_positive_denom_ratio(-50.0, -10.0, scale=100.0) is None
    assert safe_positive_denom_ratio(200.0, -40.0) is None  # Dette nette > 0 et EBITDA < 0 -> None (pas -5x !)
    assert safe_positive_denom_ratio(-200.0, 100.0) == -2.0  # Trésorerie nette (-200) et EBITDA > 0 (+100) -> -2.0x légitime

    ann_series = {
        "TotalRevenue": {"2024-12-31": 100e6, "2025-12-31": 90e6},
        "OperatingIncome": {"2024-12-31": -20e6, "2025-12-31": -25e6},
        "EBITDA": {"2024-12-31": -10e6, "2025-12-31": -15e6},
        "PretaxIncome": {"2024-12-31": -30e6, "2025-12-31": -35e6},
        "NetIncome": {"2024-12-31": -30e6, "2025-12-31": -35e6},
        "TotalAssets": {"2024-12-31": 40e6, "2025-12-31": 35e6},
        "CurrentAssets": {"2024-12-31": 20e6, "2025-12-31": 15e6},
        "CurrentLiabilities": {"2024-12-31": 80e6, "2025-12-31": 85e6},
        "TotalDebt": {"2024-12-31": 20e6, "2025-12-31": 25e6},
        "CashAndCashEquivalents": {"2024-12-31": 5e6, "2025-12-31": 4e6},
        # Capitaux propres très négatifs -> Capital Investi (Equity + Debt - ExcessCash') = -40 M€ < 0 !
        "StockholdersEquity": {"2024-12-31": -60e6, "2025-12-31": -75e6},
        "OperatingCashFlow": {"2024-12-31": -12e6, "2025-12-31": -18e6},
        "FreeCashFlow": {"2024-12-31": -15e6, "2025-12-31": -22e6},
        "CommonStockSharesOutstanding": {"2024-12-31": 10e6, "2025-12-31": 10e6},
    }
    tables = _compute_annual_dossier_tables(ann_series, [], 1.1)
    prof = {r["key"]: r["values"] for r in tables["profitability"]}
    solv = {r["key"]: r["values"] for r in tables["solvency"]}
    assert prof["roe"] == [None, None]
    assert prof["roic"] == [None, None]
    assert prof["croic"] == [None, None]
    assert solv["debt_eq"] == [None, None]
    assert solv["nd_ebitda"] == [None, None]


def test_dassault_aviation_customer_advances_keep_invested_capital_and_roic_positive():
    """#4 bis — Sur un industriel à avances clients (ex. AM.PA : 9,4 Md€ cash vs 26 Md€ passifs courants), Excess Cash' ne vide pas le Capital Investi."""
    ann_series = {
        "TotalRevenue": {"2025-12-31": 7.43e9},
        "OperatingIncome": {"2025-12-31": 0.593e9},
        "PretaxIncome": {"2025-12-31": 1.20e9},
        "TaxProvision": {"2025-12-31": 0.201e9},
        "NetIncome": {"2025-12-31": 0.977e9},
        "TotalAssets": {"2025-12-31": 32.89e9},
        "CurrentAssets": {"2025-12-31": 27.51e9},
        "CurrentLiabilities": {"2025-12-31": 26.05e9},
        "CashCashEquivalentsAndShortTermInvestments": {"2025-12-31": 9.44e9},
        "TotalDebt": {"2025-12-31": 0.203e9},
        "StockholdersEquity": {"2025-12-31": 6.66e9},
        "OperatingCashFlow": {"2025-12-31": 1.85e9},
        "FreeCashFlow": {"2025-12-31": 1.66e9},
    }
    tables = _compute_annual_dossier_tables(ann_series, [], 0.7)
    summ = {r["key"]: r["values"] for r in tables["summary"]}
    prof = {r["key"]: r["values"] for r in tables["profitability"]}
    # Excess Cash' = 27.51 - 26.05 = 1.46 Md€ -> Capital Investi = 6.66 + 0.203 - 1.46 ≈ 5.40 Md€ (> 0 !)
    assert summ["cap_inv"][0] is not None and 5.3e9 <= summ["cap_inv"][0] <= 5.5e9
    assert prof["roic"][0] is not None and 8.0 <= prof["roic"][0] <= 12.0


def test_dec_to_pct_eliminates_250_pct_cliff_and_dossier_double_multiplication():
    """#5 & #6 — ReturnOnEquityTTM = 2.5935 (STX.US) donne 259.35 % (pas 2.59 %), et dossier->screener ne remultiplie pas par 100."""
    assert dec_to_pct(2.5935) == 259.35
    assert dec_to_pct(2.8236) == 282.36
    assert dec_to_pct(0.184) == 18.4

    fake_dossier = {
        "symbol": "FAST.PA",
        "currency": "EUR",
        "header": {"company_name": "Fast Growth SA", "exchange": "PA", "country": "France", "beta": 1.2},
        "capital_valuation": {
            "price": 50.0,
            "market_cap": 500e6,
            "pe_ttm": 22.0,
            "roe_ttm": 259.35,
            "rev_growth_q_yoy": 18.5,  # Déjà en % dans capital_valuation !
            "dividend_yield_pct": 2.4,
        },
        "annual_tables": {},
        "stakeholders": {"analysts": {"target_price": 60.0}},
        "price_performance": {"periods": {}},
    }
    row = build_screener_snapshot_from_dossier(fake_dossier, bars=[], eod_fund=None)
    # rev_yoy_pct dans metrics_json doit valoir ~18.5 %, jamais 1850.0 % !
    import json

    m_json = row["metrics_json"] if isinstance(row["metrics_json"], dict) else json.loads(row["metrics_json"])
    assert m_json["__v"] == METRICS_SCHEMA_VERSION
    assert m_json["rev_yoy_pct"] == pytest.approx(18.5, abs=0.05)


def test_dividend_series_includes_zero_years_keeps_completed_cuts_and_removes_999_sentinel():
    """#7 & #8 & #11 — Années suspendues = 0.0, coupe -56 % sur exercice clos (type STLAP.PA 2025) conservée, GBX normalisé et 999.0 supprimé."""
    # Cas 1 : STLAP.PA coupe son dividende de 1.55 € (2024) à 0.68 € (2025, exercice clos)
    divs_stla = [
        {"date": "2022-04-20", "value": 1.04, "currency": "EUR"},
        {"date": "2023-04-20", "value": 1.34, "currency": "EUR"},
        {"date": "2024-04-22", "value": 1.55, "currency": "EUR"},
        {"date": "2025-04-22", "value": 0.68, "currency": "EUR"},
    ]
    dps_stla = _annual_dividends_per_share(
        divs_stla,
        [],
        [],
        ["2022-12-31", "2023-12-31", "2024-12-31", "2025-12-31"],
        trading_currency="EUR",
        reporting_currency="EUR",
        current_year=2026,
    )
    assert dps_stla == [1.04, 1.34, 1.55, 0.68]

    # Cas 2 : Suspension COVID en 2020 (aucune ligne en 2020) -> 0.0 inséré, brise div_no_cut_10y !
    divs_gap = [
        {"date": "2018-05-10", "value": 1.0, "currency": "EUR"},
        {"date": "2019-05-10", "value": 1.1, "currency": "EUR"},
        # 2020 suspendu (0.0)
        {"date": "2021-05-10", "value": 1.15, "currency": "EUR"},
        {"date": "2022-05-10", "value": 1.20, "currency": "EUR"},
        {"date": "2023-05-10", "value": 1.25, "currency": "EUR"},
        {"date": "2024-05-10", "value": 1.30, "currency": "EUR"},
        {"date": "2025-05-10", "value": 1.35, "currency": "EUR"},
    ]
    dates_gap = [f"{y}-12-31" for y in range(2018, 2026)]
    dps_gap = _annual_dividends_per_share(divs_gap, [], [], dates_gap, current_year=2026)
    assert 0.0 in dps_gap
    assert dps_gap[2] == 0.0

    # Cas 3 : Dividende payé sur FCF < 0 -> fcf_payout_pct est None (jamais 999.0 !) et div_safety_score pénalise le payout
    ext = compute_extended_screener_metrics(
        symbol="DEFICIT.PA",
        currency="EUR",
        reporting_currency="EUR",
        price=20.0,
        market_cap=200e6,
        dividend_yield_pct=4.0,
        op_margin_pct=5.0,
        roic_pct=4.0,
        piotroski_f=4.0,
        bars=[],
        ann_series={
            "TotalRevenue": {d: 100e6 for d in dates_gap},
            "NetIncome": {d: -5e6 for d in dates_gap},
            "OperatingCashFlow": {d: -2e6 for d in dates_gap},
            "FreeCashFlow": {d: -8e6 for d in dates_gap},
            "TotalAssets": {d: 300e6 for d in dates_gap},
            "StockholdersEquity": {d: 120e6 for d in dates_gap},
            "CashDividendsPaid": {d: -8e6 for d in dates_gap},
            "CommonStockSharesOutstanding": {d: 10e6 for d in dates_gap},
        },
        ann_dates=dates_gap,
        dividends_list=divs_gap,
    )
    assert ext["fcf_payout_pct"] is None
    assert ext["payout_ratio_pct"] is None
    assert ext["div_no_cut_10y"] == 0


def test_split_adjusted_bars_neutralize_unadjusted_reverse_split_and_999999_overflow():
    """#9 & #10 — Regroupement 1:5000 non rétro-ajusté (type ALEUP.PA) et plafond SQL 999999.9999 neutralisés sur technique, watchlist et scores."""
    bars = []
    # 255 séances pré-regroupement à 0.002 €, puis 5 séances post-regroupement 1:5000 à 10.0 €
    for idx in range(255):
        bars.append(
            {
                "date": f"2025-{(idx // 28) + 1:02d}-{(idx % 28) + 1:02d}",
                "open": 0.002,
                "high": 0.0021,
                "low": 0.0019,
                "close": 0.002,
                # Plafond corrompu ou non ajusté
                "adjusted_close": 999999.9999 if idx < 10 else 0.002,
                "volume": 1_000_000,
            }
        )
    for idx in range(5):
        bars.append(
            {
                "date": f"2026-01-0{idx + 2}",
                "open": 10.0,
                "high": 10.2,
                "low": 9.8,
                "close": 10.0,
                "adjusted_close": 10.0,
                "volume": 200,
            }
        )

    norm = normalize_split_adjusted_bars(bars)
    assert len(norm) == 260
    # Toutes les barres passées sont ramenées à l'échelle post-regroupement (~10 €), tout en gardant raw_close = 0.002 €
    assert norm[0]["close"] == pytest.approx(10.0, rel=1e-2)
    assert norm[0]["raw_close"] == pytest.approx(0.002)

    snap = compute_technical_snapshot(bars)
    # Perf 1 an ~ 0 % et distance au plus bas 52s ~ +5 % au lieu de +499 900 % !
    assert snap["change_1y_pct"] == pytest.approx(0.0, abs=1.0)
    assert snap["dist_52w_low_pct"] is not None and snap["dist_52w_low_pct"] < 15.0

    wl_rets = compute_period_returns(bars, 10.0)
    assert wl_rets["change_1y_pct"] == pytest.approx(0.0, abs=1.0)

    # Anti-annulation catastrophique float64 dans sma() après plusieurs regroupements historiques (1e+36 -> 0.01)
    extreme_closes = [1e36] * 50 + [0.01] * 200
    sma150_res = sma(extreme_closes, 150)
    assert sma150_res[-1] == pytest.approx(0.01, rel=1e-9)


def test_share_count_v_shape_scale_glitch_and_zero_pe_ttm_guarded():
    """#14 & #13 — Un saut isolé d'unité ×10 000 sur les actions (type ALADO.PA 2019 = 3 240 vs 32,4 M) est remis à l'échelle et PE <= 0 rejeté."""
    raw_eod = {
        "General": {"CurrencyCode": "EUR"},
        "Financials": {
            "Income_Statement": {
                "currency_symbol": "EUR",
                "yearly": {
                    "2018-12-31": {"totalRevenue": "50000000", "netIncome": "-5000000"},
                    "2019-12-31": {"totalRevenue": "52000000", "netIncome": "-6000000"},
                    "2020-12-31": {"totalRevenue": "48000000", "netIncome": "-4000000"},
                },
            },
            "Balance_Sheet": {
                "currency_symbol": "EUR",
                "yearly": {
                    "2018-12-31": {"totalAssets": "80000000", "commonStockSharesOutstanding": "32400000"},
                    # Glitch d'unité en milliers/dizaines de milliers sur 2019 uniquement, à actifs constants !
                    "2019-12-31": {"totalAssets": "81000000", "commonStockSharesOutstanding": "3240"},
                    "2020-12-31": {"totalAssets": "79000000", "commonStockSharesOutstanding": "32400000"},
                },
            },
            "Cash_Flow": {"currency_symbol": "EUR", "yearly": {}},
        },
    }
    series = parse_eodhd_fundamentals_to_series(raw_eod, "annual")
    assert series["CommonStockSharesOutstanding"]["2019-12-31"] == pytest.approx(32_400_000.0)

    # Cas limite : valeurs d'actions fractionnaires < 0.5 (ex. exprimées en milliards) ne doivent jamais s'arrondir à 0.0 ni lever ZeroDivisionError
    raw_sub = {
        "Financials": {
            "Balance_Sheet": {
                "yearly": {
                    "2021-12-31": {"totalAssets": "100", "commonStockSharesOutstanding": "0.10"},
                    "2022-12-31": {"totalAssets": "100", "commonStockSharesOutstanding": "100.0"},
                    "2023-12-31": {"totalAssets": "100", "commonStockSharesOutstanding": "0.10"},
                    "2024-12-31": {"totalAssets": "100", "commonStockSharesOutstanding": "100.0"},
                }
            }
        }
    }
    sub_series = parse_eodhd_fundamentals_to_series(raw_sub, "annual")
    assert all(v > 0 for v in sub_series["CommonStockSharesOutstanding"].values())

    # PE TTM fallback <= 0 (EODHD TrailingPE = 0.0) doit renvoyer None
    assert compute_accounting_pe_ttm(10.0, {}, {}, fallback_pe=0.0) is None
    assert compute_accounting_pe_ttm(10.0, {}, {}, fallback_pe=-12.5) is None


def test_import_boundary_guards_and_fcf_to_lt_debt_1_euro_lease_rounding():
    """#13 & #12 — Filtrage des imports bruts corrompus (institutions > 100 %, EV/EBITDA <= 0, PEG <= 0, cible pré-split) et bail résiduel 1 € (ALCOG.PA)."""
    assert sanitize_ownership_pct(1321.14, already_pct=True) is None  # ELLOS.ST
    assert sanitize_ownership_pct(1.01, already_pct=False) == 100.0
    assert sanitize_positive_multiple(-18.4) is None
    assert sanitize_positive_multiple(0.0) is None
    assert sanitize_positive_multiple(0.001) is None  # Jamais d'arrondi à 0.00 !
    assert sanitize_dividend_yield_pct(48.0, already_pct=True) is None
    assert sanitize_beta(542.0) is None
    assert sanitize_analyst_upside_pct(850.0, 1.50) is None  # Cible pré-regroupement 566× le spot
    assert safe_margin_pct(-2_178_000.0, 1_000.0, total_assets=50_000_000.0) is None  # Coquille CA = 1 k€ (ALQGC.PA)

    extra = compute_uncle_stock_extra_metrics(
        currency="EUR",
        cur_p=15.0,
        market_cap=50e6,
        cur_rev=40e6,
        cur_gp=15e6,
        cur_ebit=5e6,
        cur_cfo=6e6,
        cur_liab=12e6,
        cur_net_debt=-5e6,
        piotroski_f=7.0,
        ann_series={
            "TotalAssets": {"2023-12-31": 35e6, "2024-12-31": 38e6, "2025-12-31": 40e6},
            "FreeCashFlow": {"2023-12-31": 4e6, "2024-12-31": 4.5e6, "2025-12-31": 5e6},
            "LongTermDebt": {"2023-12-31": 0.0, "2024-12-31": 0.0, "2025-12-31": 0.0},
            # Résidu d'arrondi de bail de 1 € (type ALCOG.PA)
            "eod_balance_capitalLeaseObligations": {"2023-12-31": 0.0, "2024-12-31": 0.0, "2025-12-31": 1.0},
        },
        ann_dates=["2023-12-31", "2024-12-31", "2025-12-31"],
        annual_tables={},
        eod_fund={},
        convert_to_eur_fn=lambda amt, *_a, **_kw: amt,
        fx_map=None,
    )
    assert extra["fcf_to_lt_debt_5y_pct"] == 200.0


def test_dechow_cash_sales_currency_normalized_scores_and_cap_category_fx():
    """#15, #16, #17 & #18 — Dechow cs0 sans +33 % fantôme, échelle devise SEK->USD sur Ohlson/Slater/Quality, et _cap_category en EUR."""
    # 10 Md JPY ≈ 62 M€ (< 300 M€) -> Micro-Cap (et jamais Large-Cap comme avant correction FX !)
    assert _cap_category(10_000_000_000.0, currency="JPY") == "Micro-Cap"
    assert _cap_category(15_000_000_000.0, currency="EUR") == "Large-Cap"

    dates = ["2023-12-31", "2024-12-31", "2025-12-31"]
    flat_series = {
        "TotalRevenue": {d: 1_000e6 for d in dates},
        "GrossProfit": {d: 400e6 for d in dates},
        "OperatingIncome": {d: 150e6 for d in dates},
        "EBIT": {d: 150e6 for d in dates},
        "EBITDA": {d: 200e6 for d in dates},
        "NetIncome": {d: 110e6 for d in dates},
        "OperatingCashFlow": {d: 130e6 for d in dates},
        "FreeCashFlow": {d: 100e6 for d in dates},
        "TotalAssets": {d: 1_200e6 for d in dates},
        "CurrentAssets": {d: 500e6 for d in dates},
        "CurrentLiabilities": {d: 250e6 for d in dates},
        "TotalLiabilitiesNetMinorityInterest": {d: 500e6 for d in dates},
        "StockholdersEquity": {d: 700e6 for d in dates},
        "AccountsReceivable": {d: 250e6 for d in dates},
        "Inventory": {d: 100e6 for d in dates},
        "NetPPE": {d: 400e6 for d in dates},
        "CashAndCashEquivalents": {d: 150e6 for d in dates},
        "CommonStockSharesOutstanding": {d: 50e6 for d in dates},
    }
    res_usd = compute_uncle_stock_scores(
        ann_series=flat_series,
        dates=dates,
        current_price=30.0,
        capital_valuation={"market_cap": 1_500e6, "pe_ttm": 13.6, "pb": -2.0, "peg": -15.0},
        currency="USD",
    )
    items_usd = {it["id"]: it["verified"] for it in res_usd["items"]}
    # CA et créances strictement constants sur 3 ans -> Croissance Cash Sales Dechow = 0.0 (pas +33.3 %)
    dechow_comps = {c["name"]: c["input"] for c in items_usd["dechow_f_score"]["components"]}
    assert dechow_comps["Croiss. Cash Sales"] == pytest.approx(0.0, abs=1e-6)
    # P/B négatif (-2.0) ignoré -> non sous-évalué ; PEG négatif (-15.0) ignoré dans Yield/Slater
    assert items_usd["is_undervalued"]["final_score"] == 0.0
    slater_comps = {c["name"]: c["input"] for c in items_usd["slater_score"]["components"]}
    assert slater_comps["PEG (forward)"] is None

    # Même entreprise exprimée en SEK (×10.5) doit obtenir le même Ohlson O-Score qu'en USD à taux FX cohérent !
    sek_series = {k: {dt: v * 10.5 for dt, v in m.items()} for k, m in flat_series.items() if k != "CommonStockSharesOutstanding"}
    sek_series["CommonStockSharesOutstanding"] = flat_series["CommonStockSharesOutstanding"]
    fx_test = {"USD": 0.92, "SEK": 0.92 / 10.5}
    res_sek = compute_uncle_stock_scores(
        ann_series=sek_series,
        dates=dates,
        current_price=30.0 * 10.5,
        capital_valuation={"market_cap": 1_500e6 * 10.5, "pe_ttm": 13.6},
        currency="SEK",
        fx_map=fx_test,
    )
    items_sek = {it["id"]: it["verified"] for it in res_sek["items"]}
    assert items_sek["ohlson_o_score"]["final_score"] == pytest.approx(
        items_usd["ohlson_o_score"]["final_score"], abs=0.05
    )

    # Vérifie également finance_annual_computed v2
    ann_rows = compute_annual_computed_rows(
        symbol="TEST.ST",
        ann_series=sek_series,
        dates=dates,
        currency="SEK",
        fx_map=fx_test,
    )
    assert len(ann_rows) == 3
    assert ann_rows[-1]["schema_version"] == ANNUAL_COMPUTED_SCHEMA_VERSION


def test_warehouse_snapshot_recomputes_clean_ttm_ratios_and_high_roe(tmp_path: Path):
    """Vérifie de bout en bout que build_screener_snapshot_from_warehouse produit ROE=259.35 %, NetDebt/EBITDA=None si EBITDA<0 et cap_category EUR."""
    settings = Settings(_env_file=None, app_data_dir=tmp_path / "app", finance_data_dir=tmp_path / "fin", demo_mode=True)
    db_path = warehouse_db_path(settings)
    init_warehouse(db_path)

    sym = "STX.US"
    upsert_eod_bars(
        db_path,
        sym,
        [
            {"date": f"2025-{(i // 28) + 1:02d}-{(i % 28) + 1:02d}", "open": 100.0, "high": 102.0, "low": 99.0, "close": 100.0, "adjusted_close": 100.0, "volume": 500_000}
            for i in range(60)
        ],
        "eodhd",
    )
    save_snapshot(
        db_path,
        sym,
        "eodhd",
        "fundamentals",
        {
            "General": {"Name": "Seagate Technology", "Code": "STX", "Exchange": "US", "CurrencyCode": "USD", "Sector": "Technology"},
            "Highlights": {
                "MarketCapitalization": 21_000_000_000,
                "ReturnOnEquityTTM": 2.5935,
                "ProfitMargin": 0.145,
                "OperatingMarginTTM": 0.182,
            },
            "Valuation": {"EnterpriseValueEbitda": -14.0, "TrailingPE": 18.5},
            "SharesStats": {"SharesOutstanding": 210_000_000, "PercentInstitutions": 145.0},
        },
        {},
        currency="USD",
    )
    stx_series = {
        "TotalRevenue": {"2025-06-30": 9e9},
        "EBITDA": {"2025-06-30": -200e6},
        "NetIncome": {"2025-06-30": 1.2e9},
        "TotalAssets": {"2025-06-30": 8e9},
        "TotalDebt": {"2025-06-30": 5e9},
        "CashAndCashEquivalents": {"2025-06-30": 1e9},
        "StockholdersEquity": {"2025-06-30": 462.7e6},
    }
    upsert_fundamental_facts(
        db_path,
        sym,
        "annual",
        stx_series,
        build_statement_type_map(stx_series),
        "eodhd",
        currency="USD",
    )

    built = build_screener_snapshot_from_warehouse(db_path, sym)
    assert built is not None
    snap, _mtf_rows = built
    assert snap["roe_pct"] == pytest.approx(259.35, abs=0.5)
    assert snap["ev_ebitda"] is None  # EV/EBITDA négatif rejeté et EBITDA < 0
    assert snap["net_debt_ebitda"] is None  # NetDebt > 0 et EBITDA < 0 -> None
    assert snap["cap_category"] == "Large-Cap"
    import json

    m_json = snap["metrics_json"] if isinstance(snap["metrics_json"], dict) else json.loads(snap["metrics_json"])
    assert m_json["institutions_pct"] is None  # 145 % > 105 % rejeté


def test_pass2_ohlson_scale_cash_nopat_altman_dechow_growth_and_iv():
    """Passe 2 — Ohlson O-Score sans double division 1e6, Cash-NOPAT yield réel, Altman/Dechow/Growth bornés, IV propre."""
    from app.finance_intrinsic import compute_intrinsic_valuations

    dates = ["2023-12-31", "2024-12-31", "2025-12-31"]
    healthy_series = {
        "TotalRevenue": {"2023-12-31": 1.0e9, "2024-12-31": 1.1e9, "2025-12-31": 1.2e9},
        "GrossProfit": {"2023-12-31": 4.0e8, "2024-12-31": 4.5e8, "2025-12-31": 5.0e8},
        "OperatingIncome": {"2023-12-31": 1.8e8, "2024-12-31": 2.0e8, "2025-12-31": 2.2e8},
        "EBIT": {"2023-12-31": 1.8e8, "2024-12-31": 2.0e8, "2025-12-31": 2.2e8},
        "EBITDA": {"2023-12-31": 2.3e8, "2024-12-31": 2.5e8, "2025-12-31": 2.7e8},
        "DepreciationAndAmortization": {"2023-12-31": 5.0e7, "2024-12-31": 5.0e7, "2025-12-31": 5.0e7},
        "NetIncome": {"2023-12-31": 1.2e8, "2024-12-31": 1.35e8, "2025-12-31": 1.5e8},
        "OperatingCashFlow": {"2023-12-31": 2.0e8, "2024-12-31": 2.2e8, "2025-12-31": 2.4e8},
        "CapitalExpenditure": {"2023-12-31": -4.0e7, "2024-12-31": -4.5e7, "2025-12-31": -5.0e7},
        "FreeCashFlow": {"2023-12-31": 1.6e8, "2024-12-31": 1.75e8, "2025-12-31": 1.9e8},
        "TotalAssets": {"2023-12-31": 1.4e9, "2024-12-31": 1.5e9, "2025-12-31": 1.6e9},
        "CurrentAssets": {"2023-12-31": 5.5e8, "2024-12-31": 6.0e8, "2025-12-31": 6.5e8},
        "CurrentLiabilities": {"2023-12-31": 3.0e8, "2024-12-31": 3.1e8, "2025-12-31": 3.2e8},
        "TotalLiabilitiesNetMinorityInterest": {"2023-12-31": 6.2e8, "2024-12-31": 6.4e8, "2025-12-31": 6.6e8},
        "StockholdersEquity": {"2023-12-31": 7.8e8, "2024-12-31": 8.6e8, "2025-12-31": 9.4e8},
        "RetainedEarnings": {"2023-12-31": 4.0e8, "2024-12-31": 4.8e8, "2025-12-31": 5.6e8},
        "CashAndCashEquivalents": {"2023-12-31": 2.0e8, "2024-12-31": 2.2e8, "2025-12-31": 2.5e8},
        "TotalDebt": {"2023-12-31": 2.5e8, "2024-12-31": 2.4e8, "2025-12-31": 2.3e8},
        "CommonStockSharesOutstanding": {"2023-12-31": 1.0e8, "2024-12-31": 1.0e8, "2025-12-31": 1.0e8},
        "DilutedEPS": {"2023-12-31": 1.2, "2024-12-31": 1.35, "2025-12-31": 1.5},
    }
    res = compute_uncle_stock_scores(
        ann_series=healthy_series,
        dates=dates,
        current_price=22.0,
        currency="USD",
        capital_valuation={"market_cap": 2.2e9, "pe_ttm": 14.67, "pb": 2.34},
    )
    items = {it["id"]: it["verified"] for it in res["items"]}
    # Société saine à 1,6 Md$ d'actifs (échelle Compustat / 5.8M USD) : Ohlson O-Score dans la zone saine < 25 %
    assert items["ohlson_o_score"]["final_score"] is not None
    assert 0.5 < items["ohlson_o_score"]["final_score"] < 25.0

    # Holding sans passif (TotalLiabilities = 1 k$) : Altman Z borné <= 50 (jamais +2 500 000)
    shell_series = {k: dict(v) for k, v in healthy_series.items()}
    shell_series["TotalLiabilitiesNetMinorityInterest"] = {"2023-12-31": 1000.0, "2024-12-31": 1000.0, "2025-12-31": 1000.0}
    res_shell = compute_uncle_stock_scores(
        ann_series=shell_series,
        dates=dates,
        current_price=22.0,
        currency="USD",
        capital_valuation={"market_cap": 2.2e9},
    )
    shell_items = {it["id"]: it["verified"] for it in res_shell["items"]}
    assert shell_items["altman_z_score"]["final_score"] <= 50.0

    # Residual Income négatif exclu -> unclestock_value = None ; price_to_iv > 0 jamais arrondi à 0.0
    neg_ri_series = {k: dict(v) for k, v in healthy_series.items()}
    neg_ri_series["DilutedEPS"] = {"2023-12-31": -5.0, "2024-12-31": -6.0, "2025-12-31": -8.0}
    neg_ri_series["NetIncome"] = {"2023-12-31": -5.0e8, "2024-12-31": -6.0e8, "2025-12-31": -8.0e8}
    iv_neg = compute_intrinsic_valuations(
        ann_series=neg_ri_series,
        dates=dates,
        current_price=0.001,
        currency="USD",
    )
    ri_m = next(m for m in iv_neg["methods"] if m["id"] == "residual_income")
    assert ri_m["unclestock_value"] is None
    assert ri_m["corrected_value"] is None
    corr_sum = iv_neg["summary"]["corrected"]
    if corr_sum and corr_sum["price_to_iv"] is not None:
        assert corr_sum["price_to_iv"] > 0.0
        assert corr_sum["margin_of_safety_pct"] < 100.0


def test_pass2_michelin_pre_split_dividend_and_forward_yield_cap():
    """Passe 2 — Dividende pré-split EODHD (ML.PA 14,19 % -> 4,55 %) et plafond ForwardAnnualDividendYield (88,9 % -> None)."""
    from app.finance_dividend_intel import compute_dividend_intel_metrics
    from app.finance_ratio_guards import resolve_eod_dividend_yield_pct

    ml_fund = {
        "Highlights": {"MarketCapitalization": 22_868_463_616, "DividendShare": 4.5, "DividendYield": 0.1419},
        "SplitsDividends": {
            "ForwardAnnualDividendYield": 0.0455,
            "ExDividendDate": "2022-05-17",
            "LastSplitFactor": "4:1",
            "LastSplitDate": "2022-06-16",
        },
    }
    assert resolve_eod_dividend_yield_pct(ml_fund) == 4.55

    lark_intel = compute_dividend_intel_metrics(
        symbol="LARK.ST",
        dividend_yield_pct=None,
        ann_dps=[],
        fcf_payout_pct=None,
        payout_ratio_pct=None,
        net_debt_ebitda=None,
        interest_coverage=None,
        piotroski_f=None,
        div_no_cut_10y=None,
        eod_fund={"SplitsDividends": {"ForwardAnnualDividendYield": 0.8889}},
    )
    assert lark_intel["div_forward_yield_pct"] is None


def test_pass2_flerie_quantization_glitch_and_rto_vol_36m():
    """Passe 2 — Glitch 0.0001 + RTO 7 472x sur FLERIE.ST neutralisés dans normalize_split_adjusted_bars et vol_36m_pct."""
    from app.finance_screener_quant_algos import _compute_bars_quant_and_tech

    bars = []
    # 15 mois avant RTO avec 1 séance glitch à 0.0001 puis RTO x7472
    day_idx = 0
    for yr in (2023, 2024):
        for mo in range(1, 13):
            for dy in (5, 15, 25):
                dt = f"{yr:04d}-{mo:02d}-{dy:02d}"
                if yr == 2023 and mo == 3 and dy == 15:
                    # Glitch 1 jour 0.0001
                    bars.append({"date": dt, "open": 0.0001, "high": 0.0001, "low": 0.0001, "close": 0.0001, "adjusted_close": 0.0051, "volume": 3000})
                elif (yr == 2024 and mo >= 6):
                    bars.append({"date": dt, "open": 0.52, "high": 0.54, "low": 0.50, "close": 0.52, "adjusted_close": 45.5, "volume": 50000})
                else:
                    bars.append({"date": dt, "open": 0.0001, "high": 0.0001, "low": 0.0001, "close": 0.0001, "adjusted_close": 0.0061, "volume": 5000})
                day_idx += 1

    clean = normalize_split_adjusted_bars(bars)
    ratios = [clean[i]["close"] / clean[i - 1]["close"] for i in range(1, len(clean))]
    assert max(ratios) < 2.0
    assert min(ratios) > 0.5

    q = _compute_bars_quant_and_tech(
        bars=bars,
        currency="SEK",
        fx_map={"SEK": 0.09},
        convert_to_eur_fn=lambda amt, cur, **kw: amt * 0.09 if amt else None,
    )
    assert q["vol_36m_pct"] is not None
    assert q["vol_36m_pct"] < 100.0


def test_ih_score_roce_semivol_zero_debt_and_7_trends():
    """IH Score : ROCE >= 18%, Semi-vol <= 18%, dette nulle = 1.0, et 7 critères de tendance sans biais i==0."""
    from app.finance_dossier import _compute_ih_score

    years = ["2023", "2024", "2025"]
    res = _compute_ih_score(
        years=years,
        rev_l=[100.0, 110.0, 125.0],
        ebit_l=[20.0, 23.0, 27.0],
        pretax_l=[19.0, 22.0, 26.0],
        roic_l=[15.0, 16.0, 18.0],
        croic_l=[12.0, 13.0, 15.0],
        beta_val=1.2,
        cov_ebitda_l=[None, None, None],
        cost_debt_l=[None, None, None],
        op_m=[20.0, 20.9, 21.6],
        net_m=[15.0, 15.5, 16.0],
        fcf_m=[14.0, 14.5, 15.2],
        ebitda_l=[25.0, 28.0, 32.0],
        roce_l=[20.0, 22.0, 24.0],
        semi_vol_l=[14.0, 15.5, 16.0],
        gross_m=[45.0, 46.0, 47.0],
        tot_debt_l=[0.0, 0.0, 0.0],
    )
    by_k = {c["key"]: c for c in res["criteria"]}
    assert by_k["roce_18"]["avg"] == 1.0
    assert by_k["semi_vol_ok"]["avg"] == 1.0
    assert by_k["cov_ok"]["avg"] == 1.0
    assert by_k["debt_cost_ok"]["avg"] == 1.0
    # Sur 3 ans en croissance continue, les critères de croissance ne sont plus dilués par i==0
    assert by_k["rev_up"]["avg"] == 1.0
    assert res["latest_score"] == 9.0
    assert len(res["trend_criteria"]) == 7
    assert res["trend"] == "Haussière"


