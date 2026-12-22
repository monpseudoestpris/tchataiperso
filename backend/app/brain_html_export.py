"""Agent de reformatage éditorial : parcourt une note, un dossier ou tout le coffre et génère une page HTML5 autonome."""

from __future__ import annotations

import base64
import html as html_lib
import logging
import mimetypes
from pathlib import Path
import re
from typing import Any

import httpx

from .brain_git import commit_vault_changes
from .brain_index import connect_brain_db
from .brain_vault import (
    get_user_vault_root,
    parse_note_content,
    resolve_vault_file,
    serialize_markdown,
    slugify_filename,
    split_frontmatter,
    utc_now_iso,
    write_text_atomic,
)
from .brain_index import upsert_indexed_note
from .brain_triage import clean_latex_currency_artifacts, sanitize_summary_markdown
from .google_cloud import ProviderError, check_response, has_llm_access, json_body, post_chat_completion

_logger = logging.getLogger("clair.brain_html_export")
_HTML_FENCE_RE = re.compile(r"```(?:html)?\s*\n([\s\S]*?)```", re.IGNORECASE)
_MD_IMAGE_LINE_RE = re.compile(r"^!\[([^\]]*)\]\((/api/brain/assets/[A-Za-z0-9._-]+)\)$")
_HTML_ASSET_SRC_RE = re.compile(r'src=(["\'])(/api/brain/assets/([A-Za-z0-9._-]+))\1')
_MAX_INLINE_HTML_IMAGE_BYTES = 12 * 1024 * 1024  # 12 MiB cumulés par page HTML autonome


_EXT_IMAGE_MIME: dict[str, str] = {
    ".webp": "image/webp",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
}


def _inline_vault_asset_images(html_text: str, vault_root: Path) -> str:
    """Remplace les `src="/api/brain/assets/<nom>"` par des data URI base64 pour que la page HTML5 soit 100 % autonome."""
    assets_dir = (vault_root / "assets").resolve()
    if not assets_dir.is_dir():
        return html_text
    total_bytes = 0
    cache: dict[str, str] = {}

    def _replace(match: re.Match[str]) -> str:
        nonlocal total_bytes
        quote = match.group(1)
        fname = match.group(3)
        if fname in cache:
            return f"src={quote}{cache[fname]}{quote}"
        candidate = (assets_dir / fname).resolve()
        if not candidate.is_relative_to(assets_dir) or not candidate.is_file():
            return match.group(0)
        size = candidate.stat().st_size
        if size <= 0 or total_bytes + size > _MAX_INLINE_HTML_IMAGE_BYTES:
            return match.group(0)
        mime = _EXT_IMAGE_MIME.get(candidate.suffix.lower()) or mimetypes.guess_type(candidate.name)[0]
        if not mime or not mime.startswith("image/"):
            return match.group(0)
        try:
            raw = candidate.read_bytes()
        except OSError:
            return match.group(0)
        total_bytes += len(raw)
        data_uri = f"data:{mime};base64,{base64.b64encode(raw).decode('ascii')}"
        cache[fname] = data_uri
        return f"src={quote}{data_uri}{quote}"

    return _HTML_ASSET_SRC_RE.sub(_replace, html_text)


def _strip_html_fences(raw: str) -> str:
    text = (raw or "").strip()
    m = _HTML_FENCE_RE.search(text)
    if m and ("<html" in m.group(1).lower() or "<!doctype" in m.group(1).lower()):
        return m.group(1).strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z]*\n?", "", text)
        text = re.sub(r"\n?```$", "", text)
    return text.strip()


_THEME_SPECS: dict[str, dict[str, str]] = {
    "editorial": {
        "label": "Éditorial clair (Stripe Docs / Notion)",
        "bg": "#f8fafc",
        "surface": "#ffffff",
        "ink": "#0f172a",
        "muted": "#64748b",
        "line": "#e2e8f0",
        "accent": "#4f46e5",
        "prompt": "thème éditorial clair moderne (fond #f8fafc, cartes blanches, accent indigo #4f46e5, typographie sans-serif soignée)",
    },
    "dark": {
        "label": "Sombre moderne (Linear / GitHub Dark)",
        "bg": "#0b1120",
        "surface": "#111827",
        "ink": "#e2e8f0",
        "muted": "#94a3b8",
        "line": "#1f2937",
        "accent": "#818cf8",
        "prompt": "thème sombre élégant (fond #0b1120, cartes #111827, texte #e2e8f0, accent indigo lumineux #818cf8, fort contraste)",
    },
    "sepia": {
        "label": "Papier / Livre (Sépia lecture longue)",
        "bg": "#f6f1e7",
        "surface": "#fcf9f2",
        "ink": "#2c241b",
        "muted": "#6e5d4b",
        "line": "#e5dac8",
        "accent": "#b45309",
        "prompt": "thème papier/livre chaleureux sépia (fond #f6f1e7, typographie serif élégante pour la lecture longue, accent ambre #b45309)",
    },
    "magazine": {
        "label": "Magazine / Couleur riche",
        "bg": "#fdf4ff",
        "surface": "#ffffff",
        "ink": "#1e1b4b",
        "muted": "#6b7280",
        "line": "#e9d5ff",
        "accent": "#9333ea",
        "prompt": "style magazine éditorial dynamique avec en-tête visuel marqué, badges colorés, encadrés de citation et accent violet/émeraude",
    },
    "minimal": {
        "label": "Minimaliste épuré",
        "bg": "#ffffff",
        "surface": "#ffffff",
        "ink": "#111827",
        "muted": "#6b7280",
        "line": "#e5e7eb",
        "accent": "#0f172a",
        "prompt": "style minimaliste ultra-épuré, noir et blanc typographique, très grandes marges, zéro décoration superflue",
    },
}


