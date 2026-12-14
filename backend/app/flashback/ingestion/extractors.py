"""Extracteurs bornés (anti-ZIP bomb / anti-XXE) pour OOXML (.docx, .pptx), articles HTML et IDs YouTube."""

from __future__ import annotations

from dataclasses import dataclass
from html.parser import HTMLParser
import io
import re
from urllib.parse import parse_qs, urlparse
import xml.etree.ElementTree as ET
import zipfile

from app.flashback.ai.contracts import ExtractedFigure

_MAX_OOXML_UNCOMPRESSED_BYTES = 40 * 1024 * 1024
_MAX_OOXML_ENTRIES = 2_000
_YT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")


class DocumentExtractionError(Exception):
    """Fichier corrompu, bombe d'archive ou format incompatible lors de l'extraction."""


@dataclass(frozen=True)
class SectionSlice:
    section_number: int
    locator_kind: str
    markdown: str
    figures: tuple[ExtractedFigure, ...] = ()


def _open_bounded_zip(raw_bytes: bytes) -> zipfile.ZipFile:
    try:
        zf = zipfile.ZipFile(io.BytesIO(raw_bytes))
    except zipfile.BadZipFile as exc:
        raise DocumentExtractionError(
            "Archive OOXML (.docx / .pptx) invalide ou corrompue."
        ) from exc

    infos = zf.infolist()
    if len(infos) > _MAX_OOXML_ENTRIES:
        zf.close()
        raise DocumentExtractionError("Archive OOXML rejetée : trop d'entrées internes.")

    total_uncompressed = sum(max(0, info.file_size) for info in infos)
    if total_uncompressed > _MAX_OOXML_UNCOMPRESSED_BYTES:
        zf.close()
        raise DocumentExtractionError("Archive OOXML rejetée : taille décompressée excessive.")

    return zf


def _read_bounded_member(
    zf: zipfile.ZipFile,
    member_name: str,
    *,
    max_bytes: int = _MAX_OOXML_UNCOMPRESSED_BYTES,
) -> bytes:
    """Lit un membre ZIP par blocs de 64 Ko en bornant la taille réelle décompressée (anti-ZIP bomb)."""
    chunks: list[bytes] = []
    total = 0
    with zf.open(member_name, "r") as stream:
        while True:
            piece = stream.read(64 * 1024)
            if not piece:
                break
            total += len(piece)
            if total > max_bytes:
                raise DocumentExtractionError(
                    "Archive OOXML rejetée : flux décompressé réel dépassant la limite."
                )
            chunks.append(piece)
    return b"".join(chunks)


def _parse_safe_xml(xml_bytes: bytes) -> ET.Element:
    text_sample = xml_bytes[:4096].decode("utf-8", errors="ignore").upper()
    if "<!DOCTYPE" in text_sample or "<!ENTITY" in text_sample:
        raise DocumentExtractionError("Entités DTD/XXE interdites dans le document XML.")
    try:
        return ET.fromstring(xml_bytes)
    except ET.ParseError as exc:
        raise DocumentExtractionError("Structure XML interne illisible.") from exc


