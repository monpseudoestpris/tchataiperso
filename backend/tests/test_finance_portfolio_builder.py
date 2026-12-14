"""Tests unitaires hors-ligne pour `finance_portfolio_builder.py`."""

from __future__ import annotations

import json
from pathlib import Path

from app.finance_portfolio import add_portfolio_holding, compute_portfolio_snapshot, create_user_portfolio
from app.finance_portfolio_builder import (
    BUILDER_CRITERIA_REGISTRY,
    CriterionSpec,
    apply_generated_portfolio,
    classify_builder_zone,
    generate_custom_portfolio,
    get_builder_catalog,
    register_builder_criterion,
)
from app.finance_warehouse import init_warehouse, upsert_screener_snapshots


def _seed_builder_universe(db_path: Path) -> None:
    specs = [
        # (symbol, name, country, market_zone, sector, price, pe, mos, roic, dy, safety)
        ("SAN.PA", "Sanofi", "France", "europe", "Healthcare", 100.0, 12.0, 22.0, 16.0, 4.0, 84.0),
        ("NOVN.SW", "Novartis", "Suisse", "europe", "Healthcare", 95.0, 14.0, 14.0, 19.0, 3.6, 86.0),
        ("JNJ.US", "Johnson & Johnson", "États-Unis", "north_america", "Healthcare", 155.0, 15.0, 10.0, 18.0, 3.2, 90.0),
        ("EXP_HC.US", "Overpriced Bio", "États-Unis", "north_america", "Healthcare", 250.0, 55.0, -30.0, 4.0, 0.5, 40.0),
        ("ASML.AS", "ASML Holding", "Pays-Bas", "europe", "Technology", 700.0, 24.0, 8.0, 34.0, 1.2, 88.0),
        ("MSFT.US", "Microsoft", "États-Unis", "north_america", "Technology", 400.0, 26.0, 5.0, 29.0, 0.8, 92.0),
        ("SAP.DE", "SAP SE", "Allemagne", "europe", "Technology", 180.0, 22.0, 6.0, 21.0, 1.4, 85.0),
        ("DG.PA", "Vinci", "France", "europe", "Industrials", 105.0, 11.5, 20.0, 14.5, 4.2, 83.0),
        ("ABBN.SW", "ABB Ltd", "Suisse", "europe", "Industrials", 45.0, 18.0, 9.0, 20.0, 2.1, 82.0),
        ("CAT.US", "Caterpillar", "États-Unis", "north_america", "Industrials", 320.0, 15.5, 12.0, 22.0, 1.8, 86.0),
        ("TTE.PA", "TotalEnergies", "France", "europe", "Energy", 60.0, 8.0, 26.0, 17.0, 5.2, 82.0),
        ("CVX.US", "Chevron", "États-Unis", "north_america", "Energy", 150.0, 12.5, 15.0, 14.0, 4.3, 84.0),
        ("SONY.T", "Sony Group", "Japon", "asia_pacific", "Technology", 90.0, 16.0, 15.0, 15.0, 1.0, 80.0),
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
                "country": country,
                "market_zone": mz,
                "currency": "EUR",
                "sector": sec,
                "price": px,
                "pe_ttm": pe,
                "mos_intrinsic_pct": mos,
                "roic_pct": roic,
                "op_margin_pct": 18.0,
                "dividend_yield_pct": dy,
                "piotroski_f": 8.0,
                "net_debt_ebitda": 0.9,
                "fcf_yield_pct": 6.2,
                "has_fundamentals": 1,
                "metrics_json": json.dumps(
                    {
                        "__v": 6,
                        "avg_turnover_3m_eur": 80_000_000,
                        "div_safety_score": safety,
                        "div_consecutive_growth_years": 32 if sym in {"JNJ.US", "CVX.US", "NOVN.SW"} else 20,
                        "div_payments_per_year": 4,
                        "fcf_payout_pct": 48.0,
                        "chowder_score": 13.5,
                        "shareholder_yield_pct": dy + 1.5,
                    }
                ),
            }
            for sym, name, country, mz, sec, px, pe, mos, roic, dy, safety in specs
        ],
    )


