"""Service centralisé de suivi des appels IA et d'agrégation analytique Admin.

Invariants :
- Identification du composant et de l'utilisateur via `ContextVar` (posé par le middleware HTTP
  et les workers de fond), sans modifier la signature des 193 points d'appels LLM.
- Enregistrement strictement non-bloquant : une erreur DB de télémétrie ne fait JAMAIS échouer
  un appel IA.
- En `DEMO_MODE=true`, aucun événement n'est persisté (sauf `force=True` dans les tests).
- Regroupement journalier `day` (`YYYY-MM-DD`) en fuseau `Europe/Paris`.
"""

from __future__ import annotations

import asyncio
import csv
import datetime
import io
import logging
import re
import threading
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, Iterator
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import asc, desc, func, or_, select
from sqlalchemy.orm import Session, sessionmaker

from .ai_models_config import get_usd_to_eur_rate
from .ai_pricing import estimate_call_cost, normalize_usage_model, usd_to_eur
from .ai_tier import get_request_ai_tier
from .ai_usage_models import AiUsageEvent
from .models import User, now as utc_now

_logger = logging.getLogger("uvicorn.error")

try:
    _PARIS_TZ = ZoneInfo("Europe/Paris")
except ZoneInfoNotFoundError:
    _PARIS_TZ = datetime.timezone.utc

_SESSIONS_LOCK = threading.Lock()
_SESSIONS_FACTORY: sessionmaker | None = None

_USAGE_COMPONENT: ContextVar[str] = ContextVar("clair_usage_component", default="other")
_USAGE_OPERATION: ContextVar[str] = ContextVar("clair_usage_operation", default="")
_USAGE_USER_ID: ContextVar[str | None] = ContextVar("clair_usage_user_id", default=None)

COMPONENT_LABELS: dict[str, str] = {
    "chat": "Tchat principal",
    "chat_attachments": "Pièces jointes & OCR",
    "flashback": "Studio Cours (Flashback)",
    "courses": "Cours (ancien)",
    "finance": "Finance & Bourse",
    "brain": "Deuxième Cerveau",
    "writing": "Création Littéraire",
    "interior": "Aménagement d'Intérieur",
    "books": "Fiches de Lecture",
    "presentations": "Studio Présentations",
    "images": "Studio Images",
    "sounds": "Sons & Musique",
    "pages": "cLAIr Pages",
    "components": "Mes Composants",
    "blogs": "Blogs d'actualité",
    "arena": "Arène de Réflexion",
    "deepsearch": "DeepSearch",
    "hermes": "Hermes Agent",
    "jarvis": "Mode Jarvis (Vocal)",
    "voice": "Voix (TTS / STT)",
    "language": "Studio Langues",
    "code": "Studio Code",
    "visual_docs": "Documents Illustrés",
    "doc_reader": "Lecteur de Documents",
    "videos": "Mes Vidéos YouTube",
    "topics": "Espaces Thématiques",
    "memories": "Mémoires",
    "skills": "Compétences",
    "agent_teams": "Équipes Multi-Agents",
    "system": "Système & Modèles",
    "other": "Autre / Interne",
}

PROVIDER_LABELS: dict[str, str] = {
    "vertex_oauth": "Google Vertex AI (OAuth)",
    "vertex_api_key": "Google Vertex AI (API Key)",
    "gemini_api": "Google Gemini API",
    "openrouter": "OpenRouter",
    "mistral": "Mistral AI",
    "ideogram": "Ideogram",
    "elevenlabs": "ElevenLabs",
    "unknown": "Autre",
}

CALL_KIND_LABELS: dict[str, str] = {
    "llm": "LLM (Texte)",
    "llm_stream": "LLM (Stream)",
    "image": "Image",
    "ocr": "OCR",
    "tts": "Voix (TTS)",
    "stt": "Dictée (STT)",
    "music": "Musique / SFX",
    "embedding": "Embeddings",
    "decision": "Décision",
    "deep_research": "Deep Research",
}

