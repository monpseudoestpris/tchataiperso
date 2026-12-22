"""Couche de persistance CRUD du Studio Création Littéraire (100 % cloisonnée par `user_id`)."""

from __future__ import annotations

import re
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import now
from .writing_export import sanitize_writing_html
from .writing_models import (
    WritingChapter,
    WritingCustomWriter,
    WritingNote,
    WritingProgress,
    WritingProject,
    WritingReview,
)
from .writing_vault import sync_project_to_vault

VALID_PROJECT_KINDS = frozenset({"book", "short"})
VALID_PROJECT_STATUSES = frozenset({"planning", "drafting", "revising", "finished"})
VALID_CHAPTER_STATUSES = frozenset({"planned", "drafting", "revising", "done"})
VALID_NOTE_CATEGORIES = frozenset({"character", "place", "plot", "research", "lexicon", "other"})
VALID_AUTHOR_LEVELS = frozenset({"beginner", "novice", "intermediate", "advanced", "confirmed"})

AUTHOR_LEVEL_LABELS: dict[str, dict[str, str]] = {
    "beginner": {
        "label": "Débutant total",
        "description": "Je découvre l'écriture créative ; explique-moi les bases avec des exemples concrets et encourageants.",
    },
    "novice": {
        "label": "Premiers textes",
        "description": "J'ai déjà écrit quelques textes ou débuts ; aide-moi à structurer mes scènes et éviter les pièges classiques.",
    },
    "intermediate": {
        "label": "Intermédiaire",
        "description": "Je maîtrise les bases ; pousse-moi sur le rythme, le sous-texte, les dialogues et la voix narrative.",
    },
    "advanced": {
        "label": "Avancé",
        "description": "J'écris régulièrement des projets longs ; sois précis sur la dramaturgie, les nuances stylistiques et la tension.",
    },
    "confirmed": {
        "label": "Écrivain confirmé",
        "description": "Niveau exigeant / éditorial : retours pointus de niveau maison d'édition, zéro condescendance, haute exigence.",
    },
}


def count_words(text: str) -> int:
    return len(re.findall(r"[A-Za-zÀ-ÖØ-öø-ÿ0-9]+(?:['’-][A-Za-zÀ-ÖØ-öø-ÿ0-9]+)*", str(text or "")))


def serialize_chapter(ch: WritingChapter, *, include_content: bool = True) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": ch.id,
        "project_id": ch.project_id,
        "position": ch.position,
        "title": ch.title,
        "summary": ch.summary,
        "status": ch.status,
        "target_word_count": ch.target_word_count,
        "word_count": ch.word_count,
        "created_at": ch.created_at.isoformat() if ch.created_at else "",
        "updated_at": ch.updated_at.isoformat() if ch.updated_at else "",
    }
    if include_content:
        data["content_json"] = ch.content_json or {}
        data["content_html"] = ch.content_html or ""
        data["content_text"] = ch.content_text or ""
    return data


def serialize_note(note: WritingNote) -> dict[str, Any]:
    return {
        "id": note.id,
        "project_id": note.project_id,
        "category": note.category,
        "title": note.title,
        "content_md": note.content_md or "",
        "created_at": note.created_at.isoformat() if note.created_at else "",
        "updated_at": note.updated_at.isoformat() if note.updated_at else "",
    }


def serialize_review(rev: WritingReview) -> dict[str, Any]:
    return {
        "id": rev.id,
        "project_id": rev.project_id,
        "chapter_id": rev.chapter_id,
        "reviewer_kind": rev.reviewer_kind,
        "reviewer_id": rev.reviewer_id,
        "reviewer_name": rev.reviewer_name,
        "focus": rev.focus,
        "selected_excerpt": rev.selected_excerpt or "",
        "summary_md": rev.summary_md or "",
        "annotations": rev.annotations_json or [],
        "messages": rev.messages_json or [],
        "model_used": rev.model_used or "",
        "created_at": rev.created_at.isoformat() if rev.created_at else "",
        "updated_at": rev.updated_at.isoformat() if rev.updated_at else "",
    }


