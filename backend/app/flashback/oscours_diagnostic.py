"""Module Sprout : mini-quiz diagnostic d'entrée pour le mode 'Oscours, j'ai rien compris !'."""

from __future__ import annotations

from typing import Any

from sqlalchemy.orm import Session

from app.flashback.ai import (
    AiProviderError,
    AiTaskKind,
    DifficultyTier,
    GenerationRequest,
    ModelRouter,
    VertexGenAiAdapter,
)
from app.flashback.ai.clair_adapter import strip_thinking_tags
from app.flashback.ai.json_utils import parse_llm_json_object, salvage_json_object_list
from app.flashback.config import AppSettings
from app.flashback.context_bundle import compile_theme_context_bundle
from app.flashback.coverage_text import sample_text_evenly
from app.flashback.models import CourseMode
from app.flashback.oscours_engine import _ensure_user_theme, _resolve_subject_name
from app.flashback.oscours_prompts import _OSCOURS_ANTI_LEAK_RULE
from app.flashback.pedagogical_prompts import LATEX_RULES_JSON, TRIPLE_VERIFICATION_QCM_SILENT_RULE
from app.flashback.workshop_text_hygiene import strip_llm_reasoning_leaks
from app.flashback.workshops_engine import _domain_for_bundle, _is_offline_demo_vertex

DIAGNOSTIC_LEVELS = ("base", "concept", "application", "nuance")
DIAGNOSTIC_QUESTION_COUNT = 4


def _clean_text(raw: Any) -> str:
    return strip_llm_reasoning_leaks(strip_thinking_tags(str(raw or "").strip()))


def build_oscours_diagnostic_prompt(
    *,
    subject_name: str,
    theme_title: str,
    native_language: str,
    target_topic: str,
    course_context: str,
) -> str:
    topic_block = (
        f"NOTION CIBLÉE PAR L'ÉLÈVE : « {target_topic.strip()[:500]} » "
        "(concentre les 4 questions sur cette notion précise et ses prérequis immédiats).\n"
        if target_topic.strip()
        else "PORTÉE : l'ensemble du thème du cours ci-dessous.\n"
    )
    return (
        "Tu es un pédagogue bienveillant qui conçoit un **mini-quiz diagnostic express en 4 questions** "
        "au tout début du mode « Oscours, j'ai rien compris ! ».\n"
        "Objectif : savoir rapidement si l'élève n'a vraiment rien compris (besoin de repartir de zéro), "
        "s'il a quelques lacunes ciblées, ou si en fait il maîtrise déjà l'essentiel.\n"
        f"Matière : {subject_name or 'Générale'} · Thème : {theme_title} · Langue : {native_language}.\n"
        f"{topic_block}\n"
        "STRUCTURE OBLIGATOIRE DES 4 QUESTIONS PROGRESSIVES :\n"
        "1. `level: \"base\"` — Question très accessible sur le vocabulaire de base ou l'idée générale du chapitre.\n"
        "2. `level: \"concept\"` — Compréhension du mécanisme central ou de la règle clé du cours.\n"
        "3. `level: \"application\"` — Mini-application concrète et rapide (1 calcul très simple ou 1 cas concret).\n"
        "4. `level: \"nuance\"` — Piège classique ou distinction subtile du chapitre (pour départager « ça va vraiment » vs « presque »).\n\n"
        "RÈGLES PÉDAGOGIQUES STRICTES :\n"
        "- Chaque question est 100 % autosuffisante (l'élève n'a pas le cours sous les yeux) et tirée du cours fourni.\n"
        "- Exactement **3 choix courts et distincts** (`choices`) : 1 seule bonne réponse + 2 distracteurs plausibles "
        "reflétant des confusions réelles d'élèves (jamais de blague absurde, jamais « Toutes les réponses », "
        "jamais « Je ne sais pas » car l'interface l'ajoute déjà).\n"
        "- `concept_tag` : étiquette courte (2 à 5 mots, ex. « Coefficient directeur », « Signe de la dérivée ») "
        "nommant la notion testée pour le bilan.\n"
        "- `explanation` : 1 à 2 phrases courtes, chaleureuses et claires expliquant pourquoi la bonne réponse est juste.\n"
        "- Aucune question méta sur « comment réviser » : uniquement le vrai contenu du cours.\n\n"
        f"{TRIPLE_VERIFICATION_QCM_SILENT_RULE}\n\n"
        f"{LATEX_RULES_JSON}\n\n"
        f"{_OSCOURS_ANTI_LEAK_RULE}\n\n"
        "Réponds UNIQUEMENT en JSON strict respectant exactement cette structure :\n"
        '{"questions": [{"level": "base", "concept_tag": "...", "question": "...", '
        '"choices": ["...", "...", "..."], "correct_index": 0, "explanation": "..."}]}\n\n'
        f"Contenu du cours de référence (interne) :\n{sample_text_evenly(course_context, 24_000)}"
    )