# Ordre important : les préfixes les plus spécifiques en premier.
_PATH_PREFIX_TO_COMPONENT: tuple[tuple[str, str], ...] = (
    ("/api/flashback", "flashback"),
    ("/api/finance", "finance"),
    ("/api/brain", "brain"),
    ("/api/writing", "writing"),
    ("/api/interior", "interior"),
    ("/api/books", "books"),
    ("/api/presentations", "presentations"),
    ("/api/images", "images"),
    ("/api/sounds", "sounds"),
    ("/api/pages", "pages"),
    ("/api/components", "components"),
    ("/api/blogs", "blogs"),
    ("/api/arena", "arena"),
    ("/api/research-reports", "deepsearch"),
    ("/api/hermes", "hermes"),
    ("/api/voice", "voice"),
    ("/api/language", "language"),
    ("/api/code", "code"),
    ("/api/visual-docs", "visual_docs"),
    ("/api/doc-reader", "doc_reader"),
    ("/api/videos", "videos"),
    ("/api/topics", "topics"),
    ("/api/memories", "memories"),
    ("/api/skills", "skills"),
    ("/api/agent-teams", "agent_teams"),
    ("/api/courses", "courses"),
    ("/api/attachments", "chat_attachments"),
    ("/api/conversations", "chat"),
    ("/api/models", "system"),
    ("/api/settings", "system"),
    ("/api/system", "system"),
)

_ID_SEGMENT_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f-]{27,}$|^[0-9]+$|^[A-Za-z0-9_-]{20,}$"
)


def component_label(component: str) -> str:
    return COMPONENT_LABELS.get(component, component or "Autre")


def provider_label(provider: str) -> str:
    return PROVIDER_LABELS.get(provider, provider or "Autre")


def call_kind_label(kind: str) -> str:
    return CALL_KIND_LABELS.get(kind, kind or "Autre")


def today_paris(dt: datetime.datetime | None = None) -> str:
    ref = dt or datetime.datetime.now(datetime.timezone.utc)
    if ref.tzinfo is None:
        ref = ref.replace(tzinfo=datetime.timezone.utc)
    return ref.astimezone(_PARIS_TZ).date().isoformat()


def infer_component_from_path(path: str) -> tuple[str, str]:
    """Déduit `(component, operation)` depuis un chemin HTTP `/api/...`."""
    clean = (path or "").split("?", 1)[0].strip()
    if not clean:
        return "other", ""

    # Cas particulier Jarvis sous `/api/conversations/{id}/jarvis`
    if clean.startswith("/api/conversations/") and clean.rstrip("/").endswith("/jarvis"):
        return "jarvis", "conversations/jarvis"

    component = "other"
    for prefix, comp in _PATH_PREFIX_TO_COMPONENT:
        if clean == prefix or clean.startswith(prefix + "/"):
            component = comp
            break

    # Normalise l'opération en remplaçant les UUID / IDs longs par `{id}`
    segments = [seg for seg in clean.split("/") if seg and seg != "api"]
    norm_segs = ["{id}" if _ID_SEGMENT_RE.fullmatch(seg) else seg for seg in segments]
    operation = "/".join(norm_segs)[:120]
    return component, operation


@contextmanager
def usage_context(
    *,
    component: str | None = None,
    operation: str | None = None,
    user_id: str | None = None,
) -> Iterator[None]:
    """Définit le contexte composant/opération/utilisateur pour les appels IA imbriqués."""
    tok_comp = _USAGE_COMPONENT.set(component) if component is not None else None
    tok_op = _USAGE_OPERATION.set(operation[:120]) if operation is not None else None
    tok_uid = _USAGE_USER_ID.set(user_id) if user_id is not None else None
    try:
        yield
    finally:
        if tok_comp is not None:
            _USAGE_COMPONENT.reset(tok_comp)
        if tok_op is not None:
            _USAGE_OPERATION.reset(tok_op)
        if tok_uid is not None:
            _USAGE_USER_ID.reset(tok_uid)


def set_usage_user_id(user_id: str | None) -> None:
    if user_id:
        _USAGE_USER_ID.set(str(user_id))


def get_usage_context() -> tuple[str, str, str | None]:
    return _USAGE_COMPONENT.get(), _USAGE_OPERATION.get(), _USAGE_USER_ID.get()


def configure_ai_usage_sessions(sessions: sessionmaker | None) -> None:
    global _SESSIONS_FACTORY
    with _SESSIONS_LOCK:
        _SESSIONS_FACTORY = sessions


def _get_sessions_factory() -> sessionmaker | None:
    with _SESSIONS_LOCK:
        return _SESSIONS_FACTORY


