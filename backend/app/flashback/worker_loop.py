"""Worker asynchrone coopératif pour `fb_background_jobs`, intégré à `lifespan` et `prepare-shutdown`."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from datetime import timedelta
import logging
import threading
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from ..config import Settings
from .config_adapter import FlashbackSettingsAdapter
from .db_compat import FlashbackDbAdapter
from .models import FbBackgroundJob, FbSourceDocument, IngestionStatus, JobStatus, utc_now

_logger = logging.getLogger("uvicorn.error")

JobProgressCallback = Callable[[int, str], None]
JobHandlerFn = Callable[
    [FlashbackDbAdapter, FlashbackSettingsAdapter, str, dict[str, Any], JobProgressCallback],
    dict[str, Any] | None,
]

_JOB_HANDLERS: dict[str, JobHandlerFn] = {}
_WAKE_LOCK = threading.Lock()
_WAKE_State: tuple[asyncio.AbstractEventLoop | None, asyncio.Event | None] = (None, None)


class FlashbackJobCancelledError(Exception):
    """Signal interne levé lorsqu'un job est annulé ou mis en pause coopérativement."""


def register_fb_job_handler(job_kind: str, handler: JobHandlerFn) -> None:
    _JOB_HANDLERS[job_kind] = handler


def wake_flashback_worker() -> None:
    """Réveille immédiatement la boucle async du worker Flashback sans polling inutile."""
    with _WAKE_LOCK:
        loop, evt = _WAKE_State
    if loop is not None and evt is not None and not loop.is_closed():
        try:
            loop.call_soon_threadsafe(evt.set)
        except RuntimeError:
            pass


def recover_interrupted_fb_jobs_on_startup(sessions: sessionmaker) -> int:
    """Bascule en `paused` tout job resté `running` après un arrêt brutal (zéro boucle infinie coûteuse)."""
    now_ts = utc_now()
    recovered = 0
    with sessions() as db:
        running_jobs = list(
            db.scalars(
                select(FbBackgroundJob).where(FbBackgroundJob.status == JobStatus.RUNNING.value)
            )
        )
        for job in running_jobs:
            job.status = JobStatus.PAUSED.value
            job.locked_at = None
            job.progress_message = "Interrompu au redémarrage serveur (prêt à reprendre)."
            job.updated_at = now_ts
            recovered += 1
        if recovered:
            db.commit()
    return recovered


def pause_all_fb_jobs_sync(sessions: sessionmaker) -> int:
    """Met en pause coopérativement les jobs en file ou en cours lors de `prepare-shutdown`."""
    now_ts = utc_now()
    paused = 0
    with sessions() as db:
        active_jobs = list(
            db.scalars(
                select(FbBackgroundJob).where(
                    FbBackgroundJob.status.in_((JobStatus.QUEUED.value, JobStatus.RUNNING.value))
                )
            )
        )
        for job in active_jobs:
            job.status = JobStatus.PAUSED.value
            job.locked_at = None
            job.progress_message = "Mis en pause pour arrêt propre du serveur."
            job.updated_at = now_ts
            paused += 1
        if paused:
            db.commit()
    return paused


def resume_paused_fb_jobs_sync(sessions: sessionmaker) -> int:
    """Remet en file `queued` les jobs mis en pause lors d'un `POST /api/system/resume`."""
    now_ts = utc_now()
    resumed = 0
    with sessions() as db:
        paused_jobs = list(
            db.scalars(
                select(FbBackgroundJob).where(FbBackgroundJob.status == JobStatus.PAUSED.value)
            )
        )
        for job in paused_jobs:
            job.status = JobStatus.QUEUED.value
            job.available_at = now_ts
            job.progress_message = "Reprise en file d'attente..."
            job.updated_at = now_ts
            resumed += 1
        if resumed:
            db.commit()
    if resumed:
        wake_flashback_worker()
    return resumed


