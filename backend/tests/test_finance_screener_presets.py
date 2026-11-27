"""Tests du Screener Multi-Marchés, des 24 Presets Quantitatifs, de l'Hygiène et du Ranking Composite."""

from __future__ import annotations

from pathlib import Path

from app.config import Settings
from app.finance_chat_tools import FinanceToolContext, _tool_screener_query
from app.finance_screener import (
    SCREENER_PRESETS,
    get_screener_metadata,
    query_screener,
)
from app.finance_screener_metrics import (
    METRICS_SCHEMA_VERSION,
    backfill_extended_metrics_fast,
    compute_extended_screener_metrics,
    convert_amount_to_eur,
)
from app.finance_warehouse import upsert_screener_snapshots, upsert_screener_technicals, warehouse_db_path


def _settings(tmp_path: Path) -> Settings:
    return Settings(
        _env_file=None,
        app_data_dir=str(tmp_path),
        database_url=f"sqlite:///{tmp_path / 'app.db'}",
        demo_mode=True,
    )


def _seed_sample_universe(db_path: Path) -> None:
    rows = [
        {
            "symbol": "ALPHA.PA",
            "eod_ticker": "ALPHA.PA",
            "yahoo_symbol": "ALPHA.PA",
            "asset_type": "stock",
            "name": "Alpha Industrie France",
            "exchange": "PA",
            "country": "France",
            "market_zone": "europe",
            "currency": "EUR",
            "sector": "Industrials",
            "industry": "Specialty Industrial Machinery",
            "cap_category": "Mid-Cap",
            "indices_csv": ",CAC40,STOXX600,",
            "market_cap": 450_000_000,
            "price": 120.0,
            "change_1m_pct": 8.0,
            "change_3m_pct": 14.0,
            "change_1y_pct": 42.0,
            "dist_52w_high_pct": -4.0,
            "pe_ttm": 12.0,
            "peg_ratio": 0.75,
            "ev_ebitda": 7.5,
            "pb_ratio": 2.1,
            "fcf_yield_pct": 8.5,
            "dividend_yield_pct": 3.2,
            "roic_pct": 21.0,
            "roe_pct": 22.0,
            "op_margin_pct": 19.0,
            "net_margin_pct": 14.0,
            "net_debt_ebitda": 0.6,
            "debt_to_equity_pct": 25.0,
            "rev_cagr_3y_pct": 15.0,
            "eps_cagr_3y_pct": 22.0,
            "beta": 0.68,
            "ih_score": 8.0,
            "piotroski_f": 8.0,
            "altman_z": 4.2,
            "mos_intrinsic_pct": 28.0,
            "sma50": 112.0,
            "sma200": 102.0,
            "rsi_14": 58.0,
            "adx_14": 28.0,
            "supertrend_dir": 1,
            "has_fundamentals": 1,
            "bars_count": 260,
            "bars_date": "2026-11-26",
            "scores_json": {
                "beneish_m_score": -2.45,
                "uncle_stock_score": 84.0,
                "quality_score": 88.0,
                "greenblatt_score": 91.0,
            },
            "metrics_json": {
                "__v": METRICS_SCHEMA_VERSION,
                "market_cap_eur": 450_000_000,
                "avg_turnover_3m_eur": 850_000,
                "change_6m_pct": 18.5,
                "ev_ebit": 8.2,
                "ev_fcf": 7.1,
                "ps_ratio": 1.2,
                "p_ncav": 0.55,
                "net_cash_to_mcap_pct": 40.0,
                "fcf_ev_yield_pct": 11.0,
                "buyback_yield_pct": 3.5,
                "shareholder_yield_pct": 6.7,
                "roe_5y_avg_pct": 19.5,
                "gp_to_assets_pct": 38.0,
                "gross_margin_pct": 64.0,
                "fcf_margin_pct": 24.0,
                "fcf_to_ni_pct": 95.0,
                "capex_to_cfo_pct": 22.0,
                "op_margin_3y_avg_pct": 16.0,
                "ebit_margin_exp_3y_pts": 3.0,
                "rule_of_40_pct": 42.0,
                "rev_yoy_pct": 18.0,
                "ebit_yoy_pct": 31.0,
                "eps_q_yoy_pct": 29.0,
                "eps_cagr_5y_pct": 19.0,
                "fcf_ttm_m": 38.0,
                "net_debt_m": -45.0,
                "interest_coverage": 18.0,
                "shares_change_3y_pct": -9.5,
                "shares_cagr_3y_pct": -3.3,
                "insiders_pct": 18.0,
                "ebit_pos_3y": 1,
                "ni_pos_5y": 1,
                "fcf_pos_5y": 1,
                "div_cagr_5y_pct": 12.0,
                "chowder_score": 15.2,
                "fcf_payout_pct": 38.0,
                "payout_ratio_pct": 32.0,
                "div_no_cut_10y": 1,
                "div_up_5y": 1,
                "piotroski_f_prev": 7.0,
                "piotroski_f_delta": 1.0,
                "iv_corrected": 165.0,
                "price_to_iv": 0.727,
                "wacc_pct": 7.8,
                "economic_spread_pct": 13.2,
                "us_advice": "Strong Buy",
                "us_categories": "Quality · GARP · Value",
            },
        },
        {
            "symbol": "BETA.MI",
            "eod_ticker": "BETA.MI",
            "yahoo_symbol": "BETA.MI",
            "asset_type": "stock",
            "name": "Beta Meccanica Italia",
            "exchange": "MI",
            "country": "Italie",
            "market_zone": "europe",
            "currency": "EUR",
            "sector": "Industrials",
            "industry": "Industrial Distribution",
            "cap_category": "Mid-Cap",
            "indices_csv": ",FTSEMIB,STOXX600,",
            "market_cap": 900_000_000,
            "price": 45.0,
            "change_1m_pct": 5.0,
            "change_3m_pct": 9.0,
            "change_1y_pct": 18.0,
            "dist_52w_high_pct": -38.0,
            "pe_ttm": 9.5,
            "peg_ratio": 0.9,
            "ev_ebitda": 6.8,
            "pb_ratio": 1.05,
            "fcf_yield_pct": 9.2,
            "dividend_yield_pct": 6.2,
            "roic_pct": 16.5,
            "roe_pct": 16.0,
            "op_margin_pct": 14.0,
            "net_debt_ebitda": 1.1,
            "debt_to_equity_pct": 35.0,
            "rev_cagr_3y_pct": 5.0,
            "eps_cagr_3y_pct": 8.0,
            "beta": 0.82,
            "piotroski_f": 8.0,
            "altman_z": 2.6,
            "mos_intrinsic_pct": 22.0,
            "sma50": 42.0,
            "sma200": 48.0,
            "has_fundamentals": 1,
            "bars_count": 260,
            "bars_date": "2026-11-26",
            "scores_json": {},  # Beneish NULL : doit passer en garde-fou hygiène mais PAS sur #20 Quant Trifecta strict
            "metrics_json": {
                "__v": METRICS_SCHEMA_VERSION,
                "market_cap_eur": 900_000_000,
                "avg_turnover_3m_eur": 420_000,
                "change_6m_pct": 6.0,
                "ev_ebit": 9.4,
                "fcf_ttm_m": 82.0,
                "fcf_payout_pct": 55.0,
                "piotroski_f_prev": 6.0,
                "piotroski_f_delta": 2.0,
                "us_advice": "Buy",
                "us_categories": "Value · Turnaround",
            },
        },
        {
            "symbol": "BANK.PA",
            "eod_ticker": "BANK.PA",
            "yahoo_symbol": "BANK.PA",
            "asset_type": "stock",
            "name": "Banque Européenne SA",
            "exchange": "PA",
            "country": "France",
            "market_zone": "europe",
            "currency": "EUR",
            "sector": "Financial Services",
            "industry": "Banks - Regional",
            "cap_category": "Large-Cap",
            "indices_csv": ",CAC40,",
            "market_cap": 15_000_000_000,
            "price": 60.0,
            "change_1y_pct": 12.0,
            "pe_ttm": 7.0,
            "pb_ratio": 0.8,
            "roic_pct": 18.0,
            "piotroski_f": 8.0,
            "altman_z": 2.1,
            "has_fundamentals": 1,
            "bars_count": 260,
            "scores_json": {"beneish_m_score": -2.1},
            "metrics_json": {
                "__v": METRICS_SCHEMA_VERSION,
                "market_cap_eur": 15_000_000_000,
                "avg_turnover_3m_eur": 12_000_000,
                "ev_ebit": 6.5,
            },
        },
        {
            "symbol": "UTIL.DE",
            "eod_ticker": "UTIL.DE",
            "yahoo_symbol": "UTIL.DE",
            "asset_type": "stock",
            "name": "Deutsche Utilities AG",
            "exchange": "XETRA",
            "country": "Allemagne",
            "market_zone": "europe",
            "currency": "EUR",
            "sector": "Utilities",
            "industry": "Regulated Electric",
            "cap_category": "Large-Cap",
            "indices_csv": ",DAX,",
            "market_cap": 8_000_000_000,
            "price": 30.0,
            "change_1y_pct": -5.0,
            "pe_ttm": -8.0,  # PER négatif (perte) : ne doit JAMAIS passer un filtre `PER <= 20` !
            "roic_pct": 17.0,
            "has_fundamentals": 1,
            "bars_count": 260,
            "scores_json": {"beneish_m_score": -1.1},  # Drapeau rouge Beneish (> -1.78)
            "metrics_json": {
                "__v": METRICS_SCHEMA_VERSION,
                "market_cap_eur": 8_000_000_000,
                "avg_turnover_3m_eur": 5_000_000,
                "ev_ebit": 8.0,
            },
        },
    ]
    upsert_screener_snapshots(db_path, rows, preserve_fundamentals_if_missing=False)
    upsert_screener_technicals(
        db_path,
        [
            {"symbol": "ALPHA.PA", "timeframe": "day", "price": 120.0, "sma50": 112.0, "sma200": 102.0, "rsi_14": 58.0, "adx_14": 28.0, "supertrend_dir": 1, "isopressure_p20": 64.0, "isopressure_p50": 51.0, "isopressure_20_50_diff": 13.0},
            {"symbol": "BETA.MI", "timeframe": "day", "price": 45.0, "sma50": 42.0, "sma200": 48.0, "rsi_14": 49.0},
            {"symbol": "BANK.PA", "timeframe": "day", "price": 60.0, "sma50": 58.0, "sma200": 55.0},
            {"symbol": "UTIL.DE", "timeframe": "day", "price": 30.0, "sma50": 31.0, "sma200": 33.0},
        ],
    )