def record_ai_usage(
    *,
    settings: Any = None,
    model: str,
    provider: str,
    call_kind: str = "llm",
    input_tokens: int = 0,
    output_tokens: int = 0,
    thinking_tokens: int = 0,
    cached_tokens: int = 0,
    unit_count: float = 1.0,
    tokens_are_heuristic: bool = False,
    status: str = "ok",
    http_status: int | None = None,
    latency_ms: int = 0,
    component: str | None = None,
    operation: str | None = None,
    user_id: str | None = None,
    ai_tier: str | None = None,
    force: bool = False,
    sessions: sessionmaker | None = None,
) -> None:
    """Enregistre un événement d'appel IA de manière synchrone et résiliente (ne lève jamais)."""
    if not force and settings is not None and getattr(settings, "demo_mode", False):
        return
    factory = sessions or _get_sessions_factory()
    if factory is None:
        return

    ctx_comp, ctx_op, ctx_uid = get_usage_context()
    eff_comp = (component or ctx_comp or "other")[:64]
    eff_op = (operation if operation is not None else ctx_op or "")[:120]
    eff_uid = user_id if user_id is not None else ctx_uid
    if ai_tier is not None:
        eff_tier = str(ai_tier)[:16]
    else:
        tier_val, _ = get_request_ai_tier()
        eff_tier = "premium" if tier_val == "premium" else "standard"

    norm_model = normalize_usage_model(model)[:140]
    in_t = max(0, int(input_tokens or 0))
    out_t = max(0, int(output_tokens or 0))
    think_t = max(0, int(thinking_tokens or 0))
    cache_t = max(0, int(cached_tokens or 0))
    units = max(0.0, float(unit_count if unit_count is not None else 1.0))

    if status == "error":
        cost_usd, pricing_src = 0.0, "none"
    else:
        cost_usd, pricing_src = estimate_call_cost(
            model=norm_model,
            call_kind=call_kind,
            input_tokens=in_t,
            output_tokens=out_t,
            thinking_tokens=think_t,
            cached_tokens=cache_t,
            unit_count=units,
            tokens_are_heuristic=tokens_are_heuristic,
        )

    created = utc_now()
    event = AiUsageEvent(
        created_at=created,
        day=today_paris(created),
        user_id=eff_uid,
        component=eff_comp,
        operation=eff_op,
        provider=str(provider or "unknown")[:40],
        call_kind=str(call_kind or "llm")[:24],
        model=norm_model,
        ai_tier=eff_tier,
        input_tokens=in_t,
        output_tokens=out_t,
        thinking_tokens=think_t,
        cached_tokens=cache_t,
        unit_count=units,
        estimated_cost_usd=cost_usd,
        pricing_source=pricing_src[:24],
        status=str(status or "ok")[:16],
        http_status=int(http_status) if http_status is not None else None,
        latency_ms=max(0, int(latency_ms or 0)),
    )

    try:
        with factory() as db:
            db.add(event)
            db.commit()
    except Exception as exc:
        _logger.debug("Télémétrie IA ignorée (erreur DB) : %s", exc)


async def record_ai_usage_async(**kwargs: Any) -> None:
    """Enregistre un événement d'appel IA hors de la boucle asyncio (non-bloquant)."""
    if not kwargs.get("force") and kwargs.get("settings") is not None and getattr(kwargs["settings"], "demo_mode", False):
        return
    if kwargs.get("sessions") is None and _get_sessions_factory() is None:
        return
    # Capturer le ContextVar dans la coroutine courante avant de passer dans le thread pool.
    ctx_comp, ctx_op, ctx_uid = get_usage_context()
    kwargs.setdefault("component", ctx_comp)
    kwargs.setdefault("operation", ctx_op)
    kwargs.setdefault("user_id", ctx_uid)
    if kwargs.get("ai_tier") is None:
        tier_val, _ = get_request_ai_tier()
        kwargs["ai_tier"] = "premium" if tier_val == "premium" else "standard"
    try:
        await asyncio.to_thread(record_ai_usage, **kwargs)
    except Exception as exc:
        _logger.debug("Télémétrie IA async ignorée : %s", exc)


# ---------------------------------------------------------------------------
# Requêtes analytiques pour la Zone Admin
# ---------------------------------------------------------------------------

_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def resolve_date_range(
    *,
    date_from: str | None = None,
    date_to: str | None = None,
    days: int | None = 30,
) -> tuple[str, str]:
    """Résout `(start_day, end_day)` en `YYYY-MM-DD` (Europe/Paris)."""
    today_str = today_paris()
    today_date = datetime.date.fromisoformat(today_str)

    end_str = date_to if (date_to and _DATE_RE.fullmatch(date_to)) else today_str
    if date_from and _DATE_RE.fullmatch(date_from):
        start_str = date_from
    else:
        span = max(1, min(365, int(days or 30)))
        start_date = datetime.date.fromisoformat(end_str) - datetime.timedelta(days=span - 1)
        start_str = start_date.isoformat()

    if start_str > end_str:
        start_str, end_str = end_str, start_str
    return start_str, end_str


