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
import re
import threading
from typing import Any

import yaml

_logger = logging.getLogger("uvicorn.error")

_DEFAULT_TIERS: dict[str, str] = {
    "fast_lite": "google/gemini-3.5-flash-lite",
    "standard": "google/gemini-3.8-flash",
    "reasoning": "google/gemini-helium",
    "premium": "google/gemini-4-neon",
}

_DEFAULT_TASKS: dict[str, str] = {
    "chat_default": "google/gemini-3.8-flash",
    "summary": "google/gemini-3.5-flash-lite",
    "search_query": "google/gemini-3.5-flash-lite",
    "web_search_decision": "google/gemini-3.5-flash-lite",
    "deep_search_plan": "google/gemini-helium",
    "deep_search_synthesis": "google/gemini-3.8-flash",
    "deep_search_audit": "google/gemini-helium",
    "hermes": "google/gemini-helium",
    "courses_fast": "google/gemini-3.8-flash",
    "courses_reasoning": "google/gemini-helium",
    "courses_chat": "google/gemini-3.8-flash",
    "courses_ocr": "google/gemini-3.8-flash",
    "courses_stt": "gemini-2.5-flash",
    "finance_strategist": "google/gemini-helium",
    "finance_slides": "google/gemini-helium",
    "finance_portfolio_import": "google/gemini-3.8-flash",
    "presentations": "google/gemini-helium",
    "writing": "google/gemini-helium",
    "interior_architect": "google/gemini-helium",
    "books": "google/gemini-helium",
    "brain": "google/gemini-3.8-flash",
    "blogs": "google/gemini-3.8-flash",
    "pages": "google/gemini-3.8-flash",
    "image_prompt": "google/gemini-3.8-flash",
    "skill_prompt": "google/gemini-3.8-flash",
    "multi_agent": "google/gemini-helium",
    "vision_ocr": "google/gemini-3.8-flash",
}

_DEFAULT_USD_TO_EUR = 0.92

VALID_REASONING_EFFORTS: tuple[str, ...] = ("auto", "minimal", "low", "medium", "high")

REASONING_EFFORT_OPTIONS: tuple[dict[str, str], ...] = (
    {"value": "auto", "label": "Auto (moteur)"},
    {"value": "minimal", "label": "Minimal (ultra-éco)"},
    {"value": "low", "label": "Faible (rapide)"},
    {"value": "medium", "label": "Moyen (équilibré)"},
    {"value": "high", "label": "Élevé (profond)"},
)

_DEFAULT_TIER_REASONING: dict[str, str] = {
    "fast_lite": "minimal",
    "standard": "low",
    "reasoning": "medium",
    "premium": "high",
}

_DEFAULT_TASK_REASONING: dict[str, str] = {
    "chat_default": "low",
    "summary": "minimal",
    "search_query": "minimal",
    "web_search_decision": "minimal",
    "deep_search_plan": "medium",
    "deep_search_synthesis": "low",
    "deep_search_audit": "medium",
    "hermes": "low",
    "courses_fast": "low",
    "courses_reasoning": "medium",
    "courses_chat": "low",
    "courses_ocr": "minimal",
    "courses_stt": "auto",
    "finance_strategist": "medium",
    "finance_slides": "medium",
    "finance_portfolio_import": "low",
    "presentations": "medium",
    "writing": "medium",
    "interior_architect": "medium",
    "books": "medium",
    "brain": "low",
    "blogs": "low",
    "pages": "low",
    "image_prompt": "low",
    "skill_prompt": "low",
    "multi_agent": "medium",
    "vision_ocr": "minimal",
}

_LOCK = threading.Lock()
_CACHED_PATH: Path | None = None
_CACHED_MTIME_NS: int | None = None
_CACHED_TIERS: dict[str, str] = dict(_DEFAULT_TIERS)
_CACHED_TASKS: dict[str, str] = dict(_DEFAULT_TASKS)
_CACHED_TIER_REASONING: dict[str, str] = dict(_DEFAULT_TIER_REASONING)
_CACHED_TASK_REASONING: dict[str, str] = dict(_DEFAULT_TASK_REASONING)
_CACHED_USD_TO_EUR: float = _DEFAULT_USD_TO_EUR
_CACHED_PRICING: dict[str, dict[str, float]] = {}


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


