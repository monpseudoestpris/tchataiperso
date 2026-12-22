"""Tests unitaires offline pour la Heatmap Sectorielle et la Vue Marchés (Indices & Matières Premières)."""

from __future__ import annotations

import datetime
from pathlib import Path

import pytest

from app.finance_markets_overview import get_markets_overview
from app.finance_sectors import aggregate_returns, canonicalize_sector, get_sector_heatmap
from app.finance_warehouse import _connect, init_warehouse, upsert_eod_bars


def _seed_screener_rows(db_path: Path) -> None:
    init_warehouse(db_path)
    rows = [
        # Energy (2 actions US + 1 action France CAC40)
        ("XOM.US", "stock", "Exxon Mobil", "US", "USA", "us", "USD", "Energy", "Oil & Gas Integrated", "mega", "SP500", 500e9, 120.0, 2.5, 4.0, 8.0, 12.0, 15.0, 20.0),
        ("CVX.US", "stock", "Chevron", "US", "USA", "us", "USD", "Energy", "Oil & Gas Integrated", "mega", "SP500", 300e9, 160.0, 1.5, 2.0, 4.0, 6.0, 9.0, 10.0),
        ("TTE.PA", "stock", "TotalEnergies", "PA", "France", "europe", "EUR", "energie", "Oil & Gas Integrated", "large", "CAC40,EUROSTOXX50", 150e9, 62.0, -1.0, 1.0, 3.0, 5.0, 7.0, 8.0),
        # Technology (1 méga-cap + 1 petite-cap outlier)
        ("AAPL.US", "stock", "Apple", "US", "USA", "us", "USD", "Information Technology", "Consumer Electronics", "mega", "SP500,NASDAQ100", 3000e9, 230.0, 0.5, 1.5, 5.0, 10.0, 18.0, 30.0),
        ("TINY.US", "stock", "Tiny Tech", "US", "USA", "us", "USD", "Technology", "Software", "small", "", 0.5e9, 4.0, -15.0, -20.0, -40.0, -50.0, -60.0, -70.0),
        # ETF ignoré car asset_type != 'stock'
        ("XLK.US", "etf", "Tech ETF", "US", "USA", "us", "USD", "Technology", "ETF", "large", "", 50e9, 200.0, 50.0, 50.0, 50.0, 50.0, 50.0, 50.0),
    ]
    with _connect(db_path) as conn:
        conn.executemany(
            """
            INSERT INTO finance_screener_snapshots (
                symbol, asset_type, name, exchange, country, market_zone, currency,
                sector, industry, cap_category, indices_csv, market_cap, price,
                change_1d_pct, change_1w_pct, change_1m_pct, change_3m_pct,
                change_ytd_pct, change_1y_pct, computed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '2026-12-05T10:00:00Z')
            """,
            rows,
        )


def test_aggregate_returns_modes() -> None:
    pairs = [(10.0, 900.0), (-20.0, 100.0)]
    # Pondérée par cap : (10*900 + (-20)*100) / 1000 = 7.0
    assert aggregate_returns(pairs, mode="cap_weighted") == 7.0
    # Médiane : -5.0
    assert aggregate_returns(pairs, mode="median") == -5.0
    # Moyenne simple (n < 10) : -5.0
    assert aggregate_returns(pairs, mode="trimmed_mean") == -5.0

    # Trimmed mean sur >= 10 valeurs amortit un outlier extrême
    noisy = [(2.0, None)] * 10 + [(500.0, None), (-90.0, None)]
    assert aggregate_returns(noisy, mode="trimmed_mean") == 2.0


def test_canonicalize_sector_aliases() -> None:
    assert canonicalize_sector("Information Technology") == "Technology"
    assert canonicalize_sector("energie") == "Energy"
    assert canonicalize_sector("santé") == "Healthcare"
    assert canonicalize_sector("") == ""


def test_sector_heatmap_aggregates_scopes_and_industries(tmp_path: Path) -> None:
    db_path = tmp_path / "finance_warehouse.db"
    _seed_screener_rows(db_path)

    res = get_sector_heatmap(db_path, mode="cap_weighted", scope="all", sort_horizon="1m")
    assert res["total_stocks"] == 5  # ETF exclu
    assert res["sector_count"] == 2

    by_sec = {s["sector"]: s for s in res["sectors"]}
    assert "Energy" in by_sec
    assert "Technology" in by_sec

    # Energy réunit XOM + CVX + TTE (alias 'energie' normalisé)
    energy = by_sec["Energy"]
    assert energy["label_fr"] == "Énergie"
    assert energy["stock_count"] == 3
    assert energy["breadth_1m_pct"] == 100.0
    assert len(energy["industries"]) == 1
    assert len(energy["top_stocks"]) == 3

    # En mode cap_weighted, Apple (3000B, +5%) domine largement Tiny Tech (0.5B, -40%)
    tech = by_sec["Technology"]
    assert tech["perf_1m"] is not None
    assert tech["perf_1m"] > 4.5

    # Filtre CAC40 : ne garde que TotalEnergies
    cac = get_sector_heatmap(db_path, mode="median", scope="CAC40")
    assert cac["total_stocks"] == 1
    assert cac["sectors"][0]["sector"] == "Energy"
    assert cac["sectors"][0]["perf_1d"] == -1.0


