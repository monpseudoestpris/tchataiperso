"""Générateur de Portefeuilles d'Actions sur Mesure (Domaines %, Zones %, Critères Évolutifs).

Module Sprout à cœur fonctionnel pur + coquille SQLite fine :
- Canonicalise les 11 domaines boursiers (GICS/EODHD) et les 5 grandes zones géographiques
  mutuellement exclusives (`eurozone`, `europe_ex_euro`, `north_america`, `asia_pacific`, `emerging_other`).
- Expose un registre déclaratif et extensible `BUILDER_CRITERIA_REGISTRY` permettant d'évaluer
  les actions selon des critères pondérés (*PER bas*, *Sous-valorisées / Décote VI*, *Dividendes sûrs*,
  *Croissance du dividende*, *MOAT / ROIC & Marges*, *Bilan forteresse*, *FCF Yield*, *GARP*,
  *Faible volatilité*) et d'en enregistrer de nouveaux via `register_builder_criterion(...)`.
- Construit un portefeuille de `target_lines` valeurs dont la sélection conjointe et l'optimisation
  continue des poids respectent simultanément les `% par domaine` et les `% par zone géographique`.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

from .finance_dividend_intel import get_dividend_universes_status
from .finance_geography import EUROZONE_COUNTRIES, canonicalize_country, resolve_market_zone
from .finance_portfolio import (
    _estimate_monthly_dividends,
    add_portfolio_holding,
    compute_portfolio_snapshot,
    convert_amount_to_eur,
    create_user_portfolio,
    list_user_portfolios,
)
from .finance_portfolio_advisor import (
    apply_cash_simulation,
    evaluate_valuation_verdict,
    is_pea_eligible,
    simulate_cash_allocation,
)
from .finance_portfolio_generator_filters import (
    aggregate_simple_zone_counts,
    compute_weighted_score_averages,
    eval_ih_score,
    eval_quality_health_score,
    eval_uncle_stock_score,
    expand_zone_weights,
    extract_scores_from_json,
    passes_quality_and_policy_filters,
    score_target_dividend_alignment,
)
from .finance_screener_metrics import load_fx_to_eur_map
from .finance_warehouse import _connect, get_snapshot, init_warehouse

BUILDER_SECTORS: tuple[dict[str, str], ...] = (
    {"id": "Technology", "label": "Technologie & Logiciels"},
    {"id": "Healthcare", "label": "Santé & Pharmacie"},
    {"id": "Industrials", "label": "Industrie & Infrastructures"},
    {"id": "Consumer Defensive", "label": "Consommation Défensive"},
    {"id": "Consumer Cyclical", "label": "Consommation Cyclique & Luxe"},
    {"id": "Financial Services", "label": "Services Financiers & Assurance"},
    {"id": "Energy", "label": "Énergie"},
    {"id": "Utilities", "label": "Services aux Collectivités (Utilities)"},
    {"id": "Basic Materials", "label": "Matériaux & Chimie"},
    {"id": "Communication Services", "label": "Télécoms & Médias"},
    {"id": "Real Estate", "label": "Immobilier & Foncières"},
)

_SECTOR_ALIASES: dict[str, str] = {
    "technology": "Technology",
    "information technology": "Technology",
    "tech": "Technology",
    "technologie": "Technology",
    "healthcare": "Healthcare",
    "health care": "Healthcare",
    "sante": "Healthcare",
    "santé": "Healthcare",
    "industrials": "Industrials",
    "industrial": "Industrials",
    "industrie": "Industrials",
    "consumer defensive": "Consumer Defensive",
    "consumer staples": "Consumer Defensive",
    "consommation defensive": "Consumer Defensive",
    "consumer cyclical": "Consumer Cyclical",
    "consumer discretionary": "Consumer Cyclical",
    "consommation cyclique": "Consumer Cyclical",
    "financial services": "Financial Services",
    "financials": "Financial Services",
    "financial": "Financial Services",
    "finance": "Financial Services",
    "energy": "Energy",
    "energie": "Energy",
    "énergie": "Energy",
    "utilities": "Utilities",
    "services aux collectivites": "Utilities",
    "basic materials": "Basic Materials",
    "materials": "Basic Materials",
    "materiaux": "Basic Materials",
    "communication services": "Communication Services",
    "telecommunication services": "Communication Services",
    "telecom": "Communication Services",
    "real estate": "Real Estate",
    "immobilier": "Real Estate",
}

BUILDER_ZONES: tuple[dict[str, str], ...] = (
    {"id": "eurozone", "label": "Zone Euro"},
    {"id": "europe_ex_euro", "label": "Europe hors Zone Euro (UK, Suisse, Nordiques)"},
    {"id": "north_america", "label": "Amérique du Nord (USA, Canada)"},
    {"id": "asia_pacific", "label": "Asie-Pacifique (Japon, Australie, Asie)"},
    {"id": "emerging_other", "label": "Émergents & Reste du Monde"},
)

BUILDER_CRITERIA_CATEGORIES: tuple[dict[str, str], ...] = (
    {"id": "valorisation", "label": "Valorisation & Décote"},
    {"id": "dividendes", "label": "Dividendes & Rente"},
    {"id": "qualite_moat", "label": "MOAT & Avantage Compétitif"},
    {"id": "solidite_croissance", "label": "Solidité Financière & Croissance"},
)


def _num(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def _clamp(v: float, lo: float = 0.0, hi: float = 100.0) -> float:
    return max(lo, min(hi, v))


def canonicalize_builder_sector(raw_sector: str | None) -> str:
    raw = str(raw_sector or "").strip()
    if not raw:
        return "Industrials"
    hit = _SECTOR_ALIASES.get(raw.lower())
    if hit:
        return hit
    valid_ids = {s["id"] for s in BUILDER_SECTORS}
    return raw if raw in valid_ids else "Industrials"


def classify_builder_zone(
    country: str | None = "",
    *,
    market_zone: str | None = "",
    exchange: str | None = "",
    symbol: str | None = "",
) -> str:
    mz_raw = str(market_zone or "").strip().lower()
    canon_country = canonicalize_country(country, exchange=exchange, symbol=symbol)
    if canon_country in EUROZONE_COUNTRIES or mz_raw == "eurozone":
        return "eurozone"
    resolved_mz = resolve_market_zone(canon_country, exchange=exchange, symbol=symbol) or mz_raw
    if resolved_mz == "europe":
        return "europe_ex_euro"
    if resolved_mz == "north_america":
        return "north_america"
    if resolved_mz == "asia_pacific":
        return "asia_pacific"
    if resolved_mz in ("latin_america", "mea"):
        return "emerging_other"
    return "eurozone" if is_pea_eligible(str(symbol or ""), str(exchange or ""), mz_raw) else "north_america"


@dataclass(frozen=True)
class CriterionSpec:
    id: str
    label: str
    category: str
    description: str
    evaluate: Callable[[dict[str, Any]], tuple[float, str | None]]


def _eval_low_pe(row: dict[str, Any]) -> tuple[float, str | None]:
    pe = _num(row.get("pe_ttm")) or _num(row.get("pe_forward"))
    if pe is None or pe <= 0:
        return 25.0, None
    if pe <= 10.0:
        return 96.0, f"PER {pe:.1f}×"
    if pe <= 15.0:
        return 86.0, f"PER {pe:.1f}×"
    if pe <= 20.0:
        return 68.0, f"PER {pe:.1f}×"
    if pe <= 27.0:
        return 42.0, None
    return 15.0, None


def _eval_undervalued_mos(row: dict[str, Any]) -> tuple[float, str | None]:
    mos = _num(row.get("mos_intrinsic_pct"))
    ev_ebitda = _num(row.get("ev_ebitda"))
    pb = _num(row.get("pb_ratio"))
    score = 45.0
    badge: str | None = None
    if mos is not None:
        if mos >= 25.0:
            score = 96.0
            badge = f"Décote VI +{mos:.0f} %"
        elif mos >= 12.0:
            score = 84.0
            badge = f"Décote VI +{mos:.0f} %"
        elif mos >= 0.0:
            score = 66.0
        elif mos >= -15.0:
            score = 38.0
        else:
            score = 16.0
    if ev_ebitda is not None and 0 < ev_ebitda <= 9.0:
        score = _clamp(score + 10.0)
        if not badge:
            badge = f"EV/EBITDA {ev_ebitda:.1f}×"
    if pb is not None and 0 < pb <= 1.5:
        score = _clamp(score + 6.0)
    return score, badge


def _eval_high_safe_dividend(row: dict[str, Any]) -> tuple[float, str | None]:
    dy = _num(row.get("dividend_yield_pct")) or 0.0
    safety = _num(row.get("div_safety_score"))
    if dy < 1.0:
        return 18.0, None
    # Pénaliser les potentiels Yield Traps (> 9.5 % avec sûreté faible)
    if dy > 9.5 and (safety is not None and safety < 55.0):
        return 22.0, None
    yield_pts = _clamp(min(dy, 7.5) * 11.0, 0.0, 82.0)
    safety_bonus = ((safety - 50.0) * 0.45) if safety is not None else 4.0
    total = _clamp(yield_pts + safety_bonus)
    if dy >= 2.5 and (safety is None or safety >= 60.0):
        s_txt = f" · Sûr {safety:.0f}" if safety is not None else ""
        return total, f"Rdt {dy:.1f} %{s_txt}"
    return total, None


def _eval_dividend_growth(row: dict[str, Any]) -> tuple[float, str | None]:
    streak = int(_num(row.get("div_consecutive_growth_years")) or 0)
    cagr5 = _num(row.get("div_cagr_5y_pct")) or 0.0
    chowder = _num(row.get("chowder_score")) or 0.0
    pts = 30.0 + min(streak, 30) * 1.6 + _clamp(cagr5, 0.0, 15.0) * 1.5 + _clamp(chowder - 6.0, 0.0, 12.0)
    score = _clamp(pts)
    if streak >= 15:
        return score, f"Hausse div. {streak} ans"
    if cagr5 >= 6.0:
        return score, f"Croiss. div. +{cagr5:.1f} %/an"
    return score, None


def _eval_wide_moat(row: dict[str, Any]) -> tuple[float, str | None]:
    roic = _num(row.get("roic_pct"))
    roe = _num(row.get("roe_5y_avg_pct")) or _num(row.get("roe_pct"))
    op_m = _num(row.get("op_margin_pct"))
    pts = 40.0
    if roic is not None:
        pts += _clamp((roic - 8.0) * 2.8, -20.0, 38.0)
    if op_m is not None:
        pts += _clamp((op_m - 10.0) * 1.1, -12.0, 16.0)
    if roe is not None and roe >= 15.0:
        pts += 8.0
    score = _clamp(pts)
    if roic is not None and roic >= 14.0:
        return score, f"MOAT · ROIC {roic:.1f} %"
    if op_m is not None and op_m >= 18.0:
        return score, f"Marge op. {op_m:.1f} %"
    return score, None


def _eval_fortress_balance(row: dict[str, Any]) -> tuple[float, str | None]:
    pio = _num(row.get("piotroski_f"))
    nde = _num(row.get("net_debt_ebitda"))
    altz = _num(row.get("altman_z"))
    pts = 45.0
    if pio is not None:
        pts += (pio - 5.0) * 8.5
    if nde is not None:
        if nde <= 0.5:
            pts += 16.0
        elif nde <= 1.5:
            pts += 10.0
        elif nde > 3.5:
            pts -= 18.0
    if altz is not None and altz >= 2.6:
        pts += 8.0
    score = _clamp(pts)
    if pio is not None and pio >= 7:
        return score, f"Piotroski {pio:.0f}/9"
    if nde is not None and nde <= 0.5:
        return score, "Dette nette ≤ 0,5×"
    return score, None


def _eval_fcf_machine(row: dict[str, Any]) -> tuple[float, str | None]:
    fcfy = _num(row.get("fcf_yield_pct"))
    if fcfy is None:
        return 40.0, None
    if fcfy <= 0:
        return 15.0, None
    score = _clamp(35.0 + min(fcfy, 12.0) * 5.6)
    if fcfy >= 5.0:
        return score, f"FCF Yield {fcfy:.1f} %"
    return score, None


def _eval_garp_growth(row: dict[str, Any]) -> tuple[float, str | None]:
    rev_g = _num(row.get("rev_cagr_3y_pct")) or 0.0
    eps_g = _num(row.get("eps_cagr_3y_pct")) or 0.0
    peg = _num(row.get("peg_ratio"))
    pts = 40.0 + _clamp(rev_g, -5.0, 22.0) * 1.3 + _clamp(eps_g, -5.0, 25.0) * 1.2
    if peg is not None and 0.1 <= peg <= 1.6:
        pts += 12.0
    score = _clamp(pts)
    if eps_g >= 8.0:
        return score, f"BPA 3A +{eps_g:.0f} %/an"
    if rev_g >= 7.0:
        return score, f"CA 3A +{rev_g:.0f} %/an"
    return score, None


def _eval_low_volatility(row: dict[str, Any]) -> tuple[float, str | None]:
    beta = _num(row.get("beta"))
    rsi = _num(row.get("rsi_14"))
    pts = 55.0
    if beta is not None and beta > 0:
        if beta <= 0.85:
            pts = 90.0
        elif beta <= 1.05:
            pts = 72.0
        elif beta <= 1.3:
            pts = 48.0
        else:
            pts = 25.0
    if rsi is not None and rsi > 75:
        pts -= 8.0
    score = _clamp(pts)
    if beta is not None and 0 < beta <= 0.88:
        return score, f"Bêta {beta:.2f}"
    return score, None


def _eval_shareholder_yield(row: dict[str, Any]) -> tuple[float, str | None]:
    sy = _num(row.get("shareholder_yield_pct"))
    dy = _num(row.get("dividend_yield_pct")) or 0.0
    if sy is None:
        sy = dy
    if sy <= 0:
        return 20.0, None
    score = _clamp(30.0 + min(sy, 10.0) * 6.8)
    if sy >= 4.5:
        return score, f"Sh. Yield {sy:.1f} %"
    return score, None


def _eval_technical_timing(row: dict[str, Any]) -> tuple[float, str | None]:
    rsi = _num(row.get("rsi_14"))
    px = _num(row.get("price"))
    sma200 = _num(row.get("sma200"))
    pts = 60.0
    badge: str | None = None
    if rsi is not None:
        if 30.0 <= rsi <= 52.0:
            pts += 24.0
            badge = f"RSI sain {rsi:.0f}"
        elif rsi < 30.0:
            pts += 16.0
            badge = f"Survendu RSI {rsi:.0f}"
        elif rsi > 72.0:
            pts -= 26.0
    if px and sma200 and sma200 > 0:
        dist = ((px / sma200) - 1.0) * 100.0
        if -12.0 <= dist <= 6.0:
            pts += 14.0
            if not badge:
                badge = "Proche SMA200"
        elif dist > 25.0:
            pts -= 16.0
    return _clamp(pts), badge


BUILDER_CRITERIA_REGISTRY: list[CriterionSpec] = [
    CriterionSpec(
        id="low_pe",
        label="PER bas / Raisonnable",
        category="valorisation",
        description="Privilégie les bénéfices payés à un multiple modéré (PER ≤ 15× idéal, pénalité > 25×).",
        evaluate=_eval_low_pe,
    ),
    CriterionSpec(
        id="undervalued_mos",
        label="Sous-valorisées (Décote VI / MoS)",
        category="valorisation",
        description="Cible les actions cotant sous leur Valeur Intrinsèque estimée et à EV/EBITDA raisonnable.",
        evaluate=_eval_undervalued_mos,
    ),
    CriterionSpec(
        id="fcf_machine",
        label="Machine à Cash-Flow (FCF Yield)",
        category="valorisation",
        description="Favorise un rendement élevé du Free Cash-Flow réel rapporté à la capitalisation.",
        evaluate=_eval_fcf_machine,
    ),
    CriterionSpec(
        id="high_safe_dividend",
        label="Dividendes élevés & sûrs (Sûreté V2)",
        category="dividendes",
        description="Recherche un rendement attractif couvert par le cash et le bilan sans Yield Trap.",
        evaluate=_eval_high_safe_dividend,
    ),
    CriterionSpec(
        id="dividend_growth",
        label="Croissance du dividende (Kings / Aristocrats)",
        category="dividendes",
        description="Valorise les séries longues de hausses annuelles du coupon et le Score de Chowder.",
        evaluate=_eval_dividend_growth,
    ),
    CriterionSpec(
        id="shareholder_yield",
        label="Shareholder Yield (Dividendes + Rachats)",
        category="dividendes",
        description="Cumule le rendement du coupon et les rachats nets d'actions (anti-dilution).",
        evaluate=_eval_shareholder_yield,
    ),
    CriterionSpec(
        id="wide_moat",
        label="MOAT / Avantage compétitif durable (Buffett)",
        category="qualite_moat",
        description="Sélectionne les entreprises à fort ROIC (≥ 15 %), ROE durable et marges opérationnelles élevées.",
        evaluate=_eval_wide_moat,
    ),
    CriterionSpec(
        id="uncle_stock_score",
        label="Uncle Stock Score (/100)",
        category="qualite_moat",
        description="Favorise les entreprises obtenant le meilleur score composite global Uncle Stock (/100).",
        evaluate=eval_uncle_stock_score,
    ),
    CriterionSpec(
        id="ih_score",
        label="IH Score (/9)",
        category="qualite_moat",
        description="Cible les sociétés régulières sur 9 critères fondamentaux (ROCE, faible semi-volatilité, dette maîtrisée).",
        evaluate=eval_ih_score,
    ),
    CriterionSpec(
        id="quality_health_score",
        label="Quality & Financial Health (/100)",
        category="qualite_moat",
        description="Combine la qualité opérationnelle (Quality Score) et la santé du bilan (Financial Health).",
        evaluate=eval_quality_health_score,
    ),
    CriterionSpec(
        id="fortress_balance",
        label="Bilan forteresse & Piotroski",
        category="solidite_croissance",
        description="Exige un endettement net maîtrisé (Dette nette/EBITDA bas), Piotroski ≥ 7 et Altman Z solide.",
        evaluate=_eval_fortress_balance,
    ),
    CriterionSpec(
        id="garp_growth",
        label="Croissance raisonnable GARP (Lynch)",
        category="solidite_croissance",
        description="Combine croissance régulière du chiffre d'affaires / BPA sur 3 ans et ratio PEG maîtrisé.",
        evaluate=_eval_garp_growth,
    ),
    CriterionSpec(
        id="low_volatility",
        label="Profil Défensif & Faible Bêta",
        category="solidite_croissance",
        description="Réduit la sensibilité aux chocs de marché via des actions à bêta contenu (< 0,9).",
        evaluate=_eval_low_volatility,
    ),
    CriterionSpec(
        id="technical_timing",
        label="Timing d'entrée technique (RSI / SMA200)",
        category="solidite_croissance",
        description="Évite d'acheter en surachat extrême et privilégie les replis sains près de la SMA200.",
        evaluate=_eval_technical_timing,
    ),
]


def register_builder_criterion(spec: CriterionSpec) -> None:
    """Point d'extension public : ajoute ou remplace un critère dans le générateur de portefeuilles."""
    for idx, existing in enumerate(BUILDER_CRITERIA_REGISTRY):
        if existing.id == spec.id:
            BUILDER_CRITERIA_REGISTRY[idx] = spec
            return
    BUILDER_CRITERIA_REGISTRY.append(spec)