_SAFE_MODEL_RE = re.compile(r"^[A-Za-z0-9._-]+(?:/[A-Za-z0-9._:@+-]+)*$")

TIER_CATALOG: tuple[dict[str, str], ...] = (
    {"key": "fast_lite", "label": "Micro-tâches (Éco+)", "description": "Résumés, requêtes web, décisions invisibles"},
    {"key": "standard", "label": "Standard (Rapide)", "description": "Tchat par défaut et tâches courantes"},
    {"key": "reasoning", "label": "Raisonnement (Studios)", "description": "Analyse, STEM, rédaction exigeante"},
    {"key": "premium", "label": "Premium (Bouton IA+)", "description": "Escalade manuelle 1 clic dans les studios"},
)

TASK_CATALOG: tuple[dict[str, str], ...] = (
    # Tchat & Recherche
    {"key": "chat_default", "group": "Tchat & Recherche", "label": "Tchat principal (défaut)", "description": "Modèle sélectionné par défaut à l'ouverture d'un tchat"},
    {"key": "summary", "group": "Tchat & Recherche", "label": "Résumés & compression", "description": "Synthèse glissante de contexte et résumés doc-reader"},
    {"key": "search_query", "group": "Tchat & Recherche", "label": "Reformulation recherche web", "description": "Génération des requêtes SearXNG"},
    {"key": "web_search_decision", "group": "Tchat & Recherche", "label": "Décision recherche web auto", "description": "Arbitrage rapide si une recherche web est utile"},
    {"key": "deep_search_plan", "group": "Tchat & Recherche", "label": "DeepSearch — Planification", "description": "Découpage des axes de recherche approfondie"},
    {"key": "deep_search_synthesis", "group": "Tchat & Recherche", "label": "DeepSearch — Synthèse", "description": "Extraction et rédaction intermédiaire"},
    {"key": "deep_search_audit", "group": "Tchat & Recherche", "label": "DeepSearch — Audit final", "description": "Vérification factuelle et cohérence finale"},
    {"key": "hermes", "group": "Tchat & Recherche", "label": "Hermes Agent", "description": "Agent autonome outillé MCP"},
    {"key": "multi_agent", "group": "Tchat & Recherche", "label": "Équipes Multi-Agents", "description": "Modèle par défaut des personas multi-agents"},
    # Studio Cours
    {"key": "courses_fast", "group": "Studio Cours (Flashback)", "label": "Cours — Tâches rapides", "description": "Teaser, drill, fiches mémo, hors-STEM"},
    {"key": "courses_reasoning", "group": "Studio Cours (Flashback)", "label": "Cours — Raisonnement & STEM", "description": "Exercices, méthode, synthèse V/F, preuves"},
    {"key": "courses_chat", "group": "Studio Cours (Flashback)", "label": "Cours — Tuteurs IA", "description": "Tchat Socrate, Professeur, Feynman, Coach"},
    {"key": "courses_ocr", "group": "Studio Cours (Flashback)", "label": "Cours — OCR & Vision", "description": "Transcription de documents et schémas de cours"},
    {"key": "courses_stt", "group": "Studio Cours (Flashback)", "label": "Cours — Dictée vocale (STT)", "description": "Transcription audio Mode Réciter / Oral"},
    # Finance
    {"key": "finance_strategist", "group": "Finance & Bourse", "label": "Grand Stratège portefeuille", "description": "Analyse approfondie d'allocation et de risques"},
    {"key": "finance_slides", "group": "Finance & Bourse", "label": "Fiches Slides Finance", "description": "Génération des présentations de dossiers boursiers"},
    {"key": "finance_portfolio_import", "group": "Finance & Bourse", "label": "Import portefeuille (OCR/PDF)", "description": "Extraction de relevés et captures de courtier"},
    # Studios Créatifs & Savoir
    {"key": "presentations", "group": "Studios Créatifs & Savoir", "label": "Studio Présentations", "description": "Storyboard et bible visuelle"},
    {"key": "writing", "group": "Studios Créatifs & Savoir", "label": "Création Littéraire", "description": "Relecture, Prof, Ateliers et Écriture auto"},
    {"key": "interior_architect", "group": "Studios Créatifs & Savoir", "label": "Aménagement d'Intérieur", "description": "Architecte IA multimodal (pièces, plans, couleurs & matériaux)"},
    {"key": "books", "group": "Studios Créatifs & Savoir", "label": "Fiches de Lecture", "description": "Synthèse, morale, concepts et flashcards livres"},
    {"key": "brain", "group": "Studios Créatifs & Savoir", "label": "Deuxième Cerveau (Brain)", "description": "Triage, synthèse de notes et SRS"},
    {"key": "blogs", "group": "Studios Créatifs & Savoir", "label": "Studio Blogs", "description": "Rédaction et synthèse d'actualités"},
    {"key": "pages", "group": "Studios Créatifs & Savoir", "label": "cLAIr Pages HTML", "description": "Création de pages éditoriales"},
    {"key": "image_prompt", "group": "Studios Créatifs & Savoir", "label": "Amélioration prompts image", "description": "Enrichissement automatique de prompts visuels"},
    {"key": "skill_prompt", "group": "Studios Créatifs & Savoir", "label": "Amélioration de compétences", "description": "Optimisation des prompts de Skills"},
    {"key": "vision_ocr", "group": "Studios Créatifs & Savoir", "label": "OCR Vertex AI (général)", "description": "OCR PDF/images hors Documents Illustrés"},
)


