"""Catalogue des 24 Presets Quantitatifs & Techniques, Pré-filtres d'Hygiène & Ranking Composite.

Organise les stratégies en 6 familles :
  1. `value_deep`          : Value & Deep Value (#1 à #4)
  2. `quality_compounders` : Quality & Compounders (#5 à #8)
  3. `growth_garp`         : Croissance & GARP (#9 à #12)
  4. `dividend_cashflow`   : Dividendes & Rendement du Cash-Flow (#13 à #16)
  5. `quant_momentum`      : Quant Hybride, Momentum & Situations Spéciales (#17 à #20)
  6. `clair_technical`     : Technique & Intrinsèque monClair (IsoPressure, MoS, RSI, Supertrend)

Fournit également :
  - Les clauses SQL des pré-filtres transversaux d'hygiène (liquidité 3M EUR, exclusions
    sectorielles Financières/Foncières + Utilities, garde-fou Beneish M-Score ≤ -1,78 tolérant NULL),
  - Le calcul de la Force Relative 12M (`rs_12m_pct`, centile 0–100 sur l'univers local),
  - Le calcul du Score de Rang Composite (`composite_rank_score` /100) pondéré par preset.
"""

from __future__ import annotations

import math
from typing import Any

from .finance_screener_presets_uncle_stock import (
    UNCLE_STOCK_OTHER_FAMILY,
    UNCLE_STOCK_OTHER_PRESETS,
    compute_universe_sector_6m_map,
)
from .finance_screener_scoring import (
    PDF_INSTITUTIONAL_PRESETS,
    compute_institutional_composite_scores,
)

SCREENER_PRESET_FAMILIES: tuple[dict[str, Any], ...] = (
    {
        "id": "value_deep",
        "order": 1,
        "label": "1. Value & Deep Value",
        "short_label": "Value & Deep Value",
        "description": "Les classiques quantitatifs de décote patrimoniale, multiple d'acquisition bas et bilan cash-rich.",
    },
    {
        "id": "quality_compounders",
        "order": 2,
        "label": "2. Quality & Compounders",
        "short_label": "Quality & Moat",
        "description": "Création de valeur long terme, avantages compétitifs durables, rachats d'actions et faible volatilité.",
    },
    {
        "id": "growth_garp",
        "order": 3,
        "label": "3. Croissance & GARP",
        "short_label": "Croissance & GARP",
        "description": "Croissance soutenable payée à prix raisonnable, Tech/SaaS Rule of 40, small-caps et levier opérationnel.",
    },
    {
        "id": "dividend_cashflow",
        "order": 4,
        "label": "4. Dividendes & Cash-Flow",
        "short_label": "Dividendes & FCF",
        "description": "Génération massive de trésorerie libre, croissance pérenne du coupon et filtres anti-yield trap.",
    },
    {
        "id": "quant_momentum",
        "order": 5,
        "label": "5. Quant Hybride & Momentum",
        "short_label": "Quant & Momentum",
        "description": "Convergence fondamentale et technique : Trending Value, CAN SLIM, Turnaround et Quant Trifecta.",
    },
    {
        "id": "clair_technical",
        "order": 6,
        "label": "6. Technique & Intrinsèque monClair",
        "short_label": "Technique & IV",
        "description": "Signaux propriétaires IsoPressure multi-unités, décote sur Valeur Intrinsèque et tendances.",
    },
    UNCLE_STOCK_OTHER_FAMILY,
)

# Alias rétrocompatibles (tchat IA, Jarvis, liens existants)
PRESET_ID_ALIASES: dict[str, str] = {
    "quality_moat": "buffett_wide_moat",
    "garp_growth": "lynch_garp",
}

