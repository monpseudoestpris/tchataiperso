import base64
import json
import struct
from pathlib import Path

import httpx
import pytest

from app import google_audio_vertex
from app.config import Settings
from app.models import User


def _fake_wav(pcm_len: int = 160) -> bytes:
    # Valid minimal RIFF/WAVE header + PCM payload
    data_size = pcm_len
    riff_size = 36 + data_size
    return (
        b"RIFF"
        + struct.pack("<I", riff_size)
        + b"WAVEfmt "
        + struct.pack("<IHHIIHH", 16, 1, 1, 24000, 48000, 2, 16)
        + b"data"
        + struct.pack("<I", data_size)
        + (b"\x01\x00" * (pcm_len // 2))
    )


def _fake_mp3() -> bytes:
    return b"ID3\x03\x00\x00\x00\x00\x00\x00" + b"\xff\xfb\x90\x00" + (b"\x00" * 64)


@pytest.mark.asyncio
async def test_lyria_4_generate_content_audio_lyrics_and_404_fallback(monkeypatch):
    settings = Settings(
        _env_file=None,
        google_cloud_mode="vertex_oauth",
        google_cloud_project="test-gcp-proj",
        demo_mode=False,
    )

    async def fake_token(_s):
        return "fake-oauth-token", "test-gcp-proj"

    monkeypatch.setattr(google_audio_vertex, "get_google_cloud_access_token", fake_token)

    seen_urls: list[str] = []
    seen_bodies: list[dict] = []

    class MockTransport(httpx.AsyncBaseTransport):
        async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
            seen_urls.append(str(request.url))
            seen_bodies.append(json.loads(request.content.decode("utf-8")))
            if len(seen_urls) == 1:
                return httpx.Response(404, json={"error": {"message": "not found in global"}})
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {"text": "[Couplet 1]\nSous la pluie de Paris"},
                                    {
                                        "inlineData": {
                                            "mimeType": "audio/mpeg",
                                            "data": base64.b64encode(_fake_mp3()).decode("ascii"),
                                        }
                                    },
                                ]
                            }
                        }
                    ]
                },
            )

    real_async_client = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real_async_client(transport=MockTransport()))

    audio, mime, meta = await google_audio_vertex.generate_vertex_music(
        settings,
        "Chanson électro-pop française lumineuse",
        model_id="google/lyria-4",
        duration_seconds=90,
        force_instrumental=False,
        lyrics="[Refrain]\nOn danse sous les étoiles",
        negative_prompt="heavy metal",
        output_format="mp3_48000_192",
    )

    assert mime == "audio/mpeg"
    assert audio.startswith(b"ID3")
    assert len(seen_urls) == 2
    assert "/v1beta1/projects/test-gcp-proj/locations/global/publishers/google/models/lyria-4:generateContent" in seen_urls[0]
    assert ":generateContent" in seen_urls[1]
    assert seen_bodies[1]["generationConfig"]["responseModalities"] == ["AUDIO", "TEXT"]
    sent_prompt = seen_bodies[1]["contents"][0]["parts"][0]["text"]
    assert "Chanson électro-pop française lumineuse" in sent_prompt
    assert "On danse sous les étoiles" in sent_prompt
    assert "heavy metal" in sent_prompt
    assert meta["provider"] == "google_vertex"
    assert "Sous la pluie de Paris" in meta["generated_lyrics"]


