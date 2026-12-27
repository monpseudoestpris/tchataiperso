"""Tests d'intégration du moteur d'analogies fil rouge & anti-frustration d'Oscours."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.auth import hash_password
from app.config import Settings
from app.flashback.legacy_clair_migrator import reset_migrator_cache_for_tests
from app.flashback.models import FbCourse, FbSubject, FbTheme
from app.flashback.models_learning import FbFlashcard, FbOscoursSession
from app.flashback.oscours_engine import serialize_oscours_session
from app.flashback.oscours_prompts import build_oscours_path_prompt, normalize_analogy_universe
from app.flashback.routers import oscours_router
from app.main import create_app
from app.models import Base, User


def _seed_app(tmp_path: Path):
    reset_migrator_cache_for_tests()
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path}/oscours_analogies.db",
        app_data_dir=str(tmp_path / "appdata"),
        demo_mode=True,
    )
    app = create_app(settings)
    if not getattr(app.state, "flashback_routers_mounted", False):
        app.include_router(oscours_router.router)
    Base.metadata.create_all(app.state.engine)

    with app.state.sessions() as db:
        admin = User(username="admin_osc", password_hash=hash_password("pass-admin-1234"), is_admin=True)
        alice = User(username="alice_osc", password_hash=hash_password("pass-alice-1234"), is_admin=False)
        db.add_all([admin, alice])
        db.flush()

        subj = FbSubject(user_id=alice.id, name="SVT", color_token="emerald")
        db.add(subj)
        db.flush()

        theme = FbTheme(
            user_id=alice.id,
            subject_id=subj.id,
            title="Photosynthèse",
            course_mode="standard",
            native_language="fr",
        )
        db.add(theme)
        db.flush()

        course = FbCourse(
            user_id=alice.id,
            theme_id=theme.id,
            title="Cours Photosynthèse",
            ocr_markdown="Les chloroplastes captent la lumière pour assembler eau et CO2 en glucose.",
        )
        db.add(course)
        db.commit()
        return app, alice.id, theme.id


def test_oscours_analogy_universe_mapping_simpler_and_fsrs_export(tmp_path: Path):
    app, user_id, theme_id = _seed_app(tmp_path)
    headers = {"Origin": "http://localhost:3001"}

    assert normalize_analogy_universe("Jeu-Video") == "jeu_video"
    assert normalize_analogy_universe("inconnu_xyz") == "auto"

    prompt = build_oscours_path_prompt(
        subject_name="SVT",
        theme_title="Photosynthèse",
        native_language="fr",
        entry_mode="from_scratch",
        target_topic="",
        source_context=None,
        course_context="Chloroplaste + lumière -> glucose",
        profile_xml="<student_profile_data/>",
        include_scientific_diagrams=False,
        analogy_universe="jeu_video",
    )
    assert "Jeu vidéo & Quête" in prompt
    assert "analogy_map" in prompt
    assert "analogy_limit" in prompt
    assert "memory_hook" in prompt

    with TestClient(app) as client:
        login = client.post(
            "/api/auth/login",
            json={"username": "alice_osc", "password": "pass-alice-1234"},
            headers=headers,
        )
        assert login.status_code == 200

        # Création avec univers choisi
        created = client.post(
            f"/api/flashback/oscours/themes/{theme_id}/sessions",
            json={
                "entry_mode": "from_scratch",
                "source_origin": "tab",
                "target_topic": "Photosynthèse",
                "analogy_universe": "jeu_video",
            },
            headers=headers,
        )
        assert created.status_code == 201, created.text
        sess = created.json()
        assert sess["analogy_universe"] == "jeu_video"
        assert "Jeu vidéo" in sess["analogy_universe_label"]
        assert len(sess["steps"]) >= 3
        first_step = sess["steps"][0]
        assert len(first_step["analogy_map"]) >= 2
        assert first_step["analogy_limit"]
        assert first_step["memory_hook"]

        # Escalade avec preferred_universe="cuisine"
        simpler1 = client.post(
            f"/api/flashback/oscours/sessions/{sess['id']}/steps/0/simpler",
            json={"preferred_universe": "cuisine"},
            headers=headers,
        )
        assert simpler1.status_code == 200, simpler1.text
        alt1 = simpler1.json()["steps"][0]["simpler_versions"][0]
        assert "Cuisine" in alt1["angle_label"]
        assert isinstance(alt1["analogy_map"], list)

        # Escalade rétro-compatible sans body
        simpler2 = client.post(
            f"/api/flashback/oscours/sessions/{sess['id']}/steps/0/simpler",
            headers=headers,
        )
        assert simpler2.status_code == 200
        assert len(simpler2.json()["steps"][0]["simpler_versions"]) == 2

        # Export FSRS : le verso inclut l'image mentale (memory_hook)
        exp = client.post(
            f"/api/flashback/oscours/sessions/{sess['id']}/export-fsrs",
            headers=headers,
        )
        assert exp.status_code == 200
        assert exp.json()["created_count"] >= 3

    with app.state.sessions() as db:
        cards = list(
            db.scalars(select(FbFlashcard).where(FbFlashcard.user_id == user_id))
        )
        assert any("**Image mentale :**" in c.back_markdown for c in cards)

        # Rétro-compatibilité : un ancien parcours sans analogy_map ni analogy_universe se sérialise sans erreur
        legacy = FbOscoursSession(
            user_id=user_id,
            theme_id=theme_id,
            entry_mode="from_scratch",
            source_origin="tab",
            target_topic="",
            source_context_json=None,
            title="Ancien parcours",
            summary_markdown="Résumé",
            glossary_json=[],
            steps_json=[{"step_index": 0, "title": "Étape 1", "core_idea": "Idée"}],
            current_step_index=0,
            completed_steps_json=[],
            status="in_progress",
            model_id="demo/legacy",
        )
        db.add(legacy)
        db.flush()
        ser = serialize_oscours_session(legacy)
        assert ser["analogy_universe"] == "auto"
        assert ser["steps"][0]["analogy_map"] == []
        assert ser["steps"][0]["analogy_limit"] == ""
        assert ser["steps"][0]["memory_hook"] == ""
