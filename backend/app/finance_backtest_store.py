"""Persistance SQLite WAL et requêtes groupées Point-in-Time pour le Backtesting Finance (Module Sprout).

Conforme à `ADR-0001`, `ADR-0011` et `ADR-0012` :
- Initialise de manière idempotente dans `finance_warehouse.db` les tables :
  - `finance_user_backtest_strategies` (miroir des stratégies utilisateur scopées `user_id`),
  - `finance_backtest_runs` (historique analytique compressé des exécutions).
- Charge en un seul lot SQL paramétré les barres OHLCV multi-symboles et extrait
  les vraies dates de publication (`filing_date` / `reportDate`) depuis `finance_raw_snapshots`.
"""

from __future__ import annotations

import datetime
import json
import sqlite3
import threading
import uuid
import zlib
from pathlib import Path
from typing import Any

from .finance_warehouse import (
    _connect,
    _norm_sym,
    _utc_iso,
    resolve_canonical_symbol,
)

_BT_SCHEMA_INITIALIZED: set[str] = set()
_BT_SCHEMA_LOCK = threading.Lock()
_BT_USER_LOCKS: tuple[threading.Lock, ...] = tuple(threading.Lock() for _ in range(64))

_BACKTEST_SCHEMA_SQL = """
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
);

CREATE INDEX IF NOT EXISTS idx_fin_user_bt_strat_user
    ON finance_user_backtest_strategies (user_id, is_pinned DESC, position ASC);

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
);

CREATE INDEX IF NOT EXISTS idx_fin_bt_runs_user_created
    ON finance_backtest_runs (user_id, created_at DESC);
"""


def backtest_user_lock(user_id: str) -> threading.Lock:
    """Verrou par utilisateur sérialisant la double écriture ORM + miroir SQLite WAL."""
    return _BT_USER_LOCKS[zlib.crc32(user_id.encode("utf-8")) % len(_BT_USER_LOCKS)]


def ensure_backtest_warehouse_tables(db_path: Path) -> None:
    """Crée les tables backtest dans `finance_warehouse.db` si absentes."""
    key = str(db_path.resolve())
    if key in _BT_SCHEMA_INITIALIZED and db_path.exists():
        return
    with _BT_SCHEMA_LOCK:
        if key in _BT_SCHEMA_INITIALIZED and db_path.exists():
            return
        db_path.parent.mkdir(parents=True, exist_ok=True)
        with _connect(db_path) as conn:
            conn.executescript(_BACKTEST_SCHEMA_SQL)
        _BT_SCHEMA_INITIALIZED.add(key)


def load_user_backtest_strategies_from_warehouse(
    db_path: Path,
    user_id: str,
) -> list[dict[str, Any]]:
    """Lit les stratégies backtest sauvegardées en miroir SQLite pour `user_id`."""
    ensure_backtest_warehouse_tables(db_path)
    with _connect(db_path) as conn:
        rows = conn.execute(
            """
            SELECT id, name, category, mode, description, position, is_pinned,
                   config_json, last_summary_json, created_at, updated_at
            FROM finance_user_backtest_strategies
            WHERE user_id = ?
            ORDER BY is_pinned DESC, position ASC, created_at DESC
            """,
            (user_id,),
        ).fetchall()
    result: list[dict[str, Any]] = []
    for r in rows:
        try:
            cfg = json.loads(r["config_json"] or "{}")
        except (TypeError, ValueError):
            cfg = {}
        last_sum = None
        if r["last_summary_json"]:
            try:
                last_sum = json.loads(r["last_summary_json"])
            except (TypeError, ValueError):
                last_sum = None
        result.append(
            {
                "id": str(r["id"]),
                "name": str(r["name"] or "Stratégie"),
                "category": str(r["category"] or "Mes stratégies"),
                "mode": str(r["mode"] or "hybrid"),
                "description": str(r["description"] or ""),
                "position": int(r["position"] or 0),
                "is_pinned": bool(r["is_pinned"]),
                "config_json": cfg if isinstance(cfg, dict) else {},
                "last_summary_json": last_sum if isinstance(last_sum, dict) else None,
                "created_at": str(r["created_at"] or ""),
                "updated_at": str(r["updated_at"] or ""),
            }
        )
    return result


