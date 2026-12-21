"""Tests d'intégration SQLite WAL, Screener multi-unités et Watchlists pour les divergences."""

from __future__ import annotations

import datetime
from pathlib import Path
import sqlite3

from app.config import Settings
from app.finance_screener import (
    backfill_divergence_technicals,
    query_screener,
    rebuild_screener_snapshots_from_warehouse,
)
from app.finance_warehouse import (
    init_warehouse,
    upsert_eod_bars,
    upsert_instrument,
    warehouse_db_path,
)
from app.finance_warehouse_schema import apply_warehouse_additive_migrations
from app.finance_watchlist_indicators import enrich_watchlist_items_with_indicators


def _make_bars_bullish_rsi_divergence() -> list[dict[str, object]]:
    """Construit 75 séances où le premier creux chute violemment et le second creux fait un Lower Low plus lent."""
    anchors = [
        (0, 140.0),
        (16, 132.0),
        # Chute brutale sur 6 barres -> RSI très survendu (~16)
        (22, 95.0),
        (34, 118.0),
        (46, 112.0),
        # Glissement plus progressif vers un Lower Low prix (91 < 95) mais RSI Higher Low (~33 > 16)
        (68, 91.0),
        # Confirmation pivot_right = 2 barres plus hautes (indices 69, 70, 71)
        (71, 99.0),
    ]
    closes = [0.0] * (anchors[-1][0] + 1)
    for (i0, v0), (i1, v1) in zip(anchors, anchors[1:]):
        span = max(1, i1 - i0)
        for k in range(i0, i1 + 1):
            closes[k] = v0 + (v1 - v0) * ((k - i0) / float(span))

    base = datetime.date(2026, 2, 2)
    bars: list[dict[str, object]] = []
    for idx, c in enumerate(closes):
        dt = (base + datetime.timedelta(days=idx)).isoformat()
        vol = 350_000.0 if idx <= 28 else 120_000.0
        bars.append(
            {
                "date": dt,
                "open": c + 0.3,
                "high": c + 1.2,
                "low": c - 1.2,
                "close": c,
                "adjusted_close": c,
                "volume": vol,
            }
        )
    return bars


def _make_bars_steady_uptrend() -> list[dict[str, object]]:
    base = datetime.date(2026, 2, 2)
    bars: list[dict[str, object]] = []
    for idx in range(72):
        c = 80.0 + idx * 0.65
        bars.append(
            {
                "date": (base + datetime.timedelta(days=idx)).isoformat(),
                "open": c - 0.2,
                "high": c + 0.6,
                "low": c - 0.5,
                "close": c,
                "adjusted_close": c,
                "volume": 150_000.0,
            }
        )
    return bars


