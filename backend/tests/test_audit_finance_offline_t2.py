"""Tests de régression Hors-Ligne Finance — Audit T2a, T2b & T2c."""

from __future__ import annotations

import asyncio
from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.config import Settings
from app.deps import current_user, get_settings
from app.finance_dossier import _sync_eodhd_extras
from app.finance_portfolio_import_sources import parse_structured_portfolio_table
from app.finance_warehouse import init_warehouse, save_snapshot, warehouse_db_path
from app.main import create_app
from app.models import Base, User
from app.offline_mode import (
    is_host_temporarily_unreachable,
    record_host_reachable,
    record_host_unreachable,
    reset_host_circuit_breaker,
    set_offline_mode,
)


def _build_test_app(tmp_path: Path):
    s = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        database_url=f"sqlite:///{tmp_path / 'main.db'}",
        finance_data_dir=tmp_path / "finance",
        finance_backup_dir=tmp_path / "finance_backups",
        demo_mode=False,
    )
    app = create_app(s)
    Base.metadata.create_all(app.state.engine)
    init_warehouse(warehouse_db_path(s))
    return app, s


def test_t2a_dossier_sync_extras_reads_cached_dict_snapshots_offline(tmp_path: Path) -> None:
    s = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        finance_data_dir=tmp_path / "finance",
        demo_mode=False,
    )
    db_path = warehouse_db_path(s)
    init_warehouse(db_path)

    save_snapshot(
        db_path,
        "AI.PA",
        "eodhd",
        "earnings_calendar",
        [{"report_date": "2026-10-25", "eps_actual": 2.1}],
        {"items": [{"report_date": "2026-10-25", "eps_actual": 2.1}]},
    )
    save_snapshot(
        db_path,
        "AI.PA",
        "eodhd",
        "insider_transactions",
        [{"ownerName": "Dirigeant", "transactionCode": "P"}],
        {"items": [{"ownerName": "Dirigeant", "transactionCode": "P"}]},
    )

    extras = asyncio.run(
        _sync_eodhd_extras(
            s,
            db_path,
            canonical="AI.PA",
            eod_fund={},
            eod_key="",
            ttl_seconds=3600,
            refresh=False,
            cache_only=True,
        )
    )
    assert len(extras["earnings_calendar"]) == 1
    assert extras["earnings_calendar"][0]["report_date"] == "2026-10-25"
    assert len(extras["insider_transactions"]) == 1
    assert extras["insider_transactions"][0]["ownerName"] == "Dirigeant"


def test_t2b_host_circuit_breaker() -> None:
    reset_host_circuit_breaker()
    assert is_host_temporarily_unreachable("eodhd.com") is False
    record_host_unreachable("eodhd.com", ttl_seconds=15.0)
    assert is_host_temporarily_unreachable("eodhd.com") is True
    record_host_reachable("eodhd.com")
    assert is_host_temporarily_unreachable("eodhd.com") is False


def test_t2c_offline_csv_portfolio_import_and_report_archival(tmp_path: Path) -> None:
    csv_text = "ISIN;Symbole;Nom;Quantité;PRU;Devise\nFR0000120073;AI.PA;Air Liquide;10;162,50;EUR\n"
    parsed = parse_structured_portfolio_table(csv_text)
    assert parsed is not None
    assert len(parsed["holdings"]) == 1
    assert parsed["holdings"][0]["isin"] == "FR0000120073"
    assert parsed["holdings"][0]["quantity"] == 10.0
    assert parsed["holdings"][0]["avg_cost"] == 162.5

    app, s = _build_test_app(tmp_path)
    with app.state.sessions() as db:
        db.add(User(id="u1", username="alice", password_hash="x", is_admin=True, active=True))
        db.commit()
    u1 = SimpleNamespace(id="u1", username="alice", is_admin=True, active=True)
    app.dependency_overrides[get_settings] = lambda: s
    app.dependency_overrides[current_user] = lambda: u1
    try:
        set_offline_mode(s, True)
        app.state.offline_mode = True
        client = TestClient(app, headers={"Origin": "http://localhost:3001"})

        # 1. Import CSV portefeuille réussi hors-ligne (0 appel LLM)
        r_csv = client.post(
            "/api/finance/portfolios/import-screenshot/analyze",
            files={"files": ("pea.csv", csv_text.encode("utf-8"), "text/csv")},
        )
        assert r_csv.status_code == 200
        assert len(r_csv.json()["items"]) == 1

        # 2. Import image bloqué en 503 OFFLINE_MODE hors-ligne
        fake_png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
        r_img = client.post(
            "/api/finance/portfolios/import-screenshot/analyze",
            files={"files": ("shot.png", fake_png, "image/png")},
        )
        assert r_img.status_code == 503
        assert r_img.json().get("code") == "OFFLINE_MODE"

        # 3. Archivage d'un rapport texte local hors-ligne
        r_rep = client.post(
            "/api/finance/reports",
            data={
                "symbol": "AI.PA",
                "company_name": "Air Liquide",
                "title": "Résultats T3 hors-ligne",
                "raw_text": "Chiffre d'affaires en hausse de 5 %.",
            },
        )
        assert r_rep.status_code == 201
        assert "hors-ligne" in r_rep.json()["summary_markdown"].lower()
    finally:
        set_offline_mode(s, False)
        app.state.offline_mode = False
        app.dependency_overrides.clear()
