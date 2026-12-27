"""Modèles SQLAlchemy des ateliers actifs (FSRS v5, Quiz, Commentaire, Récitation), tuteurs et restitution (`fb_*`)."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column

from ..models import Base
from .db_compat import JsonDocument
from .models import CourseMode, new_uuid_str, utc_now


class FbMemoSheet(Base):
    """Fiche Mémo haute densité (disciplinaire ou langue bilingue)."""

    __tablename__ = "fb_memo_sheets"
    __table_args__ = (Index("ix_fb_memo_sheets_user_theme", "user_id", "theme_id"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    theme_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_themes.id", ondelete="CASCADE"), nullable=False
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    course_mode: Mapped[str] = mapped_column(
        String(16), nullable=False, default=CourseMode.STANDARD.value
    )
    content_markdown: Mapped[str] = mapped_column(Text, nullable=False)
    highlights_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JsonDocument, nullable=False, default=list
    )
    bundle_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class FbThemeTransversalLink(Base):
    """Lien transversal inter-disciplines détecté par l'Agent Bibliothécaire."""

    __tablename__ = "fb_theme_links"
    __table_args__ = (Index("ix_fb_theme_links_user_source", "user_id", "source_theme_id"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    source_theme_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_themes.id", ondelete="CASCADE"), nullable=False
    )
    target_theme_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_themes.id", ondelete="CASCADE"), nullable=False
    )
    relation_summary: Mapped[str] = mapped_column(String(320), nullable=False)
    anchor_code: Mapped[str | None] = mapped_column(String(48), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )


class FbChatSession(Base):
    """Session de chat pédagogique ancrée sur un Thème avec l'un des 4 Personas."""

    __tablename__ = "fb_chat_sessions"
    __table_args__ = (
        CheckConstraint(
            "persona IN ('professor', 'socrates', 'feynman', 'coach')",
            name="ck_fb_chat_persona_valid",
        ),
        Index("ix_fb_chat_sessions_user_theme", "user_id", "theme_id", "deleted_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    theme_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_themes.id", ondelete="CASCADE"), nullable=False
    )
    persona: Mapped[str] = mapped_column(String(24), nullable=False, default="professor")
    title: Mapped[str] = mapped_column(String(200), nullable=False, default="Nouvelle discussion")
    allow_off_course: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class FbChatMessage(Base):
    """Message de chat avec citations vérifiées déterministiquement en Python."""

    __tablename__ = "fb_chat_messages"
    __table_args__ = (
        CheckConstraint("role IN ('user', 'assistant')", name="ck_fb_chat_msg_role_valid"),
        Index("ix_fb_chat_messages_session_created", "session_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    session_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_chat_sessions.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    content_markdown: Mapped[str] = mapped_column(Text, nullable=False)
    verified_anchors_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JsonDocument, nullable=False, default=list
    )
    quick_replies_json: Mapped[list[str] | None] = mapped_column(
        JsonDocument, nullable=True, default=None
    )
    is_absent_from_course: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    includes_off_course_supplement: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    model_id: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )


class FbFlashcardSet(Base):
    """Set nommé de flashcards issu d'une génération. La révision FSRS reste commune au thème."""

    __tablename__ = "fb_flashcard_sets"
    __table_args__ = (
        Index("ix_fb_flashcard_sets_user_theme", "user_id", "theme_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    theme_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_themes.id", ondelete="CASCADE"), nullable=False
    )
    label: Mapped[str] = mapped_column(String(160), nullable=False)
    focus_prompt: Mapped[str | None] = mapped_column(Text, nullable=True)
    difficulty_tier: Mapped[str | None] = mapped_column(String(16), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )


class FbFlashcard(Base):
    """Carte de révision FSRS v5 (classique, bilingue ou occlusion de schéma)."""

    __tablename__ = "fb_flashcards"
    __table_args__ = (
        CheckConstraint(
            "card_kind IN ('standard', 'bilingual', 'image_occlusion')",
            name="ck_fb_flashcard_kind_valid",
        ),
        CheckConstraint(
            "difficulty_tier IN ('easy', 'medium', 'hard')",
            name="ck_fb_flashcard_diff_tier_valid",
        ),
        CheckConstraint(
            "fsrs_state IN ('new', 'learning', 'review', 'relearning')",
            name="ck_fb_flashcard_fsrs_state_valid",
        ),
        Index("ix_fb_flashcards_user_due", "user_id", "theme_id", "due_at", "deleted_at"),
        Index("ix_fb_flashcards_user_set", "user_id", "set_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    theme_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_themes.id", ondelete="CASCADE"), nullable=False
    )
    set_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("fb_flashcard_sets.id", ondelete="SET NULL"), nullable=True
    )
    course_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("fb_courses.id", ondelete="SET NULL"), nullable=True
    )
    card_kind: Mapped[str] = mapped_column(String(24), nullable=False, default="standard")
    difficulty_tier: Mapped[str] = mapped_column(String(16), nullable=False, default="medium")
    front_markdown: Mapped[str] = mapped_column(Text, nullable=False)
    back_markdown: Mapped[str] = mapped_column(Text, nullable=False)
    source_anchor_code: Mapped[str | None] = mapped_column(String(48), nullable=True)
    occlusion_figure_anchor_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    occlusion_masks_json: Mapped[list[dict[str, Any]] | None] = mapped_column(
        JsonDocument, nullable=True
    )
    stability: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    difficulty: Mapped[float] = mapped_column(Float, nullable=False, default=5.0)
    due_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    last_reviewed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    reps: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    lapses: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    fsrs_state: Mapped[str] = mapped_column(String(16), nullable=False, default="new")
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class FbPracticeSession(Base):
    """Session d'atelier actif (Quiz 5x5, Examen, Questions Ratées, Page Blanche, Saboteur, Drill)."""

    __tablename__ = "fb_practice_sessions"
    __table_args__ = (
        CheckConstraint(
            "workshop_kind IN ('quiz', 'exam', 'failed_quiz_retry', 'blank_page', 'find_error', 'drill')",
            name="ck_fb_practice_workshop_kind_valid",
        ),
        Index("ix_fb_practice_sessions_user_theme", "user_id", "theme_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    theme_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_themes.id", ondelete="CASCADE"), nullable=False
    )
    workshop_kind: Mapped[str] = mapped_column(String(24), nullable=False)
    difficulty_tier: Mapped[str] = mapped_column(String(16), nullable=False, default="medium")
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="active")
    time_limit_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    items_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JsonDocument, nullable=False, default=list
    )
    answers_json: Mapped[dict[str, Any]] = mapped_column(JsonDocument, nullable=False, default=dict)
    score_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    feedback_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDocument, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class FbFailedQuestionEntry(Base):
    """Carnet automatique des Questions Ratées avec répétition espacée et pont FSRS."""

    __tablename__ = "fb_failed_questions"
    __table_args__ = (
        Index("ix_fb_failed_questions_user_due", "user_id", "mastered", "next_review_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    theme_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_themes.id", ondelete="CASCADE"), nullable=False
    )
    question_stem: Mapped[str] = mapped_column(Text, nullable=False)
    choices_json: Mapped[list[str]] = mapped_column(JsonDocument, nullable=False, default=list)
    correct_answer: Mapped[str] = mapped_column(Text, nullable=False)
    wrong_user_answer: Mapped[str] = mapped_column(Text, nullable=False)
    explanation_markdown: Mapped[str] = mapped_column(Text, nullable=False)
    anchor_code: Mapped[str | None] = mapped_column(String(48), nullable=True)
    difficulty_tier: Mapped[str] = mapped_column(String(16), nullable=False, default="medium")
    consecutive_correct: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    mastered: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    next_review_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    linked_flashcard_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("fb_flashcards.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class FbAudioBriefing(Base):
    """Synthèse Podcast à 2 voix générée via Gemini TTS."""

    __tablename__ = "fb_audio_briefings"
    __table_args__ = (Index("ix_fb_audio_briefings_user_theme", "user_id", "theme_id"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    theme_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_themes.id", ondelete="CASCADE"), nullable=False
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    course_mode: Mapped[str] = mapped_column(
        String(16), nullable=False, default=CourseMode.STANDARD.value
    )
    dialogue_script_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JsonDocument, nullable=False, default=list
    )
    audio_storage_path: Mapped[str] = mapped_column(String(512), nullable=False)
    duration_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=120)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )


