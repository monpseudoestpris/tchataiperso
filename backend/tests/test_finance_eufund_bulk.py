"""Tests pour le Backfill Bulk Historique .EUFUND (1A–20A + Sharpe/Risque) et le support Fonds Screener."""

from __future__ import annotations

import datetime
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.auth import hash_password
from app.config import Settings
from app.models import Base, User
from app.finance_eufund_bulk import (
    build_eufund_bulk_dates,
    compute_eufund_bulk_summary,
    compute_long_term_perf_and_risk,
)
from app.finance_warehouse import (
    get_screener_coverage,
    init_warehouse,
    resolve_symbol_asset_type,
    upsert_eod_bars_bulk,
    upsert_instrument,
    warehouse_db_path,
)
from app.finance_screener import query_screener, rebuild_screener_snapshots_from_warehouse
from app.main import create_app


def _make_monthly_bars(years: int = 20, annual_growth: float = 0.08) -> list[dict[str, object]]:
    """Construit une série mensuelle régulière sur `years` années avec légère oscillation (volatilité > 0)."""
    end = datetime.date(2026, 12, 1)
    total_months = years * 12
    bars: list[dict[str, object]] = []
    monthly_rate = (1.0 + annual_growth) ** (1.0 / 12.0) - 1.0
    price = 100.0
    for i in range(total_months, -1, -1):
        y, m0 = divmod(end.year * 12 + (end.month - 1) - i, 12)
        d = datetime.date(y, m0 + 1, 28)
        if i < total_months:
            osc = 0.015 if (i % 2 == 0) else -0.008
            price = price * (1.0 + monthly_rate + osc)
        bars.append({"date": d.isoformat(), "close": round(price, 4), "adjusted_close": round(price, 4)})
    return bars


def test_build_eufund_bulk_dates_counts_and_weekdays() -> None:
    ref = datetime.date(2026, 12, 27)
    express = build_eufund_bulk_dates("express_20y", ref_date=ref)
    monthly_5y = build_eufund_bulk_dates("monthly_5y_20y", ref_date=ref)
    monthly_20y = build_eufund_bulk_dates("monthly_20y", ref_date=ref)

    assert len(express) == 9
    assert 60 <= len(monthly_5y) <= 62
    assert 238 <= len(monthly_20y) <= 240
    for d_str in (*express, *monthly_5y[:10]):
        assert datetime.date.fromisoformat(d_str).weekday() < 5


def test_compute_long_term_perf_and_risk_monthly_series() -> None:
    bars = _make_monthly_bars(years=20, annual_growth=0.08)
    res = compute_long_term_perf_and_risk(bars)

    assert res["change_3y_pct"] is not None and res["change_3y_pct"] > 15
    assert res["change_5y_pct"] is not None and res["change_5y_pct"] > 30
    assert res["change_10y_pct"] is not None and res["change_10y_pct"] > 80
    assert res["change_20y_pct"] is not None and res["change_20y_pct"] > 250
    assert res["cagr_5y_pct"] is not None and 5.0 < res["cagr_5y_pct"] < 16.0
    assert res["cagr_10y_pct"] is not None and 5.0 < res["cagr_10y_pct"] < 16.0
    assert res["volatility_5y_pct"] is not None and res["volatility_5y_pct"] > 0.5
    assert res["max_drawdown_5y_pct"] is not None and res["max_drawdown_5y_pct"] <= 0.0
    assert res["sharpe_5y"] is not None and res["sharpe_5y"] > 0.5
    assert res["sortino_5y"] is not None and res["sortino_5y"] > 0.5


def test_resolve_symbol_asset_type_and_screener_fund_query(tmp_path: Path) -> None:
    settings = Settings(
        _env_file=None,
        demo_mode=True,
        database_url=f"sqlite:///{tmp_path / 'app.db'}",
        app_data_dir=str(tmp_path / "app_data"),
        finance_data_dir=str(tmp_path / "finance_data"),
    )
    from app.finance_warehouse import warehouse_db_path

    db_path = warehouse_db_path(settings)
    init_warehouse(db_path)

    sym = "FR0010315770.EUFUND"
    assert resolve_symbol_asset_type(db_path, sym, sym, "") == "fund"

    upsert_instrument(
        db_path,
        {
            "symbol": sym,
            "eod_ticker": sym,
            "yahoo_symbol": sym,
            "short_name": "Comgest Monde C",
            "long_name": "Comgest Monde C EUR",
            "exchange": "EUFUND",
            "currency": "EUR",
            "isin": "FR0010315770",
        },
    )
    # Ajouter une action (TSLA.US) pour prouver que asset_type='fund' l'exclut réellement
    upsert_instrument(
        db_path,
        {
            "symbol": "TSLA.US",
            "eod_ticker": "TSLA.US",
            "yahoo_symbol": "TSLA",
            "short_name": "Tesla Inc",
            "long_name": "Tesla Inc",
            "exchange": "US",
            "currency": "USD",
        },
    )
    bars = _make_monthly_bars(years=20, annual_growth=0.09)
    upsert_eod_bars_bulk(db_path, [(sym, b) for b in bars] + [("TSLA.US", b) for b in bars], "eodhd")

    rebuilt = rebuild_screener_snapshots_from_warehouse(db_path, [sym, "TSLA.US"])
    assert rebuilt["indexed_count"] == 2

    cov = get_screener_coverage(db_path, asset_type="fund")
    assert cov["fund_count"] == 1
    assert cov["stock_count"] == 1

    q_res = query_screener(settings, asset_type="fund", sort_by="sharpe_5y", sort_dir="desc", limit=10)
    assert q_res["total"] == 1
    assert q_res["universe_total"] == 1
    item = q_res["items"][0]
    assert item["symbol"] == sym
    assert item["asset_type"] == "fund"

    q_stock = query_screener(settings, asset_type="stock", limit=10)
    assert q_stock["total"] == 1
    assert q_stock["items"][0]["symbol"] == "TSLA.US"
    assert item["change_5y_pct"] is not None and item["change_5y_pct"] > 35
    assert item["change_10y_pct"] is not None
    assert item["change_20y_pct"] is not None
    assert item["sharpe_5y"] is not None and item["sharpe_5y"] > 0.5


