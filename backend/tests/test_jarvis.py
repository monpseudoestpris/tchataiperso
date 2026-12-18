"""Tests unitaires et d'intégration du Mode Jarvis V1 (pipeline SSE temps réel, SentenceChunker, Google/ElevenLabs TTS)."""

from __future__ import annotations

import asyncio
import base64
import json
from pathlib import Path
import time
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.chat_studio_agent import parse_explicit_slash_command
from app.config import Settings
from app.jarvis import (
    ELEVENLABS_TTS_MODEL,
    SentenceChunker,
    build_jarvis_sampling_params,
    resolve_jarvis_realtime_model,
    stream_jarvis_turn,
)
from app.jarvis_actions import JARVIS_TASK_MANAGER
from app.jarvis_tools import (
    HybridStreamSplitter,
    build_jarvis_tools,
    format_persisted_hybrid_message,
)
from app.main import create_app
from app.voice import pcm_to_wav


def _make_settings(tmp_path: Path, **overrides) -> Settings:
    data = {
        "_env_file": None,
        "app_data_dir": tmp_path,
        "demo_mode": True,
        "cors_origins": "http://localhost:3001",
    }
    data.update(overrides)
    return Settings(**data)


def _setup_client(tmp_path: Path, **settings_overrides) -> TestClient:
    settings = _make_settings(tmp_path, **settings_overrides)
    app = create_app(settings)
    from app.auth import hash_password
    from app.models import Base, User

    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        db.add(
            User(
                username="tony",
                password_hash=hash_password("StarkJarvis123!"),
                is_admin=True,
                active=True,
            )
        )
        db.add(
            User(
                username="intruder",
                password_hash=hash_password("OtherPass123!"),
                is_admin=False,
                active=True,
            )
        )
        db.commit()

    client = TestClient(app)
    resp = client.post(
        "/api/auth/login",
        json={"username": "tony", "password": "StarkJarvis123!"},
        headers={"origin": "http://localhost:3001"},
    )
    assert resp.status_code == 200
    return client


