"""Tests unitaires et REST pour le module Insiders (SEC Form 4 EODHD)."""

from __future__ import annotations

import asyncio
import datetime
from pathlib import Path
from unittest.mock import AsyncMock, patch

from app.finance_eodhd_extras import _normalize_eodhd_insider_item, _sanitize_sec_link
from app.finance_insiders import (
    get_insider_signal_map,
    get_insider_transactions_view,
    load_symbol_insider_transactions,
    sync_insider_transactions,
    upsert_insider_transactions,
)
from app.finance_warehouse import _connect, init_warehouse


def _today_minus(days: int) -> str:
    return (datetime.date.today() - datetime.timedelta(days=days)).isoformat()


def test_sanitize_sec_link_blocks_unsafe_schemes():
    assert _sanitize_sec_link("https://www.sec.gov/Archives/edgar/data/1/form4.xml") == (
        "https://www.sec.gov/Archives/edgar/data/1/form4.xml"
    )
    assert _sanitize_sec_link("http://www.sec.gov/Archives/edgar/data/1/form4.xml") == (
        "https://www.sec.gov/Archives/edgar/data/1/form4.xml"
    )
    assert _sanitize_sec_link("javascript:alert(1)") == ""
    assert _sanitize_sec_link("data:text/html,<script>alert(1)</script>") == ""
    assert _sanitize_sec_link("") == ""


def test_normalize_eodhd_insider_item_extracts_form4_fields():
    raw = {
        "code": "AAPL",
        "exchange": "US",
        "date": "2026-11-28",
        "reportDate": "2026-11-29",
        "transactionDate": "2026-11-27",
        "ownerCik": "0001214156",
        "ownerName": "Timothy D. Cook",
        "officerTitle": "Chief Executive Officer",
        "transactionCode": "P",
        "transactionAcquiredDisposed": "A",
        "transactionAmount": 5000,
        "transactionPrice": 225.5,
        "postTransactionAmount": 3280000,
        "link": "https://www.sec.gov/Archives/edgar/data/320193/form4.xml",
    }
    parsed = _normalize_eodhd_insider_item(raw)
    assert parsed is not None
    assert parsed["symbol"] == "AAPL.US"
    assert parsed["date"] == "2026-11-27"
    assert parsed["report_date"] == "2026-11-29"
    assert parsed["transaction_code"] == "P"
    assert parsed["action"] == "Achat"
    assert parsed["action_code"] == "buy"
    assert parsed["amount"] == 1127500.0
    assert parsed["signed_amount"] == 1127500.0
    assert parsed["post_shares"] == 3280000.0
    assert parsed["sec_link"].startswith("https://www.sec.gov/")


def test_upsert_dedup_cluster_buys_and_user_isolation(tmp_path: Path):
    db_path = tmp_path / "finance.sqlite"
    init_warehouse(db_path)

    rows = [
        # Cluster buy sur MSFT.US (2 acheteurs distincts en marché ouvert P)
        {
            "symbol": "MSFT.US",
            "date": _today_minus(5),
            "report_date": _today_minus(4),
            "name": "Satya Nadella",
            "relation": "CEO",
            "transaction_code": "P",
            "acquired_disposed": "A",
            "shares": 1000,
            "price": 420.0,
            "post_shares": 800000,
            "sec_link": "https://www.sec.gov/Archives/edgar/data/789019/f1.xml",
        },
        {
            "symbol": "MSFT.US",
            "date": _today_minus(3),
            "report_date": _today_minus(2),
            "name": "Amy Hood",
            "relation": "CFO",
            "transaction_code": "P",
            "acquired_disposed": "A",
            "shares": 500,
            "price": 430.0,
            "post_shares": 300000,
            "sec_link": "https://www.sec.gov/Archives/edgar/data/789019/f2.xml",
        },
        # Vente marché ouvert sur NVDA.US
        {
            "symbol": "NVDA.US",
            "date": _today_minus(6),
            "report_date": _today_minus(5),
            "name": "Jensen Huang",
            "relation": "CEO",
            "transaction_code": "S",
            "acquired_disposed": "D",
            "shares": 10000,
            "price": 140.0,
            "post_shares": 75000000,
            "sec_link": "https://www.sec.gov/Archives/edgar/data/1045810/f3.xml",
        },
        # Exercice d'option (M) — exclu quand only_open_market=True
        {
            "symbol": "NVDA.US",
            "date": _today_minus(6),
            "report_date": _today_minus(5),
            "name": "Colette Kress",
            "relation": "CFO",
            "transaction_code": "M",
            "acquired_disposed": "A",
            "shares": 2000,
            "price": 10.0,
            "sec_link": "javascript:alert(1)",
        },
    ]

    # Double upsert : doit dédoublonner proprement
    assert upsert_insider_transactions(db_path, rows) == 4
    assert upsert_insider_transactions(db_path, rows) == 4

    # Ajout d'un portefeuille isolé pour user_a (MSFT.US) et user_b (NVDA.US)
    with _connect(db_path) as conn:
        conn.execute(
            "INSERT INTO finance_user_portfolios (id, user_id, name, account_type, currency) VALUES ('p1', 'user_a', 'CTO A', 'CTO', 'EUR')"
        )
        conn.execute(
            "INSERT INTO finance_user_portfolio_holdings (id, user_id, portfolio_id, symbol, eod_ticker, name, quantity) VALUES ('h1', 'user_a', 'p1', 'MSFT.US', 'MSFT.US', 'Microsoft', 10)"
        )
        conn.execute(
            "INSERT INTO finance_user_portfolios (id, user_id, name, account_type, currency) VALUES ('p2', 'user_b', 'CTO B', 'CTO', 'EUR')"
        )
        conn.execute(
            "INSERT INTO finance_user_portfolio_holdings (id, user_id, portfolio_id, symbol, eod_ticker, name, quantity) VALUES ('h2', 'user_b', 'p2', 'NVDA.US', 'NVDA.US', 'NVIDIA', 5)"
        )
        conn.commit()

    # Vue globale marché ouvert uniquement : 3 opérations (exclut le code M)
    view_all = get_insider_transactions_view(db_path, user_id="user_a", scope="all", only_open_market=True)
    assert view_all["total_stored"] == 4
    assert view_all["summary"]["total_count"] == 3
    assert view_all["summary"]["buy_count"] == 2
    assert view_all["summary"]["sell_count"] == 1
    assert view_all["summary"]["buy_volume"] == 635000.0
    assert view_all["summary"]["sell_volume"] == 1400000.0
    assert view_all["summary"]["cluster_buy_count"] == 1
    assert view_all["cluster_buys"][0]["symbol"] == "MSFT.US"
    assert view_all["cluster_buys"][0]["distinct_buyers"] == 2

    # Inclusion des codes hors marché ouvert (M) + vérification sec_link sanitizé
    view_with_m = get_insider_transactions_view(db_path, user_id="user_a", scope="all", only_open_market=False)
    assert view_with_m["summary"]["total_count"] == 4
    m_item = next(i for i in view_with_m["items"] if i["transaction_code"] == "M")
    assert m_item["sec_link"] == ""

    # Isolation stricte user_id sur scope=portfolio
    view_a = get_insider_transactions_view(db_path, user_id="user_a", scope="portfolio", only_open_market=True)
    assert {i["symbol"] for i in view_a["items"]} == {"MSFT.US"}

    view_b = get_insider_transactions_view(db_path, user_id="user_b", scope="portfolio", only_open_market=True)
    assert {i["symbol"] for i in view_b["items"]} == {"NVDA.US"}

    # Cache Dossier & signal map
    dossier_rows = load_symbol_insider_transactions(db_path, "MSFT.US")
    assert len(dossier_rows) == 2
    assert dossier_rows[0]["transaction_code"] == "P"

    sig_map = get_insider_signal_map(db_path, ["MSFT.US", "NVDA.US"])
    assert sig_map["MSFT.US"]["is_cluster_buy"] is True
    assert sig_map["NVDA.US"]["is_cluster_buy"] is False


