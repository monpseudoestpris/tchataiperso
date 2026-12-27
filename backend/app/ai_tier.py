"""Gestion centralisée du Mode Premium IA (`IA+`) par requête HTTP.

Invariants :
- Par défaut (Mode Standard / Éco), tous les composants et studios utilisent `google/gemini-helium`.
- Lorsqu'un utilisateur active le bouton `IA+` (Mode Premium) dans un studio ou choisit un autre modèle
  Google dans le sélecteur rapide, le frontend transmet `X-Clair-Ai-Tier: premium` et éventuellement
  `X-Clair-Ai-Model: google/<model>` sur les requêtes `/api/*` de ce studio.
- Seuls les modèles Google présents dans l'allowlist (`ALLOWED_GOOGLE_TIER_MODELS`) sont acceptés.
- Seuls les appels ciblant le modèle standard (`google/gemini-helium` / `gemini-4-hydrogen`) sont
  promus : les micro-tâches ultra-économiques (`flash-lite`), les modèles non-Google, image, TTS et
  embeddings restent inchangés.
"""

from __future__ import annotations

from contextlib import contextmanager
from contextvars import ContextVar
from typing import Iterator

from .ai_models_config import get_task_reasoning, get_tier_model, get_tier_reasoning

STANDARD_GOOGLE_MODEL = "google/gemini-3.8-flash"
PREMIUM_GOOGLE_MODEL = "google/gemini-4-neon"
ALLOWED_AI_EFFORTS: frozenset[str] = frozenset({"minimal", "low", "medium", "high"})

ALLOWED_GOOGLE_TIER_MODELS: frozenset[str] = frozenset(
    {
        "google/gemini-helium",
        "google/gemini-4-neon",
        "google/gemini-4-argon",
        "google/gemini-4-carbon",
        "google/gemini-2.5-pro",
        "google/gemini-3.8-flash",
        "google/gemini-3.5-flash-lite",
        "google/gemini-2.5-flash",
        "google/gemini-2.5-flash-lite",
    }
)

_PROMOTABLE_BARE_MODELS: frozenset[str] = frozenset(
    {
        "gemini-helium",
        "gemini-4-hydrogen",
        "gemini-3.8-flash",
    }
)

_REQUEST_AI_TIER: ContextVar[str] = ContextVar("clair_request_ai_tier", default="standard")
_REQUEST_AI_MODEL: ContextVar[str] = ContextVar("clair_request_ai_model", default="")
_REQUEST_AI_EFFORT: ContextVar[str] = ContextVar("clair_request_ai_effort", default="")


def _normalize_effort(raw_effort: str | None) -> str:
    norm = (raw_effort or "").strip().lower()
    return norm if norm in ALLOWED_AI_EFFORTS else ""


def _normalize_tier_model(raw_model: str | None) -> str:
    cleaned = (raw_model or "").strip()
    if not cleaned or len(cleaned) > 120:
        return ""
    if "/" not in cleaned:
        cleaned = f"google/{cleaned}"
    low = cleaned.lower()
    if low == "google/gemini-4-hydrogen":
        low = STANDARD_GOOGLE_MODEL
    if low in ALLOWED_GOOGLE_TIER_MODELS:
        return low
    return ""


def get_request_ai_tier() -> tuple[str, str]:
    """Retourne `(tier, model_id)` pour la requête courante (`('standard', '')` par défaut)."""
    return _REQUEST_AI_TIER.get(), _REQUEST_AI_MODEL.get()


def is_premium_ai_tier() -> bool:
    return _REQUEST_AI_TIER.get() == "premium"


def get_request_ai_effort() -> str:
    """Retourne le niveau de réflexion forcé par la requête (`''` si auto)."""
    return _REQUEST_AI_EFFORT.get()


