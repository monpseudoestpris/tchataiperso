"""Tests unitaires pour les 4 nouveaux outils Studios Apprentissage & Réflexion (T1b)."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.arena_models import ArenaDebate, ArenaVerdict
from app.chat_studio_tools import STUDIO_TOOLS_BY_NAME, StudioToolContext, execute_chat_studio_tool
from app.code_models import CodeCard, CodeProfile
from app.config import Settings
from app.flashback.models import FbSubject, FbTheme
from app.flashback.models_learning import FbFlashcard, FbMemoSheet
from app.language_models import LanguageCard, LanguageProfile
from app.models import Base, User
from app.user_modules import disabled_chat_studio_domains


def _make_env(tmp_path: Path):
    db_url = f"sqlite:///{tmp_path / 'test.db'}"
    settings = Settings(
        _env_file=None,
        database_url=db_url,
        app_data_dir=tmp_path / "app_data",
        finance_data_dir=tmp_path / "finance_data",
        demo_mode=True,
    )
    engine = create_engine(db_url, future=True)
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    with sessions() as db:
        u1 = User(username="alice", password_hash="x", is_admin=True)
        u2 = User(username="bob", password_hash="x", is_admin=False)
        db.add_all([u1, u2])
        db.commit()
        db.refresh(u1)
        db.refresh(u2)
        return settings, sessions, u1.id, u2.id


def test_learning_tools_registered_and_user_module_mapped():
    for name in ("studio_courses", "studio_language", "studio_code", "studio_arena"):
        assert name in STUDIO_TOOLS_BY_NAME
    disabled = disabled_chat_studio_domains(["learn", "language", "code", "arena"])
    assert {"courses", "language", "code", "arena"}.issubset(disabled)


def test_studio_courses_list_read_due_and_oscours_isolation(tmp_path: Path):
    settings, sessions, u1_id, u2_id = _make_env(tmp_path)
    past = datetime.now(timezone.utc) - timedelta(hours=2)

    with sessions() as db:
        subj = FbSubject(user_id=u1_id, name="Mathématiques")
        db.add(subj)
        db.flush()
        theme = FbTheme(
            user_id=u1_id,
            subject_id=subj.id,
            title="Dérivation & Variations",
            methodo_cards_json={"cards": [{"trigger": "Signe de f'", "reflex": "Tableau de variations"}]},
        )
        db.add(theme)
        db.flush()
        db.add(
            FbMemoSheet(
                user_id=u1_id,
                theme_id=theme.id,
                title="Cours Dérivation",
                course_mode="standard",
                content_markdown="# Dérivation\nLa dérivée mesure la pente.",
            )
        )
        db.add(
            FbFlashcard(
                user_id=u1_id,
                theme_id=theme.id,
                front_markdown="Dérivée de x² ?",
                back_markdown="2x",
                due_at=past,
            )
        )
        db.commit()
        theme_id = theme.id

    ctx1 = StudioToolContext(settings=settings, sessions=sessions, user_id=u1_id)
    res_list = asyncio.run(execute_chat_studio_tool("studio_courses", {"operation": "list_courses"}, ctx1))
    assert res_list["themes_count"] == 1
    assert res_list["total_due_flashcards"] == 1
    assert res_list["courses"][0]["methodo_cards_count"] == 1

    res_read = asyncio.run(
        execute_chat_studio_tool("studio_courses", {"operation": "read_course", "theme_id": theme_id}, ctx1)
    )
    assert "Dérivation" in res_read["course_excerpt"]
    assert res_read["methodo_cards_count"] == 1

    res_due = asyncio.run(execute_chat_studio_tool("studio_courses", {"operation": "list_due_flashcards"}, ctx1))
    assert res_due["due_count"] == 1
    assert res_due["flashcards"][0]["back"] == "2x"

    res_oscours = asyncio.run(
        execute_chat_studio_tool("studio_courses", {"operation": "open_oscours", "query": "Dérivation"}, ctx1)
    )
    assert res_oscours["tab"] == "oscours"
    assert res_oscours["ui_action"]["studio"] == "learn"

    # Isolation Bob
    ctx2 = StudioToolContext(settings=settings, sessions=sessions, user_id=u2_id)
    res_bob = asyncio.run(execute_chat_studio_tool("studio_courses", {"operation": "list_courses"}, ctx2))
    assert res_bob["themes_count"] == 0


def test_studio_language_code_and_arena_isolation(tmp_path: Path):
    settings, sessions, u1_id, u2_id = _make_env(tmp_path)
    past = datetime.now(timezone.utc) - timedelta(hours=1)

    with sessions() as db:
        lp = LanguageProfile(user_id=u1_id, language="en", variant="en-GB", level="B2", xp_total=320, streak_days=5)
        db.add(lp)
        db.flush()
        db.add(LanguageCard(user_id=u1_id, profile_id=lp.id, term="serendipity", term_norm="serendipity", translation="sérendipité", next_review_at=past))

        cp = CodeProfile(user_id=u1_id, tech_id="python", tech_label="Python", level="L2", xp_total=150)
        db.add(cp)
        db.flush()
        db.add(CodeCard(user_id=u1_id, profile_id=cp.id, front="List comp", concept_norm="list_comp", back="[x for x in xs]"))

        debate = ArenaDebate(user_id=u1_id, title="SQLite vs Postgres", topic="Choix stockage local", status="completed", current_round=2, verdict_content="Hybride")
        db.add(debate)
        db.flush()
        db.add(ArenaVerdict(user_id=u1_id, debate_id=debate.id, verdict_index=1, content="Verdict : Postgres + SQLite WAL."))
        db.commit()
        debate_id = debate.id

    ctx1 = StudioToolContext(settings=settings, sessions=sessions, user_id=u1_id)

    res_lang = asyncio.run(execute_chat_studio_tool("studio_language", {"operation": "list_profiles"}, ctx1))
    assert res_lang["count"] == 1
    assert res_lang["profiles"][0]["due_cards_count"] == 1

    res_voices = asyncio.run(execute_chat_studio_tool("studio_language", {"operation": "list_voices"}, ctx1))
    assert res_voices["count"] >= 20

    res_code = asyncio.run(execute_chat_studio_tool("studio_code", {"operation": "list_profiles"}, ctx1))
    assert res_code["count"] == 1
    assert res_code["profiles"][0]["cards_count"] == 1

    res_arena = asyncio.run(
        execute_chat_studio_tool("studio_arena", {"operation": "read_verdict", "debate_id": debate_id}, ctx1)
    )
    assert "Postgres + SQLite WAL" in res_arena["verdict"]
    assert res_arena["ui_action"]["studio"] == "arena"

    # Isolation Bob
    ctx2 = StudioToolContext(settings=settings, sessions=sessions, user_id=u2_id)
    assert asyncio.run(execute_chat_studio_tool("studio_language", {"operation": "list_profiles"}, ctx2))["count"] == 0
    assert asyncio.run(execute_chat_studio_tool("studio_code", {"operation": "list_profiles"}, ctx2))["count"] == 0
    assert asyncio.run(execute_chat_studio_tool("studio_arena", {"operation": "list_debates"}, ctx2))["count"] == 0
