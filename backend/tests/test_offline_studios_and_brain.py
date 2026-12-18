"""Tests Mode Hors-Ligne sur Studio Cours (Flashcards/Quiz), Brain, Langues TTS & Exports Tchat (T3a & T3b)."""

from __future__ import annotations

from contextlib import contextmanager

from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import select

from app import brain_chunks
from app.auth import hash_password
from app.brain_index import connect_brain_db
from app.brain_jobs import process_single_job
from app.config import Settings
from app.flashback.models import Subject, Theme
from app.flashback.models_learning import PracticeSession
from app.main import create_app
from app.models import Base, Conversation, Message, User
from app.offline_mode import OFFLINE_ERROR_CODE
from app.tts_cache import TtsDiskCache, tts_cache_key


@contextmanager
def _two_users_app(settings: Settings):
    app = create_app(settings)
    origin = settings.origins[0]
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        for uname in ("alice_off", "bob_off"):
            if not db.scalar(select(User).where(User.username == uname)):
                db.add(User(username=uname, password_hash=hash_password("correct horse battery"), is_admin=(uname == "alice_off")))
        db.commit()
    with (
        TestClient(app, base_url=origin, headers={"Origin": origin}) as alice,
        TestClient(app, base_url=origin, headers={"Origin": origin}) as bob,
    ):
        assert alice.post("/api/auth/login", json={"username": "alice_off", "password": "correct horse battery"}).status_code == 200
        assert bob.post("/api/auth/login", json={"username": "bob_off", "password": "correct horse battery"}).status_code == 200
        yield app, alice, bob


def test_offline_flashback_flashcards_quiz_replay_and_bola_isolation(tmp_path):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        database_url=f"sqlite:///{tmp_path / 'fb_off.db'}",
        demo_mode=False,
        google_api_key=SecretStr("fake-google-key"),
    )
    with _two_users_app(settings) as (app, alice, bob):
        with app.state.sessions() as db:
            alice_user = db.scalar(select(User).where(User.username == "alice_off"))
            assert alice_user is not None
            subj = Subject(user_id=alice_user.id, name="Physique")
            db.add(subj)
            db.flush()
            theme = Theme(user_id=alice_user.id, subject_id=subj.id, title="Mécanique")
            db.add(theme)
            db.flush()
            quiz_sess = PracticeSession(
                user_id=alice_user.id,
                theme_id=theme.id,
                workshop_kind="quiz",
                difficulty_tier="medium",
                items_json=[
                    {
                        "id": "q1",
                        "question_type": "mcq",
                        "stem": "Quelle est l'unité SI de la force ?",
                        "choices": ["Newton (N)", "Joule (J)", "Watt (W)", "Pascal (Pa)"],
                        "correct_answer": "Newton (N)",
                        "explanation": "1 N = 1 kg·m·s⁻².",
                    }
                ],
                answers_json={"q1": "Joule (J)"},
                score_pct=0.0,
            )
            db.add(quiz_sess)
            db.commit()
            theme_id = theme.id
            quiz_id = quiz_sess.id

        # Passage en Mode Hors-Ligne
        assert alice.post("/api/system/offline-mode", json={"offline": True}).status_code == 200

        # 1. warm-cache est un no-op instantané hors-ligne
        warm = alice.post(f"/api/flashback/themes/{theme_id}/warm-cache")
        assert warm.status_code == 200
        assert warm.json()["offline_skipped"] is True

        # 2. Création manuelle, édition manuelle et révision FSRS d'une Flashcard hors-ligne + isolation BOLA 404
        created = alice.post(
            f"/api/flashback/workshops/themes/{theme_id}/flashcards/custom",
            json={"front_markdown": "2e loi de Newton ?", "back_markdown": "$$\\sum \\vec{F} = m \\vec{a}$$"},
        )
        assert created.status_code == 201
        card_id = created.json()["id"]

        assert bob.patch(
            f"/api/flashback/workshops/flashcards/{card_id}",
            json={"front_markdown": "Intrusion"},
        ).status_code == 404
        assert bob.post(
            f"/api/flashback/workshops/themes/{theme_id}/flashcards/custom",
            json={"front_markdown": "Intrusion", "back_markdown": "Non"},
        ).status_code == 404

        patched = alice.patch(
            f"/api/flashback/workshops/flashcards/{card_id}",
            json={"front_markdown": "Énoncer la 2e loi de Newton"},
        )
        assert patched.status_code == 200
        assert patched.json()["front_markdown"] == "Énoncer la 2e loi de Newton"

        reviewed = alice.post(
            f"/api/flashback/workshops/flashcards/{card_id}/review",
            json={"rating": 4},
        )
        assert reviewed.status_code == 200
        assert reviewed.json()["reps"] == 1

        # 3. Rejeu d'un Quiz déjà généré : re-soumission 100 % locale sans IA
        replayed = alice.post(
            f"/api/flashback/workshops/quiz/{quiz_id}/submit",
            json={"answers": {"q1": "Newton (N)"}},
        )
        assert replayed.status_code == 200
        assert replayed.json()["score_pct"] == 100.0

        # 4. La génération d'un nouveau batch IA retourne HTTP 503 OFFLINE_MODE
        gen_ai = alice.post(
            f"/api/flashback/workshops/themes/{theme_id}/flashcards/batch-5",
            json={"difficulty": "medium", "batch_index": 0},
        )
        assert gen_ai.status_code == 503
        assert gen_ai.json().get("code") == OFFLINE_ERROR_CODE


