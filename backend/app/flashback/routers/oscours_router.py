"""Routeur FastAPI pour le mode 'Oscours, j'ai rien compris !' (`/api/flashback/oscours/*`)."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Response, status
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
from app.flashback.oscours_diagnostic import generate_oscours_diagnostic_quiz
from app.flashback.oscours_engine import (
    answer_oscours_dumb_question,
    delete_oscours_session,
    export_oscours_to_fsrs,
    generate_oscours_session,
    generate_oscours_step_illustration,
    generate_simpler_step_explanation,
    get_oscours_session,
    list_theme_oscours_sessions,
    resolve_oscours_step_illustration_file,
    serialize_oscours_session,
    update_oscours_progress,
)
from app.flashback.vault import VaultAccessDeniedError, build_safe_binary_headers

router = APIRouter(prefix="/api/flashback/oscours", tags=["flashback-oscours"])


class CreateOscoursRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    entry_mode: Literal[
        "from_scratch",
        "specific_concept",
        "course_ok_exos_hard",
        "contextual_sos",
    ] = "from_scratch"
    source_origin: Literal["tab", "course", "quiz", "exercise"] = "tab"
    target_topic: str = Field(default="", max_length=500)
    source_context: dict[str, Any] | None = None
    analogy_universe: str = Field(default="auto", max_length=40)


class OscoursSimplerRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    preferred_universe: str = Field(default="", max_length=40)


class OscoursProgressRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    current_step_index: int = Field(default=0, ge=0, le=20)
    completed_steps: list[int] = Field(default_factory=list, max_length=20)
    mark_completed: bool = False


class OscoursAskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(min_length=1, max_length=800)


class OscoursIllustrationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    force: bool = False


class OscoursDiagnosticRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    target_topic: str = Field(default="", max_length=500)


@router.post("/themes/{theme_id}/diagnostic-quiz")
def create_oscours_diagnostic_quiz_endpoint(
    theme_id: str,
    payload: OscoursDiagnosticRequest | None = None,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        return generate_oscours_diagnostic_quiz(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            target_topic=payload.target_topic if payload is not None else "",
            settings=settings,
            vertex=vertex,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc


@router.get("/themes/{theme_id}/sessions")
def list_oscours_sessions_endpoint(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> dict[str, Any]:
    try:
        return list_theme_oscours_sessions(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            settings=settings,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/themes/{theme_id}/sessions", status_code=status.HTTP_201_CREATED)
def create_oscours_session_endpoint(
    theme_id: str,
    payload: CreateOscoursRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        return generate_oscours_session(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            entry_mode=payload.entry_mode,
            source_origin=payload.source_origin,
            target_topic=payload.target_topic,
            source_context=payload.source_context,
            analogy_universe=payload.analogy_universe,
            settings=settings,
            vertex=vertex,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc


@router.get("/sessions/{session_id}")
def get_oscours_session_endpoint(
    session_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    session = get_oscours_session(db, user_id=current_user.id, session_id=session_id)
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Parcours Oscours introuvable.")
    return serialize_oscours_session(session)


@router.patch("/sessions/{session_id}/progress")
def update_oscours_progress_endpoint(
    session_id: str,
    payload: OscoursProgressRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    session = get_oscours_session(db, user_id=current_user.id, session_id=session_id)
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Parcours Oscours introuvable.")
    return update_oscours_progress(
        db,
        session=session,
        current_step_index=payload.current_step_index,
        completed_steps=payload.completed_steps,
        mark_completed=payload.mark_completed,
    )


@router.post("/sessions/{session_id}/steps/{step_index}/simpler")
def simpler_oscours_step_endpoint(
    session_id: str,
    step_index: int,
    payload: OscoursSimplerRequest | None = None,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    session = get_oscours_session(db, user_id=current_user.id, session_id=session_id)
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Parcours Oscours introuvable.")
    try:
        return generate_simpler_step_explanation(
            db,
            user_id=current_user.id,
            session=session,
            step_index=step_index,
            settings=settings,
            vertex=vertex,
            preferred_universe=payload.preferred_universe if payload else "",
        )
    except IndexError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc


@router.post("/sessions/{session_id}/steps/{step_index}/ask")
def ask_oscours_step_endpoint(
    session_id: str,
    step_index: int,
    payload: OscoursAskRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    session = get_oscours_session(db, user_id=current_user.id, session_id=session_id)
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Parcours Oscours introuvable.")
    try:
        return answer_oscours_dumb_question(
            db,
            user_id=current_user.id,
            session=session,
            step_index=step_index,
            question=payload.question,
            settings=settings,
            vertex=vertex,
        )
    except IndexError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc


@router.post("/sessions/{session_id}/export-fsrs")
def export_oscours_fsrs_endpoint(
    session_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    session = get_oscours_session(db, user_id=current_user.id, session_id=session_id)
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Parcours Oscours introuvable.")
    return export_oscours_to_fsrs(db, user_id=current_user.id, session=session)


@router.post("/sessions/{session_id}/steps/{step_index}/illustration")
def generate_oscours_step_illustration_endpoint(
    session_id: str,
    step_index: int,
    payload: OscoursIllustrationRequest | None = None,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    session = get_oscours_session(db, user_id=current_user.id, session_id=session_id)
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Parcours Oscours introuvable.")
    try:
        return generate_oscours_step_illustration(
            db,
            user_id=current_user.id,
            session=session,
            step_index=step_index,
            settings=settings,
            vertex=vertex,
            force=bool(payload.force) if payload else False,
        )
    except IndexError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc


@router.get("/sessions/{session_id}/steps/{step_index}/illustration")
def get_oscours_step_illustration_endpoint(
    session_id: str,
    step_index: int,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> Response:
    session = get_oscours_session(db, user_id=current_user.id, session_id=session_id)
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Parcours Oscours introuvable.")
    try:
        img_path = resolve_oscours_step_illustration_file(
            user_id=current_user.id,
            session=session,
            step_index=step_index,
            settings=settings,
        )
    except (IndexError, FileNotFoundError, VaultAccessDeniedError) as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    media_type, headers = build_safe_binary_headers(
        img_path,
        download_filename=f"oscours_{session_id}_step_{step_index}{img_path.suffix or '.png'}",
    )
    headers["Cache-Control"] = "private, max-age=3600"
    return Response(content=img_path.read_bytes(), media_type=media_type, headers=headers)


@router.delete("/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_oscours_session_endpoint(
    session_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> Response:
    session = get_oscours_session(db, user_id=current_user.id, session_id=session_id)
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Parcours Oscours introuvable.")
    delete_oscours_session(db, session=session, settings=settings)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