def _normalize_diagnostic_question(raw: dict[str, Any], idx: int) -> dict[str, Any] | None:
    question = _clean_text(raw.get("question"))
    raw_choices = raw.get("choices")
    if not question or not isinstance(raw_choices, list):
        return None

    deduped: list[str] = []
    seen_exact: set[str] = set()
    index_map: dict[int, int] = {}
    for orig_idx, item in enumerate(raw_choices):
        cleaned = _clean_text(item)
        if not cleaned:
            continue
        key = " ".join(cleaned.split()).casefold()
        if key in seen_exact:
            continue
        seen_exact.add(key)
        index_map[orig_idx] = len(deduped)
        deduped.append(cleaned[:240])
        if len(deduped) >= 3:
            break

    if len(deduped) < 2:
        return None

    try:
        raw_correct = int(raw.get("correct_index", 0))
    except (TypeError, ValueError):
        raw_correct = 0
    correct_idx = index_map.get(raw_correct, max(0, min(len(deduped) - 1, raw_correct)))

    raw_level = str(raw.get("level") or "").strip().lower()
    level = raw_level if raw_level in DIAGNOSTIC_LEVELS else DIAGNOSTIC_LEVELS[min(idx, len(DIAGNOSTIC_LEVELS) - 1)]
    concept_tag = _clean_text(raw.get("concept_tag"))[:90] or f"Notion {idx + 1}"
    explanation = _clean_text(raw.get("explanation"))[:420] or "C'est bien la réponse attendue d'après le cours."

    return {
        "id": f"diag_{idx + 1}",
        "level": level,
        "concept_tag": concept_tag,
        "question": question[:500],
        "choices": deduped,
        "correct_index": correct_idx,
        "explanation": explanation,
    }


def _build_demo_diagnostic_questions(*, theme_title: str, target_topic: str) -> list[dict[str, Any]]:
    focus = target_topic.strip() or theme_title
    return [
        {
            "id": "diag_1",
            "level": "base",
            "concept_tag": f"Idée de base : {focus[:45]}",
            "question": f"Dans le chapitre « {theme_title} », quel est le rôle principal de « {focus} » ?",
            "choices": [
                "Relier une donnée de départ à un résultat précis grâce à une règle claire",
                "Remplacer toutes les définitions par un résultat au hasard",
                "Uniquement décorer les graphiques sans lien avec les calculs",
            ],
            "correct_index": 0,
            "explanation": f"« {focus} » sert justement à relier des données connues à un résultat prévisible.",
        },
        {
            "id": "diag_2",
            "level": "concept",
            "concept_tag": "Vocabulaire et conditions",
            "question": f"Avant d'appliquer la règle clé de « {focus} », que faut-il vérifier en premier ?",
            "choices": [
                "Les hypothèses et les données exactes fournies par l'énoncé",
                "Le nombre de pages du chapitre",
                "Rien du tout, la règle s'applique toujours sans condition",
            ],
            "correct_index": 0,
            "explanation": "Vérifier les données et conditions d'application évite la majorité des erreurs.",
        },
        {
            "id": "diag_3",
            "level": "application",
            "concept_tag": "Mise en pratique simple",
            "question": f"Sur un petit exemple guidé portant sur « {focus} », quelle démarche est la bonne ?",
            "choices": [
                "Identifier la grandeur cherchée, appliquer la règle étape par étape puis vérifier le résultat",
                "Deviner le résultat final puis inventer une justification après coup",
                "Changer les valeurs de l'énoncé pour éviter le calcul",
            ],
            "correct_index": 0,
            "explanation": "Procéder étape par étape puis vérifier la cohérence garantit un résultat fiable.",
        },
        {
            "id": "diag_4",
            "level": "nuance",
            "concept_tag": "Piège classique",
            "question": f"Quelle erreur classique faut-il absolument éviter sur « {focus} » ?",
            "choices": [
                "Confondre la donnée de départ et le résultat attendu (ou oublier un signe/une unité)",
                "Relire son résultat final pour vérifier qu'il est logique",
                "Faire un petit schéma pour visualiser la situation",
            ],
            "correct_index": 0,
            "explanation": "Inverser entrée/sortie ou oublier un signe est le piège le plus fréquent sur ce thème.",
        },
    ]


