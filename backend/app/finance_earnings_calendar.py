"""Service Calendrier des Publications de Résultats (EODHD `/api/calendar/earnings`).

Stocke dans `finance_earnings_calendar` (SQLite WAL) les publications passées et à venir
récupérées en 1 crédit API par plage de dates (`J-14 → J+90`), puis sert :
- L'onglet transversal « Résultats » (portées Portefeuille, Watchlists, Indices, Tout le marché)
- Le helper rapide `get_next_earnings_map` pour le Hero Banner, Portefeuille et Watchlist
- Le cache local du Dossier (0 crédit quand déjà synchronisé).
"""

from __future__ import annotations

import datetime
import logging
import math
import sqlite3
from pathlib import Path
from typing import Any

from .finance_eodhd_extras import fetch_eodhd_earnings_calendar_range
from .finance_indices import INDEX_DEFINITIONS
from .finance_warehouse import (
    _connect,
    get_snapshot,
    init_warehouse,
    save_snapshot,
)

_logger = logging.getLogger("uvicorn.error")
_META_SYMBOL = "__EARNINGS_CALENDAR_META__"
_META_SNAP_TYPE = "earnings_calendar_meta"
_DEFAULT_DAYS_BACK = 14
_DEFAULT_DAYS_AHEAD = 90
_MAX_EXPLICIT_SYMBOLS = 25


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


def _normalize_timing(raw: Any) -> tuple[str, str]:
    """Retourne `(timing_raw_clean, timing_code)` où `timing_code` vaut `before_market | after_market | ''`."""
    text = str(raw or "").strip()
    low = text.lower().replace("_", " ").replace("-", " ")
    if "before" in low or "bmo" in low or "pre" in low:
        return (text or "BeforeMarket", "before_market")
    if "after" in low or "amc" in low or "post" in low:
        return (text or "AfterMarket", "after_market")
    return (text, "")


def _symbol_variants(sym: str) -> list[str]:
    """Génère les variantes plausibles d'un ticker (ex. `AAPL` ↔ `AAPL.US`)."""
    clean = _norm_sym(sym)
    if not clean:
        return []
    out = [clean]
    if "." not in clean:
        out.append(f"{clean}.US")
    elif clean.endswith(".US"):
        out.append(clean[:-3])
    return out


