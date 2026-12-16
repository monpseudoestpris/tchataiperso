"""Routeur `/api/flashback` de l'assistant Course Builder (sessions, plan validable, génération par parties, export HTML)."""

from __future__ import annotations

from pathlib import Path
import re

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import AiProviderError, VertexGenAiAdapter
from app.flashback.course_builder import (
    BuilderSessionBrief,
    create_builder_session_with_outline,
    generate_session_part,
    get_user_builder_session,
    list_user_builder_sessions,
    pause_session,
    refine_session_outline,
    update_session_outline_manual,
    validate_session_and_prepare_course,
)
from app.flashback.course_documents_service import (
    ensure_course_has_initial_document,
    recompile_course_from_documents,
)
from app.flashback.deps import (
    CurrentUser,
    FlashbackSettingsAdapter,
    get_fb_db_session,
    get_fb_settings,
    get_fb_vertex,
    require_current_user,
)
from app.flashback.editorial_prestige import build_standalone_html_export
from app.flashback.models import (
    Course,
    CourseFormatDepth,
    CourseGenMode,
    CourseMode,
    ExpertiseLevel,
)
from app.flashback.vault import (
    VaultAccessDeniedError,
    build_safe_binary_headers,
    resolve_derived_user_file,
)

router = APIRouter(prefix="/api/flashback", tags=["flashback-course-builder"])


def _truncate_ellipsis(text: str, max_len: int) -> str:
    cleaned = " ".join(text.split())
    if len(cleaned) <= max_len:
        return cleaned
    if max_len <= 1:
        return cleaned[:max_len]
    cut = cleaned[: max_len - 1]
    if " " in cut and cut.rfind(" ") >= max_len // 2:
        cut = cut[: cut.rfind(" ")]
    return f"{cut.rstrip(' ,;:-')}…"


class CreateBuilderSessionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: CourseGenMode = CourseGenMode.NEW_COURSE
    subject_id: str | None = Field(default=None, max_length=36)
    theme_id: str | None = Field(default=None, max_length=36)
    course_id: str | None = Field(default=None, max_length=36)
    subject_name: str = Field(default="", max_length=500)
    theme_title: str = Field(default="", max_length=2000)
    topic: str = Field(..., min_length=1, max_length=2000)
    expertise_level: ExpertiseLevel = ExpertiseLevel.SUPERIEUR
    expertise_detail: str = Field(default="", max_length=1000)
    format_depth: CourseFormatDepth = CourseFormatDepth.COMPLET
    course_mode: CourseMode = CourseMode.STANDARD
    native_language: str = Field(default="fr", min_length=2, max_length=16)
    target_language: str | None = Field(default=None, max_length=16)
    custom_instruction: str = Field(default="", max_length=12000)
    generate_illustrations: bool = False
    include_youtube_videos: bool = True

    @model_validator(mode="after")
    def _validate_brief(self) -> CreateBuilderSessionRequest:
        self.subject_name = _truncate_ellipsis(self.subject_name.strip(), 160)
        self.expertise_detail = _truncate_ellipsis(self.expertise_detail.strip(), 300)
        self.native_language = self.native_language.strip() or "fr"
        if self.target_language is not None:
            self.target_language = self.target_language.strip() or None

        raw_topic = self.topic.strip()
        if not raw_topic:
            raise ValueError("Le sujet du cours est obligatoire.")
        raw_instruction = self.custom_instruction.strip()
        if len(raw_topic) > 240:
            self.topic = _truncate_ellipsis(raw_topic, 240)
            if raw_topic not in raw_instruction:
                prefix = f"Sujet détaillé : {raw_topic}"
                raw_instruction = f"{prefix}\n\n{raw_instruction}" if raw_instruction else prefix
        else:
            self.topic = raw_topic
        self.custom_instruction = raw_instruction[:12000]

        raw_theme_title = self.theme_title.strip()
        self.theme_title = _truncate_ellipsis(raw_theme_title, 200) if raw_theme_title else ""

        if self.course_mode == CourseMode.LANGUAGE and (
            not self.target_language or len(self.target_language) < 2
        ):
            raise ValueError("Un cours de langue requiert 'target_language'.")
        if self.mode == CourseGenMode.APPEND_COURSE and not self.course_id:
            raise ValueError("Le mode 'append_course' requiert 'course_id'.")
        return self


class RefineOutlineRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    feedback: str = Field(..., min_length=2, max_length=1500)


class OutlinePartInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(..., min_length=2, max_length=180)
    objective: str = Field(default="", max_length=280)
    key_points: list[str] = Field(default_factory=list, max_length=10)


class UpdateOutlineRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(..., min_length=2, max_length=220)
    subtitle: str = Field(default="", max_length=300)
    learning_objectives: list[str] = Field(default_factory=list, max_length=8)
    parts: list[OutlinePartInput] = Field(..., min_length=1, max_length=12)


class GeneratePartRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    regeneration_instruction: str = Field(default="", max_length=2000)


