"""Extraction locale PDF / DOCX / DOC et filtrage strict de pertinence pour les Fiches de Lecture.

Module *Sprout* 100 % CPU local (0 appel payant, anti-ZIP-bomb, borné en taille et en pages) :
- Détecte et extrait le texte de documents publics (livres entiers PDF, fiches de lecture PDF/DOCX/DOC).
- Échantillonne début / milieu / fin si un PDF dépasse 60 pages afin de couvrir tout un livre entier.
- Filtre les résultats SearXNG hors-sujet (ex. docs techniques Microsoft/Azure qui matchent « chapitres »).
"""

from __future__ import annotations

import io
import math
import re
import unicodedata
import zipfile
from typing import Any
from urllib.parse import urlsplit

MAX_DOC_FETCH_BYTES = 8_000_000  # 8 MiB
MAX_DOC_EXTRACTED_CHARS = 18_000
MAX_DOCX_UNCOMPRESSED_BYTES = 40 * 1024 * 1024
MAX_DOCX_ZIP_ENTRIES = 2_000
MAX_PDF_DIRECT_PAGES = 60

_STOPWORDS = frozenset(
    {
        "le",
        "la",
        "les",
        "un",
        "une",
        "des",
        "du",
        "de",
        "d",
        "l",
        "et",
        "ou",
        "en",
        "au",
        "aux",
        "a",
        "sur",
        "sous",
        "dans",
        "par",
        "pour",
        "avec",
        "sans",
        "the",
        "of",
        "and",
        "in",
        "to",
        "for",
        "on",
        "at",
        "by",
        "an",
        "mon",
        "ma",
        "mes",
        "son",
        "sa",
        "ses",
        "ce",
        "cet",
        "cette",
        "ces",
        "qui",
        "que",
        "quoi",
        "dont",
    }
)

_FULL_BOOK_HINTS = (
    "texte integral",
    "texte intégral",
    "livre entier",
    "oeuvre complete",
    "œuvre complète",
    "ebooksgratuits",
    "beq.ebooksgratuits",
    "wikisource",
    "gutenberg",
    "gallica",
    "ebook",
    "roman complet",
    "edition integrale",
    "édition intégrale",
)

_STUDY_SHEET_HINTS = (
    "fiche de lecture",
    "dossier pedagogique",
    "dossier pédagogique",
    "sequence",
    "séquence",
    "resume",
    "résumé",
    "analyse",
    "commentaire",
    "questionnaire",
    "bac",
    "brevet",
    "ac-",
    "eduscol",
    "canope",
)


def _fold_text(value: str) -> str:
    nfkd = unicodedata.normalize("NFKD", value or "")
    stripped = "".join(ch for ch in nfkd if not unicodedata.combining(ch))
    return re.sub(r"[^a-z0-9]+", " ", stripped.lower()).strip()


def _significant_tokens(value: str) -> list[str]:
    folded = _fold_text(value)
    tokens = [tok for tok in folded.split() if len(tok) >= 2 and tok not in _STOPWORDS]
    return tokens


def is_source_relevant_to_book(
    src: dict[str, Any],
    *,
    title: str,
    author: str = "",
) -> bool:
    """Vérifie qu'un résultat SearXNG porte réellement sur le livre demandé (anti-hors-sujet)."""
    clean_title = (title or "").strip()
    if not clean_title:
        return True

    haystack = _fold_text(
        f"{src.get('title') or ''} {src.get('url') or ''} {src.get('snippet') or ''} {src.get('content') or ''}"
    )
    if not haystack:
        return False
    haystack_words = set(haystack.split())

    folded_title = _fold_text(clean_title)
    if folded_title and len(folded_title) >= 4 and folded_title in haystack:
        return True

    title_tokens = _significant_tokens(clean_title)
    author_tokens = _significant_tokens(author)
    author_surname = author_tokens[-1] if author_tokens else ""
    author_matched = bool(
        author_surname
        and len(author_surname) >= 3
        and (author_surname in haystack_words or author_surname in haystack)
    )

    if not title_tokens:
        return author_matched or (bool(folded_title) and folded_title in haystack)

    matched_title_tokens = sum(
        1
        for tok in title_tokens
        if tok in haystack_words or (len(tok) >= 5 and tok in haystack)
    )

    if len(title_tokens) == 1:
        tok = title_tokens[0]
        if matched_title_tokens == 1:
            if len(tok) >= 4 or author_matched:
                return True
            return bool(re.search(rf"\b{re.escape(tok)}\b", haystack))
        return False

    if len(title_tokens) == 2:
        # Ex. « Pierre et Jean » -> exige les 2 mots significatifs, ou 1 mot + nom de l'auteur
        if matched_title_tokens >= 2:
            return True
        if matched_title_tokens >= 1 and author_matched:
            return True
        return False

    needed = max(2, math.ceil(len(title_tokens) * 0.6))
    if matched_title_tokens >= needed:
        return True
    if matched_title_tokens >= max(1, needed - 1) and author_matched:
        return True
    return False


