"""Backfill Bulk Historique `.EUFUND` (1A–20A + Sharpe/Risque) et calculs long terme Screener.

Module Sprout isolé :
- `compute_long_term_perf_and_risk(bars)` : calcule à 0 crédit depuis les barres stockées
  (qu'elles soient journalières, hebdomadaires ou mensuelles issues de bulk) les performances
  3A / 5A / 10A / 20A, les CAGR 5A / 10A, la volatilité annualisée 5A, le Max Drawdown 5A,
  et les ratios de Sharpe 5A et Sortino 5A.
- `build_eufund_bulk_dates(mode, ref_date)` : génère les dates ouvrées cibles pour les 3 modes :
  - `express_20y` : 9 dates clés (`J, -1M, -3M, -6M, -1A, -3A, -5A, -10A, -20A`) → ≤ 900 crédits
  - `monthly_5y_20y` : 60 fins de mois sur 5 ans + `-10A` et `-20A` (62 dates) → ≤ 6 200 crédits
  - `monthly_20y` : 240 fins de mois sur 20 ans → ≤ 24 000 crédits
- `compute_eufund_bulk_summary(settings)` : inventaire 100 % local (0 crédit API, actif hors-ligne).
- `run_eufund_bulk_backfill(settings, ...)` : exécute `/api/eod-bulk-last-day/EUFUND?date=YYYY-MM-DD`
  uniquement sur les dates manquantes, respecte le Mode Hors-Ligne, la marge de sécurité quota EODHD
  et l'arrêt coopératif, puis reconstruit les snapshots Screener `asset_type='fund'`.
"""

from __future__ import annotations

import datetime
import logging
import math
import threading
import time
import urllib.parse
from pathlib import Path
from typing import Any, Callable

import httpx

from .config import Settings
from .finance import DEFAULT_USER_AGENT, _to_adjusted_ohlc_bar
from .finance_eodhd_usage import endpoint_cost, record_eodhd_call
from .finance_warehouse import (
    _connect,
    _norm_sym,
    get_sync_preferences,
    upsert_eod_bars_bulk,
    upsert_instrument,
    warehouse_db_path,
)
from .finance_worker import run_in_finance_worker

_logger = logging.getLogger("uvicorn.error")

EUFUND_BULK_MODES: dict[str, dict[str, Any]] = {
    "express_20y": {
        "id": "express_20y",
        "label": "Express 20 ans (9 dates clés)",
        "description": "Perfs 1M, 3M, 6M, 1A, 3A, 5A, 10A, 20A + CAGR",
    },
    "monthly_5y_20y": {
        "id": "monthly_5y_20y",
        "label": "Mensuel 5 ans + 10A/20A (Recommandé)",
        "description": "Perfs 1A–20A + Sharpe, Sortino, Volatilité & Max Drawdown sur 5 ans",
    },
    "monthly_20y": {
        "id": "monthly_20y",
        "label": "Mensuel complet 20 ans (240 dates)",
        "description": "Courbe mensuelle complète sur 20 ans pour tous les fonds",
    },
}

_RISK_FREE_ANNUAL = 0.025  # 2,5 % taux sans risque de référence EUR pour Sharpe/Sortino Screener


def _parse_iso_date(raw: str | None) -> datetime.date | None:
    s = str(raw or "")[:10]
    if len(s) != 10:
        return None
    try:
        return datetime.date.fromisoformat(s)
    except ValueError:
        return None


def _snap_to_weekday(d: datetime.date) -> datetime.date:
    """Recule samedi/dimanche au vendredi précédent."""
    if d.weekday() == 5:
        return d - datetime.timedelta(days=1)
    if d.weekday() == 6:
        return d - datetime.timedelta(days=2)
    return d


def _month_end_weekday(year: int, month: int) -> datetime.date:
    if month == 12:
        nxt = datetime.date(year + 1, 1, 1)
    else:
        nxt = datetime.date(year, month + 1, 1)
    return _snap_to_weekday(nxt - datetime.timedelta(days=1))


