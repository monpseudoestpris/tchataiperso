"""Tests unitaires et d'invariants pour `dynamic_component_manifest.py` et la migration `kind='app'` (T1)."""

from __future__ import annotations

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.config import Settings
from app.db_bootstrap import bootstrap_database
from app.dynamic_component_manifest import (
    STARTER_COMPONENT_TEMPLATES,
    convert_legacy_app_to_component_fields,
    export_portable_recipe,
    normalize_manifest,
    parse_portable_recipe,
    validate_subcomponent_dag,
)
from app.models import Base, DynamicComponent, User, WebPage, WebPageVersion


def test_normalize_manifest_deduplicates_keys_and_adds_default_ui_brick() -> None:
    manifest = normalize_manifest({
        "input_bricks": [
            {"key": "Sujet Principal!", "label": "Sujet", "type": "text"},
            {"key": "Sujet Principal!", "label": "Second sujet", "type": "unknown_type"},
        ],
        "capability_bricks": [
            {"id": "web_search", "enabled": True},
            {"id": "web_search", "enabled": False},
            {"id": "invalid_cap", "enabled": True},
        ],
        "ui_bricks": [],
        "chat_config": {"enabled": False},
    })

    keys = [b["key"] for b in manifest["input_bricks"]]
    assert keys == ["sujet_principal", "sujet_principal_2"]
    assert manifest["input_bricks"][1]["type"] == "text"
    assert [c["id"] for c in manifest["capability_bricks"]] == ["web_search"]
    assert len(manifest["ui_bricks"]) == 1
    assert manifest["ui_bricks"][0]["kind"] == "markdown"


def test_validate_subcomponent_dag_blocks_cycles_and_excess_depth() -> None:
    # Self-cycle
    self_manifest = normalize_manifest({
        "ui_bricks": [{"id": "sub1", "kind": "sub_component", "sub_component_id": "comp_a"}]
    })
    with pytest.raises(ValueError, match="circulaire"):
        validate_subcomponent_dag("comp_a", self_manifest, {"comp_a": []})

    # Mutual cycle A -> B -> A
    manifest_a = normalize_manifest({
        "ui_bricks": [{"id": "sub1", "kind": "sub_component", "sub_component_id": "comp_b"}]
    })
    with pytest.raises(ValueError, match="circulaire"):
        validate_subcomponent_dag("comp_a", manifest_a, {"comp_b": ["comp_a"]})

    # Valid depth = 2 (Root -> B -> Leaf, where B has child C)
    validate_subcomponent_dag(
        "comp_root",
        manifest_a,
        {"comp_b": ["comp_leaf"], "comp_leaf": []},
        max_depth=2,
    )

    # Depth = 3 rejected (Root -> B -> C -> D)
    with pytest.raises(ValueError, match="Profondeur maximale"):
        validate_subcomponent_dag(
            "comp_root",
            manifest_a,
            {"comp_b": ["comp_c"], "comp_c": ["comp_d"], "comp_d": []},
            max_depth=2,
        )


def test_portable_recipe_strips_private_ids_and_roundtrips() -> None:
    manifest = normalize_manifest({
        "input_bricks": [{"key": "query", "label": "Requête", "type": "text"}],
        "capability_bricks": [
            {
                "id": "visual_docs",
                "enabled": True,
                "config": {"doc_ids": ["secret-doc-123"], "max_chars": 4000},
            }
        ],
        "ui_bricks": [
            {"id": "kpis", "kind": "kpi_cards", "title": "KPI"},
            {"id": "sub", "kind": "sub_component", "sub_component_id": "private-comp-999"},
        ],
    })
    fake_row = DynamicComponent(
        id="comp-1",
        user_id="user-secret-id",
        name="Mon Radar Privé",
        slug="mon-radar-prive",
        category="recherche",
        icon="radar",
        accent_tone="info",
        mission="Analyser un sujet",
        system_prompt="Prompt expert",
        manifest_json=manifest,
        user_state_json={"secret_progress": 99},
    )

    exported = export_portable_recipe(fake_row)
    assert "user_id" not in exported
    assert "user_state_json" not in exported
    cap_cfg = exported["manifest"]["capability_bricks"][0]["config"]
    assert "doc_ids" not in cap_cfg
    assert cap_cfg["max_chars"] == 4000
    assert all(b["kind"] != "sub_component" for b in exported["manifest"]["ui_bricks"])

    reimported = parse_portable_recipe(exported)
    assert reimported["name"] == "Mon Radar Privé"
    assert reimported["manifest_json"]["input_bricks"][0]["key"] == "query"


