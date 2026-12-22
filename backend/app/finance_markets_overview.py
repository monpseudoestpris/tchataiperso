"""Vue d'ensemble locale des Grands Indices mondiaux et Matières Premières (0 crédit EODHD).

Agrège les barres EOD locales déjà synchronisées dans `finance_warehouse.db` (plus
les éventuels snapshots de cotation récents) pour fournir en un seul appel :
- dernier cours, devise / unité, date de dernière barre ;
- variations multi-horizons (`1J`, `1S`, `1M`, `3M`, `YTD`, `1A`) via `compute_period_returns` ;
- mini-courbe `sparkline_3m` (jusqu'à 63 points de clôture) pour l'affichage en 1 coup d'œil.
"""

from __future__ import annotations

import asyncio
import datetime
import logging
import math
import sqlite3
from pathlib import Path
from typing import Any

import httpx

from .config import Settings
from .finance import DEFAULT_USER_AGENT, fetch_eodhd_historical_eod, fetch_yahoo_chart
from .finance_commodities import COMMODITY_DEFINITIONS
from .finance_indices import INDEX_DEFINITIONS, _yahoo_chart_to_eod_bars
from .finance_warehouse import (
    get_snapshot,
    get_stored_eod_bars,
    init_warehouse,
    save_snapshot,
    upsert_eod_bars,
    warehouse_db_path,
)
from .finance_watchlist import compute_period_returns

_logger = logging.getLogger("uvicorn.error")
_BARS_FETCH_LIMIT = 275
_MIN_HISTORY_BARS = 180
_SPARKLINE_POINTS = 63

_COMMODITY_CATEGORY_LABELS_FR: dict[str, str] = {
    "precious_metals": "Métaux précieux",
    "energy": "Énergie",
    "industrial_agri": "Industriel & Agricole",
}


def _finite_float(value: Any) -> float | None:
    if value is None:
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def _extract_sparkline(bars: list[dict[str, Any]], max_points: int = _SPARKLINE_POINTS) -> list[float]:
    closes: list[float] = []
    for bar in bars[-max_points:]:
        val = _finite_float(bar.get("adjusted_close") or bar.get("close"))
        if val is not None and val > 0:
            closes.append(round(val, 4))
    return closes


def _load_bars_for_candidates(db_path: Path, candidates: list[str]) -> tuple[list[dict[str, Any]], str]:
    for ticker in candidates:
        clean = str(ticker or "").strip().upper()
        if not clean:
            continue
        bars = get_stored_eod_bars(db_path, clean, limit=_BARS_FETCH_LIMIT)
        if bars:
            return bars, clean
    return [], (candidates[0] if candidates else "")


def _read_cached_quote(db_path: Path, ticker: str, kind: str) -> tuple[float | None, float | None]:
    # Toujours conserver la dernière cotation connue en base (même > 24 h / week-end / hors-ligne).
    snap = get_snapshot(db_path, ticker, kind, max_age_seconds=24 * 3600.0) or get_snapshot(
        db_path, ticker, kind, max_age_seconds=None
    )
    if not isinstance(snap, dict):
        return None, None
    payload = snap.get("normalized") if isinstance(snap.get("normalized"), dict) else snap
    price = _finite_float(payload.get("price") or payload.get("last_price") or payload.get("close"))
    change_pct = _finite_float(payload.get("change_pct") or payload.get("change_1d_pct"))
    return price, change_pct


