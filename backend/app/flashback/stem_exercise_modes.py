"""Modes avancés d'exercices Maths & Physique :
1) Reproduction isomorphe depuis photo/capture d'exercice (multimodal, valeurs renouvelées)
2) Propositions automatiques larges (8-12 pistes) générées par Gemini 4 Neon à partir du cours.
"""

from __future__ import annotations

import asyncio
import json
import re
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import (
    AiTaskKind,
    DifficultyTier,
    GenerationRequest,
    ModelRouteDecision,
    ModelRouter,
    VertexGenAiAdapter,
)
from app.flashback.ai.contracts import MediaPart
from app.flashback.ai.json_utils import parse_llm_json_object
from app.flashback.config_adapter import FlashbackSettingsAdapter
from app.flashback.context_bundle import compile_theme_context_bundle
from app.flashback.models import Theme, utc_now
from app.flashback.models_learning import StemExerciseSession
from app.flashback.pedagogical_prompts import (
    TRIPLE_VERIFICATION_GENERATION_RULE,
    build_difficulty_10_directive,
    difficulty_tier_from_level_10,
)
from app.scientific_diagrams_prompt import CLAIR_PLOT_STRICT_RULES
from app.flashback.stem_exercises_engine import (
    DISCIPLINE_META,
    VALID_DISCIPLINES,
    VALID_FORMATS,
    VALID_LEVELS,
    VALID_VISUAL_TYPES,
    _demo_exercise_payload,
    _normalize_questions,
    build_high_reasoning_exercise_route,
)

MAX_STEM_IMAGE_COUNT = 3
MAX_STEM_IMAGE_BYTES = 10 * 1024 * 1024  # 10 MiB par image
NEON_SUGGESTIONS_MODEL = "google/gemini-helium"
VALID_DIFFICULTY_BADGES = frozenset(
    {"echauffement", "classique", "approfondissement", "controle"}
)


class StemUploadValidationError(ValueError):
    """Erreur métier de validation d'image de référence STEM (400 ou 413)."""

    def __init__(self, message: str, *, status_code: int = 400) -> None:
        super().__init__(message)
        self.status_code = status_code


def detect_image_mime_from_magic(data: bytes) -> str | None:
    """Identifie le type MIME réel d'une image par ses magic bytes (PNG, JPEG, WebP)."""
    if len(data) >= 8 and data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if len(data) >= 3 and data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def validate_stem_reference_images(
    raw_files: list[tuple[str, bytes]],
) -> list[MediaPart]:
    """Valide 1 à 3 images en mémoire (taille <= 10 Mo + magic bytes PNG/JPEG/WebP)."""
    if not raw_files:
        raise StemUploadValidationError(
            "Ajoute au moins une image d'exercice (PNG, JPEG ou WebP).",
            status_code=400,
        )
    if len(raw_files) > MAX_STEM_IMAGE_COUNT:
        raise StemUploadValidationError(
            f"Maximum {MAX_STEM_IMAGE_COUNT} images autorisées par génération.",
            status_code=400,
        )

    parts: list[MediaPart] = []
    total = len(raw_files)
    for idx, (filename, data) in enumerate(raw_files, start=1):
        if not data:
            raise StemUploadValidationError(
                f"Le fichier « {filename or f'image-{idx}'} » est vide.",
                status_code=400,
            )
        if len(data) > MAX_STEM_IMAGE_BYTES:
            raise StemUploadValidationError(
                f"L'image « {filename or f'image-{idx}'} » dépasse la limite de 10 Mo.",
                status_code=413,
            )
        detected_mime = detect_image_mime_from_magic(data)
        if detected_mime is None:
            raise StemUploadValidationError(
                f"Format non supporté pour « {filename or f'image-{idx}'} » : seuls PNG, JPEG et WebP sont acceptés.",
                status_code=400,
            )
        parts.append(
            MediaPart(
                mime_type=detected_mime,
                data=data,
                caption=f"Photo/capture d'exercice de référence ({idx}/{total})",
            )
        )
    return parts


def parse_visual_types_field(raw: str | None) -> list[str]:
    """Accepte une liste JSON (`["plot","variation"]`) ou CSV (`plot,variation`)."""
    if not raw or not raw.strip():
        return []
    text = raw.strip()
    items: list[str]
    if text.startswith("["):
        try:
            loaded = json.loads(text)
            items = [str(x).strip() for x in loaded] if isinstance(loaded, list) else []
        except json.JSONDecodeError:
            items = []
    else:
        items = [part.strip() for part in text.split(",") if part.strip()]
    return [v for v in items if v in VALID_VISUAL_TYPES][:4]