def serialize_project_summary(project: WritingProject, chapters: list[WritingChapter]) -> dict[str, Any]:
    return {
        "id": project.id,
        "kind": project.kind,
        "title": project.title,
        "subtitle": project.subtitle or "",
        "genre": project.genre or "",
        "synopsis": project.synopsis or "",
        "target_word_count": int(project.target_word_count or 0),
        "status": project.status,
        "settings": project.settings_json or {},
        "chapters_count": len(chapters),
        "total_words": sum(int(c.word_count or 0) for c in chapters),
        "created_at": project.created_at.isoformat() if project.created_at else "",
        "updated_at": project.updated_at.isoformat() if project.updated_at else "",
    }


def list_projects(db: Session, user_id: str) -> list[dict[str, Any]]:
    projects = list(
        db.execute(
            select(WritingProject)
            .where(WritingProject.user_id == user_id)
            .order_by(WritingProject.updated_at.desc())
        ).scalars().all()
    )
    out: list[dict[str, Any]] = []
    for proj in projects:
        chapters = list(
            db.execute(
                select(WritingChapter)
                .where(WritingChapter.project_id == proj.id, WritingChapter.user_id == user_id)
                .order_by(WritingChapter.position.asc())
            ).scalars().all()
        )
        out.append(serialize_project_summary(proj, chapters))
    return out


def get_project_detail(db: Session, user_id: str, project_id: str) -> dict[str, Any] | None:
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
    reviews = list(
        db.execute(
            select(WritingReview)
            .where(WritingReview.project_id == project.id, WritingReview.user_id == user_id)
            .order_by(WritingReview.created_at.desc())
        ).scalars().all()
    )
    detail = serialize_project_summary(project, chapters)
    detail["chapters"] = [serialize_chapter(c, include_content=True) for c in chapters]
    detail["notes"] = [serialize_note(n) for n in notes]
    detail["reviews"] = [serialize_review(r) for r in reviews[:30]]
    return detail


def create_project(
    db: Session,
    user_id: str,
    settings: Any,
    *,
    title: str,
    kind: str = "book",
    subtitle: str = "",
    genre: str = "",
    synopsis: str = "",
    target_word_count: int = 0,
    initial_chapters: list[str] | None = None,
) -> dict[str, Any]:
    clean_kind = kind if kind in VALID_PROJECT_KINDS else "book"
    project = WritingProject(
        user_id=user_id,
        kind=clean_kind,
        title=title.strip()[:200] or "Sans titre",
        subtitle=subtitle.strip()[:240],
        genre=genre.strip()[:120],
        synopsis=synopsis.strip(),
        target_word_count=max(0, int(target_word_count or 0)),
        status="drafting",
        settings_json={},
    )
    db.add(project)
    db.flush()

    chap_titles = [t.strip()[:200] for t in (initial_chapters or []) if str(t or "").strip()]
    if not chap_titles:
        chap_titles = ["Chapitre 1"] if clean_kind == "book" else ["Texte principal"]

    for idx, ch_title in enumerate(chap_titles):
        db.add(
            WritingChapter(
                project_id=project.id,
                user_id=user_id,
                position=idx,
                title=ch_title,
                summary="",
                status="drafting" if idx == 0 else "planned",
                target_word_count=0,
                content_json={},
                content_html="",
                content_text="",
                word_count=0,
            )
        )
    db.commit()
    sync_project_to_vault(db, user_id, project.id, settings)
    detail = get_project_detail(db, user_id, project.id)
    assert detail is not None
    return detail