def test_eufund_bulk_endpoints_auth_offline_and_summary(tmp_path: Path) -> None:
    db_url = f"sqlite:///{tmp_path / 'app.db'}"
    settings = Settings(
        _env_file=None,
        demo_mode=True,
        database_url=db_url,
        app_data_dir=str(tmp_path / "app_data"),
        finance_data_dir=str(tmp_path / "finance_data"),
        brain_data_dir=str(tmp_path / "brain_data"),
    )
    engine = create_engine(db_url)
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine)
    with sessions() as db:
        db.add(User(username="admin", password_hash=hash_password("TestPassword123!"), is_admin=True, active=True))
        db.commit()
    engine.dispose()

    app = create_app(settings)
    with TestClient(app) as client:
        # Login admin
        r_login = client.post(
            "/api/auth/login",
            json={"username": "admin", "password": "TestPassword123!"},
            headers={"Origin": "http://127.0.0.1:3001"},
        )
        assert r_login.status_code == 200

        # GET summary fonctionne à 0 crédit et renvoie les 3 modes
        r_sum = client.get("/api/finance/sync-preferences/eufund-bulk-summary")
        assert r_sum.status_code == 200
        payload = r_sum.json()
        mode_ids = [m["id"] for m in payload["modes"]]
        assert mode_ids == ["express_20y", "monthly_5y_20y", "monthly_20y"]
        assert payload["bulk_cost_per_date"] == 100

        # Mode invalide -> 400
        r_bad = client.post(
            "/api/finance/sync-preferences/eufund-bulk-run",
            json={"mode": "invalid_mode"},
            headers={"Origin": "http://127.0.0.1:3001"},
        )
        assert r_bad.status_code == 400

        # Mode hors-ligne -> summary OK (200), run bloqué (503)
        r_off = client.post(
            "/api/system/offline-mode",
            json={"offline": True},
            headers={"Origin": "http://127.0.0.1:3001"},
        )
        assert r_off.status_code == 200
        # Initialiser réellement l'entrepôt SQLite pour couvrir les requêtes SQL sur finance_eod_bars (bar_date)
        db_path = warehouse_db_path(settings)
        init_warehouse(db_path)
        assert client.get("/api/finance/sync-preferences/eufund-bulk-summary").status_code == 200
        r_run_off = client.post(
            "/api/finance/sync-preferences/eufund-bulk-run",
            json={"mode": "express_20y", "currency_filter": "EUR"},
            headers={"Origin": "http://127.0.0.1:3001"},
        )
        assert r_run_off.status_code == 503


def test_fetch_eodhd_account_usage_signature_matches_eufund_bulk_call() -> None:
    """Vérifie que `run_eufund_bulk_backfill` utilise bien le paramètre `force=` de `fetch_eodhd_account_usage`."""
    import inspect
    from app.finance_eodhd_usage import fetch_eodhd_account_usage

    sig = inspect.signature(fetch_eodhd_account_usage)
    assert "force" in sig.parameters
    assert "force_refresh" not in sig.parameters


