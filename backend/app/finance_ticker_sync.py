"""Synchronisation asynchrone non bloquante par titre (Stale-While-Revalidate).

Module Sprout gérant un registre *single-flight* en mémoire par ``canonical_symbol`` :
- déduplique les demandes concurrentes sur le même titre (`/details`, `/statements`, `/dossier`) ;
- borne le parallélisme à 2 titres simultanés (protection quota EODHD & verrous SQLite) ;
- respecte ``DEMO_MODE`` et s'arrête coopérativement lors de ``prepare-shutdown`` / ``lifespan``.
"""

from __future__ import annotations

import asyncio
from contextlib import suppress
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
import logging
from contextlib import closing
from pathlib import Path
import sqlite3
from typing import Any
import weakref

from .config import Settings

_logger = logging.getLogger(__name__)

MAX_CONCURRENT_TICKER_SYNCS = 2
_MAX_REGISTRY_ENTRIES = 512


@dataclass
class TickerSyncState:
    canonical_symbol: str
    status: str = "idle"  # "idle" | "syncing" | "done" | "error"
    stage: str = "idle"  # "idle" | "queued" | "bars" | "dossier" | "done" | "error"
    stage_label: str = "À jour"
    progress_pct: int = 0
    generation: int = 0
    stale_parts: list[str] = field(default_factory=list)
    is_initial_sync: bool = False
    started_at: str | None = None
    finished_at: str | None = None
    error: str | None = None


_SYNC_STATES: dict[str, TickerSyncState] = {}
_ACTIVE_TASKS: dict[str, asyncio.Task[None]] = {}
_LOOP_SEMAPHORES: weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore] = (
    weakref.WeakKeyDictionary()
)
_SHUTTING_DOWN = False


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _norm_symbol(symbol: str) -> str:
    return str(symbol or "").strip().upper()


def _get_loop_semaphore() -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    sem = _LOOP_SEMAPHORES.get(loop)
    if sem is None:
        sem = asyncio.Semaphore(MAX_CONCURRENT_TICKER_SYNCS)
        _LOOP_SEMAPHORES[loop] = sem
    return sem


def _trim_registry() -> None:
    if len(_SYNC_STATES) <= _MAX_REGISTRY_ENTRIES:
        return
    idle_keys = [k for k in _SYNC_STATES if k not in _ACTIVE_TASKS]
    excess = len(_SYNC_STATES) - _MAX_REGISTRY_ENTRIES
    for key in idle_keys[: max(0, excess)]:
        _SYNC_STATES.pop(key, None)


def build_sync_status_payload(
    canonical_symbol: str,
    *,
    state: str,
    syncing: bool,
    stage: str | None = None,
    stage_label: str | None = None,
    progress_pct: int | None = None,
    stale_parts: list[str] | None = None,
    is_initial_sync: bool = False,
    generation: int = 0,
    updated_at: str | None = None,
    error: str | None = None,
) -> dict[str, Any]:
    """Construit la structure normalisée ``sync_status`` renvoyée par les endpoints Finance."""
    norm = _norm_symbol(canonical_symbol)
    status = "syncing" if syncing else (state if state in {"idle", "done", "error"} else "done")
    resolved_stage = stage or ("queued" if syncing else ("done" if status == "done" else status))
    default_labels = {
        "idle": "En attente",
        "queued": "File d'attente…",
        "bars": "Cours EOD & cotation",
        "dossier": "Fondamentaux, scores & bilan",
        "done": "À jour",
        "fresh": "À jour",
        "error": "Erreur de synchro",
    }
    resolved_label = stage_label or default_labels.get(resolved_stage, "Synchronisation…")
    resolved_pct = (
        int(progress_pct)
        if progress_pct is not None
        else (100 if resolved_stage in {"done", "fresh"} else (10 if syncing else 0))
    )
    return {
        "canonical_symbol": norm,
        "state": state,
        "status": status,
        "syncing": bool(syncing),
        "stage": resolved_stage,
        "stage_label": resolved_label,
        "progress_pct": max(0, min(100, resolved_pct)),
        "generation": int(generation),
        "stale_parts": list(stale_parts or []),
        "is_initial_sync": bool(is_initial_sync),
        "updated_at": updated_at,
        "error": error,
    }


