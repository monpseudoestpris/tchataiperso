"""Tests unitaires et API pour les 3 Rapports Thématiques Finances (REIT, Holdings, Gérants)."""

from __future__ import annotations

import datetime
import json
from pathlib import Path

import pytest

from app.config import Settings
from app.finance_holdings_report import get_holdings_report
from app.finance_managers_report import (
    get_managers_report,
    is_allowed_sec_url,
    parse_sec_13f_infotable_xml,
)
from app.finance_reit_report import classify_reit_typology, get_reit_report
from app.finance_thematic_common import (
    compute_52w_range_position,
    compute_eod_risk_and_perf_metrics,
    compute_synthetic_credit_rating,
    resolve_dividend_frequency_code,
)
from app.finance_warehouse import (
    _connect,
    init_warehouse,
    save_snapshot,
    upsert_eod_bars_bulk,
    upsert_screener_snapshots,
    warehouse_db_path,
)


def _seed_snapshot(db_path: Path, row: dict) -> None:
    base = {
        "asset_type": "stock",
        "exchange": "US",
        "country": "USA",
        "market_zone": "us",
        "currency": "USD",
        "price": 100.0,
        "market_cap": 50e9,
        "has_fundamentals": 1,
        "metrics_json": "{}",
    }
    base.update(row)
    upsert_screener_snapshots(db_path, [base])


def _make_eod_series(days: int, start_px: float, daily_ret: float, dip_day: int = 120) -> list[dict]:
    today = datetime.date.today()
    px = start_px
    bars = []
    for i in range(days):
        d = today - datetime.timedelta(days=days - i)
        if d.weekday() >= 5:
            continue
        if i == dip_day:
            px *= 0.88
        else:
            px *= 1.0 + daily_ret
        bars.append({"date": d.isoformat(), "open": px, "high": px * 1.01, "low": px * 0.99, "close": px, "adjusted_close": px, "volume": 1_000_000})
    return bars


def test_thematic_common_pure_helpers() -> None:
    # Cours au milieu exact entre low=80 (+25% vs bas) et high=125 (-20% vs haut) -> (100-80)/(125-80)=44.4%
    pos = compute_52w_range_position(25.0, -20.0)
    assert pos is not None and 44.0 <= pos <= 45.0

    assert resolve_dividend_frequency_code({"div_frequency": 12}, 5.0, "USA") == "M"
    assert resolve_dividend_frequency_code({"div_frequency": 4}, 3.0, "USA") == "T"
    assert resolve_dividend_frequency_code({}, 4.0, "France") == "A"

    credit_reit = compute_synthetic_credit_rating(net_debt_ebitda=3.8, interest_coverage=7.0, ltv_pct=28.0, is_reit=True)
    assert credit_reit["grade"] in ("AA", "A")
    assert credit_reit["is_estimated"] is True

    bars = [(b["date"], b["adjusted_close"]) for b in _make_eod_series(900, 100.0, 0.0005)]
    risk = compute_eod_risk_and_perf_metrics(bars)
    assert risk["semi_vol_pct"] is not None and risk["semi_vol_pct"] > 0
    assert risk["ulcer_index_pct"] is not None and risk["ulcer_index_pct"] > 0
    assert risk["max_drawdown_pct"] is not None and risk["max_drawdown_pct"] < 0
    assert risk["sortino_ratio"] is not None
    assert risk["martin_ratio"] is not None
    assert risk["efficiency_score"] is not None