def parse_eodhd_calendar_entries(entries: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    """Normalise les entrées brutes renvoyées par `/api/calendar/earnings`."""
    if not isinstance(entries, list):
        return []
    parsed: list[dict[str, Any]] = []
    for item in entries:
        if not isinstance(item, dict):
            continue
        code = _norm_sym(item.get("code") or item.get("symbol"))
        report_date = str(item.get("report_date") or "").strip()[:10]
        fiscal_date = str(item.get("date") or item.get("fiscal_date") or "").strip()[:10]
        if not code or not report_date or len(report_date) != 10:
            continue
        timing_clean, _ = _normalize_timing(
            item.get("before_after_market") if "before_after_market" in item else item.get("timing")
        )
        eps_est = _num(item.get("estimate") if "estimate" in item else item.get("eps_estimate"))
        eps_act = _num(item.get("actual") if "actual" in item else item.get("eps_actual"))
        eps_diff = _num(item.get("difference") if "difference" in item else item.get("eps_difference"))
        surp = _num(item.get("percent") if "percent" in item else item.get("surprise_pct"))
        parsed.append({
            "symbol": code,
            "report_date": report_date,
            "fiscal_date": fiscal_date,
            "timing": timing_clean,
            "currency": str(item.get("currency") or "").strip().upper()[:8],
            "eps_estimate": eps_est,
            "eps_actual": eps_act,
            "eps_difference": eps_diff,
            "surprise_pct": surp,
        })
    return parsed


def upsert_earnings_calendar_rows(
    db_path: Path,
    rows: list[dict[str, Any]],
    *,
    source: str = "eodhd",
) -> int:
    """Insère ou met à jour par lot les publications de résultats dans SQLite WAL."""
    if not rows:
        return 0
    init_warehouse(db_path)
    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
    tuples: list[tuple[Any, ...]] = []
    for r in rows:
        sym = _norm_sym(r.get("symbol"))
        rep = str(r.get("report_date") or "").strip()[:10]
        if not sym or not rep or len(rep) != 10:
            continue
        fisc = str(r.get("fiscal_date") or "").strip()[:10]
        tuples.append((
            sym,
            rep,
            fisc,
            str(r.get("timing") or "").strip(),
            str(r.get("currency") or "").strip().upper()[:8],
            _num(r.get("eps_estimate") if "eps_estimate" in r else r.get("estimate")),
            _num(r.get("eps_actual") if "eps_actual" in r else r.get("actual")),
            _num(r.get("eps_difference") if "eps_difference" in r else r.get("difference")),
            _num(r.get("surprise_pct")),
            source,
            now_iso,
        ))
    if not tuples:
        return 0

    sql = """
        INSERT INTO finance_earnings_calendar (
            symbol, report_date, fiscal_date, timing, currency,
            eps_estimate, eps_actual, eps_difference, surprise_pct,
            source, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(symbol, report_date, fiscal_date) DO UPDATE SET
            timing = CASE WHEN excluded.timing != '' THEN excluded.timing ELSE finance_earnings_calendar.timing END,
            currency = CASE WHEN excluded.currency != '' THEN excluded.currency ELSE finance_earnings_calendar.currency END,
            eps_estimate = COALESCE(excluded.eps_estimate, finance_earnings_calendar.eps_estimate),
            eps_actual = COALESCE(excluded.eps_actual, finance_earnings_calendar.eps_actual),
            eps_difference = COALESCE(excluded.eps_difference, finance_earnings_calendar.eps_difference),
            surprise_pct = COALESCE(excluded.surprise_pct, finance_earnings_calendar.surprise_pct),
            source = excluded.source,
            updated_at = excluded.updated_at
    """
    with _connect(db_path) as conn:
        for idx in range(0, len(tuples), 500):
            conn.executemany(sql, tuples[idx : idx + 500])
        conn.commit()
    return len(tuples)


def load_symbol_earnings_calendar(
    db_path: Path,
    symbols: list[str],
    *,
    limit: int = 12,
) -> list[dict[str, Any]]:
    """Lit les publications connues en base locale pour un titre (toutes variantes confondues)."""
    variants: list[str] = []
    seen: set[str] = set()
    for s in symbols:
        for v in _symbol_variants(s):
            if v not in seen:
                seen.add(v)
                variants.append(v)
    if not variants:
        return []
    init_warehouse(db_path)
    placeholders = ",".join("?" for _ in variants)
    with _connect(db_path) as conn:
        rows = conn.execute(
            f"""
            SELECT symbol, report_date, fiscal_date, timing, currency,
                   eps_estimate, eps_actual, eps_difference, surprise_pct
            FROM finance_earnings_calendar
            WHERE symbol IN ({placeholders})
            ORDER BY report_date DESC, fiscal_date DESC
            LIMIT ?
            """,
            [*variants, max(1, min(limit, 40))],
        ).fetchall()
    out: list[dict[str, Any]] = []
    seen_pairs: set[tuple[str, str]] = set()
    for r in rows:
        pair = (str(r["report_date"]), str(r["fiscal_date"]))
        if pair in seen_pairs:
            continue
        seen_pairs.add(pair)
        out.append({
            "report_date": str(r["report_date"]),
            "fiscal_date": str(r["fiscal_date"]),
            "timing": str(r["timing"] or ""),
            "currency": str(r["currency"] or ""),
            "estimate": _num(r["eps_estimate"]),
            "actual": _num(r["eps_actual"]),
            "difference": _num(r["eps_difference"]),
            "surprise_pct": _num(r["surprise_pct"]),
        })
    return out


async def sync_earnings_calendar_window(
    db_path: Path,
    api_token: str | None,
    *,
    days_back: int = _DEFAULT_DAYS_BACK,
    days_ahead: int = _DEFAULT_DAYS_AHEAD,
    symbols: list[str] | None = None,
) -> dict[str, Any]:
    """Synchronise le calendrier des résultats depuis EODHD (`/api/calendar/earnings`).

    - Mode plage globale (par défaut) : **1 seul crédit API** pour toute la fenêtre `J-days_back → J+days_ahead`.
    - Mode `symbols` explicite : 1 crédit par symbole (borné à `_MAX_EXPLICIT_SYMBOLS`).
    """
    init_warehouse(db_path)
    today = datetime.date.today()
    from_date = (today - datetime.timedelta(days=max(0, min(days_back, 365)))).isoformat()
    to_date = (today + datetime.timedelta(days=max(1, min(days_ahead, 365)))).isoformat()

    if not api_token:
        return {
            "ok": False,
            "reason": "eodhd_unavailable",
            "from_date": from_date,
            "to_date": to_date,
            "rows_upserted": 0,
            "credits_used": 0,
        }

    clean_syms = [s for s in dict.fromkeys(_norm_sym(x) for x in (symbols or [])) if s][:_MAX_EXPLICIT_SYMBOLS]
    credits_used = len(clean_syms) if clean_syms else 1

    raw_entries = await fetch_eodhd_earnings_calendar_range(
        from_date,
        to_date,
        api_token,
        symbols=clean_syms or None,
    )
    if raw_entries is None:
        return {
            "ok": False,
            "reason": "fetch_failed",
            "from_date": from_date,
            "to_date": to_date,
            "rows_upserted": 0,
            "credits_used": credits_used,
        }

    parsed = parse_eodhd_calendar_entries(raw_entries)
    upserted = upsert_earnings_calendar_rows(db_path, parsed, source="eodhd")
    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
    if not clean_syms:
        save_snapshot(
            db_path,
            _META_SYMBOL,
            "eodhd",
            _META_SNAP_TYPE,
            {"from_date": from_date, "to_date": to_date, "rows_upserted": upserted},
            {
                "last_synced_at": now_iso,
                "from_date": from_date,
                "to_date": to_date,
                "rows_upserted": upserted,
            },
        )
    return {
        "ok": True,
        "from_date": from_date,
        "to_date": to_date,
        "rows_upserted": upserted,
        "credits_used": credits_used,
        "synced_at": now_iso,
    }


def _collect_symbol_aliases(conn: sqlite3.Connection, raw_symbols: set[str]) -> dict[str, set[str]]:
    """Construit un mapping `alias_upper -> set[canonical_input_upper]` via `finance_instruments`."""
    if not raw_symbols:
        return {}
    expanded: set[str] = set()
    alias_to_syms: dict[str, set[str]] = {}
    for sym in raw_symbols:
        clean = _norm_sym(sym)
        if not clean:
            continue
        for v in _symbol_variants(clean):
            expanded.add(v)
            alias_to_syms.setdefault(v, set()).add(clean)

    exp_list = sorted(expanded)
    for idx in range(0, len(exp_list), 400):
        chunk = exp_list[idx : idx + 400]
        ph = ",".join("?" for _ in chunk)
        rows = conn.execute(
            f"""
            SELECT symbol, yahoo_symbol, eod_ticker
            FROM finance_instruments
            WHERE UPPER(symbol) IN ({ph})
               OR UPPER(yahoo_symbol) IN ({ph})
               OR UPPER(eod_ticker) IN ({ph})
            """,
            [*chunk, *chunk, *chunk],
        ).fetchall()
        for r in rows:
            cands = [_norm_sym(r["symbol"]), _norm_sym(r["yahoo_symbol"]), _norm_sym(r["eod_ticker"])]
            cands = [c for c in cands if c]
            matched_syms: set[str] = set()
            for c in cands:
                matched_syms.update(alias_to_syms.get(c, ()))
            if not matched_syms:
                continue
            for c in cands:
                for v in _symbol_variants(c):
                    alias_to_syms.setdefault(v, set()).update(matched_syms)
    return alias_to_syms


def get_next_earnings_map(
    db_path: Path,
    symbols: list[str],
    *,
    today: datetime.date | None = None,
) -> dict[str, dict[str, Any]]:
    """Retourne pour chaque symbole sa prochaine publication (`report_date >= today`)."""
    clean_inputs = {_norm_sym(s) for s in symbols if _norm_sym(s)}
    if not clean_inputs:
        return {}
    init_warehouse(db_path)
    ref_day = today or datetime.date.today()
    ref_iso = ref_day.isoformat()

    with _connect(db_path) as conn:
        alias_to_syms = _collect_symbol_aliases(conn, clean_inputs)
        all_aliases = sorted(alias_to_syms)
        if not all_aliases:
            return {}
        best_by_sym: dict[str, dict[str, Any]] = {}
        for idx in range(0, len(all_aliases), 400):
            chunk = all_aliases[idx : idx + 400]
            ph = ",".join("?" for _ in chunk)
            rows = conn.execute(
                f"""
                SELECT symbol, report_date, fiscal_date, timing, currency, eps_estimate
                FROM finance_earnings_calendar
                WHERE symbol IN ({ph}) AND report_date >= ?
                ORDER BY report_date ASC, fiscal_date ASC
                """,
                [*chunk, ref_iso],
            ).fetchall()
            for r in rows:
                sym = _norm_sym(r["symbol"])
                rep = str(r["report_date"])
                try:
                    days_until = (datetime.date.fromisoformat(rep) - ref_day).days
                except ValueError:
                    continue
                timing_clean, timing_code = _normalize_timing(r["timing"])
                payload = {
                    "report_date": rep,
                    "fiscal_date": str(r["fiscal_date"] or ""),
                    "timing": timing_clean,
                    "timing_code": timing_code,
                    "currency": str(r["currency"] or ""),
                    "eps_estimate": _num(r["eps_estimate"]),
                    "days_until": days_until,
                }
                for sym_id in alias_to_syms.get(sym, ()):
                    existing = best_by_sym.get(sym_id)
                    if existing is None or rep < existing["report_date"]:
                        best_by_sym[sym_id] = payload
    return best_by_sym


def _load_user_portfolio_symbols(conn: sqlite3.Connection, user_id: str) -> dict[str, list[str]]:
    """Retourne `symbol_alias -> [nom_poche, ...]` pour l'utilisateur courant."""
    if not user_id:
        return {}
    rows = conn.execute(
        """
        SELECT h.symbol, h.eod_ticker, h.yahoo_symbol, p.name AS portfolio_name
        FROM finance_user_portfolio_holdings h
        JOIN finance_user_portfolios p ON p.id = h.portfolio_id
        WHERE p.user_id = ? AND h.user_id = ? AND h.symbol != '' AND h.asset_type NOT IN ('cash', 'euro_fund')
        """,
        (user_id, user_id),
    ).fetchall()
    raw_by_sym: dict[str, list[str]] = {}
    for r in rows:
        pname = str(r["portfolio_name"] or "").strip()
        for col in ("symbol", "eod_ticker", "yahoo_symbol"):
            sym = _norm_sym(r[col])
            if sym:
                lst = raw_by_sym.setdefault(sym, [])
                if pname and pname not in lst:
                    lst.append(pname)
    alias_map = _collect_symbol_aliases(conn, set(raw_by_sym))
    out: dict[str, list[str]] = {}
    for alias, orig_syms in alias_map.items():
        names: list[str] = []
        for s_orig in orig_syms:
            for pname in raw_by_sym.get(s_orig, []):
                if pname not in names:
                    names.append(pname)
        if names:
            out[alias] = names
    return out


def _load_user_watchlist_symbol_names(conn: sqlite3.Connection, user_id: str) -> dict[str, list[str]]:
    """Retourne `symbol_alias -> [nom_watchlist, ...]` pour l'utilisateur courant."""
    if not user_id:
        return {}
    rows = conn.execute(
        """
        SELECT i.symbol, i.eod_ticker, i.yahoo_symbol, w.name AS watchlist_name
        FROM finance_user_watchlist_items i
        LEFT JOIN finance_user_watchlists w
          ON w.id = i.list_id AND w.user_id = i.user_id
        WHERE i.user_id = ?
        """,
        (user_id,),
    ).fetchall()
    raw_by_sym: dict[str, list[str]] = {}
    for r in rows:
        wname = str(r["watchlist_name"] or "").strip()
        for col in ("symbol", "eod_ticker", "yahoo_symbol"):
            val = _norm_sym(r[col])
            if val:
                lst = raw_by_sym.setdefault(val, [])
                if wname and wname not in lst:
                    lst.append(wname)
    alias_map = _collect_symbol_aliases(conn, set(raw_by_sym))
    out: dict[str, list[str]] = {}
    for alias, orig_syms in alias_map.items():
        names: list[str] = []
        for s_orig in orig_syms:
            for wname in raw_by_sym.get(s_orig, []):
                if wname not in names:
                    names.append(wname)
        out[alias] = names
    return out


def _load_user_watchlist_symbols(conn: sqlite3.Connection, user_id: str) -> set[str]:
    """Retourne l'ensemble des aliases de symboles suivis dans les watchlists de l'utilisateur."""
    return set(_load_user_watchlist_symbol_names(conn, user_id))


def _load_index_symbols(conn: sqlite3.Connection, index_code: str = "") -> tuple[dict[str, list[str]], list[dict[str, str]]]:
    """Retourne `(symbol_alias -> [index_code, ...], available_indices)`."""
    clean_idx = _norm_sym(index_code)
    if clean_idx:
        rows = conn.execute(
            "SELECT index_code, symbol, eod_ticker FROM finance_index_constituents WHERE UPPER(index_code) = ?",
            (clean_idx,),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT index_code, symbol, eod_ticker FROM finance_index_constituents"
        ).fetchall()
    sym_to_indices: dict[str, list[str]] = {}
    for r in rows:
        ic = _norm_sym(r["index_code"])
        if not ic:
            continue
        for col in ("symbol", "eod_ticker"):
            raw_s = _norm_sym(r[col])
            for v in _symbol_variants(raw_s):
                lst = sym_to_indices.setdefault(v, [])
                if ic not in lst:
                    lst.append(ic)

    present_codes = {
        _norm_sym(r[0])
        for r in conn.execute("SELECT DISTINCT index_code FROM finance_index_constituents").fetchall()
        if _norm_sym(r[0])
    }
    available_indices = [
        {"code": str(d["code"]), "name": str(d["name"]), "flag": str(d.get("flag") or "")}
        for d in INDEX_DEFINITIONS
        if _norm_sym(d["code"]) in present_codes
    ]
    return sym_to_indices, available_indices


def get_earnings_calendar_view(
    db_path: Path,
    *,
    user_id: str,
    scope: str = "portfolio",
    from_date: str | None = None,
    to_date: str | None = None,
    status: str = "all",
    search: str = "",
    index_code: str = "",
    limit: int = 300,
) -> dict[str, Any]:
    """Construit la vue structurée du Calendrier des Résultats pour le frontend."""
    init_warehouse(db_path)
    today = datetime.date.today()
    today_iso = today.isoformat()
    clean_scope = scope if scope in {"portfolio", "watchlist", "indices", "followed", "all"} else "portfolio"
    clean_status = status if status in {"all", "upcoming", "reported"} else "all"
    start_iso = (from_date or today_iso)[:10]
    end_iso = (to_date or (today + datetime.timedelta(days=30)).isoformat())[:10]
    if clean_status == "reported" and not from_date:
        start_iso = (today - datetime.timedelta(days=14)).isoformat()
        end_iso = today_iso
    clean_search = str(search or "").strip().lower()
    max_rows = max(1, min(int(limit or 300), 1000))

    with _connect(db_path) as conn:
        total_stored = int(conn.execute("SELECT COUNT(*) FROM finance_earnings_calendar").fetchone()[0] or 0)
        portfolio_map = _load_user_portfolio_symbols(conn, user_id)
        watchlist_map = _load_user_watchlist_symbol_names(conn, user_id)
        index_map, available_indices = _load_index_symbols(conn, index_code=index_code if clean_scope == "indices" else "")

        raw_rows = conn.execute(
            """
            SELECT symbol, report_date, fiscal_date, timing, currency,
                   eps_estimate, eps_actual, eps_difference, surprise_pct, updated_at
            FROM finance_earnings_calendar
            WHERE report_date >= ? AND report_date <= ?
            ORDER BY report_date ASC, symbol ASC
            """,
            (start_iso, end_iso),
        ).fetchall()

        scope_counts = {"portfolio": 0, "watchlist": 0, "indices": 0, "all": 0}
        filtered_rows: list[sqlite3.Row] = []

        for r in raw_rows:
            rep = str(r["report_date"])
            is_reported = r["eps_actual"] is not None or rep < today_iso
            if clean_status == "upcoming" and is_reported and rep < today_iso:
                continue
            if clean_status == "reported" and r["eps_actual"] is None:
                continue

            sym = _norm_sym(r["symbol"])
            in_port = sym in portfolio_map
            in_wl = sym in watchlist_map
            in_idx = sym in index_map

            scope_counts["all"] += 1
            if in_port:
                scope_counts["portfolio"] += 1
            if in_wl:
                scope_counts["watchlist"] += 1
            if in_idx:
                scope_counts["indices"] += 1

            if clean_scope == "portfolio" and not in_port:
                continue
            if clean_scope == "watchlist" and not in_wl:
                continue
            if clean_scope == "indices" and not in_idx:
                continue
            if clean_scope == "followed" and not (in_port or in_wl or in_idx):
                continue
            filtered_rows.append(r)

        needed_syms = sorted({_norm_sym(r["symbol"]) for r in filtered_rows})
        inst_meta: dict[str, dict[str, Any]] = {}
        snap_meta: dict[str, dict[str, Any]] = {}
        for idx in range(0, len(needed_syms), 400):
            chunk = needed_syms[idx : idx + 400]
            ph = ",".join("?" for _ in chunk)
            for ir in conn.execute(
                f"""
                SELECT symbol, eod_ticker, yahoo_symbol, short_name, long_name, exchange, sector, currency
                FROM finance_instruments
                WHERE UPPER(symbol) IN ({ph}) OR UPPER(eod_ticker) IN ({ph})
                """,
                [*chunk, *chunk],
            ).fetchall():
                info = {
                    "canonical": _norm_sym(ir["symbol"]),
                    "name": str(ir["long_name"] or ir["short_name"] or ""),
                    "exchange": str(ir["exchange"] or ""),
                    "sector": str(ir["sector"] or ""),
                    "currency": str(ir["currency"] or ""),
                }
                for field_name in ("symbol", "eod_ticker", "yahoo_symbol"):
                    kv = _norm_sym(ir[field_name])
                    if kv:
                        inst_meta.setdefault(kv, info)

            for sr in conn.execute(
                f"""
                SELECT symbol, name, exchange, sector, price, change_1d_pct, market_cap, currency
                FROM finance_screener_snapshots
                WHERE UPPER(symbol) IN ({ph})
                """,
                chunk,
            ).fetchall():
                snap_meta[_norm_sym(sr["symbol"])] = {
                    "name": str(sr["name"] or ""),
                    "exchange": str(sr["exchange"] or ""),
                    "sector": str(sr["sector"] or ""),
                    "price": _num(sr["price"]),
                    "change_1d_pct": _num(sr["change_1d_pct"]),
                    "market_cap": _num(sr["market_cap"]),
                    "currency": str(sr["currency"] or ""),
                }

    items: list[dict[str, Any]] = []
    for r in filtered_rows:
        sym = _norm_sym(r["symbol"])
        im = inst_meta.get(sym) or {}
        sm = snap_meta.get(sym) or {}
        company_name = sm.get("name") or im.get("name") or sym
        exchange = sm.get("exchange") or im.get("exchange") or (sym.split(".", 1)[1] if "." in sym else "")
        sector = sm.get("sector") or im.get("sector") or ""

        if clean_search:
            hay = f"{sym} {company_name} {exchange} {sector}".lower()
            if clean_search not in hay:
                continue

        rep = str(r["report_date"])
        try:
            days_until = (datetime.date.fromisoformat(rep) - today).days
        except ValueError:
            days_until = 0
        timing_clean, timing_code = _normalize_timing(r["timing"])
        eps_actual = _num(r["eps_actual"])
        items.append({
            "symbol": im.get("canonical") or sym,
            "eod_code": sym,
            "company_name": company_name,
            "exchange": exchange,
            "sector": sector,
            "report_date": rep,
            "fiscal_date": str(r["fiscal_date"] or ""),
            "timing": timing_clean,
            "timing_code": timing_code,
            "currency": str(r["currency"] or sm.get("currency") or im.get("currency") or ""),
            "eps_estimate": _num(r["eps_estimate"]),
            "eps_actual": eps_actual,
            "eps_difference": _num(r["eps_difference"]),
            "surprise_pct": _num(r["surprise_pct"]),
            "days_until": days_until,
            "status": "reported" if eps_actual is not None else ("today" if days_until == 0 else ("upcoming" if days_until > 0 else "past")),
            "price": sm.get("price"),
            "change_1d_pct": sm.get("change_1d_pct"),
            "market_cap": sm.get("market_cap"),
            "in_portfolio": sym in portfolio_map,
            "portfolio_names": portfolio_map.get(sym, []),
            "in_watchlist": sym in watchlist_map,
            "watchlist_names": watchlist_map.get(sym, []),
            "indices": index_map.get(sym, []),
        })
        if len(items) >= max_rows:
            break

    if clean_status == "reported" or end_iso < today_iso:
        items.sort(key=lambda x: (x["report_date"], -(x["market_cap"] or 0.0), x["symbol"]), reverse=True)
    else:
        items.sort(key=lambda x: (x["report_date"], 0 if x["in_portfolio"] else (1 if x["in_watchlist"] else 2), -(x["market_cap"] or 0.0), x["symbol"]))

    meta_snap = get_snapshot(db_path, _META_SYMBOL, _META_SNAP_TYPE, max_age_seconds=365 * 86400, include_raw=False)
    meta_norm = (meta_snap or {}).get("normalized") if isinstance(meta_snap, dict) else None
    return {
        "items": items,
        "count": len(items),
        "total_stored": total_stored,
        "scope": clean_scope,
        "status": clean_status,
        "from_date": start_iso,
        "to_date": end_iso,
        "today": today_iso,
        "scope_counts": scope_counts,
        "available_indices": available_indices,
        "last_synced_at": (meta_norm or {}).get("last_synced_at") if isinstance(meta_norm, dict) else None,
        "synced_from": (meta_norm or {}).get("from_date") if isinstance(meta_norm, dict) else None,
        "synced_to": (meta_norm or {}).get("to_date") if isinstance(meta_norm, dict) else None,
    }
