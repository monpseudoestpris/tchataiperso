"""Moteur Sprout d'audit et de débogage des métriques fondamentales (Admin uniquement).

Agrège sans dupliquer les formules métier l'ensemble des métriques fondamentales
calculées pour un titre (Dossier, États financiers bruts, Scores 31+, Valeurs
intrinsèques 20 méthodes, Référentiel Uncle Stock 508, et Snapshot Screener)
en exposant pour chaque métrique :
- sa catégorie canonique,
- sa valeur brute et formatée,
- sa formule littérale et sa substitution numérique réelle,
- ses étapes intermédiaires et postes sources,
- un contrôle croisé Dossier ↔ Screener (`ok` | `missing` | `mismatch`).
"""

from __future__ import annotations

import json
import math
import sqlite3
from pathlib import Path
from typing import Any

from .config import Settings
from .finance_debug_history import (
    compute_altman_z_double_prime_history,
    compute_dividend_series_histories,
    compute_fs_score_10_history,
    compute_intrinsic_valuations_history_5y,
    compute_liquidity_history_5y,
    compute_roiic_3y_history,
    compute_rolling_roe_5y_history,
    compute_rule_of_40_history,
    compute_shareholder_yield_history,
    compute_uncle_stock_scores_history_5y,
)
from .finance_dossier import get_financial_dossier
from .finance_screener_metrics import convert_amount_to_eur
from .finance_warehouse import get_stored_eod_bars, resolve_canonical_symbol, warehouse_db_path


def _num(val: Any) -> float | None:
    if isinstance(val, bool) or val is None:
        return None
    if isinstance(val, (int, float)):
        f = float(val)
        return f if math.isfinite(f) else None
    try:
        f = float(str(val).strip())
        return f if math.isfinite(f) else None
    except (TypeError, ValueError):
        return None


def _fmt_amount(v: float | None, cur: str = "") -> str:
    if v is None:
        return "—"
    sfx = f" {cur}" if cur else ""
    av = abs(v)
    if av >= 1e9:
        return f"{v / 1e9:,.2f} Md{sfx}".replace(",", " ")
    if av >= 1e6:
        return f"{v / 1e6:,.1f} M{sfx}".replace(",", " ")
    if av >= 1e3:
        return f"{v:,.0f}{sfx}".replace(",", " ")
    return f"{v:,.2f}{sfx}".replace(",", " ")


def _fmt_val(v: Any, unit: str, cur: str = "") -> str:
    if v is None:
        return "—"
    if isinstance(v, bool):
        return "Oui" if v else "Non"
    if isinstance(v, str):
        return v or "—"
    n = _num(v)
    if n is None:
        return str(v)
    if unit == "pct":
        return f"{n:.2f} %"
    if unit == "pct_ratio":
        return f"{n * 100.0:.2f} %"
    if unit == "x":
        return f"{n:.2f}×"
    if unit == "currency":
        return _fmt_amount(n, cur)
    if unit == "millions_eur":
        return f"{n:,.2f} M EUR".replace(",", " ")
    if unit == "per_share":
        return f"{n:.2f} {cur}".strip()
    if unit == "days":
        return f"{n:.0f} j"
    if unit == "months":
        return f"{n:.1f} mois"
    if unit == "shares":
        if abs(n) >= 1e9:
            return f"{n / 1e9:.2f} Md"
        if abs(n) >= 1e6:
            return f"{n / 1e6:.2f} M"
        return f"{n:,.0f}".replace(",", " ")
    if unit == "int":
        return f"{int(round(n)):,}".replace(",", " ")
    if unit == "bool":
        return "Oui" if n >= 0.5 else "Non"
    if unit == "score":
        return f"{n:.2f}"
    return f"{n:.3g}" if abs(n) < 0.01 and n != 0 else f"{n:,.2f}".replace(",", " ")


def _load_screener_row(db_path: Path, canonical: str) -> dict[str, Any] | None:
    if not db_path.exists():
        return None
    try:
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=15.0)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA mmap_size=0;")
            row = conn.execute(
                "SELECT * FROM finance_screener_snapshots WHERE symbol = ? OR eod_ticker = ? LIMIT 1",
                (canonical, canonical),
            ).fetchone()
            if not row:
                return None
            out = dict(row)
            for jcol in ("metrics_json", "scores_json"):
                raw = out.get(jcol)
                if isinstance(raw, str):
                    try:
                        out[jcol] = json.loads(raw) if raw.strip() else {}
                    except ValueError:
                        out[jcol] = {}
                elif not isinstance(raw, dict):
                    out[jcol] = {}
            return out
        finally:
            conn.close()
    except sqlite3.Error:
        return None


def _extract_stmt_lookup(dossier: dict[str, Any]) -> tuple[dict[str, dict[str, Any]], list[str]]:
    """Indexe les postes annuels bruts (IS, BS, CF, Ratios) avec dernière valeur, N-1 et moyenne."""
    ann = (dossier.get("statements") or {}).get("annual") or {}
    dates = [str(d) for d in (ann.get("dates") or [])]
    years = [d[:4] for d in dates]
    lookup: dict[str, dict[str, Any]] = {}
    for section_key, section_label in (
        ("income", "Compte de résultat"),
        ("balance", "Bilan"),
        ("cashflow", "Flux de trésorerie"),
        ("ratios", "Ratios états"),
    ):
        for row in ann.get(section_key) or []:
            if not isinstance(row, dict) or not row.get("key"):
                continue
            vals = list(row.get("values") or [])
            latest = None
            prev = None
            latest_yr = ""
            prev_yr = ""
            for idx in range(len(vals) - 1, -1, -1):
                v = _num(vals[idx])
                if v is not None:
                    if latest is None:
                        latest = v
                        latest_yr = years[idx] if idx < len(years) else ""
                    elif prev is None:
                        prev = v
                        prev_yr = years[idx] if idx < len(years) else ""
                        break
            avg2 = (latest + prev) / 2.0 if (latest is not None and prev is not None) else latest
            lookup[str(row["key"])] = {
                "key": str(row["key"]),
                "label": str(row.get("label") or row["key"]),
                "section": section_label,
                "values": vals,
                "latest": latest,
                "prev": prev,
                "avg2": avg2,
                "latest_yr": latest_yr,
                "prev_yr": prev_yr,
            }
    return lookup, years


def _annual_row_map(dossier: dict[str, Any]) -> dict[str, dict[str, Any]]:
    ann = dossier.get("annual_tables") or {}
    out: dict[str, dict[str, Any]] = {}
    for group in ("summary", "profitability", "solvency", "distribution", "efficiency"):
        for row in ann.get(group) or []:
            if isinstance(row, dict) and row.get("key"):
                out[str(row["key"])] = row
    return out


def _last_of_row(row: dict[str, Any] | None) -> float | None:
    if not row:
        return None
    for v in reversed(row.get("values") or []):
        n = _num(v)
        if n is not None:
            return n
    return None


def _get_screener_val(screener_row: dict[str, Any] | None, key: str | None) -> Any:
    if not screener_row or not key:
        return None
    if key == "market_cap_eur_m":
        mj = screener_row.get("metrics_json") or {}
        raw_m = mj.get("market_cap_eur_m")
        if raw_m is not None:
            return raw_m
        m_eur = _num(mj.get("market_cap_eur"))
        if m_eur is None:
            m_eur = _num(screener_row.get("market_cap_eur"))
        return round(m_eur / 1e6, 2) if m_eur is not None else None
    if key in screener_row and screener_row[key] is not None:
        return screener_row[key]
    metrics_j = screener_row.get("metrics_json") or {}
    if key in metrics_j and metrics_j[key] is not None:
        return metrics_j[key]
    scores_j = screener_row.get("scores_json") or {}
    if key in scores_j and scores_j[key] is not None:
        return scores_j[key]
    return None


def _step(label: str, val: Any, unit: str = "currency", cur: str = "", source_field: str = "", note: str = "") -> dict[str, str]:
    return {
        "label": label,
        "value": _fmt_val(val, unit, cur) if not isinstance(val, str) else val,
        "source_field": source_field,
        "note": note,
    }


