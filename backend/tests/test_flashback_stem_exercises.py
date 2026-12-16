"""Tests complets du module Exercices Maths & Physique (`/api/flashback/stem/*`)."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.auth import hash_password
from app.config import Settings
from app.flashback.models import FbSubject, FbTheme
from app.flashback.models_learning import FbFailedQuestionEntry, FbFlashcard
from app.flashback.stem_exercises_engine import check_numeric_answer, safe_eval_numeric_expression
from app.main import create_app
from app.models import Base, User


def test_safe_eval_numeric_expression_and_tolerances() -> None:
    assert abs((safe_eval_numeric_expression("19,6 N") or 0) - 19.6) < 1e-6
    assert abs((safe_eval_numeric_expression("a = 4.9 m/s²") or 0) - 4.9) < 1e-6
    assert abs((safe_eval_numeric_expression("sqrt(2)/2") or 0) - 0.70710678) < 1e-6
    assert abs((safe_eval_numeric_expression("1,5 * 10^-3 J") or 0) - 0.0015) < 1e-9
    # Rejet des tentatives d'injection / appels arbitraires
    assert safe_eval_numeric_expression("__import__('os').system('id')") is None
    assert safe_eval_numeric_expression("open('/etc/passwd').read()") is None
    assert safe_eval_numeric_expression("2**10000") is None

    ok, val = check_numeric_answer("17,0 N", 16.97, tolerance_pct=2.0)
    assert ok is True
    assert val is not None and abs(val - 17.0) < 1e-6

    ko, _ = check_numeric_answer("12 N", 16.97, tolerance_pct=2.0)
    assert ko is False


def test_stem_exercises_end_to_end_hints_grading_fsrs_and_isolation(tmp_path: Path) -> None:
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path}/stem_exos.db",
        app_data_dir=str(tmp_path / "appdata"),
        brain_data_dir=str(tmp_path / "braindata"),
        demo_mode=True,
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    origin = settings.origins[0]

    with app.state.sessions() as db:
        u1 = User(username="alice", password_hash=hash_password("SecretPass123!"), is_admin=True)
        u2 = User(username="bob", password_hash=hash_password("SecretPass123!"), is_admin=False)
        db.add_all([u1, u2])
        db.flush()
        subj = FbSubject(user_id=u1.id, name="Physique", color_token="indigo", icon_name="atom")
        db.add(subj)
        db.flush()
        theme = FbTheme(user_id=u1.id, subject_id=subj.id, title="Mécanique Newtonienne")
        db.add(theme)
        db.commit()
        theme_id = theme.id
        u1_id = u1.id

    with TestClient(app) as c1, TestClient(app) as c2:
        assert c1.post("/api/auth/login", json={"username": "alice", "password": "SecretPass123!"}, headers={"Origin": origin}).status_code == 200
        assert c2.post("/api/auth/login", json={"username": "bob", "password": "SecretPass123!"}, headers={"Origin": origin}).status_code == 200

        # 1. Génération liée au thème (Physique, plan incliné)
        gen_resp = c1.post(
            f"/api/flashback/stem/themes/{theme_id}/generate",
            json={
                "discipline": "physics",
                "level": "terminale",
                "exercise_format": "guided_steps",
                "visual_types": ["mechanics"],
                "topic_prompt": "Plan incliné sans frottement",
            },
            headers={"Origin": origin},
        )
        assert gen_resp.status_code == 201, gen_resp.text
        exo = gen_resp.json()
        exo_id = exo["id"]
        assert "```clair-mechanics" in exo["statement_markdown"]
        assert len(exo["questions"]) == 3
        # Règle pédagogique : pas de solution révélée avant soumission
        assert "solution_markdown" not in exo["questions"][0]
        assert exo["questions"][0]["revealed_hints"] == []
        assert exo["questions"][0]["total_hints"] == 3

        # 2. Isolation stricte : Bob reçoit 404
        assert c2.get(f"/api/flashback/stem/sessions/{exo_id}").status_code == 404
        assert c2.post(f"/api/flashback/stem/sessions/{exo_id}/hint", json={"question_id": "q1"}, headers={"Origin": origin}).status_code == 404

        # 3. Révélation progressive d'indices 1 -> 2
        h1 = c1.post(f"/api/flashback/stem/sessions/{exo_id}/hint", json={"question_id": "q1"}, headers={"Origin": origin})
        assert h1.status_code == 200
        assert len(h1.json()["questions"][0]["revealed_hints"]) == 1

        h2 = c1.post(f"/api/flashback/stem/sessions/{exo_id}/hint", json={"question_id": "q1"}, headers={"Origin": origin})
        assert h2.status_code == 200
        assert len(h2.json()["questions"][0]["revealed_hints"]) == 2

        # 4. Soumission (q1 juste, q2 juste avec unité, q3 fausse -> carnet d'erreurs)
        sub = c1.post(
            f"/api/flashback/stem/sessions/{exo_id}/submit",
            json={"answers": {"q1": "19,6 N", "q2": "4.9 m/s²", "q3": "10 N"}},
            headers={"Origin": origin},
        )
        assert sub.status_code == 200
        graded = sub.json()
        assert graded["status"] == "graded"
        assert graded["score_20"] == 14.0
        assert "solution_markdown" in graded["questions"][0]
        results = {r["question_id"]: r for r in graded["grading"]["results"]}
        assert results["q1"]["is_correct"] is True
        assert results["q2"]["is_correct"] is True
        assert results["q3"]["is_correct"] is False

        # 5. Vérifie l'enregistrement de q3 dans le carnet d'erreurs + pont FSRS
        with app.state.sessions() as db:
            failed = db.scalars(select(FbFailedQuestionEntry).where(FbFailedQuestionEntry.user_id == u1_id)).all()
            assert len(failed) == 1

        fc_resp = c1.post(
            f"/api/flashback/stem/sessions/{exo_id}/flashcards",
            json={},
            headers={"Origin": origin},
        )
        assert fc_resp.status_code == 201
        assert fc_resp.json()["created_count"] == 1
        with app.state.sessions() as db:
            cards = db.scalars(select(FbFlashcard).where(FbFlashcard.user_id == u1_id)).all()
            assert len(cards) == 1

        # 6. Correction inline depuis le Tchat + sauvegarde depuis le Tchat
        inline = c1.post(
            "/api/flashback/stem/grade-inline",
            json={
                "question_id": "q1",
                "prompt_markdown": "Calculer f'(2)",
                "question_type": "numeric",
                "expected_answer": "9",
                "expected_numeric": 9.0,
                "student_answer": "9",
            },
            headers={"Origin": origin},
        )
        assert inline.status_code == 200
        assert inline.json()["is_correct"] is True

        saved = c1.post(
            "/api/flashback/stem/save-from-chat",
            json={
                "theme_id": theme_id,
                "discipline": "math",
                "level": "premiere",
                "title": "Exo sauvegardé du tchat",
                "statement_markdown": "Soit $f(x)=x^2$.",
                "questions": [{"id": "q1", "prompt_markdown": "Calculer f(3)", "question_type": "numeric", "expected_answer": "9", "expected_numeric": 9}],
                "visual_types": ["plot"],
            },
            headers={"Origin": origin},
        )
        assert saved.status_code == 201
        assert saved.json()["source_origin"] == "chat"

        lst = c1.get(f"/api/flashback/stem/sessions?theme_id={theme_id}")
        assert lst.status_code == 200
        assert len(lst.json()) == 2


def test_stem_engine_live_adapter_without_is_configured_method(tmp_path: Path) -> None:
    """Régression HTTP 500 : ClairAiAdapter n'a pas `is_configured()` et ModelRouter attend `task=`."""
    import asyncio
    import json

    from app.config import Settings
    from app.flashback.ai.contracts import GenerationRequest, GenerationResult, ModelRouteDecision
    from app.flashback.config_adapter import FlashbackSettingsAdapter
    from app.flashback.stem_exercises_engine import generate_stem_exercise, grade_single_question

    app = create_app(
        Settings(
            _env_file=None,
            database_url=f"sqlite:///{tmp_path / 'stem_live.db'}",
            app_data_dir=tmp_path / "data",
            demo_mode=False,
        )
    )
    fb_settings = FlashbackSettingsAdapter(app.state.settings)

    class _ClairLikeAdapter:
        """Simule ClairAiAdapter : expose `generate_text(req, route)` mais PAS `is_configured()`."""

        def __init__(self) -> None:
            self.calls: list[tuple[GenerationRequest, ModelRouteDecision]] = []

        def generate_text(
            self, req: GenerationRequest, route: ModelRouteDecision
        ) -> GenerationResult:
            self.calls.append((req, route))
            if "correcteur" in req.system_instruction.lower():
                body = json.dumps(
                    {
                        "is_correct": True,
                        "ratio": 1.0,
                        "feedback_markdown": "Excellente démonstration.",
                    }
                )
            else:
                body = json.dumps(
                    {
                        "title": "Images et antécédents",
                        "statement_markdown": "Soit $f(x) = 2x - 3$.",
                        "questions": [
                            {
                                "id": "q1",
                                "prompt_markdown": "Calculer $f(4)$.",
                                "question_type": "numeric",
                                "expected_answer": "5",
                                "expected_numeric": 5,
                                "hints": ["Remplace x par 4", "2*4 - 3", "8 - 3"],
                                "solution_markdown": "$f(4) = 5$.",
                                "points": 10,
                            },
                            {
                                "id": "q2",
                                "prompt_markdown": "Expliquer pourquoi $f$ est croissante.",
                                "question_type": "open",
                                "expected_answer": "Coefficient directeur positif (2 > 0)",
                                "hints": ["Fonction affine", "Signe de a", "a = 2 > 0"],
                                "solution_markdown": "Car $a = 2 > 0$.",
                                "points": 10,
                            },
                        ],
                    }
                )
            return GenerationResult(text=body, model_id=route.model_id)

    from app.models import Base, User

    adapter = _ClairLikeAdapter()
    assert not hasattr(adapter, "is_configured")

    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        user = User(username="stem_live_user", password_hash=hash_password("pass-stem-123"))
        db.add(user)
        db.commit()
        db.refresh(user)

        session = asyncio.run(
            generate_stem_exercise(
                db,
                fb_settings,
                adapter,  # type: ignore[arg-type]
                user_id=user.id,
                theme_id=None,
                discipline="math",
                level="seconde",
                exercise_format="guided_steps",
                visual_types=["plot"],
                topic_prompt="Calcul d'images et antécédents",
            )
        )
        assert session.title == "Images et antécédents"
        assert session.model_id != "demo-stem"
        assert len(session.questions_json) == 2

        open_grade = asyncio.run(
            grade_single_question(
                fb_settings,
                adapter,  # type: ignore[arg-type]
                session.questions_json[1],
                "Le coefficient directeur vaut 2 qui est positif.",
            )
        )
        assert open_grade["is_correct"] is True
        assert open_grade["earned_points"] == 10.0
        assert len(adapter.calls) == 2
        assert isinstance(adapter.calls[0][0], GenerationRequest)


