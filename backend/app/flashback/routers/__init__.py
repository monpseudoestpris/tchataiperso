"""Enregistrement centralisé des 15 routeurs FastAPI `/api/flashback/*` et des handlers de jobs."""

from __future__ import annotations

from fastapi import FastAPI

from ..job_handlers import register_default_flashback_job_handlers
from .audio_router import router as _audio_api_router
from .bridges_router import router as _bridges_api_router
from .chat_router import router as _chat_api_router
from .commentary_router import router as _commentary_api_router
from .course_builder_router import router as _course_builder_api_router
from .ingestion_router import router as _ingestion_api_router
from .knowledge_router import router as _knowledge_api_router
from .mastery_router import router as _mastery_api_router
from .notes_router import router as _notes_api_router
from .oscours_router import router as _oscours_api_router
from .profile_router import router as _profile_api_router
from .recitation_router import router as _recitation_api_router
from .stem_router import router as _stem_api_router
from .studio_router import router as _studio_api_router
from .video_router import router as _video_api_router
from .workshops_router import router as _workshops_api_router
from .workspace_router import router as _workspace_api_router

ALL_FLASHBACK_ROUTERS = (
    _profile_api_router,
    _workspace_api_router,
    _notes_api_router,
    _ingestion_api_router,
    _audio_api_router,
    _course_builder_api_router,
    _knowledge_api_router,
    _chat_api_router,
    _workshops_api_router,
    _commentary_api_router,
    _recitation_api_router,
    _oscours_api_router,
    _stem_api_router,
    _studio_api_router,
    _video_api_router,
    _mastery_api_router,
    _bridges_api_router,
)


def include_flashback_routers(app: FastAPI) -> None:
    """Monte de façon idempotente tous les routeurs `/api/flashback/*` et les job handlers."""
    register_default_flashback_job_handlers()
    if getattr(app.state, "flashback_routers_mounted", False):
        return
    for r in ALL_FLASHBACK_ROUTERS:
        app.include_router(r)
    app.state.flashback_routers_mounted = True
