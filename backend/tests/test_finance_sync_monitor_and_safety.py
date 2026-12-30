"""Tests de non-régression : Moniteur/Journal de synchro Finance, rebuild Screener asynchrone & garde-fous SQLite 503."""

from __future__ import annotations

import sqlite3
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.auth import hash_password
from app.config import Settings
from app.finance_sync_log import (
    append_sync_log,
    clear_sync_logs,
    get_sync_log_counts,
    get_sync_logs,
)
from app.finance_warehouse import init_warehouse, upsert_eod_bars, upsert_instrument, warehouse_db_path
from app.main import create_app
from app.models import Base, User


def _make_app_and_settings(tmp_path: Path) -> tuple[object, Settings]:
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
    return create_app(settings), settings


def _login_admin(client: TestClient) -> None:
    r = client.post(
        "/api/auth/login",
        json={"username": "admin", "password": "TestPassword123!"},
        headers={"Origin": "http://127.0.0.1:3001"},
    )
    assert r.status_code == 200


def test_finance_sync_log_ring_buffer_dedupe_filter_and_clear() -> None:
    clear_sync_logs()
    e1 = append_sync_log("Chargement catalogue EUFUND", level="info", phase="eufund_bulk")
    e2 = append_sync_log("Chargement catalogue EUFUND", level="info", phase="eufund_bulk")
    assert e1 is not None and e2 is not None
    assert e1["id"] == e2["id"]  # déduplication consécutive

    e3 = append_sync_log("Quota atteint", level="warning", phase="eufund_bulk")
    e4 = append_sync_log("Erreur réseau", level="error", phase="daily_sync", detail="HTTP 502")
    e5 = append_sync_log("Synchro terminée", level="success", phase="daily_sync")
    assert e3 and e4 and e5

    counts = get_sync_log_counts()
    assert counts["total"] == 4
    assert counts["warnings"] == 1
    assert counts["errors"] == 1
    assert counts["successes"] == 1

    errs = get_sync_logs(level="error")
    assert len(errs) == 1 and errs[0]["detail"] == "HTTP 502"

    after = get_sync_logs(after_id=e3["id"])
    assert [ev["id"] for ev in after] == [e4["id"], e5["id"]]

    removed = clear_sync_logs()
    assert removed == 4
    assert get_sync_log_counts()["total"] == 0


def test_sync_logs_endpoints_and_async_screener_rebuild(tmp_path: Path) -> None:
    clear_sync_logs()
    app, settings = _make_app_and_settings(tmp_path)
    db_path = warehouse_db_path(settings)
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
    upsert_eod_bars(
        db_path,
        "AI.PA",
        [{"date": "2026-12-28", "open": 170.0, "high": 172.0, "low": 169.0, "close": 171.0, "adjusted_close": 171.0, "volume": 1000}],
        source="eodhd",
    )

    with TestClient(app) as client:
        _login_admin(client)

        # 1. Mode synchrone rétro-compatible (background=False par défaut)
        r_sync = client.post(
            "/api/finance/screener/rebuild",
            json={"background": False},
            headers={"Origin": "http://127.0.0.1:3001"},
        )
        assert r_sync.status_code == 200
        assert r_sync.json()["indexed_count"] >= 1

        # 2. Mode asynchrone (background=True utilisé par l'UI)
        r_bg = client.post(
            "/api/finance/screener/rebuild",
            json={"background": True},
            headers={"Origin": "http://127.0.0.1:3001"},
        )
        assert r_bg.status_code == 200
        body = r_bg.json()
        assert "started" in body and "progress" in body

        # 3. GET /sync-preferences/logs expose les événements + counts + progress
        r_logs = client.get("/api/finance/sync-preferences/logs")
        assert r_logs.status_code == 200
        lbody = r_logs.json()
        assert isinstance(lbody["events"], list)
        assert set(lbody["counts"].keys()) >= {"total", "errors", "warnings", "successes"}
        assert "progress" in lbody and "active_ticker_syncs" in lbody

        # 4. POST /sync-preferences/logs/clear vide le journal
        r_clear = client.post(
            "/api/finance/sync-preferences/logs/clear",
            headers={"Origin": "http://127.0.0.1:3001"},
        )
        assert r_clear.status_code == 200
        assert "cleared" in r_clear.json()


def test_sqlite_locked_returns_clean_503_instead_of_500(tmp_path: Path) -> None:
    app, settings = _make_app_and_settings(tmp_path)
    init_warehouse(warehouse_db_path(settings))

    with TestClient(app) as client:
        _login_admin(client)
        with patch(
            "app.finance_eufund_bulk.compute_eufund_bulk_summary",
            side_effect=sqlite3.OperationalError("database is locked"),
        ):
            r = client.get("/api/finance/sync-preferences/eufund-bulk-summary")
            assert r.status_code == 503
            assert "momentanément occupé" in r.json()["detail"]

        with patch(
            "app.finance_sync_missing.compute_missing_data_summary",
            side_effect=sqlite3.OperationalError("database is locked"),
        ):
            r2 = client.get("/api/finance/sync-preferences/missing-summary")
            assert r2.status_code == 503
            assert "momentanément occupé" in r2.json()["detail"]