def _subtract_months(d: datetime.date, months: int) -> datetime.date:
    total = d.year * 12 + (d.month - 1) - months
    y, m0 = divmod(total, 12)
    m = m0 + 1
    return _month_end_weekday(y, m)


def build_eufund_bulk_dates(
    mode: str,
    ref_date: datetime.date | None = None,
) -> list[str]:
    """Génère la liste triée (plus récente d'abord) des dates ISO cibles pour le mode choisi."""
    clean_mode = mode if mode in EUFUND_BULK_MODES else "monthly_5y_20y"
    today = _snap_to_weekday((ref_date or datetime.date.today()) - datetime.timedelta(days=1))
    dates: set[datetime.date] = {today}

    if clean_mode == "express_20y":
        for days_back in (30, 91, 182, 365, 365 * 3, 365 * 5, 365 * 10, 365 * 20):
            dates.add(_snap_to_weekday(today - datetime.timedelta(days=days_back)))
    elif clean_mode == "monthly_5y_20y":
        for m in range(1, 60):
            dates.add(_subtract_months(today, m))
        dates.add(_snap_to_weekday(today - datetime.timedelta(days=365 * 10)))
        dates.add(_snap_to_weekday(today - datetime.timedelta(days=365 * 20)))
    elif clean_mode == "monthly_20y":
        for m in range(1, 240):
            dates.add(_subtract_months(today, m))

    return [d.isoformat() for d in sorted(dates, reverse=True)]


def _price_of_bar(bar: dict[str, Any]) -> float | None:
    raw = bar.get("adjusted_close")
    if raw is None:
        raw = bar.get("close")
    if raw is None:
        return None
    try:
        val = float(raw)
        return val if math.isfinite(val) and val > 0 else None
    except (TypeError, ValueError):
        return None


