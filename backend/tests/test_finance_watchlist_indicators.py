"""Tests de l'enrichissement des listes de suivi avec les indicateurs multi-unités."""

from __future__ import annotations

import datetime
from contextlib import contextmanager
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.auth import hash_password
from app.config import Settings
from app.finance_warehouse import (
    upsert_eod_bars,
    upsert_screener_snapshots,
    upsert_screener_technicals,
    warehouse_db_path,
)
from app.finance_watchlist_indicators import (
    enrich_watchlist_items_with_indicators,
    normalize_watchlist_timeframe,
)
from app.main import create_app
from app.models import Base, FinanceWatchlist, FinanceWatchlistItem, User


def _settings_for(tmp_path: Path) -> Settings:
    return Settings(
        _env_file=None,
        app_data_dir=tmp_path / "app_data",
        finance_data_dir=tmp_path / "finance_data",
        demo_mode=True,
    )


@contextmanager
def _auth_client(app, origin: str, username: str):
    with app.state.sessions() as db:
        if not db.scalar(select(User).where(User.is_admin.is_(True))):
            db.add(User(username="__admin__", password_hash=hash_password("admin secret phrase"), is_admin=True))
        if not db.scalar(select(User).where(User.username == username)):
            db.add(User(username=username, password_hash=hash_password("super secret phrase"), is_admin=False))
        db.commit()
    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client:
        res = client.post("/api/auth/login", json={"username": username, "password": "super secret phrase"})
        assert res.status_code == 200
        yield client


def test_normalize_watchlist_timeframe():
    assert normalize_watchlist_timeframe("day") == "day"
    assert normalize_watchlist_timeframe("WEEK") == "week"
    assert normalize_watchlist_timeframe("month") == "month"
    assert normalize_watchlist_timeframe("quarter") == "quarter"
    assert normalize_watchlist_timeframe("invalid") == "day"
    assert normalize_watchlist_timeframe(None) == "day"


def test_enrich_watchlist_reads_snapshot_and_multi_timeframe_technicals(tmp_path: Path):
    settings = _settings_for(tmp_path)
    db_path = warehouse_db_path(settings)

    upsert_screener_snapshots(
        db_path,
        [
            {
                "symbol": "AI.PA",
                "eod_ticker": "AI.PA",
                "yahoo_symbol": "AI.PA",
                "name": "Air Liquide",
                "exchange": "PA",
                "currency": "EUR",
                "sector": "Basic Materials",
                "market_cap": 95_000_000_000.0,
                "price": 175.0,
                "pe_ttm": 28.4,
                "roic_pct": 11.2,
                "ih_score": 8.0,
                "rsi_14": 54.3,
                "has_fundamentals": 1,
                "sparkline_json": "[170.0, 172.0, 175.0]",
            }
        ],
    )
    upsert_screener_technicals(
        db_path,
        [
            {
                "symbol": "AI.PA",
                "timeframe": "day",
                "rsi_14": 55.1,
                "isopressure_p20": 1.25,
                "isopressure_20_50_dir": 1,
                "bars_count": 250,
            },
            {
                "symbol": "AI.PA",
                "timeframe": "week",
                "rsi_14": 61.8,
                "isopressure_p20": 2.40,
                "isopressure_20_50_dir": -1,
                "bars_count": 60,
            },
        ],
    )

    items_day = [
        {
            "id": "wl-1",
            "symbol": "AI.PA",
            "eod_ticker": "AI.PA",
            "yahoo_symbol": "AI.PA",
            "price": 176.5,
            "change_1d_pct": 0.85,
        }
    ]
    enrich_watchlist_items_with_indicators(db_path, items_day, timeframe="day")
    ind_day = items_day[0]["indicators"]
    assert ind_day["price"] == 176.5  # Quote fraîche prioritaire
    assert ind_day["pe_ttm"] == 28.4
    assert ind_day["roic_pct"] == 11.2
    assert ind_day["ih_score"] == 8.0
    assert ind_day["rsi_14"] == 55.1
    assert ind_day["isopressure_p20"] == 1.25
    assert ind_day["isopressure_20_50_dir"] == 1
    assert items_day[0]["sector"] == "Basic Materials"
    assert items_day[0]["has_fundamentals"] is True
    assert items_day[0]["sparkline"] == [170.0, 172.0, 175.0]
    assert items_day[0]["timeframe"] == "day"

    items_week = [
        {
            "id": "wl-1",
            "symbol": "AI.PA",
            "eod_ticker": "AI.PA",
            "yahoo_symbol": "AI.PA",
            "price": None,
        }
    ]
    enrich_watchlist_items_with_indicators(db_path, items_week, timeframe="week")
    assert items_week[0]["indicators"]["rsi_14"] == 61.8
    assert items_week[0]["indicators"]["isopressure_20_50_dir"] == -1
    assert items_week[0]["price"] == 175.0  # Repli snapshot si quote absente
    assert items_week[0]["timeframe"] == "week"


