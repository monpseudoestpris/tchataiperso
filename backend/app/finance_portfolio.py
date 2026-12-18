"""Gestion de Portefeuille Multi-Poches (AV, PEA, CTO, PER…), valorisation EUR, dividendes & ratios/PER.

Module Sprout isolé par `user_id` sur `finance_warehouse.db` :
- CRUD complet des poches (`finance_user_portfolios`) et positions (`finance_user_portfolio_holdings`).
- Résolution automatique des actions, ETFs et fonds par nom, ticker ou ISIN depuis l'entrepôt local.
- Calcul complet : cours & valorisation EUR (y compris GBX/GBp), plus-values latentes, courbe d'évolution
  historique reconstituée, dividendes & calendrier mensuel Jan→Déc, ratios de valorisation + PER harmonique pondéré.
"""

from __future__ import annotations

import datetime
import json
import math
import uuid
from pathlib import Path
from typing import Any

from .finance_screener_metrics import convert_amount_to_eur, load_fx_to_eur_map
from .finance_warehouse import (
    _connect,
    get_instrument_meta,
    get_snapshot,
    get_stored_eod_bars,
    init_warehouse,
    lookup_exchange_symbol,
    resolve_canonical_symbol,
)

ACCOUNT_TYPES: tuple[str, ...] = ("pea", "cto", "assurance_vie", "per", "pee", "compte_bancaire", "autre")
ASSET_TYPES: tuple[str, ...] = ("stock", "etf", "fund", "other")
_RANGE_DAYS: dict[str, int] = {
    "1m": 32,
    "3m": 95,
    "6m": 185,
    "1y": 366,
    "3y": 1096,
    "5y": 1826,
}


def _now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat()


def _num(val: Any) -> float | None:
    if isinstance(val, bool) or val is None:
        return None
    try:
        parsed = float(val)
    except (TypeError, ValueError):
        return None
    return parsed if math.isfinite(parsed) else None


def _round_opt(val: float | None, digits: int = 2) -> float | None:
    if val is None or not math.isfinite(val):
        return None
    return round(val, digits)


def _clean_account_type(raw: str | None) -> str:
    val = str(raw or "cto").strip().lower()
    return val if val in ACCOUNT_TYPES else "autre"


def _clean_asset_type(raw: str | None, symbol: str = "") -> str:
    val = str(raw or "").strip().lower()
    if val in ASSET_TYPES:
        return val
    sym_up = symbol.upper()
    if sym_up.endswith(".EUFUND"):
        return "fund"
    if "etf" in val:
        return "etf"
    if "fund" in val or "opcvm" in val or "sicav" in val:
        return "fund"
    return "stock"


# ---------------------------------------------------------------------------
# CRUD Poches (Portefeuilles)
# ---------------------------------------------------------------------------


def list_user_portfolios(db_path: Path, user_id: str) -> list[dict[str, Any]]:
    init_warehouse(db_path)
    with _connect(db_path) as conn:
        rows = conn.execute(
            """
            SELECT p.*,
                   (SELECT COUNT(*) FROM finance_user_portfolio_holdings h
                    WHERE h.portfolio_id = p.id AND h.user_id = p.user_id) AS holdings_count
            FROM finance_user_portfolios p
            WHERE p.user_id = ?
            ORDER BY p.position ASC, p.created_at ASC
            """,
            (user_id,),
        ).fetchall()
    return [
        {
            "id": str(r["id"]),
            "name": str(r["name"]),
            "account_type": str(r["account_type"] or "cto"),
            "currency": str(r["currency"] or "EUR"),
            "cash_balance": float(r["cash_balance"] or 0.0),
            "notes": str(r["notes"] or ""),
            "position": int(r["position"] or 0),
            "holdings_count": int(r["holdings_count"] or 0),
            "created_at": r["created_at"],
            "updated_at": r["updated_at"],
        }
        for r in rows
    ]


