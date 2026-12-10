"""Service Transactions d'Initiés SEC Form 4 (EODHD `/api/insider-transactions`).

Stocke dans `finance_insider_transactions` (SQLite WAL) les déclarations Form 4 récupérées
par flux global (`limit=1000`, 10 crédits API) ou par titre ciblé (`code=AAPL.US`, 10 crédits),
puis sert :
- L'onglet transversal « Insiders » (portées Tout le marché, Portefeuille, Watchlists, Indices, Titre)
- La détection des signaux « Cluster Buys » (achats groupés en marché ouvert par ≥ 2 initiés distincts)
- La synthèse agrégée par société et le cache local du Dossier (0 crédit quand déjà synchronisé).
"""

from __future__ import annotations

import datetime
import hashlib
import logging
import math
import sqlite3
import time
from pathlib import Path
from typing import Any

from .finance_earnings_calendar import (
    _collect_symbol_aliases,
    _load_index_symbols,
    _load_user_portfolio_symbols,
    _load_user_watchlist_symbols,
    _symbol_variants,
)
from .finance_eodhd_extras import (
    _sanitize_sec_link,
    fetch_eodhd_insider_transactions_feed,
)
from .finance_warehouse import (
    _connect,
    get_snapshot,
    init_warehouse,
    save_snapshot,
)

_logger = logging.getLogger("uvicorn.error")
_META_SYMBOL = "__INSIDER_TRANSACTIONS_META__"
_META_SNAP_TYPE = "insider_transactions_meta"
_EODHD_INSIDERS_CREDITS = 10
_GLOBAL_SYNC_COOLDOWN_S = 60.0
_TICKER_SYNC_COOLDOWN_S = 15.0
_LAST_SYNC_MONO: dict[str, float] = {}

_TX_CODE_LABELS: dict[str, str] = {
    "P": "Achat marché ouvert",
    "S": "Vente marché ouvert",
    "M": "Exercice d'options",
    "A": "Attribution / RSU",
    "F": "Retenue fiscale",
    "G": "Don / Transfert",
    "C": "Conversion dérivé",
    "D": "Cession à l'émetteur",
    "J": "Autre opération",
    "X": "Exercice option (ITM)",
}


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


def _compute_tx_uid(
    symbol: str,
    tx_date: str,
    owner_name: str,
    tx_code: str,
    acq_disp: str,
    shares: float | None,
    price: float | None,
    sec_link: str,
) -> str:
    """Calcule une empreinte SHA-256 stable (24 car. hex) pour dédoublonner les lignes Form 4."""
    shares_s = f"{shares:.4f}" if shares is not None else ""
    price_s = f"{price:.4f}" if price is not None else ""
    payload = "|".join([
        symbol.upper(),
        tx_date[:10],
        owner_name.strip().lower(),
        tx_code.upper(),
        acq_disp.upper(),
        shares_s,
        price_s,
        sec_link.strip(),
    ])
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:24]


def _classify_action(tx_code: str, acq_disp: str, action_hint: str = "") -> str:
    """Retourne le code canonique `buy | sell | other`."""
    code = tx_code.upper().strip()
    ad = acq_disp.upper().strip()
    if code == "P":
        return "buy"
    if code == "S":
        return "sell"
    if not code:
        hint = action_hint.strip().lower()
        if ad == "A" or hint in {"buy", "achat"}:
            return "buy"
        if ad == "D" or hint in {"sell", "vente"}:
            return "sell"
    return "other"


def _action_label_fr(action_code: str, tx_code: str) -> str:
    if action_code == "buy":
        return "Achat"
    if action_code == "sell":
        return "Vente"
    return _TX_CODE_LABELS.get(tx_code.upper(), tx_code.upper() or "Opération")


