"""Tests unitaires et d'intégration pour l'export/réimportation JSON complet des portefeuilles."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.config import Settings
from app.deps import current_user, get_settings
from app.finance_portfolio import add_portfolio_holding, create_user_portfolio
from app.finance_warehouse import init_warehouse, warehouse_db_path
from app.main import app
from app.offline_mode import set_offline_mode


def _make_settings(tmp_path: Path) -> Settings:
    return Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        finance_data_dir=tmp_path / "finance",
        finance_backup_dir=tmp_path / "finance_backups",
        demo_mode=True,
    )


def test_export_delete_restore_roundtrip_and_offline_and_bola(tmp_path: Path) -> None:
    s = _make_settings(tmp_path)
    db_path = warehouse_db_path(s)
    init_warehouse(db_path)

    user1 = SimpleNamespace(id="user-1", username="stephan", is_admin=True, active=True)
    user2 = SimpleNamespace(id="user-2", username="other", is_admin=False, active=True)
    active = {"u": user1}

    pocket = create_user_portfolio(
        db_path,
        "user-1",
        name="PEA Principal",
        account_type="pea",
        currency="EUR",
        cash_balance=1250.75,
        notes="Ma poche PEA long terme",
    )
    add_portfolio_holding(
        db_path,
        "user-1",
        pocket["id"],
        symbol="AI.PA",
        isin="FR0000120073",
        name="Air Liquide SA",
        asset_type="stock",
        quantity=14.5,
        avg_cost=162.4,
        cost_currency="EUR",
        purchase_date="2024-03-15",
        manual_price=175.2,
        manual_dividend_yield_pct=2.15,
        note="Actions au nominatif",
    )

    app.dependency_overrides[get_settings] = lambda: s
    app.dependency_overrides[current_user] = lambda: active["u"]
    try:
        # Activer le Mode Hors-Ligne : export et import JSON DOIVENT rester 100 % actifs !
        set_offline_mode(s, True)
        client = TestClient(app, headers={"Origin": "http://localhost:3001"})

        # 1. BOLA : user2 ne peut pas exporter la poche de user1
        active["u"] = user2
        bola = client.get(f"/api/finance/portfolios/export?portfolio_id={pocket['id']}")
        assert bola.status_code == 404

        # 2. Export complet pour user1
        active["u"] = user1
        exp = client.get("/api/finance/portfolios/export?portfolio_id=all")
        assert exp.status_code == 200
        assert "attachment" in exp.headers.get("content-disposition", "")
        assert exp.headers.get("x-content-type-options") == "nosniff"
        exported_json = exp.json()
        assert exported_json["counts"] == {"portfolios": 1, "holdings": 1}
        h_exp = exported_json["portfolios"][0]["holdings"][0]
        assert h_exp["purchase_date"] == "2024-03-15"
        assert h_exp["manual_price"] == 175.2
        assert h_exp["manual_dividend_yield_pct"] == 2.15
        assert h_exp["note"] == "Actions au nominatif"

        # 3. Suppression de la poche puis réimportation complète en mode replace
        del_resp = client.delete(f"/api/finance/portfolios/{pocket['id']}")
        assert del_resp.status_code == 204

        imp = client.post(
            "/api/finance/portfolios/import-json",
            json={"mode": "replace", "data": exported_json},
        )
        assert imp.status_code == 200
        assert imp.json()["portfolios_created"] == 1
        assert imp.json()["holdings_created"] == 1

        # 4. Vérifier que 100 % des champs sont restaurés à l'identique
        exp2 = client.get("/api/finance/portfolios/export?portfolio_id=all").json()
        assert exp2["portfolios"][0]["name"] == "PEA Principal"
        assert exp2["portfolios"][0]["cash_balance"] == 1250.75
        assert exp2["portfolios"][0]["notes"] == "Ma poche PEA long terme"
        h2 = exp2["portfolios"][0]["holdings"][0]
        assert h2["symbol"] == "AI.PA"
        assert h2["isin"] == "FR0000120073"
        assert h2["quantity"] == 14.5
        assert h2["avg_cost"] == 162.4
        assert h2["purchase_date"] == "2024-03-15"
        assert h2["manual_price"] == 175.2
        assert h2["manual_dividend_yield_pct"] == 2.15
        assert h2["note"] == "Actions au nominatif"

        # 5. Idempotence en mode merge (zéro doublon)
        imp_again = client.post(
            "/api/finance/portfolios/import-json",
            json={"mode": "merge", "data": exported_json},
        )
        assert imp_again.status_code == 200
        assert imp_again.json()["portfolios_created"] == 0
        assert imp_again.json()["portfolios_updated"] == 1
        assert imp_again.json()["holdings_created"] == 0
        assert imp_again.json()["holdings_updated"] == 1

        # 6. Compatibilité directe avec le format serveur latest.json + rejet payload invalide
        latest_path = s.resolved_finance_backup_dir / "latest.json"
        assert latest_path.exists()
        server_backup = json.loads(latest_path.read_text(encoding="utf-8"))
        imp_server = client.post(
            "/api/finance/portfolios/import-json",
            json={"mode": "merge", "data": server_backup},
        )
        assert imp_server.status_code == 200
        assert imp_server.json()["portfolios_updated"] == 1

        bad = client.post(
            "/api/finance/portfolios/import-json",
            json={"mode": "merge", "data": {"hello": "world"}},
        )
        assert bad.status_code == 400
    finally:
        set_offline_mode(s, False)
        app.dependency_overrides.clear()
