"""Accès BDD, sérialisation, progression XP et flashcards SM-2 du Studio Code (ADR-0015).

Toutes les requêtes filtrent explicitement sur `user_id`.
"""

from __future__ import annotations

import re
import unicodedata
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .code_catalog import LEVEL_IDS, get_tech_spec, resolve_editor_lang
from .code_models import CodeCard, CodeExercise, CodeLesson, CodeProfile, CodeSubmission
from .models import now
from .srs import apply_sm2


def normalize_concept(text: str) -> str:
    value = unicodedata.normalize("NFC", text or "").casefold()
    value = re.sub(r"\s+", " ", value).strip()
    return value[:255]


def slugify_tech_id(raw: str) -> str:
    norm = unicodedata.normalize("NFKD", raw or "").encode("ascii", "ignore").decode("ascii").lower()
    slug = re.sub(r"[^a-z0-9]+", "_", norm).strip("_")
    return slug[:48] or "custom_tech"


# --------------------------------------------------------- profils & XP


def get_owned_profile(db: Session, user_id: str, profile_id: str) -> CodeProfile | None:
    return db.execute(
        select(CodeProfile).where(CodeProfile.id == profile_id, CodeProfile.user_id == user_id)
    ).scalar_one_or_none()


def get_owned_exercise(db: Session, user_id: str, exercise_id: str) -> CodeExercise | None:
    return db.execute(
        select(CodeExercise).where(CodeExercise.id == exercise_id, CodeExercise.user_id == user_id)
    ).scalar_one_or_none()


def get_owned_card(db: Session, user_id: str, card_id: str) -> CodeCard | None:
    return db.execute(
        select(CodeCard).where(CodeCard.id == card_id, CodeCard.user_id == user_id)
    ).scalar_one_or_none()


def list_profiles(db: Session, user_id: str) -> list[CodeProfile]:
    return list(
        db.execute(
            select(CodeProfile).where(CodeProfile.user_id == user_id).order_by(CodeProfile.updated_at.desc())
        ).scalars()
    )


def upsert_profile(
    db: Session,
    user_id: str,
    *,
    tech_id: str,
    tech_label: str = "",
    bridge_tech: str = "",
    level: str = "L1",
    daily_goal_xp: int = 40,
) -> CodeProfile:
    spec = get_tech_spec(tech_id)
    canonical_id = spec.id if spec else slugify_tech_id(tech_id or tech_label)
    canonical_label = spec.name if spec else (tech_label.strip() or tech_id.strip() or "Technologie")[:120]
    editor_lang = resolve_editor_lang(canonical_id, canonical_label)
    safe_level = level if level in LEVEL_IDS else "L1"
    safe_goal = max(10, min(500, int(daily_goal_xp)))

    existing = db.execute(
        select(CodeProfile).where(CodeProfile.user_id == user_id, CodeProfile.tech_id == canonical_id)
    ).scalar_one_or_none()
    if existing is not None:
        existing.level = safe_level
        existing.bridge_tech = bridge_tech.strip()[:80]
        existing.daily_goal_xp = safe_goal
        existing.updated_at = now()
        db.commit()
        db.refresh(existing)
        return existing

    profile = CodeProfile(
        user_id=user_id,
        tech_id=canonical_id,
        tech_label=canonical_label,
        editor_lang=editor_lang,
        bridge_tech=bridge_tech.strip()[:80],
        level=safe_level,
        daily_goal_xp=safe_goal,
        gamification_json={},
    )
    db.add(profile)
    db.commit()
    db.refresh(profile)
    return profile


def award_xp(profile: CodeProfile, delta: int) -> None:
    if delta <= 0:
        return
    today = datetime.now(timezone.utc).date()
    today_iso = today.isoformat()
    yesterday_iso = (today - timedelta(days=1)).isoformat()

    if profile.last_active_on != today_iso:
        profile.xp_today = 0
        if profile.last_active_on == yesterday_iso:
            profile.streak_days += 1
        else:
            profile.streak_days = 1
        profile.last_active_on = today_iso

    profile.xp_total += delta
    profile.xp_today += delta
    profile.updated_at = now()


# --------------------------------------------------------- flashcards SM-2


def enqueue_cards(
    db: Session,
    profile: CodeProfile,
    items: list[dict[str, Any]],
    *,
    exercise_id: str | None = None,
    theme_label: str = "",
) -> int:
    created = 0
    for item in items:
        front = str(item.get("front") or "").strip()
        back = str(item.get("back") or "").strip()
        if not front or not back:
            continue
        norm = normalize_concept(front)
        exists = db.execute(
            select(CodeCard.id).where(CodeCard.profile_id == profile.id, CodeCard.concept_norm == norm)
        ).scalar_one_or_none()
        if exists is not None:
            continue
        db.add(
            CodeCard(
                user_id=profile.user_id,
                profile_id=profile.id,
                exercise_id=exercise_id,
                front=front[:500],
                concept_norm=norm,
                back=back[:1500],
                code_snippet=str(item.get("code_snippet") or "").strip()[:1500],
                theme_label=theme_label[:160],
            )
        )
        created += 1
    if created:
        db.commit()
    return created


