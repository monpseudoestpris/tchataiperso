"""Module Sprout : calcul de l'historique 5 ans des 31+ scores Uncle Stock et des métriques dérivées pour l'onglet Debug."""

from __future__ import annotations

import math
from typing import Any, Callable

from .finance_intrinsic import compute_intrinsic_valuations
from .finance_scores import compute_uncle_stock_scores
from .finance_screener_metrics import convert_amount_to_eur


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


def _fmt_pct(v: float | None) -> str:
    return f"{v:.2f} %" if v is not None else "—"


def _fmt_score(v: float | None) -> str:
    return f"{v:.2f}" if v is not None else "—"


def _step(label: str, value: str, source_field: str = "", note: str = "") -> dict[str, str]:
    return {"label": label, "value": value, "source_field": source_field, "note": note}


def _reconstruct_ann_series_from_dossier(
    dossier: dict[str, Any],
) -> tuple[dict[str, dict[str, float | None]], list[str]]:
    """Reconstruit `ann_series` et `dates` triées depuis `dossier['statements']['annual']`."""
    ann = (dossier.get("statements") or {}).get("annual") or {}
    dates = [str(d) for d in (ann.get("dates") or []) if d]
    if not dates:
        return {}, []
    series: dict[str, dict[str, float | None]] = {}
    for sec in ("income", "balance", "cashflow", "ratios"):
        for row in ann.get(sec) or []:
            if not isinstance(row, dict) or not row.get("key"):
                continue
            metric_k = str(row["key"])
            vals = list(row.get("values") or [])
            d_map: dict[str, float | None] = {}
            for idx, dt in enumerate(dates):
                if idx < len(vals):
                    v = _num(vals[idx])
                    if v is not None:
                        d_map[dt] = v
            if d_map:
                series[metric_k] = d_map
    return series, dates


def _format_score_components(ver: dict[str, Any]) -> tuple[str, list[dict[str, str]]]:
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
            contrib_s = f"{c_contrib:+.2f} pts" if isinstance(c_contrib, (int, float)) else ""
            val_str = f"{in_s} ({contrib_s})" if contrib_s else in_s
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
        steps_s.append(_step(c_lbl, val_str, str(crit.get("id") or ""), c_note))

    sub_parts: list[str] = []
    if ver.get("raw_score") is not None:
        sub_parts.append(f"Brut = {ver['raw_score']:.2f}" if isinstance(ver["raw_score"], (int, float)) else f"Brut = {ver['raw_score']}")
    if ver.get("clamped_score") is not None:
        sub_parts.append(f"Borné = {ver['clamped_score']:.2f}" if isinstance(ver["clamped_score"], (int, float)) else f"Borné = {ver['clamped_score']}")
    if ver.get("normalized_score") is not None:
        sub_parts.append(f"Norm. = {ver['normalized_score']:.2f}%" if isinstance(ver["normalized_score"], (int, float)) else f"Norm. = {ver['normalized_score']}")
    if ver.get("display_value"):
        sub_parts.append(f"Final = {ver['display_value']}")
    calc = " → ".join(sub_parts) if sub_parts else str(ver.get("display_value") or "")
    return calc, steps_s


