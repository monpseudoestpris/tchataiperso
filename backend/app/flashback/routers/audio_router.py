"""Routeur `/api/flashback/audio` d'enregistrement magistral 30s, finalisation chapitrée et ancres temporelles."""

from __future__ import annotations

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Request,
    UploadFile,
    status,
)
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.deps import (
    CurrentUser,
    FlashbackDbAdapter,
    FlashbackSettingsAdapter,
    get_fb_db_adapter,
    get_fb_db_session,
    get_fb_settings,
    require_current_user,
)
from app.flashback.ingestion.audio_lecture import (
    AudioChunkVaultManager,
    LectureTranscriptionFinalizer,
)
from app.flashback.models import AnchorLocatorKind, CitationAnchor, Course, CourseMode, Theme
from app.flashback.vault import (
    ChecksumMismatchVaultError,
    PayloadTooLargeVaultError,
    VaultAccessDeniedError,
)

router = APIRouter(prefix="/api/flashback/audio", tags=["flashback-audio"])


class FinalizeRecordingRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(default="Cours enregistré", min_length=1, max_length=240)
    theme_id: str | None = Field(default=None, max_length=36)
    course_mode: CourseMode = CourseMode.STANDARD
    native_language: str = Field(default="fr", min_length=2, max_length=16)
    target_language: str | None = Field(default=None, max_length=16)
    mime_type: str = Field(default="audio/webm", max_length=64)

    @model_validator(mode="after")
    def _validate_lang_pair(self) -> FinalizeRecordingRequest:
        if self.course_mode == CourseMode.LANGUAGE and (
            not self.target_language or len(self.target_language.strip()) < 2
        ):
            raise ValueError("Un enregistrement de cours de langue requiert 'target_language'.")
        return self


@router.post("/recordings/{recording_id}/chunks", status_code=status.HTTP_201_CREATED)
def upload_audio_chunk(
    recording_id: str,
    file: UploadFile = File(...),
    chunk_index: int = Form(...),
    start_offset_seconds: float = Form(...),
    duration_seconds: float = Form(default=30.0),
    expected_sha256: str | None = Form(default=None),
    current_user: CurrentUser = Depends(require_current_user),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> dict[str, object]:
    """Stocke de manière idempotente un segment de 30 s dans RawVault (survit aux coupures Wi-Fi)."""
    chunk_vault = AudioChunkVaultManager(
        settings.raw_vault_dir,
        max_upload_bytes=settings.max_upload_bytes,
    )
    max_chunk_read = min(settings.max_upload_bytes, 5 * 1024 * 1024)
    raw_bytes = file.file.read(max_chunk_read + 1)

    try:
        stored = chunk_vault.store_chunk_idempotent(
            user_id=current_user.id,
            recording_id=recording_id,
            chunk_index=chunk_index,
            start_offset_seconds=start_offset_seconds,
            duration_seconds=duration_seconds,
            chunk_bytes=raw_bytes,
            expected_sha256=expected_sha256,
        )
    except PayloadTooLargeVaultError as exc:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail=str(exc)
        ) from exc
    except (ChecksumMismatchVaultError, ValueError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except VaultAccessDeniedError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc

    return {
        "recording_id": recording_id,
        "chunk_index": stored.chunk_index,
        "sha256": stored.sha256,
        "byte_size": stored.byte_size,
        "already_received": stored.already_received,
    }


@router.post("/recordings/{recording_id}/finalize")
def finalize_audio_lecture(
    recording_id: str,
    payload: FinalizeRecordingRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    db_adapter: FlashbackDbAdapter = Depends(get_fb_db_adapter),
) -> dict[str, object]:
    """Assemble les chunks, nettoie les hésitations, chapitre et crée le cours + ancres horodatées."""
    if payload.theme_id is not None:
        owned = db.execute(
            select(Theme.id).where(
                Theme.id == payload.theme_id,
                Theme.user_id == current_user.id,
            )
        ).scalar_one_or_none()
        if owned is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thème introuvable.")
    db.commit()

    override_finalizer: LectureTranscriptionFinalizer | None = getattr(
        request.app.state, "fb_audio_finalizer", None
    ) or getattr(request.app.state, "audio_finalizer", None)
    finalizer = override_finalizer or LectureTranscriptionFinalizer(
        settings=settings,
        db_manager=db_adapter,
    )

    try:
        return finalizer.finalize_recording(
            user_id=current_user.id,
            recording_id=recording_id,
            title=payload.title,
            theme_id=payload.theme_id,
            course_mode=payload.course_mode,
            native_language=payload.native_language,
            target_language=payload.target_language,
            mime_type=payload.mime_type,
        )
    except (ValueError, ChecksumMismatchVaultError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except VaultAccessDeniedError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc


@router.get("/courses/{course_id}/timestamps")
def list_course_audio_anchors(
    course_id: str,
    source_id: str | None = None,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, object]:
    """Renvoie la liste ordonnée des ancres temporelles cliquables pour synchronisation audio <-> notes."""
    owned_course = db.execute(
        select(Course.id).where(
            Course.id == course_id,
            Course.user_id == current_user.id,
            Course.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if owned_course is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cours introuvable.")

    stmt = select(CitationAnchor).where(
        CitationAnchor.course_id == course_id,
        CitationAnchor.user_id == current_user.id,
        CitationAnchor.locator_kind == AnchorLocatorKind.AUDIO_TIMESTAMP.value,
    )
    if source_id:
        stmt = stmt.where(CitationAnchor.source_id == source_id)
    anchors = db.execute(stmt.order_by(CitationAnchor.timestamp_seconds.asc())).scalars().all()
    return {
        "course_id": course_id,
        "anchors": [
            {
                "anchor_code": a.anchor_code,
                "timestamp_seconds": a.timestamp_seconds or 0,
                "excerpt": a.verbatim_excerpt,
            }
            for a in anchors
        ],
    }
