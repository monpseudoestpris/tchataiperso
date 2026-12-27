"""Tests d'intégration du mode « Socrate · Le Déclic » (amorce, quick replies, 4 temps, BOLA, hors-ligne)."""

from __future__ import annotations

import json
from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.config import Settings
from app.flashback.legacy_clair_migrator import reset_migrator_cache_for_tests
from app.flashback.models import (
    AnchorLocatorKind,
    CourseDocumentKind,
    FbCitationAnchor,
    FbCourse,
    FbCourseDocument,
    FbSubject,
    FbTheme,
)
from app.flashback.personas_chat import PersonaKind, build_persona_system_instruction
from app.flashback.routers import chat_router
from app.flashback.socrates_opener import (
    SOCRATES_FALLBACK_NO_IDEA,
    sanitize_quick_replies,
)
from app.main import create_app
from app.models import Base, User
from app.offline_mode import set_offline_mode


def _parse_sse(raw_body: str) -> list[tuple[str, dict[str, object]]]:
    events: list[tuple[str, dict[str, object]]] = []
    for block in raw_body.strip().split("\n\n"):
        if not block.strip():
            continue
        ev_name = "message"
        data_str = ""
        for line in block.splitlines():
            if line.startswith("event:"):
                ev_name = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data_str = line.split(":", 1)[1].strip()
        if data_str:
            events.append((ev_name, json.loads(data_str)))
    return events


def _seed_app(tmp_path: Path, *, demo_mode: bool = True):
    reset_migrator_cache_for_tests()
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path}/socrate.db",
        app_data_dir=str(tmp_path / "appdata"),
        demo_mode=demo_mode,
    )
    app = create_app(settings)
    if not getattr(app.state, "flashback_routers_mounted", False):
        app.include_router(chat_router.router)
    Base.metadata.create_all(app.state.engine)

    with app.state.sessions() as db:
        admin = User(username="admin_soc", password_hash=hash_password("pass-admin-1234"), is_admin=True)
        alice = User(username="alice_soc", password_hash=hash_password("pass-alice-1234"), is_admin=False)
        bob = User(username="bob_soc", password_hash=hash_password("pass-bob-1234"), is_admin=False)
        db.add_all([admin, alice, bob])
        db.flush()

        subj = FbSubject(user_id=alice.id, name="SVT", color_token="emerald")
        db.add(subj)
        db.flush()

        theme_with_course = FbTheme(
            user_id=alice.id,
            subject_id=subj.id,
            title="Photosynthèse et respiration",
            course_mode="standard",
            native_language="fr",
        )
        theme_empty = FbTheme(
            user_id=alice.id,
            subject_id=subj.id,
            title="Thème vide sans cours",
            course_mode="standard",
            native_language="fr",
        )
        db.add_all([theme_with_course, theme_empty])
        db.flush()

        course = FbCourse(
            user_id=alice.id,
            theme_id=theme_with_course.id,
            title="La photosynthèse",
            ocr_markdown="# Photosynthèse\nLa plante capte le CO2 de l'air et l'eau pour produire du glucose grâce à la lumière.",
        )
        db.add(course)
        db.flush()

        doc = FbCourseDocument(
            user_id=alice.id,
            course_id=course.id,
            position=0,
            doc_kind=CourseDocumentKind.IMPORTED_SOURCE.value,
            title="Notes SVT",
            markdown_content="La plante capte le CO2 de l'air et l'eau pour produire du glucose grâce à la lumière.",
        )
        db.add(doc)
        db.flush()

        anc = FbCitationAnchor(
            user_id=alice.id,
            theme_id=theme_with_course.id,
            course_id=course.id,
            anchor_code="P1",
            locator_kind=AnchorLocatorKind.PDF_PAGE.value,
            page_number=1,
            verbatim_excerpt="La plante capte le CO2 de l'air et l'eau pour produire du glucose grâce à la lumière.",
        )
        db.add(anc)
        db.commit()
        return app, theme_with_course.id, theme_empty.id


def _login(client: TestClient, username: str, password: str) -> None:
    resp = client.post(
        "/api/auth/login",
        json={"username": username, "password": password},
        headers={"Origin": "http://localhost:3001"},
    )
    assert resp.status_code == 200, resp.text


