"""États financiers hiérarchisés façon Uncle Stock (Income, Balance Sheet, Cash Flow) + Synthèse Stock & Key Fundamentals.

Module Sprout à 0 crédit API : réutilise exclusivement les séries déjà chargées depuis SQLite,
les moteurs canoniques `_compute_balance_pack` / `_compute_income_cashflow_pack` de
`finance_uncle_stock_catalog.py`, les helpers TTM/Récent de `finance_statements.py` et
les barres EOD / snapshots screener déjà présents dans `finance_warehouse.db`.
"""

from __future__ import annotations

import json
import math
import sqlite3
from pathlib import Path
from typing import Any

from .finance_statements import (
    _dedupe_annual_dates,
    compute_ttm_flow,
    latest_interim_balance_date,
    latest_interim_value,
)
from .finance_uncle_stock_catalog import (
    _compute_balance_pack,
    _compute_income_cashflow_pack,
    _pad_series,
    load_uncle_stock_reference,
)


def _num(val: Any) -> float | None:
    if isinstance(val, bool) or val is None:
        return None
    try:
        out = float(val)
    except (TypeError, ValueError):
        return None
    return out if math.isfinite(out) else None


def _div(a: float | None, b: float | None) -> float | None:
    if a is None or b is None or b == 0:
        return None
    out = a / b
    return out if math.isfinite(out) else None


def _last(vec: list[float | None] | None) -> float | None:
    if not vec:
        return None
    for v in reversed(vec):
        if v is not None and math.isfinite(v):
            return v
    return None


def _yoy_pct(vec: list[float | None] | None) -> float | None:
    if not vec:
        return None
    pts = [v for v in vec if v is not None and math.isfinite(v)]
    if len(pts) < 2 or pts[-2] == 0:
        return None
    return (pts[-1] - pts[-2]) / abs(pts[-2]) * 100.0


def _cagr_pct(vec: list[float | None] | None, max_steps: int = 5) -> float | None:
    if not vec:
        return None
    pts = [v for v in vec if v is not None and math.isfinite(v)]
    if len(pts) < 2:
        return None
    steps = min(max_steps, len(pts) - 1)
    v0, v1 = pts[-1 - steps], pts[-1]
    if v0 <= 0 or v1 <= 0 or steps <= 0:
        return None
    return ((v1 / v0) ** (1.0 / steps) - 1.0) * 100.0


def _ref_lookup() -> dict[str, dict[str, Any]]:
    return {
        str(item.get("name") or "").strip().lower(): item
        for item in load_uncle_stock_reference()
        if isinstance(item, dict) and item.get("name")
    }


def _fmt_short_date(d_str: str) -> str:
    parts = d_str.split("-")
    if len(parts) >= 2 and len(parts[0]) == 4:
        return f"{parts[1]}/{parts[0][2:]}"
    return d_str


def _fmt_quarter_label(d_str: str) -> str:
    parts = d_str.split("-")
    if len(parts) >= 2:
        try:
            q = (int(parts[1]) - 1) // 3 + 1
            return f"{parts[0]} T{q}"
        except ValueError:
            pass
    return d_str


def _fmt_compact_amount(v: float | None, currency: str = "") -> str:
    if v is None or not math.isfinite(v):
        return "—"
    abs_v = abs(v)
    cur = f" {currency}" if currency else ""
    if abs_v >= 1e12:
        return f"{v / 1e12:.2f} T{cur}"
    if abs_v >= 1e9:
        return f"{v / 1e9:.2f} B{cur}"
    if abs_v >= 1e6:
        return f"{v / 1e6:.2f} M{cur}"
    if abs_v >= 1e3:
        return f"{v / 1e3:.2f} K{cur}"
    return f"{v:.2f}{cur}"


def _fmt_pct(v: float | None, digits: int = 2, signed: bool = False) -> str:
    if v is None or not math.isfinite(v):
        return "—"
    prefix = "+" if signed and v > 0 else ""
    return f"{prefix}{v:.{digits}f}%"


def _fmt_price(v: float | None, currency: str = "", signed: bool = False) -> str:
    if v is None or not math.isfinite(v):
        return "—"
    prefix = "+" if signed and v > 0 else ""
    cur = f" {currency}" if currency else ""
    return f"{prefix}{v:.2f}{cur}"


def _fmt_ratio(v: float | None, digits: int = 2) -> str:
    if v is None or not math.isfinite(v):
        return "—"
    return f"{v:.{digits}f}"


def _unit_label(unit: str, currency: str) -> str:
    cur = currency or "EUR"
    if unit == "currency":
        return cur
    if unit == "pct":
        return "%"
    if unit == "per_share":
        return f"{cur} / action"
    if unit == "int":
        return "nombre"
    if unit == "ratio":
        return "ratio"
    return cur


_BALANCE_CANON_KEYS = frozenset(
    {
        "TotalAssets",
        "CurrentAssets",
        "CurrentLiabilities",
        "TotalLiabilitiesNetMinorityInterest",
        "StockholdersEquity",
        "CashAndCashEquivalents",
        "CashCashEquivalentsAndShortTermInvestments",
        "TotalDebt",
        "NetDebt",
        "ShortTermDebt",
        "LongTermDebt",
        "AccountsReceivable",
        "Inventory",
        "AccountsPayable",
        "NetPPE",
        "GoodwillAndIntangibleAssets",
        "RetainedEarnings",
        "WorkingCapital",
    }
)


def _build_augmented_annual_series(
    ann_series: dict[str, dict[str, float | None]],
    qtr_series: dict[str, dict[str, float | None]] | None,
) -> tuple[
    dict[str, dict[str, float | None]],
    list[str],
    str | None,
    dict[str, dict[str, float | None]],
    list[str],
    str | None,
]:
    """Prépare les séries annuelles augmentées de la colonne TTM (flux) et Récent (bilan)."""
    clean_ann = _dedupe_annual_dates(ann_series)
    ann_dates = sorted({d for vals in clean_ann.values() for d, v in vals.items() if v is not None})
    if not ann_dates:
        return clean_ann, [], None, clean_ann, [], None

    last_ann_date = ann_dates[-1]

    recent_bal_date = latest_interim_balance_date(qtr_series, after_date=last_ann_date)
    bal_series: dict[str, dict[str, float | None]] = {k: dict(v) for k, v in clean_ann.items()}
    bal_dates = list(ann_dates)
    if recent_bal_date and qtr_series:
        for k in set(clean_ann) | set(qtr_series):
            val = latest_interim_value(qtr_series, k, target_date=recent_bal_date)
            if val is not None:
                bal_series.setdefault(k, {})[recent_bal_date] = val
        if recent_bal_date not in bal_dates:
            bal_dates.append(recent_bal_date)

    ttm_date: str | None = None
    flow_series: dict[str, dict[str, float | None]] = {k: dict(v) for k, v in clean_ann.items()}
    flow_dates = list(ann_dates)
    if qtr_series:
        rev_ttm = compute_ttm_flow(
            qtr_series, "TotalRevenue", ann_series=clean_ann, not_before=last_ann_date, strictly_after=True
        )
        ni_ttm = compute_ttm_flow(
            qtr_series, "NetIncome", ann_series=clean_ann, not_before=last_ann_date, strictly_after=True
        )
        cfo_ttm = compute_ttm_flow(
            qtr_series, "OperatingCashFlow", ann_series=clean_ann, not_before=last_ann_date, strictly_after=True
        )
        if rev_ttm is not None or ni_ttm is not None or cfo_ttm is not None:
            q_anchor_dates: list[str] = []
            for anchor_k in ("TotalRevenue", "NetIncome", "OperatingCashFlow"):
                q_map = qtr_series.get(anchor_k) or {}
                q_anchor_dates.extend(
                    str(d) for d, v in q_map.items() if v is not None and str(d) > last_ann_date
                )
            if q_anchor_dates:
                ttm_date = max(q_anchor_dates)
                all_keys = set(clean_ann) | set(qtr_series)
                for k in all_keys:
                    if k in ("CommonStockSharesOutstanding", "DilutedAverageShares", "BasicAverageShares"):
                        sh_val = latest_interim_value(qtr_series, k, target_date=recent_bal_date or ttm_date)
                        if sh_val is None:
                            sh_val = (clean_ann.get(k) or {}).get(last_ann_date)
                        if sh_val is not None:
                            flow_series.setdefault(k, {})[ttm_date] = sh_val
                    elif k.startswith("eod_balance_") or k in _BALANCE_CANON_KEYS:
                        b_val = latest_interim_value(qtr_series, k, target_date=recent_bal_date or ttm_date)
                        if b_val is None:
                            b_val = (clean_ann.get(k) or {}).get(last_ann_date)
                        if b_val is not None:
                            flow_series.setdefault(k, {})[ttm_date] = b_val
                    else:
                        f_val = compute_ttm_flow(
                            qtr_series, k, ann_series=clean_ann, not_before=last_ann_date, strictly_after=True
                        )
                        if f_val is not None:
                            flow_series.setdefault(k, {})[ttm_date] = f_val
                if ttm_date not in flow_dates:
                    flow_dates.append(ttm_date)

    return flow_series, flow_dates, ttm_date, bal_series, bal_dates, recent_bal_date


def _build_row(
    *,
    key: str,
    code: str,
    label_en: str,
    label_fr: str,
    unit: str,
    currency: str,
    values: list[float | None],
    is_total: bool = False,
    subsection_en: str | None = None,
    subsection_fr: str | None = None,
    tone: str = "neutral",
    ref_name: str | None = None,
    ref_map: dict[str, dict[str, Any]] | None = None,
    formula_override: str | None = None,
    formula_terms: list[dict[str, Any]] | None = None,
    pct_is_decimal: bool = False,
) -> dict[str, Any]:
    ref_item = (ref_map or {}).get((ref_name or label_en).strip().lower()) or {}
    clean_vals: list[float | None] = []
    for v in values:
        nv = _num(v)
        if nv is not None and unit == "pct" and pct_is_decimal:
            nv = round(nv * 100.0, 2)
        elif nv is not None:
            nv = round(nv, 4) if unit in ("per_share", "ratio", "pct") else round(nv, 2)
        clean_vals.append(nv)

    clean_terms: list[dict[str, Any]] | None = None
    if formula_terms:
        clean_terms = []
        for term in formula_terms:
            t_vals = [
                round(nv, 2) if (nv := _num(x)) is not None else None
                for x in (term.get("values") or [])
            ]
            clean_terms.append(
                {
                    "label_en": term.get("label_en", ""),
                    "label_fr": term.get("label_fr", ""),
                    "op": term.get("op", ""),
                    "unit": term.get("unit", "currency"),
                    "values": t_vals,
                }
            )

    return {
        "key": key,
        "code": code,
        "label_en": label_en,
        "label_fr": label_fr,
        "submetric": _unit_label(unit, currency),
        "unit": unit,
        "is_total": is_total,
        "subsection_en": subsection_en,
        "subsection_fr": subsection_fr,
        "tone": tone,
        "formula": formula_override or str(ref_item.get("formula") or "").strip() or None,
        "description": str(ref_item.get("description") or "").strip() or None,
        "formula_terms": clean_terms,
        "values": clean_vals,
    }


