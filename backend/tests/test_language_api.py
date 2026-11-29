"""Tests T2 Studio Langues : moteur de contenu, conversation et API `/api/language/*` (ADR-0014)."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.language_content import build_quiz, check_typed_answer, compare_pronunciation, sanitize_vocab_words
from app.language_conversation import append_assistant_turn, append_user_message, mark_objectives, sanitize_turn
from app.main import create_app

ORIGIN = {"origin": "http://localhost:3001"}


def _client(tmp_path: Path) -> TestClient:
    settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=True, cors_origins="http://localhost:3001")
    app = create_app(settings)
    from app.auth import hash_password
    from app.models import Base, User

    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        for name in ("alice", "bob"):
            db.add(User(username=name, password_hash=hash_password("SuperSecret123!"), is_admin=name == "alice", active=True))
        db.commit()
    return TestClient(app)


def _login(client: TestClient, username: str) -> None:
    client.cookies.clear()
    resp = client.post("/api/auth/login", json={"username": username, "password": "SuperSecret123!"}, headers=ORIGIN)
    assert resp.status_code == 200


# ------------------------------------------------------------------ fonctions pures


def test_compare_pronunciation_word_and_char_level():
    result = compare_pronunciation("I would like a coffee", "I would like the coffee please")
    statuses = [w["status"] for w in result["words"]]
    assert statuses == ["ok", "ok", "ok", "wrong", "ok"]
    assert result["score_pct"] == 80 and result["passed"]
    missing = compare_pronunciation("Good morning", "morning")
    assert missing["words"][0]["status"] == "missing" and missing["score_pct"] == 50
    cjk = compare_pronunciation("你好吗", "你好", script="cjk")
    assert cjk["score_pct"] == 67
    assert compare_pronunciation("Hello!", "hello")["score_pct"] == 100


def test_check_typed_answer_tolerance():
    assert check_typed_answer("la manzana", "La Manzana!")
    assert check_typed_answer("Entschuldigung", "Entschuldigun")
    assert not check_typed_answer("gato", "perro")
    assert not check_typed_answer("si", "no")
    assert not check_typed_answer("hola", "")


def test_sanitize_vocab_words_dedup_and_bounds():
    words = sanitize_vocab_words(
        [{"term": "Hola", "translation": "bonjour"}, {"term": "hola!", "translation": "salut"}, {"term": "", "translation": "x"}, "junk"]
    )
    assert len(words) == 1 and words[0]["term"] == "Hola"
    assert sanitize_vocab_words("not a list") == []


def test_build_quiz_kinds_and_determinism():
    words = [{"term": f"t{i}", "translation": f"f{i}"} for i in range(6)]
    quiz_a = build_quiz(words, size=10, seed=42)
    quiz_b = build_quiz(words, size=10, seed=42)
    assert quiz_a == quiz_b and len(quiz_a) == 10
    assert {item["kind"] for item in quiz_a} == {"mcq_to_fr", "mcq_to_target", "listen_choose", "listen_type", "speak"}
    for item in quiz_a:
        if "options" in item:
            assert item["answer"] in item["options"] and len(set(item["options"])) == len(item["options"])
    assert build_quiz([], size=5) == []


def test_sanitize_turn_and_message_helpers():
    turn = sanitize_turn(
        {"reply": " Hi ", "corrections": [{"original": "I has", "corrected": "I have"}, {"original": "ok", "corrected": "ok"}],
         "objectives_done": [0, 0, 7, "x"], "ended": 1},
        objective_count=2,
    )
    assert turn["reply"] == "Hi" and len(turn["corrections"]) == 1 and turn["objectives_done"] == [0] and turn["ended"] is True
    msgs = append_user_message([], "I has a dog")
    msgs = append_assistant_turn(msgs, turn)
    assert msgs[0]["corrections"][0]["corrected"] == "I have" and msgs[1]["role"] == "assistant"
    assert mark_objectives([{"text": "a", "done": False}, {"text": "b", "done": True}], [0]) == [
        {"text": "a", "done": True}, {"text": "b", "done": True},
    ]


# ------------------------------------------------------------------ API


def test_language_api_full_flow_and_isolation(tmp_path: Path):
    with _client(tmp_path) as client:
        _login(client, "alice")
        catalog = client.get("/api/language/catalog").json()
        assert len(catalog["languages"]) == 15

        bad = client.post("/api/language/profiles", json={"language": "en", "level": "Z9"}, headers=ORIGIN)
        assert bad.status_code == 400
        unknown = client.post("/api/language/profiles", json={"language": "tlh", "level": "A1"}, headers=ORIGIN)
        assert unknown.status_code == 400

        profile = client.post("/api/language/profiles", json={"language": "en", "variant": "en-GB", "level": "a2"}, headers=ORIGIN).json()
        assert profile["variant"] == "en-GB" and profile["level"] == "A2"
        again = client.post("/api/language/profiles", json={"language": "en", "variant": "en-US", "level": "B1"}, headers=ORIGIN).json()
        assert again["id"] == profile["id"] and again["level"] == "B1"
        pid = profile["id"]

        no_theme = client.post(f"/api/language/profiles/{pid}/lessons", json={}, headers=ORIGIN)
        assert no_theme.status_code == 400
        lesson = client.post(f"/api/language/profiles/{pid}/lessons", json={"theme_id": "food"}, headers=ORIGIN).json()
        assert lesson["theme_label"] == "Nourriture & boissons" and len(lesson["content"]["words"]) >= 3
        assert len(client.get(f"/api/language/profiles/{pid}/lessons").json()) == 1

        quiz = client.get(f"/api/language/lessons/{lesson['id']}/quiz?seed=1&size=5").json()
        assert len(quiz["items"]) == 5

        done = client.post(f"/api/language/lessons/{lesson['id']}/complete", json={"score_pct": 80}, headers=ORIGIN).json()
        assert done["cards_created"] == len(lesson["content"]["words"])
        assert done["progress"]["gained"] == 23 and done["profile"]["streak_days"] == 1
        redo = client.post(f"/api/language/lessons/{lesson['id']}/complete", json={"score_pct": 50}, headers=ORIGIN).json()
        assert redo["cards_created"] == 0

        due = client.get(f"/api/language/profiles/{pid}/cards/due").json()
        assert len(due) == done["cards_created"]
        reviewed = client.post(f"/api/language/cards/{due[0]['id']}/review", json={"quality": 5}, headers=ORIGIN).json()
        assert reviewed["card"]["repetitions"] == 1
        assert len(client.get(f"/api/language/profiles/{pid}/cards/due").json()) == len(due) - 1
        assert client.get(f"/api/language/profiles/{pid}/review-quiz").status_code == 200

        pron = client.post(
            "/api/language/pronunciation/check", json={"expected": "Good morning", "transcript": "good morning", "language": "en"}, headers=ORIGIN
        ).json()
        assert pron["score_pct"] == 100
        assert client.post("/api/language/answers/check", json={"expected": "water", "given": "Water"}, headers=ORIGIN).json() == {"correct": True}

        tts = client.post("/api/language/tts", json={"text": "Hello", "language": "en", "variant": "en-GB"}, headers=ORIGIN)
        assert tts.status_code == 200 and tts.content.startswith(b"RIFF")
        assert client.post("/api/language/tts", json={"text": "Hi", "language": "xx"}, headers=ORIGIN).status_code == 400

        conv = client.post(f"/api/language/profiles/{pid}/conversations", json={"scenario_id": "cafe_order"}, headers=ORIGIN).json()
        assert conv["status"] == "active" and conv["messages"][0]["role"] == "assistant" and len(conv["objectives"]) == 4
        assert client.post(f"/api/language/profiles/{pid}/conversations", json={"scenario_id": "nope"}, headers=ORIGIN).status_code == 400
        turn = client.post(f"/api/language/conversations/{conv['id']}/turn", json={"text": "A coffee please"}, headers=ORIGIN).json()
        assert turn["reply"] and turn["conversation"]["objectives"][0]["done"] is True
        finished = client.post(f"/api/language/conversations/{conv['id']}/finish", headers=ORIGIN).json()
        assert finished["conversation"]["status"] == "finished" and finished["conversation"]["report"]["objectives_total"] == 4
        closed = client.post(f"/api/language/conversations/{conv['id']}/turn", json={"text": "hi"}, headers=ORIGIN)
        assert closed.status_code == 409

        # Isolation : bob ne voit ni le profil, ni la leçon, ni les cartes, ni la conversation d'alice
        _login(client, "bob")
        assert client.get("/api/language/profiles").json() == []
        assert client.get(f"/api/language/profiles/{pid}/lessons").status_code == 404
        assert client.get(f"/api/language/lessons/{lesson['id']}").status_code == 404
        assert client.post(f"/api/language/cards/{due[1]['id']}/review", json={"quality": 5}, headers=ORIGIN).status_code == 404
        assert client.get(f"/api/language/conversations/{conv['id']}").status_code == 404
        assert client.post(f"/api/language/lessons/{lesson['id']}/complete", json={}, headers=ORIGIN).status_code == 404


def test_language_api_requires_auth(tmp_path: Path):
    with _client(tmp_path) as client:
        assert client.get("/api/language/catalog").status_code == 401