BUILDER_TEMPLATES: tuple[dict[str, Any], ...] = (
    {
        "id": "balanced_global",
        "name": "Équilibré Mondial (MOAT, Bon Prix & Dividendes)",
        "description": "Allocation mondiale diversifiée sur 8 domaines alliant avantage compétitif, PER maîtrisé et rendement.",
        "pea_only": False,
        "target_lines": 10,
        "sector_weights": {
            "Healthcare": 16,
            "Technology": 16,
            "Industrials": 15,
            "Consumer Defensive": 14,
            "Financial Services": 12,
            "Energy": 10,
            "Utilities": 9,
            "Basic Materials": 8,
        },
        "zone_weights": {
            "eurozone": 40,
            "north_america": 38,
            "europe_ex_euro": 14,
            "asia_pacific": 8,
        },
        "criteria_weights": {
            "wide_moat": 2,
            "low_pe": 2,
            "undervalued_mos": 2,
            "high_safe_dividend": 2,
            "fortress_balance": 1,
        },
    },
    {
        "id": "dividend_income",
        "name": "Rente & Dividendes Solides Multi-Domaines",
        "description": "Portefeuille de rendement pérenne sans concentration sectorielle excessive ni Yield Trap.",
        "pea_only": False,
        "target_lines": 10,
        "sector_weights": {
            "Healthcare": 18,
            "Consumer Defensive": 18,
            "Energy": 15,
            "Utilities": 15,
            "Financial Services": 14,
            "Industrials": 12,
            "Communication Services": 8,
        },
        "zone_weights": {
            "eurozone": 45,
            "north_america": 35,
            "europe_ex_euro": 15,
            "asia_pacific": 5,
        },
        "criteria_weights": {
            "high_safe_dividend": 3,
            "dividend_growth": 2,
            "low_pe": 2,
            "fortress_balance": 1,
        },
    },
    {
        "id": "buffett_moat",
        "name": "Forteresses « Wide Moat » & Qualité",
        "description": "Priorité absolue au ROIC élevé, aux marges durables et aux bilans sains achetés sans surpayer.",
        "pea_only": False,
        "target_lines": 10,
        "sector_weights": {
            "Technology": 22,
            "Healthcare": 20,
            "Industrials": 18,
            "Consumer Defensive": 15,
            "Consumer Cyclical": 15,
            "Financial Services": 10,
        },
        "zone_weights": {
            "north_america": 45,
            "eurozone": 35,
            "europe_ex_euro": 15,
            "asia_pacific": 5,
        },
        "criteria_weights": {
            "wide_moat": 3,
            "fortress_balance": 2,
            "undervalued_mos": 2,
            "fcf_machine": 2,
            "garp_growth": 1,
        },
    },
    {
        "id": "deep_value_mos",
        "name": "Sous-Valorisées & PER Bas (Value)",
        "description": "Cible les plus fortes décotes sur Valeur Intrinsèque, multiples bas et génération de FCF.",
        "pea_only": False,
        "target_lines": 10,
        "sector_weights": {
            "Industrials": 18,
            "Energy": 16,
            "Financial Services": 16,
            "Healthcare": 14,
            "Consumer Cyclical": 14,
            "Basic Materials": 12,
            "Communication Services": 10,
        },
        "zone_weights": {
            "eurozone": 45,
            "north_america": 30,
            "europe_ex_euro": 15,
            "asia_pacific": 10,
        },
        "criteria_weights": {
            "undervalued_mos": 3,
            "low_pe": 3,
            "fcf_machine": 2,
            "fortress_balance": 2,
        },
    },
    {
        "id": "pea_europe",
        "name": "100 % PEA Européen Diversifié",
        "description": "Exclusivement des actions éligibles au PEA réparties sur 8 domaines économiques.",
        "pea_only": True,
        "target_lines": 8,
        "sector_weights": {
            "Industrials": 18,
            "Healthcare": 16,
            "Technology": 14,
            "Consumer Cyclical": 14,
            "Consumer Defensive": 12,
            "Energy": 10,
            "Financial Services": 8,
            "Utilities": 8,
        },
        "zone_weights": {
            "eurozone": 85,
            "europe_ex_euro": 15,
        },
        "criteria_weights": {
            "wide_moat": 2,
            "undervalued_mos": 2,
            "low_pe": 2,
            "high_safe_dividend": 2,
        },
    },
)


