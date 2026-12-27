"""Moteur d'estimation des coûts des appels IA (USD + conversion EUR).

Priorité des sources tarifaires :
1. Surcharges utilisateur à chaud dans `ai_models.yaml` (`pricing:`) -> `yaml_override`
2. Grille interne des tarifs publics (Vertex AI, Ideogram, Mistral OCR, ElevenLabs) -> `catalog`
3. Cache mémoire OpenRouter (`openrouter._CACHE["models"]`) -> `openrouter`
4. Repli générique par `call_kind` -> `unknown`
"""

from __future__ import annotations

from typing import Any

from .ai_models_config import get_pricing_overrides, get_usd_to_eur_rate

# Tarifs publics indicatifs en USD (par 1M tokens ou par unité média).
# Surchargeables à chaud sans redémarrage dans `ai_models.yaml` (section `pricing:`).
_TOKEN_CATALOG_USD: dict[str, dict[str, float]] = {
    # --- Google Gemini (Vertex AI / Gemini API) ---
    "google/gemini-3.5-flash-lite": {"input_per_1m": 0.10, "output_per_1m": 0.40, "cached_per_1m": 0.01},
    "google/gemini-2.5-flash-lite": {"input_per_1m": 0.10, "output_per_1m": 0.40, "cached_per_1m": 0.01},
    "google/gemini-2.0-flash-lite": {"input_per_1m": 0.075, "output_per_1m": 0.30, "cached_per_1m": 0.01},
    "google/gemini-3.8-flash": {"input_per_1m": 0.30, "output_per_1m": 2.50, "cached_per_1m": 0.03},
    "google/gemini-2.5-flash": {"input_per_1m": 0.30, "output_per_1m": 2.50, "cached_per_1m": 0.03},
    "google/gemini-2.0-flash": {"input_per_1m": 0.10, "output_per_1m": 0.40, "cached_per_1m": 0.025},
    "google/gemini-helium": {"input_per_1m": 0.50, "output_per_1m": 3.00, "cached_per_1m": 0.05},
    "google/gemini-4-neon": {"input_per_1m": 1.25, "output_per_1m": 10.00, "cached_per_1m": 0.125},
    "google/gemini-2.5-pro": {"input_per_1m": 1.25, "output_per_1m": 10.00, "cached_per_1m": 0.125},
    "google/gemini-4-argon": {"input_per_1m": 2.00, "output_per_1m": 12.00, "cached_per_1m": 0.20},
    "google/gemini-4-carbon": {"input_per_1m": 2.00, "output_per_1m": 12.00, "cached_per_1m": 0.20},
    "google/gemini-decision-2": {"input_per_1m": 0.0, "output_per_1m": 0.0, "per_unit": 0.0},
    # --- Embeddings Google ---
    "google/text-embedding-004": {"input_per_1m": 0.025, "output_per_1m": 0.0},
    "google/gemini-embedding-001": {"input_per_1m": 0.025, "output_per_1m": 0.0},
    # --- Modèles courants OpenRouter / externes ---
    "anthropic/claude-sonnet-4": {"input_per_1m": 3.00, "output_per_1m": 15.00, "cached_per_1m": 0.30},
    "anthropic/claude-3.7-sonnet": {"input_per_1m": 3.00, "output_per_1m": 15.00, "cached_per_1m": 0.30},
    "anthropic/claude-3.5-sonnet": {"input_per_1m": 3.00, "output_per_1m": 15.00, "cached_per_1m": 0.30},
    "openai/gpt-4o": {"input_per_1m": 2.50, "output_per_1m": 10.00, "cached_per_1m": 1.25},
    "openai/gpt-4o-mini": {"input_per_1m": 0.15, "output_per_1m": 0.60, "cached_per_1m": 0.075},
    "perplexity/sonar-deep-research": {"input_per_1m": 2.00, "output_per_1m": 8.00},
    "perplexity/sonar-pro": {"input_per_1m": 3.00, "output_per_1m": 15.00},
    "perplexity/sonar": {"input_per_1m": 1.00, "output_per_1m": 1.00},
}

