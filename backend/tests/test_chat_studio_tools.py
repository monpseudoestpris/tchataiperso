"""Tests unitaires, sécurité multi-locataires et intégration SSE des outils Studio du tchat."""

from __future__ import annotations

import json
from contextlib import asynccontextmanager
from pathlib import Path
from unittest.mock import patch

from app.chat_studio_agent import (
    detect_studio_tool_domains,
    parse_explicit_slash_command,
)
from app.chat_studio_tools import (
    StudioToolContext,
    execute_chat_studio_tool,
)
from app.config import Settings
from app.models import Presentation, SavedVideo, User, VisualDocument


def test_detect_studio_tool_domains_and_slash_commands():
    # Langage naturel couvrant tous les Studios
    assert "presentations" in detect_studio_tool_domains("Fais-moi une présentation sur l'histoire de l'aviation")
    assert "presentations" in detect_studio_tool_domains("Présentation sur les énergies renouvelables")
    assert "pages" in detect_studio_tool_domains("Crée une page monClair sur les commandes Linux")
    assert "pages" in detect_studio_tool_domains("Fais-moi une fiche A4 de révision sur les dérivées")
    assert "pages" in detect_studio_tool_domains("Crée une mini-app interactive dans monClair Pages")
    assert "finance" in detect_studio_tool_domains("Ouvre l'outil finances sur l'Or")
    assert "finance" in detect_studio_tool_domains("Montre-moi le screener boursier")
    assert "finance" in detect_studio_tool_domains("Ouvre la synchro EODHD")
    assert "videos" in detect_studio_tool_domains("Ouvre ma bibliothèque YouTube")
    assert "videos" in detect_studio_tool_domains("Cherche dans mes vidéos YouTube sur Rust")
    assert "sound" in detect_studio_tool_domains("Compose une musique synthwave rétro")
    assert "sound" in detect_studio_tool_domains("Génère un bruitage d'orage lointain")
    assert "images" in detect_studio_tool_domains("Génère une image d'un phare dans la tempête")
    assert "images" in detect_studio_tool_domains("Crée un logo SVG minimaliste")
    assert "visual_docs" in detect_studio_tool_domains("Attache le livret de règles de Dune à ce chat")
    assert "workspace" in detect_studio_tool_domains("Lance un DeepSearch sur les batteries solides")
    assert "workspace" in detect_studio_tool_domains("Prépare-moi un cours complet sur la thermodynamique")
    assert "workspace" in detect_studio_tool_domains("Ouvre le mode réviser")
    assert "workspace" in detect_studio_tool_domains("Code-moi un Snake dans le Canvas")
    assert "workspace" in detect_studio_tool_domains("Crée un blog de veille sur la robotique")
    assert "workspace" in detect_studio_tool_domains("Ouvre le Conseil IA pour débattre")
    assert "workspace" in detect_studio_tool_domains("Lance Hermes sur cet audit")
    assert "workspace" in detect_studio_tool_domains("Ouvre mes espaces thématiques")
    assert "workspace" in detect_studio_tool_domains("Montre mes souvenirs")
    assert "workspace" in detect_studio_tool_domains("Ouvre mes compétences")
    assert "workspace" in detect_studio_tool_domains("Passe en mode vocal plein écran")
    assert "workspace" in detect_studio_tool_domains("Ouvre la boîte à outils")

    # Commandes explicites /outil
    slash_pres = parse_explicit_slash_command("/presentation Les trous noirs")
    assert slash_pres is not None
    assert slash_pres[0] == "presentations"
    assert slash_pres[1] == "studio_presentations"
    assert slash_pres[2]["prompt"] == "Les trous noirs"

    slash_fin = parse_explicit_slash_command("/finance brent")
    assert slash_fin is not None
    assert slash_fin[1] == "studio_finance"
    assert slash_fin[2]["symbol_or_query"] == "brent"

    # Zéro faux positif sur de la conversation générale
    assert detect_studio_tool_domains("Explique-moi le théorème de Pythagore simplement") == set()
    assert detect_studio_tool_domains("Quelle est la capitale du Japon ?") == set()
    assert detect_studio_tool_domains("La présentation d'Apple en 1984 a marqué l'histoire") == set()


