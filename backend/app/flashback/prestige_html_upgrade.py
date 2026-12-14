"""Mise à niveau pure et idempotente du HTML éditorial « prestige » d'un cours.

Corrige à l'affichage (sans réécrire la base) les défauts des cours déjà compilés :

1. balises inline sûres échappées par l'OCR (`&lt;u&gt;`, `&lt;br&gt;`…) restaurées ;
2. marqueurs `Page N [ANCRE]` rendus comme titres → séparateurs de page ;
3. encadrés réduits à leur étiquette (« exemple : ») → l'encadré absorbe le contenu qui suit ;
4. paragraphes OCR coupés (ligne sans ponctuation finale + suite en minuscule, éventuellement
   séparés par un saut de page) → fusionnés, avec un repère « p. N » en ligne.

Le résultat est toujours re-sanitisé : aucune balise ni attribut hors liste blanche ne peut passer.
"""

from __future__ import annotations

import html
import re

from app.flashback.html_sanitizer import sanitize_styled_course_html
from app.flashback.source_noise import is_admin_noise_line

_SAFE_INLINE_ESCAPED_RE = re.compile(r"&lt;(/?)(u|b|i|em|strong|sup|sub|mark|small)&gt;", re.IGNORECASE)
_ESCAPED_BR_RE = re.compile(r"&lt;br\s*/?&gt;", re.IGNORECASE)
_CODE_ELEMENT_RE = re.compile(r"(<pre\b[^>]*>[\s\S]*?</pre>|<code\b[^>]*>[\s\S]*?</code>)", re.IGNORECASE)

_PAGE_HEADING_RE = re.compile(
    r"<h([2-6])>\s*Page\s+(\d{1,4})\s*"
    r"(?:<span class=\"anchor-badge\" data-anchor=\"([A-Za-z0-9_-]+)\">[^<]*</span>)?"
    r"\s*</h\1>",
    re.IGNORECASE,
)

# Encadré, sous-titre ou paragraphe ne contenant QUE son étiquette (« exemple : », « <strong>PROPRIÉTÉ</strong> », « <h5>DÉFINITION — Atome</h5> »).
_LABEL_ONLY_CALLOUT_RE = re.compile(
    r"<aside class=\"prestige-callout\" data-callout=\"(?P<kind>[a-z]+)\""
    r"(?: data-callout-label=\"[^\"]*\")?><p>(?P<clabel>"
    r"(?:<(?:strong|u|em|b)>)?[^<>]{2,56}(?:</(?:strong|u|em|b)>)?\s*:?\s*)</p></aside>"
)
_LABEL_ONLY_PARAGRAPH_RE = re.compile(
    r"<p>(?P<plabel>(?:<(?:strong|u|em|b)>)?[^<>]{2,56}?(?:</(?:strong|u|em|b)>)?\s*:?\s*)</p>"
)
_LABEL_HEADING_RE = re.compile(
    r"<h(?P<hlvl>[3-6])>(?P<hlabel>(?:<(?:strong|u|em|b)>)?[^<>]{3,68}?(?:</(?:strong|u|em|b)>)?)</h(?P=hlvl)>"
)
_ABSORBABLE_BLOCK_RE = re.compile(
    r"\A\s*(<p>(?:(?!</p>).)*</p>|<ul>(?:(?!</ul>).)*</ul>|<ol>(?:(?!</ol>).)*</ol>"
    r"|<div class=\"math-block\">(?:(?!</div>).)*</div>)",
    re.DOTALL,
)
_PARAGRAPH_RE = re.compile(r"\A\s*(<p>(?:(?!</p>).)*</p>)", re.DOTALL)

_SPLIT_PARAGRAPH_RE = re.compile(
    r"<p>(?P<head>(?:(?!</p>|<p[ >]).)*?)</p>\s*"
    r"(?P<divider><div class=\"prestige-page-divider\" data-page-number=\"(?P<page>\d+)\"[^>]*>"
    r"<span>[^<]*</span></div>\s*)?"
    r"<p>(?P<tail>[a-zà-ÿœæ])",
    re.DOTALL,
)
_TERMINAL_PUNCT = tuple(".!?:;…»\"”)]")
_TAG_RE = re.compile(r"<[^>]+>")

