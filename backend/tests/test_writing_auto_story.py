"""Tests de T2c : Mode 3 Écriture Auto (4 étapes, allers-retours, 100 auteurs, Nano Banana 3, pont Mode 1)."""

from __future__ import annotations

from pathlib import Path

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.config import Settings
from app.models import Base, User
from app.offline_mode import set_offline_mode
from app.writing_auto_story import (
    AUTO_IMAGE_PRIMARY_MODEL,
    convert_auto_story_to_project,
    create_auto_story,
    generate_auto_story_image,
    generate_auto_story_step,
    get_auto_story,
)
from app.writing_style_authors import STYLE_AUTHORS_CATALOG, resolve_style_author_directive
from app.writing_vault import resolve_auto_story_image_path


def _setup(tmp_path: Path):
    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    settings = Settings(_env_file=None, demo_mode=True, app_data_dir=tmp_path, writing_vault_dir=tmp_path / "vault")
    set_offline_mode(settings, False)
    with sessions() as db:
        db.add(User(id="user-1", username="alice", password_hash="x", is_admin=True))
        db.add(User(id="user-2", username="bob", password_hash="x", is_admin=False))
        db.commit()
    return sessions, settings


@pytest.mark.asyncio
async def test_auto_story_4_steps_100_authors_banana3_and_to_project(tmp_path: Path):
    sessions, settings = _setup(tmp_path)
    assert len(STYLE_AUTHORS_CATALOG) == 100
    assert "Agatha Christie" in resolve_style_author_directive("agatha_christie")

    with sessions() as db:
        story = create_auto_story(
            db,
            "user-1",
            settings,
            title="Meurtre au Phare",
            story_type="investigation",
            brief_md="Un huis clos maritime en 1925.",
            universe_md="Bretagne hivernale.",
            style_author="Agatha Christie",
        )
        assert get_auto_story(db, "user-2", story["id"]) is None

        for step in ("outline", "characters", "npcs", "locations", "items", "events", "scenario", "pitch"):
            story = await generate_auto_story_step(db, "user-1", story["id"], settings, step=step)
            assert story is not None
        assert story["outline_md"]
        assert story["pitch_md"]
        assert len(story["npcs"]) >= 2
        assert len(story["items"]) >= 2

        # Aller-retour ciblé sur les personnages
        story = await generate_auto_story_step(
            db, "user-1", story["id"], settings, step="characters", instruction="Ajoute un secret sur le testament"
        )
        assert story is not None
        assert len(story["revisions_history"]) == 9

        # Illustration Nano Banana 3 stockée localement
        story = await generate_auto_story_image(
            db,
            "user-1",
            story["id"],
            settings,
            slot_id="cover",
            target_kind="cover",
            title="Couverture",
            prompt="Phare breton sous l'orage",
        )
        assert story is not None and len(story["images"]) == 1
        img_meta = story["images"][0]
        assert AUTO_IMAGE_PRIMARY_MODEL in img_meta["model_used"]
        assert resolve_auto_story_image_path("user-1", story["id"], img_meta["filename"], settings) is not None
        assert resolve_auto_story_image_path("user-2", story["id"], img_meta["filename"], settings) is None

        # Pont vers Mode 1 (100 % hors-ligne)
        set_offline_mode(settings, True)
        try:
            proj = convert_auto_story_to_project(db, "user-1", story["id"], settings)
            assert proj is not None
            assert proj["title"] == "Meurtre au Phare"
            assert len(proj["chapters"]) == 2
            assert len(proj["notes"]) >= 4
        finally:
            set_offline_mode(settings, False)
