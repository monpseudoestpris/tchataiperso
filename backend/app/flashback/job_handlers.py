"""Enregistrement idempotent des handlers de jobs d'arrière-plan Flashback (`fb_background_jobs`)."""

from __future__ import annotations

from app.flashback.ai import VertexGenAiAdapter
from app.flashback.config_adapter import FlashbackSettingsAdapter
from app.flashback.course_synthesizer import (
    REGENERATE_JOB_KIND,
    run_full_course_regeneration_job,
)
from app.flashback.db_compat import FlashbackDbAdapter
from app.flashback.ingestion.pipeline import SourceIngestionPipeline
from app.flashback.worker_loop import JobProgressCallback, register_fb_job_handler


def _handle_ingest_source(
    db_adapter: FlashbackDbAdapter,
    settings: FlashbackSettingsAdapter,
    user_id: str,
    payload: dict[str, object],
    on_progress: JobProgressCallback,
) -> dict[str, object]:
    source_id = str(payload.get("source_id") or "").strip()
    if not source_id:
        raise ValueError("source_id manquant pour le job ingest_source.")
    pipeline = SourceIngestionPipeline(settings=settings, db_manager=db_adapter)
    course_id = pipeline.run_for_source(
        source_id=source_id,
        user_id=user_id,
        on_progress=on_progress,
    )
    return {"course_id": course_id}


def _handle_ingest_source_batch(
    db_adapter: FlashbackDbAdapter,
    settings: FlashbackSettingsAdapter,
    user_id: str,
    payload: dict[str, object],
    on_progress: JobProgressCallback,
) -> dict[str, object]:
    raw_ids = payload.get("source_ids")
    source_ids = (
        [str(item) for item in raw_ids if isinstance(item, str) and item]
        if isinstance(raw_ids, list)
        else []
    )
    if not source_ids:
        raise ValueError("source_ids manquant ou vide pour le job ingest_source_batch.")
    raw_target = payload.get("target_course_id")
    target_cid = str(raw_target) if isinstance(raw_target, str) and raw_target else None
    pipeline = SourceIngestionPipeline(settings=settings, db_manager=db_adapter)
    course_id = pipeline.run_for_source_batch(
        source_ids=source_ids,
        user_id=user_id,
        target_course_id=target_cid,
        on_progress=on_progress,
    )
    return {"course_id": course_id}


def _handle_regenerate_course_full(
    db_adapter: FlashbackDbAdapter,
    settings: FlashbackSettingsAdapter,
    user_id: str,
    payload: dict[str, object],
    on_progress: JobProgressCallback,
) -> dict[str, object]:
    target_cid = str(payload.get("course_id") or "").strip()
    if not target_cid:
        raise ValueError("course_id manquant pour la régénération complète du cours.")
    course_id = run_full_course_regeneration_job(
        db_adapter,
        settings=settings,
        user_id=user_id,
        course_id=target_cid,
        ai_adapter=VertexGenAiAdapter(settings),
        on_progress=on_progress,
    )
    return {"course_id": course_id}


def register_default_flashback_job_handlers() -> None:
    """Enregistre de façon idempotente les 3 handlers d'ingestion et de régénération complète."""
    register_fb_job_handler("ingest_source", _handle_ingest_source)
    register_fb_job_handler("ingest_source_batch", _handle_ingest_source_batch)
    register_fb_job_handler(REGENERATE_JOB_KIND, _handle_regenerate_course_full)


register_default_flashback_job_handlers()

__all__ = ["register_default_flashback_job_handlers"]