@pytest.mark.asyncio
async def test_lyria_2_predict_seed_vs_sample_count(monkeypatch):
    settings = Settings(
        _env_file=None,
        google_cloud_mode="vertex_oauth",
        google_cloud_project="test-gcp-proj",
        demo_mode=False,
    )

    async def fake_token(_s):
        return "fake-oauth-token", "test-gcp-proj"

    monkeypatch.setattr(google_audio_vertex, "get_google_cloud_access_token", fake_token)

    captured: list[tuple[str, dict]] = []

    class MockTransport(httpx.AsyncBaseTransport):
        async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
            captured.append((str(request.url), json.loads(request.content.decode("utf-8"))))
            return httpx.Response(
                200,
                json={
                    "predictions": [
                        {
                            "audioContent": base64.b64encode(_fake_wav()).decode("ascii"),
                            "mimeType": "audio/wav",
                        }
                    ]
                },
            )

    real_async_client = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real_async_client(transport=MockTransport()))

    audio1, mime1, meta1 = await google_audio_vertex.generate_vertex_music(
        settings,
        "Warm lo-fi piano",
        model_id="google/lyria-002",
        negative_prompt="drums",
        seed=42,
    )
    assert mime1 == "audio/wav"
    assert audio1.startswith(b"RIFF")
    assert meta1["seed"] == 42
    url1, body1 = captured[0]
    assert "/v1/projects/test-gcp-proj/locations/us-central1/publishers/google/models/lyria-002:predict" in url1
    assert body1["instances"][0]["seed"] == 42
    assert body1["instances"][0]["negative_prompt"] == "drums"
    assert "sample_count" not in body1["parameters"]

    await google_audio_vertex.generate_vertex_music(
        settings,
        "Warm lo-fi piano",
        model_id="google/lyria-002",
        seed=None,
    )
    _url2, body2 = captured[1]
    assert body2["parameters"] == {"sample_count": 1}
    assert "seed" not in body2["instances"][0]


@pytest.mark.asyncio
async def test_vertex_sound_effect_adds_non_musical_directives(monkeypatch):
    settings = Settings(
        _env_file=None,
        google_cloud_mode="vertex_api_key",
        vertex_api_key="fake-vkey",
        demo_mode=False,
    )
    captured: list[dict] = []

    class MockTransport(httpx.AsyncBaseTransport):
        async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
            captured.append(json.loads(request.content.decode("utf-8")))
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {
                                        "inlineData": {
                                            "mimeType": "audio/mpeg",
                                            "data": base64.b64encode(_fake_mp3()).decode("ascii"),
                                        }
                                    }
                                ]
                            }
                        }
                    ]
                },
            )

    real_async_client = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real_async_client(transport=MockTransport()))

    audio, mime, meta = await google_audio_vertex.generate_vertex_sound_effect(
        settings,
        "Pluie battante sur un toit de tôle",
        model_id="google/lyria-3-clip-preview",
        duration_seconds=20,
        loop=True,
    )
    assert mime == "audio/mpeg"
    assert audio.startswith(b"ID3")
    assert meta["sfx_mode"] == "ambient_soundscape"
    sent = captured[0]["contents"][0]["parts"][0]["text"]
    assert "non-musical" in sent
    assert "seamless looping" in sent