def test_stem_image_upload_validation_and_routes(tmp_path: Path) -> None:
    """Vérifie la sécurité upload (magic bytes, 10 Mo, max 3), isolation 404 et suggestions Neon."""
    from app.flashback.stem_exercise_modes import (
        MAX_STEM_IMAGE_BYTES,
        StemUploadValidationError,
        validate_stem_reference_images,
    )

    valid_png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
    valid_jpeg = b"\xff\xd8\xff\xe0" + b"\x00" * 32
    valid_webp = b"RIFF\x20\x00\x00\x00WEBP" + b"\x00" * 32

    parts = validate_stem_reference_images(
        [("exo1.png", valid_png), ("exo2.jpg", valid_jpeg), ("exo3.webp", valid_webp)]
    )
    assert [p.mime_type for p in parts] == ["image/png", "image/jpeg", "image/webp"]

    # Faux MIME / texte déguisé en .png -> 400
    try:
        validate_stem_reference_images([("fake.png", b"<html>not a png</html>")])
        raise AssertionError("Devait lever StemUploadValidationError")
    except StemUploadValidationError as exc:
        assert exc.status_code == 400

    # Trop d'images (> 3) -> 400
    try:
        validate_stem_reference_images([(f"p{i}.png", valid_png) for i in range(4)])
        raise AssertionError("Devait lever StemUploadValidationError")
    except StemUploadValidationError as exc:
        assert exc.status_code == 400

    # Dépassement 10 Mo -> 413
    try:
        validate_stem_reference_images([("huge.png", valid_png + b"\x00" * MAX_STEM_IMAGE_BYTES)])
        raise AssertionError("Devait lever StemUploadValidationError")
    except StemUploadValidationError as exc:
        assert exc.status_code == 413

    # Routes HTTP complètes (mode démo + isolation cross-user)
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path}/stem_modes.db",
        app_data_dir=str(tmp_path / "appdata"),
        brain_data_dir=str(tmp_path / "braindata"),
        demo_mode=True,
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    origin = settings.origins[0]

    with app.state.sessions() as db:
        u1 = User(username="alice", password_hash=hash_password("SecretPass123!"), is_admin=True)
        u2 = User(username="bob", password_hash=hash_password("SecretPass123!"), is_admin=False)
        db.add_all([u1, u2])
        db.flush()
        subj = FbSubject(user_id=u1.id, name="Maths", color_token="violet", icon_name="sigma")
        db.add(subj)
        db.flush()
        theme = FbTheme(user_id=u1.id, subject_id=subj.id, title="Fonctions")
        db.add(theme)
        db.commit()
        theme_id = theme.id

    with TestClient(app) as c1, TestClient(app) as c2:
        assert c1.post("/api/auth/login", json={"username": "alice", "password": "SecretPass123!"}, headers={"Origin": origin}).status_code == 200
        assert c2.post("/api/auth/login", json={"username": "bob", "password": "SecretPass123!"}, headers={"Origin": origin}).status_code == 200

        # Mode 1 : upload valide PNG -> 201
        gen_img = c1.post(
            f"/api/flashback/stem/themes/{theme_id}/generate-from-image",
            files=[("images", ("feuille_exo.png", valid_png, "image/png"))],
            data={
                "discipline": "math",
                "level": "seconde",
                "exercise_format": "guided_steps",
                "visual_types": '["plot","variation"]',
                "topic_prompt": "Refais l'exercice 2 avec d'autres valeurs",
            },
            headers={"Origin": origin},
        )
        assert gen_img.status_code == 201, gen_img.text
        img_dto = gen_img.json()
        assert img_dto["topic_prompt"].startswith("[Photo d'exo]")
        assert len(img_dto["questions"]) >= 3

        # Mode 1 : faux PNG -> 400
        bad_img = c1.post(
            f"/api/flashback/stem/themes/{theme_id}/generate-from-image",
            files=[("images", ("evil.png", b"<script>alert(1)</script>", "image/png"))],
            data={"discipline": "math", "level": "seconde"},
            headers={"Origin": origin},
        )
        assert bad_img.status_code == 400

        # Mode 1 : isolation cross-user -> 404
        bob_img = c2.post(
            f"/api/flashback/stem/themes/{theme_id}/generate-from-image",
            files=[("images", ("exo.png", valid_png, "image/png"))],
            data={"discipline": "math", "level": "seconde"},
            headers={"Origin": origin},
        )
        assert bob_img.status_code == 404

        # Mode 2 : suggestions Neon (8+ propositions, cache, force_refresh, isolation 404)
        s1 = c1.post(
            f"/api/flashback/stem/themes/{theme_id}/suggestions",
            json={"discipline": "math", "level": "seconde", "force_refresh": False},
            headers={"Origin": origin},
        )
        assert s1.status_code == 200, s1.text
        s1_data = s1.json()
        assert len(s1_data["suggestions"]) >= 8
        assert s1_data["cached"] is False
        assert {"id", "title", "category", "summary", "difficulty_badge", "topic_prompt"} <= set(
            s1_data["suggestions"][0].keys()
        )

        s2 = c1.post(
            f"/api/flashback/stem/themes/{theme_id}/suggestions",
            json={"discipline": "math", "level": "seconde", "force_refresh": False},
            headers={"Origin": origin},
        )
        assert s2.status_code == 200
        assert s2.json()["cached"] is True

        s3 = c1.post(
            f"/api/flashback/stem/themes/{theme_id}/suggestions",
            json={"discipline": "math", "level": "seconde", "force_refresh": True},
            headers={"Origin": origin},
        )
        assert s3.status_code == 200
        assert s3.json()["cached"] is False

        bob_sug = c2.post(
            f"/api/flashback/stem/themes/{theme_id}/suggestions",
            json={"discipline": "math", "level": "seconde"},
            headers={"Origin": origin},
        )
        assert bob_sug.status_code == 404


