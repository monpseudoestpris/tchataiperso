"""Add why_it_matters_json column to fb_themes for 'A quoi ca sert ?' & big analogies card.

Revision ID: 0061_add_theme_why_it_matters
Revises: 0060_add_chat_message_quick_replies
Create Date: 2026-12-26
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0061_add_theme_why_it_matters"
down_revision = "0060_add_chat_message_quick_replies"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table("fb_themes"):
        return
    cols = {col["name"] for col in inspector.get_columns("fb_themes")}
    if "why_it_matters_json" not in cols:
        op.add_column("fb_themes", sa.Column("why_it_matters_json", sa.JSON(), nullable=True))


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table("fb_themes"):
        return
    cols = {col["name"] for col in inspector.get_columns("fb_themes")}
    if "why_it_matters_json" in cols:
        op.drop_column("fb_themes", "why_it_matters_json")