@pytest.mark.asyncio
async def test_gemini_38_tts_solo_and_dialogue_multispeaker(monkeypatch):
    settings = Settings(
        _env_file=None,
        google_cloud_mode="vertex_oauth",
        google_cloud_project="test-gcp-proj",
        demo_mode=False,
    )

    async def fake_token(_s):
        return "fake-oauth-token", "test-gcp-proj"

    monkeypatch.setattr(google_audio_vertex, "get_google_cloud_access_token", fake_token)

    captured: list[tuple[str, dict]] = []

    class MockTransport(httpx.AsyncBaseTransport):
        async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
            captured.append((str(request.url), json.loads(request.content.decode("utf-8"))))
            pcm = b"\x01\x00" * 240
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {
                                        "inlineData": {
                                            "mimeType": "audio/L16;codec=pcm;rate=24000",
                                            "data": base64.b64encode(pcm).decode("ascii"),
                                        }
                                    }
                                ]
                            }
                        }
                    ]
                },
            )

    real_async_client = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real_async_client(transport=MockTransport()))

    wav_solo, mime_solo, meta_solo = await google_audio_vertex.generate_vertex_voice(
        settings,
        "Bonjour ! [rire] Comment ça va ?",
        model_id="google/gemini-3.8-flash-tts",
        voice_name="Kore",
        speaker_mode="single",
        tone="warm",
        language_code="fr-FR",
    )
    assert mime_solo == "audio/wav"
    assert wav_solo.startswith(b"RIFF")
    assert meta_solo["voice_name"] == "Kore"
    assert "/v1beta1/" in captured[0][0]
    assert "[rire]" in captured[0][1]["contents"][0]["parts"][0]["text"]
    assert captured[0][1]["generationConfig"]["speechConfig"]["voiceConfig"]["prebuiltVoiceConfig"]["voiceName"] == "Kore"

    wav_dial, mime_dial, meta_dial = await google_audio_vertex.generate_vertex_voice(
        settings,
        "Alice: Salut !\nMarc: Ça va super.",
        model_id="google/gemini-3.8-flash-tts",
        voice_name="Aoede",
        voice_name_b="Puck",
        speaker_mode="dialogue",
        language_code="fr-FR",
    )
    assert mime_dial == "audio/wav"
    assert wav_dial.startswith(b"RIFF")
    assert meta_dial["speaker_mode"] == "dialogue"
    assert meta_dial["voice_name_b"] == "Puck"
    ms_cfg = captured[1][1]["generationConfig"]["speechConfig"]["multiSpeakerVoiceConfig"]["speakerVoiceConfigs"]
    assert ms_cfg[0]["speaker"] == "Alice"
    assert ms_cfg[0]["voiceConfig"]["prebuiltVoiceConfig"]["voiceName"] == "Aoede"
    assert ms_cfg[1]["speaker"] == "Marc"
    assert ms_cfg[1]["voiceConfig"]["prebuiltVoiceConfig"]["voiceName"] == "Puck"


@pytest.mark.asyncio
async def test_chirp3_hd_dialogue_assembly(monkeypatch):
    settings = Settings(
        _env_file=None,
        google_cloud_mode="vertex_oauth",
        google_cloud_project="test-gcp-proj",
        demo_mode=False,
    )

    async def fake_token(_s):
        return "fake-oauth-token", "test-gcp-proj"

    monkeypatch.setattr(google_audio_vertex, "get_google_cloud_access_token", fake_token)

    calls: list[tuple[str, dict, str]] = []

    class MockTransport(httpx.AsyncBaseTransport):
        async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
            calls.append((
                str(request.url),
                json.loads(request.content.decode("utf-8")),
                request.headers.get("x-goog-user-project", ""),
            ))
            return httpx.Response(
                200,
                json={"audioContent": base64.b64encode(_fake_wav(120)).decode("ascii")},
            )

    real_async_client = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real_async_client(transport=MockTransport()))

    wav_bytes, mime, _meta = await google_audio_vertex.generate_vertex_voice(
        settings,
        "A: Bonjour\nB: Salut",
        model_id="google/chirp3-hd",
        voice_name="Aoede",
        voice_name_b="Charon",
        speaker_mode="dialogue",
        language_code="fr-FR",
    )
    assert mime == "audio/wav"
    assert wav_bytes.startswith(b"RIFF")
    assert len(calls) == 2
    assert calls[0][0] == "https://texttospeech.googleapis.com/v1/text:synthesize"
    assert calls[0][2] == "test-gcp-proj"
    assert calls[0][1]["voice"]["name"] == "fr-FR-Chirp3-HD-Aoede"
    assert calls[1][1]["voice"]["name"] == "fr-FR-Chirp3-HD-Charon"


