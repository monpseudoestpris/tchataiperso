"""Tests mathématiques stricts pour les 6 méthodes d'optimisation de portefeuille (`finance_portfolio_optimizer.py`)."""

from __future__ import annotations

import datetime
from pathlib import Path

import numpy as np
import pytest

from app.finance_portfolio import add_portfolio_holding, create_user_portfolio
from app.finance_portfolio_optimizer import (
    _portfolio_risk_contributions,
    compute_efficient_frontier,
    optimize_black_litterman,
    optimize_gmv,
    optimize_hrp,
    optimize_kelly,
    optimize_max_sharpe,
    optimize_risk_parity_erc,
    run_portfolio_optimization,
)
from app.finance_warehouse import init_warehouse, upsert_eod_bars


def _synthetic_cov_and_mu() -> tuple[np.ndarray, np.ndarray]:
    # 3 actifs : A (défensif vol 10%, ret 6%), B (équilibré vol 18%, ret 10%), C (dynamique vol 30%, ret 14%)
    vols = np.array([0.10, 0.18, 0.30])
    corr = np.array(
        [
            [1.0, 0.25, 0.10],
            [0.25, 1.0, 0.65],
            [0.10, 0.65, 1.0],
        ]
    )
    cov = np.outer(vols, vols) * corr
    mu = np.array([0.06, 0.10, 0.14])
    return mu, cov


def test_gmv_minimizes_variance_and_markowitz_frontier() -> None:
    mu, cov = _synthetic_cov_and_mu()
    w_gmv = optimize_gmv(cov)
    w_eq = np.array([1 / 3, 1 / 3, 1 / 3])
    w_ms = optimize_max_sharpe(mu, cov, risk_free_rate=0.03)

    assert np.isclose(np.sum(w_gmv), 1.0)
    assert np.isclose(np.sum(w_ms), 1.0)
    # GMV doit avoir une variance <= tout autre portefeuille
    assert float(w_gmv @ cov @ w_gmv) <= float(w_eq @ cov @ w_eq) + 1e-8
    assert float(w_gmv @ cov @ w_gmv) <= float(w_ms @ cov @ w_ms) + 1e-8

    # Max Sharpe doit battre ou égaler le portefeuille équipondéré en Sharpe
    sh_ms = (float(w_ms @ mu) - 0.03) / np.sqrt(float(w_ms @ cov @ w_ms))
    sh_eq = (float(w_eq @ mu) - 0.03) / np.sqrt(float(w_eq @ cov @ w_eq))
    assert sh_ms >= sh_eq - 1e-4

    frontier = compute_efficient_frontier(mu, cov, risk_free_rate=0.03, n_points=12)
    assert len(frontier) >= 8
    assert frontier[0]["volatility_pct"] <= frontier[-1]["volatility_pct"] + 0.05


def test_risk_parity_erc_equalizes_risk_contributions() -> None:
    _, cov = _synthetic_cov_and_mu()
    w_erc = optimize_risk_parity_erc(cov)
    assert np.isclose(np.sum(w_erc), 1.0)
    rc = _portfolio_risk_contributions(w_erc, cov)
    # Chaque actif doit contribuer à ~33.3% du risque total (± 1%)
    for val in rc:
        assert val == pytest.approx(33.33, abs=1.0)
    # L'actif le moins volatil (A) doit avoir un poids > l'actif le plus volatil (C)
    assert w_erc[0] > w_erc[2]


def test_hrp_handles_collinear_assets_without_matrix_inversion() -> None:
    # 2 actifs quasi-colinéaires (corrélation 0.9999) + 1 actif décorrélé : Σ est quasi-singulière
    vols = np.array([0.20, 0.20, 0.15])
    corr = np.array(
        [
            [1.0, 0.9999, 0.05],
            [0.9999, 1.0, 0.05],
            [0.05, 0.05, 1.0],
        ]
    )
    cov = np.outer(vols, vols) * corr
    w_hrp, sort_ix, ordered_corr = optimize_hrp(cov, linkage_method="single")
    assert np.isclose(np.sum(w_hrp), 1.0)
    assert np.all(w_hrp > 0)
    assert len(sort_ix) == 3
    assert ordered_corr.shape == (3, 3)
    # Les 2 actifs colinéaires (0 et 1) doivent partager leur budget de risque, donc l'actif 2 décorrélé pèse plus
    assert w_hrp[2] > w_hrp[0]


def test_black_litterman_views_shift_weights_toward_bullish_asset() -> None:
    _, cov = _synthetic_cov_and_mu()
    w_mkt = np.array([0.4, 0.4, 0.2])
    syms = ["DEF.PA", "BAL.PA", "DYN.US"]

    bl_neutral = optimize_black_litterman(cov, w_mkt, syms, views=[])
    bl_bull_dyn = optimize_black_litterman(
        cov,
        w_mkt,
        syms,
        views=[{"kind": "relative", "asset": "DYN.US", "compare_asset": "DEF.PA", "expected_return_pct": 8.0, "confidence": 0.85}],
    )
    assert bl_bull_dyn["views_applied"] == 1
    assert bl_bull_dyn["weights"][2] > bl_neutral["weights"][2]


def test_kelly_half_fraction_leaves_safety_cash() -> None:
    rng = np.random.default_rng(42)
    rets = rng.normal(loc=[0.0004, 0.0006, 0.0003], scale=[0.008, 0.014, 0.010], size=(250, 3))
    w_full, cash_full = optimize_kelly(rets, kelly_fraction=1.0)
    w_half, cash_half = optimize_kelly(rets, kelly_fraction=0.5)
    assert np.allclose(w_half, w_full * 0.5, atol=1e-4)
    assert cash_half >= 0.49
    assert np.isclose(float(np.sum(w_half)) + cash_half, 1.0)


def test_end_to_end_portfolio_optimization_endpoint_logic(tmp_path: Path) -> None:
    db_path = tmp_path / "finance_warehouse.db"
    init_warehouse(db_path)

    rng = np.random.default_rng(7)
    start = datetime.date.today() - datetime.timedelta(days=180)
    dates = [(start + datetime.timedelta(days=i)).isoformat() for i in range(120)]

    for sym, drift, vol in (("AI.PA", 0.0004, 0.009), ("TTE.PA", 0.0005, 0.013), ("KO.US", 0.0003, 0.007)):
        px = 100.0
        bars = []
        for d in dates:
            px *= 1.0 + float(rng.normal(drift, vol))
            bars.append({"date": d, "close": round(px, 4), "adjusted_close": round(px, 4)})
        upsert_eod_bars(db_path, sym, bars, "eodhd")

    pea = create_user_portfolio(db_path, "u1", name="PEA", account_type="pea")
    add_portfolio_holding(db_path, "u1", pea["id"], symbol="AI.PA", name="Air Liquide", quantity=10)
    add_portfolio_holding(db_path, "u1", pea["id"], symbol="TTE.PA", name="TotalEnergies", quantity=20)
    add_portfolio_holding(db_path, "u1", pea["id"], symbol="KO.US", name="Coca-Cola", quantity=15)

    res = run_portfolio_optimization(
        db_path,
        "u1",
        portfolio_id=pea["id"],
        lookback="1y",
        kelly_fraction=0.5,
        bl_views=[{"kind": "absolute", "asset": "AI.PA", "expected_return_pct": 12.0, "confidence": 0.7}],
    )
    ids = [m["id"] for m in res["methods"]]
    assert ids == ["current", "markowitz", "black_litterman", "kelly", "gmv", "risk_parity", "hrp"]
    assert len(res["efficient_frontier"]) >= 2
    assert len(res["hrp_correlation"]["symbols"]) == 3