def test_markets_overview_computes_returns_and_sparkline(tmp_path: Path) -> None:
    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)

    # Injecte 260 barres journalières pour CAC 40 (FCHI.INDX) et Or Spot (XAUUSD.FOREX)
    start = datetime.date(2025, 11, 1)
    cac_bars = []
    gold_bars = []
    for i in range(260):
        d = (start + datetime.timedelta(days=i)).isoformat()
        cac_bars.append({"date": d, "open": 7000 + i * 2.0, "high": 7010 + i * 2.0, "low": 6990 + i * 2.0, "close": 7000 + i * 2.0, "adjusted_close": 7000 + i * 2.0, "volume": 1000})
        gold_bars.append({"date": d, "open": 2500 + i * 1.5, "high": 2510 + i * 1.5, "low": 2495 + i * 1.5, "close": 2500 + i * 1.5, "adjusted_close": 2500 + i * 1.5, "volume": 500})

    upsert_eod_bars(db_path, "FCHI.INDX", cac_bars, "eodhd")
    upsert_eod_bars(db_path, "XAUUSD.FOREX", gold_bars, "eodhd")

    overview = get_markets_overview(db_path, include_minor_indices=False)
    assert overview["indices_count"] == 9
    assert overview["indices_with_data"] == 1
    assert overview["commodities_count"] >= 10
    assert overview["commodities_with_data"] == 1

    cac = next(it for it in overview["indices"] if it["code"] == "CAC40")
    assert cac["has_data"] is True
    assert cac["price"] == pytest.approx(7000 + 259 * 2.0)
    assert cac["perf_1d"] is not None and cac["perf_1d"] > 0
    assert cac["perf_1m"] is not None and cac["perf_1m"] > 0
    assert len(cac["sparkline_3m"]) == 63

    gold = next(it for it in overview["commodities"] if it["code"] == "GOLD_USD")
    assert gold["has_data"] is True
    assert gold["category"] == "precious_metals"
    assert len(gold["sparkline_3m"]) == 63

    # Avec indices secondaires activés
    overview_all = get_markets_overview(db_path, include_minor_indices=True)
    assert overview_all["indices_count"] > overview["indices_count"]


def test_sector_heatmap_and_markets_overview_persist_offline_cache(tmp_path: Path) -> None:
    """Les snapshots Secteurs & Marchés survivent même si la base screener est vidée ou les quotes ont > 24 h."""
    import time

    from app.finance_warehouse import save_snapshot

    db_path = tmp_path / "finance_warehouse.db"
    _seed_screener_rows(db_path)

    # 1. Secteurs : calcule puis persiste le snapshot local ; si la table screener est vide, restitue le cache.
    first = get_sector_heatmap(db_path, mode="cap_weighted", scope="all", sort_horizon="1m")
    assert first["sector_count"] == 2
    with _connect(db_path) as conn:
        conn.execute("DELETE FROM finance_screener_snapshots")
    restored = get_sector_heatmap(db_path, mode="cap_weighted", scope="all", sort_horizon="1y")
    assert restored["sector_count"] == 2
    assert restored["total_stocks"] == 5
    assert restored["sort_horizon"] == "1y"

    # 2. Marchés : une cotation index_quote ou commodity_quote vieille de 72 h reste lue hors-ligne.
    save_snapshot(
        db_path,
        "FCHI.INDX",
        "EODHD",
        "index_quote",
        None,
        {"last_price": 7654.32, "change_pct": 0.85, "as_of": "2026-12-18"},
    )
    save_snapshot(
        db_path,
        "XAUUSD.FOREX",
        "EODHD",
        "commodity_quote",
        None,
        {"last_price": 2712.5, "change_pct": 1.12, "as_of": "2026-12-18"},
    )
    stale_ts = time.time() - 72 * 3600.0
    with _connect(db_path) as conn:
        conn.execute(
            "UPDATE finance_raw_snapshots SET fetched_at = ? WHERE payload_type IN ('index_quote', 'commodity_quote')",
            (stale_ts,),
        )

    overview = get_markets_overview(db_path, include_minor_indices=False)
    cac = next(it for it in overview["indices"] if it["code"] == "CAC40")
    gold = next(it for it in overview["commodities"] if it["code"] == "GOLD_USD")
    assert cac["has_data"] is True
    assert cac["price"] == pytest.approx(7654.32)
    assert cac["perf_1d"] == pytest.approx(0.85)
    assert gold["has_data"] is True
    assert gold["price"] == pytest.approx(2712.5)
    assert gold["perf_1d"] == pytest.approx(1.12)