def _clean_model_id(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    cleaned = value.strip()
    if (
        not cleaned
        or len(cleaned) > 160
        or ".." in cleaned
        or "\\" in cleaned
        or any(ch in cleaned for ch in ("\r", "\n", "\x00"))
        or not _SAFE_MODEL_RE.fullmatch(cleaned)
    ):
        return ""
    return cleaned


def _clean_reasoning_effort(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    norm = value.strip().lower()
    return norm if norm in VALID_REASONING_EFFORTS else ""


def _refresh_cache_locked() -> None:
    global _CACHED_PATH, _CACHED_MTIME_NS, _CACHED_TIERS, _CACHED_TASKS
    global _CACHED_TIER_REASONING, _CACHED_TASK_REASONING, _CACHED_USD_TO_EUR, _CACHED_PRICING

    path = resolve_ai_models_config_path()
    if path is None:
        _CACHED_PATH = None
        _CACHED_MTIME_NS = None
        _CACHED_TIERS = dict(_DEFAULT_TIERS)
        _CACHED_TASKS = dict(_DEFAULT_TASKS)
        _CACHED_TIER_REASONING = dict(_DEFAULT_TIER_REASONING)
        _CACHED_TASK_REASONING = dict(_DEFAULT_TASK_REASONING)
        _CACHED_USD_TO_EUR = _DEFAULT_USD_TO_EUR
        _CACHED_PRICING = {}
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

    new_usd_to_eur = _DEFAULT_USD_TO_EUR
    raw_currency = parsed.get("currency")
    if isinstance(raw_currency, dict):
        raw_rate = raw_currency.get("usd_to_eur")
        if isinstance(raw_rate, (int, float)) and not isinstance(raw_rate, bool) and 0.1 <= float(raw_rate) <= 5.0:
            new_usd_to_eur = float(raw_rate)

    new_pricing: dict[str, dict[str, float]] = {}
    raw_pricing = parsed.get("pricing")
    if isinstance(raw_pricing, dict):
        for model_key, entry in raw_pricing.items():
            norm_key = str(model_key or "").strip().lower()
            if not norm_key or not isinstance(entry, dict):
                continue
            parsed_entry: dict[str, float] = {}
            for field in ("input_per_1m", "output_per_1m", "cached_per_1m", "per_unit"):
                val = entry.get(field)
                if isinstance(val, (int, float)) and not isinstance(val, bool) and float(val) >= 0.0:
                    parsed_entry[field] = float(val)
            if parsed_entry:
                new_pricing[norm_key] = parsed_entry

    new_tier_reasoning = dict(_DEFAULT_TIER_REASONING)
    raw_tier_reasoning = parsed.get("tier_reasoning")
    if isinstance(raw_tier_reasoning, dict):
        for k, v in raw_tier_reasoning.items():
            key = str(k or "").strip().lower()
            val = _clean_reasoning_effort(v)
            if key in _DEFAULT_TIER_REASONING and val:
                new_tier_reasoning[key] = val

    new_task_reasoning = dict(_DEFAULT_TASK_REASONING)
    raw_task_reasoning = parsed.get("task_reasoning")
    if isinstance(raw_task_reasoning, dict):
        for k, v in raw_task_reasoning.items():
            key = str(k or "").strip().lower()
            val = _clean_reasoning_effort(v)
            if key in _DEFAULT_TASK_REASONING and val:
                new_task_reasoning[key] = val

    _CACHED_PATH = path
    _CACHED_MTIME_NS = mtime_ns
    _CACHED_TIERS = new_tiers
    _CACHED_TASKS = new_tasks
    _CACHED_TIER_REASONING = new_tier_reasoning
    _CACHED_TASK_REASONING = new_task_reasoning
    _CACHED_USD_TO_EUR = new_usd_to_eur
    _CACHED_PRICING = new_pricing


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


def get_tier_reasoning(tier_key: str, default: str | None = None) -> str:
    """Retourne le niveau de réflexion configuré pour un palier (`auto|minimal|low|medium|high`)."""
    key = (tier_key or "").strip().lower()
    with _LOCK:
        _refresh_cache_locked()
        val = _CACHED_TIER_REASONING.get(key)
    if val:
        return val
    return default or _DEFAULT_TIER_REASONING.get(key, "auto")


def get_task_reasoning(task_key: str, default: str | None = None) -> str:
    """Retourne le niveau de réflexion configuré pour un type de tâche dans `ai_models.yaml`."""
    key = (task_key or "").strip().lower()
    with _LOCK:
        _refresh_cache_locked()
        val = _CACHED_TASK_REASONING.get(key)
    if val:
        return val
    return default or _DEFAULT_TASK_REASONING.get(key, "auto")


def get_all_task_models() -> dict[str, str]:
    """Retourne une copie du mapping complet `tasks` actuellement chargé."""
    with _LOCK:
        _refresh_cache_locked()
        return dict(_CACHED_TASKS)


def get_usd_to_eur_rate() -> float:
    """Retourne le taux de conversion USD -> EUR configuré dans `ai_models.yaml` (défaut 0.92)."""
    with _LOCK:
        _refresh_cache_locked()
        return _CACHED_USD_TO_EUR


def get_pricing_overrides() -> dict[str, dict[str, float]]:
    """Retourne les surcharges tarifaires USD (`pricing:`) configurées dans `ai_models.yaml`."""
    with _LOCK:
        _refresh_cache_locked()
        return {k: dict(v) for k, v in _CACHED_PRICING.items()}


def get_full_ai_models_config() -> dict[str, Any]:
    """Retourne l'état complet chargé depuis `ai_models.yaml` pour l'éditeur Admin."""
    with _LOCK:
        _refresh_cache_locked()
        path = _CACHED_PATH or resolve_ai_models_config_path()
        writable = False
        if path is not None:
            writable = os.access(path, os.W_OK)
        else:
            fallback_path = Path(__file__).resolve().parents[2] / "ai_models.yaml"
            writable = os.access(fallback_path.parent, os.W_OK)
        return {
            "tiers": dict(_CACHED_TIERS),
            "tasks": dict(_CACHED_TASKS),
            "tier_reasoning": dict(_CACHED_TIER_REASONING),
            "task_reasoning": dict(_CACHED_TASK_REASONING),
            "reasoning_options": [dict(x) for x in REASONING_EFFORT_OPTIONS],
            "usd_to_eur": _CACHED_USD_TO_EUR,
            "pricing": {k: dict(v) for k, v in _CACHED_PRICING.items()},
            "tier_catalog": [dict(x) for x in TIER_CATALOG],
            "task_catalog": [dict(x) for x in TASK_CATALOG],
            "defaults": {
                "tiers": dict(_DEFAULT_TIERS),
                "tasks": dict(_DEFAULT_TASKS),
                "tier_reasoning": dict(_DEFAULT_TIER_REASONING),
                "task_reasoning": dict(_DEFAULT_TASK_REASONING),
                "usd_to_eur": _DEFAULT_USD_TO_EUR,
            },
            "config_path": str(path) if path is not None else "",
            "writable": writable,
        }


def save_ai_models_config(
    *,
    tiers: dict[str, str] | None = None,
    tasks: dict[str, str] | None = None,
    tier_reasoning: dict[str, str] | None = None,
    task_reasoning: dict[str, str] | None = None,
    usd_to_eur: float | None = None,
    pricing: dict[str, dict[str, float]] | None = None,
) -> dict[str, Any]:
    """Met à jour `ai_models.yaml` en place (compatible bind-mount Docker) et recharge à chaud."""
    global _CACHED_PATH, _CACHED_MTIME_NS, _CACHED_TIERS, _CACHED_TASKS
    global _CACHED_TIER_REASONING, _CACHED_TASK_REASONING, _CACHED_USD_TO_EUR, _CACHED_PRICING

    with _LOCK:
        _refresh_cache_locked()
        new_tiers = dict(_CACHED_TIERS)
        if isinstance(tiers, dict):
            for k, v in tiers.items():
                key = str(k or "").strip().lower()
                if key not in _DEFAULT_TIERS:
                    raise ValueError(f"Palier inconnu : {key}")
                cleaned = _clean_model_id(v)
                if not cleaned:
                    raise ValueError(f"Identifiant de modèle invalide pour le palier '{key}'.")
                new_tiers[key] = cleaned

        new_tasks = dict(_CACHED_TASKS)
        if isinstance(tasks, dict):
            for k, v in tasks.items():
                key = str(k or "").strip().lower()
                if key not in _DEFAULT_TASKS:
                    raise ValueError(f"Tâche inconnue : {key}")
                cleaned = _clean_model_id(v)
                if not cleaned:
                    raise ValueError(f"Identifiant de modèle invalide pour la tâche '{key}'.")
                new_tasks[key] = cleaned

        new_tier_reasoning = dict(_CACHED_TIER_REASONING)
        if isinstance(tier_reasoning, dict):
            for k, v in tier_reasoning.items():
                key = str(k or "").strip().lower()
                if key not in _DEFAULT_TIER_REASONING:
                    raise ValueError(f"Palier inconnu pour la réflexion : {key}")
                cleaned_eff = _clean_reasoning_effort(v)
                if not cleaned_eff:
                    raise ValueError(f"Niveau de réflexion invalide pour le palier '{key}'.")
                new_tier_reasoning[key] = cleaned_eff

        new_task_reasoning = dict(_CACHED_TASK_REASONING)
        if isinstance(task_reasoning, dict):
            for k, v in task_reasoning.items():
                key = str(k or "").strip().lower()
                if key not in _DEFAULT_TASK_REASONING:
                    raise ValueError(f"Tâche inconnue pour la réflexion : {key}")
                cleaned_eff = _clean_reasoning_effort(v)
                if not cleaned_eff:
                    raise ValueError(f"Niveau de réflexion invalide pour la tâche '{key}'.")
                new_task_reasoning[key] = cleaned_eff

        new_rate = _CACHED_USD_TO_EUR
        if usd_to_eur is not None:
            if isinstance(usd_to_eur, bool) or not isinstance(usd_to_eur, (int, float)) or not (0.1 <= float(usd_to_eur) <= 5.0):
                raise ValueError("Le taux USD -> EUR doit être compris entre 0.1 et 5.0.")
            new_rate = round(float(usd_to_eur), 4)

        new_pricing = {k: dict(v) for k, v in _CACHED_PRICING.items()}
        if isinstance(pricing, dict):
            parsed_pricing: dict[str, dict[str, float]] = {}
            for model_key, entry in pricing.items():
                mk = _clean_model_id(model_key).lower()
                if not mk or not isinstance(entry, dict):
                    continue
                cleaned_entry: dict[str, float] = {}
                for field in ("input_per_1m", "output_per_1m", "cached_per_1m", "per_unit"):
                    val = entry.get(field)
                    if isinstance(val, (int, float)) and not isinstance(val, bool) and float(val) >= 0.0:
                        cleaned_entry[field] = float(val)
                if cleaned_entry:
                    parsed_pricing[mk] = cleaned_entry
            new_pricing = parsed_pricing

        target = resolve_ai_models_config_path()
        if target is None:
            env_override = (os.environ.get("CLAIR_AI_MODELS_CONFIG") or "").strip()
            target = Path(env_override).expanduser() if env_override else (Path(__file__).resolve().parents[2] / "ai_models.yaml")

        doc: dict[str, Any] = {
            "tiers": new_tiers,
            "tier_reasoning": new_tier_reasoning,
            "tasks": new_tasks,
            "task_reasoning": new_task_reasoning,
            "currency": {"usd_to_eur": new_rate},
        }
        if new_pricing:
            doc["pricing"] = new_pricing

        header = (
            "# Configuration centralisée des modèles IA par type de tâche — clAIr\n"
            "# Rechargé automatiquement à chaud (modifiable ici ou depuis la Zone Admin).\n\n"
        )
        rendered = header + yaml.safe_dump(doc, sort_keys=False, allow_unicode=True)

        # Écriture directe en place pour rester 100 % compatible avec un bind-mount Docker mono-fichier.
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("w", encoding="utf-8") as fh:
            fh.write(rendered)
            fh.flush()
            os.fsync(fh.fileno())

        _CACHED_PATH = target
        try:
            _CACHED_MTIME_NS = target.stat().st_mtime_ns
        except OSError:
            _CACHED_MTIME_NS = None
        _CACHED_TIERS = new_tiers
        _CACHED_TASKS = new_tasks
        _CACHED_TIER_REASONING = new_tier_reasoning
        _CACHED_TASK_REASONING = new_task_reasoning
        _CACHED_USD_TO_EUR = new_rate
        _CACHED_PRICING = new_pricing

    return get_full_ai_models_config()


def reset_ai_models_config_cache() -> None:
    """Réinitialise le cache (utile pour les tests)."""
    global _CACHED_PATH, _CACHED_MTIME_NS, _CACHED_TIERS, _CACHED_TASKS
    global _CACHED_TIER_REASONING, _CACHED_TASK_REASONING, _CACHED_USD_TO_EUR, _CACHED_PRICING
    with _LOCK:
        _CACHED_PATH = None
        _CACHED_MTIME_NS = None
        _CACHED_TIERS = dict(_DEFAULT_TIERS)
        _CACHED_TASKS = dict(_DEFAULT_TASKS)
        _CACHED_TIER_REASONING = dict(_DEFAULT_TIER_REASONING)
        _CACHED_TASK_REASONING = dict(_DEFAULT_TASK_REASONING)
        _CACHED_USD_TO_EUR = _DEFAULT_USD_TO_EUR
        _CACHED_PRICING = {}
