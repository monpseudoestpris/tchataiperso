"""Migrations additives idempotentes et configuration PRAGMA WAL de `finance_warehouse.db`.

Invariants SQLite WAL (ADR-0001) :
- `synchronous=FULL` et `mmap_size=0` protègent contre la corruption lors des redémarrages Docker.
- Chaque migration `ALTER TABLE` est strictement additive et idempotente (vérifiée via `PRAGMA table_info`)
  afin de préserver la rétro-compatibilité avec les entrepôts existants.
"""

from __future__ import annotations

import sqlite3


def configure_warehouse_wal_pragmas(conn: sqlite3.Connection) -> None:
    """Applique les PRAGMA WAL et anti-corruption canoniques sur une connexion SQLite entrepôt."""
    conn.execute("PRAGMA busy_timeout=30000;")
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=FULL;")
    conn.execute("PRAGMA wal_autocheckpoint=1000;")
    conn.execute("PRAGMA temp_store=MEMORY;")
    conn.execute("PRAGMA cache_size=-32768;")
    conn.execute("PRAGMA mmap_size=0;")


def _table_columns(conn: sqlite3.Connection, table_name: str) -> set[str]:
    return {str(r[1]) for r in conn.execute(f"PRAGMA table_info({table_name})").fetchall()}


def apply_warehouse_additive_migrations(conn: sqlite3.Connection) -> None:
    """Applique dans l'ordre toutes les migrations additives historiques et index sur `finance_warehouse.db`."""
    inst_cols = _table_columns(conn, "finance_instruments")
    if "eod_synced_date" not in inst_cols:
        conn.execute("ALTER TABLE finance_instruments ADD COLUMN eod_synced_date TEXT")
    if "eod_synced_at" not in inst_cols:
        conn.execute("ALTER TABLE finance_instruments ADD COLUMN eod_synced_at TEXT")
    if "eod_synced_bars" not in inst_cols:
        conn.execute("ALTER TABLE finance_instruments ADD COLUMN eod_synced_bars INTEGER DEFAULT 0")

    wl_cols = _table_columns(conn, "finance_user_watchlist_items")
    if "note" not in wl_cols:
        conn.execute("ALTER TABLE finance_user_watchlist_items ADD COLUMN note TEXT NOT NULL DEFAULT ''")

    exch_cols = _table_columns(conn, "finance_exchange_symbols")
    if "fund_family" not in exch_cols:
        conn.execute("ALTER TABLE finance_exchange_symbols ADD COLUMN fund_family TEXT")

    sync_cols = _table_columns(conn, "finance_sync_preferences")
    if "last_fundamentals_run_at" not in sync_cols:
        conn.execute("ALTER TABLE finance_sync_preferences ADD COLUMN last_fundamentals_run_at TEXT")

    ai_cols = _table_columns(conn, "finance_ai_analyses")
    if "user_id" not in ai_cols:
        conn.execute("ALTER TABLE finance_ai_analyses ADD COLUMN user_id TEXT NOT NULL DEFAULT ''")
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_fin_ai_user_date ON finance_ai_analyses (user_id, created_at DESC)"
    )

    scr_cols = _table_columns(conn, "finance_screener_snapshots")
    if "market_zone" not in scr_cols:
        conn.execute("ALTER TABLE finance_screener_snapshots ADD COLUMN market_zone TEXT NOT NULL DEFAULT ''")
    if "metrics_json" not in scr_cols:
        conn.execute("ALTER TABLE finance_screener_snapshots ADD COLUMN metrics_json TEXT NOT NULL DEFAULT '{}'")
    added_asset_type = "asset_type" not in scr_cols
    if added_asset_type:
        conn.execute("ALTER TABLE finance_screener_snapshots ADD COLUMN asset_type TEXT NOT NULL DEFAULT 'stock'")
    if "isin" not in scr_cols:
        conn.execute("ALTER TABLE finance_screener_snapshots ADD COLUMN isin TEXT NOT NULL DEFAULT ''")
    if "is_primary_listing" not in scr_cols:
        conn.execute(
            "ALTER TABLE finance_screener_snapshots ADD COLUMN is_primary_listing INTEGER NOT NULL DEFAULT 1"
        )
    for col_name in (
        "change_3y_pct",
        "change_5y_pct",
        "change_10y_pct",
        "change_20y_pct",
        "cagr_5y_pct",
        "cagr_10y_pct",
        "volatility_5y_pct",
        "max_drawdown_5y_pct",
        "sharpe_5y",
        "sortino_5y",
    ):
        if col_name not in scr_cols:
            conn.execute(f"ALTER TABLE finance_screener_snapshots ADD COLUMN {col_name} REAL")

    for idx_sql in (
        "CREATE INDEX IF NOT EXISTS idx_fin_scr_geo ON finance_screener_snapshots (market_zone, country, exchange)",
        "CREATE INDEX IF NOT EXISTS idx_fin_scr_eod ON finance_screener_snapshots (eod_ticker)",
        "CREATE INDEX IF NOT EXISTS idx_fin_scr_asset_exch ON finance_screener_snapshots (asset_type, exchange)",
        "CREATE INDEX IF NOT EXISTS idx_fin_scr_asset_sec_ind ON finance_screener_snapshots (asset_type, sector, industry)",
        "CREATE INDEX IF NOT EXISTS idx_fin_scr_primary ON finance_screener_snapshots (is_primary_listing, asset_type)",
        "CREATE INDEX IF NOT EXISTS idx_fin_scr_isin ON finance_screener_snapshots (isin)",
        "CREATE INDEX IF NOT EXISTS idx_fin_scr_asset_type ON finance_screener_snapshots (asset_type)",
    ):
        conn.execute(idx_sql)

    tech_cols = _table_columns(conn, "finance_screener_technicals")
    if tech_cols:
        for col_name, col_type in (
            ("mfi_14", "REAL"),
            ("rsi_div", "INTEGER"),
            ("macd_div", "INTEGER"),
            ("stoch_div", "INTEGER"),
            ("cci_div", "INTEGER"),
            ("mfi_div", "INTEGER"),
            ("obv_div", "INTEGER"),
            ("isopressure_div", "INTEGER"),
            ("div_bull_count", "INTEGER"),
            ("div_bear_count", "INTEGER"),
        ):
            if col_name not in tech_cols:
                conn.execute(f"ALTER TABLE finance_screener_technicals ADD COLUMN {col_name} {col_type}")
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_fin_scr_tech_tf_div "
            "ON finance_screener_technicals (timeframe, rsi_div, div_bull_count, div_bear_count)"
        )

    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS finance_manager_13f_holdings (
            manager_cik TEXT NOT NULL,
            manager_name TEXT NOT NULL,
            manager_style TEXT NOT NULL DEFAULT '',
            filing_date TEXT NOT NULL,
            report_period TEXT NOT NULL DEFAULT '',
            cusip TEXT NOT NULL DEFAULT '',
            symbol TEXT NOT NULL,
            issuer_name TEXT NOT NULL DEFAULT '',
            value_usd REAL NOT NULL DEFAULT 0,
            shares REAL NOT NULL DEFAULT 0,
            weight_pct REAL NOT NULL DEFAULT 0,
            position_rank INTEGER NOT NULL DEFAULT 0,
            synced_at TEXT NOT NULL,
            PRIMARY KEY (manager_cik, symbol)
        ) WITHOUT ROWID
        """
    )
    conn.execute("CREATE INDEX IF NOT EXISTS idx_fin_13f_sym ON finance_manager_13f_holdings (symbol)")
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_fin_exch_sym_type ON finance_exchange_symbols (exchange_code, type)"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_fin_exch_sym_family ON finance_exchange_symbols (exchange_code, fund_family)"
    )

    # Tables utilisateur Backtest créées dès init_warehouse pour couverture backup immédiate
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS finance_user_backtest_strategies (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            name TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'Mes stratégies',
            mode TEXT NOT NULL DEFAULT 'hybrid',
            description TEXT NOT NULL DEFAULT '',
            position INTEGER NOT NULL DEFAULT 0,
            is_pinned INTEGER NOT NULL DEFAULT 0,
            config_json TEXT NOT NULL DEFAULT '{}',
            last_summary_json TEXT,
            created_at TEXT,
            updated_at TEXT
        )
        """
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_fin_user_bt_strat_user ON finance_user_backtest_strategies (user_id, is_pinned DESC, position ASC)"
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS finance_backtest_runs (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            strategy_id TEXT,
            strategy_name TEXT NOT NULL,
            mode TEXT NOT NULL,
            engine_used TEXT NOT NULL,
            universe_label TEXT NOT NULL DEFAULT '',
            symbols_count INTEGER NOT NULL DEFAULT 0,
            start_date TEXT NOT NULL DEFAULT '',
            end_date TEXT NOT NULL DEFAULT '',
            summary_json TEXT NOT NULL DEFAULT '{}',
            config_json TEXT NOT NULL DEFAULT '{}',
            payload_zlib BLOB,
            created_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_fin_bt_runs_user_created ON finance_backtest_runs (user_id, created_at DESC)"
    )

    if added_asset_type:
        conn.execute(
            """
            UPDATE finance_screener_snapshots
            SET asset_type = 'etf'
            WHERE COALESCE(asset_type, 'stock') != 'etf'
              AND EXISTS (
                  SELECT 1 FROM finance_exchange_symbols e
                  WHERE (e.eod_ticker = finance_screener_snapshots.symbol
                         OR e.eod_ticker = finance_screener_snapshots.eod_ticker)
                    AND LOWER(COALESCE(e.type, '')) = 'etf'
              )
            """
        )
