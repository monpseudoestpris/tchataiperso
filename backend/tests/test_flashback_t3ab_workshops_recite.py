"""Tests hors-ligne complets des tranches T3a et T3b (FSRS v5, Ateliers actifs, Commentaire /20, Récitation 10×10 & BOLA)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
import re

from fastapi.testclient import TestClient
import pytest

from app.auth import hash_password
from app.config import Settings
from app.flashback.commentary_engine import _save_commentary_image
from app.flashback.config_adapter import FlashbackSettingsAdapter
from app.flashback.fsrs_engine import (
    FsrsCardSnapshot,
    compute_retrievability,
    schedule_fsrs_review,
)
from app.flashback.legacy_clair_migrator import reset_migrator_cache_for_tests
from app.flashback.models import FbCourse, FbSubject, FbTheme
from app.flashback.models_learning import FbCommentarySession
from app.flashback.routers.commentary_router import router as commentary_router
from app.flashback.routers.recitation_router import router as recitation_router
from app.flashback.routers.workshops_router import router as workshops_router
from app.flashback.vault import BINARY_SANDBOX_CSP
from app.main import create_app
from app.models import Base, User

_OPAQUE_ANCHOR_RE = re.compile(r"\[[A-Z0-9]{2,14}-[A-Z0-9_]{2,14}\]")


def _build_test_app_and_users(tmp_path: Path):
    reset_migrator_cache_for_tests()
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path}/t3ab_flashback.db",
        app_data_dir=str(tmp_path / "appdata"),
        demo_mode=True,
    )
    app = create_app(settings)
    if not getattr(app.state, "flashback_routers_mounted", False):
        app.include_router(workshops_router)
        app.include_router(commentary_router)
        app.include_router(recitation_router)
    Base.metadata.create_all(app.state.engine)

    with app.state.sessions() as db:
        alice = User(
            username="alice_t3",
            password_hash=hash_password("pass-alice-12345"),
            is_admin=True,
        )
        bob = User(
            username="bob_t3",
            password_hash=hash_password("pass-bob-12345"),
            is_admin=False,
        )
        db.add_all([alice, bob])
        db.flush()

        subj = FbSubject(user_id=alice.id, name="Physique-Chimie", color_token="cobalt")
        db.add(subj)
        db.flush()

        theme = FbTheme(
            user_id=alice.id,
            subject_id=subj.id,
            title="Thermodynamique Macroscopique",
            course_mode="standard",
            native_language="fr",
        )
        db.add(theme)
        db.flush()

        course_1 = FbCourse(
            user_id=alice.id,
            theme_id=theme.id,
            title="Chapitre 1 — Premier principe et énergie interne",
            ocr_markdown=(
                "# Premier principe de la thermodynamique\n\n"
                "DÉFINITION : Système fermé et énergie interne\n"
                "Un système thermodynamique fermé n'échange pas de matière avec le milieu extérieur ; "
                "sa variation d'énergie interne $\\Delta U$ entre deux états d'équilibre est égale à la somme "
                "du travail mécanique $W$ et du transfert thermique $Q$ reçus : $\\Delta U = W + Q$.\n\n"
                "## Transformation isochore et capacité thermique\n\n"
                "Lors d'une transformation isochore à volume constant, le travail des forces de pression "
                "est nul ($W = 0$), de sorte que la variation d'énergie interne vaut $\\Delta U = Q_V = C_V \\Delta T$."
            ),
            token_estimate=180,
        )
        course_2 = FbCourse(
            user_id=alice.id,
            theme_id=theme.id,
            title="Chapitre 2 — Second principe et entropie",
            ocr_markdown=(
                "# Second principe et fonction entropie\n\n"
                "THÉORÈME : Inégalité de Clausius et entropie créée\n"
                "Pour toute transformation d'un système fermé, la variation d'entropie s'écrit "
                "$\\Delta S = S_{\\text{échangée}} + S_{\\text{créée}}$ avec une entropie créée "
                "$S_{\\text{créée}} \\ge 0$, nulle uniquement si la transformation est réversible."
            ),
            token_estimate=140,
        )
        db.add_all([course_1, course_2])
        db.commit()
        ids = {
            "alice_id": alice.id,
            "bob_id": bob.id,
            "theme_id": theme.id,
            "course_1_id": course_1.id,
            "course_2_id": course_2.id,
        }

    return app, settings, ids


def test_fsrs_v5_pure_scheduler_invariants() -> None:
    t0 = datetime(2026, 5, 10, 9, 0, tzinfo=timezone.utc)
    fresh = FsrsCardSnapshot(
        stability=0.0,
        difficulty=5.0,
        reps=0,
        lapses=0,
        fsrs_state="new",
        last_reviewed_at=None,
        due_at=t0,
    )

    assert compute_retrievability(stability_days=0.0, elapsed_days=3.0) == 0.0
    assert compute_retrievability(stability_days=5.0, elapsed_days=0.0) == 1.0
    assert compute_retrievability(stability_days=10.0, elapsed_days=10.0) == pytest.approx(
        0.90, abs=1e-6
    )

    # Note 1 sur carte neuve -> learning à +10 min, lapse = 1
    again_1 = schedule_fsrs_review(fresh, rating=1, now=t0)
    assert again_1.fsrs_state == "learning"
    assert again_1.reps == 1 and again_1.lapses == 1
    assert again_1.due_at == t0 + timedelta(minutes=10)

    # Garde-fou intra-session (< 1h) : croissance modérée
    intra_good = schedule_fsrs_review(again_1, rating=3, now=t0 + timedelta(minutes=12))
    assert intra_good.fsrs_state == "review"
    assert intra_good.stability == pytest.approx(again_1.stability * 1.28, abs=1e-3)

    # Croissance monotone selon la note 2 < 3 < 4 après plusieurs jours
    good_init = schedule_fsrs_review(fresh, rating=3, now=t0)
    t_later = t0 + timedelta(days=3)
    s_hard = schedule_fsrs_review(good_init, rating=2, now=t_later)
    s_good = schedule_fsrs_review(good_init, rating=3, now=t_later)
    s_easy = schedule_fsrs_review(good_init, rating=4, now=t_later)
    assert s_hard.stability < s_good.stability < s_easy.stability
    assert s_hard.due_at < s_good.due_at < s_easy.due_at

    # Oubli (Lapse) sur carte connue -> relearning à +15 min
    lapsed = schedule_fsrs_review(s_good, rating=1, now=t_later + timedelta(days=5))
    assert lapsed.fsrs_state == "relearning"
    assert lapsed.lapses == s_good.lapses + 1
    assert lapsed.stability < s_good.stability
    assert lapsed.due_at == t_later + timedelta(days=5, minutes=15)


def test_workshops_fsrs_quiz_mistakes_blank_page_and_saboteur(tmp_path: Path) -> None:
    app, settings, ids = _build_test_app_and_users(tmp_path)
    origin = settings.origins[0]
    theme_id = ids["theme_id"]

    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client:
        login = client.post(
            "/api/auth/login",
            json={"username": "alice_t3", "password": "pass-alice-12345"},
        )
        assert login.status_code == 200

        # 1. Suggestions de ciblage
        sugg_res = client.get(f"/api/flashback/workshops/themes/{theme_id}/focus-suggestions")
        assert sugg_res.status_code == 200
        assert len(sugg_res.json()["suggestions"]) >= 5

        # 2. Génération d'un set de 5 flashcards + révisions FSRS (1..4)
        fc_res = client.post(
            f"/api/flashback/workshops/themes/{theme_id}/flashcards/batch-5",
            json={"difficulty": "medium", "batch_index": 0, "focus_prompt": "Premier principe"},
        )
        assert fc_res.status_code == 201
        fc_body = fc_res.json()
        set_id = fc_body["set"]["id"]
        cards = fc_body["cards"]
        assert len(cards) == 5
        for c in cards:
            assert not _OPAQUE_ANCHOR_RE.search(c["front_markdown"])
            assert not _OPAQUE_ANCHOR_RE.search(c["back_markdown"])

        for idx, rating in enumerate((1, 2, 3, 4), start=0):
            rev = client.post(
                f"/api/flashback/workshops/flashcards/{cards[idx]['id']}/review",
                json={"rating": rating},
            )
            assert rev.status_code == 200
            rev_card = rev.json()
            assert rev_card["reps"] == 1
            assert rev_card["fsrs_state"] == ("learning" if rating == 1 else "review")

        listed_fc = client.get(f"/api/flashback/workshops/themes/{theme_id}/flashcards")
        assert listed_fc.status_code == 200
        assert any(s["id"] == set_id for s in listed_fc.json()["sets"])

        # 3. Quiz 5×5 -> soumission avec erreurs -> carnet FailedQuestionEntry -> flashcard FSRS
        quiz_w0 = client.post(
            f"/api/flashback/workshops/themes/{theme_id}/quiz/batch-5",
            json={"difficulty": "medium", "batch_index": 0},
        )
        assert quiz_w0.status_code == 201
        q_session_id = quiz_w0.json()["session_id"]
        questions = quiz_w0.json()["questions"]
        assert len(questions) == 5

        answers_payload: dict[str, str] = {}
        for idx, q in enumerate(questions):
            if idx < 3:
                answers_payload[q["id"]] = q["correct_answer"]
            else:
                wrong_choice = next(c for c in q["choices"] if c != q["correct_answer"])
                answers_payload[q["id"]] = wrong_choice

        grade_res = client.post(
            f"/api/flashback/workshops/quiz/{q_session_id}/submit",
            json={"answers": answers_payload},
        )
        assert grade_res.status_code == 200
        graded = grade_res.json()
        assert graded["correct_count"] == 3
        assert graded["new_mistakes_logged"] == 2
        assert graded["score_pct"] == 60.0

        failed_res = client.get(f"/api/flashback/workshops/themes/{theme_id}/failed-questions")
        assert failed_res.status_code == 200
        failed_list = failed_res.json()["failed_questions"]
        assert len(failed_list) == 2

        promoted = client.post(
            f"/api/flashback/workshops/failed-questions/{failed_list[0]['id']}/to-flashcard"
        )
        assert promoted.status_code == 201
        promoted_card = promoted.json()
        assert promoted_card["theme_id"] == theme_id
        assert promoted_card["difficulty"] == pytest.approx(6.8)

        retry_res = client.post(
            f"/api/flashback/workshops/themes/{theme_id}/failed-questions/retry-session"
        )
        assert retry_res.status_code == 201
        assert len(retry_res.json()["questions"]) == 2

        # 4. Page Blanche (heatmap V/O/R)
        blank_res = client.post(
            f"/api/flashback/workshops/themes/{theme_id}/blank-page",
            json={
                "text": (
                    "Dans un système fermé, la variation d'énergie interne Delta U vaut W + Q. "
                    "À volume constant, transformation isochore, le travail est nul."
                )
            },
        )
        assert blank_res.status_code == 200
        blank_body = blank_res.json()
        assert len(blank_body["heatmap"]) >= 1
        assert "green" in blank_body["counts"]

        # 5. Saboteur (Trouver l'erreur + vérification)
        sab_start = client.post(f"/api/flashback/workshops/themes/{theme_id}/saboteur")
        assert sab_start.status_code == 201
        sab_id = sab_start.json()["session_id"]
        assert len(sab_start.json()["sabotaged_markdown"]) > 30

        sab_ver = client.post(
            f"/api/flashback/workshops/saboteur/{sab_id}/verify",
            json={
                "text": "L'erreur consiste à omettre l'hypothèse de système fermé et à inverser les termes."
            },
        )
        assert sab_ver.status_code == 200
        assert sab_ver.json()["spotted"] is True
        assert sab_ver.json()["score_pct"] == 100.0


def test_commentary_mode_20_socratic_fsrs_and_safe_image(tmp_path: Path) -> None:
    app, settings, ids = _build_test_app_and_users(tmp_path)
    origin = settings.origins[0]
    theme_id = ids["theme_id"]
    fb_settings = FlashbackSettingsAdapter(settings)

    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client:
        assert (
            client.post(
                "/api/auth/login",
                json={"username": "alice_t3", "password": "pass-alice-12345"},
            ).status_code
            == 200
        )

        # 1. Génération des 10 propositions de sujets
        topics_res = client.post(
            f"/api/flashback/commentary/themes/{theme_id}/topics",
            json={"focus_prompt": "Bilans énergétiques et entropie", "exclude_titles": []},
        )
        assert topics_res.status_code == 200
        topics = topics_res.json()["topics"]
        assert len(topics) == 10

        # 2. Démarrage d'une session (difficulté 4 dans 1..5)
        sess_res = client.post(
            f"/api/flashback/commentary/themes/{theme_id}/sessions",
            json={
                "subject_title": topics[0]["title"],
                "subject_angle": topics[0]["angle"],
                "difficulty_level": 4,
                "doc_count": 2,
                "question_count": 2,
                "preferred_media": ["text", "chart"],
            },
        )
        assert sess_res.status_code == 201
        sess = sess_res.json()
        session_id = sess["id"]
        assert sess["difficulty_level"] == 4
        assert len(sess["documents"]) == 2
        assert len(sess["questions"]) == 2
        first_qid = sess["questions"][0]["id"]

        # 3. Tour de dialogue socratique + indice gradué
        reply_short = client.post(
            f"/api/flashback/commentary/sessions/{session_id}/questions/{first_qid}/reply",
            json={"answer_text": "Le document montre une évolution croissante."},
        )
        assert reply_short.status_code == 200
        assert reply_short.json()["agent_turn"]["status"] == "partially_correct"
        assert reply_short.json()["agent_turn"]["follow_up_question"]

        hint_res = client.post(
            f"/api/flashback/commentary/sessions/{session_id}/questions/{first_qid}/assist",
            json={"mode": "hint"},
        )
        assert hint_res.status_code == 200
        assert hint_res.json()["assist_turn"]["kind"] == "hint"

        reply_full = client.post(
            f"/api/flashback/commentary/sessions/{session_id}/questions/{first_qid}/reply",
            json={
                "answer_text": (
                    "Au palier t = 4 h, l'intensité atteint 46 u.a. (point d'inflexion), "
                    "ce qui illustre la transition entre le régime d'accélération et la saturation "
                    "conformément au bilan thermodynamique étudié."
                )
            },
        )
        assert reply_full.status_code == 200
        assert reply_full.json()["agent_turn"]["status"] == "validated"

        # 4. Clôture avec note /20 + création de flashcards FSRS
        done_res = client.post(f"/api/flashback/commentary/sessions/{session_id}/complete")
        assert done_res.status_code == 200
        done_body = done_res.json()
        assert done_body["status"] == "completed"
        assert done_body["score_on_20"] is not None
        assert 0.0 <= done_body["score_on_20"] <= 20.0
        assert len(done_body["evaluation"]["criteria"]) == 3

        fc_bridge = client.post(f"/api/flashback/commentary/sessions/{session_id}/flashcards")
        assert fc_bridge.status_code == 201
        assert fc_bridge.json()["created_count"] >= 2

        # 5. Vérification URL image sous /api/flashback/commentary + build_safe_binary_headers
        png_1x1 = (
            b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
            b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\x0f\x00"
            b"\x00\x01\x01\x00\x05\x18\xd8N\x00\x00\x00\x00IEND\xaeB`\x82"
        )
        rel_img = _save_commentary_image(
            settings=fb_settings,
            user_id=ids["alice_id"],
            session_id=session_id,
            doc_id="doc_1",
            image_bytes=png_1x1,
            mime_type="image/png",
        )
        with app.state.sessions() as db:
            db_sess = db.get(FbCommentarySession, session_id)
            assert db_sess is not None
            docs_copy = [dict(d) for d in db_sess.documents_json]
            docs_copy[0]["image_storage_path"] = rel_img
            db_sess.documents_json = docs_copy
            db.commit()

        fetched = client.get(f"/api/flashback/commentary/sessions/{session_id}")
        assert fetched.status_code == 200
        img_url = fetched.json()["documents"][0]["image_url"]
        assert img_url == f"/api/flashback/commentary/sessions/{session_id}/documents/doc_1/image"

        img_resp = client.get(img_url)
        assert img_resp.status_code == 200
        assert img_resp.headers["content-type"] == "image/png"
        assert img_resp.headers["x-content-type-options"] == "nosniff"
        assert img_resp.headers["content-security-policy"] == BINARY_SANDBOX_CSP
        assert img_resp.headers["content-disposition"].startswith("inline;")


def test_recitation_10x10_theme_and_course_scopes_fsrs_and_bola_isolation(tmp_path: Path) -> None:
    app, settings, ids = _build_test_app_and_users(tmp_path)
    origin = settings.origins[0]
    theme_id = ids["theme_id"]
    course_2_id = ids["course_2_id"]

    with (
        TestClient(app, base_url=origin, headers={"Origin": origin}) as alice_client,
        TestClient(app, base_url=origin, headers={"Origin": origin}) as bob_client,
    ):
        assert (
            alice_client.post(
                "/api/auth/login",
                json={"username": "alice_t3", "password": "pass-alice-12345"},
            ).status_code
            == 200
        )
        assert (
            bob_client.post(
                "/api/auth/login",
                json={"username": "bob_t3", "password": "pass-bob-12345"},
            ).status_code
            == 200
        )

        # 1. Meta 10×10
        meta_res = alice_client.get("/api/flashback/recitation/meta")
        assert meta_res.status_code == 200
        meta = meta_res.json()
        assert [d["level"] for d in meta["difficulty_levels"]] == list(range(1, 11))
        assert [s["level"] for s in meta["strictness_levels"]] == list(range(1, 11))

        # 2. Session sur le Thème entier (sans course_id) : start -> miss -> hint -> ok
        start_theme = alice_client.post(
            f"/api/flashback/recitation/themes/{theme_id}/turn",
            json={
                "action": "start",
                "difficulty_level": 4,
                "strictness_level": 5,
            },
        )
        assert start_theme.status_code == 200
        st_body = start_theme.json()
        theme_sess_id = st_body["session_id"]
        assert st_body["course_id"] is None
        assert st_body["next_question"]
        assert not _OPAQUE_ANCHOR_RE.search(st_body["teacher_reply"])
        assert not _OPAQUE_ANCHOR_RE.search(st_body["next_question"])

        miss_turn = alice_client.post(
            f"/api/flashback/recitation/themes/{theme_id}/turn",
            json={
                "session_id": theme_sess_id,
                "action": "answer",
                "user_answer": "Je ne sais pas",
                "difficulty_level": 4,
                "strictness_level": 5,
            },
        )
        assert miss_turn.status_code == 200
        miss_body = miss_turn.json()
        assert miss_body["verdict"] == "miss"
        assert miss_body["score_0_100"] is not None and miss_body["score_0_100"] < 40
        assert len(miss_body["missing_points"]) >= 1
        assert miss_body["suggested_flashcard"] is not None

        hint_turn = alice_client.post(
            f"/api/flashback/recitation/themes/{theme_id}/turn",
            json={
                "session_id": theme_sess_id,
                "action": "hint",
                "difficulty_level": 4,
                "strictness_level": 5,
            },
        )
        assert hint_turn.status_code == 200
        assert "Indice" in hint_turn.json()["teacher_reply"]

        ok_turn = alice_client.post(
            f"/api/flashback/recitation/themes/{theme_id}/turn",
            json={
                "session_id": theme_sess_id,
                "action": "answer",
                "user_answer": (
                    "Dans un système thermodynamique fermé qui n'échange pas de matière avec "
                    "l'extérieur, la variation d'énergie interne Delta U entre deux états "
                    "d'équilibre est égale à la somme du travail mécanique W et du transfert "
                    "thermique Q reçus par le système."
                ),
                "difficulty_level": 4,
                "strictness_level": 5,
            },
        )
        assert ok_turn.status_code == 200
        ok_body = ok_turn.json()
        assert ok_body["verdict"] == "ok"
        assert ok_body["score_0_100"] >= 78
        assert ok_body["stats"]["turns_count"] == 2
        assert ok_body["stats"]["miss_count"] == 1
        assert ok_body["stats"]["ok_count"] == 1
        assert ok_body["stats"]["last_verdict"] == "ok"

        # 3. Session ciblée sur un Cours spécifique (course_id = course_2_id) + pont Flashcard FSRS
        start_course = alice_client.post(
            f"/api/flashback/recitation/themes/{theme_id}/turn",
            json={
                "course_id": course_2_id,
                "action": "start",
                "difficulty_level": 8,
                "strictness_level": 9,
            },
        )
        assert start_course.status_code == 200
        course_sess_id = start_course.json()["session_id"]
        assert start_course.json()["course_id"] == course_2_id
        assert "entropie" in start_course.json()["teacher_reply"].lower() or "clausius" in start_course.json()["teacher_reply"].lower()

        partial_turn = alice_client.post(
            f"/api/flashback/recitation/themes/{theme_id}/turn",
            json={
                "session_id": course_sess_id,
                "action": "answer",
                "user_answer": "La variation d'entropie dépend de l'entropie échangée et créée.",
                "difficulty_level": 8,
                "strictness_level": 9,
            },
        )
        assert partial_turn.status_code == 200
        assert partial_turn.json()["verdict"] in ("partial", "miss")
        assert partial_turn.json()["suggested_flashcard"] is not None

        # Création automatique de flashcard FSRS depuis le dernier oubli (sans payload front/back)
        auto_fc = alice_client.post(
            f"/api/flashback/recitation/sessions/{course_sess_id}/flashcard",
            json={},
        )
        assert auto_fc.status_code == 201
        auto_card = auto_fc.json()
        assert auto_card["theme_id"] == theme_id
        assert auto_card["course_id"] == course_2_id
        assert auto_card["fsrs_state"] == "new"
        assert not _OPAQUE_ANCHOR_RE.search(auto_card["front_markdown"])

        # Création explicite de flashcard FSRS avec front_markdown / back_markdown
        explicit_fc = alice_client.post(
            f"/api/flashback/recitation/sessions/{course_sess_id}/flashcard",
            json={
                "front_markdown": "En Thermodynamique, quand l'entropie créée $S_{\\text{créée}}$ est-elle nulle ?",
                "back_markdown": "Uniquement lorsque la transformation du système fermé est réversible ($S_{\\text{créée}} = 0$).",
            },
        )
        assert explicit_fc.status_code == 201
        assert explicit_fc.json()["course_id"] == course_2_id

        # Liste filtrée par thème et par course_id
        all_sess = alice_client.get(f"/api/flashback/recitation/themes/{theme_id}/sessions")
        assert all_sess.status_code == 200
        assert len(all_sess.json()["sessions"]) == 2

        course_only_sess = alice_client.get(
            f"/api/flashback/recitation/themes/{theme_id}/sessions",
            params={"course_id": course_2_id},
        )
        assert course_only_sess.status_code == 200
        assert [s["id"] for s in course_only_sess.json()["sessions"]] == [course_sess_id]

        # 4. Isolation BOLA 404 stricte pour Bob sur toutes les ressources d'Alice
        assert (
            bob_client.get(f"/api/flashback/recitation/themes/{theme_id}/sessions").status_code
            == 404
        )
        assert (
            bob_client.get(f"/api/flashback/recitation/sessions/{course_sess_id}").status_code
            == 404
        )
        assert (
            bob_client.post(
                f"/api/flashback/recitation/themes/{theme_id}/turn",
                json={"action": "start", "difficulty_level": 3, "strictness_level": 3},
            ).status_code
            == 404
        )
        assert (
            bob_client.post(
                f"/api/flashback/recitation/sessions/{course_sess_id}/flashcard",
                json={"front_markdown": "Q", "back_markdown": "R"},
            ).status_code
            == 404
        )
        assert (
            bob_client.delete(f"/api/flashback/recitation/sessions/{course_sess_id}").status_code
            == 404
        )
        assert (
            bob_client.get(f"/api/flashback/workshops/themes/{theme_id}/flashcards").status_code
            == 404
        )
        assert (
            bob_client.post(
                f"/api/flashback/commentary/themes/{theme_id}/topics",
                json={},
            ).status_code
            == 404
        )

        # Alice peut supprimer sa propre session
        del_res = alice_client.delete(f"/api/flashback/recitation/sessions/{theme_sess_id}")
        assert del_res.status_code == 200
        assert (
            alice_client.get(f"/api/flashback/recitation/sessions/{theme_sess_id}").status_code
            == 404
        )
