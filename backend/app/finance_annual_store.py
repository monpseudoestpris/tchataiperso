"""Persistance BDD des calculs annuels complets (`finance_annual_computed`).

Calcule et stocke dans `finance_warehouse.db` les valeurs numériques de toutes les
métriques calculables sur l'ensemble des exercices fiscaux disponibles (10 à 20+ ans) :
- Ratios (marché, valorisation, marges, rentabilité, croissance, solvabilité, distribution, liquidité)
- Scores (IH, Piotroski F, Altman Z / Z'', FS-Score /10 + 31+ scores Uncle Stock)
- Valeurs intrinsèques (WACC, VI moyenne pondérée corrigée + 20 méthodes)

Les preuves textuelles / étapes intermédiaires ne sont pas stockées en BDD pour garder
un stockage SQLite très léger et sont reconstruites à la volée dans l'onglet Debug.
"""

from __future__ import annotations

import json
import logging
import math
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .finance_annual_ttm import (
    _dedupe_annual_by_year,
    extract_balance_deductions_by_year,
    normalize_country_iso3,
    normalize_unadjusted_split_series,
    resolve_post_period_ref_prices,
)
from .finance_currency import (
    conversion_factor,
    major_currency_and_unit_factor,
    scale_bars_prices,
)
from .finance_intrinsic import compute_intrinsic_valuations, resolve_domicile_country_iso2
from .finance_ratio_guards import (
    safe_margin_pct,
    safe_positive_denom_ratio,
    sanitize_dividend_yield_pct,
    sanitize_positive_multiple,
)
from .finance_scores import compute_uncle_stock_scores
from .finance_screener_metrics import convert_amount_to_eur, load_fx_to_eur_map
from .finance_technicals import normalize_split_adjusted_bars
from .finance_warehouse import (
    _connect,
    get_snapshot,
    get_stored_eod_bars,
    init_warehouse,
    load_fundamental_series,
)

ANNUAL_COMPUTED_SCHEMA_VERSION = 5

_logger = logging.getLogger("uvicorn.error")
_ANNUAL_BACKFILL_LOCK = threading.Lock()
_ANNUAL_BACKFILL_RUNNING_PATHS: set[str] = set()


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


def _r(val: float | None, ndigits: int = 2) -> float | None:
    if val is None or not math.isfinite(val):
        return None
    return round(val, ndigits)


def _compact(d: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in d.items() if v is not None}


def _reconstruct_series_from_dossier(
    dossier: dict[str, Any],
) -> tuple[dict[str, dict[str, float | None]], list[str]]:
    ann = (dossier.get("statements") or {}).get("annual") or {}
    dates = sorted(str(d) for d in (ann.get("dates") or []) if d)
    if not dates:
        return {}, []
    series: dict[str, dict[str, float | None]] = {}
    for sec in ("income", "balance", "cashflow", "ratios"):
        for row in ann.get(sec) or []:
            if not isinstance(row, dict) or not row.get("key"):
                continue
            mk = str(row["key"])
            vals = list(row.get("values") or [])
            d_map: dict[str, float | None] = {}
            for idx, dt in enumerate(dates):
                if idx < len(vals):
                    v = _num(vals[idx])
                    if v is not None:
                        d_map[dt] = v
            if d_map:
                series[mk] = d_map
    return series, dates


def _year_q2_prices(bars: list[dict[str, Any]] | None) -> tuple[dict[str, float], dict[str, str]]:
    """Retourne `(price_by_year, ref_date_by_year)` sur la 1re séance Calendar Q2 (>= YYYY-04-01) en adjusted_close normalisé."""
    prices: dict[str, float] = {}
    ref_dates: dict[str, str] = {}
    if not bars:
        return prices, ref_dates
    norm_bars = normalize_split_adjusted_bars(bars)
    fallback_p: dict[str, float] = {}
    fallback_d: dict[str, str] = {}
    for b in norm_bars:
        dt = str(b.get("date") or "")
        if len(dt) < 10:
            continue
        yr = dt[:4]
        p = _num(b.get("adjusted_close")) or _num(b.get("close"))
        if p is None or p <= 0:
            continue
        fallback_p[yr] = round(p, 4)
        fallback_d[yr] = dt[:10]
        if yr not in prices and dt[5:10] >= "04-01":
            prices[yr] = round(p, 4)
            ref_dates[yr] = dt[:10]
    for yr, p in fallback_p.items():
        if yr not in prices:
            prices[yr] = p
            ref_dates[yr] = fallback_d[yr]
    return prices, ref_dates


def _liquidity_by_year(
    bars: list[dict[str, Any]] | None,
    currency: str,
    *,
    fx_map: dict[str, float] | None = None,
) -> tuple[dict[str, float], dict[str, float]]:
    turn_by_yr: dict[str, float] = {}
    ami_by_yr: dict[str, float] = {}
    if not bars:
        return turn_by_yr, ami_by_yr
    norm_bars = normalize_split_adjusted_bars(bars)
    grouped: dict[str, list[dict[str, Any]]] = {}
    for b in norm_bars:
        dt = str(b.get("date") or "")[:4]
        if len(dt) == 4:
            grouped.setdefault(dt, []).append(b)
    for yr, yr_bars in grouped.items():
        turnovers: list[float] = []
        amihud_vals: list[float] = []
        prev_c: float | None = None
        for b in yr_bars:
            c_adj = _num(b.get("adjusted_close") or b.get("close"))
            c_raw = _num(b.get("raw_close") or b.get("close")) or c_adj
            vol = _num(b.get("volume"))
            if c_raw is not None and c_raw > 0 and vol is not None and vol > 0:
                t_eur = convert_amount_to_eur(c_raw * vol, currency, is_per_share_price=True, fx_map=fx_map)
                if t_eur is not None and t_eur > 0:
                    turnovers.append(t_eur)
                    if prev_c is not None and prev_c > 0 and c_adj is not None and c_adj > 0:
                        amihud_vals.append((abs((c_adj - prev_c) / prev_c) / t_eur) * 1e6)
            if c_adj is not None and c_adj > 0:
                prev_c = c_adj
        if turnovers:
            last_63 = turnovers[-63:]
            turn_by_yr[yr] = round(sum(last_63) / len(last_63), 0)
        if len(amihud_vals) >= 20:
            ami_by_yr[yr] = round(sum(amihud_vals) / len(amihud_vals), 6)
    return turn_by_yr, ami_by_yr