def test_stem_modes_live_neon_and_multimodal_media_parts(tmp_path: Path) -> None:
    """Vérifie hors démo que Mode 1 envoie les MediaPart et Mode 2 route explicitement sur google/gemini-4-neon."""
    import asyncio
    import json

    from app.config import Settings
    from app.flashback.ai.contracts import GenerationRequest, GenerationResult, MediaPart, ModelRouteDecision
    from app.flashback.config_adapter import FlashbackSettingsAdapter
    from app.flashback.models import Course, Subject, Theme
    from app.flashback.stem_exercise_modes import (
        NEON_SUGGESTIONS_MODEL,
        generate_stem_exercise_from_images,
        suggest_stem_exercises_for_theme,
    )
    from app.models import Base, User

    app = create_app(
        Settings(
            _env_file=None,
            database_url=f"sqlite:///{tmp_path / 'stem_modes_live.db'}",
            app_data_dir=tmp_path / "data",
            demo_mode=False,
        )
    )
    fb_settings = FlashbackSettingsAdapter(app.state.settings)

    class _RecorderAdapter:
        def __init__(self) -> None:
            self.calls: list[tuple[GenerationRequest, ModelRouteDecision]] = []

        def generate_text(
            self, req: GenerationRequest, route: ModelRouteDecision
        ) -> GenerationResult:
            self.calls.append((req, route))
            if req.media_parts:
                body = json.dumps(
                    {
                        "title": "Variante inédite — Lecture graphique",
                        "statement_markdown": "Soit $g(x) = -2x + 5$.",
                        "questions": [
                            {
                                "id": "q1",
                                "prompt_markdown": "Calculer $g(3)$.",
                                "question_type": "numeric",
                                "expected_answer": "-1",
                                "expected_numeric": -1,
                                "hints": ["Substituer", "-2*3+5", "-6+5"],
                                "solution_markdown": "$g(3) = -1$.",
                                "points": 20,
                            }
                        ],
                    }
                )
            else:
                body = json.dumps(
                    {
                        "suggestions": [
                            {
                                "id": f"sug-{i}",
                                "title": f"Compétence Fonctions #{i}",
                                "category": "Lecture graphique" if i % 2 else "Calcul algébrique",
                                "summary": f"Travailler le point {i} du cours sur les fonctions.",
                                "difficulty_badge": "classique",
                                "discipline": "math",
                                "level": "seconde",
                                "exercise_format": "guided_steps",
                                "visual_types": ["plot"],
                                "topic_prompt": f"Exercice #{i} sur les fonctions",
                            }
                            for i in range(1, 11)
                        ]
                    }
                )
            return GenerationResult(text=body, model_id=route.model_id)

    adapter = _RecorderAdapter()
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        user = User(username="neon_user", password_hash=hash_password("pass-neon-123"))
        db.add(user)
        db.flush()
        subj = Subject(user_id=user.id, name="Mathématiques", color_token="violet")
        db.add(subj)
        db.flush()
        theme = Theme(user_id=user.id, subject_id=subj.id, title="Les Fonctions en Seconde")
        db.add(theme)
        db.flush()
        course = Course(
            user_id=user.id,
            theme_id=theme.id,
            title="Fonctions",
            ocr_markdown="# Fonctions\n\nImages, antécédents, intervalles, courbe représentative.",
        )
        db.add(course)
        db.commit()

        # 1. Multimodal image -> MediaPart transmis
        png_part = MediaPart(mime_type="image/png", data=b"\x89PNG\r\n\x1a\n1234", caption="Exo")
        session = asyncio.run(
            generate_stem_exercise_from_images(
                db,
                fb_settings,
                adapter,  # type: ignore[arg-type]
                user_id=user.id,
                theme_id=theme.id,
                media_parts=[png_part],
                discipline="math",
                level="seconde",
                topic_prompt="Change les valeurs",
            )
        )
        assert session.title == "Variante inédite — Lecture graphique"
        assert len(adapter.calls[0][0].media_parts) == 1
        assert adapter.calls[0][0].media_parts[0].mime_type == "image/png"

        # 2. Suggestions auto -> explicitement routé sur google/gemini-4-neon
        sug_res = asyncio.run(
            suggest_stem_exercises_for_theme(
                db,
                fb_settings,
                adapter,  # type: ignore[arg-type]
                user_id=user.id,
                theme_id=theme.id,
                discipline="math",
                level="seconde",
                force_refresh=True,
            )
        )
        assert sug_res["model_id"] == NEON_SUGGESTIONS_MODEL
        assert adapter.calls[1][1].model_id == "google/gemini-4-neon"
        assert len(sug_res["suggestions"]) == 10

        # 3. Sauvegarde auto DB : 2e appel sans force_refresh -> 0 appel LLM
        calls_before = len(adapter.calls)
        sug_cached = asyncio.run(
            suggest_stem_exercises_for_theme(
                db,
                fb_settings,
                adapter,  # type: ignore[arg-type]
                user_id=user.id,
                theme_id=theme.id,
                discipline="math",
                level="seconde",
                force_refresh=False,
            )
        )
        assert sug_cached["cached"] is True
        assert len(adapter.calls) == calls_before
        assert len(sug_cached["suggestions"]) == 10

        # 4. Ajout manuel + préservation au force_refresh + suppression
        from app.flashback.stem_exercise_modes import (
            add_custom_stem_suggestion,
            delete_stem_suggestion,
        )

        added = add_custom_stem_suggestion(
            db,
            user_id=user.id,
            theme_id=theme.id,
            title="Mon exo perso inéquations",
            description="Comparer graphiquement f(x) < g(x) sur [-5 ; 5]",
            discipline="math",
            level="seconde",
        )
        custom_id = added["suggestions"][0]["id"]
        assert added["suggestions"][0]["is_custom"] is True

        refreshed = asyncio.run(
            suggest_stem_exercises_for_theme(
                db,
                fb_settings,
                adapter,  # type: ignore[arg-type]
                user_id=user.id,
                theme_id=theme.id,
                discipline="math",
                level="seconde",
                force_refresh=True,
            )
        )
        assert any(s["id"] == custom_id and s.get("is_custom") for s in refreshed["suggestions"])

        after_del = delete_stem_suggestion(
            db,
            user_id=user.id,
            theme_id=theme.id,
            suggestion_id=custom_id,
        )
        assert all(s["id"] != custom_id for s in after_del["suggestions"])