def _normalize_pct_map(raw: dict[str, float], valid_ids: set[str]) -> dict[str, float]:
    cleaned = {
        k: float(v)
        for k, v in raw.items()
        if k in valid_ids and isinstance(v, (int, float)) and math.isfinite(float(v)) and float(v) > 0
    }
    total = sum(cleaned.values())
    if total <= 0:
        return {}
    return {k: (v / total) * 100.0 for k, v in cleaned.items()}


def _apportion_slots(norm_pct: dict[str, float], total_slots: int) -> dict[str, int]:
    """Méthode des plus forts restes (Hamilton) garantissant `sum(slots) == total_slots`."""
    if not norm_pct or total_slots <= 0:
        return {}
    active = sorted(norm_pct.items(), key=lambda kv: kv[1], reverse=True)
    # Si le nombre de compartiments actifs dépasse `total_slots`, garder les plus pondérés
    if len(active) > total_slots:
        active = active[:total_slots]
        sub_tot = sum(v for _, v in active) or 1.0
        active = [(k, (v / sub_tot) * 100.0) for k, v in active]

    raw_quotas = {k: (pct / 100.0) * total_slots for k, pct in active}
    # Donner au moins 1 ligne à tout compartiment significatif (>= 40% d'un slot)
    floors = {k: max(1 if q >= 0.4 else 0, int(math.floor(q))) for k, q in raw_quotas.items()}
    while sum(floors.values()) > total_slots:
        # Réduire le compartiment ayant le plus d'excès au-dessus de son quota exact
        victim = max(
            (k for k, c in floors.items() if c > 1),
            key=lambda k: floors[k] - raw_quotas[k],
            default=active[-1][0],
        )
        floors[victim] -= 1

    rem = total_slots - sum(floors.values())
    if rem > 0:
        by_rem = sorted(active, key=lambda kv: raw_quotas[kv[0]] - floors[kv[0]], reverse=True)
        for idx in range(rem):
            floors[by_rem[idx % len(by_rem)][0]] += 1
    return {k: c for k, c in floors.items() if c > 0}


