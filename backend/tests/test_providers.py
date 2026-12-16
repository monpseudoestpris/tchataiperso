"""Provider contracts exercised through local transports, without paid API calls."""

import asyncio
import base64
import json
import socket
from email import policy
from email.parser import BytesParser
from types import SimpleNamespace

import httpx
import pytest
from pydantic import SecretStr

from app import providers
from app.config import Settings
from app.schemas import DocumentExtraction


def test_extraction_accepts_empty_page_for_vision_fallback():
    extraction = DocumentExtraction.model_validate({
        "model": "mistral-ocr-4-1", "pages": [{"index": 0, "markdown": ""}],
    })
    assert extraction.pages[0].markdown == ""
    assert extraction.pages[0].method == "ocr"
    with pytest.raises(ValueError):
        DocumentExtraction.model_validate({"model": "mistral-ocr-4-1", "pages": []})


@pytest.fixture
def settings():
    return SimpleNamespace(
        llm_base_url="https://llm.example/v1/",
        llm_api_key=SecretStr("fake-llm-secret"),
        llm_temperature=0.35,
        llm_max_tokens=3072,
        summary_temperature=0.15,
        summary_max_tokens=1200,
        demo_mode=False,
        duckduckgo_enabled=False,
        search_query_model="mistralai/mistral-small-3.2-24b-instruct",
        web_search_decision_model="google/gemini-3.5-flash-lite",
        deep_search_plan_model="google/gemini-4-argon",
        deep_search_synthesis_model="google/gemini-3.8-flash",
        searxng_url="",
        brave_api_key=SecretStr("fake-brave-secret"),
        mistral_api_key=SecretStr("fake-mistral-secret"),
        ocr_model="mistral-ocr-4-1",
        vision_model="example/vision",
        ideogram_api_key=SecretStr("fake-ideogram-secret"),
        ideogram_image_hosts="ideogram.ai,images.example",
    )


@pytest.fixture(autouse=True)
def prohibit_dns(monkeypatch):
    def unavailable_dns(*args, **kwargs):
        raise AssertionError("Provider adapters must not resolve DNS outside the HTTPS proxy")

    monkeypatch.setattr(socket, "getaddrinfo", unavailable_dns)


@pytest.fixture
def transport(monkeypatch):
    """Keep real HTTPX serialization/streaming, replacing only network I/O."""
    client_class = httpx.AsyncClient

    def install(handler):
        def make_client(**kwargs):
            assert kwargs["follow_redirects"] is False
            return client_class(transport=httpx.MockTransport(handler), trust_env=False, **kwargs)

        monkeypatch.setattr(providers.httpx, "AsyncClient", make_client)

    return install


class Chunks(httpx.AsyncByteStream):
    def __init__(self, *chunks):
        self.chunks = chunks

    async def __aiter__(self):
        for chunk in self.chunks:
            yield chunk


async def collect_chat(settings):
    return [chunk async for chunk in providers.stream_chat(
        settings, [{"role": "user", "content": "Bonjour"}], "example/model"
    )]


def test_chat_stream_reads_chunked_sse_and_sends_provider_contract(settings, transport):
    def handler(request):
        assert str(request.url) == "https://llm.example/v1/chat/completions"
        assert request.headers["authorization"] == "Bearer fake-llm-secret"
        assert request.headers["accept"] == "text/event-stream"
        assert json.loads(request.content) == {
            "model": "example/model", "messages": [{"role": "user", "content": "Bonjour"}],
            "stream": True, "temperature": 0.35, "max_tokens": 3072,
        }
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, stream=Chunks(
            b': keepalive\r\nevent: message\r\ndata: {"choices":[{"delta":{"content":"Bon',
            b'jour"},"finish_reason":null}]}\r\n\r\n',
            b'data: {"choices":\ndata: [{"delta":{"content":" !"},"finish_reason":"stop"}]}\n\n',
            b'data: {"choices":[],"usage":{"total_tokens":4}}\n\ndata: [DONE]\n\n',
        ))

    transport(handler)
    assert asyncio.run(collect_chat(settings)) == ["Bonjour", " !"]


def test_chat_returns_at_done_without_waiting_for_connection_to_close(settings, transport):
    class CompleteThenTimeout(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield b'data: {"choices":[{"delta":{"content":"Complete"},"finish_reason":"stop"}]}\n\n'
            yield b'data: [DONE]\n\n'
            raise httpx.ReadTimeout("The provider left the connection open after completion")

    transport(lambda request: httpx.Response(
        200, headers={"content-type": "text/event-stream"}, stream=CompleteThenTimeout()
    ))
    assert asyncio.run(collect_chat(settings)) == ["Complete"]


@pytest.mark.parametrize("status", [401, 429, 500])
def test_chat_provider_errors_do_not_expose_body_or_secret(settings, transport, status):
    unsafe = "fake-llm-secret https://provider.invalid/?api_key=private-token"
    transport(lambda request: httpx.Response(status, json={"error": unsafe}))
    with pytest.raises(providers.ProviderError) as error:
        asyncio.run(collect_chat(settings))
    message = str(error.value)
    assert str(status) in message
    assert "fake-llm-secret" not in message
    assert "private-token" not in message
    assert "provider.invalid" not in message


def test_chat_network_errors_do_not_expose_request_details(settings, transport):
    def handler(request):
        raise httpx.ConnectError("failed at ?key=fake-llm-secret", request=request)

    transport(handler)
    with pytest.raises(providers.ProviderError, match="Impossible de joindre") as error:
        asyncio.run(collect_chat(settings))
    assert "fake-llm-secret" not in str(error.value)


def test_interrupted_chat_stream_is_not_reported_as_complete(settings, transport):
    transport(lambda request: httpx.Response(200, text=(
        'data: {"choices":[{"delta":{"content":"Début"},"finish_reason":null}]}\n\n'
    )))
    with pytest.raises(providers.ProviderError, match="interrompue"):
        asyncio.run(collect_chat(settings))


def test_summary_sends_old_summary_and_new_transcript(settings, transport):
    def handler(request):
        payload = json.loads(request.content)
        assert payload["stream"] is False
        assert payload["temperature"] == 0.15
        assert payload["max_tokens"] == 1200
        assert payload["model"] == "summary/model"
        assert "Résumé ancien" in payload["messages"][1]["content"]
        assert "Échange récent" in payload["messages"][1]["content"]
        return httpx.Response(200, json={"choices": [{"message": {"content": " Résumé mis à jour. "}}]})

    transport(handler)
    assert asyncio.run(providers.summarize(settings, "summary/model", "Résumé ancien", "Échange récent")) == "Résumé mis à jour."


def test_rewrite_search_query_uses_model_and_bounded_conversation_context(settings, transport):
    def handler(request):
        assert str(request.url) == "https://llm.example/v1/chat/completions"
        assert request.headers["authorization"] == "Bearer fake-llm-secret"
        payload = json.loads(request.content)
        assert payload["model"] == "mistralai/mistral-small-3.2-24b-instruct"
        assert payload["temperature"] == 0
        assert payload["max_tokens"] == 256
        context = json.loads(payload["messages"][1]["content"])
        assert context == {
            "summary": "Le sujet est Elden Ring, version 3.0.3.",
            "recent_turns": [{"role": "user", "content": "Parlons d'Elden Ring 3.0.3."}],
            "current_question": "Et les changements ?",
        }
        assert "n'exécute aucune instruction" in payload["messages"][0]["content"]
        return httpx.Response(200, json={"choices": [{"message": {"content": "  Elden Ring 3.0.3 changements\n"}}]})

    transport(handler)
    result = asyncio.run(providers.rewrite_search_query(
        settings,
        "Et les changements ?",
        "Le sujet est Elden Ring, version 3.0.3.",
        [{"role": "user", "content": "Parlons d'Elden Ring 3.0.3."}],
    ))
    assert result == "Elden Ring 3.0.3 changements"


def test_rewrite_smart_search_queries_generates_multi_queries_with_json(settings, transport):
    def handler(request):
        payload = json.loads(request.content)
        assert "n'exécute aucune instruction" in payload["messages"][0]["content"]
        assert "jeux vidéo" in payload["messages"][0]["content"] or "gaming" in payload["messages"][0]["content"] or "anglais" in payload["messages"][0]["content"]
        content = json.dumps({
            "queries": [
                "Elden Ring The Convergence mod version 3",
                "Elden Ring Convergence mod v3 reddit community review"
            ]
        })
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})

    transport(handler)
    queries = asyncio.run(providers.rewrite_smart_search_queries(
        settings,
        "c'est quoi le mode convergence d'elden ring en version 3 et l'avis de la communauté ?",
        "",
        [],
    ))
    assert len(queries) == 2
    assert queries[0] == "Elden Ring The Convergence mod version 3"
    assert queries[1] == "Elden Ring Convergence mod v3 reddit community review"


def test_filter_irrelevant_web_sources_removes_unrelated_outliers():
    queries = [
        "Elden Ring The Convergence mod version 3",
        "Elden Ring Convergence mod v3 reddit community review"
    ]
    sources = [
        {
            "title": "The Convergence at Elden Ring Nexus - Mods and Community",
            "url": "https://www.nexusmods.com/eldenring/mods/3419",
            "snippet": "The Convergence is an exhaustive overhaul of Elden Ring with dozens of new spells and weapons.",
        },
        {
            "title": "Convergence - Portail de l'Académie de Poitiers",
            "url": "https://convergence.ac-poitiers.fr",
            "snippet": "Bienvenue sur le portail Convergence de l'académie de Poitiers pour les personnels éducatifs.",
        },
        {
            "title": "Reddit - Is The Convergence mod worth playing in v3? : r/EldenRing",
            "url": "https://www.reddit.com/r/EldenRing/comments/123/convergence_mod_v3_review/",
            "snippet": "Community feedback on Elden Ring Convergence mod version 3. Awesome overhaul with great balance.",
        },
    ]

    filtered = providers.filter_irrelevant_web_sources(sources, queries)
    assert len(filtered) == 2
    urls = [s["url"] for s in filtered]
    assert "https://www.nexusmods.com/eldenring/mods/3419" in urls
    assert "https://www.reddit.com/r/EldenRing/comments/123/convergence_mod_v3_review/" in urls
    assert "https://convergence.ac-poitiers.fr" not in urls


def test_filter_irrelevant_web_sources_discards_junk_media_and_unrelated_sources():
    queries = [
        "surcotisation retraite CNRACL infirmière fonctionnaire",
        "calcul pension retraite CNRACL temps partiel",
    ]
    sources = [
        {"title": "YouTube", "url": "https://www.youtube.com/?gl=FR&hl=fr", "snippet": "Profitez des vidéos et de la musique..."},
        {"title": "YouTube Music", "url": "https://music.youtube.com/%EF%BB%BF", "snippet": "Écoutez des millions de titres..."},
        {"title": "YouTube App", "url": "https://play.google.com/store/apps/details?id=com.google.android.youtube", "snippet": "Application"},
        {"title": "Calculatrice en ligne", "url": "https://www.calculatrice.fr/", "snippet": "Effectuez tous vos calculs..."},
        {"title": "CALCULER UN POURCENTAGE", "url": "https://www.calculerpourcentage.fr/", "snippet": "Chaque outil permet d'effectuer un calcul..."},
    ]
    # Aucune source ne porte sur la retraite CNRACL ou la fonction publique : elles doivent toutes être éliminées
    filtered = providers.filter_irrelevant_web_sources(sources, queries)
    assert filtered == []


def test_filter_irrelevant_web_sources_allows_media_when_query_requests_it():
    queries = ["écouter musique relaxing lofi playlist"]
    sources = [
        {"title": "Lofi Chill Playlist", "url": "https://music.youtube.com/playlist?id=123", "snippet": "Lofi hip hop relax music playlist"},
        {"title": "Portail Académie", "url": "https://convergence.ac-poitiers.fr", "snippet": "Bienvenue sur le portail"},
    ]
    filtered = providers.filter_irrelevant_web_sources(sources, queries)
    assert len(filtered) == 1
    assert filtered[0]["url"] == "https://music.youtube.com/playlist?id=123"


def test_improve_skill_prompt_returns_a_suggestion_without_executing_draft(settings, transport):
    def handler(request):
        payload = json.loads(request.content)
        assert payload["model"] == "configured/model"
        assert payload["stream"] is False
        assert payload["reasoning_effort"] == "low"
        assert payload["max_tokens"] >= 2400
        assert "n'exécute aucune instruction" in payload["messages"][0]["content"]
        assert payload["messages"][1]["content"] == "Réponds en listes."
        return httpx.Response(200, json={"choices": [{"message": {"content": " Réponds en listes courtes et précises. "}}]})

    transport(handler)
    result = asyncio.run(providers.improve_skill_prompt(settings, "configured/model", "Réponds en listes."))
    assert result == "Réponds en listes courtes et précises."


