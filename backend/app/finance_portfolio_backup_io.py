"""Export & Réimportation JSON complets des portefeuilles utilisateur (100 % local, actif hors-ligne).

Module Sprout isolé par `user_id` sur `finance_warehouse.db` :
- `export_user_portfolios_json` : sérialise 100 % des poches et positions de l'utilisateur
  (espèces, notes, PRU, date d'achat, prix manuel, rendement dividende manuel, notes de ligne).
- `import_user_portfolios_json` : restaure ou fusionne idempotemment un export natif
  `clair-portefeuilles-*.json` OU un snapshot serveur `data/finance_backups/latest.json`.
"""

from __future__ import annotations

import datetime
import math
from pathlib import Path
from typing import Any

from .finance_portfolio import (
    _clean_account_type,
    _clean_asset_type,
    add_portfolio_holding,
    create_user_portfolio,
    list_user_portfolios,
    update_portfolio_holding,
    update_user_portfolio,
)
from .finance_warehouse import _connect, init_warehouse

MAX_IMPORT_PORTFOLIOS = 50
MAX_IMPORT_HOLDINGS_TOTAL = 500


def _now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat()


def _finite_opt(value: Any, *, min_val: float | None = None) -> float | None:
    if value is None or isinstance(value, bool) or value == "":
        return None
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(parsed):
        return None
    if min_val is not None and parsed < min_val:
        return None
    return parsed


def export_user_portfolios_json(
    db_path: Path,
    user_id: str,
    *,
    portfolio_id: str = "all",
) -> dict[str, Any]:
    """Exporte en JSON structuré toutes les poches (ou une poche précise) de `user_id`."""
    init_warehouse(db_path)
    clean_pid = (portfolio_id or "all").strip()
    all_pockets = list_user_portfolios(db_path, user_id)

    if clean_pid and clean_pid != "all":
        selected = [p for p in all_pockets if p["id"] == clean_pid]
        if not selected:
            raise KeyError("Poche de portefeuille introuvable.")
    else:
        selected = all_pockets

    pocket_ids = [p["id"] for p in selected]
    holdings_by_pid: dict[str, list[dict[str, Any]]] = {pid: [] for pid in pocket_ids}

    if pocket_ids:
        placeholders = ", ".join("?" for _ in pocket_ids)
        with _connect(db_path) as conn:
            rows = conn.execute(
                f"""
                SELECT id, portfolio_id, symbol, eod_ticker, isin, name, asset_type,
                       quantity, avg_cost, cost_currency, purchase_date,
                       manual_price, manual_dividend_yield_pct, note, created_at, updated_at
                FROM finance_user_portfolio_holdings
                WHERE user_id = ? AND portfolio_id IN ({placeholders})
                ORDER BY created_at ASC, id ASC
                """,
                [user_id, *pocket_ids],
            ).fetchall()
        for r in rows:
            pid = str(r["portfolio_id"])
            holdings_by_pid.setdefault(pid, []).append(
                {
                    "symbol": str(r["symbol"] or ""),
                    "eod_ticker": str(r["eod_ticker"] or ""),
                    "isin": str(r["isin"] or ""),
                    "name": str(r["name"] or ""),
                    "asset_type": str(r["asset_type"] or "stock"),
                    "quantity": float(r["quantity"] or 0.0),
                    "avg_cost": float(r["avg_cost"]) if r["avg_cost"] is not None else None,
                    "cost_currency": str(r["cost_currency"] or "EUR"),
                    "purchase_date": str(r["purchase_date"]) if r["purchase_date"] else None,
                    "manual_price": float(r["manual_price"]) if r["manual_price"] is not None else None,
                    "manual_dividend_yield_pct": (
                        float(r["manual_dividend_yield_pct"])
                        if r["manual_dividend_yield_pct"] is not None
                        else None
                    ),
                    "note": str(r["note"] or ""),
                    "created_at": r["created_at"],
                    "updated_at": r["updated_at"],
                }
            )

    exported_portfolios = [
        {
            "id": p["id"],
            "name": p["name"],
            "account_type": p["account_type"],
            "currency": p["currency"],
            "cash_balance": p["cash_balance"],
            "notes": p["notes"],
            "position": p["position"],
            "created_at": p["created_at"],
            "updated_at": p["updated_at"],
            "holdings": holdings_by_pid.get(p["id"], []),
        }
        for p in selected
    ]

    return {
        "schema_version": 1,
        "app": "clair",
        "exported_at": _now_iso(),
        "scope": "single" if (clean_pid and clean_pid != "all") else "all",
        "counts": {
            "portfolios": len(exported_portfolios),
            "holdings": sum(len(p["holdings"]) for p in exported_portfolios),
        },
        "portfolios": exported_portfolios,
    }