def generate_oscours_diagnostic_quiz(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    target_topic: str,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
) -> dict[str, Any]:
    """Génère un mini-quiz diagnostic en 4 questions pour calibrer le mode Oscours."""
    theme = _ensure_user_theme(db, user_id=user_id, theme_id=theme_id)
    subject_name = _resolve_subject_name(db, theme)
    bundle = compile_theme_context_bundle(db, user_id=user_id, theme_id=theme_id, settings=settings)
    cleaned_topic = target_topic.strip()[:500]

    if _is_offline_demo_vertex(settings, vertex):
        return {
            "theme_id": theme_id,
            "target_topic": cleaned_topic,
            "questions": _build_demo_diagnostic_questions(
                theme_title=bundle.theme_title,
                target_topic=cleaned_topic,
            ),
            "model_id": "demo/oscours-diagnostic",
        }

    domain = _domain_for_bundle(
        bundle.context_markdown,
        bundle.course_mode,
        subject_name=subject_name,
        theme_title=bundle.theme_title,
    )
    router = ModelRouter(settings)
    base_route = router.route(
        task=AiTaskKind.COURSE_SECTION_WRITING,
        domain=domain,
        course_mode=CourseMode(bundle.course_mode),
        difficulty=DifficultyTier.EASY,
        context_tokens=bundle.total_tokens,
    )
    retry_route = type(base_route)(
        model_id=base_route.model_id,
        thinking_budget=0,
        temperature=0.2,
        max_output_tokens=max(8_192, base_route.max_output_tokens),
        use_explicit_context_cache=False,
        rationale="oscours_diagnostic_json_retry",
    )
    prompt = build_oscours_diagnostic_prompt(
        subject_name=subject_name,
        theme_title=bundle.theme_title,
        native_language=bundle.native_language,
        target_topic=cleaned_topic,
        course_context=bundle.context_markdown,
    )

    def _extract_questions(raw_text: str) -> list[dict[str, Any]]:
        obj = parse_llm_json_object(raw_text)
        raw_list = obj.get("questions") if isinstance(obj, dict) else None
        if not isinstance(raw_list, list) or not raw_list:
            raw_list = salvage_json_object_list(raw_text, array_keys=("questions", "items"))
        out: list[dict[str, Any]] = []
        for idx, item in enumerate(raw_list or []):
            if not isinstance(item, dict):
                continue
            norm = _normalize_diagnostic_question(item, len(out))
            if norm is not None:
                out.append(norm)
            if len(out) >= DIAGNOSTIC_QUESTION_COUNT:
                break
        return out

    questions: list[dict[str, Any]] = []
    model_used = base_route.model_id
    for attempt_idx, (attempt_route, cache_name) in enumerate(
        ((base_route, bundle.cached_content_name), (retry_route, None))
    ):
        gen = vertex.generate_text(
            GenerationRequest(
                prompt=prompt,
                cached_content_name=cache_name,
                response_mime_type="application/json",
                timeout_seconds=min(90, int(settings.llm_timeout_seconds)),
            ),
            attempt_route,
        )
        model_used = gen.model_id or attempt_route.model_id
        questions = _extract_questions(gen.text)
        if len(questions) >= 2:
            break
        if attempt_idx == 1:
            raise AiProviderError(
                "Impossible de générer le mini-quiz diagnostic pour ce thème. Réessaie dans un instant.",
                provider="vertex_ai",
                operation="generate_oscours_diagnostic_quiz",
            )

    return {
        "theme_id": theme_id,
        "target_topic": cleaned_topic,
        "questions": questions,
        "model_id": model_used,
    }
