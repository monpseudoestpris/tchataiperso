"""Add finance_saved_screeners table for personal Screener filters.

Revision ID: 0038_add_finance_saved_screeners
Revises: 0037_add_jarvis_personal_actions
Create Date: 2026-11-28
"""

from alembic import op
import sqlalchemy as sa


revision = "0038_add_finance_saved_screeners"
down_revision = "0037_add_jarvis_personal_actions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "finance_saved_screeners" not in tables:
        op.create_table(
            "finance_saved_screeners",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "user_id",
                sa.String(length=36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("seed_key", sa.String(length=80), nullable=True),
            sa.Column("name", sa.String(length=120), nullable=False),
            sa.Column("category", sa.String(length=80), nullable=False, server_default="Mes stratégies"),
            sa.Column("description", sa.String(length=500), nullable=False, server_default=""),
            sa.Column("rationale", sa.Text(), nullable=False, server_default=""),
            sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("is_pinned", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("config_json", sa.JSON(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("user_id", "seed_key", name="uq_finance_saved_screeners_user_seed"),
        )
        op.create_index("ix_finance_saved_screeners_user_id", "finance_saved_screeners", ["user_id"], unique=False)
        op.create_index("ix_finance_saved_screeners_category", "finance_saved_screeners", ["category"], unique=False)


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "finance_saved_screeners" in tables:
        op.drop_table("finance_saved_screeners")
