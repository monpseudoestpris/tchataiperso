"""Routeur REST `/api/interior/*` — Studio Aménagement d'Intérieur.

Cloisonnement strict par `user_id` (`404` sur accès croisé).
Toutes les routes CRUD (projets, pièces, photos/plans, matériauthèque, favoris) fonctionnent 100 % hors-ligne.
"""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session, selectinload

from ..deps import current_user as get_current_user, get_db, get_settings
from ..interior_architect import run_interior_architect_turn
from ..interior_artisan import run_interior_artisan_audit
from ..interior_floorplan_ai import (
    generate_room_floorplan,
    sanitize_floorplan_shapes,
    scan_room_description,
)
from ..interior_models import (
    INTERIOR_ASSET_KINDS,
    INTERIOR_EDIT_MODES,
    INTERIOR_MATERIAL_CATEGORIES,
    INTERIOR_PALETTE_ROLES,
    INTERIOR_RESOLUTIONS,
    INTERIOR_ROOM_TYPES,
    InteriorChatMessage,
    InteriorMaterial,
    InteriorProject,
    InteriorRender,
    InteriorRoom,
    InteriorRoomAsset,
    InteriorRoomMaterial,
)
from ..interior_renderer import generate_interior_render
from ..interior_storage import (
    MAX_INTERIOR_MATERIALS,
    MAX_INTERIOR_RENDERS_PER_ROOM,
    MAX_INTERIOR_ROOM_ASSETS,
    MAX_INTERIOR_UPLOAD_BYTES,
    InteriorStorageError,
    delete_interior_files,
    normalize_hex_color,
    read_interior_file,
    save_interior_image,
)
from ..models import User, now
from ..offline_mode import OfflineModeError, require_online_mode
from ..providers import ProviderError

router = APIRouter(prefix="/api/interior", tags=["interior"])


# ---------------------------------------------------------------------------
# Helpers de validation & sérialisation
# ---------------------------------------------------------------------------


def _parse_json_list(raw: str | None) -> list[Any]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, list) else []
    except (ValueError, TypeError):
        return []


def normalize_color_palette(entries: list[dict[str, Any]] | None) -> list[dict[str, str]]:
    if entries is None:
        return []
    if not isinstance(entries, list):
        raise HTTPException(status_code=422, detail="Format de palette invalide.")
    out: list[dict[str, str]] = []
    for item in entries[:8]:
        if not isinstance(item, dict):
            continue
        role = str(item.get("role") or "dominant").strip().lower()
        if role not in INTERIOR_PALETTE_ROLES:
            raise HTTPException(status_code=422, detail=f"Rôle de couleur invalide : {role}")
        try:
            hex_code = normalize_hex_color(str(item.get("hex") or ""))
        except InteriorStorageError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
        if not hex_code:
            raise HTTPException(status_code=422, detail="Code couleur manquant.")
        label = str(item.get("label") or "").strip()[:64]
        out.append({"role": role, "hex": hex_code, "label": label})
    return out


def _serialize_asset(asset: InteriorRoomAsset) -> dict[str, Any]:
    return {
        "id": asset.id,
        "room_id": asset.room_id,
        "kind": asset.kind,
        "label": asset.label,
        "mime_type": asset.mime_type,
        "width": asset.width,
        "height": asset.height,
        "size_bytes": asset.size_bytes,
        "url": f"/api/interior/assets/{asset.id}/file",
        "created_at": asset.created_at.isoformat() if asset.created_at else None,
    }


def _serialize_material(mat: InteriorMaterial) -> dict[str, Any]:
    return {
        "id": mat.id,
        "name": mat.name,
        "category": mat.category,
        "color_hex": mat.color_hex,
        "dimensions": mat.dimensions,
        "notes": mat.notes,
        "mime_type": mat.mime_type,
        "width": mat.width,
        "height": mat.height,
        "size_bytes": mat.size_bytes,
        "url": f"/api/interior/materials/{mat.id}/file" if mat.file_path else None,
        "created_at": mat.created_at.isoformat() if mat.created_at else None,
        "updated_at": mat.updated_at.isoformat() if mat.updated_at else None,
    }


def _serialize_message(msg: InteriorChatMessage) -> dict[str, Any]:
    return {
        "id": msg.id,
        "room_id": msg.room_id,
        "role": msg.role,
        "content": msg.content,
        "proposals": _parse_json_list(msg.proposals_json),
        "model_used": msg.model_used,
        "created_at": msg.created_at.isoformat() if msg.created_at else None,
    }


def _serialize_render(render: InteriorRender) -> dict[str, Any]:
    return {
        "id": render.id,
        "room_id": render.room_id,
        "base_asset_id": render.base_asset_id,
        "parent_render_id": render.parent_render_id,
        "title": render.title,
        "prompt": render.prompt,
        "edit_mode": render.edit_mode,
        "resolution": render.resolution,
        "aspect_ratio": render.aspect_ratio,
        "material_ids": _parse_json_list(render.material_ids_json),
        "include_floorplan": bool(render.include_floorplan),
        "model_used": render.model_used,
        "mime_type": render.mime_type,
        "width": render.width,
        "height": render.height,
        "size_bytes": render.size_bytes,
        "is_favorite": bool(render.is_favorite),
        "url": f"/api/interior/renders/{render.id}/file",
        "created_at": render.created_at.isoformat() if render.created_at else None,
    }