def detect_document_format(url: str, content_type: str = "", data: bytes = b"") -> str | None:
    """Identifie un document téléchargeable (`pdf` | `docx` | `doc`) depuis MIME, URL ou magic bytes."""
    ctype = (content_type or "").lower()
    path = (urlsplit(url or "").path or "").lower()

    if data.startswith(b"%PDF-") or "application/pdf" in ctype or path.endswith(".pdf"):
        return "pdf"
    if (
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" in ctype
        or path.endswith(".docx")
    ):
        return "docx"
    if "application/msword" in ctype or path.endswith(".doc"):
        return "doc"
    if data.startswith(b"PK\x03\x04") and ".docx" in (url or "").lower():
        return "docx"
    return None


def classify_book_document_kind(
    *,
    url: str,
    title: str = "",
    snippet: str = "",
    fmt: str | None = None,
) -> str | None:
    """Classe une source documentaire en `full_book_pdf`, `study_sheet_pdf` ou `doc`."""
    detected = fmt or detect_document_format(url)
    if detected is None:
        return None
    if detected in ("docx", "doc"):
        return "doc"

    blob = _fold_text(f"{url} {title} {snippet}")
    if any(hint in blob for hint in _STUDY_SHEET_HINTS):
        return "study_sheet_pdf"
    if any(hint in blob for hint in _FULL_BOOK_HINTS):
        return "full_book_pdf"
    return "study_sheet_pdf"


def _select_pdf_page_indices(total_pages: int) -> list[int]:
    if total_pages <= MAX_PDF_DIRECT_PAGES:
        return list(range(total_pages))
    # Livre entier > 60 pages : échantillonnage début (24 p.) + milieu (16 p.) + fin (20 p.)
    start_idx = list(range(0, 24))
    end_idx = list(range(max(24, total_pages - 20), total_pages))
    mid_lo = 24
    mid_hi = max(mid_lo, total_pages - 20)
    mid_span = mid_hi - mid_lo
    mid_idx: list[int] = []
    if mid_span > 0:
        step = max(1, mid_span // 16)
        mid_idx = list(range(mid_lo, mid_hi, step))[:16]
    return sorted(set(start_idx + mid_idx + end_idx))


def _extract_pdf_text(data: bytes, *, max_chars: int) -> str:
    if not data.startswith(b"%PDF-"):
        return ""
    chunks: list[str] = []
    total = 0
    try:
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(data))
        if getattr(reader, "is_encrypted", False):
            try:
                reader.decrypt("")
            except Exception:
                return ""
        page_count = len(reader.pages)
        indices = _select_pdf_page_indices(page_count)
        for idx in indices:
            try:
                txt = (reader.pages[idx].extract_text() or "").strip()
            except Exception:
                txt = ""
            if not txt:
                continue
            cleaned = " ".join(txt.split())
            if page_count > MAX_PDF_DIRECT_PAGES:
                cleaned = f"[p.{idx + 1}/{page_count}] {cleaned}"
            chunks.append(cleaned)
            total += len(cleaned) + 1
            if total >= max_chars:
                break
    except Exception:
        chunks = []

    if chunks:
        return "\n".join(chunks)[:max_chars].strip()

    # Repli local PDFium si pypdf échoue sur une table xref atypique
    try:
        import pypdfium2 as pdfium

        pdf = pdfium.PdfDocument(data)
        try:
            page_count = len(pdf)
            indices = _select_pdf_page_indices(page_count)
            for idx in indices:
                page = pdf[idx]
                textpage = page.get_textpage()
                txt = (textpage.get_text_range() or "").strip()
                if not txt:
                    continue
                cleaned = " ".join(txt.split())
                chunks.append(cleaned)
                total += len(cleaned) + 1
                if total >= max_chars:
                    break
        finally:
            pdf.close()
    except Exception:
        return ""
    return "\n".join(chunks)[:max_chars].strip()


