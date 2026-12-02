"""Test de positionnement CECRL A1→C2 (6 questions graduées) pour le Studio Langues (ADR-0014, T8)."""

from __future__ import annotations

from typing import Any

from .courses_router_ai import extract_json_object
from .google_cloud import ProviderError
from .language_catalog import Language, LanguageVariant
from .language_content import call_language_llm

CEFR_ORDER = ("A1", "A2", "B1", "B2", "C1", "C2")


def _clip(value: Any, limit: int) -> str:
    return " ".join(str(value or "").split())[:limit]


async def generate_placement_test(
    settings: Any,
    *,
    language: Language,
    variant: LanguageVariant,
) -> list[dict[str, Any]]:
    """Génère 6 questions graduées (1 par niveau A1..C2) pour estimer le niveau CECRL."""
    if getattr(settings, "demo_mode", False):
        return [
            {"id": "p-A1", "level": "A1", "prompt_fr": "Choisissez la traduction de « bonjour »", "excerpt": "", "options": ["Hello", "Goodbye", "Night", "Table"], "answer": "Hello"},
            {"id": "p-A2", "level": "A2", "prompt_fr": "Complétez : Yesterday I ___ to the station.", "excerpt": "", "options": ["went", "go", "going", "gone"], "answer": "went"},
            {"id": "p-B1", "level": "B1", "prompt_fr": "Complétez : If it rains, we ___ at home.", "excerpt": "", "options": ["will stay", "stayed", "staying", "would stayed"], "answer": "will stay"},
            {"id": "p-B2", "level": "B2", "prompt_fr": "Complétez : She suggested that he ___ earlier.", "excerpt": "", "options": ["leave", "leaves", "lefted", "leaving"], "answer": "leave"},
            {"id": "p-C1", "level": "C1", "prompt_fr": "Complétez : Rarely ___ such a clear explanation.", "excerpt": "", "options": ["have I heard", "I have heard", "did I heard", "I heard"], "answer": "have I heard"},
            {"id": "p-C2", "level": "C2", "prompt_fr": "Sens de « to beat around the bush » ?", "excerpt": "", "options": ["Tourner autour du pot", "Aller droit au but", "Prendre la fuite", "Perdre patience"], "answer": "Tourner autour du pot"},
        ]

    system = (
        f"Tu crées un test de positionnement CECRL en {language.name_fr} ({variant.label}, {variant.id}) pour un francophone.\n"
        "Produis EXACTEMENT 6 questions QCM, une pour chaque niveau dans l'ordre : A1, A2, B1, B2, C1, C2.\n"
        "Chaque question doit avoir 4 choix dont une seule bonne réponse sans ambiguïté.\n"
        'Réponds UNIQUEMENT avec un objet JSON : {"questions": [{"level": "A1", "prompt_fr": "consigne courte en français", '
        '"excerpt": "phrase ou contexte éventuel dans la langue cible", "options": ["...", "...", "...", "..."], '
        '"answer": "réponse exacte présente dans options"}]}'
    )
    raw = await call_language_llm(
        settings,
        [{"role": "system", "content": system}, {"role": "user", "content": f"Test de positionnement {language.name_fr} ({variant.id})"}],
        max_tokens=2200,
        temperature=0.35,
    )
    data = extract_json_object(raw)
    questions: list[dict[str, Any]] = []
    for idx, item in enumerate(data.get("questions") or []):
        if not isinstance(item, dict):
            continue
        lvl = str(item.get("level") or "").strip().upper()
        if lvl not in CEFR_ORDER:
            lvl = CEFR_ORDER[min(idx, len(CEFR_ORDER) - 1)]
        answer = _clip(item.get("answer"), 200)
        options = [_clip(o, 200) for o in (item.get("options") or []) if _clip(o, 200)]
        prompt = _clip(item.get("prompt_fr"), 260)
        if not prompt or not answer or len(options) < 2:
            continue
        if answer not in options:
            options[0] = answer
        questions.append(
            {
                "id": f"p-{lvl}-{idx}",
                "level": lvl,
                "prompt_fr": prompt,
                "excerpt": _clip(item.get("excerpt"), 320),
                "options": list(dict.fromkeys(options))[:4],
                "answer": answer,
            }
        )
        if len(questions) >= 6:
            break
    if len(questions) < 4:
        raise ProviderError("Studio Langues : test de positionnement illisible ; réessayez.")
    return questions


def evaluate_placement(results: list[dict[str, Any]]) -> dict[str, Any]:
    """Détermine le niveau CECRL recommandé à partir des réponses `[{level, correct}]`."""
    correct_by_level = {lvl: False for lvl in CEFR_ORDER}
    total_correct = 0
    for item in results:
        lvl = str(item.get("level") or "").strip().upper()
        ok = bool(item.get("correct"))
        if ok:
            total_correct += 1
            if lvl in correct_by_level:
                correct_by_level[lvl] = True

    # Niveau atteint : le plus haut palier réussi sans avoir échoué 2 paliers consécutifs en dessous
    recommended = "A1"
    consecutive_misses = 0
    for lvl in CEFR_ORDER:
        if correct_by_level[lvl]:
            recommended = lvl
            consecutive_misses = 0
        else:
            consecutive_misses += 1
            if consecutive_misses >= 2:
                break

    total = max(1, len(results))
    pct = round(100 * total_correct / total)
    return {
        "recommended_level": recommended,
        "correct_count": total_correct,
        "total_count": len(results),
        "score_pct": pct,
        "summary_fr": f"Vous avez réussi {total_correct}/{len(results)} paliers ({pct} %). Niveau recommandé : {recommended}.",
    }