def test_zone_classification_distinguishes_eurozone_and_non_euro_europe() -> None:
    assert classify_builder_zone("France", market_zone="europe", symbol="SAN.PA") == "eurozone"
    assert classify_builder_zone("Suisse", market_zone="europe", symbol="NOVN.SW") == "europe_ex_euro"
    assert classify_builder_zone("États-Unis", market_zone="north_america", symbol="MSFT.US") == "north_america"
    assert classify_builder_zone("Japon", market_zone="asia_pacific", symbol="SONY.T") == "asia_pacific"


def test_builder_matches_sector_and_zone_percentages_and_criteria(tmp_path: Path) -> None:
    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)
    _seed_builder_universe(db_path)

    cat = get_builder_catalog(db_path, "u1")
    assert len(cat["sectors"]) == 11
    assert len(cat["zones"]) == 5
    assert any(c["id"] == "wide_moat" for c in cat["criteria"])

    res = generate_custom_portfolio(
        db_path,
        "u1",
        total_capital_eur=20_000.0,
        target_lines=6,
        max_single_stock_pct=30.0,
        sector_weights={"Healthcare": 35.0, "Technology": 35.0, "Industrials": 15.0, "Energy": 15.0},
        zone_weights={"eurozone": 50.0, "north_america": 35.0, "europe_ex_euro": 15.0},
        criteria_weights={"low_pe": 3.0, "undervalued_mos": 3.0, "wide_moat": 2.0, "high_safe_dividend": 2.0},
    )

    assert res["summary"]["lines_count"] == 6
    assert abs(res["summary"]["total_capital_eur"] - 20_000.0) < 5.0
    syms = {ln["symbol"] for ln in res["lines"]}
    # La biotech surpayée (PER 55, MoS -30%) est écartée au profit de JNJ/SAN/NOVN
    assert "EXP_HC.US" not in syms

    sec_by_id = {s["id"]: s for s in res["sector_comparison"]}
    assert abs(sec_by_id["Healthcare"]["achieved_pct"] - 35.0) <= 4.0
    assert abs(sec_by_id["Technology"]["achieved_pct"] - 35.0) <= 4.0

    zone_by_id = {z["id"]: z for z in res["zone_comparison"]}
    assert abs(zone_by_id["eurozone"]["achieved_pct"] - 50.0) <= 6.0
    assert abs(zone_by_id["north_america"]["achieved_pct"] - 35.0) <= 6.0

    # Application en 1 clic : création d'une nouvelle poche dédiée
    applied = apply_generated_portfolio(
        db_path,
        "u1",
        mode="new_pocket",
        pocket_name="Portefeuille Moat & Value",
        account_type="cto",
        lines=[{"symbol": ln["symbol"], "amount_eur": ln["amount_eur"]} for ln in res["lines"]],
    )
    assert applied["created_pocket"] is True
    assert applied["applied_count"] == 6
    snap = compute_portfolio_snapshot(db_path, "u1", portfolio_id=applied["portfolio_id"])
    assert len(snap["holdings"]) == 6
    assert abs(snap["summary"]["total_value_eur"] - 20_000.0) < 10.0


def test_register_builder_criterion_is_extensible(tmp_path: Path) -> None:
    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)
    _seed_builder_universe(db_path)

    initial_len = len(BUILDER_CRITERIA_REGISTRY)
    try:
        register_builder_criterion(
            CriterionSpec(
                id="custom_test_alpha",
                label="Critère Test Extensible",
                category="qualite_moat",
                description="Critère ajouté dynamiquement.",
                evaluate=lambda r: (99.0, "Alpha+") if r.get("symbol") == "SONY.T" else (20.0, None),
            )
        )
        cat = get_builder_catalog(db_path, "u1")
        assert any(c["id"] == "custom_test_alpha" for c in cat["criteria"])
    finally:
        BUILDER_CRITERIA_REGISTRY[:] = [c for c in BUILDER_CRITERIA_REGISTRY if c.id != "custom_test_alpha"]
        assert len(BUILDER_CRITERIA_REGISTRY) == initial_len


