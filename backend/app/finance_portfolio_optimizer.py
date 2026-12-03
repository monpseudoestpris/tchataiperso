"""Moteur d'Optimisation de Portefeuille — 6 Méthodes Quantitatives (NumPy / SciPy / scikit-learn).

Implémente :
1. Méthodes classiques (Rendement & Risque) :
   - Frontière efficiente / Moyenne-Variance (Markowitz) + Portefeuille Tangent (Max Sharpe)
   - Modèle de Black-Litterman (1990) avec rendements implicites d'équilibre + convictions utilisateur
   - Critère de Kelly (Full & fractionnaire, Half-Kelly par défaut)
2. Méthodes basées uniquement sur le risque :
   - Minimum Variance Globale (GMV)
   - Parité de Risque (Risk Parity / Equal Risk Contribution — ERC)
   - Hierarchical Risk Parity (HRP — Marcos López de Prado, 2016) sans inversion de covariance
"""

from __future__ import annotations

import datetime
import math
from pathlib import Path
from typing import Any

import numpy as np
from scipy.cluster.hierarchy import leaves_list, linkage
from scipy.optimize import minimize
from scipy.spatial.distance import squareform
from sklearn.covariance import LedoitWolf

from .finance_portfolio import compute_portfolio_snapshot
from .finance_warehouse import get_stored_eod_bars

_TRADING_DAYS = 252.0
_LOOKBACK_DAYS: dict[str, int] = {
    "1y": 370,
    "2y": 740,
    "3y": 1105,
    "5y": 1835,
}


def _safe_float(val: Any, default: float = 0.0) -> float:
    try:
        f = float(val)
        return f if math.isfinite(f) else default
    except (TypeError, ValueError):
        return default


def _compute_covariance(returns: np.ndarray, *, use_ledoit_wolf: bool = True) -> np.ndarray:
    """Calcule la matrice de covariance annualisée (échantillon ou shrinkage Ledoit-Wolf)."""
    if use_ledoit_wolf and returns.shape[0] > returns.shape[1] + 5:
        try:
            lw = LedoitWolf().fit(returns)
            cov = np.asarray(lw.covariance_, dtype=float) * _TRADING_DAYS
        except Exception:
            cov = np.cov(returns, rowvar=False) * _TRADING_DAYS
    else:
        cov = np.cov(returns, rowvar=False) * _TRADING_DAYS
    cov = np.atleast_2d(cov)
    cov = 0.5 * (cov + cov.T)
    return cov


def _portfolio_risk_contributions(weights: np.ndarray, cov: np.ndarray) -> np.ndarray:
    """Retourne les contributions relatives au risque (somme = 100 %)."""
    w = np.asarray(weights, dtype=float)
    port_var = float(w @ cov @ w)
    if port_var <= 1e-12:
        n = len(w)
        return np.full(n, 100.0 / max(1, n))
    marginal = cov @ w
    rc = w * marginal / port_var
    tot = float(np.sum(rc))
    if abs(tot) <= 1e-12:
        return np.zeros_like(w)
    return (rc / tot) * 100.0


def _portfolio_max_drawdown_pct(weights: np.ndarray, returns: np.ndarray) -> float:
    w = np.asarray(weights, dtype=float)
    port_rets = returns @ w
    wealth = np.cumprod(1.0 + np.clip(port_rets, -0.95, 5.0))
    if wealth.size == 0:
        return 0.0
    peaks = np.maximum.accumulate(wealth)
    dds = (wealth / np.maximum(peaks, 1e-12) - 1.0) * 100.0
    return round(float(np.min(dds)), 2)


def _effective_n(weights: np.ndarray) -> float:
    w = np.asarray(weights, dtype=float)
    s = float(np.sum(w))
    if s <= 1e-9:
        return 0.0
    wn = w / s
    hhi = float(np.sum(wn**2))
    return round(1.0 / hhi, 2) if hhi > 1e-9 else 0.0


# ---------------------------------------------------------------------------
# 1. Minimum Variance Globale (GMV)
# ---------------------------------------------------------------------------


