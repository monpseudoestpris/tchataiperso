from __future__ import annotations

import logging
import re
from collections.abc import Callable
from typing import Any, Protocol

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai.contracts import AiTaskKind, GenerationRequest, GenerationResult, ModelRouteDecision, SubjectDomainHint
from app.flashback.ai.router import ModelRouter
from app.flashback.ai.vertex_adapter import VertexGenAiAdapter
from app.flashback.config import AppSettings
from app.flashback.course_digest import generate_course_ai_digest
from app.flashback.course_rewriter import synthesize_course_markdown
from app.flashback.coverage_text import sample_text_evenly
from app.flashback.course_documents_service import (
    _build_prestige_meta_for_course,
    _invalidate_linked_theme_bundles,
    _next_revision_number,
    _refresh_generated_course_block_anchors,
    ensure_course_has_initial_document,
    is_course_preparing_placeholder,
    normalize_document_importance,
    recompile_course_from_documents,
)
from app.flashback.db import DatabaseManager
from app.flashback.editorial_prestige import (
    PrestigeCourseMeta,
    PrestigeDocumentBlock,
    compile_prestige_course_html,
)
from app.flashback.models import (
    BackgroundJob,
    Course,
    CourseDocument,
    CourseMode,
    CourseRevision,
    JobStatus,
    SourceDocument,
    utc_now,
)
from app.flashback.zero_loss import estimate_token_count

logger = logging.getLogger("flash2.course_synthesizer")

REGENERATE_JOB_KIND = "regenerate_course_full"
_H2_SPLIT_RE = re.compile(r"(?m)^##\s+(.+?)\s*$")
_MAX_SHORT_TITLE_CHARS = 68
_FILE_EXT_RE = re.compile(
    r"\.(?:pdf|docx?|pptx?|rtf|txt|md|wav|mp3|m4a|ogg|webm|flac|png|jpe?g|webp|gif)\b",
    re.IGNORECASE,
)
_TITLE_PREFIX_RE = re.compile(
    r"^(?:titre\s*[:\-–]\s*|cours\s+(?:sur|de|d['’])\s+|le[çc]on\s*[:\-–]\s*)",
    re.IGNORECASE,
)
_PAGE_HEADING_RE = re.compile(r"^page\s+\d+(?:\s*\[[^\]]+\])?$", re.IGNORECASE)


def sanitize_short_course_title(raw: str, *, fallback: str = "Cours sans titre") -> str:
    """Nettoie et borne un titre de cours pour qu'il reste court, lisible et adapté (<= 68 car.)."""
    candidate = (raw or "").strip().splitlines()[0].strip() if (raw or "").strip() else ""
    candidate = re.sub(r"^[#>\-*\s]+", "", candidate)
    candidate = candidate.replace("**", "").replace("__", "").replace("`", "")
    candidate = candidate.strip(" \"'«»“”")
    candidate = _TITLE_PREFIX_RE.sub("", candidate).strip()
    candidate = _FILE_EXT_RE.sub("", candidate)
    candidate = re.sub(r"[_]+", " ", candidate)
    candidate = re.sub(r"\s{2,}", " ", candidate).strip(" -–—:|,.;")

    if len(candidate) < 3:
        if fallback and fallback != raw:
            return sanitize_short_course_title(fallback, fallback="Cours sans titre")
        return "Cours sans titre"

    if len(candidate) > _MAX_SHORT_TITLE_CHARS:
        cut = candidate[:_MAX_SHORT_TITLE_CHARS].rsplit(" ", 1)[0].strip(" -–—:|,.;")
        candidate = cut if len(cut) >= 12 else candidate[:_MAX_SHORT_TITLE_CHARS].strip()

    return candidate


def _heuristic_short_title_from_content(
    *,
    content_markdown: str,
    fallback_title: str,
) -> str:
    """Extrait un titre court propre depuis le premier vrai titre Markdown ou le nom nettoyé."""
    for line in (content_markdown or "").splitlines()[:40]:
        stripped = line.strip()
        if not stripped.startswith("#"):
            continue
        heading = re.sub(r"^#{1,3}\s*", "", stripped).strip()
        heading = re.sub(r"^\d+[.)]\s*", "", heading).strip()
        heading = re.sub(r"\s*\[[A-Z0-9-]{3,24}\]\s*$", "", heading).strip()
        if not heading or _PAGE_HEADING_RE.match(heading):
            continue
        if heading.lower().startswith("aperçu ocr") or heading.startswith("[DEMO:"):
            continue
        cleaned = sanitize_short_course_title(heading, fallback="")
        if len(cleaned) >= 4 and cleaned != "Cours sans titre":
            return cleaned
    return sanitize_short_course_title(fallback_title)


