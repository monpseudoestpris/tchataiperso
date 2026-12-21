"""Constructeur de matrices Point-in-Time `(DatetimeIndex × symboles)` pour le Backtesting.

Garantit l'absence totale de *look-ahead bias* (`ADR-0012`) :
1. **Cours OHLCV & Total Return** : applique le ratio `adjusted_close / close` de façon
   homogène à `open`, `high`, `low` et `close` (préservant la géométrie intra-barre lors
   des splits/dividendes) tout en conservant `raw_close_major` pour les multiples de capitalisation.
2. **Fondamentaux Point-in-Time (`merge_asof`)** : chaque exercice annuel ou trimestriel
   n'est visible qu'à partir de `effective_date = filing_date ?? (period_date + lag_days)`.
3. **Indicateurs Techniques & Formules AST** : calcul paresseux mis en cache sur le panneau.
"""

from __future__ import annotations

import datetime
import math
from dataclasses import dataclass, field
from typing import Any

import numpy as np
import pandas as pd

from .finance_backtest_ast import evaluate_custom_formula_on_bars, extract_formula_identifiers
from .finance_divergences import (
    SIGNAL_BEAR_REGULAR,
    SIGNAL_BULL_REGULAR,
    build_causal_divergence_series,
)
from .finance_screener_metrics import _FX_TO_EUR_FALLBACK, _SUBUNIT_FACTOR
from .finance_technicals import (
    adx,
    atr,
    bollinger,
    cci,
    ema,
    iso_pressure,
    macd,
    mfi,
    obv,
    roc,
    rsi,
    sma,
    stochastic,
    supertrend,
    wma,
)


def _add_days_iso(date_str: str, days: int) -> str:
    try:
        dt = datetime.date.fromisoformat(date_str[:10])
        return (dt + datetime.timedelta(days=days)).isoformat()
    except ValueError:
        return date_str[:10]


def _safe_div(a: float | None, b: float | None) -> float | None:
    if a is None or b is None or b == 0 or not math.isfinite(a) or not math.isfinite(b):
        return None
    val = a / b
    return val if math.isfinite(val) else None


def _currency_to_major_and_eur(currency: str, fx_map: dict[str, float] | None = None) -> tuple[float, float | None]:
    curr = (currency or "EUR").strip().upper()
    rates = fx_map if fx_map is not None else _FX_TO_EUR_FALLBACK
    if curr in _SUBUNIT_FACTOR:
        major_code, sub_factor = _SUBUNIT_FACTOR[curr]
        return sub_factor, rates.get(major_code)
    if curr == "EUR":
        return 1.0, 1.0
    return 1.0, rates.get(curr)


@dataclass
class BacktestMarketPanel:
    """Panneau matriciel aligné `(dates × symbols)` prêt pour VectorBT PRO."""

    dates: pd.DatetimeIndex
    symbols: list[str]
    open_df: pd.DataFrame
    high_df: pd.DataFrame
    low_df: pd.DataFrame
    close_df: pd.DataFrame
    raw_close_major_df: pd.DataFrame
    volume_df: pd.DataFrame
    tradable_df: pd.DataFrame
    meta_by_symbol: dict[str, dict[str, str]]
    benchmark_close: pd.Series | None = None
    custom_formulas: dict[str, str] = field(default_factory=dict)
    fundamental_cache: dict[str, pd.DataFrame] = field(default_factory=dict)
    technical_cache: dict[str, pd.DataFrame] = field(default_factory=dict)
    bars_by_symbol: dict[str, dict[str, list[float]]] = field(default_factory=dict)

    def get_feature(self, key: str) -> pd.DataFrame:
        """Retourne la matrice `(dates × symbols)` d'un indicateur technique ou ratio fondamental PIT."""
        norm = key.strip()
        if norm in self.fundamental_cache:
            return self.fundamental_cache[norm]
        if norm in self.technical_cache:
            return self.technical_cache[norm]
        computed = _compute_technical_feature_matrix(self, norm)
        self.technical_cache[norm] = computed
        return computed


