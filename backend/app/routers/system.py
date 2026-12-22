import asyncio
from contextlib import suppress
import os
from pathlib import Path
import signal

from typing import Literal
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import sessionmaker

from ..arena_jobs import arena_jobs
from ..brain_jobs import checkpoint_brain_index, run_brain_jobs_worker_loop
from ..config import Settings
from ..deps import current_user, get_sessions, get_settings, require_admin
from ..finance_funds import is_sync_task_running, stop_active_sync_task
from ..finance_warehouse import checkpoint_warehouse, warehouse_db_path
from ..google_audio_vertex import has_elevenlabs_audio_access, has_google_audio_access
from ..google_cloud import has_llm_access
from ..jarvis import build_jarvis_config_payload
from ..model_profiles import enrich_model_profile_via_searxng
from ..models import User
from ..offline_mode import (
    assert_online_provider,
    get_offline_mode_payload,
    is_offline_mode,
    set_offline_mode,
)
from ..providers import ProviderError
from ..sampling import PARAMETER_CATALOG
from ..schemas import CONVERSATION_THEMES
from ..visual_doc_jobs import visual_doc_jobs
from ..voice import GOOGLE_TTS_TONES, GOOGLE_TTS_VOICES, has_stt_access, has_tts_access, resolve_stt_provider, resolve_voice_name


router = APIRouter(tags=["system"])


class PrepareShutdownRequest(BaseModel):
    stop_process: bool = False


class SetOfflineModeRequest(BaseModel):
    offline: bool


def _is_running_in_docker() -> bool:
    return Path("/.dockerenv").exists()


def _count_active_chat_streams(request: Request) -> int:
    locks = getattr(request.app.state, "locks", None) or {}
    return sum(1 for lock in locks.values() if lock.locked())


@router.get("/api/health")
def health(sessions: sessionmaker = Depends(get_sessions)):
    with sessions() as db:
        db.execute(text("SELECT 1"))
    return {"status": "ok"}


def _resolve_lan_ca_cert_path() -> Path | None:
    env_override = (os.environ.get("CLAIR_LAN_CA_PATH") or "").strip()
    if env_override:
        explicit = Path(env_override)
        return explicit if explicit.is_file() else None
    for cand in (
        Path("/app/certs/clair-lan-ca.crt"),
        Path(__file__).resolve().parents[3] / ".certs" / "clair-lan-ca.crt",
    ):
        if cand.is_file():
            return cand
    return None


@router.get("/api/system/lan-ca.crt")
def download_lan_ca_certificate():
    """Télécharge le certificat public CA local (`mkcert`) pour approuver HTTPS sur mobile ou autre PC."""
    ca_path = _resolve_lan_ca_cert_path()
    if ca_path is None:
        raise HTTPException(
            404,
            "Aucun certificat LAN local trouvé. Lancez `./scripts/start.sh --lan` pour le générer.",
        )
    raw = ca_path.read_bytes()[:32768]
    try:
        decoded = raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise HTTPException(500, "Certificat CA local illisible.") from exc

    if "PRIVATE KEY" in decoded or "-----BEGIN CERTIFICATE-----" not in decoded:
        raise HTTPException(500, "Le fichier de certificat public CA est invalide.")

    return Response(
        content=raw,
        media_type="application/x-x509-ca-cert",
        headers={
            "Content-Disposition": 'attachment; filename="clair-lan-ca.crt"',
            "Cache-Control": "no-store",
        },
    )


