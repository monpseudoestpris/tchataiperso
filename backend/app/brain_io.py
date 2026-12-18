"""Ingestion multi-formats (PDF, DOCX, DOC, HTML, TXT, CSV, JSON, images) et pont ZIP Joplin/Obsidian."""

from __future__ import annotations

import asyncio
import hashlib
from html.parser import HTMLParser
import io
import json
import logging
import mimetypes
from pathlib import Path
import re
from typing import Any
import zipfile

from fastapi import HTTPException

from . import documents
from .brain_git import commit_vault_changes
from .brain_index import sync_user_vault, upsert_indexed_note
from .brain_vault import (
    VaultPathError,
    build_new_note_content,
    ensure_unique_rel_path,
    get_user_vault_root,
    parse_note_content,
    resolve_vault_file,
    serialize_markdown,
    slugify_filename,
    split_frontmatter,
    utc_now_iso,
    write_text_atomic,
)
from .brain_triage import sanitize_brain_text
from .config import Settings
from .offline_mode import is_offline_mode
from .vertex_ocr import has_vertex_ocr_access

logger = logging.getLogger("uvicorn.error")
from .voice import normalize_audio_mime, transcribe_audio

MAX_IMPORT_FILE_BYTES = 40 * 1024 * 1024
MAX_ZIP_FILES = 500
MAX_ZIP_UNCOMPRESSED_BYTES = 80 * 1024 * 1024

_TEXT_EXTENSIONS = {
    ".txt",
    ".md",
    ".markdown",
    ".csv",
    ".tsv",
    ".json",
    ".yaml",
    ".yml",
    ".xml",
    ".log",
    ".ini",
    ".toml",
    ".py",
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".sql",
    ".sh",
    ".css",
}
_HTML_EXTENSIONS = {".html", ".htm"}
_DOC_EXTENSIONS = {".pdf", ".docx", ".doc"}
_IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
_AUDIO_EXTENSIONS = {".mp3", ".wav", ".m4a", ".ogg", ".webm", ".flac"}
_VIDEO_EXTENSIONS = {".mp4", ".mov", ".m4v", ".ogv"}
_MEDIA_FALLBACK_MIMES: dict[str, str] = {
    ".mp4": "video/mp4",
    ".m4v": "video/mp4",
    ".mov": "video/quicktime",
    ".ogv": "video/ogg",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".flac": "audio/flac",
}
_SAFE_ASSET_NAME_RE = re.compile(r"[^a-zA-Z0-9._-]+")


def _resolve_video_mime(safe_filename: str, content_type: str | None) -> str | None:
    ext = Path(safe_filename).suffix.lower()
    raw_ct = (content_type or "").split(";", 1)[0].strip().lower()
    if ext in _VIDEO_EXTENSIONS:
        if raw_ct.startswith("video/"):
            return raw_ct
        return _MEDIA_FALLBACK_MIMES.get(ext, "video/mp4")
    if ext == ".webm" and raw_ct.startswith("video/"):
        return "video/webm"
    return None