def _optimize_joint_weights(
    picked: list[dict[str, Any]],
    *,
    norm_sectors: dict[str, float],
    norm_zones: dict[str, float],
    max_single_pct: float,
) -> list[float]:
    """Ajustement proportionnel itératif amorti (IPF) sous bornes `[min_w, max_w]`."""
    m = len(picked)
    if m == 0:
        return []
    if m == 1:
        return [1.0]

    max_w = max(1.0 / m, min(1.0, max_single_pct / 100.0))
    min_w = min(0.015, 0.4 / m)

    # Cibles marginales restreintes aux domaines & zones effectivement présents dans `picked`
    present_secs = {p["sector_id"] for p in picked}
    present_zones = {p["zone_id"] for p in picked}
    t_sec = {s: norm_sectors.get(s, 0.0) for s in present_secs}
    s_sum = sum(t_sec.values())
    t_sec = {s: (v / s_sum) if s_sum > 0 else (1.0 / len(present_secs)) for s, v in t_sec.items()}

    t_zone = {z: norm_zones.get(z, 0.0) for z in present_zones}
    z_sum = sum(t_zone.values())
    t_zone = {z: (v / z_sum) if z_sum > 0 else (1.0 / len(present_zones)) for z, v in t_zone.items()}

    # Initialisation modulée par le score qualité du titre
    weights = [0.8 + 0.4 * (float(p["composite_score"]) / 100.0) for p in picked]
    tot = sum(weights)
    weights = [w / tot for w in weights]

    for _ in range(50):
        cur_sec: dict[str, float] = {}
        cur_z: dict[str, float] = {}
        for p, w in zip(picked, weights):
            cur_sec[p["sector_id"]] = cur_sec.get(p["sector_id"], 0.0) + w
            cur_z[p["zone_id"]] = cur_z.get(p["zone_id"], 0.0) + w

        for i, p in enumerate(picked):
            cs = cur_sec.get(p["sector_id"], 0.0)
            ts = t_sec.get(p["sector_id"], 0.0)
            cz = cur_z.get(p["zone_id"], 0.0)
            tz = t_zone.get(p["zone_id"], 0.0)
            factor = 1.0
            if cs > 1e-9 and ts > 0:
                factor *= (ts / cs) ** 0.48
            if cz > 1e-9 and tz > 0:
                factor *= (tz / cz) ** 0.48
            weights[i] *= factor

        # Projection bornée sur le simplexe `[min_w, max_w]`
        tot_w = sum(weights) or 1.0
        weights = [w / tot_w for w in weights]
        for _proj in range(6):
            excess = 0.0
            free_idx: list[int] = []
            for i, w in enumerate(weights):
                if w > max_w:
                    excess += w - max_w
                    weights[i] = max_w
                elif w < min_w:
                    excess += w - min_w
                    weights[i] = min_w
                else:
                    free_idx.append(i)
            if abs(excess) < 1e-7 or not free_idx:
                break
            free_sum = sum(weights[i] for i in free_idx) or 1.0
            for i in free_idx:
                weights[i] += excess * (weights[i] / free_sum)

    final_sum = sum(weights) or 1.0
    return [w / final_sum for w in weights]


def _load_universe_for_builder(
    db_path: Path,
    *,
    pea_only: bool,
    exclude_symbols: set[str],
    fx_map: dict[str, float],
) -> tuple[list[dict[str, Any]], dict[str, int], dict[str, int]]:
    with _connect(db_path) as conn:
        rows = conn.execute(
            """
            SELECT s.symbol, s.eod_ticker, s.name, s.exchange, s.country, s.market_zone,
                   s.currency, s.sector, s.price, s.pe_ttm, s.pe_forward, s.peg_ratio,
                   s.ev_ebitda, s.pb_ratio, s.fcf_yield_pct, s.dividend_yield_pct,
                   s.roic_pct, s.roe_pct, s.op_margin_pct, s.net_debt_ebitda,
                   s.rev_cagr_3y_pct, s.eps_cagr_3y_pct, s.beta, s.ih_score, s.piotroski_f,
                   s.altman_z, s.mos_intrinsic_pct, s.scores_json, s.metrics_json,
                   t.rsi_14, t.sma200
            FROM finance_screener_snapshots s
            LEFT JOIN finance_screener_technicals t
              ON t.symbol = s.symbol AND t.timeframe = 'day'
            WHERE s.asset_type = 'stock'
              AND COALESCE(s.is_primary_listing, 1) = 1
              AND s.price IS NOT NULL AND s.price > 0
            ORDER BY COALESCE(s.has_fundamentals, 0) DESC, COALESCE(s.market_cap, 0) DESC
            LIMIT 5000
            """
        ).fetchall()

    stocks: list[dict[str, Any]] = []
    sec_counts: dict[str, int] = {s["id"]: 0 for s in BUILDER_SECTORS}
    zone_counts: dict[str, int] = {z["id"]: 0 for z in BUILDER_ZONES}

    for r in rows:
        sym = str(r["symbol"]).upper()
        exch = str(r["exchange"] or "")
        mzone = str(r["market_zone"] or "")
        pea_ok = is_pea_eligible(sym, exch, mzone)
        if pea_only and not pea_ok:
            continue

        metrics: dict[str, Any] = {}
        if r["metrics_json"]:
            try:
                parsed = json.loads(str(r["metrics_json"]))
                if isinstance(parsed, dict):
                    metrics = parsed
            except ValueError:
                pass

        turnover = _num(metrics.get("avg_turnover_3m_eur"))
        if turnover is not None and turnover < 40_000:
            continue

        sec_id = canonicalize_builder_sector(r["sector"])
        zone_id = classify_builder_zone(r["country"], market_zone=mzone, exchange=exch, symbol=sym)
        sec_counts[sec_id] = sec_counts.get(sec_id, 0) + 1
        zone_counts[zone_id] = zone_counts.get(zone_id, 0) + 1

        if sym in exclude_symbols:
            continue

        curr = str(r["currency"] or "EUR").upper()
        price = float(r["price"])
        fx_unit = convert_amount_to_eur(1.0, curr, is_per_share_price=True, fx_map=fx_map) or 1.0
        price_eur = round(price * fx_unit, 2)
        canon_country = canonicalize_country(r["country"], exchange=exch, symbol=sym) or str(r["country"] or "")

        scores_extracted = extract_scores_from_json(r["scores_json"])
        merged: dict[str, Any] = {
            **dict(r),
            "symbol": sym,
            "eod_ticker": str(r["eod_ticker"] or sym),
            "name": str(r["name"] or sym),
            "country": canon_country,
            "sector_id": sec_id,
            "zone_id": zone_id,
            "pea_eligible": pea_ok,
            "currency": curr,
            "price": round(price, 2),
            "price_eur": price_eur,
            "ih_score": _num(r["ih_score"]),
            "uncle_stock_score": scores_extracted["uncle_stock_score"],
            "quality_score": scores_extracted["quality_score"],
            "financial_health_score": scores_extracted["financial_health_score"],
            "value_score": scores_extracted["value_score"],
            "roe_5y_avg_pct": _num(metrics.get("roe_5y_avg_pct")),
            "div_safety_score": _num(metrics.get("div_safety_score")),
            "div_consecutive_growth_years": int(_num(metrics.get("div_consecutive_growth_years")) or 0),
            "div_tier": int(_num(metrics.get("div_tier")) or 0),
            "div_cagr_5y_pct": _num(metrics.get("div_cagr_5y_pct")),
            "chowder_score": _num(metrics.get("chowder_score")),
            "fcf_payout_pct": _num(metrics.get("fcf_payout_pct")),
            "shareholder_yield_pct": _num(metrics.get("shareholder_yield_pct")),
            "iv_corrected": _num(metrics.get("iv_corrected")),
            "div_ex_date": metrics.get("div_ex_date"),
            "div_payments_per_year": int(_num(metrics.get("div_payments_per_year")) or 0) or None,
        }
        stocks.append(merged)

    return stocks, sec_counts, zone_counts


DIVIDEND_PROFILES_CATALOG: tuple[dict[str, Any], ...] = (
    {"id": "", "label": "Tous profils", "description": "Pas de filtre pré-imposé sur l'historique du coupon."},
    {"id": "kings", "label": "Dividend Kings (≥ 50 ans)", "description": "Au moins 50 années consécutives de hausse du dividende."},
    {"id": "aristocrats", "label": "Dividend Aristocrats (≥ 25 ans)", "description": "Champions US & Europe ≥ 25 ans de hausse consécutive."},
    {"id": "achievers", "label": "Dividend Achievers (≥ 10 ans)", "description": "Croissance régulière du coupon depuis ≥ 10 ans & Sûreté ≥ 55."},
    {"id": "high_yield_safe", "label": "Forts Dividendes Sûrs", "description": "Rendement ≥ 4 % filtré anti-Yield Trap (Sûreté V2 ≥ 60)."},
    {"id": "shareholder_yield", "label": "Shareholder Yield (Div. + Rachats)", "description": "Rendement global actionnaire (coupon + buybacks) ≥ 4,5 %."},
)


