"""Compilateur déclaratif de stratégies de Backtesting (Technique, Fondamental, Mix Hybride)
et convertisseur depuis les Presets / `FinanceSavedScreener` du Screener.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd

from .finance_backtest_factors import FUNDAMENTAL_PIT_FIELDS, BacktestMarketPanel

ALLOWED_MODES = {"technical", "fundamental", "hybrid"}
ALLOWED_REBALANCE_FREQS = {
    "daily",
    "weekly",
    "biweekly",
    "monthly",
    "quarterly",
    "semiannual",
    "annual",
}
ALLOWED_WEIGHTINGS = {"equal", "score_weighted", "inv_volatility"}
ALLOWED_MAX_POSITIONS_MODES = {"capped", "all_eligible"}
ALLOWED_ALLOCATION_MODES = {"fixed_slots", "redistribute"}
ALLOWED_EXECUTION_TIMINGS = {"next_open", "same_close"}
ALLOWED_OPS = {
    "gt",
    "gte",
    "lt",
    "lte",
    "eq",
    "neq",
    "between",
    "crosses_above",
    "crosses_below",
    "is_not_null",
}

FUNDAMENTAL_FIELD_SET = {item["key"] for item in FUNDAMENTAL_PIT_FIELDS}

TECHNICAL_CATALOG: tuple[dict[str, str], ...] = (
    {"key": "close", "label": "Cours de clôture", "group": "Prix & Volume"},
    {"key": "volume", "label": "Volume", "group": "Prix & Volume"},
    {"key": "rel_volume_20d", "label": "Volume relatif (vs Moy. 20j)", "group": "Prix & Volume"},
    {"key": "sma_20", "label": "SMA 20", "group": "Moyennes Mobiles"},
    {"key": "sma_50", "label": "SMA 50", "group": "Moyennes Mobiles"},
    {"key": "sma_150", "label": "SMA 150", "group": "Moyennes Mobiles"},
    {"key": "sma_200", "label": "SMA 200", "group": "Moyennes Mobiles"},
    {"key": "ema_20", "label": "EMA 20", "group": "Moyennes Mobiles"},
    {"key": "ema_50", "label": "EMA 50", "group": "Moyennes Mobiles"},
    {"key": "dist_sma50_pct", "label": "Écart SMA 50 (%)", "group": "Moyennes Mobiles"},
    {"key": "dist_sma200_pct", "label": "Écart SMA 200 (%)", "group": "Moyennes Mobiles"},
    {"key": "rsi_14", "label": "RSI (14)", "group": "Oscillateurs"},
    {"key": "macd_line", "label": "MACD Ligne (12,26,9)", "group": "Oscillateurs"},
    {"key": "macd_signal", "label": "MACD Signal (12,26,9)", "group": "Oscillateurs"},
    {"key": "macd_hist", "label": "MACD Histogramme", "group": "Oscillateurs"},
    {"key": "stoch_k", "label": "Stochastique %K (14,3)", "group": "Oscillateurs"},
    {"key": "stoch_d", "label": "Stochastique %D (14,3)", "group": "Oscillateurs"},
    {"key": "cci_20", "label": "CCI (20)", "group": "Oscillateurs"},
    {"key": "mfi_14", "label": "Money Flow Index (14)", "group": "Oscillateurs"},
    {"key": "obv", "label": "On-Balance Volume (OBV)", "group": "Oscillateurs"},
    {"key": "roc_12", "label": "ROC 12 séances (%)", "group": "Oscillateurs"},
    {"key": "rsi_div", "label": "Divergence RSI 14 (+2/+1/0/-1/-2)", "group": "Divergences & Retournements"},
    {"key": "macd_div", "label": "Divergence MACD (+2/+1/0/-1/-2)", "group": "Divergences & Retournements"},
    {"key": "stoch_div", "label": "Divergence Stochastique %K (+2/+1/0/-1/-2)", "group": "Divergences & Retournements"},
    {"key": "cci_div", "label": "Divergence CCI 20 (+2/+1/0/-1/-2)", "group": "Divergences & Retournements"},
    {"key": "mfi_div", "label": "Divergence Flux MFI 14 (+2/+1/0/-1/-2)", "group": "Divergences & Retournements"},
    {"key": "obv_div", "label": "Divergence Volumes OBV (+2/+1/0/-1/-2)", "group": "Divergences & Retournements"},
    {"key": "isopressure_div", "label": "Divergence IsoPressure 20 (+2/+1/0/-1/-2)", "group": "Divergences & Retournements"},
    {"key": "div_bull_count", "label": "Confluence Divergences Positives (0..7)", "group": "Divergences & Retournements"},
    {"key": "div_bear_count", "label": "Confluence Divergences Négatives (0..7)", "group": "Divergences & Retournements"},
    {"key": "adx_14", "label": "ADX (14)", "group": "Tendance & Volatilité"},
    {"key": "plus_di", "label": "+DI (14)", "group": "Tendance & Volatilité"},
    {"key": "minus_di", "label": "-DI (14)", "group": "Tendance & Volatilité"},
    {"key": "supertrend_dir", "label": "Supertrend Direction (+1/-1)", "group": "Tendance & Volatilité"},
    {"key": "boll_upper", "label": "Bollinger Haute (20,2)", "group": "Tendance & Volatilité"},
    {"key": "boll_lower", "label": "Bollinger Basse (20,2)", "group": "Tendance & Volatilité"},
    {"key": "boll_pct_b", "label": "Bollinger %B (0-100)", "group": "Tendance & Volatilité"},
    {"key": "boll_width_pct", "label": "Bollinger Largeur (%)", "group": "Tendance & Volatilité"},
    {"key": "atr_pct_14", "label": "ATR 14 (% du cours)", "group": "Tendance & Volatilité"},
    {"key": "vol_63d_pct", "label": "Volatilité annualisée 3M (%)", "group": "Tendance & Volatilité"},
    {"key": "highest_20", "label": "Plus haut 20 séances préc.", "group": "Cassures & Momentum"},
    {"key": "highest_50", "label": "Plus haut 50 séances préc.", "group": "Cassures & Momentum"},
    {"key": "lowest_20", "label": "Plus bas 20 séances préc.", "group": "Cassures & Momentum"},
    {"key": "ret_3m_pct", "label": "Performance 3M (%)", "group": "Cassures & Momentum"},
    {"key": "ret_6m_pct", "label": "Performance 6M (%)", "group": "Cassures & Momentum"},
    {"key": "ret_12m_pct", "label": "Performance 12M (%)", "group": "Cassures & Momentum"},
    {"key": "mom_12_1_pct", "label": "Momentum Académique 12-1 (%)", "group": "Cassures & Momentum"},
    {"key": "isopressure_p5", "label": "IsoPressure 5", "group": "Propriétaire & Institutionnel"},
    {"key": "isopressure_p20", "label": "IsoPressure 20", "group": "Propriétaire & Institutionnel"},
    {"key": "isopressure_p50", "label": "IsoPressure 50", "group": "Propriétaire & Institutionnel"},
    {"key": "isopressure_p100", "label": "IsoPressure 100", "group": "Propriétaire & Institutionnel"},
    {"key": "isopressure_p200", "label": "IsoPressure 200", "group": "Propriétaire & Institutionnel"},
    {"key": "weinstein_stage", "label": "Phase de Weinstein (1 à 4)", "group": "Propriétaire & Institutionnel"},
    {"key": "minervini_score", "label": "Score Minervini SEPA (/7)", "group": "Propriétaire & Institutionnel"},
    {"key": "mansfield_rs", "label": "Mansfield Relative Strength", "group": "Propriétaire & Institutionnel"},
    {"key": "ttm_squeeze_on", "label": "TTM Squeeze Actif (1/0)", "group": "Propriétaire & Institutionnel"},
)

# Correspondance des champs du Screener vers nos séries historiques Point-in-Time
_SCREENER_TO_PIT_FIELD_MAP: dict[str, str] = {
    "pe_ttm": "pe_ttm",
    "forward_pe": "pe_ttm",
    "pb_ratio": "pb_ratio",
    "ps_ratio": "ps_ratio",
    "ev_ebit": "ev_ebit",
    "ev_ebitda": "ev_ebitda",
    "ev_fcf": "ev_fcf",
    "fcf_ev_pct": "earnings_yield_pct",
    "fcf_yield_pct": "fcf_yield_pct",
    "dividend_yield_pct": "dividend_yield_pct",
    "price_to_ncav": "ncav_ratio",
    "ncav_ratio": "ncav_ratio",
    "roe_pct": "roe_pct",
    "roe_5y_avg_pct": "roe_pct",
    "roic_pct": "roic_pct",
    "gp_to_assets_pct": "gp_to_assets_pct",
    "gross_margin_pct": "gross_margin_pct",
    "op_margin_pct": "op_margin_pct",
    "net_margin_pct": "net_margin_pct",
    "fcf_to_net_income": "fcf_conversion_pct",
    "fcf_conversion_pct": "fcf_conversion_pct",
    "net_debt_ebitda": "net_debt_ebitda",
    "debt_to_equity": "debt_to_equity",
    "current_ratio": "current_ratio",
    "piotroski_f": "piotroski_f",
    "score:piotroski_f": "piotroski_f",
    "altman_z": "altman_z_adapted",
    "altman_z_double_prime": "altman_z_adapted",
    "altman_z_adapted": "altman_z_adapted",
    "rev_growth_yoy_pct": "revenue_growth_yoy_pct",
    "rev_cagr_3y_pct": "revenue_growth_yoy_pct",
    "eps_growth_yoy_pct": "eps_growth_yoy_pct",
    "eps_qtr_yoy_pct": "eps_growth_yoy_pct",
    "market_cap_eur": "market_cap_eur",
    "market_cap": "market_cap_eur",
    # Champs techniques du Screener
    "price": "close",
    "sma20": "sma_20",
    "sma50": "sma_50",
    "sma150": "sma_150",
    "sma200": "sma_200",
    "ema20": "ema_20",
    "ema50": "ema_50",
    "rsi_14": "rsi_14",
    "stoch_k": "stoch_k",
    "mfi_14": "mfi_14",
    "roc_12": "roc_12",
    "adx_14": "adx_14",
    "macd_line": "macd_line",
    "macd_signal": "macd_signal",
    "macd_hist": "macd_hist",
    "boll_pct_b": "boll_pct_b",
    "boll_width_pct": "boll_width_pct",
    "supertrend_dir": "supertrend_dir",
    "isopressure_p5": "isopressure_p5",
    "isopressure_p20": "isopressure_p20",
    "isopressure_p50": "isopressure_p50",
    "isopressure_p100": "isopressure_p100",
    "isopressure_p200": "isopressure_p200",
    "rsi_div": "rsi_div",
    "macd_div": "macd_div",
    "stoch_div": "stoch_div",
    "cci_div": "cci_div",
    "mfi_div": "mfi_div",
    "obv_div": "obv_div",
    "isopressure_div": "isopressure_div",
    "div_bull_count": "div_bull_count",
    "div_bear_count": "div_bear_count",
    "weinstein_stage": "weinstein_stage",
    "minervini_score": "minervini_score",
    "mansfield_rs": "mansfield_rs",
    "mom_12_1_pct": "mom_12_1_pct",
    "perf_3m_pct": "ret_3m_pct",
    "perf_6m_pct": "ret_6m_pct",
    "perf_1y_pct": "ret_12m_pct",
    "dist_sma50_pct": "dist_sma50_pct",
    "dist_sma200_pct": "dist_sma200_pct",
}


BACKTEST_STRATEGY_PRESETS: tuple[dict[str, Any], ...] = (
    {
        "id": "hybrid_unclestock_value_trend",
        "name": "Décote Uncle Stock + Tendance (Hybride)",
        "category": "Hybride · Value & Tendance",
        "mode": "hybrid",
        "description": "Sélectionne les titres décotés d'au moins 15 % par rapport à leur VI Moyenne Pondérée Uncle Stock, avec un Uncle Stock Score ≥ 60 et un cours au-dessus de sa SMA 200.",
        "config": {
            "mode": "hybrid",
            "rebalance_freq": "monthly",
            "entry_logic": "all",
            "entry_rules": [
                {"left": "mos_unclestock_pct", "op": "gte", "value": 15.0},
                {"left": "us_uncle_stock_score", "op": "gte", "value": 60.0},
                {"left": "close", "op": "gt", "right_field": "sma_200"},
            ],
            "exit_logic": "any",
            "exit_rules": [
                {"left": "mos_unclestock_pct", "op": "lt", "value": -10.0},
                {"left": "close", "op": "lt", "right_field": "sma_200"},
            ],
            "ranking_field": "mos_unclestock_pct",
            "ranking_direction": "desc",
            "risk": {"trailing_stop_pct": 18.0},
        },
    },
    {
        "id": "tech_isopressure_20_50",
        "name": "Croisement IsoPressure 20 / 50",
        "category": "Technique · Swing",
        "mode": "technical",
        "description": "Entre sur croisement haussier d'IsoPressure 20 au-dessus d'IsoPressure 50 en tendance saine, sort sur croisement inverse.",
        "config": {
            "mode": "technical",
            "rebalance_freq": "weekly",
            "entry_logic": "all",
            "entry_rules": [
                {"left": "isopressure_p20", "op": "crosses_above", "right_field": "isopressure_p50"},
                {"left": "close", "op": "gt", "right_field": "sma_200"},
            ],
            "exit_logic": "any",
            "exit_rules": [
                {"left": "isopressure_p20", "op": "crosses_below", "right_field": "isopressure_p50"},
            ],
            "risk": {"stop_loss_pct": 10.0, "trailing_stop_pct": 15.0},
        },
    },
    {
        "id": "tech_weinstein_stage2",
        "name": "Weinstein Phase 2 + Mansfield RS > 0",
        "category": "Technique · Suivi de Tendance",
        "mode": "technical",
        "description": "Capture les valeurs entrant en Phase 2 de Stan Weinstein avec force relative positive face au marché.",
        "config": {
            "mode": "technical",
            "rebalance_freq": "monthly",
            "entry_logic": "all",
            "entry_rules": [
                {"left": "weinstein_stage", "op": "eq", "value": 2},
                {"left": "mansfield_rs", "op": "gt", "value": 0},
            ],
            "exit_logic": "any",
            "exit_rules": [
                {"left": "weinstein_stage", "op": "gte", "value": 3},
                {"left": "close", "op": "lt", "right_field": "sma_150"},
            ],
            "risk": {"trailing_stop_pct": 16.0},
        },
    },
    {
        "id": "tech_minervini_breakout",
        "name": "Minervini SEPA + Cassure 50 séances",
        "category": "Technique · Momentum",
        "mode": "technical",
        "description": "Achète les cassures de plus haut 50 jours lorsque le Trend Template de Mark Minervini valide au moins 6/7 critères.",
        "config": {
            "mode": "technical",
            "rebalance_freq": "weekly",
            "entry_logic": "all",
            "entry_rules": [
                {"left": "minervini_score", "op": "gte", "value": 6},
                {"left": "close", "op": "gt", "right_field": "highest_50"},
            ],
            "exit_logic": "any",
            "exit_rules": [
                {"left": "close", "op": "lt", "right_field": "sma_50"},
            ],
            "risk": {"stop_loss_pct": 8.0, "trailing_stop_pct": 18.0},
        },
    },
    {
        "id": "tech_rsi_pullback_uptrend",
        "name": "Pullback RSI(14) < 32 en Tendance Haussière",
        "category": "Technique · Retour à la Moyenne",
        "mode": "technical",
        "description": "Achète les replis court terme survendus (RSI < 32) sur des titres en tendance long terme haussière (Cours > SMA 200).",
        "config": {
            "mode": "technical",
            "rebalance_freq": "weekly",
            "entry_logic": "all",
            "entry_rules": [
                {"left": "close", "op": "gt", "right_field": "sma_200"},
                {"left": "rsi_14", "op": "lt", "value": 32},
            ],
            "exit_logic": "any",
            "exit_rules": [
                {"left": "rsi_14", "op": "gt", "value": 68},
                {"left": "close", "op": "lt", "right_field": "sma_200"},
            ],
            "risk": {"stop_loss_pct": 9.0, "take_profit_pct": 18.0},
        },
    },
    {
        "id": "fund_greenblatt_magic",
        "name": "Formule Magique Greenblatt (Trimestriel Top 10)",
        "category": "Fondamental · Value & Qualité",
        "mode": "fundamental",
        "description": "Sélectionne chaque trimestre (Point-in-Time sans look-ahead) les entreprises rentables (ROIC ≥ 15 %) les moins chères en Earnings Yield (EBIT/EV).",
        "config": {
            "mode": "fundamental",
            "rebalance_freq": "quarterly",
            "fundamental_rules": [
                {"left": "roic_pct", "op": "gte", "value": 15.0},
                {"left": "ev_ebit", "op": "between", "value": 2.0, "value_max": 22.0},
            ],
            "ranking_field": "earnings_yield_pct",
            "ranking_asc": False,
            "top_n": 10,
            "keep_top_n": 14,
            "weighting": "equal",
            "risk": {},
        },
    },
    {
        "id": "fund_piotroski_compounders",
        "name": "Compounders Solides (Piotroski ≥ 7 & ROE ≥ 14 %)",
        "category": "Fondamental · Qualité",
        "mode": "fundamental",
        "description": "Portefeuille rebalancé trimestriellement exigeant un bilan en amélioration (Piotroski F ≥ 7), un ROE ≥ 14 % et un endettement maîtrisé, classé par FCF Yield.",
        "config": {
            "mode": "fundamental",
            "rebalance_freq": "quarterly",
            "fundamental_rules": [
                {"left": "piotroski_f", "op": "gte", "value": 7.0},
                {"left": "roe_pct", "op": "gte", "value": 14.0},
                {"left": "net_debt_ebitda", "op": "lte", "value": 2.5},
            ],
            "ranking_field": "fcf_yield_pct",
            "ranking_asc": False,
            "top_n": 10,
            "keep_top_n": 15,
            "weighting": "equal",
            "risk": {},
        },
    },
    {
        "id": "hybrid_quality_trend_shield",
        "name": "Mix Institutionnel : Qualité ROIC + Bouclier SMA 200",
        "category": "Mix Hybride · Fondamental + Tech",
        "mode": "hybrid",
        "description": "Combine un panier fondamental trimestriel (ROIC ≥ 12 %, P/E ≤ 25, Piotroski ≥ 6) avec un filtre technique (Cours > SMA 200 & RSI > 40) et un Trailing Stop 15 %.",
        "config": {
            "mode": "hybrid",
            "rebalance_freq": "quarterly",
            "fundamental_rules": [
                {"left": "roic_pct", "op": "gte", "value": 12.0},
                {"left": "pe_ttm", "op": "between", "value": 3.0, "value_max": 25.0},
                {"left": "piotroski_f", "op": "gte", "value": 6.0},
            ],
            "ranking_field": "roic_pct",
            "ranking_asc": False,
            "top_n": 10,
            "keep_top_n": 14,
            "weighting": "equal",
            "entry_logic": "all",
            "entry_rules": [
                {"left": "close", "op": "gt", "right_field": "sma_200"},
                {"left": "rsi_14", "op": "gt", "value": 40.0},
            ],
            "exit_logic": "any",
            "exit_rules": [
                {"left": "close", "op": "lt", "right_field": "sma_200", "multiplier": 0.97},
            ],
            "market_regime": {"enabled": True, "sma_period": 200, "bear_exposure_pct": 25.0},
            "risk": {"trailing_stop_pct": 15.0},
        },
    },
    {
        "id": "hybrid_baggers_isopressure",
        "name": "Mix Baggers : Croissance & ROIC + IsoPressure 20 > 50",
        "category": "Mix Hybride · Croissance & Momentum",
        "mode": "hybrid",
        "description": "Sélectionne les valeurs en croissance de CA ≥ 10 % et ROIC ≥ 12 % classées par Momentum 12-1, uniquement lorsque la pression acheteuse IsoPressure 20 domine IsoPressure 50.",
        "config": {
            "mode": "hybrid",
            "rebalance_freq": "monthly",
            "fundamental_rules": [
                {"left": "revenue_growth_yoy_pct", "op": "gte", "value": 10.0},
                {"left": "roic_pct", "op": "gte", "value": 12.0},
            ],
            "ranking_field": "mom_12_1_pct",
            "ranking_asc": False,
            "top_n": 8,
            "keep_top_n": 12,
            "weighting": "equal",
            "entry_logic": "all",
            "entry_rules": [
                {"left": "isopressure_p20", "op": "gt", "right_field": "isopressure_p50"},
            ],
            "exit_logic": "any",
            "exit_rules": [
                {"left": "isopressure_p20", "op": "lt", "right_field": "isopressure_p50"},
            ],
            "risk": {"stop_loss_pct": 12.0},
        },
    },
)


def _num_opt(val: Any) -> float | None:
    if isinstance(val, bool) or val is None or val == "":
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def normalize_condition_rule(raw: dict[str, Any]) -> dict[str, Any]:
    """Valide et normalise une règle unitaire `{left, op, value?, value_max?, right_field?, multiplier?}`."""
    left = str(raw.get("left") or raw.get("field") or "").strip()
    if not left:
        raise ValueError("Champ gauche manquant dans une condition de stratégie.")
    op = str(raw.get("op") or "gt").strip().lower()
    if op not in ALLOWED_OPS:
        raise ValueError(f"Opérateur de condition non supporté : {op!r}")

    out: dict[str, Any] = {"left": left, "op": op}
    if op == "is_not_null":
        return out

    right_field = str(raw.get("right_field") or raw.get("right") or "").strip()
    if right_field:
        out["right_field"] = right_field
        mult = _num_opt(raw.get("multiplier"))
        if mult is not None and mult != 1.0:
            out["multiplier"] = round(mult, 4)
        return out

    v1 = _num_opt(raw.get("value") if "value" in raw else raw.get("min"))
    if v1 is None:
        raise ValueError(f"Seuil numérique ou second indicateur requis pour « {left} {op} ».")
    out["value"] = v1
    if op == "between":
        v2 = _num_opt(raw.get("value_max") if "value_max" in raw else raw.get("max"))
        if v2 is None:
            raise ValueError(f"Borne haute requise pour « {left} between ».")
        out["value"] = min(v1, v2)
        out["value_max"] = max(v1, v2)
    return out


def normalize_strategy_config(raw: dict[str, Any]) -> dict[str, Any]:
    """Valide l'intégralité d'une configuration de stratégie (Technique, Fondamentale ou Mix)."""
    mode = str(raw.get("mode") or "technical").strip().lower()
    if mode not in ALLOWED_MODES:
        raise ValueError(f"Mode de stratégie invalide : {mode!r}")

    default_freq = "monthly" if mode == "technical" else "quarterly"
    reb_freq = str(raw.get("rebalance_freq") or default_freq).strip().lower()
    if reb_freq not in ALLOWED_REBALANCE_FREQS:
        reb_freq = default_freq

    weighting = str(raw.get("weighting") or "equal").strip().lower()
    if weighting not in ALLOWED_WEIGHTINGS:
        weighting = "equal"

    max_pos_mode = str(raw.get("max_positions_mode") or "capped").strip().lower()
    if max_pos_mode not in ALLOWED_MAX_POSITIONS_MODES:
        max_pos_mode = "capped"

    alloc_mode = str(raw.get("allocation_mode") or "fixed_slots").strip().lower()
    if alloc_mode not in ALLOWED_ALLOCATION_MODES:
        alloc_mode = "fixed_slots"

    top_n = max(1, min(200, int(_num_opt(raw.get("top_n")) or 10)))
    keep_raw = _num_opt(raw.get("keep_top_n"))
    keep_top_n = max(top_n, min(250, int(keep_raw))) if keep_raw is not None else top_n

    fund_rules = [normalize_condition_rule(r) for r in (raw.get("fundamental_rules") or [])[:30] if isinstance(r, dict)]
    entry_rules = [normalize_condition_rule(r) for r in (raw.get("entry_rules") or [])[:25] if isinstance(r, dict)]
    exit_rules = [normalize_condition_rule(r) for r in (raw.get("exit_rules") or [])[:25] if isinstance(r, dict)]

    risk_in = raw.get("risk") if isinstance(raw.get("risk"), dict) else {}
    risk: dict[str, float] = {}
    for rk in ("stop_loss_pct", "trailing_stop_pct", "take_profit_pct", "atr_stop_mult", "max_position_pct"):
        rv = _num_opt(risk_in.get(rk) if rk in risk_in else raw.get(rk))
        if rv is not None and rv > 0:
            risk[rk] = round(min(rv, 500.0), 4)

    regime_in = raw.get("market_regime") if isinstance(raw.get("market_regime"), dict) else {}
    market_regime = {
        "enabled": bool(regime_in.get("enabled", False)),
        "sma_period": max(20, min(300, int(_num_opt(regime_in.get("sma_period")) or 200))),
        "bear_exposure_pct": max(0.0, min(100.0, float(_num_opt(regime_in.get("bear_exposure_pct")) or 0.0))),
    }

    default_rank = "mom_12_1_pct" if mode == "technical" else "roic_pct"
    ranking_field = str(raw.get("ranking_field") or default_rank).strip() or default_rank
    ranking_asc = bool(raw.get("ranking_asc", False))

    return {
        "mode": mode,
        "rebalance_freq": reb_freq,
        "max_positions_mode": max_pos_mode,
        "allocation_mode": alloc_mode,
        "fundamental_rules": fund_rules,
        "ranking_field": ranking_field,
        "ranking_asc": ranking_asc,
        "top_n": top_n,
        "keep_top_n": keep_top_n,
        "weighting": weighting,
        "entry_logic": "any" if str(raw.get("entry_logic") or "all").lower() == "any" else "all",
        "entry_rules": entry_rules,
        "exit_logic": "all" if str(raw.get("exit_logic") or "any").lower() == "all" else "any",
        "exit_rules": exit_rules,
        "market_regime": market_regime,
        "risk": risk,
    }


def convert_screener_config_to_backtest(screener_cfg: dict[str, Any], name: str = "") -> dict[str, Any]:
    """Convertit un Preset du Screener ou un `FinanceSavedScreener` en configuration Backtest Point-in-Time."""
    raw_rules = screener_cfg.get("rules") or []
    fund_rules: list[dict[str, Any]] = []
    tech_rules: list[dict[str, Any]] = []
    dropped_fields: list[str] = []

    for r in raw_rules:
        if not isinstance(r, dict):
            continue
        kind = str(r.get("kind") or "metric").lower()
        if kind == "compare":
            l_raw = str(r.get("left") or "")
            r_raw = str(r.get("right") or "")
            l_mapped = _SCREENER_TO_PIT_FIELD_MAP.get(l_raw)
            r_mapped = _SCREENER_TO_PIT_FIELD_MAP.get(r_raw)
            if not l_mapped or not r_mapped:
                dropped_fields.append(f"{l_raw} vs {r_raw}")
                continue
            cond = normalize_condition_rule(
                {
                    "left": l_mapped,
                    "op": r.get("op") or "gt",
                    "right_field": r_mapped,
                    "multiplier": r.get("multiplier"),
                }
            )
            if l_mapped in FUNDAMENTAL_FIELD_SET or r_mapped in FUNDAMENTAL_FIELD_SET:
                fund_rules.append(cond)
            else:
                tech_rules.append(cond)
            continue

        f_raw = str(r.get("field") or "")
        lookup = f"score:{f_raw}" if kind == "score" and not f_raw.startswith("score:") else f_raw
        mapped = _SCREENER_TO_PIT_FIELD_MAP.get(lookup) or _SCREENER_TO_PIT_FIELD_MAP.get(f_raw)
        if not mapped:
            if f_raw:
                dropped_fields.append(f_raw)
            continue

        op = str(r.get("op") or "gte").lower()
        if op == "in" and isinstance(r.get("value"), list) and r["value"]:
            # Simplification propre des listes de signaux discrets (ex. Weinstein stage in [2])
            vals = [float(x) for x in r["value"]]
            cond = normalize_condition_rule(
                {"left": mapped, "op": "between", "value": min(vals), "value_max": max(vals)}
                if len(vals) > 1
                else {"left": mapped, "op": "eq", "value": vals[0]}
            )
        else:
            cond = normalize_condition_rule(
                {
                    "left": mapped,
                    "op": op,
                    "value": r.get("value") if "value" in r else r.get("min"),
                    "value_max": r.get("max"),
                }
            )
        if mapped in FUNDAMENTAL_FIELD_SET:
            fund_rules.append(cond)
        else:
            tech_rules.append(cond)

    sort_by_raw = str(screener_cfg.get("sort_by") or "")
    ranking_field = _SCREENER_TO_PIT_FIELD_MAP.get(sort_by_raw) or (
        fund_rules[0]["left"] if fund_rules else "roic_pct"
    )
    ranking_asc = str(screener_cfg.get("sort_dir") or "desc").lower() == "asc"

    if fund_rules and tech_rules:
        mode = "hybrid"
    elif tech_rules and not fund_rules:
        mode = "technical"
    else:
        mode = "fundamental"

    strategy_cfg = normalize_strategy_config(
        {
            "mode": mode,
            "rebalance_freq": "monthly" if mode == "technical" else "quarterly",
            "fundamental_rules": fund_rules,
            "ranking_field": ranking_field,
            "ranking_asc": ranking_asc,
            "top_n": 10,
            "keep_top_n": 14,
            "weighting": "equal",
            "entry_logic": "all",
            "entry_rules": tech_rules,
            "exit_logic": "any",
            "exit_rules": [],
            "risk": {"trailing_stop_pct": 18.0} if mode in {"technical", "hybrid"} else {},
        }
    )
    return {
        "name": name or "Filtre Screener importé",
        "config": strategy_cfg,
        "converted_fundamental_count": len(fund_rules),
        "converted_technical_count": len(tech_rules),
        "dropped_fields": sorted(set(dropped_fields)),
    }


def _previous_on_decision_dates(df: pd.DataFrame, decision_mask: np.ndarray | None) -> pd.DataFrame:
    """Retourne la valeur observée à la date de décision précédente (`shift(1)` le long des dates de décision)."""
    if decision_mask is None or len(decision_mask) != len(df) or bool(np.all(decision_mask)):
        return df.shift(1)
    dec_idx = np.flatnonzero(decision_mask)
    if len(dec_idx) == 0:
        return pd.DataFrame(np.nan, index=df.index, columns=df.columns)
    out = pd.DataFrame(np.nan, index=df.index, columns=df.columns, dtype=np.float64)
    out.iloc[dec_idx] = df.iloc[dec_idx].shift(1).to_numpy(dtype=np.float64)
    return out


def evaluate_rule_mask(
    panel: BacktestMarketPanel,
    rule: dict[str, Any],
    *,
    decision_mask: np.ndarray | None = None,
) -> pd.DataFrame:
    """Évalue une règle sur `panel` et retourne une matrice booléenne `(dates × symbols)`."""
    left_df = panel.get_feature(rule["left"])
    op = rule["op"]
    if op == "is_not_null":
        return left_df.notna()

    if "right_field" in rule:
        right_df = panel.get_feature(rule["right_field"]) * float(rule.get("multiplier", 1.0))
        valid = left_df.notna() & right_df.notna()
        if op == "gt":
            return (left_df > right_df) & valid
        if op == "gte":
            return (left_df >= right_df) & valid
        if op == "lt":
            return (left_df < right_df) & valid
        if op == "lte":
            return (left_df <= right_df) & valid
        if op == "eq":
            return np.isclose(left_df, right_df, rtol=1e-5, equal_nan=False) & valid
        if op == "neq":
            return (~np.isclose(left_df, right_df, rtol=1e-5, equal_nan=False)) & valid
        if op == "crosses_above":
            prev_left = _previous_on_decision_dates(left_df, decision_mask)
            prev_right = _previous_on_decision_dates(right_df, decision_mask)
            prev_valid = prev_left.notna() & prev_right.notna()
            return (prev_left <= prev_right) & (left_df > right_df) & valid & prev_valid
        if op == "crosses_below":
            prev_left = _previous_on_decision_dates(left_df, decision_mask)
            prev_right = _previous_on_decision_dates(right_df, decision_mask)
            prev_valid = prev_left.notna() & prev_right.notna()
            return (prev_left >= prev_right) & (left_df < right_df) & valid & prev_valid
        raise ValueError(f"Opérateur inconnu : {op}")

    val = float(rule["value"])
    valid = left_df.notna()
    if op == "gt":
        return (left_df > val) & valid
    if op == "gte":
        return (left_df >= val) & valid
    if op == "lt":
        return (left_df < val) & valid
    if op == "lte":
        return (left_df <= val) & valid
    if op == "eq":
        return np.isclose(left_df, val, rtol=1e-5, equal_nan=False) & valid
    if op == "neq":
        return (~np.isclose(left_df, val, rtol=1e-5, equal_nan=False)) & valid
    if op == "between":
        vmax = float(rule["value_max"])
        return (left_df >= val) & (left_df <= vmax) & valid
    if op == "crosses_above":
        prev_left = _previous_on_decision_dates(left_df, decision_mask)
        return (prev_left <= val) & (left_df > val) & valid & prev_left.notna()
    if op == "crosses_below":
        prev_left = _previous_on_decision_dates(left_df, decision_mask)
        return (prev_left >= val) & (left_df < val) & valid & prev_left.notna()
    raise ValueError(f"Opérateur inconnu : {op}")


def combine_rule_masks(
    panel: BacktestMarketPanel,
    rules: list[dict[str, Any]],
    logic: str,
    *,
    default_when_empty: bool,
    decision_mask: np.ndarray | None = None,
) -> pd.DataFrame:
    """Combine une liste de règles en `AND` (`all`) ou `OR` (`any`)."""
    if not rules:
        return pd.DataFrame(default_when_empty, index=panel.dates, columns=panel.symbols, dtype=bool)
    masks = [evaluate_rule_mask(panel, r, decision_mask=decision_mask) for r in rules]
    acc = masks[0].copy()
    for m in masks[1:]:
        acc = (acc | m) if logic == "any" else (acc & m)
    return acc.fillna(False)


def compute_rebalance_dates_mask(dates: pd.DatetimeIndex, freq: str) -> np.ndarray:
    """Identifie les séances de décision selon la fréquence choisie (`daily`, `weekly`, `biweekly`, `monthly`, `quarterly`, `semiannual`, `annual`)."""
    n = len(dates)
    if n == 0:
        return np.zeros(0, dtype=bool)
    if freq == "daily":
        return np.ones(n, dtype=bool)
    if freq == "weekly":
        buckets = [f"{d.isocalendar()[0]}-W{d.isocalendar()[1]:02d}" for d in dates]
    elif freq == "biweekly":
        buckets = [f"{d.isocalendar()[0]}-BW{(d.isocalendar()[1] - 1) // 2:02d}" for d in dates]
    elif freq == "monthly":
        buckets = [f"{d.year}-{d.month:02d}" for d in dates]
    elif freq == "semiannual":
        buckets = [f"{d.year}-H{1 if d.month <= 6 else 2}" for d in dates]
    elif freq == "annual":
        buckets = [f"{d.year}" for d in dates]
    else:  # quarterly
        buckets = [f"{d.year}-Q{(d.month - 1) // 3 + 1}" for d in dates]

    mask = np.zeros(n, dtype=bool)
    mask[0] = True
    for i in range(1, n):
        if buckets[i] != buckets[i - 1]:
            mask[i] = True
    return mask
