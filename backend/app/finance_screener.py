"""Moteur du Screener Boursier intégré (Fondamentaux + Scores + Technique multi-unités).

Architecture évolutive en 2 passes pensée dès la V1 pour accueillir des formules
personnalisées en V2 sans modification de schéma ni d'API :
  - Passe 1 (SQL SQLite WAL < 10 ms) : applique les filtres d'univers, de métriques
    (`kind="metric"`), de comparaisons entre champs (`kind="compare"`) et de signaux
    techniques (`kind="signal"`) sur `finance_screener_snapshots` + `finance_screener_technicals`
    (unités `day`, `week`, `month`, `quarter` = 3 mois, incluant IsoPressure 5/20/50/100/200).
  - Passe 2 (Post-filtre Python extensible) : exécute les évaluateurs enregistrés via
    `register_post_filter_evaluator(...)` (ex. futures règles `kind="formula"` /
    `kind="custom_indicator"`) uniquement sur les candidats survivants de la Passe 1.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
import json
import logging
import math
import threading
import time
from pathlib import Path
from typing import Any, Callable

from .config import Settings
from .finance_geography import (
    EUROZONE_COUNTRIES,
    canonicalize_country,
    normalize_market_zone_filter,
    resolve_market_zone,
)
from .finance_screener_metrics import (
    EXTENDED_METRIC_FIELDS,
    EXTENDED_SCORE_FIELDS,
    METRICS_JSON_KEYS,
    compute_extended_screener_metrics,
    ensure_extended_metrics_backfill_async,
    load_fx_to_eur_map,
)
from .finance_currency import (
    conversion_factor,
    extract_eodhd_reporting_currency,
    major_currency_and_unit_factor,
    scale_bars_prices,
)
from .finance_ratio_guards import (
    dec_to_pct,
    first_not_none,
    resolve_eod_dividend_yield_pct,
    safe_margin_pct,
    safe_positive_denom_ratio,
    sanitize_analyst_upside_pct,
    sanitize_beta,
    sanitize_dividend_yield_pct,
    sanitize_positive_multiple,
)
from .finance_statements import (
    compute_accounting_pe_ttm,
    compute_ttm_flow,
    latest_interim_balance_date,
    latest_interim_value,
)
from .finance_screener_presets import (
    PRESET_ID_ALIASES,
    SCREENER_PRESET_FAMILIES,
    SCREENER_PRESETS,
    build_hygiene_sql_clauses,
    compute_composite_rank_scores,
    compute_universe_rs_12m_map,
    compute_universe_sector_6m_map,
    resolve_screener_preset,
)
from .finance_technicals import (
    SUPPORTED_TIMEFRAMES,
    compute_multi_timeframe_technicals,
    compute_technical_snapshot,
)
from .finance_warehouse import (
    _connect,
    _norm_sym,
    _utc_iso,
    backfill_screener_geography,
    get_instrument_meta,
    get_screener_coverage,
    get_snapshot,
    get_stored_eod_bars,
    get_symbol_indices_map,
    list_warehouse_screener_symbols,
    load_fundamental_series,
    resolve_canonical_symbol,
    resolve_symbol_asset_type,
    seed_screener_from_exchange_catalogs,
    upsert_eod_bars,
    upsert_instrument,
    upsert_screener_snapshots,
    upsert_screener_technicals,
    warehouse_db_path,
)

_logger = logging.getLogger("uvicorn.error")

TIMEFRAME_LABELS: dict[str, str] = {
    "day": "Jour",
    "week": "Semaine",
    "month": "Mois",
    "quarter": "3 Mois",
}

# Colonnes techniques stockées par unité dans `finance_screener_technicals`
_TF_TECH_COLUMNS: frozenset[str] = frozenset(
    {
        "rel_volume_20d",
        "sma20",
        "sma50",
        "sma200",
        "ema20",
        "ema50",
        "dist_sma50_pct",
        "dist_sma200_pct",
        "rsi_14",
        "macd_line",
        "macd_signal",
        "macd_hist",
        "macd_cross",
        "sma_golden_cross",
        "boll_pct_b",
        "boll_width_pct",
        "adx_14",
        "stoch_k",
        "mfi_14",
        "atr_pct",
        "roc_12",
        "supertrend_dir",
        "isopressure_raw",
        "isopressure_p5",
        "isopressure_p20",
        "isopressure_p50",
        "isopressure_p100",
        "isopressure_p200",
        "isopressure_20_50_diff",
        "isopressure_20_50_dir",
        "isopressure_20_50_cross",
        "isopressure_5_20_cross",
        "rsi_div",
        "macd_div",
        "stoch_div",
        "cci_div",
        "mfi_div",
        "obv_div",
        "isopressure_div",
        "div_bull_count",
        "div_bear_count",
    }
)

_DIV_SIGNAL_OPTIONS: tuple[dict[str, Any], ...] = (
    {"value": 2, "label": "Divergence positive régulière (Retournement ↑)"},
    {"value": 1, "label": "Divergence positive cachée (Continuation ↑)"},
    {"value": -1, "label": "Divergence négative cachée (Continuation ↓)"},
    {"value": -2, "label": "Divergence négative régulière (Retournement ↓)"},
)

_DIV_BACKFILL_LOCK = threading.Lock()
_DIV_BACKFILL_RUNNING_PATHS: set[str] = set()

# Sous-ensemble présent aussi directement sur `finance_screener_snapshots` (repli mode `day`)
_SNAPSHOT_FALLBACK_TECH_COLUMNS: frozenset[str] = frozenset(
    {
        "rel_volume_20d",
        "sma20",
        "sma50",
        "sma200",
        "ema20",
        "ema50",
        "dist_sma50_pct",
        "dist_sma200_pct",
        "rsi_14",
        "macd_line",
        "macd_signal",
        "macd_hist",
        "macd_cross",
        "sma_golden_cross",
        "boll_pct_b",
        "boll_width_pct",
        "adx_14",
        "stoch_k",
        "atr_pct",
        "roc_12",
        "supertrend_dir",
    }
)

# ---------------------------------------------------------------------------
# Registre extensible Passe 2 (point d'ancrage V2 pour formules personnalisées)
# ---------------------------------------------------------------------------

PostFilterEvaluator = Callable[[Path, list[dict[str, Any]], dict[str, Any]], list[dict[str, Any]]]
_POST_FILTER_EVALUATORS: dict[str, PostFilterEvaluator] = {}


def register_post_filter_evaluator(kind: str, evaluator: PostFilterEvaluator) -> None:
    """Enregistre un évaluateur de post-filtre Passe 2 (ex. `formula`, `custom_indicator`)."""
    clean_kind = str(kind or "").strip().lower()
    if clean_kind:
        _POST_FILTER_EVALUATORS[clean_kind] = evaluator


def list_registered_post_filter_kinds() -> list[str]:
    """Retourne les types de règles Passe 2 actuellement enregistrés."""
    return sorted(_POST_FILTER_EVALUATORS.keys())


# ---------------------------------------------------------------------------
# Catalogue canonique des champs filtrables & triables (Whitelist SQL stricte)
# ---------------------------------------------------------------------------

SCREENER_FIELDS: tuple[dict[str, Any], ...] = (
    # Performance & Prix
    {"key": "price", "label": "Cours", "category": "performance", "type": "number", "unit": "currency", "comparable": True, "compare_group": "price", "description": "Dernier cours de clôture EOD"},
    {"key": "market_cap", "label": "Capitalisation (M)", "category": "valuation", "type": "number", "unit": "millions", "scale": 1e6, "description": "Capitalisation boursière exprimée en millions"},
    {"key": "change_1d_pct", "label": "Variation 1J (%)", "category": "performance", "type": "number", "unit": "pct", "description": "Variation journalière (%)"},
    {"key": "change_1w_pct", "label": "Variation 1 Sem. (%)", "category": "performance", "type": "number", "unit": "pct", "description": "Variation sur 1 semaine (%)"},
    {"key": "change_1m_pct", "label": "Variation 1 Mois (%)", "category": "performance", "type": "number", "unit": "pct", "description": "Variation sur 1 mois (%)"},
    {"key": "change_3m_pct", "label": "Variation 3 Mois (%)", "category": "performance", "type": "number", "unit": "pct", "description": "Variation sur 3 mois (%)"},
    {"key": "change_ytd_pct", "label": "Variation YTD (%)", "category": "performance", "type": "number", "unit": "pct", "description": "Variation depuis le 1er janvier (%)"},
    {"key": "change_1y_pct", "label": "Variation 1 An (%)", "category": "performance", "type": "number", "unit": "pct", "description": "Variation sur 1 an (%)"},
    {"key": "change_3y_pct", "label": "Performance 3 Ans (%)", "category": "performance", "type": "number", "unit": "pct", "description": "Performance cumulée sur 3 ans (%)"},
    {"key": "change_5y_pct", "label": "Performance 5 Ans (%)", "category": "performance", "type": "number", "unit": "pct", "description": "Performance cumulée sur 5 ans (%)"},
    {"key": "change_10y_pct", "label": "Performance 10 Ans (%)", "category": "performance", "type": "number", "unit": "pct", "description": "Performance cumulée sur 10 ans (%)"},
    {"key": "change_20y_pct", "label": "Performance 20 Ans (%)", "category": "performance", "type": "number", "unit": "pct", "description": "Performance cumulée sur 20 ans (%)"},
    {"key": "cagr_5y_pct", "label": "CAGR 5 Ans (%/an)", "category": "performance", "type": "number", "unit": "pct", "description": "Rendement annualisé composé sur 5 ans (%/an)"},
    {"key": "cagr_10y_pct", "label": "CAGR 10 Ans (%/an)", "category": "performance", "type": "number", "unit": "pct", "description": "Rendement annualisé composé sur 10 ans (%/an)"},
    {"key": "volatility_5y_pct", "label": "Volatilité 5 Ans (%)", "category": "performance", "type": "number", "unit": "pct", "description": "Volatilité annualisée sur 5 ans (%)"},
    {"key": "max_drawdown_5y_pct", "label": "Max Drawdown 5 Ans (%)", "category": "performance", "type": "number", "unit": "pct", "description": "Pire baisse pic-à-creux observée sur 5 ans (%)"},
    {"key": "sharpe_5y", "label": "Ratio de Sharpe 5 Ans", "category": "performance", "type": "number", "unit": "x", "description": "Rendement excédentaire annualisé divisé par la volatilité sur 5 ans"},
    {"key": "sortino_5y", "label": "Ratio de Sortino 5 Ans", "category": "performance", "type": "number", "unit": "x", "description": "Rendement excédentaire annualisé divisé par la volatilité baissière sur 5 ans"},
    {"key": "dist_52w_high_pct", "label": "Écart Plus-Haut 52S (%)", "category": "performance", "type": "number", "unit": "pct", "description": "Distance en % par rapport au plus haut 52 semaines"},
    {"key": "dist_52w_low_pct", "label": "Écart Plus-Bas 52S (%)", "category": "performance", "type": "number", "unit": "pct", "description": "Distance en % par rapport au plus bas 52 semaines"},
    {"key": "rel_volume_20d", "label": "Volume relatif (×20)", "category": "technical", "type": "number", "unit": "ratio", "supports_timeframe": True, "description": "Dernier volume / moyenne des 20 dernières barres"},
    # Valorisation
    {"key": "pe_ttm", "label": "PER (TTM)", "category": "valuation", "type": "number", "unit": "ratio", "description": "Ratio Cours / Bénéfice glissant 12 mois"},
    {"key": "pe_forward", "label": "PER Forward", "category": "valuation", "type": "number", "unit": "ratio", "description": "PER estimé sur les bénéfices futurs"},
    {"key": "peg_ratio", "label": "Ratio PEG", "category": "valuation", "type": "number", "unit": "ratio", "description": "PER rapporté à la croissance attendue"},
    {"key": "ev_ebitda", "label": "VE / EBITDA", "category": "valuation", "type": "number", "unit": "ratio", "description": "Valeur d'entreprise sur EBITDA"},
    {"key": "pb_ratio", "label": "Price / Book (P/B)", "category": "valuation", "type": "number", "unit": "ratio", "description": "Cours rapporté aux capitaux propres"},
    {"key": "fcf_yield_pct", "label": "FCF Yield (%)", "category": "valuation", "type": "number", "unit": "pct", "description": "Free Cash-Flow / Capitalisation boursière (%)"},
    {"key": "dividend_yield_pct", "label": "Rendement dividende (%)", "category": "valuation", "type": "number", "unit": "pct", "description": "Rendement annuel du dividende (%)"},
    {"key": "analyst_upside_pct", "label": "Potentiel analystes (%)", "category": "valuation", "type": "number", "unit": "pct", "description": "Écart entre l'objectif moyen analystes et le cours"},
    # Qualité, Rentabilité, Bilan & Croissance
    {"key": "roic_pct", "label": "ROIC (%)", "category": "quality", "type": "number", "unit": "pct", "description": "Rentabilité du capital investi (%)"},
    {"key": "roe_pct", "label": "ROE (%)", "category": "quality", "type": "number", "unit": "pct", "description": "Rentabilité des capitaux propres (%)"},
    {"key": "op_margin_pct", "label": "Marge opérationnelle (%)", "category": "quality", "type": "number", "unit": "pct", "description": "Résultat opérationnel / Chiffre d'affaires (%)"},
    {"key": "net_margin_pct", "label": "Marge nette (%)", "category": "quality", "type": "number", "unit": "pct", "description": "Résultat net / Chiffre d'affaires (%)"},
    {"key": "net_debt_ebitda", "label": "Dette nette / EBITDA", "category": "quality", "type": "number", "unit": "ratio", "description": "Levier financier (plus bas = bilan plus sain)"},
    {"key": "debt_to_equity_pct", "label": "Dette / Fonds propres (%)", "category": "quality", "type": "number", "unit": "pct", "description": "Ratio d'endettement sur capitaux propres (%)"},
    {"key": "current_ratio", "label": "Liquidité générale", "category": "quality", "type": "number", "unit": "ratio", "description": "Actif courant / Passif courant"},
    {"key": "rev_cagr_3y_pct", "label": "Croissance CA 3A (%/an)", "category": "quality", "type": "number", "unit": "pct", "description": "CAGR annuel du chiffre d'affaires sur 3 exercices"},
    {"key": "eps_cagr_3y_pct", "label": "Croissance BPA 3A (%/an)", "category": "quality", "type": "number", "unit": "pct", "description": "CAGR annuel du bénéfice par action sur 3 exercices"},
    {"key": "beta", "label": "Bêta", "category": "quality", "type": "number", "unit": "ratio", "description": "Sensibilité historique au marché"},
    # Scores & Valorisation intrinsèque
    {"key": "ih_score", "label": "IH Score (/9)", "category": "scores", "subgroup": "Scores Fondamentaux", "type": "number", "unit": "score9", "description": "Score qualité fondamental IH sur 9"},
    {"key": "piotroski_f", "label": "Piotroski F-Score (/9)", "category": "scores", "subgroup": "Scores Fondamentaux", "type": "number", "unit": "score9", "comparable": True, "compare_group": "piotroski", "description": "Score de solidité financière Piotroski sur 9"},
    {"key": "altman_z", "label": "Altman Z-Score", "category": "scores", "subgroup": "Scores Fondamentaux", "type": "number", "unit": "ratio", "description": "Indicateur de solvabilité (> 3 = zone sûre)"},
    {"key": "mos_intrinsic_pct", "label": "Marge de Sécurité (%)", "category": "scores", "subgroup": "Valeurs Intrinsèques", "type": "number", "unit": "pct", "description": "Décote / surcote vs valeur intrinsèque pondérée (%)"},
    # Indicateurs techniques & IsoPressure (multi-unités : Jour / Semaine / Mois / 3 Mois)
    {"key": "sma20", "label": "SMA 20", "category": "technical", "type": "number", "unit": "currency", "comparable": True, "compare_group": "price", "supports_timeframe": True, "description": "Moyenne mobile simple 20 périodes"},
    {"key": "sma50", "label": "SMA 50", "category": "technical", "type": "number", "unit": "currency", "comparable": True, "compare_group": "price", "supports_timeframe": True, "description": "Moyenne mobile simple 50 périodes"},
    {"key": "sma200", "label": "SMA 200", "category": "technical", "type": "number", "unit": "currency", "comparable": True, "compare_group": "price", "supports_timeframe": True, "description": "Moyenne mobile simple 200 périodes"},
    {"key": "ema20", "label": "EMA 20", "category": "technical", "type": "number", "unit": "currency", "comparable": True, "compare_group": "price", "supports_timeframe": True, "description": "Moyenne mobile exponentielle 20 périodes"},
    {"key": "ema50", "label": "EMA 50", "category": "technical", "type": "number", "unit": "currency", "comparable": True, "compare_group": "price", "supports_timeframe": True, "description": "Moyenne mobile exponentielle 50 périodes"},
    {"key": "dist_sma50_pct", "label": "Écart SMA 50 (%)", "category": "technical", "type": "number", "unit": "pct", "supports_timeframe": True, "description": "Position du cours par rapport à la SMA 50 (%)"},
    {"key": "dist_sma200_pct", "label": "Écart SMA 200 (%)", "category": "technical", "type": "number", "unit": "pct", "supports_timeframe": True, "description": "Position du cours par rapport à la SMA 200 (%)"},
    {"key": "rsi_14", "label": "RSI (14)", "category": "technical", "type": "number", "unit": "index", "supports_timeframe": True, "description": "Relative Strength Index (< 30 survente, > 70 surachat)"},
    {"key": "macd_hist", "label": "MACD Histogramme", "category": "technical", "type": "number", "unit": "ratio", "supports_timeframe": True, "description": "Écart MACD − Signal (> 0 momentum haussier)"},
    {"key": "macd_cross", "label": "Croisement MACD (3 barres)", "category": "technical", "type": "signal", "supports_timeframe": True, "options": [{"value": 1, "label": "Croisement haussier récent"}, {"value": -1, "label": "Croisement baissier récent"}], "description": "Signal de croisement MACD/Signal sur les 3 dernières barres"},
    {"key": "sma_golden_cross", "label": "Tendance SMA 50/200", "category": "technical", "type": "signal", "supports_timeframe": True, "options": [{"value": 2, "label": "Golden Cross récent (≤ 5 barres)"}, {"value": 1, "label": "SMA 50 > SMA 200 (Haussier)"}, {"value": -1, "label": "SMA 50 < SMA 200 (Baissier)"}, {"value": -2, "label": "Death Cross récent (≤ 5 barres)"}], "description": "Position et croisement récent SMA 50 vs SMA 200"},
    {"key": "boll_pct_b", "label": "Bollinger %B (%)", "category": "technical", "type": "number", "unit": "pct", "supports_timeframe": True, "description": "Position dans les bandes (0% = bande basse, 100% = bande haute)"},
    {"key": "boll_width_pct", "label": "Largeur Bollinger (%)", "category": "technical", "type": "number", "unit": "pct", "supports_timeframe": True, "description": "Écart relatif des bandes (squeeze si faible)"},
    {"key": "adx_14", "label": "ADX (14)", "category": "technical", "type": "number", "unit": "index", "supports_timeframe": True, "description": "Force de la tendance (> 25 tendance marquée)"},
    {"key": "stoch_k", "label": "Stochastique %K", "category": "technical", "type": "number", "unit": "index", "supports_timeframe": True, "description": "Oscillateur stochastique 14 périodes (0–100)"},
    {"key": "mfi_14", "label": "Money Flow Index (14)", "category": "technical", "type": "number", "unit": "index", "supports_timeframe": True, "description": "RSI pondéré par les volumes (< 20 survente flux, > 80 surachat flux)"},
    {"key": "atr_pct", "label": "Volatilité ATR (%)", "category": "technical", "type": "number", "unit": "pct", "supports_timeframe": True, "description": "ATR(14) rapporté au cours (%)"},
    {"key": "roc_12", "label": "ROC 12 (%)", "category": "technical", "type": "number", "unit": "pct", "supports_timeframe": True, "description": "Momentum Rate of Change sur 12 périodes"},
    {"key": "supertrend_dir", "label": "Supertrend (10, 3)", "category": "technical", "type": "signal", "supports_timeframe": True, "options": [{"value": 1, "label": "Haussier (+1)"}, {"value": -1, "label": "Baissier (-1)"}], "description": "Direction courante du Supertrend"},
    # Divergences Multi-Oscillateurs (multi-unités : Jour / Semaine / Mois / 3 Mois)
    {"key": "rsi_div", "label": "Divergence RSI (14)", "category": "technical", "subgroup": "Divergences Multi-Oscillateurs", "type": "signal", "supports_timeframe": True, "options": list(_DIV_SIGNAL_OPTIONS), "description": "Divergence confirmée (≤ 5 barres) entre le cours et le RSI 14 (+2 pos. régulière, +1 pos. cachée, -1 nég. cachée, -2 nég. régulière)"},
    {"key": "macd_div", "label": "Divergence MACD", "category": "technical", "subgroup": "Divergences Multi-Oscillateurs", "type": "signal", "supports_timeframe": True, "options": list(_DIV_SIGNAL_OPTIONS), "description": "Divergence confirmée (≤ 5 barres) entre le cours et l'histogramme MACD (12, 26, 9)"},
    {"key": "stoch_div", "label": "Divergence Stochastique %K", "category": "technical", "subgroup": "Divergences Multi-Oscillateurs", "type": "signal", "supports_timeframe": True, "options": list(_DIV_SIGNAL_OPTIONS), "description": "Divergence confirmée (≤ 5 barres) entre le cours et le Stochastique %K (14, 3)"},
    {"key": "cci_div", "label": "Divergence CCI (20)", "category": "technical", "subgroup": "Divergences Multi-Oscillateurs", "type": "signal", "supports_timeframe": True, "options": list(_DIV_SIGNAL_OPTIONS), "description": "Divergence confirmée (≤ 5 barres) entre le cours et le CCI 20"},
    {"key": "mfi_div", "label": "Divergence Flux MFI (14)", "category": "technical", "subgroup": "Divergences Multi-Oscillateurs", "type": "signal", "supports_timeframe": True, "options": list(_DIV_SIGNAL_OPTIONS), "description": "Divergence confirmée (≤ 5 barres) entre le cours et le Money Flow Index 14"},
    {"key": "obv_div", "label": "Divergence Volumes OBV", "category": "technical", "subgroup": "Divergences Multi-Oscillateurs", "type": "signal", "supports_timeframe": True, "options": list(_DIV_SIGNAL_OPTIONS), "description": "Divergence confirmée (≤ 5 barres) entre le cours et l'On-Balance Volume (accumulation / distribution)"},
    {"key": "isopressure_div", "label": "Divergence IsoPressure 20", "category": "technical", "subgroup": "Divergences Multi-Oscillateurs", "type": "signal", "supports_timeframe": True, "options": list(_DIV_SIGNAL_OPTIONS), "description": "Divergence confirmée (≤ 5 barres) entre le cours et la courbe IsoPressure 20"},
    {"key": "div_bull_count", "label": "Confluence Divergences Positives", "category": "technical", "subgroup": "Divergences Multi-Oscillateurs", "type": "number", "unit": "index", "supports_timeframe": True, "description": "Nombre d'oscillateurs (0 à 7) en divergence positive régulière simultanée (≥ 2 = forte confluence haussière)"},
    {"key": "div_bear_count", "label": "Confluence Divergences Négatives", "category": "technical", "subgroup": "Divergences Multi-Oscillateurs", "type": "number", "unit": "index", "supports_timeframe": True, "description": "Nombre d'oscillateurs (0 à 7) en divergence négative régulière simultanée (≥ 2 = forte confluence baissière)"},
    # IsoPressure
    {"key": "isopressure_raw", "label": "IsoPressure Brute", "category": "technical", "type": "number", "unit": "index", "comparable": True, "compare_group": "isopressure", "supports_timeframe": True, "description": "Pression IsoPressure brute avant lissage"},
    {"key": "isopressure_p5", "label": "IsoPressure 5", "category": "technical", "type": "number", "unit": "index", "comparable": True, "compare_group": "isopressure", "supports_timeframe": True, "description": "Courbe IsoPressure lissée 5 périodes"},
    {"key": "isopressure_p20", "label": "IsoPressure 20", "category": "technical", "type": "number", "unit": "index", "comparable": True, "compare_group": "isopressure", "supports_timeframe": True, "description": "Courbe IsoPressure lissée 20 périodes"},
    {"key": "isopressure_p50", "label": "IsoPressure 50", "category": "technical", "type": "number", "unit": "index", "comparable": True, "compare_group": "isopressure", "supports_timeframe": True, "description": "Courbe IsoPressure lissée 50 périodes"},
    {"key": "isopressure_p100", "label": "IsoPressure 100", "category": "technical", "type": "number", "unit": "index", "comparable": True, "compare_group": "isopressure", "supports_timeframe": True, "description": "Courbe IsoPressure lissée 100 périodes"},
    {"key": "isopressure_p200", "label": "IsoPressure 200", "category": "technical", "type": "number", "unit": "index", "comparable": True, "compare_group": "isopressure", "supports_timeframe": True, "description": "Courbe IsoPressure lissée 200 périodes"},
    {"key": "isopressure_20_50_diff", "label": "IsoPressure (20 − 50)", "category": "technical", "type": "number", "unit": "index", "supports_timeframe": True, "description": "Écart IsoPressure 20 moins IsoPressure 50 (> 0 haussier)"},
    {"key": "isopressure_20_50_dir", "label": "IsoPressure 20 vs 50", "category": "technical", "type": "signal", "supports_timeframe": True, "options": [{"value": 1, "label": "IsoPressure 20 > 50 (Haussier)"}, {"value": -1, "label": "IsoPressure 20 < 50 (Baissier)"}], "description": "Position relative d'IsoPressure 20 par rapport à IsoPressure 50"},
    {"key": "isopressure_20_50_cross", "label": "Croisement IsoPressure 20/50", "category": "technical", "type": "signal", "supports_timeframe": True, "options": [{"value": 1, "label": "Croisement haussier 20 > 50 (≤ 3 barres)"}, {"value": -1, "label": "Croisement baissier 20 < 50 (≤ 3 barres)"}], "description": "Croisement récent entre IsoPressure 20 et IsoPressure 50"},
    {"key": "isopressure_5_20_cross", "label": "Croisement IsoPressure 5/20", "category": "technical", "type": "signal", "supports_timeframe": True, "options": [{"value": 1, "label": "Croisement haussier 5 > 20 (≤ 3 barres)"}, {"value": -1, "label": "Croisement baissier 5 < 20 (≤ 3 barres)"}], "description": "Croisement récent entre IsoPressure 5 et IsoPressure 20"},
    *EXTENDED_METRIC_FIELDS,
    *EXTENDED_SCORE_FIELDS,
)

_FIELD_BY_KEY: dict[str, dict[str, Any]] = {f["key"]: f for f in SCREENER_FIELDS}
UNCLE_STOCK_SCORE_IDS: frozenset[str] = frozenset(
    {
        "is_undervalued",
        "trap_score",
        "uncle_stock_score",
        "quality_score",
        "value_score",
        "yield_score",
        "balance_score",
        "balance_value_score",
        "financial_health_score",
        "growth_rate",
        "predictability_score",
        "piotroski_f_score",
        "mohanram_g_score",
        "montier_c_score",
        "levermann_score",
        "company_score",
        "oshaughnessy_vc3",
        "greenblatt_score",
        "pim_van_vliet_score",
        "erp5_score",
        "slater_score",
        "altman_z_score",
        "ohlson_o_score",
        "beneish_m_score",
        "dechow_f_score",
        "esg_score",
        "environment_score",
        "social_score",
        "governance_score",
    }
)
_SORTABLE_COLUMNS: frozenset[str] = frozenset(
    {
        "symbol",
        "asset_type",
        "name",
        "exchange",
        "country",
        "market_zone",
        "currency",
        "sector",
        "cap_category",
        "bars_date",
        "has_fundamentals",
        *_FIELD_BY_KEY.keys(),
    }
)
_COMPARABLE_COLUMNS: frozenset[str] = frozenset(
    f["key"] for f in SCREENER_FIELDS if f.get("comparable")
)

# Lignes « catalogue » sans cours ni fondamentaux (à compléter titre par titre)
_MISSING_DATA_SQL = "(s.price IS NULL AND s.bars_count = 0 AND s.has_fundamentals = 0)"

_ALLOWED_METRIC_OPS: dict[str, str] = {
    "gt": ">",
    "gte": ">=",
    "lt": "<",
    "lte": "<=",
    "eq": "=",
    "neq": "!=",
}


# ---------------------------------------------------------------------------
# Helpers d'extraction numérique & construction des snapshots
# ---------------------------------------------------------------------------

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


def _pct_norm(val: Any) -> float | None:
    v = _num(val)
    if v is None:
        return None
    return round(v * 100.0, 2) if abs(v) <= 2.5 else round(v, 2)


def _last_non_null(values: list[Any] | None) -> float | None:
    if not values:
        return None
    for v in reversed(values):
        n = _num(v)
        if n is not None:
            return n
    return None


def _find_table_latest(rows: list[dict[str, Any]] | None, key: str) -> float | None:
    for r in rows or []:
        if r.get("key") == key:
            return _last_non_null(r.get("values"))
    return None


def _cagr_from_series(date_map: dict[str, float | None] | None, years: int = 3) -> float | None:
    if not date_map:
        return None
    pts = [
        _num(date_map[d])
        for d in sorted(date_map.keys())
        if _num(date_map[d]) is not None
    ]
    valid = [v for v in pts if v is not None]
    if len(valid) < 2:
        return None
    step = min(years, len(valid) - 1)
    v0, v1 = valid[-1 - step], valid[-1]
    if v0 <= 0 or v1 <= 0 or step <= 0:
        return None
    return round(((v1 / v0) ** (1.0 / step) - 1.0) * 100.0, 2)


def _format_indices_csv(indices: list[str] | None) -> str:
    clean = sorted({_norm_sym(c) for c in (indices or []) if _norm_sym(c)})
    return f",{','.join(clean)}," if clean else ""


def _extract_scores_compact(uncle_stock_scores: dict[str, Any] | None) -> dict[str, float]:
    out: dict[str, float] = {}
    for item in (uncle_stock_scores or {}).get("items") or []:
        if not item.get("available"):
            continue
        sid = str(item.get("id") or "").strip()
        val = _num((item.get("verified") or {}).get("final_score"))
        if sid and val is not None:
            out[sid] = round(val, 2)
    return out


def _normalize_timeframe(tf: Any, default: str = "day") -> str:
    clean = str(tf or "").strip().lower()
    if clean in ("3m", "3month", "3months", "3_months", "trimestre"):
        return "quarter"
    if clean in SUPPORTED_TIMEFRAMES:
        return clean
    if not clean:
        return default
    raise ValueError(f"Unité temporelle invalide : {tf!r} (attendu : day, week, month ou quarter).")


def _build_mtf_rows(symbol: str, bars: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    if not symbol or not bars:
        return []
    mtf = compute_multi_timeframe_technicals(bars)
    now_iso = _utc_iso()
    return [
        {**payload, "symbol": symbol, "timeframe": tf, "computed_at": now_iso}
        for tf, payload in mtf.items()
    ]


def _extract_series_from_statement_period(period_obj: Any) -> tuple[dict[str, dict[str, float | None]], list[str]]:
    if not isinstance(period_obj, dict):
        return {}, []
    raw_dates = [str(d) for d in (period_obj.get("dates") or []) if d]
    if not raw_dates:
        return {}, []
    out: dict[str, dict[str, float | None]] = {}
    for sec in ("income", "balance", "cashflow"):
        for row in period_obj.get(sec) or []:
            key = str(row.get("key") or "").strip()
            vals = row.get("values") or []
            if not key or not isinstance(vals, list):
                continue
            out[key] = {
                raw_dates[i]: _num(vals[i])
                for i in range(min(len(raw_dates), len(vals)))
            }
    return out, raw_dates


def build_screener_snapshot_from_dossier(
    dossier: dict[str, Any],
    bars: list[dict[str, Any]] | None,
    *,
    meta: dict[str, Any] | None = None,
    indices_list: list[str] | None = None,
    ann_series: dict[str, Any] | None = None,
    ann_dates: list[str] | None = None,
    qtr_series: dict[str, Any] | None = None,
    qtr_dates: list[str] | None = None,
    eod_fund: dict[str, Any] | None = None,
    yahoo_sum: dict[str, Any] | None = None,
    dividends_list: list[dict[str, Any]] | None = None,
    fx_map: dict[str, float] | None = None,
) -> dict[str, Any]:
    """Construit une ligne complète `finance_screener_snapshots` à partir d'un dossier calculé."""
    canonical = _norm_sym(str(dossier.get("symbol") or ""))
    hdr = dossier.get("header") or {}
    cap = dossier.get("capital_valuation") or {}
    ann = dossier.get("annual_tables") or {}
    stk = dossier.get("stakeholders") or {}
    intr = dossier.get("intrinsic_valuation") or {}
    us_scores = dossier.get("uncle_stock_scores") or {}

    from .finance_eufund_bulk import compute_long_term_perf_and_risk

    tech = compute_technical_snapshot(bars or [], interval="day")
    lt_perf = compute_long_term_perf_and_risk(bars or [])
    price = _num(cap.get("price")) or tech["price"]
    market_cap = _num(cap.get("market_cap")) or _num(hdr.get("market_cap"))
    currency_val = str(dossier.get("currency") or (meta or {}).get("currency") or "")
    rep_cur_val = (
        extract_eodhd_reporting_currency(eod_fund, fallback=str(dossier.get("reporting_currency") or ""))
        or major_currency_and_unit_factor(currency_val)[0]
        or currency_val
    )
    mc_factor_d = conversion_factor(currency_val, rep_cur_val, from_is_per_share_price=False, fx_map=fx_map)
    mcap_rep_val = (
        market_cap * mc_factor_d
        if (market_cap is not None and mc_factor_d is not None)
        else None
    )

    latest_fcf = _find_table_latest(ann.get("distribution"), "fcf")
    fcf_yield_pct = (
        round((latest_fcf / mcap_rep_val) * 100.0, 2)
        if (latest_fcf is not None and mcap_rep_val and mcap_rep_val > 0)
        else None
    )

    rev_row = next((r for r in (ann.get("summary") or []) if r.get("key") in ("rev", "revenue")), None)
    eps_row = next((r for r in (ann.get("summary") or []) if r.get("key") in ("eps", "diluted_eps")), None)

    def _cagr_list(vals: list[Any] | None, years: int = 3) -> float | None:
        pts = [n for n in (_num(v) for v in (vals or [])) if n is not None]
        if len(pts) < 2:
            return None
        step = min(years, len(pts) - 1)
        v0, v1 = pts[-1 - step], pts[-1]
        if v0 <= 0 or v1 <= 0 or step <= 0:
            return None
        return round(((v1 / v0) ** (1.0 / step) - 1.0) * 100.0, 2)

    rev_cagr_3y = _cagr_list((rev_row or {}).get("values"), 3)
    eps_cagr_3y = _cagr_list((eps_row or {}).get("values"), 3)

    target_price = _num((stk.get("analysts") or {}).get("target_price")) or _num(cap.get("target_price"))
    analyst_upside = sanitize_analyst_upside_pct(target_price, price)

    intr_sum = intr.get("summary") or {}
    mos_pct = _num((intr_sum.get("corrected") or {}).get("margin_of_safety_pct"))
    if mos_pct is None:
        mos_pct = _num(intr_sum.get("margin_of_safety_corrected_pct"))
    if mos_pct is None:
        mos_pct = _num(intr_sum.get("margin_of_safety_pct"))

    roic_val = _find_table_latest(ann.get("profitability"), "roic")
    roe_val = _num(cap.get("roe_ttm"))
    if roe_val is None:
        roe_val = _find_table_latest(ann.get("profitability"), "roe")
    op_margin = _num(cap.get("op_margin_ttm"))
    if op_margin is None:
        op_margin = _find_table_latest(ann.get("profitability"), "op_m")
    net_margin = _num(cap.get("net_margin_ttm"))
    if net_margin is None:
        net_margin = _find_table_latest(ann.get("profitability"), "net_m")

    raw_div_y = first_not_none(_num(cap.get("dividend_yield_pct")), _num(hdr.get("dividend_yield_pct")))
    div_yield_pct = sanitize_dividend_yield_pct(raw_div_y, already_pct=True)
    pio_latest = _round_opt(_num((ann.get("piotroski") or {}).get("latest_score")), 0)
    currency_val = str(dossier.get("currency") or (meta or {}).get("currency") or "")

    stmts_obj = dossier.get("statements") or {}
    eff_ann_series = ann_series
    eff_ann_dates = ann_dates
    if not eff_ann_series:
        eff_ann_series, eff_ann_dates = _extract_series_from_statement_period(stmts_obj.get("annual"))
    elif not eff_ann_dates:
        eff_ann_dates = sorted({d for m in eff_ann_series.values() if isinstance(m, dict) for d in m.keys()})

    eff_qtr_series = qtr_series
    eff_qtr_dates = qtr_dates
    if not eff_qtr_series:
        eff_qtr_series, eff_qtr_dates = _extract_series_from_statement_period(stmts_obj.get("quarterly"))
    elif not eff_qtr_dates:
        eff_qtr_dates = sorted({d for m in eff_qtr_series.values() if isinstance(m, dict) for d in m.keys()})

    eff_eod_fund = eod_fund
    if eff_eod_fund is None and cap:
        rg_pct = _num(cap.get("rev_growth_q_yoy"))
        eg_pct = _num(cap.get("eps_growth_q_yoy"))
        eff_eod_fund = {
            "Highlights": {
                "QuarterlyRevenueGrowthYOY": (rg_pct / 100.0) if rg_pct is not None else None,
                "QuarterlyEarningsGrowthYOY": (eg_pct / 100.0) if eg_pct is not None else None,
            },
            "SharesStats": {
                "PercentInsiders": cap.get("insiders_pct"),
                "PercentInstitutions": cap.get("institutions_pct"),
            },
        }

    sec_hdr = str(hdr.get("sector") or (meta or {}).get("sector") or "")
    ind_hdr = str(hdr.get("industry") or (meta or {}).get("industry") or "")
    alt_latest = _round_opt(_num((ann.get("altman") or {}).get("latest_score")), 2)
    px_factor_d = conversion_factor(currency_val, rep_cur_val, from_is_per_share_price=True, fx_map=fx_map)
    px_rep_val = (
        price * px_factor_d
        if (price is not None and px_factor_d is not None)
        else None
    )
    last_ann_d = eff_ann_dates[-1] if eff_ann_dates else None
    pe_ttm_val = compute_accounting_pe_ttm(
        px_rep_val,
        eff_ann_series,
        eff_qtr_series,
        ann_dates=eff_ann_dates,
        fallback_pe=_num(cap.get("pe_ttm")),
    )
    ttm_fcf_d = compute_ttm_flow(eff_qtr_series, "FreeCashFlow", ann_series=eff_ann_series, not_before=last_ann_d, strictly_after=True, round_digits=2)
    if ttm_fcf_d is None:
        ttm_cfo_d = compute_ttm_flow(eff_qtr_series, "OperatingCashFlow", ann_series=eff_ann_series, not_before=last_ann_d, strictly_after=True, round_digits=2)
        ttm_cap_d = compute_ttm_flow(eff_qtr_series, "CapitalExpenditure", ann_series=eff_ann_series, not_before=last_ann_d, strictly_after=True, round_digits=2)
        if ttm_cfo_d is not None and ttm_cap_d is not None:
            ttm_fcf_d = round(ttm_cfo_d - abs(ttm_cap_d), 2)
    if ttm_fcf_d is not None and mcap_rep_val and mcap_rep_val > 0:
        fcf_yield_pct = round((ttm_fcf_d / mcap_rep_val) * 100.0, 2)
    interim_b_dt = latest_interim_balance_date(eff_qtr_series, after_date=last_ann_d)
    q_ca_d = latest_interim_value(eff_qtr_series, "CurrentAssets", target_date=interim_b_dt)
    q_cl_d = latest_interim_value(eff_qtr_series, "CurrentLiabilities", target_date=interim_b_dt)
    curr_r_val = (
        (q_ca_d / q_cl_d)
        if (q_ca_d is not None and q_cl_d is not None and q_cl_d > 0)
        else _find_table_latest(ann.get("solvency"), "curr_r")
    )
    metrics_payload = compute_extended_screener_metrics(
        symbol=canonical,
        currency=currency_val,
        reporting_currency=rep_cur_val,
        sector=sec_hdr,
        industry=ind_hdr,
        price=price,
        market_cap=market_cap,
        dividend_yield_pct=div_yield_pct,
        op_margin_pct=op_margin,
        roic_pct=roic_val,
        piotroski_f=pio_latest,
        altman_z=alt_latest,
        bars=bars,
        ann_series=eff_ann_series,
        ann_dates=eff_ann_dates,
        qtr_series=eff_qtr_series,
        qtr_dates=eff_qtr_dates,
        annual_tables=ann,
        intrinsic_valuation=intr,
        uncle_stock_scores=us_scores,
        eod_fund=eff_eod_fund,
        yahoo_sum=yahoo_sum,
        dividends_list=dividends_list,
        fx_map=fx_map,
    )

    has_fund = any(
        v is not None
        for v in (
            market_cap,
            _num(cap.get("pe_ttm")),
            _num(cap.get("ev_ebitda")),
            roic_val,
            roe_val,
            _num((ann.get("ih_score") or {}).get("latest_score")),
            pio_latest,
        )
    )

    exch_val = str((meta or {}).get("exchange") or "")
    eod_tkr = _norm_sym(str((meta or {}).get("eod_ticker") or canonical)) or canonical
    canon_country = canonicalize_country(
        str((meta or {}).get("country") or ""),
        exchange=exch_val,
        symbol=eod_tkr,
    )
    market_zone = resolve_market_zone(canon_country, exchange=exch_val, symbol=eod_tkr)
    raw_type = str(
        (dossier.get("fund_profile") or {}).get("type")
        or hdr.get("type")
        or (meta or {}).get("type")
        or ""
    ).strip().lower()
    asset_type = (
        "etf"
        if raw_type == "etf"
        else ("fund" if ("fund" in raw_type or eod_tkr.endswith(".EUFUND")) else "stock")
    )

    return {
        "symbol": canonical,
        "eod_ticker": eod_tkr,
        "yahoo_symbol": _norm_sym(str((meta or {}).get("yahoo_symbol") or canonical)) or canonical,
        "asset_type": asset_type,
        "name": str(hdr.get("name") or (meta or {}).get("long_name") or (meta or {}).get("short_name") or canonical),
        "exchange": exch_val,
        "country": canon_country,
        "market_zone": market_zone,
        "currency": currency_val,
        "sector": str(hdr.get("sector") or (meta or {}).get("sector") or ""),
        "industry": str(hdr.get("industry") or (meta or {}).get("industry") or ""),
        "cap_category": str(hdr.get("cap_category") or ""),
        "indices_csv": _format_indices_csv(indices_list),
        "market_cap": _round_opt(market_cap, 0),
        "price": _round_opt(price, 4),
        "volume": tech["volume"],
        "avg_volume_20d": tech["avg_volume_20d"],
        "rel_volume_20d": tech["rel_volume_20d"],
        "change_1d_pct": tech["change_1d_pct"],
        "change_1w_pct": tech["change_1w_pct"],
        "change_1m_pct": tech["change_1m_pct"],
        "change_3m_pct": tech["change_3m_pct"],
        "change_ytd_pct": tech["change_ytd_pct"],
        "change_1y_pct": tech["change_1y_pct"],
        "change_3y_pct": lt_perf["change_3y_pct"],
        "change_5y_pct": lt_perf["change_5y_pct"],
        "change_10y_pct": lt_perf["change_10y_pct"],
        "change_20y_pct": lt_perf["change_20y_pct"],
        "cagr_5y_pct": lt_perf["cagr_5y_pct"],
        "cagr_10y_pct": lt_perf["cagr_10y_pct"],
        "volatility_5y_pct": lt_perf["volatility_5y_pct"],
        "max_drawdown_5y_pct": lt_perf["max_drawdown_5y_pct"],
        "sharpe_5y": lt_perf["sharpe_5y"],
        "sortino_5y": lt_perf["sortino_5y"],
        "dist_52w_high_pct": tech["dist_52w_high_pct"],
        "dist_52w_low_pct": tech["dist_52w_low_pct"],
        "pe_ttm": sanitize_positive_multiple(pe_ttm_val, digits=2),
        "pe_forward": sanitize_positive_multiple(cap.get("pe_forward"), digits=2),
        "peg_ratio": sanitize_positive_multiple(cap.get("peg"), digits=2, max_val=500.0),
        "ev_ebitda": sanitize_positive_multiple(cap.get("ev_ebitda"), digits=2),
        "pb_ratio": sanitize_positive_multiple(cap.get("pb"), digits=2, max_val=2_500.0),
        "fcf_yield_pct": fcf_yield_pct,
        "dividend_yield_pct": div_yield_pct,
        "roic_pct": _round_opt(roic_val, 2),
        "roe_pct": _round_opt(roe_val, 2),
        "op_margin_pct": _round_opt(op_margin, 2),
        "net_margin_pct": _round_opt(net_margin, 2),
        "net_debt_ebitda": _round_opt(_find_table_latest(ann.get("solvency"), "nd_ebitda"), 2),
        "debt_to_equity_pct": _round_opt(_find_table_latest(ann.get("solvency"), "debt_eq"), 2),
        "current_ratio": sanitize_positive_multiple(curr_r_val, digits=2, max_val=500.0),
        "rev_cagr_3y_pct": rev_cagr_3y,
        "eps_cagr_3y_pct": eps_cagr_3y,
        "beta": sanitize_beta(hdr.get("beta"), digits=2),
        "analyst_upside_pct": analyst_upside,
        "ih_score": _round_opt(_num((ann.get("ih_score") or {}).get("latest_score")), 1),
        "piotroski_f": pio_latest,
        "altman_z": _round_opt(_num((ann.get("altman") or {}).get("latest_score")), 2),
        "mos_intrinsic_pct": _round_opt(mos_pct, 1),
        "sma20": tech["sma20"],
        "sma50": tech["sma50"],
        "sma200": tech["sma200"],
        "ema20": tech["ema20"],
        "ema50": tech["ema50"],
        "dist_sma50_pct": tech["dist_sma50_pct"],
        "dist_sma200_pct": tech["dist_sma200_pct"],
        "rsi_14": tech["rsi_14"],
        "macd_line": tech["macd_line"],
        "macd_signal": tech["macd_signal"],
        "macd_hist": tech["macd_hist"],
        "macd_cross": tech["macd_cross"],
        "sma_golden_cross": tech["sma_golden_cross"],
        "boll_pct_b": tech["boll_pct_b"],
        "boll_width_pct": tech["boll_width_pct"],
        "adx_14": tech["adx_14"],
        "stoch_k": tech["stoch_k"],
        "atr_pct": tech["atr_pct"],
        "roc_12": tech["roc_12"],
        "supertrend_dir": tech["supertrend_dir"],
        "has_fundamentals": 1 if has_fund else 0,
        "bars_count": tech["bars_count"],
        "bars_date": tech["bars_date"],
        "fundamentals_updated_at": _utc_iso() if has_fund else None,
        "computed_at": _utc_iso(),
        "scores_json": _extract_scores_compact(us_scores),
        "metrics_json": metrics_payload,
        "sparkline_json": tech["sparkline"],
    }