def _build_filter_clauses(
    *,
    start_day: str,
    end_day: str,
    component: str | None = None,
    model: str | None = None,
    provider: str | None = None,
    call_kind: str | None = None,
    ai_tier: str | None = None,
    user_id: str | None = None,
    status: str | None = None,
    search: str | None = None,
) -> list[Any]:
    clauses: list[Any] = [
        AiUsageEvent.day >= start_day,
        AiUsageEvent.day <= end_day,
    ]
    if component:
        clauses.append(AiUsageEvent.component == component)
    if model:
        clauses.append(AiUsageEvent.model == model)
    if provider:
        clauses.append(AiUsageEvent.provider == provider)
    if call_kind:
        clauses.append(AiUsageEvent.call_kind == call_kind)
    if ai_tier:
        clauses.append(AiUsageEvent.ai_tier == ai_tier)
    if user_id:
        clauses.append(AiUsageEvent.user_id == user_id)
    if status:
        clauses.append(AiUsageEvent.status == status)
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        clauses.append(
            or_(
                AiUsageEvent.model.ilike(pattern),
                AiUsageEvent.component.ilike(pattern),
                AiUsageEvent.operation.ilike(pattern),
                AiUsageEvent.provider.ilike(pattern),
            )
        )
    return clauses


def _load_eodhd_today_summary() -> dict[str, Any]:
    """Lit la consommation locale EODHD du jour (0 appel réseau)."""
    try:
        from .finance_eodhd_usage import get_local_usage

        data = get_local_usage()
        return {
            "date_utc": str(data.get("date_utc") or ""),
            "total_requests": int(data.get("total_requests") or 0),
            "total_calls": int(data.get("total_calls") or 0),
            "by_endpoint": list(data.get("by_endpoint") or [])[:8],
        }
    except Exception:
        return {"date_utc": "", "total_requests": 0, "total_calls": 0, "by_endpoint": []}