def get_ticker_sync_status(canonical_symbol: str) -> dict[str, Any]:
    """Retourne l'état courant de synchronisation en arrière-plan pour un titre (O(1), 0 crédit API)."""
    norm = _norm_symbol(canonical_symbol)
    st = _SYNC_STATES.get(norm)
    active = _ACTIVE_TASKS.get(norm)
    is_running = bool(active is not None and not active.done())
    if st is None:
        return build_sync_status_payload(
            norm,
            state="idle",
            syncing=False,
            stage="idle",
            stage_label="À jour",
            progress_pct=0,
            generation=0,
        )
    effective_status = "syncing" if is_running else st.status
    return build_sync_status_payload(
        norm,
        state=effective_status,
        syncing=is_running,
        stage=st.stage if is_running else effective_status,
        stage_label=st.stage_label,
        progress_pct=st.progress_pct,
        stale_parts=st.stale_parts,
        is_initial_sync=st.is_initial_sync,
        generation=st.generation,
        updated_at=st.finished_at or st.started_at,
        error=st.error,
    )


def list_active_ticker_syncs() -> list[dict[str, Any]]:
    """Liste les synchronisations unitaires de tickers actuellement en cours (0 crédit API)."""
    out: list[dict[str, Any]] = []
    for sym, task in list(_ACTIVE_TASKS.items()):
        if not task.done():
            out.append(get_ticker_sync_status(sym))
    return out


async def _execute_ticker_sync(
    settings: Settings,
    canonical_symbol: str,
    *,
    force_refresh: bool = False,
) -> None:
    """Exécute la mise à jour complète d'un titre dans l'entrepôt local (appelé en tâche de fond)."""
    from .finance import get_financial_dashboard_data
    from .finance_dossier import get_financial_dossier

    st = _SYNC_STATES.get(_norm_symbol(canonical_symbol))
    sem = _get_loop_semaphore()
    async with sem:
        if _SHUTTING_DOWN or settings.demo_mode:
            return
        # 1. Cours EOD 10 ans + quote temps réel + snapshot fondamentaux de base
        if st is not None:
            st.stage = "bars"
            st.stage_label = "Cours EOD & cotation"
            st.progress_pct = 30
        await get_financial_dashboard_data(
            settings,
            canonical_symbol,
            limit_bars=30,
            chart_range="10y",
            refresh=force_refresh,
            background_sync=False,
        )
        if _SHUTTING_DOWN:
            return
        # 2. Dossier complet : états financiers unifiés, dividendes, actualités, extras et historique annuel
        if st is not None:
            st.stage = "dossier"
            st.stage_label = "Fondamentaux, scores & bilan"
            st.progress_pct = 75
        await get_financial_dossier(
            settings,
            canonical_symbol,
            refresh=force_refresh,
            background_sync=False,
        )


