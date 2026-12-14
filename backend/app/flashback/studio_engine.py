from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import os
import re
import time
from typing import Any, Literal
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import (
    AiProviderError,
    AiTaskKind,
    DialogueTurn,
    GenerationRequest,
    ModelRouter,
    VertexGenAiAdapter,
)
from app.flashback.ai.json_utils import parse_llm_json_list
from app.flashback.config import AppSettings
from app.flashback.context_bundle import compile_theme_context_bundle
from app.flashback.models import CourseMode
from app.flashback.models_learning import AudioBriefing, OralRehearsal, SlideDeck
from app.flashback.slide_deck_planner import (
    SlideBatch,
    extract_slide_range_from_focus,
    plan_slide_batches,
    resolve_slide_count,
)
from app.flashback.slide_prompts import (
    build_banana_pro_slide_image_prompt,
    build_notebooklm_slides_plan_prompt,
    build_text_slides_plan_prompt,
)
from app.flashback.workshop_coverage import (
    build_balanced_overview_context,
    build_full_course_coverage_directive,
    build_theme_coverage_context,
    select_segments_for_focus,
    spread_indices,
)
from app.flashback.workshop_text_hygiene import (
    clean_self_contained_text,
    derive_specific_topic_from_statement,
    strip_figure_descriptions_from_markdown,
    truncate_at_sentence_boundary,
)

SlideStyleMode = Literal["text_dense", "notebooklm_visual"]
SlideFormatKind = Literal["pitch_5m", "detailed_lecture", "visual_review"]

_TEXT_SLIDE_KINDS = frozenset(
    {"overview", "concept", "definition", "method", "comparison", "example", "synthesis"}
)
_FORMAT_TARGET_SECONDS: dict[str, int] = {
    "pitch_5m": 300,
    "visual_review": 360,
    "detailed_lecture": 600,
}
_WORD_RE = re.compile(r"[a-zA-ZÀ-ÿ0-9]{4,}", re.UNICODE)
_SLIDE_DRIP_DELAY_SECONDS = 2.5


def _parse_studio_json_list(raw_text: str) -> list[dict[str, Any]]:
    return parse_llm_json_list(
        raw_text,
        wrapper_keys=("slides", "turns", "items", "dialogue"),
    )


def _generate_studio_json_list(
    *,
    prompt: str,
    course_mode: CourseMode,
    context_tokens: int,
    cached_content_name: str | None,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
) -> list[dict[str, Any]]:
    if settings.demo_mode:
        return []

    router = ModelRouter(settings)
    route = router.route(
        task=AiTaskKind.MEMO_AND_STYLED_HTML,
        course_mode=course_mode,
        context_tokens=context_tokens,
    )
    gen = vertex.generate_text(
        GenerationRequest(
            prompt=prompt,
            cached_content_name=cached_content_name,
            response_mime_type="application/json",
        ),
        route,
    )
    return _parse_studio_json_list(gen.text)