def test_reit_report_typologies_filters_and_five_pillars(tmp_path: Path) -> None:
    db_path = tmp_path / "finance.db"
    init_warehouse(db_path)

    assert classify_reit_typology("REIT - Industrial", "Prologis") == "industrial"
    assert classify_reit_typology("Self-Storage", "Public Storage") == "storage"

    _seed_snapshot(
        db_path,
        {
            "symbol": "PLD.US",
            "eod_ticker": "PLD.US",
            "name": "Prologis",
            "sector": "Real Estate",
            "industry": "REIT - Industrial",
            "market_cap": 110e9,
            "price": 120.0,
            "analyst_upside_pct": 15.0,
            "dist_52w_low_pct": 20.0,
            "dist_52w_high_pct": -10.0,
            "dividend_yield_pct": 3.4,
            "ev_ebitda": 22.5,
            "op_margin_pct": 42.0,
            "rev_cagr_3y_pct": 11.0,
            "net_debt_ebitda": 4.2,
            "metrics_json": json.dumps({"div_frequency": 4, "div_safety_score": 84.0}),
        },
    )
    _seed_snapshot(
        db_path,
        {
            "symbol": "URW.PA",
            "eod_ticker": "URW.PA",
            "name": "Unibail-Rodamco-Westfield",
            "exchange": "PA",
            "country": "France",
            "market_zone": "europe",
            "currency": "EUR",
            "sector": "Real Estate",
            "industry": "REIT - Retail",
            "market_cap": 11e9,
            "dividend_yield_pct": 4.8,
            "ev_ebitda": 15.0,
            "metrics_json": json.dumps({"div_frequency": 1, "div_safety_score": 52.0}),
        },
    )

    rep_all = get_reit_report(db_path)
    assert rep_all["total_universe"] == 2
    pld = next(i for i in rep_all["items"] if i["eod_ticker"] == "PLD.US")
    assert pld["typology"] == "industrial"
    assert pld["div_frequency"] == "T"
    assert pld["target_price"] == 138.0
    assert pld["pillars"]["business_model"] == "strong"

    rep_eu = get_reit_report(db_path, geo="europe")
    assert [i["eod_ticker"] for i in rep_eu["items"]] == ["URW.PA"]


def test_holdings_report_computes_risk_and_world_benchmark(tmp_path: Path) -> None:
    db_path = tmp_path / "finance.db"
    init_warehouse(db_path)

    _seed_snapshot(
        db_path,
        {
            "symbol": "BRK-B.US",
            "eod_ticker": "BRK-B.US",
            "name": "Berkshire Hathaway",
            "sector": "Financial Services",
            "industry": "Insurance - Diversified",
            "market_cap": 950e9,
            "pb_ratio": 1.45,
            "pe_ttm": 21.0,
            "metrics_json": json.dumps({"insiders_pct": 15.0}),
        },
    )
    _seed_snapshot(
        db_path,
        {
            "symbol": "INVE-B.ST",
            "eod_ticker": "INVE-B.ST",
            "name": "Investor AB",
            "exchange": "ST",
            "country": "Sweden",
            "market_zone": "europe",
            "currency": "SEK",
            "sector": "Financial Services",
            "industry": "Asset Management",
            "market_cap": 90e9,
            "pb_ratio": 1.15,
            "pe_ttm": 9.8,
        },
    )

    bulk_items: list[tuple[str, dict]] = []
    for sym, px0, ret in (("BRK-B.US", 250.0, 0.00055), ("INVE-B.ST", 180.0, 0.00035), ("URTH.US", 100.0, 0.00040)):
        for bar in _make_eod_series(1200, px0, ret):
            bulk_items.append((sym, bar))
    upsert_eod_bars_bulk(db_path, bulk_items, "eodhd")

    rep = get_holdings_report(db_path)
    assert rep["total_universe"] == 2
    assert rep["benchmark"]["source"] == "etf_world"
    assert rep["benchmark"]["symbol"] == "URTH.US"
    brk = next(i for i in rep["items"] if i["eod_ticker"] == "BRK-B.US")
    assert brk["anchor_shareholder"] == "Warren Buffett"
    assert brk["sortino_ratio"] is not None
    assert brk["martin_ratio"] is not None
    assert brk["ulcer_index_pct"] is not None


