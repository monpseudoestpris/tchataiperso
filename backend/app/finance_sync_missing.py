"""Inventaire et chargement complet en une fois de toutes les données Finance manquantes.

Module Sprout isolé de `finance_funds.py` :
- `compute_missing_data_summary(settings)` : 100 % local (0 crédit API, actif hors-ligne).
- `run_load_all_missing(settings, ...)` : enchaîne catalogues manquants, cours EOD manquants
  (watchlists, matières premières, indices, bourses Actions & ETFs sans plafond 80/150 par clic)
  et fondamentaux en attente dans la file (`ignore_daily_budget=True`), tout en respectant la marge
  de sécurité du quota EODHD (`fundamentals_quota_safety_pct`), le Mode Hors-Ligne et l'annulation.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any, Callable

from .config import Settings
from .finance_eodhd_exchanges import NON_EQUITY_EXCHANGE_CODES
from .finance_eodhd_usage import endpoint_cost
from .finance_fundamentals_queue import queue_stats
from .finance_fundamentals_scheduler import LIGHT_LOAD_CALLS, refresh_queue_from_preferences
from .finance_sync_sources import (
    DEFAULT_SOURCE_HYDRATE_BATCH,
    hydrate_exchange_missing_bars_with_safety,
)
from .finance_warehouse import (
    _connect,
    _norm_sym,
    get_cached_symbols_set,
    get_exchange_catalog_meta,
    get_index_constituents,
    get_stored_eod_bars,
    get_sync_preferences,
    list_warehouse_watchlist_items_for_sync,
    resolve_canonical_symbol,
    seed_etfs_from_exchange_catalog,
    seed_screener_from_exchange_catalogs,
    warehouse_db_path,
)

_logger = logging.getLogger("uvicorn.error")

_MAX_LOOPS_PER_EXCHANGE = 400


def _collect_configured_codes(prefs: dict[str, Any]) -> tuple[list[str], list[str], list[str], list[str]]:
    """Retourne `(catalog_codes, stock_codes, etf_codes, all_catalog_candidates)` dédupliqués."""
    full_data = [
        _norm_sym(c)
        for c in (prefs.get("full_data_exchanges") or [])
        if _norm_sym(c) and _norm_sym(c) not in NON_EQUITY_EXCHANGE_CODES
    ]
    stock_prices = [
        _norm_sym(c)
        for c in (prefs.get("stock_price_exchanges") or [])
        if _norm_sym(c) and _norm_sym(c) not in NON_EQUITY_EXCHANGE_CODES
    ]
    etf_codes = list(
        dict.fromkeys(
            _norm_sym(c)
            for c in (prefs.get("etf_exchanges") or [])
            if _norm_sym(c) and _norm_sym(c) not in NON_EQUITY_EXCHANGE_CODES
        )
    )
    catalog_only = list(
        dict.fromkeys(
            _norm_sym(c)
            for c in (prefs.get("exchanges") or [])
            if _norm_sym(c) and _norm_sym(c) not in ("ALL", "INDX")
        )
    )
    stock_codes = list(dict.fromkeys([*full_data, *stock_prices]))
    all_catalogs = list(dict.fromkeys([*catalog_only, *stock_codes, *etf_codes]))
    return catalog_only, stock_codes, etf_codes, all_catalogs


def _count_missing_exchange_bars(db_path: Path, codes: list[str], asset_type: str) -> dict[str, int]:
    """Compte le nombre de titres sans cours EOD dans `finance_screener_snapshots` par bourse."""
    if not db_path.exists() or not codes:
        return {}
    is_etf = asset_type == "etf"
    type_sql = "asset_type = 'etf'" if is_etf else "COALESCE(asset_type, 'stock') != 'etf'"
    marks = ", ".join("?" for _ in codes)
    counts: dict[str, int] = {c: 0 for c in codes}
    with _connect(db_path) as conn:
        rows = conn.execute(
            f"""
            SELECT UPPER(exchange) AS exch, COUNT(*) AS cnt
            FROM finance_screener_snapshots
            WHERE UPPER(exchange) IN ({marks})
              AND {type_sql}
              AND price IS NULL
              AND COALESCE(bars_count, 0) = 0
            GROUP BY UPPER(exchange)
            """,
            codes,
        ).fetchall()
    for r in rows:
        code = _norm_sym(str(r["exch"] or ""))
        if code in counts:
            counts[code] = int(r["cnt"] or 0)
    return {k: v for k, v in counts.items() if v > 0}


def _collect_followed_index_codes(prefs: dict[str, Any]) -> list[str]:
    from .finance_indices import INDEX_DEFINITIONS

    codes: list[str] = []
    if prefs.get("major_indices_constituents", True):
        codes.extend(str(d["code"]).upper() for d in INDEX_DEFINITIONS if d.get("tier") == "major")
    codes.extend(_norm_sym(c) for c in (prefs.get("index_codes") or []) if _norm_sym(c))
    return list(dict.fromkeys(codes))


def _missing_index_details(db_path: Path, index_codes: list[str]) -> tuple[int, list[str]]:
    """Retourne `(missing_constituents_count, incomplete_index_codes)` depuis SQLite uniquement."""
    if not index_codes:
        return 0, []
    cached = get_cached_symbols_set(db_path) if db_path.exists() else set()
    total_missing = 0
    incomplete_codes: list[str] = []
    for code in index_codes:
        rows, _ = get_index_constituents(db_path, code, max_age_seconds=None)
        if not rows:
            incomplete_codes.append(code)
            continue
        loaded = sum(
            1
            for r in rows
            if (
                _norm_sym(str(r.get("eod_ticker") or "")) in cached
                or _norm_sym(str(r.get("symbol") or "")) in cached
                or _norm_sym(str(r.get("yahoo_symbol") or "")) in cached
            )
        )
        miss = max(0, len(rows) - loaded)
        if miss > 0:
            total_missing += miss
            incomplete_codes.append(code)
    return total_missing, incomplete_codes


def _missing_watchlist_symbols(db_path: Path, prefs: dict[str, Any]) -> list[str]:
    if not prefs.get("watchlists", True) or not db_path.exists():
        return []
    raw_items = list_warehouse_watchlist_items_for_sync(db_path)
    missing: list[str] = []
    seen: set[str] = set()
    for it in raw_items:
        sym = _norm_sym(str(it.get("eod_ticker") or it.get("symbol") or ""))
        if not sym or sym in seen:
            continue
        seen.add(sym)
        canon = resolve_canonical_symbol(db_path, sym)
        if not get_stored_eod_bars(db_path, canon, limit=1):
            missing.append(sym)
    return missing


def compute_missing_data_summary(settings: Settings) -> dict[str, Any]:
    """Inventaire 100 % local (0 crédit API, mémoïsé) de tout ce qui manque sur les sources Finance configurées."""
    import sqlite3
    from .finance_commodities import get_commodities_sync_summary
    from .finance_warehouse import memoize_by_db_stamp

    db_path = warehouse_db_path(settings)

    def _compute() -> dict[str, Any]:
        prefs = get_sync_preferences(db_path)
        _, stock_codes, etf_codes, all_catalogs = _collect_configured_codes(prefs)

        missing_catalogs = [
            c for c in all_catalogs if int(get_exchange_catalog_meta(db_path, c).get("total") or 0) == 0
        ]
        missing_wl_syms = _missing_watchlist_symbols(db_path, prefs)
        missing_watchlist_bars = len(missing_wl_syms)

        missing_commodities = 0
        if prefs.get("commodities"):
            comm = get_commodities_sync_summary(db_path)
            missing_commodities = max(0, int(comm.get("total") or 0) - int(comm.get("loaded_count") or 0))

        index_codes = _collect_followed_index_codes(prefs)
        missing_index_bars, incomplete_indices = _missing_index_details(db_path, index_codes)

        stock_bars_by_exch = _count_missing_exchange_bars(db_path, stock_codes, "stock")
        etf_bars_by_exch = _count_missing_exchange_bars(db_path, etf_codes, "etf")
        missing_stock_bars = sum(stock_bars_by_exch.values())
        missing_etf_bars = sum(etf_bars_by_exch.values())

        try:
            refresh_queue_from_preferences(settings)
        except sqlite3.OperationalError:
            pass
        q_stats = queue_stats(db_path)
        missing_fundamentals = int(q_stats.get("to_process") or 0)

        total_bars_missing = (
            missing_watchlist_bars
            + missing_commodities
            + missing_index_bars
            + missing_stock_bars
            + missing_etf_bars
        )
        total_missing_items = len(missing_catalogs) + total_bars_missing + missing_fundamentals

        eod_cost = endpoint_cost("eod")
        estimated_calls = (
            len(missing_catalogs) * eod_cost
            + total_bars_missing * eod_cost
            + missing_fundamentals * LIGHT_LOAD_CALLS
        )

        return {
            "missing_catalogs": missing_catalogs,
            "missing_catalogs_count": len(missing_catalogs),
            "missing_watchlist_bars": missing_watchlist_bars,
            "missing_commodities": missing_commodities,
            "missing_index_bars": missing_index_bars,
            "incomplete_indices": incomplete_indices,
            "missing_stock_bars": missing_stock_bars,
            "missing_stock_bars_by_exchange": stock_bars_by_exch,
            "missing_etf_bars": missing_etf_bars,
            "missing_etf_bars_by_exchange": etf_bars_by_exch,
            "total_missing_bars": total_bars_missing,
            "missing_fundamentals": missing_fundamentals,
            "fundamentals_breakdown": {
                "never_loaded": int(q_stats.get("never_loaded") or 0),
                "reported": int(q_stats.get("reported") or 0),
                "due": int(q_stats.get("due") or 0),
                "boosted": int(q_stats.get("boosted") or 0),
            },
            "total_missing_items": total_missing_items,
            "estimated_calls": estimated_calls,
            "safety_floor_pct": int(prefs.get("fundamentals_quota_safety_pct") or 15),
        }

    return memoize_by_db_stamp(db_path, "missing_data_summary", _compute)


async def run_load_all_missing(
    settings: Settings,
    *,
    include_catalogs: bool = True,
    include_bars: bool = True,
    include_fundamentals: bool = True,
    on_progress: Callable[[int, int, str], None] | None = None,
) -> dict[str, Any]:
    """Charge en une seule passe tout ce qui manque (catalogues, historiques EOD, fondamentaux)."""
    from .finance_commodities import get_commodities_sync_summary, sync_commodities_eod
    from .finance_fundamentals_scheduler import run_fundamentals_budget
    from .finance_funds import sync_exchange_catalog_if_needed
    from .finance_indices import get_index_performances
    from .finance_screener import hydrate_screener_bars_batch, rebuild_screener_snapshots_from_warehouse
    from .finance_worker import run_in_finance_worker
    from .offline_mode import is_offline_mode

    db_path = warehouse_db_path(settings)
    prefs = get_sync_preferences(db_path)
    _, stock_codes, etf_codes, all_catalogs = _collect_configured_codes(prefs)

    summary: dict[str, Any] = {
        "catalogs_loaded": 0,
        "watchlist_bars_loaded": 0,
        "commodities_loaded": 0,
        "indices_synced": 0,
        "stock_bars_loaded": 0,
        "etf_bars_loaded": 0,
        "fundamentals_loaded": 0,
        "errors": 0,
        "calls": 0,
        "stopped_reason": None,
    }

    if settings.demo_mode:
        summary["stopped_reason"] = "Mode démo actif"
        summary["message"] = "Mode démo actif : aucun téléchargement réseau effectué."
        return summary

    def _emit(done_n: int, total_n: int, label: str) -> None:
        if on_progress is not None:
            try:
                on_progress(done_n, max(1, total_n), label)
            except Exception:
                pass

    total_phases = (
        (1 if include_catalogs else 0)
        + (4 if include_bars else 0)
        + (1 if include_fundamentals else 0)
    )
    phase_idx = 0

    # 1. Catalogues manquants + seeding Screener
    if include_catalogs:
        phase_idx += 1
        missing_cats = [
            c for c in all_catalogs if int(get_exchange_catalog_meta(db_path, c).get("total") or 0) == 0
        ]
        for pos, code in enumerate(missing_cats, start=1):
            if is_offline_mode(settings):
                summary["stopped_reason"] = "Mode Hors-Ligne activé"
                break
            _emit(phase_idx, total_phases, f"Catalogue {code} ({pos}/{len(missing_cats)})…")
            try:
                await sync_exchange_catalog_if_needed(settings, code, refresh=False)
                summary["catalogs_loaded"] += 1
                summary["calls"] += endpoint_cost("eod")
            except Exception as exc:
                _logger.debug("Chargement catalogue manquant %s ignoré: %s", code, exc)
                summary["errors"] += 1

        if stock_codes and not summary["stopped_reason"]:
            await run_in_finance_worker(seed_screener_from_exchange_catalogs, db_path, stock_codes)
        if etf_codes and not summary["stopped_reason"]:
            await run_in_finance_worker(seed_etfs_from_exchange_catalog, db_path, etf_codes)

    # 2. Watchlists + Matières premières manquantes
    if include_bars and not summary["stopped_reason"]:
        phase_idx += 1
        missing_wl = _missing_watchlist_symbols(db_path, prefs)
        for offset in range(0, len(missing_wl), DEFAULT_SOURCE_HYDRATE_BATCH):
            if is_offline_mode(settings):
                summary["stopped_reason"] = "Mode Hors-Ligne activé"
                break
            chunk = missing_wl[offset : offset + DEFAULT_SOURCE_HYDRATE_BATCH]
            _emit(phase_idx, total_phases, f"Watchlists : {offset}/{len(missing_wl)} cours manquants…")
            res = await hydrate_screener_bars_batch(settings, chunk)
            summary["watchlist_bars_loaded"] += int(res.get("loaded") or 0)
            summary["errors"] += int(res.get("errors") or 0)
            summary["calls"] += int(res.get("calls") or 0)
            if res.get("stopped_reason"):
                summary["stopped_reason"] = str(res["stopped_reason"])
                break

        if not summary["stopped_reason"] and prefs.get("commodities"):
            comm = get_commodities_sync_summary(db_path)
            if int(comm.get("loaded_count") or 0) < int(comm.get("total") or 0):
                _emit(phase_idx, total_phases, "Matières premières manquantes…")
                try:
                    c_res = await sync_commodities_eod(settings, refresh=False)
                    summary["commodities_loaded"] += int(c_res.get("loaded") or 0)
                    summary["calls"] += int(c_res.get("calls") or 0)
                except Exception as exc:
                    _logger.debug("Chargement matières premières manquantes ignoré: %s", exc)
                    summary["errors"] += 1

    # 3. Indices suivis incomplets
    if include_bars and not summary["stopped_reason"]:
        phase_idx += 1
        _, incomplete_indices = _missing_index_details(db_path, _collect_followed_index_codes(prefs))
        for pos, idx_code in enumerate(incomplete_indices, start=1):
            if is_offline_mode(settings):
                summary["stopped_reason"] = "Mode Hors-Ligne activé"
                break
            _emit(phase_idx, total_phases, f"Indice {idx_code} ({pos}/{len(incomplete_indices)})…")
            try:
                perf = await get_index_performances(settings, idx_code, refresh=False)
                if perf:
                    summary["indices_synced"] += 1
            except Exception as exc:
                _logger.debug("Complétion indice %s ignorée: %s", idx_code, exc)
                summary["errors"] += 1

    # 4. Historiques EOD manquants par bourse (Actions)
    if include_bars and not summary["stopped_reason"]:
        phase_idx += 1
        for code in stock_codes:
            if summary["stopped_reason"]:
                break
            attempted: set[str] = set()
            for _ in range(_MAX_LOOPS_PER_EXCHANGE):
                if is_offline_mode(settings):
                    summary["stopped_reason"] = "Mode Hors-Ligne activé"
                    break
                _emit(
                    phase_idx,
                    total_phases,
                    f"Cours Actions {code} ({summary['stock_bars_loaded']} chargés)…",
                )
                hyd = await hydrate_exchange_missing_bars_with_safety(
                    settings,
                    code,
                    "stock",
                    max_batch=DEFAULT_SOURCE_HYDRATE_BATCH,
                    exclude_symbols=attempted,
                )
                batch_syms = hyd.get("attempted_symbols") or []
                attempted.update(batch_syms)
                summary["stock_bars_loaded"] += int(hyd.get("loaded") or 0)
                summary["errors"] += int(hyd.get("errors") or 0)
                summary["calls"] += int(hyd.get("calls") or 0)
                if hyd.get("stopped_reason"):
                    summary["stopped_reason"] = str(hyd["stopped_reason"])
                    break
                if int(hyd.get("targeted") or 0) == 0 or not batch_syms:
                    break

    # 5. Historiques EOD manquants par bourse (ETFs)
    if include_bars and not summary["stopped_reason"]:
        phase_idx += 1
        for code in etf_codes:
            if summary["stopped_reason"]:
                break
            attempted_etf: set[str] = set()
            for _ in range(_MAX_LOOPS_PER_EXCHANGE):
                if is_offline_mode(settings):
                    summary["stopped_reason"] = "Mode Hors-Ligne activé"
                    break
                _emit(
                    phase_idx,
                    total_phases,
                    f"Cours ETFs {code} ({summary['etf_bars_loaded']} chargés)…",
                )
                hyd = await hydrate_exchange_missing_bars_with_safety(
                    settings,
                    code,
                    "etf",
                    max_batch=DEFAULT_SOURCE_HYDRATE_BATCH,
                    exclude_symbols=attempted_etf,
                )
                batch_syms = hyd.get("attempted_symbols") or []
                attempted_etf.update(batch_syms)
                summary["etf_bars_loaded"] += int(hyd.get("loaded") or 0)
                summary["errors"] += int(hyd.get("errors") or 0)
                summary["calls"] += int(hyd.get("calls") or 0)
                if hyd.get("stopped_reason"):
                    summary["stopped_reason"] = str(hyd["stopped_reason"])
                    break
                if int(hyd.get("targeted") or 0) == 0 or not batch_syms:
                    break

    # 6. Tous les fondamentaux en attente dans la file (sans plafond quotidien étalé, marge de sécurité conservée)
    if include_fundamentals and not summary["stopped_reason"]:
        phase_idx += 1
        _emit(phase_idx, total_phases, "Fondamentaux manquants (file complète)…")

        def _on_fund_progress(done_n: int, tot_n: int, sym: str) -> None:
            _emit(done_n, max(1, tot_n), f"Fondamentaux {sym} ({done_n}/{tot_n})…")

        fund_res = await run_fundamentals_budget(
            settings,
            ignore_daily_budget=True,
            on_progress=_on_fund_progress,
        )
        summary["fundamentals_loaded"] += int(fund_res.get("loaded") or 0)
        summary["errors"] += int(fund_res.get("errors") or 0)
        summary["calls"] += int(fund_res.get("calls") or 0)
        if fund_res.get("stopped_reason"):
            summary["stopped_reason"] = str(fund_res["stopped_reason"])

    # Réindexation locale finale (0 crédit) si des données ont été ajoutées
    total_loaded = (
        summary["catalogs_loaded"]
        + summary["watchlist_bars_loaded"]
        + summary["commodities_loaded"]
        + summary["indices_synced"]
        + summary["stock_bars_loaded"]
        + summary["etf_bars_loaded"]
        + summary["fundamentals_loaded"]
    )
    if total_loaded > 0 and not is_offline_mode(settings):
        try:
            await run_in_finance_worker(rebuild_screener_snapshots_from_warehouse, db_path, None)
        except Exception as exc:
            _logger.debug("Réindexation finale Screener ignorée: %s", exc)

    bars_total = summary["watchlist_bars_loaded"] + summary["stock_bars_loaded"] + summary["etf_bars_loaded"]
    parts: list[str] = []
    if summary["catalogs_loaded"]:
        parts.append(f"{summary['catalogs_loaded']} catalogue(s)")
    if bars_total:
        parts.append(f"{bars_total} historique(s) EOD")
    if summary["commodities_loaded"]:
        parts.append(f"{summary['commodities_loaded']} matière(s) première(s)")
    if summary["indices_synced"]:
        parts.append(f"{summary['indices_synced']} indice(s)")
    if summary["fundamentals_loaded"]:
        parts.append(f"{summary['fundamentals_loaded']} bilan(s) fondamentaux")

    if parts:
        msg = f"Chargement complet terminé : {', '.join(parts)} ({summary['calls']} calls)."
    else:
        msg = "Aucune donnée manquante à charger."
    if summary["stopped_reason"]:
        msg += f" Arrêt : {summary['stopped_reason']}."
    summary["message"] = msg
    return summary
