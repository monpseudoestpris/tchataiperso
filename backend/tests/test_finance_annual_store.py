"""Tests unitaires et d'intégration SQLite isolés pour `finance_annual_store.py`."""

from __future__ import annotations

from pathlib import Path

from app.finance_annual_store import (
    ANNUAL_COMPUTED_SCHEMA_VERSION,
    backfill_annual_computed_fast,
    compute_annual_computed_rows,
    get_annual_computed_rows,
    upsert_annual_computed_rows,
)
from app.finance_warehouse import (
    init_warehouse,
    upsert_eod_bars,
    upsert_fundamental_facts,
    upsert_screener_snapshots,
)


def _multi_year_series(n_years: int = 8) -> tuple[dict[str, dict[str, float | None]], list[str], list[dict]]:
    dates = [f"{2018 + i}-12-31" for i in range(n_years)]
    series: dict[str, dict[str, float | None]] = {
        "TotalRevenue": {d: 10_000_000_000.0 * (1.06 ** i) for i, d in enumerate(dates)},
        "CostOfRevenue": {d: -4_000_000_000.0 * (1.05 ** i) for i, d in enumerate(dates)},
        "GrossProfit": {d: 6_000_000_000.0 * (1.065 ** i) for i, d in enumerate(dates)},
        "OperatingIncome": {d: 2_000_000_000.0 * (1.07 ** i) for i, d in enumerate(dates)},
        "EBIT": {d: 2_000_000_000.0 * (1.07 ** i) for i, d in enumerate(dates)},
        "EBITDA": {d: 2_800_000_000.0 * (1.07 ** i) for i, d in enumerate(dates)},
        "DepreciationAndAmortization": {d: 800_000_000.0 * (1.05 ** i) for i, d in enumerate(dates)},
        "InterestExpense": {d: -150_000_000.0 for d in dates},
        "PretaxIncome": {d: 1_850_000_000.0 * (1.07 ** i) for i, d in enumerate(dates)},
        "TaxProvision": {d: 450_000_000.0 * (1.07 ** i) for i, d in enumerate(dates)},
        "NetIncome": {d: 1_400_000_000.0 * (1.07 ** i) for i, d in enumerate(dates)},
        "DilutedEPS": {d: 3.5 * (1.07 ** i) for i, d in enumerate(dates)},
        "TotalAssets": {d: 20_000_000_000.0 * (1.04 ** i) for i, d in enumerate(dates)},
        "CurrentAssets": {d: 5_000_000_000.0 * (1.04 ** i) for i, d in enumerate(dates)},
        "CurrentLiabilities": {d: 3_500_000_000.0 * (1.03 ** i) for i, d in enumerate(dates)},
        "TotalLiabilitiesNetMinorityInterest": {d: 9_000_000_000.0 * (1.02 ** i) for i, d in enumerate(dates)},
        "CashAndCashEquivalents": {d: 1_500_000_000.0 * (1.06 ** i) for i, d in enumerate(dates)},
        "TotalDebt": {d: 4_500_000_000.0 for d in dates},
        "LongTermDebt": {d: 3_800_000_000.0 for d in dates},
        "StockholdersEquity": {d: 11_000_000_000.0 * (1.05 ** i) for i, d in enumerate(dates)},
        "RetainedEarnings": {d: 7_000_000_000.0 * (1.06 ** i) for i, d in enumerate(dates)},
        "CommonStockSharesOutstanding": {d: 400_000_000.0 for d in dates},
        "OperatingCashFlow": {d: 2_300_000_000.0 * (1.07 ** i) for i, d in enumerate(dates)},
        "CapitalExpenditure": {d: -900_000_000.0 * (1.04 ** i) for i, d in enumerate(dates)},
        "FreeCashFlow": {d: 1_400_000_000.0 * (1.08 ** i) for i, d in enumerate(dates)},
        "CashDividendsPaid": {d: -500_000_000.0 * (1.05 ** i) for i, d in enumerate(dates)},
        "RepurchaseOfCapitalStock": {d: -100_000_000.0 for d in dates},
    }
    bars = []
    for i, d in enumerate(dates):
        yr = d[:4]
        for day in range(1, 26):
            bars.append({
                "date": f"{yr}-04-{day:02d}",
                "open": 90.0 + i * 8.0,
                "high": 92.0 + i * 8.0,
                "low": 88.0 + i * 8.0,
                "close": 90.0 + i * 8.0 + day * 0.1,
                "adjusted_close": 90.0 + i * 8.0 + day * 0.1,
                "volume": 350_000,
            })
    return series, dates, bars


def test_compute_and_upsert_all_fiscal_years_roundtrip(tmp_path: Path):
    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)

    series, dates, bars = _multi_year_series(8)
    rows = compute_annual_computed_rows(
        symbol="AI.PA",
        ann_series=series,
        dates=dates,
        currency="EUR",
        country_iso3="FRA",
        beta=0.75,
        bars=bars,
    )
    assert len(rows) == 8
    assert [r["fiscal_year"] for r in rows] == [str(2018 + i) for i in range(8)]

    last = rows[-1]
    assert last["ref_price"] is not None and last["ref_price"] > 0
    assert last["ratios"]["pe_ttm"] is not None
    assert last["ratios"]["roic"] is not None
    assert last["ratios"]["roe_5y_avg_pct"] is not None
    assert last["ratios"]["chowder_score"] is not None
    assert last["ratios"]["div_up_5y"] == 1.0
    assert last["ratios"]["avg_turnover_3m_eur"] is not None
    assert last["ratios"]["amihud_illiq"] is not None
    assert last["scores"]["altman_z_double_prime"] is not None
    assert last["scores"]["fs_score_10"] is not None
    assert any(k.startswith("us_") for k in last["scores"])
    assert last["intrinsic"]["wacc_pct"] is not None
    assert last["intrinsic"]["iv_summary_corrected"] is not None
    assert any(k.startswith("iv_") and k != "iv_summary_corrected" for k in last["intrinsic"])

    # Upsert idempotent + lecture
    written = upsert_annual_computed_rows(db_path, "AI.PA", rows)
    assert written == 8
    written_again = upsert_annual_computed_rows(db_path, "AI.PA", rows)
    assert written_again == 8

    loaded = get_annual_computed_rows(db_path, "AI.PA")
    assert len(loaded) == 8
    assert loaded[-1]["fiscal_year"] == "2025"
    assert loaded[-1]["schema_version"] == ANNUAL_COMPUTED_SCHEMA_VERSION
    assert loaded[-1]["intrinsic"]["wacc_pct"] == last["intrinsic"]["wacc_pct"]


