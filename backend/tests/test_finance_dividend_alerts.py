"""Tests unitaires pour l'alerte dividendes du mois sur les listes de suivi."""

from __future__ import annotations

import json
import zlib
from pathlib import Path

from app.finance_dividend_alerts import get_upcoming_watchlist_dividends
from app.finance_warehouse import _connect, init_warehouse


def _insert_raw(conn, symbol: str, payload_type: str, payload: object, fetched_at: float = 1796000000.0) -> None:
    blob = zlib.compress(json.dumps(payload).encode("utf-8"))
    conn.execute(
        """
        INSERT OR REPLACE INTO finance_raw_snapshots (symbol, provider, payload_type, fetched_at, currency, normalized_json, raw_zlib)
        VALUES (?, 'eodhd', ?, ?, 'USD', '{}', ?)
        """,
        (symbol, payload_type, fetched_at, blob),
    )


def test_upcoming_watchlist_dividends_filters_and_isolates_user(tmp_path: Path):
    db_path = tmp_path / "warehouse.db"
    init_warehouse(db_path)
    with _connect(db_path) as conn:
        # User 1 watchlists + 1 portfolio holding
        conn.execute("INSERT INTO finance_user_watchlists (id, user_id, name, position) VALUES ('w1', 'u1', 'Cœur', 0)")
        conn.execute("INSERT INTO finance_user_watchlists (id, user_id, name, position) VALUES ('w2', 'u1', 'Rendement', 1)")
        # User 2 watchlist (doit rester strictement isolée)
        conn.execute("INSERT INTO finance_user_watchlists (id, user_id, name, position) VALUES ('w3', 'u2', 'Autre', 0)")

        conn.execute(
            "INSERT INTO finance_user_watchlist_items (id, user_id, list_id, symbol, eod_ticker, name, currency, position) "
            "VALUES ('i1', 'u1', 'w1', 'GOOG.US', 'GOOG.US', 'Alphabet Inc', 'USD', 0)"
        )
        conn.execute(
            "INSERT INTO finance_user_watchlist_items (id, user_id, list_id, symbol, eod_ticker, name, currency, position) "
            "VALUES ('i2', 'u1', 'w1', 'TTE.PA', 'TTE.PA', 'TotalEnergies SE', 'EUR', 1)"
        )
        conn.execute(
            "INSERT INTO finance_user_watchlist_items (id, user_id, list_id, symbol, eod_ticker, name, currency, position) "
            "VALUES ('i3', 'u1', 'w2', 'TTE.PA', 'TTE.PA', 'TotalEnergies SE', 'EUR', 0)"
        )
        conn.execute(
            "INSERT INTO finance_user_watchlist_items (id, user_id, list_id, symbol, eod_ticker, name, currency, position) "
            "VALUES ('i4', 'u1', 'w1', 'OLD.PA', 'OLD.PA', 'Ancien Div', 'EUR', 2)"
        )
        conn.execute(
            "INSERT INTO finance_user_watchlist_items (id, user_id, list_id, symbol, eod_ticker, name, currency, position) "
            "VALUES ('i5', 'u2', 'w3', 'SECRET.US', 'SECRET.US', 'Secret Corp', 'USD', 0)"
        )

        # Portefeuille u1 contenant TTE.PA
        conn.execute("INSERT INTO finance_user_portfolios (id, user_id, name, currency) VALUES ('p1', 'u1', 'PEA', 'EUR')")
        conn.execute(
            "INSERT INTO finance_user_portfolio_holdings (id, user_id, portfolio_id, symbol, name, quantity, avg_cost, cost_currency) "
            "VALUES ('h1', 'u1', 'p1', 'TTE.PA', 'TotalEnergies SE', 10, 55.0, 'EUR')"
        )

        # GOOG.US : détaché le 07/12, paiement le 14/12 (dans 3 jours)
        _insert_raw(conn, "GOOG.US", "dividends", [{"date": "2026-12-07", "value": 0.22, "unadjusted": 0.22, "currency": "USD"}])
        _insert_raw(
            conn, "GOOG.US", "fundamentals",
            {"General": {"Name": "Alphabet Inc", "CurrencyCode": "USD"}, "SplitsDividends": {"ExDividendDate": "2026-12-07", "DividendDate": "2026-12-14", "ForwardAnnualDividendRate": 0.88}},
        )

        # TTE.PA : détachement le 31/12 (dans 20 jours), dans 2 watchlists + PEA
        _insert_raw(conn, "TTE.PA", "dividends", [{"date": "2026-12-31", "value": 0.90, "unadjusted": 0.90, "currency": "EUR"}])
        conn.execute(
            "INSERT INTO finance_screener_snapshots (symbol, eod_ticker, name, currency, dividend_yield_pct, metrics_json, computed_at) "
            "VALUES ('TTE.PA', 'TTE.PA', 'TotalEnergies SE', 'EUR', 5.8, ?, '2026-12-11T10:00:00Z')",
            (json.dumps({"div_ex_date": "2026-12-31", "div_payments_per_year": 4, "div_forward_yield_pct": 6.1}),),
        )

        # OLD.PA : hors fenêtre (mai 2026) -> ne doit pas remonter
        _insert_raw(conn, "OLD.PA", "dividends", [{"date": "2026-05-18", "value": 3.0, "unadjusted": 3.0, "currency": "EUR"}])

        # SECRET.US (user u2) : tombe aujourd'hui mais ne doit PAS fuiter vers u1
        _insert_raw(conn, "SECRET.US", "dividends", [{"date": "2026-12-11", "value": 1.5, "unadjusted": 1.5, "currency": "USD"}])

        conn.commit()

    res = get_upcoming_watchlist_dividends(db_path, user_id="u1", days_ahead=30, today_iso="2026-12-11")
    assert res["today"] == "2026-12-11"
    assert res["to_date"] == "2027-01-10"
    assert res["count"] == 2
    syms = [it["symbol"] for it in res["items"]]
    assert syms == ["GOOG.US", "TTE.PA"]  # trié chronologiquement (14/12 puis 31/12)

    goog = res["items"][0]
    assert goog["event_type"] == "payment_date"
    assert goog["event_date"] == "2026-12-14"
    assert goog["days_until"] == 3
    assert goog["ex_date"] == "2026-12-07"
    assert goog["amount"] == 0.22
    assert goog["currency"] == "USD"
    assert goog["watchlist_names"] == ["Cœur"]
    assert goog["in_portfolio"] is False

    tte = res["items"][1]
    assert tte["event_type"] == "ex_date"
    assert tte["event_date"] == "2026-12-31"
    assert tte["days_until"] == 20
    assert tte["amount"] == 0.90
    assert tte["currency"] == "EUR"
    assert tte["dividend_yield_pct"] == 6.1
    assert tte["watchlist_names"] == ["Cœur", "Rendement"]
    assert tte["in_portfolio"] is True
    assert tte["portfolio_names"] == ["PEA"]

    # Isolation u2
    res_u2 = get_upcoming_watchlist_dividends(db_path, user_id="u2", days_ahead=30, today_iso="2026-12-11")
    assert [it["symbol"] for it in res_u2["items"]] == ["SECRET.US"]
    assert res_u2["items"][0]["days_until"] == 0
