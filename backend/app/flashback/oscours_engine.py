"""Moteur métier du mode 'Oscours, j'ai rien compris !' (Parcours Déclic pas-à-pas)."""

from __future__ import annotations

import base64
import logging
import re
from typing import Any

from sqlalchemy import desc, select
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
from app.flashback.ai.clair_adapter import strip_thinking_tags
from app.flashback.ai.json_utils import (
    parse_llm_json_object,
    salvage_json_object_list,
    salvage_json_string_field,
)
from app.flashback.config import AppSettings
from app.flashback.context_bundle import compile_theme_context_bundle
from app.flashback.models import CourseMode, Subject, Theme, utc_now
from app.flashback.models_learning import Flashcard, FlashcardSet, OscoursSession
from app.flashback.oscours_prompts import (
    build_oscours_banana3_image_prompt,
    build_oscours_dumb_question_prompt,
    build_oscours_path_prompt,
    build_oscours_simpler_step_prompt,
)
from app.flashback.personas_chat import _load_profile_xml
from app.flashback.vault import resolve_derived_user_file, write_derived_user_file
from app.flashback.workshop_text_hygiene import strip_llm_reasoning_leaks
from app.flashback.workshops_engine import (
    _domain_for_bundle,
    _extract_headings_from_text,
    _is_offline_demo_vertex,
)

MAX_SIMPLER_VERSIONS_PER_STEP = 4
MAX_DUMB_QA_PER_STEP = 10
# Mini PNG 1x1 valide (bleu pastel) utilisé uniquement en mode démo hors-ligne
_DEMO_PNG_BYTES = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


