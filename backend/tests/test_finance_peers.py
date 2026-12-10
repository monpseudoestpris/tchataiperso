"""Tests unitaires et API pour le moteur de concurrents & pairs sectoriels (`finance_peers`)."""

from __future__ import annotations

import json
from pathlib import Path

from app.config import Settings
from app.finance_peers import (
    canonicalize_peer_sector,
    compute_median,
    get_stock_peers,
    normalize_company_dedup_key,
)
from app.finance_warehouse import (
    _connect,
    init_warehouse,
    save_snapshot,
    upsert_instrument,
    upsert_screener_snapshots,
)


def _seed_stock(
    db_path: Path,
    symbol: str,
    name: str,
    *,
    sector: str = "Technology",
    industry: str = "Semiconductors",
    country: str = "USA",
    market_zone: str = "us",
    exchange: str = "US",
    currency: str = "USD",
    market_cap: float | None = 100e9,
    pe_ttm: float | None = 25.0,
    ev_ebitda: float | None = 18.0,
    op_margin_pct: float | None = 30.0,
    roe_pct: float | None = 22.0,
    rev_cagr_3y_pct: float | None = 15.0,
    dividend_yield_pct: float | None = 1.0,
    ih_score: float | None = 15.0,
    change_1y_pct: float | None = 20.0,
    has_fundamentals: int = 1,
    div_safety_score: float | None = None,
) -> None:
    metrics_json = json.dumps({"div_safety_score": div_safety_score} if div_safety_score is not None else {})
    upsert_screener_snapshots(
        db_path,
        [
            {
                "symbol": symbol,
                "eod_ticker": symbol,
                "yahoo_symbol": symbol.split(".")[0],
                "asset_type": "stock",
                "name": name,
                "exchange": exchange,
                "country": country,
                "market_zone": market_zone,
                "currency": currency,
                "sector": sector,
                "industry": industry,
                "market_cap": market_cap,
                "price": 100.0,
                "pe_ttm": pe_ttm,
                "ev_ebitda": ev_ebitda,
                "op_margin_pct": op_margin_pct,
                "roe_pct": roe_pct,
                "rev_cagr_3y_pct": rev_cagr_3y_pct,
                "dividend_yield_pct": dividend_yield_pct,
                "ih_score": ih_score,
                "change_1y_pct": change_1y_pct,
                "has_fundamentals": has_fundamentals,
                "metrics_json": metrics_json,
            }
        ],
    )


def test_pure_helpers_canonicalize_sector_dedup_and_median() -> None:
    assert canonicalize_peer_sector("Information Technology") == "Technology"
    assert canonicalize_peer_sector("Health Care") == "Healthcare"
    assert canonicalize_peer_sector("Consumer Staples") == "Consumer Defensive"
    assert canonicalize_peer_sector("") == ""
    assert canonicalize_peer_sector("Custom Niche") == "Custom Niche"

    assert normalize_company_dedup_key("NVIDIA Corporation", "NVDA.US") == normalize_company_dedup_key(
        "NVIDIA Corp. ADR", "NVD.XETRA"
    )
    assert compute_median([10.0, 30.0, 20.0]) == 20.0
    assert compute_median([10.0, 20.0, 30.0, 40.0]) == 25.0
    assert compute_median([]) is None


