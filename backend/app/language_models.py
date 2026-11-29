"""Modèles SQLAlchemy du Studio Langues (ADR-0014, migration `0041_add_language_studio`).

Module *Sprout* séparé de `models.py` (> 800 lignes) ; partage le même `Base`.
Toutes les tables portent `user_id` et toute requête doit filtrer dessus.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .models import Base, now, uid


class LanguageProfile(Base):
    """Une langue apprise par un utilisateur (variante régionale + niveau CECRL + progression)."""

    __tablename__ = "language_profiles"
    __table_args__ = (UniqueConstraint("user_id", "language", name="uq_language_profiles_user_language"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    language: Mapped[str] = mapped_column(String(8))
    variant: Mapped[str] = mapped_column(String(16))
    level: Mapped[str] = mapped_column(String(4), default="A1")
    daily_goal_xp: Mapped[int] = mapped_column(Integer, default=30)
    xp_total: Mapped[int] = mapped_column(Integer, default=0)
    xp_today: Mapped[int] = mapped_column(Integer, default=0)
    streak_days: Mapped[int] = mapped_column(Integer, default=0)
    last_active_on: Mapped[str] = mapped_column(String(10), default="")  # date locale ISO AAAA-MM-JJ
    gamification_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    lessons: Mapped[list[LanguageLesson]] = relationship(back_populates="profile", cascade="all, delete-orphan", passive_deletes=True)
    cards: Mapped[list[LanguageCard]] = relationship(back_populates="profile", cascade="all, delete-orphan", passive_deletes=True)
    conversations: Mapped[list[LanguageConversation]] = relationship(back_populates="profile", cascade="all, delete-orphan", passive_deletes=True)


class LanguageLesson(Base):
    """Contenu pédagogique généré puis persisté (leçon de vocabulaire, quiz, cours, histoire)."""

    __tablename__ = "language_lessons"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    profile_id: Mapped[str] = mapped_column(ForeignKey("language_profiles.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(20), default="vocab")
    theme_id: Mapped[str] = mapped_column(String(40), default="")
    theme_label: Mapped[str] = mapped_column(String(160), default="")
    level: Mapped[str] = mapped_column(String(4), default="A1")
    title: Mapped[str] = mapped_column(String(255), default="")
    content_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    best_score_pct: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)

    profile: Mapped[LanguageProfile] = relationship(back_populates="lessons")


class LanguageCard(Base):
    """Carte de vocabulaire en répétition espacée SM-2 (`srs.apply_sm2`)."""

    __tablename__ = "language_cards"
    __table_args__ = (UniqueConstraint("profile_id", "term_norm", name="uq_language_cards_profile_term"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    profile_id: Mapped[str] = mapped_column(ForeignKey("language_profiles.id", ondelete="CASCADE"), index=True)
    lesson_id: Mapped[str | None] = mapped_column(ForeignKey("language_lessons.id", ondelete="SET NULL"), nullable=True)
    term: Mapped[str] = mapped_column(Text)
    term_norm: Mapped[str] = mapped_column(String(255))
    translation: Mapped[str] = mapped_column(Text)
    transliteration: Mapped[str] = mapped_column(Text, default="")
    example: Mapped[str] = mapped_column(Text, default="")
    example_translation: Mapped[str] = mapped_column(Text, default="")
    emoji: Mapped[str] = mapped_column(String(16), default="")
    theme_id: Mapped[str] = mapped_column(String(40), default="")
    source_kind: Mapped[str] = mapped_column(String(30), default="lesson")
    ease_factor: Mapped[float] = mapped_column(Float, default=2.5)
    interval_days: Mapped[int] = mapped_column(Integer, default=0)
    repetitions: Mapped[int] = mapped_column(Integer, default=0)
    next_review_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    last_reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

    profile: Mapped[LanguageProfile] = relationship(back_populates="cards")


class LanguageConversation(Base):
    """Conversation vocale simulée (jeu de rôle) avec corrections et bilan final."""

    __tablename__ = "language_conversations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    profile_id: Mapped[str] = mapped_column(ForeignKey("language_profiles.id", ondelete="CASCADE"), index=True)
    scenario_id: Mapped[str] = mapped_column(String(40), default="custom")
    title: Mapped[str] = mapped_column(String(255), default="")
    custom_brief: Mapped[str] = mapped_column(Text, default="")
    level: Mapped[str] = mapped_column(String(4), default="A1")
    voice: Mapped[str] = mapped_column(String(40), default="Kore")
    status: Mapped[str] = mapped_column(String(20), default="active")
    messages_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    objectives_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    report_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    profile: Mapped[LanguageProfile] = relationship(back_populates="conversations")
