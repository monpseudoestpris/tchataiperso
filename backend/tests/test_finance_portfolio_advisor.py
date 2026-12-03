"""Tests unitaires et hors-ligne pour `finance_portfolio_advisor.py` et `finance_portfolio_ai_agent.py`."""

from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest

from app.config import Settings
from app.finance_portfolio import add_portfolio_holding, compute_portfolio_snapshot, create_user_portfolio
from app.finance_portfolio_advisor import (
    apply_cash_simulation,
    build_advisor_overview,
    evaluate_valuation_verdict,
    is_pea_eligible,
    simulate_cash_allocation,
)
from app.finance_portfolio_ai_agent import ask_portfolio_dividend_advisor
from app.finance_warehouse import init_warehouse, upsert_screener_snapshots, warehouse_db_path


def test_valuation_verdict_distinguishes_good_price_expensive_and_trap() -> None:
    good = evaluate_valuation_verdict(
        price=55.0,
        pe_ttm=11.0,
        pe_forward=10.5,
        mos_intrinsic_pct=22.0,
        iv_corrected=70.0,
        dividend_yield_pct=5.2,
        div_safety_score=78.0,
        fcf_payout_pct=52.0,
        roic_pct=14.0,
        rsi_14=45.0,
        sma200=56.0,
    )
    assert good["verdict"] == "bon_prix"

    expensive = evaluate_valuation_verdict(
        price=220.0,
        pe_ttm=34.0,
        pe_forward=31.0,
        mos_intrinsic_pct=-24.0,
        iv_corrected=170.0,
        dividend_yield_pct=1.8,
        div_safety_score=85.0,
        fcf_payout_pct=45.0,
        roic_pct=16.0,
        rsi_14=68.0,
        sma200=190.0,
    )
    assert expensive["verdict"] == "trop_chere"
    assert expensive["target_buy_price"] == 170.0

    trap = evaluate_valuation_verdict(
        price=12.0,
        pe_ttm=8.0,
        pe_forward=9.0,
        mos_intrinsic_pct=10.0,
        iv_corrected=14.0,
        dividend_yield_pct=11.5,
        div_safety_score=35.0,
        fcf_payout_pct=105.0,
        roic_pct=4.0,
    )
    assert trap["verdict"] == "piege_potentiel"


def test_advisor_pea_eligibility_simulation_and_atomic_apply(tmp_path: Path) -> None:
    assert is_pea_eligible("TTE.PA") is True
    assert is_pea_eligible("KO.US") is False

    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)

    upsert_screener_snapshots(
        db_path,
        [
            {
                "symbol": "TTE.PA",
                "eod_ticker": "TTE.PA",
                "yahoo_symbol": "TTE.PA",
                "asset_type": "stock",
                "name": "TotalEnergies",
                "exchange": "PA",
                "market_zone": "eurozone",
                "currency": "EUR",
                "sector": "Energy",
                "price": 60.0,
                "pe_ttm": 8.5,
                "mos_intrinsic_pct": 20.0,
                "dividend_yield_pct": 5.0,
                "has_fundamentals": 1,
                "metrics_json": json.dumps(
                    {
                        "__v": 5,
                        "avg_turnover_3m_eur": 80_000_000,
                        "div_safety_score": 80.0,
                        "div_consecutive_growth_years": 25,
                        "div_cagr_5y_pct": 5.5,
                        "iv_corrected": 75.0,
                        "div_payments_per_year": 4,
                    }
                ),
            },
            {
                "symbol": "KO.US",
                "eod_ticker": "KO.US",
                "yahoo_symbol": "KO",
                "asset_type": "stock",
                "name": "Coca-Cola",
                "exchange": "US",
                "market_zone": "north_america",
                "currency": "USD",
                "sector": "Consumer Defensive",
                "price": 65.0,
                "pe_ttm": 24.0,
                "mos_intrinsic_pct": 2.0,
                "dividend_yield_pct": 3.1,
                "has_fundamentals": 1,
                "metrics_json": json.dumps(
                    {
                        "__v": 5,
                        "avg_turnover_3m_eur": 300_000_000,
                        "div_safety_score": 84.0,
                        "div_consecutive_growth_years": 62,
                        "div_cagr_5y_pct": 4.2,
                        "div_payments_per_year": 4,
                    }
                ),
            },
        ],
    )

    pea = create_user_portfolio(db_path, "u1", name="PEA", account_type="pea", cash_balance=5000.0)
    add_portfolio_holding(db_path, "u1", pea["id"], symbol="TTE.PA", quantity=10, avg_cost=58.0)

    # Sur un PEA seul, KO.US est automatiquement exclu des candidats
    ov_pea = build_advisor_overview(db_path, "u1", portfolio_id=pea["id"], deploy_pct=60.0)
    assert ov_pea["pea_only"] is True
    assert ov_pea["target_budget_eur"] == 3000.0
    cand_syms = [c["symbol"] for c in ov_pea["candidates"]]
    assert "TTE.PA" in cand_syms
    assert "KO.US" not in cand_syms
    assert len(ov_pea["scenarios"]) == 3

    # Simulation de placement de 3 000 € sur TTE.PA (5 % -> +150 €/an)
    sim = simulate_cash_allocation(
        db_path,
        "u1",
        portfolio_id=pea["id"],
        allocations=[{"symbol": "TTE.PA", "pocket_id": pea["id"], "amount_eur": 3000.0}],
    )
    assert sim["cash_before_eur"] == 5000.0
    assert sim["cash_after_eur"] == 2000.0
    assert sim["delta_annual_dividend_eur"] == 150.0
    assert sim["projections"]["year_5_with_drip_eur"] > sim["annual_dividend_after_eur"]

    # Application atomique : TTE.PA passe de 10 à 60 actions (3000 / 60 = +50) et cash passe à 2000 €
    app_res = apply_cash_simulation(
        db_path,
        "u1",
        allocations=[{"symbol": "TTE.PA", "pocket_id": pea["id"], "amount_eur": 3000.0}],
    )
    assert app_res["applied_count"] == 1
    snap_after = compute_portfolio_snapshot(db_path, "u1", portfolio_id=pea["id"])
    assert snap_after["summary"]["cash_eur"] == 2000.0
    assert snap_after["holdings"][0]["quantity"] == 60.0