def sync_screener_snapshot_from_dossier(
    db_path: Path,
    dossier: dict[str, Any],
    bars: list[dict[str, Any]] | None,
) -> None:
    """Met à jour immédiatement la ligne Screener + les 4 unités techniques suite au calcul d'un dossier."""
    from .finance_dossier import _dedupe_annual_series_by_year

    canonical = _norm_sym(str(dossier.get("symbol") or ""))
    if not canonical:
        return
    meta = get_instrument_meta(db_path, canonical)
    idx_map = get_symbol_indices_map(db_path)
    indices = idx_map.get(canonical) or idx_map.get(_norm_sym(str((meta or {}).get("eod_ticker") or ""))) or []

    raw_ann, _, _, _ = load_fundamental_series(db_path, canonical, "annual")
    deduped_ann, deduped_dates = _dedupe_annual_series_by_year(raw_ann) if raw_ann else ({}, [])
    qtr_series, _, _, _ = load_fundamental_series(db_path, canonical, "quarterly")
    qtr_dates = sorted({d for m in qtr_series.values() if isinstance(m, dict) for d in m.keys()}) if qtr_series else []
    eod_snap = get_snapshot(db_path, canonical, "fundamentals", provider="eodhd", include_raw=True)
    eod_fund = eod_snap.get("raw") if (eod_snap and isinstance(eod_snap.get("raw"), dict)) else None
    yahoo_snap = get_snapshot(db_path, canonical, "quote_summary_ext", provider="yahoo_finance", include_raw=True)
    yahoo_sum = yahoo_snap.get("raw") if (yahoo_snap and isinstance(yahoo_snap.get("raw"), dict)) else None
    div_snap = get_snapshot(db_path, canonical, "dividends", include_raw=True)
    div_list = div_snap.get("raw") if (div_snap and isinstance(div_snap.get("raw"), list)) else None
    fx_map = load_fx_to_eur_map(db_path)

    row = build_screener_snapshot_from_dossier(
        dossier,
        bars,
        meta=meta,
        indices_list=indices,
        ann_series=deduped_ann or None,
        ann_dates=deduped_dates or None,
        qtr_series=qtr_series or None,
        qtr_dates=qtr_dates or None,
        eod_fund=eod_fund,
        yahoo_sum=yahoo_sum,
        dividends_list=div_list,
        fx_map=fx_map,
    )
    row["asset_type"] = resolve_symbol_asset_type(
        db_path,
        canonical,
        str(row.get("eod_ticker") or canonical),
        str(row.get("asset_type") or ""),
    )
    upsert_screener_snapshots(db_path, [row], preserve_fundamentals_if_missing=False)
    mtf_rows = _build_mtf_rows(canonical, bars)
    if mtf_rows:
        upsert_screener_technicals(db_path, mtf_rows)


