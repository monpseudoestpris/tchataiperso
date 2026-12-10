"""Tests T1a/T1b : Audit Debug Fondamentaux (Admin uniquement) — /api/finance/debug/fundamentals."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from app.config import Settings
from app.finance_debug_metrics import assemble_debug_fundamentals_payload
from app.main import create_app
import app.routers.finance as finance_router

ORIGIN = {"origin": "http://localhost:3001"}


def _sample_dossier() -> dict[str, Any]:
    return {
        "symbol": "AI.PA",
        "currency": "EUR",
        "source_provider": "eodhd",
        "source_label": "EOD Historical Data",
        "warehouse_stats": {
            "bars_count": 2500,
            "facts_count": 140,
            "last_bar_date": "2026-11-28",
            "db_path": "/should/never/leak/finance_warehouse.db",
        },
        "header": {
            "name": "Air Liquide",
            "market_cap": 90_000_000_000.0,
            "beta": 0.72,
            "sector": "Basic Materials",
            "industry": "Specialty Chemicals",
        },
        "capital_valuation": {
            "price": 170.0,
            "market_cap": 90_000_000_000.0,
            "shares_outstanding": 529_411_765.0,
            "float_pct": 98.5,
            "insiders_pct": 0.4,
            "institutions_pct": 52.0,
            "pe_ttm": 24.5,
            "pe_forward": 21.8,
            "peg": 2.1,
            "pb": 3.4,
            "ev_ebitda": 13.8,
            "ev_revenue": 3.7,
            "op_margin_ttm": 19.2,
            "net_margin_ttm": 12.1,
            "gross_margin_ttm": 62.5,
            "roe_ttm": 13.5,
            "roa_ttm": 6.4,
            "rev_growth_q_yoy": 4.2,
            "eps_growth_q_yoy": 8.5,
            "dividend_yield_pct": 1.9,
        },
        "annual_tables": {
            "years": ["2024", "2025"],
            "summary": [
                {"key": "cap_inv", "label": "Capital investi", "format": "amount", "values": [36_000_000_000.0, 38_000_000_000.0]},
                {"key": "tax_rate", "label": "Taux d'imposition", "format": "pct", "values": [24.0, 23.5]},
            ],
            "profitability": [
                {"key": "gross_m", "label": "Marge brute", "format": "pct", "values": [61.0, 62.5]},
                {"key": "ebitda_m", "label": "Marge d'EBITDA", "format": "pct", "values": [27.0, 28.0]},
                {"key": "op_m", "label": "Marge opérationnelle", "format": "pct", "values": [18.5, 19.2]},
                {"key": "net_m", "label": "Marge bénéficiaire", "format": "pct", "values": [11.8, 12.1]},
                {"key": "fcf_m", "label": "Marge de FCF", "format": "pct", "values": [10.0, 10.7]},
                {"key": "roa", "label": "ROA", "format": "pct", "values": [6.1, 6.4]},
                {"key": "roe", "label": "ROE", "format": "pct", "values": [13.0, 13.5]},
                {"key": "roic", "label": "ROIC", "format": "pct", "values": [10.5, 11.1]},
                {"key": "croic", "label": "CROIC", "format": "pct", "values": [7.5, 7.9]},
            ],
            "solvency": [
                {"key": "nd_ebitda", "label": "Dette nette / EBITDA", "format": "x", "values": [1.5, 1.3]},
                {"key": "debt_eq", "label": "Dette / CP", "format": "pct", "values": [55.0, 50.0]},
                {"key": "debt_assets", "label": "Dette / Actifs", "format": "pct", "values": [26.0, 24.5]},
                {"key": "curr_r", "label": "Liquidité générale", "format": "x", "values": [1.1, 1.2]},
                {"key": "quick_r", "label": "Liquidité restreinte", "format": "x", "values": [0.85, 0.92]},
                {"key": "cov_ebit", "label": "Couverture EBIT", "format": "x", "values": [11.0, 12.5]},
                {"key": "cov_ebitda", "label": "Couverture EBITDA", "format": "x", "values": [15.5, 17.5]},
                {"key": "cost_debt", "label": "Coût de la dette", "format": "pct", "values": [3.1, 3.0]},
            ],
            "distribution": [
                {"key": "payout_ni", "label": "Payout RN", "format": "pct", "values": [50.0, 49.0]},
                {"key": "payout_fcf", "label": "Payout FCF", "format": "pct", "values": [56.0, 55.0]},
            ],
            "efficiency": [
                {"key": "dsi", "label": "DSI", "format": "days", "values": [48.0, 45.0]},
                {"key": "dso", "label": "DSO", "format": "days", "values": [52.0, 50.0]},
                {"key": "dpo", "label": "DPO", "format": "days", "values": [65.0, 62.0]},
                {"key": "ccc", "label": "CCC", "format": "days", "values": [35.0, 33.0]},
                {"key": "asset_turn", "label": "Rotation actifs", "format": "x", "values": [0.55, 0.56]},
                {"key": "sga_rev", "label": "SG&A / CA", "format": "pct", "values": [14.0, 13.5]},
            ],
            "ih_score": {"latest_score": 7.5, "quality_label": "Très bonne"},
            "piotroski": {"latest_score": 7},
            "altman": {"latest_score": 3.4, "zone": "Sûre"},
        },
        "statements": {
            "annual": {
                "dates": ["2024-12-31", "2025-12-31"],
                "income": [
                    {"key": "TotalRevenue", "label": "Chiffre d'affaires", "values": [27_000_000_000.0, 28_000_000_000.0]},
                    {"key": "GrossProfit", "label": "Marge brute", "values": [16_470_000_000.0, 17_500_000_000.0]},
                    {"key": "OperatingIncome", "label": "Résultat opérationnel", "values": [4_995_000_000.0, 5_376_000_000.0]},
                    {"key": "EBITDA", "label": "EBITDA", "values": [7_290_000_000.0, 7_840_000_000.0]},
                    {"key": "InterestExpense", "label": "Charges d'intérêts", "values": [-450_000_000.0, -430_000_000.0]},
                    {"key": "NetIncome", "label": "Résultat net", "values": [3_186_000_000.0, 3_388_000_000.0]},
                    {"key": "DilutedEPS", "label": "BPA dilué", "values": [6.02, 6.40]},
                ],
                "balance": [
                    {"key": "TotalAssets", "label": "Actif total", "values": [49_000_000_000.0, 51_000_000_000.0]},
                    {"key": "CurrentAssets", "label": "Actifs courants", "values": [10_500_000_000.0, 11_200_000_000.0]},
                    {"key": "CurrentLiabilities", "label": "Passifs courants", "values": [9_500_000_000.0, 9_333_000_000.0]},
                    {"key": "TotalLiabilitiesNetMinorityInterest", "label": "Passif total", "values": [24_000_000_000.0, 24_500_000_000.0]},
                    {"key": "CashAndCashEquivalents", "label": "Trésorerie", "values": [2_100_000_000.0, 2_300_000_000.0]},
                    {"key": "TotalDebt", "label": "Dette totale", "values": [13_000_000_000.0, 12_500_000_000.0]},
                    {"key": "NetDebt", "label": "Dette nette", "values": [10_900_000_000.0, 10_200_000_000.0]},
                    {"key": "StockholdersEquity", "label": "Capitaux propres", "values": [24_500_000_000.0, 25_500_000_000.0]},
                ],
                "cashflow": [
                    {"key": "OperatingCashFlow", "label": "Flux opérationnel", "values": [6_200_000_000.0, 6_500_000_000.0]},
                    {"key": "CapitalExpenditure", "label": "Capex", "values": [-3_500_000_000.0, -3_500_000_000.0]},
                    {"key": "FreeCashFlow", "label": "Free Cash Flow", "values": [2_700_000_000.0, 3_000_000_000.0]},
                    {"key": "CashDividendsPaid", "label": "Dividendes payés", "values": [-1_600_000_000.0, -1_660_000_000.0]},
                ],
            }
        },
        "uncle_stock_scores": {
            "available": True,
            "items": [
                {
                    "id": "quality_score",
                    "name": "Quality Score",
                    "category": "Qualité",
                    "unit": "score",
                    "available": True,
                    "verified": {
                        "available": True,
                        "final_score": 82.0,
                        "display_value": "82 / 100",
                        "formula": "Moyenne pondérée des critères de qualité",
                        "criteria": [{"id": "roic", "name": "ROIC > 10%", "display_value": "Oui"}],
                    },
                    "documented": {"available": True, "final_score": 80.0, "display_value": "80 / 100"},
                }
            ],
        },
        "intrinsic_valuation": {
            "available": True,
            "cost_of_capital": {
                "risk_free_rate_pct": 3.0,
                "erp_pct": 5.0,
                "beta_clamped": 0.72,
                "cost_of_equity_capm_pct": 6.6,
                "after_tax_cost_of_debt_pct": 2.3,
                "equity_financing_pct": 88.0,
                "debt_financing_pct": 12.0,
                "wacc_raw_pct": 6.1,
                "wacc_floor_pct": 6.5,
                "wacc_pct": 6.5,
            },
            "summary": {"corrected": {"intrinsic_value": 185.0, "margin_of_safety_pct": 8.1}},
            "methods": [
                {
                    "id": "dcf_fcf",
                    "name": "DCF Free Cash Flow",
                    "family": "DCF",
                    "corrected_value": 190.0,
                    "unclestock_value": 182.0,
                    "margin_of_safety_pct": 10.5,
                    "formula": "Somme(FCF_t / (1+WACC)^t) + VT",
                }
            ],
        },
        "uncle_stock_catalog": {
            "years": ["2024", "2025"],
            "items": [
                {
                    "id": "ebit_margin",
                    "name": "EBIT Margin",
                    "category": "Profitability",
                    "unit": "pct",
                    "available": True,
                    "value": 0.192,
                    "values_by_year": [0.185, 0.192],
                    "formula": "EBIT / Revenue",
                    "substitution": "5 376 M / 28 000 M = 19,2 %",
                }
            ],
        },
    }


def _client(tmp_path: Path) -> TestClient:
    settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=True, cors_origins="http://localhost:3001")
    app = create_app(settings)
    from app.auth import hash_password
    from app.models import Base, User

    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        for name in ("admin_user", "member_user"):
            db.add(
                User(
                    username=name,
                    password_hash=hash_password("SuperSecret123!"),
                    is_admin=name == "admin_user",
                    active=True,
                )
            )
        db.commit()
    return TestClient(app)


def _login(client: TestClient, username: str) -> None:
    client.cookies.clear()
    resp = client.post(
        "/api/auth/login",
        json={"username": username, "password": "SuperSecret123!"},
        headers=ORIGIN,
    )
    assert resp.status_code == 200


def test_assemble_debug_fundamentals_categories_and_mismatch():
    dossier = _sample_dossier()
    screener_row = {
        "symbol": "AI.PA",
        "price": 170.0,
        "market_cap": 90_000_000_000.0,
        "pe_ttm": 29.0,  # Écart volontaire vs 24.5 -> mismatch
        "roic_pct": 11.1,
        "computed_at": "2026-11-30T08:00:00Z",
        "metrics_json": {
            "market_cap_eur_m": 90_000.0,
            "ev_ebit": 18.6,
            "fcf_to_ni_pct": 88.5,
        },
        "scores_json": {},
    }
    payload = assemble_debug_fundamentals_payload(dossier, screener_row)

    assert payload["symbol"] == "AI.PA"
    assert payload["currency"] == "EUR"
    assert payload["screener_snapshot_present"] is True
    assert "db_path" not in payload["warehouse_stats"]
    assert payload["warehouse_stats"]["bars_count"] == 2500

    cat_ids = [c["id"] for c in payload["categories"]]
    assert cat_ids == [
        "market_cap_liquidity",
        "valuation",
        "profitability",
        "growth",
        "solvency_cashflow",
        "distribution",
        "scores",
        "intrinsic",
        "catalog_508",
        "raw_statements",
    ]

    val_cat = next(c for c in payload["categories"] if c["id"] == "valuation")
    pe_metric = next(m for m in val_cat["metrics"] if m["metric_id"] == "pe_ttm")
    assert pe_metric["status"] == "mismatch"
    assert pe_metric["screener_value"] == 29.0
    assert pe_metric["screener_delta_pct"] is not None and pe_metric["screener_delta_pct"] > 10.0
    assert pe_metric["formula"]
    assert pe_metric["substitution"]

    prof_cat = next(c for c in payload["categories"] if c["id"] == "profitability")
    roic_metric = next(m for m in prof_cat["metrics"] if m["metric_id"] == "roic")
    assert roic_metric["status"] == "ok"
    assert len(roic_metric["steps"]) >= 3
    assert payload["history_years"] == ["2024", "2025"]
    assert len(roic_metric["history_5y"]) == 2
    assert roic_metric["history_5y"][-1]["year"] == "2025"
    assert roic_metric["history_5y"][-1]["calculation"]

    # Vérifie que le catalogue 508 et les postes bruts sont bien peuplés avec historique 5 ans
    assert payload["summary"]["catalog_508_total"] == 1
    assert payload["summary"]["catalog_508_computed"] == 1
    assert payload["summary"]["mismatch"] >= 1
    raw_cat = next(c for c in payload["categories"] if c["id"] == "raw_statements")
    rev_stmt = next(m for m in raw_cat["metrics"] if m["metric_id"] == "stmt_TotalRevenue")
    assert len(rev_stmt["history_5y"]) == 2
    assert rev_stmt["history_5y"][0]["year"] == "2024"
    assert rev_stmt["history_5y"][0]["calculation"]


def test_debug_fundamentals_endpoint_available_to_all_authenticated_users(tmp_path: Path, monkeypatch):
    client = _client(tmp_path)

    async def fake_build(settings: Settings, symbol: str, *, refresh: bool = False) -> dict[str, Any]:
        return assemble_debug_fundamentals_payload(_sample_dossier(), None)

    monkeypatch.setattr(finance_router, "build_finance_debug_fundamentals", fake_build)

    # 1. Anonyme -> 401
    r_anon = client.get("/api/finance/debug/fundamentals?symbol=AI.PA")
    assert r_anon.status_code == 401

    # 2. Utilisateur membre non-admin -> 200 (accessible à tous les utilisateurs connectés)
    _login(client, "member_user")
    r_member = client.get("/api/finance/debug/fundamentals?symbol=AI.PA")
    assert r_member.status_code == 200
    body_member = r_member.json()
    assert body_member["symbol"] == "AI.PA"
    assert len(body_member["categories"]) == 10
    assert body_member["summary"]["total"] > 40

    # 3. Utilisateur admin -> 200
    _login(client, "admin_user")
    r_admin = client.get("/api/finance/debug/fundamentals?symbol=AI.PA")
    assert r_admin.status_code == 200
    body = r_admin.json()
    assert body["symbol"] == "AI.PA"
    assert len(body["categories"]) == 10
    assert body["summary"]["total"] > 40

    # 4. Ticker invalide -> 400
    r_bad = client.get("/api/finance/debug/fundamentals?symbol=$$INVALID$$")
    assert r_bad.status_code == 400


def test_year_q2_price_reference_picks_early_april_first_trading_day():
    from app.finance_dossier import _year_q2_price_and_date_map

    bars = [
        {"date": "2024-03-28", "close": 190.0, "adjusted_close": 160.0},
        {"date": "2024-04-02", "close": 191.42, "adjusted_close": 164.5},  # 1re séance Calendar Q2 (ajustée split/div)
        {"date": "2024-04-03", "close": 192.0, "adjusted_close": 166.0},
        {"date": "2024-12-31", "close": 155.0, "adjusted_close": 155.0},
        {"date": "2025-02-10", "close": 170.0},  # Pas encore de Q2 -> repli sur dernière séance 2025
    ]
    prices, ref_dates = _year_q2_price_and_date_map(bars)
    assert prices["2024"] == 164.5
    assert ref_dates["2024"] == "2024-04-02"
    assert prices["2025"] == 170.0
    assert ref_dates["2025"] == "2025-02-10"


def test_pct_already_to_dec_avoids_x100_bug_on_small_percentages():
    import pytest
    from app.finance_scores import _pct_already_to_dec as scores_pct
    from app.finance_uncle_stock_catalog import _pct_already_to_dec as cat_pct

    assert scores_pct(1.8) == pytest.approx(0.018)
    assert scores_pct(0.8) == pytest.approx(0.008)
    assert scores_pct(0.0) == 0.0
    assert scores_pct(None) is None
    assert cat_pct(2.3) == pytest.approx(0.023)
    assert cat_pct(0.5) == pytest.approx(0.005)


def test_debug_history_5y_populated_for_uncle_stock_scores_and_derived_metrics():
    dossier = _sample_dossier()
    payload = assemble_debug_fundamentals_payload(dossier, None)

    prof_cat = next(c for c in payload["categories"] if c["id"] == "profitability")
    roe_5y = next(m for m in prof_cat["metrics"] if m["metric_id"] == "roe_5y_avg_pct")
    assert len(roe_5y["history_5y"]) == 2
    assert roe_5y["history_5y"][-1]["raw_value"] is not None

    rule40 = next(m for m in prof_cat["metrics"] if m["metric_id"] == "rule_of_40_pct")
    assert len(rule40["history_5y"]) == 2
    assert rule40["history_5y"][-1]["raw_value"] is not None

    solv_cat = next(c for c in payload["categories"] if c["id"] == "solvency_cashflow")
    ltv = next(m for m in solv_cat["metrics"] if m["metric_id"] == "ltv_pct")
    assert len(ltv["history_5y"]) == 2
    assert ltv["history_5y"][-1]["raw_value"] is not None

    scores_cat = next(c for c in payload["categories"] if c["id"] == "scores")
    us_q = next(m for m in scores_cat["metrics"] if m["metric_id"] == "us_quality_score")
    assert len(us_q["history_5y"]) == 2
    assert any(p["raw_value"] is not None for p in us_q["history_5y"])


def test_debug_months_unit_and_market_cap_eur_m_fallback():
    from app.finance_debug_metrics import _fmt_val

    assert _fmt_val(18.4, "months") == "18.4 mois"

    dossier = _sample_dossier()
    screener_row = {
        "symbol": "AI.PA",
        "price": 170.0,
        "market_cap": 90_000_000_000.0,
        "market_cap_eur": 90_000_000_000.0,
        "metrics_json": {"market_cap_eur": 90_000_000_000.0},
        "scores_json": {},
    }
    payload = assemble_debug_fundamentals_payload(dossier, screener_row)
    mcap_cat = next(c for c in payload["categories"] if c["id"] == "market_cap_liquidity")
    mcap_eur_m = next(m for m in mcap_cat["metrics"] if m["metric_id"] == "market_cap_eur_m")
    assert mcap_eur_m["raw_value"] == 90000.0
    assert mcap_eur_m["screener_value"] == 90000.0
    assert mcap_eur_m["status"] == "ok"


def test_screener_buyback_sign_and_insiders_pct_no_x100():
    from app.finance_screener_metrics import compute_extended_screener_metrics

    eod_fund = {
        "General": {"Code": "TST", "CurrencyCode": "EUR", "Sector": "Industrials"},
        "Highlights": {"MarketCapitalization": 1_000_000_000.0},
        "SharesStats": {"PercentInsiders": 0.85, "PercentInstitutions": 0.6},
    }
    ann_dates = ["2025-12-31"]
    ann_series = {
        "eod_cashflow_netIssuanceOfCommonStock": {"2025-12-31": 50_000_000.0},  # Émission nette -> buyback yield négatif
        "RepurchaseOfCapitalStock": {"2025-12-31": -50_000_000.0},
    }
    metrics = compute_extended_screener_metrics(
        currency="EUR",
        sector="Industrials",
        price=100.0,
        market_cap=1_000_000_000.0,
        dividend_yield_pct=2.0,
        op_margin_pct=15.0,
        roic_pct=12.0,
        piotroski_f=7.0,
        bars=[],
        ann_series=ann_series,
        ann_dates=ann_dates,
        eod_fund=eod_fund,
    )
    assert metrics["insiders_pct"] == 0.85
    assert metrics["institutions_pct"] == 0.6
    assert metrics["buyback_yield_pct"] == -5.0


def test_debug_history_5y_for_intrinsic_valuations_fs_score_and_liquidity():
    dossier = _sample_dossier()
    dossier["annual_tables"]["price_ref_values"] = {"2024": 155.0, "2025": 170.0}
    dossier["annual_tables"]["price_ref_dates"] = {"2024": "2024-04-02", "2025": "2025-04-01"}
    bars = [
        {"date": f"2025-01-{d:02d}", "close": 160.0 + d * 0.5, "adjusted_close": 160.0 + d * 0.5, "volume": 500_000}
        for d in range(1, 26)
    ]
    payload = assemble_debug_fundamentals_payload(dossier, None, bars=bars)

    mcap_cat = next(c for c in payload["categories"] if c["id"] == "market_cap_liquidity")
    turn = next(m for m in mcap_cat["metrics"] if m["metric_id"] == "avg_turnover_3m_eur")
    amihud = next(m for m in mcap_cat["metrics"] if m["metric_id"] == "amihud_illiq")
    assert any(p["raw_value"] is not None for p in turn["history_5y"])
    assert any(p["raw_value"] is not None for p in amihud["history_5y"])

    prof_cat = next(c for c in payload["categories"] if c["id"] == "profitability")
    rotce = next(m for m in prof_cat["metrics"] if m["metric_id"] == "rotce_pct")
    r40_sbc = next(m for m in prof_cat["metrics"] if m["metric_id"] == "rule_of_40_sbc_adj_pct")
    assert any(p["raw_value"] is not None for p in rotce["history_5y"])
    assert any(p["raw_value"] is not None for p in r40_sbc["history_5y"])

    scores_cat = next(c for c in payload["categories"] if c["id"] == "scores")
    fs10 = next(m for m in scores_cat["metrics"] if m["metric_id"] == "fs_score_10")
    assert any(p["raw_value"] is not None for p in fs10["history_5y"])

    iv_cat = next(c for c in payload["categories"] if c["id"] == "intrinsic")
    wacc = next(m for m in iv_cat["metrics"] if m["metric_id"] == "wacc_pct")
    iv_sum = next(m for m in iv_cat["metrics"] if m["metric_id"] == "iv_summary_corrected")
    dcf_fcf = next(m for m in iv_cat["metrics"] if m["metric_id"] == "iv_dcf_fcf")
    assert any(p["raw_value"] is not None for p in wacc["history_5y"])
    assert any(p["raw_value"] is not None for p in iv_sum["history_5y"])
    assert any(p["raw_value"] is not None for p in dcf_fcf["history_5y"])


def test_debug_uncle_stock_checks_persistence_and_isolation(tmp_path: Path):
    client = _client(tmp_path)

    # 1. Anonyme -> 401
    assert client.get("/api/finance/debug/uncle-stock?symbol=AI.PA").status_code == 401
    assert (
        client.put(
            "/api/finance/debug/uncle-stock",
            json={"symbol": "AI.PA", "entries": []},
            headers=ORIGIN,
        ).status_code
        == 401
    )

    # 2. Utilisateur A sauvegarde des valeurs Actuel + Années
    _login(client, "admin_user")
    r_put = client.put(
        "/api/finance/debug/uncle-stock",
        json={
            "symbol": "AI.PA",
            "entries": [
                {
                    "metric_id": "pe_ttm",
                    "period_key": "current",
                    "uncle_stock_raw": "24.5",
                    "uncle_stock_num": 24.5,
                    "note": "Exact",
                },
                {
                    "metric_id": "roic",
                    "period_key": "2024",
                    "uncle_stock_raw": "10.6%",
                    "uncle_stock_num": 10.6,
                },
            ],
        },
        headers=ORIGIN,
    )
    assert r_put.status_code == 200
    body_put = r_put.json()
    assert body_put["saved_count"] == 2
    assert len(body_put["checks"]) == 2

    # Lecture persistée
    r_get = client.get("/api/finance/debug/uncle-stock?symbol=AI.PA")
    assert r_get.status_code == 200
    checks = {(c["metric_id"], c["period_key"]): c for c in r_get.json()["checks"]}
    assert checks[("pe_ttm", "current")]["uncle_stock_raw"] == "24.5"
    assert checks[("pe_ttm", "current")]["uncle_stock_num"] == 24.5
    assert checks[("pe_ttm", "current")]["note"] == "Exact"
    assert checks[("roic", "2024")]["uncle_stock_raw"] == "10.6%"

    # 3. Isolation stricte par user_id : Utilisateur B ne voit pas les saisies de A
    _login(client, "member_user")
    r_get_b = client.get("/api/finance/debug/uncle-stock?symbol=AI.PA")
    assert r_get_b.status_code == 200
    assert r_get_b.json()["checks"] == []

    # 4. Utilisateur A efface une entrée en envoyant chaîne vide
    _login(client, "admin_user")
    r_clear = client.put(
        "/api/finance/debug/uncle-stock",
        json={
            "symbol": "AI.PA",
            "entries": [
                {"metric_id": "pe_ttm", "period_key": "current", "uncle_stock_raw": "", "note": ""}
            ],
        },
        headers=ORIGIN,
    )
    assert r_clear.status_code == 200
    assert r_clear.json()["deleted_count"] == 1
    assert len(r_clear.json()["checks"]) == 1

    # 5. Suppression globale du symbole
    r_del = client.delete("/api/finance/debug/uncle-stock?symbol=AI.PA", headers=ORIGIN)
    assert r_del.status_code == 200
    assert r_del.json()["deleted_count"] == 1
    assert client.get("/api/finance/debug/uncle-stock?symbol=AI.PA").json()["checks"] == []

    # 6. Ticker invalide -> 400
    assert client.get("/api/finance/debug/uncle-stock?symbol=$$BAD$$").status_code == 400
