import io
import json
from contextlib import contextmanager

import pytest
from fastapi.testclient import TestClient
from docx import Document
from PIL import Image
from pydantic import SecretStr
from pypdf import PdfWriter
from pypdf.generic import DictionaryObject, NameObject, DecodedStreamObject
from sqlalchemy import select

from app import providers
from app.auth import hash_password
from app.config import Settings
from app.main import create_app
from app.models import Conversation, ConversationSkill, Message, Skill, User
from app.schemas import DocumentExtraction, ExtractedPage


@pytest.fixture
def settings(tmp_path):
    return Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=True)


@contextmanager
def authenticated_client(settings, app=None):
    app = app or create_app(settings)
    origin = settings.origins[0]
    from app.models import Base
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        existing = db.scalar(select(User).where(User.username == "tester"))
        if not existing:
            db.add(User(username="tester", password_hash=hash_password("correct horse battery"), is_admin=True))
            db.commit()
    with TestClient(app, base_url=origin, headers={"Origin": origin}) as value:
        response = value.post("/api/auth/login", json={"username": "tester", "password": "correct horse battery"})
        assert response.status_code == 200
        yield value


@pytest.fixture
def client(settings):
    with authenticated_client(settings) as value:
        yield value


def events(response):
    result = []
    for block in response.text.strip().split("\n\n"):
        lines = block.splitlines()
        event_lines = [line[7:] for line in lines if line.startswith("event: ")]
        data_lines = [line[6:] for line in lines if line.startswith("data: ")]
        if not event_lines or not data_lines:
            continue
        name = event_lines[0]
        data = json.loads(data_lines[0])
        result.append((name, data))
    return result


def conversation(client, **body):
    response = client.post("/api/conversations", json=body)
    assert response.status_code == 201
    return response.json()["id"]


def test_config_and_disabled_credentials(client):
    assert client.get("/api/health").json() == {"status": "ok"}
    config = client.get("/api/config").json()
    assert config["demo_mode"] is True
    assert config["features"] == {
        "chat": True, "google_cloud": False, "web_search": False, "ocr": False, "image_generation": False,
        "sound_effects": False, "music_generation": False, "tts": True, "stt": True,
    }
    assert "api_key" not in json.dumps(config).lower()


@pytest.mark.parametrize("demo,brave,duckduckgo,expected", [
    (True, "brave-secret", True, []),
    (False, "", False, []),
    (False, "brave-secret", False, ["brave"]),
    (False, "", True, ["duckduckgo_instant_answers"]),
    (False, "brave-secret", True, ["brave", "duckduckgo_instant_answers"]),
])
def test_config_announces_only_enabled_search_providers(client, settings, demo, brave, duckduckgo, expected):
    settings.demo_mode = demo
    settings.brave_api_key = SecretStr(brave)
    settings.duckduckgo_enabled = duckduckgo
    config = client.get("/api/config").json()
    assert config["search_providers"] == expected
    assert config["features"]["web_search"] is bool(expected)
    assert "brave-secret" not in json.dumps(config)


def test_searxng_enables_search_without_brave_key(tmp_path):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=False,
                        searxng_url="http://clair-searxng:8080")
    with authenticated_client(settings) as client:
        config = client.get("/api/config").json()
        assert config["features"]["web_search"] is True
        assert "searxng" in config["search_providers"]


def test_app_fails_with_actionable_error_without_admin(tmp_path):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=True)
    with pytest.raises(RuntimeError, match="Aucun administrateur actif"):
        with TestClient(create_app(settings)):
            pass


def test_wildcard_cors_is_rejected(tmp_path):
    with pytest.raises(ValueError, match="wildcard est interdit"):
        Settings(_env_file=None, app_data_dir=tmp_path, cors_origins="*")


def test_private_api_requires_authenticated_session(client):
    origin = client.app.state.settings.origins[0]
    with TestClient(client.app, base_url=origin, headers={"Origin": origin}) as anonymous:
        assert anonymous.get("/api/conversations").status_code == 401
        assert anonymous.get("/api/memories").status_code == 401
        assert anonymous.post("/api/conversations", json={}).status_code == 401
        assert anonymous.post("/api/admin/invitations").status_code == 401


def test_session_cookie_is_http_only_and_same_site(client):
    response = client.post("/api/auth/login", json={
        "username": "tester", "password": "correct horse battery",
    })
    cookie = response.headers["set-cookie"].lower()
    assert "httponly" in cookie
    assert "samesite=lax" in cookie
    assert "path=/" in cookie


def test_logout_revokes_session_and_login_is_rate_limited(client):
    assert client.get("/api/auth/session").status_code == 200
    assert client.post("/api/auth/logout").status_code == 204
    assert client.get("/api/auth/session").status_code == 401

    origin = client.app.state.settings.origins[0]
    with TestClient(client.app, base_url=origin, headers={"Origin": origin}) as anonymous:
        for _ in range(10):
            assert anonymous.post("/api/auth/login", json={
                "username": "tester", "password": "incorrect password here",
            }).status_code == 401
        assert anonymous.post("/api/auth/login", json={
            "username": "tester", "password": "incorrect password here",
        }).status_code == 429


def test_mutations_reject_untrusted_origins(client):
    response = client.post("/api/memories", json={"content": "refused"},
                           headers={"Origin": "https://untrusted.example"})
    assert response.status_code == 403
    with TestClient(client.app, base_url=client.app.state.settings.origins[0]) as no_origin:
        assert no_origin.post("/api/auth/login", json={
            "username": "tester", "password": "correct horse battery",
        }).status_code == 403


def test_invited_users_cannot_access_another_users_data(client):
    owned_conversation = conversation(client)
    owned_memory = client.post("/api/memories", json={"content": "Privé pour tester"}).json()
    owned_attachment = client.post("/api/attachments", files={"file": ("secret.txt", b"secret", "text/plain")}).json()
    invitation = client.post("/api/admin/invitations")
    assert invitation.status_code == 201

    origin = client.app.state.settings.origins[0]
    with TestClient(client.app, base_url=origin, headers={"Origin": origin}) as other:
        registration = other.post("/api/auth/register", json={
            "token": invitation.json()["token"], "username": "second-user", "password": "another secure password",
        })
        assert registration.status_code == 201
        assert other.post("/api/auth/register", json={
            "token": invitation.json()["token"], "username": "third-user", "password": "another secure password",
        }).status_code == 400
        assert other.post("/api/auth/login", json={
            "username": "second-user", "password": "another secure password",
        }).status_code == 200
        assert other.get("/api/conversations").json() == []
        assert other.get(f"/api/conversations/{owned_conversation}").status_code == 404
        assert other.patch(f"/api/conversations/{owned_conversation}", json={"title": "Volé"}).status_code == 404
        assert other.delete(f"/api/conversations/{owned_conversation}").status_code == 404
        assert other.get("/api/memories").json() == []
        assert other.delete(f"/api/memories/{owned_memory['id']}").status_code == 404
        assert other.get(owned_attachment["url"]).status_code == 404
        assert other.get(f"/api/attachments/{owned_attachment['id']}/extraction").status_code == 404
        assert other.delete(f"/api/attachments/{owned_attachment['id']}").status_code == 404

        other_conversation = conversation(other)
        response = other.post(f"/api/conversations/{other_conversation}/messages", json={
            "content": "Joindre le fichier d'un autre compte", "attachment_ids": [owned_attachment["id"]],
        })
        assert response.status_code == 422
        assert client.get(owned_attachment["url"]).status_code == 200
        assert other.post("/api/admin/invitations").status_code == 403
        user_id = registration.json()["id"]
        assert client.patch(f"/api/admin/users/{user_id}", json={"active": False}).status_code == 200
        assert other.get("/api/memories").status_code == 401
        assert client.patch(f"/api/admin/users/{user_id}", json={"active": True}).status_code == 200
        assert other.post("/api/auth/login", json={
            "username": "second-user", "password": "another secure password",
        }).status_code == 200


def test_demo_stream_history_and_crud(client):
    item = conversation(client)
    sent = client.post(f"/api/conversations/{item}/messages", json={"content": "Bonjour"})
    stream = events(sent)
    assert stream[0][0] == "meta"
    assert stream[-1][0] == "done"
    assert "Mode démonstration" in "".join(data["text"] for name, data in stream if name == "delta")
    detail = client.get(f"/api/conversations/{item}").json()
    assert [message["role"] for message in detail["messages"]] == ["user", "assistant"]
    assert detail["title"] == "Bonjour"
    assert client.patch(f"/api/conversations/{item}", json={"title": "Test"}).json()["title"] == "Test"
    assert client.delete(f"/api/conversations/{item}").status_code == 204
    assert client.get(f"/api/conversations/{item}").status_code == 404


def test_model_and_feature_validation(client):
    assert client.post("/api/conversations", json={"model": "unknown"}).status_code == 422
    item = conversation(client)
    route = f"/api/conversations/{item}/messages"
    assert client.post(route, json={"content": "test", "model": "unknown"}).status_code == 422
    assert client.post(route, json={"content": ""}).status_code == 422
    assert client.post(route, json={"content": "test", "web_search": True}).status_code == 503
    assert client.post(f"/api/conversations/{item}/images", json={"prompt": "a cat"}).status_code == 503


def test_upload_attachment_extraction_history_and_deletion(client, settings):
    upload = client.post("/api/attachments", files={"file": ("../notes.md", b"# Document\nUne information", "text/plain")})
    assert upload.status_code == 201
    attachment = upload.json()
    assert attachment["filename"] == "notes.md"
    assert attachment["extracted_chars"] > 0
    file_response = client.get(attachment["url"])
    assert file_response.content.startswith(b"# Document")
    assert file_response.headers["cache-control"] == "no-store"
    item = conversation(client)
    response = client.post(f"/api/conversations/{item}/messages", json={"content": "Lis", "attachment_ids": [attachment["id"]]})
    assert events(response)[-1][0] == "done"
    detail = client.get(f"/api/conversations/{item}").json()
    assert detail["messages"][0]["attachments"][0]["id"] == attachment["id"]
    assert client.post(f"/api/conversations/{item}/messages", json={"content": "Bis", "attachment_ids": [attachment["id"]]}).status_code == 422
    assert client.delete(f"/api/conversations/{item}").status_code == 204
    assert client.get(attachment["url"]).status_code == 404
    assert list((settings.app_data_dir / "uploads").iterdir()) == []