def query_usage_summary(
    db: Session,
    *,
    date_from: str | None = None,
    date_to: str | None = None,
    days: int | None = 30,
    component: str | None = None,
    model: str | None = None,
    provider: str | None = None,
    call_kind: str | None = None,
    ai_tier: str | None = None,
    user_id: str | None = None,
    status: str | None = None,
    search: str | None = None,
) -> dict[str, Any]:
    """Agrège les appels, tokens et coûts estimés (EUR + USD) par jour, composant, modèle, fournisseur et utilisateur."""
    start_day, end_day = resolve_date_range(date_from=date_from, date_to=date_to, days=days)
    rate = get_usd_to_eur_rate()
    clauses = _build_filter_clauses(
        start_day=start_day,
        end_day=end_day,
        component=component,
        model=model,
        provider=provider,
        call_kind=call_kind,
        ai_tier=ai_tier,
        user_id=user_id,
        status=status,
        search=search,
    )

    # Totaux filtrés
    tot_row = db.execute(
        select(
            func.count(AiUsageEvent.id),
            func.coalesce(func.sum(AiUsageEvent.input_tokens), 0),
            func.coalesce(func.sum(AiUsageEvent.output_tokens), 0),
            func.coalesce(func.sum(AiUsageEvent.thinking_tokens), 0),
            func.coalesce(func.sum(AiUsageEvent.cached_tokens), 0),
            func.coalesce(func.sum(AiUsageEvent.estimated_cost_usd), 0.0),
            func.coalesce(func.avg(AiUsageEvent.latency_ms), 0.0),
        ).where(*clauses)
    ).one()

    total_calls = int(tot_row[0] or 0)
    total_in = int(tot_row[1] or 0)
    total_out = int(tot_row[2] or 0)
    total_think = int(tot_row[3] or 0)
    total_cache = int(tot_row[4] or 0)
    total_usd = float(tot_row[5] or 0.0)
    avg_latency_ms = int(round(float(tot_row[6] or 0.0)))

    error_calls = int(
        db.scalar(
            select(func.count(AiUsageEvent.id)).where(*clauses, AiUsageEvent.status == "error")
        )
        or 0
    )
    prem_row = db.execute(
        select(
            func.count(AiUsageEvent.id),
            func.coalesce(func.sum(AiUsageEvent.estimated_cost_usd), 0.0),
        ).where(*clauses, AiUsageEvent.ai_tier == "premium")
    ).one()
    premium_calls = int(prem_row[0] or 0)
    premium_usd = float(prem_row[1] or 0.0)

    today_str = today_paris()
    today_row = db.execute(
        select(
            func.count(AiUsageEvent.id),
            func.coalesce(func.sum(AiUsageEvent.estimated_cost_usd), 0.0),
        ).where(AiUsageEvent.day == today_str)
    ).one()
    today_calls = int(today_row[0] or 0)
    today_usd = float(today_row[1] or 0.0)

    month_prefix = today_str[:7] + "-01"
    month_usd = float(
        db.scalar(
            select(func.coalesce(func.sum(AiUsageEvent.estimated_cost_usd), 0.0)).where(
                AiUsageEvent.day >= month_prefix,
                AiUsageEvent.day <= today_str,
            )
        )
        or 0.0
    )

    # Par jour
    day_rows = db.execute(
        select(
            AiUsageEvent.day,
            func.count(AiUsageEvent.id),
            func.coalesce(func.sum(AiUsageEvent.input_tokens), 0),
            func.coalesce(func.sum(AiUsageEvent.output_tokens), 0),
            func.coalesce(func.sum(AiUsageEvent.thinking_tokens), 0),
            func.coalesce(func.sum(AiUsageEvent.cached_tokens), 0),
            func.coalesce(func.sum(AiUsageEvent.estimated_cost_usd), 0.0),
        )
        .where(*clauses)
        .group_by(AiUsageEvent.day)
        .order_by(asc(AiUsageEvent.day))
    ).all()

    err_by_day_rows = db.execute(
        select(AiUsageEvent.day, func.count(AiUsageEvent.id))
        .where(*clauses, AiUsageEvent.status == "error")
        .group_by(AiUsageEvent.day)
    ).all()
    err_by_day = {str(r[0]): int(r[1] or 0) for r in err_by_day_rows}

    by_day = [
        {
            "day": str(r[0]),
            "calls": int(r[1] or 0),
            "input_tokens": int(r[2] or 0),
            "output_tokens": int(r[3] or 0),
            "thinking_tokens": int(r[4] or 0),
            "cached_tokens": int(r[5] or 0),
            "total_tokens": int(r[2] or 0) + int(r[3] or 0) + int(r[4] or 0),
            "error_calls": err_by_day.get(str(r[0]), 0),
            "cost_usd": round(float(r[6] or 0.0), 6),
            "cost_eur": usd_to_eur(float(r[6] or 0.0), rate=rate),
        }
        for r in day_rows
    ]

    active_days = max(1, len(by_day))

    # Par composant
    comp_rows = db.execute(
        select(
            AiUsageEvent.component,
            func.count(AiUsageEvent.id),
            func.coalesce(func.sum(AiUsageEvent.input_tokens), 0),
            func.coalesce(func.sum(AiUsageEvent.output_tokens), 0),
            func.coalesce(func.sum(AiUsageEvent.thinking_tokens), 0),
            func.coalesce(func.sum(AiUsageEvent.estimated_cost_usd), 0.0),
        )
        .where(*clauses)
        .group_by(AiUsageEvent.component)
        .order_by(desc(func.coalesce(func.sum(AiUsageEvent.estimated_cost_usd), 0.0)), desc(func.count(AiUsageEvent.id)))
    ).all()
    by_component = [
        {
            "component": str(r[0]),
            "label": component_label(str(r[0])),
            "calls": int(r[1] or 0),
            "input_tokens": int(r[2] or 0),
            "output_tokens": int(r[3] or 0),
            "thinking_tokens": int(r[4] or 0),
            "total_tokens": int(r[2] or 0) + int(r[3] or 0) + int(r[4] or 0),
            "cost_usd": round(float(r[5] or 0.0), 6),
            "cost_eur": usd_to_eur(float(r[5] or 0.0), rate=rate),
            "share_pct": round((float(r[5] or 0.0) / total_usd) * 100.0, 1) if total_usd > 0 else 0.0,
        }
        for r in comp_rows
    ]

    # Par modèle
    model_rows = db.execute(
        select(
            AiUsageEvent.model,
            AiUsageEvent.provider,
            AiUsageEvent.call_kind,
            func.count(AiUsageEvent.id),
            func.coalesce(func.sum(AiUsageEvent.input_tokens), 0),
            func.coalesce(func.sum(AiUsageEvent.output_tokens), 0),
            func.coalesce(func.sum(AiUsageEvent.thinking_tokens), 0),
            func.coalesce(func.sum(AiUsageEvent.estimated_cost_usd), 0.0),
        )
        .where(*clauses)
        .group_by(AiUsageEvent.model, AiUsageEvent.provider, AiUsageEvent.call_kind)
        .order_by(desc(func.coalesce(func.sum(AiUsageEvent.estimated_cost_usd), 0.0)), desc(func.count(AiUsageEvent.id)))
    ).all()
    by_model = [
        {
            "model": str(r[0]),
            "provider": str(r[1]),
            "provider_label": provider_label(str(r[1])),
            "call_kind": str(r[2]),
            "call_kind_label": call_kind_label(str(r[2])),
            "calls": int(r[3] or 0),
            "input_tokens": int(r[4] or 0),
            "output_tokens": int(r[5] or 0),
            "thinking_tokens": int(r[6] or 0),
            "total_tokens": int(r[4] or 0) + int(r[5] or 0) + int(r[6] or 0),
            "cost_usd": round(float(r[7] or 0.0), 6),
            "cost_eur": usd_to_eur(float(r[7] or 0.0), rate=rate),
            "share_pct": round((float(r[7] or 0.0) / total_usd) * 100.0, 1) if total_usd > 0 else 0.0,
        }
        for r in model_rows
    ]

    # Par fournisseur
    prov_rows = db.execute(
        select(
            AiUsageEvent.provider,
            func.count(AiUsageEvent.id),
            func.coalesce(func.sum(AiUsageEvent.estimated_cost_usd), 0.0),
        )
        .where(*clauses)
        .group_by(AiUsageEvent.provider)
        .order_by(desc(func.coalesce(func.sum(AiUsageEvent.estimated_cost_usd), 0.0)))
    ).all()
    by_provider = [
        {
            "provider": str(r[0]),
            "label": provider_label(str(r[0])),
            "calls": int(r[1] or 0),
            "cost_usd": round(float(r[2] or 0.0), 6),
            "cost_eur": usd_to_eur(float(r[2] or 0.0), rate=rate),
            "share_pct": round((float(r[2] or 0.0) / total_usd) * 100.0, 1) if total_usd > 0 else 0.0,
        }
        for r in prov_rows
    ]

    # Par utilisateur
    user_map = {
        str(u.id): str(u.username)
        for u in db.scalars(select(User)).all()
    }
    user_rows = db.execute(
        select(
            AiUsageEvent.user_id,
            func.count(AiUsageEvent.id),
            func.coalesce(func.sum(AiUsageEvent.estimated_cost_usd), 0.0),
        )
        .where(*clauses)
        .group_by(AiUsageEvent.user_id)
        .order_by(desc(func.coalesce(func.sum(AiUsageEvent.estimated_cost_usd), 0.0)))
    ).all()
    by_user = [
        {
            "user_id": str(r[0]) if r[0] else "",
            "username": user_map.get(str(r[0]), "Système / Arrière-plan") if r[0] else "Système / Arrière-plan",
            "calls": int(r[1] or 0),
            "cost_usd": round(float(r[2] or 0.0), 6),
            "cost_eur": usd_to_eur(float(r[2] or 0.0), rate=rate),
        }
        for r in user_rows
    ]

    # Facettes disponibles sur la période (sans filtres restrictifs)
    period_clauses = [AiUsageEvent.day >= start_day, AiUsageEvent.day <= end_day]
    avail_components = [
        {"value": str(r[0]), "label": component_label(str(r[0]))}
        for r in db.execute(
            select(AiUsageEvent.component).where(*period_clauses).distinct().order_by(asc(AiUsageEvent.component))
        ).all()
    ]
    avail_models = [
        str(r[0])
        for r in db.execute(
            select(AiUsageEvent.model).where(*period_clauses).distinct().order_by(asc(AiUsageEvent.model))
        ).all()
    ]
    avail_providers = [
        {"value": str(r[0]), "label": provider_label(str(r[0]))}
        for r in db.execute(
            select(AiUsageEvent.provider).where(*period_clauses).distinct().order_by(asc(AiUsageEvent.provider))
        ).all()
    ]
    avail_kinds = [
        {"value": str(r[0]), "label": call_kind_label(str(r[0]))}
        for r in db.execute(
            select(AiUsageEvent.call_kind).where(*period_clauses).distinct().order_by(asc(AiUsageEvent.call_kind))
        ).all()
    ]
    avail_users = [
        {"id": uid_val, "username": uname}
        for uid_val, uname in sorted(user_map.items(), key=lambda x: x[1].lower())
    ]

    return {
        "currency": "EUR",
        "usd_to_eur": rate,
        "date_from": start_day,
        "date_to": end_day,
        "today": today_str,
        "totals": {
            "calls": total_calls,
            "ok_calls": max(0, total_calls - error_calls),
            "error_calls": error_calls,
            "input_tokens": total_in,
            "output_tokens": total_out,
            "thinking_tokens": total_think,
            "cached_tokens": total_cache,
            "total_tokens": total_in + total_out + total_think,
            "cost_usd": round(total_usd, 6),
            "cost_eur": usd_to_eur(total_usd, rate=rate),
            "avg_daily_cost_eur": usd_to_eur(total_usd / active_days, rate=rate),
            "avg_latency_ms": avg_latency_ms,
            "premium_calls": premium_calls,
            "premium_cost_usd": round(premium_usd, 6),
            "premium_cost_eur": usd_to_eur(premium_usd, rate=rate),
            "today_calls": today_calls,
            "today_cost_usd": round(today_usd, 6),
            "today_cost_eur": usd_to_eur(today_usd, rate=rate),
            "month_cost_usd": round(month_usd, 6),
            "month_cost_eur": usd_to_eur(month_usd, rate=rate),
        },
        "by_day": by_day,
        "by_component": by_component,
        "by_model": by_model,
        "by_provider": by_provider,
        "by_user": by_user,
        "filters": {
            "components": avail_components,
            "models": avail_models,
            "providers": avail_providers,
            "call_kinds": avail_kinds,
            "users": avail_users,
        },
        "eodhd_today": _load_eodhd_today_summary(),
    }


