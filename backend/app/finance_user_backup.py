"""Sauvegarde JSON atomique, versionnée et restaurable des tables utilisateur Finance.

Exporte portefeuilles, positions, listes de suivi, screeners sauvegardés et préférences :
- à chaque modification utilisateur (portefeuilles ou watchlists),
- et avant chaque synchronisation nocturne (04h00).

Écrit à la fois :
- dans le dossier hôte dédié (`FINANCE_BACKUP_DIR`, ex. `./data/finance_backups/`) sous
  `latest.json`, `latest.prev.json` et `history/finance_user_backup_<timestamp>.json`
  (rétention glissante de 30 versions),
- et en miroir local `finance_user_backup.json` à côté de `finance_warehouse.db`.

Inclut une garde anti-écrasement vide empêchant qu'une base réinitialisée par accident
n'écrase un `latest.json` contenant des portefeuilles ou des listes de suivi.
"""

from __future__ import annotations

import json
import logging
import os
import sqlite3
import threading
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

_logger = logging.getLogger("uvicorn.error")
_BACKUP_LOCK = threading.Lock()

USER_BACKUP_TABLES: tuple[str, ...] = (
    "finance_sync_preferences",
    "finance_user_watchlists",
    "finance_user_watchlist_items",
    "finance_user_portfolios",
    "finance_user_portfolio_holdings",
    "finance_user_saved_screeners",
)

_PROTECTED_NON_EMPTY_GROUPS: tuple[tuple[str, ...], ...] = (
    ("finance_user_portfolios", "finance_user_portfolio_holdings"),
    ("finance_user_watchlists", "finance_user_watchlist_items"),
)


def _atomic_write_json(target: Path, serialized: str, *, prev_path: Path | None = None) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(f"{target.name}.tmp.{os.getpid()}.{threading.get_ident()}")
    with open(tmp, "w", encoding="utf-8") as fp:
        fp.write(serialized)
        fp.flush()
        os.fsync(fp.fileno())
    if prev_path is not None and target.exists():
        os.replace(target, prev_path)
    os.replace(tmp, target)


def _would_wipe_non_empty_group(existing_file: Path, new_tables: dict[str, list[dict[str, Any]]]) -> str | None:
    """Retourne le nom du groupe protégé si `new_tables` est vide alors que `existing_file` ne l'était pas."""
    if not existing_file.exists():
        return None
    try:
        prev_payload = json.loads(existing_file.read_text(encoding="utf-8"))
        prev_tables = prev_payload.get("tables") if isinstance(prev_payload, dict) else None
        if not isinstance(prev_tables, dict):
            return None
    except (OSError, ValueError):
        return None

    for group in _PROTECTED_NON_EMPTY_GROUPS:
        prev_count = sum(len(prev_tables.get(t) or []) for t in group if isinstance(prev_tables.get(t), list))
        new_count = sum(len(new_tables.get(t) or []) for t in group)
        if prev_count > 0 and new_count == 0:
            return "+".join(group)
    return None


