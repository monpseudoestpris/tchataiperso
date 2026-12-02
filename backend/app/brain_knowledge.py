"""Base de Connaissances & Enseignements classée par thèmes, extraite à la demande (Deuxième Cerveau).

- Stockage indexé SQLite (`brain_knowledge_items`, isolé par `user_id`) dans `brain_index.sqlite3`.
- Miroir souverain portable `<vault>/knowledge/base.json` inclus dans l'export ZIP.
- Extraction à la demande via `google/gemini-4-hydrogen` (`reasoning_effort="low"`) + repli déterministe hors-ligne.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import re
from typing import Any

from .brain_git import commit_vault_changes
from .brain_index import connect_brain_db, get_indexed_note_row, list_indexed_notes
from .brain_triage import (
    BRAIN_PRIMARY_MODEL,
    _extract_source_text_for_summary,
    call_brain_fast_llm,
    sanitize_brain_text,
)
from .brain_vault import (
    get_user_vault_root,
    parse_note_content,
    resolve_vault_file,
    utc_now_iso,
    write_text_atomic,
)
from .courses_router_ai import extract_json_object

KNOWLEDGE_KINDS: tuple[str, ...] = (
    "enseignement",
    "concept",
    "principe",
    "methode",
    "chiffre_cle",
    "attention",
)
_VALID_KINDS = set(KNOWLEDGE_KINDS)
_FENCED_CODE_RE = re.compile(r"```[\s\S]*?```")
_HEADING_RE = re.compile(r"^(#{1,4})\s+(.+)$")

_KNOWLEDGE_DDL = """
CREATE TABLE IF NOT EXISTS brain_knowledge_items (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    note_id TEXT NOT NULL,
    note_title TEXT NOT NULL,
    theme TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'enseignement',
    title TEXT NOT NULL,
    summary TEXT NOT NULL,
    application TEXT NOT NULL DEFAULT '',
    quote TEXT NOT NULL DEFAULT '',
    tags_json TEXT NOT NULL DEFAULT '[]',
    confidence TEXT NOT NULL DEFAULT 'haute',
    pinned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_brain_knowledge_user_theme
    ON brain_knowledge_items(user_id, theme, pinned DESC, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_brain_knowledge_user_note
    ON brain_knowledge_items(user_id, note_id);
"""


def _ensure_knowledge_schema(conn: Any) -> None:
    conn.executescript(_KNOWLEDGE_DDL)


def _normalize_theme(raw: str, fallback: str = "Général") -> str:
    cleaned = sanitize_brain_text(raw or "").strip(" #-*•:\t\n")
    cleaned = re.sub(r"\s+", " ", cleaned)
    if not cleaned:
        return fallback
    return (cleaned[0].upper() + cleaned[1:])[:56]


def _normalize_kind(raw: str) -> str:
    val = (raw or "").strip().lower().replace("é", "e").replace("è", "e").replace(" ", "_")
    if val in _VALID_KINDS:
        return val
    if "concept" in val or "defin" in val:
        return "concept"
    if "princ" in val or "regle" in val or "loi" in val:
        return "principe"
    if "meth" in val or "etap" in val or "proc" in val:
        return "methode"
    if "chif" in val or "stat" in val or "metri" in val:
        return "chiffre_cle"
    if "atten" in val or "risqu" in val or "piege" in val or "biais" in val:
        return "attention"
    return "enseignement"


def _make_item_id(user_id: str, note_id: str, title: str) -> str:
    norm = re.sub(r"\W+", " ", title.lower()).strip()
    digest = hashlib.sha256(f"{user_id}|{note_id}|{norm}".encode("utf-8")).hexdigest()[:20]
    return f"kn_{digest}"


def _serialize_row(row: Any) -> dict[str, Any]:
    try:
        tags = json.loads(str(row["tags_json"] or "[]"))
        if not isinstance(tags, list):
            tags = []
    except ValueError:
        tags = []
    return {
        "id": str(row["id"]),
        "note_id": str(row["note_id"]),
        "note_title": str(row["note_title"]),
        "theme": str(row["theme"]),
        "kind": str(row["kind"]),
        "title": str(row["title"]),
        "summary": str(row["summary"]),
        "application": str(row["application"] or ""),
        "quote": str(row["quote"] or ""),
        "tags": [str(t) for t in tags if str(t).strip()],
        "confidence": str(row["confidence"] or "haute"),
        "pinned": bool(row["pinned"]),
        "created_at": str(row["created_at"]),
        "updated_at": str(row["updated_at"]),
    }


def _sync_knowledge_json_mirror(
    brain_data_dir: Path,
    user_id: str,
    *,
    commit_msg: str = "Mise à jour de la base de connaissances",
    git_enabled: bool = True,
) -> None:
    """Écrit le miroir souverain `<vault>/knowledge/base.json` (hors index des notes Markdown)."""
    vault_root = get_user_vault_root(brain_data_dir, user_id)
    with connect_brain_db(brain_data_dir) as conn:
        _ensure_knowledge_schema(conn)
        rows = conn.execute(
            """
            SELECT * FROM brain_knowledge_items
            WHERE user_id = ?
            ORDER BY pinned DESC, theme ASC, updated_at DESC
            """,
            (user_id,),
        ).fetchall()
    items = [_serialize_row(r) for r in rows]
    rel_path, target = resolve_vault_file(vault_root, "knowledge/base.json", require_ext=".json")
    payload = {
        "version": 1,
        "updated_at": utc_now_iso(),
        "count": len(items),
        "items": items,
    }
    write_text_atomic(target, json.dumps(payload, ensure_ascii=False, indent=2) + "\n")
    commit_vault_changes(vault_root, commit_msg, rel_paths=[rel_path], enabled=git_enabled)


def _extract_local_fallback_items(
    *,
    note_title: str,
    body: str,
    tags: list[str],
    folder: str,
    max_items: int,
) -> list[dict[str, Any]]:
    """Repli déterministe hors-ligne : extrait des enseignements et concepts structurés par thème."""
    cleaned = _FENCED_CODE_RE.sub("", _extract_source_text_for_summary(body) or body or "")
    default_theme = _normalize_theme(tags[0] if tags else (folder if folder and folder != "Inbox" else note_title))

    items: list[dict[str, Any]] = []
    seen_titles: set[str] = set()
    current_theme = default_theme

    for raw_line in cleaned.splitlines():
        s = raw_line.strip()
        if not s or s.startswith(("|", "---", "![", "Source :", "> [!")):
            continue
        hm = _HEADING_RE.match(s)
        if hm:
            h_txt = re.sub(r"^[^\wÀ-ÿ]+", "", hm.group(2)).strip()
            if h_txt and not re.match(r"^(?:Transcript|Synth[èe]se\s+d[ée]taill[ée]e|Connexions|Cartes)", h_txt, re.I):
                current_theme = _normalize_theme(h_txt[:42], fallback=default_theme)
            continue

        # Ligne avec concept en gras `**Terme** : explication`
        bm = re.match(r"^(?:[-*+•]\s+)?\*\*([^*]{3,80})\*\*\s*[:—–-]\s*(.{20,380})$", s)
        if bm:
            t = sanitize_brain_text(bm.group(1)).strip()
            summ = sanitize_brain_text(bm.group(2)).strip()
            norm_k = t.lower()
            if norm_k not in seen_titles:
                seen_titles.add(norm_k)
                items.append(
                    {
                        "theme": current_theme,
                        "kind": "concept",
                        "title": t[:110],
                        "summary": summ[:420],
                        "application": "",
                        "quote": "",
                        "tags": tags[:4],
                        "confidence": "moyenne",
                    }
                )
                if len(items) >= max_items:
                    return items
            continue

        # Phrase informative substantielle
        plain = sanitize_brain_text(re.sub(r"^(?:[-*+•]|\d+\.)\s+(\[[ xX]\]\s+)?", "", s)).strip()
        plain = re.sub(r"\*\*([^*]+)\*\*", r"\1", plain)
        if 40 <= len(plain) <= 360 and "::" not in plain:
            # Titre court issu des premiers mots
            words = plain.split()
            short_title = " ".join(words[:9]).rstrip(",;:.")
            if len(words) > 9:
                short_title += "…"
            norm_k = short_title.lower()
            if norm_k not in seen_titles:
                seen_titles.add(norm_k)
                kind = "chiffre_cle" if re.search(r"\b\d+\s*(?:%|\$|€|x)\b", plain) else "enseignement"
                items.append(
                    {
                        "theme": current_theme,
                        "kind": kind,
                        "title": short_title[:110],
                        "summary": plain[:420],
                        "application": "",
                        "quote": "",
                        "tags": tags[:4],
                        "confidence": "moyenne",
                    }
                )
                if len(items) >= max_items:
                    return items

    return items


async def _extract_items_for_single_note(
    settings: Any,
    *,
    note_title: str,
    body: str,
    tags: list[str],
    folder: str,
    max_items: int,
) -> tuple[list[dict[str, Any]], bool]:
    source_text = _extract_source_text_for_summary(body) or body
    if len(source_text.strip()) < 25:
        return [], False

    sys_prompt = (
        "Tu es un curateur de base de connaissances personnelle (façon Readwise / Zettelkasten).\n"
        f"Extrais jusqu'à {max_items} connaissances ou enseignements durables, actionnables et autonomes "
        "en français à partir de cette note (cours, audio transcrit, vidéo ou article).\n"
        "Règles strictes :\n"
        "1. Classe chaque élément dans un `theme` court et transversal (1 à 3 mots, ex: « Trading & RSI », « IA & Prompts », « Finance », « Psychologie »).\n"
        "2. Choisis `kind` parmi : `enseignement`, `concept`, `principe`, `methode`, `chiffre_cle`, `attention`.\n"
        "3. `title` : titre clair et mémorable (max 90 car.).\n"
        "4. `summary` : explication précise et autonome (1 à 3 phrases). Écris les montants en texte clair (`58 000 $`, `75 %`), jamais en LaTeX monétaire ; utilise `$...$` uniquement pour de vraies formules.\n"
        "5. `application` : 1 phrase concrète expliquant comment appliquer cet enseignement.\n"
        "6. `quote` : court extrait marquant optionnel (ou chaîne vide).\n"
        "Réponds UNIQUEMENT en JSON strict :\n"
        '{"items": [{"theme": "...", "kind": "enseignement", "title": "...", "summary": "...", "application": "...", "quote": "...", "tags": ["..."]}]}'
    )
    user_prompt = (
        f"Titre : {note_title}\n"
        f"Dossier : {folder or 'Racine'}\n"
        f"Tags existants : {', '.join(tags) or 'aucun'}\n\n"
        f"Contenu :\n{source_text[:18_000]}"
    )

    llm_raw = await call_brain_fast_llm(
        settings,
        sys_prompt,
        user_prompt,
        max_tokens=2600,
        temperature=0.2,
        timeout_seconds=60.0,
    )
    parsed_items: list[dict[str, Any]] = []
    if llm_raw:
        obj = extract_json_object(llm_raw)
        if isinstance(obj, dict) and isinstance(obj.get("items"), list):
            default_theme = _normalize_theme(tags[0] if tags else (folder or note_title))
            for raw_it in obj["items"][:max_items]:
                if not isinstance(raw_it, dict):
                    continue
                title = sanitize_brain_text(str(raw_it.get("title") or "")).strip()[:120]
                summary = sanitize_brain_text(str(raw_it.get("summary") or "")).strip()[:600]
                if not title or not summary:
                    continue
                item_tags = [
                    sanitize_brain_text(str(t)).strip().lower()[:32]
                    for t in (raw_it.get("tags") or tags[:4])
                    if str(t).strip()
                ][:5]
                parsed_items.append(
                    {
                        "theme": _normalize_theme(str(raw_it.get("theme") or ""), fallback=default_theme),
                        "kind": _normalize_kind(str(raw_it.get("kind") or "enseignement")),
                        "title": title,
                        "summary": summary,
                        "application": sanitize_brain_text(str(raw_it.get("application") or "")).strip()[:320],
                        "quote": sanitize_brain_text(str(raw_it.get("quote") or "")).strip()[:240],
                        "tags": item_tags,
                        "confidence": "haute",
                    }
                )
    if parsed_items:
        return parsed_items, True

    return (
        _extract_local_fallback_items(
            note_title=note_title,
            body=body,
            tags=tags,
            folder=folder,
            max_items=max_items,
        ),
        False,
    )


async def extract_knowledge_from_notes(
    settings: Any,
    brain_data_dir: Path,
    user_id: str,
    *,
    note_id: str = "",
    folder: str = "",
    max_items_per_note: int = 8,
    replace_note_items: bool = False,
    git_enabled: bool = True,
) -> dict[str, Any]:
    """Extrait à la demande les connaissances/enseignements d'une note, d'un dossier ou des notes récentes."""
    capped_items = max(1, min(15, int(max_items_per_note)))
    vault_root = get_user_vault_root(brain_data_dir, user_id)

    target_rows: list[dict[str, Any]] = []
    if note_id.strip():
        row = get_indexed_note_row(brain_data_dir, user_id, note_id.strip())
        if row is None:
            raise FileNotFoundError("Note introuvable dans votre coffre.")
        target_rows = [row]
    else:
        all_notes = list_indexed_notes(brain_data_dir, user_id, folder=folder.strip() or None, limit=12)
        target_rows = [n for n in all_notes if n.get("status") != "archive"][:8]

    if not target_rows:
        return {
            "extracted_count": 0,
            "notes_processed": 0,
            "ai_used": False,
            "model": "local-fallback",
            "items": [],
        }

    now = utc_now_iso()
    created_or_updated: list[dict[str, Any]] = []
    any_ai = False
    notes_processed = 0

    for nrow in target_rows:
        nid = str(nrow["note_id"])
        rel_p, fpath = resolve_vault_file(vault_root, str(nrow["rel_path"]), require_ext=".md")
        if not fpath.is_file():
            continue
        parsed = parse_note_content(rel_p, fpath.read_text(encoding="utf-8", errors="replace"), fallback_id=nid)
        extracted, ai_used = await _extract_items_for_single_note(
            settings,
            note_title=parsed.title,
            body=parsed.body,
            tags=parsed.tags,
            folder=parsed.folder,
            max_items=capped_items,
        )
        if ai_used:
            any_ai = True
        notes_processed += 1

        with connect_brain_db(brain_data_dir) as conn:
            _ensure_knowledge_schema(conn)
            if replace_note_items:
                conn.execute(
                    "DELETE FROM brain_knowledge_items WHERE user_id = ? AND note_id = ? AND pinned = 0",
                    (user_id, nid),
                )
            for item in extracted:
                kid = _make_item_id(user_id, nid, item["title"])
                existing = conn.execute(
                    "SELECT created_at, pinned FROM brain_knowledge_items WHERE id = ? AND user_id = ?",
                    (kid, user_id),
                ).fetchone()
                created_at = str(existing["created_at"]) if existing else now
                pinned_int = int(existing["pinned"]) if existing else 0
                conn.execute(
                    """
                    INSERT INTO brain_knowledge_items (
                        id, user_id, note_id, note_title, theme, kind, title, summary,
                        application, quote, tags_json, confidence, pinned, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET
                        note_title = excluded.note_title,
                        theme = excluded.theme,
                        kind = excluded.kind,
                        title = excluded.title,
                        summary = excluded.summary,
                        application = excluded.application,
                        quote = excluded.quote,
                        tags_json = excluded.tags_json,
                        confidence = excluded.confidence,
                        updated_at = excluded.updated_at
                    """,
                    (
                        kid,
                        user_id,
                        nid,
                        parsed.title,
                        item["theme"],
                        item["kind"],
                        item["title"],
                        item["summary"],
                        item["application"],
                        item["quote"],
                        json.dumps(item["tags"], ensure_ascii=False),
                        item["confidence"],
                        pinned_int,
                        created_at,
                        now,
                    ),
                )
                row_saved = conn.execute(
                    "SELECT * FROM brain_knowledge_items WHERE id = ? AND user_id = ?",
                    (kid, user_id),
                ).fetchone()
                if row_saved is not None:
                    created_or_updated.append(_serialize_row(row_saved))

    _sync_knowledge_json_mirror(
        brain_data_dir,
        user_id,
        commit_msg=f"Extraction de {len(created_or_updated)} connaissance(s)",
        git_enabled=git_enabled,
    )
    return {
        "extracted_count": len(created_or_updated),
        "notes_processed": notes_processed,
        "ai_used": any_ai,
        "model": BRAIN_PRIMARY_MODEL if any_ai else "local-fallback",
        "items": created_or_updated,
    }


def list_knowledge_base(
    brain_data_dir: Path,
    user_id: str,
    *,
    theme: str = "",
    kind: str = "",
    query: str = "",
    note_id: str = "",
    pinned_only: bool = False,
) -> dict[str, Any]:
    """Consulte la base de connaissances filtrée et agrégée par thèmes."""
    with connect_brain_db(brain_data_dir) as conn:
        _ensure_knowledge_schema(conn)

        theme_rows = conn.execute(
            """
            SELECT theme, COUNT(*) AS cnt
            FROM brain_knowledge_items
            WHERE user_id = ?
            GROUP BY theme
            ORDER BY cnt DESC, theme ASC
            """,
            (user_id,),
        ).fetchall()
        kind_rows = conn.execute(
            """
            SELECT kind, COUNT(*) AS cnt
            FROM brain_knowledge_items
            WHERE user_id = ?
            GROUP BY kind
            ORDER BY cnt DESC, kind ASC
            """,
            (user_id,),
        ).fetchall()
        totals = conn.execute(
            """
            SELECT COUNT(*) AS total_cnt, COALESCE(SUM(pinned), 0) AS pinned_cnt
            FROM brain_knowledge_items
            WHERE user_id = ?
            """,
            (user_id,),
        ).fetchone()

        clauses = ["user_id = ?"]
        params: list[Any] = [user_id]
        if theme.strip():
            clauses.append("LOWER(theme) = LOWER(?)")
            params.append(theme.strip())
        if kind.strip():
            clauses.append("kind = ?")
            params.append(_normalize_kind(kind))
        if note_id.strip():
            clauses.append("note_id = ?")
            params.append(note_id.strip())
        if pinned_only:
            clauses.append("pinned = 1")
        if query.strip():
            q_like = f"%{query.strip().lower()}%"
            clauses.append(
                "(LOWER(title) LIKE ? OR LOWER(summary) LIKE ? OR LOWER(application) LIKE ? OR LOWER(theme) LIKE ? OR LOWER(note_title) LIKE ?)"
            )
            params.extend([q_like, q_like, q_like, q_like, q_like])

        sql = (
            "SELECT * FROM brain_knowledge_items WHERE "
            + " AND ".join(clauses)
            + " ORDER BY pinned DESC, updated_at DESC LIMIT 300"
        )
        rows = conn.execute(sql, tuple(params)).fetchall()

    return {
        "items": [_serialize_row(r) for r in rows],
        "themes": [{"theme": str(r["theme"]), "count": int(r["cnt"])} for r in theme_rows],
        "kinds": [{"kind": str(r["kind"]), "count": int(r["cnt"])} for r in kind_rows],
        "total_count": int(totals["total_cnt"]) if totals else 0,
        "pinned_count": int(totals["pinned_cnt"]) if totals else 0,
    }


def update_knowledge_item(
    brain_data_dir: Path,
    user_id: str,
    item_id: str,
    *,
    pinned: bool | None = None,
    theme: str | None = None,
    title: str | None = None,
    summary: str | None = None,
    application: str | None = None,
    git_enabled: bool = True,
) -> dict[str, Any]:
    with connect_brain_db(brain_data_dir) as conn:
        _ensure_knowledge_schema(conn)
        row = conn.execute(
            "SELECT * FROM brain_knowledge_items WHERE id = ? AND user_id = ?",
            (item_id, user_id),
        ).fetchone()
        if row is None:
            raise FileNotFoundError("Connaissance introuvable.")

        next_pinned = int(pinned) if pinned is not None else int(row["pinned"])
        next_theme = _normalize_theme(theme, fallback=str(row["theme"])) if theme is not None else str(row["theme"])
        next_title = sanitize_brain_text(title).strip()[:120] if title is not None and title.strip() else str(row["title"])
        next_summary = sanitize_brain_text(summary).strip()[:600] if summary is not None and summary.strip() else str(row["summary"])
        next_app = sanitize_brain_text(application).strip()[:320] if application is not None else str(row["application"])
        now = utc_now_iso()

        conn.execute(
            """
            UPDATE brain_knowledge_items
            SET pinned = ?, theme = ?, title = ?, summary = ?, application = ?, updated_at = ?
            WHERE id = ? AND user_id = ?
            """,
            (next_pinned, next_theme, next_title, next_summary, next_app, now, item_id, user_id),
        )
        updated = conn.execute(
            "SELECT * FROM brain_knowledge_items WHERE id = ? AND user_id = ?",
            (item_id, user_id),
        ).fetchone()
    _sync_knowledge_json_mirror(brain_data_dir, user_id, commit_msg="Édition d'une connaissance", git_enabled=git_enabled)
    return _serialize_row(updated)


def delete_knowledge_item(
    brain_data_dir: Path,
    user_id: str,
    item_id: str,
    *,
    git_enabled: bool = True,
) -> bool:
    with connect_brain_db(brain_data_dir) as conn:
        _ensure_knowledge_schema(conn)
        cur = conn.execute(
            "DELETE FROM brain_knowledge_items WHERE id = ? AND user_id = ?",
            (item_id, user_id),
        )
        deleted = cur.rowcount > 0
    if deleted:
        _sync_knowledge_json_mirror(
            brain_data_dir,
            user_id,
            commit_msg="Suppression d'une connaissance",
            git_enabled=git_enabled,
        )
    return deleted