def sync_user_backtest_strategies_to_warehouse(
    db_path: Path,
    user_id: str,
    strategies: list[dict[str, Any]],
) -> None:
    """Synchronise les stratégies personnelles d'un utilisateur vers le miroir SQLite."""
    ensure_backtest_warehouse_tables(db_path)
    rows = [
        (
            str(item["id"]),
            user_id,
            str(item.get("name") or "Stratégie"),
            str(item.get("category") or "Mes stratégies"),
            str(item.get("mode") or "hybrid"),
            str(item.get("description") or ""),
            int(item.get("position") or 0),
            1 if item.get("is_pinned") else 0,
            json.dumps(item.get("config_json") or {}, ensure_ascii=False, separators=(",", ":")),
            (
                json.dumps(item["last_summary_json"], ensure_ascii=False, separators=(",", ":"))
                if item.get("last_summary_json") is not None
                else None
            ),
            str(item.get("created_at") or _utc_iso()),
            str(item.get("updated_at") or _utc_iso()),
        )
        for item in strategies
    ]
    with _connect(db_path) as conn:
        conn.execute("DELETE FROM finance_user_backtest_strategies WHERE user_id = ?", (user_id,))
        if rows:
            conn.executemany(
                """
                INSERT INTO finance_user_backtest_strategies (
                    id, user_id, name, category, mode, description, position,
                    is_pinned, config_json, last_summary_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                rows,
            )


def save_backtest_run(
    db_path: Path,
    *,
    user_id: str,
    strategy_id: str | None,
    strategy_name: str,
    mode: str,
    engine_used: str,
    universe_label: str,
    symbols_count: int,
    start_date: str,
    end_date: str,
    summary: dict[str, Any],
    config: dict[str, Any],
    full_payload: dict[str, Any],
    max_runs_per_user: int = 40,
) -> str:
    """Archive une exécution complète de backtest avec purge automatique au-delà de `max_runs_per_user`."""
    ensure_backtest_warehouse_tables(db_path)
    run_id = str(uuid.uuid4())
    now_iso = _utc_iso()
    summary_str = json.dumps(summary, ensure_ascii=False, separators=(",", ":"))
    config_str = json.dumps(config, ensure_ascii=False, separators=(",", ":"))
    compressed = zlib.compress(
        json.dumps(full_payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8"),
        level=6,
    )
    with _connect(db_path) as conn:
        conn.execute(
            """
            INSERT INTO finance_backtest_runs (
                id, user_id, strategy_id, strategy_name, mode, engine_used,
                universe_label, symbols_count, start_date, end_date,
                summary_json, config_json, payload_zlib, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                run_id,
                user_id,
                strategy_id,
                strategy_name[:120],
                mode[:24],
                engine_used[:40],
                universe_label[:160],
                int(symbols_count),
                start_date[:10],
                end_date[:10],
                summary_str,
                config_str,
                compressed,
                now_iso,
            ),
        )
        conn.execute(
            """
            DELETE FROM finance_backtest_runs
            WHERE user_id = ?
              AND id NOT IN (
                  SELECT id FROM finance_backtest_runs
                  WHERE user_id = ?
                  ORDER BY created_at DESC
                  LIMIT ?
              )
            """,
            (user_id, user_id, max(5, int(max_runs_per_user))),
        )
    return run_id


