"""Agent de reformatage éditorial : parcourt une note, un dossier ou tout le coffre et génère une page HTML5 autonome."""

from __future__ import annotations

import html as html_lib
import logging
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


def _fallback_editorial_html(
    title: str,
    sections: list[dict[str, str]],
    *,
    theme: str = "editorial",
    include_toc: bool = True,
) -> str:
    """Générateur HTML5 éditorial déterministe (hors-ligne / repli sans LLM)."""
    spec = _THEME_SPECS.get(theme, _THEME_SPECS["editorial"])
    esc_title = html_lib.escape(title)
    toc_items: list[str] = []
    article_blocks: list[str] = []

    for idx, sec in enumerate(sections, start=1):
        sec_id = f"sec-{idx}"
        s_title = html_lib.escape(sec["title"])
        s_folder = html_lib.escape(sec.get("folder") or "Racine")
        toc_items.append(f'<li><a href="#{sec_id}">{s_title}</a></li>')

        body_html_lines: list[str] = []
        for para in re.split(r"\n{2,}", (sec.get("body") or "").strip()):
            p = para.strip()
            if not p:
                continue
            if p.startswith("### "):
                body_html_lines.append(f"<h4>{html_lib.escape(p[4:])}</h4>")
            elif p.startswith("## "):
                body_html_lines.append(f"<h3>{html_lib.escape(p[3:])}</h3>")
            elif p.startswith("# "):
                body_html_lines.append(f"<h2>{html_lib.escape(p[2:])}</h2>")
            else:
                safe_p = html_lib.escape(p).replace("\n", "<br>")
                body_html_lines.append(f"<p>{safe_p}</p>")

        article_blocks.append(
            f"""
            <article id="{sec_id}" class="card">
              <div class="card-meta">{s_folder}</div>
              <h2>{s_title}</h2>
              <div class="prose">{''.join(body_html_lines) or '<p><em>Note vide</em></p>'}</div>
            </article>
            """
        )

    aside_html = f"<aside><h1>{esc_title}</h1><ul>{''.join(toc_items)}</ul></aside>" if include_toc else ""
    grid_cols = "260px minmax(0, 1fr)" if include_toc else "minmax(0, 1fr)"
    font_family = "Georgia, 'Times New Roman', serif" if theme == "sepia" else "system-ui, -apple-system, sans-serif"

    return f"""<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>{esc_title}</title>
  <style>
    :root {{ --bg: {spec['bg']}; --surface: {spec['surface']}; --ink: {spec['ink']}; --muted: {spec['muted']}; --line: {spec['line']}; --accent: {spec['accent']}; }}
    * {{ box-sizing: border-box; }}
    body {{ margin: 0; font-family: {font_family}; background: var(--bg); color: var(--ink); line-height: 1.68; }}
    .layout {{ display: grid; grid-template-columns: {grid_cols}; min-height: 100vh; }}
    aside {{ background: var(--surface); border-right: 1px solid var(--line); padding: 24px 18px; position: sticky; top: 0; height: 100vh; overflow-y: auto; }}
    aside h1 {{ font-size: 1rem; margin: 0 0 14px; letter-spacing: -0.02em; }}
    aside ul {{ list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }}
    aside a {{ text-decoration: none; color: var(--muted); font-size: 0.88rem; display: block; padding: 5px 8px; border-radius: 6px; }}
    aside a:hover {{ color: var(--accent); }}
    main {{ padding: 36px 40px; max-width: 920px; width: 100%; margin: 0 auto; display: flex; flex-direction: column; gap: 24px; }}
    .card {{ background: var(--surface); border: 1px solid var(--line); border-radius: 14px; padding: 28px 32px; box-shadow: 0 2px 10px rgba(15,23,42,0.04); }}
    .card-meta {{ font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--accent); font-weight: 700; margin-bottom: 6px; }}
    h2 {{ margin: 0 0 16px; font-size: 1.45rem; letter-spacing: -0.02em; }}
    h3 {{ margin: 22px 0 8px; font-size: 1.12rem; }}
    p {{ margin: 0 0 12px; color: var(--ink); }}
    @media (max-width: 820px) {{ .layout {{ grid-template-columns: 1fr; }} aside {{ position: static; height: auto; border-right: none; border-bottom: 1px solid var(--line); }} main {{ padding: 20px; }} }}
    @media print {{ aside {{ display: none; }} .layout {{ display: block; }} .card {{ box-shadow: none; break-inside: avoid; }} }}
  </style>
</head>
<body>
  <div class="layout">
    {aside_html}
    <main>
      {''.join(article_blocks)}
    </main>
  </div>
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
    candidates: list[str] = ["google/gemini-4-hydrogen"]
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
        "Tu es un designer éditorial et ingénieur frontend d'exception. "
        "Transforme le contenu fourni en UNE SEULE page HTML5 autonome, complète, élégante et imprimable.\n"
        f"- Thème visuel imposé : {spec['prompt']}.\n"
        f"- Fidélité / longueur : {length_rule}\n"
        f"- Sommaire : {toc_rule}\n"
        f"- Encadrés : {callout_rule}\n"
        f"- Mode clair/sombre : {toggle_rule}\n"
        "- Conserve TOUTES les vraies formules mathématiques en LaTeX standard entourées de `$$...$$` pour les blocs centrés et `$...$` pour les formules inline (ex: `$RSI > 70$`), mais n'entoure JAMAIS des prix ou devises en dollars de `$` ou LaTeX : écris toujours `58 000 $` ou `58 000 USD` en texte HTML normal (jamais `$58,000` ni `$58\\,000\\,\\$$`).\n"
        "- Aucune dépendance externe requise (tout le CSS et JS embarqué dans le fichier HTML).\n"
        "- Réponds UNIQUEMENT avec le document HTML complet commençant par `<!DOCTYPE html>` et finissant par `</html>`."
    )
    user_prompt = f"Titre du document : {title}\n\nContenu intégral à reformater :\n\n{corpus_md[:60_000]}"

    for model_id in candidates:
        payload = {
            "model": model_id,
            "stream": False,
            "temperature": 0.25,
            "max_tokens": 16000,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(120.0, connect=10.0),
                follow_redirects=False,
            ) as client:
                resp = await post_chat_completion(settings, payload, client=client, provider_label="Brain HTML Agent")
            check_response(resp, "Brain HTML Agent")
            body = json_body(resp, "Brain HTML Agent")
            raw_out = (((body.get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
            cleaned = _strip_html_fences(raw_out)
            if cleaned and ("<html" in cleaned.lower() or "<!doctype" in cleaned.lower()):
                return cleaned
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
    final_html = clean_latex_currency_artifacts(
        ai_html
        or _fallback_editorial_html(
            doc_title,
            sections,
            theme=theme,
            include_toc=include_toc,
        )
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