def test_scanned_pdf_requires_ocr_and_unsafe_upload_rejected(client):
    pdf = PdfWriter()
    pdf.add_blank_page(width=100, height=100)
    content = io.BytesIO()
    pdf.write(content)
    response = client.post("/api/attachments", files={"file": ("scan.pdf", content.getvalue(), "application/pdf")})
    assert response.status_code == 422
    assert "MISTRAL_API_KEY" in response.json()["detail"]
    assert client.post("/api/attachments", files={"file": ("code.html", b"<script>alert(1)</script>", "text/html")}).status_code == 415
    assert client.post("/api/attachments", files={"file": ("fake.png", b"bad image", "image/png")}).status_code == 422


def test_upload_limits(client, settings):
    settings.max_upload_mb = 1
    response = client.post("/api/attachments", files={"file": ("large.txt", b"x" * (1024 * 1024 + 1), "text/plain")})
    assert response.status_code == 413


def test_explicit_memory_is_persisted_and_deleted(client):
    item = client.post("/api/memories", json={"content": "Je préfère le français"}).json()
    assert client.get("/api/memories").json() == [item]
    assert client.delete(f"/api/memories/{item['id']}").status_code == 204
    assert client.get("/api/memories").json() == []
    assert client.post("/api/memories", json={"content": "  "}).status_code == 422


def test_skill_crud_multiple_conversation_links_and_live_context(tmp_path, monkeypatch):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=False, llm_api_key="secret")
    captured = []

    async def stream(_settings, messages, model):
        captured.append(messages)
        yield "Réponse"

    monkeypatch.setattr(providers, "stream_chat", stream)
    with authenticated_client(settings) as client:
        first = client.post("/api/skills", json={"name": "Rédaction", "prompt": "PROMPT_ONE"}).json()
        second = client.post("/api/skills", json={"name": "Expert", "prompt": "PROMPT_TWO"}).json()
        item = conversation(client)

        selected = client.patch(f"/api/conversations/{item}/skills", json={"skill_ids": [second["id"], first["id"]]})
        assert selected.status_code == 200
        assert [skill["id"] for skill in client.get(f"/api/conversations/{item}/skills").json()] == [second["id"], first["id"]]

        response = client.post(f"/api/conversations/{item}/messages", json={"content": "Premier tour"})
        assert events(response)[-1][0] == "done"
        assert "PROMPT_ONE" in json.dumps(captured[-1])
        assert "PROMPT_TWO" in json.dumps(captured[-1])

        updated = client.patch(f"/api/skills/{first['id']}", json={"prompt": "PROMPT_UPDATED"})
        assert updated.status_code == 200
        assert client.patch(f"/api/conversations/{item}/skills", json={"skill_ids": [first["id"]]}).status_code == 200
        response = client.post(f"/api/conversations/{item}/messages", json={"content": "Deuxième tour"})
        assert events(response)[-1][0] == "done"
        assert "PROMPT_UPDATED" in json.dumps(captured[-1])
        assert "PROMPT_TWO" not in json.dumps(captured[-1])

        assert client.delete(f"/api/skills/{first['id']}").status_code == 204
        assert client.get(f"/api/conversations/{item}/skills").json() == []
        assert client.get("/api/skills").json() == [second]


def test_per_message_skills_via_mention_and_skill_ids(tmp_path, monkeypatch):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=False, llm_api_key=SecretStr("real-key"))
    captured = []

    async def stream(settings, messages, model):
        captured.append(messages)
        yield "Réponse"

    monkeypatch.setattr(providers, "stream_chat", stream)
    with authenticated_client(settings) as client:
        prof = client.post("/api/skills", json={"name": "Professeur", "prompt": "PROMPT_PROF"}).json()
        feynman = client.post("/api/skills", json={"name": "Richard Feynman", "prompt": "PROMPT_FEYNMAN"}).json()
        item = conversation(client)

        # 1. Message with @prof mention activates Professeur skill for this message only
        response1 = client.post(f"/api/conversations/{item}/messages", json={"content": "@prof explique la gravité"})
        evts1 = events(response1)
        assert evts1[-1][0] == "done"
        assert any(e[0] == "status" and "Professeur" in e[1].get("message", "") for e in evts1)
        assert "PROMPT_PROF" in json.dumps(captured[-1])
        assert "PROMPT_FEYNMAN" not in json.dumps(captured[-1])
        # Conversation itself has no persistent skills attached
        assert client.get(f"/api/conversations/{item}/skills").json() == []

        # 2. Next message without mention does NOT include PROMPT_PROF
        response2 = client.post(f"/api/conversations/{item}/messages", json={"content": "Et ensuite ?"})
        assert events(response2)[-1][0] == "done"
        assert "PROMPT_PROF" not in json.dumps(captured[-1])
        assert "PROMPT_FEYNMAN" not in json.dumps(captured[-1])

        # 3. Message with @feynman activates Feynman skill
        response3 = client.post(f"/api/conversations/{item}/messages", json={"content": "@feynman donne une analogie"})
        evts3 = events(response3)
        assert evts3[-1][0] == "done"
        assert any(e[0] == "status" and "Richard Feynman" in e[1].get("message", "") for e in evts3)
        assert "PROMPT_FEYNMAN" in json.dumps(captured[-1])
        assert "PROMPT_PROF" not in json.dumps(captured[-1])

        # 4. Message with explicit skill_ids
        response4 = client.post(f"/api/conversations/{item}/messages", json={"content": "Question ciblée", "skill_ids": [prof["id"]]})
        assert events(response4)[-1][0] == "done"
        assert "PROMPT_PROF" in json.dumps(captured[-1])
        assert "PROMPT_FEYNMAN" not in json.dumps(captured[-1])


def test_skill_improvement_is_unsaved_and_requires_real_provider(client, settings, monkeypatch):
    assert client.post("/api/skills/improve", json={"prompt": "Rends-le clair"}).status_code == 503

    settings.demo_mode = False
    settings.llm_api_key = SecretStr("secret")

    called_models = []

    async def improve(_settings, model, prompt):
        called_models.append(model)
        assert prompt == "Rends-le clair"
        return "Proposition améliorée"

    monkeypatch.setattr(providers, "improve_skill_prompt", improve)
    response = client.post("/api/skills/improve", json={"prompt": "Rends-le clair"})
    assert response.status_code == 200
    assert response.json() == {"prompt": "Proposition améliorée"}
    assert called_models[-1] == "google/gemini-4-hydrogen"

    response_custom = client.post("/api/skills/improve", json={"prompt": "Rends-le clair", "model": "custom/expert"})
    assert response_custom.status_code == 200
    assert called_models[-1] == "custom/expert"
    assert client.get("/api/skills").json() == []


def test_skills_are_private_and_foreign_skills_cannot_be_attached(client):
    item = conversation(client)
    skill = client.post("/api/skills", json={"name": "Privée", "prompt": "Mon prompt"}).json()
    invitation = client.post("/api/admin/invitations").json()
    origin = client.app.state.settings.origins[0]
    with TestClient(client.app, base_url=origin, headers={"Origin": origin}) as other:
        assert other.post("/api/auth/register", json={
            "token": invitation["token"], "username": "skill-user", "password": "another secure password",
        }).status_code == 201
        assert other.post("/api/auth/login", json={
            "username": "skill-user", "password": "another secure password",
        }).status_code == 200
        foreign_conversation = conversation(other)
        assert other.get("/api/skills").json() == []
        assert other.patch(f"/api/skills/{skill['id']}", json={"name": "Volée"}).status_code == 404
        assert other.delete(f"/api/skills/{skill['id']}").status_code == 404
        assert other.patch(f"/api/conversations/{foreign_conversation}/skills", json={
            "skill_ids": [skill["id"]],
        }).status_code == 404
    assert client.get(f"/api/conversations/{item}/skills").json() == []


def test_no_key_never_silently_uses_demo(tmp_path):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=False)
    with authenticated_client(settings) as client:
        assert client.get("/api/config").json()["features"]["chat"] is False
        item = conversation(client)
        response = client.post(f"/api/conversations/{item}/messages", json={"content": "hello"})
        assert response.status_code == 503
        assert client.get(f"/api/conversations/{item}").json()["messages"] == []


def test_mock_real_chat_injects_memory_docs_and_sources(tmp_path, monkeypatch):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=False, llm_api_key="secret",
                        searxng_url="http://clair-searxng:8080", auto_web_search=False)
    captured = {}

    async def rewrite(_settings, query, summary, recent_turns):
        assert query == "Compare les infos"
        assert summary == ""
        assert recent_turns[-2] == {"role": "user", "content": "On parle d'Elden Ring, version 3.0.3."}
        return "Elden Ring version 3.0.3 changements"

    async def search(_settings, query):
        assert query == "Elden Ring version 3.0.3 changements"
        return [{"title": "Référence", "url": "https://example.org", "snippet": "Texte web"}]

    async def stream(_settings, messages, model):
        captured["messages"] = messages
        yield "Réponse "
        yield "réelle simulée"

    monkeypatch.setattr(providers, "rewrite_search_query", rewrite)
    monkeypatch.setattr(providers, "search_web", search)
    monkeypatch.setattr(providers, "stream_chat", stream)
    with authenticated_client(settings) as client:
        client.post("/api/memories", json={"content": "Répondre en français"})
        attachment = client.post("/api/attachments", files={"file": ("facts.txt", b"Information document", "text/plain")}).json()
        item = conversation(client)
        earlier = client.post(f"/api/conversations/{item}/messages", json={"content": "On parle d'Elden Ring, version 3.0.3."})
        assert events(earlier)[-1][0] == "done"
        response = client.post(f"/api/conversations/{item}/messages", json={"content": "Compare les infos", "web_search": True, "attachment_ids": [attachment["id"]]})
        assert events(response)[-1][0] == "done"
        payload = json.dumps(captured["messages"], ensure_ascii=False)
        assert "Répondre en français" in payload
        assert "Information document" in payload
        assert "https://example.org" in payload
        assert client.get(f"/api/conversations/{item}").json()["messages"][-1]["sources"][0]["title"] == "Référence"