def test_flashcards_and_quiz_prompts_include_scientific_diagrams_for_stem_only() -> None:
    from app.flashback.ai.contracts import DifficultyTier
    from app.flashback.pedagogical_prompts import (
        build_flashcards_generation_prompt,
        build_quiz_generation_prompt,
    )

    fc_stem = build_flashcards_generation_prompt(
        subject_name="Mathématiques",
        theme_title="Fonctions",
        difficulty=DifficultyTier.MEDIUM,
        batch_size=5,
        native_language="fr",
        target_language=None,
        is_language_course=False,
        excluded_fronts=[],
        clean_context="Courbes et intervalles",
        self_contained_rules="Autonome",
        include_scientific_diagrams=True,
    )
    assert "clair-plot" in fc_stem
    assert "clair-circuit" in fc_stem
    assert "clair-variation" in fc_stem

    fc_lit = build_flashcards_generation_prompt(
        subject_name="Français",
        theme_title="Romantisme",
        difficulty=DifficultyTier.MEDIUM,
        batch_size=5,
        native_language="fr",
        target_language=None,
        is_language_course=False,
        excluded_fronts=[],
        clean_context="Victor Hugo",
        self_contained_rules="Autonome",
        include_scientific_diagrams=False,
    )
    assert "clair-plot" not in fc_lit

    qz_stem = build_quiz_generation_prompt(
        subject_name="Physique",
        theme_title="Circuits RC",
        difficulty=DifficultyTier.MEDIUM,
        batch_size=5,
        native_language="fr",
        target_language=None,
        is_language_course=False,
        clean_context="Condensateur et résistance",
        self_contained_rules="Autonome",
        include_scientific_diagrams=True,
    )
    assert "clair-circuit" in qz_stem
    assert "clair-plot" in qz_stem


