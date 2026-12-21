"""Moteur de création de cours de zéro et d'enrichissement par chapitres (plan validable + rédaction partie par partie)."""

from __future__ import annotations

from dataclasses import dataclass
import json

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import (
    AiProviderError,
    AiTaskKind,
    DifficultyTier,
    GenerationRequest,
    ModelRouter,
    SubjectDomainHint,
    VertexGenAiAdapter,
)
from app.flashback.ai.json_utils import extract_section_json_fields, parse_llm_json_object
from app.flashback.config import AppSettings
from app.flashback.course_digest import apply_course_digest, generate_course_ai_digest
from app.flashback.course_youtube_curator import curate_videos_for_course_part
from app.flashback.course_documents_service import (
    COURSE_PREPARING_MARKER,
    ensure_course_has_initial_document,
    is_course_preparing_placeholder,
    recompile_course_from_documents,
)
from app.flashback.coverage_text import sample_text_evenly
from app.flashback.dual_theme_linker import (
    ensure_course_dual_themes_local,
    resolve_or_create_subject,
    resolve_or_create_theme,
)
from app.flashback.editorial_prestige import PrestigeCourseMeta
from app.flashback.pedagogical_prompts import TRIPLE_VERIFICATION_GENERATION_RULE
from app.scientific_diagrams_prompt import SCIENTIFIC_DIAGRAMS_COMPACT_PROMPT
from app.flashback.models import (
    Course,
    CourseDocument,
    CourseDocumentKind,
    CourseFormatDepth,
    CourseGenerationSession,
    CourseGenMode,
    CourseGenStatus,
    CourseMode,
    ExpertiseLevel,
    Subject,
    Theme,
    UserProfile,
    utc_now,
)
from app.flashback.vault import write_derived_user_file

_LEVEL_LABELS: dict[str, str] = {
    ExpertiseLevel.DEBUTANT.value: "Débutant (bases accessibles et progressives)",
    ExpertiseLevel.LYCEE.value: "Lycée (rigueur méthodologique et bac/concours)",
    ExpertiseLevel.SUPERIEUR.value: "Supérieur / Prépa / Licence (formalisme structuré)",
    ExpertiseLevel.AVANCE.value: "Avancé (Master / Ingénieur, cas limites et démonstrations)",
    ExpertiseLevel.EXPERT.value: "Expert (état de l'art, preuves complètes et subtilités)",
    ExpertiseLevel.LOISIR_DECOUVERTE.value: (
        "Loisir · Découverte & premiers pas (concret, matériel de base, gestes guidés, zéro jargon scolaire)"
    ),
    ExpertiseLevel.LOISIR_PRATIQUE.value: (
        "Loisir · Pratique & techniques clés (gestes pas à pas, astuces d'atelier, erreurs fréquentes, concret)"
    ),
    ExpertiseLevel.LOISIR_PERFECTIONNEMENT.value: (
        "Loisir · Perfectionnement & passionné (techniques avancées de terrain, finitions pro, zéro blabla académique)"
    ),
}

_HOBBY_LEVELS: frozenset[str] = frozenset(
    {
        ExpertiseLevel.LOISIR_DECOUVERTE.value,
        ExpertiseLevel.LOISIR_PRATIQUE.value,
        ExpertiseLevel.LOISIR_PERFECTIONNEMENT.value,
    }
)

# Compatibilité stricte avec la contrainte CHECK `ck_fb_course_gen_expertise_valid` de la migration 0050 :
# la colonne SQL reste dans les 5 valeurs historiques, tandis que `outline_json["expertise_level"]`
# conserve le niveau exact (ex. `loisir_pratique`) sans nécessiter de migration BDD.
_DB_COMPAT_EXPERTISE_MAP: dict[str, str] = {
    ExpertiseLevel.LOISIR_DECOUVERTE.value: ExpertiseLevel.DEBUTANT.value,
    ExpertiseLevel.LOISIR_PRATIQUE.value: ExpertiseLevel.SUPERIEUR.value,
    ExpertiseLevel.LOISIR_PERFECTIONNEMENT.value: ExpertiseLevel.AVANCE.value,
}


def _to_db_expertise_level(level: str) -> str:
    return _DB_COMPAT_EXPERTISE_MAP.get(level, level)


def _effective_expertise_level(session: CourseGenerationSession) -> str:
    outline = session.outline_json if isinstance(session.outline_json, dict) else {}
    stored = str(outline.get("expertise_level") or "").strip()
    if stored in _LEVEL_LABELS:
        return stored
    return session.expertise_level

_FORMAT_PART_BOUNDS: dict[str, tuple[int, int]] = {
    CourseFormatDepth.ESSENTIEL.value: (3, 4),
    CourseFormatDepth.COMPLET.value: (5, 6),
    CourseFormatDepth.EXHAUSTIF.value: (7, 8),
}

_DISCIPLINE_COLOR_HINTS: tuple[tuple[tuple[str, ...], str], ...] = (
    (("math", "algèbre", "analyse", "éco", "gestion"), "cobalt"),
    (("physique", "ingénierie", "histoire", "géo", "mécani"), "amber"),
    (("chimie", "biologie", "svt", "médecine", "écologie"), "emerald"),
    (("info", "algo", "code", "ia", "philo", "logique"), "iris"),
    (("droit", "français", "littérature", "politique"), "rose"),
    (("langue", "anglais", "espagnol", "allemand", "japonais", "italien", "mandarin"), "coral"),
)


@dataclass(frozen=True)
class BuilderSessionBrief:
    mode: str
    subject_id: str | None
    theme_id: str | None
    course_id: str | None
    subject_name: str
    theme_title: str
    topic: str
    expertise_level: str
    expertise_detail: str
    format_depth: str
    course_mode: str
    native_language: str
    target_language: str | None
    custom_instruction: str
    generate_illustrations: bool
    include_youtube_videos: bool = False


def _pick_subject_color(subject_name: str) -> str:
    low = subject_name.lower()
    for keywords, color in _DISCIPLINE_COLOR_HINTS:
        if any(k in low for k in keywords):
            return color
    return "cobalt"


def _parse_json_object_lenient(raw_text: str) -> dict[str, object]:
    return parse_llm_json_object(raw_text)


def _is_expert_tier(expertise_level: str) -> bool:
    return expertise_level in {
        ExpertiseLevel.AVANCE.value,
        ExpertiseLevel.EXPERT.value,
        ExpertiseLevel.LOISIR_PERFECTIONNEMENT.value,
    }


def _is_hobby_level(expertise_level: str) -> bool:
    return expertise_level in _HOBBY_LEVELS


def _infer_domain_hint(*, subject_name: str, topic: str, course_mode: str) -> SubjectDomainHint:
    if course_mode == CourseMode.LANGUAGE.value:
        return SubjectDomainHint.LANGUAGE
    low = f"{subject_name} {topic}".lower()
    if any(
        tok in low
        for tok in (
            "math",
            "physique",
            "chimie",
            "info",
            "algo",
            "calcul",
            "intégral",
            "vecteur",
            "quantique",
            "thermo",
            "probab",
            "stat",
        )
    ):
        return SubjectDomainHint.STEM
    return SubjectDomainHint.GENERAL