class _HtmlToMarkdownParser(HTMLParser):
    """Convertisseur HTML -> Markdown minimal et sûr (ignore script/style/iframe)."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self._skip_depth = 0
        self._parts: list[str] = []
        self._link_href: str | None = None
        self._link_text: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t in {"script", "style", "noscript", "svg", "iframe"}:
            self._skip_depth += 1
            return
        if self._skip_depth > 0:
            return
        attr_map = dict(attrs)
        if t in {"h1", "h2", "h3", "h4"}:
            level = int(t[1])
            self._parts.append(f"\n\n{'#' * level} ")
        elif t in {"p", "div", "section", "article", "tr"}:
            self._parts.append("\n\n")
        elif t == "br":
            self._parts.append("  \n")
        elif t == "li":
            self._parts.append("\n- ")
        elif t == "blockquote":
            self._parts.append("\n> ")
        elif t in {"strong", "b"}:
            self._parts.append("**")
        elif t in {"em", "i"}:
            self._parts.append("*")
        elif t == "code":
            self._parts.append("`")
        elif t == "pre":
            self._parts.append("\n```\n")
        elif t == "a":
            href = (attr_map.get("href") or "").strip()
            if href.startswith(("http://", "https://")):
                self._link_href = href
                self._link_text = []

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in {"script", "style", "noscript", "svg", "iframe"}:
            self._skip_depth = max(0, self._skip_depth - 1)
            return
        if self._skip_depth > 0:
            return
        if t in {"strong", "b"}:
            self._parts.append("**")
        elif t in {"em", "i"}:
            self._parts.append("*")
        elif t == "code":
            self._parts.append("`")
        elif t == "pre":
            self._parts.append("\n```\n")
        elif t == "a" and self._link_href:
            label = "".join(self._link_text).strip() or self._link_href
            self._parts.append(f"[{label}]({self._link_href})")
            self._link_href = None
            self._link_text = []

    def handle_data(self, data: str) -> None:
        if self._skip_depth > 0:
            return
        if self._link_href is not None:
            self._link_text.append(data)
        else:
            self._parts.append(data)

    def to_markdown(self) -> str:
        raw = "".join(self._parts)
        raw = re.sub(r"[ \t]+\n", "\n", raw)
        raw = re.sub(r"\n{3,}", "\n\n", raw)
        return raw.strip()


def html_to_markdown(html_content: str) -> str:
    parser = _HtmlToMarkdownParser()
    parser.feed(html_content or "")
    parser.close()
    return parser.to_markdown()


def _save_asset_bytes(vault_root: Path, filename: str, content: bytes) -> str:
    digest = hashlib.sha256(content).hexdigest()[:10]
    ext = Path(filename).suffix.lower()
    stem = _SAFE_ASSET_NAME_RE.sub("_", Path(filename).stem).strip("._")[:60] or "fichier"
    asset_name = f"{digest}_{stem}{ext}"
    norm_rel, target = resolve_vault_file(vault_root, f"assets/{asset_name}", require_ext=None)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(content)
    return norm_rel


def extract_pdf_figures_to_assets(
    vault_root: Path,
    unlocked_pdf_bytes: bytes,
    stem_label: str,
    *,
    max_figures: int = 12,
    min_dim_px: int = 64,
) -> list[dict[str, Any]]:
    """Extrait les schémas/figures embarqués d'un cours PDF en images PNG indépendantes dans `assets/` (T5b)."""
    from PIL import Image, UnidentifiedImageError
    from pypdf import PdfReader
    from pypdf.errors import PdfReadError

    figures: list[dict[str, Any]] = []
    seen_hashes: set[str] = set()
    try:
        reader = PdfReader(io.BytesIO(unlocked_pdf_bytes), strict=False)
    except (PdfReadError, OSError, ValueError) as exc:
        logger.warning("brain_io.extract_pdf_figures.open_failed stem=%s err=%s", stem_label, exc)
        return []

    for page_idx, page in enumerate(reader.pages):
        try:
            page_images = list(page.images)
        except (PdfReadError, OSError, ValueError, KeyError) as exc:
            logger.debug("brain_io.extract_pdf_figures.page_images_failed page=%d err=%s", page_idx + 1, exc)
            continue
        for img_idx, img_obj in enumerate(page_images):
            try:
                raw_data = img_obj.data
                if not raw_data or len(raw_data) < 256:
                    continue
                digest = hashlib.sha256(raw_data).hexdigest()[:12]
                if digest in seen_hashes:
                    continue
                with Image.open(io.BytesIO(raw_data)) as pil_img:
                    width, height = pil_img.size
                    if width < min_dim_px or height < min_dim_px:
                        continue
                    out_buf = io.BytesIO()
                    rgb_img = pil_img.convert("RGBA" if "A" in pil_img.getbands() else "RGB")
                    rgb_img.save(out_buf, format="PNG")
                    png_bytes = out_buf.getvalue()
            except (UnidentifiedImageError, OSError, ValueError) as exc:
                logger.debug(
                    "brain_io.extract_pdf_figures.image_decode_failed page=%d idx=%d err=%s",
                    page_idx + 1,
                    img_idx + 1,
                    exc,
                )
                continue

            seen_hashes.add(digest)
            fig_name = f"{stem_label}_p{page_idx + 1}_fig{img_idx + 1}.png"
            asset_rel = _save_asset_bytes(vault_root, fig_name, png_bytes)
            asset_url = f"/api/brain/assets/{Path(asset_rel).name}"
            figures.append(
                {
                    "page": page_idx + 1,
                    "filename": f"Figure p. {page_idx + 1} ({width}×{height})",
                    "asset_path": asset_rel,
                    "asset_url": asset_url,
                    "mime": "image/png",
                    "width": width,
                    "height": height,
                }
            )
            if len(figures) >= max_figures:
                return figures
    return figures


def save_anti_link_rot_copy(
    vault_root: Path,
    *,
    title: str,
    source_url: str,
    raw_text: str,
) -> tuple[str, str]:
    """Enregistre dans `assets/` une copie locale immuable anti-link-rot (.txt, hors index des notes) (T5b)."""
    archived_at = utc_now_iso()
    safe_stem = _SAFE_ASSET_NAME_RE.sub("_", (title or "archive")[:48]).strip("._") or "archive"
    archive_txt = (
        f"archived_at: {archived_at}\n"
        f"source_url: {source_url}\n"
        f"title: {title}\n"
        f"---\n\n"
        f"{(raw_text or '').strip()}\n"
    )
    asset_rel = _save_asset_bytes(vault_root, f"archive_{safe_stem}.txt", archive_txt.encode("utf-8"))
    return archived_at, asset_rel


def _summarize_one_line(text: str) -> str:
    for line in (text or "").splitlines():
        s = re.sub(r"^[#>*+\-\s]+", "", line).strip()
        if len(s) >= 20 and not s.startswith(("http://", "https://", "[!")):
            return s[:160]
    return ""