def test_duckduckgo_only_chat_keeps_sources_and_notice(client, settings, monkeypatch):
    settings.demo_mode = False
    settings.llm_api_key = SecretStr("secret")
    settings.duckduckgo_enabled = True
    notice = "Brave Search n'est pas configuré. Relais DuckDuckGo : réponses instantanées uniquement."
    source = {"title": "Résumé : Python", "url": "https://example.org/python", "snippet": "Python est un langage.",
              "provider": "duckduckgo_instant_answers", "search_notice": notice}
    captured = {}

    async def search(_settings, query):
        assert query == "Python"
        return [source]

    async def stream(_settings, messages, model):
        captured["messages"] = messages
        yield "Une réponse avec sa source [1]."

    monkeypatch.setattr(providers, "search_web", search)
    monkeypatch.setattr(providers, "stream_chat", stream)
    item = conversation(client)
    response = client.post(f"/api/conversations/{item}/messages", json={"content": "Python", "web_search": True})
    assert response.status_code == 200
    received = events(response)
    assert ("status", {"message": notice}) in received
    assert received[-1][0] == "done"
    assert received[-1][1]["message"]["sources"] == [source]
    assert source["url"] in json.dumps(captured["messages"])
    assert source["snippet"] in json.dumps(captured["messages"])
    assert "couverture limitée" in json.dumps(captured["messages"], ensure_ascii=False)
    saved = client.get(f"/api/conversations/{item}").json()["messages"][-1]
    assert saved["sources"] == [source]


@pytest.mark.parametrize("brave,duckduckgo", [("brave", False), ("", True)])
def test_empty_web_search_is_explicit_and_does_not_call_llm(client, settings, monkeypatch, brave, duckduckgo):
    settings.demo_mode = False
    settings.llm_api_key = SecretStr("secret")
    settings.brave_api_key = SecretStr(brave)
    settings.duckduckgo_enabled = duckduckgo
    llm_calls = []

    async def search(_settings, query):
        return []

    async def stream(*args):
        llm_calls.append(args)
        yield "Une réponse qui ne doit pas être produite"

    monkeypatch.setattr(providers, "search_web", search)
    monkeypatch.setattr(providers, "stream_chat", stream)
    item = conversation(client)
    response = client.post(f"/api/conversations/{item}/messages", json={"content": "Question précise", "web_search": True})
    received = events(response)
    assert received[-1][0] == "error"
    assert "Aucune source web exploitable" in received[-1][1]["message"]
    assert not any(name in ("done", "delta") for name, _ in received)
    assert llm_calls == []
    assert [message["role"] for message in client.get(f"/api/conversations/{item}").json()["messages"]] == ["user"]
    assert client.patch(f"/api/conversations/{item}", json={"title": "Déverrouillé"}).status_code == 200


def test_search_rewrite_failure_uses_original_question(client, monkeypatch):
    client.app.state.settings.demo_mode = False
    client.app.state.settings.llm_api_key = SecretStr("secret")
    client.app.state.settings.searxng_url = "http://clair-searxng:8080"
    captured = {}

    async def rewrite(*args):
        raise providers.ProviderError("Reformulation indisponible")

    async def search(_settings, query):
        captured["query"] = query
        return [{"title": "Prix", "url": "https://example.org/prix", "snippet": "Tarif officiel"}]

    async def stream(_settings, messages, model):
        yield "Réponse"

    monkeypatch.setattr(providers, "rewrite_search_query", rewrite)
    monkeypatch.setattr(providers, "search_web", search)
    monkeypatch.setattr(providers, "stream_chat", stream)
    item = conversation(client)
    response = client.post(f"/api/conversations/{item}/messages", json={
        "content": "Et son prix ?", "web_search": True,
    })
    assert events(response)[-1][0] == "done"
    assert captured["query"] == "Et son prix ?"


def test_auto_web_search_decision_agent_triggers_search_or_direct_answer(client, monkeypatch):
    client.app.state.settings.demo_mode = False
    client.app.state.settings.llm_api_key = SecretStr("secret")
    client.app.state.settings.searxng_url = "http://clair-searxng:8080"
    search_calls = []

    async def mock_decide(_settings, query, summary, recent_turns):
        if "GPU" in query:
            return True, "Recommandation d'offre actuelle"
        return False, "Connaissance stable"

    async def mock_search(_settings, query):
        search_calls.append(query)
        return [{"title": "Meilleurs GPU 2026", "url": "https://example.org/gpu", "snippet": "RTX 5070 vs RX 8800"}]

    async def mock_stream(_settings, messages, model):
        yield "Voici les informations demandées."

    monkeypatch.setattr(providers, "decide_web_search", mock_decide)
    monkeypatch.setattr(providers, "search_web", mock_search)
    monkeypatch.setattr(providers, "stream_chat", mock_stream)

    item = conversation(client)

    # 1. Message requiring search via default auto mode (no flags needed!)
    res1 = client.post(f"/api/conversations/{item}/messages", json={
        "content": "Quel GPU acheter en 2026 ?",
    })
    ev1 = events(res1)
    assert ev1[-1][0] == "done"
    assert ("status", {"message": "Agent Web : recherche requise (Recommandation d'offre actuelle) · Collecte des données…"}) in ev1
    assert len(search_calls) == 1
    assert ev1[-1][1]["message"]["sources"][0]["title"] == "Meilleurs GPU 2026"

    # 2. Message on stable knowledge via default auto mode
    res2 = client.post(f"/api/conversations/{item}/messages", json={
        "content": "Explique-moi ce qu'est une dérivée en mathématiques",
    })
    ev2 = events(res2)
    assert ev2[-1][0] == "done"
    # Search should NOT be called again
    assert len(search_calls) == 1
    assert ev2[-1][1]["message"]["sources"] == []

    # 3. Message requiring search, but user explicitly turned OFF web search
    res3 = client.post(f"/api/conversations/{item}/messages", json={
        "content": "Quel GPU acheter en 2026 ?",
        "web_search_mode": "off",
    })
    ev3 = events(res3)
    assert ev3[-1][0] == "done"
    assert len(search_calls) == 1


def test_stream_failure_is_explicit_unlocks_and_preserves_user(client, settings, monkeypatch):
    settings.demo_mode = False
    settings.llm_api_key = SecretStr("secret")

    async def failing(*args):
        yield "Début"
        raise providers.ProviderError("Quota épuisé")

    monkeypatch.setattr(providers, "stream_chat", failing)
    item = conversation(client)
    response = client.post(f"/api/conversations/{item}/messages", json={"content": "hello"})
    assert events(response)[-1] == ("error", {"message": "Quota épuisé"})
    assert [value["role"] for value in client.get(f"/api/conversations/{item}").json()["messages"]] == ["user"]
    assert client.patch(f"/api/conversations/{item}", json={"title": "unlocked"}).status_code == 200


def test_summary_retains_complete_history_and_excludes_global_memory(client, settings):
    settings.context_window_tokens = 2000
    settings.summary_trigger_ratio = 0.8
    client.post("/api/memories", json={"content": "GLOBAL_PRIVATE_MEMORY"})
    item = conversation(client)
    for index in range(5):
        response = client.post(
            f"/api/conversations/{item}/messages",
            json={"content": f"Échange volumineux numéro {index} avec informations de contexte détaillées. " * 30},
        )
        assert events(response)[-1][0] == "done"
    detail = client.get(f"/api/conversations/{item}").json()
    assert len(detail["messages"]) == 10
    assert detail["summary"]
    assert "GLOBAL_PRIVATE_MEMORY" not in detail["summary"]


def test_image_model_and_ocr_fallback(tmp_path, monkeypatch):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=False, llm_api_key="secret",
                        mistral_api_key="ocr", llm_models='[{"id":"text","name":"Text","vision":false}]', default_model="text")
    content = io.BytesIO()
    Image.new("RGB", (8, 8), "red").save(content, format="PNG")
    captured = {}

    async def ocr(_settings, data, mime, page_count):
        assert mime == "image/png"
        captured["calls"] = captured.get("calls", 0) + 1
        return DocumentExtraction(model="mistral-ocr-4-1", pages=[ExtractedPage(index=0, markdown="TEXTE OCR")])

    async def stream(_settings, messages, model):
        captured["messages"] = messages
        yield "Texte lu"

    monkeypatch.setattr(providers, "extract_ocr", ocr)
    monkeypatch.setattr(providers, "stream_chat", stream)
    with authenticated_client(settings) as client:
        upload = client.post("/api/attachments", files={"file": ("image.png", content.getvalue(), "image/png")}).json()
        item = conversation(client)
        response = client.post(f"/api/conversations/{item}/messages", json={"content": "lis", "attachment_ids": [upload["id"]]})
        assert events(response)[-1][0] == "done"
        assert "TEXTE OCR" in json.dumps(captured)
        assert captured["calls"] == 1
        extraction = client.get(f"/api/attachments/{upload['id']}/extraction")
        assert extraction.headers["cache-control"] == "no-store"
        assert extraction.json()["extraction"]["pages"][0]["markdown"] == "TEXTE OCR"


def test_mixed_pdf_keeps_every_page_and_describes_textless_pages(tmp_path, monkeypatch):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, mistral_api_key="fake", llm_api_key="fake",
                        vision_model="dedicated/vision")
    writer = PdfWriter()
    for index in range(3):
        writer.add_blank_page(width=300 + index, height=400)
    content = io.BytesIO()
    writer.write(content)
    seen = []

    async def ocr(_settings, data, mime, page_count):
        assert page_count == 3 and mime == "application/pdf"
        return DocumentExtraction(model="mistral-ocr-4-1", pages=[
            ExtractedPage(index=0, markdown="Texte de la premiere page"),
            ExtractedPage(index=1, markdown="![img-0.jpeg](img-0.jpeg)"),
            ExtractedPage(index=2, markdown=""),
        ])

    async def describe(_settings, data, mime):
        assert _settings.vision_model == "dedicated/vision" and mime == "image/png"
        with Image.open(io.BytesIO(data)) as image:
            assert max(image.size) <= 2048
            seen.append(image.size)
        return "Une page blanche."

    monkeypatch.setattr(providers, "extract_ocr", ocr)
    monkeypatch.setattr(providers, "describe_image", describe)
    with authenticated_client(settings) as client:
        response = client.post("/api/attachments", files={"file": ("mixed.pdf", content.getvalue(), "application/pdf")})
        assert response.status_code == 201
        attachment = response.json()
        assert attachment["page_count"] == 3
        result = client.get(f"/api/attachments/{attachment['id']}/extraction").json()["extraction"]
        assert len(seen) == 2
        assert [page["method"] for page in result["pages"]] == ["ocr", "vision", "vision"]
        assert result["pages"][2]["vision_description"] == "Une page blanche."
        assert client.get(attachment["url"]).content == content.getvalue()