def _normalize_outline_dict(
    raw: dict[str, object],
    *,
    topic: str,
    format_depth: str,
    expertise_level: str,
) -> dict[str, object]:
    min_parts, max_parts = _FORMAT_PART_BOUNDS.get(format_depth, (4, 6))
    title = str(raw.get("title") or topic).strip()[:220] or topic[:220]
    subtitle = str(raw.get("subtitle") or "").strip()[:300]

    raw_objectives = raw.get("learning_objectives")
    objectives: list[str] = []
    if isinstance(raw_objectives, list):
        for item in raw_objectives[:6]:
            txt = str(item).strip()
            if txt:
                objectives.append(txt[:240])
    if not objectives:
        level_short = _LEVEL_LABELS.get(expertise_level, expertise_level).split(" (")[0]
        objectives = [
            f"Identifier les concepts fondateurs de « {topic} » et leur portée.",
            f"Appliquer les méthodes clés à des cas concrets de niveau {level_short}.",
            "Diagnostiquer les pièges fréquents et justifier chaque étape du raisonnement.",
        ]

    raw_parts = raw.get("parts")
    normalized_parts: list[dict[str, object]] = []
    if isinstance(raw_parts, list):
        for idx, p in enumerate(raw_parts[:10]):
            if not isinstance(p, dict):
                continue
            p_title = str(p.get("title") or f"Partie {idx + 1}").strip()[:180]
            p_obj = str(
                p.get("objective") or f"Maîtriser les notions clés de {p_title}."
            ).strip()[:280]
            raw_kps = p.get("key_points")
            kps = (
                [str(k).strip()[:160] for k in raw_kps if str(k).strip()][:6]
                if isinstance(raw_kps, list)
                else []
            )
            if not kps:
                kps = [f"Notions essentielles de {p_title}", "Exemple résolu & application"]
            normalized_parts.append(
                {
                    "index": len(normalized_parts),
                    "title": p_title,
                    "objective": p_obj,
                    "key_points": kps,
                    "status": "pending",
                    "summary": "",
                    "document_id": None,
                    "image_url": None,
                    "model_used": "",
                    "error_message": None,
                }
            )

    if len(normalized_parts) < min_parts:
        fallback_titles = [
            f"Fondations & cadre conceptuel de {topic}",
            "Mécanismes centraux & formalisation",
            "Méthode de résolution pas à pas",
            "Cas pratiques, contre-exemples & pièges",
            "Approfondissement & liens transversaux",
            "Synthèse opérationnelle & entraînement",
            "Ouverture avancée & étude de cas",
        ]
        while len(normalized_parts) < min_parts:
            idx = len(normalized_parts)
            ftitle = fallback_titles[idx % len(fallback_titles)]
            normalized_parts.append(
                {
                    "index": idx,
                    "title": ftitle[:180],
                    "objective": f"Construire une maîtrise autonome sur : {ftitle}.",
                    "key_points": [
                        "Définition et prérequis explicites",
                        "Exemple guidé détaillé",
                        "Exercice d'application corrigé",
                    ],
                    "status": "pending",
                    "summary": "",
                    "document_id": None,
                    "image_url": None,
                    "model_used": "",
                    "error_message": None,
                }
            )
    elif len(normalized_parts) > max_parts + 2:
        normalized_parts = normalized_parts[: max_parts + 2]
        for idx, part in enumerate(normalized_parts):
            part["index"] = idx

    return {
        "title": title,
        "subtitle": subtitle,
        "learning_objectives": objectives,
        "parts": normalized_parts,
    }


def _demo_outline(brief: BuilderSessionBrief, *, existing_summary: str) -> dict[str, object]:
    min_parts, _ = _FORMAT_PART_BOUNDS.get(brief.format_depth, (4, 6))
    prefix = "Approfondissement : " if brief.mode == CourseGenMode.APPEND_COURSE.value else ""
    parts_seed = [
        (
            "Repères initiaux & intuition",
            ["Contexte et problème posé", "Définitions précises", "Premier exemple concret"],
        ),
        (
            "Architecture formelle & propriétés",
            ["Règles et théorèmes clés", "Conditions d'application", "Tableau comparatif"],
        ),
        (
            "Méthode guidée & cas résolus",
            ["Protocole étape par étape", "Pièges classiques à éviter", "Cas limite commenté"],
        ),
        (
            "Transfert & synthèse avancée",
            ["Variantes et cas complexes", "Synthèse des invariants", "Auto-évaluation"],
        ),
        (
            "Prolongements & perspectives",
            ["Connexions interdisciplinaires", "Étude de cas complète", "Bilan final"],
        ),
        (
            "Maîtrise experte & nuances",
            ["Démonstrations détaillées", "Contre-exemples subtils", "Mise en pratique autonome"],
        ),
        (
            "Atelier final d'intégration",
            ["Problème de synthèse", "Grille de vérification", "Plan de révision FSRS"],
        ),
    ]
    raw_parts: list[dict[str, object]] = [
        {
            "title": f"{prefix}{parts_seed[i][0]} — {brief.topic}"[:180],
            "objective": f"Expliquer et appliquer « {parts_seed[i][0]} » pour {brief.topic}.",
            "key_points": parts_seed[i][1],
        }
        for i in range(min_parts)
    ]
    subtitle = (
        f"Complément structuré (niveau {brief.expertise_level}) s'appuyant sur les supports déjà présents."
        if existing_summary
        else f"Parcours complet de niveau {brief.expertise_level} rédigé partie par partie."
    )
    return _normalize_outline_dict(
        {
            "title": f"{prefix}{brief.topic}"[:220],
            "subtitle": subtitle,
            "learning_objectives": [
                f"Définir avec rigueur les notions centrales de « {brief.topic} ».",
                "Mettre en œuvre la méthode étape par étape sur des exercices corrigés.",
                "Repérer et corriger les erreurs fréquentes en autonomie.",
            ],
            "parts": raw_parts,
        },
        topic=brief.topic,
        format_depth=brief.format_depth,
        expertise_level=brief.expertise_level,
    )


