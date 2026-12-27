"""Prompts pédagogiques 'Oscours, j'ai rien compris !' (zéro jargon, pas-à-pas, analogies personnalisées)."""

from __future__ import annotations

import json
from typing import Any

from app.flashback.coverage_text import sample_text_evenly
from app.flashback.pedagogical_prompts import LATEX_RULES_JSON
from app.scientific_diagrams_prompt import SCIENTIFIC_DIAGRAMS_COMPACT_PROMPT

_OSCOURS_ANTI_LEAK_RULE = (
    "RÈGLES DE SORTIE PROPRE, CONCRÈTE & ULTRA-CONCISE (CRITIQUE) :\n"
    "- N'émets JAMAIS de balises `<think>...</think>`, `<internal_validation>` ni de monologue interne "
    "(« Passe 1 », « Vérifions », « En relisant »).\n"
    "- ZÉRO GÉNÉRALITÉ MÉTA : interdiction absolue de phrases creuses ou de conseils généraux sur comment étudier "
    "(ex. « ce chapitre sert à comprendre le monde », « relis bien la définition », « par quoi commencer quand "
    "un cours semble dur ? »). Enseigne CONCRÈTEMENT la notion demandée avec de vrais exemples chiffrés/factuels du sujet !\n"
    "- Parle directement à l'élève avec chaleur et énergie (tutoiement naturel, ton oral fluide qui sonne bien lu à voix haute).\n"
    "- PEU DE TEXTE : zéro pavé, phrases très courtes, vocabulaire de tous les jours, une seule image mentale par étape."
)

_ENTRY_MODE_DIRECTIVES: dict[str, str] = {
    "from_scratch": (
        "POINT DE DÉPART : L'élève démarre ce chapitre de zéro. "
        "Commence directement par expliquer la 1re vraie notion concrète de base du cours (avec un exemple réel/chiffré), "
        "puis enchaîne 4 briques concrètes qui construisent les notions clés du cours — JAMAIS d'introduction générale vague."
    ),
    "specific_concept": (
        "POINT DE DÉPART : L'élève demande d'expliquer UNE NOTION ou MÊME UN SEUL MOT PRÉCIS. "
        "VERROU STRICT & DIAGNOSTIC DES DIFFICULTÉS :\n"
        "- À partir de ce mot/cette notion ET du cours fourni, identifie d'abord mentalement (sans afficher "
        "ta réflexion) les **3 à 4 difficultés, confusions classiques ou points de blocage exacts** qu'un élève "
        "rencontre sur cette notion dans CE cours (ex. pour « antécédent » : confondre image vs antécédent, "
        "lire dans le mauvais sens sur un graphique y→x, oublier qu'il peut y avoir 0 ou plusieurs antécédents, "
        "bloquer sur l'équation f(x)=k).\n"
        "- Construis les 4 étapes du parcours pour **lever une par une ces difficultés précises** dans le cours : "
        "100 % de chaque brique (idée choc, analogie, image Nano Banana 3, mini-exemple chiffré/réel du cours, "
        "micro-check) doit directement déminer une difficulté réelle de cette notion — zéro généralité hors-sujet."
    ),
    "course_ok_exos_hard": (
        "POINT DE DÉPART : L'élève lit le cours mais bloque sur les exercices. "
        "Prends un vrai mini-exercice concret tiré des notions du cours et décompose sa résolution en 4 briques d'action "
        "concrètes (vrais chiffres/étapes, zéro conseil générique)."
    ),
    "contextual_sos": (
        "POINT DE DÉPART : L'élève vient de cliquer sur « Oscours ! » en plein Quiz, Exercice ou Cours. "
        "VERROU STRICT & DIAGNOSTIC DES DIFFICULTÉS : repère exactement pourquoi cette notion/question fait "
        "trébucher l'élève dans CE cours (confusions de signes, lecture graphique inversée, formule mal appliquée, "
        "prérequis manquant) et consacre les 4 étapes à lever une par une ces difficultés précises avec de vrais "
        "exemples simples — aucune digression générale."
    ),
}


