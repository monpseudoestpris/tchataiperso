import json
import sqlite3
from pathlib import Path

from app.finance_user_backup import backup_finance_user_tables_json
from app.finance_warehouse import _connect, init_warehouse


def test_finance_warehouse_hardened_pragmas(tmp_path: Path) -> None:
    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)
    with _connect(db_path) as conn:
        assert conn.execute("PRAGMA journal_mode;").fetchone()[0].lower() == "wal"
        assert conn.execute("PRAGMA synchronous;").fetchone()[0] == 2  # FULL
        assert conn.execute("PRAGMA mmap_size;").fetchone()[0] == 0
        assert conn.execute("PRAGMA wal_autocheckpoint;").fetchone()[0] == 1000


def test_backup_finance_user_tables_json_and_rotation(tmp_path: Path) -> None:
    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)

    first = backup_finance_user_tables_json(db_path)
    assert first is not None and first.exists()
    data1 = json.loads(first.read_text(encoding="utf-8"))
    assert "finance_sync_preferences" in data1["tables"]
    assert "finance_user_watchlists" in data1["tables"]
    assert not (tmp_path / "finance_user_backup.prev.json").exists()

    second = backup_finance_user_tables_json(db_path)
    assert second == first
    assert (tmp_path / "finance_user_backup.prev.json").exists()
