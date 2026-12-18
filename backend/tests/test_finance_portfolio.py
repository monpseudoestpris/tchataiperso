"""Tests unitaires pour le Portefeuille Multi-Poches (`finance_portfolio.py`) : CRUD, isolation BOLA, dividendes & PER."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from app.finance_portfolio import (
    add_portfolio_holding,
    compute_portfolio_snapshot,
    create_user_portfolio,
    delete_portfolio_holding,
    delete_user_portfolio,
    list_user_portfolios,
    seed_example_pea_portfolio,
    update_portfolio_holding,
    update_user_portfolio,
)
from app.finance_warehouse import init_warehouse, save_snapshot, upsert_eod_bars, upsert_screener_snapshots


def test_portfolio_crud_and_user_isolation(tmp_path: Path) -> None:
    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)

    pea = create_user_portfolio(db_path, "user-1", name="Mon PEA", account_type="pea", cash_balance=500.0)
    av1 = create_user_portfolio(db_path, "user-1", name="Assurance Vie 1", account_type="assurance_vie")
    assert len(list_user_portfolios(db_path, "user-1")) == 2
    assert len(list_user_portfolios(db_path, "user-2")) == 0

    # Isolation BOLA : user-2 ne peut ni modifier ni supprimer la poche de user-1
    with pytest.raises(KeyError):
        update_user_portfolio(db_path, "user-2", pea["id"], name="Piraté")
    with pytest.raises(KeyError):
        delete_user_portfolio(db_path, "user-2", pea["id"])

    h = add_portfolio_holding(
        db_path,
        "user-1",
        pea["id"],
        symbol="AI.PA",
        name="Air Liquide",
        asset_type="stock",
        quantity=10,
        avg_cost=140.0,
    )
    with pytest.raises(KeyError):
        update_portfolio_holding(db_path, "user-2", h["id"], quantity=999)
    with pytest.raises(KeyError):
        delete_portfolio_holding(db_path, "user-2", h["id"])

    updated = update_portfolio_holding(db_path, "user-1", h["id"], quantity=12, portfolio_id=av1["id"], symbol="AIR.PA")
    assert updated["quantity"] == 12
    assert updated["portfolio_id"] == av1["id"]
    assert updated["symbol"] == "AIR.PA"
    # Déplacer la ligne vers la poche d'un autre utilisateur doit être bloqué (BOLA)
    other_port = create_user_portfolio(db_path, "user-2", name="Autre", account_type="cto")
    with pytest.raises(KeyError):
        update_portfolio_holding(db_path, "user-1", h["id"], portfolio_id=other_port["id"])
    delete_user_portfolio(db_path, "user-1", av1["id"])
    assert len(list_user_portfolios(db_path, "user-1")) == 1


def test_portfolio_snapshot_valuation_dividends_calendar_and_weighted_pe(tmp_path: Path) -> None:
    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)

    # Seed 2 actions avec fondamentaux + PER + dividendes
    upsert_screener_snapshots(
        db_path,
        [
            {
                "symbol": "AI.PA",
                "eod_ticker": "AI.PA",
                "yahoo_symbol": "AI.PA",
                "asset_type": "stock",
                "name": "Air Liquide",
                "exchange": "PA",
                "currency": "EUR",
                "sector": "Basic Materials",
                "price": 170.0,
                "pe_ttm": 25.0,
                "pb_ratio": 3.8,
                "ev_ebitda": 14.2,
                "fcf_yield_pct": 3.5,
                "roic_pct": 11.5,
                "dividend_yield_pct": 2.0,
                "has_fundamentals": 1,
                "metrics_json": json.dumps(
                    {
                        "__v": 5,
                        "div_tier": 3,
                        "div_consecutive_growth_years": 31,
                        "div_safety_score": 86.0,
                        "div_payments_per_year": 1,
                        "div_ex_date": "2026-05-18",
                        "ev_ebit": 18.0,
                    }
                ),
            },
            {
                "symbol": "TTE.PA",
                "eod_ticker": "TTE.PA",
                "yahoo_symbol": "TTE.PA",
                "asset_type": "stock",
                "name": "TotalEnergies",
                "exchange": "PA",
                "currency": "EUR",
                "sector": "Energy",
                "price": 60.0,
                "pe_ttm": 10.0,
                "pb_ratio": 1.2,
                "ev_ebitda": 4.5,
                "fcf_yield_pct": 9.2,
                "roic_pct": 14.0,
                "dividend_yield_pct": 5.0,
                "has_fundamentals": 1,
                "metrics_json": json.dumps(
                    {
                        "__v": 5,
                        "div_tier": 3,
                        "div_consecutive_growth_years": 25,
                        "div_safety_score": 78.0,
                        "div_payments_per_year": 4,
                    }
                ),
            },
        ],
    )
    save_snapshot(
        db_path,
        "AI.PA",
        "eodhd",
        "dividends",
        [{"date": "2025-05-19", "value": 3.3, "currency": "EUR"}],
        None,
        currency="EUR",
    )
    upsert_eod_bars(
        db_path,
        "AI.PA",
        [
            {"date": "2026-11-01", "close": 160.0, "adjusted_close": 160.0},
            {"date": "2026-12-01", "close": 170.0, "adjusted_close": 170.0},
        ],
        "eodhd",
    )

    pea = create_user_portfolio(db_path, "u1", name="PEA", account_type="pea", cash_balance=1000.0)
    av = create_user_portfolio(db_path, "u1", name="AV 1", account_type="assurance_vie")

    # 10 Air Liquide @ 170 = 1700 € (PER 25, div 2% = 34 € en mai)
    add_portfolio_holding(db_path, "u1", pea["id"], symbol="AI.PA", quantity=10, avg_cost=150.0)
    # 50 TotalEnergies @ 60 = 3000 € (PER 10, div 5% = 150 € trimestriel)
    add_portfolio_holding(db_path, "u1", pea["id"], symbol="TTE.PA", quantity=50, avg_cost=55.0)
    # Fonds euro manuel sur AV 1 : 2000 € à 3% = 60 €
    add_portfolio_holding(
        db_path,
        "u1",
        av["id"],
        isin="FR0000000001",
        name="Fonds Euro Netissima",
        asset_type="fund",
        quantity=2000,
        avg_cost=1.0,
        manual_price=1.0,
        manual_dividend_yield_pct=3.0,
    )

    snap = compute_portfolio_snapshot(db_path, "u1", portfolio_id="all", range_key="1y")
    s = snap["summary"]
    assert s["total_value_eur"] == 7700.0  # 1700 + 3000 + 2000 + 1000 cash
    assert s["annual_dividend_eur"] == pytest.approx(244.0, abs=0.5)  # 34 + 150 + 60
    # PER harmonique pondéré des actions : (1700 + 3000) / (1700/25 + 3000/10) = 4700 / 368 = 12.77
    assert s["weighted_pe"] == pytest.approx(12.77, abs=0.05)

    # Calendrier mensuel : mai (index 4) doit inclure les 34 € d'Air Liquide
    cal_may = snap["dividend_calendar"][4]["amount_eur"]
    assert cal_may >= 34.0
    assert len(snap["history"]) >= 2

    # Régression : sélectionner une seule poche doit conserver la valeur EUR de toutes les autres poches
    snap_pea = compute_portfolio_snapshot(db_path, "u1", portfolio_id=pea["id"], range_key="1y")
    assert snap_pea["summary"]["total_value_eur"] == 5700.0
    assert snap_pea["summary"]["all_portfolios_total_eur"] == 7700.0
    vals_by_id = {p["id"]: p["value_eur"] for p in snap_pea["portfolios"]}
    assert vals_by_id[pea["id"]] == 5700.0
    assert vals_by_id[av["id"]] == 2000.0


def test_seed_example_pea_portfolio_once_and_stays_empty_after_delete(tmp_path: Path) -> None:
    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)

    seeded = seed_example_pea_portfolio(db_path, "user-seed", only_if_first_time=True)
    assert seeded is not None
    assert seeded["portfolio"]["name"] == "PEA Exemple"
    assert seeded["portfolio"]["account_type"] == "pea"
    symbols = {h["symbol"] for h in seeded["holdings"]}
    assert {"TTE.PA", "MC.PA", "AI.PA"}.issubset(symbols)

    # Second appel : ne duplique pas
    assert seed_example_pea_portfolio(db_path, "user-seed", only_if_first_time=True) is None
    assert len(list_user_portfolios(db_path, "user-seed")) == 1

    # Si l'utilisateur supprime le PEA Exemple, il ne doit PAS réapparaître automatiquement
    delete_user_portfolio(db_path, "user-seed", seeded["portfolio"]["id"])
    assert list_user_portfolios(db_path, "user-seed") == []
    assert seed_example_pea_portfolio(db_path, "user-seed", only_if_first_time=True) is None
    assert list_user_portfolios(db_path, "user-seed") == []
