"""Prompts pédagogiques 'Oscours, j'ai rien compris !' (zéro jargon, pas-à-pas, analogies personnalisées)."""

from __future__ import annotations

import json
from typing import Any

from app.flashback.coverage_text import sample_text_evenly
from app.flashback.pedagogical_prompts import LATEX_RULES_JSON
from app.scientific_diagrams_prompt import SCIENTIFIC_DIAGRAMS_COMPACT_PROMPT

_OSCOURS_ANTI_LEAK_RULE = (
    "RÈGLES DE SORTIE PROPRE (CRITIQUE) :\n"
    "- N'émets JAMAIS de balises `<think>...</think>`, `<internal_validation>` ni de monologue interne "
    "(« Passe 1 », « Vérifions », « En relisant »).\n"
    "- Parle directement à l'élève avec bienveillance, chaleur et clarté (tutoiement naturel, ton rassurant, "
    "zéro condescendance).\n"
    "- Ne mets JAMAIS de mur de texte : phrases courtes, aérées, une seule idée par étape."
)

_ENTRY_MODE_DIRECTIVES: dict[str, str] = {
    "from_scratch": (
        "POINT DE DÉPART : L'élève se sent totalement largué dès le début du chapitre. "
        "Commence impérativement par l'étape 1 sur le PRÉREQUIS ou l'IDÉE DE FOND la plus simple "
        "(« À quoi ça sert en vrai dans la vie ? »), puis construis 4 à 6 briques progressives du concret vers le cours."
    ),
    "specific_concept": (
        "POINT DE DÉPART : L'élève bloque sur une notion, un mot ou une formule précise. "
        "Concentre 100 % des 4 à 5 étapes sur ce blocage : prérequis immédiat → intuition concrète → "
        "traduction du jargon/symboles → mini-exemple résolu pas à pas → piège à éviter."
    ),
    "course_ok_exos_hard": (
        "POINT DE DÉPART : L'élève a l'impression de comprendre le cours en le lisant, mais sèche devant les exercices. "
        "Décompose la méthode en 4 à 5 briques d'action concrètes : « Comment reconnaître ce qu'on me demande » → "
        "« Le 1er geste réflexe » → « Exemple ultra-simple décortiqué ligne par ligne » → « Vérifier son résultat »."
    ),
    "contextual_sos": (
        "POINT DE DÉPART : L'élève vient de cliquer sur « Oscours ! » en plein Quiz, Exercice ou Cours. "
        "Débloque d'abord EXACTEMENT la notion/question qui vient de le faire trébucher (sans le juger), "
        "explique le pourquoi avec une image simple, puis montre comment réussir ce type de question."
    ),
}


def build_oscours_path_prompt(
    *,
    subject_name: str,
    theme_title: str,
    native_language: str,
    entry_mode: str,
    target_topic: str,
    source_context: dict[str, Any] | None,
    course_context: str,
    profile_xml: str,
    include_scientific_diagrams: bool,
) -> str:
    mode_directive = _ENTRY_MODE_DIRECTIVES.get(entry_mode, _ENTRY_MODE_DIRECTIVES["from_scratch"])
    topic_block = (
        f"BLOCAGE CIBLÉ PAR L'ÉLÈVE : « {target_topic.strip()[:500]} »\n"
        if target_topic.strip()
        else ""
    )
    ctx_block = ""
    if source_context:
        safe_ctx = json.dumps(source_context, ensure_ascii=False)[:1800]
        ctx_block = f"CONTEXTE EXACT OÙ L'ÉLÈVE A BLOQUÉ :\n{safe_ctx}\n\n"

    diagrams_block = (
        "### SCHÉMAS VECTORIELS `clair-*` (FORTEMENT RECOMMANDÉS)\n"
        "- Dès qu'un visuel clarifie l'intuition (courbe, intervalle, tableau de signes, géométrie, circuit, "
        "forces, molécule, graphe, schéma logique), mets un bloc clôturé (avec `\\n` échappés en JSON) dans "
        "`diagram_markdown` sur 1 à 3 étapes pertinentes (sinon `\"\"`).\n"
        + SCIENTIFIC_DIAGRAMS_COMPACT_PROMPT.replace(" ; Exercices interactifs : ```clair-exercise", "")
        + "\n\n"
        if include_scientific_diagrams
        else "- Laisse `diagram_markdown` à `\"\"` sauf si un court bloc `mermaid` ultra-simple éclaire un enchaînement.\n\n"
    )

    return (
        "Tu es le meilleur pédagogue du monde, spécialiste du « Déclic » pour les élèves qui disent "
        "« Au secours, j'ai rien compris ! ».\n"
        f"Matière : {subject_name or 'Générale'} · Thème : {theme_title} · Langue : {native_language}.\n\n"
        f"{mode_directive}\n"
        f"{topic_block}"
        f"{ctx_block}"
        "PROFIL DE L'ÉLÈVE (uniquement pour choisir des analogies parlantes tirées de ses goûts quand c'est naturel) :\n"
        f"{profile_xml}\n\n"
        "CONSIGNES PÉDAGOGIQUES STRICTES :\n"
        "1. Génère **4 à 5 étapes atomiques** (`steps`), chacune consacrée à **UNE SEULE idée**.\n"
        "2. Pour CHAQUE étape :\n"
        "   - `title` : titre court et rassurant (max 60 car.).\n"
        "   - `core_idea` : l'idée de l'étape en **1 seule phrase limpide** sans aucun jargon.\n"
        "   - `analogy_markdown` : une analogie concrète de la vie quotidienne (3 à 5 lignes max, aérées).\n"
        "   - `diagram_markdown` : schéma vectoriel clôturé pertinent ou `\"\"`.\n"
        "   - `jargon_items` : 1 à 3 mots/symboles du cours traduits en vrai français (`[{\"term\": \"...\", \"simple\": \"...\"}]`).\n"
        "   - `course_link_markdown` : le pont vers le vrai cours (la formule/règle décortiquée + 1 mini-exemple chiffré ou concret ultra-simple).\n"
        "   - `micro_check` : 1 mini-question intuitive et douce à 2 ou 3 choix très simples pour vérifier le déclic "
        "(`{\"question\": \"...\", \"choices\": [\"...\", \"...\"], \"correct_index\": 0, \"gentle_feedback\": \"...\"}`).\n"
        "3. Fournis aussi un `title` global rassurant, un `summary_markdown` (3 puces « Ce que tu viens de débloquer ») "
        "et un `glossary` de 3 à 5 termes clés (`[{\"term\": \"...\", \"plain_meaning\": \"...\", \"course_note\": \"...\"}]`).\n\n"
        f"{diagrams_block}"
        f"{LATEX_RULES_JSON}\n\n"
        f"{_OSCOURS_ANTI_LEAK_RULE}\n\n"
        "Réponds UNIQUEMENT en JSON strict respectant exactement cette structure :\n"
        '{"title": "...", "summary_markdown": "...", '
        '"glossary": [{"term": "...", "plain_meaning": "...", "course_note": "..."}], '
        '"steps": [{"title": "...", "core_idea": "...", "analogy_markdown": "...", '
        '"diagram_markdown": "", "jargon_items": [{"term": "...", "simple": "..."}], '
        '"course_link_markdown": "...", '
        '"micro_check": {"question": "...", "choices": ["...", "..."], "correct_index": 0, "gentle_feedback": "..."}}]}\n\n'
        f"Contenu du cours de référence (interne) :\n{sample_text_evenly(course_context, 28_000)}"
    )


