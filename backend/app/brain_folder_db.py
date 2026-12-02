"""Bases de données automatiques par dossier (façon Notion sans configuration) + commandes naturelles."""

from __future__ import annotations

import json
from pathlib import Path
import re
from typing import Any
import unicodedata

from .brain_git import commit_vault_changes
from .brain_index import connect_brain_db, get_indexed_note_row, upsert_indexed_note
from .brain_vault import (
    get_user_vault_root,
    parse_note_content,
    resolve_vault_file,
    serialize_markdown,
    split_frontmatter,
    sync_frontmatter_tags,
    utc_now_iso,
    write_text_atomic,
)

_HIDDEN_FM_FIELDS = {
    "id",
    "title",
    "excluded_tags",
    "created_at",
    "updated_at",
    "source_conversation_id",
    "source_message_id",
    "source_file",
    "source_filename",
    "source_mime",
    "extraction_method",
    "relations",
    "pinned",
}

_ADD_COL_RE = re.compile(
    r"(?:ajoute|ajouter|crée|creer|add)\s+(?:une\s+)?(?:colonne|propriété|propriete|champ|column)\s+[\"«']?([^\"»',.;]+?)[\"»']?(?:\s+(?:et|and|puis)\b|$)",
    re.IGNORECASE,
)
_SORT_RE = re.compile(
    r"(?:trie|trier|ordonne|sort)\s+(?:par|by)\s+[\"«']?([^\"»',.;]+?)[\"»']?(?:\s+(desc|asc|décroissant|decroissant|croissant))?\s*$",
    re.IGNORECASE,
)


def slugify_column_key(label: str) -> str:
    norm = unicodedata.normalize("NFKD", (label or "").strip())
    ascii_only = "".join(ch for ch in norm if not unicodedata.combining(ch))
    slug = re.sub(r"[^a-zA-Z0-9]+", "_", ascii_only.lower()).strip("_")
    return slug[:48] or "propriete"


def build_folder_table(
    brain_data_dir: Path,
    user_id: str,
    *,
    folder: str = "",
    sort_by: str = "",
    sort_dir: str = "desc",
) -> dict[str, Any]:
    """Inspecte automatiquement toutes les propriétés YAML d'un dossier pour générer un tableau."""
    clean_folder = (folder or "").strip().strip("/")
    with connect_brain_db(brain_data_dir) as conn:
        if clean_folder:
            rows = conn.execute(
                """
                SELECT * FROM brain_notes
                WHERE user_id = ? AND (folder = ? OR folder LIKE ?)
                ORDER BY updated_at DESC
                LIMIT 300
                """,
                (user_id, clean_folder, f"{clean_folder}/%"),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM brain_notes WHERE user_id = ? ORDER BY updated_at DESC LIMIT 300",
                (user_id,),
            ).fetchall()

    discovered_order: list[str] = []
    discovered_set: set[str] = set()
    parsed_rows: list[dict[str, Any]] = []

    def _register_col(col_name: str) -> None:
        if col_name not in discovered_set:
            discovered_set.add(col_name)
            discovered_order.append(col_name)

    for row in rows:
        try:
            fm = json.loads(str(row["frontmatter_json"] or "{}"))
        except json.JSONDecodeError:
            fm = {}
        if not isinstance(fm, dict):
            fm = {}

        props: dict[str, Any] = {}
        for k, v in fm.items():
            if k in _HIDDEN_FM_FIELDS:
                continue
            if k == "tags" and isinstance(v, list):
                props[k] = ", ".join(str(x) for x in v)
                _register_col(k)
            elif v is not None:
                props[k] = v
                _register_col(k)

        parsed_rows.append(
            {
                "note_id": str(row["note_id"]),
                "title": str(row["title"]),
                "folder": str(row["folder"]),
                "status": str(row["status"]),
                "date": str(row["date_str"]),
                "kanban_column": str(row["kanban_column"]),
                "project": str(row["project"]),
                "pinned": bool(fm.get("pinned")),
                "task_total": int(row["task_total"]),
                "task_done": int(row["task_done"]),
                "updated_at": str(row["updated_at"]),
                "properties": props,
            }
        )

    # Prioriser les colonnes métier découvertes, puis date/statut si présentes
    priority_cols = [c for c in discovered_order if c not in {"status", "type", "tags"}]
    for base_col in ("status", "tags"):
        if base_col in discovered_set:
            priority_cols.append(base_col)

    sort_field = slugify_column_key(sort_by) if sort_by else ""
    reverse = (sort_dir or "desc").lower() in {"desc", "décroissant", "decroissant"}
    if sort_field:
        def _sort_val(item: dict[str, Any]) -> tuple[int, float | str]:
            val = item["properties"].get(sort_field)
            if val is None:
                val = item.get(sort_field)
            if val in (None, ""):
                return (1, "")
            try:
                return (0, float(val))
            except (TypeError, ValueError):
                return (0, str(val).lower())

        parsed_rows.sort(key=_sort_val, reverse=reverse)

    return {
        "folder": clean_folder,
        "columns": priority_cols[:12],
        "rows": parsed_rows,
        "sort_by": sort_field,
        "sort_dir": "desc" if reverse else "asc",
    }


