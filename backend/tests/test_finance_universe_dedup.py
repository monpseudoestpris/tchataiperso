"""Tests unitaires et d'intégration du dédoublonnage d'univers par ISIN, listing primaire & exclusion ADR/OTC."""

from __future__ import annotations

from pathlib import Path

from app.config import Settings
from app.finance_screener import query_screener
from app.finance_sectors import get_sector_heatmap
from app.finance_universe_dedup import (
    ListingCandidate,
    compute_primary_listing_decisions,
    elect_primary_symbol,
    filter_primary_hydration_symbols,
    reconcile_screener_primary_listings,
)
from app.finance_warehouse import (
    replace_exchange_symbols,
    seed_screener_from_exchange_catalogs,
    upsert_screener_snapshots,
    warehouse_db_path,
)


def test_airbus_and_abb_multi_listing_isin_election():
    candidates = [
        ListingCandidate("EADSF.US", "EADSF.US", "US", "NL0000235190", "Airbus Group SE", "USD", "Common Stock"),
        ListingCandidate("0KVV.LSE", "0KVV.LSE", "LSE", "NL0000235190", "Airbus Group SE", "EUR", "Common Stock"),
        ListingCandidate("1AIR.MI", "1AIR.MI", "MI", "NL0000235190", "Airbus SE", "EUR", "Common Stock"),
        ListingCandidate("AIR.XETRA", "AIR.XETRA", "XETRA", "NL0000235190", "Airbus SE", "EUR", "Common Stock", has_fundamentals=True),
        ListingCandidate("AIR.PA", "AIR.PA", "PA", "NL0000235190", "Airbus Group SE", "EUR", "Common Stock", has_fundamentals=True),
        ListingCandidate("ABB.ST", "ABB.ST", "ST", "CH0012221716", "ABB Ltd", "SEK", "Common Stock", has_fundamentals=True),
        ListingCandidate("ABBN.SW", "ABBN.SW", "SW", "CH0012221716", "ABB Ltd", "CHF", "Common Stock", has_fundamentals=True),
    ]
    decisions = compute_primary_listing_decisions(candidates, prefer_hydrated_for_display=True)
    assert decisions["AIR.PA"] is True
    assert decisions["AIR.XETRA"] is False
    assert decisions["1AIR.MI"] is False
    assert decisions["0KVV.LSE"] is False
    assert decisions["EADSF.US"] is False
    assert decisions["ABBN.SW"] is True
    assert decisions["ABB.ST"] is False


def test_preserves_hydrated_listing_until_home_hydrated_but_scheduler_targets_home():
    nordea_group = [
        ListingCandidate("NDA-FI.HE", "NDA-FI.HE", "HE", "FI4000297767", "Nordea Bank Abp", "EUR", "Common Stock", has_fundamentals=False),
        ListingCandidate("NDA-SE.ST", "NDA-SE.ST", "ST", "FI4000297767", "Nordea Bank Abp", "SEK", "Common Stock", has_fundamentals=True),
        ListingCandidate("NDA-DK.CO", "NDA-DK.CO", "CO", "FI4000297767", "Nordea Bank Abp", "DKK", "Common Stock", has_fundamentals=True),
    ]
    # Affichage Screener : conserve 1 seul listing déjà hydraté tant que Helsinki (HE) est vide
    assert elect_primary_symbol(nordea_group, prefer_hydrated_for_display=True) == "NDA-SE.ST"
    # Planificateur EODHD : cible la vraie place domestique FI -> HE
    assert elect_primary_symbol(nordea_group, prefer_hydrated_for_display=False) == "NDA-FI.HE"


def test_excludes_secondary_adrs_and_preferreds_while_keeping_sole_primary_ads():
    candidates = [
        # ADR US avec ISIN dépositaire US distinct de l'ISIN allemand d'Adidas
        ListingCandidate("ADDYY.US", "ADDYY.US", "US", "US00687A1079", "Adidas AG ADR", "USD", "Common Stock"),
        # Action préférentielle
        ListingCandidate("PREF.US", "PREF.US", "US", "US1111111111", "Bank Corp", "USD", "Preferred Stock"),
        # ADS primaire unique sur NASDAQ (ex. Arm Holdings), y compris sur le chemin rapide sans décompression zlib
        ListingCandidate(
            "ARM.US",
            "ARM.US",
            "US",
            "US0420682058",
            "Arm Holdings plc American Depositary Shares",
            "USD",
            "Common Stock",
            eodhd_primary_ticker="",
            has_fundamentals=True,
        ),
    ]
    decisions = compute_primary_listing_decisions(candidates)
    assert decisions["ADDYY.US"] is False
    assert decisions["PREF.US"] is False
    assert decisions["ARM.US"] is True


