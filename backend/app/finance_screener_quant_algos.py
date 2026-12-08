"""Algorithmes quantitatifs, forensiques, sectoriels et techniques de screening (Module Sprout).

Implémente 100 % localement (0 crédit EODHD, 0 dépendance externe) les algorithmes et métriques
extraits du guide institutionnel « Algorithmes et métriques de screening actions » :
- Liquidité & microstructure : Ratio d'illiquidité d'Amihud (2002) & % séances à volume nul
- Forensique & qualité : Altman Z''-Score (hors industrie) + routage auto Z/Z'', FS-Score (/10)
  d'Alpha Architect, accruals totaux TATA, ROIIC incrémental 3 ans, SGR, Net Payout Yield
- Routage sectoriel : REITs (P/FFO, LTV), Banques (ROTCE), SaaS (Rule of 40 hors SBC)
- Momentum quantitatif & PEAD : Momentum 12-1 & 6-1, Volatilité 36M, MSCI Risk-Adjusted Momentum,
  Frog-in-the-Pan (Information Discreteness ID), SUE & surprise BPA (Earnings::History)
- Analyse technique de screening : SMA 150, pente SMA 200, Mark Minervini Trend Template (/8),
  Stan Weinstein Phases 1–4 (30 WMA hebdo), Mansfield Relative Strength (52 sem.), polarité
  Wilder DMI (+DI/-DI), TTM Squeeze, Bollinger Squeeze 6M, Ratio ATR(5)/ATR(60), VCP,
  NR7 / Inside Bar, Pocket Pivot (Morales & Kacher) et Episodic Pivot (Stockbee / Qullamaggie).
"""

from __future__ import annotations

import math
import statistics
from pathlib import Path
from typing import Any

from .finance_ratio_guards import (
    recent_vec_value,
    safe_margin_pct,
    safe_positive_denom_ratio,
    sanitize_positive_multiple,
)
from .finance_technicals import adx, aggregate_bars, atr, bollinger, ema, normalize_split_adjusted_bars, sma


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


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def _clean_vec(series_or_map: Any, dates: list[str] | None = None) -> list[float | None]:
    if isinstance(series_or_map, dict):
        keys = dates if dates else sorted(series_or_map.keys())
        return [_num(series_or_map.get(k)) for k in keys]
    if isinstance(series_or_map, (list, tuple)):
        return [_num(v) for v in series_or_map]
    return []


def _last_valid(vec: list[float | None], back: int = 0) -> float | None:
    return recent_vec_value(vec, back=back, max_stale=1)


def _vec_at(vec: list[float | None], idx: int) -> float | None:
    return vec[idx] if 0 <= idx < len(vec) else None


# ---------------------------------------------------------------------------
# Catalogue déclaratif des champs du Screener (ajoutés à EXTENDED_METRIC_FIELDS)
# ---------------------------------------------------------------------------