def test_backfill_annual_computed_fast_idempotent_and_force(tmp_path: Path):
    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)

    series, dates, bars = _multi_year_series(6)
    upsert_eod_bars(db_path, "MC.PA", bars, source="test")
    upsert_fundamental_facts(
        db_path,
        "MC.PA",
        "annual",
        series,
        statement_map={},
        source="eodhd",
        currency="EUR",
    )
    upsert_screener_snapshots(
        db_path,
        [
            {
                "symbol": "MC.PA",
                "name": "LVMH",
                "currency": "EUR",
                "country": "FRA",
                "beta": 0.95,
                "price": 135.0,
                "market_cap": 54_000_000_000.0,
                "has_fundamentals": 1,
                "bars_count": len(bars),
            }
        ],
    )

    n1 = backfill_annual_computed_fast(db_path)
    assert n1 == 1

    loaded = get_annual_computed_rows(db_path, "MC.PA")
    assert len(loaded) == 6
    assert loaded[-1]["ratios"]["pe_ttm"] is not None
    assert loaded[-1]["intrinsic"]["wacc_pct"] is not None

    # Second passage sans force : rien à recalculer
    n2 = backfill_annual_computed_fast(db_path)
    assert n2 == 0

    # Avec force=True : recalcule bien le titre
    n3 = backfill_annual_computed_fast(db_path, force=True)
    assert n3 == 1


def test_post_period_ref_price_and_unadjusted_bonus_share_normalization():
    """Vérifie :
    1) l'ancrage post-clôture (>= period_date + 90j) sans look-ahead ;
    2) la normalisation d'une attribution gratuite 11:10 non rétro-ajustée dans les actions/BPA ;
    3) l'absence de double-ajustement sur un split 10:1 déjà retraité dans les fondamentaux ;
    4) la normalisation 'France' -> 'FRA' et la présence de iv_summary_unclestock.
    """
    series, dates, _ = _multi_year_series(5)  # 2018-12-31 .. 2022-12-31
    # Simule une attribution gratuite 11:10 le 2023-06-08 non retraitée sur 2018..2022 (400M -> 440M au S1 2023)
    qtr_series = {
        "CommonStockSharesOutstanding": {"2023-06-30": 440_000_000.0},
    }
    eod_fund = {
        "General": {"CountryISO": "FR", "Sector": "Basic Materials", "Industry": "Specialty Chemicals"},
        "SplitsDividends": {"LastSplitDate": "2023-06-08", "LastSplitFactor": "11:10"},
    }
    bars = []
    for yr in range(2018, 2024):
        bars.append({"date": f"{yr}-04-02", "open": 100.0, "high": 101.0, "low": 99.0, "close": 100.0, "adjusted_close": 100.0, "volume": 200_000})

    rows = compute_annual_computed_rows(
        symbol="AI.PA",
        ann_series=series,
        dates=dates,
        currency="EUR",
        country_iso3="France",
        beta=0.62,
        shares_fallback=440_000_000.0,
        bars=bars,
        eod_fund=eod_fund,
        qtr_series=qtr_series,
    )
    assert len(rows) == 5
    last = rows[-1]
    assert last["fiscal_year"] == "2022"
    # L'exercice clos le 2022-12-31 doit prendre le cours post-clôture 2023-04-02 (et non 2022-04-02 !)
    assert last["ref_price_date"] == "2023-04-02"
    # Actions 2022 ajustées de 11:10 : 400M * 1.1 = 440M
    assert last["ratios"]["shares_outstanding"] == 440_000_000.0
    assert last["intrinsic"].get("iv_summary_unclestock") is not None
    assert last["intrinsic"].get("iv_summary_corrected") is not None

    # Inversement, si les actions fondamentales sont DÉJÀ retraitées d'un split 10:1 (ex. NVDA : 400M avant et après)
    already_adj_bars = [
        {"date": "2022-06-09", "open": 1000.0, "high": 1005.0, "low": 995.0, "close": 1000.0, "adjusted_close": 100.0, "volume": 500_000},
        {"date": "2022-06-10", "open": 100.0, "high": 101.0, "low": 99.0, "close": 100.0, "adjusted_close": 100.0, "volume": 5_000_000},
        {"date": "2023-04-03", "open": 110.0, "high": 112.0, "low": 108.0, "close": 110.0, "adjusted_close": 110.0, "volume": 4_000_000},
    ]
    rows_nvda = compute_annual_computed_rows(
        symbol="NVDA.US",
        ann_series=series,
        dates=dates,
        currency="USD",
        country_iso3="USA",
        bars=already_adj_bars,
        eod_fund={"SplitsDividends": {"LastSplitDate": "2022-06-10", "LastSplitFactor": "10:1"}},
    )
    # Aucun double-ajustement : reste à 400M
    assert rows_nvda[-1]["ratios"]["shares_outstanding"] == 400_000_000.0