def test_sec_13f_xml_parser_security_and_managers_report(tmp_path: Path) -> None:
    # Allowlist SSRF stricte
    assert is_allowed_sec_url("https://data.sec.gov/submissions/CIK0001067983.json") is True
    assert is_allowed_sec_url("http://data.sec.gov/submissions/CIK0001067983.json") is False
    assert is_allowed_sec_url("https://127.0.0.1/submissions/x.json") is False
    assert is_allowed_sec_url("https://evil.example/data.sec.gov") is False

    # Rejet XXE / DOCTYPE
    with pytest.raises(ValueError, match="DOCTYPE"):
        parse_sec_13f_infotable_xml(b'<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><root/>')

    sample_xml = b"""<?xml version="1.0" encoding="UTF-8"?>
    <informationTable xmlns="http://www.sec.gov/edgar/document/thirteenf/informationtable">
      <infoTable>
        <nameOfIssuer>MICROSOFT CORP</nameOfIssuer>
        <cusip>594918104</cusip>
        <value>600000</value>
        <shrsOrPrnAmt><sshPrnAmt>1500</sshPrnAmt></shrsOrPrnAmt>
      </infoTable>
      <infoTable>
        <nameOfIssuer>APPLE INC</nameOfIssuer>
        <cusip>037833100</cusip>
        <value>400000</value>
        <shrsOrPrnAmt><sshPrnAmt>2000</sshPrnAmt></shrsOrPrnAmt>
      </infoTable>
      <infoTable>
        <nameOfIssuer>TESLA INC</nameOfIssuer>
        <cusip>88160R101</cusip>
        <value>500000</value>
        <putCall>Put</putCall>
      </infoTable>
    </informationTable>
    """
    parsed = parse_sec_13f_infotable_xml(sample_xml)
    assert len(parsed) == 2  # option Put exclue
    assert parsed[0]["issuer_name"] == "MICROSOFT CORP"
    assert parsed[0]["weight_pct"] == 60.0
    assert parsed[0]["position_rank"] == 1
    assert parsed[1]["weight_pct"] == 40.0

    # Test repli local Holders.Funds puis table 13F
    db_path = tmp_path / "finance.db"
    init_warehouse(db_path)
    _seed_snapshot(db_path, {"symbol": "MSFT.US", "eod_ticker": "MSFT.US", "name": "Microsoft", "sector": "Technology"})
    save_snapshot(
        db_path,
        "MSFT.US",
        "eodhd",
        "fundamentals",
        {
            "General": {"Name": "Microsoft Corporation"},
            "Holders": {
                "Funds": {
                    "0": {"name": "Vanguard 500", "totalAssets": 6.5, "date": "2026-09-30"},
                    "1": {"name": "Fidelity Contrafund", "totalAssets": 5.2, "date": "2026-09-30"},
                }
            },
        },
        {"symbol": "MSFT.US"},
    )

    rep_local = get_managers_report(db_path, top_n=10)
    assert rep_local["source"] == "local_holders"
    assert rep_local["items"][0]["eod_ticker"] == "MSFT.US"
    assert rep_local["items"][0]["funds_count"] == 2

    # Injection directe dans finance_manager_13f_holdings -> bascule sur sec_13f
    with _connect(db_path) as conn:
        conn.execute(
            """
            INSERT INTO finance_manager_13f_holdings
            (manager_cik, manager_name, manager_style, filing_date, report_period, cusip, symbol, issuer_name, value_usd, shares, weight_pct, position_rank, synced_at)
            VALUES ('0001569205', 'Fundsmith', 'Quality', '2026-11-14', '2026-09-30', '594918104', 'MSFT.US', 'MICROSOFT CORP', 600000, 1500, 9.5, 1, '2026-12-04T10:00:00Z')
            """
        )
        conn.commit()
    rep_13f = get_managers_report(db_path, top_n=5)
    assert rep_13f["source"] == "sec_13f"
    assert rep_13f["items"][0]["eod_ticker"] == "MSFT.US"
    assert rep_13f["items"][0]["cumulative_weight_pct"] == 9.5


def test_thematic_reports_rest_routes_auth_and_payloads(tmp_path: Path) -> None:
    from tests.test_api import authenticated_client

    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path / "data",
        finance_data_dir=tmp_path / "finance",
        demo_mode=True,
    )
    with authenticated_client(settings) as client:
        db_path = warehouse_db_path(settings)
        _seed_snapshot(db_path, {"symbol": "PLD.US", "eod_ticker": "PLD.US", "name": "Prologis", "sector": "Real Estate"})
        _seed_snapshot(db_path, {"symbol": "BRK-B.US", "eod_ticker": "BRK-B.US", "name": "Berkshire Hathaway", "sector": "Financial Services"})

        assert client.get("/api/finance/thematic/reits").status_code == 200
        assert client.get("/api/finance/thematic/holdings").status_code == 200
        assert client.get("/api/finance/thematic/managers").status_code == 200
        r_sync = client.post("/api/finance/thematic/managers/sync-13f", json={"max_managers": 5})
        assert r_sync.status_code == 200
        assert r_sync.json()["reason"] == "demo_mode"

        client.cookies.clear()
        assert client.get("/api/finance/thematic/reits").status_code == 401