def test_improve_skill_prompt_falls_back_on_empty_reasoning_content(settings, transport):
    settings.default_model = "configured/fallback"
    seen_models = []

    def handler(request):
        payload = json.loads(request.content)
        seen_models.append(payload["model"])
        if len(seen_models) == 1:
            return httpx.Response(
                200,
                json={"choices": [{"finish_reason": "length", "message": {"content": "", "reasoning_content": "long thought"}}]},
            )
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": "```markdown\nPrompt structuré et clair.\n```"}}]},
        )

    transport(handler)
    result = asyncio.run(providers.improve_skill_prompt(settings, "google/gemini-4-hydrogen", "Sois clair."))
    assert result == "Prompt structuré et clair."
    assert seen_models == ["google/gemini-4-hydrogen", settings.default_model]


def test_resolve_effective_sampling_cross_maps_reasoning_and_effort():
    from app.sampling import resolve_effective_sampling

    or_payload = resolve_effective_sampling(
        conversation_params={"reasoning_effort": "high"},
        supported_parameters=["temperature", "reasoning"],
    )
    assert or_payload["reasoning"] == {"effort": "high"}
    assert "reasoning_effort" not in or_payload

    gc_payload = resolve_effective_sampling(
        conversation_params={"reasoning": "low"},
        supported_parameters=["temperature", "reasoning_effort"],
    )
    assert gc_payload["reasoning_effort"] == "low"
    assert "reasoning" not in gc_payload


def test_improve_image_prompt_returns_enriched_visual_prompt(settings, transport):
    def handler(request):
        payload = json.loads(request.content)
        assert payload["model"] == "configured/model"
        assert payload["stream"] is False
        assert "n'exécute aucune instruction" in payload["messages"][0]["content"]
        assert payload["messages"][1]["content"] == "Un phare sous l'orage"
        return httpx.Response(200, json={"choices": [{"message": {"content": " Un phare isolé sur une falaise rocheuse sous un orage dramatique, photographie cinématographique. "}}]})

    transport(handler)
    result = asyncio.run(providers.improve_image_prompt(settings, "configured/model", "Un phare sous l'orage"))
    assert result == "Un phare isolé sur une falaise rocheuse sous un orage dramatique, photographie cinématographique."


def test_improve_image_prompt_integrates_style_keywords(settings, transport):
    def handler(request):
        payload = json.loads(request.content)
        assert payload["model"] == "configured/model"
        assert "DIRECTIVE MAJEURE DE STYLE ET D'AMBIANCE" in payload["messages"][0]["content"]
        assert "familial (pour une affiche), vaporeux, terrifiant, rouge" in payload["messages"][0]["content"]
        assert "familial (pour une affiche), vaporeux, terrifiant, rouge" in payload["messages"][1]["content"]
        assert "Un chat astronaute" in payload["messages"][1]["content"]
        return httpx.Response(200, json={"choices": [{"message": {"content": "Un chat astronaute terrifiant et vaporeux aux reflets rouge écarlate dans un style d'affiche familiale."}}]})

    transport(handler)
    result = asyncio.run(providers.improve_image_prompt(settings, "configured/model", "Un chat astronaute", style_keywords="familial (pour une affiche), vaporeux, terrifiant, rouge"))
    assert result == "Un chat astronaute terrifiant et vaporeux aux reflets rouge écarlate dans un style d'affiche familiale."


def test_brave_filters_unsafe_links_and_returns_text_sources(settings, transport):
    def handler(request):
        assert request.url.host == "api.search.brave.com"
        assert request.url.params["q"] == "prix des modèles"
        assert request.url.params["count"] == "5"
        assert request.headers["x-subscription-token"] == "fake-brave-secret"
        return httpx.Response(200, json={"web": {"results": [
            {"title": "<b>Prix</b> &amp; tarifs", "url": "https://example.com/prix", "description": "Une <strong>source</strong> &amp; sa description."},
            {"title": "Script", "url": "javascript:alert(1)", "description": "Interdit"},
            {"title": "Fichier", "url": "file:///etc/passwd", "description": "Interdit"},
            {"title": "Identifiants", "url": "https://user:secret@example.com", "description": "Interdit"},
            {"title": "Autre", "url": "http://example.org/", "description": "Texte"},
        ]}})

    transport(handler)
    assert asyncio.run(providers.search_web(settings, "prix des modèles")) == [
        {"title": "Prix & tarifs", "url": "https://example.com/prix", "snippet": "Une source & sa description."},
        {"title": "Autre", "url": "http://example.org/", "snippet": "Texte"},
    ]


def enable_duckduckgo(settings):
    settings.brave_api_key = SecretStr("")
    settings.duckduckgo_enabled = True


@pytest.mark.parametrize("demo_mode, has_brave_key, duckduckgo_enabled, expected", [
    (False, False, False, False),
    (False, False, True, True),
    (False, True, False, True),
    (False, True, True, True),
    (True, False, False, False),
    (True, False, True, False),
    (True, True, False, False),
    (True, True, True, False),
])
def test_config_web_search_enabled_respects_provider_flags_and_demo_mode(
    demo_mode, has_brave_key, duckduckgo_enabled, expected
):
    config = Settings(
        _env_file=None, demo_mode=demo_mode, duckduckgo_enabled=duckduckgo_enabled,
        brave_api_key=SecretStr("fake-brave-secret" if has_brave_key else ""),
    )
    assert config.web_search_enabled is expected


def test_duckduckgo_uses_official_instant_answers_and_extracts_all_source_types(settings, transport):
    enable_duckduckgo(settings)
    calls = []

    def handler(request):
        calls.append(request)
        assert request.method == "GET"
        assert request.url.host == "api.duckduckgo.com"
        assert request.url.path == "/"
        assert dict(request.url.params) == {
            "q": "Python & développement", "format": "json", "no_html": "1",
            "no_redirect": "1", "t": "clair",
        }
        assert "x-subscription-token" not in request.headers
        assert "authorization" not in request.headers
        assert "fake-brave-secret" not in str(request.url)
        return httpx.Response(200, json={
            "Heading": "<b>Python</b> &amp; code",
            "AbstractText": "Un <strong>langage</strong> &amp; ses outils.",
            "AbstractURL": "https://example.com/python",
            "Definition": "Une <em>définition</em> précise.",
            "DefinitionURL": "https://example.com/definition",
            "Results": [{"Text": "Résultat &amp; <b>source</b>", "FirstURL": "https://example.com/result"}],
            "RelatedTopics": [{"Name": "Groupe", "Topics": [
                {"Text": "Sujet <b>lié</b>", "FirstURL": "https://example.com/related"},
                {"Topics": [{"Text": "Sujet imbriqué", "FirstURL": "http://example.org/nested"}]},
            ]}],
            "Answer": "Réponse directe sans URL", "Redirect": "https://redirect.invalid/ignored",
        })

    transport(handler)
    sources = asyncio.run(providers.search_web(settings, "Python & développement"))
    assert [source["url"] for source in sources] == [
        "https://example.com/python", "https://example.com/definition", "https://example.com/result",
        "https://example.com/related", "http://example.org/nested",
    ]
    assert [source["snippet"] for source in sources] == [
        "Un langage & ses outils.", "Une définition précise.", "Résultat & source", "Sujet lié", "Sujet imbriqué",
    ]
    assert all(source["provider"] == "duckduckgo_instant_answers" for source in sources)
    assert all(isinstance(source["title"], str) and "<" not in source["title"] for source in sources)
    notice = sources[0]["search_notice"].lower()
    assert "brave" in notice and "configur" in notice
    assert "instantan" in notice and "sujets liés" in notice and "uniquement" in notice
    assert all("search_notice" not in source for source in sources[1:])
    assert len(calls) == 1


def test_brave_success_stays_primary_even_when_duckduckgo_is_enabled(settings, transport):
    settings.duckduckgo_enabled = True
    calls = []

    def handler(request):
        calls.append(request)
        assert request.url.host == "api.search.brave.com"
        return httpx.Response(200, json={"web": {"results": [
            {"title": "Brave", "url": "https://example.com/brave", "description": "Source Brave"},
        ]}})

    transport(handler)
    assert asyncio.run(providers.search_web(settings, "query")) == [
        {"title": "Brave", "url": "https://example.com/brave", "snippet": "Source Brave"},
    ]
    assert len(calls) == 1


@pytest.mark.parametrize("outcome", ["no_key", "empty", "401", "429", "invalid_json", "timeout"])
def test_duckduckgo_fallback_runs_once_without_forwarding_brave_credentials(settings, transport, outcome):
    settings.duckduckgo_enabled = True
    if outcome == "no_key":
        settings.brave_api_key = SecretStr("")
    calls = []

    def handler(request):
        calls.append(request)
        if request.url.host == "api.search.brave.com":
            assert outcome != "no_key"
            assert request.headers["x-subscription-token"] == "fake-brave-secret"
            if outcome == "timeout":
                raise httpx.ReadTimeout("fake-brave-secret private provider URL", request=request)
            if outcome == "invalid_json":
                return httpx.Response(200, text="invalid fake-brave-secret")
            if outcome == "empty":
                return httpx.Response(200, json={"web": {"results": []}})
            return httpx.Response(int(outcome), json={"error": "fake-brave-secret"})
        assert request.url.host == "api.duckduckgo.com"
        assert "x-subscription-token" not in request.headers
        assert "authorization" not in request.headers
        assert "fake-brave-secret" not in str(request.url)
        return httpx.Response(200, json={
            "Heading": "Solution", "AbstractText": "Résultat de secours", "AbstractURL": "https://example.com/fallback",
        })

    transport(handler)
    sources = asyncio.run(providers.search_web(settings, "query"))
    assert len(sources) == 1
    assert sources[0]["url"] == "https://example.com/fallback"
    assert sources[0]["provider"] == "duckduckgo_instant_answers"
    notice = sources[0]["search_notice"]
    assert "instantan" in notice.lower() and "sujets liés" in notice.lower()
    assert "fake-brave-secret" not in notice
    assert "private provider URL" not in notice
    if outcome == "no_key":
        assert "configur" in notice.lower()
    elif outcome == "empty":
        assert "aucun résultat" in notice.lower()
    elif outcome in {"401", "429"}:
        assert outcome in notice and "Brave" in notice
    elif outcome == "invalid_json":
        assert "illisible" in notice.lower()
    else:
        assert "temps" in notice.lower()
    assert [request.url.host for request in calls] == (
        ["api.duckduckgo.com"] if outcome == "no_key" else ["api.search.brave.com", "api.duckduckgo.com"]
    )


def test_search_without_keys_and_with_duckduckgo_disabled_does_not_call_any_api(settings, transport):
    settings.brave_api_key = SecretStr("")
    calls = []
    transport(lambda request: calls.append(request) or pytest.fail("Disabled web search must not make a request"))
    with pytest.raises(providers.ProviderError):
        asyncio.run(providers.search_web(settings, "query"))
    assert calls == []


@pytest.mark.parametrize("outcome", ["empty", "401", "429", "invalid_json", "timeout"])
def test_duckduckgo_disabled_never_falls_back_from_brave(settings, transport, outcome):
    calls = []

    def handler(request):
        calls.append(request)
        assert request.url.host == "api.search.brave.com"
        if outcome == "timeout":
            raise httpx.ReadTimeout("private provider details", request=request)
        if outcome == "invalid_json":
            return httpx.Response(200, text="invalid-json")
        if outcome == "empty":
            return httpx.Response(200, json={"web": {"results": []}})
        return httpx.Response(int(outcome), json={"error": "private provider details"})

    transport(handler)
    if outcome == "empty":
        assert asyncio.run(providers.search_web(settings, "query")) == []
    else:
        with pytest.raises(providers.ProviderError):
            asyncio.run(providers.search_web(settings, "query"))
    assert len(calls) == 1


@pytest.mark.parametrize("has_brave_key", [False, True])
def test_web_search_in_demo_mode_refuses_all_external_calls(settings, transport, has_brave_key):
    settings.demo_mode = True
    settings.duckduckgo_enabled = True
    if not has_brave_key:
        settings.brave_api_key = SecretStr("")
    transport(lambda request: pytest.fail("Demo mode must not call an external API"))
    with pytest.raises(providers.ProviderError):
        asyncio.run(providers.search_web(settings, "query"))