def schedule_ticker_sync(
    settings: Settings,
    canonical_symbol: str,
    *,
    stale_parts: list[str] | None = None,
    force_refresh: bool = False,
    is_initial_sync: bool = False,
) -> dict[str, Any]:
    """Planifie une synchronisation non bloquante *single-flight* pour ``canonical_symbol``.

    Retourne immédiatement le dictionnaire ``sync_status`` correspondant.
    """
    from .offline_mode import is_offline_mode

    norm = _norm_symbol(canonical_symbol)
    parts = sorted({str(p).strip() for p in (stale_parts or []) if str(p).strip()})
    if not norm or settings.demo_mode or _SHUTTING_DOWN or is_offline_mode(settings):
        return build_sync_status_payload(
            norm,
            state="idle",
            syncing=False,
            stale_parts=parts,
            is_initial_sync=is_initial_sync,
        )

    existing_task = _ACTIVE_TASKS.get(norm)
    st = _SYNC_STATES.get(norm)
    today_prefix = datetime.now(timezone.utc).date().isoformat()
    if (
        not force_refresh
        and not is_initial_sync
        and (existing_task is None or existing_task.done())
        and st is not None
        and st.status == "done"
        and isinstance(st.finished_at, str)
        and st.finished_at.startswith(today_prefix)
    ):
        return build_sync_status_payload(
            norm,
            state="fresh",
            syncing=False,
            stage="done",
            stage_label="À jour",
            progress_pct=100,
            stale_parts=[],
            is_initial_sync=False,
            generation=st.generation,
            updated_at=st.finished_at,
        )

    if existing_task is not None and not existing_task.done():
        if st is None:
            st = TickerSyncState(canonical_symbol=norm, status="syncing", started_at=_utc_now_iso())
            _SYNC_STATES[norm] = st
        merged = sorted(set(st.stale_parts) | set(parts))
        st.stale_parts = merged
        st.is_initial_sync = st.is_initial_sync or is_initial_sync
        return build_sync_status_payload(
            norm,
            state="syncing",
            syncing=True,
            stale_parts=st.stale_parts,
            is_initial_sync=st.is_initial_sync,
            generation=st.generation,
            updated_at=st.started_at,
        )

    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return build_sync_status_payload(
            norm,
            state="idle",
            syncing=False,
            stale_parts=parts,
            is_initial_sync=is_initial_sync,
        )

    if st is None:
        st = TickerSyncState(canonical_symbol=norm)
        _SYNC_STATES[norm] = st
        _trim_registry()

    st.status = "syncing"
    st.stage = "queued"
    st.stage_label = "Démarrage synchro…"
    st.progress_pct = 10
    st.stale_parts = parts
    st.is_initial_sync = bool(is_initial_sync)
    st.started_at = _utc_now_iso()
    st.error = None

    async def _runner() -> None:
        try:
            await _execute_ticker_sync(settings, norm, force_refresh=force_refresh)
            st.status = "done"
            st.stage = "done"
            st.stage_label = "À jour"
            st.progress_pct = 100
            st.generation += 1
            st.stale_parts = []
            st.is_initial_sync = False
            st.finished_at = _utc_now_iso()
            st.error = None
        except asyncio.CancelledError:
            st.status = "idle"
            st.stage = "idle"
            st.stage_label = "Interrompue"
            st.progress_pct = 0
            st.finished_at = _utc_now_iso()
            raise
        except Exception as exc:
            _logger.warning("Synchro arrière-plan échouée pour %s: %s", norm, exc)
            st.status = "error"
            st.stage = "error"
            st.stage_label = "Erreur de synchro"
            st.progress_pct = 0
            st.generation += 1
            st.finished_at = _utc_now_iso()
            st.error = str(exc)[:240]
        finally:
            if _ACTIVE_TASKS.get(norm) is asyncio.current_task():
                _ACTIVE_TASKS.pop(norm, None)

    task = loop.create_task(_runner(), name=f"finance-ticker-sync:{norm}")
    _ACTIVE_TASKS[norm] = task

    return build_sync_status_payload(
        norm,
        state="syncing",
        syncing=True,
        stage=st.stage,
        stage_label=st.stage_label,
        progress_pct=st.progress_pct,
        stale_parts=st.stale_parts,
        is_initial_sync=st.is_initial_sync,
        generation=st.generation,
        updated_at=st.started_at,
    )


def _latest_market_day_iso(ref_day: date | None = None) -> str:
    """Retourne le dernier jour ouvré (vendredi le week-end, sinon jour courant UTC)."""
    d = ref_day or datetime.now(timezone.utc).date()
    wd = d.weekday()
    if wd == 5:  # Samedi -> Vendredi
        return (d - timedelta(days=1)).isoformat()
    if wd == 6:  # Dimanche -> Vendredi
        return (d - timedelta(days=2)).isoformat()
    return d.isoformat()


