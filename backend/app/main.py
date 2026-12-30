import asyncio
import logging
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from .api_key_vault import ApiKeyVault
from .config import Settings
from .db_bootstrap import bootstrap_database
from .deps import check_model, claim, current_user, get_conversation, require_admin
from .finance_eodhd_usage import configure_usage_db
from .finance_funds import configure_sync_state_db, stop_active_sync_task
from .finance_warehouse import checkpoint_warehouse, warehouse_db_path
from .ai_tier import request_ai_tier_scope
from .ai_usage import configure_ai_usage_sessions, infer_component_from_path, usage_context
from .offline_mode import OFFLINE_ERROR_CODE, OfflineModeError, is_offline_mode, request_offline_scope
from .routers import (
    admin,
    admin_usage,
    agent_teams,
    arena,
    attachments,
    auth,
    blogs,
    books,
    writing,
    writing_auto,
    writing_workshops,
    interior,
    brain,
    code_studio,
    components,
    conversations,
    courses,
    doc_reader,
    family,
    finance as finance_router,
    finance_backups as finance_backups_router,
    finance_game as finance_game_router,
    finance_portfolio as finance_portfolio_router,
    finance_slides as finance_slides_router,
    hermes,
    hermes_mcp,
    images,
    jarvis,
    language,
    memories,
    messages,
    miniature_paint,
    pages,
    presentations,
    research_reports,
    settings as settings_router,
    skills,
    sounds,
    system,
    topics,
    videos,
    visual_docs,
    voice,
)
from .serializers import (
    IMAGE_ASPECT_RATIOS,
    MAX_GENERATED_IMAGES,
    MAX_SKILL_COUNT,
    MAX_SKILL_CONTEXT_CHARS,
    attachment_json,
    blog_json,
    blog_post_json,
    conversation_json,
    extract_mentioned_skills,
    generated_image_json,
    message_json,
    skill_json,
    sse,
    stamp,
    user_json,
)


