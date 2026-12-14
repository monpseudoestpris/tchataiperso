"""Add Flashback learning studio tables (fb_*) for ADR-0018.

Revision ID: 0050_add_flashback_learning_studio
Revises: 0049_add_visual_doc_ingest_and_toc
Create Date: 2026-12-12
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

from app.flashback import models as fb_models
from app.flashback import models_learning as fb_learning

revision = "0050_add_flashback_learning_studio"
down_revision = "0049_add_visual_doc_ingest_and_toc"
branch_labels = None
depends_on = None

_ORDERED_MODELS = (
    fb_models.FbStudentProfile,
    fb_models.FbSubject,
    fb_models.FbTheme,
    fb_models.FbSourceDocument,
    fb_models.FbCourse,
    fb_models.FbCourseThemeLink,
    fb_models.FbCourseRevision,
    fb_models.FbCitationAnchor,
    fb_models.FbSyncOperation,
    fb_models.FbBackgroundJob,
    fb_models.FbCourseDocument,
    fb_models.FbCourseGenerationSession,
    fb_learning.FbMemoSheet,
    fb_learning.FbThemeTransversalLink,
    fb_learning.FbChatSession,
    fb_learning.FbChatMessage,
    fb_learning.FbFlashcardSet,
    fb_learning.FbFlashcard,
    fb_learning.FbPracticeSession,
    fb_learning.FbFailedQuestionEntry,
    fb_learning.FbAudioBriefing,
    fb_learning.FbSlideDeck,
    fb_learning.FbOralRehearsal,
    fb_learning.FbCommentarySession,
    fb_learning.FbRecitationSession,
)


def upgrade() -> None:
    bind = op.get_bind()
    existing = set(sa.inspect(bind).get_table_names())
    for model_cls in _ORDERED_MODELS:
        table = model_cls.__table__
        if table.name not in existing:
            table.create(bind=bind, checkfirst=True)


def downgrade() -> None:
    bind = op.get_bind()
    existing = set(sa.inspect(bind).get_table_names())
    for model_cls in reversed(_ORDERED_MODELS):
        table = model_cls.__table__
        if table.name in existing:
            table.drop(bind=bind, checkfirst=True)
