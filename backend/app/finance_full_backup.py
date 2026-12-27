"""Archive complète utilisateur Finance (.zip portable), vérification d'intégrité et reprise après sinistre.

Module Sprout isolé par `user_id` (100 % actif en Mode Hors-Ligne) :
- `run_warehouse_integrity_check` : exécute `PRAGMA quick_check` sur `finance_warehouse.db`.
- `create_warehouse_online_backup` : crée un snapshot cohérent à chaud via `sqlite3.Connection.backup()` (admin).
- `get_user_finance_backup_status` : expose l'état de santé, les compteurs SQLite+PG et l'historique serveur.
- `build_user_finance_backup_zip` : construit une archive `.zip` `clair_finance_backup_v1` (SHA-256 par entrée,
  tables SQLite + PostgreSQL de l'utilisateur, PDFs/slides optionnels, préférences navigateur).
- `preview_finance_backup_archive` : analyse dry-run sans écriture (anti ZIP-bomb + SHA-256 + diff).
- `restore_finance_backup_archive` : crée un snapshot `pre_restore` puis restaure atomiquement pour `user_id`.
- `restore_user_from_history_snapshot` : restaure un point de `history/` filtré strictement sur `user_id`.
"""

from __future__ import annotations

import datetime
import hashlib
import io
import json
import os
import re
import sqlite3
import uuid
import zipfile
from contextlib import closing
from pathlib import Path
from typing import Any

from sqlalchemy import select

from .finance_portfolio_backup_io import import_user_portfolios_json, normalize_portfolio_import_payload
from .finance_user_backup import (
    _BACKUP_LOCK,
    _decode_sqlite_value,
    _encode_sqlite_row,
    backup_finance_user_tables_json,
    verify_backup_payload_integrity,
)
from .finance_warehouse import _connect, init_warehouse
from .models import (
    FinanceBacktestStrategy,
    FinanceCustomIndicator,
    FinanceQuarterlyReport,
    FinanceSavedScreener,
    FinanceStockMoat,
    FinanceStockNews,
    FinanceStockSlideDeck,
    FinanceWatchlist,
    FinanceWatchlistItem,
)

FINANCE_BACKUP_ZIP_FORMAT = "clair_finance_backup_v1"
MAX_BACKUP_ZIP_ENTRIES = 4_000
MAX_BACKUP_UNCOMPRESSED_BYTES = 500 * 1024 * 1024
MAX_UPLOAD_ARCHIVE_BYTES = 250 * 1024 * 1024
MAX_WAREHOUSE_SNAPSHOTS = 2

_SAFE_SNAPSHOT_ID_RE = re.compile(r"^[A-Za-z0-9_.-]{1,120}$")

USER_SQLITE_SECTION_TABLES: dict[str, tuple[str, ...]] = {
    "portfolios": ("finance_user_portfolios", "finance_user_portfolio_holdings"),
    "watchlists": ("finance_user_watchlists", "finance_user_watchlist_items"),
    "saved_screeners": ("finance_user_saved_screeners",),
    "backtest": ("finance_user_backtest_strategies", "finance_backtest_runs"),
    "ai_analyses": ("finance_ai_analyses",),
    "game": ("finance_game_profiles", "finance_game_rounds"),
    "debug_checks": ("finance_debug_uncle_stock_checks",),
}


def _now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat()


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _safe_upload_file(upload_dir: Path, storage_name: str | None) -> Path | None:
    if not storage_name or Path(storage_name).name != storage_name:
        return None
    resolved = (upload_dir / storage_name).resolve()
    if resolved.parent != upload_dir.resolve() or not resolved.is_file():
        return None
    return resolved


def run_warehouse_integrity_check(db_path: Path) -> dict[str, Any]:
    """Exécute `PRAGMA quick_check` en lecture seule sur `finance_warehouse.db`."""
    checked_at = _now_iso()
    if not db_path.exists():
        return {
            "exists": False,
            "ok": True,
            "details": ["Entrepôt non encore initialisé."],
            "size_bytes": 0,
            "checked_at": checked_at,
        }
    size_bytes = int(db_path.stat().st_size)
    with closing(sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=30.0)) as conn:
        conn.execute("PRAGMA mmap_size=0;")
        rows = [str(r[0]) for r in conn.execute("PRAGMA quick_check;").fetchall()]
    is_ok = len(rows) == 1 and rows[0].lower() == "ok"
    return {
        "exists": True,
        "ok": is_ok,
        "details": rows[:20],
        "size_bytes": size_bytes,
        "checked_at": checked_at,
    }


def create_warehouse_online_backup(
    db_path: Path,
    backup_dir: Path,
    *,
    max_keep: int = MAX_WAREHOUSE_SNAPSHOTS,
) -> dict[str, Any]:
    """Crée un instantané SQLite cohérent à chaud via `sqlite3.Connection.backup()` (admin)."""
    if not db_path.exists():
        raise FileNotFoundError("Entrepôt finance_warehouse.db introuvable.")
    wh_dir = backup_dir / "warehouse"
    wh_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d_%H%M%S")
    target = wh_dir / f"finance_warehouse_{stamp}.db"
    tmp = wh_dir / f"finance_warehouse_{stamp}.db.tmp"

    with _BACKUP_LOCK:
        with closing(sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=30.0)) as src:
            src.execute("PRAGMA mmap_size=0;")
            with closing(sqlite3.connect(tmp, timeout=30.0)) as dst:
                dst.execute("PRAGMA mmap_size=0;")
                src.backup(dst, pages=2000)
                dst.commit()
        try:
            os.chmod(tmp, 0o600)
        except OSError:
            pass
        os.replace(tmp, target)

        snapshots = sorted(wh_dir.glob("finance_warehouse_*.db"))
        for stale in snapshots[:-max(1, max_keep)]:
            try:
                stale.unlink()
            except OSError:
                pass

    check = run_warehouse_integrity_check(target)
    return {
        "filename": target.name,
        "size_bytes": int(target.stat().st_size),
        "created_at": _now_iso(),
        "integrity_ok": bool(check["ok"]),
    }