def build_ohlcv_panel(
    bars_by_symbol: dict[str, list[dict[str, Any]]],
    meta_by_symbol: dict[str, dict[str, str]],
    *,
    use_adjusted_prices: bool = True,
    convert_to_eur: bool = False,
    benchmark_bars: list[dict[str, Any]] | None = None,
) -> BacktestMarketPanel:
    """Assemble les séries OHLCV multi-actifs sur un `DatetimeIndex` unifié."""
    valid_syms = [s for s, rows in bars_by_symbol.items() if len(rows) >= 5]
    if not valid_syms:
        raise ValueError("Aucun instrument de l'univers sélectionné ne possède assez d'historique EOD en base.")

    series_open: dict[str, pd.Series] = {}
    series_high: dict[str, pd.Series] = {}
    series_low: dict[str, pd.Series] = {}
    series_close: dict[str, pd.Series] = {}
    series_raw_major: dict[str, pd.Series] = {}
    series_vol: dict[str, pd.Series] = {}
    series_tradable: dict[str, pd.Series] = {}

    for sym in valid_syms:
        rows = bars_by_symbol[sym]
        meta = meta_by_symbol.get(sym) or {}
        sub_factor, fx_eur = _currency_to_major_and_eur(meta.get("currency", "EUR"))
        if convert_to_eur and fx_eur is None:
            continue
        price_scale = sub_factor * (fx_eur if (convert_to_eur and fx_eur is not None) else 1.0)

        idx = pd.to_datetime([r["date"] for r in rows], format="%Y-%m-%d")
        raw_c = np.array([float(r["close"]) for r in rows], dtype=np.float64)
        adj_c = np.array([float(r.get("adjusted_close") or r["close"]) for r in rows], dtype=np.float64)
        raw_o = np.array([float(r["open"]) for r in rows], dtype=np.float64)
        raw_h = np.array([float(r["high"]) for r in rows], dtype=np.float64)
        raw_l = np.array([float(r["low"]) for r in rows], dtype=np.float64)
        vol = np.array([float(r.get("volume") or 0.0) for r in rows], dtype=np.float64)

        if use_adjusted_prices:
            adj_ratio = np.where(raw_c > 0, adj_c / raw_c, 1.0)
            c_vec = adj_c * price_scale
            o_vec = raw_o * adj_ratio * price_scale
            h_vec = raw_h * adj_ratio * price_scale
            l_vec = raw_l * adj_ratio * price_scale
        else:
            c_vec = raw_c * price_scale
            o_vec = raw_o * price_scale
            h_vec = raw_h * price_scale
            l_vec = raw_l * price_scale

        # Déduplication défensive par date
        s_o = pd.Series(o_vec, index=idx, dtype=np.float64)
        s_o = s_o[~s_o.index.duplicated(keep="last")]
        s_h = pd.Series(h_vec, index=idx, dtype=np.float64)[~idx.duplicated(keep="last")]
        s_l = pd.Series(l_vec, index=idx, dtype=np.float64)[~idx.duplicated(keep="last")]
        s_c = pd.Series(c_vec, index=idx, dtype=np.float64)[~idx.duplicated(keep="last")]
        s_rm = pd.Series(raw_c * sub_factor, index=idx, dtype=np.float64)[~idx.duplicated(keep="last")]
        s_v = pd.Series(vol, index=idx, dtype=np.float64)[~idx.duplicated(keep="last")]

        series_open[sym] = s_o
        series_high[sym] = s_h
        series_low[sym] = s_l
        series_close[sym] = s_c
        series_raw_major[sym] = s_rm
        series_vol[sym] = s_v
        series_tradable[sym] = pd.Series(True, index=s_c.index, dtype=bool)

    close_df = pd.DataFrame(series_close).sort_index()
    dates = close_df.index
    tradable_df = pd.DataFrame(series_tradable, index=dates).fillna(False)

    # Propagation avant uniquement entre la première et la dernière cotation réelle de chaque titre
    # (évite qu'un jour férié local ne fasse tomber la valeur du titre à NaN, sans inventer le titre avant son IPO)
    close_ff = close_df.ffill()
    last_valid_mask = close_df.bfill().notna()
    active_mask = close_ff.notna() & last_valid_mask

    close_aligned = close_ff.where(active_mask)
    raw_major_aligned = pd.DataFrame(series_raw_major, index=dates).ffill().where(active_mask)

    open_raw_df = pd.DataFrame(series_open, index=dates)
    high_raw_df = pd.DataFrame(series_high, index=dates)
    low_raw_df = pd.DataFrame(series_low, index=dates)
    vol_df = pd.DataFrame(series_vol, index=dates).fillna(0.0)

    # Les jours fériés locaux sans cotation prennent close précédent pour O/H/L (variation = 0 %)
    open_aligned = open_raw_df.fillna(close_aligned)
    high_aligned = np.maximum(high_raw_df.fillna(close_aligned), np.maximum(open_aligned, close_aligned))
    low_aligned = np.minimum(low_raw_df.fillna(close_aligned), np.minimum(open_aligned, close_aligned))

    bars_vecs: dict[str, dict[str, list[float]]] = {}
    for sym in valid_syms:
        c_arr = close_aligned[sym].ffill().bfill().fillna(1.0).to_numpy(dtype=float)
        o_arr = open_aligned[sym].ffill().bfill().fillna(1.0).to_numpy(dtype=float)
        h_arr = high_aligned[sym].ffill().bfill().fillna(1.0).to_numpy(dtype=float)
        l_arr = low_aligned[sym].ffill().bfill().fillna(1.0).to_numpy(dtype=float)
        v_arr = vol_df[sym].fillna(0.0).to_numpy(dtype=float)
        bars_vecs[sym] = {
            "open": o_arr.tolist(),
            "high": h_arr.tolist(),
            "low": l_arr.tolist(),
            "close": c_arr.tolist(),
            "volume": v_arr.tolist(),
            "valid_mask": active_mask[sym].to_numpy(dtype=bool).tolist(),
        }

    bench_series: pd.Series | None = None
    if benchmark_bars:
        b_idx = pd.to_datetime([r["date"] for r in benchmark_bars], format="%Y-%m-%d")
        b_vals = [
            float(r.get("adjusted_close") or r["close"]) if use_adjusted_prices else float(r["close"])
            for r in benchmark_bars
        ]
        s_b = pd.Series(b_vals, index=b_idx, dtype=np.float64)
        s_b = s_b[~s_b.index.duplicated(keep="last")].reindex(dates).ffill()
        bench_series = s_b

    return BacktestMarketPanel(
        dates=dates,
        symbols=valid_syms,
        open_df=open_aligned,
        high_df=high_aligned,
        low_df=low_aligned,
        close_df=close_aligned,
        raw_close_major_df=raw_major_aligned,
        volume_df=vol_df,
        tradable_df=tradable_df,
        meta_by_symbol=meta_by_symbol,
        benchmark_close=bench_series,
        bars_by_symbol=bars_vecs,
    )


