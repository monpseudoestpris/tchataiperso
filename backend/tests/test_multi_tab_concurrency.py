"""Tests de concurrence multi-onglets (pool SQLAlchemy, session partagée, double écriture Watchlist & SQLite WAL)."""

from __future__ import annotations

import asyncio
from pathlib import Path

import httpx
from sqlalchemy import select

from app.auth import hash_password
from app.config import Settings
from app.finance_warehouse import (
    list_warehouse_watchlist_items_for_sync,
    upsert_screener_snapshots,
    warehouse_db_path,
)
from app.main import _engine_pool_kwargs, create_app
from app.models import Base, User


def _make_settings(tmp_path: Path) -> Settings:
    return Settings(
        _env_file=None,
        app_data_dir=tmp_path / "app_data",
        finance_data_dir=tmp_path / "fin_data",
        database_url=f"sqlite:///{tmp_path / 'app.db'}",
        demo_mode=True,
    )


def test_engine_pool_kwargs_distinguishes_sqlite_and_postgres() -> None:
    sqlite_opts = _engine_pool_kwargs("sqlite:///tmp/test.db")
    assert "connect_args" in sqlite_opts
    assert "pool_size" not in sqlite_opts

    pg_opts = _engine_pool_kwargs("postgresql+psycopg://tchat:secret@clair-db:5432/tchat")
    assert pg_opts == {
        "pool_size": 12,
        "max_overflow": 24,
        "pool_timeout": 30,
    }


def test_multi_tab_concurrent_chat_watchlist_and_screener_access(tmp_path: Path) -> None:
    """Simule 2 onglets partageant le cookie HttpOnly : Tchat/Conversations (DB ORM) + Finance Screener & Watchlists (SQLite WAL)."""
    settings = _make_settings(tmp_path)
    app = create_app(settings)
    origin = settings.origins[0]
    Base.metadata.create_all(app.state.engine)

    with app.state.sessions() as db:
        db.add(User(username="multitab", password_hash=hash_password("correct horse battery"), is_admin=True))
        db.commit()

    fin_db = warehouse_db_path(settings)
    upsert_screener_snapshots(
        fin_db,
        [
            {
                "symbol": f"SYM{i}.PA",
                "eod_ticker": f"SYM{i}.PA",
                "yahoo_symbol": f"SYM{i}.PA",
                "asset_type": "stock",
                "name": f"Valeur Concurrente {i}",
                "exchange": "PA",
                "country": "France",
                "market_zone": "europe",
                "currency": "EUR",
                "sector": "Industrials",
                "price": 50.0 + i,
                "market_cap": 200_000_000 + i * 10_000_000,
                "pe_ttm": 12.0,
                "roic_pct": 18.0,
                "has_fundamentals": 1,
                "bars_count": 260,
            }
            for i in range(1, 9)
        ],
    )

    async def _run_scenario() -> None:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport,
            base_url=origin,
            headers={"Origin": origin},
        ) as client:
            login_res = await client.post(
                "/api/auth/login",
                json={"username": "multitab", "password": "correct horse battery"},
            )
            assert login_res.status_code == 200
            session_cookie = client.cookies.get(settings.session_cookie_name)
            assert session_cookie

            async def _tab_chat_worker(idx: int) -> int:
                res = await client.post("/api/conversations", json={"title": f"Onglet Tchat {idx}"})
                assert res.status_code in (200, 201)
                conv_id = res.json()["id"]
                get_res = await client.get(f"/api/conversations/{conv_id}")
                assert get_res.status_code == 200
                return 1

            async def _tab_finance_screener_worker(idx: int) -> int:
                res = await client.post(
                    "/api/finance/screener/query",
                    json={"countries": ["France"], "limit": 20},
                )
                assert res.status_code == 200
                payload = res.json()
                assert payload["total"] >= 8
                wl_res = await client.get("/api/finance/watchlist?seed_defaults=true&include_quotes=false")
                assert wl_res.status_code == 200
                assert len(wl_res.json()["items"]) > 0
                create_wl = await client.post("/api/finance/watchlists", json={"name": f"Liste Onglet {idx}"})
                assert create_wl.status_code == 201
                return 1

            results = await asyncio.gather(
                *(
                    _tab_chat_worker(idx) if idx % 2 == 0 else _tab_finance_screener_worker(idx)
                    for idx in range(6)
                )
            )
            assert sum(results) == 6

            convs = (await client.get("/api/conversations")).json()
            assert len(convs) >= 3

            wls = (await client.get("/api/finance/watchlists")).json()
            assert len(wls["lists"]) >= 4

    asyncio.run(_run_scenario())

    with app.state.sessions() as db:
        user_obj = db.scalar(select(User).where(User.username == "multitab"))
        assert user_obj is not None
    mirrored = list_warehouse_watchlist_items_for_sync(fin_db)
    assert len(mirrored) > 0


def test_https_port_3443_origins_and_session_endpoint_work_across_tabs(tmp_path: Path, monkeypatch) -> None:
    """Vérifie que /api/auth/session et les mutations POST Finance fonctionnent sur les origines HTTPS :3443 (localhost, 127.0.0.1, LAN)."""
    monkeypatch.setenv("HTTPS_PORT", "3443")
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path / "app_https",
        finance_data_dir=tmp_path / "fin_https",
        database_url=f"sqlite:///{tmp_path / 'https.db'}",
        cors_origins="http://localhost:3001,http://127.0.0.1:3001,http://192.168.1.42:3001",
        demo_mode=True,
    )
    assert "https://localhost:3443" in settings.origins
    assert "https://127.0.0.1:3443" in settings.origins
    assert "https://192.168.1.42:3443" in settings.origins

    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add(User(username="lanuser", password_hash=hash_password("correct horse battery"), is_admin=True))
        db.commit()

    async def _check_https_origin(https_origin: str) -> None:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport,
            base_url=https_origin,
            headers={"Origin": https_origin},
        ) as client:
            login_res = await client.post(
                "/api/auth/login",
                json={"username": "lanuser", "password": "correct horse battery"},
            )
            assert login_res.status_code == 200
            # Contrat exact appelé par StudioStandaloneShell (/api/auth/session)
            sess_res = await client.get("/api/auth/session")
            assert sess_res.status_code == 200
            assert sess_res.json()["username"] == "lanuser"
            # Mutation POST sous origine HTTPS :3443 acceptée par le middleware CSRF
            scr_res = await client.post("/api/finance/screener/query", json={"limit": 5})
            assert scr_res.status_code == 200

    for origin in ("https://localhost:3443", "https://127.0.0.1:3443", "https://192.168.1.42:3443"):
        asyncio.run(_check_https_origin(origin))