def _serialize_room_summary(room: InteriorRoom) -> dict[str, Any]:
    return {
        "id": room.id,
        "project_id": room.project_id,
        "name": room.name,
        "room_type": room.room_type,
        "notes": room.notes,
        "room_description": room.room_description or "",
        "floorplan_shapes": _parse_json_list(room.floorplan_json),
        "primary_asset_id": room.primary_asset_id,
        "color_palette": _parse_json_list(room.color_palette_json),
        "assets_count": len(room.assets) if room.assets is not None else 0,
        "renders_count": len(room.renders) if room.renders is not None else 0,
        "created_at": room.created_at.isoformat() if room.created_at else None,
        "updated_at": room.updated_at.isoformat() if room.updated_at else None,
    }


def _serialize_room_detail(room: InteriorRoom) -> dict[str, Any]:
    attached_materials = [
        _serialize_material(link.material)
        for link in (room.room_materials or [])
        if link.material is not None
    ]
    return {
        **_serialize_room_summary(room),
        "assets": [_serialize_asset(a) for a in (room.assets or [])],
        "materials": attached_materials,
        "messages": [_serialize_message(m) for m in (room.messages or [])],
        "renders": [_serialize_render(r) for r in (room.renders or [])],
    }


def _serialize_project(project: InteriorProject) -> dict[str, Any]:
    return {
        "id": project.id,
        "title": project.title,
        "description": project.description,
        "rooms": [_serialize_room_summary(r) for r in (project.rooms or [])],
        "created_at": project.created_at.isoformat() if project.created_at else None,
        "updated_at": project.updated_at.isoformat() if project.updated_at else None,
    }


def _get_user_project(db: Session, user_id: str, project_id: str) -> InteriorProject:
    proj = (
        db.query(InteriorProject)
        .options(
            selectinload(InteriorProject.rooms).selectinload(InteriorRoom.assets),
            selectinload(InteriorProject.rooms).selectinload(InteriorRoom.renders),
        )
        .filter(InteriorProject.id == project_id, InteriorProject.user_id == user_id)
        .first()
    )
    if proj is None:
        raise HTTPException(status_code=404, detail="Projet introuvable.")
    return proj


def _get_user_room(db: Session, user_id: str, room_id: str, *, full: bool = False) -> InteriorRoom:
    query = db.query(InteriorRoom)
    if full:
        query = query.options(
            selectinload(InteriorRoom.assets),
            selectinload(InteriorRoom.room_materials).selectinload(InteriorRoomMaterial.material),
            selectinload(InteriorRoom.messages),
            selectinload(InteriorRoom.renders),
        )
    room = query.filter(InteriorRoom.id == room_id, InteriorRoom.user_id == user_id).first()
    if room is None:
        raise HTTPException(status_code=404, detail="Pièce introuvable.")
    return room


async def _read_bounded_upload(upload: UploadFile, max_bytes: int = MAX_INTERIOR_UPLOAD_BYTES) -> bytes:
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await upload.read(65536)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(
                status_code=413,
                detail=f"Image trop volumineuse (max {max_bytes // (1024 * 1024)} Mo).",
            )
        chunks.append(chunk)
    return b"".join(chunks)


def _image_response(content: bytes, mime_type: str) -> Response:
    return Response(
        content=content,
        media_type=mime_type,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, max-age=3600",
        },
    )


# ---------------------------------------------------------------------------
# Schémas Pydantic
# ---------------------------------------------------------------------------


class CreateProjectRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=160)
    description: str = Field("", max_length=2000)


class UpdateProjectRequest(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=160)
    description: str | None = Field(None, max_length=2000)


class CreateRoomRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=160)
    room_type: str = Field("living_room", max_length=40)
    notes: str = Field("", max_length=4000)
    color_palette: list[dict[str, Any]] | None = None


class UpdateRoomRequest(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=160)
    room_type: str | None = Field(None, max_length=40)
    notes: str | None = Field(None, max_length=4000)
    room_description: str | None = Field(None, max_length=16000)
    floorplan_shapes: list[dict[str, Any]] | None = None
    primary_asset_id: str | None = None
    color_palette: list[dict[str, Any]] | None = None


class UpdateAssetRequest(BaseModel):
    label: str | None = Field(None, max_length=160)
    set_primary: bool | None = None


class UpdateMaterialRequest(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=160)
    category: str | None = Field(None, max_length=32)
    color_hex: str | None = None
    dimensions: str | None = Field(None, max_length=120)
    notes: str | None = Field(None, max_length=2000)


# ---------------------------------------------------------------------------
# Routes Projets & Pièces
# ---------------------------------------------------------------------------


