"""Add presentations and presentation_slides tables for NotebookLM-style Presentation Studio.

Revision ID: 0034_add_presentations_studio
Revises: 0033_add_api_key_overrides
Create Date: 2026-11-25
"""

from alembic import op
import sqlalchemy as sa


revision = "0034_add_presentations_studio"
down_revision = "0033_add_api_key_overrides"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "presentations" not in tables:
        op.create_table(
            "presentations",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "user_id",
                sa.String(length=36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("title", sa.String(length=240), nullable=False, server_default="Nouvelle présentation"),
            sa.Column("subtitle", sa.String(length=300), nullable=False, server_default=""),
            sa.Column("prompt", sa.Text(), nullable=False, server_default=""),
            sa.Column("render_mode", sa.String(length=24), nullable=False, server_default="visual_deck"),
            sa.Column("deck_format", sa.String(length=24), nullable=False, server_default="presenter"),
            sa.Column("length_preset", sa.String(length=20), nullable=False, server_default="standard"),
            sa.Column("style_preset", sa.String(length=40), nullable=False, server_default="notebook_editorial"),
            sa.Column("custom_style", sa.Text(), nullable=False, server_default=""),
            sa.Column("language", sa.String(length=32), nullable=False, server_default="fr"),
            sa.Column("text_model", sa.String(length=160), nullable=False, server_default=""),
            sa.Column(
                "image_model",
                sa.String(length=160),
                nullable=False,
                server_default="google/gemini-3-pro-image",
            ),
            sa.Column("status", sa.String(length=24), nullable=False, server_default="draft_plan"),
            sa.Column("error_message", sa.Text(), nullable=False, server_default=""),
            sa.Column("visual_bible", sa.JSON(), nullable=False),
            sa.Column("sources_meta", sa.JSON(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_presentations_user_id", "presentations", ["user_id"])

    if "presentation_slides" not in tables:
        op.create_table(
            "presentation_slides",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "presentation_id",
                sa.String(length=36),
                sa.ForeignKey("presentations.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("position", sa.Integer(), nullable=False),
            sa.Column("slide_type", sa.String(length=32), nullable=False, server_default="bullets"),
            sa.Column("title", sa.String(length=240), nullable=False, server_default=""),
            sa.Column("subtitle", sa.String(length=280), nullable=False, server_default=""),
            sa.Column("category", sa.String(length=80), nullable=False, server_default=""),
            sa.Column("content_json", sa.JSON(), nullable=False),
            sa.Column("speaker_notes", sa.Text(), nullable=False, server_default=""),
            sa.Column("image_prompt", sa.Text(), nullable=False, server_default=""),
            sa.Column(
                "generated_image_id",
                sa.String(length=36),
                sa.ForeignKey("generated_images.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("image_status", sa.String(length=24), nullable=False, server_default="pending"),
            sa.Column("image_error", sa.Text(), nullable=False, server_default=""),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("presentation_id", "position", name="uq_presentation_slides_pos"),
        )
        op.create_index("ix_presentation_slides_presentation_id", "presentation_slides", ["presentation_id"])
        op.create_index("ix_presentation_slides_generated_image_id", "presentation_slides", ["generated_image_id"])


def downgrade() -> None:
    raise RuntimeError("Downgrade destructif refusé; restaurez une sauvegarde complète de la base.")
