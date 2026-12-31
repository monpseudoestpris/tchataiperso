"""Index SQLite WAL reconstructible (FTS5, liens typés, tâches, graphe, patchs) pour le Deuxième Cerveau.

Invariants (ADR-0016) :
- Les fichiers Markdown du coffre (`BRAIN_DATA_DIR/<safe_user_id>/`) restent la source de vérité ;
  cet index (`brain_index.db`) peut être détruit et reconstruit intégralement via `sync_user_vault`.
- Toutes les tables et requêtes FTS5 filtrent strictement par `user_id` pour l'isolation multi-utilisateurs.
- `_DB_LOCK` (`RLock` mono-processus) sérialise l'initialisation DDL et les transactions d'indexation ;
  `connect_brain_db` active `PRAGMA foreign_keys=ON` et `PRAGMA mmap_size=0`, et `checkpoint_brain_index`
  vide le journal WAL lors de l'arrêt gracieux (`SIGTERM` / `prepare-shutdown`).
"""

from __future__ import annotations

import json
import re
import sqlite3
import threading
from collections import deque
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from .brain_themes import THEME_SCHEMA_SQL, refresh_user_themes
from .brain_vault import (
    ParsedNote,
    get_user_vault_root,
    iter_vault_markdown_files,
    parse_note_content,
    utc_now_iso,
)

_DB_LOCK = threading.RLock()
_INITIALIZED_DBS: set[str] = set()
_FTS_TOKEN_RE = re.compile(r"[A-Za-z0-9À-ÿ_]+")

_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS brain_notes (
    user_id TEXT NOT NULL,
    note_id TEXT NOT NULL,
    rel_path TEXT NOT NULL,
    folder TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'seed',
    note_type TEXT NOT NULL DEFAULT 'note',
    date_str TEXT NOT NULL DEFAULT '',
    order_num REAL,
    kanban_column TEXT NOT NULL DEFAULT '',
    project TEXT NOT NULL DEFAULT '',
    source_conversation_id TEXT NOT NULL DEFAULT '',
    source_message_id TEXT NOT NULL DEFAULT '',
    frontmatter_json TEXT NOT NULL DEFAULT '{}',
    sha256 TEXT NOT NULL,
    word_count INTEGER NOT NULL DEFAULT 0,
    task_total INTEGER NOT NULL DEFAULT 0,
    task_done INTEGER NOT NULL DEFAULT 0,
    mtime REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (user_id, note_id),
    UNIQUE (user_id, rel_path)
);

CREATE INDEX IF NOT EXISTS idx_brain_notes_user_folder ON brain_notes (user_id, folder);
CREATE INDEX IF NOT EXISTS idx_brain_notes_user_status ON brain_notes (user_id, status);
CREATE INDEX IF NOT EXISTS idx_brain_notes_user_project ON brain_notes (user_id, project);
CREATE INDEX IF NOT EXISTS idx_brain_notes_user_updated ON brain_notes (user_id, updated_at DESC);

CREATE VIRTUAL TABLE IF NOT EXISTS brain_notes_fts USING fts5(
    user_id UNINDEXED,
    note_id UNINDEXED,
    title,
    body,
    tags,
    tokenize='unicode61 remove_diacritics 2'
);

CREATE TABLE IF NOT EXISTS brain_tags (
    user_id TEXT NOT NULL,
    note_id TEXT NOT NULL,
    tag TEXT NOT NULL,
    PRIMARY KEY (user_id, note_id, tag)
);
CREATE INDEX IF NOT EXISTS idx_brain_tags_user_tag ON brain_tags (user_id, tag);

CREATE TABLE IF NOT EXISTS brain_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    source_note_id TEXT NOT NULL,
    target_raw TEXT NOT NULL,
    target_note_id TEXT,
    relation_type TEXT NOT NULL DEFAULT 'references',
    alias TEXT NOT NULL DEFAULT '',
    context TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_brain_links_src ON brain_links (user_id, source_note_id);
CREATE INDEX IF NOT EXISTS idx_brain_links_tgt ON brain_links (user_id, target_note_id);

CREATE TABLE IF NOT EXISTS brain_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    note_id TEXT NOT NULL,
    line_no INTEGER NOT NULL,
    text TEXT NOT NULL,
    checked INTEGER NOT NULL DEFAULT 0,
    due_date TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_brain_tasks_user_note ON brain_tasks (user_id, note_id);
CREATE INDEX IF NOT EXISTS idx_brain_tasks_user_checked ON brain_tasks (user_id, checked);

CREATE TABLE IF NOT EXISTS brain_patches (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    note_id TEXT NOT NULL,
    source_kind TEXT NOT NULL DEFAULT 'gardener',
    title TEXT NOT NULL,
    rationale TEXT NOT NULL DEFAULT '',
    original_sha256 TEXT NOT NULL,
    proposed_content TEXT NOT NULL,
    diff_unified TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    resolved_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_brain_patches_user_status ON brain_patches (user_id, status);

CREATE TABLE IF NOT EXISTS brain_embeddings (
    user_id TEXT NOT NULL,
    note_id TEXT NOT NULL,
    chunk_idx INTEGER NOT NULL DEFAULT 0,
    model TEXT NOT NULL,
    dim INTEGER NOT NULL,
    vector_blob BLOB NOT NULL,
    text_hash TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, note_id, chunk_idx)
);

