"""Add dynamic_components and dynamic_component_runs tables (Mes Composants Studio, ADR-0009).

Revision ID: 0035_add_dynamic_components
Revises: 0034_add_presentations_studio
Create Date: 2026-11-26
"""

from alembic import op
import sqlalchemy as sa


revision = "0035_add_dynamic_components"
down_revision = "0034_add_presentations_studio"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "dynamic_components" not in tables:
        op.create_table(
            "dynamic_components",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "user_id",
                sa.String(length=36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("slug", sa.String(length=120), nullable=False, server_default="composant"),
            sa.Column("name", sa.String(length=200), nullable=False, server_default="Nouveau composant"),
            sa.Column("tagline", sa.String(length=280), nullable=False, server_default=""),
            sa.Column("description", sa.Text(), nullable=False, server_default=""),
            sa.Column("category", sa.String(length=60), nullable=False, server_default="productivite"),
            sa.Column("icon", sa.String(length=40), nullable=False, server_default="puzzle"),
            sa.Column("accent_tone", sa.String(length=24), nullable=False, server_default="accent"),
            sa.Column("mission", sa.Text(), nullable=False, server_default=""),
            sa.Column("system_prompt", sa.Text(), nullable=False, server_default=""),
            sa.Column("model", sa.String(length=160), nullable=False, server_default="auto"),
            sa.Column("creativity", sa.Float(), nullable=False, server_default="0.35"),
            sa.Column("render_mode", sa.String(length=24), nullable=False, server_default="native"),
            sa.Column("is_pinned", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("is_reusable_card", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("is_shared_template", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("manifest_json", sa.JSON(), nullable=False),
            sa.Column("custom_html", sa.Text(), nullable=False, server_default=""),
            sa.Column("canvas_files", sa.JSON(), nullable=False),
            sa.Column("user_state_json", sa.JSON(), nullable=False),
            sa.Column("version_number", sa.Integer(), nullable=False, server_default="1"),
            sa.Column("versions_history", sa.JSON(), nullable=False),
            sa.Column("source_web_page_id", sa.String(length=36), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_dynamic_components_user_id", "dynamic_components", ["user_id"])
        op.create_index("ix_dynamic_components_slug", "dynamic_components", ["slug"])
        op.create_index("ix_dynamic_components_source_web_page_id", "dynamic_components", ["source_web_page_id"])

    if "dynamic_component_runs" not in tables:
        op.create_table(
            "dynamic_component_runs",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "component_id",
                sa.String(length=36),
                sa.ForeignKey("dynamic_components.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "user_id",
                sa.String(length=36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("title", sa.String(length=240), nullable=False, server_default="Session"),
            sa.Column("inputs_json", sa.JSON(), nullable=False),
            sa.Column("outputs_json", sa.JSON(), nullable=False),
            sa.Column("messages_json", sa.JSON(), nullable=False),
            sa.Column("status", sa.String(length=24), nullable=False, server_default="completed"),
            sa.Column("model_used", sa.String(length=160), nullable=False, server_default=""),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_dynamic_component_runs_component_id", "dynamic_component_runs", ["component_id"])
        op.create_index("ix_dynamic_component_runs_user_id", "dynamic_component_runs", ["user_id"])


def downgrade() -> None:
    raise RuntimeError("Downgrade destructif refusé; restaurez une sauvegarde complète de la base.")