def extract_docx_sections(raw_bytes: bytes) -> list[SectionSlice]:
    """Extrait sans perte paragraphes et tableaux d'un fichier Word (.docx)."""
    w_ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    with _open_bounded_zip(raw_bytes) as zf:
        if "word/document.xml" not in zf.namelist():
            raise DocumentExtractionError("Entrée word/document.xml absente du fichier .docx.")
        root = _parse_safe_xml(
            _read_bounded_member(zf, "word/document.xml", max_bytes=_MAX_OOXML_UNCOMPRESSED_BYTES)
        )

    body = root.find(f"{w_ns}body")
    if body is None:
        return [SectionSlice(section_number=1, locator_kind="course_block", markdown="")]

    blocks: list[str] = []
    for child in body:
        if child.tag == f"{w_ns}p":
            texts = [t.text for t in child.iter(f"{w_ns}t") if t.text]
            line = "".join(texts).strip()
            if not line:
                continue
            p_pr = child.find(f"{w_ns}pPr")
            style_el = p_pr.find(f"{w_ns}pStyle") if p_pr is not None else None
            style_val = (
                style_el.attrib.get(f"{w_ns}val", "") if style_el is not None else ""
            ).lower()
            if "heading1" in style_val or "titre1" in style_val:
                blocks.append(f"# {line}")
            elif "heading2" in style_val or "titre2" in style_val:
                blocks.append(f"## {line}")
            else:
                blocks.append(line)
        elif child.tag == f"{w_ns}tbl":
            md_rows: list[str] = []
            for row_idx, tr in enumerate(child.findall(f"{w_ns}tr")):
                cells: list[str] = []
                for tc in tr.findall(f"{w_ns}tc"):
                    cell_txt = " ".join(
                        "".join(t.text for t in p.iter(f"{w_ns}t") if t.text).strip()
                        for p in tc.findall(f"{w_ns}p")
                    ).strip()
                    cells.append(cell_txt.replace("|", "/"))
                if cells:
                    md_rows.append("| " + " | ".join(cells) + " |")
                    if row_idx == 0:
                        md_rows.append("| " + " | ".join("---" for _ in cells) + " |")
            if md_rows:
                blocks.append("\n".join(md_rows))

    sections: list[SectionSlice] = []
    chunk_size = 15
    for idx in range(0, max(1, len(blocks)), chunk_size):
        slice_md = "\n\n".join(blocks[idx : idx + chunk_size]).strip()
        if slice_md or not sections:
            sections.append(
                SectionSlice(
                    section_number=(idx // chunk_size) + 1,
                    locator_kind="course_block",
                    markdown=slice_md,
                )
            )
    return sections


def extract_pptx_sections(raw_bytes: bytes) -> list[SectionSlice]:
    """Extrait chaque diapositive PowerPoint (.pptx) ET ses notes d'orateur éventuelles."""
    a_ns = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
    slide_re = re.compile(r"^ppt/slides/slide(\d+)\.xml$")

    with _open_bounded_zip(raw_bytes) as zf:
        names = set(zf.namelist())
        slide_entries: list[tuple[int, str]] = []
        for name in names:
            m = slide_re.match(name)
            if m:
                slide_entries.append((int(m.group(1)), name))
        slide_entries.sort(key=lambda x: x[0])
        if not slide_entries:
            raise DocumentExtractionError("Aucune diapositive trouvée dans le fichier .pptx.")

        remaining_budget = _MAX_OOXML_UNCOMPRESSED_BYTES
        sections: list[SectionSlice] = []
        for slide_num, slide_path in slide_entries:
            slide_bytes = _read_bounded_member(zf, slide_path, max_bytes=remaining_budget)
            remaining_budget -= len(slide_bytes)
            slide_root = _parse_safe_xml(slide_bytes)
            lines: list[str] = []
            for p_el in slide_root.iter(f"{a_ns}p"):
                runs = [t.text for t in p_el.iter(f"{a_ns}t") if t.text]
                para = "".join(runs).strip()
                if para:
                    lines.append(para)

            notes_path = f"ppt/notesSlides/notesSlide{slide_num}.xml"
            note_lines: list[str] = []
            if notes_path in names:
                notes_bytes = _read_bounded_member(zf, notes_path, max_bytes=remaining_budget)
                remaining_budget -= len(notes_bytes)
                notes_root = _parse_safe_xml(notes_bytes)
                for p_el in notes_root.iter(f"{a_ns}p"):
                    runs = [t.text for t in p_el.iter(f"{a_ns}t") if t.text]
                    para = "".join(runs).strip()
                    if para and not para.isdigit():
                        note_lines.append(para)

            heading = lines[0] if lines else f"Diapositive {slide_num}"
            bullets = "\n".join(f"- {b}" for b in lines[1:])
            md_parts = [f"## Diapositive {slide_num} — {heading}"]
            if bullets:
                md_parts.append(bullets)
            if note_lines:
                md_parts.append("> Notes : " + " ".join(note_lines))

            sections.append(
                SectionSlice(
                    section_number=slide_num,
                    locator_kind="pdf_page",
                    markdown="\n\n".join(md_parts),
                )
            )
        return sections


class _ReadableHtmlExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self._skip_depth = 0
        self.title: str = ""
        self._in_title = False
        self._blocks: list[str] = []
        self._current: list[str] = []
        self._heading_prefix = ""

    def handle_starttag(self, tag: str, _attrs: list[tuple[str, str | None]]) -> None:
        low = tag.lower()
        if low in {"script", "style", "noscript", "nav", "footer", "svg"}:
            self._skip_depth += 1
            return
        if self._skip_depth > 0:
            return
        if low == "title":
            self._in_title = True
        elif low in {"h1", "h2", "h3"}:
            self._flush_block()
            self._heading_prefix = "#" * int(low[1]) + " "
        elif low in {"p", "li", "blockquote", "tr", "section", "article"}:
            self._flush_block()
            if low == "li":
                self._heading_prefix = "- "

    def handle_endtag(self, tag: str) -> None:
        low = tag.lower()
        if low in {"script", "style", "noscript", "nav", "footer", "svg"}:
            if self._skip_depth > 0:
                self._skip_depth -= 1
            return
        if low == "title":
            self._in_title = False
        elif low in {"h1", "h2", "h3", "p", "li", "blockquote", "tr", "section", "article"}:
            self._flush_block()

    def handle_data(self, data: str) -> None:
        if self._skip_depth > 0:
            return
        cleaned = " ".join(data.split())
        if not cleaned:
            return
        if self._in_title and not self.title:
            self.title = cleaned
        else:
            self._current.append(cleaned)

    def _flush_block(self) -> None:
        if self._current:
            joined = " ".join(self._current).strip()
            if joined:
                self._blocks.append(f"{self._heading_prefix}{joined}")
            self._current.clear()
        self._heading_prefix = ""

    def to_markdown(self) -> str:
        self._flush_block()
        return "\n\n".join(self._blocks)


def extract_html_article_sections(
    html_bytes: bytes, *, source_url: str
) -> tuple[str, list[SectionSlice]]:
    decoded = html_bytes.decode("utf-8", errors="replace")
    parser = _ReadableHtmlExtractor()
    parser.feed(decoded)
    parser.close()
    title = parser.title or urlparse(source_url).netloc or "Article Web"
    md = parser.to_markdown().strip() or f"Source importée depuis {source_url}"
    paragraphs = [p for p in md.split("\n\n") if p.strip()]
    sections: list[SectionSlice] = []
    step = 12
    for idx in range(0, max(1, len(paragraphs)), step):
        part = "\n\n".join(paragraphs[idx : idx + step])
        sections.append(
            SectionSlice(
                section_number=(idx // step) + 1,
                locator_kind="course_block",
                markdown=part,
            )
        )
    return title[:200], sections


def parse_youtube_video_id(url: str) -> str:
    parsed = urlparse(url.strip())
    host = (parsed.hostname or "").lower()
    candidate = ""
    if host in {"youtu.be", "www.youtu.be"}:
        candidate = parsed.path.lstrip("/").split("/", 1)[0]
    elif host in {
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
        "music.youtube.com",
        "youtube-nocookie.com",
        "www.youtube-nocookie.com",
    }:
        if parsed.path == "/watch":
            candidate = (parse_qs(parsed.query).get("v") or [""])[0]
        elif parsed.path.startswith(("/embed/", "/shorts/", "/live/", "/v/")):
            parts = [p for p in parsed.path.split("/") if p]
            candidate = parts[1] if len(parts) >= 2 else ""

    if not _YT_ID_RE.match(candidate):
        raise DocumentExtractionError("Identifiant vidéo YouTube invalide ou non reconnu.")
    return candidate