def list_backtest_runs(db_path: Path, user_id: str, limit: int = 25) -> list[dict[str, Any]]:
    """Liste les résumés des runs récents de l'utilisateur."""
    if not db_path.exists():
        return []
    ensure_backtest_warehouse_tables(db_path)
    with _connect(db_path) as conn:
        rows = conn.execute(
            """
            SELECT id, strategy_id, strategy_name, mode, engine_used,
                   universe_label, symbols_count, start_date, end_date,
                   summary_json, config_json, created_at
            FROM finance_backtest_runs
            WHERE user_id = ?
            ORDER BY created_at DESC
            LIMIT ?
            """,
            (user_id, max(1, min(100, int(limit)))),
        ).fetchall()
    out: list[dict[str, Any]] = []
    for r in rows:
        try:
            summary = json.loads(r["summary_json"] or "{}")
        except json.JSONDecodeError:
            summary = {}
        try:
            cfg = json.loads(r["config_json"] or "{}")
        except json.JSONDecodeError:
            cfg = {}
        out.append(
            {
                "id": str(r["id"]),
                "strategy_id": str(r["strategy_id"]) if r["strategy_id"] else None,
                "strategy_name": str(r["strategy_name"]),
                "mode": str(r["mode"]),
                "engine_used": str(r["engine_used"]),
                "universe_label": str(r["universe_label"]),
                "symbols_count": int(r["symbols_count"] or 0),
                "start_date": str(r["start_date"]),
                "end_date": str(r["end_date"]),
                "summary": summary,
                "config": cfg,
                "created_at": str(r["created_at"]),
            }
        )
    return out


def get_backtest_run_detail(db_path: Path, user_id: str, run_id: str) -> dict[str, Any] | None:
    """Retourne le payload décompressé complet d'un run appartenant à `user_id`."""
    if not db_path.exists():
        return None
    ensure_backtest_warehouse_tables(db_path)
    with _connect(db_path) as conn:
        row = conn.execute(
            "SELECT payload_zlib, created_at FROM finance_backtest_runs WHERE id = ? AND user_id = ?",
            (run_id, user_id),
        ).fetchone()
    if row is None or not row["payload_zlib"]:
        return None
    raw_bytes = zlib.decompress(row["payload_zlib"])
    payload = json.loads(raw_bytes.decode("utf-8"))
    if isinstance(payload, dict):
        payload.setdefault("run_id", run_id)
        payload.setdefault("created_at", str(row["created_at"]))
        return payload
    return None