def build_outline_prompt(
    brief: BuilderSessionBrief,
    *,
    existing_course_excerpt: str = "",
    feedback: str = "",
    previous_outline: dict[str, object] | None = None,
) -> str:
    min_parts, max_parts = _FORMAT_PART_BOUNDS.get(brief.format_depth, (4, 6))
    level_desc = _LEVEL_LABELS.get(brief.expertise_level, brief.expertise_level)
    if brief.expertise_detail:
        level_desc = f"{level_desc} — Précision élève : {brief.expertise_detail}"

    lang_desc = (
        f"Cours de langue bilingue ({brief.native_language} -> {brief.target_language})."
        if brief.course_mode == CourseMode.LANGUAGE.value and brief.target_language
        else f"Cours rédigé en {brief.native_language}."
    )
    append_block = (
        f"\nContexte du cours déjà existant (ne pas répéter ces notions, propose uniquement des chapitres complémentaires cohérents) :\n{sample_text_evenly(existing_course_excerpt, 12000)}\n"
        if existing_course_excerpt
        else ""
    )
    refine_block = ""
    if previous_outline and feedback:
        refine_block = (
            f"\nPlan actuel à ajuster :\n{json.dumps(previous_outline, ensure_ascii=False)[:8_000]}\n"
            f"Demande d'ajustement de l'élève : {feedback}\n"
        )

    hobby_outline_clause = (
        "3. MODE LOISIR / PRATIQUE : privilégie une progression d'atelier concrète (matériel, gestes, techniques, astuces, finitions) "
        "en évitant tout jargon universitaire ou théorie mathématique/physique hors-sujet.\n"
        "4. Réponds uniquement en JSON valide de la forme :\n"
        if _is_hobby_level(brief.expertise_level)
        else "3. Réponds uniquement en JSON valide de la forme :\n"
    )
    return (
        "Tu es un ingénieur pédagogique senior. Conçois le plan d'un cours complet et progressif.\n"
        f"- Matière : {brief.subject_name}\n"
        f"- Thème : {brief.theme_title}\n"
        f"- Sujet demandé : {brief.topic}\n"
        f"- Niveau d'expertise cible : {level_desc}\n"
        f"- Format : {brief.format_depth} (vise exactement entre {min_parts} et {max_parts} parties)\n"
        f"- Langue : {lang_desc}\n"
        f"- Consigne libre : {brief.custom_instruction or 'Aucune'}\n"
        f"{append_block}{refine_block}\n"
        "Règles pédagogiques strictes :\n"
        "1. Chaque objectif d'apprentissage commence par un verbe d'action observable (identifier, maîtriser, appliquer, comparer, réaliser).\n"
        "2. Progression spiralaire : du concret et des bases pratiques vers la maîtrise, puis l'application et la synthèse.\n"
        f"{hobby_outline_clause}"
        '{"title": str, "subtitle": str, "learning_objectives": [str], '
        '"parts": [{"title": str, "objective": str, "key_points": [str]}]}'
    )


def build_section_prompt(
    *,
    session: CourseGenerationSession,
    part_index: int,
    part: dict[str, object],
    outline: dict[str, object],
    prior_summaries: list[str],
    hobbies: tuple[str, ...],
    tastes: str,
    existing_course_excerpt: str = "",
    regeneration_instruction: str = "",
) -> str:
    raw_parts = outline.get("parts")
    parts = [p for p in raw_parts if isinstance(p, dict)] if isinstance(raw_parts, list) else []
    total_parts = len(parts)
    effective_level = _effective_expertise_level(session)
    level_desc = _LEVEL_LABELS.get(effective_level, effective_level)
    if session.expertise_detail:
        level_desc = f"{level_desc} ({session.expertise_detail})"

    lang_clause = (
        f"Cours bilingue ({session.native_language} + {session.target_language}) : garde les exemples authentiques en {session.target_language} et explique en {session.native_language}."
        if session.course_mode == CourseMode.LANGUAGE.value and session.target_language
        else f"Rédige intégralement en {session.native_language}."
    )
    profile_hint = (
        f"Centres d'intérêt de l'élève pour les analogies (si pertinent sans forcer) : {', '.join(hobbies)} {tastes}".strip()
        if (hobbies or tastes)
        else ""
    )
    outline_overview = "\n".join(
        f"{idx + 1}. {p.get('title')} (objectif : {p.get('objective')})"
        for idx, p in enumerate(parts)
    )
    cumulative_ctx = (
        "\n".join(prior_summaries)
        if prior_summaries
        else "Aucune partie rédigée avant celle-ci (c'est l'ouverture du cours)."
    )
    regen_clause = (
        f"\nConsigne spécifique de réécriture demandée par l'élève : {regeneration_instruction}\n"
        if regeneration_instruction
        else ""
    )
    existing_clause = (
        f"\nExtrait du cours déjà présent avant cet ajout (pour continuité terminologique sans redite) :\n{sample_text_evenly(existing_course_excerpt, 6000)}\n"
        if existing_course_excerpt
        else ""
    )
    raw_kps = part.get("key_points")
    kps_str = ", ".join(str(k) for k in raw_kps) if isinstance(raw_kps, list) else ""

    if _is_hobby_level(effective_level):
        style_requirements = (
            "Exigences rédactionnelles & pédagogiques (MODE LOISIR / PRATIQUE) :\n"
            "- Adopte un ton de formateur/artisan passionné, concret et directement applicable en atelier ou sur le terrain.\n"
            "- INTERDICTION d'inventer des formules mathématiques/physiques, du LaTeX ($...$ / $$...$$) ou du jargon universitaire inutile : écris les dosages et repères en texte clair (ex. « 1 part de peinture pour 4 parts d'eau », « consistance de lait écrémé », « angle à 45° »).\n"
            "- Structure claire en Markdown propre avec des blocs utiles :\n"
            "  - `> **À savoir :** ...` / `> **Astuce pratique :** ...` / `> **Exemple :** ...` / `> **Piège à éviter :** ...`\n"
            "  - Un tableau comparatif Markdown propre (sans ligne vide à l'intérieur du tableau) si utile (matériel, dilutions, techniques, temps).\n"
            "  - Un mini-atelier / défi pratique corrigé exactement au format :\n"
            "    :::exercise\n    Mise en situation concrète pas à pas...\n    :::solution\n    Démarche recommandée, repères visuels de réussite et erreurs à éviter...\n    :::\n"
            "  - Termine par `> **À retenir :** ...`.\n"
        )
    else:
        style_requirements = (
            "Exigences rédactionnelles & pédagogiques :\n"
            "- Autosuffisance totale : pose explicitement chaque définition, hypothèse et étape de calcul (aucun « évidemment »).\n"
            "- Utilise Markdown (et LaTeX `$...$` / `$$...$$` uniquement si la discipline est mathématique ou scientifique) avec des blocs riches :\n"
            "  - `> **Définition :** ...` / `> **Théorème :** ...` / `> **Exemple :** ...` / `> **Piège à éviter :** ...`\n"
            "  - Un tableau comparatif Markdown propre (sans ligne vide entre les lignes du tableau) si utile pour discriminer deux notions.\n"
            "  - Un mini-exercice d'application corrigé exactement au format :\n"
            "    :::exercise\n    Énoncé complet avec toutes les données...\n    :::solution\n    Correction détaillée étape par étape...\n    :::\n"
            "  - Termine par `> **À retenir :** ...`.\n"
            "- SCHÉMAS VECTORIELS INTERACTIFS : dès que la notion s'y prête (courbes, variations, intervalles, "
            "géométrie, circuits, forces, optique, molécules, stats, graphes), insère 1 à 2 blocs clôturés `clair-*`.\n"
            f"{SCIENTIFIC_DIAGRAMS_COMPACT_PROMPT.replace(' ; Exercices interactifs : ```clair-exercise', '')}\n"
            f"{TRIPLE_VERIFICATION_GENERATION_RULE}\n"
        )

    return (
        f"Rédige uniquement la Partie {part_index + 1}/{total_parts} du cours « {outline.get('title') or session.topic} ».\n"
        f"- Niveau d'expertise : {level_desc}\n"
        f"- {lang_clause}\n"
        f"- Consigne globale élève : {session.custom_instruction or 'Aucune'}\n"
        f"{profile_hint}\n\n"
        f"Plan global du cours :\n{outline_overview}\n\n"
        f"Résumés des parties déjà rédigées (NE PAS répéter ces explications, appuie-toi dessus) :\n{cumulative_ctx}\n"
        f"{existing_clause}{regen_clause}\n"
        f"Cible exacte de cette partie :\n"
        f"- Titre : {part.get('title')}\n"
        f"- Objectif : {part.get('objective')}\n"
        f"- Points clés à couvrir intégralement : {kps_str}\n\n"
        f"{style_requirements}"
        "- Réponds uniquement en JSON valide :\n"
        '{"markdown": str, "summary": str (3-5 lignes résumant les notions/notations introduites pour la suite), "illustration_prompt": str (courte description visuelle EN FRANÇAIS d\'un schéma pédagogique clair pour cette partie, avec toutes les légendes et étiquettes strictement en français)}'
    )


