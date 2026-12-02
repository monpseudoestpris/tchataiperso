"""Moteur de requêtes dynamiques façon Dataview (DSL déclaratif sûr compilé en SQL paramétré)."""

from __future__ import annotations

import json
from pathlib import Path
import re
from typing import Any

from .brain_index import connect_brain_db

_ALLOWED_NOTE_COLUMNS: dict[str, str] = {
    "title": "n.title",
    "status": "n.status",
    "type": "n.note_type",
    "folder": "n.folder",
    "project": "n.project",
    "date": "n.date_str",
    "order": "n.order_num",
    "kanban_column": "n.kanban_column",
    "word_count": "n.word_count",
    "task_total": "n.task_total",
    "task_done": "n.task_done",
    "created_at": "n.created_at",
    "updated_at": "n.updated_at",
    "rel_path": "n.rel_path",
}

_ALLOWED_OPS = {"=", "!=", "<", "<=", ">", ">=", "~"}
_WHERE_COND_RE = re.compile(
    r"^\s*(!)?([a-zA-Z_][a-zA-Z0-9_]*)(?:\s*(=|!=|<=|>=|<|>|~)\s*(.+?))?\s*$"
)
_SORT_RE = re.compile(r"^\s*([a-zA-Z_][a-zA-Z0-9_]*)(?:\s+(ASC|DESC))?\s*$", re.IGNORECASE)


class BrainQueryError(ValueError):
    """Erreur de syntaxe dans une requête Dataview."""


def _unquote(val: str) -> str:
    s = val.strip()
    if len(s) >= 2 and ((s[0] == '"' and s[-1] == '"') or (s[0] == "'" and s[-1] == "'")):
        return s[1:-1]
    return s


def _parse_scalar(raw: str) -> Any:
    s = raw.strip()
    if s.lower() == "true":
        return True
    if s.lower() == "false":
        return False
    if len(s) >= 2 and ((s[0] == '"' and s[-1] == '"') or (s[0] == "'" and s[-1] == "'")):
        return s[1:-1]
    try:
        return int(s)
    except ValueError:
        pass
    try:
        return float(s)
    except ValueError:
        return s


def _split_clauses(dsl: str) -> dict[str, str]:
    """Découpe une requête Dataview en clauses MODE, FROM, WHERE, SORT, LIMIT."""
    compact = " ".join(line.strip() for line in (dsl or "").splitlines() if line.strip() and not line.strip().startswith("//"))
    if not compact:
        raise BrainQueryError("Requête Dataview vide.")

    pattern = re.compile(r"\b(FROM|WHERE|SORT|LIMIT)\b", re.IGNORECASE)
    matches = list(pattern.finditer(compact))
    head = compact[: matches[0].start()].strip() if matches else compact
    clauses: dict[str, str] = {"HEAD": head}
    for idx, match in enumerate(matches):
        name = match.group(1).upper()
        start = match.end()
        end = matches[idx + 1].start() if idx + 1 < len(matches) else len(compact)
        clauses[name] = compact[start:end].strip()
    return clauses


