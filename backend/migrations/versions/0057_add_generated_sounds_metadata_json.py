"""Add metadata_json column to generated_sounds for Google Vertex AI / Lyria / Voice metadata.

Revision ID: 0057_add_generated_sounds_metadata_json
Revises: 0056_add_fb_oscours_sessions
Create Date: 2026-12-16
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0057_add_generated_sounds_metadata_json"
down_revision = "0056_add_fb_oscours_sessions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if "generated_sounds" in inspector.get_table_names():
        existing = {col["name"] for col in inspector.get_columns("generated_sounds")}
        if "metadata_json" not in existing:
            op.add_column(
                "generated_sounds",
                sa.Column("metadata_json", sa.Text(), nullable=True),
            )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if "generated_sounds" in inspector.get_table_names():
        existing = {col["name"] for col in inspector.get_columns("generated_sounds")}
        if "metadata_json" in existing:
            op.drop_column("generated_sounds", "metadata_json")