SCREENER_PRESETS: tuple[dict[str, Any], ...] = (
    # ------------------------------------------------------------------
    # 1. Value & Deep Value (#1 à #4)
    # ------------------------------------------------------------------
    {
        "id": "graham_net_net",
        "number": 1,
        "family": "value_deep",
        "name": "Graham Net-Net (NCAV)",
        "description": "Cap. ≤ 0,67 × (Actif courant − Passif total) · Dette / Fonds propres ≤ 0,3 · FCF (TTM) positif · Piotroski F-Score ≥ 5",
        "rationale": "Acheter 1 € d'actifs courants nets de toutes dettes pour 67 centimes maximum, tout en écartant les entreprises qui brûlent leur cash.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": True,
            "exclude_utilities": False,
            "beneish_guardrail": True,
        },
        "preset_columns": ["p_ncav", "debt_to_equity_pct", "fcf_ttm_m", "piotroski_f", "pb_ratio", "fcf_yield_pct"],
        "ranking_weights": [
            {"field": "p_ncav", "weight": 0.45, "asc": True},
            {"field": "piotroski_f", "weight": 0.30, "asc": False},
            {"field": "fcf_yield_pct", "weight": 0.25, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "p_ncav", "op": "between", "value": 0.01, "value_max": 0.67},
            {"kind": "metric", "field": "debt_to_equity_pct", "op": "between", "value": 0, "value_max": 30},
            {"kind": "metric", "field": "fcf_ttm_m", "op": "gt", "value": 0},
            {"kind": "metric", "field": "piotroski_f", "op": "gte", "value": 5},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "p_ncav", "op": "between", "value": 0.01, "value_max": 0.85},
            {"kind": "metric", "field": "debt_to_equity_pct", "op": "between", "value": 0, "value_max": 45},
            {"kind": "metric", "field": "fcf_ttm_m", "op": "gt", "value": 0},
            {"kind": "metric", "field": "piotroski_f", "op": "gte", "value": 4},
        ],
    },
    {
        "id": "magic_formula_greenblatt",
        "number": 2,
        "family": "value_deep",
        "name": "Formule Magique (Greenblatt)",
        "description": "ROIC (TTM) ≥ 15 % · EV/EBIT ≤ 10 · Cap. ≥ 100 M€ · Hors financières et services aux collectivités",
        "rationale": "Combine efficacité opérationnelle du capital investi et multiple d'acquisition bas (rendement bénéficiaire EBIT/EV ≥ 10 %).",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": True,
            "exclude_utilities": True,
            "beneish_guardrail": False,
        },
        "preset_columns": ["ev_ebit", "roic_pct", "market_cap_eur", "op_margin_pct", "fcf_yield_pct", "score:greenblatt_score"],
        "ranking_weights": [
            {"field": "ev_ebit", "weight": 0.50, "asc": True},
            {"field": "roic_pct", "weight": 0.50, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "roic_pct", "op": "gte", "value": 15},
            {"kind": "metric", "field": "ev_ebit", "op": "between", "value": 0.01, "value_max": 10},
            {"kind": "metric", "field": "market_cap_eur", "op": "gte", "value": 100},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "roic_pct", "op": "gte", "value": 12},
            {"kind": "metric", "field": "ev_ebit", "op": "between", "value": 0.01, "value_max": 13},
            {"kind": "metric", "field": "market_cap_eur", "op": "gte", "value": 70},
        ],
    },
    {
        "id": "deep_value_piotroski",
        "number": 3,
        "family": "value_deep",
        "name": "Deep Value Piotroski",
        "description": "Price/Book (P/B) ≤ 1,2 · Piotroski F-Score ≥ 8 · Altman Z-Score ≥ 1,8",
        "rationale": "Isole parmi les décotes sur actif net les dossiers dont les marges, le levier et la génération de cash s'améliorent simultanément.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": True,
            "exclude_utilities": False,
            "beneish_guardrail": True,
        },
        "preset_columns": ["pb_ratio", "piotroski_f", "altman_z", "mos_intrinsic_pct", "fcf_yield_pct", "roic_pct"],
        "ranking_weights": [
            {"field": "pb_ratio", "weight": 0.40, "asc": True},
            {"field": "piotroski_f", "weight": 0.40, "asc": False},
            {"field": "altman_z", "weight": 0.20, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "pb_ratio", "op": "between", "value": 0.01, "value_max": 1.2},
            {"kind": "metric", "field": "piotroski_f", "op": "gte", "value": 8},
            {"kind": "metric", "field": "altman_z", "op": "gte", "value": 1.8},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "pb_ratio", "op": "between", "value": 0.01, "value_max": 1.5},
            {"kind": "metric", "field": "piotroski_f", "op": "gte", "value": 7},
            {"kind": "metric", "field": "altman_z", "op": "gte", "value": 1.5},
        ],
    },
    {
        "id": "cash_rich_giant",
        "number": 4,
        "family": "value_deep",
        "name": "Trésorerie Géante (Cash-Rich)",
        "description": "Trésorerie nette / Cap. ≥ 35 % · EV/FCF ≤ 8 · EBIT positif sur 3 ans · Variation actions (3 ans) ≤ 0 %",
        "rationale": "Cible les sociétés dont la montagne de liquidités protège contre la baisse, sans dilution rampante des actionnaires.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": True,
            "exclude_utilities": False,
            "beneish_guardrail": True,
        },
        "preset_columns": ["net_cash_to_mcap_pct", "ev_fcf", "ebit_pos_3y", "shares_change_3y_pct", "fcf_yield_pct", "mos_intrinsic_pct"],
        "ranking_weights": [
            {"field": "net_cash_to_mcap_pct", "weight": 0.45, "asc": False},
            {"field": "ev_fcf", "weight": 0.35, "asc": True},
            {"field": "shares_change_3y_pct", "weight": 0.20, "asc": True},
        ],
        "rules": [
            {"kind": "metric", "field": "net_cash_to_mcap_pct", "op": "gte", "value": 35},
            {"kind": "metric", "field": "ev_fcf", "op": "between", "value": 0.01, "value_max": 8},
            {"kind": "signal", "field": "ebit_pos_3y", "op": "eq", "value": 1},
            {"kind": "metric", "field": "shares_change_3y_pct", "op": "lte", "value": 0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "net_cash_to_mcap_pct", "op": "gte", "value": 25},
            {"kind": "metric", "field": "ev_fcf", "op": "between", "value": 0.01, "value_max": 11},
            {"kind": "signal", "field": "ebit_pos_3y", "op": "eq", "value": 1},
            {"kind": "metric", "field": "shares_change_3y_pct", "op": "lte", "value": 2},
        ],
    },
    # ------------------------------------------------------------------
    # 2. Quality & Compounders (#5 à #8)
    # ------------------------------------------------------------------
    {
        "id": "buffett_wide_moat",
        "number": 5,
        "family": "quality_compounders",
        "name": "Buffett / Munger \"Wide Moat\"",
        "description": "ROE moyen (5 ans) ≥ 15 % · ROIC ≥ 15 % · Marge EBIT ≥ 15 % · Dette nette / EBITDA ≤ 1,5 · FCF / Résultat net ≥ 80 %",
        "rationale": "Sélectionne les avantages compétitifs durables à fort pricing power qui convertissent leurs bénéfices comptables en cash réel sans levier excessif.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": True,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["roe_5y_avg_pct", "roic_pct", "op_margin_pct", "net_debt_ebitda", "fcf_to_ni_pct", "score:quality_score"],
        "ranking_weights": [
            {"field": "roic_pct", "weight": 0.35, "asc": False},
            {"field": "roe_5y_avg_pct", "weight": 0.25, "asc": False},
            {"field": "op_margin_pct", "weight": 0.20, "asc": False},
            {"field": "fcf_to_ni_pct", "weight": 0.20, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "roe_5y_avg_pct", "op": "gte", "value": 15},
            {"kind": "metric", "field": "roic_pct", "op": "gte", "value": 15},
            {"kind": "metric", "field": "op_margin_pct", "op": "gte", "value": 15},
            {"kind": "metric", "field": "net_debt_ebitda", "op": "lte", "value": 1.5},
            {"kind": "metric", "field": "fcf_to_ni_pct", "op": "gte", "value": 80},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "roe_5y_avg_pct", "op": "gte", "value": 12},
            {"kind": "metric", "field": "roic_pct", "op": "gte", "value": 12},
            {"kind": "metric", "field": "op_margin_pct", "op": "gte", "value": 12},
            {"kind": "metric", "field": "net_debt_ebitda", "op": "lte", "value": 2.0},
            {"kind": "metric", "field": "fcf_to_ni_pct", "op": "gte", "value": 70},
        ],
    },
    {
        "id": "novy_marx_gross_prof",
        "number": 6,
        "family": "quality_compounders",
        "name": "Gross Profitability (Novy-Marx)",
        "description": "Marge brute / Actifs totaux ≥ 33 % · P/B ≤ 3,5 · Dette nette / EBITDA ≤ 2,0 · FCF Yield ≥ 5 %",
        "rationale": "Exploite le facteur académique de Robert Novy-Marx : la rentabilité brute rapportée aux actifs totaux capte la vraie productivité économique avant R&D.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": True,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["gp_to_assets_pct", "pb_ratio", "net_debt_ebitda", "fcf_yield_pct", "gross_margin_pct", "roic_pct"],
        "ranking_weights": [
            {"field": "gp_to_assets_pct", "weight": 0.45, "asc": False},
            {"field": "pb_ratio", "weight": 0.30, "asc": True},
            {"field": "fcf_yield_pct", "weight": 0.25, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "gp_to_assets_pct", "op": "gte", "value": 33},
            {"kind": "metric", "field": "pb_ratio", "op": "between", "value": 0.01, "value_max": 3.5},
            {"kind": "metric", "field": "net_debt_ebitda", "op": "lte", "value": 2.0},
            {"kind": "metric", "field": "fcf_yield_pct", "op": "gte", "value": 5},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "gp_to_assets_pct", "op": "gte", "value": 25},
            {"kind": "metric", "field": "pb_ratio", "op": "between", "value": 0.01, "value_max": 4.5},
            {"kind": "metric", "field": "net_debt_ebitda", "op": "lte", "value": 2.5},
            {"kind": "metric", "field": "fcf_yield_pct", "op": "gte", "value": 3.5},
        ],
    },
    {
        "id": "buyback_cannibals",
        "number": 7,
        "family": "quality_compounders",
        "name": "Cannibales de Rachats (Shareholder Yield)",
        "description": "Baisse des actions diluées (3 ans) ≥ 3 %/an · Shareholder Yield ≥ 6 % · EV/EBITDA ≤ 10 · Dette nette / EBITDA ≤ 2,5",
        "rationale": "Inspiré de Meb Faber : privilégie les entreprises qui rachètent massivement leurs propres actions à bas multiple sans dégrader leur bilan.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": True,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["shares_cagr_3y_pct", "shareholder_yield_pct", "buyback_yield_pct", "dividend_yield_pct", "ev_ebitda", "net_debt_ebitda"],
        "ranking_weights": [
            {"field": "shareholder_yield_pct", "weight": 0.40, "asc": False},
            {"field": "shares_cagr_3y_pct", "weight": 0.35, "asc": True},
            {"field": "ev_ebitda", "weight": 0.25, "asc": True},
        ],
        "rules": [
            {"kind": "metric", "field": "shares_cagr_3y_pct", "op": "lte", "value": -3.0},
            {"kind": "metric", "field": "shareholder_yield_pct", "op": "gte", "value": 6},
            {"kind": "metric", "field": "ev_ebitda", "op": "between", "value": 0.01, "value_max": 10},
            {"kind": "metric", "field": "net_debt_ebitda", "op": "lte", "value": 2.5},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "shares_cagr_3y_pct", "op": "lte", "value": -1.5},
            {"kind": "metric", "field": "shareholder_yield_pct", "op": "gte", "value": 4.5},
            {"kind": "metric", "field": "ev_ebitda", "op": "between", "value": 0.01, "value_max": 12.5},
            {"kind": "metric", "field": "net_debt_ebitda", "op": "lte", "value": 3.0},
        ],
    },
    {
        "id": "swan_fortress",
        "number": 8,
        "family": "quality_compounders",
        "name": "Forteresse \"SWAN\" (Low Volatility)",
        "description": "Bêta ≤ 0,75 · Altman Z-Score ≥ 3,0 · EBIT / Intérêts ≥ 8 · Dette / Fonds propres ≤ 0,5 · Résultat net positif 5 ans",
        "rationale": "Profil Sleep Well At Night : exploite l'anomalie de faible volatilité adossée à un bilan en zone de sécurité maximale.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": True,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["beta", "altman_z", "interest_coverage", "debt_to_equity_pct", "ni_pos_5y", "score:pim_van_vliet_score"],
        "ranking_weights": [
            {"field": "altman_z", "weight": 0.35, "asc": False},
            {"field": "beta", "weight": 0.35, "asc": True},
            {"field": "interest_coverage", "weight": 0.30, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "beta", "op": "between", "value": 0.0, "value_max": 0.75},
            {"kind": "metric", "field": "altman_z", "op": "gte", "value": 3.0},
            {"kind": "metric", "field": "interest_coverage", "op": "gte", "value": 8},
            {"kind": "metric", "field": "debt_to_equity_pct", "op": "between", "value": 0, "value_max": 50},
            {"kind": "signal", "field": "ni_pos_5y", "op": "eq", "value": 1},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "beta", "op": "between", "value": 0.0, "value_max": 0.90},
            {"kind": "metric", "field": "altman_z", "op": "gte", "value": 2.5},
            {"kind": "metric", "field": "interest_coverage", "op": "gte", "value": 5},
            {"kind": "metric", "field": "debt_to_equity_pct", "op": "between", "value": 0, "value_max": 70},
            {"kind": "signal", "field": "ni_pos_5y", "op": "eq", "value": 1},
        ],
    },
    # ------------------------------------------------------------------
    # 3. Croissance & GARP (#9 à #12)
    # ------------------------------------------------------------------
    {
        "id": "lynch_garp",
        "number": 9,
        "family": "growth_garp",
        "name": "Peter Lynch GARP Pur",
        "description": "PEG ≤ 1,0 · TCAM du BPA (5 ans) entre 12 % et 30 % · PER (TTM) ≤ 20 · Dette / Fonds propres ≤ 0,5",
        "rationale": "Plafonne volontairement la croissance à 30 % (au-delà, Lynch la jugeait rarement soutenable) pour payer une croissance régulière à prix décoté.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": True,
        },
        "preset_columns": ["peg_ratio", "eps_cagr_5y_pct", "pe_ttm", "debt_to_equity_pct", "iv_lynch", "roic_pct"],
        "ranking_weights": [
            {"field": "peg_ratio", "weight": 0.45, "asc": True},
            {"field": "eps_cagr_5y_pct", "weight": 0.35, "asc": False},
            {"field": "pe_ttm", "weight": 0.20, "asc": True},
        ],
        "rules": [
            {"kind": "metric", "field": "peg_ratio", "op": "between", "value": 0.01, "value_max": 1.0},
            {"kind": "metric", "field": "eps_cagr_5y_pct", "op": "between", "value": 12, "value_max": 30},
            {"kind": "metric", "field": "pe_ttm", "op": "between", "value": 0.01, "value_max": 20},
            {"kind": "metric", "field": "debt_to_equity_pct", "op": "between", "value": 0, "value_max": 50},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "peg_ratio", "op": "between", "value": 0.01, "value_max": 1.3},
            {"kind": "metric", "field": "eps_cagr_5y_pct", "op": "between", "value": 9, "value_max": 35},
            {"kind": "metric", "field": "pe_ttm", "op": "between", "value": 0.01, "value_max": 24},
            {"kind": "metric", "field": "debt_to_equity_pct", "op": "between", "value": 0, "value_max": 70},
        ],
    },
    {
        "id": "rule_of_40_saas",
        "number": 10,
        "family": "growth_garp",
        "name": "Rule of 40 (Tech & SaaS rentables)",
        "description": "(Croissance CA YoY % + Marge FCF %) ≥ 40 % · Marge brute ≥ 60 % · Croissance CA YoY ≥ 15 % · Dette nette ≤ 0",
        "rationale": "Arbitre entre hyper-croissance et rentabilité immédiate sur les modèles logiciels ou à revenus récurrents.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": True,
            "exclude_utilities": False,
            "beneish_guardrail": True,
        },
        "preset_columns": ["rule_of_40_pct", "rev_yoy_pct", "fcf_margin_pct", "gross_margin_pct", "net_debt_m", "ev_fcf"],
        "ranking_weights": [
            {"field": "rule_of_40_pct", "weight": 0.45, "asc": False},
            {"field": "gross_margin_pct", "weight": 0.30, "asc": False},
            {"field": "rev_yoy_pct", "weight": 0.25, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "rule_of_40_pct", "op": "gte", "value": 40},
            {"kind": "metric", "field": "gross_margin_pct", "op": "gte", "value": 60},
            {"kind": "metric", "field": "rev_yoy_pct", "op": "gte", "value": 15},
            {"kind": "metric", "field": "net_debt_m", "op": "lte", "value": 0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "rule_of_40_pct", "op": "gte", "value": 32},
            {"kind": "metric", "field": "gross_margin_pct", "op": "gte", "value": 50},
            {"kind": "metric", "field": "rev_yoy_pct", "op": "gte", "value": 10},
            {"kind": "metric", "field": "net_debt_m", "op": "lte", "value": 50},
        ],
    },
    {
        "id": "hidden_gems_small_caps",
        "number": 11,
        "family": "growth_garp",
        "name": "Pépites Small-Caps (Hidden Gems)",
        "description": "Cap. entre 50 M€ et 600 M€ · TCAM CA (3 ans) ≥ 12 % · ROIC ≥ 12 % · EV/EBIT ≤ 12 · Détention Initiés ≥ 10 %",
        "rationale": "Repère les petites valeurs entrepreneuriales ou familiales rentables, alignées avec le management et encore peu suivies par les institutionnels.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": True,
            "exclude_utilities": False,
            "beneish_guardrail": True,
        },
        "preset_columns": ["market_cap_eur", "rev_cagr_3y_pct", "roic_pct", "ev_ebit", "insiders_pct", "score:slater_score"],
        "ranking_weights": [
            {"field": "roic_pct", "weight": 0.35, "asc": False},
            {"field": "ev_ebit", "weight": 0.30, "asc": True},
            {"field": "rev_cagr_3y_pct", "weight": 0.20, "asc": False},
            {"field": "insiders_pct", "weight": 0.15, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "market_cap_eur", "op": "between", "value": 50, "value_max": 600},
            {"kind": "metric", "field": "rev_cagr_3y_pct", "op": "gte", "value": 12},
            {"kind": "metric", "field": "roic_pct", "op": "gte", "value": 12},
            {"kind": "metric", "field": "ev_ebit", "op": "between", "value": 0.01, "value_max": 12},
            {"kind": "metric", "field": "insiders_pct", "op": "gte", "value": 10},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "market_cap_eur", "op": "between", "value": 35, "value_max": 1000},
            {"kind": "metric", "field": "rev_cagr_3y_pct", "op": "gte", "value": 9},
            {"kind": "metric", "field": "roic_pct", "op": "gte", "value": 10},
            {"kind": "metric", "field": "ev_ebit", "op": "between", "value": 0.01, "value_max": 15},
            {"kind": "metric", "field": "insiders_pct", "op": "gte", "value": 5},
        ],
    },
    {
        "id": "operating_leverage",
        "number": 12,
        "family": "growth_garp",
        "name": "Levier Opérationnel (Margin Expansion)",
        "description": "Croissance EBIT YoY ≥ 1,5 × Croissance CA YoY · Croissance CA YoY ≥ 10 % · Marge EBIT ≥ Moy. 3 ans + 2 pts · PEG ≤ 1,5",
        "rationale": "Capte le point d'inflexion où les coûts fixes sont absorbés : l'explosion des marges entraîne souvent une revalorisation des multiples.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": True,
            "exclude_utilities": False,
            "beneish_guardrail": True,
        },
        "preset_columns": ["ebit_yoy_pct", "rev_yoy_pct", "ebit_margin_exp_3y_pts", "op_margin_pct", "peg_ratio", "roic_pct"],
        "ranking_weights": [
            {"field": "ebit_margin_exp_3y_pts", "weight": 0.40, "asc": False},
            {"field": "ebit_yoy_pct", "weight": 0.35, "asc": False},
            {"field": "peg_ratio", "weight": 0.25, "asc": True},
        ],
        "rules": [
            {"kind": "compare", "left": "ebit_yoy_pct", "op": "gte", "right": "rev_yoy_pct", "multiplier": 1.5},
            {"kind": "metric", "field": "rev_yoy_pct", "op": "gte", "value": 10},
            {"kind": "metric", "field": "ebit_margin_exp_3y_pts", "op": "gte", "value": 2.0},
            {"kind": "metric", "field": "peg_ratio", "op": "between", "value": 0.01, "value_max": 1.5},
        ],
        "relaxed_rules": [
            {"kind": "compare", "left": "ebit_yoy_pct", "op": "gte", "right": "rev_yoy_pct", "multiplier": 1.2},
            {"kind": "metric", "field": "rev_yoy_pct", "op": "gte", "value": 7},
            {"kind": "metric", "field": "ebit_margin_exp_3y_pts", "op": "gte", "value": 1.0},
            {"kind": "metric", "field": "peg_ratio", "op": "between", "value": 0.01, "value_max": 1.8},
        ],
    },
    # ------------------------------------------------------------------
    # 4. Dividendes & Rendement du Cash-Flow (#13 à #16)
    # ------------------------------------------------------------------
    {
        "id": "pure_fcf_cows",
        "number": 13,
        "family": "dividend_cashflow",
        "name": "Vaches à Lait (Pure FCF Cows)",
        "description": "FCF Yield (FCF/EV) ≥ 8 % · FCF positif sur chacune des 5 dernières années · Capex / CFO ≤ 40 % · Dette nette / EBITDA ≤ 2,0",
        "rationale": "Cible les activités matures à faible intensité capitalistique qui dégagent un flux massif de trésorerie libre.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": True,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["fcf_ev_yield_pct", "fcf_yield_pct", "fcf_pos_5y", "capex_to_cfo_pct", "net_debt_ebitda", "dividend_yield_pct"],
        "ranking_weights": [
            {"field": "fcf_ev_yield_pct", "weight": 0.45, "asc": False},
            {"field": "capex_to_cfo_pct", "weight": 0.30, "asc": True},
            {"field": "net_debt_ebitda", "weight": 0.25, "asc": True},
        ],
        "rules": [
            {"kind": "metric", "field": "fcf_ev_yield_pct", "op": "gte", "value": 8},
            {"kind": "signal", "field": "fcf_pos_5y", "op": "eq", "value": 1},
            {"kind": "metric", "field": "capex_to_cfo_pct", "op": "between", "value": 0, "value_max": 40},
            {"kind": "metric", "field": "net_debt_ebitda", "op": "lte", "value": 2.0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "fcf_ev_yield_pct", "op": "gte", "value": 6},
            {"kind": "signal", "field": "fcf_pos_5y", "op": "eq", "value": 1},
            {"kind": "metric", "field": "capex_to_cfo_pct", "op": "between", "value": 0, "value_max": 50},
            {"kind": "metric", "field": "net_debt_ebitda", "op": "lte", "value": 2.5},
        ],
    },
    {
        "id": "chowder_rule",
        "number": 14,
        "family": "dividend_cashflow",
        "name": "Règle de Chowder (Dividend Growth)",
        "description": "Rendement dividende ≥ 2,5 % · (Rendement % + TCAM dividende 5 ans %) ≥ 12 % · Payout sur FCF ≤ 65 % · 0 baisse sur 10 ans",
        "rationale": "Dose le compromis entre rendement immédiat et vitesse d'augmentation du coupon (ex. 3 % de rendement + 10 % de croissance annuelle = score de 13).",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["chowder_score", "dividend_yield_pct", "div_cagr_5y_pct", "fcf_payout_pct", "div_no_cut_10y", "roic_pct"],
        "ranking_weights": [
            {"field": "chowder_score", "weight": 0.50, "asc": False},
            {"field": "dividend_yield_pct", "weight": 0.25, "asc": False},
            {"field": "fcf_payout_pct", "weight": 0.25, "asc": True},
        ],
        "rules": [
            {"kind": "metric", "field": "dividend_yield_pct", "op": "gte", "value": 2.5},
            {"kind": "metric", "field": "chowder_score", "op": "gte", "value": 12},
            {"kind": "metric", "field": "fcf_payout_pct", "op": "between", "value": 0, "value_max": 65},
            {"kind": "signal", "field": "div_no_cut_10y", "op": "eq", "value": 1},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "dividend_yield_pct", "op": "gte", "value": 2.0},
            {"kind": "metric", "field": "chowder_score", "op": "gte", "value": 10},
            {"kind": "metric", "field": "fcf_payout_pct", "op": "between", "value": 0, "value_max": 75},
            {"kind": "signal", "field": "div_no_cut_10y", "op": "eq", "value": 1},
        ],
    },
    {
        "id": "anti_yield_trap",
        "number": 15,
        "family": "dividend_cashflow",
        "name": "Haut Rendement Anti-\"Yield Trap\"",
        "description": "Rendement dividende entre 5 % et 9 % · FCF Payout ≤ 70 % · Dette nette / EBITDA ≤ 2,5 · Piotroski ≥ 6 · TCAM CA (3 ans) ≥ 0 %",
        "rationale": "Écarte les rendements optiques à deux chiffres annonciateurs d'une coupe imminente et exige une couverture stricte par le free cash-flow.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": True,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["dividend_yield_pct", "fcf_payout_pct", "net_debt_ebitda", "piotroski_f", "rev_cagr_3y_pct", "score:trap_score"],
        "ranking_weights": [
            {"field": "dividend_yield_pct", "weight": 0.35, "asc": False},
            {"field": "fcf_payout_pct", "weight": 0.35, "asc": True},
            {"field": "piotroski_f", "weight": 0.30, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "dividend_yield_pct", "op": "between", "value": 5, "value_max": 9},
            {"kind": "metric", "field": "fcf_payout_pct", "op": "between", "value": 0, "value_max": 70},
            {"kind": "metric", "field": "net_debt_ebitda", "op": "lte", "value": 2.5},
            {"kind": "metric", "field": "piotroski_f", "op": "gte", "value": 6},
            {"kind": "metric", "field": "rev_cagr_3y_pct", "op": "gte", "value": 0},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "dividend_yield_pct", "op": "between", "value": 4.2, "value_max": 10},
            {"kind": "metric", "field": "fcf_payout_pct", "op": "between", "value": 0, "value_max": 80},
            {"kind": "metric", "field": "net_debt_ebitda", "op": "lte", "value": 3.0},
            {"kind": "metric", "field": "piotroski_f", "op": "gte", "value": 5},
            {"kind": "metric", "field": "rev_cagr_3y_pct", "op": "gte", "value": -2},
        ],
    },
    {
        "id": "future_dividend_aristocrats",
        "number": 16,
        "family": "dividend_cashflow",
        "name": "Futurs Aristocrates du Dividende",
        "description": "Hausse du dividende 5 ans consécutifs · TCAM dividende (5 ans) ≥ 10 % · Payout Ratio ≤ 40 % · ROIC ≥ 12 %",
        "rationale": "Détecte tôt les valeurs de qualité qui accélèrent leurs distributions tout en conservant une réserve de hausse considérable.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": True,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["div_up_5y", "div_cagr_5y_pct", "payout_ratio_pct", "roic_pct", "dividend_yield_pct", "fcf_payout_pct"],
        "ranking_weights": [
            {"field": "div_cagr_5y_pct", "weight": 0.40, "asc": False},
            {"field": "roic_pct", "weight": 0.35, "asc": False},
            {"field": "payout_ratio_pct", "weight": 0.25, "asc": True},
        ],
        "rules": [
            {"kind": "signal", "field": "div_up_5y", "op": "eq", "value": 1},
            {"kind": "metric", "field": "div_cagr_5y_pct", "op": "gte", "value": 10},
            {"kind": "metric", "field": "payout_ratio_pct", "op": "between", "value": 0.01, "value_max": 40},
            {"kind": "metric", "field": "roic_pct", "op": "gte", "value": 12},
        ],
        "relaxed_rules": [
            {"kind": "signal", "field": "div_up_5y", "op": "eq", "value": 1},
            {"kind": "metric", "field": "div_cagr_5y_pct", "op": "gte", "value": 7},
            {"kind": "metric", "field": "payout_ratio_pct", "op": "between", "value": 0.01, "value_max": 50},
            {"kind": "metric", "field": "roic_pct", "op": "gte", "value": 10},
        ],
    },
    {
        "id": "dividend_kings",
        "family": "dividend_cashflow",
        "name": "👑 Dividend Kings (≥ 50 ans)",
        "description": "≥ 50 années consécutives de hausse du dividende · Aucune coupe récente · Classé par Sûreté, Rendement & Croissance",
        "rationale": "L'élite historique des distributeurs de dividendes ayant traversé crises pétrolières, hausses de taux et récessions sans jamais interrompre la progression de leur coupon.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 100000,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": [
            "dividend_yield_pct",
            "div_tier",
            "div_consecutive_growth_years",
            "div_safety_score",
            "div_cagr_5y_pct",
            "fcf_payout_pct",
            "chowder_score",
        ],
        "ranking_weights": [
            {"field": "div_safety_score", "weight": 0.40, "asc": False},
            {"field": "dividend_yield_pct", "weight": 0.35, "asc": False},
            {"field": "div_cagr_5y_pct", "weight": 0.25, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "div_consecutive_growth_years", "op": "gte", "value": 50},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "div_consecutive_growth_years", "op": "gte", "value": 40},
        ],
    },
    {
        "id": "dividend_aristocrats",
        "family": "dividend_cashflow",
        "name": "🏅 Dividend Aristocrats (≥ 25 ans)",
        "description": "≥ 25 années consécutives de hausse du dividende · Sûreté ≥ 55/100 · US & Europe (Air Liquide, L'Oréal, Sanofi, KO, JNJ…)",
        "rationale": "Valeurs de premier rang mondial ayant prouvé leur capacité à faire croître leur dividende sur un quart de siècle.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 100000,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": [
            "dividend_yield_pct",
            "div_tier",
            "div_consecutive_growth_years",
            "div_safety_score",
            "div_cagr_5y_pct",
            "chowder_score",
            "fcf_payout_pct",
        ],
        "ranking_weights": [
            {"field": "div_safety_score", "weight": 0.35, "asc": False},
            {"field": "dividend_yield_pct", "weight": 0.35, "asc": False},
            {"field": "div_cagr_5y_pct", "weight": 0.30, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "div_consecutive_growth_years", "op": "gte", "value": 25},
            {"kind": "metric", "field": "div_safety_score", "op": "gte", "value": 55},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "div_consecutive_growth_years", "op": "gte", "value": 20},
        ],
    },
    {
        "id": "dividend_achievers_growth",
        "family": "dividend_cashflow",
        "name": "📈 Dividendes Croissants (≥ 10 ans)",
        "description": "≥ 10 années consécutives de hausse · TCAM dividende 5A ≥ 5 % · FCF Payout ≤ 75 % · Sûreté ≥ 60/100",
        "rationale": "Combine historique éprouvé de hausse du coupon et rythme de croissance supérieur à l'inflation pour composer le revenu passif.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 100000,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": [
            "dividend_yield_pct",
            "div_consecutive_growth_years",
            "div_cagr_5y_pct",
            "chowder_score",
            "div_safety_score",
            "fcf_payout_pct",
        ],
        "ranking_weights": [
            {"field": "chowder_score", "weight": 0.40, "asc": False},
            {"field": "div_safety_score", "weight": 0.35, "asc": False},
            {"field": "div_cagr_5y_pct", "weight": 0.25, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "div_consecutive_growth_years", "op": "gte", "value": 10},
            {"kind": "metric", "field": "div_cagr_5y_pct", "op": "gte", "value": 5},
            {"kind": "metric", "field": "div_safety_score", "op": "gte", "value": 60},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "div_consecutive_growth_years", "op": "gte", "value": 5},
            {"kind": "metric", "field": "div_cagr_5y_pct", "op": "gte", "value": 3},
            {"kind": "metric", "field": "div_safety_score", "op": "gte", "value": 50},
        ],
    },
    {
        "id": "high_yield_safe",
        "family": "dividend_cashflow",
        "name": "💰 Forts Dividendes Sûrs (≥ 4,5 %)",
        "description": "Rendement dividende entre 4,5 % et 10 % · Score de Sûreté ≥ 60/100 · Inclut Banques, Assurances, Utilities & REITs",
        "rationale": "Maximise le revenu immédiat tout en filtrant les pièges à rendement grâce au Score de Sûreté adapté aux secteurs de rendement.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 100000,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": [
            "dividend_yield_pct",
            "div_safety_score",
            "fcf_payout_pct",
            "payout_ratio_pct",
            "div_payments_per_year",
            "div_consecutive_growth_years",
        ],
        "ranking_weights": [
            {"field": "dividend_yield_pct", "weight": 0.45, "asc": False},
            {"field": "div_safety_score", "weight": 0.40, "asc": False},
            {"field": "piotroski_f", "weight": 0.15, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "dividend_yield_pct", "op": "between", "value": 4.5, "value_max": 10.0},
            {"kind": "metric", "field": "div_safety_score", "op": "gte", "value": 60},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "dividend_yield_pct", "op": "between", "value": 3.5, "value_max": 11.0},
            {"kind": "metric", "field": "div_safety_score", "op": "gte", "value": 50},
        ],
    },
    {
        "id": "total_shareholder_yield",
        "family": "dividend_cashflow",
        "name": "🔄 Rendement Global (Div. + Rachats)",
        "description": "Shareholder Yield ≥ 6 % · Dividende ≥ 2 % · FCF Yield / EV ≥ 6 % · Dette nette / EBITDA ≤ 2,5",
        "rationale": "Capte la rémunération totale de l'actionnaire : coupons versés + rachats nets d'actions financés par un Free Cash-Flow abondant.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": [
            "shareholder_yield_pct",
            "dividend_yield_pct",
            "buyback_yield_pct",
            "fcf_ev_yield_pct",
            "div_safety_score",
            "net_debt_ebitda",
        ],
        "ranking_weights": [
            {"field": "shareholder_yield_pct", "weight": 0.45, "asc": False},
            {"field": "fcf_ev_yield_pct", "weight": 0.30, "asc": False},
            {"field": "div_safety_score", "weight": 0.25, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "shareholder_yield_pct", "op": "gte", "value": 6},
            {"kind": "metric", "field": "dividend_yield_pct", "op": "gte", "value": 2},
            {"kind": "metric", "field": "fcf_ev_yield_pct", "op": "gte", "value": 6},
            {"kind": "metric", "field": "net_debt_ebitda", "op": "lte", "value": 2.5},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "shareholder_yield_pct", "op": "gte", "value": 4.5},
            {"kind": "metric", "field": "dividend_yield_pct", "op": "gte", "value": 1.5},
            {"kind": "metric", "field": "fcf_ev_yield_pct", "op": "gte", "value": 4.5},
            {"kind": "metric", "field": "net_debt_ebitda", "op": "lte", "value": 3.0},
        ],
    },
    # ------------------------------------------------------------------
    # 5. Quant Hybride, Momentum & Situations Spéciales (#17 à #20)
    # ------------------------------------------------------------------
    {
        "id": "trending_value_oshaughnessy",
        "number": 17,
        "family": "quant_momentum",
        "name": "Trending Value (O'Shaughnessy)",
        "description": "Price/Sales ≤ 1,5 · EV/EBITDA ≤ 9 · FCF Yield ≥ 5 % · Performance 6 mois ≥ +10 % · Force relative (RS 12m) top 25 %",
        "rationale": "Antidote classique au value trap : exige que le marché commence déjà à revaloriser le titre avant de prendre position.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": True,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["ps_ratio", "ev_ebitda", "fcf_yield_pct", "change_6m_pct", "rs_12m_pct", "score:oshaughnessy_vc3"],
        "ranking_weights": [
            {"field": "ev_ebitda", "weight": 0.35, "asc": True},
            {"field": "fcf_yield_pct", "weight": 0.30, "asc": False},
            {"field": "rs_12m_pct", "weight": 0.35, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "ps_ratio", "op": "between", "value": 0.01, "value_max": 1.5},
            {"kind": "metric", "field": "ev_ebitda", "op": "between", "value": 0.01, "value_max": 9},
            {"kind": "metric", "field": "fcf_yield_pct", "op": "gte", "value": 5},
            {"kind": "metric", "field": "change_6m_pct", "op": "gte", "value": 10},
            {"kind": "metric", "field": "rs_12m_pct", "op": "gte", "value": 75},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "ps_ratio", "op": "between", "value": 0.01, "value_max": 2.0},
            {"kind": "metric", "field": "ev_ebitda", "op": "between", "value": 0.01, "value_max": 11},
            {"kind": "metric", "field": "fcf_yield_pct", "op": "gte", "value": 3.5},
            {"kind": "metric", "field": "change_6m_pct", "op": "gte", "value": 5},
            {"kind": "metric", "field": "rs_12m_pct", "op": "gte", "value": 65},
        ],
    },
    {
        "id": "canslim_breakout",
        "number": 18,
        "family": "quant_momentum",
        "name": "CAN SLIM Fondamental + Breakout",
        "description": "Croissance BPA trim. (YoY) ≥ 25 % · TCAM BPA (3 ans) ≥ 20 % · ROE ≥ 17 % · Écart plus-haut 52 sem. ≤ 10 % · Cours ≥ MM50 et MM200",
        "rationale": "Transposition systématique de l'approche de William O'Neil combinant accélération bénéficiaire et cassure des sommets annuels.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": True,
        },
        "preset_columns": ["eps_q_yoy_pct", "eps_cagr_3y_pct", "roe_pct", "dist_52w_high_pct", "dist_sma50_pct", "rs_12m_pct"],
        "ranking_weights": [
            {"field": "eps_q_yoy_pct", "weight": 0.35, "asc": False},
            {"field": "eps_cagr_3y_pct", "weight": 0.30, "asc": False},
            {"field": "roe_pct", "weight": 0.20, "asc": False},
            {"field": "dist_52w_high_pct", "weight": 0.15, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "eps_q_yoy_pct", "op": "gte", "value": 25},
            {"kind": "metric", "field": "eps_cagr_3y_pct", "op": "gte", "value": 20},
            {"kind": "metric", "field": "roe_pct", "op": "gte", "value": 17},
            {"kind": "metric", "field": "dist_52w_high_pct", "op": "gte", "value": -10},
            {"kind": "compare", "left": "price", "op": "gte", "right": "sma50"},
            {"kind": "compare", "left": "price", "op": "gte", "right": "sma200"},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "eps_q_yoy_pct", "op": "gte", "value": 18},
            {"kind": "metric", "field": "eps_cagr_3y_pct", "op": "gte", "value": 15},
            {"kind": "metric", "field": "roe_pct", "op": "gte", "value": 14},
            {"kind": "metric", "field": "dist_52w_high_pct", "op": "gte", "value": -15},
            {"kind": "compare", "left": "price", "op": "gte", "right": "sma50"},
            {"kind": "compare", "left": "price", "op": "gte", "right": "sma200"},
        ],
    },
    {
        "id": "turnaround_fallen_angel",
        "number": 19,
        "family": "quant_momentum",
        "name": "Turnaround Contrarian (Ange Déchu)",
        "description": "Repli depuis le plus-haut 52 sem. ≥ 35 % · FCF (TTM) positif · Piotroski F-Score ≥ 6 (et > N-1) · Cours ≥ MM50",
        "rationale": "Chasse les dossiers massacrés en Bourse dont le redressement comptable est déjà visible dans les flux de trésorerie et validé par une stabilisation du prix.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": True,
        },
        "preset_columns": ["dist_52w_high_pct", "piotroski_f", "piotroski_f_prev", "fcf_ttm_m", "dist_sma50_pct", "mos_intrinsic_pct"],
        "ranking_weights": [
            {"field": "piotroski_f_delta", "weight": 0.40, "asc": False},
            {"field": "fcf_yield_pct", "weight": 0.35, "asc": False},
            {"field": "change_1m_pct", "weight": 0.25, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "dist_52w_high_pct", "op": "lte", "value": -35},
            {"kind": "metric", "field": "fcf_ttm_m", "op": "gt", "value": 0},
            {"kind": "metric", "field": "piotroski_f", "op": "gte", "value": 6},
            {"kind": "compare", "left": "piotroski_f", "op": "gt", "right": "piotroski_f_prev"},
            {"kind": "compare", "left": "price", "op": "gte", "right": "sma50"},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "dist_52w_high_pct", "op": "lte", "value": -25},
            {"kind": "metric", "field": "fcf_ttm_m", "op": "gt", "value": 0},
            {"kind": "metric", "field": "piotroski_f", "op": "gte", "value": 5},
            {"kind": "compare", "left": "piotroski_f", "op": "gte", "right": "piotroski_f_prev"},
            {"kind": "compare", "left": "price", "op": "gte", "right": "sma50"},
        ],
    },
    {
        "id": "quant_trifecta",
        "number": 20,
        "family": "quant_momentum",
        "name": "Quant Trifecta (Value + Quality + Momentum)",
        "description": "EV/EBIT ≤ 12 · ROIC ≥ 15 % · Piotroski F-Score ≥ 7 · Dette nette / EBITDA ≤ 1,5 · Cours ≥ MM200 · Beneish M-Score ≤ -1,78",
        "rationale": "Le preset multicritère complet : aligne les trois grands facteurs académiques de surperformance avec un bouclier anti-fraude comptable.",
        "sort_by": "composite_rank_score",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": True,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["ev_ebit", "roic_pct", "piotroski_f", "net_debt_ebitda", "change_6m_pct", "score:beneish_m_score"],
        "ranking_weights": [
            {"field": "ev_ebit", "weight": 0.40, "asc": True},
            {"field": "roic_pct", "weight": 0.40, "asc": False},
            {"field": "change_6m_pct", "weight": 0.20, "asc": False},
        ],
        "rules": [
            {"kind": "metric", "field": "ev_ebit", "op": "between", "value": 0.01, "value_max": 12},
            {"kind": "metric", "field": "roic_pct", "op": "gte", "value": 15},
            {"kind": "metric", "field": "piotroski_f", "op": "gte", "value": 7},
            {"kind": "metric", "field": "net_debt_ebitda", "op": "lte", "value": 1.5},
            {"kind": "compare", "left": "price", "op": "gte", "right": "sma200"},
            {"kind": "score", "field": "beneish_m_score", "op": "lte", "value": -1.78},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "ev_ebit", "op": "between", "value": 0.01, "value_max": 15},
            {"kind": "metric", "field": "roic_pct", "op": "gte", "value": 12},
            {"kind": "metric", "field": "piotroski_f", "op": "gte", "value": 6},
            {"kind": "metric", "field": "net_debt_ebitda", "op": "lte", "value": 2.0},
            {"kind": "compare", "left": "price", "op": "gte", "right": "sma200"},
            {"kind": "score", "field": "beneish_m_score", "op": "lte", "value": -1.78},
        ],
    },
    # ------------------------------------------------------------------
    # 6. Technique & Intrinsèque monClair
    # ------------------------------------------------------------------
    {
        "id": "isopressure_20_50",
        "number": None,
        "family": "clair_technical",
        "name": "IsoPressure 20 > 50",
        "description": "IsoPressure 20 au-dessus d'IsoPressure 50 sur l'unité choisie (Jour, Semaine, Mois ou 3 Mois).",
        "rationale": "Détecte les flux acheteurs dominants via le croisement de pression volume-prix propriétaire IsoPressure.",
        "sort_by": "isopressure_20_50_diff",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["isopressure_p20", "isopressure_p50", "isopressure_20_50_diff", "rsi_14", "supertrend_dir", "change_1m_pct"],
        "ranking_weights": [],
        "rules": [
            {"kind": "compare", "left": "isopressure_p20", "op": "gt", "right": "isopressure_p50"},
        ],
        "relaxed_rules": [
            {"kind": "compare", "left": "isopressure_p20", "op": "gte", "right": "isopressure_p50"},
        ],
    },
    {
        "id": "value_mos",
        "number": None,
        "family": "clair_technical",
        "name": "Value & Marge de sécurité",
        "description": "Décote intrinsèque ≥ 15 %, Piotroski F-Score ≥ 6 et VE/EBITDA ≤ 12.",
        "rationale": "Cible les titres cotant nettement sous leur Valeur Intrinsèque Corrigée (pondération DCF, Buffett, RI, Graham, EPV) avec un bilan solide.",
        "sort_by": "mos_intrinsic_pct",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": 150000,
            "exclude_financials_reits": True,
            "exclude_utilities": False,
            "beneish_guardrail": True,
        },
        "preset_columns": ["mos_intrinsic_pct", "iv_corrected", "price_to_iv", "piotroski_f", "ev_ebitda", "score:uncle_stock_score"],
        "ranking_weights": [
            {"field": "mos_intrinsic_pct", "weight": 0.50, "asc": False},
            {"field": "piotroski_f", "weight": 0.30, "asc": False},
            {"field": "ev_ebitda", "weight": 0.20, "asc": True},
        ],
        "rules": [
            {"kind": "metric", "field": "mos_intrinsic_pct", "op": "gte", "value": 15},
            {"kind": "metric", "field": "piotroski_f", "op": "gte", "value": 6},
            {"kind": "metric", "field": "ev_ebitda", "op": "between", "value": 0.01, "value_max": 12},
        ],
        "relaxed_rules": [
            {"kind": "metric", "field": "mos_intrinsic_pct", "op": "gte", "value": 8},
            {"kind": "metric", "field": "piotroski_f", "op": "gte", "value": 5},
            {"kind": "metric", "field": "ev_ebitda", "op": "between", "value": 0.01, "value_max": 15},
        ],
    },
    {
        "id": "oversold_uptrend",
        "number": None,
        "family": "clair_technical",
        "name": "Rebond sur-vendu (Haussier)",
        "description": "Tendance de fond haussière (Cours > SMA 200) avec repli court terme (RSI 14 ≤ 40).",
        "rationale": "Identifie les respirations techniques saines au sein d'une tendance haussière structurelle de long terme.",
        "sort_by": "rsi_14",
        "sort_dir": "asc",
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["rsi_14", "dist_sma200_pct", "dist_sma50_pct", "isopressure_20_50_diff", "change_1w_pct", "change_1y_pct"],
        "ranking_weights": [],
        "rules": [
            {"kind": "compare", "left": "price", "op": "gt", "right": "sma200"},
            {"kind": "metric", "field": "rsi_14", "op": "lte", "value": 40},
        ],
        "relaxed_rules": [
            {"kind": "compare", "left": "price", "op": "gte", "right": "sma200"},
            {"kind": "metric", "field": "rsi_14", "op": "lte", "value": 45},
        ],
    },
    {
        "id": "breakout_supertrend",
        "number": None,
        "family": "clair_technical",
        "name": "Momentum & Supertrend",
        "description": "Supertrend haussier, alignement Cours > SMA 50 > SMA 200 et tendance ADX ≥ 20.",
        "rationale": "Sélectionne les tendances directionnelles installées confirmées par l'alignement des moyennes mobiles et la force directionnelle ADX.",
        "sort_by": "change_3m_pct",
        "sort_dir": "desc",
        "hygiene": {
            "min_turnover_3m_eur": None,
            "exclude_financials_reits": False,
            "exclude_utilities": False,
            "beneish_guardrail": False,
        },
        "preset_columns": ["supertrend_dir", "adx_14", "dist_sma50_pct", "dist_sma200_pct", "change_3m_pct", "rs_12m_pct"],
        "ranking_weights": [],
        "rules": [
            {"kind": "signal", "field": "supertrend_dir", "op": "eq", "value": 1},
            {"kind": "compare", "left": "price", "op": "gt", "right": "sma50"},
            {"kind": "compare", "left": "sma50", "op": "gt", "right": "sma200"},
            {"kind": "metric", "field": "adx_14", "op": "gte", "value": 20},
        ],
        "relaxed_rules": [
            {"kind": "signal", "field": "supertrend_dir", "op": "eq", "value": 1},
            {"kind": "compare", "left": "price", "op": "gte", "right": "sma50"},
            {"kind": "compare", "left": "sma50", "op": "gte", "right": "sma200"},
            {"kind": "metric", "field": "adx_14", "op": "gte", "value": 16},
        ],
    },
    *PDF_INSTITUTIONAL_PRESETS,
    *UNCLE_STOCK_OTHER_PRESETS,
)

