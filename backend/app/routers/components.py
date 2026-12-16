"""Routeur REST du Studio & de la Bibliothèque « Mes Composants » (`/api/components/*`, ADR-0009)."""

from __future__ import annotations

import json
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import sessionmaker

from ..config import Settings
from ..deps import current_user, get_sessions, get_settings, get_upload_dir
from ..documents import extract_document
from ..dynamic_component_artifact_stream import stream_component_artifact_ui_events
from ..dynamic_component_design import generate_component_design_background_image
from ..dynamic_component_engine import (
    execute_dynamic_component,
    generate_component_custom_html,
    inject_component_bridge_runtime_html,
)
from ..dynamic_component_manifest import (
    MAX_SUBCOMPONENT_DEPTH,
    MAX_VERSIONS_HISTORY,
    STARTER_COMPONENT_TEMPLATES,
    VALID_ICON_KEYS,
    export_portable_recipe,
    extract_subcomponent_ids,
    normalize_manifest,
    parse_portable_recipe,
    slugify_component_id,
    validate_subcomponent_dag,
)
from ..dynamic_component_wizard import interview_component_wizard
from ..models import (
    Conversation,
    DynamicComponent,
    DynamicComponentRun,
    Message,
    Presentation,
    PresentationSlide,
    User,
    now,
)
from ..page_bricks import execute_page_brick
from ..page_service import create_draft_web_page
from ..presentation_studio import (
    generate_presentation_plan,
    resolve_preferred_image_model,
    resolve_preferred_text_model,
)

router = APIRouter(tags=["components"])


# ---------------------------------------------------------------------------
# Sérialiseurs
# ---------------------------------------------------------------------------


def component_summary_json(comp: DynamicComponent) -> dict[str, Any]:
    manifest = comp.manifest_json if isinstance(comp.manifest_json, dict) else {}
    return {
        "id": comp.id,
        "slug": comp.slug,
        "name": comp.name,
        "tagline": comp.tagline,
        "description": comp.description,
        "category": comp.category,
        "icon": comp.icon,
        "accent_tone": comp.accent_tone,
        "mission": comp.mission,
        "model": comp.model,
        "creativity": comp.creativity,
        "render_mode": comp.render_mode,
        "is_pinned": bool(comp.is_pinned),
        "is_reusable_card": bool(comp.is_reusable_card),
        "is_shared_template": bool(comp.is_shared_template),
        "version_number": comp.version_number,
        "inputs_count": len(manifest.get("input_bricks") or []),
        "capabilities": [
            c.get("id")
            for c in (manifest.get("capability_bricks") or [])
            if isinstance(c, dict) and c.get("enabled", True)
        ],
        "ui_kinds": [
            b.get("kind")
            for b in (manifest.get("ui_bricks") or [])
            if isinstance(b, dict)
        ],
        "chat_enabled": bool((manifest.get("chat_config") or {}).get("enabled")),
        "state_enabled": bool((manifest.get("state_config") or {}).get("enabled")),
        "design_config": (
            manifest.get("design_config")
            if isinstance(manifest.get("design_config"), dict)
            else None
        ),
        "created_at": comp.created_at.isoformat() if comp.created_at else None,
        "updated_at": comp.updated_at.isoformat() if comp.updated_at else None,
    }


def component_detail_json(comp: DynamicComponent) -> dict[str, Any]:
    base = component_summary_json(comp)
    base.update({
        "system_prompt": comp.system_prompt,
        "manifest": normalize_manifest(comp.manifest_json),
        "custom_html": comp.custom_html or "",
        "canvas_files": comp.canvas_files if isinstance(comp.canvas_files, list) else [],
        "user_state_json": comp.user_state_json if isinstance(comp.user_state_json, dict) else {},
        "versions_history": comp.versions_history if isinstance(comp.versions_history, list) else [],
        "source_web_page_id": comp.source_web_page_id,
    })
    return base


def component_run_json(run: DynamicComponentRun) -> dict[str, Any]:
    return {
        "id": run.id,
        "component_id": run.component_id,
        "title": run.title,
        "inputs": run.inputs_json if isinstance(run.inputs_json, dict) else {},
        "outputs": run.outputs_json if isinstance(run.outputs_json, dict) else {},
        "messages": run.messages_json if isinstance(run.messages_json, list) else [],
        "status": run.status,
        "model_used": run.model_used,
        "created_at": run.created_at.isoformat() if run.created_at else None,
        "updated_at": run.updated_at.isoformat() if run.updated_at else None,
    }