def _pack_get(pack: dict[str, list[float | None]], name: str, n: int) -> list[float | None]:
    vec = pack.get(name)
    if isinstance(vec, list) and len(vec) == n:
        return vec
    return [None] * n


def _build_earnings_surprise_series(
    dates: list[str],
    earnings_history: list[dict[str, Any]] | None,
    annual: bool,
) -> list[float | None]:
    if not dates or not earnings_history:
        return [None] * len(dates)
    by_key: dict[str, list[float]] = {}
    for row in earnings_history:
        if not isinstance(row, dict):
            continue
        d = str(row.get("date") or "")[:10]
        sp = _num(row.get("surprise_pct"))
        if not d or sp is None:
            continue
        k = d[:4] if annual else d[:7]
        by_key.setdefault(k, []).append(sp)
    out: list[float | None] = []
    for d in dates:
        k = d[:4] if annual else d[:7]
        vals = by_key.get(k)
        out.append(round(sum(vals) / len(vals), 2) if vals else None)
    return out


def _build_period_tables(
    flow_series: dict[str, dict[str, float | None]],
    flow_dates: list[str],
    ttm_date: str | None,
    bal_series: dict[str, dict[str, float | None]],
    bal_dates: list[str],
    recent_bal_date: str | None,
    *,
    annual: bool,
    currency: str,
    earnings_history: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    ref_map = _ref_lookup()

    bal_n = len(bal_dates)
    bal_pack = _compute_balance_pack(bal_series, bal_dates, None, None) if bal_n else {}
    bal_shares = _pad_series(bal_series, bal_dates, "CommonStockSharesOutstanding", "DilutedAverageShares") if bal_n else []

    flow_n = len(flow_dates)
    bal_for_flow = _compute_balance_pack(flow_series, flow_dates, None, None) if flow_n else {}
    flow_shares = _pad_series(flow_series, flow_dates, "DilutedAverageShares", "CommonStockSharesOutstanding") if flow_n else []
    inc_pack, cf_pack = (
        _compute_income_cashflow_pack(flow_series, flow_dates, bal_for_flow, flow_shares, None, None, 0.25)
        if flow_n
        else ({}, {})
    )

    def bg(name: str) -> list[float | None]:
        return _pack_get(bal_pack, name, bal_n)

    def ig(name: str) -> list[float | None]:
        return _pack_get(inc_pack, name, flow_n)

    def cg(name: str) -> list[float | None]:
        return _pack_get(cf_pack, name, flow_n)

    def raw_f(*keys: str) -> list[float | None]:
        return _pad_series(flow_series, flow_dates, *keys) if flow_n else []

    flow_columns = [
        {
            "key": "TTM" if (annual and ttm_date and d == ttm_date) else d,
            "label": (
                f"TTM {_fmt_short_date(d)}"
                if (annual and ttm_date and d == ttm_date)
                else (f"FY {d[:4]}" if annual else _fmt_quarter_label(d))
            ),
            "kind": "ttm" if (annual and ttm_date and d == ttm_date) else ("fy" if annual else "q"),
            "date": d,
        }
        for d in flow_dates
    ]
    bal_columns = [
        {
            "key": "RECENT" if (annual and recent_bal_date and d == recent_bal_date) else d,
            "label": (
                f"Récent {_fmt_short_date(d)}"
                if (annual and recent_bal_date and d == recent_bal_date)
                else (f"FY {d[:4]}" if annual else _fmt_quarter_label(d))
            ),
            "kind": "recent" if (annual and recent_bal_date and d == recent_bal_date) else ("fy" if annual else "q"),
            "date": d,
        }
        for d in bal_dates
    ]

    eps_vals = ig("Earnings Per Share (EPS)")
    eps_growth: list[float | None] = [None] * flow_n
    step_yoy = 1 if annual else 4
    for i in range(step_yoy, flow_n):
        prev_v, cur_v = eps_vals[i - step_yoy], eps_vals[i]
        if prev_v is not None and cur_v is not None and prev_v != 0:
            eps_growth[i] = (cur_v - prev_v) / abs(prev_v) * 100.0
    eps_surp = _build_earnings_surprise_series(flow_dates, earnings_history, annual)

    cfo_vals = cg("Cash Flow from Operations")
    div_paid_vals = cg("Dividend Paid")
    cfo_payout: list[float | None] = [
        (_div(abs(div_paid_vals[i]), cfo_vals[i]) * 100.0)
        if (div_paid_vals[i] is not None and cfo_vals[i] is not None and cfo_vals[i] > 0)
        else None
        for i in range(flow_n)
    ]

    rev_v = raw_f("TotalRevenue")
    cor_v = raw_f("CostOfRevenue")
    gp_v = raw_f("GrossProfit")
    if flow_n:
        gp_v = [
            gp_v[i] if gp_v[i] is not None else ((rev_v[i] - abs(cor_v[i])) if (rev_v[i] is not None and cor_v[i] is not None) else None)
            for i in range(flow_n)
        ]
    ebit_v = raw_f("EBIT", "OperatingIncome")
    oi_v = ig("Operating Income")
    ebt_v = ig("Income before tax")
    tax_v = ig("Income tax expense")
    tax_r_v = ig("Tax rate")

    income_sections = [
        {
            "key": "inc_top",
            "title_en": "Revenue & Gross Profit",
            "title_fr": "Chiffre d'affaires & Marge brute",
            "rows": [
                _build_row(key="us_inc_revenue", code="Rev", label_en="Revenue", label_fr="Chiffre d'affaires", unit="currency", currency=currency, values=rev_v, ref_name="Revenue", ref_map=ref_map),
                _build_row(key="us_inc_cor", code="CoR", label_en="Cost of Revenue", label_fr="Coût des ventes", unit="currency", currency=currency, values=cor_v, ref_name="Cost of Revenue", ref_map=ref_map),
                _build_row(
                    key="us_inc_gp", code="GP", label_en="Gross Profit", label_fr="Marge brute", unit="currency", currency=currency, values=gp_v, is_total=True, ref_name="Gross Profit", ref_map=ref_map,
                    formula_override="Revenue − Cost of Revenue",
                    formula_terms=[
                        {"label_en": "Revenue", "label_fr": "Chiffre d'affaires", "op": "", "values": rev_v},
                        {"label_en": "Cost of Revenue", "label_fr": "Coût des ventes", "op": "−", "values": cor_v},
                    ],
                ),
            ],
        },
        {
            "key": "inc_opex",
            "title_en": "Operating Expenses",
            "title_fr": "Charges d'exploitation",
            "rows": [
                _build_row(key="us_inc_rnd", code="R&D", label_en="R&D", label_fr="Recherche & Développement", unit="currency", currency=currency, values=raw_f("ResearchAndDevelopment"), ref_name="Research & Development (R&D)", ref_map=ref_map),
                _build_row(key="us_inc_sga", code="SG&A", label_en="SG&A", label_fr="Frais commerciaux & admin.", unit="currency", currency=currency, values=raw_f("SellingGeneralAndAdministration"), ref_name="Selling, General and Administrative (SG&A)", ref_map=ref_map),
                _build_row(key="us_inc_opex", code="OpEx", label_en="OpEx", label_fr="Total charges d'exploitation", unit="currency", currency=currency, values=ig("Operating Expenses (OpEx)"), is_total=True, ref_name="Operating Expenses (OpEx)", ref_map=ref_map),
            ],
        },
        {
            "key": "inc_income",
            "title_en": "Income",
            "title_fr": "Résultat & Rentabilité opérationnelle",
            "rows": [
                _build_row(key="us_inc_oi", code="OI", label_en="Operating Income (OI)", label_fr="Résultat d'exploitation", unit="currency", currency=currency, values=oi_v, is_total=True, ref_name="Operating Income", ref_map=ref_map),
                _build_row(key="us_inc_adj_oi", code="Adj. OI", label_en="Adjusted OI", label_fr="Résultat d'exploitation ajusté", unit="currency", currency=currency, values=ig("Adjusted Operating Income"), ref_name="Adjusted Operating Income", ref_map=ref_map),
                _build_row(key="us_inc_other", code="Other", label_en="Other, Net", label_fr="Autres produits / charges nets", unit="currency", currency=currency, values=ig("Other Income (Expenses), Net"), tone="flow", ref_name="Other Income (Expenses), Net", ref_map=ref_map),
                _build_row(key="us_inc_ebitda", code="EBITDA", label_en="EBITDA", label_fr="Excédent brut d'exploitation", unit="currency", currency=currency, values=ig("EBITDA"), ref_name="EBITDA", ref_map=ref_map),
                _build_row(key="us_inc_ebita", code="EBITA", label_en="EBITA", label_fr="EBITA", unit="currency", currency=currency, values=ig("EBITA"), ref_name="EBITA", ref_map=ref_map),
                _build_row(key="us_inc_adj_ebit", code="Adj. EBIT", label_en="Adjusted EBIT", label_fr="EBIT ajusté", unit="currency", currency=currency, values=ig("Adjusted EBIT"), ref_name="Adjusted EBIT", ref_map=ref_map),
                _build_row(key="us_inc_ebit", code="EBIT", label_en="EBIT", label_fr="Résultat avant intérêts & impôts", unit="currency", currency=currency, values=ebit_v, ref_name="Operating Income", ref_map=ref_map),
                _build_row(key="us_inc_int", code="Int. Exp.", label_en="Interest Expense", label_fr="Charges d'intérêts", unit="currency", currency=currency, values=ig("Interest expense"), ref_name="Interest expense", ref_map=ref_map),
                _build_row(key="us_inc_oiai", code="OIAI", label_en="OI After Interest (OIAI)", label_fr="Résultat d'expl. après intérêts", unit="currency", currency=currency, values=ig("Operating Income After Interest"), ref_name="Operating Income After Interest", ref_map=ref_map),
                _build_row(key="us_inc_adj_oiai", code="Adj. OIAI", label_en="Adjusted OIAI", label_fr="OIAI ajusté", unit="currency", currency=currency, values=ig("Adjusted Operating Income After Interest"), ref_name="Adjusted Operating Income After Interest", ref_map=ref_map),
                _build_row(key="us_inc_ebt", code="EBT", label_en="Income Before Tax (EBT)", label_fr="Résultat avant impôt", unit="currency", currency=currency, values=ebt_v, ref_name="Income before tax", ref_map=ref_map),
                _build_row(key="us_inc_tax", code="Tax", label_en="Income Tax Expense", label_fr="Impôts sur les bénéfices", unit="currency", currency=currency, values=tax_v, ref_name="Income tax expense", ref_map=ref_map),
                _build_row(
                    key="us_inc_tax_rate", code="Tax rate", label_en="Tax Rate", label_fr="Taux d'imposition effectif", unit="pct", currency=currency, values=tax_r_v, pct_is_decimal=True, ref_name="Tax rate", ref_map=ref_map,
                    formula_override="Income Tax Expense / Income Before Tax",
                    formula_terms=[
                        {"label_en": "Income Tax Expense", "label_fr": "Impôts", "op": "", "values": tax_v},
                        {"label_en": "Income Before Tax", "label_fr": "Résultat avant impôt", "op": "÷", "values": ebt_v},
                    ],
                ),
                _build_row(
                    key="us_inc_nopat", code="NOPAT", label_en="NOPAT", label_fr="Résultat d'expl. net d'impôt", unit="currency", currency=currency, values=ig("Net Operating Profit After Tax (NOPAT)"), ref_name="Net Operating Profit After Tax (NOPAT)", ref_map=ref_map,
                    formula_override="Operating Income × (1 − Tax Rate)",
                    formula_terms=[
                        {"label_en": "Operating Income", "label_fr": "Résultat d'exploitation", "op": "", "values": oi_v},
                        {"label_en": "Tax Rate", "label_fr": "Taux d'imposition", "op": "× (1 − )", "unit": "pct", "values": [v * 100.0 if v is not None else None for v in tax_r_v]},
                    ],
                ),
                _build_row(key="us_inc_eva", code="EVA", label_en="EVA", label_fr="Valeur économique ajoutée", unit="currency", currency=currency, values=ig("Economic Value Added"), tone="flow", ref_name="Economic Value Added", ref_map=ref_map),
                _build_row(key="us_inc_norm_oiat", code="Norm. OIAT", label_en="Normalised OI After Tax", label_fr="Résultat d'expl. normalisé net", unit="currency", currency=currency, values=ig("Normalised Operating Income after tax"), ref_name="Normalised Operating Income after tax", ref_map=ref_map),
                _build_row(key="us_inc_adj_iat", code="Adj. IAT", label_en="Adjusted IAT", label_fr="Résultat ajusté après impôt", unit="currency", currency=currency, values=ig("Adjusted income after tax"), ref_name="Adjusted income after tax", ref_map=ref_map),
                _build_row(key="us_inc_adj_earn", code="Adj. Earn.", label_en="Adjusted Earnings", label_fr="Bénéfices ajustés", unit="currency", currency=currency, values=ig("Adjusted Earnings"), ref_name="Adjusted Earnings", ref_map=ref_map),
            ],
        },
        {
            "key": "inc_net",
            "title_en": "Operating activities (Net Income)",
            "title_fr": "Passage au Résultat net",
            "rows": [
                _build_row(key="us_inc_iat", code="IAT", label_en="Income After Tax (IAT)", label_fr="Résultat des activités poursuivies", unit="currency", currency=currency, values=ig("Net income from continuing operations (IAT)"), ref_name="Net income from continuing operations (IAT)", ref_map=ref_map),
                _build_row(key="us_inc_disc", code="Disc. ops", label_en="Discontinued Operations", label_fr="Activités abandonnées", unit="currency", currency=currency, values=ig("Net income from discontinuing operations"), tone="flow", ref_name="Net income from discontinuing operations", ref_map=ref_map),
                _build_row(key="us_inc_consol", code="Consol. NI", label_en="Consolidated Income", label_fr="Résultat net consolidé", unit="currency", currency=currency, values=ig("Consolidated income"), ref_name="Consolidated income", ref_map=ref_map),
                _build_row(key="us_inc_nci", code="NCI", label_en="Non-Controlling Interests (NCI)", label_fr="Intérêts minoritaires", unit="currency", currency=currency, values=ig("Net income to non-controlling interests"), tone="flow", ref_name="Net income to non-controlling interests", ref_map=ref_map),
                _build_row(key="us_inc_ni", code="NI", label_en="Net Income", label_fr="Résultat net (part du groupe)", unit="currency", currency=currency, values=ig("Net income"), is_total=True, ref_name="Net income", ref_map=ref_map),
            ],
        },
        {
            "key": "inc_eps",
            "title_en": "Earnings per share",
            "title_fr": "Bénéfice par action (BPA)",
            "rows": [
                _build_row(key="us_inc_eps", code="EPS", label_en="EPS", label_fr="Bénéfice par action dilué", unit="per_share", currency=currency, values=eps_vals, is_total=True, ref_name="Earnings Per Share (EPS)", ref_map=ref_map),
                _build_row(key="us_inc_eps_growth", code="EPS YoY", label_en="EPS Growth %", label_fr="Croissance BPA %", unit="pct", currency=currency, values=eps_growth, tone="flow"),
                _build_row(key="us_inc_eps_surp", code="Surprise", label_en="Earnings Surprise %", label_fr="Surprise BPA vs consensus", unit="pct", currency=currency, values=eps_surp, tone="flow"),
            ],
        },
        {
            "key": "inc_shares",
            "title_en": "Shares & Dividends",
            "title_fr": "Actions & Dividendes",
            "rows": [
                _build_row(key="us_inc_waso", code="WASO", label_en="WASO (Diluted Shares)", label_fr="Actions moyennes diluées", unit="int", currency=currency, values=flow_shares, ref_name="Weighted Average Shares Outstanding", ref_map=ref_map),
                _build_row(key="us_inc_ri", code="RI", label_en="Residual Income", label_fr="Résultat résiduel", unit="currency", currency=currency, values=ig("Residual Income"), tone="flow", ref_name="Residual Income", ref_map=ref_map),
                _build_row(key="us_inc_net_div", code="Net Div", label_en="Net Dividend", label_fr="Dividende net / action", unit="per_share", currency=currency, values=ig("Net Dividend"), ref_name="Net Dividend", ref_map=ref_map),
                _build_row(key="us_inc_gross_div", code="Gross Div", label_en="Gross Dividend", label_fr="Dividende brut / action", unit="per_share", currency=currency, values=ig("Traditional Gross Dividend"), ref_name="Traditional Gross Dividend", ref_map=ref_map),
                _build_row(key="us_inc_re_chg", code="ΔRE", label_en="RE Change", label_fr="Variation résultats non distribués", unit="currency", currency=currency, values=ig("Change to Retained Earnings"), tone="flow", ref_name="Change to Retained Earnings", ref_map=ref_map),
            ],
        },
    ]

    tot_assets_v = bg("Total Assets")
    ca_v = bg("Current assets")
    cl_v = bg("Current Liabilities")
    tot_liab_v = bg("Total Liabilities")
    cash_st_v = bg("Cash and short term investments")
    tot_debt_lease_v = bg("Total Debt and Lease")
    st_debt_lease_v = bg("Short-term Debt and lease obligations")
    sh_eq_v = bg("Shareholders' Equity")
    nci_v = bg("Non-Controlling Interest")

    balance_sections = [
        {
            "key": "bal_ca",
            "title_en": "Current Assets",
            "title_fr": "Actifs courants",
            "rows": [
                _build_row(key="us_bal_cash", code="Cash", label_en="Cash and Equivalents", label_fr="Trésorerie & équivalents", unit="currency", currency=currency, values=bg("Total cash and equivalents"), ref_name="Total cash and equivalents", ref_map=ref_map),
                _build_row(key="us_bal_st_inv", code="ST Inv.", label_en="ST Investments", label_fr="Placements à court terme", unit="currency", currency=currency, values=bg("Short term investments"), ref_name="Short term investments", ref_map=ref_map),
                _build_row(key="us_bal_exc_cash", code="Excess Cash", label_en="Excess Cash", label_fr="Trésorerie excédentaire", unit="currency", currency=currency, values=bg("Excess Cash"), ref_name="Excess Cash", ref_map=ref_map),
                _build_row(key="us_bal_exc_cash_p", code="Excess Cash'", label_en="Excess Cash'", label_fr="Trésorerie excédentaire'", unit="currency", currency=currency, values=bg("Excess Cash'"), ref_name="Excess Cash'", ref_map=ref_map),
                _build_row(key="us_bal_exc_cash_pp", code="Excess Cash''", label_en="Excess Cash''", label_fr="Trésorerie excédentaire''", unit="currency", currency=currency, values=bg("Excess Cash''"), ref_name="Excess Cash''", ref_map=ref_map),
                _build_row(key="us_bal_rec", code="AR", label_en="Total Receivables", label_fr="Créances clients", unit="currency", currency=currency, values=bg("Total receivables"), ref_name="Total receivables", ref_map=ref_map),
                _build_row(key="us_bal_inv", code="Inv.", label_en="Inventory", label_fr="Stocks", unit="currency", currency=currency, values=bg("Inventory"), ref_name="Inventory", ref_map=ref_map),
                _build_row(
                    key="us_bal_ncca", code="Non-cash CA", label_en="Non-cash Current Assets", label_fr="Actifs courants hors trésorerie", unit="currency", currency=currency, values=bg("Non-cash current assets"), ref_name="Non-cash current assets", ref_map=ref_map,
                    formula_override="Current Assets − Cash & ST Investments",
                    formula_terms=[
                        {"label_en": "Current Assets", "label_fr": "Actifs courants", "op": "", "values": ca_v},
                        {"label_en": "Cash & ST Investments", "label_fr": "Trésorerie & placements CT", "op": "−", "values": cash_st_v},
                    ],
                ),
                _build_row(key="us_bal_other_ca", code="Other CA", label_en="Other Current Assets", label_fr="Autres actifs courants", unit="currency", currency=currency, values=bg("Other Current Assets"), ref_name="Other Current Assets", ref_map=ref_map),
                _build_row(key="us_bal_ca_tot", code="CA", label_en="Current Assets", label_fr="Total actifs courants", unit="currency", currency=currency, values=ca_v, is_total=True, ref_name="Current assets", ref_map=ref_map),
            ],
        },
        {
            "key": "bal_nca",
            "title_en": "Non-current Assets",
            "title_fr": "Actifs non courants",
            "rows": [
                _build_row(key="us_bal_ppe", code="Net PP&E", label_en="Net PP&E", label_fr="Immobilisations corporelles nettes", unit="currency", currency=currency, values=bg("Net Property, Plant and Equipment"), ref_name="Net Property, Plant and Equipment", ref_map=ref_map),
                _build_row(key="us_bal_gw_int", code="GW & Int.", label_en="Goodwill & Intangibles", label_fr="Goodwill & incorporels", unit="currency", currency=currency, values=bg("Goodwill & Intangibles"), ref_name="Goodwill & Intangibles", ref_map=ref_map),
                _build_row(key="us_bal_lt_inv", code="LT Inv.", label_en="LT Investments", label_fr="Participations & placements LT", unit="currency", currency=currency, values=bg("Long-term Investments"), ref_name="Long-term Investments", ref_map=ref_map),
                _build_row(key="us_bal_dta", code="DTA", label_en="Deferred Tax Assets", label_fr="Actifs d'impôts différés", unit="currency", currency=currency, values=bg("Deferred Tax Asset"), ref_name="Deferred Tax Asset", ref_map=ref_map),
                _build_row(key="us_bal_other_nca", code="Other LT A", label_en="Other LT Assets", label_fr="Autres actifs non courants", unit="currency", currency=currency, values=bg("Other long-term Assets"), ref_name="Other long-term Assets", ref_map=ref_map),
                _build_row(
                    key="us_bal_nca_tot", code="NCA", label_en="Non-current Assets", label_fr="Total actifs non courants", unit="currency", currency=currency, values=bg("Non-current Assets"), is_total=True, ref_name="Non-current Assets", ref_map=ref_map,
                    formula_override="Total Assets − Current Assets",
                    formula_terms=[
                        {"label_en": "Total Assets", "label_fr": "Total actifs", "op": "", "values": tot_assets_v},
                        {"label_en": "Current Assets", "label_fr": "Actifs courants", "op": "−", "values": ca_v},
                    ],
                ),
                _build_row(key="us_bal_earn_a", code="Earning A", label_en="Earning Assets", label_fr="Actifs productifs", unit="currency", currency=currency, values=bg("Earning Assets"), ref_name="Earning Assets", ref_map=ref_map),
                _build_row(key="us_bal_inv_tot", code="Investments", label_en="Investments", label_fr="Total placements (CT + LT)", unit="currency", currency=currency, values=bg("Investments"), ref_name="Investments", ref_map=ref_map),
                _build_row(key="us_bal_assets", code="Total Assets", label_en="Total Assets", label_fr="Total de l'actif", unit="currency", currency=currency, values=tot_assets_v, is_total=True, ref_name="Total Assets", ref_map=ref_map),
                _build_row(key="us_bal_aq", code="AQ", label_en="Asset Quality", label_fr="Qualité des actifs (part incorporelle)", unit="pct", currency=currency, values=bg("Asset quality"), pct_is_decimal=True, ref_name="Asset quality", ref_map=ref_map),
            ],
        },
        {
            "key": "bal_cl",
            "title_en": "Current Liabilities",
            "title_fr": "Passifs courants",
            "rows": [
                _build_row(key="us_bal_ap", code="AP", label_en="Accounts Payable (AP)", label_fr="Dettes fournisseurs", unit="currency", currency=currency, values=bg("Accounts Payable"), ref_name="Accounts Payable", ref_map=ref_map),
                _build_row(key="us_bal_tax_pay", code="Taxes Pay.", label_en="Taxes Payable", label_fr="Impôts à payer", unit="currency", currency=currency, values=bg("Tax Payable"), ref_name="Tax Payable", ref_map=ref_map),
                _build_row(key="us_bal_payables", code="Payables", label_en="Payables", label_fr="Dettes d'exploitation", unit="currency", currency=currency, values=bg("Payables"), ref_name="Payables", ref_map=ref_map),
                _build_row(key="us_bal_dtl_cur", code="DTL Cur.", label_en="Deferred Tax Liab. (Current)", label_fr="Impôts différés passifs CT", unit="currency", currency=currency, values=bg("Deferred Tax Liabilities, Current"), ref_name="Deferred Tax Liabilities, Current", ref_map=ref_map),
                _build_row(key="us_bal_def_rev_c", code="Def. Rev. CT", label_en="Deferred Revenue (Current)", label_fr="Produits constatés d'avance CT", unit="currency", currency=currency, values=bg("Deferred revenue, Current"), ref_name="Deferred revenue, Current", ref_map=ref_map),
                _build_row(
                    key="us_bal_nibcl", code="NIBCL", label_en="NIBCL", label_fr="Passifs courants sans intérêts", unit="currency", currency=currency, values=bg("Non-Interest-Bearing Current Liabilities (NIBCL)"), ref_name="Non-Interest-Bearing Current Liabilities (NIBCL)", ref_map=ref_map,
                    formula_override="Current Liabilities − ST Debt & Lease",
                    formula_terms=[
                        {"label_en": "Current Liabilities", "label_fr": "Passifs courants", "op": "", "values": cl_v},
                        {"label_en": "ST Debt & Lease", "label_fr": "Dette & loyers CT", "op": "−", "values": st_debt_lease_v},
                    ],
                ),
                _build_row(key="us_bal_st_debt", code="ST Debt", label_en="ST Debt", label_fr="Dette court terme", unit="currency", currency=currency, values=bg("Short-term debt"), ref_name="Short-term debt", ref_map=ref_map),
                _build_row(key="us_bal_st_lease", code="ST Lease", label_en="ST Lease", label_fr="Obligations locatives CT", unit="currency", currency=currency, values=bg("Short-term Lease"), ref_name="Short-term Lease", ref_map=ref_map),
                _build_row(key="us_bal_st_dl", code="ST D&L", label_en="ST Debt & Lease", label_fr="Dette & loyers court terme", unit="currency", currency=currency, values=st_debt_lease_v, ref_name="Short-term Debt and lease obligations", ref_map=ref_map),
                _build_row(key="us_bal_other_cl", code="Other CL", label_en="Other Current Liabilities", label_fr="Autres passifs courants", unit="currency", currency=currency, values=bg("Other Current Liabilities"), ref_name="Other Current Liabilities", ref_map=ref_map),
                _build_row(key="us_bal_cl_tot", code="CL", label_en="Current Liabilities", label_fr="Total passifs courants", unit="currency", currency=currency, values=cl_v, is_total=True, ref_name="Current Liabilities", ref_map=ref_map),
            ],
        },
        {
            "key": "bal_ncl",
            "title_en": "Non-current Liabilities",
            "title_fr": "Passifs non courants",
            "rows": [
                _build_row(key="us_bal_lt_debt", code="LT Debt", label_en="LT Debt", label_fr="Dette long terme", unit="currency", currency=currency, values=bg("Long-term Debt"), ref_name="Long-term Debt", ref_map=ref_map),
                _build_row(key="us_bal_lt_lease", code="LT Lease", label_en="LT Lease", label_fr="Obligations locatives LT", unit="currency", currency=currency, values=bg("Long-term Lease"), ref_name="Long-term Lease", ref_map=ref_map),
                _build_row(key="us_bal_dtl_nc", code="DTL LT", label_en="Deferred Tax Liab. (LT)", label_fr="Impôts différés passifs LT", unit="currency", currency=currency, values=bg("Deferred Tax Liabilities, Non-current"), ref_name="Deferred Tax Liabilities, Non-current", ref_map=ref_map),
                _build_row(key="us_bal_def_rev_nc", code="Def. Rev. LT", label_en="Deferred Revenue (LT)", label_fr="Produits constatés d'avance LT", unit="currency", currency=currency, values=bg("Deferred revenue, Non-current"), ref_name="Deferred revenue, Non-current", ref_map=ref_map),
                _build_row(key="us_bal_pensions", code="Pensions", label_en="Pensions & Other Benefits", label_fr="Provisions retraites & avantages", unit="currency", currency=currency, values=bg("Pensions and other benefits"), ref_name="Pensions and other benefits", ref_map=ref_map),
                _build_row(key="us_bal_other_ncl", code="Other LT L", label_en="Other LT Liabilities", label_fr="Autres passifs non courants", unit="currency", currency=currency, values=bg("Other long-term Liabilities"), ref_name="Other long-term Liabilities", ref_map=ref_map),
                _build_row(key="us_bal_ncl_tot", code="NCL", label_en="Non-current Liabilities", label_fr="Total passifs non courants", unit="currency", currency=currency, values=bg("Non-current Liabilities"), is_total=True, ref_name="Non-current Liabilities", ref_map=ref_map),
                _build_row(key="us_bal_tot_liab", code="Total Liab.", label_en="Total Liabilities", label_fr="Total des passifs", unit="currency", currency=currency, values=tot_liab_v, is_total=True, ref_name="Total Liabilities", ref_map=ref_map),
                _build_row(key="us_bal_tot_dl", code="Total D&L", label_en="Total Debt & Lease", label_fr="Dette financière & loyers totaux", unit="currency", currency=currency, values=tot_debt_lease_v, ref_name="Total Debt and Lease", ref_map=ref_map),
                _build_row(
                    key="us_bal_net_debt", code="Net Debt", label_en="Net Debt", label_fr="Dette nette", unit="currency", currency=currency, values=bg("Net debt"), ref_name="Net debt", ref_map=ref_map,
                    formula_override="Total Debt & Lease − Cash & ST Investments",
                    formula_terms=[
                        {"label_en": "Total Debt & Lease", "label_fr": "Dette & loyers totaux", "op": "", "values": tot_debt_lease_v},
                        {"label_en": "Cash & ST Investments", "label_fr": "Trésorerie & placements CT", "op": "−", "values": cash_st_v},
                    ],
                ),
            ],
        },
        {
            "key": "bal_eq",
            "title_en": "Shareholders' Equity & Invested Capital",
            "title_fr": "Capitaux propres & Capital investi",
            "rows": [
                _build_row(key="us_bal_common", code="Common", label_en="Common Stock", label_fr="Capital social (actions ordinaires)", unit="currency", currency=currency, values=bg("Common stock"), ref_name="Common stock", ref_map=ref_map),
                _build_row(key="us_bal_pref", code="Preferred", label_en="Preferred Stock", label_fr="Actions préférentielles", unit="currency", currency=currency, values=bg("Preferred stock"), ref_name="Preferred stock", ref_map=ref_map),
                _build_row(key="us_bal_share_cap", code="Share Cap.", label_en="Share Capital", label_fr="Capital émis", unit="currency", currency=currency, values=bg("Share capital"), ref_name="Share capital", ref_map=ref_map),
                _build_row(key="us_bal_re", code="RE", label_en="Retained Earnings (RE)", label_fr="Résultats non distribués", unit="currency", currency=currency, values=bg("Retained earnings"), ref_name="Retained earnings", ref_map=ref_map),
                _build_row(key="us_bal_treasury", code="Treasury", label_en="Treasury Stock", label_fr="Actions propres", unit="currency", currency=currency, values=bg("Treasury Stock"), tone="flow", ref_name="Treasury Stock", ref_map=ref_map),
                _build_row(key="us_bal_core_cap", code="Core Cap.", label_en="Core Capital", label_fr="Capital de base", unit="currency", currency=currency, values=bg("Core Capital"), ref_name="Core Capital", ref_map=ref_map),
                _build_row(key="us_bal_sh_eq", code="Equity (SH)", label_en="Shareholders' Equity", label_fr="Capitaux propres (part du groupe)", unit="currency", currency=currency, values=sh_eq_v, is_total=True, ref_name="Shareholders' Equity", ref_map=ref_map),
                _build_row(
                    key="us_bal_cbv", code="C Book Val.", label_en="C Book Value", label_fr="Valeur comptable / action", unit="per_share", currency=currency, values=bg("Common Book Value"), ref_name="Common Book Value", ref_map=ref_map,
                    formula_override="Shareholders' Equity / Shares Outstanding",
                    formula_terms=[
                        {"label_en": "Shareholders' Equity", "label_fr": "Capitaux propres", "op": "", "values": sh_eq_v},
                        {"label_en": "Shares Outstanding", "label_fr": "Actions en circulation", "op": "÷", "unit": "int", "values": bal_shares},
                    ],
                ),
                _build_row(key="us_bal_nci", code="NCI", label_en="Non-Controlling Interest", label_fr="Intérêts minoritaires", unit="currency", currency=currency, values=nci_v, ref_name="Non-Controlling Interest", ref_map=ref_map),
                _build_row(
                    key="us_bal_eq_tot", code="Equity", label_en="Equity (Total)", label_fr="Capitaux propres totaux", unit="currency", currency=currency, values=bg("Equity"), is_total=True, ref_name="Equity", ref_map=ref_map,
                    formula_override="Shareholders' Equity + Non-Controlling Interest",
                    formula_terms=[
                        {"label_en": "Shareholders' Equity", "label_fr": "Capitaux propres", "op": "", "values": sh_eq_v},
                        {"label_en": "Non-Controlling Interest", "label_fr": "Intérêts minoritaires", "op": "+", "values": nci_v},
                    ],
                ),
                _build_row(key="us_bal_ptbv", code="PTBV", label_en="PTBV", label_fr="Valeur comptable tangible prop.", unit="currency", currency=currency, values=bg("Proportional Tangible Book Value"), ref_name="Proportional Tangible Book Value", ref_map=ref_map),
                _build_row(key="us_bal_tbv", code="T Book Val.", label_en="Tangible Book Value", label_fr="Actif net tangible", unit="currency", currency=currency, values=bg("Tangible Book Value"), ref_name="Tangible Book Value", ref_map=ref_map),
                _build_row(key="us_bal_ctbv", code="C T Book Val.", label_en="C Tangible Book Value", label_fr="Actif net tangible / action", unit="per_share", currency=currency, values=bg("Common Tangible Book Value"), ref_name="Common Tangible Book Value", ref_map=ref_map),
                _build_row(key="us_bal_ic", code="IC", label_en="Invested Capital", label_fr="Capital investi", unit="currency", currency=currency, values=bg("Invested Capital"), ref_name="Invested Capital", ref_map=ref_map),
                _build_row(
                    key="us_bal_ce", code="CE", label_en="Capital Employed (CE)", label_fr="Capitaux employés", unit="currency", currency=currency, values=bg("Capital Employed"), is_total=True, ref_name="Capital Employed", ref_map=ref_map,
                    formula_override="Total Assets − Current Liabilities",
                    formula_terms=[
                        {"label_en": "Total Assets", "label_fr": "Total de l'actif", "op": "", "values": tot_assets_v},
                        {"label_en": "Current Liabilities", "label_fr": "Passifs courants", "op": "−", "values": cl_v},
                    ],
                ),
                _build_row(key="us_bal_oic", code="Op. IC", label_en="Operational Invested Capital", label_fr="Capital investi opérationnel", unit="currency", currency=currency, values=bg("Operational Invested Capital"), ref_name="Operational Invested Capital", ref_map=ref_map),
                _build_row(key="us_bal_noa", code="NOA", label_en="Net Operating Assets (NOA)", label_fr="Actifs opérationnels nets", unit="currency", currency=currency, values=bg("Net Operating Assets"), ref_name="Net Operating Assets", ref_map=ref_map),
                _build_row(key="us_bal_noa_p", code="NOA'", label_en="Net Operating Assets'", label_fr="Actifs opérationnels nets'", unit="currency", currency=currency, values=bg("Net Operating Assets'"), ref_name="Net Operating Assets'", ref_map=ref_map),
                _build_row(key="us_bal_gross_inv", code="Gross Inv.", label_en="Gross Investment", label_fr="Investissement brut", unit="currency", currency=currency, values=bg("Gross Investment"), ref_name="Gross Investment", ref_map=ref_map),
                _build_row(key="us_bal_nnwc", code="NNWC", label_en="NNWC", label_fr="Actif courant net-net (Graham)", unit="currency", currency=currency, values=bg("NNWC"), tone="flow", ref_name="NNWC", ref_map=ref_map),
                _build_row(
                    key="us_bal_ncav", code="NCAV", label_en="NCAV", label_fr="Actif courant net de tous passifs", unit="currency", currency=currency, values=bg("NCAV"), tone="flow", ref_name="NCAV", ref_map=ref_map,
                    formula_override="Current Assets − Total Liabilities",
                    formula_terms=[
                        {"label_en": "Current Assets", "label_fr": "Actifs courants", "op": "", "values": ca_v},
                        {"label_en": "Total Liabilities", "label_fr": "Total des passifs", "op": "−", "values": tot_liab_v},
                    ],
                ),
                _build_row(
                    key="us_bal_net_cash", code="Net Cash", label_en="Net Cash", label_fr="Trésorerie nette", unit="currency", currency=currency, values=bg("Net cash"), tone="flow", ref_name="Net cash", ref_map=ref_map,
                    formula_override="Cash & ST Investments − Total Debt & Lease",
                    formula_terms=[
                        {"label_en": "Cash & ST Investments", "label_fr": "Trésorerie & placements CT", "op": "", "values": cash_st_v},
                        {"label_en": "Total Debt & Lease", "label_fr": "Dette & loyers totaux", "op": "−", "values": tot_debt_lease_v},
                    ],
                ),
                _build_row(
                    key="us_bal_nwc", code="NWC", label_en="Net Working Capital (NWC)", label_fr="Fonds de roulement net", unit="currency", currency=currency, values=bg("Net Working Capital"), tone="flow", ref_name="Net Working Capital", ref_map=ref_map,
                    formula_override="Current Assets − Current Liabilities",
                    formula_terms=[
                        {"label_en": "Current Assets", "label_fr": "Actifs courants", "op": "", "values": ca_v},
                        {"label_en": "Current Liabilities", "label_fr": "Passifs courants", "op": "−", "values": cl_v},
                    ],
                ),
            ],
        },
    ]

    sub_adj_en = "Adjustments to reconcile net income to cash generated by operating activities"
    sub_adj_fr = "Ajustements pour réconcilier le résultat net aux flux d'exploitation"
    sub_wc_en = "Changes in operating assets and liabilities"
    sub_wc_fr = "Variations des actifs et passifs d'exploitation (BFR)"

    capex_v = cg("Capital Expenditures (CapEx)")
    maint_dep_v = cg("Maintenance Capital Expenditures (Accounting Depreciation)")
    sbc_v = cg("Stock based compensation")

    cashflow_sections = [
        {
            "key": "cf_ops",
            "title_en": "Operating activities",
            "title_fr": "Activités d'exploitation",
            "rows": [
                _build_row(key="us_cf_iat", code="IAT", label_en="Net Income (IAT)", label_fr="Résultat net des activités poursuivies", unit="currency", currency=currency, values=ig("Net income from continuing operations (IAT)"), ref_name="Net income from continuing operations (IAT)", ref_map=ref_map),
                _build_row(key="us_cf_da", code="D&A", label_en="Deprec. and Amortization", label_fr="Amortissements & dépréciations", unit="currency", currency=currency, values=cg("Depreciation and amortization"), subsection_en=sub_adj_en, subsection_fr=sub_adj_fr, ref_name="Depreciation and amortization", ref_map=ref_map),
                _build_row(key="us_cf_noncash", code="Non-cash", label_en="Non-cash Charges", label_fr="Autres charges sans effet cash", unit="currency", currency=currency, values=cg("Certain other non-cash charges"), subsection_en=sub_adj_en, subsection_fr=sub_adj_fr, tone="flow", ref_name="Certain other non-cash charges", ref_map=ref_map),
                _build_row(key="us_cf_sbc", code="SBC", label_en="Stock-Based Compensation (SBC)", label_fr="Rémunération en actions", unit="currency", currency=currency, values=sbc_v, subsection_en=sub_adj_en, subsection_fr=sub_adj_fr, ref_name="Stock based compensation", ref_map=ref_map),
                _build_row(
                    key="us_cf_sbc_rev", code="SBC/Rev", label_en="SBC / Revenue", label_fr="SBC / Chiffre d'affaires", unit="pct", currency=currency, values=cg("Stock based compensation / Revenue"), pct_is_decimal=True, subsection_en=sub_adj_en, subsection_fr=sub_adj_fr, ref_name="Stock based compensation / Revenue", ref_map=ref_map,
                    formula_override="SBC / Revenue",
                    formula_terms=[
                        {"label_en": "SBC", "label_fr": "Rémunération en actions", "op": "", "values": sbc_v},
                        {"label_en": "Revenue", "label_fr": "Chiffre d'affaires", "op": "÷", "values": rev_v},
                    ],
                ),
                _build_row(key="us_cf_other_nc", code="Other NC", label_en="Other Non-cash Items", label_fr="Autres éléments non monétaires", unit="currency", currency=currency, values=cg("Other non-cash items"), subsection_en=sub_adj_en, subsection_fr=sub_adj_fr, ref_name="Other non-cash items", ref_map=ref_map),
                _build_row(key="us_cf_dar", code="ΔAR", label_en="Change in AR", label_fr="Variation des créances clients", unit="currency", currency=currency, values=cg("Change in Accounts Receivable"), subsection_en=sub_wc_en, subsection_fr=sub_wc_fr, tone="flow", ref_name="Change in Accounts Receivable", ref_map=ref_map),
                _build_row(key="us_cf_dinv", code="ΔInv", label_en="Change in Inventory", label_fr="Variation des stocks", unit="currency", currency=currency, values=cg("Change in Inventory"), subsection_en=sub_wc_en, subsection_fr=sub_wc_fr, tone="flow", ref_name="Change in Inventory", ref_map=ref_map),
                _build_row(key="us_cf_dprep", code="ΔPrepaid", label_en="Change in Prepaid", label_fr="Variation charges payées d'avance", unit="currency", currency=currency, values=cg("Change in Prepaid Expenses"), subsection_en=sub_wc_en, subsection_fr=sub_wc_fr, tone="flow", ref_name="Change in Prepaid Expenses", ref_map=ref_map),
                _build_row(key="us_cf_dap", code="ΔAP", label_en="Change in AP", label_fr="Variation des dettes fournisseurs", unit="currency", currency=currency, values=cg("Change in Accounts Payable"), subsection_en=sub_wc_en, subsection_fr=sub_wc_fr, tone="flow", ref_name="Change in Accounts Payable", ref_map=ref_map),
                _build_row(key="us_cf_dacc", code="ΔAccrued", label_en="Change in Accrued Liab.", label_fr="Variation des charges à payer", unit="currency", currency=currency, values=cg("Change in Accrued Liabilities"), subsection_en=sub_wc_en, subsection_fr=sub_wc_fr, tone="flow", ref_name="Change in Accrued Liabilities", ref_map=ref_map),
                _build_row(key="us_cf_dtax", code="ΔTax Pay.", label_en="Change in Tax Payable", label_fr="Variation des impôts à payer", unit="currency", currency=currency, values=cg("Change in Income Taxes Payable"), subsection_en=sub_wc_en, subsection_fr=sub_wc_fr, tone="flow", ref_name="Change in Income Taxes Payable", ref_map=ref_map),
                _build_row(key="us_cf_dother", code="ΔOther WC", label_en="Change in Other WC", label_fr="Autres variations du BFR", unit="currency", currency=currency, values=cg("Change in Other Working Capital"), subsection_en=sub_wc_en, subsection_fr=sub_wc_fr, tone="flow", ref_name="Change in Other Working Capital", ref_map=ref_map),
                _build_row(key="us_cf_dwc", code="ΔWC", label_en="Change in WC", label_fr="Variation totale du BFR", unit="currency", currency=currency, values=cg("Change in non-cash Working Capital"), subsection_en=sub_wc_en, subsection_fr=sub_wc_fr, tone="flow", ref_name="Change in non-cash Working Capital", ref_map=ref_map),
                _build_row(key="us_cf_cfo", code="CFO", label_en="Cash Flow from Operations (CFO)", label_fr="Flux de trésorerie d'exploitation", unit="currency", currency=currency, values=cfo_vals, is_total=True, ref_name="Cash Flow from Operations", ref_map=ref_map),
            ],
        },
        {
            "key": "cf_inv",
            "title_en": "Investing activities",
            "title_fr": "Activités d'investissement",
            "rows": [
                _build_row(key="us_cf_mcapex_da", code="Maint. CapEx", label_en="Maintenance CapEx (D&A)", label_fr="CAPEX de maintenance (amort.)", unit="currency", currency=currency, values=[-abs(v) if v is not None else None for v in maint_dep_v], ref_name="Maintenance Capital Expenditures (Accounting Depreciation)", ref_map=ref_map),
                _build_row(key="us_cf_mcapex_gw", code="Maint. GW", label_en="Maintenance CapEx (Greenwald)", label_fr="CAPEX de maintenance (Greenwald)", unit="currency", currency=currency, values=[-abs(v) if v is not None else None for v in cg("Maintenance Capital Expenditures (Greenwald)")], ref_name="Maintenance Capital Expenditures (Greenwald)", ref_map=ref_map),
                _build_row(key="us_cf_gcapex", code="Growth CapEx", label_en="Growth CapEx", label_fr="CAPEX de croissance", unit="currency", currency=currency, values=[-v if v is not None else None for v in cg("Growth Capital Expenditures")], ref_name="Growth Capital Expenditures", ref_map=ref_map),
                _build_row(key="us_cf_capex", code="Gross CapEx", label_en="Gross CapEx", label_fr="Investissements bruts (CAPEX)", unit="currency", currency=currency, values=[-abs(v) if v is not None else None for v in capex_v], ref_name="Capital Expenditures (CapEx)", ref_map=ref_map),
                _build_row(key="us_cf_lt_reinv", code="LT Reinv.", label_en="LT Reinvestments", label_fr="Réinvestissements long terme", unit="currency", currency=currency, values=cg("Long-term Reinvestments"), ref_name="Long-term Reinvestments", ref_map=ref_map),
                _build_row(key="us_cf_acq", code="Acq.", label_en="Net Acquisitions", label_fr="Acquisitions nettes", unit="currency", currency=currency, values=cg("Net Acquisitions"), tone="flow", ref_name="Net Acquisitions", ref_map=ref_map),
                _build_row(key="us_cf_other_inv", code="Other Inv.", label_en="Other Investing", label_fr="Autres flux d'investissement", unit="currency", currency=currency, values=cg("Other Cash Flows from Investing"), ref_name="Other Cash Flows from Investing", ref_map=ref_map),
                _build_row(key="us_cf_cfi", code="CFI", label_en="Cash Flow from Investing (CFI)", label_fr="Flux de trésorerie d'investissement", unit="currency", currency=currency, values=cg("Cash Flow from Investing"), is_total=True, ref_name="Cash Flow from Investing", ref_map=ref_map),
            ],
        },
        {
            "key": "cf_fin",
            "title_en": "Financing activities",
            "title_fr": "Activités de financement",
            "rows": [
                _build_row(key="us_cf_stk_iss", code="Stock Iss.", label_en="C. Stock Issued", label_fr="Émission d'actions ordinaires", unit="currency", currency=currency, values=cg("Common stock issued"), ref_name="Common stock issued", ref_map=ref_map),
                _build_row(key="us_cf_stk_rep", code="Buybacks", label_en="C. Stock Repurchased", label_fr="Rachats d'actions", unit="currency", currency=currency, values=[-abs(v) if v is not None else None for v in cg("Common stock repurchased")], ref_name="Common stock repurchased", ref_map=ref_map),
                _build_row(key="us_cf_stk_net", code="Net Stock", label_en="Stock Issued (Repurchased)", label_fr="Émission nette d'actions", unit="currency", currency=currency, values=cg("Common stock issued (repurchased)"), tone="flow", ref_name="Common stock issued (repurchased)", ref_map=ref_map),
                _build_row(key="us_cf_debt_iss", code="Debt Iss.", label_en="Debt Issued", label_fr="Émissions de dette", unit="currency", currency=currency, values=cg("Debt issued"), ref_name="Debt issued", ref_map=ref_map),
                _build_row(key="us_cf_debt_rep", code="Debt Rep.", label_en="Debt Repaid", label_fr="Remboursements de dette", unit="currency", currency=currency, values=[-abs(v) if v is not None else None for v in cg("Debt repaid")], ref_name="Debt repaid", ref_map=ref_map),
                _build_row(key="us_cf_net_borr", code="Net Borr.", label_en="Net Borrowings", label_fr="Endettement net émis", unit="currency", currency=currency, values=cg("Net Borrowings"), tone="flow", ref_name="Net Borrowings", ref_map=ref_map),
                _build_row(key="us_cf_div", code="Dividends", label_en="Dividend Paid", label_fr="Dividendes versés", unit="currency", currency=currency, values=[-abs(v) if v is not None else None for v in div_paid_vals], ref_name="Dividend Paid", ref_map=ref_map),
                _build_row(key="us_cf_other_fin", code="Other Fin.", label_en="Other Financing", label_fr="Autres flux de financement", unit="currency", currency=currency, values=cg("Other Cash Flows from Financing"), tone="flow", ref_name="Other Cash Flows from Financing", ref_map=ref_map),
                _build_row(
                    key="us_cf_payout", code="CFO Payout", label_en="CFO Payout Ratio", label_fr="Distribution / Flux d'exploitation", unit="pct", currency=currency, values=cfo_payout,
                    formula_override="Dividend Paid / CFO",
                    formula_terms=[
                        {"label_en": "Dividend Paid", "label_fr": "Dividendes versés", "op": "", "values": div_paid_vals},
                        {"label_en": "CFO", "label_fr": "Flux d'exploitation", "op": "÷", "values": cfo_vals},
                    ],
                ),
                _build_row(key="us_cf_cff", code="CFF", label_en="Cash Flow from Financing (CFF)", label_fr="Flux de trésorerie de financement", unit="currency", currency=currency, values=cg("Cash Flow from Financing"), is_total=True, ref_name="Cash Flow from Financing", ref_map=ref_map),
            ],
        },
        {
            "key": "cf_fcf",
            "title_en": "Free Cash Flow",
            "title_fr": "Flux de trésorerie disponible",
            "rows": [
                _build_row(key="us_cf_cash_nopat", code="Cash-NOPAT", label_en="Cash-NOPAT", label_fr="NOPAT en trésorerie", unit="currency", currency=currency, values=cg("Cash-NOPAT"), ref_name="Cash-NOPAT", ref_map=ref_map),
                _build_row(key="us_cf_fcff", code="FCFF", label_en="Free Cash Flow to Firm (FCFF)", label_fr="FCF disponible pour l'entreprise", unit="currency", currency=currency, values=cg("Free Cash Flow to the Firm"), is_total=True, ref_name="Free Cash Flow to the Firm", ref_map=ref_map),
                _build_row(key="us_cf_fcfe", code="FCFE", label_en="Free Cash Flow to Equity (FCFE)", label_fr="FCF disponible pour les actionnaires", unit="currency", currency=currency, values=cg("Free Cash Flow to Equity"), ref_name="Free Cash Flow to Equity", ref_map=ref_map),
                _build_row(
                    key="us_cf_fcf", code="FCF", label_en="Free Cash Flow (FCF)", label_fr="Flux de trésorerie disponible", unit="currency", currency=currency, values=cg("Free Cash Flow"), is_total=True, ref_name="Free Cash Flow", ref_map=ref_map,
                    formula_override="CFO − |CapEx|",
                    formula_terms=[
                        {"label_en": "CFO", "label_fr": "Flux d'exploitation", "op": "", "values": cfo_vals},
                        {"label_en": "CapEx", "label_fr": "Investissements (CAPEX)", "op": "−", "values": capex_v},
                    ],
                ),
                _build_row(key="us_cf_oe", code="OE'", label_en="Owner Earnings (Buffett)", label_fr="Bénéfices du propriétaire (OE')", unit="currency", currency=currency, values=cg("Owner Earnings'"), ref_name="Owner Earnings'", ref_map=ref_map),
            ],
        },
    ]

    return {
        "columns": flow_columns,
        "balance_columns": bal_columns,
        "income": income_sections,
        "balance": balance_sections,
        "cashflow": cashflow_sections,
        "_packs": {"inc": inc_pack, "bal": bal_pack, "cf": cf_pack, "bal_for_flow": bal_for_flow, "shares": flow_shares},
    }


def _read_warehouse_market_context(
    db_path: Path | None,
    canonical_symbol: str,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Lit snapshot screener + 265 dernières barres EOD depuis SQLite (0 crédit API)."""
    if not db_path or not db_path.exists() or not canonical_symbol:
        return {}, []
    snap: dict[str, Any] = {}
    bars: list[dict[str, Any]] = []
    try:
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=15.0)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA mmap_size=0;")
            row = conn.execute(
                """
                SELECT * FROM finance_screener_snapshots
                WHERE symbol = ? OR eod_ticker = ? OR yahoo_symbol = ?
                LIMIT 1
                """,
                (canonical_symbol, canonical_symbol, canonical_symbol),
            ).fetchone()
            if row:
                snap = dict(row)
                for jcol in ("scores_json", "metrics_json"):
                    raw_j = snap.get(jcol)
                    if isinstance(raw_j, str) and raw_j:
                        try:
                            snap[jcol] = json.loads(raw_j)
                        except json.JSONDecodeError:
                            snap[jcol] = {}
                    elif not isinstance(raw_j, dict):
                        snap[jcol] = {}
            bar_rows = conn.execute(
                """
                SELECT bar_date, open, high, low, close, adjusted_close, volume
                FROM finance_eod_bars
                WHERE symbol = ?
                ORDER BY bar_date DESC
                LIMIT 265
                """,
                (canonical_symbol,),
            ).fetchall()
            bars = [dict(r) for r in reversed(bar_rows)]
        finally:
            conn.close()
    except sqlite3.Error:
        return {}, []
    return snap, bars


def _cell(
    display: str,
    *,
    tone: str = "neutral",
    arrow: str | None = None,
    raw: float | None = None,
) -> dict[str, Any]:
    return {"display": display, "tone": tone, "arrow": arrow, "raw": raw}


def _growth_cell(val_pct: float | None) -> dict[str, Any]:
    if val_pct is None or not math.isfinite(val_pct):
        return _cell("—")
    tone = "pos" if val_pct >= 0 else "neg"
    arrow = "up" if val_pct >= 0 else "down"
    return _cell(f"{abs(val_pct):.2f}%", tone=tone, arrow=arrow, raw=round(val_pct, 2))


def _build_unclestock_summary(
    *,
    db_path: Path | None,
    canonical_symbol: str,
    currency: str,
    reporting_currency: str,
    highlights: dict[str, Any] | None,
    ann_packs: dict[str, Any],
) -> dict[str, Any]:
    """Construit les deux blocs 'Stock' & 'Key Fundamentals' de la vue synthèse Uncle Stock."""
    snap, bars = _read_warehouse_market_context(db_path, canonical_symbol)
    hl = highlights if isinstance(highlights, dict) else {}
    scores = snap.get("scores_json") if isinstance(snap.get("scores_json"), dict) else {}
    metrics = snap.get("metrics_json") if isinstance(snap.get("metrics_json"), dict) else {}

    cur = (currency or snap.get("currency") or reporting_currency or "EUR").upper()
    rep_cur = (reporting_currency or cur).upper()

    inc = ann_packs.get("inc") or {}
    bal = ann_packs.get("bal") or {}
    cf = ann_packs.get("cf") or {}

    last_bar = bars[-1] if bars else {}
    prev_bar = bars[-2] if len(bars) >= 2 else {}
    last_date = str(last_bar.get("bar_date") or snap.get("bars_date") or "")
    price = _num(last_bar.get("close")) or _num(snap.get("price"))
    prev_close = _num(prev_bar.get("close"))
    day_low = _num(last_bar.get("low"))
    day_high = _num(last_bar.get("high"))
    day_chg = (price - prev_close) if (price is not None and prev_close is not None) else None
    day_chg_pct = (
        ((day_chg / prev_close) * 100.0)
        if (day_chg is not None and prev_close)
        else _num(snap.get("change_1d_pct"))
    )
    day_vol = _num(last_bar.get("volume")) or _num(snap.get("volume"))
    vols_20 = [v for b in bars[-20:] if (v := _num(b.get("volume"))) is not None and v > 0]
    avg_vol = (sum(vols_20) / len(vols_20)) if vols_20 else _num(snap.get("avg_volume_20d"))
    vol_diff_pct = (
        ((day_vol - avg_vol) / avg_vol * 100.0)
        if (day_vol is not None and avg_vol and avg_vol > 0)
        else None
    )
    dollar_vol = (avg_vol * price) if (avg_vol is not None and price is not None) else None

    boy_price: float | None = None
    if last_date and len(last_date) >= 4:
        cur_yr = last_date[:4]
        for b in bars:
            if str(b.get("bar_date") or "").startswith(cur_yr):
                boy_price = _num(b.get("close"))
                break
    ytd_pct = (
        ((price - boy_price) / boy_price * 100.0)
        if (price is not None and boy_price and boy_price > 0)
        else _num(snap.get("change_ytd_pct"))
    )
    lows_52 = [v for b in bars[-252:] if (v := _num(b.get("low"))) is not None and v > 0]
    highs_52 = [v for b in bars[-252:] if (v := _num(b.get("high"))) is not None and v > 0]
    low_52w = min(lows_52) if lows_52 else _num(hl.get("52WeekLow"))
    high_52w = max(highs_52) if highs_52 else _num(hl.get("52WeekHigh"))

    beta = _num(snap.get("beta")) or _num(hl.get("Beta"))
    short_pct = _num(hl.get("ShortPercent")) or _num(metrics.get("short_pct"))
    days_cover = _num(hl.get("ShortRatio")) or _num(metrics.get("days_to_cover"))
    insider_pct = _num(hl.get("PercentInsiders")) or _num(hl.get("pct_insiders")) or _num(metrics.get("insider_pct"))
    shares_out = _num(hl.get("SharesOutstanding")) or _num(hl.get("shares_outstanding")) or _last(ann_packs.get("shares"))
    shares_float = _num(hl.get("SharesFloat")) or _num(hl.get("shares_float"))

    stock_rows = [
        {"key": "st_last", "label_en": "Last trade date | Price", "label_fr": "Dernière séance | Cours", "left": _cell(last_date or "—"), "right": _cell(_fmt_price(price, cur))},
        {"key": "st_prev", "label_en": "Previous close", "label_fr": "Clôture précédente", "left": None, "right": _cell(_fmt_price(prev_close, cur))},
        {"key": "st_day_range", "label_en": "Day min | day max", "label_fr": "Plus bas | plus haut jour", "left": _cell(_fmt_price(day_low, cur)), "right": _cell(_fmt_price(day_high, cur))},
        {
            "key": "st_day_chg", "label_en": "Day change | %", "label_fr": "Variation jour | %",
            "left": _cell(_fmt_price(day_chg, cur, signed=True), tone=("pos" if (day_chg or 0) >= 0 else "neg") if day_chg is not None else "neutral"),
            "right": _cell(_fmt_pct(day_chg_pct, signed=True), tone=("pos" if (day_chg_pct or 0) >= 0 else "neg") if day_chg_pct is not None else "neutral"),
        },
        {
            "key": "st_day_vol", "label_en": "Day volume | %", "label_fr": "Volume jour | vs moy.",
            "left": _cell(_fmt_compact_amount(day_vol)),
            "right": _cell(_fmt_pct(vol_diff_pct, signed=True), tone=("pos" if (vol_diff_pct or 0) >= 0 else "neg") if vol_diff_pct is not None else "neutral"),
        },
        {
            "key": "st_boy", "label_en": "BOY | % chg from", "label_fr": "Début d'année (YTD) | %",
            "left": _cell(_fmt_price(boy_price, cur)),
            "right": _cell(_fmt_pct(ytd_pct, signed=True), tone=("pos" if (ytd_pct or 0) >= 0 else "neg") if ytd_pct is not None else "neutral"),
        },
        {"key": "st_52w", "label_en": "52 wk low | high", "label_fr": "52 sem. bas | haut", "left": _cell(_fmt_price(low_52w, cur)), "right": _cell(_fmt_price(high_52w, cur))},
        {"key": "st_avg_vol", "label_en": "Avg | dollar volume", "label_fr": "Vol. moy. | capitaux", "left": _cell(_fmt_compact_amount(avg_vol)), "right": _cell(_fmt_compact_amount(dollar_vol, cur))},
        {"key": "st_beta", "label_en": "Beta", "label_fr": "Bêta", "left": None, "right": _cell(_fmt_ratio(beta))},
        {"key": "st_short", "label_en": "Short % | DaysCover", "label_fr": "Vente à découvert % | Jours", "left": _cell(_fmt_pct(short_pct)), "right": _cell(_fmt_ratio(days_cover))},
        {"key": "st_insider", "label_en": "Insider % | growth", "label_fr": "Part initiés %", "left": _cell(_fmt_pct(insider_pct)), "right": _cell("—")},
        {"key": "st_shares", "label_en": "Shares | Float", "label_fr": "Actions | Flottant", "left": _cell(_fmt_compact_amount(shares_out)), "right": _cell(_fmt_compact_amount(shares_float))},
    ]

    mcap = _num(snap.get("market_cap")) or _num(hl.get("MarketCapitalization"))
    cash_st = _last(bal.get("Cash and short term investments"))
    tot_debt = _last(bal.get("Total Debt and Lease")) or _last(bal.get("Total Debt"))
    ev = _num(metrics.get("enterprise_value")) or (
        (mcap + (tot_debt or 0.0) - (cash_st or 0.0)) if mcap is not None else None
    )
    iv_val = _num(metrics.get("iv_unclestock")) or _num(metrics.get("intrinsic_value"))
    price_to_iv = _div(price, iv_val) if (price and iv_val and iv_val > 0) else _num(metrics.get("price_to_iv"))
    pb_ratio = _num(snap.get("pb_ratio")) or _num(metrics.get("pb_ratio"))

    cfo_last = _last(cf.get("Cash Flow from Operations"))
    oe_last = _last(cf.get("Owner Earnings'"))
    fcf_last = _last(cf.get("Free Cash Flow"))
    us_score = _num(scores.get("uncle_stock")) or _num(scores.get("uncle_stock_score")) or _num(metrics.get("uncle_stock_score"))

    target_upside = _num(snap.get("analyst_upside_pct"))
    target_price = _num(hl.get("WallStreetTargetPrice")) or _num(metrics.get("analyst_target_price"))
    if target_price is None and price is not None and target_upside is not None:
        target_price = round(price * (1.0 + target_upside / 100.0), 2)
    if target_upside is None and target_price is not None and price and price > 0:
        target_upside = (target_price - price) / price * 100.0

    rev_vec = inc.get("Revenue")
    rev_last = _last(rev_vec)
    rev_g = _yoy_pct(rev_vec)
    ps_ratio = _div(mcap, rev_last) if (mcap and rev_last and rev_last > 0) else _num(metrics.get("ps_ratio"))
    ev_rev = _num(metrics.get("ev_sales")) or (_div(ev, rev_last) if (ev and rev_last and rev_last > 0) else _num(metrics.get("ev_revenue")))

    ebitda_vec = inc.get("EBITDA")
    ebitda_last = _last(ebitda_vec)
    ev_ebitda = _num(metrics.get("allen_ev_ebitda")) or _num(snap.get("ev_ebitda")) or (_div(ev, ebitda_last) if (ev and ebitda_last and ebitda_last > 0) else None)
    ebitda_g = _yoy_pct(ebitda_vec)

    ebit_vec = inc.get("Operating Income")
    ebit_last = _last(ebit_vec)
    ebit_yield = (_div(ebit_last, ev) * 100.0) if (ebit_last is not None and ev and ev > 0) else _num(metrics.get("ebit_yield_pct"))
    ebit_g = _yoy_pct(ebit_vec)

    ni_vec = inc.get("Net income")
    ni_last = _last(ni_vec)
    ni_g = _yoy_pct(ni_vec)

    pe_ratio = _num(snap.get("pe_ttm")) or _num(metrics.get("pe_ttm"))
    earn_yield = (100.0 / pe_ratio) if (pe_ratio and pe_ratio > 0) else None
    pegy = _num(snap.get("peg_ratio")) or _num(metrics.get("pegy"))

    ic_vec = bal.get("Invested Capital") or []
    ce_vec = bal.get("Capital Employed") or []
    fcf_vec = cf.get("Free Cash Flow to the Firm") or cf.get("Free Cash Flow") or []
    oi_vec = inc.get("Operating Income") or []
    n_min_c = min(len(fcf_vec), len(ic_vec))
    croic_vec = [
        (_div(fcf_vec[i], ic_vec[i]) * 100.0) if (ic_vec[i] and ic_vec[i] > 0 and fcf_vec[i] is not None) else None
        for i in range(n_min_c)
    ]
    n_min_r = min(len(oi_vec), len(ce_vec))
    roce_vec = [
        (_div(oi_vec[i], ce_vec[i]) * 100.0) if (ce_vec[i] and ce_vec[i] > 0 and oi_vec[i] is not None) else None
        for i in range(n_min_r)
    ]
    croic_last = _num(metrics.get("croic_pct")) or _last(croic_vec)
    croic_cagr = _cagr_pct(croic_vec)
    roce_last = _num(metrics.get("roce_pct")) or _last(roce_vec)
    roce_cagr = _cagr_pct(roce_vec)

    ca_vec = bal.get("Current assets") or []
    cl_vec = bal.get("Current Liabilities") or []
    cr_vec = [_div(ca_vec[i], cl_vec[i]) for i in range(min(len(ca_vec), len(cl_vec)))]
    cr_last = _num(snap.get("current_ratio")) or _last(cr_vec)
    cr_g = _yoy_pct(cr_vec)

    tot_liab_last = _last(bal.get("Total Liabilities"))
    sh_eq_last = _last(bal.get("Shareholders' Equity"))
    liab_eq_pct = (_div(tot_liab_last, sh_eq_last) * 100.0) if (tot_liab_last is not None and sh_eq_last and sh_eq_last > 0) else None
    nd_ebitda = _num(snap.get("net_debt_ebitda")) or _div(_last(bal.get("Net debt")), ebitda_last)

    analyst_reco = _num(metrics.get("analyst_rating")) or _num(hl.get("AnalystRating"))
    div_vec = inc.get("Traditional Gross Dividend")
    gross_div = _last(div_vec) or _num(hl.get("DividendShare"))
    div_g = _yoy_pct(div_vec)
    div_yield = _num(snap.get("dividend_yield_pct")) or (
        (_num(hl.get("forward_dividend_yield")) * 100.0) if _num(hl.get("forward_dividend_yield")) is not None else None
    ) or (
        (_num(hl.get("DividendYield")) * 100.0) if _num(hl.get("DividendYield")) is not None else None
    )
    payout_raw = _last(inc.get("Payout ratio"))
    if payout_raw is None:
        payout_raw = _num(hl.get("payout_ratio"))
    payout_pct = (payout_raw * 100.0) if payout_raw is not None else None

    key_fundamentals_rows = [
        {"key": "kf_mcap", "label_en": "Market cap", "label_fr": "Capitalisation boursière", "left": _cell(_fmt_compact_amount(mcap, cur)), "right": None},
        {"key": "kf_ev", "label_en": "Enterprise Value", "label_fr": "Valeur d'entreprise (EV)", "left": _cell(_fmt_compact_amount(ev, cur)), "right": None},
        {"key": "kf_iv", "label_en": "Intrinsic Value", "label_fr": "Valeur intrinsèque (IV)", "left": _cell(_fmt_price(iv_val, cur)), "right": None},
        {
            "key": "kf_piv_pb", "label_en": "Price / IV | P / BV ratio", "label_fr": "Cours / IV | Cours / Actif net",
            "left": _cell(_fmt_ratio(price_to_iv), tone=("pos" if price_to_iv <= 1.0 else "neg") if price_to_iv is not None else "neutral"),
            "right": _cell(_fmt_ratio(pb_ratio)),
        },
        {
            "key": "kf_cash_debt", "label_en": "Cash & ST Inv. | Total Debt", "label_fr": "Trésorerie CT | Dette totale",
            "left": _cell(_fmt_compact_amount(cash_st, rep_cur)),
            "right": _cell(_fmt_compact_amount(tot_debt, rep_cur)),
        },
        {
            "key": "kf_cfo_oe", "label_en": "CFO | OE'", "label_fr": "Flux d'expl. | Owner Earnings",
            "left": _cell(_fmt_compact_amount(cfo_last, rep_cur)),
            "right": _cell(_fmt_compact_amount(oe_last, rep_cur)),
        },
        {
            "key": "kf_fcf_score", "label_en": "FCF | Global Score", "label_fr": "Free Cash Flow | Score global",
            "left": _cell(_fmt_compact_amount(fcf_last, rep_cur)),
            "right": _cell(_fmt_ratio(us_score, 0), tone=("pos" if us_score >= 60 else ("neg" if us_score < 45 else "neutral")) if us_score is not None else "neutral"),
        },
        {"key": "kf_target", "label_en": "Price target | %", "label_fr": "Objectif analystes | %", "left": _cell(_fmt_price(target_price, cur)), "right": _growth_cell(target_upside)},
        {"key": "kf_rev", "label_en": "Revenue | growth", "label_fr": "Chiffre d'affaires | croiss.", "left": _cell(_fmt_compact_amount(rev_last, rep_cur)), "right": _growth_cell(rev_g)},
        {"key": "kf_ps_evr", "label_en": "P / S ratio | EV / Revenue", "label_fr": "Cours / CA | EV / CA", "left": _cell(_fmt_ratio(ps_ratio)), "right": _cell(_fmt_ratio(ev_rev))},
        {
            "key": "kf_ev_ebitda", "label_en": "EV / EBITDA | growth", "label_fr": "EV / EBITDA | croiss. EBITDA",
            "left": _cell(_fmt_ratio(ev_ebitda), tone=("pos" if ev_ebitda <= 12 else "neg") if ev_ebitda is not None else "neutral"),
            "right": _growth_cell(ebitda_g),
        },
        {
            "key": "kf_ebit_y", "label_en": "EBIT yield | growth", "label_fr": "Rendement EBIT | croiss.",
            "left": _cell(_fmt_pct(ebit_yield), tone=("pos" if ebit_yield >= 8 else "neg") if ebit_yield is not None else "neutral"),
            "right": _growth_cell(ebit_g),
        },
        {"key": "kf_ni", "label_en": "Net Income | growth", "label_fr": "Résultat net | croiss.", "left": _cell(_fmt_compact_amount(ni_last, rep_cur)), "right": _growth_cell(ni_g)},
        {
            "key": "kf_ey_pe", "label_en": "Earnings yield | P / E ratio", "label_fr": "Rendement bénéf. | PER",
            "left": _cell(_fmt_pct(earn_yield), tone=("pos" if earn_yield >= 6 else "neg") if earn_yield is not None else "neutral"),
            "right": _cell(_fmt_ratio(pe_ratio)),
        },
        {"key": "kf_pegy", "label_en": "PEGY", "label_fr": "Ratio PEG / PEGY", "left": None, "right": _cell(_fmt_ratio(pegy))},
        {
            "key": "kf_croic", "label_en": "CROIC | CAGR", "label_fr": "CROIC | TCAC 5 ans",
            "left": _cell(_fmt_pct(croic_last), tone=("pos" if croic_last >= 12 else "neutral") if croic_last is not None else "neutral"),
            "right": _growth_cell(croic_cagr),
        },
        {
            "key": "kf_roce", "label_en": "ROCE | CAGR", "label_fr": "ROCE | TCAC 5 ans",
            "left": _cell(_fmt_pct(roce_last), tone=("pos" if roce_last >= 15 else "neutral") if roce_last is not None else "neutral"),
            "right": _growth_cell(roce_cagr),
        },
        {
            "key": "kf_cr", "label_en": "Current Ratio | growth", "label_fr": "Liquidité générale | évol.",
            "left": _cell(_fmt_ratio(cr_last), tone=("pos" if cr_last >= 1.2 else ("neg" if cr_last < 1.0 else "neutral")) if cr_last is not None else "neutral"),
            "right": _growth_cell(cr_g),
        },
        {"key": "kf_liab_eq", "label_en": "Liabilities / Equity", "label_fr": "Passifs / Capitaux propres", "left": None, "right": _cell(_fmt_pct(liab_eq_pct, 0))},
        {"key": "kf_nd_ebitda", "label_en": "Net Debt / EBITDA", "label_fr": "Dette nette / EBITDA", "left": None, "right": _cell(_fmt_ratio(nd_ebitda))},
        {"key": "kf_reco", "label_en": "Analyst Reco | EPS rev. %", "label_fr": "Note analystes | Rév. BPA", "left": _cell(_fmt_ratio(analyst_reco)), "right": _cell("—")},
        {"key": "kf_div", "label_en": "Gross Dividend | growth", "label_fr": "Dividende brut | croiss.", "left": _cell(_fmt_price(gross_div, cur)), "right": _growth_cell(div_g)},
        {
            "key": "kf_div_payout", "label_en": "Dividend yield | Payout ratio", "label_fr": "Rendement div. | Taux distrib.",
            "left": _cell(_fmt_pct(div_yield)),
            "right": _cell(_fmt_pct(payout_pct), tone=("neg" if payout_pct > 80 else "neutral") if payout_pct is not None else "neutral"),
        },
    ]

    return {
        "currency": cur,
        "reporting_currency": rep_cur,
        "stock": stock_rows,
        "key_fundamentals": key_fundamentals_rows,
    }


def build_unclestock_statements(
    ann_series: dict[str, dict[str, float | None]],
    qtr_series: dict[str, dict[str, float | None]] | None = None,
    *,
    currency: str = "",
    reporting_currency: str = "",
    earnings_history: list[dict[str, Any]] | None = None,
    highlights: dict[str, Any] | None = None,
    db_path: Path | None = None,
    canonical_symbol: str = "",
) -> dict[str, Any]:
    """Construit la vue complète Uncle Stock (annual + TTM/Récent, quarterly, summary Stock & Key)."""
    rep_cur = (reporting_currency or currency or "EUR").upper()
    flow_ann, flow_ann_dates, ttm_date, bal_ann, bal_ann_dates, recent_bal_date = (
        _build_augmented_annual_series(ann_series or {}, qtr_series)
    )
    annual_built = _build_period_tables(
        flow_ann,
        flow_ann_dates,
        ttm_date,
        bal_ann,
        bal_ann_dates,
        recent_bal_date,
        annual=True,
        currency=rep_cur,
        earnings_history=earnings_history,
    )

    q_clean = qtr_series or {}
    q_dates = sorted({d for vals in q_clean.values() for d, v in vals.items() if v is not None})
    quarterly_built = _build_period_tables(
        q_clean,
        q_dates,
        None,
        q_clean,
        q_dates,
        None,
        annual=False,
        currency=rep_cur,
        earnings_history=earnings_history,
    )

    summary = _build_unclestock_summary(
        db_path=db_path,
        canonical_symbol=canonical_symbol,
        currency=currency or rep_cur,
        reporting_currency=rep_cur,
        highlights=highlights,
        ann_packs=annual_built.pop("_packs", {}),
    )
    quarterly_built.pop("_packs", None)

    return {
        "currency": rep_cur,
        "annual": annual_built,
        "quarterly": quarterly_built,
        "summary": summary,
    }