class FlashbackWorkerRuntime:
    """Exécuteur synchrone unitaire pour `FbBackgroundJob` (utilisable en threadpool ou en test direct)."""

    def __init__(
        self,
        db_adapter: FlashbackDbAdapter,
        settings: FlashbackSettingsAdapter,
    ) -> None:
        self._db = db_adapter
        self._settings = settings

    def process_next_available_job(self) -> bool:
        claimed = self._claim_one_job()
        if claimed is None:
            return False
        self._execute_claimed_job(claimed)
        return True

    def _claim_one_job(self) -> tuple[str, str, str, dict[str, Any], int, int] | None:
        now_ts = utc_now()
        is_pg = self._db.engine.dialect.name == "postgresql"
        with self._db.session_scope() as s:
            stmt = (
                select(FbBackgroundJob)
                .where(
                    FbBackgroundJob.status == JobStatus.QUEUED.value,
                    FbBackgroundJob.available_at <= now_ts,
                )
                .order_by(FbBackgroundJob.priority.asc(), FbBackgroundJob.available_at.asc())
                .limit(1)
            )
            if is_pg:
                stmt = stmt.with_for_update(skip_locked=True)
            job = s.execute(stmt).scalar_one_or_none()
            if job is None:
                return None

            job.status = JobStatus.RUNNING.value
            job.attempts += 1
            job.locked_at = now_ts
            job.progress_pct = max(job.progress_pct, 10)
            job.progress_message = "Traitement en cours..."
            job.updated_at = now_ts
            s.flush()
            return (
                job.id,
                job.user_id,
                job.job_kind,
                dict(job.payload or {}),
                job.attempts,
                job.max_attempts,
            )

    def _execute_claimed_job(
        self, claimed: tuple[str, str, str, dict[str, Any], int, int]
    ) -> None:
        job_id, user_id, job_kind, payload, attempts, max_attempts = claimed

        def _report_progress(pct: int, msg: str) -> None:
            self._update_progress(job_id=job_id, progress_pct=pct, message=msg)

        try:
            from app.ai_usage import usage_context

            handler = _JOB_HANDLERS.get(job_kind)
            if handler is None:
                raise ValueError(f"Type de job Flashback inconnu : '{job_kind}'.")
            with usage_context(component="flashback", operation=f"job/{job_kind}", user_id=user_id):
                extra = handler(self._db, self._settings, user_id, payload, _report_progress)
            self._mark_completed(
                job_id=job_id,
                message="Traitement terminé sans perte.",
                extra_payload=extra,
            )
        except FlashbackJobCancelledError:
            _logger.info("Job Flashback %s interrompu coopérativement.", job_id)
        except Exception as exc:
            _logger.exception(
                "Échec du job Flashback %s (%s, tentative %s/%s)",
                job_id,
                job_kind,
                attempts,
                max_attempts,
            )
            self._mark_failed_or_retry(
                job_id=job_id,
                payload=payload,
                attempts=attempts,
                max_attempts=max_attempts,
                error_summary=f"{type(exc).__name__}: {str(exc)[:400]}",
            )

    def _update_progress(self, *, job_id: str, progress_pct: int, message: str) -> None:
        bounded = max(0, min(100, progress_pct))
        with self._db.session_scope() as s:
            job = s.get(FbBackgroundJob, job_id)
            if job is None:
                return
            if job.status in {JobStatus.CANCELLED.value, JobStatus.PAUSED.value}:
                raise FlashbackJobCancelledError()
            if job.status != JobStatus.RUNNING.value:
                return
            job.progress_pct = bounded
            job.progress_message = message[:255]
            job.updated_at = utc_now()

    def _mark_completed(
        self,
        *,
        job_id: str,
        message: str,
        extra_payload: dict[str, Any] | None = None,
    ) -> None:
        with self._db.session_scope() as s:
            job = s.get(FbBackgroundJob, job_id)
            if job is None or job.status in {JobStatus.CANCELLED.value, JobStatus.PAUSED.value}:
                return
            if extra_payload:
                merged = dict(job.payload or {})
                merged.update(extra_payload)
                job.payload = merged
            job.status = JobStatus.COMPLETED.value
            job.progress_pct = 100
            job.progress_message = message[:255]
            job.last_error = None
            job.locked_at = None
            job.updated_at = utc_now()

    def _mark_failed_or_retry(
        self,
        *,
        job_id: str,
        payload: dict[str, Any],
        attempts: int,
        max_attempts: int,
        error_summary: str,
    ) -> None:
        now_ts = utc_now()
        with self._db.session_scope() as s:
            job = s.get(FbBackgroundJob, job_id)
            if job is None or job.status in {JobStatus.CANCELLED.value, JobStatus.PAUSED.value}:
                return
            job.last_error = error_summary
            job.locked_at = None
            job.updated_at = now_ts
            if attempts < max_attempts:
                backoff_seconds = min(120, 5 * (2 ** (attempts - 1)))
                job.status = JobStatus.QUEUED.value
                job.available_at = now_ts + timedelta(seconds=backoff_seconds)
                job.progress_message = f"Nouvelle tentative planifiée dans {backoff_seconds}s..."
            else:
                job.status = JobStatus.FAILED.value
                job.progress_message = "Échec après épuisement des tentatives."
                source_ids: list[str] = []
                single_sid = payload.get("source_id")
                if isinstance(single_sid, str) and single_sid:
                    source_ids.append(single_sid)
                batch_sids = payload.get("source_ids")
                if isinstance(batch_sids, list):
                    source_ids.extend(str(x) for x in batch_sids if isinstance(x, str) and x)
                for sid in source_ids:
                    src = s.get(FbSourceDocument, sid)
                    if src is not None and src.ingestion_status != IngestionStatus.COMPLETED.value:
                        src.ingestion_status = IngestionStatus.FAILED.value
                        src.updated_at = now_ts


async def run_flashback_worker_loop(
    engine: Any,
    sessions: sessionmaker,
    clair_settings: Settings,
) -> None:
    """Boucle asynchrone coopérative exécutée dans `lifespan` de monClair."""
    global _WAKE_State
    loop = asyncio.get_running_loop()
    wake_evt = asyncio.Event()
    with _WAKE_LOCK:
        _WAKE_State = (loop, wake_evt)

    db_adapter = FlashbackDbAdapter(engine, sessions)
    fb_settings = FlashbackSettingsAdapter(clair_settings)
    runtime = FlashbackWorkerRuntime(db_adapter, fb_settings)

    try:
        while True:
            processed = await asyncio.to_thread(runtime.process_next_available_job)
            if processed:
                await asyncio.sleep(0)
                continue
            wake_evt.clear()
            try:
                await asyncio.wait_for(wake_evt.wait(), timeout=1.5)
            except asyncio.TimeoutError:
                pass
    except asyncio.CancelledError:
        raise
    finally:
        with _WAKE_LOCK:
            if _WAKE_State[1] is wake_evt:
                _WAKE_State = (None, None)
