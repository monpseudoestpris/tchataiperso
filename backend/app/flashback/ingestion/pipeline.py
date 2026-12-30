"""Pipeline d'ingestion multi-sources sans perte (Teaser < 2s -> OCR/STT/Web/YouTube -> Triple Vue + Ancres)."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, replace
import hashlib
import io
import json
from pathlib import Path
import re
from typing import Protocol

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import (
    AiConfigurationError,
    AiProviderError,
    AiTaskKind,
    ExtractedFigure,
    GenerationRequest,
    MistralOcrSttAdapter,
    ModelRouter,
    OcrDocumentResult,
    TranscriptionResult,
    VertexGenAiAdapter,
)
from app.flashback.config import AppSettings
from app.flashback.course_digest import generate_course_ai_digest
from app.flashback.course_documents_service import (
    append_course_document,
    ensure_course_has_initial_document,
)
from app.flashback.course_synthesizer import (
    enqueue_course_full_regeneration,
    generate_short_course_title,
)
from app.flashback.coverage_text import split_text_chunks
from app.flashback.db import DatabaseManager
from app.flashback.dual_theme_linker import (
    attach_course_to_themes,
    infer_dual_themes_from_content,
    resolve_or_create_subject,
    resolve_or_create_theme,
)
from app.flashback.editorial_prestige import (
    PrestigeCourseMeta,
    PrestigeDocumentBlock,
    compile_prestige_course_html,
)
from app.flashback.ingestion.doc_extractor import extract_word_document_sections
from app.flashback.ingestion.extractors import (
    SectionSlice,
    extract_html_article_sections,
    extract_pptx_sections,
)
from app.flashback.ingestion.ssrf_guard import DnsResolver, default_dns_resolver, fetch_url_safely
from app.flashback.ingestion.youtube_transcript import fetch_youtube_transcript_slices
from app.flashback.models import (
    AnchorLocatorKind,
    CitationAnchor,
    Course,
    CourseDocument,
    CourseDocumentKind,
    CourseMode,
    CourseRevision,
    IngestionStatus,
    SourceDocument,
    SourceKind,
    Subject,
    Theme,
    UserProfile,
    utc_now,
)
from app.flashback.vault import RawVault, write_derived_user_file
from app.flashback.worker_loop import wake_flashback_worker
from app.flashback.zero_loss import estimate_token_count
from app.google_cloud import clean_secret


def _has_mistral_key(settings: AppSettings) -> bool:
    clair_cfg = getattr(settings, "clair_settings", None)
    raw_secret = (
        getattr(clair_cfg, "mistral_api_key", None)
        if clair_cfg is not None
        else getattr(settings, "mistral_api_key", None)
    )
    return bool(clean_secret(raw_secret))


def _resolve_stt_provider(settings: AppSettings) -> str:
    clair_cfg = getattr(settings, "clair_settings", None)
    raw = getattr(settings, "stt_provider", None) or (
        getattr(clair_cfg, "stt_provider", "auto") if clair_cfg is not None else "auto"
    )
    return str(raw or "auto").strip().lower()


def _resolve_ocr_provider(settings: AppSettings) -> str:
    raw = getattr(settings, "ocr_provider", None)
    if raw:
        return str(raw).strip().lower()
    return "google"


@dataclass(frozen=True)
class _SourceContextSnapshot:
    source_id: str
    user_id: str
    theme_id: str | None
    source_kind: SourceKind
    original_filename: str
    mime_type: str
    raw_storage_path: str
    sha256: str
    course_mode: CourseMode
    native_language: str
    target_language: str | None
    hobbies: tuple[str, ...]
    target_course_id: str | None = None
    fixed_primary_theme_title: str | None = None
    existing_theme_titles: tuple[str, ...] = ()


def _build_instant_teaser(
    ctx: _SourceContextSnapshot,
    *,
    router: ModelRouter,
    vertex: VertexGenAiAdapter,
) -> dict[str, object]:
    """Génère en < 2 s un ImportTeaser vivant via Flash-Lite pour éliminer tout écran vide."""
    clean_name = Path(ctx.original_filename).stem.replace("_", " ").replace("-", " ").strip()
    display_topic = clean_name or "Nouveau support de cours"
    hobby_hint = ctx.hobbies[0] if ctx.hobbies else "la vie quotidienne"

    mode_badge = (
        f"Bilingue {ctx.native_language} → {ctx.target_language}"
        if ctx.course_mode == CourseMode.LANGUAGE
        else f"Cours {ctx.native_language}"
    )
    default_hook = (
        "Pendant que l'OCR extrait chaque formule et schéma sans perte, "
        f"prépare-toi à relier ce sujet à {hobby_hint} !"
    )
    fallback_teaser: dict[str, object] = {
        "headline": f"Préparation de « {display_topic} »",
        "fun_hook": default_hook,
        "warmup_questions": [
            f"Que sais-tu déjà spontanément sur {display_topic} ?",
            "Quels sont les 2 points clés que tu veux maîtriser aujourd'hui ?",
        ],
        "mode_badge": mode_badge,
    }

    route = router.route(task=AiTaskKind.IMPORT_TEASER, course_mode=ctx.course_mode)
    prompt = (
        f"Sujet importé : '{display_topic}' (mode={ctx.course_mode.value}, "
        f"langue={ctx.native_language}, cible={ctx.target_language or 'aucune'}, "
        f"passion élève='{hobby_hint}'). "
        'Réponds en JSON strict {"headline": str, "fun_hook": str, "warmup_questions": [str, str]}.'
    )
    try:
        res = vertex.generate_text(
            GenerationRequest(prompt=prompt, response_mime_type="application/json"),
            route,
        )
        parsed = json.loads(res.text)
        if (
            isinstance(parsed, dict)
            and "headline" in parsed
            and isinstance(parsed.get("warmup_questions"), list)
        ):
            raw_qs = parsed["warmup_questions"]
            return {
                "headline": str(parsed["headline"])[:180],
                "fun_hook": str(parsed.get("fun_hook") or default_hook)[:280],
                "warmup_questions": [str(q)[:200] for q in raw_qs[:3]],
                "mode_badge": mode_badge,
            }
    except (AiProviderError, json.JSONDecodeError, ValueError):
        pass

    return fallback_teaser


_PAGE_COUNTER_LINE_RE = re.compile(r"^\s*\d{1,3}\s*/\s*\d{1,3}\s*$")
_MULTI_BLANK_RE = re.compile(r"\n{3,}")


def _clean_ocr_page_markdown(raw_md: str) -> str:
    cleaned_lines = [
        line.rstrip()
        for line in raw_md.splitlines()
        if not _PAGE_COUNTER_LINE_RE.match(line)
    ]
    return _MULTI_BLANK_RE.sub("\n\n", "\n".join(cleaned_lines)).strip()


def _store_derived_figure(
    *,
    derived_dir: Path,
    user_id: str,
    source_id: str,
    fig: ExtractedFigure,
) -> str:
    ext = ".jpg" if "jpeg" in fig.mime_type else ".png"
    safe_fig_token = hashlib.sha256(
        f"{source_id}:{fig.figure_id}".encode("utf-8")
    ).hexdigest()[:16]
    return write_derived_user_file(
        derived_dir,
        user_id=user_id,
        sub_dir="figures",
        filename=f"{safe_fig_token}{ext}",
        content=fig.image_bytes,
    )


class OcrSttProviderProtocol(Protocol):
    def extract_document_ocr(
        self,
        *,
        file_bytes: bytes,
        mime_type: str,
        filename: str = "document.pdf",
    ) -> OcrDocumentResult: ...

    def transcribe_audio(
        self,
        *,
        audio_bytes: bytes,
        mime_type: str = "audio/webm",
        filename: str = "chunk.webm",
        course_mode: CourseMode = CourseMode.STANDARD,
        native_language: str = "fr",
        target_language: str | None = None,
    ) -> TranscriptionResult: ...


class SourceIngestionPipeline:
    """Pipeline d'ingestion sans perte : Teaser < 2s -> Extraction -> HTML Éditorial -> CitationAnchors.

    Ne maintient JAMAIS de transaction SQL ouverte pendant les appels réseau/OCR/LLM.
    """

    def __init__(
        self,
        *,
        settings: AppSettings,
        db_manager: DatabaseManager,
        vertex: VertexGenAiAdapter | None = None,
        mistral: OcrSttProviderProtocol | None = None,
        dns_resolver: DnsResolver = default_dns_resolver,
    ) -> None:
        self._settings = settings
        self._db = db_manager
        self._router = ModelRouter(settings)
        self._vertex = vertex or VertexGenAiAdapter(settings)
        self._mistral_injected = mistral is not None
        self._mistral = mistral or MistralOcrSttAdapter(settings)
        self._vault = RawVault(settings.raw_vault_dir, max_upload_bytes=settings.max_upload_bytes)
        self._dns_resolver = dns_resolver

    def run_for_source(
        self,
        *,
        source_id: str,
        user_id: str,
        on_progress: Callable[[int, str], None] | None = None,
        defer_regeneration: bool = False,
    ) -> str:
        ctx = self._load_and_mark_processing(source_id=source_id, user_id=user_id)
        if on_progress is not None:
            on_progress(15, "Fichier vérifié (SHA-256) · préparation de l'aperçu...")

        teaser = _build_instant_teaser(ctx, router=self._router, vertex=self._vertex)
        self._persist_teaser(source_id=ctx.source_id, user_id=ctx.user_id, teaser=teaser)
        if on_progress is not None:
            if ctx.source_kind == SourceKind.YOUTUBE:
                on_progress(30, "Récupération de la vidéo YouTube et du transcript...")
            elif ctx.source_kind == SourceKind.AUDIO:
                on_progress(30, "Transcription audio et découpage horodaté en cours...")
            else:
                on_progress(30, "Extraction OCR / lecture du document en cours...")

        inferred_title, slices, section_meta = self._extract_all_slices(ctx)
        if on_progress is not None:
            on_progress(62, "Analyse des schémas et figures...")

        slices = self._enrich_slices_with_figure_descriptions(ctx=ctx, slices=slices)
        if on_progress is not None:
            on_progress(
                78,
                "Fusion dans le cours existant..."
                if ctx.target_course_id is not None
                else "Classement matière et thèmes...",
            )

        auto_dual_taxonomy: tuple[str, str, list[str]] | None = None
        if ctx.target_course_id is None:
            ocr_sample = "\n\n".join(sl.markdown for sl in slices[:4])
            inferred_title = generate_short_course_title(
                content_markdown=ocr_sample,
                fallback_title=inferred_title,
                settings=self._settings,
                native_language=ctx.native_language,
                ai_adapter=self._vertex,
            )
            auto_dual_taxonomy = infer_dual_themes_from_content(
                title=inferred_title,
                ocr_markdown=ocr_sample,
                course_mode=ctx.course_mode.value,
                target_language=ctx.target_language,
                settings=self._settings,
                vertex=self._vertex,
                existing_theme_titles=ctx.existing_theme_titles,
                fixed_primary_theme=ctx.fixed_primary_theme_title,
            )

        precomputed_digest = ""
        if ctx.target_course_id is None:
            full_preview_md = "\n\n".join(sl.markdown for sl in slices if (sl.markdown or "").strip())
            precomputed_digest = generate_course_ai_digest(
                course_title=inferred_title,
                content_markdown=full_preview_md,
                native_language=ctx.native_language,
                target_language=ctx.target_language,
                course_mode=ctx.course_mode.value,
                settings=self._settings,
                ai_adapter=self._vertex,
            )

        if on_progress is not None:
            on_progress(90, "Mise en forme HTML éditoriale et indexation...")

        course_id, enqueued_regen = self._commit_ingested_course(
            ctx=ctx,
            inferred_title=inferred_title,
            slices=slices,
            auto_dual_taxonomy=auto_dual_taxonomy,
            section_meta=section_meta,
            precomputed_digest=precomputed_digest,
            defer_regeneration=defer_regeneration,
        )
        if enqueued_regen:
            wake_flashback_worker()
        return course_id

    def run_for_source_batch(
        self,
        *,
        source_ids: list[str],
        user_id: str,
        target_course_id: str | None = None,
        on_progress: Callable[[int, str], None] | None = None,
    ) -> str:
        """Ingère séquentiellement plusieurs sources et les fusionne dans un seul et même Course."""
        if not source_ids:
            raise ValueError("Lot d'ingestion vide.")

        resolved_course_id = target_course_id
        total = len(source_ids)
        appended_any = False
        for idx, sid in enumerate(source_ids):
            already_completed = False
            with self._db.session_scope() as s:
                src = s.execute(
                    select(SourceDocument).where(
                        SourceDocument.id == sid,
                        SourceDocument.user_id == user_id,
                        SourceDocument.deleted_at.is_(None),
                    )
                ).scalar_one_or_none()
                if src is None:
                    raise ValueError(f"SourceDocument '{sid}' introuvable dans le lot.")

                if src.ingestion_status == IngestionStatus.COMPLETED.value:
                    already_completed = True
                    if resolved_course_id is None:
                        doc_row = (
                            s.execute(
                                select(CourseDocument).where(
                                    CourseDocument.source_id == sid,
                                    CourseDocument.user_id == user_id,
                                )
                            )
                            .scalars()
                            .first()
                        )
                        if doc_row is not None:
                            resolved_course_id = doc_row.course_id
                        else:
                            c_row = (
                                s.execute(
                                    select(Course).where(
                                        Course.source_id == sid,
                                        Course.user_id == user_id,
                                        Course.deleted_at.is_(None),
                                    )
                                )
                                .scalars()
                                .first()
                            )
                            if c_row is not None:
                                resolved_course_id = c_row.id
                elif resolved_course_id is not None and src.target_course_id != resolved_course_id:
                    src.target_course_id = resolved_course_id
                    src.updated_at = utc_now()

            if not already_completed:
                def _sub_progress(sub_pct: int, sub_msg: str, *, doc_idx: int = idx) -> None:
                    if on_progress is None:
                        return
                    span_start = 10 + (doc_idx / total) * 86
                    span_size = 86 / total
                    mapped = min(96, max(10, round(span_start + (sub_pct / 100.0) * span_size)))
                    on_progress(mapped, f"[Doc {doc_idx + 1}/{total}] {sub_msg}")

                was_appending = resolved_course_id is not None
                resolved_course_id = self.run_for_source(
                    source_id=sid,
                    user_id=user_id,
                    on_progress=_sub_progress if on_progress is not None else None,
                    defer_regeneration=True,
                )
                if was_appending:
                    appended_any = True

            if on_progress is not None:
                pct = min(96, max(15, round(10 + ((idx + 1) / total) * 86)))
                on_progress(pct, f"Document {idx + 1}/{total} intégré au cours...")

        if resolved_course_id is None:
            raise ValueError("Aucun cours résolu après traitement du lot.")

        if appended_any:
            with self._db.session_scope() as s:
                _, already_queued = enqueue_course_full_regeneration(
                    s,
                    user_id=user_id,
                    course_id=resolved_course_id,
                    trigger_reason="auto_append_batch",
                )
            if not already_queued:
                wake_flashback_worker()

        return resolved_course_id

    def _load_and_mark_processing(self, *, source_id: str, user_id: str) -> _SourceContextSnapshot:
        with self._db.session_scope() as s:
            src = s.execute(
                select(SourceDocument).where(
                    SourceDocument.id == source_id,
                    SourceDocument.user_id == user_id,
                    SourceDocument.deleted_at.is_(None),
                )
            ).scalar_one_or_none()
            if src is None:
                raise ValueError(f"SourceDocument '{source_id}' introuvable.")

            profile = s.get(UserProfile, user_id)
            hobbies = tuple(profile.hobbies or []) if profile is not None else ()

            fixed_theme_title: str | None = None
            if src.theme_id is not None:
                fixed_theme = s.get(Theme, src.theme_id)
                if fixed_theme is not None and fixed_theme.user_id == user_id:
                    fixed_theme_title = fixed_theme.title

            existing_titles = tuple(
                t
                for t in s.execute(
                    select(Theme.title).where(
                        Theme.user_id == user_id,
                        Theme.deleted_at.is_(None),
                    )
                ).scalars()
            )

            src.ingestion_status = IngestionStatus.PROCESSING.value
            src.updated_at = utc_now()

            return _SourceContextSnapshot(
                source_id=src.id,
                user_id=src.user_id,
                theme_id=src.theme_id,
                source_kind=SourceKind(src.source_kind),
                original_filename=src.original_filename,
                mime_type=src.mime_type,
                raw_storage_path=src.raw_storage_path,
                sha256=src.sha256,
                course_mode=CourseMode(src.course_mode),
                native_language=src.native_language,
                target_language=src.target_language,
                hobbies=hobbies,
                target_course_id=src.target_course_id,
                fixed_primary_theme_title=fixed_theme_title,
                existing_theme_titles=existing_titles,
            )

    def _persist_teaser(
        self,
        *,
        source_id: str,
        user_id: str,
        teaser: dict[str, object],
    ) -> None:
        with self._db.session_scope() as s:
            src = s.execute(
                select(SourceDocument).where(
                    SourceDocument.id == source_id,
                    SourceDocument.user_id == user_id,
                )
            ).scalar_one_or_none()
            if src is not None:
                src.import_teaser_json = teaser
                src.ingestion_status = IngestionStatus.TEASER_READY.value
                src.updated_at = utc_now()

    def _transcribe_audio(
        self,
        *,
        ctx: _SourceContextSnapshot,
        raw_bytes: bytes,
    ) -> TranscriptionResult:
        mime = ctx.mime_type or "audio/mpeg"
        filename = ctx.original_filename or "audio.mp3"
        if self._mistral_injected:
            return self._mistral.transcribe_audio(
                audio_bytes=raw_bytes,
                mime_type=mime,
                filename=filename,
                course_mode=ctx.course_mode,
                native_language=ctx.native_language,
                target_language=ctx.target_language,
            )

        has_mistral = _has_mistral_key(self._settings)
        pref = _resolve_stt_provider(self._settings)
        ocr_pref = _resolve_ocr_provider(self._settings)
        prefer_google = pref == "google" or (pref == "auto" and (ocr_pref == "google" or not has_mistral))

        if prefer_google:
            try:
                return self._vertex.transcribe_audio(
                    audio_bytes=raw_bytes,
                    mime_type=mime,
                    filename=filename,
                    course_mode=ctx.course_mode,
                    native_language=ctx.native_language,
                    target_language=ctx.target_language,
                )
            except AiProviderError:
                if not has_mistral:
                    raise
                return self._mistral.transcribe_audio(
                    audio_bytes=raw_bytes,
                    mime_type=mime,
                    filename=filename,
                    course_mode=ctx.course_mode,
                    native_language=ctx.native_language,
                    target_language=ctx.target_language,
                )

        try:
            return self._mistral.transcribe_audio(
                audio_bytes=raw_bytes,
                mime_type=mime,
                filename=filename,
                course_mode=ctx.course_mode,
                native_language=ctx.native_language,
                target_language=ctx.target_language,
            )
        except (AiProviderError, AiConfigurationError):
            return self._vertex.transcribe_audio(
                audio_bytes=raw_bytes,
                mime_type=mime,
                filename=filename,
                course_mode=ctx.course_mode,
                native_language=ctx.native_language,
                target_language=ctx.target_language,
            )

    def _extract_all_slices(
        self,
        ctx: _SourceContextSnapshot,
    ) -> tuple[str, list[SectionSlice], dict[str, object]]:
        default_title = (
            Path(ctx.original_filename).stem.replace("_", " ").strip() or "Cours importé"
        )

        if ctx.source_kind in {SourceKind.WEB_URL, SourceKind.YOUTUBE}:
            raw_url_file = self._vault.resolve_verified_path(
                user_id=ctx.user_id,
                relative_path=ctx.raw_storage_path,
                expected_sha256=ctx.sha256,
            )
            target_url = raw_url_file.read_text(encoding="utf-8").strip()
            if ctx.source_kind == SourceKind.YOUTUBE:
                yt_res = fetch_youtube_transcript_slices(
                    target_url,
                    native_language=ctx.native_language,
                    target_language=ctx.target_language,
                    dns_resolver=self._dns_resolver,
                )
                yt_meta: dict[str, object] = {
                    "youtube_video_id": yt_res.video_id,
                    "youtube_url": yt_res.url,
                    "youtube_author": yt_res.author,
                    "youtube_duration": yt_res.duration,
                    "youtube_lang_label": yt_res.lang_label,
                    "has_transcript": yt_res.has_transcript,
                    "transcript_segments": yt_res.transcript_segments,
                    "thumbnail_url": yt_res.thumbnail_url,
                }
                return yt_res.title, yt_res.slices, yt_meta

            fetched_web = fetch_url_safely(target_url, dns_resolver=self._dns_resolver)
            web_title, web_slices = extract_html_article_sections(
                fetched_web.body_bytes, source_url=fetched_web.final_url
            )
            return web_title, web_slices, {"source_url": fetched_web.final_url}

        raw_path = self._vault.resolve_verified_path(
            user_id=ctx.user_id,
            relative_path=ctx.raw_storage_path,
            expected_sha256=ctx.sha256,
        )
        raw_bytes = raw_path.read_bytes()

        if ctx.source_kind == SourceKind.DOCX:
            return default_title, extract_word_document_sections(raw_bytes), {}

        if ctx.source_kind == SourceKind.PPTX:
            return default_title, extract_pptx_sections(raw_bytes), {}

        if ctx.source_kind == SourceKind.AUDIO:
            tr = self._transcribe_audio(ctx=ctx, raw_bytes=raw_bytes)
            audio_meta: dict[str, object] = {
                "audio_mime_type": ctx.mime_type or "audio/mpeg",
                "transcript_segments": len(tr.segments),
                "stt_model": tr.provider_model,
            }
            if tr.segments:
                audio_slices = [
                    SectionSlice(
                        section_number=int(seg.start_seconds),
                        locator_kind=AnchorLocatorKind.AUDIO_TIMESTAMP.value,
                        markdown=seg.text,
                    )
                    for seg in tr.segments
                    if seg.text.strip()
                ]
                if audio_slices:
                    return default_title, audio_slices, audio_meta
            return (
                default_title,
                [
                    SectionSlice(
                        section_number=0,
                        locator_kind=AnchorLocatorKind.AUDIO_TIMESTAMP.value,
                        markdown=tr.full_text,
                    )
                ],
                audio_meta,
            )

        use_google_ocr = (
            _resolve_ocr_provider(self._settings) == "google" and not self._mistral_injected
        )
        if use_google_ocr:
            try:
                ocr_doc = self._vertex.extract_document_ocr(
                    file_bytes=raw_bytes,
                    mime_type=ctx.mime_type or "application/pdf",
                    filename=ctx.original_filename or "document.pdf",
                )
            except AiProviderError:
                if not _has_mistral_key(self._settings):
                    raise
                ocr_doc = self._mistral.extract_document_ocr(
                    file_bytes=raw_bytes,
                    mime_type=ctx.mime_type or "application/pdf",
                    filename=ctx.original_filename or "document.pdf",
                )
        else:
            ocr_doc = self._mistral.extract_document_ocr(
                file_bytes=raw_bytes,
                mime_type=ctx.mime_type or "application/pdf",
                filename=ctx.original_filename or "document.pdf",
            )
        ocr_slices = [
            SectionSlice(
                section_number=p.page_number,
                locator_kind=AnchorLocatorKind.PDF_PAGE.value,
                markdown=p.markdown,
                figures=p.figures,
            )
            for p in ocr_doc.pages
        ]
        return default_title, ocr_slices, {}

    def _enrich_slices_with_figure_descriptions(
        self,
        *,
        ctx: _SourceContextSnapshot,
        slices: list[SectionSlice],
    ) -> list[SectionSlice]:
        """Décrit chaque figure extraite via Gemini Vision (hors transaction SQL, avec repli gracieux)."""
        max_described_figures = 24
        described_count = 0
        enriched: list[SectionSlice] = []

        for sl in slices:
            if not sl.figures:
                enriched.append(sl)
                continue

            new_figs: list[ExtractedFigure] = []
            for fig in sl.figures:
                if fig.description.strip() or described_count >= max_described_figures:
                    new_figs.append(fig)
                    continue
                described_count += 1
                desc = ""
                try:
                    desc = self._vertex.describe_figure(
                        image_bytes=fig.image_bytes,
                        mime_type=fig.mime_type,
                        page_context=sl.markdown,
                        native_language=ctx.native_language,
                    )
                except AiProviderError:
                    mistral_describe = getattr(self._mistral, "describe_figure", None)
                    if callable(mistral_describe) and _has_mistral_key(self._settings):
                        try:
                            desc = str(
                                mistral_describe(
                                    image_bytes=fig.image_bytes,
                                    mime_type=fig.mime_type,
                                    page_context=sl.markdown,
                                    native_language=ctx.native_language,
                                )
                                or ""
                            )
                        except AiProviderError:
                            desc = ""
                new_figs.append(replace(fig, description=desc))

            enriched.append(
                SectionSlice(
                    section_number=sl.section_number,
                    locator_kind=sl.locator_kind,
                    markdown=sl.markdown,
                    figures=tuple(new_figs),
                )
            )
        return enriched

    def _build_slices_and_figure_anchors(
        self,
        s: Session,
        *,
        ctx: _SourceContextSnapshot,
        theme_id: str,
        inferred_title: str,
        slices: list[SectionSlice],
        short_src: str,
        course_id: str | None = None,
    ) -> tuple[list[str], list[CitationAnchor], list[CitationAnchor]]:
        assembled_md_parts: list[str] = []
        pending_anchors: list[CitationAnchor] = []
        created_fig_anchors: list[CitationAnchor] = []
        fig_counter = 0

        for idx, sl in enumerate(slices, start=1):
            if sl.locator_kind == AnchorLocatorKind.AUDIO_TIMESTAMP.value:
                ts_sec = max(0, sl.section_number)
                mm, ss = divmod(ts_sec, 60)
                code = f"S{short_src}-T{ts_sec:04d}"
                header_tag = f"**[{mm:02d}:{ss:02d}]** [{code}]"
                page_num = None
                timestamp_sec: int | None = ts_sec
            elif sl.locator_kind == AnchorLocatorKind.PDF_PAGE.value:
                p_num = max(1, sl.section_number)
                code = f"S{short_src}-P{p_num:02d}"
                header_tag = f"### Page {p_num} [{code}]"
                page_num = p_num
                timestamp_sec = None
            else:
                b_num = max(1, idx)
                code = f"S{short_src}-B{b_num:02d}"
                header_tag = f"### Section {b_num} [{code}]"
                page_num = None
                timestamp_sec = None

            section_md = _clean_ocr_page_markdown(sl.markdown)
            pending_anchors.append(
                CitationAnchor(
                    user_id=ctx.user_id,
                    theme_id=theme_id,
                    course_id=course_id,
                    source_id=ctx.source_id,
                    anchor_code=code,
                    locator_kind=sl.locator_kind,
                    page_number=page_num,
                    timestamp_seconds=timestamp_sec,
                    verbatim_excerpt=section_md[:4000] or inferred_title,
                )
            )

            fig_md_links: list[str] = []
            for fig in sl.figures:
                fig_counter += 1
                fig_code = f"S{short_src}-F{fig_counter:02d}"
                rel_fig = _store_derived_figure(
                    derived_dir=self._settings.derived_storage_dir,
                    user_id=ctx.user_id,
                    source_id=ctx.source_id,
                    fig=fig,
                )
                fig_desc = fig.description.strip()
                fig_anchor = CitationAnchor(
                    user_id=ctx.user_id,
                    theme_id=theme_id,
                    course_id=course_id,
                    source_id=ctx.source_id,
                    anchor_code=fig_code,
                    locator_kind=AnchorLocatorKind.FIGURE.value,
                    page_number=sl.section_number,
                    verbatim_excerpt=(
                        fig_desc[:4000]
                        if fig_desc
                        else f"Figure extraite page {sl.section_number} ({fig.figure_id})"
                    ),
                    figure_storage_path=rel_fig,
                )
                s.add(fig_anchor)
                s.flush()
                created_fig_anchors.append(fig_anchor)
                fig_md = f"![Schéma {fig_code}](/api/flashback/ingestion/figures/{fig_anchor.id})"
                if fig_desc:
                    quoted_desc = "\n".join(
                        f"> {line.strip()}" for line in fig_desc.splitlines() if line.strip()
                    )
                    fig_block = (
                        f"{fig_md}\n\n> **[Description du schéma {fig_code}]**\n{quoted_desc}"
                    )
                else:
                    fig_block = fig_md
                inline_fig_re = re.compile(
                    r"!\[[^\]]*\]\(" + re.escape(fig.figure_id) + r"\)"
                )
                updated_section_md, replaced_count = inline_fig_re.subn(
                    lambda _m, blk=fig_block: blk,
                    section_md,
                )
                if replaced_count > 0:
                    section_md = updated_section_md
                else:
                    fig_md_links.append(fig_block)

            section_chunks = split_text_chunks(section_md, 4000) or [inferred_title]
            head_anchor = pending_anchors[-1]
            head_anchor.verbatim_excerpt = section_chunks[0]
            for chunk_idx, chunk in enumerate(section_chunks[1:], start=2):
                pending_anchors.append(
                    CitationAnchor(
                        user_id=head_anchor.user_id,
                        theme_id=head_anchor.theme_id,
                        course_id=head_anchor.course_id,
                        source_id=head_anchor.source_id,
                        anchor_code=f"{head_anchor.anchor_code}_{chunk_idx}",
                        locator_kind=head_anchor.locator_kind,
                        page_number=head_anchor.page_number,
                        timestamp_seconds=head_anchor.timestamp_seconds,
                        verbatim_excerpt=chunk,
                    )
                )
            block_pieces = [header_tag]
            if section_md:
                block_pieces.append(section_md)
            block_pieces.extend(fig_md_links)
            assembled_md_parts.append("\n\n".join(block_pieces))

        return assembled_md_parts, pending_anchors, created_fig_anchors

    def _commit_ingested_course(
        self,
        *,
        ctx: _SourceContextSnapshot,
        inferred_title: str,
        slices: list[SectionSlice],
        auto_dual_taxonomy: tuple[str, str, list[str]] | None = None,
        section_meta: dict[str, object] | None = None,
        precomputed_digest: str = "",
        defer_regeneration: bool = False,
    ) -> tuple[str, bool]:
        short_src = ctx.source_id.split("-", 1)[0].upper()

        with self._db.session_scope() as s:
            if ctx.target_course_id is not None:
                target_course = s.execute(
                    select(Course).where(
                        Course.id == ctx.target_course_id,
                        Course.user_id == ctx.user_id,
                        Course.deleted_at.is_(None),
                    )
                ).scalar_one_or_none()
                if target_course is None:
                    raise ValueError(f"Cours cible '{ctx.target_course_id}' introuvable.")

                src_row = s.get(SourceDocument, ctx.source_id)
                if src_row is not None:
                    src_row.theme_id = target_course.theme_id

                assembled_md_parts, pending_anchors, _fig_ancs = (
                    self._build_slices_and_figure_anchors(
                        s,
                        ctx=ctx,
                        theme_id=target_course.theme_id,
                        inferred_title=inferred_title,
                        slices=slices,
                        short_src=short_src,
                        course_id=target_course.id,
                    )
                )
                full_markdown = "\n\n".join(assembled_md_parts).strip()

                for anc in pending_anchors:
                    anc.course_id = target_course.id
                    s.add(anc)
                s.flush()

                append_course_document(
                    s,
                    course=target_course,
                    doc_kind=CourseDocumentKind.IMPORTED_SOURCE.value,
                    title=inferred_title[:240],
                    markdown_content=full_markdown,
                    source_id=ctx.source_id,
                    section_meta=section_meta,
                    change_reason="document_appended",
                )
                enqueued_now = False
                if not defer_regeneration:
                    _, already_queued = enqueue_course_full_regeneration(
                        s,
                        user_id=ctx.user_id,
                        course_id=target_course.id,
                        trigger_reason="auto_append_source",
                    )
                    enqueued_now = not already_queued
                if src_row is not None:
                    src_row.ingestion_status = IngestionStatus.COMPLETED.value
                    src_row.page_or_duration_count = len(slices)
                    src_row.updated_at = utc_now()
                return target_course.id, enqueued_now

            subj_name, color_tok, theme_titles = auto_dual_taxonomy or (
                "Culture & Études Générales",
                "coral" if ctx.course_mode == CourseMode.LANGUAGE else "cobalt",
                [inferred_title[:180], "Synthèse & Concepts Clés"],
            )
            primary_title = theme_titles[0] if theme_titles else inferred_title[:180]
            secondary_title = (
                theme_titles[1] if len(theme_titles) >= 2 else "Synthèse & Concepts Clés"
            )

            theme_id = ctx.theme_id
            target_subject_id: str | None = None
            if theme_id is None:
                target_subj = resolve_or_create_subject(
                    s,
                    user_id=ctx.user_id,
                    name=subj_name,
                    color_token=color_tok,
                )
                target_subject_id = target_subj.id
                auto_theme = resolve_or_create_theme(
                    s,
                    user_id=ctx.user_id,
                    subject_id=target_subj.id,
                    title=primary_title,
                    course_mode=ctx.course_mode.value,
                    native_language=ctx.native_language,
                    target_language=ctx.target_language,
                )
                theme_id = auto_theme.id
            else:
                existing_primary = s.get(Theme, theme_id)
                if existing_primary is not None:
                    target_subject_id = existing_primary.subject_id

            if target_subject_id is None:
                target_subj = resolve_or_create_subject(
                    s,
                    user_id=ctx.user_id,
                    name=subj_name,
                    color_token=color_tok,
                )
                target_subject_id = target_subj.id

            secondary_theme = resolve_or_create_theme(
                s,
                user_id=ctx.user_id,
                subject_id=target_subject_id,
                title=secondary_title,
                course_mode=ctx.course_mode.value,
                native_language=ctx.native_language,
                target_language=ctx.target_language,
            )
            secondary_theme_ids = (
                [secondary_theme.id] if secondary_theme.id != theme_id else []
            )

            src_row = s.get(SourceDocument, ctx.source_id)
            if src_row is not None:
                src_row.theme_id = theme_id

            assembled_md_parts, pending_anchors, created_fig_anchors = (
                self._build_slices_and_figure_anchors(
                    s,
                    ctx=ctx,
                    theme_id=theme_id,
                    inferred_title=inferred_title,
                    slices=slices,
                    short_src=short_src,
                )
            )

            full_markdown = "\n\n".join(assembled_md_parts).strip()
            resolved_theme = s.get(Theme, theme_id)
            resolved_subj = (
                s.get(Subject, resolved_theme.subject_id) if resolved_theme is not None else None
            )
            styled_html = compile_prestige_course_html(
                meta=PrestigeCourseMeta(
                    title=inferred_title,
                    subject_name=resolved_subj.name if resolved_subj is not None else subj_name,
                    theme_title=(
                        resolved_theme.title if resolved_theme is not None else primary_title
                    ),
                    course_mode=ctx.course_mode.value,
                    native_language=ctx.native_language,
                    target_language=ctx.target_language,
                ),
                documents=[
                    PrestigeDocumentBlock(
                        doc_id=ctx.source_id,
                        position=0,
                        doc_kind=CourseDocumentKind.IMPORTED_SOURCE.value,
                        title=inferred_title[:240],
                        markdown_content=full_markdown,
                        source_filename=ctx.original_filename or None,
                        mime_type=ctx.mime_type or None,
                    )
                ],
            )
            tokens = estimate_token_count(full_markdown)
            clean_digest = (precomputed_digest or "").strip()

            course = Course(
                user_id=ctx.user_id,
                theme_id=theme_id,
                source_id=ctx.source_id,
                title=inferred_title[:240],
                course_mode=ctx.course_mode.value,
                native_language=ctx.native_language,
                target_language=ctx.target_language,
                ocr_markdown=full_markdown,
                styled_html=styled_html,
                ai_digest_markdown=clean_digest or None,
                ai_digest_tokens=estimate_token_count(clean_digest) if clean_digest else 0,
                ai_digest_updated_at=utc_now() if clean_digest else None,
                token_estimate=tokens,
                version=1,
            )
            s.add(course)
            s.flush()
            ensure_course_has_initial_document(
                s,
                course=course,
                initial_section_meta=section_meta,
            )

            attach_course_to_themes(
                s,
                user_id=ctx.user_id,
                course=course,
                primary_theme_id=theme_id,
                secondary_theme_ids=secondary_theme_ids,
            )

            for fig_anc in created_fig_anchors:
                fig_anc.course_id = course.id
            for anc in pending_anchors:
                anc.course_id = course.id
                s.add(anc)

            s.add(
                CourseRevision(
                    user_id=ctx.user_id,
                    course_id=course.id,
                    revision_number=1,
                    ocr_markdown=full_markdown,
                    styled_html=styled_html,
                    change_reason="ingestion_complete",
                )
            )

            if src_row is not None:
                src_row.ingestion_status = IngestionStatus.COMPLETED.value
                src_row.page_or_duration_count = len(slices)
                src_row.updated_at = utc_now()

            parent_theme = s.get(Theme, theme_id)
            if parent_theme is not None:
                parent_theme.bundle_sha256 = None
                parent_theme.updated_at = utc_now()

            return course.id, False


def store_url_seed_in_vault(
    *,
    vault: RawVault,
    user_id: str,
    target_url: str,
) -> tuple[str, str, int]:
    buf = io.BytesIO(target_url.strip().encode("utf-8"))
    stored = vault.store_stream(
        user_id=user_id,
        stream=buf,
        original_filename="source.url",
    )
    return stored.relative_path, stored.sha256, stored.byte_size
