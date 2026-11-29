"""Tests V2 Studio Langues : prononciation fine, shadowing, carnet d'erreurs, exercices avancés, cours/grammaire/histoires (T4-T6)."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.language_exercises import build_advanced_quiz
from app.language_pronunciation import sanitize_pronunciation_analysis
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


def test_build_advanced_quiz_formats():
    words = [
        {"term": "coffee", "translation": "café", "emoji": "☕", "example": "I would like a coffee please.", "example_translation": "Je voudrais un café."},
        {"term": "water", "translation": "eau", "emoji": "💧", "example": "Can I have some cold water?", "example_translation": "Puis-je avoir de l'eau froide ?"},
        {"term": "bread", "translation": "pain", "emoji": "🥖", "example": "Fresh bread smells wonderful today.", "example_translation": "Le pain frais sent bon."},
        {"term": "cheese", "translation": "fromage", "emoji": "🧀", "example": "We eat local cheese every evening.", "example_translation": "Nous mangeons du fromage local."},
    ]
    items = build_advanced_quiz(words, size=8, seed=7)
    kinds = {item["kind"] for item in items}
    assert {"match_pairs", "word_order", "fill_blank"} <= kinds
    for item in items:
        if item["kind"] == "fill_blank":
            assert "___" in item["sentence_masked"]
            assert item["answer"] in item["options"]
        elif item["kind"] == "word_order":
            assert sorted(item["tokens"]) == sorted(item["answer_tokens"])
        elif item["kind"] == "match_pairs":
            assert len(item["pairs"]) == 4


def test_sanitize_pronunciation_analysis_clamps_and_diffs():
    res = sanitize_pronunciation_analysis(
        {
            "score_pct": 140,
            "fluency_pct": -10,
            "intonation_pct": 78.6,
            "transcript": "I would like the coffee",
            "mispronounced": [{"word": "the", "issue_fr": "son d", "tip_fr": "langue entre les dents"}],
            "advice_fr": "Bon rythme.",
        },
        expected="I would like a coffee",
        script="latin",
        model_used="gemini-3.8-flash",
    )
    assert res["score_pct"] == 100 and res["fluency_pct"] == 0 and res["intonation_pct"] == 79
    assert res["passed"] is True and len(res["mispronounced"]) == 1
    assert any(w["status"] == "wrong" for w in res["words"])


def test_v2_endpoints_shadowing_courses_mistakes_and_isolation(tmp_path: Path):
    client, app = _client_and_app(tmp_path)
    with client:
        _login(client, "alice")
        profile = client.post("/api/language/profiles", json={"language": "en", "variant": "en-US", "level": "B1"}, headers=ORIGIN).json()
        pid = profile["id"]

        # T4 : Analyse fine prononciation (audio multipart)
        wav_stub = b"RIFF\x24\x00\x00\x00WAVEfmt " + b"\x00" * 40
        pron = client.post(
            "/api/language/pronunciation/analyze",
            data={"expected": "Good morning", "language": "en", "variant": "en-US"},
            files={"file": ("repeat.wav", wav_stub, "audio/wav")},
            headers=ORIGIN,
        )
        assert pron.status_code == 200
        assert pron.json()["score_pct"] == 84 and pron.json()["advice_fr"]

        bad_kind = client.post(f"/api/language/profiles/{pid}/lessons", json={"kind": "invalid", "theme_label": "test"}, headers=ORIGIN)
        assert bad_kind.status_code == 400

        # T4 + T6 : shadowing, course, grammar, story
        for kind in ("shadowing", "course", "grammar", "story"):
            created = client.post(
                f"/api/language/profiles/{pid}/lessons",
                json={"kind": kind, "theme_label": "Voyage"},
                headers=ORIGIN,
            )
            assert created.status_code == 200, (kind, created.text)
            payload = created.json()
            assert payload["kind"] == kind
            filtered = client.get(f"/api/language/profiles/{pid}/lessons?kind={kind}").json()
            assert len(filtered) == 1 and filtered[0]["id"] == payload["id"]

        # T5 : advanced quiz sur leçon vocab + réutilisation sans régénération
        vocab = client.post(f"/api/language/profiles/{pid}/lessons", json={"kind": "vocab", "theme_id": "food"}, headers=ORIGIN).json()
        vocab_again = client.post(f"/api/language/profiles/{pid}/lessons", json={"kind": "vocab", "theme_id": "food"}, headers=ORIGIN).json()
        assert vocab_again["id"] == vocab["id"]
        assert len(client.get(f"/api/language/profiles/{pid}/lessons?kind=vocab").json()) == 1
        vocab_regen = client.post(
            f"/api/language/profiles/{pid}/lessons",
            json={"kind": "vocab", "theme_id": "food", "force_regenerate": True},
            headers=ORIGIN,
        ).json()
        assert vocab_regen["id"] == vocab["id"]
        assert len(client.get(f"/api/language/profiles/{pid}/lessons?kind=vocab").json()) == 1
        adv = client.get(f"/api/language/lessons/{vocab['id']}/advanced-quiz?seed=1").json()
        assert adv["items"] and any(i["kind"] == "match_pairs" for i in adv["items"])

        # T5 : carnet d'erreurs vide -> drills renvoie 400
        assert client.get(f"/api/language/profiles/{pid}/mistakes").json() == {"items": []}
        assert client.post(f"/api/language/profiles/{pid}/mistakes/drills", headers=ORIGIN).status_code == 400

        # Injecter une conversation avec correction pour tester le carnet + drills
        conv = client.post(f"/api/language/profiles/{pid}/conversations", json={"scenario_id": "cafe_order"}, headers=ORIGIN).json()
        from app.language_models import LanguageConversation

        with app.state.sessions() as db:
            row = db.get(LanguageConversation, conv["id"])
            assert row is not None
            row.messages_json = [
                {
                    "role": "user",
                    "content": "I has a coffee",
                    "corrections": [{"original": "I has", "corrected": "I have", "explanation_fr": "1re personne : have"}],
                }
            ]
            db.commit()

        mistakes = client.get(f"/api/language/profiles/{pid}/mistakes").json()["items"]
        assert len(mistakes) == 1 and mistakes[0]["corrected"] == "I have"
        drills = client.post(f"/api/language/profiles/{pid}/mistakes/drills", headers=ORIGIN).json()["drills"]
        assert len(drills) >= 1 and drills[0]["answer"] == "I have"

        # Isolation : bob ne voit pas les erreurs d'alice
        _login(client, "bob")
        assert client.get(f"/api/language/profiles/{pid}/mistakes").status_code == 404
        assert client.post(f"/api/language/profiles/{pid}/mistakes/drills", headers=ORIGIN).status_code == 404
        assert client.get(f"/api/language/lessons/{vocab['id']}/advanced-quiz").status_code == 404