def build_screener_snapshot_from_warehouse(
    db_path: Path,
    symbol: str,
    *,
    indices_map: dict[str, list[str]] | None = None,
    fx_map: dict[str, float] | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]]] | None:
    """Reconstruit une ligne Screener + ses 4 unités techniques (`day`/`week`/`month`/`quarter`) 100 % localement."""
    from .finance_dossier import _cap_category, _compute_annual_dossier_tables, _dedupe_annual_series_by_year
    from .finance_eodhd_extras import resolve_country_iso3
    from .finance_intrinsic import (
        compute_intrinsic_valuations,
        extract_consensus_revenue_growth,
        resolve_domicile_country_iso2,
    )

    canonical = resolve_canonical_symbol(db_path, symbol)
    if not canonical:
        return None
    meta = get_instrument_meta(db_path, canonical) or {}
    # Charger tout l'historique EOD disponible pour alimenter les unités Mois et 3 Mois sans troncature
    bars = get_stored_eod_bars(db_path, canonical, limit=None)
    ann_series, ann_curr, _, ann_upd = load_fundamental_series(db_path, canonical, "annual")
    qtr_series, _, _, _ = load_fundamental_series(db_path, canonical, "quarterly")
    eod_snap = get_snapshot(db_path, canonical, "fundamentals", provider="eodhd", include_raw=True)
    eod_fund = eod_snap.get("raw") if (eod_snap and isinstance(eod_snap.get("raw"), dict)) else None
    yahoo_snap = get_snapshot(db_path, canonical, "quote_summary_ext", provider="yahoo_finance", include_raw=True)
    yahoo_sum = yahoo_snap.get("raw") if (yahoo_snap and isinstance(yahoo_snap.get("raw"), dict)) else None
    div_snap = get_snapshot(db_path, canonical, "dividends", include_raw=True)
    dividends_list = div_snap.get("raw") if (div_snap and isinstance(div_snap.get("raw"), list)) else None

    if not bars and not ann_series and not eod_fund and not yahoo_sum:
        return None

    from .finance_eufund_bulk import compute_long_term_perf_and_risk

    tech = compute_technical_snapshot(bars, interval="day")
    lt_perf = compute_long_term_perf_and_risk(bars)
    mtf_rows = _build_mtf_rows(canonical, bars)

    gen = (eod_fund or {}).get("General") or {}
    hl = (eod_fund or {}).get("Highlights") or {}
    val = (eod_fund or {}).get("Valuation") or {}
    eod_tech = (eod_fund or {}).get("Technicals") or {}
    divs_meta = (eod_fund or {}).get("SplitsDividends") or {}
    shares_st = (eod_fund or {}).get("SharesStats") or {}

    y_price = (yahoo_sum or {}).get("price") or {}
    y_det = (yahoo_sum or {}).get("summaryDetail") or {}
    y_fin = (yahoo_sum or {}).get("financialData") or {}
    y_stat = (yahoo_sum or {}).get("defaultKeyStatistics") or {}
    y_prof = (yahoo_sum or {}).get("assetProfile") or {}

    price = tech["price"] or _num(y_price.get("regularMarketPrice"))
    market_cap = _num(hl.get("MarketCapitalization")) or _num(y_price.get("marketCap"))
    div_yield_pct = resolve_eod_dividend_yield_pct(
        eod_fund,
        y_det,
        market_cap=market_cap,
    )
    beta_val = sanitize_beta(first_not_none(_num(eod_tech.get("Beta")), _num(y_stat.get("beta")), _num(y_det.get("beta"))))
    currency = str(
        gen.get("CurrencyCode")
        or y_price.get("currency")
        or meta.get("currency")
        or ann_curr
        or ""
    ).strip().upper()

    pe_ttm = sanitize_positive_multiple(first_not_none(val.get("TrailingPE"), hl.get("PERatio"), y_stat.get("trailingPE")))
    pe_forward = sanitize_positive_multiple(first_not_none(val.get("ForwardPE"), y_stat.get("forwardPE")))
    peg_ratio = sanitize_positive_multiple(first_not_none(hl.get("PEGRatio"), y_stat.get("pegRatio")), max_val=500.0)
    ev_ebitda = sanitize_positive_multiple(first_not_none(val.get("EnterpriseValueEbitda"), y_stat.get("enterpriseToEbitda")))
    pb_ratio = sanitize_positive_multiple(first_not_none(val.get("PriceBookMRQ"), y_stat.get("priceToBook")), max_val=2_500.0)
    op_margin = dec_to_pct(first_not_none(hl.get("OperatingMarginTTM"), y_fin.get("operatingMargins")), max_abs_pct=1_000.0)
    net_margin = dec_to_pct(first_not_none(hl.get("ProfitMargin"), y_fin.get("profitMargins")), max_abs_pct=1_000.0)
    roe_pct = dec_to_pct(first_not_none(hl.get("ReturnOnEquityTTM"), y_fin.get("returnOnEquity")), max_abs_pct=2_500.0)
    target_price = _num(hl.get("WallStreetTargetPrice") or y_fin.get("targetMeanPrice"))
    analyst_upside = sanitize_analyst_upside_pct(target_price, price)

    roic_pct: float | None = None
    net_debt_ebitda: float | None = None
    debt_eq_pct: float | None = None
    curr_ratio: float | None = None
    fcf_yield_pct: float | None = None
    rev_cagr_3y: float | None = None
    eps_cagr_3y: float | None = None
    ih_score: float | None = None
    piotroski_f: float | None = None
    altman_z: float | None = None
    mos_pct: float | None = None
    scores_compact: dict[str, float] = {}
    annual_tables: dict[str, Any] | None = None
    deduped_ann: dict[str, Any] | None = None
    deduped_dates: list[str] | None = None
    intr_val: dict[str, Any] | None = None
    us_scores: dict[str, Any] | None = None

    eff_fx = fx_map if fx_map is not None else load_fx_to_eur_map(db_path)
    rep_cur = (
        extract_eodhd_reporting_currency(eod_fund, fallback=str(ann_curr or ""))
        or major_currency_and_unit_factor(currency)[0]
        or currency
    )
    px_to_rep = conversion_factor(currency, rep_cur, from_is_per_share_price=True, fx_map=eff_fx)
    mc_to_rep = conversion_factor(currency, rep_cur, from_is_per_share_price=False, fx_map=eff_fx)
    price_rep = (price * px_to_rep) if (price is not None and px_to_rep is not None) else None
    mcap_rep = (market_cap * mc_to_rep) if (market_cap is not None and mc_to_rep is not None) else None
    target_price_rep = (target_price * px_to_rep) if (target_price is not None and px_to_rep is not None) else None
    bars_rep = scale_bars_prices(bars, px_to_rep)

    if ann_series:
        from .finance_scores import compute_uncle_stock_scores

        annual_tables = _compute_annual_dossier_tables(ann_series, bars_rep, beta_val)
        roic_pct = _find_table_latest(annual_tables.get("profitability"), "roic")
        if roe_pct is None:
            roe_pct = _find_table_latest(annual_tables.get("profitability"), "roe")
        if op_margin is None:
            op_margin = _find_table_latest(annual_tables.get("profitability"), "op_m")
        if net_margin is None:
            net_margin = _find_table_latest(annual_tables.get("profitability"), "net_m")
        net_debt_ebitda = _find_table_latest(annual_tables.get("solvency"), "nd_ebitda")
        debt_eq_pct = _find_table_latest(annual_tables.get("solvency"), "debt_eq")
        curr_ratio = _find_table_latest(annual_tables.get("solvency"), "curr_r")
        ih_score = _num((annual_tables.get("ih_score") or {}).get("latest_score"))
        piotroski_f = _num((annual_tables.get("piotroski") or {}).get("latest_score"))
        altman_z = _num((annual_tables.get("altman") or {}).get("latest_score"))

        latest_fcf = _find_table_latest(annual_tables.get("distribution"), "fcf")
        if latest_fcf is not None and mcap_rep and mcap_rep > 0:
            fcf_yield_pct = round((latest_fcf / mcap_rep) * 100.0, 2)

        deduped_ann, deduped_dates = _dedupe_annual_series_by_year(ann_series)
        last_ann_w = deduped_dates[-1] if deduped_dates else None
        pe_ttm = compute_accounting_pe_ttm(
            price_rep,
            deduped_ann,
            qtr_series,
            ann_dates=deduped_dates,
            fallback_pe=pe_ttm,
        )
        ttm_fcf_w = compute_ttm_flow(qtr_series, "FreeCashFlow", ann_series=deduped_ann, not_before=last_ann_w, strictly_after=True, round_digits=2)
        if ttm_fcf_w is None:
            ttm_cfo_w = compute_ttm_flow(qtr_series, "OperatingCashFlow", ann_series=deduped_ann, not_before=last_ann_w, strictly_after=True, round_digits=2)
            ttm_cap_w = compute_ttm_flow(qtr_series, "CapitalExpenditure", ann_series=deduped_ann, not_before=last_ann_w, strictly_after=True, round_digits=2)
            if ttm_cfo_w is not None and ttm_cap_w is not None:
                ttm_fcf_w = round(ttm_cfo_w - abs(ttm_cap_w), 2)
        eff_fcf_w = ttm_fcf_w if ttm_fcf_w is not None else latest_fcf
        if eff_fcf_w is not None and mcap_rep and mcap_rep > 0:
            fcf_yield_pct = safe_positive_denom_ratio(eff_fcf_w, mcap_rep, scale=100.0, digits=2, min_denom=1.0, max_abs=1_000.0)
        interim_w_dt = latest_interim_balance_date(qtr_series, after_date=last_ann_w)
        q_ca_w = latest_interim_value(qtr_series, "CurrentAssets", target_date=interim_w_dt)
        q_cl_w = latest_interim_value(qtr_series, "CurrentLiabilities", target_date=interim_w_dt)
        if q_ca_w is not None and q_cl_w is not None:
            curr_ratio = safe_positive_denom_ratio(q_ca_w, q_cl_w, digits=2, min_denom=1.0, max_abs=500.0)

        # Harmonisation TTM & bilan intermédiaire des ratios top-level (évite les ROE/ROIC/EV÷EBITDA/P÷B désynchronisés ou négatifs)
        ttm_rev_w = compute_ttm_flow(qtr_series, "TotalRevenue", ann_series=deduped_ann, not_before=last_ann_w, strictly_after=True, round_digits=2)
        ttm_opinc_w = compute_ttm_flow(qtr_series, "OperatingIncome", ann_series=deduped_ann, not_before=last_ann_w, strictly_after=True, round_digits=2)
        ttm_ebit_w = compute_ttm_flow(qtr_series, "EBIT", ann_series=deduped_ann, not_before=last_ann_w, strictly_after=True, round_digits=2)
        if ttm_ebit_w is None:
            ttm_ebit_w = ttm_opinc_w
        ttm_ebitda_w = compute_ttm_flow(qtr_series, "EBITDA", ann_series=deduped_ann, not_before=last_ann_w, strictly_after=True, round_digits=2)
        ttm_ni_w = compute_ttm_flow(qtr_series, "NetIncome", ann_series=deduped_ann, not_before=last_ann_w, strictly_after=True, round_digits=2)

        def _latest_ann_w(k: str) -> float | None:
            return _num((deduped_ann.get(k) or {}).get(last_ann_w)) if last_ann_w else None

        ann_eq_w = _latest_ann_w("StockholdersEquity")
        cur_eq_w = first_not_none(latest_interim_value(qtr_series, "StockholdersEquity", target_date=interim_w_dt), ann_eq_w)
        cur_assets_w = first_not_none(latest_interim_value(qtr_series, "TotalAssets", target_date=interim_w_dt), _latest_ann_w("TotalAssets"))
        cur_debt_w = first_not_none(latest_interim_value(qtr_series, "TotalDebt", target_date=interim_w_dt), _latest_ann_w("TotalDebt"))
        cur_pure_cash_w = first_not_none(
            latest_interim_value(qtr_series, "CashAndCashEquivalents", target_date=interim_w_dt),
            _latest_ann_w("CashAndCashEquivalents"),
        )
        cur_cash_w = first_not_none(
            latest_interim_value(qtr_series, "CashCashEquivalentsAndShortTermInvestments", target_date=interim_w_dt),
            cur_pure_cash_w,
            _latest_ann_w("CashCashEquivalentsAndShortTermInvestments"),
        )
        cur_nd_w = first_not_none(
            latest_interim_value(qtr_series, "NetDebt", target_date=interim_w_dt),
            _latest_ann_w("NetDebt"),
            ((cur_debt_w or 0.0) - (cur_cash_w or 0.0)) if (cur_debt_w is not None or cur_cash_w is not None) else None,
        )
        eff_rev_w = first_not_none(ttm_rev_w, _latest_ann_w("TotalRevenue"))
        eff_opinc_w = first_not_none(ttm_opinc_w, _latest_ann_w("OperatingIncome"), ttm_ebit_w, _latest_ann_w("EBIT"))
        eff_ebit_w = first_not_none(ttm_ebit_w, _latest_ann_w("EBIT"), _latest_ann_w("OperatingIncome"))
        eff_ebitda_w = first_not_none(ttm_ebitda_w, _latest_ann_w("EBITDA"))
        eff_ni_w = first_not_none(ttm_ni_w, _latest_ann_w("NetIncome"))

        pb_eod_mrq = pb_ratio
        if mcap_rep is not None and cur_eq_w is not None:
            pb_calc = sanitize_positive_multiple(mcap_rep / cur_eq_w, max_val=2_500.0) if cur_eq_w > 0 else None
            # Structures dual-class / Up-C (ex. FOXA, IBKR) : si mcap_rep inclut des classes non cotées ou
            # minoritaires qui gonflent mcap/Equity de >30 % par rapport à PriceBookMRQ par action, garder PriceBookMRQ.
            if pb_calc is not None and pb_eod_mrq is not None and pb_calc > pb_eod_mrq * 1.30:
                pb_ratio = pb_eod_mrq
            else:
                pb_ratio = pb_calc
        if mcap_rep is not None and eff_ebitda_w is not None:
            ev_eod_raw = _num(val.get("EnterpriseValue"))
            ev_eod_rep = (ev_eod_raw * mc_to_rep) if (ev_eod_raw is not None and ev_eod_raw > 0 and mc_to_rep is not None) else None
            ev_w = (mcap_rep + cur_nd_w) if cur_nd_w is not None else ev_eod_rep
            sector_w = gen.get("Sector") or y_prof.get("sector") or meta.get("sector") or ""
            is_fin_sector = str(sector_w).strip().lower() in ("financial services", "financials", "financial")
            # Assureurs & financières (ex. WRB) : les placements CT des assurés écrasent mcap + NetDebt près de 0.
            if ev_eod_rep is not None and (
                is_fin_sector or (ev_w is not None and ev_w < 0.25 * mcap_rep and ev_eod_rep >= 0.50 * mcap_rep)
            ):
                ev_w = ev_eod_rep
            elif is_fin_sector and cur_debt_w is not None and cur_pure_cash_w is not None:
                ev_w = mcap_rep + cur_debt_w - cur_pure_cash_w
            ev_ebitda = sanitize_positive_multiple(ev_w / eff_ebitda_w) if (ev_w is not None and ev_w > 0 and eff_ebitda_w > 0) else None
        if cur_nd_w is not None and eff_ebitda_w is not None:
            net_debt_ebitda = safe_positive_denom_ratio(cur_nd_w, eff_ebitda_w, digits=2, min_denom=1.0, max_abs=250.0)
        if cur_debt_w is not None and cur_eq_w is not None:
            debt_eq_pct = safe_positive_denom_ratio(cur_debt_w, cur_eq_w, scale=100.0, digits=2, min_denom=1.0, max_abs=5_000.0)
        if eff_rev_w is not None:
            op_margin = safe_margin_pct(eff_opinc_w, eff_rev_w, total_assets=cur_assets_w, digits=2, max_abs_pct=1_000.0) if eff_opinc_w is not None else None
            net_margin = safe_margin_pct(eff_ni_w, eff_rev_w, total_assets=cur_assets_w, digits=2, max_abs_pct=1_000.0) if eff_ni_w is not None else None
        if eff_ni_w is not None and cur_eq_w is not None:
            prev_eq_w = _num((deduped_ann.get("StockholdersEquity") or {}).get(deduped_dates[-2])) if (not interim_w_dt and deduped_dates and len(deduped_dates) >= 2) else ann_eq_w
            avg_eq_w = ((cur_eq_w + prev_eq_w) / 2.0) if (prev_eq_w is not None and interim_w_dt is not None or prev_eq_w is not None) else cur_eq_w
            # Si les capitaux propres actuels sont négatifs, interdire tout ROE trompeur
            roe_pct = safe_positive_denom_ratio(eff_ni_w, avg_eq_w, scale=100.0, digits=2, min_denom=1.0, max_abs=2_500.0) if cur_eq_w > 0 else None
        if ttm_ebit_w is not None and cur_eq_w is not None:
            ci_w = cur_eq_w + (cur_debt_w or 0.0)
            if q_ca_w is not None and q_cl_w is not None and cur_cash_w is not None and cur_cash_w > 0:
                ci_w -= max(0.0, cur_cash_w - max(0.0, q_cl_w - (q_ca_w - cur_cash_w)))
            roic_pct = safe_positive_denom_ratio(ttm_ebit_w * 0.79, ci_w, scale=100.0, digits=2, min_denom=1.0, max_abs=1_000.0)

        rev_cagr_3y = _cagr_from_series(deduped_ann.get("TotalRevenue"), 3)
        eps_cagr_3y = _cagr_from_series(deduped_ann.get("DilutedEPS"), 3)

        shares_out = _num(shares_st.get("SharesOutstanding")) or _num(y_stat.get("sharesOutstanding"))
        eff_shares = shares_out or ((mcap_rep / price_rep) if (mcap_rep and price_rep and price_rep > 0) else None)
        if price_rep and price_rep > 0 and deduped_dates:
            try:
                _gen_iv = (eod_fund or {}).get("General") or {}
                _cons_rg, _cons_n = extract_consensus_revenue_growth(eod_fund)
                intr_val = compute_intrinsic_valuations(
                    ann_series=deduped_ann,
                    dates=deduped_dates,
                    current_price=price_rep,
                    currency=rep_cur or "USD",
                    country_iso3=resolve_country_iso3(eod_fund, canonical),
                    beta=beta_val,
                    shares_override=eff_shares,
                    dividend_yield_pct=div_yield_pct,
                    piotroski_score=int(piotroski_f) if piotroski_f is not None else None,
                    bars=bars_rep,
                    qtr_series=qtr_series,
                    sector=_gen_iv.get("Sector"),
                    industry=_gen_iv.get("Industry"),
                    consensus_rev_growth=_cons_rg,
                    consensus_analysts=_cons_n,
                    domicile_country_iso2=resolve_domicile_country_iso2(eod_fund),
                )
                intr_sum_v = intr_val.get("summary") or {}
                mos_pct = _num((intr_sum_v.get("corrected") or {}).get("margin_of_safety_pct"))
                if mos_pct is None:
                    mos_pct = _num(intr_sum_v.get("margin_of_safety_corrected_pct"))
                if mos_pct is None:
                    mos_pct = _num(intr_sum_v.get("margin_of_safety_pct"))
            except Exception as exc:
                _logger.debug("Calcul intrinsèque screener ignoré pour %s: %s", canonical, exc)

        if deduped_dates:
            try:
                us_scores = compute_uncle_stock_scores(
                    ann_series=deduped_ann,
                    dates=deduped_dates,
                    current_price=price_rep,
                    shares_override=eff_shares,
                    eod_fund=eod_fund,
                    capital_valuation={
                        "pe_ttm": pe_ttm,
                        "pe_forward": pe_forward,
                        "peg": peg_ratio,
                        "pb": pb_ratio,
                        "ev_ebitda": ev_ebitda,
                        "op_margin_ttm": op_margin,
                        "net_margin_ttm": net_margin,
                        "roe_ttm": roe_pct,
                        "market_cap": mcap_rep,
                        "dividend_yield_pct": div_yield_pct,
                        "price": price_rep,
                        "target_price": target_price_rep,
                    },
                    intrinsic_valuation=intr_val,
                    piotroski_score=int(piotroski_f) if piotroski_f is not None else None,
                    bars=bars_rep,
                    currency=rep_cur,
                    fx_map=eff_fx,
                )
                scores_compact = _extract_scores_compact(us_scores)
            except Exception as exc:
                _logger.debug("Calcul scores Uncle Stock screener ignoré pour %s: %s", canonical, exc)

    idx_lookup = indices_map if indices_map is not None else get_symbol_indices_map(db_path)
    indices = (
        idx_lookup.get(canonical)
        or idx_lookup.get(_norm_sym(str(meta.get("eod_ticker") or "")))
        or idx_lookup.get(_norm_sym(str(meta.get("yahoo_symbol") or "")))
        or []
    )

    has_fund = any(
        v is not None
        for v in (market_cap, pe_ttm, ev_ebitda, roic_pct, roe_pct, ih_score, piotroski_f)
    )
    fund_updated = (
        (eod_snap.get("updated_at") if eod_snap else None)
        or (yahoo_snap.get("updated_at") if yahoo_snap else None)
        or ann_upd
    )

    exch_val = str(gen.get("Exchange") or meta.get("exchange") or "")
    eod_tkr = _norm_sym(str(meta.get("eod_ticker") or canonical)) or canonical
    cat_row: dict[str, str] = {}
    if not (gen.get("Name") or y_price.get("longName") or meta.get("long_name") or meta.get("short_name")) or not exch_val:
        with _connect(db_path) as conn:
            found_cat = conn.execute(
                """
                SELECT exchange_code, name, country, currency, type
                FROM finance_exchange_symbols
                WHERE UPPER(eod_ticker) IN (?, ?) OR UPPER(symbol) IN (?, ?)
                LIMIT 1
                """,
                (canonical, eod_tkr, canonical, eod_tkr),
            ).fetchone()
            if found_cat:
                cat_row = {
                    "exchange_code": str(found_cat["exchange_code"] or ""),
                    "name": str(found_cat["name"] or ""),
                    "country": str(found_cat["country"] or ""),
                    "currency": str(found_cat["currency"] or ""),
                    "type": str(found_cat["type"] or ""),
                }
    if not exch_val and cat_row.get("exchange_code"):
        exch_val = cat_row["exchange_code"]
    if not currency and cat_row.get("currency"):
        currency = cat_row["currency"].strip().upper()
    canon_country = canonicalize_country(
        str(gen.get("CountryName") or y_prof.get("country") or meta.get("country") or cat_row.get("country") or ""),
        exchange=exch_val,
        symbol=eod_tkr,
    )
    market_zone = resolve_market_zone(canon_country, exchange=exch_val, symbol=eod_tkr)
    asset_type = resolve_symbol_asset_type(
        db_path,
        canonical,
        eod_tkr,
        str(gen.get("Type") or cat_row.get("type") or ""),
    )

    sec_resolved = str(gen.get("Sector") or y_prof.get("sector") or meta.get("sector") or "")
    ind_resolved = str(gen.get("Industry") or y_prof.get("industry") or meta.get("industry") or "")
    qtr_dates = sorted({d for m in qtr_series.values() if isinstance(m, dict) for d in m.keys()}) if qtr_series else []
    eff_fx = fx_map if fx_map is not None else load_fx_to_eur_map(db_path)
    metrics_payload = compute_extended_screener_metrics(
        symbol=canonical,
        currency=currency,
        reporting_currency=rep_cur,
        sector=sec_resolved,
        industry=ind_resolved,
        price=price,
        market_cap=market_cap,
        dividend_yield_pct=div_yield_pct,
        op_margin_pct=op_margin,
        roic_pct=roic_pct,
        piotroski_f=piotroski_f,
        altman_z=altman_z,
        bars=bars,
        ann_series=deduped_ann,
        ann_dates=deduped_dates,
        qtr_series=qtr_series or None,
        qtr_dates=qtr_dates or None,
        annual_tables=annual_tables,
        intrinsic_valuation=intr_val,
        uncle_stock_scores=us_scores,
        eod_fund=eod_fund,
        yahoo_sum=yahoo_sum,
        dividends_list=dividends_list,
        fx_map=eff_fx,
    )

    snap_row = {
        "symbol": canonical,
        "eod_ticker": eod_tkr,
        "yahoo_symbol": _norm_sym(str(meta.get("yahoo_symbol") or canonical)) or canonical,
        "asset_type": asset_type,
        "name": str(
            gen.get("Name")
            or y_price.get("longName")
            or meta.get("long_name")
            or meta.get("short_name")
            or cat_row.get("name")
            or canonical
        ),
        "exchange": exch_val,
        "country": canon_country,
        "market_zone": market_zone,
        "currency": currency,
        "sector": str(gen.get("Sector") or y_prof.get("sector") or meta.get("sector") or ""),
        "industry": str(gen.get("Industry") or y_prof.get("industry") or meta.get("industry") or ""),
        "cap_category": _cap_category(market_cap, currency=currency, fx_map=eff_fx) if market_cap is not None else "",
        "indices_csv": _format_indices_csv(indices),
        "market_cap": _round_opt(market_cap, 0),
        "price": _round_opt(price, 4),
        "volume": tech["volume"],
        "avg_volume_20d": tech["avg_volume_20d"],
        "rel_volume_20d": tech["rel_volume_20d"],
        "change_1d_pct": tech["change_1d_pct"],
        "change_1w_pct": tech["change_1w_pct"],
        "change_1m_pct": tech["change_1m_pct"],
        "change_3m_pct": tech["change_3m_pct"],
        "change_ytd_pct": tech["change_ytd_pct"],
        "change_1y_pct": tech["change_1y_pct"],
        "change_3y_pct": lt_perf["change_3y_pct"],
        "change_5y_pct": lt_perf["change_5y_pct"],
        "change_10y_pct": lt_perf["change_10y_pct"],
        "change_20y_pct": lt_perf["change_20y_pct"],
        "cagr_5y_pct": lt_perf["cagr_5y_pct"],
        "cagr_10y_pct": lt_perf["cagr_10y_pct"],
        "volatility_5y_pct": lt_perf["volatility_5y_pct"],
        "max_drawdown_5y_pct": lt_perf["max_drawdown_5y_pct"],
        "sharpe_5y": lt_perf["sharpe_5y"],
        "sortino_5y": lt_perf["sortino_5y"],
        "dist_52w_high_pct": tech["dist_52w_high_pct"],
        "dist_52w_low_pct": tech["dist_52w_low_pct"],
        "pe_ttm": _round_opt(pe_ttm, 2),
        "pe_forward": _round_opt(pe_forward, 2),
        "peg_ratio": _round_opt(peg_ratio, 2),
        "ev_ebitda": _round_opt(ev_ebitda, 2),
        "pb_ratio": _round_opt(pb_ratio, 2),
        "fcf_yield_pct": fcf_yield_pct,
        "dividend_yield_pct": div_yield_pct,
        "roic_pct": _round_opt(roic_pct, 2),
        "roe_pct": _round_opt(roe_pct, 2),
        "op_margin_pct": _round_opt(op_margin, 2),
        "net_margin_pct": _round_opt(net_margin, 2),
        "net_debt_ebitda": _round_opt(net_debt_ebitda, 2),
        "debt_to_equity_pct": _round_opt(debt_eq_pct, 2),
        "current_ratio": _round_opt(curr_ratio, 2),
        "rev_cagr_3y_pct": rev_cagr_3y,
        "eps_cagr_3y_pct": eps_cagr_3y,
        "beta": _round_opt(beta_val, 2),
        "analyst_upside_pct": analyst_upside,
        "ih_score": _round_opt(ih_score, 1),
        "piotroski_f": _round_opt(piotroski_f, 0),
        "altman_z": _round_opt(altman_z, 2),
        "mos_intrinsic_pct": _round_opt(mos_pct, 1),
        "sma20": tech["sma20"],
        "sma50": tech["sma50"],
        "sma200": tech["sma200"],
        "ema20": tech["ema20"],
        "ema50": tech["ema50"],
        "dist_sma50_pct": tech["dist_sma50_pct"],
        "dist_sma200_pct": tech["dist_sma200_pct"],
        "rsi_14": tech["rsi_14"],
        "macd_line": tech["macd_line"],
        "macd_signal": tech["macd_signal"],
        "macd_hist": tech["macd_hist"],
        "macd_cross": tech["macd_cross"],
        "sma_golden_cross": tech["sma_golden_cross"],
        "boll_pct_b": tech["boll_pct_b"],
        "boll_width_pct": tech["boll_width_pct"],
        "adx_14": tech["adx_14"],
        "stoch_k": tech["stoch_k"],
        "atr_pct": tech["atr_pct"],
        "roc_12": tech["roc_12"],
        "supertrend_dir": tech["supertrend_dir"],
        "has_fundamentals": 1 if has_fund else 0,
        "bars_count": tech["bars_count"],
        "bars_date": tech["bars_date"],
        "fundamentals_updated_at": fund_updated if has_fund else None,
        "computed_at": _utc_iso(),
        "scores_json": scores_compact,
        "metrics_json": metrics_payload,
        "sparkline_json": tech["sparkline"],
    }
    return snap_row, mtf_rows