def resolve_user_asset(brain_data_dir: Path, user_id: str, asset_name: str) -> tuple[Path, str]:
    vault_root = get_user_vault_root(brain_data_dir, user_id)
    clean_name = Path(asset_name).name
    if clean_name != asset_name or not clean_name:
        raise VaultPathError("Nom de ressource invalide.")
    _, target = resolve_vault_file(vault_root, f"assets/{clean_name}", require_ext=None)
    if not target.is_file():
        raise FileNotFoundError("Ressource introuvable.")
    ext = target.suffix.lower()
    mime = _MEDIA_FALLBACK_MIMES.get(ext) or mimetypes.guess_type(target.name)[0] or "application/octet-stream"
    return target, mime


async def _extract_pdf_markdown_with_fallback(
    settings: Settings,
    unlocked_bytes: bytes,
    safe_filename: str,
    local_text: str,
) -> tuple[str, str]:
    """Extrait le Markdown d'un PDF via OCR/Vision en respectant strictement `is_offline_mode`."""
    offline = is_offline_mode(settings)
    extracted_md = ""
    extraction_method = "local_pypdf"
    use_vtx_ocr = has_vertex_ocr_access(settings) and not offline

    if not settings.demo_mode and not offline and (use_vtx_ocr or settings.enabled(settings.mistral_api_key)):
        try:
            _, ocr_text, _ = await documents.extract_document(
                settings, unlocked_bytes, safe_filename, mode="auto"
            )
            if ocr_text and ocr_text.strip():
                extracted_md = ocr_text.strip()[:120_000]
                extraction_method = "vertex_ocr_vision" if use_vtx_ocr else "mistral_ocr_vision"
        except Exception as exc:
            if isinstance(exc, (TypeError, KeyError, AttributeError)):
                raise
            logger.warning("brain_io.pdf_ocr_failed file=%s err=%s", safe_filename, exc)
            extracted_md = ""

    if not extracted_md and not local_text.strip() and not settings.demo_mode and not offline and settings.vision_model:
        try:
            _, vision_text, _ = await documents.extract_document(
                settings, unlocked_bytes, safe_filename, mode="vision"
            )
            if vision_text and vision_text.strip():
                extracted_md = vision_text.strip()[:120_000]
                extraction_method = "google_vision"
        except Exception as exc:
            if isinstance(exc, (TypeError, KeyError, AttributeError)):
                raise
            logger.warning("brain_io.pdf_vision_failed file=%s err=%s", safe_filename, exc)
            extracted_md = ""

    if not extracted_md and local_text.strip():
        extracted_md = local_text[:120_000]
        extraction_method = "local_pypdf"
    return extracted_md, extraction_method


async def _extract_image_ocr_with_fallback(
    settings: Settings,
    content: bytes,
    safe_filename: str,
    *,
    allow_vision: bool = True,
) -> tuple[str, str]:
    """Extrait le texte d'une image via OCR/Vision (désactivé en mode hors-ligne)."""
    offline = is_offline_mode(settings)
    use_vtx_ocr = has_vertex_ocr_access(settings) and not offline
    if not settings.demo_mode and not offline and (use_vtx_ocr or settings.enabled(settings.mistral_api_key)):
        try:
            _, ocr_text, _ = await documents.extract_document(settings, content, safe_filename, mode="auto")
            if ocr_text and ocr_text.strip():
                method = "vertex_ocr_vision" if use_vtx_ocr else "mistral_ocr_vision"
                return ocr_text.strip()[:40_000], method
        except Exception as exc:
            if isinstance(exc, (TypeError, KeyError, AttributeError)):
                raise
            logger.warning("brain_io.image_ocr_failed file=%s err=%s", safe_filename, exc)

    if allow_vision and not settings.demo_mode and not offline and settings.vision_model:
        try:
            _, vision_text, _ = await documents.extract_document(settings, content, safe_filename, mode="vision")
            if vision_text and vision_text.strip():
                return vision_text.strip()[:40_000], "google_vision"
        except Exception as exc:
            if isinstance(exc, (TypeError, KeyError, AttributeError)):
                raise
            logger.warning("brain_io.image_vision_failed file=%s err=%s", safe_filename, exc)

    return "", "image_only"


async def _transcribe_audio_if_online(
    settings: Settings,
    content: bytes,
    safe_filename: str,
    audio_mime: str,
) -> tuple[str, str]:
    """Transcrit un audio via STT uniquement hors mode hors-ligne."""
    if is_offline_mode(settings):
        return "", "audio_only"
    try:
        stt = await transcribe_audio(settings, content, filename=safe_filename, content_type=audio_mime)
        transcript_text = sanitize_brain_text(str(stt.get("text") or "")).strip()
        if transcript_text:
            return transcript_text, f"audio_{stt.get('provider') or 'stt'}"
    except Exception as exc:
        if isinstance(exc, (TypeError, KeyError, AttributeError)):
            raise
        logger.warning("brain_io.audio_stt_failed file=%s err=%s", safe_filename, exc)
    return "", "audio_only"