def test_expand_existing_fills_missing_sectors_and_simulates_before_after(tmp_path: Path) -> None:
    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)
    _seed_builder_universe(db_path)

    # Portefeuille existant : 10 000 € investis 100 % en Technologie (ASML.AS) + 10 000 € de liquidités
    pocket = create_user_portfolio(db_path, "u2", name="CTO Principal", account_type="cto", cash_balance=10_000.0)
    pid = pocket["id"]
    add_portfolio_holding(db_path, "u2", pid, symbol="ASML.AS", quantity=14.2857, avg_cost=650.0)

    res = generate_custom_portfolio(
        db_path,
        "u2",
        portfolio_id=pid,
        expand_existing=True,
        exclude_held=True,
        total_capital_eur=10_000.0,
        target_lines=4,
        max_per_sector=2,
        sector_weights={"Technology": 50.0, "Healthcare": 25.0, "Energy": 25.0},
        zone_weights={"eurozone": 60.0, "north_america": 40.0},
        criteria_weights={"high_safe_dividend": 3.0, "undervalued_mos": 2.0},
    )

    assert res["expand_existing"] is True
    # Comme Technology pèse déjà 10 000 € sur un total cible de 20 000 € (soit déjà 50 %),
    # les nouveaux achats doivent combler Healthcare et Energy plutôt que racheter de la Tech !
    bought_sectors = {ln["sector_id"] for ln in res["lines"]}
    assert "Technology" not in bought_sectors
    assert "Healthcare" in bought_sectors
    assert "Energy" in bought_sectors

    sim = res["before_after_simulation"]
    assert sim["annual_dividend_after_eur"] > sim["annual_dividend_before_eur"]
    assert len(sim["sector_breakdown_after"]) >= 3


def test_dividend_profile_aristocrats_filter(tmp_path: Path) -> None:
    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)
    _seed_builder_universe(db_path)

    res = generate_custom_portfolio(
        db_path,
        "u3",
        total_capital_eur=9_000.0,
        target_lines=3,
        dividend_profile="aristocrats",
        min_safety_score=80.0,
        sector_weights={"Healthcare": 60.0, "Energy": 40.0},
        zone_weights={"north_america": 70.0, "europe_ex_euro": 30.0},
    )
    picked = {ln["symbol"] for ln in res["lines"]}
    assert picked <= {"JNJ.US", "CVX.US", "NOVN.SW"}
    assert len(picked) == 3


