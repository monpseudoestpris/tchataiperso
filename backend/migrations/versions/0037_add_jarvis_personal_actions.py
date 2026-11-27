"""Add jarvis_notes, jarvis_reminders, and jarvis_webhooks tables.

Revision ID: 0037_add_jarvis_personal_actions
Revises: 0036_add_youtube_channels
Create Date: 2026-11-27
"""

from alembic import op
import sqlalchemy as sa


revision = "0037_add_jarvis_personal_actions"
down_revision = "0036_add_youtube_channels"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "jarvis_notes" not in tables:
        op.create_table(
            "jarvis_notes",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "user_id",
                sa.String(length=36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("title", sa.String(length=200), nullable=False, server_default=""),
            sa.Column("content", sa.Text(), nullable=False, server_default=""),
            sa.Column("tags", sa.JSON(), nullable=False),
            sa.Column("pinned", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_jarvis_notes_user_id", "jarvis_notes", ["user_id"], unique=False)

    if "jarvis_reminders" not in tables:
        op.create_table(
            "jarvis_reminders",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "user_id",
                sa.String(length=36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("title", sa.String(length=240), nullable=False),
            sa.Column("due_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("status", sa.String(length=24), nullable=False, server_default="pending"),
            sa.Column("fired_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_jarvis_reminders_user_id", "jarvis_reminders", ["user_id"], unique=False)
        op.create_index("ix_jarvis_reminders_due_at", "jarvis_reminders", ["due_at"], unique=False)
        op.create_index("ix_jarvis_reminders_status", "jarvis_reminders", ["status"], unique=False)

    if "jarvis_webhooks" not in tables:
        op.create_table(
            "jarvis_webhooks",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "user_id",
                sa.String(length=36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("slug", sa.String(length=64), nullable=False),
            sa.Column("label", sa.String(length=160), nullable=False),
            sa.Column("target_url", sa.String(length=600), nullable=False),
            sa.Column("http_method", sa.String(length=10), nullable=False, server_default="POST"),
            sa.Column("secret_header_name", sa.String(length=80), nullable=False, server_default=""),
            sa.Column("secret_header_value", sa.String(length=400), nullable=False, server_default=""),
            sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("last_triggered_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("last_status_code", sa.Integer(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("user_id", "slug", name="uq_jarvis_webhooks_user_slug"),
        )
        op.create_index("ix_jarvis_webhooks_user_id", "jarvis_webhooks", ["user_id"], unique=False)
        op.create_index("ix_jarvis_webhooks_slug", "jarvis_webhooks", ["slug"], unique=False)


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "jarvis_webhooks" in tables:
        op.drop_table("jarvis_webhooks")
    if "jarvis_reminders" in tables:
        op.drop_table("jarvis_reminders")
    if "jarvis_notes" in tables:
        op.drop_table("jarvis_notes")
