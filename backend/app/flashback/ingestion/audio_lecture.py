"""Stockage atomique des chunks audio 30s et finalisation de cours magistral horodaté."""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import re

from app.flashback.ai import (
    AiConfigurationError,
    AiProviderError,
    AiTaskKind,
    GenerationRequest,
    MediaPart,
    MistralOcrSttAdapter,
    ModelRouter,
    TranscriptionResult,
    TranscriptSegment,
    VertexGenAiAdapter,
)
from app.flashback.config import AppSettings
from app.flashback.course_documents_service import ensure_course_has_initial_document
from app.flashback.db import DatabaseManager
from app.flashback.dual_theme_linker import ensure_course_dual_themes_local
from app.flashback.ingestion.editorial_html import compile_lossless_editorial_html
from app.flashback.ingestion.pipeline import OcrSttProviderProtocol
from app.flashback.models import (
    AnchorLocatorKind,
    CitationAnchor,
    Course,
    CourseMode,
    CourseRevision,
    IngestionStatus,
    SourceDocument,
    SourceKind,
    Subject,
    Theme,
    utc_now,
)
from app.flashback.vault import (
    ChecksumMismatchVaultError,
    PayloadTooLargeVaultError,
    VaultAccessDeniedError,
)
from app.flashback.zero_loss import estimate_token_count
from app.google_cloud import clean_secret

_UUID_SAFE_RE = re.compile(r"^[a-zA-Z0-9_-]{6,64}$")
_FILLER_TOKENS_RE = re.compile(
    r"(?i)(?:^|\s)(?:euh+|hum+|hmm+|heu+|ben\s+euh|bah\s+euh)(?=[,\s.!?]|$)"
)
_STUTTER_WORD_RE = re.compile(r"\b([a-zA-ZÀ-ÿ]{1,4})\s+\1\b", re.IGNORECASE)
_MULTI_SPACE_RE = re.compile(r"[ \t]{2,}")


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


def _resolve_stt_google_model(settings: AppSettings) -> str:
    clair_cfg = getattr(settings, "clair_settings", None)
    raw = getattr(settings, "stt_google_model", None) or (
        getattr(clair_cfg, "stt_google_model", "") if clair_cfg is not None else ""
    )
    return str(raw or settings.standard_flash_model).strip()


def clean_spoken_hesitations(raw_text: str) -> str:
    """Supprime les hésitations vocales ('euh', 'hum', bégaiements courts) sans altérer le propos."""
    if not raw_text:
        return ""
    cleaned = _FILLER_TOKENS_RE.sub(" ", raw_text)
    cleaned = _STUTTER_WORD_RE.sub(r"\1", cleaned)
    cleaned = _MULTI_SPACE_RE.sub(" ", cleaned)
    cleaned = re.sub(r"\s+([,.;:!?])", r"\1", cleaned)
    return cleaned.strip()


def format_mmss(total_seconds: int) -> str:
    safe_sec = max(0, int(total_seconds))
    hours, rem = divmod(safe_sec, 3600)
    minutes, secs = divmod(rem, 60)
    if hours > 0:
        return f"{hours:02d}:{minutes:02d}:{secs:02d}"
    return f"{minutes:02d}:{secs:02d}"


@dataclass(frozen=True)
class StoredAudioChunkMeta:
    chunk_index: int
    start_offset_seconds: float
    duration_seconds: float
    sha256: str
    byte_size: int
    already_received: bool


@dataclass(frozen=True)
class ChapterBlock:
    title: str
    start_seconds: int
    segments: tuple[TranscriptSegment, ...]


