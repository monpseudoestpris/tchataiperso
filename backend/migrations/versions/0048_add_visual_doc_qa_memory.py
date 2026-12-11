"""Add visual_document_qas table for per-document Q&A memory.

Revision ID: 0048_add_visual_doc_qa_memory
Revises: 0047_add_visual_doc_work_language
Create Date: 2026-12-10
"""

from alembic import op
import sqlalchemy as sa


revision = "0048_add_visual_doc_qa_memory"
down_revision = "0047_add_visual_doc_work_language"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())
    if "visual_document_qas" not in tables:
        op.create_table(
            "visual_document_qas",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "user_id",
                sa.String(length=36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "visual_doc_id",
                sa.String(length=36),
                sa.ForeignKey("visual_documents.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("question", sa.Text(), nullable=False),
            sa.Column("question_normalized", sa.Text(), nullable=False, server_default=""),
            sa.Column("answer", sa.Text(), nullable=False),
            sa.Column("model", sa.String(length=160), nullable=False, server_default=""),
            sa.Column("work_language", sa.String(length=16), nullable=False, server_default="fr"),
            sa.Column("hit_count", sa.Integer(), nullable=False, server_default="1"),
            sa.Column("is_pinned", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_visual_document_qas_user_id", "visual_document_qas", ["user_id"])
        op.create_index("ix_visual_document_qas_visual_doc_id", "visual_document_qas", ["visual_doc_id"])


def downgrade() -> None:
    raise RuntimeError("Downgrade destructif refusé; restaurez une sauvegarde complète de la base.")