def test_get_stock_peers_auto_prioritizes_industry_and_completes_with_sector(tmp_path: Path) -> None:
    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)

    # Cible : NVIDIA
    _seed_stock(
        db_path,
        "NVDA.US",
        "NVIDIA Corporation",
        sector="Technology",
        industry="Semiconductors",
        market_cap=2_500e9,
        pe_ttm=40.0,
        op_margin_pct=55.0,
        rev_cagr_3y_pct=60.0,
        ih_score=18.5,
    )
    # Doublon multi-place de la cible -> doit être exclu
    _seed_stock(
        db_path,
        "NVD.XETRA",
        "NVIDIA Corp.",
        sector="Technology",
        industry="Semiconductors",
        country="Germany",
        market_zone="europe",
        exchange="XETRA",
        market_cap=2_400e9,
    )
    # 2 concurrents directs (même industrie)
    _seed_stock(
        db_path,
        "AMD.US",
        "Advanced Micro Devices Inc.",
        sector="Technology",
        industry="Semiconductors",
        market_cap=250e9,
        pe_ttm=45.0,
        op_margin_pct=20.0,
        rev_cagr_3y_pct=18.0,
        ih_score=14.0,
    )
    _seed_stock(
        db_path,
        "AVGO.US",
        "Broadcom Inc.",
        sector="Information Technology",  # Alias sectoriel
        industry="Semiconductors",
        market_cap=800e9,
        pe_ttm=35.0,
        op_margin_pct=38.0,
        rev_cagr_3y_pct=22.0,
        ih_score=16.0,
    )
    # Doublon multi-place d'un pair (Broadcom sur XETRA sans fondamentaux) -> dédoublonné
    _seed_stock(
        db_path,
        "1YD.XETRA",
        "Broadcom Inc",
        sector="Technology",
        industry="Semiconductors",
        country="Germany",
        market_zone="europe",
        exchange="XETRA",
        market_cap=790e9,
        has_fundamentals=0,
    )
    # Pair même secteur mais industrie différente (alias Information Technology)
    _seed_stock(
        db_path,
        "MSFT.US",
        "Microsoft Corporation",
        sector="Information Technology",
        industry="Software - Infrastructure",
        market_cap=3_000e9,
        pe_ttm=32.0,
        op_margin_pct=44.0,
        rev_cagr_3y_pct=14.0,
        ih_score=17.5,
    )
    # Secteur différent -> ne doit jamais apparaître
    _seed_stock(
        db_path,
        "MC.PA",
        "LVMH Moët Hennessy",
        sector="Consumer Cyclical",
        industry="Luxury Goods",
        country="France",
        market_zone="europe",
        exchange="PA",
        market_cap=350e9,
    )

    res = get_stock_peers(db_path, "NVDA.US", scope="auto", geo="all", limit=10)
    syms = [p["eod_ticker"] for p in res["peers"]]
    assert "NVDA.US" not in syms
    assert "NVD.XETRA" not in syms
    assert "MC.PA" not in syms
    assert "1YD.XETRA" not in syms  # dédoublonné au profit de AVGO.US
    assert syms[:2] == ["AVGO.US", "AMD.US"]  # même industrie en premier, AVGO plus proche en taille
    assert "MSFT.US" in syms  # complété par même secteur car < 5 pairs en industrie
    assert res["scope_used"] == "mixed"
    assert res["counts"]["industry_total"] == 2
    assert res["counts"]["sector_total"] == 3

    # Médiane PER sur [35, 45, 32] = 35.0
    assert res["medians"]["pe_ttm"] == 35.0
    # Positionnement : NVDA op_margin 55% est 1er sur 4
    assert res["positioning"]["profitability"]["op_margin_rank"] == {"rank": 1, "total": 4}
    assert res["positioning"]["valuation"]["verdict"] == "premium"  # 40 vs 35 = +14.3% >= 12%


