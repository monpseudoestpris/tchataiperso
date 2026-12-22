"""Pont Lecteur de Documents -> Deuxième Cerveau (note Markdown + figures WebP + Page HTML5 autonome)."""

from __future__ import annotations

import base64
import hashlib
import io
import json
import logging
import re
import zipfile
from pathlib import Path
from threading import Lock
from typing import Any

from PIL import Image
from pypdf import PdfReader, PdfWriter
import pypdfium2 as pdfium

from . import documents, visual_documents
from .brain_git import commit_vault_changes
from .brain_html_export import generate_formatted_html
from .brain_index import upsert_indexed_note
from .brain_vault import (
    VaultPathError,
    build_new_note_content,
    ensure_unique_rel_path,
    get_user_vault_root,
    parse_note_content,
    resolve_vault_file,
    slugify_filename,
    write_text_atomic,
)
from .config import Settings
from .doc_reader import extract_document_content, extract_pdf_page_range
from .offline_mode import is_offline_mode
from .vertex_ocr import has_vertex_ocr_access

_logger = logging.getLogger("clair.doc_reader_brain")
VALID_BRAIN_HTML_THEMES = frozenset({"editorial", "dark", "sepia", "magazine", "minimal"})
_MAX_EXPORT_IMAGES = 24
_MAX_OCR_PDF_PAGES = 40
_MAX_IMAGE_DIM = 1200
_MIN_IMAGE_DIM = 80
_MAX_DOCX_MEDIA_BYTES = 40 * 1024 * 1024
_PDFIUM_LOCK = Lock()


def _convert_image_to_webp(raw_img: bytes, *, min_dim: int = _MIN_IMAGE_DIM) -> bytes | None:
    try:
        with Image.open(io.BytesIO(raw_img)) as img:
            w, h = img.size
            if w < min_dim or h < min_dim:
                return None
            if max(w, h) > _MAX_IMAGE_DIM:
                img.thumbnail((_MAX_IMAGE_DIM, _MAX_IMAGE_DIM), Image.Resampling.LANCZOS)
            converted = img.convert("RGBA" if "A" in img.getbands() else "RGB")
            buf = io.BytesIO()
            converted.save(buf, format="WEBP", quality=80, method=4)
            return buf.getvalue()
    except Exception:
        return None


def _save_webp_asset(vault_root: Path, filename: str, webp_bytes: bytes) -> tuple[str, str]:
    norm_rel, target = resolve_vault_file(vault_root, f"assets/{filename}", require_ext=".webp")
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(".webp.tmp")
    tmp.write_bytes(webp_bytes)
    tmp.replace(target)
    return norm_rel, f"/api/brain/assets/{target.name}"