def optimize_gmv(
    cov: np.ndarray,
    *,
    min_weight: float = 0.0,
    max_weight: float = 1.0,
) -> np.ndarray:
    n = cov.shape[0]
    w0 = np.full(n, 1.0 / n)
    bounds = [(min_weight, max_weight)] * n
    cons = ({"type": "eq", "fun": lambda w: float(np.sum(w) - 1.0)},)
    res = minimize(
        lambda w: float(w @ cov @ w),
        w0,
        method="SLSQP",
        bounds=bounds,
        constraints=cons,
        options={"ftol": 1e-10, "maxiter": 500},
    )
    w = np.clip(res.x if res.success else w0, min_weight, max_weight)
    return w / max(float(np.sum(w)), 1e-12)


# ---------------------------------------------------------------------------
# 2. Markowitz : Portefeuille Tangent (Max Sharpe) + Frontière Efficiente
# ---------------------------------------------------------------------------


def optimize_max_sharpe(
    mu: np.ndarray,
    cov: np.ndarray,
    *,
    risk_free_rate: float = 0.03,
    min_weight: float = 0.0,
    max_weight: float = 1.0,
) -> np.ndarray:
    n = len(mu)
    w0 = np.full(n, 1.0 / n)
    bounds = [(min_weight, max_weight)] * n
    cons = ({"type": "eq", "fun": lambda w: float(np.sum(w) - 1.0)},)

    def neg_sharpe(w: np.ndarray) -> float:
        ret = float(w @ mu)
        vol = math.sqrt(max(float(w @ cov @ w), 1e-12))
        return -(ret - risk_free_rate) / vol

    res = minimize(
        neg_sharpe,
        w0,
        method="SLSQP",
        bounds=bounds,
        constraints=cons,
        options={"ftol": 1e-10, "maxiter": 500},
    )
    w = np.clip(res.x if res.success else w0, min_weight, max_weight)
    return w / max(float(np.sum(w)), 1e-12)


def compute_efficient_frontier(
    mu: np.ndarray,
    cov: np.ndarray,
    *,
    risk_free_rate: float = 0.03,
    min_weight: float = 0.0,
    max_weight: float = 1.0,
    n_points: int = 24,
) -> list[dict[str, float]]:
    n = len(mu)
    w_gmv = optimize_gmv(cov, min_weight=min_weight, max_weight=max_weight)
    ret_min = float(w_gmv @ mu)

    # Rendement max atteignable sous bornes
    bounds = [(min_weight, max_weight)] * n
    cons_sum = {"type": "eq", "fun": lambda w: float(np.sum(w) - 1.0)}
    res_max = minimize(
        lambda w: -float(w @ mu),
        w_gmv,
        method="SLSQP",
        bounds=bounds,
        constraints=(cons_sum,),
        options={"ftol": 1e-9, "maxiter": 300},
    )
    ret_max = float(res_max.x @ mu) if res_max.success else float(np.max(mu))
    if ret_max <= ret_min + 1e-5:
        vol_gmv = math.sqrt(max(float(w_gmv @ cov @ w_gmv), 1e-12))
        return [
            {
                "return_pct": round(ret_min * 100.0, 2),
                "volatility_pct": round(vol_gmv * 100.0, 2),
                "sharpe": round((ret_min - risk_free_rate) / vol_gmv, 2),
            }
        ]

    targets = np.linspace(ret_min, ret_max, n_points)
    frontier: list[dict[str, float]] = []
    w_prev = w_gmv
    for tgt in targets:
        cons = (
            cons_sum,
            {"type": "ineq", "fun": lambda w, t=float(tgt): float(w @ mu - t)},
        )
        res = minimize(
            lambda w: float(w @ cov @ w),
            w_prev,
            method="SLSQP",
            bounds=bounds,
            constraints=cons,
            options={"ftol": 1e-9, "maxiter": 300},
        )
        if res.success:
            w_prev = res.x
            r_val = float(w_prev @ mu)
            v_val = math.sqrt(max(float(w_prev @ cov @ w_prev), 1e-12))
            frontier.append(
                {
                    "return_pct": round(r_val * 100.0, 2),
                    "volatility_pct": round(v_val * 100.0, 2),
                    "sharpe": round((r_val - risk_free_rate) / v_val, 2),
                }
            )
    return frontier


# ---------------------------------------------------------------------------
# 3. Modèle de Black-Litterman (1990)
# ---------------------------------------------------------------------------