def _engine_pool_kwargs(db_url: str) -> dict[str, object]:
    """Configure les options du moteur SQLAlchemy selon le pilote (SQLite WAL vs pool PostgreSQL multi-onglets)."""
    if db_url.startswith("sqlite"):
        return {"connect_args": {"check_same_thread": False, "timeout": 30}}
    return {
        "pool_size": 12,
        "max_overflow": 24,
        "pool_timeout": 30,
    }


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    settings.models  # Fail early with a useful configuration error.

    upload_dir = settings.app_data_dir.resolve() / "uploads"
    upload_dir.mkdir(parents=True, exist_ok=True)

    kwargs = _engine_pool_kwargs(settings.db_url)
    engine = create_engine(settings.db_url, pool_pre_ping=True, **kwargs)
    if settings.db_url.startswith("sqlite"):
        @event.listens_for(engine, "connect")
        def sqlite_pragmas(connection, _):
            connection.execute("PRAGMA foreign_keys=ON")
            connection.execute("PRAGMA journal_mode=WAL")
            connection.execute("PRAGMA synchronous=FULL")
            connection.execute("PRAGMA mmap_size=0")

    sessions = sessionmaker(engine, expire_on_commit=False)
    vault = ApiKeyVault(sessions=sessions, app_data_dir=settings.app_data_dir)
    settings.attach_vault(vault)
    locks: dict[str, asyncio.Lock] = {}
    login_failures: dict[str, tuple[int, float]] = {}
    sudo_failures: dict[str, tuple[int, float]] = {}

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        bootstrap_database(engine, sessions, settings)
        configure_ai_usage_sessions(sessions)
        settings._sync_vault_overrides(force_reload=True)
        fin_db_path = warehouse_db_path(settings)
        configure_usage_db(fin_db_path)
        configure_sync_state_db(fin_db_path)
        sync_task: asyncio.Task[None] | None = None
        if (
            not settings.demo_mode
            and settings.finance_exchange_auto_sync_enabled
        ):
            from .finance_funds import run_daily_exchange_catalog_sync_loop

            sync_task = asyncio.create_task(run_daily_exchange_catalog_sync_loop(settings))
            _app.state.sync_task = sync_task
        from .brain_jobs import run_brain_jobs_worker_loop
        from .flashback.worker_loop import (
            pause_all_fb_jobs_sync,
            recover_interrupted_fb_jobs_on_startup,
            run_flashback_worker_loop,
        )
        from .visual_doc_jobs import recover_interrupted_jobs_on_startup, visual_doc_jobs

        recover_interrupted_jobs_on_startup(sessions)
        recover_interrupted_fb_jobs_on_startup(sessions)
        brain_worker_task: asyncio.Task[None] = asyncio.create_task(run_brain_jobs_worker_loop(settings))
        _app.state.brain_worker_task = brain_worker_task
        fb_worker_task: asyncio.Task[None] = asyncio.create_task(
            run_flashback_worker_loop(engine, sessions, settings)
        )
        _app.state.fb_worker_task = fb_worker_task
        try:
            yield
        finally:
            with suppress(Exception):
                await visual_doc_jobs.pause_all(sessions, timeout_seconds=5.0)
            fb_worker_task.cancel()
            with suppress(asyncio.CancelledError):
                await fb_worker_task
            with suppress(Exception):
                pause_all_fb_jobs_sync(sessions)
            brain_worker_task.cancel()
            with suppress(asyncio.CancelledError):
                await brain_worker_task
            if sync_task is not None:
                sync_task.cancel()
                with suppress(asyncio.CancelledError):
                    await sync_task
            with suppress(Exception):
                await stop_active_sync_task(timeout_seconds=8.0)
            with suppress(Exception):
                from .finance_ticker_sync import stop_active_ticker_syncs

                await stop_active_ticker_syncs(timeout_seconds=6.0)
            with suppress(Exception):
                from .finance_worker import shutdown_finance_worker

                await asyncio.wait_for(
                    asyncio.to_thread(shutdown_finance_worker, wait=True),
                    timeout=15.0,
                )
            with suppress(Exception):
                from .finance_user_backup import backup_finance_user_tables_json

                await asyncio.to_thread(
                    backup_finance_user_tables_json,
                    fin_db_path,
                    backup_dir=settings.resolved_finance_backup_dir,
                    reason="shutdown",
                )
            with suppress(Exception):
                ckpt = await asyncio.to_thread(checkpoint_warehouse, fin_db_path)
                if ckpt.get("busy"):
                    logging.getLogger("uvicorn.error").warning(
                        "Checkpoint WAL finance_warehouse incomplet à l'arrêt (busy=%s, frames=%s)",
                        ckpt.get("busy"),
                        ckpt.get("log_frames"),
                    )
            configure_usage_db(None)
            configure_sync_state_db(None)
            configure_ai_usage_sessions(None)
            engine.dispose()

    app = FastAPI(title="monClair", version="0.1.0", lifespan=lifespan)
    app.state.settings = settings
    app.state.sessions = sessions
    app.state.vault = vault
    app.state.engine = engine
    app.state.locks = locks
    app.state.login_failures = login_failures
    app.state.sudo_failures = sudo_failures
    app.state.upload_dir = upload_dir
    app.state.shutting_down = False
    app.state.offline_mode = is_offline_mode(settings)
    app.state.sync_task = None

    @app.exception_handler(OfflineModeError)
    async def handle_offline_mode_error(_request: Request, exc: OfflineModeError):
        return JSONResponse(
            {"detail": str(exc), "code": OFFLINE_ERROR_CODE},
            status_code=503,
        )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Content-Type", "X-Clair-Offline", "X-Clair-Ai-Tier", "X-Clair-Ai-Model", "X-Clair-Ai-Effort"],
    )

    @app.middleware("http")
    async def check_request_origin(request: Request, call_next):
        settings.refresh_from_env_file()
        server_offline = bool(getattr(app.state, "offline_mode", False)) or is_offline_mode(settings)
        effective_offline = "1" if server_offline else request.headers.get("x-clair-offline")
        usage_comp, usage_op = infer_component_from_path(request.url.path)
        with (
            request_offline_scope(effective_offline),
            request_ai_tier_scope(
                request.headers.get("x-clair-ai-tier"),
                request.headers.get("x-clair-ai-model"),
                request.headers.get("x-clair-ai-effort"),
            ),
            usage_context(component=usage_comp, operation=usage_op),
        ):
            if request.url.path == "/api/hermes/mcp" or request.url.path.startswith("/api/hermes/mcp/"):
                return await call_next(request)
            origin = request.headers.get("origin")
            if request.method in {"POST", "PUT", "PATCH", "DELETE"} and origin not in settings.origins:
                return JSONResponse({"detail": "Origine de requête refusée"}, status_code=403)
            if (
                getattr(app.state, "shutting_down", False)
                and request.method in {"POST", "PUT", "PATCH", "DELETE"}
                and request.url.path not in {"/api/system/prepare-shutdown", "/api/system/resume", "/api/auth/logout"}
            ):
                return JSONResponse(
                    {"detail": "Arrêt propre en cours : les nouvelles écritures sont gelées pour protéger les bases de données."},
                    status_code=503,
                )
            return await call_next(request)

    # Enregistrement modulaire des routeurs d'API
    app.include_router(system.router)
    app.include_router(auth.router)
    app.include_router(family.router)
    app.include_router(admin.router)
    app.include_router(admin_usage.router)
    app.include_router(conversations.router)
    app.include_router(messages.router)
    app.include_router(research_reports.router)
    app.include_router(skills.router)
    app.include_router(memories.router)
    app.include_router(attachments.router)
    app.include_router(images.router)
    app.include_router(sounds.router)
    app.include_router(blogs.router)
    app.include_router(books.router)
    app.include_router(writing.router)
    app.include_router(writing_workshops.router)
    app.include_router(writing_auto.router)
    app.include_router(interior.router)
    app.include_router(doc_reader.router)
    app.include_router(settings_router.router)
    app.include_router(agent_teams.router)
    app.include_router(arena.router)
    app.include_router(topics.router)
    app.include_router(pages.router)
    app.include_router(components.router)
    app.include_router(presentations.router)
    app.include_router(courses.router)
    app.include_router(language.router)
    app.include_router(code_studio.router)
    app.include_router(brain.router)
    app.include_router(hermes.router)
    app.include_router(hermes_mcp.router)
    app.include_router(videos.router)
    app.include_router(visual_docs.router)
    app.include_router(voice.router)
    app.include_router(jarvis.router)
    app.include_router(miniature_paint.router)
    app.include_router(finance_router.router, prefix="/api/finance", tags=["finance"])
    app.include_router(finance_game_router.router, prefix="/api/finance/game", tags=["finance-game"])
    app.include_router(finance_portfolio_router.router, prefix="/api/finance/portfolios", tags=["finance-portfolio"])
    app.include_router(finance_slides_router.router, prefix="/api/finance/slides", tags=["finance-slides"])
    app.include_router(finance_backups_router.router, prefix="/api/finance/backups", tags=["finance-backups"])
    from .flashback.routers import include_flashback_routers

    include_flashback_routers(app)

    return app


app = create_app()
