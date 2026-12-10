"""Add design_config JSON column to blogs.

Revision ID: 0043_add_blog_design_config
Revises: 0042_add_code_studio
Create Date: 2026-12-03
"""

from alembic import op
import sqlalchemy as sa


revision = "0043_add_blog_design_config"
down_revision = "0042_add_code_studio"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    columns = {col["name"] for col in sa.inspect(bind).get_columns("blogs")}
    if "design_config" not in columns:
        op.add_column(
            "blogs",
            sa.Column("design_config", sa.JSON(), nullable=False, server_default="{}"),
        )


def downgrade() -> None:
    bind = op.get_bind()
    columns = {col["name"] for col in sa.inspect(bind).get_columns("blogs")}
    if "design_config" in columns:
        with op.batch_alter_table("blogs") as batch_op:
            batch_op.drop_column("design_config")
