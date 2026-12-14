"""Routeur `/api/flashback/ingestion` d'import URL/YouTube anti-SSRF, suivi temps réel, Inbox jobs et figures."""

from __future__ import annotations

from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.deps import (
    CurrentUser,
    FlashbackSettingsAdapter,
    get_fb_db_session,
    get_fb_raw_vault,
    get_fb_settings,
    require_current_user,
)
from app.flashback.ingestion.extractors import DocumentExtractionError, parse_youtube_video_id
from app.flashback.ingestion.pipeline import store_url_seed_in_vault
from app.flashback.ingestion.ssrf_guard import (
    DnsResolver,
    SsrfBlockedError,
    validate_public_http_url,
)
from app.flashback.models import (
    AnchorLocatorKind,
    BackgroundJob,
    CitationAnchor,
    Course,
    CourseDocument,
    CourseMode,
    IngestionStatus,
    JobStatus,
    SourceDocument,
    SourceKind,
    Subject,
    Theme,
    utc_now,
)
from app.flashback.vault import (
    RawVault,
    VaultAccessDeniedError,
    build_safe_binary_headers,
    resolve_derived_user_file,
)
from app.flashback.worker_loop import wake_flashback_worker

router = APIRouter(prefix="/api/flashback/ingestion", tags=["flashback-ingestion"])


class UrlIngestionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    url: str = Field(..., min_length=8, max_length=2048)
    source_kind: Literal["web_url", "youtube"] = "web_url"
    theme_id: str | None = Field(default=None, max_length=36)
    target_course_id: str | None = Field(default=None, max_length=36)
    course_mode: CourseMode = CourseMode.STANDARD
    native_language: str = Field(default="fr", min_length=2, max_length=16)
    target_language: str | None = Field(default=None, max_length=16)

    @model_validator(mode="after")
    def _validate_language_pair(self) -> UrlIngestionRequest:
        if self.course_mode == CourseMode.LANGUAGE and (
            not self.target_language or len(self.target_language.strip()) < 2
        ):
            raise ValueError("Un import de cours de langue requiert 'target_language'.")
        return self


@router.post("/url", status_code=status.HTTP_201_CREATED)
def enqueue_url_or_youtube_ingestion(
    payload: UrlIngestionRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    vault: RawVault = Depends(get_fb_raw_vault),
) -> dict[str, object]:
    """Valide immédiatement l'URL contre SSRF, stocke la graine dans RawVault et planifie l'import."""
    dns_fn: DnsResolver | None = getattr(
        request.app.state, "fb_dns_resolver", None
    ) or getattr(request.app.state, "dns_resolver", None)

    try:
        clean_url = (
            validate_public_http_url(payload.url, dns_resolver=dns_fn)
            if dns_fn is not None
            else validate_public_http_url(payload.url)
        )
        if payload.source_kind == "youtube":
            parse_youtube_video_id(clean_url)
    except (SsrfBlockedError, DocumentExtractionError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    effective_theme_id = payload.theme_id
    if payload.target_course_id is not None:
        target_course = db.execute(
            select(Course).where(
                Course.id == payload.target_course_id,
                Course.user_id == current_user.id,
                Course.deleted_at.is_(None),
            )
        ).scalar_one_or_none()
        if target_course is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Cours cible introuvable."
            )
        effective_theme_id = target_course.theme_id
    elif effective_theme_id is not None:
        owned = db.execute(
            select(Theme.id).where(
                Theme.id == effective_theme_id,
                Theme.user_id == current_user.id,
            )
        ).scalar_one_or_none()
        if owned is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thème introuvable.")

    rel_path, sha256, byte_size = store_url_seed_in_vault(
        vault=vault,
        user_id=current_user.id,
        target_url=clean_url,
    )

    kind_enum = SourceKind.YOUTUBE if payload.source_kind == "youtube" else SourceKind.WEB_URL
    src = SourceDocument(
        user_id=current_user.id,
        theme_id=effective_theme_id,
        target_course_id=payload.target_course_id,
        source_kind=kind_enum.value,
        original_filename=clean_url[:255],
        mime_type="text/uri-list",
        raw_storage_path=rel_path,
        sha256=sha256,
        byte_size=byte_size,
        course_mode=payload.course_mode.value,
        native_language=payload.native_language.strip(),
        target_language=payload.target_language.strip() if payload.target_language else None,
        ingestion_status=IngestionStatus.QUEUED.value,
    )
    db.add(src)
    db.flush()

    job = BackgroundJob(
        user_id=current_user.id,
        job_kind="ingest_source",
        priority=10,
        payload={
            "source_id": src.id,
            "course_mode": payload.course_mode.value,
            "target_course_id": payload.target_course_id,
        },
    )
    db.add(job)
    db.flush()

    source_id = src.id
    job_id = job.id
    ing_status = src.ingestion_status
    db.commit()
    wake_flashback_worker()

    return {
        "source_id": source_id,
        "job_id": job_id,
        "ingestion_status": ing_status,
    }


