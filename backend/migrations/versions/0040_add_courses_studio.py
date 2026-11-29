"""Add unified Courses & Revision Studio tables (ADR-0013).

Revision ID: 0040_add_courses_studio
Revises: 0039_add_finance_backtest_strategies
Create Date: 2026-11-29
"""

from alembic import op
import sqlalchemy as sa


revision = "0040_add_courses_studio"
down_revision = "0039_add_finance_backtest_strategies"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "course_document_blobs" not in tables:
        op.create_table(
            "course_document_blobs",
            sa.Column("sha256", sa.String(length=64), primary_key=True),
            sa.Column("content_bytes", sa.LargeBinary(), nullable=False),
            sa.Column("size_bytes", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("mime_type", sa.String(length=120), nullable=False, server_default="application/octet-stream"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )

    if "courses" not in tables:
        op.create_table(
            "courses",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("title", sa.String(length=255), nullable=False),
            sa.Column("theme", sa.String(length=80), nullable=False, server_default="Autre"),
            sa.Column("subthemes_json", sa.JSON(), nullable=False),
            sa.Column("class_level", sa.String(length=100), nullable=False, server_default=""),
            sa.Column("description", sa.Text(), nullable=False, server_default=""),
            sa.Column("blocks_json", sa.JSON(), nullable=False),
            sa.Column("source_kind", sa.String(length=40), nullable=False, server_default="upload"),
            sa.Column("legacy_learn_report_id", sa.String(length=36), nullable=True),
            sa.Column("vertex_model_override", sa.String(length=140), nullable=False, server_default=""),
            sa.Column("auto_model_last", sa.String(length=140), nullable=False, server_default=""),
            sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("user_id", "legacy_learn_report_id", name="uq_courses_user_legacy_learn"),
        )
        op.create_index("ix_courses_user_id", "courses", ["user_id"], unique=False)
        op.create_index("ix_courses_theme", "courses", ["theme"], unique=False)
        op.create_index("ix_courses_class_level", "courses", ["class_level"], unique=False)
        op.create_index("ix_courses_is_deleted", "courses", ["is_deleted"], unique=False)
        op.create_index("ix_courses_created_at", "courses", ["created_at"], unique=False)
        op.create_index("ix_courses_legacy_learn_report_id", "courses", ["legacy_learn_report_id"], unique=False)

    if "course_documents" not in tables:
        op.create_table(
            "course_documents",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("course_id", sa.String(length=36), sa.ForeignKey("courses.id", ondelete="CASCADE"), nullable=False),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("blob_sha256", sa.String(length=64), sa.ForeignKey("course_document_blobs.sha256", ondelete="SET NULL"), nullable=True),
            sa.Column("filename", sa.String(length=255), nullable=False),
            sa.Column("mime_type", sa.String(length=120), nullable=False, server_default="application/octet-stream"),
            sa.Column("size_bytes", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("ocr_engine", sa.String(length=60), nullable=False, server_default="auto"),
            sa.Column("ocr_text", sa.Text(), nullable=False, server_default=""),
            sa.Column("ocr_pages_json", sa.JSON(), nullable=False),
            sa.Column("description_markdown", sa.Text(), nullable=False, server_default=""),
            sa.Column("comments_json", sa.JSON(), nullable=False),
            sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_course_documents_course_id", "course_documents", ["course_id"], unique=False)
        op.create_index("ix_course_documents_user_id", "course_documents", ["user_id"], unique=False)
        op.create_index("ix_course_documents_blob_sha256", "course_documents", ["blob_sha256"], unique=False)
        op.create_index("ix_course_documents_is_deleted", "course_documents", ["is_deleted"], unique=False)

    if "course_artifacts" not in tables:
        op.create_table(
            "course_artifacts",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("course_id", sa.String(length=36), sa.ForeignKey("courses.id", ondelete="CASCADE"), nullable=False),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("kind", sa.String(length=40), nullable=False),
            sa.Column("title", sa.String(length=240), nullable=False, server_default=""),
            sa.Column("config_json", sa.JSON(), nullable=False),
            sa.Column("payload_json", sa.JSON(), nullable=False),
            sa.Column("score_pct", sa.Float(), nullable=True),
            sa.Column("model_used", sa.String(length=140), nullable=False, server_default=""),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_course_artifacts_course_id", "course_artifacts", ["course_id"], unique=False)
        op.create_index("ix_course_artifacts_user_id", "course_artifacts", ["user_id"], unique=False)
        op.create_index("ix_course_artifacts_kind", "course_artifacts", ["kind"], unique=False)

    if "course_tutor_threads" not in tables:
        op.create_table(
            "course_tutor_threads",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("course_id", sa.String(length=36), sa.ForeignKey("courses.id", ondelete="CASCADE"), nullable=False),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("persona", sa.String(length=40), nullable=False),
            sa.Column("messages_json", sa.JSON(), nullable=False),
            sa.Column("model_used", sa.String(length=140), nullable=False, server_default=""),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("course_id", "user_id", "persona", name="uq_course_tutor_threads_persona"),
        )
        op.create_index("ix_course_tutor_threads_course_id", "course_tutor_threads", ["course_id"], unique=False)
        op.create_index("ix_course_tutor_threads_user_id", "course_tutor_threads", ["user_id"], unique=False)
        op.create_index("ix_course_tutor_threads_persona", "course_tutor_threads", ["persona"], unique=False)

    if "course_srs_cards" not in tables:
        op.create_table(
            "course_srs_cards",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("course_id", sa.String(length=36), sa.ForeignKey("courses.id", ondelete="CASCADE"), nullable=False),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("front", sa.Text(), nullable=False),
            sa.Column("back", sa.Text(), nullable=False),
            sa.Column("source_kind", sa.String(length=40), nullable=False, server_default="flashcard"),
            sa.Column("ease_factor", sa.Float(), nullable=False, server_default="2.5"),
            sa.Column("interval_days", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("repetitions", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("next_review_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("last_reviewed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_course_srs_cards_course_id", "course_srs_cards", ["course_id"], unique=False)
        op.create_index("ix_course_srs_cards_user_id", "course_srs_cards", ["user_id"], unique=False)
        op.create_index("ix_course_srs_cards_next_review_at", "course_srs_cards", ["next_review_at"], unique=False)


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())
    for name in (
        "course_srs_cards",
        "course_tutor_threads",
        "course_artifacts",
        "course_documents",
        "courses",
        "course_document_blobs",
    ):
        if name in tables:
            op.drop_table(name)