def _render_inline_md(raw: str) -> str:
    """Convertit gras, italique et code inline Markdown en HTML sûr (échappé)."""
    escaped = html_lib.escape(raw)
    escaped = re.sub(r"`([^`]+)`", r"<code>\1</code>", escaped)
    escaped = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", escaped)
    escaped = re.sub(r"(?<!\*)\*([^*]+)\*(?!\*)", r"<em>\1</em>", escaped)
    return escaped


def _render_markdown_table_block(lines: list[str]) -> str:
    rows: list[list[str]] = []
    for idx, raw_line in enumerate(lines):
        stripped = raw_line.strip().strip("|")
        cells = [c.strip() for c in stripped.split("|")]
        if idx == 1 and all(re.match(r"^:?-{2,}:?$", c.replace(" ", "")) for c in cells if c):
            continue
        rows.append(cells)
    if not rows:
        return ""
    head_html = "".join(f"<th>{_render_inline_md(c)}</th>" for c in rows[0])
    body_rows = []
    for row in rows[1:]:
        tds = "".join(f"<td>{_render_inline_md(c)}</td>" for c in row)
        body_rows.append(f"<tr>{tds}</tr>")
    return (
        '<div class="table-wrap"><table>'
        f"<thead><tr>{head_html}</tr></thead>"
        f"<tbody>{''.join(body_rows)}</tbody>"
        "</table></div>"
    )