class AudioChunkVaultManager:
    """Stockage atomique idempotent des segments audio de 30 s avant assemblage maître."""

    def __init__(self, raw_vault_dir: Path, *, max_upload_bytes: int) -> None:
        self._root = raw_vault_dir.resolve()
        self._max_upload_bytes = max_upload_bytes
        self._root.mkdir(parents=True, exist_ok=True)

    def _recording_dir(self, *, user_id: str, recording_id: str) -> Path:
        if not _UUID_SAFE_RE.match(user_id) or not _UUID_SAFE_RE.match(recording_id):
            raise VaultAccessDeniedError("Identifiant d'enregistrement ou d'utilisateur invalide.")
        rec_dir = (self._root / user_id / "recordings" / recording_id).resolve()
        if not rec_dir.is_relative_to(self._root):
            raise VaultAccessDeniedError("Chemin d'enregistrement hors du coffre autorisé.")
        rec_dir.mkdir(parents=True, exist_ok=True)
        return rec_dir

    def store_chunk_idempotent(
        self,
        *,
        user_id: str,
        recording_id: str,
        chunk_index: int,
        start_offset_seconds: float,
        duration_seconds: float,
        chunk_bytes: bytes,
        expected_sha256: str | None = None,
    ) -> StoredAudioChunkMeta:
        max_chunks = 240
        max_single_chunk = min(self._max_upload_bytes, 5 * 1024 * 1024)
        max_total_recording_bytes = 120 * 1024 * 1024
        if chunk_index < 0 or chunk_index >= max_chunks:
            raise ValueError(f"Indice de segment audio hors limites (0..{max_chunks - 1}).")
        if len(chunk_bytes) == 0:
            raise ValueError("Segment audio vide refusé.")
        if len(chunk_bytes) > max_single_chunk:
            raise PayloadTooLargeVaultError(
                "Segment audio dépassant la limite autorisée (5 Mo max)."
            )

        digest = hashlib.sha256(chunk_bytes).hexdigest()
        if expected_sha256 and expected_sha256.strip().lower() != digest:
            raise ChecksumMismatchVaultError(
                f"Empreinte SHA-256 invalide sur le segment #{chunk_index}."
            )

        rec_dir = self._recording_dir(user_id=user_id, recording_id=recording_id)
        chunk_file = rec_dir / f"chunk_{chunk_index:05d}.webm"
        meta_file = rec_dir / f"chunk_{chunk_index:05d}.json"

        if chunk_file.is_file() and meta_file.is_file():
            existing_meta = json.loads(meta_file.read_text(encoding="utf-8"))
            if isinstance(existing_meta, dict) and existing_meta.get("sha256") == digest:
                return StoredAudioChunkMeta(
                    chunk_index=chunk_index,
                    start_offset_seconds=float(existing_meta["start_offset_seconds"]),
                    duration_seconds=float(existing_meta["duration_seconds"]),
                    sha256=digest,
                    byte_size=len(chunk_bytes),
                    already_received=True,
                )

        existing_total = sum(
            p.stat().st_size for p in rec_dir.glob("chunk_*.webm") if p != chunk_file
        )
        if existing_total + len(chunk_bytes) > max_total_recording_bytes:
            raise PayloadTooLargeVaultError(
                "Taille cumulée de l'enregistrement audio dépassant la limite autorisée (120 Mo)."
            )

        tmp_chunk = rec_dir / f".part_chunk_{chunk_index:05d}_{os.getpid()}"
        fd = os.open(tmp_chunk, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "wb") as f:
            f.write(chunk_bytes)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_chunk, chunk_file)

        start_val = round(max(0.0, start_offset_seconds), 2)
        dur_val = round(max(0.1, duration_seconds), 2)
        meta_payload: dict[str, object] = {
            "chunk_index": chunk_index,
            "start_offset_seconds": start_val,
            "duration_seconds": dur_val,
            "sha256": digest,
            "byte_size": len(chunk_bytes),
        }
        meta_file.write_text(json.dumps(meta_payload), encoding="utf-8")

        return StoredAudioChunkMeta(
            chunk_index=chunk_index,
            start_offset_seconds=start_val,
            duration_seconds=dur_val,
            sha256=digest,
            byte_size=len(chunk_bytes),
            already_received=False,
        )

    def list_chunks(
        self, *, user_id: str, recording_id: str
    ) -> list[tuple[StoredAudioChunkMeta, Path]]:
        rec_dir = self._recording_dir(user_id=user_id, recording_id=recording_id)
        items: list[tuple[StoredAudioChunkMeta, Path]] = []
        for meta_path in sorted(rec_dir.glob("chunk_*.json")):
            data = json.loads(meta_path.read_text(encoding="utf-8"))
            if not isinstance(data, dict):
                continue
            idx = int(data["chunk_index"])
            bin_path = rec_dir / f"chunk_{idx:05d}.webm"
            if bin_path.is_file():
                items.append(
                    (
                        StoredAudioChunkMeta(
                            chunk_index=idx,
                            start_offset_seconds=float(data["start_offset_seconds"]),
                            duration_seconds=float(data["duration_seconds"]),
                            sha256=str(data["sha256"]),
                            byte_size=int(data["byte_size"]),
                            already_received=True,
                        ),
                        bin_path,
                    )
                )
        items.sort(key=lambda pair: pair[0].chunk_index)
        return items

    def assemble_master_audio(
        self,
        *,
        user_id: str,
        recording_id: str,
    ) -> tuple[str, str, int, list[tuple[StoredAudioChunkMeta, Path]]]:
        chunks = self.list_chunks(user_id=user_id, recording_id=recording_id)
        if not chunks:
            raise ValueError("Aucun segment audio reçu pour cet enregistrement.")

        user_dir = (self._root / user_id).resolve()
        master_name = f"lecture_{recording_id}.webm"
        master_path = (user_dir / master_name).resolve()
        tmp_master = user_dir / f".part_{master_name}"

        hasher = hashlib.sha256()
        total_bytes = 0
        fd = os.open(tmp_master, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "wb") as out_f:
            for meta, chunk_path in chunks:
                data = chunk_path.read_bytes()
                if hashlib.sha256(data).hexdigest() != meta.sha256:
                    raise ChecksumMismatchVaultError(
                        f"Corruption détectée sur le segment #{meta.chunk_index}."
                    )
                hasher.update(data)
                out_f.write(data)
                total_bytes += len(data)
            out_f.flush()
            os.fsync(out_f.fileno())

        os.replace(tmp_master, master_path)
        return f"{user_id}/{master_name}", hasher.hexdigest(), total_bytes, chunks