def _save_slide_image_bytes(
    *,
    settings: AppSettings,
    user_id: str,
    deck_id: str,
    slide_number: int,
    image_bytes: bytes,
    mime_type: str,
) -> str:
    """Enregistre une slide infographique Nano Banana sous derived_storage_dir/{user_id}/slides/{deck_id}/."""
    ext = "jpg" if "jpeg" in mime_type.lower() or "jpg" in mime_type.lower() else "png"
    rel_path = f"{user_id}/slides/{deck_id}/slide_{slide_number}.{ext}"
    derived_root = settings.derived_storage_dir.resolve()
    full_path = (derived_root / rel_path).resolve()
    if not full_path.is_relative_to(derived_root):
        raise ValueError("Chemin de stockage slide invalide.")
    full_path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(full_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(image_bytes)
    return rel_path


def generate_theme_audio_briefing(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
) -> AudioBriefing:
    """Transforme le cours intégral en discussion audio vivante à 2 voix (Gemini TTS)."""
    bundle = compile_theme_context_bundle(
        db, user_id=user_id, theme_id=theme_id, settings=settings
    )
    is_lang = bundle.course_mode == CourseMode.LANGUAGE.value
    anchors = list(bundle.anchors_by_code.values())

    turns: list[DialogueTurn] = []
    coverage = build_theme_coverage_context(
        db, user_id=user_id, theme_id=theme_id, bundle=bundle, max_chars=70_000, target_count=8
    )
    clean_ctx, coverage_directive = coverage.context_markdown, coverage.coverage_directive
    if not settings.demo_mode and (anchors or clean_ctx.strip()):
        lang_rule = (
            f"Dialogue bilingue vivant alternant explications en '{bundle.native_language}' "
            f"et expressions authentiques prononcées en '{bundle.target_language}'."
            if is_lang and bundle.target_language
            else f"Dialogue pédagogique dynamique en '{bundle.native_language}'."
        )
        prompt = (
            f"{lang_rule}\n"
            f"Thème : {bundle.theme_title}. Rédige un podcast de révision vivant en 6 à 8 répliques entre Léa et Marc "
            "(style NotebookLM : accrocheur, concret, sans Markdown ni LaTeX brut, avec exemples parlants).\n"
            'Réponds en JSON strict : {"turns": [{"speaker": "Léa", "text": "...", "lang": "fr"}]}\n\n'
            f"{coverage_directive}\n\n"
            f"Cours :\n{clean_ctx}"
        )
        raw_turns = _generate_studio_json_list(
            prompt=prompt,
            course_mode=CourseMode(bundle.course_mode),
            context_tokens=bundle.total_tokens,
            cached_content_name=bundle.cached_content_name,
            settings=settings,
            vertex=vertex,
        )
        for item in raw_turns[:12]:
            if item.get("text"):
                turns.append(
                    DialogueTurn(
                        speaker=str(item.get("speaker") or "Léa")[:24],
                        text=clean_self_contained_text(str(item["text"]))[:600],
                        language_code=str(item.get("lang") or bundle.native_language)[:12],
                    )
                )

    if not turns:
        cleaned_excerpts = [
            truncate_at_sentence_boundary(
                clean_self_contained_text(strip_figure_descriptions_from_markdown(a.verbatim_excerpt)),
                max_chars=200,
            )
            for a in anchors
        ]
        cleaned_excerpts = [e for e in cleaned_excerpts if len(e) >= 15]
        top_excerpt = cleaned_excerpts[0] if cleaned_excerpts else bundle.theme_title
        second_excerpt = cleaned_excerpts[1] if len(cleaned_excerpts) > 1 else top_excerpt
        turns = [
            DialogueTurn(
                speaker="Léa",
                text=f"Bienvenue dans notre révision audio sur {bundle.theme_title} ! Par quoi attaque-t-on ?",
                language_code=bundle.native_language,
            ),
            DialogueTurn(
                speaker="Marc",
                text=f"Commençons par le cœur du cours : {top_excerpt}",
                language_code=bundle.target_language or bundle.native_language,
            ),
            DialogueTurn(
                speaker="Léa",
                text=f"Très clair ! Et n'oublions pas le second point clé : {second_excerpt}",
                language_code=bundle.native_language,
            ),
            DialogueTurn(
                speaker="Marc",
                text="Exactement, avec ces deux repères en tête, tu es prêt pour les quiz et l'examen !",
                language_code=bundle.native_language,
            ),
        ]

    audio_bytes = vertex.synthesize_dual_voice_podcast(turns)
    rel_audio = f"{user_id}/podcasts/{uuid.uuid4()}.wav"
    full_audio = (settings.derived_storage_dir / rel_audio).resolve()
    if not full_audio.is_relative_to(settings.derived_storage_dir.resolve()):
        raise ValueError("Chemin de stockage podcast invalide.")
    full_audio.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(full_audio, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(audio_bytes)

    est_duration = max(30, sum(len(t.text.split()) for t in turns) // 2)
    briefing = AudioBriefing(
        user_id=user_id,
        theme_id=theme_id,
        title=f"Podcast — {bundle.theme_title}"[:200],
        course_mode=bundle.course_mode,
        dialogue_script_json=[
            {"speaker": t.speaker, "text": t.text, "language_code": t.language_code}
            for t in turns
        ],
        audio_storage_path=rel_audio,
        duration_seconds=est_duration,
    )
    db.add(briefing)
    db.flush()
    return briefing


def generate_theme_slide_deck(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    slide_style_mode: SlideStyleMode,
    format_kind: SlideFormatKind,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
    visual_style: str = "auto",
    custom_style_prompt: str = "",
    min_slides: int | None = None,
    max_slides: int | None = None,
    focus_prompt: str = "",
    defer_images: bool = False,
) -> SlideDeck:
    """Génère un SlideDeck en Mode Texte ('text_dense') ou Mode NotebookLM ('notebooklm_visual')."""
    bundle = compile_theme_context_bundle(
        db, user_id=user_id, theme_id=theme_id, settings=settings
    )
    anchors = list(bundle.anchors_by_code.values())
    coverage = build_theme_coverage_context(
        db, user_id=user_id, theme_id=theme_id, bundle=bundle, max_chars=85_000
    )
    focus = " ".join(focus_prompt.split())[:600]
    deck_segments = (
        select_segments_for_focus(list(coverage.segments), focus_prompt=focus)
        if focus
        else list(coverage.segments)
    )
    focus_directive = (
        "DEMANDE PRÉCISE DE L'ÉLÈVE (prioritaire, à traiter UNIQUEMENT avec le contenu du cours fourni) :\n"
        f"« {focus} »\n"
        "Toutes les slides doivent servir cette demande. Si le cours ne contient pas l'information demandée, "
        "dis-le explicitement dans la première slide au lieu d'inventer, puis traite ce que le cours couvre de plus proche."
        if focus
        else ""
    )
    eff_min_slides = min_slides
    eff_max_slides = max_slides
    if eff_min_slides is None and eff_max_slides is None and focus:
        parsed_range = extract_slide_range_from_focus(focus)
        if parsed_range is not None:
            eff_min_slides, eff_max_slides = parsed_range

    target_count = resolve_slide_count(
        format_kind=format_kind,
        min_slides=eff_min_slides,
        max_slides=eff_max_slides,
        course_chars=sum(len(s.content) for s in deck_segments) or len(bundle.context_markdown),
        segment_count=len(deck_segments),
    )

    deck_id = str(uuid.uuid4())
    slides: list[dict[str, Any]] = []
    lang = bundle.native_language or "fr"

    if not settings.demo_mode and (anchors or coverage.context_markdown.strip()):
        batches = plan_slide_batches(deck_segments, target_count)

        def _plan_batch(batch: SlideBatch) -> list[dict[str, Any]]:
            if len(batches) == 1 and not focus:
                batch_ctx, directive = (
                    coverage.context_markdown,
                    build_full_course_coverage_directive(
                        list(coverage.segments), target_count=target_count
                    ),
                )
            elif len(batches) == 1:
                batch_ctx = build_balanced_overview_context(
                    list(batch.segments),
                    fallback_context=bundle.context_markdown,
                    max_chars=85_000,
                )
                directive = build_full_course_coverage_directive(
                    list(batch.segments), target_count=target_count
                )
            else:
                batch_ctx = build_balanced_overview_context(
                    list(batch.segments), fallback_context="", max_chars=60_000
                )
                labels = ", ".join(s.label for s in batch.segments)
                directive = (
                    f"{build_full_course_coverage_directive(list(batch.segments), target_count=batch.slide_count)}\n"
                    f"Ces {batch.slide_count} slides font partie d'une présentation plus longue ({target_count} slides) : "
                    f"elles couvrent UNIQUEMENT ce bloc du cours : {labels}."
                    + (
                        ""
                        if batch.is_first
                        else " Ne refais PAS de slide de plan ni d'introduction générale : commence directement par le contenu."
                    )
                )
            if slide_style_mode == "notebooklm_visual":
                prompt = build_notebooklm_slides_plan_prompt(
                    theme_title=bundle.theme_title,
                    target_count=batch.slide_count,
                    language=lang,
                    clean_course_markdown=batch_ctx,
                    include_plan_slide=batch.is_first,
                )
            else:
                prompt = build_text_slides_plan_prompt(
                    theme_title=bundle.theme_title,
                    target_count=batch.slide_count,
                    language=lang,
                    clean_course_markdown=batch_ctx,
                )
            return _generate_studio_json_list(
                prompt=f"{prompt}\n\n{directive}"
                + (f"\n\n{focus_directive}" if focus_directive else ""),
                course_mode=CourseMode(bundle.course_mode),
                context_tokens=bundle.total_tokens,
                cached_content_name=bundle.cached_content_name
                if len(batches) == 1 and not focus
                else None,
                settings=settings,
                vertex=vertex,
            )[: batch.slide_count]

        if len(batches) == 1:
            raw_slides = _plan_batch(batches[0])
        else:
            with ThreadPoolExecutor(max_workers=min(4, len(batches))) as pool:
                raw_slides = [s for part in pool.map(_plan_batch, batches) for s in part]

        for raw_s in raw_slides[:target_count]:
            raw_title = clean_self_contained_text(str(raw_s.get("title") or ""))
            if not raw_title:
                continue
            cand_code = str(raw_s.get("anchor_code") or "").strip()
            raw_bullets = (
                raw_s.get("key_labels")
                if slide_style_mode == "notebooklm_visual"
                else raw_s.get("bullets")
            )
            if not raw_bullets:
                raw_bullets = raw_s.get("bullets") or raw_s.get("key_labels") or []
            clean_bullets = [
                clean_self_contained_text(str(b))[:260]
                for b in raw_bullets
                if clean_self_contained_text(str(b))
            ][:8]
            if not clean_bullets:
                continue

            summary_or_notes = clean_self_contained_text(
                str(raw_s.get("summary") or raw_s.get("speaker_notes") or "")
            )[:1200]
            callout = clean_self_contained_text(
                str(raw_s.get("visual_callout") or raw_s.get("concrete_example") or "")
            )[:260]
            example = clean_self_contained_text(
                str(raw_s.get("example") or raw_s.get("concrete_example") or "")
            )[:500]
            raw_kind = str(raw_s.get("kind") or "").strip().lower()

            slides.append(
                {
                    "slide_number": len(slides) + 1,
                    "title": raw_title[:140],
                    "kind": raw_kind if raw_kind in _TEXT_SLIDE_KINDS else "concept",
                    "bullets": clean_bullets,
                    "visual_callout": callout,
                    "speaker_notes": summary_or_notes,
                    "concrete_example": example,
                    "example": example,
                    "pitfall": clean_self_contained_text(str(raw_s.get("pitfall") or ""))[:300],
                    "takeaway": clean_self_contained_text(str(raw_s.get("takeaway") or ""))[:220],
                    "anchor_code": cand_code if cand_code in bundle.anchors_by_code else None,
                    "image_storage_path": None,
                    "image_url": None,
                }
            )

    if not slides:
        clean_blocks: list[tuple[str, list[str], str | None]] = []
        for anc in anchors:
            purged = strip_figure_descriptions_from_markdown(anc.verbatim_excerpt)
            sentences = [
                clean_self_contained_text(ln.lstrip("#> -•").strip())
                for ln in purged.splitlines()
                if ln.strip() and not ln.strip().startswith("![")
            ]
            sentences = [s for s in sentences if len(s) >= 18 and s.upper() != "COURS"]
            if sentences:
                topic = derive_specific_topic_from_statement(
                    sentences[0], theme_title=bundle.theme_title
                )
                clean_blocks.append((topic[:95], sentences, anc.anchor_code))

        picked_blocks = (
            [clean_blocks[i] for i in spread_indices(len(clean_blocks), target_count)]
            if len(clean_blocks) > target_count
            else clean_blocks
        )
        for idx in range(1, target_count + 1):
            if picked_blocks:
                topic, sentences, code = picked_blocks[(idx - 1) % len(picked_blocks)]
                lead = truncate_at_sentence_boundary(sentences[0], max_chars=210)
                extras = [truncate_at_sentence_boundary(s, max_chars=180) for s in sentences[1:3]]
            else:
                topic = f"{bundle.theme_title} — Axe #{idx}"
                lead = f"Notions clés et applications essentielles de {bundle.theme_title}."
                extras = []
                code = None

            if idx == 1:
                slide_title = f"{bundle.theme_title} — Plan & Vue d'ensemble"
                bullets = [
                    f"**Thème** : {bundle.theme_title}",
                    f"**Idée centrale** : {lead[:160]}",
                    *(f"**Axe {i + 1}** : {blk[0]}" for i, blk in enumerate(clean_blocks[:3])),
                ][:5]
                visual_callout = f"Objectif : maîtriser les fondamentaux de {bundle.theme_title}"
                notes = f"Présentation du parcours sur {bundle.theme_title} : {lead}"
            elif slide_style_mode == "notebooklm_visual":
                slide_title = topic
                bullets = [
                    f"**Essentiel** : {lead[:140]}",
                    *(f"**À retenir** : {ex[:130]}" for ex in extras[:2]),
                ]
                visual_callout = lead[:160]
                notes = (
                    f"À l'oral sur « {topic} », explique clairement pourquoi cette notion est centrale : {lead}"
                )
            else:
                slide_title = topic
                bullets = [
                    f"**Énoncé** : {lead}",
                    *(f"**Développement** : {ex}" for ex in extras[:2]),
                ]
                visual_callout = f"Point de synthèse — {topic}"
                notes = f"Points de contrôle pour la révision écrite sur « {topic} » : {lead}"

            slides.append(
                {
                    "slide_number": idx,
                    "title": slide_title[:140],
                    "bullets": bullets,
                    "visual_callout": visual_callout[:240],
                    "speaker_notes": notes[:1200],
                    "anchor_code": code,
                }
            )

    if (
        slide_style_mode == "notebooklm_visual"
        and not defer_images
        and not settings.demo_mode
        and slides
    ):
        image_errors: list[str] = []

        def _render_one_slide(slide_obj: dict[str, Any]) -> None:
            slide_num = int(slide_obj["slide_number"])
            img_prompt = build_banana_pro_slide_image_prompt(
                title=str(slide_obj.get("title") or ""),
                summary=str(slide_obj.get("speaker_notes") or ""),
                key_labels=[str(b) for b in (slide_obj.get("bullets") or [])],
                concrete_example=str(
                    slide_obj.get("concrete_example") or slide_obj.get("visual_callout") or ""
                ),
                language=lang,
                visual_style=visual_style,
                custom_style_prompt=custom_style_prompt,
            )
            try:
                img_bytes, mime_type = vertex.generate_slide_image(
                    prompt=img_prompt, aspect_ratio="16:9"
                )
                if img_bytes:
                    rel_path = _save_slide_image_bytes(
                        settings=settings,
                        user_id=user_id,
                        deck_id=deck_id,
                        slide_number=slide_num,
                        image_bytes=img_bytes,
                        mime_type=mime_type,
                    )
                    slide_obj["image_storage_path"] = rel_path
                    slide_obj["image_url"] = (
                        f"/api/flashback/studio/slides/{deck_id}/images/{slide_num}"
                    )
            except AiProviderError as exc:
                image_errors.append(str(exc))

        # Un seul thread séquentiel au compte-gouttes : évite les pics de quota 429 sur les decks de 10–20 slides
        for idx, slide_obj in enumerate(slides):
            if idx > 0 and _SLIDE_DRIP_DELAY_SECONDS > 0:
                time.sleep(_SLIDE_DRIP_DELAY_SECONDS)
            _render_one_slide(slide_obj)

        if image_errors and not any(s.get("image_url") for s in slides):
            raise AiProviderError(
                f"Échec génération d'images Nano Banana ({settings.slide_image_model}) : {image_errors[0]}",
                provider="vertex_ai",
                operation="generate_slide_image",
            )

    mode_label = (
        "NotebookLM Nano Banana 3 HD"
        if slide_style_mode == "notebooklm_visual"
        else "Texte Structuré"
    )
    deck = SlideDeck(
        id=deck_id,
        user_id=user_id,
        theme_id=theme_id,
        title=(
            f"{bundle.theme_title} — {focus[:70]} ({mode_label})"
            if focus
            else f"{bundle.theme_title} ({mode_label})"
        )[:220],
        slide_style_mode=slide_style_mode,
        format_kind=format_kind,
        slides_json=slides,
    )
    db.add(deck)
    db.flush()
    return deck


def regenerate_slide_deck_image(
    db: Session,
    *,
    user_id: str,
    deck_id: str,
    slide_number: int,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
    visual_style: str = "auto",
    custom_style_prompt: str = "",
) -> SlideDeck:
    """Régénère ou complète le visuel Nano Banana 3 HD d'une seule slide existante."""
    deck = db.execute(
        select(SlideDeck).where(
            SlideDeck.id == deck_id,
            SlideDeck.user_id == user_id,
        )
    ).scalar_one_or_none()
    if deck is None:
        raise ValueError("Présentation introuvable.")

    bundle = compile_theme_context_bundle(
        db, user_id=user_id, theme_id=deck.theme_id, settings=settings
    )
    lang = bundle.native_language or "fr"

    updated_slides: list[dict[str, Any]] = []
    target_slide: dict[str, Any] | None = None
    for raw_s in list(deck.slides_json or []):
        s_copy = dict(raw_s) if isinstance(raw_s, dict) else {}
        if int(s_copy.get("slide_number") or 0) == slide_number:
            target_slide = s_copy
        updated_slides.append(s_copy)

    if target_slide is None:
        raise ValueError(f"Diapositive #{slide_number} introuvable dans cette présentation.")

    img_prompt = build_banana_pro_slide_image_prompt(
        title=str(target_slide.get("title") or ""),
        summary=str(target_slide.get("speaker_notes") or ""),
        key_labels=[str(b) for b in (target_slide.get("bullets") or [])],
        concrete_example=str(
            target_slide.get("concrete_example") or target_slide.get("visual_callout") or ""
        ),
        language=lang,
        visual_style=visual_style,
        custom_style_prompt=custom_style_prompt,
    )
    img_bytes, mime_type = vertex.generate_slide_image(
        prompt=img_prompt, aspect_ratio="16:9"
    )
    if not img_bytes and not settings.demo_mode:
        raise AiProviderError(
            "Aucune image retournée par Nano Banana 3.",
            provider="vertex_ai",
            operation="regenerate_slide_deck_image",
        )
    if img_bytes:
        rel_path = _save_slide_image_bytes(
            settings=settings,
            user_id=user_id,
            deck_id=deck.id,
            slide_number=slide_number,
            image_bytes=img_bytes,
            mime_type=mime_type,
        )
        target_slide["image_storage_path"] = rel_path
        target_slide["image_url"] = (
            f"/api/flashback/studio/slides/{deck.id}/images/{slide_number}?v={int(time.time())}"
        )

    deck.slides_json = updated_slides
    db.flush()
    return deck


def evaluate_oral_presentation_rehearsal(
    db: Session,
    *,
    user_id: str,
    slide_deck_id: str,
    spoken_transcript: str,
    duration_seconds: int,
    settings: AppSettings,
) -> OralRehearsal:
    """Coach Présentation : évalue timing, clarté, fidélité au cours et pose 3 questions de jury."""
    deck = db.execute(
        select(SlideDeck).where(
            SlideDeck.id == slide_deck_id,
            SlideDeck.user_id == user_id,
        )
    ).scalar_one_or_none()
    if deck is None:
        raise ValueError("Présentation introuvable.")

    bundle = compile_theme_context_bundle(
        db, user_id=user_id, theme_id=deck.theme_id, settings=settings
    )
    target_sec = _FORMAT_TARGET_SECONDS.get(deck.format_kind, 300)
    delta_sec = duration_seconds - target_sec

    if abs(delta_sec) <= int(target_sec * 0.15):
        pacing_verdict = "Excellent cadrage temporel (dans la cible ±15 %)."
        timing_score = 95
    elif delta_sec < 0:
        pacing_verdict = (
            f"Trop rapide ({duration_seconds}s vs cible {target_sec}s) : développe davantage tes exemples."
        )
        timing_score = 70
    else:
        pacing_verdict = (
            f"Dépassement ({duration_seconds}s vs cible {target_sec}s) : synthétise l'introduction."
        )
        timing_score = 72

    spoken_words = _WORD_RE.findall(spoken_transcript)
    filler_hits = len(re.findall(r"(?i)\b(euh+|hum+|genre|du coup)\b", spoken_transcript))
    clarity_score = max(45, min(98, 95 - filler_hits * 6))

    course_words = {w.casefold() for w in _WORD_RE.findall(bundle.context_markdown)}
    spoken_set = {w.casefold() for w in spoken_words}
    overlap = len(spoken_set & course_words)
    fidelity_score = min(98, max(40, int(45 + overlap * 4)))

    evaluation = {
        "target_seconds": target_sec,
        "actual_seconds": duration_seconds,
        "timing_score": timing_score,
        "pacing_verdict": pacing_verdict,
        "clarity_score": clarity_score,
        "fidelity_score": fidelity_score,
        "overall_score": round((timing_score + clarity_score + fidelity_score) / 3.0, 1),
    }

    anchors = list(bundle.anchors_by_code.values())
    jury_questions: list[dict[str, Any]] = []
    jury_angles = [
        "Précision théorique et limites de validité",
        "Cas limite ou contre-exemple potentiel",
        "Lien transversal et mise en application concrète",
    ]
    for q_idx, angle in enumerate(jury_angles, start=1):
        anc = anchors[(q_idx - 1) % len(anchors)] if anchors else None
        ref_code = anc.anchor_code if anc else None
        ref_txt = anc.verbatim_excerpt.splitlines()[0][:160] if anc else deck.title
        jury_questions.append(
            {
                "number": q_idx,
                "angle": angle,
                "question": (
                    f"Question du Jury #{q_idx} ({angle}) : Comment justifies-tu rigoureusement "
                    f"« {ref_txt[:95]} » si l'une des hypothèses initiales n'est plus vérifiée ?"
                ),
                "expected_anchor": ref_code,
            }
        )

    rehearsal = OralRehearsal(
        user_id=user_id,
        slide_deck_id=deck.id,
        duration_seconds=max(1, duration_seconds),
        transcript_text=spoken_transcript,
        evaluation_json=evaluation,
        jury_questions_json=jury_questions,
    )
    db.add(rehearsal)
    db.flush()
    return rehearsal