def build_oscours_simpler_step_prompt(
    *,
    theme_title: str,
    native_language: str,
    step: dict[str, Any],
    previous_angles: list[str],
    profile_xml: str,
) -> str:
    prev_txt = "\n".join(f"- {a[:200]}" for a in previous_angles[:4]) or "(aucune)"
    attempt_num = len(previous_angles) + 1
    return (
        "L'élève a cliqué sur « Encore plus simple / Autre analogie » sur cette étape d'un parcours Oscours.\n"
        f"Thème : {theme_title} · Langue : {native_language} · Tentative d'explication n°{attempt_num + 1}.\n"
        f"Étape bloquante : {step.get('title', '')}\n"
        f"Idée visée : {step.get('core_idea', '')}\n"
        f"Lien avec le cours : {step.get('course_link_markdown', '')}\n\n"
        f"Analogies déjà proposées (NE PAS répéter, trouve un angle radicalement différent) :\n{prev_txt}\n\n"
        f"Profil élève :\n{profile_xml}\n\n"
        "Mission :\n"
        "- Descends encore d'un cran dans la simplicité (niveau 10–12 ans, phrases très courtes, zéro mot savant).\n"
        "- Si un prérequis de base manque probablement, rappelle-le en 2 lignes avant l'analogie.\n"
        "- Donne un tout autre exemple concret (ultra-quotidien, chiffré avec des petits nombres entiers si maths).\n\n"
        f"{LATEX_RULES_JSON}\n\n"
        f"{_OSCOURS_ANTI_LEAK_RULE}\n\n"
        'Réponds UNIQUEMENT en JSON strict : {"angle_label": "...", "explanation_markdown": "...", "tiny_example": "..."}'
    )


def build_oscours_dumb_question_prompt(
    *,
    theme_title: str,
    native_language: str,
    step: dict[str, Any],
    question: str,
    course_excerpt: str,
) -> str:
    return (
        "L'élève ose poser une « question bête » (rappel : il n'y a JAMAIS de question bête !).\n"
        f"Thème : {theme_title} · Langue : {native_language}.\n"
        f"Étape en cours : {step.get('title', '')} — {step.get('core_idea', '')}\n"
        f"Contexte de l'étape : {step.get('course_link_markdown', '')}\n"
        f"Question de l'élève : « {question.strip()[:800]} »\n\n"
        "Consignes :\n"
        "- Réponds en **3 à 5 lignes maximum**, en français ultra-simple, rassurant et direct.\n"
        "- Valide que c'est une super question, réponds franchement sans jargon, et donne un mini-exemple concret si utile.\n\n"
        f"{LATEX_RULES_JSON}\n\n"
        f"{_OSCOURS_ANTI_LEAK_RULE}\n\n"
        'Réponds UNIQUEMENT en JSON strict : {"answer_markdown": "..."}\n\n'
        f"Extrait du cours :\n{sample_text_evenly(course_excerpt, 8_000)}"
    )