async def generate_stem_exercise_from_images(
    db: Session,
    settings: FlashbackSettingsAdapter,
    vertex: VertexGenAiAdapter,
    *,
    user_id: str,
    theme_id: str,
    media_parts: list[MediaPart],
    discipline: str = "math",
    level: str = "seconde",
    exercise_format: str = "guided_steps",
    visual_types: list[str] | None = None,
    topic_prompt: str = "",
    difficulty_level: int = 5,
) -> StemExerciseSession:
    """Lit 1 à 3 images d'exercice et génère un exercice isomorphe inédit à valeurs renouvelées."""
    clean_disc = discipline if discipline in VALID_DISCIPLINES else "math"
    disc_meta = DISCIPLINE_META[clean_disc]
    clean_level = level if level in VALID_LEVELS else "seconde"
    clean_fmt = exercise_format if exercise_format in VALID_FORMATS else "guided_steps"
    if visual_types is None:
        clean_vis = list(disc_meta["default_visuals"])
    else:
        clean_vis = [v for v in visual_types if v in VALID_VISUAL_TYPES][:4]
        if not clean_vis and disc_meta["visual_required"]:
            clean_vis = list(disc_meta["default_visuals"])

    theme = db.scalar(select(Theme).where(Theme.id == theme_id, Theme.user_id == user_id))
    if not theme:
        raise ValueError("Thème introuvable.")

    bundle = compile_theme_context_bundle(
        db,
        user_id=user_id,
        theme_id=theme_id,
        settings=settings,
        focus_query=topic_prompt[:300],
    )
    course_context = (getattr(bundle, "context_markdown", "") or "")[:16_000]
    clean_prompt = topic_prompt.strip()
    trace_prompt = (
        f"[Photo d'exo] {clean_prompt}"
        if clean_prompt
        else f"[Photo d'exo] Exercice isomorphe généré depuis {len(media_parts)} image(s)"
    )[:1000]

    model_id = "demo-stem-vision"
    is_demo_only = vertex is None or (
        settings.demo_mode and getattr(vertex, "_sdk_client", None) is None
    )
    if is_demo_only:
        payload = _demo_exercise_payload(clean_disc, clean_level, clean_fmt, clean_vis, trace_prompt)
        payload["title"] = f"Variante inédite — {payload['title']}"
    else:
        vis_list = ", ".join(f"`clair-{v}`" for v in clean_vis)
        visual_step = (
            f"5. Si l'exercice de la photo comporte un graphique, un tableau ou un schéma, recrée un schéma vectoriel "
            f"adapté aux NOUVELLES valeurs dans `statement_markdown` parmi : {vis_list} "
            "(JSON valide à l'intérieur du bloc clôturé ```clair-... ).\n"
            if clean_vis
            else "5. Reproduis la structure textuelle/documentaire de l'exercice avec de nouvelles données ou un nouvel extrait inédit.\n"
        )
        sys_prompt = (
            f"Tu es un {disc_meta['professor_role']} expert en pédagogie.\n"
            f"{build_difficulty_10_directive(difficulty_level)}\n"
            "L'élève te fournit une ou plusieurs PHOTOS / CAPTURES d'un exercice ou d'une feuille d'exercices.\n"
            "TA MISSION :\n"
            "1. Analyse attentivement l'image : identifie le type d'exercice, les compétences travaillées, "
            "la structure des questions, les éventuels graphiques/tableaux/schémas et le niveau.\n"
            "2. REPRODUIS CE MÊME TYPE D'EXERCICE EN CRÉANT UNE VARIANTE 100 % INÉDITE : "
            "CHANGE SYSTÉMATIQUEMENT toutes les valeurs numériques, coefficients, fonctions, coordonnées, "
            "bornes d'intervalles, phrases/exemples, données expérimentales et contextes. Ne recopie JAMAIS les valeurs exactes de la photo.\n"
            "3. Vérifie que toutes tes nouvelles valeurs donnent des résultats propres, cohérents et calculables "
            "au niveau demandé.\n"
            f"4. Discipline : {disc_meta['label']} (`{clean_disc}`) | Niveau : {clean_level} | Format : {clean_fmt}.\n"
            f"{visual_step}"
            f"{CLAIR_PLOT_STRICT_RULES}"
            "6. Produis 3 à 5 questions progressives (`numeric`, `mcq` ou `open`), total = 20 points, "
            "chacune avec 3 indices graduels `hints` [rappel, méthode, amorce] et un corrigé détaillé `solution_markdown`.\n"
            "7. Utilise du LaTeX pur (`$...$`, `$$...$$`, `\\infty`, `\\le`, `\\ge`) — JAMAIS d'entités HTML (`&infin;`).\n"
            f"{TRIPLE_VERIFICATION_GENERATION_RULE}\n"
            "Réponds UNIQUEMENT par un objet JSON strict :\n"
            '{"title":"...","statement_markdown":"...","questions":[{"id":"q1","prompt_markdown":"...","question_type":"numeric|mcq|open","choices":[],"expected_answer":"...","accepted_answers":["..."],"expected_numeric":4.9,"unit":"","tolerance_pct":2.0,"hints":["...","...","..."],"solution_markdown":"...","verification_notes":"Méthode 1 : ... | Méthode 2 : ...","points":5}]}\n'
        )
        user_msg = (
            f"Consigne complémentaire de l'élève : {clean_prompt}"
            if clean_prompt
            else "Lis la ou les images jointes et génère un exercice du même type avec de nouvelles valeurs."
        )
        if course_context:
            user_msg += f"\n\nExtraits du cours de référence (pour cohérence des notations) :\n{course_context[:10_000]}"

        route = build_high_reasoning_exercise_route(
            settings,
            difficulty_level=difficulty_level,
            rationale="Reproduction isomorphe depuis photo en réflexion HIGH avec triple vérification.",
        )
        req = GenerationRequest(
            prompt=user_msg,
            system_instruction=sys_prompt,
            media_parts=tuple(media_parts),
            response_mime_type="application/json",
        )
        resp = await asyncio.to_thread(vertex.generate_text, req, route)
        model_id = resp.model_id or route.model_id or "vertex-stem-vision"
        parsed = parse_llm_json_object(resp.text)
        if not parsed or not parsed.get("questions"):
            payload = _demo_exercise_payload(clean_disc, clean_level, clean_fmt, clean_vis, trace_prompt)
        else:
            payload = parsed

    questions = _normalize_questions(payload.get("questions"))
    if not questions:
        fallback = _demo_exercise_payload(clean_disc, clean_level, clean_fmt, clean_vis, trace_prompt)
        questions = _normalize_questions(fallback["questions"])
        payload["statement_markdown"] = payload.get("statement_markdown") or fallback["statement_markdown"]
        payload["title"] = payload.get("title") or fallback["title"]

    session = StemExerciseSession(
        user_id=user_id,
        theme_id=theme_id,
        discipline=clean_disc,
        level=clean_level,
        exercise_format=clean_fmt,
        visual_types_json=clean_vis,
        title=str(payload.get("title") or "Exercice inspiré de ta photo")[:240],
        topic_prompt=trace_prompt,
        statement_markdown=str(payload.get("statement_markdown") or "").strip(),
        questions_json=questions,
        student_answers_json={},
        revealed_hints_json={},
        grading_json=None,
        score_20=None,
        status="in_progress",
        source_origin="studio",
        model_id=model_id,
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return session


def _fallback_suggestions(
    discipline: str,
    level: str,
    theme_title: str,
) -> list[dict[str, Any]]:
    """Catalogue de repli large (8 pistes) si mode démo ou cours vide."""
    disc_meta = DISCIPLINE_META.get(discipline, DISCIPLINE_META["math"])
    topic = theme_title.strip() or disc_meta["label"]
    if discipline == "physics":
        raw_items = [
            ("Bilan des forces et équilibre", "Mécanique", "Identifier toutes les forces sur un solide et projeter sur deux axes.", "echauffement", "application", ["mechanics"]),
            ("Mouvement sur plan incliné", "Mécanique", "Appliquer la 2e loi de Newton avec frottements et calculer l'accélération.", "classique", "guided_steps", ["mechanics", "plot"]),
            ("Loi des mailles et pont diviseur", "Électricité", "Calculer les tensions et intensités dans un circuit série-dérivation.", "echauffement", "application", ["circuit"]),
            ("Charge d'un condensateur (RC)", "Électricité", "Déterminer la constante de temps τ graphiquement et par le calcul.", "classique", "guided_steps", ["circuit", "plot"]),
            ("Lentille convergente et grandissement", "Optique", "Construire l'image à l'échelle et appliquer la relation de conjugaison.", "classique", "guided_steps", ["optics"]),
            ("Réfraction et angle limite (Snell-Descartes)", "Optique", "Calculer l'angle réfracté et déterminer la condition de réflexion totale.", "approfondissement", "application", ["optics"]),
            ("Exploitation d'une série de mesures", "Incertitudes & Stats", "Tracer un nuage de points, modéliser la droite et estimer une pente.", "approfondissement", "guided_steps", ["stats"]),
            ("Problème de synthèse multi-étapes", "Synthèse", f"Sujet complet type contrôle mobilisant l'ensemble du chapitre « {topic} ».", "controle", "bac_problem", ["mechanics", "plot"]),
        ]
    elif discipline == "svt":
        raw_items = [
            ("Vocabulaire scientifique et mécanismes clés", "Notions clés", f"Vérifier la maîtrise des définitions et processus fondamentaux de « {topic} ».", "echauffement", "application", []),
            ("Analyse d'une courbe expérimentale", "Analyse de données", "Lire une évolution biologique ou géologique, identifier témoin et variable.", "classique", "guided_steps", ["plot"]),
            ("Conception et critique d'un protocole", "Démarche scientifique", "Formuler une hypothèse testable, choisir le témoin et interpréter les résultats.", "classique", "guided_steps", []),
            ("Exploitation statistique d'un échantillon", "Données & Stats", "Comparer deux populations expérimentales et justifier une conclusion rigoureuse.", "approfondissement", "guided_steps", ["stats"]),
            ("Étude de documents croisés (type Bac)", "Synthèse", f"Mettre en relation plusieurs observations pour répondre à la problématique sur « {topic} ».", "controle", "bac_problem", ["plot"]),
        ]
    elif discipline == "technology":
        raw_items = [
            ("Chaîne d'énergie et chaîne d'information", "Analyse fonctionnelle", f"Identifier fonctions techniques (alimenter, distribuer, convertir, transmettre) sur « {topic} ».", "echauffement", "application", ["graph"]),
            ("Circuit électrique, capteurs et actionneurs", "Circuits & Capteurs", "Analyser un schéma électrique, choisir une résistance de protection et lire un signal.", "classique", "guided_steps", ["circuit"]),
            ("Algorigramme et logique conditionnelle", "Algorithmique", "Tracer et exécuter pas à pas un algorithme de pilotage avec conditions et boucles.", "classique", "guided_steps", ["graph"]),
            ("Rendement, puissance et bilan énergétique", "Énergie", "Calculer la puissance utile, les pertes et le rendement global d'un système.", "approfondissement", "guided_steps", ["plot"]),
            ("Étude complète d'un objet technique", "Synthèse", f"Analyser cahier des charges, architecture et performances sur « {topic} ».", "controle", "bac_problem", ["circuit", "graph"]),
        ]
    elif discipline == "history_geo":
        raw_items = [
            ("Repères chronologiques et acteurs majeurs", "Repères", f"Situer dates, périodes, lieux et acteurs essentiels de « {topic} ».", "echauffement", "application", []),
            ("Analyse critique d'un document historique/géo", "Étude de document", "Présenter nature, auteur, contexte, idées directrices et limites d'un document.", "classique", "guided_steps", []),
            ("Lecture de données démographiques ou économiques", "Chiffres & Dynamiques", "Exploiter une série statistique pour dégager une tendance territoriale ou historique.", "classique", "guided_steps", ["stats"]),
            ("Question problématisée guidée", "Argumentation", f"Construire une réponse organisée avec exemples précis sur « {topic} ».", "approfondissement", "guided_steps", []),
            ("Sujet bilan type contrôle / Bac", "Synthèse", f"Croiser repères, documents et analyse critique sur l'ensemble du thème « {topic} ».", "controle", "bac_problem", ["stats"]),
        ]
    elif discipline == "languages":
        raw_items = [
            ("Vocabulaire en contexte et faux amis", "Vocabulaire", f"Réemployer les expressions clés de « {topic} » dans des phrases naturelles.", "echauffement", "application", []),
            ("Grammaire et conjugaison ciblée", "Grammaire", "Transformer, accorder et choisir le bon temps/mode dans des énoncés variés.", "classique", "guided_steps", []),
            ("Compréhension d'un texte court authentique", "Compréhension écrite", "Répondre à des questions de sens, repérer les nuances et justifier par le texte.", "classique", "guided_steps", []),
            ("Atelier Traduction (Thème & Version)", "Traduction", f"Traduire des phrases idiomatiques liées à « {topic} » sans calque mot à mot.", "approfondissement", "guided_steps", []),
            ("Expression écrite guidée et structurée", "Expression", f"Rédiger un court paragraphe argumenté en mobilisant les structures de « {topic} ».", "controle", "bac_problem", []),
        ]
    else:
        raw_items = [
            ("Lecture graphique d'images et d'antécédents", "Lecture graphique", "Lire f(a), résoudre graphiquement f(x) = k et repérer les extremums sur une courbe.", "echauffement", "application", ["plot"]),
            ("Calcul algébrique d'images et d'antécédents", "Calcul algébrique", "Substituer des valeurs (négatives, fractions) et résoudre f(x) = k par le calcul.", "echauffement", "guided_steps", ["plot"]),
            ("Intervalles, inégalités et ensemble de définition", "Intervalles & Domaine", "Traduire des inégalités en intervalles, déterminer Df et manipuler intersections/réunions.", "classique", "application", ["interval"]),
            ("Appartenance d'un point à une courbe", "Repère & Courbe", "Tester algébriquement si A(xA; yA) appartient à Cf et déterminer une coordonnée manquante.", "classique", "guided_steps", ["plot"]),
            ("Résolution graphique d'équations et d'inéquations", "Équations / Inéquations", "Résoudre f(x) = k, f(x) < k et comparer deux courbes f(x) <= g(x) par intervalles.", "classique", "guided_steps", ["plot", "interval"]),
            ("Tableau de variations et extremums", "Variations", "Construire et exploiter un tableau de variations pour comparer des images et encadrer f(x).", "classique", "guided_steps", ["variation", "plot"]),
            ("Tableau de signes et inéquations produit/quotient", "Signes", "Dresser le tableau de signes d'une expression factorisée et en déduire l'ensemble des solutions.", "approfondissement", "guided_steps", ["variation", "interval"]),
            ("Problème de modélisation et synthèse contrôle", "Synthèse", f"Modéliser une situation géométrique ou concrète et traiter un problème complet sur « {topic} ».", "controle", "bac_problem", ["plot", "variation"]),
        ]
    return [
        {
            "id": f"sug-{idx}",
            "title": title,
            "category": cat,
            "summary": summary,
            "difficulty_badge": badge,
            "discipline": discipline,
            "level": level,
            "exercise_format": fmt,
            "visual_types": vis,
            "topic_prompt": f"{title} ({topic}) : {summary}",
            "is_custom": False,
        }
        for idx, (title, cat, summary, badge, fmt, vis) in enumerate(raw_items, start=1)
    ]


def _normalize_suggestions(
    raw_items: Any,
    *,
    default_discipline: str,
    default_level: str,
) -> list[dict[str, Any]]:
    if not isinstance(raw_items, list):
        return []
    out: list[dict[str, Any]] = []
    seen_titles: set[str] = set()
    for idx, item in enumerate(raw_items[:24], start=1):
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "").strip()[:140]
        if not title:
            continue
        key = re.sub(r"\s+", " ", title.casefold())
        if key in seen_titles:
            continue
        seen_titles.add(key)

        category = str(item.get("category") or "Compétence clé").strip()[:60]
        summary = str(item.get("summary") or "").strip()[:280]
        badge = str(item.get("difficulty_badge") or "classique").strip().lower()
        if badge not in VALID_DIFFICULTY_BADGES:
            badge = "classique"
        disc = str(item.get("discipline") or default_discipline).strip().lower()
        if disc not in VALID_DISCIPLINES:
            disc = default_discipline
        lvl = str(item.get("level") or default_level).strip().lower()
        if lvl not in VALID_LEVELS:
            lvl = default_level
        fmt = str(item.get("exercise_format") or "guided_steps").strip().lower()
        if fmt not in VALID_FORMATS:
            fmt = "guided_steps"
        raw_vis = item.get("visual_types")
        vis = (
            [str(v).strip() for v in raw_vis if str(v).strip() in VALID_VISUAL_TYPES][:3]
            if isinstance(raw_vis, list)
            else []
        )
        if not vis:
            vis = list(DISCIPLINE_META.get(disc, DISCIPLINE_META["math"])["default_visuals"][:1])
        prompt = str(item.get("topic_prompt") or f"{title} : {summary}").strip()[:800]

        out.append(
            {
                "id": str(item.get("id") or f"sug-{idx}")[:32],
                "title": title,
                "category": category,
                "summary": summary or title,
                "difficulty_badge": badge,
                "discipline": disc,
                "level": lvl,
                "exercise_format": fmt,
                "visual_types": vis,
                "topic_prompt": prompt,
                "is_custom": bool(item.get("is_custom")),
            }
        )
    return out[:24]