def _parse_sse_events(raw_body: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    for block in raw_body.split("\n\n"):
        block = block.strip()
        if not block:
            continue
        ev_type = "message"
        data_lines: list[str] = []
        for line in block.splitlines():
            if line.startswith("event:"):
                ev_type = line[6:].strip()
            elif line.startswith("data:"):
                data_lines.append(line[5:].strip())
        if data_lines:
            events.append((ev_type, json.loads("\n".join(data_lines))))
    return events


def test_sentence_chunker_splits_sentences_and_preserves_decimals_and_abbreviations():
    chunker = SentenceChunker(min_chars=20, soft_max_chars=90, hard_max_chars=180)
    stream_tokens = [
        "Bonjour M. Stark, la ",
        "latence descend à 1.25 seconde ",
        "sur ce test ! ",
        "Je lance tout de suite la ",
        "vérification complète des capteurs.",
    ]
    emitted: list[str] = []
    for tok in stream_tokens:
        emitted.extend(chunker.push(tok))
    tail = chunker.flush()
    if tail:
        emitted.append(tail)

    assert len(emitted) == 2
    assert "M. Stark" in emitted[0]
    assert "1.25 seconde" in emitted[0]
    assert emitted[0].endswith("!")
    assert emitted[1].startswith("Je lance")


def test_sentence_chunker_cuts_long_clause_on_comma():
    chunker = SentenceChunker(min_chars=20, soft_max_chars=70, hard_max_chars=150)
    long_clause = (
        "J'ai analysé l'ensemble des mouvements sur ta liste de suivi européenne ce matin, "
        "et deux valeurs se distinguent nettement."
    )
    parts = chunker.push(long_clause)
    rem = chunker.flush()
    if rem:
        parts.append(rem)
    assert len(parts) >= 2
    assert parts[0].endswith(",")


def test_jarvis_sampling_and_slash_command(tmp_path: Path):
    settings = _make_settings(tmp_path)
    rt_model = resolve_jarvis_realtime_model(settings)
    assert rt_model

    assert build_jarvis_sampling_params("google/gemini-2.5-flash", realtime_mode=True) == {
        "temperature": 0.35,
        "reasoning_effort": "minimal",
    }
    assert build_jarvis_sampling_params("google/gemini-3.8-flash", realtime_mode=True) == {
        "temperature": 0.35,
    }
    assert build_jarvis_sampling_params("google/gemini-2.5-flash", realtime_mode=False) == {
        "temperature": 0.35,
    }

    parsed = parse_explicit_slash_command("/jarvis")
    assert parsed is not None
    domain, tool_name, args = parsed
    assert domain == "workspace"
    assert tool_name == "studio_workspace"
    assert args["target"] == "voice_fullscreen"


def test_jarvis_turn_demo_mode_audio_and_persistence(tmp_path: Path):
    client = _setup_client(tmp_path)

    cfg = client.get("/api/config").json()
    assert "jarvis" in cfg
    assert cfg["jarvis"]["enabled"] is True
    assert cfg["jarvis"]["default_google_voice"] == "Gacrux"
    # Invariance stricte du bloc historique `voice`
    assert cfg["voice"]["default_voice"] == "Aoede"

    conv = client.post(
        "/api/conversations",
        json={},
        headers={"origin": "http://localhost:3001"},
    ).json()
    conv_id = conv["id"]

    sample_wav = pcm_to_wav(b"\x01\x00" * 4000, sample_rate=16000)
    res = client.post(
        f"/api/conversations/{conv_id}/jarvis",
        data={"language": "fr", "model_mode": "realtime", "tts_provider": "google"},
        files={"audio": ("jarvis.wav", sample_wav, "audio/wav")},
        headers={"origin": "http://localhost:3001"},
    )
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("text/event-stream")

    events = _parse_sse_events(res.text)
    event_types = [t for t, _ in events]
    assert "user_transcript" in event_types
    assert "spoken_delta" in event_types
    assert "audio_chunk" in event_types
    assert event_types[-1] == "done"

    audio_chunks = [payload for t, payload in events if t == "audio_chunk"]
    assert len(audio_chunks) >= 1
    assert [c["index"] for c in audio_chunks] == list(range(len(audio_chunks)))
    decoded_wav = base64.b64decode(audio_chunks[0]["audio_b64"])
    assert decoded_wav.startswith(b"RIFF")

    done_payload = events[-1][1]
    messages = done_payload["conversation"]["messages"]
    assert len(messages) == 2
    assert messages[0]["role"] == "user"
    assert messages[1]["role"] == "assistant"


def test_jarvis_real_mode_mocked_elevenlabs_and_no_speech(tmp_path: Path):
    client = _setup_client(
        tmp_path,
        demo_mode=False,
        llm_api_key=SecretStr("sk-or-test-key"),
        mistral_api_key=SecretStr("mistral-test-key"),
        eleven_labs_key=SecretStr("xi-test-eleven-key"),
    )

    cfg = client.get("/api/config").json()
    assert cfg["jarvis"]["tts_providers"]["elevenlabs"] is True

    conv = client.post(
        "/api/conversations",
        json={},
        headers={"origin": "http://localhost:3001"},
    ).json()
    conv_id = conv["id"]

    # 1. Cas silence / aucune parole détectée -> événement `no_speech`, 0 message parasite en BDD
    with patch(
        "app.jarvis.transcribe_audio",
        new=AsyncMock(return_value={"text": "   ", "provider": "mistral", "model": "voxtral"}),
    ):
        silent_res = client.post(
            f"/api/conversations/{conv_id}/jarvis",
            files={"audio": ("jarvis.wav", pcm_to_wav(b"\x00\x00" * 1600), "audio/wav")},
            headers={"origin": "http://localhost:3001"},
        )
        assert silent_res.status_code == 200
        silent_events = _parse_sse_events(silent_res.text)
        assert [t for t, _ in silent_events] == ["status", "no_speech"]

    conv_detail = client.get(f"/api/conversations/{conv_id}").json()
    assert conv_detail["messages"] == []

    # 2. Cas réel mocké avec streaming LLM multi-phrases + ElevenLabs Flash v2.5
    async def _fake_single_llm_turn(*_args, **_kwargs):
        yield {"type": "delta", "text": "Salut, tous les systèmes "}
        yield {"type": "delta", "text": "sont nominaux aujourd'hui. "}
        yield {"type": "delta", "text": "On attaque quand tu veux."}
        yield {
            "type": "_turn_end",
            "content": "Salut, tous les systèmes sont nominaux aujourd'hui. On attaque quand tu veux.",
            "thought": "",
            "finish_reason": "stop",
            "tool_calls": [],
        }

    fake_mp3 = b"ID3-FAKE-MP3-AUDIO"
    mock_http_resp = MagicMock()
    mock_http_resp.status_code = 200
    mock_http_resp.content = fake_mp3
    mock_http_resp.headers = {"content-type": "audio/mpeg"}

    with (
        patch("app.jarvis_tools.finance_chat_agent._run_single_llm_turn", side_effect=_fake_single_llm_turn),
        patch("httpx.AsyncClient.post", new=AsyncMock(return_value=mock_http_resp)) as post_mock,
    ):
        res = client.post(
            f"/api/conversations/{conv_id}/jarvis",
            data={
                "text": "État des systèmes ?",
                "tts_provider": "elevenlabs",
                "voice": "onwK4e9ZLuTAKqWW03F9",
            },
            headers={"origin": "http://localhost:3001"},
        )
        assert res.status_code == 200
        events = _parse_sse_events(res.text)
        audio_events = [p for t, p in events if t == "audio_chunk"]
        assert len(audio_events) == 2
        assert audio_events[0]["mime_type"] == "audio/mpeg"
        assert base64.b64decode(audio_events[0]["audio_b64"]) == fake_mp3

        # Vérifier que le modèle ElevenLabs Flash v2.5 a bien été appelé
        called_kwargs = post_mock.call_args.kwargs
        assert called_kwargs["json"]["model_id"] == ELEVENLABS_TTS_MODEL

    # 3. Sécurité CSRF Origin & isolation locataire (`user_id`)
    no_origin = client.post(
        f"/api/conversations/{conv_id}/jarvis",
        data={"text": "Test sans origin"},
    )
    assert no_origin.status_code == 403

    client.post(
        "/api/auth/login",
        json={"username": "intruder", "password": "OtherPass123!"},
        headers={"origin": "http://localhost:3001"},
    )
    cross_tenant = client.post(
        f"/api/conversations/{conv_id}/jarvis",
        data={"text": "Accès interdit"},
        headers={"origin": "http://localhost:3001"},
    )
    assert cross_tenant.status_code == 404


def test_stt_auto_falls_back_from_mistral_401_to_google_default_model(tmp_path: Path):
    client = _setup_client(
        tmp_path,
        demo_mode=False,
        llm_models=json.dumps(
            [{"id": "google/gemini-3.5-flash-lite", "name": "Gemini 3.5 Flash Lite", "vision": True}]
        ),
        default_model="google/gemini-3.5-flash-lite",
        google_api_key=SecretStr("AIzaFakeGoogleKey"),
        mistral_api_key=SecretStr("ExpiredMistralKey"),
    )

    resp_mistral_401 = MagicMock()
    resp_mistral_401.is_success = False
    resp_mistral_401.status_code = 401
    resp_mistral_401.json.return_value = {"message": "Unauthorized"}
    resp_mistral_401.text = "Unauthorized"

    resp_google_200 = MagicMock()
    resp_google_200.is_success = True
    resp_google_200.status_code = 200
    resp_google_200.json.return_value = {
        "candidates": [
            {"content": {"parts": [{"text": "Jarvis tu m'entends maintenant ?"}]}}
        ]
    }

    with patch(
        "httpx.AsyncClient.post",
        new=AsyncMock(side_effect=[resp_mistral_401, resp_google_200]),
    ) as mock_post:
        res = client.post(
            "/api/voice/transcribe",
            files={"file": ("jarvis.wav", pcm_to_wav(b"\x01\x00" * 3200, sample_rate=16000), "audio/wav")},
            data={"language": "fr"},
            headers={"origin": "http://localhost:3001"},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["provider"] == "google"
        assert body["model"] == "google/gemini-3.8-flash"
        assert body["text"] == "Jarvis tu m'entends maintenant ?"
        assert mock_post.await_count == 2
        assert "gemini-3.8-flash:generateContent" in mock_post.await_args_list[1].args[0]


def test_stt_prioritizes_openrouter_voxtral_when_mistral_direct_401(tmp_path: Path):
    client = _setup_client(
        tmp_path,
        demo_mode=False,
        llm_api_key=SecretStr("sk-or-fake-voxtral-key"),
        mistral_api_key=SecretStr("ExpiredMistralDirectKey2"),
    )

    resp_mistral_401 = MagicMock()
    resp_mistral_401.is_success = False
    resp_mistral_401.status_code = 401
    resp_mistral_401.json.return_value = {"message": "Unauthorized"}
    resp_mistral_401.text = "Unauthorized"

    resp_voxtral_or = MagicMock()
    resp_voxtral_or.is_success = True
    resp_voxtral_or.status_code = 200
    resp_voxtral_or.json.return_value = {
        "choices": [{"message": {"content": "Affiche la tendance du CAC 40."}}]
    }

    loud_wav = pcm_to_wav(b"\x80\x12" * 4000, sample_rate=16000)
    with patch(
        "httpx.AsyncClient.post",
        new=AsyncMock(side_effect=[resp_mistral_401, resp_voxtral_or]),
    ) as mock_post:
        res = client.post(
            "/api/voice/transcribe",
            files={"file": ("jarvis.wav", loud_wav, "audio/wav")},
            data={"language": "fr"},
            headers={"origin": "http://localhost:3001"},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["provider"] == "voxtral_openrouter"
        assert body["model"] == "mistralai/voxtral-small-24b-2507"
        assert "OpenRouter" in body["route_label"]
        assert body["text"] == "Affiche la tendance du CAC 40."
        assert mock_post.await_count == 2

    # Le 2e appel ne perd plus de temps sur la clé Mistral expirée mémorisée en 401
    with patch(
        "httpx.AsyncClient.post",
        new=AsyncMock(return_value=resp_voxtral_or),
    ) as mock_post_2:
        res2 = client.post(
            "/api/voice/transcribe",
            files={"file": ("jarvis.wav", loud_wav, "audio/wav")},
            data={"language": "fr"},
            headers={"origin": "http://localhost:3001"},
        )
        assert res2.status_code == 200
        assert res2.json()["provider"] == "voxtral_openrouter"
        assert mock_post_2.await_count == 1


def test_hybrid_stream_splitter_handles_fragmented_marker():
    splitter = HybridStreamSplitter()
    chunks = [
        "Deux valeurs françaises sortent du lot sur le screener. ",
        "Je t'affiche le tableau complet.\n--",
        "-HUD-",
        "--\n\n| Action | Piotroski |\n| --- | --- |\n",
        "| [TotalEnergies](clair-finance://ticker/TTE.PA) | 8 |",
    ]
    spoken_acc = ""
    hud_acc = ""
    for ch in chunks:
        sp, hd = splitter.push(ch)
        spoken_acc += sp
        hud_acc += hd
    rem_sp, rem_hd = splitter.flush()
    spoken_acc += rem_sp
    hud_acc += rem_hd

    assert "---HUD---" not in spoken_acc
    assert "---HUD---" not in hud_acc
    assert spoken_acc == (
        "Deux valeurs françaises sortent du lot sur le screener. Je t'affiche le tableau complet."
    )
    assert hud_acc.startswith("| Action | Piotroski |")
    assert "clair-finance://ticker/TTE.PA" in hud_acc

    combined = format_persisted_hybrid_message(spoken_acc, hud_acc)
    assert "---HUD---" not in combined
    assert spoken_acc in combined
    assert "| [TotalEnergies](clair-finance://ticker/TTE.PA) | 8 |" in combined


def test_jarvis_v2_screener_tool_hybrid_output_and_speech_ack(tmp_path: Path):
    settings = _make_settings(
        tmp_path,
        demo_mode=False,
        llm_api_key=SecretStr("sk-or-test-key"),
        google_api_key=SecretStr("AIzaFakeGoogleTtsKey"),
    )
    tool_names = {t["function"]["name"] for t in build_jarvis_tools(settings)}
    assert "finance_screener_query" in tool_names
    assert "finance_get_stock_dossier" in tool_names
    assert "studio_finance" in tool_names
    assert "jarvis_delegate_hermes" in tool_names
    assert "jarvis_personal_notes" in tool_names
    assert "jarvis_personal_reminders" in tool_names
    assert "jarvis_trigger_webhook" in tool_names

    app = create_app(settings)
    from app.auth import hash_password
    from app.models import Base, Conversation, User

    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        u = User(username="stark", password_hash=hash_password("Pass123!"), is_admin=True, active=True)
        db.add(u)
        db.commit()
        db.refresh(u)
        user_id = u.id
        conv = Conversation(user_id=user_id, title="Screener vocal", model=settings.default_model)
        db.add(conv)
        db.commit()
        db.refresh(conv)
        conv_id = conv.id

    turn_counter = 0

    async def _fake_llm_turn(*_args, **_kwargs):
        nonlocal turn_counter
        turn_counter += 1
        if turn_counter == 1:
            yield {
                "type": "_turn_end",
                "content": "",
                "thought": "",
                "finish_reason": "tool_calls",
                "tool_calls": [
                    {
                        "id": "call_scr_1",
                        "type": "function",
                        "function": {
                            "name": "finance_screener_query",
                            "arguments": json.dumps(
                                {
                                    "country": "France",
                                    "rules": [{"kind": "metric", "field": "piotroski_f", "op": "gte", "value": 7}],
                                }
                            ),
                        },
                    }
                ],
            }
        else:
            yield {
                "type": "delta",
                "text": "J'ai filtré les actions françaises : TotalEnergies arrive en tête avec un Piotroski de huit. ",
            }
            yield {"type": "delta", "text": "Le tableau détaillé est affiché sur l'écran.\n---HUD---\n"}
            yield {
                "type": "delta",
                "text": "| Valeur | Piotroski |\n|---|---|\n| [TotalEnergies](clair-finance://ticker/TTE.PA) | 8 |\n\n[Ouvrir dans le Screener](clair-finance://screener)",
            }
            yield {
                "type": "_turn_end",
                "content": "ok",
                "thought": "",
                "finish_reason": "stop",
                "tool_calls": [],
            }

    async def _slow_screener(_fn_name, _args, ctx):
        ctx.consulted_tools.append("finance_screener_query")
        ctx.track_symbol("TTE.PA")
        await asyncio.sleep(0.08)
        return {
            "total_matched": 1,
            "items": [{"symbol": "TTE", "eod_ticker": "TTE.PA", "name": "TotalEnergies", "piotroski_f": 8}],
        }

    synthesized_texts: list[str] = []

    async def _fake_tts(_settings, seg_text, **_kw):
        synthesized_texts.append(seg_text)
        return pcm_to_wav(b"\x02\x00" * 400, sample_rate=16000), "audio/wav"

    async def _collect():
        raw_chunks: list[str] = []
        async for ch in stream_jarvis_turn(
            settings=settings,
            sessions=app.state.sessions,
            user_id=user_id,
            conversation_id=conv_id,
            text_input="Lance un screener France Piotroski >= 7",
            tts_provider="google",
            ack_delay_seconds=0.02,
        ):
            raw_chunks.append(ch)
        return _parse_sse_events("".join(raw_chunks))

    with (
        patch("app.jarvis_tools.finance_chat_agent._run_single_llm_turn", side_effect=_fake_llm_turn),
        patch("app.jarvis_tools.execute_finance_tool", side_effect=_slow_screener),
        patch("app.jarvis.synthesize_speech_google", side_effect=_fake_tts),
    ):
        events = asyncio.run(_collect())

    audio_events = [d for t, d in events if t == "audio_chunk"]
    hud_events = [d["text"] for t, d in events if t == "hud_delta"]
    spoken_events = [d["text"] for t, d in events if t == "spoken_delta"]
    done_ev = next(d for t, d in events if t == "done")

    # 1. L'accusé vocal d'attente `speech_ack` part en index 0, suivi des phrases orales (jamais le Markdown HUD !)
    assert len(audio_events) >= 2
    assert audio_events[0]["index"] == 0
    assert audio_events[0]["speech_ack"] is True
    assert "screener" in audio_events[0]["text"].lower()
    assert all("clair-finance://" not in txt for txt in synthesized_texts)
    assert all("|" not in txt for txt in synthesized_texts)

    # 2. Séparation stricte spoken_delta vs hud_delta
    assert "TotalEnergies" in "".join(spoken_events)
    assert "clair-finance://" not in "".join(spoken_events)
    assert "clair-finance://ticker/TTE.PA" in "".join(hud_events)
    assert "clair-finance://screener" in "".join(hud_events)

    # 3. Persistance propre en base avec sources Finance
    saved_msg = done_ev["message"]
    assert "---HUD---" not in saved_msg["content"]
    assert "clair-finance://ticker/TTE.PA" in saved_msg["content"]
    assert any(s.get("provider") == "finance_warehouse" for s in saved_msg["sources"])


def test_jarvis_v2_personal_actions_tenant_isolation_and_webhook_ssrf(tmp_path: Path):
    JARVIS_TASK_MANAGER.clear_for_tests()
    client = _setup_client(tmp_path)
    from app.jarvis_actions import (
        execute_personal_notes_tool,
        execute_personal_reminders_tool,
        execute_system_status_tool,
        execute_trigger_webhook_tool,
    )
    from app.models import User
    from sqlalchemy import select

    sessions = client.app.state.sessions
    settings = client.app.state.settings
    with sessions() as db:
        tony = db.scalar(select(User).where(User.username == "tony"))
        intruder = db.scalar(select(User).where(User.username == "intruder"))
        tony_id = tony.id
        intruder_id = intruder.id

    # 1. Notes & Rappels (échéance immédiate)
    note_res = execute_personal_notes_tool(
        sessions,
        tony_id,
        {"operation": "add", "title": "Watchlist IA", "content": "Surveiller ASML.AS sous 650 EUR"},
    )
    assert note_res["status"] == "saved"
    note_id = note_res["note"]["id"]

    rem_res = execute_personal_reminders_tool(
        sessions,
        tony_id,
        {"operation": "create", "title": "Clôture Euronext", "delay_seconds": 0.01},
    )
    assert rem_res["status"] == "scheduled"
    rem_id = rem_res["reminder"]["id"]
    time.sleep(0.03)

    state_res = client.get("/api/jarvis/state").json()
    assert len(state_res["notes"]) == 1
    assert len(state_res["due_reminders"]) == 1
    assert state_res["due_reminders"][0]["announced"] is False

    # Ack puis dismiss du rappel
    assert client.post(
        f"/api/jarvis/reminders/{rem_id}/ack",
        headers={"origin": "http://localhost:3001"},
    ).status_code == 200
    assert client.get("/api/jarvis/state").json()["due_reminders"][0]["announced"] is True

    # Diagnostic système interne sans shell
    sys_status = asyncio.run(execute_system_status_tool(settings, sessions, tony_id))
    assert sys_status["database"] == "healthy"
    assert sys_status["user_workspace"]["jarvis_notes"] == 1

    # Webhook nommé enregistré par Tony, refus d'un slug inconnu
    wh_create = client.post(
        "/api/jarvis/webhooks",
        json={"slug": "bureau-led", "label": "LED Bureau", "target_url": "https://example.com/hook"},
        headers={"origin": "http://localhost:3001"},
    )
    assert wh_create.status_code == 200
    unknown_wh = asyncio.run(
        execute_trigger_webhook_tool(sessions, tony_id, {"slug": "inexistant"})
    )
    assert "error" in unknown_wh
    assert "bureau-led" in unknown_wh["available_slugs"]

    # 2. Isolation locataire (`intruder` non-admin) + blocage SSRF sur IP privée
    client.post(
        "/api/auth/login",
        json={"username": "intruder", "password": "OtherPass123!"},
        headers={"origin": "http://localhost:3001"},
    )
    intruder_state = client.get("/api/jarvis/state").json()
    assert intruder_state["notes"] == []
    assert intruder_state["active_reminders"] == []
    assert intruder_state["webhooks"] == []

    # Suppression inter-locataire refusée (404)
    assert (
        client.delete(
            f"/api/jarvis/notes/{note_id}",
            headers={"origin": "http://localhost:3001"},
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/api/jarvis/reminders/{rem_id}/dismiss",
            headers={"origin": "http://localhost:3001"},
        ).status_code
        == 404
    )

    # Utilisateur non-admin bloqué par l'anti-SSRF s'il tente d'enregistrer une URL privée/loopback
    ssrf_attempt = client.post(
        "/api/jarvis/webhooks",
        json={"slug": "ssrf-local", "label": "Local", "target_url": "http://127.0.0.1:8080/admin"},
        headers={"origin": "http://localhost:3001"},
    )
    assert ssrf_attempt.status_code == 422


def test_jarvis_v2_background_hermes_delegation(tmp_path: Path):
    JARVIS_TASK_MANAGER.clear_for_tests()
    client = _setup_client(tmp_path)
    from app.models import User
    from sqlalchemy import select

    sessions = client.app.state.sessions
    settings = client.app.state.settings
    with sessions() as db:
        tony = db.scalar(select(User).where(User.username == "tony"))
        tony_id = tony.id

    async def _fake_hermes_mission(**_kwargs):
        yield {"type": "step", "id": "s1", "title": "Collecte des publications européennes"}
        await asyncio.sleep(0.02)
        yield {"type": "delta", "text": "ASML et Schneider Electric conservent les meilleures marges opérationnelles."}
        yield {"type": "done", "content": "ASML et Schneider Electric conservent les meilleures marges opérationnelles."}

    async def _run_and_wait():
        with patch("app.jarvis_actions.stream_hermes_mission", side_effect=_fake_hermes_mission):
            task = JARVIS_TASK_MANAGER.launch_hermes_task(
                settings=settings,
                sessions=sessions,
                user_id=tony_id,
                conversation_id=None,
                prompt="Compare les marges d'ASML et Schneider Electric sur 5 ans",
                title="Comparatif ASML vs Schneider",
            )
            assert task.runner is not None
            await task.runner
            return task.id

    task_id = asyncio.run(_run_and_wait())

    st = client.get("/api/jarvis/state").json()
    assert len(st["tasks"]) == 1
    assert st["tasks"][0]["id"] == task_id
    assert st["tasks"][0]["status"] == "completed"
    assert st["tasks"][0]["notified"] is False
    assert "ASML" in st["tasks"][0]["result_markdown"]
    assert "écran HUD" in st["tasks"][0]["spoken_summary"]

    ack_resp = client.post(
        f"/api/jarvis/tasks/{task_id}/ack",
        headers={"origin": "http://localhost:3001"},
    )
    assert ack_resp.status_code == 200
    assert client.get("/api/jarvis/state").json()["tasks"][0]["notified"] is True
    JARVIS_TASK_MANAGER.clear_for_tests()


def test_jarvis_personas_catalog_default_british_butler(tmp_path: Path):
    from app.jarvis_personas import (
        DEFAULT_JARVIS_PERSONA_ID,
        JARVIS_PERSONAS,
        build_jarvis_system_prompt,
        resolve_jarvis_persona,
    )
    from app.voice import is_valid_voice_id

    assert DEFAULT_JARVIS_PERSONA_ID == "british_butler"
    assert len(JARVIS_PERSONAS) == 11

    # Chaque personnalité possède sa propre voix Google TTS valide et son propre visuel animé
    voices = [p["default_google_voice"] for p in JARVIS_PERSONAS]
    visuals = [p["visual_variant"] for p in JARVIS_PERSONAS]
    assert len(set(voices)) == len(JARVIS_PERSONAS)
    assert len(set(visuals)) == len(JARVIS_PERSONAS)
    assert all(is_valid_voice_id(v) for v in voices)

    british = resolve_jarvis_persona("british_butler")
    assert british["default_google_voice"] == "Gacrux"
    assert "majordome" in british["prompt"].lower()
    assert "vouvoi" in british["prompt"].lower()

    # Fallback sécurisé sur une personnalité inconnue
    assert resolve_jarvis_persona("unknown_persona_xyz")["id"] == "british_butler"
    assert "Majordome British" in build_jarvis_system_prompt("british_butler")
    assert "IA Sarcastique (TARS)" in build_jarvis_system_prompt("robot_sarcastique")

    client = _setup_client(tmp_path)
    cfg = client.get("/api/config").json()
    assert cfg["jarvis"]["default_persona"] == "british_butler"
    assert len(cfg["jarvis"]["personas"]) == 11
    assert cfg["jarvis"]["personas"][0]["id"] == "british_butler"
    assert cfg["jarvis"]["personas"][0]["default_google_voice"] == "Gacrux"
    assert cfg["jarvis"]["personas"][0]["visual_variant"] == "british_butler"


def test_lan_ca_certificate_endpoint_serves_public_cert_and_rejects_private_key(tmp_path: Path, monkeypatch):
    client = _setup_client(tmp_path)

    # 1. Fichier absent -> 404 explicite
    missing_cert = tmp_path / "missing-ca.crt"
    monkeypatch.setenv("CLAIR_LAN_CA_PATH", str(missing_cert))
    r_missing = client.get("/api/system/lan-ca.crt")
    assert r_missing.status_code == 404

    # 2. Certificat public valide -> 200 x509
    valid_cert = tmp_path / "clair-lan-ca.crt"
    valid_cert.write_text("-----BEGIN CERTIFICATE-----\nMIIBFAKECERT==\n-----END CERTIFICATE-----\n", encoding="utf-8")
    monkeypatch.setenv("CLAIR_LAN_CA_PATH", str(valid_cert))
    r_ok = client.get("/api/system/lan-ca.crt")
    assert r_ok.status_code == 200
    assert r_ok.headers["content-type"].startswith("application/x-x509-ca-cert")
    assert "BEGIN CERTIFICATE" in r_ok.text

    # 3. Garde-fou adversarial : rejet strict (500) si une clé privée s'y glisse par erreur
    leaked_file = tmp_path / "bad-ca.crt"
    leaked_file.write_text(
        "-----BEGIN CERTIFICATE-----\nFAKE\n-----END CERTIFICATE-----\n-----BEGIN PRIVATE KEY-----\nSECRET\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("CLAIR_LAN_CA_PATH", str(leaked_file))
    r_bad = client.get("/api/system/lan-ca.crt")
    assert r_bad.status_code == 500
    assert "SECRET" not in r_bad.text







def test_jarvis_all_11_personas_and_new_tools_wiring(tmp_path: Path):
    from app.config import Settings
    from app.jarvis_personas import JARVIS_PERSONAS, build_jarvis_system_prompt
    from app.jarvis_tools import build_jarvis_tools, pick_tool_speech_ack

    assert len(JARVIS_PERSONAS) == 11
    for p in JARVIS_PERSONAS:
        prompt = build_jarvis_system_prompt(p["id"])
        assert "finance_get_portfolios" in prompt
        assert "finance_get_journal" in prompt
        assert "studio_courses" in prompt
        assert "studio_language" in prompt
        assert "studio_code" in prompt
        assert "studio_arena" in prompt
        assert "studio_notes" in prompt

    settings = Settings(_env_file=None, app_data_dir=tmp_path / "app", demo_mode=False, web_search_enabled=True)
    all_names = {t["function"]["name"] for t in build_jarvis_tools(settings)}
    expected_new = {
        "finance_get_portfolios",
        "finance_get_journal",
        "finance_get_stock_slides",
        "finance_save_screener",
        "finance_compute_buy_levels",
        "studio_notes",
        "studio_sound",
        "studio_workspace",
        "studio_courses",
        "studio_language",
        "studio_code",
        "studio_arena",
    }
    assert expected_new.issubset(all_names)

    # Filtrage strict par disabled_modules
    filtered_names = {
        t["function"]["name"]
        for t in build_jarvis_tools(settings, disabled_modules=["finance", "learn", "language", "code", "arena", "hermes"])
    }
    assert "finance_get_portfolios" not in filtered_names
    assert "finance_save_screener" not in filtered_names
    assert "studio_finance" not in filtered_names
    assert "studio_courses" not in filtered_names
    assert "studio_language" not in filtered_names
    assert "studio_code" not in filtered_names
    assert "studio_arena" not in filtered_names
    assert "jarvis_delegate_hermes" not in filtered_names
    assert "studio_notes" in filtered_names

    assert "portefeuilles" in pick_tool_speech_ack("finance_get_portfolios").lower()
    assert "journal" in pick_tool_speech_ack("finance_get_journal").lower()
    assert "cours" in pick_tool_speech_ack("studio_courses").lower()
