"""Tests de l'inventaire et du chargement en une fois des données Finance manquantes."""

from __future__ import annotations

import asyncio
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.config import Settings
from app.finance_fundamentals_scheduler import run_fundamentals_budget
from app.finance_sync_missing import compute_missing_data_summary, run_load_all_missing
from app.finance_warehouse import (
    replace_exchange_symbols,
    save_sync_preferences,
    seed_etfs_from_exchange_catalog,
    seed_screener_from_exchange_catalogs,
    upsert_eod_bars,
    warehouse_db_path,
)
from app.main import create_app
from app.models import Base, User
from app.offline_mode import set_offline_mode


def _settings(tmp_path: Path, *, demo: bool = False) -> Settings:
    return Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path / 'app.db'}",
        app_data_dir=tmp_path / "app_data",
        finance_data_dir=tmp_path / "finance_data",
        demo_mode=demo,
        eod_historical_data_key="test-key",
    )


def _seed_sample_exchange(db_path: Path) -> None:
    replace_exchange_symbols(
        db_path,
        "PA",
        [
            {"symbol": "AI", "eod_ticker": "AI.PA", "name": "Air Liquide", "country": "France", "currency": "EUR", "type": "Common Stock"},
            {"symbol": "MC", "eod_ticker": "MC.PA", "name": "LVMH", "country": "France", "currency": "EUR", "type": "Common Stock"},
            {"symbol": "OR", "eod_ticker": "OR.PA", "name": "L'Oreal", "country": "France", "currency": "EUR", "type": "Common Stock"},
            {"symbol": "CW8", "eod_ticker": "CW8.PA", "name": "Amundi MSCI World", "country": "France", "currency": "EUR", "type": "ETF"},
        ],
    )
    seed_screener_from_exchange_catalogs(db_path, ["PA"])
    seed_etfs_from_exchange_catalog(db_path, ["PA"])


def test_compute_missing_data_summary_counts_locally(tmp_path: Path) -> None:
    settings = _settings(tmp_path)
    db_path = warehouse_db_path(settings)
    _seed_sample_exchange(db_path)
    save_sync_preferences(
        db_path,
        {
            "watchlists": False,
            "major_indices_constituents": False,
            "commodities": False,
            "index_codes": [],
            "exchanges": ["EUFUND"],
            "stock_price_exchanges": ["PA"],
            "full_data_exchanges": ["PA"],
            "etf_exchanges": ["PA"],
            "screener_fundamentals": True,
            "fundamentals_watchlists": False,
            "fundamentals_indices": False,
        },
    )

    summary = compute_missing_data_summary(settings)

    assert summary["missing_catalogs"] == ["EUFUND"]
    assert summary["missing_stock_bars"] == 3
    assert summary["missing_stock_bars_by_exchange"] == {"PA": 3}
    assert summary["missing_etf_bars"] == 1
    assert summary["missing_etf_bars_by_exchange"] == {"PA": 1}
    assert summary["missing_fundamentals"] == 3
    assert summary["total_missing_items"] == 1 + 3 + 1 + 3
    assert summary["estimated_calls"] == 1 + 4 + 3 * 11