@pytest.mark.parametrize("vision_model, expected_status", [("dedicated/vision", 201), ("", 502)])
def test_textless_image_requires_dedicated_vision_and_failed_upload_is_clean(tmp_path, monkeypatch, vision_model, expected_status):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, mistral_api_key="fake", llm_api_key="fake",
                        vision_model=vision_model)
    content = io.BytesIO()
    Image.new("RGB", (20, 30), "red").save(content, format="PNG")

    async def ocr(_settings, data, mime, page_count):
        return DocumentExtraction(model="mistral-ocr-4-1", pages=[ExtractedPage(index=0, markdown="")])

    async def describe(_settings, data, mime):
        assert mime == "image/jpeg"
        return "Un rectangle rouge."

    monkeypatch.setattr(providers, "extract_ocr", ocr)
    if vision_model:
        monkeypatch.setattr(providers, "describe_image", describe)
    with authenticated_client(settings) as client:
        response = client.post("/api/attachments", files={"file": ("photo.png", content.getvalue(), "image/png")})
        assert response.status_code == expected_status
        if expected_status == 201:
            result = client.get(f"/api/attachments/{response.json()['id']}/extraction").json()["extraction"]
            assert result["pages"][0]["vision_description"] == "Un rectangle rouge."
        else:
            assert "VISION_MODEL" in response.json()["detail"]
            assert list((tmp_path / "uploads").iterdir()) == []


def test_explicit_vision_and_ocr_modes(tmp_path, monkeypatch):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, mistral_api_key="fake", llm_api_key="fake",
                        vision_model="dedicated/vision")
    content = io.BytesIO()
    Image.new("RGB", (20, 30), "blue").save(content, format="PNG")

    ocr_calls = 0
    vision_calls = 0

    async def ocr(_settings, data, mime, page_count):
        nonlocal ocr_calls
        ocr_calls += 1
        return DocumentExtraction(model="mistral-ocr-4-1", pages=[ExtractedPage(index=0, markdown="Texte lu par OCR")])

    async def describe(_settings, data, mime):
        nonlocal vision_calls
        vision_calls += 1
        return "Image bleue détaillée."

    monkeypatch.setattr(providers, "extract_ocr", ocr)
    monkeypatch.setattr(providers, "describe_image", describe)

    with authenticated_client(settings) as client:
        # Test mode vision direct : appelle describe_image directement sans passer par OCR
        resp_vision = client.post(
            "/api/attachments",
            data={"mode": "vision"},
            files={"file": ("photo.png", content.getvalue(), "image/png")},
        )
        assert resp_vision.status_code == 201
        att_vision = resp_vision.json()
        assert att_vision["analysis_mode"] == "vision"
        assert att_vision["extracted_chars"] > 0
        assert vision_calls == 1
        assert ocr_calls == 0

        # Test mode ocr direct
        resp_ocr = client.post(
            "/api/attachments",
            data={"mode": "ocr"},
            files={"file": ("scan.png", content.getvalue(), "image/png")},
        )
        assert resp_ocr.status_code == 201
        att_ocr = resp_ocr.json()
        assert att_ocr["analysis_mode"] == "ocr"
        assert ocr_calls == 1

        # Test mode vision rejeté sur fichier non image
        resp_bad = client.post(
            "/api/attachments",
            data={"mode": "vision"},
            files={"file": ("doc.txt", b"Du texte", "text/plain")},
        )
        assert resp_bad.status_code == 422


def test_oversize_image_is_rejected_before_ocr(client, settings, monkeypatch):
    settings.demo_mode = False
    settings.mistral_api_key = SecretStr("fake")
    content = io.BytesIO()
    Image.new("RGB", (4, 4), "red").save(content, format="PNG")

    async def unexpected(*args, **kwargs):
        pytest.fail("OCR must not run for a rejected upload")

    monkeypatch.setattr(providers, "extract_ocr", unexpected)
    response = client.post("/api/attachments", files={"file": ("large.png", content.getvalue() + b"x" * (8 * 1024 * 1024), "image/png")})
    assert response.status_code == 413


def test_mock_image_generation_saved_in_history(tmp_path, monkeypatch):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, ideogram_api_key="image", demo_mode=False)

    async def generate(_settings, prompt, ratio, negative_prompt=None, **kwargs):
        assert prompt == "Un chat" and ratio == "1:1"
        return b"image-data", "image/png"

    monkeypatch.setattr(providers, "generate_image", generate)
    with authenticated_client(settings) as client:
        item = conversation(client)
        response = client.post(f"/api/conversations/{item}/images", json={"prompt": "Un chat"})
        assert response.status_code == 201
        image = response.json()
        assert image["attachments"][0]["mime_type"] == "image/png"
        assert client.get(image["attachments"][0]["url"]).content == b"image-data"
        assert len(client.get(f"/api/conversations/{item}").json()["messages"]) == 2


def test_dedicated_image_studio_gallery_improve_download_and_delete(tmp_path, monkeypatch):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        ideogram_api_key="image",
        llm_api_key="llm",
        google_cloud_mode="vertex_api_key",
        vertex_api_key="vkey-test",
        demo_mode=False,
    )

    async def improve(_settings, model, prompt, style_keywords=None, negative_prompt=None):
        assert prompt == "Un renard"
        if style_keywords:
            return f"Un renard roux style {style_keywords}"
        if negative_prompt:
            return f"Un renard roux sans {negative_prompt}"
        return "Un renard roux dans une forêt enneigée au lever du soleil, lumière dorée"

    async def generate(_settings, prompt, ratio, negative_prompt=None, **kwargs):
        assert prompt == "Un renard roux dans une forêt enneigée au lever du soleil, lumière dorée"
        assert ratio == "16:9"
        if negative_prompt:
            assert negative_prompt == "flou"
        return b"\x89PNG\r\n\x1a\nstudio-image", "image/png"

    monkeypatch.setattr(providers, "improve_image_prompt", improve)
    monkeypatch.setattr(providers, "generate_image", generate)
    with authenticated_client(settings) as client:
        improved = client.post("/api/images/improve", json={"prompt": "  Un renard  "})
        assert improved.status_code == 200
        assert improved.json() == {"prompt": "Un renard roux dans une forêt enneigée au lever du soleil, lumière dorée"}

        with_style = client.post("/api/images/improve", json={"prompt": "Un renard", "style_keywords": "vaporeux, terrifiant"})
        assert with_style.status_code == 200
        assert with_style.json() == {"prompt": "Un renard roux style vaporeux, terrifiant"}

        created = client.post("/api/images", json={"prompt": improved.json()["prompt"], "aspect_ratio": "16:9", "negative_prompt": "flou"})
        assert created.status_code == 201
        item = created.json()
        assert item["aspect_ratio"] == "16:9"
        assert item["mime_type"] == "image/png"
        assert client.get("/api/images").json() == [item]

        inline_file = client.get(item["url"])
        assert inline_file.status_code == 200
        assert inline_file.content == b"\x89PNG\r\n\x1a\nstudio-image"
        assert "inline" in inline_file.headers.get("content-disposition", "")

        download_file = client.get(item["download_url"])
        assert download_file.status_code == 200
        assert "attachment" in download_file.headers.get("content-disposition", "")

        assert client.delete(f"/api/images/{item['id']}").status_code == 204
        assert client.get("/api/images").json() == []
        assert client.get(item["url"]).status_code == 404
        assert list((tmp_path / "uploads").iterdir()) == []


def test_multi_model_image_generation_with_openrouter(tmp_path, monkeypatch):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, llm_api_key="llm", demo_mode=False)

    async def generate(_settings, prompt, ratio, negative_prompt=None, model="ideogram"):
        assert prompt == "Un robot astronaute"
        assert ratio == "1:1"
        assert model == "openai/gpt-image-2.5-sunburst"
        return b"\x89PNG\r\n\x1a\nrobot-image", "image/png"

    monkeypatch.setattr(providers, "generate_image", generate)
    with authenticated_client(settings) as client:
        config = client.get("/api/config").json()
        assert config["features"]["image_generation"] is True
        assert any(m["id"] == "openai/gpt-image-2.5-sunburst" for m in config["image_models"])
        assert not any(m["id"].startswith("google/") for m in config["image_models"])

        # Dedicated dynamic image models endpoint
        models_resp = client.get("/api/images/models")
        assert models_resp.status_code == 200
        models_list = models_resp.json()
        assert any(m["id"] == "openai/gpt-image-2.5-sunburst" for m in models_list)
        sunburst_model = next(m for m in models_list if m["id"] == "openai/gpt-image-2.5-sunburst")
        assert "pricing_text" in sunburst_model
        assert "description" in sunburst_model

        # Attempting ideogram without ideogram key raises 503
        bad = client.post("/api/images", json={"prompt": "Un chat", "model": "ideogram"})
        assert bad.status_code == 503

        # Attempting Gemini image without Google Cloud raises 503 (never routes to OpenRouter)
        bad_gemini = client.post("/api/images", json={"prompt": "Un chat", "model": "google/gemini-3-pro-image"})
        assert bad_gemini.status_code == 503

        # Generating with OpenRouter non-Google model works
        created = client.post("/api/images", json={"prompt": "Un robot astronaute", "model": "openai/gpt-image-2.5-sunburst"})
        assert created.status_code == 201
        item = created.json()
        assert item["mime_type"] == "image/png"
        assert item["filename"].startswith("gpt-image-2-5-sunburst-")


