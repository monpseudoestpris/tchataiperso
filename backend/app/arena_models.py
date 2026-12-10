"""Modèles SQLAlchemy du Studio « Arène de Réflexion » (migration `0044_add_reasoning_arena`).

Module *Sprout* séparé de `models.py` (> 800 lignes) ; partage le même `Base`.
Toutes les tables portent `user_id` et toute requête doit filtrer strictement dessus.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .models import Base, now, uid


class ArenaPanel(Base):
    """Configuration de panel de modèles de réflexion sauvegardée par l'utilisateur."""

    __tablename__ = "arena_panels"
    __table_args__ = (Index("ix_arena_panels_user_updated", "user_id", "updated_at"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str] = mapped_column(String(300), default="")
    preset_kind: Mapped[str] = mapped_column(String(32), default="custom")
    seats_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    judge_model: Mapped[str] = mapped_column(String(160), default="")
    default_rounds: Mapped[int] = mapped_column(Integer, default=2)
    default_reasoning_effort: Mapped[str] = mapped_column(String(20), default="medium")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class ArenaDebate(Base):
    """Session de confrontation entre 2 à 6 modèles de réflexion (réouvrable & prolongeable)."""

    __tablename__ = "arena_debates"
    __table_args__ = (Index("ix_arena_debates_user_updated", "user_id", "updated_at"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200), default="")
    topic: Mapped[str] = mapped_column(Text, default="")
    context_code: Mapped[str] = mapped_column(Text, default="")
    attachments_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    preset_kind: Mapped[str] = mapped_column(String(32), default="algorithm")
    seats_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    judge_model: Mapped[str] = mapped_column(String(160), default="")
    default_reasoning_effort: Mapped[str] = mapped_column(String(20), default="medium")
    target_rounds: Mapped[int] = mapped_column(Integer, default=2)
    step_by_step: Mapped[bool] = mapped_column(Boolean, default=False)
    web_search_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    web_sources_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    current_round: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(24), default="draft")  # draft | running | paused | completed
    verdict_content: Mapped[str] = mapped_column(Text, default="")
    verdict_thinking: Mapped[str] = mapped_column(Text, default="")
    verdict_model: Mapped[str] = mapped_column(String(160), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    turns: Mapped[list[ArenaTurn]] = relationship(
        back_populates="debate",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="ArenaTurn.round_number, ArenaTurn.seat_index, ArenaTurn.created_at",
    )
    verdicts: Mapped[list[ArenaVerdict]] = relationship(
        back_populates="debate",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="ArenaVerdict.verdict_index, ArenaVerdict.created_at",
    )


class ArenaVerdict(Base):
    """Verdict d'arbitrage rendu par un modèle Juge pour un débat (historique multi-verdicts)."""

    __tablename__ = "arena_verdicts"
    __table_args__ = (Index("ix_arena_verdicts_debate_index", "debate_id", "verdict_index"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    debate_id: Mapped[str] = mapped_column(ForeignKey("arena_debates.id", ondelete="CASCADE"), index=True)
    verdict_index: Mapped[int] = mapped_column(Integer, default=1)
    round_number: Mapped[int] = mapped_column(Integer, default=1)
    model: Mapped[str] = mapped_column(String(160), default="")
    reasoning_effort: Mapped[str] = mapped_column(String(20), default="high")
    thinking: Mapped[str] = mapped_column(Text, default="")
    content: Mapped[str] = mapped_column(Text, default="")
    duration_ms: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

    debate: Mapped[ArenaDebate] = relationship(back_populates="verdicts")


class ArenaTurn(Base):
    """Prise de parole d'un modèle sur un round donné (pensée privée + réponse publique)."""

    __tablename__ = "arena_turns"
    __table_args__ = (Index("ix_arena_turns_debate_round_seat", "debate_id", "round_number", "seat_index"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    debate_id: Mapped[str] = mapped_column(ForeignKey("arena_debates.id", ondelete="CASCADE"), index=True)
    round_number: Mapped[int] = mapped_column(Integer, default=1)
    seat_id: Mapped[str] = mapped_column(String(64), default="")
    seat_index: Mapped[int] = mapped_column(Integer, default=0)
    seat_label: Mapped[str] = mapped_column(String(120), default="")
    model: Mapped[str] = mapped_column(String(160), default="")
    posture: Mapped[str] = mapped_column(String(40), default="neutral")
    reasoning_effort: Mapped[str] = mapped_column(String(20), default="medium")
    user_directive: Mapped[str] = mapped_column(Text, default="")
    thinking: Mapped[str] = mapped_column(Text, default="")
    content: Mapped[str] = mapped_column(Text, default="")
    stance_badge: Mapped[str] = mapped_column(String(24), default="initial")  # initial | maintains | adjusts | concedes
    duration_ms: Mapped[int] = mapped_column(Integer, default=0)
    error_message: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

    debate: Mapped[ArenaDebate] = relationship(back_populates="turns")