@contextmanager
def request_ai_tier_scope(
    tier_header: str | None,
    model_header: str | None = None,
    effort_header: str | None = None,
) -> Iterator[None]:
    """Active le scope `IA+` / Mode Premium et le niveau de réflexion pour la durée d'une requête HTTP."""
    norm_tier = (tier_header or "").strip().lower()
    norm_model = _normalize_tier_model(model_header)
    norm_effort = _normalize_effort(effort_header)

    if norm_tier in {"premium", "1", "true", "on", "ia+", "plus"}:
        effective_tier = "premium"
        configured_premium = _normalize_tier_model(get_tier_model("premium", PREMIUM_GOOGLE_MODEL))
        effective_model = norm_model or configured_premium or PREMIUM_GOOGLE_MODEL
    elif norm_model and norm_model != STANDARD_GOOGLE_MODEL:
        effective_tier = "premium"
        effective_model = norm_model
    else:
        effective_tier = "standard"
        effective_model = ""

    tok_tier = _REQUEST_AI_TIER.set(effective_tier)
    tok_model = _REQUEST_AI_MODEL.set(effective_model)
    tok_effort = _REQUEST_AI_EFFORT.set(norm_effort)
    try:
        yield
    finally:
        _REQUEST_AI_TIER.reset(tok_tier)
        _REQUEST_AI_MODEL.reset(tok_model)
        _REQUEST_AI_EFFORT.reset(tok_effort)


def _infer_task_key_from_usage_context() -> str:
    """Associe le contexte HTTP `(component, operation)` à la clé de tâche de `ai_models.yaml`."""
    try:
        from .ai_usage import _USAGE_COMPONENT, _USAGE_OPERATION

        comp = (_USAGE_COMPONENT.get() or "").strip().lower()
        op = (_USAGE_OPERATION.get() or "").strip().lower()
    except Exception:
        return ""

    if not comp or comp == "other":
        return ""
    if comp == "chat":
        return "chat_default"
    if comp == "blogs":
        return "blogs"
    if comp == "pages":
        return "pages"
    if comp == "brain":
        return "brain"
    if comp == "books":
        return "books"
    if comp == "writing":
        return "writing"
    if comp == "presentations":
        return "presentations"
    if comp == "images":
        return "image_prompt"
    if comp == "skills":
        return "skill_prompt"
    if comp == "hermes":
        return "hermes"
    if comp == "agent_teams":
        return "multi_agent"
    if comp == "deepsearch":
        return "deep_search_synthesis"
    if comp == "doc_reader":
        return "summary"
    if comp == "finance":
        if "slides" in op:
            return "finance_slides"
        if "import" in op or "screenshot" in op:
            return "finance_portfolio_import"
        return "finance_strategist"
    if comp in {"flashback", "courses"}:
        if "chat" in op:
            return "courses_chat"
        if "ocr" in op or "ingest" in op:
            return "courses_ocr"
        if any(tok in op for tok in ("stem", "synthesis-tf", "methodo", "commentary")):
            return "courses_reasoning"
        return "courses_fast"
    return ""


def apply_request_ai_effort(payload: dict) -> dict:
    """Applique le niveau de réflexion (`X-Clair-Ai-Effort`, palier Premium ou `task_reasoning` YAML)."""
    from .google_cloud import google_model_supports_reasoning

    model = str(payload.get("model") or "").strip()
    if not model or not google_model_supports_reasoning(model):
        return payload

    explicit_effort = _REQUEST_AI_EFFORT.get()
    if explicit_effort:
        if payload.get("reasoning_effort") == explicit_effort:
            return payload
        return {**payload, "reasoning_effort": explicit_effort}

    if payload.get("reasoning_effort"):
        return payload

    if _REQUEST_AI_TIER.get() == "premium":
        prem_eff = _normalize_effort(get_tier_reasoning("premium", "auto"))
        if prem_eff:
            return {**payload, "reasoning_effort": prem_eff}

    task_key = _infer_task_key_from_usage_context()
    if task_key:
        task_eff = _normalize_effort(get_task_reasoning(task_key, "auto"))
        if task_eff:
            return {**payload, "reasoning_effort": task_eff}

    return payload


def apply_request_ai_tier(model: str) -> str:
    """Promeut `google/gemini-helium` vers le modèle Premium si la requête courante est en mode `IA+`."""
    raw = (model or "").strip()
    if not raw:
        return raw
    tier = _REQUEST_AI_TIER.get()
    if tier != "premium":
        return raw

    target = _REQUEST_AI_MODEL.get() or PREMIUM_GOOGLE_MODEL
    has_google_prefix = raw.lower().startswith("google/")
    bare = raw[len("google/") :] if has_google_prefix else raw
    if bare.lower() not in _PROMOTABLE_BARE_MODELS:
        return raw

    if has_google_prefix:
        return target
    return target.removeprefix("google/")
