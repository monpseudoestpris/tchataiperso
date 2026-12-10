"""Persistance SQLite WAL des valeurs de référence Uncle Stock saisies dans Debug Finances."""

from __future__ import annotations

from datetime import UTC, datetime
import math
from pathlib import Path
from typing import Any
import uuid

from .finance_warehouse import _connect, resolve_canonical_symbol

_MAX_BATCH_ENTRIES = 500


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _normalize_symbol(db_path: Path, symbol: str) -> str:
    clean = (symbol or "").strip().upper()
    if not clean:
        raise ValueError("Symbole requis.")
    return resolve_canonical_symbol(db_path, clean) or clean


def _clean_finite_float(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(num):
        return None
    return num


def _row_to_dict(row: Any) -> dict[str, Any]:
    return {
        "metric_id": str(row["metric_id"]),
        "period_key": str(row["period_key"]),
        "uncle_stock_raw": str(row["uncle_stock_raw"] or ""),
        "uncle_stock_num": row["uncle_stock_num"],
        "note": str(row["note"] or ""),
        "updated_at": str(row["updated_at"] or ""),
    }


def list_uncle_stock_checks(
    db_path: Path,
    *,
    user_id: str,
    symbol: str,
) -> dict[str, Any]:
    """Retourne toutes les valeurs Uncle Stock enregistrées pour un couple (user_id, symbol)."""
    uid = (user_id or "").strip()
    if not uid:
        raise ValueError("Identifiant utilisateur requis.")
    canonical = _normalize_symbol(db_path, symbol)
    with _connect(db_path) as conn:
        rows = conn.execute(
            """
            SELECT metric_id, period_key, uncle_stock_raw, uncle_stock_num, note, updated_at
            FROM finance_debug_uncle_stock_checks
            WHERE user_id = ? AND symbol = ?
            ORDER BY metric_id ASC, period_key ASC
            """,
            (uid, canonical),
        ).fetchall()
    return {
        "symbol": canonical,
        "checks": [_row_to_dict(r) for r in rows],
    }


def upsert_uncle_stock_checks(
    db_path: Path,
    *,
    user_id: str,
    symbol: str,
    entries: list[dict[str, Any]],
) -> dict[str, Any]:
    """Enregistre ou supprime (si vide) un lot de valeurs Uncle Stock pour (user_id, symbol)."""
    uid = (user_id or "").strip()
    if not uid:
        raise ValueError("Identifiant utilisateur requis.")
    canonical = _normalize_symbol(db_path, symbol)
    if not isinstance(entries, list):
        raise ValueError("Liste 'entries' requise.")
    if len(entries) > _MAX_BATCH_ENTRIES:
        raise ValueError(f"Lot trop volumineux (max {_MAX_BATCH_ENTRIES} entrées).")

    now = _now_iso()
    saved_count = 0
    deleted_count = 0

    with _connect(db_path) as conn:
        for raw_entry in entries:
            if not isinstance(raw_entry, dict):
                continue
            metric_id = str(raw_entry.get("metric_id") or "").strip()[:128]
            period_key = str(raw_entry.get("period_key") or "").strip()[:32]
            if not metric_id or not period_key:
                continue
            us_raw = str(raw_entry.get("uncle_stock_raw") or "").strip()[:128]
            us_num = _clean_finite_float(raw_entry.get("uncle_stock_num"))
            note = str(raw_entry.get("note") or "").strip()[:500]

            if not us_raw and not note:
                cur = conn.execute(
                    """
                    DELETE FROM finance_debug_uncle_stock_checks
                    WHERE user_id = ? AND symbol = ? AND metric_id = ? AND period_key = ?
                    """,
                    (uid, canonical, metric_id, period_key),
                )
                deleted_count += int(cur.rowcount or 0)
                continue

            conn.execute(
                """
                INSERT INTO finance_debug_uncle_stock_checks (
                    id, user_id, symbol, metric_id, period_key,
                    uncle_stock_raw, uncle_stock_num, note, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id, symbol, metric_id, period_key) DO UPDATE SET
                    uncle_stock_raw = excluded.uncle_stock_raw,
                    uncle_stock_num = excluded.uncle_stock_num,
                    note = excluded.note,
                    updated_at = excluded.updated_at
                """,
                (
                    uuid.uuid4().hex,
                    uid,
                    canonical,
                    metric_id,
                    period_key,
                    us_raw,
                    us_num,
                    note,
                    now,
                ),
            )
            saved_count += 1

        rows = conn.execute(
            """
            SELECT metric_id, period_key, uncle_stock_raw, uncle_stock_num, note, updated_at
            FROM finance_debug_uncle_stock_checks
            WHERE user_id = ? AND symbol = ?
            ORDER BY metric_id ASC, period_key ASC
            """,
            (uid, canonical),
        ).fetchall()

    return {
        "symbol": canonical,
        "saved_count": saved_count,
        "deleted_count": deleted_count,
        "checks": [_row_to_dict(r) for r in rows],
    }


def delete_uncle_stock_checks(
    db_path: Path,
    *,
    user_id: str,
    symbol: str,
) -> dict[str, Any]:
    """Supprime toutes les valeurs Uncle Stock enregistrées pour (user_id, symbol)."""
    uid = (user_id or "").strip()
    if not uid:
        raise ValueError("Identifiant utilisateur requis.")
    canonical = _normalize_symbol(db_path, symbol)
    with _connect(db_path) as conn:
        cur = conn.execute(
            """
            DELETE FROM finance_debug_uncle_stock_checks
            WHERE user_id = ? AND symbol = ?
            """,
            (uid, canonical),
        )
        deleted_count = int(cur.rowcount or 0)
    return {"symbol": canonical, "deleted_count": deleted_count}