def test_studio_tools_execution_and_user_isolation(tmp_path: Path):
    import asyncio
    from tests.test_api import authenticated_client

    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path / "app_data",
        finance_data_dir=tmp_path / "finance_data",
        database_url=f"sqlite:///{tmp_path}/studio_iso.db",
        demo_mode=True,
    )

    with authenticated_client(settings) as client:
        sessions = client.app.state.sessions
        with sessions() as db:
            user_a = db.query(User).first()
            assert user_a is not None
            user_a_id = user_a.id
            user_b = User(username="bob_isolated", password_hash="x", is_admin=False)
            db.add(user_b)
            db.flush()
            user_b_id = user_b.id

            pres_b = Presentation(user_id=user_b_id, title="Deck Secret Bob", status="draft_plan")
            vid_b = SavedVideo(
                user_id=user_b_id,
                video_id="dQw4w9WgXcQ",
                url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                title="Vidéo Secrète Bob",
            )
            doc_a = VisualDocument(
                user_id=user_a_id,
                slug="regles-dune-a",
                title="Règles Dune Imperium",
                filename="dune.pdf",
                page_count=16,
                figure_count=8,
                compiled_markdown="# Règles Dune",
            )
            doc_b = VisualDocument(
                user_id=user_b_id,
                slug="doc-secret-bob",
                title="Livret Secret Bob",
                filename="bob.pdf",
                page_count=4,
                figure_count=1,
            )
            db.add_all([pres_b, vid_b, doc_a, doc_b])
            db.commit()
            pres_b_id = pres_b.id
            vid_b_id = vid_b.id
            doc_a_id = doc_a.id
            doc_b_id = doc_b.id

        conv_id = client.post("/api/conversations", json={"model": settings.default_model}).json()["id"]

        ctx_a = StudioToolContext(
            settings=settings,
            sessions=sessions,
            user_id=user_a_id,
            conversation_id=conv_id,
            upload_dir=tmp_path / "uploads",
            model=settings.default_model,
        )

        # 1. Isolation inter-utilisateurs : User A ne voit ni n'ouvre les ressources de User B
        res_list_pres = asyncio.run(execute_chat_studio_tool("studio_presentations", {"operation": "list"}, ctx_a))
        assert res_list_pres["count"] == 0

        res_vid = asyncio.run(
            execute_chat_studio_tool("studio_videos", {"operation": "open_library", "video_id": vid_b_id}, ctx_a)
        )
        assert res_vid["count"] == 0
        assert ctx_a.emitted_actions[-1].resource_id is None

        res_doc_b = asyncio.run(
            execute_chat_studio_tool("studio_visual_docs", {"operation": "attach_to_chat", "doc_id": doc_b_id}, ctx_a)
        )
        assert res_doc_b["attached"] is False

        # 2. Attachement légitime du Document Illustré de User A
        res_doc_a = asyncio.run(
            execute_chat_studio_tool("studio_visual_docs", {"operation": "attach_to_chat", "doc_id": doc_a_id}, ctx_a)
        )
        assert res_doc_a["attached"] is True
        conv_detail = client.get(f"/api/conversations/{conv_id}").json()
        assert any(d["id"] == doc_a_id for d in conv_detail.get("visual_docs", []))

        # 3. Résolution d'alias Matière Première dans studio_finance
        res_fin = asyncio.run(
            execute_chat_studio_tool("studio_finance", {"tab": "search_indices", "symbol_or_query": "or"}, ctx_a)
        )
        assert res_fin["resolved_symbol"] == "XAUUSD.FOREX"
        assert res_fin["tab"] == "chart_tech"
        assert ctx_a.emitted_actions[-1].query == "XAUUSD.FOREX"

        # Vérifie que `pres_b_id` de Bob reste inaccessible à User A
        ctx_a.emitted_actions.clear()
        res_open_pres_b = asyncio.run(
            execute_chat_studio_tool(
                "studio_presentations",
                {"operation": "open_studio", "presentation_id": pres_b_id, "prompt": "Mon sujet"},
                ctx_a,
            )
        )
        assert res_open_pres_b.get("presentation_id") != pres_b_id
        assert ctx_a.emitted_actions[-1].resource_id is None


