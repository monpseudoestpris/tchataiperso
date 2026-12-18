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

import hashlib
import json
import logging
import os
import shutil
import sqlite3
import threading
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

_logger = logging.getLogger("uvicorn.error")
_BACKUP_LOCK = threading.Lock()

_HEX_PREFIX = "__hex__:"

USER_BACKUP_TABLES: tuple[str, ...] = (
    "finance_sync_preferences",
    "finance_user_watchlists",
    "finance_user_watchlist_items",
    "finance_user_portfolios",
    "finance_user_portfolio_holdings",
    "finance_user_saved_screeners",
    "finance_user_backtest_strategies",
    "finance_backtest_runs",
    "finance_ai_analyses",
    "finance_game_profiles",
    "finance_game_rounds",
    "finance_debug_uncle_stock_checks",
)

_PROTECTED_NON_EMPTY_GROUPS: tuple[tuple[str, ...], ...] = (
    ("finance_user_portfolios", "finance_user_portfolio_holdings"),
    ("finance_user_watchlists", "finance_user_watchlist_items"),
    ("finance_user_saved_screeners",),
    ("finance_user_backtest_strategies",),
)


def compute_backup_tables_sha256(tables_data: dict[str, Any]) -> str:
    """Calcule l'empreinte SHA-256 canonique du dictionnaire `tables` d'une sauvegarde JSON."""
    canonical = json.dumps(tables_data, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def verify_backup_payload_integrity(payload: dict[str, Any]) -> bool:
    """Vérifie l'empreinte SHA-256 embarquée si présente (rétro-compatible v2 sans sha256)."""
    expected = payload.get("sha256")
    if not expected:
        return True
    tables = payload.get("tables")
    if not isinstance(tables, dict):
        return False
    return str(expected) == compute_backup_tables_sha256(tables)


def _fsync_dir_best_effort(directory: Path) -> None:
    try:
        dir_fd = os.open(str(directory), os.O_RDONLY)
        try:
            os.fsync(dir_fd)
        finally:
            os.close(dir_fd)
    except OSError:
        pass


def _atomic_write_json(target: Path, serialized: str, *, prev_path: Path | None = None) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(f"{target.name}.tmp.{os.getpid()}.{threading.get_ident()}")
    with open(tmp, "w", encoding="utf-8") as fp:
        fp.write(serialized)
        fp.flush()
        os.fsync(fp.fileno())
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass

    # Copier la version précédente avant os.replace pour que `target` ne soit JAMAIS absent
    if prev_path is not None and target.exists():
        prev_tmp = prev_path.with_name(f"{prev_path.name}.tmp.{os.getpid()}.{threading.get_ident()}")
        try:
            shutil.copyfile(target, prev_tmp)
            try:
                os.chmod(prev_tmp, 0o600)
            except OSError:
                pass
            os.replace(prev_tmp, prev_path)
        except OSError:
            prev_tmp.unlink(missing_ok=True)

    os.replace(tmp, target)
    _fsync_dir_best_effort(target.parent)


def _count_group_by_user(tables: dict[str, Any], group: tuple[str, ...]) -> dict[str, int]:
    """Compte les lignes d'un groupe protégé par `user_id` (clé '__global__' si sans user_id)."""
    counts: dict[str, int] = {}
    for t in group:
        rows = tables.get(t)
        if not isinstance(rows, list):
            continue
        for row in rows:
            if not isinstance(row, dict):
                continue
            uid = str(row.get("user_id") or "__global__")
            counts[uid] = counts.get(uid, 0) + 1
    return counts


def _would_wipe_non_empty_group(existing_file: Path, new_tables: dict[str, list[dict[str, Any]]]) -> str | None:
    """Retourne le nom du groupe protégé si un utilisateur perd toutes ses lignes vs `existing_file`."""
    if not existing_file.exists():
        return None
    try:
        prev_payload = json.loads(existing_file.read_text(encoding="utf-8"))
        prev_tables = prev_payload.get("tables") if isinstance(prev_payload, dict) else None
        if not isinstance(prev_tables, dict):
            return "corrupted_existing_backup"
    except (OSError, ValueError):
        return "corrupted_existing_backup"

    for group in _PROTECTED_NON_EMPTY_GROUPS:
        prev_by_user = _count_group_by_user(prev_tables, group)
        if not prev_by_user:
            continue
        new_by_user = _count_group_by_user(new_tables, group)
        for uid, prev_cnt in prev_by_user.items():
            if prev_cnt > 0 and new_by_user.get(uid, 0) == 0:
                return f"{'+'.join(group)}[{uid}]"
    return None


def _encode_sqlite_row(row: sqlite3.Row) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for col_name, val in dict(row).items():
        if isinstance(val, (bytes, bytearray, memoryview)):
            out[col_name] = _HEX_PREFIX + bytes(val).hex()
        else:
            out[col_name] = val
    return out


def _decode_sqlite_value(val: Any) -> Any:
    if isinstance(val, str) and val.startswith(_HEX_PREFIX):
        try:
            return bytes.fromhex(val[len(_HEX_PREFIX) :])
        except ValueError:
            return val
    return val


def backup_finance_user_tables_json(
    db_path: Path,
    *,
    backup_dir: Path | None = None,
    max_history: int = 30,
    allow_empty_overwrite: bool = False,
    reason: str = "auto",
) -> Path | None:
    """Exporte les tables utilisateur SQLite en JSON atomique vérifié SHA-256 avec garde anti-vide."""
    if not db_path.exists() or db_path.stat().st_size == 0:
        return None

    with _BACKUP_LOCK:
        with closing(sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=30.0)) as conn:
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
                tables_data[table] = [_encode_sqlite_row(row) for row in rows]

        digest = compute_backup_tables_sha256(tables_data)
        payload: dict[str, Any] = {
            "schema_version": 3,
            "exported_at": now_utc.isoformat(timespec="seconds"),
            "reason": str(reason or "auto")[:40],
            "db_file": db_path.name,
            "sha256": digest,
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
    reason: str = "auto",
) -> None:
    """Déclenche une sauvegarde best-effort sans jamais faire échouer l'opération métier appelante."""
    try:
        backup_finance_user_tables_json(
            db_path,
            backup_dir=backup_dir,
            allow_empty_overwrite=allow_empty_overwrite,
            reason=reason,
        )
    except Exception as exc:
        _logger.warning("Sauvegarde automatique Finance ignorée: %s", exc)


