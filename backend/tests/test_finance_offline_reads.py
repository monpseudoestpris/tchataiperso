"""Tests de résilience hors-ligne et anti-écrasement SQLite sur les lectures Finance (T2a)."""

from __future__ import annotations

import asyncio
import sqlite3
import time

from pydantic import SecretStr
import pytest

from app import finance, finance_dividends, finance_dossier, finance_news, finance_provider, finance_watchlist
from app.config import Settings
from app.finance_warehouse import (
    get_snapshot,
    init_warehouse,
    save_snapshot,
    upsert_eod_bars,
    upsert_fundamental_facts,
    upsert_instrument,
    warehouse_db_path,
)
from app.offline_mode import set_offline_mode


def _age_snapshots(db_path, seconds_ago: int = 30 * 86400) -> None:
    old_ts = time.time() - seconds_ago
    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE finance_raw_snapshots SET fetched_at = ?", (old_ts,))
        conn.execute("UPDATE finance_instruments SET eod_synced_date = '2025-01-10', eod_synced_at = ?", (old_ts,))
        conn.commit()


def _seed_sample_stock(settings: Settings) -> None:
    db_path = warehouse_db_path(settings)
    init_warehouse(db_path)
    upsert_instrument(
        db_path,
        {
            "symbol": "AI.PA",
            "eod_ticker": "AI.PA",
            "yahoo_symbol": "AI.PA",
            "isin": "FR0000120073",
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
            "date": f"2026-01-{day:02d}",
            "open": 160.0 + day,
            "high": 162.0 + day,
            "low": 159.0 + day,
            "close": 161.0 + day,
            "adjusted_close": 161.0 + day,
            "volume": 500_000,
        }
        for day in range(2, 22)
    ]
    upsert_eod_bars(db_path, "AI.PA", bars, "eodhd", requested_limit=270)
    upsert_fundamental_facts(
        db_path,
        "AI.PA",
        "annual",
        {
            "TotalRevenue": {"2024-12-31": 27_000_000_000.0, "2025-12-31": 28_500_000_000.0},
            "NetIncome": {"2024-12-31": 3_100_000_000.0, "2025-12-31": 3_400_000_000.0},
            "TotalAssets": {"2024-12-31": 50_000_000_000.0, "2025-12-31": 52_000_000_000.0},
        },
        {"TotalRevenue": "income", "NetIncome": "income", "TotalAssets": "balance"},
        "eodhd",
        "EUR",
    )
    save_snapshot(
        db_path,
        "AI.PA",
        "eodhd",
        "fundamentals",
        {"General": {"Code": "AI", "Exchange": "PA", "Name": "Air Liquide S.A.", "CurrencyCode": "EUR"}},
        {"currency": "EUR", "reporting_currency": "EUR", "highlights": {"pe": 24.5}, "earnings_history": [{"date": "2025-12-31"}]},
        currency="EUR",
    )
    save_snapshot(
        db_path,
        "AI.PA",
        "eodhd",
        "dividends",
        [{"date": "2025-05-19", "value": 3.20, "currency": "EUR"}],
        None,
        currency="EUR",
    )
    save_snapshot(
        db_path,
        "AI.PA",
        "eodhd",
        "news",
        [{"title": "Air Liquide publie des résultats solides", "url": "https://example.com/ai"}],
        {
            "source": "EOD Historical Data",
            "provider": "eodhd",
            "items": [{"title": "Air Liquide publie des résultats solides", "url": "https://example.com/ai"}],
        },
    )
    _age_snapshots(db_path)