FUNDAMENTAL_PIT_FIELDS: tuple[dict[str, str], ...] = (
    {"key": "pe_ttm", "label": "PER (P/E)", "unit": "ratio", "group": "Valorisation"},
    {"key": "pb_ratio", "label": "Price / Book (P/B)", "unit": "ratio", "group": "Valorisation"},
    {"key": "ps_ratio", "label": "Price / Sales (P/S)", "unit": "ratio", "group": "Valorisation"},
    {"key": "ev_ebit", "label": "EV / EBIT", "unit": "ratio", "group": "Valorisation"},
    {"key": "ev_ebitda", "label": "EV / EBITDA", "unit": "ratio", "group": "Valorisation"},
    {"key": "ev_fcf", "label": "EV / FCF", "unit": "ratio", "group": "Valorisation"},
    {"key": "earnings_yield_pct", "label": "Earnings Yield (EBIT/EV %)", "unit": "pct", "group": "Valorisation"},
    {"key": "fcf_yield_pct", "label": "FCF Yield (%)", "unit": "pct", "group": "Valorisation"},
    {"key": "dividend_yield_pct", "label": "Rendement Dividende (%)", "unit": "pct", "group": "Valorisation"},
    {"key": "ncav_ratio", "label": "Price / NCAV (Graham)", "unit": "ratio", "group": "Valorisation"},
    {"key": "roe_pct", "label": "ROE (%)", "unit": "pct", "group": "Qualité & Rentabilité"},
    {"key": "roic_pct", "label": "ROIC (%)", "unit": "pct", "group": "Qualité & Rentabilité"},
    {"key": "gp_to_assets_pct", "label": "Novy-Marx GP / Assets (%)", "unit": "pct", "group": "Qualité & Rentabilité"},
    {"key": "gross_margin_pct", "label": "Marge Brute (%)", "unit": "pct", "group": "Qualité & Rentabilité"},
    {"key": "op_margin_pct", "label": "Marge Opérationnelle (%)", "unit": "pct", "group": "Qualité & Rentabilité"},
    {"key": "net_margin_pct", "label": "Marge Nette (%)", "unit": "pct", "group": "Qualité & Rentabilité"},
    {"key": "fcf_conversion_pct", "label": "Conversion FCF / RN (%)", "unit": "pct", "group": "Qualité & Rentabilité"},
    {"key": "net_debt_ebitda", "label": "Dette Nette / EBITDA", "unit": "ratio", "group": "Bilan & Scores"},
    {"key": "debt_to_equity", "label": "Dette / Capitaux Propres", "unit": "ratio", "group": "Bilan & Scores"},
    {"key": "current_ratio", "label": "Current Ratio (Liquidité)", "unit": "ratio", "group": "Bilan & Scores"},
    {"key": "piotroski_f", "label": "Score Piotroski F (/9)", "unit": "score", "group": "Bilan & Scores"},
    {"key": "altman_z_adapted", "label": "Altman Z / Z'' Adapté", "unit": "ratio", "group": "Bilan & Scores"},
    {"key": "revenue_growth_yoy_pct", "label": "Croissance CA YoY (%)", "unit": "pct", "group": "Croissance"},
    {"key": "eps_growth_yoy_pct", "label": "Croissance BPA YoY (%)", "unit": "pct", "group": "Croissance"},
    {"key": "market_cap_eur", "label": "Capitalisation (M€)", "unit": "meur", "group": "Taille"},
    # Valorisations intrinsèques & Décote (Point-in-Time)
    {"key": "iv_summary_unclestock", "label": "VI Moyenne Pondérée (Uncle Stock)", "unit": "price", "group": "Valorisations intrinsèques & Décote"},
    {"key": "iv_summary_corrected", "label": "VI Moyenne Pondérée (Indépendante)", "unit": "price", "group": "Valorisations intrinsèques & Décote"},
    {"key": "iv_buffett", "label": "VI Warren Buffett", "unit": "price", "group": "Valorisations intrinsèques & Décote"},
    {"key": "iv_lynch", "label": "VI Peter Lynch", "unit": "price", "group": "Valorisations intrinsèques & Décote"},
    {"key": "iv_graham_formula", "label": "VI Formule de Graham", "unit": "price", "group": "Valorisations intrinsèques & Décote"},
    {"key": "iv_dcf_fcf", "label": "VI DCF FCF", "unit": "price", "group": "Valorisations intrinsèques & Décote"},
    {"key": "iv_epv", "label": "VI EPV (Greenwald)", "unit": "price", "group": "Valorisations intrinsèques & Décote"},
    {"key": "mos_unclestock_pct", "label": "Décote % vs VI Uncle Stock", "unit": "pct", "group": "Valorisations intrinsèques & Décote"},
    {"key": "mos_corrected_pct", "label": "Décote % vs VI Indépendante", "unit": "pct", "group": "Valorisations intrinsèques & Décote"},
    {"key": "mos_buffett_pct", "label": "Décote % vs VI Buffett", "unit": "pct", "group": "Valorisations intrinsèques & Décote"},
    {"key": "mos_lynch_pct", "label": "Décote % vs VI Lynch", "unit": "pct", "group": "Valorisations intrinsèques & Décote"},
    {"key": "mos_graham_pct", "label": "Décote % vs VI Graham", "unit": "pct", "group": "Valorisations intrinsèques & Décote"},
    {"key": "mos_dcf_fcf_pct", "label": "Décote % vs VI DCF FCF", "unit": "pct", "group": "Valorisations intrinsèques & Décote"},
    {"key": "price_to_iv_unclestock", "label": "Ratio Cours / VI Uncle Stock", "unit": "ratio", "group": "Valorisations intrinsèques & Décote"},
    # Scores Uncle Stock & Santé (Point-in-Time)
    {"key": "us_uncle_stock_score", "label": "Uncle Stock Score (/100)", "unit": "score", "group": "Scores Uncle Stock & Santé"},
    {"key": "us_quality_score", "label": "Quality Score (/100)", "unit": "score", "group": "Scores Uncle Stock & Santé"},
    {"key": "us_financial_health_score", "label": "Financial Health (/100)", "unit": "score", "group": "Scores Uncle Stock & Santé"},
    {"key": "us_value_score", "label": "Value Score (/100)", "unit": "score", "group": "Scores Uncle Stock & Santé"},
    {"key": "us_predictability_score", "label": "Predictability Score (%)", "unit": "pct", "group": "Scores Uncle Stock & Santé"},
    {"key": "us_ohlson_o_score", "label": "Ohlson O-Score (% Faillite)", "unit": "pct", "group": "Scores Uncle Stock & Santé"},
    {"key": "us_beneish_m_score", "label": "Beneish M-Score", "unit": "score", "group": "Scores Uncle Stock & Santé"},
    {"key": "us_montier_c_score", "label": "Montier C-Score (/6)", "unit": "score", "group": "Scores Uncle Stock & Santé"},
    {"key": "us_mohanram_g_score", "label": "Mohanram G-Score (/8)", "unit": "score", "group": "Scores Uncle Stock & Santé"},
    {"key": "fs_score_10", "label": "FS-Score (/10)", "unit": "score", "group": "Scores Uncle Stock & Santé"},
    {"key": "ih_score", "label": "IH Score (Investir Heureux)", "unit": "score", "group": "Scores Uncle Stock & Santé"},
    {"key": "us_levermann_score", "label": "Levermann Score", "unit": "score", "group": "Scores Uncle Stock & Santé"},
    {"key": "us_greenblatt_score", "label": "Greenblatt Score", "unit": "score", "group": "Scores Uncle Stock & Santé"},
    {"key": "us_slater_score", "label": "Slater (Zulu) Score", "unit": "score", "group": "Scores Uncle Stock & Santé"},
    {"key": "us_trap_score", "label": "Value Trap Score", "unit": "score", "group": "Scores Uncle Stock & Santé"},
)

_UNCLESTOCK_IV_WEIGHTS: tuple[tuple[str, float], ...] = (
    ("iv_dcf_fcf", 5.0),
    ("iv_buffett", 4.0),
    ("iv_residual_income", 3.0),
    ("iv_graham_formula", 3.0),
    ("iv_epv", 3.0),
    ("iv_value_driver", 2.0),
    ("iv_lynch", 2.0),
    ("iv_graham_number", 2.0),
    ("iv_ebitda_7_5x", 2.0),
    ("iv_hold_5y", 1.0),
    ("iv_dcf_fcf_no_growth", 1.0),
    ("iv_adjusted_lynch", 1.0),
    ("iv_current_price", 1.0),
)

_ANNUAL_IV_KEYS: tuple[str, ...] = (
    "iv_summary_unclestock",
    "iv_summary_corrected",
    "iv_buffett",
    "iv_lynch",
    "iv_graham_formula",
    "iv_dcf_fcf",
    "iv_epv",
)

_ANNUAL_SCORE_KEYS: tuple[str, ...] = (
    "us_uncle_stock_score",
    "us_quality_score",
    "us_financial_health_score",
    "us_value_score",
    "us_predictability_score",
    "us_ohlson_o_score",
    "us_beneish_m_score",
    "us_montier_c_score",
    "us_mohanram_g_score",
    "fs_score_10",
    "ih_score",
    "us_levermann_score",
    "us_greenblatt_score",
    "us_slater_score",
    "us_trap_score",
)


def _derive_unclestock_weighted_iv(iv_bag: dict[str, Any], ref_price: float | None) -> float | None:
    """Calcule la moyenne pondérée Uncle Stock (13 poids) si non pré-stockée dans la ligne SQLite."""
    raw_stored = iv_bag.get("iv_summary_unclestock")
    if isinstance(raw_stored, (int, float)) and not isinstance(raw_stored, bool) and math.isfinite(float(raw_stored)) and float(raw_stored) > 0:
        return float(raw_stored)
    w_sum = 0.0
    w_tot = 0.0
    for key_id, weight in _UNCLESTOCK_IV_WEIGHTS:
        cand = iv_bag.get(key_id)
        if key_id == "iv_current_price" and cand is None:
            cand = ref_price
        if isinstance(cand, (int, float)) and not isinstance(cand, bool):
            fval = float(cand)
            if math.isfinite(fval) and fval > 0:
                w_sum += fval * weight
                w_tot += weight
    return round(w_sum / w_tot, 2) if w_tot > 0 else None


