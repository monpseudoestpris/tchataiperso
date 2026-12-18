"""Tests API et moteurs Finance en Mode Hors-Ligne (T2b & T2c)."""

from __future__ import annotations

import asyncio
from contextlib import contextmanager
import sqlite3
import time

from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import select

from app import finance_commodities, finance_eodhd_usage, finance_funds, finance_indices, finance_markets_overview
from app.auth import hash_password
from app.config import Settings
from app.finance_warehouse import (
    get_index_constituents,
    init_warehouse,
    replace_exchange_symbols,
    save_index_constituents,
    save_snapshot,
    upsert_eod_bars,
    upsert_instrument,
    warehouse_db_path,
)
from app.main import create_app
from app.models import Base, User
from app.offline_mode import OFFLINE_ERROR_CODE, set_offline_mode
from app.routers import finance_backtest


@contextmanager
def _finance_auth_client(settings: Settings):
    app = create_app(settings)
    origin = settings.origins[0]
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        if not db.scalar(select(User).where(User.username == "fin_offline_admin")):
            db.add(
                User(
                    username="fin_offline_admin",
                    password_hash=hash_password("correct horse battery"),
                    is_admin=True,
                )
            )
            db.commit()
    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client:
        res = client.post(
            "/api/auth/login",
            json={"username": "fin_offline_admin", "password": "correct horse battery"},
        )
        assert res.status_code == 200
        yield client


def _seed_markets_db(settings: Settings) -> None:
    db_path = warehouse_db_path(settings)
    init_warehouse(db_path)
    upsert_instrument(
        db_path,
        {
            "symbol": "AI.PA",
            "eod_ticker": "AI.PA",
            "yahoo_symbol": "AI.PA",
            "short_name": "Air Liquide",
            "long_name": "Air Liquide S.A.",
            "exchange": "PA",
            "currency": "EUR",
            "country": "France",
            "sector": "Basic Materials",
        },
    )
    bars = [
        {
            "date": f"2026-01-{d:02d}",
            "open": 160.0 + d,
            "high": 162.0 + d,
            "low": 159.0 + d,
            "close": 161.0 + d,
            "adjusted_close": 161.0 + d,
            "volume": 300_000,
        }
        for d in range(2, 25)
    ]
    upsert_eod_bars(db_path, "AI.PA", bars, "eodhd", requested_limit=270)
    save_index_constituents(
        db_path,
        "CAC40",
        [{"symbol": "AI.PA", "eod_ticker": "AI.PA", "yahoo_symbol": "AI.PA", "name": "Air Liquide Custom Dynamic", "position": 0}],
    )
    replace_exchange_symbols(
        db_path,
        "EUFUND",
        [
            {
                "symbol": "FR0010149179",
                "eod_ticker": "FR0010149179.EUFUND",
                "name": "Carmignac Emergents",
                "isin": "FR0010149179",
                "country": "France",
                "currency": "EUR",
                "type": "FUND",
            }
        ],
    )
    save_snapshot(
        db_path,
        "INDX_CATALOG",
        "EODHD",
        "eodhd_exchange_list",
        None,
        [{"code": "PX4.INDX", "eod_ticker": "PX4.INDX", "name": "CAC All-Tradable", "country": "France", "currency": "EUR", "type": "INDEX"}],
    )
    old_ts = time.time() - 30 * 86400
    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE finance_index_constituents SET fetched_at = ?", (old_ts,))
        conn.execute("UPDATE finance_exchange_symbols SET fetched_at = ?", (old_ts,))
        conn.execute("UPDATE finance_raw_snapshots SET fetched_at = ?", (old_ts,))
        conn.commit()


def test_offline_markets_catalogs_and_backtest_benchmark_never_touch_network(tmp_path, monkeypatch):
    fin_dir = tmp_path / "finance_mkts"
    fin_dir.mkdir()
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        finance_data_dir=fin_dir,
        demo_mode=False,
        eod_historical_data_key=SecretStr("fake-eod"),
    )
    _seed_markets_db(settings)
    set_offline_mode(settings, True)

    async def _forbid(*args, **kwargs):
        raise AssertionError("Appel réseau interdit en Mode Hors-Ligne")

    monkeypatch.setattr(finance_indices, "_fetch_single_index_quote", _forbid)
    monkeypatch.setattr(finance_indices, "_fetch_eodhd_index_components", _forbid)
    monkeypatch.setattr(finance_commodities, "_fetch_single_commodity_quote", _forbid)
    monkeypatch.setattr(finance_markets_overview, "_hydrate_one_ticker", _forbid)
    monkeypatch.setattr(finance_backtest, "fetch_eodhd_historical_eod", _forbid)
    monkeypatch.setattr(finance_backtest, "fetch_yahoo_chart", _forbid)

    async def _run() -> None:
        idx = await finance_indices.list_principal_indices(settings, include_quotes=True)
        assert len(idx["indices"]) > 0

        comp = await finance_indices.get_index_composition(settings, "CAC40", refresh=True)
        assert comp is not None
        # La composition dynamique expirée est conservée et n'est PAS écrasée par _FALLBACK_CONSTITUENTS
        assert len(comp["constituents"]) == 1
        assert comp["constituents"][0]["name"] == "Air Liquide Custom Dynamic"
        stored, _ = get_index_constituents(warehouse_db_path(settings), "CAC40", max_age_seconds=None)
        assert len(stored) == 1
        assert stored[0]["name"] == "Air Liquide Custom Dynamic"

        indx_cat = await finance_indices.list_eodhd_indx_catalog(settings, query="PX4", refresh=True)
        assert indx_cat["matched"] == 1

        comms = await finance_commodities.list_commodities(settings, include_quotes=True, refresh=True)
        assert len(comms["items"]) == 12

        await finance_markets_overview.hydrate_markets_history_if_needed(settings, force=True)

        meta, src = await finance_funds.sync_exchange_catalog_if_needed(settings, "EUFUND", refresh=True)
        assert meta["total"] == 1
        assert "SQLite" in src

        funds_search = await finance_funds.search_eodhd_funds_live(settings, "Carmignac")
        assert len(funds_search["items"]) == 1

        usage = await finance_eodhd_usage.fetch_eodhd_account_usage(settings, force=True)
        assert usage is None

        bench_sym, bench_lbl = await finance_backtest._resolve_and_ensure_benchmark(settings, "SP500")
        assert bench_sym is None
        assert "univers" in bench_lbl.lower()

    asyncio.run(_run())


