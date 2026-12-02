"""Dossier de synthèse multi-sources à la volée avec citations cliquables ancrées (T3c)."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .brain_git import commit_vault_changes
from .brain_index import connect_brain_db, get_indexed_note_row, upsert_indexed_note
from .brain_triage import BRAIN_PRIMARY_MODEL, call_brain_fast_llm, sanitize_brain_text
from .brain_vault import (
    build_new_note_content,
    ensure_unique_rel_path,
    get_user_vault_root,
    parse_note_content,
    resolve_vault_file,
    write_text_atomic,
)


def _format_citation_wikilink(note_title: str, anchor: str, anchor_label: str) -> str:
    if anchor and anchor_label:
        return f"[[{note_title}#{anchor}|{note_title} ({anchor_label})]]"
    return f"[[{note_title}]]"


async def generate_multisource_synthesis(
    settings: Any,
    brain_data_dir: Path,
    user_id: str,
    *,
    note_ids: list[str],
    title: str = "",
    folder: str = "Synthèses",
    topic_focus: str = "",
    git_enabled: bool = True,
) -> dict[str, Any]:
    """Synthétise 2 à 12 notes/cours/vidéos en une fiche unique où chaque point cite sa source ancrée."""
    from .brain_chunks import ensure_user_chunks_indexed

    unique_ids = list(dict.fromkeys(nid.strip() for nid in note_ids if nid and nid.strip()))
    if len(unique_ids) < 2:
        raise ValueError("Sélectionnez au moins 2 notes, vidéos ou cours à synthétiser.")
    unique_ids = unique_ids[:12]

    ensure_user_chunks_indexed(brain_data_dir, user_id)

    source_titles: list[str] = []
    prompt_passages: list[str] = []
    fallback_bullets: list[str] = []

    with connect_brain_db(brain_data_dir) as conn:
        for nid in unique_ids:
            nrow = get_indexed_note_row(brain_data_dir, user_id, nid)
            if nrow is None:
                continue
            ntitle = str(nrow["title"])
            source_titles.append(ntitle)
            crows = conn.execute(
                """
                SELECT chunk_idx, heading, anchor, anchor_label, content
                FROM brain_chunks
                WHERE user_id = ? AND note_id = ?
                ORDER BY chunk_idx ASC
                LIMIT 8
                """,
                (user_id, nid),
            ).fetchall()
            for cr in crows:
                cite = _format_citation_wikilink(ntitle, str(cr["anchor"]), str(cr["anchor_label"]))
                excerpt = str(cr["content"]).strip()[:900]
                prompt_passages.append(f"SOURCE {cite} :\n{excerpt}")
                first_sent = excerpt.splitlines()[0].strip()[:220]
                if first_sent:
                    fallback_bullets.append(f"- {first_sent} — source : {cite}")

    if len(source_titles) < 2:
        raise ValueError("Au moins 2 notes valides de votre coffre sont requises.")

    final_title = (
        title.strip()
        or (f"Synthèse — {topic_focus.strip()[:60]}" if topic_focus.strip() else f"Synthèse : {' & '.join(source_titles[:3])[:90]}")
    )

    sys_prompt = (
        "Tu rédiges un dossier de synthèse transversal de haut niveau en français à partir de plusieurs sources "
        "(cours PDF, vidéos horodatées, notes personnelles).\n"
        "Règles strictes :\n"
        "1. Organise par thèmes/concepts clés (`## ...`), pas source par source : fais dialoguer les documents entre eux.\n"
        "2. Chaque affirmation factuelle, formule ou règle DOIT inclure la citation exacte fournie au format `[[Titre#ancre|Titre (repère)]]`.\n"
        "3. Signale explicitement les convergences et les éventuelles nuances entre les sources.\n"
        "4. Conserve les formules mathématiques en LaTeX (`$...$` / `$$...$$`).\n"
        "Réponds directement en Markdown propre (sans répéter le titre H1 principal)."
    )
    focus_line = f"Angle demandé : {topic_focus.strip()}\n\n" if topic_focus.strip() else ""
    usr_prompt = (
        f"Titre du dossier : {final_title}\n"
        + focus_line
        + "Passages sources avec leurs identifiants de citation obligatoires :\n\n"
        + "\n\n---\n\n".join(prompt_passages[:32])
    )

    ai_used = False
    llm_md = await call_brain_fast_llm(
        settings,
        sys_prompt,
        usr_prompt,
        max_tokens=5000,
        temperature=0.2,
        timeout_seconds=75.0,
    )
    if llm_md and len(llm_md.strip()) >= 100:
        ai_used = True
        synth_body = sanitize_brain_text(llm_md.strip())
    else:
        synth_body = "## Points clés croisés\n\n" + "\n".join(fallback_bullets[:20])

    sources_footer = "\n".join(f"- [[{st}]]" for st in source_titles)
    full_body = f"{synth_body}\n\n---\n\n## Sources compilées\n\n{sources_footer}\n"

    vault_root = get_user_vault_root(brain_data_dir, user_id)
    target_folder = (folder or "Synthèses").strip().strip("/") or "Synthèses"
    rel_path = ensure_unique_rel_path(vault_root, target_folder, final_title)
    norm_rel, target = resolve_vault_file(vault_root, rel_path, require_ext=".md")

    nid, raw_md = build_new_note_content(
        title=final_title,
        body=full_body,
        status="sprout",
        note_type="moc",
        tags=["synthese"],
        date_str=datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        extra_frontmatter={"synthesized_from": unique_ids},
    )
    write_text_atomic(target, raw_md)
    parsed = parse_note_content(norm_rel, raw_md, fallback_id=nid)
    upsert_indexed_note(brain_data_dir, user_id, parsed, target.stat().st_mtime)
    commit_vault_changes(
        vault_root,
        f"Synthèse multi-sources ({len(unique_ids)} notes) : {parsed.title}",
        rel_paths=[norm_rel],
        enabled=git_enabled,
    )
    return {
        "note_id": parsed.note_id,
        "rel_path": parsed.rel_path,
        "folder": parsed.folder,
        "title": parsed.title,
        "sources_count": len(unique_ids),
        "model": BRAIN_PRIMARY_MODEL if ai_used else "local-fallback",
        "ai_used": ai_used,
    }
