"""Tests unitaires et d'intégration pour `finance_dividend_intel.py` et les nouveaux presets Dividendes."""

from __future__ import annotations

import json
from pathlib import Path

from app.config import Settings
from app.finance_dividend_intel import (
    CURATED_DIVIDEND_MAP,
    DIVIDEND_UNIVERSES_META,
    classify_dividend_tier,
    compute_dividend_intel_metrics,
    compute_dividend_safety_score,
)
from app.finance_screener import query_screener
from app.finance_screener_presets import resolve_screener_preset
from app.finance_warehouse import init_warehouse, upsert_screener_snapshots, warehouse_db_path


def test_curated_dividend_king_and_anti_cut_guardrail() -> None:
    assert "KO.US" in CURATED_DIVIDEND_MAP
    res_king = compute_dividend_intel_metrics(
        symbol="KO.US",
        sector="Consumer Defensive",
        dividend_yield_pct=3.1,
        ann_dps=[1.64, 1.68, 1.76, 1.84, 1.94],
        fcf_payout_pct=62.0,
        payout_ratio_pct=71.0,
        net_debt_ebitda=1.8,
        interest_coverage=14.0,
        piotroski_f=7,
        div_no_cut_10y=1,
        eod_fund={
            "SplitsDividends": {
                "ForwardAnnualDividendYield": 0.032,
                "ExDividendDate": "2026-09-15",
                "NumberDividendsByYear": {"0": {"Year": 2025, "Count": 4}, "1": {"Year": 2026, "Count": 3}},
            }
        },
    )
    assert res_king["div_consecutive_growth_years"] >= 50
    assert res_king["div_tier"] == 4
    assert res_king["div_payments_per_year"] == 4
    assert res_king["div_forward_yield_pct"] == 3.2
    assert res_king["div_ex_date"] == "2026-09-15"
    assert res_king["div_cagr_3y_pct"] is not None and res_king["div_cagr_3y_pct"] > 4.0
    assert res_king["div_safety_score"] is not None and res_king["div_safety_score"] >= 70.0

    res_cut = compute_dividend_intel_metrics(
        symbol="KO.US",
        sector="Consumer Defensive",
        dividend_yield_pct=2.0,
        ann_dps=[1.68, 1.76, 1.84, 1.94, 1.10],
        fcf_payout_pct=95.0,
        payout_ratio_pct=110.0,
        net_debt_ebitda=4.2,
        interest_coverage=2.5,
        piotroski_f=3,
        div_no_cut_10y=0,
    )
    assert res_cut["div_consecutive_growth_years"] == 0
    assert res_cut["div_tier"] == 0
    assert res_cut["div_safety_score"] is not None and res_cut["div_safety_score"] < 40.0


def test_reit_monthly_dividend_and_sector_adapted_safety() -> None:
    safety_reit = compute_dividend_safety_score(
        sector="Real Estate",
        industry="REIT - Retail",
        dividend_yield_pct=5.4,
        fcf_payout_pct=95.0,
        payout_ratio_pct=82.0,
        net_debt_ebitda=5.6,
        interest_coverage=2.8,
        piotroski_f=7,
        div_no_cut_10y=1,
        consecutive_growth_years=30,
    )
    assert safety_reit is not None and safety_reit >= 75.0

    res_monthly = compute_dividend_intel_metrics(
        symbol="O.US",
        sector="Real Estate",
        dividend_yield_pct=5.4,
        ann_dps=[2.80, 2.90, 2.97, 3.06, 3.15],
        fcf_payout_pct=85.0,
        payout_ratio_pct=80.0,
        net_debt_ebitda=5.5,
        interest_coverage=3.0,
        piotroski_f=7,
        div_no_cut_10y=1,
        eod_fund={"SplitsDividends": {"NumberDividendsByYear": {"0": {"Year": 2025, "Count": 12}}}},
    )
    assert res_monthly["div_payments_per_year"] == 12
    assert res_monthly["div_tier"] == 3


def test_tier_classification_and_universes_meta() -> None:
    assert classify_dividend_tier(55) == 4
    assert classify_dividend_tier(25) == 3
    assert classify_dividend_tier(10) == 2
    assert classify_dividend_tier(5) == 1
    assert classify_dividend_tier(2) == 0
    assert set(DIVIDEND_UNIVERSES_META) == {"kings", "aristocrats_us", "aristocrats_eu"}
    assert len(DIVIDEND_UNIVERSES_META["kings"]["entries"]) >= 45
    assert len(DIVIDEND_UNIVERSES_META["aristocrats_eu"]["entries"]) >= 35


