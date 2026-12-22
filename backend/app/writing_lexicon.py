"""Boîte à outils Lexicale & d'Inspiration (« Trouver le mot juste ») propulsée par `google/gemini-helium`."""

from __future__ import annotations

from typing import Any

from .courses_router_ai import extract_json_object
from .offline_mode import assert_online_provider
from .writing_writers import WRITING_HELIUM_MODEL, call_writing_llm


def _demo_lexicon(mode: str, query: str) -> dict[str, Any]:
    q = query.strip()
    if mode == "synonyms":
        return {
            "mode": "synonyms",
            "query": q,
            "model_used": f"{WRITING_HELIUM_MODEL} (demo)",
            "groups": [
                {"register": "Courant", "items": [f"{q} (précis)", "net", "franc", "vif"]},
                {"register": "Littéraire / Soutenu", "items": ["âpre", "incisif", "limpide", "souverain"]},
                {"register": "Expressif / Imagé", "items": ["mordant", "tranchant", "embrasé"]},
                {"register": "Familier / Oral", "items": ["sec", "cash", "brut"]},
            ],
            "antonyms": ["terne", "mou", "flou"],
            "usage_tip": f"Choisis le registre qui colle à la voix de ton narrateur pour remplacer « {q} ».",
        }
    return {
        "mode": "lexicon",
        "query": q,
        "model_used": f"{WRITING_HELIUM_MODEL} (demo)",
        "categories": [
            {"name": "Noms & éléments", "items": ["houle", "ressac", "embruns", "écume", "lame", "estran", "grain"]},
            {"name": "Verbes d'action", "items": ["déferler", "gronder", "scintiller", "fouetter", "refluir", "clapoter"]},
            {"name": "Adjectifs & matières", "items": ["saumâtre", "glauque", "plombé", "salin", "étale", "démonté"]},
            {"name": "Sensations (sons, odeurs, lumières)", "items": ["iode âcre", "fracas sourd", "reflets d'étain", "sel sur les lèvres"]},
            {"name": "Images & tournures", "items": ["une mer d'encre", "l'horizon avalé par la brume", "le souffle froid du large"]},
        ],
        "usage_tip": f"Pioche 2 ou 3 mots sensoriels autour de « {q} » plutôt que d'empiler les adjectifs.",
    }


async def query_writing_lexicon(
    settings: Any,
    *,
    mode: str,
    query: str,
    context_sentence: str = "",
) -> dict[str, Any]:
    """Génère des synonymes nuancés ou un champ lexical thématique via `google/gemini-helium`."""
    clean_query = str(query or "").strip()[:200]
    if not clean_query:
        raise ValueError("Saisis un mot ou un thème.")
    clean_mode = "synonyms" if mode == "synonyms" else "lexicon"

    assert_online_provider(settings, "l'aide lexicale IA")

    if getattr(settings, "demo_mode", False):
        return _demo_lexicon(clean_mode, clean_query)

    if clean_mode == "synonyms":
        system_prompt = (
            "Tu es un lexicographe littéraire français. Donne des synonymes riches et nuancés pour un écrivain. "
            "Réponds EXCLUSIVEMENT en JSON valide :\n"
            "{\n"
            '  "groups": [\n'
            '    {"register": "Courant", "items": ["..."]},\n'
            '    {"register": "Littéraire / Soutenu", "items": ["..."]},\n'
            '    {"register": "Expressif / Imagé", "items": ["..."]},\n'
            '    {"register": "Familier / Oral", "items": ["..."]}\n'
            "  ],\n"
            '  "antonyms": ["..."],\n'
            '  "usage_tip": "Conseil bref et concret sur les nuances d\'emploi"\n'
            "}"
        )
        user_msg = f"Mot ou expression : {clean_query}" + (
            f"\nPhrase de contexte : {context_sentence[:500]}" if context_sentence.strip() else ""
        )
    else:
        system_prompt = (
            "Tu es un lexicographe et inspirateur littéraire français. Fournis un champ lexical riche, concret et évocateur "
            "autour du thème demandé (ex. océan, forêt la nuit, peur). "
            "Réponds EXCLUSIVEMENT en JSON valide :\n"
            "{\n"
            '  "categories": [\n'
            '    {"name": "Noms & éléments", "items": ["..."]},\n'
            '    {"name": "Verbes d\'action", "items": ["..."]},\n'
            '    {"name": "Adjectifs & matières", "items": ["..."]},\n'
            '    {"name": "Sensations (sons, odeurs, lumières)", "items": ["..."]},\n'
            '    {"name": "Images & tournures", "items": ["..."]}\n'
            "  ],\n"
            '  "usage_tip": "Conseil bref pour utiliser ce vocabulaire avec justesse"\n'
            "}"
        )
        user_msg = f"Thème / ambiance : {clean_query}" + (
            f"\nContexte de la scène : {context_sentence[:500]}" if context_sentence.strip() else ""
        )

    raw, model_used = await call_writing_llm(
        settings,
        [{"role": "system", "content": system_prompt}, {"role": "user", "content": user_msg}],
        model=WRITING_HELIUM_MODEL,
        max_tokens=2048,
        temperature=0.6,
        feature_label="Boîte à outils Lexique",
    )
    parsed = extract_json_object(raw) or {}
    if clean_mode == "synonyms":
        return {
            "mode": "synonyms",
            "query": clean_query,
            "model_used": model_used,
            "groups": parsed.get("groups") if isinstance(parsed.get("groups"), list) else [],
            "antonyms": parsed.get("antonyms") if isinstance(parsed.get("antonyms"), list) else [],
            "usage_tip": str(parsed.get("usage_tip") or ""),
        }
    return {
        "mode": "lexicon",
        "query": clean_query,
        "model_used": model_used,
        "categories": parsed.get("categories") if isinstance(parsed.get("categories"), list) else [],
        "usage_tip": str(parsed.get("usage_tip") or ""),
    }