def update_project(
    db: Session,
    user_id: str,
    project_id: str,
    settings: Any,
    patch: dict[str, Any],
) -> dict[str, Any] | None:
    project = db.execute(
        select(WritingProject).where(WritingProject.id == project_id, WritingProject.user_id == user_id)
    ).scalar_one_or_none()
    if project is None:
        return None
    if "title" in patch and str(patch["title"] or "").strip():
        project.title = str(patch["title"]).strip()[:200]
    if "subtitle" in patch and patch["subtitle"] is not None:
        project.subtitle = str(patch["subtitle"]).strip()[:240]
    if "genre" in patch and patch["genre"] is not None:
        project.genre = str(patch["genre"]).strip()[:120]
    if "synopsis" in patch and patch["synopsis"] is not None:
        project.synopsis = str(patch["synopsis"])
    if "target_word_count" in patch and patch["target_word_count"] is not None:
        project.target_word_count = max(0, int(patch["target_word_count"]))
    if "status" in patch and patch["status"] in VALID_PROJECT_STATUSES:
        project.status = str(patch["status"])
    if "settings" in patch and isinstance(patch["settings"], dict):
        project.settings_json = {**(project.settings_json or {}), **patch["settings"]}
    project.updated_at = now()
    db.commit()
    sync_project_to_vault(db, user_id, project.id, settings)
    return get_project_detail(db, user_id, project.id)


def delete_project(db: Session, user_id: str, project_id: str) -> bool:
    project = db.execute(
        select(WritingProject).where(WritingProject.id == project_id, WritingProject.user_id == user_id)
    ).scalar_one_or_none()
    if project is None:
        return False
    db.delete(project)
    db.commit()
    return True


def create_chapter(
    db: Session,
    user_id: str,
    project_id: str,
    settings: Any,
    *,
    title: str,
    summary: str = "",
    status: str = "planned",
    target_word_count: int = 0,
) -> dict[str, Any] | None:
    project = db.execute(
        select(WritingProject).where(WritingProject.id == project_id, WritingProject.user_id == user_id)
    ).scalar_one_or_none()
    if project is None:
        return None
    existing = list(
        db.execute(
            select(WritingChapter)
            .where(WritingChapter.project_id == project.id, WritingChapter.user_id == user_id)
        ).scalars().all()
    )
    next_pos = max((c.position for c in existing), default=-1) + 1
    ch = WritingChapter(
        project_id=project.id,
        user_id=user_id,
        position=next_pos,
        title=title.strip()[:200] or f"Chapitre {next_pos + 1}",
        summary=summary.strip(),
        status=status if status in VALID_CHAPTER_STATUSES else "planned",
        target_word_count=max(0, int(target_word_count or 0)),
        content_json={},
        content_html="",
        content_text="",
        word_count=0,
    )
    db.add(ch)
    project.updated_at = now()
    db.commit()
    db.refresh(ch)
    sync_project_to_vault(db, user_id, project.id, settings)
    return serialize_chapter(ch)


def update_chapter(
    db: Session,
    user_id: str,
    chapter_id: str,
    settings: Any,
    patch: dict[str, Any],
) -> dict[str, Any] | None:
    ch = db.execute(
        select(WritingChapter).where(WritingChapter.id == chapter_id, WritingChapter.user_id == user_id)
    ).scalar_one_or_none()
    if ch is None:
        return None
    if "title" in patch and str(patch["title"] or "").strip():
        ch.title = str(patch["title"]).strip()[:200]
    if "summary" in patch and patch["summary"] is not None:
        ch.summary = str(patch["summary"])
    if "status" in patch and patch["status"] in VALID_CHAPTER_STATUSES:
        ch.status = str(patch["status"])
    if "target_word_count" in patch and patch["target_word_count"] is not None:
        ch.target_word_count = max(0, int(patch["target_word_count"]))
    if "content_json" in patch and isinstance(patch["content_json"], dict):
        ch.content_json = patch["content_json"]
    if "content_html" in patch and patch["content_html"] is not None:
        ch.content_html = sanitize_writing_html(str(patch["content_html"]))
    if "content_text" in patch and patch["content_text"] is not None:
        ch.content_text = str(patch["content_text"])
        ch.word_count = count_words(ch.content_text)
    ch.updated_at = now()
    project = db.execute(
        select(WritingProject).where(WritingProject.id == ch.project_id, WritingProject.user_id == user_id)
    ).scalar_one_or_none()
    if project is not None:
        project.updated_at = now()
    db.commit()
    db.refresh(ch)
    sync_project_to_vault(db, user_id, ch.project_id, settings)
    return serialize_chapter(ch)