def test_finance_api_offline_allows_all_local_features_and_blocks_ai_and_sync(tmp_path):
    fin_dir = tmp_path / "finance_api_off"
    fin_dir.mkdir()
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        finance_data_dir=fin_dir,
        database_url=f"sqlite:///{tmp_path / 'api_off.db'}",
        demo_mode=False,
        eod_historical_data_key=SecretStr("fake-eod"),
        llm_api_key=SecretStr("fake-llm"),
    )
    _seed_markets_db(settings)

    with _finance_auth_client(settings) as client:
        assert client.post("/api/system/offline-mode", json={"offline": True}).status_code == 200

        # 1. Fonctions SANS IA : Screener, Backtest, Portefeuille, Watchlist, Dossier, Archives IA -> 200/201 OK
        assert client.get("/api/finance/screener/meta").status_code == 200
        assert client.post("/api/finance/screener/query", json={}).status_code == 200
        assert client.post("/api/finance/screener/rebuild").status_code == 200
        assert client.get("/api/finance/fundamentals-queue").status_code == 200
        assert client.get("/api/finance/eodhd-usage").status_code == 200
        assert client.get("/api/finance/backtest/metadata").status_code == 200
        assert client.get("/api/finance/portfolios/snapshot").status_code == 200
        assert client.get("/api/finance/portfolios/builder/catalog").status_code == 200
        assert client.post("/api/finance/portfolios/builder/preview-count", json={}).status_code == 200
        assert client.get("/api/finance/details?query=Air%20Liquide").status_code == 200
        assert client.get("/api/finance/dossier?symbol=AI.PA").status_code == 200
        assert client.get("/api/finance/statements?symbol=AI.PA").status_code == 200
        assert client.get("/api/finance/experts?symbol=AI.PA").status_code == 200
        assert client.get("/api/finance/ai-history").status_code == 200
        assert client.get("/api/finance/moat?symbol=AI.PA").status_code == 200
        assert client.get("/api/finance/reports?symbol=AI.PA").status_code == 200
        assert client.get("/api/finance/slides?symbol=AI.PA").status_code == 200

        wl_add = client.post("/api/finance/watchlist", json={"query": "Air Liquide"})
        assert wl_add.status_code == 201
        assert wl_add.json()["symbol"] == "AI.PA"

        # 2. Fonctions AVEC IA & Synchronisation externe (y compris Compléter / boost) -> 503 OFFLINE_MODE
        blocked_posts = [
            ("/api/finance/dossier/analyze", {"symbol": "AI.PA"}),
            ("/api/finance/dossier/expert", {"symbol": "AI.PA", "expert_id": "buffett"}),
            ("/api/finance/news/search", {"symbol": "AI.PA"}),
            ("/api/finance/moat/analyze", {"symbol": "AI.PA"}),
            ("/api/finance/slides/generate-stream", {"symbol": "AI.PA", "slide_count": 1, "style_preset": "sketchnote"}),
            ("/api/finance/portfolios/advisor/ask", {"question": "Que faire ?"}),
            ("/api/finance/portfolios/strategist/chat", {"messages": [{"role": "user", "content": "Aide-moi"}]}),
            ("/api/finance/portfolios/sync-prices", {}),
            ("/api/finance/fundamentals-queue/boost", {"symbols": ["AI.PA"]}),
            ("/api/finance/fundamentals-queue/run", {}),
            ("/api/finance/sync-preferences/run", {}),
            ("/api/finance/catalog/exchanges/sync", {}),
            ("/api/finance/earnings-calendar/sync", {}),
            ("/api/finance/insiders/sync", {}),
            ("/api/finance/thematic/managers/sync-13f", {}),
        ]
        for path, body in blocked_posts:
            res = client.post(path, json=body)
            assert res.status_code == 503, f"{path} devait retourner 503 hors-ligne, reçu {res.status_code}"
            assert res.json().get("code") == OFFLINE_ERROR_CODE