@router.get("/projects")
def list_projects(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    projects = (
        db.query(InteriorProject)
        .options(
            selectinload(InteriorProject.rooms).selectinload(InteriorRoom.assets),
            selectinload(InteriorProject.rooms).selectinload(InteriorRoom.renders),
        )
        .filter(InteriorProject.user_id == current_user.id)
        .order_by(InteriorProject.updated_at.desc())
        .all()
    )
    return {"projects": [_serialize_project(p) for p in projects]}


@router.post("/projects", status_code=201)
def create_project(
    payload: CreateProjectRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    title = payload.title.strip()
    if not title:
        raise HTTPException(status_code=422, detail="Le titre du projet est requis.")
    proj = InteriorProject(
        user_id=current_user.id,
        title=title,
        description=payload.description.strip(),
    )
    db.add(proj)
    db.commit()
    db.refresh(proj)
    return {"project": _serialize_project(_get_user_project(db, current_user.id, proj.id))}


@router.patch("/projects/{project_id}")
def update_project(
    project_id: str,
    payload: UpdateProjectRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    proj = _get_user_project(db, current_user.id, project_id)
    if payload.title is not None:
        title = payload.title.strip()
        if not title:
            raise HTTPException(status_code=422, detail="Le titre du projet ne peut pas être vide.")
        proj.title = title
    if payload.description is not None:
        proj.description = payload.description.strip()
    proj.updated_at = now()
    db.commit()
    return {"project": _serialize_project(_get_user_project(db, current_user.id, proj.id))}


@router.delete("/projects/{project_id}")
def delete_project(
    project_id: str,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    settings = get_settings(request)
    proj = _get_user_project(db, current_user.id, project_id)
    paths: list[str | None] = []
    for room in proj.rooms:
        paths.extend(a.file_path for a in room.assets)
        paths.extend(r.file_path for r in room.renders)
    db.delete(proj)
    db.commit()
    delete_interior_files(settings, current_user.id, paths)
    return {"deleted": True, "id": project_id}


@router.post("/projects/{project_id}/rooms", status_code=201)
def create_room(
    project_id: str,
    payload: CreateRoomRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    proj = _get_user_project(db, current_user.id, project_id)
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Le nom de la pièce est requis.")
    room_type = payload.room_type.strip().lower()
    if room_type not in INTERIOR_ROOM_TYPES:
        raise HTTPException(status_code=422, detail=f"Type de pièce invalide : {room_type}")
    palette = normalize_color_palette(payload.color_palette)
    room = InteriorRoom(
        user_id=current_user.id,
        project_id=proj.id,
        name=name,
        room_type=room_type,
        notes=payload.notes.strip(),
        color_palette_json=json.dumps(palette, ensure_ascii=False),
    )
    proj.updated_at = now()
    db.add(room)
    db.commit()
    return {"room": _serialize_room_detail(_get_user_room(db, current_user.id, room.id, full=True))}


@router.get("/rooms/{room_id}")
def get_room_detail(
    room_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    room = _get_user_room(db, current_user.id, room_id, full=True)
    return {"room": _serialize_room_detail(room)}


@router.patch("/rooms/{room_id}")
def update_room(
    room_id: str,
    payload: UpdateRoomRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    room = _get_user_room(db, current_user.id, room_id, full=True)
    if payload.name is not None:
        name = payload.name.strip()
        if not name:
            raise HTTPException(status_code=422, detail="Le nom de la pièce ne peut pas être vide.")
        room.name = name
    if payload.room_type is not None:
        room_type = payload.room_type.strip().lower()
        if room_type not in INTERIOR_ROOM_TYPES:
            raise HTTPException(status_code=422, detail=f"Type de pièce invalide : {room_type}")
        room.room_type = room_type
    if payload.notes is not None:
        room.notes = payload.notes.strip()
    if payload.room_description is not None:
        room.room_description = payload.room_description.strip()
    if payload.floorplan_shapes is not None:
        cleaned_shapes = sanitize_floorplan_shapes(payload.floorplan_shapes)
        room.floorplan_json = json.dumps(cleaned_shapes, ensure_ascii=False)
    if payload.primary_asset_id is not None:
        if payload.primary_asset_id == "":
            room.primary_asset_id = None
        else:
            valid_ids = {a.id for a in room.assets if a.kind == "photo"}
            if payload.primary_asset_id not in valid_ids:
                raise HTTPException(status_code=422, detail="Photo principale introuvable dans cette pièce.")
            room.primary_asset_id = payload.primary_asset_id
    if payload.color_palette is not None:
        palette = normalize_color_palette(payload.color_palette)
        room.color_palette_json = json.dumps(palette, ensure_ascii=False)
    room.updated_at = now()
    db.commit()
    return {"room": _serialize_room_detail(_get_user_room(db, current_user.id, room.id, full=True))}


@router.delete("/rooms/{room_id}")
def delete_room(
    room_id: str,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    settings = get_settings(request)
    room = _get_user_room(db, current_user.id, room_id, full=True)
    paths: list[str | None] = [a.file_path for a in room.assets] + [r.file_path for r in room.renders]
    db.delete(room)
    db.commit()
    delete_interior_files(settings, current_user.id, paths)
    return {"deleted": True, "id": room_id}


# ---------------------------------------------------------------------------
# Routes Photos & Plans de pièce
# ---------------------------------------------------------------------------


@router.post("/rooms/{room_id}/assets", status_code=201)
async def upload_room_asset(
    room_id: str,
    request: Request,
    file: UploadFile = File(...),
    kind: str = Form("photo"),
    label: str = Form(""),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    settings = get_settings(request)
    room = _get_user_room(db, current_user.id, room_id, full=False)
    kind_clean = kind.strip().lower()
    if kind_clean not in INTERIOR_ASSET_KINDS:
        raise HTTPException(status_code=422, detail="Type d'image invalide (photo ou floorplan).")

    existing_count = (
        db.query(func.count(InteriorRoomAsset.id))
        .filter(InteriorRoomAsset.room_id == room.id, InteriorRoomAsset.user_id == current_user.id)
        .scalar()
        or 0
    )
    if existing_count >= MAX_INTERIOR_ROOM_ASSETS:
        raise HTTPException(
            status_code=422,
            detail=f"Plafond atteint ({MAX_INTERIOR_ROOM_ASSETS} images par pièce).",
        )

    raw = await _read_bounded_upload(file)
    try:
        rel_path, mime_type, width, height, size_bytes = save_interior_image(
            settings, current_user.id, "rooms", raw
        )
    except InteriorStorageError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    clean_label = label.strip()[:160] or (
        "Plan 2D" if kind_clean == "floorplan" else f"Vue {existing_count + 1}"
    )
    asset = InteriorRoomAsset(
        user_id=current_user.id,
        room_id=room.id,
        kind=kind_clean,
        label=clean_label,
        mime_type=mime_type,
        file_path=rel_path,
        width=width,
        height=height,
        size_bytes=size_bytes,
    )
    db.add(asset)
    db.flush()
    if kind_clean == "photo" and not room.primary_asset_id:
        room.primary_asset_id = asset.id
    room.updated_at = now()
    db.commit()
    db.refresh(asset)
    return {"asset": _serialize_asset(asset), "primary_asset_id": room.primary_asset_id}


@router.get("/assets/{asset_id}/file")
def get_room_asset_file(
    asset_id: str,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    settings = get_settings(request)
    asset = (
        db.query(InteriorRoomAsset)
        .filter(InteriorRoomAsset.id == asset_id, InteriorRoomAsset.user_id == current_user.id)
        .first()
    )
    if asset is None:
        raise HTTPException(status_code=404, detail="Image introuvable.")
    data = read_interior_file(settings, current_user.id, asset.file_path)
    if data is None:
        raise HTTPException(status_code=404, detail="Fichier image manquant sur disque.")
    return _image_response(data, asset.mime_type)


@router.patch("/rooms/{room_id}/assets/{asset_id}")
def update_room_asset(
    room_id: str,
    asset_id: str,
    payload: UpdateAssetRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    room = _get_user_room(db, current_user.id, room_id, full=False)
    asset = (
        db.query(InteriorRoomAsset)
        .filter(
            InteriorRoomAsset.id == asset_id,
            InteriorRoomAsset.room_id == room.id,
            InteriorRoomAsset.user_id == current_user.id,
        )
        .first()
    )
    if asset is None:
        raise HTTPException(status_code=404, detail="Image introuvable.")
    if payload.label is not None:
        asset.label = payload.label.strip()[:160]
    if payload.set_primary:
        if asset.kind != "photo":
            raise HTTPException(status_code=422, detail="Seule une photo de la pièce peut être vue principale.")
        room.primary_asset_id = asset.id
    room.updated_at = now()
    db.commit()
    db.refresh(asset)
    return {"asset": _serialize_asset(asset), "primary_asset_id": room.primary_asset_id}


@router.delete("/rooms/{room_id}/assets/{asset_id}")
def delete_room_asset(
    room_id: str,
    asset_id: str,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    settings = get_settings(request)
    room = _get_user_room(db, current_user.id, room_id, full=False)
    asset = (
        db.query(InteriorRoomAsset)
        .filter(
            InteriorRoomAsset.id == asset_id,
            InteriorRoomAsset.room_id == room.id,
            InteriorRoomAsset.user_id == current_user.id,
        )
        .first()
    )
    if asset is None:
        raise HTTPException(status_code=404, detail="Image introuvable.")
    file_path = asset.file_path
    was_primary = room.primary_asset_id == asset.id
    db.delete(asset)
    db.flush()
    if was_primary:
        next_photo = (
            db.query(InteriorRoomAsset)
            .filter(
                InteriorRoomAsset.room_id == room.id,
                InteriorRoomAsset.user_id == current_user.id,
                InteriorRoomAsset.kind == "photo",
            )
            .order_by(InteriorRoomAsset.created_at.asc())
            .first()
        )
        room.primary_asset_id = next_photo.id if next_photo else None
    room.updated_at = now()
    db.commit()
    delete_interior_files(settings, current_user.id, [file_path])
    return {"deleted": True, "id": asset_id, "primary_asset_id": room.primary_asset_id}


# ---------------------------------------------------------------------------
# Routes Matériauthèque personnelle (transversale)
# ---------------------------------------------------------------------------


@router.get("/materials")
def list_materials(
    category: str | None = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    query = db.query(InteriorMaterial).filter(InteriorMaterial.user_id == current_user.id)
    if category:
        cat_clean = category.strip().lower()
        if cat_clean not in INTERIOR_MATERIAL_CATEGORIES:
            raise HTTPException(status_code=422, detail=f"Catégorie invalide : {cat_clean}")
        query = query.filter(InteriorMaterial.category == cat_clean)
    items = query.order_by(InteriorMaterial.updated_at.desc()).all()
    return {"materials": [_serialize_material(m) for m in items]}


@router.post("/materials", status_code=201)
async def create_material(
    request: Request,
    name: str = Form(...),
    category: str = Form("furniture"),
    color_hex: str | None = Form(None),
    dimensions: str | None = Form(None),
    notes: str = Form(""),
    file: UploadFile | None = File(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    settings = get_settings(request)
    clean_name = name.strip()[:160]
    if not clean_name:
        raise HTTPException(status_code=422, detail="Le nom du matériau/meuble est requis.")
    cat_clean = category.strip().lower()
    if cat_clean not in INTERIOR_MATERIAL_CATEGORIES:
        raise HTTPException(status_code=422, detail=f"Catégorie invalide : {cat_clean}")

    existing_count = (
        db.query(func.count(InteriorMaterial.id))
        .filter(InteriorMaterial.user_id == current_user.id)
        .scalar()
        or 0
    )
    if existing_count >= MAX_INTERIOR_MATERIALS:
        raise HTTPException(
            status_code=422,
            detail=f"Plafond de la matériauthèque atteint ({MAX_INTERIOR_MATERIALS} éléments).",
        )

    try:
        norm_hex = normalize_hex_color(color_hex)
    except InteriorStorageError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    rel_path: str | None = None
    mime_type: str | None = None
    width = 0
    height = 0
    size_bytes = 0

    if file is not None and file.filename:
        raw = await _read_bounded_upload(file)
        if raw:
            try:
                rel_path, mime_type, width, height, size_bytes = save_interior_image(
                    settings, current_user.id, "materials", raw
                )
            except InteriorStorageError as exc:
                raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    if rel_path is None and not (cat_clean == "paint" and norm_hex):
        raise HTTPException(
            status_code=422,
            detail="Une photo est requise (sauf pour une peinture avec code couleur #RRGGBB).",
        )

    mat = InteriorMaterial(
        user_id=current_user.id,
        name=clean_name,
        category=cat_clean,
        color_hex=norm_hex,
        dimensions=(dimensions or "").strip()[:120] or None,
        notes=notes.strip()[:2000],
        mime_type=mime_type,
        file_path=rel_path,
        width=width,
        height=height,
        size_bytes=size_bytes,
    )
    db.add(mat)
    db.commit()
    db.refresh(mat)
    return {"material": _serialize_material(mat)}


@router.get("/materials/{material_id}/file")
def get_material_file(
    material_id: str,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    settings = get_settings(request)
    mat = (
        db.query(InteriorMaterial)
        .filter(InteriorMaterial.id == material_id, InteriorMaterial.user_id == current_user.id)
        .first()
    )
    if mat is None or not mat.file_path or not mat.mime_type:
        raise HTTPException(status_code=404, detail="Image matériau introuvable.")
    data = read_interior_file(settings, current_user.id, mat.file_path)
    if data is None:
        raise HTTPException(status_code=404, detail="Fichier image manquant sur disque.")
    return _image_response(data, mat.mime_type)


@router.patch("/materials/{material_id}")
def update_material(
    material_id: str,
    payload: UpdateMaterialRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    mat = (
        db.query(InteriorMaterial)
        .filter(InteriorMaterial.id == material_id, InteriorMaterial.user_id == current_user.id)
        .first()
    )
    if mat is None:
        raise HTTPException(status_code=404, detail="Matériau introuvable.")
    if payload.name is not None:
        clean_name = payload.name.strip()[:160]
        if not clean_name:
            raise HTTPException(status_code=422, detail="Le nom ne peut pas être vide.")
        mat.name = clean_name
    if payload.category is not None:
        cat_clean = payload.category.strip().lower()
        if cat_clean not in INTERIOR_MATERIAL_CATEGORIES:
            raise HTTPException(status_code=422, detail=f"Catégorie invalide : {cat_clean}")
        mat.category = cat_clean
    if payload.color_hex is not None:
        try:
            mat.color_hex = normalize_hex_color(payload.color_hex)
        except InteriorStorageError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    if payload.dimensions is not None:
        mat.dimensions = payload.dimensions.strip()[:120] or None
    if payload.notes is not None:
        mat.notes = payload.notes.strip()[:2000]
    mat.updated_at = now()
    db.commit()
    db.refresh(mat)
    return {"material": _serialize_material(mat)}


@router.delete("/materials/{material_id}")
def delete_material(
    material_id: str,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    settings = get_settings(request)
    mat = (
        db.query(InteriorMaterial)
        .filter(InteriorMaterial.id == material_id, InteriorMaterial.user_id == current_user.id)
        .first()
    )
    if mat is None:
        raise HTTPException(status_code=404, detail="Matériau introuvable.")
    file_path = mat.file_path
    db.delete(mat)
    db.commit()
    delete_interior_files(settings, current_user.id, [file_path])
    return {"deleted": True, "id": material_id}


@router.post("/rooms/{room_id}/materials/{material_id}", status_code=201)
def attach_material_to_room(
    room_id: str,
    material_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    room = _get_user_room(db, current_user.id, room_id, full=False)
    mat = (
        db.query(InteriorMaterial)
        .filter(InteriorMaterial.id == material_id, InteriorMaterial.user_id == current_user.id)
        .first()
    )
    if mat is None:
        raise HTTPException(status_code=404, detail="Matériau introuvable.")
    existing = (
        db.query(InteriorRoomMaterial)
        .filter(
            InteriorRoomMaterial.room_id == room.id,
            InteriorRoomMaterial.material_id == mat.id,
            InteriorRoomMaterial.user_id == current_user.id,
        )
        .first()
    )
    if existing is None:
        db.add(InteriorRoomMaterial(user_id=current_user.id, room_id=room.id, material_id=mat.id))
        room.updated_at = now()
        db.commit()
    return {"attached": True, "room_id": room.id, "material": _serialize_material(mat)}


@router.delete("/rooms/{room_id}/materials/{material_id}")
def detach_material_from_room(
    room_id: str,
    material_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    room = _get_user_room(db, current_user.id, room_id, full=False)
    link = (
        db.query(InteriorRoomMaterial)
        .filter(
            InteriorRoomMaterial.room_id == room.id,
            InteriorRoomMaterial.material_id == material_id,
            InteriorRoomMaterial.user_id == current_user.id,
        )
        .first()
    )
    if link is None:
        raise HTTPException(status_code=404, detail="Association matériau-pièce introuvable.")
    db.delete(link)
    room.updated_at = now()
    db.commit()
    return {"detached": True, "room_id": room.id, "material_id": material_id}


# ---------------------------------------------------------------------------
# Routes Tchat Architecte IA & Rendus Photoréalistes
# ---------------------------------------------------------------------------


class ArchitectChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=4000)
    selected_material_ids: list[str] | None = None
    include_floorplan: bool = True
    base_asset_id: str | None = None
    color_palette: list[dict[str, Any]] | None = None
    goals: list[str] | None = None


class CreateRenderRequest(BaseModel):
    title: str | None = Field(None, max_length=160)
    prompt: str = Field(..., min_length=1, max_length=3000)
    base_asset_id: str | None = None
    parent_render_id: str | None = None
    edit_mode: str = Field("targeted", max_length=24)
    resolution: str = Field("1K", max_length=8)
    material_ids: list[str] | None = None
    include_floorplan: bool = False
    aspect_ratio: str | None = Field(None, max_length=16)
    palette_hex: list[str] | None = None
    camera_angle: str | None = Field(None, max_length=160)
    goals: list[str] | None = None


class UpdateRenderRequest(BaseModel):
    is_favorite: bool | None = None
    title: str | None = Field(None, max_length=160)


def _resolve_selected_materials(
    db: Session,
    user_id: str,
    room: InteriorRoom,
    explicit_ids: list[str] | None,
) -> list[InteriorMaterial]:
    if explicit_ids is not None:
        if not explicit_ids:
            return []
        clean_ids = [str(mid).strip() for mid in explicit_ids[:8] if str(mid).strip()]
        if not clean_ids:
            return []
        rows = (
            db.query(InteriorMaterial)
            .filter(InteriorMaterial.user_id == user_id, InteriorMaterial.id.in_(clean_ids))
            .all()
        )
        by_id = {m.id: m for m in rows}
        return [by_id[mid] for mid in clean_ids if mid in by_id]
    return [link.material for link in (room.room_materials or []) if link.material is not None][:6]


@router.post("/rooms/{room_id}/scan-description", dependencies=[Depends(require_online_mode)])
async def post_scan_room_description(
    room_id: str,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    settings = get_settings(request)
    room = _get_user_room(db, current_user.id, room_id, full=True)
    photos = [a for a in (room.assets or []) if a.kind == "photo"]
    if not photos:
        raise HTTPException(
            status_code=422,
            detail="Importez au moins une photo de la pièce avant de lancer le scan.",
        )
    try:
        desc, model_used = await scan_room_description(
            settings,
            user_id=current_user.id,
            room=room,
            assets=list(room.assets or []),
        )
    except (HTTPException, OfflineModeError):
        raise
    except ProviderError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    room.room_description = desc
    room.updated_at = now()
    db.commit()
    return {"room_description": desc, "model_used": model_used}


@router.post("/rooms/{room_id}/generate-floorplan", dependencies=[Depends(require_online_mode)])
async def post_generate_room_floorplan(
    room_id: str,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    settings = get_settings(request)
    room = _get_user_room(db, current_user.id, room_id, full=True)
    photos = [a for a in (room.assets or []) if a.kind == "photo"]
    if not (room.room_description or "").strip() and not photos:
        raise HTTPException(
            status_code=422,
            detail="Scannez/renseignez la description ou ajoutez au moins une photo avant de générer le plan 2D.",
        )
    try:
        shapes, model_used = await generate_room_floorplan(
            settings,
            user_id=current_user.id,
            room=room,
            assets=list(room.assets or []),
        )
    except (HTTPException, OfflineModeError):
        raise
    except ProviderError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    room.floorplan_json = json.dumps(shapes, ensure_ascii=False)
    room.updated_at = now()
    db.commit()
    return {"shapes": shapes, "model_used": model_used}


class ArtisanAuditRequest(BaseModel):
    render_id: str | None = None
    base_asset_id: str | None = None


@router.post("/rooms/{room_id}/artisan-audit", dependencies=[Depends(require_online_mode)])
async def post_artisan_audit(
    room_id: str,
    payload: ArtisanAuditRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    settings = get_settings(request)
    room = _get_user_room(db, current_user.id, room_id, full=True)

    render: InteriorRender | None = None
    if payload.render_id:
        render = (
            db.query(InteriorRender)
            .filter(
                InteriorRender.id == payload.render_id,
                InteriorRender.room_id == room.id,
                InteriorRender.user_id == current_user.id,
            )
            .first()
        )
        if render is None:
            raise HTTPException(status_code=404, detail="Rendu introuvable dans cette pièce.")

    photos = [a for a in (room.assets or []) if a.kind == "photo"]
    target_asset_id = payload.base_asset_id or (render.base_asset_id if render else None) or room.primary_asset_id
    base_asset = next((a for a in photos if a.id == target_asset_id), None) or (photos[0] if photos else None)
    if base_asset is None and render is None:
        raise HTTPException(
            status_code=422,
            detail="Ajoutez au moins une photo de la pièce avant de demander un avis Artisan.",
        )

    floorplan_asset = next((a for a in (room.assets or []) if a.kind == "floorplan"), None)
    materials = [link.material for link in (room.room_materials or []) if link.material is not None][:6]

    try:
        audit, model_used = await run_interior_artisan_audit(
            settings,
            user_id=current_user.id,
            room=room,
            base_asset=base_asset,
            render=render,
            floorplan_asset=floorplan_asset,
            materials=materials,
        )
    except (HTTPException, OfflineModeError):
        raise
    except ProviderError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    return {"audit": audit, "model_used": model_used}


@router.post("/rooms/{room_id}/chat", dependencies=[Depends(require_online_mode)])
async def post_architect_chat(
    room_id: str,
    payload: ArchitectChatRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    settings = get_settings(request)
    room = _get_user_room(db, current_user.id, room_id, full=True)
    user_text = payload.message.strip()
    if not user_text:
        raise HTTPException(status_code=422, detail="Le message est requis.")

    palette = (
        normalize_color_palette(payload.color_palette)
        if payload.color_palette is not None
        else _parse_json_list(room.color_palette_json)
    )
    materials = _resolve_selected_materials(db, current_user.id, room, payload.selected_material_ids)
    history = list(room.messages or [])

    try:
        assistant_md, proposals, model_used = await run_interior_architect_turn(
            settings,
            user_id=current_user.id,
            room=room,
            user_message=user_text,
            history=history,
            assets=list(room.assets or []),
            materials=materials,
            palette=palette,
            include_floorplan=payload.include_floorplan,
            base_asset_id=payload.base_asset_id,
            goals=payload.goals,
        )
    except (HTTPException, OfflineModeError):
        raise
    except ProviderError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    user_msg = InteriorChatMessage(
        user_id=current_user.id,
        room_id=room.id,
        role="user",
        content=user_text,
        proposals_json="[]",
        model_used="",
    )
    assistant_msg = InteriorChatMessage(
        user_id=current_user.id,
        room_id=room.id,
        role="assistant",
        content=assistant_md,
        proposals_json=json.dumps(proposals, ensure_ascii=False),
        model_used=model_used,
    )
    db.add_all([user_msg, assistant_msg])
    room.updated_at = now()
    db.commit()
    db.refresh(user_msg)
    db.refresh(assistant_msg)
    return {
        "user_message": _serialize_message(user_msg),
        "assistant_message": _serialize_message(assistant_msg),
    }


@router.delete("/rooms/{room_id}/chat")
def clear_architect_chat(
    room_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    room = _get_user_room(db, current_user.id, room_id, full=False)
    deleted = (
        db.query(InteriorChatMessage)
        .filter(InteriorChatMessage.room_id == room.id, InteriorChatMessage.user_id == current_user.id)
        .delete(synchronize_session=False)
    )
    room.updated_at = now()
    db.commit()
    return {"cleared": True, "deleted_count": int(deleted)}


@router.post("/rooms/{room_id}/renders", status_code=201, dependencies=[Depends(require_online_mode)])
async def create_interior_render(
    room_id: str,
    payload: CreateRenderRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    settings = get_settings(request)
    room = _get_user_room(db, current_user.id, room_id, full=True)

    existing_renders = (
        db.query(func.count(InteriorRender.id))
        .filter(InteriorRender.room_id == room.id, InteriorRender.user_id == current_user.id)
        .scalar()
        or 0
    )
    if existing_renders >= MAX_INTERIOR_RENDERS_PER_ROOM:
        raise HTTPException(
            status_code=422,
            detail=f"Plafond de rendus atteint pour cette pièce ({MAX_INTERIOR_RENDERS_PER_ROOM}).",
        )

    edit_mode = payload.edit_mode.strip().lower()
    if edit_mode not in INTERIOR_EDIT_MODES:
        raise HTTPException(status_code=422, detail="Mode d'édition invalide (targeted ou full).")
    resolution = payload.resolution.strip().upper()
    if resolution not in INTERIOR_RESOLUTIONS:
        raise HTTPException(status_code=422, detail="Résolution invalide (1K, 2K ou 4K).")

    # Résolution de l'image source : soit parent_render_id (V1→V2), soit base_asset_id / primary_asset_id
    parent_render_id: str | None = None
    base_asset_id: str | None = None
    base_bytes: bytes | None = None
    base_mime = "image/png"
    base_width = 0
    base_height = 0
    is_iteration = False

    if payload.parent_render_id:
        parent = (
            db.query(InteriorRender)
            .filter(
                InteriorRender.id == payload.parent_render_id,
                InteriorRender.room_id == room.id,
                InteriorRender.user_id == current_user.id,
            )
            .first()
        )
        if parent is None:
            raise HTTPException(status_code=422, detail="Rendu parent introuvable dans cette pièce.")
        base_bytes = read_interior_file(settings, current_user.id, parent.file_path)
        if not base_bytes:
            raise HTTPException(status_code=404, detail="Fichier du rendu parent manquant sur disque.")
        parent_render_id = parent.id
        base_asset_id = parent.base_asset_id
        base_mime = parent.mime_type
        base_width = parent.width
        base_height = parent.height
        is_iteration = True
    else:
        target_asset_id = payload.base_asset_id or room.primary_asset_id
        photos = [a for a in (room.assets or []) if a.kind == "photo"]
        asset = next((a for a in photos if a.id == target_asset_id), None) if target_asset_id else (photos[0] if photos else None)
        if asset is None:
            raise HTTPException(
                status_code=422,
                detail="Ajoutez d'abord au moins une photo de la pièce avant de générer un rendu.",
            )
        base_bytes = read_interior_file(settings, current_user.id, asset.file_path)
        if not base_bytes:
            raise HTTPException(status_code=404, detail="Fichier de la photo de base manquant sur disque.")
        base_asset_id = asset.id
        base_mime = asset.mime_type
        base_width = asset.width
        base_height = asset.height

    materials = _resolve_selected_materials(db, current_user.id, room, payload.material_ids)
    other_angle_photos: list[tuple[bytes, str, str]] = []
    angle_clean = (payload.camera_angle or "").strip()
    if angle_clean and angle_clean.lower() != "same":
        for a in (room.assets or []):
            if a.kind == "photo" and a.id != base_asset_id and len(other_angle_photos) < 2:
                raw_other = read_interior_file(settings, current_user.id, a.file_path)
                if raw_other:
                    other_angle_photos.append((raw_other, a.mime_type, a.label or "Autre vue"))

    floorplan_bytes: tuple[bytes, str] | None = None
    if payload.include_floorplan:
        fp_asset = next((a for a in (room.assets or []) if a.kind == "floorplan"), None)
        if fp_asset is not None:
            fp_raw = read_interior_file(settings, current_user.id, fp_asset.file_path)
            if fp_raw:
                floorplan_bytes = (fp_raw, fp_asset.mime_type)

    palette = _parse_json_list(room.color_palette_json)
    try:
        out_bytes, out_mime, model_used, used_ratio = await generate_interior_render(
            settings,
            user_id=current_user.id,
            room=room,
            base_bytes=base_bytes,
            base_mime=base_mime,
            base_width=base_width,
            base_height=base_height,
            user_prompt=payload.prompt.strip(),
            edit_mode=edit_mode,
            resolution=resolution,
            aspect_ratio=payload.aspect_ratio,
            materials=materials,
            other_angle_photos=other_angle_photos or None,
            floorplan_bytes=floorplan_bytes,
            palette=palette,
            palette_hex=payload.palette_hex,
            is_iteration=is_iteration,
            camera_angle=angle_clean or None,
            goals=payload.goals,
        )
    except (HTTPException, OfflineModeError):
        raise
    except ProviderError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    try:
        rel_path, saved_mime, width, height, size_bytes = save_interior_image(
            settings,
            current_user.id,
            "renders",
            out_bytes,
            max_bytes=30 * 1024 * 1024,  # 30 MiB pour 4K
        )
    except InteriorStorageError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    render_title = (payload.title or "").strip()[:160] or (
        f"Variante {existing_renders + 1} ({'Retouche' if edit_mode == 'targeted' else 'Complet'})"
    )
    render = InteriorRender(
        user_id=current_user.id,
        room_id=room.id,
        base_asset_id=base_asset_id,
        parent_render_id=parent_render_id,
        title=render_title,
        prompt=payload.prompt.strip(),
        edit_mode=edit_mode,
        resolution=resolution,
        aspect_ratio=used_ratio,
        material_ids_json=json.dumps([m.id for m in materials], ensure_ascii=False),
        include_floorplan=bool(floorplan_bytes is not None),
        model_used=model_used,
        mime_type=saved_mime or out_mime,
        file_path=rel_path,
        width=width,
        height=height,
        size_bytes=size_bytes,
        is_favorite=False,
    )
    db.add(render)
    room.updated_at = now()
    db.commit()
    db.refresh(render)
    return {"render": _serialize_render(render)}


@router.get("/renders/{render_id}/file")
def get_render_file(
    render_id: str,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    settings = get_settings(request)
    render = (
        db.query(InteriorRender)
        .filter(InteriorRender.id == render_id, InteriorRender.user_id == current_user.id)
        .first()
    )
    if render is None:
        raise HTTPException(status_code=404, detail="Rendu introuvable.")
    data = read_interior_file(settings, current_user.id, render.file_path)
    if data is None:
        raise HTTPException(status_code=404, detail="Fichier rendu manquant sur disque.")
    return _image_response(data, render.mime_type)


@router.patch("/renders/{render_id}")
def update_render(
    render_id: str,
    payload: UpdateRenderRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    render = (
        db.query(InteriorRender)
        .filter(InteriorRender.id == render_id, InteriorRender.user_id == current_user.id)
        .first()
    )
    if render is None:
        raise HTTPException(status_code=404, detail="Rendu introuvable.")
    if payload.is_favorite is not None:
        render.is_favorite = bool(payload.is_favorite)
    if payload.title is not None:
        clean_title = payload.title.strip()[:160]
        if clean_title:
            render.title = clean_title
    db.commit()
    db.refresh(render)
    return {"render": _serialize_render(render)}


@router.delete("/renders/{render_id}")
def delete_render(
    render_id: str,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    settings = get_settings(request)
    render = (
        db.query(InteriorRender)
        .filter(InteriorRender.id == render_id, InteriorRender.user_id == current_user.id)
        .first()
    )
    if render is None:
        raise HTTPException(status_code=404, detail="Rendu introuvable.")
    file_path = render.file_path
    db.delete(render)
    db.commit()
    delete_interior_files(settings, current_user.id, [file_path])
    return {"deleted": True, "id": render_id}