def test_gbx_and_fx_normalization() -> None:
    # Pence britannique (GBX) : cours unitaire ÷ 100 puis × GBP->EUR ; MarketCap déjà en GBP
    fx = {"GBP": 1.18, "EUR": 1.0, "USD": 0.92}
    turnover_eur = convert_amount_to_eur(250_000 * 100.0, "GBX", is_per_share_price=True, fx_map=fx)
    assert turnover_eur is not None and abs(turnover_eur - 295_000.0) < 1.0

    mcap_eur = convert_amount_to_eur(500_000_000.0, "GBX", is_per_share_price=False, fx_map=fx)
    assert mcap_eur is not None and abs(mcap_eur - 590_000_000.0) < 1.0

    ext = compute_extended_screener_metrics(
        currency="GBp",
        price=420.0,
        market_cap=200_000_000.0,
        dividend_yield_pct=3.5,
        op_margin_pct=18.0,
        roic_pct=16.0,
        piotroski_f=7.0,
        bars=[{"close": 400.0, "adjusted_close": 400.0, "volume": 100_000} for _ in range(130)],
        ann_series={
            "TotalRevenue": {"2022": 100e6, "2023": 115e6, "2024": 135e6},
            "EBIT": {"2022": 15e6, "2023": 18e6, "2024": 25e6},
            "FreeCashFlow": {"2022": 12e6, "2023": 14e6, "2024": 20e6},
            "CurrentAssets": {"2024": 90e6},
            "TotalLiabilitiesNetMinorityInterest": {"2024": 40e6},
        },
        ann_dates=["2022", "2023", "2024"],
        fx_map=fx,
    )
    # 400 GBp × 100 000 = 400 000 GBP/j ≈ 472 000 EUR/j
    assert ext["avg_turnover_3m_eur"] == 472_000
    assert ext["market_cap_eur"] == 236_000_000
    assert ext["ebit_pos_3y"] == 1