def test_starter_templates_are_all_valid_and_normalized() -> None:
    assert len(STARTER_COMPONENT_TEMPLATES) >= 7
    seen_ids: set[str] = set()
    for tpl in STARTER_COMPONENT_TEMPLATES:
        tid = tpl["template_id"]
        assert tid not in seen_ids
        seen_ids.add(tid)
        norm = normalize_manifest(tpl["manifest_json"])
        assert len(norm["ui_bricks"]) >= 1

    # Existing "Style de voyage" select/multiselect fields auto-upgrade to weighted_mix with 12+ styles
    upgraded = normalize_manifest({
        "input_bricks": [
            {
                "key": "style_de_voyage",
                "label": "Style de voyage",
                "type": "select",
                "options": ["Détente", "Sport"],
            }
        ]
    })
    travel_brick = upgraded["input_bricks"][0]
    assert travel_brick["type"] == "weighted_mix"
    assert len(travel_brick["options"]) >= 12
    assert "%" in travel_brick["default_value"]


def test_bootstrap_idempotently_migrates_legacy_webpage_apps(tmp_path) -> None:
    db_file = tmp_path / "test_migrate.db"
    settings = Settings(_env_file=None, database_url=f"sqlite:///{db_file}", app_data_dir=tmp_path)
    engine = create_engine(settings.db_url)
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine, expire_on_commit=False)

    with sessions() as db:
        admin = User(username="admin", password_hash="x", is_admin=True, active=True)
        db.add(admin)
        db.flush()

        app_page = WebPage(
            user_id=admin.id,
            title="Mon NiaisBot Legacy",
            slug="mon-niaisbot-legacy",
            kind="app",
            bricks=[
                {
                    "id": "bot_moteur",
                    "name": "Moteur IA",
                    "type": "web_search_agent",
                    "system_prompt": "Tu es NiaisBot",
                    "web_search_enabled": True,
                    "widget_style": "chatbot",
                    "inputs": [{"key": "message", "label": "Message", "type": "textarea"}],
                }
            ],
        )
        editorial_page = WebPage(
            user_id=admin.id,
            title="Article Éditorial",
            slug="article-editorial",
            kind="page",
            bricks=[],
        )
        db.add_all([app_page, editorial_page])
        db.flush()
        db.add(
            WebPageVersion(
                page_id=app_page.id,
                version_number=1,
                prompt_used="Créer NiaisBot",
                html_content="<html><body><h1>NiaisBot</h1></body></html>",
                canvas_files=[{"path": "index.html", "language": "html", "content": "<h1>NiaisBot</h1>"}],
            )
        )
        db.commit()
        legacy_app_id = app_page.id

    # First bootstrap migrates only `kind == 'app'`
    bootstrap_database(engine, sessions, settings)
    # Second bootstrap is idempotent (no duplicate)
    bootstrap_database(engine, sessions, settings)

    with sessions() as db:
        comps = list(db.scalars(select(DynamicComponent)))
        assert len(comps) == 1
        comp = comps[0]
        assert comp.source_web_page_id == legacy_app_id
        assert comp.name == "Mon NiaisBot Legacy"
        assert comp.render_mode == "custom_html"
        assert "NiaisBot" in comp.custom_html
        assert comp.manifest_json["chat_config"]["enabled"] is True
        assert any(c["id"] == "web_search" for c in comp.manifest_json["capability_bricks"])

    converted = convert_legacy_app_to_component_fields(
        title="Sans HTML",
        slug="sans-html",
        bricks=[],
        html_content="",
    )
    assert converted["render_mode"] == "native"
    engine.dispose()
