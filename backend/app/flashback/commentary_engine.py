"""Moteur métier du Mode Commentaire de Documents (sujets, dossier hybride, dialogue socratique, bilan /20, pont FSRS)."""

from __future__ import annotations

import re
import shutil
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import (
    AiProviderError,
    AiTaskKind,
    DifficultyTier,
    GenerationRequest,
    ModelRouteDecision,
    ModelRouter,
    SubjectDomainHint,
    VertexGenAiAdapter,
)
from app.flashback.commentary_prompts import (
    build_commentary_image_prompt,
    build_dossier_generation_prompt,
    build_final_evaluation_prompt,
    build_gap_flashcards_prompt,
    build_socratic_reply_prompt,
    build_topics_proposal_prompt,
    extract_json_list,
    extract_json_object,
    get_difficulty_preset,
    normalize_commentary_exercise_mode,
    sanitize_documents_and_questions,
    sanitize_final_evaluation,
    sanitize_gap_flashcards,
    sanitize_socratic_reply,
    sanitize_topic_suggestions,
)
from app.flashback.config import AppSettings
from app.flashback.context_bundle import compile_theme_context_bundle
from app.flashback.models import Subject, Theme, UserProfile, new_uuid_str, utc_now
from app.flashback.models_learning import CommentarySession, Flashcard, FlashcardSet
from app.flashback.vault import VaultAccessDeniedError, validate_safe_user_id
from app.flashback.workshop_coverage import (
    build_balanced_overview_context,
    collect_theme_content_segments,
)

_DOC_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,32}$")
_MIME_TO_EXT = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/webp": ".webp",
    "image/png": ".png",
}


def _is_offline_demo_vertex(settings: AppSettings, vertex: Any) -> bool:
    return (
        settings.demo_mode
        and isinstance(vertex, VertexGenAiAdapter)
        and getattr(vertex, "_sdk_client", None) is None
    )


def _difficulty_tier_for_level(level: int) -> DifficultyTier:
    if level <= 2:
        return DifficultyTier.EASY
    if level == 3:
        return DifficultyTier.MEDIUM
    return DifficultyTier.HARD