def rebuild_screener_snapshots_from_warehouse(
    db_path: Path,
    symbols: list[str] | None = None,
    *,
    progress_cb: Callable[[int, int, str], None] | None = None,
    should_stop: Callable[[], bool] | None = None,
) -> dict[str, Any]:
    """Reconstruit les tables matérialisées du Screener (`snapshots` + 4 unités techniques) par lots depuis le cache local."""
    target_syms = (
        [_norm_sym(s) for s in symbols if _norm_sym(s)]
        if symbols is not None
        else list_warehouse_screener_symbols(db_path)
    )
    if not target_syms:
        return {"indexed_count": 0, "stopped": False, "coverage": get_screener_coverage(db_path)}

    total = len(target_syms)
    idx_map = get_symbol_indices_map(db_path)
    fx_map = load_fx_to_eur_map(db_path)
    snap_rows: list[dict[str, Any]] = []
    tech_rows: list[dict[str, Any]] = []
    indexed = 0
    stopped = False
    flush_every = 250

    def _flush() -> None:
        nonlocal indexed
        if snap_rows:
            indexed += upsert_screener_snapshots(db_path, snap_rows, preserve_fundamentals_if_missing=True, batch_size=50)
            snap_rows.clear()
        if tech_rows:
            upsert_screener_technicals(db_path, tech_rows, batch_size=100)
            tech_rows.clear()

    for idx, sym in enumerate(target_syms, start=1):
        if should_stop and should_stop():
            stopped = True
            break
        if idx % 20 == 0:
            time.sleep(0.002)
        try:
            built = build_screener_snapshot_from_warehouse(db_path, sym, indices_map=idx_map, fx_map=fx_map)
            if built:
                s_row, mtf_list = built
                snap_rows.append(s_row)
                tech_rows.extend(mtf_list)
        except Exception as exc:
            _logger.debug("Snapshot screener ignoré pour %s: %s", sym, exc)

        if len(snap_rows) >= flush_every:
            _flush()
            if progress_cb:
                progress_cb(idx, total, f"Réindexation Screener ({idx:,} / {total:,})…".replace(",", " "))

    _flush()
    if symbols is None and not stopped:
        if progress_cb:
            progress_cb(total, total, "Finalisation des catalogues & réconciliation des places…")
        seed_screener_from_exchange_catalogs(db_path)
        from .finance_universe_dedup import reconcile_screener_primary_listings

        reconcile_screener_primary_listings(db_path)
    if not stopped:
        try:
            from .finance_annual_store import ensure_annual_computed_backfill_async

            ensure_annual_computed_backfill_async(db_path)
        except (OSError, RuntimeError) as exc:
            logging.getLogger("uvicorn.error").warning(
                "finance_screener.annual_backfill_trigger_failed err=%s", exc
            )
    return {"indexed_count": indexed, "stopped": stopped, "coverage": get_screener_coverage(db_path)}