def test_excludes_cdrs_ny_registry_shares_empty_isin_otc_and_disguised_preferreds():
    candidates = [
        # CDR canadiens (CAD Hedged) : jamais listing primaire
        ListingCandidate("GOOG.TO", "GOOG.TO", "TO", "CA02080G1028", "Alphabet CDR (CAD Hedged)", "CAD", "Common Stock"),
        ListingCandidate("LVMH.TO", "LVMH.TO", "TO", "CA50244C1095", "LVMH CDR (CAD Hedged)", "CAD", "Common Stock"),
        # ASML New York Registry Shares face au listing domestique Amsterdam
        ListingCandidate("ASML.AS", "ASML.AS", "AS", "NL0010273215", "ASML Holding NV", "EUR", "Common Stock", has_fundamentals=True),
        ListingCandidate("ASML.US", "ASML.US", "US", "USN070592100", "ASML Holding NV New York Registry Shares", "USD", "Common Stock", has_fundamentals=True),
        # Ligne secondaire nordique en SEK d'une société finlandaise
        ListingCandidate("SAMPO.HE", "SAMPO.HE", "HE", "FI4000552500", "Sampo Oyj", "EUR", "Common Stock", has_fundamentals=True),
        ListingCandidate("SAMPO-SEK.ST", "SAMPO-SEK.ST", "ST", "FI4000552500", "Sampo Oyj", "SEK", "Common Stock"),
        # Préférentielles déguisées en Common Stock chez EODHD vs vraie action allemande Vorzugsaktie (vz.)
        ListingCandidate("HEIM-PREF.ST", "HEIM-PREF.ST", "ST", "SE0009999999", "Heimstaden Pref", "SEK", "Common Stock"),
        ListingCandidate("OBDU-PREF-B.ST", "OBDU-PREF-B.ST", "ST", "SE0008888888", "Obducat AB ser. B", "SEK", "Common Stock"),
        ListingCandidate("LLPC.LSE", "LLPC.LSE", "LSE", "GB0005220007", "9.25% NON-CUM IRR PREF", "GBX", "Common Stock"),
        ListingCandidate("PAH3.XETRA", "PAH3.XETRA", "XETRA", "DE000PAH0038", "Porsche Automobil Holding SE vz.", "EUR", "Common Stock", has_fundamentals=True),
        # OTC US 5 lettres *F.US avec ISIN vide dans le catalogue EODHD
        ListingCandidate("NOKBF.US", "NOKBF.US", "US", "", "Nokia Oyj", "USD", "Common Stock"),
    ]
    decisions = compute_primary_listing_decisions(candidates)
    assert decisions["GOOG.TO"] is False
    assert decisions["LVMH.TO"] is False
    assert decisions["ASML.AS"] is True
    assert decisions["ASML.US"] is False
    assert decisions["SAMPO.HE"] is True
    assert decisions["SAMPO-SEK.ST"] is False
    assert decisions["HEIM-PREF.ST"] is False
    assert decisions["OBDU-PREF-B.ST"] is False
    assert decisions["LLPC.LSE"] is False
    assert decisions["PAH3.XETRA"] is True
    assert decisions["NOKBF.US"] is False


