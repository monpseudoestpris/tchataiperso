"""Add finance_backtest_strategies table for personal Backtesting strategies.

Revision ID: 0039_add_finance_backtest_strategies
Revises: 0038_add_finance_saved_screeners
Create Date: 2026-11-28
"""

from alembic import op
import sqlalchemy as sa


revision = "0039_add_finance_backtest_strategies"
down_revision = "0038_add_finance_saved_screeners"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "finance_backtest_strategies" not in tables:
        op.create_table(
            "finance_backtest_strategies",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "user_id",
                sa.String(length=36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("name", sa.String(length=120), nullable=False),
            sa.Column("category", sa.String(length=80), nullable=False, server_default="Mes stratégies"),
            sa.Column("mode", sa.String(length=24), nullable=False, server_default="hybrid"),
            sa.Column("description", sa.String(length=500), nullable=False, server_default=""),
            sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("is_pinned", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("config_json", sa.JSON(), nullable=False),
            sa.Column("last_summary_json", sa.JSON(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_finance_backtest_strategies_user_id", "finance_backtest_strategies", ["user_id"], unique=False)
        op.create_index("ix_finance_backtest_strategies_category", "finance_backtest_strategies", ["category"], unique=False)


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "finance_backtest_strategies" in tables:
        op.drop_table("finance_backtest_strategies")