def upsert_insider_transactions(
    db_path: Path,
    rows: list[dict[str, Any]],
    *,
    source: str = "eodhd",
) -> int:
    """Insère ou met à jour par lot les transactions d'initiés dans SQLite WAL."""
    if not rows:
        return 0
    init_warehouse(db_path)
    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
    tuples: list[tuple[Any, ...]] = []
    seen_uids: set[str] = set()

    for r in rows:
        if not isinstance(r, dict):
            continue
        sym = _norm_sym(r.get("symbol"))
        tx_date = str(r.get("transaction_date") or r.get("date") or "").strip()[:10]
        owner = str(r.get("owner_name") or r.get("name") or "").strip()
        if not sym or not tx_date or len(tx_date) != 10 or not owner:
            continue

        exch = str(r.get("exchange") or (sym.split(".", 1)[1] if "." in sym else "US")).strip().upper()[:16]
        report_dt = str(r.get("report_date") or "").strip()[:10]
        owner_cik = str(r.get("owner_cik") or "").strip()[:32]
        owner_title = str(r.get("owner_title") or r.get("relation") or "").strip()[:160]
        tx_code = str(r.get("transaction_code") or "").strip().upper()[:4]
        acq_disp = str(r.get("acquired_disposed") or "").strip().upper()[:1]
        action_code = _classify_action(tx_code, acq_disp, str(r.get("action_code") or r.get("action") or ""))
        shares = _num(r.get("shares"))
        if shares is not None:
            shares = abs(shares)
        price = _num(r.get("price"))
        amount = _num(r.get("amount"))
        if amount is None and shares is not None and price is not None and price > 0:
            amount = round(shares * price, 2)
        signed = _num(r.get("signed_amount"))
        if signed is None and amount is not None:
            if action_code == "sell" or acq_disp == "D":
                signed = -abs(amount)
            elif action_code == "buy" or acq_disp == "A":
                signed = abs(amount)
        post_shares = _num(r.get("post_shares"))
        sec_link = _sanitize_sec_link(r.get("sec_link"))
        tx_uid = str(r.get("tx_uid") or "").strip() or _compute_tx_uid(
            sym, tx_date, owner, tx_code, acq_disp, shares, price, sec_link
        )
        if tx_uid in seen_uids:
            continue
        seen_uids.add(tx_uid)

        tuples.append((
            tx_uid,
            sym,
            exch,
            tx_date,
            report_dt,
            owner_cik,
            owner,
            owner_title,
            tx_code,
            acq_disp,
            action_code,
            shares,
            price,
            amount,
            signed,
            post_shares,
            sec_link,
            source,
            now_iso,
        ))

    if not tuples:
        return 0

    sql = """
        INSERT INTO finance_insider_transactions (
            tx_uid, symbol, exchange, transaction_date, report_date,
            owner_cik, owner_name, owner_title, transaction_code, acquired_disposed,
            action, shares, price, amount, signed_amount, post_shares, sec_link,
            source, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(tx_uid) DO UPDATE SET
            report_date = CASE WHEN excluded.report_date != '' THEN excluded.report_date ELSE finance_insider_transactions.report_date END,
            owner_cik = CASE WHEN excluded.owner_cik != '' THEN excluded.owner_cik ELSE finance_insider_transactions.owner_cik END,
            owner_title = CASE WHEN excluded.owner_title != '' THEN excluded.owner_title ELSE finance_insider_transactions.owner_title END,
            transaction_code = CASE WHEN excluded.transaction_code != '' THEN excluded.transaction_code ELSE finance_insider_transactions.transaction_code END,
            acquired_disposed = CASE WHEN excluded.acquired_disposed != '' THEN excluded.acquired_disposed ELSE finance_insider_transactions.acquired_disposed END,
            action = excluded.action,
            shares = COALESCE(excluded.shares, finance_insider_transactions.shares),
            price = COALESCE(excluded.price, finance_insider_transactions.price),
            amount = COALESCE(excluded.amount, finance_insider_transactions.amount),
            signed_amount = COALESCE(excluded.signed_amount, finance_insider_transactions.signed_amount),
            post_shares = COALESCE(excluded.post_shares, finance_insider_transactions.post_shares),
            sec_link = CASE WHEN excluded.sec_link != '' THEN excluded.sec_link ELSE finance_insider_transactions.sec_link END,
            source = excluded.source,
            updated_at = excluded.updated_at
    """
    with _connect(db_path) as conn:
        for i in range(0, len(tuples), 500):
            conn.executemany(sql, tuples[i : i + 500])
        conn.commit()
    return len(tuples)


