"""Routeur FastAPI pour le Mode Commentaire de Documents (`/api/flashback/commentary/*`)."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import AiProviderError, VertexGenAiAdapter
from app.flashback.commentary_engine import (
    complete_commentary_session,
    create_commentary_session,
    create_flashcards_from_commentary,
    delete_commentary_session,
    get_commentary_session,
    list_commentary_sessions,
    propose_commentary_topics,
    request_question_assist,
    serialize_commentary_session,
    submit_question_reply,
    user_scoped_commentary_path,
)
from app.flashback.deps import (
    CurrentUser,
    FlashbackSettingsAdapter,
    get_fb_db_session,
    get_fb_settings,
    get_fb_vertex,
    require_current_user,
)
from app.flashback.models import Theme
from app.flashback.vault import build_safe_binary_headers

router = APIRouter(prefix="/api/flashback/commentary", tags=["flashback-commentary"])


CommentaryExerciseMode = Literal[
    "corpus_commentary", "introduction", "conclusion", "essay_plan"
]


class ProposeTopicsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    focus_prompt: str = Field(default="", max_length=600)
    exclude_titles: list[str] = Field(default_factory=list, max_length=50)
    exercise_mode: CommentaryExerciseMode = "corpus_commentary"


class CreateCommentarySessionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    subject_title: str = Field(..., min_length=2, max_length=240)
    subject_angle: str = Field(default="", max_length=400)
    difficulty_level: int = Field(default=3, ge=1, le=5)
    doc_count: int | None = Field(default=None, ge=1, le=3)
    question_count: int | None = Field(default=None, ge=1, le=6)
    preferred_media: list[Literal["text", "chart", "table", "image"]] = Field(
        default_factory=list, max_length=4
    )
    exercise_mode: CommentaryExerciseMode = "corpus_commentary"


class SubmitQuestionReplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    answer_text: str = Field(..., min_length=1, max_length=12_000)


class QuestionAssistRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["hint", "reveal_answer"]


@router.post("/themes/{theme_id}/topics")
def propose_topics_endpoint(
    theme_id: str,
    payload: ProposeTopicsRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        return propose_commentary_topics(
            db,
            settings=settings,
            vertex=vertex,
            user_id=current_user.id,
            theme_id=theme_id,
            focus_prompt=payload.focus_prompt,
            exclude_titles=payload.exclude_titles,
            exercise_mode=payload.exercise_mode,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc


@router.post("/themes/{theme_id}/sessions", status_code=status.HTTP_201_CREATED)
def create_session_endpoint(
    theme_id: str,
    payload: CreateCommentarySessionRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        return create_commentary_session(
            db,
            settings=settings,
            vertex=vertex,
            user_id=current_user.id,
            theme_id=theme_id,
            subject_title=payload.subject_title,
            subject_angle=payload.subject_angle,
            difficulty_level=payload.difficulty_level,
            doc_count=payload.doc_count,
            question_count=payload.question_count,
            preferred_media=list(payload.preferred_media),
            exercise_mode=payload.exercise_mode,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc


@router.get("/themes/{theme_id}/sessions")
def list_sessions_endpoint(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    theme = db.execute(
        select(Theme).where(
            Theme.id == theme_id,
            Theme.user_id == current_user.id,
            Theme.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if theme is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Thème introuvable ou non autorisé.",
        )
    items = list_commentary_sessions(
        db,
        user_id=current_user.id,
        theme_id=theme_id,
    )
    return {"sessions": items}


@router.get("/sessions/{session_id}")
def get_session_endpoint(
    session_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    session = get_commentary_session(
        db,
        user_id=current_user.id,
        session_id=session_id,
    )
    if session is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Session de commentaire introuvable.",
        )
    return serialize_commentary_session(session, include_details=True)


@router.get("/sessions/{session_id}/documents/{doc_id}/image")
def get_document_image_endpoint(
    session_id: str,
    doc_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> FileResponse:
    session = get_commentary_session(
        db,
        user_id=current_user.id,
        session_id=session_id,
    )
    if session is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Session de commentaire introuvable.",
        )

    rel_path: str | None = None
    for doc in list(session.documents_json or []):
        if isinstance(doc, dict) and str(doc.get("doc_id")) == doc_id:
            raw_p = doc.get("image_storage_path")
            if isinstance(raw_p, str) and raw_p:
                rel_path = raw_p
            break
    if not rel_path:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Image de document introuvable.",
        )

    candidate = user_scoped_commentary_path(settings, current_user.id, rel_path)
    if candidate is None or not candidate.is_file():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Fichier image introuvable.",
        )

    media_type, safe_headers = build_safe_binary_headers(
        candidate,
        download_filename=candidate.name,
    )
    return FileResponse(
        path=candidate,
        media_type=media_type,
        headers=safe_headers,
    )


@router.post("/sessions/{session_id}/questions/{question_id}/reply")
def reply_to_question_endpoint(
    session_id: str,
    question_id: str,
    payload: SubmitQuestionReplyRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        return submit_question_reply(
            db,
            settings=settings,
            vertex=vertex,
            user_id=current_user.id,
            session_id=session_id,
            question_id=question_id,
            answer_text=payload.answer_text,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc


@router.post("/sessions/{session_id}/questions/{question_id}/assist")
def assist_question_endpoint(
    session_id: str,
    question_id: str,
    payload: QuestionAssistRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    try:
        return request_question_assist(
            db,
            user_id=current_user.id,
            session_id=session_id,
            question_id=question_id,
            assist_mode=payload.mode,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/sessions/{session_id}/complete")
def complete_session_endpoint(
    session_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        return complete_commentary_session(
            db,
            settings=settings,
            vertex=vertex,
            user_id=current_user.id,
            session_id=session_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc


@router.post("/sessions/{session_id}/flashcards", status_code=status.HTTP_201_CREATED)
def create_flashcards_endpoint(
    session_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        return create_flashcards_from_commentary(
            db,
            settings=settings,
            vertex=vertex,
            user_id=current_user.id,
            session_id=session_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc


@router.delete("/sessions/{session_id}")
def delete_session_endpoint(
    session_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> dict[str, Any]:
    deleted = delete_commentary_session(
        db,
        settings=settings,
        user_id=current_user.id,
        session_id=session_id,
    )
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Session de commentaire introuvable.",
        )
    return {"deleted": True, "session_id": session_id}
