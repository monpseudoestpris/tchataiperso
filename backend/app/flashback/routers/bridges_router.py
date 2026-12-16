"""Routeur FastAPI de la tranche T4 : Backup ZIP, Import `flash2/data` et 4 Ponts Écosystème monClair."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ...models import Conversation, User, VisualDocument
from ..backup_zip import (
    BackupArchiveError,
    build_flashback_backup_zip,
    restore_flashback_backup_zip,
)
from ..bridges_service import (
    create_course_from_clair_conversation,
    export_flashback_to_brain,
    import_brain_note_to_flashback,
    import_visual_document_to_flashback,
    list_user_brain_notes_preview,
    share_or_move_course_to_family,
    share_or_move_theme_to_family,
)
from ..config_adapter import FlashbackSettingsAdapter
from ..deps import (
    CurrentUser,
    get_fb_db_session,
    get_fb_settings,
    require_current_user,
)
from ..external_flash2_importer import (
    DEFAULT_FLASH2_DATA_DIR,
    import_external_flash2_directory,
)
from ..models import utc_now

router = APIRouter(prefix="/api/flashback", tags=["flashback-bridges"])


class FromConversationBridgeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    conversation_id: str = Field(..., min_length=1, max_length=64)
    theme_id: str | None = Field(default=None, max_length=36)
    target_course_id: str | None = Field(default=None, max_length=36)
    subject_name: str = Field(default="", max_length=160)
    theme_title: str = Field(default="", max_length=200)
    custom_title: str = Field(default="", max_length=240)
    only_assistant_messages: bool = False


class FamilyShareRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["copy", "move"] = "copy"
    recipient_user_ids: list[str] = Field(default_factory=list, max_length=12)
    entire_family: bool = False


class ToBrainBridgeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    entity_kind: Literal["course", "memo_sheet"] = "course"
    entity_id: str = Field(..., min_length=1, max_length=36)
    folder: str = Field(default="cours-flashback", max_length=120)


class FromBrainBridgeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    note_rel_path: str = Field(..., min_length=1, max_length=400)
    theme_id: str | None = Field(default=None, max_length=36)
    target_course_id: str | None = Field(default=None, max_length=36)
    subject_name: str = Field(default="", max_length=160)
    theme_title: str = Field(default="", max_length=200)


class FromVisualDocBridgeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    visual_doc_id: str = Field(..., min_length=1, max_length=36)
    theme_id: str | None = Field(default=None, max_length=36)
    target_course_id: str | None = Field(default=None, max_length=36)
    subject_name: str = Field(default="", max_length=160)
    theme_title: str = Field(default="", max_length=200)


class ImportFlash2DirectoryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    flash2_data_dir: str | None = Field(default=None, max_length=512)
    source_db_url: str | None = Field(default=None, max_length=512)
    source_flash2_user_id: str | None = Field(default=None, max_length=64)
    enqueue_ocr_for_raw_files: bool = False


@router.get("/backup-zip")
def download_flashback_backup_zip(
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> Response:
    archive_bytes = build_flashback_backup_zip(db, user_id=user.id, settings=settings)
    stamp_str = utc_now().strftime("%Y%m%d-%H%M%S")
    return Response(
        content=archive_bytes,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="clair-cours-backup-{stamp_str}.zip"',
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
        },
    )


@router.post("/backup-zip/restore")
def upload_restore_flashback_backup_zip(
    file: UploadFile = File(...),
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> dict[str, Any]:
    max_zip_bytes = 250 * 1024 * 1024
    raw = file.file.read(max_zip_bytes + 1)
    if len(raw) > max_zip_bytes:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Archive ZIP supérieure à 250 Mo.")
    try:
        summary = restore_flashback_backup_zip(
            db,
            user_id=user.id,
            zip_bytes=raw,
            settings=settings,
        )
    except BackupArchiveError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(exc)) from exc
    return {"status": "restored", **summary}


@router.get("/bridges/clair-catalog")
def get_clair_bridges_catalog(
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> dict[str, Any]:
    """Catalogue unifié pour les modales de ponts (membres Famille, Conversations, Notes Brain, Docs Illustrés)."""
    family_members: list[dict[str, str]] = []
    if user.family_group_id:
        peers = list(
            db.scalars(
                select(User)
                .where(
                    User.family_group_id == user.family_group_id,
                    User.id != user.id,
                    User.active.is_(True),
                )
                .order_by(User.username.asc())
            )
        )
        family_members = [{"id": p.id, "username": p.username} for p in peers]

    convs = list(
        db.scalars(
            select(Conversation)
            .where(Conversation.user_id == user.id)
            .order_by(Conversation.updated_at.desc())
            .limit(40)
        )
    )
    vdocs = list(
        db.scalars(
            select(VisualDocument)
            .where(
                VisualDocument.user_id == user.id,
                VisualDocument.ingest_status == "ready",
            )
            .order_by(VisualDocument.updated_at.desc())
            .limit(50)
        )
    )
    brain_notes = list_user_brain_notes_preview(settings, user.id, limit=80)

    return {
        "family_members": family_members,
        "conversations": [
            {"id": c.id, "title": c.title, "theme": c.theme, "updated_at": c.updated_at.isoformat()}
            for c in convs
        ],
        "visual_docs": [
            {
                "id": v.id,
                "title": v.title,
                "page_count": v.page_count,
                "figure_count": v.figure_count,
            }
            for v in vdocs
        ],
        "brain_notes": brain_notes,
        "can_import_flash2_host": bool(user.is_admin and DEFAULT_FLASH2_DATA_DIR.is_dir()),
    }


@router.post("/bridges/from-conversation", status_code=status.HTTP_201_CREATED)
def bridge_create_from_conversation(
    payload: FromConversationBridgeRequest,
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> dict[str, Any]:
    course = create_course_from_clair_conversation(
        db,
        user_id=user.id,
        conversation_id=payload.conversation_id,
        theme_id=payload.theme_id,
        target_course_id=payload.target_course_id,
        subject_name=payload.subject_name,
        theme_title=payload.theme_title,
        custom_title=payload.custom_title,
        only_assistant_messages=payload.only_assistant_messages,
        settings=settings,
    )
    return {"course_id": course.id, "theme_id": course.theme_id, "title": course.title}


@router.post("/courses/{course_id}/share-family")
def bridge_share_course_family(
    course_id: str,
    payload: FamilyShareRequest,
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> dict[str, Any]:
    return share_or_move_course_to_family(
        db,
        sender_user_id=user.id,
        course_id=course_id,
        mode=payload.mode,
        recipient_user_ids=payload.recipient_user_ids,
        entire_family=payload.entire_family,
        settings=settings,
    )


@router.post("/themes/{theme_id}/share-family")
def bridge_share_theme_family(
    theme_id: str,
    payload: FamilyShareRequest,
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> dict[str, Any]:
    return share_or_move_theme_to_family(
        db,
        sender_user_id=user.id,
        theme_id=theme_id,
        mode=payload.mode,
        recipient_user_ids=payload.recipient_user_ids,
        entire_family=payload.entire_family,
        settings=settings,
    )


@router.post("/bridges/to-brain", status_code=status.HTTP_201_CREATED)
def bridge_export_to_brain(
    payload: ToBrainBridgeRequest,
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> dict[str, str]:
    return export_flashback_to_brain(
        db,
        user_id=user.id,
        entity_kind=payload.entity_kind,
        entity_id=payload.entity_id,
        folder=payload.folder,
        settings=settings,
    )


@router.post("/bridges/from-brain", status_code=status.HTTP_201_CREATED)
def bridge_import_from_brain(
    payload: FromBrainBridgeRequest,
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> dict[str, Any]:
    course = import_brain_note_to_flashback(
        db,
        user_id=user.id,
        note_rel_path=payload.note_rel_path,
        theme_id=payload.theme_id,
        target_course_id=payload.target_course_id,
        subject_name=payload.subject_name,
        theme_title=payload.theme_title,
        settings=settings,
    )
    return {"course_id": course.id, "theme_id": course.theme_id, "title": course.title}


@router.post("/bridges/from-visual-doc", status_code=status.HTTP_201_CREATED)
def bridge_import_from_visual_doc(
    payload: FromVisualDocBridgeRequest,
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> dict[str, Any]:
    course = import_visual_document_to_flashback(
        db,
        user_id=user.id,
        visual_doc_id=payload.visual_doc_id,
        theme_id=payload.theme_id,
        target_course_id=payload.target_course_id,
        subject_name=payload.subject_name,
        theme_title=payload.theme_title,
        settings=settings,
    )
    return {"course_id": course.id, "theme_id": course.theme_id, "title": course.title}


@router.post("/bridges/import-flash2")
def bridge_import_flash2_directory(
    payload: ImportFlash2DirectoryRequest,
    user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> dict[str, Any]:
    if not user.is_admin:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Seul un administrateur peut importer un dossier hôte flash2.")
    target_dir = (
        Path(payload.flash2_data_dir).resolve()
        if payload.flash2_data_dir
        else DEFAULT_FLASH2_DATA_DIR
    )
    try:
        return import_external_flash2_directory(
            db,
            target_user_id=user.id,
            settings=settings,
            flash2_data_dir=target_dir,
            source_db_url=payload.source_db_url,
            source_flash2_user_id=payload.source_flash2_user_id,
            enqueue_ocr_for_raw_files=payload.enqueue_ocr_for_raw_files,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, str(exc)) from exc
