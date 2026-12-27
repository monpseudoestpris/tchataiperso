"""Routes Admin de suivi des appels IA et d'estimation des coûts (`/api/admin/usage/*`)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy.orm import sessionmaker

from ..ai_models_config import (
    _DEFAULT_TASK_REASONING,
    _DEFAULT_TASKS,
    _DEFAULT_TIER_REASONING,
    _DEFAULT_TIERS,
    _DEFAULT_USD_TO_EUR,
    get_full_ai_models_config,
    save_ai_models_config,
)
from ..ai_pricing import estimate_call_cost, usd_to_eur
from ..ai_usage import export_usage_csv, query_usage_events, query_usage_summary
from ..config import Settings
from ..deps import get_sessions, get_settings, require_admin
from ..models import User

router = APIRouter(prefix="/api/admin/usage", tags=["admin-usage"])

_RECOMMENDED_MODELS: tuple[tuple[str, str], ...] = (
    ("google/gemini-3.5-flash-lite", "Gemini 3.5 Flash-Lite (Ultra-éco)"),
    ("google/gemini-3.8-flash", "Gemini 3.8 Flash (Standard rapide)"),
    ("google/gemini-helium", "Gemini Helium (Raisonnement / Studios)"),
    ("google/gemini-4-neon", "Gemini 4 Neon (Premium IA+)"),
    ("google/gemini-4-argon", "Gemini 4 Argon (Haut de gamme)"),
    ("google/gemini-4-carbon", "Gemini 4 Carbon (Haut de gamme)"),
    ("google/gemini-2.5-pro", "Gemini 2.5 Pro"),
    ("google/gemini-2.5-flash", "Gemini 2.5 Flash"),
    ("google/gemini-2.5-flash-lite", "Gemini 2.5 Flash-Lite"),
    ("gemini-2.5-flash", "Gemini 2.5 Flash (STT natif)"),
)


class AdminModelsConfigUpdate(BaseModel):
    tiers: dict[str, str] | None = None
    tasks: dict[str, str] | None = None
    tier_reasoning: dict[str, str] | None = None
    task_reasoning: dict[str, str] | None = None
    usd_to_eur: float | None = None
    pricing: dict[str, dict[str, float]] | None = None


def _build_available_models(settings: Settings, rate: float) -> list[dict[str, object]]:
    seen: set[str] = set()
    items: list[dict[str, object]] = []

    def _add(model_id: str, label: str) -> None:
        mid = model_id.strip()
        if not mid or mid in seen:
            return
        seen.add(mid)
        in_usd, _ = estimate_call_cost(model=mid, input_tokens=1_000_000, output_tokens=0)
        out_usd, _ = estimate_call_cost(model=mid, input_tokens=0, output_tokens=1_000_000)
        items.append(
            {
                "id": mid,
                "label": label,
                "input_eur_1m": round(usd_to_eur(in_usd, rate=rate), 3),
                "output_eur_1m": round(usd_to_eur(out_usd, rate=rate), 3),
            }
        )

    for mid, label in _RECOMMENDED_MODELS:
        _add(mid, label)
    try:
        for m in settings.models:
            if isinstance(m, dict) and m.get("id"):
                _add(str(m["id"]), str(m.get("name") or m["id"]))
    except Exception:
        pass
    return items


@router.get("/summary")
def get_admin_usage_summary(
    date_from: str | None = Query(default=None),
    date_to: str | None = Query(default=None),
    days: int | None = Query(default=30, ge=1, le=365),
    component: str | None = Query(default=None),
    model: str | None = Query(default=None),
    provider: str | None = Query(default=None),
    call_kind: str | None = Query(default=None),
    ai_tier: str | None = Query(default=None),
    user_id: str | None = Query(default=None),
    status: str | None = Query(default=None),
    search: str | None = Query(default=None),
    _admin: User = Depends(require_admin),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        return query_usage_summary(
            db,
            date_from=date_from,
            date_to=date_to,
            days=days,
            component=component,
            model=model,
            provider=provider,
            call_kind=call_kind,
            ai_tier=ai_tier,
            user_id=user_id,
            status=status,
            search=search,
        )


@router.get("/events")
def get_admin_usage_events(
    date_from: str | None = Query(default=None),
    date_to: str | None = Query(default=None),
    days: int | None = Query(default=30, ge=1, le=365),
    component: str | None = Query(default=None),
    model: str | None = Query(default=None),
    provider: str | None = Query(default=None),
    call_kind: str | None = Query(default=None),
    ai_tier: str | None = Query(default=None),
    user_id: str | None = Query(default=None),
    status: str | None = Query(default=None),
    search: str | None = Query(default=None),
    sort_by: str = Query(default="created_at"),
    sort_dir: str = Query(default="desc"),
    limit: int = Query(default=100, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _admin: User = Depends(require_admin),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        return query_usage_events(
            db,
            date_from=date_from,
            date_to=date_to,
            days=days,
            component=component,
            model=model,
            provider=provider,
            call_kind=call_kind,
            ai_tier=ai_tier,
            user_id=user_id,
            status=status,
            search=search,
            sort_by=sort_by,
            sort_dir=sort_dir,
            limit=limit,
            offset=offset,
        )


@router.get("/export.csv")
def export_admin_usage_csv(
    date_from: str | None = Query(default=None),
    date_to: str | None = Query(default=None),
    days: int | None = Query(default=30, ge=1, le=365),
    component: str | None = Query(default=None),
    model: str | None = Query(default=None),
    provider: str | None = Query(default=None),
    call_kind: str | None = Query(default=None),
    ai_tier: str | None = Query(default=None),
    user_id: str | None = Query(default=None),
    status: str | None = Query(default=None),
    search: str | None = Query(default=None),
    _admin: User = Depends(require_admin),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        csv_text = export_usage_csv(
            db,
            date_from=date_from,
            date_to=date_to,
            days=days,
            component=component,
            model=model,
            provider=provider,
            call_kind=call_kind,
            ai_tier=ai_tier,
            user_id=user_id,
            status=status,
            search=search,
        )
    return Response(
        content=csv_text,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="clair-ai-usage.csv"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/models-config")
def get_admin_models_config(
    _admin: User = Depends(require_admin),
    settings: Settings = Depends(get_settings),
):
    cfg = get_full_ai_models_config()
    cfg["available_models"] = _build_available_models(settings, float(cfg.get("usd_to_eur") or 0.92))
    return cfg


@router.put("/models-config")
def update_admin_models_config(
    body: AdminModelsConfigUpdate,
    _admin: User = Depends(require_admin),
    settings: Settings = Depends(get_settings),
):
    try:
        cfg = save_ai_models_config(
            tiers=body.tiers,
            tasks=body.tasks,
            tier_reasoning=body.tier_reasoning,
            task_reasoning=body.task_reasoning,
            usd_to_eur=body.usd_to_eur,
            pricing=body.pricing,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from None
    except OSError as exc:
        raise HTTPException(
            500,
            f"Impossible d'écrire dans ai_models.yaml ({exc}). Vérifiez que le fichier n'est pas monté en lecture seule.",
        ) from None
    cfg["available_models"] = _build_available_models(settings, float(cfg.get("usd_to_eur") or 0.92))
    return cfg


@router.post("/models-config/reset")
def reset_admin_models_config(
    _admin: User = Depends(require_admin),
    settings: Settings = Depends(get_settings),
):
    try:
        cfg = save_ai_models_config(
            tiers=dict(_DEFAULT_TIERS),
            tasks=dict(_DEFAULT_TASKS),
            tier_reasoning=dict(_DEFAULT_TIER_REASONING),
            task_reasoning=dict(_DEFAULT_TASK_REASONING),
            usd_to_eur=_DEFAULT_USD_TO_EUR,
        )
    except OSError as exc:
        raise HTTPException(500, f"Impossible de réinitialiser ai_models.yaml ({exc}).") from None
    cfg["available_models"] = _build_available_models(settings, float(cfg.get("usd_to_eur") or 0.92))
    return cfg
