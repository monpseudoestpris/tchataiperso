"""Tests unitaires et API pour la synchro ticker non bloquante (Stale-While-Revalidate)."""

from __future__ import annotations

import asyncio
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.config import Settings
from app.finance import get_financial_dashboard_data
from app.finance_dossier import get_financial_dossier
from app.finance_provider import get_unified_financial_statements
from app.finance_ticker_sync import (
    get_ticker_sync_status,
    lookup_catalog_entry_any_exchange,
    reset_ticker_sync_state,
    schedule_ticker_sync,
    stop_active_ticker_syncs,
)
from app.finance_warehouse import (
    init_warehouse,
    replace_exchange_symbols,
    save_snapshot,
    upsert_eod_bars,
    upsert_fundamental_facts,
    upsert_instrument,
)
from app.main import create_app


def _make_settings(tmp_path: Path, *, demo_mode: bool = False) -> Settings:
    return Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path / 'app.db'}",
        upload_dir=tmp_path / "uploads",
        finance_data_dir=tmp_path / "finance",
        brain_data_dir=tmp_path / "brain",
        demo_mode=demo_mode,
        eod_historical_data_key=SecretStr("test-eod-key"),
        bootstrap_admin_username="admin",
        bootstrap_admin_password=SecretStr("AdminTestPass123!"),
    )


def _seed_stale_instrument(db_path: Path, symbol: str = "MC.PA") -> None:
    init_warehouse(db_path)
    upsert_instrument(
        db_path,
        {
            "symbol": symbol,
            "eod_ticker": symbol,
            "yahoo_symbol": symbol,
            "short_name": "LVMH",
            "long_name": "LVMH Moet Hennessy Louis Vuitton",
            "exchange": "PA",
            "currency": "EUR",
            "country": "France",
            "isin": "FR0000121014",
        },
    )
    old_day = (date.today() - timedelta(days=5)).isoformat()
    older_day = (date.today() - timedelta(days=6)).isoformat()
    upsert_eod_bars(
        db_path,
        symbol,
        [
            {"date": older_day, "open": 600.0, "high": 610.0, "low": 595.0, "close": 605.0, "adjusted_close": 605.0, "volume": 100000},
            {"date": old_day, "open": 606.0, "high": 615.0, "low": 602.0, "close": 612.0, "adjusted_close": 612.0, "volume": 120000},
        ],
        "eodhd",
        requested_limit=30,
    )
    # Vieillir artificiellement eod_synced_date et snapshot fundamentals pour simuler un cache périmé
    import sqlite3

    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "UPDATE finance_instruments SET eod_synced_date = ? WHERE symbol = ?",
            (old_day, symbol),
        )
        conn.commit()
    upsert_fundamental_facts(
        db_path,
        symbol,
        "annual",
        {"TotalRevenue": {"2024-12-31": 84_000_000_000.0}, "TotalAssets": {"2024-12-31": 140_000_000_000.0}},
        {"TotalRevenue": "income", "TotalAssets": "balance"},
        "eodhd",
        "EUR",
    )
    save_snapshot(
        db_path,
        symbol,
        "eodhd",
        "fundamentals",
        {"General": {"Code": "MC", "Exchange": "PA", "Name": "LVMH", "CurrencyCode": "EUR"}},
        {"currency": "EUR", "reporting_currency": "EUR"},
        currency="EUR",
    )
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "UPDATE finance_raw_snapshots SET fetched_at = 1.0 WHERE symbol = ?",
            (symbol,),
        )
        conn.commit()


def test_single_flight_deduplication_and_status_lifecycle(tmp_path: Path) -> None:
    reset_ticker_sync_state()
    settings = _make_settings(tmp_path)

    async def _run() -> None:
        gate = asyncio.Event()
        calls = 0

        async def _fake_exec(_settings: Settings, _sym: str, *, force_refresh: bool = False) -> None:
            nonlocal calls
            calls += 1
            await gate.wait()

        with patch("app.finance_ticker_sync._execute_ticker_sync", side_effect=_fake_exec):
            st1 = schedule_ticker_sync(settings, "MC.PA", stale_parts=["bars"])
            st2 = schedule_ticker_sync(settings, "mc.pa", stale_parts=["fundamentals"])
            assert st1["syncing"] is True
            assert st2["syncing"] is True
            assert sorted(st2["stale_parts"]) == ["bars", "fundamentals"]

            live = get_ticker_sync_status("MC.PA")
            assert live["status"] == "syncing"
            assert live["syncing"] is True

            gate.set()
            await asyncio.sleep(0.05)

            done = get_ticker_sync_status("MC.PA")
            assert done["status"] == "done"
            assert done["syncing"] is False
            assert done["generation"] == 1
            assert calls == 1

    asyncio.run(_run())
    reset_ticker_sync_state()