def get_warehouse_sync_coverage(db_path: Path) -> dict[str, Any]:
    """Calcule le % de tickers à jour dans l'entrepôt local (cours EOD & fondamentaux, 0 crédit API)."""
    today_iso = datetime.now(timezone.utc).date().isoformat()
    market_day_iso = _latest_market_day_iso()
    empty = {
        "tracked_tickers": 0,
        "eod_up_to_date": 0,
        "eod_up_to_date_pct": 0.0,
        "eod_synced_today": 0,
        "reference_market_date": market_day_iso,
        "funds_total": 0,
        "funds_loaded": 0,
        "funds_loaded_pct": 0.0,
        "funds_latest_date": None,
        "fundamentals_tracked": 0,
        "fundamentals_up_to_date": 0,
        "fundamentals_up_to_date_pct": 0.0,
    }
    if not db_path.exists():
        return empty

    from .finance_warehouse import memoize_by_db_stamp

    cache_key = f"ticker_sync_coverage_v2:{today_iso}:{market_day_iso}"

    def _compute() -> dict[str, Any]:
        try:
            with closing(sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=15.0)) as conn:
                conn.execute("PRAGMA mmap_size=0;")
                inst_row = conn.execute(
                    """
                    SELECT
                        COUNT(*) AS total,
                        SUM(CASE WHEN eod_synced_date >= ? THEN 1 ELSE 0 END) AS synced_market_day,
                        SUM(CASE WHEN eod_synced_date = ? THEN 1 ELSE 0 END) AS synced_today
                    FROM finance_instruments
                    WHERE UPPER(COALESCE(exchange, '')) != 'EUFUND'
                      AND UPPER(symbol) NOT LIKE '%.EUFUND'
                    """,
                    (market_day_iso, today_iso),
                ).fetchone()
                tracked = int((inst_row[0] if inst_row else 0) or 0)
                eod_up_to_date = int((inst_row[1] if inst_row else 0) or 0)
                eod_today = int((inst_row[2] if inst_row else 0) or 0)

                fund_inst_row = conn.execute(
                    """
                    SELECT
                        COUNT(*) AS loaded,
                        MAX(eod_synced_date) AS latest_date
                    FROM finance_instruments
                    WHERE UPPER(COALESCE(exchange, '')) = 'EUFUND'
                       OR UPPER(symbol) LIKE '%.EUFUND'
                    """
                ).fetchone()
                funds_loaded = int((fund_inst_row[0] if fund_inst_row else 0) or 0)
                funds_latest_date = str(fund_inst_row[1]) if (fund_inst_row and fund_inst_row[1]) else None

                fund_cat_row = conn.execute(
                    """
                    SELECT COUNT(*) AS cat_total
                    FROM finance_exchange_symbols
                    WHERE UPPER(exchange_code) = 'EUFUND'
                    """
                ).fetchone()
                funds_catalog_total = int((fund_cat_row[0] if fund_cat_row else 0) or 0)
                funds_total = max(funds_catalog_total, funds_loaded)

                from .finance_fundamentals_queue import queue_stats

                fq = queue_stats(db_path)
                fund_tracked = int(fq.get("tracked") or 0)
                fund_up_to_date = int(fq.get("up_to_date") or 0)

                eod_pct = round((eod_up_to_date / tracked) * 100.0, 1) if tracked > 0 else 0.0
                funds_pct = round((funds_loaded / funds_total) * 100.0, 1) if funds_total > 0 else 0.0
                fund_pct = round((fund_up_to_date / fund_tracked) * 100.0, 1) if fund_tracked > 0 else 0.0
                return {
                    "tracked_tickers": tracked,
                    "eod_up_to_date": eod_up_to_date,
                    "eod_up_to_date_pct": eod_pct,
                    "eod_synced_today": eod_today,
                    "reference_market_date": market_day_iso,
                    "funds_total": funds_total,
                    "funds_loaded": funds_loaded,
                    "funds_loaded_pct": funds_pct,
                    "funds_latest_date": funds_latest_date,
                    "fundamentals_tracked": fund_tracked,
                    "fundamentals_up_to_date": fund_up_to_date,
                    "fundamentals_up_to_date_pct": fund_pct,
                }
        except sqlite3.Error as exc:
            _logger.debug("Lecture couverture synchro SQLite ignorée: %s", exc)
            return empty

    return memoize_by_db_stamp(db_path, cache_key, _compute)