def compute_uncle_stock_scores_history_5y(
    dossier: dict[str, Any],
    history_years: list[str],
    *,
    price_at: Callable[[str], float | None],
    mcap_at: Callable[[str], float | None],
    shares_at: Callable[[str], float | None],
    row_at: Callable[[str, str], float | None],
    div_yield_at: Callable[[str], float | None],
) -> dict[str, list[dict[str, Any]]]:
    """Calcule les 31+ scores Uncle Stock sur chacun des 5 derniers exercices en tronquant les états à chaque année."""
    if not history_years:
        return {}
    ann_series, all_dates = _reconstruct_ann_series_from_dossier(dossier)
    if not all_dates or not ann_series:
        return {}

    per_score_by_yr: dict[str, dict[str, dict[str, Any]]] = {}
    for yr in history_years:
        dates_y = [d for d in all_dates if d[:4] <= yr]
        if not dates_y:
            continue
        yr_price = price_at(yr)
        yr_mcap = mcap_at(yr)
        yr_shares = shares_at(yr)
        cap_y = {
            "price": yr_price,
            "market_cap": yr_mcap,
            "shares_outstanding": yr_shares,
            "pe_ttm": row_at("per", yr),
            "pb": row_at("pb", yr),
            "roe_ttm": row_at("roe", yr),
            "roa_ttm": row_at("roa", yr),
            "op_margin_ttm": row_at("op_m", yr),
            "net_margin_ttm": row_at("net_m", yr),
            "gross_margin_ttm": row_at("gross_m", yr),
            "dividend_yield_pct": div_yield_at(yr),
        }
        try:
            res_y = compute_uncle_stock_scores(
                ann_series=ann_series,
                dates=dates_y,
                current_price=yr_price,
                shares_override=yr_shares,
                capital_valuation=cap_y,
            )
        except Exception:
            continue
        for item in res_y.get("items") or []:
            if not isinstance(item, dict) or not item.get("id"):
                continue
            sid = str(item["id"])
            ver = item.get("verified") or {}
            avail = bool(ver.get("available"))
            val_v = ver.get("final_score") if (avail and ver.get("final_score") is not None) else (ver.get("display_value") if avail else None)
            fmt_v = str(ver.get("display_value") or "—") if avail else "—"
            if avail and fmt_v == "—" and isinstance(val_v, (int, float)):
                fmt_v = _fmt_score(float(val_v))
            calc_s, steps_s = _format_score_components(ver) if avail else ("", [])
            per_score_by_yr.setdefault(sid, {})[yr] = {
                "year": yr,
                "raw_value": val_v,
                "formatted_value": fmt_v,
                "calculation": calc_s,
                "steps": steps_s,
            }

    out: dict[str, list[dict[str, Any]]] = {}
    for sid, yr_map in per_score_by_yr.items():
        pts = [
            yr_map.get(yr, {"year": yr, "raw_value": None, "formatted_value": "—", "calculation": "", "steps": []})
            for yr in history_years
        ]
        if any(p["raw_value"] is not None for p in pts):
            out[sid] = pts
    return out


def compute_rolling_roe_5y_history(
    history_years: list[str],
    ann_years: list[str],
    roe_vals: list[Any],
) -> list[dict[str, Any]]:
    if not history_years or not ann_years or not roe_vals:
        return []
    yr_idx = {str(y): i for i, y in enumerate(ann_years)}
    pts: list[dict[str, Any]] = []
    has_any = False
    for yr in history_years:
        idx = yr_idx.get(yr)
        if idx is None:
            pts.append({"year": yr, "raw_value": None, "formatted_value": "—", "calculation": "", "steps": []})
            continue
        window = [(ann_years[j], _num(roe_vals[j])) for j in range(max(0, idx - 4), idx + 1) if j < len(roe_vals)]
        valid = [(y_lbl, v) for y_lbl, v in window if v is not None]
        if valid:
            avg_v = round(sum(v for _, v in valid) / len(valid), 2)
            has_any = True
            calc = f"({' + '.join(f'{v:.1f}%' for _, v in valid)}) / {len(valid)} = {avg_v:.2f} %"
            steps = [_step(f"ROE {y_lbl}", f"{v:.2f} %", f"roe_{y_lbl}") for y_lbl, v in valid]
            pts.append({"year": yr, "raw_value": avg_v, "formatted_value": _fmt_pct(avg_v), "calculation": calc, "steps": steps})
        else:
            pts.append({"year": yr, "raw_value": None, "formatted_value": "—", "calculation": "", "steps": []})
    return pts if has_any else []