def _collect_user_sqlite_tables(db_path: Path, user_id: str) -> dict[str, list[dict[str, Any]]]:
    init_warehouse(db_path)
    out: dict[str, list[dict[str, Any]]] = {}
    with closing(sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=30.0)) as conn:
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA mmap_size=0;")
        existing_tables = {
            str(r[0]) for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        for tables in USER_SQLITE_SECTION_TABLES.values():
            for table in tables:
                if table not in existing_tables:
                    out[table] = []
                    continue
                rows = conn.execute(f'SELECT * FROM "{table}" WHERE user_id = ?', (user_id,)).fetchall()
                out[table] = [_encode_sqlite_row(r) for r in rows]
    return out


def _collect_user_pg_tables(sessions: Any, user_id: str) -> dict[str, list[dict[str, Any]]]:
    out: dict[str, list[dict[str, Any]]] = {
        "finance_watchlists": [],
        "finance_watchlist_items": [],
        "finance_custom_indicators": [],
        "finance_saved_screeners": [],
        "finance_backtest_strategies": [],
        "finance_stock_moats": [],
        "finance_stock_news": [],
        "finance_quarterly_reports": [],
        "finance_stock_slide_decks": [],
    }
    if sessions is None:
        return out
    with sessions() as db:
        for w in db.scalars(select(FinanceWatchlist).where(FinanceWatchlist.user_id == user_id)).all():
            out["finance_watchlists"].append(
                {
                    "id": w.id,
                    "name": w.name,
                    "position": w.position,
                    "created_at": w.created_at.isoformat() if w.created_at else None,
                    "updated_at": w.updated_at.isoformat() if w.updated_at else None,
                }
            )
        for it in db.scalars(select(FinanceWatchlistItem).where(FinanceWatchlistItem.user_id == user_id)).all():
            out["finance_watchlist_items"].append(
                {
                    "id": it.id,
                    "list_id": it.list_id,
                    "symbol": it.symbol,
                    "yahoo_symbol": it.yahoo_symbol,
                    "eod_ticker": it.eod_ticker,
                    "name": it.name,
                    "exchange": it.exchange,
                    "currency": it.currency,
                    "note": it.note,
                    "position": it.position,
                    "created_at": it.created_at.isoformat() if it.created_at else None,
                }
            )
        for ci in db.scalars(select(FinanceCustomIndicator).where(FinanceCustomIndicator.user_id == user_id)).all():
            out["finance_custom_indicators"].append(
                {
                    "id": ci.id,
                    "name": ci.name,
                    "formula": ci.formula,
                    "pane": ci.pane,
                    "series_type": ci.series_type,
                    "color": ci.color,
                    "guide_lines": ci.guide_lines,
                    "created_at": ci.created_at.isoformat() if ci.created_at else None,
                }
            )
        for sc in db.scalars(select(FinanceSavedScreener).where(FinanceSavedScreener.user_id == user_id)).all():
            out["finance_saved_screeners"].append(
                {
                    "id": sc.id,
                    "seed_key": sc.seed_key,
                    "name": sc.name,
                    "category": sc.category,
                    "description": sc.description,
                    "rationale": sc.rationale,
                    "position": sc.position,
                    "is_pinned": bool(sc.is_pinned),
                    "is_deleted": bool(sc.is_deleted),
                    "config_json": sc.config_json or {},
                    "created_at": sc.created_at.isoformat() if sc.created_at else None,
                }
            )
        for bt in db.scalars(select(FinanceBacktestStrategy).where(FinanceBacktestStrategy.user_id == user_id)).all():
            out["finance_backtest_strategies"].append(
                {
                    "id": bt.id,
                    "name": bt.name,
                    "category": bt.category,
                    "mode": bt.mode,
                    "description": bt.description,
                    "position": bt.position,
                    "is_pinned": bool(bt.is_pinned),
                    "config_json": bt.config_json or {},
                    "last_summary_json": bt.last_summary_json,
                    "created_at": bt.created_at.isoformat() if bt.created_at else None,
                }
            )
        for mt in db.scalars(select(FinanceStockMoat).where(FinanceStockMoat.user_id == user_id)).all():
            out["finance_stock_moats"].append(
                {
                    "id": mt.id,
                    "symbol": mt.symbol,
                    "company_name": mt.company_name,
                    "moat_rating": mt.moat_rating,
                    "moat_score": mt.moat_score,
                    "pillars": mt.pillars,
                    "strengths": mt.strengths,
                    "weaknesses": mt.weaknesses,
                    "quantitative_signals": mt.quantitative_signals,
                    "summary_markdown": mt.summary_markdown,
                    "created_at": mt.created_at.isoformat() if mt.created_at else None,
                }
            )
        for nw in db.scalars(select(FinanceStockNews).where(FinanceStockNews.user_id == user_id)).all():
            out["finance_stock_news"].append(
                {
                    "id": nw.id,
                    "symbol": nw.symbol,
                    "company_name": nw.company_name,
                    "search_query": nw.search_query,
                    "summary_markdown": nw.summary_markdown,
                    "articles": nw.articles,
                    "created_at": nw.created_at.isoformat() if nw.created_at else None,
                }
            )
        for rp in db.scalars(select(FinanceQuarterlyReport).where(FinanceQuarterlyReport.user_id == user_id)).all():
            out["finance_quarterly_reports"].append(
                {
                    "id": rp.id,
                    "symbol": rp.symbol,
                    "company_name": rp.company_name,
                    "title": rp.title,
                    "period_label": rp.period_label,
                    "source_type": rp.source_type,
                    "filename": rp.filename,
                    "storage_name": rp.storage_name,
                    "extracted_text": rp.extracted_text,
                    "extracted_tables": rp.extracted_tables,
                    "summary_markdown": rp.summary_markdown,
                    "key_metrics": getattr(rp, "key_metrics", None),
                    "created_at": rp.created_at.isoformat() if rp.created_at else None,
                }
            )
        for sd in db.scalars(select(FinanceStockSlideDeck).where(FinanceStockSlideDeck.user_id == user_id)).all():
            out["finance_stock_slide_decks"].append(
                {
                    "id": sd.id,
                    "symbol": sd.symbol,
                    "company_name": sd.company_name,
                    "slide_count": sd.slide_count,
                    "style_preset": sd.style_preset,
                    "include_web_search": bool(sd.include_web_search),
                    "status": sd.status,
                    "text_model": sd.text_model,
                    "image_model": sd.image_model,
                    "data_snapshot_json": sd.data_snapshot_json,
                    "slides_json": sd.slides_json,
                    "created_at": sd.created_at.isoformat() if sd.created_at else None,
                }
            )
    return out


def _compute_section_counts(
    sqlite_tables: dict[str, list[dict[str, Any]]],
    pg_tables: dict[str, list[dict[str, Any]]],
) -> dict[str, int]:
    return {
        "portfolios": len(sqlite_tables.get("finance_user_portfolios") or []),
        "holdings": len(sqlite_tables.get("finance_user_portfolio_holdings") or []),
        "watchlists": max(
            len(pg_tables.get("finance_watchlists") or []),
            len(sqlite_tables.get("finance_user_watchlists") or []),
        ),
        "watchlist_items": max(
            len(pg_tables.get("finance_watchlist_items") or []),
            len(sqlite_tables.get("finance_user_watchlist_items") or []),
        ),
        "saved_screeners": max(
            len(pg_tables.get("finance_saved_screeners") or []),
            len(sqlite_tables.get("finance_user_saved_screeners") or []),
        ),
        "custom_indicators": len(pg_tables.get("finance_custom_indicators") or []),
        "backtest_strategies": max(
            len(pg_tables.get("finance_backtest_strategies") or []),
            len(sqlite_tables.get("finance_user_backtest_strategies") or []),
        ),
        "backtest_runs": len(sqlite_tables.get("finance_backtest_runs") or []),
        "ai_analyses": len(sqlite_tables.get("finance_ai_analyses") or []),
        "moats": len(pg_tables.get("finance_stock_moats") or []),
        "stock_news": len(pg_tables.get("finance_stock_news") or []),
        "quarterly_reports": len(pg_tables.get("finance_quarterly_reports") or []),
        "slide_decks": len(pg_tables.get("finance_stock_slide_decks") or []),
        "game_rounds": len(sqlite_tables.get("finance_game_rounds") or []),
        "debug_checks": len(sqlite_tables.get("finance_debug_uncle_stock_checks") or []),
    }


def get_user_finance_backup_status(
    db_path: Path,
    backup_dir: Path,
    sessions: Any,
    user_id: str,
    *,
    include_warehouse_check: bool = False,
) -> dict[str, Any]:
    """Retourne l'état complet des sauvegardes Finance et la liste de l'historique disponible."""
    sqlite_tables = _collect_user_sqlite_tables(db_path, user_id)
    pg_tables = _collect_user_pg_tables(sessions, user_id)
    counts = _compute_section_counts(sqlite_tables, pg_tables)

    latest_info: dict[str, Any] = {"exists": False}
    latest_path = backup_dir / "latest.json"
    if latest_path.is_file():
        try:
            raw = json.loads(latest_path.read_text(encoding="utf-8"))
            latest_info = {
                "exists": True,
                "exported_at": raw.get("exported_at"),
                "reason": raw.get("reason", "auto"),
                "sha256": raw.get("sha256"),
                "integrity_ok": verify_backup_payload_integrity(raw),
                "size_bytes": int(latest_path.stat().st_size),
            }
        except (OSError, ValueError):
            latest_info = {"exists": True, "integrity_ok": False, "size_bytes": int(latest_path.stat().st_size)}

    history_items: list[dict[str, Any]] = []
    history_dir = backup_dir / "history"
    if history_dir.is_dir():
        for snap_file in sorted(history_dir.glob("finance_user_backup_*.json"), reverse=True)[:30]:
            try:
                raw = json.loads(snap_file.read_text(encoding="utf-8"))
                tables = raw.get("tables") if isinstance(raw, dict) else {}
                u_portfolios = sum(
                    1
                    for r in (tables.get("finance_user_portfolios") or [])
                    if isinstance(r, dict) and str(r.get("user_id") or "") == user_id
                )
                u_holdings = sum(
                    1
                    for r in (tables.get("finance_user_portfolio_holdings") or [])
                    if isinstance(r, dict) and str(r.get("user_id") or "") == user_id
                )
                u_watchlists = sum(
                    1
                    for r in (tables.get("finance_user_watchlists") or [])
                    if isinstance(r, dict) and str(r.get("user_id") or "") == user_id
                )
                history_items.append(
                    {
                        "id": snap_file.stem,
                        "exported_at": raw.get("exported_at"),
                        "reason": raw.get("reason", "auto"),
                        "sha256": raw.get("sha256"),
                        "integrity_ok": verify_backup_payload_integrity(raw),
                        "size_bytes": int(snap_file.stat().st_size),
                        "user_counts": {
                            "portfolios": u_portfolios,
                            "holdings": u_holdings,
                            "watchlists": u_watchlists,
                        },
                    }
                )
            except (OSError, ValueError):
                continue

    wh_snapshots: list[dict[str, Any]] = []
    wh_dir = backup_dir / "warehouse"
    if wh_dir.is_dir():
        for f in sorted(wh_dir.glob("finance_warehouse_*.db"), reverse=True):
            wh_snapshots.append(
                {
                    "filename": f.name,
                    "size_bytes": int(f.stat().st_size),
                    "modified_at": datetime.datetime.fromtimestamp(
                        f.stat().st_mtime, tz=datetime.timezone.utc
                    ).replace(microsecond=0).isoformat(),
                }
            )

    warehouse_health = (
        run_warehouse_integrity_check(db_path)
        if include_warehouse_check
        else {
            "exists": db_path.exists(),
            "ok": None,
            "size_bytes": int(db_path.stat().st_size) if db_path.exists() else 0,
            "checked_at": None,
        }
    )

    return {
        "latest": latest_info,
        "counts": counts,
        "history": history_items,
        "warehouse_health": warehouse_health,
        "warehouse_snapshots": wh_snapshots,
    }


def build_user_finance_backup_zip(
    db_path: Path,
    sessions: Any,
    upload_dir: Path,
    user_id: str,
    *,
    include_files: bool = True,
    browser_preferences: dict[str, Any] | None = None,
) -> tuple[bytes, dict[str, Any]]:
    """Construit une archive `.zip` portable `clair_finance_backup_v1` isolée par `user_id`."""
    sqlite_tables = _collect_user_sqlite_tables(db_path, user_id)
    pg_tables = _collect_user_pg_tables(sessions, user_id)
    counts = _compute_section_counts(sqlite_tables, pg_tables)

    entries: dict[str, bytes] = {}
    entries["sqlite_tables.json"] = json.dumps(sqlite_tables, ensure_ascii=False, indent=2).encode("utf-8")
    entries["pg_tables.json"] = json.dumps(pg_tables, ensure_ascii=False, indent=2).encode("utf-8")
    if isinstance(browser_preferences, dict) and browser_preferences:
        entries["browser_preferences.json"] = json.dumps(
            browser_preferences, ensure_ascii=False, indent=2
        ).encode("utf-8")

    files_bundled = 0
    if include_files and upload_dir.is_dir():
        for rp in pg_tables.get("finance_quarterly_reports") or []:
            sname = rp.get("storage_name")
            fpath = _safe_upload_file(upload_dir, sname)
            if fpath is not None:
                entries[f"files/{fpath.name}"] = fpath.read_bytes()
                files_bundled += 1
        for deck in pg_tables.get("finance_stock_slide_decks") or []:
            slides = deck.get("slides_json")
            if isinstance(slides, list):
                for sl in slides:
                    if not isinstance(sl, dict):
                        continue
                    sname = sl.get("storage_name")
                    fpath = _safe_upload_file(upload_dir, sname)
                    if fpath is not None and f"files/{fpath.name}" not in entries:
                        entries[f"files/{fpath.name}"] = fpath.read_bytes()
                        files_bundled += 1

    manifest = {
        "format": FINANCE_BACKUP_ZIP_FORMAT,
        "schema_version": 1,
        "exported_at": _now_iso(),
        "counts": counts,
        "files_count": files_bundled,
        "has_browser_preferences": "browser_preferences.json" in entries,
        "entries_sha256": {name: _sha256_bytes(blob) for name, blob in sorted(entries.items())},
    }
    manifest_bytes = json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8")

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        zf.writestr("manifest.json", manifest_bytes)
        for name, blob in sorted(entries.items()):
            zf.writestr(name, blob)
    return buf.getvalue(), manifest


def _read_and_validate_zip(raw_bytes: bytes) -> tuple[dict[str, Any], dict[str, bytes]]:
    if len(raw_bytes) > MAX_UPLOAD_ARCHIVE_BYTES:
        raise ValueError("Archive trop volumineuse (maximum 250 Mo).")
    try:
        zf = zipfile.ZipFile(io.BytesIO(raw_bytes), "r")
    except zipfile.BadZipFile as exc:
        raise ValueError("Fichier ZIP invalide ou corrompu.") from exc

    with zf:
        infos = zf.infolist()
        if len(infos) > MAX_BACKUP_ZIP_ENTRIES:
            raise ValueError(f"Archive rejetée : plus de {MAX_BACKUP_ZIP_ENTRIES} entrées.")
        total_uncompressed = 0
        files_map: dict[str, bytes] = {}
        for info in infos:
            name = info.filename
            if name.startswith("/") or ".." in Path(name).parts or "\\" in name:
                raise ValueError(f"Chemin interdit dans l'archive : {name}")
            if info.is_dir():
                continue
            if int(info.file_size) < 0 or total_uncompressed + int(info.file_size) > MAX_BACKUP_UNCOMPRESSED_BYTES:
                raise ValueError("Archive rejetée : taille décompressée supérieure à 500 Mo.")
            remaining = MAX_BACKUP_UNCOMPRESSED_BYTES - total_uncompressed
            with zf.open(info, "r") as fp:
                data = fp.read(remaining + 1)
            if len(data) > remaining:
                raise ValueError("Archive rejetée : taille décompressée supérieure à 500 Mo.")
            total_uncompressed += len(data)
            files_map[name] = data

    if "manifest.json" not in files_map:
        raise ValueError("Archive invalide : manifest.json manquant.")
    manifest = json.loads(files_map["manifest.json"].decode("utf-8"))
    if not isinstance(manifest, dict) or manifest.get("format") != FINANCE_BACKUP_ZIP_FORMAT:
        raise ValueError("Format d'archive Finance non reconnu.")

    expected_hashes = manifest.get("entries_sha256")
    if not isinstance(expected_hashes, dict):
        raise ValueError("Manifest invalide : empreintes SHA-256 manquantes.")
    for entry_name, expected_sha in expected_hashes.items():
        if entry_name not in files_map:
            raise ValueError(f"Archive incomplète : entrée manquante ({entry_name}).")
        if _sha256_bytes(files_map[entry_name]) != str(expected_sha):
            raise ValueError(f"Intégrité compromise (SHA-256 invalide) sur {entry_name}.")

    return manifest, files_map


def preview_finance_backup_archive(
    raw_bytes: bytes,
    *,
    filename: str,
    db_path: Path,
    sessions: Any,
    user_id: str,
) -> dict[str, Any]:
    """Analyse dry-run sans écriture d'une archive `.zip` ou d'un export `.json`."""
    current_sqlite = _collect_user_sqlite_tables(db_path, user_id)
    current_pg = _collect_user_pg_tables(sessions, user_id)
    current_counts = _compute_section_counts(current_sqlite, current_pg)

    is_zip = filename.lower().endswith(".zip") or raw_bytes[:2] == b"PK"
    if is_zip:
        manifest, files_map = _read_and_validate_zip(raw_bytes)
        in_sqlite = json.loads(files_map.get("sqlite_tables.json", b"{}").decode("utf-8"))
        in_pg = json.loads(files_map.get("pg_tables.json", b"{}").decode("utf-8"))
        incoming_counts = _compute_section_counts(in_sqlite, in_pg)
        sections = {
            k: {"incoming": int(incoming_counts.get(k, 0)), "current": int(current_counts.get(k, 0))}
            for k in sorted(set(incoming_counts) | set(current_counts))
        }
        return {
            "format": FINANCE_BACKUP_ZIP_FORMAT,
            "exported_at": manifest.get("exported_at"),
            "integrity_ok": True,
            "sections": sections,
            "has_browser_preferences": "browser_preferences.json" in files_map,
            "files_count": sum(1 for n in files_map if n.startswith("files/")),
            "warnings": [],
        }

    try:
        raw_json = json.loads(raw_bytes.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as exc:
        raise ValueError("Fichier JSON illisible.") from exc
    if isinstance(raw_json, dict) and raw_json.get("sha256") and not verify_backup_payload_integrity(raw_json):
        raise ValueError("Intégrité du fichier JSON compromise (SHA-256 invalide).")

    pockets = normalize_portfolio_import_payload(raw_json, user_id=user_id)
    in_holdings = sum(len(p["holdings"]) for p in pockets)
    return {
        "format": "clair_finance_json",
        "exported_at": raw_json.get("exported_at") if isinstance(raw_json, dict) else None,
        "integrity_ok": True,
        "sections": {
            "portfolios": {"incoming": len(pockets), "current": current_counts["portfolios"]},
            "holdings": {"incoming": in_holdings, "current": current_counts["holdings"]},
        },
        "has_browser_preferences": False,
        "files_count": 0,
        "warnings": [],
    }


def _restore_sqlite_user_tables_atomic(
    db_path: Path,
    user_id: str,
    sqlite_tables: dict[str, Any],
    *,
    mode: str,
    allowed_tables: set[str],
) -> dict[str, int]:
    init_warehouse(db_path)
    restored: dict[str, int] = {}
    with _BACKUP_LOCK:
        with _connect(db_path) as conn:
            conn.isolation_level = None
            conn.execute("BEGIN IMMEDIATE")
            try:
                existing_tables = {
                    str(r[0])
                    for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
                }
                # Ordre parent -> enfant pour préserver les FK en cas de remapping anti-collision inter-utilisateurs
                ordered_tables = [
                    "finance_user_portfolios",
                    "finance_user_portfolio_holdings",
                    "finance_user_watchlists",
                    "finance_user_watchlist_items",
                    "finance_user_saved_screeners",
                    "finance_user_backtest_strategies",
                    "finance_backtest_runs",
                    "finance_ai_analyses",
                    "finance_game_profiles",
                    "finance_game_rounds",
                    "finance_debug_uncle_stock_checks",
                ]
                table_order = [t for t in ordered_tables if t in allowed_tables] + [
                    t for t in sorted(allowed_tables) if t not in ordered_tables
                ]
                parent_fk_map: dict[str, tuple[str, str]] = {
                    "finance_user_portfolio_holdings": ("portfolio_id", "finance_user_portfolios"),
                    "finance_user_watchlist_items": ("list_id", "finance_user_watchlists"),
                    "finance_backtest_runs": ("strategy_id", "finance_user_backtest_strategies"),
                }
                id_remaps: dict[str, dict[str, str]] = {}

                for table in table_order:
                    if table not in existing_tables:
                        continue
                    rows = sqlite_tables.get(table)
                    if not isinstance(rows, list):
                        continue
                    if mode == "replace":
                        conn.execute(f'DELETE FROM "{table}" WHERE user_id = ?', (user_id,))
                    valid_cols = [str(c[1]) for c in conn.execute(f'PRAGMA table_info("{table}")').fetchall()]
                    col_set = set(valid_cols)
                    has_id_col = "id" in col_set
                    fk_info = parent_fk_map.get(table)
                    cnt = 0
                    for item in rows:
                        if not isinstance(item, dict):
                            continue
                        stamped = {**item, "user_id": user_id}
                        if fk_info is not None:
                            fk_col, parent_table = fk_info
                            old_fk = stamped.get(fk_col)
                            if old_fk is not None and str(old_fk) in id_remaps.get(parent_table, {}):
                                stamped[fk_col] = id_remaps[parent_table][str(old_fk)]
                        if has_id_col and stamped.get("id") is not None:
                            row_id = str(stamped["id"])
                            existing_owner = conn.execute(
                                f'SELECT user_id FROM "{table}" WHERE id = ?',
                                (row_id,),
                            ).fetchone()
                            if existing_owner is not None and str(existing_owner[0]) != user_id:
                                new_id = uuid.uuid4().hex
                                id_remaps.setdefault(table, {})[row_id] = new_id
                                stamped["id"] = new_id
                        present_cols = [c for c in valid_cols if c in stamped and c in col_set]
                        if not present_cols:
                            continue
                        col_sql = ", ".join(f'"{c}"' for c in present_cols)
                        placeholders = ", ".join("?" for _ in present_cols)
                        values = [_decode_sqlite_value(stamped[c]) for c in present_cols]
                        conn.execute(
                            f'INSERT OR REPLACE INTO "{table}" ({col_sql}) VALUES ({placeholders})',
                            values,
                        )
                        cnt += 1
                    restored[table] = cnt
                conn.execute("COMMIT")
            except Exception:
                conn.execute("ROLLBACK")
                raise
    return restored


def _restore_pg_user_tables(
    sessions: Any,
    user_id: str,
    pg_tables: dict[str, Any],
    *,
    mode: str,
    selected_sections: set[str],
    storage_name_remap: dict[str, str] | None = None,
) -> dict[str, int]:
    restored: dict[str, int] = {}
    if sessions is None:
        return restored
    with sessions() as db:
        if "watchlists" in selected_sections:
            if mode == "replace":
                for it in db.scalars(select(FinanceWatchlistItem).where(FinanceWatchlistItem.user_id == user_id)).all():
                    db.delete(it)
                for wl in db.scalars(select(FinanceWatchlist).where(FinanceWatchlist.user_id == user_id)).all():
                    db.delete(wl)
                db.flush()
            wl_cnt = 0
            wl_ids: set[str] = set()
            for r in pg_tables.get("finance_watchlists") or []:
                if not isinstance(r, dict) or not r.get("id"):
                    continue
                wid = str(r["id"])
                existing = db.get(FinanceWatchlist, wid)
                if existing is not None and existing.user_id != user_id:
                    continue
                if existing is None:
                    db.add(
                        FinanceWatchlist(
                            id=wid,
                            user_id=user_id,
                            name=str(r.get("name") or "Liste")[:80],
                            position=int(r.get("position") or 0),
                        )
                    )
                    wl_cnt += 1
                wl_ids.add(wid)
            db.flush()
            it_cnt = 0
            for r in pg_tables.get("finance_watchlist_items") or []:
                if not isinstance(r, dict) or str(r.get("list_id") or "") not in wl_ids:
                    continue
                lid = str(r["list_id"])
                sym = str(r.get("symbol") or "").strip().upper()
                if not sym:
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
                            id=str(r.get("id") or ""),
                            list_id=lid,
                            user_id=user_id,
                            symbol=sym,
                            yahoo_symbol=str(r.get("yahoo_symbol") or "")[:32],
                            eod_ticker=str(r.get("eod_ticker") or "")[:32],
                            name=str(r.get("name") or sym)[:160],
                            exchange=str(r.get("exchange") or "")[:32],
                            currency=str(r.get("currency") or "")[:16],
                            note=str(r.get("note") or "")[:500],
                            position=int(r.get("position") or 0),
                        )
                    )
                    it_cnt += 1
            restored["watchlists"] = wl_cnt
            restored["watchlist_items"] = it_cnt

        if "custom_indicators" in selected_sections:
            if mode == "replace":
                for ci in db.scalars(select(FinanceCustomIndicator).where(FinanceCustomIndicator.user_id == user_id)).all():
                    db.delete(ci)
                db.flush()
            cnt = 0
            for r in pg_tables.get("finance_custom_indicators") or []:
                if not isinstance(r, dict) or not r.get("id"):
                    continue
                cid = str(r["id"])
                if db.get(FinanceCustomIndicator, cid) is not None:
                    continue
                db.add(
                    FinanceCustomIndicator(
                        id=cid,
                        user_id=user_id,
                        name=str(r.get("name") or "Indicateur")[:80],
                        formula=str(r.get("formula") or "")[:4000],
                        pane=str(r.get("pane") or "overlay")[:24],
                        series_type=str(r.get("series_type") or "line")[:24],
                        color=str(r.get("color") or "#2563eb")[:24],
                        guide_lines=r.get("guide_lines"),
                    )
                )
                cnt += 1
            restored["custom_indicators"] = cnt

        if "saved_screeners" in selected_sections:
            if mode == "replace":
                for sc in db.scalars(select(FinanceSavedScreener).where(FinanceSavedScreener.user_id == user_id)).all():
                    db.delete(sc)
                db.flush()
            cnt = 0
            for r in pg_tables.get("finance_saved_screeners") or []:
                if not isinstance(r, dict) or not r.get("id"):
                    continue
                sid = str(r["id"])
                if db.get(FinanceSavedScreener, sid) is not None:
                    continue
                db.add(
                    FinanceSavedScreener(
                        id=sid,
                        user_id=user_id,
                        seed_key=r.get("seed_key"),
                        name=str(r.get("name") or "Filtre")[:120],
                        category=str(r.get("category") or "Mes filtres")[:60],
                        description=str(r.get("description") or "")[:500],
                        rationale=str(r.get("rationale") or "")[:1000],
                        position=int(r.get("position") or 0),
                        is_pinned=bool(r.get("is_pinned")),
                        is_deleted=bool(r.get("is_deleted")),
                        config_json=r.get("config_json") if isinstance(r.get("config_json"), dict) else {},
                    )
                )
                cnt += 1
            restored["saved_screeners"] = cnt

        if "backtest" in selected_sections:
            if mode == "replace":
                for bt in db.scalars(select(FinanceBacktestStrategy).where(FinanceBacktestStrategy.user_id == user_id)).all():
                    db.delete(bt)
                db.flush()
            cnt = 0
            for r in pg_tables.get("finance_backtest_strategies") or []:
                if not isinstance(r, dict) or not r.get("id"):
                    continue
                bid = str(r["id"])
                if db.get(FinanceBacktestStrategy, bid) is not None:
                    continue
                db.add(
                    FinanceBacktestStrategy(
                        id=bid,
                        user_id=user_id,
                        name=str(r.get("name") or "Stratégie")[:120],
                        category=str(r.get("category") or "Mes stratégies")[:60],
                        mode=str(r.get("mode") or "hybrid")[:24],
                        description=str(r.get("description") or "")[:500],
                        position=int(r.get("position") or 0),
                        is_pinned=bool(r.get("is_pinned")),
                        config_json=r.get("config_json") if isinstance(r.get("config_json"), dict) else {},
                        last_summary_json=r.get("last_summary_json"),
                    )
                )
                cnt += 1
            restored["backtest_strategies"] = cnt

        if "ai_analyses" in selected_sections:
            moat_cnt = 0
            for r in pg_tables.get("finance_stock_moats") or []:
                if not isinstance(r, dict) or not r.get("id") or db.get(FinanceStockMoat, str(r["id"])) is not None:
                    continue
                db.add(
                    FinanceStockMoat(
                        id=str(r["id"]),
                        user_id=user_id,
                        symbol=str(r.get("symbol") or "")[:32],
                        company_name=str(r.get("company_name") or "")[:200],
                        moat_rating=str(r.get("moat_rating") or "none")[:32],
                        moat_score=int(r.get("moat_score") if r.get("moat_score") is not None else 50),
                        pillars=r.get("pillars") if isinstance(r.get("pillars"), list) else [],
                        strengths=r.get("strengths") if isinstance(r.get("strengths"), list) else [],
                        weaknesses=r.get("weaknesses") if isinstance(r.get("weaknesses"), list) else [],
                        quantitative_signals=(
                            r.get("quantitative_signals")
                            if isinstance(r.get("quantitative_signals"), list)
                            else []
                        ),
                        summary_markdown=str(r.get("summary_markdown") or r.get("analysis_markdown") or ""),
                    )
                )
                moat_cnt += 1
            restored["moats"] = moat_cnt

            news_cnt = 0
            for r in pg_tables.get("finance_stock_news") or []:
                if not isinstance(r, dict) or not r.get("id") or db.get(FinanceStockNews, str(r["id"])) is not None:
                    continue
                raw_articles = r.get("articles") if r.get("articles") is not None else r.get("sources")
                db.add(
                    FinanceStockNews(
                        id=str(r["id"]),
                        user_id=user_id,
                        symbol=str(r.get("symbol") or "")[:32],
                        company_name=str(r.get("company_name") or "")[:200],
                        search_query=str(r.get("search_query") or r.get("query") or "")[:250],
                        summary_markdown=str(r.get("summary_markdown") or ""),
                        articles=raw_articles if isinstance(raw_articles, list) else [],
                    )
                )
                news_cnt += 1
            restored["stock_news"] = news_cnt

            deck_cnt = 0
            for r in pg_tables.get("finance_stock_slide_decks") or []:
                if not isinstance(r, dict) or not r.get("id") or db.get(FinanceStockSlideDeck, str(r["id"])) is not None:
                    continue
                db.add(
                    FinanceStockSlideDeck(
                        id=str(r["id"]),
                        user_id=user_id,
                        symbol=str(r.get("symbol") or "")[:32],
                        company_name=str(r.get("company_name") or "")[:200],
                        slide_count=int(r.get("slide_count") or 2),
                        style_preset=str(r.get("style_preset") or r.get("style_id") or "sketchnote_fun")[:40],
                        include_web_search=bool(r.get("include_web_search")),
                        status=str(r.get("status") or "ready")[:24],
                        text_model=str(r.get("text_model") or "")[:120],
                        image_model=str(r.get("image_model") or "")[:120],
                        data_snapshot_json=(
                            r.get("data_snapshot_json") if isinstance(r.get("data_snapshot_json"), dict) else {}
                        ),
                        slides_json=r.get("slides_json") if isinstance(r.get("slides_json"), list) else [],
                    )
                )
                deck_cnt += 1
            restored["slide_decks"] = deck_cnt

            rep_cnt = 0
            allowed_storage = storage_name_remap or {}
            for r in pg_tables.get("finance_quarterly_reports") or []:
                if not isinstance(r, dict) or not r.get("id") or db.get(FinanceQuarterlyReport, str(r["id"])) is not None:
                    continue
                raw_storage = str(r.get("storage_name") or "").strip()
                safe_storage = allowed_storage.get(raw_storage) if raw_storage else None
                db.add(
                    FinanceQuarterlyReport(
                        id=str(r["id"]),
                        user_id=user_id,
                        symbol=str(r.get("symbol") or "")[:32],
                        company_name=str(r.get("company_name") or "")[:200],
                        title=str(r.get("title") or "Rapport")[:255],
                        period_label=str(r.get("period_label") or "")[:60],
                        source_type=str(r.get("source_type") or "text")[:24],
                        filename=str(r.get("filename") or "rapport.txt")[:255],
                        storage_name=safe_storage,
                        extracted_text=str(r.get("extracted_text") or ""),
                        extracted_tables=r.get("extracted_tables"),
                        summary_markdown=str(r.get("summary_markdown") or ""),
                        key_metrics=r.get("key_metrics"),
                    )
                )
                rep_cnt += 1
            restored["quarterly_reports"] = rep_cnt

        db.commit()
    return restored


