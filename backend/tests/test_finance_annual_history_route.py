"""Tests de la route GET /api/finance/annual-history (valorisations intrinsèques & scores historiques)."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.config import Settings
from app.finance_annual_store import ANNUAL_COMPUTED_SCHEMA_VERSION, upsert_annual_computed_rows
from app.finance_warehouse import init_warehouse, warehouse_db_path
from app.main import create_app
from app.models import Base, User


def _make_client(tmp_path: Path) -> tuple[TestClient, Settings]:
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path / 'app.db'}",
        data_dir=tmp_path / "data",
        finance_data_dir=tmp_path / "finance",
        secret_key="test-secret-annual-history",
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add(
            User(
                username="analyst",
                password_hash=hash_password("Password123!"),
                is_admin=False,
                active=True,
            )
        )
        db.commit()
    client = TestClient(app)
    return client, settings


def _login_user(client: TestClient) -> None:
    res = client.post(
        "/api/auth/login",
        json={"username": "analyst", "password": "Password123!"},
        headers={"origin": "http://localhost:3001"},
    )
    assert res.status_code == 200, res.text


def test_annual_history_requires_auth(tmp_path: Path) -> None:
    client, _ = _make_client(tmp_path)
    res = client.get("/api/finance/annual-history?symbol=AAPL.US")
    assert res.status_code == 401


def test_annual_history_rejects_invalid_symbol(tmp_path: Path) -> None:
    client, _ = _make_client(tmp_path)
    _login_user(client)
    res = client.get("/api/finance/annual-history?symbol=BAD%20SYMBOL!!")
    assert res.status_code == 400


def test_annual_history_returns_stored_intrinsic_and_scores(tmp_path: Path) -> None:
    client, settings = _make_client(tmp_path)
    _login_user(client)

    db_path = warehouse_db_path(settings)
    init_warehouse(db_path)
    upsert_annual_computed_rows(
        db_path,
        "AAPL.US",
        [
            {
                "symbol": "AAPL.US",
                "fiscal_year": "2023",
                "period_date": "2023-09-30",
                "currency": "USD",
                "ref_price_date": "2023-10-02",
                "ref_price": 173.75,
                "ratios": {"pe_ttm": 28.1},
                "scores": {"us_piotroski_f_score": 7.0, "us_altman_z_score": 8.9, "us_uncle_stock_score": 71.5},
                "intrinsic": {"iv_summary_corrected": 162.4, "iv_buffett": 154.0, "iv_lynch": 178.2},
                "schema_version": ANNUAL_COMPUTED_SCHEMA_VERSION,
                "computed_at": "2026-12-09T00:00:00+00:00",
            },
            {
                "symbol": "AAPL.US",
                "fiscal_year": "2024",
                "period_date": "2024-09-28",
                "currency": "USD",
                "ref_price_date": "2024-10-01",
                "ref_price": 226.21,
                "ratios": {"pe_ttm": 34.2},
                "scores": {"us_piotroski_f_score": 8.0, "us_altman_z_score": 9.4, "us_uncle_stock_score": 74.2},
                "intrinsic": {"iv_summary_corrected": 195.2, "iv_buffett": 182.4, "iv_lynch": 210.1},
                "schema_version": ANNUAL_COMPUTED_SCHEMA_VERSION,
                "computed_at": "2026-12-09T00:00:00+00:00",
            },
        ],
    )

    res = client.get("/api/finance/annual-history?symbol=AAPL.US")
    assert res.status_code == 200, res.text
    payload = res.json()
    assert payload["symbol"] == "AAPL.US"
    assert payload["currency"] == "USD"
    assert len(payload["rows"]) == 2
    assert payload["rows"][0]["fiscal_year"] == "2023"
    assert payload["rows"][1]["scores"]["us_piotroski_f_score"] == 8.0
    assert payload["rows"][1]["intrinsic"]["iv_buffett"] == 182.4
    assert payload["rows"][1]["intrinsic"]["iv_lynch"] == 210.1
    assert "ratios" not in payload["rows"][1]


def test_annual_history_invalidates_stale_cache_and_appends_ttm_point(tmp_path: Path) -> None:
    """Vérifie le recalcul automatique quand fundamentals_updated_at > computed_at et l'ajout du palier TTM."""
    from app.finance_warehouse import save_snapshot, upsert_eod_bars, upsert_fundamental_facts, upsert_screener_snapshots

    client, settings = _make_client(tmp_path)
    _login_user(client)
    db_path = warehouse_db_path(settings)
    init_warehouse(db_path)

    dates = [f"{2020 + i}-12-31" for i in range(6)]  # 2020..2025
    ann_series = {
        "TotalRevenue": {d: 20e9 * (1.05 ** i) for i, d in enumerate(dates)},
        "GrossProfit": {d: 12e9 * (1.05 ** i) for i, d in enumerate(dates)},
        "OperatingIncome": {d: 4.5e9 * (1.05 ** i) for i, d in enumerate(dates)},
        "EBITDA": {d: 7.0e9 * (1.06 ** i) for i, d in enumerate(dates)},
        "DepreciationAndAmortization": {d: 2.5e9 for d in dates},
        "InterestExpense": {d: -350e6 for d in dates},
        "PretaxIncome": {d: 4.15e9 * (1.05 ** i) for i, d in enumerate(dates)},
        "TaxProvision": {d: 1.0e9 * (1.05 ** i) for i, d in enumerate(dates)},
        "NetIncome": {d: 3.15e9 * (1.05 ** i) for i, d in enumerate(dates)},
        "DilutedEPS": {d: (3.15e9 * (1.05 ** i)) / 580e6 for i, d in enumerate(dates)},
        "CommonStockSharesOutstanding": {d: 580e6 for d in dates},
        "StockholdersEquity": {d: 24e9 + 1e9 * i for i, d in enumerate(dates)},
        "GoodwillAndIntangibleAssets": {d: 15e9 for d in dates},
        "TotalAssets": {d: 50e9 for d in dates},
        "CurrentAssets": {d: 8e9 for d in dates},
        "CurrentLiabilities": {d: 7e9 for d in dates},
        "TotalLiabilitiesNetMinorityInterest": {d: 25e9 for d in dates},
        "TotalDebt": {d: 11e9 for d in dates},
        "NetDebt": {d: 9.5e9 for d in dates},
        "CashAndCashEquivalents": {d: 1.5e9 for d in dates},
        "OperatingCashFlow": {d: 6.0e9 for d in dates},
        "CapitalExpenditure": {d: -3.5e9 for d in dates},
        "FreeCashFlow": {d: 2.5e9 for d in dates},
        "CashDividendsPaid": {d: -1.8e9 for d in dates},
    }
    # Semestres S1 2025, S2 2025, S1 2026 (dette nette bondit à 15.2 Md€ et FCF chute au S1 2026)
    qtr_series = {
        "FreeCashFlow": {"2025-06-30": 1.0e9, "2025-12-31": 1.5e9, "2026-06-30": 0.05e9},
        "OperatingCashFlow": {"2025-06-30": 2.8e9, "2025-12-31": 3.2e9, "2026-06-30": 1.85e9},
        "CapitalExpenditure": {"2025-06-30": -1.8e9, "2025-12-31": -1.7e9, "2026-06-30": -1.8e9},
        "EBITDA": {"2025-06-30": 3.9e9, "2025-12-31": 4.1e9, "2026-06-30": 4.2e9},
        "DilutedEPS": {"2025-06-30": 3.0, "2025-12-31": 2.95, "2026-06-30": 2.85},
        "StockholdersEquity": {"2026-06-30": 26.5e9},
        "GoodwillAndIntangibleAssets": {"2026-06-30": 18.2e9},
        "TotalDebt": {"2026-06-30": 17.0e9},
        "NetDebt": {"2026-06-30": 15.2e9},
        "CommonStockSharesOutstanding": {"2026-06-30": 638e6},
    }
    upsert_fundamental_facts(db_path, "AI.PA", "annual", ann_series, statement_map={}, source="eodhd", currency="EUR")
    upsert_fundamental_facts(db_path, "AI.PA", "quarterly", qtr_series, statement_map={}, source="eodhd", currency="EUR")
    upsert_eod_bars(
        db_path,
        "AI.PA",
        [
            {"date": f"{yr}-04-02", "open": 150.0, "high": 152.0, "low": 148.0, "close": 150.0, "adjusted_close": 150.0, "volume": 500_000}
            for yr in range(2020, 2027)
        ]
        + [{"date": "2026-12-09", "open": 192.0, "high": 193.5, "low": 191.5, "close": 192.96, "adjusted_close": 192.96, "volume": 900_000}],
        source="eodhd",
    )
    save_snapshot(
        db_path,
        "AI.PA",
        "eodhd",
        "fundamentals",
        {
            "General": {"CountryISO": "FR", "CurrencyCode": "EUR", "Sector": "Basic Materials", "Industry": "Specialty Chemicals"},
            "SharesStats": {"SharesOutstanding": 638_000_000},
            "SplitsDividends": {"LastSplitDate": "2026-06-08", "LastSplitFactor": "11:10"},
        },
        None,
    )
    upsert_screener_snapshots(
        db_path,
        [{"symbol": "AI.PA", "name": "Air Liquide", "currency": "EUR", "country": "France", "beta": 0.62, "price": 192.96, "market_cap": 192.96 * 638e6, "has_fundamentals": 1, "bars_count": 8}],
    )

    # Injecte un cache annuel volontairement périmé (computed_at dans le passé avec fausse valeur 999.0)
    upsert_annual_computed_rows(
        db_path,
        "AI.PA",
        [{
            "symbol": "AI.PA",
            "fiscal_year": "2025",
            "period_date": "2025-12-31",
            "currency": "EUR",
            "ref_price_date": "2025-04-01",
            "ref_price": 150.0,
            "ratios": {},
            "scores": {},
            "intrinsic": {"iv_dcf_fcf": 999.0},
            "schema_version": ANNUAL_COMPUTED_SCHEMA_VERSION,
            "computed_at": "2020-01-01T00:00:00+00:00",
        }],
    )

    res = client.get("/api/finance/annual-history?symbol=AI.PA")
    assert res.status_code == 200, res.text
    payload = res.json()
    rows = payload["rows"]
    # 6 exercices annuels recalculés + 1 point final TTM (2026-06-30)
    assert len(rows) == 7
    assert rows[-2]["fiscal_year"] == "2025"
    assert rows[-2]["intrinsic"]["iv_dcf_fcf"] != 999.0
    assert rows[-1]["fiscal_year"] == "TTM"
    assert rows[-1]["period_date"] == "2026-06-30"
    assert rows[-1]["intrinsic"]["iv_dcf_fcf"] < rows[-2]["intrinsic"]["iv_dcf_fcf"]
    assert rows[-1]["intrinsic"]["iv_summary_unclestock"] is not None
    assert rows[-1]["intrinsic"]["iv_summary_corrected"] is not None
