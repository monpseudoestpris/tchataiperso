"""Alertes dividendes à venir sur les listes de suivi (0 crédit EODHD).

Module Sprout dédié qui extrait 100 % localement depuis `finance_warehouse.db`
les détachements (`ex_date`) et versements (`payment_date`) tombant aujourd'hui
ou dans les `days_ahead` prochains jours (défaut 30 jours) pour les titres
suivis dans les watchlists d'un utilisateur (isolé par `user_id`).
"""

from __future__ import annotations

import datetime
import json
import math
import sqlite3
import zlib
from pathlib import Path
from typing import Any

from .finance_warehouse import _connect, init_warehouse


def _num(val: Any) -> float | None:
    if isinstance(val, bool) or val is None:
        return None
    if isinstance(val, (int, float)):
        f = float(val)
        return f if math.isfinite(f) else None
    try:
        f = float(str(val).replace(",", "").strip())
        return f if math.isfinite(f) else None
    except (TypeError, ValueError):
        return None


def _norm_sym(sym: str | None) -> str:
    return str(sym or "").strip().upper()


def _parse_iso_date(raw: Any) -> str | None:
    s = str(raw or "").strip()[:10]
    if len(s) != 10 or s[4] != "-" or s[7] != "-":
        return None
    try:
        datetime.date.fromisoformat(s)
        return s
    except ValueError:
        return None


def _symbol_variants(sym: str) -> list[str]:
    clean = _norm_sym(sym)
    if not clean:
        return []
    out = [clean]
    if "." not in clean:
        out.append(f"{clean}.US")
    elif clean.endswith(".US"):
        out.append(clean[:-3])
    return out


def _decompress_json(blob: bytes | None) -> Any:
    if not blob:
        return None
    try:
        return json.loads(zlib.decompress(blob).decode("utf-8"))
    except (zlib.error, UnicodeDecodeError, json.JSONDecodeError):
        return None


def _load_latest_raw_payload(
    conn: sqlite3.Connection,
    variants: list[str],
    payload_type: str,
) -> Any:
    if not variants:
        return None
    placeholders = ",".join("?" for _ in variants)
    row = conn.execute(
        f"""
        SELECT raw_zlib FROM finance_raw_snapshots
        WHERE symbol IN ({placeholders}) AND payload_type = ?
        ORDER BY fetched_at DESC LIMIT 1
        """,
        (*variants, payload_type),
    ).fetchone()
    if not row:
        return None
    return _decompress_json(row[0])


def _load_screener_snapshot(
    conn: sqlite3.Connection,
    variants: list[str],
) -> tuple[str | None, str | None, float | None, dict[str, Any]]:
    if not variants:
        return None, None, None, {}
    placeholders = ",".join("?" for _ in variants)
    row = conn.execute(
        f"""
        SELECT name, currency, dividend_yield_pct, metrics_json
        FROM finance_screener_snapshots
        WHERE symbol IN ({placeholders}) OR eod_ticker IN ({placeholders})
        LIMIT 1
        """,
        (*variants, *variants),
    ).fetchone()
    if not row:
        return None, None, None, {}
    metrics: dict[str, Any] = {}
    if row[3]:
        try:
            parsed = json.loads(row[3])
            if isinstance(parsed, dict):
                metrics = parsed
        except json.JSONDecodeError:
            metrics = {}
    return row[0], row[1], _num(row[2]), metrics