def load_symbol_insider_transactions(
    db_path: Path,
    symbol: str,
    *,
    limit: int = 30,
) -> list[dict[str, Any]]:
    """Charge depuis SQLite les transactions d'un titre au format attendu par `finance_dossier.py`."""
    variants = _symbol_variants(symbol)
    if not variants:
        return []
    init_warehouse(db_path)
    ph = ",".join("?" for _ in variants)
    with _connect(db_path) as conn:
        rows = conn.execute(
            f"""
            SELECT symbol, transaction_date, report_date, owner_name, owner_title,
                   transaction_code, acquired_disposed, action,
                   shares, price, amount, signed_amount, post_shares, sec_link
            FROM finance_insider_transactions
            WHERE UPPER(symbol) IN ({ph})
            ORDER BY transaction_date DESC, report_date DESC
            LIMIT ?
            """,
            [*variants, max(1, min(limit, 100))],
        ).fetchall()

    out: list[dict[str, Any]] = []
    for r in rows:
        tx_code = str(r["transaction_code"] or "")
        act = str(r["action"] or "other")
        out.append({
            "date": str(r["transaction_date"]),
            "report_date": str(r["report_date"] or ""),
            "name": str(r["owner_name"]),
            "relation": str(r["owner_title"] or ""),
            "transaction_code": tx_code,
            "acquired_disposed": str(r["acquired_disposed"] or ""),
            "action": _action_label_fr(act, tx_code),
            "action_code": act,
            "shares": r["shares"],
            "price": r["price"],
            "amount": r["amount"],
            "signed_amount": r["signed_amount"],
            "post_shares": r["post_shares"],
            "sec_link": str(r["sec_link"] or ""),
        })
    return out


async def sync_insider_transactions(
    db_path: Path,
    api_token: str | None,
    *,
    code: str | None = None,
    days_back: int = 90,
    limit: int = 1000,
) -> dict[str, Any]:
    """Synchronise les transactions d'initiés depuis EODHD (10 crédits API par appel)."""
    init_warehouse(db_path)
    today = datetime.date.today()
    clean_days = max(1, min(int(days_back or 90), 365))
    from_date = (today - datetime.timedelta(days=clean_days)).isoformat()
    to_date = today.isoformat()
    clean_code = _norm_sym(code)
    if clean_code and "." not in clean_code:
        clean_code = f"{clean_code}.US"
    clean_limit = max(1, min(int(limit or 1000), 1000))

    if not api_token:
        return {
            "ok": False,
            "reason": "eodhd_unavailable",
            "code": clean_code or None,
            "from_date": from_date,
            "to_date": to_date,
            "rows_upserted": 0,
            "credits_used": 0,
        }

    cooldown_key = f"{db_path}:{clean_code or '__GLOBAL__'}"
    cooldown_s = _TICKER_SYNC_COOLDOWN_S if clean_code else _GLOBAL_SYNC_COOLDOWN_S
    now_mono = time.monotonic()
    last_mono = _LAST_SYNC_MONO.get(cooldown_key)
    if last_mono is not None and (now_mono - last_mono) < cooldown_s:
        return {
            "ok": False,
            "reason": "cooldown",
            "retry_after_seconds": int(math.ceil(cooldown_s - (now_mono - last_mono))),
            "code": clean_code or None,
            "from_date": from_date,
            "to_date": to_date,
            "rows_upserted": 0,
            "credits_used": 0,
        }

    entries = await fetch_eodhd_insider_transactions_feed(
        api_token,
        code=clean_code or None,
        from_date=from_date,
        to_date=to_date,
        limit=clean_limit,
    )
    if entries is None:
        return {
            "ok": False,
            "reason": "fetch_failed",
            "code": clean_code or None,
            "from_date": from_date,
            "to_date": to_date,
            "rows_upserted": 0,
            "credits_used": _EODHD_INSIDERS_CREDITS,
        }

    if len(_LAST_SYNC_MONO) > 256:
        _LAST_SYNC_MONO.clear()
    _LAST_SYNC_MONO[cooldown_key] = now_mono

    upserted = upsert_insider_transactions(db_path, entries, source="eodhd")
    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
    if not clean_code:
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
        "code": clean_code or None,
        "from_date": from_date,
        "to_date": to_date,
        "rows_upserted": upserted,
        "credits_used": _EODHD_INSIDERS_CREDITS,
        "synced_at": now_iso,
    }


