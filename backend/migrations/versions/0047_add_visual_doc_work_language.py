"""Add work_language column to visual_documents table.

Revision ID: 0047_add_visual_doc_work_language
Revises: 0046_add_conversation_pinned
Create Date: 2026-12-10
"""

from alembic import op
import sqlalchemy as sa


revision = "0047_add_visual_doc_work_language"
down_revision = "0046_add_conversation_pinned"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())
    if "visual_documents" in tables:
        existing_columns = {col["name"] for col in inspector.get_columns("visual_documents")}
        if "work_language" not in existing_columns:
            op.add_column(
                "visual_documents",
                sa.Column("work_language", sa.String(length=16), nullable=False, server_default="fr"),
            )


def downgrade() -> None:
    raise RuntimeError("Downgrade destructif refusé; restaurez une sauvegarde complète de la base.")