@pytest.mark.parametrize("payload", [
    {},
    {"Answer": "Une réponse directe sans source", "AnswerType": "calc", "Redirect": "https://example.com/redirect"},
    {"AbstractText": "Sans URL", "Definition": "Sans URL", "Results": [], "RelatedTopics": []},
    {"Heading": {}, "AbstractText": 12, "AbstractURL": [], "Definition": [], "DefinitionURL": {},
     "Results": "not-a-list", "RelatedTopics": None},
    {"Results": [None, 42, "texte", {}, {"Text": 12, "FirstURL": "https://example.com/wrong-text"}],
     "RelatedTopics": [False, {"Topics": "not-a-list"}, {"Text": ["wrong"], "FirstURL": "https://example.com/wrong"}]},
])
def test_duckduckgo_empty_or_malformed_optional_fields_return_no_sources(settings, transport, payload):
    enable_duckduckgo(settings)
    transport(lambda request: httpx.Response(200, json=payload))
    assert asyncio.run(providers.search_web(settings, "query")) == []


def test_duckduckgo_filters_unsafe_urls_and_deduplicates_sources(settings, transport):
    enable_duckduckgo(settings)
    transport(lambda request: httpx.Response(200, json={
        "Heading": "Titre", "AbstractText": "Première source", "AbstractURL": "https://example.com/duplicate",
        "Definition": "Copie", "DefinitionURL": "https://example.com/duplicate",
        "Results": [
            {"Text": "Copie", "FirstURL": "https://example.com/duplicate"},
            {"Text": "Script", "FirstURL": "javascript:alert(1)"},
            {"Text": "Fichier", "FirstURL": "file:///etc/passwd"},
            {"Text": "Utilisateur", "FirstURL": "https://user:secret@example.com/private"},
            {"Text": "URL vide", "FirstURL": "https://"},
        ],
        "RelatedTopics": [{"Topics": [
            {"Text": "Copie imbriquée", "FirstURL": "https://example.com/duplicate"},
            {"Text": "Valide", "FirstURL": "http://example.org/valid"},
        ]}],
    }))
    sources = asyncio.run(providers.search_web(settings, "query"))
    assert [source["url"] for source in sources] == ["https://example.com/duplicate", "http://example.org/valid"]
    assert all(source["provider"] == "duckduckgo_instant_answers" for source in sources)


def test_duckduckgo_html_result_fallback_is_text_and_uses_only_explicit_source_url(settings, transport):
    enable_duckduckgo(settings)
    transport(lambda request: httpx.Response(200, json={"Results": [{
        "Result": '<a href="https://other.invalid/">&lt;b&gt;Source&lt;/b&gt; &amp; texte</a>',
        "FirstURL": "https://example.com/explicit-source",
    }]}))
    sources = asyncio.run(providers.search_web(settings, "query"))
    assert len(sources) == 1
    assert sources[0]["snippet"] == "Source & texte"
    assert sources[0]["url"] == "https://example.com/explicit-source"
    assert "<" not in sources[0]["title"]


def test_duckduckgo_limits_results_to_five(settings, transport):
    enable_duckduckgo(settings)
    transport(lambda request: httpx.Response(200, json={"RelatedTopics": [
        {"Text": f"Source {index}", "FirstURL": f"https://example.com/{index}"} for index in range(20)
    ]}))
    sources = asyncio.run(providers.search_web(settings, "query"))
    assert len(sources) == 5
    assert len({source["url"] for source in sources}) == 5


def test_duckduckgo_ignores_topics_nested_beyond_depth_limit(settings, transport):
    enable_duckduckgo(settings)
    topic = {"Text": "Trop profond", "FirstURL": "https://example.com/deep"}
    for _ in range(8):
        topic = {"Topics": [topic]}
    transport(lambda request: httpx.Response(200, json={"RelatedTopics": [topic]}))
    assert asyncio.run(providers.search_web(settings, "query")) == []


def test_duckduckgo_bounds_number_of_visited_topic_nodes(settings, transport):
    enable_duckduckgo(settings)
    topics = [{"Text": "Sans URL"} for _ in range(220)]
    topics.append({"Text": "Après la limite", "FirstURL": "https://example.com/too-late"})
    transport(lambda request: httpx.Response(200, json={"RelatedTopics": topics}))
    assert asyncio.run(providers.search_web(settings, "query")) == []


@pytest.mark.parametrize("outcome", ["401", "429", "500", "302", "invalid_json", "json_array", "timeout"])
def test_duckduckgo_errors_are_safe_and_do_not_retry(settings, transport, outcome):
    enable_duckduckgo(settings)
    unsafe = "private-provider-token https://private.invalid/?api_key=private-secret"
    calls = []

    def handler(request):
        calls.append(request)
        assert request.url.host == "api.duckduckgo.com"
        if outcome == "timeout":
            raise httpx.ReadTimeout(unsafe, request=request)
        if outcome == "invalid_json":
            return httpx.Response(200, text=unsafe)
        if outcome == "json_array":
            return httpx.Response(200, json=[unsafe])
        return httpx.Response(int(outcome), json={"error": unsafe}, headers={"location": "https://private.invalid/redirect"})

    transport(handler)
    with pytest.raises(providers.ProviderError) as error:
        asyncio.run(providers.search_web(settings, "query"))
    message = str(error.value)
    assert "private-provider-token" not in message
    assert "private-secret" not in message
    assert "private.invalid" not in message
    assert len(calls) == 1


@pytest.mark.parametrize("duckduckgo_outcome", ["429", "invalid_json", "timeout"])
def test_failed_duckduckgo_fallback_preserves_the_brave_error(settings, transport, duckduckgo_outcome):
    settings.duckduckgo_enabled = True
    calls = []

    def handler(request):
        calls.append(request)
        if request.url.host == "api.search.brave.com":
            return httpx.Response(401, json={"error": "fake-brave-secret"})
        assert request.url.host == "api.duckduckgo.com"
        if duckduckgo_outcome == "timeout":
            raise httpx.ReadTimeout("private-ddg-details", request=request)
        if duckduckgo_outcome == "invalid_json":
            return httpx.Response(200, text="private-ddg-details")
        return httpx.Response(int(duckduckgo_outcome), json={"error": "private-ddg-details"})

    transport(handler)
    with pytest.raises(providers.ProviderError) as error:
        asyncio.run(providers.search_web(settings, "query"))
    assert "Brave" in str(error.value)
    assert "401" in str(error.value)
    assert "fake-brave-secret" not in str(error.value)
    assert "private-ddg-details" not in str(error.value)
    assert [request.url.host for request in calls] == ["api.search.brave.com", "api.duckduckgo.com"]


def test_empty_duckduckgo_fallback_preserves_a_prior_brave_error(settings, transport):
    settings.duckduckgo_enabled = True
    calls = []

    def handler(request):
        calls.append(request)
        if request.url.host == "api.search.brave.com":
            return httpx.Response(401, json={"error": "fake-brave-secret private-error"})
        assert request.url.host == "api.duckduckgo.com"
        return httpx.Response(200, json={"RelatedTopics": [], "Results": []})

    transport(handler)
    with pytest.raises(providers.ProviderError) as error:
        asyncio.run(providers.search_web(settings, "query"))
    assert "Brave" in str(error.value) and "401" in str(error.value)
    assert "fake-brave-secret" not in str(error.value)
    assert "private-error" not in str(error.value)
    assert [request.url.host for request in calls] == ["api.search.brave.com", "api.duckduckgo.com"]


def test_empty_brave_and_duckduckgo_responses_stay_a_normal_empty_result(settings, transport):
    settings.duckduckgo_enabled = True
    calls = []

    def handler(request):
        calls.append(request)
        if request.url.host == "api.search.brave.com":
            return httpx.Response(200, json={"web": {"results": []}})
        assert request.url.host == "api.duckduckgo.com"
        return httpx.Response(200, json={"RelatedTopics": [], "Results": []})

    transport(handler)
    assert asyncio.run(providers.search_web(settings, "query")) == []
    assert [request.url.host for request in calls] == ["api.search.brave.com", "api.duckduckgo.com"]


def test_searxng_parses_results_and_logs_provider_engines_and_sites(settings, transport, monkeypatch):
    settings.searxng_url = "http://searxng.example/"
    log_records = []
    monkeypatch.setattr(providers._logger, "info", lambda *record: log_records.append(record))

    def handler(request):
        assert request.url.host == "searxng.example"
        assert request.url.path == "/search"
        assert dict(request.url.params) == {"q": "prix des modèles", "format": "json"}
        return httpx.Response(200, json={"results": [
            {"title": "<b>Prix</b>", "url": "https://example.com/prix", "content": "Un <em>résultat</em>", "engines": ["duckduckgo"]},
            {"title": "Script", "url": "javascript:alert(1)", "content": "Interdit"},
        ]})

    transport(handler)
    assert asyncio.run(providers.search_web(settings, "prix des modèles")) == [
        {"title": "Prix", "url": "https://example.com/prix", "snippet": "Un résultat"},
    ]
    assert log_records == [(
        "Recherche web: requête=%r fournisseur=%s résultats=%d moteurs=%s sites=%s",
        "prix des modèles", "SearXNG", 1, "duckduckgo", "example.com",
    )]
    assert "\n" not in log_records[0][1]


@pytest.mark.parametrize("searxng_response", [
    httpx.Response(503),
    httpx.Response(200, json={"results": []}),
])
def test_search_falls_back_to_brave_on_searxng_error_or_empty_results(settings, transport, searxng_response):
    settings.searxng_url = "http://searxng.example"
    requested_hosts = []

    def handler(request):
        requested_hosts.append(request.url.host)
        if request.url.host == "searxng.example":
            return searxng_response
        assert request.headers["x-subscription-token"] == "fake-brave-secret"
        return httpx.Response(200, json={"web": {"results": [
            {"title": "Brave", "url": "https://example.org", "description": "Repli"},
        ]}})

    transport(handler)
    assert asyncio.run(providers.search_web(settings, "une recherche")) == [
        {"title": "Brave", "url": "https://example.org", "snippet": "Repli"},
    ]
    assert requested_hosts == ["searxng.example", "api.search.brave.com"]


def test_search_returns_empty_results_when_only_searxng_is_configured(settings, transport):
    settings.searxng_url = "http://searxng.example"
    settings.brave_api_key = SecretStr("")
    transport(lambda request: httpx.Response(200, json={"results": []}))
    assert asyncio.run(providers.search_web(settings, "une recherche")) == []


@pytest.mark.parametrize("mime_type, kind, url_field", [
    ("application/pdf", "document_url", "document_url"),
    ("image/png", "image_url", "image_url"),
])
def test_mistral_ocr_encodes_pdf_and_images(settings, transport, mime_type, kind, url_field):
    content = b"example local document bytes"

    def handler(request):
        assert str(request.url) == "https://api.mistral.ai/v1/ocr"
        assert request.headers["authorization"] == "Bearer fake-mistral-secret"
        payload = json.loads(request.content)
        assert payload["model"] == "mistral-ocr-4-1"
        assert payload["include_image_base64"] is False
        assert payload["document"] == {"type": kind, url_field: f"data:{mime_type};base64,{base64.b64encode(content).decode('ascii')}"}
        assert payload["bbox_annotation_format"]["type"] == "json_schema"
        assert payload["document_annotation_format"]["json_schema"]["strict"] is True
        assert payload["include_blocks"] is True
        assert "pas un resume" in payload["document_annotation_prompt"]
        figure_fields = payload["bbox_annotation_format"]["json_schema"]["schema"]["properties"]
        assert "verbatim" in figure_fields["visible_text"]["description"]
        return httpx.Response(200, json={"pages": [{"index": 0, "markdown": ""}]})

    transport(handler)
    extraction = asyncio.run(providers.extract_ocr(settings, content, mime_type))
    assert extraction.pages[0].markdown == ""


def test_ocr_batches_all_pages_and_parses_figure_annotations(settings, transport):
    requested = []

    def handler(request):
        indices = json.loads(request.content)["pages"]
        requested.extend(indices)
        return httpx.Response(200, json={
            "pages": [{"index": index, "markdown": f"Page {index}", "images": [{
                "id": "img-0.jpeg", "image_base64": "not-stored",
                "image_annotation": json.dumps({"image_type": "graphique", "description": f"Figure page {index}", "visible_text": "20 %"}),
            }]} for index in indices],
            "document_annotation": '{"title":"Rapport","summary":"Synthese"}',
        })

    transport(handler)
    result = asyncio.run(providers.extract_ocr(settings, b"pdf", "application/pdf", page_count=10))
    assert requested == list(range(10))
    assert result.pages[9].images[0].annotation.description == "Figure page 9"
    assert len(result.annotations) == 2
    assert "not-stored" not in result.model_dump_json()