def test_sync_insider_transactions_global_and_unavailable(tmp_path: Path):
    db_path = tmp_path / "finance.sqlite"
    res_no_key = asyncio.run(sync_insider_transactions(db_path, None))
    assert res_no_key["ok"] is False
    assert res_no_key["credits_used"] == 0

    fake_rows = [
        {
            "symbol": "AAPL.US",
            "exchange": "US",
            "date": _today_minus(2),
            "report_date": _today_minus(1),
            "name": "Tim Cook",
            "relation": "CEO",
            "transaction_code": "P",
            "acquired_disposed": "A",
            "action": "Achat",
            "action_code": "buy",
            "shares": 1000.0,
            "price": 220.0,
            "amount": 220000.0,
            "signed_amount": 220000.0,
            "post_shares": 3000000.0,
            "sec_link": "https://www.sec.gov/Archives/edgar/data/320193/a.xml",
        }
    ]
    with patch(
        "app.finance_insiders.fetch_eodhd_insider_transactions_feed",
        new=AsyncMock(return_value=fake_rows),
    ):
        res_ok = asyncio.run(sync_insider_transactions(db_path, "fake-key", days_back=30, limit=500))
    assert res_ok["ok"] is True
    assert res_ok["rows_upserted"] == 1
    assert res_ok["credits_used"] == 10
    view = get_insider_transactions_view(db_path, user_id="u1", scope="all")
    assert view["last_synced_at"] is not None
    assert view["items"][0]["symbol"] == "AAPL.US"

    # Deuxième synchro immédiate bloquée par le cooldown anti-double-clic (0 crédit)
    res_cool = asyncio.run(sync_insider_transactions(db_path, "fake-key", days_back=30, limit=500))
    assert res_cool["ok"] is False
    assert res_cool["reason"] == "cooldown"
    assert res_cool["credits_used"] == 0


def test_insiders_rest_endpoints_and_admin_guard(tmp_path: Path):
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
        upsert_insider_transactions(
            db_path,
            [
                {
                    "symbol": "AAPL.US",
                    "date": _today_minus(3),
                    "report_date": _today_minus(2),
                    "name": "Tim Cook",
                    "relation": "CEO",
                    "transaction_code": "P",
                    "acquired_disposed": "A",
                    "shares": 2500.0,
                    "price": 225.0,
                    "post_shares": 3280000.0,
                    "sec_link": "https://www.sec.gov/Archives/edgar/data/320193/t1.xml",
                }
            ],
        )

        # GET /api/finance/insiders (0 crédit)
        resp = client.get("/api/finance/insiders", params={"scope": "all", "only_open_market": "true"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["summary"]["total_count"] == 1
        assert body["items"][0]["symbol"] == "AAPL.US"
        assert body["items"][0]["transaction_code"] == "P"

        # POST /api/finance/insiders/sync en mode démo (utilisateur admin de test)
        sync_resp = client.post("/api/finance/insiders/sync", json={"days_back": 60, "limit": 500})
        assert sync_resp.status_code == 200
        assert sync_resp.json()["credits_used"] == 0
        assert sync_resp.json()["reason"] == "eodhd_unavailable"

        # Validation paramètres invalides -> 400
        bad_resp = client.post("/api/finance/insiders/sync", json={"days_back": "not-a-number"})
        assert bad_resp.status_code == 400
