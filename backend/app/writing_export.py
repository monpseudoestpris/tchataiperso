"""Exports locaux 100 % hors-ligne du Studio Création Littéraire (`.docx`, `.md`, `.txt`, `.html`).

- Assainissement HTML strict (zéro `<script>`, `on*`, `javascript:`).
- Générateur `.docx` OOXML pur Python (`zipfile` en mémoire, zéro dépendance externe).
- Export `.html` typographique autonome prêt pour impression PDF navigateur sans CDN.
"""

from __future__ import annotations

import html
import io
import re
import zipfile
from typing import Iterable
from xml.sax.saxutils import escape as xml_escape

from .writing_models import WritingChapter, WritingProject

_DANGEROUS_TAG_RE = re.compile(
    r"<\s*(script|style|iframe|object|embed|svg|math|form|input|button|textarea|meta|link|base)[^>]*>.*?<\s*/\s*\1\s*>",
    re.IGNORECASE | re.DOTALL,
)
_SELF_CLOSING_DANGEROUS_RE = re.compile(
    r"<\s*(script|style|iframe|object|embed|svg|meta|link|base|input)\b[^>]*>",
    re.IGNORECASE,
)
_EVENT_ATTR_RE = re.compile(r"\s+on[a-z]+\s*=\s*(?:\"[^\"]*\"|'[^']*'|[^\s>]+)", re.IGNORECASE)
_JS_HREF_RE = re.compile(r"(href|src)\s*=\s*([\"'])\s*(?:javascript|vbscript|data):.*?\2", re.IGNORECASE)
_TAG_SPLIT_RE = re.compile(r"</?(?:p|div|br|h[1-6]|li|blockquote|hr)[^>]*>", re.IGNORECASE)
_ANY_TAG_RE = re.compile(r"<[^>]+>")


def sanitize_writing_html(raw_html: str) -> str:
    """Nettoie le HTML produit par TipTap contre toute injection script/événementielle."""
    cleaned = str(raw_html or "")
    cleaned = _DANGEROUS_TAG_RE.sub("", cleaned)
    cleaned = _SELF_CLOSING_DANGEROUS_RE.sub("", cleaned)
    cleaned = _EVENT_ATTR_RE.sub("", cleaned)
    cleaned = _JS_HREF_RE.sub(r'\1="#"', cleaned)
    return cleaned


def html_to_plain_paragraphs(raw_html: str, fallback_text: str = "") -> list[str]:
    """Extrait des paragraphes texte propres depuis le HTML ou le texte brut."""
    src = str(fallback_text or "").strip()
    if src:
        return [p.strip() for p in re.split(r"\n{2,}|\r\n\r\n", src) if p.strip()]
    chunks = _TAG_SPLIT_RE.split(str(raw_html or ""))
    out: list[str] = []
    for chunk in chunks:
        text = html.unescape(_ANY_TAG_RE.sub("", chunk)).strip()
        if text:
            out.append(text)
    return out


def export_project_markdown(project: WritingProject, chapters: Iterable[WritingChapter]) -> str:
    lines: list[str] = [f"# {project.title}"]
    if project.subtitle:
        lines.append(f"*{project.subtitle}*")
    if project.genre:
        lines.append(f"\n> Genre : {project.genre}")
    if project.synopsis:
        lines.append(f"\n{project.synopsis.strip()}")
    lines.append("\n---\n")
    for idx, ch in enumerate(chapters, start=1):
        lines.append(f"## {ch.title or f'Chapitre {idx}'}\n")
        body = (ch.content_text or "").strip() or "\n\n".join(html_to_plain_paragraphs(ch.content_html))
        lines.append(body)
        lines.append("\n")
    return "\n".join(lines).strip() + "\n"


def export_project_text(project: WritingProject, chapters: Iterable[WritingChapter]) -> str:
    lines: list[str] = [project.title.upper()]
    if project.subtitle:
        lines.append(project.subtitle)
    lines.append("=" * min(60, max(12, len(project.title))))
    lines.append("")
    for idx, ch in enumerate(chapters, start=1):
        lines.append(ch.title or f"Chapitre {idx}")
        lines.append("-" * 32)
        for para in html_to_plain_paragraphs(ch.content_html, ch.content_text):
            lines.append(para)
            lines.append("")
        lines.append("")
    return "\n".join(lines).strip() + "\n"