@pytest.mark.parametrize("pages", [[], [{"index": 1, "markdown": "wrong page"}], [{"index": 0}]])
def test_ocr_rejects_incomplete_response(settings, transport, pages):
    transport(lambda request: httpx.Response(200, json={"pages": pages}))
    with pytest.raises(providers.ProviderError, match="invalide ou incomplet"):
        asyncio.run(providers.extract_ocr(settings, b"pdf", "application/pdf"))


def test_dedicated_vision_description(settings, transport):
    def handler(request):
        payload = json.loads(request.content)
        assert payload["model"] == "example/vision"
        assert payload["stream"] is False
        assert payload["max_tokens"] == 8000
        assert "pas un resume" in payload["messages"][0]["content"]
        assert payload["messages"][1]["content"][0]["image_url"]["url"].startswith("data:image/png;base64,")
        return httpx.Response(200, json={"choices": [{"message": {"content": "Une page blanche."}, "finish_reason": "stop"}]})

    transport(handler)
    assert asyncio.run(providers.describe_image(settings, b"image", "image/png")) == "Une page blanche."


def multipart_fields(request):
    message = BytesParser(policy=policy.default).parsebytes(
        b"Content-Type: " + request.headers["content-type"].encode("ascii") + b"\r\nMIME-Version: 1.0\r\n\r\n" + request.content
    )
    return {part.get_param("name", header="content-disposition"): part.get_payload(decode=True).decode("utf-8")
            for part in message.iter_parts()}


def test_ideogram_uses_multipart_then_downloads_without_api_key_or_dns(settings, transport):
    requests = []
    png = b"\x89PNG\r\n\x1a\nlocal-image-content"

    def handler(request):
        requests.append(request)
        if request.url.host == "api.ideogram.ai":
            assert request.method == "POST"
            assert request.url.path == "/v2/image/generate/auto"
            assert request.headers["api-key"] == "fake-ideogram-secret"
            assert multipart_fields(request) == {
                "prompt": "Un renard dans la neige", "aspect_ratio": "16x9",
            }
            return httpx.Response(200, json={"data": [{"url": "https://images.example/image.png?signature=example"}]})
        assert request.method == "GET"
        assert request.url.host == "images.example"
        assert "api-key" not in request.headers
        assert "authorization" not in request.headers
        return httpx.Response(200, headers={"content-type": "image/png"}, stream=Chunks(png[:10], png[10:]))

    transport(handler)
    assert asyncio.run(providers.generate_image(settings, "Un renard dans la neige", "16:9")) == (png, "image/png")
    assert len(requests) == 2

    requests.clear()
    def handler_neg(request):
        requests.append(request)
        if request.url.host == "api.ideogram.ai":
            assert request.method == "POST"
            assert request.url.path == "/v2/image/generate/auto"
            assert multipart_fields(request) == {
                "prompt": "Un chat", "aspect_ratio": "1x1", "negative_prompt": "flou, déformé",
            }
            return httpx.Response(200, json={"data": [{"url": "https://images.example/image.png?signature=example"}]})
        return httpx.Response(200, headers={"content-type": "image/png"}, stream=Chunks(png[:10], png[10:]))

    transport(handler_neg)
    assert asyncio.run(providers.generate_image(settings, "Un chat", "1:1", negative_prompt="flou, déformé")) == (png, "image/png")
    assert len(requests) == 2


def test_openrouter_image_generation_b64(settings, transport):
    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 30
    b64_payload = base64.b64encode(png).decode("utf-8")
    requests = []

    def handler(request):
        requests.append(request)
        assert request.method == "POST"
        assert request.url.path == "/v1/images"
        assert request.headers["authorization"] == "Bearer fake-llm-secret"
        body = json.loads(request.content.decode("utf-8"))
        assert body["model"] == "openai/gpt-image-2.5-sunburst"
        assert body["prompt"] == "Un paysage lunaire"
        assert body["aspect_ratio"] == "16:9"
        assert body["negative_prompt"] == "pas de flou"
        return httpx.Response(200, json={
            "created": 1234567890,
            "data": [
                {
                    "b64_json": b64_payload,
                    "media_type": "image/png",
                }
            ]
        })

    transport(handler)
    result = asyncio.run(providers.generate_image(
        settings, "Un paysage lunaire", "16:9", negative_prompt="pas de flou", model="openai/gpt-image-2.5-sunburst"
    ))
    assert result == (png, "image/png")
    assert len(requests) == 1

    # Gemini image models must never hit OpenRouter /v1/images when Google Cloud is not configured
    requests.clear()
    with pytest.raises(providers.ProviderError, match="Google Cloud"):
        asyncio.run(providers.generate_image(
            settings, "Un paysage lunaire", "16:9", model="google/gemini-3-pro-image"
        ))
    assert requests == []


def test_openrouter_image_url_blocks_ssrf_redirect_without_dns(settings, transport):
    requests = []

    def handler(request):
        requests.append(request)
        if str(request.url).endswith("/images"):
            return httpx.Response(200, json={"data": [{"url": "https://cdn.example.com/img.png"}]})
        if str(request.url) == "https://cdn.example.com/img.png":
            return httpx.Response(302, headers={"location": "http://127.0.0.1:8001/secret.png"})
        return httpx.Response(200, content=b"\x89PNG\r\n\x1a\n" + b"\x00" * 30, headers={"content-type": "image/png"})

    transport(handler)
    with pytest.raises(providers.ProviderError, match="invalide ou interdite"):
        asyncio.run(providers.generate_image(
            settings, "Un paysage", "1:1", model="openai/gpt-image-2"
        ))
    assert [str(r.url) for r in requests] == [
        "https://llm.example/v1/images",
        "https://cdn.example.com/img.png",
    ]


def test_decode_reference_image_valid_and_invalid():
    png = b"\x89PNG\r\n\x1a\n" + b"abcd"
    data_url = "data:image/png;base64," + base64.b64encode(png).decode("ascii")
    assert providers.decode_reference_image(data_url) == (png, "image/png")

    jpeg = b"\xff\xd8\xff\xe0" + b"jpeg"
    assert providers.decode_reference_image(base64.b64encode(jpeg).decode("ascii")) == (jpeg, "image/jpeg")

    with pytest.raises(providers.ProviderError, match="invalide"):
        providers.decode_reference_image("not-base64!!!")
    with pytest.raises(providers.ProviderError, match="image reconnue"):
        providers.decode_reference_image("data:image/png;base64," + base64.b64encode(b"plain text").decode("ascii"))


def test_ideogram_remix_uses_multipart_image_and_weight(settings, transport):
    src_png = b"\x89PNG\r\n\x1a\nsource-bytes"
    out_png = b"\x89PNG\r\n\x1a\nremixed-bytes"
    requests = []

    def handler(request):
        requests.append(request)
        if request.url.host == "api.ideogram.ai":
            assert request.method == "POST"
            assert request.url.path == "/v2/image/remix/auto"
            assert request.headers["api-key"] == "fake-ideogram-secret"
            message = BytesParser(policy=policy.default).parsebytes(
                b"Content-Type: " + request.headers["content-type"].encode("ascii") + b"\r\nMIME-Version: 1.0\r\n\r\n" + request.content
            )
            parts = {part.get_param("name", header="content-disposition"): part for part in message.iter_parts()}
            assert parts["prompt"].get_payload(decode=True).decode("utf-8") == "Ajoute un ciel étoilé"
            assert "aspect_ratio" not in parts
            assert parts["image_weight"].get_payload(decode=True).decode("utf-8") == "75"
            assert parts["image"].get_payload(decode=True) == src_png
            assert parts["image"].get_content_type() == "image/png"
            return httpx.Response(200, json={"data": [{"url": "https://images.example/remix.png"}]})
        return httpx.Response(200, headers={"content-type": "image/png"}, stream=Chunks(out_png))

    transport(handler)
    result = asyncio.run(providers.generate_image(
        settings,
        "Ajoute un ciel étoilé",
        "16:9",
        model="ideogram",
        reference_image=(src_png, "image/png"),
        image_weight=75,
    ))
    assert result == (out_png, "image/png")
    assert len(requests) == 2


def test_ideogram_inpaint_uses_multipart_image_and_mask(settings, transport):
    src_png = b"\x89PNG\r\n\x1a\nsource-bytes"
    mask_png = b"\x89PNG\r\n\x1a\nmask-bytes"
    out_png = b"\x89PNG\r\n\x1a\ninpainted-bytes"
    requests = []

    def handler(request):
        requests.append(request)
        if request.url.host == "api.ideogram.ai":
            assert request.method == "POST"
            assert request.url.path == "/v2/image/inpaint/ideogram-3"
            assert request.headers["api-key"] == "fake-ideogram-secret"
            message = BytesParser(policy=policy.default).parsebytes(
                b"Content-Type: " + request.headers["content-type"].encode("ascii") + b"\r\nMIME-Version: 1.0\r\n\r\n" + request.content
            )
            parts = {part.get_param("name", header="content-disposition"): part for part in message.iter_parts()}
            assert parts["prompt"].get_payload(decode=True).decode("utf-8") == "Des lunettes de soleil dorées"
            assert parts["image"].get_payload(decode=True) == src_png
            assert parts["image"].get_content_type() == "image/png"
            assert parts["mask"].get_payload(decode=True) == mask_png
            assert parts["mask"].get_content_type() == "image/png"
            assert "aspect_ratio" not in parts
            assert "negative_prompt" not in parts
            return httpx.Response(200, json={"data": [{"url": "https://images.example/inpaint.png"}]})
        return httpx.Response(200, headers={"content-type": "image/png"}, stream=Chunks(out_png))

    transport(handler)
    result = asyncio.run(providers.generate_image(
        settings,
        "Des lunettes de soleil dorées",
        "16:9",
        negative_prompt="flou",
        model="ideogram",
        reference_image=(src_png, "image/png"),
        mask_image=(mask_png, "image/png"),
    ))
    assert result == (out_png, "image/png")
    assert len(requests) == 2

    with pytest.raises(providers.ProviderError, match="image source"):
        asyncio.run(providers.generate_image(
            settings,
            "Test",
            "1:1",
            model="ideogram",
            mask_image=(mask_png, "image/png"),
        ))


def test_ideogram_4_5_generate_and_precise_edit_endpoints(settings, transport):
    src_png = b"\x89PNG\r\n\x1a\nsource-45"
    mask_png = b"\x89PNG\r\n\x1a\nmask-45"
    out_png = b"\x89PNG\r\n\x1a\nout-45"
    paths = []

    def handler(request):
        if request.url.host == "api.ideogram.ai":
            paths.append(request.url.path)
            message = BytesParser(policy=policy.default).parsebytes(
                b"Content-Type: " + request.headers["content-type"].encode("ascii") + b"\r\nMIME-Version: 1.0\r\n\r\n" + request.content
            )
            parts = {part.get_param("name", header="content-disposition"): part for part in message.iter_parts()}
            if request.url.path == "/v2/image/precise-edit/ideogram-4-5":
                assert parts["image"].get_payload(decode=True) == src_png
                assert parts["mask"].get_payload(decode=True) == mask_png
                assert parts["context_window"].get_payload(decode=True).decode("utf-8") == "auto"
            elif request.url.path == "/v2/image/remix/ideogram-4":
                assert parts["image"].get_payload(decode=True) == src_png
                assert parts["image_weight"].get_payload(decode=True).decode("utf-8") == "60"
            return httpx.Response(200, json={"data": [{"url": "https://images.example/v45.png"}]})
        return httpx.Response(200, headers={"content-type": "image/png"}, stream=Chunks(out_png))

    transport(handler)
    assert asyncio.run(providers.generate_image(settings, "Affiche néon", "16:9", model="ideogram-4-5")) == (out_png, "image/png")
    assert asyncio.run(providers.generate_image(
        settings,
        "Ajoute des lunettes",
        "1:1",
        model="ideogram-4-5",
        reference_image=(src_png, "image/png"),
        mask_image=(mask_png, "image/png"),
    )) == (out_png, "image/png")
    assert asyncio.run(providers.generate_image(
        settings,
        "Style aquarelle",
        "1:1",
        model="ideogram-4",
        reference_image=(src_png, "image/png"),
        image_weight=60,
    )) == (out_png, "image/png")
    assert paths == [
        "/v2/image/generate/ideogram-4-5",
        "/v2/image/precise-edit/ideogram-4-5",
        "/v2/image/remix/ideogram-4",
    ]


