from __future__ import annotations

from collections.abc import Iterator
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import AiProviderError, VertexGenAiAdapter
from app.flashback.deps import (
    CurrentUser,
    FlashbackDbAdapter,
    FlashbackSettingsAdapter,
    get_fb_db_adapter,
    get_fb_db_session,
    get_fb_settings,
    get_fb_vertex,
    require_current_user,
)
from app.flashback.models import FbTheme, utc_now
from app.flashback.models_learning import FbChatMessage, FbChatSession
from app.flashback.personas_chat import PersonaKind, stream_grounded_persona_turn
from app.flashback.socrates_opener import (
    compute_socrates_progress,
    generate_socrates_opener,
    serialize_chat_message,
)
from app.offline_mode import OfflineModeError

router = APIRouter(prefix="/api/flashback/chats", tags=["flashback-chats"])


class CreateChatSessionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    theme_id: str = Field(..., min_length=4, max_length=36)
    persona: PersonaKind = PersonaKind.PROFESSOR
    title: str = Field(default="Session pédagogique", min_length=1, max_length=200)
    allow_off_course: bool = False


class ToggleOffCourseRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    allow_off_course: bool


class GenerateOpenerRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    difficulty_level: int | None = Field(default=None, ge=1, le=10)


class SendChatTurnRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str | None = Field(default=None, max_length=16_000)
    content: str | None = Field(default=None, max_length=16_000)
    requires_deep_proof: bool = False
    difficulty_level: int | None = Field(default=None, ge=1, le=10)

    @model_validator(mode="after")
    def _ensure_question_present(self) -> "SendChatTurnRequest":
        resolved = (self.question if self.question is not None else self.content or "").strip()
        if not resolved:
            raise ValueError("La question ne peut pas être vide.")
        self.question = resolved
        return self


@router.post("", status_code=status.HTTP_201_CREATED)
def create_chat_session(
    payload: CreateChatSessionRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    theme = db.execute(
        select(FbTheme).where(
            FbTheme.id == payload.theme_id,
            FbTheme.user_id == current_user.id,
            FbTheme.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if theme is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thème introuvable.")

    sess = FbChatSession(
        user_id=current_user.id,
        theme_id=theme.id,
        persona=payload.persona.value,
        title=payload.title.strip(),
        allow_off_course=payload.allow_off_course,
    )
    db.add(sess)
    db.flush()
    return _serialize_session(sess)


@router.get("/theme/{theme_id}")
def list_theme_chat_sessions(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    theme = db.execute(
        select(FbTheme.id).where(
            FbTheme.id == theme_id,
            FbTheme.user_id == current_user.id,
            FbTheme.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if theme is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thème introuvable.")

    sessions = (
        db.execute(
            select(FbChatSession)
            .where(
                FbChatSession.theme_id == theme_id,
                FbChatSession.user_id == current_user.id,
                FbChatSession.deleted_at.is_(None),
            )
            .order_by(FbChatSession.updated_at.desc())
        )
        .scalars()
        .all()
    )
    return {"sessions": [_serialize_session(s) for s in sessions]}


@router.patch("/{session_id}/grounding")
def update_session_grounding_mode(
    session_id: str,
    payload: ToggleOffCourseRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    sess = db.execute(
        select(FbChatSession).where(
            FbChatSession.id == session_id,
            FbChatSession.user_id == current_user.id,
            FbChatSession.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if sess is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Discussion introuvable.")
    sess.allow_off_course = payload.allow_off_course
    sess.updated_at = utc_now()
    db.flush()
    return _serialize_session(sess)


@router.get("/{session_id}/messages")
def list_chat_messages(
    session_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    sess = db.execute(
        select(FbChatSession).where(
            FbChatSession.id == session_id,
            FbChatSession.user_id == current_user.id,
            FbChatSession.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if sess is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Discussion introuvable.")

    msgs = (
        db.execute(
            select(FbChatMessage)
            .where(
                FbChatMessage.session_id == session_id,
                FbChatMessage.user_id == current_user.id,
            )
            .order_by(FbChatMessage.created_at.asc())
        )
        .scalars()
        .all()
    )
    return {
        "session": _serialize_session(sess),
        "messages": [serialize_chat_message(m) for m in msgs],
        "socrates_progress": (
            compute_socrates_progress(msgs) if sess.persona == PersonaKind.SOCRATES.value else None
        ),
    }


@router.post("/{session_id}/opener")
def create_socrates_opener(
    session_id: str,
    payload: GenerateOpenerRequest | None = None,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    """Génère et persiste de façon idempotente l'énigme d'ouverture + quick replies de Socrate."""
    try:
        return generate_socrates_opener(
            db,
            session_id=session_id,
            user_id=current_user.id,
            settings=settings,
            vertex=vertex,
            difficulty_level=payload.difficulty_level if payload else None,
        )
    except OfflineModeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "OFFLINE_MODE", "message": str(exc)},
        ) from exc
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except AiProviderError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Amorce Socrate indisponible : {exc}",
        ) from exc


@router.post("/{session_id}/messages")
@router.post("/{session_id}/messages/stream")
def stream_chat_turn_sse(
    session_id: str,
    payload: SendChatTurnRequest,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db_adapter: FlashbackDbAdapter = Depends(get_fb_db_adapter),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> StreamingResponse:
    """Flux SSE non bufferisé consommant 100 % du ThemeContextBundle et validant les citations."""
    with db_adapter.session_scope() as check_db:
        exists = check_db.execute(
            select(FbChatSession.id).where(
                FbChatSession.id == session_id,
                FbChatSession.user_id == current_user.id,
                FbChatSession.deleted_at.is_(None),
            )
        ).scalar_one_or_none()
        if exists is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Discussion introuvable."
            )

    question_text = payload.question or ""

    def _event_generator() -> Iterator[str]:
        session = db_adapter.session_factory()
        try:
            yield from stream_grounded_persona_turn(
                session,
                session_id=session_id,
                user_id=current_user.id,
                user_question=question_text,
                requires_deep_proof=payload.requires_deep_proof,
                difficulty_level=payload.difficulty_level,
                settings=settings,
                vertex=vertex,
            )
        finally:
            session.close()

    return StreamingResponse(
        _event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.delete("/{session_id}")
def delete_chat_session(
    session_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    """Réinitialise une discussion (soft-delete cloisonné user_id) pour repartir d'un fil vierge."""
    sess = db.execute(
        select(FbChatSession).where(
            FbChatSession.id == session_id,
            FbChatSession.user_id == current_user.id,
            FbChatSession.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if sess is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Discussion introuvable.")
    sess.deleted_at = utc_now()
    sess.updated_at = utc_now()
    db.flush()
    return {"deleted": True, "session_id": session_id}


def _serialize_session(s: FbChatSession) -> dict[str, Any]:
    return {
        "id": s.id,
        "theme_id": s.theme_id,
        "persona": s.persona,
        "title": s.title,
        "allow_off_course": s.allow_off_course,
        "updated_at": s.updated_at.isoformat(),
    }