@pytest.mark.asyncio
async def test_rejects_invalid_audio_magic_bytes(monkeypatch):
    settings = Settings(
        _env_file=None,
        google_cloud_mode="vertex_api_key",
        vertex_api_key="fake-vkey",
        demo_mode=False,
    )

    class MockTransport(httpx.AsyncBaseTransport):
        async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {
                                        "inlineData": {
                                            "mimeType": "audio/mpeg",
                                            "data": base64.b64encode(b"<html>not audio</html>").decode("ascii"),
                                        }
                                    }
                                ]
                            }
                        }
                    ]
                },
            )

    real_async_client = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real_async_client(transport=MockTransport()))

    with pytest.raises(google_audio_vertex.ProviderError):
        await google_audio_vertex.generate_vertex_music(
            settings,
            "Test track",
            model_id="google/lyria-4",
        )


def test_sounds_api_with_vertex_only_and_bola_isolation(tmp_path: Path, monkeypatch):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        database_url=f"sqlite:///{tmp_path}/vertex_sounds.db",
        google_cloud_mode="vertex_api_key",
        vertex_api_key="fake-vkey",
        eleven_labs_key="",
        demo_mode=False,
    )

    async def fake_music(*_args, **kwargs):
        return _fake_mp3(), "audio/mpeg", {
            "provider": "google_vertex",
            "generated_lyrics": "[Verse]\nHello Lyria 4",
        }

    async def fake_voice(*_args, **kwargs):
        return _fake_wav(), "audio/wav", {
            "provider": "google_vertex",
            "voice_name": kwargs.get("voice_name") or "Aoede",
            "speaker_mode": kwargs.get("speaker_mode") or "single",
            "language_code": kwargs.get("language_code") or "fr-FR",
        }

    async def fake_sfx(*_args, **kwargs):
        return _fake_mp3(), "audio/mpeg", {
            "provider": "google_vertex",
            "sfx_mode": "ambient_soundscape",
        }

    from app.routers import sounds as sounds_router

    monkeypatch.setattr(sounds_router, "generate_vertex_music", fake_music)
    monkeypatch.setattr(sounds_router, "generate_vertex_voice", fake_voice)
    monkeypatch.setattr(sounds_router, "generate_vertex_sound_effect", fake_sfx)

    from test_api import authenticated_client

    with authenticated_client(settings) as client:
        cfg = client.get("/api/config").json()
        assert cfg["features"]["sound_effects"] is True
        assert cfg["features"]["music_generation"] is True
        assert cfg["features"]["voice_studio"] is True

        cat = client.get("/api/sounds/models").json()
        assert cat["providers"]["google_vertex"] is True
        assert cat["providers"]["elevenlabs"] is False
        assert cat["defaults"]["music"] == "google/lyria-4"
        assert any(m["id"] == "google/lyria-4" and m["available"] is True for m in cat["music"])
        assert any(m["id"] == "music_v1" and m["available"] is False for m in cat["music"])

        # 1. Create Lyria 4 music
        m_res = client.post(
            "/api/sounds",
            json={
                "prompt": "Épopée synthwave lumineuse",
                "sound_type": "music",
                "model_id": "google/lyria-4",
                "duration_seconds": 60,
                "instrumental": False,
                "output_format": "mp3_48000_192",
            },
        )
        assert m_res.status_code == 201
        m_data = m_res.json()
        assert m_data["provider"] == "google_vertex"
        assert m_data["model_id"] == "google/lyria-4"
        assert m_data["metadata"]["generated_lyrics"] == "[Verse]\nHello Lyria 4"

        # 2. Create Gemini 3.8 TTS voice
        v_res = client.post(
            "/api/sounds",
            json={
                "prompt": "Bienvenue dans le studio vocal.",
                "sound_type": "voice",
                "model_id": "google/gemini-3.8-flash-tts",
                "voice_name": "Kore",
                "speaker_mode": "single",
                "language_code": "fr-FR",
                "output_format": "wav_24000",
            },
        )
        assert v_res.status_code == 201
        v_data = v_res.json()
        assert v_data["sound_type"] == "voice"
        assert v_data["filename"].endswith(".wav")
        assert v_data["metadata"]["voice_name"] == "Kore"

        # 3. Create Lyria 3 Clip ambiance SFX without ELEVEN_LABS_KEY
        s_res = client.post(
            "/api/sounds",
            json={
                "prompt": "Pluie douce sur la forêt",
                "sound_type": "sound_effect",
                "model_id": "google/lyria-3-clip-preview",
                "duration_seconds": 20,
                "output_format": "mp3_48000_192",
            },
        )
        assert s_res.status_code == 201
        assert s_res.json()["provider"] == "google_vertex"

        assert len(client.get("/api/sounds?type=voice").json()) == 1
        assert len(client.get("/api/sounds?type=music").json()) == 1

        # 4. BOLA isolation check for another user
        from app.auth import hash_password
        sessions = client.app.state.sessions
        with sessions() as db:
            other = User(username="intruder_audio", password_hash=hash_password("other password 123"), is_admin=False)
            db.add(other)
            db.commit()

        from fastapi.testclient import TestClient
        origin = settings.origins[0]
        with TestClient(client.app, base_url=origin, headers={"Origin": origin}) as other_client:
            login_res = other_client.post(
                "/api/auth/login",
                json={"username": "intruder_audio", "password": "other password 123"},
            )
            assert login_res.status_code == 200
            assert other_client.get(f"/api/sounds/{v_data['id']}/file").status_code == 404
            assert other_client.delete(f"/api/sounds/{v_data['id']}").status_code == 404