def test_messages_router_e2e_demo_and_llm_tool_calling(tmp_path: Path, monkeypatch):
    """Vérifie le flux SSE complet `tool_action` + persistance `clair_studio` en mode Démo et en mode LLM."""
    from app import providers as app_providers
    from tests.test_api import authenticated_client, events as parse_sse

    # --- A. Mode DEMO_MODE : création réelle du storyboard Présentation & lancement des Studios ---
    demo_settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path / "demo_app",
        finance_data_dir=tmp_path / "demo_fin",
        database_url=f"sqlite:///{tmp_path}/demo_chat.db",
        demo_mode=True,
    )
    with authenticated_client(demo_settings) as client:
        conv_id = client.post("/api/conversations", json={"model": demo_settings.default_model}).json()["id"]
        resp = client.post(
            f"/api/conversations/{conv_id}/messages",
            json={
                "content": "Fais-moi une présentation sur l'énergie solaire",
                "model": demo_settings.default_model,
            },
        )
        assert resp.status_code == 200, resp.text
        sse_events = parse_sse(resp)
        tool_events = [payload for ev_name, payload in sse_events if ev_name == "tool_action"]
        assert len(tool_events) == 1
        assert tool_events[0]["studio"] == "presentations"
        assert tool_events[0]["action"] == "created_plan"
        assert tool_events[0]["resource_id"]

        done_ev = sse_events[-1][1]
        assert done_ev["tool_actions"][0]["studio"] == "presentations"
        saved_sources = done_ev["message"]["sources"]
        assert any(s.get("provider") == "clair_studio" and s["studio_action"]["studio"] == "presentations" for s in saved_sources)

        # La présentation créée est réellement chargeable via l'API Studio Présentations
        pres_id = tool_events[0]["resource_id"]
        pres_resp = client.get(f"/api/presentations/{pres_id}")
        assert pres_resp.status_code == 200
        assert len(pres_resp.json()["slides"]) >= 4

        # Commande rapide /musique
        resp_sound = client.post(
            f"/api/conversations/{conv_id}/messages",
            json={"content": "/musique Synthwave nocturne", "model": demo_settings.default_model},
        )
        assert resp_sound.status_code == 200
        sound_actions = [p for n, p in parse_sse(resp_sound) if n == "tool_action"]
        assert sound_actions and sound_actions[0]["studio"] == "sound"
        assert sound_actions[0]["tab"] == "music"

    # --- B. Mode LLM réel (Function Calling ReAct avec suppression Web Auto) ---
    llm_settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path / "llm_app",
        finance_data_dir=tmp_path / "llm_fin",
        database_url=f"sqlite:///{tmp_path}/llm_chat.db",
        demo_mode=False,
        llm_api_key="test-secret-key",
        searxng_url="http://clair-searxng:8080",
        auto_web_search=True,
    )

    called_decide_web = False

    async def fail_decide_web(*args, **kwargs):
        nonlocal called_decide_web
        called_decide_web = True
        return True, "Should be suppressed"

    async def fake_classify(*args, **kwargs):
        return {"title": "Cours Or Finance", "theme": "Finance & Droit", "keywords": ["or"]}

    turn_counter = 0

    class FakeResp:
        status_code = 200
        is_success = True

    @asynccontextmanager
    async def fake_open_chat_stream(settings_obj, payload, **kwargs):
        nonlocal turn_counter
        turn_counter += 1
        current = turn_counter

        async def _gen():
            if current == 1:
                tool_names = [t["function"]["name"] for t in payload.get("tools", [])]
                assert "studio_finance" in tool_names
                chunk = {
                    "choices": [
                        {
                            "delta": {
                                "tool_calls": [
                                    {
                                        "index": 0,
                                        "id": "call_fin_ui_1",
                                        "type": "function",
                                        "function": {
                                            "name": "studio_finance",
                                            "arguments": json.dumps({"tab": "chart_tech", "symbol_or_query": "or"}),
                                        },
                                    }
                                ]
                            },
                            "finish_reason": "tool_calls",
                        }
                    ]
                }
                yield json.dumps(chunk)
                yield "[DONE]"
            else:
                chunk = {
                    "choices": [
                        {
                            "delta": {"content": "J'ouvre le graphique de l'Or (`XAUUSD.FOREX`) dans Marchés Financiers."},
                            "finish_reason": "stop",
                        }
                    ]
                }
                yield json.dumps(chunk)
                yield "[DONE]"

        yield (FakeResp(), _gen(), "OpenRouterTest")

    monkeypatch.setattr(app_providers, "decide_web_search", fail_decide_web)
    monkeypatch.setattr(app_providers, "classify_conversation", fake_classify)

    with patch("app.finance_chat_agent.open_chat_stream", new=fake_open_chat_stream):
        with authenticated_client(llm_settings) as client:
            conv_id = client.post("/api/conversations", json={"model": llm_settings.default_model}).json()["id"]
            resp = client.post(
                f"/api/conversations/{conv_id}/messages",
                json={
                    "content": "Ouvre l'outil finances sur le graphique de l'Or",
                    "model": llm_settings.default_model,
                },
            )
            assert resp.status_code == 200, resp.text
            parsed = parse_sse(resp)
            actions = [p for n, p in parsed if n == "tool_action"]
            assert len(actions) == 1
            assert actions[0]["studio"] == "finance"
            assert actions[0]["query"] == "XAUUSD.FOREX"
            assert called_decide_web is False