def test_multi_markets_countries_exchanges_and_indices(tmp_path: Path) -> None:
    settings = _settings(tmp_path)
    db_path = warehouse_db_path(settings)
    _seed_sample_universe(db_path)

    # Sélection simultanée France + Italie (OU logique intra-pays)
    res_fr_it = query_screener(settings, countries=["France", "Italy"], auto_backfill=False)
    syms = {it["symbol"] for it in res_fr_it["items"]}
    assert syms == {"ALPHA.PA", "BETA.MI", "BANK.PA"}

    # Multi-places PA + MI avec exclusion sectorielle Financières/Foncières
    res_exch = query_screener(
        settings,
        exchanges=["PA", "MI"],
        exclude_financials_reits=True,
        auto_backfill=False,
    )
    assert {it["symbol"] for it in res_exch["items"]} == {"ALPHA.PA", "BETA.MI"}

    # Multi-indices CAC40 + FTSEMIB
    res_idx = query_screener(settings, index_codes=["CAC40", "FTSEMIB"], auto_backfill=False)
    assert {it["symbol"] for it in res_idx["items"]} == {"ALPHA.PA", "BETA.MI", "BANK.PA"}


def test_all_24_presets_compile_and_execute_cleanly(tmp_path: Path) -> None:
    settings = _settings(tmp_path)
    db_path = warehouse_db_path(settings)
    _seed_sample_universe(db_path)

    meta = get_screener_metadata(settings)
    assert len(meta["preset_families"]) == 6
    assert len(SCREENER_PRESETS) == 24
    numbered = [p["number"] for p in SCREENER_PRESETS if p.get("number") is not None]
    assert numbered == list(range(1, 21))

    # Chaque preset doit s'exécuter sans erreur SQL en mode strict ET en mode assoupli
    for preset in SCREENER_PRESETS:
        pid = preset["id"]
        strict_res = query_screener(
            settings,
            preset_id=pid,
            preset_mode="strict",
            apply_preset_rules=True,
            sort_by=preset["sort_by"],
            sort_dir=preset["sort_dir"],
            auto_backfill=False,
        )
        relaxed_res = query_screener(
            settings,
            preset_id=pid,
            preset_mode="relaxed",
            apply_preset_rules=True,
            sort_by=preset["sort_by"],
            sort_dir=preset["sort_dir"],
            auto_backfill=False,
        )
        assert relaxed_res["total"] >= strict_res["total"], f"Relaxed < Strict pour {pid}"