def test_music_lyrics_generation_and_elevenlabs_lyrics_preservation(tmp_path: Path, monkeypatch):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        database_url=f"sqlite:///{tmp_path}/lyrics_flow.db",
        eleven_labs_key="fake-el-key",
        llm_api_key="fake-llm-key",
        demo_mode=False,
    )

    from app import providers
    from test_api import authenticated_client

    seen_calls: list[dict] = []

    async def fake_generate_lyrics(
        _settings,
        _model,
        prompt,
        *,
        duration_seconds=None,
        existing_lyrics=None,
        revision_note=None,
        language=None,
    ):
        seen_calls.append(
            {
                "prompt": prompt,
                "duration_seconds": duration_seconds,
                "existing_lyrics": existing_lyrics,
                "revision_note": revision_note,
            }
        )
        if revision_note:
            return "[Couplet 1]\nSur les toits de Paris\n[Refrain]\nRythme solaire jusqu'au matin"
        return "[Couplet 1]\nSous les néons de Paris\n[Refrain]\nOn danse jusqu'au jour"

    async def fake_translate_music(_settings, prompt):
        return "Luminous French synthpop at 116 BPM"

    captured_el_prompts: list[str] = []

    async def fake_generate_music(
        _settings,
        text,
        duration_seconds=None,
        force_instrumental=True,
        model_id=None,
        output_format="mp3_44100_128",
    ):
        captured_el_prompts.append(text)
        assert force_instrumental is False
        assert model_id == "music_v1"
        return _fake_mp3(), "audio/mpeg"

    monkeypatch.setattr(providers, "generate_music_lyrics", fake_generate_lyrics)
    monkeypatch.setattr(providers, "translate_music_prompt_to_english", fake_translate_music)
    monkeypatch.setattr(providers, "generate_music", fake_generate_music)

    with authenticated_client(settings) as client:
        # Step 1: initial lyrics generation
        lyr1 = client.post(
            "/api/sounds/lyrics",
            json={"prompt": "Chanson électro-pop à Paris", "duration_seconds": 60},
        )
        assert lyr1.status_code == 200
        assert "Sous les néons de Paris" in lyr1.json()["lyrics"]

        # Step 1b: targeted AI revision
        lyr2 = client.post(
            "/api/sounds/lyrics",
            json={
                "prompt": "Chanson électro-pop à Paris",
                "duration_seconds": 60,
                "existing_lyrics": lyr1.json()["lyrics"],
                "revision_note": "Rends le refrain plus solaire",
            },
        )
        assert lyr2.status_code == 200
        assert "Rythme solaire" in lyr2.json()["lyrics"]
        assert seen_calls[1]["revision_note"] == "Rends le refrain plus solaire"

        # Step 2: compose with validated lyrics on ElevenLabs (lyrics preserved verbatim)
        validated_lyrics = "[Refrain]\nSous le ciel de Paris, on chante ensemble"
        comp = client.post(
            "/api/sounds",
            json={
                "prompt": "Chanson électro-pop à Paris",
                "sound_type": "music",
                "model_id": "music_v1",
                "duration_seconds": 60,
                "instrumental": False,
                "lyrics": validated_lyrics,
                "output_format": "mp3_44100_128",
            },
        )
        assert comp.status_code == 201
        data = comp.json()
        assert data["metadata"]["lyrics"] == validated_lyrics
        assert validated_lyrics in captured_el_prompts[0]
        assert "Luminous French synthpop" in captured_el_prompts[0]


