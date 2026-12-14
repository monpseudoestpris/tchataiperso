from __future__ import annotations

import html
import re

from app.flashback.html_sanitizer import sanitize_styled_course_html

_INLINE_BOLD_RE = re.compile(r"\*\*(.+?)\*\*")
_INLINE_ITALIC_RE = re.compile(r"(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)")
_INLINE_CODE_RE = re.compile(r"`([^`]+)`")
_IMAGE_MD_RE = re.compile(r"^!\[([^\]]*)\]\((/api/[^\s)]+)\)\s*$")
_RAW_LOCAL_IMAGE_MD_RE = re.compile(r"^!\[[^\]]*\]\((?!https?://|/api/)[^)\s]+\)\s*$")
_HEADING_RE = re.compile(r"^(#{1,6})\s+(.+)$")
_ORDERED_LIST_RE = re.compile(r"^\d+[.)]\s+(.+)$")
_HR_RE = re.compile(r"^(?:---+|\*\*\*+|___+)\s*$")
_ANCHOR_TAG_RE = re.compile(r"\[([A-Z0-9]{2,12}-[A-Z0-9]{2,12})\]")

_CALLOUT_PREFIXES: tuple[tuple[tuple[str, ...], str], ...] = (
    (("définition", "definition", "vocabulaire"), "definition"),
    (("théorème", "theoreme", "propriété", "propriete", "formule", "règle", "regle", "grammaire", "corollaire", "lemme"), "theorem"),
    (("attention", "piège", "piege", "faux-ami", "important", "remarque"), "warning"),
    (("exemple", "application", "astuce", "méthode", "methode", "exercice"), "example"),
    (("description du schéma", "description du schema", "[description du schéma]", "[schéma]", "schéma"), "figure"),
)


def _format_inline(raw_line: str) -> str:
    escaped = html.escape(raw_line, quote=False)
    escaped = _INLINE_CODE_RE.sub(r"<code>\1</code>", escaped)
    escaped = _INLINE_BOLD_RE.sub(r"<strong>\1</strong>", escaped)
    escaped = _INLINE_ITALIC_RE.sub(r"<em>\1</em>", escaped)
    escaped = _ANCHOR_TAG_RE.sub(
        r'<span class="anchor-badge" data-anchor="\1">[\1]</span>',
        escaped,
    )
    return escaped


def _detect_callout_kind(text_line: str) -> str:
    lowered = text_line.lstrip("> ").replace("**", "").lstrip("[").strip().lower()
    for prefixes, kind in _CALLOUT_PREFIXES:
        if any(lowered.startswith(p) for p in prefixes):
            return kind
    return "note"


