from __future__ import annotations

import html
import re
from collections.abc import Sequence
from dataclasses import dataclass

from app.flashback.html_sanitizer import sanitize_styled_course_html
from app.flashback.prestige_html_upgrade import upgrade_prestige_course_html

_INLINE_BOLD_RE = re.compile(r"\*\*(.+?)\*\*")
_INLINE_ITALIC_RE = re.compile(r"(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)")
_INLINE_CODE_RE = re.compile(r"`([^`]+)`")
_IMAGE_MD_RE = re.compile(r"^!\[([^\]]*)\]\((/api/[^\s)]+)\)\s*$")
_RAW_LOCAL_IMAGE_MD_RE = re.compile(r"^!\[[^\]]*\]\((?!https?:\/\/|\/api\/)[^)\s]+\)\s*$")
_HEADING_RE = re.compile(r"^(#{1,6})\s+(.+)$")
_ORDERED_LIST_RE = re.compile(r"^\d+[.)]\s+(.+)$")
_HR_RE = re.compile(r"^(?:---+|\*\*\*+|___+)\s*$")
_ANCHOR_TAG_RE = re.compile(r"\[([A-Z0-9]{2,12}-[A-Z0-9_]{2,12})\]")
_PAGE_MARKER_RE = re.compile(
    r"^(?:#{1,6}\s+Page\s+(\d+)(?:\s*\[([A-Za-z0-9_-]+)\])?|={2,}\s*PAGE\s+(\d+)\s*={2,})\s*$",
    re.IGNORECASE,
)
_PUBLISHER_NOISE_RE = re.compile(
    r"^(?:\*{0,2}\s*(?:kartable|schoolmouv|maxicours|annabac|lesbonsprofs)\s*\*{0,2}"
    r"|\*{0,2}\s*COURS\s*[—–-]\s*[^\n]{2,110}(?:\s*[—–-]\s*\d+\s*/\s*\d+)?\s*\*{0,2})$",
    re.IGNORECASE,
)
_PRESCRIPT_RE = re.compile(r"\\prescript\s*\{([^{}]+)\}\s*\{([^{}]+)\}\s*\{([^{}]+)\}")
_MATH_SPAN_RE = re.compile(
    r"(\$\$[\s\S]*?\$\$|\$[^$\n]+?\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\))"
)
_HTML_ENTITY_IN_MATH_RE = re.compile(
    r"&(?:#x([0-9a-fA-F]{1,6})|#(\d{1,7})|([A-Za-z][A-Za-z0-9]{1,15}));"
)
_HTML_ENTITY_TO_LATEX: dict[str, str] = {
    "infin": r"\infty",
    "le": r"\le",
    "leq": r"\leq",
    "ge": r"\ge",
    "geq": r"\geq",
    "ne": r"\ne",
    "neq": r"\neq",
    "lt": "<",
    "gt": ">",
    "minus": "-",
    "times": r"\times",
    "divide": r"\div",
    "plusmn": r"\pm",
    "middot": r"\cdot",
    "sdot": r"\cdot",
    "asymp": r"\approx",
    "equiv": r"\equiv",
    "rarr": r"\rightarrow",
    "larr": r"\leftarrow",
    "harr": r"\leftrightarrow",
    "rArr": r"\Rightarrow",
    "lArr": r"\Leftarrow",
    "hArr": r"\Leftrightarrow",
    "isin": r"\in",
    "notin": r"\notin",
    "cup": r"\cup",
    "cap": r"\cap",
    "sub": r"\subset",
    "sube": r"\subseteq",
    "empty": r"\emptyset",
    "forall": r"\forall",
    "exist": r"\exists",
    "nabla": r"\nabla",
    "part": r"\partial",
    "sum": r"\sum",
    "prod": r"\prod",
    "int": r"\int",
    "deg": r"^{\circ}",
    "nbsp": " ",
    "thinsp": " ",
    "ensp": " ",
    "emsp": " ",
    "alpha": r"\alpha",
    "beta": r"\beta",
    "gamma": r"\gamma",
    "Gamma": r"\Gamma",
    "delta": r"\delta",
    "Delta": r"\Delta",
    "epsilon": r"\epsilon",
    "zeta": r"\zeta",
    "eta": r"\eta",
    "theta": r"\theta",
    "Theta": r"\Theta",
    "iota": r"\iota",
    "kappa": r"\kappa",
    "lambda": r"\lambda",
    "Lambda": r"\Lambda",
    "mu": r"\mu",
    "nu": r"\nu",
    "xi": r"\xi",
    "Xi": r"\Xi",
    "pi": r"\pi",
    "Pi": r"\Pi",
    "rho": r"\rho",
    "sigma": r"\sigma",
    "Sigma": r"\Sigma",
    "tau": r"\tau",
    "upsilon": r"\upsilon",
    "phi": r"\phi",
    "Phi": r"\Phi",
    "chi": r"\chi",
    "psi": r"\psi",
    "Psi": r"\Psi",
    "omega": r"\omega",
    "Omega": r"\Omega",
}
_UNICODE_TO_LATEX: dict[str, str] = {
    "∞": r"\infty",
    "≤": r"\le",
    "≥": r"\ge",
    "≠": r"\ne",
    "×": r"\times",
    "÷": r"\div",
    "±": r"\pm",
    "−": "-",
    "·": r"\cdot",
    "≈": r"\approx",
    "≡": r"\equiv",
    "→": r"\rightarrow",
    "←": r"\leftarrow",
    "↔": r"\leftrightarrow",
    "⇒": r"\Rightarrow",
    "⇐": r"\Leftarrow",
    "⇔": r"\Leftrightarrow",
    "∈": r"\in",
    "∉": r"\notin",
    "∪": r"\cup",
    "∩": r"\cap",
    "∅": r"\emptyset",
    "∀": r"\forall",
    "∃": r"\exists",
    "\u00a0": " ",
}

_LEVEL_LABELS: dict[str, str] = {
    "debutant": "Débutant",
    "lycee": "Lycée",
    "superieur": "Supérieur / Prépa",
    "avance": "Avancé",
    "expert": "Expert",
    "loisir_decouverte": "Loisir · Découverte",
    "loisir_pratique": "Loisir · Pratique",
    "loisir_perfectionnement": "Loisir · Perfectionnement",
}

_DOC_KIND_LABELS: dict[str, str] = {
    "imported_source": "Cahier de cours",
    "generated_section": "Chapitre du cours",
    "manual_note": "Feuille de cours",
}

_CALLOUT_PREFIXES: tuple[tuple[tuple[str, ...], str, str], ...] = (
    (
        ("définitions", "definitions", "définition", "definition", "vocabulaire", "terminologie"),
        "definition",
        "Définition",
    ),
    (
        (
            "théorèmes",
            "theoremes",
            "théorème",
            "theoreme",
            "propriétés",
            "proprietes",
            "propriété",
            "propriete",
            "formules",
            "formule",
            "règles",
            "regles",
            "règle",
            "regle",
            "loi",
            "grammaire",
            "corollaire",
            "lemme",
            "axiome",
            "postulat",
        ),
        "theorem",
        "Règle à connaître",
    ),
    (
        (
            "pièges classiques",
            "pieges classiques",
            "erreurs fréquentes",
            "erreur fréquente",
            "pièges",
            "pieges",
            "piège",
            "piege",
            "attention",
            "faux-ami",
            "important",
            "remarques",
            "remarque",
            "prudence",
            "vigilance",
        ),
        "warning",
        "Attention !",
    ),
    (
        (
            "cas pratique",
            "savoir-faire",
            "exemples",
            "exemple",
            "applications",
            "application",
            "astuces",
            "astuce",
            "méthodes",
            "methodes",
            "méthode",
            "methode",
            "démarche",
            "demarche",
        ),
        "example",
        "Exemple",
    ),
    (
        (
            "ce qu'il faut retenir",
            "synthèse à retenir",
            "synthese a retenir",
            "points clés",
            "points cles",
            "à retenir",
            "a retenir",
            "synthèse",
            "synthese",
            "résumé",
            "resume",
            "l'essentiel",
            "essentiel",
            "bilan",
            "en bref",
        ),
        "summary",
        "À retenir",
    ),
    (
        (
            "description du schéma",
            "description du schema",
            "[description du schéma]",
            "schéma / figure",
            "schema / figure",
            "[schéma]",
            "schéma",
            "schema",
        ),
        "figure",
        "Schéma",
    ),
    (
        (
            "prérequis indispensables",
            "prerequis indispensables",
            "prérequis",
            "prerequis",
            "pour aller plus loin",
            "rappels",
            "rappel",
            "repères",
            "reperes",
            "note",
        ),
        "note",
        "Note",
    ),
)