def _extract_pdf_images_to_vault(
    vault_root: Path,
    resolved_pdf: Path,
    stem: str,
    page_start: int,
    page_end: int,
    page_texts: list[str],
) -> tuple[dict[int, list[dict[str, str]]], list[str]]:
    """Extrait les figures embarquées (et rend les pages scannées/vectorielles) sur `page_start..page_end`."""
    safe_stem = slugify_filename(stem, fallback="pdf")[:36]
    by_page: dict[int, list[dict[str, str]]] = {}
    saved_rels: list[str] = []
    seen_hashes: set[str] = set()
    total_saved = 0

    try:
        reader = PdfReader(str(resolved_pdf), strict=False)
        if reader.is_encrypted:
            reader.decrypt("")
    except Exception:
        return by_page, saved_rels

    scan_candidate_pages: list[int] = []
    for offset, pno in enumerate(range(page_start, page_end + 1)):
        if total_saved >= _MAX_EXPORT_IMAGES:
            break
        page_figs: list[dict[str, str]] = []
        try:
            page_images = list(reader.pages[pno - 1].images)
        except Exception:
            page_images = []
        for idx, img_obj in enumerate(page_images, start=1):
            if total_saved >= _MAX_EXPORT_IMAGES:
                break
            raw_data = getattr(img_obj, "data", None)
            if not raw_data:
                continue
            digest = hashlib.sha256(raw_data).hexdigest()
            if digest in seen_hashes:
                continue
            webp = _convert_image_to_webp(raw_data)
            if not webp:
                continue
            seen_hashes.add(digest)
            fname = f"{safe_stem}_p{pno}_fig{idx}_{digest[:6]}.webp"
            rel_path, url = _save_webp_asset(vault_root, fname, webp)
            saved_rels.append(rel_path)
            page_figs.append({"alt": f"Figure page {pno}", "url": url, "rel_path": rel_path})
            total_saved += 1

        if page_figs:
            by_page[pno] = page_figs
        else:
            txt = page_texts[offset] if offset < len(page_texts) else ""
            if len(txt.strip()) < 40:
                scan_candidate_pages.append(pno)

    # Rendu pypdfium2 pour les pages sans texte (scans ou schémas 100 % vectoriels)
    if scan_candidate_pages and total_saved < _MAX_EXPORT_IMAGES:
        try:
            with _PDFIUM_LOCK:
                doc = pdfium.PdfDocument(str(resolved_pdf))
                try:
                    for pno in scan_candidate_pages:
                        if total_saved >= _MAX_EXPORT_IMAGES:
                            break
                        if pno - 1 >= len(doc):
                            continue
                        page = doc[pno - 1]
                        try:
                            bitmap = page.render(scale=1.35)
                            pil_img = bitmap.to_pil()
                            if max(pil_img.size) > _MAX_IMAGE_DIM:
                                pil_img.thumbnail((_MAX_IMAGE_DIM, _MAX_IMAGE_DIM), Image.Resampling.LANCZOS)
                            buf = io.BytesIO()
                            pil_img.convert("RGB").save(buf, format="WEBP", quality=78, method=4)
                            webp = buf.getvalue()
                            fname = f"{safe_stem}_p{pno}_render.webp"
                            rel_path, url = _save_webp_asset(vault_root, fname, webp)
                            saved_rels.append(rel_path)
                            by_page.setdefault(pno, []).append(
                                {"alt": f"Page {pno} (aperçu illustré)", "url": url, "rel_path": rel_path}
                            )
                            total_saved += 1
                        finally:
                            if hasattr(page, "close"):
                                page.close()
                finally:
                    if hasattr(doc, "close"):
                        doc.close()
        except Exception as exc:
            _logger.debug("doc_reader_brain.pdfium_render_skipped err=%s", exc)

    return by_page, saved_rels


def _extract_docx_images_to_vault(
    vault_root: Path,
    raw_bytes: bytes,
    stem: str,
) -> tuple[list[dict[str, str]], list[str]]:
    """Extrait les images `word/media/*` d'un fichier `.docx` en WebP dans `vault/assets/`."""
    safe_stem = slugify_filename(stem, fallback="docx")[:36]
    figs: list[dict[str, str]] = []
    saved_rels: list[str] = []
    seen_hashes: set[str] = set()
    total_read = 0

    try:
        with zipfile.ZipFile(io.BytesIO(raw_bytes)) as archive:
            media_items = [
                item for item in archive.infolist()
                if not item.is_dir() and item.filename.startswith("word/media/")
            ]
            for idx, item in enumerate(media_items, start=1):
                if len(figs) >= _MAX_EXPORT_IMAGES:
                    break
                if item.file_size < 0 or total_read + item.file_size > _MAX_DOCX_MEDIA_BYTES:
                    break
                with archive.open(item, "r") as fp:
                    data = fp.read(min(item.file_size + 1, _MAX_DOCX_MEDIA_BYTES - total_read))
                total_read += len(data)
                digest = hashlib.sha256(data).hexdigest()
                if digest in seen_hashes:
                    continue
                webp = _convert_image_to_webp(data)
                if not webp:
                    continue
                seen_hashes.add(digest)
                fname = f"{safe_stem}_img{idx}_{digest[:6]}.webp"
                rel_path, url = _save_webp_asset(vault_root, fname, webp)
                saved_rels.append(rel_path)
                figs.append({"alt": f"Illustration {idx}", "url": url, "rel_path": rel_path})
    except Exception:
        return figs, saved_rels

    return figs, saved_rels


