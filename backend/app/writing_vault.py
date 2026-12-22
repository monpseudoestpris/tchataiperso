"""Coffre disque local atomique pour le Studio Création Littéraire (`WRITING_VAULT_DIR`).

Chaque utilisateur dispose d'un dossier cloisonné `<WRITING_VAULT_DIR>/<safe_user_id>/` :
- `projects/<slug>_<id8>/project.json`, `chapters/<pos>_<slug>.md` + `.html`,
  `notes/<cat>_<slug>.md`, `snapshots/<timestamp>.json` (rotatif max 20)
- `workshops/<id8>.json`
- `auto_stories/<id8>/story.json`, `scenario.md`, `images/<filename>`
- `profile.json`
"""

from __future__ import annotations

import json
import logging
import os
import re
import unicodedata
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from .writing_models import (
    WritingAutoStory,
    WritingChapter,
    WritingNote,
    WritingProgress,
    WritingProject,
    WritingWorkshop,
)

logger = logging.getLogger(__name__)

MAX_SNAPSHOTS_PER_PROJECT = 20
SAFE_IMAGE_FILENAME_RE = re.compile(r"^[a-zA-Z0-9_-]{1,80}\.(png|webp|jpg|jpeg)$")


def _is_dir_writable(path: Path) -> bool:
    try:
        path.mkdir(parents=True, exist_ok=True)
        probe = path / f".write_probe_{os.getpid()}"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink(missing_ok=True)
        return True
    except OSError:
        return False


def resolve_writing_vault_dir(settings: Any) -> Path:
    """Résout la racine du coffre disque (`WRITING_VAULT_DIR > APP_DATA_DIR/writing_vault`) avec repli si non inscriptible."""
    candidates: list[Path] = []
    resolved = getattr(settings, "resolved_writing_vault_dir", None)
    if isinstance(resolved, Path):
        candidates.append(resolved)
    custom = getattr(settings, "writing_vault_dir", None)
    if custom:
        p = Path(custom).resolve()
        if p not in candidates:
            candidates.append(p)
    app_data = getattr(settings, "app_data_dir", None)
    if app_data:
        fallback = (Path(app_data).resolve() / "writing_vault")
        if fallback not in candidates:
            candidates.append(fallback)
    default_local = Path("data/writing_vault").resolve()
    if default_local not in candidates:
        candidates.append(default_local)

    for idx, cand in enumerate(candidates):
        if _is_dir_writable(cand):
            if idx > 0:
                logger.warning(
                    "Coffre écriture principal non inscriptible (%s) : repli automatique vers %s",
                    candidates[0],
                    cand,
                )
            return cand
    return candidates[-1]


def safe_user_segment(user_id: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(user_id or "")).strip("_")
    return cleaned[:64] or "user"


def slugify_segment(text: str, fallback: str = "item", max_len: int = 48) -> str:
    norm = unicodedata.normalize("NFKD", str(text or "")).encode("ascii", "ignore").decode("ascii")
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "-", norm.lower()).strip("-_")
    return (cleaned[:max_len] or fallback)


def _assert_inside(root: Path, target: Path) -> Path:
    resolved_root = root.resolve()
    resolved_target = target.resolve()
    if not resolved_target.is_relative_to(resolved_root):
        raise ValueError("Chemin hors du coffre disque interdit.")
    return resolved_target


