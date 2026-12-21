"""Add book_sheets, book_flashcards, and book_taste_profiles tables for the Book Sheets studio.

Revision ID: 0058_add_book_sheets
Revises: 0057_add_generated_sounds_metadata_json
Create Date: 2026-12-21
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0058_add_book_sheets"
down_revision = "0057_add_generated_sounds_metadata_json"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "book_sheets" not in tables:
        op.create_table(
            "book_sheets",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("title", sa.String(200), nullable=False),
            sa.Column("author", sa.String(160), nullable=False, server_default=""),
            sa.Column("publication_year", sa.String(32), nullable=False, server_default=""),
            sa.Column("genre", sa.String(120), nullable=False, server_default=""),
            sa.Column("literary_movement", sa.String(120), nullable=False, server_default=""),
            sa.Column("study_level", sa.String(24), nullable=False, server_default="lycee"),
            sa.Column("summary_mode", sa.String(16), nullable=False, server_default="pages"),
            sa.Column("summary_pages", sa.Integer(), nullable=False, server_default="3"),
            sa.Column("rating", sa.Integer(), nullable=True),
            sa.Column("summary_json", sa.JSON(), nullable=False),
            sa.Column("characters_json", sa.JSON(), nullable=False),
            sa.Column("places_json", sa.JSON(), nullable=False),
            sa.Column("plots_json", sa.JSON(), nullable=False),
            sa.Column("critiques_json", sa.JSON(), nullable=False),
            sa.Column("french_studies_json", sa.JSON(), nullable=False),
            sa.Column("quiz_json", sa.JSON(), nullable=False),
            sa.Column("sources_json", sa.JSON(), nullable=False),
            sa.Column("personal_notes", sa.Text(), nullable=False, server_default=""),
            sa.Column("quiz_best_score_pct", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("quiz_attempts_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_book_sheets_user_id", "book_sheets", ["user_id"])
        op.create_index("ix_book_sheets_created_at", "book_sheets", ["created_at"])
        op.create_index("ix_book_sheets_updated_at", "book_sheets", ["updated_at"])

    if "book_flashcards" not in tables:
        op.create_table(
            "book_flashcards",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column(
                "book_sheet_id",
                sa.String(36),
                sa.ForeignKey("book_sheets.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("category", sa.String(48), nullable=False, server_default="general"),
            sa.Column("front", sa.Text(), nullable=False),
            sa.Column("back", sa.Text(), nullable=False),
            sa.Column("hint", sa.Text(), nullable=False, server_default=""),
            sa.Column("ease_factor", sa.Float(), nullable=False, server_default="2.5"),
            sa.Column("interval_days", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("repetitions", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("last_reviewed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("next_review_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_book_flashcards_user_id", "book_flashcards", ["user_id"])
        op.create_index("ix_book_flashcards_book_sheet_id", "book_flashcards", ["book_sheet_id"])
        op.create_index("ix_book_flashcards_next_review_at", "book_flashcards", ["next_review_at"])

    if "book_taste_profiles" not in tables:
        op.create_table(
            "book_taste_profiles",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("genres_json", sa.JSON(), nullable=False),
            sa.Column("moods_json", sa.JSON(), nullable=False),
            sa.Column("favorite_books_json", sa.JSON(), nullable=False),
            sa.Column("favorite_authors_json", sa.JSON(), nullable=False),
            sa.Column("dislikes", sa.Text(), nullable=False, server_default=""),
            sa.Column("preferred_length", sa.String(24), nullable=False, server_default="any"),
            sa.Column("wishlist_json", sa.JSON(), nullable=False),
            sa.Column("last_recommendations_json", sa.JSON(), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("user_id", name="uq_book_taste_profiles_user"),
        )
        op.create_index("ix_book_taste_profiles_user_id", "book_taste_profiles", ["user_id"])


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())
    if "book_taste_profiles" in tables:
        op.drop_table("book_taste_profiles")
    if "book_flashcards" in tables:
        op.drop_table("book_flashcards")
    if "book_sheets" in tables:
        op.drop_table("book_sheets")
