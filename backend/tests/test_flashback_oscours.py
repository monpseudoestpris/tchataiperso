from __future__ import annotations

from pathlib import Path

from alembic import command
from alembic.config import Config as AlembicConfig
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect

from app.auth import hash_password
from app.config import Settings
from app.flashback.models import Course, Subject, Theme
from app.main import create_app
from app.models import Base, User

BACKEND_DIR = Path(__file__).resolve().parents[1]


def _make_app(tmp_path: Path, db_name: str):
    settings = Settings(
        _env_file=None,
        demo_mode=True,
        database_url=f"sqlite:///{tmp_path / db_name}",
        app_data_dir=tmp_path / "data",
        uploads_dir=tmp_path / "uploads",
        finance_data_dir=tmp_path / "finance",
        brain_data_dir=tmp_path / "brain",
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    return app


def test_alembic_0056_oscours_upgrade_downgrade_upgrade(tmp_path: Path, monkeypatch) -> None:
    db_url = f"sqlite:///{tmp_path / 'alembic_0056.db'}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    cfg = AlembicConfig(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    cfg.set_main_option("sqlalchemy.url", db_url)

    command.upgrade(cfg, "0056_add_fb_oscours_sessions")
    engine = create_engine(db_url)
    assert "fb_oscours_sessions" in inspect(engine).get_table_names()

    command.downgrade(cfg, "0055_add_fb_theme_methodo_cards")
    assert "fb_oscours_sessions" not in inspect(engine).get_table_names()

    command.upgrade(cfg, "0056_add_fb_oscours_sessions")
    assert "fb_oscours_sessions" in inspect(engine).get_table_names()
    engine.dispose()


def test_oscours_full_lifecycle_and_user_isolation(tmp_path: Path) -> None:
    app = _make_app(tmp_path, "oscours_lifecycle.db")
    with app.state.sessions() as db:
        alice = User(username="alice", password_hash=hash_password("AlicePass123!"), is_admin=True)
        bob = User(username="bob", password_hash=hash_password("BobSecretPass123!"), is_admin=False)
        db.add_all([alice, bob])
        db.flush()
        subj = Subject(user_id=alice.id, name="Mathématiques")
        db.add(subj)
        db.flush()
        theme = Theme(user_id=alice.id, subject_id=subj.id, title="Fonctions affines")
        db.add(theme)
        db.flush()
        course = Course(
            user_id=alice.id,
            theme_id=theme.id,
            title="Les fonctions affines",
            ocr_markdown="# Définition\nUne fonction affine s'écrit $f(x) = ax + b$.\n## Coefficient directeur\nLe nombre $a$ mesure la pente.",
        )
        db.add(course)
        db.commit()
        theme_id = theme.id

    headers = {"Origin": "http://localhost:3001"}

    # Anonyme -> 401
    with TestClient(app) as anon:
        assert anon.get(f"/api/flashback/oscours/themes/{theme_id}/sessions").status_code == 401

    with TestClient(app) as client_alice:
        r_login = client_alice.post(
            "/api/auth/login",
            json={"username": "alice", "password": "AlicePass123!"},
            headers=headers,
        )
        assert r_login.status_code == 200

        # Création session Oscours (201)
        r_create = client_alice.post(
            f"/api/flashback/oscours/themes/{theme_id}/sessions",
            json={
                "entry_mode": "contextual_sos",
                "source_origin": "quiz",
                "target_topic": "Coefficient directeur",
                "source_context": {"question": "Que représente a dans f(x)=ax+b ?"},
            },
            headers=headers,
        )
        assert r_create.status_code == 201
        sess = r_create.json()
        session_id = sess["id"]
        assert len(sess["steps"]) >= 3
        assert sess["status"] == "in_progress"

        # Liste des sessions + concepts suggérés
        r_list = client_alice.get(f"/api/flashback/oscours/themes/{theme_id}/sessions")
        assert r_list.status_code == 200
        list_data = r_list.json()
        assert len(list_data["sessions"]) == 1
        assert isinstance(list_data["suggested_topics"], list)

        # Progression PATCH
        r_prog = client_alice.patch(
            f"/api/flashback/oscours/sessions/{session_id}/progress",
            json={"current_step_index": 1, "completed_steps": [0], "mark_completed": False},
            headers=headers,
        )
        assert r_prog.status_code == 200
        assert r_prog.json()["current_step_index"] == 1
        assert r_prog.json()["completed_steps"] == [0]

        # Encore plus simple (4 max, 5e -> 422)
        for expected_count in (1, 2, 3, 4):
            r_simpler = client_alice.post(
                f"/api/flashback/oscours/sessions/{session_id}/steps/0/simpler",
                headers=headers,
            )
            assert r_simpler.status_code == 200
            assert len(r_simpler.json()["steps"][0]["simpler_versions"]) == expected_count
        r_simpler_cap = client_alice.post(
            f"/api/flashback/oscours/sessions/{session_id}/steps/0/simpler",
            headers=headers,
        )
        assert r_simpler_cap.status_code == 422

        # Poser une question bête
        r_ask = client_alice.post(
            f"/api/flashback/oscours/sessions/{session_id}/steps/0/ask",
            json={"question": "Pourquoi on appelle ça une fonction affine ?"},
            headers=headers,
        )
        assert r_ask.status_code == 200
        qa_list = r_ask.json()["steps"][0]["dumb_qa"]
        assert len(qa_list) == 1
        assert "affine" in qa_list[0]["question"]
        assert qa_list[0]["answer_markdown"].strip()

        # Illustration Nano Banana 3 (génération + stockage coffre + GET + nosniff)
        r_img_gen = client_alice.post(
            f"/api/flashback/oscours/sessions/{session_id}/steps/0/illustration",
            json={"force": False},
            headers=headers,
        )
        assert r_img_gen.status_code == 200
        img_url = r_img_gen.json()["steps"][0]["image_url"]
        assert img_url and "/steps/0/illustration" in img_url
        r_img_get = client_alice.get(img_url)
        assert r_img_get.status_code == 200
        assert r_img_get.headers.get("x-content-type-options") == "nosniff"
        assert len(r_img_get.content) > 20

        # Export FSRS dédupliqué
        r_exp1 = client_alice.post(
            f"/api/flashback/oscours/sessions/{session_id}/export-fsrs",
            headers=headers,
        )
        assert r_exp1.status_code == 200
        assert r_exp1.json()["created_count"] >= 3
        r_exp2 = client_alice.post(
            f"/api/flashback/oscours/sessions/{session_id}/export-fsrs",
            headers=headers,
        )
        assert r_exp2.status_code == 200
        assert r_exp2.json()["created_count"] == 0
        assert r_exp2.json()["skipped_count"] >= 3

        # Isolation croisée : Bob ne peut rien voir/modifier/supprimer (-> 404)
        with TestClient(app) as client_bob:
            r_bob = client_bob.post(
                "/api/auth/login",
                json={"username": "bob", "password": "BobSecretPass123!"},
                headers=headers,
            )
            assert r_bob.status_code == 200
            assert client_bob.get(f"/api/flashback/oscours/sessions/{session_id}").status_code == 404
            assert (
                client_bob.get(
                    f"/api/flashback/oscours/sessions/{session_id}/steps/0/illustration"
                ).status_code
                == 404
            )
            assert (
                client_bob.post(
                    f"/api/flashback/oscours/sessions/{session_id}/steps/0/simpler",
                    headers=headers,
                ).status_code
                == 404
            )
            assert (
                client_bob.delete(
                    f"/api/flashback/oscours/sessions/{session_id}",
                    headers=headers,
                ).status_code
                == 404
            )

        # Suppression par Alice -> 204
        r_del = client_alice.delete(
            f"/api/flashback/oscours/sessions/{session_id}",
            headers=headers,
        )
        assert r_del.status_code == 204
        assert client_alice.get(f"/api/flashback/oscours/sessions/{session_id}").status_code == 404


def test_oscours_never_falls_back_to_demo_payload_in_production_and_salvages_truncated_json(
    tmp_path: Path,
) -> None:
    import pytest

    from app.flashback.ai.contracts import AiProviderError, GenerationResult
    from app.flashback.config_adapter import FlashbackSettingsAdapter
    from app.flashback.oscours_engine import generate_oscours_session

    app = _make_app(tmp_path, "oscours_prod_guard.db")
    prod_settings = FlashbackSettingsAdapter(
        Settings(
            _env_file=None,
            demo_mode=False,
            database_url=f"sqlite:///{tmp_path / 'oscours_prod_guard.db'}",
            app_data_dir=tmp_path / "data",
            uploads_dir=tmp_path / "uploads",
            finance_data_dir=tmp_path / "finance",
            brain_data_dir=tmp_path / "brain",
        )
    )

    with app.state.sessions() as db:
        u = User(username="claire", password_hash=hash_password("ClairePass123!"), is_admin=True)
        db.add(u)
        db.flush()
        subj = Subject(user_id=u.id, name="Mathématiques")
        db.add(subj)
        db.flush()
        theme = Theme(user_id=u.id, subject_id=subj.id, title="Fonctions")
        db.add(theme)
        db.flush()
        db.add(Course(user_id=u.id, theme_id=theme.id, title="Fonctions", ocr_markdown="Cours fonctions."))
        db.commit()

        class BrokenAdapter:
            def __init__(self) -> None:
                self.calls = 0

            def generate_text(self, req, route):
                self.calls += 1
                return GenerationResult(text="not json at all", model_id="google/gemini-4-neon")

        broken = BrokenAdapter()
        with pytest.raises(AiProviderError):
            generate_oscours_session(
                db,
                user_id=u.id,
                theme_id=theme.id,
                entry_mode="specific_concept",
                source_origin="tab",
                target_topic="Antécédent",
                source_context=None,
                settings=prod_settings,
                vertex=broken,  # type: ignore[arg-type]
            )
        assert broken.calls == 2

        class TruncatedJsonAdapter:
            def generate_text(self, req, route):
                return GenerationResult(
                    text=(
                        '{"title": "Comprendre l\'antécédent", "summary_markdown": "- Idée clé", '
                        '"steps": [{"title": "Remonter la machine", "core_idea": "Trouver le nombre de départ.", '
                        '"analogy_markdown": "Comme retrouver les fruits à partir du jus.", '
                        '"image_prompt": "Jus de pomme vers pommes", "diagram_markdown": "", '
                        '"jargon_items": [{"term": "Antécédent", "simple": "Nombre de départ"}], '
                        '"course_link_markdown": "Résoudre f(x)=y."}, {"title": "tronqué...'
                    ),
                    model_id="google/gemini-4-neon",
                )

        res = generate_oscours_session(
            db,
            user_id=u.id,
            theme_id=theme.id,
            entry_mode="specific_concept",
            source_origin="tab",
            target_topic="Antécédent",
            source_context=None,
            settings=prod_settings,
            vertex=TruncatedJsonAdapter(),  # type: ignore[arg-type]
        )
        assert res["title"] == "Comprendre l'antécédent"
        assert len(res["steps"]) == 1
        assert "Mode actif" not in res["steps"][0]["course_link_markdown"]


def test_oscours_diagnostic_quiz_endpoint_isolation_and_prod_guard(tmp_path: Path) -> None:
    import pytest

    from app.flashback.ai.contracts import AiProviderError, GenerationResult
    from app.flashback.config_adapter import FlashbackSettingsAdapter
    from app.flashback.oscours_diagnostic import generate_oscours_diagnostic_quiz
    from app.flashback.oscours_prompts import build_oscours_path_prompt

    app = _make_app(tmp_path, "oscours_diag.db")
    with app.state.sessions() as db:
        alice = User(username="alice_d", password_hash=hash_password("AlicePass123!"), is_admin=True)
        bob = User(username="bob_d", password_hash=hash_password("BobSecretPass123!"), is_admin=False)
        db.add_all([alice, bob])
        db.flush()
        subj = Subject(user_id=alice.id, name="Mathématiques")
        db.add(subj)
        db.flush()
        theme = Theme(user_id=alice.id, subject_id=subj.id, title="Dérivation")
        db.add(theme)
        db.flush()
        db.add(
            Course(
                user_id=alice.id,
                theme_id=theme.id,
                title="Nombre dérivé",
                ocr_markdown="# Nombre dérivé\nLe nombre dérivé $f'(a)$ est le coefficient directeur de la tangente.",
            )
        )
        db.commit()
        alice_id = alice.id
        theme_id = theme.id

    headers = {"Origin": "http://localhost:3001"}

    # Anonyme -> 401
    with TestClient(app) as anon:
        assert (
            anon.post(
                f"/api/flashback/oscours/themes/{theme_id}/diagnostic-quiz",
                json={"target_topic": ""},
                headers=headers,
            ).status_code
            == 401
        )

    # Alice -> 200 avec 4 questions progressives
    with TestClient(app) as client_alice:
        assert (
            client_alice.post(
                "/api/auth/login",
                json={"username": "alice_d", "password": "AlicePass123!"},
                headers=headers,
            ).status_code
            == 200
        )
        r_diag = client_alice.post(
            f"/api/flashback/oscours/themes/{theme_id}/diagnostic-quiz",
            json={"target_topic": "Tangente"},
            headers=headers,
        )
        assert r_diag.status_code == 200
        payload = r_diag.json()
        assert payload["theme_id"] == theme_id
        assert payload["target_topic"] == "Tangente"
        assert len(payload["questions"]) == 4
        assert [q["level"] for q in payload["questions"]] == ["base", "concept", "application", "nuance"]
        for q in payload["questions"]:
            assert len(q["choices"]) == 3
            assert 0 <= q["correct_index"] < len(q["choices"])
            assert q["concept_tag"].strip()
            assert q["explanation"].strip()

        # Rejet champ inconnu -> 422
        assert (
            client_alice.post(
                f"/api/flashback/oscours/themes/{theme_id}/diagnostic-quiz",
                json={"target_topic": "", "unexpected_field": 1},
                headers=headers,
            ).status_code
            == 422
        )

    # Bob (autre utilisateur) -> 404
    with TestClient(app) as client_bob:
        assert (
            client_bob.post(
                "/api/auth/login",
                json={"username": "bob_d", "password": "BobSecretPass123!"},
                headers=headers,
            ).status_code
            == 200
        )
        assert (
            client_bob.post(
                f"/api/flashback/oscours/themes/{theme_id}/diagnostic-quiz",
                json={"target_topic": ""},
                headers=headers,
            ).status_code
            == 404
        )

    # Garde production : jamais de repli démo si réponse LLM cassée (2 tentatives -> AiProviderError)
    prod_settings = FlashbackSettingsAdapter(
        Settings(
            _env_file=None,
            demo_mode=False,
            database_url=f"sqlite:///{tmp_path / 'oscours_diag.db'}",
            app_data_dir=tmp_path / "data",
            uploads_dir=tmp_path / "uploads",
            finance_data_dir=tmp_path / "finance",
            brain_data_dir=tmp_path / "brain",
        )
    )
    with app.state.sessions() as db:

        class BrokenDiagAdapter:
            def __init__(self) -> None:
                self.calls = 0

            def generate_text(self, req, route):
                self.calls += 1
                return GenerationResult(text="invalid json", model_id="google/gemini-4-neon")

        broken = BrokenDiagAdapter()
        with pytest.raises(AiProviderError):
            generate_oscours_diagnostic_quiz(
                db,
                user_id=alice_id,
                theme_id=theme_id,
                target_topic="",
                settings=prod_settings,
                vertex=broken,  # type: ignore[arg-type]
            )
        assert broken.calls == 2

    # Vérifie que le prompt Oscours exploite explicitement le bilan diagnostic
    prompt = build_oscours_path_prompt(
        subject_name="Mathématiques",
        theme_title="Dérivation",
        native_language="fr",
        entry_mode="specific_concept",
        target_topic="Signe de f'(x)",
        source_context={
            "diagnostic_verdict": "partial",
            "score": 2,
            "total": 4,
            "mastered_concepts": ["Tangente"],
            "weak_concepts": ["Signe de f'(x)"],
            "missed_questions": [{"question": "Quand f est croissante ?", "concept_tag": "Signe de f'(x)"}],
        },
        course_context="Cours dérivation",
        profile_xml="",
        include_scientific_diagrams=True,
    )
    assert "BILAN DU MINI-QUIZ DIAGNOSTIC" in prompt
    assert "Tangente" in prompt
    assert "Signe de f'(x)" in prompt


def test_oscours_concurrent_step_illustration_preserves_other_step_updates(tmp_path: Path) -> None:
    """Régression : une génération d'image lente sur l'étape 0 ne doit pas écraser une écriture concurrente sur l'étape 1."""
    from app.flashback.config_adapter import FlashbackSettingsAdapter
    from app.flashback.models_learning import OscoursSession
    from app.flashback.oscours_engine import (
        generate_oscours_session,
        generate_oscours_step_illustration,
    )

    app = _make_app(tmp_path, "oscours_race.db")
    prod_settings = FlashbackSettingsAdapter(
        Settings(
            _env_file=None,
            demo_mode=False,
            database_url=f"sqlite:///{tmp_path / 'oscours_race.db'}",
            app_data_dir=tmp_path / "data",
            uploads_dir=tmp_path / "uploads",
            finance_data_dir=tmp_path / "finance",
            brain_data_dir=tmp_path / "brain",
        )
    )
    demo_settings = FlashbackSettingsAdapter(
        Settings(
            _env_file=None,
            demo_mode=True,
            database_url=f"sqlite:///{tmp_path / 'oscours_race.db'}",
            app_data_dir=tmp_path / "data",
            uploads_dir=tmp_path / "uploads",
            finance_data_dir=tmp_path / "finance",
            brain_data_dir=tmp_path / "brain",
        )
    )

    with app.state.sessions() as db:
        u = User(username="nina", password_hash=hash_password("NinaPass123!"), is_admin=True)
        db.add(u)
        db.flush()
        subj = Subject(user_id=u.id, name="SVT")
        db.add(subj)
        db.flush()
        theme = Theme(user_id=u.id, subject_id=subj.id, title="Métabolisme")
        db.add(theme)
        db.flush()
        db.add(Course(user_id=u.id, theme_id=theme.id, title="Métabolisme", ocr_markdown="Cours SVT."))
        db.commit()
        user_id = u.id
        theme_id = theme.id

        created = generate_oscours_session(
            db,
            user_id=user_id,
            theme_id=theme_id,
            entry_mode="from_scratch",
            source_origin="tab",
            target_topic="",
            source_context=None,
            settings=demo_settings,
            vertex=None,  # type: ignore[arg-type]
        )
        session_id = created["id"]

    # Pendant que l'image de l'étape 0 est générée, une requête concurrente enregistre l'image de l'étape 1
    # et ajoute une Q&R sur l'étape 1 dans une autre session DB.
    png_bytes = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32

    class ConcurrentImageAdapter:
        def generate_slide_image(self, *, prompt: str, aspect_ratio: str = "16:9"):
            with app.state.sessions() as other_db:
                other_sess = other_db.get(OscoursSession, session_id)
                assert other_sess is not None
                other_steps = [dict(s) for s in (other_sess.steps_json or [])]
                other_steps[1]["image_storage_path"] = f"{user_id}/oscours/{session_id}_step_1.png"
                other_steps[1]["image_mime"] = "image/png"
                other_steps[1]["image_version"] = 1
                other_steps[1]["dumb_qa"] = [
                    {"question": "Q concurrente", "answer_markdown": "Réponse sauvée"}
                ]
                other_sess.steps_json = other_steps
                other_db.commit()
            return png_bytes, "image/png"

    with app.state.sessions() as db:
        sess = db.get(OscoursSession, session_id)
        assert sess is not None
        updated = generate_oscours_step_illustration(
            db,
            user_id=user_id,
            session=sess,
            step_index=0,
            settings=prod_settings,
            vertex=ConcurrentImageAdapter(),  # type: ignore[arg-type]
            force=True,
        )

    assert updated["steps"][0]["image_url"] is not None
    assert updated["steps"][1]["image_url"] is not None
    assert len(updated["steps"][1]["dumb_qa"]) == 1