CREATE TABLE IF NOT EXISTS brain_jobs (
    job_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    note_id TEXT NOT NULL,
    job_kind TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    payload_json TEXT NOT NULL DEFAULT '{}',
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 3,
    error_msg TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_brain_jobs_status ON brain_jobs (status, updated_at ASC);
CREATE INDEX IF NOT EXISTS idx_brain_jobs_user ON brain_jobs (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS brain_chunks (
    user_id TEXT NOT NULL,
    note_id TEXT NOT NULL,
    chunk_idx INTEGER NOT NULL,
    heading TEXT NOT NULL DEFAULT '',
    anchor TEXT NOT NULL DEFAULT '',
    anchor_label TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL,
    text_hash TEXT NOT NULL,
    token_est INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, note_id, chunk_idx)
);
CREATE INDEX IF NOT EXISTS idx_brain_chunks_user ON brain_chunks (user_id, note_id);

CREATE VIRTUAL TABLE IF NOT EXISTS brain_chunks_fts USING fts5(
    user_id UNINDEXED,
    note_id UNINDEXED,
    chunk_idx UNINDEXED,
    heading,
    content,
    tokenize='unicode61 remove_diacritics 2'
);

CREATE TABLE IF NOT EXISTS brain_views (
    user_id TEXT NOT NULL,
    note_id TEXT NOT NULL,
    view_count INTEGER NOT NULL DEFAULT 0,
    last_viewed_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (user_id, note_id)
);

CREATE TABLE IF NOT EXISTS brain_zoom_cache (
    user_id TEXT NOT NULL,
    note_id TEXT NOT NULL,
    zoom_kind TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, note_id, zoom_kind)
);
""" + THEME_SCHEMA_SQL


def get_index_db_path(brain_data_dir: Path) -> Path:
    root = brain_data_dir.resolve()
    root.mkdir(parents=True, exist_ok=True)
    return root / "brain_index.db"


@contextmanager
def connect_brain_db(brain_data_dir: Path) -> Iterator[sqlite3.Connection]:
    db_path = get_index_db_path(brain_data_dir)
    db_id = str(db_path)
    with _DB_LOCK:
        conn = sqlite3.connect(db_id, timeout=15.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        conn.execute("PRAGMA busy_timeout=15000")
        conn.execute("PRAGMA mmap_size=0")
        if db_id not in _INITIALIZED_DBS:
            conn.executescript(_SCHEMA_SQL)
            _INITIALIZED_DBS.add(db_id)
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()


def _resolve_user_links(conn: sqlite3.Connection, user_id: str) -> None:
    """Résout target_note_id sur tous les liens d'un utilisateur (par ID, titre ou stem)."""
    rows = conn.execute(
        "SELECT note_id, title, rel_path FROM brain_notes WHERE user_id = ?",
        (user_id,),
    ).fetchall()
    lookup: dict[str, str] = {}
    for row in rows:
        nid = str(row["note_id"])
        title = str(row["title"]).strip().lower()
        rel = str(row["rel_path"]).strip().lower()
        stem = Path(rel).stem.lower()
        lookup[nid.lower()] = nid
        if title:
            lookup.setdefault(title, nid)
        if rel:
            lookup.setdefault(rel, nid)
            if rel.endswith(".md"):
                lookup.setdefault(rel[:-3], nid)
        if stem:
            lookup.setdefault(stem, nid)

    link_rows = conn.execute(
        "SELECT id, target_raw, target_note_id FROM brain_links WHERE user_id = ?",
        (user_id,),
    ).fetchall()
    updates: list[tuple[str | None, int]] = []
    for lrow in link_rows:
        raw = str(lrow["target_raw"]).split("#", 1)[0].strip().lower()
        resolved = lookup.get(raw)
        if not resolved and raw.endswith(".md"):
            resolved = lookup.get(raw[:-3])
        if resolved != lrow["target_note_id"]:
            updates.append((resolved, int(lrow["id"])))
    if updates:
        conn.executemany("UPDATE brain_links SET target_note_id = ? WHERE id = ?", updates)