def lookup_catalog_entry_any_exchange(db_path: Path, ticker_or_isin: str) -> dict[str, Any] | None:
    """Résout un ticker EOD, symbole ou ISIN dans ``finance_exchange_symbols`` toutes bourses confondues."""
    clean = _norm_symbol(ticker_or_isin)
    if not clean or not db_path.exists():
        return None
    try:
        with closing(sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=15.0)) as conn:
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA mmap_size=0;")
            row = conn.execute(
                """
                SELECT exchange_code, symbol, eod_ticker, name, isin, fund_family, country, currency, type
                FROM finance_exchange_symbols
                WHERE UPPER(eod_ticker) = ? OR UPPER(COALESCE(isin, '')) = ?
                LIMIT 1
                """,
                (clean, clean),
            ).fetchone()
            if row is None and "." not in clean:
                row = conn.execute(
                    """
                    SELECT exchange_code, symbol, eod_ticker, name, isin, fund_family, country, currency, type
                    FROM finance_exchange_symbols
                    WHERE UPPER(symbol) = ?
                    ORDER BY CASE exchange_code WHEN 'US' THEN 0 WHEN 'PA' THEN 1 WHEN 'XETRA' THEN 2 ELSE 9 END
                    LIMIT 1
                    """,
                    (clean,),
                ).fetchone()
            if row is None:
                return None
            return {
                "Code": str(row["symbol"] or "").upper(),
                "Exchange": str(row["exchange_code"] or "").upper(),
                "Name": str(row["name"] or ""),
                "ticker": str(row["eod_ticker"] or "").upper(),
                "Type": str(row["type"] or ""),
                "Country": row["country"],
                "Currency": row["currency"] or "",
                "ISIN": row["isin"],
            }
    except sqlite3.Error as exc:
        _logger.debug("Lecture catalogue locale ignorée (%s): %s", clean, exc)
        return None


async def stop_active_ticker_syncs(timeout_seconds: float = 6.0) -> bool:
    """Annule et attend proprement toutes les tâches de synchro titre actives (prepare-shutdown / lifespan)."""
    global _SHUTTING_DOWN
    _SHUTTING_DOWN = True
    tasks = [t for t in list(_ACTIVE_TASKS.values()) if not t.done()]
    if not tasks:
        _ACTIVE_TASKS.clear()
        return True
    for task in tasks:
        task.cancel()
    try:
        await asyncio.wait_for(asyncio.gather(*tasks, return_exceptions=True), timeout=max(0.5, timeout_seconds))
    except asyncio.TimeoutError:
        _logger.warning("Arrêt partiel des synchros ticker Finance (%d restantes)", sum(1 for t in tasks if not t.done()))
        return False
    finally:
        for sym, task in list(_ACTIVE_TASKS.items()):
            if task.done():
                _ACTIVE_TASKS.pop(sym, None)
    return True


def resume_ticker_syncs() -> None:
    """Lève le gel des synchros titre après un ``POST /api/system/resume``."""
    global _SHUTTING_DOWN
    _SHUTTING_DOWN = False


def reset_ticker_sync_state() -> None:
    """Réinitialise le registre en mémoire (réservé aux tests unitaires)."""
    global _SHUTTING_DOWN
    _SHUTTING_DOWN = False
    for task in list(_ACTIVE_TASKS.values()):
        if not task.done():
            task.cancel()
    _ACTIVE_TASKS.clear()
    _SYNC_STATES.clear()
    with suppress(Exception):
        _LOOP_SEMAPHORES.clear()
