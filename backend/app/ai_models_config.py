"""Chargeur dynamique à chaud de `ai_models.yaml` (mapping type de tâche -> modèle IA).

Invariants :
- Emplacement canonique : `<racine_du_depot>/ai_models.yaml` (monté en lecture seule sur
  `/app/ai_models.yaml` en Docker ; surchargeable via `CLAIR_AI_MODELS_CONFIG`).
- Rechargement automatique à chaud dès que `mtime_ns` change sur disque (thread-safe).
- Zéro crash si le fichier est absent ou temporairement mal formé : repli sur les défauts sûrs.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
import threading
from typing import Any

import yaml

_logger = logging.getLogger("uvicorn.error")

_DEFAULT_TIERS: dict[str, str] = {
    "fast_lite": "google/gemini-3.8-flash",
    "standard": "google/gemini-helium",
    "reasoning": "google/gemini-helium",
    "premium": "google/gemini-4-neon",
}

_DEFAULT_TASKS: dict[str, str] = {
    "chat_default": "google/gemini-helium",
    "summary": "google/gemini-3.8-flash",
    "search_query": "google/gemini-3.8-flash",
    "web_search_decision": "google/gemini-3.8-flash",
    "deep_search_plan": "google/gemini-helium",
    "deep_search_synthesis": "google/gemini-3.8-flash",
    "deep_search_audit": "google/gemini-helium",
    "hermes": "google/gemini-helium",
    "courses_fast": "google/gemini-helium",
    "courses_reasoning": "google/gemini-helium",
    "courses_chat": "google/gemini-helium",
    "courses_ocr": "google/gemini-3.8-flash",
    "courses_stt": "gemini-2.5-flash",
    "finance_strategist": "google/gemini-helium",
    "finance_slides": "google/gemini-helium",
    "finance_portfolio_import": "google/gemini-helium",
    "presentations": "google/gemini-helium",
    "writing": "google/gemini-helium",
    "brain": "google/gemini-helium",
    "books": "google/gemini-helium",
    "blogs": "google/gemini-3.5-flash-lite",
    "pages": "google/gemini-2.5-flash",
    "image_prompt": "google/gemini-helium",
    "skill_prompt": "google/gemini-helium",
    "multi_agent": "google/gemini-helium",
    "vision_ocr": "google/gemini-3.8-flash",
}

_LOCK = threading.Lock()
_CACHED_PATH: Path | None = None
_CACHED_MTIME_NS: int | None = None
_CACHED_TIERS: dict[str, str] = dict(_DEFAULT_TIERS)
_CACHED_TASKS: dict[str, str] = dict(_DEFAULT_TASKS)


def resolve_ai_models_config_path() -> Path | None:
    """Localise `ai_models.yaml` (variable d'env > `/app/ai_models.yaml` > racine du dépôt)."""
    env_override = (os.environ.get("CLAIR_AI_MODELS_CONFIG") or "").strip()
    if env_override:
        p = Path(env_override).expanduser()
        return p if p.is_file() else None

    candidates = (
        Path("/app/ai_models.yaml"),
        Path(__file__).resolve().parents[2] / "ai_models.yaml",
        Path.cwd() / "ai_models.yaml",
    )
    for cand in candidates:
        try:
            if cand.is_file():
                return cand
        except OSError:
            continue
    return None


def _clean_model_id(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    cleaned = value.strip()
    if not cleaned or len(cleaned) > 200 or any(ch in cleaned for ch in ("\r", "\n", "\x00")):
        return ""
    return cleaned


def _refresh_cache_locked() -> None:
    global _CACHED_PATH, _CACHED_MTIME_NS, _CACHED_TIERS, _CACHED_TASKS

    path = resolve_ai_models_config_path()
    if path is None:
        _CACHED_PATH = None
        _CACHED_MTIME_NS = None
        _CACHED_TIERS = dict(_DEFAULT_TIERS)
        _CACHED_TASKS = dict(_DEFAULT_TASKS)
        return

    try:
        mtime_ns = path.stat().st_mtime_ns
    except OSError:
        return

    if _CACHED_PATH == path and _CACHED_MTIME_NS == mtime_ns:
        return

    try:
        raw_text = path.read_text(encoding="utf-8")
        parsed = yaml.safe_load(raw_text)
    except (OSError, yaml.YAMLError) as exc:
        _logger.warning("Impossible de charger %s (%s) ; conservation de la config précédente.", path, exc)
        return

    if not isinstance(parsed, dict):
        return

    new_tiers = dict(_DEFAULT_TIERS)
    raw_tiers = parsed.get("tiers")
    if isinstance(raw_tiers, dict):
        for k, v in raw_tiers.items():
            key = str(k or "").strip().lower()
            val = _clean_model_id(v)
            if key and val:
                new_tiers[key] = val

    new_tasks = dict(_DEFAULT_TASKS)
    raw_tasks = parsed.get("tasks")
    if isinstance(raw_tasks, dict):
        for k, v in raw_tasks.items():
            key = str(k or "").strip().lower()
            val = _clean_model_id(v)
            if key and val:
                new_tasks[key] = val

    _CACHED_PATH = path
    _CACHED_MTIME_NS = mtime_ns
    _CACHED_TIERS = new_tiers
    _CACHED_TASKS = new_tasks


def get_tier_model(tier_key: str, default: str | None = None) -> str:
    """Retourne le modèle configuré pour un palier (`standard`, `reasoning`, `fast_lite`, `premium`)."""
    key = (tier_key or "").strip().lower()
    with _LOCK:
        _refresh_cache_locked()
        val = _CACHED_TIERS.get(key)
    if val:
        return val
    return default or _DEFAULT_TIERS.get(key, "google/gemini-helium")


def get_task_model(task_key: str, default: str | None = None) -> str:
    """Retourne le modèle configuré pour un type de tâche dans `ai_models.yaml`."""
    key = (task_key or "").strip().lower()
    with _LOCK:
        _refresh_cache_locked()
        val = _CACHED_TASKS.get(key)
    if val:
        return val
    return default or _DEFAULT_TASKS.get(key, "google/gemini-helium")


def get_all_task_models() -> dict[str, str]:
    """Retourne une copie du mapping complet `tasks` actuellement chargé."""
    with _LOCK:
        _refresh_cache_locked()
        return dict(_CACHED_TASKS)


def reset_ai_models_config_cache() -> None:
    """Réinitialise le cache (utile pour les tests)."""
    global _CACHED_PATH, _CACHED_MTIME_NS, _CACHED_TIERS, _CACHED_TASKS
    with _LOCK:
        _CACHED_PATH = None
        _CACHED_MTIME_NS = None
        _CACHED_TIERS = dict(_DEFAULT_TIERS)
        _CACHED_TASKS = dict(_DEFAULT_TASKS)
