"""Préréglages Uncle Stock (« Autres ») & ratios fondamentaux complémentaires (Module Sprout).

Extrait les 19 filtres enregistrés Uncle Stock vers la famille `autres` (« Autres ») et calcule
100 % localement (0 crédit EODHD) les ratios requis par ces stratégies :
- Valorisation bilan & cash : `p_nnwc`, `p_tbv`, `p_gp`, `p_cfo`, `ev_sales`, `allen_ev_ebitda`, `ebit_yield_pct`
- Croissance, levier & couverture : `ni_cagr_5y_pct`, `net_debt_to_equity_pct`, `fcf_to_lt_debt_5y_pct`, `piotroski_5y_avg`
- Grandeurs normalisées en EUR : `ev_eur_m`, `ebit_ttm_m`, `ebitda_ttm_m`, `cfo_ttm_m`, `eps_ttm_eur`, `price_eur`
- Momentum relatif sectoriel 6M (`Price.diff Ind 180d change`) : `change_6m_vs_sector_pct`
"""

from __future__ import annotations

import math
import statistics
from typing import Any

from .finance_ratio_guards import (
    recent_vec_value,
    safe_positive_denom_ratio,
    sanitize_positive_multiple,
)


def _num(val: Any) -> float | None:
    if isinstance(val, bool) or val is None:
        return None
    if isinstance(val, dict):
        val = val.get("raw")
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def _round_opt(val: float | None, digits: int = 2) -> float | None:
    if val is None or not math.isfinite(val):
        return None
    return round(val, digits)


def _clean_vec(series_or_map: Any, dates: list[str] | None = None) -> list[float | None]:
    if isinstance(series_or_map, dict):
        keys = dates if dates else sorted(series_or_map.keys())
        return [_num(series_or_map.get(k)) for k in keys]
    if isinstance(series_or_map, (list, tuple)):
        return [_num(v) for v in series_or_map]
    return []


def _last_valid(vec: list[float | None]) -> float | None:
    return recent_vec_value(vec, max_stale=1)


def _cagr_pct(vec: list[float | None], years: int, *, min_span: int = 3) -> float | None:
    valid = [v for v in vec if v is not None]
    if len(valid) < min_span + 1:
        return None
    step = min(years, len(valid) - 1)
    if step < min_span:
        return None
    v0, v1 = valid[-1 - step], valid[-1]
    if v0 <= 0 or v1 <= 0:
        return None
    return round(((v1 / v0) ** (1.0 / step) - 1.0) * 100.0, 2)


# ---------------------------------------------------------------------------
# Champs complémentaires du Screener requis par les 19 préréglages Uncle Stock
# ---------------------------------------------------------------------------

UNCLE_STOCK_EXTENDED_FIELDS: tuple[dict[str, Any], ...] = (
    # Momentum relatif sectoriel 6 mois (Price.diff Ind 180d change)
    {
        "key": "change_6m_vs_sector_pct",
        "label": "Surperf. 6M vs Secteur (%)",
        "category": "performance",
        "subgroup": "Performances",
        "type": "number",
        "unit": "pct",
        "storage": "dynamic",
        "description": "Écart de performance 6 mois (~180j) par rapport à la médiane du secteur (Price.diff Ind 180d change)",
    },
    # Multiples Uncle Stock complémentaires
    {
        "key": "p_nnwc",
        "label": "Cap. / NNWC (Liquidation Graham)",
        "category": "valuation",
        "subgroup": "Actifs Nets & Cash",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Capitalisation / (Cash + 0,75×Créances + 0,5×Stocks − Passif total)",
    },
    {
        "key": "p_tbv",
        "label": "Price / Tangible Book (P/TBV)",
        "category": "valuation",
        "subgroup": "Actifs Nets & Cash",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Capitalisation / Capitaux propres tangibles ordinaires (hors goodwill & incorporels)",
    },
    {
        "key": "p_gp",
        "label": "Price / Gross Profit (P/GP)",
        "category": "valuation",
        "subgroup": "Multiples",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Capitalisation boursière rapportée à la marge brute annuelle",
    },
    {
        "key": "p_cfo",
        "label": "Price / Cash-Flow Op. (P/CFO)",
        "category": "valuation",
        "subgroup": "Multiples",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Capitalisation boursière rapportée au flux de trésorerie opérationnel (CFO)",
    },
    {
        "key": "ev_sales",
        "label": "EV / Chiffre d'affaires (EV/Sales)",
        "category": "valuation",
        "subgroup": "Multiples",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Valeur d'entreprise (signée, négative si cash > cap. + dette) rapportée au CA",
    },
    {
        "key": "allen_ev_ebitda",
        "label": "Allen EV / EBITDA",
        "category": "valuation",
        "subgroup": "Multiples",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Valeur d'entreprise signée / EBITDA (calculé uniquement si EBITDA > 0 ; < 0 si VE négative)",
    },
    {
        "key": "ebit_yield_pct",
        "label": "EBIT Yield (EBIT / EV %)",
        "category": "valuation",
        "subgroup": "Rendements Cash",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "Rendement opérationnel d'acquisition EBIT / Valeur d'Entreprise (%)",
    },
    # Croissance, Solvabilité, Piotroski 5A & Grandeurs normalisées EUR
    {
        "key": "ni_cagr_5y_pct",
        "label": "TCAM Résultat net 5A (%/an)",
        "category": "quality",
        "subgroup": "Croissance & GARP",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "Taux de croissance annuel composé du résultat net sur 5 ans (%)",
    },
    {
        "key": "net_debt_to_equity_pct",
        "label": "Dette nette / Fonds propres (%)",
        "category": "quality",
        "subgroup": "Bilan & Sécurité",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "Dette nette rapportée aux capitaux propres (négatif si trésorerie nette excédentaire, %)",
    },
    {
        "key": "fcf_to_lt_debt_5y_pct",
        "label": "FCF / Dette LT moy. 5A (%)",
        "category": "quality",
        "subgroup": "Bilan & Sécurité",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "Moyenne 5 ans du ratio Free Cash-Flow / Dette long terme & baux (%)",
    },
    {
        "key": "piotroski_5y_avg",
        "label": "Piotroski F-Score moy. 5A (/9)",
        "category": "scores",
        "subgroup": "Scores Fondamentaux",
        "type": "number",
        "unit": "score9",
        "storage": "metrics",
        "description": "Moyenne sur 5 exercices du score Piotroski F-Score (/9)",
    },
    {
        "key": "ev_eur_m",
        "label": "Valeur d'Entreprise (M€)",
        "category": "valuation",
        "subgroup": "Taille & Liquidité",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Valeur d'entreprise signée convertie en millions d'euros (≤ 0 si trésorerie nette > capitalisation)",
    },
    {
        "key": "ebit_ttm_m",
        "label": "EBIT TTM (M€)",
        "category": "quality",
        "subgroup": "Bilan & Sécurité",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Résultat opérationnel EBIT annuel / TTM converti en millions d'euros",
    },
    {
        "key": "ebitda_ttm_m",
        "label": "EBITDA TTM (M€)",
        "category": "quality",
        "subgroup": "Bilan & Sécurité",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "EBITDA annuel / TTM converti en millions d'euros",
    },
    {
        "key": "cfo_ttm_m",
        "label": "Cash-Flow Op. CFO (M€)",
        "category": "quality",
        "subgroup": "Bilan & Sécurité",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Flux de trésorerie opérationnel (CFO) converti en millions d'euros",
    },
    {
        "key": "eps_ttm_eur",
        "label": "BPA TTM (€)",
        "category": "valuation",
        "subgroup": "Multiples",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Bénéfice par action dilué converti en euros",
    },
    {
        "key": "price_eur",
        "label": "Cours converti (€)",
        "category": "performance",
        "subgroup": "Taille & Liquidité",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Dernier cours unitaire converti en euros (gère GBX/GBp ÷ 100)",
    },
)


