"""Tests de T1a/T1b : modèles DB, coffre disque atomique, exports .docx/.html/.md et isolation user_id."""

from __future__ import annotations

import io
import zipfile
from pathlib import Path

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.config import Settings
from app.models import Base, User
from app.writing_export import export_project_docx, export_project_html, export_project_markdown, sanitize_writing_html
from app.writing_models import WritingChapter, WritingProject
from app.writing_store import (
    create_chapter,
    create_note,
    create_project,
    get_project_detail,
    reorder_chapters,
    update_author_profile,
    update_chapter,
)
from app.writing_vault import create_project_snapshot, list_project_snapshots, resolve_auto_story_image_path


def _setup_db(tmp_path: Path):
    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    settings = Settings(_env_file=None, demo_mode=True, app_data_dir=tmp_path, writing_vault_dir=tmp_path / "vault")
    with sessions() as db:
        u1 = User(id="user-alice", username="alice", password_hash="x", is_admin=True)
        u2 = User(id="user-bob", username="bob", password_hash="x", is_admin=False)
        db.add_all([u1, u2])
        db.commit()
    return sessions, settings


def test_project_chapters_vault_and_isolation(tmp_path: Path):
    sessions, settings = _setup_db(tmp_path)
    with sessions() as db:
        proj = create_project(
            db,
            "user-alice",
            settings,
            title="Le Phare des Brumes",
            genre="Thriller maritime",
            initial_chapters=["Prologue", "Chapitre 1 : La tempête"],
        )
        assert len(proj["chapters"]) == 2
        ch1 = proj["chapters"][0]
        ch2 = proj["chapters"][1]

        updated = update_chapter(
            db,
            "user-alice",
            ch1["id"],
            settings,
            {
                "content_html": "<p>La mer grondait.</p><script>alert(1)</script>",
                "content_text": "La mer grondait sous la falaise.",
                "status": "revising",
            },
        )
        assert updated is not None
        assert "<script>" not in updated["content_html"]
        assert updated["word_count"] == 6

        # Isolation BOLA : Bob ne voit pas l'ouvrage d'Alice.
        assert get_project_detail(db, "user-bob", proj["id"]) is None
        assert update_chapter(db, "user-bob", ch1["id"], settings, {"title": "Hack"}) is None

        # Ajout d'un 3e chapitre + réorganisation
        ch3 = create_chapter(db, "user-alice", proj["id"], settings, title="Chapitre 2 : L'épave")
        assert ch3 is not None
        reordered = reorder_chapters(db, "user-alice", proj["id"], [ch2["id"], ch1["id"], ch3["id"]], settings)
        assert reordered is not None
        assert [c["id"] for c in reordered] == [ch2["id"], ch1["id"], ch3["id"]]

        # Fiche univers + snapshot disque
        note = create_note(db, "user-alice", proj["id"], settings, category="lexicon", title="Océan", content_md="houle, ressac")
        assert note is not None
        snap = create_project_snapshot(db, "user-alice", proj["id"], settings, label="V1")
        assert snap is not None
        snaps = list_project_snapshots("user-alice", proj["id"], "Le Phare des Brumes", settings)
        assert len(snaps) == 1

        # Vérifier les fichiers sur disque
        vault_files = list((tmp_path / "vault").rglob("*"))
        assert any(p.name == "project.json" for p in vault_files)
        assert any(p.suffix == ".md" for p in vault_files)


def test_exports_docx_html_md_and_sanitization(tmp_path: Path):
    sessions, settings = _setup_db(tmp_path)
    with sessions() as db:
        proj = create_project(db, "user-alice", settings, title="Nouvelle Océane", kind="short")
        ch_id = proj["chapters"][0]["id"]
        update_chapter(
            db,
            "user-alice",
            ch_id,
            settings,
            {
                "content_html": '<p onclick="evil()">Le vent <em>hurle</em>.</p><iframe src="https://x"></iframe>',
                "content_text": "Le vent hurle sur le pont.",
            },
        )
        p_obj = db.get(WritingProject, proj["id"])
        c_objs = [db.get(WritingChapter, ch_id)]
        assert p_obj is not None and c_objs[0] is not None

        docx_bytes = export_project_docx(p_obj, c_objs)
        assert docx_bytes[:4] == b"PK\x03\x04"
        with zipfile.ZipFile(io.BytesIO(docx_bytes)) as zf:
            names = set(zf.namelist())
            assert "word/document.xml" in names
            assert "Nouvelle Océane" in zf.read("word/document.xml").decode("utf-8")

        html_out = export_project_html(p_obj, c_objs)
        assert "onclick" not in html_out
        assert "<iframe" not in html_out
        assert "fonts.googleapis.com" not in html_out

        md_out = export_project_markdown(p_obj, c_objs)
        assert "# Nouvelle Océane" in md_out
        assert "Le vent hurle" in md_out


def test_profile_and_path_traversal_guard(tmp_path: Path):
    sessions, settings = _setup_db(tmp_path)
    with sessions() as db:
        prof = update_author_profile(db, "user-alice", author_level="beginner", preferred_genres=["Polar"], writing_goals="Premier roman")
        assert prof["author_level"] == "beginner"
        assert prof["author_level_label"] == "Débutant total"

    assert resolve_auto_story_image_path("user-alice", "story1", "../secret.png", settings) is None
    assert "<script>" not in sanitize_writing_html("<script>x()</script><p>ok</p>")


def test_vault_fallback_when_primary_dir_readonly(tmp_path: Path):
    readonly_dir = tmp_path / "readonly_vault"
    readonly_dir.mkdir()
    readonly_dir.chmod(0o555)
    try:
        app_data = tmp_path / "app_data"
        settings = Settings(_env_file=None, demo_mode=True, app_data_dir=app_data, writing_vault_dir=readonly_dir)
        from app.writing_vault import resolve_writing_vault_dir

        resolved = resolve_writing_vault_dir(settings)
        assert resolved == (app_data / "writing_vault").resolve()
    finally:
        readonly_dir.chmod(0o755)
