"""Cristallisation d'un échange du tchat en note souveraine avec provenance (T3b)."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .brain_git import commit_vault_changes
from .brain_index import get_tree_summary, upsert_indexed_note
from .brain_triage import (
    BRAIN_PRIMARY_MODEL,
    _extract_local_tags,
    _heuristic_triage,
    call_brain_fast_llm,
)
from .brain_vault import (
    build_new_note_content,
    ensure_unique_rel_path,
    get_user_vault_root,
    parse_note_content,
    resolve_vault_file,
    write_text_atomic,
)
from .courses_router_ai import extract_json_object


async def crystallize_chat_message(
    settings: Any,
    brain_data_dir: Path,
    user_id: str,
    *,
    content: str,
    question: str = "",
    conversation_id: str = "",
    conversation_title: str = "",
    message_id: str = "",
    model_name: str = "",
    title: str = "",
    folder: str = "",
    tags: list[str] | None = None,
    save: bool = False,
    git_enabled: bool = True,
) -> dict[str, Any]:
    """Synthétise ou enregistre une réponse du tchat dans le Deuxième Cerveau avec sa provenance."""
    raw_content = (content or "").strip()
    if not raw_content:
        raise ValueError("Le message à cristalliser est vide.")

    tree = get_tree_summary(brain_data_dir, user_id)
    existing_folders = [f["path"] for f in tree.get("folders", []) if f.get("path")]
    existing_vault_tags = [
        str(t["tag"]).strip().lstrip("#").lower()
        for t in tree.get("tags", [])
        if t.get("tag") and str(t["tag"]).strip().lower() not in {"import", "inbox", "journal"}
    ]

    provenance: dict[str, str] = {"source_type": "chat_crystallize"}
    if conversation_id.strip():
        provenance["source_conversation_id"] = conversation_id.strip()[:80]
    if conversation_title.strip():
        provenance["source_conversation_title"] = conversation_title.strip()[:160]
    if message_id.strip():
        provenance["source_message_id"] = message_id.strip()[:80]
    if model_name.strip():
        provenance["source_model"] = model_name.strip()[:120]

    # Mode enregistrement direct (après validation/édition utilisateur dans la modale)
    if save:
        final_title = (title or "").strip() or (conversation_title or "").strip() or "Note cristallisée"
        final_folder = (folder or "").strip().strip("/") or "Inbox"
        final_tags = list(
            dict.fromkeys(
                str(t).strip().lstrip("#").lower()
                for t in (tags or [])
                if str(t).strip()
            )
        )[:8]
        vault_root = get_user_vault_root(brain_data_dir, user_id)
        rel_path = ensure_unique_rel_path(vault_root, final_folder, final_title)
        norm_rel, target = resolve_vault_file(vault_root, rel_path, require_ext=".md")
        nid, md_text = build_new_note_content(
            title=final_title,
            body=raw_content,
            status="seed",
            note_type="note",
            tags=final_tags,
            date_str=datetime.now(timezone.utc).strftime("%Y-%m-%d"),
            extra_frontmatter=provenance,
        )
        write_text_atomic(target, md_text)
        parsed = parse_note_content(norm_rel, md_text, fallback_id=nid)
        upsert_indexed_note(brain_data_dir, user_id, parsed, target.stat().st_mtime)
        commit_vault_changes(
            vault_root,
            f"Cristallisation depuis le tchat : {parsed.title}",
            rel_paths=[norm_rel],
            enabled=git_enabled,
        )
        return {
            "saved": True,
            "note_id": parsed.note_id,
            "rel_path": parsed.rel_path,
            "folder": parsed.folder,
            "title": parsed.title,
            "tags": parsed.tags,
            "body": parsed.body,
            "provenance": provenance,
        }

    # Mode prévisualisation (save=False) : proposition IA via google/gemini-4-hydrogen + repli local
    heur = _heuristic_triage(raw_content, existing_folders)
    fallback_title = (
        (title or "").strip()
        or (conversation_title or "").strip()
        or heur["title"]
    )
    fallback_folder = (folder or "").strip() or heur["folder"]
    local_tags = _extract_local_tags(fallback_title, raw_content, existing_vault_tags, limit=4)
    fallback_tags = list(dict.fromkeys([*(tags or []), *heur["tags"], *local_tags]))[:6]
    fallback_body = raw_content
    if question.strip():
        fallback_body = f"> **Question d'origine** : {question.strip()[:400]}\n\n{raw_content}"

    sys_prompt = (
        "Tu cristallises une réponse de tchat IA en une fiche de connaissance durable et autonome "
        "pour un Deuxième Cerveau Markdown. "
        "Retire les formules de politesse conversationnelles ('Bien sûr !', 'Voici...'), "
        "conserve intégralement les faits, tableaux, blocs de code et formules LaTeX ($...$, $$...$$), "
        "structure clairement avec des sous-titres Markdown, propose un titre précis, le meilleur dossier "
        "et 3 à 5 tags/thèmes courts en français (réutilise en priorité les thèmes existants du coffre). "
        'Réponds UNIQUEMENT en JSON strict : '
        '{"title":"...","folder":"...","tags":["..."],"body":"..."}.'
    )
    usr_prompt = (
        f"Dossiers existants : {', '.join(existing_folders) if existing_folders else 'Aucun (Inbox, Projets, Finances, Histoire...)'}\n"
        f"Thèmes/tags existants : {', '.join(existing_vault_tags[:30]) if existing_vault_tags else 'Aucun'}\n"
        f"Conversation : {conversation_title or '(sans titre)'}\n"
        + (f"Question utilisateur :\n{question.strip()[:1200]}\n\n" if question.strip() else "")
        + f"Réponse à cristalliser :\n{raw_content[:12000]}"
    )

    ai_used = False
    suggested_title = fallback_title
    suggested_folder = fallback_folder
    suggested_tags = fallback_tags
    suggested_body = fallback_body

    llm_raw = await call_brain_fast_llm(settings, sys_prompt, usr_prompt, max_tokens=2800, temperature=0.15)
    if llm_raw:
        parsed_llm = extract_json_object(llm_raw)
        if isinstance(parsed_llm, dict):
            ai_used = True
            if isinstance(parsed_llm.get("title"), str) and parsed_llm["title"].strip():
                suggested_title = parsed_llm["title"].strip()[:140]
            if isinstance(parsed_llm.get("folder"), str) and parsed_llm["folder"].strip():
                suggested_folder = parsed_llm["folder"].strip().strip("/")[:80]
            if isinstance(parsed_llm.get("tags"), list):
                cleaned = list(
                    dict.fromkeys(
                        str(t).strip().lstrip("#").lower()
                        for t in parsed_llm["tags"]
                        if str(t).strip()
                    )
                )
                if cleaned:
                    suggested_tags = cleaned[:6]
            if isinstance(parsed_llm.get("body"), str) and parsed_llm["body"].strip():
                suggested_body = parsed_llm["body"].strip()

    return {
        "saved": False,
        "title": suggested_title,
        "folder": suggested_folder,
        "tags": suggested_tags,
        "body": suggested_body,
        "provenance": provenance,
        "model": BRAIN_PRIMARY_MODEL if ai_used else "local-fallback",
        "ai_used": ai_used,
    }