def compute_uncle_stock_extra_metrics(
    *,
    currency: str,
    cur_p: float | None,
    market_cap: float | None,
    cur_rev: float | None,
    cur_gp: float | None,
    cur_ebit: float | None,
    cur_cfo: float | None,
    cur_liab: float | None,
    cur_net_debt: float | None,
    piotroski_f: float | None,
    ann_series: dict[str, Any] | None,
    ann_dates: list[str] | None,
    annual_tables: dict[str, Any] | None,
    eod_fund: dict[str, Any] | None,
    convert_to_eur_fn: Any,
    fx_map: dict[str, float] | None,
    ttm_eps: float | None = None,
    trading_currency: str | None = None,
    ev_eod_scale: float = 1.0,
    cur_ebitda_override: float | None = None,
    cur_eq_override: float | None = None,
    cur_tbv_override: float | None = None,
    cur_cash_eq_override: float | None = None,
    cur_ar_override: float | None = None,
    cur_inv_override: float | None = None,
) -> dict[str, Any]:
    """Calcule localement les 17 métriques stockées dans `metrics_json` pour la famille « Autres »."""
    ann = ann_series or {}
    dates = ann_dates or []
    hl = (eod_fund or {}).get("Highlights") or {}
    val_eod = (eod_fund or {}).get("Valuation") or {}

    out: dict[str, Any] = {}

    p_eur = convert_to_eur_fn(cur_p, trading_currency or currency, is_per_share_price=True, fx_map=fx_map)
    out["price_eur"] = _round_opt(p_eur, 4)

    # BPA TTM comptable (somme des périodes couvrant 12 mois) > dernier BPA annuel > Highlights EODHD
    cur_eps = ttm_eps
    if cur_eps is None:
        cur_eps = _last_valid(_clean_vec(ann.get("DilutedEPS"), dates))
    if cur_eps is None:
        cur_eps = _num(hl.get("DilutedEpsTTM"))
    if cur_eps is None:
        cur_eps = _num(hl.get("EarningsShare"))
    eps_eur = convert_to_eur_fn(cur_eps, currency, is_per_share_price=False, fx_map=fx_map)
    out["eps_ttm_eur"] = _round_opt(eps_eur, 2)

    ebitda_l = _clean_vec(ann.get("EBITDA"), dates)
    cur_ebitda = cur_ebitda_override if cur_ebitda_override is not None else _last_valid(ebitda_l)
    if cur_ebitda is None:
        cur_ebitda = _num(hl.get("EBITDA"))

    ebit_eur = convert_to_eur_fn(cur_ebit, currency, is_per_share_price=False, fx_map=fx_map)
    ebitda_eur = convert_to_eur_fn(cur_ebitda, currency, is_per_share_price=False, fx_map=fx_map)
    cfo_eur = convert_to_eur_fn(cur_cfo, currency, is_per_share_price=False, fx_map=fx_map)
    out["ebit_ttm_m"] = _round_opt(ebit_eur / 1e6, 2) if ebit_eur is not None else None
    out["ebitda_ttm_m"] = _round_opt(ebitda_eur / 1e6, 2) if ebitda_eur is not None else None
    out["cfo_ttm_m"] = _round_opt(cfo_eur / 1e6, 2) if cfo_eur is not None else None

    # Valeur d'entreprise signée en devise comptable (priorité à MCap_rep + NetDebt_rep élargie)
    ev_eod_raw = _num(val_eod.get("EnterpriseValue"))
    ev_eod = (ev_eod_raw * ev_eod_scale) if (ev_eod_raw is not None and ev_eod_scale is not None) else None
    ev_calc = (market_cap + cur_net_debt) if (market_cap is not None and cur_net_debt is not None) else None
    ev_signed = ev_calc if ev_calc is not None else (ev_eod if (ev_eod is not None and ev_eod != 0) else None)

    ev_eur = convert_to_eur_fn(ev_signed, currency, is_per_share_price=False, fx_map=fx_map)
    out["ev_eur_m"] = _round_opt(ev_eur / 1e6, 2) if ev_eur is not None else None

    # NNWC = Cash + 0.75 * Accounts Receivable + 0.50 * Inventory - Total Liabilities
    cash_eq_l = _clean_vec(ann.get("CashAndCashEquivalents"), dates)
    cash_st_l = _clean_vec(ann.get("CashCashEquivalentsAndShortTermInvestments"), dates)
    ar_l = _clean_vec(ann.get("AccountsReceivable"), dates)
    inv_l = _clean_vec(ann.get("Inventory"), dates)
    cur_cash_eq = cur_cash_eq_override if cur_cash_eq_override is not None else _last_valid(cash_eq_l)
    if cur_cash_eq is None:
        cur_cash_eq = _last_valid(cash_st_l)
    cur_ar = cur_ar_override if cur_ar_override is not None else _last_valid(ar_l)
    cur_inv = cur_inv_override if cur_inv_override is not None else _last_valid(inv_l)
    if cur_cash_eq is not None and cur_liab is not None and market_cap and market_cap > 0:
        nnwc = cur_cash_eq + 0.75 * (cur_ar or 0.0) + 0.50 * (cur_inv or 0.0) - cur_liab
        out["p_nnwc"] = sanitize_positive_multiple(market_cap / nnwc, max_val=5_000.0, digits=2) if nnwc > 0 else None
    else:
        out["p_nnwc"] = None

    # Common Tangible Book Value (P/TBV)
    eq_l = _clean_vec(ann.get("StockholdersEquity"), dates)
    cur_eq = cur_eq_override if cur_eq_override is not None else _last_valid(eq_l)
    tbv_direct = cur_tbv_override if cur_tbv_override is not None else _last_valid(_clean_vec(ann.get("eod_balance_netTangibleAssets"), dates))
    gw_int = _last_valid(_clean_vec(ann.get("GoodwillAndIntangibleAssets"), dates))
    if gw_int is None:
        gw_v = _last_valid(_clean_vec(ann.get("eod_balance_goodWill"), dates))
        int_v = _last_valid(_clean_vec(ann.get("eod_balance_intangibleAssets"), dates))
        if gw_v is not None or int_v is not None:
            gw_int = (gw_v or 0.0) + (int_v or 0.0)
    pref_v = _last_valid(_clean_vec(ann.get("eod_balance_preferredStockTotalEquity"), dates)) or 0.0
    tbv = tbv_direct if tbv_direct is not None else ((cur_eq - (gw_int or 0.0)) if cur_eq is not None else None)
    ctbv = (tbv - max(0.0, pref_v)) if tbv is not None else None
    out["p_tbv"] = (
        sanitize_positive_multiple(market_cap / ctbv, max_val=5_000.0, digits=2)
        if (market_cap and market_cap > 0 and ctbv is not None and ctbv > 0)
        else None
    )

    # Price / Gross Profit & Price / Cash Flow from Operations
    out["p_gp"] = (
        sanitize_positive_multiple(market_cap / cur_gp, max_val=5_000.0, digits=2)
        if (market_cap and market_cap > 0 and cur_gp is not None and cur_gp > 0)
        else None
    )
    out["p_cfo"] = (
        sanitize_positive_multiple(market_cap / cur_cfo, max_val=5_000.0, digits=2)
        if (market_cap and market_cap > 0 and cur_cfo is not None and cur_cfo > 0)
        else None
    )

    # EV / Revenue, Allen EV / EBITDA & EBIT Yield
    ev_rev_eod = sanitize_positive_multiple(val_eod.get("EnterpriseValueRevenue"), max_val=2_500.0, digits=2)
    assets_l = _clean_vec(ann.get("TotalAssets"), dates)
    cur_assets_ref = _last_valid(assets_l)
    rev_floor = max(1_000.0, 0.001 * cur_assets_ref) if (cur_assets_ref and cur_assets_ref > 100_000.0) else 0.0
    if ev_signed is not None and cur_rev is not None and cur_rev > rev_floor:
        ev_s_raw = ev_signed / cur_rev
        out["ev_sales"] = _round_opt(ev_s_raw, 2) if abs(ev_s_raw) <= 2_500.0 else None
    elif ev_rev_eod is not None:
        out["ev_sales"] = ev_rev_eod
    else:
        out["ev_sales"] = None

    if ev_signed is not None and cur_ebitda is not None and cur_ebitda > 0:
        allen_raw = ev_signed / cur_ebitda
        out["allen_ev_ebitda"] = _round_opt(allen_raw, 2) if abs(allen_raw) <= 2_500.0 else None
    else:
        out["allen_ev_ebitda"] = None

    if cur_ebit is not None and ev_signed is not None:
        if ev_signed > 0:
            out["ebit_yield_pct"] = _round_opt(max(-999.0, min(999.0, (cur_ebit / ev_signed) * 100.0)), 2)
        elif ev_signed <= 0 and cur_ebit > 0:
            base_mc = market_cap if (market_cap and market_cap > 0) else cur_ebit
            out["ebit_yield_pct"] = _round_opt(min(999.0, max(100.0, (cur_ebit / base_mc) * 100.0)), 2)
        else:
            out["ebit_yield_pct"] = None
    else:
        out["ebit_yield_pct"] = None

    # TCAM Résultat net 5A & Dette nette / Fonds propres
    ni_l = _clean_vec(ann.get("NetIncome"), dates)
    out["ni_cagr_5y_pct"] = _cagr_pct(ni_l, 5, min_span=3)
    out["net_debt_to_equity_pct"] = safe_positive_denom_ratio(
        cur_net_debt, cur_eq, scale=100.0, max_abs=5_000.0
    )

    # FCF / Long-term Debt (moyenne 5 ans, immunisée contre un résidu de bail 1 € type ALCOG.PA)
    fcf_raw_l = _clean_vec(ann.get("FreeCashFlow"), dates)
    cfo_l = _clean_vec(ann.get("OperatingCashFlow"), dates)
    capex_l = _clean_vec(ann.get("CapitalExpenditure"), dates)
    lt_debt_l = _clean_vec(ann.get("LongTermDebt"), dates)
    lt_lease_l = _clean_vec(ann.get("eod_balance_capitalLeaseObligations"), dates)
    n_yrs = len(dates)
    fcf_ltd_ratios: list[float] = []
    for i in range(max(0, n_yrs - 5), n_yrs):
        f_i = fcf_raw_l[i] if i < len(fcf_raw_l) else None
        if f_i is None:
            c_i = cfo_l[i] if i < len(cfo_l) else None
            cx_i = capex_l[i] if i < len(capex_l) else None
            if c_i is not None and cx_i is not None:
                f_i = c_i - abs(cx_i)
        if f_i is None:
            continue
        a_i = assets_l[i] if i < len(assets_l) else None
        ltd_floor = max(1_000.0, 0.001 * a_i) if (a_i and a_i > 50_000.0) else 0.0
        ld_i = lt_debt_l[i] if i < len(lt_debt_l) else None
        ll_i = lt_lease_l[i] if i < len(lt_lease_l) else None
        tot_ltd = ((ld_i or 0.0) + (ll_i or 0.0)) if (ld_i is not None or ll_i is not None) else None
        if tot_ltd is not None and tot_ltd > ltd_floor:
            fcf_ltd_ratios.append(max(-500.0, min(500.0, (f_i / tot_ltd) * 100.0)))
        elif (tot_ltd is not None and tot_ltd <= ltd_floor or (tot_ltd is None and a_i is not None)) and f_i > 0:
            fcf_ltd_ratios.append(200.0)
    out["fcf_to_lt_debt_5y_pct"] = (
        _round_opt(sum(fcf_ltd_ratios) / len(fcf_ltd_ratios), 2) if fcf_ltd_ratios else None
    )

    # Piotroski F-Score moyenne 5A
    pio_raw = ((annual_tables or {}).get("piotroski") or {}).get("scores") or []
    pio_5 = [v for v in (_num(x) for x in pio_raw[-5:]) if v is not None]
    if pio_5:
        out["piotroski_5y_avg"] = _round_opt(sum(pio_5) / len(pio_5), 2)
    elif piotroski_f is not None:
        out["piotroski_5y_avg"] = _round_opt(float(piotroski_f), 2)
    else:
        out["piotroski_5y_avg"] = None

    return out