@router.get("/api/config")
def config(settings: Settings = Depends(get_settings)):
    offline = is_offline_mode(settings)
    search_providers = []
    if not settings.demo_mode and not offline:
        if settings.searxng_url.strip():
            search_providers.append("searxng")
        if settings.enabled(settings.brave_api_key):
            search_providers.append("brave")
        if settings.duckduckgo_enabled:
            search_providers.append("duckduckgo_instant_answers")
    return {
        "models": settings.models,
        "default_model": settings.default_model,
        "demo_mode": settings.demo_mode,
        "offline_mode": offline,
        "themes": list(CONVERSATION_THEMES),
        "search_providers": search_providers,
        "image_prompt_model": settings.image_prompt_model,
        "skill_prompt_model": settings.skill_prompt_model,
        "image_models": settings.available_image_models,
        "default_image_model": settings.effective_default_image_model,
        "google_cloud_mode": settings.active_google_cloud_mode or "disabled",
        "features": {
            "chat": settings.demo_mode or has_llm_access(settings),
            "google_cloud": settings.google_cloud_enabled,
            "web_search": settings.web_search_enabled,
            "ocr": settings.enabled(settings.mistral_api_key),
            "image_generation": bool(settings.available_image_models),
            "sound_effects": has_elevenlabs_audio_access(settings) or has_google_audio_access(settings),
            "music_generation": has_elevenlabs_audio_access(settings) or has_google_audio_access(settings),
            "voice_studio": has_google_audio_access(settings),
            "tts": has_tts_access(settings),
            "stt": has_stt_access(settings),
        },
        "voice": {
            "voices": GOOGLE_TTS_VOICES,
            "tones": [{"id": t["id"], "label": t["label"]} for t in GOOGLE_TTS_TONES],
            "default_voice": resolve_voice_name(settings),
            "default_tone": "natural",
            "stt_provider": resolve_stt_provider(settings),
        },
        "jarvis": build_jarvis_config_payload(settings),
    }


class EnrichModelProfileRequest(BaseModel):
    model_id: str = Field(..., min_length=1, max_length=160)
    category: Literal["llm", "image"] = "llm"
    force: bool = False


def _has_valid_session(request: Request, settings: Settings) -> bool:
    try:
        current_user(request)
        return True
    except HTTPException:
        return False


@router.get("/api/models")
def models_directory(
    request: Request,
    refresh: bool = False,
    settings: Settings = Depends(get_settings),
):
    allow_refresh = bool(refresh and not is_offline_mode(settings) and _has_valid_session(request, settings))
    return {
        "models": settings.get_models(force_refresh=allow_refresh),
        "default_model": settings.default_model,
    }


@router.post("/api/models/enrich-profile")
async def enrich_model_profile_endpoint(
    body: EnrichModelProfileRequest,
    _user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
):
    assert_online_provider(settings, "l'enrichissement web d'un profil de modèle")
    try:
        profile = await enrich_model_profile_via_searxng(
            settings,
            body.model_id,
            category=body.category,
            force=body.force,
        )
    except ProviderError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {
        "model_id": body.model_id.strip(),
        "category": body.category,
        "profile": profile,
    }


@router.get("/api/models/{model_id:path}/parameters")
def model_parameters(
    model_id: str,
    request: Request,
    refresh: bool = False,
    settings: Settings = Depends(get_settings),
):
    from ..openrouter import is_safe_model_identifier

    if not is_safe_model_identifier(model_id):
        raise HTTPException(400, "Identifiant de modèle invalide.")
    allow_refresh = bool(refresh and not is_offline_mode(settings) and _has_valid_session(request, settings))
    supported = settings.get_model_supported_parameters(model_id, force_refresh=allow_refresh)
    supported_set = set(supported)
    return {
        "model": model_id,
        "supported_parameters": supported,
        "parameters": [
            {
                **param,
                "available": param["name"] in supported_set,
            }
            for param in PARAMETER_CATALOG
        ],
    }


@router.get("/api/system/shutdown-status")
def shutdown_status(
    request: Request,
    _admin: User = Depends(require_admin),
):
    engine = getattr(request.app.state, "engine", None)
    brain_task = getattr(request.app.state, "brain_worker_task", None)
    return {
        "shutting_down": bool(getattr(request.app.state, "shutting_down", False)),
        "active_chat_streams": _count_active_chat_streams(request),
        "active_arena_jobs": arena_jobs.count_active(),
        "brain_worker_running": bool(brain_task is not None and not brain_task.done()),
        "finance_sync_running": is_sync_task_running(),
        "running_in_docker": _is_running_in_docker(),
        "main_db_dialect": engine.dialect.name if engine is not None else "unknown",
    }