def _extract_docx_text(data: bytes, *, max_chars: int) -> str:
    if not data.startswith(b"PK\x03\x04"):
        return ""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as zfp:
            infos = zfp.infolist()
            if len(infos) > MAX_DOCX_ZIP_ENTRIES:
                return ""
            if sum(i.file_size for i in infos) > MAX_DOCX_UNCOMPRESSED_BYTES:
                return ""
    except (zipfile.BadZipFile, OSError):
        return ""

    try:
        from docx import Document

        doc = Document(io.BytesIO(data))
        parts: list[str] = []
        total = 0
        for p in doc.paragraphs:
            txt = " ".join((p.text or "").split()).strip()
            if not txt:
                continue
            parts.append(txt)
            total += len(txt) + 1
            if total >= max_chars:
                break
        if total < max_chars:
            for table in doc.tables:
                for row in table.rows:
                    row_txt = " | ".join(" ".join(c.text.split()) for c in row.cells if c.text.strip())
                    if row_txt:
                        parts.append(row_txt)
                        total += len(row_txt) + 1
                        if total >= max_chars:
                            break
                if total >= max_chars:
                    break
        return "\n".join(parts)[:max_chars].strip()
    except Exception:
        return ""


def _extract_legacy_doc_text(data: bytes, *, max_chars: int) -> str:
    """Extraction texte prudente sur un fichier `.doc` binaire (UTF-16LE ou Latin-1 imprimable)."""
    if not data:
        return ""
    # Essai séquences UTF-16LE lisibles (courant dans OLE2 Word)
    utf16_matches = re.findall(rb"(?:[\x20-\x7e\xc0-\xff]\x00){12,}", data[:2_000_000])
    decoded_parts: list[str] = []
    for raw in utf16_matches[:400]:
        try:
            seg = raw.decode("utf-16-le", errors="ignore").strip()
        except Exception:
            continue
        if len(seg) >= 12 and not seg.startswith(("Root Entry", "WordDocument", "Microsoft")):
            decoded_parts.append(" ".join(seg.split()))
    if sum(len(p) for p in decoded_parts) >= 200:
        return "\n".join(decoded_parts)[:max_chars].strip()

    # Repli séquences ASCII/Latin-1 imprimables
    latin_matches = re.findall(rb"[\x20-\x7e\xc0-\xff]{16,}", data[:2_000_000])
    fallback_parts = [
        " ".join(m.decode("latin-1", errors="ignore").split())
        for m in latin_matches[:400]
    ]
    fallback_parts = [p for p in fallback_parts if len(p) >= 16]
    return "\n".join(fallback_parts)[:max_chars].strip()


def extract_book_document_text(
    data: bytes,
    fmt: str,
    *,
    max_chars: int = MAX_DOC_EXTRACTED_CHARS,
) -> str:
    """Extrait localement le texte propre d'un PDF, DOCX ou DOC dans la limite `max_chars`."""
    if not data or len(data) > MAX_DOC_FETCH_BYTES:
        return ""
    if fmt == "pdf":
        return _extract_pdf_text(data, max_chars=max_chars)
    if fmt == "docx":
        return _extract_docx_text(data, max_chars=max_chars)
    if fmt == "doc":
        return _extract_legacy_doc_text(data, max_chars=max_chars)
    return ""
