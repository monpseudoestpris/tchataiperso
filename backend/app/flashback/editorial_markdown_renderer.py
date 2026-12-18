"""Moteur de rendu Markdown → blocs HTML « Cahier fun » (extrait de `editorial_prestige.py`, B-D3-2).

Transforme le Markdown OCR/cours en blocs HTML structurés (encadrés sémantiques, exercices
dépliables `:::exercise`/`:::solution`, blocs LaTeX `$$`, tableaux, citations, schémas `clair-*`)
tout en préservant strictement la sanitisation HTML et les marqueurs de page.
"""

from __future__ import annotations

from collections.abc import Sequence
import html
import re


def render_markdown_body(
    markdown_text: str,
    *,
    section_title: str,
    allow_semantic_cards: bool = True,
) -> list[str]:
    """Convertit un corps Markdown de cours en liste de blocs HTML prêts pour le rendu Cahier fun."""
    from . import editorial_prestige as _ep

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
            title_txt = _ep._format_inline(quote_lines[0])
            body_html = "<br />".join(_ep._format_inline(q) for q in quote_lines[1:]) or title_txt
            blocks.append(
                f'<details class="prestige-exercise"><summary>{title_txt}</summary>'
                f'<div class="prestige-exercise-body"><p>{body_html}</p></div></details>'
            )
            quote_lines.clear()
            return
        kind, label = _ep._detect_callout_kind(quote_lines[0])
        body_quotes = list(quote_lines)
        if len(body_quotes) > 1:
            first_plain = re.sub(r"[*_`\[\]:]+", "", body_quotes[0]).strip()
            if len(first_plain) <= 40 and _ep._match_callout_prefix(first_plain) is not None:
                body_quotes = body_quotes[1:]
        inner = "<br />".join(_ep._format_inline(q) for q in body_quotes)
        blocks.append(_ep._render_callout_aside(kind, label, f"<p>{inner}</p>"))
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
        th_html = "".join(f"<th>{_ep._format_inline(c)}</th>" for c in header)
        trs_html = "".join(
            "<tr>" + "".join(f"<td>{_ep._format_inline(c)}</td>" for c in row) + "</tr>"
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
            render_markdown_body(
                "\n".join(exercise_prompt_lines), section_title="", allow_semantic_cards=False
            )
        )
        sol_html = "".join(
            render_markdown_body(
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
                code_lang = raw_lang if _ep._SAFE_CODE_LANG_RE.match(raw_lang) else ""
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
                joined_math = _ep._normalize_katex_macros("\n".join(math_lines).strip(), inside_math=True)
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
                joined_math = _ep._normalize_katex_macros("\n".join(math_lines).strip(), inside_math=True)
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
            inner_math = _ep._normalize_katex_macros(stripped[2:-2].strip(), inside_math=True)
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

        if _ep._HR_RE.match(stripped):
            _flush_list()
            _flush_quote()
            _flush_table()
            blocks.append("<hr />")
            idx += 1
            continue

        img_match = _ep._IMAGE_MD_RE.match(stripped)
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

        if _ep._RAW_LOCAL_IMAGE_MD_RE.match(stripped):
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
            list_items.append(_ep._format_inline(stripped[2:].strip()))
            idx += 1
            continue

        ord_match = _ep._ORDERED_LIST_RE.match(stripped)
        if ord_match:
            if list_items:
                _flush_list()
            ordered_items.append(_ep._format_inline(ord_match.group(1).strip()))
            idx += 1
            continue
        _flush_list()

        page_match = _ep._PAGE_MARKER_RE.match(stripped)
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

        heading_match = _ep._HEADING_RE.match(stripped)
        if heading_match:
            hashes, heading_txt = heading_match.group(1), heading_match.group(2).strip()
            level = len(hashes)
            if section_title and level <= 2 and heading_txt.casefold() == section_title.strip().casefold():
                idx += 1
                continue
            if allow_semantic_cards:
                sem_heading = _ep._detect_semantic_heading(heading_txt, level)
                if sem_heading is not None:
                    sem_kind, sem_label = sem_heading
                    slice_kind = "exercise" if sem_kind == "exercise" else "heading"
                    collected = _ep._collect_semantic_slice(
                        lines, idx + 1, source_kind=slice_kind, heading_level=level
                    )
                    if collected is not None:
                        sub_lines, next_idx = collected
                        if sem_kind == "exercise":
                            blocks.append(_ep._render_exercise_card_from_lines(sem_label, sub_lines))
                        else:
                            inner_blocks = render_markdown_body(
                                "\n".join(sub_lines), section_title="", allow_semantic_cards=False
                            )
                            blocks.append(_ep._render_callout_aside(sem_kind, sem_label, "".join(inner_blocks)))
                        idx = next_idx
                        continue
            html_level = min(6, max(3, level + 1))
            blocks.append(f"<h{html_level}>{_ep._format_inline(heading_txt)}</h{html_level}>")
            idx += 1
            continue

        if allow_semantic_cards:
            sem_line = _ep._detect_standalone_semantic_line(stripped)
            if sem_line is not None:
                sem_kind, sem_label, inline_body = sem_line
                slice_kind = "exercise" if sem_kind == "exercise" else "label"
                if inline_body:
                    seed_lines = [inline_body]
                    extra = _ep._collect_semantic_slice(
                        lines, idx + 1, source_kind="label", heading_level=6
                    )
                    next_idx = idx + 1
                    if extra is not None and lines[idx + 1 : extra[1]]:
                        first_non_empty = next((ln.strip() for ln in extra[0] if ln.strip()), "")
                        if first_non_empty.startswith(("- ", "* ", "$$", "|")) or bool(
                            _ep._ORDERED_LIST_RE.match(first_non_empty)
                        ):
                            seed_lines.extend(extra[0])
                            next_idx = extra[1]
                    if sem_kind == "exercise":
                        blocks.append(_ep._render_exercise_card_from_lines(sem_label, seed_lines))
                    else:
                        inner_blocks = render_markdown_body(
                            "\n".join(seed_lines), section_title="", allow_semantic_cards=False
                        )
                        blocks.append(_ep._render_callout_aside(sem_kind, sem_label, "".join(inner_blocks)))
                    idx = next_idx
                    continue

                collected = _ep._collect_semantic_slice(
                    lines, idx + 1, source_kind=slice_kind, heading_level=6
                )
                if collected is not None:
                    sub_lines, next_idx = collected
                    if sem_kind == "exercise":
                        blocks.append(_ep._render_exercise_card_from_lines(sem_label, sub_lines))
                    else:
                        inner_blocks = render_markdown_body(
                            "\n".join(sub_lines), section_title="", allow_semantic_cards=False
                        )
                        blocks.append(_ep._render_callout_aside(sem_kind, sem_label, "".join(inner_blocks)))
                    idx = next_idx
                    continue

        if any(
            stripped.replace("**", "").lower().startswith(p + " :")
            or stripped.replace("**", "").lower().startswith(p + ":")
            for group, _, _ in _ep._CALLOUT_PREFIXES
            for p in group
        ):
            kind, label = _ep._detect_callout_kind(stripped)
            blocks.append(_ep._render_callout_aside(kind, label, f"<p>{_ep._format_inline(stripped)}</p>"))
        else:
            blocks.append(f"<p>{_ep._format_inline(stripped)}</p>")
        idx += 1

    if exercise_mode is not None:
        _flush_exercise()
    if in_code_block and code_lines:
        blocks.append(f"<pre><code>{html.escape(chr(10).join(code_lines), quote=False)}</code></pre>")
    if in_math_block and math_lines:
        eof_math = _ep._normalize_katex_macros(chr(10).join(math_lines).strip(), inside_math=True)
        blocks.append(
            f'<div class="math-block">$${html.escape(eof_math, quote=False)}$$</div>'
        )
    _flush_list()
    _flush_quote()
    _flush_table()
    return blocks