def _demo_section_payload(
    *,
    session: CourseGenerationSession,
    part_index: int,
    part: dict[str, object],
) -> tuple[str, str, str]:
    title = str(part.get("title") or f"Partie {part_index + 1}")
    objective = str(part.get("objective") or f"Maîtriser {title}")
    raw_kps = part.get("key_points")
    kps = [str(k) for k in raw_kps] if isinstance(raw_kps, list) else []
    kp_bullets = "\n".join(
        f"- **{kp}** : explication structurée et conditions d'emploi." for kp in kps
    )
    is_lang = session.course_mode == CourseMode.LANGUAGE.value and bool(session.target_language)

    if is_lang:
        md = (
            f"### Cap de cette partie\n\n{objective}\n\n"
            f"> **Vocabulaire :** Expressions clés de **{title}** ({session.native_language} ↔ {session.target_language}).\n\n"
            "| Expression cible | Traduction | Contexte d'usage |\n"
            "| --- | --- | --- |\n"
            f"| Exemple clé ({session.target_language}) | Formulation naturelle | Situation courante |\n\n"
            f"{kp_bullets}\n\n"
            "> **Piège à éviter :** Ne pas calquer mot à mot la syntaxe de la langue maternelle.\n\n"
            ":::exercise\n"
            f"Reformule une phrase complète mobilisant « {title} » en {session.target_language}.\n"
            ":::solution\n"
            "Vérifie l'accord, l'ordre des mots et le registre de langue utilisé.\n"
            ":::\n\n"
            f"> **À retenir :** Relie systématiquement chaque structure de « {title} » à un contexte réel."
        )
    else:
        md = (
            f"### Cap de cette partie\n\n{objective}\n\n"
            f"> **Définition :** Cadre précis de **{title}** adapté au niveau *{session.expertise_level}*.\n\n"
            "### Développement guidé\n\n"
            f"{kp_bullets}\n\n"
            "> **Théorème :** Toute application rigoureuse repose sur la vérification explicite des hypothèses de départ.\n\n"
            "$$E = \\text{Relation fondamentale} \\quad (\\text{cas } n = "
            f"{part_index + 1})$$\n\n"
            "| Critère | Cas standard | Cas limite |\n"
            "| --- | --- | --- |\n"
            "| Hypothèse | Satisfaite directement | Nécessite une justification dédiée |\n"
            "| Résultat | Application directe | Vérification complémentaire |\n\n"
            "> **Exemple :** Application pas à pas sur un cas représentatif avec contrôle des unités et ordres de grandeur.\n\n"
            "> **Piège à éviter :** Oublier de vérifier le domaine de validité avant de conclure.\n\n"
            ":::exercise\n"
            f"Énoncé guidé ({title}) : applique la méthode exposée ci-dessus à un cas concret complet.\n"
            ":::solution\n"
            "Étape 1 : poser les hypothèses. Étape 2 : appliquer la relation principale. Étape 3 : vérifier la cohérence du résultat.\n"
            ":::\n\n"
            f"> **À retenir :** « {title} » s'articule autour des hypothèses, de la méthode pas à pas et du contrôle final."
        )
    summary = f"Partie {part_index + 1} ({title}) : {objective}"
    illus_prompt = (
        f"Clean educational diagram illustrating {title} in {session.subject_name}, high contrast minimal labels"
    )
    return md, summary, illus_prompt


def _serialize_session(session: CourseGenerationSession) -> dict[str, object]:
    outline = dict(session.outline_json or {})
    return {
        "id": session.id,
        "mode": session.mode,
        "status": session.status,
        "subject_id": session.subject_id,
        "theme_id": session.theme_id,
        "course_id": session.course_id,
        "subject_name": session.subject_name,
        "theme_title": session.theme_title,
        "topic": session.topic,
        "expertise_level": _effective_expertise_level(session),
        "expertise_detail": session.expertise_detail,
        "format_depth": session.format_depth,
        "course_mode": session.course_mode,
        "native_language": session.native_language,
        "target_language": session.target_language,
        "custom_instruction": session.custom_instruction,
        "generate_illustrations": session.generate_illustrations,
        "include_youtube_videos": bool(outline.get("include_youtube_videos", False)),
        "outline": outline,
        "created_at": session.created_at.isoformat(),
        "updated_at": session.updated_at.isoformat(),
    }


def list_user_builder_sessions(
    db: Session,
    *,
    user_id: str,
    limit: int = 20,
) -> list[dict[str, object]]:
    rows = (
        db.execute(
            select(CourseGenerationSession)
            .where(CourseGenerationSession.user_id == user_id)
            .order_by(CourseGenerationSession.updated_at.desc())
            .limit(limit)
        )
        .scalars()
        .all()
    )
    return [_serialize_session(r) for r in rows]


def get_user_builder_session(
    db: Session,
    *,
    user_id: str,
    session_id: str,
) -> dict[str, object]:
    sess = db.execute(
        select(CourseGenerationSession).where(
            CourseGenerationSession.id == session_id,
            CourseGenerationSession.user_id == user_id,
        )
    ).scalar_one_or_none()
    if sess is None:
        raise ValueError("Session de création de cours introuvable.")
    return _serialize_session(sess)


