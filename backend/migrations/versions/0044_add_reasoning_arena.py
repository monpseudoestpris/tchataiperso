"""Add Reasoning Arena tables (arena_panels, arena_debates, arena_turns).

Revision ID: 0044_add_reasoning_arena
Revises: 0043_add_blog_design_config
Create Date: 2026-12-05
"""

from alembic import op
import sqlalchemy as sa


revision = "0044_add_reasoning_arena"
down_revision = "0043_add_blog_design_config"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    existing = set(sa.inspect(bind).get_table_names())

    if "arena_panels" not in existing:
        op.create_table(
            "arena_panels",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("name", sa.String(120), nullable=False),
            sa.Column("description", sa.String(300), nullable=False, server_default=""),
            sa.Column("preset_kind", sa.String(32), nullable=False, server_default="custom"),
            sa.Column("seats_json", sa.JSON(), nullable=False, server_default="[]"),
            sa.Column("judge_model", sa.String(160), nullable=False, server_default=""),
            sa.Column("default_rounds", sa.Integer(), nullable=False, server_default="2"),
            sa.Column("default_reasoning_effort", sa.String(20), nullable=False, server_default="medium"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_arena_panels_user_id", "arena_panels", ["user_id"])
        op.create_index("ix_arena_panels_user_updated", "arena_panels", ["user_id", "updated_at"])

    if "arena_debates" not in existing:
        op.create_table(
            "arena_debates",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("title", sa.String(200), nullable=False, server_default=""),
            sa.Column("topic", sa.Text(), nullable=False, server_default=""),
            sa.Column("context_code", sa.Text(), nullable=False, server_default=""),
            sa.Column("attachments_json", sa.JSON(), nullable=False, server_default="[]"),
            sa.Column("preset_kind", sa.String(32), nullable=False, server_default="algorithm"),
            sa.Column("seats_json", sa.JSON(), nullable=False, server_default="[]"),
            sa.Column("judge_model", sa.String(160), nullable=False, server_default=""),
            sa.Column("default_reasoning_effort", sa.String(20), nullable=False, server_default="medium"),
            sa.Column("target_rounds", sa.Integer(), nullable=False, server_default="2"),
            sa.Column("step_by_step", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("web_search_enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("web_sources_json", sa.JSON(), nullable=False, server_default="[]"),
            sa.Column("current_round", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("status", sa.String(24), nullable=False, server_default="draft"),
            sa.Column("verdict_content", sa.Text(), nullable=False, server_default=""),
            sa.Column("verdict_thinking", sa.Text(), nullable=False, server_default=""),
            sa.Column("verdict_model", sa.String(160), nullable=False, server_default=""),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_arena_debates_user_id", "arena_debates", ["user_id"])
        op.create_index("ix_arena_debates_user_updated", "arena_debates", ["user_id", "updated_at"])

    if "arena_turns" not in existing:
        op.create_table(
            "arena_turns",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("debate_id", sa.String(36), sa.ForeignKey("arena_debates.id", ondelete="CASCADE"), nullable=False),
            sa.Column("round_number", sa.Integer(), nullable=False, server_default="1"),
            sa.Column("seat_id", sa.String(64), nullable=False, server_default=""),
            sa.Column("seat_index", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("seat_label", sa.String(120), nullable=False, server_default=""),
            sa.Column("model", sa.String(160), nullable=False, server_default=""),
            sa.Column("posture", sa.String(40), nullable=False, server_default="neutral"),
            sa.Column("reasoning_effort", sa.String(20), nullable=False, server_default="medium"),
            sa.Column("user_directive", sa.Text(), nullable=False, server_default=""),
            sa.Column("thinking", sa.Text(), nullable=False, server_default=""),
            sa.Column("content", sa.Text(), nullable=False, server_default=""),
            sa.Column("stance_badge", sa.String(24), nullable=False, server_default="initial"),
            sa.Column("duration_ms", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("error_message", sa.Text(), nullable=False, server_default=""),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_arena_turns_user_id", "arena_turns", ["user_id"])
        op.create_index("ix_arena_turns_debate_id", "arena_turns", ["debate_id"])
        op.create_index("ix_arena_turns_debate_round_seat", "arena_turns", ["debate_id", "round_number", "seat_index"])


def downgrade() -> None:
    bind = op.get_bind()
    existing = set(sa.inspect(bind).get_table_names())
    if "arena_turns" in existing:
        op.drop_table("arena_turns")
    if "arena_debates" in existing:
        op.drop_table("arena_debates")
    if "arena_panels" in existing:
        op.drop_table("arena_panels")