def _rows_to_markdown_table(rows: list[list[str]], max_rows: int = 120) -> str:
    if not rows:
        return ""
    header = rows[0]
    cols = max(len(r) for r in rows[:max_rows])
    if cols == 0:
        return ""

    def fmt_row(cells: list[str]) -> str:
        padded = [str(c).replace("|", "\\|").replace("\n", " ").strip() for c in cells]
        while len(padded) < cols:
            padded.append("")
        return "| " + " | ".join(padded[:cols]) + " |"

    lines = [fmt_row(header), "| " + " | ".join(["---"] * cols) + " |"]
    for row in rows[1:max_rows]:
        lines.append(fmt_row(row))
    return "\n".join(lines)


def _format_extracted_markdown(
    extracted: dict[str, Any],
    source_label: str,
    *,
    pdf_images_by_page: dict[int, list[dict[str, str]]] | None = None,
    extra_images: list[dict[str, str]] | None = None,
) -> str:
    parts: list[str] = []
    if source_label:
        parts.append(f"> Source importée depuis le Lecteur de Documents : `{source_label}`")

    kind = extracted.get("kind", "text")
    text = (extracted.get("text") or "").strip()

    if kind == "pdf" and pdf_images_by_page and not extracted.get("_ocr_override"):
        page_start = int(extracted.get("page_start") or 1)
        pages = extracted.get("pages") or []
        for idx, ptext in enumerate(pages):
            pno = page_start + idx
            page_figs = pdf_images_by_page.get(pno) or []
            if not ptext.strip() and not page_figs:
                continue
            section = [f"## Page {pno}"]
            if ptext.strip():
                section.append(ptext.strip())
            for fig in page_figs:
                section.append(f"![{fig['alt']}]({fig['url']})")
            parts.append("\n\n".join(section))
    elif kind == "csv" and extracted.get("rows"):
        parts.append(_rows_to_markdown_table(extracted["rows"]))
    elif kind == "json":
        parts.append(f"```json\n{text}\n```")
    elif extracted.get("ext") == "itf":
        parts.append(f"```text\n{text}\n```")
    elif text:
        parts.append(text)
    else:
        parts.append("*(Document sans texte extractible — importé comme référence.)*")

    tables = extracted.get("tables") or []
    for idx, tbl in enumerate(tables[:20], start=1):
        md_tbl = _rows_to_markdown_table(tbl)
        if md_tbl:
            parts.append(f"### Tableau {idx}\n\n{md_tbl}")

    if extra_images:
        fig_lines = ["## Figures & Illustrations"]
        for fig in extra_images:
            fig_lines.append(f"![{fig['alt']}]({fig['url']})")
        parts.append("\n\n".join(fig_lines))
    elif extracted.get("_ocr_override") and pdf_images_by_page:
        fig_lines = ["## Figures & Illustrations"]
        for pno in sorted(pdf_images_by_page):
            for fig in pdf_images_by_page[pno]:
                fig_lines.append(f"![{fig['alt']}]({fig['url']})")
        parts.append("\n\n".join(fig_lines))

    return "\n\n".join(p for p in parts if p).strip()


def _decode_b64_image(raw_b64: str) -> bytes | None:
    text = (raw_b64 or "").strip()
    if not text:
        return None
    if "," in text and text.lower().startswith("data:"):
        text = text.split(",", 1)[1]
    try:
        return base64.b64decode(text)
    except Exception:
        return None


def _extract_caption_from_annotation(annotation: Any, fallback: str) -> str:
    if isinstance(annotation, str) and annotation.strip():
        raw = annotation.strip()
        if raw.startswith("{"):
            try:
                parsed = json.loads(raw)
                if isinstance(parsed, dict):
                    val = str(parsed.get("title") or parsed.get("short_description") or parsed.get("description") or "").strip()
                    if val:
                        return val[:140]
            except json.JSONDecodeError:
                pass
        return raw[:140]
    if isinstance(annotation, dict):
        val = str(annotation.get("title") or annotation.get("short_description") or annotation.get("description") or "").strip()
        if val:
            return val[:140]
    return fallback