def compute_altman_z_double_prime_history(
    history_years: list[str],
    *,
    st_at: Callable[[dict[str, Any], str], float | None],
    ca: dict[str, Any],
    cl: dict[str, Any],
    assets: dict[str, Any],
    ret_earn: dict[str, Any],
    ebit: dict[str, Any],
    eq: dict[str, Any],
    liab: dict[str, Any],
) -> list[dict[str, Any]]:
    """Calcule Altman Z''-Score (6.56·X1 + 3.26·X2 + 6.72·X3 + 1.05·X4) sur les 5 dernières années."""
    if not history_years:
        return []
    pts: list[dict[str, Any]] = []
    has_any = False
    for yr in history_years:
        v_ca = st_at(ca, yr)
        v_cl = st_at(cl, yr)
        v_ta = st_at(assets, yr)
        v_re = st_at(ret_earn, yr)
        v_eb = st_at(ebit, yr)
        v_eq = st_at(eq, yr)
        v_tl = st_at(liab, yr)
        if v_ta and v_ta > 0 and v_tl and v_tl > 0 and all(x is not None for x in (v_ca, v_cl, v_re, v_eb, v_eq)):
            x1 = (v_ca - v_cl) / v_ta  # type: ignore[operator]
            x2 = v_re / v_ta  # type: ignore[operator]
            x3 = v_eb / v_ta  # type: ignore[operator]
            x4 = v_eq / v_tl  # type: ignore[operator]
            z = round(6.56 * x1 + 3.26 * x2 + 6.72 * x3 + 1.05 * x4, 2)
            has_any = True
            calc = f"6.56×{x1:.3f} + 3.26×{x2:.3f} + 6.72×{x3:.3f} + 1.05×{x4:.3f} = {z:.2f}"
            steps = [
                _step("X1 (BFR / Actifs)", f"{x1:.4f}", "WC / TotalAssets", f"× 6.56 = {6.56 * x1:.2f}"),
                _step("X2 (Résultats non dist. / Actifs)", f"{x2:.4f}", "RetainedEarnings / TotalAssets", f"× 3.26 = {3.26 * x2:.2f}"),
                _step("X3 (EBIT / Actifs)", f"{x3:.4f}", "EBIT / TotalAssets", f"× 6.72 = {6.72 * x3:.2f}"),
                _step("X4 (Capitaux propres / Passif)", f"{x4:.4f}", "Equity / TotalLiab", f"× 1.05 = {1.05 * x4:.2f}"),
            ]
            pts.append({"year": yr, "raw_value": z, "formatted_value": _fmt_score(z), "calculation": calc, "steps": steps})
        else:
            pts.append({"year": yr, "raw_value": None, "formatted_value": "—", "calculation": "", "steps": []})
    return pts if has_any else []


def compute_roiic_3y_history(
    history_years: list[str],
    ann_years: list[str],
    *,
    nopat_at: Callable[[str], float | None],
    cap_inv_at: Callable[[str], float | None],
) -> list[dict[str, Any]]:
    """Calcule ROIIC 3 ans = (NOPAT_N - NOPAT_{N-3}) / (CapInv_N - CapInv_{N-3}) × 100 sur 5 ans."""
    if not history_years or not ann_years:
        return []
    yr_idx = {str(y): i for i, y in enumerate(ann_years)}
    pts: list[dict[str, Any]] = []
    has_any = False
    for yr in history_years:
        idx = yr_idx.get(yr)
        base_idx = (idx - 3) if idx is not None else -1
        base_yr = ann_years[base_idx] if 0 <= base_idx < len(ann_years) else None
        if base_yr is None:
            pts.append({"year": yr, "raw_value": None, "formatted_value": "—", "calculation": "", "steps": []})
            continue
        n_cur, n_base = nopat_at(yr), nopat_at(base_yr)
        c_cur, c_base = cap_inv_at(yr), cap_inv_at(base_yr)
        if n_cur is not None and n_base is not None and c_cur is not None and c_base is not None:
            d_nopat = n_cur - n_base
            d_cap = c_cur - c_base
            if abs(d_cap) > 1e-6:
                rv = round((d_nopat / d_cap) * 100.0, 2)
                has_any = True
                calc = f"({d_nopat:,.0f} / {d_cap:,.0f}) × 100 = {rv:.2f} %".replace(",", " ")
                steps = [
                    _step(f"NOPAT {yr}", f"{n_cur:,.0f}".replace(",", " "), f"nopat_{yr}"),
                    _step(f"NOPAT {base_yr}", f"{n_base:,.0f}".replace(",", " "), f"nopat_{base_yr}"),
                    _step(f"Capital investi {yr}", f"{c_cur:,.0f}".replace(",", " "), f"cap_inv_{yr}"),
                    _step(f"Capital investi {base_yr}", f"{c_base:,.0f}".replace(",", " "), f"cap_inv_{base_yr}"),
                ]
                pts.append({"year": yr, "raw_value": rv, "formatted_value": _fmt_pct(rv), "calculation": calc, "steps": steps})
                continue
        pts.append({"year": yr, "raw_value": None, "formatted_value": "—", "calculation": "", "steps": []})
    return pts if has_any else []