def resolve_universe_symbols(
    db_path: Path,
    *,
    user_id: str,
    universe_type: str,
    symbols: list[str] | None = None,
    watchlist_id: str | None = None,
    index_code: str | None = None,
    countries: list[str] | None = None,
    exchanges: list[str] | None = None,
    max_symbols: int = 120,
) -> tuple[list[str], str]:
    """Résout un univers en liste dédoublonnée de `symbol` canoniques ayant des barres EOD."""
    if not db_path.exists():
        return [], "Entrepôt vide"

    cap = max(1, min(300, int(max_symbols)))
    u_type = (universe_type or "symbols").strip().lower()
    candidates: list[str] = []
    label = "Panier personnalisé"

    with _connect(db_path) as conn:
        if u_type == "watchlist" and watchlist_id:
            wl_row = conn.execute(
                "SELECT name FROM finance_user_watchlists WHERE id = ? AND user_id = ?",
                (watchlist_id, user_id),
            ).fetchone()
            label = f"Watchlist · {wl_row['name']}" if wl_row else "Watchlist"
            rows = conn.execute(
                """
                SELECT symbol FROM finance_user_watchlist_items
                WHERE user_id = ? AND list_id = ?
                ORDER BY position ASC
                LIMIT ?
                """,
                (user_id, watchlist_id, cap * 2),
            ).fetchall()
            candidates = [str(r["symbol"]) for r in rows if r["symbol"]]
        elif u_type == "index" and index_code:
            code_u = index_code.strip().upper()
            label = f"Indice · {code_u}"
            rows = conn.execute(
                """
                SELECT symbol FROM finance_index_constituents
                WHERE UPPER(index_code) = ?
                ORDER BY COALESCE(weight_pct, 0) DESC, position ASC
                LIMIT ?
                """,
                (code_u, cap * 2),
            ).fetchall()
            candidates = [str(r["symbol"]) for r in rows if r["symbol"]]
        elif u_type == "market":
            clauses = ["bars_count >= 40", "COALESCE(asset_type, 'stock') = 'stock'"]
            params: list[Any] = []
            parts: list[str] = []
            clean_countries = [c.strip() for c in (countries or []) if c and c.strip()]
            clean_exchanges = [e.strip().upper() for e in (exchanges or []) if e and e.strip()]
            if clean_countries:
                ph = ",".join("?" for _ in clean_countries)
                clauses.append(f"country IN ({ph})")
                params.extend(clean_countries)
                parts.append("/".join(clean_countries[:3]))
            if clean_exchanges:
                ph = ",".join("?" for _ in clean_exchanges)
                clauses.append(f"UPPER(exchange) IN ({ph})")
                params.extend(clean_exchanges)
                parts.append("/".join(clean_exchanges[:3]))
            label = f"Marché · {' · '.join(parts)}" if parts else "Univers Entrepôt"
            where_sql = " AND ".join(clauses)
            rows = conn.execute(
                f"""
                SELECT symbol FROM finance_screener_snapshots
                WHERE {where_sql}
                ORDER BY COALESCE(market_cap, 0) DESC, bars_count DESC
                LIMIT ?
                """,
                (*params, cap),
            ).fetchall()
            candidates = [str(r["symbol"]) for r in rows if r["symbol"]]
        else:
            raw_list = [s.strip() for s in (symbols or []) if s and s.strip()]
            candidates = raw_list[: cap * 2]
            if len(raw_list) == 1:
                label = f"Titre · {raw_list[0].upper()}"
            elif raw_list:
                label = f"Panier ({len(raw_list)} titres)"

    resolved: list[str] = []
    seen: set[str] = set()
    for raw_sym in candidates:
        canon = resolve_canonical_symbol(db_path, raw_sym) or _norm_sym(raw_sym)
        if canon and canon not in seen:
            seen.add(canon)
            resolved.append(canon)
            if len(resolved) >= cap:
                break

    if not resolved:
        return [], label

    with _connect(db_path) as conn:
        ph = ",".join("?" for _ in resolved)
        with_bars = {
            str(r["symbol"])
            for r in conn.execute(
                f"SELECT DISTINCT symbol FROM finance_eod_bars WHERE symbol IN ({ph})",
                resolved,
            ).fetchall()
        }
    filtered = [s for s in resolved if s in with_bars]
    return filtered, label