def _validate_user_component_graph(
    db: Any,
    user_id: str,
    target_id: str | None,
    candidate_manifest: dict[str, Any],
) -> None:
    """Vérifie le DAG et la profondeur <= 2 sur tout le graphe de composants de l'utilisateur."""
    rows = list(
        db.scalars(select(DynamicComponent).where(DynamicComponent.user_id == user_id))
    )
    adjacency: dict[str, list[str]] = {
        r.id: extract_subcomponent_ids(r.manifest_json) for r in rows
    }
    try:
        validate_subcomponent_dag(
            target_id,
            candidate_manifest,
            adjacency,
            max_depth=MAX_SUBCOMPONENT_DEPTH,
        )
        if target_id:
            updated_adj = dict(adjacency)
            updated_adj[target_id] = extract_subcomponent_ids(candidate_manifest)
            for r in rows:
                if r.id == target_id:
                    continue
                r_manifest = r.manifest_json if isinstance(r.manifest_json, dict) else {}
                if extract_subcomponent_ids(r_manifest):
                    validate_subcomponent_dag(
                        r.id,
                        r_manifest,
                        updated_adj,
                        max_depth=MAX_SUBCOMPONENT_DEPTH,
                    )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


def _snapshot_version(comp: DynamicComponent) -> dict[str, Any]:
    return {
        "version_number": comp.version_number,
        "saved_at": now().isoformat(),
        "name": comp.name,
        "tagline": comp.tagline,
        "mission": comp.mission,
        "system_prompt": comp.system_prompt,
        "model": comp.model,
        "creativity": comp.creativity,
        "render_mode": comp.render_mode,
        "manifest": comp.manifest_json,
        "custom_html": comp.custom_html,
    }


# ---------------------------------------------------------------------------
# Schémas de requête Pydantic
# ---------------------------------------------------------------------------


class CreateDynamicComponentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    template_id: str | None = Field(default=None, max_length=80)
    name: str = Field(default="Nouveau composant", max_length=200)
    tagline: str = Field(default="", max_length=280)
    description: str = Field(default="", max_length=4000)
    category: str = Field(default="productivite", max_length=60)
    icon: str = Field(default="puzzle", max_length=40)
    accent_tone: str = Field(default="accent", max_length=24)
    mission: str = Field(default="", max_length=8000)
    system_prompt: str = Field(default="", max_length=12000)
    model: str = Field(default="auto", max_length=160)
    creativity: float = Field(default=0.35, ge=0.0, le=1.0)
    render_mode: Literal["native", "custom_html"] = "native"
    is_pinned: bool = False
    is_reusable_card: bool = False
    is_shared_template: bool = False
    manifest: dict[str, Any] = Field(default_factory=dict)
    custom_html: str = Field(default="", max_length=250_000)
    canvas_files: list[dict[str, Any]] = Field(default_factory=list)


class UpdateDynamicComponentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, max_length=200)
    tagline: str | None = Field(default=None, max_length=280)
    description: str | None = Field(default=None, max_length=4000)
    category: str | None = Field(default=None, max_length=60)
    icon: str | None = Field(default=None, max_length=40)
    accent_tone: str | None = Field(default=None, max_length=24)
    mission: str | None = Field(default=None, max_length=8000)
    system_prompt: str | None = Field(default=None, max_length=12000)
    model: str | None = Field(default=None, max_length=160)
    creativity: float | None = Field(default=None, ge=0.0, le=1.0)
    render_mode: Literal["native", "custom_html"] | None = None
    is_pinned: bool | None = None
    is_reusable_card: bool | None = None
    is_shared_template: bool | None = None
    manifest: dict[str, Any] | None = None
    custom_html: str | None = Field(default=None, max_length=250_000)
    canvas_files: list[dict[str, Any]] | None = None
    restore_version: int | None = None


class ComponentWizardRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    prompt: str = Field(default="", max_length=6000)
    messages: list[dict[str, str]] = Field(default_factory=list)
    component_id: str | None = Field(default=None, max_length=64)
    current_draft: dict[str, Any] | None = None
    model: str | None = Field(default=None, max_length=160)
    force_finalize: bool = False


class GenerateCustomUiRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    design_notes: str = Field(default="", max_length=2000)
    model: str | None = Field(default=None, max_length=160)


class ExecuteComponentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    inputs: dict[str, Any] = Field(default_factory=dict)
    chat_message: str | None = Field(default=None, max_length=6000)
    run_id: str | None = Field(default=None, max_length=64)
    conversation_id: str | None = Field(default=None, max_length=64)
    model: str | None = Field(default=None, max_length=160)
    legacy_brick_id: str | None = Field(default=None, max_length=80)


class UpdateComponentStateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    state_patch: dict[str, Any] = Field(default_factory=dict)
    reset: bool = False


class BridgeComponentRunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    target: Literal["chat", "page", "presentation"]
    conversation_id: str | None = Field(default=None, max_length=64)


# ---------------------------------------------------------------------------
# Routes CRUD, Bibliothèque, Modèles & Export/Import
# ---------------------------------------------------------------------------