def compute_universe_sector_6m_map(conn: Any) -> dict[str, float]:
    """Calcule pour chaque action `change_6m_vs_sector_pct` (`Price.diff Ind 180d change`)."""
    rows = conn.execute(
        """
        SELECT symbol,
               LOWER(TRIM(COALESCE(sector, ''))) AS sec,
               CAST(json_extract(metrics_json, '$.change_6m_pct') AS REAL) AS c6m
        FROM finance_screener_snapshots
        WHERE COALESCE(asset_type, 'stock') != 'etf'
          AND json_extract(metrics_json, '$.change_6m_pct') IS NOT NULL
        """
    ).fetchall()
    if not rows:
        return {}

    by_sec: dict[str, list[float]] = {}
    all_vals: list[float] = []
    parsed: list[tuple[str, str, float]] = []
    for r in rows:
        c6m = _num(r["c6m"])
        if c6m is None:
            continue
        sym = str(r["symbol"])
        sec = str(r["sec"] or "")
        all_vals.append(c6m)
        if sec:
            by_sec.setdefault(sec, []).append(c6m)
        parsed.append((sym, sec, c6m))

    if not parsed:
        return {}

    univ_med = statistics.median(all_vals) if len(all_vals) >= 2 else 0.0
    sec_meds = {sec: statistics.median(vals) for sec, vals in by_sec.items() if len(vals) >= 2}
    return {
        sym: round(c6m - sec_meds.get(sec, univ_med), 2)
        for sym, sec, c6m in parsed
    }