def test_sanitize_quick_replies_guarantees_relaxed_fallback_and_caps_at_4():
    res = sanitize_quick_replies(["Piste 1", "Piste 2", "Piste 3", "Piste 4 en trop"])
    assert len(res) == 4
    assert res[-1] == SOCRATES_FALLBACK_NO_IDEA

    res_with_custom_no_idea = sanitize_quick_replies(["Piste A", "Piste B", "Franchement, je ne sais pas"])
    assert len(res_with_custom_no_idea) == 3
    assert "je ne sais pas" in res_with_custom_no_idea[-1].lower()


def test_socrates_opener_idempotent_bola_and_4_turn_arc(tmp_path: Path):
    app, theme_id, empty_theme_id = _seed_app(tmp_path, demo_mode=True)
    headers = {"Origin": "http://localhost:3001"}

    with TestClient(app) as alice_client, TestClient(app) as bob_client:
        _login(alice_client, "alice_soc", "pass-alice-1234")
        _login(bob_client, "bob_soc", "pass-bob-1234")

        # Créer session Socrate
        sess_resp = alice_client.post(
            "/api/flashback/chats",
            json={"theme_id": theme_id, "persona": "socrates", "title": "Session socrates"},
            headers=headers,
        )
        assert sess_resp.status_code == 201, sess_resp.text
        session_id = sess_resp.json()["id"]

        # BOLA : Bob ne peut pas déclencher l'amorce d'Alice
        bola_resp = bob_client.post(
            f"/api/flashback/chats/{session_id}/opener",
            json={"difficulty_level": 5},
            headers=headers,
        )
        assert bola_resp.status_code == 404

        # Amorce Tour 1
        opener1 = alice_client.post(
            f"/api/flashback/chats/{session_id}/opener",
            json={"difficulty_level": 4},
            headers=headers,
        )
        assert opener1.status_code == 200, opener1.text
        data1 = opener1.json()
        assert data1["created"] is True
        assert data1["message"]["role"] == "assistant"
        assert "Photosynthèse" in data1["message"]["content_markdown"]
        assert len(data1["message"]["quick_replies"]) == 4
        assert data1["message"]["quick_replies"][-1] == SOCRATES_FALLBACK_NO_IDEA
        assert data1["socrates_progress"]["current_turn"] == 1
        assert data1["socrates_progress"]["bridge_ready"] is False

        # Idempotence : un 2e appel ne duplique pas le message
        opener2 = alice_client.post(
            f"/api/flashback/chats/{session_id}/opener",
            json={"difficulty_level": 4},
            headers=headers,
        )
        assert opener2.status_code == 200
        assert opener2.json()["created"] is False
        assert opener2.json()["message"]["id"] == data1["message"]["id"]

        # Persistance au GET /messages
        listed = alice_client.get(f"/api/flashback/chats/{session_id}/messages")
        assert listed.status_code == 200
        listed_json = listed.json()
        assert len(listed_json["messages"]) == 1
        assert listed_json["messages"][0]["quick_replies"] == data1["message"]["quick_replies"]
        assert listed_json["socrates_progress"]["current_turn"] == 1

        # Enchaînement Tours 2 -> 3 -> 4 (pont vers le cours)
        for idx, reply_txt in enumerate(
            [SOCRATES_FALLBACK_NO_IDEA, "L'air autour de la feuille ?", "Elle fabrique sa matière avec le gaz de l'air !"],
            start=2,
        ):
            turn_resp = alice_client.post(
                f"/api/flashback/chats/{session_id}/messages",
                json={"question": reply_txt, "difficulty_level": 4},
                headers=headers,
            )
            assert turn_resp.status_code == 200
            events = _parse_sse(turn_resp.text)
            verified = next(payload for name, payload in events if name == "verified")
            prog = verified["socrates_progress"]
            assert isinstance(prog, dict)
            assert prog["current_turn"] == idx
            if idx < 4:
                assert prog["bridge_ready"] is False
            else:
                assert prog["bridge_ready"] is True
                assert "Photosynthèse" in str(verified["cleaned_markdown"])

        # Amorce automatique également disponible pour les autres personas (professor, feynman, coach)
        prof_sess = alice_client.post(
            "/api/flashback/chats",
            json={"theme_id": theme_id, "persona": "professor", "title": "Session professor"},
            headers=headers,
        )
        assert prof_sess.status_code == 201
        prof_opener = alice_client.post(
            f"/api/flashback/chats/{prof_sess.json()['id']}/opener",
            json={},
            headers=headers,
        )
        assert prof_opener.status_code == 200
        assert len(prof_opener.json()["message"]["quick_replies"]) >= 3
        assert prof_opener.json()["socrates_progress"] is None

        # Thème vide : amorce douce sans quick replies ni crash
        empty_sess = alice_client.post(
            "/api/flashback/chats",
            json={"theme_id": empty_theme_id, "persona": "socrates", "title": "Session socrates vide"},
            headers=headers,
        )
        assert empty_sess.status_code == 201
        empty_opener = alice_client.post(
            f"/api/flashback/chats/{empty_sess.json()['id']}/opener",
            json={},
            headers=headers,
        )
        assert empty_opener.status_code == 200
        assert empty_opener.json()["message"]["quick_replies"] == []
        assert empty_opener.json()["message"]["is_absent_from_course"] is True