def test_details_background_sync_serves_stale_cache_immediately_without_network(tmp_path: Path) -> None:
    reset_ticker_sync_state()
    settings = _make_settings(tmp_path)
    db_path = settings.finance_data_dir / "finance_warehouse.db"
    _seed_stale_instrument(db_path, "MC.PA")

    async def _run() -> None:
        bg_called = AsyncMock()
        with (
            patch("app.finance.fetch_eodhd_realtime", new=AsyncMock(side_effect=AssertionError("Pas d'appel réseau bloquant"))),
            patch("app.finance.fetch_eodhd_historical_eod", new=AsyncMock(side_effect=AssertionError("Pas d'appel réseau bloquant"))),
            patch("app.finance.fetch_eodhd_fundamentals", new=AsyncMock(side_effect=AssertionError("Pas d'appel réseau bloquant"))),
            patch("app.finance_ticker_sync._execute_ticker_sync", new=bg_called),
        ):
            res = await get_financial_dashboard_data(settings, "MC.PA", chart_range="1y", background_sync=True)
            assert res["symbol"] == "MC.PA"
            assert res["loaded_from_cache"] is True
            assert len(res["eod_bars"]) == 2
            assert res["sync_status"]["syncing"] is True
            assert "bars" in res["sync_status"]["stale_parts"]
            assert "fundamentals" in res["sync_status"]["stale_parts"]
            await asyncio.sleep(0.05)
            assert bg_called.await_count == 1

    asyncio.run(_run())
    reset_ticker_sync_state()


def test_details_background_sync_opens_catalog_stub_immediately(tmp_path: Path) -> None:
    reset_ticker_sync_state()
    settings = _make_settings(tmp_path)
    db_path = settings.finance_data_dir / "finance_warehouse.db"
    init_warehouse(db_path)
    replace_exchange_symbols(
        db_path,
        "PA",
        [
            {
                "symbol": "RMS",
                "eod_ticker": "RMS.PA",
                "name": "Hermes International",
                "country": "France",
                "currency": "EUR",
                "type": "Common Stock",
                "isin": "FR0000052292",
            }
        ],
    )
    assert lookup_catalog_entry_any_exchange(db_path, "RMS.PA") is not None

    async def _run() -> None:
        bg_called = AsyncMock()
        with (
            patch("app.finance.fetch_eodhd_realtime", new=AsyncMock(side_effect=AssertionError("Pas d'appel réseau bloquant"))),
            patch("app.finance_ticker_sync._execute_ticker_sync", new=bg_called),
        ):
            res = await get_financial_dashboard_data(settings, "RMS.PA", chart_range="1y", background_sync=True)
            assert res["symbol"] == "RMS.PA"
            assert res["eod_bars"] == []
            assert res["sync_status"]["syncing"] is True
            assert res["sync_status"]["is_initial_sync"] is True
            await asyncio.sleep(0.05)
            assert bg_called.await_count == 1

    asyncio.run(_run())
    reset_ticker_sync_state()


def test_statements_and_dossier_background_sync_serve_stale_cache_without_network(tmp_path: Path) -> None:
    reset_ticker_sync_state()
    settings = _make_settings(tmp_path)
    db_path = settings.finance_data_dir / "finance_warehouse.db"
    _seed_stale_instrument(db_path, "MC.PA")

    async def _run() -> None:
        gate = asyncio.Event()
        calls = 0

        async def _fake_exec(_settings: Settings, _sym: str, *, force_refresh: bool = False) -> None:
            nonlocal calls
            calls += 1
            await gate.wait()

        with (
            patch("app.finance_provider.fetch_eodhd_fundamentals_json", new=AsyncMock(side_effect=AssertionError("Pas d'appel réseau bloquant"))),
            patch("app.finance_dossier._fetch_eodhd_bars_range", new=AsyncMock(side_effect=AssertionError("Pas d'appel réseau bloquant"))),
            patch("app.finance_dossier._fetch_eodhd_dividends", new=AsyncMock(side_effect=AssertionError("Pas d'appel réseau bloquant"))),
            patch("app.finance_dossier.fetch_eodhd_news", new=AsyncMock(side_effect=AssertionError("Pas d'appel réseau bloquant"))),
            patch("app.finance_ticker_sync._execute_ticker_sync", side_effect=_fake_exec),
        ):
            stmt = await get_unified_financial_statements(settings, "MC.PA", refresh=False, background_sync=True)
            assert stmt["canonical_symbol"] == "MC.PA"
            assert stmt["sync_status"]["syncing"] is True

            dossier = await get_financial_dossier(settings, "MC.PA", refresh=False, background_sync=True)
            assert dossier["symbol"] == "MC.PA"
            assert dossier["sync_status"]["syncing"] is True

            gate.set()
            await asyncio.sleep(0.05)
            assert calls == 1

    asyncio.run(_run())
    reset_ticker_sync_state()


