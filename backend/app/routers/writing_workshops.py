"""Routeur REST `/api/writing/workshops/*` — Mode 2 Ateliers d'écriture."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..deps import current_user, get_db, get_settings
from ..google_cloud import ProviderError
from ..models import User
from ..offline_mode import OfflineModeError
from ..writing_store import get_or_create_progress, serialize_progress
from ..writing_workshops_catalog import PROFESSOR_TONES, WORKSHOP_CATALOG, WORKSHOP_LEVEL_META
from ..writing_workshops_engine import (
    create_workshop,
    delete_workshop,
    discuss_in_workshop,
    generate_student_drafts,
    get_workshop,
    invite_writer_to_workshop,
    list_workshops,
    reroll_workshop_students,
    save_workshop_draft,
    submit_workshop_version,
    suggest_inspired_exercise,
)
from ..writing_writers import WritingLLMUnavailable

router = APIRouter(prefix="/api/writing/workshops", tags=["writing-workshops"])


class CreateWorkshopRequest(BaseModel):
    catalog_id: str | None = None
    custom_topic: str = ""
    professor_tone: str = "benevolent"
    student_count: int = Field(default=4, ge=3, le=5)
    reuse_students_from_id: str | None = None
    custom_title: str = ""
    custom_category: str = ""
    custom_technique: str = ""
    custom_prompt_md: str = ""
    target_words_override: int | None = None


class SuggestExerciseRequest(BaseModel):
    level_filter: int | None = Field(default=None, ge=1, le=4)
    theme_hint: str = ""


class RerollStudentsRequest(BaseModel):
    count: int = Field(default=4, ge=3, le=5)


class SaveDraftRequest(BaseModel):
    version: str = "v1"
    content_html: str = ""
    content_text: str = ""


class SubmitWorkshopRequest(BaseModel):
    version: str = "v1"


class DiscussWorkshopRequest(BaseModel):
    target: str = "class"  # professor | class | <student_id>
    message: str = Field(..., min_length=1, max_length=2500)


class InviteWriterRequest(BaseModel):
    writer_id: str = Field(..., min_length=1, max_length=100)


def _raise_err(exc: Exception) -> None:
    if isinstance(exc, OfflineModeError):
        raise HTTPException(status_code=503, detail={"code": "OFFLINE_MODE", "message": str(exc)}) from exc
    if isinstance(exc, (WritingLLMUnavailable, ProviderError)):
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if isinstance(exc, ValueError):
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    raise exc


@router.get("/catalog")
def get_workshops_catalog_route(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {
        "exercises": list(WORKSHOP_CATALOG),
        "levels": [{"level": k, "label": v["label"], "objective": v["objective"]} for k, v in WORKSHOP_LEVEL_META.items()],
        "professor_tones": [{"id": k, "label": v["label"]} for k, v in PROFESSOR_TONES.items()],
        "progress": serialize_progress(get_or_create_progress(db, user.id)),
    }


@router.post("/suggest")
async def suggest_exercise_route(
    body: SuggestExerciseRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    try:
        return await suggest_inspired_exercise(
            db,
            user.id,
            settings,
            level_filter=body.level_filter,
            theme_hint=body.theme_hint,
        )
    except Exception as exc:
        _raise_err(exc)


@router.get("")
def list_workshops_route(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {"workshops": list_workshops(db, user.id)}


@router.post("", status_code=201)
async def create_workshop_route(
    body: CreateWorkshopRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    try:
        return await create_workshop(
            db,
            user.id,
            settings,
            catalog_id=body.catalog_id,
            custom_topic=body.custom_topic,
            professor_tone=body.professor_tone,
            student_count=body.student_count,
            reuse_students_from_id=body.reuse_students_from_id,
            custom_title=body.custom_title,
            custom_category=body.custom_category,
            custom_technique=body.custom_technique,
            custom_prompt_md=body.custom_prompt_md,
            target_words_override=body.target_words_override,
        )
    except Exception as exc:
        _raise_err(exc)


@router.get("/{workshop_id}")
def get_workshop_route(workshop_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    ws = get_workshop(db, user.id, workshop_id)
    if ws is None:
        raise HTTPException(status_code=404, detail="Atelier introuvable.")
    return ws


@router.delete("/{workshop_id}")
def delete_workshop_route(workshop_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not delete_workshop(db, user.id, workshop_id):
        raise HTTPException(status_code=404, detail="Atelier introuvable.")
    return {"deleted": True}


@router.post("/{workshop_id}/reroll-students")
async def reroll_students_route(
    workshop_id: str,
    body: RerollStudentsRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    try:
        ws = await reroll_workshop_students(db, user.id, workshop_id, settings, count=body.count)
    except Exception as exc:
        _raise_err(exc)
    if ws is None:
        raise HTTPException(status_code=404, detail="Atelier introuvable.")
    return ws


@router.patch("/{workshop_id}/draft")
def save_draft_route(
    workshop_id: str,
    body: SaveDraftRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    ws = save_workshop_draft(
        db,
        user.id,
        workshop_id,
        settings,
        version=body.version,
        content_html=body.content_html,
        content_text=body.content_text,
    )
    if ws is None:
        raise HTTPException(status_code=404, detail="Atelier introuvable.")
    return ws


@router.post("/{workshop_id}/submit")
async def submit_workshop_route(
    workshop_id: str,
    body: SubmitWorkshopRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    try:
        ws = await submit_workshop_version(db, user.id, workshop_id, settings, version=body.version)
    except Exception as exc:
        _raise_err(exc)
    if ws is None:
        raise HTTPException(status_code=404, detail="Atelier introuvable.")
    return ws


@router.post("/{workshop_id}/student-drafts")
async def student_drafts_route(
    workshop_id: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    try:
        ws = await generate_student_drafts(db, user.id, workshop_id, settings)
    except Exception as exc:
        _raise_err(exc)
    if ws is None:
        raise HTTPException(status_code=404, detail="Atelier introuvable.")
    return ws


@router.post("/{workshop_id}/discuss")
async def discuss_workshop_route(
    workshop_id: str,
    body: DiscussWorkshopRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    try:
        ws = await discuss_in_workshop(db, user.id, workshop_id, settings, target=body.target, message=body.message)
    except Exception as exc:
        _raise_err(exc)
    if ws is None:
        raise HTTPException(status_code=404, detail="Atelier introuvable.")
    return ws


@router.post("/{workshop_id}/invite-writer")
async def invite_writer_route(
    workshop_id: str,
    body: InviteWriterRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    try:
        ws = await invite_writer_to_workshop(db, user.id, workshop_id, settings, writer_id=body.writer_id)
    except Exception as exc:
        _raise_err(exc)
    if ws is None:
        raise HTTPException(status_code=404, detail="Atelier introuvable.")
    return ws
