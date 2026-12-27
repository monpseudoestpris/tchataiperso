"""Add quick_replies_json column to fb_chat_messages for Socrates opener quick replies.

Revision ID: 0060_add_chat_message_quick_replies
Revises: 0059_add_writing_studio
Create Date: 2026-12-26
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0060_add_chat_message_quick_replies"
down_revision = "0059_add_writing_studio"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table("fb_chat_messages"):
        return
    cols = {col["name"] for col in inspector.get_columns("fb_chat_messages")}
    if "quick_replies_json" not in cols:
        op.add_column("fb_chat_messages", sa.Column("quick_replies_json", sa.JSON(), nullable=True))


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table("fb_chat_messages"):
        return
    cols = {col["name"] for col in inspector.get_columns("fb_chat_messages")}
    if "quick_replies_json" in cols:
        op.drop_column("fb_chat_messages", "quick_replies_json")
