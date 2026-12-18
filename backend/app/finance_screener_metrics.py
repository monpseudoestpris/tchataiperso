"""Métriques quantitatives étendues, normalisation EUR, 31 Scores & Valeurs Intrinsèques du Screener.

Module Sprout extrait pour garder `finance_screener.py` modulaire :
- Convertit la capitalisation et la liquidité moyenne 3 mois (63 séances) en équivalent EUR
  (avec prise en charge native du pence britannique `GBX`/`GBp` ÷ 100 et des paires `.FOREX` en cache).
- Calcule 100 % localement (0 crédit EODHD) l'ensemble des ratios exigés par les 20 presets
  quantitatifs (NCAV, EV/EBIT, EV/FCF, Trésorerie nette/Cap, ROE 5A, FCF/RN, Novy-Marx GP/Assets,
  Shareholder Yield, Couverture des intérêts, Rule of 40, Insiders %, Expansion de marge EBIT,
  FCF/EV, Capex/CFO, Règle de Chowder, Payout FCF & RN, Série de dividendes 5A/10A, P/S, Perf 6M,
  Croissance BPA trimestriel YoY, Piotroski N-1) ainsi que les Valeurs Intrinsèques et les 31 Scores.
"""

from __future__ import annotations

import datetime
import json
import logging
import math
import threading
import time
from pathlib import Path
from typing import Any

from .finance_currency import (
    DEFAULT_FX_TO_EUR,
    SUBUNIT_TO_MAJOR,
    conversion_factor,
    extract_eodhd_reporting_currency,
    is_plausible_fx_to_eur,
    major_currency_and_unit_factor,
    scale_bars_prices,
)
from .finance_dividend_intel import (
    DIVIDEND_EXTENDED_FIELDS,
    compute_dividend_intel_metrics,
)
from .finance_ratio_guards import (
    dec_to_pct,
    first_not_none,
    recent_vec_value,
    safe_margin_pct,
    safe_positive_denom_ratio,
    sanitize_ownership_pct,
    sanitize_positive_multiple,
)
from .finance_screener_presets_uncle_stock import (
    UNCLE_STOCK_EXTENDED_FIELDS,
    compute_uncle_stock_extra_metrics,
)
from .finance_screener_quant_algos import (
    QUANT_ALGO_EXTENDED_FIELDS,
    compute_quant_algo_screener_metrics,
    load_benchmark_weekly_closes,
)
from .finance_statements import (
    compute_interim_yoy_pct,
    compute_ttm_eps,
    compute_ttm_flow,
    latest_interim_balance_date,
    latest_interim_value,
)
from .finance_technicals import normalize_split_adjusted_bars

METRICS_SCHEMA_VERSION = 15
_logger = logging.getLogger("uvicorn.error")
_BACKFILL_LOCK = threading.Lock()
_BACKFILL_RUNNING_PATHS: set[str] = set()

# Taux de conversion de référence vers l'euro (1 unité de devise -> EUR), partagé avec `finance_currency`
_FX_TO_EUR_FALLBACK: dict[str, float] = {
    **DEFAULT_FX_TO_EUR,
    "ZAC": DEFAULT_FX_TO_EUR["ZAR"] * 0.01,
    "ILA": DEFAULT_FX_TO_EUR["ILS"] * 0.01,
}

# Devises exprimées en centimes/pence sur le cours unitaire (mais MarketCap EODHD souvent en devise majeure)
_SUBUNIT_FACTOR: dict[str, tuple[str, float]] = dict(SUBUNIT_TO_MAJOR)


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


def _div(a: float | None, b: float | None) -> float | None:
    if a is None or b is None or b == 0:
        return None
    v = a / b
    return v if math.isfinite(v) else None


def _pct_norm(val: Any) -> float | None:
    v = _num(val)
    if v is None:
        return None
    return round(v * 100.0, 2) if abs(v) <= 2.5 else round(v, 2)


def _clean_vec(series_or_map: Any, dates: list[str] | None = None) -> list[float | None]:
    if isinstance(series_or_map, dict):
        keys = dates if dates else sorted(series_or_map.keys())
        return [_num(series_or_map.get(k)) for k in keys]
    if isinstance(series_or_map, (list, tuple)):
        return [_num(v) for v in series_or_map]
    return []


def _last_valid(vec: list[float | None], back: int = 0) -> float | None:
    return recent_vec_value(vec, back=back, max_stale=1)


def _cagr_pct(vec: list[float | None], years: int, *, min_span: int = 2) -> float | None:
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


def _yoy_pct(vec: list[float | None]) -> float | None:
    valid = [v for v in vec if v is not None]
    if len(valid) < 2 or valid[-2] == 0:
        return None
    return round(((valid[-1] - valid[-2]) / abs(valid[-2])) * 100.0, 2)


_NON_CURRENCY_FOREX_BASES = {"XAU", "XAG", "XPT", "XPD", "XBR", "WTI", "BTC", "ETH"}


def load_fx_to_eur_map(db_path: Path | None = None) -> dict[str, float]:
    """Construit la table `devise -> EUR` en enrichissant la référence avec toutes les paires `.FOREX` locales plausibles."""
    fx = dict(_FX_TO_EUR_FALLBACK)
    if not db_path or not db_path.exists():
        return fx
    try:
        from .finance_warehouse import _connect

        with _connect(db_path) as conn:
            rows = conn.execute(
                """
                SELECT b.symbol, b.close
                FROM finance_eod_bars b
                JOIN (
                    SELECT symbol, MAX(bar_date) AS max_dt
                    FROM finance_eod_bars
                    WHERE symbol LIKE '%.FOREX'
                    GROUP BY symbol
                ) latest ON latest.symbol = b.symbol AND latest.max_dt = b.bar_date
                """
            ).fetchall()

        spot: dict[str, float] = {}
        for r in rows:
            sym = str(r["symbol"] or "").strip().upper()
            c_val = _num(r["close"])
            if sym.endswith(".FOREX") and c_val is not None and c_val > 0:
                spot[sym[:-6]] = float(c_val)

        # 1. Ancrage USD -> EUR (paire directe EURUSD / USDEUR, sinon ratio implicite Or XAUEUR / XAUUSD)
        if "EURUSD" in spot and spot["EURUSD"] > 0:
            cand_usd = 1.0 / spot["EURUSD"]
            if is_plausible_fx_to_eur("USD", cand_usd):
                fx["USD"] = round(cand_usd, 6)
        elif "USDEUR" in spot and is_plausible_fx_to_eur("USD", spot["USDEUR"]):
            fx["USD"] = round(spot["USDEUR"], 6)
        elif "XAUUSD" in spot and "XAUEUR" in spot and spot["XAUUSD"] > 0:
            cand_usd = spot["XAUEUR"] / spot["XAUUSD"]
            if is_plausible_fx_to_eur("USD", cand_usd):
                fx["USD"] = round(cand_usd, 6)

        usd_to_eur = fx["USD"]
        direct_eur: set[str] = set()

        # 2. Paires directes EURXXX (`1 EUR = close XXX`) et XXXEUR (`1 XXX = close EUR`)
        for pair, px in spot.items():
            if len(pair) != 6 or px <= 0:
                continue
            base, quote = pair[:3], pair[3:]
            if base in _NON_CURRENCY_FOREX_BASES or quote in _NON_CURRENCY_FOREX_BASES:
                continue
            if base == "EUR" and quote != "EUR":
                cand = 1.0 / px
                if is_plausible_fx_to_eur(quote, cand):
                    fx[quote] = round(cand, 7)
                    direct_eur.add(quote)
            elif quote == "EUR" and base != "EUR":
                if is_plausible_fx_to_eur(base, px):
                    fx[base] = round(px, 7)
                    direct_eur.add(base)

        # 3. Paires croisées USDXXX / XXXUSD pour les devises sans paire EUR directe en base
        for pair, px in spot.items():
            if len(pair) != 6 or px <= 0:
                continue
            base, quote = pair[:3], pair[3:]
            if base in _NON_CURRENCY_FOREX_BASES or quote in _NON_CURRENCY_FOREX_BASES:
                continue
            if base == "USD" and quote not in ("USD", "EUR") and quote not in direct_eur:
                cand = usd_to_eur / px
                if is_plausible_fx_to_eur(quote, cand):
                    fx[quote] = round(cand, 7)
            elif quote == "USD" and base not in ("USD", "EUR") and base not in direct_eur:
                cand = px * usd_to_eur
                if is_plausible_fx_to_eur(base, cand):
                    fx[base] = round(cand, 7)

        if "CNY" in direct_eur:
            fx["CNH"] = fx["CNY"]
        if "ZAR" in fx:
            fx["ZAC"] = round(fx["ZAR"] * 0.01, 8)
        if "ILS" in fx:
            fx["ILA"] = round(fx["ILS"] * 0.01, 8)
    except Exception as exc:
        _logger.warning("Lecture dynamique des taux FOREX ignorée (conservation table de référence): %s", exc)
    return fx


def convert_amount_to_eur(
    amount: float | None,
    currency: str | None,
    *,
    is_per_share_price: bool = False,
    fx_map: dict[str, float] | None = None,
) -> float | None:
    """Convertit un montant vers l'EUR (fail-closed : renvoie `None` si la devise est inconnue ou invalide)."""
    if amount is None or not math.isfinite(amount):
        return None
    raw_cur = str(currency or "").strip()
    if not raw_cur:
        return None
    rates = fx_map if fx_map is not None else _FX_TO_EUR_FALLBACK
    if raw_cur == "GBp" or raw_cur.upper() in _SUBUNIT_FACTOR:
        maj_cur, sub_f = _SUBUNIT_FACTOR.get(raw_cur.upper(), ("GBP", 0.01))
        base_rate = rates.get(maj_cur)
        if base_rate is None or not math.isfinite(base_rate) or base_rate <= 0:
            _logger.warning("Conversion EUR refusée (fail-closed) : taux manquant pour %s (%s)", raw_cur, maj_cur)
            return None
        factor = (sub_f * base_rate) if is_per_share_price else base_rate
        return amount * factor
    cur_up = raw_cur.upper()
    if cur_up == "EUR":
        return amount
    rate = rates.get(cur_up)
    if rate is None or not math.isfinite(rate) or rate <= 0:
        _logger.warning("Conversion EUR refusée (fail-closed) : devise inconnue ou taux absent pour %s", cur_up)
        return None
    return amount * rate


# ---------------------------------------------------------------------------
# Catalogue déclaratif des nouveaux champs Screener (stockés dans `metrics_json` ou `scores_json`)
# ---------------------------------------------------------------------------