@pytest.mark.anyio
async def test_ai_advisor_parses_json_allocations_and_simulates_offline(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import app.google_cloud as gc_mod

    settings = Settings(_env_file=None, data_dir=tmp_path, finance_data_dir=tmp_path)
    db_path = warehouse_db_path(settings)
    init_warehouse(db_path)

    upsert_screener_snapshots(
        db_path,
        [
            {
                "symbol": "SAN.PA",
                "eod_ticker": "SAN.PA",
                "yahoo_symbol": "SAN.PA",
                "asset_type": "stock",
                "name": "Sanofi",
                "exchange": "PA",
                "market_zone": "eurozone",
                "currency": "EUR",
                "sector": "Healthcare",
                "price": 100.0,
                "pe_ttm": 13.0,
                "mos_intrinsic_pct": 18.0,
                "dividend_yield_pct": 4.0,
                "has_fundamentals": 1,
                "metrics_json": json.dumps({"__v": 5, "div_safety_score": 82.0, "div_consecutive_growth_years": 30}),
            }
        ],
    )
    pea = create_user_portfolio(db_path, "u1", name="PEA", account_type="pea", cash_balance=4000.0)

    monkeypatch.setattr(gc_mod, "has_llm_access", lambda _s: True)

    async def fake_post_chat(_settings, _payload, *, client, extra_headers=None):
        _ = client, extra_headers
        reply = (
            "### 1. Diagnostic\nSanofi est à bon prix (PER 13×).\n\n"
            f'```json\n{{"proposed_allocations": [{{"symbol": "SAN.PA", "pocket_id": "{pea["id"]}", "amount_eur": 2000, "rationale": "Décote +18%"}}]}}\n```'
        )
        return httpx.Response(200, json={"choices": [{"message": {"content": reply}}]})

    monkeypatch.setattr(gc_mod, "post_chat_completion", fake_post_chat)

    res = await ask_portfolio_dividend_advisor(settings, "u1", portfolio_id=pea["id"], deploy_pct=50.0)
    assert "Sanofi est à bon prix" in res["markdown"]
    assert "proposed_allocations" not in res["markdown"]
    assert len(res["proposed_allocations"]) == 1
    assert res["proposed_allocations"][0]["symbol"] == "SAN.PA"
    assert res["simulation"]["delta_annual_dividend_eur"] == 80.0


def test_sector_diversification_prevents_same_domain_concentration(tmp_path: Path) -> None:
    """Vérifie que max_per_sector=1 et exclude_overweight_sectors empêchent d'avoir 4 actions du même domaine."""
    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)

    # 3 pétrolières à très haut rendement + 3 autres domaines distincts
    rows = [
        ("TTE.PA", "TotalEnergies", "Energy", 60.0, 6.2, 82.0, 25),
        ("ENGI.PA", "Engie", "Utilities", 15.0, 5.5, 76.0, 10),
        ("REP.MC", "Repsol", "Energy", 13.0, 6.8, 79.0, 18),
        ("ENI.MI", "Eni", "Energy", 14.0, 6.5, 80.0, 20),
        ("SAN.PA", "Sanofi", "Healthcare", 95.0, 4.1, 86.0, 30),
        ("DG.PA", "Vinci", "Industrials", 105.0, 4.3, 84.0, 16),
    ]
    upsert_screener_snapshots(
        db_path,
        [
            {
                "symbol": sym,
                "eod_ticker": sym,
                "yahoo_symbol": sym,
                "asset_type": "stock",
                "name": name,
                "exchange": sym.split(".")[-1],
                "market_zone": "eurozone",
                "currency": "EUR",
                "sector": sector,
                "price": px,
                "pe_ttm": 10.5,
                "mos_intrinsic_pct": 18.0,
                "dividend_yield_pct": div_y,
                "has_fundamentals": 1,
                "metrics_json": json.dumps(
                    {
                        "__v": 5,
                        "avg_turnover_3m_eur": 50_000_000,
                        "div_safety_score": safety,
                        "div_consecutive_growth_years": streak,
                        "div_cagr_5y_pct": 5.0,
                        "chowder_score": div_y + 5.0,
                        "div_payments_per_year": 4,
                    }
                ),
            }
            for sym, name, sector, px, div_y, safety, streak in rows
        ],
    )

    pea = create_user_portfolio(db_path, "u1", name="PEA", account_type="pea", cash_balance=4000.0)

    # 1) Par défaut (max_per_sector=1, target_lines=4) : chaque scénario a 4 domaines distincts (pas 3 Energy !)
    ov_strict = build_advisor_overview(
        db_path,
        "u1",
        portfolio_id=pea["id"],
        deploy_pct=100.0,
        max_per_sector=1,
        target_lines=4,
    )
    for sc in ov_strict["scenarios"]:
        sectors = [ln["sector"] for ln in sc["simulation"]["lines"]]
        assert len(sectors) == 4
        assert len(set(sectors)) == 4, f"Domaine dupliqué dans {sc['id']}: {sectors}"
        assert len(sc["simulation"]["sector_breakdown_selection"]) == 4

    # 2) Sans limite (max_per_sector=0) sur safe_value_yield : les 3 Energy à >6% passent devant
    ov_unlim = build_advisor_overview(
        db_path,
        "u1",
        portfolio_id=pea["id"],
        deploy_pct=100.0,
        max_per_sector=0,
        target_lines=4,
    )
    safe_sc = next(s for s in ov_unlim["scenarios"] if s["id"] == "safe_value_yield")
    energy_count = sum(1 for ln in safe_sc["simulation"]["lines"] if ln["sector"] == "Energy")
    assert energy_count == 3

    # 3) Si l'utilisateur détient déjà >25 % d'Energy (ex. 100 actions TTE.PA = 6000 € sur 10 000 € = 60 %),
    #    exclude_overweight_sectors=True écarte Energy des scénarios pour diversifier sur Utilities/Healthcare/Industrials
    add_portfolio_holding(db_path, "u1", pea["id"], symbol="TTE.PA", quantity=100, avg_cost=55.0)
    ov_avoid = build_advisor_overview(
        db_path,
        "u1",
        portfolio_id=pea["id"],
        deploy_pct=100.0,
        max_per_sector=1,
        target_lines=3,
        exclude_overweight_sectors=True,
    )
    assert any(x["sector"] == "Energy" for x in ov_avoid["diversification"]["overweight_sectors"])
    for sc in ov_avoid["scenarios"]:
        sectors = [ln["sector"] for ln in sc["simulation"]["lines"]]
        assert "Energy" not in sectors
        assert set(sectors) == {"Utilities", "Healthcare", "Industrials"}
