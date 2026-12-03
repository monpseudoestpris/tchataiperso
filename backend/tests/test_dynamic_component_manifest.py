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


def test_normalize_manifest_sanitizes_serialized_dict_options() -> None:
    """Corrige les options dict/chaînes sérialisées (`{'label': 'Protéines', 'default': 40}`)."""
    m = normalize_manifest({
        "input_bricks": [
            {
                "key": "macros",
                "label": "Répartition des macronutriments",
                "type": "weighted_mix",
                "options": [
                    {"label": "Protéines", "default": 40},
                    "{'label': 'Glucides', 'default': 35}",
                    '{"label": "Lipides", "default": 25}',
                ],
                "default_value": "",
            },
            {
                "key": "corrupted_default",
                "label": "Mix corrompu",
                "type": "weighted_mix",
                "options": [
                    "{'label': 'Protéines', 'default': 40}",
                    "{'label': 'Glucides', 'default': 35}",
                    "{'label': 'Lipides', 'default': 25}",
                ],
                "default_value": "72% {'label': 'Protéines', 8% {'label': 'Glucides', 20% {'label': 'Lipides'",
            },
        ],
    })
    macros = m["input_bricks"][0]
    assert macros["options"] == ["Protéines", "Glucides", "Lipides"]
    assert macros["default_value"] == "40% Protéines, 35% Glucides, 25% Lipides"

    corrupted = m["input_bricks"][1]
    assert corrupted["options"] == ["Protéines", "Glucides", "Lipides"]
    assert "{'label'" not in corrupted["default_value"]
    assert "Protéines" in corrupted["default_value"]


def test_design_config_sanitization_and_domain_inference() -> None:
    """Valide l'assainissement XSS/SSRF de `design_config` et l'inférence Nutritionniste."""
    from app.dynamic_component_design import infer_design_config_from_text

    inferred = infer_design_config_from_text("Nutritionniste menus salade macronutriments")
    assert inferred["preset_id"] == "botanical_fresh"
    assert inferred["font_pairing"] == "editorial_serif"
    assert "<svg" in inferred["custom_logo_svg"]
    assert inferred["background_image_prompt"]

    m = normalize_manifest({
        "design_config": {
            "preset_id": "botanical_fresh",
            "accent_color": "#15803d",
            "secondary_color": "not-a-color",
            "background_image_url": "https://evil.example/tracker.png",
            "custom_logo_svg": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><script>alert(1)</script><circle cx="32" cy="32" r="20" onload="alert(2)"/></svg>',
            "background_opacity": 99.0,
        },
    })
    dc = m["design_config"]
    assert dc["accent_color"] == "#15803d"
    assert dc["secondary_color"] == ""
    assert dc["background_image_url"] == ""
    assert dc["background_opacity"] == 0.55
    assert "<script" not in dc["custom_logo_svg"].lower()
    assert "onload" not in dc["custom_logo_svg"].lower()
    assert "<circle" in dc["custom_logo_svg"]


def test_wizard_heuristic_does_not_inject_ticker_for_non_finance_prompts() -> None:
    """Régression : 'or' dans 'cholestérol'/'sport'/'rapport' ne doit jamais injecter Ticker ni Finance."""
    from app.dynamic_component_wizard import _heuristic_draft_from_text

    draft = _heuristic_draft_from_text(
        "Un composant nutritionniste qui compose repas menus en fonction de mes besoins, envies, allergies et examens (cholestérol) avec liste de courses"
    )
    input_types = [ib["type"] for ib in draft["manifest"]["input_bricks"]]
    cap_ids = [cb["id"] for cb in draft["manifest"]["capability_bricks"]]
    ui_kinds = [ub["kind"] for ub in draft["manifest"]["ui_bricks"]]

    assert "ticker" not in input_types
    assert "finance_eod" not in cap_ids
    assert "audio_gen" not in cap_ids
    assert "exam_drill" not in ui_kinds
    assert "schedule_grid" in ui_kinds
    assert "progress_bars" in ui_kinds
    assert draft["manifest"]["design_config"]["preset_id"] == "botanical_fresh"
