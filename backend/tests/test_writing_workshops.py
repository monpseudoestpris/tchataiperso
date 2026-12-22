"""Tests de T2b : ateliers d'écriture, classe d'élèves Helium, Prof Neon, V1->V2, copies, débat & invité."""

from __future__ import annotations

from pathlib import Path

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.config import Settings
from app.models import Base, User
from app.offline_mode import OfflineModeError, set_offline_mode
from app.writing_store import get_or_create_progress, update_author_profile
from app.writing_workshops_catalog import WORKSHOP_100_EXERCISES, pick_inspiration_exercises
from app.writing_workshops_engine import (
    WRITING_FAST_MODEL,
    create_workshop,
    discuss_in_workshop,
    generate_student_drafts,
    invite_writer_to_workshop,
    reroll_workshop_students,
    save_workshop_draft,
    submit_workshop_version,
    suggest_inspired_exercise,
)
from app.writing_writers import WRITING_HELIUM_MODEL, WRITING_NEON_MODEL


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
async def test_full_workshop_lifecycle(tmp_path: Path):
    sessions, settings = _setup(tmp_path)
    with sessions() as db:
        update_author_profile(db, "user-1", author_level="novice", preferred_genres=["Polar"])
        ws = await create_workshop(db, "user-1", settings, catalog_id="exo_001", student_count=4)
        assert len(ws["students"]) == 4

        ws = await reroll_workshop_students(db, "user-1", ws["id"], settings, count=3)
        assert ws is not None and len(ws["students"]) == 3

        # Sauvegarde brouillon V1 hors-ligne
        set_offline_mode(settings, True)
        ws = save_workshop_draft(
            db,
            "user-1",
            ws["id"],
            settings,
            version="v1",
            content_html="<p>La sirène hurla sur le quai vide.</p>",
            content_text="La sirène hurla sur le quai vide. L'homme courut sans se retourner.",
        )
        assert ws is not None and "sirène" in ws["v1_text"]

        with pytest.raises(OfflineModeError):
            await submit_workshop_version(db, "user-1", ws["id"], settings, version="v1")
        set_offline_mode(settings, False)

        # Soumission V1 : élèves Helium + Prof Neon + Carnet
        ws = await submit_workshop_version(db, "user-1", ws["id"], settings, version="v1")
        assert ws is not None
        assert ws["status"] == "v1_reviewed"
        assert len(ws["student_comments"]) == 3
        assert WRITING_HELIUM_MODEL in ws["student_comments"][0]["model_used"]
        assert WRITING_NEON_MODEL in ws["professor_v1"]["model_used"]

        prof = get_or_create_progress(db, "user-1")
        assert prof.completed_count == 1

        # Copies des élèves (Helium)
        ws = await generate_student_drafts(db, "user-1", ws["id"], settings)
        assert ws is not None and len(ws["student_drafts"]) == 3
        assert WRITING_HELIUM_MODEL in ws["student_drafts"][0]["model_used"]

        # Débat avec un élève puis avec le Prof
        first_stu_id = ws["students"][0]["id"]
        ws = await discuss_in_workshop(db, "user-1", ws["id"], settings, target=first_stu_id, message="Tu changerais quoi ?")
        ws = await discuss_in_workshop(db, "user-1", ws["id"], settings, target="professor", message="Merci !")
        assert ws is not None and len(ws["discussion"]) == 4

        # Invité d'honneur Stephen King (Neon)
        ws = await invite_writer_to_workshop(db, "user-1", ws["id"], settings, writer_id="stephen_king")
        assert ws is not None and ws["writer_guest"]["writer_name"] == "Stephen King"
        assert WRITING_NEON_MODEL in ws["writer_guest"]["model_used"]

        # V2 ré-évaluée par le Prof
        save_workshop_draft(db, "user-1", ws["id"], settings, version="v2", content_html="<p>V2 plus nerveuse.</p>", content_text="V2 plus nerveuse.")
        ws = await submit_workshop_version(db, "user-1", ws["id"], settings, version="v2")
        assert ws is not None and ws["status"] == "v2_reviewed"
        assert WRITING_NEON_MODEL in ws["professor_v2"]["model_used"]


@pytest.mark.asyncio
async def test_100_exercises_catalog_and_fast_suggestion(tmp_path: Path):
    sessions, settings = _setup(tmp_path)
    assert len(WORKSHOP_100_EXERCISES) == 100
    for lvl in (1, 2, 3, 4):
        assert sum(1 for e in WORKSHOP_100_EXERCISES if e["level"] == lvl) == 25

    picks_beg = pick_inspiration_exercises(author_level="beginner", count=3)
    assert all(p["level"] == 1 for p in picks_beg)
    picks_conf = pick_inspiration_exercises(author_level="confirmed", count=3)
    assert all(p["level"] == 4 for p in picks_conf)

    with sessions() as db:
        update_author_profile(db, "user-1", author_level="intermediate")
        sug = await suggest_inspired_exercise(db, "user-1", settings, level_filter=3, theme_hint="tempête en mer")
        assert sug["level"] == 3
        assert WRITING_FAST_MODEL in sug["model_used"]
        assert 51 <= sug["inspired_by"]["num"] <= 75
        assert sug["starter_sentence"]
        assert "Phrase de départ" in sug["prompt_md"]
        assert "Exemple pour bien comprendre" in sug["prompt_md"]

        ws = await create_workshop(
            db,
            "user-1",
            settings,
            custom_title=sug["title"],
            custom_category=sug["category"],
            custom_technique=sug["technique"],
            custom_prompt_md=sug["prompt_md"],
            target_words_override=sug["target_words"],
        )
        assert ws["title"] == sug["title"]
        assert len(ws["students"]) == 4