OSCOURS_ANALOGY_UNIVERSES: dict[str, tuple[str, str]] = {
    "auto": (
        "Univers sur mesure",
        "Choisis UN SEUL univers concret du quotidien (ou inspiré du profil de l'élève) parfaitement adapté au sujet "
        "et garde CE MÊME UNIVERS comme fil rouge sur les 4 étapes.",
    ),
    "cuisine": (
        "Cuisine & Pâtisserie",
        "Construis tout le parcours autour d'une même cuisine (ingrédients, recette, four, chef, dosage) comme fil rouge des 4 étapes.",
    ),
    "jeu_video": (
        "Jeu vidéo & Quête",
        "Construis tout le parcours autour d'une même partie de jeu vidéo (personnage, barre d'énergie, inventaire, niveau, boss, règles) comme fil rouge des 4 étapes.",
    ),
    "sport": (
        "Sport & Match d'équipe",
        "Construis tout le parcours autour d'un même match ou entraînement sportif (joueurs, passes, terrain, score, tactique) comme fil rouge des 4 étapes.",
    ),
    "cinema": (
        "Cinéma & Tournage",
        "Construis tout le parcours autour d'un même plateau de cinéma (réalisateur, acteurs, scénario, caméra, montage) comme fil rouge des 4 étapes.",
    ),
    "route": (
        "Route, GPS & Circulation",
        "Construis tout le parcours autour d'un même trajet sur la route (voiture, carburant, panneaux, péage, GPS, vitesse) comme fil rouge des 4 étapes.",
    ),
    "musique": (
        "Musique & Orchestre",
        "Construis tout le parcours autour d'un même concert ou studio de musique (instruments, tempo, partition, volume, harmonie) comme fil rouge des 4 étapes.",
    ),
    "bricolage": (
        "Atelier & Bricolage",
        "Construis tout le parcours autour d'un même atelier de bricolage (outils, engrenages, plan, matériaux, assemblage) comme fil rouge des 4 étapes.",
    ),
}