def compute_annual_computed_rows(
    *,
    symbol: str,
    ann_series: dict[str, dict[str, float | None]],
    dates: list[str],
    currency: str = "USD",
    trading_currency: str | None = None,
    country_iso3: str = "USA",
    beta: float | None = None,
    shares_fallback: float | None = None,
    bars: list[dict[str, Any]] | None = None,
    raw_bars_for_liquidity: list[dict[str, Any]] | None = None,
    price_ref_values: dict[str, float] | None = None,
    price_ref_dates: dict[str, str] | None = None,
    annual_tables: dict[str, Any] | None = None,
    macro_context: dict[str, Any] | None = None,
    fx_map: dict[str, float] | None = None,
    preferred_stock_by_year: dict[str, float] | None = None,
    minority_interest_by_year: dict[str, float] | None = None,
    sector: str | None = None,
    industry: str | None = None,
    eod_fund: dict[str, Any] | None = None,
    qtr_series: dict[str, dict[str, float | None]] | None = None,
) -> list[dict[str, Any]]:
    """Calcule les lignes numériques annuelles pour TOUTES les années fiscales disponibles."""
    if not dates or not ann_series:
        return []

    sorted_dates = sorted(str(d) for d in dates if d)
    years = [d[:4] for d in sorted_dates]
    n = len(sorted_dates)

    eff_country_iso3 = normalize_country_iso3(country_iso3, symbol=symbol, eod_fund=eod_fund)
    raw_bars_ref = raw_bars_for_liquidity if raw_bars_for_liquidity is not None else bars
    ann_series = normalize_unadjusted_split_series(
        ann_series,
        sorted_dates,
        raw_bars=raw_bars_ref,
        eod_fund=eod_fund,
        qtr_series=qtr_series,
        latest_shares=shares_fallback,
    )
    norm_bars_for_iv = normalize_split_adjusted_bars(bars) if bars else []

    p_map, d_map = resolve_post_period_ref_prices(bars, sorted_dates)
    if not p_map and price_ref_values:
        for k, v in price_ref_values.items():
            nv = _num(v)
            if nv is not None and nv > 0:
                p_map[str(k)] = nv
    if not d_map and price_ref_dates:
        for k, v in price_ref_dates.items():
            if v:
                d_map[str(k)] = str(v)

    turn_by_yr, ami_by_yr = _liquidity_by_year(
        raw_bars_ref,
        trading_currency or currency,
        fx_map=fx_map,
    )

    def _v(key: str, idx: int, *alts: str) -> float | None:
        if idx < 0 or idx >= n:
            return None
        dt = sorted_dates[idx]
        for k in (key, *alts):
            val = _num((ann_series.get(k) or {}).get(dt))
            if val is not None:
                return val
        return None

    def _avg2(key: str, idx: int, *alts: str) -> float | None:
        cur_v = _v(key, idx, *alts)
        prev_v = _v(key, idx - 1, *alts) if idx > 0 else None
        if cur_v is not None and prev_v is not None:
            return (cur_v + prev_v) / 2.0
        return cur_v

    # Pré-extraire les tableaux annuels déjà calculés (IH, Piotroski, Altman, cap_inv, tax_rate, roe, roic, etc.)
    tbl_rows: dict[str, dict[str, float | None]] = {}
    tbl_scores: dict[str, dict[str, float | None]] = {}
    if isinstance(annual_tables, dict):
        t_years = [str(y) for y in (annual_tables.get("years") or [])]
        for sec in ("summary", "profitability", "solvency", "distribution", "efficiency"):
            for r in annual_tables.get(sec) or []:
                if isinstance(r, dict) and r.get("key"):
                    rk = str(r["key"])
                    vals = r.get("values") or []
                    tbl_rows[rk] = {t_years[i]: _num(vals[i]) for i in range(min(len(t_years), len(vals)))}
        for sk in ("ih_score", "piotroski", "altman"):
            so = annual_tables.get(sk) or {}
            s_yrs = [str(y) for y in (so.get("years") or t_years)]
            s_vals = so.get("scores") or []
            if s_yrs and s_vals:
                tbl_scores[sk] = {s_yrs[i]: _num(s_vals[i]) for i in range(min(len(s_yrs), len(s_vals)))}

    # Pré-calculs vectoriels (ROE, NOPAT, CapInv, Marge EBIT, DPS) pour fenêtres glissantes 3A / 5A
    roe_vec: list[float | None] = []
    op_m_vec: list[float | None] = []
    nopat_vec: list[float | None] = []
    cap_inv_vec: list[float | None] = []
    dps_vec: list[float | None] = []

    for i, yr in enumerate(years):
        rev = _v("TotalRevenue", i)
        opinc = _v("OperatingIncome", i, "EBIT")
        ebit = _v("EBIT", i, "OperatingIncome")
        ni = _v("NetIncome", i)
        assets_i = _v("TotalAssets", i)
        ca_i = _v("CurrentAssets", i)
        cl_i = _v("CurrentLiabilities", i)
        eq_avg = _avg2("StockholdersEquity", i)
        eq_cur = _v("StockholdersEquity", i)
        td_cur = _v("TotalDebt", i)
        cash_cur = _v("CashCashEquivalentsAndShortTermInvestments", i, "CashAndCashEquivalents")
        pretax = _v("PretaxIncome", i)
        tax = _v("TaxProvision", i)
        sh = _v("CommonStockSharesOutstanding", i, "DilutedAverageShares") or shares_fallback
        div_p = _v("CashDividendsPaid", i)

        roe_i = tbl_rows.get("roe", {}).get(yr)
        if roe_i is None:
            roe_i = safe_positive_denom_ratio(ni, eq_avg, scale=100.0, max_abs=2_500.0)
        roe_vec.append(roe_i)

        op_m_i = tbl_rows.get("op_m", {}).get(yr)
        if op_m_i is None:
            op_m_i = safe_margin_pct(opinc, rev, total_assets=assets_i, max_abs_pct=1_000.0)
        op_m_vec.append(op_m_i)

        tr = tbl_rows.get("tax_rate", {}).get(yr)
        if tr is None:
            if tax is not None and pretax and pretax > 0:
                tr = max(0.0, min(50.0, (tax / pretax) * 100.0))
            elif pretax is not None and pretax <= 0:
                tr = 0.0
            else:
                tr = 21.0
        eff_tax = tr / 100.0
        nopat_vec.append(ebit * (1.0 - max(0.0, min(0.5, eff_tax))) if ebit is not None else None)

        ci = tbl_rows.get("cap_inv", {}).get(yr)
        if ci is None and eq_cur is not None:
            c_tot = cash_cur or 0.0
            if ca_i is not None and cl_i is not None:
                non_cash_ca = max(0.0, ca_i - c_tot)
                excess_cash_p = max(0.0, c_tot - max(0.0, cl_i - non_cash_ca))
            else:
                excess_cash_p = c_tot
            ci = eq_cur + (td_cur or 0.0) - excess_cash_p
        cap_inv_vec.append(ci if (ci is not None and ci > 0) else None)

        dps_vec.append((abs(div_p) / sh) if (div_p is not None and sh and sh > 0) else None)

    now_iso = datetime.now(timezone.utc).isoformat()
    out_rows: list[dict[str, Any]] = []

    for i, dt in enumerate(sorted_dates):
        yr = years[i]
        rev = _v("TotalRevenue", i)
        cost_rev = _v("CostOfRevenue", i)
        gp = _v("GrossProfit", i)
        if gp is None and rev is not None and cost_rev is not None:
            gp = rev - abs(cost_rev)
        opinc = _v("OperatingIncome", i, "EBIT")
        ebit = _v("EBIT", i, "OperatingIncome")
        ebitda = _v("EBITDA", i)
        da = _v("DepreciationAndAmortization", i)
        int_exp = _v("InterestExpense", i)
        ni = _v("NetIncome", i)
        eps = _v("DilutedEPS", i, "BasicEPS")
        assets = _v("TotalAssets", i)
        assets_avg = _avg2("TotalAssets", i)
        ca = _v("CurrentAssets", i)
        cl = _v("CurrentLiabilities", i)
        liab = _v("TotalLiabilitiesNetMinorityInterest", i)
        cash = _v("CashCashEquivalentsAndShortTermInvestments", i, "CashAndCashEquivalents")
        rec = _v("AccountsReceivable", i)
        inv = _v("Inventory", i)
        ap = _v("AccountsPayable", i)
        td = _v("TotalDebt", i)
        td_avg = _avg2("TotalDebt", i)
        lt_debt = _v("LongTermDebt", i)
        nd = _v("NetDebt", i)
        if nd is None and (td is not None or cash is not None):
            nd = (td or 0.0) - (cash or 0.0)
        eq = _v("StockholdersEquity", i)
        ret_earn = _v("RetainedEarnings", i)
        goodwill = _v("Goodwill", i)
        intangibles = _v("OtherIntangibleAssets", i, "IntangibleAssets")
        tbv = _v("TangibleBookValue", i)
        ocf = _v("OperatingCashFlow", i)
        capex = _v("CapitalExpenditure", i)
        fcf = _v("FreeCashFlow", i)
        if fcf is None and ocf is not None and capex is not None:
            fcf = ocf - abs(capex)
        div_p = _v("CashDividendsPaid", i)
        repurch = _v("RepurchaseOfCapitalStock", i)
        sbc = _v("StockBasedCompensation", i, "eod_cashflow_stockBasedCompensation")
        sga = _v("SellingGeneralAndAdministration", i)
        sh = _v("CommonStockSharesOutstanding", i, "DilutedAverageShares") or shares_fallback

        ref_price = p_map.get(dt[:10]) if dt[:10] in p_map else p_map.get(yr)
        ref_date = d_map.get(dt[:10]) if dt[:10] in d_map else d_map.get(yr, "")
        mcap = (ref_price * sh) if (ref_price is not None and sh and sh > 0) else tbl_rows.get("mcap", {}).get(yr)
        mcap_eur = convert_amount_to_eur(mcap, currency, is_per_share_price=False, fx_map=fx_map) if mcap is not None else None
        ev = (mcap + nd) if (mcap is not None and nd is not None) else None

        # Ratios calculés
        rev_prev = _v("TotalRevenue", i - 1) if i > 0 else None
        rev_yoy = _r(((rev - rev_prev) / abs(rev_prev)) * 100.0) if (rev is not None and rev_prev and rev_prev != 0) else None
        eps_prev = _v("DilutedEPS", i - 1, "BasicEPS") if i > 0 else None
        eps_yoy = _r(((eps - eps_prev) / abs(eps_prev)) * 100.0) if (eps is not None and eps_prev and eps_prev != 0) else None

        def _cagr(cur_v: float | None, base_v: float | None, yrs_n: int) -> float | None:
            if cur_v is not None and base_v is not None and cur_v > 0 and base_v > 0:
                return _r((((cur_v / base_v) ** (1.0 / yrs_n)) - 1.0) * 100.0)
            return None

        fcf_m = safe_margin_pct(fcf, rev, total_assets=assets, max_abs_pct=1_000.0)
        if fcf_m is None:
            fcf_m = tbl_rows.get("fcf_m", {}).get(yr)
        fcf_sbc_m = (
            safe_margin_pct(fcf - abs(sbc or 0.0), rev, total_assets=assets, max_abs_pct=1_000.0)
            if fcf is not None
            else None
        )
        roe_win = [v for v in roe_vec[max(0, i - 4) : i + 1] if v is not None]
        roe_5y = _r(sum(roe_win) / len(roe_win)) if roe_win else None
        roiic_3y: float | None = None
        if i >= 3 and nopat_vec[i] is not None and nopat_vec[i - 3] is not None and cap_inv_vec[i] is not None and cap_inv_vec[i - 3] is not None:
            base_ci = cap_inv_vec[i - 3] or 0.0
            d_cap = (cap_inv_vec[i] or 0.0) - base_ci
            if base_ci > 0 and d_cap > 0.03 * base_ci:
                roiic_raw = (((nopat_vec[i] or 0.0) - (nopat_vec[i - 3] or 0.0)) / d_cap) * 100.0
                roiic_3y = _r(max(-150.0, min(250.0, roiic_raw)))

        tang_eq = tbv if (tbv is not None and tbv > 0) else (
            (eq - abs(goodwill or 0.0) - abs(intangibles or 0.0)) if eq is not None else None
        )
        tang_floor = max(1_000.0, 0.005 * assets) if (assets and assets > 100_000.0) else 0.0
        if tang_eq is not None and tang_eq <= tang_floor:
            tang_eq = None

        div_yield_raw = ((abs(div_p) / mcap) * 100.0) if (div_p is not None and mcap and mcap > 0) else None
        div_yield = sanitize_dividend_yield_pct(div_yield_raw, already_pct=True, digits=2)
        buyback_yield = safe_positive_denom_ratio(-repurch, mcap, scale=100.0, max_abs=500.0) if repurch is not None else None
        sh_yield = _r((div_yield or 0.0) + (buyback_yield or 0.0)) if (div_yield is not None or buyback_yield is not None) else None
        chowder: float | None = None
        if i >= 5 and div_yield is not None and dps_vec[i] and dps_vec[i - 5]:
            c5 = _cagr(dps_vec[i], dps_vec[i - 5], 5)
            if c5 is not None:
                chowder = _r(div_yield + c5)
        div_up_5y: float | None = None
        if i >= 4:
            win_d = dps_vec[i - 4 : i + 1]
            if all(v is not None and v > 0 for v in win_d):
                div_up_5y = 1.0 if all((win_d[k] or 0.0) > (win_d[k - 1] or 0.0) * 0.999 for k in range(1, len(win_d))) else 0.0

        ncav = (ca - liab) if (ca is not None and liab is not None) else None
        ffo = (ni + abs(da)) if (ni is not None and da is not None) else None
        ie_abs = abs(int_exp) if int_exp is not None else None

        dsi = _r((_avg2("Inventory", i) / abs(cost_rev)) * 365.0, 0) if (_avg2("Inventory", i) is not None and cost_rev and cost_rev != 0) else tbl_rows.get("dsi", {}).get(yr)
        dso = _r((_avg2("AccountsReceivable", i) / rev) * 365.0, 0) if (_avg2("AccountsReceivable", i) is not None and rev and rev > 0) else tbl_rows.get("dso", {}).get(yr)
        dpo = _r((_avg2("AccountsPayable", i) / abs(cost_rev)) * 365.0, 0) if (_avg2("AccountsPayable", i) is not None and cost_rev and cost_rev != 0) else tbl_rows.get("dpo", {}).get(yr)
        ccc = _r(dsi + dso - dpo, 0) if (dsi is not None and dso is not None and dpo is not None) else tbl_rows.get("ccc", {}).get(yr)

        ratios = _compact({
            "market_cap": _r(mcap, 0),
            "market_cap_eur_m": _r(mcap_eur / 1e6) if mcap_eur is not None else None,
            "enterprise_value": _r(ev, 0),
            "shares_outstanding": _r(sh, 0),
            "avg_turnover_3m_eur": turn_by_yr.get(yr),
            "amihud_illiq": ami_by_yr.get(yr),
            "pe_ttm": sanitize_positive_multiple(mcap / ni, max_val=10_000.0) if (mcap is not None and ni and ni > 0) else sanitize_positive_multiple(tbl_rows.get("per", {}).get(yr), max_val=10_000.0),
            "ev_ebitda": sanitize_positive_multiple(ev / ebitda, max_val=2_500.0) if (ev is not None and ev > 0 and ebitda and ebitda > 0) else None,
            "ev_ebit": sanitize_positive_multiple(ev / ebit, max_val=2_500.0) if (ev is not None and ev > 0 and ebit and ebit > 0) else None,
            "ev_revenue": sanitize_positive_multiple(ev / rev, max_val=2_500.0) if (ev is not None and ev > 0 and rev and rev > 0) else None,
            "ev_fcf": sanitize_positive_multiple(ev / fcf, max_val=2_500.0) if (ev is not None and ev > 0 and fcf and fcf > 0) else None,
            "pb": sanitize_positive_multiple(mcap / eq, max_val=2_500.0) if (mcap is not None and eq and eq > 0) else sanitize_positive_multiple(tbl_rows.get("pb", {}).get(yr), max_val=2_500.0),
            "ps_ratio": sanitize_positive_multiple(mcap / rev, max_val=2_500.0) if (mcap is not None and rev and rev > 0) else None,
            "fcf_yield_pct": safe_positive_denom_ratio(fcf, mcap, scale=100.0, max_abs=1_000.0),
            "fcf_ev_yield_pct": safe_positive_denom_ratio(fcf, ev, scale=100.0, max_abs=1_000.0),
            "p_ncav": sanitize_positive_multiple(mcap / ncav, max_val=5_000.0) if (mcap is not None and ncav and ncav > 0) else None,
            "net_cash_to_mcap_pct": safe_positive_denom_ratio(-nd, mcap, scale=100.0, max_abs=5_000.0) if nd is not None else None,
            "p_ffo": sanitize_positive_multiple(mcap / ffo, max_val=2_500.0) if (mcap is not None and ffo and ffo > 0) else None,
            "gross_margin_ttm": safe_margin_pct(gp, rev, total_assets=assets, max_abs_pct=1_000.0) or tbl_rows.get("gross_m", {}).get(yr),
            "ebitda_margin": safe_margin_pct(ebitda, rev, total_assets=assets, max_abs_pct=1_000.0) or tbl_rows.get("ebitda_m", {}).get(yr),
            "op_margin_ttm": op_m_vec[i],
            "net_margin_ttm": safe_margin_pct(ni, rev, total_assets=assets, max_abs_pct=1_000.0) or tbl_rows.get("net_m", {}).get(yr),
            "fcf_margin": fcf_m,
            "roe": roe_vec[i],
            "roe_5y_avg_pct": roe_5y,
            "roa": safe_positive_denom_ratio(ni, assets_avg, scale=100.0, max_abs=1_000.0) or tbl_rows.get("roa", {}).get(yr),
            "roic": safe_positive_denom_ratio(nopat_vec[i], cap_inv_vec[i], scale=100.0, max_abs=1_000.0) or tbl_rows.get("roic", {}).get(yr),
            "croic": safe_positive_denom_ratio(fcf, cap_inv_vec[i], scale=100.0, max_abs=1_000.0) or tbl_rows.get("croic", {}).get(yr),
            "roiic_3y_pct": roiic_3y,
            "gp_to_assets_pct": safe_positive_denom_ratio(gp, assets_avg, scale=100.0, max_abs=500.0),
            "fcf_to_ni_pct": safe_positive_denom_ratio(fcf, ni, scale=100.0, max_abs=1_000.0),
            "rule_of_40_pct": _r(rev_yoy + fcf_m) if (rev_yoy is not None and fcf_m is not None) else None,
            "rule_of_40_sbc_adj_pct": _r(rev_yoy + fcf_sbc_m) if (rev_yoy is not None and fcf_sbc_m is not None) else None,
            "rotce_pct": safe_positive_denom_ratio(ni, tang_eq, scale=100.0, max_abs=1_000.0),
            "rev_growth_q_yoy": rev_yoy,
            "rev_cagr_3y_pct": _cagr(rev, _v("TotalRevenue", i - 3), 3) if i >= 3 else None,
            "rev_cagr_5y_pct": _cagr(rev, _v("TotalRevenue", i - 5), 5) if i >= 5 else None,
            "eps_growth_q_yoy": eps_yoy,
            "eps_cagr_3y_pct": _cagr(eps, _v("DilutedEPS", i - 3, "BasicEPS"), 3) if i >= 3 else None,
            "eps_cagr_5y_pct": _cagr(eps, _v("DilutedEPS", i - 5, "BasicEPS"), 5) if i >= 5 else None,
            "op_margin_expansion_pct": _r(op_m_vec[i] - op_m_vec[i - 1]) if (i > 0 and op_m_vec[i] is not None and op_m_vec[i - 1] is not None) else None,
            "nd_ebitda": safe_positive_denom_ratio(nd, ebitda, max_abs=500.0) if (nd is not None and ebitda is not None) else tbl_rows.get("nd_ebitda", {}).get(yr),
            "debt_eq": safe_positive_denom_ratio(td, eq, scale=100.0, max_abs=10_000.0) if (td is not None and eq is not None) else tbl_rows.get("debt_eq", {}).get(yr),
            "debt_assets": safe_positive_denom_ratio(td, assets, scale=100.0, max_abs=1_000.0) if (td is not None and assets is not None) else tbl_rows.get("debt_assets", {}).get(yr),
            "curr_r": safe_positive_denom_ratio(ca, cl, max_abs=500.0) if (ca is not None and cl is not None) else tbl_rows.get("curr_r", {}).get(yr),
            "quick_r": safe_positive_denom_ratio((cash or 0.0) + (rec or 0.0), cl, max_abs=500.0) if ((cash is not None or rec is not None) and cl is not None) else tbl_rows.get("quick_r", {}).get(yr),
            "cov_ebit": safe_positive_denom_ratio(ebit, ie_abs, max_abs=1_000.0) if (ebit is not None and ie_abs is not None) else tbl_rows.get("cov_ebit", {}).get(yr),
            "cov_ebitda": safe_positive_denom_ratio(ebitda, ie_abs, max_abs=1_000.0) if (ebitda is not None and ie_abs is not None) else tbl_rows.get("cov_ebitda", {}).get(yr),
            "cost_debt": safe_positive_denom_ratio(ie_abs, td_avg, scale=100.0, max_abs=200.0) if (ie_abs is not None and td_avg is not None) else tbl_rows.get("cost_debt", {}).get(yr),
            "capex_to_cfo_pct": safe_positive_denom_ratio(abs(capex), ocf, scale=100.0, max_abs=1_000.0) if capex is not None else None,
            "tata_accruals_pct": safe_positive_denom_ratio(ni - ocf, assets, scale=100.0, max_abs=500.0) if (ni is not None and ocf is not None) else None,
            "ltv_pct": safe_positive_denom_ratio(max(0.0, nd), assets, scale=100.0, max_abs=500.0) if nd is not None else None,
            "dsi": dsi,
            "dso": dso,
            "dpo": dpo,
            "ccc": ccc,
            "asset_turn": safe_positive_denom_ratio(rev, assets_avg, max_abs=100.0) if rev is not None else tbl_rows.get("asset_turn", {}).get(yr),
            "sga_rev": safe_margin_pct(abs(sga), rev, total_assets=assets, max_abs_pct=1_000.0) if sga is not None else tbl_rows.get("sga_rev", {}).get(yr),
            "dividend_yield_pct": div_yield,
            "payout_ni": safe_positive_denom_ratio(abs(div_p), ni, scale=100.0, max_abs=1_000.0) if div_p is not None else tbl_rows.get("payout_ni", {}).get(yr),
            "payout_fcf": safe_positive_denom_ratio(abs(div_p), fcf, scale=100.0, max_abs=1_000.0) if div_p is not None else tbl_rows.get("payout_fcf", {}).get(yr),
            "buyback_yield_pct": buyback_yield,
            "shareholder_yield_pct": sh_yield,
            "net_payout_yield_pct": sh_yield,
            "chowder_score": chowder,
            "div_up_5y": div_up_5y,
        })

        # Scores (IH, Piotroski, Altman Z / Z'', FS-Score /10 + 31+ Uncle Stock)
        scores_map: dict[str, Any] = {
            "ih_score": tbl_scores.get("ih_score", {}).get(yr),
            "piotroski_f": tbl_scores.get("piotroski", {}).get(yr),
            "altman_z": tbl_scores.get("altman", {}).get(yr),
        }
        if assets and assets > 0 and liab and liab > 0 and all(x is not None for x in (ca, cl, ret_earn, ebit, eq)):
            x1 = (ca - cl) / assets  # type: ignore[operator]
            x2 = ret_earn / assets  # type: ignore[operator]
            x3 = ebit / assets  # type: ignore[operator]
            x4 = max(-50.0, min(50.0, eq / liab))  # type: ignore[operator]
            z_dp = max(-50.0, min(50.0, 6.56 * x1 + 3.26 * x2 + 6.72 * x3 + 1.05 * x4))
            scores_map["altman_z_double_prime"] = _r(z_dp)

        if i > 0 and fcf is not None and ni is not None and ocf is not None and assets and assets > 0:
            prev_ta = _v("TotalAssets", i - 1)
            if prev_ta and prev_ta > 0:
                prev_ocf = _v("OperatingCashFlow", i - 1)
                prev_capex = _v("CapitalExpenditure", i - 1)
                prev_fcf = _v("FreeCashFlow", i - 1)
                if prev_fcf is None and prev_ocf is not None and prev_capex is not None:
                    prev_fcf = prev_ocf - abs(prev_capex)
                prev_lt = _v("LongTermDebt", i - 1) or 0.0
                prev_ca, prev_cl = _v("CurrentAssets", i - 1), _v("CurrentLiabilities", i - 1)
                prev_sh = _v("CommonStockSharesOutstanding", i - 1, "DilutedAverageShares") or shares_fallback
                prev_rev = _v("TotalRevenue", i - 1)
                prev_cost = _v("CostOfRevenue", i - 1)
                prev_gp = _v("GrossProfit", i - 1)
                if prev_gp is None and prev_rev is not None and prev_cost is not None:
                    prev_gp = prev_rev - abs(prev_cost)
                net_bb = bool((sh is not None and prev_sh is not None and prev_sh > 0 and sh < 0.995 * prev_sh) or (repurch is not None and repurch < 0))
                no_dil = bool((sh is not None and prev_sh is not None and sh <= 1.005 * prev_sh) or net_bb)
                cr_now = (ca / cl) if (ca is not None and cl and cl > 0) else None
                cr_prev = (prev_ca / prev_cl) if (prev_ca is not None and prev_cl and prev_cl > 0) else None
                gm_now = (gp / rev) if (gp is not None and rev and rev > 0) else None
                gm_prev = (prev_gp / prev_rev) if (prev_gp is not None and prev_rev and prev_rev > 0) else None
                fs_pts = (
                    int(ni > 0)
                    + int(fcf > 0)
                    + int(prev_fcf is not None and (fcf / assets) > (prev_fcf / prev_ta))
                    + int(fcf > ni)
                    + int(((lt_debt or 0.0) / assets) <= (prev_lt / prev_ta))
                    + int(cr_now is not None and cr_prev is not None and cr_now > cr_prev)
                    + int(no_dil)
                    + int(net_bb)
                    + int(gm_now is not None and gm_prev is not None and gm_now > gm_prev)
                    + int(rev is not None and prev_rev is not None and (rev / assets) > (prev_rev / prev_ta))
                )
                scores_map["fs_score_10"] = float(fs_pts)

        dates_prefix = sorted_dates[: i + 1]
        bars_pit = (
            [b for b in norm_bars_for_iv if str(b.get("date") or "")[:10] <= ref_date]
            if (norm_bars_for_iv and ref_date)
            else norm_bars_for_iv
        )
        pio_raw = _num(scores_map.get("piotroski_f"))
        pio_int = int(round(pio_raw)) if pio_raw is not None else None
        pref_y = (preferred_stock_by_year or {}).get(yr)
        nci_y = (minority_interest_by_year or {}).get(yr)
        cap_y = {
            "price": ref_price,
            "market_cap": mcap,
            "shares_outstanding": sh,
            "pe_ttm": ratios.get("pe_ttm"),
            "pb": ratios.get("pb"),
            "roe_ttm": ratios.get("roe"),
            "roa_ttm": ratios.get("roa"),
            "op_margin_ttm": ratios.get("op_margin_ttm"),
            "net_margin_ttm": ratios.get("net_margin_ttm"),
            "gross_margin_ttm": ratios.get("gross_margin_ttm"),
            "dividend_yield_pct": div_yield,
        }

        # Valeurs Intrinsèques (WACC + synthèse + 20 méthodes)
        iv_map: dict[str, Any] = {}
        iv_res_for_scores: dict[str, Any] | None = None
        try:
            iv_res = compute_intrinsic_valuations(
                ann_series=ann_series,
                dates=dates_prefix,
                current_price=ref_price,
                currency=currency,
                country_iso3=eff_country_iso3,
                beta=beta,
                shares_override=sh,
                dividend_yield_pct=div_yield,
                preferred_stock=pref_y,
                minority_interest=nci_y,
                macro_context=macro_context if isinstance(macro_context, dict) else None,
                piotroski_score=pio_int,
                bars=bars_pit or None,
                sector=sector,
                industry=industry,
                domicile_country_iso2=resolve_domicile_country_iso2(eod_fund),
            )
            iv_res_for_scores = iv_res
            coc = iv_res.get("cost_of_capital") or {}
            w_val = _num(coc.get("wacc_pct"))
            if w_val is not None:
                iv_map["wacc_pct"] = _r(w_val)
            iv_corr = (iv_res.get("summary") or {}).get("corrected") or {}
            s_val = _num(iv_corr.get("intrinsic_value"))
            if s_val is not None:
                iv_map["iv_summary_corrected"] = _r(s_val)
            iv_us = (iv_res.get("summary") or {}).get("unclestock") or {}
            us_val = _num(iv_us.get("intrinsic_value"))
            if us_val is not None:
                iv_map["iv_summary_unclestock"] = _r(us_val)
            for m in iv_res.get("methods") or []:
                if not isinstance(m, dict) or not m.get("id"):
                    continue
                m_val = _num(m.get("corrected_value"))
                if m_val is None:
                    m_val = _num(m.get("unclestock_value"))
                if m_val is not None:
                    iv_map[f"iv_{m['id']}"] = _r(m_val)
        except (ValueError, ZeroDivisionError, ArithmeticError) as exc:
            _logger.warning("finance_annual_store.intrinsic_failed symbol=%s year=%s err=%s", symbol, yr, exc)

        try:
            us_res = compute_uncle_stock_scores(
                ann_series=ann_series,
                dates=dates_prefix,
                current_price=ref_price,
                shares_override=sh,
                eod_fund=eod_fund,
                capital_valuation=cap_y,
                intrinsic_valuation=iv_res_for_scores,
                piotroski_score=pio_int,
                bars=bars_pit or None,
                currency=currency,
                fx_map=fx_map,
            )
            for item in us_res.get("items") or []:
                if not isinstance(item, dict) or not item.get("id"):
                    continue
                ver = item.get("verified") or {}
                if not ver.get("available"):
                    continue
                val_s = _num(ver.get("final_score"))
                if val_s is not None:
                    scores_map[f"us_{item['id']}"] = _r(val_s)
        except (ValueError, ZeroDivisionError, ArithmeticError) as exc:
            _logger.warning("finance_annual_store.scores_failed symbol=%s year=%s err=%s", symbol, yr, exc)

        out_rows.append({
            "symbol": symbol,
            "fiscal_year": yr,
            "period_date": dt,
            "currency": currency,
            "ref_price_date": ref_date,
            "ref_price": ref_price,
            "ratios": ratios,
            "scores": _compact(scores_map),
            "intrinsic": _compact(iv_map),
            "schema_version": ANNUAL_COMPUTED_SCHEMA_VERSION,
            "computed_at": now_iso,
        })

    return out_rows


