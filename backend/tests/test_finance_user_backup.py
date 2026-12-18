import json
from pathlib import Path

from app.finance_portfolio import add_portfolio_holding, create_user_portfolio, list_user_portfolios
from app.finance_user_backup import (
    USER_BACKUP_TABLES,
    backup_finance_user_tables_json,
    restore_finance_user_tables_json,
)
from app.finance_warehouse import (
    _connect,
    get_etf_exchange_catalog_counts,
    get_exchange_catalog_meta,
    init_warehouse,
    sync_user_watchlists_to_warehouse,
)


def test_finance_warehouse_hardened_pragmas_and_zero_ghost_backup_tables(tmp_path: Path) -> None:
    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)
    with _connect(db_path) as conn:
        assert conn.execute("PRAGMA journal_mode;").fetchone()[0].lower() == "wal"
        assert conn.execute("PRAGMA synchronous;").fetchone()[0] == 2  # FULL
        assert conn.execute("PRAGMA mmap_size;").fetchone()[0] == 0
        assert conn.execute("PRAGMA wal_autocheckpoint;").fetchone()[0] == 1000
        existing = {
            str(r[0])
            for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
    for tbl in USER_BACKUP_TABLES:
        assert tbl in existing, f"Ghost table name in USER_BACKUP_TABLES: {tbl}"


def test_backup_host_dir_history_empty_guard_and_restore(tmp_path: Path) -> None:
    db_path = tmp_path / "finance" / "finance_warehouse.db"
    backup_dir = tmp_path / "host_backups"
    init_warehouse(db_path)

    pocket = create_user_portfolio(db_path, "u1", name="PEA Principal", account_type="pea", cash_balance=500.0)
    add_portfolio_holding(
        db_path,
        "u1",
        pocket["id"],
        symbol="AI.PA",
        isin="FR0000120073",
        name="Air Liquide",
        asset_type="stock",
        quantity=10,
        avg_cost=165.0,
    )
    sync_user_watchlists_to_warehouse(
        db_path,
        "u1",
        [{"id": "wl-1", "name": "Suivi", "position": 0}],
        [{"id": "it-1", "list_id": "wl-1", "symbol": "TTE.PA", "name": "TotalEnergies", "position": 0}],
    )

    latest = backup_finance_user_tables_json(db_path, backup_dir=backup_dir, max_history=3)
    assert latest == backup_dir / "latest.json"
    assert latest.exists()
    assert (db_path.parent / "finance_user_backup.json").exists()

    payload = json.loads(latest.read_text(encoding="utf-8"))
    assert len(payload["tables"]["finance_user_portfolios"]) == 1
    assert len(payload["tables"]["finance_user_portfolio_holdings"]) == 1
    assert len(payload["tables"]["finance_user_watchlists"]) == 1
    assert len(payload["tables"]["finance_user_watchlist_items"]) == 1

    # Rotation max_history=3
    for _ in range(4):
        backup_finance_user_tables_json(db_path, backup_dir=backup_dir, max_history=3)
    hist_files = sorted((backup_dir / "history").glob("finance_user_backup_*.json"))
    assert len(hist_files) == 3
    assert (backup_dir / "latest.prev.json").exists()

    # Simulation d'une perte/wipe accidentel de la base SQLite : la garde anti-écrasement DOIT bloquer
    empty_db = tmp_path / "wiped" / "finance_warehouse.db"
    init_warehouse(empty_db)
    skipped = backup_finance_user_tables_json(
        empty_db,
        backup_dir=backup_dir,
        allow_empty_overwrite=False,
    )
    assert skipped is None
    preserved = json.loads(latest.read_text(encoding="utf-8"))
    assert len(preserved["tables"]["finance_user_portfolios"]) == 1
    assert len(preserved["tables"]["finance_user_watchlists"]) == 1

    # Restauration dry_run puis réelle sur la base vidée
    dry = restore_finance_user_tables_json(empty_db, latest, dry_run=True)
    assert dry["dry_run"] is True
    assert dry["restored_counts"]["finance_user_portfolios"] == 1
    assert list_user_portfolios(empty_db, "u1") == []

    real = restore_finance_user_tables_json(empty_db, latest, dry_run=False)
    assert real["dry_run"] is False
    assert real["restored_counts"]["finance_user_portfolio_holdings"] == 1
    restored_pockets = list_user_portfolios(empty_db, "u1")
    assert len(restored_pockets) == 1
    assert restored_pockets[0]["name"] == "PEA Principal"
    assert restored_pockets[0]["holdings_count"] == 1

    # Suppression volontaire explicite : allow_empty_overwrite=True autorise la mise à jour
    with _connect(empty_db) as conn:
        conn.execute("DELETE FROM finance_user_portfolio_holdings")
        conn.execute("DELETE FROM finance_user_portfolios")
        conn.execute("DELETE FROM finance_user_watchlist_items")
        conn.execute("DELETE FROM finance_user_watchlists")
    explicit = backup_finance_user_tables_json(
        empty_db,
        backup_dir=backup_dir,
        allow_empty_overwrite=True,
    )
    assert explicit == latest
    after_explicit = json.loads(latest.read_text(encoding="utf-8"))
    assert after_explicit["tables"]["finance_user_portfolios"] == []


def test_exchange_catalog_meta_tolerates_iso_text_fetched_at(tmp_path: Path) -> None:
    """Régression HTTP 500 : une valeur TEXT ISO dans fetched_at ne doit pas faire échouer MAX(fetched_at)."""
    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)
    with _connect(db_path) as conn:
        conn.execute(
            """
            INSERT INTO finance_exchange_symbols
                (exchange_code, symbol, eod_ticker, name, isin, fund_family, country, currency, type, fetched_at)
            VALUES
                ('PA', 'AI', 'AI.PA', 'Air Liquide', 'FR0000120073', '', 'France', 'EUR', 'Common Stock', 1797217812.5),
                ('SMIN.LSE', '2025-03-27', '1881.055', '1896.4341', '', '', '', '', '', '2026-12-14T03:09:00Z')
            """
        )

    meta = get_exchange_catalog_meta(db_path, "ALL")
    assert meta["total"] == 2
    assert meta["fetched_at"] == 1797217812.5
    assert meta["exchanges"]["PA"]["fetched_at"] == 1797217812.5
    assert isinstance(meta["exchanges"]["SMIN.LSE"]["fetched_at"], float)

    etf_counts = get_etf_exchange_catalog_counts(db_path)
    by_code = {row["code"]: row for row in etf_counts}
    assert by_code["PA"]["total_symbols"] == 1
    assert by_code["PA"]["synced_at"] is not None