def test_music_lyrics_requires_real_llm_access(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        database_url=f"sqlite:///{tmp_path}/lyrics_demo.db",
        demo_mode=True,
    )
    from test_api import authenticated_client

    with authenticated_client(settings) as client:
        res = client.post("/api/sounds/lyrics", json={"prompt": "Ballade acoustique"})
        assert res.status_code == 503


@pytest.mark.asyncio
async def test_generate_music_lyrics_retries_when_llm_returns_only_instrumental_cues(monkeypatch):
    from app import providers_audio

    settings = Settings(
        _env_file=None,
        llm_api_key="fake-llm-key",
        demo_mode=False,
    )
    calls: list[dict] = []

    async def fake_post_chat(_settings, body, client=None):
        calls.append(body)
        if len(calls) == 1:
            content = (
                "Intro]\n[Guitare seule, fragile — ré mineur]\n\n"
                "[Couplet 1]\n[Arpèges réguliers, chaleur qui monte]\n\n"
                "[Refrain]\n[Accords plus amples, tension retenue]"
            )
        else:
            content = (
                "Intro]\n\n"
                "[Couplet 1]\n"
                "Sous la guitare fragile et le soir qui descend\n"
                "Les cordes brûlent encore sous nos doigts hésitants\n\n"
                "[Refrain]\n"
                "L'air devient brûlant dans la nuit qui s'étend\n"
                "On garde la flamme au-delà du silence"
            )
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})

    monkeypatch.setattr(providers_audio, "post_chat_completion", fake_post_chat)

    lyrics = await providers_audio.generate_music_lyrics(
        settings,
        "openai/gpt-4o-mini",
        "Guitare fragile en ré mineur, violoncelle brûlant, instrumental sans voix",
        duration_seconds=60,
    )
    assert len(calls) == 2
    assert "sans voix" not in calls[0]["messages"][1]["content"].lower()
    assert lyrics.startswith("[Intro]")
    assert "Sous la guitare fragile" in lyrics
    assert "On garde la flamme" in lyrics


@pytest.mark.asyncio
async def test_generate_music_lyrics_raises_if_retry_still_has_no_sung_lines(monkeypatch):
    from app import providers_audio

    settings = Settings(
        _env_file=None,
        llm_api_key="fake-llm-key",
        demo_mode=False,
    )

    async def fake_post_chat(_settings, body, client=None):
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": "[Couplet 1]\n[Guitare seule]\n[Refrain]\n[Violoncelle grave]"
                        }
                    }
                ]
            },
        )

    monkeypatch.setattr(providers_audio, "post_chat_completion", fake_post_chat)

    with pytest.raises(providers_audio.ProviderError):
        await providers_audio.generate_music_lyrics(
            settings,
            "openai/gpt-4o-mini",
            "Guitare en ré mineur",
            duration_seconds=60,
        )