def restore_finance_user_tables_json(
    db_path: Path,
    backup_file: Path,
    *,
    dry_run: bool = False,
    sessions: Any = None,
) -> dict[str, Any]:
    """Restaure idempotemment (`INSERT OR REPLACE`) les tables utilisateur SQLite (et miroir PG si `sessions`)."""
    from .finance_warehouse import _connect, init_warehouse

    if not backup_file.exists():
        raise FileNotFoundError(f"Fichier de sauvegarde introuvable : {backup_file}")

    raw = json.loads(backup_file.read_text(encoding="utf-8"))
    if not isinstance(raw, dict) or not isinstance(raw.get("tables"), dict):
        raise ValueError(f"Format de sauvegarde Finance invalide dans {backup_file}")
    if not verify_backup_payload_integrity(raw):
        raise ValueError(f"Intégrité du fichier de sauvegarde compromise (SHA-256 invalide) : {backup_file}")

    tables_payload: dict[str, Any] = raw["tables"]
    init_warehouse(db_path)

    restored_counts: dict[str, int] = {}
    with _BACKUP_LOCK:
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
                        values = [_decode_sqlite_value(item[c]) for c in present_cols]
                        conn.execute(
                            f'INSERT OR REPLACE INTO "{table}" ({col_sql}) VALUES ({placeholders})',
                            values,
                        )
                restored_counts[table] = table_count

    pg_restored: dict[str, int] = {}
    if sessions is not None and not dry_run:
        pg_restored = _restore_pg_mirrors_from_tables(sessions, tables_payload)

    return {
        "backup_file": str(backup_file),
        "exported_at": raw.get("exported_at"),
        "sha256": raw.get("sha256"),
        "dry_run": dry_run,
        "restored_counts": restored_counts,
        "pg_restored_counts": pg_restored,
    }


