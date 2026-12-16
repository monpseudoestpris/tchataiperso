"""Add methodo_cards_json column to fb_themes for persistent Q/R methodology & automatismes.

Revision ID: 0055_add_fb_theme_methodo_cards
Revises: 0054_add_fb_theme_stem_suggestions
Create Date: 2026-12-16
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0055_add_fb_theme_methodo_cards"
down_revision = "0054_add_fb_theme_stem_suggestions"
branch_labels = None
depends_on = None

TABLE_NAME = "fb_themes"
COLUMN_NAME = "methodo_cards_json"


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
