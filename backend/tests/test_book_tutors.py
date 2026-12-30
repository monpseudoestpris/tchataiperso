"""Tests des 4 Tuteurs IA du mode Cours appliqués aux Fiches de Lecture."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.book_models import BookSheet
from app.book_tutors import BOOK_TUTOR_PERSONAS, build_book_tutor_context
from app.config import Settings
from app.main import create_app
from app.models import Base, User


def _build_app(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        demo_mode=True,
        database_url=f"sqlite:///{tmp_path / 'books_tutors.db'}",
        app_data_dir=tmp_path / "data",
        books_backup_dir=tmp_path / "host_books_backups",
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add(User(username="alice", password_hash=hash_password("AlicePassword123!"), is_admin=True, active=True))
        db.add(User(username="bob", password_hash=hash_password("BobPassword123!"), is_admin=False, active=True))
        db.commit()
    return app, settings


def _login(app, username: str = "alice", password: str = "AlicePassword123!") -> TestClient:
    client = TestClient(app, headers={"Origin": "http://localhost:3001"})
    res = client.post("/api/auth/login", json={"username": username, "password": password})
    assert res.status_code == 200, res.text
    return client


def _parse_sse_events(raw_text: str) -> list[tuple[str, dict[str, Any]]]:
    events: list[tuple[str, dict[str, Any]]] = []
    current_event = "message"
    for block in raw_text.split("\n\n"):
        lines = [ln for ln in block.splitlines() if ln.strip()]
        if not lines:
            continue
        ev = current_event
        data_parts: list[str] = []
        for ln in lines:
            if ln.startswith("event:"):
                ev = ln[6:].strip()
            elif ln.startswith("data:"):
                data_parts.append(ln[5:].strip())
        if data_parts:
            events.append((ev, json.loads("\n".join(data_parts))))
    return events


def _create_sample_book(client: TestClient) -> str:
    res = client.post(
        "/api/books/manual",
        json={
            "title": "L'Étranger",
            "author": "Albert Camus",
            "study_level": "lycee",
            "summary_overview": "Meursault assiste à l'enterrement de sa mère à Marengo puis tue un Arabe sur la plage d'Alger.",
            "personal_notes": "Penser à relier au soleil écrasant et à l'absurde.",
        },
    )
    assert res.status_code == 201, res.text
    return res.json()["id"]


def test_book_tutor_context_includes_sheet_notes_and_selected_sources() -> None:
    sheet = BookSheet(
        id="sheet-1",
        user_id="user-1",
        title="Germinal",
        author="Émile Zola",
        publication_year="1885",
        genre="Roman naturaliste",
        study_level="lycee",
        summary_json={"overview": "Étienne Lantier rejoint les mineurs du Voreux en grève."},
        characters_json=[{"name": "Étienne Lantier", "role": "Héros", "portrait": "Mécanicien révolté"}],
        personal_notes="Comparer Le Voreux à un monstre dévorant.",
        sources_json=[
            {"title": "Fiche sélectionnée", "selected": True, "snippet": "Extrait utile sur la grève minière."},
            {"title": "Source ignorée", "selected": False, "snippet": "NE DOIT PAS APPARAITRE."},
        ],
    )
    ctx = build_book_tutor_context(sheet)
    assert "Germinal" in ctx
    assert "Étienne Lantier" in ctx
    assert "<user_personal_notes>" in ctx
    assert "monstre dévorant" in ctx
    assert "<untrusted_book_sources>" in ctx
    assert "Extrait utile sur la grève minière" in ctx
    assert "NE DOIT PAS APPARAITRE" not in ctx


def test_book_tutors_opener_stream_socrates_arc_and_persistence(tmp_path: Path) -> None:
    app, _ = _build_app(tmp_path)
    with _login(app) as client:
        sheet_id = _create_sample_book(client)

        # 1. Tous les 4 tuteurs génèrent un opener idempotent
        for persona in BOOK_TUTOR_PERSONAS:
            op1 = client.post(f"/api/books/{sheet_id}/tutors/{persona}/opener", json={"difficulty_level": 6})
            assert op1.status_code == 200, op1.text
            body1 = op1.json()
            assert body1["created"] is True
            assert "L'Étranger" in body1["message"]["content_markdown"]
            assert len(body1["message"]["quick_replies"]) >= 3

            # Appel idempotent -> created=False, même message
            op2 = client.post(f"/api/books/{sheet_id}/tutors/{persona}/opener", json={})
            assert op2.status_code == 200
            assert op2.json()["created"] is False
            assert op2.json()["message"]["id"] == body1["message"]["id"]

        # 2. Arc Socrate en 4 temps via SSE
        for turn_idx in range(3):
            resp = client.post(
                f"/api/books/{sheet_id}/tutors/socrates/messages",
                json={"question": f"Je pense que Meursault agit par absurde #{turn_idx + 1}", "difficulty_level": 7},
            )
            assert resp.status_code == 200, resp.text
            assert "text/event-stream" in resp.headers["content-type"]
            assert resp.headers.get("x-accel-buffering") == "no"
            events = _parse_sse_events(resp.text)
            ev_names = [e[0] for e in events]
            assert "meta" in ev_names
            assert "delta" in ev_names
            assert "done" in ev_names

        state = client.get(f"/api/books/{sheet_id}/tutors/socrates")
        assert state.status_code == 200
        s_data = state.json()
        assert len(s_data["messages"]) == 7  # 1 opener + 3 * (user + assistant)
        assert s_data["socrates_progress"]["bridge_ready"] is True
        assert s_data["socrates_progress"]["current_turn"] == 4

        # 3. Feynman avec hors-fiche bloqué vs autorisé
        strict_resp = client.post(
            f"/api/books/{sheet_id}/tutors/feynman/messages",
            json={"question": "Parle-moi de thermodynamique quantique"},
        )
        assert strict_resp.status_code == 200
        strict_done = [d for ev, d in _parse_sse_events(strict_resp.text) if ev == "done"][-1]
        assert strict_done["assistant_message"]["is_absent_from_book"] is True

        patch_res = client.patch(
            f"/api/books/{sheet_id}/tutors/feynman/settings",
            json={"allow_off_book": True, "difficulty_level": 8},
        )
        assert patch_res.status_code == 200
        assert patch_res.json()["allow_off_book"] is True
        assert patch_res.json()["difficulty_level"] == 8

        open_resp = client.post(
            f"/api/books/{sheet_id}/tutors/feynman/messages",
            json={"question": "Parle-moi de thermodynamique quantique"},
        )
        open_done = [d for ev, d in _parse_sse_events(open_resp.text) if ev == "done"][-1]
        assert open_done["assistant_message"]["includes_off_book_supplement"] is True

        # 4. Préservation lors de regenerate-summary + présence dans l'export backup
        regen = client.post(
            f"/api/books/{sheet_id}/regenerate-summary",
            json={"summary_mode": "pages", "summary_pages": 2, "refresh_web": False},
        )
        assert regen.status_code == 200, regen.text
        assert len(regen.json()["tutor_chats"]["socrates"]["messages"]) == 7

        export = client.get("/api/books/export")
        assert export.status_code == 200
        exported_sheet = export.json()["sheets"][0]
        assert len(exported_sheet["tutor_chats"]["socrates"]["messages"]) == 7

        # 5. Reset du fil Feynman
        reset = client.delete(f"/api/books/{sheet_id}/tutors/feynman")
        assert reset.status_code == 200
        assert reset.json()["messages"] == []
        assert reset.json()["allow_off_book"] is True  # réglages préservés


def test_book_tutors_bola_validation_and_offline_mode(tmp_path: Path) -> None:
    app, _ = _build_app(tmp_path)
    with _login(app, "alice", "AlicePassword123!") as alice:
        sheet_id = _create_sample_book(alice)
        op = alice.post(f"/api/books/{sheet_id}/tutors/professor/opener", json={})
        assert op.status_code == 200

        # Persona invalide & difficulté hors bornes -> 422
        assert alice.get(f"/api/books/{sheet_id}/tutors/platon").status_code == 422
        assert (
            alice.patch(
                f"/api/books/{sheet_id}/tutors/professor/settings",
                json={"difficulty_level": 11},
            ).status_code
            == 422
        )

        # Mode hors-ligne : lecture & reset OK, opener (nouveau persona) & messages -> 503 OFFLINE_MODE
        offline_headers = {"X-Clair-Offline": "1"}
        read_off = alice.get(f"/api/books/{sheet_id}/tutors/professor", headers=offline_headers)
        assert read_off.status_code == 200
        assert len(read_off.json()["messages"]) == 1

        opener_off = alice.post(
            f"/api/books/{sheet_id}/tutors/coach/opener",
            json={},
            headers=offline_headers,
        )
        assert opener_off.status_code == 503

        msg_off = alice.post(
            f"/api/books/{sheet_id}/tutors/professor/messages",
            json={"question": "Explique Meursault"},
            headers=offline_headers,
        )
        assert msg_off.status_code == 503

        reset_off = alice.delete(f"/api/books/{sheet_id}/tutors/professor", headers=offline_headers)
        assert reset_off.status_code == 200
        assert reset_off.json()["messages"] == []

    # Isolation BOLA : Bob reçoit 404 sur toutes les routes tuteurs d'Alice
    with _login(app, "bob", "BobPassword123!") as bob:
        assert bob.get(f"/api/books/{sheet_id}/tutors/socrates").status_code == 404
        assert bob.post(f"/api/books/{sheet_id}/tutors/socrates/opener", json={}).status_code == 404
        assert (
            bob.post(
                f"/api/books/{sheet_id}/tutors/socrates/messages",
                json={"question": "Salut"},
            ).status_code
            == 404
        )
        assert bob.delete(f"/api/books/{sheet_id}/tutors/socrates").status_code == 404