def _compute_piotroski_point_in_time(curr: dict[str, float | None], prev: dict[str, float | None] | None) -> float | None:
    ta = curr.get("total_assets")
    ni = curr.get("net_income")
    ocf = curr.get("ocf")
    if ta is None or ta <= 0 or ni is None:
        return None
    roa = ni / ta
    score = 0
    if roa > 0:
        score += 1
    if ocf is not None and ocf > 0:
        score += 1
    if ocf is not None and ocf > ni:
        score += 1
    if prev is not None and (prev.get("total_assets") or 0) > 0:
        ta_p = float(prev["total_assets"])  # type: ignore[arg-type]
        if prev.get("net_income") is not None and roa > (float(prev["net_income"]) / ta_p):  # type: ignore[arg-type]
            score += 1
        lev_c = (curr.get("long_term_debt") or 0.0) / ta
        lev_p = (prev.get("long_term_debt") or 0.0) / ta_p
        if lev_c <= lev_p:
            score += 1
        cr_c = _safe_div(curr.get("current_assets"), curr.get("current_liabilities"))
        cr_p = _safe_div(prev.get("current_assets"), prev.get("current_liabilities"))
        if cr_c is not None and cr_p is not None and cr_c > cr_p:
            score += 1
        sh_c, sh_p = curr.get("shares"), prev.get("shares")
        if sh_c is None or sh_p is None or sh_c <= sh_p * 1.01:
            score += 1
        gm_c, gm_p = curr.get("gross_margin_pct"), prev.get("gross_margin_pct")
        if gm_c is not None and gm_p is not None and gm_c > gm_p:
            score += 1
        at_c = _safe_div(curr.get("revenue"), ta)
        at_p = _safe_div(prev.get("revenue"), ta_p)
        if at_c is not None and at_p is not None and at_c > at_p:
            score += 1
    return float(score)


