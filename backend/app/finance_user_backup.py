"""Sauvegarde JSON atomique et légère des tables utilisateur de finance_warehouse.db.

Exporte les tables de préférences, watchlists et portefeuilles (quelques Ko) avant la
synchro nocturne afin de garantir une restauration rapide même en cas d'incident disque.
"""

from __future__ import annotations

import json
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

USER_BACKUP_TABLES: tuple[str, ...] = (
    "finance_sync_preferences",
    "finance_user_watchlists",
    "finance_user_watchlist_items",
    "finance_portfolios",
    "finance_portfolio_positions",
    "finance_portfolio_transactions",
    "finance_portfolio_cash",
)


def backup_finance_user_tables_json(db_path: Path) -> Path | None:
    """Exporte les tables utilisateur SQLite existantes en JSON atomique avec rotation 1 cran."""
    if not db_path.exists() or db_path.stat().st_size == 0:
        return None

    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=15.0)
    conn.row_factory = sqlite3.Row
    try:
        existing_tables = {
            str(r[0])
            for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            ).fetchall()
        }
        payload: dict[str, Any] = {
            "exported_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "db_file": db_path.name,
            "tables": {},
        }
        for table in USER_BACKUP_TABLES:
            if table not in existing_tables:
                continue
            rows = conn.execute(f'SELECT * FROM "{table}"').fetchall()
            payload["tables"][table] = [dict(row) for row in rows]
    finally:
        conn.close()

    target = db_path.parent / "finance_user_backup.json"
    prev = db_path.parent / "finance_user_backup.prev.json"
    tmp = db_path.parent / "finance_user_backup.json.tmp"

    serialized = json.dumps(payload, ensure_ascii=False, indent=2)
    with open(tmp, "w", encoding="utf-8") as fp:
        fp.write(serialized)
        fp.flush()
        os.fsync(fp.fileno())

    if target.exists():
        os.replace(target, prev)
    os.replace(tmp, target)
    return target
