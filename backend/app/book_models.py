"""Modèles SQLAlchemy du Studio Fiches de Lecture & Découverte (migration `0058_add_book_sheets`).

Module *Sprout* séparé de `models.py` (> 800 lignes) ; partage le même `Base`.
Toutes les tables portent `user_id` (`ON DELETE CASCADE`) et toute requête filtre dessus.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .models import Base, now, uid


class BookSheet(Base):
    """Fiche de lecture complète générée via SearXNG + IA, persistée par utilisateur."""

    __tablename__ = "book_sheets"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    author: Mapped[str] = mapped_column(String(160), default="")
    publication_year: Mapped[str] = mapped_column(String(32), default="")
    genre: Mapped[str] = mapped_column(String(120), default="")
    literary_movement: Mapped[str] = mapped_column(String(120), default="")
    study_level: Mapped[str] = mapped_column(String(24), default="lycee")
    summary_mode: Mapped[str] = mapped_column(String(16), default="pages")  # pages | chapters
    summary_pages: Mapped[int] = mapped_column(Integer, default=3)
    rating: Mapped[int | None] = mapped_column(Integer, nullable=True, default=None)

    summary_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    characters_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    places_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    plots_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    critiques_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    french_studies_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    quiz_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    sources_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)

    personal_notes: Mapped[str] = mapped_column(Text, default="")
    quiz_best_score_pct: Mapped[int] = mapped_column(Integer, default=0)
    quiz_attempts_count: Mapped[int] = mapped_column(Integer, default=0)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now, index=True)

    flashcards: Mapped[list[BookFlashcard]] = relationship(
        back_populates="book_sheet",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="BookFlashcard.created_at",
    )


class BookFlashcard(Base):
    """Carte mémoire autosuffisante liée à une fiche de lecture, révisée en SM-2 (`srs.apply_sm2`)."""

    __tablename__ = "book_flashcards"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    book_sheet_id: Mapped[str] = mapped_column(ForeignKey("book_sheets.id", ondelete="CASCADE"), index=True)
    category: Mapped[str] = mapped_column(String(48), default="general")
    front: Mapped[str] = mapped_column(Text)
    back: Mapped[str] = mapped_column(Text)
    hint: Mapped[str] = mapped_column(Text, default="")

    ease_factor: Mapped[float] = mapped_column(Float, default=2.5)
    interval_days: Mapped[int] = mapped_column(Integer, default=0)
    repetitions: Mapped[int] = mapped_column(Integer, default=0)
    last_reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None)
    next_review_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

    book_sheet: Mapped[BookSheet] = relationship(back_populates="flashcards")


class BookTasteProfile(Base):
    """Profil de goûts de lecture, liste « À lire » et cache des dernières recommandations par utilisateur."""

    __tablename__ = "book_taste_profiles"
    __table_args__ = (UniqueConstraint("user_id", name="uq_book_taste_profiles_user"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    genres_json: Mapped[list[str]] = mapped_column(JSON, default=list)
    moods_json: Mapped[list[str]] = mapped_column(JSON, default=list)
    favorite_books_json: Mapped[list[str]] = mapped_column(JSON, default=list)
    favorite_authors_json: Mapped[list[str]] = mapped_column(JSON, default=list)
    dislikes: Mapped[str] = mapped_column(Text, default="")
    preferred_length: Mapped[str] = mapped_column(String(24), default="any")  # short | medium | long | any
    wishlist_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    last_recommendations_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)