def _make_metric(
    *,
    key: str,
    label: str,
    category: str,
    sub_category: str = "",
    source: str = "dossier",
    raw_value: Any = None,
    unit: str = "num",
    currency: str = "",
    period: str = "",
    formula: str = "",
    substitution: str = "",
    steps: list[dict[str, str]] | None = None,
    screener_row: dict[str, Any] | None = None,
    screener_key: str | None = None,
    screener_unit: str | None = None,
    notes: str = "",
    history_5y: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    fmt_val = _fmt_val(raw_value, unit, currency)
    scr_raw = _get_screener_val(screener_row, screener_key) if screener_key else None
    scr_fmt = _fmt_val(scr_raw, screener_unit or unit, currency) if scr_raw is not None else None
    delta_pct: float | None = None
    status = "missing" if raw_value is None else "ok"

    n_val = _num(raw_value)
    n_scr = _num(scr_raw)
    if n_val is not None and n_scr is not None:
        tol = max(0.05, 0.02 * max(abs(n_val), abs(n_scr)))
        if abs(n_val - n_scr) > tol:
            status = "mismatch"
            if n_val != 0:
                delta_pct = round(((n_scr - n_val) / abs(n_val)) * 100.0, 2)
    return {
        "metric_id": key,
        "label": label,
        "category": category,
        "sub_category": sub_category,
        "source": source,
        "raw_value": raw_value,
        "formatted_value": fmt_val,
        "unit": unit,
        "period": period,
        "formula": formula,
        "substitution": substitution,
        "steps": steps or [],
        "screener_key": screener_key,
        "screener_value": scr_raw,
        "screener_formatted": scr_fmt,
        "screener_delta_pct": delta_pct,
        "status": status,
        "notes": notes,
        "history_5y": history_5y or [],
    }


def _safe_warehouse_stats(raw_stats: Any) -> dict[str, Any]:
    if not isinstance(raw_stats, dict):
        return {}
    allowed = ("bars_count", "facts_count", "first_bar_date", "last_bar_date", "last_updated", "snapshots_count")
    return {k: raw_stats[k] for k in allowed if k in raw_stats}


def assemble_debug_fundamentals_payload(
    dossier: dict[str, Any],
    screener_row: dict[str, Any] | None = None,
    *,
    bars: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Construit le payload complet d'audit des métriques fondamentales (fonction pure testable)."""
    canonical = str(dossier.get("symbol") or "")
    cur = str(dossier.get("currency") or "USD")
    hdr = dossier.get("header") or {}
    cap = dossier.get("capital_valuation") or {}
    ann_tbl = dossier.get("annual_tables") or {}
    ann_years = [str(y) for y in (ann_tbl.get("years") or [])]
    price_ref_dates: dict[str, str] = {
        str(k): str(v) for k, v in (ann_tbl.get("price_ref_dates") or {}).items() if v
    }
    price_ref_values: dict[str, float] = {
        str(k): float(v)
        for k, v in (ann_tbl.get("price_ref_values") or {}).items()
        if _num(v) is not None
    }
    last_yr = ann_years[-1] if ann_years else ""
    stmts, stmt_years = _extract_stmt_lookup(dossier)
    us_cat = dossier.get("uncle_stock_catalog") or {}
    us_cat_years = [str(y) for y in (us_cat.get("years") or [])]
    raw_years_pool = ann_years or stmt_years or us_cat_years
    history_years: list[str] = list(dict.fromkeys(raw_years_pool))[-5:]
    row_map = _annual_row_map(dossier)
    scr_metrics = (screener_row or {}).get("metrics_json") or {}

    stmt_yr_idx = {y: i for i, y in enumerate(stmt_years)}
    ann_yr_idx = {y: i for i, y in enumerate(ann_years)}

    def st_at(st_obj: dict[str, Any], yr: str) -> float | None:
        idx = stmt_yr_idx.get(yr)
        vals = st_obj.get("values") or []
        if idx is None or idx >= len(vals):
            return None
        return _num(vals[idx])

    def st_avg2_at(st_obj: dict[str, Any], yr: str) -> float | None:
        idx = stmt_yr_idx.get(yr)
        vals = st_obj.get("values") or []
        if idx is None or idx >= len(vals):
            return None
        cur_v = _num(vals[idx])
        prev_v = _num(vals[idx - 1]) if idx > 0 and (idx - 1) < len(vals) else None
        if cur_v is not None and prev_v is not None:
            return (cur_v + prev_v) / 2.0
        return cur_v

    def row_at(row_key: str, yr: str) -> float | None:
        row = row_map.get(row_key)
        idx = ann_yr_idx.get(yr)
        if not row or idx is None:
            return None
        vals = row.get("values") or []
        return _num(vals[idx]) if idx < len(vals) else None

    def hist_ratio(
        num_fn: Any,
        den_fn: Any,
        unit: str,
        *,
        scale: float = 1.0,
        row_key: str | None = None,
        fallback_formula: str = "",
        num_label: str = "Numérateur",
        den_label: str = "Dénominateur",
        num_unit: str = "currency",
        den_unit: str = "currency",
    ) -> list[dict[str, Any]]:
        if not history_years:
            return []
        pts: list[dict[str, Any]] = []
        has_any = False
        for yr in history_years:
            nv = num_fn(yr)
            dv = den_fn(yr)
            rv = row_at(row_key, yr) if row_key else None
            if rv is None and nv is not None and dv is not None and dv != 0:
                rv = round((nv / dv) * scale, 2)
            if rv is not None:
                has_any = True
            if nv is not None and dv is not None:
                mul = f" × {int(scale)}" if scale != 1.0 else ""
                calc = f"{_fmt_val(nv, num_unit, cur)} / {_fmt_val(dv, den_unit, cur)}{mul} = {_fmt_val(rv, unit, cur)}"
            else:
                calc = ""
            if not calc and rv is not None and fallback_formula:
                calc = f"{fallback_formula} = {_fmt_val(rv, unit, cur)}"
            yr_steps: list[dict[str, str]] = []
            if nv is not None:
                yr_steps.append(_step(num_label, nv, num_unit, cur, f"year_{yr}"))
            if dv is not None:
                yr_steps.append(_step(den_label, dv, den_unit, cur, f"year_{yr}"))
            pts.append({
                "year": yr,
                "raw_value": rv,
                "formatted_value": _fmt_val(rv, unit, cur),
                "calculation": calc,
                "steps": yr_steps,
            })
        return pts if has_any else []

    def hist_from_row(row_key: str, unit: str, formula_lbl: str = "") -> list[dict[str, Any]]:
        if not history_years:
            return []
        pts: list[dict[str, Any]] = []
        has_any = False
        for yr in history_years:
            rv = row_at(row_key, yr)
            if rv is not None:
                has_any = True
            fmt = _fmt_val(rv, unit, cur)
            calc = f"{formula_lbl} = {fmt}" if (rv is not None and formula_lbl) else (f"Exercice {yr} : {fmt}" if rv is not None else "")
            pts.append({
                "year": yr,
                "raw_value": rv,
                "formatted_value": fmt,
                "calculation": calc,
            })
        return pts if has_any else []

    def hist_from_series(
        src_years: list[str],
        src_vals: list[Any],
        unit: str,
        *,
        formula_lbl: str = "",
        suffix: str = "",
    ) -> list[dict[str, Any]]:
        if not history_years or not src_years or not src_vals:
            return []
        offset = max(0, len(src_years) - len(src_vals))
        by_yr: dict[str, Any] = {}
        for i, v in enumerate(src_vals):
            yi = offset + i
            if 0 <= yi < len(src_years):
                by_yr[str(src_years[yi])] = v
        pts: list[dict[str, Any]] = []
        has_any = False
        for yr in history_years:
            raw_v = by_yr.get(yr)
            num_v = _num(raw_v) if not isinstance(raw_v, bool) else raw_v
            if num_v is not None:
                has_any = True
            fmt = _fmt_val(num_v, unit, cur)
            if num_v is not None:
                if formula_lbl:
                    calc = f"{formula_lbl} → {fmt}{suffix}"
                else:
                    calc = f"Exercice {yr} : {fmt}{suffix}"
            else:
                calc = ""
            pts.append({
                "year": yr,
                "raw_value": num_v,
                "formatted_value": fmt,
                "calculation": calc,
            })
        return pts if has_any else []

    def st(*keys: str) -> dict[str, Any]:
        for k in keys:
            if k in stmts and stmts[k]["latest"] is not None:
                return stmts[k]
        return {"key": keys[0] if keys else "", "label": keys[0] if keys else "", "latest": None, "prev": None, "avg2": None, "latest_yr": last_yr, "prev_yr": ""}

    rev = st("TotalRevenue")
    cost_rev = st("CostOfRevenue")
    gp = st("GrossProfit")
    opinc = st("OperatingIncome")
    ebitda = st("EBITDA")
    ebit = st("EBIT", "OperatingIncome")
    int_exp = st("InterestExpense")
    pretax = st("PretaxIncome")
    tax = st("TaxProvision")
    ni = st("NetIncome")
    eps = st("DilutedEPS", "BasicEPS")
    assets = st("TotalAssets")
    ca = st("CurrentAssets")
    cash = st("CashCashEquivalentsAndShortTermInvestments", "CashAndCashEquivalents")
    rec = st("AccountsReceivable")
    inv = st("Inventory")
    liab = st("TotalLiabilitiesNetMinorityInterest")
    cl = st("CurrentLiabilities")
    ap = st("AccountsPayable")
    tot_debt = st("TotalDebt")
    net_debt = st("NetDebt")
    eq = st("StockholdersEquity")
    ocf = st("OperatingCashFlow")
    capex = st("CapitalExpenditure")
    fcf = st("FreeCashFlow")
    div_paid = st("CashDividendsPaid")
    repurch = st("RepurchaseOfCapitalStock")
    ret_earn = st("RetainedEarnings")
    da = st("DepreciationAndAmortization")
    lt_debt = st("LongTermDebt")
    sbc = st("StockBasedCompensation", "eod_cashflow_stockBasedCompensation")
    goodwill = st("Goodwill")
    intangibles = st("OtherIntangibleAssets", "IntangibleAssets")
    tbv = st("TangibleBookValue")
    shares_st = st("CommonStockSharesOutstanding", "DilutedAverageShares")
    sga = st("SellingGeneralAndAdministration")

    price = _num(cap.get("price"))
    mcap = _num(cap.get("market_cap")) or _num(hdr.get("market_cap"))
    shares_out = _num(cap.get("shares_outstanding")) or shares_st["latest"]
    eff_net_debt = net_debt["latest"] if net_debt["latest"] is not None else (
        ((tot_debt["latest"] or 0.0) - (cash["latest"] or 0.0)) if (tot_debt["latest"] is not None or cash["latest"] is not None) else None
    )
    ev_calc = (mcap + eff_net_debt) if (mcap is not None and eff_net_debt is not None) else None

    def sub_ratio(num_v: float | None, den_v: float | None, res_v: float | None, unit: str = "x", scale: float = 1.0) -> str:
        if num_v is None or den_v is None:
            return ""
        mul = f" × {int(scale)}" if scale != 1.0 else ""
        return f"{_fmt_amount(num_v, cur)} / {_fmt_amount(den_v, cur)}{mul} = {_fmt_val(res_v, unit, cur)}"

    buckets: dict[str, list[dict[str, Any]]] = {
        "market_cap_liquidity": [],
        "valuation": [],
        "profitability": [],
        "growth": [],
        "solvency_cashflow": [],
        "distribution": [],
        "scores": [],
        "intrinsic": [],
        "catalog_508": [],
        "raw_statements": [],
    }

    def add(cat: str, **kwargs: Any) -> None:
        buckets[cat].append(_make_metric(category=cat, currency=cur, screener_row=screener_row, **kwargs))

    def _mcap_at(yr: str) -> float | None:
        return row_at("mcap", yr)

    def _shares_at(yr: str) -> float | None:
        v = row_at("shares", yr)
        return v if v is not None else st_at(shares_st, yr)

    def _price_at(yr: str) -> float | None:
        direct = price_ref_values.get(yr)
        if direct is not None:
            return direct
        mc = _mcap_at(yr)
        sh = _shares_at(yr)
        if mc is not None and sh and sh > 0:
            return round(mc / sh, 2)
        return None

    def _hist_price() -> list[dict[str, Any]]:
        if not history_years:
            return []
        pts: list[dict[str, Any]] = []
        has_any = False
        for yr in history_years:
            pr = _price_at(yr)
            ref_d = price_ref_dates.get(yr)
            if pr is not None:
                has_any = True
            fmt = _fmt_val(pr, "per_share", cur)
            calc = (
                f"Clôture EOD réf. Q2 ({ref_d}) = {fmt}"
                if (pr is not None and ref_d)
                else (f"Clôture EOD réf. Q2 ({yr}) = {fmt}" if pr is not None else "")
            )
            yr_steps = (
                [_step(f"Clôture EOD ({ref_d or yr})", pr, "per_share", cur, "finance_eod_bars.close")]
                if pr is not None
                else []
            )
            pts.append({
                "year": yr,
                "raw_value": pr,
                "formatted_value": fmt,
                "calculation": calc,
                "steps": yr_steps,
            })
        return pts if has_any else []

    def _net_debt_at(yr: str) -> float | None:
        ndv = st_at(net_debt, yr)
        if ndv is not None:
            return ndv
        td = st_at(tot_debt, yr)
        cs = st_at(cash, yr)
        if td is not None or cs is not None:
            return (td or 0.0) - (cs or 0.0)
        return None

    def _ev_at(yr: str) -> float | None:
        mc = _mcap_at(yr)
        nd = _net_debt_at(yr)
        if mc is not None and nd is not None:
            return mc + nd
        return None

    def _hist_mcap() -> list[dict[str, Any]]:
        if not history_years:
            return []
        pts: list[dict[str, Any]] = []
        has_any = False
        for yr in history_years:
            mc = _mcap_at(yr)
            sh = _shares_at(yr)
            pr = _price_at(yr)
            if mc is not None:
                has_any = True
            if pr is not None and sh is not None and mc is not None:
                calc = f"{_fmt_val(pr, 'per_share', cur)} × {_fmt_val(sh, 'shares')} = {_fmt_amount(mc, cur)}"
            elif mc is not None:
                calc = f"Capitalisation {yr} = {_fmt_amount(mc, cur)}"
            else:
                calc = ""
            yr_steps: list[dict[str, str]] = []
            ref_d = price_ref_dates.get(yr)
            price_lbl = f"Cours réf. Q2 ({ref_d})" if ref_d else f"Cours réf. Q2 ({yr})"
            if pr is not None:
                yr_steps.append(_step(price_lbl, pr, "per_share", cur, f"price_q2_{yr}"))
            if sh is not None:
                yr_steps.append(_step(f"Actions en circulation ({yr})", sh, "shares", "", f"shares_{yr}"))
            pts.append({
                "year": yr,
                "raw_value": mc,
                "formatted_value": _fmt_val(mc, "currency", cur),
                "calculation": calc,
                "steps": yr_steps,
            })
        return pts if has_any else []

    def _hist_ev() -> list[dict[str, Any]]:
        if not history_years:
            return []
        pts: list[dict[str, Any]] = []
        has_any = False
        for yr in history_years:
            mc = _mcap_at(yr)
            td = st_at(tot_debt, yr)
            cs = st_at(cash, yr)
            nd = _net_debt_at(yr)
            ev_y = (mc + nd) if (mc is not None and nd is not None) else None
            if ev_y is not None:
                has_any = True
            if mc is not None and td is not None and cs is not None and ev_y is not None:
                calc = f"{_fmt_amount(mc, cur)} + {_fmt_amount(td, cur)} − {_fmt_amount(cs, cur)} = {_fmt_amount(ev_y, cur)}"
            elif mc is not None and nd is not None and ev_y is not None:
                calc = f"{_fmt_amount(mc, cur)} + ({_fmt_amount(nd, cur)}) = {_fmt_amount(ev_y, cur)}"
            else:
                calc = ""
            yr_steps: list[dict[str, str]] = []
            if mc is not None:
                yr_steps.append(_step("Capitalisation", mc, "currency", cur, f"mcap_{yr}"))
            if td is not None:
                yr_steps.append(_step("Dette totale", td, "currency", cur, f"TotalDebt_{yr}"))
            if cs is not None:
                yr_steps.append(_step("Trésorerie", cs, "currency", cur, f"{cash['key']}_{yr}"))
            if nd is not None:
                yr_steps.append(_step("Dette nette", nd, "currency", cur, f"NetDebt_{yr}"))
            pts.append({
                "year": yr,
                "raw_value": ev_y,
                "formatted_value": _fmt_val(ev_y, "currency", cur),
                "calculation": calc,
                "steps": yr_steps,
            })
        return pts if has_any else []

    def _hist_yoy(st_obj: dict[str, Any], lbl: str, val_unit: str = "currency") -> list[dict[str, Any]]:
        if not history_years:
            return []
        pts: list[dict[str, Any]] = []
        has_any = False
        vals = st_obj.get("values") or []
        for yr in history_years:
            idx = stmt_yr_idx.get(yr)
            cur_v = _num(vals[idx]) if (idx is not None and idx < len(vals)) else None
            prev_v = _num(vals[idx - 1]) if (idx is not None and idx > 0 and (idx - 1) < len(vals)) else None
            rv = round(((cur_v - prev_v) / abs(prev_v)) * 100.0, 2) if (cur_v is not None and prev_v is not None and prev_v != 0) else None
            if rv is not None:
                has_any = True
            calc = (
                f"({_fmt_val(cur_v, val_unit, cur)} − {_fmt_val(prev_v, val_unit, cur)}) / |{_fmt_val(prev_v, val_unit, cur)}| × 100 = {_fmt_val(rv, 'pct')}"
                if rv is not None
                else ""
            )
            yr_steps = []
            if cur_v is not None:
                yr_steps.append(_step(f"{lbl} {yr}", cur_v, val_unit, cur, st_obj.get("key", "")))
            if prev_v is not None:
                yr_steps.append(_step(f"{lbl} N-1", prev_v, val_unit, cur, st_obj.get("key", "")))
            pts.append({"year": yr, "raw_value": rv, "formatted_value": _fmt_val(rv, "pct"), "calculation": calc, "steps": yr_steps})
        return pts if has_any else []

    def _hist_cagr(st_obj: dict[str, Any], n_yrs: int, lbl: str, val_unit: str = "currency") -> list[dict[str, Any]]:
        if not history_years:
            return []
        pts: list[dict[str, Any]] = []
        has_any = False
        vals = st_obj.get("values") or []
        for yr in history_years:
            idx = stmt_yr_idx.get(yr)
            cur_v = _num(vals[idx]) if (idx is not None and idx < len(vals)) else None
            base_idx = (idx - n_yrs) if idx is not None else -1
            base_v = _num(vals[base_idx]) if (0 <= base_idx < len(vals)) else None
            rv = round((((cur_v / base_v) ** (1.0 / n_yrs)) - 1.0) * 100.0, 2) if (cur_v is not None and base_v is not None and cur_v > 0 and base_v > 0) else None
            if rv is not None:
                has_any = True
            base_yr = stmt_years[base_idx] if 0 <= base_idx < len(stmt_years) else f"N-{n_yrs}"
            calc = (
                f"(({_fmt_val(cur_v, val_unit, cur)} / {_fmt_val(base_v, val_unit, cur)})^(1/{n_yrs}) − 1) × 100 = {_fmt_val(rv, 'pct')}"
                if rv is not None
                else ""
            )
            yr_steps = []
            if cur_v is not None:
                yr_steps.append(_step(f"{lbl} {yr}", cur_v, val_unit, cur, st_obj.get("key", "")))
            if base_v is not None:
                yr_steps.append(_step(f"{lbl} {base_yr}", base_v, val_unit, cur, st_obj.get("key", "")))
            pts.append({"year": yr, "raw_value": rv, "formatted_value": _fmt_val(rv, "pct"), "calculation": calc, "steps": yr_steps})
        return pts if has_any else []

    def _hist_op_margin_exp() -> list[dict[str, Any]]:
        if not history_years:
            return []
        pts: list[dict[str, Any]] = []
        has_any = False
        row = row_map.get("op_m")
        vals = (row.get("values") or []) if row else []
        for yr in history_years:
            idx = ann_yr_idx.get(yr)
            cur_v = _num(vals[idx]) if (idx is not None and idx < len(vals)) else None
            prev_v = _num(vals[idx - 1]) if (idx is not None and idx > 0 and (idx - 1) < len(vals)) else None
            rv = round(cur_v - prev_v, 2) if (cur_v is not None and prev_v is not None) else None
            if rv is not None:
                has_any = True
            calc = f"{_fmt_val(cur_v, 'pct')} − {_fmt_val(prev_v, 'pct')} = {_fmt_val(rv, 'pct')}" if rv is not None else ""
            yr_steps = []
            if cur_v is not None:
                yr_steps.append(_step(f"Marge EBIT {yr}", cur_v, "pct", "", f"op_m_{yr}"))
            if prev_v is not None:
                yr_steps.append(_step("Marge EBIT N-1", prev_v, "pct", "", "op_m_prev"))
            pts.append({"year": yr, "raw_value": rv, "formatted_value": _fmt_val(rv, "pct"), "calculation": calc, "steps": yr_steps})
        return pts if has_any else []

    def _hist_ccc() -> list[dict[str, Any]]:
        if not history_years:
            return []
        pts: list[dict[str, Any]] = []
        has_any = False
        for yr in history_years:
            v_dsi = row_at("dsi", yr)
            v_dso = row_at("dso", yr)
            v_dpo = row_at("dpo", yr)
            rv = row_at("ccc", yr)
            if rv is not None:
                has_any = True
            if v_dsi is not None and v_dso is not None and v_dpo is not None and rv is not None:
                calc = f"{v_dsi:.0f} j + {v_dso:.0f} j − {v_dpo:.0f} j = {rv:.0f} j"
            elif rv is not None:
                calc = f"CCC {yr} = {rv:.0f} j"
            else:
                calc = ""
            yr_steps = []
            if v_dsi is not None:
                yr_steps.append(_step("DSI (Jours de stock)", v_dsi, "days", "", f"dsi_{yr}"))
            if v_dso is not None:
                yr_steps.append(_step("DSO (Délai clients)", v_dso, "days", "", f"dso_{yr}"))
            if v_dpo is not None:
                yr_steps.append(_step("DPO (Délai fournisseurs)", v_dpo, "days", "", f"dpo_{yr}"))
            pts.append({"year": yr, "raw_value": rv, "formatted_value": _fmt_val(rv, "days"), "calculation": calc, "steps": yr_steps})
        return pts if has_any else []

    def _hist_score_criteria(score_obj: dict[str, Any], unit: str, label_prefix: str, suffix: str = "") -> list[dict[str, Any]]:
        src_years = [str(y) for y in (score_obj.get("years") or ann_years)]
        src_scores = list(score_obj.get("scores") or [])
        criteria = list(score_obj.get("criteria") or [])
        if not history_years or not src_years or not src_scores:
            return []
        yr_to_idx = {str(y): i for i, y in enumerate(src_years)}
        pts: list[dict[str, Any]] = []
        has_any = False
        for yr in history_years:
            idx = yr_to_idx.get(yr)
            rv = _num(src_scores[idx]) if (idx is not None and idx < len(src_scores)) else None
            if rv is not None:
                has_any = True
            yr_steps: list[dict[str, str]] = []
            parts: list[str] = []
            if idx is not None:
                for crit in criteria:
                    if not isinstance(crit, dict):
                        continue
                    c_vals = crit.get("values") or []
                    if idx >= len(c_vals):
                        continue
                    cv = c_vals[idx]
                    if cv is None:
                        continue
                    c_lbl = str(crit.get("label") or crit.get("key") or "")
                    c_key = str(crit.get("key") or "")
                    if isinstance(cv, bool):
                        val_s = "1 (Oui)" if cv else "0 (Non)"
                    elif isinstance(cv, (int, float)):
                        val_s = f"{cv:.2f}" if isinstance(cv, float) and not cv.is_integer() else str(int(cv))
                    else:
                        val_s = str(cv)
                    yr_steps.append(_step(c_lbl, val_s, "num", "", c_key))
                    parts.append(f"{c_key or c_lbl}={val_s}")
            fmt = _fmt_val(rv, unit, cur)
            if rv is not None and parts:
                calc = f"{' + '.join(parts[:6])} = {fmt}{suffix}"
            elif rv is not None:
                calc = f"{label_prefix} {yr} = {fmt}{suffix}"
            else:
                calc = ""
            pts.append({"year": yr, "raw_value": rv, "formatted_value": fmt, "calculation": calc, "steps": yr_steps})
        return pts if has_any else []

    # 1. Marché, Capitalisation & Liquidité
    add("market_cap_liquidity", key="price", label="Dernier cours", sub_category="Marché", raw_value=price, unit="per_share", period="Spot", formula="Cours de clôture EOD chargé (historique : clôture directe réf. Calendar Q2 — début avril)", substitution=f"Cours = {_fmt_val(price, 'per_share', cur)}", screener_key="price", history_5y=_hist_price())
    add("market_cap_liquidity", key="market_cap", label="Capitalisation boursière", sub_category="Capital", raw_value=mcap, unit="currency", period="Spot", formula="Cours × Actions en circulation (ou Highlights.MarketCapitalization)", substitution=f"{_fmt_val(price, 'per_share', cur)} × {_fmt_val(shares_out, 'shares')} ≈ {_fmt_amount(mcap, cur)}" if (price and shares_out) else "", steps=[_step("Cours", price, "per_share", cur, "capital_valuation.price"), _step("Actions en circulation", shares_out, "shares", "", "capital_valuation.shares_outstanding")], screener_key="market_cap", history_5y=_hist_mcap())
    mcap_eur_m_val = _num(scr_metrics.get("market_cap_eur_m"))
    if mcap_eur_m_val is None and _num(scr_metrics.get("market_cap_eur")) is not None:
        mcap_eur_m_val = round(float(_num(scr_metrics.get("market_cap_eur")) or 0.0) / 1e6, 2)
    if mcap_eur_m_val is None and screener_row and _num(screener_row.get("market_cap_eur")) is not None:
        mcap_eur_m_val = round(float(_num(screener_row.get("market_cap_eur")) or 0.0) / 1e6, 2)
    if mcap_eur_m_val is None and cur.upper() == "EUR" and mcap is not None:
        mcap_eur_m_val = round(mcap / 1e6, 2)
    mcap_eur_m_hist: list[dict[str, Any]] = []
    for pt in _hist_mcap():
        mc_raw = _num(pt.get("raw_value"))
        mc_eur_v = convert_amount_to_eur(mc_raw, cur, is_per_share_price=False) if mc_raw is not None else None
        mc_eur_m_y = round(mc_eur_v / 1e6, 2) if mc_eur_v is not None else None
        mcap_eur_m_hist.append({
            "year": pt["year"],
            "raw_value": mc_eur_m_y,
            "formatted_value": _fmt_val(mc_eur_m_y, "millions_eur") if mc_eur_m_y is not None else "—",
            "calculation": f"{_fmt_amount(mc_raw, cur)} → {_fmt_val(mc_eur_m_y, 'millions_eur')}" if mc_eur_m_y is not None else "",
            "steps": [_step(f"Capitalisation ({pt['year']})", mc_raw, "currency", cur, f"mcap_{pt['year']}")] if mc_raw is not None else [],
        })
    if not any(p["raw_value"] is not None for p in mcap_eur_m_hist):
        mcap_eur_m_hist = []
    add("market_cap_liquidity", key="market_cap_eur_m", label="Capitalisation (EUR)", sub_category="Capital", source="screener", raw_value=mcap_eur_m_val, unit="millions_eur", period="Spot", formula="Capitalisation × Taux FX vers EUR / 10^6 (utilisée pour filtrer le Screener en EUR)", substitution=f"{_fmt_amount(mcap, cur)} / 10^6 = {_fmt_val(mcap_eur_m_val, 'millions_eur')}" if (mcap is not None and mcap_eur_m_val is not None) else "", steps=[_step("Capitalisation native", mcap, "currency", cur, "market_cap"), _step("Devise", cur, "num", "", "currency")] if mcap is not None else [], screener_key="market_cap_eur_m", history_5y=mcap_eur_m_hist)
    add("market_cap_liquidity", key="enterprise_value", label="Valeur d'entreprise (EV)", sub_category="Capital", raw_value=ev_calc, unit="currency", period=last_yr or "TTM", formula="Capitalisation + Dette totale − Trésorerie (ou Cap + Dette nette)", substitution=f"{_fmt_amount(mcap, cur)} + ({_fmt_amount(eff_net_debt, cur)}) = {_fmt_amount(ev_calc, cur)}" if (mcap is not None and eff_net_debt is not None) else "", steps=[_step("Capitalisation", mcap, "currency", cur, "market_cap"), _step("Dette totale", tot_debt["latest"], "currency", cur, "TotalDebt"), _step("Trésorerie", cash["latest"], "currency", cur, cash["key"]), _step("Dette nette", eff_net_debt, "currency", cur, "NetDebt")], history_5y=_hist_ev())
    add("market_cap_liquidity", key="shares_outstanding", label="Actions en circulation", sub_category="Capital", raw_value=shares_out, unit="shares", period="TTM", formula="SharesStats.SharesOutstanding ou Bilan CommonStockSharesOutstanding", substitution=_fmt_val(shares_out, "shares"), history_5y=hist_from_row("shares", "shares", "Actions fin d'exercice") or hist_from_series(stmt_years, list(shares_st.get("values") or []), "shares", formula_lbl=shares_st.get("key", "Shares")))
    add("market_cap_liquidity", key="float_pct", label="Flottant (%)", sub_category="Actionnariat", raw_value=_num(cap.get("float_pct")), unit="pct", period="Spot", formula="SharesFloat / SharesOutstanding × 100")
    add("market_cap_liquidity", key="insiders_pct", label="Détention initiés (%)", sub_category="Actionnariat", raw_value=_num(cap.get("insiders_pct")), unit="pct", period="Spot", formula="SharesStats.PercentInsiders", screener_key="insiders_pct")
    add("market_cap_liquidity", key="institutions_pct", label="Détention institutionnels (%)", sub_category="Actionnariat", raw_value=_num(cap.get("institutions_pct")), unit="pct", period="Spot", formula="SharesStats.PercentInstitutions")
    add("market_cap_liquidity", key="beta", label="Bêta", sub_category="Risque marché", raw_value=_num(hdr.get("beta")), unit="num", period="5A", formula="Technicals.Beta (EODHD / Yahoo)", screener_key="beta")
    turn_hist, amihud_hist = compute_liquidity_history_5y(history_years, bars, cur)
    turn_last = next((p for p in reversed(turn_hist) if p.get("raw_value") is not None), None)
    ami_last = next((p for p in reversed(amihud_hist) if p.get("raw_value") is not None), None)
    turn_val = _num(scr_metrics.get("avg_turnover_3m_eur"))
    if turn_val is None and turn_last:
        turn_val = _num(turn_last["raw_value"])
    ami_val = _num(scr_metrics.get("amihud_illiq"))
    if ami_val is None and ami_last:
        ami_val = _num(ami_last["raw_value"])
    add("market_cap_liquidity", key="avg_turnover_3m_eur", label="Liquidité quotidienne moyenne 3M (EUR)", sub_category="Liquidité", source="screener", raw_value=turn_val, unit="currency", period="63 séances", formula="Moyenne(Clôture × Volume sur 63 séances) × FX_EUR (GBX ÷ 100)", substitution=turn_last["calculation"] if turn_last else "", history_5y=turn_hist)
    add("market_cap_liquidity", key="amihud_illiq", label="Illiquidité d'Amihud", sub_category="Liquidité", source="screener", raw_value=ami_val, unit="num", period="1A", formula="Moyenne(|Rendement_j| / Volume_EUR_j) × 10^6", substitution=ami_last["calculation"] if ami_last else "", history_5y=amihud_hist)

    # 2. Valorisation & Multiples
    ev_ebit_val = _num(scr_metrics.get("ev_ebit"))
    if ev_ebit_val is None and ev_calc is not None and ebit["latest"] and ebit["latest"] > 0:
        ev_ebit_val = round(ev_calc / ebit["latest"], 2)
    ev_fcf_val = _num(scr_metrics.get("ev_fcf"))
    if ev_fcf_val is None and ev_calc is not None and fcf["latest"] and fcf["latest"] > 0:
        ev_fcf_val = round(ev_calc / fcf["latest"], 2)
    ps_val = _num(scr_metrics.get("ps_ratio"))
    if ps_val is None and mcap is not None and rev["latest"] and rev["latest"] > 0:
        ps_val = round(mcap / rev["latest"], 2)
    fcf_yield_calc = round((fcf["latest"] / mcap) * 100.0, 2) if (fcf["latest"] is not None and mcap and mcap > 0) else None
    fcf_ev_yield_val = _num(scr_metrics.get("fcf_ev_yield_pct"))
    if fcf_ev_yield_val is None and fcf["latest"] is not None and ev_calc and ev_calc > 0:
        fcf_ev_yield_val = round((fcf["latest"] / ev_calc) * 100.0, 2)
    ncav_val = (ca["latest"] - liab["latest"]) if (ca["latest"] is not None and liab["latest"] is not None) else None
    p_ncav_val = _num(scr_metrics.get("p_ncav"))
    if p_ncav_val is None and mcap is not None and ncav_val and ncav_val > 0:
        p_ncav_val = round(mcap / ncav_val, 2)
    net_cash_latest = (-eff_net_debt) if eff_net_debt is not None else None
    net_cash_mcap_val = _num(scr_metrics.get("net_cash_to_mcap_pct"))
    if net_cash_mcap_val is None and net_cash_latest is not None and mcap and mcap > 0:
        net_cash_mcap_val = round((net_cash_latest / mcap) * 100.0, 2)

    add("valuation", key="pe_ttm", label="PER (TTM)", sub_category="Multiples bénéfices", raw_value=_num(cap.get("pe_ttm")), unit="x", period="TTM", formula="Cours / BPA TTM (historique : Capitalisation réf. Q2 / Résultat net)", substitution=f"{_fmt_val(price, 'per_share', cur)} / {_fmt_val(eps['latest'], 'per_share', cur)} → {_fmt_val(cap.get('pe_ttm'), 'x')}" if (price and eps["latest"]) else "", steps=[_step("Cours", price, "per_share", cur, "price"), _step("BPA annuel dernier", eps["latest"], "per_share", cur, eps["key"])], screener_key="pe_ttm", history_5y=hist_ratio(_mcap_at, lambda y: st_at(ni, y), "x", row_key="per", num_label="Capitalisation (réf. Q2)", den_label="Résultat net"))
    add("valuation", key="pe_forward", label="PER prévisionnel (Forward)", sub_category="Multiples bénéfices", raw_value=_num(cap.get("pe_forward")), unit="x", period="N+1", formula="Cours / BPA estimé N+1 (Valuation.ForwardPE)", screener_key="pe_forward")
    add("valuation", key="peg", label="Ratio PEG", sub_category="Multiples bénéfices", raw_value=_num(cap.get("peg")), unit="x", period="TTM", formula="PER / Croissance attendue du BPA (%)", screener_key="peg_ratio")
    add("valuation", key="ev_ebitda", label="EV / EBITDA", sub_category="Multiples EV", raw_value=_num(cap.get("ev_ebitda")), unit="x", period="TTM", formula="Valeur d'entreprise / EBITDA", substitution=sub_ratio(ev_calc, ebitda["latest"], _num(cap.get("ev_ebitda")), "x"), steps=[_step("EV estimée", ev_calc, "currency", cur, "EV"), _step("EBITDA annuel", ebitda["latest"], "currency", cur, "EBITDA")], screener_key="ev_ebitda", history_5y=hist_ratio(_ev_at, lambda y: st_at(ebitda, y), "x", num_label="Valeur d'entreprise", den_label="EBITDA"))
    add("valuation", key="ev_ebit", label="EV / EBIT", sub_category="Multiples EV", source="screener", raw_value=ev_ebit_val, unit="x", period=last_yr or "TTM", formula="Valeur d'entreprise / EBIT", substitution=sub_ratio(ev_calc, ebit["latest"], ev_ebit_val, "x"), steps=[_step("EV", ev_calc, "currency", cur, "EV"), _step("EBIT", ebit["latest"], "currency", cur, ebit["key"])], screener_key="ev_ebit", history_5y=hist_ratio(_ev_at, lambda y: st_at(ebit, y), "x", num_label="Valeur d'entreprise", den_label="EBIT"))
    add("valuation", key="ev_revenue", label="EV / Chiffre d'affaires", sub_category="Multiples EV", raw_value=_num(cap.get("ev_revenue")), unit="x", period="TTM", formula="Valeur d'entreprise / Chiffre d'affaires", substitution=sub_ratio(ev_calc, rev["latest"], _num(cap.get("ev_revenue")), "x"), steps=[_step("EV", ev_calc, "currency", cur, "EV"), _step("Chiffre d'affaires", rev["latest"], "currency", cur, "TotalRevenue")], history_5y=hist_ratio(_ev_at, lambda y: st_at(rev, y), "x", num_label="Valeur d'entreprise", den_label="Chiffre d'affaires"))
    add("valuation", key="ev_fcf", label="EV / Free Cash Flow", sub_category="Multiples EV", source="screener", raw_value=ev_fcf_val, unit="x", period=last_yr or "TTM", formula="Valeur d'entreprise / Free Cash Flow", substitution=sub_ratio(ev_calc, fcf["latest"], ev_fcf_val, "x"), steps=[_step("EV", ev_calc, "currency", cur, "EV"), _step("Free Cash Flow", fcf["latest"], "currency", cur, "FreeCashFlow")], screener_key="ev_fcf", history_5y=hist_ratio(_ev_at, lambda y: st_at(fcf, y), "x", num_label="Valeur d'entreprise", den_label="Free Cash Flow"))
    add("valuation", key="pb", label="Price / Book (P/B)", sub_category="Multiples actif net", raw_value=_num(cap.get("pb")), unit="x", period="MRQ", formula="Capitalisation / Capitaux propres (Valuation.PriceBookMRQ)", substitution=sub_ratio(mcap, eq["latest"], _num(cap.get("pb")), "x"), steps=[_step("Capitalisation", mcap, "currency", cur, "market_cap"), _step("Capitaux propres", eq["latest"], "currency", cur, "StockholdersEquity")], screener_key="pb_ratio", history_5y=hist_ratio(_mcap_at, lambda y: st_at(eq, y), "x", row_key="pb", num_label="Capitalisation", den_label="Capitaux propres"))
    add("valuation", key="ps_ratio", label="Price / Sales (P/S)", sub_category="Multiples CA", source="screener", raw_value=ps_val, unit="x", period="TTM", formula="Capitalisation / Chiffre d'affaires", substitution=sub_ratio(mcap, rev["latest"], ps_val, "x"), steps=[_step("Capitalisation", mcap, "currency", cur, "market_cap"), _step("Chiffre d'affaires", rev["latest"], "currency", cur, "TotalRevenue")], screener_key="ps_ratio", history_5y=hist_ratio(_mcap_at, lambda y: st_at(rev, y), "x", num_label="Capitalisation", den_label="Chiffre d'affaires"))
    add("valuation", key="fcf_yield_pct", label="Rendement FCF (FCF / Cap)", sub_category="Rendements cash", raw_value=fcf_yield_calc, unit="pct", period=last_yr or "TTM", formula="Free Cash Flow / Capitalisation × 100", substitution=sub_ratio(fcf["latest"], mcap, fcf_yield_calc, "pct", 100.0), steps=[_step("Free Cash Flow", fcf["latest"], "currency", cur, "FreeCashFlow"), _step("Capitalisation", mcap, "currency", cur, "market_cap")], screener_key="fcf_yield_pct", history_5y=hist_ratio(lambda y: st_at(fcf, y), _mcap_at, "pct", scale=100.0, num_label="Free Cash Flow", den_label="Capitalisation"))
    add("valuation", key="fcf_ev_yield_pct", label="Rendement FCF / EV", sub_category="Rendements cash", source="screener", raw_value=fcf_ev_yield_val, unit="pct", period=last_yr or "TTM", formula="Free Cash Flow / Valeur d'entreprise × 100", substitution=sub_ratio(fcf["latest"], ev_calc, fcf_ev_yield_val, "pct", 100.0), steps=[_step("Free Cash Flow", fcf["latest"], "currency", cur, "FreeCashFlow"), _step("Valeur d'entreprise", ev_calc, "currency", cur, "EV")], screener_key="fcf_ev_yield_pct", history_5y=hist_ratio(lambda y: st_at(fcf, y), _ev_at, "pct", scale=100.0, num_label="Free Cash Flow", den_label="Valeur d'entreprise"))
    add("valuation", key="p_ncav", label="Price / NCAV (Net-Net Graham)", sub_category="Deep Value", source="screener", raw_value=p_ncav_val, unit="x", period=last_yr, formula="Capitalisation / (Actifs courants − Passif total)", substitution=sub_ratio(mcap, ncav_val, p_ncav_val, "x"), steps=[_step("Actifs courants", ca["latest"], "currency", cur, "CurrentAssets"), _step("Passif total", liab["latest"], "currency", cur, "TotalLiabilitiesNetMinorityInterest"), _step("NCAV", ncav_val, "currency", cur, "CA - TotalLiab")], screener_key="p_ncav", history_5y=hist_ratio(_mcap_at, lambda y: (st_at(ca, y) - st_at(liab, y)) if (st_at(ca, y) is not None and st_at(liab, y) is not None) else None, "x", num_label="Capitalisation", den_label="NCAV"))
    add("valuation", key="net_cash_to_mcap_pct", label="Trésorerie nette / Capitalisation", sub_category="Deep Value", source="screener", raw_value=net_cash_mcap_val, unit="pct", period=last_yr, formula="(Trésorerie − Dette totale) / Capitalisation × 100", substitution=sub_ratio(net_cash_latest, mcap, net_cash_mcap_val, "pct", 100.0), steps=[_step("Trésorerie", cash["latest"], "currency", cur, cash["key"]), _step("Dette totale", tot_debt["latest"], "currency", cur, "TotalDebt"), _step("Trésorerie nette", net_cash_latest, "currency", cur, "Cash - Debt"), _step("Capitalisation", mcap, "currency", cur, "market_cap")], screener_key="net_cash_to_mcap_pct", history_5y=hist_ratio(lambda y: (-_net_debt_at(y)) if _net_debt_at(y) is not None else None, _mcap_at, "pct", scale=100.0, num_label="Trésorerie nette", den_label="Capitalisation"))
    p_ffo_hist = hist_ratio(
        _mcap_at,
        lambda y: (st_at(ni, y) + abs(st_at(da, y))) if (st_at(ni, y) is not None and st_at(da, y) is not None) else None,
        "x",
        num_label="Capitalisation",
        den_label="FFO (Résultat net + |D&A|)",
    )
    p_ffo_last = next((p for p in reversed(p_ffo_hist) if p.get("raw_value") is not None), None)
    p_ffo_val = _num(scr_metrics.get("p_ffo"))
    if p_ffo_val is None and p_ffo_last:
        p_ffo_val = _num(p_ffo_last["raw_value"])
    add("valuation", key="p_ffo", label="Price / FFO (Foncières REIT)", sub_category="Sectoriel", source="screener", raw_value=p_ffo_val, unit="x", period=last_yr, formula="Capitalisation / (Résultat net + Amortissements & Dépréciations)", substitution=p_ffo_last["calculation"] if p_ffo_last else "", steps=p_ffo_last.get("steps") if p_ffo_last else [], history_5y=p_ffo_hist)

    # 3. Rentabilité & Marges
    _gm_cap, _gm_row = _num(cap.get("gross_margin_ttm")), _last_of_row(row_map.get("gross_m"))
    _om_cap, _om_row = _num(cap.get("op_margin_ttm")), _last_of_row(row_map.get("op_m"))
    _nm_cap, _nm_row = _num(cap.get("net_margin_ttm")), _last_of_row(row_map.get("net_m"))
    _roe_row, _roe_cap = _last_of_row(row_map.get("roe")), _num(cap.get("roe_ttm"))
    _roa_row, _roa_cap = _last_of_row(row_map.get("roa")), _num(cap.get("roa_ttm"))
    add("profitability", key="gross_margin_ttm", label="Marge brute (TTM / Dernier exercice)", sub_category="Marges", raw_value=_gm_cap if _gm_cap is not None else _gm_row, unit="pct", period="TTM", formula="Marge brute (GrossProfit) / Chiffre d'affaires × 100", substitution=sub_ratio(gp["latest"], rev["latest"], _gm_row, "pct", 100.0), screener_key="gross_margin_pct", history_5y=hist_ratio(lambda y: st_at(gp, y), lambda y: st_at(rev, y), "pct", scale=100.0, row_key="gross_m", num_label="Marge brute (GrossProfit)", den_label="Chiffre d'affaires"))
    add("profitability", key="ebitda_margin", label="Marge d'EBITDA", sub_category="Marges", raw_value=_last_of_row(row_map.get("ebitda_m")), unit="pct", period=last_yr, formula="EBITDA / Chiffre d'affaires × 100", substitution=sub_ratio(ebitda["latest"], rev["latest"], _last_of_row(row_map.get("ebitda_m")), "pct", 100.0), history_5y=hist_ratio(lambda y: st_at(ebitda, y), lambda y: st_at(rev, y), "pct", scale=100.0, row_key="ebitda_m", num_label="EBITDA", den_label="Chiffre d'affaires"))
    add("profitability", key="op_margin_ttm", label="Marge opérationnelle (EBIT)", sub_category="Marges", raw_value=_om_cap if _om_cap is not None else _om_row, unit="pct", period="TTM", formula="Résultat opérationnel / Chiffre d'affaires × 100", substitution=sub_ratio(opinc["latest"], rev["latest"], _om_row, "pct", 100.0), screener_key="op_margin_pct", history_5y=hist_ratio(lambda y: st_at(opinc, y), lambda y: st_at(rev, y), "pct", scale=100.0, row_key="op_m", num_label="Résultat opérationnel (EBIT)", den_label="Chiffre d'affaires"))
    add("profitability", key="net_margin_ttm", label="Marge nette", sub_category="Marges", raw_value=_nm_cap if _nm_cap is not None else _nm_row, unit="pct", period="TTM", formula="Résultat net / Chiffre d'affaires × 100", substitution=sub_ratio(ni["latest"], rev["latest"], _nm_row, "pct", 100.0), screener_key="net_margin_pct", history_5y=hist_ratio(lambda y: st_at(ni, y), lambda y: st_at(rev, y), "pct", scale=100.0, row_key="net_m", num_label="Résultat net", den_label="Chiffre d'affaires"))
    add("profitability", key="fcf_margin", label="Marge de Free Cash Flow", sub_category="Marges", raw_value=_last_of_row(row_map.get("fcf_m")), unit="pct", period=last_yr, formula="Free Cash Flow / Chiffre d'affaires × 100", substitution=sub_ratio(fcf["latest"], rev["latest"], _last_of_row(row_map.get("fcf_m")), "pct", 100.0), screener_key="fcf_margin_pct", history_5y=hist_ratio(lambda y: st_at(fcf, y), lambda y: st_at(rev, y), "pct", scale=100.0, row_key="fcf_m", num_label="Free Cash Flow", den_label="Chiffre d'affaires"))
    add("profitability", key="roe", label="ROE (Rentabilité financière)", sub_category="Rentabilité du capital", raw_value=_roe_row if _roe_row is not None else _roe_cap, unit="pct", period=last_yr or "TTM", formula="Résultat net / Capitaux propres moyens (N, N-1) × 100", substitution=sub_ratio(ni["latest"], eq["avg2"], _roe_row, "pct", 100.0), steps=[_step("Résultat net", ni["latest"], "currency", cur, "NetIncome"), _step("Capitaux propres N", eq["latest"], "currency", cur, "StockholdersEquity"), _step("Capitaux propres N-1", eq["prev"], "currency", cur, "StockholdersEquity"), _step("Moyenne CP", eq["avg2"], "currency", cur, "avg2")], screener_key="roe_pct", history_5y=hist_ratio(lambda y: st_at(ni, y), lambda y: st_avg2_at(eq, y), "pct", scale=100.0, row_key="roe", num_label="Résultat net", den_label="Capitaux propres moyens (N, N-1)"))
    roe_vals_5 = [v for v in ((row_map.get("roe") or {}).get("values") or [])[-5:] if _num(v) is not None]
    roe_5y_calc = round(sum(float(v) for v in roe_vals_5) / len(roe_vals_5), 2) if roe_vals_5 else None
    roe_5y_val = _num(scr_metrics.get("roe_5y_avg_pct")) if _num(scr_metrics.get("roe_5y_avg_pct")) is not None else roe_5y_calc
    roe_5y_sub = f"({' + '.join(f'{float(v):.1f}%' for v in roe_vals_5)}) / {len(roe_vals_5)} = {_fmt_val(roe_5y_val, 'pct')}" if (roe_vals_5 and roe_5y_val is not None) else ""
    roe_5y_hist = compute_rolling_roe_5y_history(history_years, ann_years, (row_map.get("roe") or {}).get("values") or [])
    add("profitability", key="roe_5y_avg_pct", label="ROE moyen 5 ans", sub_category="Rentabilité du capital", source="screener", raw_value=roe_5y_val, unit="pct", period="5A", formula="Moyenne arithmétique des ROE annuels sur les 5 derniers exercices", substitution=roe_5y_sub, screener_key="roe_5y_avg_pct", history_5y=roe_5y_hist)
    add("profitability", key="roa", label="ROA (Rentabilité économique)", sub_category="Rentabilité du capital", raw_value=_roa_row if _roa_row is not None else _roa_cap, unit="pct", period=last_yr or "TTM", formula="Résultat net / Actif total moyen (N, N-1) × 100", substitution=sub_ratio(ni["latest"], assets["avg2"], _roa_row, "pct", 100.0), history_5y=hist_ratio(lambda y: st_at(ni, y), lambda y: st_avg2_at(assets, y), "pct", scale=100.0, row_key="roa", num_label="Résultat net", den_label="Actif total moyen (N, N-1)"))
    cap_inv_v = _last_of_row(row_map.get("cap_inv"))
    tax_r_v = _last_of_row(row_map.get("tax_rate"))
    nopat_est = ebit["latest"] * (1.0 - max(0.0, min(0.5, (tax_r_v or 21.0) / 100.0))) if ebit["latest"] is not None else None

    def _nopat_at(yr: str) -> float | None:
        ev = st_at(ebit, yr)
        if ev is None:
            return None
        tr = row_at("tax_rate", yr)
        return ev * (1.0 - max(0.0, min(0.5, (tr if tr is not None else 21.0) / 100.0)))

    add("profitability", key="roic", label="ROIC (Retour sur capital investi)", sub_category="Rentabilité du capital", raw_value=_last_of_row(row_map.get("roic")), unit="pct", period=last_yr, formula="NOPAT / Capital investi × 100  avec NOPAT = EBIT × (1 − Taux d'impôt)", substitution=sub_ratio(nopat_est, cap_inv_v, _last_of_row(row_map.get("roic")), "pct", 100.0), steps=[_step("EBIT", ebit["latest"], "currency", cur, ebit["key"]), _step("Taux d'impôt effectif", tax_r_v, "pct", "", "tax_rate"), _step("NOPAT estimé", nopat_est, "currency", cur, "NOPAT"), _step("Capital investi", cap_inv_v, "currency", cur, "cap_inv")], screener_key="roic_pct", history_5y=hist_ratio(_nopat_at, lambda y: row_at("cap_inv", y), "pct", scale=100.0, row_key="roic", num_label="NOPAT estimé", den_label="Capital investi"))
    add("profitability", key="croic", label="CROIC (FCF / Capital investi)", sub_category="Rentabilité du capital", raw_value=_last_of_row(row_map.get("croic")), unit="pct", period=last_yr, formula="Free Cash Flow / Capital investi × 100", substitution=sub_ratio(fcf["latest"], cap_inv_v, _last_of_row(row_map.get("croic")), "pct", 100.0), history_5y=hist_ratio(lambda y: st_at(fcf, y), lambda y: row_at("cap_inv", y), "pct", scale=100.0, row_key="croic", num_label="Free Cash Flow", den_label="Capital investi"))
    roiic_3y_hist = compute_roiic_3y_history(history_years, ann_years, nopat_at=_nopat_at, cap_inv_at=lambda y: row_at("cap_inv", y))
    roiic_3y_last = next((p for p in reversed(roiic_3y_hist) if p.get("raw_value") is not None), None)
    roiic_3y_val = _num(scr_metrics.get("roiic_3y_pct"))
    if roiic_3y_val is None and roiic_3y_last:
        roiic_3y_val = _num(roiic_3y_last["raw_value"])
    add("profitability", key="roiic_3y_pct", label="ROIIC 3 ans (Rendement incrémental)", sub_category="Rentabilité du capital", source="screener", raw_value=roiic_3y_val, unit="pct", period="3A", formula="ΔNOPAT (3 ans) / ΔCapital investi (3 ans) × 100", substitution=roiic_3y_last["calculation"] if roiic_3y_last else "", steps=roiic_3y_last.get("steps") if roiic_3y_last else [], history_5y=roiic_3y_hist)
    gp_assets_val = _num(scr_metrics.get("gp_to_assets_pct"))
    if gp_assets_val is None and gp["latest"] is not None and assets["avg2"] and assets["avg2"] > 0:
        gp_assets_val = round((gp["latest"] / assets["avg2"]) * 100.0, 2)
    fcf_ni_val = _num(scr_metrics.get("fcf_to_ni_pct"))
    if fcf_ni_val is None and fcf["latest"] is not None and ni["latest"] and ni["latest"] > 0:
        fcf_ni_val = round((fcf["latest"] / ni["latest"]) * 100.0, 2)
    add("profitability", key="gp_to_assets_pct", label="Novy-Marx (Marge brute / Actifs)", sub_category="Qualité académique", source="screener", raw_value=gp_assets_val, unit="pct", period=last_yr, formula="GrossProfit / Actif total moyen × 100", substitution=sub_ratio(gp["latest"], assets["avg2"], gp_assets_val, "pct", 100.0), steps=[_step("Marge brute (GrossProfit)", gp["latest"], "currency", cur, "GrossProfit"), _step("Actif total moyen", assets["avg2"], "currency", cur, "TotalAssets avg2")], screener_key="gp_to_assets_pct", history_5y=hist_ratio(lambda y: st_at(gp, y), lambda y: st_avg2_at(assets, y), "pct", scale=100.0, num_label="Marge brute (GrossProfit)", den_label="Actif total moyen"))
    add("profitability", key="fcf_to_ni_pct", label="Conversion Cash (FCF / Résultat net)", sub_category="Qualité cash", source="screener", raw_value=fcf_ni_val, unit="pct", period=last_yr, formula="Free Cash Flow / Résultat net × 100", substitution=sub_ratio(fcf["latest"], ni["latest"], fcf_ni_val, "pct", 100.0), steps=[_step("Free Cash Flow", fcf["latest"], "currency", cur, "FreeCashFlow"), _step("Résultat net", ni["latest"], "currency", cur, "NetIncome")], screener_key="fcf_to_ni_pct", history_5y=hist_ratio(lambda y: st_at(fcf, y), lambda y: st_at(ni, y), "pct", scale=100.0, num_label="Free Cash Flow", den_label="Résultat net"))
    rev_yoy_hist = _hist_yoy(rev, "CA", "currency")
    rule40_hist = compute_rule_of_40_history(history_years, rev_yoy_hist=rev_yoy_hist, fcf_margin_at=lambda y: row_at("fcf_m", y))
    rule40_last = next((p for p in reversed(rule40_hist) if p.get("raw_value") is not None), None)
    rule40_val = _num(scr_metrics.get("rule_of_40_pct"))
    if rule40_val is None and rule40_last:
        rule40_val = _num(rule40_last["raw_value"])
    add("profitability", key="rule_of_40_pct", label="Rule of 40 (Croissance CA + Marge FCF)", sub_category="Croissance rentable", source="screener", raw_value=rule40_val, unit="pct", period="TTM", formula="Croissance CA YoY (%) + Marge FCF (%)", substitution=rule40_last["calculation"] if rule40_last else "", steps=rule40_last.get("steps") if rule40_last else [], history_5y=rule40_hist)
    def _fcf_sbc_margin_at(yr: str) -> float | None:
        v_fcf, v_rev = st_at(fcf, yr), st_at(rev, yr)
        v_sbc = st_at(sbc, yr)
        if v_fcf is None or not v_rev or v_rev <= 0:
            return None
        return round(((v_fcf - abs(v_sbc or 0.0)) / v_rev) * 100.0, 2)

    rule40_sbc_hist = compute_rule_of_40_history(history_years, rev_yoy_hist=rev_yoy_hist, fcf_margin_at=_fcf_sbc_margin_at)
    rule40_sbc_last = next((p for p in reversed(rule40_sbc_hist) if p.get("raw_value") is not None), None)
    rule40_sbc_val = _num(scr_metrics.get("rule_of_40_sbc_adj_pct"))
    if rule40_sbc_val is None and rule40_sbc_last:
        rule40_sbc_val = _num(rule40_sbc_last["raw_value"])
    add("profitability", key="rule_of_40_sbc_adj_pct", label="Rule of 40 ajustée SBC", sub_category="Croissance rentable", source="screener", raw_value=rule40_sbc_val, unit="pct", period="TTM", formula="Croissance CA YoY (%) + (FCF − SBC) / CA × 100", substitution=rule40_sbc_last["calculation"] if rule40_sbc_last else "", steps=rule40_sbc_last.get("steps") if rule40_sbc_last else [], history_5y=rule40_sbc_hist)

    def _tangible_eq_at(yr: str) -> float | None:
        v_tbv = st_at(tbv, yr)
        if v_tbv is not None and v_tbv > 0:
            return v_tbv
        v_eq = st_at(eq, yr)
        if v_eq is None:
            return None
        te = v_eq - abs(st_at(goodwill, yr) or 0.0) - abs(st_at(intangibles, yr) or 0.0)
        return te if te > 0 else None

    rotce_hist = hist_ratio(lambda y: st_at(ni, y), _tangible_eq_at, "pct", scale=100.0, num_label="Résultat net", den_label="Capitaux propres tangibles")
    rotce_last = next((p for p in reversed(rotce_hist) if p.get("raw_value") is not None), None)
    rotce_val = _num(scr_metrics.get("rotce_pct"))
    if rotce_val is None and rotce_last:
        rotce_val = _num(rotce_last["raw_value"])
    add("profitability", key="rotce_pct", label="ROTCE (Banques / Financières)", sub_category="Sectoriel", source="screener", raw_value=rotce_val, unit="pct", period=last_yr, formula="Résultat net / Capitaux propres tangibles × 100", substitution=rotce_last["calculation"] if rotce_last else "", steps=rotce_last.get("steps") if rotce_last else [], history_5y=rotce_hist)

    # 4. Croissance & Dynamique
    rev_cagr_3_hist = _hist_cagr(rev, 3, "CA", "currency")
    rev_cagr_5_hist = _hist_cagr(rev, 5, "CA", "currency")
    eps_cagr_3_hist = _hist_cagr(eps, 3, "BPA", "per_share")
    eps_cagr_5_hist = _hist_cagr(eps, 5, "BPA", "per_share")
    op_exp_hist = _hist_op_margin_exp()

    def _last_hist_pt(hist_list: list[dict[str, Any]]) -> dict[str, Any] | None:
        for pt in reversed(hist_list):
            if pt.get("raw_value") is not None:
                return pt
        return None

    rc3_last = _last_hist_pt(rev_cagr_3_hist)
    rc5_last = _last_hist_pt(rev_cagr_5_hist)
    ec3_last = _last_hist_pt(eps_cagr_3_hist)
    ec5_last = _last_hist_pt(eps_cagr_5_hist)
    opx_last = _last_hist_pt(op_exp_hist)

    rc3_val = _num(_get_screener_val(screener_row, "rev_cagr_3y_pct"))
    if rc3_val is None and rc3_last:
        rc3_val = _num(rc3_last["raw_value"])
    rc5_val = _num(scr_metrics.get("rev_cagr_5y_pct"))
    if rc5_val is None and rc5_last:
        rc5_val = _num(rc5_last["raw_value"])
    ec3_val = _num(_get_screener_val(screener_row, "eps_cagr_3y_pct"))
    if ec3_val is None and ec3_last:
        ec3_val = _num(ec3_last["raw_value"])
    ec5_val = _num(scr_metrics.get("eps_cagr_5y_pct"))
    if ec5_val is None and ec5_last:
        ec5_val = _num(ec5_last["raw_value"])
    opx_val = _num(scr_metrics.get("op_margin_expansion_pct"))
    if opx_val is None and opx_last:
        opx_val = _num(opx_last["raw_value"])

    add("growth", key="rev_growth_q_yoy", label="Croissance CA trimestriel YoY", sub_category="Chiffre d'affaires", raw_value=_num(cap.get("rev_growth_q_yoy")), unit="pct", period="Trim. YoY", formula="Highlights.QuarterlyRevenueGrowthYOY (historique : croissance annuelle CA YoY)", screener_key="rev_yoy_pct", history_5y=_hist_yoy(rev, "CA", "currency"))
    add("growth", key="rev_cagr_3y_pct", label="CAGR Chiffre d'affaires 3 ans", sub_category="Chiffre d'affaires", source="screener", raw_value=rc3_val, unit="pct", period="3A", formula="((CA_N / CA_N-3)^(1/3) − 1) × 100", substitution=rc3_last["calculation"] if rc3_last else "", steps=rc3_last.get("steps") if rc3_last else [], screener_key="rev_cagr_3y_pct", history_5y=rev_cagr_3_hist)
    add("growth", key="rev_cagr_5y_pct", label="CAGR Chiffre d'affaires 5 ans", sub_category="Chiffre d'affaires", source="screener", raw_value=rc5_val, unit="pct", period="5A", formula="((CA_N / CA_N-5)^(1/5) − 1) × 100", substitution=rc5_last["calculation"] if rc5_last else "", steps=rc5_last.get("steps") if rc5_last else [], screener_key="rev_cagr_5y_pct", history_5y=rev_cagr_5_hist)
    add("growth", key="eps_growth_q_yoy", label="Croissance BPA trimestriel YoY", sub_category="Bénéfices", raw_value=_num(cap.get("eps_growth_q_yoy")), unit="pct", period="Trim. YoY", formula="Highlights.QuarterlyEarningsGrowthYOY (historique : croissance annuelle BPA YoY)", screener_key="eps_q_yoy_pct", history_5y=_hist_yoy(eps, "BPA", "per_share"))
    add("growth", key="eps_cagr_3y_pct", label="CAGR BPA 3 ans", sub_category="Bénéfices", source="screener", raw_value=ec3_val, unit="pct", period="3A", formula="((BPA_N / BPA_N-3)^(1/3) − 1) × 100", substitution=ec3_last["calculation"] if ec3_last else "", steps=ec3_last.get("steps") if ec3_last else [], screener_key="eps_cagr_3y_pct", history_5y=eps_cagr_3_hist)
    add("growth", key="eps_cagr_5y_pct", label="CAGR BPA 5 ans", sub_category="Bénéfices", source="screener", raw_value=ec5_val, unit="pct", period="5A", formula="((BPA_N / BPA_N-5)^(1/5) − 1) × 100", substitution=ec5_last["calculation"] if ec5_last else "", steps=ec5_last.get("steps") if ec5_last else [], screener_key="eps_cagr_5y_pct", history_5y=eps_cagr_5_hist)
    add("growth", key="op_margin_expansion_pct", label="Expansion marge opérationnelle (1A)", sub_category="Levier opérationnel", source="dossier", raw_value=opx_val, unit="pct", period="1A", formula="Marge EBIT_N − Marge EBIT_N-1 (en points de %)", substitution=opx_last["calculation"] if opx_last else "", steps=opx_last.get("steps") if opx_last else [], history_5y=op_exp_hist)
    add("growth", key="sue_score", label="PEAD / SUE (Surprise bénéficiaire normalisée)", sub_category="Surprises BPA", source="screener", raw_value=_num(scr_metrics.get("sue_score")), unit="num", period="Dernier trim.", formula="(BPA réel − Consensus) / Écart-type historique des surprises")

    # 5. Bilan, Solvabilité & Cash-Flow

    add("solvency_cashflow", key="nd_ebitda", label="Dette nette / EBITDA", sub_category="Endettement", raw_value=_last_of_row(row_map.get("nd_ebitda")), unit="x", period=last_yr, formula="(Dette totale − Trésorerie) / EBITDA", substitution=sub_ratio(eff_net_debt, ebitda["latest"], _last_of_row(row_map.get("nd_ebitda")), "x"), screener_key="net_debt_ebitda", history_5y=hist_ratio(_net_debt_at, lambda y: st_at(ebitda, y), "x", row_key="nd_ebitda", num_label="Dette nette", den_label="EBITDA"))
    add("solvency_cashflow", key="debt_eq", label="Dette / Capitaux propres (Gearing)", sub_category="Endettement", raw_value=_last_of_row(row_map.get("debt_eq")), unit="pct", period=last_yr, formula="Dette totale / Capitaux propres × 100", substitution=sub_ratio(tot_debt["latest"], eq["latest"], _last_of_row(row_map.get("debt_eq")), "pct", 100.0), screener_key="debt_to_equity_pct", history_5y=hist_ratio(lambda y: st_at(tot_debt, y), lambda y: st_at(eq, y), "pct", scale=100.0, row_key="debt_eq", num_label="Dette totale", den_label="Capitaux propres"))
    add("solvency_cashflow", key="debt_assets", label="Dette / Actifs totaux", sub_category="Endettement", raw_value=_last_of_row(row_map.get("debt_assets")), unit="pct", period=last_yr, formula="Dette totale / Actifs totaux × 100", substitution=sub_ratio(tot_debt["latest"], assets["latest"], _last_of_row(row_map.get("debt_assets")), "pct", 100.0), history_5y=hist_ratio(lambda y: st_at(tot_debt, y), lambda y: st_at(assets, y), "pct", scale=100.0, row_key="debt_assets", num_label="Dette totale", den_label="Actifs totaux"))
    add("solvency_cashflow", key="curr_r", label="Liquidité générale (Current Ratio)", sub_category="Liquidité bilan", raw_value=_last_of_row(row_map.get("curr_r")), unit="x", period=last_yr, formula="Actifs courants / Passifs courants", substitution=sub_ratio(ca["latest"], cl["latest"], _last_of_row(row_map.get("curr_r")), "x"), screener_key="current_ratio", history_5y=hist_ratio(lambda y: st_at(ca, y), lambda y: st_at(cl, y), "x", row_key="curr_r", num_label="Actifs courants", den_label="Passifs courants"))
    add("solvency_cashflow", key="quick_r", label="Liquidité restreinte (Quick Ratio)", sub_category="Liquidité bilan", raw_value=_last_of_row(row_map.get("quick_r")), unit="x", period=last_yr, formula="(Trésorerie + Créances clients) / Passifs courants", history_5y=hist_ratio(lambda y: ((st_at(cash, y) or 0.0) + (st_at(rec, y) or 0.0)) if (st_at(cash, y) is not None or st_at(rec, y) is not None) else None, lambda y: st_at(cl, y), "x", row_key="quick_r", num_label="Trésorerie + Créances clients", den_label="Passifs courants"))
    ie_abs = abs(int_exp["latest"]) if int_exp["latest"] is not None else None
    add("solvency_cashflow", key="cov_ebit", label="Couverture des intérêts (EBIT / Intérêts)", sub_category="Couverture", raw_value=_last_of_row(row_map.get("cov_ebit")), unit="x", period=last_yr, formula="EBIT / |Charges d'intérêts|", substitution=sub_ratio(ebit["latest"], ie_abs, _last_of_row(row_map.get("cov_ebit")), "x"), screener_key="interest_coverage", history_5y=hist_ratio(lambda y: st_at(ebit, y), lambda y: abs(st_at(int_exp, y)) if st_at(int_exp, y) is not None else None, "x", row_key="cov_ebit", num_label="EBIT", den_label="|Charges d'intérêts|"))
    add("solvency_cashflow", key="cov_ebitda", label="Couverture par l'EBITDA", sub_category="Couverture", raw_value=_last_of_row(row_map.get("cov_ebitda")), unit="x", period=last_yr, formula="EBITDA / |Charges d'intérêts|", substitution=sub_ratio(ebitda["latest"], ie_abs, _last_of_row(row_map.get("cov_ebitda")), "x"), history_5y=hist_ratio(lambda y: st_at(ebitda, y), lambda y: abs(st_at(int_exp, y)) if st_at(int_exp, y) is not None else None, "x", row_key="cov_ebitda", num_label="EBITDA", den_label="|Charges d'intérêts|"))
    add("solvency_cashflow", key="cost_debt", label="Coût apparent de la dette", sub_category="Couverture", raw_value=_last_of_row(row_map.get("cost_debt")), unit="pct", period=last_yr, formula="|Charges d'intérêts| / Dette moyenne (N, N-1) × 100", substitution=sub_ratio(ie_abs, tot_debt["avg2"], _last_of_row(row_map.get("cost_debt")), "pct", 100.0), history_5y=hist_ratio(lambda y: abs(st_at(int_exp, y)) if st_at(int_exp, y) is not None else None, lambda y: st_avg2_at(tot_debt, y), "pct", scale=100.0, row_key="cost_debt", num_label="|Charges d'intérêts|", den_label="Dette moyenne (N, N-1)"))
    capex_cfo_val = _num(scr_metrics.get("capex_to_cfo_pct"))
    if capex_cfo_val is None and capex["latest"] is not None and ocf["latest"] and ocf["latest"] > 0:
        capex_cfo_val = round((abs(capex["latest"]) / ocf["latest"]) * 100.0, 2)
    tata_val = _num(scr_metrics.get("tata_accruals_pct"))
    if tata_val is None and ni["latest"] is not None and ocf["latest"] is not None and assets["latest"] and assets["latest"] > 0:
        tata_val = round(((ni["latest"] - ocf["latest"]) / assets["latest"]) * 100.0, 2)
    add("solvency_cashflow", key="capex_to_cfo_pct", label="Intensité capitalistique (Capex / CFO)", sub_category="Cash-Flow", source="screener", raw_value=capex_cfo_val, unit="pct", period=last_yr, formula="|Capex| / Flux de trésorerie opérationnel × 100", substitution=sub_ratio(abs(capex["latest"]) if capex["latest"] is not None else None, ocf["latest"], capex_cfo_val, "pct", 100.0), steps=[_step("|Capex|", abs(capex["latest"]) if capex["latest"] is not None else None, "currency", cur, "CapitalExpenditure"), _step("Flux opérationnel (CFO)", ocf["latest"], "currency", cur, "OperatingCashFlow")], screener_key="capex_to_cfo_pct", history_5y=hist_ratio(lambda y: abs(st_at(capex, y)) if st_at(capex, y) is not None else None, lambda y: st_at(ocf, y), "pct", scale=100.0, num_label="|Capex|", den_label="Flux opérationnel (CFO)"))
    add("solvency_cashflow", key="tata_accruals_pct", label="Accruals TATA (Sloan)", sub_category="Qualité comptable", source="screener", raw_value=tata_val, unit="pct", period=last_yr, formula="(Résultat net − Flux opérationnel) / Actif total × 100", substitution=sub_ratio((ni["latest"] - ocf["latest"]) if (ni["latest"] is not None and ocf["latest"] is not None) else None, assets["latest"], tata_val, "pct", 100.0), steps=[_step("Résultat net", ni["latest"], "currency", cur, "NetIncome"), _step("Flux opérationnel (CFO)", ocf["latest"], "currency", cur, "OperatingCashFlow"), _step("Actif total", assets["latest"], "currency", cur, "TotalAssets")], screener_key="tata_accruals_pct", history_5y=hist_ratio(lambda y: (st_at(ni, y) - st_at(ocf, y)) if (st_at(ni, y) is not None and st_at(ocf, y) is not None) else None, lambda y: st_at(assets, y), "pct", scale=100.0, num_label="Résultat net − Flux opérationnel", den_label="Actif total"))
    ltv_hist = hist_ratio(_net_debt_at, lambda y: st_at(assets, y), "pct", scale=100.0, num_label="Dette nette", den_label="Actif total")
    add("solvency_cashflow", key="ltv_pct", label="Loan-to-Value (LTV Foncières)", sub_category="Sectoriel", source="screener", raw_value=_num(scr_metrics.get("ltv_pct")), unit="pct", period=last_yr, formula="Dette nette / Actifs immobiliers (ou Actif total) × 100", history_5y=ltv_hist)
    for k, lbl, form in (
        ("dsi", "Jours de stock (DSI)", "Stocks moyens / |Coût des ventes| × 365"),
        ("dso", "Délai clients (DSO)", "Créances moyennes / CA × 365"),
        ("dpo", "Délai fournisseurs (DPO)", "Dettes fournisseurs moyennes / |Coût des ventes| × 365"),
        ("ccc", "Cycle de conversion encaisse (CCC)", "DSI + DSO − DPO (− Produits constatés d'avance)"),
        ("asset_turn", "Rotation des actifs", "Chiffre d'affaires / Actif total moyen"),
        ("sga_rev", "Frais généraux (SG&A) / CA", "|SG&A| / Chiffre d'affaires × 100"),
    ):
        unit_k = "days" if k in ("dsi", "dso", "dpo", "ccc") else ("x" if k == "asset_turn" else "pct")
        if k == "dsi":
            h_eff = hist_ratio(lambda y: st_avg2_at(inv, y), lambda y: abs(st_at(cost_rev, y)) if st_at(cost_rev, y) is not None else None, "days", scale=365.0, row_key="dsi", num_label="Stocks moyens", den_label="|Coût des ventes|")
        elif k == "dso":
            h_eff = hist_ratio(lambda y: st_avg2_at(rec, y), lambda y: st_at(rev, y), "days", scale=365.0, row_key="dso", num_label="Créances moyennes", den_label="Chiffre d'affaires")
        elif k == "dpo":
            h_eff = hist_ratio(lambda y: st_avg2_at(ap, y), lambda y: abs(st_at(cost_rev, y)) if st_at(cost_rev, y) is not None else None, "days", scale=365.0, row_key="dpo", num_label="Dettes fournisseurs moyennes", den_label="|Coût des ventes|")
        elif k == "ccc":
            h_eff = _hist_ccc()
        elif k == "asset_turn":
            h_eff = hist_ratio(lambda y: st_at(rev, y), lambda y: st_avg2_at(assets, y), "x", row_key="asset_turn", num_label="Chiffre d'affaires", den_label="Actif total moyen")
        else:
            h_eff = hist_ratio(lambda y: abs(st_at(sga, y)) if st_at(sga, y) is not None else None, lambda y: st_at(rev, y), "pct", scale=100.0, row_key="sga_rev", num_label="|Frais généraux (SG&A)|", den_label="Chiffre d'affaires")
        add("solvency_cashflow", key=k, label=lbl, sub_category="Efficacité & BFR", raw_value=_last_of_row(row_map.get(k)), unit=unit_k, period=last_yr, formula=form, history_5y=h_eff)

    # 6. Distribution & Actionnaire
    div_yield_hist = hist_ratio(lambda y: abs(st_at(div_paid, y)) if st_at(div_paid, y) is not None else None, _mcap_at, "pct", scale=100.0, num_label="Dividendes payés", den_label="Capitalisation")
    buyback_yield_hist = hist_ratio(lambda y: (-st_at(repurch, y)) if st_at(repurch, y) is not None else None, _mcap_at, "pct", scale=100.0, num_label="Rachats nets d'actions", den_label="Capitalisation")
    buyback_last = next((p for p in reversed(buyback_yield_hist) if p.get("raw_value") is not None), None)
    buyback_val = _num(scr_metrics.get("buyback_yield_pct"))
    if buyback_val is None and buyback_last:
        buyback_val = _num(buyback_last["raw_value"])
    sh_yield_hist = compute_shareholder_yield_history(history_years, div_yield_hist=div_yield_hist, buyback_yield_hist=buyback_yield_hist)
    sh_yield_last = next((p for p in reversed(sh_yield_hist) if p.get("raw_value") is not None), None)
    sh_yield_val = _num(scr_metrics.get("shareholder_yield_pct"))
    if sh_yield_val is None and sh_yield_last:
        sh_yield_val = _num(sh_yield_last["raw_value"])
    add("distribution", key="dividend_yield_pct", label="Rendement du dividende", sub_category="Dividendes", raw_value=_num(cap.get("dividend_yield_pct")), unit="pct", period="TTM", formula="Dividende annuel par action / Cours × 100 (historique : |Dividendes payés| / Capitalisation × 100)", screener_key="dividend_yield_pct", history_5y=div_yield_hist)
    add("distribution", key="payout_ni", label="Payout Ratio (sur Résultat net)", sub_category="Dividendes", raw_value=_last_of_row(row_map.get("payout_ni")), unit="pct", period=last_yr, formula="|Dividendes payés| / Résultat net × 100", substitution=sub_ratio(abs(div_paid["latest"]) if div_paid["latest"] is not None else None, ni["latest"], _last_of_row(row_map.get("payout_ni")), "pct", 100.0), screener_key="payout_ratio_pct", history_5y=hist_ratio(lambda y: abs(st_at(div_paid, y)) if st_at(div_paid, y) is not None else None, lambda y: st_at(ni, y), "pct", scale=100.0, row_key="payout_ni", num_label="|Dividendes payés|", den_label="Résultat net"))
    add("distribution", key="payout_fcf", label="Cash Payout Ratio (sur FCF)", sub_category="Dividendes", raw_value=_last_of_row(row_map.get("payout_fcf")), unit="pct", period=last_yr, formula="|Dividendes payés| / Free Cash Flow × 100", substitution=sub_ratio(abs(div_paid["latest"]) if div_paid["latest"] is not None else None, fcf["latest"], _last_of_row(row_map.get("payout_fcf")), "pct", 100.0), screener_key="fcf_payout_pct", history_5y=hist_ratio(lambda y: abs(st_at(div_paid, y)) if st_at(div_paid, y) is not None else None, lambda y: st_at(fcf, y), "pct", scale=100.0, row_key="payout_fcf", num_label="|Dividendes payés|", den_label="Free Cash Flow"))
    add("distribution", key="buyback_yield_pct", label="Rendement rachats d'actions (Buyback Yield)", sub_category="Rachats", source="screener", raw_value=buyback_val, unit="pct", period=last_yr, formula="Rachats nets d'actions / Capitalisation × 100", substitution=buyback_last["calculation"] if buyback_last else "", steps=buyback_last.get("steps") if buyback_last else [], history_5y=buyback_yield_hist)
    add("distribution", key="shareholder_yield_pct", label="Shareholder Yield (Dividende + Rachats)", sub_category="Actionnaire", source="screener", raw_value=sh_yield_val, unit="pct", period=last_yr, formula="Rendement dividende (%) + Buyback Yield (%)", substitution=sh_yield_last["calculation"] if sh_yield_last else "", steps=sh_yield_last.get("steps") if sh_yield_last else [], history_5y=sh_yield_hist)
    net_payout_hist = sh_yield_hist
    net_payout_last = sh_yield_last
    net_payout_val = _num(scr_metrics.get("net_payout_yield_pct"))
    if net_payout_val is None and net_payout_last:
        net_payout_val = _num(net_payout_last["raw_value"])
    chowder_hist, div_up_hist = compute_dividend_series_histories(
        history_years,
        stmt_years,
        st_at=st_at,
        div_paid=div_paid,
        shares_at=_shares_at,
        div_yield_hist=div_yield_hist,
    )
    chowder_last = next((p for p in reversed(chowder_hist) if p.get("raw_value") is not None), None)
    div_up_last = next((p for p in reversed(div_up_hist) if p.get("raw_value") is not None), None)
    chowder_val = _num(scr_metrics.get("chowder_score"))
    if chowder_val is None and chowder_last:
        chowder_val = _num(chowder_last["raw_value"])
    div_up_val = _num(scr_metrics.get("div_up_5y"))
    if div_up_val is None and div_up_last:
        div_up_val = _num(div_up_last["raw_value"])
    add("distribution", key="net_payout_yield_pct", label="Net Payout Yield (Boudoukh)", sub_category="Actionnaire", source="screener", raw_value=net_payout_val, unit="pct", period=last_yr, formula="(Dividendes + Rachats − Émissions) / Capitalisation × 100", substitution=net_payout_last["calculation"] if net_payout_last else "", steps=net_payout_last.get("steps") if net_payout_last else [], history_5y=net_payout_hist)
    add("distribution", key="chowder_score", label="Règle de Chowder", sub_category="Dividendes", source="screener", raw_value=chowder_val, unit="num", period="5A", formula="Rendement dividende (%) + CAGR Dividende 5 ans (%)", substitution=chowder_last["calculation"] if chowder_last else "", steps=chowder_last.get("steps") if chowder_last else [], history_5y=chowder_hist)
    add("distribution", key="div_up_5y", label="Dividende croissant 5 ans consécutifs", sub_category="Régularité", source="screener", raw_value=div_up_val, unit="bool", period="5A", formula="DPS_t > DPS_t-1 sur les 5 derniers exercices", substitution=div_up_last["calculation"] if div_up_last else "", steps=div_up_last.get("steps") if div_up_last else [], history_5y=div_up_hist)

    # 7. Scores Qualitatifs & Forensiques (IH, Piotroski, Altman + 31 Uncle Stock + Screener)
    ih_obj = ann_tbl.get("ih_score") or {}
    pio_obj = ann_tbl.get("piotroski") or {}
    alt_obj = ann_tbl.get("altman") or {}
    add("scores", key="ih_score", label="IH Score (Qualité /9)", sub_category="Scores monClair", source="scores", raw_value=_num(ih_obj.get("latest_score")), unit="score", period=last_yr, formula="Somme de 9 critères (CA↗, EBIT↗, EBT↗, ROIC≥10%, ROCE≥18%, CROIC≥10%, Semi-vol≤18%, Couv. EBITDA≥4, Coût dette≤4.5%)", substitution=f"{ih_obj.get('latest_score')} / 9 ({ih_obj.get('quality_label') or '—'})" if ih_obj.get("latest_score") is not None else "", screener_key="ih_score", history_5y=_hist_score_criteria(ih_obj, "score", "IH Score", " / 9"))
    add("scores", key="piotroski_f", label="Piotroski F-Score (/9)", sub_category="Scores académiques", source="scores", raw_value=_num(pio_obj.get("latest_score")), unit="int", period=last_yr, formula="Somme de 9 signaux binaires (Rentabilité 4 + Levier/Liquidité 3 + Efficacité 2)", substitution=f"{pio_obj.get('latest_score')} / 9" if pio_obj.get("latest_score") is not None else "", screener_key="piotroski_f", history_5y=_hist_score_criteria(pio_obj, "int", "Piotroski F-Score", " / 9"))
    add("scores", key="altman_z", label="Altman Z-Score", sub_category="Risque faillite", source="scores", raw_value=_num(alt_obj.get("latest_score")), unit="score", period=last_yr, formula="1,2·X1 + 1,4·X2 + 3,3·X3 + 0,6·X4 + 1,0·X5", substitution=f"Z = {alt_obj.get('latest_score')} ({alt_obj.get('zone') or '—'})" if alt_obj.get("latest_score") is not None else "", screener_key="altman_z", history_5y=_hist_score_criteria(alt_obj, "score", "Altman Z-Score"))
    alt_dp_hist = compute_altman_z_double_prime_history(
        history_years,
        st_at=st_at,
        ca=ca,
        cl=cl,
        assets=assets,
        ret_earn=ret_earn,
        ebit=ebit,
        eq=eq,
        liab=liab,
    )
    alt_dp_last = next((p for p in reversed(alt_dp_hist) if p.get("raw_value") is not None), None)
    alt_dp_val = _num(scr_metrics.get("altman_z_double_prime"))
    if alt_dp_val is None and alt_dp_last:
        alt_dp_val = _num(alt_dp_last["raw_value"])
    add("scores", key="altman_z_double_prime", label="Altman Z''-Score (Hors industrie)", sub_category="Risque faillite", source="screener", raw_value=alt_dp_val, unit="score", period=last_yr, formula="6,56·X1 + 3,26·X2 + 6,72·X3 + 1,05·X4", substitution=alt_dp_last["calculation"] if alt_dp_last else "", steps=alt_dp_last.get("steps") if alt_dp_last else [], history_5y=alt_dp_hist)
    fs_hist = compute_fs_score_10_history(
        history_years,
        stmt_years,
        st_at=st_at,
        ni=ni,
        fcf=fcf,
        ocf=ocf,
        assets=assets,
        lt_debt=lt_debt,
        ca=ca,
        cl=cl,
        shares_at=_shares_at,
        repurch=repurch,
        gp=gp,
        rev=rev,
    )
    fs_last = next((p for p in reversed(fs_hist) if p.get("raw_value") is not None), None)
    fs_val = _num(scr_metrics.get("fs_score_10"))
    if fs_val is None and fs_last:
        fs_val = _num(fs_last["raw_value"])
    add("scores", key="fs_score_10", label="Mohanram / FS-Score (/10)", sub_category="Scores académiques", source="screener", raw_value=fs_val, unit="int", period=last_yr, formula="Score composite fondamental sur 10 critères", substitution=fs_last["calculation"] if fs_last else "", steps=fs_last.get("steps") if fs_last else [], history_5y=fs_hist)

    us_scores_hist = compute_uncle_stock_scores_history_5y(
        dossier,
        history_years,
        price_at=_price_at,
        mcap_at=_mcap_at,
        shares_at=_shares_at,
        row_at=row_at,
        div_yield_at=lambda y: round((abs(st_at(div_paid, y)) / _mcap_at(y)) * 100.0, 2) if (st_at(div_paid, y) is not None and _mcap_at(y) and _mcap_at(y) > 0) else None,
    )
    us_scores = (dossier.get("uncle_stock_scores") or {}).get("items") or []
    for item in us_scores:
        if not isinstance(item, dict):
            continue
        ver = item.get("verified") or {}
        doc = item.get("documented") or {}
        val_v = ver.get("final_score") if ver.get("final_score") is not None else ver.get("display_value")
        steps_s: list[dict[str, str]] = []
        for crit in (ver.get("criteria") or ver.get("components") or [])[:30]:
            if not isinstance(crit, dict):
                continue
            c_lbl = str(crit.get("name") or crit.get("label") or crit.get("id") or "")
            c_in = crit.get("input")
            c_contrib = crit.get("contribution")
            c_weight = crit.get("weight")
            c_trans = crit.get("transformed_input")
            if c_in is not None or c_contrib is not None:
                in_s = f"{c_in:.4g}" if isinstance(c_in, (int, float)) else str(c_in if c_in is not None else "—")
                contrib_s = f"{c_contrib:+.2f} pts" if isinstance(c_contrib, (int, float)) else (str(c_contrib) if c_contrib is not None else "")
                val_str = f"{in_s}  ({contrib_s})" if contrib_s else in_s
                meta_parts: list[str] = []
                if c_weight is not None:
                    meta_parts.append(f"poids={c_weight:g}" if isinstance(c_weight, (int, float)) else f"poids={c_weight}")
                if c_trans is not None:
                    meta_parts.append(f"transf={c_trans:.4g}" if isinstance(c_trans, (int, float)) else f"transf={c_trans}")
                c_note = " · ".join(meta_parts)
            else:
                c_val = crit.get("display_value")
                if c_val is None:
                    c_val = crit.get("score")
                if c_val is None:
                    c_val = crit.get("value")
                val_str = str(c_val) if c_val is not None else "—"
                c_note = str(crit.get("formula") or crit.get("detail") or "")
            steps_s.append(_step(c_lbl, val_str, "num", "", str(crit.get("id") or ""), c_note))
        if doc.get("final_score") is not None and doc.get("final_score") != ver.get("final_score"):
            steps_s.append(_step("Mode documenté (Uncle Stock)", str(doc.get("display_value") or doc.get("final_score")), "num", "", "documented"))
        sub_parts: list[str] = []
        if ver.get("raw_score") is not None:
            sub_parts.append(f"Brut = {ver['raw_score']:.2f}" if isinstance(ver["raw_score"], (int, float)) else f"Brut = {ver['raw_score']}")
        if ver.get("clamped_score") is not None:
            sub_parts.append(f"Borné = {ver['clamped_score']:.2f}" if isinstance(ver["clamped_score"], (int, float)) else f"Borné = {ver['clamped_score']}")
        if ver.get("normalized_score") is not None:
            sub_parts.append(f"Norm. = {ver['normalized_score']:.2f}%" if isinstance(ver["normalized_score"], (int, float)) else f"Norm. = {ver['normalized_score']}")
        if ver.get("display_value"):
            sub_parts.append(f"Final = {ver['display_value']}")
        us_sub = " → ".join(sub_parts) if sub_parts else str(ver.get("display_value") or "")
        ver_warns = [str(w) for w in (ver.get("warnings") or []) if w]
        us_notes = " · ".join(
            part for part in (str(ver.get("summary") or ver.get("interpretation") or ver.get("reason") or ""), "; ".join(ver_warns)) if part
        )
        add(
            "scores",
            key=f"us_{item.get('id')}",
            label=str(item.get("name") or item.get("id")),
            sub_category=f"Uncle Stock · {item.get('category') or 'Score'}",
            source="scores",
            raw_value=val_v if ver.get("available") else None,
            unit="score" if isinstance(val_v, (int, float)) else "num",
            period=last_yr or "TTM",
            formula=str(ver.get("formula") or ver.get("method") or "Score composite Uncle Stock (mode vérifié)"),
            substitution=us_sub,
            steps=steps_s,
            notes=us_notes,
            history_5y=us_scores_hist.get(str(item.get("id") or ""), []),
        )

    # 8. Valeurs Intrinsèques (Coût du capital + 20 Méthodes)
    iv = dossier.get("intrinsic_valuation") or {}
    coc = iv.get("cost_of_capital") or {}
    iv_sum = iv.get("summary") or {}
    iv_hist = compute_intrinsic_valuations_history_5y(
        dossier,
        history_years,
        currency=cur,
        country_iso3=str(hdr.get("country_iso3") or hdr.get("country") or "USA"),
        beta=_num(hdr.get("beta")),
        price_at=_price_at,
        shares_at=lambda y: _shares_at(y) or shares_out,
        div_yield_at=lambda y: round((abs(st_at(div_paid, y)) / _mcap_at(y)) * 100.0, 2) if (st_at(div_paid, y) is not None and _mcap_at(y) and _mcap_at(y) > 0) else None,
    )
    if coc:
        add("intrinsic", key="wacc_pct", label="WACC (Coût moyen pondéré du capital)", sub_category="Coût du capital", source="intrinsic", raw_value=_num(coc.get("wacc_pct")), unit="pct", period="Actuel", formula="max(Plancher, E/(E+D)·Ke + D/(E+D)·Kd·(1−T))", substitution=f"E={coc.get('equity_financing_pct')}% · Ke={coc.get('cost_of_equity_capm_pct')}% · D={coc.get('debt_financing_pct')}% · Kd_net={coc.get('after_tax_cost_of_debt_pct')}% → WACC={coc.get('wacc_pct')}%", steps=[_step("Taux sans risque (Rf)", coc.get("risk_free_rate_pct"), "pct", "", "risk_free_rate_pct"), _step("Prime de risque (ERP)", coc.get("erp_pct"), "pct", "", "erp_pct"), _step("Bêta borné", coc.get("beta_clamped"), "num", "", "beta_clamped"), _step("Coût fonds propres (Ke CAPM)", coc.get("cost_of_equity_capm_pct"), "pct", "", "cost_of_equity_capm_pct"), _step("Coût dette après impôt (Kd)", coc.get("after_tax_cost_of_debt_pct"), "pct", "", "after_tax_cost_of_debt_pct"), _step("WACC brut / plancher", f"{coc.get('wacc_raw_pct')}% / {coc.get('wacc_floor_pct')}%", "num", "", "wacc_raw_pct")], screener_key="wacc_pct", history_5y=iv_hist.get("wacc") or [])
    iv_corr_sum = iv_sum.get("corrected") or {}
    add("intrinsic", key="iv_summary_corrected", label="Valeur intrinsèque moyenne pondérée (Corrigée)", sub_category="Synthèse", source="intrinsic", raw_value=_num(iv_corr_sum.get("intrinsic_value")), unit="per_share", period="Actuel", formula="Moyenne arithmétique pondérée des méthodes valides (mode corrigé monClair)", substitution=f"VI = {_fmt_val(iv_corr_sum.get('intrinsic_value'), 'per_share', cur)} vs Cours {_fmt_val(price, 'per_share', cur)} (MoS : {_fmt_val(iv_corr_sum.get('margin_of_safety_pct'), 'pct')})", screener_key="iv_corrected", history_5y=iv_hist.get("summary_corrected") or [])
    iv_methods_hist = iv_hist.get("methods") or {}
    for m in iv.get("methods") or []:
        if not isinstance(m, dict):
            continue
        m_val = _num(m.get("corrected_value"))
        if m_val is None:
            m_val = _num(m.get("unclestock_value"))
        m_steps: list[dict[str, str]] = []
        if m.get("unclestock_value") is not None:
            m_steps.append(_step("Valeur Uncle Stock", m.get("unclestock_value"), "per_share", cur, "unclestock_value"))
        if m.get("corrected_value") is not None:
            m_steps.append(_step("Valeur Corrigée monClair", m.get("corrected_value"), "per_share", cur, "corrected_value"))
        mos_m = m.get("margin_of_safety_corrected_pct")
        if mos_m is None:
            mos_m = m.get("margin_of_safety_unclestock_pct")
        if mos_m is None:
            mos_m = m.get("margin_of_safety_pct")
        if mos_m is not None:
            m_steps.append(_step("Marge de sécurité", mos_m, "pct", "", "margin_of_safety_corrected_pct"))
        inter_m = m.get("intermediates") or m.get("inputs") or m.get("details")
        if isinstance(inter_m, dict):
            for pk, pv in inter_m.items():
                if isinstance(pv, (int, float, str, bool)):
                    m_steps.append(_step(str(pk), pv if isinstance(pv, (int, float, bool)) else str(pv), "num", "", str(pk)))
        assump_m = m.get("assumptions")
        if isinstance(assump_m, dict):
            for pk, pv in assump_m.items():
                if isinstance(pv, (int, float, str, bool)):
                    m_steps.append(_step(f"Hypothèse : {pk}", pv if isinstance(pv, (int, float, bool)) else str(pv), "num", "", str(pk)))
        elif isinstance(assump_m, list):
            for idx_a, a_item in enumerate(assump_m):
                if a_item:
                    m_steps.append(_step(f"Hypothèse {idx_a + 1}", str(a_item), "num", "", f"assumption_{idx_a + 1}"))
        warn_list = [str(w) for w in (m.get("warnings") or []) if w]
        m_notes = " · ".join(
            part for part in (str(m.get("exclusion_reason") or m.get("reason") or m.get("note") or ""), "; ".join(warn_list)) if part
        )
        add(
            "intrinsic",
            key=f"iv_{m.get('id')}",
            label=str(m.get("name") or m.get("id")),
            sub_category=str(m.get("family") or m.get("category") or "Méthode"),
            source="intrinsic",
            raw_value=m_val,
            unit="per_share",
            period="Actuel",
            formula=str(m.get("formula") or m.get("description") or f"Méthode intrinsèque ({m.get('family') or m.get('category') or m.get('id')})"),
            substitution=str(m.get("substitution") or (f"VI = {_fmt_val(m_val, 'per_share', cur)}" + (f" (MoS : {_fmt_val(mos_m, 'pct')})" if mos_m is not None else "") if m_val is not None else "")),
            steps=m_steps[:20],
            notes=m_notes,
            history_5y=iv_methods_hist.get(str(m.get("id") or ""), []),
        )

    # 9. Référentiel étendu Uncle Stock (508 métriques)
    for it in us_cat.get("items") or []:
        if not isinstance(it, dict) or it.get("unit") == "doc":
            continue
        it_unit = str(it.get("unit") or "num")
        norm_unit = "pct_ratio" if it_unit == "pct" else ("pct" if it_unit == "pct_already" else ("x" if it_unit == "ratio" else it_unit))
        it_steps: list[dict[str, str]] = []
        v_by_yr = it.get("values_by_year") or []
        if v_by_yr and us_cat_years:
            start_i = max(0, len(us_cat_years) - len(v_by_yr))
            for idx, yv in enumerate(v_by_yr[-5:]):
                if yv is not None:
                    yr_i = start_i + len(v_by_yr) - len(v_by_yr[-5:]) + idx
                    yr_lbl = us_cat_years[yr_i] if 0 <= yr_i < len(us_cat_years) else f"Y{idx}"
                    it_steps.append(_step(f"Exercice {yr_lbl}", yv, norm_unit, cur, f"year_{yr_lbl}"))
        it_formula = str(it.get("formula") or "")
        it_val = it.get("latest_value") if it.get("latest_value") is not None else it.get("value")
        add(
            "catalog_508",
            key=f"cat508_{it.get('id') or it.get('name')}",
            label=str(it.get("name") or ""),
            sub_category=str(it.get("category") or "Catalogue 508"),
            source="catalog_508",
            raw_value=it_val if it.get("available") else None,
            unit=norm_unit,
            period=last_yr or "TTM",
            formula=it_formula,
            substitution=str(it.get("substitution") or ""),
            steps=it_steps,
            notes=str(it.get("description") or ""),
            history_5y=hist_from_series(us_cat_years, list(v_by_yr), norm_unit, formula_lbl=it_formula),
        )

    # 10. Postes Bruts des États Financiers (IS / BS / CF)
    for st_key, st_obj in stmts.items():
        st_unit = "shares" if "Share" in st_key else ("per_share" if "EPS" in st_key else "currency")
        st_steps = []
        vals = st_obj["values"]
        for idx in range(max(0, len(vals) - 5), len(vals)):
            if idx < len(stmt_years) and vals[idx] is not None:
                st_steps.append(_step(f"Exercice {stmt_years[idx]}", vals[idx], st_unit, cur, st_key))
        add(
            "raw_statements",
            key=f"stmt_{st_key}",
            label=f"{st_obj['label']} ({st_key})",
            sub_category=st_obj["section"],
            source="statement",
            raw_value=st_obj["latest"],
            unit=st_unit,
            period=st_obj["latest_yr"] or last_yr,
            formula=f"Poste brut normalisé ({st_obj['section']} · {st_key})",
            substitution=f"Dernier ({st_obj['latest_yr']}) : {_fmt_val(st_obj['latest'], st_unit, cur)}" + (f" · N-1 ({st_obj['prev_yr']}) : {_fmt_val(st_obj['prev'], st_unit, cur)}" if st_obj["prev"] is not None else ""),
            steps=st_steps,
            history_5y=hist_from_series(stmt_years, list(vals), st_unit, formula_lbl=f"{st_obj['section']} · {st_key}"),
        )

    cat_meta = [
        ("market_cap_liquidity", "Marché, Capitalisation & Liquidité"),
        ("valuation", "Valorisation & Multiples"),
        ("profitability", "Rentabilité & Marges"),
        ("growth", "Croissance & Dynamique"),
        ("solvency_cashflow", "Bilan, Solvabilité & Cash-Flow"),
        ("distribution", "Distribution & Actionnaire"),
        ("scores", "Scores Qualitatifs & Forensiques (31+)"),
        ("intrinsic", "Valeurs Intrinsèques (20 Méthodes & WACC)"),
        ("catalog_508", "Référentiel étendu Uncle Stock (508)"),
        ("raw_statements", "Postes Bruts États Financiers (IS / BS / CF)"),
    ]

    categories_out: list[dict[str, Any]] = []
    tot_all = tot_ok = tot_miss = tot_mis = 0
    for order_idx, (cid, clabel) in enumerate(cat_meta, start=1):
        items = buckets[cid]
        c_ok = sum(1 for m in items if m["status"] == "ok")
        c_miss = sum(1 for m in items if m["status"] == "missing")
        c_mis = sum(1 for m in items if m["status"] == "mismatch")
        if cid != "catalog_508":
            tot_all += len(items)
            tot_ok += c_ok
            tot_miss += c_miss
            tot_mis += c_mis
        categories_out.append({
            "id": cid,
            "label": clabel,
            "order": order_idx,
            "counts": {"total": len(items), "ok": c_ok, "missing": c_miss, "mismatch": c_mis},
            "metrics": items,
        })

    cat508_items = buckets["catalog_508"]
    return {
        "symbol": canonical,
        "name": str(hdr.get("name") or canonical),
        "currency": cur,
        "source_provider": str(dossier.get("source_provider") or ""),
        "source_label": str(dossier.get("source_label") or ""),
        "sector": str(hdr.get("sector") or ""),
        "industry": str(hdr.get("industry") or ""),
        "price": price,
        "latest_fiscal_year": last_yr,
        "fiscal_years": ann_years,
        "history_years": history_years,
        "screener_snapshot_present": screener_row is not None,
        "screener_computed_at": (screener_row or {}).get("computed_at"),
        "fundamentals_updated_at": (screener_row or {}).get("fundamentals_updated_at"),
        "warehouse_stats": _safe_warehouse_stats(dossier.get("warehouse_stats")),
        "summary": {
            "total": tot_all,
            "ok": tot_ok,
            "missing": tot_miss,
            "mismatch": tot_mis,
            "catalog_508_total": len(cat508_items),
            "catalog_508_computed": sum(1 for m in cat508_items if m["status"] != "missing"),
        },
        "categories": categories_out,
    }


async def build_finance_debug_fundamentals(
    settings: Settings,
    symbol: str,
    *,
    refresh: bool = False,
) -> dict[str, Any]:
    """Charge le dossier + le snapshot Screener d'un titre et retourne le rapport d'audit complet."""
    dossier = await get_financial_dossier(settings, symbol, refresh=refresh)
    canonical = str(dossier.get("symbol") or symbol).strip().upper()
    db_path = warehouse_db_path(settings)
    resolved = resolve_canonical_symbol(db_path, canonical) or canonical
    screener_row = _load_screener_row(db_path, resolved)
    bars = get_stored_eod_bars(db_path, resolved, limit=1800)
    annual_years_stored: list[str] = []
    try:
        from .finance_annual_store import (
            ANNUAL_COMPUTED_SCHEMA_VERSION,
            compute_and_store_annual_for_symbol,
            get_annual_computed_rows,
        )

        stored_ann = [] if refresh else get_annual_computed_rows(db_path, resolved)
        if refresh or not stored_ann or max(int(r.get("schema_version") or 0) for r in stored_ann) < ANNUAL_COMPUTED_SCHEMA_VERSION:
            stored_ann = compute_and_store_annual_for_symbol(db_path, resolved, dossier=dossier, bars=bars)
        annual_years_stored = [str(r["fiscal_year"]) for r in stored_ann if r.get("fiscal_year")]
    except Exception:
        pass
    payload = assemble_debug_fundamentals_payload(dossier, screener_row, bars=bars)
    payload["annual_computed_years"] = annual_years_stored
    return payload