def group_segments_into_chapters(
    segments: list[TranscriptSegment],
    *,
    chapter_window_seconds: int = 180,
) -> list[ChapterBlock]:
    """Découpe les segments horodatés en chapitres lisibles et structurés."""
    if not segments:
        return []

    chapters: list[ChapterBlock] = []
    bucket: list[TranscriptSegment] = []
    bucket_start = int(segments[0].start_seconds)

    for seg in segments:
        if bucket and (seg.start_seconds - bucket_start) >= chapter_window_seconds:
            chapters.append(_make_chapter_block(len(chapters) + 1, bucket_start, bucket))
            bucket = [seg]
            bucket_start = int(seg.start_seconds)
        else:
            bucket.append(seg)

    if bucket:
        chapters.append(_make_chapter_block(len(chapters) + 1, bucket_start, bucket))
    return chapters


def _make_chapter_block(
    chapter_num: int,
    start_sec: int,
    segs: list[TranscriptSegment],
) -> ChapterBlock:
    first_sentence = segs[0].text.split(".", 1)[0].strip()
    words = first_sentence.split()[:7]
    snippet = " ".join(words).strip(" ,;:-") or f"Partie {chapter_num}"
    title = f"Chapitre {chapter_num} — {snippet}"
    return ChapterBlock(title=title[:140], start_seconds=max(0, start_sec), segments=tuple(segs))


