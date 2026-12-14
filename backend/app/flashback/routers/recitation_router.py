"""Routeur FastAPI pour le Mode Réciter 10×10 (`/api/flashback/recitation/*`)."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Body, Depends, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.flashback.ai import AiProviderError, VertexGenAiAdapter
from app.flashback.deps import (
    CurrentUser,
    FlashbackSettingsAdapter,
    get_fb_db_session,
    get_fb_settings,
    get_fb_vertex,
    require_current_user,
)
from app.flashback.recitation_engine import (
    RECITE_DIFFICULTY_LEVELS,
    RECITE_STRICTNESS_LEVELS,
    create_flashcard_from_recitation_session,
    delete_recitation_session,
    execute_recitation_turn,
    get_recitation_session,
    list_recitation_sessions,
    serialize_recitation_session,
)

router = APIRouter(prefix="/api/flashback/recitation", tags=["flashback-recitation"])


class RecitationTurnRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    session_id: str | None = Field(default=None, max_length=36)
    course_id: str | None = Field(default=None, max_length=36)
    action: Literal["start", "answer", "hint", "skip"] = "start"
    user_answer: str = Field(default="", max_length=16_000)
    difficulty_level: int = Field(default=3, ge=1, le=10)
    strictness_level: int = Field(default=3, ge=1, le=10)


class RecitationFlashcardRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    front_markdown: str | None = Field(default=None, max_length=4000)
    back_markdown: str | None = Field(default=None, max_length=6000)


@router.get("/meta")
def get_recitation_meta_endpoint(
    current_user: CurrentUser = Depends(require_current_user),
) -> dict[str, Any]:
    _ = current_user
    return {
        "difficulty_levels": RECITE_DIFFICULTY_LEVELS,
        "strictness_levels": RECITE_STRICTNESS_LEVELS,
    }


@router.get("/themes/{theme_id}/sessions")
def list_recitation_sessions_endpoint(
    theme_id: str,
    course_id: str | None = Query(default=None, max_length=36),
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    try:
        items = list_recitation_sessions(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            course_id=course_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return {"sessions": items}


@router.get("/sessions/{session_id}")
def get_recitation_session_endpoint(
    session_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    session = get_recitation_session(
        db,
        user_id=current_user.id,
        session_id=session_id,
    )
    if session is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Session de récitation introuvable.",
        )
    return serialize_recitation_session(session, include_messages=True)


@router.post("/themes/{theme_id}/turn")
def run_recitation_turn_endpoint(
    theme_id: str,
    payload: RecitationTurnRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        return execute_recitation_turn(
            db,
            settings=settings,
            vertex=vertex,
            user_id=current_user.id,
            theme_id=theme_id,
            action=payload.action,
            difficulty_level=payload.difficulty_level,
            strictness_level=payload.strictness_level,
            session_id=payload.session_id,
            course_id=payload.course_id,
            user_answer=payload.user_answer,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc


@router.post("/sessions/{session_id}/flashcard", status_code=status.HTTP_201_CREATED)
def create_flashcard_from_recitation_endpoint(
    session_id: str,
    payload: RecitationFlashcardRequest | None = Body(default=None),
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    front = payload.front_markdown if payload is not None else None
    back = payload.back_markdown if payload is not None else None
    try:
        return create_flashcard_from_recitation_session(
            db,
            user_id=current_user.id,
            session_id=session_id,
            front_markdown=front,
            back_markdown=back,
        )
    except ValueError as exc:
        detail = str(exc)
        code = (
            status.HTTP_400_BAD_REQUEST
            if "Aucun contenu" in detail
            else status.HTTP_404_NOT_FOUND
        )
        raise HTTPException(status_code=code, detail=detail) from exc


@router.delete("/sessions/{session_id}")
def delete_recitation_session_endpoint(
    session_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    deleted = delete_recitation_session(
        db,
        user_id=current_user.id,
        session_id=session_id,
    )
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Session de récitation introuvable.",
        )
    return {"deleted": True, "session_id": session_id}
