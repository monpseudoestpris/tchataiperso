"""Routeur FastAPI `/api/code/*` du Studio Code (ADR-0015).

Toutes les routes exigent `current_user` et filtrent strictement par `user_id`.
Aucune exécution de code utilisateur n'a lieu sur le serveur.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..code_catalog import EXERCISE_KIND_IDS, LEVEL_IDS, catalog_payload
from ..code_engine import coach_reply, evaluate_submission, generate_exercise, generate_lesson
from ..code_models import CodeExercise, CodeLesson, CodeProfile, CodeSubmission
from ..code_store import (
    award_xp,
    due_cards,
    enqueue_cards,
    get_owned_card,
    get_owned_exercise,
    get_owned_profile,
    list_profiles,
    review_card,
    serialize_card,
    serialize_exercise,
    serialize_lesson,
    serialize_profile,
    serialize_submission,
    upsert_profile,
)
from ..config import Settings
from ..deps import current_user, get_db, get_settings
from ..google_cloud import ProviderError
from ..models import User, now

router = APIRouter(prefix="/api/code", tags=["code"])

XP_EXERCISE_PASSED = 25
XP_EXERCISE_PARTIAL = 10
XP_CARD_REVIEW = 3


# --------------------------------------------------------- schémas requêtes


class ProfileUpsertBody(BaseModel):
    tech_id: str = Field(min_length=1, max_length=60)
    tech_label: str = Field(default="", max_length=120)
    bridge_tech: str = Field(default="", max_length=80)
    level: str = Field(default="L1", max_length=4)
    daily_goal_xp: int = Field(default=40, ge=10, le=500)


class ProfilePatchBody(BaseModel):
    level: str | None = Field(default=None, max_length=4)
    bridge_tech: str | None = Field(default=None, max_length=80)
    daily_goal_xp: int | None = Field(default=None, ge=10, le=500)


class GenerateExerciseBody(BaseModel):
    kind: str = Field(default="write", max_length=20)
    theme: str = Field(default="", max_length=160)
    level: str | None = Field(default=None, max_length=4)


class SaveDraftBody(BaseModel):
    code: str = Field(max_length=24000)


class SubmitCodeBody(BaseModel):
    code: str = Field(min_length=1, max_length=24000)


class CoachAskBody(BaseModel):
    question: str = Field(min_length=1, max_length=1500)
    code: str = Field(default="", max_length=24000)


class AddCardsBody(BaseModel):
    exercise_id: str | None = Field(default=None, max_length=36)
    theme_label: str = Field(default="", max_length=160)
    cards: list[dict[str, Any]] = Field(min_length=1, max_length=10)


class ReviewCardBody(BaseModel):
    quality: int = Field(ge=0, le=5)


class GenerateLessonBody(BaseModel):
    kind: str = Field(default="lesson", max_length=20)
    theme: str = Field(min_length=1, max_length=160)
    level: str | None = Field(default=None, max_length=4)


# --------------------------------------------------------- helpers


def _profile_or_404(db: Session, user: User, profile_id: str) -> CodeProfile:
    profile = get_owned_profile(db, user.id, profile_id)
    if profile is None:
        raise HTTPException(404, "Profil de code introuvable.")
    return profile


def _exercise_or_404(db: Session, user: User, exercise_id: str) -> CodeExercise:
    ex = get_owned_exercise(db, user.id, exercise_id)
    if ex is None:
        raise HTTPException(404, "Exercice introuvable.")
    return ex


def _latest_submission(db: Session, user_id: str, exercise_id: str) -> CodeSubmission | None:
    return db.execute(
        select(CodeSubmission)
        .where(CodeSubmission.user_id == user_id, CodeSubmission.exercise_id == exercise_id)
        .order_by(CodeSubmission.created_at.desc())
        .limit(1)
    ).scalar_one_or_none()


# --------------------------------------------------------- catalogue & profils


@router.get("/catalog")
def get_catalog(user: User = Depends(current_user)):
    _ = user
    return catalog_payload()


@router.get("/profiles")
def get_profiles(db: Session = Depends(get_db), user: User = Depends(current_user)):
    profiles = list_profiles(db, user.id)
    return {"profiles": [serialize_profile(db, p) for p in profiles]}


@router.post("/profiles")
def create_or_update_profile(
    body: ProfileUpsertBody,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    if body.level not in LEVEL_IDS:
        raise HTTPException(422, "Niveau invalide (attendu : L1 à L5).")
    profile = upsert_profile(
        db,
        user.id,
        tech_id=body.tech_id,
        tech_label=body.tech_label,
        bridge_tech=body.bridge_tech,
        level=body.level,
        daily_goal_xp=body.daily_goal_xp,
    )
    return {"profile": serialize_profile(db, profile)}


@router.patch("/profiles/{profile_id}")
def patch_profile(
    profile_id: str,
    body: ProfilePatchBody,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    profile = _profile_or_404(db, user, profile_id)
    if body.level is not None:
        if body.level not in LEVEL_IDS:
            raise HTTPException(422, "Niveau invalide (attendu : L1 à L5).")
        profile.level = body.level
    if body.bridge_tech is not None:
        profile.bridge_tech = body.bridge_tech.strip()[:80]
    if body.daily_goal_xp is not None:
        profile.daily_goal_xp = body.daily_goal_xp
    profile.updated_at = now()
    db.commit()
    db.refresh(profile)
    return {"profile": serialize_profile(db, profile)}


@router.delete("/profiles/{profile_id}")
def delete_profile(
    profile_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    profile = _profile_or_404(db, user, profile_id)
    db.delete(profile)
    db.commit()
    return {"deleted": True}


# --------------------------------------------------------- exercices


@router.get("/profiles/{profile_id}/exercises")
def get_exercises(
    profile_id: str,
    limit: int = Query(default=25, ge=1, le=50),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    profile = _profile_or_404(db, user, profile_id)
    rows = list(
        db.execute(
            select(CodeExercise)
            .where(CodeExercise.user_id == user.id, CodeExercise.profile_id == profile.id)
            .order_by(CodeExercise.created_at.desc())
            .limit(limit)
        ).scalars()
    )
    result = [serialize_exercise(ex, latest_submission=_latest_submission(db, user.id, ex.id)) for ex in rows]
    return {"exercises": result}


@router.post("/profiles/{profile_id}/exercises/generate")
async def create_exercise(
    profile_id: str,
    body: GenerateExerciseBody,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
):
    profile = _profile_or_404(db, user, profile_id)
    kind = body.kind if body.kind in EXERCISE_KIND_IDS else "write"
    level = body.level if (body.level in LEVEL_IDS) else profile.level
    theme = body.theme.strip() or "Fondamentaux"

    tech_label = profile.tech_label
    editor_lang = profile.editor_lang
    bridge_tech = profile.bridge_tech

    try:
        generated = await generate_exercise(
            settings,
            tech_label=tech_label,
            editor_lang=editor_lang,
            level=level,
            kind=kind,
            theme=theme,
            bridge_tech=bridge_tech,
        )
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from exc

    ex = CodeExercise(
        user_id=user.id,
        profile_id=profile.id,
        kind=kind,
        theme_label=theme[:160],
        level=level,
        title=generated["title"],
        prompt_md=generated["prompt_md"],
        starter_code=generated["starter_code"],
        draft_code=generated["starter_code"],
        solution_code=generated["solution_code"],
        hints_json=generated["hints"],
        tests_json=generated["tests"],
        concepts_json=generated["key_concepts"],
        coach_messages_json=[],
        status="todo",
    )
    db.add(ex)
    db.commit()
    db.refresh(ex)
    return {"exercise": serialize_exercise(ex)}


@router.patch("/exercises/{exercise_id}/draft")
def save_draft(
    exercise_id: str,
    body: SaveDraftBody,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    ex = _exercise_or_404(db, user, exercise_id)
    ex.draft_code = body.code
    if ex.status == "todo" and body.code.strip() != ex.starter_code.strip():
        ex.status = "in_progress"
    ex.updated_at = now()
    db.commit()
    return {"saved": True, "status": ex.status}


@router.post("/exercises/{exercise_id}/submit")
async def submit_code(
    exercise_id: str,
    body: SubmitCodeBody,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
):
    ex = _exercise_or_404(db, user, exercise_id)
    profile = _profile_or_404(db, user, ex.profile_id)

    tech_label = profile.tech_label
    level = ex.level
    ex_title = ex.title
    prompt_md = ex.prompt_md
    starter_code = ex.starter_code
    solution_code = ex.solution_code
    tests = list(ex.tests_json or [])

    try:
        review = await evaluate_submission(
            settings,
            tech_label=tech_label,
            level=level,
            exercise_title=ex_title,
            prompt_md=prompt_md,
            starter_code=starter_code,
            solution_code=solution_code,
            tests=tests,
            user_code=body.code,
        )
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from exc

    sub = CodeSubmission(
        user_id=user.id,
        exercise_id=ex.id,
        code=body.code,
        verdict=review["verdict"],
        score_pct=review["score_pct"],
        review_json=review,
    )
    db.add(sub)

    ex.draft_code = body.code
    ex.attempts_count += 1
    ex.best_score_pct = max(ex.best_score_pct, review["score_pct"])
    was_passed = ex.status == "passed"
    if review["verdict"] == "passed":
        ex.status = "passed"
        if not was_passed:
            award_xp(profile, XP_EXERCISE_PASSED)
    else:
        if ex.status == "todo":
            ex.status = "in_progress"
        if review["verdict"] == "partial" and ex.attempts_count == 1:
            award_xp(profile, XP_EXERCISE_PARTIAL)
    ex.updated_at = now()

    db.commit()
    db.refresh(sub)
    db.refresh(ex)
    db.refresh(profile)
    return {
        "submission": serialize_submission(sub),
        "exercise": serialize_exercise(ex, latest_submission=sub),
        "profile": serialize_profile(db, profile),
    }


@router.post("/exercises/{exercise_id}/coach")
async def ask_coach(
    exercise_id: str,
    body: CoachAskBody,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
):
    ex = _exercise_or_404(db, user, exercise_id)
    profile = _profile_or_404(db, user, ex.profile_id)

    history = list(ex.coach_messages_json or [])
    current_code = body.code if body.code else (ex.draft_code or ex.starter_code)

    try:
        answer = await coach_reply(
            settings,
            tech_label=profile.tech_label,
            level=ex.level,
            exercise_title=ex.title,
            prompt_md=ex.prompt_md,
            user_code=current_code,
            history=history,
            question=body.question,
            bridge_tech=profile.bridge_tech,
        )
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from exc

    updated_history = (
        history
        + [
            {"role": "user", "content": body.question.strip()},
            {"role": "assistant", "content": answer},
        ]
    )[-20:]
    ex.coach_messages_json = updated_history
    ex.updated_at = now()
    db.commit()
    return {"reply": answer, "coach_messages": updated_history}


# --------------------------------------------------------- flashcards SM-2


@router.get("/profiles/{profile_id}/cards/due")
def get_due_cards(
    profile_id: str,
    limit: int = Query(default=20, ge=1, le=50),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    profile = _profile_or_404(db, user, profile_id)
    cards = due_cards(db, user.id, profile.id, limit=limit)
    return {"cards": [serialize_card(c) for c in cards]}


@router.post("/profiles/{profile_id}/cards")
def add_cards(
    profile_id: str,
    body: AddCardsBody,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    profile = _profile_or_404(db, user, profile_id)
    ex_id = None
    if body.exercise_id:
        ex = _exercise_or_404(db, user, body.exercise_id)
        if ex.profile_id != profile.id:
            raise HTTPException(400, "L'exercice n'appartient pas à ce profil.")
        ex_id = ex.id
    added = enqueue_cards(db, profile, body.cards, exercise_id=ex_id, theme_label=body.theme_label)
    return {"added": added, "profile": serialize_profile(db, profile)}


@router.post("/cards/{card_id}/review")
def submit_card_review(
    card_id: str,
    body: ReviewCardBody,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    card = get_owned_card(db, user.id, card_id)
    if card is None:
        raise HTTPException(404, "Flashcard introuvable.")
    profile = _profile_or_404(db, user, card.profile_id)
    updated = review_card(db, card, body.quality)
    award_xp(profile, XP_CARD_REVIEW)
    db.commit()
    db.refresh(profile)
    return {"card": serialize_card(updated), "profile": serialize_profile(db, profile)}


# --------------------------------------------------------- fiches & mini-cours


@router.get("/profiles/{profile_id}/lessons")
def get_lessons(
    profile_id: str,
    limit: int = Query(default=25, ge=1, le=50),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    profile = _profile_or_404(db, user, profile_id)
    rows = list(
        db.execute(
            select(CodeLesson)
            .where(CodeLesson.user_id == user.id, CodeLesson.profile_id == profile.id)
            .order_by(CodeLesson.created_at.desc())
            .limit(limit)
        ).scalars()
    )
    return {"lessons": [serialize_lesson(row) for row in rows]}


@router.post("/profiles/{profile_id}/lessons/generate")
async def create_lesson(
    profile_id: str,
    body: GenerateLessonBody,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
):
    profile = _profile_or_404(db, user, profile_id)
    kind = "cheatsheet" if body.kind == "cheatsheet" else "lesson"
    level = body.level if (body.level in LEVEL_IDS) else profile.level

    try:
        generated = await generate_lesson(
            settings,
            tech_label=profile.tech_label,
            editor_lang=profile.editor_lang,
            level=level,
            theme=body.theme,
            kind=kind,
            bridge_tech=profile.bridge_tech,
        )
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from exc

    lesson = CodeLesson(
        user_id=user.id,
        profile_id=profile.id,
        kind=kind,
        theme_label=body.theme.strip()[:160],
        level=level,
        title=generated["title"],
        content_json=generated,
    )
    db.add(lesson)
    db.commit()
    db.refresh(lesson)
    return {"lesson": serialize_lesson(lesson)}