async def _run_mistral_visual_ocr_to_vault(
    settings: Settings,
    vault_root: Path,
    pdf_slice_bytes: bytes,
    stem: str,
    page_start: int,
    span_pages: int,
) -> tuple[str, list[str]]:
    """Utilise le même moteur Mistral OCR que Documents Illustrés (`include_image_base64=True`) :
    découpe chaque schéma/graphique en WebP dans `vault/assets/` et l'insère exactement à sa place dans le texte.
    """
    ocr_pages = await visual_documents.extract_visual_ocr_pages(
        settings,
        pdf_bytes=pdf_slice_bytes,
        page_count=span_pages,
    )
    safe_stem = slugify_filename(stem, fallback="pdf")[:36]
    saved_rels: list[str] = []
    seen_hashes: set[str] = set()
    md_sections: list[str] = []

    for idx, page in enumerate(ocr_pages):
        pno = page_start + idx
        page_md = str(page.get("markdown") or "").strip()
        page_images = list(page.get("images") or [])
        unreferenced_figs: list[str] = []

        for img_idx, img_obj in enumerate(page_images, start=1):
            if len(saved_rels) >= _MAX_EXPORT_IMAGES:
                break
            if not isinstance(img_obj, dict):
                continue
            img_id = str(img_obj.get("id") or f"img-{img_idx}")
            raw_img = _decode_b64_image(str(img_obj.get("image_base64") or ""))
            if not raw_img:
                continue
            digest = hashlib.sha256(raw_img).hexdigest()
            webp = _convert_image_to_webp(raw_img, min_dim=40)
            if not webp:
                continue
            fname = f"{safe_stem}_p{pno}_fig{img_idx}_{digest[:6]}.webp"
            if digest not in seen_hashes:
                seen_hashes.add(digest)
                rel_path, url = _save_webp_asset(vault_root, fname, webp)
                saved_rels.append(rel_path)
            else:
                url = f"/api/brain/assets/{fname}"

            caption = _extract_caption_from_annotation(
                img_obj.get("image_annotation"),
                f"Figure page {pno} ({img_idx})",
            ).replace("]", "").replace("[", "")
            md_img_line = f"\n\n![{caption}]({url})\n\n"

            # Remplacer exactement la référence Mistral `![...](img_id)` dans le Markdown de la page
            pattern = re.compile(r"!\[[^\]]*\]\(\s*" + re.escape(img_id) + r"\s*\)")
            if pattern.search(page_md):
                page_md = pattern.sub(md_img_line, page_md, count=1)
            else:
                unreferenced_figs.append(f"![{caption}]({url})")

        if unreferenced_figs:
            page_md = f"{page_md}\n\n" + "\n\n".join(unreferenced_figs) if page_md else "\n\n".join(unreferenced_figs)
        if page_md.strip():
            md_sections.append(f"## Page {pno}\n\n{page_md.strip()}")

    joined = "\n\n".join(md_sections).strip()
    return joined[:300_000], saved_rels


def _slice_pdf_to_bytes(resolved_pdf: Path, page_start: int, page_end: int) -> bytes:
    reader = PdfReader(str(resolved_pdf), strict=False)
    if reader.is_encrypted:
        reader.decrypt("")
    writer = PdfWriter()
    for pno in range(page_start, min(page_end, len(reader.pages)) + 1):
        writer.add_page(reader.pages[pno - 1])
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


