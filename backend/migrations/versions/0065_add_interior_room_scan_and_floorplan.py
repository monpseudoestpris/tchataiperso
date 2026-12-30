"""Add room_description and floorplan_json columns to interior_rooms.

Revision ID: 0065_add_interior_room_scan_and_floorplan
Revises: 0064_add_interior_studio
Create Date: 2026-12-29
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0065_add_interior_room_scan_and_floorplan"
down_revision = "0064_add_interior_studio"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table("interior_rooms"):
        return
    cols = {c["name"] for c in inspector.get_columns("interior_rooms")}
    if "room_description" not in cols:
        op.add_column(
            "interior_rooms",
            sa.Column("room_description", sa.Text(), nullable=False, server_default=""),
        )
    if "floorplan_json" not in cols:
        op.add_column(
            "interior_rooms",
            sa.Column("floorplan_json", sa.Text(), nullable=False, server_default="[]"),
        )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table("interior_rooms"):
        return
    cols = {c["name"] for c in inspector.get_columns("interior_rooms")}
    if "floorplan_json" in cols:
        op.drop_column("interior_rooms", "floorplan_json")
    if "room_description" in cols:
        op.drop_column("interior_rooms", "room_description")