async def ingest_uploaded_file(
    settings: Settings,
    brain_data_dir: Path,
    user_id: str,
    *,
    filename: str,
    content: bytes,
    folder: str = "Sources",
    content_type: str | None = None,
) -> dict[str, Any]:
    """Ingère un fichier (PDF, DOCX, DOC, HTML, TXT, MD, CSV, JSON, image, audio, vidéo) dans le coffre."""
    if not content:
        raise HTTPException(422, "Fichier vide.")
    if len(content) > MAX_IMPORT_FILE_BYTES:
        raise HTTPException(413, "Le fichier dépasse la limite de 40 Mo.")

    safe_filename = Path(filename or "document.txt").name
    ext = Path(safe_filename).suffix.lower()
    stem_title = slugify_filename(Path(safe_filename).stem, fallback="Document importé")
    vault_root = get_user_vault_root(brain_data_dir, user_id)
    target_folder = folder.strip().strip("/") or "Sources"

    # Cas 1 : fichier Markdown natif -> import direct sans dupliquer dans assets/
    if ext in {".md", ".markdown"}:
        raw_md = content.decode("utf-8", errors="replace")
        rel_path = ensure_unique_rel_path(vault_root, target_folder, stem_title)
        norm_rel, dest = resolve_vault_file(vault_root, rel_path, require_ext=".md")
        write_text_atomic(dest, raw_md)
        parsed = parse_note_content(norm_rel, raw_md)
        upsert_indexed_note(brain_data_dir, user_id, parsed, dest.stat().st_mtime)
        commit_vault_changes(
            vault_root,
            f"Import Markdown : {parsed.title}",
            rel_paths=[norm_rel],
            enabled=settings.brain_git_enabled,
        )
        return {
            "note_id": parsed.note_id,
            "rel_path": parsed.rel_path,
            "title": parsed.title,
            "asset_path": None,
            "extracted_chars": len(parsed.body),
        }

    # Conserver l'original dans assets/
    asset_rel = _save_asset_bytes(vault_root, safe_filename, content)
    asset_url = f"/api/brain/assets/{Path(asset_rel).name}"
    mime = _MEDIA_FALLBACK_MIMES.get(ext) or mimetypes.guess_type(safe_filename)[0] or "application/octet-stream"
    video_mime = _resolve_video_mime(safe_filename, content_type)
    extracted_md = ""
    extra_meta: dict[str, Any] = {
        "source_file": asset_rel,
        "source_filename": safe_filename,
        "source_mime": video_mime or mime,
    }

    if ext in _HTML_EXTENSIONS:
        html_str = content.decode("utf-8", errors="replace")
        title_match = re.search(r"<title[^>]*>(.*?)</title>", html_str, re.IGNORECASE | re.DOTALL)
        if title_match and title_match.group(1).strip():
            stem_title = slugify_filename(re.sub(r"\s+", " ", title_match.group(1)).strip(), fallback=stem_title)
        extracted_md = html_to_markdown(html_str)
    elif ext in _TEXT_EXTENSIONS:
        decoded = content.decode("utf-8", errors="replace").strip()
        if ext in {".json", ".yaml", ".yml", ".xml", ".csv", ".tsv", ".sql", ".py", ".ts", ".tsx", ".js"}:
            lang = ext.lstrip(".")
            extracted_md = f"```{lang}\n{decoded[:80_000]}\n```"
        else:
            extracted_md = decoded[:100_000]
    elif ext in _DOC_EXTENSIONS:
        if ext == ".pdf":
            unlocked_bytes, page_count, page_texts = await asyncio.to_thread(documents.normalize_unlocked_pdf, content, 300)
            extra_meta["page_count"] = page_count
            local_text = "\n\n".join(
                f"### Page {idx + 1}\n\n{txt.strip()}" for idx, txt in enumerate(page_texts) if txt.strip()
            )
            extracted_md, extraction_method = await _extract_pdf_markdown_with_fallback(
                settings, unlocked_bytes, safe_filename, local_text
            )
            if not extracted_md:
                extracted_md = f"*PDF sans couche texte détectée ({page_count} pages). Fichier original conservé ci-dessous.*"
            extra_meta["extraction_method"] = extraction_method

            figures = await asyncio.to_thread(extract_pdf_figures_to_assets, vault_root, unlocked_bytes, stem_title)
            att_list: list[dict[str, Any]] = [
                {
                    "filename": safe_filename,
                    "asset_path": asset_rel,
                    "asset_url": asset_url,
                    "mime": mime,
                    "extraction_method": extraction_method,
                    "page_count": page_count,
                    "status": "à voir",
                    "summary_1l": _summarize_one_line(extracted_md),
                }
            ]
            if figures:
                extra_meta["extracted_figures"] = figures
                fig_md_lines = [
                    f"![{fig['filename']}]({fig['asset_url']})" for fig in figures
                ]
                extracted_md = (
                    f"{extracted_md.rstrip()}\n\n## Schémas & Figures extraits ({len(figures)})\n\n"
                    + "\n\n".join(fig_md_lines)
                )
                for fig in figures:
                    att_list.append(
                        {
                            "filename": fig["filename"],
                            "asset_path": fig["asset_path"],
                            "asset_url": fig["asset_url"],
                            "mime": "image/png",
                            "extraction_method": "pdf_figure",
                            "status": "à voir",
                        }
                    )
            extra_meta["attachments"] = att_list
        else:
            mime, doc_text = await asyncio.to_thread(documents.inspect_document, content, safe_filename)
            extra_meta["source_mime"] = mime
            extra_meta["extraction_method"] = "python_docx"
            extracted_md = (doc_text or "").strip()[:120_000]
    elif ext in _IMAGE_EXTENSIONS:
        extracted_md = f"![{stem_title}]({asset_url})\n\n"
        img_text, extraction_method = await _extract_image_ocr_with_fallback(
            settings, content, safe_filename, allow_vision=True
        )
        if img_text:
            heading = (
                "Analyse visuelle (Vision)"
                if extraction_method == "google_vision"
                else "Texte extrait (OCR / Vision)"
            )
            extracted_md += f"## {heading}\n\n{img_text}"
        extra_meta["extraction_method"] = extraction_method
    elif video_mime is not None:
        mime = video_mime
        extra_meta["source_mime"] = video_mime
        extra_meta["source_type"] = "video"
        extra_meta["extraction_method"] = "video_file"
        extra_meta["attachments"] = [
            {
                "filename": safe_filename,
                "asset_path": asset_rel,
                "asset_url": asset_url,
                "mime": video_mime,
                "extraction_method": "video_file",
                "status": "à voir",
                "summary_1l": "Fichier vidéo enregistré dans le coffre",
            }
        ]
        extracted_md = (
            "> [!TIP] Fichier vidéo enregistré dans le coffre. "
            "Visionnez-le dans l'onglet **Document** ou **Côte à côte**."
        )
    elif ext in _AUDIO_EXTENSIONS:
        audio_mime = normalize_audio_mime(content_type or mime, safe_filename) or "audio/mpeg"
        mime = audio_mime
        extra_meta["source_mime"] = audio_mime
        extra_meta["source_type"] = "audio"
        transcript_text, extraction_method = await _transcribe_audio_if_online(
            settings, content, safe_filename, audio_mime
        )
        extra_meta["extraction_method"] = extraction_method
        summary_line = _summarize_one_line(transcript_text) if transcript_text else "Enregistrement audio"
        extra_meta["attachments"] = [
            {
                "filename": safe_filename,
                "asset_path": asset_rel,
                "asset_url": asset_url,
                "mime": audio_mime,
                "extraction_method": extraction_method,
                "status": "à voir",
                "summary": summary_line,
                "summary_1l": summary_line,
            }
        ]
        if transcript_text:
            extracted_md = f"## Transcript / Contenu intégral\n\n{transcript_text[:120_000]}"
        else:
            extracted_md = (
                "> [!TIP] Fichier audio enregistré dans le coffre. "
                "Écoutez-le dans l'onglet **Document** ou **Côte à côte**."
            )
    else:
        raise HTTPException(
            422,
            f"Format {ext or 'inconnu'} non pris en charge. Formats acceptés : PDF, DOCX, DOC, HTML, TXT, MD, CSV, JSON, YAML, images, audio (MP3, WAV, M4A, OGG, WebM, FLAC), vidéo (MP4, MOV, M4V, WebM, OGV).",
        )

    header_block = f"> [!NOTE] Document source : [{safe_filename}]({asset_url})\n\n"
    body = f"# {stem_title}\n\n{header_block}{extracted_md}".strip() + "\n"

    rel_path = ensure_unique_rel_path(vault_root, target_folder, stem_title)
    norm_rel, dest = resolve_vault_file(vault_root, rel_path, require_ext=".md")
    nid, raw_md = build_new_note_content(
        title=stem_title,
        body=body,
        status="seed",
        note_type="note",
        tags=["import", ext.lstrip(".") or "doc"],
        extra_frontmatter=extra_meta,
    )
    write_text_atomic(dest, raw_md)
    parsed = parse_note_content(norm_rel, raw_md, fallback_id=nid)
    upsert_indexed_note(brain_data_dir, user_id, parsed, dest.stat().st_mtime)
    commit_vault_changes(
        vault_root,
        f"Import {ext.lstrip('.').upper()} : {parsed.title}",
        rel_paths=[asset_rel, norm_rel],
        enabled=settings.brain_git_enabled,
    )
    return {
        "note_id": parsed.note_id,
        "rel_path": parsed.rel_path,
        "title": parsed.title,
        "asset_path": asset_rel,
        "asset_url": asset_url,
        "extracted_chars": len(extracted_md),
        "extraction_method": str(extra_meta.get("extraction_method") or "text"),
    }


