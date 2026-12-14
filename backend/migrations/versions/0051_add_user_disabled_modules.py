"""Add per-user disabled_modules JSON column on users table.

Revision ID: 0051_add_user_disabled_modules
Revises: 0050_add_flashback_learning_studio
Create Date: 2026-12-14
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0051_add_user_disabled_modules"
down_revision = "0050_add_flashback_learning_studio"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    columns = {col["name"] for col in inspector.get_columns("users")}
    if "disabled_modules" not in columns:
        op.add_column("users", sa.Column("disabled_modules", sa.JSON(), nullable=True))


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    columns = {col["name"] for col in inspector.get_columns("users")}
    if "disabled_modules" in columns:
        with op.batch_alter_table("users") as batch_op:
            batch_op.drop_column("disabled_modules")