def optimize_black_litterman(
    cov: np.ndarray,
    market_weights: np.ndarray,
    symbols: list[str],
    *,
    views: list[dict[str, Any]] | None = None,
    risk_aversion: float = 2.5,
    tau: float = 0.05,
    risk_free_rate: float = 0.03,
    min_weight: float = 0.0,
    max_weight: float = 1.0,
) -> dict[str, Any]:
    """Inférence bayésienne Black-Litterman + portefeuille tangent postérieur."""
    n = len(symbols)
    w_mkt = np.asarray(market_weights, dtype=float)
    w_mkt = w_mkt / max(float(np.sum(w_mkt)), 1e-12)

    # Rendements implicites d'équilibre : Π = δ Σ w_mkt + R_f
    pi_excess = risk_aversion * (cov @ w_mkt)
    pi_total = pi_excess + risk_free_rate

    sym_idx = {s.upper(): i for i, s in enumerate(symbols)}
    p_rows: list[np.ndarray] = []
    q_vals: list[float] = []
    confs: list[float] = []

    for v in views or []:
        if not isinstance(v, dict):
            continue
        kind = str(v.get("kind") or "absolute").strip().lower()
        asset_a = str(v.get("asset") or "").strip().upper()
        if asset_a not in sym_idx:
            continue
        exp_pct = _safe_float(v.get("expected_return_pct"), float("nan"))
        if not math.isfinite(exp_pct):
            continue
        conf = max(0.05, min(0.99, _safe_float(v.get("confidence"), 0.6)))
        row = np.zeros(n, dtype=float)
        if kind == "relative":
            asset_b = str(v.get("compare_asset") or "").strip().upper()
            if asset_b not in sym_idx or asset_b == asset_a:
                continue
            row[sym_idx[asset_a]] = 1.0
            row[sym_idx[asset_b]] = -1.0
            q_vals.append(exp_pct / 100.0)
        else:
            row[sym_idx[asset_a]] = 1.0
            # Convertir rendement absolu en rendement excédentaire au-dessus de R_f
            q_vals.append((exp_pct / 100.0) - risk_free_rate)
        p_rows.append(row)
        confs.append(conf)

    tau_sigma = tau * cov
    if not p_rows:
        mu_bl = pi_total
        cov_bl = cov + tau_sigma
    else:
        P = np.vstack(p_rows)
        Q = np.asarray(q_vals, dtype=float)
        # Calibration He-Litterman / Idzorek : Ω_kk = ((1 - c) / c) * (P τ Σ P^T)_kk
        p_ts_pt = P @ tau_sigma @ P.T
        omega_diag = [
            max(((1.0 - c) / c) * max(float(p_ts_pt[i, i]), 1e-6), 1e-6)
            for i, c in enumerate(confs)
        ]
        Omega = np.diag(omega_diag)
        inv_tau_sigma = np.linalg.pinv(tau_sigma)
        inv_omega = np.linalg.pinv(Omega)
        m_inv = np.linalg.pinv(inv_tau_sigma + P.T @ inv_omega @ P)
        post_excess = m_inv @ (inv_tau_sigma @ pi_excess + P.T @ inv_omega @ Q)
        mu_bl = post_excess + risk_free_rate
        cov_bl = 0.5 * ((cov + m_inv) + (cov + m_inv).T)

    w_bl = optimize_max_sharpe(
        mu_bl,
        cov_bl,
        risk_free_rate=risk_free_rate,
        min_weight=min_weight,
        max_weight=max_weight,
    )
    return {
        "weights": w_bl,
        "implied_returns_pct": [round(float(x) * 100.0, 2) for x in pi_total],
        "posterior_returns_pct": [round(float(x) * 100.0, 2) for x in mu_bl],
        "views_applied": len(p_rows),
    }


# ---------------------------------------------------------------------------
# 4. Critère de Kelly (Full & Fractionnaire)
# ---------------------------------------------------------------------------