EXTENDED_METRIC_FIELDS: tuple[dict[str, Any], ...] = (
    # Score de rang composite & Momentum relatif
    {"key": "composite_rank_score", "label": "Score de Rang (/100)", "category": "scores", "subgroup": "Ranking Composite", "type": "number", "unit": "index", "storage": "dynamic", "description": "Score de rang centile pondéré du preset actif (0 à 100)"},
    # Taille EUR, Liquidité & Momentum complémentaire
    {"key": "market_cap_eur", "label": "Capitalisation (M€)", "category": "valuation", "subgroup": "Taille & Liquidité", "type": "number", "unit": "millions", "scale": 1e6, "storage": "metrics", "description": "Capitalisation boursière convertie en millions d'euros"},
    {"key": "avg_turnover_3m_eur", "label": "Liquidité moy. 3M (k€/j)", "category": "performance", "subgroup": "Taille & Liquidité", "type": "number", "unit": "thousands", "scale": 1e3, "storage": "metrics", "description": "Volume quotidien moyen échangé sur 3 mois (63 séances) en milliers d'euros"},
    {"key": "change_6m_pct", "label": "Performance 6 Mois (%)", "category": "performance", "subgroup": "Performances", "type": "number", "unit": "pct", "storage": "metrics", "description": "Variation du cours sur 6 mois (~126 séances, %)"},
    {"key": "rs_12m_pct", "label": "Force Relative RS 12M (0–100)", "category": "performance", "subgroup": "Performances", "type": "number", "unit": "index", "storage": "dynamic", "description": "Rang centile de performance 12 mois au sein de l'univers (≥ 75 = top 25 %)"},
    # Multiples de Valorisation étendus (Presets #1, #2, #4, #11, #13, #17, #20)
    {"key": "ev_ebit", "label": "EV / EBIT", "category": "valuation", "subgroup": "Multiples", "type": "number", "unit": "ratio", "storage": "metrics", "description": "Valeur d'entreprise rapportée au résultat opérationnel (EBIT)"},
    {"key": "ev_fcf", "label": "EV / FCF", "category": "valuation", "subgroup": "Multiples", "type": "number", "unit": "ratio", "storage": "metrics", "description": "Valeur d'entreprise rapportée au Free Cash-Flow"},
    {"key": "ps_ratio", "label": "Price / Sales (P/S)", "category": "valuation", "subgroup": "Multiples", "type": "number", "unit": "ratio", "storage": "metrics", "description": "Capitalisation rapportée au chiffre d'affaires"},
    {"key": "p_ncav", "label": "Cap. / NCAV (Graham Net-Net)", "category": "valuation", "subgroup": "Actifs Nets & Cash", "type": "number", "unit": "ratio", "storage": "metrics", "description": "Capitalisation / (Actif courant − Passif total) ; ≤ 0,67 = Net-Net Graham"},
    {"key": "net_cash_to_mcap_pct", "label": "Trésorerie nette / Cap. (%)", "category": "valuation", "subgroup": "Actifs Nets & Cash", "type": "number", "unit": "pct", "storage": "metrics", "description": "(Trésorerie & placements CT − Dette totale) / Capitalisation (%)"},
    {"key": "fcf_ev_yield_pct", "label": "FCF Yield sur EV (%)", "category": "valuation", "subgroup": "Rendements Cash", "type": "number", "unit": "pct", "storage": "metrics", "description": "Free Cash-Flow rapporté à la Valeur d'Entreprise (FCF / EV, %)"},
    {"key": "buyback_yield_pct", "label": "Buyback Yield (%)", "category": "valuation", "subgroup": "Rendements Cash", "type": "number", "unit": "pct", "storage": "metrics", "description": "Rachats nets d'actions rapportés à la capitalisation (%)"},
    {"key": "shareholder_yield_pct", "label": "Shareholder Yield (%)", "category": "valuation", "subgroup": "Rendements Cash", "type": "number", "unit": "pct", "storage": "metrics", "description": "Rendement actionnaire global : Dividende (%) + Buyback net (%)"},
    # Valeurs Intrinsèques & Coût du Capital (Page 3 — 20 chapitres)
    {"key": "iv_corrected", "label": "Valeur Intrinsèque Corrigée", "category": "scores", "subgroup": "Valeurs Intrinsèques", "type": "number", "unit": "currency", "storage": "metrics", "description": "Valeur intrinsèque globale pondérée (mode indépendant corrigé)"},
    {"key": "iv_unclestock", "label": "Valeur Intrinsèque (Standard)", "category": "scores", "subgroup": "Valeurs Intrinsèques", "type": "number", "unit": "currency", "storage": "metrics", "description": "Valeur intrinsèque globale pondérée (13 composantes littérales)"},
    {"key": "price_to_iv", "label": "Cours / Valeur Intrinsèque", "category": "scores", "subgroup": "Valeurs Intrinsèques", "type": "number", "unit": "ratio", "storage": "metrics", "description": "Ratio Prix / Valeur Intrinsèque (< 1 = décote)"},
    {"key": "wacc_pct", "label": "WACC (%)", "category": "scores", "subgroup": "Valeurs Intrinsèques", "type": "number", "unit": "pct", "storage": "metrics", "description": "Coût moyen pondéré du capital (%)"},
    {"key": "economic_spread_pct", "label": "Economic Spread ROIC−WACC (%)", "category": "scores", "subgroup": "Valeurs Intrinsèques", "type": "number", "unit": "pct", "storage": "metrics", "description": "Création de valeur nette : ROIC moins WACC (%)"},
    {"key": "iv_dcf_fcf", "label": "IV · DCF FCF", "category": "scores", "subgroup": "Valeurs Intrinsèques", "type": "number", "unit": "currency", "storage": "metrics", "description": "Valeur intrinsèque par action selon le DCF Free Cash-Flow"},
    {"key": "iv_buffett", "label": "IV · Buffett (DDM + BV)", "category": "scores", "subgroup": "Valeurs Intrinsèques", "type": "number", "unit": "currency", "storage": "metrics", "description": "Valeur intrinsèque Buffett (10 ans dividendes + valeur comptable)"},
    {"key": "iv_residual_income", "label": "IV · Residual Income", "category": "scores", "subgroup": "Valeurs Intrinsèques", "type": "number", "unit": "currency", "storage": "metrics", "description": "Valeur intrinsèque selon le modèle de profit résiduel"},
    {"key": "iv_graham_formula", "label": "IV · Formule de Graham", "category": "scores", "subgroup": "Valeurs Intrinsèques", "type": "number", "unit": "currency", "storage": "metrics", "description": "Valeur intrinsèque selon la formule de croissance de Benjamin Graham"},
    {"key": "iv_graham_number", "label": "IV · Nombre de Graham", "category": "scores", "subgroup": "Valeurs Intrinsèques", "type": "number", "unit": "currency", "storage": "metrics", "description": "Racine(22,5 × BPA × Actif net tangible par action)"},
    {"key": "iv_epv", "label": "IV · EPV (Greenwald)", "category": "scores", "subgroup": "Valeurs Intrinsèques", "type": "number", "unit": "currency", "storage": "metrics", "description": "Earnings Power Value des capitaux propres par action"},
    {"key": "iv_lynch", "label": "IV · Peter Lynch", "category": "scores", "subgroup": "Valeurs Intrinsèques", "type": "number", "unit": "currency", "storage": "metrics", "description": "Valeur intrinsèque selon la règle PEG = 1 de Peter Lynch"},
    {"key": "iv_value_driver", "label": "IV · Value Driver (McKinsey)", "category": "scores", "subgroup": "Valeurs Intrinsèques", "type": "number", "unit": "currency", "storage": "metrics", "description": "Valeur intrinsèque selon la formule McKinsey Cash-NOPAT / CROIC"},
    # Qualité, Marges, Croissance, Bilan & Dividendes (Presets #5..#19)
    {"key": "roe_5y_avg_pct", "label": "ROE moyen 5A (%)", "category": "quality", "subgroup": "Rentabilité & Moat", "type": "number", "unit": "pct", "storage": "metrics", "description": "Rentabilité moyenne des capitaux propres sur 5 exercices (%)"},
    {"key": "gp_to_assets_pct", "label": "Gross Profit / Actifs (Novy-Marx %)", "category": "quality", "subgroup": "Rentabilité & Moat", "type": "number", "unit": "pct", "storage": "metrics", "description": "Marge brute rapportée aux actifs totaux moyens (%)"},
    {"key": "gross_margin_pct", "label": "Marge brute (%)", "category": "quality", "subgroup": "Rentabilité & Moat", "type": "number", "unit": "pct", "storage": "metrics", "description": "Marge brute sur chiffre d'affaires (%)"},
    {"key": "fcf_margin_pct", "label": "Marge FCF (%)", "category": "quality", "subgroup": "Rentabilité & Moat", "type": "number", "unit": "pct", "storage": "metrics", "description": "Free Cash-Flow / Chiffre d'affaires (%)"},
    {"key": "fcf_to_ni_pct", "label": "Conversion FCF / Résultat net (%)", "category": "quality", "subgroup": "Rentabilité & Moat", "type": "number", "unit": "pct", "storage": "metrics", "description": "Taux de conversion du bénéfice comptable en FCF réel (%)"},
    {"key": "capex_to_cfo_pct", "label": "Capex / Cash-Flow Op. (%)", "category": "quality", "subgroup": "Rentabilité & Moat", "type": "number", "unit": "pct", "storage": "metrics", "description": "Intensité capitalistique : Capex rapporté au flux opérationnel (%)"},
    {"key": "op_margin_3y_avg_pct", "label": "Marge EBIT moy. 3A (%)", "category": "quality", "subgroup": "Rentabilité & Moat", "type": "number", "unit": "pct", "storage": "metrics", "description": "Marge opérationnelle moyenne sur les 3 derniers exercices (%)"},
    {"key": "ebit_margin_exp_3y_pts", "label": "Expansion Marge EBIT vs 3A (pts)", "category": "quality", "subgroup": "Croissance & GARP", "type": "number", "unit": "pct", "storage": "metrics", "description": "Écart en points entre la marge EBIT actuelle et sa moyenne 3 ans"},
    {"key": "rule_of_40_pct", "label": "Rule of 40 (Croiss. CA + Marge FCF %)", "category": "quality", "subgroup": "Croissance & GARP", "type": "number", "unit": "pct", "storage": "metrics", "description": "Somme de la croissance CA YoY (%) et de la marge FCF (%)"},
    {"key": "rev_yoy_pct", "label": "Croissance CA YoY (%)", "category": "quality", "subgroup": "Croissance & GARP", "type": "number", "unit": "pct", "comparable": True, "compare_group": "growth", "storage": "metrics", "description": "Croissance annuelle du chiffre d'affaires sur 1 an (%)"},
    {"key": "ebit_yoy_pct", "label": "Croissance EBIT YoY (%)", "category": "quality", "subgroup": "Croissance & GARP", "type": "number", "unit": "pct", "comparable": True, "compare_group": "growth", "storage": "metrics", "description": "Croissance annuelle du résultat opérationnel EBIT sur 1 an (%)"},
    {"key": "eps_q_yoy_pct", "label": "Croissance BPA trim. YoY (%)", "category": "quality", "subgroup": "Croissance & GARP", "type": "number", "unit": "pct", "storage": "metrics", "description": "Croissance YoY du bénéfice par action sur le dernier trimestre (%)"},
    {"key": "eps_cagr_5y_pct", "label": "TCAM BPA 5A (%/an)", "category": "quality", "subgroup": "Croissance & GARP", "type": "number", "unit": "pct", "storage": "metrics", "description": "Taux de croissance annuel moyen du BPA sur 5 ans (%)"},
    {"key": "rev_cagr_5y_pct", "label": "TCAM CA 5A (%/an)", "category": "quality", "subgroup": "Croissance & GARP", "type": "number", "unit": "pct", "storage": "metrics", "description": "Taux de croissance annuel moyen du CA sur 5 ans (%)"},
    {"key": "fcf_ttm_m", "label": "FCF TTM (M€)", "category": "quality", "subgroup": "Bilan & Sécurité", "type": "number", "unit": "ratio", "storage": "metrics", "description": "Free Cash-Flow annuel / TTM converti en millions d'euros (> 0 = positif)"},
    {"key": "net_debt_m", "label": "Dette nette (M€)", "category": "quality", "subgroup": "Bilan & Sécurité", "type": "number", "unit": "ratio", "storage": "metrics", "description": "Dette nette convertie en millions d'euros (≤ 0 = trésorerie nette positive)"},
    {"key": "interest_coverage", "label": "Couverture intérêts (EBIT/Int.)", "category": "quality", "subgroup": "Bilan & Sécurité", "type": "number", "unit": "ratio", "storage": "metrics", "description": "EBIT divisé par la charge d'intérêts (99× si zéro dette et EBIT > 0)"},
    {"key": "shares_change_3y_pct", "label": "Variation actions 3A (%)", "category": "quality", "subgroup": "Actionnariat & Rachats", "type": "number", "unit": "pct", "storage": "metrics", "description": "Variation totale du nombre d'actions sur 3 ans (≤ 0 % = zéro dilution)"},
    {"key": "shares_cagr_3y_pct", "label": "TCAM actions diluées 3A (%/an)", "category": "quality", "subgroup": "Actionnariat & Rachats", "type": "number", "unit": "pct", "storage": "metrics", "description": "Variation annualisée des actions diluées sur 3 ans (≤ -3 % = rachats ≥ 3 %/an)"},
    {"key": "insiders_pct", "label": "Détention Initiés / Insiders (%)", "category": "quality", "subgroup": "Actionnariat & Rachats", "type": "number", "unit": "pct", "storage": "metrics", "description": "Part du capital détenue par le management et les initiés (%)"},
    {"key": "institutions_pct", "label": "Détention Institutionnels (%)", "category": "quality", "subgroup": "Actionnariat & Rachats", "type": "number", "unit": "pct", "storage": "metrics", "description": "Part du capital détenue par les investisseurs institutionnels (%)"},
    {"key": "ebit_pos_3y", "label": "EBIT positif 3 ans de suite", "category": "quality", "subgroup": "Régularité", "type": "signal", "options": [{"value": 1, "label": "Oui (3 ans > 0)"}, {"value": 0, "label": "Non"}], "storage": "metrics", "description": "Vrai (1) si l'EBIT est strictement positif sur chacun des 3 derniers exercices"},
    {"key": "ni_pos_5y", "label": "Résultat net positif 5 ans", "category": "quality", "subgroup": "Régularité", "type": "signal", "options": [{"value": 1, "label": "Oui (5 ans > 0)"}, {"value": 0, "label": "Non"}], "storage": "metrics", "description": "Vrai (1) si le résultat net est strictement positif 5 exercices consécutifs"},
    {"key": "fcf_pos_5y", "label": "FCF positif 5 ans de suite", "category": "quality", "subgroup": "Régularité", "type": "signal", "options": [{"value": 1, "label": "Oui (5 ans > 0)"}, {"value": 0, "label": "Non"}], "storage": "metrics", "description": "Vrai (1) si le Free Cash-Flow est positif sur chacune des 5 dernières années"},
    # Dividendes & Rendement Cash-Flow (Presets #14, #15, #16)
    {"key": "div_cagr_5y_pct", "label": "TCAM Dividende 5A (%/an)", "category": "quality", "subgroup": "Dividendes", "type": "number", "unit": "pct", "storage": "metrics", "description": "Croissance annuelle composée du dividende par action sur 5 ans (%)"},
    {"key": "chowder_score", "label": "Score de Chowder (Rdt + TCAM 5A)", "category": "quality", "subgroup": "Dividendes", "type": "number", "unit": "pct", "storage": "metrics", "description": "Rendement dividende (%) + TCAM dividende 5 ans (%)"},
    {"key": "fcf_payout_pct", "label": "FCF Payout Ratio (%)", "category": "quality", "subgroup": "Dividendes", "type": "number", "unit": "pct", "storage": "metrics", "description": "Dividendes versés / Free Cash-Flow (%)"},
    {"key": "payout_ratio_pct", "label": "Payout Ratio sur RN (%)", "category": "quality", "subgroup": "Dividendes", "type": "number", "unit": "pct", "storage": "metrics", "description": "Dividendes versés / Résultat net (%)"},
    {"key": "div_no_cut_10y", "label": "0 baisse de dividende (10 ans)", "category": "quality", "subgroup": "Dividendes", "type": "signal", "options": [{"value": 1, "label": "Oui (aucune coupe)"}, {"value": 0, "label": "Non"}], "storage": "metrics", "description": "Vrai (1) si le dividende annuel n'a subi aucune baisse sur 10 ans"},
    {"key": "div_up_5y", "label": "Hausse dividende 5 ans consécutifs", "category": "quality", "subgroup": "Dividendes", "type": "signal", "options": [{"value": 1, "label": "Oui (5 hausses)"}, {"value": 0, "label": "Non"}], "storage": "metrics", "description": "Vrai (1) si le dividende par action a progressé 5 années consécutives"},
    # Piotroski N-1 (Preset #19)
    {"key": "piotroski_f_prev", "label": "Piotroski F-Score (N-1)", "category": "scores", "subgroup": "Scores Fondamentaux", "type": "number", "unit": "score9", "comparable": True, "compare_group": "piotroski", "storage": "metrics", "description": "Piotroski F-Score de l'exercice précédent (N-1)"},
    {"key": "piotroski_f_delta", "label": "Variation Piotroski (N vs N-1)", "category": "scores", "subgroup": "Scores Fondamentaux", "type": "number", "unit": "ratio", "storage": "metrics", "description": "Évolution sur 1 an du Piotroski F-Score (> 0 = redressement)"},
    *UNCLE_STOCK_EXTENDED_FIELDS,
    *QUANT_ALGO_EXTENDED_FIELDS,
    *DIVIDEND_EXTENDED_FIELDS,
)