def get_upcoming_watchlist_dividends(
    db_path: Path,
    *,
    user_id: str,
    days_ahead: int = 30,
    include_portfolio: bool = False,
    today_iso: str | None = None,
) -> dict[str, Any]:
    """Retourne les dividendes tombant aujourd'hui ou dans les `days_ahead` jours (0 crédit API)."""
    init_warehouse(db_path)
    days_clamped = max(1, min(90, int(days_ahead)))
    today_dt = (
        datetime.date.fromisoformat(today_iso[:10])
        if (today_iso and _parse_iso_date(today_iso))
        else datetime.date.today()
    )
    end_dt = today_dt + datetime.timedelta(days=days_clamped)
    today_str = today_dt.isoformat()
    end_str = end_dt.isoformat()
    recent_ex_floor = (today_dt - datetime.timedelta(days=45)).isoformat()

    with _connect(db_path) as conn:
        # 1. Watchlists de l'utilisateur (isolé par user_id)
        wl_rows = conn.execute(
            """
            SELECT i.symbol, i.eod_ticker, i.name, i.currency, w.name AS list_name
            FROM finance_user_watchlist_items i
            JOIN finance_user_watchlists w ON w.id = i.list_id
            WHERE i.user_id = ? AND w.user_id = ?
            ORDER BY w.position ASC, i.position ASC
            """,
            (user_id, user_id),
        ).fetchall()

        # 2. Portefeuilles de l'utilisateur (pour badges in_portfolio / include_portfolio)
        pf_rows = conn.execute(
            """
            SELECT h.symbol, h.name, h.cost_currency, p.name AS portfolio_name
            FROM finance_user_portfolio_holdings h
            JOIN finance_user_portfolios p ON p.id = h.portfolio_id
            WHERE h.user_id = ? AND p.user_id = ?
            """,
            (user_id, user_id),
        ).fetchall()

        portfolio_map: dict[str, list[str]] = {}
        portfolio_meta: dict[str, tuple[str, str]] = {}
        for sym_raw, name_raw, cur_raw, pf_name in pf_rows:
            sym_u = _norm_sym(sym_raw)
            if not sym_u:
                continue
            pname = str(pf_name or "Portefeuille").strip()
            for v in _symbol_variants(sym_u):
                names = portfolio_map.setdefault(v, [])
                if pname and pname not in names:
                    names.append(pname)
            portfolio_meta.setdefault(sym_u, (str(name_raw or "").strip(), str(cur_raw or "").strip().upper()))

        tracked: dict[str, dict[str, Any]] = {}
        for sym_raw, eod_raw, name_raw, cur_raw, list_name in wl_rows:
            canonical = _norm_sym(eod_raw or sym_raw)
            if not canonical:
                continue
            entry = tracked.get(canonical)
            if entry is None:
                entry = {
                    "symbol": _norm_sym(sym_raw) or canonical,
                    "eod_ticker": canonical,
                    "name": str(name_raw or "").strip(),
                    "currency": str(cur_raw or "").strip().upper(),
                    "watchlist_names": [],
                }
                tracked[canonical] = entry
            lname = str(list_name or "Liste de suivi").strip()
            if lname and lname not in entry["watchlist_names"]:
                entry["watchlist_names"].append(lname)

        if include_portfolio:
            for sym_u, (pname_co, pcur) in portfolio_meta.items():
                if sym_u not in tracked:
                    tracked[sym_u] = {
                        "symbol": sym_u,
                        "eod_ticker": sym_u,
                        "name": pname_co,
                        "currency": pcur,
                        "watchlist_names": [],
                    }

        items: list[dict[str, Any]] = []
        for canonical, meta in tracked.items():
            variants = list(dict.fromkeys(_symbol_variants(canonical) + _symbol_variants(meta["symbol"])))
            snap_name, snap_cur, snap_yield, metrics = _load_screener_snapshot(conn, variants)
            div_raw = _load_latest_raw_payload(conn, variants, "dividends")
            fund_raw = _load_latest_raw_payload(conn, variants, "fundamentals")

            splits_div = (fund_raw.get("SplitsDividends") or {}) if isinstance(fund_raw, dict) else {}
            general = (fund_raw.get("General") or {}) if isinstance(fund_raw, dict) else {}

            # Dates de détachement & montants issus du snapshot `dividends`
            div_entries: list[tuple[str, float | None, str]] = []
            if isinstance(div_raw, list):
                for row in div_raw:
                    if not isinstance(row, dict):
                        continue
                    dt_s = _parse_iso_date(row.get("date"))
                    if not dt_s:
                        continue
                    amt = _num(row.get("unadjusted")) or _num(row.get("value"))
                    cur = str(row.get("currency") or "").strip().upper()
                    div_entries.append((dt_s, amt, cur))
                div_entries.sort(key=lambda x: x[0])

            sd_ex = _parse_iso_date(splits_div.get("ExDividendDate"))
            sd_pay = _parse_iso_date(splits_div.get("DividendDate"))
            metrics_ex = _parse_iso_date(metrics.get("div_ex_date"))

            # Meilleure ex_date à venir dans la fenêtre [today, end]
            upcoming_ex_candidates: list[tuple[str, float | None, str]] = [
                (dt_s, amt, cur) for dt_s, amt, cur in div_entries if today_str <= dt_s <= end_str
            ]
            if sd_ex and today_str <= sd_ex <= end_str:
                if not any(dt_s == sd_ex for dt_s, _, _ in upcoming_ex_candidates):
                    upcoming_ex_candidates.append((sd_ex, None, ""))
            if metrics_ex and today_str <= metrics_ex <= end_str:
                if not any(dt_s == metrics_ex for dt_s, _, _ in upcoming_ex_candidates):
                    upcoming_ex_candidates.append((metrics_ex, None, ""))
            upcoming_ex_candidates.sort(key=lambda x: x[0])

            ex_in_window = upcoming_ex_candidates[0][0] if upcoming_ex_candidates else None
            ex_amount = upcoming_ex_candidates[0][1] if upcoming_ex_candidates else None
            ex_cur = upcoming_ex_candidates[0][2] if upcoming_ex_candidates else ""

            pay_in_window = sd_pay if (sd_pay and today_str <= sd_pay <= end_str) else None

            if not ex_in_window and not pay_in_window:
                continue

            # Déterminer l'événement principal et les deux dates de contexte
            if ex_in_window and pay_in_window:
                if ex_in_window == pay_in_window:
                    event_type = "both"
                    event_date = ex_in_window
                elif ex_in_window < pay_in_window:
                    event_type = "ex_date"
                    event_date = ex_in_window
                else:
                    event_type = "payment_date"
                    event_date = pay_in_window
                ex_date_out: str | None = ex_in_window
                pay_date_out: str | None = pay_in_window
            elif ex_in_window:
                event_type = "ex_date"
                event_date = ex_in_window
                ex_date_out = ex_in_window
                pay_date_out = sd_pay if (sd_pay and sd_pay >= ex_in_window) else None
            else:
                assert pay_in_window is not None
                event_type = "payment_date"
                event_date = pay_in_window
                pay_date_out = pay_in_window
                # Associer la dernière ex_date récente (<= payment_date)
                recent_ex = [
                    (dt_s, amt, cur)
                    for dt_s, amt, cur in div_entries
                    if recent_ex_floor <= dt_s <= pay_in_window
                ]
                if recent_ex:
                    ex_date_out, ex_amount, ex_cur = recent_ex[-1]
                else:
                    ex_date_out = sd_ex or metrics_ex

            # Montant par action (exact ou estimé via ForwardAnnualDividendRate / freq)
            freq_val = _num(metrics.get("div_payments_per_year"))
            payments_per_year = int(freq_val) if (freq_val is not None and freq_val > 0) else None
            amount = ex_amount
            if amount is None:
                fwd_rate = _num(splits_div.get("ForwardAnnualDividendRate"))
                if fwd_rate is not None and fwd_rate > 0 and payments_per_year:
                    amount = round(fwd_rate / payments_per_year, 4)

            currency = (
                ex_cur
                or str(general.get("CurrencyCode") or "").strip().upper()
                or str(snap_cur or "").strip().upper()
                or meta["currency"]
            )
            company_name = (
                str(snap_name or "").strip()
                or str(general.get("Name") or "").strip()
                or meta["name"]
                or meta["symbol"]
            )
            div_yield = _num(metrics.get("div_forward_yield_pct"))
            if div_yield is None:
                div_yield = snap_yield

            pf_names: list[str] = []
            for v in variants:
                for pn in portfolio_map.get(v, ()):
                    if pn not in pf_names:
                        pf_names.append(pn)

            days_until = (datetime.date.fromisoformat(event_date) - today_dt).days
            items.append({
                "symbol": meta["symbol"],
                "eod_ticker": canonical,
                "company_name": company_name,
                "watchlist_names": meta["watchlist_names"],
                "in_portfolio": bool(pf_names),
                "portfolio_names": pf_names,
                "event_type": event_type,
                "event_date": event_date,
                "days_until": days_until,
                "ex_date": ex_date_out,
                "payment_date": pay_date_out,
                "amount": round(amount, 4) if amount is not None else None,
                "currency": currency,
                "dividend_yield_pct": round(div_yield, 2) if div_yield is not None else None,
                "payments_per_year": payments_per_year,
            })

        items.sort(key=lambda it: (it["event_date"], it["symbol"]))
        return {
            "today": today_str,
            "from_date": today_str,
            "to_date": end_str,
            "days_ahead": days_clamped,
            "count": len(items),
            "items": items,
        }