def upsert_annual_computed_rows(db_path: Path, symbol: str, rows: list[dict[str, Any]]) -> int:
    """Persiste atomiquement les lignes annuelles calculées pour un titre dans `finance_annual_computed`."""
    sym = (symbol or "").strip().upper()
    if not sym or not rows:
        return 0
    init_warehouse(db_path)
    params = [
        (
            sym,
            str(r["fiscal_year"]),
            str(r.get("period_date") or ""),
            str(r.get("currency") or ""),
            str(r.get("ref_price_date") or ""),
            _num(r.get("ref_price")),
            json.dumps(r.get("ratios") or {}, ensure_ascii=False, separators=(",", ":")),
            json.dumps(r.get("scores") or {}, ensure_ascii=False, separators=(",", ":")),
            json.dumps(r.get("intrinsic") or {}, ensure_ascii=False, separators=(",", ":")),
            int(r.get("schema_version") or ANNUAL_COMPUTED_SCHEMA_VERSION),
            str(r.get("computed_at") or datetime.now(timezone.utc).isoformat()),
        )
        for r in rows
    ]
    with _connect(db_path) as conn:
        conn.executemany(
            """
            INSERT INTO finance_annual_computed (
                symbol, fiscal_year, period_date, currency, ref_price_date, ref_price,
                ratios_json, scores_json, intrinsic_json, schema_version, computed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(symbol, fiscal_year) DO UPDATE SET
                period_date = excluded.period_date,
                currency = excluded.currency,
                ref_price_date = excluded.ref_price_date,
                ref_price = excluded.ref_price,
                ratios_json = excluded.ratios_json,
                scores_json = excluded.scores_json,
                intrinsic_json = excluded.intrinsic_json,
                schema_version = excluded.schema_version,
                computed_at = excluded.computed_at
            """,
            params,
        )
        conn.commit()
    return len(params)


