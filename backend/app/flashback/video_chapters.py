"""Chapitrage de vidéos importées (YouTube) à partir du transcript horodaté `[MM:SS] texte`."""

from __future__ import annotations

from dataclasses import dataclass
import json
import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import (
    AiProviderError,
    AiTaskKind,
    GenerationRequest,
    ModelRouter,
    SubjectDomainHint,
    VertexGenAiAdapter,
)
from app.flashback.config import AppSettings
from app.flashback.models import CourseDocument, CourseMode

_TIMESTAMP_LINE_RE = re.compile(
    r"^(?:\*\*)?\[(\d{1,2}:\d{2}(?::\d{2})?)\](?:\*\*)?(?:\s*\[[A-Z0-9_-]+\])?\s*(.*)$"
)
MAX_TRANSCRIPT_CHARS_FOR_MODEL = 60_000
MIN_CHAPTERS = 3
MAX_CHAPTERS = 12


@dataclass(frozen=True)
class TranscriptLine:
    seconds: int
    text: str


@dataclass(frozen=True)
class VideoChapter:
    start_seconds: int
    title: str
    summary: str

    @property
    def label(self) -> str:
        return format_timestamp(self.start_seconds)

    def to_dict(self) -> dict[str, object]:
        return {
            "start_seconds": self.start_seconds,
            "label": self.label,
            "title": self.title,
            "summary": self.summary,
        }