def optimize_kelly(
    returns: np.ndarray,
    *,
    kelly_fraction: float = 0.5,
    min_weight: float = 0.0,
    max_weight: float = 1.0,
    normalize_full_invested: bool = False,
) -> tuple[np.ndarray, float]:
    """Maximise la croissance logarithmique espérée E[ln(1 + w^T r)] puis applique la fraction de Kelly."""
    n = returns.shape[1]
    w0 = np.full(n, 1.0 / n)
    bounds = [(min_weight, max_weight)] * n
    # Somme <= 1 (pas d'effet de levier)
    cons = ({"type": "ineq", "fun": lambda w: float(1.0 - np.sum(w))},)

    def neg_log_growth(w: np.ndarray) -> float:
        port_r = returns @ w
        if np.any(port_r <= -0.95):
            return 1e6
        return -float(np.mean(np.log1p(port_r)))

    res = minimize(
        neg_log_growth,
        w0,
        method="SLSQP",
        bounds=bounds,
        constraints=cons,
        options={"ftol": 1e-10, "maxiter": 500},
    )
    w_full = np.clip(res.x if res.success else w0, min_weight, max_weight)
    s_full = float(np.sum(w_full))
    if s_full > 1.0:
        w_full = w_full / s_full

    frac = max(0.1, min(1.0, float(kelly_fraction)))
    w_frac = w_full * frac
    if normalize_full_invested and float(np.sum(w_frac)) > 1e-9:
        w_frac = w_frac / float(np.sum(w_frac))
        cash_w = 0.0
    else:
        cash_w = max(0.0, 1.0 - float(np.sum(w_frac)))
    return w_frac, cash_w


# ---------------------------------------------------------------------------
# 5. Parité de Risque (Risk Parity / ERC)
# ---------------------------------------------------------------------------


def optimize_risk_parity_erc(
    cov: np.ndarray,
    *,
    min_weight: float = 0.0,
    max_weight: float = 1.0,
) -> np.ndarray:
    """Equal Risk Contribution : égalise les contributions marginales au risque de chaque actif."""
    n = cov.shape[0]
    vols = np.sqrt(np.maximum(np.diag(cov), 1e-12))
    w0 = (1.0 / vols) / np.sum(1.0 / vols)
    w0 = np.clip(w0, min_weight, max_weight)
    w0 = w0 / max(float(np.sum(w0)), 1e-12)

    eff_min = max(min_weight, 1e-5) if min_weight <= 0 else min_weight
    bounds = [(eff_min, max_weight)] * n
    cons = ({"type": "eq", "fun": lambda w: float(np.sum(w) - 1.0)},)
    target = 1.0 / n

    def erc_obj(w: np.ndarray) -> float:
        port_var = float(w @ cov @ w)
        if port_var <= 1e-14:
            return 1e6
        rc = (w * (cov @ w)) / port_var
        return float(np.sum((rc - target) ** 2)) * 1000.0

    res = minimize(
        erc_obj,
        w0,
        method="SLSQP",
        bounds=bounds,
        constraints=cons,
        options={"ftol": 1e-12, "maxiter": 600},
    )
    w = np.clip(res.x if res.success else w0, min_weight, max_weight)
    return w / max(float(np.sum(w)), 1e-12)


# ---------------------------------------------------------------------------
# 6. Hierarchical Risk Parity (HRP — Marcos López de Prado, 2016)
# ---------------------------------------------------------------------------


def _hrp_cluster_variance(cov: np.ndarray, cluster_indices: list[int]) -> float:
    sub_cov = cov[np.ix_(cluster_indices, cluster_indices)]
    diag = np.maximum(np.diag(sub_cov), 1e-12)
    ivp = (1.0 / diag) / np.sum(1.0 / diag)
    return float(ivp @ sub_cov @ ivp)


