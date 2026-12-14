"""Découpage PDF par lots réels, upload streaming et filtrage Vision pour grands livres illustrés."""

from __future__ import annotations

import io
from pathlib import Path
import re
from typing import Any

from fastapi import HTTPException, UploadFile
from pypdf import PdfReader, PdfWriter

MAX_VISUAL_DOC_PAGES = 400
MAX_VISUAL_DOC_UPLOAD_MB = 150
MAX_VISUAL_DOC_UPLOAD_BYTES = MAX_VISUAL_DOC_UPLOAD_MB * 1024 * 1024
UPLOAD_STREAM_CHUNK_BYTES = 64 * 1024
MAX_OCR_BATCH_PAGES = 8
MAX_SUB_PDF_BYTES = 24 * 1024 * 1024
RENDER_MICRO_BATCH_PAGES = 8
VALID_VISION_MODES: tuple[str, ...] = ("smart", "all", "none")

_DECORATIVE_HINT_RE = re.compile(
    r"\b(d[ée]corat\w*|artwork|ambiance|ornement\w*|bordure|frise|vignette\s+d[ée]corative|"
    r"illustration\s+pure|fond\s+d[ée]coratif|splash\s+art|logo|enluminure)\b",
    flags=re.IGNORECASE,
)
_FUNCTIONAL_HINT_RE = re.compile(
    r"\b(sch[ée]ma|diagram\w*|tableau|table|anatomie|carte|card|plateau|board|terrain|pitch|"
    r"gabarit|template|mise\s+en\s+place|setup|exemple|example|comp[ée]tence|skill|stat\w*|"
    r"co[ûu]t|cost|zone\s+de\s+tacle|tackle\s+zone|tour|turn|r[èe]gle|rule|ic[ôo]ne|symbole|l[ée]gende)\b",
    flags=re.IGNORECASE,
)
_CALLOUT_NUM_RE = re.compile(r"\(\d+\)|\[\d+\]")


def resolve_vision_mode(vision_mode: str | None, enrich_vision: bool = True) -> str:
    """Résout le mode d'enrichissement Vision (`smart` | `all` | `none`) avec rétrocompatibilité `enrich_vision`."""
    cleaned = (vision_mode or "").strip().lower()
    if cleaned:
        if cleaned not in VALID_VISION_MODES:
            raise HTTPException(
                422,
                f"Mode Vision inconnu : {cleaned}. Choix autorisés : {', '.join(VALID_VISION_MODES)}.",
            )
        return cleaned
    return "smart" if enrich_vision else "none"


async def stream_upload_to_file(
    upload: UploadFile,
    target_path: Path,
    *,
    max_bytes: int,
    remaining_total_bytes: int,
    limit_label_mb: int = MAX_VISUAL_DOC_UPLOAD_MB,
) -> int:
    """Écrit un `UploadFile` sur disque par blocs de 64 KiB sans charger le fichier entier en RAM."""
    allowed_bytes = min(max_bytes, remaining_total_bytes)
    written = 0
    target_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        with target_path.open("wb") as handle:
            while True:
                chunk = await upload.read(UPLOAD_STREAM_CHUNK_BYTES)
                if not chunk:
                    break
                written += len(chunk)
                if written > allowed_bytes:
                    raise HTTPException(
                        413,
                        f"La taille totale des fichiers dépasse {limit_label_mb} Mo.",
                    )
                handle.write(chunk)
        if written == 0:
            target_path.unlink(missing_ok=True)
        return written
    except Exception:
        target_path.unlink(missing_ok=True)
        raise
    finally:
        await upload.close()