def update_note_property(
    brain_data_dir: Path,
    user_id: str,
    note_id: str,
    prop_key: str,
    value: Any,
    *,
    git_enabled: bool = True,
) -> dict[str, Any]:
    """Met à jour une propriété YAML directement dans le fichier .md (édition de cellule Tableau)."""
    clean_key = slugify_column_key(prop_key)
    if clean_key in {"id", "created_at", "updated_at"}:
        raise ValueError("Champ système non modifiable.")
    row = get_indexed_note_row(brain_data_dir, user_id, note_id)
    if row is None:
        raise FileNotFoundError("Note introuvable.")
    vault_root = get_user_vault_root(brain_data_dir, user_id)
    norm_rel, target = resolve_vault_file(vault_root, str(row["rel_path"]), require_ext=".md")
    raw = target.read_text(encoding="utf-8")
    fm, body = split_frontmatter(raw)
    fm["id"] = note_id
    if clean_key == "tags":
        raw_tags = (
            [str(x) for x in value]
            if isinstance(value, list)
            else [x for x in re.split(r"[,\s]+", str(value or "")) if x]
        )
        value = sync_frontmatter_tags(fm, body, raw_tags)
    else:
        fm[clean_key] = value
    fm["updated_at"] = utc_now_iso()
    new_raw = serialize_markdown(fm, body)
    write_text_atomic(target, new_raw)
    parsed = parse_note_content(norm_rel, new_raw, fallback_id=note_id)
    upsert_indexed_note(brain_data_dir, user_id, parsed, target.stat().st_mtime)
    commit_vault_changes(
        vault_root,
        f"Propriété {clean_key} : {parsed.title}",
        rel_paths=[norm_rel],
        enabled=git_enabled,
    )
    return {"note_id": note_id, "key": clean_key, "value": value}


def apply_folder_table_command(
    brain_data_dir: Path,
    user_id: str,
    *,
    folder: str,
    command: str,
    git_enabled: bool = True,
) -> dict[str, Any]:
    """Interprète une commande naturelle sur un dossier : 'Ajoute une colonne Date de fin et trie par note'."""
    cmd = (command or "").strip()
    if not cmd:
        raise ValueError("Commande vide.")

    added_column: str | None = None
    sort_by = ""
    sort_dir = "desc"

    m_add = _ADD_COL_RE.search(cmd)
    if m_add:
        raw_col = m_add.group(1).strip()
        col_slug = slugify_column_key(raw_col)
        added_column = col_slug
        table = build_folder_table(brain_data_dir, user_id, folder=folder)
        vault_root = get_user_vault_root(brain_data_dir, user_id)
        changed: list[str] = []
        for item in table["rows"][:100]:
            row = get_indexed_note_row(brain_data_dir, user_id, item["note_id"])
            if not row:
                continue
            norm_rel, target = resolve_vault_file(vault_root, str(row["rel_path"]), require_ext=".md")
            raw = target.read_text(encoding="utf-8")
            fm, body = split_frontmatter(raw)
            if col_slug not in fm:
                fm["id"] = item["note_id"]
                fm[col_slug] = ""
                fm["updated_at"] = utc_now_iso()
                new_raw = serialize_markdown(fm, body)
                write_text_atomic(target, new_raw)
                parsed = parse_note_content(norm_rel, new_raw, fallback_id=item["note_id"])
                upsert_indexed_note(brain_data_dir, user_id, parsed, target.stat().st_mtime)
                changed.append(norm_rel)
        if changed:
            commit_vault_changes(
                vault_root,
                f"Colonne ajoutée ({col_slug}) sur {folder or 'coffre'}",
                rel_paths=changed,
                enabled=git_enabled,
            )

    m_sort = _SORT_RE.search(cmd)
    if m_sort:
        sort_by = slugify_column_key(m_sort.group(1).strip())
        raw_dir = (m_sort.group(2) or "desc").lower()
        sort_dir = "asc" if raw_dir in {"asc", "croissant"} else "desc"

    updated_table = build_folder_table(
        brain_data_dir,
        user_id,
        folder=folder,
        sort_by=sort_by,
        sort_dir=sort_dir,
    )
    if added_column and added_column not in updated_table["columns"]:
        updated_table["columns"].insert(0, added_column)
    updated_table["applied_command"] = {
        "added_column": added_column,
        "sort_by": sort_by,
        "sort_dir": sort_dir,
    }
    return updated_table