PRESET_BY_ID: dict[str, dict[str, Any]] = {p["id"]: p for p in SCREENER_PRESETS}


def resolve_screener_preset(preset_id: str | None) -> dict[str, Any] | None:
    """Résout un identifiant de preset (avec support des alias `quality_moat` / `garp_growth`)."""
    raw = str(preset_id or "").strip().lower()
    if not raw:
        return None
    canonical_id = PRESET_ID_ALIASES.get(raw, raw)
    return PRESET_BY_ID.get(canonical_id)


# ---------------------------------------------------------------------------
# Clauses SQL des pré-filtres transversaux d'hygiène
# ---------------------------------------------------------------------------

_FINANCIALS_REITS_KEYWORDS: tuple[str, ...] = (
    "financial",
    "finance",
    "services financiers",
    "bank",
    "banque",
    "insur",
    "assurance",
    "real estate",
    "reit",
    "immobilier",
    "fonci",
)

_UTILITIES_KEYWORDS: tuple[str, ...] = (
    "utilities",
    "utility",
    "services aux collectivités",
    "collectivités",
    "regulated electric",
    "regulated gas",
    "regulated water",
)


def build_hygiene_sql_clauses(
    *,
    min_turnover_3m_eur: float | None = None,
    exclude_financials_reits: bool = False,
    exclude_utilities: bool = False,
    beneish_guardrail: bool = False,
) -> tuple[list[str], list[Any]]:
    """Construit les clauses SQL paramétrées pour les 3 pré-filtres d'hygiène."""
    clauses: list[str] = []
    params: list[Any] = []

    if min_turnover_3m_eur is not None and math.isfinite(min_turnover_3m_eur) and min_turnover_3m_eur > 0:
        # `min_turnover_3m_eur` exprimé en EUR dans la fonction interne (ex. 150000.0 pour 150 k€)
        clauses.append("CAST(json_extract(s.metrics_json, '$.avg_turnover_3m_eur') AS REAL) >= ?")
        params.append(float(min_turnover_3m_eur))

    if exclude_financials_reits:
        for kw in _FINANCIALS_REITS_KEYWORDS:
            like = f"%{kw}%"
            clauses.append("(LOWER(COALESCE(s.sector, '')) NOT LIKE ? AND LOWER(COALESCE(s.industry, '')) NOT LIKE ?)")
            params.extend([like, like])

    if exclude_utilities:
        for kw in _UTILITIES_KEYWORDS:
            like = f"%{kw}%"
            clauses.append("(LOWER(COALESCE(s.sector, '')) NOT LIKE ? AND LOWER(COALESCE(s.industry, '')) NOT LIKE ?)")
            params.extend([like, like])

    if beneish_guardrail:
        # En mode garde-fou d'hygiène, tolère NULL si non calculable et écarte les M-Score > -1,78
        beneish_sql = "CAST(json_extract(s.scores_json, '$.beneish_m_score') AS REAL)"
        clauses.append(f"({beneish_sql} IS NULL OR {beneish_sql} <= ?)")
        params.append(-1.78)

    return clauses, params


