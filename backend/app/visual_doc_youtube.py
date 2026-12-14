"""Ingestion d'une vidéo YouTube comme Document Illustré principal et utilitaires d'horodatage.

Responsabilité unique : valider une URL YouTube (anti-SSRF), extraire son transcript horodaté,
le découper en sections navigables (`pages_meta` + `toc_index`) avec liens directs à la seconde,
et télécharger optionnellement la miniature en couverture locale WebP.
"""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path
import re
from typing import Any

from fastapi import HTTPException
import httpx

from .config import Settings
from .visual_doc_links import summarize_extracted_link
from .visual_documents import save_visual_doc_cover_image
from .web import fetch_and_parse_web_url, validate_web_url
from .youtube import extract_youtube_video_id

_logger = logging.getLogger("uvicorn.error")

_TIMESTAMP_BRACKET_RE = re.compile(r"\[(\d{1,2}:\d{2}(?::\d{2})?)\]")
_VALID_YT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
_MAX_THUMBNAIL_BYTES = 5 * 1024 * 1024
_YOUTUBE_THUMBNAIL_HOSTS = frozenset({"i.ytimg.com", "img.youtube.com"})


def parse_timestamp_to_seconds(label: str) -> int | None:
    """Convertit `MM:SS` ou `HH:MM:SS` en entier >= 0."""
    cleaned = (label or "").strip().strip("[]()")
    parts = cleaned.split(":")
    if len(parts) not in (2, 3):
        return None
    try:
        nums = [int(p) for p in parts]
    except ValueError:
        return None
    if any(n < 0 for n in nums):
        return None
    if len(nums) == 2:
        minutes, seconds = nums
        if seconds >= 60:
            return None
        return minutes * 60 + seconds
    hours, minutes, seconds = nums
    if minutes >= 60 or seconds >= 60:
        return None
    return hours * 3600 + minutes * 60 + seconds


def format_seconds_timestamp(seconds: int) -> str:
    """Formate un nombre de secondes en `MM:SS` ou `HH:MM:SS`."""
    total = max(0, int(seconds))
    mins, secs = divmod(total, 60)
    hrs, mins = divmod(mins, 60)
    if hrs > 0:
        return f"{hrs:02d}:{mins:02d}:{secs:02d}"
    return f"{mins:02d}:{secs:02d}"


def build_youtube_timestamp_url(video_id: str, seconds: int = 0) -> str:
    """Construit l'URL canonique YouTube pointant exactement vers la seconde indiquée."""
    clean_id = (video_id or "").strip()
    if not _VALID_YT_ID_RE.fullmatch(clean_id):
        raise ValueError(f"Identifiant YouTube invalide : {video_id!r}")
    sec = max(0, int(seconds))
    if sec > 0:
        return f"https://www.youtube.com/watch?v={clean_id}&t={sec}s"
    return f"https://www.youtube.com/watch?v={clean_id}"


def extract_primary_youtube_meta(pages_meta: list[Any] | None) -> dict[str, Any] | None:
    """Extrait les métadonnées YouTube du document principal depuis `pages_meta` si présentes."""
    if not isinstance(pages_meta, list):
        return None
    for page in pages_meta:
        if not isinstance(page, dict):
            continue
        vid = str(page.get("video_id") or "").strip()
        if _VALID_YT_ID_RE.fullmatch(vid):
            return {
                "video_id": vid,
                "url": f"https://www.youtube.com/watch?v={vid}",
                "author": page.get("author"),
                "duration": page.get("duration"),
            }
    return None


def _extract_transcript_body(raw_extracted: str) -> str:
    """Isole la partie transcription horodatée si des sections d'en-tête YouTube sont présentes."""
    cleaned = (raw_extracted or "").replace("\r\n", "\n").strip()
    if not cleaned:
        return ""
    marker = re.search(r"^##\s+Transcription.*$", cleaned, flags=re.IGNORECASE | re.MULTILINE)
    if marker:
        body = cleaned[marker.end() :].strip()
        if body:
            return body
    return cleaned


def _has_usable_transcript(raw_extracted: str, extraction_meta: dict[str, Any]) -> bool:
    """Vérifie qu'un vrai transcript (et pas seulement une description vide) a été extrait."""
    if extraction_meta.get("has_transcript") is False:
        return False
    text = (raw_extracted or "").strip()
    if len(text) < 40:
        return False
    if _TIMESTAMP_BRACKET_RE.search(text):
        return True
    # Tolère une transcription textuelle dense sans crochets uniquement si le marqueur explicite est présent
    return bool(re.search(r"^##\s+Transcription", text, flags=re.IGNORECASE | re.MULTILINE) and len(text) >= 120)


