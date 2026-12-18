"""Persistance du Studio Langues : profils, leçons, cartes SM-2, XP/série (ADR-0014).

Chaque fonction reçoit un `user_id` explicite et filtre dessus : aucune lecture inter-utilisateurs possible.
"""

from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .language_catalog import get_language, resolve_variant
from .language_content import normalize_term
from .language_gamification import (
    apply_streak_with_freeze,
    ensure_gamification_state,
    record_activity,
    serialize_gamification,
)
from .language_models import LanguageCard, LanguageConversation, LanguageLesson, LanguageProfile
from .srs import apply_sm2

MAX_XP_PER_EVENT = 100


def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.isoformat()


def today_iso(now: datetime | None = None) -> str:
    return (now or datetime.now(timezone.utc)).date().isoformat()


# ---------------------------------------------------------------- profils


def get_owned_profile(db: Session, user_id: str, profile_id: str) -> LanguageProfile | None:
    return db.scalar(
        select(LanguageProfile).where(LanguageProfile.id == profile_id, LanguageProfile.user_id == user_id)
    )


def upsert_profile(
    db: Session,
    user_id: str,
    *,
    language: str,
    variant: str | None,
    level: str,
    daily_goal_xp: int | None = None,
) -> LanguageProfile:
    lang = get_language(language)
    if lang is None:
        raise ValueError("Langue non prise en charge.")
    resolved = resolve_variant(lang, variant)
    profile = db.scalar(
        select(LanguageProfile).where(LanguageProfile.user_id == user_id, LanguageProfile.language == lang.code)
    )
    if profile is None:
        profile = LanguageProfile(
            user_id=user_id,
            language=lang.code,
            variant=resolved.id,
            level=level,
            daily_goal_xp=max(10, min(200, int(daily_goal_xp))) if daily_goal_xp is not None else 30,
            gamification_json={},
        )
        db.add(profile)
    else:
        profile.variant = resolved.id
        profile.level = level
        if daily_goal_xp is not None:
            profile.daily_goal_xp = max(10, min(200, int(daily_goal_xp)))
    db.flush()
    return profile


def _rollover_day(profile: LanguageProfile, today: str, *, now: datetime | None = None) -> None:
    """Remet `xp_today` à zéro au changement de jour et applique le gel de série éventuel."""
    if profile.last_active_on == today:
        return
    profile.xp_today = 0
    state = ensure_gamification_state(profile.gamification_json, daily_goal_xp=profile.daily_goal_xp, now=now)
    new_streak, _used_freeze = apply_streak_with_freeze(
        last_active_on=profile.last_active_on,
        streak_days=profile.streak_days,
        state=state,
        today=today,
    )
    profile.streak_days = new_streak
    profile.gamification_json = dict(state)


def award_xp(profile: LanguageProfile, amount: int, *, now: datetime | None = None) -> dict[str, Any]:
    """Ajoute de l'XP (borné) et met à jour la série quotidienne ; renvoie l'état de progression."""
    today = today_iso(now)
    _rollover_day(profile, today, now=now)
    gained = max(0, min(MAX_XP_PER_EVENT, int(amount)))
    if gained and profile.last_active_on != today:
        profile.streak_days += 1
        profile.last_active_on = today
    profile.xp_total += gained
    profile.xp_today += gained
    return {"gained": gained, "xp_total": profile.xp_total, "xp_today": profile.xp_today, "streak_days": profile.streak_days}


def record_profile_activity(
    db: Session,
    profile: LanguageProfile,
    *,
    event: str,
    score_pct: int = 0,
    lesson_kind: str = "",
    now: datetime | None = None,
) -> dict[str, Any]:
    """Met à jour les quêtes quotidiennes, badges et recharge de cœur dans `gamification_json`."""
    total_cards = db.scalar(
        select(func.count(LanguageCard.id)).where(
            LanguageCard.profile_id == profile.id, LanguageCard.user_id == profile.user_id
        )
    ) or 0
    state = ensure_gamification_state(profile.gamification_json, daily_goal_xp=profile.daily_goal_xp, now=now)
    updated = record_activity(
        state,
        xp_today=profile.xp_today,
        xp_total=profile.xp_total,
        streak_days=profile.streak_days,
        cards_total=int(total_cards),
        event=event,
        score_pct=score_pct,
        lesson_kind=lesson_kind,
    )
    profile.gamification_json = dict(updated)
    return updated


def serialize_profile(db: Session, profile: LanguageProfile, *, now: datetime | None = None) -> dict[str, Any]:
    ts = now or datetime.now(timezone.utc)
    today = today_iso(ts)
    streak = profile.streak_days
    xp_today = profile.xp_today if profile.last_active_on == today else 0
    if profile.last_active_on and profile.last_active_on != today:
        try:
            gap = (date.fromisoformat(today) - date.fromisoformat(profile.last_active_on)).days
            if gap > 2 or (gap == 2 and int((profile.gamification_json or {}).get("streak_freezes", 0)) <= 0):
                streak = 0
        except ValueError:
            streak = 0
    due = db.scalar(
        select(func.count(LanguageCard.id)).where(
            LanguageCard.profile_id == profile.id,
            LanguageCard.user_id == profile.user_id,
            LanguageCard.next_review_at <= ts,
        )
    ) or 0
    total_cards = db.scalar(
        select(func.count(LanguageCard.id)).where(LanguageCard.profile_id == profile.id, LanguageCard.user_id == profile.user_id)
    ) or 0
    mastered = db.scalar(
        select(func.count(LanguageCard.id)).where(
            LanguageCard.profile_id == profile.id,
            LanguageCard.user_id == profile.user_id,
            LanguageCard.interval_days >= 21,
        )
    ) or 0
    return {
        "id": profile.id,
        "language": profile.language,
        "variant": profile.variant,
        "level": profile.level,
        "daily_goal_xp": profile.daily_goal_xp,
        "xp_total": profile.xp_total,
        "xp_today": xp_today,
        "streak_days": streak,
        "last_active_on": profile.last_active_on,
        "cards_due": int(due),
        "cards_total": int(total_cards),
        "cards_mastered": int(mastered),
        "gamification": serialize_gamification(
            profile.gamification_json, xp_total=profile.xp_total, daily_goal_xp=profile.daily_goal_xp, now=ts
        ),
        "created_at": _iso(profile.created_at),
    }


