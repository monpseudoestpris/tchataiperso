"""Modèles SQLAlchemy du Studio Code (ADR-0015, migration `0042_add_code_studio`).

Module *Sprout* séparé de `models.py` (> 800 lignes) ; partage le même `Base`.
Toutes les tables portent `user_id` et toute requête doit filtrer dessus.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .models import Base, now, uid


class CodeProfile(Base):
    """Un langage ou une technologie apprise par un utilisateur (niveau L1..L5 + progression)."""

    __tablename__ = "code_profiles"
    __table_args__ = (UniqueConstraint("user_id", "tech_id", name="uq_code_profiles_user_tech"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    tech_id: Mapped[str] = mapped_column(String(48))
    tech_label: Mapped[str] = mapped_column(String(120))
    editor_lang: Mapped[str] = mapped_column(String(32), default="python")
    bridge_tech: Mapped[str] = mapped_column(String(80), default="")
    level: Mapped[str] = mapped_column(String(4), default="L1")
    daily_goal_xp: Mapped[int] = mapped_column(Integer, default=40)
    xp_total: Mapped[int] = mapped_column(Integer, default=0)
    xp_today: Mapped[int] = mapped_column(Integer, default=0)
    streak_days: Mapped[int] = mapped_column(Integer, default=0)
    last_active_on: Mapped[str] = mapped_column(String(10), default="")
    gamification_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    exercises: Mapped[list[CodeExercise]] = relationship(
        back_populates="profile", cascade="all, delete-orphan", passive_deletes=True
    )
    cards: Mapped[list[CodeCard]] = relationship(
        back_populates="profile", cascade="all, delete-orphan", passive_deletes=True
    )
    lessons: Mapped[list[CodeLesson]] = relationship(
        back_populates="profile", cascade="all, delete-orphan", passive_deletes=True
    )


class CodeExercise(Base):
    """Exercice de code généré et persisté (énoncé, squelette, tests, indices, solution, brouillon)."""

    __tablename__ = "code_exercises"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    profile_id: Mapped[str] = mapped_column(ForeignKey("code_profiles.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(20), default="write")
    theme_label: Mapped[str] = mapped_column(String(160), default="")
    level: Mapped[str] = mapped_column(String(4), default="L1")
    title: Mapped[str] = mapped_column(String(255), default="")
    prompt_md: Mapped[str] = mapped_column(Text, default="")
    starter_code: Mapped[str] = mapped_column(Text, default="")
    draft_code: Mapped[str] = mapped_column(Text, default="")
    solution_code: Mapped[str] = mapped_column(Text, default="")
    hints_json: Mapped[list[str]] = mapped_column(JSON, default=list)
    tests_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    concepts_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    coach_messages_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(20), default="todo")  # todo | in_progress | passed
    best_score_pct: Mapped[int] = mapped_column(Integer, default=0)
    attempts_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    profile: Mapped[CodeProfile] = relationship(back_populates="exercises")
    submissions: Mapped[list[CodeSubmission]] = relationship(
        back_populates="exercise", cascade="all, delete-orphan", passive_deletes=True
    )


class CodeSubmission(Base):
    """Soumission de code évaluée par l'agent (verdict, score, revue structurée)."""

    __tablename__ = "code_submissions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    exercise_id: Mapped[str] = mapped_column(ForeignKey("code_exercises.id", ondelete="CASCADE"), index=True)
    code: Mapped[str] = mapped_column(Text, default="")
    verdict: Mapped[str] = mapped_column(String(24), default="needs_work")  # passed | partial | needs_work
    score_pct: Mapped[int] = mapped_column(Integer, default=0)
    review_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)

    exercise: Mapped[CodeExercise] = relationship(back_populates="submissions")


class CodeCard(Base):
    """Flashcard technique en répétition espacée SM-2 (`srs.apply_sm2`)."""

    __tablename__ = "code_cards"
    __table_args__ = (UniqueConstraint("profile_id", "concept_norm", name="uq_code_cards_profile_concept"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    profile_id: Mapped[str] = mapped_column(ForeignKey("code_profiles.id", ondelete="CASCADE"), index=True)
    exercise_id: Mapped[str | None] = mapped_column(
        ForeignKey("code_exercises.id", ondelete="SET NULL"), nullable=True
    )
    front: Mapped[str] = mapped_column(Text)
    concept_norm: Mapped[str] = mapped_column(String(255))
    back: Mapped[str] = mapped_column(Text)
    code_snippet: Mapped[str] = mapped_column(Text, default="")
    theme_label: Mapped[str] = mapped_column(String(160), default="")
    ease_factor: Mapped[float] = mapped_column(Float, default=2.5)
    interval_days: Mapped[int] = mapped_column(Integer, default=0)
    repetitions: Mapped[int] = mapped_column(Integer, default=0)
    next_review_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    last_reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

    profile: Mapped[CodeProfile] = relationship(back_populates="cards")


class CodeLesson(Base):
    """Mini-cours ou fiche mémo technique généré puis persisté."""

    __tablename__ = "code_lessons"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    profile_id: Mapped[str] = mapped_column(ForeignKey("code_profiles.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(20), default="lesson")  # lesson | cheatsheet
    theme_label: Mapped[str] = mapped_column(String(160), default="")
    level: Mapped[str] = mapped_column(String(4), default="L1")
    title: Mapped[str] = mapped_column(String(255), default="")
    content_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)

    profile: Mapped[CodeProfile] = relationship(back_populates="lessons")