def normalize_analogy_universe(raw: str | None) -> str:
    """Normalise un identifiant d'univers d'analogie vers une clé valide de OSCOURS_ANALOGY_UNIVERSES."""
    key = (raw or "auto").strip().lower().replace("-", "_").replace(" ", "_")
    return key if key in OSCOURS_ANALOGY_UNIVERSES else "auto"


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
    analogy_universe: str = "auto",
) -> str:
    mode_directive = _ENTRY_MODE_DIRECTIVES.get(entry_mode, _ENTRY_MODE_DIRECTIVES["from_scratch"])
    topic_block = (
        f"NOTION EXACTE DEMANDÉE PAR L'ÉLÈVE (À EXPLIQUER EXCLUSIVEMENT, SANS GÉNÉRALITÉS) : "
        f"« {target_topic.strip()[:500]} »\n"
        if target_topic.strip()
        else ""
    )
    ctx_block = ""
    if source_context:
        diag_verdict = str(source_context.get("diagnostic_verdict") or "").strip()
        if diag_verdict:
            mastered = [str(c).strip() for c in (source_context.get("mastered_concepts") or []) if str(c).strip()]
            weak = [str(c).strip() for c in (source_context.get("weak_concepts") or []) if str(c).strip()]
            missed = source_context.get("missed_questions") or []
            diag_lines = [
                f"BILAN DU MINI-QUIZ DIAGNOSTIC D'ENTRÉE (verdict : {diag_verdict}, score : "
                f"{source_context.get('score', '?')}/{source_context.get('total', '?')}) :",
            ]
            if mastered:
                diag_lines.append(
                    "- Notions DÉJÀ ACQUISES (NE PAS perdre de briques à les réexpliquer) : "
                    + ", ".join(mastered[:6])
                )
            if weak:
                diag_lines.append(
                    "- Lacunes / points bloquants À DÉMINER EN PRIORITÉ dans les 4 briques : "
                    + ", ".join(weak[:6])
                )
            if diag_verdict == "from_scratch":
                diag_lines.append(
                    "- L'élève bloque dès les bases : commence vraiment au niveau zéro avec des prérequis très concrets."
                )
            if isinstance(missed, list) and missed:
                safe_missed = json.dumps(missed[:4], ensure_ascii=False)[:1000]
                diag_lines.append(f"- Questions ratées ou « Je ne sais pas » : {safe_missed}")
            ctx_block = "\n".join(diag_lines) + "\n\n"
        else:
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

    universe_key = normalize_analogy_universe(analogy_universe)
    universe_name, universe_directive = OSCOURS_ANALOGY_UNIVERSES[universe_key]

    return (
        "Tu es le meilleur pédagogue du monde, spécialiste du « Déclic » par analogie pour les élèves qui disent "
        "« Au secours, j'ai rien compris ! ».\n"
        f"Matière : {subject_name or 'Générale'} · Thème : {theme_title} · Langue : {native_language}.\n\n"
        f"{mode_directive}\n"
        f"{topic_block}"
        f"{ctx_block}"
        f"UNIVERS D'ANALOGIE FIL ROUGE ({universe_name}) :\n"
        f"- {universe_directive}\n"
        "- IMPORTANT : Ne change PAS d'univers d'une brique à l'autre ! Les 4 briques doivent faire évoluer "
        "la MÊME histoire concrète pour que le cerveau relie tout en une seule image mentale durable.\n\n"
        "PROFIL DE L'ÉLÈVE (uniquement pour personnaliser les analogies quand c'est naturel) :\n"
        f"{profile_xml}\n\n"
        "CONSIGNES PÉDAGOGIQUES STRICTES (ZÉRO FRUSTRATION, ANALOGIE FIL ROUGE, PEU DE TEXTE) :\n"
        "1. Génère **4 étapes atomiques** (`steps`), chacune consacrée à **UNE SEULE idée simple**.\n"
        "2. Pour CHAQUE étape :\n"
        "   - `title` : titre court et parlant (max 48 car.).\n"
        "   - `core_idea` : l'idée clé en **1 seule phrase choc de 15 mots maximum**, zéro jargon, parfaite à lire à voix haute.\n"
        "   - `analogy_markdown` : **2 à 3 phrases courtes max (30 à 55 mots)** faisant avancer l'histoire fil rouge dans l'univers choisi de façon très visuelle.\n"
        "   - `analogy_map` : **3 à 4 correspondances exactes pièce par pièce** entre l'image et le vrai cours "
        "(`[{\"image_part\": \"...\", \"course_concept\": \"...\"}]`, ex. `{\"image_part\": \"Le robot pâtissier\", \"course_concept\": \"Le chloroplaste\"}`).\n"
        "   - `analogy_limit` : **1 phrase courte (max 20 mots)** précisant où l'analogie s'arrête pour éviter toute fausse idée.\n"
        "   - `memory_hook` : **1 phrase-image mnémotechnique ultra-courte (max 15 mots)** qui ancre l'idée pour longtemps.\n"
        "   - `image_prompt` : description visuelle concrète en 1–2 phrases d'une **illustration pédagogique BD / carnet coloré** "
        "dans le MÊME univers fil rouge (objets simples, flèches visuelles, max 2–3 mots courts en français, zéro mur de texte).\n"
        "   - `diagram_markdown` : schéma vectoriel `clair-*` ultra-simple uniquement s'il ajoute une info géométrique/mathématique que l'illustration ne montre pas (sinon `\"\"`).\n"
        "   - `jargon_items` : **1 à 2 mots clés max** non déjà couverts par `analogy_map` (`[{\"term\": \"...\", \"simple\": \"...\"}]`, ou `[]`).\n"
        "   - `course_link_markdown` : **2 lignes courtes max** (la règle ou un mini-exemple chiffré tout simple, jamais de pavé).\n"
        "   - `micro_check` : 1 mini-question intuitive et bienveillante **ancrée dans la situation de l'analogie** à 2 ou 3 choix courts "
        "(`{\"question\": \"...\", \"choices\": [\"...\", \"...\"], \"correct_index\": 0, \"gentle_feedback\": \"...\"}`).\n"
        "3. Fournis aussi un `title` global court, un `analogy_universe_label` court et vivant (ex. *« Le restaurant du chef cellulaire »*), "
        "un `summary_markdown` (3 micro-puces de 10 mots max) "
        "et un `glossary` de 3 termes clés (`[{\"term\": \"...\", \"plain_meaning\": \"...\", \"course_note\": \"...\"}]`).\n\n"
        f"{diagrams_block}"
        f"{LATEX_RULES_JSON}\n\n"
        f"{_OSCOURS_ANTI_LEAK_RULE}\n\n"
        "Réponds UNIQUEMENT en JSON strict respectant exactement cette structure :\n"
        '{"title": "...", "analogy_universe_label": "...", "summary_markdown": "...", '
        '"glossary": [{"term": "...", "plain_meaning": "...", "course_note": "..."}], '
        '"steps": [{"title": "...", "core_idea": "...", "analogy_markdown": "...", '
        '"analogy_map": [{"image_part": "...", "course_concept": "..."}], '
        '"analogy_limit": "...", "memory_hook": "...", '
        '"image_prompt": "...", "diagram_markdown": "", "jargon_items": [{"term": "...", "simple": "..."}], '
        '"course_link_markdown": "...", '
        '"micro_check": {"question": "...", "choices": ["...", "..."], "correct_index": 0, "gentle_feedback": "..."}}]}\n\n'
        f"Contenu du cours de référence (interne) :\n{sample_text_evenly(course_context, 28_000)}"
    )


