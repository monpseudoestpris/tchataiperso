"""Add fb_stem_exercise_sessions table for Math & Physics interactive exercises.

Revision ID: 0053_add_stem_exercises
Revises: 0052_add_finance_stock_slide_decks
Create Date: 2026-12-15
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0053_add_stem_exercises"
down_revision = "0052_add_finance_stock_slide_decks"
branch_labels = None
depends_on = None

TABLE_NAME = "fb_stem_exercise_sessions"
COMPOSITE_INDEX = "ix_fb_stem_exercises_user_theme_created"


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if TABLE_NAME not in inspector.get_table_names():
        op.create_table(
            TABLE_NAME,
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "user_id",
                sa.String(length=36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "theme_id",
                sa.String(length=36),
                sa.ForeignKey("fb_themes.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("discipline", sa.String(length=16), nullable=False, server_default="math"),
            sa.Column("level", sa.String(length=24), nullable=False, server_default="terminale"),
            sa.Column("exercise_format", sa.String(length=24), nullable=False, server_default="guided_steps"),
            sa.Column("visual_types_json", sa.JSON(), nullable=False),
            sa.Column("title", sa.String(length=240), nullable=False, server_default=""),
            sa.Column("topic_prompt", sa.Text(), nullable=False, server_default=""),
            sa.Column("statement_markdown", sa.Text(), nullable=False, server_default=""),
            sa.Column("questions_json", sa.JSON(), nullable=False),
            sa.Column("student_answers_json", sa.JSON(), nullable=False),
            sa.Column("revealed_hints_json", sa.JSON(), nullable=False),
            sa.Column("grading_json", sa.JSON(), nullable=True),
            sa.Column("score_20", sa.Float(), nullable=True),
            sa.Column("status", sa.String(length=16), nullable=False, server_default="in_progress"),
            sa.Column("source_origin", sa.String(length=16), nullable=False, server_default="studio"),
            sa.Column("model_id", sa.String(length=120), nullable=False, server_default=""),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_fb_stem_exercises_user_id", TABLE_NAME, ["user_id"])
        op.create_index(COMPOSITE_INDEX, TABLE_NAME, ["user_id", "theme_id", "created_at"])


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if TABLE_NAME in inspector.get_table_names():
        existing_indexes = {idx["name"] for idx in inspector.get_indexes(TABLE_NAME)}
        for idx_name in (COMPOSITE_INDEX, "ix_fb_stem_exercises_user_id"):
            if idx_name in existing_indexes:
                op.drop_index(idx_name, table_name=TABLE_NAME)
        op.drop_table(TABLE_NAME)