def test_new_dividend_presets_work_in_query_screener(tmp_path: Path) -> None:
    settings = Settings(_env_file=None, data_dir=tmp_path, finance_data_dir=tmp_path)
    db_path = warehouse_db_path(settings)
    init_warehouse(db_path)

    for pid in (
        "dividend_kings",
        "dividend_aristocrats",
        "dividend_achievers_growth",
        "high_yield_safe",
        "total_shareholder_yield",
    ):
        assert resolve_screener_preset(pid) is not None

    upsert_screener_snapshots(
        db_path,
        [
            {
                "symbol": "KO.US",
                "eod_ticker": "KO.US",
                "yahoo_symbol": "KO",
                "asset_type": "stock",
                "name": "Coca-Cola",
                "exchange": "US",
                "currency": "USD",
                "sector": "Consumer Defensive",
                "market_zone": "north_america",
                "price": 65.0,
                "market_cap": 280e9,
                "dividend_yield_pct": 3.1,
                "piotroski_f": 7,
                "has_fundamentals": 1,
                "metrics_json": json.dumps(
                    {
                        "__v": 5,
                        "avg_turnover_3m_eur": 500_000_000,
                        "div_consecutive_growth_years": 62,
                        "div_tier": 4,
                        "div_safety_score": 82.0,
                        "div_cagr_5y_pct": 4.2,
                        "fcf_payout_pct": 62.0,
                        "chowder_score": 7.3,
                        "div_payments_per_year": 4,
                        "div_ex_date": "2026-09-15",
                    }
                ),
            },
            {
                "symbol": "O.US",
                "eod_ticker": "O.US",
                "yahoo_symbol": "O",
                "asset_type": "stock",
                "name": "Realty Income",
                "exchange": "US",
                "currency": "USD",
                "sector": "Real Estate",
                "market_zone": "north_america",
                "price": 58.0,
                "market_cap": 50e9,
                "dividend_yield_pct": 5.5,
                "piotroski_f": 7,
                "has_fundamentals": 1,
                "metrics_json": json.dumps(
                    {
                        "__v": 5,
                        "avg_turnover_3m_eur": 200_000_000,
                        "div_consecutive_growth_years": 30,
                        "div_tier": 3,
                        "div_safety_score": 79.0,
                        "div_cagr_5y_pct": 3.5,
                        "fcf_payout_pct": 80.0,
                        "div_payments_per_year": 12,
                    }
                ),
            },
        ],
    )

    res_kings = query_screener(settings, preset_id="dividend_kings", apply_preset_rules=True, auto_backfill=False)
    assert res_kings["total"] == 1
    assert res_kings["items"][0]["symbol"] == "KO.US"
    assert res_kings["items"][0]["div_ex_date"] == "2026-09-15"

    res_hy = query_screener(settings, preset_id="high_yield_safe", apply_preset_rules=True, auto_backfill=False)
    assert res_hy["total"] == 1
    assert res_hy["items"][0]["symbol"] == "O.US"
    assert res_hy["items"][0]["div_payments_per_year"] == 12


def test_dividend_universes_coverage_and_hydration(tmp_path: Path) -> None:
    from app.finance_dividend_intel import get_dividend_universes_status, hydrate_dividend_universe

    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)

    before = get_dividend_universes_status(db_path)
    kings_before = next(u for u in before["universes"] if u["id"] == "kings")
    assert kings_before["present"] == 0
    assert kings_before["missing"] == kings_before["total"]

    res = hydrate_dividend_universe(db_path, "kings")
    assert res["seeded_count"] == kings_before["total"]
    assert res["queued_count"] == kings_before["total"]

    after = get_dividend_universes_status(db_path)
    kings_after = next(u for u in after["universes"] if u["id"] == "kings")
    assert kings_after["present"] == kings_before["total"]
    assert kings_after["with_fundamentals"] == 0

    # Deuxième appel idempotent : 0 nouveau seed
    res2 = hydrate_dividend_universe(db_path, "kings")
    assert res2["seeded_count"] == 0