def test_get_stock_peers_geo_and_industry_filters(tmp_path: Path) -> None:
    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)

    _seed_stock(
        db_path,
        "AI.PA",
        "Air Liquide SA",
        sector="Basic Materials",
        industry="Specialty Chemicals",
        country="France",
        market_zone="europe",
        exchange="PA",
        market_cap=95e9,
    )
    _seed_stock(
        db_path,
        "LIN.US",
        "Linde plc",
        sector="Materials",
        industry="Specialty Chemicals",
        country="USA",
        market_zone="us",
        exchange="US",
        market_cap=210e9,
    )
    _seed_stock(
        db_path,
        "AKE.PA",
        "Arkema SA",
        sector="Basic Materials",
        industry="Specialty Chemicals",
        country="France",
        market_zone="europe",
        exchange="PA",
        market_cap=7e9,
    )
    _seed_stock(
        db_path,
        "BAS.XETRA",
        "BASF SE",
        sector="Basic Materials",
        industry="Chemicals",
        country="Germany",
        market_zone="europe",
        exchange="XETRA",
        market_cap=42e9,
    )

    res_ind = get_stock_peers(db_path, "AI.PA", scope="industry", geo="all")
    assert {p["eod_ticker"] for p in res_ind["peers"]} == {"LIN.US", "AKE.PA"}

    res_zone = get_stock_peers(db_path, "AI.PA", scope="sector", geo="zone")
    assert {p["eod_ticker"] for p in res_zone["peers"]} == {"AKE.PA", "BAS.XETRA"}

    res_country = get_stock_peers(db_path, "AI.PA", scope="sector", geo="country")
    assert [p["eod_ticker"] for p in res_country["peers"]] == ["AKE.PA"]


def test_get_stock_peers_fallback_from_raw_fundamentals_and_instruments(tmp_path: Path) -> None:
    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)

    # Cible absente du screener, uniquement dans le snapshot brut fundamentals EODHD
    save_snapshot(
        db_path,
        "OR.PA",
        "eodhd",
        "fundamentals",
        {"General": {"Name": "L'Oréal S.A.", "Sector": "Consumer Defensive", "Industry": "Household & Personal Products"}},
        {"symbol": "OR.PA"},
    )
    # Pair présent uniquement dans finance_instruments
    upsert_instrument(
        db_path,
        {
            "symbol": "PG.US",
            "eod_ticker": "PG.US",
            "short_name": "Procter & Gamble",
            "long_name": "The Procter & Gamble Company",
            "exchange": "US",
            "country": "USA",
            "currency": "USD",
            "sector": "Consumer Defensive",
            "industry": "Household & Personal Products",
        },
    )

    res = get_stock_peers(db_path, "OR.PA")
    assert res["target"]["canonical_sector"] == "Consumer Defensive"
    assert res["target"]["industry"] == "Household & Personal Products"
    assert [p["eod_ticker"] for p in res["peers"]] == ["PG.US"]

    # Vérifie que l'index additif est bien présent
    with _connect(db_path) as conn:
        idxs = {str(r[0]) for r in conn.execute("SELECT name FROM sqlite_master WHERE type='index'").fetchall()}
    assert "idx_fin_scr_asset_sec_ind" in idxs


def test_finance_peers_api_route_auth_validation_and_payload(tmp_path: Path) -> None:
    from app.finance_warehouse import warehouse_db_path
    from tests.test_api import authenticated_client

    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path / "data",
        finance_data_dir=tmp_path / "finance",
        demo_mode=True,
    )
    with authenticated_client(settings) as client:
        db_path = warehouse_db_path(settings)
        _seed_stock(db_path, "AAPL.US", "Apple Inc.", sector="Technology", industry="Consumer Electronics", market_cap=3_000e9)
        _seed_stock(db_path, "SONY.US", "Sony Group Corp.", sector="Technology", industry="Consumer Electronics", market_cap=110e9)

        # Ticker invalide -> 400
        r_bad = client.get("/api/finance/peers", params={"symbol": "../../etc/passwd"})
        assert r_bad.status_code == 400

        # Requête valide -> 200
        r_ok = client.get("/api/finance/peers", params={"symbol": "AAPL.US", "scope": "auto", "geo": "all"})
        assert r_ok.status_code == 200
        body = r_ok.json()
        assert body["symbol"] == "AAPL.US"
        assert [p["eod_ticker"] for p in body["peers"]] == ["SONY.US"]

        # Déconnexion -> 401
        client.cookies.clear()
        r_unauth = client.get("/api/finance/peers", params={"symbol": "AAPL.US"})
        assert r_unauth.status_code == 401