_CALLOUT_LABEL_WORDS: dict[str, str] = {
    "exemple": "example",
    "exemples": "example",
    "application": "example",
    "applications": "example",
    "méthode": "example",
    "methode": "example",
    "astuce": "example",
    "définition": "definition",
    "definition": "definition",
    "définitions": "definition",
    "vocabulaire": "definition",
    "remarque": "warning",
    "remarques": "warning",
    "attention": "warning",
    "important": "warning",
    "piège": "warning",
    "à retenir": "summary",
    "a retenir": "summary",
    "résumé": "summary",
    "resume": "summary",
    "synthèse": "summary",
    "règle": "theorem",
    "regle": "theorem",
    "propriété": "theorem",
    "propriete": "theorem",
    "théorème": "theorem",
    "theoreme": "theorem",
    "formule": "theorem",
}
_MAX_ABSORBED_PARAGRAPHS = 4


def _plain_text(fragment: str) -> str:
    return html.unescape(_TAG_RE.sub("", fragment)).strip()


def _label_kind_and_title(label_html: str) -> tuple[str, str | None] | None:
    raw = _plain_text(label_html).strip().rstrip(":").strip()
    if not raw:
        return None
    parts = re.split(r"\s+[—–-]\s+|\s*:\s*", raw, maxsplit=1)
    head = parts[0].strip()
    kind = _CALLOUT_LABEL_WORDS.get(head.casefold())
    if kind is None and " " in head:
        first_w = head.split(" ", 1)[0].strip()
        kind = _CALLOUT_LABEL_WORDS.get(first_w.casefold())
        if kind is not None and len(raw) <= 64 and " et " not in raw.casefold():
            pretty_first = first_w[:1].upper() + first_w[1:].lower() if first_w.isupper() else first_w
            tail = raw[len(first_w) :].strip(" —–-:")
            if not tail:
                return (kind, pretty_first)
            joiner = " " if tail[:1].islower() else " — "
            return (kind, f"{pretty_first}{joiner}{tail}"[:72])
        return None
    if kind is None:
        return None
    pretty_head = head[:1].upper() + head[1:].lower() if head.isupper() and len(head) > 2 else head
    if len(parts) == 2 and parts[1].strip():
        return (kind, f"{pretty_head} — {parts[1].strip()}"[:72])
    return (kind, pretty_head[:72])


def _label_kind(label_html: str) -> str | None:
    res = _label_kind_and_title(label_html)
    return res[0] if res is not None else None


def restore_safe_inline_tags(fragment: str) -> str:
    parts = _CODE_ELEMENT_RE.split(fragment)
    for idx in range(0, len(parts), 2):
        chunk = _ESCAPED_BR_RE.sub("<br />", parts[idx])
        parts[idx] = _SAFE_INLINE_ESCAPED_RE.sub(
            lambda m: f"<{m.group(1)}{m.group(2).lower()}>",
            chunk,
        )
    return "".join(parts)


def convert_page_headings_to_dividers(fragment: str) -> str:
    def _repl(m: re.Match[str]) -> str:
        page = m.group(2)
        anchor = m.group(3)
        anchor_attr = f' data-anchor-code="{anchor}"' if anchor else ""
        return (
            f'<div class="prestige-page-divider" data-page-number="{page}"{anchor_attr}>'
            f"<span>Page {page}</span></div>"
        )

    return _PAGE_HEADING_RE.sub(_repl, fragment)


