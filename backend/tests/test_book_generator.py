"""Tests unitaires pour `book_research.py` et `book_generator.py`."""

from __future__ import annotations

import asyncio

import pytest

from app.book_generator import (
    BOOK_FALLBACK_MODEL,
    BOOK_PRIMARY_MODEL,
    build_demo_book_sheet,
    build_demo_recommendations,
    build_demo_reviews_digest,
    normalize_flashcards_items,
    normalize_quiz_items,
    normalize_summary_payload,
)
from app.book_research import (
    build_book_search_queries,
    deduplicate_book_sources,
    format_sources_context,
    research_book_on_searxng,
    research_book_recommendations_on_searxng,
    research_book_reviews_on_searxng,
)
from app.config import Settings
from app.offline_mode import OfflineModeError, request_offline_scope


def test_deduplicate_book_sources_filters_junk_and_duplicates() -> None:
    queries = build_book_search_queries(title="Mille hivers", author="Marion Fritsch")
    assert any('"Mille hivers" "Marion Fritsch"' in q and "résumé" in q for q in queries)
    assert any("babelio" in q for q in queries)

    batches = [
        [
            {"title": "Fiche Wikipédia", "url": "https://fr.wikipedia.org/wiki/Madame_Bovary", "snippet": "Résumé"},
            {"title": "Doublon", "url": "https://fr.wikipedia.org/wiki/Madame_Bovary#section", "snippet": "Dup"},
            {"title": "Decitre 4e de couv", "url": "https://www.decitre.fr/livres/mille-hivers.html", "snippet": "Dorothée et Tortu"},
            {"title": "Pinterest", "url": "https://www.pinterest.fr/pin/1234", "snippet": "Junk"},
            {"title": "Invalide", "url": "javascript:alert(1)", "snippet": "XSS"},
        ],
        [
            {"title": "Babelio", "url": "https://www.babelio.com/livres/Flaubert-Madame-Bovary/123", "snippet": "Avis"},
        ],
    ]
    sources = deduplicate_book_sources(batches, limit=10)
    assert len(sources) == 3
    assert sources[0]["domain"] == "fr.wikipedia.org"
    assert sources[1]["domain"] == "babelio.com"
    assert sources[2]["domain"] == "decitre.fr"
    ctx = format_sources_context(sources, max_chars=500)
    assert "Fiche Wikipédia" in ctx
    assert "Babelio" in ctx


def test_build_demo_book_sheet_pages_and_chapters() -> None:
    assert BOOK_PRIMARY_MODEL == "google/gemini-helium"
    assert BOOK_FALLBACK_MODEL == "google/gemini-3.8-flash"
    sheet_pages, cards = build_demo_book_sheet(
        title="Germinal",
        author="Émile Zola",
        study_level="lycee",
        summary_mode="pages",
        summary_pages=5,
    )
    assert sheet_pages["title"] == "Germinal"
    assert sheet_pages["author"] == "Émile Zola"
    assert len(sheet_pages["summary"]["pages"]) == 5
    assert sheet_pages["summary"]["chapters"] == []
    assert len(cards) >= 3
    assert len(sheet_pages["quiz"]) >= 2

    sheet_ch, _ = build_demo_book_sheet(
        title="Germinal",
        author="Émile Zola",
        summary_mode="chapters",
        summary_pages=3,
    )
    assert sheet_ch["summary"]["pages"] == []
    assert len(sheet_ch["summary"]["chapters"]) >= 4
    assert len(sheet_ch["summary"]["chapters"][0]["key_events"]) >= 2
    assert len(sheet_ch["summary"]["chapters"][0]["characters_present"]) >= 1


def test_normalize_quiz_and_flashcards_bounds() -> None:
    quiz = normalize_quiz_items(
        [
            {"question": "Q1", "options": ["A", "B", "C", "D"], "correct_index": 99, "hint": "H", "explanation": "E"},
            {"question": "Bad", "options": ["Seule"]},
        ]
    )
    assert len(quiz) == 1
    assert quiz[0]["correct_index"] == 0

    cards = normalize_flashcards_items(
        [
            {"front": "F1", "back": "B1", "hint": "H1", "category": "lieux"},
            {"front": "", "back": "Ignored"},
        ]
    )
    assert len(cards) == 1
    assert cards[0]["category"] == "lieux"

    summary = normalize_summary_payload({"overview": "Synthèse"}, summary_mode="pages", summary_pages=4)
    assert summary["mode"] == "pages"
    assert summary["target_pages"] == 4


def test_research_respects_offline_mode_and_demo_mode(tmp_path) -> None:
    settings = Settings(_env_file=None, demo_mode=True, app_data_dir=tmp_path)

    sources, ctx = asyncio.run(research_book_on_searxng(settings, title="Candide", author="Voltaire"))
    assert len(sources) >= 1
    assert "Candide" in ctx

    rec_sources, _ = asyncio.run(
        research_book_recommendations_on_searxng(
            settings,
            genres=["Science-Fiction"],
            moods=["Sombre"],
            favorite_books=["Dune"],
            favorite_authors=["Frank Herbert"],
        )
    )
    assert len(rec_sources) >= 1

    rev_sources, _ = asyncio.run(research_book_reviews_on_searxng(settings, title="1984", author="George Orwell"))
    assert len(rev_sources) >= 1

    with request_offline_scope("1"):
        with pytest.raises(OfflineModeError):
            asyncio.run(research_book_on_searxng(settings, title="Candide"))

    recs = build_demo_recommendations(genres=["Roman classique"], mood_prompt="Court")
    assert len(recs["recommendations"]) >= 3
    digest = build_demo_reviews_digest(title="1984", author="George Orwell")
    assert digest["title"] == "1984"