def get_annual_computed_rows(db_path: Path, symbol: str) -> list[dict[str, Any]]:
    """Lit toutes les lignes annuelles précalculées d'un titre depuis `finance_annual_computed`."""
    sym = (symbol or "").strip().upper()
    if not sym or not db_path.exists():
        return []
    try:
        with _connect(db_path) as conn:
            rows = conn.execute(
                """
                SELECT symbol, fiscal_year, period_date, currency, ref_price_date, ref_price,
                       ratios_json, scores_json, intrinsic_json, schema_version, computed_at
                FROM finance_annual_computed
                WHERE symbol = ?
                ORDER BY fiscal_year ASC
                """,
                (sym,),
            ).fetchall()
    except (sqlite3.Error, OSError) as exc:
        _logger.warning("finance_annual_store.read_failed symbol=%s err=%s", sym, exc)
        return []
    out: list[dict[str, Any]] = []
    for r in rows:
        try:
            ratios = json.loads(r["ratios_json"] or "{}")
        except (json.JSONDecodeError, TypeError):
            ratios = {}
        try:
            scores = json.loads(r["scores_json"] or "{}")
        except (json.JSONDecodeError, TypeError):
            scores = {}
        try:
            intrinsic = json.loads(r["intrinsic_json"] or "{}")
        except (json.JSONDecodeError, TypeError):
            intrinsic = {}
        out.append({
            "symbol": r["symbol"],
            "fiscal_year": r["fiscal_year"],
            "period_date": r["period_date"],
            "currency": r["currency"],
            "ref_price_date": r["ref_price_date"],
            "ref_price": r["ref_price"],
            "ratios": ratios if isinstance(ratios, dict) else {},
            "scores": scores if isinstance(scores, dict) else {},
            "intrinsic": intrinsic if isinstance(intrinsic, dict) else {},
            "schema_version": r["schema_version"],
            "computed_at": r["computed_at"],
        })
    return out


