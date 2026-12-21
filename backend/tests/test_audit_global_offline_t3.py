"""Tests de régression Hors-Ligne Global Backend — Audit T3a & T3b."""

from __future__ import annotations

import asyncio
from pathlib import Path

import pytest

from app import (
    api_key_tester,
    blog,
    google_deep_research,
    hermes_agent,
    hermes_tools,
    jarvis,
    openrouter,
    youtube_channels,
)
from app.config import Settings
from app.flashback import course_youtube_curator
from app.flashback.ingestion import ssrf_guard, youtube_transcript
from app.offline_mode import OfflineModeError, request_offline_scope, set_offline_mode


def test_t3a_hermes_jarvis_deep_research_blocked_offline(tmp_path: Path) -> None:
    s = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=False)
    set_offline_mode(s, True)
    try:
        # 1. Hermes probe retourne mode="offline" sans sonder le réseau
        probe = asyncio.run(hermes_agent.probe_hermes_gateway(s))
        assert probe["mode"] == "offline"
        assert probe["reachable"] is False

        # 2. Hermes GitHub tool lève OfflineModeError
        with request_offline_scope("1"):
            with pytest.raises(OfflineModeError):
                asyncio.run(hermes_tools._inspect_github_repo("owner/repo"))

        # 3. Jarvis ElevenLabs TTS lève OfflineModeError
        with pytest.raises(OfflineModeError):
            asyncio.run(jarvis.synthesize_speech_elevenlabs(s, "Bonjour"))

        # 4. Google Deep Research lève OfflineModeError
        with pytest.raises(OfflineModeError):
            asyncio.run(google_deep_research.plan_google_deep_research(s, "Test query"))
    finally:
        set_offline_mode(s, False)


def test_t3b_flashback_youtube_blog_openrouter_keytester_blocked_offline(tmp_path: Path) -> None:
    s = Settings(_env_file=None, app_data_dir=tmp_path, demo_mode=False)
    set_offline_mode(s, True)
    try:
        with request_offline_scope("1"):
            with pytest.raises(OfflineModeError):
                ssrf_guard.fetch_url_safely("https://example.com")

            with pytest.raises(OfflineModeError):
                youtube_transcript.fetch_youtube_transcript_slices("https://www.youtube.com/watch?v=dQw4w9WgXcQ")

            with pytest.raises(OfflineModeError):
                course_youtube_curator.search_youtube_candidates_via_searxng(
                    searxng_url="http://localhost:8080",
                    queries=["maths"],
                )

            with pytest.raises(OfflineModeError):
                asyncio.run(youtube_channels.fetch_youtube_channel_feed("UC1234567890123456789012"))

            assert openrouter.fetch_openrouter_model_parameters("google/gemini-2.5-flash") == {}

        with pytest.raises(OfflineModeError):
            asyncio.run(youtube_channels.resolve_youtube_channel_candidates(s, "@channel"))

        with pytest.raises(OfflineModeError):
            asyncio.run(blog.search_blog_news(s, "intelligence artificielle"))

        with pytest.raises(OfflineModeError):
            asyncio.run(blog.search_web_videos(s, "python"))

        with pytest.raises(OfflineModeError):
            asyncio.run(api_key_tester.probe_provider_api_key(s, "llm_api_key", "sk-test"))
    finally:
        set_offline_mode(s, False)