def due_cards(db: Session, user_id: str, profile_id: str, *, limit: int = 20) -> list[CodeCard]:
    ts = now()
    return list(
        db.execute(
            select(CodeCard)
            .where(
                CodeCard.user_id == user_id,
                CodeCard.profile_id == profile_id,
                CodeCard.next_review_at <= ts,
            )
            .order_by(CodeCard.next_review_at.asc())
            .limit(max(1, min(50, limit)))
        ).scalars()
    )


def review_card(db: Session, card: CodeCard, quality: int) -> CodeCard:
    apply_sm2(card, quality)
    db.commit()
    db.refresh(card)
    return card


# --------------------------------------------------------- sérialisation


def serialize_profile(db: Session, profile: CodeProfile) -> dict[str, Any]:
    ts = now()
    due_count = (
        db.execute(
            select(func.count(CodeCard.id)).where(
                CodeCard.user_id == profile.user_id,
                CodeCard.profile_id == profile.id,
                CodeCard.next_review_at <= ts,
            )
        ).scalar_one()
        or 0
    )
    total_cards = (
        db.execute(
            select(func.count(CodeCard.id)).where(
                CodeCard.user_id == profile.user_id,
                CodeCard.profile_id == profile.id,
            )
        ).scalar_one()
        or 0
    )
    passed_exercises = (
        db.execute(
            select(func.count(CodeExercise.id)).where(
                CodeExercise.user_id == profile.user_id,
                CodeExercise.profile_id == profile.id,
                CodeExercise.status == "passed",
            )
        ).scalar_one()
        or 0
    )
    total_exercises = (
        db.execute(
            select(func.count(CodeExercise.id)).where(
                CodeExercise.user_id == profile.user_id,
                CodeExercise.profile_id == profile.id,
            )
        ).scalar_one()
        or 0
    )
    today_iso = datetime.now(timezone.utc).date().isoformat()
    xp_today = profile.xp_today if profile.last_active_on == today_iso else 0
    return {
        "id": profile.id,
        "tech_id": profile.tech_id,
        "tech_label": profile.tech_label,
        "editor_lang": profile.editor_lang,
        "bridge_tech": profile.bridge_tech,
        "level": profile.level,
        "daily_goal_xp": profile.daily_goal_xp,
        "xp_total": profile.xp_total,
        "xp_today": xp_today,
        "streak_days": profile.streak_days,
        "due_cards_count": int(due_count),
        "total_cards_count": int(total_cards),
        "passed_exercises_count": int(passed_exercises),
        "total_exercises_count": int(total_exercises),
        "created_at": profile.created_at.isoformat() if profile.created_at else None,
        "updated_at": profile.updated_at.isoformat() if profile.updated_at else None,
    }


def serialize_submission(sub: CodeSubmission) -> dict[str, Any]:
    return {
        "id": sub.id,
        "exercise_id": sub.exercise_id,
        "code": sub.code,
        "verdict": sub.verdict,
        "score_pct": sub.score_pct,
        "review": sub.review_json or {},
        "created_at": sub.created_at.isoformat() if sub.created_at else None,
    }


def serialize_exercise(ex: CodeExercise, *, latest_submission: CodeSubmission | None = None) -> dict[str, Any]:
    return {
        "id": ex.id,
        "profile_id": ex.profile_id,
        "kind": ex.kind,
        "theme_label": ex.theme_label,
        "level": ex.level,
        "title": ex.title,
        "prompt_md": ex.prompt_md,
        "starter_code": ex.starter_code,
        "draft_code": ex.draft_code if ex.draft_code else ex.starter_code,
        "solution_code": ex.solution_code,
        "hints": list(ex.hints_json or []),
        "tests": list(ex.tests_json or []),
        "key_concepts": list(ex.concepts_json or []),
        "coach_messages": list(ex.coach_messages_json or []),
        "status": ex.status,
        "best_score_pct": ex.best_score_pct,
        "attempts_count": ex.attempts_count,
        "latest_submission": serialize_submission(latest_submission) if latest_submission else None,
        "created_at": ex.created_at.isoformat() if ex.created_at else None,
        "updated_at": ex.updated_at.isoformat() if ex.updated_at else None,
    }


def serialize_card(card: CodeCard) -> dict[str, Any]:
    return {
        "id": card.id,
        "profile_id": card.profile_id,
        "exercise_id": card.exercise_id,
        "front": card.front,
        "back": card.back,
        "code_snippet": card.code_snippet,
        "theme_label": card.theme_label,
        "ease_factor": card.ease_factor,
        "interval_days": card.interval_days,
        "repetitions": card.repetitions,
        "next_review_at": card.next_review_at.isoformat() if card.next_review_at else None,
        "last_reviewed_at": card.last_reviewed_at.isoformat() if card.last_reviewed_at else None,
    }


def serialize_lesson(lesson: CodeLesson) -> dict[str, Any]:
    return {
        "id": lesson.id,
        "profile_id": lesson.profile_id,
        "kind": lesson.kind,
        "theme_label": lesson.theme_label,
        "level": lesson.level,
        "title": lesson.title,
        "content": lesson.content_json or {},
        "created_at": lesson.created_at.isoformat() if lesson.created_at else None,
    }
