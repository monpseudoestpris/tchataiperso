"""Add is_pinned column on conversations for pinning chats to the top of the sidebar.

Revision ID: 0046_add_conversation_pinned
Revises: 0045_add_arena_verdicts
Create Date: 2026-12-09
"""

from alembic import op
import sqlalchemy as sa


revision = "0046_add_conversation_pinned"
down_revision = "0045_add_arena_verdicts"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if "conversations" not in set(inspector.get_table_names()):
        return

    columns = {col["name"] for col in inspector.get_columns("conversations")}
    if "is_pinned" not in columns:
        op.add_column(
            "conversations",
            sa.Column("is_pinned", sa.Boolean(), nullable=False, server_default=sa.false()),
        )

    indexes = {idx["name"] for idx in inspector.get_indexes("conversations")}
    if "ix_conversations_user_pinned_updated" not in indexes:
        op.create_index(
            "ix_conversations_user_pinned_updated",
            "conversations",
            ["user_id", "is_pinned", "updated_at"],
        )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if "conversations" not in set(inspector.get_table_names()):
        return

    indexes = {idx["name"] for idx in inspector.get_indexes("conversations")}
    if "ix_conversations_user_pinned_updated" in indexes:
        op.drop_index("ix_conversations_user_pinned_updated", table_name="conversations")

    columns = {col["name"] for col in inspector.get_columns("conversations")}
    if "is_pinned" in columns:
        op.drop_column("conversations", "is_pinned")