def compute_long_term_perf_and_risk(bars: list[dict[str, Any]]) -> dict[str, float | None]:
    """Calcule les perfs 3A/5A/10A/20A, CAGR 5A/10A, Volatilité 5A, MaxDD 5A, Sharpe 5A et Sortino 5A.

    S'adapte automatiquement à la cadence réelle des barres (journalière, hebdomadaire ou mensuelle).
    """
    empty: dict[str, float | None] = {
        "change_3y_pct": None,
        "change_5y_pct": None,
        "change_10y_pct": None,
        "change_20y_pct": None,
        "cagr_5y_pct": None,
        "cagr_10y_pct": None,
        "volatility_5y_pct": None,
        "max_drawdown_5y_pct": None,
        "sharpe_5y": None,
        "sortino_5y": None,
    }
    if not bars or len(bars) < 2:
        return empty

    pts: list[tuple[datetime.date, float]] = []
    for b in bars:
        d = _parse_iso_date(b.get("date"))
        p = _price_of_bar(b)
        if d is not None and p is not None:
            pts.append((d, p))
    if len(pts) < 2:
        return empty
    pts.sort(key=lambda x: x[0])

    last_date, last_price = pts[-1]

    def _find_anchor(years_back: int) -> tuple[datetime.date, float] | None:
        target = last_date - datetime.timedelta(days=int(round(years_back * 365.25)))
        max_tol = max(45, int(years_back * 35))
        best: tuple[datetime.date, float] | None = None
        best_diff = 10**9
        for d, p in pts[:-1]:
            diff = abs((d - target).days)
            if diff < best_diff:
                best_diff = diff
                best = (d, p)
        if best is None or best_diff > max_tol:
            return None
        return best

    out = dict(empty)
    for yrs, col in ((3, "change_3y_pct"), (5, "change_5y_pct"), (10, "change_10y_pct"), (20, "change_20y_pct")):
        anchor = _find_anchor(yrs)
        if anchor and anchor[1] > 0:
            pct = ((last_price / anchor[1]) - 1.0) * 100.0
            if math.isfinite(pct):
                out[col] = round(pct, 2)
            actual_yrs = max(0.5, (last_date - anchor[0]).days / 365.25)
            if yrs == 5 and last_price > 0:
                cagr = ((last_price / anchor[1]) ** (1.0 / actual_yrs) - 1.0) * 100.0
                if math.isfinite(cagr):
                    out["cagr_5y_pct"] = round(cagr, 2)
            elif yrs == 10 and last_price > 0:
                cagr = ((last_price / anchor[1]) ** (1.0 / actual_yrs) - 1.0) * 100.0
                if math.isfinite(cagr):
                    out["cagr_10y_pct"] = round(cagr, 2)

    # Fenêtre 5 ans pour Volatilité, Max Drawdown, Sharpe & Sortino
    cutoff_5y = last_date - datetime.timedelta(days=int(round(5 * 365.25)) + 35)
    win = [(d, p) for d, p in pts if d >= cutoff_5y]
    if len(win) < 10:
        return out

    # Max Drawdown sur la fenêtre 5 ans
    peak = win[0][1]
    max_dd = 0.0
    for _, p in win:
        if p > peak:
            peak = p
        if peak > 0:
            dd = (p / peak) - 1.0
            if dd < max_dd:
                max_dd = dd
    out["max_drawdown_5y_pct"] = round(max_dd * 100.0, 2)

    # Rendements périodiques et estimation de la fréquence annuelle (252 / 52 / 12)
    rets: list[float] = []
    gaps: list[int] = []
    for i in range(1, len(win)):
        p0 = win[i - 1][1]
        p1 = win[i][1]
        gap = (win[i][0] - win[i - 1][0]).days
        if p0 > 0 and p1 > 0 and gap > 0:
            r = (p1 / p0) - 1.0
            if math.isfinite(r) and abs(r) < 5.0:
                rets.append(r)
                gaps.append(gap)
    if len(rets) < 8:
        return out

    gaps_sorted = sorted(gaps)
    median_gap = gaps_sorted[len(gaps_sorted) // 2]
    if median_gap <= 3:
        periods_per_year = 252.0
    elif median_gap <= 10:
        periods_per_year = 52.0
    elif median_gap <= 45:
        periods_per_year = 12.0
    else:
        periods_per_year = max(1.0, 365.25 / float(median_gap))

    n = len(rets)
    mean_r = sum(rets) / n
    var = sum((r - mean_r) ** 2 for r in rets) / max(1, n - 1)
    std_p = math.sqrt(max(0.0, var))
    ann_vol = std_p * math.sqrt(periods_per_year)
    if math.isfinite(ann_vol) and ann_vol > 0:
        out["volatility_5y_pct"] = round(ann_vol * 100.0, 2)

    span_years = (win[-1][0] - win[0][0]).days / 365.25
    if span_years >= 0.75 and win[0][1] > 0:
        ann_ret = (win[-1][1] / win[0][1]) ** (1.0 / span_years) - 1.0
        if ann_vol > 1e-6 and math.isfinite(ann_ret):
            sharpe = (ann_ret - _RISK_FREE_ANNUAL) / ann_vol
            if math.isfinite(sharpe):
                out["sharpe_5y"] = round(max(-10.0, min(10.0, sharpe)), 2)

        rf_period = _RISK_FREE_ANNUAL / periods_per_year
        downside_sq = [min(0.0, r - rf_period) ** 2 for r in rets]
        downside_dev = math.sqrt(sum(downside_sq) / n) * math.sqrt(periods_per_year)
        if downside_dev > 1e-6 and math.isfinite(ann_ret):
            sortino = (ann_ret - _RISK_FREE_ANNUAL) / downside_dev
            if math.isfinite(sortino):
                out["sortino_5y"] = round(max(-15.0, min(15.0, sortino)), 2)

    return out


def _get_loaded_eufund_dates(db_path: Path, currency_filter: str = "ALL") -> set[str]:
    """Retourne les dates déjà présentes en masse (>= 50 fonds) dans `finance_eod_bars` pour `.EUFUND`.

    En mode ``ALL`` (toutes devises), une date n'est considérée comme chargée que si des fonds
    non-EUR (>= 50) y figurent également (évite de sauter les séances chargées jadis en ``EUR`` seul).
    """
    if not db_path.exists():
        return set()
    clean_curr = "EUR" if str(currency_filter or "ALL").strip().upper() == "EUR" else "ALL"
    with _connect(db_path) as conn:
        if clean_curr == "ALL":
            has_non_eur_cat = conn.execute(
                """
                SELECT 1 FROM finance_exchange_symbols
                WHERE exchange_code = 'EUFUND' AND UPPER(COALESCE(currency, '')) NOT IN ('', 'EUR')
                LIMIT 1
                """
            ).fetchone()
            if has_non_eur_cat is not None:
                rows = conn.execute(
                    """
                    SELECT b.bar_date, COUNT(*) AS cnt
                    FROM finance_eod_bars b
                    JOIN finance_instruments i ON i.symbol = b.symbol
                    WHERE b.symbol LIKE '%.EUFUND'
                      AND UPPER(COALESCE(i.currency, '')) NOT IN ('', 'EUR')
                    GROUP BY b.bar_date
                    HAVING cnt >= 50
                    """
                ).fetchall()
                return {str(r["bar_date"])[:10] for r in rows if r["bar_date"]}
        rows = conn.execute(
            """
            SELECT b.bar_date, COUNT(*) AS cnt
            FROM finance_eod_bars b
            WHERE b.symbol LIKE '%.EUFUND'
            GROUP BY b.bar_date
            HAVING cnt >= 50
            """
        ).fetchall()
    return {str(r["bar_date"])[:10] for r in rows if r["bar_date"]}


def compute_eufund_bulk_summary(settings: Settings, *, currency_filter: str = "ALL") -> dict[str, Any]:
    """Inventaire 100 % local (0 crédit API, actif hors-ligne, mémoïsé) pour le Backfill Bulk `.EUFUND`."""
    from .finance_warehouse import memoize_by_db_stamp

    db_path = warehouse_db_path(settings)
    bulk_cost = endpoint_cost("eod-bulk-last-day")
    clean_curr = "EUR" if str(currency_filter or "ALL").strip().upper() == "EUR" else "ALL"
    today_iso = datetime.date.today().isoformat()

    def _compute() -> dict[str, Any]:
        catalog_total = 0
        catalog_eur = 0
        screener_funds_total = 0
        screener_funds_with_bars = 0
        loaded_dates: set[str] = set()

        if db_path.exists():
            with _connect(db_path) as conn:
                cat_row = conn.execute(
                    """
                    SELECT COUNT(*) AS tot,
                           SUM(CASE WHEN UPPER(COALESCE(currency, '')) = 'EUR' THEN 1 ELSE 0 END) AS eur_cnt
                    FROM finance_exchange_symbols
                    WHERE exchange_code = 'EUFUND'
                    """
                ).fetchone()
                if cat_row:
                    catalog_total = int(cat_row["tot"] or 0)
                    catalog_eur = int(cat_row["eur_cnt"] or 0)

                scr_row = conn.execute(
                    """
                    SELECT COUNT(*) AS tot,
                           SUM(CASE WHEN COALESCE(bars_count, 0) > 0 THEN 1 ELSE 0 END) AS with_bars
                    FROM finance_screener_snapshots
                    WHERE asset_type = 'fund'
                    """
                ).fetchone()
                if scr_row:
                    screener_funds_total = int(scr_row["tot"] or 0)
                    screener_funds_with_bars = int(scr_row["with_bars"] or 0)
            loaded_dates = _get_loaded_eufund_dates(db_path, currency_filter=clean_curr)

        modes_summary: list[dict[str, Any]] = []
        for mode_id, meta in EUFUND_BULK_MODES.items():
            all_dates = build_eufund_bulk_dates(mode_id)
            missing = [d for d in all_dates if d not in loaded_dates]
            modes_summary.append(
                {
                    "id": mode_id,
                    "label": meta["label"],
                    "description": meta["description"],
                    "total_dates": len(all_dates),
                    "loaded_dates": len(all_dates) - len(missing),
                    "missing_dates": len(missing),
                    "estimated_credits": len(missing) * bulk_cost,
                }
            )

        return {
            "currency_filter": clean_curr,
            "catalog_total": catalog_total,
            "catalog_eur": catalog_eur,
            "screener_funds_total": screener_funds_total,
            "screener_funds_with_bars": screener_funds_with_bars,
            "loaded_bulk_dates_count": len(loaded_dates),
            "bulk_cost_per_date": bulk_cost,
            "modes": modes_summary,
        }

    return memoize_by_db_stamp(db_path, f"eufund_bulk_summary:{clean_curr}:{today_iso}", _compute)


def _load_eufund_catalog_index(db_path: Path, currency_filter: str) -> dict[str, dict[str, str]]:
    """Retourne `{eod_ticker: {name, currency, country, isin, type}}` depuis le catalogue `EUFUND`."""
    if not db_path.exists():
        return {}
    clean_curr = (currency_filter or "ALL").strip().upper()
    out: dict[str, dict[str, str]] = {}
    with _connect(db_path) as conn:
        if clean_curr and clean_curr != "ALL":
            rows = conn.execute(
                """
                SELECT eod_ticker, symbol, name, currency, country, isin, type
                FROM finance_exchange_symbols
                WHERE exchange_code = 'EUFUND' AND UPPER(COALESCE(currency, '')) = ?
                """,
                (clean_curr,),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT eod_ticker, symbol, name, currency, country, isin, type
                FROM finance_exchange_symbols
                WHERE exchange_code = 'EUFUND'
                """
            ).fetchall()
    for r in rows:
        tkr = _norm_sym(str(r["eod_ticker"] or ""))
        if not tkr:
            continue
        out[tkr] = {
            "name": str(r["name"] or tkr),
            "currency": str(r["currency"] or (clean_curr if clean_curr != "ALL" else "")),
            "country": str(r["country"] or ""),
            "isin": str(r["isin"] or ""),
            "type": str(r["type"] or "Fund"),
        }
    return out


def _persist_eufund_bulk_date(
    db_path: Path,
    raw: list[Any],
    catalog_index: dict[str, dict[str, str]],
    currency_filter: str,
) -> tuple[int, set[str]]:
    """Insère les barres bulk d'une date pour les fonds `.EUFUND` retenus et retourne `(nb_bars, symbols)`."""
    clean_curr = (currency_filter or "EUR").strip().upper()
    bars_to_upsert: list[tuple[str, dict[str, Any]]] = []
    touched: set[str] = set()
    new_instruments: list[tuple[str, dict[str, str]]] = []

    with _connect(db_path) as conn:
        existing_inst = {
            _norm_sym(str(r["symbol"]))
            for r in conn.execute("SELECT symbol FROM finance_instruments WHERE symbol LIKE '%.EUFUND'").fetchall()
        }

    for item in raw:
        if not isinstance(item, dict):
            continue
        code_part = str(item.get("code") or "").strip().upper()
        if not code_part:
            continue
        eod_ticker = code_part if "." in code_part else f"{code_part}.EUFUND"
        cat_meta = catalog_index.get(eod_ticker)
        if catalog_index:
            if cat_meta is None:
                continue
        elif clean_curr and clean_curr != "ALL":
            # Sans catalogue, on ne peut pas filtrer finement la devise si absente de la ligne bulk
            pass

        bar = _to_adjusted_ohlc_bar(
            str(item.get("date") or "")[:10],
            item.get("open"),
            item.get("high"),
            item.get("low"),
            item.get("close"),
            item.get("adjusted_close"),
            item.get("volume"),
        )
        if not bar:
            continue
        bars_to_upsert.append((eod_ticker, bar))
        touched.add(eod_ticker)
        if eod_ticker not in existing_inst:
            existing_inst.add(eod_ticker)
            new_instruments.append(
                (
                    eod_ticker,
                    cat_meta
                    or {
                        "name": str(item.get("name") or eod_ticker),
                        "currency": clean_curr if clean_curr != "ALL" else "EUR",
                        "country": "",
                        "isin": "",
                        "type": "Fund",
                    },
                )
            )

    if new_instruments:
        for tkr, meta in new_instruments:
            upsert_instrument(
                db_path,
                {
                    "symbol": tkr,
                    "eod_ticker": tkr,
                    "yahoo_symbol": tkr,
                    "short_name": meta["name"],
                    "long_name": meta["name"],
                    "exchange": "EUFUND",
                    "currency": meta["currency"],
                    "country": meta.get("country") or "",
                    "isin": meta["isin"],
                },
            )

    if bars_to_upsert:
        upsert_eod_bars_bulk(db_path, bars_to_upsert, "eodhd", chunk_size=1500)
    return len(bars_to_upsert), touched


async def run_eufund_bulk_backfill(
    settings: Settings,
    *,
    mode: str = "monthly_5y_20y",
    currency_filter: str = "ALL",
    progress_cb: Callable[[int, int, str], None] | None = None,
    should_stop: Callable[[], bool] | None = None,
) -> dict[str, Any]:
    """Exécute le Backfill Bulk Historique `.EUFUND` avec garde-fous quota, hors-ligne et arrêt coopératif."""
    from .finance_eodhd_usage import fetch_eodhd_account_usage
    from .finance_funds import sync_eufund_catalog_if_needed
    from .finance_screener import rebuild_screener_snapshots_from_warehouse
    from .offline_mode import is_offline_mode

    clean_mode = mode if mode in EUFUND_BULK_MODES else "monthly_5y_20y"
    clean_curr = "EUR" if str(currency_filter or "ALL").strip().upper() == "EUR" else "ALL"
    summary: dict[str, Any] = {
        "mode": clean_mode,
        "currency_filter": clean_curr,
        "dates_fetched": 0,
        "dates_skipped": 0,
        "bars_written": 0,
        "funds_rebuilt": 0,
        "stopped": False,
        "quota_stopped": False,
        "errors": [],
    }

    if is_offline_mode(settings):
        summary["stopped"] = True
        summary["errors"].append("Mode Hors-Ligne actif")
        return summary

    if settings.demo_mode or not settings.enabled(settings.eod_historical_data_key):
        summary["errors"].append("Clé EODHD requise hors mode Démo")
        return summary

    db_path = warehouse_db_path(settings)
    if progress_cb:
        progress_cb(0, 100, "Vérification du catalogue .EUFUND…")

    # 1. S'assurer que le catalogue EUFUND (1 crédit) est présent pour filtrer par devise EUR et obtenir noms/ISIN
    cat_index = await run_in_finance_worker(_load_eufund_catalog_index, db_path, clean_curr)
    if not cat_index:
        await sync_eufund_catalog_if_needed(settings, refresh=False)
        cat_index = await run_in_finance_worker(_load_eufund_catalog_index, db_path, clean_curr)

    all_dates = build_eufund_bulk_dates(clean_mode)
    loaded_dates = await run_in_finance_worker(_get_loaded_eufund_dates, db_path, clean_curr)
    missing_dates = [d for d in all_dates if d not in loaded_dates]
    summary["dates_skipped"] = len(all_dates) - len(missing_dates)

    if not missing_dates:
        if progress_cb:
            progress_cb(100, 100, "Toutes les dates .EUFUND de ce mode sont déjà chargées.")
        return summary

    # Marge de sécurité quota EODHD
    prefs = get_sync_preferences(db_path)
    safety_pct = int(prefs.get("fundamentals_quota_safety_pct") or 15)
    account = await fetch_eodhd_account_usage(settings, force=True)
    daily_limit = int((account or {}).get("daily_limit") or 100_000)
    used_today = int((account or {}).get("api_requests_today") or 0)
    safety_floor = int(daily_limit * safety_pct / 100)
    remaining_safe = max(0, daily_limit - used_today - safety_floor)
    bulk_cost = endpoint_cost("eod-bulk-last-day")

    eod_key = settings.eod_historical_data_key.get_secret_value()
    total_steps = len(missing_dates) + 1  # +1 pour rebuild Screener
    touched_symbols: set[str] = set()

    async with httpx.AsyncClient(headers={"User-Agent": DEFAULT_USER_AGENT}, timeout=90.0) as client:
        for idx, dt_iso in enumerate(missing_dates, start=1):
            if is_offline_mode(settings) or (should_stop and should_stop()):
                summary["stopped"] = True
                break
            if remaining_safe < bulk_cost:
                summary["quota_stopped"] = True
                msg = f"Marge de sécurité quota EODHD atteinte ({safety_pct} % conservés)."
                summary["errors"].append(msg)
                from .finance_sync_log import append_sync_log

                append_sync_log(msg, level="warning", phase="eufund_bulk")
                break

            if progress_cb:
                progress_cb(
                    idx - 1,
                    total_steps,
                    f"Bulk .EUFUND ({idx}/{len(missing_dates)}) · séance {dt_iso}…",
                )

            url = (
                f"https://eodhd.com/api/eod-bulk-last-day/EUFUND"
                f"?date={urllib.parse.quote(dt_iso)}&api_token={urllib.parse.quote(eod_key)}&fmt=json"
            )
            try:
                record_eodhd_call(url)
                resp = await client.get(url)
                remaining_safe -= bulk_cost
                if resp.status_code != 200:
                    err_msg = f"Bulk .EUFUND {dt_iso} : HTTP {resp.status_code}"
                    summary["errors"].append(f"{dt_iso}: HTTP {resp.status_code}")
                    from .finance_sync_log import append_sync_log

                    append_sync_log(err_msg, level="warning", phase="eufund_bulk")
                    continue
                raw = resp.json()
                if not isinstance(raw, list) or not raw:
                    continue
                nb_bars, syms = await run_in_finance_worker(
                    _persist_eufund_bulk_date, db_path, raw, cat_index, clean_curr
                )
                summary["dates_fetched"] += 1
                summary["bars_written"] += nb_bars
                touched_symbols.update(syms)
            except Exception as exc:
                _logger.warning("Erreur bulk EUFUND %s: %s", dt_iso, exc)
                summary["errors"].append(f"{dt_iso}: erreur réseau")

    if touched_symbols:
        if progress_cb:
            progress_cb(
                total_steps - 1,
                total_steps,
                f"Calcul des perfs 1A–20A & Sharpe sur {len(touched_symbols):,} fonds…".replace(",", " "),
            )
        rebuilt = await run_in_finance_worker(
            rebuild_screener_snapshots_from_warehouse, db_path, sorted(touched_symbols)
        )
        summary["funds_rebuilt"] = int(
            rebuilt.get("indexed_count") if isinstance(rebuilt, dict) else (rebuilt or 0)
        )

    if progress_cb:
        progress_cb(total_steps, total_steps, "Backfill Bulk .EUFUND terminé.")
    return summary


_LT_PERF_BACKFILL_LOCK = threading.Lock()
_LT_PERF_BACKFILL_RUNNING_PATHS: set[str] = set()
_LT_PERF_BACKFILL_DONE_PATHS: set[str] = set()


def backfill_long_term_perf_fast(
    db_path: Path,
    *,
    asset_types: tuple[str, ...] | None = None,
    limit: int | None = None,
) -> int:
    """Calcule localement (0 crédit) les 10 colonnes de perf/risque long terme (3A/5A/10A/20A, CAGR, Sharpe)
    pour les snapshots Screener (ETFs en priorité, puis Actions) qui ont des barres EOD locales
    mais n'ont pas encore été peuplés.
    """
    if not db_path.exists():
        return 0

    where_parts = [
        "bars_count >= 20",
        "volatility_5y_pct IS NULL",
        "change_3y_pct IS NULL",
        "change_5y_pct IS NULL",
    ]
    params: list[Any] = []
    if asset_types:
        placeholders = ",".join("?" for _ in asset_types)
        where_parts.append(f"asset_type IN ({placeholders})")
        params.extend(asset_types)
    else:
        where_parts.append("asset_type != 'fund'")

    limit_sql = f" LIMIT {int(limit)}" if (limit is not None and int(limit) > 0) else ""
    sql = (
        "SELECT symbol FROM finance_screener_snapshots "
        f"WHERE {' AND '.join(where_parts)} "
        "ORDER BY CASE WHEN asset_type = 'etf' THEN 0 ELSE 1 END, bars_count DESC"
        f"{limit_sql}"
    )

    with _connect(db_path) as conn:
        symbols = [str(r[0]) for r in conn.execute(sql, params).fetchall() if r and r[0]]

    if not symbols:
        return 0

    updated = 0
    batch: list[tuple[Any, ...]] = []

    def _flush() -> None:
        nonlocal updated
        if not batch:
            return
        with _connect(db_path) as wconn:
            wconn.executemany(
                """
                UPDATE finance_screener_snapshots
                SET change_3y_pct = ?,
                    change_5y_pct = ?,
                    change_10y_pct = ?,
                    change_20y_pct = ?,
                    cagr_5y_pct = ?,
                    cagr_10y_pct = ?,
                    volatility_5y_pct = ?,
                    max_drawdown_5y_pct = ?,
                    sharpe_5y = ?,
                    sortino_5y = ?
                WHERE symbol = ?
                """,
                batch,
            )
        updated += len(batch)
        batch.clear()
        time.sleep(0.002)

    with _connect(db_path) as rconn:
        for sym in symbols:
            rows = rconn.execute(
                "SELECT bar_date, close, adjusted_close FROM finance_eod_bars "
                "WHERE symbol = ? ORDER BY bar_date ASC",
                (sym,),
            ).fetchall()
            if len(rows) < 20:
                continue
            bars = [
                {"date": r[0], "close": r[1], "adjusted_close": r[2]}
                for r in rows
            ]
            lt = compute_long_term_perf_and_risk(bars)
            if all(v is None for v in lt.values()):
                continue
            batch.append(
                (
                    lt["change_3y_pct"],
                    lt["change_5y_pct"],
                    lt["change_10y_pct"],
                    lt["change_20y_pct"],
                    lt["cagr_5y_pct"],
                    lt["cagr_10y_pct"],
                    lt["volatility_5y_pct"],
                    lt["max_drawdown_5y_pct"],
                    lt["sharpe_5y"],
                    lt["sortino_5y"],
                    sym,
                )
            )
            if len(batch) >= 100:
                _flush()

    _flush()
    return updated


def ensure_long_term_perf_backfill_async(db_path: Path) -> bool:
    """Lance en arrière-plan non-bloquant le backfill local des perfs 3A–20A & Sharpe (ETFs puis Actions)."""
    if not db_path.exists():
        return False
    key = str(db_path.resolve())
    with _LT_PERF_BACKFILL_LOCK:
        if key in _LT_PERF_BACKFILL_RUNNING_PATHS or key in _LT_PERF_BACKFILL_DONE_PATHS:
            return False

    try:
        with _connect(db_path) as conn:
            row = conn.execute(
                """
                SELECT 1 FROM finance_screener_snapshots
                WHERE bars_count >= 20
                  AND asset_type != 'fund'
                  AND volatility_5y_pct IS NULL
                  AND change_3y_pct IS NULL
                  AND change_5y_pct IS NULL
                LIMIT 1
                """
            ).fetchone()
            if not row:
                with _LT_PERF_BACKFILL_LOCK:
                    _LT_PERF_BACKFILL_DONE_PATHS.add(key)
                return False
    except Exception:
        return False

    with _LT_PERF_BACKFILL_LOCK:
        if key in _LT_PERF_BACKFILL_RUNNING_PATHS or key in _LT_PERF_BACKFILL_DONE_PATHS:
            return False
        _LT_PERF_BACKFILL_RUNNING_PATHS.add(key)

    def _worker() -> None:
        try:
            n = backfill_long_term_perf_fast(db_path)
            _logger.info("Backfill perfs long terme (ETFs/Actions) terminé : %d titres mis à jour.", n)
        except Exception as exc:
            _logger.warning("Erreur backfill perfs long terme : %s", exc)
        finally:
            with _LT_PERF_BACKFILL_LOCK:
                _LT_PERF_BACKFILL_RUNNING_PATHS.discard(key)
                _LT_PERF_BACKFILL_DONE_PATHS.add(key)

    t = threading.Thread(target=_worker, name="clair-screener-lt-perf-backfill", daemon=True)
    t.start()
    return True