async def attach_file_to_note(
    settings: Settings,
    brain_data_dir: Path,
    user_id: str,
    note_id: str,
    *,
    rel_path: str,
    filename: str,
    content: bytes,
    append_ocr: bool = True,
    content_type: str | None = None,
) -> dict[str, Any]:
    """Attache un PDF/DOCX/HTML/image/audio/vidéo à une note existante (stocké dans assets/) + OCR optionnel."""
    if not content:
        raise HTTPException(422, "Fichier vide.")
    if len(content) > MAX_IMPORT_FILE_BYTES:
        raise HTTPException(413, "Le fichier dépasse la limite de 40 Mo.")

    safe_filename = Path(filename or "document.pdf").name
    ext = Path(safe_filename).suffix.lower()
    vault_root = get_user_vault_root(brain_data_dir, user_id)
    norm_note_rel, note_path = resolve_vault_file(vault_root, rel_path, require_ext=".md")
    if not note_path.is_file():
        raise HTTPException(404, "Note introuvable.")

    asset_rel = _save_asset_bytes(vault_root, safe_filename, content)
    asset_url = f"/api/brain/assets/{Path(asset_rel).name}"
    mime = _MEDIA_FALLBACK_MIMES.get(ext) or mimetypes.guess_type(safe_filename)[0] or "application/octet-stream"
    video_mime = _resolve_video_mime(safe_filename, content_type)
    extracted_md = ""
    extraction_method = "attachment"

    if video_mime is not None:
        mime = video_mime
        extraction_method = "video_file"
    elif ext in _AUDIO_EXTENSIONS:
        mime = normalize_audio_mime(content_type or mime, safe_filename) or "audio/mpeg"
        extraction_method = "audio_only"

    pdf_page_count: int | None = None
    if append_ocr:
        if ext in _HTML_EXTENSIONS:
            extracted_md = html_to_markdown(content.decode("utf-8", errors="replace"))
            extraction_method = "html_parser"
        elif ext in _TEXT_EXTENSIONS:
            extracted_md = content.decode("utf-8", errors="replace").strip()[:80_000]
            extraction_method = "text"
        elif ext == ".pdf":
            unlocked_bytes, pdf_page_count, page_texts = await asyncio.to_thread(
                documents.normalize_unlocked_pdf, content, 300
            )
            local_text = "\n\n".join(
                f"### Page {idx + 1}\n\n{txt.strip()}" for idx, txt in enumerate(page_texts) if txt.strip()
            )
            extracted_md, extraction_method = await _extract_pdf_markdown_with_fallback(
                settings, unlocked_bytes, safe_filename, local_text
            )
        elif ext in _DOC_EXTENSIONS:
            mime, doc_text = await asyncio.to_thread(documents.inspect_document, content, safe_filename)
            extracted_md = (doc_text or "").strip()[:120_000]
            extraction_method = "python_docx"
        elif ext in _IMAGE_EXTENSIONS:
            extracted_md = f"![{safe_filename}]({asset_url})"
            img_text, extraction_method = await _extract_image_ocr_with_fallback(
                settings, content, safe_filename, allow_vision=False
            )
            if img_text:
                extracted_md += f"\n\n{img_text}"
        elif video_mime is None and ext in _AUDIO_EXTENSIONS:
            tr, extraction_method = await _transcribe_audio_if_online(settings, content, safe_filename, mime)
            if tr:
                extracted_md = f"### Transcription audio — {safe_filename}\n\n{tr[:80_000]}"

    raw = note_path.read_text(encoding="utf-8")
    fm, body = split_frontmatter(raw)
    fm["id"] = note_id
    if not fm.get("source_file"):
        fm["source_file"] = asset_rel
        fm["source_filename"] = safe_filename
        fm["source_mime"] = mime

    attachments = list(fm.get("attachments")) if isinstance(fm.get("attachments"), list) else []
    att_entry: dict[str, Any] = {
        "filename": safe_filename,
        "asset_path": asset_rel,
        "asset_url": asset_url,
        "mime": mime,
        "extraction_method": extraction_method,
        "status": "à voir",
        "summary_1l": _summarize_one_line(extracted_md),
    }
    if ext == ".pdf":
        if pdf_page_count is not None:
            att_entry["page_count"] = pdf_page_count
        else:
            try:
                _, p_cnt, _ = await asyncio.to_thread(documents.normalize_unlocked_pdf, content, 300)
                att_entry["page_count"] = p_cnt
            except (OSError, ValueError, RuntimeError) as exc:
                logger.warning("brain_io.attach_pdf_page_count_failed file=%s err=%s", safe_filename, exc)
    attachments.append(att_entry)
    fm["attachments"] = attachments
    fm["updated_at"] = utc_now_iso()

    if extracted_md.strip():
        sep = "\n\n" if body.strip() else ""
        body = f"{body.rstrip()}{sep}## {safe_filename}\n\n{extracted_md.strip()}\n"

    new_raw = serialize_markdown(fm, body)
    write_text_atomic(note_path, new_raw)
    parsed = parse_note_content(norm_note_rel, new_raw, fallback_id=note_id)
    upsert_indexed_note(brain_data_dir, user_id, parsed, note_path.stat().st_mtime)
    commit_vault_changes(
        vault_root,
        f"Document joint ({safe_filename}) : {parsed.title}",
        rel_paths=[asset_rel, norm_note_rel],
        enabled=settings.brain_git_enabled,
    )
    return {
        "note_id": note_id,
        "attachment": att_entry,
        "extracted_chars": len(extracted_md),
    }


