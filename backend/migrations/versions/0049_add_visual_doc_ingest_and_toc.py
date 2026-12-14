"""Add ingest status/progress, vision_mode and toc_index columns to visual_documents.

Revision ID: 0049_add_visual_doc_ingest_and_toc
Revises: 0048_add_visual_doc_qa_memory
Create Date: 2026-12-12
"""

from alembic import op
import sqlalchemy as sa


revision = "0049_add_visual_doc_ingest_and_toc"
down_revision = "0048_add_visual_doc_qa_memory"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if "visual_documents" not in set(inspector.get_table_names()):
        return

    existing_cols = {col["name"] for col in inspector.get_columns("visual_documents")}
    if "ingest_status" not in existing_cols:
        op.add_column(
            "visual_documents",
            sa.Column("ingest_status", sa.String(length=24), nullable=False, server_default="ready"),
        )
    if "ingest_stage" not in existing_cols:
        op.add_column(
            "visual_documents",
            sa.Column("ingest_stage", sa.String(length=32), nullable=False, server_default=""),
        )
    if "ingest_done" not in existing_cols:
        op.add_column(
            "visual_documents",
            sa.Column("ingest_done", sa.Integer(), nullable=False, server_default="0"),
        )
    if "ingest_total" not in existing_cols:
        op.add_column(
            "visual_documents",
            sa.Column("ingest_total", sa.Integer(), nullable=False, server_default="0"),
        )
    if "ingest_error" not in existing_cols:
        op.add_column(
            "visual_documents",
            sa.Column("ingest_error", sa.Text(), nullable=False, server_default=""),
        )
    if "vision_mode" not in existing_cols:
        op.add_column(
            "visual_documents",
            sa.Column("vision_mode", sa.String(length=16), nullable=False, server_default="smart"),
        )
    if "toc_index" not in existing_cols:
        op.add_column(
            "visual_documents",
            sa.Column("toc_index", sa.JSON(), nullable=False, server_default="[]"),
        )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if "visual_documents" not in set(inspector.get_table_names()):
        return

    existing_cols = {col["name"] for col in inspector.get_columns("visual_documents")}
    target_cols = (
        "toc_index",
        "vision_mode",
        "ingest_error",
        "ingest_total",
        "ingest_done",
        "ingest_stage",
        "ingest_status",
    )
    to_drop = [col for col in target_cols if col in existing_cols]
    if not to_drop:
        return
    with op.batch_alter_table("visual_documents") as batch_op:
        for col in to_drop:
            batch_op.drop_column(col)