def restore_finance_backup_archive(
    raw_bytes: bytes,
    *,
    filename: str,
    db_path: Path,
    backup_dir: Path,
    sessions: Any,
    upload_dir: Path,
    user_id: str,
    mode: str = "merge",
    sections: list[str] | None = None,
) -> dict[str, Any]:
    """Crée un snapshot `pre_restore` puis restaure une archive `.zip` ou `.json` pour `user_id`."""
    if mode not in {"merge", "replace"}:
        raise ValueError("Mode de restauration invalide (attendu : merge ou replace).")

    backup_finance_user_tables_json(db_path, backup_dir=backup_dir, reason="pre_restore")

    is_zip = filename.lower().endswith(".zip") or raw_bytes[:2] == b"PK"
    if not is_zip:
        raw_json = json.loads(raw_bytes.decode("utf-8"))
        if isinstance(raw_json, dict) and raw_json.get("sha256") and not verify_backup_payload_integrity(raw_json):
            raise ValueError("Intégrité du fichier JSON compromise (SHA-256 invalide).")
        res = import_user_portfolios_json(db_path, user_id, raw_json, mode=mode)
        backup_finance_user_tables_json(db_path, backup_dir=backup_dir, reason="post_restore")
        return {"format": "clair_finance_json", "mode": mode, "restored": res, "browser_preferences": None}

    _manifest, files_map = _read_and_validate_zip(raw_bytes)
    in_sqlite = json.loads(files_map.get("sqlite_tables.json", b"{}").decode("utf-8"))
    in_pg = json.loads(files_map.get("pg_tables.json", b"{}").decode("utf-8"))

    all_sections = set(USER_SQLITE_SECTION_TABLES) | {"custom_indicators"}
    selected = set(sections) & all_sections if sections else all_sections
    allowed_sqlite: set[str] = set()
    for sec in selected:
        allowed_sqlite.update(USER_SQLITE_SECTION_TABLES.get(sec, ()))

    sqlite_res = _restore_sqlite_user_tables_atomic(
        db_path, user_id, in_sqlite, mode=mode, allowed_tables=allowed_sqlite
    )

    files_restored = 0
    storage_name_remap: dict[str, str] = {}
    if "ai_analyses" in selected:
        upload_dir.mkdir(parents=True, exist_ok=True)
        resolved_upload = upload_dir.resolve()
        for entry_name, blob in files_map.items():
            if not entry_name.startswith("files/"):
                continue
            base = Path(entry_name).name
            if not base or not (base.startswith("finrep-") or base.startswith("finance_slide_")):
                continue
            dest = (resolved_upload / base).resolve()
            if dest.parent != resolved_upload:
                continue
            target_name = base
            if dest.exists():
                prefix = "finrep-" if base.startswith("finrep-") else "finance_slide_"
                suffix = Path(base).suffix.lower()
                safe_suffix = suffix if suffix in {".pdf", ".png", ".jpg", ".jpeg", ".webp", ".txt"} else ""
                target_name = f"{prefix}{uuid.uuid4().hex}{safe_suffix}"
                dest = (resolved_upload / target_name).resolve()
            dest.write_bytes(blob)
            storage_name_remap[base] = target_name
            files_restored += 1

    pg_res = _restore_pg_user_tables(
        sessions,
        user_id,
        in_pg,
        mode=mode,
        selected_sections=selected,
        storage_name_remap=storage_name_remap,
    )

    browser_prefs = None
    if "browser_preferences.json" in files_map:
        try:
            parsed_prefs = json.loads(files_map["browser_preferences.json"].decode("utf-8"))
            if isinstance(parsed_prefs, dict):
                browser_prefs = parsed_prefs
        except ValueError:
            browser_prefs = None

    backup_finance_user_tables_json(db_path, backup_dir=backup_dir, reason="post_restore")
    return {
        "format": FINANCE_BACKUP_ZIP_FORMAT,
        "mode": mode,
        "restored": {**sqlite_res, **pg_res, "files": files_restored},
        "browser_preferences": browser_prefs,
    }