def _render_markdown_to_rich_html(body: str) -> str:
    """Convertit un corps Markdown en HTML éditorial riche (tableaux, post-its, callouts, listes, code, figures)."""
    out: list[str] = []
    lines = (body or "").replace("\r\n", "\n").split("\n")
    i = 0
    n = len(lines)

    while i < n:
        line = lines[i]
        stripped = line.strip()
        if not stripped:
            i += 1
            continue

        # Bloc de code clôturé ```
        if stripped.startswith("```"):
            code_lines: list[str] = []
            i += 1
            while i < n and not lines[i].strip().startswith("```"):
                code_lines.append(lines[i])
                i += 1
            if i < n:
                i += 1
            out.append(f"<pre><code>{html_lib.escape(chr(10).join(code_lines))}</code></pre>")
            continue

        # Image Markdown autonome
        img_match = _MD_IMAGE_LINE_RE.match(stripped)
        if img_match:
            alt = html_lib.escape(img_match.group(1).strip() or "Illustration")
            src = html_lib.escape(img_match.group(2))
            out.append(
                f'<figure class="doc-figure"><img src="{src}" alt="{alt}" loading="lazy" />'
                f"<figcaption>{alt}</figcaption></figure>"
            )
            i += 1
            continue

        # Titres
        if stripped.startswith("### "):
            out.append(f"<h4>{_render_inline_md(stripped[4:])}</h4>")
            i += 1
            continue
        if stripped.startswith("## "):
            out.append(f"<h3>{_render_inline_md(stripped[3:])}</h3>")
            i += 1
            continue
        if stripped.startswith("# "):
            out.append(f"<h2>{_render_inline_md(stripped[2:])}</h2>")
            i += 1
            continue

        # Séparateur
        if re.match(r"^([-*_])\1{2,}$", stripped):
            out.append("<hr />")
            i += 1
            continue

        # Tableau Markdown (au moins 2 lignes avec |)
        if "|" in stripped and i + 1 < n and "|" in lines[i + 1]:
            tbl_lines = [line]
            i += 1
            while i < n and "|" in lines[i].strip() and lines[i].strip():
                tbl_lines.append(lines[i])
                i += 1
            out.append(_render_markdown_table_block(tbl_lines))
            continue

        # Citation / Post-it / Callout (> ...)
        if stripped.startswith(">"):
            q_lines: list[str] = []
            while i < n and lines[i].strip().startswith(">"):
                q_lines.append(re.sub(r"^>\s?", "", lines[i].strip()))
                i += 1
            q_text = "\n".join(q_lines).strip()
            low = q_text.lower()
            if any(k in low[:40] for k in ("[!warning]", "[!caution]", "attention", "piège")):
                clean_q = re.sub(r"^\[!(?:WARNING|CAUTION)\]\s*", "", q_text, flags=re.IGNORECASE)
                out.append(f'<div class="callout callout-warn"><span class="callout-badge">Attention</span><p>{_render_inline_md(clean_q).replace(chr(10), "<br>")}</p></div>')
            elif any(k in low[:40] for k in ("[!tip]", "[!important]", "à retenir", "point clé", "astuce")):
                clean_q = re.sub(r"^\[!(?:TIP|IMPORTANT)\]\s*", "", q_text, flags=re.IGNORECASE)
                out.append(f'<aside class="postit"><span class="postit-pin">À retenir</span><p>{_render_inline_md(clean_q).replace(chr(10), "<br>")}</p></aside>')
            else:
                out.append(f'<blockquote class="editorial-quote">{_render_inline_md(q_text).replace(chr(10), "<br>")}</blockquote>')
            continue

        # Liste à puces
        if re.match(r"^[-*•]\s+", stripped):
            items: list[str] = []
            while i < n and re.match(r"^\s*[-*•]\s+", lines[i]):
                item_txt = re.sub(r"^\s*[-*•]\s+", "", lines[i]).strip()
                items.append(f"<li>{_render_inline_md(item_txt)}</li>")
                i += 1
            out.append(f"<ul>{''.join(items)}</ul>")
            continue

        # Liste numérotée
        if re.match(r"^\d+[.)]\s+", stripped):
            items = []
            while i < n and re.match(r"^\s*\d+[.)]\s+", lines[i]):
                item_txt = re.sub(r"^\s*\d+[.)]\s+", "", lines[i]).strip()
                items.append(f"<li>{_render_inline_md(item_txt)}</li>")
                i += 1
            out.append(f"<ol>{''.join(items)}</ol>")
            continue

        # Paragraphe standard (groupé jusqu'à ligne vide ou nouveau bloc)
        p_lines = [stripped]
        i += 1
        while (
            i < n
            and lines[i].strip()
            and not lines[i].strip().startswith(("#", ">", "```", "- ", "* ", "• "))
            and not _MD_IMAGE_LINE_RE.match(lines[i].strip())
            and not ("|" in lines[i].strip() and i + 1 < n and "|" in lines[i + 1].strip())
        ):
            p_lines.append(lines[i].strip())
            i += 1
        out.append(f"<p>{_render_inline_md(chr(10).join(p_lines)).replace(chr(10), '<br>')}</p>")

    return "".join(out)