def generate_short_course_title(
    *,
    content_markdown: str,
    fallback_title: str,
    settings: AppSettings,
    native_language: str = "fr",
    ai_adapter: _TextGenerator | None = None,
    resource_titles: list[str] | None = None,
) -> str:
    """Génère un titre court et adapté (3 à 7 mots) reflétant le contenu complet du cours."""
    heuristic = _heuristic_short_title_from_content(
        content_markdown=content_markdown,
        fallback_title=fallback_title,
    )
    adapter = ai_adapter
    if adapter is None and settings.google_cloud_project and not settings.demo_mode:
        try:
            adapter = VertexGenAiAdapter(settings)
        except Exception:
            adapter = None

    if adapter is None:
        return heuristic

    if settings.demo_mode and isinstance(adapter, VertexGenAiAdapter):
        return heuristic

    system_prompt = (
        "Tu génères un titre de cours court, clair et précis (3 à 7 mots, 60 caractères maximum).\n"
        f"Langue : {native_language or 'fr'}.\n"
        "Interdictions : aucun nom de fichier brut, aucune extension (.pdf, .wav, .mp3, .doc), "
        "aucun préfixe inutile ('Cours sur', 'Introduction à', 'Titre :'), pas de guillemets ni de point final.\n"
        "Si plusieurs documents/vidéos sont listés, le titre doit couvrir l'ensemble du sujet unifié.\n"
        "Réponds UNIQUEMENT par le titre final sur une seule ligne."
    )
    res_block = ""
    if resource_titles:
        joined = "\n".join(f"- {t[:120]}" for t in resource_titles[:12])
        res_block = f"Ressources du cours :\n{joined}\n\n"
    user_prompt = (
        f"Titre actuel / indicatif : {fallback_title[:160]}\n"
        f"{res_block}"
        f"Extrait du contenu :\n{sample_text_evenly(content_markdown or '', 4000)}"
    )

    try:
        router = ModelRouter(settings)
        decision = router.route(
            task=AiTaskKind.TAXONOMY_AND_DRILL,
            domain=SubjectDomainHint.GENERAL,
            course_mode=CourseMode.STANDARD,
            context_tokens=estimate_token_count(user_prompt),
        )
        res = adapter.generate_text(
            GenerationRequest(system_instruction=system_prompt, prompt=user_prompt),
            decision,
        )
        raw_out = (res.text or "").strip()
        if raw_out.startswith("[DEMO:"):
            return heuristic
        candidate = sanitize_short_course_title(raw_out, fallback=heuristic)
        if candidate and candidate != "Cours sans titre":
            return candidate
    except Exception as exc:
        logger.debug("Repli heuristique pour le titre court (%s).", exc)
    return heuristic