_EVENT_SORT_COLUMNS: dict[str, Any] = {
    "created_at": AiUsageEvent.created_at,
    "day": AiUsageEvent.day,
    "component": AiUsageEvent.component,
    "model": AiUsageEvent.model,
    "provider": AiUsageEvent.provider,
    "call_kind": AiUsageEvent.call_kind,
    "ai_tier": AiUsageEvent.ai_tier,
    "input_tokens": AiUsageEvent.input_tokens,
    "output_tokens": AiUsageEvent.output_tokens,
    "total_tokens": (AiUsageEvent.input_tokens + AiUsageEvent.output_tokens + AiUsageEvent.thinking_tokens),
    "estimated_cost_usd": AiUsageEvent.estimated_cost_usd,
    "latency_ms": AiUsageEvent.latency_ms,
    "status": AiUsageEvent.status,
}


def query_usage_events(
    db: Session,
    *,
    date_from: str | None = None,
    date_to: str | None = None,
    days: int | None = 30,
    component: str | None = None,
    model: str | None = None,
    provider: str | None = None,
    call_kind: str | None = None,
    ai_tier: str | None = None,
    user_id: str | None = None,
    status: str | None = None,
    search: str | None = None,
    sort_by: str = "created_at",
    sort_dir: str = "desc",
    limit: int = 100,
    offset: int = 0,
) -> dict[str, Any]:
    """Retourne la liste paginée et triée des appels IA."""
    start_day, end_day = resolve_date_range(date_from=date_from, date_to=date_to, days=days)
    rate = get_usd_to_eur_rate()
    clauses = _build_filter_clauses(
        start_day=start_day,
        end_day=end_day,
        component=component,
        model=model,
        provider=provider,
        call_kind=call_kind,
        ai_tier=ai_tier,
        user_id=user_id,
        status=status,
        search=search,
    )

    safe_limit = max(1, min(200, int(limit or 100)))
    safe_offset = max(0, int(offset or 0))
    sort_col = _EVENT_SORT_COLUMNS.get(sort_by, AiUsageEvent.created_at)
    order_expr = asc(sort_col) if str(sort_dir).lower() == "asc" else desc(sort_col)

    total = int(db.scalar(select(func.count(AiUsageEvent.id)).where(*clauses)) or 0)
    rows = db.scalars(
        select(AiUsageEvent)
        .where(*clauses)
        .order_by(order_expr, desc(AiUsageEvent.created_at))
        .offset(safe_offset)
        .limit(safe_limit)
    ).all()

    user_map = {str(u.id): str(u.username) for u in db.scalars(select(User)).all()}
    items = [
        {
            "id": ev.id,
            "created_at": ev.created_at.isoformat() if ev.created_at else "",
            "day": ev.day,
            "user_id": ev.user_id or "",
            "username": user_map.get(ev.user_id or "", "Système") if ev.user_id else "Système",
            "component": ev.component,
            "component_label": component_label(ev.component),
            "operation": ev.operation,
            "provider": ev.provider,
            "provider_label": provider_label(ev.provider),
            "call_kind": ev.call_kind,
            "call_kind_label": call_kind_label(ev.call_kind),
            "model": ev.model,
            "ai_tier": ev.ai_tier,
            "input_tokens": ev.input_tokens,
            "output_tokens": ev.output_tokens,
            "thinking_tokens": ev.thinking_tokens,
            "cached_tokens": ev.cached_tokens,
            "total_tokens": ev.input_tokens + ev.output_tokens + ev.thinking_tokens,
            "unit_count": ev.unit_count,
            "cost_usd": round(float(ev.estimated_cost_usd or 0.0), 6),
            "cost_eur": usd_to_eur(float(ev.estimated_cost_usd or 0.0), rate=rate),
            "pricing_source": ev.pricing_source,
            "status": ev.status,
            "http_status": ev.http_status,
            "latency_ms": ev.latency_ms,
        }
        for ev in rows
    ]

    return {
        "currency": "EUR",
        "usd_to_eur": rate,
        "date_from": start_day,
        "date_to": end_day,
        "total": total,
        "limit": safe_limit,
        "offset": safe_offset,
        "items": items,
    }