def test_image_studio_edit_uploaded_and_gallery_image(tmp_path, monkeypatch):
    import base64 as _b64

    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        ideogram_api_key="image",
        llm_api_key="llm",
        google_cloud_mode="vertex_api_key",
        vertex_api_key="vkey-test",
        demo_mode=False,
    )
    src_png = b"\x89PNG\r\n\x1a\nimported-src"
    mask_png = b"\x89PNG\r\n\x1a\nmask-png"
    edited_png = b"\x89PNG\r\n\x1a\nedited-out"
    calls = []

    async def generate(
        _settings,
        prompt,
        ratio,
        negative_prompt=None,
        model="ideogram",
        reference_image=None,
        mask_image=None,
        image_weight=None,
    ):
        calls.append({
            "prompt": prompt,
            "ratio": ratio,
            "model": model,
            "reference_image": reference_image,
            "mask_image": mask_image,
            "image_weight": image_weight,
        })
        return edited_png, "image/png"

    async def improve(_settings, model, prompt, style_keywords=None, negative_prompt=None, reference_image=None, is_edit=False):
        assert is_edit is True
        assert reference_image == (edited_png, "image/png")
        return f"Instruction retouche : {prompt}"

    monkeypatch.setattr(providers, "generate_image", generate)
    monkeypatch.setattr(providers, "improve_image_prompt", improve)
    with authenticated_client(settings) as client:
        # 1. Invalid uploaded image is rejected cleanly
        bad_upload = client.post("/api/images", json={
            "prompt": "Ajoute des lunettes",
            "model": "google/gemini-3.1-flash-image",
            "reference_image_data": "data:image/png;base64," + _b64.b64encode(b"not-an-image").decode("ascii"),
        })
        assert bad_upload.status_code == 422

        # 2. Editing with a non-Ideogram model (e.g. Gemini) is rejected with HTTP 400
        data_url = "data:image/png;base64," + _b64.b64encode(src_png).decode("ascii")
        non_ideogram = client.post("/api/images", json={
            "prompt": "Remplace le fond par une forêt",
            "aspect_ratio": "16:9",
            "model": "google/gemini-3.1-flash-image",
            "reference_image_data": data_url,
        })
        assert non_ideogram.status_code == 400
        assert calls == []

        # 2b. Valid uploaded image with Ideogram 4.5
        first = client.post("/api/images", json={
            "prompt": "Remplace le fond par une forêt",
            "aspect_ratio": "16:9",
            "model": "ideogram-4-5",
            "reference_image_data": data_url,
        })
        assert first.status_code == 201
        first_item = first.json()
        assert calls[-1]["reference_image"] == (src_png, "image/png")
        assert calls[-1]["model"] == "ideogram-4-5"

        # 3. Improve prompt in edit mode referencing saved gallery image
        improved = client.post("/api/images/improve", json={
            "prompt": "rends le ciel violet",
            "source_image_id": first_item["id"],
            "is_edit": True,
        })
        assert improved.status_code == 200
        assert improved.json() == {"prompt": "Instruction retouche : rends le ciel violet"}

        # 4. Iterative edit using gallery source_image_id with Ideogram + image_weight
        second = client.post("/api/images", json={
            "prompt": improved.json()["prompt"],
            "aspect_ratio": "16:9",
            "model": "ideogram",
            "source_image_id": first_item["id"],
            "image_weight": 80,
        })
        assert second.status_code == 201
        assert calls[-1]["reference_image"] == (edited_png, "image/png")
        assert calls[-1]["image_weight"] == 80
        assert calls[-1]["model"] == "ideogram"

        # 5. Unknown source_image_id returns 404
        missing = client.post("/api/images", json={
            "prompt": "Test",
            "model": "ideogram",
            "source_image_id": "nonexistent-id",
        })
        assert missing.status_code == 404

        # 6. Inpaint with reference_image_data + mask_image_data forwards mask_image
        mask_url = "data:image/png;base64," + _b64.b64encode(mask_png).decode("ascii")
        inpaint_res = client.post("/api/images", json={
            "prompt": "Remplace la zone par un chapeau rouge",
            "aspect_ratio": "1:1",
            "model": "ideogram",
            "reference_image_data": data_url,
            "mask_image_data": mask_url,
        })
        assert inpaint_res.status_code == 201
        assert calls[-1]["reference_image"] == (src_png, "image/png")
        assert calls[-1]["mask_image"] == (mask_png, "image/png")
        assert calls[-1]["image_weight"] is None

        # 7. Mask without reference image returns 400
        no_ref_inpaint = client.post("/api/images", json={
            "prompt": "Remplace la zone",
            "model": "ideogram",
            "mask_image_data": mask_url,
        })
        assert no_ref_inpaint.status_code == 400

        # 8. Newer Ideogram model IDs (ideogram-4-5) route cleanly through Ideogram API key check
        inpaint_45 = client.post("/api/images", json={
            "prompt": "Lunettes dorées",
            "aspect_ratio": "1:1",
            "model": "ideogram-4-5",
            "reference_image_data": data_url,
            "mask_image_data": mask_url,
        })
        assert inpaint_45.status_code == 201
        assert inpaint_45.json()["filename"].startswith("ideogram-4-5-")
        assert calls[-1]["model"] == "ideogram-4-5"


def test_image_studio_specialized_ideogram_v2_actions(tmp_path, monkeypatch):
    import base64 as _b64

    settings = Settings(_env_file=None, app_data_dir=tmp_path, ideogram_api_key="image", demo_mode=False)
    src_png = b"\x89PNG\r\n\x1a\nsrc-v2"
    mask_png = b"\x89PNG\r\n\x1a\nmask-v2"
    out_png = b"\x89PNG\r\n\x1a\nout-v2"
    calls = []

    async def generate(
        _settings,
        prompt,
        ratio,
        negative_prompt=None,
        model="ideogram",
        reference_image=None,
        mask_image=None,
        image_weight=None,
        edit_action=None,
        transparent_background=False,
        out_metadata=None,
    ):
        calls.append({
            "prompt": prompt,
            "model": model,
            "reference_image": reference_image,
            "mask_image": mask_image,
            "edit_action": edit_action,
            "transparent_background": transparent_background,
        })
        if out_metadata is not None and edit_action == "layerize":
            out_metadata["text_blocks"] = [
                {"text": "PROMO -50%", "x": 12, "y": 24, "width": 180, "height": 40, "font_name": "Montserrat", "color": "#ff0000"}
            ]
        return out_png, "image/png"

    monkeypatch.setattr(providers, "generate_image", generate)
    with authenticated_client(settings) as client:
        data_url = "data:image/png;base64," + _b64.b64encode(src_png).decode("ascii")
        mask_url = "data:image/png;base64," + _b64.b64encode(mask_png).decode("ascii")

        # 1. Remove background with empty prompt succeeds and stores fallback prompt
        rm_bg = client.post("/api/images", json={
            "prompt": "",
            "model": "ideogram-4-5",
            "reference_image_data": data_url,
            "edit_action": "remove_background",
        })
        assert rm_bg.status_code == 201
        assert rm_bg.json()["edit_action"] == "remove_background"
        assert "arrière-plan" in rm_bg.json()["prompt"].lower()
        assert calls[-1]["edit_action"] == "remove_background"

        # 2. Remove object requires mask -> 400 without mask, 201 with mask + empty prompt
        no_mask = client.post("/api/images", json={
            "prompt": "",
            "model": "ideogram",
            "reference_image_data": data_url,
            "edit_action": "remove_object",
        })
        assert no_mask.status_code == 400

        rm_obj = client.post("/api/images", json={
            "prompt": "",
            "model": "ideogram",
            "reference_image_data": data_url,
            "mask_image_data": mask_url,
            "edit_action": "remove_object",
        })
        assert rm_obj.status_code == 201
        assert calls[-1]["edit_action"] == "remove_object"
        assert calls[-1]["mask_image"] == (mask_png, "image/png")

        # 3. Replace background requires prompt -> 422 when empty
        no_prompt_bg = client.post("/api/images", json={
            "prompt": "   ",
            "model": "ideogram",
            "reference_image_data": data_url,
            "edit_action": "replace_background",
        })
        assert no_prompt_bg.status_code == 422

        # 4. Layerize returns extracted text_blocks in API response
        layerized = client.post("/api/images", json={
            "prompt": "",
            "model": "ideogram-3",
            "reference_image_data": data_url,
            "edit_action": "layerize",
        })
        assert layerized.status_code == 201
        assert layerized.json()["edit_action"] == "layerize"
        assert layerized.json()["text_blocks"][0]["text"] == "PROMO -50%"

        # 5. Transparent PNG flag forwards cleanly
        trans = client.post("/api/images", json={
            "prompt": "Un badge doré",
            "model": "ideogram",
            "transparent_background": True,
        })
        assert trans.status_code == 201
        assert calls[-1]["transparent_background"] is True



def test_summary_includes_old_document_text_and_preserves_unsummarized_turns(tmp_path, monkeypatch):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, llm_api_key="key", summary_every_messages=8,
                        summary_model="summary-model")
    captured = {}

    async def summarize(_settings, model, previous, transcript):
        captured["summary_model"] = model
        captured["transcript"] = transcript
        return "Résumé fiable"

    async def stream(_settings, messages, model):
        captured["chat_model"] = model
        captured["context"] = json.dumps(messages, ensure_ascii=False)
        yield "Réponse"

    monkeypatch.setattr(providers, "summarize", summarize)
    monkeypatch.setattr(providers, "stream_chat", stream)
    app = create_app(settings)
    with authenticated_client(settings, app) as client:
        item = conversation(client)
        document = client.post("/api/attachments", files={"file": ("facts.txt", b"OLD_DOCUMENT_FACT", "text/plain")}).json()
        client.post(f"/api/conversations/{item}/messages", json={"content": "Premier échange", "attachment_ids": [document["id"]]})
        with app.state.sessions() as db:
            # Long previous turns force a bounded partial summary batch.
            for index in range(14):
                db.add(Message(conversation_id=item, role="user" if index % 2 == 0 else "assistant",
                               content=f"MARKER_{index} " + "x" * 6000))
            db.commit()
        response = client.post(f"/api/conversations/{item}/messages", json={"content": "Nouvelle question"})
        assert events(response)[-1][0] == "done"
        assert captured["summary_model"] == "summary-model"
        assert captured["summary_model"] != captured["chat_model"]
        assert "OLD_DOCUMENT_FACT" in captured["transcript"]
        with app.state.sessions() as db:
            stored = db.get(Conversation, item)
            assert stored.summary_through < len(stored.messages) - 7
            first_unsummarized = stored.messages[stored.summary_through].content.split(" ")[0]
        assert first_unsummarized not in captured["transcript"]
        assert first_unsummarized in captured["context"]