def compute_rule_of_40_history(
    history_years: list[str],
    *,
    rev_yoy_hist: list[dict[str, Any]],
    fcf_margin_at: Callable[[str], float | None],
) -> list[dict[str, Any]]:
    """Calcule Rule of 40 = Croissance CA YoY (%) + Marge FCF (%) sur 5 ans."""
    if not history_years:
        return []
    yoy_map = {str(p.get("year")): _num(p.get("raw_value")) for p in rev_yoy_hist}
    pts: list[dict[str, Any]] = []
    has_any = False
    for yr in history_years:
        g_y = yoy_map.get(yr)
        m_y = fcf_margin_at(yr)
        if g_y is not None and m_y is not None:
            rv = round(g_y + m_y, 2)
            has_any = True
            calc = f"{g_y:.2f} % + {m_y:.2f} % = {rv:.2f} %"
            steps = [
                _step(f"Croissance CA YoY ({yr})", _fmt_pct(g_y), f"rev_yoy_{yr}"),
                _step(f"Marge FCF ({yr})", _fmt_pct(m_y), f"fcf_m_{yr}"),
            ]
            pts.append({"year": yr, "raw_value": rv, "formatted_value": _fmt_pct(rv), "calculation": calc, "steps": steps})
        else:
            pts.append({"year": yr, "raw_value": None, "formatted_value": "—", "calculation": "", "steps": []})
    return pts if has_any else []