def _resolve_brief_entities(
    db: Session,
    *,
    user_id: str,
    brief: BuilderSessionBrief,
) -> tuple[BuilderSessionBrief, str]:
    existing_excerpt = ""
    subj_id = brief.subject_id
    theme_id = brief.theme_id
    course_id = brief.course_id
    subj_name = brief.subject_name.strip()
    theme_title = brief.theme_title.strip()
    course_mode = brief.course_mode
    native_lang = brief.native_language.strip() or "fr"
    target_lang = brief.target_language.strip() if brief.target_language else None

    if brief.mode == CourseGenMode.APPEND_COURSE.value:
        if not course_id:
            raise ValueError("Un cours cible est requis pour ajouter des chapitres.")
        course = db.execute(
            select(Course).where(
                Course.id == course_id,
                Course.user_id == user_id,
                Course.deleted_at.is_(None),
            )
        ).scalar_one_or_none()
        if course is None:
            raise ValueError("Cours cible introuvable.")
        theme = db.get(Theme, course.theme_id)
        subj = db.get(Subject, theme.subject_id) if theme is not None else None
        theme_id = course.theme_id
        subj_id = theme.subject_id if theme is not None else None
        subj_name = subj.name if subj is not None else (subj_name or "Cours existant")
        theme_title = theme.title if theme is not None else (theme_title or course.title)
        course_mode = course.course_mode
        native_lang = course.native_language
        target_lang = course.target_language
        existing_excerpt = course.ocr_markdown or ""
    else:
        if theme_id:
            theme = db.execute(
                select(Theme).where(
                    Theme.id == theme_id,
                    Theme.user_id == user_id,
                    Theme.deleted_at.is_(None),
                )
            ).scalar_one_or_none()
            if theme is None:
                raise ValueError("Thème sélectionné introuvable.")
            subj = db.get(Subject, theme.subject_id)
            subj_id = theme.subject_id
            if not theme_title:
                theme_title = theme.title
            if subj is not None and not subj_name:
                subj_name = subj.name
        elif subj_id:
            subj = db.execute(
                select(Subject).where(
                    Subject.id == subj_id,
                    Subject.user_id == user_id,
                    Subject.deleted_at.is_(None),
                )
            ).scalar_one_or_none()
            if subj is None:
                raise ValueError("Matière sélectionnée introuvable.")
            if not subj_name:
                subj_name = subj.name

    resolved = BuilderSessionBrief(
        mode=brief.mode,
        subject_id=subj_id,
        theme_id=theme_id,
        course_id=course_id,
        subject_name=(subj_name or "Culture & Études Générales")[:160],
        theme_title=(theme_title or brief.topic)[:200],
        topic=brief.topic.strip()[:240],
        expertise_level=brief.expertise_level,
        expertise_detail=brief.expertise_detail.strip()[:300],
        format_depth=brief.format_depth,
        course_mode=course_mode,
        native_language=native_lang,
        target_language=target_lang if course_mode == CourseMode.LANGUAGE.value else None,
        custom_instruction=brief.custom_instruction.strip()[:12000],
        generate_illustrations=brief.generate_illustrations,
        include_youtube_videos=bool(brief.include_youtube_videos),
    )
    return resolved, existing_excerpt


def _generate_outline_via_llm(
    *,
    brief: BuilderSessionBrief,
    existing_excerpt: str,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
    feedback: str = "",
    previous_outline: dict[str, object] | None = None,
) -> dict[str, object]:
    if settings.demo_mode and getattr(vertex, "_sdk_client", None) is None:
        outline = _demo_outline(brief, existing_summary=existing_excerpt)
        if feedback and previous_outline:
            outline["subtitle"] = (
                f"{outline.get('subtitle', '')} (Ajusté : {feedback[:80]})".strip()
            )
        return outline

    router = ModelRouter(settings)
    domain = _infer_domain_hint(
        subject_name=brief.subject_name,
        topic=brief.topic,
        course_mode=brief.course_mode,
    )
    route = router.route(
        task=AiTaskKind.COURSE_OUTLINE,
        domain=domain,
        course_mode=CourseMode(brief.course_mode),
    )
    prompt = build_outline_prompt(
        brief,
        existing_course_excerpt=existing_excerpt,
        feedback=feedback,
        previous_outline=previous_outline,
    )
    res = vertex.generate_text(
        GenerationRequest(prompt=prompt, response_mime_type="application/json"),
        route,
    )
    parsed = _parse_json_object_lenient(res.text)
    if not parsed:
        raise AiProviderError(
            "Le modèle n'a pas renvoyé un plan JSON exploitable.",
            provider="vertex_ai",
            operation="generate_course_outline",
        )
    return _normalize_outline_dict(
        parsed,
        topic=brief.topic,
        format_depth=brief.format_depth,
        expertise_level=brief.expertise_level,
    )


def create_builder_session_with_outline(
    db: Session,
    *,
    user_id: str,
    brief: BuilderSessionBrief,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
) -> dict[str, object]:
    resolved, existing_excerpt = _resolve_brief_entities(db, user_id=user_id, brief=brief)
    db.commit()  # Libère tout verrou avant l'appel LLM

    outline = _generate_outline_via_llm(
        brief=resolved,
        existing_excerpt=existing_excerpt,
        settings=settings,
        vertex=vertex,
    )
    outline["include_youtube_videos"] = bool(resolved.include_youtube_videos)
    outline["expertise_level"] = resolved.expertise_level
    sess = CourseGenerationSession(
        user_id=user_id,
        subject_id=resolved.subject_id,
        theme_id=resolved.theme_id,
        course_id=resolved.course_id,
        mode=resolved.mode,
        status=CourseGenStatus.OUTLINE_DRAFT.value,
        subject_name=resolved.subject_name,
        theme_title=resolved.theme_title,
        topic=resolved.topic,
        expertise_level=_to_db_expertise_level(resolved.expertise_level),
        expertise_detail=resolved.expertise_detail,
        format_depth=resolved.format_depth,
        course_mode=resolved.course_mode,
        native_language=resolved.native_language,
        target_language=resolved.target_language,
        custom_instruction=resolved.custom_instruction,
        generate_illustrations=resolved.generate_illustrations,
        outline_json=outline,
    )
    db.add(sess)
    db.flush()
    return _serialize_session(sess)