def populate_pit_fundamentals(
    panel: BacktestMarketPanel,
    facts_by_symbol: dict[str, dict[str, dict[str, dict[str, float]]]],
    filing_dates_by_symbol: dict[str, dict[str, dict[str, str]]],
    *,
    annual_lag_days: int = 90,
    quarterly_lag_days: int = 45,
    annual_computed_by_symbol: dict[str, list[dict[str, Any]]] | None = None,
) -> None:
    """Calcule et attache à `panel.fundamental_cache` toutes les matrices fondamentales Point-in-Time."""
    all_keys = [f["key"] for f in FUNDAMENTAL_PIT_FIELDS]
    per_metric_cols: dict[str, dict[str, pd.Series]] = {k: {} for k in all_keys}
    dates_df = pd.DataFrame({"dt": panel.dates})

    for sym in panel.symbols:
        sym_facts = facts_by_symbol.get(sym) or {"annual": {}, "quarterly": {}}
        sym_filings = filing_dates_by_symbol.get(sym) or {"annual": {}, "quarterly": {}}
        meta = panel.meta_by_symbol.get(sym) or {}
        _, fx_eur = _currency_to_major_and_eur(meta.get("currency", "EUR"))

        # Construire les événements fondamentaux datés par `effective_date` (sans look-ahead)
        events: list[dict[str, Any]] = []

        ann = sym_facts.get("annual") or {}
        ann_filings = sym_filings.get("annual") or {}
        ann_dates = sorted({d for m in ann.values() for d in m.keys()})

        def _val(bucket: dict[str, dict[str, float]], key: str, d: str) -> float | None:
            v = (bucket.get(key) or {}).get(d)
            return float(v) if v is not None and math.isfinite(v) else None

        prev_snap: dict[str, float | None] | None = None
        last_known_shares: float | None = None

        for p_date in ann_dates:
            eff_date = ann_filings.get(p_date) or _add_days_iso(p_date, annual_lag_days)
            if eff_date < p_date:
                eff_date = _add_days_iso(p_date, annual_lag_days)
            rev = _val(ann, "TotalRevenue", p_date)
            gp = _val(ann, "GrossProfit", p_date)
            ebit = _val(ann, "EBIT", p_date) or _val(ann, "OperatingIncome", p_date)
            ebitda = _val(ann, "EBITDA", p_date)
            ni = _val(ann, "NetIncome", p_date)
            eps = _val(ann, "DilutedEPS", p_date) or _val(ann, "BasicEPS", p_date)
            ocf = _val(ann, "OperatingCashFlow", p_date)
            capex = _val(ann, "CapitalExpenditure", p_date)
            fcf = _val(ann, "FreeCashFlow", p_date)
            if fcf is None and ocf is not None and capex is not None:
                fcf = ocf - abs(capex)
            divs = _val(ann, "CashDividendsPaid", p_date)
            ta = _val(ann, "TotalAssets", p_date)
            ca = _val(ann, "CurrentAssets", p_date)
            tl = _val(ann, "TotalLiabilitiesNetMinorityInterest", p_date)
            cl = _val(ann, "CurrentLiabilities", p_date)
            eq = _val(ann, "StockholdersEquity", p_date)
            ltd = _val(ann, "LongTermDebt", p_date)
            td = _val(ann, "TotalDebt", p_date)
            cash = _val(ann, "CashCashEquivalentsAndShortTermInvestments", p_date) or _val(ann, "CashAndCashEquivalents", p_date)
            nd = _val(ann, "NetDebt", p_date)
            if nd is None and td is not None:
                nd = td - (cash or 0.0)
            re_earn = _val(ann, "RetainedEarnings", p_date)
            wc = _val(ann, "WorkingCapital", p_date)
            if wc is None and ca is not None and cl is not None:
                wc = ca - cl
            sh = _val(ann, "CommonStockSharesOutstanding", p_date) or _val(ann, "DilutedAverageShares", p_date)
            if sh is None and ni is not None and eps is not None and eps != 0:
                sh = abs(ni / eps)
            if sh is not None and sh > 0:
                last_known_shares = sh
            else:
                sh = last_known_shares

            gm_pct = (_safe_div(gp, rev) or 0.0) * 100.0 if (gp is not None and rev) else None
            opm_pct = (_safe_div(ebit, rev) or 0.0) * 100.0 if (ebit is not None and rev) else None
            nm_pct = (_safe_div(ni, rev) or 0.0) * 100.0 if (ni is not None and rev) else None
            roe_pct = (_safe_div(ni, eq) or 0.0) * 100.0 if (ni is not None and eq and eq > 0) else None
            inv_cap = (eq + (nd or 0.0)) if eq is not None else None
            roic_pct = (_safe_div(ebit * 0.75, inv_cap) or 0.0) * 100.0 if (ebit is not None and inv_cap and inv_cap > 0) else None
            gp_assets = (_safe_div(gp, ta) or 0.0) * 100.0 if (gp is not None and ta and ta > 0) else None
            fcf_conv = (_safe_div(fcf, ni) or 0.0) * 100.0 if (fcf is not None and ni and ni > 0) else None
            nd_ebitda = _safe_div(nd, ebitda) if (nd is not None and ebitda and ebitda > 0) else None
            d_eq = _safe_div(td, eq) if (td is not None and eq and eq > 0) else None
            curr_ratio = _safe_div(ca, cl) if (ca is not None and cl and cl > 0) else None

            rev_g = None
            eps_g = None
            if prev_snap is not None:
                p_rev = prev_snap.get("revenue")
                if rev is not None and p_rev is not None and p_rev > 0:
                    rev_g = ((rev - p_rev) / p_rev) * 100.0
                p_eps = prev_snap.get("eps")
                if eps is not None and p_eps is not None and p_eps > 0:
                    eps_g = ((eps - p_eps) / p_eps) * 100.0

            altman_z_prime = None
            if ta and ta > 0 and wc is not None and re_earn is not None and ebit is not None and eq is not None and tl and tl > 0:
                altman_z_prime = 6.56 * (wc / ta) + 3.26 * (re_earn / ta) + 6.72 * (ebit / ta) + 1.05 * (eq / tl)

            snap_dict: dict[str, float | None] = {
                "revenue": rev,
                "ebit": ebit,
                "ebitda": ebitda,
                "net_income": ni,
                "eps": eps,
                "ocf": ocf,
                "fcf": fcf,
                "dividends": abs(divs) if divs is not None else None,
                "total_assets": ta,
                "current_assets": ca,
                "total_liabilities": tl,
                "current_liabilities": cl,
                "equity": eq,
                "long_term_debt": ltd,
                "net_debt": nd,
                "shares": sh,
                "gross_margin_pct": gm_pct,
                "op_margin_pct": opm_pct,
                "net_margin_pct": nm_pct,
                "roe_pct": roe_pct,
                "roic_pct": roic_pct,
                "gp_to_assets_pct": gp_assets,
                "fcf_conversion_pct": fcf_conv,
                "net_debt_ebitda": nd_ebitda,
                "debt_to_equity": d_eq,
                "current_ratio": curr_ratio,
                "revenue_growth_yoy_pct": rev_g,
                "eps_growth_yoy_pct": eps_g,
                "altman_z_adapted": altman_z_prime,
            }
            snap_dict["piotroski_f"] = _compute_piotroski_point_in_time(snap_dict, prev_snap)
            prev_snap = snap_dict
            events.append({"eff_dt": pd.Timestamp(eff_date), "period_date": p_date, **snap_dict})

        # Ajouter également les mises à jour trimestrielles TTM (4 trimestres glissants) lorsqu'elles existent
        qtr = sym_facts.get("quarterly") or {}
        qtr_filings = sym_filings.get("quarterly") or {}
        q_dates = sorted({d for m in qtr.values() for d in m.keys()})
        if len(q_dates) >= 4:
            for qi in range(3, len(q_dates)):
                win_d = q_dates[qi - 3 : qi + 1]
                p_date = win_d[-1]
                eff_date = qtr_filings.get(p_date) or _add_days_iso(p_date, quarterly_lag_days)
                if eff_date < p_date:
                    eff_date = _add_days_iso(p_date, quarterly_lag_days)

                def _sum4(m_key: str) -> float | None:
                    vals = [_val(qtr, m_key, d) for d in win_d]
                    return sum(v for v in vals if v is not None) if all(v is not None for v in vals) else None

                rev_q = _sum4("TotalRevenue")
                ebit_q = _sum4("EBIT") or _sum4("OperatingIncome")
                ni_q = _sum4("NetIncome")
                ocf_q = _sum4("OperatingCashFlow")
                capex_q = _sum4("CapitalExpenditure")
                fcf_q = _sum4("FreeCashFlow")
                if fcf_q is None and ocf_q is not None and capex_q is not None:
                    fcf_q = ocf_q - abs(capex_q)
                eq_q = _val(qtr, "StockholdersEquity", p_date)
                ta_q = _val(qtr, "TotalAssets", p_date)
                ca_q = _val(qtr, "CurrentAssets", p_date)
                tl_q = _val(qtr, "TotalLiabilitiesNetMinorityInterest", p_date)
                cl_q = _val(qtr, "CurrentLiabilities", p_date)
                td_q = _val(qtr, "TotalDebt", p_date)
                cash_q = _val(qtr, "CashCashEquivalentsAndShortTermInvestments", p_date) or _val(qtr, "CashAndCashEquivalents", p_date)
                nd_q = _val(qtr, "NetDebt", p_date)
                if nd_q is None and td_q is not None:
                    nd_q = td_q - (cash_q or 0.0)
                sh_q = _val(qtr, "CommonStockSharesOutstanding", p_date) or last_known_shares
                if sh_q is not None and sh_q > 0:
                    last_known_shares = sh_q
                if rev_q is None and ni_q is None and eq_q is None:
                    continue
                roe_q = (_safe_div(ni_q, eq_q) or 0.0) * 100.0 if (ni_q is not None and eq_q and eq_q > 0) else None
                inv_q = (eq_q + (nd_q or 0.0)) if eq_q is not None else None
                roic_q = (_safe_div(ebit_q * 0.75, inv_q) or 0.0) * 100.0 if (ebit_q is not None and inv_q and inv_q > 0) else None
                events.append(
                    {
                        "eff_dt": pd.Timestamp(eff_date),
                        "period_date": p_date,
                        "revenue": rev_q,
                        "ebit": ebit_q,
                        "ebitda": _sum4("EBITDA"),
                        "net_income": ni_q,
                        "eps": _sum4("DilutedEPS"),
                        "fcf": fcf_q,
                        "dividends": None,
                        "total_assets": ta_q,
                        "current_assets": ca_q,
                        "total_liabilities": tl_q,
                        "current_liabilities": cl_q,
                        "equity": eq_q,
                        "net_debt": nd_q,
                        "shares": sh_q,
                        "gross_margin_pct": None,
                        "op_margin_pct": (_safe_div(ebit_q, rev_q) or 0.0) * 100.0 if (ebit_q is not None and rev_q) else None,
                        "net_margin_pct": (_safe_div(ni_q, rev_q) or 0.0) * 100.0 if (ni_q is not None and rev_q) else None,
                        "roe_pct": roe_q,
                        "roic_pct": roic_q,
                        "gp_to_assets_pct": None,
                        "fcf_conversion_pct": (_safe_div(fcf_q, ni_q) or 0.0) * 100.0 if (fcf_q is not None and ni_q and ni_q > 0) else None,
                        "net_debt_ebitda": None,
                        "debt_to_equity": _safe_div(td_q, eq_q) if (td_q is not None and eq_q and eq_q > 0) else None,
                        "current_ratio": _safe_div(ca_q, cl_q) if (ca_q is not None and cl_q and cl_q > 0) else None,
                        "revenue_growth_yoy_pct": None,
                        "eps_growth_yoy_pct": None,
                        "altman_z_adapted": None,
                        "piotroski_f": None,
                    }
                )

        if not events:
            continue

        ev_df = pd.DataFrame(events).sort_values(["eff_dt", "period_date"]).drop_duplicates(subset=["eff_dt"], keep="last")
        # Propager uniquement vers l'avant les champs non renseignés en trimestriel (ex. Piotroski annuel)
        ev_cols = [c for c in ev_df.columns if c not in {"eff_dt", "period_date"}]
        ev_df[ev_cols] = ev_df[ev_cols].ffill()

        merged = pd.merge_asof(
            dates_df,
            ev_df.drop(columns=["period_date"]),
            left_on="dt",
            right_on="eff_dt",
            direction="backward",
        ).set_index("dt")

        raw_px = panel.raw_close_major_df[sym]
        shares_s = merged["shares"]
        mcap = raw_px * shares_s
        mcap_pos = mcap.where(mcap > 0)
        ev_s = mcap_pos + merged["net_debt"].fillna(0.0)
        ev_pos = ev_s.where(ev_s > 0)

        per_metric_cols["market_cap_eur"][sym] = (
            (mcap_pos * fx_eur) / 1e6 if fx_eur is not None else pd.Series(np.nan, index=panel.dates)
        )
        per_metric_cols["pe_ttm"][sym] = mcap_pos / merged["net_income"].where(merged["net_income"] > 0)
        per_metric_cols["pb_ratio"][sym] = mcap_pos / merged["equity"].where(merged["equity"] > 0)
        per_metric_cols["ps_ratio"][sym] = mcap_pos / merged["revenue"].where(merged["revenue"] > 0)
        per_metric_cols["ev_ebit"][sym] = ev_pos / merged["ebit"].where(merged["ebit"] > 0)
        per_metric_cols["ev_ebitda"][sym] = ev_pos / merged["ebitda"].where(merged["ebitda"] > 0)
        per_metric_cols["ev_fcf"][sym] = ev_pos / merged["fcf"].where(merged["fcf"] > 0)
        per_metric_cols["earnings_yield_pct"][sym] = (merged["ebit"] / ev_pos) * 100.0
        per_metric_cols["fcf_yield_pct"][sym] = (merged["fcf"] / mcap_pos) * 100.0
        per_metric_cols["dividend_yield_pct"][sym] = (merged["dividends"] / mcap_pos) * 100.0
        ncav = merged["current_assets"] - merged["total_liabilities"]
        per_metric_cols["ncav_ratio"][sym] = mcap_pos / ncav.where(ncav > 0)

        for static_k in (
            "roe_pct",
            "roic_pct",
            "gp_to_assets_pct",
            "gross_margin_pct",
            "op_margin_pct",
            "net_margin_pct",
            "fcf_conversion_pct",
            "net_debt_ebitda",
            "debt_to_equity",
            "current_ratio",
            "piotroski_f",
            "altman_z_adapted",
            "revenue_growth_yoy_pct",
            "eps_growth_yoy_pct",
        ):
            per_metric_cols[static_k][sym] = merged[static_k]

    # Aligner les valorisations intrinsèques & scores Uncle Stock précalculés (strict Point-in-Time)
    if annual_computed_by_symbol:
        for sym in panel.symbols:
            comp_rows = annual_computed_by_symbol.get(sym) or []
            if not comp_rows:
                continue
            sym_filings_ann = (filing_dates_by_symbol.get(sym) or {}).get("annual") or {}
            comp_events: list[dict[str, Any]] = []
            for row in comp_rows:
                p_date = str(row.get("period_date") or "").strip()[:10]
                if not p_date:
                    fy = str(row.get("fiscal_year") or "").strip()
                    if len(fy) == 4 and fy.isdigit():
                        p_date = f"{fy}-12-31"
                    else:
                        continue
                eff_date = sym_filings_ann.get(p_date) or _add_days_iso(p_date, annual_lag_days)
                if eff_date < p_date:
                    eff_date = _add_days_iso(p_date, annual_lag_days)
                iv_bag = row.get("intrinsic") if isinstance(row.get("intrinsic"), dict) else {}
                sc_bag = row.get("scores") if isinstance(row.get("scores"), dict) else {}
                ref_p = row.get("ref_price")
                ref_pf = float(ref_p) if isinstance(ref_p, (int, float)) and not isinstance(ref_p, bool) else None
                ev_item: dict[str, Any] = {"eff_dt": pd.Timestamp(eff_date), "period_date": p_date}
                for iv_k in _ANNUAL_IV_KEYS:
                    if iv_k == "iv_summary_unclestock":
                        val = _derive_unclestock_weighted_iv(iv_bag, ref_pf)
                    else:
                        raw_v = iv_bag.get(iv_k)
                        val = (
                            float(raw_v)
                            if isinstance(raw_v, (int, float))
                            and not isinstance(raw_v, bool)
                            and math.isfinite(float(raw_v))
                            and float(raw_v) > 0
                            else None
                        )
                    ev_item[iv_k] = val
                for sc_k in _ANNUAL_SCORE_KEYS:
                    raw_s = sc_bag.get(sc_k)
                    ev_item[sc_k] = (
                        float(raw_s)
                        if isinstance(raw_s, (int, float))
                        and not isinstance(raw_s, bool)
                        and math.isfinite(float(raw_s))
                        else None
                    )
                comp_events.append(ev_item)

            if not comp_events:
                continue
            comp_df = (
                pd.DataFrame(comp_events)
                .sort_values(["eff_dt", "period_date"])
                .drop_duplicates(subset=["eff_dt"], keep="last")
            )
            merged_comp = pd.merge_asof(
                dates_df,
                comp_df.drop(columns=["period_date"]),
                left_on="dt",
                right_on="eff_dt",
                direction="backward",
            ).set_index("dt")

            raw_px = panel.raw_close_major_df[sym]
            for iv_k in _ANNUAL_IV_KEYS:
                per_metric_cols[iv_k][sym] = merged_comp[iv_k]
            for sc_k in _ANNUAL_SCORE_KEYS:
                per_metric_cols[sc_k][sym] = merged_comp[sc_k]

            def _mos_series(iv_series: pd.Series) -> pd.Series:
                iv_pos = iv_series.where(iv_series > 0)
                mos = ((iv_pos - raw_px) / iv_pos) * 100.0
                return mos.where((mos >= -500.0) & (mos <= 100.0))

            per_metric_cols["mos_unclestock_pct"][sym] = _mos_series(merged_comp["iv_summary_unclestock"])
            per_metric_cols["mos_corrected_pct"][sym] = _mos_series(merged_comp["iv_summary_corrected"])
            per_metric_cols["mos_buffett_pct"][sym] = _mos_series(merged_comp["iv_buffett"])
            per_metric_cols["mos_lynch_pct"][sym] = _mos_series(merged_comp["iv_lynch"])
            per_metric_cols["mos_graham_pct"][sym] = _mos_series(merged_comp["iv_graham_formula"])
            per_metric_cols["mos_dcf_fcf_pct"][sym] = _mos_series(merged_comp["iv_dcf_fcf"])
            iv_us_pos = merged_comp["iv_summary_unclestock"].where(merged_comp["iv_summary_unclestock"] > 0)
            p_to_iv = raw_px / iv_us_pos
            per_metric_cols["price_to_iv_unclestock"][sym] = p_to_iv.where((p_to_iv > 0) & (p_to_iv <= 50.0))

    for k in all_keys:
        df_m = pd.DataFrame(per_metric_cols[k], index=panel.dates).reindex(columns=panel.symbols)
        panel.fundamental_cache[k] = df_m.replace([np.inf, -np.inf], np.nan)


