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


def test_import_json_multi_user_latest_isolates_user_id_and_enforces_size_limit(tmp_path: Path) -> None:
    """Un import de `latest.json` multi-utilisateurs ne doit JAMAIS injecter les poches d'un autre compte."""
    s = _make_settings(tmp_path)
    db_path = warehouse_db_path(s)
    init_warehouse(db_path)

    p1 = create_user_portfolio(db_path, "user-1", name="PEA User 1", account_type="pea", currency="EUR")
    add_portfolio_holding(db_path, "user-1", p1["id"], symbol="AI.PA", name="Air Liquide", quantity=5.0, avg_cost=160.0)
    p2 = create_user_portfolio(db_path, "user-2", name="CTO Secret User 2", account_type="cto", currency="USD")
    add_portfolio_holding(db_path, "user-2", p2["id"], symbol="AAPL.US", name="Apple", quantity=20.0, avg_cost=200.0)

    from app.finance_user_backup import backup_finance_user_tables_json

    backup_finance_user_tables_json(db_path, backup_dir=s.resolved_finance_backup_dir)
    multi_user_backup = json.loads((s.resolved_finance_backup_dir / "latest.json").read_text(encoding="utf-8"))

    user1 = SimpleNamespace(id="user-1", username="u1", is_admin=False, active=True)
    user3 = SimpleNamespace(id="user-3", username="u3", is_admin=False, active=True)
    active = {"u": user1}

    app.dependency_overrides[get_settings] = lambda: s
    app.dependency_overrides[current_user] = lambda: active["u"]
    try:
        client = TestClient(app, headers={"Origin": "http://localhost:3001"})

        # user-1 importe latest.json : ne doit restaurer QUE sa poche, jamais celle de user-2
        res1 = client.post(
            "/api/finance/portfolios/import-json",
            json={"mode": "replace", "data": multi_user_backup},
        )
        assert res1.status_code == 200
        exp1 = client.get("/api/finance/portfolios/export?portfolio_id=all").json()
        assert len(exp1["portfolios"]) == 1
        assert exp1["portfolios"][0]["name"] == "PEA User 1"

        # user-3 (absent du backup) importe latest.json : rejet 400 (aucun portefeuille pour son compte)
        active["u"] = user3
        res3 = client.post(
            "/api/finance/portfolios/import-json",
            json={"mode": "merge", "data": multi_user_backup},
        )
        assert res3.status_code == 400

        # Rejet 413 si le corps dépasse MAX_PORTFOLIO_IMPORT_JSON_BYTES (5 Mo)
        oversized = '{"mode":"merge","data":{"portfolios":[{"name":"' + ("A" * (5 * 1024 * 1024 + 64)) + '"}]}}'
        res_big = client.post(
            "/api/finance/portfolios/import-json",
            content=oversized.encode("utf-8"),
            headers={"Content-Type": "application/json", "Origin": "http://localhost:3001"},
        )
        assert res_big.status_code == 413
    finally:
        app.dependency_overrides.clear()


def test_import_json_replace_is_atomic_on_error(tmp_path: Path, monkeypatch) -> None:
    """En cas d'échec en cours d'import `replace`, la transaction rollback et préserve les poches existantes."""
    from app import finance_portfolio_backup_io as bio

    s = _make_settings(tmp_path)
    db_path = warehouse_db_path(s)
    init_warehouse(db_path)

    p1 = create_user_portfolio(db_path, "user-1", name="PEA Intact", account_type="pea", currency="EUR")
    add_portfolio_holding(db_path, "user-1", p1["id"], symbol="MC.PA", name="LVMH", quantity=2.0, avg_cost=700.0)

    # Forcer un échec SQLite après le DELETE (ex. contrainte NOT NULL simulée via uuid retournant None)
    class _BrokenUuid:
        hex = None

    monkeypatch.setattr(bio.uuid, "uuid4", lambda: _BrokenUuid())
    try:
        bio.import_user_portfolios_json(
            db_path,
            "user-1",
            {"portfolios": [{"name": "Nouveau", "holdings": [{"symbol": "AI.PA", "quantity": 1}]}]},
            mode="replace",
        )
        raise AssertionError("Une exception SQLite aurait dû être levée.")
    except Exception:
        pass

    # La poche existante et sa position doivent être 100 % intactes après rollback
    exported = bio.export_user_portfolios_json(db_path, "user-1")
    assert exported["counts"] == {"portfolios": 1, "holdings": 1}
    assert exported["portfolios"][0]["name"] == "PEA Intact"


def test_backtest_list_restores_pg_from_sqlite_mirror_instead_of_wiping(tmp_path: Path) -> None:
    """Ouvrir Backtest avec PG vide doit restaurer depuis le miroir SQLite au lieu de l'effacer."""
    from sqlalchemy import create_engine, select
    from sqlalchemy.orm import sessionmaker

    from app.finance_backtest_store import (
        load_user_backtest_strategies_from_warehouse,
        sync_user_backtest_strategies_to_warehouse,
    )
    from app.models import Base, FinanceBacktestStrategy, User
    from app.routers.finance_backtest import _list_and_sync_strategies

    s = _make_settings(tmp_path)
    db_path = warehouse_db_path(s)
    init_warehouse(db_path)

    sync_user_backtest_strategies_to_warehouse(
        db_path,
        "user-bt",
        [
            {
                "id": "strat-1",
                "name": "Momentum Qualité",
                "category": "Perso",
                "mode": "hybrid",
                "description": "Test miroir",
                "position": 0,
                "is_pinned": True,
                "config_json": {"mode": "hybrid"},
            }
        ],
    )

    engine = create_engine(f"sqlite:///{tmp_path / 'pg_sim.db'}")
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(bind=engine)
    with SessionLocal() as db:
        db.add(User(id="user-bt", username="bt", password_hash="x", is_admin=False, active=True))
        db.commit()
        restored = _list_and_sync_strategies(db, "user-bt", s)
        assert len(restored) == 1
        assert restored[0]["name"] == "Momentum Qualité"
        pg_rows = db.execute(select(FinanceBacktestStrategy).where(FinanceBacktestStrategy.user_id == "user-bt")).scalars().all()
        assert len(pg_rows) == 1
    assert len(load_user_backtest_strategies_from_warehouse(db_path, "user-bt")) == 1