def load_bulk_eod_bars_for_backtest(
    db_path: Path,
    symbols: list[str],
    *,
    start_date: str | None = None,
    end_date: str | None = None,
) -> tuple[dict[str, list[dict[str, Any]]], dict[str, dict[str, str]]]:
    """Charge en lot les barres OHLCV + métadonnées instruments (`currency`, `sector`, `name`).

    Inclut automatiquement une marge de pré-chauffage de 420 jours calendaires avant `start_date`
    pour initialiser sans troncature les moyennes longues (`SMA 200`, `Weinstein 30S`, `IsoPressure 200`).
    """
    clean_syms = [_norm_sym(s) for s in symbols if _norm_sym(s)]
    if not clean_syms or not db_path.exists():
        return {}, {}

    warmup_start: str | None = None
    if start_date:
        try:
            dt = datetime.date.fromisoformat(start_date[:10])
            warmup_start = (dt - datetime.timedelta(days=420)).isoformat()
        except ValueError:
            warmup_start = start_date[:10]

    bars_by_sym: dict[str, list[dict[str, Any]]] = {s: [] for s in clean_syms}
    meta_by_sym: dict[str, dict[str, str]] = {}

    with _connect(db_path) as conn:
        for i in range(0, len(clean_syms), 80):
            chunk = clean_syms[i : i + 80]
            ph = ",".join("?" for _ in chunk)

            for r in conn.execute(
                f"""
                SELECT symbol, COALESCE(long_name, short_name, symbol) AS name,
                       COALESCE(currency, 'EUR') AS currency,
                       COALESCE(sector, '') AS sector,
                       COALESCE(exchange, '') AS exchange
                FROM finance_instruments
                WHERE symbol IN ({ph})
                """,
                chunk,
            ).fetchall():
                meta_by_sym[str(r["symbol"])] = {
                    "name": str(r["name"] or r["symbol"]),
                    "currency": str(r["currency"] or "EUR"),
                    "sector": str(r["sector"] or ""),
                    "exchange": str(r["exchange"] or ""),
                }

            sql = f"""
                SELECT symbol, bar_date, open, high, low, close, adjusted_close, volume
                FROM finance_eod_bars
                WHERE symbol IN ({ph})
            """
            params: list[Any] = list(chunk)
            if warmup_start:
                sql += " AND bar_date >= ?"
                params.append(warmup_start)
            if end_date:
                sql += " AND bar_date <= ?"
                params.append(end_date[:10])
            sql += " ORDER BY symbol ASC, bar_date ASC"

            for r in conn.execute(sql, params).fetchall():
                c_val = r["close"]
                if c_val is None or float(c_val) <= 0:
                    continue
                bars_by_sym[str(r["symbol"])].append(
                    {
                        "date": str(r["bar_date"])[:10],
                        "open": float(r["open"]) if r["open"] is not None and float(r["open"]) > 0 else float(c_val),
                        "high": float(r["high"]) if r["high"] is not None and float(r["high"]) > 0 else float(c_val),
                        "low": float(r["low"]) if r["low"] is not None and float(r["low"]) > 0 else float(c_val),
                        "close": float(c_val),
                        "adjusted_close": (
                            float(r["adjusted_close"])
                            if r["adjusted_close"] is not None and float(r["adjusted_close"]) > 0
                            else float(c_val)
                        ),
                        "volume": float(r["volume"]) if r["volume"] is not None and float(r["volume"]) >= 0 else 0.0,
                    }
                )

    for sym in clean_syms:
        meta_by_sym.setdefault(sym, {"name": sym, "currency": "EUR", "sector": "", "exchange": ""})
    return bars_by_sym, meta_by_sym


def _valid_iso_date(val: Any) -> str | None:
    s = str(val or "").strip()[:10]
    if len(s) != 10 or s.startswith("0000") or s < "1970-01-01":
        return None
    try:
        datetime.date.fromisoformat(s)
        return s
    except ValueError:
        return None


