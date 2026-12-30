"""Routeur `/api/flashback` du catalogue, de la synchronisation Outbox, de la Triple Vue Cours et du coffre brut."""

from __future__ import annotations

from datetime import timedelta
import html as html_lib
import io
import re
from typing import Literal

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    UploadFile,
    status,
)
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.flashback.ai import VertexGenAiAdapter
from app.flashback.course_digest import (
    apply_course_digest,
    build_digest_debug_payload,
    generate_course_ai_digest,
    load_course_anchor_codes,
)
from app.flashback.course_documents_service import (
    delete_course_document,
    ensure_course_has_initial_document,
    is_course_preparing_placeholder,
    list_course_documents_with_source_meta,
    recompile_course_from_documents,
    reorder_and_prioritize_course_documents,
)
from app.flashback.course_synthesizer import enqueue_course_full_regeneration
from app.flashback.deps import (
    CurrentUser,
    FlashbackSettingsAdapter,
    get_fb_db_session,
    get_fb_raw_vault,
    get_fb_settings,
    get_fb_vertex,
    require_current_user,
)
from app.flashback.models import (
    BackgroundJob,
    Course,
    CourseDocument,
    CourseMode,
    CourseRevision,
    CourseThemeLink,
    IngestionStatus,
    SourceDocument,
    SourceKind,
    Subject,
    Theme,
    utc_now,
)
from app.flashback.prestige_html_upgrade import upgrade_prestige_course_html
from app.flashback.vault import (
    ChecksumMismatchVaultError,
    PayloadTooLargeVaultError,
    RawVault,
    VaultAccessDeniedError,
    build_safe_binary_headers,
    resolve_derived_user_file,
    write_derived_user_file,
)
from app.flashback.worker_loop import wake_flashback_worker
from app.flashback.zero_loss import (
    DomainOwnershipError,
    SyncBatchRequest,
    apply_sync_batch,
    restore_course_revision,
)

router = APIRouter(prefix="/api/flashback", tags=["flashback-workspace"])

_TRASH_RETENTION_DAYS = 30


@router.post("/sync/batch")
def sync_outbox_batch(
    batch: SyncBatchRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, object]:
    try:
        outcomes = apply_sync_batch(db, user_id=current_user.id, batch=batch)
    except DomainOwnershipError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=exc.errors(),
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    return {"applied_count": len(outcomes), "results": outcomes}


@router.get("/workspace/bootstrap")
def get_workspace_bootstrap(
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, object]:
    """Hydratation initiale rapide d'IndexedDB : matières, thèmes, cours récents et corbeille 30j."""
    uid = current_user.id
    cutoff = utc_now() - timedelta(days=_TRASH_RETENTION_DAYS)

    subjects = (
        db.execute(
            select(Subject)
            .where(Subject.user_id == uid, Subject.deleted_at.is_(None))
            .order_by(Subject.name)
        )
        .scalars()
        .all()
    )
    themes = (
        db.execute(
            select(Theme)
            .where(Theme.user_id == uid, Theme.deleted_at.is_(None))
            .order_by(Theme.updated_at.desc())
        )
        .scalars()
        .all()
    )
    courses = (
        db.execute(
            select(Course)
            .where(Course.user_id == uid, Course.deleted_at.is_(None))
            .order_by(Course.created_at.desc(), Course.updated_at.desc())
            .limit(500)
        )
        .scalars()
        .all()
    )
    trashed_courses = (
        db.execute(
            select(Course)
            .where(
                Course.user_id == uid,
                Course.deleted_at.is_not(None),
                Course.deleted_at >= cutoff,
            )
            .order_by(Course.deleted_at.desc())
            .limit(50)
        )
        .scalars()
        .all()
    )

    return {
        "subjects": [
            {
                "id": s.id,
                "name": s.name,
                "color_token": s.color_token,
                "icon_name": s.icon_name,
                "is_locked_by_user": s.is_locked_by_user,
            }
            for s in subjects
        ],
        "themes": [
            {
                "id": t.id,
                "subject_id": t.subject_id,
                "parent_theme_id": t.parent_theme_id,
                "title": t.title,
                "course_mode": t.course_mode,
                "native_language": t.native_language,
                "target_language": t.target_language,
                "is_locked_by_user": t.is_locked_by_user,
            }
            for t in themes
        ],
        "courses": _serialize_courses_with_source_meta(db, list(courses)),
        "trash": {"courses": _serialize_courses_with_source_meta(db, list(trashed_courses))},
    }