def test_commentary_prof_agrege_modes_and_neon_routing(tmp_path: Path) -> None:
    """Vérifie le routage Gemini 4 Neon sur propose_commentary_topics et les 4 modes Prof Agrégé."""
    import json

    from app.config import Settings
    from app.flashback.ai.contracts import GenerationRequest, GenerationResult, ModelRouteDecision
    from app.flashback.commentary_engine import create_commentary_session, propose_commentary_topics
    from app.flashback.config_adapter import FlashbackSettingsAdapter
    from app.flashback.models import Course, Subject, Theme
    from app.models import Base, User

    app = create_app(
        Settings(
            _env_file=None,
            database_url=f"sqlite:///{tmp_path / 'commentary_agrege.db'}",
            app_data_dir=tmp_path / "data",
            demo_mode=False,
        )
    )
    fb_settings = FlashbackSettingsAdapter(app.state.settings)

    class _FakeVertex:
        def __init__(self) -> None:
            self.calls: list[tuple[GenerationRequest, ModelRouteDecision]] = []

        def generate_text(
            self, req: GenerationRequest, route: ModelRouteDecision
        ) -> GenerationResult:
            self.calls.append((req, route))
            if "tableau de 10 objets" in req.prompt:
                body = json.dumps(
                    [
                        {
                            "title": f"Sujet d'introduction #{i}",
                            "angle": "Tension entre liberté et destin",
                            "discipline_tag": "Français",
                            "suggested_media": ["text"],
                            "why_relevant": "Lien direct avec le cours.",
                        }
                        for i in range(1, 5)
                    ]
                )
            else:
                body = json.dumps(
                    {
                        "documents": [
                            {
                                "doc_type": "text",
                                "title": "Extrait support",
                                "subtitle": "Acte I",
                                "source_credit": "Victor Hugo, 1830",
                                "content_markdown": "Texte d'étude complet.",
                                "show_line_numbers": True,
                            }
                        ],
                        "questions": [
                            {
                                "prompt_markdown": "Rédige l'accroche et la problématique.",
                                "target_doc_ids": ["doc_1"],
                                "expected_points": ["Accroche", "Problématique"],
                                "hint_ladder": ["Situe le contexte", "Formule une question"],
                                "model_answer_markdown": "Exemple d'introduction.",
                            }
                        ],
                    }
                )
            return GenerationResult(text=body, model_id=route.model_id)

    adapter = _FakeVertex()
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        user = User(username="agrege_u", password_hash=hash_password("pass-agrege-123"))
        db.add(user)
        db.flush()
        subj = Subject(user_id=user.id, name="Français", color_token="rose")
        db.add(subj)
        db.flush()
        theme = Theme(user_id=user.id, subject_id=subj.id, title="Le Romantisme")
        db.add(theme)
        db.flush()
        db.add(
            Course(
                user_id=user.id,
                theme_id=theme.id,
                title="Romantisme",
                ocr_markdown="# Le Romantisme\n\nVictor Hugo, lyrisme, drame romantique.",
            )
        )
        db.commit()

        topics_res = propose_commentary_topics(
            db,
            settings=fb_settings,
            vertex=adapter,  # type: ignore[arg-type]
            user_id=user.id,
            theme_id=theme.id,
            exercise_mode="introduction",
        )
        assert topics_res["model_used"] == "google/gemini-4-neon"
        assert adapter.calls[0][1].model_id == "google/gemini-4-neon"
        assert "INTRODUCTION" in adapter.calls[0][0].prompt.upper()
        assert topics_res["exercise_mode"] == "introduction"

        sess = create_commentary_session(
            db,
            settings=fb_settings,
            vertex=adapter,  # type: ignore[arg-type]
            user_id=user.id,
            theme_id=theme.id,
            subject_title="Rédiger l'introduction : le héros romantique",
            exercise_mode="introduction",
        )
        assert sess["exercise_mode"] == "introduction"
        assert "INTRODUCTION" in adapter.calls[1][0].prompt.upper()


