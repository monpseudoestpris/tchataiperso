"""Add fb_oscours_sessions table for 'Oscours, j'ai rien compris !' guided remediation paths.

Revision ID: 0056_add_fb_oscours_sessions
Revises: 0055_add_fb_theme_methodo_cards
Create Date: 2026-12-16
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0056_add_fb_oscours_sessions"
down_revision = "0055_add_fb_theme_methodo_cards"
branch_labels = None
depends_on = None

TABLE_NAME = "fb_oscours_sessions"
USER_INDEX = "ix_fb_oscours_sessions_user_id"
COMPOSITE_INDEX = "ix_fb_oscours_sessions_user_theme"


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
                sa.ForeignKey("fb_themes.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("entry_mode", sa.String(length=32), nullable=False, server_default="from_scratch"),
            sa.Column("source_origin", sa.String(length=24), nullable=False, server_default="tab"),
            sa.Column("target_topic", sa.Text(), nullable=False, server_default=""),
            sa.Column("source_context_json", sa.JSON(), nullable=True),
            sa.Column("title", sa.String(length=240), nullable=False, server_default=""),
            sa.Column("summary_markdown", sa.Text(), nullable=False, server_default=""),
            sa.Column("glossary_json", sa.JSON(), nullable=False),
            sa.Column("steps_json", sa.JSON(), nullable=False),
            sa.Column("current_step_index", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("completed_steps_json", sa.JSON(), nullable=False),
            sa.Column("status", sa.String(length=16), nullable=False, server_default="in_progress"),
            sa.Column("model_id", sa.String(length=120), nullable=False, server_default=""),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index(USER_INDEX, TABLE_NAME, ["user_id"])
        op.create_index(COMPOSITE_INDEX, TABLE_NAME, ["user_id", "theme_id", "updated_at"])


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if TABLE_NAME in inspector.get_table_names():
        existing_indexes = {idx["name"] for idx in inspector.get_indexes(TABLE_NAME)}
        for idx_name in (COMPOSITE_INDEX, USER_INDEX):
            if idx_name in existing_indexes:
                op.drop_index(idx_name, table_name=TABLE_NAME)
        op.drop_table(TABLE_NAME)