def test_stop_active_ticker_syncs_cancels_cleanly(tmp_path: Path) -> None:
    reset_ticker_sync_state()
    settings = _make_settings(tmp_path)

    async def _run() -> None:
        never = asyncio.Event()

        async def _hang(_settings: Settings, _sym: str, *, force_refresh: bool = False) -> None:
            await never.wait()

        with patch("app.finance_ticker_sync._execute_ticker_sync", side_effect=_hang):
            schedule_ticker_sync(settings, "AI.PA", stale_parts=["bars"])
            await asyncio.sleep(0.01)
            stopped = await stop_active_ticker_syncs(timeout_seconds=2.0)
            assert stopped is True
            assert get_ticker_sync_status("AI.PA")["syncing"] is False

    asyncio.run(_run())
    reset_ticker_sync_state()


def test_ticker_sync_status_endpoint_auth_and_validation(tmp_path: Path) -> None:
    from app.auth import hash_password
    from app.models import Base, User

    reset_ticker_sync_state()
    settings = _make_settings(tmp_path, demo_mode=True)
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add(User(username="admin", password_hash=hash_password("AdminTestPass123!"), is_admin=True))
        db.commit()

    with TestClient(app) as client:
        # Non authentifié -> 401
        r_unauth = client.get("/api/finance/ticker-sync/status", params={"symbol": "AI.PA"})
        assert r_unauth.status_code == 401

        # Authentification admin
        r_login = client.post(
            "/api/auth/login",
            json={"username": "admin", "password": "AdminTestPass123!"},
            headers={"Origin": settings.origins[0]},
        )
        assert r_login.status_code == 200

        # Symbole valide -> idle avec champs de stade
        r_ok = client.get("/api/finance/ticker-sync/status", params={"symbol": "AI.PA"})
        assert r_ok.status_code == 200
        body = r_ok.json()
        assert body["canonical_symbol"] == "AI.PA"
        assert body["status"] == "idle"
        assert body["syncing"] is False
        assert "stage" in body and "stage_label" in body and "progress_pct" in body

        # Statut global expose la couverture (% de tickers à jour) et les synchros unitaires actives
        r_global = client.get("/api/finance/sync-preferences/status")
        assert r_global.status_code == 200
        gbody = r_global.json()
        assert "coverage" in gbody
        assert set(gbody["coverage"].keys()) >= {
            "tracked_tickers",
            "eod_up_to_date",
            "eod_up_to_date_pct",
            "fundamentals_tracked",
            "fundamentals_up_to_date",
            "fundamentals_up_to_date_pct",
        }
        assert isinstance(gbody.get("active_ticker_syncs"), list)
        assert gbody.get("scheduled_hour") == 4
        assert gbody.get("scheduled_timezone") == "Europe/Paris"
        assert gbody.get("next_auto_sync_at")

        # Symbole invalide -> 400
        r_bad = client.get("/api/finance/ticker-sync/status", params={"symbol": "INVALID SYMBOL !!!"})
        assert r_bad.status_code == 400

    reset_ticker_sync_state()


def test_compute_auto_sync_schedule_runs_at_4am_paris(tmp_path: Path) -> None:
    from datetime import datetime, timezone
    from app.finance_funds import compute_auto_sync_schedule

    settings = _make_settings(tmp_path)
    # 2026-12-13 03:30 Paris = 02:30 UTC -> avant 04h00, ne doit pas partir encore
    before_4am = compute_auto_sync_schedule(
        settings,
        "2026-12-12T03:05:00Z",
        now=datetime(2026, 12, 13, 2, 30, tzinfo=timezone.utc),
    )
    assert before_4am["should_run_now"] is False
    assert before_4am["scheduled_hour"] == 4
    assert "T04:00:00" in before_4am["next_auto_sync_at"]

    # 2026-12-13 04:05 Paris = 03:05 UTC -> passé 04h00 et pas encore exécuté aujourd'hui
    after_4am = compute_auto_sync_schedule(
        settings,
        "2026-12-12T03:05:00Z",
        now=datetime(2026, 12, 13, 3, 5, tzinfo=timezone.utc),
    )
    assert after_4am["should_run_now"] is True

    # 2026-12-13 05:00 Paris = 04:00 UTC -> déjà exécuté à 04h02 Paris -> prochain créneau demain 04h00
    already_done = compute_auto_sync_schedule(
        settings,
        "2026-12-13T03:02:00Z",
        now=datetime(2026, 12, 13, 4, 0, tzinfo=timezone.utc),
    )
    assert already_done["should_run_now"] is False
    assert already_done["next_auto_sync_at"].startswith("2026-12-14T04:00:00")