@router.get("/course-builder/sessions")
def list_course_builder_sessions_endpoint(
    limit: int = Query(default=20, ge=1, le=50),
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, object]:
    return {
        "sessions": list_user_builder_sessions(
            db,
            user_id=current_user.id,
            limit=limit,
        )
    }


@router.post("/course-builder/sessions", status_code=status.HTTP_201_CREATED)
def create_course_builder_session_endpoint(
    payload: CreateBuilderSessionRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, object]:
    brief = BuilderSessionBrief(
        mode=payload.mode.value,
        subject_id=payload.subject_id,
        theme_id=payload.theme_id,
        course_id=payload.course_id,
        subject_name=payload.subject_name,
        theme_title=payload.theme_title,
        topic=payload.topic,
        expertise_level=payload.expertise_level.value,
        expertise_detail=payload.expertise_detail,
        format_depth=payload.format_depth.value,
        course_mode=payload.course_mode.value,
        native_language=payload.native_language,
        target_language=payload.target_language,
        custom_instruction=payload.custom_instruction,
        generate_illustrations=payload.generate_illustrations,
        include_youtube_videos=payload.include_youtube_videos,
    )
    try:
        sess = create_builder_session_with_outline(
            db,
            user_id=current_user.id,
            brief=brief,
            settings=settings,
            vertex=vertex,
        )
        return {"session": sess}
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.get("/course-builder/sessions/{session_id}")
def get_course_builder_session_endpoint(
    session_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, object]:
    try:
        return {
            "session": get_user_builder_session(
                db,
                user_id=current_user.id,
                session_id=session_id,
            )
        }
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/course-builder/sessions/{session_id}/refine-outline")
def refine_course_builder_outline_endpoint(
    session_id: str,
    payload: RefineOutlineRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, object]:
    try:
        sess = refine_session_outline(
            db,
            user_id=current_user.id,
            session_id=session_id,
            feedback=payload.feedback,
            settings=settings,
            vertex=vertex,
        )
        return {"session": sess}
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.put("/course-builder/sessions/{session_id}/outline")
def update_course_builder_outline_endpoint(
    session_id: str,
    payload: UpdateOutlineRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, object]:
    try:
        sess = update_session_outline_manual(
            db,
            user_id=current_user.id,
            session_id=session_id,
            title=payload.title,
            subtitle=payload.subtitle,
            learning_objectives=payload.learning_objectives,
            parts=[p.model_dump() for p in payload.parts],
        )
        return {"session": sess}
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/course-builder/sessions/{session_id}/validate")
def validate_course_builder_session_endpoint(
    session_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, object]:
    try:
        sess = validate_session_and_prepare_course(
            db,
            user_id=current_user.id,
            session_id=session_id,
        )
        return {"session": sess}
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/course-builder/sessions/{session_id}/parts/{part_index}/generate")
def generate_course_builder_part_endpoint(
    session_id: str,
    part_index: int,
    payload: GeneratePartRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, object]:
    try:
        return generate_session_part(
            db,
            user_id=current_user.id,
            session_id=session_id,
            part_index=part_index,
            regeneration_instruction=payload.regeneration_instruction,
            settings=settings,
            vertex=vertex,
        )
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/course-builder/sessions/{session_id}/pause")
def pause_course_builder_session_endpoint(
    session_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, object]:
    try:
        return {
            "session": pause_session(
                db,
                user_id=current_user.id,
                session_id=session_id,
            )
        }
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.get("/course-builder/illustrations/{session_id}/{part_index}")
def serve_course_builder_illustration(
    session_id: str,
    part_index: int,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> FileResponse:
    if not re.fullmatch(r"[A-Za-z0-9_-]{8,64}", session_id) or part_index < 0 or part_index > 30:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Illustration introuvable."
        )

    candidate: Path | None = None
    for ext in (".png", ".jpg"):
        rel = f"{current_user.id}/course_illustrations/{session_id}_part_{part_index}{ext}"
        try:
            candidate = resolve_derived_user_file(
                settings.derived_storage_dir,
                user_id=current_user.id,
                relative_path=rel,
            )
            break
        except VaultAccessDeniedError:
            continue

    if candidate is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Illustration introuvable."
        )

    media_type, headers = build_safe_binary_headers(
        candidate,
        download_filename=candidate.name,
    )
    return FileResponse(
        path=candidate,
        media_type=media_type,
        headers=headers,
    )


@router.get("/courses/{course_id}/export-html")
def export_course_as_standalone_html(
    course_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> Response:
    course = db.execute(
        select(Course).where(
            Course.id == course_id,
            Course.user_id == current_user.id,
            Course.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if course is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cours introuvable.")

    ensure_course_has_initial_document(db, course=course)
    if 'data-prestige-v="2"' not in (course.styled_html or ""):
        recompile_course_from_documents(
            db, course=course, change_reason="export_prestige_compile"
        )

    full_doc = build_standalone_html_export(
        title=course.title,
        inner_sanitized_html=course.styled_html,
    )
    safe_slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", course.title).strip("_")[:64] or "cours"
    return Response(
        content=full_doc,
        media_type="text/html; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{safe_slug}.html"',
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, no-store",
            "Content-Security-Policy": (
                "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:;"
            ),
        },
    )