@router.get("/courses/{course_id}")
def get_course_triple_view(
    course_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, object]:
    course = db.execute(
        select(Course).where(
            Course.id == course_id,
            Course.user_id == current_user.id,
            Course.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if course is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cours introuvable.")

    source_doc = (
        db.execute(
            select(SourceDocument).where(
                SourceDocument.id == course.source_id,
                SourceDocument.user_id == current_user.id,
            )
        ).scalar_one_or_none()
        if course.source_id
        else None
    )
    original_url = (
        f"/api/flashback/vault/sources/{course.source_id}/raw" if course.source_id else None
    )
    linked_theme_ids = _load_course_theme_ids_map(db, [course]).get(
        course.id, [course.theme_id]
    )
    ensure_course_has_initial_document(db, course=course)
    if (
        'data-prestige-v="2"' not in (course.styled_html or "")
        and not is_course_preparing_placeholder(course.ocr_markdown)
    ):
        recompile_course_from_documents(
            db,
            course=course,
            change_reason="prestige_v2_upgrade",
        )
    docs_payload = list_course_documents_with_source_meta(
        db,
        user_id=current_user.id,
        course_id=course.id,
    )
    return {
        **_serialize_course_summary(
            course,
            source_doc=source_doc,
            theme_ids=linked_theme_ids,
            document_count=len(docs_payload),
        ),
        "documents": docs_payload,
        "ai_digest": build_digest_debug_payload(course),
        "triple_view": {
            "original_source_id": course.source_id,
            "original_raw_url": original_url,
            "original_mime_type": source_doc.mime_type if source_doc is not None else None,
            "original_filename": (
                source_doc.original_filename if source_doc is not None else None
            ),
            "ocr_markdown": course.ocr_markdown,
            "styled_html": upgrade_prestige_course_html(course.styled_html),
        },
    }


class _RenameCourseTitleRequest(BaseModel):
    title: str = Field(min_length=2, max_length=180)


_HERO_H1_RE = re.compile(
    r"(<header\s+class=\"prestige-hero\"[^>]*>.*?<h1>)(.*?)(</h1>)", re.DOTALL
)


@router.patch("/courses/{course_id}/title")
def rename_course_title(
    course_id: str,
    payload: _RenameCourseTitleRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, object]:
    """Renomme manuellement un cours et synchronise son <h1> dans le HTML éditorial."""
    course = db.execute(
        select(Course).where(
            Course.id == course_id,
            Course.user_id == current_user.id,
            Course.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if course is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cours introuvable.")

    cleaned = " ".join(payload.title.strip().split())[:180]
    if len(cleaned) < 2:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Le titre du cours doit contenir au moins 2 caractères.",
        )

    course.title = cleaned
    if course.styled_html and "prestige-hero" in course.styled_html:
        escaped = html_lib.escape(cleaned, quote=False)
        course.styled_html = _HERO_H1_RE.sub(
            lambda m: f"{m.group(1)}{escaped}{m.group(3)}",
            course.styled_html,
            count=1,
        )
    course.version += 1
    course.updated_at = utc_now()
    db.flush()

    return {
        "id": course.id,
        "title": course.title,
        "styled_html": upgrade_prestige_course_html(course.styled_html),
        "version": course.version,
        "updated_at": course.updated_at.isoformat(),
    }


@router.post("/courses/{course_id}/regenerate", status_code=status.HTTP_202_ACCEPTED)
def trigger_course_full_regeneration(
    course_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, object]:
    """Enfile une régénération complète asynchrone (IA + HTML) de toutes les sources du cours."""
    try:
        job, already_queued = enqueue_course_full_regeneration(
            db,
            user_id=current_user.id,
            course_id=course_id,
            trigger_reason="manual_regenerate",
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    job_id = job.id
    job_status = job.status
    progress_msg = job.progress_message
    db.commit()
    if not already_queued:
        wake_flashback_worker()

    return {
        "job_id": job_id,
        "course_id": course_id,
        "status": job_status,
        "already_queued": already_queued,
        "progress_message": progress_msg,
    }


@router.post("/courses/{course_id}/digest")
def regenerate_course_ai_digest(
    course_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, object]:
    """Génère ou régénère le condensé IA haute densité d'un cours."""
    course = db.execute(
        select(Course).where(
            Course.id == course_id,
            Course.user_id == current_user.id,
            Course.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if course is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cours introuvable.")

    title_snap = course.title
    md_snap = course.ocr_markdown or ""
    native_lang_snap = course.native_language
    target_lang_snap = course.target_language
    mode_snap = course.course_mode
    anchor_codes = load_course_anchor_codes(db, course_id=course.id, user_id=current_user.id)
    db.commit()

    digest_md = generate_course_ai_digest(
        course_title=title_snap,
        content_markdown=md_snap,
        native_language=native_lang_snap,
        target_language=target_lang_snap,
        course_mode=mode_snap,
        anchor_codes=anchor_codes,
        settings=settings,
        ai_adapter=vertex,
    )

    course_live = db.execute(
        select(Course).where(
            Course.id == course_id,
            Course.user_id == current_user.id,
            Course.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if course_live is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cours introuvable.")

    apply_course_digest(db, course=course_live, digest_markdown=digest_md)
    return build_digest_debug_payload(course_live)


@router.get("/courses/{course_id}/documents")
def list_course_documents_endpoint(
    course_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, object]:
    course = db.execute(
        select(Course).where(
            Course.id == course_id,
            Course.user_id == current_user.id,
            Course.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if course is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cours introuvable.")
    ensure_course_has_initial_document(db, course=course)
    return {
        "course_id": course.id,
        "documents": list_course_documents_with_source_meta(
            db,
            user_id=current_user.id,
            course_id=course.id,
        ),
    }


class _CourseDocumentOrderItem(BaseModel):
    doc_id: str = Field(..., min_length=1, max_length=64)
    importance: Literal["primary", "standard", "secondary"] | None = None


class _ReorderCourseDocumentsRequest(BaseModel):
    items: list[_CourseDocumentOrderItem] = Field(..., min_length=1, max_length=100)
    regenerate: bool = True


@router.patch("/courses/{course_id}/documents/order")
def reorder_course_documents_endpoint(
    course_id: str,
    payload: _ReorderCourseDocumentsRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, object]:
    """Met à jour l'ordre et l'importance des documents d'un cours et relance la synthèse si demandé."""
    try:
        updated = reorder_and_prioritize_course_documents(
            db,
            user_id=current_user.id,
            course_id=course_id,
            items=[item.model_dump() for item in payload.items],
        )
    except ValueError as exc:
        msg = str(exc)
        code = (
            status.HTTP_400_BAD_REQUEST
            if "vide" in msg.lower()
            else status.HTTP_404_NOT_FOUND
        )
        raise HTTPException(status_code=code, detail=msg) from exc

    regen_job_id: str | None = None
    already_queued = False
    if payload.regenerate:
        job, already_queued = enqueue_course_full_regeneration(
            db,
            user_id=current_user.id,
            course_id=updated.id,
            trigger_reason="documents_reordered",
        )
        regen_job_id = job.id

    docs_payload = list_course_documents_with_source_meta(
        db,
        user_id=current_user.id,
        course_id=updated.id,
    )
    response_body: dict[str, object] = {
        "course_id": updated.id,
        "version": updated.version,
        "ocr_markdown": updated.ocr_markdown,
        "styled_html": upgrade_prestige_course_html(updated.styled_html),
        "documents": docs_payload,
        "ai_digest": build_digest_debug_payload(updated),
        "regeneration_job_id": regen_job_id,
        "already_queued": already_queued,
    }
    db.commit()
    if regen_job_id and not already_queued:
        wake_flashback_worker()
    return response_body


@router.delete("/courses/{course_id}/documents/{doc_id}")
def delete_course_document_endpoint(
    course_id: str,
    doc_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, object]:
    try:
        updated = delete_course_document(
            db,
            user_id=current_user.id,
            course_id=course_id,
            doc_id=doc_id,
        )
    except ValueError as exc:
        msg = str(exc)
        code = (
            status.HTTP_400_BAD_REQUEST
            if "dernier document" in msg.lower()
            else status.HTTP_404_NOT_FOUND
        )
        raise HTTPException(status_code=code, detail=msg) from exc

    return {
        "course_id": updated.id,
        "version": updated.version,
        "ocr_markdown": updated.ocr_markdown,
        "styled_html": upgrade_prestige_course_html(updated.styled_html),
        "documents": list_course_documents_with_source_meta(
            db,
            user_id=current_user.id,
            course_id=updated.id,
        ),
    }


@router.get("/courses/{course_id}/revisions")
def list_course_revisions(
    course_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, object]:
    course = db.execute(
        select(Course.id).where(Course.id == course_id, Course.user_id == current_user.id)
    ).scalar_one_or_none()
    if course is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cours introuvable.")

    revisions = (
        db.execute(
            select(CourseRevision)
            .where(
                CourseRevision.course_id == course_id,
                CourseRevision.user_id == current_user.id,
            )
            .order_by(CourseRevision.revision_number.desc())
            .limit(50)
        )
        .scalars()
        .all()
    )
    return {
        "course_id": course_id,
        "revisions": [
            {
                "revision_number": r.revision_number,
                "change_reason": r.change_reason,
                "created_at": r.created_at.isoformat(),
                "char_length": len(r.ocr_markdown),
            }
            for r in revisions
        ],
    }


@router.post("/courses/{course_id}/revisions/{revision_number}/restore")
def restore_course_to_revision(
    course_id: str,
    revision_number: int,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, object]:
    try:
        restored = restore_course_revision(
            db,
            user_id=current_user.id,
            course_id=course_id,
            revision_number=revision_number,
        )
    except DomainOwnershipError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    return {
        "course_id": restored.id,
        "version": restored.version,
        "ocr_markdown": restored.ocr_markdown,
        "styled_html": upgrade_prestige_course_html(restored.styled_html),
    }


_EXT_MIME_FALLBACKS: dict[str, str] = {
    ".pdf": "application/pdf",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".rtf": "application/rtf",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".ogg": "audio/ogg",
    ".webm": "audio/webm",
    ".flac": "audio/flac",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
}


def _normalize_upload_mime(filename: str, content_type: str | None) -> str:
    raw = (content_type or "").split(";", 1)[0].strip().lower()
    if raw and raw != "application/octet-stream":
        if raw in {"audio/x-wav", "audio/wave"}:
            return "audio/wav"
        if raw == "audio/mp3":
            return "audio/mpeg"
        if raw in {"audio/x-m4a", "audio/m4a"}:
            return "audio/mp4"
        return raw[:127]
    for ext, mapped in _EXT_MIME_FALLBACKS.items():
        if (filename or "").lower().endswith(ext):
            return mapped
    return raw[:127] or "application/octet-stream"


def _infer_source_kind_from_upload(filename: str, content_type: str) -> SourceKind:
    lower = (filename or "").lower()
    mime = (content_type or "").split(";", 1)[0].strip().lower()
    if lower.endswith((".docx", ".doc", ".rtf")) or mime in {
        "application/msword",
        "application/rtf",
        "text/rtf",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    }:
        return SourceKind.DOCX
    if lower.endswith(".pptx"):
        return SourceKind.PPTX
    if mime.startswith("image/") or lower.endswith((".png", ".jpg", ".jpeg", ".webp", ".gif")):
        return SourceKind.IMAGE
    if mime.startswith("audio/") or lower.endswith(
        (".mp3", ".wav", ".webm", ".m4a", ".ogg", ".flac")
    ):
        return SourceKind.AUDIO
    return SourceKind.PDF


@router.post("/vault/upload", status_code=status.HTTP_201_CREATED)
def upload_source_to_raw_vault(
    file: UploadFile = File(...),
    source_kind: SourceKind = Form(...),
    course_mode: CourseMode = Form(default=CourseMode.STANDARD),
    native_language: str = Form(default="fr"),
    target_language: str | None = Form(default=None),
    theme_id: str | None = Form(default=None),
    target_course_id: str | None = Form(default=None),
    expected_sha256: str | None = Form(default=None),
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    vault: RawVault = Depends(get_fb_raw_vault),
) -> dict[str, object]:
    """Écrit d'abord la source brute dans RawVault (SHA-256) avant de planifier le job d'ingestion."""
    if course_mode == CourseMode.LANGUAGE and (
        not target_language or len(target_language.strip()) < 2
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Un import de cours de langue requiert 'target_language'.",
        )

    effective_theme_id = theme_id
    if target_course_id is not None:
        target_course = db.execute(
            select(Course).where(
                Course.id == target_course_id,
                Course.user_id == current_user.id,
                Course.deleted_at.is_(None),
            )
        ).scalar_one_or_none()
        if target_course is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Cours cible introuvable.",
            )
        effective_theme_id = target_course.theme_id
    elif effective_theme_id is not None:
        owned_theme = db.execute(
            select(Theme.id).where(
                Theme.id == effective_theme_id, Theme.user_id == current_user.id
            )
        ).scalar_one_or_none()
        if owned_theme is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thème introuvable.")

    try:
        stored = vault.store_stream(
            user_id=current_user.id,
            stream=file.file,
            original_filename=file.filename or "upload.bin",
            expected_sha256=expected_sha256,
        )
    except PayloadTooLargeVaultError as exc:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail=str(exc)
        ) from exc
    except ChecksumMismatchVaultError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except VaultAccessDeniedError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc

    source_doc = SourceDocument(
        user_id=current_user.id,
        theme_id=effective_theme_id,
        target_course_id=target_course_id,
        source_kind=source_kind.value,
        original_filename=(file.filename or "")[:255],
        mime_type=_normalize_upload_mime(file.filename or "", file.content_type),
        raw_storage_path=stored.relative_path,
        sha256=stored.sha256,
        byte_size=stored.byte_size,
        course_mode=course_mode.value,
        native_language=native_language.strip(),
        target_language=target_language.strip() if target_language else None,
        ingestion_status=IngestionStatus.QUEUED.value,
    )
    db.add(source_doc)
    db.flush()

    job = BackgroundJob(
        user_id=current_user.id,
        job_kind="ingest_source",
        priority=10,
        payload={
            "source_id": source_doc.id,
            "course_mode": course_mode.value,
            "target_course_id": target_course_id,
        },
    )
    db.add(job)
    db.flush()

    source_id = source_doc.id
    job_id = job.id
    ing_status = source_doc.ingestion_status
    db.commit()
    wake_flashback_worker()

    return {
        "source_id": source_id,
        "job_id": job_id,
        "sha256": stored.sha256,
        "byte_size": stored.byte_size,
        "ingestion_status": ing_status,
    }


@router.post("/vault/upload-batch", status_code=status.HTTP_201_CREATED)
def upload_sources_batch_to_raw_vault(
    files: list[UploadFile] = File(...),
    course_mode: CourseMode = Form(default=CourseMode.STANDARD),
    native_language: str = Form(default="fr"),
    target_language: str | None = Form(default=None),
    theme_id: str | None = Form(default=None),
    target_course_id: str | None = Form(default=None),
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    vault: RawVault = Depends(get_fb_raw_vault),
) -> dict[str, object]:
    """Archive 1..20 fichiers dans RawVault et planifie leur fusion ordonnée dans UN seul cours."""
    if not files or len(files) > 20:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Envoie entre 1 et 20 fichiers par lot.",
        )
    if course_mode == CourseMode.LANGUAGE and (
        not target_language or len(target_language.strip()) < 2
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Un import de cours de langue requiert 'target_language'.",
        )

    effective_theme_id = theme_id
    if target_course_id is not None:
        target_course = db.execute(
            select(Course).where(
                Course.id == target_course_id,
                Course.user_id == current_user.id,
                Course.deleted_at.is_(None),
            )
        ).scalar_one_or_none()
        if target_course is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Cours cible introuvable.",
            )
        effective_theme_id = target_course.theme_id
    elif effective_theme_id is not None:
        owned_theme = db.execute(
            select(Theme.id).where(
                Theme.id == effective_theme_id,
                Theme.user_id == current_user.id,
            )
        ).scalar_one_or_none()
        if owned_theme is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thème introuvable.")

    created_source_ids: list[str] = []
    for upload_file in files:
        fname = upload_file.filename or "upload.bin"
        ctype = _normalize_upload_mime(fname, upload_file.content_type)
        kind = _infer_source_kind_from_upload(fname, ctype)
        try:
            stored = vault.store_stream(
                user_id=current_user.id,
                stream=upload_file.file,
                original_filename=fname,
            )
        except PayloadTooLargeVaultError as exc:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail=str(exc)
            ) from exc
        except VaultAccessDeniedError as exc:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc

        src_doc = SourceDocument(
            user_id=current_user.id,
            theme_id=effective_theme_id,
            target_course_id=target_course_id,
            source_kind=kind.value,
            original_filename=fname[:255],
            mime_type=ctype[:127],
            raw_storage_path=stored.relative_path,
            sha256=stored.sha256,
            byte_size=stored.byte_size,
            course_mode=course_mode.value,
            native_language=native_language.strip(),
            target_language=target_language.strip() if target_language else None,
            ingestion_status=IngestionStatus.QUEUED.value,
        )
        db.add(src_doc)
        db.flush()
        created_source_ids.append(src_doc.id)

    if len(created_source_ids) == 1:
        job_kind = "ingest_source"
        job_payload: dict[str, object] = {
            "source_id": created_source_ids[0],
            "course_mode": course_mode.value,
            "target_course_id": target_course_id,
        }
    else:
        job_kind = "ingest_source_batch"
        job_payload = {
            "source_id": created_source_ids[-1],
            "source_ids": created_source_ids,
            "course_mode": course_mode.value,
            "target_course_id": target_course_id,
        }

    job = BackgroundJob(
        user_id=current_user.id,
        job_kind=job_kind,
        priority=10,
        payload=job_payload,
    )
    db.add(job)
    db.flush()

    job_id = job.id
    db.commit()
    wake_flashback_worker()

    return {
        "source_id": created_source_ids[-1],
        "source_ids": created_source_ids,
        "job_id": job_id,
        "count": len(created_source_ids),
        "ingestion_status": IngestionStatus.QUEUED.value,
    }


@router.get("/vault/sources/{source_id}/raw")
def stream_original_source_file(
    source_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    vault: RawVault = Depends(get_fb_raw_vault),
) -> FileResponse:
    """Sert la Vue 'Original' avec vérification stricte `user_id` et détection magic-bytes anti-XSS."""
    source_doc = db.execute(
        select(SourceDocument).where(
            SourceDocument.id == source_id,
            SourceDocument.user_id == current_user.id,
            SourceDocument.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if source_doc is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Document source introuvable."
        )

    try:
        verified_path = vault.resolve_verified_path(
            user_id=current_user.id,
            relative_path=source_doc.raw_storage_path,
            expected_sha256=source_doc.sha256,
        )
    except (VaultAccessDeniedError, ChecksumMismatchVaultError) as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    media_type, headers = build_safe_binary_headers(
        verified_path,
        download_filename=source_doc.original_filename or verified_path.name,
    )
    return FileResponse(
        path=verified_path,
        media_type=media_type,
        headers=headers,
    )


def _render_pdf_first_page_png(pdf_path: object) -> bytes | None:
    """Rend la 1re page d'un PDF en PNG léger via pypdfium2 pour l'aperçu instantané au survol."""
    try:
        import pypdfium2 as pdfium
    except Exception:
        return None
    pdf = None
    page = None
    try:
        pdf = pdfium.PdfDocument(str(pdf_path))
        if len(pdf) == 0:
            return None
        page = pdf[0]
        bitmap = page.render(scale=1.25)
        pil_img = bitmap.to_pil()
        buf = io.BytesIO()
        pil_img.save(buf, format="PNG", optimize=True)
        return buf.getvalue()
    except Exception:
        return None
    finally:
        if page is not None:
            try:
                page.close()
            except Exception:
                pass
        if pdf is not None:
            try:
                pdf.close()
            except Exception:
                pass


@router.get("/vault/sources/{source_id}/preview-image")
def get_source_preview_image(
    source_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vault: RawVault = Depends(get_fb_raw_vault),
) -> FileResponse:
    """Retourne une miniature PNG mise en cache de la 1re page d'un PDF (ou l'image brute)."""
    source_doc = db.execute(
        select(SourceDocument).where(
            SourceDocument.id == source_id,
            SourceDocument.user_id == current_user.id,
            SourceDocument.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if source_doc is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Document source introuvable."
        )

    try:
        verified_path = vault.resolve_verified_path(
            user_id=current_user.id,
            relative_path=source_doc.raw_storage_path,
            expected_sha256=source_doc.sha256,
        )
    except (VaultAccessDeniedError, ChecksumMismatchVaultError) as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    mime = (source_doc.mime_type or "").lower()
    fname = (source_doc.original_filename or "").lower()
    if mime.startswith("image/"):
        media_type, headers = build_safe_binary_headers(
            verified_path,
            download_filename=source_doc.original_filename or verified_path.name,
        )
        headers["Cache-Control"] = "private, max-age=3600"
        return FileResponse(path=verified_path, media_type=media_type, headers=headers)

    if mime != "application/pdf" and not fname.endswith(".pdf"):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Aucun aperçu image disponible pour ce format.",
        )

    cache_filename = f"{source_doc.sha256[:24]}_p1.png"
    rel_cache_path = f"previews/{cache_filename}"
    try:
        cached_path = resolve_derived_user_file(
            settings.derived_storage_dir,
            user_id=current_user.id,
            relative_path=rel_cache_path,
        )
    except VaultAccessDeniedError:
        cached_path = None

    if cached_path is None or not cached_path.is_file():
        png_bytes = _render_pdf_first_page_png(verified_path)
        if not png_bytes:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Aperçu PDF indisponible.",
            )
        written_rel = write_derived_user_file(
            settings.derived_storage_dir,
            user_id=current_user.id,
            sub_dir="previews",
            filename=cache_filename,
            content=png_bytes,
        )
        cached_path = resolve_derived_user_file(
            settings.derived_storage_dir,
            user_id=current_user.id,
            relative_path=written_rel,
        )

    return FileResponse(
        path=cached_path,
        media_type="image/png",
        headers={
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, max-age=3600",
        },
    )


def _load_course_theme_ids_map(db: Session, courses: list[Course]) -> dict[str, list[str]]:
    if not courses:
        return {}
    course_ids = [c.id for c in courses]
    user_ids = {c.user_id for c in courses}
    rows = (
        db.execute(
            select(CourseThemeLink)
            .where(
                CourseThemeLink.course_id.in_(course_ids),
                CourseThemeLink.user_id.in_(user_ids),
            )
            .order_by(CourseThemeLink.is_primary.desc(), CourseThemeLink.created_at.asc())
        )
        .scalars()
        .all()
    )
    links_by_course: dict[str, list[str]] = {}
    for row in rows:
        links_by_course.setdefault(row.course_id, []).append(row.theme_id)

    result: dict[str, list[str]] = {}
    for c in courses:
        ordered: list[str] = [c.theme_id]
        for tid in links_by_course.get(c.id, []):
            if tid not in ordered:
                ordered.append(tid)
        result[c.id] = ordered
    return result


def _serialize_courses_with_source_meta(
    db: Session, courses: list[Course]
) -> list[dict[str, object]]:
    source_ids = [c.source_id for c in courses if c.source_id]
    user_ids = {c.user_id for c in courses}
    sources_by_id: dict[str, SourceDocument] = {}
    if source_ids and user_ids:
        rows = (
            db.execute(
                select(SourceDocument).where(
                    SourceDocument.id.in_(source_ids),
                    SourceDocument.user_id.in_(user_ids),
                )
            )
            .scalars()
            .all()
        )
        sources_by_id = {row.id: row for row in rows}
    theme_ids_by_course = _load_course_theme_ids_map(db, courses)
    doc_counts_by_course: dict[str, int] = {}
    if courses and user_ids:
        count_rows = db.execute(
            select(CourseDocument.course_id, func.count(CourseDocument.id))
            .where(
                CourseDocument.course_id.in_([c.id for c in courses]),
                CourseDocument.user_id.in_(user_ids),
            )
            .group_by(CourseDocument.course_id)
        ).all()
        doc_counts_by_course = {cid: int(cnt) for cid, cnt in count_rows}
    return [
        _serialize_course_summary(
            c,
            source_doc=(
                sources_by_id.get(c.source_id)
                if c.source_id
                and sources_by_id.get(c.source_id) is not None
                and sources_by_id[c.source_id].user_id == c.user_id
                else None
            ),
            theme_ids=theme_ids_by_course.get(c.id, [c.theme_id]),
            document_count=max(1, doc_counts_by_course.get(c.id, 1)),
        )
        for c in courses
    ]


def _serialize_course_summary(
    c: Course,
    *,
    source_doc: SourceDocument | None = None,
    theme_ids: list[str] | None = None,
    document_count: int = 1,
) -> dict[str, object]:
    resolved_theme_ids = theme_ids if theme_ids else [c.theme_id]
    return {
        "id": c.id,
        "theme_id": c.theme_id,
        "theme_ids": resolved_theme_ids,
        "source_id": c.source_id,
        "source_mime_type": source_doc.mime_type if source_doc is not None else None,
        "source_filename": source_doc.original_filename if source_doc is not None else None,
        "document_count": document_count,
        "title": c.title,
        "course_mode": c.course_mode,
        "native_language": c.native_language,
        "target_language": c.target_language,
        "token_estimate": c.token_estimate,
        "version": c.version,
        "deleted_at": c.deleted_at.isoformat() if c.deleted_at else None,
        "created_at": c.created_at.isoformat(),
        "updated_at": c.updated_at.isoformat(),
    }