def _compute_weinstein_daily_series(closes: list[float]) -> list[float | None]:
    """Approximation quotidienne fluide des 4 phases de Weinstein (SMA 150j ≈ WMA 30 sem. + pente 20j)."""
    n = len(closes)
    sma150 = sma(closes, 150)
    out: list[float | None] = [None] * n
    for i in range(170, n):
        m_now = sma150[i]
        m_prev = sma150[i - 20]
        if m_now is None or m_prev is None or m_prev <= 0:
            continue
        slope_pct = ((m_now - m_prev) / m_prev) * 100.0
        px = closes[i]
        if px > m_now and slope_pct > 0.4:
            out[i] = 2.0
        elif px < m_now and slope_pct < -0.4:
            out[i] = 4.0
        elif px >= m_now:
            out[i] = 3.0
        else:
            out[i] = 1.0
    return out


def _compute_minervini_daily_score(closes: list[float]) -> list[float | None]:
    """Calcule quotidiennement le Trend Template de Mark Minervini sur 7 règles prix (/7)."""
    n = len(closes)
    s50 = sma(closes, 50)
    s150 = sma(closes, 150)
    s200 = sma(closes, 200)
    out: list[float | None] = [None] * n
    for i in range(252, n):
        m50, m150, m200, m200_prev = s50[i], s150[i], s200[i], s200[i - 21]
        if m50 is None or m150 is None or m200 is None or m200_prev is None:
            continue
        win52 = closes[i - 251 : i + 1]
        hi52, lo52 = max(win52), min(win52)
        px = closes[i]
        pts = 0
        if px > m150 and px > m200:
            pts += 1
        if m150 > m200:
            pts += 1
        if m200 > m200_prev:
            pts += 1
        if m50 > m150 and m50 > m200:
            pts += 1
        if px > m50:
            pts += 1
        if lo52 > 0 and px >= lo52 * 1.30:
            pts += 1
        if hi52 > 0 and px >= hi52 * 0.75:
            pts += 1
        out[i] = float(pts)
    return out