def test_run_load_all_missing_loops_without_infinite_loop_on_failures(tmp_path: Path) -> None:
    settings = _settings(tmp_path)
    db_path = warehouse_db_path(settings)
    _seed_sample_exchange(db_path)
    save_sync_preferences(
        db_path,
        {
            "watchlists": False,
            "major_indices_constituents": False,
            "commodities": False,
            "index_codes": [],
            "exchanges": [],
            "stock_price_exchanges": ["PA"],
            "full_data_exchanges": [],
            "etf_exchanges": ["PA"],
            "screener_fundamentals": False,
        },
    )

    calls_seen: list[list[str]] = []

    async def _fake_hydrate(
        _settings: Settings,
        exchange_code: str,
        asset_type: str,
        *,
        max_batch: int = 150,
        exclude_symbols: set[str] | None = None,
        on_progress=None,
    ) -> dict[str, object]:
        from app.finance_sync_sources import get_missing_bar_symbols_for_exchange

        syms = get_missing_bar_symbols_for_exchange(
            db_path, exchange_code, asset_type, limit=2, exclude_symbols=exclude_symbols
        )
        calls_seen.append(syms)
        if not syms:
            return {"targeted": 0, "loaded": 0, "errors": 0, "calls": 0, "attempted_symbols": [], "stopped_reason": None}
        # Simule 1 titre réussi (AI.PA) et les autres en échec (restent sans cours en base)
        loaded = 0
        for s in syms:
            if s == "AI.PA":
                upsert_eod_bars(
                    db_path,
                    "AI.PA",
                    [{"date": "2026-12-22", "open": 170.0, "high": 172.0, "low": 169.0, "close": 171.0, "adjusted_close": 171.0, "volume": 1000}],
                    "eodhd",
                )
                loaded += 1
        return {
            "targeted": len(syms),
            "loaded": loaded,
            "errors": len(syms) - loaded,
            "calls": len(syms),
            "attempted_symbols": syms,
            "stopped_reason": None,
        }

    with (
        patch("app.finance_sync_missing.hydrate_exchange_missing_bars_with_safety", side_effect=_fake_hydrate),
        patch("app.finance_screener.rebuild_screener_snapshots_from_warehouse", return_value=1),
    ):
        res = asyncio.run(
            run_load_all_missing(
                settings,
                include_catalogs=False,
                include_bars=True,
                include_fundamentals=False,
            )
        )

    assert res["stock_bars_loaded"] == 1
    assert res["errors"] == 3
    assert res["stopped_reason"] is None
    # Chaque symbole n'a été tenté qu'une seule fois malgré les échecs persistants
    flat = [s for batch in calls_seen for s in batch]
    assert len(flat) == len(set(flat))
    assert set(flat) == {"AI.PA", "MC.PA", "OR.PA", "CW8.PA"}


def test_run_fundamentals_budget_ignore_daily_budget_still_respects_safety_floor(tmp_path: Path) -> None:
    settings = _settings(tmp_path)
    db_path = warehouse_db_path(settings)
    _seed_sample_exchange(db_path)
    save_sync_preferences(
        db_path,
        {
            "full_data_exchanges": ["PA"],
            "fundamentals_watchlists": False,
            "fundamentals_indices": False,
            "fundamentals_budget_pct": 1,  # Budget très faible (1 % de 1000 = 10 calls < 11 calls/titre)
            "fundamentals_quota_safety_pct": 15,
        },
    )

    loaded_syms: list[str] = []

    async def _fake_light(_settings: Settings, sym: str) -> dict[str, object]:
        loaded_syms.append(sym)
        return {"ok": True, "calls": 11}

    # 1) Avec quota au-dessus de safety_floor (500 >= 150) : ignore_daily_budget charge les 3 titres malgré budget=10 calls
    with (
        patch(
            "app.finance_fundamentals_scheduler.fetch_eodhd_account_usage",
            new=AsyncMock(return_value={"daily_limit": 1000, "remaining_today": 500}),
        ),
        patch("app.finance_fundamentals_scheduler.apply_earnings_calendar", new=AsyncMock(return_value=0)),
        patch("app.finance_fundamentals_scheduler.load_fundamentals_light", side_effect=_fake_light),
    ):
        res_ok = asyncio.run(run_fundamentals_budget(settings, ignore_daily_budget=True))

    assert res_ok["loaded"] == 3
    assert res_ok["stopped_reason"] is None
    assert set(loaded_syms) == {"AI.PA", "MC.PA", "OR.PA"}

    # 2) Avec quota sous la marge de sécurité (100 < 150) : même avec ignore_daily_budget=True, arrêt immédiat
    loaded_syms.clear()
    with (
        patch(
            "app.finance_fundamentals_scheduler.fetch_eodhd_account_usage",
            new=AsyncMock(return_value={"daily_limit": 1000, "remaining_today": 100}),
        ),
        patch("app.finance_fundamentals_scheduler.apply_earnings_calendar", new=AsyncMock(return_value=0)),
        patch("app.finance_fundamentals_scheduler.load_fundamentals_light", side_effect=_fake_light),
    ):
        res_guard = asyncio.run(run_fundamentals_budget(settings, ignore_daily_budget=True))

    assert res_guard["loaded"] == 0
    assert res_guard["stopped_reason"] == "Quota du compte sous la marge de sécurité"
    assert loaded_syms == []