# ---------------------------------------------------------------------------
# Moteur de requête Screener (Passe 1 SQL whitelistée multi-unités + Passe 2)
# ---------------------------------------------------------------------------

def _col_expr(col: str, tf: str, main_tf: str, extra_tfs: set[str]) -> str:
    """Résout une colonne whitelistée vers son expression SQL (`s.col`, `t_{tf}.col` ou `json_extract`)."""
    if col in _TF_TECH_COLUMNS:
        if tf == main_tf:
            if main_tf == "day" and col in _SNAPSHOT_FALLBACK_TECH_COLUMNS:
                return f"COALESCE(t_main.{col}, s.{col})"
            return f"t_main.{col}"
        extra_tfs.add(tf)
        alias = f"t_{tf}"
        if tf == "day" and col in _SNAPSHOT_FALLBACK_TECH_COLUMNS:
            return f"COALESCE({alias}.{col}, s.{col})"
        return f"{alias}.{col}"
    if col == "price":
        if tf != main_tf:
            extra_tfs.add(tf)
            return f"COALESCE(t_{tf}.price, s.price)"
        return "COALESCE(t_main.price, s.price)"
    if col in METRICS_JSON_KEYS:
        return f"CAST(json_extract(s.metrics_json, '$.{col}') AS REAL)"
    if col.startswith("score:"):
        score_id = col.split(":", 1)[1].strip()
        if score_id not in UNCLE_STOCK_SCORE_IDS:
            raise ValueError(f"Score Uncle Stock inconnu : {score_id!r}.")
        return f"CAST(json_extract(s.scores_json, '$.{score_id}') AS REAL)"
    return f"s.{col}"


def _validate_dynamic_numeric_rule(field: str, rule: dict[str, Any]) -> None:
    op = str(rule.get("op") or "").strip().lower()
    if op == "is_not_null":
        return
    if op == "between":
        if _num(rule.get("value")) is None or _num(rule.get("value_max")) is None:
            raise ValueError(f"Bornes min et max requises pour « between » sur {field}.")
        return
    if op in _ALLOWED_METRIC_OPS:
        if _num(rule.get("value")) is None:
            raise ValueError(f"Valeur numérique requise pour {field}.")
        return
    raise ValueError(f"Opérateur invalide pour {field} : {op!r}.")