def get_builder_catalog(db_path: Path, user_id: str) -> dict[str, Any]:
    """Retourne les domaines, zones, critères enregistrés, profils dividendes, modèles et poches."""
    init_warehouse(db_path)
    fx_map = load_fx_to_eur_map(db_path)
    _, sec_counts, zone_counts = _load_universe_for_builder(
        db_path, pea_only=False, exclude_symbols=set(), fx_map=fx_map
    )
    snap = compute_portfolio_snapshot(db_path, user_id, portfolio_id="all", range_key="1y")
    div_univ = get_dividend_universes_status(db_path)["universes"]
    cur_inv = float(snap["summary"].get("invested_value_eur") or 0.0)
    cur_sec_eur: dict[str, float] = {}
    cur_zone_eur: dict[str, float] = {}
    for h in snap["holdings"]:
        vh = float(h.get("value_eur") or 0.0)
        if vh <= 0:
            continue
        sh = canonicalize_builder_sector(h.get("sector"))
        zh = classify_builder_zone(h.get("country"), symbol=h.get("symbol"))
        cur_sec_eur[sh] = cur_sec_eur.get(sh, 0.0) + vh
        cur_zone_eur[zh] = cur_zone_eur.get(zh, 0.0) + vh
    return {
        "sectors": [
            {
                **s,
                "available_count": sec_counts.get(s["id"], 0),
                "current_pct": round((cur_sec_eur.get(s["id"], 0.0) / cur_inv) * 100.0, 1) if cur_inv > 0 else 0.0,
            }
            for s in BUILDER_SECTORS
        ],
        "zones": [
            {
                **z,
                "available_count": zone_counts.get(z["id"], 0),
                "current_pct": round((cur_zone_eur.get(z["id"], 0.0) / cur_inv) * 100.0, 1) if cur_inv > 0 else 0.0,
            }
            for z in BUILDER_ZONES
        ],
        "criteria_categories": list(BUILDER_CRITERIA_CATEGORIES),
        "criteria": [
            {
                "id": c.id,
                "label": c.label,
                "category": c.category,
                "description": c.description,
            }
            for c in BUILDER_CRITERIA_REGISTRY
        ],
        "dividend_profiles": list(DIVIDEND_PROFILES_CATALOG),
        "dividend_universes": div_univ,
        "templates": list(BUILDER_TEMPLATES),
        "portfolios": snap["portfolios"],
        "current_summary": snap["summary"],
    }


def _passes_dividend_filters(
    item: dict[str, Any],
    *,
    dividend_profile: str,
    min_dividend_yield_pct: float | None,
    min_safety_score: float | None,
    min_growth_streak_years: int | None,
    min_chowder_score: float | None,
    max_fcf_payout_pct: float | None,
    payment_frequency: int | None,
) -> bool:
    dy = _num(item.get("dividend_yield_pct")) or 0.0
    safety = _num(item.get("div_safety_score"))
    streak = int(_num(item.get("div_consecutive_growth_years")) or 0)
    chowder = _num(item.get("chowder_score"))
    fcf_po = _num(item.get("fcf_payout_pct"))
    sh_y = _num(item.get("shareholder_yield_pct")) or dy
    freq = item.get("div_payments_per_year")

    prof = (dividend_profile or "").strip().lower()
    if prof == "kings" and streak < 50:
        return False
    if prof == "aristocrats" and streak < 25:
        return False
    if prof == "achievers" and (streak < 10 or (safety is not None and safety < 55.0)):
        return False
    if prof == "high_yield_safe" and (dy < 4.0 or (safety is not None and safety < 60.0)):
        return False
    if prof == "shareholder_yield" and sh_y < 4.5:
        return False

    if min_dividend_yield_pct is not None and dy < min_dividend_yield_pct:
        return False
    if min_safety_score is not None and (safety is None or safety < min_safety_score):
        return False
    if min_growth_streak_years is not None and streak < min_growth_streak_years:
        return False
    if min_chowder_score is not None and (chowder is None or chowder < min_chowder_score):
        return False
    if max_fcf_payout_pct is not None and fcf_po is not None and fcf_po > max_fcf_payout_pct:
        return False
    if payment_frequency is not None and payment_frequency > 0 and freq != payment_frequency:
        return False
    return True


def preview_builder_universe_count(
    db_path: Path,
    user_id: str,
    *,
    pea_only: bool = False,
    exclude_held: bool = False,
    exclude_symbols: list[str] | None = None,
    dividend_policy: str = "any",
    no_dividend_strict: bool = False,
    target_dividend_yield_pct: float | None = None,
    dividend_profile: str = "",
    min_dividend_yield_pct: float | None = None,
    min_safety_score: float | None = None,
    min_growth_streak_years: int | None = None,
    min_chowder_score: float | None = None,
    max_fcf_payout_pct: float | None = None,
    payment_frequency: int | None = None,
    min_uncle_score: float | None = None,
    min_ih_score: float | None = None,
    min_piotroski_f: float | None = None,
    min_quality_score: float | None = None,
    min_financial_health_score: float | None = None,
    min_value_score: float | None = None,
    min_mos_pct: float | None = None,
    max_pe_ttm: float | None = None,
) -> dict[str, Any]:
    """Compte rapidement (0 crédit EODHD) les actions éligibles par zone et secteur pour un jeu de filtres."""
    init_warehouse(db_path)
    fx_map = load_fx_to_eur_map(db_path)
    excl: set[str] = {str(s).strip().upper() for s in (exclude_symbols or []) if str(s).strip()}
    if exclude_held:
        with _connect(db_path) as conn:
            rows = conn.execute(
                "SELECT symbol FROM finance_user_portfolio_holdings WHERE user_id = ?",
                (user_id,),
            ).fetchall()
            excl.update(str(r["symbol"]).upper() for r in rows)

    raw_universe, _, _ = _load_universe_for_builder(
        db_path, pea_only=pea_only, exclude_symbols=excl, fx_map=fx_map
    )
    by_zone: dict[str, int] = {z["id"]: 0 for z in BUILDER_ZONES}
    by_sector: dict[str, int] = {s["id"]: 0 for s in BUILDER_SECTORS}
    eligible = 0
    for u in raw_universe:
        if not _passes_dividend_filters(
            u,
            dividend_profile=dividend_profile,
            min_dividend_yield_pct=min_dividend_yield_pct,
            min_safety_score=min_safety_score,
            min_growth_streak_years=min_growth_streak_years,
            min_chowder_score=min_chowder_score,
            max_fcf_payout_pct=max_fcf_payout_pct,
            payment_frequency=payment_frequency,
        ):
            continue
        if not passes_quality_and_policy_filters(
            u,
            min_uncle_score=min_uncle_score,
            min_ih_score=min_ih_score,
            min_piotroski_f=min_piotroski_f,
            min_quality_score=min_quality_score,
            min_financial_health_score=min_financial_health_score,
            min_value_score=min_value_score,
            min_mos_pct=min_mos_pct,
            max_pe_ttm=max_pe_ttm,
            dividend_policy=dividend_policy,
            no_dividend_strict=no_dividend_strict,
            target_dividend_yield_pct=target_dividend_yield_pct,
        ):
            continue
        eligible += 1
        by_zone[u["zone_id"]] = by_zone.get(u["zone_id"], 0) + 1
        by_sector[u["sector_id"]] = by_sector.get(u["sector_id"], 0) + 1

    return {
        "eligible_count": eligible,
        "total_universe_count": len(raw_universe),
        "by_zone": by_zone,
        "by_simple_zone": aggregate_simple_zone_counts(by_zone),
        "by_sector": by_sector,
    }