def test_offline_reads_use_expired_sqlite_without_any_network(tmp_path, monkeypatch):
    fin_dir = tmp_path / "finance"
    fin_dir.mkdir()
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        finance_data_dir=fin_dir,
        demo_mode=False,
        eod_historical_data_key=SecretStr("fake-eod-key"),
    )
    _seed_sample_stock(settings)
    set_offline_mode(settings, True)

    async def _forbid_network(*args, **kwargs):
        raise AssertionError("Aucun appel réseau externe ne doit être tenté en Mode Hors-Ligne")

    monkeypatch.setattr(finance, "fetch_eodhd_realtime", _forbid_network)
    monkeypatch.setattr(finance, "fetch_eodhd_historical_eod", _forbid_network)
    monkeypatch.setattr(finance_watchlist, "fetch_eodhd_realtime", _forbid_network)
    monkeypatch.setattr(finance_watchlist, "fetch_eodhd_historical_eod", _forbid_network)
    monkeypatch.setattr(finance_watchlist, "search_eodhd_ticker", _forbid_network)
    monkeypatch.setattr(finance_provider, "fetch_eodhd_fundamentals_json", _forbid_network)
    monkeypatch.setattr(finance_dividends, "fetch_eodhd_dividends", _forbid_network)
    monkeypatch.setattr(finance_news, "fetch_eodhd_news", _forbid_network)

    async def _run() -> None:
        # 1. Résolution locale watchlist par nom ("Air Liquide") et par ticker ("AI.PA")
        resolved = await finance_watchlist.resolve_watchlist_instrument(settings, "Air Liquide")
        assert resolved["symbol"] == "AI.PA"
        assert "Air Liquide" in resolved["name"]

        # 2. Cotation watchlist servie depuis des barres anciennes (< 260 barres et pas d'aujourd'hui)
        class _DummyItem:
            id = 1
            list_id = 1
            symbol = "AI.PA"
            yahoo_symbol = "AI.PA"
            eod_ticker = "AI.PA"
            name = "Air Liquide"
            exchange = "PA"
            currency = "EUR"
            note = ""
            position = 0

        quotes = await finance_watchlist.fetch_watchlist_quotes(settings, [_DummyItem()], refresh=True)
        assert len(quotes) == 1
        assert quotes[0]["price"] == pytest.approx(182.0)
        assert quotes[0]["loaded_from_cache"] is True

        # 3. Détails (EOD et repli intraday 1d) servis localement sans erreur 404
        details_1y = await finance.get_financial_dashboard_data(settings, "Air Liquide", chart_range="1y", background_sync=False)
        assert details_1y["symbol"] == "AI.PA"
        assert details_1y["price"] == pytest.approx(182.0)
        assert len(details_1y["eod_bars"]) == 20

        details_1d = await finance.get_financial_dashboard_data(settings, "AI.PA", chart_range="1d", background_sync=False)
        assert details_1d["intraday_unavailable_offline"] is True
        assert len(details_1d["eod_bars"]) > 0

        # 4. États financiers, Dossier, Dividendes et News expirés lus depuis SQLite
        stmts = await finance_provider.get_unified_financial_statements(settings, "AI.PA", refresh=True, background_sync=False)
        assert stmts["cached"] is True
        assert stmts["highlights"] == {"pe": 24.5}

        divs = await finance_dividends.get_stock_dividends(settings, "AI.PA", refresh=True)
        assert len(divs["dividends"]) == 1
        assert divs["dividends"][0]["value"] == pytest.approx(3.20)

        news = await finance_news.get_cached_or_fetch_eodhd_news_feed(settings, "AI.PA", refresh=True)
        assert len(news["items"]) == 1
        assert "Air Liquide" in news["items"][0]["title"]

        dossier = await finance_dossier.get_financial_dossier(settings, "AI.PA", refresh=True, background_sync=False)
        assert dossier["symbol"] == "AI.PA"
        assert len(dossier["news"]["items"]) == 1

    asyncio.run(_run())


def test_online_network_failure_never_wipes_cached_dossier_news(tmp_path, monkeypatch):
    """Même hors Mode Hors-Ligne, une panne réseau ne doit jamais écraser le snapshot `news` par `[]`."""
    fin_dir = tmp_path / "finance_online_fail"
    fin_dir.mkdir()
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        finance_data_dir=fin_dir,
        demo_mode=False,
        eod_historical_data_key=SecretStr("fake-eod-key"),
    )
    _seed_sample_stock(settings)
    db_path = warehouse_db_path(settings)

    async def _empty_eod_news(*args, **kwargs):
        return []

    async def _empty_yahoo_news(*args, **kwargs):
        return []

    monkeypatch.setattr(finance_dossier, "fetch_eodhd_news", _empty_eod_news)
    monkeypatch.setattr(finance_dossier, "fetch_yahoo_symbol_news", _empty_yahoo_news)

    res = asyncio.run(
        finance_dossier._sync_dossier_news(
            settings,
            db_path,
            "AI.PA",
            "AI.PA",
            "fake-eod-key",
            ttl_seconds=3600,
            refresh=False,
            cache_only=False,
        )
    )
    assert len(res["items"]) == 1
    still_stored = get_snapshot(db_path, "AI.PA", "news", max_age_seconds=None, include_raw=False)
    assert still_stored is not None
    assert len(still_stored["normalized"]["items"]) == 1