def test_greenblatt_excludes_utilities_and_beneish_modes_differ(tmp_path: Path) -> None:
    settings = _settings(tmp_path)
    db_path = warehouse_db_path(settings)
    _seed_sample_universe(db_path)

    # #2 Greenblatt : exclut BANK.PA (Financières) et UTIL.DE (Utilities), garde ALPHA.PA et BETA.MI
    gb = query_screener(
        settings,
        preset_id="magic_formula_greenblatt",
        apply_preset_rules=True,
        sort_by="composite_rank_score",
        auto_backfill=False,
    )
    assert [it["symbol"] for it in gb["items"]] == ["ALPHA.PA", "BETA.MI"]
    assert gb["items"][0]["composite_rank_score"] == 100.0
    assert gb["items"][1]["composite_rank_score"] == 50.0

    # #3 Deep Value Piotroski : Beneish en mode hygiène tolère BETA.MI (Beneish NULL) mais écarte BANK.PA (Financière)
    dv = query_screener(
        settings,
        preset_id="deep_value_piotroski",
        apply_preset_rules=True,
        auto_backfill=False,
    )
    assert [it["symbol"] for it in dv["items"]] == ["BETA.MI"]

    # #19 Turnaround Ange Déchu : BETA.MI a repli -38 %, FCF > 0, Piotroski 8 > N-1 (6) et Cours 45 >= SMA50 (42)
    ta = query_screener(
        settings,
        preset_id="turnaround_fallen_angel",
        apply_preset_rules=True,
        auto_backfill=False,
    )
    assert [it["symbol"] for it in ta["items"]] == ["BETA.MI"]

    # #20 Quant Trifecta : exige Beneish strictement <= -1.78 (exclut BETA.MI dont Beneish est NULL)
    qt = query_screener(
        settings,
        preset_id="quant_trifecta",
        apply_preset_rules=True,
        auto_backfill=False,
    )
    assert [it["symbol"] for it in qt["items"]] == ["ALPHA.PA"]


