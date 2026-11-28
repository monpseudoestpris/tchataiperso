"""Sous-routeur FastAPI des « Filtres persos » du Screener (`/api/finance/screener/saved-filters*`)."""

from __future__ import annotations

import asyncio
from typing import Any

from fastapi import APIRouter, Body, Depends, HTTPException, Response
from sqlalchemy.orm import sessionmaker

from ..config import Settings
from ..deps import current_user, get_sessions, get_settings
from ..finance_saved_screeners import (
    create_user_saved_screener,
    delete_user_saved_screener,
    list_user_saved_screeners_payload,
    reorder_and_classify_saved_screeners,
    restore_default_uncle_stock_screeners,
    saved_screener_user_lock,
    update_user_saved_screener,
)
from ..models import User

router = APIRouter()


@router.get("/screener/saved-filters")
async def list_saved_screener_filters_endpoint(
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    """Retourne les filtres Screener personnels de l'utilisateur (incluant ses 19 filtres Uncle Stock classés)."""

    def _run() -> dict[str, Any]:
        with saved_screener_user_lock(user.id), sessions() as db:
            return list_user_saved_screeners_payload(db, user.id, settings=settings)

    return await asyncio.to_thread(_run)


@router.post("/screener/saved-filters", status_code=201)
async def create_saved_screener_filter_endpoint(
    body: dict[str, Any] = Body(...),
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    """Enregistre un nouveau filtre Screener personnel nommé et classé."""

    def _run() -> dict[str, Any]:
        with saved_screener_user_lock(user.id), sessions() as db:
            item = create_user_saved_screener(
                db,
                user.id,
                name=str(body.get("name") or ""),
                category=str(body.get("category") or ""),
                description=str(body.get("description") or ""),
                rationale=str(body.get("rationale") or ""),
                is_pinned=bool(body.get("is_pinned", False)),
                config=body.get("config") if isinstance(body.get("config"), dict) else {},
                settings=settings,
            )
            listing = list_user_saved_screeners_payload(db, user.id, settings=settings)
            return {"item": item, **listing}

    try:
        return await asyncio.to_thread(_run)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.patch("/screener/saved-filters/{filter_id}")
async def update_saved_screener_filter_endpoint(
    filter_id: str,
    body: dict[str, Any] = Body(...),
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    """Renomme, reclasse, épingle ou met à jour la configuration d'un filtre Screener personnel."""

    def _run() -> dict[str, Any]:
        with saved_screener_user_lock(user.id), sessions() as db:
            updated = update_user_saved_screener(db, user.id, filter_id, body, settings=settings)
            if updated is None:
                raise HTTPException(404, "Filtre personnel introuvable.")
            listing = list_user_saved_screeners_payload(db, user.id, settings=settings)
            return {"item": updated, **listing}

    try:
        return await asyncio.to_thread(_run)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/screener/saved-filters/reorder")
async def reorder_saved_screener_filters_endpoint(
    body: dict[str, Any] = Body(default_factory=dict),
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    """Réordonne les filtres personnels et/ou renomme une catégorie complète."""
    raw_ids = body.get("ordered_ids")
    ordered_ids = [str(x) for x in raw_ids] if isinstance(raw_ids, list) else None
    rename_from = str(body.get("rename_category_from") or "").strip() or None
    rename_to = str(body.get("rename_category_to") or "").strip() if "rename_category_to" in body else None

    def _run() -> dict[str, Any]:
        with saved_screener_user_lock(user.id), sessions() as db:
            return reorder_and_classify_saved_screeners(
                db,
                user.id,
                ordered_ids=ordered_ids,
                rename_category_from=rename_from,
                rename_category_to=rename_to,
                settings=settings,
            )

    try:
        return await asyncio.to_thread(_run)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/screener/saved-filters/restore-defaults")
async def restore_default_saved_screener_filters_endpoint(
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    """Restaure les filtres Uncle Stock par défaut précédemment supprimés."""

    def _run() -> dict[str, Any]:
        with saved_screener_user_lock(user.id), sessions() as db:
            return restore_default_uncle_stock_screeners(db, user.id, settings=settings)

    return await asyncio.to_thread(_run)


@router.delete("/screener/saved-filters/{filter_id}", status_code=204)
async def delete_saved_screener_filter_endpoint(
    filter_id: str,
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> Response:
    """Supprime un filtre Screener personnel (avec pierre tombale anti-résurrection sur les seeds Uncle Stock)."""

    def _run() -> bool:
        with saved_screener_user_lock(user.id), sessions() as db:
            return delete_user_saved_screener(db, user.id, filter_id, settings=settings)

    deleted = await asyncio.to_thread(_run)
    if not deleted:
        raise HTTPException(404, "Filtre personnel introuvable.")
    return Response(status_code=204)