def _build_index_item(db_path: Path, defn: dict[str, Any]) -> dict[str, Any]:
    eod_ticker = str(defn.get("eod_ticker") or "").upper()
    alt_tickers = [str(t).upper() for t in (defn.get("eod_alt_tickers") or []) if t]
    candidates = [eod_ticker, *alt_tickers]
    bars, resolved_ticker = _load_bars_for_candidates(db_path, candidates)

    snap_price, snap_1d = _read_cached_quote(db_path, eod_ticker, "index_quote")
    returns = compute_period_returns(bars, current_price=snap_price, rt_change_pct=snap_1d)
    last_bar_date = str(bars[-1].get("date") or "") if bars else None
    sparkline = _extract_sparkline(bars)

    return {
        "code": str(defn.get("code") or ""),
        "name": str(defn.get("name") or ""),
        "region": str(defn.get("region") or ""),
        "flag": str(defn.get("flag") or ""),
        "tier": str(defn.get("tier") or "major"),
        "currency": str(defn.get("currency") or "USD"),
        "eod_ticker": resolved_ticker or eod_ticker,
        "yahoo_symbol": str(defn.get("yahoo_symbol") or ""),
        "price": returns["price"],
        "perf_1d": returns["change_1d_pct"],
        "perf_1w": returns["change_1w_pct"],
        "perf_1m": returns["change_1m_pct"],
        "perf_3m": returns["change_3m_pct"],
        "perf_ytd": returns["change_ytd_pct"],
        "perf_1y": returns["change_1y_pct"],
        "sparkline_3m": sparkline,
        "last_bar_date": last_bar_date,
        "has_data": returns["price"] is not None,
    }


def _build_commodity_item(db_path: Path, defn: dict[str, Any]) -> dict[str, Any]:
    eod_ticker = str(defn.get("eod_ticker") or "").upper()
    bars, resolved_ticker = _load_bars_for_candidates(db_path, [eod_ticker])

    snap_price, snap_1d = _read_cached_quote(db_path, eod_ticker, "commodity_quote")
    returns = compute_period_returns(bars, current_price=snap_price, rt_change_pct=snap_1d)
    last_bar_date = str(bars[-1].get("date") or "") if bars else None
    sparkline = _extract_sparkline(bars)
    category = str(defn.get("category") or "precious_metals")

    return {
        "code": str(defn.get("code") or ""),
        "name": str(defn.get("name") or ""),
        "short_name": str(defn.get("short_name") or defn.get("name") or ""),
        "category": category,
        "category_label_fr": _COMMODITY_CATEGORY_LABELS_FR.get(category, category),
        "kind": str(defn.get("kind") or "spot"),
        "currency": str(defn.get("currency") or "USD"),
        "unit": str(defn.get("unit") or ""),
        "eod_ticker": resolved_ticker or eod_ticker,
        "yahoo_symbol": str(defn.get("yahoo_symbol") or ""),
        "price": returns["price"],
        "perf_1d": returns["change_1d_pct"],
        "perf_1w": returns["change_1w_pct"],
        "perf_1m": returns["change_1m_pct"],
        "perf_3m": returns["change_3m_pct"],
        "perf_ytd": returns["change_ytd_pct"],
        "perf_1y": returns["change_1y_pct"],
        "sparkline_3m": sparkline,
        "last_bar_date": last_bar_date,
        "has_data": returns["price"] is not None,
    }


def get_markets_overview(
    db_path: Path,
    *,
    include_minor_indices: bool = False,
) -> dict[str, Any]:
    """Construit la vue synthétique Grands Indices & Matières Premières depuis le warehouse local."""
    if not db_path.exists():
        init_warehouse(db_path)

    selected_defs = [
        defn
        for defn in INDEX_DEFINITIONS
        if include_minor_indices or str(defn.get("tier") or "major") == "major"
    ]
    indices = [_build_index_item(db_path, defn) for defn in selected_defs]
    commodities = [_build_commodity_item(db_path, defn) for defn in COMMODITY_DEFINITIONS]

    dates = [
        item["last_bar_date"]
        for item in (*indices, *commodities)
        if item.get("last_bar_date")
    ]
    as_of = max(dates) if dates else None

    payload: dict[str, Any] = {
        "as_of": as_of,
        "include_minor_indices": include_minor_indices,
        "indices_count": len(indices),
        "indices_with_data": sum(1 for it in indices if it["has_data"]),
        "commodities_count": len(commodities),
        "commodities_with_data": sum(1 for it in commodities if it["has_data"]),
        "indices": indices,
        "commodities": commodities,
    }
    cache_key = "__MARKETS_OVERVIEW__:all" if include_minor_indices else "__MARKETS_OVERVIEW__:major"
    if payload["indices_with_data"] > 0 or payload["commodities_with_data"] > 0:
        try:
            save_snapshot(db_path, cache_key, "local_cache", "markets_overview_cache", None, payload)
        except (sqlite3.Error, OSError) as exc:
            _logger.debug("Sauvegarde cache markets_overview ignorée : %s", exc)
    else:
        cached = get_snapshot(db_path, cache_key, "markets_overview_cache", max_age_seconds=None)
        if isinstance(cached, dict) and isinstance(cached.get("normalized"), dict):
            return cached["normalized"]
    return payload


