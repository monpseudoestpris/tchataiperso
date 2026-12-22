"""Add writing_* tables for the Creative Writing Studio.

Revision ID: 0059_add_writing_studio
Revises: 0058_add_book_sheets
Create Date: 2026-12-22
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0059_add_writing_studio"
down_revision = "0058_add_book_sheets"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "writing_projects" not in tables:
        op.create_table(
            "writing_projects",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("kind", sa.String(16), nullable=False, server_default="book"),
            sa.Column("title", sa.String(200), nullable=False),
            sa.Column("subtitle", sa.String(240), nullable=False, server_default=""),
            sa.Column("genre", sa.String(120), nullable=False, server_default=""),
            sa.Column("synopsis", sa.Text(), nullable=False, server_default=""),
            sa.Column("target_word_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("status", sa.String(24), nullable=False, server_default="drafting"),
            sa.Column("settings_json", sa.JSON(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_writing_projects_user_id", "writing_projects", ["user_id"])
        op.create_index("ix_writing_projects_created_at", "writing_projects", ["created_at"])
        op.create_index("ix_writing_projects_updated_at", "writing_projects", ["updated_at"])

    if "writing_chapters" not in tables:
        op.create_table(
            "writing_chapters",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("project_id", sa.String(36), sa.ForeignKey("writing_projects.id", ondelete="CASCADE"), nullable=False),
            sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("title", sa.String(200), nullable=False, server_default="Chapitre 1"),
            sa.Column("summary", sa.Text(), nullable=False, server_default=""),
            sa.Column("status", sa.String(24), nullable=False, server_default="drafting"),
            sa.Column("target_word_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("content_json", sa.JSON(), nullable=False),
            sa.Column("content_html", sa.Text(), nullable=False, server_default=""),
            sa.Column("content_text", sa.Text(), nullable=False, server_default=""),
            sa.Column("word_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_writing_chapters_project_id", "writing_chapters", ["project_id"])
        op.create_index("ix_writing_chapters_user_id", "writing_chapters", ["user_id"])
        op.create_index("ix_writing_chapters_position", "writing_chapters", ["position"])
        op.create_index("ix_writing_chapters_updated_at", "writing_chapters", ["updated_at"])

    if "writing_notes" not in tables:
        op.create_table(
            "writing_notes",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("project_id", sa.String(36), sa.ForeignKey("writing_projects.id", ondelete="CASCADE"), nullable=False),
            sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("category", sa.String(24), nullable=False, server_default="character"),
            sa.Column("title", sa.String(200), nullable=False),
            sa.Column("content_md", sa.Text(), nullable=False, server_default=""),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_writing_notes_project_id", "writing_notes", ["project_id"])
        op.create_index("ix_writing_notes_user_id", "writing_notes", ["user_id"])

    if "writing_reviews" not in tables:
        op.create_table(
            "writing_reviews",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("project_id", sa.String(36), sa.ForeignKey("writing_projects.id", ondelete="CASCADE"), nullable=False),
            sa.Column("chapter_id", sa.String(36), sa.ForeignKey("writing_chapters.id", ondelete="SET NULL"), nullable=True),
            sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("reviewer_kind", sa.String(16), nullable=False, server_default="editor"),
            sa.Column("reviewer_id", sa.String(64), nullable=False, server_default="editor"),
            sa.Column("reviewer_name", sa.String(160), nullable=False, server_default="Relecteur IA"),
            sa.Column("focus", sa.String(32), nullable=False, server_default="global"),
            sa.Column("selected_excerpt", sa.Text(), nullable=False, server_default=""),
            sa.Column("summary_md", sa.Text(), nullable=False, server_default=""),
            sa.Column("annotations_json", sa.JSON(), nullable=False),
            sa.Column("messages_json", sa.JSON(), nullable=False),
            sa.Column("model_used", sa.String(120), nullable=False, server_default=""),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_writing_reviews_project_id", "writing_reviews", ["project_id"])
        op.create_index("ix_writing_reviews_chapter_id", "writing_reviews", ["chapter_id"])
        op.create_index("ix_writing_reviews_user_id", "writing_reviews", ["user_id"])
        op.create_index("ix_writing_reviews_created_at", "writing_reviews", ["created_at"])

    if "writing_workshops" not in tables:
        op.create_table(
            "writing_workshops",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("title", sa.String(200), nullable=False),
            sa.Column("category", sa.String(48), nullable=False, server_default="general"),
            sa.Column("technique", sa.String(120), nullable=False, server_default=""),
            sa.Column("professor_tone", sa.String(24), nullable=False, server_default="benevolent"),
            sa.Column("prompt_md", sa.Text(), nullable=False, server_default=""),
            sa.Column("target_words", sa.Integer(), nullable=False, server_default="350"),
            sa.Column("status", sa.String(24), nullable=False, server_default="drafting"),
            sa.Column("students_json", sa.JSON(), nullable=False),
            sa.Column("v1_html", sa.Text(), nullable=False, server_default=""),
            sa.Column("v1_text", sa.Text(), nullable=False, server_default=""),
            sa.Column("v2_html", sa.Text(), nullable=False, server_default=""),
            sa.Column("v2_text", sa.Text(), nullable=False, server_default=""),
            sa.Column("student_comments_json", sa.JSON(), nullable=False),
            sa.Column("student_drafts_json", sa.JSON(), nullable=False),
            sa.Column("professor_v1_json", sa.JSON(), nullable=False),
            sa.Column("professor_v2_json", sa.JSON(), nullable=False),
            sa.Column("writer_guest_json", sa.JSON(), nullable=False),
            sa.Column("discussion_json", sa.JSON(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_writing_workshops_user_id", "writing_workshops", ["user_id"])
        op.create_index("ix_writing_workshops_created_at", "writing_workshops", ["created_at"])
        op.create_index("ix_writing_workshops_updated_at", "writing_workshops", ["updated_at"])

    if "writing_progress" not in tables:
        op.create_table(
            "writing_progress",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("author_level", sa.String(24), nullable=False, server_default="intermediate"),
            sa.Column("preferred_genres_json", sa.JSON(), nullable=False),
            sa.Column("writing_goals", sa.Text(), nullable=False, server_default=""),
            sa.Column("strengths_json", sa.JSON(), nullable=False),
            sa.Column("recurring_tics_json", sa.JSON(), nullable=False),
            sa.Column("completed_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("history_json", sa.JSON(), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("user_id", name="uq_writing_progress_user"),
        )
        op.create_index("ix_writing_progress_user_id", "writing_progress", ["user_id"])

    if "writing_custom_writers" not in tables:
        op.create_table(
            "writing_custom_writers",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("name", sa.String(160), nullable=False),
            sa.Column("tagline", sa.String(240), nullable=False, server_default=""),
            sa.Column("style_focus", sa.String(200), nullable=False, server_default=""),
            sa.Column("voice_instructions", sa.Text(), nullable=False, server_default=""),
            sa.Column("priorities_json", sa.JSON(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_writing_custom_writers_user_id", "writing_custom_writers", ["user_id"])

    if "writing_auto_stories" not in tables:
        op.create_table(
            "writing_auto_stories",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("story_type", sa.String(24), nullable=False, server_default="rpg_scenario"),
            sa.Column("title", sa.String(200), nullable=False),
            sa.Column("brief_md", sa.Text(), nullable=False, server_default=""),
            sa.Column("universe_md", sa.Text(), nullable=False, server_default=""),
            sa.Column("tone", sa.String(120), nullable=False, server_default=""),
            sa.Column("art_style", sa.String(120), nullable=False, server_default="illustration cinématographique"),
            sa.Column("style_author", sa.String(160), nullable=False, server_default=""),
            sa.Column("outline_md", sa.Text(), nullable=False, server_default=""),
            sa.Column("outline_validated", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("pitch_md", sa.Text(), nullable=False, server_default=""),
            sa.Column("characters_json", sa.JSON(), nullable=False),
            sa.Column("npcs_json", sa.JSON(), nullable=False),
            sa.Column("locations_json", sa.JSON(), nullable=False),
            sa.Column("items_json", sa.JSON(), nullable=False),
            sa.Column("events_json", sa.JSON(), nullable=False),
            sa.Column("scenario_sections_json", sa.JSON(), nullable=False),
            sa.Column("images_json", sa.JSON(), nullable=False),
            sa.Column("revisions_history_json", sa.JSON(), nullable=False),
            sa.Column("linked_project_id", sa.String(36), sa.ForeignKey("writing_projects.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_writing_auto_stories_user_id", "writing_auto_stories", ["user_id"])
        op.create_index("ix_writing_auto_stories_created_at", "writing_auto_stories", ["created_at"])
        op.create_index("ix_writing_auto_stories_updated_at", "writing_auto_stories", ["updated_at"])


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())
    for name in (
        "writing_auto_stories",
        "writing_custom_writers",
        "writing_progress",
        "writing_workshops",
        "writing_reviews",
        "writing_notes",
        "writing_chapters",
        "writing_projects",
    ):
        if name in tables:
            op.drop_table(name)