def compute_shareholder_yield_history(
    history_years: list[str],
    *,
    div_yield_hist: list[dict[str, Any]],
    buyback_yield_hist: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Calcule Shareholder Yield = Rendement dividende (%) + Buyback Yield (%) sur 5 ans."""
    if not history_years:
        return []
    div_map = {str(p.get("year")): _num(p.get("raw_value")) for p in div_yield_hist}
    bb_map = {str(p.get("year")): _num(p.get("raw_value")) for p in buyback_yield_hist}
    pts: list[dict[str, Any]] = []
    has_any = False
    for yr in history_years:
        dv = div_map.get(yr)
        bv = bb_map.get(yr)
        if dv is not None or bv is not None:
            rv = round((dv or 0.0) + (bv or 0.0), 2)
            has_any = True
            calc = f"{_fmt_pct(dv)} + {_fmt_pct(bv)} = {_fmt_pct(rv)}"
            steps = []
            if dv is not None:
                steps.append(_step(f"Rendement dividende ({yr})", _fmt_pct(dv), f"div_yield_{yr}"))
            if bv is not None:
                steps.append(_step(f"Buyback Yield ({yr})", _fmt_pct(bv), f"buyback_yield_{yr}"))
            pts.append({"year": yr, "raw_value": rv, "formatted_value": _fmt_pct(rv), "calculation": calc, "steps": steps})
        else:
            pts.append({"year": yr, "raw_value": None, "formatted_value": "—", "calculation": "", "steps": []})
    return pts if has_any else []


def compute_intrinsic_valuations_history_5y(
    dossier: dict[str, Any],
    history_years: list[str],
    *,
    currency: str,
    country_iso3: str = "USA",
    beta: float | None = None,
    price_at: Callable[[str], float | None],
    shares_at: Callable[[str], float | None],
    div_yield_at: Callable[[str], float | None],
) -> dict[str, Any]:
    """Calcule WACC, synthèse corrigée et les 20 méthodes de valeur intrinsèque sur les 5 derniers exercices."""
    empty: dict[str, Any] = {"wacc": [], "summary_corrected": [], "methods": {}}
    if not history_years:
        return empty
    ann_series, all_dates = _reconstruct_ann_series_from_dossier(dossier)
    if not all_dates or not ann_series:
        return empty

    macro_ctx = dossier.get("macro_context") or {}
    wacc_by_yr: dict[str, dict[str, Any]] = {}
    sum_by_yr: dict[str, dict[str, Any]] = {}
    methods_by_yr: dict[str, dict[str, dict[str, Any]]] = {}

    for yr in history_years:
        dates_y = [d for d in all_dates if d[:4] <= yr]
        if not dates_y:
            continue
        yr_price = price_at(yr)
        yr_shares = shares_at(yr)
        try:
            res_y = compute_intrinsic_valuations(
                ann_series=ann_series,
                dates=dates_y,
                current_price=yr_price,
                currency=currency,
                country_iso3=country_iso3,
                beta=beta,
                shares_override=yr_shares,
                dividend_yield_pct=div_yield_at(yr),
                macro_context=macro_ctx if isinstance(macro_ctx, dict) else None,
            )
        except Exception:
            continue

        coc = res_y.get("cost_of_capital") or {}
        w_val = _num(coc.get("wacc_pct"))
        if w_val is not None:
            w_steps = [
                _step("Taux sans risque (Rf)", _fmt_pct(_num(coc.get("risk_free_rate_pct"))), "risk_free_rate_pct"),
                _step("Coût fonds propres (Ke CAPM)", _fmt_pct(_num(coc.get("cost_of_equity_capm_pct"))), "cost_of_equity_capm_pct"),
                _step("Coût dette après impôt (Kd)", _fmt_pct(_num(coc.get("after_tax_cost_of_debt_pct"))), "after_tax_cost_of_debt_pct"),
                _step("Part fonds propres (E)", _fmt_pct(_num(coc.get("equity_financing_pct"))), "equity_financing_pct"),
                _step("Part dette (D)", _fmt_pct(_num(coc.get("debt_financing_pct"))), "debt_financing_pct"),
            ]
            w_calc = (
                f"E={coc.get('equity_financing_pct')}% · Ke={coc.get('cost_of_equity_capm_pct')}% · "
                f"D={coc.get('debt_financing_pct')}% · Kd={coc.get('after_tax_cost_of_debt_pct')}% → WACC={w_val:.2f} %"
            )
            wacc_by_yr[yr] = {
                "year": yr,
                "raw_value": w_val,
                "formatted_value": _fmt_pct(w_val),
                "calculation": w_calc,
                "steps": w_steps,
            }

        iv_corr = (res_y.get("summary") or {}).get("corrected") or {}
        s_val = _num(iv_corr.get("intrinsic_value"))
        if s_val is not None:
            mos_s = _num(iv_corr.get("margin_of_safety_pct"))
            fmt_s = f"{s_val:.2f} {currency}".strip()
            p_fmt = f"{yr_price:.2f} {currency}".strip() if yr_price is not None else "—"
            s_calc = f"VI = {fmt_s} vs Cours {p_fmt}" + (f" (MoS : {mos_s:.2f} %)" if mos_s is not None else "")
            s_steps = [
                _step("Valeur intrinsèque (corrigée)", fmt_s, "intrinsic_value"),
                _step(f"Cours réf. Q2 ({yr})", p_fmt, f"price_q2_{yr}"),
            ]
            if mos_s is not None:
                s_steps.append(_step("Marge de sécurité", _fmt_pct(mos_s), "margin_of_safety_pct"))
            sum_by_yr[yr] = {
                "year": yr,
                "raw_value": s_val,
                "formatted_value": fmt_s,
                "calculation": s_calc,
                "steps": s_steps,
            }

        for m in res_y.get("methods") or []:
            if not isinstance(m, dict) or not m.get("id"):
                continue
            mid = str(m["id"])
            m_val = _num(m.get("corrected_value"))
            if m_val is None:
                m_val = _num(m.get("unclestock_value"))
            if m_val is None:
                continue
            fmt_m = f"{m_val:.2f} {currency}".strip()
            mos_m = _num(m.get("margin_of_safety_corrected_pct"))
            if mos_m is None:
                mos_m = _num(m.get("margin_of_safety_unclestock_pct"))
            m_calc = f"VI = {fmt_m}" + (f" (MoS : {mos_m:.2f} %)" if mos_m is not None else "")
            m_steps: list[dict[str, str]] = []
            if m.get("unclestock_value") is not None:
                m_steps.append(_step("Valeur Uncle Stock", f"{float(m['unclestock_value']):.2f} {currency}".strip(), "unclestock_value"))
            if m.get("corrected_value") is not None:
                m_steps.append(_step("Valeur Corrigée monClair", f"{float(m['corrected_value']):.2f} {currency}".strip(), "corrected_value"))
            if mos_m is not None:
                m_steps.append(_step("Marge de sécurité", _fmt_pct(mos_m), "margin_of_safety_corrected_pct"))
            inter_src = m.get("intermediates")
            if isinstance(inter_src, dict):
                for pk, pv in inter_src.items():
                    if isinstance(pv, (int, float, str, bool)) and len(m_steps) < 12:
                        pv_s = f"{pv:.4g}" if isinstance(pv, float) else str(pv)
                        m_steps.append(_step(str(pk), pv_s, str(pk)))
            assump_src = m.get("assumptions")
            if isinstance(assump_src, dict):
                for pk, pv in assump_src.items():
                    if isinstance(pv, (int, float, str, bool)) and len(m_steps) < 12:
                        pv_s = f"{pv:.4g}" if isinstance(pv, float) else str(pv)
                        m_steps.append(_step(f"Hypothèse : {pk}", pv_s, str(pk)))
            elif isinstance(assump_src, list):
                for idx_a, a_item in enumerate(assump_src):
                    if a_item and len(m_steps) < 12:
                        m_steps.append(_step(f"Hypothèse {idx_a + 1}", str(a_item), f"assumption_{idx_a + 1}"))
            methods_by_yr.setdefault(mid, {})[yr] = {
                "year": yr,
                "raw_value": m_val,
                "formatted_value": fmt_m,
                "calculation": m_calc,
                "steps": m_steps,
            }

    def _pack(yr_map: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
        pts = [
            yr_map.get(yr, {"year": yr, "raw_value": None, "formatted_value": "—", "calculation": "", "steps": []})
            for yr in history_years
        ]
        return pts if any(p["raw_value"] is not None for p in pts) else []

    return {
        "wacc": _pack(wacc_by_yr),
        "summary_corrected": _pack(sum_by_yr),
        "methods": {mid: packed for mid, ym in methods_by_yr.items() if (packed := _pack(ym))},
    }


def compute_fs_score_10_history(
    history_years: list[str],
    stmt_years: list[str],
    *,
    st_at: Callable[[dict[str, Any], str], float | None],
    ni: dict[str, Any],
    fcf: dict[str, Any],
    ocf: dict[str, Any],
    assets: dict[str, Any],
    lt_debt: dict[str, Any],
    ca: dict[str, Any],
    cl: dict[str, Any],
    shares_at: Callable[[str], float | None],
    repurch: dict[str, Any],
    gp: dict[str, Any],
    rev: dict[str, Any],
) -> list[dict[str, Any]]:
    """Calcule le Mohanram / FS-Score (/10) sur chacun des 5 derniers exercices."""
    if not history_years or not stmt_years:
        return []
    yr_idx = {str(y): i for i, y in enumerate(stmt_years)}
    pts: list[dict[str, Any]] = []
    has_any = False

    for yr in history_years:
        idx = yr_idx.get(yr)
        prev_yr = stmt_years[idx - 1] if (idx is not None and idx > 0) else None
        if prev_yr is None:
            pts.append({"year": yr, "raw_value": None, "formatted_value": "—", "calculation": "", "steps": []})
            continue
        cur_ni, cur_fcf, cur_cfo = st_at(ni, yr), st_at(fcf, yr), st_at(ocf, yr)
        cur_ta, prev_ta = st_at(assets, yr), st_at(assets, prev_yr)
        prev_fcf = st_at(fcf, prev_yr)
        cur_lt, prev_lt = st_at(lt_debt, yr) or 0.0, st_at(lt_debt, prev_yr) or 0.0
        cur_ca, cur_cl = st_at(ca, yr), st_at(cl, yr)
        prev_ca, prev_cl = st_at(ca, prev_yr), st_at(cl, prev_yr)
        cur_sh, prev_sh = shares_at(yr), shares_at(prev_yr)
        cur_rep = st_at(repurch, yr)
        cur_gp, prev_gp = st_at(gp, yr), st_at(gp, prev_yr)
        cur_rev, prev_rev = st_at(rev, yr), st_at(rev, prev_yr)

        if cur_fcf is not None and cur_ni is not None and cur_cfo is not None and cur_ta and cur_ta > 0 and prev_ta and prev_ta > 0:
            fcfa_now = cur_fcf / cur_ta
            fcfa_prev = (prev_fcf / prev_ta) if prev_fcf is not None else None
            cr_now = (cur_ca / cur_cl) if (cur_ca is not None and cur_cl and cur_cl > 0) else None
            cr_prev = (prev_ca / prev_cl) if (prev_ca is not None and prev_cl and prev_cl > 0) else None
            gm_now = (cur_gp / cur_rev) if (cur_gp is not None and cur_rev and cur_rev > 0) else None
            gm_prev = (prev_gp / prev_rev) if (prev_gp is not None and prev_rev and prev_rev > 0) else None
            at_now = (cur_rev / cur_ta) if cur_rev is not None else None
            at_prev = (prev_rev / prev_ta) if prev_rev is not None else None
            net_bb = bool((cur_sh is not None and prev_sh is not None and prev_sh > 0 and cur_sh < 0.995 * prev_sh) or (cur_rep is not None and cur_rep < 0))
            no_dil = bool((cur_sh is not None and prev_sh is not None and cur_sh <= 1.005 * prev_sh) or net_bb)

            checks = [
                ("Résultat net > 0", cur_ni > 0),
                ("Free Cash Flow > 0", cur_fcf > 0),
                ("FCF / Actifs en hausse", fcfa_prev is not None and fcfa_now > fcfa_prev),
                ("FCF > Résultat net", cur_fcf > cur_ni),
                ("Dette LT / Actifs en baisse", (cur_lt / cur_ta) <= (prev_lt / prev_ta)),
                ("Current Ratio en hausse", cr_now is not None and cr_prev is not None and cr_now > cr_prev),
                ("Pas de dilution actions", no_dil),
                ("Rachats nets d'actions", net_bb),
                ("Marge brute en hausse", gm_now is not None and gm_prev is not None and gm_now > gm_prev),
                ("Rotation actifs en hausse", at_now is not None and at_prev is not None and at_now > at_prev),
            ]
            score = sum(1 for _, ok in checks if ok)
            has_any = True
            calc = f"FS-Score {yr} = {score} / 10"
            steps = [_step(lbl, "1 (Oui)" if ok else "0 (Non)", f"fs_{i + 1}") for i, (lbl, ok) in enumerate(checks)]
            pts.append({"year": yr, "raw_value": score, "formatted_value": str(score), "calculation": calc, "steps": steps})
        else:
            pts.append({"year": yr, "raw_value": None, "formatted_value": "—", "calculation": "", "steps": []})
    return pts if has_any else []


def compute_dividend_series_histories(
    history_years: list[str],
    stmt_years: list[str],
    *,
    st_at: Callable[[dict[str, Any], str], float | None],
    div_paid: dict[str, Any],
    shares_at: Callable[[str], float | None],
    div_yield_hist: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Calcule l'historique 5 ans de la Règle de Chowder et du critère Dividende croissant 5 ans (`div_up_5y`)."""
    if not history_years or not stmt_years:
        return [], []
    yr_idx = {str(y): i for i, y in enumerate(stmt_years)}
    dy_map = {str(p.get("year")): _num(p.get("raw_value")) for p in div_yield_hist}

    def _dps(y: str) -> float | None:
        dp = st_at(div_paid, y)
        sh = shares_at(y)
        if dp is not None and sh and sh > 0:
            return abs(dp) / sh
        return None

    chowder_pts: list[dict[str, Any]] = []
    div_up_pts: list[dict[str, Any]] = []
    has_chowder = False
    has_div_up = False

    for yr in history_years:
        idx = yr_idx.get(yr)
        dy_v = dy_map.get(yr)
        base_idx = (idx - 5) if idx is not None else -1
        base_yr = stmt_years[base_idx] if 0 <= base_idx < len(stmt_years) else None
        dps_cur = _dps(yr)
        dps_base = _dps(base_yr) if base_yr else None

        if dy_v is not None and dps_cur is not None and dps_base is not None and dps_cur > 0 and dps_base > 0:
            cagr_5 = (((dps_cur / dps_base) ** (1.0 / 5.0)) - 1.0) * 100.0
            ch_v = round(dy_v + cagr_5, 2)
            has_chowder = True
            calc = f"{dy_v:.2f} % + {cagr_5:.2f} % = {ch_v:.2f}"
            steps = [
                _step(f"Rendement dividende ({yr})", _fmt_pct(dy_v), f"div_yield_{yr}"),
                _step(f"CAGR Dividende 5A ({base_yr}→{yr})", _fmt_pct(cagr_5), f"div_cagr_5y_{yr}"),
                _step(f"DPA {yr}", f"{dps_cur:.3f}", f"dps_{yr}"),
                _step(f"DPA {base_yr}", f"{dps_base:.3f}", f"dps_{base_yr}"),
            ]
            chowder_pts.append({"year": yr, "raw_value": ch_v, "formatted_value": f"{ch_v:.2f}", "calculation": calc, "steps": steps})
        else:
            chowder_pts.append({"year": yr, "raw_value": None, "formatted_value": "—", "calculation": "", "steps": []})

        if idx is not None and idx >= 4:
            win_yrs = stmt_years[idx - 4 : idx + 1]
            win_dps = [_dps(wy) for wy in win_yrs]
            if all(v is not None and v > 0 for v in win_dps):
                inc_ok = all(win_dps[k] > win_dps[k - 1] * 0.999 for k in range(1, len(win_dps)))  # type: ignore[operator]
                val_b = 1.0 if inc_ok else 0.0
                has_div_up = True
                calc_b = " < ".join(f"{v:.2f}" for v in win_dps if v is not None) + f" → {'Oui' if inc_ok else 'Non'}"
                steps_b = [_step(f"DPA {wy}", f"{v:.3f}", f"dps_{wy}") for wy, v in zip(win_yrs, win_dps) if v is not None]
                div_up_pts.append({"year": yr, "raw_value": val_b, "formatted_value": "Oui" if inc_ok else "Non", "calculation": calc_b, "steps": steps_b})
            else:
                div_up_pts.append({"year": yr, "raw_value": None, "formatted_value": "—", "calculation": "", "steps": []})
        else:
            div_up_pts.append({"year": yr, "raw_value": None, "formatted_value": "—", "calculation": "", "steps": []})

    return (chowder_pts if has_chowder else []), (div_up_pts if has_div_up else [])


def compute_liquidity_history_5y(
    history_years: list[str],
    bars: list[dict[str, Any]] | None,
    currency: str,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Calcule la liquidité quotidienne moyenne 3M (EUR) et l'illiquidité d'Amihud sur chacun des 5 derniers exercices."""
    if not history_years or not bars:
        return [], []
    by_yr: dict[str, list[dict[str, Any]]] = {}
    for b in bars:
        if not isinstance(b, dict):
            continue
        dt = str(b.get("date") or b.get("bar_date") or "")[:4]
        if dt in history_years:
            by_yr.setdefault(dt, []).append(b)

    turn_pts: list[dict[str, Any]] = []
    amihud_pts: list[dict[str, Any]] = []
    has_turn = False
    has_amihud = False

    for yr in history_years:
        yr_bars = by_yr.get(yr) or []
        turnovers: list[float] = []
        amihud_vals: list[float] = []
        prev_c: float | None = None
        for b in yr_bars:
            c_adj = _num(b.get("adjusted_close") or b.get("close"))
            c_raw = _num(b.get("close")) or c_adj
            vol = _num(b.get("volume"))
            if c_raw is not None and c_raw > 0 and vol is not None and vol > 0:
                t_eur = convert_amount_to_eur(c_raw * vol, currency, is_per_share_price=False)
                if t_eur is not None and t_eur > 0:
                    turnovers.append(t_eur)
                    if prev_c is not None and prev_c > 0 and c_adj is not None and c_adj > 0:
                        ret_abs = abs((c_adj - prev_c) / prev_c)
                        amihud_vals.append((ret_abs / t_eur) * 1e6)
            if c_adj is not None and c_adj > 0:
                prev_c = c_adj

        if turnovers:
            last_63 = turnovers[-63:]
            avg_t = round(sum(last_63) / len(last_63), 0)
            has_turn = True
            fmt_t = f"{avg_t / 1e6:,.1f} M EUR".replace(",", " ") if avg_t >= 1e6 else f"{avg_t:,.0f} EUR".replace(",", " ")
            turn_pts.append({
                "year": yr,
                "raw_value": avg_t,
                "formatted_value": fmt_t,
                "calculation": f"Moyenne sur {len(last_63)} séances ({yr}) = {fmt_t}",
                "steps": [_step(f"Séances analysées ({yr})", str(len(last_63)), f"sessions_{yr}")],
            })
        else:
            turn_pts.append({"year": yr, "raw_value": None, "formatted_value": "—", "calculation": "", "steps": []})

        if len(amihud_vals) >= 20:
            ami_v = round(sum(amihud_vals) / len(amihud_vals), 6)
            has_amihud = True
            fmt_a = f"{ami_v:.3g}" if abs(ami_v) < 0.01 and ami_v != 0 else f"{ami_v:.4f}"
            amihud_pts.append({
                "year": yr,
                "raw_value": ami_v,
                "formatted_value": fmt_a,
                "calculation": f"Moyenne(|r_j| / Vol_EUR_j) × 10^6 sur {len(amihud_vals)} séances ({yr}) = {fmt_a}",
                "steps": [_step(f"Séances ({yr})", str(len(amihud_vals)), f"amihud_n_{yr}")],
            })
        else:
            amihud_pts.append({"year": yr, "raw_value": None, "formatted_value": "—", "calculation": "", "steps": []})

    return (turn_pts if has_turn else []), (amihud_pts if has_amihud else [])