def _load_instruments_metadata(conn: sqlite3.Connection, symbols: set[str]) -> dict[str, dict[str, str]]:
    """Enrichit une liste de symboles avec nom, secteur et devise depuis `finance_instruments`."""
    if not symbols:
        return {}
    expanded: set[str] = set()
    for s in symbols:
        expanded.update(_symbol_variants(s))
    exp_list = sorted(expanded)
    meta: dict[str, dict[str, str]] = {}
    for idx in range(0, len(exp_list), 400):
        chunk = exp_list[idx : idx + 400]
        ph = ",".join("?" for _ in chunk)
        rows = conn.execute(
            f"""
            SELECT symbol, eod_ticker, yahoo_symbol, short_name, long_name, sector, currency
            FROM finance_instruments
            WHERE UPPER(symbol) IN ({ph})
               OR UPPER(eod_ticker) IN ({ph})
               OR UPPER(yahoo_symbol) IN ({ph})
            """,
            [*chunk, *chunk, *chunk],
        ).fetchall()
        for r in rows:
            info = {
                "name": str(r["short_name"] or r["long_name"] or "").strip(),
                "sector": str(r["sector"] or "").strip(),
                "currency": str(r["currency"] or "USD").strip().upper(),
                "canonical": _norm_sym(r["symbol"] or r["eod_ticker"]),
            }
            for col in ("symbol", "eod_ticker", "yahoo_symbol"):
                k = _norm_sym(r[col])
                if k:
                    for v in _symbol_variants(k):
                        meta.setdefault(v, info)
    return meta


