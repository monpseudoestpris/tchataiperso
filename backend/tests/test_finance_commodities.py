"""Tests du référentiel Matières Premières EODHD, résolution d'alias, endpoint `/api/finance/commodities` et synchro."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import AsyncMock, patch

from app.config import Settings
from app.finance_commodities import (
    COMMODITY_DEFINITIONS,
    infer_forex_quote_currency,
    resolve_commodity_alias,
    search_commodities_catalog,
)
from app.finance_eodhd_usage import estimate_daily_sync_cost
from app.finance_indices import search_finance_catalog
from app.finance_sync_sources import validate_sync_source_target
from app.finance_warehouse import get_sync_preferences, save_sync_preferences, warehouse_db_path


def _settings(tmp_path: Path, *, demo: bool = False) -> Settings:
    return Settings(
        app_data_dir=tmp_path / "app_data",
        finance_data_dir=tmp_path / "finance_data",
        demo_mode=demo,
        eod_historical_data_key="test-key",
    )


def test_commodity_alias_resolution_and_catalog_autocomplete(tmp_path: Path) -> None:
    settings = _settings(tmp_path)

    assert len(COMMODITY_DEFINITIONS) == 12
    gold = resolve_commodity_alias("Or")
    assert gold is not None and gold["eod_ticker"] == "XAUUSD.FOREX" and gold["currency"] == "USD"
    gold_eur = resolve_commodity_alias("cours de l'or en euros")
    assert gold_eur is not None and gold_eur["eod_ticker"] == "XAUEUR.FOREX" and gold_eur["currency"] == "EUR"
    silver = resolve_commodity_alias("Argent")
    assert silver is not None and silver["eod_ticker"] == "XAGUSD.FOREX"
    brent = resolve_commodity_alias("Pétrole Brent")
    assert brent is not None and brent["eod_ticker"] == "XBRUSD.FOREX"
    wti = resolve_commodity_alias("WTI")
    assert wti is not None and wti["eod_ticker"] == "USO.US"
    copper = resolve_commodity_alias("Cuivre")
    assert copper is not None and copper["eod_ticker"] == "CPER.US"
    wheat = resolve_commodity_alias("Blé")
    assert wheat is not None and wheat["eod_ticker"] == "WEAT.US"

    # Devise exacte des paires FOREX
    assert infer_forex_quote_currency("XAUUSD") == "USD"
    assert infer_forex_quote_currency("XAUEUR") == "EUR"
    assert infer_forex_quote_currency("USDJPY") == "JPY"

    # Autocomplétion directe dans search_finance_catalog
    hits_or = search_finance_catalog(settings, "or", limit=10)
    assert hits_or[0]["eod_ticker"] == "XAUUSD.FOREX"
    assert any(h["eod_ticker"] == "XAUEUR.FOREX" for h in hits_or)

    hits_brent = search_commodities_catalog("brent")
    assert hits_brent and hits_brent[0]["eod_ticker"] == "XBRUSD.FOREX"


def test_commodities_endpoint_sync_source_and_cost_estimation(tmp_path: Path) -> None:
    from tests.test_api import authenticated_client

    settings = _settings(tmp_path)
    db_path = warehouse_db_path(settings)

    # Validation de la source de synchro et estimation EODHD (0 par défaut, +12 si activée)
    assert validate_sync_source_target("commodities") == ("commodities", None)
    prefs_def = get_sync_preferences(db_path)
    assert prefs_def["commodities"] is False

    save_sync_preferences(
        db_path,
        {
            "screener_fundamentals": False,
            "commodities": True,
        },
    )
    prefs_on = get_sync_preferences(db_path)
    assert prefs_on["commodities"] is True
    assert estimate_daily_sync_cost(prefs_on, 100_000)["max_daily_calls"] == 12

    bars_sample = [
        {
            "date": "2026-11-25",
            "open": 2640.0,
            "high": 2662.0,
            "low": 2635.0,
            "close": 2655.0,
            "adjusted_close": 2655.0,
            "volume": 0,
        },
        {
            "date": "2026-11-24",
            "open": 2620.0,
            "high": 2645.0,
            "low": 2615.0,
            "close": 2630.0,
            "adjusted_close": 2630.0,
            "volume": 0,
        },
    ]

    with (
        authenticated_client(settings) as client,
        patch("app.finance_commodities.fetch_eodhd_historical_eod", new=AsyncMock(return_value=bars_sample)),
        patch(
            "app.finance_commodities.fetch_eodhd_realtime",
            new=AsyncMock(return_value={"code": "XAUUSD.FOREX", "close": 2655.0, "previousClose": 2630.0, "change_p": 0.95}),
        ),
    ):
        # 1. Endpoint GET /api/finance/commodities
        res_list = client.get("/api/finance/commodities?include_quotes=true")
        assert res_list.status_code == 200
        payload = res_list.json()
        assert len(payload["items"]) == 12
        gold_item = next(it for it in payload["items"] if it["code"] == "GOLD_USD")
        assert gold_item["last_price"] == 2655.0
        assert gold_item["change_pct"] == 0.95
        assert gold_item["currency"] == "USD"

        # 2. Chargement 1-clic de la source "commodities" dans Données & Synchro
        res_sync = client.post(
            "/api/finance/sync-preferences/run-source",
            json={"kind": "commodities", "background": False},
        )
        assert res_sync.status_code == 200
        sync_body = res_sync.json()
        assert sync_body["summary"]["kind"] == "commodities"
        assert sync_body["summary"]["loaded"] == 12
        assert sync_body["commodities_summary"]["loaded_count"] == 12
        assert sync_body["commodities_summary"]["total"] == 12