@router.post("/api/system/prepare-shutdown")
async def prepare_shutdown(
    body: PrepareShutdownRequest,
    request: Request,
    _admin: User = Depends(require_admin),
    settings: Settings = Depends(get_settings),
):
    """Gèle les nouvelles écritures, arrête proprement les tâches de fond, attend les streams actifs et flushe les BDDs."""
    request.app.state.shutting_down = True

    # 1. Arrêt coopératif de la boucle de synchro quotidienne + synchro Finance en cours
    sync_loop = getattr(request.app.state, "sync_task", None)
    if sync_loop is not None and not sync_loop.done():
        sync_loop.cancel()
        with suppress(asyncio.CancelledError, Exception):
            await asyncio.wait_for(asyncio.shield(sync_loop), timeout=3.0)
        request.app.state.sync_task = None

    finance_sync_stopped = await stop_active_sync_task(timeout_seconds=12.0)
    from ..finance_ticker_sync import stop_active_ticker_syncs

    finance_ticker_sync_stopped = await stop_active_ticker_syncs(timeout_seconds=6.0)
    finance_sync_stopped = bool(finance_sync_stopped and finance_ticker_sync_stopped)

    # 2. Arrêt coopératif du worker Deuxième Cerveau et mise en pause des débats Arène actifs
    brain_worker_stopped = True
    brain_task = getattr(request.app.state, "brain_worker_task", None)
    if brain_task is not None and not brain_task.done():
        brain_task.cancel()
        with suppress(asyncio.CancelledError, Exception):
            await asyncio.wait_for(asyncio.shield(brain_task), timeout=5.0)
        brain_worker_stopped = brain_task.done()
        if brain_worker_stopped:
            request.app.state.brain_worker_task = None

    arena_jobs_cancelled = await arena_jobs.cancel_all(timeout_seconds=5.0)
    visual_doc_jobs_paused = await visual_doc_jobs.pause_all(request.app.state.sessions, timeout_seconds=5.0)
    from ..flashback.worker_loop import pause_all_fb_jobs_sync

    fb_task = getattr(request.app.state, "fb_worker_task", None)
    if fb_task is not None and not fb_task.done():
        fb_task.cancel()
        with suppress(asyncio.CancelledError, Exception):
            await asyncio.wait_for(asyncio.shield(fb_task), timeout=4.0)
        if fb_task.done():
            request.app.state.fb_worker_task = None
    fb_jobs_paused = await asyncio.to_thread(pause_all_fb_jobs_sync, request.app.state.sessions)

    # 3. Attendre la fin des streams de tchat actifs (borné à 12 s)
    deadline = asyncio.get_running_loop().time() + 12.0
    while _count_active_chat_streams(request) > 0 and asyncio.get_running_loop().time() < deadline:
        await asyncio.sleep(0.25)
    remaining_streams = _count_active_chat_streams(request)

    # 4. Drain du worker SQLite Finance, sauvegarde JSON redondante portefeuilles/watchlists et checkpoint WAL
    from ..finance_user_backup import backup_finance_user_tables_json
    from ..finance_worker import shutdown_finance_worker

    await asyncio.to_thread(shutdown_finance_worker, wait=True)
    db_warehouse_path = warehouse_db_path(settings)
    finance_backup_ok = False
    finance_backup_counts: dict[str, int] = {}
    try:
        backup_path = await asyncio.to_thread(
            backup_finance_user_tables_json,
            db_warehouse_path,
            backup_dir=settings.resolved_finance_backup_dir,
        )
        if backup_path is not None and backup_path.exists():
            import json as _json

            meta = _json.loads(backup_path.read_text(encoding="utf-8"))
            if isinstance(meta, dict) and isinstance(meta.get("counts"), dict):
                finance_backup_counts = {str(k): int(v) for k, v in meta["counts"].items()}
            finance_backup_ok = True
    except Exception:
        finance_backup_ok = False

    warehouse_ckpt = await asyncio.to_thread(checkpoint_warehouse, db_warehouse_path)
    brain_ckpt = await asyncio.to_thread(checkpoint_brain_index, settings.resolved_brain_data_dir)
    try:
        from ..book_comic_jobs import cancel_all_comic_jobs
        from ..book_sources_jobs import cancel_all_sources_jobs
        from ..book_backup import backup_all_users_books_to_disk

        cancel_all_comic_jobs()
        cancel_all_sources_jobs()
        await asyncio.to_thread(backup_all_users_books_to_disk, request.app.state.sessions, settings, reason="shutdown")
    except Exception:
        pass
    try:
        from ..writing_vault import backup_all_users_writing_to_disk

        await asyncio.to_thread(backup_all_users_writing_to_disk, request.app.state.sessions, settings)
    except Exception:
        pass

    # 5. Flush / checkpoint de la base principale
    main_db_flushed = False
    engine = getattr(request.app.state, "engine", None)
    if engine is not None:
        if engine.dialect.name == "sqlite":
            with engine.connect() as conn:
                conn.execute(text("PRAGMA wal_checkpoint(TRUNCATE)"))
                conn.commit()
            main_db_flushed = True
        else:
            with engine.connect() as conn:
                conn.execute(text("SELECT 1"))
                conn.commit()
            main_db_flushed = True

    in_docker = _is_running_in_docker()
    process_stopping = bool(body.stop_process and not in_docker)
    if process_stopping:
        loop = asyncio.get_running_loop()
        loop.call_later(0.4, lambda: os.kill(os.getpid(), signal.SIGTERM))

    return {
        "status": "ready_to_quit",
        "shutting_down": True,
        "running_in_docker": in_docker,
        "finance_sync_stopped": finance_sync_stopped,
        "brain_worker_stopped": brain_worker_stopped,
        "arena_jobs_cancelled": arena_jobs_cancelled,
        "visual_doc_jobs_paused": visual_doc_jobs_paused,
        "flashback_jobs_paused": fb_jobs_paused,
        "active_chat_streams_remaining": remaining_streams,
        "warehouse_checkpoint": warehouse_ckpt,
        "finance_backup_ok": finance_backup_ok,
        "finance_backup_counts": finance_backup_counts,
        "brain_checkpoint": brain_ckpt,
        "main_db_flushed": main_db_flushed,
        "process_stopping": process_stopping,
    }