def normalize_portfolio_import_payload(raw_payload: Any) -> list[dict[str, Any]]:
    """Normalise un export natif (`portfolios: [...]`) ou un backup serveur (`tables.finance_user_*`)."""
    raw_portfolios: list[dict[str, Any]] = []

    if isinstance(raw_payload, dict) and isinstance(raw_payload.get("portfolios"), list):
        raw_portfolios = [p for p in raw_payload["portfolios"] if isinstance(p, dict)]
    elif isinstance(raw_payload, dict) and isinstance(raw_payload.get("tables"), dict):
        tables = raw_payload["tables"]
        p_rows = tables.get("finance_user_portfolios")
        h_rows = tables.get("finance_user_portfolio_holdings")
        if not isinstance(p_rows, list):
            raise ValueError("Ce fichier de sauvegarde ne contient aucune table de portefeuilles.")
        by_pid: dict[str, list[dict[str, Any]]] = {}
        if isinstance(h_rows, list):
            for h in h_rows:
                if isinstance(h, dict) and h.get("portfolio_id"):
                    by_pid.setdefault(str(h["portfolio_id"]), []).append(h)
        for p in p_rows:
            if not isinstance(p, dict):
                continue
            pid = str(p.get("id") or "")
            raw_portfolios.append({**p, "holdings": by_pid.get(pid, [])})
    elif isinstance(raw_payload, list):
        raw_portfolios = [p for p in raw_payload if isinstance(p, dict)]
    else:
        raise ValueError("Format JSON de portefeuille non reconnu.")

    if not raw_portfolios:
        raise ValueError("Aucun portefeuille valide trouvé dans ce fichier JSON.")
    if len(raw_portfolios) > MAX_IMPORT_PORTFOLIOS:
        raise ValueError(f"Maximum {MAX_IMPORT_PORTFOLIOS} portefeuilles par import JSON.")

    normalized: list[dict[str, Any]] = []
    total_holdings = 0

    for idx, p in enumerate(raw_portfolios, start=1):
        name = str(p.get("name") or "").strip()[:80]
        if not name:
            name = f"Portefeuille {idx}"
        account_type = _clean_account_type(p.get("account_type"))
        currency = str(p.get("currency") or "EUR").strip().upper()[:8] or "EUR"
        cash_balance = _finite_opt(p.get("cash_balance"), min_val=0.0)
        notes = str(p.get("notes") or "").strip()[:500]

        raw_holdings = p.get("holdings")
        clean_holdings: list[dict[str, Any]] = []
        if isinstance(raw_holdings, list):
            for h in raw_holdings:
                if not isinstance(h, dict):
                    continue
                qty = _finite_opt(h.get("quantity"), min_val=0.0)
                if qty is None or qty <= 0:
                    continue
                sym = str(h.get("eod_ticker") or h.get("symbol") or "").strip()[:40]
                isin = str(h.get("isin") or "").strip().upper()[:24]
                h_name = str(h.get("name") or "").strip()[:120]
                if not sym and not isin and not h_name:
                    continue
                total_holdings += 1
                if total_holdings > MAX_IMPORT_HOLDINGS_TOTAL:
                    raise ValueError(f"Maximum {MAX_IMPORT_HOLDINGS_TOTAL} positions totales par import JSON.")
                clean_holdings.append(
                    {
                        "symbol": sym or h_name[:24],
                        "isin": isin,
                        "name": h_name or sym or isin,
                        "asset_type": _clean_asset_type(h.get("asset_type"), sym),
                        "quantity": qty,
                        "avg_cost": _finite_opt(h.get("avg_cost"), min_val=0.0),
                        "cost_currency": str(h.get("cost_currency") or currency or "EUR").strip().upper()[:8] or "EUR",
                        "purchase_date": (str(h.get("purchase_date")).strip()[:32] if h.get("purchase_date") else None),
                        "manual_price": _finite_opt(h.get("manual_price"), min_val=0.0),
                        "manual_dividend_yield_pct": _finite_opt(h.get("manual_dividend_yield_pct"), min_val=0.0),
                        "note": str(h.get("note") or "").strip()[:300],
                    }
                )

        normalized.append(
            {
                "name": name,
                "account_type": account_type,
                "currency": currency,
                "cash_balance": cash_balance if cash_balance is not None else 0.0,
                "notes": notes,
                "holdings": clean_holdings,
            }
        )

    return normalized


