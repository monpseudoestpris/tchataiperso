"""Tests backend du Mode Prononciation (Studio Langues) : génération, complétion XP, isolation & hors-ligne."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.language_pronunciation import sanitize_pronunciation_drills
from app.main import create_app

ORIGIN = {"origin": "http://localhost:3001"}


def _client_and_app(tmp_path: Path):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=True, cors_origins="http://localhost:3001")
    app = create_app(settings)
    from app.auth import hash_password
    from app.models import Base, User

    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        for name in ("alice", "bob"):
            db.add(User(username=name, password_hash=hash_password("SuperSecret123!"), is_admin=name == "alice", active=True))
        db.commit()
    return TestClient(app), app


def _login(client: TestClient, username: str) -> None:
    client.cookies.clear()
    resp = client.post("/api/auth/login", json={"username": username, "password": "SuperSecret123!"}, headers=ORIGIN)
    assert resp.status_code == 200


def test_sanitize_pronunciation_drills_dedups_and_limits():
    raw = [
        {"text": "Hello world", "translation": "Bonjour le monde", "focus_fr": "Son H"},
        {"text": "hello world", "translation": "doublon"},
        {"sentence": "Good morning", "translation": "Bonjour"},
        {"text": "   "},
        "invalid",
    ]
    cleaned = sanitize_pronunciation_drills(raw, limit=5)
    assert len(cleaned) == 2
    assert cleaned[0]["text"] == "Hello world"
    assert cleaned[1]["text"] == "Good morning"


def test_pronunciation_generate_complete_isolation_and_offline(tmp_path: Path):
    client, _app = _client_and_app(tmp_path)
    with client:
        _login(client, "alice")
        profile = client.post("/api/language/profiles", json={"language": "en", "variant": "en-US", "level": "B1"}, headers=ORIGIN).json()
        pid = profile["id"]

        # 1. Mode sentences (thème libre + style phonetics)
        res_sent = client.post(
            f"/api/language/profiles/{pid}/pronunciation/generate",
            json={"mode": "sentences", "style": "phonetics", "theme_label": "Voyage", "count": 4},
            headers=ORIGIN,
        )
        assert res_sent.status_code == 200, res_sent.text
        payload_sent = res_sent.json()
        assert len(payload_sent["items"]) == 4
        assert payload_sent["items"][0]["text"]

        # 2. Mode from_words (mots saisis par l'élève)
        res_words = client.post(
            f"/api/language/profiles/{pid}/pronunciation/generate",
            json={"mode": "from_words", "seed_words": ["squirrel", "through", "schedule"], "count": 3},
            headers=ORIGIN,
        )
        assert res_words.status_code == 200, res_words.text
        payload_words = res_words.json()
        assert len(payload_words["items"]) == 3
        assert any("squirrel" in item["text"].lower() for item in payload_words["items"])

        # 3. Validation : from_words vide -> 400, mode/style invalides -> 400
        assert client.post(
            f"/api/language/profiles/{pid}/pronunciation/generate",
            json={"mode": "from_words", "seed_words": ["   "]},
            headers=ORIGIN,
        ).status_code == 400
        assert client.post(
            f"/api/language/profiles/{pid}/pronunciation/generate",
            json={"mode": "unknown"},
            headers=ORIGIN,
        ).status_code == 400
        assert client.post(
            f"/api/language/profiles/{pid}/pronunciation/generate",
            json={"mode": "sentences", "style": "invalid"},
            headers=ORIGIN,
        ).status_code == 400

        # 4. Complétion de session : attribution XP
        comp = client.post(
            f"/api/language/profiles/{pid}/pronunciation/complete",
            json={"items_practiced": 4, "average_score_pct": 88},
            headers=ORIGIN,
        )
        assert comp.status_code == 200, comp.text
        comp_data = comp.json()
        assert comp_data["progress"]["gained"] == 12
        assert comp_data["profile"]["xp_total"] >= 12

        # 5. Analyse d'un mot isolé
        wav_stub = b"RIFF\x24\x00\x00\x00WAVEfmt " + b"\x00" * 40
        word_pron = client.post(
            "/api/language/pronunciation/analyze",
            data={"expected": "squirrel", "language": "en", "variant": "en-US"},
            files={"file": ("repeat.wav", wav_stub, "audio/wav")},
            headers=ORIGIN,
        )
        assert word_pron.status_code == 200
        assert word_pron.json()["score_pct"] == 84

        # 6. Mode Hors-Ligne -> 503 OFFLINE_MODE sur generate et analyze
        assert client.post("/api/system/offline-mode", json={"offline": True}, headers=ORIGIN).status_code == 200
        off_gen = client.post(
            f"/api/language/profiles/{pid}/pronunciation/generate",
            json={"mode": "sentences", "theme_label": "Voyage", "count": 4},
            headers=ORIGIN,
        )
        assert off_gen.status_code == 503
        assert off_gen.json().get("code") == "OFFLINE_MODE"

        off_analyze = client.post(
            "/api/language/pronunciation/analyze",
            data={"expected": "squirrel", "language": "en", "variant": "en-US"},
            files={"file": ("repeat.wav", wav_stub, "audio/wav")},
            headers=ORIGIN,
        )
        assert off_analyze.status_code == 503
        assert off_analyze.json().get("code") == "OFFLINE_MODE"
        assert client.post("/api/system/offline-mode", json={"offline": False}, headers=ORIGIN).status_code == 200

        # 7. Isolation inter-utilisateurs -> 404
        _login(client, "bob")
        assert client.post(
            f"/api/language/profiles/{pid}/pronunciation/generate",
            json={"mode": "sentences", "theme_label": "Voyage"},
            headers=ORIGIN,
        ).status_code == 404
        assert client.post(
            f"/api/language/profiles/{pid}/pronunciation/complete",
            json={"items_practiced": 3, "average_score_pct": 80},
            headers=ORIGIN,
        ).status_code == 404


def test_audit_fixes_ssrf_card_id_fill_blank_and_crud(tmp_path: Path):
    from app.language_content import build_quiz
    from app.language_exercises import build_advanced_quiz
    from app.language_images import _safe_http_url

    # 1. Anti-SSRF / HTTPS strict sur les URLs d'images
    assert _safe_http_url("https://images.example.com/photo.jpg") == "https://images.example.com/photo.jpg"
    assert _safe_http_url("http://images.example.com/photo.jpg") == ""
    assert _safe_http_url("https://127.0.0.1/secret.png") == ""
    assert _safe_http_url("https://localhost/internal.png") == ""
    assert _safe_http_url("https://192.168.1.10/a.jpg") == ""

    # 2. Propagation card_id + déduplication options dans build_quiz
    quiz = build_quiz(
        [
            {"term": "cat", "translation": "chat", "card_id": "c1"},
            {"term": "dog", "translation": "chien", "card_id": "c2"},
            {"term": "bird", "translation": "oiseau", "card_id": "c3"},
            {"term": "fish", "translation": "poisson", "card_id": "c4"},
        ],
        size=4,
        seed=1,
    )
    assert all("card_id" in item for item in quiz)

    # 3. fill_blank respecte les frontières de mot et retire l'article des distracteurs
    adv = build_advanced_quiz(
        [
            {"term": "on", "translation": "sur", "example": "The station is open on Monday.", "example_translation": "La gare est ouverte lundi."},
            {"term": "the train", "translation": "le train", "example": "The train arrives early.", "example_translation": "Le train arrive tôt."},
            {"term": "the ticket", "translation": "le billet", "example": "Buy the ticket here.", "example_translation": "Achetez le billet ici."},
            {"term": "the bus", "translation": "le bus", "example": "Take the bus now.", "example_translation": "Prenez le bus maintenant."},
        ],
        size=8,
        seed=2,
    )
    for item in adv:
        if item["kind"] == "fill_blank":
            assert "stati___" not in item["sentence_masked"]
            assert len(item["options"]) == len(set(item["options"]))

    # 4. daily_goal_xp + DELETE lesson/conversation + isolation 404
    client, _app = _client_and_app(tmp_path)
    with client:
        _login(client, "alice")
        prof = client.post(
            "/api/language/profiles",
            json={"language": "en", "variant": "en-GB", "level": "A2", "daily_goal_xp": 50},
            headers=ORIGIN,
        ).json()
        assert prof["daily_goal_xp"] == 50
        assert prof["variant"] == "en-GB"
        pid = prof["id"]

        lesson = client.post(f"/api/language/profiles/{pid}/lessons", json={"kind": "vocab", "theme_id": "food"}, headers=ORIGIN).json()
        conv = client.post(
            f"/api/language/profiles/{pid}/conversations",
            json={"scenario_id": "custom", "custom_brief": "Commander un café"},
            headers=ORIGIN,
        ).json()

        _login(client, "bob")
        assert client.delete(f"/api/language/lessons/{lesson['id']}", headers=ORIGIN).status_code == 404
        assert client.delete(f"/api/language/conversations/{conv['id']}", headers=ORIGIN).status_code == 404

        _login(client, "alice")
        assert client.delete(f"/api/language/lessons/{lesson['id']}", headers=ORIGIN).status_code == 200
        assert client.get(f"/api/language/lessons/{lesson['id']}").status_code == 404
        assert client.delete(f"/api/language/conversations/{conv['id']}", headers=ORIGIN).status_code == 200
        assert client.get(f"/api/language/conversations/{conv['id']}").status_code == 404