def refine_session_outline(
    db: Session,
    *,
    user_id: str,
    session_id: str,
    feedback: str,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
) -> dict[str, object]:
    sess = db.execute(
        select(CourseGenerationSession).where(
            CourseGenerationSession.id == session_id,
            CourseGenerationSession.user_id == user_id,
        )
    ).scalar_one_or_none()
    if sess is None:
        raise ValueError("Session introuvable.")
    if sess.status != CourseGenStatus.OUTLINE_DRAFT.value:
        raise ValueError("Le plan est déjà validé ; modifie ou régénère les parties directement.")

    brief = BuilderSessionBrief(
        mode=sess.mode,
        subject_id=sess.subject_id,
        theme_id=sess.theme_id,
        course_id=sess.course_id,
        subject_name=sess.subject_name,
        theme_title=sess.theme_title,
        topic=sess.topic,
        expertise_level=sess.expertise_level,
        expertise_detail=sess.expertise_detail,
        format_depth=sess.format_depth,
        course_mode=sess.course_mode,
        native_language=sess.native_language,
        target_language=sess.target_language,
        custom_instruction=sess.custom_instruction,
        generate_illustrations=sess.generate_illustrations,
    )
    existing_excerpt = ""
    if sess.course_id:
        c = db.get(Course, sess.course_id)
        if c is not None and c.user_id == user_id:
            existing_excerpt = c.ocr_markdown or ""
    previous_outline = dict(sess.outline_json or {})
    db.commit()  # Libère la session avant l'appel réseau LLM

    updated_outline = _generate_outline_via_llm(
        brief=brief,
        existing_excerpt=existing_excerpt,
        settings=settings,
        vertex=vertex,
        feedback=feedback.strip(),
        previous_outline=previous_outline,
    )
    updated_outline["include_youtube_videos"] = bool(previous_outline.get("include_youtube_videos", False))
    updated_outline["expertise_level"] = _effective_expertise_level(sess)
    sess_reloaded = db.execute(
        select(CourseGenerationSession).where(
            CourseGenerationSession.id == session_id,
            CourseGenerationSession.user_id == user_id,
        )
    ).scalar_one()
    sess_reloaded.outline_json = updated_outline
    sess_reloaded.updated_at = utc_now()
    db.flush()
    return _serialize_session(sess_reloaded)


def update_session_outline_manual(
    db: Session,
    *,
    user_id: str,
    session_id: str,
    title: str,
    subtitle: str,
    learning_objectives: list[str],
    parts: list[dict[str, object]],
) -> dict[str, object]:
    sess = db.execute(
        select(CourseGenerationSession).where(
            CourseGenerationSession.id == session_id,
            CourseGenerationSession.user_id == user_id,
        )
    ).scalar_one_or_none()
    if sess is None:
        raise ValueError("Session introuvable.")
    if sess.status != CourseGenStatus.OUTLINE_DRAFT.value:
        raise ValueError("Le plan a déjà été validé.")

    normalized = _normalize_outline_dict(
        {
            "title": title,
            "subtitle": subtitle,
            "learning_objectives": learning_objectives,
            "parts": parts,
        },
        topic=sess.topic,
        format_depth=sess.format_depth,
        expertise_level=sess.expertise_level,
    )
    if parts:
        cleaned_parts: list[dict[str, object]] = []
        for idx, p in enumerate(parts[:12]):
            raw_kps = p.get("key_points")
            kps = (
                [str(k).strip()[:160] for k in raw_kps if str(k).strip()][:8]
                if isinstance(raw_kps, list)
                else []
            )
            cleaned_parts.append(
                {
                    "index": idx,
                    "title": str(p.get("title") or f"Partie {idx + 1}").strip()[:180],
                    "objective": str(p.get("objective") or "").strip()[:280],
                    "key_points": kps,
                    "status": "pending",
                    "summary": "",
                    "document_id": None,
                    "image_url": None,
                    "model_used": "",
                    "error_message": None,
                }
            )
        normalized["parts"] = cleaned_parts

    prev_include_yt = bool((sess.outline_json or {}).get("include_youtube_videos", False))
    normalized["include_youtube_videos"] = prev_include_yt
    normalized["expertise_level"] = _effective_expertise_level(sess)
    sess.outline_json = normalized
    sess.updated_at = utc_now()
    db.flush()
    return _serialize_session(sess)


def validate_session_and_prepare_course(
    db: Session,
    *,
    user_id: str,
    session_id: str,
) -> dict[str, object]:
    sess = db.execute(
        select(CourseGenerationSession).where(
            CourseGenerationSession.id == session_id,
            CourseGenerationSession.user_id == user_id,
        )
    ).scalar_one_or_none()
    if sess is None:
        raise ValueError("Session introuvable.")

    if sess.course_id and sess.status in {
        CourseGenStatus.GENERATING.value,
        CourseGenStatus.PAUSED.value,
        CourseGenStatus.COMPLETED.value,
    }:
        if sess.status == CourseGenStatus.PAUSED.value:
            sess.status = CourseGenStatus.GENERATING.value
            sess.updated_at = utc_now()
            db.flush()
        return _serialize_session(sess)

    outline = dict(sess.outline_json or {})
    course_title = str(outline.get("title") or sess.topic).strip()[:240]

    if sess.mode == CourseGenMode.APPEND_COURSE.value:
        if not sess.course_id:
            raise ValueError("Cours cible manquant.")
        course = db.execute(
            select(Course).where(
                Course.id == sess.course_id,
                Course.user_id == user_id,
                Course.deleted_at.is_(None),
            )
        ).scalar_one_or_none()
        if course is None:
            raise ValueError("Cours cible introuvable.")
        ensure_course_has_initial_document(db, course=course)
    else:
        subject = (
            db.execute(
                select(Subject).where(
                    Subject.id == sess.subject_id,
                    Subject.user_id == user_id,
                    Subject.deleted_at.is_(None),
                )
            ).scalar_one_or_none()
            if sess.subject_id
            else None
        )
        if subject is None:
            subject = resolve_or_create_subject(
                db,
                user_id=user_id,
                name=sess.subject_name,
                color_token=_pick_subject_color(sess.subject_name),
            )
        sess.subject_id = subject.id
        sess.subject_name = subject.name

        theme = (
            db.execute(
                select(Theme).where(
                    Theme.id == sess.theme_id,
                    Theme.user_id == user_id,
                    Theme.deleted_at.is_(None),
                )
            ).scalar_one_or_none()
            if sess.theme_id
            else None
        )
        if theme is None:
            theme = resolve_or_create_theme(
                db,
                user_id=user_id,
                subject_id=subject.id,
                title=sess.theme_title,
                course_mode=sess.course_mode,
                native_language=sess.native_language,
                target_language=sess.target_language,
            )
        sess.theme_id = theme.id
        sess.theme_title = theme.title

        course = Course(
            user_id=user_id,
            theme_id=theme.id,
            source_id=None,
            title=course_title,
            course_mode=sess.course_mode,
            native_language=sess.native_language,
            target_language=sess.target_language,
            ocr_markdown=f"# {course_title}\n\n{COURSE_PREPARING_MARKER}",
            styled_html="",
            token_estimate=10,
            version=1,
        )
        db.add(course)
        db.flush()
        sess.course_id = course.id

        ensure_course_dual_themes_local(db, user_id=user_id, course=course)

    sess.status = CourseGenStatus.GENERATING.value
    sess.updated_at = utc_now()
    db.flush()
    return _serialize_session(sess)


