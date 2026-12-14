"""Tests de non-régression de la migration vers Google Cloud Vertex AI par défaut (T1–T4)."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from typing import Any

import httpx
from pydantic import SecretStr

from app import google_cloud


class _FakeOAuthToken:
    def __init__(self, token: str = "tok-vertex-test") -> None:
        self.token = token
        self.valid = True
        self.expiry = None

    def refresh(self, request: Any) -> None:
        self.valid = True


class _FakeStreamContext:
    def __init__(self, resp: httpx.Response) -> None:
        self._resp = resp

    async def __aenter__(self) -> httpx.Response:
        return self._resp

    async def __aexit__(self, exc_type: Any, exc: Any, tb: Any) -> bool:
        return False


def _make_mock_client_cls(post_fn: Any, stream_fn: Any = None) -> type:
    s_fn = stream_fn or post_fn

    class _MockAsyncClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> "_MockAsyncClient":
            return self

        async def __aexit__(self, exc_type: Any, exc: Any, tb: Any) -> bool:
            return False

        async def post(self, url: str, headers: dict[str, str] | None = None, json: Any = None, **kw: Any) -> httpx.Response:
            return post_fn(url, headers or {}, json)

        def stream(self, method: str, url: str, headers: dict[str, str] | None = None, json: Any = None, **kw: Any) -> _FakeStreamContext:
            return _FakeStreamContext(s_fn(url, headers or {}, json))

    return _MockAsyncClient


def test_regional_404_on_gemini_4_neon_retries_global_without_openrouter_leak(monkeypatch: Any) -> None:
    fake_tok = _FakeOAuthToken("tok-neon-1")
    monkeypatch.setattr(google_cloud.google.auth, "default", lambda scopes=None: (fake_tok, "neon-proj"))

    s = SimpleNamespace(
        demo_mode=False,
        google_cloud_mode="vertex_oauth",
        google_cloud_project="neon-proj",
        google_cloud_location="europe-west1",
        llm_api_key=SecretStr("fallback-unused"),
        llm_base_url="https://openrouter.ai/api/v1",
        google_cloud_fallback_openrouter=True,
        google_cloud_model_map="",
    )

    sync_calls: list[tuple[str, str]] = []

    def sync_handler(url: str, headers: dict[str, str], body: dict[str, Any]) -> httpx.Response:
        sync_calls.append((url, str(body.get("model"))))
        assert "openrouter.ai" not in url
        if "/locations/global/" in url and body.get("model") == "google/gemini-4-neon":
            return httpx.Response(
                200,
                json={"choices": [{"message": {"content": "Neon Vertex Global OK"}, "finish_reason": "stop"}]},
                request=httpx.Request("POST", url),
            )
        return httpx.Response(
            404,
            json={"error": {"message": "Model not found in europe-west1"}},
            request=httpx.Request("POST", url),
        )

    mock_sync_cls = _make_mock_client_cls(sync_handler)
    resp = asyncio.run(
        google_cloud.post_chat_completion(
            s,
            {"model": "google/gemini-4-neon", "messages": [{"role": "user", "content": "Analyse"}]},
            client=mock_sync_cls(),
        )
    )
    assert resp.status_code == 200
    assert resp.json()["choices"][0]["message"]["content"] == "Neon Vertex Global OK"
    assert sync_calls == [
        (
            "https://europe-west1-aiplatform.googleapis.com/v1/projects/neon-proj/locations/europe-west1/endpoints/openapi/chat/completions",
            "google/gemini-4-neon",
        ),
        (
            "https://aiplatform.googleapis.com/v1/projects/neon-proj/locations/global/endpoints/openapi/chat/completions",
            "google/gemini-4-neon",
        ),
    ]

    stream_calls: list[tuple[str, str]] = []

    def stream_handler(url: str, headers: dict[str, str], body: dict[str, Any]) -> httpx.Response:
        stream_calls.append((url, str(body.get("model"))))
        assert "openrouter.ai" not in url
        if "/locations/global/" in url and body.get("model") == "google/gemini-4-neon-preview":
            sse_body = 'data: {"choices":[{"delta":{"content":"Neon Stream Preview OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
            return httpx.Response(
                200,
                content=sse_body.encode("utf-8"),
                headers={"Content-Type": "text/event-stream"},
                request=httpx.Request("POST", url),
            )
        return httpx.Response(
            404,
            json={"error": {"message": "Not found"}},
            request=httpx.Request("POST", url),
        )

    mock_stream_cls = _make_mock_client_cls(stream_handler, stream_fn=stream_handler)
    monkeypatch.setattr(google_cloud.httpx, "AsyncClient", mock_stream_cls)

    async def _run_stream() -> list[str]:
        async with google_cloud.open_chat_stream(
            s,
            {"model": "google/gemini-4-neon", "messages": [{"role": "user", "content": "Stream"}], "stream": True},
        ) as (_r, sse_iter, route_label):
            assert "Vertex AI" in route_label
            return [c async for c in sse_iter]

    chunks = asyncio.run(_run_stream())
    assert any("Neon Stream Preview OK" in c for c in chunks)
    assert len(stream_calls) == 3
    assert stream_calls[-1][1] == "google/gemini-4-neon-preview"


def test_adc_project_hint_auto_activates_vertex_oauth(tmp_path: Any, monkeypatch: Any) -> None:
    google_cloud.clear_google_auth_cache()
    adc_fixture = tmp_path / "mounted_oauth_hint.json"
    adc_fixture.write_text('{"type": "authorized_user", "quota_project_id": "container-adc-proj"}', encoding="utf-8")
    monkeypatch.setattr(google_cloud, "_DEFAULT_CONTAINER_ADC_PATH", adc_fixture)

    fake_tok = _FakeOAuthToken("tok-container-adc")
    loaded_paths: list[str] = []

    def fake_loader(path_str: str, scopes: Any = None) -> tuple[Any, None]:
        loaded_paths.append(path_str)
        return fake_tok, None

    monkeypatch.setattr(google_cloud.google.auth, "load_" + "credentials_from_file", fake_loader)

    ns = SimpleNamespace(
        demo_mode=False,
        google_cloud_mode="auto",
        google_cloud_project="",
        vertex_api_key=SecretStr(""),
        _watch_env=True,
    )
    assert google_cloud.resolve_google_cloud_mode(ns) == "vertex_oauth"
    token, project = asyncio.run(google_cloud.get_google_cloud_access_token(ns))
    assert token == "tok-container-adc"
    assert project == "container-adc-proj"
    assert loaded_paths == [str(adc_fixture)]
    google_cloud.clear_google_auth_cache()


def test_config_defaults_target_google_vertex_and_keep_ideogram_first() -> None:
    from app.config import Settings

    fields = Settings.model_fields
    assert fields["default_model"].default == "google/gemini-4-hydrogen"
    assert fields["summary_model"].default == "google/gemini-3.5-flash-lite"
    assert fields["deep_search_engine"].default == "pipeline"
    assert fields["deep_search_plan_model"].default == "google/gemini-4-argon"
    assert fields["deep_search_synthesis_model"].default == "google/gemini-3.8-flash"
    assert fields["deep_search_audit_model"].default == "google/gemini-4-neon"
    assert fields["hermes_default_model"].default == "google/gemini-4-hydrogen"
    assert fields["default_image_model"].default == "ideogram-4-5"
    assert "mistralai/" not in str(fields["llm_models"].default)


def test_stt_auto_prioritizes_google_vertex_over_openrouter_voxtral() -> None:
    from app.voice import resolve_stt_provider

    ns = SimpleNamespace(
        demo_mode=False,
        stt_provider="auto",
        mistral_api_key=SecretStr(""),
        llm_api_key=SecretStr("or-active-token"),
        llm_base_url="https://openrouter.ai/api/v1",
        google_api_key=SecretStr(""),
        google_cloud_mode="vertex_oauth",
        google_cloud_project="stt-vertex-proj",
    )
    assert resolve_stt_provider(ns) == "google"
    assert resolve_stt_provider(ns, requested="mistral") == "google"


def test_brain_embeddings_use_vertex_ai_predict_without_gemini_key(tmp_path: Any, monkeypatch: Any) -> None:
    import numpy as np
    from app import brain_chunks
    from app.brain_index import connect_brain_db

    fake_tok = _FakeOAuthToken("tok-brain-emb")
    monkeypatch.setattr(google_cloud.google.auth, "default", lambda scopes=None: (fake_tok, "brain-proj"))

    hit_urls: list[str] = []

    def emb_handler(url: str, headers: dict[str, str], body: dict[str, Any]) -> httpx.Response:
        hit_urls.append(url)
        assert headers.get("Authorization") == "Bearer tok-brain-emb"
        instances = body.get("instances") or []
        preds = [{"embeddings": {"values": [3.0, 4.0, 0.0, 0.0]}} for _ in instances]
        return httpx.Response(200, json={"predictions": preds}, request=httpx.Request("POST", url))

    monkeypatch.setattr(brain_chunks.httpx, "AsyncClient", _make_mock_client_cls(emb_handler))

    ns = SimpleNamespace(
        demo_mode=False,
        brain_embedding_model="text-embedding-004",
        google_cloud_mode="vertex_oauth",
        google_cloud_project="brain-proj",
        google_cloud_location="global",
        google_api_key=SecretStr(""),
        gemini_api_key=SecretStr(""),
    )

    q_vec = asyncio.run(brain_chunks.embed_single_query_gemini(ns, "architecture modulaire"))
    assert q_vec is not None
    assert np.allclose(q_vec, np.array([0.6, 0.8, 0.0, 0.0], dtype=np.float32))
    assert hit_urls == [
        "https://us-central1-aiplatform.googleapis.com/v1/projects/brain-proj/locations/us-central1/publishers/google/models/text-embedding-004:predict"
    ]

    with connect_brain_db(tmp_path) as conn:
        brain_chunks.upsert_chunks_in_conn(conn, "u1", "n1", "Intro", "Texte de note à vectoriser")

    cached_count = asyncio.run(brain_chunks.maybe_cache_gemini_embeddings(ns, tmp_path, "u1"))
    assert cached_count == 1
    assert len(hit_urls) == 2


def test_multi_agent_presets_use_google_vertex_models_only() -> None:
    from app.multi_agent import DEFAULT_AGENT_TEAMS, _fallback_generated_persona

    for team in DEFAULT_AGENT_TEAMS:
        for ag in team["agents"]:
            assert str(ag["model"]).startswith("google/"), f"Non-Google preset model found: {ag}"
    for sample_name in ("Vladimir Poutine", "Napoléon", "Winston Churchill", "Marie Curie"):
        p = _fallback_generated_persona(sample_name)
        assert str(p["suggested_model"]).startswith("google/")


def test_vertex_ocr_option_a_handles_documents_brain_finance_and_courses_without_mistral_key(
    tmp_path: Any,
    monkeypatch: Any,
) -> None:
    import io
    from PIL import Image
    from pypdf import PdfWriter

    from app import brain_io, courses_ingestion, documents, finance_reports, vertex_ocr

    fake_tok = _FakeOAuthToken("tok-vertex-ocr")
    monkeypatch.setattr(google_cloud.google.auth, "default", lambda scopes=None: (fake_tok, "ocr-proj"))

    ocr_calls: list[tuple[str, str]] = []

    def ocr_handler(url: str, headers: dict[str, str], body: dict[str, Any]) -> httpx.Response:
        ocr_calls.append((url, str(body.get("model"))))
        assert "aiplatform.googleapis.com" in url
        assert "api.mistral.ai" not in url
        assert "openrouter.ai" not in url
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": "## Résultats T4\n\n| Poste | Montant |\n| --- | --- |\n| CA | 1 250 M€ |\n\nFormule : $E = mc^2$"
                        },
                        "finish_reason": "stop",
                    }
                ]
            },
            request=httpx.Request("POST", url),
        )

    monkeypatch.setattr(vertex_ocr.httpx, "AsyncClient", _make_mock_client_cls(ocr_handler))
    monkeypatch.setattr(courses_ingestion.httpx, "AsyncClient", _make_mock_client_cls(ocr_handler))

    # Build a 2-page blank (scanned) PDF and a tiny PNG
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    writer.add_blank_page(width=200, height=200)
    pdf_buf = io.BytesIO()
    writer.write(pdf_buf)
    pdf_bytes = pdf_buf.getvalue()

    img_buf = io.BytesIO()
    Image.new("RGB", (64, 64), color=(255, 255, 255)).save(img_buf, format="PNG")
    png_bytes = img_buf.getvalue()

    s_vertex_only = SimpleNamespace(
        demo_mode=False,
        google_cloud_mode="vertex_oauth",
        google_cloud_project="ocr-proj",
        google_cloud_location="global",
        google_cloud_model_map="",
        google_cloud_fallback_openrouter=False,
        llm_api_key=SecretStr(""),
        mistral_api_key=SecretStr(""),
        ocr_model="mistral-ocr-4-1",
        vision_model="",
        app_data_dir=tmp_path,
        brain_data_dir=tmp_path / "brain",
        brain_git_enabled=False,
        enabled=lambda k: False,
    )

    # 1. Tchat attachments (`documents.extract_document`) without MISTRAL_API_KEY
    mime, text, ext_dump = asyncio.run(documents.extract_document(s_vertex_only, pdf_bytes, "scan.pdf"))
    assert mime == "application/pdf"
    assert "1 250 M€" in text
    assert ext_dump is not None
    assert ext_dump["model"] == "google/gemini-3.8-flash"
    assert len(ext_dump["pages"]) == 2

    # 2. Finance quarterly reports (`finance_reports.extract_report_content`) without MISTRAL_API_KEY
    src_type, rep_txt = asyncio.run(finance_reports.extract_report_content(s_vertex_only, pdf_bytes, "q4.pdf"))
    assert src_type == "pdf-ocr"
    assert "[Page 1]" in rep_txt and "[Page 2]" in rep_txt
    assert "1 250 M€" in rep_txt

    # 3. Courses Studio (`courses_ingestion.extract_uploaded_document`) without MISTRAL_API_KEY
    course_doc = asyncio.run(
        courses_ingestion.extract_uploaded_document(
            s_vertex_only,
            filename="poly_maths.pdf",
            mime_type="application/pdf",
            content_bytes=pdf_bytes,
            ocr_mode="auto",
        )
    )
    assert course_doc["ocr_engine"] == "google_vertex:google/gemini-3.8-flash"
    assert "$E = mc^2$" in course_doc["ocr_text"]

    # 4. Brain Second Brain (`brain_io.ingest_uploaded_file`) without MISTRAL_API_KEY
    brain_note = asyncio.run(
        brain_io.ingest_uploaded_file(
            s_vertex_only,
            tmp_path / "brain",
            "user_ocr_1",
            filename="note_scan.png",
            content=png_bytes,
            folder="Inbox",
        )
    )
    assert brain_note["extraction_method"] == "vertex_ocr_vision"
    note_file = (tmp_path / "brain" / "user_ocr_1" / brain_note["rel_path"]).read_text(encoding="utf-8")
    assert "1 250 M€" in note_file
    assert len(ocr_calls) >= 7


def test_web_search_rewrite_and_filter_handle_gemini_38_and_french_conversational_query(monkeypatch: Any) -> None:
    from app import providers

    fake_tok = _FakeOAuthToken("tok-web-fix")
    monkeypatch.setattr(google_cloud.google.auth, "default", lambda scopes=None: (fake_tok, "web-proj"))

    captured_payloads: list[dict[str, Any]] = []

    def handler(url: str, headers: dict[str, str], body: dict[str, Any]) -> httpx.Response:
        captured_payloads.append(dict(body))
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": '{"queries": ["Path of Exile 2 community feedback reddit", "Path of Exile 2 player reviews 2026"]}'
                        }
                    }
                ]
            },
            request=httpx.Request("POST", url),
        )

    monkeypatch.setattr(providers.httpx, "AsyncClient", _make_mock_client_cls(handler))

    ns = SimpleNamespace(
        demo_mode=False,
        google_cloud_mode="vertex_oauth",
        google_cloud_project="web-proj",
        google_cloud_location="global",
        google_cloud_model_map="",
        google_cloud_fallback_openrouter=False,
        search_query_model="google/gemini-3.8-flash",
        web_search_decision_model="google/gemini-3.5-flash-lite",
        default_model="google/gemini-4-hydrogen",
        llm_api_key=SecretStr(""),
    )
    queries = asyncio.run(providers.rewrite_smart_search_queries(ns, "peux tu chercher sur le web les retours sur poe 2 ?"))
    assert len(queries) == 2
    assert captured_payloads[0].get("reasoning_effort") == "minimal"
    assert captured_payloads[0].get("max_tokens", 0) >= 1024

    # Even if raw conversational French query reaches filter_web_sources_by_relevance, valid PoE 2 results are kept
    raw_sources = [
        {"title": "Path of Exile 2 - Retours joueurs", "url": "https://fr.pathofexile.com/poe2", "snippet": "Premiers avis sur PoE 2"},
        {"title": "PoE 2 Patch 0.4 impressions", "url": "https://fr.egamersworld.com/poe2-review", "snippet": "Analyse des changements PoE 2"},
        {"title": "Path of Exile 2 Official", "url": "https://pathofexile2.com/", "snippet": "Site officiel du jeu"},
    ]
    kept = providers.filter_irrelevant_web_sources(raw_sources, ["peux tu chercher sur le web les retours sur poe 2 ?"])
    assert len(kept) == 3