async def attach_url_to_note(
    settings: Settings,
    brain_data_dir: Path,
    user_id: str,
    note_id: str,
    *,
    rel_path: str,
    url: str,
) -> dict[str, Any]:
    """Récupère le texte d'une vidéo YouTube ou d'un lien web (via web.py / youtube.py) et l'intègre à la note."""
    from .brain_triage import build_url_rich_markdown
    from .web import fetch_and_parse_web_url
    from .youtube import extract_youtube_video_id

    clean_url = (url or "").strip()
    if not clean_url:
        raise HTTPException(422, "URL vide.")

    vault_root = get_user_vault_root(brain_data_dir, user_id)
    norm_note_rel, note_path = resolve_vault_file(vault_root, rel_path, require_ext=".md")
    if not note_path.is_file():
        raise HTTPException(404, "Note introuvable.")

    video_id = extract_youtube_video_id(clean_url)
    filename, _, mime, extracted_text, _ = await fetch_and_parse_web_url(settings, clean_url)
    display_title = Path(filename).stem.replace("_", " ").strip() if filename else clean_url
    rich_block = await build_url_rich_markdown(
        settings,
        title=display_title,
        source_url=clean_url,
        raw_text=extracted_text or "",
    )

    raw = note_path.read_text(encoding="utf-8")
    fm, body = split_frontmatter(raw)
    fm["id"] = note_id
    archived_at, archive_rel = save_anti_link_rot_copy(
        vault_root,
        title=display_title,
        source_url=clean_url,
        raw_text=extracted_text or rich_block,
    )
    fm["archived_at"] = archived_at
    fm["archived_copy_path"] = archive_rel
    attachments = list(fm.get("attachments")) if isinstance(fm.get("attachments"), list) else []
    att_entry: dict[str, Any] = {
        "filename": display_title[:160],
        "asset_path": archive_rel,
        "asset_url": clean_url,
        "mime": "video/youtube" if video_id else (mime or "text/html"),
        "extraction_method": "youtube_transcript" if video_id else "web_fetch",
        "status": "à voir",
        "archived_at": archived_at,
        "summary_1l": _summarize_one_line(extracted_text or rich_block),
    }
    if video_id:
        att_entry["video_id"] = video_id
    attachments.append(att_entry)
    fm["attachments"] = attachments
    fm["updated_at"] = utc_now_iso()

    sep = "\n\n---\n\n" if body.strip() else ""
    body = f"{body.rstrip()}{sep}{rich_block}"

    new_raw = serialize_markdown(fm, body)
    write_text_atomic(note_path, new_raw)
    parsed = parse_note_content(norm_note_rel, new_raw, fallback_id=note_id)
    upsert_indexed_note(brain_data_dir, user_id, parsed, note_path.stat().st_mtime)
    commit_vault_changes(
        vault_root,
        f"{'Vidéo YouTube' if video_id else 'Lien Web'} ajouté : {display_title[:60]}",
        rel_paths=[norm_note_rel],
        enabled=settings.brain_git_enabled,
    )
    return {
        "note_id": note_id,
        "attachment": att_entry,
        "extracted_chars": len((extracted_text or "").strip()),
    }


