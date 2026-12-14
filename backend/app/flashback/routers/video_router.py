from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.flashback.ai import VertexGenAiAdapter
from app.flashback.deps import (
    CurrentUser,
    FlashbackSettingsAdapter,
    get_fb_db_session,
    get_fb_settings,
    get_fb_vertex,
    require_current_user,
)
from app.flashback.video_chapters import generate_video_chapters

router = APIRouter(prefix="/api/flashback/video", tags=["flashback-video"])


@router.post("/documents/{doc_id}/chapters")
def create_video_chapters_endpoint(
    doc_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db: Session = Depends(get_fb_db_session),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, Any]:
    """Chapitres + transcript horodaté d'une vidéo importée (cloisonné par `user_id`)."""
    try:
        return generate_video_chapters(
            db,
            user_id=current_user.id,
            doc_id=doc_id,
            settings=settings,
            vertex=vertex,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
        ) from exc