def _read_saved_suggestions_blob(theme: Theme) -> tuple[str, list[dict[str, Any]], str | None, str | None]:
    blob = theme.stem_suggestions_json
    if not isinstance(blob, dict):
        return (NEON_SUGGESTIONS_MODEL, [], None, None)
    raw_list = blob.get("suggestions")
    items = [dict(x) for x in raw_list if isinstance(x, dict)] if isinstance(raw_list, list) else []
    model_id = str(blob.get("model_id") or NEON_SUGGESTIONS_MODEL)
    disc = str(blob.get("discipline") or "") or None
    lvl = str(blob.get("level") or "") or None
    return (model_id, items, disc, lvl)


def _persist_suggestions_blob(
    db: Session,
    theme: Theme,
    *,
    model_id: str,
    discipline: str,
    level: str,
    suggestions: list[dict[str, Any]],
) -> None:
    theme.stem_suggestions_json = {
        "model_id": model_id,
        "discipline": discipline,
        "level": level,
        "updated_at": utc_now().isoformat(),
        "suggestions": suggestions,
    }
    theme.updated_at = utc_now()
    db.commit()
    db.refresh(theme)


def _merge_custom_with_generated(
    existing_items: list[dict[str, Any]],
    generated_items: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    custom_items = [item for item in existing_items if item.get("is_custom")]
    seen = {str(item.get("title") or "").strip().casefold() for item in custom_items}
    merged = list(custom_items)
    for item in generated_items:
        key = str(item.get("title") or "").strip().casefold()
        if key and key not in seen:
            merged.append(item)
            seen.add(key)
    return merged[:24]


async def suggest_stem_exercises_for_theme(
    db: Session,
    settings: FlashbackSettingsAdapter,
    vertex: VertexGenAiAdapter,
    *,
    user_id: str,
    theme_id: str,
    discipline: str = "math",
    level: str = "seconde",
    force_refresh: bool = False,
    difficulty_level: int = 5,
) -> dict[str, Any]:
    """Propose 8 à 12 pistes d'exercices via Gemini 4 Neon avec sauvegarde automatique en base."""
    clean_disc = discipline if discipline in VALID_DISCIPLINES else "math"
    clean_level = level if level in VALID_LEVELS else "seconde"

    theme = db.scalar(select(Theme).where(Theme.id == theme_id, Theme.user_id == user_id))
    if not theme:
        raise ValueError("Thème introuvable.")

    saved_model, saved_items, saved_disc, saved_lvl = _read_saved_suggestions_blob(theme)
    if (
        not force_refresh
        and saved_items
        and (saved_disc in (None, clean_disc))
        and (saved_lvl in (None, clean_level))
    ):
        return {
            "theme_id": theme_id,
            "model_id": saved_model,
            "suggestions": saved_items,
            "cached": True,
        }

    bundle = compile_theme_context_bundle(
        db,
        user_id=user_id,
        theme_id=theme_id,
        settings=settings,
        focus_query="",
    )
    course_context = (getattr(bundle, "context_markdown", "") or "").strip()

    is_demo_only = vertex is None or (
        settings.demo_mode and getattr(vertex, "_sdk_client", None) is None
    )
    if is_demo_only or not course_context:
        generated = _fallback_suggestions(clean_disc, clean_level, theme.title)
        merged = _merge_custom_with_generated(saved_items, generated)
        model_id = "demo-neon-suggestions" if is_demo_only else "fallback-empty-course"
        _persist_suggestions_blob(
            db, theme, model_id=model_id, discipline=clean_disc, level=clean_level, suggestions=merged
        )
        return {
            "theme_id": theme_id,
            "model_id": model_id,
            "suggestions": merged,
            "cached": False,
        }

    disc_meta = DISCIPLINE_META[clean_disc]
    visual_rule = (
        "  * `visual_types`: 1 à 2 moteurs choisis UNIQUEMENT parmi [\"plot\",\"variation\",\"interval\",\"geometry\",\"geo3d\",\"graph\",\"stats\",\"mechanics\",\"circuit\",\"optics\"]\n"
        if disc_meta["visual_required"]
        else "  * `visual_types`: liste de 0 à 2 moteurs parmi [\"plot\",\"variation\",\"interval\",\"geometry\",\"geo3d\",\"graph\",\"stats\",\"mechanics\",\"circuit\",\"optics\"] ([] si purement textuel)\n"
    )
    sys_prompt = (
        f"Tu es un {disc_meta['professor_role']} concevant une banque variée d'exercices d'entraînement "
        "exactement alignée sur le cours de l'élève.\n"
        "À partir des extraits du cours fournis, propose EXACTEMENT 10 idées d'exercices "
        "très variées couvrant TOUTES les compétences, méthodes, notions et pièges du cours "
        "(du plus simple échauffement jusqu'au problème de synthèse type contrôle/bac).\n"
        "RÈGLES STRICTES :\n"
        "- Réponds UNIQUEMENT en JSON valide : {\"suggestions\": [...]}.\n"
        "- Chaque élément DOIT contenir :\n"
        "  * `id`: \"sug-1\" .. \"sug-10\"\n"
        "  * `title`: titre court, précis et parlant\n"
        f"  * `category`: étiquette courte de compétence (ex. {disc_meta['categories_hint']})\n"
        "  * `summary`: description concrète en 1 phrase de ce que l'élève va pratiquer\n"
        "  * `difficulty_badge`: \"echauffement\" | \"classique\" | \"approfondissement\" | \"controle\"\n"
        f"  * `discipline`: \"{clean_disc}\"\n"
        f"  * `level`: \"{clean_level}\"\n"
        "  * `exercise_format`: \"application\" | \"guided_steps\" | \"bac_problem\" | \"challenge\"\n"
        f"{visual_rule}"
        "  * `topic_prompt`: consigne précise et autonome prête à générer un exercice complet\n"
        "- Assure une grande diversité : ne propose pas 2 exercices redondants.\n"
    )
    user_msg = (
        f"Thème : {theme.title}\n"
        f"Discipline : {disc_meta['label']} (`{clean_disc}`) | Niveau visé : {clean_level} | Difficulté cible : {max(1, min(10, int(difficulty_level)))}/10\n\n"
        f"CONTENU DU COURS :\n{course_context[:24_000]}"
    )

    neon_route = ModelRouteDecision(
        model_id=NEON_SUGGESTIONS_MODEL,
        thinking_budget=1_024,
        temperature=0.45,
        max_output_tokens=6_144,
        use_explicit_context_cache=False,
        rationale="Propositions larges d'exercices STEM tirées du cours via Gemini 4 Neon.",
    )
    req = GenerationRequest(
        prompt=user_msg,
        system_instruction=sys_prompt,
        response_mime_type="application/json",
    )
    resp = await asyncio.to_thread(vertex.generate_text, req, neon_route)
    parsed = parse_llm_json_object(resp.text) or {}
    generated = _normalize_suggestions(
        parsed.get("suggestions"),
        default_discipline=clean_disc,
        default_level=clean_level,
    )
    if len(generated) < 6:
        fallback = _fallback_suggestions(clean_disc, clean_level, theme.title)
        seen = {s["title"].casefold() for s in generated}
        for item in fallback:
            if item["title"].casefold() not in seen:
                generated.append(item)
                seen.add(item["title"].casefold())
            if len(generated) >= 8:
                break

    merged = _merge_custom_with_generated(saved_items, generated)
    model_id = resp.model_id or NEON_SUGGESTIONS_MODEL
    _persist_suggestions_blob(
        db, theme, model_id=model_id, discipline=clean_disc, level=clean_level, suggestions=merged
    )
    return {
        "theme_id": theme_id,
        "model_id": model_id,
        "suggestions": merged,
        "cached": False,
    }


def add_custom_stem_suggestion(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    description: str,
    title: str = "",
    category: str = "Perso",
    difficulty_badge: str = "classique",
    discipline: str = "math",
    level: str = "seconde",
    exercise_format: str = "guided_steps",
    visual_types: list[str] | None = None,
) -> dict[str, Any]:
    """Ajoute une idée d'exercice manuelle persistée dans `fb_themes.stem_suggestions_json`."""
    theme = db.scalar(select(Theme).where(Theme.id == theme_id, Theme.user_id == user_id))
    if not theme:
        raise ValueError("Thème introuvable.")

    clean_desc = description.strip()[:800]
    if not clean_desc:
        raise ValueError("La description de l'exercice est requise.")

    clean_disc = discipline if discipline in VALID_DISCIPLINES else "math"
    clean_level = level if level in VALID_LEVELS else "seconde"
    clean_fmt = exercise_format if exercise_format in VALID_FORMATS else "guided_steps"
    clean_badge = difficulty_badge if difficulty_badge in VALID_DIFFICULTY_BADGES else "classique"
    clean_vis = [v for v in (visual_types or []) if v in VALID_VISUAL_TYPES][:3]
    if not clean_vis and DISCIPLINE_META[clean_disc]["visual_required"]:
        clean_vis = list(DISCIPLINE_META[clean_disc]["default_visuals"][:1])

    clean_title = title.strip()[:140]
    if not clean_title:
        clean_title = (clean_desc[:72].rstrip(" .,;:") + ("…" if len(clean_desc) > 72 else ""))

    saved_model, saved_items, saved_disc, saved_lvl = _read_saved_suggestions_blob(theme)
    new_item = {
        "id": f"custom-{uuid.uuid4().hex[:8]}",
        "title": clean_title,
        "category": (category.strip() or "Perso")[:60],
        "summary": clean_desc[:280],
        "difficulty_badge": clean_badge,
        "discipline": clean_disc,
        "level": clean_level,
        "exercise_format": clean_fmt,
        "visual_types": clean_vis,
        "topic_prompt": clean_desc,
        "is_custom": True,
    }
    updated = [new_item, *saved_items][:24]
    _persist_suggestions_blob(
        db,
        theme,
        model_id=saved_model,
        discipline=saved_disc or clean_disc,
        level=saved_lvl or clean_level,
        suggestions=updated,
    )
    return {
        "theme_id": theme_id,
        "model_id": saved_model,
        "suggestions": updated,
        "cached": True,
    }


def delete_stem_suggestion(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    suggestion_id: str,
) -> dict[str, Any]:
    """Supprime une proposition (manuelle ou auto) de la liste sauvée d'un thème."""
    theme = db.scalar(select(Theme).where(Theme.id == theme_id, Theme.user_id == user_id))
    if not theme:
        raise ValueError("Thème introuvable.")

    saved_model, saved_items, saved_disc, saved_lvl = _read_saved_suggestions_blob(theme)
    updated = [item for item in saved_items if str(item.get("id")) != suggestion_id]
    _persist_suggestions_blob(
        db,
        theme,
        model_id=saved_model,
        discipline=saved_disc or "math",
        level=saved_lvl or "seconde",
        suggestions=updated,
    )
    return {
        "theme_id": theme_id,
        "model_id": saved_model,
        "suggestions": updated,
        "cached": True,
    }


async def generate_stem_exercise_variant(
    db: Session,
    settings: FlashbackSettingsAdapter,
    vertex: VertexGenAiAdapter | None,
    *,
    user_id: str,
    session_id: str,
    difficulty_level: int = 5,
) -> StemExerciseSession:
    """Régénère une variante isomorphe d'un exercice existant : même principe, nouvelles valeurs."""
    source = db.scalar(
        select(StemExerciseSession).where(
            StemExerciseSession.id == session_id,
            StemExerciseSession.user_id == user_id,
        )
    )
    if not source:
        raise ValueError("Exercice introuvable.")

    clean_disc = source.discipline if source.discipline in VALID_DISCIPLINES else "math"
    disc_meta = DISCIPLINE_META[clean_disc]
    clean_level = source.level if source.level in VALID_LEVELS else "seconde"
    clean_fmt = source.exercise_format if source.exercise_format in VALID_FORMATS else "guided_steps"
    clean_vis = [v for v in (source.visual_types_json or []) if v in VALID_VISUAL_TYPES][:4]

    source_questions_brief = "\n".join(
        f"- Q{i} ({q.get('question_type', 'open')}, {q.get('points', 4)} pts): {str(q.get('prompt_markdown') or '')[:320]}"
        for i, q in enumerate(source.questions_json or [], start=1)
    )

    model_id = "demo-stem-variant"
    is_demo_only = vertex is None or (
        settings.demo_mode and getattr(vertex, "_sdk_client", None) is None
    )
    if is_demo_only:
        payload = _demo_exercise_payload(clean_disc, clean_level, clean_fmt, clean_vis, source.topic_prompt)
        base_title = re.sub(r"^(?:Variante\s*[—–-]\s*)+", "", source.title or payload["title"]).strip()
        payload["title"] = f"Variante — {base_title or payload['title']}"[:240]
    else:
        vis_list = ", ".join(f"`clair-{v}`" for v in clean_vis)
        visual_instruction = (
            f"- Recrée le(s) même(s) type(s) de schéma(s) vectoriel(s) parmi {vis_list} avec les NOUVELLES valeurs "
            "(JSON valide dans ```clair-... ). Pour `clair-plot`, utilise `points` (spline monotone passant EXACTEMENT par chaque point) "
            "ou vérifie que chaque point satisfait exactement `y = f(x)`.\n"
            if clean_vis
            else "- Conserve la même structure documentaire/textuelle sans imposer de schéma.\n"
        )
        sys_prompt = (
            f"Tu es un {disc_meta['professor_role']} expert en entraînement par variantes isomorphes.\n"
            f"{build_difficulty_10_directive(difficulty_level)}\n"
            "On te donne un exercice déjà travaillé par l'élève. TA MISSION :\n"
            "1. CONSERVE EXACTEMENT le même principe pédagogique, la même compétence travaillée, "
            "la même structure et le même nombre/type de questions.\n"
            "2. CHANGE SYSTÉMATIQUEMENT TOUTES les valeurs numériques, coefficients, fonctions, coordonnées, "
            "bornes d'intervalles, paramètres physiques/expérimentaux, phrases/exemples et résultats attendus. "
            "Ne réutilise JAMAIS les valeurs numériques exactes de l'exercice d'origine.\n"
            "3. Vérifie que tes nouvelles valeurs produisent des calculs propres, cohérents et exacts.\n"
            f"{visual_instruction}"
            f"{CLAIR_PLOT_STRICT_RULES}"
            "- Chaque question DOIT avoir 3 indices graduels `hints` et un corrigé détaillé `solution_markdown`, total = 20 points.\n"
            "- Utilise du LaTeX pur (`$...$`, `$$...$$`, `\\infty`, `\\le`, `\\ge`) — JAMAIS d'entités HTML.\n"
            f"{TRIPLE_VERIFICATION_GENERATION_RULE}\n"
            "Réponds UNIQUEMENT par un objet JSON strict :\n"
            '{"title":"...","statement_markdown":"...","questions":[{"id":"q1","prompt_markdown":"...","question_type":"numeric|mcq|open","choices":[],"expected_answer":"...","accepted_answers":["..."],"expected_numeric":4.9,"unit":"","tolerance_pct":2.0,"hints":["...","...","..."],"solution_markdown":"...","verification_notes":"Méthode 1 : ... | Méthode 2 : ...","points":5}]}\n'
        )
        user_msg = (
            f"EXERCICE D'ORIGINE À RÉGÉNÉRER AVEC DE NOUVELLES VALEURS :\n"
            f"Titre : {source.title}\n"
            f"Discipline : {disc_meta['label']} | Niveau : {clean_level} | Format : {clean_fmt}\n\n"
            f"Énoncé d'origine :\n{(source.statement_markdown or '')[:6000]}\n\n"
            f"Questions d'origine :\n{source_questions_brief[:4000]}"
        )
        route = build_high_reasoning_exercise_route(
            settings,
            difficulty_level=difficulty_level,
            rationale="Variante isomorphe d'exercice en réflexion HIGH avec triple vérification.",
        )
        req = GenerationRequest(
            prompt=user_msg,
            system_instruction=sys_prompt,
            response_mime_type="application/json",
        )
        resp = await asyncio.to_thread(vertex.generate_text, req, route)
        model_id = resp.model_id or route.model_id or "vertex-stem-variant"
        parsed = parse_llm_json_object(resp.text)
        if not parsed or not parsed.get("questions"):
            payload = _demo_exercise_payload(clean_disc, clean_level, clean_fmt, clean_vis, source.topic_prompt)
            payload["title"] = f"Variante — {source.title}"[:240]
        else:
            payload = parsed

    questions = _normalize_questions(payload.get("questions"))
    if not questions:
        fallback = _demo_exercise_payload(clean_disc, clean_level, clean_fmt, clean_vis, source.topic_prompt)
        questions = _normalize_questions(fallback["questions"])
        payload["statement_markdown"] = payload.get("statement_markdown") or fallback["statement_markdown"]
        payload["title"] = payload.get("title") or f"Variante — {source.title}"

    new_session = StemExerciseSession(
        user_id=user_id,
        theme_id=source.theme_id,
        discipline=clean_disc,
        level=clean_level,
        exercise_format=clean_fmt,
        visual_types_json=clean_vis,
        title=str(payload.get("title") or f"Variante — {source.title}")[:240],
        topic_prompt=(source.topic_prompt or f"[Variante] {source.title}")[:1000],
        statement_markdown=str(payload.get("statement_markdown") or ""),
        questions_json=questions,
        student_answers_json={},
        revealed_hints_json={},
        grading_json=None,
        score_20=None,
        status="in_progress",
        source_origin=source.source_origin or "studio",
        model_id=model_id[:120],
    )
    db.add(new_session)
    db.commit()
    db.refresh(new_session)
    return new_session