def enqueue_course_full_regeneration(
    db: Session,
    *,
    user_id: str,
    course_id: str,
    trigger_reason: str = "manual",
) -> tuple[BackgroundJob, bool]:
    """Enfile une régénération complète asynchrone du cours (dédupliquée si déjà en file)."""
    course = db.execute(
        select(Course).where(
            Course.id == course_id,
            Course.user_id == user_id,
            Course.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if course is None:
        raise ValueError("Cours introuvable.")

    existing_queued = (
        db.execute(
            select(BackgroundJob)
            .where(
                BackgroundJob.user_id == user_id,
                BackgroundJob.job_kind == REGENERATE_JOB_KIND,
                BackgroundJob.status == JobStatus.QUEUED.value,
            )
            .order_by(BackgroundJob.created_at.desc())
        )
        .scalars()
        .all()
    )
    for job in existing_queued:
        if isinstance(job.payload, dict) and job.payload.get("course_id") == course_id:
            return job, True

    job = BackgroundJob(
        user_id=user_id,
        job_kind=REGENERATE_JOB_KIND,
        status=JobStatus.QUEUED.value,
        priority=40,
        payload={
            "course_id": course_id,
            "course_title": course.title[:160],
            "trigger_reason": trigger_reason[:64],
        },
        progress_pct=5,
        progress_message="En file : synthèse complète du cours…",
        available_at=utc_now(),
    )
    db.add(job)
    db.flush()
    return job, False


def _parse_synthesized_markdown_to_blocks(
    markdown_text: str,
    *,
    fallback_title: str,
) -> tuple[str | None, str, tuple[str, ...], list[PrestigeDocumentBlock]]:
    """Découpe un cours Markdown synthétisé en titre court, sous-titre, objectifs et chapitres."""
    cleaned = markdown_text.strip()
    generated_title: str | None = None
    subtitle = ""
    objectives: list[str] = []

    lines = cleaned.splitlines()
    body_start_idx = 0
    for idx, line in enumerate(lines):
        stripped = line.strip()
        if stripped.startswith("## "):
            body_start_idx = idx
            break
        if stripped.startswith("# "):
            raw_h1 = stripped[2:].strip()
            if raw_h1 and generated_title is None:
                parsed = sanitize_short_course_title(raw_h1, fallback="")
                if parsed and parsed != "Cours sans titre":
                    generated_title = parsed
            continue
        if stripped.lower().startswith("sous-titre:") or stripped.lower().startswith("sous-titre :"):
            subtitle = stripped.split(":", 1)[1].strip()
        elif stripped.startswith("- ") or stripped.startswith("* "):
            item = stripped[2:].strip()
            if item and len(objectives) < 6:
                objectives.append(item)
        elif not subtitle and stripped and not stripped.lower().startswith("objectifs"):
            subtitle = stripped

    body_text = "\n".join(lines[body_start_idx:]).strip() if body_start_idx < len(lines) else cleaned
    matches = list(_H2_SPLIT_RE.finditer(body_text))
    if not matches:
        return (
            generated_title,
            subtitle,
            tuple(objectives),
            [
                PrestigeDocumentBlock(
                    doc_id="synth-1",
                    position=0,
                    doc_kind="generated_section",
                    title=generated_title or fallback_title,
                    markdown_content=body_text or cleaned,
                )
            ],
        )

    blocks: list[PrestigeDocumentBlock] = []
    for idx, m in enumerate(matches):
        sec_title = re.sub(r"^\d+[.)]\s*", "", m.group(1).strip()) or f"Partie {idx + 1}"
        start = m.end()
        end = matches[idx + 1].start() if idx + 1 < len(matches) else len(body_text)
        sec_body = body_text[start:end].strip()
        if not sec_body:
            continue
        blocks.append(
            PrestigeDocumentBlock(
                doc_id=f"synth-{idx + 1}",
                position=len(blocks),
                doc_kind="generated_section",
                title=sec_title[:200],
                markdown_content=sec_body,
            )
        )

    if not blocks:
        blocks.append(
            PrestigeDocumentBlock(
                doc_id="synth-1",
                position=0,
                doc_kind="generated_section",
                title=generated_title or fallback_title,
                markdown_content=cleaned,
            )
        )

    return generated_title, subtitle, tuple(objectives), blocks


def _course_language_note(course: Course) -> str:
    if course.course_mode == CourseMode.LANGUAGE.value and course.target_language:
        return f"Mode langue : langue maternelle={course.native_language}, langue cible={course.target_language}."
    return f"Langue de rédaction : {course.native_language or 'fr'}."


def _course_mode_of(course: Course) -> CourseMode:
    return CourseMode(course.course_mode) if course.course_mode in {m.value for m in CourseMode} else CourseMode.STANDARD


def _course_resources_snapshot(
    docs: list[CourseDocument], sources_by_id: dict[str, SourceDocument]
) -> list[tuple[str, str, str]]:
    """(titre lisible, markdown, importance) de chaque ressource, dans l'ordre `position`."""
    out: list[tuple[str, str, str]] = []
    for doc in docs:
        src = sources_by_id.get(doc.source_id) if doc.source_id else None
        label = doc.title or (src.original_filename if src is not None else "") or "Ressource"
        meta = dict(doc.section_meta_json or {})
        imp = normalize_document_importance(meta.get("importance"))
        out.append((sanitize_short_course_title(label, fallback=label), doc.markdown_content or "", imp))
    return out


class _TextGenerator(Protocol):
    def generate_text(
        self,
        req: GenerationRequest,
        route: ModelRouteDecision,
    ) -> GenerationResult: ...


def regenerate_full_course_with_ai(
    db: Session,
    *,
    settings: AppSettings,
    user_id: str,
    course_id: str,
    ai_adapter: _TextGenerator | None = None,
    on_progress: Callable[[int, str], None] | None = None,
) -> Course:
    """Régénère le cours HTML unifié complet à partir de toutes ses ressources (docs, vidéos, audios)."""
    if on_progress:
        on_progress(12, "Collecte de tous les documents, vidéos et notes du cours…")

    course = db.execute(
        select(Course).where(
            Course.id == course_id,
            Course.user_id == user_id,
            Course.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if course is None:
        raise ValueError(f"Cours '{course_id}' introuvable.")

    docs = ensure_course_has_initial_document(db, course=course)
    source_ids = [d.source_id for d in docs if d.source_id]
    sources_by_id: dict[str, SourceDocument] = {}
    if source_ids:
        rows = (
            db.execute(
                select(SourceDocument).where(
                    SourceDocument.id.in_(source_ids),
                    SourceDocument.user_id == user_id,
                )
            )
            .scalars()
            .all()
        )
        sources_by_id = {row.id: row for row in rows}

    non_empty_docs = [d for d in docs if (d.markdown_content or "").strip()]
    real_docs = [d for d in non_empty_docs if not is_course_preparing_placeholder(d.markdown_content)]
    if real_docs:
        for stale in non_empty_docs:
            if is_course_preparing_placeholder(stale.markdown_content):
                db.delete(stale)
        db.flush()
        non_empty_docs = real_docs
    if not non_empty_docs:
        return recompile_course_from_documents(
            db,
            course=course,
            change_reason="course_recompiled",
        )

    adapter = ai_adapter
    if adapter is None and settings.google_cloud_project and not settings.demo_mode:
        try:
            adapter = VertexGenAiAdapter(settings)
        except Exception as exc:
            logger.warning("Vertex AI indisponible pour la régénération complète : %s", exc)
            adapter = None

    if adapter is None:
        if on_progress:
            on_progress(75, "Recompilation éditoriale unifiée des ressources…")
        return recompile_course_from_documents(
            db,
            course=course,
            change_reason="course_recompiled",
        )

    if on_progress:
        on_progress(32, f"Synthèse pédagogique IA de {len(non_empty_docs)} ressource(s)…")

    synthesized_md = synthesize_course_markdown(
        course_title=course.title,
        resources=_course_resources_snapshot(non_empty_docs, sources_by_id),
        language_note=_course_language_note(course),
        course_mode=_course_mode_of(course),
        settings=settings,
        adapter=adapter,
        on_progress=on_progress,
    )
    if not synthesized_md:
        logger.warning("Aucun extrait réécrit pour le cours %s — repli sur recompilation prestige.", course_id)
        return recompile_course_from_documents(
            db,
            course=course,
            change_reason="course_recompiled_fallback",
        )

    if on_progress:
        on_progress(76, "Génération du condensé IA haute densité…")

    generated_title, subtitle, objectives, blocks = _parse_synthesized_markdown_to_blocks(
        synthesized_md,
        fallback_title=course.title,
    )
    resolved_title = generated_title or generate_short_course_title(
        content_markdown=synthesized_md,
        fallback_title=course.title,
        settings=settings,
        native_language=course.native_language,
        ai_adapter=adapter,
        resource_titles=[d.title for d in non_empty_docs],
    )

    digest_md = generate_course_ai_digest(
        course_title=resolved_title,
        content_markdown=synthesized_md,
        native_language=course.native_language,
        target_language=course.target_language,
        course_mode=course.course_mode,
        settings=settings,
        ai_adapter=adapter,
    )

    if on_progress:
        on_progress(82, "Mise en page HTML éditoriale et mise à jour des ancres…")

    base_meta = _build_prestige_meta_for_course(db, course=course)
    merged_meta = PrestigeCourseMeta(
        title=resolved_title,
        subtitle=subtitle or base_meta.subtitle,
        subject_name=base_meta.subject_name,
        theme_title=base_meta.theme_title,
        expertise_level=base_meta.expertise_level,
        expertise_detail=base_meta.expertise_detail,
        course_mode=base_meta.course_mode,
        native_language=base_meta.native_language,
        target_language=base_meta.target_language,
        learning_objectives=objectives or base_meta.learning_objectives,
        estimated_minutes=base_meta.estimated_minutes,
    )

    compiled_html = compile_prestige_course_html(meta=merged_meta, documents=blocks)

    course.title = resolved_title
    course.ocr_markdown = synthesized_md
    course.styled_html = compiled_html
    course.ai_digest_markdown = digest_md or None
    course.ai_digest_tokens = estimate_token_count(digest_md) if digest_md else 0
    course.ai_digest_updated_at = utc_now() if digest_md else None
    course.token_estimate = estimate_token_count(synthesized_md)
    course.version += 1
    course.updated_at = utc_now()
    db.flush()

    rev_num = _next_revision_number(db, course.id)
    db.add(
        CourseRevision(
            user_id=course.user_id,
            course_id=course.id,
            revision_number=rev_num,
            ocr_markdown=synthesized_md,
            styled_html=compiled_html,
            change_reason="ai_full_regeneration",
        )
    )
    _refresh_generated_course_block_anchors(db, course=course)
    _invalidate_linked_theme_bundles(db, course=course)
    db.flush()
    return course


def run_full_course_regeneration_job(
    db_manager: DatabaseManager,
    *,
    settings: AppSettings,
    user_id: str,
    course_id: str,
    ai_adapter: _TextGenerator | None = None,
    on_progress: Callable[[int, str], None] | None = None,
) -> str:
    """Exécute la régénération complète sans jamais garder de transaction DB ouverte pendant l'appel IA."""
    if on_progress:
        on_progress(15, "Collecte de tous les documents, vidéos et notes du cours…")

    with db_manager.session_scope() as s:
        course = s.execute(
            select(Course).where(
                Course.id == course_id,
                Course.user_id == user_id,
                Course.deleted_at.is_(None),
            )
        ).scalar_one_or_none()
        if course is None:
            raise ValueError(f"Cours '{course_id}' introuvable.")

        docs = ensure_course_has_initial_document(s, course=course)
        source_ids = [d.source_id for d in docs if d.source_id]
        sources_by_id: dict[str, SourceDocument] = {}
        if source_ids:
            rows = (
                s.execute(
                    select(SourceDocument).where(
                        SourceDocument.id.in_(source_ids),
                        SourceDocument.user_id == user_id,
                    )
                )
                .scalars()
                .all()
            )
            sources_by_id = {row.id: row for row in rows}

        non_empty_docs = [d for d in docs if (d.markdown_content or "").strip()]
        real_docs = [d for d in non_empty_docs if not is_course_preparing_placeholder(d.markdown_content)]
        if real_docs:
            for stale in non_empty_docs:
                if is_course_preparing_placeholder(stale.markdown_content):
                    s.delete(stale)
            s.flush()
            non_empty_docs = real_docs
        if not non_empty_docs:
            recompile_course_from_documents(s, course=course, change_reason="course_recompiled")
            return course.id

        resources_snapshot = _course_resources_snapshot(non_empty_docs, sources_by_id)
        language_note = _course_language_note(course)
        course_mode_snapshot = _course_mode_of(course)
        course_native_lang = course.native_language
        course_target_lang = course.target_language
        course_title_snapshot = course.title
        resource_titles_snapshot = [d.title for d in non_empty_docs]
        doc_count = len(non_empty_docs)

    adapter = ai_adapter
    if adapter is None and settings.google_cloud_project and not settings.demo_mode:
        try:
            adapter = VertexGenAiAdapter(settings)
        except Exception as exc:
            logger.warning("Vertex AI indisponible pour la régénération complète : %s", exc)
            adapter = None

    synthesized_md = ""
    parsed_h1_title: str | None = None
    fallback_ai_title: str | None = None
    if adapter is not None:
        if on_progress:
            on_progress(38, f"Synthèse pédagogique IA de {doc_count} ressource(s)…")
        # Réécriture pédagogique fidèle par extraits (hors transaction DB) ; « » si tout a échoué.
        synthesized_md = synthesize_course_markdown(
            course_title=course_title_snapshot,
            resources=resources_snapshot,
            language_note=language_note,
            course_mode=course_mode_snapshot,
            settings=settings,
            adapter=adapter,
            on_progress=on_progress,
        )

        # Garantit un titre court frais même si la synthèse principale a omis la ligne `# Titre`
        if len(synthesized_md) >= 80:
            parsed_h1_title, _, _, _ = _parse_synthesized_markdown_to_blocks(
                synthesized_md,
                fallback_title=course_title_snapshot,
            )
            if not parsed_h1_title:
                fallback_ai_title = generate_short_course_title(
                    content_markdown=synthesized_md,
                    fallback_title=course_title_snapshot,
                    settings=settings,
                    native_language=course_native_lang,
                    ai_adapter=adapter,
                    resource_titles=resource_titles_snapshot,
                )

    if on_progress:
        on_progress(76, "Génération du condensé IA haute densité…")

    digest_md = ""
    if len(synthesized_md) >= 80:
        digest_md = generate_course_ai_digest(
            course_title=parsed_h1_title or fallback_ai_title or course_title_snapshot,
            content_markdown=synthesized_md,
            native_language=course_native_lang,
            target_language=course_target_lang,
            course_mode=course_mode_snapshot.value,
            settings=settings,
            ai_adapter=adapter,
        )

    if on_progress:
        on_progress(82, "Mise en page HTML éditoriale et mise à jour des ancres…")

    with db_manager.session_scope() as s:
        course = s.execute(
            select(Course).where(
                Course.id == course_id,
                Course.user_id == user_id,
                Course.deleted_at.is_(None),
            )
        ).scalar_one_or_none()
        if course is None:
            raise ValueError(f"Cours '{course_id}' introuvable.")

        if len(synthesized_md) < 80:
            cleaned_title = sanitize_short_course_title(course.title)
            if cleaned_title != course.title:
                course.title = cleaned_title
            recompile_course_from_documents(
                s,
                course=course,
                change_reason="course_recompiled" if adapter is None else "course_recompiled_fallback",
                settings=settings,
                ai_adapter=adapter,
            )
            return course.id

        generated_title, subtitle, objectives, blocks = _parse_synthesized_markdown_to_blocks(
            synthesized_md,
            fallback_title=course.title,
        )
        resolved_title = generated_title or fallback_ai_title or sanitize_short_course_title(course.title)
        base_meta = _build_prestige_meta_for_course(s, course=course)
        merged_meta = PrestigeCourseMeta(
            title=resolved_title,
            subtitle=subtitle or base_meta.subtitle,
            subject_name=base_meta.subject_name,
            theme_title=base_meta.theme_title,
            expertise_level=base_meta.expertise_level,
            expertise_detail=base_meta.expertise_detail,
            course_mode=base_meta.course_mode,
            native_language=base_meta.native_language,
            target_language=base_meta.target_language,
            learning_objectives=objectives or base_meta.learning_objectives,
            estimated_minutes=base_meta.estimated_minutes,
        )
        compiled_html = compile_prestige_course_html(meta=merged_meta, documents=blocks)
        course.title = resolved_title
        course.ocr_markdown = synthesized_md
        course.styled_html = compiled_html
        course.ai_digest_markdown = digest_md or None
        course.ai_digest_tokens = estimate_token_count(digest_md) if digest_md else 0
        course.ai_digest_updated_at = utc_now() if digest_md else None
        course.token_estimate = estimate_token_count(synthesized_md)
        course.version += 1
        course.updated_at = utc_now()
        s.flush()

        rev_num = _next_revision_number(s, course.id)
        s.add(
            CourseRevision(
                user_id=course.user_id,
                course_id=course.id,
                revision_number=rev_num,
                ocr_markdown=synthesized_md,
                styled_html=compiled_html,
                change_reason="ai_full_regeneration",
            )
        )
        _refresh_generated_course_block_anchors(s, course=course)
        _invalidate_linked_theme_bundles(s, course=course)
        s.flush()
        resolved_theme_id = course.theme_id
        resolved_course_id = course.id

    if adapter is not None and resolved_theme_id:
        try:
            from app.flashback.definitions_engine import generate_theme_definitions
            from app.offline_mode import OfflineModeError

            with db_manager.session_scope() as s:
                generate_theme_definitions(
                    s,
                    user_id=user_id,
                    theme_id=resolved_theme_id,
                    settings=settings,
                    vertex=adapter,  # type: ignore[arg-type]
                    force=True,
                )
        except (OfflineModeError, LookupError, ValueError, RuntimeError, OSError) as exc:
            logger.debug("Auto-génération des définitions ignorée après régénération : %s", exc)

    return resolved_course_id