def test_enrich_watchlist_computes_fallback_technicals_from_eod_bars(tmp_path: Path):
    settings = _settings_for(tmp_path)
    db_path = warehouse_db_path(settings)

    start = datetime.date(2025, 1, 2)
    bars = []
    for idx in range(60):
        d = start + datetime.timedelta(days=idx)
        c = 100.0 + idx * 0.6
        bars.append(
            {
                "date": d.isoformat(),
                "open": c - 0.5,
                "high": c + 0.8,
                "low": c - 0.8,
                "close": c,
                "adjusted_close": c,
                "volume": 100_000 + idx * 500,
            }
        )
    upsert_eod_bars(db_path, "NEW.PA", bars, "eodhd", requested_limit=60)

    items = [{"id": "wl-new", "symbol": "NEW.PA", "eod_ticker": "NEW.PA", "yahoo_symbol": "NEW.PA"}]
    enrich_watchlist_items_with_indicators(db_path, items, timeframe="day")
    ind = items[0]["indicators"]
    assert ind.get("rsi_14") is not None
    assert ind.get("sma20") is not None
    assert len(items[0]["sparkline"]) >= 2


def test_watchlist_api_returns_indicators_for_requested_timeframe(tmp_path: Path):
    settings = _settings_for(tmp_path)
    app = create_app(settings)
    origin = settings.origins[0]
    Base.metadata.create_all(app.state.engine)
    db_path = warehouse_db_path(settings)

    upsert_screener_snapshots(
        db_path,
        [
            {
                "symbol": "MC.PA",
                "eod_ticker": "MC.PA",
                "yahoo_symbol": "MC.PA",
                "name": "LVMH",
                "exchange": "PA",
                "currency": "EUR",
                "sector": "Consumer Cyclical",
                "pe_ttm": 22.5,
                "dividend_yield_pct": 2.1,
                "has_fundamentals": 1,
            }
        ],
    )
    upsert_screener_technicals(
        db_path,
        [
            {
                "symbol": "MC.PA",
                "timeframe": "month",
                "rsi_14": 48.2,
                "supertrend_dir": 1,
                "bars_count": 36,
            }
        ],
    )

    with _auth_client(app, origin, "alice") as alice:
        wl_res = alice.post("/api/finance/watchlists", json={"name": "Luxe"})
        assert wl_res.status_code == 201
        list_id = wl_res.json()["id"]

        with app.state.sessions() as db:
            user = db.scalar(select(User).where(User.username == "alice"))
            assert user is not None
            db.add(
                FinanceWatchlistItem(
                    user_id=user.id,
                    list_id=list_id,
                    symbol="MC.PA",
                    yahoo_symbol="MC.PA",
                    eod_ticker="MC.PA",
                    name="LVMH",
                    exchange="PA",
                    currency="EUR",
                    position=0,
                )
            )
            db.commit()

        res = alice.get(f"/api/finance/watchlist?list_id={list_id}&timeframe=month")
        assert res.status_code == 200
        payload = res.json()
        assert len(payload["items"]) == 1
        item = payload["items"][0]
        assert item["timeframe"] == "month"
        assert item["sector"] == "Consumer Cyclical"
        assert item["indicators"]["pe_ttm"] == 22.5
        assert item["indicators"]["dividend_yield_pct"] == 2.1
        assert item["indicators"]["rsi_14"] == 48.2
        assert item["indicators"]["supertrend_dir"] == 1