def test_socrates_opener_respects_offline_mode_in_prod(tmp_path: Path):
    app, theme_id, _ = _seed_app(tmp_path, demo_mode=False)
    headers = {"Origin": "http://localhost:3001"}

    with TestClient(app) as client:
        _login(client, "alice_soc", "pass-alice-1234")
        sess_resp = client.post(
            "/api/flashback/chats",
            json={"theme_id": theme_id, "persona": "socrates", "title": "Session socrates"},
            headers=headers,
        )
        assert sess_resp.status_code == 201
        session_id = sess_resp.json()["id"]

        set_offline_mode(app.state.settings, True)
        try:
            resp = client.post(
                f"/api/flashback/chats/{session_id}/opener",
                json={"difficulty_level": 5},
                headers=headers,
            )
            assert resp.status_code == 503
            detail = resp.json()["detail"]
            assert isinstance(detail, dict) and detail.get("code") == "OFFLINE_MODE"
        finally:
            set_offline_mode(app.state.settings, False)


def test_persona_opener_prod_routing_path_for_feynman_and_coach(tmp_path: Path, monkeypatch):
    from types import SimpleNamespace

    app, theme_id, _ = _seed_app(tmp_path, demo_mode=False)
    headers = {"Origin": "http://localhost:3001"}

    def fake_generate_text(self, req, route):
        return SimpleNamespace(
            text=json.dumps(
                {
                    "message": "Explique-moi la photosynthèse comme si j'avais 12 ans !",
                    "quick_replies": ["En gros c'est…", "Donne-moi un indice"],
                },
                ensure_ascii=False,
            ),
            model_id=route.model_id,
        )

    monkeypatch.setattr("app.flashback.ai.clair_adapter.ClairAiAdapter.generate_text", fake_generate_text)

    with TestClient(app) as client:
        _login(client, "alice_soc", "pass-alice-1234")
        for persona in ("feynman", "coach", "professor", "socrates"):
            s_resp = client.post(
                "/api/flashback/chats",
                json={"theme_id": theme_id, "persona": persona, "title": f"Test {persona}"},
                headers=headers,
            )
            assert s_resp.status_code == 201
            op = client.post(
                f"/api/flashback/chats/{s_resp.json()['id']}/opener",
                json={"difficulty_level": 5},
                headers=headers,
            )
            assert op.status_code == 200, f"{persona}: {op.text}"
            assert op.json()["message"]["content_markdown"]
            assert len(op.json()["message"]["quick_replies"]) >= 2


def test_socrates_system_prompt_injects_course_level_and_turn():
    from app.flashback.context_bundle import CompiledThemeBundle

    bundle = CompiledThemeBundle(
        theme_id="t1",
        theme_title="Photosynthèse et respiration",
        course_mode="standard",
        native_language="fr",
        target_language="",
        context_markdown="Cours test",
        total_tokens=100,
        level_used="direct",
        bundle_sha256="abc123",
        anchors_by_code={},
        cached_content_name=None,
    )
    prompt_t2 = build_persona_system_instruction(
        persona=PersonaKind.SOCRATES,
        bundle=bundle,
        profile_xml="<student_profile_data/>",
        allow_off_course=False,
        difficulty_level=3,
        socrates_turn=2,
    )
    assert "Photosynthèse et respiration" in prompt_t2
    assert "découverte / grand débutant" in prompt_t2
    assert "TOUR 2 / 4" in prompt_t2
    assert "ZÉRO JARGON" in prompt_t2

    prompt_t4 = build_persona_system_instruction(
        persona=PersonaKind.SOCRATES,
        bundle=bundle,
        profile_xml="<student_profile_data/>",
        allow_off_course=False,
        difficulty_level=8,
        socrates_turn=4,
    )
    assert "TOUR 4 / 4" in prompt_t4
    assert "RÈGLE ZÉRO HALLUCINATION" in prompt_t4