def backup_finance_user_tables_json(
    db_path: Path,
    *,
    backup_dir: Path | None = None,
    max_history: int = 30,
    allow_empty_overwrite: bool = False,
) -> Path | None:
    """Exporte les tables utilisateur SQLite en JSON atomique avec historique glissant et garde anti-vide."""
    if not db_path.exists() or db_path.stat().st_size == 0:
        return None

    with _BACKUP_LOCK:
        with closing(sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=15.0)) as conn:
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA mmap_size=0;")
            existing_tables = {
                str(r[0])
                for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
            }
            now_utc = datetime.now(timezone.utc)
            tables_data: dict[str, list[dict[str, Any]]] = {}
            for table in USER_BACKUP_TABLES:
                if table not in existing_tables:
                    continue
                rows = conn.execute(f'SELECT * FROM "{table}"').fetchall()
                tables_data[table] = [dict(row) for row in rows]

        payload: dict[str, Any] = {
            "schema_version": 2,
            "exported_at": now_utc.isoformat(timespec="seconds"),
            "db_file": db_path.name,
            "counts": {k: len(v) for k, v in tables_data.items()},
            "tables": tables_data,
        }
        serialized = json.dumps(payload, ensure_ascii=False, indent=2)

        mirror_target = db_path.parent / "finance_user_backup.json"
        mirror_prev = db_path.parent / "finance_user_backup.prev.json"
        primary_target = (backup_dir / "latest.json") if backup_dir is not None else mirror_target

        if not allow_empty_overwrite:
            blocked_group = _would_wipe_non_empty_group(primary_target, tables_data)
            if blocked_group:
                _logger.warning(
                    "Sauvegarde Finance bloquée par la garde anti-écrasement vide (%s devenu 0 ligne vs %s).",
                    blocked_group,
                    primary_target,
                )
                return None

        # 1. Miroir à côté de finance_warehouse.db
        _atomic_write_json(mirror_target, serialized, prev_path=mirror_prev)

        # 2. Dossier hôte dédié (latest.json + latest.prev.json + history/)
        if backup_dir is not None:
            latest_path = backup_dir / "latest.json"
            latest_prev = backup_dir / "latest.prev.json"
            _atomic_write_json(latest_path, serialized, prev_path=latest_prev)

            if max_history > 0:
                history_dir = backup_dir / "history"
                history_dir.mkdir(parents=True, exist_ok=True)
                stamp = now_utc.strftime("%Y-%m-%d_%H%M%S_%f")
                snap_path = history_dir / f"finance_user_backup_{stamp}.json"
                _atomic_write_json(snap_path, serialized)
                snapshots = sorted(history_dir.glob("finance_user_backup_*.json"))
                for stale in snapshots[:-max_history]:
                    try:
                        stale.unlink()
                    except OSError:
                        pass
            return latest_path

        return mirror_target


def trigger_finance_user_backup_safe(
    db_path: Path,
    backup_dir: Path | None,
    *,
    allow_empty_overwrite: bool = False,
) -> None:
    """Déclenche une sauvegarde best-effort sans jamais faire échouer l'opération métier appelante."""
    try:
        backup_finance_user_tables_json(
            db_path,
            backup_dir=backup_dir,
            allow_empty_overwrite=allow_empty_overwrite,
        )
    except Exception as exc:
        _logger.warning("Sauvegarde automatique Finance ignorée: %s", exc)


def restore_finance_user_tables_json(
    db_path: Path,
    backup_file: Path,
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Restaure idempotemment (`INSERT OR REPLACE`) les tables utilisateur depuis un export JSON."""
    from .finance_warehouse import _connect, init_warehouse

    if not backup_file.exists():
        raise FileNotFoundError(f"Fichier de sauvegarde introuvable : {backup_file}")

    raw = json.loads(backup_file.read_text(encoding="utf-8"))
    if not isinstance(raw, dict) or not isinstance(raw.get("tables"), dict):
        raise ValueError(f"Format de sauvegarde Finance invalide dans {backup_file}")

    tables_payload: dict[str, Any] = raw["tables"]
    init_warehouse(db_path)

    restored_counts: dict[str, int] = {}
    with _connect(db_path) as conn:
        existing_tables = {
            str(r[0])
            for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        for table in USER_BACKUP_TABLES:
            rows = tables_payload.get(table)
            if table not in existing_tables or not isinstance(rows, list):
                restored_counts[table] = 0
                continue
            valid_cols = [
                str(c[1]) for c in conn.execute(f'PRAGMA table_info("{table}")').fetchall()
            ]
            col_set = set(valid_cols)
            table_count = 0
            for item in rows:
                if not isinstance(item, dict):
                    continue
                present_cols = [c for c in valid_cols if c in item and c in col_set]
                if not present_cols:
                    continue
                table_count += 1
                if not dry_run:
                    col_sql = ", ".join(f'"{c}"' for c in present_cols)
                    placeholders = ", ".join("?" for _ in present_cols)
                    values = [item[c] for c in present_cols]
                    conn.execute(
                        f'INSERT OR REPLACE INTO "{table}" ({col_sql}) VALUES ({placeholders})',
                        values,
                    )
            restored_counts[table] = table_count

    return {
        "backup_file": str(backup_file),
        "exported_at": raw.get("exported_at"),
        "dry_run": dry_run,
        "restored_counts": restored_counts,
    }
