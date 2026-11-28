from __future__ import annotations

import json
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi.testclient import TestClient
import pytest

from app.config import Settings
from app.main import create_app
from app.model_profiles import (
    attach_profiles_to_models,
    build_heuristic_model_profile,
    enrich_model_profile_via_searxng,
    resolve_model_profile,
)


def test_curated_and_heuristic_profiles_are_french_and_complete(tmp_path):
    settings = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=True)

    curated_llm = resolve_model_profile({"id": "anthropic/claude-3.7-sonnet:thinking", "name": "Claude 3.7 Sonnet"})
    assert curated_llm["source"] == "curated"
    assert "Code" in " ".join(curated_llm["best_for"])
    assert any(b["benchmark"] == "SWE-bench Verified" for b in curated_llm["benchmarks"])
    assert len(curated_llm["competitors"]) >= 2

    curated_img = resolve_model_profile({"id": "ideogram-4-5", "name": "Ideogram 4.5"}, category="image")
    assert curated_img["source"] == "curated"
    assert any("Typographie" in item for item in curated_img["best_for"])
    assert len(curated_img["competitors"]) >= 2

    unknown_model = {
        "id": "acme/super-coder-90b:free",
        "name": "Acme Super Coder 90B",
        "vision": False,
        "reasoning": True,
        "context_length": 131072,
        "prompt_price_1m": 0.0,
    }
    heuristic = build_heuristic_model_profile(unknown_model, category="llm")
    assert heuristic["source"] == "heuristic"
    assert heuristic["benchmarks"] == []  # Never fabricate benchmarks
    assert "Programmation" in " ".join(heuristic["best_for"])
    assert len(heuristic["competitors"]) >= 2
    assert "SearXNG" in heuristic["summary_fr"]

    attached = attach_profiles_to_models([unknown_model], settings, category="llm")
    assert attached[0]["profile"]["source"] == "heuristic"


@pytest.mark.anyio
async def test_enrich_model_profile_via_searxng_with_llm_and_disk_cache(tmp_path):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        demo_mode=False,
        llm_api_key="test-or-key",
        searxng_url="http://127.0.0.1:8888",
        default_model="openai/gpt-4o-mini",
    )

    fake_sources = [
        {
            "title": "AcmeCoder X1 Benchmarks & Technical Report",
            "url": "https://example.org/acmecoder-x1-benchmarks",
            "snippet": "AcmeCoder X1 achieves 74.2% on SWE-bench Verified and 81.5% on LiveCodeBench, competing with Claude 3.7 Sonnet.",
        },
        {
            "title": "Unsafe link",
            "url": "javascript:alert(1)",
            "snippet": "ignored",
        },
    ]

    llm_json = json.dumps(
        {
            "summary_fr": "Modèle spécialisé en génie logiciel offrant d'excellentes performances en résolution de tickets GitHub et génération Python/TypeScript.",
            "best_for": ["Ingénierie logicielle", "Correction de bugs", "Tests automatisés"],
            "strengths_fr": ["Score élevé sur SWE-bench Verified", "Bonne compréhension multi-fichiers"],
            "limitations_fr": "Pas de support natif des images en entrée.",
            "benchmarks": [
                {"benchmark": "SWE-bench Verified", "score": "74,2 %"},
                {"benchmark": "LiveCodeBench", "score": "81,5 %"},
            ],
            "competitors": ["Claude 3.7 Sonnet", "Qwen 2.5 Coder 32B", "DeepSeek V3"],
        },
        ensure_ascii=False,
    )

    fake_llm_resp = MagicMock()
    fake_llm_resp.status_code = 200
    fake_llm_resp.json.return_value = {"choices": [{"message": {"content": llm_json}}]}

    with (
        patch("app.model_profiles.search_web", new=AsyncMock(return_value=fake_sources)) as mock_search,
        patch("app.model_profiles.post_chat_completion", new=AsyncMock(return_value=fake_llm_resp)) as mock_llm,
        patch("app.config.Settings.get_models", return_value=[{"id": "acme/acmecoder-x1", "name": "AcmeCoder X1", "vision": False}]),
    ):
        profile = await enrich_model_profile_via_searxng(
            settings,
            "acme/acmecoder-x1",
            category="llm",
        )
        assert profile["source"] == "searxng"
        assert profile["benchmarks"][0]["benchmark"] == "SWE-bench Verified"
        assert profile["benchmarks"][0]["score"] == "74,2 %"
        assert profile["competitors"] == ["Claude 3.7 Sonnet", "Qwen 2.5 Coder 32B", "DeepSeek V3"]
        # Unsafe javascript: URL filtered out
        assert [s["url"] for s in profile["web_sources"]] == ["https://example.org/acmecoder-x1-benchmarks"]
        assert mock_search.call_count == 2
        assert mock_llm.call_count == 1

        # Second call without force=True reads from persistent disk cache with 0 network calls
        cached_again = await enrich_model_profile_via_searxng(
            settings,
            "acme/acmecoder-x1",
            category="llm",
            force=False,
        )
        assert cached_again["summary_fr"] == profile["summary_fr"]
        assert mock_search.call_count == 2
        assert mock_llm.call_count == 1


def test_enrich_endpoint_requires_auth_and_models_expose_profiles(tmp_path):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        demo_mode=True,
        llm_models='[{"id":"openai/gpt-4o-mini","name":"GPT-4o mini","vision":true}]',
        default_model="openai/gpt-4o-mini",
    )
    app = create_app(settings)
    client = TestClient(app)

    models_resp = client.get("/api/models")
    assert models_resp.status_code == 200
    items = models_resp.json()["models"]
    assert items[0]["profile"]["source"] == "curated"
    assert len(items[0]["profile"]["best_for"]) >= 2
    assert len(items[0]["profile"]["competitors"]) >= 2

    # Unauthenticated enrich request must be rejected (401 or 403 CSRF/auth guard)
    unauth = client.post("/api/models/enrich-profile", json={"model_id": "openai/gpt-4o-mini"})
    assert unauth.status_code in (401, 403)