def _csv_safe(value: Any) -> str:
    text = str(value if value is not None else "")
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + text
    return text


def export_usage_csv(
    db: Session,
    *,
    date_from: str | None = None,
    date_to: str | None = None,
    days: int | None = 30,
    component: str | None = None,
    model: str | None = None,
    provider: str | None = None,
    call_kind: str | None = None,
    ai_tier: str | None = None,
    user_id: str | None = None,
    status: str | None = None,
    search: str | None = None,
    max_rows: int = 10_000,
) -> str:
    """Exporte les événements filtrés en CSV UTF-8 sécurisé (anti-injection formule)."""
    start_day, end_day = resolve_date_range(date_from=date_from, date_to=date_to, days=days)
    rate = get_usd_to_eur_rate()
    clauses = _build_filter_clauses(
        start_day=start_day,
        end_day=end_day,
        component=component,
        model=model,
        provider=provider,
        call_kind=call_kind,
        ai_tier=ai_tier,
        user_id=user_id,
        status=status,
        search=search,
    )
    rows = db.scalars(
        select(AiUsageEvent)
        .where(*clauses)
        .order_by(desc(AiUsageEvent.created_at))
        .limit(max_rows)
    ).all()
    user_map = {str(u.id): str(u.username) for u in db.scalars(select(User)).all()}

    buf = io.StringIO()
    buf.write("\ufeff")  # BOM UTF-8 pour Excel
    writer = csv.writer(buf, delimiter=";")
    writer.writerow(
        [
            "Date",
            "Horodatage UTC",
            "Utilisateur",
            "Composant",
            "Opération",
            "Fournisseur",
            "Type",
            "Modèle",
            "Palier",
            "Tokens Entrée",
            "Tokens Sortie",
            "Tokens Thinking",
            "Tokens Cache",
            "Unités",
            "Coût estimé (EUR)",
            "Coût estimé (USD)",
            "Source tarif",
            "Statut",
            "HTTP",
            "Latence (ms)",
        ]
    )
    for ev in rows:
        cost_usd = round(float(ev.estimated_cost_usd or 0.0), 6)
        cost_eur = usd_to_eur(cost_usd, rate=rate)
        writer.writerow(
            [
                _csv_safe(ev.day),
                _csv_safe(ev.created_at.isoformat() if ev.created_at else ""),
                _csv_safe(user_map.get(ev.user_id or "", "Système") if ev.user_id else "Système"),
                _csv_safe(component_label(ev.component)),
                _csv_safe(ev.operation),
                _csv_safe(provider_label(ev.provider)),
                _csv_safe(call_kind_label(ev.call_kind)),
                _csv_safe(ev.model),
                _csv_safe("IA+" if ev.ai_tier == "premium" else "Standard"),
                ev.input_tokens,
                ev.output_tokens,
                ev.thinking_tokens,
                ev.cached_tokens,
                ev.unit_count,
                f"{cost_eur:.6f}",
                f"{cost_usd:.6f}",
                _csv_safe(ev.pricing_source),
                _csv_safe(ev.status),
                ev.http_status if ev.http_status is not None else "",
                ev.latency_ms,
            ]
        )
    return buf.getvalue()