def test_negative_per_never_passes_lynch_and_chat_tool_multi_market(tmp_path: Path) -> None:
    settings = _settings(tmp_path)
    db_path = warehouse_db_path(settings)
    _seed_sample_universe(db_path)

    # UTIL.DE a pe_ttm = -8.0 : ne doit pas passer un filtre `between 0.01..20` du preset #9
    lynch = query_screener(settings, preset_id="lynch_garp", apply_preset_rules=True, auto_backfill=False)
    assert [it["symbol"] for it in lynch["items"]] == ["ALPHA.PA"]

    # Test de l'outil IA / Jarvis `finance_screener_query` avec multi-pays + alias rétrocompatible `quality_moat`
    ctx = FinanceToolContext(settings=settings, sessions=None, user_id=None)
    tool_out = _tool_screener_query(
        {"countries": ["France", "Italie"], "preset_id": "quality_moat"},
        ctx,
    )
    assert tool_out["total"] == 1
    assert tool_out["filters_applied"]["preset_id"] == "buffett_wide_moat"
    assert tool_out["items"][0]["symbol"] == "ALPHA.PA"
    assert tool_out["items"][0]["composite_rank_score"] == 100.0


def test_fast_metrics_backfill_enriches_legacy_snapshots_without_blocking(tmp_path: Path) -> None:
    settings = _settings(tmp_path)
    db_path = warehouse_db_path(settings)
    upsert_screener_snapshots(
        db_path,
        [
            {
                "symbol": "LEGACY.PA",
                "eod_ticker": "LEGACY.PA",
                "name": "Legacy Action",
                "exchange": "PA",
                "country": "France",
                "currency": "EUR",
                "market_cap": 300_000_000,
                "price": 50.0,
                "bars_count": 100,
                "has_fundamentals": 0,
                "metrics_json": {},
            }
        ],
    )
    updated = backfill_extended_metrics_fast(db_path, track_progress=False)
    assert updated == 1
    res = query_screener(settings, auto_backfill=False)
    assert res["items"][0]["market_cap_eur"] == 300_000_000


def test_fast_skip_scans_and_stamp_memoization_stay_exact_on_writes(tmp_path: Path) -> None:
    from app.finance_warehouse import (
        get_cached_symbols_set,
        get_screener_coverage,
        get_warehouse_eod_source_breakdown,
        get_warehouse_overview,
        list_warehouse_screener_symbols,
        upsert_eod_bars,
        upsert_fundamental_facts,
    )

    settings = _settings(tmp_path)
    db_path = warehouse_db_path(settings)

    upsert_eod_bars(
        db_path,
        "ALPHA.PA",
        [{"date": "2025-01-02", "open": 10.0, "high": 11.0, "low": 9.5, "close": 10.5, "adjusted_close": 10.5, "volume": 1000}],
        "eodhd",
    )
    upsert_fundamental_facts(
        db_path,
        "ALPHA.PA",
        "annual",
        {"TotalRevenue": {"2024-12-31": 120_000_000.0}},
        {"TotalRevenue": "income_statement"},
        source="eodhd",
        currency="EUR",
    )

    bd1 = get_warehouse_eod_source_breakdown(db_path)
    assert bd1["eodhd_bars_symbols_count"] == 1
    assert bd1["yahoo_only_bars_symbols_count"] == 0
    assert bd1["eodhd_fundamentals_count"] == 1
    assert get_warehouse_overview(db_path)["eod_bars_count"] == 1
    assert get_screener_coverage(db_path)["warehouse_symbols_count"] == 1
    assert "ALPHA.PA" in get_cached_symbols_set(db_path)
    assert list_warehouse_screener_symbols(db_path) == ["ALPHA.PA"]

    # Une nouvelle écriture doit invalider immédiatement l'empreinte sans lecture périmée
    upsert_eod_bars(
        db_path,
        "BETA.MI",
        [{"date": "2025-01-02", "open": 20.0, "high": 21.0, "low": 19.5, "close": 20.5, "adjusted_close": 20.5, "volume": 2000}],
        "yahoo_finance",
    )
    bd2 = get_warehouse_eod_source_breakdown(db_path)
    assert bd2["eodhd_bars_symbols_count"] == 1
    assert bd2["yahoo_only_bars_symbols_count"] == 1
    assert bd2["total_bars_symbols"] == 2
    assert get_warehouse_overview(db_path)["eod_bars_count"] == 2
    assert get_screener_coverage(db_path)["warehouse_symbols_count"] == 2
    assert {"ALPHA.PA", "BETA.MI"}.issubset(get_cached_symbols_set(db_path))
    assert list_warehouse_screener_symbols(db_path) == ["ALPHA.PA", "BETA.MI"]