# Tarifs unitaires indicatifs (USD par image, par page OCR, par 1000 caractères TTS, par appel audio/research)
_UNIT_CATALOG_USD: dict[str, float] = {
    # Images Google Cloud
    "google/gemini-nano-banana-3": 0.06,
    "google/gemini-3-pro-image": 0.06,
    "google/gemini-3.1-flash-image": 0.04,
    "google/gemini-2.5-flash-image": 0.039,
    "google/imagen-4": 0.04,
    "google/imagen-3": 0.04,
    # Ideogram
    "ideogram-4-5": 0.06,
    "ideogram-3": 0.05,
    "ideogram-2": 0.05,
    "ideogram-vector-1": 0.08,
    "ideogram-upscale": 0.04,
    # OCR Mistral ($1 / 1000 pages)
    "mistral-ocr-latest": 0.001,
    "mistral-ocr": 0.001,
    # Audio / TTS / STT / Musique
    "elevenlabs-tts": 0.15,  # par 1000 caractères (unit_count = chars / 1000)
    "elevenlabs-sfx": 0.03,
    "elevenlabs-music": 0.08,
    "google/chirp3-hd": 0.03,  # par 1000 caractères
    "google/gemini-2.5-flash-tts": 0.02,  # par 1000 caractères
    "google/lyria": 0.06,
    "voxtral-mini-latest": 0.005,
    "google/deep-research": 0.25,
}


def normalize_usage_model(model: str | None) -> str:
    """Normalise un identifiant de modèle pour l'agrégation et la recherche tarifaire."""
    raw = str(model or "").strip()
    if not raw:
        return "unknown"
    low = raw.lower()
    if low.startswith("publishers/google/models/"):
        bare = low[len("publishers/google/models/") :]
        return f"google/{bare}"
    if low.startswith("models/"):
        bare = low[len("models/") :]
        return f"google/{bare}"
    if low == "gemini-4-hydrogen" or low == "google/gemini-4-hydrogen":
        return "google/gemini-helium"
    if (
        low.startswith("gemini-")
        or low.startswith("imagen-")
        or low.startswith("lyria-")
        or low.startswith("chirp")
        or low.startswith("text-embedding-")
    ):
        return f"google/{low}"
    return low


def _candidate_keys(norm_model: str) -> list[str]:
    """Génère les clés candidates (exacte, sans -preview, sans :suffix, sans préfixe google/)."""
    keys: list[str] = []
    seen: set[str] = set()

    def _add(k: str) -> None:
        if k and k not in seen:
            seen.add(k)
            keys.append(k)

    _add(norm_model)
    no_suffix = norm_model.split(":", 1)[0]
    _add(no_suffix)
    if no_suffix.endswith("-preview"):
        _add(no_suffix[: -len("-preview")])
    if no_suffix.startswith("google/"):
        bare = no_suffix[len("google/") :]
        _add(bare)
        if bare.endswith("-preview"):
            _add(bare[: -len("-preview")])
    return keys


def _lookup_openrouter_pricing(norm_model: str) -> dict[str, float] | None:
    """Consulte le cache mémoire OpenRouter sans aucun appel réseau."""
    try:
        from . import openrouter as _or

        models = _or._CACHE.get("models") or []
    except Exception:
        return None
    if not isinstance(models, list) or not models:
        return None
    target_set = set(_candidate_keys(norm_model))
    for item in models:
        if not isinstance(item, dict):
            continue
        mid = str(item.get("id") or "").strip().lower()
        if mid in target_set or mid.split(":", 1)[0] in target_set:
            p_in = float(item.get("prompt_price_1m") or 0.0)
            p_out = float(item.get("completion_price_1m") or 0.0)
            raw_cache = item.get("input_cache_read_price_1m")
            p_cache = float(raw_cache) if raw_cache is not None else round(p_in * 0.1, 6)
            return {
                "input_per_1m": max(0.0, p_in),
                "output_per_1m": max(0.0, p_out),
                "cached_per_1m": max(0.0, p_cache),
            }
    return None