def execute_brain_query(brain_data_dir: Path, user_id: str, dsl: str) -> dict[str, Any]:
    """Exécute un bloc Dataview (`TABLE|LIST|TASK`) de manière 100 % paramétrée et isolée par `user_id`."""
    clauses = _split_clauses(dsl)
    head = clauses["HEAD"]
    head_parts = head.split(None, 1)
    mode = head_parts[0].upper() if head_parts else ""
    if mode not in {"TABLE", "LIST", "TASK"}:
        raise BrainQueryError("La requête doit commencer par TABLE, LIST ou TASK.")

    requested_cols: list[str] = []
    if mode == "TABLE":
        if len(head_parts) > 1 and head_parts[1].strip():
            requested_cols = [c.strip() for c in head_parts[1].split(",") if c.strip()]
        else:
            requested_cols = ["status", "project", "date"]

    limit = 50
    if "LIMIT" in clauses:
        try:
            limit = max(1, min(int(clauses["LIMIT"]), 200))
        except ValueError as exc:
            raise BrainQueryError("Clause LIMIT invalide.") from exc

    from_expr = clauses.get("FROM", "").strip()
    where_expr = clauses.get("WHERE", "").strip()
    sort_expr = clauses.get("SORT", "").strip()

    with connect_brain_db(brain_data_dir) as conn:
        sql_where = ["n.user_id = ?"]
        params: list[Any] = [user_id]

        # Clause FROM : #tag, "dossier", ou [[Note]] (rétro-liens)
        if from_expr:
            if from_expr.startswith("#"):
                tag = from_expr[1:].strip().lower()
                sql_where.append(
                    "EXISTS (SELECT 1 FROM brain_tags t WHERE t.user_id = n.user_id AND t.note_id = n.note_id AND t.tag = ?)"
                )
                params.append(tag)
            elif from_expr.startswith("[[") and from_expr.endswith("]]"):
                target = from_expr[2:-2].strip().lower()
                sql_where.append(
                    """EXISTS (
                        SELECT 1 FROM brain_links l
                        LEFT JOIN brain_notes tn ON tn.user_id = l.user_id AND tn.note_id = l.target_note_id
                        WHERE l.user_id = n.user_id AND l.source_note_id = n.note_id
                          AND (LOWER(l.target_raw) = ? OR LOWER(COALESCE(tn.title, '')) = ?)
                    )"""
                )
                params.extend([target, target])
            else:
                folder = _unquote(from_expr).strip("/")
                sql_where.append("(n.folder = ? OR n.folder LIKE ?)")
                params.extend([folder, f"{folder}/%"])

        # Clause WHERE (conditions séparées par AND)
        post_filters: list[tuple[str, str, Any]] = []
        task_checked_filter: int | None = None
        if where_expr:
            for raw_cond in re.split(r"\bAND\b", where_expr, flags=re.IGNORECASE):
                m = _WHERE_COND_RE.match(raw_cond)
                if not m:
                    raise BrainQueryError(f"Condition WHERE non supportée : {raw_cond.strip()!r}")
                neg = bool(m.group(1))
                field = m.group(2).strip()
                op = m.group(3)
                raw_val = m.group(4)

                if mode == "TASK" and field == "checked":
                    if op is None:
                        task_checked_filter = 0 if neg else 1
                    else:
                        val = _parse_scalar(raw_val or "")
                        want = 1 if bool(val) else 0
                        if op == "!=":
                            want = 1 - want
                        task_checked_filter = want
                    continue

                if op is None:
                    val_bool = not neg
                    post_filters.append((field, "=", val_bool))
                    continue

                if op not in _ALLOWED_OPS:
                    raise BrainQueryError(f"Opérateur interdit : {op!r}")
                parsed_val = _parse_scalar(raw_val or "")
                col_sql = _ALLOWED_NOTE_COLUMNS.get(field)
                if col_sql:
                    if op == "~":
                        sql_where.append(f"LOWER({col_sql}) LIKE ?")
                        params.append(f"%{str(parsed_val).lower()}%")
                    else:
                        sql_where.append(f"{col_sql} {op} ?")
                        params.append(parsed_val)
                else:
                    # Champ YAML personnalisé filtré en Python après lecture
                    post_filters.append((field, op, parsed_val))

        # Clause SORT
        order_sql = "n.updated_at DESC"
        if sort_expr:
            sm = _SORT_RE.match(sort_expr)
            if not sm:
                raise BrainQueryError(f"Clause SORT invalide : {sort_expr!r}")
            sfield = sm.group(1)
            sdir = (sm.group(2) or "ASC").upper()
            if sfield in _ALLOWED_NOTE_COLUMNS:
                order_sql = f"{_ALLOWED_NOTE_COLUMNS[sfield]} {sdir}"

        where_joined = " AND ".join(sql_where)

        if mode == "TASK":
            task_clauses = [where_joined]
            task_params = list(params)
            if task_checked_filter is not None:
                task_clauses.append("tk.checked = ?")
                task_params.append(task_checked_filter)
            rows = conn.execute(
                f"""
                SELECT tk.line_no, tk.text, tk.checked, tk.due_date, tk.priority,
                       n.note_id, n.title AS note_title, n.folder, n.status
                FROM brain_tasks tk
                JOIN brain_notes n ON n.user_id = tk.user_id AND n.note_id = tk.note_id
                WHERE {' AND '.join(task_clauses)}
                ORDER BY tk.checked ASC, tk.due_date ASC, n.updated_at DESC
                LIMIT ?
                """,
                [*task_params, limit],
            ).fetchall()
            return {
                "mode": "TASK",
                "columns": ["checked", "text", "note_title", "due_date", "priority"],
                "rows": [
                    {
                        "note_id": str(r["note_id"]),
                        "note_title": str(r["note_title"]),
                        "folder": str(r["folder"]),
                        "line_no": int(r["line_no"]),
                        "text": str(r["text"]),
                        "checked": bool(r["checked"]),
                        "due_date": str(r["due_date"]),
                        "priority": str(r["priority"]),
                    }
                    for r in rows
                ],
            }

        note_rows = conn.execute(
            f"SELECT n.* FROM brain_notes n WHERE {where_joined} ORDER BY {order_sql} LIMIT ?",
            [*params, limit * 2 if post_filters else limit],
        ).fetchall()

        results: list[dict[str, Any]] = []
        for row in note_rows:
            try:
                fm = json.loads(str(row["frontmatter_json"] or "{}"))
            except json.JSONDecodeError:
                fm = {}
            if post_filters and not _matches_post_filters(fm, post_filters):
                continue
            item: dict[str, Any] = {
                "note_id": str(row["note_id"]),
                "title": str(row["title"]),
                "rel_path": str(row["rel_path"]),
                "folder": str(row["folder"]),
                "status": str(row["status"]),
                "project": str(row["project"]),
                "date": str(row["date_str"]),
            }
            if mode == "TABLE":
                values: dict[str, Any] = {}
                for col in requested_cols:
                    if col in item:
                        values[col] = item[col]
                    elif col == "type":
                        values[col] = str(row["note_type"])
                    elif col == "order":
                        values[col] = row["order_num"]
                    elif col == "kanban_column":
                        values[col] = str(row["kanban_column"])
                    elif col in {"word_count", "task_total", "task_done"}:
                        values[col] = int(row[col])
                    else:
                        values[col] = fm.get(col)
                item["values"] = values
            results.append(item)
            if len(results) >= limit:
                break

        return {
            "mode": mode,
            "columns": ["title", *requested_cols] if mode == "TABLE" else ["title"],
            "rows": results,
        }


def _matches_post_filters(fm: dict[str, Any], filters: list[tuple[str, str, Any]]) -> bool:
    for field, op, expected in filters:
        actual = fm.get(field)
        if op == "=" and actual != expected:
            return False
        if op == "!=" and actual == expected:
            return False
        if op == "~" and str(expected).lower() not in str(actual or "").lower():
            return False
        if op in {"<", "<=", ">", ">="}:
            try:
                a_num, e_num = float(actual), float(expected)
            except (TypeError, ValueError):
                return False
            if op == "<" and not (a_num < e_num):
                return False
            if op == "<=" and not (a_num <= e_num):
                return False
            if op == ">" and not (a_num > e_num):
                return False
            if op == ">=" and not (a_num >= e_num):
                return False
    return True