def _fallback_editorial_html(
    title: str,
    sections: list[dict[str, str]],
    *,
    theme: str = "editorial",
    include_toc: bool = True,
) -> str:
    """Générateur HTML5 éditorial Prestige déterministe (hors-ligne / repli sans LLM) :
    Hero thématique, sommaire filtrable, post-its, callouts, tableaux zébrés, bascule clair/sombre.
    """
    spec = _THEME_SPECS.get(theme, _THEME_SPECS["editorial"])
    esc_title = html_lib.escape(title)
    toc_items: list[str] = []
    article_blocks: list[str] = []
    total_words = 0

    for idx, sec in enumerate(sections, start=1):
        sec_id = f"sec-{idx}"
        s_title = html_lib.escape(sec["title"])
        s_folder = html_lib.escape(sec.get("folder") or "Deuxième Cerveau")
        raw_body = sec.get("body") or ""
        total_words += len(raw_body.split())
        toc_items.append(f'<li><a href="#{sec_id}">{idx}. {s_title}</a></li>')
        rich_body = _render_markdown_to_rich_html(raw_body)
        article_blocks.append(
            f"""
            <article id="{sec_id}" class="card">
              <div class="card-meta">{s_folder}</div>
              <h2>{s_title}</h2>
              <div class="prose">{rich_body or '<p><em>Note vide</em></p>'}</div>
            </article>
            """
        )

    read_mins = max(1, round(total_words / 220))
    hero_grad = {
        "dark": "linear-gradient(135deg, #0f172a 0%, #1e1b4b 55%, #312e81 100%)",
        "sepia": "linear-gradient(135deg, #5c3a21 0%, #854d0e 60%, #a16207 100%)",
        "magazine": "linear-gradient(135deg, #4c1d95 0%, #9333ea 52%, #0d9488 100%)",
        "minimal": "linear-gradient(135deg, #111827 0%, #1f2937 100%)",
    }.get(theme, "linear-gradient(135deg, #132c4e 0%, #1d4ed8 55%, #0e7490 100%)")

    aside_html = (
        f'<aside class="sidebar"><div class="brand-badge">2ᵉ Cerveau</div><h1>{esc_title}</h1>'
        '<input id="toc-filter" class="toc-search" type="search" placeholder="Filtrer une section…" />'
        f'<ul id="toc-list">{"".join(toc_items)}</ul></aside>'
        if include_toc
        else ""
    )
    grid_cols = "280px minmax(0, 1fr)" if include_toc else "minmax(0, 1fr)"
    font_family = "Georgia, 'Times New Roman', serif" if theme == "sepia" else "Inter, system-ui, -apple-system, sans-serif"
    initial_mode = "dark" if theme == "dark" else "light"

    return f"""<!DOCTYPE html>
<html lang="fr" data-theme="{initial_mode}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>{esc_title}</title>
  <style>
    :root {{ --bg: {spec['bg']}; --surface: {spec['surface']}; --ink: {spec['ink']}; --muted: {spec['muted']}; --line: {spec['line']}; --accent: {spec['accent']}; --soft: color-mix(in srgb, {spec['accent']} 9%, {spec['surface']}); --postit-bg: #fef9c3; --postit-ink: #422006; --postit-border: #eab308; --warn-bg: #fff7ed; --warn-border: #ea580c; }}
    html[data-theme="dark"] {{ --bg: #0b1120; --surface: #111827; --ink: #e2e8f0; --muted: #94a3b8; --line: #243247; --accent: #818cf8; --soft: #172542; --postit-bg: #2e2612; --postit-ink: #fef08a; --postit-border: #ca8a04; --warn-bg: #321b12; --warn-border: #fb923c; }}
    * {{ box-sizing: border-box; }}
    html {{ scroll-behavior: smooth; }}
    body {{ margin: 0; font-family: {font_family}; background: var(--bg); color: var(--ink); line-height: 1.72; font-variant-numeric: tabular-nums; }}
    .layout {{ display: grid; grid-template-columns: {grid_cols}; min-height: 100vh; }}
    .sidebar {{ background: var(--surface); border-right: 1px solid var(--line); padding: 24px 18px; position: sticky; top: 0; height: 100vh; overflow-y: auto; }}
    .brand-badge {{ display: inline-block; font-size: 0.7rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; padding: 3px 9px; border-radius: 999px; background: var(--soft); color: var(--accent); margin-bottom: 10px; }}
    .sidebar h1 {{ font-size: 1.02rem; margin: 0 0 12px; letter-spacing: -0.02em; line-height: 1.35; }}
    .toc-search {{ width: 100%; padding: 7px 10px; border-radius: 8px; border: 1px solid var(--line); background: var(--bg); color: var(--ink); font-size: 0.82rem; margin-bottom: 12px; }}
    .sidebar ul {{ list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 4px; }}
    .sidebar a {{ text-decoration: none; color: var(--muted); font-size: 0.86rem; display: block; padding: 6px 9px; border-radius: 7px; transition: background .15s, color .15s; }}
    .sidebar a:hover {{ background: var(--soft); color: var(--accent); }}
    main {{ padding: 32px clamp(18px, 4vw, 48px) 64px; max-width: 1020px; width: 100%; margin: 0 auto; display: flex; flex-direction: column; gap: 24px; }}
    .hero {{ border-radius: 20px; padding: clamp(24px, 3.6vw, 40px); background: {hero_grad}; color: #fff; box-shadow: 0 14px 34px rgba(15, 23, 42, 0.16); }}
    .hero-eyebrow {{ font-size: 0.72rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.14em; opacity: 0.85; }}
    .hero h1 {{ margin: 10px 0 12px; font-size: clamp(1.6rem, 3vw, 2.35rem); line-height: 1.18; letter-spacing: -0.025em; }}
    .hero-chips {{ display: flex; flex-wrap: wrap; gap: 8px; margin: 14px 0 16px; }}
    .hero-chip {{ font-size: 0.76rem; font-weight: 650; padding: 4px 11px; border-radius: 999px; background: rgba(255,255,255,0.14); border: 1px solid rgba(255,255,255,0.24); }}
    .theme-btn {{ border: 1px solid rgba(255,255,255,0.34); background: rgba(255,255,255,0.14); color: #fff; border-radius: 8px; padding: 7px 12px; font-size: 0.78rem; font-weight: 700; cursor: pointer; }}
    .card {{ background: var(--surface); border: 1px solid var(--line); border-radius: 18px; padding: clamp(22px, 3.5vw, 38px); box-shadow: 0 6px 24px rgba(15,23,42,0.05); }}
    .card-meta {{ font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.08em; color: var(--accent); font-weight: 800; margin-bottom: 6px; }}
    .card h2 {{ margin: 0 0 18px; font-size: 1.5rem; letter-spacing: -0.02em; padding-bottom: 10px; border-bottom: 1px solid var(--line); }}
    .prose h3 {{ margin: 26px 0 10px; font-size: 1.18rem; color: var(--accent); }}
    .prose h4 {{ margin: 20px 0 8px; font-size: 1.02rem; }}
    .prose p {{ margin: 0 0 13px; }}
    .prose ul, .prose ol {{ margin: 10px 0 16px; padding-left: 22px; }}
    .prose li {{ margin: 5px 0; }}
    .prose code {{ background: var(--soft); padding: 2px 6px; border-radius: 5px; font-size: 0.9em; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }}
    .prose pre {{ background: var(--soft); border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px; overflow-x: auto; font-size: 0.86rem; }}
    .prose pre code {{ background: transparent; padding: 0; }}
    .prose hr {{ border: none; border-top: 1px solid var(--line); margin: 24px 0; }}
    .table-wrap {{ overflow-x: auto; margin: 18px 0 22px; border: 1px solid var(--line); border-radius: 12px; }}
    table {{ width: 100%; border-collapse: collapse; font-size: 0.88rem; }}
    th {{ background: var(--soft); color: var(--ink); font-weight: 750; text-align: left; padding: 10px 13px; border-bottom: 1px solid var(--line); }}
    td {{ padding: 9px 13px; border-top: 1px solid var(--line); vertical-align: top; }}
    tbody tr:nth-child(even) td {{ background: color-mix(in srgb, var(--soft) 35%, transparent); }}
    .postit {{ margin: 18px 0; padding: 16px 20px; border-radius: 12px; background: var(--postit-bg); color: var(--postit-ink); border: 1px solid color-mix(in srgb, var(--postit-border) 55%, transparent); box-shadow: 0 6px 18px rgba(0,0,0,0.06); }}
    .postit-pin {{ display: inline-block; font-size: 0.7rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; margin-bottom: 6px; padding: 2px 8px; border-radius: 999px; background: color-mix(in srgb, var(--postit-border) 22%, transparent); }}
    .postit p {{ margin: 0; }}
    .callout {{ margin: 18px 0; padding: 15px 18px; border-radius: 12px; border: 1px solid color-mix(in srgb, var(--warn-border) 45%, var(--line)); background: var(--warn-bg); }}
    .callout-badge {{ display: inline-block; font-size: 0.7rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; color: var(--warn-border); margin-bottom: 5px; }}
    .callout p {{ margin: 0; }}
    .editorial-quote {{ margin: 16px 0; padding: 14px 18px; border-radius: 12px; background: var(--soft); border: 1px solid color-mix(in srgb, var(--accent) 30%, var(--line)); font-style: italic; }}
    .doc-figure {{ margin: 20px 0; padding: 14px; border: 1px solid var(--line); border-radius: 14px; background: var(--bg); text-align: center; box-shadow: 0 4px 14px rgba(15,23,42,0.05); }}
    .doc-figure img {{ max-width: 100%; height: auto; border-radius: 8px; display: block; margin: 0 auto; }}
    .doc-figure figcaption {{ margin-top: 9px; font-size: 0.82rem; color: var(--muted); font-weight: 600; }}
    @media (max-width: 820px) {{ .layout {{ grid-template-columns: 1fr; }} .sidebar {{ position: static; height: auto; border-right: none; border-bottom: 1px solid var(--line); }} main {{ padding: 18px; }} }}
    @media print {{ .sidebar, .theme-btn {{ display: none; }} .layout {{ display: block; }} .card {{ box-shadow: none; break-inside: avoid; }} }}
  </style>
</head>
<body>
  <div class="layout">
    {aside_html}
    <main>
      <header class="hero">
        <div class="hero-eyebrow">Deuxième Cerveau · Fiche Prestige</div>
        <h1>{esc_title}</h1>
        <div class="hero-chips">
          <span class="hero-chip">{len(sections)} section{"s" if len(sections) > 1 else ""}</span>
          <span class="hero-chip">~{read_mins} min de lecture</span>
          <span class="hero-chip">Thème {html_lib.escape(theme)}</span>
        </div>
        <button id="theme-toggle" class="theme-btn" type="button">◐ &nbsp; Changer de thème</button>
      </header>
      {''.join(article_blocks)}
    </main>
  </div>
  <script>
    (function(){{
      const btn = document.getElementById('theme-toggle');
      if(btn) btn.addEventListener('click', () => {{
        document.documentElement.dataset.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      }});
      const f = document.getElementById('toc-filter');
      if(f) f.addEventListener('input', () => {{
        const q = f.value.trim().toLowerCase();
        document.querySelectorAll('#toc-list li').forEach(li => {{
          li.style.display = !q || li.textContent.toLowerCase().includes(q) ? '' : 'none';
        }});
      }});
    }})();
  </script>
</body>
</html>"""