def test_difficulty_10_slider_calibration_and_validation(tmp_path: Path) -> None:
    """Vérifie le calibrage difficulté 1..10 (tiers, prompts Flashcards/Quiz/Chat) et la validation 422."""
    from app.flashback.ai.router import DifficultyTier
    from app.flashback.pedagogical_prompts import (
        build_difficulty_10_directive,
        build_flashcards_generation_prompt,
        build_quiz_generation_prompt,
        difficulty_tier_from_level_10,
    )
    from app.flashback.personas_chat import build_persona_system_instruction

    # Mapping 1..10 -> EASY / MEDIUM / HARD
    for lvl in (1, 2, 3):
        assert difficulty_tier_from_level_10(lvl) == DifficultyTier.EASY
    for lvl in (4, 5, 6, 7):
        assert difficulty_tier_from_level_10(lvl) == DifficultyTier.MEDIUM
    for lvl in (8, 9, 10):
        assert difficulty_tier_from_level_10(lvl) == DifficultyTier.HARD

    # Directives texte explicites 1/10 et 10/10
    d1 = build_difficulty_10_directive(1)
    d10 = build_difficulty_10_directive(10)
    assert "1/10" in d1
    assert "10/10" in d10

    # Injection dans Flashcards, Quiz et Chat Personas
    fc_prompt = build_flashcards_generation_prompt(
        subject_name="Mathématiques",
        theme_title="Fonctions",
        difficulty=DifficultyTier.MEDIUM,
        batch_size=5,
        native_language="fr",
        target_language=None,
        is_language_course=False,
        excluded_fronts=[],
        clean_context="Cours de fonctions affines et quadratiques.",
        self_contained_rules="Règles autonomes.",
        difficulty_level=9,
    )
    assert "9/10" in fc_prompt

    qz_prompt = build_quiz_generation_prompt(
        subject_name="Mathématiques",
        theme_title="Fonctions",
        difficulty=DifficultyTier.MEDIUM,
        batch_size=5,
        native_language="fr",
        target_language=None,
        is_language_course=False,
        excluded_stems=[],
        clean_context="Cours de fonctions affines et quadratiques.",
        self_contained_rules="Règles autonomes.",
        difficulty_level=2,
    )
    assert "2/10" in qz_prompt

    from types import SimpleNamespace

    fake_bundle = SimpleNamespace(
        theme_title="Fonctions",
        course_mode="standard",
        native_language="fr",
        target_language=None,
        compiled_markdown="Cours de fonctions.",
        anchor_registry_prompt="[A1] Définition",
    )
    chat_sys = build_persona_system_instruction(
        persona="professor",
        bundle=fake_bundle,  # type: ignore[arg-type]
        profile_xml="<profile />",
        allow_off_course=False,
        difficulty_level=8,
    )
    assert "8/10" in chat_sys

    # Validation HTTP 422 sur difficulty_level hors [1..10]
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path}/diff10_val.db",
        app_data_dir=str(tmp_path / "appdata"),
        brain_data_dir=str(tmp_path / "braindata"),
        demo_mode=True,
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    origin = settings.origins[0]

    with app.state.sessions() as db:
        u1 = User(username="alice", password_hash=hash_password("SecretPass123!"), is_admin=True)
        db.add(u1)
        db.flush()
        subj = FbSubject(user_id=u1.id, name="Maths", color_token="violet", icon_name="sigma")
        db.add(subj)
        db.flush()
        theme = FbTheme(user_id=u1.id, subject_id=subj.id, title="Fonctions")
        db.add(theme)
        db.commit()
        theme_id = theme.id

    with TestClient(app) as client:
        assert client.post(
            "/api/auth/login",
            json={"username": "alice", "password": "SecretPass123!"},
            headers={"Origin": origin},
        ).status_code == 200

        r_low = client.post(
            f"/api/flashback/stem/themes/{theme_id}/generate",
            json={"discipline": "math", "level": "seconde", "difficulty_level": 0},
            headers={"Origin": origin},
        )
        assert r_low.status_code == 422

        r_high = client.post(
            f"/api/flashback/stem/themes/{theme_id}/generate",
            json={"discipline": "math", "level": "seconde", "difficulty_level": 11},
            headers={"Origin": origin},
        )
        assert r_high.status_code == 422

        r_ok = client.post(
            f"/api/flashback/stem/themes/{theme_id}/generate",
            json={"discipline": "math", "level": "seconde", "difficulty_level": 8},
            headers={"Origin": origin},
        )
        assert r_ok.status_code == 201
        orig_id = r_ok.json()["id"]

        # Variante isomorphe (nouvelles valeurs, même principe)
        r_var = client.post(
            f"/api/flashback/stem/sessions/{orig_id}/variant",
            json={"difficulty_level": 7},
            headers={"Origin": origin},
        )
        assert r_var.status_code == 201
        var_data = r_var.json()
        assert var_data["id"] != orig_id
        assert var_data["discipline"] == "math"
        assert var_data["status"] == "in_progress"
        assert var_data["score_20"] is None
        assert var_data["title"].startswith("Variante")

        # Nouvelles disciplines : svt, technology, history_geo, languages (visuels vides autorisés)
        for disc in ("svt", "technology", "history_geo", "languages"):
            r_gen = client.post(
                f"/api/flashback/stem/themes/{theme_id}/generate",
                json={"discipline": disc, "level": "seconde", "visual_types": [], "difficulty_level": 5},
                headers={"Origin": origin},
            )
            assert r_gen.status_code == 201
            assert r_gen.json()["discipline"] == disc

            r_sug = client.post(
                f"/api/flashback/stem/themes/{theme_id}/suggestions",
                json={"discipline": disc, "level": "seconde", "force_refresh": True},
                headers={"Origin": origin},
            )
            assert r_sug.status_code == 200
            assert len(r_sug.json()["suggestions"]) >= 5
            assert all(s["discipline"] == disc for s in r_sug.json()["suggestions"])


