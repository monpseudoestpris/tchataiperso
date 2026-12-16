"""Normalisation statistique institutionnelle & 8 Presets du Guide Quantitatif (Module Sprout).

Implémente les mécanismes de construction de portefeuille décrits dans le Guide 4/4 :
1. Standardisation par centiles (0–100, mode historique par défaut) OU par Z-Score winsorisé (±3σ)
   avec transformation non linéaire asymétrique MSCI : `1 + Z` si `Z >= 0`, `1 / (1 - Z)` si `Z < 0`.
2. Neutralisation sectorielle (`sector_neutral=True`) : recalcul des rangs ou Z-scores au sein de
   chaque secteur (avec repli sur l'univers complet lorsqu'un secteur compte moins de 5 pairs).
3. Verrou non linéaire Anti-Value Trap (`anti_value_trap_gate=True`) : plafonne le score global
   lorsqu'un titre est en déclin technique actif (`mom_12_1_pct < -15 %`, `change_6m_pct < -15 %`
   ou `weinstein_stage == 4`), évitant qu'une décote extrême ne masque une tendance baissière.
4. Les 8 préréglages institutionnels complémentaires (Conservative Formula, Frog-in-the-Pan, PEAD,
   Mohanram + Z'', REITs FFO/LTV, Minervini 8 règles, Weinstein Phase 2, TTM Squeeze & Pocket Pivot).
"""

from __future__ import annotations

import math
import statistics
from typing import Any


def _extract_item_metric(item: dict[str, Any], field: str) -> float | None:
    if field.startswith("score:"):
        sid = field.split(":", 1)[1].strip()
        raw = (item.get("scores") or {}).get(sid)
        if raw is None:
            raw = item.get(field)
    else:
        raw = item.get(field)
    if isinstance(raw, bool) or raw is None:
        return None
    try:
        f = float(raw)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def _percentile_scores_for_group(pairs: list[tuple[float, int]]) -> dict[int, float]:
    """Calcule le rang centile (0..100, du moins bon au meilleur) avec gestion des ex-aequo."""
    pairs_sorted = sorted(pairs, key=lambda t: t[0])
    m = len(pairs_sorted)
    out: dict[int, float] = {}
    if m == 1:
        out[pairs_sorted[0][1]] = 100.0
        return out
    if m > 1:
        p_i = 0
        while p_i < m:
            p_j = p_i
            while p_j + 1 < m and pairs_sorted[p_j + 1][0] == pairs_sorted[p_i][0]:
                p_j += 1
            avg_pos = (p_i + p_j) / 2.0 + 1.0
            pct_val = (avg_pos / m) * 100.0
            for p_k in range(p_i, p_j + 1):
                out[pairs_sorted[p_k][1]] = pct_val
            p_i = p_j + 1
    return out


def _msci_zscore_for_group(pairs: list[tuple[float, int]]) -> dict[int, float]:
    """Winsorise (5e–95e centile si m >= 10), plafonne Z à ±3σ et applique la transformation MSCI ramenée sur 0..100."""
    m = len(pairs)
    out: dict[int, float] = {}
    if m == 0:
        return out
    if m == 1:
        out[pairs[0][1]] = 100.0
        return out

    vals = [p[0] for p in pairs]
    if m >= 10:
        s_vals = sorted(vals)
        lo_w = s_vals[max(0, int(0.05 * (m - 1)))]
        hi_w = s_vals[min(m - 1, int(0.95 * (m - 1)))]
        w_vals = [max(lo_w, min(hi_w, v)) for v in vals]
    else:
        w_vals = vals

    mu = sum(w_vals) / float(m)
    sd = statistics.pstdev(w_vals)
    if sd <= 1e-9:
        for _, idx in pairs:
            out[idx] = 50.0
        return out

    for raw_v, idx in zip(w_vals, (p[1] for p in pairs)):
        z = max(-3.0, min(3.0, (raw_v - mu) / sd))
        # Formule non linéaire MSCI : [0.25 .. 4.0] avec Z=0 -> 1.0
        msci_mult = (1.0 + z) if z >= 0.0 else (1.0 / (1.0 - z))
        # Projection monotone sur [0..100] (Z=-3 -> 0, Z=0 -> 50, Z=+3 -> 100)
        if msci_mult >= 1.0:
            score_100 = 50.0 + ((msci_mult - 1.0) / 3.0) * 50.0
        else:
            score_100 = ((msci_mult - 0.25) / 0.75) * 50.0
        out[idx] = max(0.0, min(100.0, score_100))
    return out