def format_timestamp(seconds: int) -> str:
    h, rem = divmod(max(0, seconds), 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def parse_transcript_lines(markdown: str) -> list[TranscriptLine]:
    lines: list[TranscriptLine] = []
    for raw in (markdown or "").splitlines():
        match = _TIMESTAMP_LINE_RE.match(raw.strip())
        if not match:
            continue
        parts = [int(p) for p in match.group(1).split(":")]
        seconds = (
            parts[0] * 60 + parts[1]
            if len(parts) == 2
            else parts[0] * 3600 + parts[1] * 60 + parts[2]
        )
        text = " ".join(match.group(2).split())
        if text:
            lines.append(TranscriptLine(seconds=seconds, text=text))
    lines.sort(key=lambda ln: ln.seconds)
    return lines


def target_chapter_count(lines: list[TranscriptLine]) -> int:
    """≈ 1 chapitre toutes les 4 minutes, borné à [3, 12] et au nombre de repères disponibles."""
    if not lines:
        return 0
    duration = lines[-1].seconds - lines[0].seconds
    wanted = max(MIN_CHAPTERS, min(MAX_CHAPTERS, round(duration / 240) or MIN_CHAPTERS))
    return min(wanted, len(lines))


def _short_title_from_text(text: str, *, max_words: int = 7) -> str:
    words = text.split()
    title = " ".join(words[:max_words]).rstrip(",;:.")
    return f"{title}…" if len(words) > max_words else title


def build_fallback_chapters(lines: list[TranscriptLine]) -> list[VideoChapter]:
    """Découpage déterministe en tranches de durée égale (titre = début de la tranche)."""
    count = target_chapter_count(lines)
    if count == 0:
        return []
    chapters: list[VideoChapter] = []
    step = len(lines) / count
    for i in range(count):
        first = lines[int(i * step)]
        chunk = lines[int(i * step) : int((i + 1) * step)] or [first]
        summary = " ".join(ln.text for ln in chunk)[:220]
        chapters.append(
            VideoChapter(
                start_seconds=0 if i == 0 else first.seconds,
                title=_short_title_from_text(first.text),
                summary=summary,
            )
        )
    return chapters


def validate_model_chapters(raw_text: str, lines: list[TranscriptLine]) -> list[VideoChapter]:
    """Garde uniquement des chapitres ancrés sur un horodatage réel du transcript, triés et dédoublonnés."""
    try:
        payload = json.loads(raw_text)
    except (json.JSONDecodeError, TypeError):
        return []
    items = payload.get("chapters") if isinstance(payload, dict) else payload
    if not isinstance(items, list):
        return []
    known_seconds = sorted({ln.seconds for ln in lines})
    if not known_seconds:
        return []
    chapters: dict[int, VideoChapter] = {}
    for item in items:
        if not isinstance(item, dict):
            continue
        raw_start = item.get("start_seconds")
        if raw_start is None:
            continue
        try:
            requested = int(raw_start)
        except (TypeError, ValueError):
            continue
        snapped = min(known_seconds, key=lambda s: abs(s - requested))
        if abs(snapped - requested) > 30:
            continue
        title = " ".join(str(item.get("title") or "").split())[:90]
        summary = " ".join(str(item.get("summary") or "").split())[:260]
        if title and snapped not in chapters:
            chapters[snapped] = VideoChapter(start_seconds=snapped, title=title, summary=summary)
    ordered = [chapters[k] for k in sorted(chapters)][:MAX_CHAPTERS]
    if len(ordered) < min(MIN_CHAPTERS, len(known_seconds)):
        return []
    first = ordered[0]
    ordered[0] = VideoChapter(start_seconds=0, title=first.title, summary=first.summary)
    return ordered


def _transcript_for_model(lines: list[TranscriptLine]) -> str:
    rendered = [f"[{ln.seconds}s] {ln.text}" for ln in lines]
    text = "\n".join(rendered)
    if len(text) <= MAX_TRANSCRIPT_CHARS_FOR_MODEL:
        return text
    keep_ratio = MAX_TRANSCRIPT_CHARS_FOR_MODEL / len(text)
    stride = max(1, round(1 / keep_ratio))
    return "\n".join(rendered[::stride])[:MAX_TRANSCRIPT_CHARS_FOR_MODEL]


def generate_video_chapters(
    db: Session,
    *,
    user_id: str,
    doc_id: str,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
) -> dict[str, object]:
    doc = db.scalar(
        select(CourseDocument).where(CourseDocument.id == doc_id, CourseDocument.user_id == user_id)
    )
    if doc is None:
        raise ValueError("Document introuvable.")
    lines = parse_transcript_lines(doc.markdown_content)
    if not lines:
        raise LookupError("Cette vidéo n'a pas de transcript horodaté : chapitrage impossible.")

    fallback = build_fallback_chapters(lines)
    count = target_chapter_count(lines)
    route = ModelRouter(settings).route(
        task=AiTaskKind.TAXONOMY_AND_DRILL,
        domain=SubjectDomainHint.GENERAL,
        course_mode=CourseMode.STANDARD,
        context_tokens=min(16_000, len(doc.markdown_content) // 4),
    )
    chapters: list[VideoChapter] = []
    model_used: str | None = None
    if not settings.demo_mode:
        system_instruction = (
            "Tu découpes une vidéo pédagogique en chapitres clairs, comme les chapitres YouTube. "
            f"Propose entre {MIN_CHAPTERS} et {count} chapitres couvrant TOUTE la vidéo, du début à la fin. "
            "Chaque chapitre démarre sur un horodatage EXACT présent dans le transcript (en secondes). "
            "Titre : 3 à 8 mots, précis et parlant (jamais « Introduction 2 »). "
            "Résumé : une phrase autonome qui dit ce qu'on apprend. Langue : celle du transcript.\n"
            'Réponds UNIQUEMENT en JSON strict : {"chapters": [{"start_seconds": 0, "title": "...", "summary": "..."}]}'
        )
        try:
            gen = vertex.generate_text(
                GenerationRequest(
                    prompt=(
                        f"Titre de la vidéo : {doc.title}\n\n"
                        f"Transcript horodaté :\n{_transcript_for_model(lines)}"
                    ),
                    system_instruction=system_instruction,
                    response_mime_type="application/json",
                    timeout_seconds=120,
                ),
                route,
            )
            chapters = validate_model_chapters(gen.text or "", lines)
            model_used = gen.model_id or route.model_id
        except AiProviderError:
            chapters = []

    used_fallback = not chapters
    final = chapters or fallback
    return {
        "doc_id": doc.id,
        "title": doc.title,
        "model_used": None if used_fallback else model_used,
        "used_fallback": used_fallback,
        "chapters": [c.to_dict() for c in final],
        "transcript": [
            {"seconds": ln.seconds, "label": format_timestamp(ln.seconds), "text": ln.text}
            for ln in lines
        ],
    }