def _ensure_user_theme(db: Session, *, user_id: str, theme_id: str) -> Theme:
    theme = db.execute(
        select(Theme).where(
            Theme.id == theme_id,
            Theme.user_id == user_id,
            Theme.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if theme is None:
        raise ValueError("Thème introuvable.")
    return theme


def _resolve_subject_name(db: Session, theme: Theme) -> str:
    subj = db.get(Subject, theme.subject_id)
    return subj.name if subj is not None else ""


def _clean_text(raw: Any) -> str:
    return strip_llm_reasoning_leaks(strip_thinking_tags(str(raw or "").strip()))


def _normalize_step(raw: dict[str, Any], idx: int) -> dict[str, Any]:
    jargon_raw = raw.get("jargon_items")
    jargon: list[dict[str, str]] = []
    if isinstance(jargon_raw, list):
        for entry in jargon_raw[:5]:
            if isinstance(entry, dict):
                term = _clean_text(entry.get("term"))
                simple = _clean_text(entry.get("simple"))
                if term and simple:
                    jargon.append({"term": term[:120], "simple": simple[:320]})

    mc_raw = raw.get("micro_check")
    micro_check: dict[str, Any] | None = None
    if isinstance(mc_raw, dict):
        q_txt = _clean_text(mc_raw.get("question"))
        raw_choices = mc_raw.get("choices")
        choices = (
            [_clean_text(c) for c in raw_choices if _clean_text(c)][:3]
            if isinstance(raw_choices, list)
            else []
        )
        if q_txt and len(choices) >= 2:
            try:
                c_idx = int(mc_raw.get("correct_index", 0))
            except (TypeError, ValueError):
                c_idx = 0
            c_idx = max(0, min(len(choices) - 1, c_idx))
            micro_check = {
                "question": q_txt,
                "choices": choices,
                "correct_index": c_idx,
                "gentle_feedback": _clean_text(mc_raw.get("gentle_feedback"))
                or "Bien joué, tu as saisi l'idée principale de cette étape !",
            }

    return {
        "step_index": idx,
        "title": _clean_text(raw.get("title"))[:120] or f"Étape {idx + 1}",
        "core_idea": _clean_text(raw.get("core_idea")),
        "analogy_markdown": _clean_text(raw.get("analogy_markdown")),
        "image_prompt": _clean_text(raw.get("image_prompt"))[:500],
        "image_storage_path": str(raw.get("image_storage_path") or "").strip(),
        "image_mime": str(raw.get("image_mime") or "").strip(),
        "image_version": int(raw.get("image_version") or 0),
        "diagram_markdown": strip_thinking_tags(str(raw.get("diagram_markdown") or "").strip()),
        "jargon_items": jargon,
        "course_link_markdown": _clean_text(raw.get("course_link_markdown")),
        "micro_check": micro_check,
        "simpler_versions": [],
        "dumb_qa": [],
    }


def _build_demo_oscours_payload(
    *,
    theme_title: str,
    target_topic: str,
    entry_mode: str,
) -> dict[str, Any]:
    focus = target_topic.strip() or theme_title
    return {
        "title": f"Déclic pas-à-pas : {focus[:90]}",
        "summary_markdown": (
            f"- Tu sais maintenant à quoi sert **{focus}** en français simple.\n"
            "- Tu connais la traduction des mots techniques du chapitre.\n"
            "- Tu peux aborder un premier exemple guidé sans stress."
        ),
        "glossary": [
            {
                "term": focus[:60],
                "plain_meaning": "L'outil central de ce chapitre pour relier une donnée d'entrée à un résultat.",
                "course_note": f"Base indispensable du thème « {theme_title} ».",
            },
            {
                "term": "Condition d'application",
                "plain_meaning": "La petite règle à vérifier avant d'utiliser une formule.",
                "course_note": "Évite 80 % des erreurs d'inattention en exercice.",
            },
        ],
        "steps": [
            {
                "title": "À quoi ça sert en vrai ?",
                "core_idea": f"Avant toute formule, « {focus} » sert simplement à décrire une situation concrète étape par étape.",
                "analogy_markdown": (
                    "Imagine une recette de cuisine : tu pars d'ingrédients connus (les données de l'énoncé), "
                    "tu appliques une règle claire, et tu obtiens un résultat prévisible."
                ),
                "diagram_markdown": "",
                "jargon_items": [
                    {"term": "Données / Hypothèses", "simple": "Ce que l'énoncé te donne déjà au départ."}
                ],
                "course_link_markdown": f"Dans le cours « {theme_title} », repère toujours d'abord ce qu'on connaît avant de chercher la formule.",
                "micro_check": {
                    "question": "Par quoi vaut-il mieux commencer quand un chapitre semble compliqué ?",
                    "choices": [
                        "Comprendre l'idée simple avec un exemple concret",
                        "Apprendre 10 formules par cœur sans les comprendre",
                    ],
                    "correct_index": 0,
                    "gentle_feedback": "Exactement ! Une fois l'image mentale en place, la formule devient logique.",
                },
            },
            {
                "title": "Traduire les mots impressionnants",
                "core_idea": "Derrière chaque mot savant du cours se cache une action toute simple du quotidien.",
                "analogy_markdown": (
                    "C'est comme les panneaux routiers : le symbole a l'air technique la première fois, "
                    "mais une fois traduit en une phrase, tu le reconnais instantanément."
                ),
                "diagram_markdown": "",
                "jargon_items": [
                    {"term": focus[:60], "simple": "Le mécanisme principal étudié dans cette leçon."}
                ],
                "course_link_markdown": (
                    f"Relis la définition clé de « {theme_title} » en remplaçant les mots techniques par leur traduction."
                ),
                "micro_check": {
                    "question": "Si un mot du cours te bloque, quel est le bon réflexe ?",
                    "choices": [
                        "Le traduire en une phrase simple avant de continuer",
                        "Sauter la phrase et espérer que ça passe",
                    ],
                    "correct_index": 0,
                    "gentle_feedback": "Parfait ! Traduire un seul mot débloque souvent toute la page.",
                },
            },
            {
                "title": "Ton premier mini-exemple guidé",
                "core_idea": "On applique l'idée sur un cas minuscule, étape par étape, pour prendre confiance.",
                "analogy_markdown": (
                    "On apprend à faire du vélo sur du plat avant de grimper un col : ici on teste la règle sur un cas ultra-simple."
                ),
                "diagram_markdown": "",
                "jargon_items": [
                    {"term": "Vérification", "simple": "Vérifier que le résultat final est cohérent avec le départ."}
                ],
                "course_link_markdown": (
                    "1. Identifie la donnée de départ.\n2. Applique la règle de base.\n3. Vérifie la cohérence du résultat."
                ),
                "micro_check": {
                    "question": "Prêt à tester un tout petit quiz découverte pour confirmer ton déclic ?",
                    "choices": ["Oui, j'ai compris le principe !", "Je vais relire une étape si besoin"],
                    "correct_index": 0,
                    "gentle_feedback": "Bravo ! Tu as débloqué les bases pour avancer sereinement.",
                },
            },
        ],
    }


def serialize_oscours_session(session: OscoursSession) -> dict[str, Any]:
    raw_steps = list(session.steps_json or [])
    steps: list[dict[str, Any]] = []
    for idx, st in enumerate(raw_steps):
        if not isinstance(st, dict):
            continue
        item = dict(st)
        rel_path = str(item.get("image_storage_path") or "").strip()
        ver = int(item.get("image_version") or 1)
        item["image_url"] = (
            f"/api/flashback/oscours/sessions/{session.id}/steps/{idx}/illustration?v={ver}"
            if rel_path
            else None
        )
        steps.append(item)
    completed = sorted(
        {
            int(i)
            for i in (session.completed_steps_json or [])
            if isinstance(i, int) and 0 <= i < len(steps)
        }
    )
    return {
        "id": session.id,
        "theme_id": session.theme_id,
        "entry_mode": session.entry_mode,
        "source_origin": session.source_origin,
        "target_topic": session.target_topic,
        "source_context": session.source_context_json,
        "title": session.title,
        "summary_markdown": session.summary_markdown,
        "glossary": list(session.glossary_json or []),
        "steps": steps,
        "current_step_index": max(0, min(session.current_step_index, max(0, len(steps) - 1))),
        "completed_steps": completed,
        "status": session.status,
        "model_id": session.model_id,
        "created_at": session.created_at.isoformat(),
        "updated_at": session.updated_at.isoformat(),
    }


def list_theme_oscours_sessions(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    settings: AppSettings,
) -> dict[str, Any]:
    _ensure_user_theme(db, user_id=user_id, theme_id=theme_id)
    rows = (
        db.execute(
            select(OscoursSession)
            .where(
                OscoursSession.user_id == user_id,
                OscoursSession.theme_id == theme_id,
            )
            .order_by(desc(OscoursSession.updated_at))
            .limit(30)
        )
        .scalars()
        .all()
    )
    suggested_topics: list[str] = []
    try:
        bundle = compile_theme_context_bundle(db, user_id=user_id, theme_id=theme_id, settings=settings)
        suggested_topics = _extract_headings_from_text(bundle.context_markdown)[:10]
    except ValueError:
        suggested_topics = []
    return {
        "sessions": [serialize_oscours_session(s) for s in rows],
        "suggested_topics": suggested_topics,
    }


def get_oscours_session(
    db: Session,
    *,
    user_id: str,
    session_id: str,
) -> OscoursSession | None:
    return db.execute(
        select(OscoursSession).where(
            OscoursSession.id == session_id,
            OscoursSession.user_id == user_id,
        )
    ).scalar_one_or_none()


def generate_oscours_session(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    entry_mode: str,
    source_origin: str,
    target_topic: str,
    source_context: dict[str, Any] | None,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
) -> dict[str, Any]:
    theme = _ensure_user_theme(db, user_id=user_id, theme_id=theme_id)
    subject_name = _resolve_subject_name(db, theme)
    bundle = compile_theme_context_bundle(db, user_id=user_id, theme_id=theme_id, settings=settings)
    domain = _domain_for_bundle(
        bundle.context_markdown,
        bundle.course_mode,
        subject_name=subject_name,
        theme_title=bundle.theme_title,
    )
    profile_xml, _ = _load_profile_xml(db, user_id)

    parsed: dict[str, Any] = {}
    model_used = "demo/oscours"
    is_offline_demo = _is_offline_demo_vertex(settings, vertex)

    def _extract_oscours_payload(raw_text: str) -> dict[str, Any]:
        obj = parse_llm_json_object(raw_text)
        steps_cand = obj.get("steps") if isinstance(obj, dict) else None
        if isinstance(steps_cand, list) and steps_cand:
            return obj
        salvaged_steps = salvage_json_object_list(
            raw_text,
            array_keys=("steps", "etapes", "items"),
        )
        if salvaged_steps:
            return {
                "title": salvage_json_string_field(raw_text, "title") or "",
                "summary_markdown": salvage_json_string_field(raw_text, "summary_markdown") or "",
                "glossary": salvage_json_object_list(raw_text, array_keys=("glossary",)),
                "steps": salvaged_steps,
            }
        return {}

    if is_offline_demo:
        parsed = _build_demo_oscours_payload(
            theme_title=bundle.theme_title,
            target_topic=target_topic,
            entry_mode=entry_mode,
        )
    else:
        router = ModelRouter(settings)
        base_route = router.route(
            task=AiTaskKind.COURSE_SECTION_WRITING,
            domain=domain,
            course_mode=CourseMode(bundle.course_mode),
            difficulty=DifficultyTier.EASY,
            context_tokens=bundle.total_tokens,
        )
        prompt = build_oscours_path_prompt(
            subject_name=subject_name,
            theme_title=bundle.theme_title,
            native_language=bundle.native_language,
            entry_mode=entry_mode,
            target_topic=target_topic,
            source_context=source_context,
            course_context=bundle.context_markdown,
            profile_xml=profile_xml,
            include_scientific_diagrams=(domain == SubjectDomainHint.STEM),
        )
        # 2 tentatives max : 1re sur la route standard, 2e avec max_output_tokens élargi et sans thinking
        retry_route = type(base_route)(
            model_id=base_route.model_id,
            thinking_budget=0,
            temperature=0.25,
            max_output_tokens=max(16_384, base_route.max_output_tokens),
            use_explicit_context_cache=False,
            rationale="oscours_json_retry",
        )
        for attempt_idx, (attempt_route, cache_name) in enumerate(
            ((base_route, bundle.cached_content_name), (retry_route, None))
        ):
            gen = vertex.generate_text(
                GenerationRequest(
                    prompt=prompt,
                    cached_content_name=cache_name,
                    response_mime_type="application/json",
                    timeout_seconds=min(120, int(settings.llm_timeout_seconds)),
                ),
                attempt_route,
            )
            model_used = gen.model_id or attempt_route.model_id
            parsed = _extract_oscours_payload(gen.text)
            if isinstance(parsed.get("steps"), list) and parsed["steps"]:
                break
            if attempt_idx == 1:
                raise AiProviderError(
                    "L'IA n'a pas renvoyé un parcours Oscours valide pour cette notion. Réessaie dans un instant.",
                    provider="vertex_ai",
                    operation="generate_oscours_session",
                )

    steps = [
        _normalize_step(s, idx)
        for idx, s in enumerate(list(parsed.get("steps") or [])[:6])
        if isinstance(s, dict)
    ]
    if not steps:
        raise AiProviderError(
            "Impossible de générer les étapes du parcours Oscours.",
            provider="vertex_ai",
            operation="generate_oscours_session",
        )

    raw_glossary = parsed.get("glossary")
    glossary: list[dict[str, str]] = []
    if isinstance(raw_glossary, list):
        for g in raw_glossary[:8]:
            if isinstance(g, dict):
                term = _clean_text(g.get("term"))
                plain = _clean_text(g.get("plain_meaning") or g.get("simple"))
                note = _clean_text(g.get("course_note"))
                if term and plain:
                    glossary.append({"term": term[:120], "plain_meaning": plain[:320], "course_note": note[:260]})

    session = OscoursSession(
        user_id=user_id,
        theme_id=theme_id,
        entry_mode=entry_mode,
        source_origin=source_origin,
        target_topic=target_topic.strip()[:500],
        source_context_json=source_context,
        title=_clean_text(parsed.get("title"))[:240] or f"Oscours : {bundle.theme_title[:120]}",
        summary_markdown=_clean_text(parsed.get("summary_markdown")),
        glossary_json=glossary,
        steps_json=steps,
        current_step_index=0,
        completed_steps_json=[],
        status="in_progress",
        model_id=model_used,
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return serialize_oscours_session(session)


def update_oscours_progress(
    db: Session,
    *,
    session: OscoursSession,
    current_step_index: int,
    completed_steps: list[int],
    mark_completed: bool,
) -> dict[str, Any]:
    total_steps = len(session.steps_json or [])
    clamped_idx = max(0, min(current_step_index, max(0, total_steps - 1)))
    clean_completed = sorted({int(i) for i in completed_steps if 0 <= int(i) < total_steps})
    session.current_step_index = clamped_idx
    session.completed_steps_json = clean_completed
    if mark_completed or (total_steps > 0 and len(clean_completed) >= total_steps):
        session.status = "completed"
    else:
        session.status = "in_progress"
    session.updated_at = utc_now()
    db.commit()
    db.refresh(session)
    return serialize_oscours_session(session)


def generate_simpler_step_explanation(
    db: Session,
    *,
    user_id: str,
    session: OscoursSession,
    step_index: int,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
) -> dict[str, Any]:
    steps = [dict(s) for s in (session.steps_json or [])]
    if step_index < 0 or step_index >= len(steps):
        raise IndexError("Étape introuvable dans ce parcours Oscours.")
    step = steps[step_index]
    existing_versions = list(step.get("simpler_versions") or [])
    if len(existing_versions) >= MAX_SIMPLER_VERSIONS_PER_STEP:
        raise ValueError(f"Maximum de {MAX_SIMPLER_VERSIONS_PER_STEP} explications alternatives atteint pour cette étape.")

    theme = _ensure_user_theme(db, user_id=user_id, theme_id=session.theme_id)
    profile_xml, _ = _load_profile_xml(db, user_id)
    prev_angles = [str(step.get("analogy_markdown") or "")] + [
        str(v.get("explanation_markdown") or "") for v in existing_versions if isinstance(v, dict)
    ]

    parsed: dict[str, Any] = {}
    if not _is_offline_demo_vertex(settings, vertex):
        router = ModelRouter(settings)
        route = router.route(
            task=AiTaskKind.COURSE_SECTION_WRITING,
            domain=SubjectDomainHint.GENERAL,
            course_mode=CourseMode(theme.course_mode),
            difficulty=DifficultyTier.EASY,
        )
        prompt = build_oscours_simpler_step_prompt(
            theme_title=theme.title,
            native_language=theme.native_language,
            step=step,
            previous_angles=prev_angles,
            profile_xml=profile_xml,
        )
        gen = vertex.generate_text(
            GenerationRequest(
                prompt=prompt,
                response_mime_type="application/json",
                timeout_seconds=min(60, int(settings.llm_timeout_seconds)),
            ),
            route,
        )
        parsed = parse_llm_json_object(gen.text)

    alt = {
        "angle_label": _clean_text(parsed.get("angle_label"))[:100]
        or f"Autre angle #{len(existing_versions) + 1}",
        "explanation_markdown": _clean_text(parsed.get("explanation_markdown"))
        or (
            "Prenons encore plus simple : oublie les notations un instant et vois-le comme une règle de tri "
            "très concrète que tu appliques en 2 secondes."
        ),
        "tiny_example": _clean_text(parsed.get("tiny_example"))
        or "Exemple minuscule : teste avec 0 ou 1 pour voir tout de suite comment la règle réagit.",
    }
    existing_versions.append(alt)
    step["simpler_versions"] = existing_versions
    steps[step_index] = step
    session.steps_json = steps
    session.updated_at = utc_now()
    db.commit()
    db.refresh(session)
    return serialize_oscours_session(session)


def answer_oscours_dumb_question(
    db: Session,
    *,
    user_id: str,
    session: OscoursSession,
    step_index: int,
    question: str,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
) -> dict[str, Any]:
    steps = [dict(s) for s in (session.steps_json or [])]
    if step_index < 0 or step_index >= len(steps):
        raise IndexError("Étape introuvable dans ce parcours Oscours.")
    cleaned_q = question.strip()
    if not cleaned_q:
        raise ValueError("La question ne peut pas être vide.")

    step = steps[step_index]
    existing_qa = list(step.get("dumb_qa") or [])
    if len(existing_qa) >= MAX_DUMB_QA_PER_STEP:
        raise ValueError(f"Limite de {MAX_DUMB_QA_PER_STEP} questions atteinte pour cette étape.")

    theme = _ensure_user_theme(db, user_id=user_id, theme_id=session.theme_id)
    bundle = compile_theme_context_bundle(db, user_id=user_id, theme_id=session.theme_id, settings=settings)

    answer_md = ""
    if not _is_offline_demo_vertex(settings, vertex):
        router = ModelRouter(settings)
        route = router.route(
            task=AiTaskKind.COURSE_SECTION_WRITING,
            domain=SubjectDomainHint.GENERAL,
            course_mode=CourseMode(theme.course_mode),
            difficulty=DifficultyTier.EASY,
        )
        prompt = build_oscours_dumb_question_prompt(
            theme_title=theme.title,
            native_language=theme.native_language,
            step=step,
            question=cleaned_q,
            course_excerpt=bundle.context_markdown,
        )
        gen = vertex.generate_text(
            GenerationRequest(
                prompt=prompt,
                response_mime_type="application/json",
                timeout_seconds=min(60, int(settings.llm_timeout_seconds)),
            ),
            route,
        )
        parsed = parse_llm_json_object(gen.text)
        answer_md = _clean_text(parsed.get("answer_markdown"))

    if not answer_md:
        answer_md = (
            f"Excellente question ! En mots simples pour « {step.get('title', 'cette étape')} » : "
            f"{step.get('core_idea') or 'concentre-toi sur le lien direct entre la donnée de départ et le résultat.'}"
        )

    existing_qa.append(
        {
            "question": cleaned_q[:800],
            "answer_markdown": answer_md[:2400],
            "created_at": utc_now().isoformat(),
        }
    )
    step["dumb_qa"] = existing_qa
    steps[step_index] = step
    session.steps_json = steps
    session.updated_at = utc_now()
    db.commit()
    db.refresh(session)
    return serialize_oscours_session(session)


def export_oscours_to_fsrs(
    db: Session,
    *,
    user_id: str,
    session: OscoursSession,
) -> dict[str, Any]:
    theme = _ensure_user_theme(db, user_id=user_id, theme_id=session.theme_id)
    candidates: list[tuple[str, str]] = []
    for g in list(session.glossary_json or []):
        if isinstance(g, dict) and g.get("term") and g.get("plain_meaning"):
            front = f"[Oscours · Base] Que signifie « {g['term']} » en français simple ?"
            back = str(g["plain_meaning"])
            if g.get("course_note"):
                back += f"\n\n**Lien cours :** {g['course_note']}"
            candidates.append((front, back))
    for st in list(session.steps_json or []):
        if isinstance(st, dict) and st.get("title") and st.get("core_idea"):
            front = f"[Oscours · Déclic] {st['title']} — quelle est l'idée clé ?"
            back = str(st["core_idea"])
            if st.get("course_link_markdown"):
                back += f"\n\n**Dans le cours :** {st['course_link_markdown']}"
            candidates.append((front, back))

    if not candidates:
        return {"created_count": 0, "skipped_count": 0}

    existing_fronts = {
        re.sub(r"\s+", " ", (row or "").strip().casefold())
        for row in db.scalars(
            select(Flashcard.front_markdown).where(
                Flashcard.user_id == user_id,
                Flashcard.theme_id == theme.id,
            )
        ).all()
    }

    fc_set = FlashcardSet(
        user_id=user_id,
        theme_id=theme.id,
        label=f"Oscours — {session.title[:70]}",
        difficulty_tier="easy",
    )
    db.add(fc_set)
    db.flush()

    created = 0
    skipped = 0
    for front, back in candidates:
        norm = re.sub(r"\s+", " ", front.casefold())
        if norm in existing_fronts:
            skipped += 1
            continue
        existing_fronts.add(norm)
        db.add(
            Flashcard(
                user_id=user_id,
                theme_id=theme.id,
                set_id=fc_set.id,
                card_kind="standard",
                front_markdown=front,
                back_markdown=back,
                difficulty_tier="easy",
            )
        )
        created += 1

    if created == 0:
        db.delete(fc_set)
    db.commit()
    return {"created_count": created, "skipped_count": skipped}


def generate_oscours_step_illustration(
    db: Session,
    *,
    user_id: str,
    session: OscoursSession,
    step_index: int,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
    force: bool = False,
) -> dict[str, Any]:
    """Génère (via Nano Banana 3) et sauvegarde dans le coffre l'illustration 16:9 d'une étape Oscours."""
    steps = [dict(s) for s in (session.steps_json or [])]
    if step_index < 0 or step_index >= len(steps):
        raise IndexError("Étape introuvable dans ce parcours Oscours.")
    step = steps[step_index]
    existing_rel = str(step.get("image_storage_path") or "").strip()
    if existing_rel and not force:
        try:
            resolve_derived_user_file(
                settings.derived_storage_dir,
                user_id=user_id,
                relative_path=existing_rel,
            )
            return serialize_oscours_session(session)
        except (FileNotFoundError, ValueError, OSError):
            # Illustration absente ou chemin invalide : on régénère proprement ci-dessous.
            pass

    theme = _ensure_user_theme(db, user_id=user_id, theme_id=session.theme_id)
    img_bytes = b""
    mime = "image/png"
    if _is_offline_demo_vertex(settings, vertex):
        img_bytes = _DEMO_PNG_BYTES
        mime = "image/png"
    else:
        prompt = build_oscours_banana3_image_prompt(step=step, theme_title=theme.title)
        gen_fn = getattr(vertex, "generate_slide_image", None)
        if not callable(gen_fn):
            raise AiProviderError(
                "Le moteur d'illustration Nano Banana 3 est indisponible.",
                provider="vertex_ai",
                operation="generate_oscours_step_illustration",
            )
        img_bytes, mime = gen_fn(prompt=prompt, aspect_ratio="16:9")
        if not img_bytes:
            raise AiProviderError(
                "Nano Banana 3 n'a renvoyé aucune image pour cette étape.",
                provider="vertex_ai",
                operation="generate_oscours_step_illustration",
            )

    ext = "webp" if "webp" in mime else ("jpg" if "jpeg" in mime or "jpg" in mime else "png")
    rel_path = write_derived_user_file(
        settings.derived_storage_dir,
        user_id=user_id,
        sub_dir="oscours",
        filename=f"{session.id}_step_{step_index}.{ext}",
        content=img_bytes,
    )
    step["image_storage_path"] = rel_path
    step["image_mime"] = mime or "image/png"
    step["image_version"] = int(step.get("image_version") or 0) + 1
    steps[step_index] = step
    session.steps_json = steps
    session.updated_at = utc_now()
    db.commit()
    db.refresh(session)
    return serialize_oscours_session(session)


def resolve_oscours_step_illustration_file(
    *,
    user_id: str,
    session: OscoursSession,
    step_index: int,
    settings: AppSettings,
):
    steps = list(session.steps_json or [])
    if step_index < 0 or step_index >= len(steps):
        raise IndexError("Étape introuvable.")
    step = steps[step_index]
    rel_path = str(step.get("image_storage_path") or "").strip() if isinstance(step, dict) else ""
    if not rel_path:
        raise FileNotFoundError("Aucune illustration générée pour cette étape.")
    return resolve_derived_user_file(
        settings.derived_storage_dir,
        user_id=user_id,
        relative_path=rel_path,
    )


def delete_oscours_session(
    db: Session,
    *,
    session: OscoursSession,
    settings: AppSettings | None = None,
) -> None:
    if settings is not None:
        for st in list(session.steps_json or []):
            if not isinstance(st, dict):
                continue
            rel = str(st.get("image_storage_path") or "").strip()
            if not rel:
                continue
            try:
                f_path = resolve_derived_user_file(
                    settings.derived_storage_dir,
                    user_id=session.user_id,
                    relative_path=rel,
                )
                f_path.unlink(missing_ok=True)
            except (FileNotFoundError, ValueError, OSError) as exc:
                logging.getLogger("uvicorn.error").warning(
                    "flashback.oscours.delete_illustration_failed session_id=%s rel=%s err=%s",
                    session.id,
                    rel,
                    exc,
                )
                continue
    db.delete(session)
    db.commit()