def import_zip_vault(
    brain_data_dir: Path,
    user_id: str,
    zip_bytes: bytes,
    *,
    target_folder: str = "Import",
    git_enabled: bool = True,
) -> dict[str, int]:
    """Importe une archive ZIP (export Joplin Markdown+Frontmatter ou coffre Obsidian)."""
    if not zip_bytes or len(zip_bytes) > MAX_ZIP_UNCOMPRESSED_BYTES:
        raise HTTPException(413, "Archive ZIP vide ou trop volumineuse.")

    vault_root = get_user_vault_root(brain_data_dir, user_id)
    base_folder = target_folder.strip().strip("/")
    imported_notes = 0
    imported_canvases = 0
    imported_assets = 0
    total_uncompressed = 0

    try:
        with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
            infos = [info for info in zf.infolist() if not info.is_dir()]
            if len(infos) > MAX_ZIP_FILES:
                raise HTTPException(422, f"Archive limitée à {MAX_ZIP_FILES} fichiers.")
            for info in infos:
                if info.file_size > MAX_ZIP_UNCOMPRESSED_BYTES:
                    raise HTTPException(413, "Taille décompressée maximale dépassée (60 Mo).")
                raw_name = info.filename.replace("\\", "/").lstrip("/")
                if not raw_name or raw_name.startswith("__MACOSX/") or "/.git/" in f"/{raw_name}":
                    continue
                ext = Path(raw_name).suffix.lower()
                remaining = MAX_ZIP_UNCOMPRESSED_BYTES - total_uncompressed
                with zf.open(info, "r") as entry_fp:
                    data = entry_fp.read(remaining + 1)
                total_uncompressed += len(data)
                if total_uncompressed > MAX_ZIP_UNCOMPRESSED_BYTES:
                    raise HTTPException(413, "Taille décompressée maximale dépassée (60 Mo).")
                if ext in {".md", ".markdown"}:
                    rel_in = f"{base_folder}/{raw_name}" if base_folder else raw_name
                    try:
                        norm_rel, dest = resolve_vault_file(vault_root, rel_in, require_ext=".md")
                    except VaultPathError:
                        continue
                    write_text_atomic(dest, data.decode("utf-8", errors="replace"))
                    imported_notes += 1
                elif ext == ".canvas":
                    rel_in = f"{base_folder}/{raw_name}" if base_folder else raw_name
                    try:
                        norm_rel, dest = resolve_vault_file(vault_root, rel_in, require_ext=".canvas")
                    except VaultPathError:
                        continue
                    write_text_atomic(dest, data.decode("utf-8", errors="replace"))
                    imported_canvases += 1
                elif raw_name == "srs/state.json":
                    try:
                        parsed_json = json.loads(data.decode("utf-8", errors="replace"))
                        if isinstance(parsed_json, dict):
                            _, srs_dest = resolve_vault_file(vault_root, "srs/state.json", require_ext=".json")
                            write_text_atomic(srs_dest, json.dumps(parsed_json, ensure_ascii=False, indent=2) + "\n")
                    except (ValueError, VaultPathError):
                        continue
                elif ext in (_IMAGE_EXTENSIONS | _DOC_EXTENSIONS | _HTML_EXTENSIONS | _AUDIO_EXTENSIONS | _VIDEO_EXTENSIONS):
                    _save_asset_bytes(vault_root, Path(raw_name).name, data)
                    imported_assets += 1
    except zipfile.BadZipFile as exc:
        raise HTTPException(422, "Archive ZIP corrompue ou invalide.") from exc

    sync_stats = sync_user_vault(brain_data_dir, user_id, force=True)
    commit_vault_changes(
        vault_root,
        f"Import ZIP ({imported_notes} notes, {imported_canvases} canvas, {imported_assets} médias)",
        enabled=git_enabled,
    )
    return {
        "imported_notes": imported_notes,
        "imported_canvases": imported_canvases,
        "imported_assets": imported_assets,
        "total_notes": sync_stats["total"],
    }