def test_safety_v2_adversarial_edge_cases() -> None:
    """Vérifie les 5 garde-fous critiques du Score de Sûreté V2."""
    # 1) Dénominateurs négatifs (FCF < 0 -> fcf_payout = -200%, EBITDA < 0 -> nd_ebitda = -4.0) :
    #    ne doivent JAMAIS être notés 100/100 comme <= 40% ou trésorerie nette !
    neg_denom = compute_dividend_safety_score(
        sector="Industrials",
        dividend_yield_pct=4.5,
        fcf_payout_pct=-200.0,
        payout_ratio_pct=-150.0,
        net_debt_ebitda=-4.0,
        ebitda_positive=False,
        interest_coverage=-1.5,
        piotroski_f=3,
        div_no_cut_10y=0,
    )
    assert neg_denom is not None and neg_denom < 10.0

    # 2) Données lacunaires (seulement Historique w=10 + Payout RN w=15 => Σw = 25 < 60, 0 pilier dette) -> None
    sparse = compute_dividend_safety_score(
        sector="Healthcare",
        dividend_yield_pct=3.0,
        fcf_payout_pct=None,
        payout_ratio_pct=55.0,
        net_debt_ebitda=None,
        interest_coverage=None,
        piotroski_f=None,
        div_no_cut_10y=1,
        consecutive_growth_years=25,
    )
    assert sparse is None

    # 3) Foncière (REIT) saine (LTV 36%, CFO Payout 72%, ICR 3.4x) vs Foncière surendettée (LTV 68%, ICR 1.2x)
    reit_healthy = compute_dividend_safety_score(
        sector="Real Estate",
        industry="REIT - Retail",
        dividend_yield_pct=5.2,
        fcf_payout_pct=None,
        payout_ratio_pct=135.0,  # RN IFRS écrasé par amortissements : ignoré au profit de cfo_ffo_payout_pct !
        cfo_ffo_payout_pct=72.0,
        ltv_pct=36.0,
        reit_icr=3.4,
        net_debt_ebitda=None,
        interest_coverage=None,
        piotroski_f=3,  # Ignoré sur REIT
        div_no_cut_10y=1,
        consecutive_growth_years=25,
    )
    reit_overleveraged = compute_dividend_safety_score(
        sector="Real Estate",
        industry="REIT - Office",
        dividend_yield_pct=8.8,
        fcf_payout_pct=None,
        payout_ratio_pct=90.0,
        cfo_ffo_payout_pct=85.0,
        ltv_pct=68.0,
        reit_icr=1.2,
        net_debt_ebitda=None,
        interest_coverage=None,
        piotroski_f=8,
        div_no_cut_10y=1,
        consecutive_growth_years=12,
    )
    assert reit_healthy is not None and reit_healthy >= 85.0
    assert reit_overleveraged is not None and reit_overleveraged < 55.0

    # 4) Utilities régulées (DN/EBITDA = 3.4x normal pour Engie/Iberdrola) + continuité sans falaise à 60% vs 60.2%
    util_score = compute_dividend_safety_score(
        sector="Utilities",
        dividend_yield_pct=5.0,
        fcf_payout_pct=68.0,
        payout_ratio_pct=62.0,
        net_debt_ebitda=3.4,
        interest_coverage=4.2,
        piotroski_f=7,
        div_no_cut_10y=1,
        consecutive_growth_years=10,
    )
    assert util_score is not None and util_score >= 78.0

    s_600 = compute_dividend_safety_score(
        sector="Consumer Defensive",
        dividend_yield_pct=3.0,
        fcf_payout_pct=60.0,
        payout_ratio_pct=55.0,
        net_debt_ebitda=1.5,
        interest_coverage=8.0,
        piotroski_f=7,
        div_no_cut_10y=1,
    )
    s_602 = compute_dividend_safety_score(
        sector="Consumer Defensive",
        dividend_yield_pct=3.0,
        fcf_payout_pct=60.2,
        payout_ratio_pct=55.0,
        net_debt_ebitda=1.5,
        interest_coverage=8.0,
        piotroski_f=7,
        div_no_cut_10y=1,
    )
    assert s_600 is not None and s_602 is not None and abs(s_600 - s_602) < 0.5

    # 5) Cyclique en haut de cycle affichant 10.2 % de rendement : plafonné strictement < 70 (Ambre, jamais Vert)
    cyclical_trap = compute_dividend_safety_score(
        sector="Energy",
        dividend_yield_pct=10.2,
        fcf_payout_pct=35.0,
        payout_ratio_pct=35.0,
        net_debt_ebitda=0.4,
        ebitda_positive=True,
        interest_coverage=15.0,
        piotroski_f=8,
        div_no_cut_10y=1,
        consecutive_growth_years=15,
        hist_avg_yield_pct=4.5,
    )
    assert cyclical_trap is not None and cyclical_trap <= 68.0
