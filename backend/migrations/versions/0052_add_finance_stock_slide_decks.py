"""Add finance_stock_slide_decks table for Finance Nano Banana 3 visual summary decks.

Revision ID: 0052_add_finance_stock_slide_decks
Revises: 0051_add_user_disabled_modules
Create Date: 2026-12-14
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0052_add_finance_stock_slide_decks"
down_revision = "0051_add_user_disabled_modules"
branch_labels = None
depends_on = None

TABLE_NAME = "finance_stock_slide_decks"
COMPOSITE_INDEX = "ix_finance_stock_slide_decks_user_symbol_created"


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if TABLE_NAME not in inspector.get_table_names():
        op.create_table(
            TABLE_NAME,
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "user_id",
                sa.String(length=36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("symbol", sa.String(length=32), nullable=False),
            sa.Column("company_name", sa.String(length=200), nullable=False, server_default=""),
            sa.Column("slide_count", sa.Integer(), nullable=False, server_default="2"),
            sa.Column("style_preset", sa.String(length=40), nullable=False, server_default="sketchnote_fun"),
            sa.Column("include_web_search", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("status", sa.String(length=24), nullable=False, server_default="ready"),
            sa.Column("text_model", sa.String(length=120), nullable=False, server_default=""),
            sa.Column("image_model", sa.String(length=120), nullable=False, server_default=""),
            sa.Column("data_snapshot_json", sa.JSON(), nullable=False),
            sa.Column("slides_json", sa.JSON(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_finance_stock_slide_decks_user_id", TABLE_NAME, ["user_id"])
        op.create_index("ix_finance_stock_slide_decks_symbol", TABLE_NAME, ["symbol"])
        op.create_index(COMPOSITE_INDEX, TABLE_NAME, ["user_id", "symbol", "created_at"])


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if TABLE_NAME in inspector.get_table_names():
        existing_indexes = {idx["name"] for idx in inspector.get_indexes(TABLE_NAME)}
        for idx_name in (
            COMPOSITE_INDEX,
            "ix_finance_stock_slide_decks_symbol",
            "ix_finance_stock_slide_decks_user_id",
        ):
            if idx_name in existing_indexes:
                op.drop_index(idx_name, table_name=TABLE_NAME)
        op.drop_table(TABLE_NAME)