def test_studio_videos_channel_intent_and_execution(tmp_path: Path):
    """Vérifie la détection d'intention et l'exécution tchat de `subscribe_channel` et `refresh_channels`."""
    from app.chat_studio_agent import detect_studio_tool_domains, infer_fallback_studio_call

    sub_msg = "Suis la chaîne YouTube de Julien Flot"
    sub_domains = detect_studio_tool_domains(sub_msg)
    assert "videos" in sub_domains
    sub_call = infer_fallback_studio_call(sub_msg, sub_domains)
    assert sub_call is not None
    tool_sub, args_sub = sub_call
    assert tool_sub == "studio_videos"
    assert args_sub["operation"] == "subscribe_channel"
    assert "Julien Flot" in args_sub["channel_query"]

    ref_msg = "Check les nouvelles vidéos de la chaîne Julien Flot"
    ref_domains = detect_studio_tool_domains(ref_msg)
    assert "videos" in ref_domains
    ref_call = infer_fallback_studio_call(ref_msg, ref_domains)
    assert ref_call is not None
    tool_ref, args_ref = ref_call
    assert tool_ref == "studio_videos"
    assert args_ref["operation"] == "refresh_channels"
    assert "Julien Flot" in args_ref["channel_query"]

    channel_id = "UCJulienFlotStudio1234567"
    search_html = (
        '<html><body><script>var ytInitialData = {"contents":{"twoColumnSearchResultsRenderer":'
        '{"primaryContents":{"sectionListRenderer":{"contents":[{"itemSectionRenderer":{"contents":['
        '{"channelRenderer":{"channelId":"'
        + channel_id
        + '","title":{"simpleText":"Julien Flot"},"navigationEndpoint":{"browseEndpoint":{"canonicalBaseUrl":"/@julienflot"}}}}]}}]}}}}};</script></body></html>'
    )
    atom_xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom">
  <yt:channelId>{channel_id}</yt:channelId>
  <title>Julien Flot</title>
  <entry>
    <yt:videoId>vidStudio01</yt:videoId>
    <title>Point Marchés Or</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidStudio01"/>
    <published>2026-11-26T10:00:00+00:00</published>
  </entry>
