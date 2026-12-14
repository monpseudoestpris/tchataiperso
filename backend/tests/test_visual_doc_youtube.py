"""Tests unitaires et d'intégration pour les vidéos YouTube dans Documents Illustrés."""

from __future__ import annotations

import json

from fastapi.testclient import TestClient
from sqlalchemy import select

from app import visual_doc_links, visual_doc_youtube, visual_documents
from app.auth import hash_password
from app.config import Settings
from app.context import VISUAL_DOC_SYSTEM_PROMPT
from app.main import create_app
from app.models import Base, User
from app.visual_doc_youtube import (
    build_youtube_timestamp_url,
    format_seconds_timestamp,
    parse_timestamp_to_seconds,
)


def _create_app_with_users(settings: Settings):
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        for username, is_admin in (("alice", True), ("bob", False)):
            if not db.scalar(select(User).where(User.username == username)):
                db.add(User(username=username, password_hash=hash_password("correct horse battery"), is_admin=is_admin))
        db.commit()
    return app


def _login(app, settings: Settings, username: str) -> TestClient:
    origin = settings.origins[0]
    client = TestClient(app, base_url=origin, headers={"Origin": origin})
    resp = client.post("/api/auth/login", json={"username": username, "password": "correct horse battery"})
    assert resp.status_code == 200
    return client


def test_youtube_timestamp_helpers():
    assert parse_timestamp_to_seconds("04:12") == 252
    assert parse_timestamp_to_seconds("[1:02:05]") == 3725
    assert parse_timestamp_to_seconds("04:99") is None
    assert format_seconds_timestamp(252) == "04:12"
    assert format_seconds_timestamp(3725) == "01:02:05"
    assert build_youtube_timestamp_url("dQw4w9WgXcQ", 252) == "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=252s"
    assert build_youtube_timestamp_url("dQw4w9WgXcQ", 0) == "https://www.youtube.com/watch?v=dQw4w9WgXcQ"


def test_create_visual_doc_with_primary_youtube_and_supplementary_doc(tmp_path, monkeypatch):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=False)
    app = _create_app_with_users(settings)

    async def fake_fetch_web(settings_arg, url, allow_private=False):
        assert "dQw4w9WgXcQ" in url
        transcript = (
            "# Règles complètes de Terraforming Mars\n\n"
            "## Transcription horodatée\n\n"
            "[00:00] Bienvenue dans l'explication complète de la mise en place du plateau.\n\n"
            "[03:45] Pour jouer une carte Projet, payez son coût en mégacrédits et vérifiez ses prérequis.\n\n"
            "[07:20] La phase de production génère de la chaleur et des plantes selon votre niveau."
        )
        meta = {
            "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "video_id": "dQw4w9WgXcQ",
            "author": "Ludovox",
            "duration": "12:10",
            "has_transcript": True,
            "annotations": [{"title": "Règles complètes de Terraforming Mars"}],
        }
        return "youtube.md", transcript.encode("utf-8"), "text/markdown; video=youtube", transcript, meta

    async def fake_summarize(*args, **kwargs):
        return "### Synthèse\n- Mise en place [▶ 00:00](https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=0s)\n- Cartes Projet [▶ 03:45](https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=225s)"

    async def fake_thumb(*args, **kwargs):
        return False

    monkeypatch.setattr(visual_doc_youtube, "fetch_and_parse_web_url", fake_fetch_web)
    monkeypatch.setattr(visual_doc_youtube, "summarize_extracted_link", fake_summarize)
    monkeypatch.setattr(visual_doc_youtube, "_try_save_youtube_thumbnail_cover", fake_thumb)
    monkeypatch.setattr(visual_doc_links, "summarize_extracted_link", fake_summarize)

    alice = _login(app, settings, "alice")
    bob = _login(app, settings, "bob")

    resp = alice.post(
        "/api/visual-docs",
        data={
            "youtube_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "doc_category": "boardgame",
            "work_language": "fr",
        },
        files=[("supplementary_files", ("faq_officielle.txt", b"Erratum : la carte Projet coute 1 MC de moins.", "text/plain"))],
    )
    assert resp.status_code == 201, resp.text
    doc = resp.json()
    assert doc["source_type"] == "youtube"
    assert doc["youtube_video_id"] == "dQw4w9WgXcQ"
    assert doc["youtube_url"] == "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    assert doc["youtube_author"] == "Ludovox"
    assert doc["page_count"] >= 1
    assert len(doc["external_links"]) == 1
    assert "03:45" in doc["compiled_markdown"]

    # Isolement BOLA : Bob ne peut pas lire le document YouTube d'Alice
    assert bob.get(f"/api/visual-docs/{doc['id']}").status_code == 404

    # Le contexte LLM injecte l'ID vidéo et le format de lien horodaté obligatoire
    ctx = visual_documents.build_visual_docs_context([doc], query_text="Comment jouer une carte Projet ?")
    assert "VIDÉO YOUTUBE PRINCIPALE" in ctx
    assert "dQw4w9WgXcQ" in ctx
    assert "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=<secondes>s" in ctx
    assert "CITATIONS HORODATÉES CLIQUABLES" in VISUAL_DOC_SYSTEM_PROMPT


def test_create_visual_doc_youtube_rejects_missing_transcript_and_invalid_url(tmp_path, monkeypatch):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=False)
    app = _create_app_with_users(settings)
    alice = _login(app, settings, "alice")

    # Ni fichier ni URL YouTube -> 422
    empty_resp = alice.post("/api/visual-docs", data={"title": "Vide"})
    assert empty_resp.status_code == 422

    # URL non-YouTube -> 422
    bad_url = alice.post("/api/visual-docs", data={"youtube_url": "https://example.com/article"})
    assert bad_url.status_code == 422

    # Vidéo sans transcript -> 422 explicite
    async def fake_no_transcript(*args, **kwargs):
        return "yt.md", b"Description courte", "text/markdown; video=youtube", "Description courte", {"has_transcript": False}

    monkeypatch.setattr(visual_doc_youtube, "fetch_and_parse_web_url", fake_no_transcript)
    no_tr = alice.post("/api/visual-docs", data={"youtube_url": "https://youtu.be/dQw4w9WgXcQ"})
    assert no_tr.status_code == 422
    assert "transcript" in no_tr.json()["detail"].lower()


def test_supplementary_youtube_link_injects_timestamp_url_format_in_context():
    doc = {
        "title": "Livret PDF",
        "slug": "livret-pdf",
        "source_type": "pdf",
        "page_count": 2,
        "figure_count": 0,
        "work_language": "fr",
        "compiled_markdown": "## [p. 1]\nMise en place standard.",
        "pages_meta": [],
        "external_links": [
            {
                "id": "yt1",
                "link_type": "youtube",
                "title": "Tuto vidéo officiel",
                "url": "https://www.youtube.com/watch?v=AbCdEfGhIjK",
                "video_id": "AbCdEfGhIjK",
                "duration": "09:15",
                "author": "Auteur Officiel",
                "summary_markdown": "Explication des combats à [04:10].",
                "extracted_text": "[04:10] Pendant un combat, lancez deux dés.",
            }
        ],
    }
    ctx = visual_documents.build_visual_docs_context([doc], query_text="Comment résoudre un combat ?")
    assert "ID YouTube : `AbCdEfGhIjK`" in ctx
    assert "https://www.youtube.com/watch?v=AbCdEfGhIjK&t=<secondes>s" in ctx
