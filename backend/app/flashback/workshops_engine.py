"""Moteur des Ateliers Actifs Flashback (Flashcards 5×5 + FSRS v5, Quiz 5×5, Carnet d'erreurs, Page Blanche, Saboteur, Drill)."""

from __future__ import annotations

import re
from datetime import timedelta
from typing import Any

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
from app.flashback.ai.json_utils import parse_llm_json_list, parse_llm_json_object
from app.flashback.config import AppSettings
from app.flashback.context_bundle import (
    AnchorRecord,
    CompiledThemeBundle,
    compile_theme_context_bundle,
)
from app.flashback.coverage_text import sample_text_evenly
from app.flashback.fsrs_engine import (
    FsrsCardSnapshot,
    FsrsRating,
    FsrsState,
    schedule_fsrs_review,
)
from app.flashback.models import (
    AnchorLocatorKind,
    CitationAnchor,
    CourseMode,
    Subject,
    Theme,
    utc_now,
)
from app.flashback.models_learning import (
    FailedQuestionEntry,
    Flashcard,
    FlashcardSet,
    PracticeSession,
)
from app.flashback.pedagogical_prompts import (
    build_check_item_prompt,
    build_flashcards_generation_prompt,
    build_quiz_generation_prompt,
    build_rapid_drill_prompt,
    build_saboteur_challenge_prompt,
    build_saboteur_verify_prompt,
    difficulty_tier_from_level_10,
    validate_and_shuffle_quiz_options,
)
from app.flashback.workshop_coverage import (
    build_balanced_overview_context,
    build_batch_coverage_plan,
    build_theme_coverage_context,
    collect_theme_content_segments,
)
from app.flashback.workshop_text_hygiene import (
    SELF_CONTAINED_FLASHCARD_RULES,
    SELF_CONTAINED_QUIZ_RULES,
    build_specific_fallback_question,
    clean_self_contained_text,
    derive_specific_topic_from_statement,
    is_generic_section_heading,
    is_vague_or_meta_question,
    sanitize_quiz_question_dict,
    strip_figure_descriptions_from_markdown,
    strip_section_numbering,
    truncate_at_sentence_boundary,
)

_WORD_RE = re.compile(r"[a-zA-ZÀ-ÿ0-9]{4,}", re.UNICODE)

_STRONG_STEM_HINTS = (
    "$$",
    "\\overrightarrow",
    "\\vec",
    "\\frac",
    "\\sqrt",
    "\\sum",
    "\\int",
    "théorème",
    "theoreme",
    "vecteur",
    "parallélogramme",
    "colinéaire",
    "coordonnée",
    "intégrale",
    "dérivée",
    "matrice",
    "polynôme",
    "logarithme",
    "exponentielle",
    "probabilité",
    "trigonométrie",
    "mathématique",
    "maths",
    "physique",
    "mécanique",
    "thermodynamique",
    "électromagnétisme",
    "newton",
    "doppler",
    "entropie",
    "équation",
    "chimie",
    "molécule",
    "atome",
    "algorithme",
    "complexité",
)

_HUMANITIES_SUBJECT_HINTS = (
    "français",
    "francais",
    "littérature",
    "litterature",
    "grammaire",
    "philosophie",
    "histoire",
    "géographie",
    "geographie",
    "droit",
    "langue",
    "anglais",
    "espagnol",
    "allemand",
)

_QUERY_TOKEN_RE = re.compile(r"\w+", re.UNICODE)


def _is_offline_demo_vertex(settings: AppSettings, vertex: Any) -> bool:
    if not settings.demo_mode:
        return False
    if vertex is None:
        return True
    return isinstance(vertex, VertexGenAiAdapter) and getattr(vertex, "_sdk_client", None) is None