def optimize_hrp(
    cov: np.ndarray,
    *,
    linkage_method: str = "single",
) -> tuple[np.ndarray, list[int], np.ndarray]:
    """HRP complet : clustering hiérarchique -> quasi-diagonalisation -> bissection récursive (0 inversion de Σ)."""
    n = cov.shape[0]
    if n == 1:
        return np.array([1.0]), [0], np.array([[1.0]])

    vols = np.sqrt(np.maximum(np.diag(cov), 1e-12))
    corr = cov / np.outer(vols, vols)
    corr = np.clip(0.5 * (corr + corr.T), -1.0, 1.0)
    np.fill_diagonal(corr, 1.0)

    # Étape 1 : Matrice de distance d_ij = sqrt(0.5 * (1 - rho_ij)) + clustering hiérarchique
    dist = np.sqrt(np.maximum(0.0, 0.5 * (1.0 - corr)))
    np.fill_diagonal(dist, 0.0)
    condensed = squareform(dist, checks=False)
    method = linkage_method if linkage_method in ("single", "ward", "complete", "average") else "single"
    link = linkage(condensed, method=method)

    # Étape 2 : Quasi-diagonalisation (ordre des feuilles)
    sort_ix = [int(i) for i in leaves_list(link)]
    ordered_corr = corr[np.ix_(sort_ix, sort_ix)]

    # Étape 3 : Bissection récursive
    weights = np.ones(n, dtype=float)
    clusters: list[list[int]] = [sort_ix]
    while clusters:
        next_clusters: list[list[int]] = []
        for cluster in clusters:
            if len(cluster) <= 1:
                continue
            mid = len(cluster) // 2
            left = cluster[:mid]
            right = cluster[mid:]
            v_left = _hrp_cluster_variance(cov, left)
            v_right = _hrp_cluster_variance(cov, right)
            denom = v_left + v_right
            alpha = 1.0 - (v_left / denom) if denom > 1e-14 else 0.5
            weights[left] *= alpha
            weights[right] *= 1.0 - alpha
            if len(left) > 1:
                next_clusters.append(left)
            if len(right) > 1:
                next_clusters.append(right)
        clusters = next_clusters

    weights = weights / max(float(np.sum(weights)), 1e-12)
    return weights, sort_ix, ordered_corr


# ---------------------------------------------------------------------------
# Orchestrateur Portefeuille -> 6 Méthodes + Plan de Rééquilibrage
# ---------------------------------------------------------------------------