def _slice_pdf_range(reader: PdfReader, start_idx: int, end_idx: int) -> bytes:
    writer = PdfWriter()
    for page_idx in range(start_idx, end_idx):
        writer.add_page(reader.pages[page_idx])
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def _subdivide_pdf_batch(
    reader: PdfReader,
    start_idx: int,
    end_idx: int,
    max_sub_pdf_bytes: int,
) -> list[tuple[int, int, bytes]]:
    sub_bytes = _slice_pdf_range(reader, start_idx, end_idx)
    count = end_idx - start_idx
    if len(sub_bytes) <= max_sub_pdf_bytes or count <= 1:
        return [(start_idx, count, sub_bytes)]
    mid = start_idx + (count // 2)
    return _subdivide_pdf_batch(reader, start_idx, mid, max_sub_pdf_bytes) + _subdivide_pdf_batch(
        reader, mid, end_idx, max_sub_pdf_bytes
    )


def build_pdf_ocr_sub_batches(
    pdf_bytes: bytes,
    page_count: int,
    *,
    batch_pages: int = MAX_OCR_BATCH_PAGES,
    max_sub_pdf_bytes: int = MAX_SUB_PDF_BYTES,
) -> list[tuple[int, int, bytes]]:
    """Découpe un PDF en sous-PDF autonomes (`(start_idx, count, sub_pdf_bytes)`) bornés en pages et octets."""
    if page_count <= 0:
        return []
    reader = PdfReader(io.BytesIO(pdf_bytes), strict=False)
    actual_count = min(page_count, len(reader.pages))
    step = max(1, batch_pages)
    batches: list[tuple[int, int, bytes]] = []
    for start in range(0, actual_count, step):
        end = min(start + step, actual_count)
        batches.extend(_subdivide_pdf_batch(reader, start, end, max_sub_pdf_bytes))
    return batches


def remap_sub_pdf_ocr_pages(
    raw_pages: list[dict[str, Any]],
    batch_start: int,
    batch_count: int,
) -> list[dict[str, Any]]:
    """Remappe les index locaux `0..k` renvoyés par Mistral OCR sur un sous-PDF vers l'index global du livre."""
    sorted_raw = sorted(raw_pages, key=lambda p: int(p.get("index", 0)))
    remapped: list[dict[str, Any]] = []
    seen_global: set[int] = set()
    for pos, page in enumerate(sorted_raw):
        raw_idx = page.get("index", pos)
        try:
            local_idx = int(raw_idx)
        except (TypeError, ValueError):
            local_idx = pos
        if not (0 <= local_idx < batch_count):
            local_idx = min(pos, max(0, batch_count - 1))
        global_idx = batch_start + local_idx
        while global_idx in seen_global and global_idx < batch_start + batch_count - 1:
            global_idx += 1
        seen_global.add(global_idx)
        remapped.append(
            {
                "index": global_idx,
                "markdown": str(page.get("markdown") or ""),
                "images": list(page.get("images") or []),
                "dimensions": page.get("dimensions") if isinstance(page.get("dimensions"), dict) else None,
            }
        )
    return remapped


def classify_figure_visual_role(annotation: Any, raw_fig: dict[str, Any] | None = None) -> str:
    """Classe prudemment une figure en `decorative` ou `functional` pour le mode Vision `smart`."""
    if annotation is None:
        return "functional"
    image_type = str(getattr(annotation, "image_type", "") or "")
    short_title = str(getattr(annotation, "short_title", "") or "")
    detailed_desc = str(getattr(annotation, "detailed_description", "") or "")
    visible_text = str(getattr(annotation, "visible_text", "") or "")

    header_text = f"{image_type} {short_title}".strip()
    if not _DECORATIVE_HINT_RE.search(header_text):
        return "functional"

    if _FUNCTIONAL_HINT_RE.search(f"{header_text} {detailed_desc}"):
        return "functional"
    if _CALLOUT_NUM_RE.search(detailed_desc):
        return "functional"
    alnum_visible = re.sub(r"[^A-Za-z0-9À-ÿ]", "", visible_text)
    if len(alnum_visible) > 25:
        return "functional"
    _ = raw_fig
    return "decorative"


def should_enrich_figure_with_vision(vision_mode: str, visual_role: str) -> bool:
    """Détermine si une figure doit déclencher un appel VLM selon `vision_mode`."""
    mode = (vision_mode or "smart").strip().lower()
    if mode == "none":
        return False
    if mode == "all":
        return True
    return visual_role != "decorative"
