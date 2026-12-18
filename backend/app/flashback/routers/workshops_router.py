"""Routeur FastAPI des Ateliers Actifs Flashback (`/api/flashback/workshops/*`)."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import AiProviderError, DifficultyTier, VertexGenAiAdapter
from app.flashback.deps import (
    CurrentUser,
    FlashbackSettingsAdapter,
    get_fb_db_session,
    get_fb_settings,
    get_fb_vertex,
    require_current_user,
)
from app.flashback.methodo_engine import (
    add_custom_methodo_card,
    delete_methodo_card,
    export_methodo_cards_to_flashcards,
    generate_theme_methodo_cards,
    get_theme_methodo_cards,
)
from app.flashback.models import Theme, utc_now
from app.flashback.models_learning import (
    FailedQuestionEntry,
    Flashcard,
    FlashcardSet,
    PracticeSession,
)
from app.flashback.pedagogical_prompts import validate_and_shuffle_quiz_options
from app.flashback.workshop_text_hygiene import (
    clean_self_contained_text,
    sanitize_quiz_question_dict,
)
from app.flashback.workshops_engine import (
    _serialize_flashcard,
    check_and_repair_workshop_item,
    convert_failed_question_to_flashcard,
    create_custom_flashcard,
    create_image_occlusion_flashcard,
    create_saboteur_find_error_challenge,
    evaluate_blank_page_recall,
    generate_flashcards_batch_5,
    generate_quiz_batch_5,
    generate_rapid_drill_burst,
    generate_workshop_focus_suggestions,
    grade_quiz_submission_and_record_mistakes,
    review_flashcard_fsrs,
    serialize_flashcard_set,
    update_custom_flashcard,
    verify_saboteur_correction,
)

router = APIRouter(prefix="/api/flashback/workshops", tags=["flashback-workshops"])


class ProgressiveBatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    difficulty: DifficultyTier = DifficultyTier.MEDIUM
    difficulty_level: int | None = Field(default=None, ge=1, le=10)
    batch_index: int = Field(default=0, ge=0, le=50)
    total_batches: int | None = Field(default=None, ge=1, le=50)
    exam_mode: bool = False
    time_limit_seconds: int | None = Field(default=None, ge=60, le=14_400)
    session_id: str | None = Field(default=None, max_length=36)
    focus_prompt: str | None = Field(default=None, max_length=600)
    set_id: str | None = Field(default=None, max_length=36)


class FsrsReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rating: Literal[1, 2, 3, 4]


class CustomFlashcardCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    front_markdown: str = Field(..., min_length=1, max_length=8_000)
    back_markdown: str = Field(..., min_length=1, max_length=16_000)
    difficulty_tier: Literal["easy", "medium", "hard"] = "medium"
    set_id: str | None = Field(default=None, max_length=36)


class CustomFlashcardUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    front_markdown: str | None = Field(default=None, min_length=1, max_length=8_000)
    back_markdown: str | None = Field(default=None, min_length=1, max_length=16_000)


class OcclusionCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    figure_anchor_id: str = Field(..., min_length=4, max_length=36)
    difficulty: DifficultyTier = DifficultyTier.MEDIUM
    masks: list[dict[str, Any]] | None = None


class QuizSubmitRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    answers: dict[str, str]


class TextRecallRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str = Field(..., min_length=1, max_length=100_000)


class CheckWorkshopItemRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    theme_id: str = Field(..., min_length=4, max_length=36)
    item_kind: Literal["flashcard", "quiz"]
    question: str = Field(..., min_length=1, max_length=4000)
    expected_answer: str = Field(..., min_length=1, max_length=4000)
    choices: list[str] | None = None
    explanation: str = Field(default="", max_length=4000)
    student_note: str = Field(default="", max_length=1000)
    flashcard_id: str | None = Field(default=None, max_length=36)
    session_id: str | None = Field(default=None, max_length=36)
    question_id: str | None = Field(default=None, max_length=64)


def _require_owned_theme(db: Session, *, user_id: str, theme_id: str) -> Theme:
    theme = db.execute(
        select(Theme).where(
            Theme.id == theme_id,
            Theme.user_id == user_id,
            Theme.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if theme is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Thème introuvable ou non autorisé.",
        )
    return theme


@router.get("/themes/{theme_id}/flashcards")
def list_theme_flashcards(
    theme_id: str,
    due_only: bool = False,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    _require_owned_theme(db, user_id=current_user.id, theme_id=theme_id)
    stmt = select(Flashcard).where(
        Flashcard.theme_id == theme_id,
        Flashcard.user_id == current_user.id,
        Flashcard.deleted_at.is_(None),
    )
    if due_only:
        stmt = stmt.where(Flashcard.due_at <= utc_now())
    cards = db.execute(stmt.order_by(Flashcard.due_at.asc())).scalars().all()
    sets = (
        db.execute(
            select(FlashcardSet)
            .where(
                FlashcardSet.theme_id == theme_id,
                FlashcardSet.user_id == current_user.id,
            )
            .order_by(FlashcardSet.created_at.desc())
        )
        .scalars()
        .all()
    )
    counts: dict[str | None, int] = {}
    for c in cards:
        counts[c.set_id] = counts.get(c.set_id, 0) + 1
    return {
        "cards": [_serialize_flashcard(c) for c in cards],
        "sets": [
            serialize_flashcard_set(s, card_count=counts[s.id])
            for s in sets
            if counts.get(s.id)
        ],
        "legacy_count": counts.get(None, 0),
    }


@router.delete("/flashcards/sets/{set_id}")
def delete_flashcard_set(
    set_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    """Supprime un set : ses cartes sont retirées (soft-delete) puis le set lui-même."""
    card_set = db.execute(
        select(FlashcardSet).where(
            FlashcardSet.id == set_id,
            FlashcardSet.user_id == current_user.id,
        )
    ).scalar_one_or_none()
    if card_set is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Set de flashcards introuvable.",
        )
    cards = (
        db.execute(
            select(Flashcard).where(
                Flashcard.set_id == set_id,
                Flashcard.user_id == current_user.id,
                Flashcard.deleted_at.is_(None),
            )
        )
        .scalars()
        .all()
    )
    now = utc_now()
    for c in cards:
        c.deleted_at = now
        c.set_id = None
    db.delete(card_set)
    db.flush()
    return {"deleted": True, "set_id": set_id, "deleted_count": len(cards)}


@router.delete("/flashcards/{flashcard_id}")
def delete_single_flashcard(
    flashcard_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    """Supprime (soft-delete) une flashcard appartenant à l'utilisateur."""
    card = db.execute(
        select(Flashcard).where(
            Flashcard.id == flashcard_id,
            Flashcard.user_id == current_user.id,
            Flashcard.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if card is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Flashcard introuvable.",
        )
    card.deleted_at = utc_now()
    db.flush()
    return {"deleted": True, "flashcard_id": flashcard_id}


@router.delete("/themes/{theme_id}/flashcards")
def clear_theme_flashcards(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    """Vide (soft-delete) toutes les flashcards d'un thème pour repartir d'un jeu neuf."""
    _require_owned_theme(db, user_id=current_user.id, theme_id=theme_id)
    cards = (
        db.execute(
            select(Flashcard).where(
                Flashcard.theme_id == theme_id,
                Flashcard.user_id == current_user.id,
                Flashcard.deleted_at.is_(None),
            )
        )
        .scalars()
        .all()
    )
    now = utc_now()
    for c in cards:
        c.deleted_at = now
    db.flush()
    return {"deleted_count": len(cards)}


@router.get("/themes/{theme_id}/quiz/sessions")
def list_theme_quiz_sessions(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    """Liste tous les sets de Quiz / Examens générés pour ce thème."""
    _require_owned_theme(db, user_id=current_user.id, theme_id=theme_id)
    sessions = (
        db.execute(
            select(PracticeSession)
            .where(
                PracticeSession.theme_id == theme_id,
                PracticeSession.user_id == current_user.id,
                PracticeSession.workshop_kind.in_(["quiz", "exam"]),
            )
            .order_by(PracticeSession.created_at.desc())
            .limit(30)
        )
        .scalars()
        .all()
    )
    return {
        "sessions": [
            {
                "id": s.id,
                "workshop_kind": s.workshop_kind,
                "difficulty_tier": s.difficulty_tier,
                "score_pct": s.score_pct,
                "created_at": s.created_at.isoformat(),
                "questions": [
                    sanitize_quiz_question_dict(q)
                    for q in list(s.items_json or [])
                    if isinstance(q, dict)
                ],
                "answers": {
                    str(k): clean_self_contained_text(str(v))
                    for k, v in dict(s.answers_json or {}).items()
                },
            }
            for s in sessions
        ]
    }


@router.delete("/quiz/{session_id}")
def delete_quiz_session(
    session_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    """Supprime un set de quiz/examen appartenant à l'utilisateur."""
    sess = db.execute(
        select(PracticeSession).where(
            PracticeSession.id == session_id,
            PracticeSession.user_id == current_user.id,
            PracticeSession.workshop_kind.in_(["quiz", "exam"]),
        )
    ).scalar_one_or_none()
    if sess is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Set de quiz introuvable.",
        )
    db.delete(sess)
    db.flush()
    return {"deleted": True, "session_id": session_id}


@router.get("/themes/{theme_id}/focus-suggestions")
def get_theme_focus_suggestions_endpoint(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    """Propose 10 cibles rapides de révision pour Flashcards & Quiz."""
    try:
        return generate_workshop_focus_suggestions(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            settings=settings,
            vertex=vertex,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/themes/{theme_id}/flashcards/batch-5", status_code=status.HTTP_201_CREATED)
def generate_flashcards_5x5_endpoint(
    theme_id: str,
    payload: ProgressiveBatchRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        return generate_flashcards_batch_5(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            difficulty=payload.difficulty,
            difficulty_level=payload.difficulty_level,
            batch_index=payload.batch_index,
            total_batches=payload.total_batches,
            settings=settings,
            vertex=vertex,
            focus_prompt=payload.focus_prompt,
            set_id=payload.set_id,
        )
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/flashcards/{flashcard_id}/review")
def review_flashcard_endpoint(
    flashcard_id: str,
    payload: FsrsReviewRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    try:
        return review_flashcard_fsrs(
            db,
            user_id=current_user.id,
            flashcard_id=flashcard_id,
            rating=payload.rating,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/themes/{theme_id}/flashcards/custom", status_code=status.HTTP_201_CREATED)
def create_custom_flashcard_endpoint(
    theme_id: str,
    payload: CustomFlashcardCreateRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    try:
        return create_custom_flashcard(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            front_markdown=payload.front_markdown,
            back_markdown=payload.back_markdown,
            difficulty_tier=payload.difficulty_tier,
            set_id=payload.set_id,
        )
    except ValueError as exc:
        msg = str(exc)
        code = status.HTTP_404_NOT_FOUND if "introuvable" in msg.lower() else status.HTTP_422_UNPROCESSABLE_ENTITY
        raise HTTPException(status_code=code, detail=msg) from exc


@router.patch("/flashcards/{flashcard_id}")
def update_custom_flashcard_endpoint(
    flashcard_id: str,
    payload: CustomFlashcardUpdateRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    if payload.front_markdown is None and payload.back_markdown is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Fournissez au moins le recto ou le verso à modifier.",
        )
    try:
        return update_custom_flashcard(
            db,
            user_id=current_user.id,
            flashcard_id=flashcard_id,
            front_markdown=payload.front_markdown,
            back_markdown=payload.back_markdown,
        )
    except ValueError as exc:
        msg = str(exc)
        code = status.HTTP_404_NOT_FOUND if "introuvable" in msg.lower() else status.HTTP_422_UNPROCESSABLE_ENTITY
        raise HTTPException(status_code=code, detail=msg) from exc


@router.post("/themes/{theme_id}/occlusion", status_code=status.HTTP_201_CREATED)
def create_occlusion_card_endpoint(
    theme_id: str,
    payload: OcclusionCreateRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    try:
        return create_image_occlusion_flashcard(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            figure_anchor_id=payload.figure_anchor_id,
            masks=payload.masks,
            difficulty=payload.difficulty,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/themes/{theme_id}/quiz/batch-5", status_code=status.HTTP_201_CREATED)
def generate_quiz_5x5_endpoint(
    theme_id: str,
    payload: ProgressiveBatchRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        return generate_quiz_batch_5(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            difficulty=payload.difficulty,
            difficulty_level=payload.difficulty_level,
            batch_index=payload.batch_index,
            total_batches=payload.total_batches,
            exam_mode=payload.exam_mode,
            time_limit_seconds=payload.time_limit_seconds,
            session_id=payload.session_id,
            settings=settings,
            vertex=vertex,
            focus_prompt=payload.focus_prompt,
        )
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/quiz/{session_id}/submit")
def submit_quiz_answers_endpoint(
    session_id: str,
    payload: QuizSubmitRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    try:
        return grade_quiz_submission_and_record_mistakes(
            db,
            user_id=current_user.id,
            session_id=session_id,
            answers=payload.answers,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.get("/themes/{theme_id}/failed-questions")
def list_theme_failed_questions(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    _require_owned_theme(db, user_id=current_user.id, theme_id=theme_id)
    entries = (
        db.execute(
            select(FailedQuestionEntry)
            .where(
                FailedQuestionEntry.user_id == current_user.id,
                FailedQuestionEntry.theme_id == theme_id,
                FailedQuestionEntry.mastered.is_(False),
            )
            .order_by(FailedQuestionEntry.next_review_at.asc())
        )
        .scalars()
        .all()
    )
    return {
        "failed_questions": [
            {
                "id": e.id,
                "question_stem": clean_self_contained_text(e.question_stem),
                "choices": [clean_self_contained_text(str(c)) for c in (e.choices_json or [])],
                "correct_answer": clean_self_contained_text(e.correct_answer),
                "wrong_user_answer": clean_self_contained_text(e.wrong_user_answer),
                "explanation_markdown": clean_self_contained_text(e.explanation_markdown),
                "anchor_code": e.anchor_code,
                "consecutive_correct": e.consecutive_correct,
                "linked_flashcard_id": e.linked_flashcard_id,
                "next_review_at": e.next_review_at.isoformat(),
            }
            for e in entries
        ]
    }


@router.post(
    "/themes/{theme_id}/failed-questions/retry-session",
    status_code=status.HTTP_201_CREATED,
)
def create_failed_questions_retry_quiz(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    _require_owned_theme(db, user_id=current_user.id, theme_id=theme_id)
    entries = (
        db.execute(
            select(FailedQuestionEntry)
            .where(
                FailedQuestionEntry.user_id == current_user.id,
                FailedQuestionEntry.theme_id == theme_id,
                FailedQuestionEntry.mastered.is_(False),
            )
            .order_by(FailedQuestionEntry.next_review_at.asc())
            .limit(10)
        )
        .scalars()
        .all()
    )
    if not entries:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Aucune question ratée en attente sur ce thème !",
        )

    now_seed = utc_now().isoformat()
    questions: list[dict[str, Any]] = []
    for idx, e in enumerate(entries, start=1):
        sanitized = sanitize_quiz_question_dict(
            {
                "id": f"retry-{idx}",
                "failed_entry_id": e.id,
                "question_type": "mcq",
                "stem": e.question_stem,
                "choices": e.choices_json,
                "correct_answer": e.correct_answer,
                "explanation": e.explanation_markdown,
                "anchor_code": e.anchor_code,
            }
        )
        shuffled_choices, final_correct = validate_and_shuffle_quiz_options(
            stem=str(sanitized["stem"]),
            choices=list(sanitized["choices"]),
            correct_answer=str(sanitized["correct_answer"]),
            seed_hint=f"retry:{now_seed}:{idx}",
        )
        sanitized["choices"] = shuffled_choices
        sanitized["correct_answer"] = final_correct
        questions.append(sanitized)
    sess = PracticeSession(
        user_id=current_user.id,
        theme_id=theme_id,
        workshop_kind="failed_quiz_retry",
        status="active",
        items_json=questions,
        answers_json={},
    )
    db.add(sess)
    db.flush()
    return {"session_id": sess.id, "questions": questions}


@router.post("/failed-questions/{failed_id}/to-flashcard", status_code=status.HTTP_201_CREATED)
def promote_failed_question_to_fsrs(
    failed_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    try:
        return convert_failed_question_to_flashcard(
            db, user_id=current_user.id, failed_entry_id=failed_id
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/themes/{theme_id}/blank-page")
def run_blank_page_heatmap_endpoint(
    theme_id: str,
    payload: TextRecallRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        return evaluate_blank_page_recall(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            student_recall_text=payload.text,
            settings=settings,
            vertex=vertex,
        )
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/themes/{theme_id}/saboteur", status_code=status.HTTP_201_CREATED)
def start_saboteur_challenge_endpoint(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        return create_saboteur_find_error_challenge(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            settings=settings,
            vertex=vertex,
        )
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/saboteur/{session_id}/verify")
def verify_saboteur_challenge_endpoint(
    session_id: str,
    payload: TextRecallRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        return verify_saboteur_correction(
            db,
            user_id=current_user.id,
            session_id=session_id,
            student_diagnosis=payload.text,
            settings=settings,
            vertex=vertex,
        )
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/check-item")
def check_workshop_item_endpoint(
    payload: CheckWorkshopItemRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    """Vérifie et corrige une flashcard ou une question de QCM signalée par l'élève."""
    try:
        return check_and_repair_workshop_item(
            db,
            user_id=current_user.id,
            theme_id=payload.theme_id,
            item_kind=payload.item_kind,
            question=payload.question,
            expected_answer=payload.expected_answer,
            choices=payload.choices,
            explanation=payload.explanation,
            student_note=payload.student_note,
            flashcard_id=payload.flashcard_id,
            session_id=payload.session_id,
            question_id=payload.question_id,
            settings=settings,
            vertex=vertex,
        )
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/themes/{theme_id}/drill", status_code=status.HTTP_201_CREATED)
def start_rapid_drill_endpoint(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        return generate_rapid_drill_burst(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            settings=settings,
            vertex=vertex,
        )
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


class MethodoGenerateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    difficulty_level: int = Field(default=5, ge=1, le=10)
    force_refresh: bool = False


class MethodoCustomCardRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(..., min_length=3, max_length=260)
    reflex: str = Field(..., min_length=2, max_length=500)
    category: str = Field(default="Perso", max_length=60)
    steps: list[str] = Field(default_factory=list, max_length=5)
    formula_or_rule: str = Field(default="", max_length=320)
    pitfall: str = Field(default="", max_length=300)
    mini_example: str = Field(default="", max_length=480)


class MethodoExportFsrsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    card_ids: list[str] | None = Field(default=None, max_length=40)


@router.get("/themes/{theme_id}/methodo")
def get_methodo_cards_endpoint(
    theme_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    try:
        return get_theme_methodo_cards(db, user_id=current_user.id, theme_id=theme_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/themes/{theme_id}/methodo/generate")
def generate_methodo_cards_endpoint(
    theme_id: str,
    payload: MethodoGenerateRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    try:
        return generate_theme_methodo_cards(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            settings=settings,
            vertex=vertex,
            difficulty_level=payload.difficulty_level,
            force_refresh=payload.force_refresh,
        )
    except AiProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/themes/{theme_id}/methodo/custom", status_code=status.HTTP_201_CREATED)
def add_custom_methodo_card_endpoint(
    theme_id: str,
    payload: MethodoCustomCardRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    try:
        return add_custom_methodo_card(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            question=payload.question,
            reflex=payload.reflex,
            category=payload.category,
            steps=payload.steps,
            formula_or_rule=payload.formula_or_rule,
            pitfall=payload.pitfall,
            mini_example=payload.mini_example,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.delete("/themes/{theme_id}/methodo/{card_id}")
def delete_methodo_card_endpoint(
    theme_id: str,
    card_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    try:
        return delete_methodo_card(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            card_id=card_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/themes/{theme_id}/methodo/to-flashcards")
def export_methodo_to_flashcards_endpoint(
    theme_id: str,
    payload: MethodoExportFsrsRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, Any]:
    try:
        return export_methodo_cards_to_flashcards(
            db,
            user_id=current_user.id,
            theme_id=theme_id,
            card_ids=payload.card_ids,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