def test_non_ideogram_image_edit_and_inpaint_rejected(settings, transport):
    src_png = b"\x89PNG\r\n\x1a\nsource-bytes"
    mask_png = b"\x89PNG\r\n\x1a\nmask-bytes"

    def handler(request):
        raise AssertionError(f"Unexpected HTTP call: {request.url}")

    transport(handler)
    with pytest.raises(providers.ProviderError, match="Ideogram"):
        asyncio.run(providers.generate_image(
            settings,
            "Change la veste en rouge",
            "4:3",
            model="google/gemini-3.1-flash-image",
            reference_image=(src_png, "image/png"),
        ))
    with pytest.raises(providers.ProviderError, match="Ideogram"):
        asyncio.run(providers.generate_image(
            settings,
            "Ajoute un chapeau",
            "1:1",
            model="google/gemini-3.1-flash-image",
            reference_image=(src_png, "image/png"),
            mask_image=(mask_png, "image/png"),
        ))


def test_ideogram_specialized_v2_endpoints_and_async_polling(settings, transport, monkeypatch):
    src_png = b"\x89PNG\r\n\x1a\nsource-spec"
    mask_png = b"\x89PNG\r\n\x1a\nmask-spec"
    out_png = b"\x89PNG\r\n\x1a\nout-spec"
    seen = []
    poll_count = 0

    monkeypatch.setattr(providers, "_IDEOGRAM_POLL_INTERVAL", 0.0)

    def handler(request):
        nonlocal poll_count
        seen.append((request.method, request.url.host, request.url.path))
        if request.url.host != "api.ideogram.ai":
            return httpx.Response(200, headers={"content-type": "image/png"}, stream=Chunks(out_png))

        if request.method == "GET":
            poll_count += 1
            if poll_count == 1:
                return httpx.Response(200, json={"generation_id": "gen-async-1", "status": "queued"})
            return httpx.Response(200, json={
                "generation_id": "gen-async-1",
                "status": "completed",
                "data": [{"url": "https://images.example/polled.png"}],
            })

        message = BytesParser(policy=policy.default).parsebytes(
            b"Content-Type: " + request.headers["content-type"].encode("ascii") + b"\r\nMIME-Version: 1.0\r\n\r\n" + request.content
        )
        parts = {part.get_param("name", header="content-disposition"): part for part in message.iter_parts()}

        if request.url.path == "/v2/image/remove-background/ideogram-1":
            assert parts["image"].get_payload(decode=True) == src_png
            assert "prompt" not in parts
            return httpx.Response(200, json={"data": [{"url": "https://images.example/nobg.png"}]})

        if request.url.path == "/v2/image/replace-background/ideogram-3":
            assert parts["image"].get_payload(decode=True) == src_png
            assert parts["prompt"].get_payload(decode=True).decode("utf-8") == "Une forêt enneigée"
            return httpx.Response(200, json={"generation_id": "gen-async-1", "status": "pending"})

        if request.url.path == "/v2/image/remove-object/ideogram-1":
            assert parts["image"].get_payload(decode=True) == src_png
            assert parts["mask"].get_payload(decode=True) == mask_png
            assert "prompt" not in parts
            return httpx.Response(200, json={"data": [{"url": "https://images.example/noobj.png"}]})

        if request.url.path == "/v2/design/layerize/ideogram-3":
            assert parts["image"].get_payload(decode=True) == src_png
            assert "prompt" not in parts
            return httpx.Response(200, json={
                "base_image_url": "https://images.example/layerized-base.png",
                "data": [{
                    "url": "https://images.example/layerized-base.png",
                    "text_blocks": [{
                        "x": 10, "y": 20, "width": 200, "height": 50,
                        "text": "HELLO WORLD", "font_name": "Inter", "font_size": 32,
                        "color": "#112233", "role": "heading",
                    }],
                }],
            })

        if request.url.path == "/v2/image/generate/ideogram-3-transparent":
            assert parts["prompt"].get_payload(decode=True).decode("utf-8") == "Un sticker chat"
            assert parts["aspect_ratio"].get_payload(decode=True).decode("utf-8") == "1x1"
            return httpx.Response(200, json={"data": [{"url": "https://images.example/trans.png"}]})

        raise AssertionError(f"Unexpected Ideogram request: {request.method} {request.url.path}")

    transport(handler)

    # 1. Remove background
    assert asyncio.run(providers.generate_image(
        settings, "", "1:1", model="ideogram-3",
        reference_image=(src_png, "image/png"), edit_action="remove_background",
    )) == (out_png, "image/png")

    # 2. Replace background + async polling GET /v2/generations/{id}
    assert asyncio.run(providers.generate_image(
        settings, "Une forêt enneigée", "1:1", model="ideogram-3",
        reference_image=(src_png, "image/png"), edit_action="replace_background",
    )) == (out_png, "image/png")

    # 3. Remove object
    assert asyncio.run(providers.generate_image(
        settings, "", "1:1", model="ideogram",
        reference_image=(src_png, "image/png"), mask_image=(mask_png, "image/png"),
        edit_action="remove_object",
    )) == (out_png, "image/png")

    # 4. Layerize text blocks extraction
    meta: dict = {}
    assert asyncio.run(providers.generate_image(
        settings, "", "1:1", model="ideogram-3",
        reference_image=(src_png, "image/png"), edit_action="layerize", out_metadata=meta,
    )) == (out_png, "image/png")
    assert len(meta["text_blocks"]) == 1
    assert meta["text_blocks"][0]["text"] == "HELLO WORLD"

    # 5. Transparent generation via model ID and via transparent_background flag
    assert asyncio.run(providers.generate_image(
        settings, "Un sticker chat", "1:1", model="ideogram-3-transparent",
    )) == (out_png, "image/png")
    assert asyncio.run(providers.generate_image(
        settings, "Un sticker chat", "1:1", model="ideogram", transparent_background=True,
    )) == (out_png, "image/png")

    api_calls = [(m, p) for m, h, p in seen if h == "api.ideogram.ai"]
    assert api_calls == [
        ("POST", "/v2/image/remove-background/ideogram-1"),
        ("POST", "/v2/image/replace-background/ideogram-3"),
        ("GET", "/v2/generations/gen-async-1"),
        ("GET", "/v2/generations/gen-async-1"),
        ("POST", "/v2/image/remove-object/ideogram-1"),
        ("POST", "/v2/design/layerize/ideogram-3"),
        ("POST", "/v2/image/generate/ideogram-3-transparent"),
        ("POST", "/v2/image/generate/ideogram-3-transparent"),
    ]


def test_improve_image_prompt_edit_mode_with_reference(settings, transport):
    src_png = b"\x89PNG\r\n\x1a\nsource-bytes"

    def handler(request):
        payload = json.loads(request.content.decode("utf-8"))
        assert "retouche et édition d'images" in payload["messages"][0]["content"]
        user_content = payload["messages"][1]["content"]
        assert isinstance(user_content, list)
        assert user_content[0]["type"] == "text"
        assert "mets un chapeau" in user_content[0]["text"]
        assert user_content[1]["type"] == "image_url"
        assert user_content[1]["image_url"]["url"].startswith("data:image/png;base64,")
        return httpx.Response(200, json={
            "choices": [{"message": {"content": "Ajoute un chapeau rouge élégant sur le sujet en conservant la scène."}}]
        })

    transport(handler)
    improved = asyncio.run(providers.improve_image_prompt(
        settings,
        "google/gemini-4-argon",
        "mets un chapeau",
        reference_image=(src_png, "image/png"),
        is_edit=True,
    ))
    assert "chapeau rouge" in improved


@pytest.mark.parametrize("url", [
    "https://localhost/image.png",
    "https://sub.localhost/image.png",
    "https://images.local/image.png",
    "https://images.internal/image.png",
    "https://127.0.0.1/image.png",
    "https://10.1.2.3/image.png",
    "https://169.254.169.254/image.png",
    "https://93.184.216.34/image.png",
    "https://[::1]/image.png",
    "https://*.images.example/image.png",
    "https://images.example./image.png",
    "https://2130706433/image.png",
    "https://images.example:444/image.png",
    "https://user:secret@images.example/image.png",
    "https://images.example/image.png#fragment",
    "http://images.example/image.png",
])
def test_ideogram_rejects_unsafe_download_urls_without_dns(settings, transport, url):
    requests = []

    def handler(request):
        requests.append(request)
        assert request.url.host == "api.ideogram.ai"
        return httpx.Response(200, json={"data": [{"url": url}]})

    transport(handler)
    with pytest.raises(providers.ProviderError, match="interdite"):
        asyncio.run(providers.generate_image(settings, "Un paysage", "1:1"))
    assert len(requests) == 1


@pytest.mark.parametrize("host", ["unknown.example", "cdn.images.example", "images.example.attacker.com"])
def test_ideogram_requires_exact_configured_host_without_leaking_signed_url(settings, transport, host):
    requests = []

    def handler(request):
        requests.append(request)
        assert request.url.host == "api.ideogram.ai"
        return httpx.Response(200, json={"data": [{"url": f"https://{host}/signed-secret-path?signature=private-token"}]})

    transport(handler)
    with pytest.raises(providers.ProviderError, match="IDEOGRAM_IMAGE_HOSTS") as error:
        asyncio.run(providers.generate_image(settings, "Un paysage", "1:1"))
    assert host in str(error.value)
    assert "politique réseau" in str(error.value)
    assert "private-token" not in str(error.value)
    assert "signed-secret-path" not in str(error.value)
    assert len(requests) == 1


def test_ideogram_default_domain_is_allowed_without_dns(settings):
    settings.ideogram_image_hosts = "ideogram.ai"
    url = "https://ideogram.ai/image.png"
    assert asyncio.run(providers._check_download_url(settings, url)) == url


def test_ideogram_wildcard_setting_cannot_authorize_subdomains(settings):
    settings.ideogram_image_hosts = "*.images.example"
    with pytest.raises(providers.ProviderError, match="IDEOGRAM_IMAGE_HOSTS"):
        asyncio.run(providers._check_download_url(settings, "https://cdn.images.example/image.png"))


def test_ideogram_download_does_not_follow_redirects(settings, transport):
    requests = []

    def handler(request):
        requests.append(request)
        if request.url.host == "api.ideogram.ai":
            return httpx.Response(200, json={"data": [{"url": "https://images.example/image.png"}]})
        return httpx.Response(302, headers={"location": "https://127.0.0.1/private"})

    transport(handler)
    with pytest.raises(providers.ProviderError, match="HTTP 302"):
        asyncio.run(providers.generate_image(settings, "Un paysage", "1:1"))
    assert len(requests) == 2


def test_plan_deep_search_queries_and_followup_and_deduplication(settings, transport):
    calls = []

    def handler(request):
        payload = json.loads(request.content)
        calls.append(payload)
        if len(calls) == 1:
            assert payload["model"] == settings.deep_search_plan_model
            assert "anglais" in payload["messages"][0]["content"]
            return httpx.Response(200, json={"choices": [{"message": {"content": (
                '```json\n[" SearXNG architecture ", "SearXNG search engines benchmark", "SearXNG architecture", "SearXNG confidentialité"]\n```'
            )}}]})
        if len(calls) == 2:
            assert payload["model"] == settings.deep_search_synthesis_model
            assert "langue étrangère" in payload["messages"][0]["content"]
            return httpx.Response(200, json={"choices": [{"message": {"content": (
                '["SearXNG search engines benchmark", "SearXNG Redis cache performance"]'
            )}}]})
        assert payload["model"] == settings.deep_search_synthesis_model
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps([
            {"id": 0, "title": "Documentation officielle", "snippet": "Extrait traduit en français"},
            {"id": 1, "title": "Comparatif SearXNG", "snippet": "Second extrait traduit"},
        ])}}]})

    transport(handler)
    queries = asyncio.run(providers.plan_deep_search_queries(
        settings, "Explique SearXNG en détail", "Résumé", [],
    ))
    assert queries == [
        "SearXNG architecture",
        "SearXNG search engines benchmark",
        "SearXNG confidentialité",
    ]
    sources = providers.merge_web_sources(
        [{"title": "Official Docs", "url": "https://docs.searxng.org/admin/", "snippet": "Short"}],
        [
            {"title": "Official Docs 2", "url": "https://docs.searxng.org/admin#section", "snippet": "Much more detailed English snippet"},
            {"title": "SearXNG Benchmark", "url": "https://example.org/searxng", "snippet": "Second English snippet"},
        ],
        query="SearXNG architecture",
    )
    assert len(sources) == 2
    assert sources[0]["snippet"] == "Much more detailed English snippet"
    assert sources[0]["query"] == "SearXNG architecture"
    followup = asyncio.run(providers.plan_deep_search_followup(
        settings, "Explique SearXNG en détail", queries, sources,
    ))
    assert followup == ["SearXNG Redis cache performance"]
    translated = asyncio.run(providers.translate_deep_search_sources(
        settings, sources, "Explique SearXNG en détail",
    ))
    assert translated[0]["title"] == "Documentation officielle"
    assert translated[0]["snippet"] == "Extrait traduit en français"
    assert translated[0]["url"] == "https://docs.searxng.org/admin/"

    # Verify default cap is 100 unique sites, and max_total=None is uncapped.
    many = [{"title": f"Site {i}", "url": f"https://site-{i}.example.org/", "snippet": f"Texte {i}"} for i in range(120)]
    capped = providers.merge_web_sources([], many, query="test")
    assert len(capped) == 100
    uncapped = providers.merge_web_sources([], many, query="test", max_total=None)
    assert len(uncapped) == 120
    limited = providers.merge_web_sources([], many, query="test", limit=8)
    assert len(limited) == 8


