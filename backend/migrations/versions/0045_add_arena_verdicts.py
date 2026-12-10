"""Add arena_verdicts table for multi-verdict history per Reasoning Arena debate.

Revision ID: 0045_add_arena_verdicts
Revises: 0044_add_reasoning_arena
Create Date: 2026-12-09
"""

from alembic import op
import sqlalchemy as sa


revision = "0045_add_arena_verdicts"
down_revision = "0044_add_reasoning_arena"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    existing = set(sa.inspect(bind).get_table_names())

    if "arena_verdicts" not in existing:
        op.create_table(
            "arena_verdicts",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("debate_id", sa.String(36), sa.ForeignKey("arena_debates.id", ondelete="CASCADE"), nullable=False),
            sa.Column("verdict_index", sa.Integer(), nullable=False, server_default="1"),
            sa.Column("round_number", sa.Integer(), nullable=False, server_default="1"),
            sa.Column("model", sa.String(160), nullable=False, server_default=""),
            sa.Column("reasoning_effort", sa.String(20), nullable=False, server_default="high"),
            sa.Column("thinking", sa.Text(), nullable=False, server_default=""),
            sa.Column("content", sa.Text(), nullable=False, server_default=""),
            sa.Column("duration_ms", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_arena_verdicts_user_id", "arena_verdicts", ["user_id"])
        op.create_index("ix_arena_verdicts_debate_id", "arena_verdicts", ["debate_id"])
        op.create_index("ix_arena_verdicts_debate_index", "arena_verdicts", ["debate_id", "verdict_index"])


def downgrade() -> None:
    bind = op.get_bind()
    existing = set(sa.inspect(bind).get_table_names())
    if "arena_verdicts" in existing:
        op.drop_table("arena_verdicts")