def generate_custom_portfolio(
    db_path: Path,
    user_id: str,
    *,
    portfolio_id: str | None = "all",
    expand_existing: bool = False,
    total_capital_eur: float = 10_000.0,
    target_lines: int = 10,
    max_per_sector: int = 0,
    pea_only: bool = False,
    exclude_held: bool = False,
    exclude_symbols: list[str] | None = None,
    max_single_stock_pct: float = 18.0,
    sector_weights: dict[str, float] | None = None,
    zone_weights: dict[str, float] | None = None,
    criteria_weights: dict[str, float] | None = None,
    dividend_policy: str = "any",
    no_dividend_strict: bool = False,
    target_dividend_yield_pct: float | None = None,
    dividend_profile: str = "",
    min_dividend_yield_pct: float | None = None,
    min_safety_score: float | None = None,
    min_growth_streak_years: int | None = None,
    min_chowder_score: float | None = None,
    max_fcf_payout_pct: float | None = None,
    payment_frequency: int | None = None,
    min_uncle_score: float | None = None,
    min_ih_score: float | None = None,
    min_piotroski_f: float | None = None,
    min_quality_score: float | None = None,
    min_financial_health_score: float | None = None,
    min_value_score: float | None = None,
    min_mos_pct: float | None = None,
    max_pe_ttm: float | None = None,
) -> dict[str, Any]:
    """Génère ou agrandit un portefeuille selon Domaines %, Zones %, Critères & Filtres Dividendes."""
    init_warehouse(db_path)
    fx_map = load_fx_to_eur_map(db_path)
    capital = max(200.0, float(total_capital_eur))
    n_lines = max(2, min(40, int(target_lines)))
    max_single = max(5.0, min(100.0, float(max_single_stock_pct)))
    sec_cap = max(0, int(max_per_sector))

    existing_snap = (
        compute_portfolio_snapshot(db_path, user_id, portfolio_id=portfolio_id, range_key="1y")
        if expand_existing
        else None
    )

    held_syms: set[str] = set()
    if exclude_held or expand_existing:
        if existing_snap:
            held_syms = {str(h["symbol"]).upper() for h in existing_snap["holdings"]}
        else:
            with _connect(db_path) as conn:
                rows = conn.execute(
                    "SELECT symbol FROM finance_user_portfolio_holdings WHERE user_id = ?",
                    (user_id,),
                ).fetchall()
                held_syms = {str(r["symbol"]).upper() for r in rows}

    manual_excl = {str(s).strip().upper() for s in (exclude_symbols or []) if str(s).strip()}
    combined_excl = (held_syms if exclude_held else set()) | manual_excl
    raw_universe, _, raw_zone_counts = _load_universe_for_builder(
        db_path,
        pea_only=pea_only,
        exclude_symbols=combined_excl,
        fx_map=fx_map,
    )
    if not raw_universe:
        raise ValueError(
            "Aucune action éligible trouvée dans l'entrepôt local. Synchronisez d'abord quelques marchés dans l'onglet Synchro."
        )

    warnings: list[str] = []
    filtered_univ = [
        u
        for u in raw_universe
        if _passes_dividend_filters(
            u,
            dividend_profile=dividend_profile,
            min_dividend_yield_pct=min_dividend_yield_pct,
            min_safety_score=min_safety_score,
            min_growth_streak_years=min_growth_streak_years,
            min_chowder_score=min_chowder_score,
            max_fcf_payout_pct=max_fcf_payout_pct,
            payment_frequency=payment_frequency,
        )
        and passes_quality_and_policy_filters(
            u,
            min_uncle_score=min_uncle_score,
            min_ih_score=min_ih_score,
            min_piotroski_f=min_piotroski_f,
            min_quality_score=min_quality_score,
            min_financial_health_score=min_financial_health_score,
            min_value_score=min_value_score,
            min_mos_pct=min_mos_pct,
            max_pe_ttm=max_pe_ttm,
            dividend_policy=dividend_policy,
            no_dividend_strict=no_dividend_strict,
            target_dividend_yield_pct=target_dividend_yield_pct,
        )
    ]
    eligible_universe_count = len(filtered_univ)
    if len(filtered_univ) >= 2:
        universe = filtered_univ
    elif len(filtered_univ) == 1 and n_lines <= 2:
        universe = filtered_univ
    else:
        if len(filtered_univ) != len(raw_universe):
            warnings.append(
                f"Filtres qualité/dividendes stricts : {len(filtered_univ)} seul(s) titre(s) exact(s) en base locale ; sélection élargie aux meilleures actions disponibles."
            )
        universe = raw_universe

    valid_secs = {s["id"] for s in BUILDER_SECTORS}
    valid_zones = {z["id"] for z in BUILDER_ZONES}
    sec_labels = {s["id"]: s["label"] for s in BUILDER_SECTORS}
    zone_labels = {z["id"]: z["label"] for z in BUILDER_ZONES}

    norm_sectors = _normalize_pct_map(sector_weights or {}, valid_secs)
    if not norm_sectors:
        # Équipondération par défaut sur les domaines présents en base
        present = sorted({u["sector_id"] for u in universe})
        norm_sectors = {s: 100.0 / len(present) for s in present}

    expanded_zones = expand_zone_weights(
        zone_weights,
        universe_zone_counts=raw_zone_counts,
        pea_only=pea_only,
    )
    norm_zones = _normalize_pct_map(expanded_zones, valid_zones)
    if pea_only:
        # Restreindre automatiquement les cibles géographiques aux zones compatibles PEA si besoin
        pea_z = {z: v for z, v in norm_zones.items() if z in ("eurozone", "europe_ex_euro")}
        norm_zones = _normalize_pct_map(pea_z, valid_zones) if pea_z else {"eurozone": 85.0, "europe_ex_euro": 15.0}
    elif not norm_zones:
        present_z = sorted({u["zone_id"] for u in universe})
        norm_zones = {z: 100.0 / len(present_z) for z in present_z}

    # En mode `expand_existing`, orienter les nouveaux achats vers les domaines & zones sous-pondérés du portefeuille !
    purchase_sectors = dict(norm_sectors)
    purchase_zones = dict(norm_zones)
    if expand_existing and existing_snap and existing_snap["holdings"]:
        existing_invested = float(existing_snap["summary"]["invested_value_eur"] or 0.0)
        if existing_invested > 0:
            total_target_val = existing_invested + capital
            ex_sec_eur: dict[str, float] = {}
            ex_zone_eur: dict[str, float] = {}
            for h in existing_snap["holdings"]:
                val_h = float(h.get("value_eur") or 0.0)
                if val_h <= 0:
                    continue
                s_h = canonicalize_builder_sector(h.get("sector"))
                z_h = classify_builder_zone(h.get("country"), symbol=h.get("symbol"))
                ex_sec_eur[s_h] = ex_sec_eur.get(s_h, 0.0) + val_h
                ex_zone_eur[z_h] = ex_zone_eur.get(z_h, 0.0) + val_h

            gap_sec = {
                s: max(0.0, total_target_val * (pct / 100.0) - ex_sec_eur.get(s, 0.0))
                for s, pct in norm_sectors.items()
            }
            norm_gap_sec = _normalize_pct_map(gap_sec, valid_secs)
            if norm_gap_sec:
                purchase_sectors = norm_gap_sec

            gap_zone = {
                z: max(0.0, total_target_val * (pct / 100.0) - ex_zone_eur.get(z, 0.0))
                for z, pct in norm_zones.items()
            }
            norm_gap_zone = _normalize_pct_map(gap_zone, valid_zones)
            if norm_gap_zone:
                purchase_zones = norm_gap_zone

    active_crit = {
        c.id: float((criteria_weights or {}).get(c.id, 0.0))
        for c in BUILDER_CRITERIA_REGISTRY
        if float((criteria_weights or {}).get(c.id, 0.0)) > 0
    }
    if not active_crit:
        active_crit = {"wide_moat": 1.0, "low_pe": 1.0, "undervalued_mos": 1.0, "high_safe_dividend": 1.0}
    crit_total_w = sum(active_crit.values()) or 1.0
    crit_by_id = {c.id: c for c in BUILDER_CRITERIA_REGISTRY}

    # 1. Notation multicritère de chaque action de l'univers
    target_yield_active = (
        (dividend_policy or "any").strip().lower() == "dividend"
        and target_dividend_yield_pct is not None
        and target_dividend_yield_pct > 0
    )
    eff_total_w = crit_total_w + (1.5 if target_yield_active else 0.0)
    for item in universe:
        weighted_sum = 0.0
        badges: list[str] = []
        sub_scores: dict[str, float] = {}
        for cid, cw in active_crit.items():
            spec = crit_by_id.get(cid)
            if not spec:
                continue
            sc_val, badge = spec.evaluate(item)
            sub_scores[cid] = round(sc_val, 1)
            weighted_sum += sc_val * cw
            if badge and len(badges) < 4:
                badges.append(badge)
        if target_yield_active and target_dividend_yield_pct is not None:
            weighted_sum += score_target_dividend_alignment(item, target_dividend_yield_pct) * 1.5
        item["composite_score"] = round(weighted_sum / eff_total_w, 1)
        item["criteria_scores"] = sub_scores
        item["match_badges"] = badges

    universe.sort(key=lambda x: x["composite_score"], reverse=True)

    # 2. Quotas de lignes par Domaine & par Zone, puis affectation conjointe
    eff_slots = min(n_lines, len(universe))
    sec_slots = _apportion_slots(purchase_sectors, eff_slots)
    if sec_cap > 0:
        sec_slots = {s: min(c, sec_cap) for s, c in sec_slots.items() if min(c, sec_cap) > 0}
    zone_slots_rem = _apportion_slots(purchase_zones, sum(sec_slots.values()) or eff_slots)
    zone_rem_pct = dict(purchase_zones)
    zone_univ_counts: dict[str, int] = {}
    for u in universe:
        zone_univ_counts[u["zone_id"]] = zone_univ_counts.get(u["zone_id"], 0) + 1

    picked: list[dict[str, Any]] = []
    picked_syms: set[str] = set()
    picked_sec_counts: dict[str, int] = {}

    # Ordonner les domaines du plus contraint au plus large
    by_sec_pool: dict[str, list[dict[str, Any]]] = {}
    for u in universe:
        by_sec_pool.setdefault(u["sector_id"], []).append(u)

    ordered_sec_slots: list[str] = []
    for s_id, count in sorted(sec_slots.items(), key=lambda kv: (len(by_sec_pool.get(kv[0], [])), -kv[1])):
        ordered_sec_slots.extend([s_id] * count)

    per_slot_pct = 100.0 / max(1, len(ordered_sec_slots))
    for s_id in ordered_sec_slots:
        if sec_cap > 0 and picked_sec_counts.get(s_id, 0) >= sec_cap:
            continue
        sec_cands = [c for c in by_sec_pool.get(s_id, []) if c["symbol"] not in picked_syms]
        if not sec_cands:
            warnings.append(f"Domaine « {sec_labels.get(s_id, s_id)} » sous-alimenté en base : report sur les meilleurs titres disponibles.")
            sec_cands = [
                c
                for c in universe
                if c["symbol"] not in picked_syms
                and (sec_cap == 0 or picked_sec_counts.get(c["sector_id"], 0) < sec_cap)
            ]
        if not sec_cands:
            break

        # Privilégier les zones ayant encore des slots requis (en commençant par les zones les plus rares en base)
        zones_in_sec = {c["zone_id"] for c in sec_cands}
        preferred_zones = sorted(
            zones_in_sec,
            key=lambda z: (
                1 if zone_slots_rem.get(z, 0) > 0 else 0,
                -zone_univ_counts.get(z, 9999) if zone_slots_rem.get(z, 0) > 0 else 0,
                zone_rem_pct.get(z, -50.0),
            ),
            reverse=True,
        )
        chosen: dict[str, Any] | None = None
        for z_try in preferred_zones:
            z_matches = [c for c in sec_cands if c["zone_id"] == z_try]
            if z_matches:
                chosen = z_matches[0]
                break
        if chosen is None:
            chosen = sec_cands[0]

        picked.append(chosen)
        picked_syms.add(chosen["symbol"])
        picked_sec_counts[chosen["sector_id"]] = picked_sec_counts.get(chosen["sector_id"], 0) + 1
        z_used = chosen["zone_id"]
        if zone_slots_rem.get(z_used, 0) > 0:
            zone_slots_rem[z_used] -= 1
        zone_rem_pct[z_used] = zone_rem_pct.get(z_used, 0.0) - per_slot_pct

    # 3. Optimisation continue des pondérations pour épouser à la fois Domaines % et Zones %
    opt_weights = _optimize_joint_weights(
        picked,
        norm_sectors=purchase_sectors,
        norm_zones=purchase_zones,
        max_single_pct=max_single,
    )

    user_ports = list_user_portfolios(db_path, user_id)
    pea_pocket_id = next((p["id"] for p in user_ports if p["account_type"] == "pea"), "")
    cto_pocket_id = next((p["id"] for p in user_ports if p["account_type"] != "pea"), "")
    default_pocket_id = user_ports[0]["id"] if user_ports else ""

    lines_out: list[dict[str, Any]] = []
    achieved_sec: dict[str, float] = {}
    achieved_zone: dict[str, float] = {}
    annual_div_eur = 0.0
    cal_monthly = [0.0] * 12
    pe_val_sum = 0.0
    pe_earn_sum = 0.0
    roic_w_sum = 0.0
    roic_val_sum = 0.0
    mos_w_sum = 0.0
    mos_val_sum = 0.0

    for item, w in zip(picked, opt_weights):
        w_pct = round(w * 100.0, 2)
        amt_eur = round(capital * w, 2)
        px_eur = item["price_eur"]
        shares = round(amt_eur / px_eur, 4) if px_eur > 0 else 0.0
        dy = _num(item.get("dividend_yield_pct")) or 0.0
        line_div = round(amt_eur * (dy / 100.0), 2)
        annual_div_eur += line_div

        if line_div > 0:
            div_snap = get_snapshot(db_path, item["symbol"], "dividends", include_raw=True)
            div_raw = div_snap.get("raw") if (div_snap and isinstance(div_snap.get("raw"), list)) else None
            m_add = _estimate_monthly_dividends(line_div, div_raw, item.get("div_payments_per_year"))
            for idx in range(12):
                cal_monthly[idx] = round(cal_monthly[idx] + m_add[idx], 2)

        pe_v = _num(item.get("pe_ttm"))
        if pe_v and pe_v > 0:
            pe_val_sum += amt_eur
            pe_earn_sum += amt_eur / pe_v
        roic_v = _num(item.get("roic_pct"))
        if roic_v is not None:
            roic_w_sum += amt_eur * roic_v
            roic_val_sum += amt_eur
        mos_v = _num(item.get("mos_intrinsic_pct"))
        if mos_v is not None:
            mos_w_sum += amt_eur * mos_v
            mos_val_sum += amt_eur

        achieved_sec[item["sector_id"]] = achieved_sec.get(item["sector_id"], 0.0) + w * 100.0
        achieved_zone[item["zone_id"]] = achieved_zone.get(item["zone_id"], 0.0) + w * 100.0

        pref_pocket = (
            pea_pocket_id if (item["pea_eligible"] and pea_pocket_id) else (cto_pocket_id or default_pocket_id)
        )
        verdict_info = evaluate_valuation_verdict(
            price=item["price"],
            pe_ttm=pe_v,
            pe_forward=_num(item.get("pe_forward")),
            mos_intrinsic_pct=mos_v,
            iv_corrected=_num(item.get("iv_corrected")),
            dividend_yield_pct=dy,
            div_safety_score=_num(item.get("div_safety_score")),
            fcf_payout_pct=_num(item.get("fcf_payout_pct")),
            roic_pct=roic_v,
            rsi_14=_num(item.get("rsi_14")),
            sma200=_num(item.get("sma200")),
        )
        lines_out.append(
            {
                "symbol": item["symbol"],
                "eod_ticker": item["eod_ticker"],
                "name": item["name"],
                "sector_id": item["sector_id"],
                "sector_label": sec_labels.get(item["sector_id"], item["sector_id"]),
                "zone_id": item["zone_id"],
                "zone_label": zone_labels.get(item["zone_id"], item["zone_id"]),
                "country": item["country"],
                "pea_eligible": item["pea_eligible"],
                "already_held": item["symbol"] in held_syms,
                "suggested_pocket_id": pref_pocket,
                "currency": item["currency"],
                "price": item["price"],
                "price_eur": px_eur,
                "weight_pct": w_pct,
                "amount_eur": amt_eur,
                "estimated_shares": shares,
                "composite_score": item["composite_score"],
                "match_badges": item["match_badges"],
                "verdict": verdict_info["verdict"],
                "verdict_label": verdict_info["label"],
                "verdict_reason": verdict_info["reason"],
                "target_buy_price": verdict_info["target_buy_price"],
                "pe_ttm": round(pe_v, 1) if pe_v else None,
                "roic_pct": round(roic_v, 1) if roic_v is not None else None,
                "mos_intrinsic_pct": round(mos_v, 1) if mos_v is not None else None,
                "uncle_stock_score": round(float(item["uncle_stock_score"]), 1)
                if item.get("uncle_stock_score") is not None
                else None,
                "ih_score": round(float(item["ih_score"]), 1) if item.get("ih_score") is not None else None,
                "piotroski_f": round(float(item["piotroski_f"]), 1) if item.get("piotroski_f") is not None else None,
                "quality_score": round(float(item["quality_score"]), 1)
                if item.get("quality_score") is not None
                else None,
                "financial_health_score": round(float(item["financial_health_score"]), 1)
                if item.get("financial_health_score") is not None
                else None,
                "value_score": round(float(item["value_score"]), 1) if item.get("value_score") is not None else None,
                "dividend_yield_pct": round(dy, 2),
                "div_safety_score": _num(item.get("div_safety_score")),
                "div_consecutive_growth_years": item.get("div_consecutive_growth_years") or 0,
                "chowder_score": _num(item.get("chowder_score")),
                "fcf_payout_pct": _num(item.get("fcf_payout_pct")),
                "shareholder_yield_pct": _num(item.get("shareholder_yield_pct")),
                "div_payments_per_year": item.get("div_payments_per_year"),
                "annual_dividend_eur": line_div,
            }
        )

    lines_out.sort(key=lambda x: x["amount_eur"], reverse=True)

    # En mode `expand_existing`, calculer aussi la répartition globale du portefeuille (Existant + Ajouts)
    if expand_existing and existing_snap and existing_snap["holdings"]:
        tot_after = float(existing_snap["summary"]["invested_value_eur"] or 0.0) + sum(
            ln["amount_eur"] for ln in lines_out
        )
        comb_sec: dict[str, float] = {}
        comb_zone: dict[str, float] = {}
        for h in existing_snap["holdings"]:
            vh = float(h.get("value_eur") or 0.0)
            if vh <= 0:
                continue
            sh = canonicalize_builder_sector(h.get("sector"))
            zh = classify_builder_zone(h.get("country"), symbol=h.get("symbol"))
            comb_sec[sh] = comb_sec.get(sh, 0.0) + vh
            comb_zone[zh] = comb_zone.get(zh, 0.0) + vh
        for ln in lines_out:
            comb_sec[ln["sector_id"]] = comb_sec.get(ln["sector_id"], 0.0) + ln["amount_eur"]
            comb_zone[ln["zone_id"]] = comb_zone.get(ln["zone_id"], 0.0) + ln["amount_eur"]
        if tot_after > 0:
            achieved_sec = {s: (v / tot_after) * 100.0 for s, v in comb_sec.items()}
            achieved_zone = {z: (v / tot_after) * 100.0 for z, v in comb_zone.items()}

    before_after_sim = simulate_cash_allocation(
        db_path,
        user_id,
        portfolio_id=portfolio_id or "all",
        allocations=[
            {
                "symbol": ln["symbol"],
                "pocket_id": ln["suggested_pocket_id"],
                "amount_eur": ln["amount_eur"],
            }
            for ln in lines_out
        ],
    )

    all_secs_union = sorted(
        set(norm_sectors) | set(achieved_sec),
        key=lambda s: max(norm_sectors.get(s, 0.0), achieved_sec.get(s, 0.0)),
        reverse=True,
    )
    sector_comparison = [
        {
            "id": s,
            "label": sec_labels.get(s, s),
            "target_pct": round(norm_sectors.get(s, 0.0), 1),
            "achieved_pct": round(achieved_sec.get(s, 0.0), 1),
            "delta_pct": round(achieved_sec.get(s, 0.0) - norm_sectors.get(s, 0.0), 1),
        }
        for s in all_secs_union
        if norm_sectors.get(s, 0.0) > 0 or achieved_sec.get(s, 0.0) > 0
    ]

    all_zones_union = sorted(
        set(norm_zones) | set(achieved_zone),
        key=lambda z: max(norm_zones.get(z, 0.0), achieved_zone.get(z, 0.0)),
        reverse=True,
    )
    zone_comparison = [
        {
            "id": z,
            "label": zone_labels.get(z, z),
            "target_pct": round(norm_zones.get(z, 0.0), 1),
            "achieved_pct": round(achieved_zone.get(z, 0.0), 1),
            "delta_pct": round(achieved_zone.get(z, 0.0) - norm_zones.get(z, 0.0), 1),
        }
        for z in all_zones_union
        if norm_zones.get(z, 0.0) > 0 or achieved_zone.get(z, 0.0) > 0
    ]

    score_avgs = compute_weighted_score_averages([(ln, float(ln["amount_eur"])) for ln in lines_out])

    return {
        "expand_existing": bool(expand_existing),
        "summary": {
            "total_capital_eur": round(sum(ln["amount_eur"] for ln in lines_out), 2),
            "lines_count": len(lines_out),
            "distinct_sectors": len(achieved_sec),
            "distinct_zones": len(achieved_zone),
            "eligible_universe_count": eligible_universe_count,
            "annual_dividend_eur": round(annual_div_eur, 2),
            "monthly_dividend_eur": round(annual_div_eur / 12.0, 2),
            "dividend_yield_pct": round((annual_div_eur / capital) * 100.0, 2) if capital > 0 else 0.0,
            "target_dividend_yield_pct": round(float(target_dividend_yield_pct), 2)
            if target_dividend_yield_pct is not None
            else None,
            "weighted_pe": round(pe_val_sum / pe_earn_sum, 1) if pe_earn_sum > 0 else None,
            "weighted_roic_pct": round(roic_w_sum / roic_val_sum, 1) if roic_val_sum > 0 else None,
            "weighted_mos_pct": round(mos_w_sum / mos_val_sum, 1) if mos_val_sum > 0 else None,
            **score_avgs,
            "avg_composite_score": round(
                sum(ln["composite_score"] for ln in lines_out) / max(1, len(lines_out)), 1
            ),
        },
        "sector_comparison": sector_comparison,
        "zone_comparison": zone_comparison,
        "dividend_calendar": [
            {"month": idx + 1, "amount_eur": round(cal_monthly[idx], 2)} for idx in range(12)
        ],
        "before_after_simulation": before_after_sim,
        "lines": lines_out,
        "warnings": warnings[:6],
    }