async def send_document_to_brain_html(
    settings: Settings,
    user_id: str,
    raw_bytes: bytes | None,
    filename: str,
    *,
    folder: str = "Documents",
    theme: str = "editorial",
    source_label: str = "",
    resolved_pdf_path: Path | None = None,
    page_start: int | None = None,
    page_end: int | None = None,
    chapter_title: str | None = None,
    use_ocr: bool = False,
    ocr_mode: str = "none",
) -> dict[str, Any]:
    """Importe un document dans le Deuxième Cerveau + Page HTML5.

    Modes OCR (pour PDF <= 40 pages en ligne) :
    - `"none"` : extraction texte locale gratuite (`pypdf`).
    - `"vertex"` : OCR sans images via Vertex AI (texte, tableaux, LaTeX).
    - `"mistral"` : OCR avec découpe d'images via Mistral OCR (fallback automatique Vertex AI + warning).
    """
    if resolved_pdf_path is not None and resolved_pdf_path.suffix.lower() == ".pdf":
        extracted = extract_pdf_page_range(
            resolved_pdf_path,
            page_start=page_start or 1,
            page_end=page_end,
        )
    else:
        extracted = extract_document_content(raw_bytes or b"", filename)

    bdir = settings.resolved_brain_data_dir
    vault_root = get_user_vault_root(bdir, user_id)

    clean_ocr_mode = (ocr_mode or "none").strip().lower()
    if clean_ocr_mode not in ("none", "vertex", "mistral"):
        clean_ocr_mode = "none"
    if clean_ocr_mode == "none" and use_ocr:
        clean_ocr_mode = "mistral"

    ocr_used = False
    ocr_provider: str | None = None
    ocr_fallback_warning: str | None = None
    mistral_saved_rels: list[str] = []
    ext = str(extracted.get("ext") or "doc").lower()
    span_pages = (
        int(extracted.get("page_end") or 1) - int(extracted.get("page_start") or 1) + 1
        if ext == "pdf"
        else 0
    )
    can_ocr = (
        clean_ocr_mode in ("vertex", "mistral")
        and ext == "pdf"
        and 1 <= span_pages <= _MAX_OCR_PDF_PAGES
        and not settings.demo_mode
        and not is_offline_mode(settings)
        and (settings.enabled(settings.mistral_api_key) or has_vertex_ocr_access(settings))
    )
    if can_ocr:
        pdf_slice_bytes = (
            _slice_pdf_to_bytes(
                resolved_pdf_path,
                int(extracted.get("page_start") or 1),
                int(extracted.get("page_end") or 1),
            )
            if resolved_pdf_path is not None
            else (raw_bytes or b"")
        )
        mistral_error_reason: str | None = None
        # Mode "mistral" (avec images) : tente Mistral OCR en priorité
        if clean_ocr_mode == "mistral":
            if pdf_slice_bytes and settings.enabled(settings.mistral_api_key):
                try:
                    base_stem = str(extracted.get("title") or Path(filename).stem or "pdf").strip()
                    ocr_md, mistral_saved_rels = await _run_mistral_visual_ocr_to_vault(
                        settings,
                        vault_root,
                        pdf_slice_bytes,
                        base_stem,
                        int(extracted.get("page_start") or 1),
                        span_pages,
                    )
                    if ocr_md:
                        extracted["text"] = ocr_md
                        extracted["_ocr_override"] = True
                        ocr_used = True
                        ocr_provider = "mistral"
                    else:
                        mistral_error_reason = "réponse vide de Mistral OCR"
                except Exception as exc:
                    mistral_error_reason = str(exc) or type(exc).__name__
                    _logger.warning("doc_reader_brain.mistral_visual_ocr_failed err=%s", exc)
            elif pdf_slice_bytes:
                mistral_error_reason = "clé Mistral OCR non configurée"

        # Mode "vertex" (sans images) OU fallback automatique depuis Mistral OCR en cas d'erreur
        if not ocr_used and pdf_slice_bytes and has_vertex_ocr_access(settings):
            try:
                _, ocr_text, _ = await documents.extract_document(
                    settings,
                    pdf_slice_bytes,
                    filename,
                    mode="auto",
                )
                if ocr_text and ocr_text.strip():
                    extracted["text"] = ocr_text.strip()[:300_000]
                    extracted["_ocr_override"] = True
                    ocr_used = True
                    ocr_provider = "vertex"
                    if clean_ocr_mode == "mistral":
                        reason_short = (mistral_error_reason or "indisponible")[:160]
                        ocr_fallback_warning = (
                            f"Mistral OCR a rencontré un souci ({reason_short}). "
                            "Bascule automatique sur Vertex AI : le texte, les tableaux et le LaTeX ont été extraits, "
                            "mais sans la découpe native des schémas Mistral OCR."
                        )
            except Exception as exc:
                _logger.warning("doc_reader_brain.vertex_ocr_fallback_failed err=%s", exc)

    clean_theme = theme if theme in VALID_BRAIN_HTML_THEMES else "editorial"
    clean_folder = (folder or "Documents").strip().strip("/") or "Documents"
    base_title = str(extracted.get("title") or Path(filename).stem or "Document").strip()
    if chapter_title and chapter_title.strip():
        title = f"{base_title} — {chapter_title.strip()}"[:140]
    elif extracted.get("kind") == "pdf" and extracted.get("page_count", 0) > 1 and (page_start or page_end):
        ps = extracted.get("page_start", 1)
        pe = extracted.get("page_end", ps)
        title = f"{base_title} (p. {ps}-{pe})"[:140]
    else:
        title = base_title[:140]

    if extracted.get("kind") == "pdf" and extracted.get("page_count"):
        ps = extracted.get("page_start", 1)
        pe = extracted.get("page_end", extracted["page_count"])
        source_label = f"{source_label} · pages {ps}–{pe} / {extracted['page_count']}".strip(" ·")

    pdf_images_by_page: dict[int, list[dict[str, str]]] = {}
    extra_images: list[dict[str, str]] = []
    saved_asset_rels: list[str] = list(mistral_saved_rels)

    if resolved_pdf_path is not None and ext == "pdf" and not mistral_saved_rels and clean_ocr_mode != "vertex":
        pdf_images_by_page, local_pdf_rels = _extract_pdf_images_to_vault(
            vault_root,
            resolved_pdf_path,
            base_title,
            int(extracted.get("page_start") or 1),
            int(extracted.get("page_end") or 1),
            list(extracted.get("pages") or []),
        )
        saved_asset_rels.extend(local_pdf_rels)
    elif ext == "docx" and raw_bytes:
        extra_images, saved_asset_rels = _extract_docx_images_to_vault(vault_root, raw_bytes, base_title)

    body_md = _format_extracted_markdown(
        extracted,
        source_label,
        pdf_images_by_page=pdf_images_by_page or None,
        extra_images=extra_images or None,
    )

    try:
        rel_path = ensure_unique_rel_path(vault_root, clean_folder, title)
        norm_rel, target = resolve_vault_file(vault_root, rel_path, require_ext=".md")
    except VaultPathError as exc:
        raise ValueError(str(exc)) from exc

    tags = ["doc-reader", ext]
    if clean_folder.lower() == "bourse":
        tags.append("bourse")

    nid, raw_note = build_new_note_content(
        title=title,
        body=body_md,
        status="active",
        note_type="reference",
        tags=tags,
    )
    write_text_atomic(target, raw_note)
    parsed = parse_note_content(norm_rel, raw_note, fallback_id=nid)
    upsert_indexed_note(bdir, user_id, parsed, target.stat().st_mtime)
    commit_vault_changes(
        vault_root,
        f"Import Lecteur Docs : {parsed.title}",
        rel_paths=[norm_rel, *saved_asset_rels],
        enabled=settings.brain_git_enabled,
    )

    html_result = await generate_formatted_html(
        settings,
        bdir,
        user_id,
        scope="note",
        note_id=nid,
        theme=clean_theme,
        length_pct=100,
        include_toc=True,
        include_callouts=True,
        include_theme_toggle=True,
    )

    return {
        "note_id": nid,
        "title": parsed.title,
        "folder": clean_folder,
        "rel_path": norm_rel,
        "html_rel_path": html_result.get("rel_path"),
        "html_filename": html_result.get("filename"),
        "ai_used": bool(html_result.get("ai_used")),
        "ocr_used": ocr_used,
        "ocr_provider": ocr_provider,
        "ocr_fallback_warning": ocr_fallback_warning,
        "images_count": len(saved_asset_rels),
        "brain_url": f"/studio/notes?id={nid}&tab=web",
    }