def _restore_pg_mirrors_from_tables(sessions: Any, tables_payload: dict[str, Any]) -> dict[str, int]:
    """Réconcilie PostgreSQL depuis les tables miroir restaurées (watchlists, screeners, stratégies backtest)."""
    from sqlalchemy import select

    from .models import (
        FinanceBacktestStrategy,
        FinanceSavedScreener,
        FinanceWatchlist,
        FinanceWatchlistItem,
        User,
    )

    counts = {"watchlists": 0, "watchlist_items": 0, "saved_screeners": 0, "backtest_strategies": 0}
    with sessions() as db:
        valid_user_ids = {str(uid) for uid in db.scalars(select(User.id)).all()}
        if not valid_user_ids:
            return counts

        wl_ids_ok: set[str] = set()
        for row in tables_payload.get("finance_user_watchlists") or []:
            if not isinstance(row, dict):
                continue
            uid = str(row.get("user_id") or "")
            wid = str(row.get("id") or "")
            if uid not in valid_user_ids or not wid:
                continue
            if db.get(FinanceWatchlist, wid) is None:
                db.add(
                    FinanceWatchlist(
                        id=wid,
                        user_id=uid,
                        name=str(row.get("name") or "Liste")[:80],
                        position=int(row.get("position") or 0),
                    )
                )
                counts["watchlists"] += 1
            wl_ids_ok.add(wid)
        db.flush()

        for row in tables_payload.get("finance_user_watchlist_items") or []:
            if not isinstance(row, dict):
                continue
            uid = str(row.get("user_id") or "")
            lid = str(row.get("list_id") or "")
            sym = str(row.get("symbol") or "").strip().upper()
            if uid not in valid_user_ids or lid not in wl_ids_ok or not sym:
                continue
            dup = db.scalar(
                select(FinanceWatchlistItem).where(
                    FinanceWatchlistItem.list_id == lid,
                    FinanceWatchlistItem.symbol == sym,
                )
            )
            if dup is None:
                db.add(
                    FinanceWatchlistItem(
                        id=str(row.get("id") or ""),
                        list_id=lid,
                        user_id=uid,
                        symbol=sym,
                        yahoo_symbol=str(row.get("yahoo_symbol") or "")[:32],
                        eod_ticker=str(row.get("eod_ticker") or "")[:32],
                        name=str(row.get("name") or sym)[:160],
                        exchange=str(row.get("exchange") or "")[:32],
                        currency=str(row.get("currency") or "")[:16],
                        note=str(row.get("note") or "")[:500],
                        position=int(row.get("position") or 0),
                    )
                )
                counts["watchlist_items"] += 1

        for row in tables_payload.get("finance_user_saved_screeners") or []:
            if not isinstance(row, dict):
                continue
            uid = str(row.get("user_id") or "")
            sid = str(row.get("id") or "")
            if uid not in valid_user_ids or not sid or db.get(FinanceSavedScreener, sid) is not None:
                continue
            raw_cfg = row.get("config_json")
            if isinstance(raw_cfg, str):
                try:
                    raw_cfg = json.loads(raw_cfg)
                except ValueError:
                    raw_cfg = {}
            db.add(
                FinanceSavedScreener(
                    id=sid,
                    user_id=uid,
                    seed_key=row.get("seed_key"),
                    name=str(row.get("name") or "Filtre")[:120],
                    category=str(row.get("category") or "Mes filtres")[:60],
                    description=str(row.get("description") or "")[:500],
                    rationale=str(row.get("rationale") or "")[:1000],
                    position=int(row.get("position") or 0),
                    is_pinned=bool(row.get("is_pinned")),
                    is_deleted=bool(row.get("is_deleted")),
                    config_json=raw_cfg if isinstance(raw_cfg, dict) else {},
                )
            )
            counts["saved_screeners"] += 1

        for row in tables_payload.get("finance_user_backtest_strategies") or []:
            if not isinstance(row, dict):
                continue
            uid = str(row.get("user_id") or "")
            bid = str(row.get("id") or "")
            if uid not in valid_user_ids or not bid or db.get(FinanceBacktestStrategy, bid) is not None:
                continue
            raw_cfg = row.get("config_json")
            if isinstance(raw_cfg, str):
                try:
                    raw_cfg = json.loads(raw_cfg)
                except ValueError:
                    raw_cfg = {}
            raw_sum = row.get("last_summary_json")
            if isinstance(raw_sum, str):
                try:
                    raw_sum = json.loads(raw_sum)
                except ValueError:
                    raw_sum = None
            db.add(
                FinanceBacktestStrategy(
                    id=bid,
                    user_id=uid,
                    name=str(row.get("name") or "Stratégie")[:120],
                    category=str(row.get("category") or "Mes stratégies")[:60],
                    mode=str(row.get("mode") or "hybrid")[:24],
                    description=str(row.get("description") or "")[:500],
                    position=int(row.get("position") or 0),
                    is_pinned=bool(row.get("is_pinned")),
                    config_json=raw_cfg if isinstance(raw_cfg, dict) else {},
                    last_summary_json=raw_sum if isinstance(raw_sum, dict) else None,
                )
            )
            counts["backtest_strategies"] += 1

        db.commit()
    return counts