def apply_generated_portfolio(
    db_path: Path,
    user_id: str,
    *,
    mode: str = "new_pocket",
    pocket_name: str = "Portefeuille Généré",
    account_type: str = "cto",
    target_pocket_id: str | None = None,
    lines: list[dict[str, Any]],
) -> dict[str, Any]:
    """Matérialise un portefeuille généré : nouvelle poche dédiée ou injection dans les poches existantes."""
    init_warehouse(db_path)
    valid_lines = [
        ln for ln in lines if str(ln.get("symbol") or "").strip() and float(_num(ln.get("amount_eur")) or 0.0) > 0
    ]
    if not valid_lines:
        raise ValueError("Aucune ligne valide à créer.")

    if mode == "existing_pockets":
        fallback_ports = list_user_portfolios(db_path, user_id)
        if not fallback_ports:
            created = create_user_portfolio(db_path, user_id, name=pocket_name or "Portefeuille", account_type=account_type)
            default_pid = created["id"]
        else:
            default_pid = target_pocket_id or fallback_ports[0]["id"]
        allocs = [
            {
                "symbol": str(ln["symbol"]).strip().upper(),
                "pocket_id": str(ln.get("pocket_id") or target_pocket_id or default_pid),
                "amount_eur": float(ln["amount_eur"]),
            }
            for ln in valid_lines
        ]
        res = apply_cash_simulation(db_path, user_id, allocations=allocs)
        return {"portfolio_id": default_pid, "created_pocket": False, **res}

    # Mode par défaut : créer une nouvelle poche propre contenant les positions générées
    clean_name = (pocket_name or "Portefeuille Sur Mesure").strip()[:80]
    new_port = create_user_portfolio(
        db_path,
        user_id,
        name=clean_name,
        account_type=account_type if account_type in ("pea", "cto", "av", "per", "pee", "other") else "cto",
        currency="EUR",
        cash_balance=0.0,
    )
    fx_map = load_fx_to_eur_map(db_path)
    applied = 0
    total_eur = 0.0

    with _connect(db_path) as conn:
        syms = sorted({str(ln["symbol"]).strip().upper() for ln in valid_lines})
        marks = ",".join("?" for _ in syms)
        snap_map = {
            str(r["symbol"]).upper(): dict(r)
            for r in conn.execute(
                f"SELECT symbol, name, price, currency FROM finance_screener_snapshots WHERE symbol IN ({marks})",
                syms,
            ).fetchall()
        }

    for ln in valid_lines:
        sym = str(ln["symbol"]).strip().upper()
        amt_eur = float(ln["amount_eur"])
        sr = snap_map.get(sym) or {}
        curr = str(sr.get("currency") or "EUR").upper()
        px = _num(sr.get("price"))
        if not px or px <= 0:
            continue
        fx_unit = convert_amount_to_eur(1.0, curr, is_per_share_price=True, fx_map=fx_map) or 1.0
        px_eur = px * fx_unit
        qty = round(amt_eur / px_eur, 4)
        if qty <= 0:
            continue
        add_portfolio_holding(
            db_path,
            user_id,
            new_port["id"],
            symbol=sym,
            name=str(sr.get("name") or sym),
            asset_type="stock",
            quantity=qty,
            avg_cost=round(px, 4),
            cost_currency=curr,
        )
        applied += 1
        total_eur += amt_eur

    return {
        "portfolio_id": new_port["id"],
        "portfolio_name": new_port["name"],
        "created_pocket": True,
        "applied_count": applied,
        "total_debited_eur": round(total_eur, 2),
    }