def export_vault_zip(brain_data_dir: Path, user_id: str) -> bytes:
    """Exporte l'intégralité du coffre utilisateur (.md, .canvas, assets/) en archive ZIP."""
    vault_root = get_user_vault_root(brain_data_dir, user_id).resolve()
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for path in sorted(vault_root.rglob("*")):
            if not path.is_file() or path.is_symlink():
                continue
            rel = path.relative_to(vault_root).as_posix()
            if rel.startswith(".git/") or rel == ".gitignore" or rel.endswith((".db", ".db-wal", ".db-shm")):
                continue
            zf.write(path, arcname=rel)
    return buf.getvalue()


def update_note_attachment_status(
    brain_data_dir: Path,
    user_id: str,
    note_id: str,
    *,
    rel_path: str,
    asset_url: str,
    media_status: str,
    git_enabled: bool = True,
) -> dict[str, Any]:
    """Met à jour le statut de consultation (`à voir`, `en cours`, `terminé`) d'une ressource jointe (T5c)."""
    allowed = {"à voir", "en cours", "terminé"}
    clean_status = (media_status or "").strip().lower()
    if clean_status not in allowed:
        raise HTTPException(422, "Statut de média invalide (attendu : à voir, en cours, terminé).")

    vault_root = get_user_vault_root(brain_data_dir, user_id)
    norm_rel, note_path = resolve_vault_file(vault_root, rel_path, require_ext=".md")
    if not note_path.is_file():
        raise HTTPException(404, "Note introuvable.")

    raw = note_path.read_text(encoding="utf-8")
    fm, body = split_frontmatter(raw)
    atts = list(fm.get("attachments")) if isinstance(fm.get("attachments"), list) else []
    updated_any = False
    for att in atts:
        if isinstance(att, dict) and str(att.get("asset_url") or "") == asset_url:
            att["status"] = clean_status
            updated_any = True
    if not updated_any and fm.get("source_file"):
        atts.append(
            {
                "filename": str(fm.get("source_filename") or Path(str(fm["source_file"])).name),
                "asset_path": str(fm["source_file"]),
                "asset_url": asset_url,
                "mime": str(fm.get("source_mime") or "application/pdf"),
                "status": clean_status,
            }
        )
    fm["attachments"] = atts
    fm["updated_at"] = utc_now_iso()
    new_raw = serialize_markdown(fm, body)
    write_text_atomic(note_path, new_raw)
    parsed = parse_note_content(norm_rel, new_raw, fallback_id=note_id)
    upsert_indexed_note(brain_data_dir, user_id, parsed, note_path.stat().st_mtime)
    commit_vault_changes(
        vault_root,
        f"Statut ressource ({clean_status}) : {parsed.title}",
        rel_paths=[norm_rel],
        enabled=git_enabled,
    )
    return {"note_id": note_id, "asset_url": asset_url, "status": clean_status}