def _is_falling_knife(item: dict[str, Any]) -> bool:
    """Détecte une tendance baissière active déclenchant le verrou Anti-Value Trap."""
    w_stage = _extract_item_metric(item, "weinstein_stage")
    if w_stage == 4.0:
        return True
    mom_12_1 = _extract_item_metric(item, "mom_12_1_pct")
    if mom_12_1 is not None and mom_12_1 < -15.0:
        return True
    chg_6m = _extract_item_metric(item, "change_6m_pct")
    if mom_12_1 is None and chg_6m is not None and chg_6m < -15.0:
        return True
    return False


def compute_institutional_composite_scores(
    items: list[dict[str, Any]],
    ranking_weights: list[dict[str, Any]] | None,
    *,
    scoring_method: str = "percentile",
    sector_neutral: bool = False,
    anti_value_trap_gate: bool = False,
    min_sector_peers: int = 5,
) -> None:
    """Enrichit en place `item['composite_rank_score']` (0–100) selon le mode statistique choisi."""
    if not items or not ranking_weights:
        for it in items:
            it.setdefault("composite_rank_score", None)
        return

    valid_weights = [
        {
            "field": str(w.get("field") or "").strip(),
            "weight": float(w.get("weight") or 0.0),
            "asc": bool(w.get("asc", False)),
        }
        for w in ranking_weights
        if isinstance(w, dict) and str(w.get("field") or "").strip() and float(w.get("weight") or 0.0) > 0
    ]
    total_w = sum(w["weight"] for w in valid_weights)
    if total_w <= 0:
        for it in items:
            it["composite_rank_score"] = None
        return

    use_zscore = str(scoring_method or "").strip().lower() in ("zscore_msci", "zscore")
    scorer_fn = _msci_zscore_for_group if use_zscore else _percentile_scores_for_group

    per_field_scores: dict[str, dict[int, float]] = {}
    for w in valid_weights:
        fld = w["field"]
        asc = w["asc"]
        universe_pairs: list[tuple[float, int]] = []
        by_sector: dict[str, list[tuple[float, int]]] = {}

        for idx, it in enumerate(items):
            val = _extract_item_metric(it, fld)
            if val is None:
                continue
            directional_val = -val if asc else val
            universe_pairs.append((directional_val, idx))
            if sector_neutral:
                sec_key = str(it.get("sector") or "").strip().lower()
                if sec_key:
                    by_sector.setdefault(sec_key, []).append((directional_val, idx))

        universe_map = scorer_fn(universe_pairs)
        if not sector_neutral:
            per_field_scores[fld] = universe_map
        else:
            merged_map = dict(universe_map)
            for sec_pairs in by_sector.values():
                if len(sec_pairs) >= min_sector_peers:
                    merged_map.update(scorer_fn(sec_pairs))
            per_field_scores[fld] = merged_map

    for idx, it in enumerate(items):
        acc = 0.0
        has_any = False
        for w in valid_weights:
            fld = w["field"]
            wt = w["weight"] / total_w
            val_sc = per_field_scores[fld].get(idx)
            if val_sc is not None:
                has_any = True
                acc += wt * val_sc
            else:
                acc += wt * 25.0
        if not has_any:
            it["composite_rank_score"] = None
            continue
        if anti_value_trap_gate and _is_falling_knife(it):
            acc = min(acc, 35.0)
        it["composite_rank_score"] = round(acc, 1)


# ---------------------------------------------------------------------------
# 8 Presets Institutionnels extraits du Guide 4/4
# ---------------------------------------------------------------------------