def _match_dynamic_numeric_rule(item: dict[str, Any], rule: dict[str, Any]) -> bool:
    field = str(rule.get("field") or "").strip()
    meta = _FIELD_BY_KEY.get(field) or {}
    scale = float(meta.get("scale") or 1.0)
    val_item = _num(item.get(field))
    op = str(rule.get("op") or "").strip().lower()
    if op == "is_not_null":
        return val_item is not None
    if val_item is None:
        return False
    if op == "between":
        lo = (_num(rule.get("value")) or 0.0) * scale
        hi = (_num(rule.get("value_max")) or 0.0) * scale
        low_v, high_v = (lo, hi) if lo <= hi else (hi, lo)
        return low_v <= val_item <= high_v
    target = (_num(rule.get("value")) or 0.0) * scale
    if op == "gt":
        return val_item > target
    if op == "gte":
        return val_item >= target
    if op == "lt":
        return val_item < target
    if op == "lte":
        return val_item <= target
    if op == "eq":
        return val_item == target
    if op == "neq":
        return val_item != target
    return False


def _compile_rule_sql(
    rule: dict[str, Any],
    *,
    main_tf: str,
    extra_tfs: set[str],
) -> tuple[str | None, list[Any], bool]:
    """Compile une règle déclarative en clause SQL paramétrée sûre (multi-unités)."""
    if not isinstance(rule, dict):
        raise ValueError("Règle de filtrage invalide.")
    kind = str(rule.get("kind") or "metric").strip().lower()

    if kind in ("formula", "custom_indicator"):
        if kind not in _POST_FILTER_EVALUATORS:
            raise ValueError(
                f"Le type de règle « {kind} » est prévu pour les formules personnalisées (non activé en V1)."
            )
        return None, [], True

    rule_tf = _normalize_timeframe(rule.get("timeframe"), default=main_tf)

    if kind == "compare":
        left = str(rule.get("left") or "").strip()
        right = str(rule.get("right") or "").strip()
        op = str(rule.get("op") or "").strip().lower()
        if left not in _COMPARABLE_COLUMNS or right not in _COMPARABLE_COLUMNS:
            raise ValueError(f"Comparaison inter-indicateurs non autorisée : {left!r} / {right!r}.")
        left_grp = (_FIELD_BY_KEY.get(left) or {}).get("compare_group")
        right_grp = (_FIELD_BY_KEY.get(right) or {}).get("compare_group")
        if left_grp and right_grp and left_grp != right_grp:
            raise ValueError(f"Comparaison incompatible entre {left!r} ({left_grp}) et {right!r} ({right_grp}).")
        if op not in ("gt", "gte", "lt", "lte"):
            raise ValueError(f"Opérateur de comparaison invalide : {op!r}.")
        left_expr = _col_expr(left, rule_tf, main_tf, extra_tfs)
        right_expr = _col_expr(right, rule_tf, main_tf, extra_tfs)
        mult = _num(rule.get("multiplier"))
        sql_op = _ALLOWED_METRIC_OPS[op]
        if mult is not None and mult != 1.0:
            return f"({left_expr} IS NOT NULL AND {right_expr} IS NOT NULL AND {left_expr} {sql_op} ({right_expr} * ?))", [mult], False
        return f"({left_expr} IS NOT NULL AND {right_expr} IS NOT NULL AND {left_expr} {sql_op} {right_expr})", [], False

    raw_field = str(rule.get("field") or "").strip()
    if kind == "score" or raw_field.startswith("score:"):
        score_id = raw_field.split(":", 1)[1].strip() if raw_field.startswith("score:") else raw_field
        if score_id not in UNCLE_STOCK_SCORE_IDS:
            raise ValueError(f"Score Uncle Stock inconnu : {score_id!r}.")
        op = str(rule.get("op") or "").strip().lower()
        col_sql = f"CAST(json_extract(s.scores_json, '$.{score_id}') AS REAL)"
        if op == "is_not_null":
            return f"{col_sql} IS NOT NULL", [], False
        if op == "between":
            lo = _num(rule.get("value"))
            hi = _num(rule.get("value_max"))
            if lo is None or hi is None:
                raise ValueError(f"Bornes min et max requises pour « between » sur {score_id}.")
            low_v, high_v = (lo, hi) if lo <= hi else (hi, lo)
            return f"({col_sql} IS NOT NULL AND {col_sql} BETWEEN ? AND ?)", [low_v, high_v], False
        if op in _ALLOWED_METRIC_OPS:
            val = _num(rule.get("value"))
            if val is None:
                raise ValueError(f"Valeur numérique requise pour {score_id}.")
            return f"({col_sql} IS NOT NULL AND {col_sql} {_ALLOWED_METRIC_OPS[op]} ?)", [val], False
        raise ValueError(f"Opérateur invalide pour {score_id} : {op!r}.")

    field = raw_field
    meta = _FIELD_BY_KEY.get(field)
    if not meta:
        raise ValueError(f"Champ de screening inconnu : {field!r}.")
    if meta.get("storage") == "dynamic":
        _validate_dynamic_numeric_rule(field, rule)
        return None, [], True

    op = str(rule.get("op") or "").strip().lower()
    scale = float(meta.get("scale") or 1.0)
    col_sql = _col_expr(field, rule_tf, main_tf, extra_tfs)

    if op == "is_not_null":
        return f"{col_sql} IS NOT NULL", [], False

    if kind == "signal" or meta.get("type") == "signal":
        if op == "eq":
            val = _num(rule.get("value"))
            if val is None:
                raise ValueError(f"Valeur requise pour le signal {field}.")
            return f"{col_sql} = ?", [int(val)], False
        if op == "in":
            raw_vals = rule.get("value")
            if not isinstance(raw_vals, list) or not raw_vals:
                raise ValueError(f"Liste de valeurs requise pour {field}.")
            ints = [int(v) for v in (_num(x) for x in raw_vals) if v is not None]
            if not ints:
                raise ValueError(f"Valeurs invalides pour {field}.")
            marks = ", ".join("?" for _ in ints)
            return f"{col_sql} IN ({marks})", ints, False
        if op in _ALLOWED_METRIC_OPS:
            val = _num(rule.get("value"))
            if val is None:
                raise ValueError(f"Valeur requise pour le signal {field}.")
            return f"({col_sql} IS NOT NULL AND {col_sql} {_ALLOWED_METRIC_OPS[op]} ?)", [int(val)], False
        raise ValueError(f"Opérateur de signal invalide pour {field} : {op!r}.")

    if op == "between":
        lo = _num(rule.get("value"))
        hi = _num(rule.get("value_max"))
        if lo is None or hi is None:
            raise ValueError(f"Bornes min et max requises pour « between » sur {field}.")
        low_v, high_v = (lo * scale, hi * scale) if lo <= hi else (hi * scale, lo * scale)
        return f"({col_sql} IS NOT NULL AND {col_sql} BETWEEN ? AND ?)", [low_v, high_v], False

    if op in _ALLOWED_METRIC_OPS:
        val = _num(rule.get("value"))
        if val is None:
            raise ValueError(f"Valeur numérique requise pour {field}.")
        return f"({col_sql} IS NOT NULL AND {col_sql} {_ALLOWED_METRIC_OPS[op]} ?)", [val * scale], False

    raise ValueError(f"Opérateur invalide pour {field} : {op!r}.")


def _row_to_screener_dict(row: Any, *, main_tf: str) -> dict[str, Any]:
    d = dict(row)
    try:
        d["sparkline"] = json.loads(d.pop("sparkline_json", "[]") or "[]")
    except (json.JSONDecodeError, TypeError):
        d["sparkline"] = []
    try:
        scores_obj = json.loads(d.pop("scores_json", "{}") or "{}")
        d["scores"] = scores_obj if isinstance(scores_obj, dict) else {}
    except (json.JSONDecodeError, TypeError):
        d["scores"] = {}
    try:
        metrics_obj = json.loads(d.pop("metrics_json", "{}") or "{}")
        metrics_map = metrics_obj if isinstance(metrics_obj, dict) else {}
    except (json.JSONDecodeError, TypeError):
        metrics_map = {}

    for mk in METRICS_JSON_KEYS:
        d[mk] = _num(metrics_map.get(mk))
    d["us_advice"] = metrics_map.get("us_advice")
    d["us_categories"] = metrics_map.get("us_categories")
    d["div_ex_date"] = metrics_map.get("div_ex_date")
    for sid in UNCLE_STOCK_SCORE_IDS:
        d[f"score:{sid}"] = _num(d["scores"].get(sid))

    d["has_fundamentals"] = bool(d.get("has_fundamentals"))
    raw_at = str(d.get("asset_type") or "").strip().lower()
    d["asset_type"] = "fund" if raw_at == "fund" else ("etf" if raw_at == "etf" else "stock")
    raw_idx = str(d.pop("indices_csv", "") or "")
    d["indices"] = [p for p in raw_idx.split(",") if p]
    d["timeframe"] = main_tf
    if d.get("market_cap") is not None:
        d["market_cap_m"] = round(float(d["market_cap"]) / 1e6, 1)
    else:
        d["market_cap_m"] = None
    if d.get("market_cap_eur") is not None:
        d["market_cap_eur_m"] = round(float(d["market_cap_eur"]) / 1e6, 1)
    else:
        d["market_cap_eur_m"] = None
    if d.get("avg_turnover_3m_eur") is not None:
        d["avg_turnover_3m_keur"] = round(float(d["avg_turnover_3m_eur"]) / 1e3, 1)
    else:
        d["avg_turnover_3m_keur"] = None
    return d


def backfill_divergence_technicals(db_path: Path, *, batch_size: int = 80) -> int:
    """Hydrate localement (0 crédit API) les colonnes `*_div` et `mfi_14` sur `finance_screener_technicals`."""
    if not db_path.exists():
        return 0
    with _connect(db_path) as conn:
        pending_rows = conn.execute(
            """
            SELECT DISTINCT t.symbol
            FROM finance_screener_technicals t
            WHERE t.bars_count >= 30
              AND t.rsi_div IS NULL
              AND EXISTS (SELECT 1 FROM finance_eod_bars b WHERE b.symbol = t.symbol)
            """
        ).fetchall()
    symbols = [_norm_sym(str(r["symbol"] or "")) for r in pending_rows if _norm_sym(str(r["symbol"] or ""))]
    if not symbols:
        return 0

    updated_rows = 0
    mtf_batch: list[dict[str, Any]] = []
    step = max(10, int(batch_size or 80))
    for idx, sym in enumerate(symbols, start=1):
        bars = get_stored_eod_bars(db_path, sym)
        if bars:
            mtf_batch.extend(_build_mtf_rows(sym, bars))
        if len(mtf_batch) >= step * 4:
            updated_rows += upsert_screener_technicals(db_path, mtf_batch, batch_size=step)
            mtf_batch.clear()
            time.sleep(0.002)
        elif idx % 40 == 0:
            time.sleep(0.001)
    if mtf_batch:
        updated_rows += upsert_screener_technicals(db_path, mtf_batch, batch_size=step)
    return updated_rows


def ensure_divergence_technicals_backfill_async(db_path: Path) -> bool:
    """Planifie en arrière-plan non-bloquant (single-flight) le calcul local des divergences sur l'entrepôt existant."""
    if not db_path.exists():
        return False
    resolved_key = str(db_path.resolve())
    with _DIV_BACKFILL_LOCK:
        if resolved_key in _DIV_BACKFILL_RUNNING_PATHS:
            return True

    try:
        with _connect(db_path) as conn:
            has_pending = conn.execute(
                """
                SELECT 1
                FROM finance_screener_technicals t
                WHERE t.bars_count >= 30
                  AND t.rsi_div IS NULL
                  AND EXISTS (SELECT 1 FROM finance_eod_bars b WHERE b.symbol = t.symbol)
                LIMIT 1
                """
            ).fetchone()
            if not has_pending:
                return False
    except Exception as exc:
        _logger.debug("finance_screener.divergence_backfill_probe_skipped err=%s", exc)
        return False

    with _DIV_BACKFILL_LOCK:
        if resolved_key in _DIV_BACKFILL_RUNNING_PATHS:
            return True
        _DIV_BACKFILL_RUNNING_PATHS.add(resolved_key)

    def _worker() -> None:
        try:
            backfill_divergence_technicals(db_path)
        except Exception as exc:
            _logger.warning("finance_screener.divergence_backfill_failed err=%s", exc)
        finally:
            with _DIV_BACKFILL_LOCK:
                _DIV_BACKFILL_RUNNING_PATHS.discard(resolved_key)

    t = threading.Thread(target=_worker, name="clair-screener-div-backfill", daemon=True)
    t.start()
    return True


def _ensure_mtf_backfilled_if_needed(db_path: Path) -> None:
    """Remplit automatiquement `finance_screener_technicals` si l'entrepôt a des barres mais pas encore de lignes multi-unités."""
    if not db_path.exists():
        return
    with _connect(db_path) as conn:
        tech_cnt = int(conn.execute("SELECT COUNT(*) FROM finance_screener_technicals").fetchone()[0] or 0)
        bars_syms = (
            0
            if tech_cnt > 0
            else int(conn.execute("SELECT COUNT(DISTINCT symbol) FROM finance_eod_bars").fetchone()[0] or 0)
        )
    if tech_cnt > 0:
        ensure_divergence_technicals_backfill_async(db_path)
        return
    if bars_syms > 0:
        rebuild_screener_snapshots_from_warehouse(db_path)


def _ensure_extended_metrics_backfilled_if_needed(db_path: Path) -> bool:
    """Planifie en tâche de fond non-bloquante l'indexation locale de `metrics_json`, `finance_annual_computed` et perfs long terme."""
    ensure_extended_metrics_backfill_async(db_path)
    try:
        from .finance_annual_store import ensure_annual_computed_backfill_async

        ensure_annual_computed_backfill_async(db_path)
    except (OSError, RuntimeError) as exc:
        logging.getLogger("uvicorn.error").warning(
            "finance_screener.annual_backfill_trigger_failed err=%s", exc
        )
    try:
        from .finance_eufund_bulk import ensure_long_term_perf_backfill_async

        ensure_long_term_perf_backfill_async(db_path)
    except (OSError, RuntimeError) as exc:
        logging.getLogger("uvicorn.error").warning(
            "finance_screener.long_term_perf_backfill_trigger_failed err=%s", exc
        )
    return False


def _select_projection_sql(main_tf: str) -> str:
    base_cols = [
        "s.symbol",
        "s.eod_ticker",
        "s.yahoo_symbol",
        "s.asset_type",
        "s.name",
        "s.exchange",
        "s.country",
        "s.market_zone",
        "s.currency",
        "s.sector",
        "s.industry",
        "s.cap_category",
        "s.indices_csv",
        "s.market_cap",
        "COALESCE(t_main.price, s.price) AS price",
        "s.volume",
        "s.avg_volume_20d",
        "s.change_1d_pct",
        "s.change_1w_pct",
        "s.change_1m_pct",
        "s.change_3m_pct",
        "s.change_ytd_pct",
        "s.change_1y_pct",
        "s.change_3y_pct",
        "s.change_5y_pct",
        "s.change_10y_pct",
        "s.change_20y_pct",
        "s.cagr_5y_pct",
        "s.cagr_10y_pct",
        "s.volatility_5y_pct",
        "s.max_drawdown_5y_pct",
        "s.sharpe_5y",
        "s.sortino_5y",
        "s.dist_52w_high_pct",
        "s.dist_52w_low_pct",
        "s.pe_ttm",
        "s.pe_forward",
        "s.peg_ratio",
        "s.ev_ebitda",
        "s.pb_ratio",
        "s.fcf_yield_pct",
        "s.dividend_yield_pct",
        "s.roic_pct",
        "s.roe_pct",
        "s.op_margin_pct",
        "s.net_margin_pct",
        "s.net_debt_ebitda",
        "s.debt_to_equity_pct",
        "s.current_ratio",
        "s.rev_cagr_3y_pct",
        "s.eps_cagr_3y_pct",
        "s.beta",
        "s.analyst_upside_pct",
        "s.ih_score",
        "s.piotroski_f",
        "s.altman_z",
        "s.mos_intrinsic_pct",
        "s.has_fundamentals",
        "COALESCE(t_main.bars_count, s.bars_count) AS tf_bars_count",
        "s.bars_count",
        "COALESCE(t_main.bars_date, s.bars_date) AS bars_date",
        "s.fundamentals_updated_at",
        "s.computed_at",
        "s.scores_json",
        "s.metrics_json",
        "s.sparkline_json",
    ]
    for col in sorted(_TF_TECH_COLUMNS):
        if main_tf == "day" and col in _SNAPSHOT_FALLBACK_TECH_COLUMNS:
            base_cols.append(f"COALESCE(t_main.{col}, s.{col}) AS {col}")
        else:
            base_cols.append(f"t_main.{col} AS {col}")
    return ", ".join(base_cols)


def _ensure_geography_backfilled_if_needed(db_path: Path) -> bool:
    """Remplit rapidement `country` et `market_zone` si d'anciens snapshots n'ont pas encore été normalisés."""
    if not db_path.exists():
        return False
    with _connect(db_path) as conn:
        missing = int(
            conn.execute(
                "SELECT COUNT(*) FROM finance_screener_snapshots WHERE market_zone = '' AND (country != '' OR exchange != '' OR symbol LIKE '%.%')"
            ).fetchone()[0]
            or 0
        )
    if missing > 0:
        return backfill_screener_geography(db_path) > 0
    return False