def test_real_pdf_and_docx_extraction(client):
    writer = PdfWriter()
    page = writer.add_blank_page(width=300, height=300)
    font = DictionaryObject({NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"),
                             NameObject("/BaseFont"): NameObject("/Helvetica")})
    page[NameObject("/Resources")] = DictionaryObject({NameObject("/Font"): DictionaryObject({NameObject("/F1"): writer._add_object(font)})})
    stream = DecodedStreamObject()
    stream.set_data(b"BT /F1 12 Tf 50 200 Td (PDF_DOCUMENT_FACT) Tj ET")
    page[NameObject("/Contents")] = writer._add_object(stream)
    pdf = io.BytesIO()
    writer.write(pdf)
    pdf_response = client.post("/api/attachments", files={"file": ("facts.pdf", pdf.getvalue(), "application/pdf")})
    assert pdf_response.status_code == 201
    assert pdf_response.json()["extracted_chars"] >= len("PDF_DOCUMENT_FACT")

    document = Document()
    document.add_paragraph("DOCX_DOCUMENT_FACT")
    table = document.add_table(rows=1, cols=1)
    table.cell(0, 0).text = "TABLE_DOCUMENT_FACT"
    docx = io.BytesIO()
    document.save(docx)
    docx_response = client.post("/api/attachments", files={"file": ("facts.docx", docx.getvalue(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")})
    assert docx_response.status_code == 201
    assert docx_response.json()["extracted_chars"] >= len("DOCX_DOCUMENT_FACT\nTABLE_DOCUMENT_FACT")

    item = conversation(client)
    client.post(f"/api/conversations/{item}/messages", json={"content": "Résume", "attachment_ids": [pdf_response.json()["id"], docx_response.json()["id"]]})
    with client.app.state.sessions() as db:
        stored = db.get(Conversation, item)
        texts = [attachment.extracted_text for attachment in stored.messages[0].attachments]
    assert any("PDF_DOCUMENT_FACT" in value for value in texts)
    assert any("DOCX_DOCUMENT_FACT" in value and "TABLE_DOCUMENT_FACT" in value for value in texts)


def test_orphan_upload_delete_and_linked_file_protected(client):
    item = client.post("/api/attachments", files={"file": ("unused.txt", b"Unused", "text/plain")}).json()
    assert client.delete(f"/api/attachments/{item['id']}").status_code == 204
    assert client.get(item["url"]).status_code == 404
    attached = client.post("/api/attachments", files={"file": ("used.txt", b"Used", "text/plain")}).json()
    conv = conversation(client)
    client.post(f"/api/conversations/{conv}/messages", json={"content": "Lis", "attachment_ids": [attached["id"]]})
    assert client.delete(f"/api/attachments/{attached['id']}").status_code == 409


def test_five_images_rejected_explicitly(client):
    image = io.BytesIO()
    Image.new("RGB", (4, 4), "red").save(image, format="PNG")
    attachments = [client.post("/api/attachments", files={"file": (f"{index}.png", image.getvalue(), "image/png")}).json()["id"] for index in range(5)]
    item = conversation(client)
    response = client.post(f"/api/conversations/{item}/messages", json={"content": "Compare", "attachment_ids": attachments})
    assert response.status_code == 422
    assert "4 images" in response.json()["detail"]
    assert client.get(f"/api/conversations/{item}").json()["messages"] == []


def test_deep_search_executes_multi_wave_searxng_and_global_synthesis(tmp_path, monkeypatch):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, database_url=f"sqlite:///{tmp_path}/data.db", demo_mode=False, llm_api_key="secret",
                        searxng_url="http://clair-searxng:8080", auto_web_search=False, deep_search_engine="pipeline")
    searched_queries = []
    captured_context = {}

    followup_calls = 0

    async def plan_initial(_settings, query, summary, recent_turns, max_queries=8):
        assert query == "Analyse complète de l'hydrogène vert"
        return ["hydrogène vert électrolyse coûts", "hydrogène vert industrie décarbonation"]

    async def plan_followup(_settings, query, initial_queries, sources, max_queries=4):
        nonlocal followup_calls
        followup_calls += 1
        if followup_calls == 1:
            assert initial_queries == ["hydrogène vert électrolyse coûts", "hydrogène vert industrie décarbonation"]
            assert len(sources) == 3
            return ["hydrogène vert projets Europe 2026"]
        return []

    async def search(_settings, query, limit=5):
        assert limit == 10
        searched_queries.append(query)
        slug = f"source-{len(searched_queries)}"
        return [
            {"title": f"Étude {slug}", "url": f"https://example.org/{slug}", "snippet": f"Données clés sur {query}"},
            {"title": "Doublon", "url": "https://example.org/commun/", "snippet": f"Contenu partagé ({query})"},
        ]

    async def translate(_settings, sources, question):
        return [{**item, "title": f"{item['title']} (FR)"} for item in sources]

    async def stream(_settings, messages, model):
        captured_context["messages"] = messages
        captured_context["model"] = model
        yield "## Synthèse globale\n Selon [1] et [2]..."

    monkeypatch.setattr(providers, "plan_deep_search_queries", plan_initial)
    monkeypatch.setattr(providers, "plan_deep_search_followup", plan_followup)
    monkeypatch.setattr(providers, "search_web", search)
    monkeypatch.setattr(providers, "translate_deep_search_sources", translate)
    monkeypatch.setattr(providers, "stream_chat", stream)

    with authenticated_client(settings) as client:
        item = conversation(client)
        response = client.post(f"/api/conversations/{item}/messages", json={
            "content": "Analyse complète de l'hydrogène vert",
            "web_search": True,
            "deep_search": True,
        })
        stream_events = events(response)
        assert stream_events[-1][0] == "done"
        statuses = [data["message"] for name, data in stream_events if name == "status"]
        assert any("Planification" in s for s in statuses)
        assert any("Exploration" in s for s in statuses)
        assert any("Approfondissement" in s for s in statuses)
        assert any("Synthèse globale" in s for s in statuses)
        assert searched_queries == [
            "hydrogène vert électrolyse coûts",
            "hydrogène vert industrie décarbonation",
            "hydrogène vert projets Europe 2026",
        ]
        system_content = captured_context["messages"][0]["content"]
        assert "Mode DeepSearch" in system_content
        assert captured_context["model"] == settings.deep_search_synthesis_model
        assert captured_context["model"] != settings.deep_search_plan_model
        saved_sources = client.get(f"/api/conversations/{item}").json()["messages"][-1]["sources"]
        assert len(saved_sources) == 4
        assert saved_sources[0]["query"] == "hydrogène vert électrolyse coûts"

        # Verify DeepSearch report persistence and HTML endpoints
        done_payload = stream_events[-1][1]
        report_id = done_payload.get("deep_search_report_id")
        assert report_id is not None

        # 1. Detail endpoint
        rep_resp = client.get(f"/api/deep-search/reports/{report_id}")
        assert rep_resp.status_code == 200
        rep_data = rep_resp.json()
        assert rep_data["id"] == report_id
        assert "hydrogène vert" in rep_data["topic"].lower()
        assert len(rep_data["sources"]) == 4
        assert "<!DOCTYPE html>" in rep_data["html_content"]

        # 2. Standalone HTML page view
        html_resp = client.get(f"/api/deep-search/reports/{report_id}/html")
        assert html_resp.status_code == 200
        assert "text/html" in html_resp.headers["content-type"]
        assert "<!DOCTYPE html>" in html_resp.text
        assert "Grand Rapport DeepSearch" in html_resp.text
        assert "hydrogène vert" in html_resp.text.lower()

        # 3. HTML download
        dl_resp = client.get(f"/api/deep-search/reports/{report_id}/html?download=1")
        assert dl_resp.status_code == 200
        assert "attachment" in dl_resp.headers.get("content-disposition", "")

        # 4. List reports
        list_resp = client.get("/api/deep-search/reports")
        assert list_resp.status_code == 200
        assert any(r["id"] == report_id for r in list_resp.json())

        # 5. From-message endpoint & message HTML view
        msg_id = done_payload["message"]["id"]
        from_msg = client.post(f"/api/deep-search/reports/from-message/{msg_id}")
        assert from_msg.status_code == 200
        assert from_msg.json()["id"] == report_id

        msg_html_resp = client.get(f"/api/messages/{msg_id}/html")
        assert msg_html_resp.status_code == 200
        assert "text/html" in msg_html_resp.headers["content-type"]
        assert "<!DOCTYPE html>" in msg_html_resp.text

        # 6. Delete report
        del_resp = client.delete(f"/api/deep-search/reports/{report_id}")
        assert del_resp.status_code == 200
        assert client.get(f"/api/deep-search/reports/{report_id}").status_code == 404


@pytest.mark.parametrize("section_writer", [False, True])
@pytest.mark.parametrize("invalid_reference", [False, True])
def test_research_evidence_survives_generation_storage_and_export(tmp_path, monkeypatch, section_writer, invalid_reference):
    from app.routers import messages as message_routes

    settings = Settings(_env_file=None, app_data_dir=tmp_path, database_url=f"sqlite:///{tmp_path}/data.db",
                        demo_mode=False, llm_api_key="fake", auto_web_search=False, searxng_url="",
                        brave_api_key="fake-search", llm_base_url="https://llm.example/v1")
    document = {"title": "Enquête insertion", "url": "https://example.org/enquete",
                "snippet": "L'insertion des diplômés de la promotion 2024 atteint 94 % à 12 mois."}

    async def research(**kwargs):
        from app.research_activity import research_activity
        yield research_activity("results", "Résultat documentaire", query="insertion", sources=[document])
        yield {"type": "done", "sources": [document], "findings": []}

    async def stream(_settings, context, model, **kwargs):
        yield "L'insertion atteint 94 % à 12 mois [EV_0001].\n\n"
        if invalid_reference:
            yield "Une conclusion invérifiable [99].\n\n"

    async def outline(**kwargs):
        return {"title": "# Enquête ciblée", "experts": [{"title": "Analyste", "perspective": "Preuves"}],
                "parts": [{"heading": "## Insertion des diplômés", "subparts": [], "focus": "Preuves disponibles"}]}

    async def audit(**kwargs):
        assert "[EV_" not in kwargs["report_markdown"]
        assert kwargs["sources"][0]["evidence"][0]["evidence_id"] == "EV_0001"
        return {"decision": "validé", "remedied_markdown": kwargs["report_markdown"]}

    monkeypatch.setattr(message_routes, "execute_deep_search", research)
    monkeypatch.setattr(providers, "stream_chat", stream)
    monkeypatch.setattr(providers, "review_report_with_auditor", audit)
    if section_writer:
        monkeypatch.setattr(providers, "plan_report_outline", outline)
    with authenticated_client(settings) as client:
        item = conversation(client)
        response = client.post(f"/api/conversations/{item}/messages", json={"content": "Insertion des diplômés", "deep_search": True, "model": settings.default_model})
        assert response.status_code == 200, response.text
        result = events(response)
        assert result[-1][0] == "done", result
        activity = next(data for kind, data in result if kind == "research_activity")
        assert activity["sources"][0]["url"] == document["url"]
        assert "snippet" not in activity["sources"][0]
        message = result[-1][1]["message"]
        if invalid_reference:
            assert "n'a pas été publié" in message["content"]
            assert "conclusion invérifiable" not in response.text
        else:
            assert "94 %" in message["content"] and "[EV_" not in message["content"]
        streamed_text = "".join(data["text"] for kind, data in result if kind == "delta")
        assert streamed_text == message["content"]
        assert message["sources"][0]["source_id"].startswith("SRC_")
        assert message["sources"][0]["evidence"][0]["source_url"] == document["url"]
        report_id = result[-1][1]["deep_search_report_id"]
        report_html = client.get(f"/api/deep-search/reports/{report_id}/html").text
        chat_html = client.get(f"/api/messages/{message['id']}/html").text
        for exported in (report_html, chat_html):
            assert 'id="source-1"' in exported
            assert 'href="https://example.org/enquete"' in exported
            assert 'data-evidence-id="EV_0001"' in exported


def test_research_refuses_to_write_when_curation_returns_no_documents(tmp_path, monkeypatch):
    from app.routers import messages as message_routes

    settings = Settings(_env_file=None, app_data_dir=tmp_path, database_url=f"sqlite:///{tmp_path}/data.db",
                        demo_mode=False, llm_api_key="fake", auto_web_search=False, searxng_url="",
                        brave_api_key="fake-search", llm_base_url="https://llm.example/v1")

    async def research(**kwargs):
        yield {"type": "done", "sources": [], "findings": ["Note sans document justificatif."]}

    async def stream(*args, **kwargs):
        pytest.fail("A report without a document corpus must not reach the writer")
        yield ""

    monkeypatch.setattr(message_routes, "execute_deep_search", research)
    monkeypatch.setattr(providers, "stream_chat", stream)
    with authenticated_client(settings) as client:
        item = conversation(client)
        response = client.post(f"/api/conversations/{item}/messages", json={"content": "Question", "deep_search": True, "model": settings.default_model})
        assert response.status_code == 200, response.text
        result = events(response)
        assert result[-1][0] == "error"
        assert "Aucune source documentaire" in result[-1][1]["message"]
        assert client.get("/api/deep-search/reports").json() == []


def test_deep_search_plan_endpoints_and_custom_queries(tmp_path, monkeypatch):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, database_url=f"sqlite:///{tmp_path}/data.db", demo_mode=False, llm_api_key="secret",
                        searxng_url="http://clair-searxng:8080", auto_web_search=False, deep_search_engine="pipeline")

    async def fake_plan(_settings, query, summary, recent_turns, max_queries=8):
        return ["piste plan 1", "piste plan 2", "piste plan 3"]

    searched_queries = []
    async def fake_search(_settings, query, limit=5):
        searched_queries.append(query)
        return [{"title": f"Titre {query}", "url": f"https://example.org/{len(searched_queries)}", "snippet": "Extrait"}]

    async def fake_followup(_settings, query, initial_queries, sources, max_queries=4):
        return []

    async def fake_translate(_settings, sources, question):
        return sources

    async def fake_stream(_settings, messages, model):
        yield "Rapport finalisé."

    monkeypatch.setattr(providers, "plan_deep_search_queries", fake_plan)
    monkeypatch.setattr(providers, "plan_deep_search_followup", fake_followup)
    monkeypatch.setattr(providers, "search_web", fake_search)
    monkeypatch.setattr(providers, "translate_deep_search_sources", fake_translate)
    monkeypatch.setattr(providers, "stream_chat", fake_stream)

    with authenticated_client(settings) as client:
        item = conversation(client)

        # 1. Endpoint avec ID conversation
        res_conv = client.post(f"/api/conversations/{item}/deep-search/plan", json={
            "content": "Quels sont les réacteurs nucléaires SMR en 2026 ?",
        })
        assert res_conv.status_code == 200
        assert res_conv.json()["queries"] == ["piste plan 1", "piste plan 2", "piste plan 3"]

        # 2. Endpoint direct sans ID conversation
        res_direct = client.post("/api/deep-search/plan", json={
            "content": "Quels sont les réacteurs nucléaires SMR en 2026 ?",
        })
        assert res_direct.status_code == 200
        assert res_direct.json()["queries"] == ["piste plan 1", "piste plan 2", "piste plan 3"]

        # 3. Exécution avec plan modifié par l'utilisateur
        custom_plan = ["SMR NuScale bilan financier", "SMR Rolls-Royce calendrier UK"]
        res_msg = client.post(f"/api/conversations/{item}/messages", json={
            "content": "Quels sont les réacteurs nucléaires SMR en 2026 ?",
            "deep_search": True,
            "deep_search_queries": custom_plan,
        })
        stream_events = events(res_msg)
        assert stream_events[-1][0] == "done"
        assert searched_queries == custom_plan



def test_code_mode_streams_multi_file_canvas_in_demo_and_real_modes(tmp_path, monkeypatch):
    demo_settings = Settings(_env_file=None, app_data_dir=tmp_path / "demo", demo_mode=True)
    with authenticated_client(demo_settings) as client:
        item = conversation(client)
        response = client.post(f"/api/conversations/{item}/messages", json={
            "content": "Une application de prise de notes",
            "code_mode": True,
        })
        stream_events = events(response)
        assert stream_events[-1][0] == "done"
        final_text = stream_events[-1][1]["message"]["content"]
        assert 'path="index.html"' in final_text
        assert 'path="styles.css"' in final_text
        assert 'path="app.js"' in final_text

    real_settings = Settings(_env_file=None, app_data_dir=tmp_path / "real", demo_mode=False, llm_api_key="secret")
    captured = {}

    async def stream(_settings, messages, model):
        captured["messages"] = messages
        yield '```python path="app/main.py"\nprint("ok")\n```'

    monkeypatch.setattr(providers, "stream_chat", stream)
    with authenticated_client(real_settings) as client:
        item = conversation(client)
        response = client.post(f"/api/conversations/{item}/messages", json={
            "content": "Crée un script Python",
            "code_mode": True,
        })
        stream_events = events(response)
        assert stream_events[-1][0] == "done"
        assert "Mode Code Canvas" in captured["messages"][0]["content"]
        statuses = [data["message"] for name, data in stream_events if name == "status"]
        assert any("Canvas Code" in s for s in statuses)


def test_auto_title_keywords_theme_and_search_by_keywords_and_theme(tmp_path, monkeypatch):
    real_settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=False, llm_api_key="secret")

    async def stream(_settings, messages, model):
        yield "Voici un guide complet sur le sommeil et la mélatonine."

    async def classify(_settings, user_text, assistant_text, current_title=""):
        assert "sommeil" in user_text.lower()
        return {
            "title": "Optimiser son sommeil et sa récupération",
            "theme": "Santé",
            "keywords": ["sommeil", "mélatonine", "récupération"],
        }

    monkeypatch.setattr(providers, "stream_chat", stream)
    monkeypatch.setattr(providers, "classify_conversation", classify)

    with authenticated_client(real_settings) as client:
        health_id = conversation(client)
        response = client.post(f"/api/conversations/{health_id}/messages", json={
            "content": "Comment mieux gérer mon sommeil ?",
        })
        stream_events = events(response)
        assert stream_events[-1][0] == "done"
        done_conv = stream_events[-1][1]["conversation"]
        assert done_conv["title"] == "Optimiser son sommeil et sa récupération"
        assert done_conv["theme"] == "Santé"
        assert done_conv["keywords"] == ["sommeil", "mélatonine", "récupération"]

        coding_id = client.post("/api/conversations", json={
            "title": "Architecture API FastAPI",
            "theme": "Codage",
            "keywords": ["python", "fastapi", "docker"],
        }).json()["id"]

        by_kw = client.get("/api/conversations?keyword=mélatonine").json()
        assert [c["id"] for c in by_kw] == [health_id]

        by_theme = client.get("/api/conversations?theme=Codage").json()
        assert [c["id"] for c in by_theme] == [coding_id]

        by_query = client.get("/api/conversations?q=fastapi").json()
        assert [c["id"] for c in by_query] == [coding_id]

        patched = client.patch(f"/api/conversations/{coding_id}", json={
            "title": "Déploiement FastAPI",
            "theme": "Codage",
            "keywords": ["#python", "docker", "production"],
        }).json()
        assert patched["title"] == "Déploiement FastAPI"
        assert patched["keywords"] == ["python", "docker", "production"]


def test_deep_search_sonar_delegation_flow(tmp_path, monkeypatch):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        database_url=f"sqlite:///{tmp_path}/data.db",
        demo_mode=False,
        llm_api_key="secret-key",
        deep_search_engine="sonar",
        deep_search_model="perplexity/sonar-deep-research",
        auto_web_search=False,
    )

    doc_url = "https://dares.travail-emploi.gouv.fr/metiers-2030"

    async def fake_stream_sonar(settings, query, **kwargs):
        yield {"type": "status", "message": "DeepSearch · Recherche web multi-sources via Perplexity Sonar Deep Research…"}
        yield {"type": "ping"}
        yield {"type": "research_activity", "activity": {
            "kind": "query", "message": f"Recherche : {query}", "timestamp": "2026-10-30T12:00:00Z",
        }}
        yield {"type": "delta", "text": "# Enquête Métiers 2030\n\nLes projections de la Dares montrent 50 000 postes [1].\n\n### Sources\n[1] https://dares.travail-emploi.gouv.fr/metiers-2030"}
        yield {
            "type": "done",
            "content": "# Enquête Métiers 2030\n\nLes projections de la Dares montrent 50 000 postes [1].\n\n### Sources\n[1] https://dares.travail-emploi.gouv.fr/metiers-2030",
            "sources": [{
                "title": "Dares — Métiers 2030",
                "url": doc_url,
                "snippet": "Projections officielles de recrutement.",
                "tier": "A",
                "source_id": "SRC_0001",
                "doc_id": "source-1",
                "evidence": [{"evidence_id": "EV_0001", "verbatim": "50 000 postes", "source_url": doc_url}],
            }],
            "citations": [doc_url],
        }

    monkeypatch.setattr(providers, "stream_sonar_deep_research", fake_stream_sonar)

    with authenticated_client(settings) as client:
        item = conversation(client)
        response = client.post(
            f"/api/conversations/{item}/messages",
            json={"content": "Quels métiers recruteront en 2030 ?", "deep_search": True},
        )
        assert response.status_code == 200, response.text
        stream_events = events(response)
        assert stream_events[-1][0] == "done"

        # Check SSE events
        kinds = [name for name, _ in stream_events]
        assert "status" in kinds
        assert "delta" in kinds
        assert "research_activity" in kinds

        done_payload = stream_events[-1][1]
        report_id = done_payload.get("deep_search_report_id")
        assert report_id is not None

        # Verify saved message
        saved_msg = done_payload["message"]
        assert "Enquête Métiers 2030" in saved_msg["content"]
        assert len(saved_msg["sources"]) == 1
        assert saved_msg["sources"][0]["url"] == doc_url

        # Verify DeepSearchReport
        rep_resp = client.get(f"/api/deep-search/reports/{report_id}")
        assert rep_resp.status_code == 200
        rep_data = rep_resp.json()
        assert rep_data["id"] == report_id
        assert "métiers" in rep_data["topic"].lower()
        assert len(rep_data["sources"]) == 1
        assert "<!DOCTYPE html>" in rep_data["html_content"]
        assert "source-1" in rep_data["html_content"]