def get_insider_transactions_view(
    db_path: Path,
    *,
    user_id: str,
    scope: str = "all",
    action: str = "all",
    only_open_market: bool = True,
    from_date: str | None = None,
    to_date: str | None = None,
    min_amount: float | None = None,
    search: str = "",
    symbol: str = "",
    index_code: str = "",
    limit: int = 300,
) -> dict[str, Any]:
    """Construit la vue structurée de l'onglet « Insiders » depuis SQLite (0 crédit EODHD)."""
    init_warehouse(db_path)
    today = datetime.date.today()
    clean_scope = scope if scope in {"all", "portfolio", "watchlist", "indices", "symbol"} else "all"
    clean_action = action if action in {"all", "buy", "sell", "other"} else "all"
    start_iso = (from_date or (today - datetime.timedelta(days=90)).isoformat())[:10]
    end_iso = (to_date or today.isoformat())[:10]
    clean_search = str(search or "").strip().lower()
    clean_symbol = _norm_sym(symbol)
    symbol_variants = set(_symbol_variants(clean_symbol)) if clean_symbol else set()
    clean_min_amount = _num(min_amount)
    max_rows = max(1, min(int(limit or 300), 600))

    with _connect(db_path) as conn:
        total_stored = int(conn.execute("SELECT COUNT(*) FROM finance_insider_transactions").fetchone()[0] or 0)
        portfolio_map = _load_user_portfolio_symbols(conn, user_id)
        watchlist_set = _load_user_watchlist_symbols(conn, user_id)
        index_map, available_indices = _load_index_symbols(
            conn, index_code=index_code if clean_scope == "indices" else ""
        )

        raw_rows = conn.execute(
            """
            SELECT tx_uid, symbol, exchange, transaction_date, report_date,
                   owner_cik, owner_name, owner_title, transaction_code, acquired_disposed,
                   action, shares, price, amount, signed_amount, post_shares, sec_link
            FROM finance_insider_transactions
            WHERE transaction_date >= ? AND transaction_date <= ?
            ORDER BY transaction_date DESC, report_date DESC, ABS(COALESCE(amount, 0)) DESC
            """,
            (start_iso, end_iso),
        ).fetchall()

        # 1. Filtre type d'opération & montant minimal (avant comptage par portée)
        base_rows: list[sqlite3.Row] = []
        scope_counts = {"all": 0, "portfolio": 0, "watchlist": 0, "indices": 0}
        scoped_rows: list[sqlite3.Row] = []

        for r in raw_rows:
            tx_code = str(r["transaction_code"] or "").upper()
            act = str(r["action"] or "other")
            is_open_market = tx_code in {"P", "S"} or (not tx_code and act in {"buy", "sell"})
            if only_open_market and not is_open_market:
                continue
            if clean_action != "all" and act != clean_action:
                continue
            amt = _num(r["amount"])
            if clean_min_amount is not None and clean_min_amount > 0:
                if amt is None or amt < clean_min_amount:
                    continue

            base_rows.append(r)
            sym = _norm_sym(r["symbol"])
            in_port = sym in portfolio_map
            in_wl = sym in watchlist_set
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
            if clean_scope == "symbol" and symbol_variants and sym not in symbol_variants:
                continue
            scoped_rows.append(r)

        matched_symbols = {_norm_sym(r["symbol"]) for r in scoped_rows}
        inst_meta = _load_instruments_metadata(conn, matched_symbols)

    # 2. Enrichissement, filtre recherche texte, KPIs et agrégation par société
    items: list[dict[str, Any]] = []
    agg_by_sym: dict[str, dict[str, Any]] = {}
    buy_vol = 0.0
    sell_vol = 0.0
    buy_cnt = 0
    sell_cnt = 0
    other_cnt = 0

    for r in scoped_rows:
        sym = _norm_sym(r["symbol"])
        meta = inst_meta.get(sym) or {}
        comp_name = meta.get("name") or sym
        sector = meta.get("sector") or ""
        owner_name = str(r["owner_name"] or "")
        owner_title = str(r["owner_title"] or "")
        tx_code = str(r["transaction_code"] or "").upper()
        act = str(r["action"] or "other")

        if clean_search:
            hay = f"{sym} {comp_name} {sector} {owner_name} {owner_title} {tx_code}".lower()
            if clean_search not in hay:
                continue

        amt = _num(r["amount"]) or 0.0
        signed = _num(r["signed_amount"])
        if act == "buy":
            buy_cnt += 1
            buy_vol += amt
        elif act == "sell":
            sell_cnt += 1
            sell_vol += amt
        else:
            other_cnt += 1

        # Agrégation par société
        entry = agg_by_sym.get(sym)
        if entry is None:
            entry = {
                "symbol": sym,
                "canonical_symbol": meta.get("canonical") or sym,
                "company_name": comp_name,
                "sector": sector,
                "in_portfolio": sym in portfolio_map,
                "portfolio_names": portfolio_map.get(sym, []),
                "in_watchlist": sym in watchlist_set,
                "tx_count": 0,
                "buy_count": 0,
                "sell_count": 0,
                "buy_volume": 0.0,
                "sell_volume": 0.0,
                "net_volume": 0.0,
                "distinct_buyers": set(),
                "distinct_sellers": set(),
                "last_date": str(r["transaction_date"]),
            }
            agg_by_sym[sym] = entry

        entry["tx_count"] += 1
        if str(r["transaction_date"]) > entry["last_date"]:
            entry["last_date"] = str(r["transaction_date"])
        if act == "buy":
            entry["buy_count"] += 1
            entry["buy_volume"] += amt
            entry["net_volume"] += amt
            entry["distinct_buyers"].add(owner_name.lower())
        elif act == "sell":
            entry["sell_count"] += 1
            entry["sell_volume"] += amt
            entry["net_volume"] -= amt
            entry["distinct_sellers"].add(owner_name.lower())

        if len(items) < max_rows:
            items.append({
                "tx_uid": str(r["tx_uid"]),
                "symbol": sym,
                "canonical_symbol": meta.get("canonical") or sym,
                "company_name": comp_name,
                "sector": sector,
                "exchange": str(r["exchange"] or "US"),
                "transaction_date": str(r["transaction_date"]),
                "report_date": str(r["report_date"] or ""),
                "owner_name": owner_name,
                "owner_title": owner_title,
                "transaction_code": tx_code,
                "transaction_code_label": _TX_CODE_LABELS.get(tx_code, tx_code or "Opération"),
                "acquired_disposed": str(r["acquired_disposed"] or ""),
                "action": act,
                "action_label": _action_label_fr(act, tx_code),
                "shares": r["shares"],
                "price": r["price"],
                "amount": r["amount"],
                "signed_amount": signed,
                "post_shares": r["post_shares"],
                "sec_link": str(r["sec_link"] or ""),
                "in_portfolio": sym in portfolio_map,
                "portfolio_names": portfolio_map.get(sym, []),
                "in_watchlist": sym in watchlist_set,
                "indices": index_map.get(sym, []),
            })

    by_symbol: list[dict[str, Any]] = []
    cluster_buys: list[dict[str, Any]] = []
    for entry in agg_by_sym.values():
        buyers_n = len(entry["distinct_buyers"])
        sellers_n = len(entry["distinct_sellers"])
        is_cluster = buyers_n >= 2 and entry["buy_volume"] > 0
        row_out = {
            "symbol": entry["symbol"],
            "canonical_symbol": entry["canonical_symbol"],
            "company_name": entry["company_name"],
            "sector": entry["sector"],
            "in_portfolio": entry["in_portfolio"],
            "portfolio_names": entry["portfolio_names"],
            "in_watchlist": entry["in_watchlist"],
            "tx_count": entry["tx_count"],
            "buy_count": entry["buy_count"],
            "sell_count": entry["sell_count"],
            "distinct_buyers": buyers_n,
            "distinct_sellers": sellers_n,
            "buy_volume": round(entry["buy_volume"], 2),
            "sell_volume": round(entry["sell_volume"], 2),
            "net_volume": round(entry["net_volume"], 2),
            "is_cluster_buy": is_cluster,
            "last_date": entry["last_date"],
        }
        by_symbol.append(row_out)
        if is_cluster:
            cluster_buys.append(row_out)

    by_symbol.sort(key=lambda x: (abs(x["net_volume"]), x["tx_count"]), reverse=True)
    cluster_buys.sort(key=lambda x: (x["distinct_buyers"], x["buy_volume"]), reverse=True)

    meta_snap = get_snapshot(db_path, _META_SYMBOL, _META_SNAP_TYPE, max_age_seconds=365 * 86400, include_raw=False)
    meta_norm = (meta_snap or {}).get("normalized") if isinstance(meta_snap, dict) else None
    last_synced_at = meta_norm.get("last_synced_at") if isinstance(meta_norm, dict) else None
    buy_sell_ratio = round(buy_vol / sell_vol, 2) if sell_vol > 0 else (None if buy_vol <= 0 else 99.0)

    return {
        "items": items,
        "by_symbol": by_symbol[:200],
        "cluster_buys": cluster_buys[:12],
        "summary": {
            "total_count": buy_cnt + sell_cnt + other_cnt,
            "buy_count": buy_cnt,
            "sell_count": sell_cnt,
            "other_count": other_cnt,
            "buy_volume": round(buy_vol, 2),
            "sell_volume": round(sell_vol, 2),
            "net_volume": round(buy_vol - sell_vol, 2),
            "buy_sell_ratio": buy_sell_ratio,
            "unique_symbols": len(agg_by_sym),
            "cluster_buy_count": len(cluster_buys),
        },
        "scope_counts": scope_counts,
        "available_indices": available_indices,
        "last_synced_at": last_synced_at,
        "total_stored": total_stored,
        "applied_filters": {
            "scope": clean_scope,
            "action": clean_action,
            "only_open_market": only_open_market,
            "from_date": start_iso,
            "to_date": end_iso,
            "min_amount": clean_min_amount,
            "search": search,
            "symbol": clean_symbol,
            "index_code": index_code,
        },
    }