def delete_chapter(db: Session, user_id: str, chapter_id: str, settings: Any) -> bool:
    ch = db.execute(
        select(WritingChapter).where(WritingChapter.id == chapter_id, WritingChapter.user_id == user_id)
    ).scalar_one_or_none()
    if ch is None:
        return False
    project_id = ch.project_id
    db.delete(ch)
    db.commit()
    sync_project_to_vault(db, user_id, project_id, settings)
    return True


def reorder_chapters(
    db: Session,
    user_id: str,
    project_id: str,
    chapter_ids: list[str],
    settings: Any,
) -> list[dict[str, Any]] | None:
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
    by_id = {c.id: c for c in chapters}
    ordered: list[WritingChapter] = []
    seen: set[str] = set()
    for cid in chapter_ids:
        if cid in by_id and cid not in seen:
            ordered.append(by_id[cid])
            seen.add(cid)
    for c in chapters:
        if c.id not in seen:
            ordered.append(c)
    for idx, c in enumerate(ordered):
        c.position = idx
    project.updated_at = now()
    db.commit()
    sync_project_to_vault(db, user_id, project.id, settings)
    return [serialize_chapter(c, include_content=False) for c in ordered]


def create_note(
    db: Session,
    user_id: str,
    project_id: str,
    settings: Any,
    *,
    category: str,
    title: str,
    content_md: str = "",
) -> dict[str, Any] | None:
    project = db.execute(
        select(WritingProject).where(WritingProject.id == project_id, WritingProject.user_id == user_id)
    ).scalar_one_or_none()
    if project is None:
        return None
    note = WritingNote(
        project_id=project.id,
        user_id=user_id,
        category=category if category in VALID_NOTE_CATEGORIES else "other",
        title=title.strip()[:200] or "Note",
        content_md=content_md,
    )
    db.add(note)
    db.commit()
    db.refresh(note)
    sync_project_to_vault(db, user_id, project.id, settings)
    return serialize_note(note)


def update_note(
    db: Session,
    user_id: str,
    note_id: str,
    settings: Any,
    patch: dict[str, Any],
) -> dict[str, Any] | None:
    note = db.execute(
        select(WritingNote).where(WritingNote.id == note_id, WritingNote.user_id == user_id)
    ).scalar_one_or_none()
    if note is None:
        return None
    if "category" in patch and patch["category"] in VALID_NOTE_CATEGORIES:
        note.category = str(patch["category"])
    if "title" in patch and str(patch["title"] or "").strip():
        note.title = str(patch["title"]).strip()[:200]
    if "content_md" in patch and patch["content_md"] is not None:
        note.content_md = str(patch["content_md"])
    note.updated_at = now()
    db.commit()
    db.refresh(note)
    sync_project_to_vault(db, user_id, note.project_id, settings)
    return serialize_note(note)


def delete_note(db: Session, user_id: str, note_id: str, settings: Any) -> bool:
    note = db.execute(
        select(WritingNote).where(WritingNote.id == note_id, WritingNote.user_id == user_id)
    ).scalar_one_or_none()
    if note is None:
        return False
    project_id = note.project_id
    db.delete(note)
    db.commit()
    sync_project_to_vault(db, user_id, project_id, settings)
    return True


