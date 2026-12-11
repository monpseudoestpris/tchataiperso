"""Tests backend pour la mémoire Q&R des Documents Illustrés et l'arbitrage sémantique 2 étages."""

from __future__ import annotations

import json
from pathlib import Path

import httpx

from app import visual_doc_qa
from app.config import Settings
from app.models import User, VisualDocument
from tests.test_api import authenticated_client


def _settings(tmp_path: Path, **overrides) -> Settings:
    defaults = dict(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path / 'test.db'}",
        upload_dir=tmp_path / "uploads",
        app_data_dir=tmp_path / "app_data",
        brain_data_dir=tmp_path / "brain_data",
        finance_data_dir=tmp_path / "finance_data",
        demo_mode=True,
        cors_origins="http://testserver",
    )
    defaults.update(overrides)
    return Settings(**defaults)


def _seed_visual_doc(client, slug: str = "mon-jeu-test", title: str = "Livret Mon Jeu") -> str:
    sessions = client.app.state.sessions
    with sessions() as db:
        admin = db.query(User).filter(User.is_admin.is_(True)).first()
        assert admin is not None
        doc = VisualDocument(
            user_id=admin.id,
            slug=slug,
            title=title,
            filename="livret.pdf",
            source_type="pdf",
            doc_category="boardgame",
            work_language="fr",
            page_count=12,
            figure_count=3,
            compiled_markdown="# Mise en place\nChaque joueur pioche 5 cartes au début de la partie [p. 2].",
        )
        db.add(doc)
        db.commit()
        db.refresh(doc)
        return doc.id


def _parse_sse_events(raw: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    cur_event = ""
    for line in raw.splitlines():
        if line.startswith("event:"):
            cur_event = line.split(":", 1)[1].strip()
        elif line.startswith("data:") and cur_event:
            try:
                events.append((cur_event, json.loads(line.split(":", 1)[1].strip())))
            except json.JSONDecodeError:
                pass
    return events


def test_lexical_similarity_and_normalization():
    s_same = visual_doc_qa.score_question_similarity(
        "Combien de cartes on pioche au début ?",
        "Combien de cartes pioche-t-on au debut",
    )
    assert s_same >= 0.78

    s_diff = visual_doc_qa.score_question_similarity(
        "Combien de cartes on pioche au début ?",
        "Comment calculer les points de victoire en fin de partie ?",
    )
    assert s_diff < 0.35


def test_qa_auto_save_semantic_hit_bypass_and_crud_routes(tmp_path: Path, monkeypatch):
    settings = _settings(
        tmp_path,
        demo_mode=False,
        google_cloud_mode="gemini_api",
        google_api_key="AIza-test-key",
    )
    headers = {"Origin": "http://testserver"}

    # Simule le petit modèle arbitre sémantique (reconnaît les synonymes)
    judge_calls: list[str] = []

    async def fake_post_chat(s, payload, **kwargs):
        judge_calls.append(payload["model"])
        user_msg = payload["messages"][-1]["content"]
        if "main de départ" in user_msg.lower():
            return httpx.Response(200, json={"choices": [{"message": {"content": '{"match_index": "1", "confidence": 0.94}'}}]})
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"match_index": null, "confidence": 0.12}'}}]})

    llm_stream_calls: list[str] = []

    async def fake_stream_chat(*args, **kwargs):
        llm_stream_calls.append("called")
        yield {"type": "delta", "text": "Chaque joueur commence la partie avec **5 cartes en main** piochées dans la réserve [p. 2]."}

    from app import providers

    monkeypatch.setattr(visual_doc_qa, "post_chat_completion", fake_post_chat)
    monkeypatch.setattr(providers, "stream_chat", fake_stream_chat)

    with authenticated_client(settings) as client:
        doc_id = _seed_visual_doc(client)

        # 1. Créer une conversation liée au document et poser une 1re question -> auto-sauvegarde Q&R
        conv = client.post(
            "/api/conversations",
            json={"visual_doc_ids": [doc_id]},
            headers=headers,
        )
        assert conv.status_code == 201, conv.text
        conv_id = conv.json()["id"]

        r1 = client.post(
            f"/api/conversations/{conv_id}/messages",
            json={"content": "Combien de cartes pioche-t-on au début de la partie ?"},
            headers=headers,
        )
        assert r1.status_code == 200, r1.text
        ev1 = dict(_parse_sse_events(r1.text))
        assert ev1["done"]["qa_cache_hit"] is None
        assert len(llm_stream_calls) == 1

        # Vérifier la persistance dans GET /api/visual-docs/{id}/qa
        listed = client.get(f"/api/visual-docs/{doc_id}/qa")
        assert listed.status_code == 200
        items = listed.json()["items"]
        assert len(items) == 1
        qa_id = items[0]["id"]
        assert "5 cartes en main" in items[0]["answer"]

        # 2. Poser une reformulation sémantique ("Quelle est la main de départ ?") -> hit via petit modèle, 0 appel LLM principal !
        r2 = client.post(
            f"/api/conversations/{conv_id}/messages",
            json={"content": "Quelle est la main de départ ?"},
            headers=headers,
        )
        assert r2.status_code == 200, r2.text
        ev2 = dict(_parse_sse_events(r2.text))
        assert ev2["done"]["qa_cache_hit"] is not None
        assert ev2["done"]["qa_cache_hit"]["qa_id"] == qa_id
        assert ev2["done"]["qa_cache_hit"]["match_source"] == "semantic"
        assert len(llm_stream_calls) == 1  # Aucun nouvel appel au gros LLM !
        assert len(judge_calls) == 1

        # 3. Avec bypass_qa_cache=True -> force la régénération par le LLM
        r3 = client.post(
            f"/api/conversations/{conv_id}/messages",
            json={"content": "Quelle est la main de départ ?", "bypass_qa_cache": True},
            headers=headers,
        )
        assert r3.status_code == 200
        ev3 = dict(_parse_sse_events(r3.text))
        assert ev3["done"]["qa_cache_hit"] is None
        assert len(llm_stream_calls) == 2

        # 4. Recherche proche, épinglage PATCH et suppression DELETE
        search = client.post(
            f"/api/visual-docs/{doc_id}/qa/search",
            json={"query": "cartes pioche debut partie", "min_score": 0.3},
            headers=headers,
        )
        assert search.status_code == 200
        assert len(search.json()["items"]) >= 1

        patched = client.patch(
            f"/api/visual-docs/{doc_id}/qa/{qa_id}",
            json={"is_pinned": True},
            headers=headers,
        )
        assert patched.status_code == 200
        assert patched.json()["is_pinned"] is True

        deleted = client.delete(f"/api/visual-docs/{doc_id}/qa/{qa_id}", headers=headers)
        assert deleted.status_code == 204
