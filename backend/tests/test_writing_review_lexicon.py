"""Tests de T2a : 10 écrivains contemporains, relecture Neon, discussion, lexique Helium & hors-ligne."""

from __future__ import annotations

from pathlib import Path

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.config import Settings
from app.models import Base, User
from app.offline_mode import OfflineModeError, set_offline_mode
from app.writing_lexicon import query_writing_lexicon
from app.writing_review import reply_to_writing_review, run_writing_review
from app.writing_store import create_custom_writer, create_project, update_chapter
from app.writing_writers import FAMOUS_WRITERS, WRITING_HELIUM_MODEL, WRITING_NEON_MODEL, list_all_writers


def _setup(tmp_path: Path):
    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    settings = Settings(_env_file=None, demo_mode=True, app_data_dir=tmp_path, writing_vault_dir=tmp_path / "vault")
    set_offline_mode(settings, False)
    with sessions() as db:
        db.add(User(id="user-1", username="alice", password_hash="x", is_admin=True))
        db.commit()
    return sessions, settings


@pytest.mark.asyncio
async def test_famous_writers_review_and_lexicon(tmp_path: Path):
    sessions, settings = _setup(tmp_path)
    assert len(FAMOUS_WRITERS) == 10
    assert any(w["id"] == "stephen_king" for w in FAMOUS_WRITERS)

    with sessions() as db:
        create_custom_writer(db, "user-1", name="Écrivain Perso", tagline="Test")
        all_w = list_all_writers(db, "user-1")
        assert len(all_w) == 11

        proj = create_project(db, "user-1", settings, title="Tempête", initial_chapters=["Chapitre 1"])
        ch_id = proj["chapters"][0]["id"]
        update_chapter(
            db,
            "user-1",
            ch_id,
            settings,
            {"content_html": "<p>La houle frappait lentement la digue.</p>", "content_text": "La houle frappait lentement la digue."},
        )

        rev = await run_writing_review(
            db,
            "user-1",
            proj["id"],
            settings,
            chapter_id=ch_id,
            reviewer_kind="writer",
            writer_id="stephen_king",
            focus="style",
        )
        assert rev is not None
        assert rev["reviewer_name"] == "Stephen King"
        assert WRITING_NEON_MODEL in rev["model_used"]
        assert len(rev["annotations"]) >= 1

        replied = await reply_to_writing_review(db, "user-1", rev["id"], settings, user_message="Que penses-tu de l'adverbe ?")
        assert replied is not None
        assert len(replied["messages"]) == 2

    lex = await query_writing_lexicon(settings, mode="lexicon", query="océan")
    assert lex["mode"] == "lexicon"
    assert WRITING_HELIUM_MODEL in lex["model_used"]
    assert len(lex["categories"]) >= 3

    syn = await query_writing_lexicon(settings, mode="synonyms", query="sombre")
    assert syn["mode"] == "synonyms"
    assert len(syn["groups"]) >= 3


@pytest.mark.asyncio
async def test_review_and_lexicon_blocked_offline(tmp_path: Path):
    sessions, settings = _setup(tmp_path)
    set_offline_mode(settings, True)
    try:
        with pytest.raises(OfflineModeError):
            await query_writing_lexicon(settings, mode="lexicon", query="océan")
        with sessions() as db:
            proj = create_project(db, "user-1", settings, title="Hors-ligne", initial_chapters=["Ch 1"])
            ch_id = proj["chapters"][0]["id"]
            update_chapter(db, "user-1", ch_id, settings, {"content_text": "Un texte écrit hors ligne."})
            with pytest.raises(OfflineModeError):
                await run_writing_review(db, "user-1", proj["id"], settings, chapter_id=ch_id)
    finally:
        set_offline_mode(settings, False)