def _save_illustration_file(
    *,
    settings: AppSettings,
    user_id: str,
    session_id: str,
    part_index: int,
    img_bytes: bytes,
    mime_type: str,
) -> str:
    ext = ".jpg" if "jpeg" in mime_type.lower() or "jpg" in mime_type.lower() else ".png"
    write_derived_user_file(
        settings.derived_storage_dir,
        user_id=user_id,
        sub_dir="course_illustrations",
        filename=f"{session_id}_part_{part_index}{ext}",
        content=img_bytes,
    )
    return f"/api/flashback/course-builder/illustrations/{session_id}/{part_index}"


def generate_session_part(
    db: Session,
    *,
    user_id: str,
    session_id: str,
    part_index: int,
    regeneration_instruction: str,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
) -> dict[str, object]:
    sess = db.execute(
        select(CourseGenerationSession).where(
            CourseGenerationSession.id == session_id,
            CourseGenerationSession.user_id == user_id,
        )
    ).scalar_one_or_none()
    if sess is None:
        raise ValueError("Session introuvable.")
    if sess.status == CourseGenStatus.OUTLINE_DRAFT.value or not sess.course_id:
        raise ValueError("Valide d'abord le plan avant de générer les parties.")

    outline = dict(sess.outline_json or {})
    raw_parts = outline.get("parts")
    parts = [dict(p) for p in raw_parts if isinstance(p, dict)] if isinstance(raw_parts, list) else []
    if part_index < 0 or part_index >= len(parts):
        raise ValueError("Index de partie hors limites.")

    part = dict(parts[part_index])
    prior_summaries = [
        f"- Partie {i + 1} ({p.get('title')}) : {p.get('summary')}"
        for i, p in enumerate(parts)
        if i != part_index and str(p.get("summary") or "").strip()
    ]

    profile = db.execute(
        select(UserProfile).where(UserProfile.user_id == user_id)
    ).scalar_one_or_none()
    hobbies = tuple(profile.hobbies) if profile and profile.hobbies else ()
    tastes = profile.tastes if profile else ""

    existing_course_excerpt = ""
    if sess.mode == CourseGenMode.APPEND_COURSE.value and sess.course_id:
        c_existing = db.get(Course, sess.course_id)
        if c_existing is not None and c_existing.user_id == user_id:
            existing_course_excerpt = c_existing.ocr_markdown or ""

    part["status"] = "generating"
    part["error_message"] = None
    parts[part_index] = part
    outline["parts"] = parts
    sess.outline_json = outline
    sess.status = CourseGenStatus.GENERATING.value
    sess.updated_at = utc_now()
    db.commit()

    is_demo_only = settings.demo_mode and getattr(vertex, "_sdk_client", None) is None
    model_used = "demo-local"
    raw_img_url = part.get("image_url")
    image_url: str | None = raw_img_url if isinstance(raw_img_url, str) else None
    include_youtube_videos = bool(outline.get("include_youtube_videos", False))
    used_video_ids: set[str] = set()
    for i_p, other_part in enumerate(parts):
        if i_p == part_index:
            continue
        raw_other_vids = other_part.get("videos")
        if isinstance(raw_other_vids, list):
            for v in raw_other_vids:
                if isinstance(v, dict) and isinstance(v.get("video_id"), str):
                    used_video_ids.add(str(v["video_id"]))
    curated_videos: list[dict[str, object]] = []

    try:
        if is_demo_only:
            section_md, summary_txt, illus_prompt = _demo_section_payload(
                session=sess,
                part_index=part_index,
                part=part,
            )
            if regeneration_instruction.strip():
                section_md += f"\n\n> **Précision ajoutée :** {regeneration_instruction.strip()}"
        else:
            router = ModelRouter(settings)
            domain = _infer_domain_hint(
                subject_name=sess.subject_name,
                topic=sess.topic,
                course_mode=sess.course_mode,
            )
            is_expert = _is_expert_tier(_effective_expertise_level(sess))
            route = router.route(
                task=AiTaskKind.COURSE_SECTION_WRITING,
                domain=domain,
                course_mode=CourseMode(sess.course_mode),
                difficulty=DifficultyTier.HARD if is_expert else DifficultyTier.MEDIUM,
                requires_deep_proof=is_expert,
            )
            model_used = route.model_id
            prompt = build_section_prompt(
                session=sess,
                part_index=part_index,
                part=part,
                outline=outline,
                prior_summaries=prior_summaries,
                hobbies=hobbies,
                tastes=tastes,
                existing_course_excerpt=existing_course_excerpt,
                regeneration_instruction=regeneration_instruction.strip(),
            )
            res = vertex.generate_text(
                GenerationRequest(prompt=prompt, response_mime_type="application/json"),
                route,
            )
            extracted_md, extracted_summary, illus_prompt = extract_section_json_fields(res.text)
            if not extracted_md:
                raise AiProviderError(
                    "Le modèle n'a pas renvoyé un contenu de partie exploitable.",
                    provider="vertex_ai",
                    operation="generate_course_section",
                )
            section_md = extracted_md
            summary_txt = extracted_summary or f"{part.get('title')} — rédigée."

            if sess.generate_illustrations and illus_prompt:
                try:
                    lang_code = (sess.native_language or "fr").strip().lower()
                    lang_label = "français" if lang_code.startswith("fr") else lang_code
                    part_label = str(part.get("title") or f"Partie {part_index + 1}").strip()
                    wrapped_illus_prompt = (
                        f"Schéma pédagogique de manuel scolaire moderne, clair et haute définition, "
                        f"fond blanc/crème épuré, traits nets, marges confortables, aucune coupure.\n"
                        f"Sujet : {part_label} — {illus_prompt.strip()}\n"
                        f"LANGUE STRICTEMENT OBLIGATOIRE : TOUTES les étiquettes, légendes, noms de "
                        f"composants, axes et annotations visibles sur l'image doivent être rédigés "
                        f"exclusivement en {lang_label} (ZÉRO texte en anglais)."
                    )
                    img_bytes, img_mime = vertex.generate_slide_image(
                        prompt=wrapped_illus_prompt,
                        aspect_ratio="16:9",
                    )
                    if img_bytes:
                        image_url = _save_illustration_file(
                            settings=settings,
                            user_id=user_id,
                            session_id=session_id,
                            part_index=part_index,
                            img_bytes=img_bytes,
                            mime_type=img_mime,
                        )
                except AiProviderError:
                    pass

        if include_youtube_videos:
            raw_kps = part.get("key_points")
            part_kps = [str(k) for k in raw_kps if str(k).strip()] if isinstance(raw_kps, list) else []
            target_videos = 3 if sess.format_depth == CourseFormatDepth.EXHAUSTIF.value else 2
            try:
                curated_videos = curate_videos_for_course_part(
                    topic=sess.topic,
                    part_index=part_index,
                    part_title=str(part.get("title") or f"Partie {part_index + 1}"),
                    part_objective=str(part.get("objective") or ""),
                    key_points=part_kps,
                    expertise_level=_effective_expertise_level(sess),
                    native_language=sess.native_language,
                    target_language=sess.target_language,
                    settings=settings,
                    vertex=vertex,
                    exclude_video_ids=used_video_ids,
                    max_videos=target_videos,
                    max_candidates=8,
                )
            except Exception:
                curated_videos = []
    except AiProviderError as exc:
        sess_err = db.execute(
            select(CourseGenerationSession).where(
                CourseGenerationSession.id == session_id,
                CourseGenerationSession.user_id == user_id,
            )
        ).scalar_one()
        err_outline = dict(sess_err.outline_json or {})
        raw_err_parts = err_outline.get("parts")
        err_parts = (
            [dict(p) for p in raw_err_parts if isinstance(p, dict)]
            if isinstance(raw_err_parts, list)
            else []
        )
        if part_index < len(err_parts):
            p_err = dict(err_parts[part_index])
            p_err["status"] = "error"
            p_err["error_message"] = str(exc)[:300]
            err_parts[part_index] = p_err
            err_outline["parts"] = err_parts
        sess_err.outline_json = err_outline
        sess_err.status = CourseGenStatus.FAILED.value
        sess_err.updated_at = utc_now()
        db.commit()
        raise

    sess_live = db.execute(
        select(CourseGenerationSession).where(
            CourseGenerationSession.id == session_id,
            CourseGenerationSession.user_id == user_id,
        )
    ).scalar_one()
    course = db.execute(
        select(Course).where(
            Course.id == sess_live.course_id,
            Course.user_id == user_id,
            Course.deleted_at.is_(None),
        )
    ).scalar_one()

    live_outline = dict(sess_live.outline_json or {})
    raw_live_parts = live_outline.get("parts")
    live_parts = (
        [dict(p) for p in raw_live_parts if isinstance(p, dict)]
        if isinstance(raw_live_parts, list)
        else []
    )
    live_part = dict(live_parts[part_index])
    existing_doc_id = live_part.get("document_id")

    section_meta: dict[str, object] = {
        "session_id": sess_live.id,
        "part_index": part_index,
        "objective": str(live_part.get("objective") or ""),
        "image_url": image_url,
        "videos": curated_videos,
        "model_used": model_used,
    }

    target_doc: CourseDocument | None = (
        db.execute(
            select(CourseDocument).where(
                CourseDocument.id == str(existing_doc_id),
                CourseDocument.course_id == course.id,
                CourseDocument.user_id == user_id,
            )
        ).scalar_one_or_none()
        if existing_doc_id
        else None
    )

    if target_doc is None:
        existing_docs = (
            db.execute(
                select(CourseDocument)
                .where(
                    CourseDocument.course_id == course.id,
                    CourseDocument.user_id == user_id,
                )
                .order_by(CourseDocument.position.asc())
            )
            .scalars()
            .all()
        )
        remaining_docs = list(existing_docs)
        if sess_live.mode == CourseGenMode.NEW_COURSE.value:
            kept_docs: list[CourseDocument] = []
            for doc in remaining_docs:
                if (
                    doc.doc_kind == CourseDocumentKind.MANUAL_NOTE.value
                    and doc.source_id is None
                    and is_course_preparing_placeholder(doc.markdown_content)
                ):
                    db.delete(doc)
                else:
                    kept_docs.append(doc)
            if len(kept_docs) != len(remaining_docs):
                db.flush()
                for idx, doc in enumerate(kept_docs):
                    doc.position = idx
                remaining_docs = kept_docs
        next_pos = len(remaining_docs)
        target_doc = CourseDocument(
            user_id=user_id,
            course_id=course.id,
            position=next_pos,
            doc_kind=CourseDocumentKind.GENERATED_SECTION.value,
            source_id=None,
            title=str(live_part.get("title") or f"Partie {part_index + 1}")[:240],
            markdown_content=section_md,
            section_meta_json=section_meta,
        )
        db.add(target_doc)
        db.flush()
    else:
        target_doc.title = str(live_part.get("title") or target_doc.title)[:240]
        target_doc.markdown_content = section_md
        target_doc.section_meta_json = section_meta
        target_doc.updated_at = utc_now()
        db.flush()

    live_part["status"] = "done"
    live_part["summary"] = summary_txt[:600]
    live_part["document_id"] = target_doc.id
    live_part["image_url"] = image_url
    live_part["videos"] = curated_videos
    live_part["model_used"] = model_used
    live_part["error_message"] = None
    live_parts[part_index] = live_part
    live_outline["parts"] = live_parts
    sess_live.outline_json = live_outline

    all_done = all(str(p.get("status")) == "done" for p in live_parts)
    if all_done:
        sess_live.status = CourseGenStatus.COMPLETED.value
    elif sess_live.status != CourseGenStatus.PAUSED.value:
        sess_live.status = CourseGenStatus.GENERATING.value
    sess_live.updated_at = utc_now()
    db.flush()

    raw_objectives = live_outline.get("learning_objectives")
    prestige_meta = PrestigeCourseMeta(
        title=course.title,
        subtitle=str(live_outline.get("subtitle") or ""),
        subject_name=sess_live.subject_name,
        theme_title=sess_live.theme_title,
        expertise_level=_effective_expertise_level(sess_live),
        expertise_detail=sess_live.expertise_detail,
        course_mode=course.course_mode,
        native_language=course.native_language,
        target_language=course.target_language,
        learning_objectives=(
            tuple(str(o).strip() for o in raw_objectives if str(o).strip())
            if isinstance(raw_objectives, list)
            else ()
        ),
    )
    recompile_course_from_documents(
        db,
        course=course,
        change_reason=f"course_builder_part_{part_index + 1}",
        prestige_meta=prestige_meta,
    )
    if all_done:
        digest_md = generate_course_ai_digest(
            course_title=course.title,
            content_markdown=course.ocr_markdown,
            native_language=course.native_language,
            target_language=course.target_language,
            course_mode=course.course_mode,
            settings=settings,
            ai_adapter=vertex,
        )
        apply_course_digest(db, course=course, digest_markdown=digest_md)
    return {
        "session": _serialize_session(sess_live),
        "course_id": course.id,
        "document_id": target_doc.id,
        "part_index": part_index,
        "model_used": model_used,
    }


def pause_session(
    db: Session,
    *,
    user_id: str,
    session_id: str,
) -> dict[str, object]:
    sess = db.execute(
        select(CourseGenerationSession).where(
            CourseGenerationSession.id == session_id,
            CourseGenerationSession.user_id == user_id,
        )
    ).scalar_one_or_none()
    if sess is None:
        raise ValueError("Session introuvable.")
    if sess.status not in {CourseGenStatus.COMPLETED.value, CourseGenStatus.OUTLINE_DRAFT.value}:
        sess.status = CourseGenStatus.PAUSED.value
        sess.updated_at = utc_now()
        db.flush()
    return _serialize_session(sess)