# ---------------------------------------------------------------------------
# Famille #7 « Filtres persos » : vos 19 préréglages Uncle Stock pré-classés
# ---------------------------------------------------------------------------

UNCLE_STOCK_OTHER_FAMILY: dict[str, Any] = {
    "id": "filtres_persos",
    "order": 7,
    "label": "7. Filtres persos",
    "short_label": "Filtres persos",
    "description": "Vos filtres enregistrés, nommés et classés par catégorie (incluant vos 19 stratégies importées depuis Uncle Stock).",
}

_RAW_UNCLE_STOCK_PRESETS: tuple[dict[str, Any], ...] = (
    # 1. Stratégie 3 conq (10-42-24.png)
    {
        "id": "us_strategie_3_conq",
        "number": None,
        "family": "autres",
        "name": "Stratégie 3 conq",
        "description": "PER < 13 · Dette / Fonds propres < 70 % · TCAM Résultat net (5 ans) > 30 % · Tri : Perf. 1 an ↓",
        "rationale": "Stratégie 3 (Conquérir la Bourse) : sélectionne les valeurs peu chères à croissance bénéficiaire explosive sur 5 ans et endettement contenu, classées par momentum 12 mois.",
        "sort_by": "change_1y_pct",
        "sort_dir": "desc",
        "default_market_zones": [],
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["change_1y_pct", "pe_ttm", "debt_to_equity_pct", "ni_cagr_5y_pct", "p_cfo", "score:uncle_stock_score"],
        "ranking_weights": [],
        "rules": [
            {"kind": "metric", "field": "pe_ttm", "op": "between", "value": 0.01, "value_max": 13.0},
            {"kind": "metric", "field": "debt_to_equity_pct", "op": "between", "value": 0, "value_max": 70.0},
            {"kind": "metric", "field": "ni_cagr_5y_pct", "op": "gt", "value": 30.0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "pe_ttm", "op": "between", "value": 0.01, "value_max": 16.0},
            {"kind": "metric", "field": "debt_to_equity_pct", "op": "between", "value": 0, "value_max": 85.0},
            {"kind": "metric", "field": "ni_cagr_5y_pct", "op": "gt", "value": 22.0},
        ],
    },
    # 2. Baggers Monde 2 2 (10-42-28.png & 10-42-36.png)
    {
        "id": "us_baggers_monde_2_2",
        "number": None,
        "family": "autres",
        "name": "Baggers Monde 2 2",
        "description": "Surperf. 6M vs Secteur > 4 % · Cap. ≥ 6,5 M€ (7 M$) · Current Ratio > 1,6 · EBIT > 0 · US Score > 65 · EV/CA < 0,60 · TCAM CA 5A > 5 % · Allen EV/EBITDA < 6 · Europe & Asie-Pacifique",
        "rationale": "Chasseur de multibaggers internationaux hors financières combinant décote sur CA et EBITDA, bilan liquide, croissance 5 ans et surperformance relative à 180 jours.",
        "sort_by": "score:uncle_stock_score",
        "sort_dir": "desc",
        "default_market_zones": ["europe", "asia_pacific"],
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": True,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["score:uncle_stock_score", "ev_sales", "allen_ev_ebitda", "rev_cagr_5y_pct", "current_ratio", "change_6m_vs_sector_pct"],
        "ranking_weights": [],
        "rules": [
            {"kind": "metric", "field": "change_6m_vs_sector_pct", "op": "gt", "value": 4.0},
            {"kind": "metric", "field": "market_cap_eur", "op": "gte", "value": 6.5},
            {"kind": "metric", "field": "current_ratio", "op": "gt", "value": 1.60},
            {"kind": "metric", "field": "ebit_ttm_m", "op": "gt", "value": 0},
            {"kind": "score", "field": "uncle_stock_score", "op": "gt", "value": 65.0},
            {"kind": "metric", "field": "ev_sales", "op": "lt", "value": 0.60},
            {"kind": "metric", "field": "rev_cagr_5y_pct", "op": "gt", "value": 5.0},
            {"kind": "metric", "field": "allen_ev_ebitda", "op": "lt", "value": 6.0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "change_6m_vs_sector_pct", "op": "gt", "value": 1.0},
            {"kind": "metric", "field": "market_cap_eur", "op": "gte", "value": 5.0},
            {"kind": "metric", "field": "current_ratio", "op": "gt", "value": 1.35},
            {"kind": "metric", "field": "ebit_ttm_m", "op": "gt", "value": 0},
            {"kind": "score", "field": "uncle_stock_score", "op": "gt", "value": 58.0},
            {"kind": "metric", "field": "ev_sales", "op": "lt", "value": 0.80},
            {"kind": "metric", "field": "rev_cagr_5y_pct", "op": "gt", "value": 3.0},
            {"kind": "metric", "field": "allen_ev_ebitda", "op": "lt", "value": 7.5},
        ],
    },
    # 3. Stratégie 4 conqu (10-42-46.png)
    {
        "id": "us_strategie_4_conqu",
        "number": None,
        "family": "autres",
        "name": "Stratégie 4 conqu",
        "description": "PER < 15 · Dette / Fonds propres < 70 % · TCAM Résultat net (5 ans) > 30 % · Tri : Perf. 1 an ↓",
        "rationale": "Stratégie 4 (croissance à prix raisonnable / Conquérir la Bourse) : repère les valeurs de forte croissance restant bon marché, à privilégier en cycle économique porteur.",
        "sort_by": "change_1y_pct",
        "sort_dir": "desc",
        "default_market_zones": [],
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["change_1y_pct", "pe_ttm", "debt_to_equity_pct", "ni_cagr_5y_pct", "peg_ratio", "score:uncle_stock_score"],
        "ranking_weights": [],
        "rules": [
            {"kind": "metric", "field": "pe_ttm", "op": "between", "value": 0.01, "value_max": 15.0},
            {"kind": "metric", "field": "debt_to_equity_pct", "op": "between", "value": 0, "value_max": 70.0},
            {"kind": "metric", "field": "ni_cagr_5y_pct", "op": "gt", "value": 30.0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "pe_ttm", "op": "between", "value": 0.01, "value_max": 18.0},
            {"kind": "metric", "field": "debt_to_equity_pct", "op": "between", "value": 0, "value_max": 85.0},
            {"kind": "metric", "field": "ni_cagr_5y_pct", "op": "gt", "value": 22.0},
        ],
    },
    # 4. Abadie - deep val (NCAV) (10-42-51.png)
    {
        "id": "us_abadie_deep_val_ncav",
        "number": None,
        "family": "autres",
        "name": "Abadie - deep val (NCAV)",
        "description": "P/NCAV < 0,67 · Cash-Flow Op. (CFO) > 0 · Amérique du Nord & Europe · Tri : Uncle Stock Score ↓",
        "rationale": "Variante Net-Net d'Abadie : exige une décote patrimoniale Graham stricte (< 0,67× NCAV) couplée à un flux opérationnel positif pour écarter les brûleurs de cash.",
        "sort_by": "score:uncle_stock_score",
        "sort_dir": "desc",
        "default_market_zones": ["north_america", "europe"],
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["score:uncle_stock_score", "p_ncav", "cfo_ttm_m", "pb_ratio", "piotroski_f", "mos_intrinsic_pct"],
        "ranking_weights": [],
        "rules": [
            {"kind": "metric", "field": "p_ncav", "op": "between", "value": 0.01, "value_max": 0.67},
            {"kind": "metric", "field": "cfo_ttm_m", "op": "gt", "value": 0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "p_ncav", "op": "between", "value": 0.01, "value_max": 0.85},
            {"kind": "metric", "field": "cfo_ttm_m", "op": "gt", "value": 0},
        ],
    },
    # 5. NCAV + NNCW (10-42-55.png)
    {
        "id": "us_ncav_nncw",
        "number": None,
        "family": "autres",
        "name": "NCAV + NNCW",
        "description": "Price / NCAV < 2,00 · Price / Net-Net Working Capital (NNWC) < 3,00 · Tri : Uncle Stock Score ↓",
        "rationale": "Double filtre de valeur de liquidation Graham combinant l'actif courant net (NCAV) et le besoin en fonds de roulement liquidatif pondéré (NNWC).",
        "sort_by": "score:uncle_stock_score",
        "sort_dir": "desc",
        "default_market_zones": [],
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["score:uncle_stock_score", "p_ncav", "p_nnwc", "pb_ratio", "net_cash_to_mcap_pct", "piotroski_f"],
        "ranking_weights": [],
        "rules": [
            {"kind": "metric", "field": "p_ncav", "op": "between", "value": 0.01, "value_max": 2.00},
            {"kind": "metric", "field": "p_nnwc", "op": "between", "value": 0.01, "value_max": 3.00},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "p_ncav", "op": "between", "value": 0.01, "value_max": 2.50},
            {"kind": "metric", "field": "p_nnwc", "op": "between", "value": 0.01, "value_max": 3.75},
        ],
    },
    # 6. NCAC<0.67 + EV/EB (Europe) (10-42-59.png)
    {
        "id": "us_ncac_067_ev_eb_eu",
        "number": None,
        "family": "autres",
        "name": "NCAC<0.67 + EV/EB",
        "description": "Price / NCAV < 0,67 · Allen EV / EBITDA < 0 (VE négative & EBITDA > 0) · Europe · Tri : Uncle Stock Score ↓",
        "rationale": "Cible en Europe les Net-Nets ultra-décotées dont la trésorerie nette excède la capitalisation boursière tout en dégageant un EBITDA positif.",
        "sort_by": "score:uncle_stock_score",
        "sort_dir": "desc",
        "default_market_zones": ["europe"],
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["score:uncle_stock_score", "p_ncav", "allen_ev_ebitda", "ev_eur_m", "net_cash_to_mcap_pct", "ebitda_ttm_m"],
        "ranking_weights": [],
        "rules": [
            {"kind": "metric", "field": "p_ncav", "op": "between", "value": 0.01, "value_max": 0.67},
            {"kind": "metric", "field": "allen_ev_ebitda", "op": "lt", "value": 0.0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "p_ncav", "op": "between", "value": 0.01, "value_max": 0.90},
            {"kind": "metric", "field": "allen_ev_ebitda", "op": "lt", "value": 1.5},
        ],
    },
    # 7. Ultra Baggers Mix (P/GP) (10-43-03.png)
    {
        "id": "us_ultra_baggers_mix_gp",
        "number": None,
        "family": "autres",
        "name": "Ultra Baggers Mix (P/GP)",
        "description": "Price / Gross Profit < 0,50 · BPA < 11 € (12 $) · Current Ratio > 1,50 · Cap. < 460 M€ (500 M$) · Croiss. CA 1A > 8 % · Europe",
        "rationale": "Small-caps européennes en croissance payées moins d'une demi-année de marge brute avec un bilan court terme solide.",
        "sort_by": "score:uncle_stock_score",
        "sort_dir": "desc",
        "default_market_zones": ["europe"],
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["score:uncle_stock_score", "p_gp", "rev_yoy_pct", "current_ratio", "eps_ttm_eur", "market_cap_eur"],
        "ranking_weights": [],
        "rules": [
            {"kind": "metric", "field": "p_gp", "op": "between", "value": 0.01, "value_max": 0.50},
            {"kind": "metric", "field": "eps_ttm_eur", "op": "lt", "value": 11.0},
            {"kind": "metric", "field": "current_ratio", "op": "gt", "value": 1.50},
            {"kind": "metric", "field": "market_cap_eur", "op": "lt", "value": 460.0},
            {"kind": "metric", "field": "rev_yoy_pct", "op": "gt", "value": 8.0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "p_gp", "op": "between", "value": 0.01, "value_max": 0.70},
            {"kind": "metric", "field": "eps_ttm_eur", "op": "lt", "value": 15.0},
            {"kind": "metric", "field": "current_ratio", "op": "gt", "value": 1.30},
            {"kind": "metric", "field": "market_cap_eur", "op": "lt", "value": 650.0},
            {"kind": "metric", "field": "rev_yoy_pct", "op": "gt", "value": 5.0},
        ],
    },
    # 8. Ultra Baggers Cro (10-43-09.png)
    {
        "id": "us_ultra_baggers_cro",
        "number": None,
        "family": "autres",
        "name": "Ultra Baggers Cro",
        "description": "Price / Gross Profit < 0,75 · Croiss. CA 1A > 8 % · EV / EBITDA < 5,0 · Cap. < 460 M€ (500 M$) · Europe",
        "rationale": "Variante croissance des Ultra Baggers européens : combine faible multiple de marge brute, EV/EBITDA < 5 et dynamique commerciale > 8 %.",
        "sort_by": "score:uncle_stock_score",
        "sort_dir": "desc",
        "default_market_zones": ["europe"],
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["score:uncle_stock_score", "p_gp", "ev_ebitda", "rev_yoy_pct", "market_cap_eur", "roic_pct"],
        "ranking_weights": [],
        "rules": [
            {"kind": "metric", "field": "p_gp", "op": "between", "value": 0.01, "value_max": 0.75},
            {"kind": "metric", "field": "rev_yoy_pct", "op": "gt", "value": 8.0},
            {"kind": "metric", "field": "ev_ebitda", "op": "between", "value": 0.01, "value_max": 5.00},
            {"kind": "metric", "field": "market_cap_eur", "op": "lt", "value": 460.0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "p_gp", "op": "between", "value": 0.01, "value_max": 1.00},
            {"kind": "metric", "field": "rev_yoy_pct", "op": "gt", "value": 5.0},
            {"kind": "metric", "field": "ev_ebitda", "op": "between", "value": 0.01, "value_max": 6.50},
            {"kind": "metric", "field": "market_cap_eur", "op": "lt", "value": 650.0},
        ],
    },
    # 9. Ultra Baggers Cyc (10-43-25.png)
    {
        "id": "us_ultra_baggers_cyc",
        "number": None,
        "family": "autres",
        "name": "Ultra Baggers Cyc",
        "description": "P/S < 0,40 · Price / Tangible Book < 1,00 · EBITDA > 0 · Dette nette / FP < 100 % · Cap. < 460 M€ (500 M$) · Europe",
        "rationale": "Cible les petites valeurs cycliques européennes rentables (EBITDA > 0) cotant sous leurs capitaux propres tangibles et à P/S < 0,40.",
        "sort_by": "score:uncle_stock_score",
        "sort_dir": "desc",
        "default_market_zones": ["europe"],
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["score:uncle_stock_score", "ps_ratio", "p_tbv", "ebitda_ttm_m", "net_debt_to_equity_pct", "market_cap_eur"],
        "ranking_weights": [],
        "rules": [
            {"kind": "metric", "field": "ps_ratio", "op": "between", "value": 0.01, "value_max": 0.40},
            {"kind": "metric", "field": "p_tbv", "op": "between", "value": 0.01, "value_max": 1.00},
            {"kind": "metric", "field": "ebitda_ttm_m", "op": "gt", "value": 0},
            {"kind": "metric", "field": "net_debt_to_equity_pct", "op": "lt", "value": 100.0},
            {"kind": "metric", "field": "market_cap_eur", "op": "lt", "value": 460.0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "ps_ratio", "op": "between", "value": 0.01, "value_max": 0.55},
            {"kind": "metric", "field": "p_tbv", "op": "between", "value": 0.01, "value_max": 1.25},
            {"kind": "metric", "field": "ebitda_ttm_m", "op": "gt", "value": 0},
            {"kind": "metric", "field": "net_debt_to_equity_pct", "op": "lt", "value": 120.0},
            {"kind": "metric", "field": "market_cap_eur", "op": "lt", "value": 650.0},
        ],
    },
    # 10. Baggers Europe 20 (10-43-33.png)
    {
        "id": "us_baggers_europe_20",
        "number": None,
        "family": "autres",
        "name": "Baggers Europe 20",
        "description": "Cap. ≥ 4,6 M€ (5 M$) · EV / CA < 0,40 · Surperf. 6M vs Secteur > 4 % · US Score > 65 · EBIT > 0 · Europe",
        "rationale": "Sélectionne les valeurs européennes rentables très décotées sur leur chiffre d'affaires (EV/Sales < 0,40), dotées d'un score Uncle Stock > 65 et d'un momentum sectoriel positif.",
        "sort_by": "score:uncle_stock_score",
        "sort_dir": "desc",
        "default_market_zones": ["europe"],
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["score:uncle_stock_score", "ev_sales", "change_6m_vs_sector_pct", "ebit_ttm_m", "market_cap_eur", "mos_intrinsic_pct"],
        "ranking_weights": [],
        "rules": [
            {"kind": "metric", "field": "market_cap_eur", "op": "gte", "value": 4.6},
            {"kind": "metric", "field": "ev_sales", "op": "lt", "value": 0.40},
            {"kind": "metric", "field": "change_6m_vs_sector_pct", "op": "gt", "value": 4.0},
            {"kind": "score", "field": "uncle_stock_score", "op": "gt", "value": 65.0},
            {"kind": "metric", "field": "ebit_ttm_m", "op": "gt", "value": 0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "market_cap_eur", "op": "gte", "value": 3.5},
            {"kind": "metric", "field": "ev_sales", "op": "lt", "value": 0.60},
            {"kind": "metric", "field": "change_6m_vs_sector_pct", "op": "gt", "value": 1.0},
            {"kind": "score", "field": "uncle_stock_score", "op": "gt", "value": 58.0},
            {"kind": "metric", "field": "ebit_ttm_m", "op": "gt", "value": 0},
        ],
    },
    # 11. micro cap pio + n (10-43-36.png)
    {
        "id": "us_micro_cap_pio_n",
        "number": None,
        "family": "autres",
        "name": "micro cap pio + n",
        "description": "Cours / Valeur Intrinsèque < 0,80 · Cap. < 275 M€ (300 M$) · Valeur d'Entreprise ≤ 0 M€ · Amérique du Nord & Europe",
        "rationale": "Repère les micro-caps à valeur d'entreprise négative (trésorerie nette supérieure à la capitalisation) décotées d'au moins 20 % sur leur valeur intrinsèque.",
        "sort_by": "score:uncle_stock_score",
        "sort_dir": "desc",
        "default_market_zones": ["north_america", "europe"],
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["score:uncle_stock_score", "price_to_iv", "ev_eur_m", "net_cash_to_mcap_pct", "piotroski_f", "market_cap_eur"],
        "ranking_weights": [],
        "rules": [
            {"kind": "metric", "field": "price_to_iv", "op": "between", "value": 0.01, "value_max": 0.80},
            {"kind": "metric", "field": "market_cap_eur", "op": "lt", "value": 275.0},
            {"kind": "metric", "field": "ev_eur_m", "op": "lte", "value": 0.0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "price_to_iv", "op": "between", "value": 0.01, "value_max": 0.95},
            {"kind": "metric", "field": "market_cap_eur", "op": "lt", "value": 400.0},
            {"kind": "metric", "field": "ev_eur_m", "op": "lte", "value": 15.0},
        ],
    },
    # 12. Stratégie 1 conqu (10-43-40.png)
    {
        "id": "us_strategie_1_conqu",
        "number": None,
        "family": "autres",
        "name": "Stratégie 1 conqu",
        "description": "P/B < 0,80 · PER < 13 · Dette / Fonds propres < 60 % · Europe · Tri : Perf. 1 an ↓",
        "rationale": "Stratégie 1 (Conquérir la Bourse) : valeur rentable, peu endettée et décotée sur ses capitaux propres en Europe, classée par force relative sur 1 an.",
        "sort_by": "change_1y_pct",
        "sort_dir": "desc",
        "default_market_zones": ["europe"],
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["change_1y_pct", "pb_ratio", "pe_ttm", "debt_to_equity_pct", "roe_pct", "score:uncle_stock_score"],
        "ranking_weights": [],
        "rules": [
            {"kind": "metric", "field": "pb_ratio", "op": "between", "value": 0.01, "value_max": 0.80},
            {"kind": "metric", "field": "pe_ttm", "op": "between", "value": 0.01, "value_max": 13.0},
            {"kind": "metric", "field": "debt_to_equity_pct", "op": "between", "value": 0, "value_max": 60.0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "pb_ratio", "op": "between", "value": 0.01, "value_max": 1.00},
            {"kind": "metric", "field": "pe_ttm", "op": "between", "value": 0.01, "value_max": 15.0},
            {"kind": "metric", "field": "debt_to_equity_pct", "op": "between", "value": 0, "value_max": 75.0},
        ],
    },
    # 13. Uncle stock score (10-43-43.png)
    {
        "id": "us_uncle_stock_score_eu",
        "number": None,
        "family": "autres",
        "name": "Uncle stock score",
        "description": "Performance 6 mois (180j) > +10 % · Europe · Tri : Uncle Stock Score ↓",
        "rationale": "Classement pur par le score global GARP Uncle Stock sur les actions européennes en tendance haussière sur 6 mois.",
        "sort_by": "score:uncle_stock_score",
        "sort_dir": "desc",
        "default_market_zones": ["europe"],
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["score:uncle_stock_score", "change_6m_pct", "score:quality_score", "score:value_score", "mos_intrinsic_pct", "us_advice"],
        "ranking_weights": [],
        "rules": [
            {"kind": "metric", "field": "change_6m_pct", "op": "gt", "value": 10.0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "change_6m_pct", "op": "gt", "value": 5.0},
        ],
    },
    # 14. NCAV<0.67 + EV/EB (10-43-46.png)
    {
        "id": "us_ncav_067_ev_eb_nae",
        "number": None,
        "family": "autres",
        "name": "NCAV<0.67 + EV/EB",
        "description": "P/NCAV < 0,67 · Allen EV/EBITDA < 0 · Cours > 0,92 € (1 $) · FCF / Dette LT moy. 5A > 10 % · Amérique du Nord & Europe",
        "rationale": "Net-Nets rentables à valeur d'entreprise négative (Amérique du Nord & Europe), filtrant les penny stocks (< 1 $) et exigeant une capacité historique de remboursement FCF/Dette LT > 10 %.",
        "sort_by": "score:uncle_stock_score",
        "sort_dir": "desc",
        "default_market_zones": ["north_america", "europe"],
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["score:uncle_stock_score", "p_ncav", "allen_ev_ebitda", "fcf_to_lt_debt_5y_pct", "price_eur", "net_cash_to_mcap_pct"],
        "ranking_weights": [],
        "rules": [
            {"kind": "metric", "field": "p_ncav", "op": "between", "value": 0.01, "value_max": 0.67},
            {"kind": "metric", "field": "allen_ev_ebitda", "op": "lt", "value": 0.0},
            {"kind": "metric", "field": "price_eur", "op": "gt", "value": 0.92},
            {"kind": "metric", "field": "fcf_to_lt_debt_5y_pct", "op": "gt", "value": 10.0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "p_ncav", "op": "between", "value": 0.01, "value_max": 0.90},
            {"kind": "metric", "field": "allen_ev_ebitda", "op": "lt", "value": 2.0},
            {"kind": "metric", "field": "price_eur", "op": "gt", "value": 0.50},
            {"kind": "metric", "field": "fcf_to_lt_debt_5y_pct", "op": "gt", "value": 5.0},
        ],
    },
    # 15. Baggers Europe 2 (10-43-48.png)
    {
        "id": "us_baggers_europe_2",
        "number": None,
        "family": "autres",
        "name": "Baggers Europe 2",
        "description": "P/S < 0,30 · EV / EBITDA < 6,0 · Price / Tangible Book < 1,00 · Surperf. 6M vs Secteur > 4 % · Cap. ≥ 4,6 M€ (5 M$) · Europe",
        "rationale": "Triple décote européenne (CA, EBITDA et actif net tangible) confirmée par une surperformance boursière relative sur 180 jours.",
        "sort_by": "score:uncle_stock_score",
        "sort_dir": "desc",
        "default_market_zones": ["europe"],
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["score:uncle_stock_score", "ps_ratio", "ev_ebitda", "p_tbv", "change_6m_vs_sector_pct", "market_cap_eur"],
        "ranking_weights": [],
        "rules": [
            {"kind": "metric", "field": "ps_ratio", "op": "between", "value": 0.01, "value_max": 0.30},
            {"kind": "metric", "field": "ev_ebitda", "op": "between", "value": 0.01, "value_max": 6.00},
            {"kind": "metric", "field": "p_tbv", "op": "between", "value": 0.01, "value_max": 1.00},
            {"kind": "metric", "field": "change_6m_vs_sector_pct", "op": "gt", "value": 4.0},
            {"kind": "metric", "field": "market_cap_eur", "op": "gte", "value": 4.6},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "ps_ratio", "op": "between", "value": 0.01, "value_max": 0.45},
            {"kind": "metric", "field": "ev_ebitda", "op": "between", "value": 0.01, "value_max": 7.50},
            {"kind": "metric", "field": "p_tbv", "op": "between", "value": 0.01, "value_max": 1.25},
            {"kind": "metric", "field": "change_6m_vs_sector_pct", "op": "gt", "value": 1.0},
            {"kind": "metric", "field": "market_cap_eur", "op": "gte", "value": 3.5},
        ],
    },
    # 16. Greenblatt + scor (10-43-52.png)
    {
        "id": "us_greenblatt_scor",
        "number": None,
        "family": "autres",
        "name": "Greenblatt + scor",
        "description": "ROIC > 15 % · EBIT Yield > 17 % · Piotroski moy. 5A > 5 · US Score > 65 · Hors financières/foncières · Am. Nord & Europe · Tri : ROIC ↓",
        "rationale": "Formule Magique de Greenblatt renforcée par un filtre de qualité pluriannuelle (Piotroski 5 ans > 5) et le score global Uncle Stock > 65.",
        "sort_by": "roic_pct",
        "sort_dir": "desc",
        "default_market_zones": ["north_america", "europe"],
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": True,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["roic_pct", "ebit_yield_pct", "piotroski_5y_avg", "score:uncle_stock_score", "ev_ebit", "score:greenblatt_score"],
        "ranking_weights": [],
        "rules": [
            {"kind": "metric", "field": "roic_pct", "op": "gt", "value": 15.0},
            {"kind": "metric", "field": "ebit_yield_pct", "op": "gt", "value": 17.0},
            {"kind": "metric", "field": "piotroski_5y_avg", "op": "gt", "value": 5.0},
            {"kind": "score", "field": "uncle_stock_score", "op": "gt", "value": 65.0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "roic_pct", "op": "gt", "value": 12.0},
            {"kind": "metric", "field": "ebit_yield_pct", "op": "gt", "value": 12.5},
            {"kind": "metric", "field": "piotroski_5y_avg", "op": "gt", "value": 4.5},
            {"kind": "score", "field": "uncle_stock_score", "op": "gt", "value": 58.0},
        ],
    },
    # 17. Greenblatt magic (10-43-56.png)
    {
        "id": "us_greenblatt_magic",
        "number": None,
        "family": "autres",
        "name": "Greenblatt magic",
        "description": "ROIC > 15 % · EBIT Yield > 17 % (EV/EBIT < 5,9) · Hors financières/foncières · Amérique du Nord & Europe · Tri : ROIC ↓",
        "rationale": "Version directe Uncle Stock de la Formule Magique exigeant à la fois ROIC > 15 % et un rendement opérationnel EBIT/EV > 17 %.",
        "sort_by": "roic_pct",
        "sort_dir": "desc",
        "default_market_zones": ["north_america", "europe"],
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": True,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["roic_pct", "ebit_yield_pct", "ev_ebit", "score:greenblatt_score", "score:uncle_stock_score", "fcf_yield_pct"],
        "ranking_weights": [],
        "rules": [
            {"kind": "metric", "field": "roic_pct", "op": "gt", "value": 15.0},
            {"kind": "metric", "field": "ebit_yield_pct", "op": "gt", "value": 17.0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "roic_pct", "op": "gt", "value": 12.0},
            {"kind": "metric", "field": "ebit_yield_pct", "op": "gt", "value": 12.5},
        ],
    },
    # 18. Abadie - deep val (Expert P7) (10-44-01.png)
    {
        "id": "us_abadie_deep_val_expert",
        "number": None,
        "family": "autres",
        "name": "Abadie - deep val (Expert P7)",
        "description": "Current Ratio > 2,0 · P/B < 1,0 · P/CFO < 10 · Allen EV/EBITDA < 10 · Piotroski continu > 6 · Amérique du Nord & Europe",
        "rationale": "cf. Abadie Deep Value Expert (Partie 7 – vidéo 7) : distingue les bonnes valeurs deep value des value traps grâce à la liquidité (> 2), au cash-flow opérationnel et à Piotroski > 6.",
        "sort_by": "score:uncle_stock_score",
        "sort_dir": "desc",
        "default_market_zones": ["north_america", "europe"],
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["score:uncle_stock_score", "pb_ratio", "p_cfo", "allen_ev_ebitda", "current_ratio", "score:piotroski_f_score"],
        "ranking_weights": [],
        "rules": [
            {"kind": "metric", "field": "current_ratio", "op": "gt", "value": 2.00},
            {"kind": "metric", "field": "pb_ratio", "op": "between", "value": 0.01, "value_max": 1.00},
            {"kind": "metric", "field": "p_cfo", "op": "between", "value": 0.01, "value_max": 10.0},
            {"kind": "metric", "field": "allen_ev_ebitda", "op": "lt", "value": 10.0},
            {"kind": "score", "field": "piotroski_f_score", "op": "gt", "value": 6.0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "current_ratio", "op": "gt", "value": 1.60},
            {"kind": "metric", "field": "pb_ratio", "op": "between", "value": 0.01, "value_max": 1.20},
            {"kind": "metric", "field": "p_cfo", "op": "between", "value": 0.01, "value_max": 12.0},
            {"kind": "metric", "field": "allen_ev_ebitda", "op": "lt", "value": 12.0},
            {"kind": "score", "field": "piotroski_f_score", "op": "gt", "value": 5.0},
        ],
    },
    # 19. Ultra Baggers Mix (P/S) (10-44-10.png)
    {
        "id": "us_ultra_baggers_mix_ps",
        "number": None,
        "family": "autres",
        "name": "Ultra Baggers Mix (P/S)",
        "description": "Price / Sales < 0,50 · BPA < 11 € (12 $) · Current Ratio > 1,50 · Cap. < 460 M€ (500 M$) · Croiss. CA 1A > 8 % · Europe",
        "rationale": "Variante Price/Sales (< 0,50) d'Ultra Baggers Mix ciblant les small-caps européennes en croissance avec liquidité générale > 1,5.",
        "sort_by": "score:uncle_stock_score",
        "sort_dir": "desc",
        "default_market_zones": ["europe"],
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["score:uncle_stock_score", "ps_ratio", "rev_yoy_pct", "current_ratio", "eps_ttm_eur", "market_cap_eur"],
        "ranking_weights": [],
        "rules": [
            {"kind": "metric", "field": "ps_ratio", "op": "between", "value": 0.01, "value_max": 0.50},
            {"kind": "metric", "field": "eps_ttm_eur", "op": "lt", "value": 11.0},
            {"kind": "metric", "field": "current_ratio", "op": "gt", "value": 1.50},
            {"kind": "metric", "field": "market_cap_eur", "op": "lt", "value": 460.0},
            {"kind": "metric", "field": "rev_yoy_pct", "op": "gt", "value": 8.0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "ps_ratio", "op": "between", "value": 0.01, "value_max": 0.70},
            {"kind": "metric", "field": "eps_ttm_eur", "op": "lt", "value": 15.0},
            {"kind": "metric", "field": "current_ratio", "op": "gt", "value": 1.30},
            {"kind": "metric", "field": "market_cap_eur", "op": "lt", "value": 650.0},
            {"kind": "metric", "field": "rev_yoy_pct", "op": "gt", "value": 5.0},
        ],
    },
)