async def _call_html_agent(
    settings: Any,
    title: str,
    corpus_md: str,
    *,
    theme: str = "editorial",
    length_pct: int = 75,
    include_toc: bool = True,
    include_callouts: bool = True,
    include_theme_toggle: bool = True,
) -> str | None:
    if getattr(settings, "demo_mode", False) or not has_llm_access(settings):
        return None
    candidates: list[str] = ["google/gemini-helium"]
    for attr in ("default_model", "skill_prompt_model"):
        val = str(getattr(settings, attr, "") or "").strip()
        if val and val not in candidates:
            candidates.append(val)
    if "google/gemini-3.8-flash" not in candidates:
        candidates.append("google/gemini-3.8-flash")

    spec = _THEME_SPECS.get(theme, _THEME_SPECS["editorial"])
    pct = max(25, min(100, int(length_pct)))
    length_rule = (
        "Restitue 100 % du contenu source intégralement sans rien résumer ni couper."
        if pct >= 95
        else f"Restitue un contenu riche et structuré représentant environ {pct} % du volume du texte source (conserve arguments, exemples, dates, chiffres, formules et citations à cette échelle)."
    )
    toc_rule = "Inclus un sommaire latéral fixe et cliquable." if include_toc else "Pas de barre latérale de sommaire (mise en page centrée pleine lecture)."
    callout_rule = "Ajoute des encadrés de points clés / synthèses visuelles pour clarifier les sections majeures." if include_callouts else "Pas d'encadrés de résumé superflus : va droit au contenu."
    toggle_rule = "Ajoute un petit bouton discret de bascule clair/sombre en CSS/JS léger." if include_theme_toggle else "Respecte strictement le thème choisi sans bouton de bascule."

    system_prompt = (
        "Tu es un directeur artistique éditorial et ingénieur frontend d'exception. "
        "Transforme le contenu fourni en UNE SEULE page HTML5 autonome, ultra-soignée, vivante et imprimable, "
        "au niveau visuel d'un cours Prestige / magazine interactif haut de gamme (avec ou sans images).\n"
        f"- Thème visuel imposé : {spec['prompt']}.\n"
        f"- Fidélité / longueur : {length_rule}\n"
        f"- Sommaire : {toc_rule} (ajoute un champ de filtre instantané sur le sommaire si le document a plusieurs sections).\n"
        f"- Encadrés : {callout_rule}\n"
        f"- Mode clair/sombre : {toggle_rule}\n"
        "- Direction artistique riche & structurée (à adapter au sujet du document : finance, cours, analyse, rapport…) :\n"
        "  1. En-tête Hero impactant (dégradé/palette adaptée au thème, sur-titre, grand titre, chapeau introductif, badges/chips de notions clés).\n"
        "  2. Post-its / Notes « À retenir » stylisés (fond papier teinté chaud, badge/épingle, ombre douce) pour les idées majeures.\n"
        "  3. Callouts typés (Astuce / Méthode, Attention / Piège, Exemple chiffré, Définition) avec fond teinté et bordure complète élégante.\n"
        "  4. Tableaux comparatifs / financiers soignés (`overflow-x: auto`, en-têtes teintés, lignes alternées, `font-variant-numeric: tabular-nums`).\n"
        "  5. Cartes chiffres clés (KPI) en grille responsive dès que le texte contient des chiffres, ratios ou dates marquantes.\n"
        "  6. Citations mises en valeur (`<blockquote>` éditorial), encarts dépliables `<details>` pour approfondir ou vérifier sa compréhension, et schémas SVG simples si cela clarifie une structure.\n"
        "- Conserve TOUTES les vraies formules mathématiques en LaTeX standard entourées de `$$...$$` pour les blocs centrés et `$...$` pour les formules inline (ex: `$RSI > 70$`), mais n'entoure JAMAIS des prix ou devises en dollars de `$` ou LaTeX : écris toujours `58 000 $` ou `58 000 USD` en texte HTML normal (jamais `$58,000` ni `$58\\,000\\,\\$$`).\n"
        "- Si le contenu contient des images Markdown `![légende](/api/brain/assets/...)`, conserve-les TOUTES fidèlement dans de belles `<figure><img src=\"/api/brain/assets/...\" alt=\"légende\" /><figcaption>légende</figcaption></figure>` sans jamais modifier ni omettre leur attribut `src`.\n"
        "- Aucune dépendance externe requise (zéro CDN, zéro Google Fonts : tout le CSS et JS embarqué dans le fichier HTML).\n"
        "- Réponds UNIQUEMENT avec le document HTML complet commençant par `<!DOCTYPE html>` et finissant par `</html>`."
    )
    corpus_limit = 120_000
    if len(corpus_md) > corpus_limit:
        cut = corpus_md.rfind("\n\n", 0, corpus_limit)
        corpus_excerpt = corpus_md[: cut if cut > corpus_limit // 2 else corpus_limit]
    else:
        corpus_excerpt = corpus_md
    user_prompt = f"Titre du document : {title}\n\nContenu intégral à reformater :\n\n{corpus_excerpt}"

    def _is_complete_html(doc: str) -> bool:
        low = doc.lower()
        return ("<html" in low or "<!doctype" in low) and "</html>" in low

    for model_id in candidates:
        payload: dict[str, Any] = {
            "model": model_id,
            "stream": False,
            "temperature": 0.25,
            "max_tokens": 65536,
            "reasoning_effort": "low",
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(240.0, connect=10.0),
                follow_redirects=False,
            ) as client:
                resp = await post_chat_completion(settings, payload, client=client, provider_label="Brain HTML Agent")
                check_response(resp, "Brain HTML Agent")
                body = json_body(resp, "Brain HTML Agent")
                choice = (body.get("choices") or [{}])[0]
                raw_out = ((choice.get("message") or {}).get("content") or "").strip()
                finish_reason = str(choice.get("finish_reason") or "").lower()
                cleaned = _strip_html_fences(raw_out)

                if not cleaned or ("<html" not in cleaned.lower() and "<!doctype" not in cleaned.lower()):
                    continue

                # Si la sortie a été coupée en cours de route (finish_reason=length ou balise </html> absente),
                # effectuer jusqu'à 2 passes de continuation propre avant d'accepter le HTML.
                for cont_round in range(2):
                    if _is_complete_html(cleaned) and finish_reason != "length":
                        break
                    _logger.warning(
                        "Brain HTML Agent (%s) tronqué (round=%d finish_reason=%s len=%d) — continuation auto.",
                        model_id,
                        cont_round + 1,
                        finish_reason or "unknown",
                        len(cleaned),
                    )
                    tail = cleaned[-2500:]
                    cont_payload: dict[str, Any] = {
                        "model": model_id,
                        "stream": False,
                        "temperature": 0.2,
                        "max_tokens": 32768,
                        "reasoning_effort": "low",
                        "messages": [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": user_prompt},
                            {"role": "assistant", "content": tail},
                            {
                                "role": "user",
                                "content": (
                                    "Ta réponse HTML précédente a été coupée en plein milieu. "
                                    "Continue EXACTEMENT à la suite du dernier caractère ci-dessus sans rien répéter "
                                    "ni réécrire l'en-tête, jusqu'à la balise fermante `</html>`."
                                ),
                            },
                        ],
                    }
                    cont_resp = await post_chat_completion(
                        settings, cont_payload, client=client, provider_label="Brain HTML Agent (continuation)"
                    )
                    check_response(cont_resp, "Brain HTML Agent (continuation)")
                    cont_body = json_body(cont_resp, "Brain HTML Agent (continuation)")
                    cont_choice = (cont_body.get("choices") or [{}])[0]
                    cont_raw = ((cont_choice.get("message") or {}).get("content") or "").strip()
                    finish_reason = str(cont_choice.get("finish_reason") or "").lower()
                    cont_clean = _strip_html_fences(cont_raw)
                    if not cont_clean:
                        break
                    cleaned = cleaned + "\n" + cont_clean

                if _is_complete_html(cleaned):
                    return cleaned
                _logger.warning(
                    "Brain HTML Agent (%s) toujours incomplet sans </html> après continuation — candidat suivant.",
                    model_id,
                )
        except (httpx.HTTPError, ProviderError) as exc:
            _logger.warning("Brain HTML Agent (%s) indisponible : %s", model_id, type(exc).__name__)
    return None


async def generate_formatted_html(
    settings: Any,
    brain_data_dir: Path,
    user_id: str,
    *,
    scope: str = "note",
    note_id: str | None = None,
    folder: str = "",
    theme: str = "editorial",
    length_pct: int = 75,
    include_toc: bool = True,
    include_callouts: bool = True,
    include_theme_toggle: bool = True,
) -> dict[str, Any]:
    """Parcourt une note, un dossier ou tout le coffre et génère une belle page HTML5 autonome."""
    vault_root = get_user_vault_root(brain_data_dir, user_id)
    clean_scope = (scope or "note").strip().lower()
    clean_folder = (folder or "").strip().strip("/")

    with connect_brain_db(brain_data_dir) as conn:
        if clean_scope == "note" and note_id:
            rows = conn.execute(
                "SELECT note_id, rel_path, folder, title FROM brain_notes WHERE user_id = ? AND note_id = ?",
                (user_id, note_id),
            ).fetchall()
        elif clean_scope == "folder" and clean_folder:
            rows = conn.execute(
                """
                SELECT note_id, rel_path, folder, title FROM brain_notes
                WHERE user_id = ? AND (folder = ? OR folder LIKE ?)
                ORDER BY updated_at DESC LIMIT 40
                """,
                (user_id, clean_folder, f"{clean_folder}/%"),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT note_id, rel_path, folder, title FROM brain_notes WHERE user_id = ? ORDER BY folder ASC, updated_at DESC LIMIT 60",
                (user_id,),
            ).fetchall()

    if not rows:
        raise ValueError("Aucune note à reformater dans ce périmètre.")

    sections: list[dict[str, str]] = []
    corpus_parts: list[str] = []
    for r in rows:
        try:
            _, path = resolve_vault_file(vault_root, str(r["rel_path"]), require_ext=".md")
            raw = path.read_text(encoding="utf-8")
            _, body = split_frontmatter(raw)
        except Exception:
            body = ""
        title_str = str(r["title"])
        folder_str = str(r["folder"])
        clean_body = sanitize_summary_markdown(body)
        sections.append({"title": title_str, "folder": folder_str, "body": clean_body})
        corpus_parts.append(f"# {title_str} ({folder_str or 'Racine'})\n\n{clean_body}")

    if clean_scope == "note" and sections:
        doc_title = sections[0]["title"]
    elif clean_scope == "folder" and clean_folder:
        doc_title = f"Dossier — {clean_folder}"
    else:
        doc_title = "Mon Deuxième Cerveau"

    corpus_md = "\n\n---\n\n".join(corpus_parts)
    ai_html = await _call_html_agent(
        settings,
        doc_title,
        corpus_md,
        theme=theme,
        length_pct=length_pct,
        include_toc=include_toc,
        include_callouts=include_callouts,
        include_theme_toggle=include_theme_toggle,
    )
    ai_used = ai_html is not None
    final_html = _inline_vault_asset_images(
        clean_latex_currency_artifacts(
            ai_html
            or _fallback_editorial_html(
                doc_title,
                sections,
                theme=theme,
                include_toc=include_toc,
            )
        ),
        vault_root,
    )

    slug = slugify_filename(doc_title, fallback="page")
    rel_out, target = resolve_vault_file(vault_root, f"exports/{slug}.html", require_ext=".html")
    write_text_atomic(target, final_html)
    changed_paths = [rel_out]

    # Lier la page HTML générée directement dans le frontmatter de la note active
    if clean_scope == "note" and note_id and rows:
        note_rel = str(rows[0]["rel_path"])
        try:
            norm_note_rel, note_path = resolve_vault_file(vault_root, note_rel, require_ext=".md")
            raw_note = note_path.read_text(encoding="utf-8")
            fm, body = split_frontmatter(raw_note)
            fm["id"] = note_id
            fm["html_export_path"] = rel_out
            fm["updated_at"] = utc_now_iso()
            new_raw = serialize_markdown(fm, body)
            write_text_atomic(note_path, new_raw)
            parsed = parse_note_content(norm_note_rel, new_raw, fallback_id=note_id)
            upsert_indexed_note(brain_data_dir, user_id, parsed, note_path.stat().st_mtime)
            changed_paths.append(norm_note_rel)
        except Exception:
            pass

    commit_vault_changes(
        vault_root,
        f"Export HTML : {doc_title}",
        rel_paths=changed_paths,
        enabled=getattr(settings, "brain_git_enabled", True),
    )

    return {
        "title": doc_title,
        "filename": f"{slug}.html",
        "rel_path": rel_out,
        "html": final_html,
        "ai_used": ai_used,
        "notes_count": len(sections),
    }


def read_saved_note_html(brain_data_dir: Path, user_id: str, html_rel_path: str) -> dict[str, Any] | None:
    if not html_rel_path or not html_rel_path.strip():
        return None
    vault_root = get_user_vault_root(brain_data_dir, user_id)
    try:
        norm_rel, target = resolve_vault_file(vault_root, html_rel_path, require_ext=".html")
    except Exception:
        return None
    if not target.is_file():
        return None
    return {
        "title": target.stem,
        "filename": target.name,
        "rel_path": norm_rel,
        "html": target.read_text(encoding="utf-8", errors="replace"),
    }