def test_deep_search_google_delegation_flow(settings, monkeypatch):
    settings.deep_search_engine = "sonar"
    doc_url = "https://education.gouv.fr/etude-insertion"

    async def fake_stream_google(*args, **kwargs):
        yield {"type": "status", "message": "Google Deep Research en cours…"}
        yield {"type": "delta", "text": "# Synthèse Google Deep Research\n\nConstat étayé [1]."}
        yield {
            "type": "done",
            "content": "# Synthèse Google Deep Research\n\nConstat étayé [1].",
            "sources": [{
                "title": "Étude Insertion",
                "url": doc_url,
                "snippet": "Rapport annuel",
                "tier": "A",
                "source_id": "SRC_0001",
                "doc_id": "source-1",
                "evidence": [{"evidence_id": "EV_0001", "verbatim": "Constat étayé", "source_url": doc_url}],
            }],
            "citations": [doc_url],
        }

    from app.routers import messages as messages_router
    monkeypatch.setattr(messages_router, "stream_google_deep_research", fake_stream_google)

    with authenticated_client(settings) as client:
        item = conversation(client)
        response = client.post(
            f"/api/conversations/{item}/messages",
            json={
                "content": "Quelles formations privilégier ?",
                "deep_search": True,
                "model": "google/deep-research-preview-04-2026",
            },
        )
        assert response.status_code == 200, response.text
        stream_events = events(response)
        assert stream_events[-1][0] == "done"
        done_payload = stream_events[-1][1]
        assert done_payload.get("deep_search_report_id") is not None
        saved_msg = done_payload["message"]
        assert "Google Deep Research" in saved_msg["content"]
        assert saved_msg["sources"][0]["url"] == doc_url