class LectureTranscriptionFinalizer:
    """Assemble les segments de 30 s, transcrit en haute précision, chapitre et ancre le cours."""

    def __init__(
        self,
        *,
        settings: AppSettings,
        db_manager: DatabaseManager,
        mistral: OcrSttProviderProtocol | None = None,
        vertex: VertexGenAiAdapter | None = None,
    ) -> None:
        self._settings = settings
        self._db = db_manager
        self._router = ModelRouter(settings)
        self._mistral_injected = mistral is not None
        self._mistral = mistral or MistralOcrSttAdapter(settings)
        self._vertex = vertex or VertexGenAiAdapter(settings)
        self._chunk_vault = AudioChunkVaultManager(
            settings.raw_vault_dir,
            max_upload_bytes=settings.max_upload_bytes,
        )

    def _transcribe_single_chunk(
        self,
        *,
        audio_bytes: bytes,
        mime_type: str,
        filename: str,
        course_mode: CourseMode,
        native_language: str,
        target_language: str | None,
    ) -> TranscriptionResult:
        provider = _resolve_stt_provider(self._settings)
        use_google_first = provider in {"auto", "google"} and not self._mistral_injected
        if use_google_first:
            try:
                model_map = self._settings.resolved_model_map()
                raw_stt_model = _resolve_stt_google_model(self._settings)
                resolved_stt_model = model_map.get(raw_stt_model, raw_stt_model)
                route = self._router.route(
                    task=AiTaskKind.TAXONOMY_AND_DRILL, course_mode=course_mode
                )
                lang_hint = (
                    f"Cours bilingue alternant {native_language} et {target_language} (ne jamais traduire)."
                    if course_mode == CourseMode.LANGUAGE and target_language
                    else f"Cours en langue '{native_language}'."
                )
                res = self._vertex.generate_text(
                    GenerationRequest(
                        prompt=f"{lang_hint} Transcris fidèlement cet extrait audio sans hésitations parasites.",
                        media_parts=(MediaPart(mime_type=mime_type, data=audio_bytes),),
                    ),
                    route,
                )
                return TranscriptionResult(
                    full_text=res.text.strip(),
                    segments=(
                        TranscriptSegment(
                            start_seconds=0.0, end_seconds=30.0, text=res.text.strip()
                        ),
                    ),
                    provider_model=resolved_stt_model,
                )
            except (AiConfigurationError, AiProviderError):
                if provider == "google" or not _has_mistral_key(self._settings):
                    raise

        return self._mistral.transcribe_audio(
            audio_bytes=audio_bytes,
            mime_type=mime_type,
            filename=filename,
            course_mode=course_mode,
            native_language=native_language,
            target_language=target_language,
        )

    def finalize_recording(
        self,
        *,
        user_id: str,
        recording_id: str,
        title: str,
        theme_id: str | None,
        course_mode: CourseMode,
        native_language: str,
        target_language: str | None,
        mime_type: str = "audio/webm",
    ) -> dict[str, object]:
        rel_master, master_sha, master_bytes, chunks = self._chunk_vault.assemble_master_audio(
            user_id=user_id,
            recording_id=recording_id,
        )

        global_segments: list[TranscriptSegment] = []
        for meta, chunk_path in chunks:
            tr = self._transcribe_single_chunk(
                audio_bytes=chunk_path.read_bytes(),
                mime_type=mime_type,
                filename=chunk_path.name,
                course_mode=course_mode,
                native_language=native_language,
                target_language=target_language,
            )
            raw_segs = tr.segments or (
                TranscriptSegment(
                    start_seconds=0.0,
                    end_seconds=meta.duration_seconds,
                    text=tr.full_text,
                ),
            )
            for seg in raw_segs:
                cleaned_txt = clean_spoken_hesitations(seg.text)
                if cleaned_txt:
                    global_segments.append(
                        TranscriptSegment(
                            start_seconds=meta.start_offset_seconds + seg.start_seconds,
                            end_seconds=meta.start_offset_seconds
                            + max(seg.end_seconds, seg.start_seconds + 1.0),
                            text=cleaned_txt,
                        )
                    )

        chapters = group_segments_into_chapters(global_segments)
        total_duration_sec = int(
            max((c[0].start_offset_seconds + c[0].duration_seconds for c in chunks), default=0.0)
        )

        short_src = recording_id.split("-", 1)[0].upper()[:8]
        with self._db.session_scope() as s:
            resolved_theme_id = theme_id
            if resolved_theme_id is None:
                subj = Subject(
                    user_id=user_id,
                    name="Notes & Cours Audio",
                    color_token="coral" if course_mode == CourseMode.LANGUAGE else "cobalt",
                )
                s.add(subj)
                s.flush()
                auto_theme = Theme(
                    user_id=user_id,
                    subject_id=subj.id,
                    title=title[:200],
                    course_mode=course_mode.value,
                    native_language=native_language,
                    target_language=target_language,
                )
                s.add(auto_theme)
                s.flush()
                resolved_theme_id = auto_theme.id

            src = s.get(SourceDocument, recording_id)
            if src is not None and src.user_id != user_id:
                raise VaultAccessDeniedError("Identifiant d'enregistrement non autorisé.")
            if src is None:
                src = SourceDocument(
                    id=recording_id,
                    user_id=user_id,
                    theme_id=resolved_theme_id,
                    source_kind=SourceKind.AUDIO.value,
                    original_filename=f"{title[:180]}.webm",
                    mime_type=mime_type,
                    raw_storage_path=rel_master,
                    sha256=master_sha,
                    byte_size=master_bytes,
                    course_mode=course_mode.value,
                    native_language=native_language,
                    target_language=target_language,
                    ingestion_status=IngestionStatus.COMPLETED.value,
                    page_or_duration_count=total_duration_sec,
                )
                s.add(src)
            else:
                src.theme_id = resolved_theme_id
                src.raw_storage_path = rel_master
                src.sha256 = master_sha
                src.byte_size = master_bytes
                src.ingestion_status = IngestionStatus.COMPLETED.value
                src.page_or_duration_count = total_duration_sec
                src.updated_at = utc_now()
            s.flush()

            md_sections: list[str] = []
            pending_anchors: list[CitationAnchor] = []
            used_codes: set[str] = set()

            for chap in chapters:
                md_sections.append(f"## {chap.title} ({format_mmss(chap.start_seconds)})")
                for seg in chap.segments:
                    sec_int = max(0, int(seg.start_seconds))
                    base_code = f"S{short_src}-T{sec_int:04d}"
                    code = base_code
                    suffix = 1
                    while code in used_codes:
                        code = f"{base_code}_{suffix}"
                        suffix += 1
                    used_codes.add(code)

                    md_sections.append(f"- **[{format_mmss(sec_int)}]** [{code}] {seg.text}")
                    pending_anchors.append(
                        CitationAnchor(
                            user_id=user_id,
                            theme_id=resolved_theme_id,
                            source_id=src.id,
                            anchor_code=code,
                            locator_kind=AnchorLocatorKind.AUDIO_TIMESTAMP.value,
                            timestamp_seconds=sec_int,
                            verbatim_excerpt=seg.text[:4000],
                        )
                    )

            full_markdown = "\n\n".join(md_sections).strip() or f"# {title}\n\n(Audio silencieux)"
            styled_html = compile_lossless_editorial_html(title=title, ocr_markdown=full_markdown)
            tokens = estimate_token_count(full_markdown)

            course = Course(
                user_id=user_id,
                theme_id=resolved_theme_id,
                source_id=src.id,
                title=title[:240],
                course_mode=course_mode.value,
                native_language=native_language,
                target_language=target_language,
                ocr_markdown=full_markdown,
                styled_html=styled_html,
                token_estimate=tokens,
                version=1,
            )
            s.add(course)
            s.flush()

            ensure_course_has_initial_document(s, course=course)
            ensure_course_dual_themes_local(s, user_id=user_id, course=course)

            for anc in pending_anchors:
                anc.course_id = course.id
                s.add(anc)

            s.add(
                CourseRevision(
                    user_id=user_id,
                    course_id=course.id,
                    revision_number=1,
                    ocr_markdown=full_markdown,
                    styled_html=styled_html,
                    change_reason="audio_lecture_finalized",
                )
            )

            parent_theme = s.get(Theme, resolved_theme_id)
            if parent_theme is not None:
                parent_theme.bundle_sha256 = None
                parent_theme.updated_at = utc_now()

            return {
                "course_id": course.id,
                "source_id": src.id,
                "theme_id": resolved_theme_id,
                "chapter_count": len(chapters),
                "anchor_count": len(pending_anchors),
                "duration_seconds": total_duration_sec,
            }