def paginate_youtube_transcript_sections(
    *,
    video_id: str,
    title: str,
    raw_transcript: str,
    author: str | None = None,
    duration: str | None = None,
    summary_markdown: str = "",
    chars_per_section: int = 2400,
) -> tuple[str, list[dict[str, Any]], list[dict[str, Any]]]:
    """Découpe un transcript horodaté en sections navigables (`pages_meta`) + sommaire (`toc_index`)."""
    body = _extract_transcript_body(raw_transcript)
    paragraphs = [p.strip() for p in re.split(r"\n{2,}", body) if p.strip()]
    if not paragraphs:
        paragraphs = [body or f"Transcription de la vidéo « {title} »."]

    buckets: list[str] = []
    current: list[str] = []
    current_len = 0
    for para in paragraphs:
        if current and current_len + len(para) + 2 > chars_per_section:
            buckets.append("\n\n".join(current))
            current = [para]
            current_len = len(para)
        else:
            current.append(para)
            current_len += len(para) + 2
    if current:
        buckets.append("\n\n".join(current))

    canonical_url = build_youtube_timestamp_url(video_id, 0)
    meta_bits = [f"Source YouTube : {canonical_url}", f"ID vidéo : `{video_id}`"]
    if author:
        meta_bits.append(f"Chaîne : {author}")
    if duration:
        meta_bits.append(f"Durée : {duration}")

    doc_lines: list[str] = [
        f"# {title}",
        "",
        "> " + " · ".join(meta_bits),
        "",
    ]
    if summary_markdown.strip():
        doc_lines.extend(["## Synthèse de la vidéo", "", summary_markdown.strip(), ""])

    pages_meta: list[dict[str, Any]] = []
    toc_index: list[dict[str, Any]] = []
    last_seen_sec = 0

    for idx, chunk in enumerate(buckets, start=1):
        matches = _TIMESTAMP_BRACKET_RE.findall(chunk)
        parsed_secs = [s for m in matches if (s := parse_timestamp_to_seconds(m)) is not None]
        start_sec = parsed_secs[0] if parsed_secs else last_seen_sec
        end_sec = parsed_secs[-1] if parsed_secs else start_sec
        last_seen_sec = max(last_seen_sec, end_sec)

        start_label = format_seconds_timestamp(start_sec)
        end_label = format_seconds_timestamp(end_sec)
        range_label = f"{start_label}–{end_label}" if end_sec > start_sec else start_label
        section_url = build_youtube_timestamp_url(video_id, start_sec)

        # Extrait un aperçu court pour le sommaire
        plain_snippet = _TIMESTAMP_BRACKET_RE.sub("", chunk).strip()
        plain_snippet = re.sub(r"\s+", " ", plain_snippet)
        snippet_title = plain_snippet[:72].rstrip(" ,;:-")
        if len(plain_snippet) > 72:
            snippet_title += "…"
        heading = f"[{start_label}] {snippet_title}" if snippet_title else f"Segment {idx} ({range_label})"

        section_md = (
            f"## [p. {idx}] Segment {idx} · [{range_label}]({section_url})\n\n"
            f"{chunk}"
        )
        doc_lines.append(section_md)
        doc_lines.append("")

        pages_meta.append(
            {
                "page": idx,
                "video_id": video_id,
                "video_url": section_url,
                "start_seconds": start_sec,
                "end_seconds": end_sec,
                "timestamp_label": start_label,
                "timestamp_range": range_label,
                "author": author,
                "duration": duration,
                "compiled_markdown": section_md,
                "raw_markdown": chunk,
                "figures": [],
            }
        )
        toc_index.append(
            {
                "page": idx,
                "headings": [heading],
                "tables": [],
                "figures": [],
                "xrefs": [],
                "start_seconds": start_sec,
                "timestamp_label": start_label,
                "video_url": section_url,
            }
        )

    return "\n".join(doc_lines).strip(), pages_meta, toc_index


async def _try_save_youtube_thumbnail_cover(
    app_data_dir: Path,
    doc_id: str,
    video_id: str,
) -> bool:
    """Télécharge la miniature YouTube (SSRF-safe) et l'enregistre en `cover.webp`."""
    if not _VALID_YT_ID_RE.fullmatch(video_id):
        return False
    thumb_url = f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"
    try:
        parsed = validate_web_url(thumb_url, allow_private=False)
        if (parsed.hostname or "").lower() not in _YOUTUBE_THUMBNAIL_HOSTS:
            return False
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(5.0, connect=3.0),
            follow_redirects=False,
        ) as client:
            resp = await client.get(thumb_url)
            if resp.status_code != 200 or not resp.content or len(resp.content) > _MAX_THUMBNAIL_BYTES:
                return False
            await asyncio.to_thread(
                save_visual_doc_cover_image,
                app_data_dir,
                doc_id,
                resp.content,
                f"{video_id}.jpg",
            )
            return True
    except Exception as exc:
        _logger.debug("Miniature YouTube ignorée (%s): %s", video_id, exc)
        return False