def _compute_bollinger_series(closes: list[float], kl: str) -> list[float | None]:
    """Calcule la bande ou le ratio de Bollinger demandé (`upper`, `mid`, `lower`, `pct_b`, `width_pct`)."""
    bb = bollinger(closes, 20, 2.0)
    if kl in {"boll_upper", "boll_mid", "boll_lower"}:
        return bb[kl.split("_")[1]]
    if kl == "boll_pct_b":
        out_b: list[float | None] = []
        for i, c_val in enumerate(closes):
            u_val, lo_val = bb["upper"][i], bb["lower"][i]
            out_b.append(((c_val - lo_val) / (u_val - lo_val)) * 100.0 if (u_val is not None and lo_val is not None and u_val != lo_val) else None)
        return out_b
    out_w: list[float | None] = []
    for i in range(len(closes)):
        u_val, lo_val, m_val = bb["upper"][i], bb["lower"][i], bb["mid"][i]
        out_w.append(((u_val - lo_val) / m_val) * 100.0 if (u_val is not None and lo_val is not None and m_val) else None)
    return out_w


def _compute_ttm_squeeze_series(highs: list[float], lows: list[float], closes: list[float]) -> list[float | None]:
    """Retourne `1.0` lorsque les bandes de Bollinger sont comprimées dans le canal de Keltner (`1.5 * ATR`), sinon `0.0`."""
    bb = bollinger(closes, 20, 2.0)
    kc_mid = ema(closes, 20)
    kc_atr = atr(highs, lows, closes, 20)
    out: list[float | None] = []
    for i in range(len(closes)):
        u_val, lo_val, mid_val, atr_val = bb["upper"][i], bb["lower"][i], kc_mid[i], kc_atr[i]
        is_on = (
            u_val is not None
            and lo_val is not None
            and mid_val is not None
            and atr_val is not None
            and u_val < mid_val + 1.5 * atr_val
            and lo_val > mid_val - 1.5 * atr_val
        )
        out.append(1.0 if is_on else 0.0)
    return out