def test_end_to_end_screener_heatmap_watchlist_and_scheduler_dedup(tmp_path: Path):
    settings = Settings(_env_file=None, app_data_dir=tmp_path / "app", finance_data_dir=tmp_path / "fin", demo_mode=True)
    db_path = warehouse_db_path(settings)

    replace_exchange_symbols(
        db_path,
        "PA",
        [
            {"symbol": "AIR", "eod_ticker": "AIR.PA", "isin": "NL0000235190", "name": "Airbus SE", "country": "France", "currency": "EUR", "type": "Common Stock"},
        ],
    )
    replace_exchange_symbols(
        db_path,
        "XETRA",
        [
            {"symbol": "AIR", "eod_ticker": "AIR.XETRA", "isin": "NL0000235190", "name": "Airbus SE", "country": "Germany", "currency": "EUR", "type": "Common Stock"},
            {"symbol": "SAP", "eod_ticker": "SAP.XETRA", "isin": "DE0007164600", "name": "SAP SE", "country": "Germany", "currency": "EUR", "type": "Common Stock"},
        ],
    )
    replace_exchange_symbols(
        db_path,
        "LSE",
        [
            {"symbol": "0KVV", "eod_ticker": "0KVV.LSE", "isin": "NL0000235190", "name": "Airbus SE", "country": "UK", "currency": "EUR", "type": "Common Stock"},
        ],
    )
    replace_exchange_symbols(
        db_path,
        "US",
        [
            {"symbol": "EADSF", "eod_ticker": "EADSF.US", "isin": "NL0000235190", "name": "Airbus Group SE", "country": "USA", "currency": "USD", "type": "Common Stock"},
            {"symbol": "ADDYY", "eod_ticker": "ADDYY.US", "isin": "US00687A1079", "name": "Adidas AG ADR", "country": "USA", "currency": "USD", "type": "Common Stock"},
        ],
    )

    seed_screener_from_exchange_catalogs(db_path)
    upsert_screener_snapshots(
        db_path,
        [
            {"symbol": "AIR.PA", "eod_ticker": "AIR.PA", "name": "Airbus SE", "exchange": "PA", "sector": "Industrials", "price": 155.0, "market_cap": 122e9, "change_1m_pct": 4.0, "bars_count": 250, "has_fundamentals": 1},
            {"symbol": "AIR.XETRA", "eod_ticker": "AIR.XETRA", "name": "Airbus SE", "exchange": "XETRA", "sector": "Industrials", "price": 154.8, "market_cap": 122e9, "change_1m_pct": 4.0, "bars_count": 250, "has_fundamentals": 1},
            {"symbol": "SAP.XETRA", "eod_ticker": "SAP.XETRA", "name": "SAP SE", "exchange": "XETRA", "sector": "Technology", "price": 220.0, "market_cap": 260e9, "change_1m_pct": 6.0, "bars_count": 250, "has_fundamentals": 1},
        ],
    )
    stats = reconcile_screener_primary_listings(db_path)
    assert stats["primary"] == 2  # AIR.PA + SAP.XETRA uniquement
    assert stats["demoted"] == 4  # AIR.XETRA, 0KVV.LSE, EADSF.US, ADDYY.US

    # 1. Screener standard : zéro doublon Airbus, zéro ADR secondaire
    res_all = query_screener(settings, auto_backfill=False)
    syms_all = [it["symbol"] for it in res_all["items"]]
    assert syms_all == ["SAP.XETRA", "AIR.PA"]
    assert res_all["coverage"]["stock_count"] == 2

    # 2. Recherche directe par ticker explicite avec point ou Watchlist personnelle : reste accessible !
    res_direct = query_screener(settings, search="AIR.XETRA", auto_backfill=False)
    assert [it["symbol"] for it in res_direct["items"]] == ["AIR.XETRA"]
    res_wl = query_screener(settings, universe_type="watchlist", watchlist_symbols=["AIR.XETRA"], auto_backfill=False)
    assert [it["symbol"] for it in res_wl["items"]] == ["AIR.XETRA"]

    # 3. Heatmap Secteurs : Industrials ne compte Airbus qu'une seule fois
    hm = get_sector_heatmap(db_path)
    ind_sec = next(s for s in hm["sectors"] if s["sector"] == "Industrials")
    assert ind_sec["stock_count"] == 1

    # 4. File d'hydratation EODHD : n'enrôle que AIR.PA et SAP.XETRA
    hyd = filter_primary_hydration_symbols(db_path, ["AIR.PA", "AIR.XETRA", "0KVV.LSE", "EADSF.US", "ADDYY.US", "SAP.XETRA"])
    assert hyd == ["AIR.PA", "SAP.XETRA"]