def extract_pit_filing_dates_map(
    db_path: Path,
    symbols: list[str],
) -> dict[str, dict[str, dict[str, str]]]:
    """Extrait `{symbol: {'annual'|'quarterly': {period_date: effective_filing_date}}}` depuis `finance_raw_snapshots`.

    Priorise la vraie `filing_date` des états financiers EODHD (`Income_Statement`, `Balance_Sheet`, `Cash_Flow`)
    et `reportDate` de `Earnings::History`, en ignorant toute date invalide ou antérieure à `period_date`.
    """
    clean_syms = [_norm_sym(s) for s in symbols if _norm_sym(s)]
    out: dict[str, dict[str, dict[str, str]]] = {
        s: {"annual": {}, "quarterly": {}} for s in clean_syms
    }
    if not clean_syms or not db_path.exists():
        return out

    with _connect(db_path) as conn:
        for i in range(0, len(clean_syms), 60):
            chunk = clean_syms[i : i + 60]
            ph = ",".join("?" for _ in chunk)
            rows = conn.execute(
                f"""
                SELECT symbol, raw_zlib
                FROM finance_raw_snapshots
                WHERE symbol IN ({ph}) AND provider = 'eodhd' AND payload_type = 'fundamentals'
                """,
                chunk,
            ).fetchall()
            for r in rows:
                sym = str(r["symbol"])
                blob = r["raw_zlib"]
                if not blob:
                    continue
                try:
                    payload = json.loads(zlib.decompress(blob).decode("utf-8"))
                except (zlib.error, UnicodeDecodeError, json.JSONDecodeError):
                    continue
                if not isinstance(payload, dict):
                    continue

                fin = payload.get("Financials") or {}
                for period_type, bucket_key in (("annual", "yearly"), ("quarterly", "quarterly")):
                    bucket_map = out[sym][period_type]
                    for sec_name in ("Income_Statement", "Balance_Sheet", "Cash_Flow"):
                        sec = (fin.get(sec_name) or {}).get(bucket_key) or {}
                        if not isinstance(sec, dict):
                            continue
                        for raw_dt, item in sec.items():
                            if not isinstance(item, dict):
                                continue
                            p_date = _valid_iso_date(item.get("date") or raw_dt)
                            f_date = _valid_iso_date(item.get("filing_date"))
                            if p_date and f_date and f_date >= p_date:
                                prev = bucket_map.get(p_date)
                                if prev is None or f_date > prev:
                                    bucket_map[p_date] = f_date

                # Compléter le trimestriel avec `Earnings::History.reportDate` si `filing_date` absent
                earn_hist = ((payload.get("Earnings") or {}).get("History")) or {}
                if isinstance(earn_hist, dict):
                    q_map = out[sym]["quarterly"]
                    for raw_dt, item in earn_hist.items():
                        if not isinstance(item, dict):
                            continue
                        p_date = _valid_iso_date(item.get("date") or raw_dt)
                        r_date = _valid_iso_date(item.get("reportDate"))
                        if p_date and r_date and r_date >= p_date and p_date not in q_map:
                            q_map[p_date] = r_date

    return out


def load_bulk_fundamental_facts(
    db_path: Path,
    symbols: list[str],
) -> dict[str, dict[str, dict[str, dict[str, float]]]]:
    """Charge en lot `{symbol: {'annual'|'quarterly': {metric_key: {period_date: value}}}}`."""
    clean_syms = [_norm_sym(s) for s in symbols if _norm_sym(s)]
    out: dict[str, dict[str, dict[str, dict[str, float]]]] = {
        s: {"annual": {}, "quarterly": {}} for s in clean_syms
    }
    if not clean_syms or not db_path.exists():
        return out

    with _connect(db_path) as conn:
        for i in range(0, len(clean_syms), 60):
            chunk = clean_syms[i : i + 60]
            ph = ",".join("?" for _ in chunk)
            # Repérer les symboles possédant EODHD pour éviter de mélanger des dates fiscales Yahoo
            eod_has: set[tuple[str, str]] = {
                (str(r["symbol"]), str(r["period_type"]))
                for r in conn.execute(
                    f"""
                    SELECT DISTINCT symbol, period_type
                    FROM finance_fundamental_facts
                    WHERE symbol IN ({ph}) AND source = 'eodhd'
                    """,
                    chunk,
                ).fetchall()
            }
            rows = conn.execute(
                f"""
                SELECT symbol, period_type, period_date, metric_key, value, source
                FROM finance_fundamental_facts
                WHERE symbol IN ({ph}) AND period_type IN ('annual', 'quarterly')
                ORDER BY period_date ASC
                """,
                chunk,
            ).fetchall()
            for r in rows:
                sym = str(r["symbol"])
                p_type = str(r["period_type"])
                src = str(r["source"] or "")
                if (sym, p_type) in eod_has and src != "eodhd":
                    continue
                val = r["value"]
                if val is None:
                    continue
                out[sym][p_type].setdefault(str(r["metric_key"]), {})[str(r["period_date"])[:10]] = float(val)

    return out