def _upsert_note_in_conn(conn: sqlite3.Connection, user_id: str, note: ParsedNote, mtime: float) -> None:
    task_total = len(note.tasks)
    task_done = sum(1 for t in note.tasks if t.checked)
    now = utc_now_iso()
    created_at = note.created_at or now
    updated_at = note.updated_at or now

    conn.execute(
        "DELETE FROM brain_notes WHERE user_id = ? AND rel_path = ? AND note_id != ?",
        (user_id, note.rel_path, note.note_id),
    )

    conn.execute(
        """
        INSERT INTO brain_notes (
            user_id, note_id, rel_path, folder, title, status, note_type,
            date_str, order_num, kanban_column, project,
            source_conversation_id, source_message_id, frontmatter_json,
            sha256, word_count, task_total, task_done, mtime, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, note_id) DO UPDATE SET
            rel_path=excluded.rel_path,
            folder=excluded.folder,
            title=excluded.title,
            status=excluded.status,
            note_type=excluded.note_type,
            date_str=excluded.date_str,
            order_num=excluded.order_num,
            kanban_column=excluded.kanban_column,
            project=excluded.project,
            source_conversation_id=excluded.source_conversation_id,
            source_message_id=excluded.source_message_id,
            frontmatter_json=excluded.frontmatter_json,
            sha256=excluded.sha256,
            word_count=excluded.word_count,
            task_total=excluded.task_total,
            task_done=excluded.task_done,
            mtime=excluded.mtime,
            updated_at=excluded.updated_at
        """,
        (
            user_id,
            note.note_id,
            note.rel_path,
            note.folder,
            note.title,
            note.status,
            note.note_type,
            note.date_str,
            note.order_num,
            note.kanban_column,
            note.project,
            note.source_conversation_id,
            note.source_message_id,
            json.dumps(note.frontmatter, ensure_ascii=False, default=str),
            note.sha256,
            note.word_count,
            task_total,
            task_done,
            mtime,
            created_at,
            updated_at,
        ),
    )

    conn.execute("DELETE FROM brain_notes_fts WHERE user_id = ? AND note_id = ?", (user_id, note.note_id))
    conn.execute(
        "INSERT INTO brain_notes_fts (user_id, note_id, title, body, tags) VALUES (?, ?, ?, ?, ?)",
        (user_id, note.note_id, note.title, note.body, " ".join(note.tags)),
    )

    conn.execute("DELETE FROM brain_tags WHERE user_id = ? AND note_id = ?", (user_id, note.note_id))
    if note.tags:
        conn.executemany(
            "INSERT OR IGNORE INTO brain_tags (user_id, note_id, tag) VALUES (?, ?, ?)",
            [(user_id, note.note_id, tag) for tag in note.tags],
        )

    conn.execute("DELETE FROM brain_links WHERE user_id = ? AND source_note_id = ?", (user_id, note.note_id))
    if note.links:
        conn.executemany(
            """
            INSERT INTO brain_links (user_id, source_note_id, target_raw, target_note_id, relation_type, alias, context)
            VALUES (?, ?, ?, NULL, ?, ?, ?)
            """,
            [
                (user_id, note.note_id, lnk.target_raw, lnk.relation_type, lnk.alias, lnk.context)
                for lnk in note.links
            ],
        )

    conn.execute("DELETE FROM brain_tasks WHERE user_id = ? AND note_id = ?", (user_id, note.note_id))
    if note.tasks:
        conn.executemany(
            """
            INSERT INTO brain_tasks (user_id, note_id, line_no, text, checked, due_date, priority)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (user_id, note.note_id, t.line_no, t.text, 1 if t.checked else 0, t.due_date, t.priority)
                for t in note.tasks
            ],
        )

    from .brain_chunks import upsert_chunks_in_conn

    upsert_chunks_in_conn(conn, user_id, note.note_id, note.title, note.body)


def upsert_indexed_note(brain_data_dir: Path, user_id: str, note: ParsedNote, mtime: float) -> None:
    with connect_brain_db(brain_data_dir) as conn:
        _upsert_note_in_conn(conn, user_id, note, mtime)
        _resolve_user_links(conn, user_id)
        refresh_user_themes(conn, user_id)


def delete_indexed_note(brain_data_dir: Path, user_id: str, note_id: str) -> None:
    with connect_brain_db(brain_data_dir) as conn:
        conn.execute("DELETE FROM brain_notes WHERE user_id = ? AND note_id = ?", (user_id, note_id))
        conn.execute("DELETE FROM brain_notes_fts WHERE user_id = ? AND note_id = ?", (user_id, note_id))
        conn.execute("DELETE FROM brain_tags WHERE user_id = ? AND note_id = ?", (user_id, note_id))
        conn.execute("DELETE FROM brain_links WHERE user_id = ? AND source_note_id = ?", (user_id, note_id))
        conn.execute("UPDATE brain_links SET target_note_id = NULL WHERE user_id = ? AND target_note_id = ?", (user_id, note_id))
        conn.execute("DELETE FROM brain_tasks WHERE user_id = ? AND note_id = ?", (user_id, note_id))
        conn.execute("DELETE FROM brain_chunks WHERE user_id = ? AND note_id = ?", (user_id, note_id))
        conn.execute("DELETE FROM brain_chunks_fts WHERE user_id = ? AND note_id = ?", (user_id, note_id))
        conn.execute("DELETE FROM brain_embeddings WHERE user_id = ? AND note_id = ?", (user_id, note_id))
        conn.execute("DELETE FROM brain_views WHERE user_id = ? AND note_id = ?", (user_id, note_id))
        conn.execute("DELETE FROM brain_zoom_cache WHERE user_id = ? AND note_id = ?", (user_id, note_id))
        refresh_user_themes(conn, user_id)


def sync_user_vault(brain_data_dir: Path, user_id: str, *, force: bool = False) -> dict[str, int]:
    """Synchronise incrémentalement les fichiers .md sur disque vers brain_index.db."""
    vault_root = get_user_vault_root(brain_data_dir, user_id)
    disk_files = iter_vault_markdown_files(vault_root)
    disk_by_rel = {rel: path for rel, path in disk_files}

    indexed_count = 0
    removed_count = 0

    with connect_brain_db(brain_data_dir) as conn:
        existing_rows = conn.execute(
            "SELECT note_id, rel_path, mtime, sha256 FROM brain_notes WHERE user_id = ?",
            (user_id,),
        ).fetchall()
        existing_by_rel = {str(r["rel_path"]): r for r in existing_rows}

        for rel, row in existing_by_rel.items():
            if rel not in disk_by_rel:
                nid = str(row["note_id"])
                conn.execute("DELETE FROM brain_notes WHERE user_id = ? AND note_id = ?", (user_id, nid))
                conn.execute("DELETE FROM brain_notes_fts WHERE user_id = ? AND note_id = ?", (user_id, nid))
                conn.execute("DELETE FROM brain_tags WHERE user_id = ? AND note_id = ?", (user_id, nid))
                conn.execute("DELETE FROM brain_links WHERE user_id = ? AND source_note_id = ?", (user_id, nid))
                conn.execute("DELETE FROM brain_tasks WHERE user_id = ? AND note_id = ?", (user_id, nid))
                conn.execute("DELETE FROM brain_chunks WHERE user_id = ? AND note_id = ?", (user_id, nid))
                conn.execute("DELETE FROM brain_chunks_fts WHERE user_id = ? AND note_id = ?", (user_id, nid))
                conn.execute("DELETE FROM brain_embeddings WHERE user_id = ? AND note_id = ?", (user_id, nid))
                conn.execute("DELETE FROM brain_views WHERE user_id = ? AND note_id = ?", (user_id, nid))
                removed_count += 1

        for rel, full_path in disk_files:
            try:
                stat = full_path.stat()
            except OSError:
                continue
            prev = existing_by_rel.get(rel)
            if not force and prev is not None and abs(float(prev["mtime"]) - stat.st_mtime) < 0.001:
                continue
            try:
                raw = full_path.read_text(encoding="utf-8")
            except (OSError, UnicodeDecodeError):
                continue
            fallback_id = str(prev["note_id"]) if prev is not None else None
            parsed = parse_note_content(rel, raw, fallback_id=fallback_id)
            if not force and prev is not None and str(prev["sha256"]) == parsed.sha256:
                conn.execute(
                    "UPDATE brain_notes SET mtime = ? WHERE user_id = ? AND note_id = ?",
                    (stat.st_mtime, user_id, parsed.note_id),
                )
                continue
            _upsert_note_in_conn(conn, user_id, parsed, stat.st_mtime)
            indexed_count += 1

        if indexed_count > 0 or removed_count > 0 or force:
            _resolve_user_links(conn, user_id)
            refresh_user_themes(conn, user_id)

        total = int(
            conn.execute("SELECT COUNT(*) FROM brain_notes WHERE user_id = ?", (user_id,)).fetchone()[0]
        )
    return {"indexed": indexed_count, "removed": removed_count, "total": total}


def _build_fts_query(raw_query: str) -> str:
    tokens = _FTS_TOKEN_RE.findall((raw_query or "").strip())
    if not tokens:
        return ""
    return " ".join(f'"{tok}"*' for tok in tokens[:12])


def _compute_entropy_opacity(
    *,
    pinned: bool,
    status: str,
    folder: str,
    updated_at: str,
    last_viewed_at: str,
) -> float:
    """Calcule l'opacité d'entropie visuelle (`0.52..1.0`) pour les notes froides non épinglées."""
    if pinned or status in {"evergreen", "archive"} or folder.lower() == "journal":
        return 1.0
    ref_iso = last_viewed_at or updated_at
    if not ref_iso:
        return 1.0
    try:
        dt = datetime.fromisoformat(ref_iso.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return 1.0
    age_days = max(0.0, (datetime.now(timezone.utc) - dt).total_seconds() / 86400.0)
    if age_days <= 90.0:
        return 1.0
    if age_days >= 365.0:
        return 0.52
    ratio = (age_days - 90.0) / (365.0 - 90.0)
    return round(1.0 - ratio * 0.48, 2)


def record_note_view(brain_data_dir: Path, user_id: str, note_id: str) -> dict[str, Any]:
    """Incrémente le compteur de consultation hors Git (`brain_views`) sans toucher le fichier `.md`."""
    now_iso = utc_now_iso()
    with connect_brain_db(brain_data_dir) as conn:
        conn.execute(
            """
            INSERT INTO brain_views (user_id, note_id, view_count, last_viewed_at)
            VALUES (?, ?, 1, ?)
            ON CONFLICT(user_id, note_id) DO UPDATE SET
                view_count = brain_views.view_count + 1,
                last_viewed_at = excluded.last_viewed_at
            """,
            (user_id, note_id, now_iso),
        )
        row = conn.execute(
            "SELECT view_count, last_viewed_at FROM brain_views WHERE user_id = ? AND note_id = ?",
            (user_id, note_id),
        ).fetchone()
    return {
        "view_count": int(row["view_count"]) if row else 1,
        "last_viewed_at": str(row["last_viewed_at"]) if row else now_iso,
    }


def _row_to_note_summary(
    row: sqlite3.Row,
    tags: list[str],
    snippet: str = "",
    view_info: tuple[int, str] = (0, ""),
) -> dict[str, Any]:
    pinned = False
    cover_url = ""
    media_status = ""
    archived_at = ""
    source_type = ""
    try:
        fm = json.loads(str(row["frontmatter_json"] or "{}"))
        if isinstance(fm, dict):
            pinned = bool(fm.get("pinned"))
            archived_at = str(fm.get("archived_at") or "")
            source_type = str(fm.get("source_type") or "")
            atts = fm.get("attachments")
            if isinstance(atts, list):
                for att in atts:
                    if not isinstance(att, dict):
                        continue
                    if not media_status and att.get("status"):
                        media_status = str(att.get("status"))
                    a_url = str(att.get("asset_url") or "")
                    a_mime = str(att.get("mime") or "")
                    vid = str(att.get("video_id") or "")
                    if not cover_url and a_mime.startswith("image/") and a_url:
                        cover_url = a_url
                    elif not cover_url and vid:
                        cover_url = f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
    except json.JSONDecodeError:
        pinned = False

    view_count, last_viewed_at = view_info
    status_s = str(row["status"])
    folder_s = str(row["folder"])
    updated_s = str(row["updated_at"])
    entropy_opacity = _compute_entropy_opacity(
        pinned=pinned,
        status=status_s,
        folder=folder_s,
        updated_at=updated_s,
        last_viewed_at=last_viewed_at,
    )
    return {
        "note_id": str(row["note_id"]),
        "rel_path": str(row["rel_path"]),
        "folder": folder_s,
        "title": str(row["title"]),
        "status": status_s,
        "note_type": str(row["note_type"]),
        "tags": tags,
        "date": str(row["date_str"]),
        "order": row["order_num"],
        "kanban_column": str(row["kanban_column"]),
        "project": str(row["project"]),
        "pinned": pinned,
        "source_conversation_id": str(row["source_conversation_id"]),
        "source_message_id": str(row["source_message_id"]),
        "word_count": int(row["word_count"]),
        "task_total": int(row["task_total"]),
        "task_done": int(row["task_done"]),
        "created_at": str(row["created_at"]),
        "updated_at": updated_s,
        "snippet": snippet,
        "view_count": view_count,
        "last_viewed_at": last_viewed_at,
        "entropy_opacity": entropy_opacity,
        "cover_url": cover_url,
        "media_status": media_status,
        "archived_at": archived_at,
        "source_type": source_type,
    }


def _fetch_tags_map(conn: sqlite3.Connection, user_id: str, note_ids: list[str]) -> dict[str, list[str]]:
    if not note_ids:
        return {}
    placeholders = ",".join("?" for _ in note_ids)
    rows = conn.execute(
        f"SELECT note_id, tag FROM brain_tags WHERE user_id = ? AND note_id IN ({placeholders}) ORDER BY tag",
        [user_id, *note_ids],
    ).fetchall()
    result: dict[str, list[str]] = {}
    for row in rows:
        result.setdefault(str(row["note_id"]), []).append(str(row["tag"]))
    return result


def list_indexed_notes(
    brain_data_dir: Path,
    user_id: str,
    *,
    folder: str | None = None,
    tag: str | None = None,
    status: str | None = None,
    note_type: str | None = None,
    project: str | None = None,
    query: str | None = None,
    limit: int = 200,
) -> list[dict[str, Any]]:
    safe_limit = max(1, min(limit, 500))
    fts_q = _build_fts_query(query or "")

    with connect_brain_db(brain_data_dir) as conn:
        clauses = ["n.user_id = ?"]
        params: list[Any] = [user_id]

        if folder is not None and folder != "":
            clean_folder = folder.strip().strip("/")
            clauses.append("(n.folder = ? OR n.folder LIKE ?)")
            params.extend([clean_folder, f"{clean_folder}/%"])
        if status:
            clauses.append("n.status = ?")
            params.append(status.strip().lower())
        if note_type:
            clauses.append("n.note_type = ?")
            params.append(note_type.strip().lower())
        if project:
            clauses.append("n.project = ?")
            params.append(project.strip())
        if tag:
            clauses.append(
                "EXISTS (SELECT 1 FROM brain_tags t WHERE t.user_id = n.user_id AND t.note_id = n.note_id AND t.tag = ?)"
            )
            params.append(tag.strip().lstrip("#").lower())

        where_sql = " AND ".join(clauses)
        if fts_q:
            sql = f"""
                SELECT n.*, snippet(brain_notes_fts, 3, '«', '»', '…', 20) AS fts_snippet
                FROM brain_notes_fts
                JOIN brain_notes n ON n.user_id = brain_notes_fts.user_id AND n.note_id = brain_notes_fts.note_id
                WHERE brain_notes_fts MATCH ? AND {where_sql}
                ORDER BY bm25(brain_notes_fts, 0.0, 0.0, 5.0, 1.0, 2.5)
                LIMIT ?
            """
            rows = conn.execute(sql, [fts_q, *params, safe_limit]).fetchall()
        else:
            sql = f"""
                SELECT n.*, '' AS fts_snippet
                FROM brain_notes n
                WHERE {where_sql}
                ORDER BY n.updated_at DESC, n.title ASC
                LIMIT ?
            """
            rows = conn.execute(sql, [*params, safe_limit]).fetchall()

        note_ids = [str(r["note_id"]) for r in rows]
        tags_map = _fetch_tags_map(conn, user_id, note_ids)
        views_map: dict[str, tuple[int, str]] = {}
        if note_ids:
            placeholders = ",".join("?" for _ in note_ids)
            vrows = conn.execute(
                f"SELECT note_id, view_count, last_viewed_at FROM brain_views WHERE user_id = ? AND note_id IN ({placeholders})",
                [user_id, *note_ids],
            ).fetchall()
            for vr in vrows:
                views_map[str(vr["note_id"])] = (int(vr["view_count"]), str(vr["last_viewed_at"]))
        return [
            _row_to_note_summary(
                r,
                tags_map.get(str(r["note_id"]), []),
                str(r["fts_snippet"] or ""),
                views_map.get(str(r["note_id"]), (0, "")),
            )
            for r in rows
        ]


def get_indexed_note_row(brain_data_dir: Path, user_id: str, note_id: str) -> sqlite3.Row | None:
    with connect_brain_db(brain_data_dir) as conn:
        return conn.execute(
            "SELECT * FROM brain_notes WHERE user_id = ? AND note_id = ?",
            (user_id, note_id),
        ).fetchone()


def get_tree_summary(brain_data_dir: Path, user_id: str) -> dict[str, Any]:
    with connect_brain_db(brain_data_dir) as conn:
        folder_rows = conn.execute(
            "SELECT folder, COUNT(*) AS cnt FROM brain_notes WHERE user_id = ? GROUP BY folder ORDER BY folder",
            (user_id,),
        ).fetchall()
        tag_rows = conn.execute(
            "SELECT tag, COUNT(*) AS cnt FROM brain_tags WHERE user_id = ? GROUP BY tag ORDER BY cnt DESC, tag ASC",
            (user_id,),
        ).fetchall()
        status_rows = conn.execute(
            "SELECT status, COUNT(*) AS cnt FROM brain_notes WHERE user_id = ? GROUP BY status",
            (user_id,),
        ).fetchall()
        project_rows = conn.execute(
            "SELECT project, COUNT(*) AS cnt FROM brain_notes WHERE user_id = ? AND project != '' GROUP BY project ORDER BY project",
            (user_id,),
        ).fetchall()
        totals = conn.execute(
            """
            SELECT COUNT(*) AS notes_count,
                   COALESCE(SUM(task_total), 0) AS task_total,
                   COALESCE(SUM(task_done), 0) AS task_done
            FROM brain_notes WHERE user_id = ?
            """,
            (user_id,),
        ).fetchone()
        pending_patches = int(
            conn.execute(
                "SELECT COUNT(*) FROM brain_patches WHERE user_id = ? AND status = 'pending'",
                (user_id,),
            ).fetchone()[0]
        )

    return {
        "folders": [{"path": str(r["folder"]), "count": int(r["cnt"])} for r in folder_rows],
        "tags": [{"tag": str(r["tag"]), "count": int(r["cnt"])} for r in tag_rows],
        "statuses": {str(r["status"]): int(r["cnt"]) for r in status_rows},
        "projects": [{"project": str(r["project"]), "count": int(r["cnt"])} for r in project_rows],
        "notes_count": int(totals["notes_count"]) if totals else 0,
        "task_total": int(totals["task_total"]) if totals else 0,
        "task_done": int(totals["task_done"]) if totals else 0,
        "pending_patches": pending_patches,
    }


def get_note_links(brain_data_dir: Path, user_id: str, note_id: str) -> dict[str, list[dict[str, Any]]]:
    with connect_brain_db(brain_data_dir) as conn:
        out_rows = conn.execute(
            """
            SELECT l.target_raw, l.target_note_id, l.relation_type, l.alias, l.context,
                   n.title AS target_title, n.rel_path AS target_rel_path, n.status AS target_status
            FROM brain_links l
            LEFT JOIN brain_notes n ON n.user_id = l.user_id AND n.note_id = l.target_note_id
            WHERE l.user_id = ? AND l.source_note_id = ?
            ORDER BY l.id ASC
            """,
            (user_id, note_id),
        ).fetchall()

        in_rows = conn.execute(
            """
            SELECT l.source_note_id, l.relation_type, l.alias, l.context,
                   n.title AS source_title, n.rel_path AS source_rel_path, n.status AS source_status
            FROM brain_links l
            JOIN brain_notes n ON n.user_id = l.user_id AND n.note_id = l.source_note_id
            WHERE l.user_id = ? AND l.target_note_id = ?
            ORDER BY n.updated_at DESC
            """,
            (user_id, note_id),
        ).fetchall()

    outgoing = [
        {
            "target_raw": str(r["target_raw"]),
            "target_note_id": str(r["target_note_id"]) if r["target_note_id"] else None,
            "target_title": str(r["target_title"]) if r["target_title"] else str(r["target_raw"]),
            "target_rel_path": str(r["target_rel_path"]) if r["target_rel_path"] else None,
            "target_status": str(r["target_status"]) if r["target_status"] else None,
            "relation_type": str(r["relation_type"]),
            "alias": str(r["alias"]),
            "context": str(r["context"]),
            "resolved": r["target_note_id"] is not None,
        }
        for r in out_rows
    ]
    backlinks = [
        {
            "source_note_id": str(r["source_note_id"]),
            "source_title": str(r["source_title"]),
            "source_rel_path": str(r["source_rel_path"]),
            "source_status": str(r["source_status"]),
            "relation_type": str(r["relation_type"]),
            "alias": str(r["alias"]),
            "context": str(r["context"]),
        }
        for r in in_rows
    ]
    return {"outgoing": outgoing, "backlinks": backlinks}


def get_subgraph(
    brain_data_dir: Path,
    user_id: str,
    *,
    center_note_id: str | None = None,
    depth: int = 1,
    folder: str | None = None,
    tag: str | None = None,
    note_ids: list[str] | None = None,
    max_nodes: int = 120,
) -> dict[str, Any]:
    """Extrait un graphe complet ou un sous-graphe confiné (BFS 1..2 sauts, dossier, tag ou sélection)."""
    safe_depth = max(0, min(depth, 3))
    safe_max = max(1, min(max_nodes, 300))

    with connect_brain_db(brain_data_dir) as conn:
        selected_ids: set[str] = set()

        if center_note_id:
            adj: dict[str, set[str]] = {}
            all_edges = conn.execute(
                "SELECT source_note_id, target_note_id FROM brain_links WHERE user_id = ? AND target_note_id IS NOT NULL",
                (user_id,),
            ).fetchall()
            for e in all_edges:
                s, t = str(e["source_note_id"]), str(e["target_note_id"])
                adj.setdefault(s, set()).add(t)
                adj.setdefault(t, set()).add(s)

            queue: deque[tuple[str, int]] = deque([(center_note_id, 0)])
            selected_ids.add(center_note_id)
            while queue and len(selected_ids) < safe_max:
                curr, dist = queue.popleft()
                if dist >= safe_depth:
                    continue
                for nxt in sorted(adj.get(curr, ())):
                    if nxt not in selected_ids:
                        selected_ids.add(nxt)
                        if len(selected_ids) >= safe_max:
                            break
                        queue.append((nxt, dist + 1))
        elif note_ids:
            selected_ids = {nid.strip() for nid in note_ids if nid and nid.strip()}
        elif folder or tag:
            notes = list_indexed_notes(brain_data_dir, user_id, folder=folder, tag=tag, limit=safe_max)
            selected_ids = {n["note_id"] for n in notes}
        else:
            rows = conn.execute(
                "SELECT note_id FROM brain_notes WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?",
                (user_id, safe_max),
            ).fetchall()
            selected_ids = {str(r["note_id"]) for r in rows}

        if not selected_ids:
            return {"nodes": [], "edges": []}

        id_list = sorted(selected_ids)
        placeholders = ",".join("?" for _ in id_list)
        node_rows = conn.execute(
            f"SELECT * FROM brain_notes WHERE user_id = ? AND note_id IN ({placeholders})",
            [user_id, *id_list],
        ).fetchall()
        tags_map = _fetch_tags_map(conn, user_id, [str(r["note_id"]) for r in node_rows])
        valid_ids = {str(r["note_id"]) for r in node_rows}

        edge_rows = conn.execute(
            f"""
            SELECT source_note_id, target_note_id, relation_type, alias
            FROM brain_links
            WHERE user_id = ?
              AND source_note_id IN ({placeholders})
              AND target_note_id IN ({placeholders})
            """,
            [user_id, *id_list, *id_list],
        ).fetchall()

        nodes = [
            {
                "id": str(r["note_id"]),
                "title": str(r["title"]),
                "rel_path": str(r["rel_path"]),
                "folder": str(r["folder"]),
                "status": str(r["status"]),
                "note_type": str(r["note_type"]),
                "project": str(r["project"]),
                "tags": tags_map.get(str(r["note_id"]), []),
                "is_center": str(r["note_id"]) == center_note_id,
            }
            for r in node_rows
        ]
        edges = [
            {
                "source": str(e["source_note_id"]),
                "target": str(e["target_note_id"]),
                "relation_type": str(e["relation_type"]),
                "alias": str(e["alias"]),
            }
            for e in edge_rows
            if str(e["source_note_id"]) in valid_ids and str(e["target_note_id"]) in valid_ids
        ]
    return {"nodes": nodes, "edges": edges}


def analyze_graph_impact(
    brain_data_dir: Path,
    user_id: str,
    note_id: str,
    *,
    max_depth: int = 3,
) -> dict[str, Any]:
    """Analyse déterministe d'impact : quelles notes dépendent de `note_id` ou sont causées/précédées par elle."""
    safe_depth = max(1, min(max_depth, 5))
    with connect_brain_db(brain_data_dir) as conn:
        root_row = conn.execute(
            "SELECT note_id, title, rel_path, status FROM brain_notes WHERE user_id = ? AND note_id = ?",
            (user_id, note_id),
        ).fetchone()
        if not root_row:
            return {"root": None, "impacted": [], "contradictions": []}

        all_links = conn.execute(
            """
            SELECT source_note_id, target_note_id, relation_type, context
            FROM brain_links
            WHERE user_id = ? AND target_note_id IS NOT NULL
            """,
            (user_id,),
        ).fetchall()

        impact_adj: dict[str, list[tuple[str, str, str]]] = {}
        contradiction_ids: list[tuple[str, str]] = []
        for lnk in all_links:
            src, tgt, rel = str(lnk["source_note_id"]), str(lnk["target_note_id"]), str(lnk["relation_type"])
            ctx = str(lnk["context"])
            if rel == "depends_on":
                impact_adj.setdefault(tgt, []).append((src, "depends_on", ctx))
            elif rel in {"causes", "precedes"}:
                impact_adj.setdefault(src, []).append((tgt, rel, ctx))
            elif rel == "contradicts":
                if src == note_id:
                    contradiction_ids.append((tgt, ctx))
                elif tgt == note_id:
                    contradiction_ids.append((src, ctx))

        visited: dict[str, tuple[int, str, str]] = {}
        queue: deque[tuple[str, int]] = deque([(note_id, 0)])
        seen = {note_id}
        while queue:
            curr, dist = queue.popleft()
            if dist >= safe_depth:
                continue
            for nxt, rel, ctx in impact_adj.get(curr, ()):
                if nxt not in seen:
                    seen.add(nxt)
                    visited[nxt] = (dist + 1, rel, ctx)
                    queue.append((nxt, dist + 1))

        lookup_ids = list(set(visited) | {cid for cid, _ in contradiction_ids})
        meta: dict[str, sqlite3.Row] = {}
        if lookup_ids:
            ph = ",".join("?" for _ in lookup_ids)
            for row in conn.execute(
                f"SELECT note_id, title, rel_path, status FROM brain_notes WHERE user_id = ? AND note_id IN ({ph})",
                [user_id, *lookup_ids],
            ).fetchall():
                meta[str(row["note_id"])] = row

    impacted = []
    for nid, (dist, rel, ctx) in sorted(visited.items(), key=lambda item: (item[1][0], item[0])):
        row = meta.get(nid)
        if not row:
            continue
        impacted.append(
            {
                "note_id": nid,
                "title": str(row["title"]),
                "rel_path": str(row["rel_path"]),
                "status": str(row["status"]),
                "hops": dist,
                "relation_type": rel,
                "context": ctx,
            }
        )

    contradictions = []
    for cid, ctx in contradiction_ids:
        row = meta.get(cid)
        if not row:
            continue
        contradictions.append(
            {
                "note_id": cid,
                "title": str(row["title"]),
                "rel_path": str(row["rel_path"]),
                "status": str(row["status"]),
                "context": ctx,
            }
        )

    return {
        "root": {
            "note_id": str(root_row["note_id"]),
            "title": str(root_row["title"]),
            "rel_path": str(root_row["rel_path"]),
            "status": str(root_row["status"]),
        },
        "impacted": impacted,
        "contradictions": contradictions,
    }


def list_orphan_notes(brain_data_dir: Path, user_id: str) -> list[dict[str, Any]]:
    with connect_brain_db(brain_data_dir) as conn:
        rows = conn.execute(
            """
            SELECT n.*
            FROM brain_notes n
            WHERE n.user_id = ?
              AND NOT EXISTS (
                  SELECT 1 FROM brain_links l
                  WHERE l.user_id = n.user_id
                    AND (l.source_note_id = n.note_id AND l.target_note_id IS NOT NULL)
              )
              AND NOT EXISTS (
                  SELECT 1 FROM brain_links l
                  WHERE l.user_id = n.user_id AND l.target_note_id = n.note_id
              )
            ORDER BY n.updated_at DESC
            """,
            (user_id,),
        ).fetchall()
        tags_map = _fetch_tags_map(conn, user_id, [str(r["note_id"]) for r in rows])
        return [_row_to_note_summary(r, tags_map.get(str(r["note_id"]), [])) for r in rows]