def _absorb_following_blocks(rest: str) -> tuple[list[str], str]:
    """Capture le bloc suivant (paragraphe, liste ou formule) puis les paragraphes consécutifs."""
    first = _ABSORBABLE_BLOCK_RE.match(rest)
    if not first:
        return [], rest
    blocks = [first.group(1)]
    rest = rest[first.end() :]
    if blocks[0].startswith("<p>"):
        while len(blocks) < _MAX_ABSORBED_PARAGRAPHS:
            nxt = _PARAGRAPH_RE.match(rest)
            if not nxt or _label_kind(nxt.group(1)[3:-4]) is not None:
                break
            blocks.append(nxt.group(1))
            rest = rest[nxt.end() :]
    return blocks, rest


def merge_label_only_callouts(fragment: str) -> str:
    out: list[str] = []
    cursor = 0
    pattern = re.compile(
        f"{_LABEL_ONLY_CALLOUT_RE.pattern}|{_LABEL_ONLY_PARAGRAPH_RE.pattern}|{_LABEL_HEADING_RE.pattern}"
    )
    while True:
        m = pattern.search(fragment, cursor)
        if not m:
            out.append(fragment[cursor:])
            break
        label_html = (
            m.group("clabel")
            if m.group("kind") is not None
            else (m.group("plabel") if m.group("plabel") is not None else m.group("hlabel"))
        )
        parsed = _label_kind_and_title(label_html or "")
        kind = m.group("kind") or (parsed[0] if parsed is not None else None)
        label_title = parsed[1] if parsed is not None else None
        if m.group("kind") is None and kind is None:
            out.append(fragment[cursor : m.end()])
            cursor = m.end()
            continue
        if m.group("kind") is not None and parsed is None:
            # Encadré court mais doté d'un vrai contenu (ex. « Attention aux accords ») : on n'y touche pas.
            out.append(fragment[cursor : m.end()])
            cursor = m.end()
            continue
        blocks, remaining = _absorb_following_blocks(fragment[m.end() :])
        if not blocks:
            out.append(fragment[cursor : m.end()])
            cursor = m.end()
            continue
        out.append(fragment[cursor : m.start()])
        lbl_attr = f' data-callout-label="{html.escape(label_title, quote=True)}"' if label_title else ""
        out.append(
            f'<aside class="prestige-callout" data-callout="{kind}"{lbl_attr}>{"".join(blocks)}</aside>'
        )
        fragment = remaining
        cursor = 0
    return "".join(out)


def merge_split_paragraphs(fragment: str) -> str:
    def _repl(m: re.Match[str]) -> str:
        head = m.group("head")
        if not _plain_text(head) or _plain_text(head).endswith(_TERMINAL_PUNCT):
            return m.group(0)
        page = m.group("page")
        joiner = (
            f' <span class="prestige-page-inline" data-page-number="{page}">p. {page}</span> '
            if page
            else " "
        )
        return f"<p>{head}{joiner}{m.group('tail')}"

    previous = None
    while previous != fragment:
        previous = fragment
        fragment = _SPLIT_PARAGRAPH_RE.sub(_repl, fragment)
    return fragment


_SIMPLE_PARAGRAPH_RE = re.compile(r"<p>((?:(?!</?p[ >]).){1,200}?)</p>", re.DOTALL)


def remove_admin_header_paragraphs(fragment: str) -> str:
    """Retire les paragraphes d'en-tête administratif (université, faculté, niveau, module…)."""
    return _SIMPLE_PARAGRAPH_RE.sub(
        lambda m: "" if is_admin_noise_line(_plain_text(m.group(1))) else m.group(0), fragment
    )


def upgrade_prestige_course_html(styled_html: str) -> str:
    """Point d'entrée unique : à appeler sur tout HTML prestige avant de l'exposer (idempotent)."""
    if not styled_html or "prestige-course" not in styled_html:
        return styled_html
    upgraded = restore_safe_inline_tags(styled_html)
    upgraded = convert_page_headings_to_dividers(upgraded)
    upgraded = remove_admin_header_paragraphs(upgraded)
    upgraded = merge_label_only_callouts(upgraded)
    upgraded = merge_split_paragraphs(upgraded)
    return sanitize_styled_course_html(upgraded)
