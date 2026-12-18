"""Tests du Mode Hors-Ligne utilisateur global (T1a & T1b)."""

from __future__ import annotations

import asyncio
from contextlib import contextmanager

from fastapi.testclient import TestClient
from pydantic import SecretStr
import pytest
from sqlalchemy import select

from app import google_audio_vertex, google_cloud, openrouter, providers, vertex_ocr, voice, web, youtube
from app.auth import hash_password
from app.config import Settings
from app.flashback.models import FbBackgroundJob, JobStatus
from app.main import create_app
from app.models import Base, User
from app.offline_mode import OFFLINE_ERROR_CODE, OfflineModeError, is_offline_mode, set_offline_mode


@contextmanager
def _auth_client(settings: Settings):
    app = create_app(settings)
    origin = settings.origins[0]
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        if not db.scalar(select(User).where(User.username == "offline_tester")):
            db.add(
                User(
                    username="offline_tester",
                    password_hash=hash_password("correct horse battery"),
                    is_admin=True,
                )
            )
            db.commit()
    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client:
        res = client.post(
            "/api/auth/login",
            json={"username": "offline_tester", "password": "correct horse battery"},
        )
        assert res.status_code == 200
        yield client, app


def test_offline_mode_toggle_persists_and_blocks_openrouter_refresh(tmp_path, monkeypatch):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        database_url=f"sqlite:///{tmp_path / 'main.db'}",
        demo_mode=False,
        llm_api_key=SecretStr("sk-fake-test"),
        searxng_url="http://127.0.0.1:18080",
    )
    openrouter_calls: list[bool] = []

    def _forbid_openrouter(*args, **kwargs):
        openrouter_calls.append(True)
        return []

    monkeypatch.setattr(openrouter, "fetch_openrouter_models", _forbid_openrouter)
    monkeypatch.setattr(openrouter, "fetch_openrouter_image_models", _forbid_openrouter)

    with _auth_client(settings) as (client, app):
        openrouter_calls.clear()
        st = client.get("/api/system/offline-mode")
        assert st.status_code == 200
        assert st.json()["offline"] is False

        # Activation du Mode Hors-Ligne
        user_id = db_user_id(app)
        job_id = "fb-job-offline-test-1"
        with app.state.sessions() as db:
            db.add(
                FbBackgroundJob(
                    id=job_id,
                    user_id=user_id,
                    job_kind="ingest_source",
                    status=JobStatus.QUEUED.value,
                    payload={},
                )
            )
            db.commit()

        toggled = client.post("/api/system/offline-mode", json={"offline": True})
        assert toggled.status_code == 200
        assert toggled.json()["offline"] is True
        assert is_offline_mode(settings) is True
        assert (tmp_path / "offline_mode.json").is_file()

        # Le job Flashback en file est passé en PAUSED (ne tombera pas en FAILED sans réseau)
        with app.state.sessions() as db:
            job = db.get(FbBackgroundJob, job_id)
            assert job is not None
            assert job.status == JobStatus.PAUSED.value

        # /api/config et /api/models?refresh=true n'appellent jamais OpenRouter hors-ligne
        openrouter_calls.clear()
        cfg = client.get("/api/config")
        assert cfg.status_code == 200
        assert cfg.json()["offline_mode"] is True
        assert cfg.json()["search_providers"] == []

        models_res = client.get("/api/models?refresh=true")
        assert models_res.status_code == 200
        assert openrouter_calls == []

        # Les mutations locales (création conversation / souvenir) restent 100 % fonctionnelles
        conv = client.post("/api/conversations", json={"title": "Lecture locale"})
        assert conv.status_code == 201
        mem = client.post("/api/memories", json={"content": "Note locale hors-ligne"})
        assert mem.status_code in (200, 201)

        # Les routes IA / web retournent immédiatement HTTP 503 OFFLINE_MODE
        enrich = client.post(
            "/api/models/enrich-profile",
            json={"model_id": "google/gemini-4-neon", "category": "llm"},
        )
        assert enrich.status_code == 503
        assert enrich.json()["code"] == OFFLINE_ERROR_CODE

        # Désactivation du Mode Hors-Ligne -> reprise automatique du job Flashback
        back_online = client.post("/api/system/offline-mode", json={"offline": False})
        assert back_online.status_code == 200
        assert back_online.json()["offline"] is False
        with app.state.sessions() as db:
            job = db.get(FbBackgroundJob, job_id)
            assert job is not None
            assert job.status == JobStatus.QUEUED.value


def test_offline_header_activates_per_request_guard(tmp_path):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        database_url=f"sqlite:///{tmp_path / 'header.db'}",
        demo_mode=True,
    )
    with _auth_client(settings) as (client, _app):
        # Serveur en ligne, mais le client envoie X-Clair-Offline: 1
        res = client.post(
            "/api/models/enrich-profile",
            json={"model_id": "demo", "category": "llm"},
            headers={"X-Clair-Offline": "1"},
        )
        assert res.status_code == 503
        assert res.json()["code"] == OFFLINE_ERROR_CODE


def test_all_external_provider_adapters_fail_fast_when_offline(tmp_path):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        database_url=f"sqlite:///{tmp_path / 'adapters.db'}",
        demo_mode=False,
        llm_api_key=SecretStr("sk-fake"),
        google_api_key=SecretStr("gk-fake"),
        mistral_api_key=SecretStr("mk-fake"),
    )
    set_offline_mode(settings, True)

    async def _exercise_all() -> None:
        with pytest.raises(OfflineModeError):
            await google_cloud.post_chat_completion(settings, {"model": "google/gemini-4-neon", "messages": []})
        with pytest.raises(OfflineModeError):
            async with google_cloud.open_chat_stream(settings, {"model": "google/gemini-4-neon", "messages": []}):
                pass
        with pytest.raises(OfflineModeError):
            await google_cloud.generate_google_cloud_image(settings, "google/gemini-nano-banana-3", "test")
        with pytest.raises(OfflineModeError):
            await providers.search_web(settings, "test")
        with pytest.raises(OfflineModeError):
            await providers.extract_ocr(settings, b"%PDF-1.4", "application/pdf", page_count=1)
        with pytest.raises(OfflineModeError):
            await vertex_ocr.extract_ocr_via_vertex(settings, b"%PDF-1.4", "application/pdf", page_count=1)
        with pytest.raises(OfflineModeError):
            await web.fetch_and_parse_web_url(settings, "https://example.com")
        with pytest.raises(OfflineModeError):
            await youtube.fetch_and_parse_youtube_video(settings, "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ")
        with pytest.raises(OfflineModeError):
            await voice.synthesize_speech_google(settings, "Bonjour")
        with pytest.raises(OfflineModeError):
            await voice.transcribe_audio(settings, b"OggSfake", content_type="audio/ogg")
        with pytest.raises(OfflineModeError):
            await google_audio_vertex.generate_vertex_music(settings, "piano calme")
        with pytest.raises(OfflineModeError):
            await google_audio_vertex.generate_vertex_voice(settings, "Bonjour")

    asyncio.run(_exercise_all())


def db_user_id(app) -> str:
    with app.state.sessions() as db:
        user = db.scalar(select(User).where(User.username == "offline_tester"))
        assert user is not None
        return user.id