_DIVERGENCE_OSC_KEYS = frozenset(
    {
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


def _compute_symbol_divergence_series(
    kl: str,
    highs: list[float],
    lows: list[float],
    closes: list[float],
    volumes: list[float],
) -> list[float | None]:
    """Calcule une série causale de divergence (maintien 3 séances post-confirmation, zéro look-ahead)."""
    n = len(closes)
    has_vol = any(v > 0 for v in volumes)

    def _osc_for(div_key: str) -> list[float | None] | None:
        if div_key == "rsi_div":
            return rsi(closes, 14)
        if div_key == "macd_div":
            return macd(closes, 12, 26, 9)["hist"]
        if div_key == "stoch_div":
            return stochastic(highs, lows, closes, 14, 3)["k"]
        if div_key == "cci_div":
            return cci(highs, lows, closes, 20)
        if div_key == "mfi_div":
            return mfi(highs, lows, closes, volumes, 14) if has_vol else None
        if div_key == "obv_div":
            return obv(closes, volumes) if has_vol else None
        return iso_pressure(highs, lows, closes, volumes)["p20"]

    if kl not in {"div_bull_count", "div_bear_count"}:
        osc_s = _osc_for(kl)
        if osc_s is None:
            return [None] * n
        causal = build_causal_divergence_series(highs, lows, closes, osc_s, hold_bars=3)
        return [float(v) if v is not None else None for v in causal]

    target_sig = SIGNAL_BULL_REGULAR if kl == "div_bull_count" else SIGNAL_BEAR_REGULAR
    all_keys = ("rsi_div", "macd_div", "stoch_div", "cci_div", "mfi_div", "obv_div", "isopressure_div")
    per_osc: list[list[int | None]] = []
    for dk in all_keys:
        osc_s = _osc_for(dk)
        if osc_s is not None:
            per_osc.append(build_causal_divergence_series(highs, lows, closes, osc_s, hold_bars=3))
    out_cnt: list[float | None] = [None] * n
    for i in range(n):
        active_vals = [s[i] for s in per_osc if s[i] is not None]
        if active_vals:
            out_cnt[i] = float(sum(1 for v in active_vals if v == target_sig))
    return out_cnt


def _compute_symbol_technical_series(
    panel: BacktestMarketPanel,
    sym: str,
    key: str,
    kl: str,
    vecs: dict[str, Any],
) -> list[float | None]:
    """Calcule la série technique d'un titre par clauses de garde (zéro look-ahead sur `highest_`/`lowest_`)."""
    opens, highs, lows, closes, volumes = vecs["open"], vecs["high"], vecs["low"], vecs["close"], vecs["volume"]

    if key.startswith("custom:") or key.startswith("formula:"):
        if key.startswith("custom:"):
            cid = key[7:]
            formula = panel.custom_formulas.get(cid)
            if not formula:
                raise ValueError(f"Indicateur personnalisé introuvable : {cid}")
        else:
            formula = key[8:]
        extra_series: dict[str, list[float | None]] = {}
        if panel.fundamental_cache:
            for ident in extract_formula_identifiers(formula):
                f_df = panel.fundamental_cache.get(ident)
                if f_df is not None and sym in f_df.columns:
                    col_vals = f_df[sym].to_numpy(dtype=float)
                    extra_series[ident] = [float(v) if math.isfinite(float(v)) else None for v in col_vals]
        return evaluate_custom_formula_on_bars(
            formula, opens, highs, lows, closes, volumes, extra_series=extra_series or None
        )

    if kl in _DIVERGENCE_OSC_KEYS:
        return _compute_symbol_divergence_series(kl, highs, lows, closes, volumes)

    if kl.startswith("sma_") or (kl.startswith("sma") and kl[3:].isdigit()):
        per = int(kl.split("_")[1] if "_" in kl else kl[3:])
        return sma(closes, max(1, min(500, per)))
    if kl.startswith("ema_") or (kl.startswith("ema") and kl[3:].isdigit()):
        per = int(kl.split("_")[1] if "_" in kl else kl[3:])
        return ema(closes, max(1, min(500, per)))
    if kl.startswith("wma_"):
        return wma(closes, max(1, min(500, int(kl.split("_")[1]))))
    if kl.startswith("rsi"):
        per = int(kl.split("_")[1]) if "_" in kl and kl.split("_")[1].isdigit() else 14
        return rsi(closes, per)
    if kl.startswith("roc"):
        per = int(kl.split("_")[1]) if "_" in kl and kl.split("_")[1].isdigit() else 12
        return roc(closes, per)
    if kl.startswith("atr_pct"):
        per = int(kl.split("_")[-1]) if kl.split("_")[-1].isdigit() else 14
        a_v = atr(highs, lows, closes, per)
        return [((a_v[i] / closes[i]) * 100.0) if (a_v[i] is not None and closes[i] > 0) else None for i in range(len(closes))]
    if kl.startswith("atr"):
        per = int(kl.split("_")[1]) if "_" in kl and kl.split("_")[1].isdigit() else 14
        return atr(highs, lows, closes, per)
    if kl.startswith("adx"):
        per = int(kl.split("_")[1]) if "_" in kl and kl.split("_")[1].isdigit() else 14
        return adx(highs, lows, closes, per)["adx"]
    if kl == "plus_di":
        return adx(highs, lows, closes, 14)["plus_di"]
    if kl == "minus_di":
        return adx(highs, lows, closes, 14)["minus_di"]
    if kl in {"macd_line", "macd_signal", "macd_hist"}:
        sub = "line" if kl == "macd_line" else ("signal" if kl == "macd_signal" else "hist")
        return macd(closes, 12, 26, 9)[sub]
    if kl in {"boll_upper", "boll_mid", "boll_lower", "boll_pct_b", "boll_width_pct"}:
        return _compute_bollinger_series(closes, kl)
    if kl == "supertrend_dir":
        return [float(x) if x is not None else None for x in supertrend(highs, lows, closes, 10, 3.0)["direction"]]
    if kl in {"stoch_k", "stoch_d"}:
        return stochastic(highs, lows, closes, 14, 3)["k" if kl == "stoch_k" else "d"]
    if kl.startswith("cci"):
        per = int(kl.split("_")[1]) if "_" in kl and kl.split("_")[1].isdigit() else 20
        return cci(highs, lows, closes, per)
    if kl.startswith("mfi"):
        per = int(kl.split("_")[1]) if "_" in kl and kl.split("_")[1].isdigit() else 14
        return mfi(highs, lows, closes, volumes, per) if any(v > 0 for v in volumes) else [None] * len(closes)
    if kl == "obv":
        return obv(closes, volumes)
    if kl.startswith("isopressure"):
        iso = iso_pressure(highs, lows, closes, volumes)
        if kl == "isopressure_20_50_diff":
            p20, p50 = iso["p20"], iso["p50"]
            return [(p20[i] - p50[i]) if (p20[i] is not None and p50[i] is not None) else None for i in range(len(closes))]
        sub_k = kl.replace("isopressure_", "")
        return iso.get(sub_k if sub_k in iso else "p20", iso["p20"])
    if kl == "weinstein_stage":
        return _compute_weinstein_daily_series(closes)
    if kl == "minervini_score":
        return _compute_minervini_daily_score(closes)
    if kl == "ttm_squeeze_on":
        return _compute_ttm_squeeze_series(highs, lows, closes)
    if kl.startswith("highest_"):
        per = max(2, min(500, int(kl.split("_")[1])))
        # Plus haut des `per` séances précédentes (exclut la barre courante pour cassure sans look-ahead)
        return [None] * per + [max(highs[i - per : i]) for i in range(per, len(closes))]
    if kl.startswith("lowest_"):
        per = max(2, min(500, int(kl.split("_")[1])))
        return [None] * per + [min(lows[i - per : i]) for i in range(per, len(closes))]
    if kl in {"dist_sma50_pct", "dist_sma200_pct"}:
        m_v = sma(closes, 50 if "50" in kl else 200)
        return [((closes[i] - m_v[i]) / m_v[i]) * 100.0 if (m_v[i] is not None and m_v[i] > 0) else None for i in range(len(closes))]
    raise ValueError(f"Indicateur ou facteur de backtest inconnu : {key!r}")


def _compute_technical_feature_matrix(panel: BacktestMarketPanel, key: str) -> pd.DataFrame:
    """Calcule une matrice `(dates × symbols)` pour tout indicateur technique supporté.

    Invariants :
    - Les rendements et distances (`*_pct`) sont exprimés en pourcentage (`10.0` = +10 %).
    - `valid_mask` masque les dates sans cotation réelle pour éviter toute fuite de prix forward-fillé.
    """
    k = key.strip()
    kl = k.lower()
    if kl in {"close", "price"}:
        return panel.close_df
    if kl == "open":
        return panel.open_df
    if kl == "high":
        return panel.high_df
    if kl == "low":
        return panel.low_df
    if kl == "volume":
        return panel.volume_df

    # Rendements & volatilité purement matriciels Pandas (ultra-rapides)
    if kl == "ret_1m_pct":
        return panel.close_df.pct_change(21) * 100.0
    if kl == "ret_3m_pct":
        return panel.close_df.pct_change(63) * 100.0
    if kl in {"ret_6m_pct", "perf_6m_pct"}:
        return panel.close_df.pct_change(126) * 100.0
    if kl in {"ret_12m_pct", "perf_1y_pct"}:
        return panel.close_df.pct_change(252) * 100.0
    if kl == "mom_12_1_pct":
        return ((panel.close_df.shift(21) / panel.close_df.shift(252)) - 1.0) * 100.0
    if kl == "vol_63d_pct":
        return panel.close_df.pct_change().rolling(63).std() * math.sqrt(252.0) * 100.0
    if kl == "rel_volume_20d":
        avg20 = panel.volume_df.rolling(20).mean().replace(0, np.nan)
        return panel.volume_df / avg20

    # Mansfield RS vs benchmark (ou médiane de l'univers si pas de benchmark)
    if kl == "mansfield_rs":
        bench = panel.benchmark_close
        if bench is None or bench.dropna().empty:
            bench = panel.close_df.median(axis=1)
        rp = panel.close_df.div(bench.replace(0, np.nan), axis=0)
        rp_ma = rp.rolling(252, min_periods=120).mean()
        return ((rp / rp_ma) - 1.0) * 100.0

    cols: dict[str, list[float | None]] = {}
    for sym in panel.symbols:
        vecs = panel.bars_by_symbol[sym]
        valid_mask = vecs["valid_mask"]
        series_out = _compute_symbol_technical_series(panel, sym, k, kl, vecs)
        cols[sym] = [series_out[i] if valid_mask[i] else None for i in range(len(vecs["close"]))]

    return pd.DataFrame(cols, index=panel.dates, dtype=np.float64)
