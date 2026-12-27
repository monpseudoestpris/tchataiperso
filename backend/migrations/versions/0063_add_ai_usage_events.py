"""Add ai_usage_events table for admin AI call telemetry and cost estimation.

Revision ID: 0063_add_ai_usage_events
Revises: 0062_add_theme_synthesis_tf
Create Date: 2026-12-27
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0063_add_ai_usage_events"
down_revision = "0062_add_theme_synthesis_tf"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if inspector.has_table("ai_usage_events"):
        return

    op.create_table(
        "ai_usage_events",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("day", sa.String(length=10), nullable=False),
        sa.Column(
            "user_id",
            sa.String(length=36),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("component", sa.String(length=64), nullable=False, server_default="other"),
        sa.Column("operation", sa.String(length=120), nullable=False, server_default=""),
        sa.Column("provider", sa.String(length=40), nullable=False, server_default="unknown"),
        sa.Column("call_kind", sa.String(length=24), nullable=False, server_default="llm"),
        sa.Column("model", sa.String(length=140), nullable=False, server_default=""),
        sa.Column("ai_tier", sa.String(length=16), nullable=False, server_default="standard"),
        sa.Column("input_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("output_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("thinking_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("cached_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("unit_count", sa.Float(), nullable=False, server_default="1.0"),
        sa.Column("estimated_cost_usd", sa.Float(), nullable=False, server_default="0.0"),
        sa.Column("pricing_source", sa.String(length=24), nullable=False, server_default="catalog"),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="ok"),
        sa.Column("http_status", sa.Integer(), nullable=True),
        sa.Column("latency_ms", sa.Integer(), nullable=False, server_default="0"),
    )
    op.create_index("ix_ai_usage_events_day", "ai_usage_events", ["day"])
    op.create_index("ix_ai_usage_events_user_id", "ai_usage_events", ["user_id"])
    op.create_index("ix_ai_usage_events_component", "ai_usage_events", ["component"])
    op.create_index("ix_ai_usage_events_provider", "ai_usage_events", ["provider"])
    op.create_index("ix_ai_usage_events_call_kind", "ai_usage_events", ["call_kind"])
    op.create_index("ix_ai_usage_events_model", "ai_usage_events", ["model"])
    op.create_index("ix_ai_usage_day_component", "ai_usage_events", ["day", "component"])
    op.create_index("ix_ai_usage_day_model", "ai_usage_events", ["day", "model"])
    op.create_index("ix_ai_usage_created_at", "ai_usage_events", ["created_at"])


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table("ai_usage_events"):
        return
    op.drop_table("ai_usage_events")