def test_learn_mode_sonar_delegation_flow(settings, monkeypatch):
    settings.deep_search_engine = "sonar"
    doc_url = "https://univ.example/cours-ia"

    async def fake_stream_sonar(*args, **kwargs):
        assert kwargs.get("learn_mode") is True
        assert kwargs.get("model") == "perplexity/sonar-pro-search"
        yield {"type": "status", "message": "Cours Sonar Pro en préparation…"}
        yield {"type": "delta", "text": "# Cours Magistral : IA Moderne\n\nNotions fondamentales [1]."}
        yield {
            "type": "done",
            "content": "# Cours Magistral : IA Moderne\n\nNotions fondamentales [1].",
            "sources": [{
                "title": "Support Universitaire",
                "url": doc_url,
                "snippet": "Bases de l'IA",
                "tier": "A",
                "source_id": "SRC_0001",
                "doc_id": "source-1",
                "evidence": [{"evidence_id": "EV_0001", "verbatim": "Notions fondamentales", "source_url": doc_url}],
            }],
            "citations": [doc_url],
        }

    monkeypatch.setattr(providers, "stream_sonar_deep_research", fake_stream_sonar)

    with authenticated_client(settings) as client:
        item = conversation(client)
        response = client.post(
            f"/api/conversations/{item}/messages",
            json={
                "content": "Apprendre le Machine Learning",
                "learn_mode": True,
                "model": "perplexity/sonar-pro-search",
            },
        )
        assert response.status_code == 200, response.text
        stream_events = events(response)
        assert stream_events[-1][0] == "done"
        done_payload = stream_events[-1][1]
        assert done_payload.get("learn_report_id") is not None
        saved_msg = done_payload["message"]
        assert "Cours Magistral" in saved_msg["content"]
        assert saved_msg["sources"][0]["url"] == doc_url


def test_creativity_and_sampling_params_for_chats_skills_and_models(tmp_path, monkeypatch):
    llm_models = json.dumps([
        {
            "id": "openai/gpt-4o-mini",
            "name": "GPT-4o mini",
            "vision": True,
            "supported_parameters": ["temperature", "top_p", "presence_penalty", "frequency_penalty", "seed"],
        },
        {
            "id": "mistralai/mistral-small-3.2-24b-instruct",
            "name": "Mistral Small 3.2",
            "vision": True,
            "supported_parameters": ["temperature", "top_p", "top_k", "min_p", "top_a", "repetition_penalty"],
        },
        {
            "id": "anthropic/claude-sonnet-5.5",
            "name": "Claude Sonnet 5.5",
            "vision": True,
            "supported_parameters": ["reasoning", "verbosity"],
        },
    ])
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        demo_mode=False,
        llm_api_key="secret",
        llm_models=llm_models,
        default_model="openai/gpt-4o-mini",
    )
    captured_sampling: list[dict] = []

    async def fake_stream_events(_settings, messages, model, enable_cache=True, sampling_params=None):
        sys_text = "\n".join(str(m.get("content") or "") for m in messages if m.get("role") == "system")
        captured_sampling.append({
            "model": model,
            "sampling": dict(sampling_params or {}),
            "system": sys_text,
        })
        yield {"type": "delta", "text": "Réponse calibrée"}

    monkeypatch.setattr(providers, "stream_chat_events", fake_stream_events)

    with authenticated_client(settings) as client:
        # 1. Inspect model parameter availability via /api/models/{model_id}/parameters
        gpt_params = client.get("/api/models/openai/gpt-4o-mini/parameters").json()
        assert gpt_params["supported_parameters"] == ["temperature", "top_p", "presence_penalty", "frequency_penalty", "logit_bias", "seed"]
        by_name = {p["name"]: p["available"] for p in gpt_params["parameters"]}
        assert by_name["temperature"] is True
        assert by_name["top_k"] is False
        assert by_name["repetition_penalty"] is False

        sonnet_params = client.get("/api/models/anthropic/claude-sonnet-5.5/parameters").json()
        assert sonnet_params["supported_parameters"] == ["reasoning", "reasoning_effort", "verbosity"]
        sonnet_by_name = {p["name"]: p for p in sonnet_params["parameters"]}
        assert sonnet_by_name["temperature"]["available"] is False
        assert sonnet_by_name["temperature"]["unavailable_label"] == "Pas de contrôle direct de l'aléatoire"
        assert sonnet_by_name["reasoning"]["available"] is True
        assert sonnet_by_name["verbosity"]["available"] is True

        # 2. Skill with creativity & unsupported parameter for GPT-4o-mini -> Hybrid: temperature + instructions
        creative_skill = client.post(
            "/api/skills",
            json={
                "name": "Brainstorming",
                "prompt": "Sois inventif.",
                "creativity": 0.8,
                "sampling_params": {"top_k": 30, "seed": 42, "reasoning": "high", "verbosity": "high"},
            },
        ).json()
        assert creative_skill["creativity"] == 0.8
        assert creative_skill["sampling_params"]["top_k"] == 30
        assert creative_skill["sampling_params"]["seed"] == 42
        assert creative_skill["sampling_params"]["reasoning"] == "high"
        assert creative_skill["sampling_params"]["verbosity"] == "high"

        conv_id = conversation(client, model="openai/gpt-4o-mini")
        client.patch(f"/api/conversations/{conv_id}/skills", json={"skill_ids": [creative_skill["id"]]})

        # Send message -> inherits from skill, filters out top_k/reasoning/verbosity (unsupported by gpt-4o-mini)
        resp1 = client.post(f"/api/conversations/{conv_id}/messages", json={"content": "Idée 1"})
        assert events(resp1)[-1][0] == "done"
        s1 = captured_sampling[-1]["sampling"]
        sys1 = captured_sampling[-1]["system"]
        assert s1["temperature"] == 1.2
        assert s1["seed"] == 42
        assert "top_k" not in s1
        assert "reasoning" not in s1
        assert "Calibrage de créativité (80 %" in sys1
        assert "JAMAIS inventer de faits" in sys1

        # 3. Conversation-level creativity overrides skill creativity
        patched_conv = client.patch(
            f"/api/conversations/{conv_id}",
            json={"creativity": 0.1, "sampling_params": {"presence_penalty": 0.5, "verbosity": "low"}},
        ).json()
        assert patched_conv["creativity"] == 0.1
        assert patched_conv["sampling_params"]["presence_penalty"] == 0.5
        assert patched_conv["sampling_params"]["verbosity"] == "low"

        resp2 = client.post(f"/api/conversations/{conv_id}/messages", json={"content": "Idée 2"})
        assert events(resp2)[-1][0] == "done"
        s2 = captured_sampling[-1]["sampling"]
        assert s2["temperature"] == 0.15
        assert s2["presence_penalty"] == 0.5

        # 4. Switch to Claude Sonnet 5.5 (no temperature) -> temperature omitted, reasoning & verbosity sent + adaptive instructions
        resp3 = client.post(
            f"/api/conversations/{conv_id}/messages",
            json={"content": "Analyse scientifique", "model": "anthropic/claude-sonnet-5.5"},
        )
        assert events(resp3)[-1][0] == "done"
        s3 = captured_sampling[-1]["sampling"]
        sys3 = captured_sampling[-1]["system"]
        assert "temperature" not in s3
        assert "presence_penalty" not in s3
        assert s3 == {"reasoning": {"effort": "high"}, "verbosity": "low"}
        assert "Calibrage de créativité (10 %" in sys3
        assert "JAMAIS inventer de faits" in sys3
