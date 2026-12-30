"""Add definitions_json column to fb_themes for 'Définitions à connaître' active-recall panel.

Revision ID: 0066_add_theme_definitions
Revises: 0065_add_interior_room_scan_and_floorplan
Create Date: 2026-12-30
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0066_add_theme_definitions"
down_revision = "0065_add_interior_room_scan_and_floorplan"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table("fb_themes"):
        return
    cols = {col["name"] for col in inspector.get_columns("fb_themes")}
    if "definitions_json" not in cols:
        op.add_column("fb_themes", sa.Column("definitions_json", sa.JSON(), nullable=True))


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table("fb_themes"):
        return
    cols = {col["name"] for col in inspector.get_columns("fb_themes")}
    if "definitions_json" in cols:
        op.drop_column("fb_themes", "definitions_json")