def build_oscours_banana3_image_prompt(
    *,
    step: dict[str, Any],
    theme_title: str,
    analogy_universe_label: str = "",
) -> str:
    """Construit un prompt Nano Banana 3 lumineux, style BD / sketchnote pédagogique sans mur de texte."""
    scene = str(step.get("image_prompt") or "").strip()
    if not scene:
        scene = (
            f"Illustration pédagogique très simple et concrète expliquant : "
            f"{step.get('core_idea') or step.get('title') or theme_title}. "
            f"Analogie visuelle : {str(step.get('analogy_markdown') or '')[:220]}"
        )
    universe_line = (
        f"Univers visuel fil rouge (cohérent avec les autres étapes) : {analogy_universe_label[:100]}.\n"
        if analogy_universe_label.strip()
        else ""
    )
    return (
        "Style : illustration pédagogique moderne style BD / sketchnote coloré à la main, "
        "trait net, couleurs chaudes et lumineuses, fond papier crème très clair et aéré, "
        "composition horizontale 16:9 avec marges confortables de 8%.\n"
        f"{universe_line}"
        f"Sujet (thème « {theme_title[:80]} ») : {scene[:480]}\n"
        "RÈGLES STRICTES : image immédiatement compréhensible par un collégien/lycéen en 2 secondes, "
        "très peu ou pas de texte (au maximum 2 à 3 étiquettes courtes très lisibles en français, "
        "aucun paragraphe, aucun texte coupé, aucune formule illisible)."
    )


def build_oscours_simpler_step_prompt(
    *,
    theme_title: str,
    native_language: str,
    step: dict[str, Any],
    previous_angles: list[str],
    profile_xml: str,
    preferred_universe: str = "",
) -> str:
    prev_txt = "\n".join(f"- {a[:200]}" for a in previous_angles[:5]) or "(aucune)"
    attempt_num = len(previous_angles) + 1
    pref_key = normalize_analogy_universe(preferred_universe) if preferred_universe else "auto"
    pref_directive = (
        f"- UNIVERS DEMANDÉ PAR L'ÉLÈVE : **{OSCOURS_ANALOGY_UNIVERSES[pref_key][0]}** — "
        f"{OSCOURS_ANALOGY_UNIVERSES[pref_key][1]}\n"
        if preferred_universe and pref_key != "auto"
        else "- Trouve un univers radicalement différent des analogies déjà proposées.\n"
    )
    return (
        "L'élève a demandé une explication encore plus simple ou dans un autre univers d'analogie sur cette étape.\n"
        f"Thème : {theme_title} · Langue : {native_language} · Tentative d'explication n°{attempt_num + 1}.\n"
        f"Étape bloquante : {step.get('title', '')}\n"
        f"Idée visée : {step.get('core_idea', '')}\n"
        f"Lien avec le cours : {step.get('course_link_markdown', '')}\n\n"
        f"Analogies déjà proposées (NE PAS répéter) :\n{prev_txt}\n\n"
        f"Profil élève :\n{profile_xml}\n\n"
        "Mission :\n"
        f"{pref_directive}"
        "- Descends encore d'un cran dans la simplicité (niveau 10–12 ans, phrases très courtes, zéro mot savant).\n"
        "- Donne 2 à 3 correspondances claires (`analogy_map`) reliant cette nouvelle image au vrai cours.\n"
        "- Donne un mini-exemple concret (chiffré avec des petits nombres entiers si maths).\n\n"
        f"{LATEX_RULES_JSON}\n\n"
        f"{_OSCOURS_ANTI_LEAK_RULE}\n\n"
        'Réponds UNIQUEMENT en JSON strict : {"angle_label": "...", "explanation_markdown": "...", '
        '"tiny_example": "...", "analogy_map": [{"image_part": "...", "course_concept": "..."}]}'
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