async def _hydrate_one_ticker(
    db_path: Path,
    *,
    eod_ticker: str,
    alt_tickers: list[str],
    yahoo_symbol: str,
    eod_key: str,
    client: httpx.AsyncClient,
    sem: asyncio.Semaphore,
    force: bool,
) -> None:
    existing, _ = _load_bars_for_candidates(db_path, [eod_ticker, *alt_tickers])
    if not force and len(existing) >= _MIN_HISTORY_BARS:
        return

    fetched: list[dict[str, Any]] = []
    source = "EODHD"
    from_date = (datetime.date.today() - datetime.timedelta(days=400)).isoformat()
    async with sem:
        try:
            if eod_key:
                for cand in [eod_ticker, *alt_tickers]:
                    rows = await fetch_eodhd_historical_eod(
                        client,
                        cand,
                        eod_key,
                        limit=300,
                        from_date=from_date,
                    )
                    if rows:
                        fetched = list(reversed(rows))
                        source = "EODHD"
                        break
            if len(fetched) < 30 and yahoo_symbol:
                chart = await fetch_yahoo_chart(client, yahoo_symbol, range_period="1y", interval="1d")
                y_bars = _yahoo_chart_to_eod_bars(chart)
                if len(y_bars) > len(fetched):
                    fetched = y_bars
                    source = "Yahoo Finance"
        except Exception as exc:
            _logger.warning("Markets overview hydration failed (%s): %s", eod_ticker, exc)

    if fetched:
        try:
            upsert_eod_bars(db_path, eod_ticker, fetched, source, requested_limit=300)
        except Exception as exc:
            _logger.warning("Markets overview upsert failed (%s): %s", eod_ticker, exc)


async def hydrate_markets_history_if_needed(
    settings: Settings,
    *,
    include_minor_indices: bool = False,
    force: bool = False,
) -> None:
    """Hydrate sur 1 an les indices et matières premières encore absents de `finance_eod_bars`."""
    from .offline_mode import is_offline_mode

    if settings.demo_mode or is_offline_mode(settings):
        return
    db_path = warehouse_db_path(settings)
    if not db_path.exists():
        init_warehouse(db_path)

    eod_key = (
        settings.eod_historical_data_key.get_secret_value()
        if settings.enabled(settings.eod_historical_data_key)
        else ""
    )

    targets: list[tuple[str, list[str], str]] = []
    for defn in INDEX_DEFINITIONS:
        if not include_minor_indices and str(defn.get("tier") or "major") != "major":
            continue
        targets.append(
            (
                str(defn.get("eod_ticker") or "").upper(),
                [str(t).upper() for t in (defn.get("eod_alt_tickers") or []) if t],
                str(defn.get("yahoo_symbol") or ""),
            )
        )
    for defn in COMMODITY_DEFINITIONS:
        targets.append(
            (
                str(defn.get("eod_ticker") or "").upper(),
                [],
                str(defn.get("yahoo_symbol") or ""),
            )
        )

    missing = [
        t
        for t in targets
        if force or len(_load_bars_for_candidates(db_path, [t[0], *t[1]])[0]) < _MIN_HISTORY_BARS
    ]
    if not missing:
        return

    sem = asyncio.Semaphore(6)
    async with httpx.AsyncClient(
        headers={"User-Agent": DEFAULT_USER_AGENT},
        follow_redirects=True,
        timeout=8.0,
    ) as client:
        await asyncio.gather(
            *[
                _hydrate_one_ticker(
                    db_path,
                    eod_ticker=t[0],
                    alt_tickers=t[1],
                    yahoo_symbol=t[2],
                    eod_key=eod_key,
                    client=client,
                    sem=sem,
                    force=force,
                )
                for t in missing
            ]
        )
