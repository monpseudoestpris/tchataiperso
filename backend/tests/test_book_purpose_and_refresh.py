"""Tests d'intégration : Fiches de Lecture Intention/Morale (arbitrage gemini-decision-2) & Update SearXNG."""

from __future__ import annotations

import asyncio
from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.book_purpose_grounding import (
    build_demo_purpose_and_takeaways,
    merge_unique_book_sources,
    verify_purpose_grounding_with_decision2,
)
from app.config import Settings
from app.main import create_app
from app.models import Base, User
from app.offline_mode import set_offline_mode


def test_verify_purpose_grounding_with_decision2_reclassifies_and_strips_fake_source(monkeypatch):
    class FakeSettings:
        demo_mode = False

    async def fake_decision2(settings, *, input_text, questions, timeout_seconds=25.0):
        assert "why_author_wrote" in questions
        assert "moral_and_message" in questions
        assert "takeaway_0" in questions
        return {
            "why_author_wrote": {"choice": "sourced"},
            "moral_and_message": {"choice": "interpreted"},
            "what_it_brings": {"choice": "mixed"},
            "takeaway_0": {"choice": "interpreted"},
            "takeaway_1": {"choice": "sourced"},
        }

    monkeypatch.setattr("app.book_purpose_grounding.call_gemini_decision_2", fake_decision2)
    initial = build_demo_purpose_and_takeaways(title="Roman Récent", author="Auteur Test")
    initial["moral_and_message"]["basis"] = "sourced"
    initial["moral_and_message"]["source_ref"] = "Source inventée"

    verified = asyncio.run(
        verify_purpose_grounding_with_decision2(
            FakeSettings(),
            purpose=initial,
            research_context="Entretien de l'auteur dans Télérama expliquant la genèse du roman.",
        )
    )
    assert verified["verified_by"] == "gemini-decision-2"
    assert verified["why_author_wrote"]["basis"] == "sourced"
    assert verified["moral_and_message"]["basis"] == "interpreted"
    assert verified["moral_and_message"]["source_ref"] == ""
    assert verified["what_it_brings"]["basis"] == "mixed"
    assert verified["key_takeaways"][0]["basis"] == "interpreted"
    assert verified["key_takeaways"][0]["source_ref"] == ""


def test_merge_unique_book_sources_deduplicates_by_url():
    existing = [
        {"title": "Article A", "url": "https://example.com/a/", "domain": "example.com"},
    ]
    incoming = [
        {"title": "Article A dup", "url": "https://example.com/a", "domain": "example.com"},
        {"title": "Article B", "url": "https://example.com/b", "domain": "example.com"},
    ]
    merged, added = merge_unique_book_sources(existing, incoming)
    assert added == 1
    assert len(merged) == 2


def test_book_purpose_regenerate_and_refresh_web_preserve_notes_rating_and_sm2(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path}/books_purpose.db",
        app_data_dir=str(tmp_path / "appdata"),
        demo_mode=True,
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add_all(
            [
                User(username="admin_bk", password_hash=hash_password("pass-admin-1234"), is_admin=True),
                User(username="alice_bk", password_hash=hash_password("pass-alice-1234"), is_admin=False),
                User(username="bob_bk", password_hash=hash_password("pass-bob-1234"), is_admin=False),
            ]
        )
        db.commit()

    headers = {"Origin": "http://localhost:3001"}
    with TestClient(app) as alice, TestClient(app) as bob:
        assert alice.post("/api/auth/login", json={"username": "alice_bk", "password": "pass-alice-1234"}, headers=headers).status_code == 200
        assert bob.post("/api/auth/login", json={"username": "bob_bk", "password": "pass-bob-1234"}, headers=headers).status_code == 200

        # Générer une fiche (contient déjà purpose_and_takeaways)
        r_gen = alice.post(
            "/api/books/generate",
            json={"title": "L'Anomalie", "author": "Hervé Le Tellier", "study_level": "general"},
            headers=headers,
        )
        assert r_gen.status_code == 201, r_gen.text
        sheet = r_gen.json()
        sheet_id = sheet["id"]
        assert sheet["purpose_and_takeaways"]["why_author_wrote"]["text"]
        assert sheet["purpose_and_takeaways"]["why_author_wrote"]["basis"] in {"sourced", "mixed", "interpreted"}
        initial_fc_count = len(sheet["flashcards"])

        # Enregistrer notes personnelles et note /5
        r_patch = alice.patch(
            f"/api/books/{sheet_id}",
            json={"personal_notes": "Mes notes précieuses à ne jamais perdre", "rating": 5},
            headers=headers,
        )
        assert r_patch.status_code == 200

        # BOLA -> 404
        assert bob.post(f"/api/books/{sheet_id}/regenerate-purpose", json={}, headers=headers).status_code == 404
        assert bob.post(f"/api/books/{sheet_id}/refresh-web", headers=headers).status_code == 404

        # Régénération ciblée purpose
        r_purp = alice.post(f"/api/books/{sheet_id}/regenerate-purpose", json={"refresh_web": False}, headers=headers)
        assert r_purp.status_code == 200, r_purp.text
        assert r_purp.json()["purpose_and_takeaways"]["moral_and_message"]["text"]

        # Mise à jour SearXNG non-destructive
        r_ref = alice.post(f"/api/books/{sheet_id}/refresh-web", headers=headers)
        assert r_ref.status_code == 200, r_ref.text
        ref_data = r_ref.json()
        assert "added_sources_count" in ref_data
        updated = ref_data["sheet"]
        assert updated["personal_notes"] == "Mes notes précieuses à ne jamais perdre"
        assert updated["rating"] == 5
        assert len(updated["flashcards"]) == initial_fc_count
        assert updated["purpose_and_takeaways"]["key_takeaways"]

        # Hors-ligne -> 503 OFFLINE_MODE
        set_offline_mode(app.state.settings, True)
        try:
            r_off1 = alice.post(f"/api/books/{sheet_id}/regenerate-purpose", json={}, headers=headers)
            r_off2 = alice.post(f"/api/books/{sheet_id}/refresh-web", headers=headers)
            assert r_off1.status_code == 503
            assert r_off2.status_code == 503
        finally:
            set_offline_mode(app.state.settings, False)
