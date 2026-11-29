"""Test T1a : la locale TTS demandée est transmise à Gemini/Cloud TTS et validée (ADR-0014)."""

from __future__ import annotations

import asyncio
import base64
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest
from pydantic import SecretStr

from app.config import Settings
from app.voice import synthesize_speech_google


def _ok_response() -> AsyncMock:
    pcm_payload = base64.b64encode(b"\x01\x02" * 50).decode("ascii")
    resp = AsyncMock()
    resp.is_success = True
    resp.status_code = 200
    resp.json = lambda: {
        "candidates": [{"content": {"parts": [{"inlineData": {"mimeType": "audio/L16;codec=pcm;rate=24000", "data": pcm_payload}}]}}]
    }
    return resp


def test_synthesize_uses_requested_locale_and_rejects_invalid(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        demo_mode=False,
        google_api_key=SecretStr("unit-test-placeholder"),
    )
    with patch("httpx.AsyncClient.post", new=AsyncMock(return_value=_ok_response())) as mock_post:
        audio, mime = asyncio.run(
            synthesize_speech_google(settings, "Good morning", voice="Kore", language_code="en-GB")
        )
    assert mime == "audio/wav" and audio.startswith(b"RIFF")
    for call in mock_post.await_args_list:
        body = call.kwargs["json"]
        speech = body.get("generationConfig", {}).get("speechConfig", {})
        if "languageCode" in speech:
            assert speech["languageCode"] == "en-GB"
        if "voice" in body:
            assert body["voice"]["languageCode"] == "en-GB"

    with pytest.raises(ValueError):
        asyncio.run(synthesize_speech_google(settings, "x", language_code="en-GB; DROP"))