class FbSlideDeck(Base):
    """Jeu de diapositives (Mode Texte vs Mode NotebookLM) sur 3 formats + notes d'orateur."""

    __tablename__ = "fb_slide_decks"
    __table_args__ = (
        CheckConstraint(
            "slide_style_mode IN ('text_dense', 'notebooklm_visual')",
            name="ck_fb_slide_style_mode_valid",
        ),
        CheckConstraint(
            "format_kind IN ('pitch_5m', 'detailed_lecture', 'visual_review')",
            name="ck_fb_slide_format_kind_valid",
        ),
        Index("ix_fb_slide_decks_user_theme", "user_id", "theme_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    theme_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_themes.id", ondelete="CASCADE"), nullable=False
    )
    title: Mapped[str] = mapped_column(String(220), nullable=False)
    slide_style_mode: Mapped[str] = mapped_column(
        String(24), nullable=False, default="notebooklm_visual"
    )
    format_kind: Mapped[str] = mapped_column(String(24), nullable=False, default="pitch_5m")
    slides_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JsonDocument, nullable=False, default=list
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class FbOralRehearsal(Base):
    """Session Coach Présentation : bilan timing/clarté/fidélité + 3 questions du jury IA."""

    __tablename__ = "fb_oral_rehearsals"
    __table_args__ = (Index("ix_fb_oral_rehearsals_user_deck", "user_id", "slide_deck_id"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    slide_deck_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_slide_decks.id", ondelete="CASCADE"), nullable=False
    )
    duration_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    transcript_text: Mapped[str] = mapped_column(Text, nullable=False)
    evaluation_json: Mapped[dict[str, Any]] = mapped_column(
        JsonDocument, nullable=False, default=dict
    )
    jury_questions_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JsonDocument, nullable=False, default=list
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )


class FbCommentarySession(Base):
    """Session de commentaire de documents (1-3 docs hybrides, 1-6 questions, dialogue socratique, bilan /20)."""

    __tablename__ = "fb_commentary_sessions"
    __table_args__ = (
        CheckConstraint(
            "difficulty_level >= 1 AND difficulty_level <= 5",
            name="ck_fb_commentary_difficulty_range",
        ),
        CheckConstraint(
            "doc_count >= 1 AND doc_count <= 3",
            name="ck_fb_commentary_doc_count_range",
        ),
        CheckConstraint(
            "question_count >= 1 AND question_count <= 6",
            name="ck_fb_commentary_question_count_range",
        ),
        CheckConstraint(
            "status IN ('active', 'completed')",
            name="ck_fb_commentary_status_valid",
        ),
        Index("ix_fb_commentary_sessions_user_theme", "user_id", "theme_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    theme_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_themes.id", ondelete="CASCADE"), nullable=False
    )
    subject_title: Mapped[str] = mapped_column(String(240), nullable=False)
    difficulty_level: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    doc_count: Mapped[int] = mapped_column(Integer, nullable=False, default=2)
    question_count: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="active")
    documents_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JsonDocument, nullable=False, default=list
    )
    questions_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JsonDocument, nullable=False, default=list
    )
    turns_json: Mapped[dict[str, list[dict[str, Any]]]] = mapped_column(
        JsonDocument, nullable=False, default=dict
    )
    evaluation_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDocument, nullable=True)
    score_on_20: Mapped[float | None] = mapped_column(Float, nullable=True)
    score_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class FbRecitationSession(Base):
    """Session de Récitation progressive 10×10 (greffe monClair : difficulté 1–10 × sévérité 1–10, Thème ou Cours)."""

    __tablename__ = "fb_recitation_sessions"
    __table_args__ = (
        CheckConstraint(
            "difficulty_level >= 1 AND difficulty_level <= 10",
            name="ck_fb_recite_difficulty_range",
        ),
        CheckConstraint(
            "strictness_level >= 1 AND strictness_level <= 10",
            name="ck_fb_recite_strictness_range",
        ),
        Index("ix_fb_recitation_sessions_user_theme", "user_id", "theme_id", "updated_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    theme_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_themes.id", ondelete="CASCADE"), nullable=False
    )
    course_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("fb_courses.id", ondelete="SET NULL"), nullable=True
    )
    difficulty_level: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    strictness_level: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    messages_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JsonDocument, nullable=False, default=list
    )
    stats_json: Mapped[dict[str, Any]] = mapped_column(JsonDocument, nullable=False, default=dict)
    model_id: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class FbStemExerciseSession(Base):
    """Session d'exercice Maths & Physique avec schémas vectoriels, indices graduels et correction."""

    __tablename__ = "fb_stem_exercise_sessions"
    __table_args__ = (
        Index("ix_fb_stem_exercises_user_theme_created", "user_id", "theme_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    theme_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("fb_themes.id", ondelete="SET NULL"), nullable=True
    )
    discipline: Mapped[str] = mapped_column(String(16), nullable=False, default="math")
    level: Mapped[str] = mapped_column(String(24), nullable=False, default="terminale")
    exercise_format: Mapped[str] = mapped_column(String(24), nullable=False, default="guided_steps")
    visual_types_json: Mapped[list[str]] = mapped_column(JsonDocument, nullable=False, default=list)
    title: Mapped[str] = mapped_column(String(240), nullable=False, default="")
    topic_prompt: Mapped[str] = mapped_column(Text, nullable=False, default="")
    statement_markdown: Mapped[str] = mapped_column(Text, nullable=False, default="")
    questions_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JsonDocument, nullable=False, default=list
    )
    student_answers_json: Mapped[dict[str, str]] = mapped_column(
        JsonDocument, nullable=False, default=dict
    )
    revealed_hints_json: Mapped[dict[str, int]] = mapped_column(
        JsonDocument, nullable=False, default=dict
    )
    grading_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDocument, nullable=True)
    score_20: Mapped[float | None] = mapped_column(Float, nullable=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="in_progress")
    source_origin: Mapped[str] = mapped_column(String(16), nullable=False, default="studio")
    model_id: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class FbOscoursSession(Base):
    """Parcours guidé 'Oscours, j'ai rien compris !' (briques pas-à-pas zéro-jargon, alternatives et Q&R)."""

    __tablename__ = "fb_oscours_sessions"
    __table_args__ = (
        Index("ix_fb_oscours_sessions_user_theme", "user_id", "theme_id", "updated_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    theme_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_themes.id", ondelete="CASCADE"), nullable=False
    )
    entry_mode: Mapped[str] = mapped_column(String(32), nullable=False, default="from_scratch")
    source_origin: Mapped[str] = mapped_column(String(24), nullable=False, default="tab")
    target_topic: Mapped[str] = mapped_column(Text, nullable=False, default="")
    source_context_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDocument, nullable=True)
    title: Mapped[str] = mapped_column(String(240), nullable=False, default="")
    summary_markdown: Mapped[str] = mapped_column(Text, nullable=False, default="")
    glossary_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JsonDocument, nullable=False, default=list
    )
    steps_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JsonDocument, nullable=False, default=list
    )
    current_step_index: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    completed_steps_json: Mapped[list[int]] = mapped_column(
        JsonDocument, nullable=False, default=list
    )
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="in_progress")
    model_id: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


# Alias internes au sous-package `app.flashback`
MemoSheet = FbMemoSheet
ThemeTransversalLink = FbThemeTransversalLink
ChatSession = FbChatSession
ChatMessage = FbChatMessage
FlashcardSet = FbFlashcardSet
Flashcard = FbFlashcard
PracticeSession = FbPracticeSession
FailedQuestionEntry = FbFailedQuestionEntry
AudioBriefing = FbAudioBriefing
SlideDeck = FbSlideDeck
OralRehearsal = FbOralRehearsal
CommentarySession = FbCommentarySession
RecitationSession = FbRecitationSession
StemExerciseSession = FbStemExerciseSession
OscoursSession = FbOscoursSession