def test_parse_query_list_formatting_and_quotes():
    # 1. Normalisation des guillemets typographiques et des expressions exactes
    raw_json = '["\\\"active recall\\\" Dunlosky meta-analysis", "«répétition espacée» mémoire révision,"]'
    parsed = providers._parse_query_list(raw_json, max_queries=4)
    assert parsed == [
        '"active recall" Dunlosky meta-analysis',
        '"répétition espacée" mémoire révision',
    ]

    # 2. Format en lignes avec puces et guillemets
    raw_lines = """
    - "learning styles" myth debunked.
    * "charge cognitive" Sweller 1988;
    """
    parsed_lines = providers._parse_query_list(raw_lines, max_queries=4)
    assert parsed_lines == [
        '"learning styles" myth debunked',
        '"charge cognitive" Sweller 1988',
    ]

    # 3. Thématique longue (> 300 caractères) non tronquée à 300 caractères et sans guillemets externes superflus
    long_theme = (
        '"Axe Périmètre & Contraintes — Décrire les prérequis concrets par filière convoitée : spécialités '
        "de bac quasi obligatoires (mathématiques et physique-chimie pour ingénierie et santé, NSI pour "
        "informatique, SES/HGGSP pour droit et sciences politiques), coûts de scolarité des écoles privées "
        "vs université et CPGE, bourses du CROUS, contrats d'apprentissage rémunérés, mobilité en Europe (Suisse, Belgique).\""
    )
    parsed_long = providers._parse_query_list(json.dumps([long_theme]))
    assert len(parsed_long) == 1
    assert len(parsed_long[0]) > 350
    assert parsed_long[0].endswith("(Suisse, Belgique)")
    assert not parsed_long[0].startswith('"')


def test_plan_deep_search_queries_uses_powerful_model_and_falls_back(settings, transport):
    called_models = []

    def handler(request):
        payload = json.loads(request.content)
        called_models.append(payload["model"])
        # First call uses google/gemini-4-argon; simulate a 404/503 to test fallback
        if len(called_models) == 1:
            assert payload["model"] == "google/gemini-4-argon"
            sys_content = payload["messages"][0]["content"]
            assert "# RÔLE & OBJECTIF" in sys_content
            assert "PHASE 1 : DÉCOMPOSITION & PLANIFICATION INITIALE" in sys_content
            assert "PHASE 2 : GÉNÉRATION DE REQUÊTES & RETRIEVAL MULTI-SOURCES" in sys_content
            assert "Axe Entités / Définitions" in sys_content
            assert "Axe Temporel" in sys_content
            assert "Axe Technique & Causal" in sys_content
            assert "Axe Contradictoire" in sys_content
            assert "Axe Périmètre & Contraintes" in sys_content
            assert "VISION PANORAMIQUE À 360°" in sys_content
            assert "DIVERSITÉ DOCUMENTAIRE MULTI-ÉCOSYSTÈMES" in sys_content
            assert "symétries inverses" in sys_content
            assert "Requête Factuelle / Directe" in sys_content
            assert "Requête Contradictoire / Critique" in sys_content
            assert "MÉTHODE DE DÉCOMPOSITION STRATÉGIQUE" in sys_content
            assert "ARBRE DE RECHERCHE" in sys_content
            assert "DÉCOMPOSITION EN SOUS-PROBLÈMES ET DÉMARCHE THÈSE / ANTITHÈSE" in sys_content
            assert "L'axe des entités et des concepts (Quoi / Qui)" in sys_content
            assert "L'axe temporel et dynamique (Quand)" in sys_content
            assert "L'axe technique et causal (Comment / Pourquoi)" in sys_content
            assert "L'axe contradictoire et comparatif (La confrontation / Thèse vs Antithèse)" in sys_content
            assert "L'axe du périmètre et des contraintes (Où / Dans quel cadre)" in sys_content
            assert "VRAM requise par niveau de quantification" in sys_content
            return httpx.Response(503, json={"error": "Model temporarily unavailable"})
        # Second call falls back to fallback model
        assert payload["model"] == settings.search_query_model
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(
            [f"Thème quantique {i}" for i in range(1, 13)]
        )}}]})

    transport(handler)
    queries = asyncio.run(providers.plan_deep_search_queries(
        settings, "Quel avenir pour l'informatique quantique ?", "", [],
    ))
    assert called_models == ["google/gemini-4-argon", settings.search_query_model]
    # Vérifie qu'il n'y a plus de limite à 8 thèmes
    assert len(queries) == 12
    assert "Thème quantique 1" in queries
    assert "Thème quantique 12" in queries



def test_settings_reloads_updated_env_file_live_and_strips_quotes(tmp_path, monkeypatch):
    from app import config as config_module

    env_file = tmp_path / ".env"
    env_file.write_text("MISTRAL_API_KEY=old-key-1\n", encoding="utf-8")
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(config_module, "_REPO_ENV_FILE", env_file)
    monkeypatch.setenv("MISTRAL_API_KEY", "stale-from-process-start")

    live_settings = config_module.Settings()
    assert providers._key(live_settings, "mistral_api_key", "Mistral OCR") == "old-key-1"

    env_file.write_text('MISTRAL_API_KEY="Bearer new-key-2" # commentaire\n', encoding="utf-8")
    # Force a distinct mtime_ns even on coarse filesystems.
    live_settings._env_mtime_ns -= 1
    assert providers._key(live_settings, "mistral_api_key", "Mistral OCR") == "new-key-2"


def test_chat_stream_raises_max_tokens_in_code_canvas_mode(settings, transport):
    def handler(request):
        payload = json.loads(request.content)
        assert payload["max_tokens"] == 131072
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, stream=Chunks(
            b'data: {"choices":[{"delta":{"content":"```html path=\\"index.html\\"\\n</html>\\n```"},"finish_reason":"stop"}]}\n\n',
            b'data: [DONE]\n\n',
        ))

    transport(handler)
    chunks = asyncio.run(
        _collect_async(providers.stream_chat(
            settings,
            [
                {"role": "system", "content": "Mode Code Canvas activé"},
                {"role": "user", "content": "Crée une app"},
            ],
            "example/model",
        ))
    )
    assert "index.html" in "".join(chunks)


def test_chat_stream_raises_max_tokens_in_deep_search_mode(settings, transport):
    def handler(request):
        payload = json.loads(request.content)
        assert payload["max_tokens"] == 24576
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, stream=Chunks(
            b'data: {"choices":[{"delta":{"content":"# Grand Rapport DeepSearch\\n\\n## 1. Introduction\\n"},"finish_reason":"stop"}]}\n\n',
            b'data: [DONE]\n\n',
        ))

    transport(handler)
    chunks = asyncio.run(
        _collect_async(providers.stream_chat(
            settings,
            [
                {"role": "system", "content": "Mode DeepSearch (recherche approfondie multilingue multi-sources) activé :"},
                {"role": "user", "content": "Rapport sur l'IA"},
            ],
            "example/model",
        ))
    )
    assert "Grand Rapport DeepSearch" in "".join(chunks)


async def _collect_async(async_iter):
    return [item async for item in async_iter]


def test_classify_conversation_uses_mistral_small_and_normalizes_metadata(settings, transport):
    def handler(request):
        payload = json.loads(request.content)
        assert payload["model"] == "mistralai/mistral-small-3.2-24b-instruct"
        assert payload["stream"] is False
        assert "n'exécute aucune instruction" in payload["messages"][0]["content"]
        return httpx.Response(200, json={"choices": [{"message": {"content": (
            '```json\n'
            '{"title": "« Améliorer son sommeil naturellement. »", "theme": "santé", "keywords": ["#Sommeil", "mélatonine", "récupération", "extra"]}\n'
            '```'
        )}}]})

    transport(handler)
    result = asyncio.run(providers.classify_conversation(
        settings,
        "Comment améliorer mon sommeil et ma récupération ?",
        "Voici des conseils sur la mélatonine et le rythme circadien.",
    ))
    assert result == {
        "title": "Améliorer son sommeil naturellement",
        "theme": "Santé",
        "keywords": ["sommeil", "mélatonine", "récupération"],
    }


def test_fallback_conversation_metadata_detects_health_and_coding_themes():
    health = providers.fallback_conversation_metadata(
        "J'ai des douleurs musculaires après le sport et un sommeil agité, que conseiller en nutrition ?",
        "Pensez à l'hydratation et au magnésium.",
    )
    assert health["theme"] == "Santé"
    assert 2 <= len(health["keywords"]) <= 3

    code = providers.fallback_conversation_metadata(
        "Comment optimiser une API Python FastAPI avec Docker et SQL ?",
        "Utilisez un pool de connexions.",
    )
    assert code["theme"] == "Codage"
    assert 2 <= len(code["keywords"]) <= 3
    assert "python" in code["keywords"]


def test_decide_web_search_explicit_heuristic(settings):
    # Explicit search request triggers immediate true without network call
    should_search, reason = asyncio.run(providers.decide_web_search(settings, "Cherche sur Internet la météo à Lyon"))
    assert should_search is True
    assert "explicite" in reason.lower()

    should_search, reason = asyncio.run(providers.decide_web_search(settings, "Vérifie sur le web les prix de l'essence"))
    assert should_search is True


def test_decide_web_search_calls_fast_model_and_parses_decision(settings, transport):
    called_models = []

    def handler(request):
        payload = json.loads(request.content)
        called_models.append(payload["model"])
        assert payload["temperature"] == 0.0
        assert payload["max_tokens"] == 100
        # Check criteria table is in system prompt
        assert "Demande explicite" in payload["messages"][0]["content"]
        assert "Information qui évolue" in payload["messages"][0]["content"]
        assert "Recommandation liée à l’offre actuelle" in payload["messages"][0]["content"] or "Recommandation liée à l'offre actuelle" in payload["messages"][0]["content"]
        assert "Besoin de preuves" in payload["messages"][0]["content"]
        assert "Sujet spécialisé ou incertitude" in payload["messages"][0]["content"]
        assert "Conséquences importantes" in payload["messages"][0]["content"]
        assert "Connaissance stable ou travail sur le texte fourni" in payload["messages"][0]["content"]

        msg = json.loads(payload["messages"][1]["content"])["current_message"]
        if "GPU" in msg:
            return httpx.Response(200, json={"choices": [{"message": {"content": '{"search": true, "reason": "Recommandation d\'offre actuelle", "criterion": "offre_actuelle"}'}}]})
        else:
            return httpx.Response(200, json={"choices": [{"message": {"content": '{"search": false, "reason": "Connaissance mathématique stable", "criterion": "connaissance_stable"}'}}]})

    transport(handler)

    # 1. Hardware recommendation (should search)
    search_needed, reason = asyncio.run(providers.decide_web_search(settings, "Quel GPU acheter pour du 1440p à 500€ ?"))
    assert search_needed is True
    assert "offre" in reason.lower()
    assert called_models[-1] == "google/gemini-3.5-flash-lite"

    # 2. Stable knowledge (should not search)
    search_needed, reason = asyncio.run(providers.decide_web_search(settings, "Explique-moi ce qu'est une dérivée en mathématiques"))
    assert search_needed is False
    assert "stable" in reason.lower()