</feed>"""
    watch_html = '<html><head><script>"INNERTUBE_API_KEY": "AIzaSyStudioChan"</script></head></html>'
    sub_xml = '<transcript><text start="5.0" dur="3.0">Analyse Or et CAC40.</text></transcript>'
    innertube_json = {
        "videoDetails": {"title": "Point Marchés Or", "author": "Julien Flot", "channelId": channel_id, "lengthSeconds": "600"},
        "captions": {"playerCaptionsTracklistRenderer": {"captionTracks": [{"baseUrl": "https://www.youtube.com/api/timedtext?v=vidStudio01", "languageCode": "fr"}]}},
    }

    async def fake_get(url, **kwargs):
        u = str(url)
        if "results?search_query=" in u:
            return httpx.Response(200, text=search_html, request=httpx.Request("GET", u))
        if "feeds/videos.xml" in u:
            return httpx.Response(200, text=atom_xml, request=httpx.Request("GET", u))
        if "watch?v=" in u:
            return httpx.Response(200, text=watch_html, request=httpx.Request("GET", u))
        if "timedtext" in u:
            return httpx.Response(200, text=sub_xml, request=httpx.Request("GET", u))
        return httpx.Response(404, request=httpx.Request("GET", u))

    async def fake_post(url, **kwargs):
        return httpx.Response(200, json=innertube_json, request=httpx.Request("POST", str(url)))

    import asyncio
    import httpx
    from tests.test_api import authenticated_client

    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path / "app_data",
        finance_data_dir=tmp_path / "finance_data",
        database_url=f"sqlite:///{tmp_path}/studio_yt_channels.db",
        demo_mode=True,
    )

    with authenticated_client(settings) as client:
        sessions = client.app.state.sessions
        with sessions() as db:
            user_a = db.query(User).first()
            assert user_a is not None
            user_a_id = user_a.id
        ctx_a = StudioToolContext(settings=settings, sessions=sessions, user_id=user_a_id)

        with patch("httpx.AsyncClient.get", side_effect=fake_get), \
             patch("httpx.AsyncClient.post", side_effect=fake_post):
            res_sub = asyncio.run(
                execute_chat_studio_tool(
                    "studio_videos",
                    {"operation": "subscribe_channel", "channel_query": "Julien Flot"},
                    ctx_a,
                )
            )
            assert res_sub["subscribed"] is True
            assert res_sub["channel"]["channel_id"] == channel_id
            assert len(res_sub["imported_videos"]) == 1
            assert ctx_a.emitted_actions[-1].action == "subscribed"

            res_ref = asyncio.run(
                execute_chat_studio_tool(
                    "studio_videos",
                    {"operation": "refresh_channels", "channel_query": "Julien Flot"},
                    ctx_a,
                )
            )
            assert res_ref["refreshed_channels"] == 1
            assert res_ref["new_videos_count"] == 0
            assert ctx_a.emitted_actions[-1].action == "refreshed"

    back_msg = "Récupère les 3 dernières vidéos de la chaîne Julien Flot"
    back_domains = detect_studio_tool_domains(back_msg)
    assert "videos" in back_domains
    back_call = infer_fallback_studio_call(back_msg, back_domains)
    assert back_call is not None
    assert back_call[0] == "studio_videos"
    assert back_call[1]["operation"] == "backfill_channel"
    assert back_call[1]["count"] == 3
    assert "Julien Flot" in back_call[1]["channel_query"]


def test_scientific_diagrams_routing_and_nano_banana_3_illustration(tmp_path: Path):
    import asyncio
    from unittest.mock import AsyncMock
    from app import providers
    from app.google_cloud import ProviderError
    from app.models import GeneratedImage
    from tests.test_api import authenticated_client

    # 1. Commandes /illustration, /nb3, /planche & zéro faux positif sur Lewis/maths
    slash_illu = parse_explicit_slash_command("/illustration Coupe d'une cellule animale")
    assert slash_illu is not None
    assert slash_illu[0] == "images"
    assert slash_illu[1] == "studio_images"
    assert slash_illu[2]["mode"] == "illustration_nb3"
    assert slash_illu[2]["operation"] == "generate"
    assert slash_illu[2]["auto_open"] is False
    assert slash_illu[2]["prompt"] == "Coupe d'une cellule animale"

    slash_empty = parse_explicit_slash_command("/illustration")
    assert slash_empty is not None
    assert slash_empty[2]["operation"] == "open_studio"
    assert slash_empty[2]["auto_open"] is True

    assert "images" in detect_studio_tool_domains("Illustre via Nano Banana 3 la mitose cellulaire")
    assert detect_studio_tool_domains("Dessine le schéma de Lewis de H2O avec ses liaisons de valence") == set()
    assert detect_studio_tool_domains("Trace la courbe de f(x) = ln(x) et sa tangente en 1") == set()

    # 2. Exécution studio_images mode="illustration_nb3" (Nano Banana 3 2K + repli 3-pro-image)
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path / "app_data",
        finance_data_dir=tmp_path / "finance_data",
        database_url=f"sqlite:///{tmp_path}/studio_nb3.db",
        demo_mode=False,
        google_cloud_mode="vertex_api_key",
        google_cloud_api_key="fake-vertex-key",
        google_cloud_project="proj-test",
    )

    with authenticated_client(settings) as client:
        sessions = client.app.state.sessions
        with sessions() as db:
            user_a = db.query(User).first()
            assert user_a is not None
            user_a_id = user_a.id
        upload_dir = tmp_path / "uploads"
        upload_dir.mkdir(parents=True, exist_ok=True)
        ctx = StudioToolContext(
            settings=settings,
            sessions=sessions,
            user_id=user_a_id,
            upload_dir=upload_dir,
        )

        mock_gen = AsyncMock(return_value=(b"\x89PNG\r\n\x1a\nfake", "image/png"))
        with patch.object(providers, "generate_image", mock_gen):
            res = asyncio.run(
                execute_chat_studio_tool(
                    "studio_images",
                    {
                        "operation": "generate",
                        "mode": "illustration_nb3",
                        "prompt": "Schéma d'une pile Daniell",
                        "aspect_ratio": "16:9",
                        "auto_open": False,
                    },
                    ctx,
                )
            )
        assert res["generated"] is True
        assert res["engine"] == "google/gemini-nano-banana-3"
        assert mock_gen.await_count == 1
        assert mock_gen.call_args.kwargs["model"] == "google/gemini-nano-banana-3"
        assert mock_gen.call_args.kwargs["image_size"] == "2K"
        assert mock_gen.call_args.kwargs["thinking_level"] == "HIGH"
        assert ctx.emitted_actions[-1].auto_open is False
        assert ctx.emitted_actions[-1].media_type == "image"

        # Vérifie l'enregistrement isolé par user_id
        with sessions() as db:
            saved = db.query(GeneratedImage).filter(GeneratedImage.id == res["image_id"]).first()
            assert saved is not None
            assert saved.user_id == user_a_id

        # Repli exclusif vers google/gemini-3-pro-image si NB3 échoue
        mock_fallback = AsyncMock(
            side_effect=[ProviderError("429"), (b"\x89PNG\r\n\x1a\nfb", "image/png")]
        )
        with patch.object(providers, "generate_image", mock_fallback):
            res_fb = asyncio.run(
                execute_chat_studio_tool(
                    "studio_images",
                    {
                        "operation": "generate",
                        "mode": "illustration_nb3",
                        "prompt": "Cycle de Krebs",
                        "aspect_ratio": "4:3",
                    },
                    ctx,
                )
            )
        assert res_fb["generated"] is True
        assert res_fb["engine"] == "google/gemini-3-pro-image"
        assert mock_fallback.await_count == 2


def test_disabled_modules_filter_chat_tools_and_slash_commands():
    from app.chat_studio_agent import detect_studio_tool_domains, parse_explicit_slash_command

    # Sans désactivation : finance & hermes détectés
    assert "finance" in detect_studio_tool_domains("Ouvre le screener boursier")
    assert parse_explicit_slash_command("/finance AAPL") is not None
    assert parse_explicit_slash_command("/hermes vérifie les tâches") is not None

    # Avec finance et hermes désactivés : ignorés (slash et langage naturel)
    disabled = ["finance", "hermes"]
    assert "finance" not in detect_studio_tool_domains("Ouvre le screener boursier", disabled_modules=disabled)
    assert parse_explicit_slash_command("/finance AAPL", disabled_modules=disabled) is None
    assert parse_explicit_slash_command("/bourse LVMH", disabled_modules=disabled) is None
    assert parse_explicit_slash_command("/hermes vérifie", disabled_modules=disabled) is None
    assert "workspace" not in detect_studio_tool_domains("Demande à Hermes de regarder", disabled_modules=disabled)

    # Les modules actifs et les outils cœur (mémoire, compétences, espaces) restent actifs
    assert "images" in detect_studio_tool_domains("Génère une image de montagne", disabled_modules=disabled)
    assert parse_explicit_slash_command("/memoire", disabled_modules=disabled) is not None
    assert parse_explicit_slash_command("/image un chat", disabled_modules=disabled) is not None


def test_new_domains_slash_commands_and_disabled_modules_routing():
    assert parse_explicit_slash_command("/cockpit") == ("finance", "studio_finance", {"tab": "cockpit"})
    assert parse_explicit_slash_command("/journal") == ("finance", "studio_finance", {"tab": "journal"})
    assert parse_explicit_slash_command("/portefeuille") == ("finance", "studio_finance", {"tab": "portfolio"})
    assert parse_explicit_slash_command("/oscours Dérivées") == (
        "courses",
        "studio_courses",
        {"operation": "open_oscours", "query": "Dérivées"},
    )
    assert parse_explicit_slash_command("/prononciation anglais") == (
        "language",
        "studio_language",
        {"operation": "open_studio", "tab": "pronunciation", "language": "anglais"},
    )
    assert parse_explicit_slash_command("/code python") == (
        "code",
        "studio_code",
        {"operation": "open_studio", "tech": "python"},
    )
    assert parse_explicit_slash_command("/arene IA") == (
        "arena",
        "studio_arena",
        {"operation": "open_studio", "query": "IA"},
    )
    assert parse_explicit_slash_command("/voix Intro") == (
        "sound",
        "studio_sound",
        {"operation": "open_studio", "tab": "voice", "prompt": "Intro"},
    )
    assert parse_explicit_slash_command("/bd Espace") == (
        "images",
        "studio_images",
        {"operation": "open_studio", "mode": "comic", "prompt": "Espace"},
    )

    assert "courses" in detect_studio_tool_domains("Quelles flashcards dois-je réviser aujourd'hui ?")
    assert "courses" in detect_studio_tool_domains("Lance le mode Oscours sur les suites")
    assert "language" in detect_studio_tool_domains("Je veux travailler ma prononciation")
    assert "code" in detect_studio_tool_domains("Ouvre mes parcours code")
    assert "arena" in detect_studio_tool_domains("Lis le verdict du débat dans l'arène")
    assert "finance" in detect_studio_tool_domains("Consulte le journal de la bourse")

    # Respect strict de disabled_modules
    assert parse_explicit_slash_command("/oscours", disabled_modules=["learn"]) is None
    assert parse_explicit_slash_command("/prononciation", disabled_modules=["language"]) is None
    assert parse_explicit_slash_command("/code", disabled_modules=["code"]) is None
    assert parse_explicit_slash_command("/arene", disabled_modules=["arena"]) is None
    assert "courses" not in detect_studio_tool_domains("Lance Oscours", disabled_modules=["learn"])
    assert "arena" not in detect_studio_tool_domains("Ouvre l'arène", disabled_modules=["arena"])
