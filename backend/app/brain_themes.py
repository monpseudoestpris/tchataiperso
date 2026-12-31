"""Thèmes hiérarchiques du Deuxième Cerveau (ADR-0019, tranche A1).

Un thème est porté par les `tags` d'une note. Une **note pivot** facultative (`type: theme`)
apporte le libellé, le parent (2 niveaux max, un seul parent), les alias et le statut
(`validated | proposed | rejected`). Un tag sans pivot est un thème racine implicite `validated`.

Les tables `brain_themes` / `brain_theme_aliases` sont dérivées des pivots indexés dans
`brain_notes.frontmatter_json` : elles sont recalculées intégralement par utilisateur après
chaque mutation d'index (`refresh_user_themes`), donc 100 % reconstructibles depuis le vault.
Ce module ne dépend pas de `brain_index` au niveau module (dépendance à sens unique).
"""

from __future__ import annotations

import json
import re
import sqlite3
from contextlib import AbstractContextManager
from pathlib import Path
from typing import Any

THEME_NOTE_TYPE = "theme"
THEME_STATUSES: tuple[str, ...] = ("validated", "proposed", "rejected")
DEFAULT_THEME_STATUS = "validated"
MAX_THEME_NOTES_PAGE = 200

THEME_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS brain_themes (
    user_id TEXT NOT NULL,
    slug TEXT NOT NULL,
    label TEXT NOT NULL,
    parent_slug TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'validated',
    pivot_note_id TEXT NOT NULL,
    parent_invalid INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_brain_themes_user_parent ON brain_themes (user_id, parent_slug);

CREATE TABLE IF NOT EXISTS brain_theme_aliases (
    user_id TEXT NOT NULL,
    alias TEXT NOT NULL,
    slug TEXT NOT NULL,
    PRIMARY KEY (user_id, alias)
);
"""

_WS_RE = re.compile(r"\s+")


def normalize_theme_slug(raw: Any) -> str:
    """Même normalisation que `brain_vault.extract_tags` pour que slug et tag coïncident."""
    return _WS_RE.sub(" ", str(raw or "").strip().lstrip("#").strip().lower())


def _normalize_status(raw: Any) -> str:
    val = str(raw or "").strip().lower()
    return val if val in THEME_STATUSES else DEFAULT_THEME_STATUS


def _as_list(raw: Any) -> list[Any]:
    if isinstance(raw, list):
        return raw
    if isinstance(raw, str):
        return [part for part in re.split(r"[,;]", raw) if part.strip()]
    return []


def _pivot_query_sql() -> str:
    return (
        "SELECT note_id, title, rel_path, frontmatter_json FROM brain_notes "
        "WHERE user_id = ? AND lower(json_extract(frontmatter_json, '$.type')) = ? "
        "ORDER BY rel_path ASC"
    )


def refresh_user_themes(conn: sqlite3.Connection, user_id: str) -> None:
    """Recalcule `brain_themes` / `brain_theme_aliases` pour un utilisateur depuis les pivots indexés."""
    rows = conn.execute(_pivot_query_sql(), (user_id, THEME_NOTE_TYPE)).fetchall()

    pivots: list[dict[str, Any]] = []
    seen_slugs: set[str] = set()
    for row in rows:
        try:
            fm = json.loads(str(row["frontmatter_json"] or "{}"))
        except json.JSONDecodeError:
            continue
        if not isinstance(fm, dict):
            continue
        title = str(row["title"] or "").strip()
        slug = normalize_theme_slug(fm.get("theme_slug")) or normalize_theme_slug(title)
        if not slug or slug in seen_slugs:
            continue  # doublon : le premier chemin (ordre alphabétique) gagne
        seen_slugs.add(slug)
        pivots.append(
            {
                "slug": slug,
                "label": title or slug,
                "declared_parent": normalize_theme_slug(fm.get("parent")),
                "status": _normalize_status(fm.get("theme_status")),
                "pivot_note_id": str(row["note_id"]),
                "aliases": [normalize_theme_slug(a) for a in _as_list(fm.get("aliases"))],
            }
        )

    by_slug = {p["slug"]: p for p in pivots}
    used_tags = {
        str(r["tag"])
        for r in conn.execute("SELECT DISTINCT tag FROM brain_tags WHERE user_id = ?", (user_id,)).fetchall()
    }

    theme_rows: list[tuple[str, str, str, str, str, str, int]] = []
    for p in pivots:
        parent = p["declared_parent"]
        parent_slug = ""
        parent_invalid = 0
        if parent:
            parent_pivot = by_slug.get(parent)
            exists = parent_pivot is not None or parent in used_tags
            is_sub_theme = bool(parent_pivot and parent_pivot["declared_parent"])
            is_rejected = bool(parent_pivot and parent_pivot["status"] == "rejected")
            if parent == p["slug"] or not exists or is_sub_theme or is_rejected:
                parent_invalid = 1
            else:
                parent_slug = parent
        theme_rows.append(
            (user_id, p["slug"], p["label"], parent_slug, p["status"], p["pivot_note_id"], parent_invalid)
        )

    alias_rows: list[tuple[str, str, str]] = []
    claimed: set[str] = set()
    for p in pivots:
        if p["status"] == "rejected":
            continue
        for alias in p["aliases"]:
            if not alias or alias in by_slug or alias in claimed:
                continue
            claimed.add(alias)
            alias_rows.append((user_id, alias, p["slug"]))

    conn.execute("DELETE FROM brain_themes WHERE user_id = ?", (user_id,))
    conn.execute("DELETE FROM brain_theme_aliases WHERE user_id = ?", (user_id,))
    if theme_rows:
        conn.executemany(
            "INSERT INTO brain_themes (user_id, slug, label, parent_slug, status, pivot_note_id, parent_invalid) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            theme_rows,
        )
    if alias_rows:
        conn.executemany("INSERT INTO brain_theme_aliases (user_id, alias, slug) VALUES (?, ?, ?)", alias_rows)


# ── Lectures (connexion ouverte à la demande, import différé pour garder la dépendance à sens unique) ──


def _connect(brain_data_dir: Path) -> AbstractContextManager[sqlite3.Connection]:
    from .brain_index import connect_brain_db

    return connect_brain_db(brain_data_dir)


def _pivot_note_ids(conn: sqlite3.Connection, user_id: str) -> set[str]:
    rows = conn.execute(
        "SELECT note_id FROM brain_notes WHERE user_id = ? AND lower(json_extract(frontmatter_json, '$.type')) = ?",
        (user_id, THEME_NOTE_TYPE),
    ).fetchall()
    return {str(r["note_id"]) for r in rows}


def _aliases_by_slug(conn: sqlite3.Connection, user_id: str) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    for r in conn.execute(
        "SELECT alias, slug FROM brain_theme_aliases WHERE user_id = ? ORDER BY alias", (user_id,)
    ).fetchall():
        out.setdefault(str(r["slug"]), []).append(str(r["alias"]))
    return out


def _extract_frontmatter_aliases(raw_fm: Any) -> list[str]:
    try:
        fm = json.loads(str(raw_fm or "{}"))
    except json.JSONDecodeError:
        return []
    if not isinstance(fm, dict):
        return []
    out: list[str] = []
    seen: set[str] = set()
    for raw in _as_list(fm.get("aliases")):
        norm = normalize_theme_slug(raw)
        if norm and norm not in seen:
            seen.add(norm)
            out.append(norm)
    return out


def list_themes(brain_data_dir: Path, user_id: str) -> list[dict[str, Any]]:
    """Thèmes définis par une note pivot (tous statuts), triés par slug."""
    with _connect(brain_data_dir) as conn:
        aliases = _aliases_by_slug(conn, user_id)
        rows = conn.execute(
            "SELECT t.slug, t.label, t.parent_slug, t.status, t.pivot_note_id, t.parent_invalid, "
            "n.frontmatter_json "
            "FROM brain_themes t "
            "LEFT JOIN brain_notes n ON n.user_id = t.user_id AND n.note_id = t.pivot_note_id "
            "WHERE t.user_id = ? ORDER BY t.slug",
            (user_id,),
        ).fetchall()
    result: list[dict[str, Any]] = []
    for r in rows:
        slug = str(r["slug"])
        status = str(r["status"])
        theme_aliases = aliases.get(slug, [])
        if status == "rejected" and not theme_aliases:
            theme_aliases = _extract_frontmatter_aliases(r["frontmatter_json"])
        result.append(
            {
                "slug": slug,
                "label": str(r["label"]),
                "parent_slug": str(r["parent_slug"]),
                "status": status,
                "pivot_note_id": str(r["pivot_note_id"]),
                "parent_invalid": bool(r["parent_invalid"]),
                "aliases": theme_aliases,
            }
        )
    return result


def get_theme_alias_map(brain_data_dir: Path, user_id: str) -> dict[str, str]:
    """Correspondance alias → slug canonique (thèmes non rejetés uniquement)."""
    with _connect(brain_data_dir) as conn:
        rows = conn.execute("SELECT alias, slug FROM brain_theme_aliases WHERE user_id = ?", (user_id,)).fetchall()
    return {str(r["alias"]): str(r["slug"]) for r in rows}


def _default_label(slug: str) -> str:
    text = re.sub(r"[-_]+", " ", slug).strip()
    return text[:1].upper() + text[1:] if text else slug


def get_theme_tree(brain_data_dir: Path, user_id: str, *, include_rejected: bool = False) -> list[dict[str, Any]]:
    """Arbre racines → sous-thèmes, thèmes implicites (tags sans pivot) inclus.

    `note_count` compte les notes distinctes du thème et de ses sous-thèmes, hors notes pivots.
    """
    with _connect(brain_data_dir) as conn:
        pivot_ids = _pivot_note_ids(conn, user_id)
        theme_rows = conn.execute(
            "SELECT slug, label, parent_slug, status FROM brain_themes WHERE user_id = ?", (user_id,)
        ).fetchall()
        tag_rows = conn.execute("SELECT note_id, tag FROM brain_tags WHERE user_id = ?", (user_id,)).fetchall()

    members: dict[str, set[str]] = {}
    for r in tag_rows:
        nid = str(r["note_id"])
        if nid in pivot_ids:
            continue
        members.setdefault(str(r["tag"]), set()).add(nid)

    nodes: dict[str, dict[str, Any]] = {}
    for r in theme_rows:
        status = str(r["status"])
        if status == "rejected" and not include_rejected:
            continue
        nodes[str(r["slug"])] = {
            "slug": str(r["slug"]),
            "label": str(r["label"]),
            "parent_slug": str(r["parent_slug"]),
            "status": status,
        }
    rejected = {str(r["slug"]) for r in theme_rows if str(r["status"]) == "rejected"}
    for tag in members:
        if tag not in nodes and tag not in rejected:
            nodes[tag] = {"slug": tag, "label": _default_label(tag), "parent_slug": "", "status": DEFAULT_THEME_STATUS}
    # Parent implicite (tag ou slug déclaré) absent des nœuds : le créer pour rattacher l'enfant.
    for node in list(nodes.values()):
        parent = node["parent_slug"]
        if parent and parent not in nodes:
            nodes[parent] = {
                "slug": parent,
                "label": _default_label(parent),
                "parent_slug": "",
                "status": DEFAULT_THEME_STATUS,
            }

    children: dict[str, list[str]] = {}
    for node in nodes.values():
        if node["parent_slug"]:
            children.setdefault(node["parent_slug"], []).append(node["slug"])

    def _build(slug: str) -> dict[str, Any]:
        node = nodes[slug]
        kids = [_build(k) for k in sorted(children.get(slug, []))]
        ids = set(members.get(slug, set()))
        for k in children.get(slug, []):
            ids |= members.get(k, set())
        return {**node, "note_count": len(ids), "children": kids}

    roots = [_build(s) for s in nodes if not nodes[s]["parent_slug"]]
    roots.sort(key=lambda n: (-n["note_count"], n["label"].lower()))
    return roots


def list_theme_notes(
    brain_data_dir: Path,
    user_id: str,
    slug: str,
    *,
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    """Notes portant le thème `slug` ou l'un de ses sous-thèmes (hors notes pivots), paginées."""
    norm = normalize_theme_slug(slug)
    safe_limit = max(1, min(int(limit), MAX_THEME_NOTES_PAGE))
    safe_offset = max(0, int(offset))
    with _connect(brain_data_dir) as conn:
        child_rows = conn.execute(
            "SELECT slug FROM brain_themes WHERE user_id = ? AND parent_slug = ? AND status != 'rejected'",
            (user_id, norm),
        ).fetchall()
        slugs = [norm, *[str(r["slug"]) for r in child_rows]]
        placeholders = ",".join("?" for _ in slugs)
        base_sql = (
            "FROM brain_notes n WHERE n.user_id = ? "
            "AND (json_extract(n.frontmatter_json, '$.type') IS NULL "
            "     OR lower(json_extract(n.frontmatter_json, '$.type')) != ?) "
            "AND EXISTS (SELECT 1 FROM brain_tags t WHERE t.user_id = n.user_id AND t.note_id = n.note_id "
            f"           AND t.tag IN ({placeholders}))"
        )
        params: list[Any] = [user_id, THEME_NOTE_TYPE, *slugs]
        total = int(conn.execute(f"SELECT COUNT(*) {base_sql}", params).fetchone()[0])
        rows = conn.execute(
            f"SELECT n.note_id, n.title, n.rel_path, n.folder, n.updated_at {base_sql} "
            "ORDER BY n.updated_at DESC, n.title ASC LIMIT ? OFFSET ?",
            [*params, safe_limit, safe_offset],
        ).fetchall()
    return {
        "slug": norm,
        "total": total,
        "notes": [
            {
                "note_id": str(r["note_id"]),
                "title": str(r["title"]),
                "rel_path": str(r["rel_path"]),
                "folder": str(r["folder"]),
                "updated_at": str(r["updated_at"]),
            }
            for r in rows
        ],
    }