def test_sync_missing_endpoints_auth_offline_and_validation(tmp_path: Path) -> None:
    settings = _settings(tmp_path, demo=True)
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add(User(username="admin", password_hash=hash_password("AdminPassword123!"), is_admin=True, active=True))
        db.add(User(username="member", password_hash=hash_password("MemberPassword123!"), is_admin=False, active=True))
        db.commit()

    headers = {"Origin": settings.origins[0]}
    with TestClient(app) as client:
        # Connexion admin
        login = client.post("/api/auth/login", json={"username": "admin", "password": "AdminPassword123!"}, headers=headers)
        assert login.status_code == 200

        # GET missing-summary : 200 en ligne
        r_sum = client.get("/api/finance/sync-preferences/missing-summary")
        assert r_sum.status_code == 200
        assert "total_missing_items" in r_sum.json()

        # POST load-missing avec tout à false -> 400
        r_bad = client.post(
            "/api/finance/sync-preferences/load-missing",
            json={"include_catalogs": False, "include_bars": False, "include_fundamentals": False},
            headers=headers,
        )
        assert r_bad.status_code == 400

        # POST stop -> 200
        r_stop = client.post("/api/finance/sync-preferences/stop", headers=headers)
        assert r_stop.status_code == 200
        assert r_stop.json()["stopped"] is False

        # Mode Hors-Ligne : GET missing-summary reste 200, POST load-missing retourne 503 OFFLINE_MODE
        set_offline_mode(settings, True)
        app.state.offline_mode = True
        try:
            r_off_get = client.get("/api/finance/sync-preferences/missing-summary")
            assert r_off_get.status_code == 200

            r_off_post = client.post(
                "/api/finance/sync-preferences/load-missing",
                json={"include_catalogs": True, "include_bars": True, "include_fundamentals": True},
                headers=headers,
            )
            assert r_off_post.status_code == 503
        finally:
            set_offline_mode(settings, False)
            app.state.offline_mode = False

        # Utilisateur non-admin : 200 sur GET, 403 sur POST load-missing & stop
        client.post("/api/auth/logout", headers=headers)
        login_u = client.post("/api/auth/login", json={"username": "member", "password": "MemberPassword123!"}, headers=headers)
        assert login_u.status_code == 200

        assert client.get("/api/finance/sync-preferences/missing-summary").status_code == 200
        assert (
            client.post(
                "/api/finance/sync-preferences/load-missing",
                json={"include_bars": True},
                headers=headers,
            ).status_code
            == 403
        )
        assert client.post("/api/finance/sync-preferences/stop", headers=headers).status_code == 403


def test_stop_active_sync_task_cancels_auto_task_and_clears_progress() -> None:
    from app import finance_funds

    async def _run() -> None:
        gate = asyncio.Event()

        async def _slow_auto() -> None:
            finance_funds._DAILY_SYNC_RUNNING = True
            finance_funds._update_sync_progress(is_running=True, trigger="auto", phase="full_exchanges", percent=89)
            try:
                await gate.wait()
            finally:
                finance_funds._DAILY_SYNC_RUNNING = False

        task = asyncio.create_task(_slow_auto())
        finance_funds._ACTIVE_SYNC_TASK = task
        await asyncio.sleep(0.02)

        stopped = await finance_funds.stop_active_sync_task(reason="Arrêt test")
        assert stopped is True
        assert task.cancelled()
        status = finance_funds.get_daily_sync_status()
        assert status["is_running"] is False
        assert status["last_message"] == "Arrêt test"

    asyncio.run(_run())