def test_offline_brain_search_url_jobs_language_tts_cache_and_chat_exports(tmp_path, monkeypatch):
    brain_dir = tmp_path / "brain_data"
    brain_dir.mkdir()
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        brain_data_dir=brain_dir,
        database_url=f"sqlite:///{tmp_path / 'studios_off.db'}",
        demo_mode=False,
        google_api_key=SecretStr("fake-google-key"),
        llm_api_key=SecretStr("fake-llm-key"),
    )

    async def _forbid_embeddings(*args, **kwargs):
        raise AssertionError("Aucun appel d'embedding Vertex/Gemini ne doit partir hors-ligne")

    monkeypatch.setattr(brain_chunks, "_fetch_google_embeddings", _forbid_embeddings)

    with _two_users_app(settings) as (app, alice, _bob):
        with app.state.sessions() as db:
            alice_user = db.scalar(select(User).where(User.username == "alice_off"))
            assert alice_user is not None
            conv = Conversation(user_id=alice_user.id, title="Cours Thermodynamique", model="google/gemini-4-neon")
            db.add(conv)
            db.flush()
            db.add(Message(conversation_id=conv.id, role="user", content="Explique l'entropie"))
            db.add(Message(conversation_id=conv.id, role="assistant", content="## Entropie\n- Mesure du désordre microscopique."))
            db.commit()
            conv_id = conv.id
            user_id = alice_user.id

        # Pré-remplir 1 audio dans le cache TTS disque du Studio Langues
        tts_dir = tmp_path / "tts_cache"
        cache = TtsDiskCache(tts_dir)
        cached_key = tts_cache_key("Hola mundo", locale="es-ES", voice="Aoede")
        cache.put(cached_key, b"RIFF\x24\x00\x00\x00WAVEfmt ")
        app.state.tts_cache = cache

        assert alice.post("/api/system/offline-mode", json={"offline": True}).status_code == 200

        # 1. Deuxième Cerveau : création note + recherche FTS5/TF-IDF en 0 appel réseau
        created_note = alice.post(
            "/api/brain/notes",
            json={"title": "Principe Entropie", "folder": "Physique", "content": "# Entropie\nQu'est-ce que S ? :: Grandeur d'état."},
        )
        assert created_note.status_code in (200, 201)
        search_res = alice.get("/api/brain/search?q=Entropie")
        assert search_res.status_code == 200
        assert len(search_res.json().get("results") or search_res.json().get("items") or []) >= 1

        # Job url_capture Brain conservé en pending sans incrémenter attempts hors-ligne
        with connect_brain_db(brain_dir) as conn:
            conn.execute(
                """
                INSERT INTO brain_jobs (job_id, user_id, note_id, job_kind, status, payload_json, attempts, max_attempts, created_at, updated_at)
                VALUES ('job-url-1', ?, 'note-1', 'url_capture', 'pending', '{"url":"https://example.com"}', 0, 3, '2026-12-17T00:00:00Z', '2026-12-17T00:00:00Z')
                """,
                (user_id,),
            )
            conn.commit()
        import asyncio

        assert asyncio.run(process_single_job(settings, brain_dir, "job-url-1")) is False
        with connect_brain_db(brain_dir) as conn:
            row = conn.execute("SELECT status, attempts FROM brain_jobs WHERE job_id = 'job-url-1'").fetchone()
            assert row["status"] == "pending"
            assert row["attempts"] == 0

        # 2. Studio Langues TTS : hit cache -> 200 audio/wav ; miss -> 503 OFFLINE_MODE
        hit = alice.post("/api/language/tts", json={"language": "es", "variant": "es-ES", "voice": "Aoede", "text": "Hola mundo"})
        assert hit.status_code == 200
        assert hit.headers["content-type"].startswith("audio/wav")

        miss = alice.post("/api/language/tts", json={"language": "es", "variant": "es-ES", "voice": "Aoede", "text": "Frase no cacheada"})
        assert miss.status_code == 503
        assert miss.json().get("code") == OFFLINE_ERROR_CODE

        # 3. Exports HTML et Slides d'une conversation existante fonctionnent hors-ligne via les générateurs locaux
        html_res = alice.get(f"/api/conversations/{conv_id}/html")
        assert html_res.status_code == 200
        assert "Entropie" in html_res.text

        slides_res = alice.get(f"/api/conversations/{conv_id}/slides")
        assert slides_res.status_code == 200
        assert "Entropie" in slides_res.text