def restore_user_from_history_snapshot(
    snapshot_id: str,
    *,
    db_path: Path,
    backup_dir: Path,
    sessions: Any,
    user_id: str,
    mode: str = "merge",
    dry_run: bool = False,
) -> dict[str, Any]:
    """Restaure les données de `user_id` depuis un point d'historique serveur (`history/*.json`)."""
    clean_id = (snapshot_id or "").strip()
    if not _SAFE_SNAPSHOT_ID_RE.match(clean_id):
        raise ValueError("Identifiant de sauvegarde invalide.")
    history_dir = (backup_dir / "history").resolve()
    filename = clean_id if clean_id.endswith(".json") else f"{clean_id}.json"
    snap_path = (history_dir / filename).resolve()
    if snap_path.parent != history_dir or not snap_path.is_file():
        raise FileNotFoundError("Point de sauvegarde introuvable.")

    raw = json.loads(snap_path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict) or not isinstance(raw.get("tables"), dict):
        raise ValueError("Fichier d'historique invalide.")
    if not verify_backup_payload_integrity(raw):
        raise ValueError("Intégrité du snapshot compromise (SHA-256 invalide).")

    filtered_tables: dict[str, list[dict[str, Any]]] = {}
    for tbl, rows in raw["tables"].items():
        if not isinstance(rows, list):
            continue
        filtered_tables[tbl] = [
            r for r in rows if isinstance(r, dict) and str(r.get("user_id") or "") == user_id
        ]

    counts = {tbl: len(rows) for tbl, rows in filtered_tables.items() if rows}
    if dry_run:
        return {
            "snapshot_id": clean_id,
            "exported_at": raw.get("exported_at"),
            "dry_run": True,
            "counts": counts,
        }

    backup_finance_user_tables_json(db_path, backup_dir=backup_dir, reason="pre_restore")
    allowed = {t for tables in USER_SQLITE_SECTION_TABLES.values() for t in tables}
    sqlite_res = _restore_sqlite_user_tables_atomic(
        db_path, user_id, filtered_tables, mode=mode, allowed_tables=allowed
    )
    backup_finance_user_tables_json(db_path, backup_dir=backup_dir, reason="post_restore")
    return {
        "snapshot_id": clean_id,
        "exported_at": raw.get("exported_at"),
        "dry_run": False,
        "mode": mode,
        "restored": sqlite_res,
    }