# ----------------------------------------------------------------- leçons


def serialize_lesson(lesson: LanguageLesson, *, with_content: bool = True) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": lesson.id,
        "profile_id": lesson.profile_id,
        "kind": lesson.kind,
        "theme_id": lesson.theme_id,
        "theme_label": lesson.theme_label,
        "level": lesson.level,
        "title": lesson.title,
        "best_score_pct": lesson.best_score_pct,
        "word_count": len((lesson.content_json or {}).get("words") or []),
        "created_at": _iso(lesson.created_at),
    }
    if with_content:
        data["content"] = lesson.content_json or {}
    return data


def get_owned_lesson(db: Session, user_id: str, lesson_id: str) -> LanguageLesson | None:
    return db.scalar(select(LanguageLesson).where(LanguageLesson.id == lesson_id, LanguageLesson.user_id == user_id))


# ----------------------------------------------------------------- cartes


def enqueue_cards(
    db: Session,
    profile: LanguageProfile,
    words: list[dict[str, str]],
    *,
    lesson_id: str | None = None,
    theme_id: str = "",
    source_kind: str = "lesson",
) -> int:
    """Ajoute les mots comme cartes SM-2 (dédupliquées par `term_norm` dans le profil) ; renvoie le nombre créé."""
    existing = set(
        db.scalars(
            select(LanguageCard.term_norm).where(
                LanguageCard.profile_id == profile.id, LanguageCard.user_id == profile.user_id
            )
        )
    )
    created = 0
    for word in words:
        term = (word.get("term") or "").strip()
        translation = (word.get("translation") or "").strip()
        norm = normalize_term(term)
        if not term or not translation or not norm or norm in existing:
            continue
        existing.add(norm)
        db.add(
            LanguageCard(
                user_id=profile.user_id,
                profile_id=profile.id,
                lesson_id=lesson_id,
                term=term[:500],
                term_norm=norm,
                translation=translation[:500],
                transliteration=(word.get("transliteration") or "")[:500],
                example=(word.get("example") or "")[:600],
                example_translation=(word.get("example_translation") or "")[:600],
                emoji=(word.get("emoji") or "")[:16],
                theme_id=theme_id[:40],
                source_kind=source_kind[:30],
            )
        )
        created += 1
    db.flush()
    return created


def due_cards(db: Session, profile: LanguageProfile, *, limit: int = 20, now: datetime | None = None) -> list[LanguageCard]:
    ts = now or datetime.now(timezone.utc)
    return list(
        db.scalars(
            select(LanguageCard)
            .where(
                LanguageCard.profile_id == profile.id,
                LanguageCard.user_id == profile.user_id,
                LanguageCard.next_review_at <= ts,
            )
            .order_by(LanguageCard.next_review_at)
            .limit(max(1, min(100, limit)))
        )
    )


def get_owned_card(db: Session, user_id: str, card_id: str) -> LanguageCard | None:
    return db.scalar(select(LanguageCard).where(LanguageCard.id == card_id, LanguageCard.user_id == user_id))


def review_card(card: LanguageCard, quality: int, *, now: datetime | None = None) -> LanguageCard:
    return apply_sm2(card, quality, now)


def serialize_card(card: LanguageCard) -> dict[str, Any]:
    return {
        "id": card.id,
        "term": card.term,
        "translation": card.translation,
        "transliteration": card.transliteration,
        "example": card.example,
        "example_translation": card.example_translation,
        "emoji": card.emoji,
        "theme_id": card.theme_id,
        "source_kind": card.source_kind,
        "interval_days": card.interval_days,
        "repetitions": card.repetitions,
        "next_review_at": _iso(card.next_review_at),
    }


# ---------------------------------------------------------- conversations


def get_owned_conversation(db: Session, user_id: str, conversation_id: str) -> LanguageConversation | None:
    return db.scalar(
        select(LanguageConversation).where(
            LanguageConversation.id == conversation_id, LanguageConversation.user_id == user_id
        )
    )


def serialize_conversation(conv: LanguageConversation, *, with_messages: bool = True) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": conv.id,
        "profile_id": conv.profile_id,
        "scenario_id": conv.scenario_id,
        "title": conv.title,
        "level": conv.level,
        "voice": conv.voice,
        "status": conv.status,
        "objectives": conv.objectives_json or [],
        "report": conv.report_json,
        "turns": sum(1 for m in (conv.messages_json or []) if m.get("role") == "user"),
        "created_at": _iso(conv.created_at),
    }
    if with_messages:
        data["messages"] = conv.messages_json or []
    return data


__all__ = [
    "award_xp",
    "due_cards",
    "enqueue_cards",
    "get_owned_card",
    "get_owned_conversation",
    "get_owned_lesson",
    "get_owned_profile",
    "record_profile_activity",
    "review_card",
    "serialize_card",
    "serialize_conversation",
    "serialize_lesson",
    "serialize_profile",
    "today_iso",
    "upsert_profile",
]