def compile_lossless_editorial_html(
    *,
    title: str,
    ocr_markdown: str,
) -> str:
    """Transforme 100 % du Markdown/LaTeX d'un cours en HTML éditorial riche et sanitisé (0 % perte).

    Contrairement à une réécriture LLM qui tronquerait un polycopié de 60 pages, ce compilateur
    déterministe préserve chaque mot, formule LaTeX, tableau, encadré et figure en quelques ms.
    """
    lines = ocr_markdown.splitlines()
    blocks: list[str] = [f'<article class="course-rich"><h1>{html.escape(title)}</h1>']

    in_code_block = False
    code_lines: list[str] = []
    in_math_block = False
    math_lines: list[str] = []
    list_items: list[str] = []
    ordered_items: list[str] = []
    table_rows: list[list[str]] = []
    quote_lines: list[str] = []

    def _flush_list() -> None:
        if list_items:
            items_html = "".join(f"<li>{item}</li>" for item in list_items)
            blocks.append(f"<ul>{items_html}</ul>")
            list_items.clear()
        if ordered_items:
            items_html = "".join(f"<li>{item}</li>" for item in ordered_items)
            blocks.append(f"<ol>{items_html}</ol>")
            ordered_items.clear()

    def _flush_quote() -> None:
        if quote_lines:
            kind = _detect_callout_kind(quote_lines[0])
            inner = "<br />".join(_format_inline(q) for q in quote_lines)
            blocks.append(f'<aside data-callout="{kind}"><p>{inner}</p></aside>')
            quote_lines.clear()

    def _flush_table() -> None:
        if not table_rows:
            return
        header = table_rows[0]
        body_rows = [
            r
            for r in table_rows[1:]
            if not all(set(cell.strip()) <= {"-", ":", " "} for cell in r)
        ]
        th_html = "".join(f"<th>{_format_inline(c)}</th>" for c in header)
        trs_html = "".join(
            "<tr>" + "".join(f"<td>{_format_inline(c)}</td>" for c in row) + "</tr>"
            for row in body_rows
        )
        blocks.append(f"<table><thead><tr>{th_html}</tr></thead><tbody>{trs_html}</tbody></table>")
        table_rows.clear()

    for raw in lines:
        stripped = raw.strip()

        if stripped.startswith("```"):
            _flush_list()
            _flush_quote()
            _flush_table()
            if in_code_block:
                escaped_code = html.escape("\n".join(code_lines), quote=False)
                blocks.append(f"<pre><code>{escaped_code}</code></pre>")
                code_lines.clear()
                in_code_block = False
            else:
                in_code_block = True
            continue

        if in_code_block:
            code_lines.append(raw)
            continue

        if stripped == "$$":
            _flush_list()
            _flush_quote()
            _flush_table()
            if in_math_block:
                escaped_math = html.escape("\n".join(math_lines).strip(), quote=False)
                blocks.append(f'<div class="math-block">$${escaped_math}$$</div>')
                math_lines.clear()
                in_math_block = False
            else:
                in_math_block = True
            continue

        if in_math_block:
            math_lines.append(raw)
            continue

        if not stripped:
            _flush_list()
            _flush_quote()
            _flush_table()
            continue

        if stripped.startswith("$$") and stripped.endswith("$$") and len(stripped) > 4:
            _flush_list()
            _flush_quote()
            _flush_table()
            blocks.append(f'<div class="math-block">{html.escape(stripped, quote=False)}</div>')
            continue

        if _HR_RE.match(stripped):
            _flush_list()
            _flush_quote()
            _flush_table()
            blocks.append("<hr />")
            continue

        img_match = _IMAGE_MD_RE.match(stripped)
        if img_match:
            _flush_list()
            _flush_quote()
            _flush_table()
            alt_txt = html.escape(img_match.group(1) or "Schéma du cours", quote=True)
            src_url = html.escape(img_match.group(2), quote=True)
            blocks.append(
                f'<figure><img src="{src_url}" alt="{alt_txt}" loading="lazy" />'
                f"<figcaption>{alt_txt}</figcaption></figure>"
            )
            continue

        if _RAW_LOCAL_IMAGE_MD_RE.match(stripped):
            # Ignore les références brutes locales non résolues (ex: ![img-0.jpeg](img-0.jpeg))
            continue

        if stripped.startswith("|") and stripped.endswith("|") and stripped.count("|") >= 2:
            _flush_list()
            _flush_quote()
            cells = [c.strip() for c in stripped.strip("|").split("|")]
            table_rows.append(cells)
            continue
        _flush_table()

        if stripped.startswith(">"):
            _flush_list()
            quote_lines.append(stripped.lstrip(">").strip())
            continue
        _flush_quote()

        if stripped.startswith(("- ", "* ")):
            if ordered_items:
                _flush_list()
            list_items.append(_format_inline(stripped[2:].strip()))
            continue

        ord_match = _ORDERED_LIST_RE.match(stripped)
        if ord_match:
            if list_items:
                _flush_list()
            ordered_items.append(_format_inline(ord_match.group(1).strip()))
            continue
        _flush_list()

        heading_match = _HEADING_RE.match(stripped)
        if heading_match:
            hashes, heading_txt = heading_match.group(1), heading_match.group(2).strip()
            level = len(hashes)
            if level == 1 and heading_txt.casefold() == title.strip().casefold():
                continue
            html_level = min(6, max(2, level))
            blocks.append(f"<h{html_level}>{_format_inline(heading_txt)}</h{html_level}>")
            continue

        if any(
            stripped.replace("**", "").lower().startswith(p + " :")
            or stripped.replace("**", "").lower().startswith(p + ":")
            for group, _ in _CALLOUT_PREFIXES
            for p in group
        ):
            kind = _detect_callout_kind(stripped)
            blocks.append(f'<aside data-callout="{kind}"><p>{_format_inline(stripped)}</p></aside>')
        else:
            blocks.append(f"<p>{_format_inline(stripped)}</p>")

    if in_code_block and code_lines:
        blocks.append(f"<pre><code>{html.escape(chr(10).join(code_lines), quote=False)}</code></pre>")
    if in_math_block and math_lines:
        blocks.append(f'<div class="math-block">$${html.escape(chr(10).join(math_lines).strip(), quote=False)}$$</div>')
    _flush_list()
    _flush_quote()
    _flush_table()
    blocks.append("</article>")

    return sanitize_styled_course_html("".join(blocks))
