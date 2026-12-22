"""Routeur REST `/api/writing/auto-stories/*` — Mode 3 Écriture Automatique + 100 Auteurs + Nano Banana 3."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..deps import current_user, get_db, get_settings
from ..google_cloud import ProviderError
from ..models import User
from ..offline_mode import OfflineModeError
from ..writing_auto_story import (
    AUTO_STORY_TYPES,
    convert_auto_story_to_project,
    create_auto_story,
    delete_auto_story,
    generate_auto_story_image,
    generate_auto_story_step,
    get_auto_story,
    list_auto_stories,
    update_auto_story,
)
from ..writing_models import WritingAutoStory
from ..writing_style_authors import STYLE_AUTHORS_CATALOG
from ..writing_vault import resolve_auto_story_image_path
from ..writing_writers import WritingLLMUnavailable

router = APIRouter(prefix="/api/writing/auto-stories", tags=["writing-auto-stories"])


class CreateAutoStoryRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    story_type: str = "rpg_scenario"
    brief_md: str = ""
    universe_md: str = ""
    tone: str = ""
    art_style: str = "illustration cinématographique"
    style_author: str = ""


class UpdateAutoStoryRequest(BaseModel):
    title: str | None = None
    story_type: str | None = None
    brief_md: str | None = None
    universe_md: str | None = None
    tone: str | None = None
    art_style: str | None = None
    style_author: str | None = None
    outline_md: str | None = None
    outline_validated: bool | None = None
    pitch_md: str | None = None
    characters: list[dict[str, Any]] | None = None
    npcs: list[dict[str, Any]] | None = None
    locations: list[dict[str, Any]] | None = None
    items: list[dict[str, Any]] | None = None
    events: list[dict[str, Any]] | None = None
    scenario_sections: list[dict[str, Any]] | None = None


class GenerateStepRequest(BaseModel):
    step: str  # outline | characters | npcs | locations | items | events | scenario
    instruction: str = ""


class GenerateImageRequest(BaseModel):
    slot_id: str = Field(..., min_length=1, max_length=60)
    target_kind: str = "scene"  # cover | character | npc | location | item | scene
    title: str = ""
    prompt: str = ""
    aspect_ratio: str = "16:9"


def _raise_err(exc: Exception) -> None:
    if isinstance(exc, OfflineModeError):
        raise HTTPException(status_code=503, detail={"code": "OFFLINE_MODE", "message": str(exc)}) from exc
    if isinstance(exc, (WritingLLMUnavailable, ProviderError)):
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if isinstance(exc, ValueError):
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    raise exc


@router.get("/style-authors")
def list_style_authors_route(user: User = Depends(current_user)):
    _ = user
    return {
        "authors": list(STYLE_AUTHORS_CATALOG),
        "story_types": [{"id": k, "label": v} for k, v in AUTO_STORY_TYPES.items()],
    }


@router.get("")
def list_auto_stories_route(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {"stories": list_auto_stories(db, user.id)}


@router.post("", status_code=201)
def create_auto_story_route(
    body: CreateAutoStoryRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    return create_auto_story(
        db,
        user.id,
        settings,
        title=body.title,
        story_type=body.story_type,
        brief_md=body.brief_md,
        universe_md=body.universe_md,
        tone=body.tone,
        art_style=body.art_style,
        style_author=body.style_author,
    )


@router.get("/{story_id}")
def get_auto_story_route(story_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    st = get_auto_story(db, user.id, story_id)
    if st is None:
        raise HTTPException(status_code=404, detail="Dossier introuvable.")
    return st


@router.patch("/{story_id}")
def patch_auto_story_route(
    story_id: str,
    body: UpdateAutoStoryRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    st = update_auto_story(db, user.id, story_id, settings, body.model_dump(exclude_unset=True))
    if st is None:
        raise HTTPException(status_code=404, detail="Dossier introuvable.")
    return st


@router.delete("/{story_id}")
def delete_auto_story_route(story_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not delete_auto_story(db, user.id, story_id):
        raise HTTPException(status_code=404, detail="Dossier introuvable.")
    return {"deleted": True}


@router.post("/{story_id}/generate-step")
async def generate_step_route(
    story_id: str,
    body: GenerateStepRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    try:
        st = await generate_auto_story_step(
            db,
            user.id,
            story_id,
            settings,
            step=body.step,
            instruction=body.instruction,
        )
    except Exception as exc:
        _raise_err(exc)
    if st is None:
        raise HTTPException(status_code=404, detail="Dossier introuvable.")
    return st


@router.post("/{story_id}/generate-image")
async def generate_image_route(
    story_id: str,
    body: GenerateImageRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    try:
        st = await generate_auto_story_image(
            db,
            user.id,
            story_id,
            settings,
            slot_id=body.slot_id,
            target_kind=body.target_kind,
            title=body.title,
            prompt=body.prompt,
            aspect_ratio=body.aspect_ratio,
        )
    except Exception as exc:
        _raise_err(exc)
    if st is None:
        raise HTTPException(status_code=404, detail="Dossier introuvable.")
    return st


@router.get("/{story_id}/images/{filename}")
def serve_auto_story_image_route(
    story_id: str,
    filename: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    row = db.execute(
        select(WritingAutoStory).where(WritingAutoStory.id == story_id, WritingAutoStory.user_id == user.id)
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Image introuvable.")
    img_path = resolve_auto_story_image_path(user.id, story_id, filename, settings)
    if img_path is None:
        raise HTTPException(status_code=404, detail="Image introuvable.")
    return FileResponse(img_path, headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600"})


@router.post("/{story_id}/to-project", status_code=201)
def convert_to_project_route(
    story_id: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    settings=Depends(get_settings),
):
    proj = convert_auto_story_to_project(db, user.id, story_id, settings)
    if proj is None:
        raise HTTPException(status_code=404, detail="Dossier introuvable.")
    return proj
