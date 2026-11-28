"""Tests complets des « Filtres persos » du Screener (Migration des 19 « Autres », CRUD, Classement, Isolation & Miroir)."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete
from sqlalchemy.orm import sessionmaker

from app.auth import hash_password
from app.config import Settings
from app.finance_chat_tools import FinanceToolContext, _tool_screener_query
from app.finance_saved_screeners import (
    create_user_saved_screener,
    delete_user_saved_screener,
    ensure_user_saved_screeners,
    list_user_saved_screeners_payload,
    reorder_and_classify_saved_screeners,
    restore_default_uncle_stock_screeners,
    update_user_saved_screener,
)
from app.finance_warehouse import upsert_screener_snapshots, upsert_screener_technicals, warehouse_db_path
from app.main import create_app
from app.models import Base, FinanceSavedScreener, User


def _make_env(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path / "app_data",
        finance_data_dir=tmp_path / "fin_data",
        database_url=f"sqlite:///{tmp_path / 'app.db'}",
        demo_mode=True,
    )
    engine = create_engine(settings.db_url, connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine, expire_on_commit=False)
    with sessions() as db:
        u1 = User(
            username="alice",
            password_hash=hash_password("ValidPass123!"),
            is_admin=True,
            active=True,
        )
        u2 = User(
            username="bob",
            password_hash=hash_password("ValidPass123!"),
            is_admin=False,
            active=True,
        )
        db.add_all([u1, u2])
        db.commit()
        db.refresh(u1)
        db.refresh(u2)
    return settings, engine, sessions, u1.id, u2.id


def test_seed_19_uncle_stock_filters_crud_categories_tombstone_and_warehouse_mirror(tmp_path: Path) -> None:
    settings, _engine, sessions, alice_id, bob_id = _make_env(tmp_path)

    with sessions() as db:
        payload = list_user_saved_screeners_payload(db, alice_id, settings=settings)
        assert len(payload["items"]) == 19
        cat_map = {c["name"]: c["count"] for c in payload["categories"]}
        assert cat_map == {
            "Baggers & Multibaggers": 7,
            "Deep Value & NCAV": 6,
            "Conquérir la Bourse": 3,
            "Qualité & Greenblatt": 3,
        }

        # Création d'un filtre personnel placé en tête (position 0) avec sa propre catégorie
        created = create_user_saved_screener(
            db,
            alice_id,
            name="Mes Pépites PEA Semaine",
            category="PEA Swing",
            rationale="Sélection hebdomadaire France + Italie à ROIC élevé.",
            is_pinned=True,
            config={
                "timeframe": "week",
                "asset_type": "stock",
                "countries": ["France", "Italie"],
                "hygiene": {
                    "min_turnover_3m_eur": 200_000,
                    "exclude_financials_reits": True,
                    "exclude_utilities": False,
                    "beneish_guardrail": True,
                },
                "scoring_method": "zscore_msci",
                "sector_neutral": True,
                "anti_value_trap_gate": True,
                "sort_by": "roic_pct",
                "sort_dir": "desc",
                "column_group": "custom",
                "preset_columns": ["roic_pct", "ev_ebit", "isopressure_p20"],
                "rules": [
                    {"kind": "metric", "field": "roic_pct", "op": "gte", "value": 16},
                    {"kind": "compare", "left": "isopressure_p20", "op": "gt", "right": "isopressure_p50"},
                ],
            },
            settings=settings,
        )
        assert created["name"] == "Mes Pépites PEA Semaine"
        assert created["category"] == "PEA Swing"
        assert created["is_pinned"] is True
        assert created["family"] == "filtres_persos"
        assert created["filter_config"]["timeframe"] == "week"
        assert created["filter_config"]["countries"] == ["France", "Italie"]

        after_create = list_user_saved_screeners_payload(db, alice_id, settings=settings)
        assert len(after_create["items"]) == 20
        assert after_create["items"][0]["saved_filter_id"] == created["saved_filter_id"]

        # Isolation stricte user_id : Bob a uniquement ses 19 filtres initiaux et ne peut ni modifier ni supprimer ceux d'Alice
        bob_payload = list_user_saved_screeners_payload(db, bob_id, settings=settings)
        assert len(bob_payload["items"]) == 19
        assert update_user_saved_screener(db, bob_id, created["saved_filter_id"], {"name": "Pirate"}, settings=settings) is None
        assert delete_user_saved_screener(db, bob_id, created["saved_filter_id"], settings=settings) is False

        # Renommage et reclassement d'un des 19 filtres historiques Uncle Stock
        strat3 = next(it for it in after_create["items"] if it["seed_key"] == "us_strategie_3_conq")
        updated_s3 = update_user_saved_screener(
            db,
            alice_id,
            strat3["saved_filter_id"],
            {"name": "Stratégie 3 Conquérir (Modifiée)", "category": "PEA Swing"},
            settings=settings,
        )
        assert updated_s3 is not None
        assert updated_s3["name"] == "Stratégie 3 Conquérir (Modifiée)"
        assert updated_s3["category"] == "PEA Swing"

        # Renommage en lot d'une catégorie complète
        renamed_cats = reorder_and_classify_saved_screeners(
            db,
            alice_id,
            rename_category_from="PEA Swing",
            rename_category_to="PEA Favoris",
            settings=settings,
        )
        pea_items = [it for it in renamed_cats["items"] if it["category"] == "PEA Favoris"]
        assert len(pea_items) == 2

        # Suppression de TOUS les 19 filtres Uncle Stock : aucun ne doit ressusciter au rechargement !
        for it in list(renamed_cats["items"]):
            if it["seed_key"]:
                assert delete_user_saved_screener(db, alice_id, it["saved_filter_id"], settings=settings) is True

        only_custom = list_user_saved_screeners_payload(db, alice_id, settings=settings)
        assert len(only_custom["items"]) == 1
        assert only_custom["items"][0]["saved_filter_id"] == created["saved_filter_id"]

        # Test restauration automatique depuis le miroir `finance_warehouse.db` si la table ORM est vidée
        db.execute(delete(FinanceSavedScreener).where(FinanceSavedScreener.user_id == alice_id))
        db.commit()

        restored_from_wh = ensure_user_saved_screeners(db, alice_id, settings=settings)
        assert len(restored_from_wh) == 1
        assert restored_from_wh[0].id == created["saved_filter_id"]

        # Bouton explicite « Restaurer les 19 filtres Uncle Stock par défaut »
        restored_defaults = restore_default_uncle_stock_screeners(db, alice_id, settings=settings)
        assert restored_defaults["restored_count"] == 19
        assert len(restored_defaults["items"]) == 20


def test_http_endpoints_and_chat_tool_execution_with_personal_filter(tmp_path: Path) -> None:
    settings, engine, sessions, alice_id, _bob_id = _make_env(tmp_path)
    db_path = warehouse_db_path(settings)
    upsert_screener_snapshots(
        db_path,
        [
            {
                "symbol": "ALPHA.PA",
                "eod_ticker": "ALPHA.PA",
                "name": "Alpha France",
                "exchange": "PA",
                "country": "France",
                "market_zone": "europe",
                "currency": "EUR",
                "sector": "Industrials",
                "market_cap": 500_000_000,
                "price": 100.0,
                "roic_pct": 24.0,
                "has_fundamentals": 1,
                "bars_count": 200,
                "metrics_json": {"__v": 4, "avg_turnover_3m_eur": 600_000},
            },
            {
                "symbol": "OMEGA.US",
                "eod_ticker": "OMEGA.US",
                "name": "Omega USA",
                "exchange": "US",
                "country": "États-Unis",
                "market_zone": "north_america",
                "currency": "USD",
                "sector": "Industrials",
                "market_cap": 500_000_000,
                "price": 100.0,
                "roic_pct": 26.0,
                "has_fundamentals": 1,
                "bars_count": 200,
                "metrics_json": {"__v": 4, "avg_turnover_3m_eur": 900_000},
            },
        ],
        preserve_fundamentals_if_missing=False,
    )
    upsert_screener_technicals(
        db_path,
        [
            {"symbol": "ALPHA.PA", "timeframe": "day", "price": 100.0, "rsi_14": 55.0},
            {"symbol": "OMEGA.US", "timeframe": "day", "price": 100.0, "rsi_14": 60.0},
        ],
    )
    engine.dispose()

    app = create_app(settings)
    headers = {"Origin": settings.origins[0]}
    with TestClient(app) as client:
        login = client.post(
            "/api/auth/login",
            json={"username": "alice", "password": "ValidPass123!"},
            headers=headers,
        )
        assert login.status_code == 200

        meta = client.get("/api/finance/screener/meta")
        assert meta.status_code == 200
        meta_json = meta.json()
        assert meta_json["preset_families"][-1]["id"] == "filtres_persos"
        assert len(meta_json["saved_filters"]) == 19

        create_res = client.post(
            "/api/finance/screener/saved-filters",
            json={
                "name": "France ROIC 20+",
                "category": "Europe Qualité",
                "is_pinned": True,
                "config": {
                    "countries": ["France"],
                    "sort_by": "roic_pct",
                    "sort_dir": "desc",
                    "rules": [{"kind": "metric", "field": "roic_pct", "op": "gte", "value": 20}],
                },
            },
            headers=headers,
        )
        assert create_res.status_code == 201
        created_item = create_res.json()["item"]

        # Exécution via /api/finance/screener/query en appliquant directement le filtre perso
        q_res = client.post(
            "/api/finance/screener/query",
            json={"preset_id": created_item["id"], "apply_preset_rules": True},
            headers=headers,
        )
        assert q_res.status_code == 200
        assert [it["symbol"] for it in q_res.json()["items"]] == ["ALPHA.PA"]

        # Exécution via l'outil Tchat / Jarvis `finance_screener_query` par nom de filtre perso
        ctx = FinanceToolContext(
            settings=app.state.settings,
            sessions=app.state.sessions,
            user_id=alice_id,
        )
        tool_out = _tool_screener_query({"saved_filter": "France ROIC 20+"}, ctx)
        assert [it["symbol"] for it in tool_out["items"]] == ["ALPHA.PA"]