def create_user_portfolio(
    db_path: Path,
    user_id: str,
    *,
    name: str,
    account_type: str = "cto",
    currency: str = "EUR",
    cash_balance: float = 0.0,
    notes: str = "",
) -> dict[str, Any]:
    init_warehouse(db_path)
    clean_name = name.strip()[:80]
    if not clean_name:
        raise ValueError("Le nom de la poche est obligatoire.")
    acct = _clean_account_type(account_type)
    curr = (currency or "EUR").strip().upper()[:8] or "EUR"
    cash = max(0.0, float(cash_balance or 0.0))
    now = _now_iso()
    pid = uuid.uuid4().hex
    with _connect(db_path) as conn:
        max_pos_row = conn.execute(
            "SELECT COALESCE(MAX(position), -1) AS m FROM finance_user_portfolios WHERE user_id = ?",
            (user_id,),
        ).fetchone()
        next_pos = int(max_pos_row["m"] if max_pos_row else -1) + 1
        conn.execute(
            """
            INSERT INTO finance_user_portfolios
                (id, user_id, name, account_type, currency, cash_balance, notes, position, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (pid, user_id, clean_name, acct, curr, cash, notes.strip()[:500], next_pos, now, now),
        )
        conn.commit()
    return {
        "id": pid,
        "name": clean_name,
        "account_type": acct,
        "currency": curr,
        "cash_balance": cash,
        "notes": notes.strip()[:500],
        "position": next_pos,
        "holdings_count": 0,
        "created_at": now,
        "updated_at": now,
    }


EXAMPLE_PEA_HOLDINGS: tuple[dict[str, Any], ...] = (
    {
        "symbol": "TTE.PA",
        "isin": "FR0000120271",
        "name": "TotalEnergies SE",
        "asset_type": "stock",
        "quantity": 25.0,
        "avg_cost": 58.50,
    },
    {
        "symbol": "MC.PA",
        "isin": "FR0000121014",
        "name": "LVMH Moët Hennessy Louis Vuitton",
        "asset_type": "stock",
        "quantity": 3.0,
        "avg_cost": 640.00,
    },
    {
        "symbol": "AI.PA",
        "isin": "FR0000120073",
        "name": "Air Liquide SA",
        "asset_type": "stock",
        "quantity": 12.0,
        "avg_cost": 165.00,
    },
)


def seed_example_pea_portfolio(
    db_path: Path,
    user_id: str,
    *,
    only_if_first_time: bool = False,
) -> dict[str, Any] | None:
    """Crée une poche 'PEA Exemple' (TotalEnergies, LVMH, Air Liquide).

    En mode `only_if_first_time=True`, ne s'exécute qu'une seule fois par utilisateur
    (si aucun portefeuille n'existe encore et qu'aucun seed antérieur n'a été enregistré),
    afin qu'une suppression volontaire laisse bien le portefeuille vide.
    """
    from .finance_warehouse import get_snapshot, save_snapshot

    init_warehouse(db_path)
    seed_key = f"PORTFOLIO_SEED_{user_id}"
    existing = list_user_portfolios(db_path, user_id)
    if only_if_first_time:
        if existing:
            if get_snapshot(db_path, seed_key, "user_portfolio_seed") is None:
                save_snapshot(db_path, seed_key, "system", "user_portfolio_seed", "EUR", {"seeded": True})
            return None
        if get_snapshot(db_path, seed_key, "user_portfolio_seed") is not None:
            return None

    pocket = create_user_portfolio(
        db_path,
        user_id,
        name="PEA Exemple",
        account_type="pea",
        currency="EUR",
        cash_balance=500.0,
        notes="Portefeuille d'exemple — modifiable ou supprimable librement.",
    )
    created_holdings: list[dict[str, Any]] = []
    for item in EXAMPLE_PEA_HOLDINGS:
        created_holdings.append(
            add_portfolio_holding(
                db_path,
                user_id,
                pocket["id"],
                symbol=item["symbol"],
                isin=item["isin"],
                name=item["name"],
                asset_type=item["asset_type"],
                quantity=item["quantity"],
                avg_cost=item["avg_cost"],
                cost_currency="EUR",
            )
        )
    save_snapshot(db_path, seed_key, "system", "user_portfolio_seed", "EUR", {"seeded": True})
    pocket["holdings_count"] = len(created_holdings)
    return {"portfolio": pocket, "holdings": created_holdings}


def update_user_portfolio(
    db_path: Path,
    user_id: str,
    portfolio_id: str,
    *,
    name: str | None = None,
    account_type: str | None = None,
    currency: str | None = None,
    cash_balance: float | None = None,
    notes: str | None = None,
) -> dict[str, Any]:
    init_warehouse(db_path)
    with _connect(db_path) as conn:
        row = conn.execute(
            "SELECT * FROM finance_user_portfolios WHERE id = ? AND user_id = ?",
            (portfolio_id, user_id),
        ).fetchone()
        if not row:
            raise KeyError("Poche de portefeuille introuvable.")
        new_name = name.strip()[:80] if isinstance(name, str) and name.strip() else str(row["name"])
        new_acct = _clean_account_type(account_type) if account_type is not None else str(row["account_type"])
        new_curr = (currency or "").strip().upper()[:8] or str(row["currency"] or "EUR")
        new_cash = max(0.0, float(cash_balance)) if cash_balance is not None else float(row["cash_balance"] or 0.0)
        new_notes = notes.strip()[:500] if notes is not None else str(row["notes"] or "")
        now = _now_iso()
        conn.execute(
            """
            UPDATE finance_user_portfolios
            SET name = ?, account_type = ?, currency = ?, cash_balance = ?, notes = ?, updated_at = ?
            WHERE id = ? AND user_id = ?
            """,
            (new_name, new_acct, new_curr, new_cash, new_notes, now, portfolio_id, user_id),
        )
        conn.commit()
        cnt = conn.execute(
            "SELECT COUNT(*) AS c FROM finance_user_portfolio_holdings WHERE portfolio_id = ? AND user_id = ?",
            (portfolio_id, user_id),
        ).fetchone()
    return {
        "id": portfolio_id,
        "name": new_name,
        "account_type": new_acct,
        "currency": new_curr,
        "cash_balance": new_cash,
        "notes": new_notes,
        "position": int(row["position"] or 0),
        "holdings_count": int(cnt["c"] if cnt else 0),
        "created_at": row["created_at"],
        "updated_at": now,
    }


def delete_user_portfolio(db_path: Path, user_id: str, portfolio_id: str) -> None:
    init_warehouse(db_path)
    with _connect(db_path) as conn:
        cur = conn.execute(
            "DELETE FROM finance_user_portfolios WHERE id = ? AND user_id = ?",
            (portfolio_id, user_id),
        )
        if cur.rowcount == 0:
            raise KeyError("Poche de portefeuille introuvable.")
        conn.execute(
            "DELETE FROM finance_user_portfolio_holdings WHERE portfolio_id = ? AND user_id = ?",
            (portfolio_id, user_id),
        )
        conn.commit()


# ---------------------------------------------------------------------------
# CRUD Positions (Actions, ETFs, Fonds / ISIN)
# ---------------------------------------------------------------------------


def _resolve_holding_identity(
    db_path: Path,
    *,
    symbol: str,
    isin: str = "",
    name: str = "",
    asset_type: str = "",
    cost_currency: str = "",
) -> dict[str, str]:
    """Résout un ticker ou ISIN dans l'entrepôt local (actions, ETFs, fonds EUFUND)."""
    raw_sym = symbol.strip().upper()
    raw_isin = isin.strip().upper()
    lookup_target = raw_isin or raw_sym

    exch_match = lookup_exchange_symbol(db_path, lookup_target) if lookup_target else None
    if not exch_match and raw_sym and raw_sym != lookup_target:
        exch_match = lookup_exchange_symbol(db_path, raw_sym)

    canonical = ""
    eod_ticker = ""
    yahoo_sym = ""
    resolved_isin = raw_isin
    resolved_name = name.strip()
    resolved_type = asset_type.strip().lower()
    resolved_curr = cost_currency.strip().upper()

    if exch_match:
        eod_ticker = str(exch_match.get("eod_ticker") or "").upper()
        canonical = eod_ticker or str(exch_match.get("symbol") or "").upper()
        resolved_isin = resolved_isin or str(exch_match.get("isin") or "").upper()
        resolved_name = resolved_name or str(exch_match.get("name") or "")
        resolved_curr = resolved_curr or str(exch_match.get("currency") or "")
        if not resolved_type:
            resolved_type = _clean_asset_type(str(exch_match.get("type") or ""), canonical)
    elif raw_sym:
        canonical = resolve_canonical_symbol(db_path, raw_sym)
        eod_ticker = canonical
    elif raw_isin:
        canonical = f"{raw_isin}.EUFUND"
        eod_ticker = canonical
        if not resolved_type:
            resolved_type = "fund"

    meta = get_instrument_meta(db_path, canonical) if canonical else None
    if meta:
        eod_ticker = eod_ticker or str(meta.get("eod_ticker") or canonical).upper()
        yahoo_sym = str(meta.get("yahoo_symbol") or "").upper()
        resolved_isin = resolved_isin or str(meta.get("isin") or "").upper()
        resolved_name = resolved_name or str(meta.get("short_name") or meta.get("long_name") or "")
        resolved_curr = resolved_curr or str(meta.get("currency") or "")

    if not yahoo_sym and canonical:
        yahoo_sym = canonical[:-3] if canonical.endswith(".US") else canonical
    if not resolved_name:
        resolved_name = canonical or resolved_isin or "Position"
    if not resolved_curr:
        resolved_curr = "EUR"

    return {
        "symbol": canonical or raw_isin or resolved_name[:24].upper(),
        "eod_ticker": eod_ticker,
        "yahoo_symbol": yahoo_sym,
        "isin": resolved_isin,
        "name": resolved_name[:120],
        "asset_type": _clean_asset_type(resolved_type, canonical),
        "cost_currency": resolved_curr[:8],
    }


def add_portfolio_holding(
    db_path: Path,
    user_id: str,
    portfolio_id: str,
    *,
    symbol: str = "",
    isin: str = "",
    name: str = "",
    asset_type: str = "",
    quantity: float = 0.0,
    avg_cost: float | None = None,
    cost_currency: str = "",
    purchase_date: str | None = None,
    manual_price: float | None = None,
    manual_dividend_yield_pct: float | None = None,
    note: str = "",
) -> dict[str, Any]:
    init_warehouse(db_path)
    if not (symbol.strip() or isin.strip() or name.strip()):
        raise ValueError("Renseignez au moins un ticker, un ISIN ou un nom d'actif.")
    qty = float(quantity)
    if not math.isfinite(qty) or qty < 0:
        raise ValueError("La quantité doit être un nombre positif.")

    with _connect(db_path) as conn:
        owner = conn.execute(
            "SELECT id, currency FROM finance_user_portfolios WHERE id = ? AND user_id = ?",
            (portfolio_id, user_id),
        ).fetchone()
        if not owner:
            raise KeyError("Poche de portefeuille introuvable.")

        ident = _resolve_holding_identity(
            db_path,
            symbol=symbol,
            isin=isin,
            name=name,
            asset_type=asset_type,
            cost_currency=cost_currency or str(owner["currency"] or "EUR"),
        )
        max_pos_row = conn.execute(
            "SELECT COALESCE(MAX(position), -1) AS m FROM finance_user_portfolio_holdings WHERE portfolio_id = ? AND user_id = ?",
            (portfolio_id, user_id),
        ).fetchone()
        next_pos = int(max_pos_row["m"] if max_pos_row else -1) + 1
        hid = uuid.uuid4().hex
        now = _now_iso()
        p_date = str(purchase_date or "").strip()[:10] or None
        conn.execute(
            """
            INSERT INTO finance_user_portfolio_holdings (
                id, user_id, portfolio_id, symbol, eod_ticker, yahoo_symbol, isin, name,
                asset_type, quantity, avg_cost, cost_currency, purchase_date,
                manual_price, manual_dividend_yield_pct, note, position, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                hid,
                user_id,
                portfolio_id,
                ident["symbol"],
                ident["eod_ticker"],
                ident["yahoo_symbol"],
                ident["isin"],
                ident["name"],
                ident["asset_type"],
                qty,
                _num(avg_cost),
                ident["cost_currency"],
                p_date,
                _num(manual_price),
                _num(manual_dividend_yield_pct),
                note.strip()[:300],
                next_pos,
                now,
                now,
            ),
        )
        conn.commit()
    return {
        "id": hid,
        "portfolio_id": portfolio_id,
        **ident,
        "quantity": qty,
        "avg_cost": _num(avg_cost),
        "purchase_date": p_date,
        "manual_price": _num(manual_price),
        "manual_dividend_yield_pct": _num(manual_dividend_yield_pct),
        "note": note.strip()[:300],
        "position": next_pos,
        "created_at": now,
        "updated_at": now,
    }


def update_portfolio_holding(
    db_path: Path,
    user_id: str,
    holding_id: str,
    **updates: Any,
) -> dict[str, Any]:
    init_warehouse(db_path)
    with _connect(db_path) as conn:
        row = conn.execute(
            "SELECT * FROM finance_user_portfolio_holdings WHERE id = ? AND user_id = ?",
            (holding_id, user_id),
        ).fetchone()
        if not row:
            raise KeyError("Position introuvable.")
        qty = float(updates["quantity"]) if updates.get("quantity") is not None else float(row["quantity"])
        if not math.isfinite(qty) or qty < 0:
            raise ValueError("La quantité doit être positive.")
        new_name = (
            str(updates["name"]).strip()[:120]
            if isinstance(updates.get("name"), str) and updates["name"].strip()
            else str(row["name"])
        )
        new_isin = (
            str(updates["isin"]).strip().upper()[:24]
            if updates.get("isin") is not None
            else str(row["isin"] or "")
        )
        new_type = (
            _clean_asset_type(str(updates["asset_type"]), str(row["symbol"]))
            if updates.get("asset_type") is not None
            else str(row["asset_type"])
        )
        new_cost = _num(updates["avg_cost"]) if "avg_cost" in updates else _num(row["avg_cost"])
        new_curr = (
            str(updates["cost_currency"]).strip().upper()[:8]
            if isinstance(updates.get("cost_currency"), str) and updates["cost_currency"].strip()
            else str(row["cost_currency"] or "EUR")
        )
        new_pdate = (
            (str(updates["purchase_date"]).strip()[:10] or None)
            if "purchase_date" in updates
            else row["purchase_date"]
        )
        new_mprice = _num(updates["manual_price"]) if "manual_price" in updates else _num(row["manual_price"])
        new_mdiv = (
            _num(updates["manual_dividend_yield_pct"])
            if "manual_dividend_yield_pct" in updates
            else _num(row["manual_dividend_yield_pct"])
        )
        new_port_id = str(row["portfolio_id"])
        if isinstance(updates.get("portfolio_id"), str) and updates["portfolio_id"].strip():
            cand_pid = updates["portfolio_id"].strip()
            if cand_pid != new_port_id:
                target_ok = conn.execute(
                    "SELECT id FROM finance_user_portfolios WHERE id = ? AND user_id = ?",
                    (cand_pid, user_id),
                ).fetchone()
                if not target_ok:
                    raise KeyError("Poche de destination introuvable.")
                new_port_id = cand_pid
        new_symbol = str(row["symbol"])
        new_eod = str(row["eod_ticker"] or "")
        new_yahoo = str(row["yahoo_symbol"] or "")
        if isinstance(updates.get("symbol"), str) and updates["symbol"].strip():
            cand_sym = updates["symbol"].strip().upper()[:40]
            if cand_sym != new_symbol:
                new_symbol = cand_sym
                new_eod = cand_sym
                new_yahoo = cand_sym[:-3] if cand_sym.endswith(".US") else cand_sym
        new_note = str(updates["note"]).strip()[:300] if updates.get("note") is not None else str(row["note"] or "")
        now = _now_iso()
        conn.execute(
            """
            UPDATE finance_user_portfolio_holdings
            SET portfolio_id = ?, symbol = ?, eod_ticker = ?, yahoo_symbol = ?,
                name = ?, isin = ?, asset_type = ?, quantity = ?, avg_cost = ?, cost_currency = ?,
                purchase_date = ?, manual_price = ?, manual_dividend_yield_pct = ?, note = ?, updated_at = ?
            WHERE id = ? AND user_id = ?
            """,
            (
                new_port_id,
                new_symbol,
                new_eod,
                new_yahoo,
                new_name,
                new_isin,
                new_type,
                qty,
                new_cost,
                new_curr,
                new_pdate,
                new_mprice,
                new_mdiv,
                new_note,
                now,
                holding_id,
                user_id,
            ),
        )
        conn.commit()
    return {
        "id": holding_id,
        "portfolio_id": new_port_id,
        "symbol": new_symbol,
        "eod_ticker": new_eod,
        "yahoo_symbol": new_yahoo,
        "isin": new_isin,
        "name": new_name,
        "asset_type": new_type,
        "quantity": qty,
        "avg_cost": new_cost,
        "cost_currency": new_curr,
        "purchase_date": new_pdate,
        "manual_price": new_mprice,
        "manual_dividend_yield_pct": new_mdiv,
        "note": new_note,
        "updated_at": now,
    }


def delete_portfolio_holding(db_path: Path, user_id: str, holding_id: str) -> None:
    init_warehouse(db_path)
    with _connect(db_path) as conn:
        cur = conn.execute(
            "DELETE FROM finance_user_portfolio_holdings WHERE id = ? AND user_id = ?",
            (holding_id, user_id),
        )
        if cur.rowcount == 0:
            raise KeyError("Position introuvable.")
        conn.commit()


# ---------------------------------------------------------------------------
# Calcul du Snapshot Portefeuille (Cours, Évolution, Dividendes, Ratios/PER)
# ---------------------------------------------------------------------------


def _compute_bar_returns(bars: list[dict[str, Any]]) -> dict[str, float | None]:
    if len(bars) < 2:
        return {"1d": None, "1m": None, "3m": None, "6m": None, "ytd": None, "1y": None}
    closes = [(_num(b.get("adjusted_close")) or _num(b.get("close"))) for b in bars]
    dates = [str(b.get("date") or "")[:10] for b in bars]
    last_p = closes[-1]
    if not last_p or last_p <= 0:
        return {"1d": None, "1m": None, "3m": None, "6m": None, "ytd": None, "1y": None}

    def _ret_back(offset: int) -> float | None:
        idx = len(closes) - 1 - offset
        if idx < 0:
            return None
        prev = closes[idx]
        if prev and prev > 0:
            return round(((last_p / prev) - 1.0) * 100.0, 2)
        return None

    ytd_ret: float | None = None
    cur_yr = dates[-1][:4]
    for i, d_str in enumerate(dates):
        if d_str[:4] == cur_yr and closes[i] and closes[i] > 0:
            base_idx = max(0, i - 1)
            base_p = closes[base_idx]
            if base_p and base_p > 0:
                ytd_ret = round(((last_p / base_p) - 1.0) * 100.0, 2)
            break

    return {
        "1d": _ret_back(1),
        "1m": _ret_back(21),
        "3m": _ret_back(63),
        "6m": _ret_back(126),
        "ytd": ytd_ret,
        "1y": _ret_back(252),
    }


def _estimate_monthly_dividends(
    annual_div_eur: float,
    div_snap_raw: list[dict[str, Any]] | None,
    payments_per_year: int | None,
) -> list[float]:
    """Répartit le dividende annuel estimé (EUR) sur les 12 mois de l'année (Jan=0 .. Déc=11)."""
    months = [0.0] * 12
    if annual_div_eur <= 0:
        return months

    # Utiliser la saisonnalité réelle de la dernière année complète en cache si disponible
    if isinstance(div_snap_raw, list) and div_snap_raw:
        by_yr: dict[int, list[float]] = {}
        for entry in div_snap_raw:
            if not isinstance(entry, dict):
                continue
            ds = str(entry.get("date") or "")[:10]
            val = _num(entry.get("value"))
            if len(ds) >= 7 and val and val > 0:
                try:
                    yr = int(ds[:4])
                    mo = int(ds[5:7])
                except ValueError:
                    continue
                if 1 <= mo <= 12:
                    arr = by_yr.setdefault(yr, [0.0] * 12)
                    arr[mo - 1] += val
        if by_yr:
            yrs = sorted(by_yr)
            chosen_yr = yrs[-1]
            if len(yrs) >= 2 and sum(by_yr[yrs[-1]]) < 0.7 * sum(by_yr[yrs[-2]]):
                chosen_yr = yrs[-2]
            weights = by_yr[chosen_yr]
            tot_w = sum(weights)
            if tot_w > 0:
                return [round(annual_div_eur * (w / tot_w), 2) for w in weights]

    # Repli selon la fréquence connue
    freq = payments_per_year or 4
    if freq >= 10:
        per = round(annual_div_eur / 12.0, 2)
        return [per] * 12
    if freq >= 3:
        per = round(annual_div_eur / 4.0, 2)
        for m in (2, 5, 8, 11):
            months[m] = per
        return months
    if freq == 2:
        per = round(annual_div_eur / 2.0, 2)
        months[4] = per
        months[10] = per
        return months
    months[4] = round(annual_div_eur, 2)
    return months


def _build_portfolio_history(
    holdings_series: list[tuple[float, float, list[dict[str, Any]]]],
    *,
    cash_eur: float,
    range_key: str,
) -> tuple[list[dict[str, Any]], dict[str, float | None]]:
    """Reconstitue la courbe de valorisation EUR du portefeuille et ses statistiques réalisées."""
    if not holdings_series:
        return [], {"volatility_pct": None, "sharpe": None, "max_drawdown_pct": None}

    days = _RANGE_DAYS.get(range_key, 366)
    cutoff = (datetime.date.today() - datetime.timedelta(days=days)).isoformat()

    all_dates_set: set[str] = set()
    price_maps: list[tuple[float, float, dict[str, float]]] = []
    for qty, fx_rate, bars in holdings_series:
        pmap: dict[str, float] = {}
        for b in bars:
            d_str = str(b.get("date") or "")[:10]
            px = _num(b.get("adjusted_close")) or _num(b.get("close"))
            if d_str >= cutoff and px and px > 0:
                pmap[d_str] = px
                all_dates_set.add(d_str)
        if pmap:
            price_maps.append((qty, fx_rate, pmap))

    if not all_dates_set or not price_maps:
        return [], {"volatility_pct": None, "sharpe": None, "max_drawdown_pct": None}

    sorted_dates = sorted(all_dates_set)
    last_known: list[float | None] = [None] * len(price_maps)
    # Initialiser avec la première valeur disponible de chaque série pour éviter les sauts initiaux
    for idx, (_, _, pmap) in enumerate(price_maps):
        first_d = min(pmap)
        last_known[idx] = pmap[first_d]

    raw_vals: list[tuple[str, float]] = []
    for d_str in sorted_dates:
        tot = cash_eur
        for idx, (qty, fx_rate, pmap) in enumerate(price_maps):
            if d_str in pmap:
                last_known[idx] = pmap[d_str]
            px = last_known[idx]
            if px is not None:
                tot += qty * px * fx_rate
        raw_vals.append((d_str, tot))

    if not raw_vals or raw_vals[0][1] <= 0:
        return [], {"volatility_pct": None, "sharpe": None, "max_drawdown_pct": None}

    base_val = raw_vals[0][1]
    # Sous-échantillonner à ~180 points max pour garder un payload JSON fluide
    step = max(1, len(raw_vals) // 180)
    sampled = raw_vals[::step]
    if sampled[-1][0] != raw_vals[-1][0]:
        sampled.append(raw_vals[-1])

    history = [
        {
            "date": d_str,
            "value_eur": round(val, 2),
            "return_pct": round(((val / base_val) - 1.0) * 100.0, 2),
        }
        for d_str, val in sampled
    ]

    # Statistiques réalisées sur la série journalière complète
    daily_rets: list[float] = []
    peak = raw_vals[0][1]
    max_dd = 0.0
    for i in range(1, len(raw_vals)):
        prev_v, cur_v = raw_vals[i - 1][1], raw_vals[i][1]
        if prev_v > 0 and cur_v > 0:
            daily_rets.append((cur_v / prev_v) - 1.0)
        if cur_v > peak:
            peak = cur_v
        if peak > 0:
            dd = (cur_v / peak - 1.0) * 100.0
            if dd < max_dd:
                max_dd = dd

    vol_pct: float | None = None
    sharpe: float | None = None
    if len(daily_rets) >= 15:
        mean_r = sum(daily_rets) / len(daily_rets)
        var_r = sum((r - mean_r) ** 2 for r in daily_rets) / max(1, len(daily_rets) - 1)
        std_d = math.sqrt(max(0.0, var_r))
        vol_ann = std_d * math.sqrt(252.0)
        vol_pct = round(vol_ann * 100.0, 2)
        if vol_ann > 1e-6:
            ret_ann = mean_r * 252.0
            sharpe = round((ret_ann - 0.03) / vol_ann, 2)

    return history, {
        "volatility_pct": vol_pct,
        "sharpe": sharpe,
        "max_drawdown_pct": round(max_dd, 2),
    }


def compute_portfolio_snapshot(
    db_path: Path,
    user_id: str,
    *,
    portfolio_id: str | None = None,
    range_key: str = "1y",
) -> dict[str, Any]:
    """Calcule la vue complète d'une poche ou du portefeuille consolidé (EUR)."""
    init_warehouse(db_path)
    portfolios = list_user_portfolios(db_path, user_id)
    port_by_id = {p["id"]: p for p in portfolios}

    if portfolio_id and portfolio_id != "all":
        if portfolio_id not in port_by_id:
            raise KeyError("Poche de portefeuille introuvable.")
        active_ports = [port_by_id[portfolio_id]]
    else:
        active_ports = portfolios

    fx_map = load_fx_to_eur_map(db_path)

    with _connect(db_path) as conn:
        all_h_rows = conn.execute(
            """
            SELECT * FROM finance_user_portfolio_holdings
            WHERE user_id = ?
            ORDER BY portfolio_id ASC, position ASC, created_at ASC
            """,
            (user_id,),
        ).fetchall()

        if portfolio_id and portfolio_id != "all":
            h_rows = [r for r in all_h_rows if str(r["portfolio_id"]) == portfolio_id]
        else:
            h_rows = list(all_h_rows)

        symbols = sorted({str(r["symbol"]).upper() for r in all_h_rows if r["symbol"]})
        snap_by_sym: dict[str, dict[str, Any]] = {}
        latest_bar_by_sym: dict[str, float] = {}
        if symbols:
            placeholders = ",".join("?" for _ in symbols)
            s_rows = conn.execute(
                f"SELECT * FROM finance_screener_snapshots WHERE symbol IN ({placeholders})",
                symbols,
            ).fetchall()
            for sr in s_rows:
                snap_by_sym[str(sr["symbol"]).upper()] = dict(sr)
            b_rows = conn.execute(
                f"""
                SELECT b.symbol, b.close
                FROM finance_eod_bars b
                INNER JOIN (
                    SELECT symbol, MAX(bar_date) AS max_d
                    FROM finance_eod_bars
                    WHERE symbol IN ({placeholders})
                    GROUP BY symbol
                ) m ON b.symbol = m.symbol AND b.bar_date = m.max_d
                """,
                symbols,
            ).fetchall()
            for br in b_rows:
                px_b = _num(br["close"])
                if px_b is not None and px_b > 0:
                    latest_bar_by_sym[str(br["symbol"]).upper()] = px_b

    # Valeur EUR de TOUTES les poches (toujours affichée dans la barre des poches même sur vue filtrée)
    all_pockets_val: dict[str, float] = {
        p["id"]: convert_amount_to_eur(p["cash_balance"], p["currency"], fx_map=fx_map) or 0.0
        for p in portfolios
    }
    for hr_all in all_h_rows:
        sym_a = str(hr_all["symbol"]).upper()
        pid_a = str(hr_all["portfolio_id"])
        qty_a = float(hr_all["quantity"] or 0.0)
        if qty_a <= 0:
            continue
        snap_a = snap_by_sym.get(sym_a) or {}
        manual_a = _num(hr_all["manual_price"])
        if manual_a is not None and manual_a > 0:
            px_a = manual_a
            curr_a = str(hr_all["cost_currency"] or snap_a.get("currency") or "EUR").upper()
        else:
            px_a = (
                latest_bar_by_sym.get(sym_a)
                or _num(snap_a.get("price"))
                or _num(hr_all["avg_cost"])
            )
            curr_a = str(snap_a.get("currency") or hr_all["cost_currency"] or "EUR").upper()
        if px_a is None:
            continue
        fx_a = convert_amount_to_eur(1.0, curr_a, is_per_share_price=True, fx_map=fx_map) or 1.0
        all_pockets_val[pid_a] = all_pockets_val.get(pid_a, 0.0) + round(qty_a * px_a * fx_a, 2)
    all_portfolios_total_eur = round(sum(all_pockets_val.values()), 2)

    cash_eur = 0.0
    for p in active_ports:
        c_eur = convert_amount_to_eur(p["cash_balance"], p["currency"], fx_map=fx_map) or 0.0
        cash_eur += c_eur

    enriched: list[dict[str, Any]] = []
    holdings_series: list[tuple[float, float, list[dict[str, Any]]]] = []
    monthly_calendar = [0.0] * 12

    total_invested_value_eur = 0.0
    total_cost_eur = 0.0
    total_cost_tracked_value_eur = 0.0
    total_annual_div_eur = 0.0
    total_day_change_eur = 0.0

    # Accumulateurs pour PER harmonique pondéré (actions avec PER > 0)
    pe_val_sum = 0.0
    pe_earnings_sum = 0.0

    by_portfolio_val: dict[str, float] = {p["id"]: convert_amount_to_eur(p["cash_balance"], p["currency"], fx_map=fx_map) or 0.0 for p in active_ports}
    by_asset_type: dict[str, float] = {}
    by_sector: dict[str, float] = {}
    by_currency: dict[str, float] = {}

    for hr in h_rows:
        sym = str(hr["symbol"]).upper()
        pid = str(hr["portfolio_id"])
        qty = float(hr["quantity"] or 0.0)
        snap = snap_by_sym.get(sym) or {}
        metrics_map: dict[str, Any] = {}
        scores_map: dict[str, Any] = {}
        if snap.get("metrics_json"):
            try:
                parsed = json.loads(str(snap["metrics_json"]))
                if isinstance(parsed, dict):
                    metrics_map = parsed
            except ValueError:
                pass
        if snap.get("scores_json"):
            try:
                parsed = json.loads(str(snap["scores_json"]))
                if isinstance(parsed, dict):
                    scores_map = parsed
            except ValueError:
                pass

        bars = get_stored_eod_bars(db_path, sym, limit=1300)
        bar_rets = _compute_bar_returns(bars)
        last_bar_px = (_num(bars[-1].get("close")) if bars else None)
        snap_px = _num(snap.get("price"))
        manual_px = _num(hr["manual_price"])
        if manual_px is not None and manual_px > 0:
            current_price = manual_px
            price_currency = str(hr["cost_currency"] or snap.get("currency") or "EUR").upper()
        else:
            current_price = last_bar_px or snap_px or _num(hr["avg_cost"])
            price_currency = str(snap.get("currency") or hr["cost_currency"] or "EUR").upper()
        fx_rate_unit = convert_amount_to_eur(1.0, price_currency, is_per_share_price=True, fx_map=fx_map) or 1.0
        value_eur = round(qty * current_price * fx_rate_unit, 2) if (current_price is not None and qty > 0) else 0.0

        if bars and qty > 0:
            holdings_series.append((qty, fx_rate_unit, bars))

        avg_cost = _num(hr["avg_cost"])
        cost_curr = str(hr["cost_currency"] or price_currency or "EUR").upper()
        cost_eur: float | None = None
        gain_eur: float | None = None
        gain_pct: float | None = None
        if avg_cost is not None and avg_cost > 0 and qty > 0:
            cost_fx = convert_amount_to_eur(1.0, cost_curr, is_per_share_price=True, fx_map=fx_map) or 1.0
            cost_eur = round(qty * avg_cost * cost_fx, 2)
            gain_eur = round(value_eur - cost_eur, 2)
            gain_pct = round(((value_eur / cost_eur) - 1.0) * 100.0, 2) if cost_eur > 0 else None
            total_cost_eur += cost_eur
            total_cost_tracked_value_eur += value_eur

        chg_1d = bar_rets["1d"] if bar_rets["1d"] is not None else _num(snap.get("change_1d_pct"))
        if chg_1d is not None and value_eur > 0:
            total_day_change_eur += value_eur * (chg_1d / (100.0 + chg_1d)) if (100.0 + chg_1d) > 0 else 0.0

        # Dividendes
        manual_div = _num(hr["manual_dividend_yield_pct"])
        div_yield = manual_div if manual_div is not None else _num(snap.get("dividend_yield_pct"))
        annual_div_eur = round(value_eur * (div_yield / 100.0), 2) if (div_yield and div_yield > 0 and value_eur > 0) else 0.0
        yoc_pct = round((annual_div_eur / cost_eur) * 100.0, 2) if (cost_eur and cost_eur > 0 and annual_div_eur > 0) else None
        total_annual_div_eur += annual_div_eur

        div_snap = get_snapshot(db_path, sym, "dividends", include_raw=True) if annual_div_eur > 0 else None
        div_raw = div_snap.get("raw") if (div_snap and isinstance(div_snap.get("raw"), list)) else None
        pay_per_yr = int(_num(metrics_map.get("div_payments_per_year")) or 0) or None
        if annual_div_eur > 0:
            row_months = _estimate_monthly_dividends(annual_div_eur, div_raw, pay_per_yr)
            for m_idx in range(12):
                monthly_calendar[m_idx] = round(monthly_calendar[m_idx] + row_months[m_idx], 2)

        # Ratios de valorisation & PER
        pe_ttm = _num(snap.get("pe_ttm"))
        asset_t = str(hr["asset_type"] or "stock")
        if asset_t == "stock" and pe_ttm is not None and pe_ttm > 0 and value_eur > 0:
            pe_val_sum += value_eur
            pe_earnings_sum += value_eur / pe_ttm

        total_invested_value_eur += value_eur
        by_portfolio_val[pid] = by_portfolio_val.get(pid, 0.0) + value_eur
        by_asset_type[asset_t] = by_asset_type.get(asset_t, 0.0) + value_eur
        sector_label = str(snap.get("sector") or ("Fonds / OPCVM" if asset_t == "fund" else "ETF" if asset_t == "etf" else "Non classé"))
        by_sector[sector_label] = by_sector.get(sector_label, 0.0) + value_eur
        by_currency[price_currency] = by_currency.get(price_currency, 0.0) + value_eur

        enriched.append(
            {
                "id": str(hr["id"]),
                "portfolio_id": pid,
                "portfolio_name": port_by_id.get(pid, {}).get("name", ""),
                "symbol": sym,
                "eod_ticker": str(hr["eod_ticker"] or sym),
                "yahoo_symbol": str(hr["yahoo_symbol"] or ""),
                "isin": str(hr["isin"] or ""),
                "name": str(hr["name"]),
                "asset_type": asset_t,
                "sector": sector_label,
                "quantity": qty,
                "avg_cost": avg_cost,
                "cost_currency": cost_curr,
                "purchase_date": hr["purchase_date"],
                "manual_price": manual_px,
                "manual_dividend_yield_pct": manual_div,
                "note": str(hr["note"] or ""),
                "price": _round_opt(current_price, 4),
                "currency": price_currency,
                "value_eur": value_eur,
                "cost_eur": cost_eur,
                "gain_eur": gain_eur,
                "gain_pct": gain_pct,
                "weight_pct": 0.0,  # calculé après le total
                "change_1d_pct": _round_opt(chg_1d, 2),
                "change_1m_pct": bar_rets["1m"] if bar_rets["1m"] is not None else _num(snap.get("change_1m_pct")),
                "change_3m_pct": bar_rets["3m"] if bar_rets["3m"] is not None else _num(snap.get("change_3m_pct")),
                "change_6m_pct": bar_rets["6m"],
                "change_ytd_pct": bar_rets["ytd"] if bar_rets["ytd"] is not None else _num(snap.get("change_ytd_pct")),
                "change_1y_pct": bar_rets["1y"] if bar_rets["1y"] is not None else _num(snap.get("change_1y_pct")),
                # Dividendes
                "dividend_yield_pct": _round_opt(div_yield, 2),
                "yield_on_cost_pct": yoc_pct,
                "annual_dividend_eur": annual_div_eur,
                "div_tier": _num(metrics_map.get("div_tier")),
                "div_consecutive_growth_years": _num(metrics_map.get("div_consecutive_growth_years")),
                "div_safety_score": _num(metrics_map.get("div_safety_score")),
                "div_payments_per_year": pay_per_yr,
                "div_ex_date": metrics_map.get("div_ex_date"),
                # Valorisation & PER (actions)
                "pe_ttm": _round_opt(pe_ttm, 2),
                "pe_forward": _round_opt(_num(snap.get("pe_forward")), 2),
                "pb_ratio": _round_opt(_num(snap.get("pb_ratio")), 2),
                "ev_ebitda": _round_opt(_num(snap.get("ev_ebitda")), 2),
                "ev_ebit": _round_opt(_num(metrics_map.get("ev_ebit")), 2),
                "fcf_yield_pct": _round_opt(_num(snap.get("fcf_yield_pct")), 2),
                "roic_pct": _round_opt(_num(snap.get("roic_pct")), 2),
                "roe_pct": _round_opt(_num(snap.get("roe_pct")), 2),
                "mos_intrinsic_pct": _round_opt(_num(snap.get("mos_intrinsic_pct")), 1),
                "iv_corrected": _round_opt(_num(metrics_map.get("iv_corrected")), 2),
                "uncle_stock_score": _round_opt(_num(scores_map.get("uncle_stock_score")), 1),
                "market_cap_eur": _num(metrics_map.get("market_cap_eur")),
            }
        )

    total_value_eur = round(total_invested_value_eur + cash_eur, 2)
    for item in enriched:
        item["weight_pct"] = round((item["value_eur"] / total_value_eur) * 100.0, 2) if total_value_eur > 0 else 0.0

    total_gain_eur = round(total_cost_tracked_value_eur - total_cost_eur, 2) if total_cost_eur > 0 else None
    total_gain_pct = round(((total_cost_tracked_value_eur / total_cost_eur) - 1.0) * 100.0, 2) if total_cost_eur > 0 else None
    portfolio_yield_pct = round((total_annual_div_eur / total_value_eur) * 100.0, 2) if total_value_eur > 0 else 0.0
    portfolio_yoc_pct = round((total_annual_div_eur / total_cost_eur) * 100.0, 2) if total_cost_eur > 0 else None
    weighted_pe = round(pe_val_sum / pe_earnings_sum, 2) if pe_earnings_sum > 0 else None

    history, risk_stats = _build_portfolio_history(holdings_series, cash_eur=cash_eur, range_key=range_key)

    def _to_breakdown(mapping: dict[str, float], label_fn: Any = None) -> list[dict[str, Any]]:
        denom = total_value_eur if total_value_eur > 0 else 1.0
        rows_b = [
            {
                "id": k,
                "label": label_fn(k) if label_fn else k,
                "value_eur": round(v, 2),
                "weight_pct": round((v / denom) * 100.0, 2),
            }
            for k, v in mapping.items()
            if v > 0
        ]
        rows_b.sort(key=lambda x: x["value_eur"], reverse=True)
        return rows_b

    if cash_eur > 0:
        by_asset_type["cash"] = cash_eur
        by_currency["EUR"] = by_currency.get("EUR", 0.0) + cash_eur

    from .finance_earnings_calendar import get_next_earnings_map

    holding_syms: list[str] = []
    for h in enriched:
        for fld in ("symbol", "eod_ticker", "yahoo_symbol"):
            val = str(h.get(fld) or "").strip()
            if val:
                holding_syms.append(val)
    next_earn_map = get_next_earnings_map(db_path, holding_syms) if holding_syms else {}
    for h in enriched:
        cands = [str(h.get(fld) or "").strip().upper() for fld in ("symbol", "eod_ticker", "yahoo_symbol") if h.get(fld)]
        h["next_earnings"] = next((next_earn_map[c] for c in cands if c in next_earn_map), None)

    asset_labels = {"stock": "Actions", "etf": "ETFs", "fund": "Fonds / OPCVM", "other": "Autres", "cash": "Liquidités"}

    return {
        "portfolio_id": portfolio_id or "all",
        "range": range_key,
        "portfolios": [
            {
                **p,
                "value_eur": round(all_pockets_val.get(p["id"], 0.0), 2),
            }
            for p in portfolios
        ],
        "summary": {
            "total_value_eur": total_value_eur,
            "all_portfolios_total_eur": all_portfolios_total_eur,
            "invested_value_eur": round(total_invested_value_eur, 2),
            "cash_eur": round(cash_eur, 2),
            "total_cost_eur": round(total_cost_eur, 2) if total_cost_eur > 0 else None,
            "total_gain_eur": total_gain_eur,
            "total_gain_pct": total_gain_pct,
            "day_change_eur": round(total_day_change_eur, 2),
            "annual_dividend_eur": round(total_annual_div_eur, 2),
            "monthly_dividend_eur": round(total_annual_div_eur / 12.0, 2),
            "dividend_yield_pct": portfolio_yield_pct,
            "yield_on_cost_pct": portfolio_yoc_pct,
            "weighted_pe": weighted_pe,
            "holdings_count": len(enriched),
            **risk_stats,
        },
        "holdings": enriched,
        "dividend_calendar": [
            {"month": idx + 1, "amount_eur": monthly_calendar[idx]} for idx in range(12)
        ],
        "history": history,
        "breakdowns": {
            "by_portfolio": _to_breakdown(by_portfolio_val, lambda pid: port_by_id.get(pid, {}).get("name", pid)),
            "by_asset_type": _to_breakdown(by_asset_type, lambda k: asset_labels.get(k, k)),
            "by_sector": _to_breakdown(by_sector),
            "by_currency": _to_breakdown(by_currency),
        },
    }
