"""Outil agent tchat `studio_notes` pour le Deuxième Cerveau (T4a).

Autorise l'agent du tchat à rechercher, lister, lire et créer des notes dans le
coffre souverain de l'utilisateur connecté (`ctx.user_id`), sans jamais écraser
silencieusement une note existante.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from .brain_index import get_indexed_note_row, get_tree_summary, list_indexed_notes, sync_user_vault
from .brain_semantic import semantic_search_notes
from .brain_triage import save_triaged_capture
from .brain_vault import get_user_vault_root, parse_note_content, resolve_vault_file

if TYPE_CHECKING:
    from .chat_studio_tools import StudioToolContext


class StudioNotesInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operation: Literal["search", "list", "read", "create_note", "open_studio"] = "search"
    query: str = Field(default="", max_length=300)
    note_id: str = Field(default="", max_length=120)
    title: str = Field(default="", max_length=180)
    folder: str = Field(default="Inbox", max_length=160)
    body: str = Field(default="", max_length=40_000)
    tags: list[str] = Field(default_factory=list, max_length=10)


async def exec_studio_notes(args: StudioNotesInput, ctx: StudioToolContext) -> dict[str, Any]:
    from .chat_studio_tools import ChatToolAction

    bdir = ctx.settings.resolved_brain_data_dir
    sync_user_vault(bdir, ctx.user_id)

    if args.operation == "open_studio":
        ctx.emitted_actions.append(
            ChatToolAction(
                studio="notes",
                action="open",
                title="Deuxième Cerveau",
                subtitle="Ouvrir votre espace de notes souverain Markdown & liens",
                cta_label="Ouvrir mes notes",
                query=args.query or None,
            )
        )
        return {"status": "opened", "studio": "notes"}

    if args.operation == "list":
        items = list_indexed_notes(bdir, ctx.user_id, limit=25)
        tree = get_tree_summary(bdir, ctx.user_id)
        return {
            "count": len(items),
            "folders": [f["path"] for f in tree.get("folders", []) if f.get("path")],
            "themes": [t["tag"] for t in tree.get("tags", []) if t.get("tag")],
            "notes": [
                {
                    "note_id": n["note_id"],
                    "title": n["title"],
                    "folder": n["folder"],
                    "tags": n.get("tags", []),
                    "date": n.get("date", ""),
                }
                for n in items
            ],
        }

    if args.operation == "read":
        target_id = args.note_id.strip()
        if not target_id and (args.title.strip() or args.query.strip()):
            hits = semantic_search_notes(bdir, ctx.user_id, args.title.strip() or args.query.strip(), limit=1)
            if hits:
                target_id = str(hits[0]["note_id"])
        if not target_id:
            return {"error": "Précisez un note_id ou un titre à lire."}
        row = get_indexed_note_row(bdir, ctx.user_id, target_id)
        if row is None:
            return {"error": "Note introuvable dans votre Deuxième Cerveau."}
        vault_root = get_user_vault_root(bdir, ctx.user_id)
        norm_rel, path = resolve_vault_file(vault_root, str(row["rel_path"]), require_ext=".md")
        raw = path.read_text(encoding="utf-8")
        parsed = parse_note_content(norm_rel, raw, fallback_id=target_id)
        return {
            "note_id": parsed.note_id,
            "title": parsed.title,
            "folder": parsed.folder,
            "tags": parsed.tags,
            "date": parsed.date_str,
            "body": parsed.body[:10_000],
        }

    if args.operation == "create_note":
        note_title = (args.title or args.query or "Nouvelle note").strip()[:160]
        note_body = (args.body or "").strip()
        saved = save_triaged_capture(
            bdir,
            ctx.user_id,
            title=note_title,
            folder=args.folder.strip() or "Inbox",
            body=note_body,
            tags=args.tags,
            git_enabled=ctx.settings.brain_git_enabled,
        )
        ctx.emitted_actions.append(
            ChatToolAction(
                studio="notes",
                action="open",
                title=f"Note créée : {saved['title']}",
                subtitle=f"Enregistrée dans {saved['folder']} (Deuxième Cerveau)",
                cta_label="Ouvrir dans le Deuxième Cerveau",
                resource_id=saved["note_id"],
            )
        )
        return {"status": "created", **saved}

    # Par défaut : recherche sémantique + FTS5
    q = (args.query or args.title or "").strip()
    hits = semantic_search_notes(bdir, ctx.user_id, q, limit=8)
    return {
        "query": q,
        "count": len(hits),
        "results": hits,
    }