def test_warehouse_sync_coverage_reads_fundamentals_queue_via_canonical_stats(tmp_path: Path) -> None:
    from app.finance_ticker_sync import get_warehouse_sync_coverage

    settings = _make_settings(tmp_path)
    db_path = settings.finance_data_dir / "finance_warehouse.db"
    init_warehouse(db_path)
    upsert_instrument(
        db_path,
        {
            "symbol": "AI.PA",
            "eod_ticker": "AI.PA",
            "yahoo_symbol": "AI.PA",
            "short_name": "Air Liquide",
            "exchange": "PA",
            "currency": "EUR",
        },
    )
    import sqlite3

    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO finance_fundamentals_queue (symbol, priority, reason, status, next_due_at, reported_pending, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            ("AI.PA", 1, "Watchlist", "ok", "2099-01-01", 0, "2026-12-13T08:00:00Z"),
        )
        conn.execute(
            "INSERT INTO finance_fundamentals_queue (symbol, priority, reason, status, next_due_at, reported_pending, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            ("MC.PA", 1, "Watchlist", "pending", None, 0, "2026-12-13T08:00:00Z"),
        )
        conn.commit()

    cov = get_warehouse_sync_coverage(db_path)
    assert cov["fundamentals_tracked"] == 2
    assert cov["fundamentals_up_to_date"] == 1
    assert cov["fundamentals_up_to_date_pct"] == 50.0


def test_warehouse_sync_coverage_excludes_eufund_from_eod_and_tracks_all_catalog_funds(tmp_path: Path) -> None:
    import sqlite3
    from app.finance_ticker_sync import _latest_market_day_iso, get_warehouse_sync_coverage

    settings = _make_settings(tmp_path)
    db_path = settings.finance_data_dir / "finance_warehouse.db"
    init_warehouse(db_path)
    market_day = _latest_market_day_iso()

    # 2 actions/ETFs : 1 à jour, 1 ancien
    upsert_instrument(
        db_path,
        {
            "symbol": "AI.PA",
            "eod_ticker": "AI.PA",
            "yahoo_symbol": "AI.PA",
            "short_name": "Air Liquide",
            "exchange": "PA",
            "currency": "EUR",
        },
    )
    upsert_instrument(
        db_path,
        {
            "symbol": "AAPL.US",
            "eod_ticker": "AAPL.US",
            "yahoo_symbol": "AAPL",
            "short_name": "Apple",
            "exchange": "US",
            "currency": "USD",
        },
    )
    # 1 fonds .EUFUND chargé (EUR) avec une vieille date
    upsert_instrument(
        db_path,
        {
            "symbol": "FR0010315770.EUFUND",
            "eod_ticker": "FR0010315770.EUFUND",
            "yahoo_symbol": "FR0010315770.EUFUND",
            "short_name": "Comgest Monde",
            "exchange": "EUFUND",
            "currency": "EUR",
        },
    )

    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE finance_instruments SET eod_synced_date = ? WHERE symbol = 'AI.PA'", (market_day,))
        conn.execute("UPDATE finance_instruments SET eod_synced_date = '2026-01-01' WHERE symbol = 'AAPL.US'")
        conn.execute("UPDATE finance_instruments SET eod_synced_date = '2026-12-27' WHERE symbol = 'FR0010315770.EUFUND'")
        # Catalogue EUFUND contenant 4 fonds toutes devises confondues (EUR, GBP, USD, CHF)
        conn.executemany(
            """
            INSERT INTO finance_exchange_symbols (exchange_code, symbol, eod_ticker, name, currency, type, fetched_at)
            VALUES ('EUFUND', ?, ?, ?, ?, 'FUND', '2026-12-27T04:00:00Z')
            """,
            [
                ("FR0010315770", "FR0010315770.EUFUND", "Comgest Monde EUR", "EUR"),
                ("LU0000000001", "LU0000000001.EUFUND", "Fund GBP", "GBP"),
                ("LU0000000002", "LU0000000002.EUFUND", "Fund USD", "USD"),
                ("LU0000000003", "LU0000000003.EUFUND", "Fund CHF", "CHF"),
            ],
        )
        conn.commit()

    cov = get_warehouse_sync_coverage(db_path)
    # Cours EOD exclut .EUFUND : 1/2 = 50%
    assert cov["tracked_tickers"] == 2
    assert cov["eod_up_to_date"] == 1
    assert cov["eod_up_to_date_pct"] == 50.0
    # Fonds : 1 chargé sur 4 au catalogue (toutes devises) = 25%
    assert cov["funds_total"] == 4
    assert cov["funds_loaded"] == 1
    assert cov["funds_loaded_pct"] == 25.0
    assert cov["funds_latest_date"] == "2026-12-27"