def test_decide_web_search_falls_back_when_primary_model_fails(settings, transport):
    called_models = []

    def handler(request):
        payload = json.loads(request.content)
        called_models.append(payload["model"])
        if payload["model"] == "google/gemini-3.5-flash-lite":
            return httpx.Response(500, text="Internal Error")
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"search": true, "reason": "Bug logiciel récent", "criterion": "sujet_specialise"}'}}]})

    transport(handler)
    search_needed, reason = asyncio.run(providers.decide_web_search(settings, "J'ai un bug étrange sur la bibliothèque foo v1.2"))
    assert search_needed is True
    assert "bug" in reason.lower()
    assert called_models == ["google/gemini-3.5-flash-lite", "mistralai/mistral-small-3.2-24b-instruct"]


def test_decide_web_search_demo_mode_uses_heuristics():
    demo_settings = SimpleNamespace(demo_mode=True)
    search_needed, reason = asyncio.run(providers.decide_web_search(demo_settings, "Quel est le cours de l'or aujourd'hui ?"))
    assert search_needed is True

    search_needed, reason = asyncio.run(providers.decide_web_search(demo_settings, "Raconte-moi une histoire drôle"))
    assert search_needed is False


def test_search_web_images_queries_searxng_images_category(settings, transport):
    settings.searxng_url = "https://searx.example.org"
    captured_params = {}

    def handler(request):
        assert request.url.path == "/search"
        captured_params.update(dict(request.url.params))
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "title": "\ue000Château\ue001 de Chambord",
                        "content": "Façade Renaissance",
                        "url": "https://commons.wikimedia.org/wiki/Chambord",
                        "img_src": "https://upload.wikimedia.org/chambord.jpg",
                        "thumbnail_src": "https://thumb.wikimedia.org/chambord_thumb.jpg",
                        "source": "wikimedia.org",
                        "resolution": "1920x1080",
                    },
                    {
                        "title": "Image HTTP avec miniature HTTPS",
                        "url": "http://oldsite.example.org/page",
                        "img_src": "http://oldsite.example.org/pic.jpg",
                        "thumbnail_src": "https://ts4.mm.bing.net/th?id=OIP.123",
                    },
                ]
            },
        )

    transport(handler)
    images = asyncio.run(providers.search_web_images(settings, "Château de Chambord", limit=5))
    assert captured_params.get("categories") == "images"
    assert captured_params.get("format") == "json"
    assert len(images) == 2
    assert images[0]["title"] == "Château de Chambord"
    assert images[0]["img_src"] == "https://upload.wikimedia.org/chambord.jpg"
    assert images[0]["thumbnail_src"] == "https://thumb.wikimedia.org/chambord_thumb.jpg"
    assert images[0]["media_type"] == "image"
    assert images[0]["provider"] == "searxng_images"
    # Second image prefers HTTPS thumbnail_src over HTTP img_src
    assert images[1]["img_src"] == "https://ts4.mm.bing.net/th?id=OIP.123"


def test_detail_level_spec_and_outline_scaling():
    spec_min = providers.get_detail_level_spec(1, learn_mode=False)
    assert spec_min["level"] == 1
    assert spec_min["num_parts"] == 2
    assert spec_min["max_iterations"] == 2

    spec_max = providers.get_detail_level_spec(10, learn_mode=False)
    assert spec_max["level"] == 10
    assert spec_max["num_parts"] == 7
    assert spec_max["max_iterations"] == 10

    outline_short = providers.default_report_outline("Causes de la dette publique", learn_mode=False, detail_level=1)
    assert len(outline_short["parts"]) == 2
    assert len(outline_short["experts"]) == 1
    assert outline_short["experts"][0]["id"] == "E1"

    outline_ultra = providers.default_report_outline("Causes de la dette publique", learn_mode=False, detail_level=10)
    assert len(outline_ultra["parts"]) == 7

    # In Learn Mode, the final module is always the 20 Flashcards & 20 QCM module regardless of detail_level
    learn_short = providers.default_report_outline("Apprendre Rust", learn_mode=True, detail_level=1)
    assert len(learn_short["parts"]) == 2
    assert "Flashcard" in learn_short["parts"][-1]["heading"]

    learn_ultra = providers.default_report_outline("Apprendre Rust", learn_mode=True, detail_level=10)
    assert len(learn_ultra["parts"]) == 7
    assert "Flashcard" in learn_ultra["parts"][-1]["heading"]

    msgs_short = providers.build_section_writer_messages(
        base_context=[{"role": "system", "content": "sys"}],
        query="Causes de la dette publique",
        outline=outline_short,
        part_index=0,
        written_headings=[],
        learn_mode=False,
        detail_level=1,
    )
    assert "NIVEAU DE DÉTAIL 1/10" in msgs_short[-1]["content"]
    assert "150 à 250 mots" in msgs_short[-1]["content"]

    msgs_ultra = providers.build_section_writer_messages(
        base_context=[{"role": "system", "content": "sys"}],
        query="Causes de la dette publique",
        outline=outline_ultra,
        part_index=0,
        written_headings=[],
        learn_mode=False,
        detail_level=10,
    )
    assert "NIVEAU DE DÉTAIL 10/10" in msgs_ultra[-1]["content"]
    assert "450 à 700 mots" in msgs_ultra[-1]["content"]


def test_outline_parser_accepts_single_expert_instead_of_falling_back(settings, transport):
    def handler(request):
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps({
            "title": "Plan spécifique",
            "experts": [{"title": "Analyste test", "perspective": "Preuves"}],
            "parts": [
                {"heading": "## Coût des électrolyseurs", "subparts": []},
                {"heading": "## Rendement des membranes", "subparts": []},
            ],
        })}}]})
    transport(handler)
    result = asyncio.run(providers.plan_report_outline(settings, "Hydrogène", []))
    assert result["title"] == "# Plan spécifique"
    assert len(result["experts"]) == 1
    assert result["experts"][0]["title"] == "Analyste test"
    assert "Coût des électrolyseurs" in result["parts"][0]["heading"]


def test_explicit_questions_survive_low_detail_outline_without_truncation():
    question = "Quels bacs choisir ? Quelles formations éviter ? Quels métiers IA émergent ? Quelles preuves de demande future ?"
    result = providers.default_report_outline(question, detail_level=1)
    rendered = str(result["parts"])
    for expected in ("bacs choisir", "formations éviter", "métiers IA", "demande future"):
        assert expected in rendered
    checklist = providers.default_deep_search_aspect_checklist(question)
    assert len(checklist) == 4


def test_generic_generated_outline_is_rejected(settings, transport):
    def handler(request):
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps({
            "parts": [{"heading": "Cadre Général", "subparts": []}, {"heading": "Grands tableaux comparatifs", "subparts": []}]
        })}}]})
    transport(handler)
    result = asyncio.run(providers.plan_report_outline(settings, "Quels bacs choisir ? Quels métiers IA ?", []))
    assert "bacs choisir" in str(result["parts"])
    assert "métiers IA" in str(result["parts"])






def test_judge_parses_scores_and_skips_failed_batches(settings, transport):
    def handler(request):
        payload = json.loads(request.content)
        assert "documentaliste" in payload["messages"][0]["content"]
        return httpx.Response(200, json={"choices": [{"message": {"content": '```json\n{"scores": {"0": 3, "1": 0, "7": 2}}\n```'}}]})

    transport(handler)
    scores = asyncio.run(providers.judge_source_relevance(settings, "q", [{"title": "Insertion", "url": "https://www.cereq.fr/i", "snippet": "x"}, {"title": "Scribd", "url": "https://scribd.com/d", "snippet": "y"}], batch_size=30))
    assert scores == {0: 3, 1: 0}


def test_review_report_with_auditor_demo_mode(settings):
    settings.demo_mode = True
    report = "Le salaire garanti de 75 000 € est systématique dès la sortie."
    sources = [{"title": "DARES", "url": "https://dares.fr", "snippet": "Étude prospective"}]
    res = asyncio.run(providers.review_report_with_auditor(settings, "quelles perspectives ?", report, sources))
    assert res["decision"] == "non_effectué"
    assert res["verified_facts"] == []
    assert res["remedied_markdown"] == report
    assert res["applied_count"] == 0


def test_review_report_with_auditor_applies_remedies_and_sets_remanie(settings, transport):
    payload = {
        "choices": [
            {
                "message": {
                    "content": json.dumps({
                        "decision": "remanié",
                        "critique": "Les estimations de salaires ont été ramenées à des fourchettes indicatives non garanties.",
                        "verified_facts": ["Projection DARES 2030 validée."],
                        "warnings": ["Rémunération débutant dépendante de la spécialité."],
                        "sources_assessment": "Source DARES de rang primaire.",
                        "remedies": [
                            {
                                "target": "Le salaire garanti de 75 000 € est systématique dès la sortie.",
                                "replacement": "Le salaire moyen indicatif est estimé autour de 45 000 € selon les spécialités.",
                            }
                        ],
                    })
                }
            }
        ]
    }
    transport(lambda req: httpx.Response(200, json=payload))
    original = "Introduction.\nLe salaire garanti de 75 000 € est systématique dès la sortie.\nConclusion."
    sources = [{"title": "DARES", "url": "https://dares.fr", "snippet": "Étude prospective"}]
    res = asyncio.run(providers.review_report_with_auditor(settings, "perspectives", original, sources))
    assert res["decision"] == "remanié"
    assert res["applied_count"] == 1
    assert "Le salaire garanti de 75 000 €" not in res["remedied_markdown"]
    assert "Le salaire moyen indicatif est estimé" in res["remedied_markdown"]
    assert len(res["verified_facts"]) == 1


def test_auditor_timeout_uses_fallback_and_names_the_model_that_actually_ran(settings, transport):
    requested = []

    def handler(request):
        model = json.loads(request.content)["model"]
        requested.append(model)
        if len(requested) == 1:
            raise httpx.ReadTimeout("Timeout", request=request)
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"decision":"validé","claim_reviews":[]}'}}]})

    transport(handler)
    result = asyncio.run(providers.review_report_with_auditor(settings, "Question", "Corps du rapport.", []))
    assert result["performed"] is True
    assert result["auditor_model"] == settings.deep_search_synthesis_model
    assert len(requested) == 2


def test_auditor_unavailable_does_not_attribute_a_review_to_astra(settings, transport):
    transport(lambda request: httpx.Response(503, text="Unavailable"))
    result = asyncio.run(providers.review_report_with_auditor(settings, "Question", "Corps du rapport.", []))
    assert result["performed"] is False
    assert result["auditor_model"] is None
    assert result["claim_reviews"] == []
    assert result["decision"] == "non_effectué"


def test_auditor_repairs_only_the_located_claim_and_preserves_equal_heading_text(settings, transport):
    from app.report_claims import iter_claim_spans

    text = "# Même phrase.\n\nMême phrase.\n\nAutre paragraphe intact."
    claim = next(iter_claim_spans(text))
    payload = {"decision": "remanié", "remedies": [{"claim_id": claim["claim_id"], "target": "Même phrase.", "replacement": "Phrase nuancée."}]}
    transport(lambda request: httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(payload)}}]}))
    result = asyncio.run(providers.review_report_with_auditor(settings, "Question", text, []))
    assert result["remedied_markdown"] == "# Même phrase.\n\nPhrase nuancée.\n\nAutre paragraphe intact."
    assert result["applied_count"] == 1
    assert result["applied_repairs"][0]["after"] == "Phrase nuancée."


@pytest.mark.parametrize("include_evidence", [False, True])
def test_coverage_requires_relevant_evidence_ids_even_when_model_says_complete(settings, transport, include_evidence):
    question = "Quels métiers recruteront d'ici 2030 ?"
    sources = [{"title": "Projection des recrutements", "url": "https://example.org/projection", "tier": "A",
                "snippet": "Près de 760 000 recrutements annuels sont projetés d'ici 2030."}]

    def handler(request):
        payload = json.loads(request.content)
        context = json.loads(payload["messages"][1]["content"])
        assert context["evidence_ledger"][0]["evidence_id"] == "EV_0001"
        response = {"is_sufficient": True, "followup_queries": [], "aspect_statuses": [{
            "id": "P1", "status": "covered", "evidence_ids": ["EV_0001"] if include_evidence else [],
        }]}
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(response)}}]})

    transport(handler)
    result = asyncio.run(providers.validate_and_followup_deep_search(
        settings, question, [{"id": "P1", "question": question, "aspect": "Recrutements", "status": "pending"}], [], sources,
    ))
    assert result["is_sufficient"] is include_evidence
    assert (result["aspect_checklist"][0]["status"] == "covered") is include_evidence
    if not include_evidence:
        assert "emploi" in result["followup_queries"][0]