QUANT_ALGO_EXTENDED_FIELDS: tuple[dict[str, Any], ...] = (
    # 1. Liquidité & Microstructure (Amihud 2002)
    {
        "key": "amihud_illiq",
        "label": "Illiquidité d'Amihud (% / M€)",
        "category": "performance",
        "subgroup": "Taille & Liquidité",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Impact de prix moyen quotidien (|R_t| en %) par M€ échangé sur 63 séances (plus bas = carnet profond)",
    },
    {
        "key": "zero_vol_days_pct",
        "label": "Séances à volume nul 3M (%)",
        "category": "performance",
        "subgroup": "Taille & Liquidité",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "Part de séances sans aucun échange sur 3 mois (0 % = cotation continue)",
    },
    # 2. Forensique, Solvabilité & Qualité structurelle
    {
        "key": "altman_z_double_prime",
        "label": "Altman Z''-Score (Services/Tech)",
        "category": "scores",
        "subgroup": "Scores Fondamentaux",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Variante non-manufacturière d'Altman sans CA/Actifs (> 2,60 zone sûre, < 1,10 détresse)",
    },
    {
        "key": "altman_z_adapted",
        "label": "Altman Z / Z'' Adapté Secteur",
        "category": "scores",
        "subgroup": "Scores Fondamentaux",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Routage automatique : Z industriel (industrie/énergie) ou Z'' (tech/services/santé), NULL sur banques/REITs",
    },
    {
        "key": "fs_score_10",
        "label": "FS-Score Alpha Architect (/10)",
        "category": "scores",
        "subgroup": "Scores Fondamentaux",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Piotroski modernisé sur 10 points (FCF/Actifs positif & croissant + rachats nets d'actions, ≥ 8 solide)",
    },
    {
        "key": "tata_accruals_pct",
        "label": "Accruals TATA (RN−CFO)/Actifs (%)",
        "category": "quality",
        "subgroup": "Bilan & Sécurité",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "Variable dominante du Beneish M-Score : (Résultat net − CFO) / Actifs totaux (> +3,1 % = alerte)",
    },
    {
        "key": "roiic_3y_pct",
        "label": "ROIIC Incrémental 3A (%)",
        "category": "quality",
        "subgroup": "Rentabilité & Moat",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "Rentabilité marginale des nouveaux capitaux réinvestis sur 3 ans (ΔNOPAT / ΔCapital investi, %)",
    },
    {
        "key": "sgr_pct",
        "label": "Croissance Soutenable SGR (%)",
        "category": "quality",
        "subgroup": "Croissance & GARP",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "Rythme maximal de croissance autofinancée sans dette ni dilution : ROE × (1 − Payout)",
    },
    {
        "key": "net_payout_yield_pct",
        "label": "Net Payout Yield (%)",
        "category": "valuation",
        "subgroup": "Rendements Cash",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "(Dividendes + Rachats d'actions − Émissions dilutives) / Capitalisation (%) — pilier Van Vliet",
    },
    # 3. Routage Sectoriel (REITs, Banques, SaaS)
    {
        "key": "is_reit_sector",
        "label": "Secteur Foncière / REIT",
        "category": "valuation",
        "subgroup": "Secteurs Spécifiques",
        "type": "signal",
        "options": [
            {"value": 1, "label": "Oui (Foncière cotée / REIT / Immobilier)"},
            {"value": 0, "label": "Non"},
        ],
        "storage": "metrics",
        "description": "Identifie les sociétés immobilières et foncières cotées (REITs / SIIC) pour le routage sectoriel FFO/LTV",
    },
    {
        "key": "p_ffo",
        "label": "Price / FFO (Foncières / REITs)",
        "category": "valuation",
        "subgroup": "Secteurs Spécifiques",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Capitalisation / Funds From Operations (RN + Amortissements − Plus-values) pour les REITs/SIIC",
    },
    {
        "key": "ltv_pct",
        "label": "LTV Dette nette / Actifs (%)",
        "category": "quality",
        "subgroup": "Secteurs Spécifiques",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "Loan-to-Value bilanciel : Dette nette rapportée aux actifs totaux (clé pour Foncières/REITs, ≤ 45 %)",
    },
    {
        "key": "rotce_pct",
        "label": "ROTCE Capitaux Tangibles (%)",
        "category": "quality",
        "subgroup": "Secteurs Spécifiques",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "Return on Tangible Common Equity (RN / Fonds propres tangibles ordinaires) — métrique reine des banques",
    },
    {
        "key": "rule_of_40_sbc_adj_pct",
        "label": "Rule of 40 hors SBC (%)",
        "category": "quality",
        "subgroup": "Secteurs Spécifiques",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "Croissance CA YoY (%) + Marge FCF retraitée des rémunérations en actions (SBC) pour éditeurs SaaS",
    },
    # 4. Momentum Quantitatif Institutionnel & PEAD
    {
        "key": "mom_12_1_pct",
        "label": "Momentum 12-1 (Jegadeesh %)",
        "category": "performance",
        "subgroup": "Momentum Quantitatif",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "Performance cumulée de M-12 à M-1 excluant le dernier mois de retournement court terme (%)",
    },
    {
        "key": "mom_6_1_pct",
        "label": "Momentum 6-1 (%)",
        "category": "performance",
        "subgroup": "Momentum Quantitatif",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "Performance cumulée de M-6 à M-1 hors dernier mois (%)",
    },
    {
        "key": "vol_36m_pct",
        "label": "Volatilité 36 Mois (%)",
        "category": "performance",
        "subgroup": "Momentum Quantitatif",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "Volatilité annualisée des rendements mensuels sur 36 mois (Conservative Formula & MSCI Momentum)",
    },
    {
        "key": "risk_adj_mom_score",
        "label": "Momentum Ajusté Risque (MSCI)",
        "category": "performance",
        "subgroup": "Momentum Quantitatif",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Ratio rendement/volatilité combinant Mom 12-1 et Mom 6-1, winsorisé à ±3,0",
    },
    {
        "key": "frog_in_pan_id",
        "label": "Frog-in-the-Pan ID (−1 à +1)",
        "category": "performance",
        "subgroup": "Momentum Quantitatif",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Information Discreteness (Da et al.) : pour un gagnant, < 0 (proche de −1) signale une hausse régulière",
    },
    {
        "key": "sue_score",
        "label": "PEAD · SUE Surprise BPA (σ)",
        "category": "performance",
        "subgroup": "Momentum Quantitatif",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Standardized Unexpected Earnings sur le dernier trimestre publié (≥ +1,5 = forte surprise positive)",
    },
    {
        "key": "earnings_surprise_pct",
        "label": "Surprise BPA trim. (%)",
        "category": "performance",
        "subgroup": "Momentum Quantitatif",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "Écart en % entre le BPA publié et le consensus lors de la dernière publication trimestrielle",
    },
    # 5. Analyse Technique de Screening : Tendance, Compression & Volume Institutionnel
    {
        "key": "sma150",
        "label": "SMA 150",
        "category": "technical",
        "subgroup": "Tendance & Phases",
        "type": "number",
        "unit": "currency",
        "comparable": True,
        "compare_group": "price",
        "storage": "metrics",
        "description": "Moyenne mobile simple 150 séances (pivot quotidien du Trend Template de Minervini)",
    },
    {
        "key": "sma200_slope_20d_pct",
        "label": "Pente SMA 200 sur 1M (%)",
        "category": "technical",
        "subgroup": "Tendance & Phases",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "Variation de la SMA 200 sur 20 séances (> 0 % = règle n°3 de Minervini validée)",
    },
    {
        "key": "minervini_score",
        "label": "Minervini Trend Template (/8)",
        "category": "technical",
        "subgroup": "Tendance & Phases",
        "type": "number",
        "unit": "ratio",
        "storage": "dynamic",
        "description": "Nombre de règles validées sur les 8 critères stricts de Mark Minervini (8/8 = leader SEPA complet)",
    },
    {
        "key": "minervini_7_rules",
        "label": "Minervini Structure Prix (/7)",
        "category": "technical",
        "subgroup": "Tendance & Phases",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Validation des 7 critères de structure de prix/SMA de Minervini (hors centile RS univers)",
    },
    {
        "key": "weinstein_stage",
        "label": "Phase de Weinstein (30 WMA)",
        "category": "technical",
        "subgroup": "Tendance & Phases",
        "type": "signal",
        "options": [
            {"value": 2, "label": "Phase 2 — Avancée haussière (Achetable)"},
            {"value": 1, "label": "Phase 1 — Base / Fondation latérale"},
            {"value": 3, "label": "Phase 3 — Distribution / Plafond"},
            {"value": 4, "label": "Phase 4 — Déclin baissier"},
        ],
        "storage": "metrics",
        "description": "Classification hebdomadaire de Stan Weinstein autour de la moyenne mobile 30 semaines (30 WMA)",
    },
    {
        "key": "mansfield_rs",
        "label": "Mansfield Relative Strength",
        "category": "technical",
        "subgroup": "Tendance & Phases",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Force relative hebdomadaire de Mansfield sur 52 semaines (> 0 = surperformance durable)",
    },
    {
        "key": "dmi_plus",
        "label": "Wilder +DI (14)",
        "category": "technical",
        "subgroup": "Tendance & Phases",
        "type": "number",
        "unit": "index",
        "storage": "metrics",
        "description": "Directional Movement positif (+DI 14 périodes de Wilder)",
    },
    {
        "key": "dmi_minus",
        "label": "Wilder −DI (14)",
        "category": "technical",
        "subgroup": "Tendance & Phases",
        "type": "number",
        "unit": "index",
        "storage": "metrics",
        "description": "Directional Movement négatif (−DI 14 périodes de Wilder)",
    },
    {
        "key": "dmi_bullish",
        "label": "Tendance Wilder ADX≥25 & +DI>−DI",
        "category": "technical",
        "subgroup": "Tendance & Phases",
        "type": "signal",
        "options": [
            {"value": 1, "label": "Oui (ADX ≥ 25 et +DI > −DI)"},
            {"value": 0, "label": "Non (latéral ou baissier)"},
        ],
        "storage": "metrics",
        "description": "Filtre directionnel complet de Wilder : intensité ADX(14) ≥ 25 combinée à +DI > −DI",
    },
    {
        "key": "ttm_squeeze_state",
        "label": "TTM Squeeze (Bollinger / Keltner)",
        "category": "technical",
        "subgroup": "Compression & Volume",
        "type": "signal",
        "options": [
            {"value": 2, "label": "Relâchement haussier (Sortie Squeeze ≤ 3j)"},
            {"value": 1, "label": "En Squeeze actif (BB dans Keltner)"},
            {"value": 0, "label": "Hors Squeeze"},
            {"value": -1, "label": "Relâchement baissier"},
        ],
        "storage": "metrics",
        "description": "Bandes de Bollinger (20; 2σ) à l'intérieur des canaux de Keltner (20; 1,5×ATR20) et signal de sortie",
    },
    {
        "key": "boll_squeeze_6m",
        "label": "Bollinger Squeeze 6M (125j)",
        "category": "technical",
        "subgroup": "Compression & Volume",
        "type": "signal",
        "options": [
            {"value": 1, "label": "Oui (BandWidth au plus bas 6 mois)"},
            {"value": 0, "label": "Non"},
        ],
        "storage": "metrics",
        "description": "Largeur des bandes de Bollinger dans les 10 % les plus étroits des 125 dernières séances",
    },
    {
        "key": "atr_ratio_5_60",
        "label": "Ratio ATR(5) / ATR(60)",
        "category": "technical",
        "subgroup": "Compression & Volume",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Contraction court terme auto-adaptative (< 0,75 = resserrement marqué de volatilité)",
    },
    {
        "key": "vcp_detected",
        "label": "VCP Contraction Volatilité",
        "category": "technical",
        "subgroup": "Compression & Volume",
        "type": "signal",
        "options": [
            {"value": 1, "label": "Oui (Vagues décroissantes + vol. tari)"},
            {"value": 0, "label": "Non"},
        ],
        "storage": "metrics",
        "description": "Volatility Contraction Pattern (Minervini) : resserrement séquentiel des vagues près des sommets avec assèchement volumique",
    },
    {
        "key": "nr7_inside_signal",
        "label": "Barre NR7 / Inside Bar (Crabel)",
        "category": "technical",
        "subgroup": "Compression & Volume",
        "type": "signal",
        "options": [
            {"value": 2, "label": "Double coiling (NR7 + Inside Bar)"},
            {"value": 1, "label": "NR7 ou Inside Bar actif"},
            {"value": 0, "label": "Non"},
        ],
        "storage": "metrics",
        "description": "Séance d'amplitude la plus étroite sur 7 jours (NR7) ou incluse dans la barre précédente (Inside Bar)",
    },
    {
        "key": "pocket_pivot_signal",
        "label": "Pocket Pivot (Morales & Kacher)",
        "category": "technical",
        "subgroup": "Compression & Volume",
        "type": "signal",
        "options": [
            {"value": 1, "label": "Oui (Pocket Pivot ≤ 3 séances)"},
            {"value": 0, "label": "Non"},
        ],
        "storage": "metrics",
        "description": "Accumulation institutionnelle dans une base : clôture haussière sur volume > max volume baissier 10j près des SMA 10/50",
    },
    {
        "key": "episodic_pivot_signal",
        "label": "Episodic Pivot Catalyseur (≤ 5j)",
        "category": "technical",
        "subgroup": "Compression & Volume",
        "type": "signal",
        "options": [
            {"value": 1, "label": "Oui (Gap/Impulsion ≥ 8 % & Vol ≥ 2×)"},
            {"value": 0, "label": "Non"},
        ],
        "storage": "metrics",
        "description": "Rupture sur catalyseur (Stockbee / Qullamaggie) : gap ou impulsion haussière sur volume massif (≥ 2× moy. 20j)",
    },
    {
        "key": "gap_open_pct",
        "label": "Gap d'ouverture 1J (%)",
        "category": "technical",
        "subgroup": "Compression & Volume",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "Écart à l'ouverture de la dernière séance par rapport à la clôture précédente (%)",
    },
)


# ---------------------------------------------------------------------------
# Helpers de routage sectoriel & d'extraction d'indices de référence
# ---------------------------------------------------------------------------

_FINANCIAL_REIT_SECTOR_HINTS: tuple[str, ...] = (
    "financial",
    "finance",
    "bank",
    "banque",
    "insur",
    "assurance",
    "real estate",
    "reit",
    "immobilier",
    "fonci",
)

_NON_MANUFACTURING_ZPP_HINTS: tuple[str, ...] = (
    "technology",
    "software",
    "information technology",
    "communication",
    "telecom",
    "services",
    "healthcare",
    "health care",
    "santé",
    "biotech",
    "pharma",
    "media",
    "internet",
    "consulting",
)


def load_benchmark_weekly_closes(db_path: Path | None) -> dict[str, dict[str, float]]:
    """Charge une fois par lot les clôtures hebdomadaires des indices majeurs disponibles en cache local."""
    if not db_path or not db_path.exists():
        return {}
    out: dict[str, dict[str, float]] = {}
    candidates = {
        "us": ("GSPC.INDX", "SPY.US", "IXIC.INDX"),
        "europe": ("STOXX50E.INDX", "FCHI.INDX", "GDAXI.INDX"),
    }
    try:
        from .finance_warehouse import _connect, get_stored_eod_bars

        with _connect(db_path) as conn:
            existing = {
                str(r["symbol"])
                for r in conn.execute(
                    "SELECT DISTINCT symbol FROM finance_eod_bars WHERE symbol IN ('GSPC.INDX','SPY.US','IXIC.INDX','STOXX50E.INDX','FCHI.INDX','GDAXI.INDX')"
                ).fetchall()
            }
        for zone_key, syms in candidates.items():
            chosen = next((s for s in syms if s in existing), None)
            if not chosen:
                continue
            b_bars = get_stored_eod_bars(db_path, chosen, limit=420)
            w_bars = aggregate_bars(b_bars, "week")
            if len(w_bars) >= 55:
                out[zone_key] = {str(b["date"])[:10]: float(b["close"]) for b in w_bars if _num(b.get("close"))}
    except Exception:
        return {}
    return out


def _linear_reg_val(values: list[float]) -> float | None:
    """Valeur finale de la droite de régression linéaire sur `values` (oscillateur de momentum TTM Squeeze)."""
    m = len(values)
    if m < 2:
        return None
    x_mean = (m - 1) / 2.0
    y_mean = sum(values) / m
    num = sum((i - x_mean) * (values[i] - y_mean) for i in range(m))
    den = sum((i - x_mean) ** 2 for i in range(m))
    if den <= 0:
        return 0.0
    slope = num / den
    return y_mean + slope * ((m - 1) - x_mean)


def _compute_pead_sue(eod_fund: dict[str, Any] | None, cur_price: float | None) -> tuple[float | None, float | None]:
    """Extrait la dernière surprise BPA (%) et le SUE standardisé depuis `Earnings::History`."""
    hist = ((eod_fund or {}).get("Earnings") or {}).get("History")
    if not isinstance(hist, dict) or not hist:
        return None, None

    records: list[tuple[str, float, float, float | None]] = []
    for k, item in hist.items():
        if not isinstance(item, dict):
            continue
        act = _num(item.get("epsActual"))
        est = _num(item.get("epsEstimate"))
        if act is None or est is None:
            continue
        dt_str = str(item.get("reportDate") or item.get("date") or k)[:10]
        surp_pct = _num(item.get("surprisePercent"))
        if surp_pct is None and abs(est) > 1e-6:
            surp_pct = ((act - est) / abs(est)) * 100.0
        records.append((dt_str, act, est, surp_pct))

    if not records:
        return None, None
    records.sort(key=lambda r: r[0])
    recent = records[-8:]
    _, last_act, last_est, last_surp_pct = recent[-1]
    diffs = [r[1] - r[2] for r in recent]
    last_diff = last_act - last_est

    sue: float | None = None
    if len(diffs) >= 4:
        sd = statistics.pstdev(diffs)
        if sd > 1e-6:
            sue = _clamp(last_diff / sd, -10.0, 10.0)
    if sue is None and cur_price and cur_price > 0:
        # Normalisation académique de repli par le cours pré-annonce (échelle ×100 pour homogénéité)
        sue = _clamp((last_diff / cur_price) * 100.0, -10.0, 10.0)

    return _round_opt(sue, 2), _round_opt(last_surp_pct, 2)


def _extract_sbc(ann: dict[str, Any], dates: list[str], eod_fund: dict[str, Any] | None) -> float | None:
    """Extrait la rémunération en actions (Stock-Based Compensation) annuelle la plus récente."""
    for key in (
        "StockBasedCompensation",
        "eod_cashflow_stockBasedCompensation",
        "ShareBasedCompensation",
    ):
        v = _last_valid(_clean_vec(ann.get(key), dates))
        if v is not None:
            return abs(v)
    fin_cf = ((eod_fund or {}).get("Financials") or {}).get("Cash_Flow") or (eod_fund or {}).get("Cash_Flow") or {}
    cf_yearly = fin_cf.get("yearly") if isinstance(fin_cf, dict) else None
    if isinstance(cf_yearly, dict) and cf_yearly:
        for dt in sorted(cf_yearly.keys(), reverse=True):
            row = cf_yearly.get(dt)
            if isinstance(row, dict):
                v = _num(row.get("stockBasedCompensation"))
                if v is not None:
                    return abs(v)
    return None


def _compute_bars_quant_and_tech(
    bars: list[dict[str, Any]] | None,
    *,
    currency: str,
    convert_to_eur_fn: Any,
    fx_map: dict[str, float] | None,
    benchmark_weekly: dict[str, float] | None = None,
) -> dict[str, Any]:
    """Calcule l'ensemble des métriques EOD (Amihud, Momentum 12-1/Frog, Weinstein, Minervini, Compressions)."""
    res: dict[str, Any] = {
        "amihud_illiq": None,
        "zero_vol_days_pct": None,
        "mom_12_1_pct": None,
        "mom_6_1_pct": None,
        "vol_36m_pct": None,
        "risk_adj_mom_score": None,
        "frog_in_pan_id": None,
        "sma150": None,
        "sma200_slope_20d_pct": None,
        "minervini_7_rules": None,
        "weinstein_stage": None,
        "mansfield_rs": None,
        "dmi_plus": None,
        "dmi_minus": None,
        "dmi_bullish": None,
        "ttm_squeeze_state": None,
        "boll_squeeze_6m": None,
        "atr_ratio_5_60": None,
        "vcp_detected": None,
        "nr7_inside_signal": None,
        "pocket_pivot_signal": None,
        "episodic_pivot_signal": None,
        "gap_open_pct": None,
    }
    if not bars:
        return res

    clean = normalize_split_adjusted_bars(bars)
    n = len(clean)
    if n < 15:
        return res

    closes = [float(b["close"]) for b in clean]
    raw_closes = [float(b.get("raw_close") or b["close"]) for b in clean]
    adj_closes = [float(b["adjusted_close"]) for b in clean]
    opens = [float(b["open"]) for b in clean]
    highs = [float(b["high"]) for b in clean]
    lows = [float(b["low"]) for b in clean]
    vols = [float(b["volume"]) for b in clean]

    # 1. Amihud (2002) sur fenêtre 63 séances (en % de variation absolue par M€ échangé) & séances à volume nul
    win_63 = min(63, n - 1)
    if win_63 >= 15:
        zero_days = 0
        illiq_terms: list[float] = []
        for i in range(n - win_63, n):
            v_i = vols[i]
            if v_i <= 0:
                zero_days += 1
                continue
            prev_c = adj_closes[i - 1]
            if prev_c <= 0:
                continue
            abs_ret_pct = abs((adj_closes[i] / prev_c) - 1.0) * 100.0
            turn_eur = convert_to_eur_fn(raw_closes[i] * v_i, currency, is_per_share_price=True, fx_map=fx_map)
            if turn_eur and turn_eur > 100.0:
                illiq_terms.append(abs_ret_pct / (turn_eur / 1e6))
        res["zero_vol_days_pct"] = _round_opt((zero_days / float(win_63)) * 100.0, 1)
        if len(illiq_terms) >= 10:
            # Winsorisation légère au 95e centile pour éviter qu'une micro-séance isolée n'écrase la moyenne
            s_terms = sorted(illiq_terms)
            cap_v = s_terms[min(len(s_terms) - 1, int(0.95 * len(s_terms)))]
            clipped = [min(x, cap_v) for x in illiq_terms]
            res["amihud_illiq"] = _round_opt(sum(clipped) / len(clipped), 3)

    # 2. Momentum 12-1, 6-1, Volatilité 36M, MSCI Risk-Adjusted Momentum & Frog-in-the-Pan ID
    idx_m1 = n - 22  # ~1 mois de bourse (21 séances exclues)
    if idx_m1 >= 0:
        p_m1 = adj_closes[idx_m1]
        if n >= 126:
            p_m6 = adj_closes[max(0, n - 126)]
            if p_m6 > 0:
                res["mom_6_1_pct"] = _round_opt(((p_m1 / p_m6) - 1.0) * 100.0, 2)
        if n >= 240:
            idx_m12 = max(0, n - 252)
            p_m12 = adj_closes[idx_m12]
            if p_m12 > 0 and idx_m1 > idx_m12 + 40:
                pret = (p_m1 / p_m12) - 1.0
                res["mom_12_1_pct"] = _round_opt(pret * 100.0, 2)
                pos_days = 0
                neg_days = 0
                span_days = 0
                for j in range(idx_m12 + 1, idx_m1 + 1):
                    if adj_closes[j - 1] <= 0:
                        continue
                    r_d = adj_closes[j] - adj_closes[j - 1]
                    span_days += 1
                    if r_d > 0:
                        pos_days += 1
                    elif r_d < 0:
                        neg_days += 1
                if span_days >= 40 and pret != 0:
                    sgn = 1.0 if pret > 0 else -1.0
                    fip_id = sgn * ((neg_days - pos_days) / float(span_days))
                    res["frog_in_pan_id"] = _round_opt(fip_id, 3)

    m_bars = aggregate_bars(clean, "month")
    m_closes = [float(b["adjusted_close"]) for b in m_bars if _num(b.get("adjusted_close"))]
    if len(m_closes) >= 13:
        m_Slice = m_closes[-37:]  # jusqu'à 36 rendements mensuels (winsorisés [-95 %, +300 %] anti-artefact RTO)
        m_rets = [
            max(-0.95, min(3.0, (m_Slice[i] / m_Slice[i - 1]) - 1.0))
            for i in range(1, len(m_Slice))
            if m_Slice[i - 1] > 0
        ]
        if len(m_rets) >= 12:
            vol_ann = statistics.stdev(m_rets) * math.sqrt(12.0) * 100.0
            res["vol_36m_pct"] = _round_opt(vol_ann, 2)
    elif n >= 126:
        d_rets = [
            max(-0.80, min(2.0, (adj_closes[i] / adj_closes[i - 1]) - 1.0))
            for i in range(max(1, n - 252), n)
            if adj_closes[i - 1] > 0
        ]
        if len(d_rets) >= 60:
            vol_ann = statistics.stdev(d_rets) * math.sqrt(252.0) * 100.0
            res["vol_36m_pct"] = _round_opt(vol_ann, 2)

    vol_v = res["vol_36m_pct"]
    if vol_v and vol_v > 1.0:
        r12 = res["mom_12_1_pct"]
        r6 = res["mom_6_1_pct"]
        parts = [x / vol_v for x in (r12, r6) if x is not None]
        if parts:
            raw_ra = sum(parts) / len(parts)
            res["risk_adj_mom_score"] = _round_opt(_clamp(raw_ra, -3.0, 3.0), 2)

    # 3. Moyennes mobiles quotidiennes & Trend Template de Mark Minervini (7 règles prix + 8e dynamique RS)
    sma10_s = sma(closes, 10)
    sma20_s = sma(closes, 20)
    sma50_s = sma(closes, 50)
    sma150_s = sma(closes, 150)
    sma200_s = sma(closes, 200)

    c_now = closes[-1]
    sma50_v = sma50_s[-1]
    sma150_v = sma150_s[-1]
    sma200_v = sma200_s[-1]
    res["sma150"] = _round_opt(sma150_v, 4)

    sma200_prev20 = sma200_s[-21] if n >= 221 else None
    if sma200_v and sma200_prev20 and sma200_prev20 > 0:
        res["sma200_slope_20d_pct"] = _round_opt(((sma200_v / sma200_prev20) - 1.0) * 100.0, 2)

    if sma50_v and sma150_v and sma200_v and sma200_prev20:
        win_52w = clean[-252:]
        hi_52 = max(float(b["high"]) for b in win_52w)
        lo_52 = min(float(b["low"]) for b in win_52w)
        rules_7 = (
            int(c_now > sma150_v and c_now > sma200_v)
            + int(sma150_v > sma200_v)
            + int(sma200_v > sma200_prev20)
            + int(sma50_v > sma150_v and sma50_v > sma200_v)
            + int(c_now > sma50_v)
            + int(lo_52 > 0 and c_now >= 1.30 * lo_52)
            + int(hi_52 > 0 and c_now >= 0.75 * hi_52)
        )
        res["minervini_7_rules"] = rules_7

    # 4. Stan Weinstein (30 WMA hebdomadaire) & Mansfield Relative Strength (52 semaines)
    w_bars = aggregate_bars(clean, "week")
    if len(w_bars) >= 32:
        w_closes = [float(b["close"]) for b in w_bars]
        w_sma30 = sma(w_closes, 30)
        w30_now = w_sma30[-1]
        w30_prev4 = w_sma30[-5] if len(w_sma30) >= 34 else w_sma30[-2]
        wc_now = w_closes[-1]
        if w30_now and w30_now > 0 and w30_prev4 and w30_prev4 > 0:
            slope_4w_pct = ((w30_now / w30_prev4) - 1.0) * 100.0
            if wc_now > w30_now and slope_4w_pct > 0.35:
                res["weinstein_stage"] = 2
            elif wc_now < w30_now and slope_4w_pct < -0.35:
                res["weinstein_stage"] = 4
            elif wc_now >= w30_now:
                res["weinstein_stage"] = 3 if (len(w_sma30) >= 38 and (w_sma30[-9] or w30_now) < w30_prev4) else 1
            else:
                res["weinstein_stage"] = 1 if slope_4w_pct >= -0.35 else 4

        if len(w_bars) >= 52:
            if benchmark_weekly:
                drs_l: list[float] = []
                for wb in w_bars:
                    b_c = benchmark_weekly.get(str(wb["date"])[:10])
                    if b_c and b_c > 0:
                        drs_l.append((float(wb["close"]) / b_c) * 100.0)
                if len(drs_l) >= 52:
                    sma52_drs = sum(drs_l[-52:]) / 52.0
                    if sma52_drs > 0:
                        res["mansfield_rs"] = _round_opt(((drs_l[-1] / sma52_drs) - 1.0) * 100.0, 2)
            if res["mansfield_rs"] is None:
                # Normalisation intrinsèque 52 semaines face à une dérive de marché de référence (~8 %/an)
                adj_drs = [
                    w_closes[idx] / ((1.0 + 0.08 / 52.0) ** idx) for idx in range(len(w_closes))
                ]
                sma52_adj = sum(adj_drs[-52:]) / 52.0
                if sma52_adj > 0:
                    res["mansfield_rs"] = _round_opt(((adj_drs[-1] / sma52_adj) - 1.0) * 100.0, 2)

    # 5. Wilder ADX(14) + Polarité directionnelle +DI / -DI
    if n >= 30:
        adx_res = adx(highs, lows, closes, 14)
        adx_v = adx_res["adx"][-1]
        pdi_v = adx_res["plus_di"][-1]
        mdi_v = adx_res["minus_di"][-1]
        res["dmi_plus"] = _round_opt(pdi_v, 2)
        res["dmi_minus"] = _round_opt(mdi_v, 2)
        if adx_v is not None and pdi_v is not None and mdi_v is not None:
            res["dmi_bullish"] = 1 if (adx_v >= 25.0 and pdi_v > mdi_v) else 0

    # 6. TTM Squeeze, Bollinger Squeeze 6M (125j) & Ratio d'ATR(5)/ATR(60)
    if n >= 25:
        bb = bollinger(closes, 20, 2.0)
        ema20_s = ema(closes, 20)
        atr20_s = atr(highs, lows, closes, 20)

        sqz_flags: list[bool | None] = [None] * n
        bw_list: list[float] = []
        for i in range(19, n):
            b_u, b_l, b_m = bb["upper"][i], bb["lower"][i], bb["mid"][i]
            e_m, a_20 = ema20_s[i], atr20_s[i]
            if b_u is not None and b_l is not None and b_m and b_m > 0:
                bw_list.append((b_u - b_l) / b_m)
                if e_m is not None and a_20 is not None:
                    k_u = e_m + 1.5 * a_20
                    k_l = e_m - 1.5 * a_20
                    sqz_flags[i] = bool(b_u < k_u and b_l > k_l)

        # Oscillateur de momentum par régression linéaire (20 périodes) pour orienter la sortie de Squeeze
        mom_osc: float | None = None
        if sma20_s[-1] is not None:
            deltas: list[float] = []
            for j in range(n - 20, n):
                hh20 = max(highs[max(0, j - 19) : j + 1])
                ll20 = min(lows[max(0, j - 19) : j + 1])
                mid_hl = (hh20 + ll20) / 2.0
                s20_j = sma20_s[j] if sma20_s[j] is not None else mid_hl
                deltas.append(closes[j] - ((mid_hl + float(s20_j)) / 2.0))
            mom_osc = _linear_reg_val(deltas)

        if sqz_flags[-1] is True:
            res["ttm_squeeze_state"] = 1
        elif sqz_flags[-1] is False:
            had_recent_sqz = any(sqz_flags[k] is True for k in range(max(0, n - 4), n - 1))
            if had_recent_sqz and mom_osc is not None:
                res["ttm_squeeze_state"] = 2 if mom_osc > 0 else -1
            else:
                res["ttm_squeeze_state"] = 0

        if len(bw_list) >= 60:
            win_bw = bw_list[-125:]
            cur_bw = win_bw[-1]
            rank_le = sum(1 for x in win_bw if x <= cur_bw)
            res["boll_squeeze_6m"] = 1 if (rank_le / float(len(win_bw))) <= 0.10 else 0

    if n >= 65:
        atr5_v = atr(highs, lows, closes, 5)[-1]
        atr60_v = atr(highs, lows, closes, 60)[-1]
        if atr5_v is not None and atr60_v and atr60_v > 0:
            res["atr_ratio_5_60"] = _round_opt(atr5_v / atr60_v, 2)

        # VCP (Volatility Contraction Pattern) : 3 fenêtres de profondeur décroissante + assèchement volume
        def _win_depth(a: int, b: int) -> float:
            hi_w = max(highs[a:b])
            lo_w = min(lows[a:b])
            return ((hi_w - lo_w) / hi_w) if hi_w > 0 else 1.0

        d_old = _win_depth(n - 60, n - 30)
        d_mid = _win_depth(n - 30, n - 10)
        d_now = _win_depth(n - 10, n)
        hi_60 = max(highs[n - 60 :])
        vol_5 = sum(vols[n - 5 :]) / 5.0
        vol_30 = sum(vols[n - 35 : n - 5]) / 30.0
        is_vcp = (
            d_now < 0.12
            and d_now < 0.75 * d_mid
            and d_mid < 0.90 * d_old
            and hi_60 > 0
            and c_now >= 0.85 * hi_60
            and (sma50_v is None or c_now >= 0.97 * sma50_v)
            and (vol_30 <= 0 or vol_5 <= 0.90 * vol_30)
        )
        res["vcp_detected"] = 1 if is_vcp else 0

    # 7. Barres NR7 / Inside Bar (Crabel)
    if n >= 7:
        ranges_7 = [highs[k] - lows[k] for k in range(n - 7, n)]
        is_nr7 = ranges_7[-1] <= min(ranges_7[:-1]) and ranges_7[-1] > 0
        is_inside = highs[-1] < highs[-2] and lows[-1] > lows[-2]
        if is_nr7 and is_inside:
            res["nr7_inside_signal"] = 2
        elif is_nr7 or is_inside:
            res["nr7_inside_signal"] = 1
        else:
            res["nr7_inside_signal"] = 0

    # 8. Pocket Pivot (Morales & Kacher) sur les 3 dernières séances
    if n >= 52:
        pp_found = False
        for t in range(max(11, n - 3), n):
            if closes[t] <= closes[t - 1] or vols[t] <= 0:
                continue
            s50_t = sma50_s[t]
            s10_t = sma10_s[t]
            s200_t = sma200_s[t]
            if s50_t is None or closes[t] < s50_t:
                continue
            if s200_t is not None and closes[t] < s200_t:
                continue
            down_vols = [vols[j] for j in range(t - 10, t) if closes[j] < closes[j - 1]]
            if not down_vols or vols[t] <= max(down_vols):
                continue
            near_ma = (s10_t is not None and lows[t] <= 1.035 * s10_t) or (lows[t] <= 1.05 * s50_t)
            if near_ma:
                pp_found = True
                break
        res["pocket_pivot_signal"] = 1 if pp_found else 0

    # 9. Gap d'ouverture & Episodic Pivot (Stockbee / Qullamaggie) sur les 5 dernières séances
    if closes[-2] > 0:
        res["gap_open_pct"] = _round_opt(((opens[-1] / closes[-2]) - 1.0) * 100.0, 2)
    if n >= 26:
        atr14_s = atr(highs, lows, closes, 14)
        ep_found = False
        for t in range(max(21, n - 5), n):
            prev_c = closes[t - 1]
            if prev_c <= 0:
                continue
            gap_pct = ((opens[t] / prev_c) - 1.0) * 100.0
            day_ret = ((closes[t] / prev_c) - 1.0) * 100.0
            prior_vols = [v for v in vols[t - 20 : t] if v > 0]
            avg_v20 = (sum(prior_vols) / len(prior_vols)) if len(prior_vols) >= 5 else 0.0
            rng = highs[t] - lows[t]
            close_in_upper_half = rng <= 0 or (closes[t] - lows[t]) >= 0.45 * rng
            atr_t = atr14_s[t]
            reasonable_stop = atr_t is None or atr_t <= 0 or rng <= 2.5 * atr_t
            if (gap_pct >= 8.0 or day_ret >= 10.0) and closes[t] > opens[t] * 0.98 and avg_v20 > 0 and vols[t] >= 2.0 * avg_v20 and close_in_upper_half and reasonable_stop:
                ep_found = True
                break
        res["episodic_pivot_signal"] = 1 if ep_found else 0

    return res


# ---------------------------------------------------------------------------
# Point d'entrée principal appelé par `compute_extended_screener_metrics`
# ---------------------------------------------------------------------------

def compute_quant_algo_screener_metrics(
    *,
    currency: str,
    sector: str = "",
    industry: str = "",
    cur_p: float | None,
    market_cap: float | None,
    altman_z: float | None = None,
    bars: list[dict[str, Any]] | None,
    ann_series: dict[str, Any] | None,
    ann_dates: list[str] | None,
    eod_fund: dict[str, Any] | None,
    rev_yoy_pct: float | None,
    convert_to_eur_fn: Any,
    fx_map: dict[str, float] | None = None,
    benchmark_weekly: dict[str, float] | None = None,
) -> dict[str, Any]:
    """Calcule l'ensemble des nouvelles métriques quantitatives, forensiques, sectorielles et techniques."""
    out = _compute_bars_quant_and_tech(
        bars,
        currency=currency,
        convert_to_eur_fn=convert_to_eur_fn,
        fx_map=fx_map,
        benchmark_weekly=benchmark_weekly,
    )

    sue_v, surp_pct = _compute_pead_sue(eod_fund, cur_p)
    out["sue_score"] = sue_v
    out["earnings_surprise_pct"] = surp_pct

    ann = ann_series or {}
    dates = ann_dates or []
    gen = (eod_fund or {}).get("General") or {}
    sec_text = f"{sector} {industry} {gen.get('Sector') or ''} {gen.get('Industry') or ''}".strip().lower()

    rev_l = _clean_vec(ann.get("TotalRevenue"), dates)
    gp_l = _clean_vec(ann.get("GrossProfit"), dates)
    cost_l = _clean_vec(ann.get("CostOfRevenue"), dates)
    ebit_l = _clean_vec(ann.get("EBIT"), dates)
    opinc_l = _clean_vec(ann.get("OperatingIncome"), dates)
    ni_l = _clean_vec(ann.get("NetIncome"), dates)
    cfo_l = _clean_vec(ann.get("OperatingCashFlow"), dates)
    capex_l = _clean_vec(ann.get("CapitalExpenditure"), dates)
    fcf_raw_l = _clean_vec(ann.get("FreeCashFlow"), dates)
    da_l = _clean_vec(ann.get("DepreciationAndAmortization"), dates)
    assets_l = _clean_vec(ann.get("TotalAssets"), dates)
    ca_l = _clean_vec(ann.get("CurrentAssets"), dates)
    cl_l = _clean_vec(ann.get("CurrentLiabilities"), dates)
    wc_l = _clean_vec(ann.get("WorkingCapital"), dates)
    ret_earn_l = _clean_vec(ann.get("RetainedEarnings"), dates)
    liab_l = _clean_vec(ann.get("TotalLiabilitiesNetMinorityInterest"), dates)
    eq_l = _clean_vec(ann.get("StockholdersEquity"), dates)
    lt_debt_l = _clean_vec(ann.get("LongTermDebt"), dates)
    tot_debt_l = _clean_vec(ann.get("TotalDebt"), dates)
    st_debt_l = _clean_vec(ann.get("ShortTermDebt"), dates)
    cash_st_l = _clean_vec(ann.get("CashCashEquivalentsAndShortTermInvestments"), dates)
    cash_eq_l = _clean_vec(ann.get("CashAndCashEquivalents"), dates)
    shares_l = _clean_vec(ann.get("CommonStockSharesOutstanding"), dates)
    div_paid_l = _clean_vec(ann.get("CashDividendsPaid"), dates)
    repurch_l = _clean_vec(ann.get("RepurchaseOfCapitalStock"), dates)
    stock_iss_l = _clean_vec(ann.get("eod_cashflow_netIssuanceOfCommonStock"), dates)
    tax_l = _clean_vec(ann.get("TaxProvision"), dates)
    pretax_l = _clean_vec(ann.get("PretaxIncome"), dates)

    cur_rev = _last_valid(rev_l)
    cur_ni = _last_valid(ni_l)
    cur_cfo = _last_valid(cfo_l)
    cur_capex = _last_valid(capex_l)
    cur_fcf = _last_valid(fcf_raw_l)
    if cur_fcf is None and cur_cfo is not None and cur_capex is not None:
        cur_fcf = cur_cfo - abs(cur_capex)
    cur_da = _last_valid(da_l)
    cur_assets = _last_valid(assets_l)
    cur_ca = _last_valid(ca_l)
    cur_cl = _last_valid(cl_l)
    cur_wc = _last_valid(wc_l)
    if cur_wc is None and cur_ca is not None and cur_cl is not None:
        cur_wc = cur_ca - cur_cl
    cur_ret = _last_valid(ret_earn_l)
    cur_ebit = _last_valid(ebit_l)
    if cur_ebit is None:
        cur_ebit = _last_valid(opinc_l)
    cur_liab = _last_valid(liab_l)
    cur_eq = _last_valid(eq_l)
    cur_cash = _last_valid(cash_st_l)
    if cur_cash is None:
        cur_cash = _last_valid(cash_eq_l)
    cur_tot_debt = _last_valid(tot_debt_l)
    if cur_tot_debt is None:
        sd_v, ld_v = _last_valid(st_debt_l), _last_valid(lt_debt_l)
        if sd_v is not None or ld_v is not None:
            cur_tot_debt = (sd_v or 0.0) + (ld_v or 0.0)

    # 1. Altman Z''-Score (hors industrie) & Routage sectoriel automatique Z / Z''
    is_reit = any(h in sec_text for h in ("real estate", "reit", "immobilier", "fonci"))
    out["is_reit_sector"] = 1 if is_reit else 0
    is_fin_or_reit = any(h in sec_text for h in _FINANCIAL_REIT_SECTOR_HINTS)
    z_pp: float | None = None
    if not is_fin_or_reit and cur_assets and cur_assets > 0 and cur_liab and cur_liab > 0:
        if cur_wc is not None and cur_ret is not None and cur_ebit is not None and cur_eq is not None:
            x1 = cur_wc / cur_assets
            x2 = cur_ret / cur_assets
            x3 = cur_ebit / cur_assets
            x4 = cur_eq / cur_liab
            z_pp = _round_opt(6.56 * x1 + 3.26 * x2 + 6.72 * x3 + 1.05 * x4, 2)
    out["altman_z_double_prime"] = z_pp

    if is_fin_or_reit:
        out["altman_z_adapted"] = None
    elif any(h in sec_text for h in _NON_MANUFACTURING_ZPP_HINTS):
        out["altman_z_adapted"] = z_pp if z_pp is not None else altman_z
    else:
        out["altman_z_adapted"] = altman_z if altman_z is not None else z_pp

    # 2. TATA Accruals = (Résultat net - CFO) / Actifs totaux (%)
    if cur_ni is not None and cur_cfo is not None and cur_assets and cur_assets > 0:
        out["tata_accruals_pct"] = safe_positive_denom_ratio(
            cur_ni - cur_cfo, cur_assets, scale=100.0, max_abs=500.0
        )
    else:
        out["tata_accruals_pct"] = None

    # 3. FS-Score d'Alpha Architect (/10)
    n_ann = len(dates)
    if n_ann >= 2 and cur_assets and cur_assets > 0:
        prev_assets = _last_valid(assets_l, 1)
        prev_fcf_raw = _last_valid(fcf_raw_l, 1)
        prev_cfo = _last_valid(cfo_l, 1)
        prev_capex = _last_valid(capex_l, 1)
        prev_fcf = prev_fcf_raw if prev_fcf_raw is not None else (
            (prev_cfo - abs(prev_capex)) if (prev_cfo is not None and prev_capex is not None) else None
        )
        cur_lt = _last_valid(lt_debt_l) or 0.0
        prev_lt = _last_valid(lt_debt_l, 1) or 0.0
        prev_ca = _last_valid(ca_l, 1)
        prev_cl = _last_valid(cl_l, 1)
        cur_sh = _last_valid(shares_l)
        prev_sh = _last_valid(shares_l, 1)
        cur_gp = _last_valid(gp_l)
        if cur_gp is None and cur_rev is not None and _last_valid(cost_l) is not None:
            cur_gp = cur_rev - abs(_last_valid(cost_l) or 0.0)
        prev_rev = _last_valid(rev_l, 1)
        prev_gp = _last_valid(gp_l, 1)
        if prev_gp is None and prev_rev is not None and _last_valid(cost_l, 1) is not None:
            prev_gp = prev_rev - abs(_last_valid(cost_l, 1) or 0.0)

        cur_rep = _last_valid(repurch_l)
        cur_iss = _last_valid(stock_iss_l)
        # salePurchaseOfStock / RepurchaseOfCapitalStock : < 0 = rachat net ; > 0 = émission dilutive !
        net_buyback_pos = bool(
            (cur_sh is not None and prev_sh is not None and prev_sh > 0 and cur_sh < 0.995 * prev_sh)
            or (cur_iss is not None and cur_iss < 0)
            or (cur_rep is not None and cur_rep < 0 and (cur_iss is None or (-cur_rep) > cur_iss))
        )
        no_eq_issuance = bool(
            (cur_sh is not None and prev_sh is not None and cur_sh <= 1.005 * prev_sh)
            or net_buyback_pos
        )

        if cur_fcf is not None and cur_ni is not None and cur_cfo is not None and prev_assets and prev_assets > 0:
            fcfa_now = cur_fcf / cur_assets
            fcfa_prev = (prev_fcf / prev_assets) if prev_fcf is not None else None
            cr_now = (cur_ca / cur_cl) if (cur_ca is not None and cur_cl and cur_cl > 0) else None
            cr_prev = (prev_ca / prev_cl) if (prev_ca is not None and prev_cl and prev_cl > 0) else None
            gm_now = (cur_gp / cur_rev) if (cur_gp is not None and cur_rev and cur_rev > 0) else None
            gm_prev = (prev_gp / prev_rev) if (prev_gp is not None and prev_rev and prev_rev > 0) else None
            at_now = (cur_rev / cur_assets) if cur_rev is not None else None
            at_prev = (prev_rev / prev_assets) if prev_rev is not None else None

            fs_pts = (
                int(cur_ni > 0)
                + int(cur_fcf > 0)
                + int(fcfa_prev is not None and fcfa_now > fcfa_prev)
                + int(cur_fcf > cur_ni)
                + int((cur_lt / cur_assets) <= (prev_lt / prev_assets))
                + int(cr_now is not None and cr_prev is not None and cr_now > cr_prev)
                + int(no_eq_issuance)
                + int(net_buyback_pos)
                + int(gm_now is not None and gm_prev is not None and gm_now > gm_prev)
                + int(at_now is not None and at_prev is not None and at_now > at_prev)
            )
            out["fs_score_10"] = float(fs_pts)
        else:
            out["fs_score_10"] = None
    else:
        out["fs_score_10"] = None

    # 4. ROIIC Incrémental 3 ans (ΔNOPAT / ΔCapital investi)
    nopat_ic_pairs: list[tuple[float, float]] = []
    for i in range(n_ann):
        eb_i = _vec_at(ebit_l, i)
        if eb_i is None:
            eb_i = _vec_at(opinc_l, i)
        eq_i = _vec_at(eq_l, i)
        td_raw = _vec_at(tot_debt_l, i)
        if td_raw is not None:
            td_i = td_raw
        else:
            sd_v = _vec_at(st_debt_l, i)
            ld_v = _vec_at(lt_debt_l, i)
            td_i = ((sd_v or 0.0) + (ld_v or 0.0)) if (sd_v is not None or ld_v is not None) else 0.0
        csh_raw = _vec_at(cash_st_l, i)
        csh_i = csh_raw if csh_raw is not None else (_vec_at(cash_eq_l, i) or 0.0)
        tx_i = _vec_at(tax_l, i)
        pt_i = _vec_at(pretax_l, i)
        tr_i = _clamp((tx_i / pt_i) if (tx_i is not None and pt_i and pt_i > 0) else 0.25, 0.0, 0.45)
        if eb_i is not None and eq_i is not None:
            ic_i = eq_i + td_i - csh_i
            if ic_i > 0:
                nopat_ic_pairs.append((eb_i * (1.0 - tr_i), ic_i))

    if len(nopat_ic_pairs) >= 3:
        step_ic = min(3, len(nopat_ic_pairs) - 1)
        nop0, ic0 = nopat_ic_pairs[-1 - step_ic]
        nop1, ic1 = nopat_ic_pairs[-1]
        d_ic = ic1 - ic0
        if ic0 > 0 and d_ic > 0.03 * ic0:
            roiic = ((nop1 - nop0) / d_ic) * 100.0
            out["roiic_3y_pct"] = _round_opt(_clamp(roiic, -150.0, 250.0), 2)
        else:
            out["roiic_3y_pct"] = None
    else:
        out["roiic_3y_pct"] = None

    # 5. Croissance soutenable SGR = ROE * (1 - Payout) & Net Payout Yield (Van Vliet)
    cur_div_paid = _last_valid(div_paid_l)
    div_abs = abs(cur_div_paid) if cur_div_paid is not None else 0.0
    if cur_ni is not None and cur_eq and cur_eq > 0:
        roe_dec = cur_ni / cur_eq
        payout_dec = _clamp((div_abs / cur_ni) if cur_ni > 0 else 0.0, 0.0, 1.0)
        out["sgr_pct"] = _round_opt(roe_dec * (1.0 - payout_dec) * 100.0, 2)
    else:
        out["sgr_pct"] = None

    if market_cap and market_cap > 0:
        cur_rep_v = _last_valid(repurch_l)
        cur_iss_v = _last_valid(stock_iss_l)
        net_bb_cash = 0.0
        has_payout_data = cur_div_paid is not None or cur_rep_v is not None or cur_iss_v is not None
        if cur_iss_v is not None:
            # Dans EODHD, netIssuanceOfCommonStock < 0 signifie rachat net ; > 0 signifie émission nette
            net_bb_cash = -cur_iss_v
        elif cur_rep_v is not None:
            # Dans EODHD, salePurchaseOfStock < 0 signifie rachat net ; > 0 signifie émission dilutive !
            net_bb_cash = -cur_rep_v
        if has_payout_data:
            out["net_payout_yield_pct"] = safe_positive_denom_ratio(
                div_abs + net_bb_cash, market_cap, scale=100.0, max_abs=500.0
            )
        else:
            out["net_payout_yield_pct"] = None
    else:
        out["net_payout_yield_pct"] = None

    # 6. Routage sectoriel : REITs (P/FFO, LTV), Banques (ROTCE), SaaS (Rule of 40 hors SBC)
    if cur_ni is not None and cur_da is not None and market_cap and market_cap > 0:
        ffo_est = cur_ni + abs(cur_da)
        out["p_ffo"] = sanitize_positive_multiple(market_cap / ffo_est, max_val=2_500.0, digits=2) if ffo_est > 0 else None
    else:
        out["p_ffo"] = None

    if cur_assets and cur_assets > 0 and (cur_tot_debt is not None or cur_cash is not None):
        nd_v = max(0.0, (cur_tot_debt or 0.0) - (cur_cash or 0.0))
        out["ltv_pct"] = _round_opt((nd_v / cur_assets) * 100.0, 2)
    else:
        out["ltv_pct"] = None

    tbv_direct = _last_valid(_clean_vec(ann.get("eod_balance_netTangibleAssets"), dates))
    gw_int = _last_valid(_clean_vec(ann.get("GoodwillAndIntangibleAssets"), dates))
    if gw_int is None:
        gw_v = _last_valid(_clean_vec(ann.get("eod_balance_goodWill"), dates))
        int_v = _last_valid(_clean_vec(ann.get("eod_balance_intangibleAssets"), dates))
        if gw_v is not None or int_v is not None:
            gw_int = (gw_v or 0.0) + (int_v or 0.0)
    pref_v = _last_valid(_clean_vec(ann.get("eod_balance_preferredStockTotalEquity"), dates)) or 0.0
    tbv = tbv_direct if tbv_direct is not None else ((cur_eq - (gw_int or 0.0)) if cur_eq is not None else None)
    ctbv = (tbv - max(0.0, pref_v)) if tbv is not None else None
    ctbv_floor = max(1_000.0, 0.005 * cur_assets) if (cur_assets and cur_assets > 100_000.0) else 0.0
    if cur_ni is not None and ctbv and ctbv > ctbv_floor:
        out["rotce_pct"] = safe_positive_denom_ratio(cur_ni, ctbv, scale=100.0, max_abs=1_000.0)
    else:
        out["rotce_pct"] = None

    if rev_yoy_pct is not None and cur_fcf is not None and cur_rev and cur_rev > 0:
        sbc_v = _extract_sbc(ann, dates, eod_fund) or 0.0
        fcf_ex_sbc_margin = safe_margin_pct(
            cur_fcf - sbc_v, cur_rev, total_assets=cur_assets, max_abs_pct=1_000.0
        )
        out["rule_of_40_sbc_adj_pct"] = (
            _round_opt(rev_yoy_pct + fcf_ex_sbc_margin, 2) if fcf_ex_sbc_margin is not None else None
        )
    else:
        out["rule_of_40_sbc_adj_pct"] = None

    return out