_UNCLE_STOCK_DEFAULT_CATEGORY_MAP: dict[str, str] = {
    "us_baggers_monde_2_2": "Baggers & Multibaggers",
    "us_baggers_europe_20": "Baggers & Multibaggers",
    "us_baggers_europe_2": "Baggers & Multibaggers",
    "us_ultra_baggers_mix_gp": "Baggers & Multibaggers",
    "us_ultra_baggers_cro": "Baggers & Multibaggers",
    "us_ultra_baggers_cyc": "Baggers & Multibaggers",
    "us_ultra_baggers_mix_ps": "Baggers & Multibaggers",
    "us_abadie_deep_val_ncav": "Deep Value & NCAV",
    "us_abadie_deep_val_expert": "Deep Value & NCAV",
    "us_ncav_nncw": "Deep Value & NCAV",
    "us_ncac_067_ev_eb_eu": "Deep Value & NCAV",
    "us_ncav_067_ev_eb_nae": "Deep Value & NCAV",
    "us_micro_cap_pio_n": "Deep Value & NCAV",
    "us_strategie_1_conqu": "Conquérir la Bourse",
    "us_strategie_3_conq": "Conquérir la Bourse",
    "us_strategie_4_conqu": "Conquérir la Bourse",
    "us_greenblatt_scor": "Qualité & Greenblatt",
    "us_greenblatt_magic": "Qualité & Greenblatt",
    "us_uncle_stock_score_eu": "Qualité & Greenblatt",
}

UNCLE_STOCK_OTHER_PRESETS: tuple[dict[str, Any], ...] = tuple(
    {
        **preset,
        "family": "filtres_persos",
        "category": _UNCLE_STOCK_DEFAULT_CATEGORY_MAP.get(str(preset["id"]), "Uncle Stock"),
    }
    for preset in _RAW_UNCLE_STOCK_PRESETS
)
