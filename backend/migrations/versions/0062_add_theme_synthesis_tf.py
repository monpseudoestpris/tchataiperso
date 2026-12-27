"""Add synthesis_tf_json column to fb_themes for 20-question True/False synthesis component.

Revision ID: 0062_add_theme_synthesis_tf
Revises: 0061_add_theme_why_it_matters
Create Date: 2026-12-26
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0062_add_theme_synthesis_tf"
down_revision = "0061_add_theme_why_it_matters"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table("fb_themes"):
        return
    cols = {col["name"] for col in inspector.get_columns("fb_themes")}
    if "synthesis_tf_json" not in cols:
        op.add_column("fb_themes", sa.Column("synthesis_tf_json", sa.JSON(), nullable=True))


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table("fb_themes"):
        return
    cols = {col["name"] for col in inspector.get_columns("fb_themes")}
    if "synthesis_tf_json" in cols:
        op.drop_column("fb_themes", "synthesis_tf_json")