def export_project_html(project: WritingProject, chapters: Iterable[WritingChapter]) -> str:
    """Génère un document HTML autonome à typographie livresque (impression PDF propre, 0 CDN)."""
    esc_title = html.escape(project.title or "Ouvrage")
    esc_sub = html.escape(project.subtitle or "")
    esc_genre = html.escape(project.genre or "")
    parts: list[str] = [
        "<!DOCTYPE html>",
        '<html lang="fr"><head><meta charset="utf-8">',
        f"<title>{esc_title}</title>",
        "<style>",
        "body{font-family:Georgia,'Times New Roman',serif;max-width:44rem;margin:3rem auto;padding:0 1.5rem;line-height:1.75;color:#1f1c18;background:#fbf9f5;}",
        "h1{font-size:2.2rem;margin-bottom:.3rem;text-align:center;}",
        ".subtitle{text-align:center;font-style:italic;color:#5c5346;margin-bottom:2rem;}",
        ".genre{text-align:center;font-size:.85rem;letter-spacing:.12em;text-transform:uppercase;color:#7a6f61;margin-bottom:2.5rem;}",
        "section.chapter{page-break-before:always;margin-top:3rem;}",
        "section.chapter:first-of-type{page-break-before:auto;}",
        "h2{font-size:1.45rem;border-bottom:1px solid #dfd7c8;padding-bottom:.4rem;margin-bottom:1.4rem;}",
        "p{text-indent:1.5em;margin:.75rem 0;text-align:justify;}",
        "blockquote{border-left:3px solid #c9bba4;padding-left:1rem;font-style:italic;color:#4a4238;margin:1.2rem 0;}",
        "hr{border:none;text-align:center;margin:2rem 0;}",
        "hr::after{content:'* * *';letter-spacing:.6em;color:#8c7f6d;}",
        "@media print{body{background:#fff;margin:0;padding:1.5cm;max-width:none;}}",
        "</style></head><body>",
        f"<h1>{esc_title}</h1>",
    ]
    if esc_sub:
        parts.append(f'<div class="subtitle">{esc_sub}</div>')
    if esc_genre:
        parts.append(f'<div class="genre">{esc_genre}</div>')
    for idx, ch in enumerate(chapters, start=1):
        ch_title = html.escape(ch.title or f"Chapitre {idx}")
        safe_body = sanitize_writing_html(ch.content_html)
        if not safe_body.strip():
            safe_body = "".join(f"<p>{html.escape(p)}</p>" for p in html_to_plain_paragraphs("", ch.content_text))
        parts.append(f'<section class="chapter"><h2>{ch_title}</h2>{safe_body}</section>')
    parts.append("</body></html>")
    return "\n".join(parts)


def export_project_docx(project: WritingProject, chapters: Iterable[WritingChapter]) -> bytes:
    """Construit un fichier `.docx` (OOXML) valide en mémoire sans dépendance externe."""
    body_xml: list[str] = []

    def _p(text: str, style: str | None = None, page_break: bool = False) -> str:
        ppr_parts: list[str] = []
        if style:
            ppr_parts.append(f'<w:pStyle w:val="{style}"/>')
        if page_break:
            ppr_parts.append("<w:pageBreakBefore/>")
        ppr = f"<w:pPr>{''.join(ppr_parts)}</w:pPr>" if ppr_parts else ""
        return f"<w:p>{ppr}<w:r><w:t xml:space=\"preserve\">{xml_escape(text)}</w:t></w:r></w:p>"

    body_xml.append(_p(project.title or "Ouvrage", style="Title"))
    if project.subtitle:
        body_xml.append(_p(project.subtitle, style="Subtitle"))
    if project.synopsis:
        body_xml.append(_p(project.synopsis.strip()))

    for idx, ch in enumerate(chapters, start=1):
        body_xml.append(_p(ch.title or f"Chapitre {idx}", style="Heading1", page_break=(idx > 1)))
        for para in html_to_plain_paragraphs(ch.content_html, ch.content_text):
            body_xml.append(_p(para))

    document_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{''.join(body_xml)}<w:sectPr/></w:body></w:document>"
    )
    content_types_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/word/document.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        '<Override PartName="/word/styles.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
        "</Types>"
    )
    rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
        'Target="word/document.xml"/>'
        "</Relationships>"
    )
    styles_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/>'
        '<w:rPr><w:b/><w:sz w:val="44"/></w:rPr></w:style>'
        '<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/>'
        '<w:rPr><w:i/><w:sz w:val="28"/></w:rPr></w:style>'
        '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/>'
        '<w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>'
        "</w:styles>"
    )

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types_xml)
        zf.writestr("_rels/.rels", rels_xml)
        zf.writestr("word/document.xml", document_xml)
        zf.writestr("word/styles.xml", styles_xml)
    return buf.getvalue()
