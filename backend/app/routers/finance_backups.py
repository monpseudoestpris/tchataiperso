"""Routeur REST des Sauvegardes Complètes & Intégrité Finance (`/api/finance/backups/*`).

100 % actif en Mode Hors-Ligne (zéro appel réseau externe), strictement isolé par `user_id`.
"""

from __future__ import annotations

import asyncio
import datetime
import time
from typing import Any

from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import sessionmaker

from ..config import Settings
from ..deps import current_user, get_sessions, get_settings, get_upload_dir, require_admin
from ..finance_full_backup import (
    MAX_UPLOAD_ARCHIVE_BYTES,
    build_user_finance_backup_zip,
    create_warehouse_online_backup,
    get_user_finance_backup_status,
    preview_finance_backup_archive,
    restore_finance_backup_archive,
    restore_user_from_history_snapshot,
)
from ..finance_user_backup import backup_finance_user_tables_json
from ..finance_warehouse import warehouse_db_path
from ..models import User

router = APIRouter()

_SNAPSHOT_COOLDOWN_SEC = 60.0
_SNAPSHOT_LAST_BY_USER: dict[str, float] = {}


class FinanceZipExportIn(BaseModel):
    include_files: bool = True
    browser_preferences: dict[str, Any] | None = None


class FinanceSnapshotIn(BaseModel):
    reason: str = Field(default="manual", min_length=1, max_length=40)


class FinanceHistoryRestoreIn(BaseModel):
    mode: str = Field(default="merge", pattern="^(merge|replace)$")
    dry_run: bool = False


@router.get("/status")
async def get_finance_backups_status_endpoint(
    check_integrity: bool = Query(default=False),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    """Retourne la santé des sauvegardes Finance, les compteurs utilisateur et l'historique serveur."""
    db_path = warehouse_db_path(settings)
    return await asyncio.to_thread(
        get_user_finance_backup_status,
        db_path,
        settings.resolved_finance_backup_dir,
        sessions,
        user.id,
        include_warehouse_check=check_integrity,
    )


@router.post("/snapshot")
async def create_finance_snapshot_endpoint(
    payload: FinanceSnapshotIn = Body(default_factory=FinanceSnapshotIn),
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    """Déclenche immédiatement un point de sauvegarde serveur vérifié SHA-256."""
    if not bool(getattr(user, "is_admin", False)):
        now_mono = time.monotonic()
        last_ts = _SNAPSHOT_LAST_BY_USER.get(user.id, 0.0)
        if last_ts > 0.0 and (now_mono - last_ts) < _SNAPSHOT_COOLDOWN_SEC:
            raise HTTPException(429, "Un snapshot serveur vient déjà d'être créé. Réessayez dans une minute.")
        _SNAPSHOT_LAST_BY_USER[user.id] = now_mono
    db_path = warehouse_db_path(settings)
    saved = await asyncio.to_thread(
        backup_finance_user_tables_json,
        db_path,
        backup_dir=settings.resolved_finance_backup_dir,
        reason=payload.reason,
    )
    if saved is None:
        raise HTTPException(409, "Sauvegarde ignorée (base vide ou bloquée par la garde anti-écrasement vide).")
    return {"saved": True, "path": saved.name, "reason": payload.reason, "user_id": user.id}


@router.post("/export-zip")
async def export_finance_backup_zip_endpoint(
    request: Request,
    payload: FinanceZipExportIn = Body(default_factory=FinanceZipExportIn),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
    user: User = Depends(current_user),
) -> Response:
    """Télécharge l'archive `.zip` complète de l'espace Finance de l'utilisateur courant."""
    db_path = warehouse_db_path(settings)
    upload_dir = get_upload_dir(request)
    zip_bytes, _manifest = await asyncio.to_thread(
        build_user_finance_backup_zip,
        db_path,
        sessions,
        upload_dir,
        user.id,
        include_files=payload.include_files,
        browser_preferences=payload.browser_preferences,
    )
    today = datetime.date.today().isoformat()
    filename = f"clair-finance-backup-{today}.zip"
    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
        },
    )


@router.post("/preview-restore")
async def preview_finance_restore_endpoint(
    file: UploadFile = File(...),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    """Analyse dry-run d'une archive `.zip` ou `.json` sans aucune écriture en base."""
    try:
        raw_bytes = await file.read(MAX_UPLOAD_ARCHIVE_BYTES + 1)
    finally:
        await file.close()
    if len(raw_bytes) > MAX_UPLOAD_ARCHIVE_BYTES:
        raise HTTPException(413, "Archive trop volumineuse (maximum 250 Mo).")
    if not raw_bytes:
        raise HTTPException(400, "Fichier vide.")

    db_path = warehouse_db_path(settings)
    try:
        return await asyncio.to_thread(
            preview_finance_backup_archive,
            raw_bytes,
            filename=file.filename or "backup.zip",
            db_path=db_path,
            sessions=sessions,
            user_id=user.id,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/restore")
async def restore_finance_backup_endpoint(
    request: Request,
    file: UploadFile = File(...),
    mode: str = Form(default="merge"),
    sections: str = Form(default=""),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    """Restaure une archive `.zip` ou `.json` après création automatique d'un snapshot `pre_restore`."""
    try:
        raw_bytes = await file.read(MAX_UPLOAD_ARCHIVE_BYTES + 1)
    finally:
        await file.close()
    if len(raw_bytes) > MAX_UPLOAD_ARCHIVE_BYTES:
        raise HTTPException(413, "Archive trop volumineuse (maximum 250 Mo).")
    if not raw_bytes:
        raise HTTPException(400, "Fichier vide.")

    parsed_sections = [s.strip() for s in sections.split(",") if s.strip()] or None
    db_path = warehouse_db_path(settings)
    upload_dir = get_upload_dir(request)
    try:
        return await asyncio.to_thread(
            restore_finance_backup_archive,
            raw_bytes,
            filename=file.filename or "backup.zip",
            db_path=db_path,
            backup_dir=settings.resolved_finance_backup_dir,
            sessions=sessions,
            upload_dir=upload_dir,
            user_id=user.id,
            mode=mode,
            sections=parsed_sections,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/restore-history/{snapshot_id}")
async def restore_finance_history_endpoint(
    snapshot_id: str,
    payload: FinanceHistoryRestoreIn = Body(default_factory=FinanceHistoryRestoreIn),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    """Restaure (ou prévisualise en dry-run) un point de l'historique serveur filtré pour `user_id`."""
    db_path = warehouse_db_path(settings)
    try:
        return await asyncio.to_thread(
            restore_user_from_history_snapshot,
            snapshot_id,
            db_path=db_path,
            backup_dir=settings.resolved_finance_backup_dir,
            sessions=sessions,
            user_id=user.id,
            mode=payload.mode,
            dry_run=payload.dry_run,
        )
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/warehouse-snapshot")
async def create_warehouse_snapshot_endpoint(
    settings: Settings = Depends(get_settings),
    _admin: User = Depends(require_admin),
) -> dict[str, Any]:
    """Crée un snapshot cohérent à chaud de `finance_warehouse.db` via SQLite Online Backup (admin)."""
    db_path = warehouse_db_path(settings)
    try:
        return await asyncio.to_thread(
            create_warehouse_online_backup,
            db_path,
            settings.resolved_finance_backup_dir,
        )
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