@router.post("/api/system/resume")
async def resume_after_shutdown(
    request: Request,
    _admin: User = Depends(require_admin),
    settings: Settings = Depends(get_settings),
):
    """Lève le gel des écritures et relance le worker Brain si l'administrateur poursuit la session."""
    request.app.state.shutting_down = False
    from ..finance_ticker_sync import resume_ticker_syncs

    resume_ticker_syncs()
    brain_task = getattr(request.app.state, "brain_worker_task", None)
    if brain_task is None or brain_task.done():
        request.app.state.brain_worker_task = asyncio.create_task(run_brain_jobs_worker_loop(settings))
    from ..flashback.worker_loop import resume_paused_fb_jobs_sync, run_flashback_worker_loop

    await asyncio.to_thread(resume_paused_fb_jobs_sync, request.app.state.sessions)
    fb_task = getattr(request.app.state, "fb_worker_task", None)
    if fb_task is None or fb_task.done():
        request.app.state.fb_worker_task = asyncio.create_task(
            run_flashback_worker_loop(request.app.state.engine, request.app.state.sessions, settings)
        )
    if not settings.demo_mode and settings.finance_exchange_auto_sync_enabled:
        sync_task = getattr(request.app.state, "sync_task", None)
        if sync_task is None or sync_task.done():
            from ..finance_funds import run_daily_exchange_catalog_sync_loop

            request.app.state.sync_task = asyncio.create_task(run_daily_exchange_catalog_sync_loop(settings))
    return {"status": "running", "shutting_down": False}


@router.get("/api/system/offline-mode")
def get_offline_mode_status(
    _user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
):
    """Retourne l'état courant du Mode Hors-Ligne utilisateur global."""
    return get_offline_mode_payload(settings)


@router.post("/api/system/offline-mode")
async def update_offline_mode_status(
    body: SetOfflineModeRequest,
    request: Request,
    _user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
):
    """Active ou désactive le Mode Hors-Ligne global et met en pause/reprend les jobs réseau."""
    payload = set_offline_mode(settings, body.offline)
    request.app.state.offline_mode = bool(body.offline)

    if body.offline:
        from ..finance_ticker_sync import stop_active_ticker_syncs
        from ..flashback.worker_loop import pause_all_fb_jobs_sync

        with suppress(Exception):
            await stop_active_sync_task(timeout_seconds=4.0)
        with suppress(Exception):
            await stop_active_ticker_syncs(timeout_seconds=3.0)
        with suppress(Exception):
            await arena_jobs.cancel_all(timeout_seconds=3.0)
        with suppress(Exception):
            await visual_doc_jobs.pause_all(request.app.state.sessions, timeout_seconds=3.0)
        with suppress(Exception):
            await asyncio.to_thread(pause_all_fb_jobs_sync, request.app.state.sessions)
    else:
        from ..finance_ticker_sync import resume_ticker_syncs
        from ..flashback.worker_loop import resume_paused_fb_jobs_sync

        with suppress(Exception):
            resume_ticker_syncs()
        with suppress(Exception):
            await asyncio.to_thread(resume_paused_fb_jobs_sync, request.app.state.sessions)

    return payload


