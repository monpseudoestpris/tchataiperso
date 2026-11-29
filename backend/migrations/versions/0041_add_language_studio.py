"""Add Language Studio tables (ADR-0014).

Revision ID: 0041_add_language_studio
Revises: 0040_add_courses_studio
Create Date: 2026-11-29
"""

from alembic import op
import sqlalchemy as sa


revision = "0041_add_language_studio"
down_revision = "0040_add_courses_studio"
branch_labels = None
depends_on = None


def _user_fk() -> sa.Column:
    return sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)


def _profile_fk() -> sa.Column:
    return sa.Column(
        "profile_id", sa.String(length=36), sa.ForeignKey("language_profiles.id", ondelete="CASCADE"), nullable=False
    )


def upgrade() -> None:
    bind = op.get_bind()
    tables = set(sa.inspect(bind).get_table_names())

    if "language_profiles" not in tables:
        op.create_table(
            "language_profiles",
            sa.Column("id", sa.String(length=36), primary_key=True),
            _user_fk(),
            sa.Column("language", sa.String(length=8), nullable=False),
            sa.Column("variant", sa.String(length=16), nullable=False),
            sa.Column("level", sa.String(length=4), nullable=False, server_default="A1"),
            sa.Column("daily_goal_xp", sa.Integer(), nullable=False, server_default="30"),
            sa.Column("xp_total", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("xp_today", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("streak_days", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("last_active_on", sa.String(length=10), nullable=False, server_default=""),
            sa.Column("gamification_json", sa.JSON(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("user_id", "language", name="uq_language_profiles_user_language"),
        )
        op.create_index("ix_language_profiles_user_id", "language_profiles", ["user_id"])

    if "language_lessons" not in tables:
        op.create_table(
            "language_lessons",
            sa.Column("id", sa.String(length=36), primary_key=True),
            _user_fk(),
            _profile_fk(),
            sa.Column("kind", sa.String(length=20), nullable=False, server_default="vocab"),
            sa.Column("theme_id", sa.String(length=40), nullable=False, server_default=""),
            sa.Column("theme_label", sa.String(length=160), nullable=False, server_default=""),
            sa.Column("level", sa.String(length=4), nullable=False, server_default="A1"),
            sa.Column("title", sa.String(length=255), nullable=False, server_default=""),
            sa.Column("content_json", sa.JSON(), nullable=False),
            sa.Column("best_score_pct", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_language_lessons_user_id", "language_lessons", ["user_id"])
        op.create_index("ix_language_lessons_profile_id", "language_lessons", ["profile_id"])
        op.create_index("ix_language_lessons_created_at", "language_lessons", ["created_at"])

    if "language_cards" not in tables:
        op.create_table(
            "language_cards",
            sa.Column("id", sa.String(length=36), primary_key=True),
            _user_fk(),
            _profile_fk(),
            sa.Column(
                "lesson_id", sa.String(length=36), sa.ForeignKey("language_lessons.id", ondelete="SET NULL"), nullable=True
            ),
            sa.Column("term", sa.Text(), nullable=False),
            sa.Column("term_norm", sa.String(length=255), nullable=False),
            sa.Column("translation", sa.Text(), nullable=False),
            sa.Column("transliteration", sa.Text(), nullable=False, server_default=""),
            sa.Column("example", sa.Text(), nullable=False, server_default=""),
            sa.Column("example_translation", sa.Text(), nullable=False, server_default=""),
            sa.Column("emoji", sa.String(length=16), nullable=False, server_default=""),
            sa.Column("theme_id", sa.String(length=40), nullable=False, server_default=""),
            sa.Column("source_kind", sa.String(length=30), nullable=False, server_default="lesson"),
            sa.Column("ease_factor", sa.Float(), nullable=False, server_default="2.5"),
            sa.Column("interval_days", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("repetitions", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("next_review_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("last_reviewed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("profile_id", "term_norm", name="uq_language_cards_profile_term"),
        )
        op.create_index("ix_language_cards_user_id", "language_cards", ["user_id"])
        op.create_index("ix_language_cards_profile_id", "language_cards", ["profile_id"])
        op.create_index("ix_language_cards_next_review_at", "language_cards", ["next_review_at"])

    if "language_conversations" not in tables:
        op.create_table(
            "language_conversations",
            sa.Column("id", sa.String(length=36), primary_key=True),
            _user_fk(),
            _profile_fk(),
            sa.Column("scenario_id", sa.String(length=40), nullable=False, server_default="custom"),
            sa.Column("title", sa.String(length=255), nullable=False, server_default=""),
            sa.Column("custom_brief", sa.Text(), nullable=False, server_default=""),
            sa.Column("level", sa.String(length=4), nullable=False, server_default="A1"),
            sa.Column("voice", sa.String(length=40), nullable=False, server_default="Kore"),
            sa.Column("status", sa.String(length=20), nullable=False, server_default="active"),
            sa.Column("messages_json", sa.JSON(), nullable=False),
            sa.Column("objectives_json", sa.JSON(), nullable=False),
            sa.Column("report_json", sa.JSON(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_language_conversations_user_id", "language_conversations", ["user_id"])
        op.create_index("ix_language_conversations_profile_id", "language_conversations", ["profile_id"])
        op.create_index("ix_language_conversations_created_at", "language_conversations", ["created_at"])


def downgrade() -> None:
    bind = op.get_bind()
    tables = set(sa.inspect(bind).get_table_names())
    for table in ("language_conversations", "language_cards", "language_lessons", "language_profiles"):
        if table in tables:
            op.drop_table(table)