def get_annual_computed_rows_bulk(db_path: Path, symbols: list[str]) -> dict[str, list[dict[str, Any]]]:
    """Charge en masse les lignes annuelles précalculées (`scores` et `intrinsic`) pour une liste de titres."""
    clean_syms = sorted({(s or "").strip().upper() for s in symbols if (s or "").strip()})
    if not clean_syms or not db_path.exists():
        return {}
    out: dict[str, list[dict[str, Any]]] = {}
    chunk_size = 450
    try:
        with _connect(db_path) as conn:
            for start in range(0, len(clean_syms), chunk_size):
                chunk = clean_syms[start : start + chunk_size]
                placeholders = ",".join("?" for _ in chunk)
                rows = conn.execute(
                    f"""
                    SELECT symbol, fiscal_year, period_date, currency, ref_price_date, ref_price,
                           scores_json, intrinsic_json, schema_version
                    FROM finance_annual_computed
                    WHERE symbol IN ({placeholders})
                    ORDER BY symbol ASC, fiscal_year ASC
                    """,
                    chunk,
                ).fetchall()
                for r in rows:
                    try:
                        scores = json.loads(r["scores_json"] or "{}")
                    except (json.JSONDecodeError, TypeError):
                        scores = {}
                    try:
                        intrinsic = json.loads(r["intrinsic_json"] or "{}")
                    except (json.JSONDecodeError, TypeError):
                        intrinsic = {}
                    out.setdefault(str(r["symbol"]), []).append(
                        {
                            "symbol": str(r["symbol"]),
                            "fiscal_year": str(r["fiscal_year"] or ""),
                            "period_date": str(r["period_date"] or ""),
                            "currency": str(r["currency"] or ""),
                            "ref_price_date": r["ref_price_date"],
                            "ref_price": r["ref_price"],
                            "scores": scores if isinstance(scores, dict) else {},
                            "intrinsic": intrinsic if isinstance(intrinsic, dict) else {},
                            "schema_version": r["schema_version"],
                        }
                    )
    except (sqlite3.Error, OSError) as exc:
        _logger.warning("finance_annual_store.bulk_read_failed count=%d err=%s", len(clean_syms), exc)
        return out
    return out