@router.post("/api/components/extract-file")
async def extract_component_input_file(
    file: UploadFile = File(...),
    _user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Extrait le texte d'un document fourni dans une brique d'entrée `file_text` sans créer d'orphelin DB."""
    max_bytes = settings.max_upload_mb * 1024 * 1024
    try:
        content = await file.read(max_bytes + 1)
    finally:
        await file.close()
    if len(content) > max_bytes:
        raise HTTPException(413, f"Fichier limité à {settings.max_upload_mb} Mo.")
    if not content:
        raise HTTPException(422, "Fichier vide.")
    safe_name = (file.filename or "document.txt").replace("\\", "/").split("/")[-1][:200]
    _mime, extracted, _meta = await extract_document(settings, content, safe_name, mode="auto")
    return {
        "filename": safe_name,
        "extracted_text": (extracted or "")[:40_000],
    }


@router.get("/api/components")
def list_components(
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    with sessions() as db:
        own = list(
            db.scalars(
                select(DynamicComponent)
                .where(DynamicComponent.user_id == user.id)
                .order_by(DynamicComponent.is_pinned.desc(), DynamicComponent.updated_at.desc())
            )
        )
        shared_rows = list(
            db.scalars(
                select(DynamicComponent)
                .where(
                    DynamicComponent.is_shared_template.is_(True),
                    DynamicComponent.user_id != user.id,
                )
                .order_by(DynamicComponent.updated_at.desc())
                .limit(30)
            )
        )
        owner_ids = {r.user_id for r in shared_rows}
        owners_by_id = {
            u.id: u.username
            for u in (
                db.scalars(select(User).where(User.id.in_(owner_ids)))
                if owner_ids
                else []
            )
        }
        shared_templates = [
            {
                "id": r.id,
                "owner_username": owners_by_id.get(r.user_id, "Membre"),
                **export_portable_recipe(r),
            }
            for r in shared_rows
        ]
        return {
            "components": [component_summary_json(c) for c in own],
            "starter_templates": STARTER_COMPONENT_TEMPLATES,
            "shared_templates": shared_templates,
        }


@router.post("/api/components", status_code=201)
def create_component(
    body: CreateDynamicComponentRequest,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    if body.template_id:
        tpl = next(
            (t for t in STARTER_COMPONENT_TEMPLATES if t["template_id"] == body.template_id),
            None,
        )
        if not tpl:
            raise HTTPException(404, "Modèle de composant introuvable.")
        seed = dict(tpl)
        seed.pop("template_id", None)
        manifest = normalize_manifest(seed.pop("manifest_json", {}))
    else:
        manifest = normalize_manifest(body.manifest)
        icon_val = body.icon if body.icon in VALID_ICON_KEYS else "puzzle"
        seed = {
            "name": (body.name or "Nouveau composant").strip()[:200],
            "slug": slugify_component_id(body.name),
            "tagline": body.tagline.strip(),
            "description": body.description.strip(),
            "category": body.category.strip() or "productivite",
            "icon": icon_val,
            "accent_tone": body.accent_tone.strip() or "accent",
            "mission": body.mission.strip(),
            "system_prompt": body.system_prompt.strip(),
            "model": body.model.strip() or "auto",
            "creativity": body.creativity,
            "render_mode": body.render_mode,
            "is_pinned": body.is_pinned,
            "is_reusable_card": body.is_reusable_card,
            "is_shared_template": body.is_shared_template,
            "canvas_files": body.canvas_files,
        }

    init_state = (
        dict((manifest.get("state_config") or {}).get("initial_state") or {})
        if (manifest.get("state_config") or {}).get("enabled")
        else {}
    )

    with sessions() as db:
        _validate_user_component_graph(db, user.id, None, manifest)
        comp = DynamicComponent(
            user_id=user.id,
            manifest_json=manifest,
            user_state_json=init_state,
            custom_html="",
            **seed,
        )
        db.add(comp)
        db.flush()
        if body.custom_html.strip():
            comp.custom_html = inject_component_bridge_runtime_html(body.custom_html.strip(), comp.id)
        db.commit()
        db.refresh(comp)
        return component_detail_json(comp)


@router.post("/api/components/import", status_code=201)
def import_component_recipe(
    payload: dict[str, Any],
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    try:
        attrs = parse_portable_recipe(payload)
    except Exception as exc:
        raise HTTPException(422, f"Recette JSON invalide : {exc}") from exc

    manifest = attrs.pop("manifest_json")
    raw_html = attrs.pop("custom_html", "")
    init_state = (
        dict((manifest.get("state_config") or {}).get("initial_state") or {})
        if (manifest.get("state_config") or {}).get("enabled")
        else {}
    )
    with sessions() as db:
        _validate_user_component_graph(db, user.id, None, manifest)
        comp = DynamicComponent(
            user_id=user.id,
            manifest_json=manifest,
            user_state_json=init_state,
            custom_html="",
            **attrs,
        )
        db.add(comp)
        db.flush()
        if raw_html.strip():
            comp.custom_html = inject_component_bridge_runtime_html(raw_html.strip(), comp.id)
        db.commit()
        db.refresh(comp)
        return component_detail_json(comp)


@router.get("/api/components/{component_id}/export")
def export_component_recipe_endpoint(
    component_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    with sessions() as db:
        comp = db.scalar(
            select(DynamicComponent).where(
                DynamicComponent.id == component_id,
                or_(
                    DynamicComponent.user_id == user.id,
                    DynamicComponent.is_shared_template.is_(True),
                ),
            )
        )
        if not comp:
            raise HTTPException(404, "Composant introuvable.")
        return export_portable_recipe(comp)


@router.post("/api/components/{component_id}/clone", status_code=201)
def clone_component_endpoint(
    component_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    tpl = next(
        (t for t in STARTER_COMPONENT_TEMPLATES if t["template_id"] == component_id),
        None,
    )
    if tpl:
        seed = dict(tpl)
        seed.pop("template_id", None)
        manifest = normalize_manifest(seed.pop("manifest_json", {}))
        init_state = dict((manifest.get("state_config") or {}).get("initial_state") or {})
        with sessions() as db:
            comp = DynamicComponent(
                user_id=user.id,
                manifest_json=manifest,
                user_state_json=init_state,
                custom_html="",
                **seed,
            )
            db.add(comp)
            db.commit()
            db.refresh(comp)
            return component_detail_json(comp)

    with sessions() as db:
        source = db.scalar(
            select(DynamicComponent).where(
                DynamicComponent.id == component_id,
                or_(
                    DynamicComponent.user_id == user.id,
                    DynamicComponent.is_shared_template.is_(True),
                ),
            )
        )
        if not source:
            raise HTTPException(404, "Composant ou modèle partagé introuvable.")
        recipe = export_portable_recipe(source)
        attrs = parse_portable_recipe(recipe)
        if source.user_id == user.id:
            attrs["name"] = f"{source.name} (Copie)"[:200]
            attrs["slug"] = slugify_component_id(attrs["name"])
        manifest = attrs.pop("manifest_json")
        raw_html = attrs.pop("custom_html", "")
        init_state = dict((manifest.get("state_config") or {}).get("initial_state") or {})
        cloned = DynamicComponent(
            user_id=user.id,
            manifest_json=manifest,
            user_state_json=init_state,
            custom_html="",
            **attrs,
        )
        db.add(cloned)
        db.flush()
        if raw_html.strip():
            cloned.custom_html = inject_component_bridge_runtime_html(raw_html.strip(), cloned.id)
        db.commit()
        db.refresh(cloned)
        return component_detail_json(cloned)


@router.post("/api/components/wizard/interview")
async def wizard_interview_component_endpoint(
    body: ComponentWizardRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
    upload_dir=Depends(get_upload_dir),
) -> dict[str, Any]:
    current_comp_dict: dict[str, Any] | None = body.current_draft
    reusable_cards: list[dict[str, str]] = []

    with sessions() as db:
        if body.component_id and current_comp_dict is None:
            comp = db.scalar(
                select(DynamicComponent).where(
                    DynamicComponent.id == body.component_id,
                    DynamicComponent.user_id == user.id,
                )
            )
            if not comp:
                raise HTTPException(404, "Composant introuvable.")
            current_comp_dict = component_detail_json(comp)

        subs = list(
            db.scalars(
                select(DynamicComponent)
                .where(
                    DynamicComponent.user_id == user.id,
                    DynamicComponent.is_reusable_card.is_(True),
                )
                .limit(20)
            )
        )
        reusable_cards = [
            {"id": s.id, "name": s.name, "tagline": s.tagline}
            for s in subs
            if s.id != body.component_id
        ]

    result = await interview_component_wizard(
        settings=settings,
        prompt=body.prompt,
        messages=body.messages,
        current_component=current_comp_dict,
        available_subcomponents=reusable_cards,
        model=body.model,
        force_finalize=body.force_finalize,
    )

    # Génération automatique de l'image de fond IA dès la finalisation du Wizard
    if result.get("status") == "ready":
        draft_manifest = (result.get("draft_component") or {}).get("manifest")
        if isinstance(draft_manifest, dict):
            dc = draft_manifest.get("design_config")
            if (
                isinstance(dc, dict)
                and not dc.get("background_image_url")
                and str(dc.get("background_image_prompt") or "").strip()
            ):
                bg_url = await generate_component_design_background_image(
                    settings=settings,
                    sessions=sessions,
                    user_id=user.id,
                    upload_dir=upload_dir,
                    prompt=str(dc["background_image_prompt"]),
                )
                if bg_url:
                    dc["background_image_url"] = bg_url
                    if dc.get("hero_style") in ("editorial", "minimal"):
                        dc["hero_style"] = "photo_backdrop"

    return result


class GenerateDesignBackgroundRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    prompt: str = Field(min_length=3, max_length=900)


@router.post("/api/components/design/generate-background")
async def generate_draft_design_background_endpoint(
    body: GenerateDesignBackgroundRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
    upload_dir=Depends(get_upload_dir),
) -> dict[str, str]:
    bg_url = await generate_component_design_background_image(
        settings=settings,
        sessions=sessions,
        user_id=user.id,
        upload_dir=upload_dir,
        prompt=body.prompt,
    )
    if not bg_url:
        raise HTTPException(
            503,
            "La génération d'image IA n'est pas disponible sur cette instance (mode démo ou fournisseur image non configuré).",
        )
    return {"background_image_url": bg_url}


@router.post("/api/components/{component_id}/generate-design-background")
async def generate_component_design_background_endpoint(
    component_id: str,
    body: GenerateDesignBackgroundRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
    upload_dir=Depends(get_upload_dir),
) -> dict[str, Any]:
    with sessions() as db:
        comp = db.scalar(
            select(DynamicComponent).where(
                DynamicComponent.id == component_id,
                DynamicComponent.user_id == user.id,
            )
        )
        if not comp:
            raise HTTPException(404, "Composant introuvable.")

    bg_url = await generate_component_design_background_image(
        settings=settings,
        sessions=sessions,
        user_id=user.id,
        upload_dir=upload_dir,
        prompt=body.prompt,
    )
    if not bg_url:
        raise HTTPException(
            503,
            "La génération d'image IA n'est pas disponible sur cette instance (mode démo ou fournisseur image non configuré).",
        )

    with sessions() as db:
        comp_db = db.scalar(
            select(DynamicComponent).where(
                DynamicComponent.id == component_id,
                DynamicComponent.user_id == user.id,
            )
        )
        if not comp_db:
            raise HTTPException(404, "Composant introuvable.")
        norm_manifest = normalize_manifest(comp_db.manifest_json)
        dc = norm_manifest.get("design_config") or {}
        dc["background_image_url"] = bg_url
        dc["background_image_prompt"] = body.prompt.strip()[:900]
        dc["hero_style"] = "photo_backdrop"
        norm_manifest["design_config"] = dc
        comp_db.manifest_json = normalize_manifest(norm_manifest)
        db.commit()
        db.refresh(comp_db)
        return component_detail_json(comp_db)


@router.get("/api/components/{component_id}")
def get_component_endpoint(
    component_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    with sessions() as db:
        comp = db.scalar(
            select(DynamicComponent).where(
                DynamicComponent.id == component_id,
                DynamicComponent.user_id == user.id,
            )
        )
        if not comp:
            raise HTTPException(404, "Composant introuvable.")
        return component_detail_json(comp)


@router.patch("/api/components/{component_id}")
def update_component_endpoint(
    component_id: str,
    body: UpdateDynamicComponentRequest,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    with sessions() as db:
        comp = db.scalar(
            select(DynamicComponent).where(
                DynamicComponent.id == component_id,
                DynamicComponent.user_id == user.id,
            )
        )
        if not comp:
            raise HTTPException(404, "Composant introuvable.")

        history = list(comp.versions_history or [])

        if body.restore_version is not None:
            snap = next(
                (v for v in history if isinstance(v, dict) and v.get("version_number") == body.restore_version),
                None,
            )
            if not snap:
                raise HTTPException(404, "Version introuvable dans l'historique.")
            restored_manifest = normalize_manifest(snap.get("manifest"))
            _validate_user_component_graph(db, user.id, comp.id, restored_manifest)
            history = [_snapshot_version(comp), *history][:MAX_VERSIONS_HISTORY]
            comp.name = str(snap.get("name") or comp.name)
            comp.tagline = str(snap.get("tagline") or comp.tagline)
            comp.mission = str(snap.get("mission") or comp.mission)
            comp.system_prompt = str(snap.get("system_prompt") or comp.system_prompt)
            comp.model = str(snap.get("model") or comp.model)
            comp.creativity = float(snap.get("creativity") or comp.creativity)
            comp.render_mode = str(snap.get("render_mode") or comp.render_mode)
            comp.manifest_json = restored_manifest
            comp.custom_html = str(snap.get("custom_html") or "")
            comp.version_number = comp.version_number + 1
            comp.versions_history = history
            db.commit()
            db.refresh(comp)
            return component_detail_json(comp)

        substantive_change = any(
            v is not None
            for v in (
                body.mission,
                body.system_prompt,
                body.manifest,
                body.custom_html,
                body.render_mode,
            )
        )
        if body.manifest is not None:
            norm_manifest = normalize_manifest(body.manifest)
            _validate_user_component_graph(db, user.id, comp.id, norm_manifest)
        else:
            norm_manifest = None

        if substantive_change:
            history = [_snapshot_version(comp), *history][:MAX_VERSIONS_HISTORY]
            comp.versions_history = history
            comp.version_number = comp.version_number + 1

        if body.name is not None and body.name.strip():
            comp.name = body.name.strip()[:200]
            comp.slug = slugify_component_id(comp.name)
        if body.tagline is not None:
            comp.tagline = body.tagline.strip()[:280]
        if body.description is not None:
            comp.description = body.description.strip()[:4000]
        if body.category is not None and body.category.strip():
            comp.category = body.category.strip()[:60]
        if body.icon is not None and body.icon in VALID_ICON_KEYS:
            comp.icon = body.icon
        if body.accent_tone is not None and body.accent_tone.strip():
            comp.accent_tone = body.accent_tone.strip()[:24]
        if body.mission is not None:
            comp.mission = body.mission.strip()
        if body.system_prompt is not None:
            comp.system_prompt = body.system_prompt.strip()
        if body.model is not None:
            comp.model = body.model.strip() or "auto"
        if body.creativity is not None:
            comp.creativity = body.creativity
        if body.render_mode is not None:
            comp.render_mode = body.render_mode
        if body.is_pinned is not None:
            comp.is_pinned = body.is_pinned
        if body.is_reusable_card is not None:
            comp.is_reusable_card = body.is_reusable_card
        if body.is_shared_template is not None:
            comp.is_shared_template = body.is_shared_template
        if norm_manifest is not None:
            comp.manifest_json = norm_manifest
        if body.custom_html is not None:
            comp.custom_html = (
                inject_component_bridge_runtime_html(body.custom_html.strip(), comp.id)
                if body.custom_html.strip()
                else ""
            )
        if body.canvas_files is not None:
            comp.canvas_files = body.canvas_files

        db.commit()
        db.refresh(comp)
        return component_detail_json(comp)


@router.delete("/api/components/{component_id}", status_code=204)
def delete_component_endpoint(
    component_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> None:
    with sessions() as db:
        comp = db.scalar(
            select(DynamicComponent).where(
                DynamicComponent.id == component_id,
                DynamicComponent.user_id == user.id,
            )
        )
        if not comp:
            raise HTTPException(404, "Composant introuvable.")
        db.delete(comp)
        db.commit()


# ---------------------------------------------------------------------------
# Exécution, Sessions (`runs`), État persistant, UI sur-mesure & Ponts
# ---------------------------------------------------------------------------


class StreamArtifactUiRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    design_notes: str = Field(default="", max_length=3000)
    picked_selector: str = Field(default="", max_length=240)
    picked_html: str = Field(default="", max_length=2500)
    model: str | None = Field(default=None, max_length=160)


@router.post("/api/components/{component_id}/artifact-ui/stream")
async def stream_component_artifact_ui_endpoint(
    component_id: str,
    body: StreamArtifactUiRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
) -> StreamingResponse:
    return StreamingResponse(
        stream_component_artifact_ui_events(
            settings=settings,
            sessions=sessions,
            component_id=component_id,
            user_id=user.id,
            design_notes=body.design_notes,
            picked_selector=body.picked_selector,
            picked_html=body.picked_html,
            model_override=body.model,
            snapshot_fn=_snapshot_version,
            detail_json_fn=component_detail_json,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/api/components/{component_id}/generate-ui")
async def generate_component_ui_endpoint(
    component_id: str,
    body: GenerateCustomUiRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    with sessions() as db:
        comp = db.scalar(
            select(DynamicComponent).where(
                DynamicComponent.id == component_id,
                DynamicComponent.user_id == user.id,
            )
        )
        if not comp:
            raise HTTPException(404, "Composant introuvable.")

    html = await generate_component_custom_html(
        settings=settings,
        component=comp,
        design_notes=body.design_notes,
        model_override=body.model,
    )
    with sessions() as db:
        comp_db = db.scalar(
            select(DynamicComponent).where(
                DynamicComponent.id == component_id,
                DynamicComponent.user_id == user.id,
            )
        )
        if not comp_db:
            raise HTTPException(404, "Composant introuvable.")
        comp_db.versions_history = [
            _snapshot_version(comp_db),
            *(comp_db.versions_history or []),
        ][:MAX_VERSIONS_HISTORY]
        comp_db.version_number = comp_db.version_number + 1
        comp_db.custom_html = html
        comp_db.render_mode = "custom_html"
        db.commit()
        db.refresh(comp_db)
        return component_detail_json(comp_db)


@router.patch("/api/components/{component_id}/state")
def update_component_state_endpoint(
    component_id: str,
    body: UpdateComponentStateRequest,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    with sessions() as db:
        comp = db.scalar(
            select(DynamicComponent).where(
                DynamicComponent.id == component_id,
                DynamicComponent.user_id == user.id,
            )
        )
        if not comp:
            raise HTTPException(404, "Composant introuvable.")
        manifest = normalize_manifest(comp.manifest_json)
        if body.reset:
            comp.user_state_json = dict(
                (manifest.get("state_config") or {}).get("initial_state") or {}
            )
        else:
            current = dict(comp.user_state_json or {})
            current.update(body.state_patch)
            comp.user_state_json = current
        db.commit()
        db.refresh(comp)
        return {"user_state_json": comp.user_state_json}


@router.get("/api/components/{component_id}/runs")
def list_component_runs_endpoint(
    component_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> list[dict[str, Any]]:
    with sessions() as db:
        comp = db.scalar(
            select(DynamicComponent).where(
                DynamicComponent.id == component_id,
                DynamicComponent.user_id == user.id,
            )
        )
        if not comp:
            raise HTTPException(404, "Composant introuvable.")
        runs = list(
            db.scalars(
                select(DynamicComponentRun)
                .where(
                    DynamicComponentRun.component_id == component_id,
                    DynamicComponentRun.user_id == user.id,
                )
                .order_by(DynamicComponentRun.updated_at.desc())
                .limit(30)
            )
        )
        return [component_run_json(r) for r in runs]


@router.post("/api/components/{component_id}/execute")
async def execute_component_endpoint(
    component_id: str,
    body: ExecuteComponentRequest,
    request: Request,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    upload_dir = get_upload_dir(request)
    with sessions() as db:
        comp = db.scalar(
            select(DynamicComponent).where(
                DynamicComponent.id == component_id,
                DynamicComponent.user_id == user.id,
            )
        )
        if not comp:
            raise HTTPException(404, "Composant introuvable.")

        # Support legacy `window.clair.runBrick` calls from migrated `kind='app'` iframes
        if body.legacy_brick_id:
            manifest = normalize_manifest(comp.manifest_json)
            legacy_bricks = manifest.get("legacy_bricks") or []
            needle = body.legacy_brick_id.strip().lower()
            matched = next(
                (
                    b
                    for b in legacy_bricks
                    if isinstance(b, dict)
                    and (needle in {"default", ""} or str(b.get("id") or "").lower() == needle)
                ),
                None,
            )
            if matched:
                return await execute_page_brick(
                    settings=settings,
                    brick=matched,
                    inputs=body.inputs,
                    fallback_model=body.model,
                )

        existing_run: DynamicComponentRun | None = None
        if body.run_id:
            existing_run = db.scalar(
                select(DynamicComponentRun).where(
                    DynamicComponentRun.id == body.run_id,
                    DynamicComponentRun.component_id == component_id,
                    DynamicComponentRun.user_id == user.id,
                )
            )

        prior_messages = (
            list(existing_run.messages_json)
            if existing_run and isinstance(existing_run.messages_json, list)
            else []
        )
        prior_outputs = (
            dict(existing_run.outputs_json)
            if existing_run and isinstance(existing_run.outputs_json, dict)
            else None
        )
        merged_inputs = (
            {**(existing_run.inputs_json or {}), **body.inputs}
            if existing_run
            else dict(body.inputs)
        )

    exec_res = await execute_dynamic_component(
        settings=settings,
        sessions=sessions,
        user_id=user.id,
        component=comp,
        inputs=merged_inputs,
        chat_message=body.chat_message,
        prior_messages=prior_messages,
        prior_outputs=prior_outputs,
        conversation_id=body.conversation_id,
        upload_dir=upload_dir,
        model_override=body.model,
    )

    with sessions() as db:
        comp_db = db.scalar(
            select(DynamicComponent).where(
                DynamicComponent.id == component_id,
                DynamicComponent.user_id == user.id,
            )
        )
        if comp_db is not None:
            manifest = normalize_manifest(comp_db.manifest_json)
            if (manifest.get("state_config") or {}).get("enabled"):
                comp_db.user_state_json = exec_res["state_json"]
            comp_db.updated_at = now()

        if body.run_id:
            run_row = db.scalar(
                select(DynamicComponentRun).where(
                    DynamicComponentRun.id == body.run_id,
                    DynamicComponentRun.component_id == component_id,
                    DynamicComponentRun.user_id == user.id,
                )
            )
        else:
            run_row = None

        if run_row is None:
            run_row = DynamicComponentRun(
                component_id=component_id,
                user_id=user.id,
                title=exec_res["title"],
                inputs_json=merged_inputs,
                outputs_json=exec_res["outputs"],
                messages_json=exec_res["messages"],
                status="completed",
                model_used=exec_res["model_used"],
            )
            db.add(run_row)
        else:
            run_row.inputs_json = merged_inputs
            run_row.outputs_json = exec_res["outputs"]
            run_row.messages_json = exec_res["messages"]
            run_row.model_used = exec_res["model_used"]
            run_row.updated_at = now()

        db.commit()
        db.refresh(run_row)
        return {
            "run": component_run_json(run_row),
            "user_state_json": exec_res["state_json"],
        }


@router.delete("/api/components/{component_id}/runs/{run_id}", status_code=204)
def delete_component_run_endpoint(
    component_id: str,
    run_id: str,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> None:
    with sessions() as db:
        run_row = db.scalar(
            select(DynamicComponentRun).where(
                DynamicComponentRun.id == run_id,
                DynamicComponentRun.component_id == component_id,
                DynamicComponentRun.user_id == user.id,
            )
        )
        if not run_row:
            raise HTTPException(404, "Session d'exécution introuvable.")
        db.delete(run_row)
        db.commit()


def _format_run_as_markdown(comp_name: str, run: DynamicComponentRun) -> str:
    outputs = run.outputs_json if isinstance(run.outputs_json, dict) else {}
    parts = [f"## {run.title or comp_name}"]
    kpis = outputs.get("kpis") if isinstance(outputs.get("kpis"), list) else []
    if kpis:
        parts.append(
            "\n".join(
                f"- **{k.get('label')}** : `{k.get('value')}` ({k.get('delta', '')})"
                for k in kpis
                if isinstance(k, dict)
            )
        )
    gauge = outputs.get("gauge") if isinstance(outputs.get("gauge"), dict) else None
    if gauge:
        parts.append(
            f"**{gauge.get('label', 'Score')}** : `{gauge.get('score')}/100` — {gauge.get('verdict', '')}"
        )
    cards = outputs.get("cards") if isinstance(outputs.get("cards"), list) else []
    for c in cards:
        if isinstance(c, dict):
            parts.append(f"### {c.get('title', 'Point clé')}\n{c.get('body', '')}")
    md = str(outputs.get("markdown") or "").strip()
    if md:
        parts.append(md)
    return "\n\n".join(p for p in parts if p.strip())


@router.post("/api/components/{component_id}/runs/{run_id}/bridge")
async def bridge_component_run_endpoint(
    component_id: str,
    run_id: str,
    body: BridgeComponentRunRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    """Pont de sortie : envoie le résultat d'un composant vers le Tchat, monClair Pages ou Studio Présentations."""
    with sessions() as db:
        comp = db.scalar(
            select(DynamicComponent).where(
                DynamicComponent.id == component_id,
                DynamicComponent.user_id == user.id,
            )
        )
        run = db.scalar(
            select(DynamicComponentRun).where(
                DynamicComponentRun.id == run_id,
                DynamicComponentRun.component_id == component_id,
                DynamicComponentRun.user_id == user.id,
            )
        )
        if not comp or not run:
            raise HTTPException(404, "Composant ou session d'exécution introuvable.")
        comp_name = comp.name
        compiled_md = _format_run_as_markdown(comp_name, run)
        run_title = run.title or comp_name
        raw_sources = (run.outputs_json or {}).get("sources") or []

    if body.target == "chat":
        with sessions() as db:
            conv: Conversation | None = None
            if body.conversation_id:
                conv = db.scalar(
                    select(Conversation).where(
                        Conversation.id == body.conversation_id,
                        Conversation.user_id == user.id,
                    )
                )
            if conv is None:
                conv = Conversation(
                    user_id=user.id,
                    title=run_title[:120],
                    model=settings.default_model,
                )
                db.add(conv)
                db.flush()
            msg = Message(
                conversation_id=conv.id,
                role="assistant",
                content=compiled_md,
                sources=[
                    *([s for s in raw_sources if isinstance(s, dict)][:8]),
                    {
                        "title": f"Composant · {comp_name}",
                        "url": f"clair-studio://components?id={component_id}",
                        "snippet": run_title,
                        "provider": "clair_studio",
                        "studio_action": {
                            "studio": "components",
                            "action": "open",
                            "title": comp_name,
                            "subtitle": run_title,
                            "cta_label": "Ouvrir le composant",
                            "resource_id": component_id,
                            "auto_open": False,
                        },
                    },
                ],
            )
            db.add(msg)
            conv.updated_at = now()
            db.commit()
            return {"target": "chat", "conversation_id": conv.id, "message_id": msg.id}

    if body.target == "page":
        page = await create_draft_web_page(
            settings=settings,
            sessions=sessions,
            user_id=user.id,
            prompt=f"Transforme ce résultat du composant « {comp_name} » en page Web éditoriale claire :\n\n{compiled_md}",
            title=run_title[:180],
            kind="page",
        )
        return {"target": "page", "page_id": page["id"], "title": page["title"]}

    # target == "presentation"
    text_model = resolve_preferred_text_model(settings, None)
    img_model = resolve_preferred_image_model(settings, None)
    plan = await generate_presentation_plan(
        settings,
        prompt=f"Présentation synthétique issue du composant « {comp_name} »",
        corpus=compiled_md,
        length_preset="short",
        deck_format="presenter",
        render_mode="visual_deck",
        style_preset="notebook_editorial",
        language="fr",
        text_model=text_model,
    )
    with sessions() as db:
        pres = Presentation(
            user_id=user.id,
            title=str(plan.get("title") or run_title)[:240],
            subtitle=str(plan.get("subtitle") or comp_name)[:300],
            prompt=compiled_md[:4000],
            render_mode="visual_deck",
            deck_format="presenter",
            length_preset="short",
            style_preset="notebook_editorial",
            language="fr",
            text_model=text_model,
            image_model=img_model,
            status="draft_plan",
            visual_bible=plan.get("visual_bible") or {},
            sources_meta=[{"kind": "component", "title": comp_name}],
        )
        db.add(pres)
        db.flush()
        for idx, sl in enumerate(plan.get("slides") or []):
            db.add(
                PresentationSlide(
                    presentation_id=pres.id,
                    position=idx,
                    slide_type=str(sl.get("slide_type") or "bullets"),
                    title=str(sl.get("title") or f"Slide {idx + 1}")[:240],
                    subtitle=str(sl.get("subtitle") or "")[:280],
                    category=str(sl.get("category") or "")[:80],
                    content_json=sl.get("content_json") or {},
                    speaker_notes=str(sl.get("speaker_notes") or ""),
                    image_prompt=str(sl.get("image_prompt") or ""),
                )
            )
        db.commit()
        return {"target": "presentation", "presentation_id": pres.id, "title": pres.title}