def get_or_create_progress(db: Session, user_id: str) -> WritingProgress:
    prof = db.execute(
        select(WritingProgress).where(WritingProgress.user_id == user_id)
    ).scalar_one_or_none()
    if prof is None:
        prof = WritingProgress(
            user_id=user_id,
            author_level="intermediate",
            preferred_genres_json=[],
            writing_goals="",
            strengths_json=[],
            recurring_tics_json=[],
            completed_count=0,
            history_json=[],
        )
        db.add(prof)
        db.commit()
        db.refresh(prof)
    return prof


def serialize_progress(prof: WritingProgress) -> dict[str, Any]:
    level = prof.author_level if prof.author_level in VALID_AUTHOR_LEVELS else "intermediate"
    return {
        "author_level": level,
        "author_level_label": AUTHOR_LEVEL_LABELS[level]["label"],
        "preferred_genres": prof.preferred_genres_json or [],
        "writing_goals": prof.writing_goals or "",
        "strengths": prof.strengths_json or [],
        "recurring_tics": prof.recurring_tics_json or [],
        "completed_count": int(prof.completed_count or 0),
        "history": (prof.history_json or [])[-20:],
        "levels_catalog": [
            {"id": key, "label": info["label"], "description": info["description"]}
            for key, info in AUTHOR_LEVEL_LABELS.items()
        ],
    }


def update_author_profile(
    db: Session,
    user_id: str,
    *,
    author_level: str | None = None,
    preferred_genres: list[str] | None = None,
    writing_goals: str | None = None,
) -> dict[str, Any]:
    prof = get_or_create_progress(db, user_id)
    if author_level is not None:
        if author_level not in VALID_AUTHOR_LEVELS:
            raise ValueError(f"Niveau auteur invalide : {author_level}")
        prof.author_level = author_level
    if preferred_genres is not None:
        prof.preferred_genres_json = [str(g).strip()[:60] for g in preferred_genres if str(g).strip()][:12]
    if writing_goals is not None:
        prof.writing_goals = str(writing_goals).strip()[:600]
    prof.updated_at = now()
    db.commit()
    db.refresh(prof)
    return serialize_progress(prof)


def list_custom_writers(db: Session, user_id: str) -> list[dict[str, Any]]:
    rows = list(
        db.execute(
            select(WritingCustomWriter)
            .where(WritingCustomWriter.user_id == user_id)
            .order_by(WritingCustomWriter.created_at.desc())
        ).scalars().all()
    )
    return [
        {
            "id": f"custom:{r.id}",
            "raw_id": r.id,
            "is_custom": True,
            "name": r.name,
            "tagline": r.tagline or "",
            "style_focus": r.style_focus or "",
            "voice_instructions": r.voice_instructions or "",
            "priorities": r.priorities_json or [],
        }
        for r in rows
    ]


def create_custom_writer(
    db: Session,
    user_id: str,
    *,
    name: str,
    tagline: str = "",
    style_focus: str = "",
    voice_instructions: str = "",
    priorities: list[str] | None = None,
) -> dict[str, Any]:
    row = WritingCustomWriter(
        user_id=user_id,
        name=name.strip()[:160],
        tagline=tagline.strip()[:240],
        style_focus=style_focus.strip()[:200],
        voice_instructions=voice_instructions.strip(),
        priorities_json=[str(p).strip()[:120] for p in (priorities or []) if str(p).strip()][:8],
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return {
        "id": f"custom:{row.id}",
        "raw_id": row.id,
        "is_custom": True,
        "name": row.name,
        "tagline": row.tagline,
        "style_focus": row.style_focus,
        "voice_instructions": row.voice_instructions,
        "priorities": row.priorities_json or [],
    }


def delete_custom_writer(db: Session, user_id: str, writer_id: str) -> bool:
    raw_id = writer_id.removeprefix("custom:")
    row = db.execute(
        select(WritingCustomWriter).where(WritingCustomWriter.id == raw_id, WritingCustomWriter.user_id == user_id)
    ).scalar_one_or_none()
    if row is None:
        return False
    db.delete(row)
    db.commit()
    return True