def _merge_filter_values(multi: list[str] | None, single: str | None) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for raw in [*(multi or []), *(str(single or "").split(",") if single else [])]:
        clean = str(raw or "").strip()
        if clean and clean.lower() not in seen:
            seen.add(clean.lower())
            out.append(clean)
    return out


def _sort_candidates_in_python(items: list[dict[str, Any]], sort_by: str, sort_dir: str) -> None:
    desc = sort_dir.upper() == "DESC"

    def _key(it: dict[str, Any]) -> tuple[int, int, Any, str]:
        val = it.get(sort_by)
        price_missing = 1 if it.get("price") is None else 0
        sym = str(it.get("symbol") or "")
        if val is None:
            return (1, price_missing, 0, sym)
        if isinstance(val, (int, float)) and not isinstance(val, bool):
            return (0, price_missing, -float(val) if desc else float(val), sym)
        s_val = str(val).lower()
        if desc:
            # Inversion lexicographique simple via codepoints inversés
            inv = "".join(chr(max(0, 0x10FFFF - ord(ch))) for ch in s_val[:48])
            return (0, price_missing, inv, sym)
        return (0, price_missing, s_val, sym)

    items.sort(key=_key)


@dataclass(frozen=True)
class ScreenerQueryParams:
    """Paramètres typés d'une requête Screener (alternative lisible aux 39 arguments nommés de `query_screener`)."""

    timeframe: str = "day"
    asset_type: str = ""
    universe_type: str = "all"
    universe_value: str | None = None
    watchlist_symbols: list[str] | None = None
    index_code: str = ""
    index_codes: list[str] | None = None
    market_zone: str = ""
    market_zones: list[str] | None = None
    country: str = ""
    countries: list[str] | None = None
    cap_category: str = ""
    search: str = ""
    sector: str = ""
    exchange: str = ""
    exchanges: list[str] | None = None
    currency: str = ""
    only_with_fundamentals: bool = False
    only_missing_data: bool = False
    preset_id: str = ""
    preset_mode: str = "strict"
    apply_preset_rules: bool = False
    custom_preset: dict[str, Any] | None = None
    ranking_weights: list[dict[str, Any]] | None = None
    scoring_method: str = "percentile"
    sector_neutral: bool = False
    anti_value_trap_gate: bool = False
    min_turnover_3m_eur: float | None = None
    exclude_financials_reits: bool = False
    exclude_utilities: bool = False
    beneish_guardrail: bool = False
    advice_filter: str = ""
    category_filter: str = ""
    rules: list[dict[str, Any]] | None = None
    sort_by: str = "market_cap"
    sort_dir: str = "desc"
    limit: int = 100
    offset: int = 0
    auto_backfill: bool = True


def query_screener(
    settings: Settings,
    *,
    params: ScreenerQueryParams | None = None,
    timeframe: str = "day",
    asset_type: str = "",
    universe_type: str = "all",
    universe_value: str | None = None,
    watchlist_symbols: list[str] | None = None,
    index_code: str = "",
    index_codes: list[str] | None = None,
    market_zone: str = "",
    market_zones: list[str] | None = None,
    country: str = "",
    countries: list[str] | None = None,
    cap_category: str = "",
    search: str = "",
    sector: str = "",
    exchange: str = "",
    exchanges: list[str] | None = None,
    currency: str = "",
    only_with_fundamentals: bool = False,
    only_missing_data: bool = False,
    preset_id: str = "",
    preset_mode: str = "strict",
    apply_preset_rules: bool = False,
    custom_preset: dict[str, Any] | None = None,
    ranking_weights: list[dict[str, Any]] | None = None,
    scoring_method: str = "percentile",
    sector_neutral: bool = False,
    anti_value_trap_gate: bool = False,
    min_turnover_3m_eur: float | None = None,
    exclude_financials_reits: bool = False,
    exclude_utilities: bool = False,
    beneish_guardrail: bool = False,
    advice_filter: str = "",
    category_filter: str = "",
    rules: list[dict[str, Any]] | None = None,
    sort_by: str = "market_cap",
    sort_dir: str = "desc",
    limit: int = 100,
    offset: int = 0,
    auto_backfill: bool = True,
) -> dict[str, Any]:
    """Exécute une requête multi-critères, multi-marchés & multi-unités (`day`/`week`/`month`/`quarter`) sur le Screener.

    Accepte soit `params: ScreenerQueryParams`, soit les arguments nommés historiques (rétro-compatibilité).
    """
    if params is not None:
        return query_screener(
            settings,
            timeframe=params.timeframe,
            asset_type=params.asset_type,
            universe_type=params.universe_type,
            universe_value=params.universe_value,
            watchlist_symbols=params.watchlist_symbols,
            index_code=params.index_code,
            index_codes=params.index_codes,
            market_zone=params.market_zone,
            market_zones=params.market_zones,
            country=params.country,
            countries=params.countries,
            cap_category=params.cap_category,
            search=params.search,
            sector=params.sector,
            exchange=params.exchange,
            exchanges=params.exchanges,
            currency=params.currency,
            only_with_fundamentals=params.only_with_fundamentals,
            only_missing_data=params.only_missing_data,
            preset_id=params.preset_id,
            preset_mode=params.preset_mode,
            apply_preset_rules=params.apply_preset_rules,
            custom_preset=params.custom_preset,
            ranking_weights=params.ranking_weights,
            scoring_method=params.scoring_method,
            sector_neutral=params.sector_neutral,
            anti_value_trap_gate=params.anti_value_trap_gate,
            min_turnover_3m_eur=params.min_turnover_3m_eur,
            exclude_financials_reits=params.exclude_financials_reits,
            exclude_utilities=params.exclude_utilities,
            beneish_guardrail=params.beneish_guardrail,
            advice_filter=params.advice_filter,
            category_filter=params.category_filter,
            rules=params.rules,
            sort_by=params.sort_by,
            sort_dir=params.sort_dir,
            limit=params.limit,
            offset=params.offset,
            auto_backfill=params.auto_backfill,
        )
    main_tf = _normalize_timeframe(timeframe, default="day")
    clean_asset = str(asset_type or "").strip().lower()
    if clean_asset not in ("stock", "etf", "fund"):
        clean_asset = ""
    db_path = warehouse_db_path(settings)
    cov = get_screener_coverage(db_path, asset_type=clean_asset)
    if auto_backfill:
        if cov["total_snapshots"] == 0 and cov["warehouse_symbols_count"] > 0:
            rebuild_screener_snapshots_from_warehouse(db_path)
            cov = get_screener_coverage(db_path, asset_type=clean_asset)
        else:
            _ensure_mtf_backfilled_if_needed(db_path)
            ext_updated = _ensure_extended_metrics_backfilled_if_needed(db_path)
            if _ensure_geography_backfilled_if_needed(db_path) or ext_updated:
                cov = get_screener_coverage(db_path, asset_type=clean_asset)

    clean_preset_id = str(preset_id or "").strip()
    resolved_preset = custom_preset or (resolve_screener_preset(clean_preset_id) if clean_preset_id else None)
    if clean_preset_id and resolved_preset is None:
        if clean_preset_id.lower().startswith("saved:") and not apply_preset_rules:
            resolved_preset = None
        else:
            raise ValueError(f"Preset de screening inconnu : {preset_id!r}.")

    mode_norm = "relaxed" if str(preset_mode or "").strip().lower() in ("relaxed", "assoupli", "ranking") else "strict"
    eff_rules = list(rules or [])
    eff_min_turn = min_turnover_3m_eur
    eff_excl_fin = exclude_financials_reits
    eff_excl_util = exclude_utilities
    eff_beneish = beneish_guardrail
    if apply_preset_rules and resolved_preset and not only_missing_data:
        p_rules = (
            resolved_preset.get("relaxed_rules")
            if mode_norm == "relaxed" and resolved_preset.get("relaxed_rules") is not None
            else resolved_preset.get("rules")
        )
        eff_rules = [*(p_rules or []), *eff_rules]
        hyg = resolved_preset.get("hygiene") or {}
        if eff_min_turn is None and hyg.get("min_turnover_3m_eur") is not None:
            eff_min_turn = float(hyg["min_turnover_3m_eur"])
        if not eff_excl_fin and hyg.get("exclude_financials_reits"):
            eff_excl_fin = True
        if not eff_excl_util and hyg.get("exclude_utilities"):
            eff_excl_util = True
        if not eff_beneish and hyg.get("beneish_guardrail"):
            eff_beneish = True
        preset_zones = resolved_preset.get("default_market_zones") or []
        has_explicit_geo = bool(
            market_zone
            or market_zones
            or country
            or countries
            or exchange
            or exchanges
            or index_code
            or index_codes
            or (universe_type or "all").strip().lower() != "all"
        )
        if preset_zones and not has_explicit_geo:
            market_zones = list(preset_zones)

    eff_ranking = (
        ranking_weights
        if ranking_weights is not None
        else ((resolved_preset.get("ranking_weights") or []) if resolved_preset else [])
    )

    clauses: list[str] = []
    params: list[Any] = []

    if clean_asset == "etf":
        clauses.append("s.asset_type = ?")
        params.append("etf")
    elif clean_asset == "fund":
        clauses.append("s.asset_type = ?")
        params.append("fund")
    elif clean_asset == "stock":
        clauses.append("COALESCE(s.asset_type, 'stock') NOT IN ('etf', 'fund')")

    u_type = (universe_type or "all").strip().lower()
    u_val = _norm_sym(universe_value or "")
    clean_search_raw = (search or "").strip()
    if clean_asset not in ("etf", "fund") and u_type not in ("watchlist", "index") and "." not in clean_search_raw:
        clauses.append("(s.asset_type IN ('etf', 'fund') OR COALESCE(s.is_primary_listing, 1) = 1)")
    if u_type == "index" and u_val:
        clauses.append("s.indices_csv LIKE ?")
        params.append(f"%,{u_val},%")
    elif u_type == "exchange" and u_val:
        clauses.append("UPPER(s.exchange) = ?")
        params.append(u_val)
    elif u_type == "zone" and (universe_value or "").strip():
        z_norm = normalize_market_zone_filter(universe_value)
        if z_norm == "eurozone":
            ez = sorted(EUROZONE_COUNTRIES)
            marks = ", ".join("?" for _ in ez)
            clauses.append(f"s.country IN ({marks})")
            params.extend(ez)
        elif z_norm:
            clauses.append("LOWER(s.market_zone) = ?")
            params.append(z_norm)
    elif u_type == "country" and (universe_value or "").strip():
        c_norm = canonicalize_country(universe_value)
        clauses.append("(s.country = ? OR LOWER(s.country) = ?)")
        params.extend([c_norm, c_norm.lower()])
    elif u_type == "watchlist":
        wl_syms = sorted({_norm_sym(s) for s in (watchlist_symbols or []) if _norm_sym(s)})
        if not wl_syms:
            return {
                "timeframe": main_tf,
                "total": 0,
                "universe_total": 0,
                "offset": 0,
                "limit": max(1, min(300, int(limit or 100))),
                "items": [],
                "coverage": cov,
            }
        marks = ", ".join("?" for _ in wl_syms)
        clauses.append(
            f"(UPPER(s.symbol) IN ({marks}) OR UPPER(COALESCE(s.eod_ticker, '')) IN ({marks}) "
            f"OR UPPER(COALESCE(s.yahoo_symbol, '')) IN ({marks}))"
        )
        params.extend(wl_syms * 3)

    universe_where = " AND ".join(clauses) if clauses else "1=1"
    universe_params = list(params)

    # Facettes multi-sélection (OU intra-dimension, ET inter-dimensions)
    merged_indices = [_norm_sym(ic) for ic in _merge_filter_values(index_codes, index_code) if _norm_sym(ic)]
    if merged_indices and not (len(merged_indices) == 1 and u_type == "index" and u_val == merged_indices[0]):
        idx_sub = " OR ".join("s.indices_csv LIKE ?" for _ in merged_indices)
        clauses.append(f"({idx_sub})")
        params.extend([f"%,{ic},%" for ic in merged_indices])

    merged_zones = [
        z for z in (normalize_market_zone_filter(mz) for mz in _merge_filter_values(market_zones, market_zone)) if z
    ]
    if merged_zones:
        zone_parts: list[str] = []
        zone_params: list[Any] = []
        non_ez: list[str] = []
        for zn in dict.fromkeys(merged_zones):
            if zn == "eurozone":
                ez = sorted(EUROZONE_COUNTRIES)
                marks = ", ".join("?" for _ in ez)
                zone_parts.append(f"s.country IN ({marks})")
                zone_params.extend(ez)
            else:
                non_ez.append(zn)
        if non_ez:
            marks = ", ".join("?" for _ in non_ez)
            zone_parts.append(f"LOWER(s.market_zone) IN ({marks})")
            zone_params.extend(non_ez)
        if zone_parts:
            clauses.append(f"({' OR '.join(zone_parts)})")
            params.extend(zone_params)

    merged_countries = [canonicalize_country(c) for c in _merge_filter_values(countries, country) if c.strip()]
    if merged_countries:
        dedup_c = list(dict.fromkeys(merged_countries))
        marks = ", ".join("?" for _ in dedup_c)
        clauses.append(f"(s.country IN ({marks}) OR LOWER(s.country) IN ({marks}))")
        params.extend([*dedup_c, *[c.lower() for c in dedup_c]])

    merged_exchanges = [ex.strip().upper() for ex in _merge_filter_values(exchanges, exchange) if ex.strip()]
    if merged_exchanges:
        dedup_ex = list(dict.fromkeys(merged_exchanges))
        marks = ", ".join("?" for _ in dedup_ex)
        clauses.append(f"UPPER(s.exchange) IN ({marks})")
        params.extend(dedup_ex)

    clean_cap = (cap_category or "").strip()
    if clean_cap:
        clauses.append("LOWER(s.cap_category) = ?")
        params.append(clean_cap.lower())

    clean_search = (search or "").strip()
    if clean_search:
        like = f"%{clean_search.upper()}%"
        clauses.append("(UPPER(s.symbol) LIKE ? OR UPPER(COALESCE(s.eod_ticker, '')) LIKE ? OR UPPER(s.name) LIKE ?)")
        params.extend([like, like, like])
    if sector.strip():
        clauses.append("LOWER(s.sector) = ?")
        params.append(sector.strip().lower())
    if currency.strip():
        clauses.append("UPPER(s.currency) = ?")
        params.append(currency.strip().upper())
    if advice_filter.strip():
        clauses.append("LOWER(COALESCE(json_extract(s.metrics_json, '$.us_advice'), '')) = ?")
        params.append(advice_filter.strip().lower())
    if category_filter.strip():
        clauses.append("LOWER(COALESCE(json_extract(s.metrics_json, '$.us_categories'), '')) LIKE ?")
        params.append(f"%{category_filter.strip().lower()}%")

    if not only_missing_data:
        hyg_clauses, hyg_params = build_hygiene_sql_clauses(
            min_turnover_3m_eur=eff_min_turn,
            exclude_financials_reits=eff_excl_fin,
            exclude_utilities=eff_excl_util,
            beneish_guardrail=eff_beneish,
        )
        clauses.extend(hyg_clauses)
        params.extend(hyg_params)

    if only_with_fundamentals:
        clauses.append("s.has_fundamentals = 1")
    filters_where = " AND ".join(clauses) if clauses else "1=1"
    filters_params = list(params)
    if only_missing_data:
        clauses.append(_MISSING_DATA_SQL)

    extra_tfs: set[str] = set()
    post_rules: list[dict[str, Any]] = []
    for r in eff_rules:
        sql_part, sql_params, is_post = _compile_rule_sql(r, main_tf=main_tf, extra_tfs=extra_tfs)
        if is_post:
            post_rules.append(r)
        elif sql_part:
            clauses.append(sql_part)
            params.extend(sql_params)

    where_sql = " AND ".join(clauses) if clauses else "1=1"

    safe_sort = sort_by
    if safe_sort.startswith("score:"):
        score_sort_id = safe_sort.split(":", 1)[1].strip()
        if score_sort_id not in UNCLE_STOCK_SCORE_IDS:
            safe_sort = "market_cap"
    elif safe_sort not in _SORTABLE_COLUMNS:
        safe_sort = "market_cap"

    safe_dir = "ASC" if str(sort_dir or "").strip().lower() == "asc" else "DESC"
    is_dynamic_sort = safe_sort in ("composite_rank_score", "rs_12m_pct", "change_6m_vs_sector_pct", "minervini_score")
    if is_dynamic_sort:
        sql_sort_expr = "s.market_cap"
        order_sql = f"ORDER BY ({sql_sort_expr} IS NULL) ASC, {sql_sort_expr} DESC, s.symbol ASC"
    else:
        sort_expr = _col_expr(safe_sort, main_tf, main_tf, extra_tfs)
        order_sql = (
            f"ORDER BY ({sort_expr} IS NULL) ASC, (COALESCE(t_main.price, s.price) IS NULL) ASC, "
            f"{sort_expr} {safe_dir}, s.symbol ASC"
        )

    join_sql_parts = [
        "FROM finance_screener_snapshots s",
        "LEFT JOIN finance_screener_technicals t_main ON t_main.symbol = s.symbol AND t_main.timeframe = ?",
    ]
    join_params: list[Any] = [main_tf]
    for etf in sorted(extra_tfs):
        if etf in SUPPORTED_TIMEFRAMES and etf != main_tf:
            join_sql_parts.append(
                f"LEFT JOIN finance_screener_technicals t_{etf} ON t_{etf}.symbol = s.symbol AND t_{etf}.timeframe = ?"
            )
            join_params.append(etf)
    from_sql = " ".join(join_sql_parts)

    safe_limit = max(1, min(300, int(limit or 100)))
    safe_offset = max(0, int(offset or 0))

    if not db_path.exists():
        return {
            "timeframe": main_tf,
            "total": 0,
            "universe_total": 0,
            "with_fundamentals_count": 0,
            "missing_data_count": 0,
            "offset": safe_offset,
            "limit": safe_limit,
            "items": [],
            "coverage": cov,
        }

    needs_python_pass = bool(post_rules or eff_ranking or is_dynamic_sort)
    projection = _select_projection_sql(main_tf)
    with _connect(db_path) as conn:
        u_total_row = conn.execute(
            f"SELECT COUNT(*) AS cnt FROM finance_screener_snapshots s WHERE {universe_where}",
            universe_params,
        ).fetchone()
        universe_total = int((u_total_row["cnt"] if u_total_row else 0) or 0)
        with_fund_row = conn.execute(
            f"SELECT COUNT(*) AS cnt FROM finance_screener_snapshots s WHERE {filters_where} AND s.has_fundamentals = 1",
            filters_params,
        ).fetchone()
        with_fundamentals_count = int((with_fund_row["cnt"] if with_fund_row else 0) or 0)
        missing_row = conn.execute(
            f"SELECT COUNT(*) AS cnt FROM finance_screener_snapshots s WHERE {filters_where} AND {_MISSING_DATA_SQL}",
            filters_params,
        ).fetchone()
        missing_data_count = int((missing_row["cnt"] if missing_row else 0) or 0)

        rs_map = compute_universe_rs_12m_map(conn)
        sec_6m_map = compute_universe_sector_6m_map(conn)

        if not needs_python_pass:
            total_row = conn.execute(
                f"SELECT COUNT(*) AS cnt {from_sql} WHERE {where_sql}",
                [*join_params, *params],
            ).fetchone()
            total = int((total_row["cnt"] if total_row else 0) or 0)
            raw_rows = conn.execute(
                f"SELECT {projection} {from_sql} WHERE {where_sql} {order_sql} LIMIT ? OFFSET ?",
                [*join_params, *params, safe_limit, safe_offset],
            ).fetchall()
            items = [_row_to_screener_dict(r, main_tf=main_tf) for r in raw_rows]
            for it in items:
                sym_k = str(it.get("symbol") or "")
                rs_v = rs_map.get(sym_k)
                it["rs_12m_pct"] = rs_v
                it["change_6m_vs_sector_pct"] = sec_6m_map.get(sym_k)
                m7 = _num(it.get("minervini_7_rules"))
                it["minervini_score"] = (m7 + (1.0 if (rs_v is not None and rs_v >= 70.0) else 0.0)) if m7 is not None else None
                it["composite_rank_score"] = None
        else:
            raw_rows = conn.execute(
                f"SELECT {projection} {from_sql} WHERE {where_sql} {order_sql}",
                [*join_params, *params],
            ).fetchall()
            candidates = [_row_to_screener_dict(r, main_tf=main_tf) for r in raw_rows]
            for it in candidates:
                sym_k = str(it.get("symbol") or "")
                rs_v = rs_map.get(sym_k)
                it["rs_12m_pct"] = rs_v
                it["change_6m_vs_sector_pct"] = sec_6m_map.get(sym_k)
                m7 = _num(it.get("minervini_7_rules"))
                it["minervini_score"] = (m7 + (1.0 if (rs_v is not None and rs_v >= 70.0) else 0.0)) if m7 is not None else None

            for pr in post_rules:
                kind = str(pr.get("kind") or "metric").strip().lower()
                if kind in _POST_FILTER_EVALUATORS:
                    candidates = _POST_FILTER_EVALUATORS[kind](db_path, candidates, pr)
                else:
                    candidates = [c for c in candidates if _match_dynamic_numeric_rule(c, pr)]

            compute_composite_rank_scores(
                candidates,
                eff_ranking,
                scoring_method=scoring_method,
                sector_neutral=sector_neutral,
                anti_value_trap_gate=anti_value_trap_gate,
            )
            if is_dynamic_sort or post_rules:
                _sort_candidates_in_python(candidates, safe_sort, safe_dir)
            total = len(candidates)
            items = candidates[safe_offset : safe_offset + safe_limit]

    return {
        "timeframe": main_tf,
        "total": total,
        "universe_total": universe_total,
        "with_fundamentals_count": with_fundamentals_count,
        "missing_data_count": missing_data_count,
        "offset": safe_offset,
        "limit": safe_limit,
        "preset_id": resolved_preset["id"] if resolved_preset else None,
        "preset_mode": mode_norm if resolved_preset else None,
        "items": items,
        "coverage": cov,
    }


