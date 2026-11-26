"""Add youtube_channels table and channel tracking columns on saved_videos.

Revision ID: 0036_add_youtube_channels
Revises: 0035_add_dynamic_components
Create Date: 2026-11-26
"""

from alembic import op
import sqlalchemy as sa


revision = "0036_add_youtube_channels"
down_revision = "0035_add_dynamic_components"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "youtube_channels" not in tables:
        op.create_table(
            "youtube_channels",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "user_id",
                sa.String(length=36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("channel_id", sa.String(length=64), nullable=False),
            sa.Column("title", sa.String(length=200), nullable=False),
            sa.Column("handle", sa.String(length=120), nullable=False, server_default=""),
            sa.Column("url", sa.String(length=500), nullable=False),
            sa.Column("thumbnail_url", sa.String(length=500), nullable=False, server_default=""),
            sa.Column("default_action", sa.String(length=40), nullable=False, server_default="summarize"),
            sa.Column("custom_prompt", sa.Text(), nullable=False, server_default=""),
            sa.Column("exclude_shorts", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("seen_video_ids", sa.JSON(), nullable=False),
            sa.Column("pending_videos", sa.JSON(), nullable=False),
            sa.Column("last_checked_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("user_id", "channel_id", name="uq_youtube_channels_user_channel"),
        )
        op.create_index("ix_youtube_channels_user_id", "youtube_channels", ["user_id"])
        op.create_index("ix_youtube_channels_channel_id", "youtube_channels", ["channel_id"])

    if "saved_videos" in tables:
        sv_columns = {column["name"] for column in inspector.get_columns("saved_videos")}
        if "channel_id" not in sv_columns:
            op.add_column(
                "saved_videos",
                sa.Column("channel_id", sa.String(length=64), nullable=False, server_default=""),
            )
            op.create_index("ix_saved_videos_channel_id", "saved_videos", ["channel_id"])
        if "published_at" not in sv_columns:
            op.add_column(
                "saved_videos",
                sa.Column("published_at", sa.String(length=64), nullable=False, server_default=""),
            )
        if "is_unread" not in sv_columns:
            op.add_column(
                "saved_videos",
                sa.Column("is_unread", sa.Boolean(), nullable=False, server_default=sa.false()),
            )


def downgrade() -> None:
    raise RuntimeError("Downgrade destructif refusé; restaurez une sauvegarde complète de la base.")