_EXERCISE_HEADER_RE = re.compile(
    r"^(?:exercice|question|qcm|entraînement|entrainement|auto-évaluation|auto-evaluation)s?"
    r"(?:\s+\d+|\s+[A-Z])?(?:\s*[:—–-]\s*.*)?$",
    re.IGNORECASE,
)
_SOLUTION_LINE_RE = re.compile(
    r"^(?:#{3,6}\s+|\*\*|__)?\s*(?:corrigé|corrige|correction|réponse|reponse|solution)s?"
    r"\s*(?:\*\*|__)?\s*(?:[:—–-]\s*(.*))?$",
    re.IGNORECASE,
)
_BOLD_OR_UNDERLINED_LINE_RE = re.compile(
    r"^(?:\*\*(?P<b_label>[^*]{2,80})\*\*|__(?P<u_label>[^_]{2,80})__|<u>(?P<h_label>[^<]{2,80})</u>"
    r"|\*(?P<i_label>(?:schéma|schema)[^*]{0,90})\*)"
    r"\s*(?P<sep>[:—–-])?\s*(?P<rest>.*)$",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class PrestigeDocumentBlock:
    doc_id: str
    position: int
    doc_kind: str
    title: str
    markdown_content: str
    source_filename: str | None = None
    mime_type: str | None = None
    objective: str | None = None
    image_url: str | None = None
    model_used: str | None = None
    videos: tuple[dict[str, object], ...] = ()


@dataclass(frozen=True)
class PrestigeCourseMeta:
    title: str
    subtitle: str = ""
    subject_name: str = ""
    theme_title: str = ""
    expertise_level: str = "superieur"
    expertise_detail: str = ""
    course_mode: str = "standard"
    native_language: str = "fr"
    target_language: str | None = None
    learning_objectives: tuple[str, ...] = ()
    estimated_minutes: int | None = None


def _replace_html_entities_in_math(math_text: str) -> str:
    if "&" not in math_text:
        return math_text

    def _sub(match: re.Match[str]) -> str:
        hex_code, dec_code, named = match.group(1), match.group(2), match.group(3)
        replacement: str | None = None
        if named:
            replacement = _HTML_ENTITY_TO_LATEX.get(named)
        else:
            try:
                cp = int(hex_code, 16) if hex_code else int(dec_code or "", 10)
            except ValueError:
                cp = 0
            if 0 < cp <= 0x10FFFF:
                ch = chr(cp)
                replacement = _UNICODE_TO_LATEX.get(ch, r"\&" if ch == "&" else ch)
        if replacement is None:
            return match.group(0)
        end = match.end()
        next_ch = math_text[end] if end < len(math_text) else ""
        if replacement.startswith("\\") and replacement[-1].isalpha() and next_ch.isalpha():
            return f"{replacement} "
        return replacement

    return _HTML_ENTITY_IN_MATH_RE.sub(_sub, math_text)


_BRACKET_INVERTED_MATH_RE = re.compile(r"([\[\]])\$(?!\$)\s*([^$\n]{1,160}?)\s*\$(?!\$)([\[\]])")
_SPACED_MATH_OPEN_RE = re.compile(
    r"(?<!\$)\$(?!\$)[ \t]+((?=[^$\n]*(?:\\(?:[a-zA-Z]+|[{}\[\]()])|[_^=<>]|;\s*-?\d))[^$\n]{1,160}?)[ \t]*\$(?!\$)"
)
_SPACED_MATH_CLOSE_RE = re.compile(
    r"(?<!\$)\$(?!\$)([^$\n]{1,160}?(?:\\(?:[a-zA-Z]+|[{}\[\]()])|[_^=<>]|;\s*-?\d)[^$\n]{0,80}?)[ \t]+\$(?!\$)"
)
_NEWLINE_AFTER_DOLLAR_RE = re.compile(
    r"(?<!\$)\$(?!\$)[ \t]*\r?\n[ \t]*((?=[^\n$]*[\\_^=<>])[^\n$]{1,120}\$)"
)
_SAFE_CODE_LANG_RE = re.compile(r"^[a-z0-9_-]{1,32}$")


def _normalize_katex_macros(raw: str, *, inside_math: bool = False) -> str:
    normalized = _PRESCRIPT_RE.sub(r"{}^{\1}_{\2}\\!\3", raw)
    if not inside_math and "$" in normalized:
        normalized = _NEWLINE_AFTER_DOLLAR_RE.sub(r"$\1", normalized)
        normalized = _BRACKET_INVERTED_MATH_RE.sub(
            lambda m: f"${m.group(1)}{m.group(2).strip()}{m.group(3)}$", normalized
        )
        normalized = _SPACED_MATH_OPEN_RE.sub(lambda m: f"${m.group(1).strip()}$", normalized)
        normalized = _SPACED_MATH_CLOSE_RE.sub(lambda m: f"${m.group(1).strip()}$", normalized)
    if "&" not in normalized:
        return normalized
    if inside_math:
        return _replace_html_entities_in_math(normalized)
    return _MATH_SPAN_RE.sub(lambda m: _replace_html_entities_in_math(m.group(0)), normalized)


def _format_inline(raw_line: str) -> str:
    escaped = html.escape(_normalize_katex_macros(raw_line), quote=False)
    escaped = _INLINE_CODE_RE.sub(r"<code>\1</code>", escaped)
    escaped = _INLINE_BOLD_RE.sub(r"<strong>\1</strong>", escaped)
    escaped = _INLINE_ITALIC_RE.sub(r"<em>\1</em>", escaped)
    escaped = _ANCHOR_TAG_RE.sub(
        r'<span class="anchor-badge" data-anchor="\1">[\1]</span>',
        escaped,
    )
    return escaped


def _prettify_callout_title(raw_title: str, default_label: str) -> str:
    cleaned = re.sub(r"[*_`]+", "", raw_title).strip().strip(":—–- ").strip()
    if not cleaned:
        return default_label
    parts = re.split(r"(\s+[—–-]\s+|\s*:\s*)", cleaned, maxsplit=1)
    head = parts[0].strip()
    if head.isupper() and len(head) > 2:
        head = head[:1].upper() + head[1:].lower()
    if len(parts) == 3:
        tail = parts[2].strip()
        if tail:
            return f"{head} — {tail}"[:78]
    elif " " in cleaned:
        first_word, rest_words = cleaned.split(" ", 1)
        pretty_first = (
            first_word[:1].upper() + first_word[1:].lower()
            if first_word.isupper() and len(first_word) > 2
            else first_word
        )
        tail = rest_words.strip()
        joiner = " " if tail[:1].islower() else " — "
        return f"{pretty_first}{joiner}{tail}"[:78]
    return head[:78]


def _match_callout_prefix(text: str) -> tuple[str, str, str] | None:
    normalized = text.strip().lstrip("[").casefold()
    for prefixes, kind, default_lbl in _CALLOUT_PREFIXES:
        for pref in prefixes:
            if normalized == pref:
                return (kind, default_lbl, pref)
            if normalized.startswith(pref):
                tail = normalized[len(pref) :]
                if tail and (tail[0] in " :—–-]\t(" or tail[:2] in {"s ", "s:", "s—"}):
                    return (kind, default_lbl, pref)
    return None


def _detect_callout_kind(text_line: str) -> tuple[str, str | None]:
    cleaned = text_line.lstrip("> ").replace("**", "").replace("__", "").strip()
    matched = _match_callout_prefix(cleaned)
    if matched is None:
        return ("note", None)
    kind, default_lbl, pref = matched
    short_head = cleaned.split(":", 1)[0].strip() if ":" in cleaned else cleaned
    if len(short_head) <= 68 and not short_head.endswith("."):
        return (kind, _prettify_callout_title(short_head, default_lbl))
    raw_kw = cleaned[: len(pref)]
    return (kind, _prettify_callout_title(raw_kw, default_lbl))


def _detect_semantic_heading(heading_txt: str, level: int) -> tuple[str, str] | None:
    if level < 3:
        return None
    clean_txt = re.sub(r"[*_`]+", "", heading_txt).strip()
    if not clean_txt or len(clean_txt) > 74 or " et " in clean_txt.casefold():
        return None
    if _EXERCISE_HEADER_RE.match(clean_txt):
        return ("exercise", _prettify_callout_title(clean_txt, "Exercice"))
    matched = _match_callout_prefix(clean_txt)
    if matched is None:
        return None
    kind, default_lbl, _ = matched
    return (kind, _prettify_callout_title(clean_txt, default_lbl))


def _detect_standalone_semantic_line(stripped: str) -> tuple[str, str, str] | None:
    m = _BOLD_OR_UNDERLINED_LINE_RE.match(stripped)
    if not m:
        return None
    raw_label = (
        m.group("b_label")
        or m.group("u_label")
        or m.group("h_label")
        or m.group("i_label")
        or ""
    ).strip()
    rest = (m.group("rest") or "").strip()
    has_sep = bool(m.group("sep"))

    if _EXERCISE_HEADER_RE.match(raw_label) and (not rest or has_sep):
        return ("exercise", _prettify_callout_title(raw_label, "Exercice"), rest)

    matched = _match_callout_prefix(raw_label)
    if matched is None:
        return None
    kind, default_lbl, pref = matched

    if rest and not has_sep:
        if len(rest) <= 44 and not rest.endswith((".", "!", "?")):
            combined_title = f"{raw_label} — {rest}"
            return (kind, _prettify_callout_title(combined_title, default_lbl), "")
        return None

    if not rest:
        return (kind, _prettify_callout_title(raw_label, default_lbl), "")

    label_part = raw_label if len(raw_label) <= 64 else raw_label[: len(pref)]
    return (kind, _prettify_callout_title(label_part, default_lbl), rest)


def _strip_repeated_ocr_page_headers(markdown_text: str, *, course_title: str) -> str:
    lines = markdown_text.splitlines()
    out: list[str] = []
    seen_h1 = False
    just_saw_page_marker = 0
    norm_title = re.sub(r"\W+", "", course_title.casefold())

    for line in lines:
        stripped = line.strip()
        if not stripped:
            out.append(line)
            continue
        if _PAGE_MARKER_RE.match(stripped):
            just_saw_page_marker = 3
            out.append(line)
            continue
        if _PUBLISHER_NOISE_RE.match(stripped):
            continue
        if stripped.startswith("# ") and not stripped.startswith("## "):
            h1_txt = stripped[2:].strip()
            norm_h1 = re.sub(r"\W+", "", h1_txt.casefold())
            is_duplicate_banner = seen_h1 and (
                just_saw_page_marker > 0
                or h1_txt.upper().startswith("COURS ")
                or (bool(norm_title) and norm_title in norm_h1)
            )
            seen_h1 = True
            if is_duplicate_banner:
                continue
        if just_saw_page_marker > 0:
            just_saw_page_marker -= 1
        out.append(line)
    return "\n".join(out)


def _collect_semantic_slice(
    lines: Sequence[str],
    start_idx: int,
    *,
    source_kind: str,
    heading_level: int,
) -> tuple[list[str], int] | None:
    collected: list[str] = []
    idx = start_idx
    n = len(lines)
    in_code = False
    in_math = False
    paragraph_groups = 0
    in_paragraph = False
    non_empty_count = 0

    while idx < n:
        raw = lines[idx]
        stripped = raw.strip()

        if stripped.startswith("```"):
            in_code = not in_code
            collected.append(raw)
            non_empty_count += 1
            idx += 1
            continue
        if in_code:
            collected.append(raw)
            if stripped:
                non_empty_count += 1
            idx += 1
            continue

        if stripped == "$$" or stripped == r"\[":
            in_math = not in_math if stripped == "$$" else True
            collected.append(raw)
            non_empty_count += 1
            idx += 1
            continue
        if stripped == r"\]" and in_math:
            in_math = False
            collected.append(raw)
            non_empty_count += 1
            idx += 1
            continue
        if not in_math and (
            (stripped.startswith("$$") and not stripped.endswith("$$"))
            or (stripped.startswith(r"\[") and not stripped.endswith(r"\]"))
        ):
            in_math = True
            collected.append(raw)
            non_empty_count += 1
            idx += 1
            continue
        if in_math:
            collected.append(raw)
            if stripped:
                non_empty_count += 1
            if stripped.endswith("$$") or stripped.endswith(r"\]"):
                in_math = False
            idx += 1
            continue

        if not stripped:
            in_paragraph = False
            if source_kind == "label" and non_empty_count > 0:
                look = idx + 1
                while look < n and not lines[look].strip():
                    look += 1
                if look >= n:
                    break
                nxt = lines[look].strip()
                is_continuation = (
                    nxt.startswith(("- ", "* ", "$$", "|"))
                    or bool(_ORDERED_LIST_RE.match(nxt))
                    or (source_kind == "exercise" and bool(_SOLUTION_LINE_RE.match(nxt)))
                )
                if not is_continuation:
                    break
            collected.append(raw)
            idx += 1
            continue

        if (
            stripped in {":::exercise", ":::solution", ":::"}
            or _HR_RE.match(stripped)
            or _PAGE_MARKER_RE.match(stripped)
        ):
            break

        h_match = _HEADING_RE.match(stripped)
        if h_match:
            nxt_lvl = len(h_match.group(1))
            if source_kind == "exercise" and _SOLUTION_LINE_RE.match(stripped):
                collected.append(raw)
                non_empty_count += 1
                idx += 1
                continue
            if source_kind == "heading" and nxt_lvl > heading_level:
                return None
            break

        if non_empty_count > 0 and _detect_standalone_semantic_line(stripped) is not None:
            break

        is_list_or_special = (
            stripped.startswith(("- ", "* ", ">", "|", "$$", "!["))
            or bool(_ORDERED_LIST_RE.match(stripped))
        )
        if not is_list_or_special:
            if not in_paragraph:
                paragraph_groups += 1
                in_paragraph = True
        else:
            in_paragraph = False

        collected.append(raw)
        non_empty_count += 1
        idx += 1

        max_lines = 18 if source_kind == "exercise" else 13
        if non_empty_count > max_lines or paragraph_groups > (5 if source_kind == "exercise" else 4):
            if source_kind == "heading":
                return None
            break

    if non_empty_count == 0:
        return None
    total_chars = sum(len(x) for x in collected)
    if source_kind == "heading" and total_chars > 1350:
        return None
    return (collected, idx)


def _render_exercise_card_from_lines(badge_label: str, body_lines: Sequence[str]) -> str:
    prompt_lines: list[str] = []
    solution_lines: list[str] = []
    in_solution = False
    for raw in body_lines:
        stripped = raw.strip()
        sol_match = _SOLUTION_LINE_RE.match(stripped)
        if not in_solution and sol_match:
            in_solution = True
            inline_tail = (sol_match.group(1) or "").strip()
            if inline_tail:
                solution_lines.append(inline_tail)
            continue
        if in_solution:
            solution_lines.append(raw)
        else:
            prompt_lines.append(raw)

    prompt_html = "".join(
        _render_markdown_body("\n".join(prompt_lines), section_title="", allow_semantic_cards=False)
    )
    sol_html = "".join(
        _render_markdown_body("\n".join(solution_lines), section_title="", allow_semantic_cards=False)
    )
    safe_badge = html.escape(badge_label or "Exercice d'application")
    return (
        '<div class="prestige-exercise-card">'
        '<div class="prestige-exercise-prompt">'
        f'<span class="prestige-badge">{safe_badge}</span>'
        f"{prompt_html}</div>"
        + (
            '<details class="prestige-exercise"><summary>Voir le corrigé détaillé</summary>'
            f'<div class="prestige-exercise-body">{sol_html}</div></details>'
            if sol_html
            else ""
        )
        + "</div>"
    )


def _render_callout_aside(kind: str, label: str | None, inner_html: str) -> str:
    label_attr = f' data-callout-label="{html.escape(label, quote=True)}"' if label else ""
    return f'<aside class="prestige-callout" data-callout="{kind}"{label_attr}>{inner_html}</aside>'


def _render_markdown_body(
    markdown_text: str,
    *,
    section_title: str,
    allow_semantic_cards: bool = True,
) -> list[str]:
    lines = markdown_text.splitlines()
    blocks: list[str] = []

    in_code_block = False
    code_lang = ""
    code_lines: list[str] = []
    in_math_block = False
    math_lines: list[str] = []
    list_items: list[str] = []
    ordered_items: list[str] = []
    table_rows: list[list[str]] = []
    quote_lines: list[str] = []
    exercise_mode: str | None = None
    exercise_prompt_lines: list[str] = []
    exercise_solution_lines: list[str] = []

    def _flush_list() -> None:
        if list_items:
            blocks.append("<ul>" + "".join(f"<li>{item}</li>" for item in list_items) + "</ul>")
            list_items.clear()
        if ordered_items:
            blocks.append("<ol>" + "".join(f"<li>{item}</li>" for item in ordered_items) + "</ol>")
            ordered_items.clear()

    def _flush_quote() -> None:
        if not quote_lines:
            return
        first_clean = quote_lines[0].replace("**", "").strip().lower()
        if first_clean.startswith(("exercice", "corrigé", "corrige")):
            title_txt = _format_inline(quote_lines[0])
            body_html = "<br />".join(_format_inline(q) for q in quote_lines[1:]) or title_txt
            blocks.append(
                f'<details class="prestige-exercise"><summary>{title_txt}</summary>'
                f'<div class="prestige-exercise-body"><p>{body_html}</p></div></details>'
            )
            quote_lines.clear()
            return
        kind, label = _detect_callout_kind(quote_lines[0])
        body_quotes = list(quote_lines)
        if len(body_quotes) > 1:
            first_plain = re.sub(r"[*_`\[\]:]+", "", body_quotes[0]).strip()
            if len(first_plain) <= 40 and _match_callout_prefix(first_plain) is not None:
                body_quotes = body_quotes[1:]
        inner = "<br />".join(_format_inline(q) for q in body_quotes)
        blocks.append(_render_callout_aside(kind, label, f"<p>{inner}</p>"))
        quote_lines.clear()

    def _is_table_sep_row(cells: Sequence[str]) -> bool:
        return bool(cells) and all(bool(c.strip()) and set(c.strip()) <= {"-", ":", " "} for c in cells)

    def _flush_table() -> None:
        if not table_rows:
            return
        non_sep = [r for r in table_rows if not _is_table_sep_row(r)]
        if not non_sep:
            table_rows.clear()
            return
        header = non_sep[0]
        body_rows = non_sep[1:]
        th_html = "".join(f"<th>{_format_inline(c)}</th>" for c in header)
        trs_html = "".join(
            "<tr>" + "".join(f"<td>{_format_inline(c)}</td>" for c in row) + "</tr>"
            for row in body_rows
        )
        blocks.append(
            f'<div class="prestige-table-wrap"><table><thead><tr>{th_html}</tr></thead>'
            f"<tbody>{trs_html}</tbody></table></div>"
        )
        table_rows.clear()

    def _flush_exercise() -> None:
        nonlocal exercise_mode
        if not exercise_prompt_lines and not exercise_solution_lines:
            exercise_mode = None
            return
        prompt_html = "".join(
            _render_markdown_body(
                "\n".join(exercise_prompt_lines), section_title="", allow_semantic_cards=False
            )
        )
        sol_html = "".join(
            _render_markdown_body(
                "\n".join(exercise_solution_lines), section_title="", allow_semantic_cards=False
            )
        )
        summary_html = (
            "<summary>Voir le corrigé détaillé</summary>"
            if sol_html
            else "<summary>Exercice d'application</summary>"
        )
        blocks.append(
            '<div class="prestige-exercise-card">'
            '<div class="prestige-exercise-prompt">'
            '<span class="prestige-badge">Exercice d\'application</span>'
            f"{prompt_html}</div>"
            + (
                f'<details class="prestige-exercise">{summary_html}'
                f'<div class="prestige-exercise-body">{sol_html}</div></details>'
                if sol_html
                else ""
            )
            + "</div>"
        )
        exercise_prompt_lines.clear()
        exercise_solution_lines.clear()
        exercise_mode = None

    idx = 0
    total = len(lines)
    while idx < total:
        raw = lines[idx]
        stripped = raw.strip()

        if stripped == ":::exercise":
            _flush_list()
            _flush_quote()
            _flush_table()
            exercise_mode = "prompt"
            idx += 1
            continue
        if stripped == ":::solution" and exercise_mode is not None:
            exercise_mode = "solution"
            idx += 1
            continue
        if stripped == ":::" and exercise_mode is not None:
            _flush_exercise()
            idx += 1
            continue
        if exercise_mode == "prompt":
            exercise_prompt_lines.append(raw)
            idx += 1
            continue
        if exercise_mode == "solution":
            exercise_solution_lines.append(raw)
            idx += 1
            continue

        if stripped.startswith("```"):
            _flush_list()
            _flush_quote()
            _flush_table()
            if in_code_block:
                escaped_code = html.escape("\n".join(code_lines), quote=False)
                lang_attr = f' class="language-{code_lang}"' if code_lang else ""
                blocks.append(f"<pre><code{lang_attr}>{escaped_code}</code></pre>")
                code_lines.clear()
                code_lang = ""
                in_code_block = False
            else:
                raw_lang = stripped[3:].strip().split()[0].lower() if stripped[3:].strip() else ""
                code_lang = raw_lang if _SAFE_CODE_LANG_RE.match(raw_lang) else ""
                in_code_block = True
            idx += 1
            continue

        if in_code_block:
            code_lines.append(raw)
            idx += 1
            continue

        if not in_math_block and stripped in {"$$", r"\["}:
            _flush_list()
            _flush_quote()
            _flush_table()
            in_math_block = True
            idx += 1
            continue

        if in_math_block:
            if stripped in {"$$", r"\]"}:
                joined_math = _normalize_katex_macros("\n".join(math_lines).strip(), inside_math=True)
                if joined_math:
                    blocks.append(f'<div class="math-block">$${html.escape(joined_math, quote=False)}$$</div>')
                math_lines.clear()
                in_math_block = False
                idx += 1
                continue
            if stripped.endswith("$$") or stripped.endswith(r"\]"):
                tail_clean = stripped[:-2].rstrip()
                if tail_clean:
                    math_lines.append(tail_clean)
                joined_math = _normalize_katex_macros("\n".join(math_lines).strip(), inside_math=True)
                if joined_math:
                    blocks.append(f'<div class="math-block">$${html.escape(joined_math, quote=False)}$$</div>')
                math_lines.clear()
                in_math_block = False
                idx += 1
                continue
            math_lines.append(raw)
            idx += 1
            continue

        if not stripped:
            _flush_list()
            _flush_quote()
            if table_rows:
                look = idx + 1
                while look < total and not lines[look].strip():
                    look += 1
                next_line = lines[look].strip() if look < total else ""
                if not (next_line.startswith("|") and next_line.count("|") >= 2):
                    _flush_table()
            idx += 1
            continue

        if (stripped.startswith("$$") and stripped.endswith("$$") and len(stripped) > 4) or (
            stripped.startswith(r"\[") and stripped.endswith(r"\]") and len(stripped) > 4
        ):
            _flush_list()
            _flush_quote()
            _flush_table()
            inner_math = _normalize_katex_macros(stripped[2:-2].strip(), inside_math=True)
            blocks.append(f'<div class="math-block">$${html.escape(inner_math, quote=False)}$$</div>')
            idx += 1
            continue

        if (stripped.startswith("$$") and not stripped.endswith("$$")) or (
            stripped.startswith(r"\[") and not stripped.endswith(r"\]")
        ):
            _flush_list()
            _flush_quote()
            _flush_table()
            head_math = stripped[2:].lstrip()
            if head_math:
                math_lines.append(head_math)
            in_math_block = True
            idx += 1
            continue

        if _HR_RE.match(stripped):
            _flush_list()
            _flush_quote()
            _flush_table()
            blocks.append("<hr />")
            idx += 1
            continue

        img_match = _IMAGE_MD_RE.match(stripped)
        if img_match:
            _flush_list()
            _flush_quote()
            _flush_table()
            alt_txt = html.escape(img_match.group(1) or "Illustration pédagogique", quote=True)
            src_url = html.escape(img_match.group(2), quote=True)
            blocks.append(
                f'<figure class="prestige-illustration"><img src="{src_url}" alt="{alt_txt}" loading="lazy" />'
                f"<figcaption>{alt_txt}</figcaption></figure>"
            )
            idx += 1
            continue

        if _RAW_LOCAL_IMAGE_MD_RE.match(stripped):
            idx += 1
            continue

        if stripped.startswith("|") and stripped.count("|") >= 2:
            _flush_list()
            _flush_quote()
            table_rows.append([c.strip() for c in stripped.strip("|").split("|")])
            idx += 1
            continue
        _flush_table()

        if stripped.startswith(">"):
            _flush_list()
            quote_lines.append(stripped.lstrip(">").strip())
            idx += 1
            continue
        _flush_quote()

        if stripped.startswith(("- ", "* ")):
            if ordered_items:
                _flush_list()
            list_items.append(_format_inline(stripped[2:].strip()))
            idx += 1
            continue

        ord_match = _ORDERED_LIST_RE.match(stripped)
        if ord_match:
            if list_items:
                _flush_list()
            ordered_items.append(_format_inline(ord_match.group(1).strip()))
            idx += 1
            continue
        _flush_list()

        page_match = _PAGE_MARKER_RE.match(stripped)
        if page_match:
            page_num = html.escape(page_match.group(1) or page_match.group(3) or "", quote=True)
            anchor_raw = page_match.group(2)
            anchor_attr = (
                f' data-anchor-code="{html.escape(anchor_raw, quote=True)}"'
                if anchor_raw
                else ""
            )
            blocks.append(
                f'<div class="prestige-page-divider" data-page-number="{page_num}"{anchor_attr}>'
                f"<span>Page {page_num}</span></div>"
            )
            idx += 1
            continue

        heading_match = _HEADING_RE.match(stripped)
        if heading_match:
            hashes, heading_txt = heading_match.group(1), heading_match.group(2).strip()
            level = len(hashes)
            if section_title and level <= 2 and heading_txt.casefold() == section_title.strip().casefold():
                idx += 1
                continue
            if allow_semantic_cards:
                sem_heading = _detect_semantic_heading(heading_txt, level)
                if sem_heading is not None:
                    sem_kind, sem_label = sem_heading
                    slice_kind = "exercise" if sem_kind == "exercise" else "heading"
                    collected = _collect_semantic_slice(
                        lines, idx + 1, source_kind=slice_kind, heading_level=level
                    )
                    if collected is not None:
                        sub_lines, next_idx = collected
                        if sem_kind == "exercise":
                            blocks.append(_render_exercise_card_from_lines(sem_label, sub_lines))
                        else:
                            inner_blocks = _render_markdown_body(
                                "\n".join(sub_lines), section_title="", allow_semantic_cards=False
                            )
                            blocks.append(_render_callout_aside(sem_kind, sem_label, "".join(inner_blocks)))
                        idx = next_idx
                        continue
            html_level = min(6, max(3, level + 1))
            blocks.append(f"<h{html_level}>{_format_inline(heading_txt)}</h{html_level}>")
            idx += 1
            continue

        if allow_semantic_cards:
            sem_line = _detect_standalone_semantic_line(stripped)
            if sem_line is not None:
                sem_kind, sem_label, inline_body = sem_line
                slice_kind = "exercise" if sem_kind == "exercise" else "label"
                if inline_body:
                    seed_lines = [inline_body]
                    extra = _collect_semantic_slice(
                        lines, idx + 1, source_kind="label", heading_level=6
                    )
                    next_idx = idx + 1
                    if extra is not None and lines[idx + 1 : extra[1]]:
                        first_non_empty = next((ln.strip() for ln in extra[0] if ln.strip()), "")
                        if first_non_empty.startswith(("- ", "* ", "$$", "|")) or bool(
                            _ORDERED_LIST_RE.match(first_non_empty)
                        ):
                            seed_lines.extend(extra[0])
                            next_idx = extra[1]
                    if sem_kind == "exercise":
                        blocks.append(_render_exercise_card_from_lines(sem_label, seed_lines))
                    else:
                        inner_blocks = _render_markdown_body(
                            "\n".join(seed_lines), section_title="", allow_semantic_cards=False
                        )
                        blocks.append(_render_callout_aside(sem_kind, sem_label, "".join(inner_blocks)))
                    idx = next_idx
                    continue

                collected = _collect_semantic_slice(
                    lines, idx + 1, source_kind=slice_kind, heading_level=6
                )
                if collected is not None:
                    sub_lines, next_idx = collected
                    if sem_kind == "exercise":
                        blocks.append(_render_exercise_card_from_lines(sem_label, sub_lines))
                    else:
                        inner_blocks = _render_markdown_body(
                            "\n".join(sub_lines), section_title="", allow_semantic_cards=False
                        )
                        blocks.append(_render_callout_aside(sem_kind, sem_label, "".join(inner_blocks)))
                    idx = next_idx
                    continue

        if any(
            stripped.replace("**", "").lower().startswith(p + " :")
            or stripped.replace("**", "").lower().startswith(p + ":")
            for group, _, _ in _CALLOUT_PREFIXES
            for p in group
        ):
            kind, label = _detect_callout_kind(stripped)
            blocks.append(_render_callout_aside(kind, label, f"<p>{_format_inline(stripped)}</p>"))
        else:
            blocks.append(f"<p>{_format_inline(stripped)}</p>")
        idx += 1

    if exercise_mode is not None:
        _flush_exercise()
    if in_code_block and code_lines:
        blocks.append(f"<pre><code>{html.escape(chr(10).join(code_lines), quote=False)}</code></pre>")
    if in_math_block and math_lines:
        eof_math = _normalize_katex_macros(chr(10).join(math_lines).strip(), inside_math=True)
        blocks.append(
            f'<div class="math-block">$${html.escape(eof_math, quote=False)}$$</div>'
        )
    _flush_list()
    _flush_quote()
    _flush_table()
    return blocks


def _extract_preamble_objectives(preamble_md: str) -> tuple[tuple[str, ...], str]:
    lines = preamble_md.splitlines()
    extracted: list[str] = []
    kept: list[str] = []
    in_objectives = False

    for raw in lines:
        stripped = raw.strip()
        h_match = _HEADING_RE.match(stripped)
        if h_match:
            h_txt = re.sub(r"[*_`]+", "", h_match.group(2)).strip().casefold()
            if h_txt.startswith(("objectifs pédagogiques", "objectifs pedagogiques", "objectifs du cours")):
                in_objectives = True
                continue
            if in_objectives:
                in_objectives = False
        if in_objectives:
            if stripped.startswith(("- ", "* ")):
                item = stripped[2:].strip()
                if item:
                    extracted.append(item)
                continue
            ord_m = _ORDERED_LIST_RE.match(stripped)
            if ord_m:
                extracted.append(ord_m.group(1).strip())
                continue
            if not stripped:
                continue
            in_objectives = False
        kept.append(raw)

    return (tuple(extracted), "\n".join(kept).strip())


def _split_single_document_into_chapters(
    doc: PrestigeDocumentBlock,
    *,
    course_title: str,
) -> tuple[list[PrestigeDocumentBlock], tuple[str, ...]]:
    cleaned_md = _strip_repeated_ocr_page_headers(doc.markdown_content or "", course_title=course_title)
    lines = cleaned_md.splitlines()
    in_code = False
    h2_indices: list[tuple[int, str]] = []

    for idx, raw in enumerate(lines):
        stripped = raw.strip()
        if stripped.startswith("```"):
            in_code = not in_code
            continue
        if in_code or _PAGE_MARKER_RE.match(stripped):
            continue
        if stripped.startswith("## ") and not stripped.startswith("### "):
            h2_title = re.sub(r"[*_`]+", "", stripped[3:]).strip()
            if h2_title:
                h2_indices.append((idx, h2_title))

    if len(h2_indices) < 2:
        return (
            [
                PrestigeDocumentBlock(
                    doc_id=doc.doc_id,
                    position=doc.position,
                    doc_kind=doc.doc_kind,
                    title=doc.title,
                    markdown_content=cleaned_md,
                    source_filename=doc.source_filename,
                    mime_type=doc.mime_type,
                    objective=doc.objective,
                    image_url=doc.image_url,
                    model_used=doc.model_used,
                    videos=doc.videos,
                )
            ],
            (),
        )

    preamble_lines = lines[: h2_indices[0][0]]
    filtered_preamble: list[str] = []
    skipped_top_h1 = False
    for raw in preamble_lines:
        stripped = raw.strip()
        if not skipped_top_h1 and stripped.startswith("# ") and not stripped.startswith("## "):
            skipped_top_h1 = True
            continue
        filtered_preamble.append(raw)

    extracted_objectives, remaining_preamble = _extract_preamble_objectives(
        "\n".join(filtered_preamble).strip()
    )

    virtual_docs: list[PrestigeDocumentBlock] = []
    prepend_to_first = ""
    if remaining_preamble:
        plain_len = len(re.sub(r"\s+", " ", remaining_preamble).strip())
        if plain_len >= 60:
            intro_title = (
                "Repères & prérequis"
                if "prérequis" in remaining_preamble.casefold()
                else "Introduction"
            )
            virtual_docs.append(
                PrestigeDocumentBlock(
                    doc_id=f"{doc.doc_id}-intro",
                    position=0,
                    doc_kind=doc.doc_kind,
                    title=intro_title,
                    markdown_content=remaining_preamble,
                    source_filename=doc.source_filename,
                    mime_type=doc.mime_type,
                    objective=doc.objective,
                    image_url=doc.image_url,
                    model_used=doc.model_used,
                )
            )
        else:
            prepend_to_first = remaining_preamble + "\n\n"

    for ch_idx, (line_start, ch_title) in enumerate(h2_indices):
        line_end = h2_indices[ch_idx + 1][0] if ch_idx + 1 < len(h2_indices) else len(lines)
        ch_body = "\n".join(lines[line_start + 1 : line_end]).strip()
        if ch_idx == 0 and prepend_to_first:
            ch_body = (prepend_to_first + ch_body).strip()
        pos = len(virtual_docs)
        virtual_docs.append(
            PrestigeDocumentBlock(
                doc_id=f"{doc.doc_id}-ch-{ch_idx + 1}",
                position=pos,
                doc_kind=doc.doc_kind,
                title=ch_title[:200],
                markdown_content=ch_body,
                source_filename=doc.source_filename if pos == 0 else None,
                mime_type=doc.mime_type,
                objective=doc.objective if pos == 0 else None,
                image_url=doc.image_url if pos == 0 else None,
                model_used=doc.model_used,
                videos=doc.videos if pos == 0 else (),
            )
        )

    return (virtual_docs, extracted_objectives)


def _maybe_wrap_thematic_chapter_body(section_title: str, body_blocks: list[str]) -> list[str]:
    if not body_blocks or len(body_blocks) > 12:
        return body_blocks
    joined = "".join(body_blocks)
    if "data-callout=" in joined or "prestige-exercise-card" in joined or len(joined) > 1800:
        return body_blocks
    cleaned_title = re.sub(r"^(?:\d+|[IVX]+)[.)\s-]+", "", section_title.strip()).strip()
    low = cleaned_title.casefold()
    if any(k in low for k in ("piège", "piege", "erreurs fréquentes", "erreur fréquente", "à éviter", "a eviter")):
        return [_render_callout_aside("warning", _prettify_callout_title(cleaned_title, "Attention !"), joined)]
    if any(k in low for k in ("synthèse", "synthese", "à retenir", "a retenir", "résumé", "resume", "l'essentiel")):
        return [_render_callout_aside("summary", _prettify_callout_title(cleaned_title, "À retenir"), joined)]
    return body_blocks


_YT_VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")


def _render_curated_videos_html(videos: Sequence[dict[str, object]]) -> str:
    """Rend 0..N vidéos YouTube vérifiées par transcript sous forme de cartes HTML sanitisables."""
    if not videos:
        return ""
    cards: list[str] = []
    for raw in videos[:3]:
        if not isinstance(raw, dict):
            continue
        vid = str(raw.get("video_id") or "").strip()
        if not _YT_VIDEO_ID_RE.fullmatch(vid):
            continue
        title = str(raw.get("title") or "Vidéo explicative YouTube").strip()[:200]
        author = str(raw.get("author") or "").strip()[:120]
        duration = str(raw.get("duration") or "").strip()[:24]
        point_covered = str(raw.get("point_covered") or "").strip()[:160]
        summary = str(raw.get("summary") or "").strip()[:600]
        raw_moments = raw.get("key_moments")
        moments = [m for m in raw_moments if isinstance(m, dict)] if isinstance(raw_moments, list) else []
        start_sec = 0
        if moments:
            try:
                start_sec = max(0, int(moments[0].get("seconds") or 0))
            except (TypeError, ValueError):
                start_sec = 0
        watch_url = f"https://www.youtube.com/watch?v={vid}"
        if start_sec > 0:
            watch_url = f"{watch_url}&t={start_sec}s"

        meta_parts = [p for p in (author, duration) if p]
        meta_line = (
            f'<p class="prestige-youtube-meta">{" · ".join(html.escape(p) for p in meta_parts)}</p>'
            if meta_parts
            else ""
        )
        point_line = (
            f'<p class="prestige-youtube-meta"><strong>Point illustré :</strong> {html.escape(point_covered)}</p>'
            if point_covered
            else ""
        )
        summary_line = (
            f'<p class="prestige-youtube-summary">{html.escape(summary)}</p>'
            if summary
            else ""
        )
        moments_html = ""
        if moments:
            items: list[str] = []
            for m in moments[:3]:
                try:
                    m_sec = max(0, int(m.get("seconds") or 0))
                except (TypeError, ValueError):
                    continue
                m_ts = str(m.get("timestamp") or f"{m_sec // 60:02d}:{m_sec % 60:02d}")[:12]
                m_lbl = str(m.get("label") or "").strip()[:100]
                if not m_lbl:
                    continue
                m_url = f"https://www.youtube.com/watch?v={vid}&t={m_sec}s"
                items.append(
                    f'<li><a href="{html.escape(m_url, quote=True)}" target="_blank" rel="noopener noreferrer">'
                    f"▶ {html.escape(m_ts)} — {html.escape(m_lbl)}</a></li>"
                )
            if items:
                moments_html = f'<ul class="prestige-youtube-moments">{"".join(items)}</ul>'

        cards.append(
            f'<figure class="prestige-youtube-card" '
            f'data-youtube-id="{html.escape(vid, quote=True)}" '
            f'data-youtube-start="{start_sec}" '
            f'data-youtube-title="{html.escape(title, quote=True)}" '
            f'data-youtube-author="{html.escape(author, quote=True)}" '
            f'data-youtube-duration="{html.escape(duration, quote=True)}">'
            '<span class="prestige-youtube-badge">▶ Vidéo YouTube vérifiée (transcript)</span>'
            f'<h4 class="prestige-youtube-title">{html.escape(title)}</h4>'
            f"{meta_line}"
            f"{point_line}"
            f"{summary_line}"
            f"{moments_html}"
            f'<figcaption><a class="prestige-youtube-watch" href="{html.escape(watch_url, quote=True)}" '
            'target="_blank" rel="noopener noreferrer">Regarder sur YouTube</a></figcaption>'
            "</figure>"
        )
    return "".join(cards)


def compile_prestige_course_html(
    *,
    meta: PrestigeCourseMeta,
    documents: Sequence[PrestigeDocumentBlock],
) -> str:
    """Compile 1..N documents en une page HTML éditoriale « Cahier fun » sanitisée."""
    effective_docs = list(documents)
    auto_objectives: tuple[str, ...] = ()
    if len(effective_docs) == 1:
        effective_docs, auto_objectives = _split_single_document_into_chapters(
            effective_docs[0],
            course_title=meta.title,
        )
    else:
        effective_docs = [
            PrestigeDocumentBlock(
                doc_id=d.doc_id,
                position=d.position,
                doc_kind=d.doc_kind,
                title=d.title,
                markdown_content=_strip_repeated_ocr_page_headers(
                    d.markdown_content or "",
                    course_title=meta.title,
                ),
                source_filename=d.source_filename,
                mime_type=d.mime_type,
                objective=d.objective,
                image_url=d.image_url,
                model_used=d.model_used,
                videos=d.videos,
            )
            for d in effective_docs
        ]

    all_words = sum(len(d.markdown_content.split()) for d in documents)
    minutes = meta.estimated_minutes or max(2, round(all_words / 190))

    level_key = meta.expertise_level if meta.expertise_level in _LEVEL_LABELS else "superieur"
    level_label = _LEVEL_LABELS[level_key]
    if meta.expertise_detail.strip():
        level_label = f"{level_label} · {meta.expertise_detail.strip()}"

    badges: list[str] = []
    if meta.subject_name.strip():
        badges.append(
            f'<span class="prestige-pill prestige-pill-subject">{html.escape(meta.subject_name.strip())}</span>'
        )
    if (
        meta.theme_title.strip()
        and meta.theme_title.strip().casefold() != meta.subject_name.strip().casefold()
    ):
        badges.append(
            f'<span class="prestige-pill">{html.escape(meta.theme_title.strip())}</span>'
        )
    badges.append(f'<span class="prestige-pill prestige-pill-level">{html.escape(level_label)}</span>')
    if meta.course_mode == "language" and meta.target_language:
        badges.append(
            f'<span class="prestige-pill">{html.escape(meta.native_language.upper())} → {html.escape(meta.target_language.upper())}</span>'
        )
    badges.append(f'<span class="prestige-pill">~{minutes} min de lecture</span>')
    part_count = len(effective_docs)
    badges.append(
        f'<span class="prestige-pill">{part_count} {"feuille de cahier" if part_count <= 1 else "chapitres & feuilles"}</span>'
    )

    objectives_html = ""
    raw_objectives = meta.learning_objectives if meta.learning_objectives else auto_objectives
    clean_objectives = [o.strip() for o in raw_objectives if o.strip()]
    if clean_objectives:
        items = "".join(f"<li>{_format_inline(obj)}</li>" for obj in clean_objectives)
        objectives_html = (
            '<aside class="prestige-objectives" data-callout="objectives">'
            "<p><strong>Objectifs pédagogiques</strong></p>"
            f"<ul>{items}</ul>"
            "</aside>"
        )

    subtitle_html = (
        f'<p class="prestige-subtitle">{_format_inline(meta.subtitle.strip())}</p>'
        if meta.subtitle.strip()
        else ""
    )

    hero_html = (
        '<header class="prestige-hero">'
        f'<div class="prestige-meta-row">{"".join(badges)}</div>'
        f"<h1>{html.escape(meta.title.strip() or 'Cours structuré')}</h1>"
        f"{subtitle_html}"
        f"{objectives_html}"
        "</header>"
    )

    toc_html = ""
    if len(effective_docs) > 1 or any(d.doc_kind == "generated_section" for d in effective_docs):
        toc_items: list[str] = []
        for idx, doc in enumerate(effective_docs):
            num = f"{idx + 1:02d}"
            kind_lbl = _DOC_KIND_LABELS.get(doc.doc_kind, "Chapitre")
            toc_items.append(
                f'<li><a href="#doc-{idx + 1}">'
                f'<span class="prestige-toc-num">{num}</span> '
                f'<span class="prestige-toc-title">{html.escape(doc.title)}</span> '
                f'<small class="prestige-toc-kind">{html.escape(kind_lbl)}</small>'
                "</a></li>"
            )
        toc_html = (
            '<nav class="prestige-toc" aria-label="Sommaire du cours">'
            "<p><strong>Sommaire du cahier</strong></p>"
            f'<ol>{"".join(toc_items)}</ol>'
            "</nav>"
        )

    sections_html: list[str] = []
    for idx, doc in enumerate(effective_docs):
        num = f"{idx + 1:02d}"
        kind_lbl = _DOC_KIND_LABELS.get(doc.doc_kind, "Chapitre")
        origin_badge = (
            f"{kind_lbl} · {doc.source_filename}"
            if doc.source_filename
            else kind_lbl
        )
        obj_html = (
            f'<p class="prestige-section-objective"><strong>Cap de la partie :</strong> {_format_inline(doc.objective.strip())}</p>'
            if doc.objective and doc.objective.strip()
            else ""
        )
        img_html = ""
        if doc.image_url and doc.image_url.startswith("/api/"):
            safe_src = html.escape(doc.image_url, quote=True)
            safe_alt = html.escape(f"Illustration — {doc.title}", quote=True)
            img_html = (
                f'<figure class="prestige-illustration">'
                f'<img src="{safe_src}" alt="{safe_alt}" loading="lazy" />'
                f"<figcaption>{safe_alt}</figcaption>"
                "</figure>"
            )
        body_blocks = _render_markdown_body(doc.markdown_content, section_title=doc.title)
        body_blocks = _maybe_wrap_thematic_chapter_body(doc.title, body_blocks)
        videos_html = _render_curated_videos_html(doc.videos)
        sections_html.append(
            f'<section class="prestige-section" id="doc-{idx + 1}" '
            f'data-section-id="{html.escape(doc.doc_id, quote=True)}" '
            f'data-doc-index="{idx}" '
            f'data-doc-kind="{html.escape(doc.doc_kind, quote=True)}">'
            '<header class="prestige-section-header">'
            f'<span class="prestige-section-num">{num}</span>'
            f'<div class="prestige-section-titles">'
            f'<span class="prestige-section-origin">{html.escape(origin_badge)}</span>'
            f"<h2>{html.escape(doc.title)}</h2>"
            "</div>"
            "</header>"
            f"{obj_html}"
            f"{img_html}"
            f'<div class="prestige-section-body">{"".join(body_blocks)}{videos_html}</div>'
            "</section>"
        )

    raw_html = (
        f'<article class="prestige-course" data-prestige-v="2" data-level="{html.escape(level_key, quote=True)}">'
        f"{hero_html}{toc_html}{''.join(sections_html)}</article>"
    )
    return upgrade_prestige_course_html(sanitize_styled_course_html(raw_html))


def build_standalone_html_export(
    *,
    title: str,
    inner_sanitized_html: str,
) -> str:
    """Emballe un cours sanitisé dans une page HTML autonome élégante et imprimable."""
    clean_inner = upgrade_prestige_course_html(sanitize_styled_course_html(inner_sanitized_html))
    escaped_title = html.escape(title.strip() or "Cours Flashback")
    # Même langage visuel « cahier fun » que la vue in-app (PrestigeCourseHtmlView.module.css),
    # en CSS autonome : polices de repli système, SVG en data-URI (compatibles avec la CSP d'export).
    css = """
    :root {
      color-scheme: light;
      --bg: #fff8f1;
      --panel: #fff1e4;
      --paper: #fffdf9;
      --paper-rule: rgba(99, 102, 241, 0.14);
      --paper-margin: rgba(244, 63, 94, 0.34);
      --ink: #1f1534;
      --ink-muted: #5e5275;
      --accent: #6d28d9;
      --border: rgba(109, 40, 217, 0.18);
      --display: "Fredoka", "Nunito", "Trebuchet MS", system-ui, sans-serif;
      --script: "Caveat", "Segoe Print", "Bradley Hand", "Comic Sans MS", cursive;
      --hand: "Patrick Hand", "Comic Neue", "Segoe Print", "Comic Sans MS", cursive;
      --graph: rgba(59, 130, 246, 0.13);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 3rem 1.5rem 5rem;
      background: var(--bg);
      color: var(--ink);
      font-family: "Inter", "Avenir Next", "Segoe UI", system-ui, sans-serif;
      font-size: 1.03rem;
      line-height: 1.78;
    }
    .prestige-course { max-width: min(1040px, 100%); margin: 0 auto; }
    .prestige-hero {
      position: relative;
      padding: 2rem 2.2rem;
      margin-bottom: 2.4rem;
      border-radius: 26px;
      border: 2px solid var(--border);
      background: radial-gradient(circle at 92% 18%, rgba(251,146,60,.18) 0 70px, transparent 71px), var(--panel);
    }
    .prestige-hero h1 {
      display: inline;
      font-family: var(--display);
      font-size: clamp(1.9rem, 3.4vw, 2.6rem);
      font-weight: 700;
      line-height: 1.25;
      background: linear-gradient(transparent 64%, rgba(251,191,36,.45) 64%, rgba(251,191,36,.45) 90%, transparent 90%);
    }
    .prestige-subtitle { font-family: var(--script); font-size: 1.45rem; color: var(--ink-muted); margin: .9rem 0 1.2rem; }
    .prestige-meta-row { display: flex; flex-wrap: wrap; gap: .5rem; margin-bottom: 1rem; }
    .prestige-pill {
      display: inline-block; padding: .22rem .75rem; border-radius: 999px;
      background: #e9e2ff; color: #2e1065; font-family: var(--display); font-size: .8rem; font-weight: 600;
      box-shadow: 0 2px 0 rgba(29,26,51,.12); transform: rotate(-1.2deg);
    }
    .prestige-pill:nth-child(2n) { transform: rotate(1.3deg); }
    .prestige-pill:nth-child(5n+2) { background: #ffe7a8; color: #4a3300; }
    .prestige-pill:nth-child(5n+3) { background: #c8f3dc; color: #0a3a22; }
    .prestige-pill:nth-child(5n+4) { background: #ffd5e1; color: #5a0d27; }
    .prestige-objectives { margin-top: 1.2rem; padding: 1rem 1.3rem; border-radius: 18px; border: 2px dashed #34d399; background: #c8f3dc; color: #0a3a22; }
    .prestige-objectives strong { font-family: var(--script); font-size: 1.5rem; }
    .prestige-objectives ul { list-style: none; padding: 0; }
    .prestige-objectives li::before { content: "\\2713  "; color: #7c3aed; font-weight: 700; }
    .prestige-toc { padding: 1.2rem 1.4rem; border-radius: 20px; background: var(--panel); border: 2px solid var(--border); margin-bottom: 2.4rem; }
    .prestige-toc p strong { font-family: var(--script); font-size: 1.5rem; color: var(--accent); }
    .prestige-toc ol { list-style: none; padding: 0; display: grid; gap: .45rem; }
    .prestige-toc a { color: inherit; text-decoration: none; }
    .prestige-toc a:hover { color: var(--accent); }
    .prestige-toc-num { font-family: var(--display); font-weight: 700; color: var(--accent); margin-right: .4rem; }
    .prestige-section {
      --sec: #7c3aed; --sec-soft: rgba(124,58,237,.22);
      position: relative; padding: 1.65rem 1.85rem 2rem 3.2rem; margin-bottom: 2.2rem;
      border-radius: 18px; border: 1.5px solid var(--border);
      background:
        linear-gradient(90deg, transparent 2.25rem, var(--paper-margin) 2.25rem, var(--paper-margin) calc(2.25rem + 1.5px), transparent calc(2.25rem + 1.5px)),
        repeating-linear-gradient(180deg, transparent 0, transparent calc(1.82em - 1px), var(--paper-rule) calc(1.82em - 1px), var(--paper-rule) 1.82em),
        var(--paper);
      box-shadow: 0 12px 28px -18px rgba(29,26,51,.28);
    }
    .prestige-section:nth-of-type(4n+2) { --sec: #c2410c; --sec-soft: rgba(249,115,22,.24); }
    .prestige-section:nth-of-type(4n+3) { --sec: #047857; --sec-soft: rgba(16,185,129,.24); }
    .prestige-section:nth-of-type(4n+4) { --sec: #be185d; --sec-soft: rgba(236,72,153,.22); }
    .prestige-section-header { display: flex; gap: 1rem; align-items: center; margin-bottom: 1.2rem; }
    .prestige-section-num {
      display: inline-flex; align-items: center; justify-content: center; width: 3rem; height: 3rem; flex-shrink: 0;
      border-radius: 58% 42% 55% 45% / 45% 55% 45% 55%; background: var(--sec); color: #fff;
      font-family: var(--display); font-weight: 700; font-size: 1.15rem; transform: rotate(-6deg);
    }
    .prestige-section-origin { display: block; font-family: var(--script); font-size: 1.05rem; color: var(--ink-muted); }
    .prestige-section h2 {
      display: inline; margin: 0; font-family: var(--display); font-size: 1.6rem; font-weight: 650; line-height: 1.3;
      background: linear-gradient(transparent 60%, var(--sec-soft) 60%, var(--sec-soft) 92%, transparent 92%);
    }
    .prestige-section h3 { font-family: var(--display); color: var(--sec); font-size: 1.28rem; margin: 2rem 0 .7rem; }
    .prestige-section h4, .prestige-section h5 { font-family: var(--display); margin: 1.5rem 0 .4rem; }
    .prestige-section p, .prestige-section ul, .prestige-section ol { max-width: 78ch; }
    .prestige-section-body ul > li::marker { content: "\\2726  "; color: var(--sec); }
    .prestige-section-body blockquote {
      position: relative; margin: 1.8rem .4rem; padding: 1.2rem 1.35rem 1.1rem; border-radius: 4px;
      background: #fff2a1; color: #3a2f00; font-family: var(--hand); font-size: 1.08em;
      box-shadow: 0 10px 22px -12px rgba(29,26,51,.4); transform: rotate(.5deg);
    }
    .prestige-section-body blockquote::after {
      content: ""; position: absolute; top: -.75rem; left: 50%; width: 7rem; height: 1.45rem; margin-left: -3.5rem;
      background: rgba(255,255,255,.58); transform: rotate(-2.5deg);
    }
    .prestige-section-body > .math-block {
      position: relative; margin: 1.8rem 0; padding: 1.25rem 1.5rem; border-radius: 10px;
      border: .55rem solid #9b6b3c; background: radial-gradient(120% 90% at 30% 20%, rgba(255,255,255,.07), transparent 60%), #24382d;
      color: #f5f2e8; font-family: var(--hand); font-size: 1.12em; text-align: center;
      box-shadow: inset 0 6px 18px rgba(0,0,0,.35), 0 12px 24px -14px rgba(29,26,51,.5);
    }
    .prestige-section-body > .math-block::after {
      content: ""; position: absolute; right: 1.2rem; bottom: -.48rem; width: 2.3rem; height: .42rem;
      border-radius: 3px; background: linear-gradient(90deg, #fff 0 70%, #ffb8cb 70%); transform: rotate(-4deg);
    }
    u { text-decoration: underline wavy #f97316; text-underline-offset: .22em; }
    mark { background: rgba(253,224,71,.75); color: #2b2100; padding: 0 .25em; border-radius: .3em; }
    aside[data-callout] {
      position: relative; margin: 1.9rem .4rem 1.6rem; padding: 1.3rem 1.4rem 1.1rem; border-radius: 4px;
      background: #fffdf7; color: #1d1a33; box-shadow: 0 10px 22px -12px rgba(29,26,51,.45);
    }
    aside[data-callout] * { color: inherit; }
    aside[data-callout]::before { display: block; font-family: var(--script); font-size: 1.5rem; font-weight: 700; line-height: 1.05; margin-bottom: .3rem; }
    aside[data-callout="example"] { background: #fff2a1; color: #3a2f00; font-family: var(--hand); transform: rotate(.6deg); }
    aside[data-callout="example"]::before { content: "Exemple"; color: #b45309; }
    aside[data-callout="example"]::after {
      content: ""; position: absolute; top: -.8rem; left: 50%; width: 7.5rem; height: 1.6rem; margin-left: -3.75rem;
      background: rgba(255,255,255,.6); transform: rotate(-3deg);
    }
    aside[data-callout="warning"] { background: #ffd5e1; color: #5a0d27; font-family: var(--hand); transform: rotate(-.7deg); }
    aside[data-callout="warning"]::before { content: "Attention !"; color: #be123c; }
    aside[data-callout="warning"]::after {
      content: ""; position: absolute; top: -.9rem; left: 50%; width: 2rem; height: 2rem; margin-left: -1rem;
      background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Cpath d='M16 18 L17 28' stroke='%23777' stroke-width='2'/%3E%3Ccircle cx='16' cy='12' r='9' fill='%23e5484d'/%3E%3Ccircle cx='12.8' cy='8.8' r='3' fill='%23ff9fa6'/%3E%3C/svg%3E") center / contain no-repeat;
    }
    aside[data-callout="summary"] { background: #c8f3dc; color: #0a3a22; font-family: var(--hand); transform: rotate(-.4deg); }
    aside[data-callout="summary"]::before { content: "\\2605  À retenir"; color: #047857; }
    aside[data-callout="definition"] {
      padding-left: 2.6rem; border-top: .55rem solid #60a5fa;
      background:
        linear-gradient(90deg, transparent 1.9rem, #ff8f8f 1.9rem, #ff8f8f calc(1.9rem + 2px), transparent calc(1.9rem + 2px)),
        repeating-linear-gradient(180deg, transparent 0, transparent calc(1.6em - 1px), #cfe0ff calc(1.6em - 1px), #cfe0ff 1.6em),
        #fffdf7;
    }
    aside[data-callout="definition"]::before { content: "Définition"; color: #1d4ed8; }
    aside[data-callout="theorem"] {
      margin: 2rem 0; padding: 1.5rem 1.7rem; border-radius: 10px; border: .75rem solid #9b6b3c;
      background: radial-gradient(120% 90% at 30% 20%, rgba(255,255,255,.07), transparent 60%), #24382d;
      color: #f5f2e8; font-family: var(--hand); font-size: 1.1em; box-shadow: inset 0 8px 24px rgba(0,0,0,.35);
    }
    aside[data-callout="theorem"]::before { content: "Règle à connaître"; color: #ffe58a; }
    aside[data-callout="theorem"] strong { color: #ffe58a; }
    aside[data-callout="theorem"] em { color: #ffb8cb; }
    aside[data-callout="note"], aside[data-callout="figure"] {
      background: linear-gradient(var(--graph) 1px, transparent 1px) 0 0 / 1.2rem 1.2rem,
        linear-gradient(90deg, var(--graph) 1px, transparent 1px) 0 0 / 1.2rem 1.2rem, #fdfeff;
    }
    aside[data-callout="note"]::before { content: "Note"; color: #6d28d9; }
    aside[data-callout="figure"]::before { content: "Schéma"; color: #6d28d9; }
    aside[data-callout][data-callout-label]::before { content: attr(data-callout-label); }
    aside[data-callout="summary"][data-callout-label]::before { content: "\\2605  " attr(data-callout-label); }
    .prestige-exercise-card {
      margin: 1.8rem 0; padding: 1.3rem 1.5rem; border-radius: 10px; border: 1.5px solid rgba(59,130,246,.25); color: #1d1a33;
      background: linear-gradient(var(--graph) 1px, transparent 1px) 0 0 / 1.25rem 1.25rem,
        linear-gradient(90deg, var(--graph) 1px, transparent 1px) 0 0 / 1.25rem 1.25rem, #fdfeff;
    }
    .prestige-badge { display: inline-block; padding: .2rem .8rem; border-radius: 999px; background: #ffd34d; color: #3a2f00; font-family: var(--display); font-weight: 650; transform: rotate(-2deg); }
    details.prestige-exercise summary {
      cursor: pointer; display: inline-block; margin-top: .8rem; padding: .45rem 1rem; border-radius: 999px;
      border: 2px solid #6d28d9; background: #fff; color: #4c1d95; font-family: var(--display); font-weight: 600; box-shadow: 0 3px 0 #6d28d9;
    }
    .prestige-table-wrap { overflow-x: auto; margin: 1.5rem 0; border-radius: 18px; border: 2px solid #1d1a33; background: #fff; }
    table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
    th, td { border-bottom: 1.5px dashed rgba(29,26,51,.14); padding: .75rem 1rem; text-align: left; vertical-align: top; }
    th:first-child, td:first-child { min-width: 145px; }
    th { background: #6d28d9; color: #fff; font-family: var(--display); font-weight: 600; }
    th:empty { padding: .3rem 0; }
    tbody td:first-child { font-family: var(--display); font-weight: 600; color: #4c1d95; }
    tbody tr:nth-child(4n+1) td { background: #fffbea; }
    tbody tr:nth-child(4n+2) td { background: #f4efff; }
    tbody tr:nth-child(4n+3) td { background: #ecfbf3; }
    tbody tr:nth-child(4n+4) td { background: #fff0f4; }
    tbody tr:last-child td { border-bottom: none; }
    pre { padding: 1rem 1.2rem; border-radius: 16px; background: #1d1a33; color: #f3efff; overflow-x: auto; }
    figure { margin: 1.8rem auto; padding: .8rem .8rem 1rem; max-width: 640px; background: #fff; text-align: center; transform: rotate(-.8deg); box-shadow: 0 14px 28px -16px rgba(29,26,51,.55); }
    figure img { max-width: 100%; height: auto; }
    figcaption { font-family: var(--script); font-size: 1.2rem; color: #3b2f63; }
    .prestige-youtube-card { margin: 1.6rem 0; padding: 1.1rem 1.25rem; max-width: none; text-align: left; transform: none; border-radius: 18px; border: 2px solid #dc2626; background: linear-gradient(135deg, #fff5f5 0%, #fff 100%); box-shadow: 0 8px 20px -14px rgba(220,38,38,.45); }
    .prestige-youtube-badge { display: inline-block; padding: .18rem .65rem; border-radius: 999px; background: #dc2626; color: #fff; font-size: .78rem; font-weight: 700; margin-bottom: .45rem; }
    .prestige-youtube-title { margin: .2rem 0 .35rem; font-size: 1.05rem; font-weight: 700; color: #1d1a33; }
    .prestige-youtube-meta { font-size: .85rem; color: #5b5478; margin: 0 0 .55rem; }
    .prestige-youtube-summary { margin: 0 0 .7rem; line-height: 1.55; }
    .prestige-youtube-moments { display: flex; flex-wrap: wrap; gap: .45rem; list-style: none; padding: 0; margin: .5rem 0 .7rem; }
    .prestige-youtube-moments a, .prestige-youtube-watch { display: inline-block; padding: .28rem .65rem; border-radius: 999px; border: 1.5px solid #dc2626; background: #fff; color: #b91c1c; font-size: .84rem; font-weight: 600; text-decoration: none; }
    .prestige-youtube-watch { background: #dc2626; color: #fff; }
    .prestige-page-divider { display: flex; align-items: center; gap: .6rem; margin: 2rem 0 1rem; font-family: var(--script); font-size: 1.15rem; color: var(--ink-muted); }
    .prestige-page-divider::before { content: "\\2702"; color: #7c3aed; }
    .prestige-page-divider::after { content: ""; flex: 1; border-top: 2px dashed var(--border); }
    .prestige-page-inline { display: inline-block; padding: 0 .4rem; border-radius: 999px; border: 1.5px dashed var(--border); font-family: var(--script); color: var(--ink-muted); }
    .anchor-badge { font-size: .74em; color: var(--accent); }
    @media print {
      body { padding: 0; background: #fff; }
      aside[data-callout], figure, .prestige-pill, .prestige-section-num { transform: none; }
      .prestige-hero, .prestige-toc, aside, .prestige-exercise-card { break-inside: avoid-page; }
    }
    """
    return (
        "<!DOCTYPE html>\n"
        '<html lang="fr">\n'
        "<head>\n"
        '<meta charset="utf-8" />\n'
        '<meta name="viewport" content="width=device-width, initial-scale=1" />\n'
        f"<title>{escaped_title}</title>\n"
        f"<style>{css}</style>\n"
        "</head>\n"
        f"<body>\n{clean_inner}\n</body>\n"
        "</html>\n"
    )
