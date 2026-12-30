"""Modèles SQLAlchemy du catalogue, des sources, de la Triple Vue Cours et de la file de jobs (`fb_*`)."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from enum import Enum
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from ..models import Base
from .db_compat import EmbeddingJsonVector, JsonDocument


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def new_uuid_str() -> str:
    return str(uuid.uuid4())


class CourseMode(str, Enum):
    STANDARD = "standard"
    LANGUAGE = "language"


class SourceKind(str, Enum):
    PDF = "pdf"
    IMAGE = "image"
    AUDIO = "audio"
    DOCX = "docx"
    PPTX = "pptx"
    WEB_URL = "web_url"
    YOUTUBE = "youtube"
    VISUAL_DOC = "visual_doc"
    BRAIN_NOTE = "brain_note"
    CHAT_CONV = "chat_conv"


class IngestionStatus(str, Enum):
    QUEUED = "queued"
    TEASER_READY = "teaser_ready"
    PROCESSING = "processing"
    COMPLETED = "completed"
    FAILED = "failed"


class AnchorLocatorKind(str, Enum):
    PDF_PAGE = "pdf_page"
    AUDIO_TIMESTAMP = "audio_timestamp"
    COURSE_BLOCK = "course_block"
    FIGURE = "figure"


class JobStatus(str, Enum):
    QUEUED = "queued"
    RUNNING = "running"
    PAUSED = "paused"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class CourseDocumentKind(str, Enum):
    IMPORTED_SOURCE = "imported_source"
    GENERATED_SECTION = "generated_section"
    MANUAL_NOTE = "manual_note"


class CourseGenMode(str, Enum):
    NEW_COURSE = "new_course"
    APPEND_COURSE = "append_course"


class CourseGenStatus(str, Enum):
    OUTLINE_DRAFT = "outline_draft"
    GENERATING = "generating"
    PAUSED = "paused"
    COMPLETED = "completed"
    FAILED = "failed"


class ExpertiseLevel(str, Enum):
    DEBUTANT = "debutant"
    LYCEE = "lycee"
    SUPERIEUR = "superieur"
    AVANCE = "avance"
    EXPERT = "expert"
    LOISIR_DECOUVERTE = "loisir_decouverte"
    LOISIR_PRATIQUE = "loisir_pratique"
    LOISIR_PERFECTIONNEMENT = "loisir_perfectionnement"


class CourseFormatDepth(str, Enum):
    ESSENTIEL = "essentiel"
    COMPLET = "complet"
    EXHAUSTIF = "exhaustif"


class FbStudentProfile(Base):
    """Profil élève rattaché au compte monClair (`users.id`) pour personnaliser langue et analogies."""

    __tablename__ = "fb_student_profiles"
    __table_args__ = (
        CheckConstraint("length(native_language) >= 2", name="ck_fb_profile_native_lang_len"),
        CheckConstraint("length(tastes) <= 500", name="ck_fb_profile_tastes_max_len"),
    )

    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    display_name: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    native_language: Mapped[str] = mapped_column(String(16), nullable=False, default="fr")
    hobbies: Mapped[list[str]] = mapped_column(JsonDocument, nullable=False, default=list)
    interests: Mapped[list[str]] = mapped_column(JsonDocument, nullable=False, default=list)
    tastes: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class FbSubject(Base):
    """Matière (Niveau 1) avec jeton couleur identitaire et verrouillage manuel."""

    __tablename__ = "fb_subjects"
    __table_args__ = (Index("ix_fb_subjects_user_active", "user_id", "deleted_at"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    color_token: Mapped[str] = mapped_column(String(32), nullable=False, default="cobalt")
    icon_name: Mapped[str] = mapped_column(String(48), nullable=False, default="book-open")
    is_locked_by_user: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class FbTheme(Base):
    """Thème ou Sous-thème (unité canonique du ThemeContextBundle)."""

    __tablename__ = "fb_themes"
    __table_args__ = (
        CheckConstraint(
            "course_mode IN ('standard', 'language')",
            name="ck_fb_theme_course_mode_valid",
        ),
        CheckConstraint(
            "course_mode = 'standard' OR (target_language IS NOT NULL AND length(target_language) >= 2)",
            name="ck_fb_theme_target_lang_required",
        ),
        Index("ix_fb_themes_user_subject_active", "user_id", "subject_id", "deleted_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    subject_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_subjects.id", ondelete="CASCADE"), nullable=False
    )
    parent_theme_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("fb_themes.id", ondelete="SET NULL"), nullable=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    course_mode: Mapped[str] = mapped_column(
        String(16), nullable=False, default=CourseMode.STANDARD.value
    )
    native_language: Mapped[str] = mapped_column(String(16), nullable=False, default="fr")
    target_language: Mapped[str | None] = mapped_column(String(16), nullable=True)
    bundle_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    vertex_cache_name: Mapped[str | None] = mapped_column(String(256), nullable=True)
    vertex_cache_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    stem_suggestions_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDocument, nullable=True)
    methodo_cards_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDocument, nullable=True)
    why_it_matters_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDocument, nullable=True)
    synthesis_tf_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDocument, nullable=True)
    definitions_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDocument, nullable=True)
    is_locked_by_user: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class FbSourceDocument(Base):
    """Fichier brut immuable (`courses_vault/raw`) + ImportTeaser pendant l'OCR."""

    __tablename__ = "fb_source_documents"
    __table_args__ = (
        CheckConstraint(
            "source_kind IN ('pdf', 'image', 'audio', 'docx', 'pptx', 'web_url', 'youtube', 'visual_doc', 'brain_note', 'chat_conv')",
            name="ck_fb_source_kind_valid",
        ),
        CheckConstraint(
            "course_mode IN ('standard', 'language')",
            name="ck_fb_source_course_mode_valid",
        ),
        CheckConstraint(
            "course_mode = 'standard' OR (target_language IS NOT NULL AND length(target_language) >= 2)",
            name="ck_fb_source_target_lang_required",
        ),
        CheckConstraint(
            "ingestion_status IN ('queued', 'teaser_ready', 'processing', 'completed', 'failed')",
            name="ck_fb_source_ingestion_status_valid",
        ),
        CheckConstraint("byte_size >= 0", name="ck_fb_source_byte_size_nonneg"),
        Index("ix_fb_source_docs_user_theme", "user_id", "theme_id", "deleted_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    theme_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("fb_themes.id", ondelete="SET NULL"), nullable=True
    )
    target_course_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    source_kind: Mapped[str] = mapped_column(String(24), nullable=False)
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    mime_type: Mapped[str] = mapped_column(String(127), nullable=False, default="")
    raw_storage_path: Mapped[str] = mapped_column(String(512), nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    byte_size: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    course_mode: Mapped[str] = mapped_column(
        String(16), nullable=False, default=CourseMode.STANDARD.value
    )
    native_language: Mapped[str] = mapped_column(String(16), nullable=False, default="fr")
    target_language: Mapped[str | None] = mapped_column(String(16), nullable=True)
    ingestion_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default=IngestionStatus.QUEUED.value
    )
    import_teaser_json: Mapped[dict[str, Any] | None] = mapped_column(JsonDocument, nullable=True)
    page_or_duration_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class FbCourse(Base):
    """Cours exposant la Triple Vue : Original (`source_id`) + `ocr_markdown` + `styled_html` « Cahier fun »."""

    __tablename__ = "fb_courses"
    __table_args__ = (
        CheckConstraint(
            "course_mode IN ('standard', 'language')",
            name="ck_fb_course_mode_valid",
        ),
        CheckConstraint(
            "course_mode = 'standard' OR (target_language IS NOT NULL AND length(target_language) >= 2)",
            name="ck_fb_course_target_lang_required",
        ),
        CheckConstraint("token_estimate >= 0", name="ck_fb_course_tokens_nonneg"),
        CheckConstraint("ai_digest_tokens >= 0", name="ck_fb_course_ai_digest_tokens_nonneg"),
        CheckConstraint("version >= 1", name="ck_fb_course_version_positive"),
        UniqueConstraint(
            "user_id",
            "legacy_clair_course_id",
            name="uq_fb_courses_user_legacy_clair",
        ),
        Index("ix_fb_courses_user_theme_active", "user_id", "theme_id", "deleted_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    theme_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_themes.id", ondelete="CASCADE"), nullable=False
    )
    source_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("fb_source_documents.id", ondelete="SET NULL"), nullable=True
    )
    legacy_clair_course_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True, index=True
    )
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    course_mode: Mapped[str] = mapped_column(
        String(16), nullable=False, default=CourseMode.STANDARD.value
    )
    native_language: Mapped[str] = mapped_column(String(16), nullable=False, default="fr")
    target_language: Mapped[str | None] = mapped_column(String(16), nullable=True)
    ocr_markdown: Mapped[str] = mapped_column(Text, nullable=False, default="")
    styled_html: Mapped[str] = mapped_column(Text, nullable=False, default="")
    ai_digest_markdown: Mapped[str | None] = mapped_column(Text, nullable=True)
    ai_digest_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    ai_digest_updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    token_estimate: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class FbCourseThemeLink(Base):
    """Association N–N entre un FbCourse et ses Thèmes liés (principal + secondaires)."""

    __tablename__ = "fb_course_theme_links"
    __table_args__ = (
        UniqueConstraint("course_id", "theme_id", name="uq_fb_course_theme_links_course_theme"),
        Index("ix_fb_course_theme_links_user_theme", "user_id", "theme_id"),
        Index("ix_fb_course_theme_links_user_course", "user_id", "course_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    course_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_courses.id", ondelete="CASCADE"), nullable=False
    )
    theme_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_themes.id", ondelete="CASCADE"), nullable=False
    )
    is_primary: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )


class FbCourseRevision(Base):
    """Snapshot immuable d'un FbCourse garantissant zéro perte lors d'éditions concurrentes."""

    __tablename__ = "fb_course_revisions"
    __table_args__ = (
        UniqueConstraint("course_id", "revision_number", name="uq_fb_course_revisions_num"),
        Index("ix_fb_course_revisions_user_course", "user_id", "course_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    course_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_courses.id", ondelete="CASCADE"), nullable=False
    )
    revision_number: Mapped[int] = mapped_column(Integer, nullable=False)
    ocr_markdown: Mapped[str] = mapped_column(Text, nullable=False)
    styled_html: Mapped[str] = mapped_column(Text, nullable=False, default="")
    change_reason: Mapped[str] = mapped_column(String(64), nullable=False, default="user_edit")
    client_op_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )


class FbCitationAnchor(Base):
    """Ancre canonique vérifiable (`S12-P04`, `S15-T0840`) + embedding JSON 768d."""

    __tablename__ = "fb_citation_anchors"
    __table_args__ = (
        CheckConstraint(
            "locator_kind IN ('pdf_page', 'audio_timestamp', 'course_block', 'figure')",
            name="ck_fb_anchor_locator_kind_valid",
        ),
        UniqueConstraint("theme_id", "anchor_code", name="uq_fb_citation_anchors_theme_code"),
        Index("ix_fb_citation_anchors_user_theme", "user_id", "theme_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    theme_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_themes.id", ondelete="CASCADE"), nullable=False
    )
    course_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("fb_courses.id", ondelete="CASCADE"), nullable=True
    )
    source_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("fb_source_documents.id", ondelete="CASCADE"), nullable=True
    )
    anchor_code: Mapped[str] = mapped_column(String(48), nullable=False)
    locator_kind: Mapped[str] = mapped_column(String(24), nullable=False)
    page_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    timestamp_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    verbatim_excerpt: Mapped[str] = mapped_column(Text, nullable=False)
    figure_storage_path: Mapped[str | None] = mapped_column(String(512), nullable=True)
    embedding: Mapped[list[float] | None] = mapped_column(EmbeddingJsonVector(768), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )


class FbSyncOperation(Base):
    """Journal d'idempotence Outbox IndexedDB -> PostgreSQL (`client_op_id` unique par `user_id`)."""

    __tablename__ = "fb_sync_operations"
    __table_args__ = (
        UniqueConstraint("user_id", "client_op_id", name="uq_fb_sync_ops_user_client_op"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    client_op_id: Mapped[str] = mapped_column(String(64), nullable=False)
    entity_type: Mapped[str] = mapped_column(String(48), nullable=False)
    entity_id: Mapped[str] = mapped_column(String(64), nullable=False)
    operation_kind: Mapped[str] = mapped_column(String(32), nullable=False)
    response_snapshot: Mapped[dict[str, Any]] = mapped_column(JsonDocument, nullable=False)
    applied_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )


class FbBackgroundJob(Base):
    """File de jobs persistée dans PostgreSQL/SQLite consommée par le worker coopératif Flashback."""

    __tablename__ = "fb_background_jobs"
    __table_args__ = (
        CheckConstraint(
            "status IN ('queued', 'running', 'paused', 'completed', 'failed', 'cancelled')",
            name="ck_fb_job_status_valid",
        ),
        CheckConstraint(
            "progress_pct >= 0 AND progress_pct <= 100",
            name="ck_fb_job_progress_bounds",
        ),
        Index("ix_fb_background_jobs_dispatch", "status", "priority", "available_at"),
        Index("ix_fb_background_jobs_user", "user_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    job_kind: Mapped[str] = mapped_column(String(48), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default=JobStatus.QUEUED.value)
    priority: Mapped[int] = mapped_column(Integer, nullable=False, default=100)
    payload: Mapped[dict[str, Any]] = mapped_column(JsonDocument, nullable=False, default=dict)
    progress_pct: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    progress_message: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    available_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    locked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class FbCourseDocument(Base):
    """Document ou chapitre ordonné composant un FbCourse (importé, généré de zéro ou note)."""

    __tablename__ = "fb_course_documents"
    __table_args__ = (
        CheckConstraint(
            "doc_kind IN ('imported_source', 'generated_section', 'manual_note')",
            name="ck_fb_course_document_kind_valid",
        ),
        CheckConstraint("position >= 0", name="ck_fb_course_document_position_nonneg"),
        Index("ix_fb_course_documents_user_course_pos", "user_id", "course_id", "position"),
        Index("ix_fb_course_documents_source", "source_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    course_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("fb_courses.id", ondelete="CASCADE"), nullable=False
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    doc_kind: Mapped[str] = mapped_column(
        String(24), nullable=False, default=CourseDocumentKind.MANUAL_NOTE.value
    )
    source_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("fb_source_documents.id", ondelete="SET NULL"), nullable=True
    )
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    markdown_content: Mapped[str] = mapped_column(Text, nullable=False, default="")
    section_meta_json: Mapped[dict[str, Any]] = mapped_column(
        JsonDocument, nullable=False, default=dict
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class FbCourseGenerationSession(Base):
    """Session persistée de création de cours de zéro (brief, plan validé, génération partie par partie)."""

    __tablename__ = "fb_course_generation_sessions"
    __table_args__ = (
        CheckConstraint(
            "mode IN ('new_course', 'append_course')",
            name="ck_fb_course_gen_mode_valid",
        ),
        CheckConstraint(
            "status IN ('outline_draft', 'generating', 'paused', 'completed', 'failed')",
            name="ck_fb_course_gen_status_valid",
        ),
        CheckConstraint(
            "expertise_level IN ('debutant', 'lycee', 'superieur', 'avance', 'expert')",
            name="ck_fb_course_gen_expertise_valid",
        ),
        CheckConstraint(
            "format_depth IN ('essentiel', 'complet', 'exhaustif')",
            name="ck_fb_course_gen_format_valid",
        ),
        CheckConstraint(
            "course_mode IN ('standard', 'language')",
            name="ck_fb_course_gen_course_mode_valid",
        ),
        CheckConstraint(
            "course_mode = 'standard' OR (target_language IS NOT NULL AND length(target_language) >= 2)",
            name="ck_fb_course_gen_target_lang_required",
        ),
        Index("ix_fb_course_gen_sessions_user_updated", "user_id", "updated_at"),
        Index("ix_fb_course_gen_sessions_course", "course_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    subject_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("fb_subjects.id", ondelete="SET NULL"), nullable=True
    )
    theme_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("fb_themes.id", ondelete="SET NULL"), nullable=True
    )
    course_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("fb_courses.id", ondelete="SET NULL"), nullable=True
    )
    mode: Mapped[str] = mapped_column(
        String(16), nullable=False, default=CourseGenMode.NEW_COURSE.value
    )
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default=CourseGenStatus.OUTLINE_DRAFT.value
    )
    subject_name: Mapped[str] = mapped_column(String(160), nullable=False)
    theme_title: Mapped[str] = mapped_column(String(200), nullable=False)
    topic: Mapped[str] = mapped_column(String(240), nullable=False)
    expertise_level: Mapped[str] = mapped_column(
        String(32), nullable=False, default=ExpertiseLevel.SUPERIEUR.value
    )
    expertise_detail: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    format_depth: Mapped[str] = mapped_column(
        String(24), nullable=False, default=CourseFormatDepth.COMPLET.value
    )
    course_mode: Mapped[str] = mapped_column(
        String(16), nullable=False, default=CourseMode.STANDARD.value
    )
    native_language: Mapped[str] = mapped_column(String(16), nullable=False, default="fr")
    target_language: Mapped[str | None] = mapped_column(String(16), nullable=True)
    custom_instruction: Mapped[str] = mapped_column(Text, nullable=False, default="")
    generate_illustrations: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    outline_json: Mapped[dict[str, Any]] = mapped_column(
        JsonDocument, nullable=False, default=dict
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


# Alias internes au sous-package `app.flashback` (sans collision dans `Base.registry`)
UserProfile = FbStudentProfile
Subject = FbSubject
Theme = FbTheme
SourceDocument = FbSourceDocument
Course = FbCourse
CourseThemeLink = FbCourseThemeLink
CourseRevision = FbCourseRevision
CitationAnchor = FbCitationAnchor
SyncOperation = FbSyncOperation
BackgroundJob = FbBackgroundJob
CourseDocument = FbCourseDocument
CourseGenerationSession = FbCourseGenerationSession
