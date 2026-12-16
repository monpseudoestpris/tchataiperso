"""Routeur FastAPI des Exercices Maths & Physique (`/api/flashback/stem/*`)."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import desc, select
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
from app.flashback.models import Theme, utc_now
from app.flashback.models_learning import StemExerciseSession
from app.flashback.stem_exercise_modes import (
    MAX_STEM_IMAGE_BYTES,
    StemUploadValidationError,
    add_custom_stem_suggestion,
    delete_stem_suggestion,
    generate_stem_exercise_from_images,
    generate_stem_exercise_variant,
    parse_visual_types_field,
    suggest_stem_exercises_for_theme,
    validate_stem_reference_images,
)
from app.flashback.stem_exercises_engine import (
    VALID_DISCIPLINES,
    _normalize_questions,
    convert_stem_session_to_flashcards,
    generate_stem_exercise,
    grade_single_question,
    grade_stem_exercise_session,
    serialize_stem_session,
)

router = APIRouter(prefix="/api/flashback/stem", tags=["flashback-stem"])


StemDisciplineLiteral = Literal["math", "physics", "svt", "technology", "history_geo", "languages"]


class StemGenerateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    discipline: StemDisciplineLiteral = "math"
    level: Literal["college", "seconde", "premiere", "terminale", "superieur"] = "terminale"
    exercise_format: Literal["guided_steps", "bac_problem", "application", "challenge"] = "guided_steps"
    visual_types: list[str] | None = Field(default=None, max_length=6)
    topic_prompt: str = Field(default="", max_length=1000)
    difficulty_level: int = Field(default=5, ge=1, le=10)


class StemSuggestionsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    discipline: StemDisciplineLiteral = "math"
    level: Literal["college", "seconde", "premiere", "terminale", "superieur"] = "seconde"
    force_refresh: bool = False
    difficulty_level: int = Field(default=5, ge=1, le=10)


class StemCustomSuggestionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    description: str = Field(..., min_length=2, max_length=800)
    title: str = Field(default="", max_length=140)
    category: str = Field(default="Perso", max_length=60)
    difficulty_badge: Literal["echauffement", "classique", "approfondissement", "controle"] = "classique"
    discipline: StemDisciplineLiteral = "math"
    level: Literal["college", "seconde", "premiere", "terminale", "superieur"] = "seconde"
    exercise_format: Literal["guided_steps", "bac_problem", "application", "challenge"] = "guided_steps"
    visual_types: list[str] = Field(default_factory=list, max_length=3)


class StemSubmitRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    answers: dict[str, str] = Field(default_factory=dict)


class StemHintRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question_id: str = Field(..., min_length=1, max_length=32)


class StemFlashcardsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    target_theme_id: str | None = Field(default=None, max_length=36)


class StemInlineGradeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question_id: str = Field(default="q1", max_length=32)
    prompt_markdown: str = Field(..., min_length=1, max_length=4000)
    question_type: Literal["numeric", "mcq", "open"] = "open"
    expected_answer: str = Field(default="", max_length=2000)
    accepted_answers: list[str] = Field(default_factory=list, max_length=8)
    expected_numeric: float | None = None
    tolerance_pct: float = Field(default=2.0, ge=0.1, le=20.0)
    solution_markdown: str = Field(default="", max_length=4000)
    statement_markdown: str = Field(default="", max_length=24_000)
    points: float = Field(default=4.0, ge=0.5, le=20.0)
    student_answer: str = Field(default="", max_length=4000)


class StemSaveFromChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    theme_id: str | None = Field(default=None, max_length=36)
    discipline: StemDisciplineLiteral = "math"
    level: Literal["college", "seconde", "premiere", "terminale", "superieur"] = "terminale"
    title: str = Field(..., min_length=1, max_length=240)
    statement_markdown: str = Field(..., min_length=1, max_length=24_000)
    questions: list[dict[str, Any]] = Field(..., min_length=1, max_length=10)
    visual_types: list[str] = Field(default_factory=list, max_length=6)


def _get_owned_session(db: Session, session_id: str, user_id: str) -> StemExerciseSession:
    session = db.scalar(
        select(StemExerciseSession).where(
            StemExerciseSession.id == session_id,
            StemExerciseSession.user_id == user_id,
        )
    )
    if not session:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Exercice introuvable.")
    return session


@router.post("/themes/{theme_id}/generate", status_code=status.HTTP_201_CREATED)
async def api_generate_theme_stem_exercise(
    theme_id: str,
    body: StemGenerateRequest,
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    theme = db.scalar(select(Theme).where(Theme.id == theme_id, Theme.user_id == user.id))
    if not theme:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thème introuvable.")
    try:
        session = await generate_stem_exercise(
            db,
            settings,
            vertex,
            user_id=user.id,
            theme_id=theme_id,
            discipline=body.discipline,
            level=body.level,
            exercise_format=body.exercise_format,
            visual_types=body.visual_types,
            topic_prompt=body.topic_prompt,
            difficulty_level=body.difficulty_level,
            source_origin="studio",
        )
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    return serialize_stem_session(session)


@router.post("/themes/{theme_id}/generate-from-image", status_code=status.HTTP_201_CREATED)
async def api_generate_theme_stem_exercise_from_image(
    theme_id: str,
    images: list[UploadFile] = File(...),
    discipline: str = Form(default="math"),
    level: str = Form(default="seconde"),
    exercise_format: str = Form(default="guided_steps"),
    visual_types: str = Form(default=""),
    topic_prompt: str = Form(default=""),
    difficulty_level: int = Form(default=5, ge=1, le=10),
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    theme = db.scalar(select(Theme).where(Theme.id == theme_id, Theme.user_id == user.id))
    if not theme:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thème introuvable.")

    raw_files: list[tuple[str, bytes]] = []
    for upload in images:
        # Lecture bornée à MAX_STEM_IMAGE_BYTES + 1 pour détecter un dépassement sans charger un fichier géant en RAM
        data = await upload.read(MAX_STEM_IMAGE_BYTES + 1)
        await upload.close()
        raw_files.append((upload.filename or "image", data))

    try:
        media_parts = validate_stem_reference_images(raw_files)
    except StemUploadValidationError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    try:
        session = await generate_stem_exercise_from_images(
            db,
            settings,
            vertex,
            user_id=user.id,
            theme_id=theme_id,
            media_parts=media_parts,
            discipline=discipline,
            level=level,
            exercise_format=exercise_format,
            visual_types=parse_visual_types_field(visual_types),
            topic_prompt=topic_prompt[:1000],
            difficulty_level=difficulty_level,
        )
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    return serialize_stem_session(session)


@router.post("/themes/{theme_id}/suggestions")
async def api_suggest_theme_stem_exercises(
    theme_id: str,
    body: StemSuggestionsRequest | None = None,
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    theme = db.scalar(select(Theme).where(Theme.id == theme_id, Theme.user_id == user.id))
    if not theme:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thème introuvable.")
    req_body = body or StemSuggestionsRequest()
    try:
        return await suggest_stem_exercises_for_theme(
            db,
            settings,
            vertex,
            user_id=user.id,
            theme_id=theme_id,
            discipline=req_body.discipline,
            level=req_body.level,
            force_refresh=req_body.force_refresh,
            difficulty_level=req_body.difficulty_level,
        )
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc


@router.post("/themes/{theme_id}/suggestions/custom", status_code=status.HTTP_201_CREATED)
def api_add_custom_theme_stem_suggestion(
    theme_id: str,
    body: StemCustomSuggestionRequest,
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    try:
        return add_custom_stem_suggestion(
            db,
            user_id=user.id,
            theme_id=theme_id,
            description=body.description,
            title=body.title,
            category=body.category,
            difficulty_badge=body.difficulty_badge,
            discipline=body.discipline,
            level=body.level,
            exercise_format=body.exercise_format,
            visual_types=body.visual_types,
        )
    except ValueError as exc:
        code = status.HTTP_404_NOT_FOUND if "introuvable" in str(exc).lower() else status.HTTP_400_BAD_REQUEST
        raise HTTPException(status_code=code, detail=str(exc)) from exc


@router.delete("/themes/{theme_id}/suggestions/{suggestion_id}")
def api_delete_theme_stem_suggestion(
    theme_id: str,
    suggestion_id: str,
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    try:
        return delete_stem_suggestion(
            db,
            user_id=user.id,
            theme_id=theme_id,
            suggestion_id=suggestion_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/generate", status_code=status.HTTP_201_CREATED)
async def api_generate_free_stem_exercise(
    body: StemGenerateRequest,
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        session = await generate_stem_exercise(
            db,
            settings,
            vertex,
            user_id=user.id,
            theme_id=None,
            discipline=body.discipline,
            level=body.level,
            exercise_format=body.exercise_format,
            visual_types=body.visual_types,
            topic_prompt=body.topic_prompt,
            difficulty_level=body.difficulty_level,
            source_origin="chat",
        )
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    return serialize_stem_session(session)


@router.get("/sessions")
def api_list_stem_sessions(
    theme_id: str | None = Query(default=None),
    discipline: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> list[dict[str, Any]]:
    stmt = select(StemExerciseSession).where(StemExerciseSession.user_id == user.id)
    if theme_id:
        stmt = stmt.where(StemExerciseSession.theme_id == theme_id)
    if discipline in VALID_DISCIPLINES:
        stmt = stmt.where(StemExerciseSession.discipline == discipline)
    rows = db.scalars(stmt.order_by(desc(StemExerciseSession.created_at)).limit(limit)).all()
    return [serialize_stem_session(s) for s in rows]


@router.get("/sessions/{session_id}")
def api_get_stem_session(
    session_id: str,
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    return serialize_stem_session(_get_owned_session(db, session_id, user.id))


class StemVariantRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    difficulty_level: int = Field(default=5, ge=1, le=10)


@router.post("/sessions/{session_id}/variant", status_code=status.HTTP_201_CREATED)
async def api_generate_stem_variant(
    session_id: str,
    body: StemVariantRequest | None = None,
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    """Régénère une variante isomorphe d'un exercice existant avec de nouvelles valeurs."""
    diff = body.difficulty_level if body is not None else 5
    try:
        session = await generate_stem_exercise_variant(
            db,
            settings,
            vertex,
            user_id=user.id,
            session_id=session_id,
            difficulty_level=diff,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    return serialize_stem_session(session)


@router.delete("/sessions/{session_id}")
def api_delete_stem_session(
    session_id: str,
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    session = _get_owned_session(db, session_id, user.id)
    db.delete(session)
    db.commit()
    return {"deleted": True, "id": session_id}


@router.post("/sessions/{session_id}/hint")
def api_reveal_stem_hint(
    session_id: str,
    body: StemHintRequest,
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    session = _get_owned_session(db, session_id, user.id)
    q_match = next(
        (q for q in (session.questions_json or []) if str(q.get("id")) == body.question_id),
        None,
    )
    if not q_match:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Question introuvable.")
    hints = list(q_match.get("hints") or [])
    revealed = dict(session.revealed_hints_json or {})
    cur = int(revealed.get(body.question_id, 0) or 0)
    nxt = min(len(hints), cur + 1)
    revealed[body.question_id] = nxt
    session.revealed_hints_json = revealed
    session.updated_at = utc_now()
    db.commit()
    db.refresh(session)
    return serialize_stem_session(session)


@router.post("/sessions/{session_id}/submit")
async def api_submit_stem_answers(
    session_id: str,
    body: StemSubmitRequest,
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    session = _get_owned_session(db, session_id, user.id)
    try:
        updated = await grade_stem_exercise_session(db, settings, vertex, session, body.answers)
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    return serialize_stem_session(updated)


@router.post("/sessions/{session_id}/flashcards", status_code=status.HTTP_201_CREATED)
def api_convert_stem_to_flashcards(
    session_id: str,
    body: StemFlashcardsRequest,
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    session = _get_owned_session(db, session_id, user.id)
    try:
        cards = convert_stem_session_to_flashcards(db, session, target_theme_id=body.target_theme_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    return {"created_count": len(cards), "cards": cards}


@router.post("/grade-inline")
async def api_grade_inline_stem_question(
    body: StemInlineGradeRequest,
    user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    del user  # authentification requise
    question = {
        "id": body.question_id,
        "prompt_markdown": body.prompt_markdown,
        "question_type": body.question_type,
        "expected_answer": body.expected_answer,
        "accepted_answers": body.accepted_answers,
        "expected_numeric": body.expected_numeric,
        "tolerance_pct": body.tolerance_pct,
        "solution_markdown": body.solution_markdown,
        "points": body.points,
    }
    try:
        return await grade_single_question(
            settings,
            vertex,
            question,
            body.student_answer,
            statement_markdown=body.statement_markdown,
        )
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc


@router.post("/save-from-chat", status_code=status.HTTP_201_CREATED)
def api_save_stem_exercise_from_chat(
    body: StemSaveFromChatRequest,
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    if body.theme_id:
        theme = db.scalar(select(Theme).where(Theme.id == body.theme_id, Theme.user_id == user.id))
        if not theme:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thème introuvable.")
    questions = _normalize_questions(body.questions)
    if not questions:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Aucune question valide.")
    session = StemExerciseSession(
        user_id=user.id,
        theme_id=body.theme_id,
        discipline=body.discipline,
        level=body.level,
        exercise_format="guided_steps",
        visual_types_json=body.visual_types[:6],
        title=body.title.strip()[:240],
        topic_prompt=body.title.strip()[:240],
        statement_markdown=body.statement_markdown.strip(),
        questions_json=questions,
        student_answers_json={},
        revealed_hints_json={},
        grading_json=None,
        score_20=None,
        status="in_progress",
        source_origin="chat",
        model_id="chat-inline",
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return serialize_stem_session(session)
