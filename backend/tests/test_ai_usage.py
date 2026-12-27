"""Tests unitaires et d'intégration pour la Zone Admin « Consommation & Coûts IA »."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app.ai_models_config import get_usd_to_eur_rate, reset_ai_models_config_cache
from app.ai_pricing import estimate_call_cost, normalize_usage_model, usd_to_eur
from app.ai_tier import request_ai_tier_scope
from app.ai_usage import (
    configure_ai_usage_sessions,
    infer_component_from_path,
    record_ai_usage,
    today_paris,
    usage_context,
)
from app.ai_usage_models import AiUsageEvent
from app.auth import hash_password
from app.config import Settings
from app.google_cloud import open_chat_stream, post_chat_completion
from app.main import create_app
from app.models import User


def _make_app_and_client(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        demo_mode=True,
        db_url=f"sqlite:///{tmp_path / 'usage.db'}",
        app_data_dir=tmp_path / "data",
    )
    app = create_app(settings)
    from app.models import Base

    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        if not db.query(User).filter(User.is_admin.is_(True)).first():
            db.add(
                User(
                    username="seed_admin",
                    password_hash=hash_password("SeedPass-123456!"),
                    is_admin=True,
                    active=True,
                )
            )
            db.commit()
    return app, settings


def _login_user(client: TestClient, app, *, username: str, is_admin: bool) -> str:
    sessions = app.state.sessions
    with sessions() as db:
        u = User(
            username=username,
            password_hash=hash_password("Pass-123456!"),
            is_admin=is_admin,
            active=True,
        )
        db.add(u)
        db.commit()
        user_id = u.id
    resp = client.post(
        "/api/auth/login",
        json={"username": username, "password": "Pass-123456!"},
        headers={"Origin": app.state.settings.origins[0]},
    )
    assert resp.status_code == 200
    return user_id


def test_pricing_catalog_thinking_cache_and_yaml_override(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    # 1M input (dont 500k cached), 500k output + 500k thinking sur gemini-3.8-flash
    # input billable: 500k * 0.30/1M = 0.15
    # cached: 500k * 0.03/1M = 0.015
    # output + thinking: 1M * 2.50/1M = 2.50 -> total = 2.665 USD
    cost, src = estimate_call_cost(
        model="google/gemini-3.8-flash",
        call_kind="llm",
        input_tokens=1_000_000,
        output_tokens=500_000,
        thinking_tokens=500_000,
        cached_tokens=500_000,
    )
    assert src == "catalog"
    assert cost == pytest.approx(2.665, rel=1e-5)

    # Normalisation des identifiants Google
    assert normalize_usage_model("gemini-4-hydrogen") == "google/gemini-helium"
    assert normalize_usage_model("publishers/google/models/gemini-4-neon") == "google/gemini-4-neon"

    # Tarification unitaire OCR & Image
    ocr_cost, ocr_src = estimate_call_cost(model="mistral-ocr-latest", call_kind="ocr", unit_count=12)
    assert ocr_src == "catalog"
    assert ocr_cost == pytest.approx(0.012, rel=1e-5)

    # Surcharge à chaud dans ai_models.yaml (taux EUR + tarif modèle)
    cfg_file = tmp_path / "ai_models.yaml"
    cfg_file.write_text(
        "currency:\n  usd_to_eur: 0.95\n"
        "pricing:\n  google/gemini-helium:\n    input_per_1m: 1.00\n    output_per_1m: 4.00\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("CLAIR_AI_MODELS_CONFIG", str(cfg_file))
    reset_ai_models_config_cache()
    try:
        assert get_usd_to_eur_rate() == pytest.approx(0.95)
        ov_cost, ov_src = estimate_call_cost(
            model="google/gemini-helium",
            input_tokens=1_000_000,
            output_tokens=1_000_000,
        )
        assert ov_src == "yaml_override"
        assert ov_cost == pytest.approx(5.0, rel=1e-5)
        assert usd_to_eur(ov_cost) == pytest.approx(4.75, rel=1e-5)
    finally:
        monkeypatch.delenv("CLAIR_AI_MODELS_CONFIG", raising=False)
        reset_ai_models_config_cache()


def test_infer_component_from_path():
    assert infer_component_from_path("/api/conversations/12345678-1234-1234-1234-1234567890ab/messages") == (
        "chat",
        "conversations/{id}/messages",
    )
    assert infer_component_from_path("/api/conversations/abc12345678901234567890/jarvis") == (
        "jarvis",
        "conversations/jarvis",
    )
    assert infer_component_from_path("/api/flashback/themes/12345678-1234-1234-1234-1234567890ab/quiz")[0] == "flashback"
    assert infer_component_from_path("/api/finance/dossier")[0] == "finance"
    assert infer_component_from_path("/api/writing/auto/generate")[0] == "writing"


def test_admin_usage_security_filters_sorting_and_csv(tmp_path: Path):
    app, _settings = _make_app_and_client(tmp_path)
    with TestClient(app) as client:
        # 1. Anonyme -> 401
        assert client.get("/api/admin/usage/summary").status_code == 401
        assert client.get("/api/admin/usage/events").status_code == 401
        assert client.get("/api/admin/usage/export.csv").status_code == 401

        # 2. Utilisateur non-admin -> 403
        user_id = _login_user(client, app, username="alice", is_admin=False)
        assert client.get("/api/admin/usage/summary").status_code == 403
        assert client.get("/api/admin/usage/events").status_code == 403
        assert client.get("/api/admin/usage/export.csv").status_code == 403

        # 3. Connexion admin
        admin_id = _login_user(client, app, username="boss", is_admin=True)

        # Injection de 3 événements sur 2 jours distincts
        today = today_paris()
        yesterday = (datetime.now(timezone.utc) - timedelta(days=1)).date().isoformat()
        with app.state.sessions() as db:
            db.add_all(
                [
                    AiUsageEvent(
                        day=today,
                        user_id=admin_id,
                        component="chat",
                        operation="conversations/{id}/messages",
                        provider="vertex_oauth",
                        call_kind="llm_stream",
                        model="google/gemini-3.8-flash",
                        ai_tier="standard",
                        input_tokens=10_000,
                        output_tokens=2_000,
                        thinking_tokens=500,
                        cached_tokens=0,
                        estimated_cost_usd=0.00925,
                        pricing_source="catalog",
                        status="ok",
                        http_status=200,
                        latency_ms=850,
                    ),
                    AiUsageEvent(
                        day=today,
                        user_id=user_id,
                        component="flashback",
                        operation="=SUM(A1)",  # teste l'échappement CSV
                        provider="vertex_oauth",
                        call_kind="llm",
                        model="google/gemini-4-neon",
                        ai_tier="premium",
                        input_tokens=20_000,
                        output_tokens=5_000,
                        thinking_tokens=1_000,
                        cached_tokens=0,
                        estimated_cost_usd=0.085,
                        pricing_source="catalog",
                        status="ok",
                        http_status=200,
                        latency_ms=2100,
                    ),
                    AiUsageEvent(
                        day=yesterday,
                        user_id=admin_id,
                        component="finance",
                        operation="finance/dossier/analyze",
                        provider="openrouter",
                        call_kind="llm",
                        model="anthropic/claude-sonnet-4",
                        ai_tier="standard",
                        input_tokens=5_000,
                        output_tokens=1_000,
                        thinking_tokens=0,
                        cached_tokens=0,
                        estimated_cost_usd=0.03,
                        pricing_source="openrouter",
                        status="error",
                        http_status=500,
                        latency_ms=400,
                    ),
                ]
            )
            db.commit()

        # Summary global
        res = client.get("/api/admin/usage/summary?days=7")
        assert res.status_code == 200
        data = res.json()
        assert data["currency"] == "EUR"
        assert data["totals"]["calls"] == 3
        assert data["totals"]["error_calls"] == 1
        assert data["totals"]["premium_calls"] == 1
        assert data["totals"]["cost_usd"] == pytest.approx(0.12425, rel=1e-4)
        assert data["totals"]["cost_eur"] == pytest.approx(0.12425 * data["usd_to_eur"], rel=1e-3)
        assert len(data["by_component"]) == 3
        assert data["by_component"][0]["component"] == "flashback"  # le plus coûteux en tête
        assert "eodhd_today" in data

        # Filtre par composant + palier IA+
        res_filt = client.get("/api/admin/usage/summary?component=flashback&ai_tier=premium")
        assert res_filt.status_code == 200
        assert res_filt.json()["totals"]["calls"] == 1

        # Events triés par coût croissant
        res_ev = client.get("/api/admin/usage/events?sort_by=estimated_cost_usd&sort_dir=asc&limit=10")
        assert res_ev.status_code == 200
        items = res_ev.json()["items"]
        assert len(items) == 3
        assert items[0]["cost_usd"] <= items[1]["cost_usd"] <= items[2]["cost_usd"]

        # Export CSV + protection anti-formule
        res_csv = client.get("/api/admin/usage/export.csv?days=7")
        assert res_csv.status_code == 200
        assert "text/csv" in res_csv.headers["content-type"]
        assert "'=SUM(A1)" in res_csv.text
        assert "Coût estimé (EUR)" in res_csv.text


def test_google_cloud_interception_records_non_stream_and_stream(tmp_path: Path):
    app, _demo_settings = _make_app_and_client(tmp_path)
    # Settings non-démo avec clé OpenRouter factice pour tester l'interception réelle
    live_settings = Settings(
        _env_file=None,
        demo_mode=False,
        llm_api_key="sk-test-fake",
        llm_base_url="https://openrouter.ai/api/v1",
        google_cloud_mode="disabled",
        db_url=f"sqlite:///{tmp_path / 'usage.db'}",
        app_data_dir=tmp_path / "data",
    )

    with TestClient(app):
        configure_ai_usage_sessions(app.state.sessions)

        def _handler(request: httpx.Request) -> httpx.Response:
            body_bytes = request.content
            if b'"stream": true' in body_bytes or b'"stream":true' in body_bytes:
                sse_body = (
                    'data: {"id":"1","choices":[{"delta":{"content":"Bonjour"},"finish_reason":null}]}\n\n'
                    'data: {"id":"1","choices":[],"usage":{"prompt_tokens":400,"completion_tokens":120}}\n\n'
                    "data: [DONE]\n\n"
                )
                return httpx.Response(200, text=sse_body, headers={"Content-Type": "text/event-stream"})
            return httpx.Response(
                200,
                json={
                    "id": "chat-1",
                    "choices": [{"message": {"role": "assistant", "content": "OK"}}],
                    "usage": {"prompt_tokens": 1000, "completion_tokens": 250},
                },
            )

        async def _run():
            transport = httpx.MockTransport(_handler)
            async with httpx.AsyncClient(transport=transport) as client:
                with usage_context(component="finance", operation="finance/test", user_id=None), request_ai_tier_scope("premium", "google/gemini-4-neon"):
                    resp = await post_chat_completion(
                        live_settings,
                        {"model": "google/gemini-3.8-flash", "messages": [{"role": "user", "content": "Salut"}]},
                        client=client,
                    )
                    assert resp.status_code == 200

                with usage_context(component="chat", operation="conversations/{id}/messages", user_id=None):
                    async with open_chat_stream(
                        live_settings,
                        {"model": "openai/gpt-4o-mini", "stream": True, "messages": [{"role": "user", "content": "Hi"}]},
                        client=client,
                    ) as (_resp, sse_iter, _label):
                        chunks = [c async for c in sse_iter]
                        assert len(chunks) >= 2

        asyncio.run(_run())

        with app.state.sessions() as db:
            events = db.query(AiUsageEvent).order_by(AiUsageEvent.created_at.asc()).all()
            assert len(events) == 2
            ev1, ev2 = events
            assert ev1.component == "finance"
            assert ev1.model == "google/gemini-4-neon"  # promu par IA+
            assert ev1.ai_tier == "premium"
            assert ev1.input_tokens == 1000
            assert ev1.output_tokens == 250
            assert ev1.estimated_cost_usd > 0

            assert ev2.component == "chat"
            assert ev2.call_kind == "llm_stream"
            assert ev2.model == "openai/gpt-4o-mini"
            assert ev2.input_tokens == 400
            assert ev2.output_tokens == 120
            assert ev2.estimated_cost_usd > 0


def test_admin_models_config_read_write_and_reset(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    cfg_file = tmp_path / "ai_models.yaml"
    cfg_file.write_text(
        "tiers:\n  standard: google/gemini-3.8-flash\ntasks:\n  chat_default: google/gemini-3.8-flash\ncurrency:\n  usd_to_eur: 0.92\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("CLAIR_AI_MODELS_CONFIG", str(cfg_file))
    reset_ai_models_config_cache()
    try:
        app, _settings = _make_app_and_client(tmp_path)
        with TestClient(app) as client:
            # Non-auth -> 401
            assert client.get("/api/admin/usage/models-config").status_code == 401
            # Non-admin -> 403
            _login_user(client, app, username="bob", is_admin=False)
            assert client.get("/api/admin/usage/models-config").status_code == 403

            # Admin -> 200
            _login_user(client, app, username="rootadmin", is_admin=True)
            res = client.get("/api/admin/usage/models-config")
            assert res.status_code == 200
            body = res.json()
            assert body["tasks"]["chat_default"] == "google/gemini-3.8-flash"
            assert body["writable"] is True
            assert len(body["task_catalog"]) >= 20
            assert len(body["available_models"]) >= 5

            # PUT mise à jour à chaud
            origin = app.state.settings.origins[0]
            put_res = client.put(
                "/api/admin/usage/models-config",
                json={
                    "tasks": {"chat_default": "google/gemini-helium", "books": "google/gemini-3.8-flash"},
                    "usd_to_eur": 0.94,
                },
                headers={"Origin": origin},
            )
            assert put_res.status_code == 200
            updated = put_res.json()
            assert updated["tasks"]["chat_default"] == "google/gemini-helium"
            assert updated["tasks"]["books"] == "google/gemini-3.8-flash"
            assert updated["usd_to_eur"] == pytest.approx(0.94)
            assert "google/gemini-helium" in cfg_file.read_text(encoding="utf-8")

            # Rejet clé inconnue -> 400
            bad_res = client.put(
                "/api/admin/usage/models-config",
                json={"tasks": {"unknown_task_xyz": "google/gemini-3.8-flash"}},
                headers={"Origin": origin},
            )
            assert bad_res.status_code == 400

            # POST reset -> retour aux défauts
            rst_res = client.post("/api/admin/usage/models-config/reset", headers={"Origin": origin})
            assert rst_res.status_code == 200
            assert rst_res.json()["tasks"]["chat_default"] == "google/gemini-3.8-flash"
            assert rst_res.json()["usd_to_eur"] == pytest.approx(0.92)
    finally:
        monkeypatch.delenv("CLAIR_AI_MODELS_CONFIG", raising=False)
        reset_ai_models_config_cache()