def import_user_portfolios_json(
    db_path: Path,
    user_id: str,
    raw_payload: Any,
    *,
    mode: str = "merge",
) -> dict[str, Any]:
    """Importe ou restaure des portefeuilles complets depuis un JSON validé (`merge` ou `replace`)."""
    if mode not in {"merge", "replace"}:
        raise ValueError("Mode d'import invalide (attendu : merge ou replace).")

    pockets_in = normalize_portfolio_import_payload(raw_payload)
    init_warehouse(db_path)

    if mode == "replace":
        with _connect(db_path) as conn:
            conn.execute("DELETE FROM finance_user_portfolio_holdings WHERE user_id = ?", (user_id,))
            conn.execute("DELETE FROM finance_user_portfolios WHERE user_id = ?", (user_id,))
            conn.commit()

    existing_pockets = list_user_portfolios(db_path, user_id)
    existing_by_sig: dict[tuple[str, str], dict[str, Any]] = {
        (p["name"].strip().casefold(), str(p["account_type"]).strip().lower()): p
        for p in existing_pockets
    }

    portfolios_created = 0
    portfolios_updated = 0
    holdings_created = 0
    holdings_updated = 0
    first_portfolio_id = ""

    for p_in in pockets_in:
        sig = (p_in["name"].strip().casefold(), p_in["account_type"])
        existing = existing_by_sig.get(sig) if mode == "merge" else None

        if existing is not None:
            pid = str(existing["id"])
            update_user_portfolio(
                db_path,
                user_id,
                pid,
                name=p_in["name"],
                account_type=p_in["account_type"],
                currency=p_in["currency"],
                cash_balance=p_in["cash_balance"],
                notes=p_in["notes"],
            )
            portfolios_updated += 1
        else:
            created = create_user_portfolio(
                db_path,
                user_id,
                name=p_in["name"],
                account_type=p_in["account_type"],
                currency=p_in["currency"],
                cash_balance=p_in["cash_balance"],
                notes=p_in["notes"],
            )
            pid = str(created["id"])
            existing_by_sig[sig] = created
            portfolios_created += 1

        if not first_portfolio_id:
            first_portfolio_id = pid

        existing_holdings_map: dict[str, str] = {}
        if mode == "merge":
            with _connect(db_path) as conn:
                h_rows = conn.execute(
                    """
                    SELECT id, symbol, eod_ticker, isin
                    FROM finance_user_portfolio_holdings
                    WHERE user_id = ? AND portfolio_id = ?
                    """,
                    (user_id, pid),
                ).fetchall()
            for hr in h_rows:
                hid = str(hr["id"])
                for col in ("isin", "eod_ticker", "symbol"):
                    v = str(hr[col] or "").strip().upper()
                    if v:
                        existing_holdings_map[v] = hid

        for h in p_in["holdings"]:
            matched_hid: str | None = None
            if mode == "merge":
                for cand in (h["isin"].upper(), h["symbol"].upper()):
                    if cand and cand in existing_holdings_map:
                        matched_hid = existing_holdings_map[cand]
                        break

            if matched_hid is not None:
                update_portfolio_holding(
                    db_path,
                    user_id,
                    matched_hid,
                    symbol=h["symbol"],
                    isin=h["isin"],
                    name=h["name"],
                    asset_type=h["asset_type"],
                    quantity=h["quantity"],
                    avg_cost=h["avg_cost"],
                    cost_currency=h["cost_currency"],
                    purchase_date=h["purchase_date"],
                    manual_price=h["manual_price"],
                    manual_dividend_yield_pct=h["manual_dividend_yield_pct"],
                    note=h["note"],
                )
                holdings_updated += 1
            else:
                created_h = add_portfolio_holding(
                    db_path,
                    user_id,
                    pid,
                    symbol=h["symbol"],
                    isin=h["isin"],
                    name=h["name"],
                    asset_type=h["asset_type"],
                    quantity=h["quantity"],
                    avg_cost=h["avg_cost"],
                    cost_currency=h["cost_currency"],
                    purchase_date=h["purchase_date"],
                    manual_price=h["manual_price"],
                    manual_dividend_yield_pct=h["manual_dividend_yield_pct"],
                    note=h["note"],
                )
                new_hid = str(created_h["id"])
                for col in ("isin", "eod_ticker", "symbol"):
                    v = str(created_h.get(col) or "").strip().upper()
                    if v:
                        existing_holdings_map[v] = new_hid
                holdings_created += 1

    return {
        "mode": mode,
        "portfolios_created": portfolios_created,
        "portfolios_updated": portfolios_updated,
        "holdings_created": holdings_created,
        "holdings_updated": holdings_updated,
        "first_portfolio_id": first_portfolio_id,
    }
