"""Tests unitaires pour le Calendrier des Publications de Résultats (EODHD)."""

from __future__ import annotations

import asyncio
import datetime
from pathlib import Path
from unittest.mock import AsyncMock, patch

from app.finance_earnings_calendar import (
    get_earnings_calendar_view,
    get_next_earnings_map,
    load_symbol_earnings_calendar,
    parse_eodhd_calendar_entries,
    sync_earnings_calendar_window,
    upsert_earnings_calendar_rows,
)
from app.finance_warehouse import _connect, init_warehouse


def _seed_sample_db(db_path: Path) -> datetime.date:
    init_warehouse(db_path)
    today = datetime.date.today()
    d_past = (today - datetime.timedelta(days=5)).isoformat()
    d_today = today.isoformat()
    d_next = (today + datetime.timedelta(days=7)).isoformat()
    d_later = (today + datetime.timedelta(days=25)).isoformat()
    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()

    with _connect(db_path) as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO finance_instruments (
                symbol, yahoo_symbol, eod_ticker, short_name, long_name, exchange, sector, currency, updated_at
            ) VALUES
                ('AAPL.US', 'AAPL', 'AAPL.US', 'Apple', 'Apple Inc.', 'US', 'Technology', 'USD', ?),
                ('MC.PA', 'MC.PA', 'MC.PA', 'LVMH', 'LVMH Moet Hennessy', 'PA', 'Consumer Cyclical', 'EUR', ?),
                ('NVDA.US', 'NVDA', 'NVDA.US', 'NVIDIA', 'NVIDIA Corp.', 'US', 'Technology', 'USD', ?)
            """,
            (now_iso, now_iso, now_iso),
        )
        conn.execute(
            """
            INSERT OR REPLACE INTO finance_index_constituents (
                index_code, symbol, eod_ticker, yahoo_symbol, name, sector, exchange, fetched_at
            ) VALUES
                ('CAC40', 'MC.PA', 'MC.PA', 'MC.PA', 'LVMH', 'Consumer Cyclical', 'PA', 1700000000.0),
                ('SP500', 'AAPL.US', 'AAPL.US', 'AAPL', 'Apple Inc.', 'Technology', 'US', 1700000000.0)
            """
        )
        # Portefeuille user-A : AAPL ; Portefeuille user-B : NVDA.US
        conn.execute(
            """
            INSERT OR REPLACE INTO finance_user_portfolios (id, user_id, name, account_type, currency, cash_balance, created_at, updated_at)
            VALUES
                ('port-a', 'user-a', 'CTO Principal', 'cto', 'EUR', 0, ?, ?),
                ('port-b', 'user-b', 'CTO B', 'cto', 'EUR', 0, ?, ?)
            """,
            (now_iso, now_iso, now_iso, now_iso),
        )
        conn.execute(
            """
            INSERT OR REPLACE INTO finance_user_portfolio_holdings (
                id, user_id, portfolio_id, symbol, eod_ticker, yahoo_symbol, name, asset_type, quantity, avg_cost, cost_currency, created_at, updated_at
            ) VALUES
                ('h-a1', 'user-a', 'port-a', 'AAPL', 'AAPL.US', 'AAPL', 'Apple', 'stock', 10, 180.0, 'USD', ?, ?),
                ('h-b1', 'user-b', 'port-b', 'NVDA.US', 'NVDA.US', 'NVDA', 'NVIDIA', 'stock', 5, 110.0, 'USD', ?, ?)
            """,
            (now_iso, now_iso, now_iso, now_iso),
        )
        # Watchlist user-A : MC.PA
        conn.execute(
            """
            INSERT OR REPLACE INTO finance_user_watchlists (id, user_id, name, created_at, updated_at)
            VALUES ('wl-a', 'user-a', 'Suivi Europe', ?, ?)
            """,
            (now_iso, now_iso),
        )
        conn.execute(
            """
            INSERT OR REPLACE INTO finance_user_watchlist_items (
                id, user_id, list_id, symbol, yahoo_symbol, eod_ticker, name, created_at
            ) VALUES ('wli-1', 'user-a', 'wl-a', 'MC.PA', 'MC.PA', 'MC.PA', 'LVMH', ?)
            """,
            (now_iso,),
        )
        conn.commit()

    raw_rows = parse_eodhd_calendar_entries([
        {
            "code": "AAPL.US",
            "report_date": d_next,
            "date": "2026-09-30",
            "before_after_market": "AfterMarket",
            "currency": "USD",
            "estimate": 2.15,
            "actual": None,
        },
        {
            "code": "AAPL.US",
            "report_date": d_past,
            "date": "2026-06-30",
            "before_after_market": "AfterMarket",
            "currency": "USD",
            "estimate": 1.85,
            "actual": 1.98,
            "difference": 0.13,
            "percent": 7.03,
        },
        {
            "code": "MC.PA",
            "report_date": d_today,
            "date": "2026-09-30",
            "before_after_market": "Before Market Open",
            "currency": "EUR",
            "estimate": 14.5,
            "actual": None,
        },
        {
            "code": "NVDA.US",
            "report_date": d_later,
            "date": "2026-10-31",
            "before_after_market": "After Market Close",
            "currency": "USD",
            "estimate": 0.88,
            "actual": None,
        },
    ])
    assert upsert_earnings_calendar_rows(db_path, raw_rows) == 4
    return today


def test_next_earnings_map_resolves_aliases_and_ignores_past(tmp_path: Path):
    db_path = tmp_path / "finance_warehouse.db"
    today = _seed_sample_db(db_path)

    next_map = get_next_earnings_map(db_path, ["AAPL", "MC.PA", "UNKNOWN.PA"], today=today)
    assert "AAPL" in next_map
    assert next_map["AAPL"]["days_until"] == 7
    assert next_map["AAPL"]["timing_code"] == "after_market"
    assert next_map["AAPL"]["eps_estimate"] == 2.15

    assert "MC.PA" in next_map
    assert next_map["MC.PA"]["days_until"] == 0
    assert next_map["MC.PA"]["timing_code"] == "before_market"
    assert "UNKNOWN.PA" not in next_map

    history = load_symbol_earnings_calendar(db_path, ["AAPL"])
    assert len(history) == 2
    assert history[0]["report_date"] > history[1]["report_date"]


def test_earnings_calendar_view_scopes_and_user_isolation(tmp_path: Path):
    db_path = tmp_path / "finance_warehouse.db"
    today = _seed_sample_db(db_path)
    from_iso = today.isoformat()
    to_iso = (today + datetime.timedelta(days=30)).isoformat()

    # user-A portfolio : uniquement AAPL.US (pas NVDA.US de user-B)
    port_view = get_earnings_calendar_view(
        db_path,
        user_id="user-a",
        scope="portfolio",
        from_date=from_iso,
        to_date=to_iso,
    )
    assert port_view["count"] == 1
    assert port_view["items"][0]["symbol"] == "AAPL.US"
    assert port_view["items"][0]["portfolio_names"] == ["CTO Principal"]
    assert port_view["scope_counts"] == {"portfolio": 1, "watchlist": 1, "indices": 2, "all": 3}

    # user-B portfolio : uniquement NVDA.US
    port_b = get_earnings_calendar_view(
        db_path,
        user_id="user-b",
        scope="portfolio",
        from_date=from_iso,
        to_date=to_iso,
    )
    assert port_b["count"] == 1
    assert port_b["items"][0]["symbol"] == "NVDA.US"

    # Watchlist user-A : MC.PA (avec nom de la liste)
    wl_view = get_earnings_calendar_view(
        db_path,
        user_id="user-a",
        scope="watchlist",
        from_date=from_iso,
        to_date=to_iso,
    )
    assert wl_view["count"] == 1
    assert wl_view["items"][0]["symbol"] == "MC.PA"
    assert wl_view["items"][0]["status"] == "today"
    assert wl_view["items"][0]["watchlist_names"] == ["Suivi Europe"]

    # Portée followed (portefeuille ∪ watchlists ∪ grands indices) pour user-A : AAPL.US + MC.PA (pas NVDA.US de user-B)
    followed_view = get_earnings_calendar_view(
        db_path,
        user_id="user-a",
        scope="followed",
        from_date=from_iso,
        to_date=to_iso,
    )
    assert followed_view["count"] == 2
    assert {it["symbol"] for it in followed_view["items"]} == {"AAPL.US", "MC.PA"}

    # Jour même uniquement (from_date = to_date = today) en portée followed : MC.PA uniquement
    today_view = get_earnings_calendar_view(
        db_path,
        user_id="user-a",
        scope="followed",
        from_date=today.isoformat(),
        to_date=today.isoformat(),
    )
    assert today_view["count"] == 1
    assert today_view["items"][0]["symbol"] == "MC.PA"
    assert today_view["items"][0]["watchlist_names"] == ["Suivi Europe"]
    assert today_view["items"][0]["indices"] == ["CAC40"]

    # Isolation utilisateur : user-B ne voit pas les watchlist_names de user-A
    today_b = get_earnings_calendar_view(
        db_path,
        user_id="user-b",
        scope="followed",
        from_date=today.isoformat(),
        to_date=today.isoformat(),
    )
    assert today_b["count"] == 1  # MC.PA est dans CAC40 (grand indice partagé)
    assert today_b["items"][0]["in_watchlist"] is False
    assert today_b["items"][0]["watchlist_names"] == []

    # Indices filtré sur CAC40 : MC.PA uniquement
    idx_view = get_earnings_calendar_view(
        db_path,
        user_id="user-a",
        scope="indices",
        index_code="CAC40",
        from_date=from_iso,
        to_date=to_iso,
    )
    assert idx_view["count"] == 1
    assert idx_view["items"][0]["symbol"] == "MC.PA"

    # Statut reported : uniquement AAPL passé (actual renseigné)
    rep_view = get_earnings_calendar_view(
        db_path,
        user_id="user-a",
        scope="all",
        status="reported",
    )
    assert rep_view["count"] == 1
    assert rep_view["items"][0]["eps_actual"] == 1.98
    assert rep_view["items"][0]["surprise_pct"] == 7.03


def test_sync_earnings_calendar_window_persists_with_mocked_eodhd(tmp_path: Path):
    db_path = tmp_path / "finance_warehouse.db"
    sample = [
        {
            "code": "TTE.PA",
            "report_date": (datetime.date.today() + datetime.timedelta(days=10)).isoformat(),
            "date": "2026-09-30",
            "before_after_market": "BeforeMarket",
            "currency": "EUR",
            "estimate": 1.92,
            "actual": None,
        }
    ]
    with patch(
        "app.finance_earnings_calendar.fetch_eodhd_earnings_calendar_range",
        new=AsyncMock(return_value=sample),
    ):
        res = asyncio.run(sync_earnings_calendar_window(db_path, "fake-token"))

    assert res["ok"] is True
    assert res["rows_upserted"] == 1
    assert res["credits_used"] == 1
    next_map = get_next_earnings_map(db_path, ["TTE.PA"])
    assert next_map["TTE.PA"]["eps_estimate"] == 1.92


def test_earnings_calendar_rest_endpoints_and_watchlist_enrichment(tmp_path: Path):
    from app.config import Settings
    from app.finance_warehouse import warehouse_db_path
    from tests.test_api import authenticated_client

    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        finance_data_dir=tmp_path / "finance",
        demo_mode=True,
    )
    with authenticated_client(settings) as client:
        db_path = warehouse_db_path(settings)
        today = datetime.date.today()
        d_next = (today + datetime.timedelta(days=5)).isoformat()
        upsert_earnings_calendar_rows(
            db_path,
            [
                {
                    "symbol": "AIR.PA",
                    "report_date": d_next,
                    "fiscal_date": "2026-09-30",
                    "timing": "BeforeMarket",
                    "currency": "EUR",
                    "eps_estimate": 1.65,
                    "eps_actual": None,
                }
            ],
        )

        # GET /api/finance/earnings-calendar (scope=all)
        resp = client.get(
            "/api/finance/earnings-calendar",
            params={"scope": "all", "from_date": today.isoformat(), "to_date": (today + datetime.timedelta(days=15)).isoformat()},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["count"] == 1
        assert body["items"][0]["symbol"] == "AIR.PA"
        assert body["items"][0]["days_until"] == 5

        # POST /api/finance/earnings-calendar/sync en mode demo -> réponse propre sans appel réseau (jusqu'à ±365j)
        sync_resp = client.post("/api/finance/earnings-calendar/sync", json={"days_back": 365, "days_ahead": 365})
        assert sync_resp.status_code == 200
        sync_body = sync_resp.json()
        assert sync_body["credits_used"] == 0
        assert sync_body["from_date"] == (today - datetime.timedelta(days=365)).isoformat()
        assert sync_body["to_date"] == (today + datetime.timedelta(days=365)).isoformat()


def test_earnings_calendar_plus_minus_one_year_window_and_sync_bounds(tmp_path: Path):
    db_path = tmp_path / "finance_warehouse.db"
    today = _seed_sample_db(db_path)
    d_old = (today - datetime.timedelta(days=300)).isoformat()
    d_far = (today + datetime.timedelta(days=300)).isoformat()
    upsert_earnings_calendar_rows(
        db_path,
        [
            {
                "symbol": "AAPL.US",
                "report_date": d_old,
                "fiscal_date": "2025-12-31",
                "timing": "AfterMarket",
                "currency": "USD",
                "eps_estimate": 1.60,
                "eps_actual": 1.72,
                "surprise_pct": 7.5,
            },
            {
                "symbol": "AAPL.US",
                "report_date": d_far,
                "fiscal_date": "2027-06-30",
                "timing": "AfterMarket",
                "currency": "USD",
                "eps_estimate": 2.40,
                "eps_actual": None,
            },
        ],
    )

    pm_view = get_earnings_calendar_view(
        db_path,
        user_id="user-a",
        scope="portfolio",
        from_date=(today - datetime.timedelta(days=365)).isoformat(),
        to_date=(today + datetime.timedelta(days=365)).isoformat(),
        status="all",
    )
    dates = [it["report_date"] for it in pm_view["items"]]
    assert d_old in dates
    assert d_far in dates
    assert dates == sorted(dates)  # tri chronologique croissant sur fenêtre mixte ±1 an

    # Fenêtre entièrement passée : tri décroissant (le plus récent en premier)
    past_view = get_earnings_calendar_view(
        db_path,
        user_id="user-a",
        scope="portfolio",
        from_date=(today - datetime.timedelta(days=365)).isoformat(),
        to_date=(today - datetime.timedelta(days=1)).isoformat(),
        status="all",
    )
    past_dates = [it["report_date"] for it in past_view["items"]]
    assert len(past_dates) >= 2
    assert past_dates == sorted(past_dates, reverse=True)

    # Sync ±365 jours acceptée sans troncature à 60/180j
    with patch(
        "app.finance_earnings_calendar.fetch_eodhd_earnings_calendar_range",
        new=AsyncMock(return_value=[]),
    ) as mock_fetch:
        res = asyncio.run(
            sync_earnings_calendar_window(db_path, "fake-token", days_back=365, days_ahead=365)
        )
    assert res["ok"] is True
    assert res["from_date"] == (today - datetime.timedelta(days=365)).isoformat()
    assert res["to_date"] == (today + datetime.timedelta(days=365)).isoformat()
    mock_fetch.assert_awaited_once()