PDF_INSTITUTIONAL_PRESETS: tuple[dict[str, Any], ...] = (
    # Famille 2 : Quality & Compounders (#21)
    {
        "id": "conservative_formula_van_vliet",
        "number": 21,
        "family": "quality_compounders",
        "name": "Conservative Formula (Van Vliet & Blitz)",
        "description": "Volatilité 36 mois ≤ 24 % · Net Payout Yield ≥ 2,5 % · Momentum 12-1 ≥ +5 %",
        "rationale": "Leader en ratio de Sharpe (0,78) et drawdown contenu sur l'étude TUM : combine faible volatilité structurelle, retour cash net aux actionnaires et momentum positif sans dépendre d'hypothèses comptables complexes.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["vol_36m_pct", "net_payout_yield_pct", "mom_12_1_pct", "dividend_yield_pct", "beta", "score:pim_van_vliet_score"],
        "ranking_weights": [
            {"field": "vol_36m_pct", "weight": 0.34, "asc": True},
            {"field": "net_payout_yield_pct", "weight": 0.33, "asc": False},
            {"field": "mom_12_1_pct", "weight": 0.33, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "vol_36m_pct", "op": "between", "value": 1, "value_max": 24},
            {"kind": "metric", "field": "net_payout_yield_pct", "op": "gte", "value": 2.5},
            {"kind": "metric", "field": "mom_12_1_pct", "op": "gte", "value": 5},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "vol_36m_pct", "op": "between", "value": 1, "value_max": 30},
            {"kind": "metric", "field": "net_payout_yield_pct", "op": "gte", "value": 1.5},
            {"kind": "metric", "field": "mom_12_1_pct", "op": "gte", "value": 0},
        ],
    },
    # Famille 3 : Croissance & GARP (#22)
    {
        "id": "mohanram_growth_shield",
        "number": 22,
        "family": "growth_garp",
        "name": "Croissance Mohanram (G-Score & Z'')",
        "description": "Mohanram G-Score ≥ 6 · Montier C-Score ≤ 2 · Accruals TATA ≤ 3,1 % · Altman Z/Z'' adapté ≥ 2,6",
        "rationale": "Sélectionne les valeurs de croissance qui battent la médiane sectorielle en cash-flow et réinvestissement R&D/CapEx, tout en écartant la « cuisine comptable » (Montier/TATA) avec la variante non-manufacturière Z''.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": True,
            "exclude_utilities": False,
            "beneish_guardrail": True,
        },
        "preset_columns": ["score:mohanram_g_score", "score:montier_c_score", "tata_accruals_pct", "altman_z_adapted", "rule_of_40_sbc_adj_pct", "roiic_3y_pct"],
        "ranking_weights": [
            {"field": "score:mohanram_g_score", "weight": 0.40, "asc": False},
            {"field": "tata_accruals_pct", "weight": 0.30, "asc": True},
            {"field": "altman_z_adapted", "weight": 0.30, "asc": False},
        ],
        "rules": [
            {"kind": "score", "field": "mohanram_g_score", "op": "gte", "value": 6},
            {"kind": "score", "field": "montier_c_score", "op": "lte", "value": 2},
            {"kind": "metric", "field": "tata_accruals_pct", "op": "lte", "value": 3.1},
            {"kind": "metric", "field": "altman_z_adapted", "op": "gte", "value": 2.6},
        ],
        "relaxed_rules": [
            {"kind": "score", "field": "mohanram_g_score", "op": "gte", "value": 5},
            {"kind": "score", "field": "montier_c_score", "op": "lte", "value": 3},
            {"kind": "metric", "field": "tata_accruals_pct", "op": "lte", "value": 5.0},
            {"kind": "metric", "field": "altman_z_adapted", "op": "gte", "value": 2.0},
        ],
    },
    # Famille 4 : Dividendes & Cash-Flow (#23)
    {
        "id": "reits_ffo_yield",
        "number": 23,
        "family": "dividend_cashflow",
        "name": "Foncières Cotées / REITs (P/FFO & LTV)",
        "description": "Secteur Immobilier / REIT · Price / FFO ≤ 14 · LTV (Dette nette / Actifs) ≤ 48 % · Rendement dividende ≥ 4 %",
        "rationale": "Routage sectoriel dédié aux foncières cotées : remplace le PER et le FCF GAAP (faussés par les amortissements immobiliers) par les Funds From Operations (FFO) et le levier Loan-to-Value.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 100000,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["p_ffo", "ltv_pct", "dividend_yield_pct", "pb_ratio", "mom_12_1_pct", "market_cap_eur"],
        "ranking_weights": [
            {"field": "p_ffo", "weight": 0.40, "asc": True},
            {"field": "ltv_pct", "weight": 0.30, "asc": True},
            {"field": "dividend_yield_pct", "weight": 0.30, "asc": False},
        ],
        "rules": [
            {"kind": "signal", "field": "is_reit_sector", "op": "eq", "value": 1},
            {"kind": "metric", "field": "p_ffo", "op": "between", "value": 0.5, "value_max": 14},
            {"kind": "metric", "field": "ltv_pct", "op": "between", "value": 0, "value_max": 48},
            {"kind": "metric", "field": "dividend_yield_pct", "op": "gte", "value": 4.0},
        ],
        "relaxed_rules": [
            {"kind": "signal", "field": "is_reit_sector", "op": "eq", "value": 1},
            {"kind": "metric", "field": "p_ffo", "op": "between", "value": 0.5, "value_max": 18},
            {"kind": "metric", "field": "ltv_pct", "op": "between", "value": 0, "value_max": 58},
            {"kind": "metric", "field": "dividend_yield_pct", "op": "gte", "value": 3.0},
        ],
    },
    # Famille 5 : Quant Hybride & Momentum (#24 & #25)
    {
        "id": "msci_frog_momentum",
        "number": 24,
        "family": "quant_momentum",
        "name": "Momentum « Frog-in-the-Pan » (MSCI)",
        "description": "Momentum 12-1 ≥ +15 % · Momentum ajusté du risque ≥ 0,7 · Frog-in-the-Pan ID ≤ −0,05 · Illiquidité Amihud ≤ 2,0",
        "rationale": "Implémente Da, Gurun & Warachka (2014) et MSCI Momentum : privilégie les hausses régulières par petites touches continues (sous-réaction cognitive) tout en filtrant les sauts spéculatifs volatils et illiquides.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": True,
        },
        "preset_columns": ["mom_12_1_pct", "risk_adj_mom_score", "frog_in_pan_id", "vol_36m_pct", "amihud_illiq", "rs_12m_pct"],
        "ranking_weights": [
            {"field": "risk_adj_mom_score", "weight": 0.45, "asc": False},
            {"field": "frog_in_pan_id", "weight": 0.35, "asc": True},
            {"field": "mom_12_1_pct", "weight": 0.20, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "mom_12_1_pct", "op": "gte", "value": 15},
            {"kind": "metric", "field": "risk_adj_mom_score", "op": "gte", "value": 0.7},
            {"kind": "metric", "field": "frog_in_pan_id", "op": "lte", "value": -0.05},
            {"kind": "metric", "field": "amihud_illiq", "op": "lte", "value": 2.0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "mom_12_1_pct", "op": "gte", "value": 8},
            {"kind": "metric", "field": "risk_adj_mom_score", "op": "gte", "value": 0.4},
            {"kind": "metric", "field": "frog_in_pan_id", "op": "lte", "value": 0.02},
            {"kind": "metric", "field": "amihud_illiq", "op": "lte", "value": 4.0},
        ],
    },
    {
        "id": "pead_episodic_pivot",
        "number": 25,
        "family": "quant_momentum",
        "name": "PEAD Surprise BPA & Catalyseur (SUE)",
        "description": "Surprise SUE ≥ 1,5 σ · Surprise BPA trim. ≥ +8 % · Croissance CA YoY ≥ +10 % · Variation 1M ≥ +4 %",
        "rationale": "Exploite la dérive post-annonce de résultats (Bernard & Thomas / Kullamägi) : isole les fortes surprises bénéficiaires accompagnées d'une réaction positive effective du marché.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": True,
        },
        "preset_columns": ["sue_score", "earnings_surprise_pct", "rev_yoy_pct", "episodic_pivot_signal", "change_1m_pct", "rel_volume_20d"],
        "ranking_weights": [
            {"field": "sue_score", "weight": 0.45, "asc": False},
            {"field": "earnings_surprise_pct", "weight": 0.30, "asc": False},
            {"field": "rev_yoy_pct", "weight": 0.25, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "sue_score", "op": "gte", "value": 1.5},
            {"kind": "metric", "field": "earnings_surprise_pct", "op": "gte", "value": 8},
            {"kind": "metric", "field": "rev_yoy_pct", "op": "gte", "value": 10},
            {"kind": "metric", "field": "change_1m_pct", "op": "gte", "value": 4},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "sue_score", "op": "gte", "value": 1.0},
            {"kind": "metric", "field": "earnings_surprise_pct", "op": "gte", "value": 4},
            {"kind": "metric", "field": "rev_yoy_pct", "op": "gte", "value": 5},
            {"kind": "metric", "field": "change_1m_pct", "op": "gte", "value": 0},
        ],
    },
    # Famille 6 : Technique & Intrinsèque monClair (3 presets institutionnels de structure & compression)
    {
        "id": "minervini_trend_template",
        "number": None,
        "family": "clair_technical",
        "name": "Minervini Trend Template (8 Règles SEPA)",
        "description": "Validation des 8 règles strictes de Mark Minervini (Cours > SMA 50 > 150 > 200 montante, +30 % bas 52S, −25 % haut 52S, RS ≥ 70).",
        "rationale": "Constitue la liste de surveillance des leaders institutionnels en accumulation de Phase 2 et sert de baromètre objectif de santé du marché.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["minervini_score", "rs_12m_pct", "sma200_slope_20d_pct", "dist_52w_high_pct", "vcp_detected", "atr_ratio_5_60"],
        "ranking_weights": [
            {"field": "rs_12m_pct", "weight": 0.45, "asc": False},
            {"field": "atr_ratio_5_60", "weight": 0.30, "asc": True},
            {"field": "sma200_slope_20d_pct", "weight": 0.25, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "minervini_7_rules", "op": "eq", "value": 7},
            {"kind": "metric", "field": "rs_12m_pct", "op": "gte", "value": 70},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "minervini_7_rules", "op": "gte", "value": 6},
            {"kind": "metric", "field": "rs_12m_pct", "op": "gte", "value": 60},
        ],
    },
    {
        "id": "weinstein_stage2_breakout",
        "number": None,
        "family": "clair_technical",
        "name": "Weinstein Phase 2 + Mansfield RS > 0",
        "description": "Phase 2 hebdomadaire (au-dessus d'une 30 WMA montante) · Force Relative de Mansfield > 0 · Volume relatif ≥ 1,2×",
        "rationale": "Implémente la méthode hebdomadaire de Stan Weinstein : n'acheter que l'avancée haussière de Phase 2 soutenue par une surperformance relative durable face à l'indice.",
        "sort_by": "mansfield_rs",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 100000,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["weinstein_stage", "mansfield_rs", "rel_volume_20d", "rs_12m_pct", "dist_52w_high_pct", "pocket_pivot_signal"],
        "ranking_weights": [],
        "rules": [
            {"kind": "signal", "field": "weinstein_stage", "op": "eq", "value": 2},
            {"kind": "metric", "field": "mansfield_rs", "op": "gt", "value": 0},
            {"kind": "metric", "field": "rel_volume_20d", "op": "gte", "value": 1.2},
        ],
        "relaxed_rules": [
            {"kind": "signal", "field": "weinstein_stage", "op": "eq", "value": 2},
            {"kind": "metric", "field": "mansfield_rs", "op": "gte", "value": -2.0},
        ],
    },
    {
        "id": "ttm_squeeze_pocket_pivot",
        "number": None,
        "family": "clair_technical",
        "name": "Compression Squeeze & Pocket Pivot",
        "description": "Tendance Cours > SMA 50 > SMA 200 · Contraction ATR(5)/ATR(60) ≤ 0,85 · Tendance Wilder +DI > −DI",
        "rationale": "Cible les zones d'assèchement de volatilité (coiling) au sein d'une tendance haussière établie pour optimiser le ratio gain / risque initial.",
        "sort_by": "atr_ratio_5_60",
        "sort_dir": "asc",
        "hygiene": {
            "min_turnover_3m_eur": 100000,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["ttm_squeeze_state", "pocket_pivot_signal", "atr_ratio_5_60", "vcp_detected", "nr7_inside_signal", "dmi_bullish"],
        "ranking_weights": [],
        "rules": [
            {"kind": "compare", "left": "price", "op": "gt", "right": "sma50"},
            {"kind": "compare", "left": "sma50", "op": "gt", "right": "sma200"},
            {"kind": "metric", "field": "atr_ratio_5_60", "op": "between", "value": 0.1, "value_max": 0.85},
            {"kind": "signal", "field": "dmi_bullish", "op": "eq", "value": 1},
        ],
        "relaxed_rules": [
            {"kind": "compare", "left": "price", "op": "gte", "right": "sma50"},
            {"kind": "compare", "left": "sma50", "op": "gte", "right": "sma200"},
            {"kind": "metric", "field": "atr_ratio_5_60", "op": "between", "value": 0.1, "value_max": 0.95},
        ],
    },
)
