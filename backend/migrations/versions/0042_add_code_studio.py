"""Add Code Studio tables (ADR-0015).

Revision ID: 0042_add_code_studio
Revises: 0041_add_language_studio
Create Date: 2026-11-29
"""

from alembic import op
import sqlalchemy as sa


revision = "0042_add_code_studio"
down_revision = "0041_add_language_studio"
branch_labels = None
depends_on = None


def _user_fk() -> sa.Column:
    return sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)


def _profile_fk() -> sa.Column:
    return sa.Column(
        "profile_id", sa.String(length=36), sa.ForeignKey("code_profiles.id", ondelete="CASCADE"), nullable=False
    )


def upgrade() -> None:
    bind = op.get_bind()
    tables = set(sa.inspect(bind).get_table_names())

    if "code_profiles" not in tables:
        op.create_table(
            "code_profiles",
            sa.Column("id", sa.String(length=36), primary_key=True),
            _user_fk(),
            sa.Column("tech_id", sa.String(length=48), nullable=False),
            sa.Column("tech_label", sa.String(length=120), nullable=False),
            sa.Column("editor_lang", sa.String(length=32), nullable=False, server_default="python"),
            sa.Column("bridge_tech", sa.String(length=80), nullable=False, server_default=""),
            sa.Column("level", sa.String(length=4), nullable=False, server_default="L1"),
            sa.Column("daily_goal_xp", sa.Integer(), nullable=False, server_default="40"),
            sa.Column("xp_total", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("xp_today", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("streak_days", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("last_active_on", sa.String(length=10), nullable=False, server_default=""),
            sa.Column("gamification_json", sa.JSON(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("user_id", "tech_id", name="uq_code_profiles_user_tech"),
        )
        op.create_index("ix_code_profiles_user_id", "code_profiles", ["user_id"])

    if "code_exercises" not in tables:
        op.create_table(
            "code_exercises",
            sa.Column("id", sa.String(length=36), primary_key=True),
            _user_fk(),
            _profile_fk(),
            sa.Column("kind", sa.String(length=20), nullable=False, server_default="write"),
            sa.Column("theme_label", sa.String(length=160), nullable=False, server_default=""),
            sa.Column("level", sa.String(length=4), nullable=False, server_default="L1"),
            sa.Column("title", sa.String(length=255), nullable=False, server_default=""),
            sa.Column("prompt_md", sa.Text(), nullable=False, server_default=""),
            sa.Column("starter_code", sa.Text(), nullable=False, server_default=""),
            sa.Column("draft_code", sa.Text(), nullable=False, server_default=""),
            sa.Column("solution_code", sa.Text(), nullable=False, server_default=""),
            sa.Column("hints_json", sa.JSON(), nullable=False),
            sa.Column("tests_json", sa.JSON(), nullable=False),
            sa.Column("concepts_json", sa.JSON(), nullable=False),
            sa.Column("coach_messages_json", sa.JSON(), nullable=False),
            sa.Column("status", sa.String(length=20), nullable=False, server_default="todo"),
            sa.Column("best_score_pct", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("attempts_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_code_exercises_user_id", "code_exercises", ["user_id"])
        op.create_index("ix_code_exercises_profile_id", "code_exercises", ["profile_id"])
        op.create_index("ix_code_exercises_created_at", "code_exercises", ["created_at"])

    if "code_submissions" not in tables:
        op.create_table(
            "code_submissions",
            sa.Column("id", sa.String(length=36), primary_key=True),
            _user_fk(),
            sa.Column(
                "exercise_id",
                sa.String(length=36),
                sa.ForeignKey("code_exercises.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("code", sa.Text(), nullable=False, server_default=""),
            sa.Column("verdict", sa.String(length=24), nullable=False, server_default="needs_work"),
            sa.Column("score_pct", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("review_json", sa.JSON(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_code_submissions_user_id", "code_submissions", ["user_id"])
        op.create_index("ix_code_submissions_exercise_id", "code_submissions", ["exercise_id"])
        op.create_index("ix_code_submissions_created_at", "code_submissions", ["created_at"])

    if "code_cards" not in tables:
        op.create_table(
            "code_cards",
            sa.Column("id", sa.String(length=36), primary_key=True),
            _user_fk(),
            _profile_fk(),
            sa.Column(
                "exercise_id",
                sa.String(length=36),
                sa.ForeignKey("code_exercises.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("front", sa.Text(), nullable=False),
            sa.Column("concept_norm", sa.String(length=255), nullable=False),
            sa.Column("back", sa.Text(), nullable=False),
            sa.Column("code_snippet", sa.Text(), nullable=False, server_default=""),
            sa.Column("theme_label", sa.String(length=160), nullable=False, server_default=""),
            sa.Column("ease_factor", sa.Float(), nullable=False, server_default="2.5"),
            sa.Column("interval_days", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("repetitions", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("next_review_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("last_reviewed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("profile_id", "concept_norm", name="uq_code_cards_profile_concept"),
        )
        op.create_index("ix_code_cards_user_id", "code_cards", ["user_id"])
        op.create_index("ix_code_cards_profile_id", "code_cards", ["profile_id"])
        op.create_index("ix_code_cards_next_review_at", "code_cards", ["next_review_at"])

    if "code_lessons" not in tables:
        op.create_table(
            "code_lessons",
            sa.Column("id", sa.String(length=36), primary_key=True),
            _user_fk(),
            _profile_fk(),
            sa.Column("kind", sa.String(length=20), nullable=False, server_default="lesson"),
            sa.Column("theme_label", sa.String(length=160), nullable=False, server_default=""),
            sa.Column("level", sa.String(length=4), nullable=False, server_default="L1"),
            sa.Column("title", sa.String(length=255), nullable=False, server_default=""),
            sa.Column("content_json", sa.JSON(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_code_lessons_user_id", "code_lessons", ["user_id"])
        op.create_index("ix_code_lessons_profile_id", "code_lessons", ["profile_id"])
        op.create_index("ix_code_lessons_created_at", "code_lessons", ["created_at"])


def downgrade() -> None:
    bind = op.get_bind()
    tables = set(sa.inspect(bind).get_table_names())
    for table in ("code_lessons", "code_cards", "code_submissions", "code_exercises", "code_profiles"):
        if table in tables:
            op.drop_table(table)