def test_high_reasoning_triple_verification_and_grader_receives_full_answer_key(tmp_path: Path) -> None:
    """Vérifie réflexion HIGH (>8192 -> high), triple relecture, transmission énoncé+corrigé au correcteur et équivalence notations."""
    import asyncio

    from app.flashback.ai.clair_adapter import ClairAiAdapter
    from app.flashback.ai.contracts import GenerationRequest, GenerationResult, ModelRouteDecision
    from app.flashback.config_adapter import FlashbackSettingsAdapter
    from app.flashback.stem_exercises_engine import (
        build_high_reasoning_exercise_route,
        generate_stem_exercise,
        grade_single_question,
        grade_stem_exercise_session,
    )

    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path}/triple_verif.db",
        app_data_dir=str(tmp_path / "appdata"),
        brain_data_dir=str(tmp_path / "braindata"),
        demo_mode=False,
    )
    fb_settings = FlashbackSettingsAdapter(settings)

    # 1. Vérifie que build_high_reasoning_exercise_route -> thinking_budget > 8192 -> reasoning_effort == "high"
    hi_route = build_high_reasoning_exercise_route(fb_settings, difficulty_level=5)
    assert hi_route.thinking_budget == 16_384
    assert hi_route.max_output_tokens >= 24_576
    adapter_real = ClairAiAdapter(fb_settings)
    payload = adapter_real._build_openai_payload(
        GenerationRequest(prompt="test", response_mime_type="application/json"),
        hi_route,
        stream=False,
    )
    assert payload["reasoning_effort"] == "high"

    # 2. Vérifie que le générateur impose triple relecture et que le correcteur reçoit énoncé + réponse attendue + accepted_answers + verification_notes
    class CapturingAdapter:
        def __init__(self) -> None:
            self._sdk_client = object()
            self.calls: list[tuple[GenerationRequest, ModelRouteDecision]] = []

        def generate_text(self, req: GenerationRequest, route: ModelRouteDecision) -> GenerationResult:
            self.calls.append((req, route))
            if len(self.calls) == 1:
                return GenerationResult(
                    text=(
                        '{"title":"Inéquation graphique","statement_markdown":"Soit $f$ sur $[-4;5]$ avec points $(-4,-2),(-2,2),(1,2),(4,-1)$.",'
                        '"questions":[{"id":"q1","prompt_markdown":"Résoudre graphiquement $f(x) \\\\ge 2$.","question_type":"open",'
                        '"choices":[],"expected_answer":"[-2 ; 1]","accepted_answers":["[-2, 1]","$[-2;1]$","-2 <= x <= 1"],'
                        '"hints":["h1","h2","h3"],"solution_markdown":"La courbe est au-dessus de $y=2$ sur $[-2;1]$.",'
                        '"verification_notes":"Méthode 1: lecture directe; Méthode 2: point test x=0 donne f(0)>2.","points":20}]}'
                    ),
                    model_id="google/gemini-4-neon",
                )
            return GenerationResult(
                text='{"is_correct":true,"ratio":1.0,"feedback_markdown":"Exact !"}',
                model_id="google/gemini-4-neon",
            )

    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    fake_adapter = CapturingAdapter()

    with app.state.sessions() as db:
        u = User(username="alice", password_hash=hash_password("SecretPass123!"), is_admin=True)
        db.add(u)
        db.flush()
        sess = asyncio.run(
            generate_stem_exercise(
                db,
                fb_settings,
                fake_adapter,  # type: ignore[arg-type]
                user_id=u.id,
                discipline="math",
                level="seconde",
                topic_prompt="Inéquation graphique f(x) >= 2",
            )
        )
        # Générateur en réflexion HIGH + triple relecture multi-méthodes
        gen_req, gen_route = fake_adapter.calls[0]
        assert gen_route.thinking_budget == 16_384
        assert "3 FOIS" in (gen_req.system_instruction or "")
        assert "2 MÉTHODES DIFFÉRENTES" in (gen_req.system_instruction or "")
        assert sess.questions_json[0]["accepted_answers"] == ["[-2, 1]", "$[-2;1]$", "-2 <= x <= 1"]
        assert "Méthode 2" in sess.questions_json[0]["verification_notes"]

        # Réponse équivalente normalisée -> validée directement à 100 % sans faux négatif
        direct_res = asyncio.run(
            grade_single_question(
                fb_settings,
                fake_adapter,  # type: ignore[arg-type]
                sess.questions_json[0],
                "[-2;1]",
                statement_markdown=sess.statement_markdown,
            )
        )
        assert direct_res["is_correct"] is True
        assert len(fake_adapter.calls) == 1  # pas même besoin d'appeler le LLM

        # Réponse rédigée -> le correcteur LLM reçoit énoncé + corrigé complet + notes de vérification
        graded = asyncio.run(
            grade_stem_exercise_session(
                db,
                fb_settings,
                fake_adapter,  # type: ignore[arg-type]
                sess,
                {"q1": "Pour tout x compris entre -2 et 1 inclus"},
            )
        )
        assert graded.score_20 == 20.0
        grade_req, _ = fake_adapter.calls[1]
        assert "Soit $f$ sur $[-4;5]$" in grade_req.prompt
        assert "[-2 ; 1]" in grade_req.prompt
        assert "[-2, 1]" in grade_req.prompt
        assert "Méthode 2: point test" in grade_req.prompt
        assert "3 FOIS" in (grade_req.system_instruction or "")