def run_portfolio_optimization(
    db_path: Path,
    user_id: str,
    *,
    portfolio_id: str | None = "all",
    lookback: str = "3y",
    risk_free_rate_pct: float = 3.0,
    use_ledoit_wolf: bool = True,
    min_weight_pct: float = 0.0,
    max_weight_pct: float = 100.0,
    kelly_fraction: float = 0.5,
    kelly_normalize: bool = False,
    bl_views: list[dict[str, Any]] | None = None,
    bl_risk_aversion: float = 2.5,
    bl_tau: float = 0.05,
    hrp_linkage: str = "single",
) -> dict[str, Any]:
    """Exécute les 6 méthodes d'optimisation sur les actifs du portefeuille ayant un historique EOD."""
    snap = compute_portfolio_snapshot(db_path, user_id, portfolio_id=portfolio_id, range_key="1y")
    holdings = snap["holdings"]

    # Agréger par symbole (si un même titre est détenu dans 2 poches différentes)
    agg: dict[str, dict[str, Any]] = {}
    for h in holdings:
        val_eur = float(h.get("value_eur") or 0.0)
        if val_eur <= 0:
            continue
        sym = str(h["symbol"]).upper()
        if sym not in agg:
            agg[sym] = {
                "symbol": sym,
                "name": str(h.get("name") or sym),
                "value_eur": val_eur,
                "dividend_yield_pct": _safe_float(h.get("dividend_yield_pct"), 0.0),
                "market_cap_eur": _safe_float(h.get("market_cap_eur"), 0.0),
            }
        else:
            agg[sym]["value_eur"] += val_eur

    days = _LOOKBACK_DAYS.get(lookback, 1105)
    cutoff = (datetime.date.today() - datetime.timedelta(days=days)).isoformat()

    series_by_sym: dict[str, dict[str, float]] = {}
    excluded: list[dict[str, str]] = []
    for sym, info in agg.items():
        bars = get_stored_eod_bars(db_path, sym, limit=1500)
        pmap: dict[str, float] = {}
        for b in bars:
            d_str = str(b.get("date") or "")[:10]
            px = _safe_float(b.get("adjusted_close") or b.get("close"), 0.0)
            if d_str >= cutoff and px > 0:
                pmap[d_str] = px
        if len(pmap) >= 30:
            series_by_sym[sym] = pmap
        else:
            excluded.append(
                {
                    "symbol": sym,
                    "name": info["name"],
                    "reason": f"Historique insuffisant ({len(pmap)} séances, minimum 30 requis).",
                }
            )

    eligible_syms = sorted(series_by_sym)
    if len(eligible_syms) < 2:
        raise ValueError(
            "Au moins 2 actifs avec ≥ 30 séances d'historique EOD sont nécessaires pour l'optimisation. "
            "Cliquez sur « Rafraîchir les cours » pour synchroniser l'historique de vos positions."
        )

    # Aligner sur les dates communes (ou union avec forward-fill si marchés US+EU décalés par jours fériés)
    all_dates = sorted({d for pmap in series_by_sym.values() for d in pmap})
    # Garder uniquement les dates où au moins 80 % des actifs ont une cotation, puis ffill propre
    first_common = max(min(series_by_sym[s]) for s in eligible_syms)
    aligned_dates = [d for d in all_dates if d >= first_common]
    if len(aligned_dates) < 30:
        raise ValueError(
            f"Chevauchement historique insuffisant ({len(aligned_dates)} séances communes, minimum 30 requis)."
        )

    n = len(eligible_syms)
    prices_mat = np.zeros((len(aligned_dates), n), dtype=float)
    for col, sym in enumerate(eligible_syms):
        pmap = series_by_sym[sym]
        last_px = pmap[min(pmap)]
        for row_i, d_str in enumerate(aligned_dates):
            if d_str in pmap:
                last_px = pmap[d_str]
            prices_mat[row_i, col] = last_px

    returns = np.diff(prices_mat, axis=0) / np.maximum(prices_mat[:-1], 1e-12)
    returns = np.clip(returns, -0.5, 1.5)

    mu = np.mean(returns, axis=0) * _TRADING_DAYS
    cov = _compute_covariance(returns, use_ledoit_wolf=use_ledoit_wolf)

    rf = float(risk_free_rate_pct) / 100.0
    min_w = max(0.0, min(0.5, float(min_weight_pct) / 100.0))
    max_w = max(1.0 / n, min(1.0, float(max_weight_pct) / 100.0))
    if min_w * n > 1.0:
        min_w = 0.0

    total_eligible_eur = sum(agg[s]["value_eur"] for s in eligible_syms)
    w_current = np.array([agg[s]["value_eur"] / total_eligible_eur for s in eligible_syms], dtype=float)
    div_yields = np.array([agg[s]["dividend_yield_pct"] for s in eligible_syms], dtype=float)

    # Poids de marché pour Black-Litterman (capitalisations si dispo, sinon poids actuels)
    mcaps = np.array([agg[s]["market_cap_eur"] for s in eligible_syms], dtype=float)
    if np.all(mcaps > 0):
        w_mkt = mcaps / np.sum(mcaps)
    else:
        w_mkt = w_current.copy()

    # Exécuter les 6 méthodes
    w_markowitz = optimize_max_sharpe(mu, cov, risk_free_rate=rf, min_weight=min_w, max_weight=max_w)
    frontier = compute_efficient_frontier(mu, cov, risk_free_rate=rf, min_weight=min_w, max_weight=max_w)
    bl_res = optimize_black_litterman(
        cov,
        w_mkt,
        eligible_syms,
        views=bl_views,
        risk_aversion=bl_risk_aversion,
        tau=bl_tau,
        risk_free_rate=rf,
        min_weight=min_w,
        max_weight=max_w,
    )
    w_kelly, kelly_cash = optimize_kelly(
        returns,
        kelly_fraction=kelly_fraction,
        min_weight=min_w,
        max_weight=max_w,
        normalize_full_invested=kelly_normalize,
    )
    w_gmv = optimize_gmv(cov, min_weight=min_w, max_weight=max_w)
    w_erc = optimize_risk_parity_erc(cov, min_weight=min_w, max_weight=max_w)
    w_hrp, hrp_order, hrp_corr = optimize_hrp(cov, linkage_method=hrp_linkage)

    def _summarize(
        method_id: str,
        label: str,
        family: str,
        description: str,
        weights: np.ndarray,
        *,
        cash_w: float = 0.0,
        extra: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        ret_ann = float(weights @ mu) + cash_w * rf
        vol_ann = math.sqrt(max(float(weights @ cov @ weights), 1e-12))
        sharpe = (ret_ann - rf) / vol_ann if vol_ann > 1e-6 else 0.0
        rc_pct = _portfolio_risk_contributions(weights, cov)
        max_dd = _portfolio_max_drawdown_pct(weights, returns)
        est_div = float(weights @ div_yields)

        rebalancing = []
        for idx, sym in enumerate(eligible_syms):
            cur_w = float(w_current[idx])
            tgt_w = float(weights[idx])
            delta_w = tgt_w - cur_w
            rebalancing.append(
                {
                    "symbol": sym,
                    "name": agg[sym]["name"],
                    "current_weight_pct": round(cur_w * 100.0, 2),
                    "target_weight_pct": round(tgt_w * 100.0, 2),
                    "delta_weight_pct": round(delta_w * 100.0, 2),
                    "delta_eur": round(delta_w * total_eligible_eur, 2),
                    "risk_contribution_pct": round(float(rc_pct[idx]), 2),
                }
            )

        out = {
            "id": method_id,
            "label": label,
            "family": family,
            "description": description,
            "expected_return_pct": round(ret_ann * 100.0, 2),
            "volatility_pct": round(vol_ann * 100.0, 2),
            "sharpe": round(sharpe, 2),
            "max_drawdown_pct": max_dd,
            "dividend_yield_pct": round(est_div, 2),
            "effective_n": _effective_n(weights),
            "cash_weight_pct": round(cash_w * 100.0, 2),
            "weights": {eligible_syms[i]: round(float(weights[i]) * 100.0, 2) for i in range(n)},
            "rebalancing": rebalancing,
        }
        if extra:
            out.update(extra)
        return out

    methods = [
        _summarize(
            "current",
            "Portefeuille Actuel",
            "reference",
            "Votre allocation actuelle telle que saisie dans vos poches.",
            w_current,
        ),
        _summarize(
            "markowitz",
            "Markowitz (Max Sharpe)",
            "return_risk",
            "Portefeuille tangent sur la frontière efficiente maximisant le ratio de Sharpe.",
            w_markowitz,
        ),
        _summarize(
            "black_litterman",
            "Black-Litterman (1990)",
            "return_risk",
            "Fusion bayésienne entre l'équilibre de marché et vos convictions personnelles.",
            bl_res["weights"],
            extra={
                "implied_returns_pct": {eligible_syms[i]: bl_res["implied_returns_pct"][i] for i in range(n)},
                "posterior_returns_pct": {eligible_syms[i]: bl_res["posterior_returns_pct"][i] for i in range(n)},
                "views_applied": bl_res["views_applied"],
            },
        ),
        _summarize(
            "kelly",
            f"Critère de Kelly ({kelly_fraction:.2f}×)",
            "return_risk",
            "Maximise le taux de croissance logarithmique composé avec fractionnement anti-drawdown.",
            w_kelly,
            cash_w=kelly_cash,
        ),
        _summarize(
            "gmv",
            "Minimum Variance Globale (GMV)",
            "risk_only",
            "Point le plus à gauche de la frontière efficiente : minimise la volatilité totale sans prédire les rendements.",
            w_gmv,
        ),
        _summarize(
            "risk_parity",
            "Parité de Risque (ERC)",
            "risk_only",
            "Égalise la contribution de chaque actif au risque total du portefeuille (1/N).",
            w_erc,
        ),
        _summarize(
            "hrp",
            "Hierarchical Risk Parity (HRP)",
            "risk_only",
            "Clustering hiérarchique + quasi-diagonalisation + bissection récursive (López de Prado, 2016) sans inversion de matrice.",
            w_hrp,
        ),
    ]

    ordered_syms = [eligible_syms[i] for i in hrp_order]
    return {
        "portfolio_id": portfolio_id or "all",
        "lookback": lookback,
        "observations": int(returns.shape[0]),
        "date_start": aligned_dates[0],
        "date_end": aligned_dates[-1],
        "total_eligible_eur": round(total_eligible_eur, 2),
        "risk_free_rate_pct": risk_free_rate_pct,
        "use_ledoit_wolf": use_ledoit_wolf,
        "assets": [
            {
                "symbol": s,
                "name": agg[s]["name"],
                "value_eur": round(agg[s]["value_eur"], 2),
                "annual_return_pct": round(float(mu[i]) * 100.0, 2),
                "annual_volatility_pct": round(math.sqrt(max(float(cov[i, i]), 0.0)) * 100.0, 2),
                "dividend_yield_pct": round(float(div_yields[i]), 2),
            }
            for i, s in enumerate(eligible_syms)
        ],
        "excluded_assets": excluded,
        "methods": methods,
        "efficient_frontier": frontier,
        "hrp_correlation": {
            "symbols": ordered_syms,
            "matrix": [[round(float(hrp_corr[r, c]), 3) for c in range(n)] for r in range(n)],
        },
    }