def test_quality_scores_europe_shorthand_dividend_policy_and_preview_count(tmp_path: Path) -> None:
    from app.finance_portfolio_builder import preview_builder_universe_count

    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)
    _seed_builder_universe(db_path)

    # Enrichir l'univers avec ih_score, piotroski_f varié et scores_json (Uncle, Quality, Health)
    with_scores = [
        ("SAN.PA", 7.0, 8.0, 74.0, 72.0, 78.0, 68.0),
        ("NOVN.SW", 7.5, 8.0, 78.0, 80.0, 82.0, 65.0),
        ("JNJ.US", 8.0, 8.0, 81.0, 84.0, 86.0, 62.0),
        ("EXP_HC.US", 2.0, 3.0, 28.0, 25.0, 30.0, 15.0),
        ("ASML.AS", 8.5, 9.0, 85.0, 92.0, 88.0, 58.0),
        ("MSFT.US", 8.5, 9.0, 86.0, 94.0, 90.0, 55.0),
        ("SAP.DE", 6.5, 7.0, 70.0, 76.0, 74.0, 52.0),
        ("DG.PA", 6.0, 7.0, 68.0, 66.0, 64.0, 72.0),
        ("ABBN.SW", 7.0, 7.0, 73.0, 78.0, 75.0, 60.0),
        ("CAT.US", 6.5, 7.0, 71.0, 75.0, 70.0, 63.0),
        ("TTE.PA", 6.0, 8.0, 72.0, 65.0, 72.0, 84.0),
        ("CVX.US", 5.5, 7.0, 66.0, 62.0, 74.0, 76.0),
        ("SONY.T", 6.0, 7.0, 69.0, 70.0, 71.0, 68.0),
    ]
    from app.finance_warehouse import _connect

    with _connect(db_path) as conn:
        for sym, ih, pio, us, qual, fh, val in with_scores:
            conn.execute(
                "UPDATE finance_screener_snapshots SET ih_score = ?, piotroski_f = ?, scores_json = ? WHERE symbol = ?",
                (
                    ih,
                    pio,
                    json.dumps(
                        {
                            "uncle_stock_score": us,
                            "quality_score": qual,
                            "financial_health_score": fh,
                            "value_score": val,
                        }
                    ),
                    sym,
                ),
            )
        conn.commit()

    # 1. Preview count : filtres qualité stricts (Uncle >= 70, IH >= 6.5, Piotroski >= 7)
    cnt = preview_builder_universe_count(
        db_path,
        "u4",
        min_uncle_score=70.0,
        min_ih_score=6.5,
        min_piotroski_f=7.0,
    )
    assert cnt["eligible_count"] == 8
    assert cnt["by_simple_zone"]["europe"] == cnt["by_zone"]["eurozone"] + cnt["by_zone"]["europe_ex_euro"]
    assert cnt["by_simple_zone"]["europe"] >= 4

    # 2. Génération avec raccourci "europe": 60%, "north_america": 40% + filtres qualité + dividendes visés
    res = generate_custom_portfolio(
        db_path,
        "u4",
        total_capital_eur=10_000.0,
        target_lines=4,
        max_single_stock_pct=40.0,
        zone_weights={"europe": 60.0, "north_america": 40.0},
        sector_weights={"Healthcare": 50.0, "Technology": 50.0},
        criteria_weights={"uncle_stock_score": 3.0, "ih_score": 2.0},
        min_uncle_score=70.0,
        min_ih_score=6.5,
        min_piotroski_f=7.0,
        dividend_policy="dividend",
        target_dividend_yield_pct=3.5,
    )
    assert res["summary"]["lines_count"] == 4
    assert res["summary"]["weighted_uncle_score"] is not None and res["summary"]["weighted_uncle_score"] >= 70.0
    assert res["summary"]["weighted_ih_score"] is not None and res["summary"]["weighted_ih_score"] >= 6.5
    assert res["summary"]["weighted_piotroski_f"] is not None and res["summary"]["weighted_piotroski_f"] >= 7.0
    assert res["summary"]["target_dividend_yield_pct"] == 3.5
    for ln in res["lines"]:
        assert ln["uncle_stock_score"] is not None and ln["uncle_stock_score"] >= 70.0
        assert ln["ih_score"] is not None and ln["ih_score"] >= 6.5
        assert ln["piotroski_f"] is not None and ln["piotroski_f"] >= 7.0
    # Vérifier la part Europe (eurozone + europe_ex_euro) proche de 60%
    eu_pct = sum(
        z["achieved_pct"] for z in res["zone_comparison"] if z["id"] in ("eurozone", "europe_ex_euro")
    )
    assert abs(eu_pct - 60.0) <= 10.0

    # 3. Mode "no_dividend" (rendement <= 1.0%) et exclusion manuelle d'un ticker
    res_nodiv = generate_custom_portfolio(
        db_path,
        "u4",
        total_capital_eur=10_000.0,
        target_lines=2,
        dividend_policy="no_dividend",
        exclude_symbols=["EXP_HC.US"],
    )
    assert res_nodiv["summary"]["lines_count"] == 2
    assert all(ln["dividend_yield_pct"] <= 1.0 for ln in res_nodiv["lines"])
    assert all(ln["symbol"] != "EXP_HC.US" for ln in res_nodiv["lines"])