def _relevant_then_balanced_context(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    bundle: CompiledThemeBundle,
    query: str,
    max_chars: int,
) -> str:
    """Passages du cours les plus proches de `query` (n'importe quel document), puis vue équilibrée."""
    q_tokens = {tok.casefold() for tok in _QUERY_TOKEN_RE.findall(query) if len(tok) >= 3}
    scored: list[tuple[int, AnchorRecord]] = []
    for rec in bundle.anchors_by_code.values():
        if rec.locator_kind == AnchorLocatorKind.FIGURE.value or not rec.verbatim_excerpt:
            continue
        overlap = len(
            q_tokens & {t.casefold() for t in _QUERY_TOKEN_RE.findall(rec.verbatim_excerpt)}
        )
        if overlap:
            scored.append((overlap, rec))
    scored.sort(key=lambda item: item[0], reverse=True)
    relevant = "\n\n".join(
        f"[{rec.anchor_code}] {rec.verbatim_excerpt.strip()}" for _score, rec in scored[:6]
    )
    relevant = relevant[: max_chars // 2]
    overview = build_theme_coverage_context(
        db,
        user_id=user_id,
        theme_id=theme_id,
        bundle=bundle,
        max_chars=max(2_000, max_chars - len(relevant)),
    ).context_markdown
    return f"{relevant}\n\n{overview}".strip() if relevant else overview


def _domain_for_bundle(
    context_md: str,
    course_mode: str,
    *,
    subject_name: str = "",
    theme_title: str = "",
) -> SubjectDomainHint:
    if course_mode == CourseMode.LANGUAGE.value:
        return SubjectDomainHint.LANGUAGE
    subj_low = f"{subject_name} {theme_title}".lower()
    if any(tok in subj_low for tok in _HUMANITIES_SUBJECT_HINTS):
        if any(
            tok in sample_text_evenly(context_md, 8000)
            for tok in ("$$", "\\frac", "\\sqrt", "\\sum", "\\int", "\\vec")
        ):
            return SubjectDomainHint.STEM
        return SubjectDomainHint.GENERAL
    low = f"{subject_name} {theme_title} {sample_text_evenly(context_md, 8000)}".lower()
    if any(tok in low for tok in _STRONG_STEM_HINTS):
        return SubjectDomainHint.STEM
    return SubjectDomainHint.GENERAL


def _resolve_subject_name_for_theme(db: Session, theme_id: str) -> str:
    theme = db.get(Theme, theme_id)
    if theme is None:
        return ""
    subj = db.get(Subject, theme.subject_id)
    return subj.name if subj is not None else ""


def _parse_json_list_lenient(raw_text: str) -> list[dict[str, Any]]:
    return parse_llm_json_list(
        raw_text,
        wrapper_keys=("items", "drills", "cards", "flashcards", "questions", "quiz"),
    )


_SEMANTIC_BLOCK_HEADER_RE = re.compile(
    r"^(D[EÉ]FINITION|PROPRI[EÉ]T[EÉ]|TH[EÉ]OR[EÈ]ME|COROLLAIRE|LEMME|M[EÉ]THODE|FORMULE)\b[\s:—-]*(.*)$",
    re.IGNORECASE,
)


def _extract_course_concept_pairs(
    context_md: str,
    anchors: list[AnchorRecord],
) -> list[tuple[str, str, str]]:
    """Extrait de vraies paires (notion explicite, énoncé complet sans coupure, anchor_code)
    après purge totale des descriptions de schémas OCR et des bandeaux de page."""
    pairs: list[tuple[str, str, str]] = []
    default_code = anchors[0].anchor_code if anchors else ""

    for anc in anchors:
        if anc.locator_kind == AnchorLocatorKind.FIGURE.value:
            continue
        purged_excerpt = strip_figure_descriptions_from_markdown(anc.verbatim_excerpt)
        lines = [ln.strip() for ln in purged_excerpt.splitlines() if ln.strip()]
        current_heading = ""
        current_kind = ""
        buffer: list[str] = []

        def _flush_pair(anchor_code_val: str = anc.anchor_code) -> None:
            nonlocal current_heading, current_kind, buffer
            if not buffer:
                return
            statement = truncate_at_sentence_boundary(" ".join(buffer), max_chars=320)
            buffer = []
            if len(statement) < 25:
                return
            label = strip_section_numbering(clean_self_contained_text(current_heading))
            if not label or is_generic_section_heading(label):
                label = derive_specific_topic_from_statement(statement)
            elif current_kind and current_kind.lower() not in label.lower():
                label = f"{current_kind.capitalize()} — {label}"
            pairs.append((label[:110], statement, anchor_code_val))
            current_heading = ""
            current_kind = ""

        for ln in lines:
            if ln.startswith("#"):
                _flush_pair()
                heading_clean = strip_section_numbering(re.sub(r"^#+\s*", "", ln).strip())
                if (
                    heading_clean
                    and not heading_clean.lower().startswith(("page ", "section ", "cours "))
                    and not is_generic_section_heading(heading_clean)
                ):
                    current_heading = heading_clean
                continue

            sem_m = _SEMANTIC_BLOCK_HEADER_RE.match(ln)
            if sem_m:
                _flush_pair()
                current_kind = sem_m.group(1).upper()
                tail_title = sem_m.group(2).strip()
                if tail_title and len(tail_title) <= 85:
                    current_heading = tail_title
                elif tail_title:
                    buffer.append(clean_self_contained_text(tail_title))
                continue

            if not re.match(r"^\d+\s*/\s*\d+$", ln):
                cleaned_ln = clean_self_contained_text(ln.lstrip("> ").strip())
                if cleaned_ln:
                    buffer.append(cleaned_ln)
                if len(" ".join(buffer)) >= 200 and (current_heading or current_kind):
                    _flush_pair()

        _flush_pair()

    if not pairs and context_md.strip():
        purged_ctx = strip_figure_descriptions_from_markdown(context_md)
        snippet = truncate_at_sentence_boundary(
            clean_self_contained_text(purged_ctx), max_chars=280
        )
        if snippet:
            pairs.append(("Notion fondamentale", snippet, default_code))
    return pairs


def _generate_workshop_json_with_theme_routing(
    *,
    prompt: str,
    domain: SubjectDomainHint,
    course_mode: CourseMode,
    difficulty: DifficultyTier,
    batch_index: int,
    context_tokens: int,
    cached_content_name: str | None,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
) -> tuple[list[dict[str, Any]], str, int]:
    """Choisit le modèle via ModelRouter (vague #0 ultra-rapide sur Hydrogen, puis Neon/Argon)."""
    router = ModelRouter(settings)
    route = router.route(
        task=AiTaskKind.PROGRESSIVE_BATCH,
        domain=domain,
        course_mode=course_mode,
        difficulty=difficulty,
        batch_index=batch_index,
        context_tokens=context_tokens,
    )
    model_used = route.model_id
    thinking_budget = route.thinking_budget

    if _is_offline_demo_vertex(settings, vertex):
        return ([], model_used, thinking_budget)

    base_limit = max(120, int(settings.llm_timeout_seconds))
    req_timeout = min(base_limit, 180 if route.thinking_budget == 0 else 240)
    try:
        gen = vertex.generate_text(
            GenerationRequest(
                prompt=prompt,
                cached_content_name=cached_content_name,
                response_mime_type="application/json",
                timeout_seconds=req_timeout,
            ),
            route,
        )
    except AiProviderError:
        fast_route = router.route(
            task=AiTaskKind.PROGRESSIVE_BATCH,
            domain=SubjectDomainHint.GENERAL,
            course_mode=course_mode,
            difficulty=DifficultyTier.EASY,
            batch_index=0,
            context_tokens=context_tokens,
        )
        if fast_route.model_id == route.model_id and route.thinking_budget == 0:
            raise
        gen = vertex.generate_text(
            GenerationRequest(
                prompt=prompt,
                cached_content_name=cached_content_name,
                response_mime_type="application/json",
                timeout_seconds=min(base_limit, 180),
            ),
            fast_route,
        )
        model_used = fast_route.model_id
        thinking_budget = fast_route.thinking_budget

    items = _parse_json_list_lenient(gen.text)
    if not items:
        raise AiProviderError(
            f"Réponse JSON vide ou invalide de Google Vertex AI ({gen.model_id or model_used}).",
            provider="vertex_ai",
            operation="generate_workshop_json",
        )
    return (items, gen.model_id or model_used, thinking_budget)


def _extract_headings_from_text(text: str) -> list[str]:
    """Extrait les titres Markdown utiles d'un texte en ignorant les en-têtes techniques."""
    headings: list[str] = []
    seen: set[str] = set()
    for line in (text or "").splitlines():
        stripped = line.strip()
        if not stripped.startswith("#"):
            continue
        heading = re.sub(r"^#{1,4}\s*", "", stripped).strip()
        heading = re.sub(r"^\d+(?:\.\d+)*[.)]?\s*", "", heading).strip()
        heading = re.sub(r"\s*\[[A-Z0-9-]{3,24}\]\s*$", "", heading).strip()
        if (
            len(heading) < 4
            or heading.lower().startswith("page ")
            or heading.lower().startswith("dossier intégral")
            or heading.lower().startswith("aperçu ocr")
        ):
            continue
        key = heading.casefold()
        if key in seen:
            continue
        seen.add(key)
        headings.append(heading[:64].rstrip(" -:,;"))
    return headings


def _extract_fallback_focus_suggestions(
    context_markdown: str,
    theme_title: str,
    segments: list[Any] | None = None,
) -> list[dict[str, str]]:
    """Extrait jusqu'à 10 cibles de révision variées en tournant en round-robin sur tous les documents."""
    seen: set[str] = set()
    items: list[dict[str, str]] = []

    def _add_label(raw_label: str) -> bool:
        short_label = raw_label[:64].rstrip(" -:,;")
        key = short_label.casefold()
        if len(short_label) < 3 or key in seen:
            return False
        seen.add(key)
        items.append(
            {
                "label": short_label,
                "prompt": f"Cible uniquement la partie « {short_label} » (définitions, règles, exemples et pièges).",
            }
        )
        return True

    if segments and len(segments) > 1:
        per_doc_pools: list[list[str]] = []
        for seg in segments:
            seg_headings = _extract_headings_from_text(getattr(seg, "content", ""))
            seg_label = str(getattr(seg, "label", "") or "").strip()
            pool = list(seg_headings)
            if seg_label and seg_label.casefold() not in {h.casefold() for h in pool}:
                pool.insert(0, seg_label)
            if pool:
                per_doc_pools.append(pool)

        layer = 0
        while len(items) < 10 and per_doc_pools:
            progressed = False
            for pool in per_doc_pools:
                if layer < len(pool):
                    _add_label(pool[layer])
                    progressed = True
                    if len(items) >= 10:
                        break
            if not progressed:
                break
            layer += 1
    else:
        for heading in _extract_headings_from_text(context_markdown):
            _add_label(heading)
            if len(items) >= 10:
                break

    defaults = [
        (
            "Définitions clés",
            f"Cible uniquement les définitions essentielles de « {theme_title} ».",
        ),
        (
            "Règles & propriétés",
            f"Cible les règles, théorèmes et propriétés clés de « {theme_title} ».",
        ),
        (
            "Exemples d'application",
            f"Cible les exemples concrets et applications pratiques de « {theme_title} ».",
        ),
        (
            "Pièges & exceptions",
            f"Cible les exceptions, faux-amis et pièges classiques de « {theme_title} ».",
        ),
        (
            "Synthèse & comparaisons",
            f"Cible les comparaisons et distinctions entre notions proches dans « {theme_title} ».",
        ),
    ]
    for label, prompt in defaults:
        if len(items) >= 10:
            break
        if label.casefold() not in seen:
            seen.add(label.casefold())
            items.append({"label": label, "prompt": prompt})
    return items[:10]


def generate_workshop_focus_suggestions(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
) -> dict[str, Any]:
    """Génère 10 idées rapides de ciblage pour Flashcards & Quiz."""
    bundle = compile_theme_context_bundle(
        db, user_id=user_id, theme_id=theme_id, settings=settings
    )
    segments = collect_theme_content_segments(
        db,
        user_id=user_id,
        theme_id=theme_id,
        anchors_by_code=bundle.anchors_by_code,
    )
    clean_ctx = build_balanced_overview_context(
        segments,
        fallback_context=bundle.context_markdown,
        max_chars=32_000,
    )
    fallback = _extract_fallback_focus_suggestions(
        clean_ctx,
        bundle.theme_title,
        segments=segments,
    )

    router = ModelRouter(settings)
    route = router.route(
        task=AiTaskKind.TAXONOMY_AND_DRILL,
        domain=SubjectDomainHint.GENERAL,
        course_mode=CourseMode(bundle.course_mode),
        context_tokens=min(bundle.total_tokens, 16_000),
    )

    if _is_offline_demo_vertex(settings, vertex):
        return {
            "theme_id": theme_id,
            "model_used": route.model_id,
            "suggestions": fallback,
        }

    diversity_rule = ""
    doc_inventory = ""
    if len(segments) > 1:
        per_doc_min = max(1, 10 // len(segments))
        doc_lines = "\n".join(f"- Document {i + 1} : {seg.label}" for i, seg in enumerate(segments))
        doc_inventory = f"Documents distincts du cours ({len(segments)}) :\n{doc_lines}\n\n"
        diversity_rule = (
            f"RÈGLE DE VARIÉTÉ MULTI-DOCUMENTS (OBLIGATOIRE) : ce cours contient {len(segments)} documents "
            f"différents. Répartis tes 10 cibles de façon ÉQUILIBRÉE sur TOUS ces documents "
            f"(au moins {per_doc_min} cible(s) issue(s) de CHAQUE document, jamais concentrées sur le 1er document). "
            "Alterne les documents dans la liste pour que l'étudiant voie immédiatement toute la richesse du cours.\n"
        )

    system_instruction = (
        "Tu es un assistant pédagogique ultra-rapide. À partir d'un cours, tu proposes EXACTEMENT 10 "
        "cibles de révision précises, distinctes et variées (chapitres, sous-notions, règles, exceptions, méthodes, "
        "formules ou exercices types) pour que l'étudiant puisse lancer des Flashcards ou un Quiz ciblé.\n"
        f"{diversity_rule}"
        f"Langue : {bundle.native_language or 'fr'}.\n"
        'Réponds UNIQUEMENT en JSON strict : {"items": [{"label": "Titre court (3-6 mots)", "prompt": "Consigne précise de ciblage en 1 phrase"}]}'
    )
    user_prompt = (
        f"Thème : {bundle.theme_title}\n"
        f"{doc_inventory}"
        "Propose exactement 10 cibles distinctes et variées couvrant l'ensemble des parties/documents du cours ci-dessous.\n\n"
        f"Contenu du cours :\n{clean_ctx}"
    )

    suggestions: list[dict[str, str]] = []
    model_used = route.model_id
    try:
        gen = vertex.generate_text(
            GenerationRequest(
                prompt=user_prompt,
                system_instruction=system_instruction,
                response_mime_type="application/json",
                timeout_seconds=75,
            ),
            route,
        )
        model_used = gen.model_id or route.model_id
        raw_items = _parse_json_list_lenient(gen.text or "")
        seen: set[str] = set()
        for item in raw_items:
            label = " ".join(str(item.get("label") or "").strip().split())[:72]
            prompt_txt = " ".join(str(item.get("prompt") or "").strip().split())[:260]
            if not label or not prompt_txt or label.casefold() in seen:
                continue
            seen.add(label.casefold())
            suggestions.append({"label": label, "prompt": prompt_txt})
            if len(suggestions) >= 10:
                break
    except (AiProviderError, ValueError):
        suggestions = []

    if len(suggestions) < 10:
        seen = {s["label"].casefold() for s in suggestions}
        for fb in fallback:
            if fb["label"].casefold() not in seen:
                seen.add(fb["label"].casefold())
                suggestions.append(fb)
            if len(suggestions) >= 10:
                break

    return {
        "theme_id": theme_id,
        "model_used": model_used,
        "suggestions": suggestions[:10],
    }


def generate_flashcards_batch_5(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    difficulty: DifficultyTier,
    batch_index: int,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
    focus_prompt: str | None = None,
    total_batches: int | None = None,
    set_id: str | None = None,
    difficulty_level: int | None = None,
) -> dict[str, Any]:
    """Génère exactement un paquet de 5 flashcards rattachées à un set nommé."""
    effective_diff = (
        difficulty_tier_from_level_10(difficulty_level) if difficulty_level is not None else difficulty
    )
    card_set = resolve_flashcard_set(
        db,
        user_id=user_id,
        theme_id=theme_id,
        set_id=set_id,
        focus_prompt=focus_prompt,
        difficulty=effective_diff,
    )
    bundle = compile_theme_context_bundle(
        db, user_id=user_id, theme_id=theme_id, settings=settings
    )
    existing_cards = (
        db.execute(
            select(Flashcard).where(
                Flashcard.user_id == user_id,
                Flashcard.theme_id == theme_id,
                Flashcard.deleted_at.is_(None),
            )
        )
        .scalars()
        .all()
    )
    seen_fronts = {c.front_markdown.strip().casefold() for c in existing_cards}

    subject_name = _resolve_subject_name_for_theme(db, theme_id)
    domain = _domain_for_bundle(
        bundle.context_markdown,
        bundle.course_mode,
        subject_name=subject_name,
        theme_title=bundle.theme_title,
    )

    is_lang = bundle.course_mode == CourseMode.LANGUAGE.value
    card_kind = "bilingual" if is_lang else "standard"
    batch_size = settings.progressive_batch_size

    segments = collect_theme_content_segments(
        db,
        user_id=user_id,
        theme_id=theme_id,
        anchors_by_code=bundle.anchors_by_code,
    )
    coverage_plan = build_batch_coverage_plan(
        segments=segments,
        fallback_context=bundle.context_markdown,
        batch_index=batch_index,
        total_batches=total_batches,
        focus_prompt=focus_prompt,
    )
    prompt = build_flashcards_generation_prompt(
        subject_name=subject_name,
        theme_title=bundle.theme_title,
        difficulty=effective_diff,
        difficulty_level=difficulty_level,
        batch_size=batch_size,
        native_language=bundle.native_language,
        target_language=bundle.target_language,
        is_language_course=is_lang,
        excluded_fronts=list(seen_fronts),
        clean_context=coverage_plan.context_markdown,
        self_contained_rules=SELF_CONTAINED_FLASHCARD_RULES,
        focus_prompt=focus_prompt,
        coverage_directive=coverage_plan.coverage_directive,
        include_scientific_diagrams=(domain == SubjectDomainHint.STEM and not is_lang),
    )

    raw_generated, model_used, thinking_budget = _generate_workshop_json_with_theme_routing(
        prompt=prompt,
        domain=domain,
        course_mode=CourseMode(bundle.course_mode),
        difficulty=effective_diff,
        batch_index=batch_index,
        context_tokens=bundle.total_tokens,
        cached_content_name=None if coverage_plan.coverage_directive else bundle.cached_content_name,
        settings=settings,
        vertex=vertex,
    )

    if raw_generated:
        filtered = [
            item
            for item in raw_generated
            if not is_vague_or_meta_question(
                clean_self_contained_text(str(item.get("front") or item.get("question") or ""))
            )
        ]
        raw_generated = filtered or raw_generated

    if not raw_generated:
        if not _is_offline_demo_vertex(settings, vertex):
            raise AiProviderError(
                f"Aucune flashcard valide générée par Google Vertex AI ({model_used}).",
                provider="vertex_ai",
                operation="generate_flashcards_batch_5",
            )
        anchor_items = list(bundle.anchors_by_code.values())
        concept_pairs = _extract_course_concept_pairs(bundle.context_markdown, anchor_items)
        for offset in range(batch_size):
            idx = batch_index * batch_size + offset
            if concept_pairs:
                concept_title, excerpt, code_str = concept_pairs[idx % len(concept_pairs)]
                cycle_num = idx // max(1, len(concept_pairs))
                front = (
                    f"Traduire et employer en contexte ({bundle.native_language} → {bundle.target_language}) : **{concept_title}** (#{idx + 1})"
                    if is_lang
                    else build_specific_fallback_question(
                        concept_title=concept_title,
                        statement=excerpt,
                        theme_title=bundle.theme_title,
                        idx=idx,
                        cycle_num=cycle_num,
                    )
                )
                back = excerpt
            else:
                front = f"Citer une définition précise et son application directe dans « {bundle.theme_title} » (#{idx + 1})."
                back = f"Synthèse essentielle de {bundle.theme_title}."
                code_str = ""
            raw_generated.append({"front": front, "back": back, "anchor_code": code_str})

    created_cards: list[Flashcard] = []
    for item in raw_generated:
        if len(created_cards) >= batch_size:
            break
        raw_front = (
            item.get("front")
            or item.get("question")
            or item.get("recto")
            or item.get("terme")
            or item.get("term")
            or ""
        )
        raw_back = (
            item.get("back")
            or item.get("reponse")
            or item.get("réponse")
            or item.get("answer")
            or item.get("verso")
            or item.get("definition")
            or item.get("définition")
            or ""
        )
        raw_expl = str(item.get("explication") or item.get("explanation") or "").strip()
        front_txt = clean_self_contained_text(str(raw_front))
        back_txt = clean_self_contained_text(str(raw_back))
        if raw_expl:
            expl_clean = clean_self_contained_text(raw_expl)
            if expl_clean and expl_clean.casefold() not in back_txt.casefold():
                back_txt = f"{back_txt}\n\n{expl_clean}"
        if not front_txt or not back_txt or front_txt.casefold() in seen_fronts:
            continue
        seen_fronts.add(front_txt.casefold())
        cand_code = str(item.get("anchor_code") or "").strip()
        valid_code = cand_code if cand_code in bundle.anchors_by_code else None
        fc = Flashcard(
            user_id=user_id,
            theme_id=theme_id,
            card_kind=card_kind,
            difficulty_tier=(
                difficulty.value if difficulty != DifficultyTier.ADAPTIVE else "medium"
            ),
            front_markdown=front_txt,
            back_markdown=back_txt,
            source_anchor_code=valid_code,
            set_id=card_set.id,
        )
        db.add(fc)
        created_cards.append(fc)

    db.flush()
    return {
        "batch_index": batch_index,
        "model_used": model_used,
        "thinking_budget": thinking_budget,
        "set": serialize_flashcard_set(card_set, card_count=None),
        "cards": [_serialize_flashcard(c) for c in created_cards],
    }


def _as_fsrs_state(raw: str) -> FsrsState:
    if raw in ("new", "learning", "review", "relearning"):
        return raw
    return "new"


def review_flashcard_fsrs(
    db: Session,
    *,
    user_id: str,
    flashcard_id: str,
    rating: FsrsRating,
) -> dict[str, Any]:
    card = db.execute(
        select(Flashcard).where(
            Flashcard.id == flashcard_id,
            Flashcard.user_id == user_id,
            Flashcard.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if card is None:
        raise ValueError("Flashcard introuvable.")

    snap = FsrsCardSnapshot(
        stability=card.stability,
        difficulty=card.difficulty,
        reps=card.reps,
        lapses=card.lapses,
        fsrs_state=_as_fsrs_state(card.fsrs_state),
        last_reviewed_at=card.last_reviewed_at,
        due_at=card.due_at,
    )
    updated = schedule_fsrs_review(snap, rating=rating)
    card.stability = updated.stability
    card.difficulty = updated.difficulty
    card.reps = updated.reps
    card.lapses = updated.lapses
    card.fsrs_state = updated.fsrs_state
    card.last_reviewed_at = updated.last_reviewed_at
    card.due_at = updated.due_at
    card.updated_at = utc_now()
    db.flush()
    return _serialize_flashcard(card)


def create_custom_flashcard(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    front_markdown: str,
    back_markdown: str,
    difficulty_tier: str = "medium",
    set_id: str | None = None,
) -> dict[str, Any]:
    """Crée manuellement une carte FSRS recto/verso (100 % hors-ligne, zéro appel IA)."""
    theme = db.execute(
        select(Theme).where(
            Theme.id == theme_id,
            Theme.user_id == user_id,
            Theme.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if theme is None:
        raise ValueError("Thème introuvable ou non autorisé.")

    front_clean = front_markdown.strip()
    back_clean = back_markdown.strip()
    if not front_clean or not back_clean:
        raise ValueError("Le recto et le verso de la flashcard sont obligatoires.")

    valid_set_id: str | None = None
    if set_id:
        owned_set = db.execute(
            select(FlashcardSet).where(
                FlashcardSet.id == set_id,
                FlashcardSet.user_id == user_id,
                FlashcardSet.theme_id == theme_id,
                FlashcardSet.deleted_at.is_(None),
            )
        ).scalar_one_or_none()
        if owned_set is not None:
            valid_set_id = owned_set.id

    tier = difficulty_tier if difficulty_tier in ("easy", "medium", "hard") else "medium"
    card_kind = "bilingual" if theme.course_mode == CourseMode.LANGUAGE.value else "standard"
    fc = Flashcard(
        user_id=user_id,
        theme_id=theme_id,
        card_kind=card_kind,
        difficulty_tier=tier,
        front_markdown=front_clean,
        back_markdown=back_clean,
        set_id=valid_set_id,
    )
    db.add(fc)
    db.flush()
    return _serialize_flashcard(fc)


def update_custom_flashcard(
    db: Session,
    *,
    user_id: str,
    flashcard_id: str,
    front_markdown: str | None = None,
    back_markdown: str | None = None,
) -> dict[str, Any]:
    """Modifie manuellement le recto et/ou le verso d'une flashcard FSRS existante (100 % hors-ligne)."""
    card = db.execute(
        select(Flashcard).where(
            Flashcard.id == flashcard_id,
            Flashcard.user_id == user_id,
            Flashcard.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if card is None:
        raise ValueError("Flashcard introuvable.")

    if front_markdown is not None:
        clean_front = front_markdown.strip()
        if not clean_front:
            raise ValueError("Le recto de la flashcard ne peut pas être vide.")
        card.front_markdown = clean_front
    if back_markdown is not None:
        clean_back = back_markdown.strip()
        if not clean_back:
            raise ValueError("Le verso de la flashcard ne peut pas être vide.")
        card.back_markdown = clean_back
    card.updated_at = utc_now()
    db.flush()
    return _serialize_flashcard(card)


def create_image_occlusion_flashcard(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    figure_anchor_id: str,
    masks: list[dict[str, Any]] | None,
    difficulty: DifficultyTier = DifficultyTier.MEDIUM,
) -> dict[str, Any]:
    """Crée une carte d'occlusion visuelle sur schéma scanné intégrée au planificateur FSRS."""
    fig_anc = db.execute(
        select(CitationAnchor).where(
            CitationAnchor.id == figure_anchor_id,
            CitationAnchor.user_id == user_id,
            CitationAnchor.theme_id == theme_id,
            CitationAnchor.locator_kind == AnchorLocatorKind.FIGURE.value,
        )
    ).scalar_one_or_none()
    if fig_anc is None:
        raise ValueError("Figure source introuvable dans ce thème.")

    resolved_masks = masks or [
        {"id": "m1", "x_pct": 18, "y_pct": 22, "w_pct": 26, "h_pct": 12, "label": "Légende A"},
        {"id": "m2", "x_pct": 56, "y_pct": 60, "w_pct": 28, "h_pct": 12, "label": "Légende B"},
    ]
    labels_txt = ", ".join(str(m.get("label") or "Zone") for m in resolved_masks)
    fig_caption = clean_self_contained_text(fig_anc.verbatim_excerpt.splitlines()[0][:140])
    front_prompt = (
        f"Identifier les zones masquées sur ce schéma ({fig_caption})"
        if fig_caption
        else "Identifier les zones masquées sur le schéma affiché ci-dessous"
    )
    fc = Flashcard(
        user_id=user_id,
        theme_id=theme_id,
        course_id=fig_anc.course_id,
        card_kind="image_occlusion",
        difficulty_tier=difficulty.value if difficulty != DifficultyTier.ADAPTIVE else "medium",
        front_markdown=front_prompt,
        back_markdown=f"Légendes exactes des zones masquées : **{labels_txt}**",
        source_anchor_code=fig_anc.anchor_code,
        occlusion_figure_anchor_id=fig_anc.id,
        occlusion_masks_json=resolved_masks,
    )
    db.add(fc)
    db.flush()
    return _serialize_flashcard(fc)


def generate_quiz_batch_5(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    difficulty: DifficultyTier,
    batch_index: int,
    exam_mode: bool,
    time_limit_seconds: int | None,
    session_id: str | None,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
    focus_prompt: str | None = None,
    total_batches: int | None = None,
    difficulty_level: int | None = None,
) -> dict[str, Any]:
    """Génère 5 questions de quiz par paquet."""
    effective_diff = (
        difficulty_tier_from_level_10(difficulty_level) if difficulty_level is not None else difficulty
    )
    bundle = compile_theme_context_bundle(
        db, user_id=user_id, theme_id=theme_id, settings=settings
    )
    subject_name = _resolve_subject_name_for_theme(db, theme_id)
    domain = _domain_for_bundle(
        bundle.context_markdown,
        bundle.course_mode,
        subject_name=subject_name,
        theme_title=bundle.theme_title,
    )

    batch_size = settings.progressive_batch_size
    questions: list[dict[str, Any]] = []
    is_lang = bundle.course_mode == CourseMode.LANGUAGE.value

    existing_stems: list[str] = []
    if session_id:
        existing_sess = db.execute(
            select(PracticeSession).where(
                PracticeSession.id == session_id,
                PracticeSession.user_id == user_id,
            )
        ).scalar_one_or_none()
        if existing_sess is not None and existing_sess.items_json:
            existing_stems = [
                str(it.get("stem") or "").strip()
                for it in list(existing_sess.items_json)
                if isinstance(it, dict) and str(it.get("stem") or "").strip()
            ]
    seen_stems = {s.casefold() for s in existing_stems}

    segments = collect_theme_content_segments(
        db,
        user_id=user_id,
        theme_id=theme_id,
        anchors_by_code=bundle.anchors_by_code,
    )
    coverage_plan = build_batch_coverage_plan(
        segments=segments,
        fallback_context=bundle.context_markdown,
        batch_index=batch_index,
        total_batches=total_batches,
        focus_prompt=focus_prompt,
    )
    prompt = build_quiz_generation_prompt(
        subject_name=subject_name,
        theme_title=bundle.theme_title,
        difficulty=effective_diff,
        difficulty_level=difficulty_level,
        batch_size=batch_size,
        native_language=bundle.native_language,
        target_language=bundle.target_language,
        is_language_course=is_lang,
        clean_context=coverage_plan.context_markdown,
        self_contained_rules=SELF_CONTAINED_QUIZ_RULES,
        excluded_stems=existing_stems,
        focus_prompt=focus_prompt,
        coverage_directive=coverage_plan.coverage_directive,
        include_scientific_diagrams=(domain == SubjectDomainHint.STEM and not is_lang),
    )

    raw_quiz, model_used, _ = _generate_workshop_json_with_theme_routing(
        prompt=prompt,
        domain=domain,
        course_mode=CourseMode(bundle.course_mode),
        difficulty=effective_diff,
        batch_index=batch_index,
        context_tokens=bundle.total_tokens,
        cached_content_name=None if coverage_plan.coverage_directive else bundle.cached_content_name,
        settings=settings,
        vertex=vertex,
    )

    for idx, raw_q in enumerate(raw_quiz, start=1):
        if len(questions) >= batch_size:
            break
        sanitized_q = sanitize_quiz_question_dict(raw_q)
        stem = str(sanitized_q.get("stem") or "").strip()
        raw_choices = [
            str(c).strip() for c in (sanitized_q.get("choices") or []) if str(c).strip()
        ]
        correct = str(sanitized_q.get("correct_answer") or "").strip()
        if stem and raw_choices and correct and stem.casefold() not in seen_stems:
            seen_stems.add(stem.casefold())
            shuffled_choices, final_correct = validate_and_shuffle_quiz_options(
                stem=stem,
                choices=raw_choices,
                correct_answer=correct,
                seed_hint=f"{theme_id}:{batch_index}:{idx}",
                allow_generic_fallback=False,
            )
            if len(shuffled_choices) < 2:
                continue
            code_cand = str(raw_q.get("anchor_code") or "").strip()
            questions.append(
                {
                    "id": f"b{batch_index}-q{idx}",
                    "question_type": str(raw_q.get("question_type") or "mcq"),
                    "stem": stem,
                    "choices": shuffled_choices,
                    "correct_answer": final_correct,
                    "explanation": str(sanitized_q.get("explanation") or ""),
                    "anchor_code": code_cand if code_cand in bundle.anchors_by_code else None,
                }
            )

    if not questions:
        anchors = list(bundle.anchors_by_code.values())
        concept_pairs = _extract_course_concept_pairs(bundle.context_markdown, anchors)
        for offset in range(batch_size):
            q_num = batch_index * batch_size + offset + 1
            if concept_pairs:
                concept_title, fact, code = concept_pairs[(q_num - 1) % len(concept_pairs)]
                other_facts = [
                    ex for t, ex, _ in concept_pairs if t != concept_title and ex != fact
                ]
            else:
                concept_title, fact, code = bundle.theme_title, bundle.theme_title, None
                other_facts = []
            distractors = (
                other_facts[:3]
                + [
                    f"La réciproque inverse non vérifiée de « {concept_title} »",
                    f"Une relation valable uniquement hors des hypothèses de « {concept_title} »",
                    f"L'opposé algébrique ou logique de la propriété caractérisant « {concept_title} »",
                ]
            )[:3]
            raw_choices = [
                truncate_at_sentence_boundary(fact, max_chars=230),
                *[truncate_at_sentence_boundary(d, max_chars=230) for d in distractors],
            ]
            stem_txt = (
                f"Dans le cadre de « {bundle.theme_title} », quelle proposition définit ou "
                f"caractérise exactement « {concept_title} » ?"
            )
            sanitized_fb = sanitize_quiz_question_dict(
                {
                    "id": f"b{batch_index}-q{q_num}",
                    "question_type": "mcq",
                    "stem": stem_txt,
                    "choices": raw_choices,
                    "correct_answer": raw_choices[0],
                    "explanation": f"Justification : {fact}",
                    "anchor_code": code or None,
                }
            )
            shuffled_choices, final_correct = validate_and_shuffle_quiz_options(
                stem=str(sanitized_fb["stem"]),
                choices=list(sanitized_fb["choices"]),
                correct_answer=str(sanitized_fb["correct_answer"]),
                seed_hint=f"{theme_id}:{batch_index}:{q_num}",
            )
            sanitized_fb["choices"] = shuffled_choices
            sanitized_fb["correct_answer"] = final_correct
            questions.append(sanitized_fb)

    if session_id:
        sess = db.execute(
            select(PracticeSession).where(
                PracticeSession.id == session_id,
                PracticeSession.user_id == user_id,
            )
        ).scalar_one_or_none()
        if sess is None:
            raise ValueError("Session de quiz introuvable.")
        sess.items_json = list(sess.items_json or []) + questions
        sess.updated_at = utc_now()
    else:
        sess = PracticeSession(
            user_id=user_id,
            theme_id=theme_id,
            workshop_kind="exam" if exam_mode else "quiz",
            difficulty_tier=difficulty.value,
            time_limit_seconds=time_limit_seconds if exam_mode else None,
            items_json=questions,
            answers_json={},
        )
        db.add(sess)
    db.flush()

    return {
        "session_id": sess.id,
        "batch_index": batch_index,
        "model_used": model_used,
        "questions": questions,
    }


def grade_quiz_submission_and_record_mistakes(
    db: Session,
    *,
    user_id: str,
    session_id: str,
    answers: dict[str, str],
) -> dict[str, Any]:
    """Corrige les réponses, alimente le carnet Questions Ratées et met à jour les maîtrises."""
    sess = db.execute(
        select(PracticeSession).where(
            PracticeSession.id == session_id,
            PracticeSession.user_id == user_id,
        )
    ).scalar_one_or_none()
    if sess is None:
        raise ValueError("Session d'atelier introuvable.")

    items = list(sess.items_json or [])
    if not items:
        raise ValueError("Aucune question dans cette session.")

    correct_count = 0
    graded_items: list[dict[str, Any]] = []
    newly_logged_mistakes = 0
    now = utc_now()

    for q in items:
        sanitized_q = sanitize_quiz_question_dict(q)
        qid = str(sanitized_q.get("id") or "")
        expected = str(sanitized_q.get("correct_answer") or "").strip()
        raw_expected = str(q.get("correct_answer") or "").strip()
        given = str(answers.get(qid) or "").strip()
        cleaned_given = clean_self_contained_text(given).strip()
        is_ok = bool(given) and (
            given.casefold() == expected.casefold()
            or given.casefold() == raw_expected.casefold()
            or cleaned_given.casefold() == expected.casefold()
        )
        if is_ok:
            correct_count += 1
        else:
            clean_stem_val = str(sanitized_q.get("stem") or "")
            existing_err = (
                db.execute(
                    select(FailedQuestionEntry).where(
                        FailedQuestionEntry.user_id == user_id,
                        FailedQuestionEntry.theme_id == sess.theme_id,
                        FailedQuestionEntry.question_stem == clean_stem_val,
                    )
                )
                .scalars()
                .first()
            )
            if existing_err is None:
                db.add(
                    FailedQuestionEntry(
                        user_id=user_id,
                        theme_id=sess.theme_id,
                        question_stem=clean_stem_val,
                        choices_json=list(sanitized_q.get("choices") or []),
                        correct_answer=expected,
                        wrong_user_answer=cleaned_given or given or "(Sans réponse)",
                        explanation_markdown=str(sanitized_q.get("explanation") or ""),
                        anchor_code=q.get("anchor_code"),
                        difficulty_tier=sess.difficulty_tier,
                        consecutive_correct=0,
                        mastered=False,
                        next_review_at=now + timedelta(days=1),
                    )
                )
                newly_logged_mistakes += 1
            else:
                existing_err.wrong_user_answer = cleaned_given or given or "(Sans réponse)"
                existing_err.consecutive_correct = 0
                existing_err.mastered = False
                existing_err.next_review_at = now + timedelta(days=1)
                existing_err.updated_at = now

        failed_entry_id = q.get("failed_entry_id")
        if is_ok and isinstance(failed_entry_id, str):
            f_entry = db.get(FailedQuestionEntry, failed_entry_id)
            if f_entry is not None and f_entry.user_id == user_id:
                f_entry.consecutive_correct += 1
                if f_entry.consecutive_correct >= 2:
                    f_entry.mastered = True
                else:
                    f_entry.next_review_at = now + timedelta(days=3)
                f_entry.updated_at = now

        graded_items.append(
            {
                "id": qid,
                "is_correct": is_ok,
                "user_answer": given,
                "correct_answer": expected,
                "explanation": q.get("explanation"),
                "anchor_code": q.get("anchor_code"),
            }
        )

    score_pct = round((correct_count / len(items)) * 100.0, 1)
    sess.answers_json = answers
    sess.score_pct = score_pct
    sess.status = "completed"
    sess.feedback_json = {"graded": graded_items, "new_mistakes_logged": newly_logged_mistakes}
    sess.updated_at = now
    db.flush()

    return {
        "session_id": sess.id,
        "score_pct": score_pct,
        "correct_count": correct_count,
        "total_count": len(items),
        "new_mistakes_logged": newly_logged_mistakes,
        "graded": graded_items,
    }


def convert_failed_question_to_flashcard(
    db: Session,
    *,
    user_id: str,
    failed_entry_id: str,
) -> dict[str, Any]:
    """Pont 1 clic Question Ratée -> Flashcard FSRS ciblée sur la lacune."""
    entry = db.execute(
        select(FailedQuestionEntry).where(
            FailedQuestionEntry.id == failed_entry_id,
            FailedQuestionEntry.user_id == user_id,
        )
    ).scalar_one_or_none()
    if entry is None:
        raise ValueError("Question ratée introuvable.")

    clean_stem = clean_self_contained_text(entry.question_stem)
    clean_ans = clean_self_contained_text(entry.correct_answer)
    clean_exp = clean_self_contained_text(entry.explanation_markdown)
    fc = Flashcard(
        user_id=user_id,
        theme_id=entry.theme_id,
        card_kind="standard",
        difficulty_tier=(
            entry.difficulty_tier
            if entry.difficulty_tier in ("easy", "medium", "hard")
            else "medium"
        ),
        front_markdown=clean_stem,
        back_markdown=f"**Réponse exacte :** {clean_ans}\n\n{clean_exp}".strip(),
        source_anchor_code=entry.anchor_code,
        difficulty=6.8,
    )
    db.add(fc)
    db.flush()
    entry.linked_flashcard_id = fc.id
    entry.updated_at = utc_now()
    db.flush()
    return _serialize_flashcard(fc)


def evaluate_blank_page_recall(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    student_recall_text: str,
    settings: AppSettings,
    vertex: VertexGenAiAdapter | None = None,
) -> dict[str, Any]:
    """Atelier 'Page Blanche' : évalue sémantiquement le rappel libre -> carte thermique V/O/R."""
    bundle = compile_theme_context_bundle(
        db, user_id=user_id, theme_id=theme_id, settings=settings
    )
    heatmap: list[dict[str, Any]] = []
    green_n = orange_n = red_n = 0

    if not _is_offline_demo_vertex(settings, vertex) and vertex is not None:
        clean_ctx = build_theme_coverage_context(
            db, user_id=user_id, theme_id=theme_id, bundle=bundle, max_chars=60_000
        ).context_markdown
        prompt = (
            "Tu es un Correcteur Pédagogique Expert (évaluation sémantique d'une Page Blanche).\n"
            f"Thème : {bundle.theme_title} · Langue : {bundle.native_language}.\n"
            "Compare le rappel libre de l'élève au cours complet.\n"
            "RÈGLES CRITIQUES :\n"
            "- Valorise la COMPREHENSION RÉELLE : si l'élève reformule correctement une idée avec ses propres mots "
            "ou une formule équivalente, classe-la en 'green' (même sans les mots exacts du cours).\n"
            "- Classe en 'orange' les notions partiellement rappelées ou imprécises.\n"
            "- Classe en 'red' les notions essentielles oubliées ou fausses.\n"
            "- Extrais 5 à 10 notions clés distinctes du cours.\n"
            "- Pour chaque notion, donne un `concept_excerpt` clair et autonome (1-2 phrases, LaTeX `$...$` autorisé), "
            "un `feedback` court (1 phrase sur ce que l'élève a bien dit ou oublié), `status` ('green'|'orange'|'red'), "
            "`coverage_pct` (0..100) et `anchor_code` optionnel.\n"
            'Réponds UNIQUEMENT en JSON strict : {"items": [{"anchor_code": "", "status": "green"|"orange"|"red", '
            '"concept_excerpt": "...", "feedback": "...", "coverage_pct": 85}]}\n\n'
            f"Rappel de l'élève :\n{student_recall_text[:12_000]}\n\n"
            f"Cours de référence :\n{clean_ctx}"
        )
        router = ModelRouter(settings)
        route = router.route(
            task=AiTaskKind.PERSONA_CHAT,
            domain=SubjectDomainHint.GENERAL,
            course_mode=CourseMode(bundle.course_mode),
            difficulty=DifficultyTier.MEDIUM,
            context_tokens=bundle.total_tokens,
        )
        gen = vertex.generate_text(
            GenerationRequest(
                prompt=prompt,
                cached_content_name=bundle.cached_content_name,
                response_mime_type="application/json",
            ),
            route,
        )
        raw_items = _parse_json_list_lenient(gen.text)
        for idx, item in enumerate(raw_items[:12], start=1):
            excerpt = clean_self_contained_text(str(item.get("concept_excerpt") or ""))
            if not excerpt:
                continue
            status_val = str(item.get("status") or "red").strip().lower()
            if status_val not in ("green", "orange", "red"):
                status_val = "orange"
            if status_val == "green":
                green_n += 1
            elif status_val == "orange":
                orange_n += 1
            else:
                red_n += 1
            raw_cov = item.get("coverage_pct")
            cov = (
                round(float(max(0.0, min(100.0, raw_cov))), 1)
                if isinstance(raw_cov, (int, float))
                else (90.0 if status_val == "green" else (50.0 if status_val == "orange" else 0.0))
            )
            cand_code = str(item.get("anchor_code") or "").strip()
            valid_code = cand_code if cand_code in bundle.anchors_by_code else f"Notion {idx}"
            heatmap.append(
                {
                    "anchor_code": valid_code,
                    "status": status_val,
                    "concept_excerpt": excerpt,
                    "feedback": clean_self_contained_text(str(item.get("feedback") or "")),
                    "coverage_pct": cov,
                }
            )

    if not heatmap:
        student_tokens = {w.casefold() for w in _WORD_RE.findall(student_recall_text)}
        for code, anc in list(bundle.anchors_by_code.items())[:25]:
            if anc.locator_kind == AnchorLocatorKind.FIGURE.value:
                continue
            purged = clean_self_contained_text(
                strip_figure_descriptions_from_markdown(anc.verbatim_excerpt)
            )
            anc_tokens = {w.casefold() for w in _WORD_RE.findall(purged)}
            if not anc_tokens:
                continue
            coverage = len(student_tokens & anc_tokens) / max(1, min(len(anc_tokens), 10))
            if coverage >= 0.45:
                zone = "green"
                green_n += 1
            elif coverage >= 0.15:
                zone = "orange"
                orange_n += 1
            else:
                zone = "red"
                red_n += 1
            heatmap.append(
                {
                    "anchor_code": code,
                    "status": zone,
                    "concept_excerpt": truncate_at_sentence_boundary(purged, max_chars=180),
                    "feedback": "",
                    "coverage_pct": round(min(1.0, coverage) * 100.0, 1),
                }
            )

    total_z = max(1, green_n + orange_n + red_n)
    mastery_score = round(((green_n + 0.5 * orange_n) / total_z) * 100.0, 1)

    sess = PracticeSession(
        user_id=user_id,
        theme_id=theme_id,
        workshop_kind="blank_page",
        status="completed",
        items_json=heatmap,
        answers_json={"recall_text": student_recall_text},
        score_pct=mastery_score,
        feedback_json={"green": green_n, "orange": orange_n, "red": red_n},
    )
    db.add(sess)
    db.flush()

    return {
        "session_id": sess.id,
        "score_pct": mastery_score,
        "counts": {"green": green_n, "orange": orange_n, "red": red_n},
        "heatmap": heatmap,
    }


def _parse_json_object_lenient(raw_text: str) -> dict[str, Any] | None:
    parsed = parse_llm_json_object(raw_text, allow_single_element_list=True)
    return parsed or None


def create_saboteur_find_error_challenge(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    settings: AppSettings,
    vertex: VertexGenAiAdapter | None = None,
) -> dict[str, Any]:
    """Atelier 'Trouver l'Erreur' (Saboteur Pédagogique) : énoncé cohérent contenant une erreur subtile."""
    bundle = compile_theme_context_bundle(
        db, user_id=user_id, theme_id=theme_id, settings=settings
    )
    challenge: dict[str, Any] | None = None

    if not _is_offline_demo_vertex(settings, vertex) and vertex is not None:
        subject_name = _resolve_subject_name_for_theme(db, theme_id)
        domain = _domain_for_bundle(
            bundle.context_markdown,
            bundle.course_mode,
            subject_name=subject_name,
            theme_title=bundle.theme_title,
        )
        clean_ctx = build_theme_coverage_context(
            db, user_id=user_id, theme_id=theme_id, bundle=bundle, max_chars=60_000
        ).context_markdown
        prompt = build_saboteur_challenge_prompt(
            subject_name=subject_name,
            theme_title=bundle.theme_title,
            native_language=bundle.native_language,
            clean_context=clean_ctx,
        )
        router = ModelRouter(settings)
        route = router.route(
            task=AiTaskKind.PERSONA_CHAT,
            domain=domain,
            course_mode=CourseMode(bundle.course_mode),
            difficulty=DifficultyTier.MEDIUM,
            context_tokens=bundle.total_tokens,
        )
        gen = vertex.generate_text(
            GenerationRequest(
                prompt=prompt,
                cached_content_name=bundle.cached_content_name,
                response_mime_type="application/json",
            ),
            route,
        )
        parsed = _parse_json_object_lenient(gen.text)
        sabotaged_raw = str(
            (parsed or {}).get("sabotaged_markdown")
            or (parsed or {}).get("sabotaged_text")
            or (parsed or {}).get("challenge")
            or ""
        ).strip()
        if not parsed or not sabotaged_raw:
            raise AiProviderError(
                f"Défi Saboteur invalide retourné par Google Vertex AI ({gen.model_id or route.model_id}).",
                provider="vertex_ai",
                operation="create_saboteur_find_error_challenge",
            )
        cand_code = str(parsed.get("anchor_code") or "").strip()
        challenge = {
            "sabotaged_markdown": clean_self_contained_text(sabotaged_raw),
            "hidden_flaw": clean_self_contained_text(str(parsed.get("hidden_flaw") or "")),
            "reference_truth": clean_self_contained_text(str(parsed.get("reference_truth") or "")),
            "anchor_code": cand_code if cand_code in bundle.anchors_by_code else None,
        }

    if challenge is None:
        anchors = [
            a
            for a in bundle.anchors_by_code.values()
            if a.locator_kind != AnchorLocatorKind.FIGURE.value
        ]
        concept_pairs = _extract_course_concept_pairs(bundle.context_markdown, anchors)
        if concept_pairs:
            _, true_statement, code = concept_pairs[0]
        else:
            target_anc = anchors[0] if anchors else None
            true_statement = (
                clean_self_contained_text(target_anc.verbatim_excerpt)[:220]
                if target_anc
                else f"Principe fondamental de {bundle.theme_title}"
            )
            code = target_anc.anchor_code if target_anc else None
        sabotaged_text = (
            f"Considérons le raisonnement suivant sur « {bundle.theme_title} ».\n"
            f"On rappelle d'abord la propriété : {true_statement}\n"
            "Cependant, en inversant systématiquement l'ordre des termes et en supprimant la condition initiale, "
            "le résultat resterait toujours identique dans tous les cas particuliers.\n"
            "On pourrait donc appliquer cette formule sans vérifier aucune hypothèse préalable."
        )
        challenge = {
            "sabotaged_markdown": sabotaged_text,
            "hidden_flaw": "Inversion abusive de l'ordre des termes et omission de la condition de validité.",
            "reference_truth": true_statement,
            "anchor_code": code,
        }

    sess = PracticeSession(
        user_id=user_id,
        theme_id=theme_id,
        workshop_kind="find_error",
        status="active",
        items_json=[challenge],
        answers_json={},
    )
    db.add(sess)
    db.flush()
    return {
        "session_id": sess.id,
        "sabotaged_markdown": challenge["sabotaged_markdown"],
        "anchor_hint": challenge["anchor_code"],
    }


def verify_saboteur_correction(
    db: Session,
    *,
    user_id: str,
    session_id: str,
    student_diagnosis: str,
    settings: AppSettings | None = None,
    vertex: VertexGenAiAdapter | None = None,
) -> dict[str, Any]:
    sess = db.execute(
        select(PracticeSession).where(
            PracticeSession.id == session_id,
            PracticeSession.user_id == user_id,
            PracticeSession.workshop_kind == "find_error",
        )
    ).scalar_one_or_none()
    if sess is None or not sess.items_json:
        raise ValueError("Défi Saboteur introuvable.")

    challenge = sess.items_json[0]
    spotted = len(student_diagnosis.strip()) >= 12
    score_pct = 100.0 if spotted else 30.0
    feedback = ""

    if (
        settings is not None
        and not _is_offline_demo_vertex(settings, vertex)
        and vertex is not None
    ):
        theme = db.get(Theme, sess.theme_id)
        native_lang = theme.native_language if theme is not None and theme.native_language else "fr"
        prompt = build_saboteur_verify_prompt(
            sabotaged_markdown=str(challenge.get("sabotaged_markdown") or ""),
            hidden_flaw=str(challenge.get("hidden_flaw") or ""),
            reference_truth=str(challenge.get("reference_truth") or ""),
            student_diagnosis=student_diagnosis,
            native_language=native_lang,
        )
        router = ModelRouter(settings)
        route = router.route(task=AiTaskKind.TAXONOMY_AND_DRILL, context_tokens=2_000)
        gen = vertex.generate_text(
            GenerationRequest(prompt=prompt, response_mime_type="application/json"),
            route,
        )
        parsed = _parse_json_object_lenient(gen.text)
        if not parsed:
            raise AiProviderError(
                "Réponse de vérification Saboteur invalide depuis Google Vertex AI.",
                provider="vertex_ai",
                operation="verify_saboteur_correction",
            )
        spotted = bool(parsed.get("spotted", False))
        raw_score = parsed.get("score_pct")
        if isinstance(raw_score, (int, float)):
            score_pct = float(max(0, min(100, raw_score)))
        else:
            score_pct = 100.0 if spotted else 20.0
        feedback = clean_self_contained_text(str(parsed.get("feedback") or ""))

    sess.status = "completed"
    sess.answers_json = {"diagnosis": student_diagnosis}
    sess.score_pct = score_pct
    sess.updated_at = utc_now()
    db.flush()
    return {
        "session_id": sess.id,
        "spotted": spotted,
        "score_pct": sess.score_pct,
        "feedback": feedback,
        "hidden_flaw": challenge.get("hidden_flaw"),
        "reference_truth": challenge.get("reference_truth"),
        "anchor_code": challenge.get("anchor_code"),
    }


def generate_rapid_drill_burst(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    settings: AppSettings,
    vertex: VertexGenAiAdapter | None = None,
) -> dict[str, Any]:
    """Mode 'Drill' en rafale sur Gemini 4 Hydrogen (5 questions éclairs 100 % autonomes)."""
    bundle = compile_theme_context_bundle(
        db, user_id=user_id, theme_id=theme_id, settings=settings
    )
    drills: list[dict[str, Any]] = []

    if not _is_offline_demo_vertex(settings, vertex) and vertex is not None:
        subject_name = _resolve_subject_name_for_theme(db, theme_id)
        clean_ctx = build_theme_coverage_context(
            db, user_id=user_id, theme_id=theme_id, bundle=bundle, max_chars=60_000
        ).context_markdown
        prompt = build_rapid_drill_prompt(
            subject_name=subject_name,
            theme_title=bundle.theme_title,
            native_language=bundle.native_language,
            clean_context=clean_ctx,
        )
        router = ModelRouter(settings)
        route = router.route(
            task=AiTaskKind.TAXONOMY_AND_DRILL,
            course_mode=CourseMode(bundle.course_mode),
            context_tokens=bundle.total_tokens,
        )
        gen = vertex.generate_text(
            GenerationRequest(
                prompt=prompt,
                cached_content_name=bundle.cached_content_name,
                response_mime_type="application/json",
            ),
            route,
        )
        raw_items = _parse_json_list_lenient(gen.text)
        for idx, item in enumerate(raw_items[:5], start=1):
            p_txt = clean_self_contained_text(str(item.get("prompt") or item.get("question") or ""))
            s_txt = clean_self_contained_text(
                str(item.get("expected_summary") or item.get("answer") or item.get("reponse") or "")
            )
            if not p_txt or not s_txt:
                continue
            cand_code = str(item.get("anchor_code") or "").strip()
            drills.append(
                {
                    "id": f"drill-{idx}",
                    "prompt": p_txt,
                    "expected_summary": s_txt,
                    "anchor_code": cand_code if cand_code in bundle.anchors_by_code else None,
                }
            )
        if not drills:
            raise AiProviderError(
                f"Aucune question Drill valide générée par Google Vertex AI ({gen.model_id or route.model_id}).",
                provider="vertex_ai",
                operation="generate_rapid_drill_burst",
            )

    if not drills:
        anchors = list(bundle.anchors_by_code.values())
        concept_pairs = _extract_course_concept_pairs(bundle.context_markdown, anchors)
        for idx in range(5):
            if concept_pairs:
                concept_title, fact, code = concept_pairs[idx % len(concept_pairs)]
                prompt_txt = build_specific_fallback_question(
                    concept_title=concept_title,
                    statement=fact,
                    theme_title=bundle.theme_title,
                    idx=idx,
                )
                summary_txt = clean_self_contained_text(fact)
            else:
                code = None
                prompt_txt = f"Question éclair #{idx + 1} : énonce une règle précise de « {bundle.theme_title} »."
                summary_txt = bundle.theme_title
            drills.append(
                {
                    "id": f"drill-{idx + 1}",
                    "prompt": prompt_txt,
                    "expected_summary": summary_txt,
                    "anchor_code": code,
                }
            )

    sess = PracticeSession(
        user_id=user_id,
        theme_id=theme_id,
        workshop_kind="drill",
        status="active",
        items_json=drills,
        answers_json={},
    )
    db.add(sess)
    db.flush()
    return {"session_id": sess.id, "drills": drills}


def check_and_repair_workshop_item(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    item_kind: str,
    question: str,
    expected_answer: str,
    choices: list[str] | None,
    explanation: str,
    student_note: str,
    flashcard_id: str | None,
    session_id: str | None,
    question_id: str | None,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
) -> dict[str, Any]:
    """Vérifie et corrige à la demande une flashcard ou une question de QCM."""
    bundle = compile_theme_context_bundle(
        db, user_id=user_id, theme_id=theme_id, settings=settings
    )
    subject_name = _resolve_subject_name_for_theme(db, theme_id)
    domain = _domain_for_bundle(
        bundle.context_markdown,
        bundle.course_mode,
        subject_name=subject_name,
        theme_title=bundle.theme_title,
    )
    clean_ctx = _relevant_then_balanced_context(
        db,
        user_id=user_id,
        theme_id=theme_id,
        bundle=bundle,
        query=f"{question}\n{expected_answer}",
        max_chars=18_000,
    )
    prompt = build_check_item_prompt(
        item_kind=item_kind,
        question=question,
        expected_answer=expected_answer,
        choices=choices,
        explanation=explanation,
        student_note=student_note,
        course_context=clean_ctx,
    )

    parsed_obj: dict[str, Any] | None = None
    if not _is_offline_demo_vertex(settings, vertex):
        router = ModelRouter(settings)
        route = router.route(
            task=AiTaskKind.STEM_PROOFS_AND_GRADING,
            domain=domain,
            course_mode=CourseMode(bundle.course_mode),
            difficulty=DifficultyTier.HARD,
            context_tokens=bundle.total_tokens,
        )
        gen = vertex.generate_text(
            GenerationRequest(
                prompt=prompt,
                cached_content_name=bundle.cached_content_name,
                response_mime_type="application/json",
            ),
            route,
        )
        parsed_obj = _parse_json_object_lenient(gen.text)

    if parsed_obj is None:
        repaired_q = clean_self_contained_text(question)
        repaired_ans = clean_self_contained_text(expected_answer)
        repaired_exp = clean_self_contained_text(explanation)
        repaired_choices = choices
        was_changed = (
            repaired_q != question.strip()
            or repaired_ans != expected_answer.strip()
            or repaired_exp != explanation.strip()
        )
        if item_kind == "quiz" and choices:
            san = sanitize_quiz_question_dict(
                {
                    "stem": repaired_q,
                    "choices": choices,
                    "correct_answer": repaired_ans,
                    "explanation": repaired_exp,
                }
            )
            repaired_choices, repaired_ans = validate_and_shuffle_quiz_options(
                stem=str(san["stem"]),
                choices=list(san["choices"]),
                correct_answer=str(san["correct_answer"]),
                seed_hint=f"check:{theme_id}:{question_id or ''}",
            )
            repaired_q = str(san["stem"])
            repaired_exp = str(san["explanation"])
            was_changed = True
        parsed_obj = {
            "status": "corrected" if was_changed else "valid",
            "diagnostic": (
                "Énoncé et réponse assainis pour garantir l'autonomie complète."
                if was_changed
                else "Question vérifiée : formulation autonome et cohérente."
            ),
            "question": repaired_q,
            "expected_answer": repaired_ans,
            "choices": repaired_choices,
            "explanation": repaired_exp,
        }

    out_q = clean_self_contained_text(str(parsed_obj.get("question") or question))
    out_ans = clean_self_contained_text(str(parsed_obj.get("expected_answer") or expected_answer))
    out_exp = clean_self_contained_text(str(parsed_obj.get("explanation") or explanation))
    out_choices = parsed_obj.get("choices")
    final_choices: list[str] | None = None
    if item_kind == "quiz":
        raw_c = (
            [clean_self_contained_text(str(c)) for c in out_choices if str(c).strip()]
            if isinstance(out_choices, list) and out_choices
            else list(choices or [])
        )
        final_choices, out_ans = validate_and_shuffle_quiz_options(
            stem=out_q,
            choices=raw_c,
            correct_answer=out_ans,
            seed_hint=f"check-final:{theme_id}:{question_id or ''}",
        )

    if item_kind == "flashcard" and flashcard_id:
        card = db.execute(
            select(Flashcard).where(
                Flashcard.id == flashcard_id,
                Flashcard.user_id == user_id,
                Flashcard.deleted_at.is_(None),
            )
        ).scalar_one_or_none()
        if card is not None:
            card.front_markdown = out_q
            card.back_markdown = (
                f"{out_ans}\n\n{out_exp}".strip() if out_exp and out_exp not in out_ans else out_ans
            )
            card.updated_at = utc_now()
            db.flush()
    elif item_kind == "quiz" and session_id and question_id and final_choices:
        sess = db.execute(
            select(PracticeSession).where(
                PracticeSession.id == session_id,
                PracticeSession.user_id == user_id,
            )
        ).scalar_one_or_none()
        if sess is not None and sess.items_json:
            updated_items: list[dict[str, Any]] = []
            for it in list(sess.items_json):
                if isinstance(it, dict) and str(it.get("id")) == question_id:
                    updated_items.append(
                        {
                            **it,
                            "stem": out_q,
                            "choices": final_choices,
                            "correct_answer": out_ans,
                            "explanation": out_exp,
                        }
                    )
                else:
                    updated_items.append(it)
            sess.items_json = updated_items
            sess.updated_at = utc_now()
            db.flush()

    status_val = str(parsed_obj.get("status") or "valid")
    if status_val not in ("valid", "corrected"):
        status_val = "valid"

    return {
        "status": status_val,
        "diagnostic": str(parsed_obj.get("diagnostic") or "Vérification terminée."),
        "question": out_q,
        "expected_answer": out_ans,
        "choices": final_choices,
        "explanation": out_exp,
    }


def resolve_flashcard_set(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    set_id: str | None,
    focus_prompt: str | None,
    difficulty: DifficultyTier,
) -> FlashcardSet:
    """Set existant (vagues suivantes, cloisonné user + thème) ou nouveau set nommé (1re vague)."""
    if set_id:
        existing = db.execute(
            select(FlashcardSet).where(
                FlashcardSet.id == set_id,
                FlashcardSet.user_id == user_id,
                FlashcardSet.theme_id == theme_id,
            )
        ).scalar_one_or_none()
        if existing is None:
            raise ValueError("Set de flashcards introuvable.")
        return existing
    focus = " ".join((focus_prompt or "").split())
    label = (
        f"Cible : {focus[:110]}"
        if focus
        else f"Set du {utc_now().strftime('%d/%m/%Y %H:%M')}"
    )
    card_set = FlashcardSet(
        user_id=user_id,
        theme_id=theme_id,
        label=label[:160],
        focus_prompt=focus or None,
        difficulty_tier=difficulty.value,
    )
    db.add(card_set)
    db.flush()
    return card_set


def serialize_flashcard_set(s: FlashcardSet, *, card_count: int | None) -> dict[str, Any]:
    return {
        "id": s.id,
        "label": s.label,
        "focus_prompt": s.focus_prompt,
        "difficulty_tier": s.difficulty_tier,
        "created_at": s.created_at.isoformat(),
        "card_count": card_count,
    }


def _serialize_flashcard(c: Flashcard) -> dict[str, Any]:
    return {
        "id": c.id,
        "theme_id": c.theme_id,
        "course_id": c.course_id,
        "set_id": c.set_id,
        "card_kind": c.card_kind,
        "difficulty_tier": c.difficulty_tier,
        "front_markdown": clean_self_contained_text(c.front_markdown),
        "back_markdown": clean_self_contained_text(c.back_markdown),
        "source_anchor_code": c.source_anchor_code,
        "occlusion_figure_anchor_id": c.occlusion_figure_anchor_id,
        "occlusion_masks": c.occlusion_masks_json,
        "stability": c.stability,
        "difficulty": c.difficulty,
        "reps": c.reps,
        "lapses": c.lapses,
        "fsrs_state": c.fsrs_state,
        "due_at": c.due_at.isoformat(),
    }