@router.get("/sources/{source_id}/status")
def get_source_ingestion_live_status(
    source_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, object]:
    """Renvoie l'ImportTeaser (< 2s), la progression en direct et le course_id final une fois prêt."""
    src = db.execute(
        select(SourceDocument).where(
            SourceDocument.id == source_id,
            SourceDocument.user_id == current_user.id,
            SourceDocument.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if src is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document source introuvable.",
        )

    course: Course | None = None
    if src.target_course_id:
        course = db.execute(
            select(Course).where(
                Course.id == src.target_course_id,
                Course.user_id == current_user.id,
                Course.deleted_at.is_(None),
            )
        ).scalar_one_or_none()
    if course is None:
        linked_doc = (
            db.execute(
                select(CourseDocument)
                .where(
                    CourseDocument.source_id == source_id,
                    CourseDocument.user_id == current_user.id,
                )
                .order_by(CourseDocument.created_at.desc())
            )
            .scalars()
            .first()
        )
        if linked_doc is not None:
            course = db.execute(
                select(Course).where(
                    Course.id == linked_doc.course_id,
                    Course.user_id == current_user.id,
                    Course.deleted_at.is_(None),
                )
            ).scalar_one_or_none()
    if course is None:
        course = (
            db.execute(
                select(Course)
                .where(
                    Course.source_id == source_id,
                    Course.user_id == current_user.id,
                    Course.deleted_at.is_(None),
                )
                .order_by(Course.created_at.desc())
            )
            .scalars()
            .first()
        )

    jobs = (
        db.execute(
            select(BackgroundJob)
            .where(
                BackgroundJob.user_id == current_user.id,
                BackgroundJob.job_kind.in_(
                    ["ingest_source", "ingest_source_batch", "regenerate_course_full"]
                ),
            )
            .order_by(BackgroundJob.created_at.desc())
            .limit(20)
        )
        .scalars()
        .all()
    )
    matching_job: BackgroundJob | None = None
    for j in jobs:
        j_payload = j.payload or {}
        raw_sids = j_payload.get("source_ids")
        sids = [str(x) for x in raw_sids] if isinstance(raw_sids, list) else []
        if j_payload.get("source_id") == source_id or source_id in sids:
            matching_job = j
            break

    resolved_theme_id = course.theme_id if course is not None else src.theme_id
    resolved_theme = (
        db.execute(
            select(Theme).where(
                Theme.id == resolved_theme_id,
                Theme.user_id == current_user.id,
            )
        ).scalar_one_or_none()
        if resolved_theme_id
        else None
    )
    resolved_subject = (
        db.execute(
            select(Subject).where(
                Subject.id == resolved_theme.subject_id,
                Subject.user_id == current_user.id,
            )
        ).scalar_one_or_none()
        if resolved_theme is not None
        else None
    )

    return {
        "source_id": src.id,
        "ingestion_status": src.ingestion_status,
        "import_teaser": src.import_teaser_json,
        "page_or_duration_count": src.page_or_duration_count,
        "course_id": course.id if course is not None else None,
        "theme_id": resolved_theme.id if resolved_theme is not None else None,
        "theme_title": resolved_theme.title if resolved_theme is not None else None,
        "subject_id": resolved_subject.id if resolved_subject is not None else None,
        "subject_name": resolved_subject.name if resolved_subject is not None else None,
        "job": (
            {
                "job_id": matching_job.id,
                "status": matching_job.status,
                "progress_pct": matching_job.progress_pct,
                "progress_message": matching_job.progress_message,
                "last_error": matching_job.last_error,
            }
            if matching_job is not None
            else None
        ),
    }


def _collect_job_source_ids(job: BackgroundJob) -> list[str]:
    payload = job.payload or {}
    ids: list[str] = []
    single = payload.get("source_id")
    if isinstance(single, str) and single:
        ids.append(single)
    raw_batch = payload.get("source_ids")
    if isinstance(raw_batch, list):
        for item in raw_batch:
            if isinstance(item, str) and item and item not in ids:
                ids.append(item)
    return ids


def _build_job_label(
    job: BackgroundJob,
    source_ids: list[str],
    sources_by_id: dict[str, SourceDocument],
) -> tuple[str, str | None]:
    if job.job_kind == "regenerate_course_full":
        course_title = ""
        if isinstance(job.payload, dict) and isinstance(job.payload.get("course_title"), str):
            course_title = str(job.payload.get("course_title") or "").strip()
        label = (
            f"Synthèse complète · {course_title}"
            if course_title
            else "Synthèse complète du cours"
        )
        return label, "course_regeneration"

    first_src = sources_by_id.get(source_ids[0]) if source_ids else None
    last_src = sources_by_id.get(source_ids[-1]) if source_ids else None
    primary_src = last_src or first_src
    src_kind = primary_src.source_kind if primary_src is not None else None

    names: list[str] = []
    for sid in source_ids:
        src_obj = sources_by_id.get(sid)
        if src_obj is not None and src_obj.original_filename:
            names.append(src_obj.original_filename)

    if len(names) > 1:
        lead = Path(names[0]).name if "/" not in names[0] else names[0]
        return f"{lead} (+{len(names) - 1} autre{'s' if len(names) > 2 else ''})", src_kind
    if len(names) == 1:
        return names[0], src_kind
    if job.job_kind == "ingest_source_batch" and len(source_ids) > 1:
        return f"Lot de {len(source_ids)} fichiers", src_kind
    return "Import de document", src_kind


@router.get("/jobs")
def list_user_ingestion_jobs(
    limit: int = Query(default=30, ge=1, le=100),
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, object]:
    """Renvoie les jobs d'ingestion récents et actifs pour l'Inbox global (zéro N+1, isolé par user_id)."""
    jobs = (
        db.execute(
            select(BackgroundJob)
            .where(
                BackgroundJob.user_id == current_user.id,
                BackgroundJob.job_kind.in_(
                    ["ingest_source", "ingest_source_batch", "regenerate_course_full"]
                ),
            )
            .order_by(BackgroundJob.created_at.desc())
            .limit(limit)
        )
        .scalars()
        .all()
    )

    if not jobs:
        return {"active_count": 0, "jobs": []}

    job_source_map: dict[str, list[str]] = {j.id: _collect_job_source_ids(j) for j in jobs}
    all_source_ids = list({sid for sids in job_source_map.values() for sid in sids})

    sources_by_id: dict[str, SourceDocument] = {}
    if all_source_ids:
        src_rows = (
            db.execute(
                select(SourceDocument).where(
                    SourceDocument.id.in_(all_source_ids),
                    SourceDocument.user_id == current_user.id,
                    SourceDocument.deleted_at.is_(None),
                )
            )
            .scalars()
            .all()
        )
        sources_by_id = {row.id: row for row in src_rows}

    candidate_course_ids: set[str] = set()
    for j in jobs:
        payload = j.payload or {}
        for cid_field in ("course_id", "target_course_id"):
            cid_val = payload.get(cid_field)
            if isinstance(cid_val, str) and cid_val:
                candidate_course_ids.add(cid_val)
    for src_row in sources_by_id.values():
        if src_row.target_course_id:
            candidate_course_ids.add(src_row.target_course_id)

    course_by_source_id: dict[str, str] = {}
    if all_source_ids:
        doc_rows = db.execute(
            select(CourseDocument.source_id, CourseDocument.course_id).where(
                CourseDocument.source_id.in_(all_source_ids),
                CourseDocument.user_id == current_user.id,
            )
        ).all()
        for s_id, c_id in doc_rows:
            if s_id and c_id:
                course_by_source_id[s_id] = c_id
                candidate_course_ids.add(c_id)

        direct_course_rows = db.execute(
            select(Course.source_id, Course.id).where(
                Course.source_id.in_(all_source_ids),
                Course.user_id == current_user.id,
                Course.deleted_at.is_(None),
            )
        ).all()
        for s_id, c_id in direct_course_rows:
            if s_id and c_id and s_id not in course_by_source_id:
                course_by_source_id[s_id] = c_id
                candidate_course_ids.add(c_id)

    courses_by_id: dict[str, Course] = {}
    if candidate_course_ids:
        course_rows = (
            db.execute(
                select(Course).where(
                    Course.id.in_(candidate_course_ids),
                    Course.user_id == current_user.id,
                    Course.deleted_at.is_(None),
                )
            )
            .scalars()
            .all()
        )
        courses_by_id = {c.id: c for c in course_rows}

    candidate_theme_ids: set[str] = {c.theme_id for c in courses_by_id.values() if c.theme_id}
    for src_row in sources_by_id.values():
        if src_row.theme_id:
            candidate_theme_ids.add(src_row.theme_id)

    themes_by_id: dict[str, Theme] = {}
    if candidate_theme_ids:
        theme_rows = (
            db.execute(
                select(Theme).where(
                    Theme.id.in_(candidate_theme_ids),
                    Theme.user_id == current_user.id,
                    Theme.deleted_at.is_(None),
                )
            )
            .scalars()
            .all()
        )
        themes_by_id = {t.id: t for t in theme_rows}

    candidate_subject_ids = {t.subject_id for t in themes_by_id.values() if t.subject_id}
    subjects_by_id: dict[str, Subject] = {}
    if candidate_subject_ids:
        subj_rows = (
            db.execute(
                select(Subject).where(
                    Subject.id.in_(candidate_subject_ids),
                    Subject.user_id == current_user.id,
                    Subject.deleted_at.is_(None),
                )
            )
            .scalars()
            .all()
        )
        subjects_by_id = {s_obj.id: s_obj for s_obj in subj_rows}

    serialized: list[dict[str, object]] = []
    active_count = 0
    for j in jobs:
        if j.status in {JobStatus.QUEUED.value, JobStatus.RUNNING.value}:
            active_count += 1
        sids = job_source_map[j.id]
        payload = j.payload or {}
        label, src_kind = _build_job_label(j, sids, sources_by_id)

        resolved_course: Course | None = None
        for cid_val in (payload.get("course_id"), payload.get("target_course_id")):
            if isinstance(cid_val, str) and cid_val in courses_by_id:
                resolved_course = courses_by_id[cid_val]
                break
        if resolved_course is None:
            for sid in reversed(sids):
                mapped_cid = course_by_source_id.get(sid)
                if mapped_cid and mapped_cid in courses_by_id:
                    resolved_course = courses_by_id[mapped_cid]
                    break

        resolved_theme_id = resolved_course.theme_id if resolved_course is not None else None
        if resolved_theme_id is None:
            for sid in reversed(sids):
                src_obj = sources_by_id.get(sid)
                if src_obj is not None and src_obj.theme_id:
                    resolved_theme_id = src_obj.theme_id
                    break
        resolved_theme = themes_by_id.get(resolved_theme_id) if resolved_theme_id else None
        resolved_subj = (
            subjects_by_id.get(resolved_theme.subject_id) if resolved_theme is not None else None
        )

        raw_target = payload.get("target_course_id")
        is_append = bool(
            (isinstance(raw_target, str) and raw_target)
            or any(
                (sources_by_id.get(sid) is not None and sources_by_id[sid].target_course_id)
                for sid in sids
            )
        )

        serialized.append(
            {
                "job_id": j.id,
                "job_kind": j.job_kind,
                "status": j.status,
                "progress_pct": j.progress_pct,
                "progress_message": j.progress_message,
                "last_error": j.last_error,
                "attempts": j.attempts,
                "max_attempts": j.max_attempts,
                "source_id": sids[-1] if sids else None,
                "source_ids": sids,
                "source_kind": src_kind,
                "label": label,
                "file_count": max(1, len(sids)),
                "is_append": is_append,
                "course_id": resolved_course.id if resolved_course is not None else None,
                "course_title": resolved_course.title if resolved_course is not None else None,
                "theme_id": resolved_theme.id if resolved_theme is not None else None,
                "theme_title": resolved_theme.title if resolved_theme is not None else None,
                "subject_id": resolved_subj.id if resolved_subj is not None else None,
                "subject_name": resolved_subj.name if resolved_subj is not None else None,
                "created_at": j.created_at.isoformat(),
                "updated_at": j.updated_at.isoformat(),
            }
        )

    return {"active_count": active_count, "jobs": serialized}


@router.post("/jobs/{job_id}/retry")
def retry_failed_ingestion_job(
    job_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, object]:
    """Relance en 1 clic un job échoué à partir du fichier intact conservé dans RawVault."""
    job = db.execute(
        select(BackgroundJob).where(
            BackgroundJob.id == job_id,
            BackgroundJob.user_id == current_user.id,
        )
    ).scalar_one_or_none()
    if job is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tâche introuvable.")

    job.status = JobStatus.QUEUED.value
    job.attempts = 0
    job.available_at = utc_now()
    job.last_error = None
    job.progress_pct = 0
    job.progress_message = "Relance planifiée..."
    job.updated_at = utc_now()

    for sid in _collect_job_source_ids(job):
        src = db.get(SourceDocument, sid)
        if (
            src is not None
            and src.user_id == current_user.id
            and src.ingestion_status != IngestionStatus.COMPLETED.value
        ):
            src.ingestion_status = IngestionStatus.QUEUED.value
            src.updated_at = utc_now()

    db.flush()
    out_id = job.id
    out_status = job.status
    db.commit()
    wake_flashback_worker()
    return {"job_id": out_id, "status": out_status}


@router.post("/jobs/{job_id}/cancel")
def cancel_ingestion_job(
    job_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, object]:
    """Arrête immédiatement un job en attente ou en cours appartenant à l'utilisateur."""
    job = db.execute(
        select(BackgroundJob).where(
            BackgroundJob.id == job_id,
            BackgroundJob.user_id == current_user.id,
        )
    ).scalar_one_or_none()
    if job is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tâche introuvable.")

    if job.status in {JobStatus.COMPLETED.value, JobStatus.CANCELLED.value}:
        return {"job_id": job.id, "status": job.status}

    now = utc_now()
    job.status = JobStatus.CANCELLED.value
    job.locked_at = None
    job.last_error = None
    job.progress_message = "Arrêté par l'utilisateur."
    job.updated_at = now

    for sid in _collect_job_source_ids(job):
        src = db.get(SourceDocument, sid)
        if (
            src is not None
            and src.user_id == current_user.id
            and src.ingestion_status != IngestionStatus.COMPLETED.value
        ):
            src.ingestion_status = IngestionStatus.FAILED.value
            src.updated_at = now

    db.flush()
    return {"job_id": job.id, "status": job.status}


@router.get("/figures/{anchor_id}")
def serve_extracted_course_figure(
    anchor_id: str,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
) -> FileResponse:
    """Sert une figure haute résolution extraite par l'OCR avec cloisonnement strict `user_id`."""
    anchor = db.execute(
        select(CitationAnchor).where(
            CitationAnchor.id == anchor_id,
            CitationAnchor.user_id == current_user.id,
            CitationAnchor.locator_kind == AnchorLocatorKind.FIGURE.value,
        )
    ).scalar_one_or_none()
    if anchor is None or not anchor.figure_storage_path:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Figure introuvable.")

    try:
        candidate = resolve_derived_user_file(
            settings.derived_storage_dir,
            user_id=current_user.id,
            relative_path=anchor.figure_storage_path,
        )
    except VaultAccessDeniedError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Fichier figure absent."
        ) from exc

    media_type, headers = build_safe_binary_headers(
        candidate,
        download_filename=candidate.name,
    )
    return FileResponse(
        path=candidate,
        media_type=media_type,
        headers=headers,
    )