def get_screener_metadata(
    settings: Settings,
    *,
    asset_type: str = "",
    saved_presets: list[dict[str, Any]] | None = None,
    saved_categories: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Retourne le schéma des filtres, les unités temporelles, les 7 familles de presets et la couverture locale."""
    clean_asset = str(asset_type or "").strip().lower()
    if clean_asset not in ("stock", "etf", "fund"):
        clean_asset = ""
    db_path = warehouse_db_path(settings)
    cov = get_screener_coverage(db_path, asset_type=clean_asset)
    if cov["total_snapshots"] == 0 and cov["warehouse_symbols_count"] > 0:
        rebuild_screener_snapshots_from_warehouse(db_path)
        cov = get_screener_coverage(db_path, asset_type=clean_asset)
    else:
        _ensure_mtf_backfilled_if_needed(db_path)
        ext_updated = _ensure_extended_metrics_backfilled_if_needed(db_path)
        seeded = seed_screener_from_exchange_catalogs(db_path)
        if _ensure_geography_backfilled_if_needed(db_path) or seeded or ext_updated:
            cov = get_screener_coverage(db_path, asset_type=clean_asset)

    if saved_presets is not None:
        static_presets = [p for p in SCREENER_PRESETS if p.get("family") != "filtres_persos"]
        effective_presets = [*static_presets, *saved_presets]
    else:
        effective_presets = list(SCREENER_PRESETS)

    return {
        "fields": list(SCREENER_FIELDS),
        "timeframes": [{"key": k, "label": TIMEFRAME_LABELS[k]} for k in SUPPORTED_TIMEFRAMES],
        "preset_families": list(SCREENER_PRESET_FAMILIES),
        "presets": effective_presets,
        "saved_filters": list(saved_presets) if saved_presets is not None else [],
        "saved_filter_categories": list(saved_categories or []),
        "preset_aliases": dict(PRESET_ID_ALIASES),
        "coverage": cov,
        "formula_engine": {
            "ready": True,
            "registered_kinds": list_registered_post_filter_kinds(),
        },
    }


async def hydrate_screener_bars_batch(
    settings: Settings,
    symbols: list[str],
    *,
    years: int = 15,
    on_progress: Callable[[int, int, str], None] | None = None,
) -> dict[str, Any]:
    """Télécharge l'historique EOD (1 call EODHD / titre) et recalcule le Screener 4 unités (idéal ETFs)."""
    import datetime as _dt
    import sqlite3
    import httpx
    from .finance_dossier import _fetch_eodhd_bars_range, _fetch_yahoo_chart_10y
    from .finance_eodhd_usage import endpoint_cost
    from .finance_provider import resolve_candidate_eod_tickers

    db_path = warehouse_db_path(settings)
    clean_syms = list(dict.fromkeys(_norm_sym(s) for s in symbols if _norm_sym(s)))[:300]
    if not clean_syms:
        return {"targeted": 0, "loaded": 0, "errors": 0, "calls": 0, "coverage": get_screener_coverage(db_path)}
    if settings.demo_mode:
        return {
            "targeted": len(clean_syms),
            "loaded": 0,
            "errors": 0,
            "calls": 0,
            "stopped_reason": "Mode démo actif",
            "coverage": get_screener_coverage(db_path),
        }

    eod_key = (
        settings.eod_historical_data_key.get_secret_value()
        if settings.enabled(settings.eod_historical_data_key)
        else ""
    )
    start_date = (_dt.date.today() - _dt.timedelta(days=365 * max(1, years))).isoformat()
    sem = asyncio.Semaphore(6)
    done = 0
    total = len(clean_syms)
    loaded_canonicals: list[str] = []
    calls = 0
    errors = 0

    cat_meta_by_sym: dict[str, dict[str, str]] = {}
    if db_path.exists():
        marks = ", ".join("?" for _ in clean_syms)
        with _connect(db_path) as conn:
            for r in conn.execute(
                f"""
                SELECT exchange_code, symbol, eod_ticker, name, isin, country, currency
                FROM finance_exchange_symbols
                WHERE UPPER(eod_ticker) IN ({marks}) OR UPPER(symbol) IN ({marks})
                """,
                [*clean_syms, *clean_syms],
            ).fetchall():
                d = {
                    "exchange": str(r["exchange_code"] or ""),
                    "long_name": str(r["name"] or ""),
                    "short_name": str(r["name"] or ""),
                    "isin": str(r["isin"] or ""),
                    "country": str(r["country"] or ""),
                    "currency": str(r["currency"] or ""),
                }
                if r["eod_ticker"]:
                    cat_meta_by_sym[_norm_sym(str(r["eod_ticker"]))] = d
                if r["symbol"]:
                    cat_meta_by_sym.setdefault(_norm_sym(str(r["symbol"])), d)

    async def _one(raw_sym: str) -> tuple[str | None, int]:
        nonlocal done
        canonical = resolve_canonical_symbol(db_path, raw_sym)
        sym_calls = 0
        bars: list[dict[str, Any]] = []
        used_cand = raw_sym
        source = "eodhd"
        async with sem:
            try:
                if eod_key:
                    candidates = list(dict.fromkeys([raw_sym, *resolve_candidate_eod_tickers(db_path, canonical)]))[:2]
                    for cand in candidates:
                        sym_calls += endpoint_cost("eod")
                        bars = await _fetch_eodhd_bars_range(cand, eod_key, start_date)
                        if bars:
                            used_cand = cand
                            break
                else:
                    y_sym = (
                        canonical[:-3]
                        if canonical.endswith(".US")
                        else (
                            f"{canonical[:-6]}.DE"
                            if canonical.endswith(".XETRA")
                            else (f"{canonical[:-4]}.L" if canonical.endswith(".LSE") else canonical)
                        )
                    )
                    bars, _ = await _fetch_yahoo_chart_10y(y_sym)
                    source = "yahoo_finance"

                if bars:
                    c_meta = cat_meta_by_sym.get(raw_sym) or cat_meta_by_sym.get(canonical) or {}
                    upsert_instrument(
                        db_path,
                        {
                            "symbol": canonical,
                            "eod_ticker": used_cand,
                            "short_name": c_meta.get("short_name") or None,
                            "long_name": c_meta.get("long_name") or None,
                            "isin": c_meta.get("isin") or None,
                            "exchange": c_meta.get("exchange") or None,
                            "currency": c_meta.get("currency") or None,
                            "country": c_meta.get("country") or None,
                        },
                    )
                    upsert_eod_bars(db_path, canonical, bars, source, requested_limit=len(bars))
                    return canonical, sym_calls
            except (httpx.HTTPError, sqlite3.Error, OSError, ValueError) as exc:
                _logger.debug("Hydratation EOD seule ignorée (%s): %s", raw_sym, exc)
            finally:
                done += 1
                if on_progress is not None:
                    on_progress(done, total, raw_sym)
            return None, sym_calls

    res_list = await asyncio.gather(*(_one(s) for s in clean_syms))
    for canon_ok, c_used in res_list:
        calls += c_used
        if canon_ok:
            loaded_canonicals.append(canon_ok)
        else:
            errors += 1

    if loaded_canonicals:
        from .finance_worker import run_in_finance_worker

        await run_in_finance_worker(rebuild_screener_snapshots_from_warehouse, db_path, loaded_canonicals)

    return {
        "targeted": total,
        "loaded": len(loaded_canonicals),
        "errors": errors,
        "calls": calls,
        "coverage": get_screener_coverage(db_path),
    }


async def hydrate_screener_universe(
    settings: Settings,
    *,
    universe_type: str = "index",
    universe_value: str | None = None,
    watchlist_symbols: list[str] | None = None,
    include_fundamentals: bool = True,
    max_fundamentals: int = 40,
    refresh_eod: bool = False,
    on_progress: Callable[[int, int, str], None] | None = None,
) -> dict[str, Any]:
    """Enrichit les cours EOD (et optionnellement les fondamentaux manquants) d'un univers pour le Screener."""
    from .finance_dossier import get_financial_dossier
    from .finance_indices import get_index_performances

    db_path = warehouse_db_path(settings)
    u_type = (universe_type or "index").strip().lower()
    u_val = _norm_sym(universe_value or "")
    target_symbols: list[str] = []
    eod_loaded = 0

    if u_type == "index" and u_val:
        perf = await get_index_performances(settings, u_val, refresh=refresh_eod, cache_only=False)
        if perf is None:
            raise ValueError(f"Indice inconnu : {u_val}")
        for item in perf.get("items") or []:
            sym = _norm_sym(str(item.get("eod_ticker") or item.get("symbol") or ""))
            if sym:
                target_symbols.append(sym)
        eod_loaded = int((perf.get("summary") or {}).get("loaded_count") or 0)
    elif u_type == "watchlist":
        target_symbols = sorted({_norm_sym(s) for s in (watchlist_symbols or []) if _norm_sym(s)})
    else:
        target_symbols = list_warehouse_screener_symbols(db_path)

    from .finance_worker import run_in_finance_worker

    rebuild_res = await run_in_finance_worker(rebuild_screener_snapshots_from_warehouse, db_path, target_symbols or None)

    fundamentals_enriched = 0
    fundamentals_skipped_cached = 0
    fundamentals_errors = 0

    if include_fundamentals and target_symbols and not settings.demo_mode:
        from .finance_warehouse import get_warehouse_eod_source_breakdown

        ttl_sec = max(3600, int(settings.finance_fundamentals_ttl_hours) * 3600)
        prefer_eod = bool(settings.enabled(settings.eod_historical_data_key))
        yahoo_priority_set = (
            set(get_warehouse_eod_source_breakdown(db_path).get("yahoo_only_fundamentals_symbols") or [])
            if prefer_eod
            else set()
        )
        priority_fetch: list[str] = []
        regular_fetch: list[str] = []
        seen_fetch: set[str] = set()
        for sym in target_symbols:
            canonical = resolve_canonical_symbol(db_path, sym)
            if canonical in seen_fetch:
                continue
            seen_fetch.add(canonical)
            snap = (
                get_snapshot(db_path, canonical, "fundamentals", provider="eodhd", max_age_seconds=ttl_sec)
                if prefer_eod
                else get_snapshot(db_path, canonical, "fundamentals", max_age_seconds=ttl_sec)
            )
            if snap:
                fundamentals_skipped_cached += 1
            elif canonical in yahoo_priority_set:
                priority_fetch.append(canonical)
            else:
                regular_fetch.append(canonical)

        to_fetch = [*priority_fetch, *regular_fetch]
        cap = max(1, min(500, int(max_fundamentals or 40)))
        batch = to_fetch[:cap]
        total_batch = len(batch)
        done_batch = 0
        sem = asyncio.Semaphore(4)

        async def _enrich_one(sym: str) -> bool:
            nonlocal done_batch
            async with sem:
                try:
                    await get_financial_dossier(settings, sym, refresh=False)
                    return True
                except Exception as exc:
                    _logger.debug("Hydratation fondamentale ignorée (%s): %s", sym, exc)
                    return False
                finally:
                    done_batch += 1
                    if on_progress is not None:
                        try:
                            on_progress(done_batch, total_batch, sym)
                        except Exception:
                            pass

        results = await asyncio.gather(*(_enrich_one(s) for s in batch))
        fundamentals_enriched = sum(1 for ok in results if ok)
        fundamentals_errors = sum(1 for ok in results if not ok)

    return {
        "universe_type": u_type,
        "universe_value": u_val or None,
        "symbols_count": len(target_symbols),
        "eod_loaded": eod_loaded,
        "indexed_count": rebuild_res["indexed_count"],
        "fundamentals_enriched": fundamentals_enriched,
        "fundamentals_cached": fundamentals_skipped_cached,
        "fundamentals_errors": fundamentals_errors,
        "coverage": get_screener_coverage(db_path),
    }