def get_insider_signal_map(
    db_path: Path,
    symbols: list[str],
    *,
    days: int = 90,
) -> dict[str, dict[str, Any]]:
    """Retourne un résumé synthétique (achats/ventes marché ouvert sur N jours) par symbole (0 crédit)."""
    clean_inputs = {_norm_sym(s) for s in symbols if _norm_sym(s)}
    if not clean_inputs:
        return {}
    init_warehouse(db_path)
    since_iso = (datetime.date.today() - datetime.timedelta(days=max(7, days))).isoformat()

    with _connect(db_path) as conn:
        alias_to_syms = _collect_symbol_aliases(conn, clean_inputs)
        all_aliases = sorted(alias_to_syms)
        if not all_aliases:
            return {}
        rows: list[sqlite3.Row] = []
        for idx in range(0, len(all_aliases), 400):
            chunk = all_aliases[idx : idx + 400]
            ph = ",".join("?" for _ in chunk)
            rows.extend(
                conn.execute(
                    f"""
                    SELECT symbol, action, transaction_code, owner_name, amount, transaction_date
                    FROM finance_insider_transactions
                    WHERE UPPER(symbol) IN ({ph}) AND transaction_date >= ?
                    """,
                    [*chunk, since_iso],
                ).fetchall()
            )

    acc: dict[str, dict[str, Any]] = {}
    for r in rows:
        tx_code = str(r["transaction_code"] or "").upper()
        act = str(r["action"] or "other")
        if tx_code not in {"P", "S"} and act not in {"buy", "sell"}:
            continue
        sym_key = _norm_sym(r["symbol"])
        targets = alias_to_syms.get(sym_key) or set()
        amt = _num(r["amount"]) or 0.0
        owner = str(r["owner_name"] or "").lower()
        for t in targets:
            bucket = acc.setdefault(
                t,
                {"buy_count": 0, "sell_count": 0, "buy_volume": 0.0, "sell_volume": 0.0, "buyers": set(), "last_date": ""},
            )
            if str(r["transaction_date"]) > bucket["last_date"]:
                bucket["last_date"] = str(r["transaction_date"])
            if act == "buy":
                bucket["buy_count"] += 1
                bucket["buy_volume"] += amt
                if owner:
                    bucket["buyers"].add(owner)
            elif act == "sell":
                bucket["sell_count"] += 1
                bucket["sell_volume"] += amt

    out: dict[str, dict[str, Any]] = {}
    for sym, b in acc.items():
        buyers_n = len(b["buyers"])
        out[sym] = {
            "buy_count": b["buy_count"],
            "sell_count": b["sell_count"],
            "buy_volume": round(b["buy_volume"], 2),
            "sell_volume": round(b["sell_volume"], 2),
            "net_volume": round(b["buy_volume"] - b["sell_volume"], 2),
            "distinct_buyers": buyers_n,
            "is_cluster_buy": buyers_n >= 2 and b["buy_volume"] > 0,
            "last_date": b["last_date"],
        }
    return out