def compute_and_store_annual_for_symbol(
    db_path: Path,
    symbol: str,
    *,
    dossier: dict[str, Any] | None = None,
    bars: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Calcule et persiste toutes les années fiscales d'un titre (depuis un dossier ou directement depuis SQLite)."""
    sym = (symbol or "").strip().upper()
    if not sym:
        return []
    fund_snap = get_snapshot(db_path, sym, "fundamentals", include_raw=True)
    eod_fund = (fund_snap or {}).get("raw") if isinstance((fund_snap or {}).get("raw"), dict) else None
    gen_fund = (eod_fund or {}).get("General") or {}
    qtr_series, _qtr_cur, _qtr_src, _qtr_upd = load_fundamental_series(db_path, sym, "quarterly")
    pref_by_yr, nci_by_yr, _, _ = extract_balance_deductions_by_year(eod_fund)

    if dossier is not None:
        ann_series, dates = _reconstruct_series_from_dossier(dossier)
        hdr = dossier.get("header") or {}
        cap = dossier.get("capital_valuation") or {}
        ann_tbl = dossier.get("annual_tables") or {}
        trading_cur = str(dossier.get("currency") or hdr.get("currency") or "USD")
        rep_cur = str(dossier.get("reporting_currency") or "") or major_currency_and_unit_factor(trading_cur)[0] or trading_cur
        iso3 = normalize_country_iso3(str(hdr.get("country_iso3") or hdr.get("country") or ""), symbol=sym, eod_fund=eod_fund)
        beta = _num(hdr.get("beta"))
        sh_fb = _num(cap.get("shares_outstanding"))
        pr_vals = ann_tbl.get("price_ref_values") if isinstance(ann_tbl, dict) else None
        pr_dates = ann_tbl.get("price_ref_dates") if isinstance(ann_tbl, dict) else None
        macro_ctx = dossier.get("macro_context")
        sector = str(hdr.get("sector") or gen_fund.get("Sector") or "") or None
        industry = str(hdr.get("industry") or gen_fund.get("Industry") or "") or None
    else:
        ann_raw, fact_cur, _fact_src, _fact_upd = load_fundamental_series(db_path, sym, "annual")
        ann_series, dates = _dedupe_annual_by_year(ann_raw)
        if not dates:
            return []
        trading_cur = str(fact_cur or "USD")
        rep_cur = major_currency_and_unit_factor(str(fact_cur or ""))[0] or trading_cur
        iso3, beta, sh_fb = "USA", None, None
        ann_tbl, pr_vals, pr_dates, macro_ctx = None, None, None, None
        sector = str(gen_fund.get("Sector") or "") or None
        industry = str(gen_fund.get("Industry") or "") or None
        try:
            with _connect(db_path) as conn:
                snap = conn.execute(
                    "SELECT currency, country, beta, market_cap, price, sector, industry FROM finance_screener_snapshots WHERE symbol = ? LIMIT 1",
                    (sym,),
                ).fetchone()
                if snap:
                    trading_cur = str(snap["currency"] or trading_cur)
                    rep_cur = major_currency_and_unit_factor(str(fact_cur or ""))[0] or major_currency_and_unit_factor(trading_cur)[0] or trading_cur
                    iso3 = str(snap["country"] or "USA")
                    beta = _num(snap["beta"])
                    sector = sector or (str(snap["sector"] or "") or None)
                    industry = industry or (str(snap["industry"] or "") or None)
                    mc_s, pr_s = _num(snap["market_cap"]), _num(snap["price"])
                    _, unit_f = major_currency_and_unit_factor(trading_cur)
                    if mc_s and pr_s and pr_s > 0 and unit_f > 0:
                        sh_fb = mc_s / (pr_s * unit_f)
        except Exception:
            pass
        shares_st = ((eod_fund or {}).get("SharesStats") or {}).get("SharesOutstanding")
        if _num(shares_st):
            sh_fb = _num(shares_st)
        iso3 = normalize_country_iso3(iso3, symbol=sym, eod_fund=eod_fund)
        macro_snap = get_snapshot(db_path, f"__MACRO_{iso3}__", "macro_context", include_raw=False)
        if macro_snap and isinstance(macro_snap.get("normalized"), dict):
            macro_ctx = macro_snap["normalized"]

    if not dates or not ann_series:
        return []

    fx_rates = load_fx_to_eur_map(db_path)
    px_to_rep = conversion_factor(trading_cur, rep_cur, from_is_per_share_price=True, fx_map=fx_rates)
    eff_bars = bars if bars is not None else get_stored_eod_bars(db_path, sym)
    bars_rep = scale_bars_prices(eff_bars, px_to_rep)
    rows = compute_annual_computed_rows(
        symbol=sym,
        ann_series=ann_series,
        dates=dates,
        currency=rep_cur,
        trading_currency=trading_cur,
        country_iso3=iso3,
        beta=beta,
        shares_fallback=sh_fb,
        bars=bars_rep,
        raw_bars_for_liquidity=eff_bars,
        price_ref_values=pr_vals,
        price_ref_dates=pr_dates,
        annual_tables=ann_tbl,
        macro_context=macro_ctx if isinstance(macro_ctx, dict) else None,
        fx_map=fx_rates,
        preferred_stock_by_year=pref_by_yr,
        minority_interest_by_year=nci_by_yr,
        sector=sector,
        industry=industry,
        eod_fund=eod_fund,
        qtr_series=qtr_series,
    )
    if rows:
        upsert_annual_computed_rows(db_path, sym, rows)
    return rows


def backfill_annual_computed_fast(
    db_path: Path,
    *,
    force: bool = False,
    limit: int | None = None,
) -> int:
    """Calcule et stocke en local (0 crédit EODHD) l'historique annuel complet de tous les titres chargés."""
    if not db_path.exists():
        return 0
    init_warehouse(db_path)
    with _connect(db_path) as conn:
        if force:
            sql = "SELECT symbol FROM finance_screener_snapshots WHERE has_fundamentals = 1 ORDER BY symbol ASC"
            params: tuple[Any, ...] = ()
        else:
            sql = """
                SELECT s.symbol
                FROM finance_screener_snapshots s
                WHERE s.has_fundamentals = 1
                  AND NOT EXISTS (
                      SELECT 1 FROM finance_annual_computed a
                      WHERE a.symbol = s.symbol AND a.schema_version >= ?
                      LIMIT 1
                  )
                ORDER BY s.symbol ASC
            """
            params = (ANNUAL_COMPUTED_SCHEMA_VERSION,)
        if limit and limit > 0:
            sql += f" LIMIT {int(limit)}"
        symbols = [str(r[0]) for r in conn.execute(sql, params).fetchall() if r and r[0]]

    updated = 0
    for sym in symbols:
        try:
            rows = compute_and_store_annual_for_symbol(db_path, sym)
            if rows:
                updated += 1
        except Exception as exc:
            _logger.debug("Backfill annuel ignoré pour %s : %s", sym, exc)
    return updated


def ensure_annual_computed_backfill_async(db_path: Path) -> bool:
    """Lance en arrière-plan non-bloquant le backfill de `finance_annual_computed` si des titres manquent."""
    if not db_path.exists():
        return False
    key = str(db_path.resolve())
    with _ANNUAL_BACKFILL_LOCK:
        if key in _ANNUAL_BACKFILL_RUNNING_PATHS:
            return True

    try:
        init_warehouse(db_path)
        with _connect(db_path) as conn:
            row = conn.execute(
                """
                SELECT 1
                FROM finance_screener_snapshots s
                WHERE s.has_fundamentals = 1
                  AND NOT EXISTS (
                      SELECT 1 FROM finance_annual_computed a
                      WHERE a.symbol = s.symbol AND a.schema_version >= ?
                      LIMIT 1
                  )
                LIMIT 1
                """,
                (ANNUAL_COMPUTED_SCHEMA_VERSION,),
            ).fetchone()
            if not row:
                return False
    except (sqlite3.Error, OSError) as exc:
        _logger.warning("finance_annual_store.backfill_probe_failed err=%s", exc)
        return False

    with _ANNUAL_BACKFILL_LOCK:
        if key in _ANNUAL_BACKFILL_RUNNING_PATHS:
            return True
        _ANNUAL_BACKFILL_RUNNING_PATHS.add(key)

    def _worker() -> None:
        try:
            n_up = backfill_annual_computed_fast(db_path)
            _logger.info("Backfill annuel BDD terminé : %d titres calculés et stockés.", n_up)
        except Exception as exc:
            _logger.warning("Erreur durant le backfill annuel BDD : %s", exc)
        finally:
            with _ANNUAL_BACKFILL_LOCK:
                _ANNUAL_BACKFILL_RUNNING_PATHS.discard(key)

    t = threading.Thread(target=_worker, name="clair-annual-computed-backfill", daemon=True)
    t.start()
    return True
