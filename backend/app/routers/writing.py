"""Routeur REST `/api/writing/*` — Ouvrages, Chapitres, Univers, Coffre, Exports, Profil, Relecture & Lexique."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..deps import current_user, get_db, get_settings
from ..google_cloud import ProviderError
from ..models import User
from ..offline_mode import OfflineModeError
from ..writing_export import export_project_docx, export_project_html, export_project_markdown, export_project_text
from ..writing_lexicon import query_writing_lexicon
from ..writing_models import WritingChapter, WritingProject
from ..writing_review import reply_to_writing_review, run_writing_review
from ..writing_store import (
    create_chapter,
    create_custom_writer,
    create_note,
    create_project,
    delete_chapter,
    delete_custom_writer,
    delete_note,
    delete_project,
    get_or_create_progress,
    get_project_detail,
    list_projects,
    reorder_chapters,
    serialize_progress,
    update_author_profile,
    update_chapter,
    update_note,
    update_project,
)
from ..writing_vault import (
    create_project_snapshot,
    get_user_vault_status,
    list_project_snapshots,
    slugify_segment,
)
from ..writing_writers import WritingLLMUnavailable, list_all_writers

router = APIRouter(prefix="/api/writing", tags=["writing"])


class CreateProjectRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    kind: str = "book"
    subtitle: str = ""
    genre: str = ""
    synopsis: str = ""
    target_word_count: int = 0
    initial_chapters: list[str] = Field(default_factory=list)


class UpdateProjectRequest(BaseModel):
    title: str | None = None
    subtitle: str | None = None
    genre: str | None = None
    synopsis: str | None = None
    target_word_count: int | None = None
    status: str | None = None
    settings: dict[str, Any] | None = None


class CreateChapterRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    summary: str = ""
    status: str = "planned"
    target_word_count: int = 0


class UpdateChapterRequest(BaseModel):
    title: str | None = None
    summary: str | None = None
    status: str | None = None
    target_word_count: int | None = None
    content_json: dict[str, Any] | None = None
    content_html: str | None = None
    content_text: str | None = None


class ReorderChaptersRequest(BaseModel):
    chapter_ids: list[str] = Field(default_factory=list)


class CreateNoteRequest(BaseModel):
    category: str = "character"
    title: str = Field(..., min_length=1, max_length=200)
    content_md: str = ""


class UpdateNoteRequest(BaseModel):
    category: str | None = None
    title: str | None = None
    content_md: str | None = None


class SnapshotRequest(BaseModel):
    label: str = "Snapshot manuel"


class UpdateProfileRequest(BaseModel):
    author_level: str | None = None
    preferred_genres: list[str] | None = None
    writing_goals: str | None = None


class CreateCustomWriterRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=160)
    tagline: str = ""
    style_focus: str = ""
    voice_instructions: str = ""
    priorities: list[str] = Field(default_factory=list)


class ReviewRequest(BaseModel):
    chapter_id: str | None = None
    selected_excerpt: str = ""
    reviewer_kind: str = "editor"
    writer_id: str | None = None
    focus: str = "global"
    include_universe_notes: bool = True


class ReviewReplyRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=3000)


class LexiconRequest(BaseModel):
    mode: str = "lexicon"  # synonyms | lexicon
    query: str = Field(..., min_length=1, max_length=200)
    context_sentence: str = ""


def _raise_ai_error(exc: Exception) -> None:
    if isinstance(exc, OfflineModeError):
        raise HTTPException(status_code=503, detail={"code": "OFFLINE_MODE", "message": str(exc)}) from exc
    if isinstance(exc, (WritingLLMUnavailable, ProviderError)):
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if isinstance(exc, ValueError):
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    raise exc


@router.get("/vault/status")
def writing_vault_status(user: User = Depends(current_user), settings=Depends(get_settings)):
    return get_user_vault_status(user.id, settings)


@router.get("/profile")
def get_writing_profile(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return serialize_progress(get_or_create_progress(db, user.id))


@router.patch("/profile")
def patch_writing_profile(body: UpdateProfileRequest, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        return update_author_profile(
            db,
            user.id,
            author_level=body.author_level,
            preferred_genres=body.preferred_genres,
            writing_goals=body.writing_goals,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/projects")
def list_writing_projects_route(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {"projects": list_projects(db, user.id)}


@router.post("/projects", status_code=201)
def create_writing_project_route(
    body: CreateProjectRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    return create_project(
        db,
        user.id,
        settings,
        title=body.title,
        kind=body.kind,
        subtitle=body.subtitle,
        genre=body.genre,
        synopsis=body.synopsis,
        target_word_count=body.target_word_count,
        initial_chapters=body.initial_chapters,
    )


@router.get("/projects/{project_id}")
def get_writing_project_route(project_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    detail = get_project_detail(db, user.id, project_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="Ouvrage introuvable.")
    return detail


@router.patch("/projects/{project_id}")
def patch_writing_project_route(
    project_id: str,
    body: UpdateProjectRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    detail = update_project(db, user.id, project_id, settings, body.model_dump(exclude_unset=True))
    if detail is None:
        raise HTTPException(status_code=404, detail="Ouvrage introuvable.")
    return detail


@router.delete("/projects/{project_id}")
def delete_writing_project_route(project_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not delete_project(db, user.id, project_id):
        raise HTTPException(status_code=404, detail="Ouvrage introuvable.")
    return {"deleted": True}


@router.post("/projects/{project_id}/chapters", status_code=201)
def create_writing_chapter_route(
    project_id: str,
    body: CreateChapterRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    ch = create_chapter(
        db,
        user.id,
        project_id,
        settings,
        title=body.title,
        summary=body.summary,
        status=body.status,
        target_word_count=body.target_word_count,
    )
    if ch is None:
        raise HTTPException(status_code=404, detail="Ouvrage introuvable.")
    return ch


@router.patch("/chapters/{chapter_id}")
def patch_writing_chapter_route(
    chapter_id: str,
    body: UpdateChapterRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    ch = update_chapter(db, user.id, chapter_id, settings, body.model_dump(exclude_unset=True))
    if ch is None:
        raise HTTPException(status_code=404, detail="Chapitre introuvable.")
    return ch


@router.delete("/chapters/{chapter_id}")
def delete_writing_chapter_route(
    chapter_id: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    if not delete_chapter(db, user.id, chapter_id, settings):
        raise HTTPException(status_code=404, detail="Chapitre introuvable.")
    return {"deleted": True}


@router.post("/projects/{project_id}/chapters/reorder")
def reorder_writing_chapters_route(
    project_id: str,
    body: ReorderChaptersRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    ordered = reorder_chapters(db, user.id, project_id, body.chapter_ids, settings)
    if ordered is None:
        raise HTTPException(status_code=404, detail="Ouvrage introuvable.")
    return {"chapters": ordered}


@router.post("/projects/{project_id}/notes", status_code=201)
def create_writing_note_route(
    project_id: str,
    body: CreateNoteRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    note = create_note(db, user.id, project_id, settings, category=body.category, title=body.title, content_md=body.content_md)
    if note is None:
        raise HTTPException(status_code=404, detail="Ouvrage introuvable.")
    return note


@router.patch("/notes/{note_id}")
def patch_writing_note_route(
    note_id: str,
    body: UpdateNoteRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    note = update_note(db, user.id, note_id, settings, body.model_dump(exclude_unset=True))
    if note is None:
        raise HTTPException(status_code=404, detail="Fiche introuvable.")
    return note


@router.delete("/notes/{note_id}")
def delete_writing_note_route(
    note_id: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    if not delete_note(db, user.id, note_id, settings):
        raise HTTPException(status_code=404, detail="Fiche introuvable.")
    return {"deleted": True}


@router.get("/projects/{project_id}/snapshots")
def list_writing_snapshots_route(
    project_id: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    project = db.execute(
        select(WritingProject).where(WritingProject.id == project_id, WritingProject.user_id == user.id)
    ).scalar_one_or_none()
    if project is None:
        raise HTTPException(status_code=404, detail="Ouvrage introuvable.")
    return {"snapshots": list_project_snapshots(user.id, project.id, project.title, settings)}


@router.post("/projects/{project_id}/snapshots", status_code=201)
def create_writing_snapshot_route(
    project_id: str,
    body: SnapshotRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    snap = create_project_snapshot(db, user.id, project_id, settings, label=body.label)
    if snap is None:
        raise HTTPException(status_code=404, detail="Ouvrage introuvable.")
    return snap


@router.get("/projects/{project_id}/export")
def export_writing_project_route(
    project_id: str,
    format: str = Query("docx", pattern="^(docx|md|txt|html)$"),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    project = db.execute(
        select(WritingProject).where(WritingProject.id == project_id, WritingProject.user_id == user.id)
    ).scalar_one_or_none()
    if project is None:
        raise HTTPException(status_code=404, detail="Ouvrage introuvable.")
    chapters = list(
        db.execute(
            select(WritingChapter)
            .where(WritingChapter.project_id == project.id, WritingChapter.user_id == user.id)
            .order_by(WritingChapter.position.asc())
        ).scalars().all()
    )
    slug = slugify_segment(project.title, fallback="ouvrage")
    headers = {"X-Content-Type-Options": "nosniff"}
    if format == "docx":
        data = export_project_docx(project, chapters)
        headers["Content-Disposition"] = f'attachment; filename="{slug}.docx"'
        return Response(
            content=data,
            media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            headers=headers,
        )
    if format == "md":
        headers["Content-Disposition"] = f'attachment; filename="{slug}.md"'
        return Response(content=export_project_markdown(project, chapters), media_type="text/markdown; charset=utf-8", headers=headers)
    if format == "txt":
        headers["Content-Disposition"] = f'attachment; filename="{slug}.txt"'
        return Response(content=export_project_text(project, chapters), media_type="text/plain; charset=utf-8", headers=headers)
    headers["Content-Disposition"] = f'attachment; filename="{slug}.html"'
    return Response(content=export_project_html(project, chapters), media_type="text/html; charset=utf-8", headers=headers)


@router.get("/writers")
def list_writing_writers_route(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {"writers": list_all_writers(db, user.id)}


@router.post("/writers/custom", status_code=201)
def create_custom_writer_route(
    body: CreateCustomWriterRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    return create_custom_writer(
        db,
        user.id,
        name=body.name,
        tagline=body.tagline,
        style_focus=body.style_focus,
        voice_instructions=body.voice_instructions,
        priorities=body.priorities,
    )


@router.delete("/writers/custom/{writer_id}")
def delete_custom_writer_route(writer_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not delete_custom_writer(db, user.id, writer_id):
        raise HTTPException(status_code=404, detail="Écrivain introuvable.")
    return {"deleted": True}


@router.post("/projects/{project_id}/review")
async def run_writing_review_route(
    project_id: str,
    body: ReviewRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    try:
        rev = await run_writing_review(
            db,
            user.id,
            project_id,
            settings,
            chapter_id=body.chapter_id,
            selected_excerpt=body.selected_excerpt,
            reviewer_kind=body.reviewer_kind,
            writer_id=body.writer_id,
            focus=body.focus,
            include_universe_notes=body.include_universe_notes,
        )
    except Exception as exc:
        _raise_ai_error(exc)
    if rev is None:
        raise HTTPException(status_code=404, detail="Ouvrage ou chapitre introuvable.")
    return rev


@router.post("/reviews/{review_id}/reply")
async def reply_writing_review_route(
    review_id: str,
    body: ReviewReplyRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    try:
        rev = await reply_to_writing_review(db, user.id, review_id, settings, user_message=body.message)
    except Exception as exc:
        _raise_ai_error(exc)
    if rev is None:
        raise HTTPException(status_code=404, detail="Relecture introuvable.")
    return rev


@router.post("/lexicon")
async def query_writing_lexicon_route(
    body: LexiconRequest,
    user: User = Depends(current_user),
    settings=Depends(get_settings),
):
    _ = user
    try:
        return await query_writing_lexicon(
            settings,
            mode=body.mode,
            query=body.query,
            context_sentence=body.context_sentence,
        )
    except Exception as exc:
        _raise_ai_error(exc)
