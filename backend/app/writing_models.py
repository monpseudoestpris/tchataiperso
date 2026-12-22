"""Modèles SQLAlchemy du Studio Création Littéraire (migration `0059_add_writing_studio`).

Module *Sprout* séparé de `models.py` (> 800 lignes) ; partage le même `Base`.
Toutes les tables portent `user_id` (`ON DELETE CASCADE`) et toute requête filtre dessus.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, JSON, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .models import Base, now, uid


class WritingProject(Base):
    """Ouvrage multi-chapitres (`book`) ou texte court (`short`), isolé par utilisateur."""

    __tablename__ = "writing_projects"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(16), default="book")  # book | short
    title: Mapped[str] = mapped_column(String(200))
    subtitle: Mapped[str] = mapped_column(String(240), default="")
    genre: Mapped[str] = mapped_column(String(120), default="")
    synopsis: Mapped[str] = mapped_column(Text, default="")
    target_word_count: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(24), default="drafting")  # planning | drafting | revising | finished
    settings_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now, index=True)

    chapters: Mapped[list[WritingChapter]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="WritingChapter.position",
    )
    notes: Mapped[list[WritingNote]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="WritingNote.created_at",
    )
    reviews: Mapped[list[WritingReview]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="WritingReview.created_at",
    )


class WritingChapter(Base):
    """Chapitre ordonné d'un ouvrage, portant le document TipTap/ProseMirror et ses rendus."""

    __tablename__ = "writing_chapters"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    project_id: Mapped[str] = mapped_column(ForeignKey("writing_projects.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=0, index=True)
    title: Mapped[str] = mapped_column(String(200), default="Chapitre 1")
    summary: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(24), default="drafting")  # planned | drafting | revising | done
    target_word_count: Mapped[int] = mapped_column(Integer, default=0)
    content_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    content_html: Mapped[str] = mapped_column(Text, default="")
    content_text: Mapped[str] = mapped_column(Text, default="")
    word_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now, index=True)

    project: Mapped[WritingProject] = relationship(back_populates="chapters")


class WritingNote(Base):
    """Fiche Univers attachée à un ouvrage (personnage, lieu, intrigue, recherche, lexique)."""

    __tablename__ = "writing_notes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    project_id: Mapped[str] = mapped_column(ForeignKey("writing_projects.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    category: Mapped[str] = mapped_column(String(24), default="character")  # character | place | plot | research | lexicon | other
    title: Mapped[str] = mapped_column(String(200))
    content_md: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    project: Mapped[WritingProject] = relationship(back_populates="notes")


class WritingReview(Base):
    """Relecture IA (éditeur ou écrivain célèbre), annotations ancrées et fil de discussion."""

    __tablename__ = "writing_reviews"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    project_id: Mapped[str] = mapped_column(ForeignKey("writing_projects.id", ondelete="CASCADE"), index=True)
    chapter_id: Mapped[str | None] = mapped_column(
        ForeignKey("writing_chapters.id", ondelete="SET NULL"), nullable=True, default=None, index=True
    )
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    reviewer_kind: Mapped[str] = mapped_column(String(16), default="editor")  # editor | writer
    reviewer_id: Mapped[str] = mapped_column(String(64), default="editor")
    reviewer_name: Mapped[str] = mapped_column(String(160), default="Relecteur IA")
    focus: Mapped[str] = mapped_column(String(32), default="global")
    selected_excerpt: Mapped[str] = mapped_column(Text, default="")
    summary_md: Mapped[str] = mapped_column(Text, default="")
    annotations_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    messages_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    model_used: Mapped[str] = mapped_column(String(120), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    project: Mapped[WritingProject] = relationship(back_populates="reviews")


class WritingWorkshop(Base):
    """Séance d'atelier d'écriture (Mode 2) : consigne, classe d'élèves, V1/V2, prof et débat."""

    __tablename__ = "writing_workshops"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    category: Mapped[str] = mapped_column(String(48), default="general")
    technique: Mapped[str] = mapped_column(String(120), default="")
    professor_tone: Mapped[str] = mapped_column(String(24), default="benevolent")  # benevolent | strict | creative
    prompt_md: Mapped[str] = mapped_column(Text, default="")
    target_words: Mapped[int] = mapped_column(Integer, default=350)
    status: Mapped[str] = mapped_column(String(24), default="drafting")  # drafting | v1_reviewed | v2_reviewed | completed

    students_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    v1_html: Mapped[str] = mapped_column(Text, default="")
    v1_text: Mapped[str] = mapped_column(Text, default="")
    v2_html: Mapped[str] = mapped_column(Text, default="")
    v2_text: Mapped[str] = mapped_column(Text, default="")

    student_comments_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    student_drafts_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    professor_v1_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    professor_v2_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    writer_guest_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    discussion_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now, index=True)


class WritingProgress(Base):
    """Profil auteur (niveau débutant -> confirmé) et Carnet de progression du Professeur."""

    __tablename__ = "writing_progress"
    __table_args__ = (UniqueConstraint("user_id", name="uq_writing_progress_user"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    author_level: Mapped[str] = mapped_column(String(24), default="intermediate")
    preferred_genres_json: Mapped[list[str]] = mapped_column(JSON, default=list)
    writing_goals: Mapped[str] = mapped_column(Text, default="")
    strengths_json: Mapped[list[str]] = mapped_column(JSON, default=list)
    recurring_tics_json: Mapped[list[str]] = mapped_column(JSON, default=list)
    completed_count: Mapped[int] = mapped_column(Integer, default=0)
    history_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class WritingCustomWriter(Base):
    """Écrivain célèbre personnalisé créé par l'utilisateur pour le salon littéraire."""

    __tablename__ = "writing_custom_writers"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(160))
    tagline: Mapped[str] = mapped_column(String(240), default="")
    style_focus: Mapped[str] = mapped_column(String(200), default="")
    voice_instructions: Mapped[str] = mapped_column(Text, default="")
    priorities_json: Mapped[list[str]] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class WritingAutoStory(Base):
    """Dossier d'Écriture Automatique (Mode 3) : JDR, enquête ou nouvelle en 4 étapes + Nano Banana 3."""

    __tablename__ = "writing_auto_stories"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    story_type: Mapped[str] = mapped_column(String(24), default="rpg_scenario")  # rpg_scenario | investigation | short_story | tale | custom
    title: Mapped[str] = mapped_column(String(200))
    brief_md: Mapped[str] = mapped_column(Text, default="")
    universe_md: Mapped[str] = mapped_column(Text, default="")
    tone: Mapped[str] = mapped_column(String(120), default="")
    art_style: Mapped[str] = mapped_column(String(120), default="illustration cinématographique")
    style_author: Mapped[str] = mapped_column(String(160), default="")
    outline_md: Mapped[str] = mapped_column(Text, default="")
    outline_validated: Mapped[bool] = mapped_column(Boolean, default=False)
    pitch_md: Mapped[str] = mapped_column(Text, default="")

    characters_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    npcs_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    locations_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    items_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    events_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    scenario_sections_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    images_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    revisions_history_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)

    linked_project_id: Mapped[str | None] = mapped_column(
        ForeignKey("writing_projects.id", ondelete="SET NULL"), nullable=True, default=None
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now, index=True)