def test_backfill_long_term_perf_fast_populates_existing_etf_snapshots(tmp_path: Path) -> None:
    """Régression : les ETFs déjà présents dans `finance_screener_snapshots` avec des barres EOD locales
    mais des colonnes 3A/5A/10A/Sharpe à NULL sont enrichis à 0 crédit par `backfill_long_term_perf_fast`."""
    from app.finance_eufund_bulk import backfill_long_term_perf_fast
    from app.finance_warehouse import _connect, init_warehouse, upsert_eod_bars

    db_path = tmp_path / "wh_etf.db"
    init_warehouse(db_path)

    # Créer 11 ans de barres mensuelles pour un ETF CW8.PA (+10%/an composé)
    bars = []
    start = datetime.date(2015, 12, 1)
    for m in range(133):  # ~11 ans
        y = start.year + (start.month - 1 + m) // 12
        mo = ((start.month - 1 + m) % 12) + 1
        px = 100.0 * (1.10 ** (m / 12.0)) * (1.02 if m % 2 == 0 else 0.98)
        bars.append(
            {
                "date": f"{y:04d}-{mo:02d}-15",
                "open": px,
                "high": px,
                "low": px,
                "close": px,
                "adjusted_close": px,
                "volume": 1000,
            }
        )
    upsert_eod_bars(db_path, "CW8.PA", bars, source="eodhd")

    with _connect(db_path) as conn:
        conn.execute(
            """
            INSERT INTO finance_screener_snapshots (
                symbol, eod_ticker, yahoo_symbol, asset_type, name, exchange, currency,
                bars_count, change_1y_pct, computed_at
            ) VALUES (?, ?, ?, 'etf', 'Amundi MSCI World', 'PA', 'EUR', ?, 10.0, '2026-12-27T00:00:00Z')
            """,
            ("CW8.PA", "CW8.PA", "CW8.PA", len(bars)),
        )

    n_updated = backfill_long_term_perf_fast(db_path)
    assert n_updated == 1

    with _connect(db_path) as conn:
        row = conn.execute(
            """
            SELECT change_3y_pct, change_5y_pct, change_10y_pct, cagr_5y_pct, cagr_10y_pct,
                   volatility_5y_pct, max_drawdown_5y_pct, sharpe_5y
            FROM finance_screener_snapshots WHERE symbol = 'CW8.PA'
            """
        ).fetchone()
    assert row is not None
    assert row["change_3y_pct"] is not None and row["change_3y_pct"] > 25.0
    assert row["change_5y_pct"] is not None and row["change_5y_pct"] > 50.0
    assert row["change_10y_pct"] is not None and row["change_10y_pct"] > 140.0
    assert row["cagr_5y_pct"] is not None and 9.0 <= row["cagr_5y_pct"] <= 11.0
    assert row["cagr_10y_pct"] is not None and 9.0 <= row["cagr_10y_pct"] <= 11.0
    assert row["volatility_5y_pct"] is not None
    assert row["sharpe_5y"] is not None

    # Idempotence : un second appel ne retraite pas l'ETF déjà peuplé
    assert backfill_long_term_perf_fast(db_path) == 0


def test_eufund_loaded_dates_distinguishes_eur_only_vs_all_currencies(tmp_path: Path) -> None:
    """En mode ALL (défaut), une date chargée uniquement en EUR ne doit pas être sautée tant que les non-EUR manquent."""
    from app.finance_eufund_bulk import _get_loaded_eufund_dates
    from app.finance_warehouse import _connect, init_warehouse, upsert_eod_bars_bulk, upsert_instrument

    db_path = tmp_path / "wh_eufund_curr.db"
    init_warehouse(db_path)
    dt = "2026-12-18"

    # Catalogue avec 55 fonds EUR et 55 fonds USD
    with _connect(db_path) as conn:
        cat_rows = [
            ("EUFUND", f"EUR{i:04d}", f"EUR{i:04d}.EUFUND", f"Fund EUR {i}", "EUR", "FUND", "2026-12-27T04:00:00Z")
            for i in range(55)
        ] + [
            ("EUFUND", f"USD{i:04d}", f"USD{i:04d}.EUFUND", f"Fund USD {i}", "USD", "FUND", "2026-12-27T04:00:00Z")
            for i in range(55)
        ]
        conn.executemany(
            """
            INSERT INTO finance_exchange_symbols (exchange_code, symbol, eod_ticker, name, currency, type, fetched_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            cat_rows,
        )

    # 1. Seulement les 55 fonds EUR ont une barre à `dt`
    eur_bars = []
    for i in range(55):
        sym = f"EUR{i:04d}.EUFUND"
        upsert_instrument(
            db_path,
            {"symbol": sym, "eod_ticker": sym, "yahoo_symbol": sym, "short_name": f"Fund EUR {i}", "exchange": "EUFUND", "currency": "EUR"},
        )
        eur_bars.append((sym, {"date": dt, "close": 100.0, "adjusted_close": 100.0}))
    upsert_eod_bars_bulk(db_path, eur_bars, "eodhd")

    assert dt in _get_loaded_eufund_dates(db_path, "EUR")
    assert dt not in _get_loaded_eufund_dates(db_path, "ALL")

    # 2. Une fois les 55 fonds USD chargés à `dt`, la date est complète en mode ALL aussi
    usd_bars = []
    for i in range(55):
        sym = f"USD{i:04d}.EUFUND"
        upsert_instrument(
            db_path,
            {"symbol": sym, "eod_ticker": sym, "yahoo_symbol": sym, "short_name": f"Fund USD {i}", "exchange": "EUFUND", "currency": "USD"},
        )
        usd_bars.append((sym, {"date": dt, "close": 120.0, "adjusted_close": 120.0}))
    upsert_eod_bars_bulk(db_path, usd_bars, "eodhd")

    assert dt in _get_loaded_eufund_dates(db_path, "ALL")