def _load_theme_overview_context(
    db: Session,
    *,
    settings: AppSettings,
    user_id: str,
    theme_id: str,
) -> tuple[Subject, Theme, str, str]:
    """Charge le thème, sa matière, la langue de l'élève et un contexte équilibré du cours."""
    theme = db.execute(
        select(Theme).where(
            Theme.id == theme_id,
            Theme.user_id == user_id,
            Theme.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if theme is None:
        raise ValueError("Thème introuvable ou non autorisé.")

    subject = db.execute(
        select(Subject).where(
            Subject.id == theme.subject_id,
            Subject.user_id == user_id,
            Subject.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if subject is None:
        raise ValueError("Matière introuvable pour ce thème.")

    profile = db.execute(
        select(UserProfile).where(UserProfile.user_id == user_id)
    ).scalar_one_or_none()
    language = (
        (profile.native_language if profile and profile.native_language else None)
        or theme.native_language
        or "fr"
    )

    bundle = compile_theme_context_bundle(
        db,
        user_id=user_id,
        theme_id=theme_id,
        settings=settings,
    )
    segments = collect_theme_content_segments(
        db,
        user_id=user_id,
        theme_id=theme_id,
        anchors_by_code=bundle.anchors_by_code,
    )
    overview = build_balanced_overview_context(
        segments,
        fallback_context=bundle.context_markdown
        or f"Matière : {subject.name}. Thème : {theme.title}.",
        max_chars=18_000,
    )
    if not overview.strip():
        overview = f"Matière : {subject.name}\nThème : {theme.title}"
    return subject, theme, language, overview


def user_scoped_commentary_path(
    settings: AppSettings,
    user_id: str,
    rel_path: str,
) -> Path | None:
    """Résout un chemin dérivé en refusant toute traversée hors du répertoire de l'utilisateur."""
    try:
        safe_uid = validate_safe_user_id(user_id)
    except VaultAccessDeniedError:
        return None
    if not rel_path or rel_path.startswith(("/", "\\")) or ".." in rel_path:
        return None
    if not rel_path.startswith(f"{safe_uid}/"):
        return None
    derived_root = settings.derived_storage_dir.resolve()
    user_root = (derived_root / safe_uid).resolve()
    if not user_root.is_relative_to(derived_root):
        return None
    candidate = (derived_root / rel_path).resolve()
    return candidate if candidate.is_relative_to(user_root) and candidate != user_root else None


def _save_commentary_image(
    *,
    settings: AppSettings,
    user_id: str,
    session_id: str,
    doc_id: str,
    image_bytes: bytes,
    mime_type: str,
) -> str:
    if not _DOC_ID_RE.match(doc_id):
        raise ValueError("Identifiant de document invalide pour le stockage image.")
    safe_uid = validate_safe_user_id(user_id)
    ext = _MIME_TO_EXT.get(mime_type.lower(), ".png")
    rel_path = f"{safe_uid}/commentary/{session_id}/{doc_id}{ext}"
    target = user_scoped_commentary_path(settings, safe_uid, rel_path)
    if target is None:
        raise ValueError("Chemin de stockage image hors périmètre utilisateur.")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(image_bytes)
    return rel_path


def _summarize_documents_for_prompt(documents: list[dict[str, Any]]) -> str:
    blocks: list[str] = []
    for doc in documents:
        doc_id = doc.get("doc_id", "doc")
        title = doc.get("title", "")
        doc_type = doc.get("doc_type", "text")
        lines = [f"### {doc_id} ({doc_type}) — {title}"]
        if doc.get("source_credit"):
            lines.append(f"Source : {doc['source_credit']}")
        if doc_type == "text":
            lines.append(str(doc.get("content_markdown") or ""))
        elif doc_type == "chart" and isinstance(doc.get("chart_spec"), dict):
            spec = doc["chart_spec"]
            lines.append(
                f"Graphique {spec.get('chart_type')} : {spec.get('title')} "
                f"(x={spec.get('x_label')} {spec.get('x_unit', '')}, y={spec.get('y_label')} {spec.get('y_unit', '')})"
            )
            for s in spec.get("series", []):
                pts = ", ".join(f"({p.get('x')}, {p.get('y')})" for p in s.get("points", [])[:25])
                lines.append(f"- Série {s.get('name')}: {pts}")
        elif doc_type == "table" and isinstance(doc.get("table_data"), dict):
            td = doc["table_data"]
            lines.append(" | ".join(str(h) for h in td.get("headers", [])))
            for row in td.get("rows", [])[:15]:
                lines.append(" | ".join(str(c) for c in row))
        elif doc_type == "image":
            lines.append(f"Image : {doc.get('image_alt') or doc.get('image_prompt') or title}")
        blocks.append("\n".join(lines))
    return "\n\n".join(blocks)


def serialize_commentary_document(
    session_id: str,
    doc: dict[str, Any],
) -> dict[str, Any]:
    """Sérialise un document côté client sans jamais exposer de chemin disque."""
    doc_id = str(doc.get("doc_id") or "")
    has_img = bool(doc.get("image_storage_path"))
    return {
        "doc_id": doc_id,
        "doc_type": str(doc.get("doc_type") or "text"),
        "title": str(doc.get("title") or ""),
        "subtitle": str(doc.get("subtitle") or ""),
        "source_credit": str(doc.get("source_credit") or ""),
        "content_markdown": str(doc.get("content_markdown") or ""),
        "show_line_numbers": bool(doc.get("show_line_numbers", False)),
        "chart_spec": doc.get("chart_spec"),
        "table_data": doc.get("table_data"),
        "image_alt": str(doc.get("image_alt") or ""),
        "image_url": (
            f"/api/flashback/commentary/sessions/{session_id}/documents/{doc_id}/image"
            if has_img
            else None
        ),
        "image_error": doc.get("image_error"),
    }


def serialize_commentary_session(
    session: CommentarySession,
    *,
    include_details: bool = True,
) -> dict[str, Any]:
    """Sérialise une session de commentaire pour le frontend."""
    preset = get_difficulty_preset(session.difficulty_level)
    turns_map = session.turns_json if isinstance(session.turns_json, dict) else {}
    questions_raw = list(session.questions_json or [])

    answered_count = sum(
        1
        for q in questions_raw
        if any(t.get("role") == "user" for t in turns_map.get(str(q.get("id")), []))
    )

    docs_raw = list(session.documents_json or [])
    detected_mode = normalize_commentary_exercise_mode(
        docs_raw[0].get("exercise_mode") if docs_raw and isinstance(docs_raw[0], dict) else None
    )

    summary: dict[str, Any] = {
        "id": session.id,
        "theme_id": session.theme_id,
        "subject_title": session.subject_title,
        "exercise_mode": detected_mode,
        "difficulty_level": session.difficulty_level,
        "difficulty_label": preset.label,
        "posture_key": preset.posture_key,
        "doc_count": session.doc_count,
        "question_count": session.question_count,
        "answered_count": answered_count,
        "status": session.status,
        "score_on_20": session.score_on_20,
        "score_pct": session.score_pct,
        "created_at": session.created_at.isoformat(),
        "updated_at": session.updated_at.isoformat(),
    }
    if not include_details:
        return summary

    docs = [
        serialize_commentary_document(session.id, d)
        for d in list(session.documents_json or [])
        if isinstance(d, dict)
    ]
    summary["documents"] = docs
    summary["questions"] = questions_raw
    summary["turns_by_question"] = turns_map
    summary["evaluation"] = session.evaluation_json
    return summary


def _demo_topics_list(theme_title: str, exclude_titles: list[str]) -> list[dict[str, Any]]:
    candidates = [
        {
            "title": f"Poème et métamorphose — Variation sur {theme_title}",
            "angle": "Étudier les procédés stylistiques, le rythme et la progression des images.",
            "discipline_tag": "Commentaire composé",
            "suggested_media": ["text", "image"],
            "why_relevant": "Mobilise la méthodologie d'analyse textuelle du thème.",
        },
        {
            "title": f"Évolution temporelle et seuil critique ({theme_title})",
            "angle": "Identifier les régimes, taux de variation et points d'inflexion sur courbe.",
            "discipline_tag": "Analyse de courbe",
            "suggested_media": ["chart", "table"],
            "why_relevant": "Applique les critères quantitatifs du cours à un jeu de données inédit.",
        },
        {
            "title": f"Étude comparée de deux extraits fondateurs — {theme_title}",
            "angle": "Confronter deux visions complémentaires et dégager une problématique.",
            "discipline_tag": "Synthèse",
            "suggested_media": ["text", "table"],
            "why_relevant": "Entraîne à la confrontation rigoureuse de documents.",
        },
        {
            "title": f"Lecture iconographique et symbolique — {theme_title}",
            "angle": "Décrypter la composition, les contrastes et le message implicite.",
            "discipline_tag": "Iconographie",
            "suggested_media": ["image", "text"],
            "why_relevant": "Relie l'observation visuelle fine aux concepts étudiés.",
        },
        {
            "title": f"Modèle vs mesure expérimentale — {theme_title}",
            "angle": "Expliquer les écarts entre prévision théorique et observations chiffrées.",
            "discipline_tag": "Méthode scientifique",
            "suggested_media": ["chart", "text"],
            "why_relevant": "Développe l'esprit critique sur la validité d'un modèle.",
        },
        {
            "title": f"Extrait rhétorique et stratégie d'argumentation ({theme_title})",
            "angle": "Analyser l'énonciation, la thèse implicite et les connecteurs logiques.",
            "discipline_tag": "Argumentation",
            "suggested_media": ["text"],
            "why_relevant": "Vérifie la maîtrise de l'analyse argumentative.",
        },
        {
            "title": f"Tableau comparatif multi-variables — {theme_title}",
            "angle": "Hiérarchiser les facteurs explicatifs et repérer les corrélations.",
            "discipline_tag": "Données",
            "suggested_media": ["table", "chart"],
            "why_relevant": "Exerce la lecture rapide et la justification chiffrée.",
        },
        {
            "title": f"Rupture et continuité historique — {theme_title}",
            "angle": "Replacer le document dans son contexte et en mesurer la portée.",
            "discipline_tag": "Histoire des idées",
            "suggested_media": ["text", "image"],
            "why_relevant": "Consolide la mise en contexte et la critique interne.",
        },
        {
            "title": f"Cas limite et paradoxe applicatif — {theme_title}",
            "angle": "Tester les hypothèses du cours face à une situation atypique.",
            "discipline_tag": "Problématisation",
            "suggested_media": ["chart", "text"],
            "why_relevant": "Renforce la rigueur des conditions d'application.",
        },
        {
            "title": f"Dossier transversal complet — {theme_title}",
            "angle": "Croiser texte théorique, série chiffrée et illustration.",
            "discipline_tag": "Dossier mixte",
            "suggested_media": ["text", "chart", "table"],
            "why_relevant": "Prépare aux épreuves de synthèse multi-documents.",
        },
    ]
    return sanitize_topic_suggestions(candidates, exclude_titles=exclude_titles)


def _demo_dossier_payload(
    *,
    subject_title: str,
    doc_count: int,
    question_count: int,
) -> dict[str, Any]:
    docs: list[dict[str, Any]] = [
        {
            "doc_type": "text",
            "title": f"Texte d'application — {subject_title}",
            "subtitle": "Extrait inédit pour commentaire guidé",
            "source_credit": "Corpus d'entraînement Flashback",
            "show_line_numbers": True,
            "content_markdown": (
                "Sous le ciel d'ardoise où dérivent les phares,\n"
                "L'esprit mesure l'ombre à l'aune du matin ;\n"
                "Chaque courbe brisée inscrit dans le lointain\n"
                "La lente architecture où dorment nos mémoires."
            ),
        },
        {
            "doc_type": "chart",
            "title": "Évolution comparée des indicateurs observés",
            "subtitle": "Mesure sur 6 paliers successifs",
            "source_credit": "Série d'observation synthétique",
            "chart_spec": {
                "chart_type": "line",
                "title": "Dynamique d'évolution selon le palier",
                "x_label": "Temps",
                "y_label": "Intensité",
                "x_unit": "h",
                "y_unit": "u.a.",
                "series": [
                    {
                        "name": "Régime observé",
                        "color_token": "cobalt",
                        "points": [
                            {"x": 0, "y": 12},
                            {"x": 2, "y": 24},
                            {"x": 4, "y": 46},
                            {"x": 6, "y": 58},
                            {"x": 8, "y": 63},
                        ],
                    },
                    {
                        "name": "Référence théorique",
                        "color_token": "coral",
                        "points": [
                            {"x": 0, "y": 10},
                            {"x": 2, "y": 22},
                            {"x": 4, "y": 38},
                            {"x": 6, "y": 52},
                            {"x": 8, "y": 65},
                        ],
                    },
                ],
                "annotations": [{"x": 4, "y": 46, "label": "Point d'inflexion"}],
            },
        },
        {
            "doc_type": "table",
            "title": "Synthèse comparative des paramètres",
            "subtitle": "Relevé structuré",
            "source_credit": "Annexe statistique",
            "table_data": {
                "headers": ["Phase", "Tendance", "Facteur dominant"],
                "rows": [
                    ["Initiale (0–2 h)", "Croissance modérée (+12 u.a.)", "Amorçage"],
                    ["Intermédiaire (2–6 h)", "Accélération (+34 u.a.)", "Effet cumulatif"],
                    ["Stabilisation (6–8 h)", "Ralentissement (+5 u.a.)", "Saturation"],
                ],
            },
        },
    ][:doc_count]

    questions: list[dict[str, Any]] = []
    for idx in range(1, question_count + 1):
        doc_ref = f"doc_{min(idx, len(docs))}"
        questions.append(
            {
                "prompt_markdown": (
                    f"Question {idx} : Analyse les éléments marquants du Document {min(idx, len(docs))} en t'appuyant sur "
                    "des citations ou valeurs précises et relie-les aux notions du thème."
                ),
                "target_doc_ids": [doc_ref],
                "expected_points": [
                    "Identification claire de la thèse ou de la tendance principale",
                    "Citation exacte (vers, chiffre ou ligne du document)",
                    "Interprétation à l'aide du cours",
                ],
                "hint_ladder": [
                    "Commence par nommer l'élément précis que tu observes dans le document.",
                    "Relie cet indice à une notion ou méthode vue dans le cours.",
                ],
                "model_answer_markdown": (
                    "Une réponse rigoureuse décrit d'abord l'observation précise (citation exacte ou valeur chiffrée), "
                    "puis explique sa portée à l'aide des notions clés du thème."
                ),
            }
        )
    return {"documents": docs, "questions": questions}


def propose_commentary_topics(
    db: Session,
    *,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
    user_id: str,
    theme_id: str,
    focus_prompt: str = "",
    exclude_titles: list[str] | None = None,
    exercise_mode: str = "corpus_commentary",
) -> dict[str, Any]:
    """Propose 10 sujets pertinents (Prof Agrégé) via Gemini 4 Neon pour le thème actif."""
    resolved_mode = normalize_commentary_exercise_mode(exercise_mode)
    subject, theme, language, overview = _load_theme_overview_context(
        db, settings=settings, user_id=user_id, theme_id=theme_id
    )
    excluded = [t for t in (exclude_titles or []) if t.strip()]

    if _is_offline_demo_vertex(settings, vertex):
        topics = _demo_topics_list(theme.title, excluded)
        return {"topics": topics, "model_used": "demo", "exercise_mode": resolved_mode}

    prompt = build_topics_proposal_prompt(
        subject_name=subject.name,
        theme_title=theme.title,
        course_context=overview,
        focus_prompt=focus_prompt,
        exclude_titles=excluded,
        language=language,
        exercise_mode=resolved_mode,
    )
    neon_model = getattr(settings, "standard_flash_model", "google/gemini-4-neon") or "google/gemini-4-neon"
    route = ModelRouteDecision(
        model_id=neon_model,
        thinking_budget=1_024,
        temperature=0.45,
        max_output_tokens=6_144,
        use_explicit_context_cache=False,
        rationale="Propositions de sujets Prof Agrégé via Gemini 4 Neon.",
    )
    res = vertex.generate_text(
        GenerationRequest(
            prompt=prompt,
            system_instruction="Tu réponds uniquement en JSON valide sans texte parasite.",
            response_mime_type="application/json",
            timeout_seconds=settings.llm_timeout_seconds,
        ),
        route,
    )
    parsed_list = extract_json_list(res.text)
    if not parsed_list:
        raise AiProviderError(
            "Le modèle n'a pas renvoyé une liste valide de sujets.",
            provider="vertex_ai",
            operation="propose_commentary_topics",
        )
    topics = sanitize_topic_suggestions(parsed_list, exclude_titles=excluded)
    if not topics:
        raise AiProviderError(
            "Aucun sujet exploitable n'a pu être extrait.",
            provider="vertex_ai",
            operation="propose_commentary_topics",
        )
    return {"topics": topics, "model_used": res.model_id, "exercise_mode": resolved_mode}


def create_commentary_session(
    db: Session,
    *,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
    user_id: str,
    theme_id: str,
    subject_title: str,
    subject_angle: str = "",
    difficulty_level: int = 3,
    doc_count: int | None = None,
    question_count: int | None = None,
    preferred_media: list[str] | None = None,
    exercise_mode: str = "corpus_commentary",
) -> dict[str, Any]:
    """Génère le dossier documentaire hybride + Y questions et persiste la session."""
    resolved_mode = normalize_commentary_exercise_mode(exercise_mode)
    preset = get_difficulty_preset(difficulty_level)
    if doc_count is not None:
        resolved_docs = max(1, min(3, doc_count))
    elif resolved_mode == "corpus_commentary":
        resolved_docs = max(2, min(3, preset.default_docs))
    else:
        resolved_docs = 1
    if question_count is not None:
        resolved_questions = max(1, min(6, question_count))
    elif resolved_mode in {"introduction", "conclusion"}:
        resolved_questions = 4
    elif resolved_mode == "essay_plan":
        resolved_questions = 3
    else:
        resolved_questions = max(1, min(6, preset.default_questions))

    subject, theme, language, overview = _load_theme_overview_context(
        db, settings=settings, user_id=user_id, theme_id=theme_id
    )

    if _is_offline_demo_vertex(settings, vertex):
        raw_payload = _demo_dossier_payload(
            subject_title=subject_title,
            doc_count=resolved_docs,
            question_count=resolved_questions,
        )
    else:
        prompt = build_dossier_generation_prompt(
            subject_name=subject.name,
            theme_title=theme.title,
            subject_title=subject_title,
            subject_angle=subject_angle,
            difficulty_level=preset.level,
            doc_count=resolved_docs,
            question_count=resolved_questions,
            preferred_media=preferred_media or [],
            course_context=overview,
            language=language,
            exercise_mode=resolved_mode,
        )
        router = ModelRouter(settings)
        base_route = router.route(
            task=AiTaskKind.COURSE_SECTION_WRITING,
            domain=SubjectDomainHint.GENERAL,
            difficulty=_difficulty_tier_for_level(preset.level),
        )
        route = ModelRouteDecision(
            model_id=base_route.model_id,
            thinking_budget=16_384,
            temperature=min(base_route.temperature, 0.3),
            max_output_tokens=max(base_route.max_output_tokens, 24_576),
            use_explicit_context_cache=False,
            rationale="Génération de dossier de commentaire/rédaction en réflexion HIGH avec triple vérification.",
        )
        res = vertex.generate_text(
            GenerationRequest(
                prompt=prompt,
                system_instruction="Tu réponds uniquement en JSON strictement conforme au schéma demandé.",
                response_mime_type="application/json",
                timeout_seconds=settings.llm_timeout_seconds,
            ),
            route,
        )
        parsed = extract_json_object(res.text)
        if not parsed:
            raise AiProviderError(
                "Le dossier de commentaire renvoyé par l'IA est illisible.",
                provider="vertex_ai",
                operation="create_commentary_session",
            )
        raw_payload = parsed

    docs, questions = sanitize_documents_and_questions(
        raw_payload,
        expected_doc_count=resolved_docs,
        expected_question_count=resolved_questions,
    )

    session_id = new_uuid_str()

    image_docs = [d for d in docs if d.get("doc_type") == "image"]
    if image_docs and not _is_offline_demo_vertex(settings, vertex):

        def _render_doc_image(doc_obj: dict[str, Any]) -> None:
            img_prompt = build_commentary_image_prompt(
                doc_title=str(doc_obj.get("title") or ""),
                image_prompt=str(doc_obj.get("image_prompt") or ""),
                subject_title=subject_title,
            )
            try:
                img_bytes, mime_type = vertex.generate_slide_image(
                    prompt=img_prompt,
                    aspect_ratio="4:3",
                )
                if img_bytes:
                    rel_path = _save_commentary_image(
                        settings=settings,
                        user_id=user_id,
                        session_id=session_id,
                        doc_id=str(doc_obj["doc_id"]),
                        image_bytes=img_bytes,
                        mime_type=mime_type,
                    )
                    doc_obj["image_storage_path"] = rel_path
                    doc_obj["image_error"] = None
                else:
                    doc_obj["image_error"] = "Image non générée (mode aperçu)."
            except AiProviderError as exc:
                doc_obj["image_error"] = str(exc)

        with ThreadPoolExecutor(max_workers=min(2, len(image_docs))) as pool:
            list(pool.map(_render_doc_image, image_docs))

    if docs and isinstance(docs[0], dict):
        docs[0]["exercise_mode"] = resolved_mode

    session = CommentarySession(
        id=session_id,
        user_id=user_id,
        theme_id=theme_id,
        subject_title=subject_title.strip()[:240],
        difficulty_level=preset.level,
        doc_count=len(docs),
        question_count=len(questions),
        status="active",
        documents_json=docs,
        questions_json=questions,
        turns_json={},
        evaluation_json=None,
    )
    db.add(session)
    db.flush()
    return serialize_commentary_session(session, include_details=True)


def list_commentary_sessions(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    limit: int = 30,
) -> list[dict[str, Any]]:
    """Liste l'historique des sessions de commentaire du thème pour l'utilisateur courant."""
    rows = (
        db.execute(
            select(CommentarySession)
            .where(
                CommentarySession.user_id == user_id,
                CommentarySession.theme_id == theme_id,
            )
            .order_by(CommentarySession.created_at.desc())
            .limit(max(1, min(100, limit)))
        )
        .scalars()
        .all()
    )
    return [serialize_commentary_session(row, include_details=False) for row in rows]


def get_commentary_session(
    db: Session,
    *,
    user_id: str,
    session_id: str,
) -> CommentarySession | None:
    """Récupère une session de commentaire isolée par user_id."""
    return db.execute(
        select(CommentarySession).where(
            CommentarySession.id == session_id,
            CommentarySession.user_id == user_id,
        )
    ).scalar_one_or_none()


def submit_question_reply(
    db: Session,
    *,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
    user_id: str,
    session_id: str,
    question_id: str,
    answer_text: str,
) -> dict[str, Any]:
    """Enregistre la réponse de l'élève et génère le commentaire + demande de précision de l'agent."""
    session = get_commentary_session(db, user_id=user_id, session_id=session_id)
    if session is None:
        raise ValueError("Session de commentaire introuvable.")

    questions = list(session.questions_json or [])
    question = next((q for q in questions if str(q.get("id")) == question_id), None)
    if question is None:
        raise ValueError("Question introuvable dans cette session.")

    profile = db.execute(
        select(UserProfile).where(UserProfile.user_id == user_id)
    ).scalar_one_or_none()
    language = (profile.native_language if profile and profile.native_language else None) or "fr"

    existing_turns_map = dict(session.turns_json or {})
    q_turns = list(existing_turns_map.get(question_id, []))
    clean_answer = answer_text.strip()

    if _is_offline_demo_vertex(settings, vertex):
        is_detailed = len(clean_answer) >= 80
        reply_payload = sanitize_socratic_reply(
            {
                "status": "validated" if is_detailed else "partially_correct",
                "feedback_markdown": (
                    "Très bonne analyse : tu mobilises bien le document et relies l'observation au cours."
                    if is_detailed
                    else "Bonne piste initiale ! Ta réponse gagne à être étayée par une citation ou valeur exacte."
                ),
                "strengths": ["Idée directrice pertinente"],
                "missing_points": []
                if is_detailed
                else ["Citation ou relevé précis tiré du document"],
                "follow_up_question": (
                    ""
                    if is_detailed
                    else "Quel passage ou quelle valeur précise du document confirme ton interprétation ?"
                ),
                "suggested_next_action": "next_question" if is_detailed else "clarify",
            }
        )
    else:
        docs_summary = _summarize_documents_for_prompt(list(session.documents_json or []))
        prompt = build_socratic_reply_prompt(
            subject_title=session.subject_title,
            difficulty_level=session.difficulty_level,
            documents_summary=docs_summary,
            question=question,
            turns=q_turns,
            latest_answer=clean_answer,
            language=language,
        )
        router = ModelRouter(settings)
        route = router.route(
            task=AiTaskKind.STEM_PROOFS_AND_GRADING,
            domain=SubjectDomainHint.GENERAL,
            difficulty=_difficulty_tier_for_level(session.difficulty_level),
        )
        res = vertex.generate_text(
            GenerationRequest(
                prompt=prompt,
                system_instruction="Tu réponds uniquement en JSON valide.",
                response_mime_type="application/json",
                timeout_seconds=settings.llm_timeout_seconds,
            ),
            route,
        )
        parsed = extract_json_object(res.text)
        if not parsed:
            raise AiProviderError(
                "Commentaire pédagogique illisible renvoyé par l'IA.",
                provider="vertex_ai",
                operation="submit_question_reply",
            )
        reply_payload = sanitize_socratic_reply(parsed)

    now_iso = utc_now().isoformat()
    user_turn = {
        "id": new_uuid_str(),
        "role": "user",
        "kind": "answer",
        "content_markdown": clean_answer,
        "created_at": now_iso,
    }
    agent_turn = {
        "id": new_uuid_str(),
        "role": "assistant",
        "kind": "feedback",
        "status": reply_payload["status"],
        "content_markdown": reply_payload["feedback_markdown"],
        "strengths": reply_payload["strengths"],
        "missing_points": reply_payload["missing_points"],
        "follow_up_question": reply_payload["follow_up_question"],
        "suggested_next_action": reply_payload["suggested_next_action"],
        "created_at": now_iso,
    }

    updated_turns = {k: list(v) for k, v in existing_turns_map.items()}
    updated_turns[question_id] = [*q_turns, user_turn, agent_turn]
    session.turns_json = updated_turns
    session.updated_at = utc_now()
    db.flush()

    return {
        "question_id": question_id,
        "user_turn": user_turn,
        "agent_turn": agent_turn,
        "session": serialize_commentary_session(session, include_details=True),
    }


def request_question_assist(
    db: Session,
    *,
    user_id: str,
    session_id: str,
    question_id: str,
    assist_mode: str,
) -> dict[str, Any]:
    """Délivre un indice gradué ou le corrigé de la question et le journalise dans le fil."""
    session = get_commentary_session(db, user_id=user_id, session_id=session_id)
    if session is None:
        raise ValueError("Session de commentaire introuvable.")

    questions = list(session.questions_json or [])
    question = next((q for q in questions if str(q.get("id")) == question_id), None)
    if question is None:
        raise ValueError("Question introuvable dans cette session.")

    existing_turns_map = dict(session.turns_json or {})
    q_turns = list(existing_turns_map.get(question_id, []))
    now_iso = utc_now().isoformat()

    if assist_mode == "hint":
        hints = [str(h) for h in question.get("hint_ladder", []) if str(h).strip()]
        hints_used = sum(1 for t in q_turns if t.get("kind") == "hint")
        if not hints:
            hint_text = (
                "Appuie-toi sur un élément précis du document ciblé et relie-le aux notions du cours."
            )
        else:
            idx = min(hints_used, len(hints) - 1)
            hint_text = hints[idx]
        assist_turn = {
            "id": new_uuid_str(),
            "role": "assistant",
            "kind": "hint",
            "hint_index": hints_used + 1,
            "hints_total": max(1, len(hints)),
            "content_markdown": hint_text,
            "created_at": now_iso,
        }
    else:
        assist_turn = {
            "id": new_uuid_str(),
            "role": "assistant",
            "kind": "model_answer",
            "content_markdown": str(question.get("model_answer_markdown") or ""),
            "created_at": now_iso,
        }

    updated_turns = {k: list(v) for k, v in existing_turns_map.items()}
    updated_turns[question_id] = [*q_turns, assist_turn]
    session.turns_json = updated_turns
    session.updated_at = utc_now()
    db.flush()

    return {
        "question_id": question_id,
        "assist_turn": assist_turn,
        "session": serialize_commentary_session(session, include_details=True),
    }


def complete_commentary_session(
    db: Session,
    *,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
    user_id: str,
    session_id: str,
) -> dict[str, Any]:
    """Produit le bilan final noté /20, les 3 critères et le corrigé modèle complet."""
    session = get_commentary_session(db, user_id=user_id, session_id=session_id)
    if session is None:
        raise ValueError("Session de commentaire introuvable.")

    questions = list(session.questions_json or [])
    turns_map = dict(session.turns_json or {})

    if _is_offline_demo_vertex(settings, vertex):
        answered = sum(
            1
            for q in questions
            if any(t.get("role") == "user" for t in turns_map.get(str(q.get("id")), []))
        )
        ratio = answered / max(1, len(questions))
        raw_eval = {
            "score_on_20": round(8.0 + 10.5 * ratio, 1),
            "criteria": [
                {
                    "label": "Méthode & structure",
                    "pct": round(55 + 35 * ratio, 1),
                    "comment": "Démarche claire et structurée.",
                },
                {
                    "label": "Mobilisation des documents",
                    "pct": round(50 + 40 * ratio, 1),
                    "comment": "Pense à citer systématiquement les repères précis.",
                },
                {
                    "label": "Argumentation & concepts du cours",
                    "pct": round(55 + 35 * ratio, 1),
                    "comment": "Bonne articulation avec les notions du thème.",
                },
            ],
            "overall_feedback_markdown": (
                f"Bilan sur **{session.subject_title}** : {answered}/{len(questions)} question(s) traitée(s). "
                "Consolide la justification systématique par des relevés exacts."
            ),
            "key_takeaways": ["Progression analytique cohérente"],
            "missed_notions": [
                "Relier systématiquement chaque citation à son effet ou sa portée conceptuelle"
            ],
            "full_model_commentary_markdown": (
                f"## Corrigé modèle — {session.subject_title}\n\n"
                "### Introduction\nPrésentation des documents du dossier et formulation de la problématique.\n\n"
                "### Développement\n1. Observation méthodique des procédés et données chiffrées.\n"
                "2. Interprétation approfondie à l'aide des outils du cours.\n\n"
                "### Conclusion\nSynthèse des apports du dossier et ouverture."
            ),
        }
        evaluation = sanitize_final_evaluation(raw_eval)
    else:
        profile = db.execute(
            select(UserProfile).where(UserProfile.user_id == user_id)
        ).scalar_one_or_none()
        language = (
            profile.native_language if profile and profile.native_language else None
        ) or "fr"
        docs_summary = _summarize_documents_for_prompt(list(session.documents_json or []))
        prompt = build_final_evaluation_prompt(
            subject_title=session.subject_title,
            difficulty_level=session.difficulty_level,
            documents_summary=docs_summary,
            questions=questions,
            turns_by_question=turns_map,
            language=language,
        )
        router = ModelRouter(settings)
        route = router.route(
            task=AiTaskKind.STEM_PROOFS_AND_GRADING,
            domain=SubjectDomainHint.GENERAL,
            difficulty=_difficulty_tier_for_level(session.difficulty_level),
        )
        res = vertex.generate_text(
            GenerationRequest(
                prompt=prompt,
                system_instruction="Tu réponds uniquement en JSON valide.",
                response_mime_type="application/json",
                timeout_seconds=settings.llm_timeout_seconds,
            ),
            route,
        )
        parsed = extract_json_object(res.text)
        if not parsed:
            raise AiProviderError(
                "Impossible de lire le bilan final généré par l'IA.",
                provider="vertex_ai",
                operation="complete_commentary_session",
            )
        evaluation = sanitize_final_evaluation(parsed)

    session.evaluation_json = evaluation
    session.score_on_20 = float(evaluation["score_on_20"])
    session.score_pct = float(evaluation["score_pct"])
    session.status = "completed"
    session.updated_at = utc_now()
    db.flush()

    return serialize_commentary_session(session, include_details=True)


def create_flashcards_from_commentary(
    db: Session,
    *,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
    user_id: str,
    session_id: str,
) -> dict[str, Any]:
    """Crée un FlashcardSet FSRS à partir des lacunes et notions clés de la session."""
    session = get_commentary_session(db, user_id=user_id, session_id=session_id)
    if session is None:
        raise ValueError("Session de commentaire introuvable.")

    theme = db.execute(
        select(Theme).where(Theme.id == session.theme_id, Theme.user_id == user_id)
    ).scalar_one_or_none()
    if theme is None:
        raise ValueError("Thème introuvable.")
    subject = db.execute(
        select(Subject).where(Subject.id == theme.subject_id, Subject.user_id == user_id)
    ).scalar_one_or_none()
    subject_name = subject.name if subject else "Matière"

    eval_data = session.evaluation_json if isinstance(session.evaluation_json, dict) else {}
    missed = [str(x) for x in eval_data.get("missed_notions", []) if str(x).strip()]
    if not missed:
        turns_map = session.turns_json if isinstance(session.turns_json, dict) else {}
        for q_turns in turns_map.values():
            for t in q_turns:
                for mp in t.get("missing_points") or []:
                    if str(mp).strip() and str(mp).strip() not in missed:
                        missed.append(str(mp).strip())
    if not missed:
        missed = [f"Méthodologie et concepts clés appliqués à « {session.subject_title} »"]

    overall_fb = str(eval_data.get("overall_feedback_markdown") or "")

    if _is_offline_demo_vertex(settings, vertex):
        cards_data = sanitize_gap_flashcards(
            [
                {
                    "front_markdown": f"Comment structurer un commentaire sur « {session.subject_title} » ({theme.title}) ?",
                    "back_markdown": "1. Situer le document et poser la problématique.\n2. Analyser procédés/données avec citations exactes.\n3. Interpréter avec les concepts du cours.",
                    "difficulty_tier": "medium",
                },
                {
                    "front_markdown": f"Quel point méthodologique consolider en priorité sur « {theme.title} » ?",
                    "back_markdown": missed[0],
                    "difficulty_tier": "medium",
                },
            ]
        )
    else:
        prompt = build_gap_flashcards_prompt(
            subject_name=subject_name,
            theme_title=theme.title,
            subject_title=session.subject_title,
            missed_notions=missed,
            overall_feedback=overall_fb,
        )
        router = ModelRouter(settings)
        route = router.route(
            task=AiTaskKind.PROGRESSIVE_BATCH,
            domain=SubjectDomainHint.GENERAL,
            difficulty=_difficulty_tier_for_level(session.difficulty_level),
            batch_index=0,
        )
        res = vertex.generate_text(
            GenerationRequest(
                prompt=prompt,
                system_instruction="Tu réponds uniquement en JSON valide.",
                response_mime_type="application/json",
                timeout_seconds=settings.llm_timeout_seconds,
            ),
            route,
        )
        raw_list = extract_json_list(res.text)
        cards_data = sanitize_gap_flashcards(raw_list or [])
        if not cards_data:
            cards_data = [
                {
                    "front_markdown": f"Comment justifier une analyse sur « {theme.title} » ({session.subject_title}) ?",
                    "back_markdown": missed[0],
                    "difficulty_tier": "medium",
                }
            ]

    set_label = f"Commentaire — {session.subject_title}"[:160]
    card_set = FlashcardSet(
        user_id=user_id,
        theme_id=session.theme_id,
        label=set_label,
        focus_prompt=session.subject_title,
        difficulty_tier=_difficulty_tier_for_level(session.difficulty_level).value,
    )
    db.add(card_set)
    db.flush()

    created_ids: list[str] = []
    for item in cards_data:
        fc = Flashcard(
            user_id=user_id,
            theme_id=session.theme_id,
            set_id=card_set.id,
            card_kind="standard",
            difficulty_tier=item["difficulty_tier"],
            front_markdown=item["front_markdown"],
            back_markdown=item["back_markdown"],
        )
        db.add(fc)
        created_ids.append(fc.id)
    db.flush()

    return {
        "set_id": card_set.id,
        "set_label": card_set.label,
        "created_count": len(created_ids),
        "flashcard_ids": created_ids,
    }


def delete_commentary_session(
    db: Session,
    *,
    settings: AppSettings,
    user_id: str,
    session_id: str,
) -> bool:
    """Supprime une session de commentaire et ses images disque associées."""
    session = get_commentary_session(db, user_id=user_id, session_id=session_id)
    if session is None:
        return False

    db.delete(session)
    db.flush()

    img_dir = user_scoped_commentary_path(
        settings, user_id, f"{user_id}/commentary/{session_id}"
    )
    if img_dir is not None and img_dir.is_dir():
        shutil.rmtree(img_dir, ignore_errors=True)
    return True
