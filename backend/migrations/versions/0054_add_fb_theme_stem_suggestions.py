"""Add stem_suggestions_json column to fb_themes for persistent STEM exercise proposals.

Revision ID: 0054_add_fb_theme_stem_suggestions
Revises: 0053_add_stem_exercises
Create Date: 2026-12-16
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0054_add_fb_theme_stem_suggestions"
down_revision = "0053_add_stem_exercises"
branch_labels = None
depends_on = None

TABLE_NAME = "fb_themes"
COLUMN_NAME = "stem_suggestions_json"


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if TABLE_NAME not in inspector.get_table_names():
        return
    cols = {c["name"] for c in inspector.get_columns(TABLE_NAME)}
    if COLUMN_NAME not in cols:
        op.add_column(TABLE_NAME, sa.Column(COLUMN_NAME, sa.JSON(), nullable=True))


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if TABLE_NAME not in inspector.get_table_names():
        return
    cols = {c["name"] for c in inspector.get_columns(TABLE_NAME)}
    if COLUMN_NAME in cols:
        op.drop_column(TABLE_NAME, COLUMN_NAME)