# ---------------------------------------------------------------------------
# Force Relative 12M (`rs_12m_pct`) & Score de Rang Composite (`composite_rank_score`)
# ---------------------------------------------------------------------------

def compute_universe_rs_12m_map(conn: Any) -> dict[str, float]:
    """Calcule le centile 0–100 de performance 12 mois (`change_1y_pct`) sur l'univers actions local."""
    rows = conn.execute(
        """
        SELECT symbol, change_1y_pct
        FROM finance_screener_snapshots
        WHERE COALESCE(asset_type, 'stock') != 'etf' AND change_1y_pct IS NOT NULL
        ORDER BY change_1y_pct ASC, symbol ASC
        """
    ).fetchall()
    n = len(rows)
    if n == 0:
        return {}
    if n == 1:
        return {str(rows[0]["symbol"]): 100.0}

    # Gestion propre des ex-aequo par rang moyen (centile dans [0..100])
    vals = [float(r["change_1y_pct"]) for r in rows]
    syms = [str(r["symbol"]) for r in rows]
    out: dict[str, float] = {}
    i = 0
    while i < n:
        j = i
        while j + 1 < n and vals[j + 1] == vals[i]:
            j += 1
        avg_idx = (i + j) / 2.0
        pct = round((avg_idx / (n - 1)) * 100.0, 1)
        for k in range(i, j + 1):
            out[syms[k]] = pct
        i = j + 1
    return out


def _extract_item_metric_for_rank(item: dict[str, Any], field: str) -> float | None:
    if field.startswith("score:"):
        sid = field.split(":", 1)[1].strip()
        raw = (item.get("scores") or {}).get(sid)
    else:
        raw = item.get(field)
    if isinstance(raw, bool) or raw is None:
        return None
    try:
        f = float(raw)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def compute_composite_rank_scores(
    items: list[dict[str, Any]],
    ranking_weights: list[dict[str, Any]] | None,
    *,
    scoring_method: str = "percentile",
    sector_neutral: bool = False,
    anti_value_trap_gate: bool = False,
) -> None:
    """Enrichit en place `item['composite_rank_score']` (0–100) selon `ranking_weights` et la normalisation choisie."""
    compute_institutional_composite_scores(
        items,
        ranking_weights,
        scoring_method=scoring_method,
        sector_neutral=sector_neutral,
        anti_value_trap_gate=anti_value_trap_gate,
    )
