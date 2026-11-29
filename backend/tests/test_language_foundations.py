"""Tests T1a Studio Langues : SM-2 neutre, catalogue et cache disque TTS (ADR-0014)."""

from __future__ import annotations

import os
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest

from app.language_catalog import (
    LANGUAGES,
    SCENARIOS,
    THEMES,
    catalog_payload,
    get_language,
    get_scenario,
    is_valid_level,
    resolve_variant,
)
from app.srs import apply_sm2
from app.tts_cache import TtsDiskCache, tts_cache_key
from app.voice import GOOGLE_TTS_VOICES


@dataclass
class _Card:
    ease_factor: float = 2.5
    interval_days: int = 0
    repetitions: int = 0
    last_reviewed_at: datetime | None = None
    next_review_at: datetime = datetime(2026, 1, 1, tzinfo=timezone.utc)


def test_sm2_progression_and_lapse():
    ts = datetime(2026, 11, 29, tzinfo=timezone.utc)
    card = _Card()
    apply_sm2(card, 5, ts)
    assert (card.repetitions, card.interval_days) == (1, 1)
    apply_sm2(card, 4, ts)
    assert (card.repetitions, card.interval_days) == (2, 6)
    ease_before = card.ease_factor
    apply_sm2(card, 4, ts)
    assert card.interval_days == max(1, round(6 * ease_before))
    assert card.next_review_at == ts + timedelta(days=card.interval_days)
    apply_sm2(card, 1, ts)
    assert (card.repetitions, card.interval_days) == (0, 1)
    assert card.ease_factor >= 1.3


def test_sm2_clamps_quality_and_ease_floor():
    card = _Card(ease_factor=1.31)
    for _ in range(5):
        apply_sm2(card, -10)
    assert card.ease_factor == 1.3
    apply_sm2(card, 99)
    assert card.repetitions == 1


def test_courses_facade_delegates_to_neutral_sm2():
    from app.courses_store import apply_sm2_review

    ts = datetime(2026, 11, 29, tzinfo=timezone.utc)
    a: Any = _Card()
    b = _Card()
    apply_sm2_review(a, 4, ts)
    apply_sm2(b, 4, ts)
    assert (a.ease_factor, a.interval_days, a.repetitions, a.next_review_at) == (
        b.ease_factor, b.interval_days, b.repetitions, b.next_review_at,
    )


def test_catalog_integrity():
    codes = [lang.code for lang in LANGUAGES]
    assert len(codes) == len(set(codes)) == 15
    voice_ids = {v["id"] for v in GOOGLE_TTS_VOICES}
    level_order = ("A1", "A2", "B1", "B2", "C1", "C2")
    for scenario in SCENARIOS:
        assert scenario.voice in voice_ids, scenario.id
        assert is_valid_level(scenario.min_level) and is_valid_level(scenario.max_level)
        assert level_order.index(scenario.min_level) <= level_order.index(scenario.max_level)
        assert scenario.objectives
    for theme in THEMES:
        assert is_valid_level(theme["min_level"]) and is_valid_level(theme["max_level"])
        assert level_order.index(theme["min_level"]) <= level_order.index(theme["max_level"])
    for idx, lvl in enumerate(level_order):
        themes_for_lvl = [t for t in THEMES if level_order.index(t["min_level"]) <= idx <= level_order.index(t["max_level"])]
        scenarios_for_lvl = [s for s in SCENARIOS if level_order.index(s.min_level) <= idx <= level_order.index(s.max_level)]
        assert len(themes_for_lvl) >= 8, f"Peu de thèmes pour {lvl}"
        assert len(scenarios_for_lvl) >= 5, f"Peu de situations pour {lvl}"
    assert len({s.id for s in SCENARIOS}) == len(SCENARIOS) >= 24
    assert len({t["id"] for t in THEMES}) == len(THEMES) >= 30
    sections = set(catalog_payload())
    assert {"languages", "levels", "themes", "scenarios"} <= sections


def test_variant_resolution_and_lookup():
    en = get_language("EN")
    assert en is not None
    assert resolve_variant(en, "en-gb").tts_locale == "en-GB"
    assert resolve_variant(en, "xx-YY").id == "en-US"
    es = get_language("es")
    assert es is not None and resolve_variant(es, "es-MX").stt_language == "es"
    assert get_language("klingon") is None
    assert get_scenario("cafe_order") is not None and get_scenario("nope") is None
    assert not is_valid_level("D4")


def test_tts_cache_roundtrip_and_eviction(tmp_path: Path):
    cache = TtsDiskCache(tmp_path / "tts", max_bytes=250)
    k1 = tts_cache_key("hello", locale="en-US", voice="Kore")
    k2 = tts_cache_key("hello", locale="en-GB", voice="Kore")
    assert k1 != k2
    assert cache.get(k1) is None
    cache.put(k1, b"a" * 120)
    assert cache.get(k1) == b"a" * 120
    past = time.time() - 100
    os.utime(cache._path(k1), (past, past))
    cache.put(k2, b"b" * 120)
    k3 = tts_cache_key("bye", locale="en-US", voice="Kore")
    cache.put(k3, b"c" * 120)
    assert cache.get(k1) is None  # le plus ancien est évincé
    assert cache.get(k3) == b"c" * 120


def test_tts_cache_rejects_non_hex_names(tmp_path: Path):
    cache = TtsDiskCache(tmp_path)
    with pytest.raises(ValueError):
        cache.get("../outside")