def test_backup_sha256_integrity_permissions_and_per_user_empty_guard(tmp_path: Path) -> None:
    """Vérifie SHA-256, rejet si altération, droits 0600 et garde anti-vide scopée par user_id."""
    import os
    import stat

    db_path = tmp_path / "finance" / "finance_warehouse.db"
    backup_dir = tmp_path / "host_backups"
    init_warehouse(db_path)

    create_user_portfolio(db_path, "u1", name="PEA U1", account_type="pea")
    create_user_portfolio(db_path, "u2", name="CTO U2", account_type="cto")

    latest = backup_finance_user_tables_json(db_path, backup_dir=backup_dir, reason="test")
    assert latest is not None
    mode = stat.S_IMODE(os.stat(latest).st_mode)
    assert mode == 0o600

    payload = json.loads(latest.read_text(encoding="utf-8"))
    assert payload["schema_version"] == 3
    assert payload["reason"] == "test"
    assert len(payload["sha256"]) == 64

    # Si u2 perd tous ses portefeuilles alors que u1 en a encore, la garde DOIT bloquer !
    with _connect(db_path) as conn:
        conn.execute("DELETE FROM finance_user_portfolios WHERE user_id = ?", ("u2",))
    blocked = backup_finance_user_tables_json(db_path, backup_dir=backup_dir, allow_empty_overwrite=False)
    assert blocked is None

    # Altération du fichier JSON : la restauration DOIT rejeter le SHA-256 invalide
    tampered = tmp_path / "tampered.json"
    bad_payload = dict(payload)
    bad_payload["tables"] = {**payload["tables"], "finance_user_portfolios": []}
    tampered.write_text(json.dumps(bad_payload), encoding="utf-8")
    try:
        restore_finance_user_tables_json(db_path, tampered, dry_run=True)
        raise AssertionError("La restauration aurait dû rejeter le SHA-256 invalide.")
    except ValueError as exc:
        assert "SHA-256" in str(exc)