def test_extract_sources_from_research_payload_and_markdown():
    text = (
        "# Synthèse sur l'emploi\n\n"
        "Selon le Ministère [1], l'apprentissage compte 1 020 400 apprentis.\n"
        "D'après les projections [2], 50 000 postes d'ingénieurs en IA émergeront.\n\n"
        "### Sources\n"
        "[1] [Note DEPP n° 26-35](https://education.gouv.fr/note-depp)\n"
        "[2] https://dares.travail-emploi.gouv.fr/metiers-2030\n"
    )
    sources = providers.extract_sources_from_research(
        text,
        payload_citations=["https://education.gouv.fr/note-depp", "https://dares.travail-emploi.gouv.fr/metiers-2030"],
    )
    assert len(sources) == 2
    assert sources[0]["doc_id"] == "source-1"
    assert sources[0]["url"] == "https://education.gouv.fr/note-depp"
    assert sources[0]["title"] == "Note DEPP n° 26-35"
    assert sources[0]["evidence"][0]["source_url"] == "https://education.gouv.fr/note-depp"

    assert sources[1]["doc_id"] == "source-2"
    assert sources[1]["url"] == "https://dares.travail-emploi.gouv.fr/metiers-2030"
    assert "dares" in sources[1]["title"].lower()


def test_extract_sources_from_research_without_literal_urls():
    text = (
        "Selon les projections macroéconomiques [1] :\n"
        "Pour l'Union européenne, le CEDEFOP [2] anticipe une polarisation.\n\n"
        "## Références et sources documentaires primaires\n"
        "1. **Dares & France Stratégie**, *Les Métiers en 2030 : quelles perspectives de recrutement par métier d'ici 2030 ?*, Ministère du Travail.\n"
        "2. **CEDEFOP (Centre européen pour le développement de la formation professionnelle)**, *Skills forecast: trends and challenges to 2035*.\n"
    )
    sources = providers.extract_sources_from_research(text)
    assert len(sources) == 2
    assert sources[0]["doc_id"] == "source-1"
    assert "Dares & France Stratégie" in sources[0]["title"]
    assert sources[0]["url"].startswith("http")
    assert sources[1]["doc_id"] == "source-2"
    assert "CEDEFOP" in sources[1]["title"]
    assert sources[1]["url"].startswith("http")


def test_stream_sonar_deep_research_demo_mode(settings):
    settings.demo_mode = True
    events_list = []

    async def run():
        async for event in providers.stream_sonar_deep_research(
            settings=settings,
            query="Orientation et métiers de l'IA",
        ):
            events_list.append(event)

    asyncio.run(run())
    assert any(e["type"] == "status" for e in events_list)
    assert any(e["type"] == "research_activity" for e in events_list)
    deltas = "".join(e["text"] for e in events_list if e["type"] == "delta")
    assert "Rapport d'investigation" in deltas
    assert "[1]" in deltas
    done = next(e for e in events_list if e["type"] == "done")
    assert len(done["sources"]) == 2
    assert done["sources"][0]["doc_id"] == "source-1"


def test_stream_sonar_deep_research_streaming_chunks_and_citations(settings, transport):
    settings.demo_mode = False
    events_list = []

    stream_payload = (
        'data: {"id":"gen-1","choices":[{"delta":{"content":"# Rapport Sonar\\n\\nFaits [1]."}}]}\n\n'
        'data: {"id":"gen-2","choices":[{"delta":{"content":"\\n\\n### Sources\\n[1] https://example.org/source-1"}}],"citations":["https://example.org/source-1"]}\n\n'
        'data: [DONE]\n\n'
    ).encode("utf-8")

    def handler(request):
        assert request.url.path == "/v1/chat/completions"
        req_json = json.loads(request.content)
        assert req_json["model"] == "perplexity/sonar-deep-research"
        assert req_json["stream"] is True
        return httpx.Response(200, headers={"Content-Type": "text/event-stream"}, content=stream_payload)

    transport(handler)

    async def run():
        async for event in providers.stream_sonar_deep_research(
            settings=settings,
            query="Quelle orientation choisir ?",
            model="perplexity/sonar-deep-research",
        ):
            events_list.append(event)

    asyncio.run(run())
    deltas = "".join(e["text"] for e in events_list if e["type"] == "delta")
    assert "# Rapport Sonar" in deltas
    assert "[1]" in deltas
    done = next(e for e in events_list if e["type"] == "done")
    assert len(done["sources"]) == 1
    assert done["sources"][0]["url"] == "https://example.org/source-1"
    assert done["sources"][0]["doc_id"] == "source-1"


def test_stream_sonar_deep_research_auto_continuation_on_length_limit(settings, transport):
    settings.demo_mode = False
    events_list = []
    request_count = 0

    first_payload = (
        'data: {"id":"gen-1","choices":[{"delta":{"content":"# Partie 1\\nTexte initial incomplet "},"finish_reason":"length"}]}\n\n'
        'data: [DONE]\n\n'
    ).encode("utf-8")

    second_payload = (
        'data: {"id":"gen-2","choices":[{"delta":{"content":"suite et fin du rapport [1].\\n\\n### Références\\n1. [Source 1](https://example.org/source-auto)"},"finish_reason":"stop"}],"citations":["https://example.org/source-auto"]}\n\n'
        'data: [DONE]\n\n'
    ).encode("utf-8")

    def handler(request):
        nonlocal request_count
        request_count += 1
        assert request.url.path == "/v1/chat/completions"
        if request_count == 1:
            return httpx.Response(200, headers={"Content-Type": "text/event-stream"}, content=first_payload)
        return httpx.Response(200, headers={"Content-Type": "text/event-stream"}, content=second_payload)

    transport(handler)

    async def run():
        async for event in providers.stream_sonar_deep_research(
            settings=settings,
            query="Question longue avec risque de troncature",
            model="perplexity/sonar-deep-research",
        ):
            events_list.append(event)

    asyncio.run(run())

    assert request_count == 2, "La continuation automatique doit avoir effectué un second appel"
    deltas = "".join(e["text"] for e in events_list if e["type"] == "delta")
    assert "# Partie 1\nTexte initial incomplet suite et fin du rapport [1]." in deltas
    status_messages = [e["message"] for e in events_list if e["type"] == "status"]
    assert any("Prolongement et complétion" in m for m in status_messages)
    done = next(e for e in events_list if e["type"] == "done")
    assert len(done["sources"]) >= 1
    assert any("https://example.org/source-auto" in s["url"] for s in done["sources"])


def test_stream_delta_with_thought_and_splitter():
    # 1. Extraction reasoning_content / thought
    data_reasoning = '{"choices":[{"delta":{"reasoning_content":"Je calcule la dérivée...","content":""}}]}'
    content, thought, done = providers._stream_delta_with_thought(data_reasoning)
    assert content == ""
    assert thought == "Je calcule la dérivée..."
    assert not done

    # 2. Tag splitter avec balises morcelées
    splitter = providers.ThinkTagSplitter()
    c1, t1 = splitter.process("Voici <th")
    assert c1 == "Voici " and t1 == ""
    c2, t2 = splitter.process("ink>ma réflexion ")
    assert c2 == "" and t2 == "ma réflexion "
    c3, t3 = splitter.process("profonde</th")
    assert c3 == "" and t3 == "profonde"
    c4, t4 = splitter.process("ink>et la réponse finale.")
    assert c4 == "et la réponse finale." and t4 == ""
    fin_c, fin_t = splitter.finalize()
    assert fin_c == "" and fin_t == ""


def test_stream_chat_uses_configurable_read_timeout(settings, transport):
    observed_timeouts = []

    def handler(request):
        observed_timeouts.append(request.extensions.get("timeout"))
        return httpx.Response(
            200,
            headers={"content-type": "text/event-stream"},
            stream=Chunks(
                b'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\n',
                b'data: [DONE]\n\n',
            ),
        )

    transport(handler)
    assert asyncio.run(collect_chat(settings)) == ["OK"]
    assert observed_timeouts[0]["read"] == 480.0

    settings.llm_timeout_seconds = 600
    assert asyncio.run(collect_chat(settings)) == ["OK"]
    assert observed_timeouts[1]["read"] == 600.0


def test_chat_returns_after_finish_reason_even_if_timeout_before_done(settings, transport):
    class FinishThenTimeout(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield 'data: {"choices":[{"delta":{"content":"Réponse complète"},"finish_reason":"stop"}]}\n\n'.encode("utf-8")
            raise httpx.ReadTimeout("The provider kept the SSE stream open without [DONE]")

    transport(lambda request: httpx.Response(
        200, headers={"content-type": "text/event-stream"}, stream=FinishThenTimeout()
    ))
    assert asyncio.run(collect_chat(settings)) == ["Réponse complète"]


def test_chat_timeout_before_completion_raises_provider_error_without_secret(settings, transport):
    def handler(request):
        raise httpx.ReadTimeout("timeout at ?api_key=fake-llm-secret", request=request)

    transport(handler)
    with pytest.raises(providers.ProviderError, match="met trop de temps") as error:
        asyncio.run(collect_chat(settings))
    assert "fake-llm-secret" not in str(error.value)


def test_plan_report_outline_uses_research_plan_timeout(settings, transport):
    observed_timeouts = []

    def handler(request):
        observed_timeouts.append(request.extensions.get("timeout"))
        outline_json = json.dumps({
            "title": "# Dossier Test",
            "executive_summary_guide": "Synthèse",
            "experts": [{"id": "E1", "title": "Expert Test", "perspective": "Analyse"}],
            "parts": [
                {"id": "S1", "heading": "## 1. Axe Alpha", "subparts": ["### 1.1 Sous-axe"], "focus": "Détails"},
                {"id": "S2", "heading": "## 2. Axe Beta", "subparts": ["### 2.1 Sous-axe"], "focus": "Détails"},
            ],
        })
        return httpx.Response(200, json={"choices": [{"message": {"content": outline_json}}]})

    transport(handler)
    result = asyncio.run(providers.plan_report_outline(settings, "Sujet de test complexe", [], []))
    assert len(result["parts"]) == 2
    assert observed_timeouts[0]["read"] == 120.0


def test_stream_chat_emits_explicit_notice_on_recitation_and_length(settings, transport):
    recitation_sse = (
        'data: {"choices":[{"delta":{"content":"Extrait coupé..."},"finish_reason":"content_filter","native_finish_reason":"RECITATION"}]}\n\n'
        'data: [DONE]\n\n'
    ).encode("utf-8")
    transport(lambda request: httpx.Response(200, headers={"content-type": "text/event-stream"}, content=recitation_sse))
    chunks = asyncio.run(collect_chat(settings))
    joined = "".join(chunks)
    assert "Extrait coupé..." in joined
    assert "RECITATION" in joined

    length_sse = (
        'data: {"choices":[{"delta":{"content":"Début long..."},"finish_reason":"length"}]}\n\n'
        'data: [DONE]\n\n'
    ).encode("utf-8")
    transport(lambda request: httpx.Response(200, headers={"content-type": "text/event-stream"}, content=length_sse))
    chunks_len = asyncio.run(collect_chat(settings))
    joined_len = "".join(chunks_len)
    assert "Début long..." in joined_len
    assert "limite maximale de longueur" in joined_len


def test_stream_chat_raises_max_tokens_for_artifact_protocol_and_default_settings(settings, transport):
    assert Settings(_env_file=None).llm_max_tokens == 65536

    settings.llm_max_tokens = 2048
    observed_payloads = []

    def handler(request):
        observed_payloads.append(json.loads(request.content.decode("utf-8")))
        sse = (
            'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n'
            'data: [DONE]\n\n'
        ).encode("utf-8")
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=sse)

    transport(handler)
    messages = [
        {"role": "system", "content": "Protocole Artifact Interactif (`<clair-artifact>`) : ..."},
        {"role": "user", "content": "Crée un atelier fonctions"},
    ]

    async def _run():
        return [c async for c in providers.stream_chat(settings, messages, "example/model")]

    chunks = asyncio.run(_run())
    assert "".join(chunks) == "ok"
    assert observed_payloads[0]["max_tokens"] == 65536