# Les 29 Scores numériques Uncle Stock exposés dans l'interface et les filtres du Screener
EXTENDED_SCORE_FIELDS: tuple[dict[str, Any], ...] = (
    {"key": "score:uncle_stock_score", "label": "Score Global Fondamental (/100)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "index", "storage": "scores", "description": "Score global GARP sur 100"},
    {"key": "score:quality_score", "label": "Quality Score (/100)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "index", "storage": "scores", "description": "Score de qualité opérationnelle et croissance durable (/100)"},
    {"key": "score:value_score", "label": "Value Score (/100)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "index", "storage": "scores", "description": "Score composite de valorisation (Yield + Balance Value, /100)"},
    {"key": "score:yield_score", "label": "Yield Score (/100)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "index", "storage": "scores", "description": "Attractivité des rendements bénéficiaires, cash et payout (/100)"},
    {"key": "score:balance_score", "label": "Balance Score (/100)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "index", "storage": "scores", "description": "Score combiné de solidité et décote patrimoniale (/100)"},
    {"key": "score:balance_value_score", "label": "Balance Value Score (/100)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "index", "storage": "scores", "description": "Valorisation du cours face aux actifs nets du bilan (/100)"},
    {"key": "score:financial_health_score", "label": "Financial Health (/100)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "index", "storage": "scores", "description": "Santé financière (liquidité, levier, couverture et Ohlson, /100)"},
    {"key": "score:growth_rate", "label": "Growth Rate (%)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "pct", "storage": "scores", "description": "Taux de croissance composite médian (%)"},
    {"key": "score:predictability_score", "label": "Predictability (/100)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "index", "storage": "scores", "description": "Régularité linéaire R² du CA, résultat op. et marge brute (/100)"},
    {"key": "score:is_undervalued", "label": "Is Undervalued (Décoté)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "signal", "options": [{"value": 1, "label": "Oui (P/B < 1 ou P/IV < 1)"}, {"value": 0, "label": "Non"}], "storage": "scores", "description": "Indicateur booléen de sous-évaluation (P/B < 1 ou Cours < IV)"},
    {"key": "score:trap_score", "label": "Trap Score (/12)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "ratio", "storage": "scores", "description": "Compteur d'alertes Value Trap (0 à 12, plus bas = plus sûr)"},
    {"key": "score:piotroski_f_score", "label": "Piotroski continu (/10)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "ratio", "storage": "scores", "description": "Piotroski F-Score enrichi de sa fraction continue"},
    {"key": "score:mohanram_g_score", "label": "Mohanram G-Score (/7)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "ratio", "storage": "scores", "description": "Score de solidité des valeurs de croissance de Partha Mohanram"},
    {"key": "score:montier_c_score", "label": "Montier C-Score (/6)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "ratio", "storage": "scores", "description": "Signaux de dégradation comptable de James Montier (0 à 6, bas = sain)"},
    {"key": "score:levermann_score", "label": "Levermann Score (pts)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "ratio", "storage": "scores", "description": "Score multicritère de Susan Levermann (≥ +4 = achat)"},
    {"key": "score:company_score", "label": "Company Score (/5)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "ratio", "storage": "scores", "description": "Synthèse sur 5 piliers (marge nette, rCAGR, ROE, Equity ratio, CF cov.)"},
    {"key": "score:oshaughnessy_vc3", "label": "O'Shaughnessy VC3 (/100)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "index", "storage": "scores", "description": "Value Composite Three de James O'Shaughnessy (/100)"},
    {"key": "score:greenblatt_score", "label": "Greenblatt Score (/100)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "index", "storage": "scores", "description": "Score combiné EBIT Yield & ROCE Greenblatt (/100)"},
    {"key": "score:pim_van_vliet_score", "label": "Pim Van Vliet (/100)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "index", "storage": "scores", "description": "Score Conservateur (Faible volatilité + Shareholder Yield + Momentum)"},
    {"key": "score:erp5_score", "label": "ERP5 Score (/100)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "index", "storage": "scores", "description": "Score MFIE Capital (EBIT yield, ROCE, ROCE 5A, Book/Market)"},
    {"key": "score:slater_score", "label": "Slater Score (/100)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "index", "storage": "scores", "description": "Score Zulu de Jim Slater ciblant les small-caps GARP"},
    {"key": "score:altman_z_score", "label": "Altman Z-Score", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "ratio", "storage": "scores", "description": "Score de solvabilité d'Edward Altman (> 3 = zone sûre)"},
    {"key": "score:ohlson_o_score", "label": "Ohlson O-Score (Prob. %)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "pct", "storage": "scores", "description": "Probabilité de défaut à 2 ans selon James Ohlson (< 10 % = sain)"},
    {"key": "score:beneish_m_score", "label": "Beneish M-Score", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "ratio", "storage": "scores", "description": "Indice anti-manipulation comptable de Messod Beneish (≤ -1,78 = sain)"},
    {"key": "score:dechow_f_score", "label": "Dechow F-Score", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "ratio", "storage": "scores", "description": "Risque d'anomalie comptable de Patricia Dechow (< 1,0 = normal)"},
    {"key": "score:esg_score", "label": "ESG Total (/100)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "index", "storage": "scores", "description": "Score ESG global (si publié dans le flux EODHD)"},
    {"key": "score:environment_score", "label": "Environnement (/100)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "index", "storage": "scores", "description": "Pilier Environnemental ESG"},
    {"key": "score:social_score", "label": "Social (/100)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "index", "storage": "scores", "description": "Pilier Social ESG"},
    {"key": "score:governance_score", "label": "Gouvernance (/100)", "category": "scores", "subgroup": "31 Scores Fondamentaux", "type": "number", "unit": "index", "storage": "scores", "description": "Pilier Gouvernance ESG"},
)

METRICS_JSON_KEYS: frozenset[str] = frozenset(
    f["key"] for f in EXTENDED_METRIC_FIELDS if f.get("storage") == "metrics"
)


def _annual_dividends_per_share(
    dividends_list: list[dict[str, Any]] | None,
    ann_div_paid: list[float | None],
    ann_shares: list[float | None],
    dates: list[str] | None,
    *,
    trading_currency: str = "",
    reporting_currency: str = "",
    fx_map: dict[str, float] | None = None,
    current_year: int | None = None,
) -> list[float]:
    """Reconstruit la série annuelle chronologique dense de dividendes par action (en `reporting_currency`, avec `0.0` sur les années suspendues)."""
    last_fy_yr = 0
    if dates:
        for ds_fy in reversed(dates):
            s_fy = str(ds_fy or "")[:4]
            if len(s_fy) == 4 and s_fy.isdigit():
                last_fy_yr = int(s_fy)
                break
    cal_yr_now = current_year if current_year is not None else datetime.date.today().year

    if dividends_list:
        by_yr: dict[int, float] = {}
        for d in dividends_list:
            ds = str(d.get("date") or "")[:10]
            val = _num(d.get("value"))
            if len(ds) >= 4 and val is not None and val > 0:
                try:
                    yr = int(ds[:4])
                except ValueError:
                    continue
                d_cur = str(d.get("currency") or trading_currency or "").strip()
                if d_cur and reporting_currency:
                    conv = conversion_factor(d_cur, reporting_currency, from_is_per_share_price=True, fx_map=fx_map)
                    if conv is not None and conv > 0:
                        val = val * conv
                by_yr[yr] = by_yr.get(yr, 0.0) + val
        if by_yr:
            yrs_sorted = sorted(by_yr.keys())
            # N'exclure que l'année civile en cours non clôturée (postérieure au dernier exercice annuel publié) si partielle
            is_unclosed_ytd = (
                (last_fy_yr > 0 and yrs_sorted[-1] > last_fy_yr)
                or (last_fy_yr == 0 and yrs_sorted[-1] >= cal_yr_now)
            )
            if len(yrs_sorted) >= 2 and is_unclosed_ytd and by_yr[yrs_sorted[-1]] < 0.7 * by_yr[yrs_sorted[-2]]:
                yrs_sorted = yrs_sorted[:-1]
            start_yr = yrs_sorted[0]
            end_yr = max(yrs_sorted[-1], last_fy_yr)
            if end_yr > start_yr:
                return [round(by_yr.get(y, 0.0), 6) for y in range(start_yr, end_yr + 1)]

    out: list[float] = []
    n = min(len(ann_div_paid), len(ann_shares))
    for i in range(n):
        dp = ann_div_paid[i]
        sh = ann_shares[i]
        if dp is not None and sh and sh > 0:
            out.append(max(0.0, abs(dp) / sh))
        elif sh and sh > 0 and out:
            out.append(0.0)
    return out


def compute_extended_screener_metrics(
    *,
    symbol: str = "",
    currency: str,
    reporting_currency: str | None = None,
    sector: str = "",
    industry: str = "",
    price: float | None,
    market_cap: float | None,
    dividend_yield_pct: float | None,
    op_margin_pct: float | None,
    roic_pct: float | None,
    piotroski_f: float | None,
    altman_z: float | None = None,
    bars: list[dict[str, Any]] | None,
    ann_series: dict[str, Any] | None,
    ann_dates: list[str] | None,
    qtr_series: dict[str, Any] | None = None,
    qtr_dates: list[str] | None = None,
    annual_tables: dict[str, Any] | None = None,
    intrinsic_valuation: dict[str, Any] | None = None,
    uncle_stock_scores: dict[str, Any] | None = None,
    eod_fund: dict[str, Any] | None = None,
    yahoo_sum: dict[str, Any] | None = None,
    dividends_list: list[dict[str, Any]] | None = None,
    fx_map: dict[str, float] | None = None,
    benchmark_weekly: dict[str, float] | None = None,
) -> dict[str, Any]:
    """Calcule le dictionnaire `metrics_json` complet pour une ligne `finance_screener_snapshots`."""
    rates = fx_map or _FX_TO_EUR_FALLBACK
    out: dict[str, Any] = {"__v": METRICS_SCHEMA_VERSION}

    # 1. Taille EUR, Liquidité 3M (63 séances) & Performance 6M
    mcap_eur = convert_amount_to_eur(market_cap, currency, is_per_share_price=False, fx_map=rates)
    out["market_cap_eur"] = _round_opt(mcap_eur, 0)

    closes: list[float] = []
    turnovers_63: list[float] = []
    if bars:
        norm_bars = normalize_split_adjusted_bars(bars)
        for b in norm_bars:
            c_adj = _num(b.get("adjusted_close") or b.get("close"))
            c_raw = _num(b.get("raw_close") or b.get("close")) or c_adj
            v_bar = _num(b.get("volume"))
            if c_adj is not None and c_adj > 0:
                closes.append(c_adj)
            if c_raw is not None and c_raw > 0 and v_bar is not None and v_bar >= 0:
                turnovers_63.append(c_raw * v_bar)
        turnovers_63 = turnovers_63[-63:]

    if turnovers_63:
        avg_turn_local = sum(turnovers_63) / len(turnovers_63)
        turn_eur = convert_amount_to_eur(avg_turn_local, currency, is_per_share_price=True, fx_map=rates)
        out["avg_turnover_3m_eur"] = _round_opt(turn_eur, 0)
    else:
        out["avg_turnover_3m_eur"] = None

    cur_p = price if (price is not None and price > 0) else (closes[-1] if closes else None)
    if len(closes) >= 126 and cur_p and closes[-126] > 0:
        out["change_6m_pct"] = _round_opt(((cur_p / closes[-126]) - 1.0) * 100.0, 2)
    else:
        out["change_6m_pct"] = None

    # 2. Extraction des séries annuelles et EODHD
    hl = (eod_fund or {}).get("Highlights") or {}
    val_eod = (eod_fund or {}).get("Valuation") or {}
    sh_st = (eod_fund or {}).get("SharesStats") or {}
    holders_eod = (eod_fund or {}).get("Holders") or {}
    y_stat = (yahoo_sum or {}).get("defaultKeyStatistics") or {}
    y_hold = (yahoo_sum or {}).get("majorHoldersBreakdown") or {}

    dates = ann_dates or []
    ann = ann_series or {}
    rev_l = _clean_vec(ann.get("TotalRevenue"), dates)
    gp_l = _clean_vec(ann.get("GrossProfit"), dates)
    cost_l = _clean_vec(ann.get("CostOfRevenue"), dates)
    opinc_l = _clean_vec(ann.get("OperatingIncome"), dates)
    ebit_raw_l = _clean_vec(ann.get("EBIT"), dates)
    ebitda_l = _clean_vec(ann.get("EBITDA"), dates)
    ni_l = _clean_vec(ann.get("NetIncome"), dates)
    eps_l = _clean_vec(ann.get("DilutedEPS"), dates)
    cfo_l = _clean_vec(ann.get("OperatingCashFlow"), dates)
    capex_l = _clean_vec(ann.get("CapitalExpenditure"), dates)
    fcf_raw_l = _clean_vec(ann.get("FreeCashFlow"), dates)
    assets_l = _clean_vec(ann.get("TotalAssets"), dates)
    ca_l = _clean_vec(ann.get("CurrentAssets"), dates)
    liab_l = _clean_vec(ann.get("TotalLiabilitiesNetMinorityInterest"), dates)
    cash_st_l = _clean_vec(ann.get("CashCashEquivalentsAndShortTermInvestments"), dates)
    cash_eq_l = _clean_vec(ann.get("CashAndCashEquivalents"), dates)
    tot_debt_l = _clean_vec(ann.get("TotalDebt"), dates)
    st_debt_l = _clean_vec(ann.get("ShortTermDebt"), dates)
    lt_debt_l = _clean_vec(ann.get("LongTermDebt"), dates)
    net_debt_raw_l = _clean_vec(ann.get("NetDebt"), dates)
    eq_l = _clean_vec(ann.get("StockholdersEquity"), dates)
    shares_c_l = _clean_vec(ann.get("CommonStockSharesOutstanding"), dates)
    shares_d_l = _clean_vec(ann.get("DilutedAverageShares"), dates)
    div_paid_l = _clean_vec(ann.get("CashDividendsPaid"), dates)
    repurch_l = _clean_vec(ann.get("RepurchaseOfCapitalStock"), dates)
    stock_iss_l = _clean_vec(ann.get("eod_cashflow_netIssuanceOfCommonStock"), dates)
    int_exp_l = _clean_vec(ann.get("InterestExpense"), dates)

    n = len(dates)
    ebit_l: list[float | None] = []
    fcf_l: list[float | None] = []
    gp_eff_l: list[float | None] = []
    cash_eff_l: list[float | None] = []
    debt_eff_l: list[float | None] = []
    shares_eff_l: list[float | None] = []
    op_m_series: list[float | None] = []
    roe_series: list[float | None] = []

    for i in range(n):
        r_i = rev_l[i] if i < len(rev_l) else None
        gp_i = gp_l[i] if i < len(gp_l) else None
        c_i = cost_l[i] if i < len(cost_l) else None
        if gp_i is None and r_i is not None and c_i is not None:
            gp_i = r_i - abs(c_i)
        gp_eff_l.append(gp_i)

        oi_i = opinc_l[i] if i < len(opinc_l) else None
        eb_i = (ebit_raw_l[i] if i < len(ebit_raw_l) else None)
        if eb_i is None:
            eb_i = oi_i
        ebit_l.append(eb_i)

        cfo_i = cfo_l[i] if i < len(cfo_l) else None
        cap_i = capex_l[i] if i < len(capex_l) else None
        f_i = fcf_raw_l[i] if i < len(fcf_raw_l) else None
        if f_i is None and cfo_i is not None and cap_i is not None:
            f_i = cfo_i - abs(cap_i)
        fcf_l.append(f_i)

        csh_i = (cash_st_l[i] if i < len(cash_st_l) else None)
        if csh_i is None and i < len(cash_eq_l):
            csh_i = cash_eq_l[i]
        cash_eff_l.append(csh_i)

        td_i = tot_debt_l[i] if i < len(tot_debt_l) else None
        if td_i is None:
            sd_i = st_debt_l[i] if i < len(st_debt_l) else None
            ld_i = lt_debt_l[i] if i < len(lt_debt_l) else None
            if sd_i is not None or ld_i is not None:
                td_i = (sd_i or 0.0) + (ld_i or 0.0)
            elif (assets_l[i] if i < len(assets_l) else None) is not None:
                td_i = 0.0
        debt_eff_l.append(td_i)

        sh_d = shares_d_l[i] if i < len(shares_d_l) else None
        sh_c = shares_c_l[i] if i < len(shares_c_l) else None
        shares_eff_l.append(sh_d if sh_d is not None else sh_c)

        a_i = assets_l[i] if i < len(assets_l) else None
        op_m_series.append(safe_margin_pct(eb_i, r_i, total_assets=a_i, max_abs_pct=1_000.0))

        ni_i = ni_l[i] if i < len(ni_l) else None
        eq_i = eq_l[i] if i < len(eq_l) else None
        eq_prev = eq_l[i - 1] if (i > 0 and i - 1 < len(eq_l)) else None
        avg_eq = ((eq_i + eq_prev) / 2.0) if (eq_i is not None and eq_prev is not None) else eq_i
        if ni_i is not None and avg_eq and avg_eq > 0:
            roe_series.append((ni_i / avg_eq) * 100.0)
        else:
            roe_series.append(None)

    last_ann_dt = dates[-1] if dates else None
    ttm_rev = compute_ttm_flow(qtr_series, "TotalRevenue", ann_series=ann_series, not_before=last_ann_dt, strictly_after=True, round_digits=2)
    ttm_gp = compute_ttm_flow(qtr_series, "GrossProfit", ann_series=ann_series, not_before=last_ann_dt, strictly_after=True, round_digits=2)
    ttm_ebit = compute_ttm_flow(qtr_series, "EBIT", ann_series=ann_series, not_before=last_ann_dt, strictly_after=True, round_digits=2)
    if ttm_ebit is None:
        ttm_ebit = compute_ttm_flow(qtr_series, "OperatingIncome", ann_series=ann_series, not_before=last_ann_dt, strictly_after=True, round_digits=2)
    ttm_ebitda = compute_ttm_flow(qtr_series, "EBITDA", ann_series=ann_series, not_before=last_ann_dt, strictly_after=True, round_digits=2)
    ttm_ni = compute_ttm_flow(qtr_series, "NetIncome", ann_series=ann_series, not_before=last_ann_dt, strictly_after=True, round_digits=2)
    ttm_cfo = compute_ttm_flow(qtr_series, "OperatingCashFlow", ann_series=ann_series, not_before=last_ann_dt, strictly_after=True, round_digits=2)
    ttm_capex = compute_ttm_flow(qtr_series, "CapitalExpenditure", ann_series=ann_series, not_before=last_ann_dt, strictly_after=True, round_digits=2)
    ttm_fcf = compute_ttm_flow(qtr_series, "FreeCashFlow", ann_series=ann_series, not_before=last_ann_dt, strictly_after=True, round_digits=2)
    if ttm_fcf is None and ttm_cfo is not None and ttm_capex is not None:
        ttm_fcf = round(ttm_cfo - abs(ttm_capex), 2)

    cur_rev = ttm_rev if ttm_rev is not None else (_last_valid(rev_l) or _num(hl.get("RevenueTTM")))
    cur_gp = ttm_gp if ttm_gp is not None else (_last_valid(gp_eff_l) or _num(hl.get("GrossProfitTTM")))
    cur_ebit = ttm_ebit if ttm_ebit is not None else (_last_valid(ebit_l) or _num(hl.get("OperatingIncomeTTM")))
    cur_ni = ttm_ni if ttm_ni is not None else _last_valid(ni_l)
    cur_cfo = ttm_cfo if ttm_cfo is not None else _last_valid(cfo_l)
    cur_capex = ttm_capex if ttm_capex is not None else _last_valid(capex_l)
    cur_fcf = ttm_fcf if ttm_fcf is not None else _last_valid(fcf_l)

    interim_dt = latest_interim_balance_date(qtr_series, after_date=last_ann_dt)

    def _bal(key: str, ann_fallback: float | None) -> float | None:
        q_v = latest_interim_value(qtr_series, key, target_date=interim_dt)
        return q_v if q_v is not None else ann_fallback

    ann_cur_assets = _last_valid(assets_l)
    cur_assets = _bal("TotalAssets", ann_cur_assets)
    prev_assets = ann_cur_assets if (interim_dt and ann_cur_assets is not None) else _last_valid(assets_l, 1)
    avg_assets = ((cur_assets + prev_assets) / 2.0) if (cur_assets is not None and prev_assets is not None) else cur_assets
    cur_ca = _bal("CurrentAssets", _last_valid(ca_l))
    cur_liab = _bal("TotalLiabilitiesNetMinorityInterest", _last_valid(liab_l))
    q_cash_st = latest_interim_value(qtr_series, "CashCashEquivalentsAndShortTermInvestments", target_date=interim_dt)
    if q_cash_st is None:
        q_cash_st = latest_interim_value(qtr_series, "CashAndCashEquivalents", target_date=interim_dt)
    cur_cash = q_cash_st if q_cash_st is not None else _last_valid(cash_eff_l)
    cur_debt = _bal("TotalDebt", _last_valid(debt_eff_l))
    cur_nd_raw = _bal("NetDebt", _last_valid(net_debt_raw_l))
    cur_net_debt = cur_nd_raw if cur_nd_raw is not None else (
        ((cur_debt or 0.0) - (cur_cash or 0.0)) if (cur_debt is not None or cur_cash is not None) else None
    )
    cur_eq_interim = _bal("StockholdersEquity", _last_valid(eq_l))
    q_gw_int = latest_interim_value(qtr_series, "GoodwillAndIntangibleAssets", target_date=interim_dt)
    ann_gw_int = _last_valid(_clean_vec(ann.get("GoodwillAndIntangibleAssets"), dates))
    if interim_dt and cur_eq_interim is not None:
        if q_gw_int is not None or ann_gw_int is None:
            cur_tbv_interim = latest_interim_value(qtr_series, "eod_balance_netTangibleAssets", target_date=interim_dt)
            if cur_tbv_interim is None:
                cur_tbv_interim = cur_eq_interim - (q_gw_int or 0.0)
        else:
            cur_tbv_interim = cur_eq_interim - ann_gw_int
    else:
        cur_tbv_interim = None
    cur_cash_eq_interim = latest_interim_value(qtr_series, "CashAndCashEquivalents", target_date=interim_dt)
    cur_ar_interim = latest_interim_value(qtr_series, "AccountsReceivable", target_date=interim_dt)
    cur_inv_interim = latest_interim_value(qtr_series, "Inventory", target_date=interim_dt)

    # Alignement devise de cotation (price, market_cap) -> devise des états financiers (ann_series)
    rep_cur = (
        extract_eodhd_reporting_currency(eod_fund, fallback=reporting_currency or "")
        or major_currency_and_unit_factor(currency)[0]
        or currency
    )
    mcap_to_rep = conversion_factor(currency, rep_cur, from_is_per_share_price=False, fx_map=rates)
    price_to_rep = conversion_factor(currency, rep_cur, from_is_per_share_price=True, fx_map=rates)
    mcap_rep = (market_cap * mcap_to_rep) if (market_cap is not None and mcap_to_rep is not None) else None
    cur_p_rep = (cur_p * price_to_rep) if (cur_p is not None and price_to_rep is not None) else None

    ev_eod_raw = _num(val_eod.get("EnterpriseValue"))
    ev_eod_rep = (ev_eod_raw * mcap_to_rep) if (ev_eod_raw is not None and mcap_to_rep is not None) else None
    ev_calc_rep = (mcap_rep + cur_net_debt) if (mcap_rep is not None and cur_net_debt is not None) else None
    ev = ev_calc_rep if ev_calc_rep is not None else (ev_eod_rep if (ev_eod_rep is not None and ev_eod_rep > 0) else None)

    # Multiples & Actifs nets (en devise comptable homogène)
    ncav = (cur_ca - cur_liab) if (cur_ca is not None and cur_liab is not None) else None
    out["p_ncav"] = _round_opt(_div(mcap_rep, ncav), 2) if (mcap_rep and mcap_rep > 0 and ncav and ncav > 0) else None

    fcf_eur = convert_amount_to_eur(cur_fcf, rep_cur, is_per_share_price=False, fx_map=rates)
    out["fcf_ttm_m"] = _round_opt(fcf_eur / 1e6, 2) if fcf_eur is not None else None

    nd_eur = convert_amount_to_eur(cur_net_debt, rep_cur, is_per_share_price=False, fx_map=rates)
    out["net_debt_m"] = _round_opt(nd_eur / 1e6, 2) if nd_eur is not None else None

    if cur_ebit is not None and cur_ebit > 0 and ev is not None:
        out["ev_ebit"] = _round_opt(max(0.01, ev / cur_ebit), 2)
    else:
        out["ev_ebit"] = None

    if cur_fcf is not None and cur_fcf > 0 and ev is not None:
        out["ev_fcf"] = _round_opt(max(0.01, ev / cur_fcf), 2)
        denom_ev = ev if ev > 0 else (mcap_rep if (mcap_rep and mcap_rep > 0) else None)
        out["fcf_ev_yield_pct"] = _round_opt((cur_fcf / denom_ev) * 100.0, 2) if denom_ev else None
    else:
        out["ev_fcf"] = None
        out["fcf_ev_yield_pct"] = _round_opt((cur_fcf / ev) * 100.0, 2) if (cur_fcf is not None and ev and ev > 0) else None

    ps_eod = sanitize_positive_multiple(val_eod.get("PriceSalesTTM"), max_val=2_500.0)
    ps_calc = sanitize_positive_multiple(_div(mcap_rep, cur_rev), max_val=2_500.0) if (mcap_rep and cur_rev and cur_rev > 0) else None
    if ps_calc is not None and ps_eod is not None and ps_calc > ps_eod * 1.35:
        out["ps_ratio"] = _round_opt(ps_eod, 2)
    else:
        out["ps_ratio"] = _round_opt(ps_calc if ps_calc is not None else ps_eod, 2)

    if cur_cash is not None and mcap_rep and mcap_rep > 0:
        net_cash = cur_cash - (cur_debt or 0.0)
        out["net_cash_to_mcap_pct"] = _round_opt((net_cash / mcap_rep) * 100.0, 2)
    else:
        out["net_cash_to_mcap_pct"] = None

    # Rachats & Shareholder Yield (salePurchaseOfStock / netIssuanceOfCommonStock : négatif = rachat, positif = émission)
    cur_rep = _last_valid(repurch_l)
    cur_iss = _last_valid(stock_iss_l)
    buyback_cash: float | None = None
    if cur_iss is not None:
        buyback_cash = -cur_iss
    elif cur_rep is not None:
        buyback_cash = -cur_rep
    buyback_y_pct = (
        safe_positive_denom_ratio(buyback_cash, mcap_rep, scale=100.0, max_abs=500.0)
        if buyback_cash is not None
        else None
    )
    out["buyback_yield_pct"] = buyback_y_pct
    if dividend_yield_pct is not None or buyback_y_pct is not None:
        out["shareholder_yield_pct"] = _round_opt((dividend_yield_pct or 0.0) + (buyback_y_pct or 0.0), 2)
    else:
        out["shareholder_yield_pct"] = None

    # Évolution des actions sur 3 ans
    sh_valid = [s for s in shares_eff_l if s is not None and s > 0]
    if len(sh_valid) >= 2:
        step_sh = min(3, len(sh_valid) - 1)
        s0, s1 = sh_valid[-1 - step_sh], sh_valid[-1]
        out["shares_change_3y_pct"] = _round_opt(((s1 / s0) - 1.0) * 100.0, 2)
        out["shares_cagr_3y_pct"] = _round_opt(((s1 / s0) ** (1.0 / step_sh) - 1.0) * 100.0, 2)
    else:
        out["shares_change_3y_pct"] = None
        out["shares_cagr_3y_pct"] = None

    # Rentabilité, Marges & Qualité
    roe_valid_5 = [v for v in roe_series[-5:] if v is not None]
    out["roe_5y_avg_pct"] = _round_opt(sum(roe_valid_5) / len(roe_valid_5), 2) if roe_valid_5 else None
    out["gp_to_assets_pct"] = safe_positive_denom_ratio(cur_gp, avg_assets, scale=100.0, max_abs=500.0)
    out["gross_margin_pct"] = safe_margin_pct(cur_gp, cur_rev, total_assets=cur_assets, max_abs_pct=1_000.0)
    out["fcf_margin_pct"] = safe_margin_pct(cur_fcf, cur_rev, total_assets=cur_assets, max_abs_pct=1_000.0)
    out["fcf_to_ni_pct"] = safe_positive_denom_ratio(cur_fcf, cur_ni, scale=100.0, max_abs=1_000.0)
    out["capex_to_cfo_pct"] = (
        safe_positive_denom_ratio(abs(cur_capex), cur_cfo, scale=100.0, max_abs=1_000.0)
        if cur_capex is not None
        else None
    )

    cur_ie = _last_valid(int_exp_l)
    if cur_ebit is not None:
        if cur_ie is not None and abs(cur_ie) > 0:
            out["interest_coverage"] = safe_positive_denom_ratio(cur_ebit, abs(cur_ie), max_abs=1_000.0)
        elif cur_ebit > 0 and (cur_debt is None or cur_debt <= 0 or cur_ie == 0):
            out["interest_coverage"] = 99.0
        else:
            out["interest_coverage"] = None
    else:
        out["interest_coverage"] = None

    # Signaux de régularité pluriannuelle (EBIT > 0 sur 3 ans, RN > 0 sur 5 ans, FCF > 0 sur 5 ans)
    ebit_v = [v for v in ebit_l if v is not None]
    out["ebit_pos_3y"] = (1 if all(v > 0 for v in ebit_v[-3:]) else 0) if len(ebit_v) >= 3 else None
    ni_v = [v for v in ni_l if v is not None]
    out["ni_pos_5y"] = (1 if all(v > 0 for v in ni_v[-5:]) else 0) if len(ni_v) >= 5 else None
    fcf_v = [v for v in fcf_l if v is not None]
    out["fcf_pos_5y"] = (1 if all(v > 0 for v in fcf_v[-5:]) else 0) if len(fcf_v) >= 5 else None

    # Croissance YoY, 5A, Rule of 40 & Levier opérationnel
    out["eps_cagr_5y_pct"] = _cagr_pct(eps_l, 5, min_span=3)
    out["rev_cagr_5y_pct"] = _cagr_pct(rev_l, 5, min_span=3)

    rev_yoy = compute_interim_yoy_pct(qtr_series, "TotalRevenue")
    if rev_yoy is None:
        rev_yoy = dec_to_pct(hl.get("QuarterlyRevenueGrowthYOY"))
    if rev_yoy is None:
        rev_yoy = _yoy_pct(rev_l)
    out["rev_yoy_pct"] = rev_yoy

    ebit_yoy = compute_interim_yoy_pct(qtr_series, "EBIT", "OperatingIncome")
    if ebit_yoy is None:
        ebit_yoy = _yoy_pct(ebit_l)
    out["ebit_yoy_pct"] = ebit_yoy

    eps_q_yoy = compute_interim_yoy_pct(qtr_series, "DilutedEPS", "BasicEPS")
    if eps_q_yoy is None:
        eps_q_yoy = dec_to_pct(hl.get("QuarterlyEarningsGrowthYOY"))
    if eps_q_yoy is None:
        eps_q_yoy = _yoy_pct(eps_l)
    out["eps_q_yoy_pct"] = eps_q_yoy

    if rev_yoy is not None and out["fcf_margin_pct"] is not None:
        out["rule_of_40_pct"] = _round_opt(rev_yoy + float(out["fcf_margin_pct"]), 2)
    else:
        out["rule_of_40_pct"] = None

    op_m_valid_3 = [v for v in op_m_series[-3:] if v is not None]
    op_m_3y = _round_opt(sum(op_m_valid_3) / len(op_m_valid_3), 2) if op_m_valid_3 else None
    out["op_margin_3y_avg_pct"] = op_m_3y
    eff_op_m = op_margin_pct if op_margin_pct is not None else (_round_opt(op_m_series[-1], 2) if op_m_series and op_m_series[-1] is not None else None)
    if eff_op_m is not None and op_m_3y is not None:
        out["ebit_margin_exp_3y_pts"] = _round_opt(eff_op_m - op_m_3y, 2)
    else:
        out["ebit_margin_exp_3y_pts"] = None

    # Actionnariat (Initiés & Institutionnels) : borné à [0, 100 %], rejette les anomalies > 105 %
    ins_raw = first_not_none(
        sanitize_ownership_pct(sh_st.get("PercentInsiders"), already_pct=True),
        sanitize_ownership_pct(holders_eod.get("InsidersPercentHeld"), already_pct=True),
        sanitize_ownership_pct(y_stat.get("heldPercentInsiders"), already_pct=False),
        sanitize_ownership_pct(y_hold.get("insidersPercentHeld"), already_pct=False),
    )
    inst_raw = first_not_none(
        sanitize_ownership_pct(sh_st.get("PercentInstitutions"), already_pct=True),
        sanitize_ownership_pct(holders_eod.get("InstitutionsPercentHeld"), already_pct=True),
        sanitize_ownership_pct(y_stat.get("heldPercentInstitutions"), already_pct=False),
        sanitize_ownership_pct(y_hold.get("institutionsPercentHeld"), already_pct=False),
    )
    out["insiders_pct"] = _round_opt(ins_raw, 2)
    out["institutions_pct"] = _round_opt(inst_raw, 2)

    # Dividendes : Payout (TTM + lissé 3A + FFO/CFO REIT), Chowder, 0 baisse 10 ans, Sûreté V2
    cur_div_paid = _last_valid(div_paid_l)
    div_abs = abs(cur_div_paid) if cur_div_paid is not None else None
    if div_abs is not None and div_abs > 0:
        out["fcf_payout_pct"] = _round_opt((div_abs / cur_fcf) * 100.0, 2) if (cur_fcf is not None and cur_fcf > 0) else -100.0
        out["payout_ratio_pct"] = _round_opt((div_abs / cur_ni) * 100.0, 2) if (cur_ni is not None and cur_ni > 0) else -100.0
    elif cur_fcf is not None and cur_div_paid == 0:
        out["fcf_payout_pct"] = 0.0
        out["payout_ratio_pct"] = 0.0
    else:
        eod_payout = dec_to_pct((eod_fund or {}).get("SplitsDividends", {}).get("PayoutRatio"))
        out["fcf_payout_pct"] = None
        out["payout_ratio_pct"] = (-100.0 if (eod_payout is not None and eod_payout < 0) else eod_payout)

    # Payout FCF cumulé sur 3 exercices (neutralise les à-coups de BFR / CapEx)
    fcf_payout_3y_pct: float | None = None
    pairs_3y = [
        (abs(d), f)
        for d, f in zip(div_paid_l[-3:], fcf_l[-3:])
        if d is not None and f is not None
    ]
    if len(pairs_3y) >= 2:
        sum_div_3 = sum(p[0] for p in pairs_3y)
        sum_fcf_3 = sum(p[1] for p in pairs_3y)
        if sum_div_3 > 0:
            fcf_payout_3y_pct = round((sum_div_3 / sum_fcf_3) * 100.0, 2) if sum_fcf_3 > 0 else -100.0

    # Proxy FFO / CFO pour Foncières (REITs) + LTV + ICR + Solvabilité Bancaire (Equity/Assets)
    cfo_ffo_payout_pct: float | None = None
    if div_abs is not None and div_abs > 0 and cur_cfo is not None:
        cfo_ffo_payout_pct = round((div_abs / cur_cfo) * 100.0, 2) if cur_cfo > 0 else -100.0

    ltv_pct: float | None = None
    if cur_net_debt is not None and cur_assets is not None and cur_assets > 0:
        ltv_pct = round((cur_net_debt / cur_assets) * 100.0, 2)

    cur_ebitda = ttm_ebitda if ttm_ebitda is not None else (_last_valid(ebitda_l) or _num(hl.get("EBITDA")))
    ebitda_positive: bool | None = (cur_ebitda > 0) if cur_ebitda is not None else None
    nd_ebitda_calc: float | None = None
    if cur_net_debt is not None and cur_ebitda is not None:
        nd_ebitda_calc = round(cur_net_debt / cur_ebitda, 2) if cur_ebitda > 0 else (-99.0 if cur_net_debt > 0 else 0.0)

    reit_icr: float | None = None
    if cur_ebitda is not None and cur_ie is not None and abs(cur_ie) > 0:
        reit_icr = round(cur_ebitda / abs(cur_ie), 2)

    cur_eq = cur_eq_interim
    equity_to_assets_pct: float | None = (
        round((cur_eq / cur_assets) * 100.0, 2)
        if (cur_eq is not None and cur_assets is not None and cur_assets > 0)
        else None
    )

    ann_dps = _annual_dividends_per_share(
        dividends_list,
        div_paid_l,
        shares_eff_l,
        dates,
        trading_currency=currency,
        reporting_currency=rep_cur,
        fx_map=rates,
    )
    div_cagr_5 = _cagr_pct(ann_dps, 5, min_span=3)
    out["div_cagr_5y_pct"] = div_cagr_5
    if dividend_yield_pct is not None and div_cagr_5 is not None:
        out["chowder_score"] = _round_opt(dividend_yield_pct + div_cagr_5, 2)
    else:
        out["chowder_score"] = None

    if len(ann_dps) >= 5:
        win10 = ann_dps[-11:]
        no_cut = all(win10[j] > 0 and win10[j] >= 0.98 * win10[j - 1] for j in range(1, len(win10)))
        out["div_no_cut_10y"] = 1 if no_cut else 0
    else:
        out["div_no_cut_10y"] = None

    if len(ann_dps) >= 6:
        win5 = ann_dps[-6:]
        out["div_up_5y"] = 1 if all(win5[j] > win5[j - 1] for j in range(1, 6)) else 0
    elif len(ann_dps) == 5:
        out["div_up_5y"] = 1 if all(ann_dps[j] > ann_dps[j - 1] for j in range(1, 5)) else 0
    else:
        out["div_up_5y"] = None

    # Estimation du rendement historique médian sur 5 ans (DPS passé en rep_cur / cours moyen historique en rep_cur)
    hist_avg_yield_pct: float | None = None
    if cur_p and cur_p > 0 and len(ann_dps) >= 4:
        med_dps = sorted(d for d in ann_dps[-5:-1] if d > 0)
        if med_dps:
            mid_dps = med_dps[len(med_dps) // 2]
            if closes and len(closes) >= 500 and price_to_rep and price_to_rep > 0:
                avg_hist_px_rep = (sum(closes[-750:-250]) / max(1, len(closes[-750:-250]))) * price_to_rep
                if avg_hist_px_rep > 0:
                    hist_avg_yield_pct = round((mid_dps / avg_hist_px_rep) * 100.0, 2)

    # Évalue le Score de Sûreté avant d'effacer la sentinelle interne -100.0 (dividende non couvert -> None dans metrics_json)
    safety_res = compute_dividend_intel_metrics(
        symbol=symbol,
        sector=sector,
        industry=industry,
        dividend_yield_pct=dividend_yield_pct,
        ann_dps=ann_dps,
        fcf_payout_pct=_num(out.get("fcf_payout_pct")),
        payout_ratio_pct=_num(out.get("payout_ratio_pct")),
        net_debt_ebitda=nd_ebitda_calc if nd_ebitda_calc is not None else _num(out.get("net_debt_ebitda")),
        interest_coverage=_num(out.get("interest_coverage")),
        piotroski_f=piotroski_f,
        div_no_cut_10y=out.get("div_no_cut_10y"),
        eod_fund=eod_fund,
        dividends_list=dividends_list,
        fcf_payout_3y_pct=fcf_payout_3y_pct,
        cfo_ffo_payout_pct=cfo_ffo_payout_pct,
        ltv_pct=ltv_pct,
        reit_icr=reit_icr,
        equity_to_assets_pct=equity_to_assets_pct,
        roe_5y_avg_pct=_num(out.get("roe_5y_avg_pct")),
        ni_pos_5y=out.get("ni_pos_5y"),
        ebitda_positive=ebitda_positive,
        hist_avg_yield_pct=hist_avg_yield_pct,
    )
    if out.get("fcf_payout_pct") == -100.0:
        out["fcf_payout_pct"] = None
    if out.get("payout_ratio_pct") == -100.0:
        out["payout_ratio_pct"] = None
    out.update(safety_res)

    # Piotroski N-1
    pio_scores = ((annual_tables or {}).get("piotroski") or {}).get("scores") or []
    pio_prev = _num(pio_scores[-2]) if len(pio_scores) >= 2 else None
    out["piotroski_f_prev"] = _round_opt(pio_prev, 0)
    out["piotroski_f_delta"] = (
        _round_opt(float(piotroski_f) - float(pio_prev), 0)
        if (piotroski_f is not None and pio_prev is not None)
        else None
    )

    # 3. Valeurs Intrinsèques & Coût du Capital (Page 3)
    iv_obj = intrinsic_valuation or {}
    iv_sum = iv_obj.get("summary") or {}
    coc = iv_obj.get("cost_of_capital") or {}
    iv_corr = _num((iv_sum.get("corrected") or {}).get("intrinsic_value"))
    iv_us = _num((iv_sum.get("unclestock") or {}).get("intrinsic_value"))
    p_iv = _num((iv_sum.get("corrected") or {}).get("price_to_iv")) or (
        _div(cur_p_rep, iv_corr) if (cur_p_rep and iv_corr and iv_corr > 0) else None
    )
    wacc_v = _num(coc.get("wacc_pct"))
    out["iv_corrected"] = _round_opt(iv_corr, 2)
    out["iv_unclestock"] = _round_opt(iv_us, 2)
    out["price_to_iv"] = _round_opt(p_iv, 3)
    out["wacc_pct"] = _round_opt(wacc_v, 2)
    out["economic_spread_pct"] = (
        _round_opt(roic_pct - wacc_v, 2) if (roic_pct is not None and wacc_v is not None) else None
    )

    methods_by_id = {
        str(m.get("id")): m for m in (iv_obj.get("methods") or []) if isinstance(m, dict) and m.get("id")
    }
    for m_id, out_key in (
        ("dcf_fcf", "iv_dcf_fcf"),
        ("buffett", "iv_buffett"),
        ("residual_income", "iv_residual_income"),
        ("graham_formula", "iv_graham_formula"),
        ("graham_number", "iv_graham_number"),
        ("epv", "iv_epv"),
        ("lynch", "iv_lynch"),
        ("value_driver", "iv_value_driver"),
    ):
        m_item = methods_by_id.get(m_id) or {}
        v_m = _num(m_item.get("corrected_value"))
        if v_m is None:
            v_m = _num(m_item.get("unclestock_value"))
        out[out_key] = _round_opt(v_m, 2)

    # 4. Signaux textuels Uncle Stock (Advice & Categories — Page 2)
    us_sum = (uncle_stock_scores or {}).get("summary") or {}
    adv_txt = str(us_sum.get("advice_verified") or "").strip()
    cat_txt = str(us_sum.get("categories") or "").strip()
    out["us_advice"] = adv_txt if (adv_txt and adv_txt != "Indisponible") else None
    out["us_categories"] = cat_txt if (cat_txt and cat_txt != "Neutre / Mixte") else None

    out.update(
        compute_uncle_stock_extra_metrics(
            currency=rep_cur,
            cur_p=cur_p,
            market_cap=mcap_rep,
            cur_rev=cur_rev,
            cur_gp=cur_gp,
            cur_ebit=cur_ebit,
            cur_cfo=cur_cfo,
            cur_liab=cur_liab,
            cur_net_debt=cur_net_debt,
            piotroski_f=piotroski_f,
            ann_series=ann_series,
            ann_dates=ann_dates,
            annual_tables=annual_tables,
            eod_fund=eod_fund,
            convert_to_eur_fn=convert_amount_to_eur,
            fx_map=rates,
            ttm_eps=compute_ttm_eps(qtr_series, ann_series=ann_series, not_before=dates[-1] if dates else None),
            trading_currency=currency,
            ev_eod_scale=mcap_to_rep,
            cur_ebitda_override=cur_ebitda,
            cur_eq_override=cur_eq_interim,
            cur_tbv_override=cur_tbv_interim,
            cur_cash_eq_override=cur_cash_eq_interim,
            cur_ar_override=cur_ar_interim,
            cur_inv_override=cur_inv_interim,
        )
    )
    eff_altman_z = altman_z
    if eff_altman_z is None and annual_tables:
        eff_altman_z = _num((annual_tables.get("altman") or {}).get("latest_score"))
    out.update(
        compute_quant_algo_screener_metrics(
            currency=currency,
            sector=sector,
            industry=industry,
            cur_p=cur_p_rep,
            market_cap=mcap_rep,
            altman_z=eff_altman_z,
            bars=bars,
            ann_series=ann_series,
            ann_dates=ann_dates,
            eod_fund=eod_fund,
            rev_yoy_pct=_num(out.get("rev_yoy_pct")),
            convert_to_eur_fn=convert_amount_to_eur,
            fx_map=rates,
            benchmark_weekly=benchmark_weekly,
        )
    )

    return out


def backfill_extended_metrics_fast(db_path: Path, *, track_progress: bool = False) -> int:
    """Calcule localement `metrics_json` (et `scores_json` si manquant) sans recalculer les 4 unités techniques.

    Traite en priorité les titres ayant des fondamentaux (`has_fundamentals = 1`), par petits lots
    commits courts pour ne jamais bloquer les lectures/écritures concurrentes SQLite WAL.
    """
    if not db_path.exists():
        return 0

    from .finance_dossier import _compute_annual_dossier_tables, _dedupe_annual_series_by_year
    from .finance_eodhd_extras import resolve_country_iso3
    from .finance_intrinsic import (
        compute_intrinsic_valuations,
        extract_consensus_revenue_growth,
        resolve_domicile_country_iso2,
    )
    from .finance_scores import compute_uncle_stock_scores
    from .finance_warehouse import (
        _connect,
        get_snapshot,
        get_stored_eod_bars,
        load_fundamental_series,
    )

    with _connect(db_path) as conn:
        stale_rows = conn.execute(
            """
            SELECT symbol, currency, sector, industry, market_zone, price, market_cap, dividend_yield_pct,
                   op_margin_pct, net_margin_pct, roe_pct, roic_pct, piotroski_f, altman_z, beta,
                   pe_ttm, pe_forward, peg_ratio, pb_ratio, ev_ebitda, has_fundamentals, scores_json
            FROM finance_screener_snapshots
            WHERE (has_fundamentals = 1 OR bars_count > 0)
              AND COALESCE(CAST(json_extract(metrics_json, '$.__v') AS INTEGER), 0) < ?
            ORDER BY has_fundamentals DESC, market_cap DESC NULLS LAST
            """,
            (METRICS_SCHEMA_VERSION,),
        ).fetchall()

    total = len(stale_rows)
    if total == 0:
        return 0

    use_ui_progress = False
    if track_progress:
        try:
            from .finance_funds import _update_sync_progress, get_daily_sync_status

            if not get_daily_sync_status(db_path=db_path).get("is_running"):
                use_ui_progress = True
                _update_sync_progress(
                    is_running=True,
                    trigger="screener_backfill",
                    phase="screener_metrics",
                    current_label=f"Indexation locale des nouveaux ratios & scores (0/{total})…",
                    completed_steps=0,
                    total_steps=total,
                )
        except Exception:
            use_ui_progress = False

    fx_map = load_fx_to_eur_map(db_path)
    bench_by_zone = load_benchmark_weekly_closes(db_path)
    updated_total = 0
    batch_updates: list[tuple[str, str, str]] = []

    def _flush_batch() -> None:
        nonlocal updated_total
        if not batch_updates:
            return
        with _connect(db_path) as wconn:
            wconn.executemany(
                "UPDATE finance_screener_snapshots SET metrics_json = ?, scores_json = ? WHERE symbol = ?",
                batch_updates,
            )
        updated_total += len(batch_updates)
        batch_updates.clear()
        time.sleep(0.005)

    try:
        for idx, r in enumerate(stale_rows, start=1):
            sym = str(r["symbol"])
            has_fund = bool(r["has_fundamentals"])
            currency = str(r["currency"] or "")
            sec_str = str(r["sector"] or "")
            ind_str = str(r["industry"] or "")
            m_zone = str(r["market_zone"] or "")
            bench_w = bench_by_zone.get("europe" if m_zone in ("europe", "eurozone") else "us") or bench_by_zone.get("us")
            price = _num(r["price"])
            market_cap = _num(r["market_cap"])
            div_yield_pct = _num(r["dividend_yield_pct"])
            op_margin = _num(r["op_margin_pct"])
            roic_pct = _num(r["roic_pct"])
            pio_f = _num(r["piotroski_f"])
            alt_z = _num(r["altman_z"])
            beta_val = _num(r["beta"])
            existing_scores_str = str(r["scores_json"] or "{}")

            try:
                if not has_fund:
                    # 270 séances permettent aussi Minervini 200+20j, Weinstein 30W, Mom 12-1 & Compressions
                    bars = get_stored_eod_bars(db_path, sym, limit=270)
                    metrics_payload = compute_extended_screener_metrics(
                        symbol=sym,
                        currency=currency,
                        sector=sec_str,
                        industry=ind_str,
                        price=price,
                        market_cap=market_cap,
                        dividend_yield_pct=div_yield_pct,
                        op_margin_pct=op_margin,
                        roic_pct=roic_pct,
                        piotroski_f=pio_f,
                        altman_z=alt_z,
                        bars=bars,
                        ann_series=None,
                        ann_dates=None,
                        fx_map=fx_map,
                        benchmark_weekly=bench_w,
                    )
                    batch_updates.append((json.dumps(metrics_payload, ensure_ascii=False), existing_scores_str, sym))
                else:
                    bars = get_stored_eod_bars(db_path, sym, limit=800)
                    ann_series, ann_curr, _, _ = load_fundamental_series(db_path, sym, "annual")
                    qtr_series, qtr_curr, _, _ = load_fundamental_series(db_path, sym, "quarterly")
                    eod_snap = get_snapshot(db_path, sym, "fundamentals", provider="eodhd", include_raw=True)
                    eod_fund = eod_snap.get("raw") if (eod_snap and isinstance(eod_snap.get("raw"), dict)) else None
                    yahoo_snap = get_snapshot(db_path, sym, "quote_summary_ext", provider="yahoo_finance", include_raw=True)
                    yahoo_sum = yahoo_snap.get("raw") if (yahoo_snap and isinstance(yahoo_snap.get("raw"), dict)) else None
                    div_snap = get_snapshot(db_path, sym, "dividends", include_raw=True)
                    div_list = div_snap.get("raw") if (div_snap and isinstance(div_snap.get("raw"), list)) else None

                    rep_cur = (
                        extract_eodhd_reporting_currency(eod_fund, fallback=str(ann_curr or qtr_curr or ""))
                        or major_currency_and_unit_factor(currency)[0]
                        or currency
                    )
                    px_to_rep = conversion_factor(currency, rep_cur, from_is_per_share_price=True, fx_map=fx_map)
                    mc_to_rep = conversion_factor(currency, rep_cur, from_is_per_share_price=False, fx_map=fx_map)
                    price_rep = (price * px_to_rep) if (price is not None and px_to_rep is not None) else None
                    mcap_rep = (market_cap * mc_to_rep) if (market_cap is not None and mc_to_rep is not None) else None
                    bars_rep = scale_bars_prices(bars, px_to_rep)

                    annual_tables = _compute_annual_dossier_tables(ann_series, bars_rep, beta_val) if ann_series else None
                    deduped_ann, deduped_dates = _dedupe_annual_series_by_year(ann_series) if ann_series else ({}, [])
                    qtr_dates = sorted({d for m in qtr_series.values() if isinstance(m, dict) for d in m.keys()}) if qtr_series else []

                    sh_st = (eod_fund or {}).get("SharesStats") or {}
                    y_stat = (yahoo_sum or {}).get("defaultKeyStatistics") or {}
                    shares_out = _num(sh_st.get("SharesOutstanding")) or _num(y_stat.get("sharesOutstanding"))
                    eff_shares = shares_out or ((mcap_rep / price_rep) if (mcap_rep and price_rep and price_rep > 0) else None)

                    intr_val: dict[str, Any] | None = None
                    if price_rep and price_rep > 0 and deduped_dates:
                        try:
                            _gen_iv = (eod_fund or {}).get("General") or {}
                            _cons_rg, _cons_n = extract_consensus_revenue_growth(eod_fund)
                            intr_val = compute_intrinsic_valuations(
                                ann_series=deduped_ann,
                                dates=deduped_dates,
                                current_price=price_rep,
                                currency=rep_cur or "USD",
                                country_iso3=resolve_country_iso3(eod_fund, sym),
                                beta=beta_val,
                                shares_override=eff_shares,
                                dividend_yield_pct=div_yield_pct,
                                piotroski_score=int(pio_f) if pio_f is not None else None,
                                bars=bars_rep,
                                qtr_series=qtr_series,
                                sector=_gen_iv.get("Sector") or r["sector"],
                                industry=_gen_iv.get("Industry") or r["industry"],
                                consensus_rev_growth=_cons_rg,
                                consensus_analysts=_cons_n,
                                domicile_country_iso2=resolve_domicile_country_iso2(eod_fund),
                            )
                        except Exception:
                            intr_val = None

                    us_scores: dict[str, Any] | None = None
                    scores_json_out = existing_scores_str
                    if deduped_dates:
                        try:
                            us_scores = compute_uncle_stock_scores(
                                ann_series=deduped_ann,
                                dates=deduped_dates,
                                current_price=price_rep,
                                shares_override=eff_shares,
                                eod_fund=eod_fund,
                                capital_valuation={
                                    "pe_ttm": _num(r["pe_ttm"]),
                                    "pe_forward": _num(r["pe_forward"]),
                                    "peg": _num(r["peg_ratio"]),
                                    "pb": _num(r["pb_ratio"]),
                                    "ev_ebitda": _num(r["ev_ebitda"]),
                                    "op_margin_ttm": op_margin,
                                    "net_margin_ttm": _num(r["net_margin_pct"]),
                                    "roe_ttm": _num(r["roe_pct"]),
                                    "market_cap": mcap_rep,
                                    "dividend_yield_pct": div_yield_pct,
                                    "price": price_rep,
                                },
                                intrinsic_valuation=intr_val,
                                piotroski_score=int(pio_f) if pio_f is not None else None,
                                bars=bars_rep,
                                currency=rep_cur,
                                fx_map=fx_map,
                            )
                            compact_sc: dict[str, float] = {}
                            for item in (us_scores or {}).get("items") or []:
                                if not item.get("available"):
                                    continue
                                sid = str(item.get("id") or "").strip()
                                v_sc = _num((item.get("verified") or {}).get("final_score"))
                                if sid and v_sc is not None:
                                    compact_sc[sid] = round(v_sc, 2)
                            if compact_sc:
                                scores_json_out = json.dumps(compact_sc, ensure_ascii=False)
                        except Exception:
                            us_scores = None

                    metrics_payload = compute_extended_screener_metrics(
                        symbol=sym,
                        currency=currency,
                        reporting_currency=rep_cur,
                        sector=sec_str,
                        industry=ind_str,
                        price=price,
                        market_cap=market_cap,
                        dividend_yield_pct=div_yield_pct,
                        op_margin_pct=op_margin,
                        roic_pct=roic_pct,
                        piotroski_f=pio_f,
                        altman_z=alt_z,
                        bars=bars,
                        ann_series=deduped_ann or None,
                        ann_dates=deduped_dates or None,
                        qtr_series=qtr_series or None,
                        qtr_dates=qtr_dates or None,
                        annual_tables=annual_tables,
                        intrinsic_valuation=intr_val,
                        uncle_stock_scores=us_scores,
                        eod_fund=eod_fund,
                        yahoo_sum=yahoo_sum,
                        dividends_list=div_list,
                        fx_map=fx_map,
                        benchmark_weekly=bench_w,
                    )
                    batch_updates.append((json.dumps(metrics_payload, ensure_ascii=False), scores_json_out, sym))
            except Exception as exc:
                _logger.debug("Backfill metrics_json ignoré pour %s: %s", sym, exc)
                batch_updates.append((json.dumps({"__v": METRICS_SCHEMA_VERSION}), existing_scores_str, sym))

            batch_limit = 40 if has_fund else 200
            if len(batch_updates) >= batch_limit:
                _flush_batch()
                if use_ui_progress:
                    try:
                        from .finance_funds import _update_sync_progress

                        _update_sync_progress(
                            is_running=True,
                            current_label=f"Indexation locale des ratios & 31 scores ({idx}/{total})…",
                            completed_steps=idx,
                            total_steps=total,
                        )
                    except Exception:
                        pass

        _flush_batch()
    finally:
        if use_ui_progress:
            try:
                from .finance_funds import _update_sync_progress

                _update_sync_progress(
                    is_running=False,
                    phase="idle",
                    current_label="",
                    completed_steps=total,
                    total_steps=total,
                    last_message=f"Indexation locale terminée : {updated_total} titres enrichis (ratios quantitatifs, VI & 31 scores).",
                )
            except Exception:
                pass

    return updated_total


def ensure_extended_metrics_backfill_async(db_path: Path) -> bool:
    """Lance en arrière-plan non-bloquant le backfill unique de `metrics_json` si nécessaire."""
    if not db_path.exists():
        return False
    key = str(db_path.resolve())
    with _BACKFILL_LOCK:
        if key in _BACKFILL_RUNNING_PATHS:
            return True

    try:
        from .finance_warehouse import _connect

        with _connect(db_path) as conn:
            row = conn.execute(
                """
                SELECT 1 FROM finance_screener_snapshots
                WHERE (has_fundamentals = 1 OR bars_count > 0)
                  AND COALESCE(CAST(json_extract(metrics_json, '$.__v') AS INTEGER), 0) < ?
                LIMIT 1
                """,
                (METRICS_SCHEMA_VERSION,),
            ).fetchone()
            if not row:
                return False
    except Exception:
        return False

    with _BACKFILL_LOCK:
        if key in _BACKFILL_RUNNING_PATHS:
            return True
        _BACKFILL_RUNNING_PATHS.add(key)

    def _worker() -> None:
        try:
            backfill_extended_metrics_fast(db_path, track_progress=True)
        except Exception as exc:
            _logger.warning("Erreur durant le backfill asynchrone Screener : %s", exc)
        finally:
            with _BACKFILL_LOCK:
                _BACKFILL_RUNNING_PATHS.discard(key)

    t = threading.Thread(target=_worker, name="clair-screener-metrics-backfill", daemon=True)
    t.start()
    return True
