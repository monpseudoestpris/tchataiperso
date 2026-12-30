"""Add Interior Design Studio tables (projects, rooms, assets, materials, chat, renders).

Revision ID: 0064_add_interior_studio
Revises: 0063_add_ai_usage_events
Create Date: 2026-12-29
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0064_add_interior_studio"
down_revision = "0063_add_ai_usage_events"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)

    if not inspector.has_table("interior_projects"):
        op.create_table(
            "interior_projects",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("title", sa.String(length=160), nullable=False),
            sa.Column("description", sa.Text(), nullable=False, server_default=""),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_interior_projects_user_id", "interior_projects", ["user_id"])
        op.create_index("ix_interior_projects_created_at", "interior_projects", ["created_at"])
        op.create_index("ix_interior_projects_updated_at", "interior_projects", ["updated_at"])

    if not inspector.has_table("interior_rooms"):
        op.create_table(
            "interior_rooms",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column(
                "project_id",
                sa.String(length=36),
                sa.ForeignKey("interior_projects.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("name", sa.String(length=160), nullable=False),
            sa.Column("room_type", sa.String(length=40), nullable=False, server_default="living_room"),
            sa.Column("notes", sa.Text(), nullable=False, server_default=""),
            sa.Column("primary_asset_id", sa.String(length=36), nullable=True),
            sa.Column("color_palette_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_interior_rooms_user_id", "interior_rooms", ["user_id"])
        op.create_index("ix_interior_rooms_project_id", "interior_rooms", ["project_id"])
        op.create_index("ix_interior_rooms_created_at", "interior_rooms", ["created_at"])
        op.create_index("ix_interior_rooms_updated_at", "interior_rooms", ["updated_at"])

    if not inspector.has_table("interior_room_assets"):
        op.create_table(
            "interior_room_assets",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column(
                "room_id",
                sa.String(length=36),
                sa.ForeignKey("interior_rooms.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("kind", sa.String(length=24), nullable=False, server_default="photo"),
            sa.Column("label", sa.String(length=160), nullable=False, server_default=""),
            sa.Column("mime_type", sa.String(length=64), nullable=False),
            sa.Column("file_path", sa.String(length=512), nullable=False),
            sa.Column("width", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("height", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("size_bytes", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_interior_room_assets_user_id", "interior_room_assets", ["user_id"])
        op.create_index("ix_interior_room_assets_room_id", "interior_room_assets", ["room_id"])
        op.create_index("ix_interior_room_assets_created_at", "interior_room_assets", ["created_at"])

    if not inspector.has_table("interior_materials"):
        op.create_table(
            "interior_materials",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("name", sa.String(length=160), nullable=False),
            sa.Column("category", sa.String(length=32), nullable=False, server_default="furniture"),
            sa.Column("color_hex", sa.String(length=16), nullable=True),
            sa.Column("dimensions", sa.String(length=120), nullable=True),
            sa.Column("notes", sa.Text(), nullable=False, server_default=""),
            sa.Column("mime_type", sa.String(length=64), nullable=True),
            sa.Column("file_path", sa.String(length=512), nullable=True),
            sa.Column("width", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("height", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("size_bytes", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_interior_materials_user_id", "interior_materials", ["user_id"])
        op.create_index("ix_interior_materials_category", "interior_materials", ["category"])
        op.create_index("ix_interior_materials_created_at", "interior_materials", ["created_at"])
        op.create_index("ix_interior_materials_updated_at", "interior_materials", ["updated_at"])

    if not inspector.has_table("interior_room_materials"):
        op.create_table(
            "interior_room_materials",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column(
                "room_id",
                sa.String(length=36),
                sa.ForeignKey("interior_rooms.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "material_id",
                sa.String(length=36),
                sa.ForeignKey("interior_materials.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("room_id", "material_id", name="uq_interior_room_material"),
        )
        op.create_index("ix_interior_room_materials_user_id", "interior_room_materials", ["user_id"])
        op.create_index("ix_interior_room_materials_room_id", "interior_room_materials", ["room_id"])
        op.create_index("ix_interior_room_materials_material_id", "interior_room_materials", ["material_id"])

    if not inspector.has_table("interior_chat_messages"):
        op.create_table(
            "interior_chat_messages",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column(
                "room_id",
                sa.String(length=36),
                sa.ForeignKey("interior_rooms.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("role", sa.String(length=16), nullable=False),
            sa.Column("content", sa.Text(), nullable=False, server_default=""),
            sa.Column("proposals_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("model_used", sa.String(length=128), nullable=False, server_default=""),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_interior_chat_messages_user_id", "interior_chat_messages", ["user_id"])
        op.create_index("ix_interior_chat_messages_room_id", "interior_chat_messages", ["room_id"])
        op.create_index("ix_interior_chat_messages_created_at", "interior_chat_messages", ["created_at"])

    if not inspector.has_table("interior_renders"):
        op.create_table(
            "interior_renders",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column(
                "room_id",
                sa.String(length=36),
                sa.ForeignKey("interior_rooms.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "base_asset_id",
                sa.String(length=36),
                sa.ForeignKey("interior_room_assets.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column(
                "parent_render_id",
                sa.String(length=36),
                sa.ForeignKey("interior_renders.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("title", sa.String(length=160), nullable=False, server_default=""),
            sa.Column("prompt", sa.Text(), nullable=False, server_default=""),
            sa.Column("edit_mode", sa.String(length=24), nullable=False, server_default="targeted"),
            sa.Column("resolution", sa.String(length=8), nullable=False, server_default="1K"),
            sa.Column("aspect_ratio", sa.String(length=16), nullable=False, server_default="4:3"),
            sa.Column("material_ids_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("include_floorplan", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("model_used", sa.String(length=128), nullable=False, server_default=""),
            sa.Column("mime_type", sa.String(length=64), nullable=False, server_default="image/png"),
            sa.Column("file_path", sa.String(length=512), nullable=False),
            sa.Column("width", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("height", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("size_bytes", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("is_favorite", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_interior_renders_user_id", "interior_renders", ["user_id"])
        op.create_index("ix_interior_renders_room_id", "interior_renders", ["room_id"])
        op.create_index("ix_interior_renders_base_asset_id", "interior_renders", ["base_asset_id"])
        op.create_index("ix_interior_renders_parent_render_id", "interior_renders", ["parent_render_id"])
        op.create_index("ix_interior_renders_is_favorite", "interior_renders", ["is_favorite"])
        op.create_index("ix_interior_renders_created_at", "interior_renders", ["created_at"])


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    for table_name in (
        "interior_renders",
        "interior_chat_messages",
        "interior_room_materials",
        "interior_materials",
        "interior_room_assets",
        "interior_rooms",
        "interior_projects",
    ):
        if inspector.has_table(table_name):
            op.drop_table(table_name)