def _atomic_write_text(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    tmp.write_text(content, encoding="utf-8")
    os.replace(tmp, path)


def _atomic_write_bytes(path: Path, content: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    tmp.write_bytes(content)
    os.replace(tmp, path)


def _atomic_write_json(path: Path, payload: Any) -> None:
    _atomic_write_text(path, json.dumps(payload, ensure_ascii=False, indent=2))


def user_vault_root(user_id: str, settings: Any) -> Path:
    root = resolve_writing_vault_dir(settings)
    target = root / safe_user_segment(user_id)
    return _assert_inside(root, target)


def project_vault_dir(user_id: str, project_id: str, title: str, settings: Any) -> Path:
    u_root = user_vault_root(user_id, settings)
    projects_dir = u_root / "projects"
    id8 = safe_user_segment(project_id)[:8]
    # Réutilise un dossier existant se terminant par _<id8> si le titre a changé.
    if projects_dir.exists():
        for child in projects_dir.iterdir():
            if child.is_dir() and child.name.endswith(f"_{id8}"):
                return _assert_inside(u_root, child)
    folder = f"{slugify_segment(title, fallback='ouvrage')}_{id8}"
    return _assert_inside(u_root, projects_dir / folder)


def auto_story_vault_dir(user_id: str, story_id: str, settings: Any) -> Path:
    u_root = user_vault_root(user_id, settings)
    id8 = safe_user_segment(story_id)[:12]
    return _assert_inside(u_root, u_root / "auto_stories" / id8)


def sync_project_to_vault(db: Session, user_id: str, project_id: str, settings: Any) -> Path | None:
    """Écrit atomiquement un ouvrage complet (métadonnées, chapitres `.md`/`.html`, notes) sur disque."""
    project = db.execute(
        select(WritingProject).where(WritingProject.id == project_id, WritingProject.user_id == user_id)
    ).scalar_one_or_none()
    if project is None:
        return None
    chapters = list(
        db.execute(
            select(WritingChapter)
            .where(WritingChapter.project_id == project.id, WritingChapter.user_id == user_id)
            .order_by(WritingChapter.position.asc(), WritingChapter.created_at.asc())
        ).scalars().all()
    )
    notes = list(
        db.execute(
            select(WritingNote)
            .where(WritingNote.project_id == project.id, WritingNote.user_id == user_id)
            .order_by(WritingNote.created_at.asc())
        ).scalars().all()
    )

    p_dir = project_vault_dir(user_id, project.id, project.title, settings)
    meta = {
        "id": project.id,
        "kind": project.kind,
        "title": project.title,
        "subtitle": project.subtitle,
        "genre": project.genre,
        "synopsis": project.synopsis,
        "target_word_count": project.target_word_count,
        "status": project.status,
        "settings": project.settings_json or {},
        "total_words": sum(int(c.word_count or 0) for c in chapters),
        "chapters_count": len(chapters),
        "updated_at": project.updated_at.isoformat() if project.updated_at else "",
    }
    _atomic_write_json(p_dir / "project.json", meta)

    chapters_dir = p_dir / "chapters"
    chapters_dir.mkdir(parents=True, exist_ok=True)
    for idx, ch in enumerate(chapters, start=1):
        prefix = f"{idx:03d}_{slugify_segment(ch.title, fallback=f'chapitre-{idx}')}"
        md_body = f"# {ch.title}\n\n{ch.content_text or ''}\n"
        _atomic_write_text(_assert_inside(p_dir, chapters_dir / f"{prefix}.md"), md_body)
        _atomic_write_text(_assert_inside(p_dir, chapters_dir / f"{prefix}.html"), ch.content_html or "")

    notes_dir = p_dir / "notes"
    notes_dir.mkdir(parents=True, exist_ok=True)
    for note in notes:
        n_name = f"{slugify_segment(note.category, fallback='note')}_{slugify_segment(note.title, fallback='fiche')}_{safe_user_segment(note.id)[:6]}.md"
        _atomic_write_text(_assert_inside(p_dir, notes_dir / n_name), f"# {note.title}\n\n{note.content_md or ''}\n")

    return p_dir


def create_project_snapshot(
    db: Session,
    user_id: str,
    project_id: str,
    settings: Any,
    *,
    label: str = "Snapshot manuel",
) -> dict[str, Any] | None:
    """Enregistre un snapshot horodaté de l'ouvrage sur disque (rotatif max 20)."""
    project = db.execute(
        select(WritingProject).where(WritingProject.id == project_id, WritingProject.user_id == user_id)
    ).scalar_one_or_none()
    if project is None:
        return None
    chapters = list(
        db.execute(
            select(WritingChapter)
            .where(WritingChapter.project_id == project.id, WritingChapter.user_id == user_id)
            .order_by(WritingChapter.position.asc())
        ).scalars().all()
    )
    p_dir = project_vault_dir(user_id, project.id, project.title, settings)
    snaps_dir = p_dir / "snapshots"
    snaps_dir.mkdir(parents=True, exist_ok=True)
    ts = datetime.now(timezone.utc)
    snap_id = ts.strftime("%Y%m%dT%H%M%S_%fZ")
    payload = {
        "id": snap_id,
        "label": str(label or "Snapshot")[:120],
        "created_at": ts.isoformat(),
        "project_title": project.title,
        "total_words": sum(int(c.word_count or 0) for c in chapters),
        "chapters": [
            {
                "id": c.id,
                "position": c.position,
                "title": c.title,
                "status": c.status,
                "word_count": c.word_count,
                "content_html": c.content_html,
                "content_text": c.content_text,
            }
            for c in chapters
        ],
    }
    snap_path = _assert_inside(p_dir, snaps_dir / f"{snap_id}.json")
    _atomic_write_json(snap_path, payload)

    # Rotation : conserver les MAX_SNAPSHOTS_PER_PROJECT plus récents.
    existing = sorted(snaps_dir.glob("*.json"), key=lambda p: p.name, reverse=True)
    for old in existing[MAX_SNAPSHOTS_PER_PROJECT:]:
        try:
            old.unlink()
        except OSError:
            pass

    return {
        "id": snap_id,
        "label": payload["label"],
        "created_at": payload["created_at"],
        "total_words": payload["total_words"],
        "chapters_count": len(chapters),
    }


def list_project_snapshots(user_id: str, project_id: str, title: str, settings: Any) -> list[dict[str, Any]]:
    p_dir = project_vault_dir(user_id, project_id, title, settings)
    snaps_dir = p_dir / "snapshots"
    if not snaps_dir.exists():
        return []
    out: list[dict[str, Any]] = []
    for path in sorted(snaps_dir.glob("*.json"), key=lambda p: p.name, reverse=True)[:MAX_SNAPSHOTS_PER_PROJECT]:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            out.append({
                "id": str(data.get("id") or path.stem),
                "label": str(data.get("label") or "Snapshot"),
                "created_at": str(data.get("created_at") or ""),
                "total_words": int(data.get("total_words") or 0),
                "chapters_count": len(data.get("chapters") or []),
            })
        except Exception:
            continue
    return out


def sync_workshop_to_vault(workshop: WritingWorkshop, settings: Any) -> Path:
    u_root = user_vault_root(workshop.user_id, settings)
    w_path = _assert_inside(u_root, u_root / "workshops" / f"{safe_user_segment(workshop.id)[:12]}.json")
    _atomic_write_json(
        w_path,
        {
            "id": workshop.id,
            "title": workshop.title,
            "category": workshop.category,
            "technique": workshop.technique,
            "professor_tone": workshop.professor_tone,
            "prompt_md": workshop.prompt_md,
            "status": workshop.status,
            "students": workshop.students_json or [],
            "v1_text": workshop.v1_text,
            "v2_text": workshop.v2_text,
            "updated_at": workshop.updated_at.isoformat() if workshop.updated_at else "",
        },
    )
    return w_path


def sync_auto_story_to_vault(story: WritingAutoStory, settings: Any) -> Path:
    s_dir = auto_story_vault_dir(story.user_id, story.id, settings)
    _atomic_write_json(
        _assert_inside(s_dir, s_dir / "story.json"),
        {
            "id": story.id,
            "story_type": story.story_type,
            "title": story.title,
            "brief_md": story.brief_md,
            "universe_md": story.universe_md,
            "tone": story.tone,
            "art_style": story.art_style,
            "style_author": story.style_author,
            "outline_md": story.outline_md,
            "outline_validated": bool(story.outline_validated),
            "pitch_md": story.pitch_md,
            "characters": story.characters_json or [],
            "npcs": story.npcs_json or [],
            "locations": story.locations_json or [],
            "items": story.items_json or [],
            "events": story.events_json or [],
            "scenario_sections": story.scenario_sections_json or [],
            "images": story.images_json or [],
            "updated_at": story.updated_at.isoformat() if story.updated_at else "",
        },
    )
    sections_md = [f"# {story.title}\n"]
    if story.universe_md:
        sections_md.append(f"## Univers\n\n{story.universe_md}\n")
    for sec in (story.scenario_sections_json or []):
        sec_title = str(sec.get("title") or "Scène")
        sec_body = str(sec.get("content_md") or "")
        sections_md.append(f"## {sec_title}\n\n{sec_body}\n")
    _atomic_write_text(_assert_inside(s_dir, s_dir / "scenario.md"), "\n".join(sections_md))
    return s_dir


def save_auto_story_image_bytes(
    user_id: str,
    story_id: str,
    filename: str,
    image_bytes: bytes,
    settings: Any,
) -> Path:
    if not SAFE_IMAGE_FILENAME_RE.match(filename):
        raise ValueError("Nom de fichier image invalide.")
    s_dir = auto_story_vault_dir(user_id, story_id, settings)
    img_path = _assert_inside(s_dir, s_dir / "images" / filename)
    _atomic_write_bytes(img_path, image_bytes)
    return img_path


def resolve_auto_story_image_path(user_id: str, story_id: str, filename: str, settings: Any) -> Path | None:
    if not SAFE_IMAGE_FILENAME_RE.match(filename):
        return None
    s_dir = auto_story_vault_dir(user_id, story_id, settings)
    try:
        img_path = _assert_inside(s_dir, s_dir / "images" / filename)
    except ValueError:
        return None
    return img_path if img_path.is_file() else None


def get_user_vault_status(user_id: str, settings: Any) -> dict[str, Any]:
    u_root = user_vault_root(user_id, settings)
    projects_dir = u_root / "projects"
    workshops_dir = u_root / "workshops"
    auto_dir = u_root / "auto_stories"
    projects_count = sum(1 for p in projects_dir.iterdir() if p.is_dir()) if projects_dir.exists() else 0
    workshops_count = sum(1 for p in workshops_dir.glob("*.json")) if workshops_dir.exists() else 0
    auto_count = sum(1 for p in auto_dir.iterdir() if p.is_dir()) if auto_dir.exists() else 0
    return {
        "vault_dir": str(u_root),
        "exists": u_root.exists(),
        "projects_count": projects_count,
        "workshops_count": workshops_count,
        "auto_stories_count": auto_count,
    }


def backup_all_users_writing_to_disk(sessions: sessionmaker, settings: Any) -> int:
    """Sauvegarde sur disque tous les ouvrages, ateliers, dossiers auto et profils au shutdown."""
    synced = 0
    with sessions() as db:
        projects = list(db.execute(select(WritingProject)).scalars().all())
        for proj in projects:
            try:
                if sync_project_to_vault(db, proj.user_id, proj.id, settings) is not None:
                    synced += 1
            except Exception as exc:
                logger.warning("Échec backup coffre écriture projet %s: %s", proj.id, exc)
        workshops = list(db.execute(select(WritingWorkshop)).scalars().all())
        for ws in workshops:
            try:
                sync_workshop_to_vault(ws, settings)
            except Exception as exc:
                logger.warning("Échec backup coffre atelier %s: %s", ws.id, exc)
        stories = list(db.execute(select(WritingAutoStory)).scalars().all())
        for st in stories:
            try:
                sync_auto_story_to_vault(st, settings)
            except Exception as exc:
                logger.warning("Échec backup coffre auto-story %s: %s", st.id, exc)
        profiles = list(db.execute(select(WritingProgress)).scalars().all())
        for prof in profiles:
            try:
                u_root = user_vault_root(prof.user_id, settings)
                _atomic_write_json(
                    _assert_inside(u_root, u_root / "profile.json"),
                    {
                        "author_level": prof.author_level,
                        "preferred_genres": prof.preferred_genres_json or [],
                        "writing_goals": prof.writing_goals,
                        "strengths": prof.strengths_json or [],
                        "recurring_tics": prof.recurring_tics_json or [],
                        "completed_count": prof.completed_count,
                    },
                )
            except Exception as exc:
                logger.warning("Échec backup profil écriture %s: %s", prof.user_id, exc)
    return synced