async def ingest_youtube_primary_visual_doc(
    *,
    settings: Settings,
    app_data_dir: Path,
    doc_id: str,
    slug: str,
    raw_url: str,
    title: str = "",
    doc_category: str = "general",
    work_language: str = "fr",
    skip_thumbnail_cover: bool = False,
) -> dict[str, Any]:
    """Ingère une vidéo YouTube comme Document Illustré principal (`source_type='youtube'`)."""
    parsed = validate_web_url(raw_url, allow_private=False)
    clean_url = parsed.geturl()
    video_id = extract_youtube_video_id(clean_url)
    if not video_id or not _VALID_YT_ID_RE.fullmatch(video_id):
        raise HTTPException(
            422,
            "URL YouTube invalide. Fournissez un lien youtube.com/watch?v=... ou youtu.be/...",
        )

    canonical_url = build_youtube_timestamp_url(video_id, 0)
    warnings: list[str] = []

    if settings.demo_mode:
        resolved_title = (title or "").strip()[:200] or f"Vidéo YouTube ({video_id})"
        author = "Chaîne Démo"
        duration = "08:30"
        raw_transcript = (
            "## Transcription horodatée\n\n"
            "[00:00] Introduction et présentation des règles fondamentales de la démonstration.\n\n"
            "[02:15] Explication détaillée de la mécanique principale et des cas particuliers.\n\n"
            "[05:30] Exemple pratique pas à pas et récapitulatif des erreurs à éviter."
        )
        summary_md = (
            "### Synthèse (Vidéo YouTube Démo)\n"
            f"- Présentation générale ([▶ 00:00]({build_youtube_timestamp_url(video_id, 0)})).\n"
            f"- Mécanique principale et exceptions ([▶ 02:15]({build_youtube_timestamp_url(video_id, 135)})).\n"
            f"- Exemple pratique et pièges ([▶ 05:30]({build_youtube_timestamp_url(video_id, 330)}))."
        )
    else:
        _fname, _raw_b, _mime, extracted_text, extraction_meta = await fetch_and_parse_web_url(
            settings,
            canonical_url,
            allow_private=False,
        )
        meta = extraction_meta if isinstance(extraction_meta, dict) else {}
        if not _has_usable_transcript(extracted_text or "", meta):
            raise HTTPException(
                422,
                "Aucun sous-titre ou transcript exploitable n'a pu être récupéré pour cette vidéo YouTube.",
            )
        annotations = meta.get("annotations") if isinstance(meta.get("annotations"), list) else []
        first_ann = annotations[0] if annotations and isinstance(annotations[0], dict) else {}
        detected_title = str(first_ann.get("title") or meta.get("title") or "").strip()
        resolved_title = (title or "").strip()[:200] or detected_title[:200] or f"Vidéo YouTube ({video_id})"
        author = str(meta.get("author") or "").strip() or None
        duration = str(meta.get("duration") or "").strip() or None
        raw_transcript = (extracted_text or "").strip()
        summary_md = await summarize_extracted_link(
            settings,
            doc_title=resolved_title,
            doc_category=doc_category,
            url=canonical_url,
            link_title=resolved_title,
            link_type="youtube",
            extracted_text=raw_transcript,
            work_language=work_language,
        )
        if not skip_thumbnail_cover:
            await _try_save_youtube_thumbnail_cover(app_data_dir, doc_id, video_id)

    compiled_md, pages_meta, toc_index = paginate_youtube_transcript_sections(
        video_id=video_id,
        title=resolved_title,
        raw_transcript=raw_transcript,
        author=author,
        duration=duration,
        summary_markdown=summary_md,
    )

    return {
        "title": resolved_title,
        "filename": f"youtube:{video_id}",
        "source_type": "youtube",
        "video_id": video_id,
        "youtube_url": canonical_url,
        "author": author,
        "duration": duration,
        "ocr_model": "youtube-transcript",
        "vision_enriched": False,
        "page_count": len(pages_meta),
        "figure_count": 0,
        "compiled_markdown": compiled_md,
        "pages_meta": pages_meta,
        "toc_index": toc_index,
        "warnings": warnings,
    }
