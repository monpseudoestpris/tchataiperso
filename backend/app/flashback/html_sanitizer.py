from __future__ import annotations

import html
from html.parser import HTMLParser
from urllib.parse import urlparse

_ALLOWED_TAGS = frozenset(
    {
        "article",
        "section",
        "div",
        "span",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "p",
        "ul",
        "ol",
        "li",
        "table",
        "thead",
        "tbody",
        "tr",
        "th",
        "td",
        "blockquote",
        "pre",
        "code",
        "strong",
        "em",
        "b",
        "i",
        "u",
        "mark",
        "sup",
        "sub",
        "hr",
        "br",
        "figure",
        "figcaption",
        "details",
        "summary",
        "aside",
        "kbd",
        "dl",
        "dt",
        "dd",
        "a",
        "img",
        "header",
        "nav",
        "footer",
        "time",
        "small",
        "abbr",
    }
)

_VOID_TAGS = frozenset({"br", "hr", "img"})
_DROP_CONTENT_TAGS = frozenset({"script", "style", "iframe", "object", "embed", "svg", "math"})

_GLOBAL_ATTRS = frozenset(
    {
        "class",
        "id",
        "title",
        "lang",
        "dir",
        "data-anchor",
        "data-callout",
        "data-callout-label",
        "data-prestige-v",
        "data-section-id",
        "data-doc-index",
        "data-doc-kind",
        "data-level",
        "data-anchor-code",
        "data-page-number",
        "data-youtube-id",
        "data-youtube-start",
        "data-youtube-title",
        "data-youtube-author",
        "data-youtube-duration",
        "aria-label",
        "role",
    }
)
_TAG_SPECIFIC_ATTRS: dict[str, frozenset[str]] = {
    "a": frozenset({"href", "rel", "target"}),
    "img": frozenset({"src", "alt", "width", "height", "loading"}),
    "th": frozenset({"colspan", "rowspan", "scope"}),
    "td": frozenset({"colspan", "rowspan"}),
}


def _is_safe_url(url_value: str, *, allow_external_https: bool) -> bool:
    stripped = url_value.strip()
    if not stripped:
        return False
    if stripped.startswith("#") or stripped.startswith("/api/"):
        return True
    parsed = urlparse(stripped)
    if allow_external_https and parsed.scheme.lower() == "https" and bool(parsed.netloc):
        return True
    return False


class _SafeCourseHtmlSanitizer(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self._chunks: list[str] = []
        self._open_stack: list[str] = []
        self._drop_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        lower = tag.lower()
        if lower in _DROP_CONTENT_TAGS:
            self._drop_depth += 1
            return
        if self._drop_depth > 0 or lower not in _ALLOWED_TAGS:
            return

        allowed_for_tag = _GLOBAL_ATTRS | _TAG_SPECIFIC_ATTRS.get(lower, frozenset())
        rendered_attrs: list[str] = []
        has_href = False

        for attr_name, attr_val in attrs:
            name_low = attr_name.lower()
            if name_low.startswith("on") or name_low not in allowed_for_tag or attr_val is None:
                continue
            if name_low == "href":
                if not _is_safe_url(attr_val, allow_external_https=True):
                    continue
                has_href = True
            elif name_low == "src":
                # Pour éviter l'exfiltration par image externe (markdown/HTML leak), seules les figures internes /api/ sont autorisées
                if not _is_safe_url(attr_val, allow_external_https=False):
                    continue
            elif name_low in {"colspan", "rowspan", "width", "height"}:
                if not attr_val.isdigit():
                    continue

            escaped_val = html.escape(attr_val, quote=True)
            rendered_attrs.append(f'{name_low}="{escaped_val}"')

        if lower == "a" and has_href:
            rendered_attrs = [a for a in rendered_attrs if not a.startswith("rel=")]
            rendered_attrs.append('rel="noopener noreferrer"')

        attr_suffix = (" " + " ".join(rendered_attrs)) if rendered_attrs else ""
        if lower in _VOID_TAGS:
            self._chunks.append(f"<{lower}{attr_suffix} />")
        else:
            self._chunks.append(f"<{lower}{attr_suffix}>")
            self._open_stack.append(lower)

    def handle_endtag(self, tag: str) -> None:
        lower = tag.lower()
        if lower in _DROP_CONTENT_TAGS:
            if self._drop_depth > 0:
                self._drop_depth -= 1
            return
        if self._drop_depth > 0 or lower in _VOID_TAGS or lower not in _ALLOWED_TAGS:
            return

        if lower in self._open_stack:
            while self._open_stack:
                popped = self._open_stack.pop()
                self._chunks.append(f"</{popped}>")
                if popped == lower:
                    break

    def handle_data(self, data: str) -> None:
        if self._drop_depth == 0:
            self._chunks.append(html.escape(data, quote=False))

    def get_sanitized(self) -> str:
        while self._open_stack:
            self._chunks.append(f"</{self._open_stack.pop()}>")
        return "".join(self._chunks)


def sanitize_styled_course_html(raw_html: str) -> str:
    """Nettoie strictement le HTML éditorial d'un cours (anti-XSS et anti-exfiltration d'images)."""
    if not raw_html:
        return ""
    parser = _SafeCourseHtmlSanitizer()
    parser.feed(raw_html)
    parser.close()
    return parser.get_sanitized()