def _lookup_catalog_entry(
    norm_model: str,
    call_kind: str,
) -> tuple[dict[str, float] | None, str]:
    overrides = get_pricing_overrides()
    candidates = _candidate_keys(norm_model)

    for key in candidates:
        if key in overrides:
            return overrides[key], "yaml_override"

    for key in candidates:
        if key in _TOKEN_CATALOG_USD:
            return _TOKEN_CATALOG_USD[key], "catalog"

    for key in candidates:
        if key in _UNIT_CATALOG_USD:
            return {"per_unit": _UNIT_CATALOG_USD[key]}, "catalog"

    # Correspondance par préfixe pour familles versionnées (ex. imagen-4.0-generate-001, ideogram-3-turbo)
    for prefix, unit_price in _UNIT_CATALOG_USD.items():
        if norm_model.startswith(prefix):
            return {"per_unit": unit_price}, "catalog"
    for prefix, tok_prices in _TOKEN_CATALOG_USD.items():
        if norm_model.startswith(prefix):
            return tok_prices, "catalog"

    or_entry = _lookup_openrouter_pricing(norm_model)
    if or_entry is not None:
        return or_entry, "openrouter"

    # Repli générique par type média si modèle non listé
    if call_kind == "image":
        return {"per_unit": 0.05}, "unknown"
    if call_kind == "ocr":
        return {"per_unit": 0.001}, "unknown"
    if call_kind == "tts":
        return {"per_unit": 0.03}, "unknown"
    if call_kind == "music":
        return {"per_unit": 0.06}, "unknown"
    return None, "unknown"


def estimate_call_cost(
    *,
    model: str,
    call_kind: str = "llm",
    input_tokens: int = 0,
    output_tokens: int = 0,
    thinking_tokens: int = 0,
    cached_tokens: int = 0,
    unit_count: float = 1.0,
    tokens_are_heuristic: bool = False,
) -> tuple[float, str]:
    """Calcule `(estimated_cost_usd, pricing_source)` pour un appel IA."""
    norm_model = normalize_usage_model(model)
    in_tok = max(0, int(input_tokens or 0))
    out_tok = max(0, int(output_tokens or 0))
    think_tok = max(0, int(thinking_tokens or 0))
    cache_tok = min(in_tok, max(0, int(cached_tokens or 0)))
    units = max(0.0, float(unit_count if unit_count is not None else 1.0))

    entry, source = _lookup_catalog_entry(norm_model, call_kind)
    if entry is None:
        return 0.0, "unknown"

    if "per_unit" in entry and (call_kind in {"image", "ocr", "tts", "stt", "music", "decision", "deep_research"} or (in_tok == 0 and out_tok == 0 and think_tok == 0)):
        cost = round(entry["per_unit"] * units, 8)
        return cost, source

    p_in = float(entry.get("input_per_1m", 0.0))
    p_out = float(entry.get("output_per_1m", 0.0))
    p_cache = float(entry.get("cached_per_1m", p_in * 0.1))

    billable_in = max(0, in_tok - cache_tok)
    billable_out = out_tok + think_tok
    cost = (
        (billable_in / 1_000_000.0) * p_in
        + (cache_tok / 1_000_000.0) * p_cache
        + (billable_out / 1_000_000.0) * p_out
    )
    if "per_unit" in entry and units > 0:
        cost += float(entry["per_unit"]) * units

    final_source = "heuristic" if (tokens_are_heuristic and source != "unknown") else source
    return round(max(0.0, cost), 8), final_source


def usd_to_eur(cost_usd: float, *, rate: float | None = None) -> float:
    """Convertit un montant USD en EUR selon le taux configuré dans `ai_models.yaml`."""
    r = rate if rate is not None else get_usd_to_eur_rate()
    return round(float(cost_usd or 0.0) * float(r), 6)