def test_additive_migration_backfill_screener_and_watchlist(tmp_path: Path) -> None:
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        finance_data_dir=tmp_path / "fin",
        database_url=f"sqlite:///{tmp_path / 'app.db'}",
        demo_mode=True,
    )
    db_path = warehouse_db_path(settings)
    init_warehouse(db_path)

    # Vérification de l'existence réelle des 10 colonnes dans sqlite_master / table_info (Zero Ghost Names)
    with sqlite3.connect(db_path) as conn:
        apply_warehouse_additive_migrations(conn)
        cols = {str(r[1]) for r in conn.execute("PRAGMA table_info(finance_screener_technicals)").fetchall()}
        for expected in (
            "mfi_14",
            "rsi_div",
            "macd_div",
            "stoch_div",
            "cci_div",
            "mfi_div",
            "obv_div",
            "isopressure_div",
            "div_bull_count",
            "div_bear_count",
        ):
            assert expected in cols, f"Colonne manquante: {expected}"

    upsert_instrument(
        db_path,
        {
            "symbol": "DIVBULL.PA",
            "eod_ticker": "DIVBULL.PA",
            "short_name": "Divergence Bull SA",
            "exchange": "PA",
            "currency": "EUR",
            "country": "France",
            "sector": "Industrials",
        },
    )
    upsert_eod_bars(db_path, "DIVBULL.PA", _make_bars_bullish_rsi_divergence(), "eodhd")

    upsert_instrument(
        db_path,
        {
            "symbol": "STEADY.PA",
            "eod_ticker": "STEADY.PA",
            "short_name": "Steady Trend SA",
            "exchange": "PA",
            "currency": "EUR",
            "country": "France",
            "sector": "Technology",
        },
    )
    upsert_eod_bars(db_path, "STEADY.PA", _make_bars_steady_uptrend(), "eodhd")

    rebuild_screener_snapshots_from_warehouse(db_path)

    # 1) Filtrage Screener par signal exact `rsi_div == 2` (divergence positive régulière)
    res_sig = query_screener(
        settings,
        timeframe="day",
        rules=[{"kind": "signal", "field": "rsi_div", "op": "eq", "value": 2}],
        auto_backfill=False,
    )
    syms_sig = [it["symbol"] for it in res_sig["items"]]
    assert "DIVBULL.PA" in syms_sig
    assert "STEADY.PA" not in syms_sig
    bull_item = next(it for it in res_sig["items"] if it["symbol"] == "DIVBULL.PA")
    assert bull_item["rsi_div"] == 2
    assert bull_item["div_bull_count"] >= 1
    assert bull_item["mfi_14"] is not None

    # 2) Filtrage par opérateur numérique `gte` sur signal (`rsi_div >= 1`) et sur `div_bull_count >= 1`
    res_gte = query_screener(
        settings,
        timeframe="day",
        rules=[
            {"kind": "metric", "field": "rsi_div", "op": "gte", "value": 1},
            {"kind": "metric", "field": "div_bull_count", "op": "gte", "value": 1},
        ],
        auto_backfill=False,
    )
    assert [it["symbol"] for it in res_gte["items"]] == ["DIVBULL.PA"]

    # 3) Simulation d'un ancien entrepôt pré-migration (`rsi_div IS NULL`) :
    #    - Watchlist calcule immédiatement à la volée
    #    - `backfill_divergence_technicals` ré-hydrate SQLite localement sans appel externe
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "UPDATE finance_screener_technicals SET rsi_div = NULL, div_bull_count = NULL, mfi_14 = NULL"
        )
        conn.commit()

    wl_enriched = enrich_watchlist_items_with_indicators(
        db_path,
        [{"symbol": "DIVBULL.PA", "price": 99.0}],
        timeframe="day",
    )
    assert wl_enriched[0]["indicators"]["rsi_div"] == 2
    assert wl_enriched[0]["indicators"]["div_bull_count"] >= 1

    updated = backfill_divergence_technicals(db_path)
    assert updated >= 8  # 2 symboles × 4 timeframes

    # Vérification d'intégrité SQLite et des types de colonnes (`typeof`)
    with sqlite3.connect(db_path) as conn:
        qc = conn.execute("PRAGMA quick_check").fetchone()[0]
        assert qc == "ok"
        types = {
            r[0]
            for r in conn.execute(
                "SELECT typeof(rsi_div) FROM finance_screener_technicals WHERE rsi_div IS NOT NULL"
            ).fetchall()
        }
        assert types == {"integer"}


def test_init_warehouse_migrates_legacy_screener_technicals_before_index(tmp_path: Path) -> None:
    """Régression HTTP 500 : un `finance_warehouse.db` pré-existant sans `rsi_div` doit migrer sans OperationalError."""
    legacy_db = tmp_path / "legacy_finance_warehouse.db"
    with sqlite3.connect(legacy_db) as conn:
        conn.execute(
            """
            CREATE TABLE finance_screener_technicals (
                symbol TEXT NOT NULL,
                timeframe TEXT NOT NULL,
                price REAL,
                rsi_14 REAL,
                isopressure_20_50_diff REAL,
                isopressure_20_50_dir INTEGER,
                bars_count INTEGER NOT NULL DEFAULT 0,
                bars_date TEXT,
                computed_at TEXT NOT NULL,
                PRIMARY KEY (symbol, timeframe)
            ) WITHOUT ROWID
            """
        )
        conn.execute(
            "INSERT INTO finance_screener_technicals (symbol, timeframe, price, rsi_14, bars_count, computed_at) "
            "VALUES ('MC.PA', 'day', 650.0, 48.2, 120, '2026-12-20T00:00:00Z')"
        )
        conn.commit()

    # Doit réussir sans lever `sqlite3.OperationalError: no such column: rsi_div` dans `_SCHEMA_SQL`
    init_warehouse(legacy_db)

    with sqlite3.connect(legacy_db) as conn:
        cols = {str(r[1]) for r in conn.execute("PRAGMA table_info(finance_screener_technicals)").fetchall()}
        assert "rsi_div" in cols
        assert "mfi_14" in cols
        assert "div_bull_count" in cols
        indexes = {
            str(r[1]) for r in conn.execute("PRAGMA index_list(finance_screener_technicals)").fetchall()
        }
        assert "idx_fin_scr_tech_tf_div" in indexes
        row = conn.execute(
            "SELECT symbol, price, rsi_div FROM finance_screener_technicals WHERE symbol = 'MC.PA'"
        ).fetchone()
        assert row == ("MC.PA", 650.0, None)
