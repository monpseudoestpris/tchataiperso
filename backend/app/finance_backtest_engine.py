"""Moteur d'exécution de Backtesting propulsé par VectorBT PRO (`2026.10.5`) + Sweep 2D.

Sécurité & Invariants (`ADR-0012`) :
- Force `VBT_DOTENV_PATH=/dev/null` et `NUMBA_CACHE_DIR=/tmp/clair_numba_cache` AVANT tout
  import de `vectorbtpro` afin d'interdire toute lecture implicite d'un fichier `.env`.
- Applique tous les indicateurs et fondamentaux Point-in-Time sur l'historique complet (incluant
  la fenêtre de pré-chauffage de 420 jours), puis découpe la simulation sur `[start_date, end_date]`
  pour que `SMA 200`, `Weinstein` et `IsoPressure` soient opérationnels dès le Jour 1.
- Exécute par défaut en `next_open` (signal clôture $t$ -> ordre à l'ouverture $t+1$) avec
  `call_seq="auto"`, `val_price=exec_price` et marge de frais pour éviter les rejets de cash.
"""

from __future__ import annotations

import copy
import math
import os
from pathlib import Path
from typing import Any

# Isolation obligatoire avant tout import éventuel de vectorbtpro / numba
os.environ.setdefault("VBT_DOTENV_PATH", "/dev/null")
os.environ.setdefault("NUMBA_CACHE_DIR", "/tmp/clair_numba_cache")

import numpy as np
import pandas as pd

from .finance_annual_store import get_annual_computed_rows_bulk
from .finance_backtest_ast import extract_formula_identifiers
from .finance_backtest_factors import (
    FUNDAMENTAL_PIT_FIELDS,
    BacktestMarketPanel,
    build_ohlcv_panel,
    populate_pit_fundamentals,
)
from .finance_backtest_inspect import build_strategy_inspection_payload
from .finance_backtest_portfolio import (
    build_portfolio_target_weights,
    extract_portfolio_composition,
)
from .finance_backtest_store import (
    extract_pit_filing_dates_map,
    load_bulk_eod_bars_for_backtest,
    load_bulk_fundamental_facts,
)
from .finance_backtest_strategy import (
    FUNDAMENTAL_FIELD_SET,
    normalize_strategy_config,
)

_VBT_MOD: Any = None
_VBT_CHECKED = False


def _get_vbtpro() -> Any | None:
    global _VBT_MOD, _VBT_CHECKED
    if _VBT_CHECKED:
        return _VBT_MOD
    _VBT_CHECKED = True
    os.environ["VBT_DOTENV_PATH"] = "/dev/null"
    os.environ.setdefault("NUMBA_CACHE_DIR", "/tmp/clair_numba_cache")
    Path(os.environ["NUMBA_CACHE_DIR"]).mkdir(parents=True, exist_ok=True)
    try:
        import vectorbtpro as vbt  # type: ignore[import-not-found]

        _VBT_MOD = vbt
    except ImportError:
        _VBT_MOD = None
    return _VBT_MOD


def get_backtest_engine_info() -> dict[str, Any]:
    """Retourne l'état du moteur VectorBT PRO pour l'UI et les diagnostics."""
    vbt = _get_vbtpro()
    if vbt is not None:
        return {
            "engine": "vectorbtpro",
            "label": f"VectorBT PRO {getattr(vbt, '__version__', 'actif')}",
            "version": str(getattr(vbt, "__version__", "")),
            "vbtpro_active": True,
        }
    return {
        "engine": "fallback_numpy",
        "label": "Moteur Vectorisé Autonome (NumPy/Pandas)",
        "version": "1.0",
        "vbtpro_active": False,
    }


def _field_uses_fundamental(field_name: Any, custom_formulas: dict[str, str] | None = None) -> bool:
    if not isinstance(field_name, str) or not field_name:
        return False
    if field_name in FUNDAMENTAL_FIELD_SET:
        return True
    formula: str | None = None
    if field_name.startswith("formula:"):
        formula = field_name[8:]
    elif field_name.startswith("custom:") and custom_formulas:
        formula = custom_formulas.get(field_name[7:])
    if formula:
        return bool(extract_formula_identifiers(formula) & FUNDAMENTAL_FIELD_SET)
    return False


def _strategy_needs_fundamentals(
    cfg: dict[str, Any],
    custom_formulas: dict[str, str] | None = None,
) -> bool:
    if cfg["mode"] in {"fundamental", "hybrid"}:
        return True
    if _field_uses_fundamental(cfg.get("ranking_field"), custom_formulas):
        return True
    for r in [*cfg.get("entry_rules", []), *cfg.get("exit_rules", [])]:
        if _field_uses_fundamental(r.get("left"), custom_formulas) or _field_uses_fundamental(
            r.get("right_field"), custom_formulas
        ):
            return True
    return False


def _safe_float(val: Any, digits: int = 2) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    return round(f, digits) if math.isfinite(f) else None


def _compute_analytics_from_equity(
    equity_s: pd.Series,
    bench_equity_s: pd.Series,
    trades_list: list[dict[str, Any]],
    *,
    initial_capital: float,
    total_fees: float,
    exposure_pct_avg: float,
    turnover_annual_pct: float,
) -> dict[str, Any]:
    """Calcule l'ensemble homogène de KPIs, courbes, drawdown et rendements mensuels."""
    eq = equity_s.dropna()
    if len(eq) < 2:
        raise ValueError("Série d'équité trop courte pour calculer les métriques.")

    start_val = float(initial_capital)
    end_val = float(eq.iloc[-1])
    total_ret_pct = ((end_val / start_val) - 1.0) * 100.0

    days_span = max(1.0, float((eq.index[-1] - eq.index[0]).days))
    years = days_span / 365.25
    cagr_pct = (((end_val / start_val) ** (1.0 / years)) - 1.0) * 100.0 if (years >= 0.1 and end_val > 0) else total_ret_pct

    daily_ret = eq.pct_change().dropna()
    vol_ann_pct = float(daily_ret.std(ddof=1) * math.sqrt(252.0) * 100.0) if len(daily_ret) > 2 else 0.0
    mean_ann = float(daily_ret.mean() * 252.0)
    std_ann = float(daily_ret.std(ddof=1) * math.sqrt(252.0)) if len(daily_ret) > 2 else 0.0
    sharpe = (mean_ann / std_ann) if std_ann > 1e-9 else 0.0

    downside = daily_ret[daily_ret < 0]
    down_std = float(math.sqrt((downside**2).mean()) * math.sqrt(252.0)) if len(downside) > 0 else 0.0
    sortino = (mean_ann / down_std) if down_std > 1e-9 else 0.0

    running_max = eq.cummax()
    dd_series = ((eq / running_max) - 1.0) * 100.0
    max_dd_pct = abs(float(dd_series.min()))
    calmar = (cagr_pct / max_dd_pct) if max_dd_pct > 0.01 else 0.0

    # Durée maximale sous l'eau (en jours calendaires)
    underwater = eq < (running_max * 0.999999)
    max_dd_days = 0
    uw_start: pd.Timestamp | None = None
    for ts, is_uw in underwater.items():
        if is_uw:
            if uw_start is None:
                uw_start = ts  # type: ignore[assignment]
            max_dd_days = max(max_dd_days, int((ts - uw_start).days))  # type: ignore[operator]
        else:
            uw_start = None

    # Benchmark KPIs + Beta / Alpha
    b_eq = bench_equity_s.reindex(eq.index).ffill().bfill()
    bench_total_ret_pct = (((float(b_eq.iloc[-1]) / float(b_eq.iloc[0])) - 1.0) * 100.0) if len(b_eq) >= 2 and float(b_eq.iloc[0]) > 0 else 0.0
    bench_cagr_pct = (
        (((float(b_eq.iloc[-1]) / float(b_eq.iloc[0])) ** (1.0 / years)) - 1.0) * 100.0
        if (years >= 0.1 and float(b_eq.iloc[0]) > 0 and float(b_eq.iloc[-1]) > 0)
        else bench_total_ret_pct
    )
    b_ret = b_eq.pct_change().dropna()
    aligned = pd.concat([daily_ret.rename("s"), b_ret.rename("b")], axis=1).dropna()
    beta = 0.0
    alpha_pct = 0.0
    if len(aligned) > 10 and float(aligned["b"].var()) > 1e-12:
        cov = float(aligned["s"].cov(aligned["b"]))
        var_b = float(aligned["b"].var())
        beta = cov / var_b
        alpha_pct = cagr_pct - (beta * bench_cagr_pct)

    # Statistiques de trades
    closed_trades = [t for t in trades_list if t.get("status") == "Closed" and t.get("return_pct") is not None]
    wins = [float(t["return_pct"]) for t in closed_trades if float(t["return_pct"]) > 0]
    losses = [float(t["return_pct"]) for t in closed_trades if float(t["return_pct"]) <= 0]
    gross_win = sum(float(t["pnl"]) for t in closed_trades if float(t.get("pnl") or 0) > 0)
    gross_loss = abs(sum(float(t["pnl"]) for t in closed_trades if float(t.get("pnl") or 0) < 0))
    win_rate = (len(wins) / len(closed_trades) * 100.0) if closed_trades else 0.0
    profit_factor = (gross_win / gross_loss) if gross_loss > 1e-6 else (99.0 if gross_win > 0 else 0.0)
    avg_win = (sum(wins) / len(wins)) if wins else 0.0
    avg_loss = (sum(losses) / len(losses)) if losses else 0.0
    expectancy_pct = ((win_rate / 100.0) * avg_win) + ((1.0 - win_rate / 100.0) * avg_loss) if closed_trades else 0.0

    # Matrice mensuelle & annuelle
    monthly_eq = eq.resample("ME").last().dropna()
    monthly_table: list[dict[str, Any]] = []
    if len(monthly_eq) >= 1:
        prev_vals = monthly_eq.shift(1)
        prev_vals.iloc[0] = start_val
        m_rets = ((monthly_eq / prev_vals) - 1.0) * 100.0
        by_year: dict[int, dict[int, float]] = {}
        for ts, val in m_rets.items():
            by_year.setdefault(ts.year, {})[ts.month] = round(float(val), 2)

        b_me = b_eq.resample("ME").last().dropna()
        b_prev = b_me.shift(1)
        if len(b_prev) >= 1:
            b_prev.iloc[0] = float(b_eq.iloc[0])
        b_y_rets: dict[int, float] = {}
        for yr in sorted(by_year.keys()):
            yr_slice = eq[eq.index.year == yr]
            prev_yr = eq[eq.index.year < yr]
            base_v = float(prev_yr.iloc[-1]) if len(prev_yr) > 0 else start_val
            yr_ret = (((float(yr_slice.iloc[-1]) / base_v) - 1.0) * 100.0) if len(yr_slice) > 0 and base_v > 0 else 0.0

            b_yr_slice = b_eq[b_eq.index.year == yr]
            b_prev_yr = b_eq[b_eq.index.year < yr]
            b_base = float(b_prev_yr.iloc[-1]) if len(b_prev_yr) > 0 else float(b_eq.iloc[0])
            b_y_rets[yr] = (((float(b_yr_slice.iloc[-1]) / b_base) - 1.0) * 100.0) if len(b_yr_slice) > 0 and b_base > 0 else 0.0

            monthly_table.append(
                {
                    "year": yr,
                    "months": {str(m): by_year[yr].get(m) for m in range(1, 13)},
                    "year_return_pct": round(yr_ret, 2),
                    "benchmark_return_pct": round(b_y_rets[yr], 2),
                }
            )

    # Conserver toutes les séances jusqu'à 10 000 barres (~40 ans) et garantir la présence
    # systématique de chaque date d'entrée/sortie de trade pour un marquage 100 % fidèle sur le graphique.
    step = max(1, len(eq) // 10_000)
    sampled_set = set(range(0, len(eq), step))
    sampled_set.add(len(eq) - 1)
    if step > 1 and trades_list:
        date_to_pos = {ts.strftime("%Y-%m-%d"): idx_pos for idx_pos, ts in enumerate(eq.index)}
        for tr in trades_list:
            ent_d = tr.get("entry_date")
            ext_d = tr.get("exit_date")
            if ent_d in date_to_pos:
                sampled_set.add(date_to_pos[ent_d])
            if ext_d in date_to_pos:
                sampled_set.add(date_to_pos[ext_d])
    sampled_idx = sorted(sampled_set)

    curve = [
        {
            "date": eq.index[i].strftime("%Y-%m-%d"),
            "equity": round(float(eq.iloc[i]), 2),
            "benchmark": round(float(b_eq.iloc[i]), 2),
            "drawdown_pct": round(float(dd_series.iloc[i]), 2),
        }
        for i in sampled_idx
    ]

    summary = {
        "initial_capital": round(start_val, 2),
        "final_equity": round(end_val, 2),
        "total_return_pct": round(total_ret_pct, 2),
        "cagr_pct": round(cagr_pct, 2),
        "benchmark_return_pct": round(bench_total_ret_pct, 2),
        "benchmark_cagr_pct": round(bench_cagr_pct, 2),
        "alpha_pct": round(alpha_pct, 2),
        "beta": round(beta, 2),
        "volatility_pct": round(vol_ann_pct, 2),
        "sharpe_ratio": round(sharpe, 2),
        "sortino_ratio": round(sortino, 2),
        "calmar_ratio": round(calmar, 2),
        "max_drawdown_pct": round(max_dd_pct, 2),
        "max_drawdown_days": int(max_dd_days),
        "total_trades": len(closed_trades),
        "open_positions": sum(1 for t in trades_list if t.get("status") != "Closed"),
        "win_rate_pct": round(win_rate, 2),
        "profit_factor": round(min(profit_factor, 99.99), 2),
        "avg_win_pct": round(avg_win, 2),
        "avg_loss_pct": round(avg_loss, 2),
        "expectancy_pct": round(expectancy_pct, 2),
        "exposure_pct": round(exposure_pct_avg, 1),
        "turnover_annual_pct": round(turnover_annual_pct, 1),
        "total_fees": round(total_fees, 2),
        "years_tested": round(years, 2),
    }
    return {
        "summary": summary,
        "equity_curve": curve,
        "monthly_returns": monthly_table,
        "sampled_idx": sampled_idx,
    }


def _extract_vbtpro_trades(pf: Any, meta_by_symbol: dict[str, dict[str, str]]) -> list[dict[str, Any]]:
    """Convertit `pf.positions.records_readable` (positions complètes Achat -> Clôture) en liste JSON typée."""
    try:
        rec = pf.positions.records_readable
    except Exception:
        try:
            rec = pf.trades.records_readable
        except Exception:
            return []
    if rec is None or len(rec) == 0:
        return []
    out: list[dict[str, Any]] = []
    tail_df = rec.tail(500)
    for _, row in tail_df.iterrows():
        sym = str(row.get("Column") or "")
        ent_idx = row.get("Entry Index")
        ext_idx = row.get("Exit Index")
        ent_str = ent_idx.strftime("%Y-%m-%d") if hasattr(ent_idx, "strftime") else str(ent_idx)[:10]
        ext_str = ext_idx.strftime("%Y-%m-%d") if hasattr(ext_idx, "strftime") else str(ext_idx)[:10]
        status = str(row.get("Status") or "Closed")
        ret_raw = _safe_float(row.get("Return"), 6)
        out.append(
            {
                "symbol": sym,
                "name": (meta_by_symbol.get(sym) or {}).get("name", sym),
                "entry_date": ent_str,
                "exit_date": ext_str if status == "Closed" else None,
                "entry_price": _safe_float(row.get("Avg Entry Price"), 4),
                "exit_price": _safe_float(row.get("Avg Exit Price"), 4),
                "size": _safe_float(row.get("Size"), 4),
                "pnl": _safe_float(row.get("PnL"), 2),
                "return_pct": round(ret_raw * 100.0, 2) if ret_raw is not None else None,
                "fees": round((_safe_float(row.get("Entry Fees"), 2) or 0.0) + (_safe_float(row.get("Exit Fees"), 2) or 0.0), 2),
                "status": status,
            }
        )
    out.reverse()
    return out


def _execute_on_panel(
    panel: BacktestMarketPanel,
    strategy_cfg: dict[str, Any],
    *,
    start_date: str | None,
    end_date: str | None,
    initial_capital: float,
    fees_bps: float,
    slippage_bps: float,
    execution_timing: str,
    inspect_symbol: str | None = None,
    custom_names: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Exécute une configuration normalisée sur un `BacktestMarketPanel` déjà pré-chargé."""
    cfg = normalize_strategy_config(strategy_cfg)
    dates = panel.dates

    sim_mask = np.ones(len(dates), dtype=bool)
    if start_date:
        sim_mask &= dates >= pd.Timestamp(start_date[:10])
    if end_date:
        sim_mask &= dates <= pd.Timestamp(end_date[:10])
    if int(sim_mask.sum()) < 5:
        raise ValueError("La plage de dates sélectionnée contient moins de 5 séances cotées en base.")

    fees_rate = max(0.0, float(fees_bps)) / 10_000.0
    slip_rate = max(0.0, float(slippage_bps)) / 10_000.0
    next_open = execution_timing != "same_close"

    sim_dates = dates[sim_mask]
    close_sim = panel.close_df.loc[sim_mask]
    open_sim = panel.open_df.loc[sim_mask]
    high_sim = panel.high_df.loc[sim_mask]
    low_sim = panel.low_df.loc[sim_mask]

    # Série de référence Benchmark (indice fourni, sinon équipondéré Buy & Hold de l'univers)
    if panel.benchmark_close is not None and panel.benchmark_close.loc[sim_mask].dropna().shape[0] >= 2:
        b_raw = panel.benchmark_close.loc[sim_mask].ffill().bfill()
        bench_equity = (b_raw / float(b_raw.iloc[0])) * initial_capital
    else:
        eq_ret = close_sim.pct_change().mean(axis=1).fillna(0.0)
        bench_equity = (1.0 + eq_ret).cumprod() * initial_capital
        bench_equity.iloc[0] = initial_capital

    vbt = _get_vbtpro()
    weights_full, rebalance_log = build_portfolio_target_weights(panel, cfg, sim_mask)
    if next_open:
        # Décision prise sur clôture t -> ordres cibles exécutés à l'ouverture t+1 (zéro look-ahead !)
        weights_exec = weights_full.shift(1).loc[sim_mask]
        exec_price = open_sim
    else:
        weights_exec = weights_full.loc[sim_mask]
        exec_price = close_sim

    # Marge de frais pour que la somme des poids <= 1 / (1 + fees + slip) ne rejette jamais le dernier achat
    fee_headroom = 1.0 / (1.0 + fees_rate + slip_rate + 5e-4)
    weights_scaled = weights_exec * fee_headroom

    if vbt is not None:
        pf = vbt.Portfolio.from_orders(
            close=close_sim,
            open=open_sim,
            high=high_sim,
            low=low_sim,
            size=weights_scaled,
            size_type="targetpercent",
            price=exec_price,
            val_price=exec_price,
            init_cash=initial_capital,
            fees=fees_rate,
            slippage=slip_rate,
            cash_sharing=True,
            group_by=True,
            call_seq="auto",
            freq="1D",
        )
        equity_s = pf.value
        cash_s = pf.cash
        raw_assets = pf.assets
        assets_df = (
            raw_assets.to_frame(panel.symbols[0])
            if isinstance(raw_assets, pd.Series)
            else raw_assets
        )
        exposure_avg = float(((equity_s - cash_s) / equity_s.replace(0, np.nan)).clip(0, 1).mean() * 100.0)
        trades_list = _extract_vbtpro_trades(pf, panel.meta_by_symbol)
        try:
            orders_rec = pf.orders.records_readable
            total_fees = float(orders_rec["Fees"].sum()) if len(orders_rec) > 0 else 0.0
            traded_val = float((orders_rec["Size"] * orders_rec["Price"]).sum()) if len(orders_rec) > 0 else 0.0
        except Exception:
            total_fees = sum(float(t.get("fees") or 0.0) for t in trades_list)
            traded_val = 0.0
        years = max(0.1, float((sim_dates[-1] - sim_dates[0]).days) / 365.25)
        turnover_ann = ((traded_val / 2.0) / max(1.0, float(equity_s.mean())) / years) * 100.0
        engine_used = f"vectorbtpro-{getattr(vbt, '__version__', '')}"
    else:
        equity_s, cash_s, assets_df, trades_list, total_fees, exposure_avg, turnover_ann = _fallback_target_weights_sim(
            close_sim, exec_price, weights_scaled,
            initial_capital=initial_capital, fees_rate=fees_rate, slip_rate=slip_rate,
        )
        engine_used = "fallback_numpy"

    analytics = _compute_analytics_from_equity(
        equity_s,
        bench_equity,
        trades_list,
        initial_capital=initial_capital,
        total_fees=total_fees,
        exposure_pct_avg=exposure_avg,
        turnover_annual_pct=turnover_ann,
    )
    composition = extract_portfolio_composition(
        sim_dates=sim_dates,
        symbols=panel.symbols,
        meta_by_symbol=panel.meta_by_symbol,
        assets_df=assets_df,
        close_sim=close_sim,
        exec_sim=exec_price,
        equity_s=equity_s,
        cash_s=cash_s,
        sampled_idx=analytics["sampled_idx"],
        equity_curve=analytics["equity_curve"],
    )
    curve_dates = [pt["date"] for pt in analytics["equity_curve"]]
    inspection = build_strategy_inspection_payload(
        panel,
        cfg,
        curve_dates=curve_dates,
        trades_list=trades_list,
        target_symbol=inspect_symbol,
        custom_names=custom_names,
    )
    return {
        "engine_used": engine_used,
        "mode": cfg["mode"],
        "rebalance_freq": cfg["rebalance_freq"],
        "start_date": sim_dates[0].strftime("%Y-%m-%d"),
        "end_date": sim_dates[-1].strftime("%Y-%m-%d"),
        "bars_tested": len(sim_dates),
        "symbols_tested": panel.symbols,
        "symbols_count": len(panel.symbols),
        "execution_timing": "next_open" if next_open else "same_close",
        "fees_bps": round(float(fees_bps), 2),
        "slippage_bps": round(float(slippage_bps), 2),
        "summary": analytics["summary"],
        "equity_curve": analytics["equity_curve"],
        "monthly_returns": analytics["monthly_returns"],
        "trades": trades_list,
        "rebalance_log": rebalance_log,
        "composition": composition,
        "inspection": inspection,
        "normalized_config": cfg,
    }


def _fallback_target_weights_sim(
    close_df: pd.DataFrame,
    exec_df: pd.DataFrame,
    weights_df: pd.DataFrame,
    *,
    initial_capital: float,
    fees_rate: float,
    slip_rate: float,
) -> tuple[pd.Series, pd.Series, pd.DataFrame, list[dict[str, Any]], float, float, float]:
    dates = close_df.index
    n_t, n_s = close_df.shape
    cash = float(initial_capital)
    shares = np.zeros(n_s, dtype=np.float64)
    shares_hist = np.zeros((n_t, n_s), dtype=np.float64)
    eq_arr = np.zeros(n_t, dtype=np.float64)
    cash_arr = np.zeros(n_t, dtype=np.float64)
    exp_arr = np.zeros(n_t, dtype=np.float64)
    total_fees = 0.0
    c_np, x_np, w_np = close_df.to_numpy(), exec_df.to_numpy(), weights_df.to_numpy()
    cost_rate = fees_rate + slip_rate

    for t in range(n_t):
        row_w = w_np[t]
        if np.any(~np.isnan(row_w)):
            port_val = cash + float(np.nansum(shares * x_np[t]))
            for j in range(n_s):
                if not math.isnan(row_w[j]) and math.isfinite(x_np[t, j]) and x_np[t, j] > 0:
                    target_val = port_val * float(row_w[j])
                    curr_val = shares[j] * x_np[t, j]
                    diff = target_val - curr_val
                    if abs(diff) > 1.0:
                        fee = abs(diff) * cost_rate
                        shares[j] = max(0.0, target_val / x_np[t, j])
                        cash -= diff + fee
                        total_fees += fee
        shares_hist[t] = shares
        inv_val = float(np.nansum(shares * c_np[t]))
        eq_arr[t] = cash + inv_val
        cash_arr[t] = cash
        exp_arr[t] = (inv_val / eq_arr[t] * 100.0) if eq_arr[t] > 0 else 0.0
    return (
        pd.Series(eq_arr, index=dates),
        pd.Series(cash_arr, index=dates),
        pd.DataFrame(shares_hist, index=dates, columns=close_df.columns),
        [],
        total_fees,
        float(exp_arr.mean()),
        0.0,
    )


def build_panel_from_warehouse(
    db_path: Path,
    *,
    symbols: list[str],
    strategy_cfg: dict[str, Any],
    start_date: str | None = None,
    end_date: str | None = None,
    benchmark_symbol: str | None = None,
    use_adjusted_prices: bool = True,
    convert_to_eur: bool = False,
    annual_lag_days: int = 90,
    quarterly_lag_days: int = 45,
    custom_formulas: dict[str, str] | None = None,
) -> BacktestMarketPanel:
    """Charge l'historique EOD + fondamentaux PIT depuis `finance_warehouse.db` et construit le panneau."""
    all_to_load = list(symbols)
    bench_canon = benchmark_symbol.strip().upper() if benchmark_symbol and benchmark_symbol.strip() else None
    if bench_canon and bench_canon not in all_to_load:
        all_to_load.append(bench_canon)

    bars_map, meta_map = load_bulk_eod_bars_for_backtest(
        db_path,
        all_to_load,
        start_date=start_date,
        end_date=end_date,
    )
    bench_bars = bars_map.get(bench_canon) if bench_canon else None
    strat_bars = {s: bars_map.get(s, []) for s in symbols}

    panel = build_ohlcv_panel(
        strat_bars,
        meta_map,
        use_adjusted_prices=use_adjusted_prices,
        convert_to_eur=convert_to_eur,
        benchmark_bars=bench_bars,
    )
    if custom_formulas:
        panel.custom_formulas.update(custom_formulas)

    norm_cfg = normalize_strategy_config(strategy_cfg)
    if _strategy_needs_fundamentals(norm_cfg, panel.custom_formulas):
        facts = load_bulk_fundamental_facts(db_path, panel.symbols)
        filings = extract_pit_filing_dates_map(db_path, panel.symbols)
        annual_computed = get_annual_computed_rows_bulk(db_path, panel.symbols)
        populate_pit_fundamentals(
            panel,
            facts,
            filings,
            annual_lag_days=annual_lag_days,
            quarterly_lag_days=quarterly_lag_days,
            annual_computed_by_symbol=annual_computed,
        )
    return panel


def run_backtest_from_warehouse(
    db_path: Path,
    *,
    symbols: list[str],
    strategy_cfg: dict[str, Any],
    start_date: str | None = None,
    end_date: str | None = None,
    benchmark_symbol: str | None = None,
    initial_capital: float = 10_000.0,
    fees_bps: float = 10.0,
    slippage_bps: float = 5.0,
    execution_timing: str = "next_open",
    use_adjusted_prices: bool = True,
    convert_to_eur: bool = False,
    annual_lag_days: int = 90,
    quarterly_lag_days: int = 45,
    custom_formulas: dict[str, str] | None = None,
    custom_names: dict[str, str] | None = None,
    inspect_symbol: str | None = None,
) -> dict[str, Any]:
    """Point d'entrée complet : charge l'entrepôt local et exécute la simulation."""
    panel = build_panel_from_warehouse(
        db_path,
        symbols=symbols,
        strategy_cfg=strategy_cfg,
        start_date=start_date,
        end_date=end_date,
        benchmark_symbol=benchmark_symbol,
        use_adjusted_prices=use_adjusted_prices,
        convert_to_eur=convert_to_eur,
        annual_lag_days=annual_lag_days,
        quarterly_lag_days=quarterly_lag_days,
        custom_formulas=custom_formulas,
    )
    return _execute_on_panel(
        panel,
        strategy_cfg,
        start_date=start_date,
        end_date=end_date,
        initial_capital=initial_capital,
        fees_bps=fees_bps,
        slippage_bps=slippage_bps,
        execution_timing=execution_timing,
        inspect_symbol=inspect_symbol,
        custom_names=custom_names,
    )


def _apply_sweep_param(cfg: dict[str, Any], param_key: str, val: float) -> None:
    """Injecte une valeur numérique de grille dans une copie de `strategy_cfg`."""
    if param_key == "top_n":
        cfg["top_n"] = max(1, int(round(val)))
        cfg["keep_top_n"] = max(cfg["top_n"], int(cfg.get("keep_top_n") or cfg["top_n"]))
    elif param_key == "stop_loss_pct":
        cfg.setdefault("risk", {})["stop_loss_pct"] = float(val)
    elif param_key == "trailing_stop_pct":
        cfg.setdefault("risk", {})["trailing_stop_pct"] = float(val)
    elif param_key == "take_profit_pct":
        cfg.setdefault("risk", {})["take_profit_pct"] = float(val)
    elif param_key == "fast_sma":
        per = max(2, int(round(val)))
        if cfg.get("entry_rules"):
            cfg["entry_rules"][0]["left"] = f"sma_{per}"
        if cfg.get("exit_rules"):
            cfg["exit_rules"][0]["left"] = f"sma_{per}"
    elif param_key == "slow_sma":
        per = max(5, int(round(val)))
        if cfg.get("entry_rules"):
            cfg["entry_rules"][0]["right_field"] = f"sma_{per}"
        if cfg.get("exit_rules"):
            cfg["exit_rules"][0]["right_field"] = f"sma_{per}"
    elif param_key == "entry_threshold" and cfg.get("entry_rules"):
        cfg["entry_rules"][0]["value"] = float(val)
    elif param_key == "exit_threshold" and cfg.get("exit_rules"):
        cfg["exit_rules"][0]["value"] = float(val)
    elif param_key == "fundamental_min" and cfg.get("fundamental_rules"):
        cfg["fundamental_rules"][0]["value"] = float(val)


def run_backtest_sweep_2d(
    db_path: Path,
    *,
    symbols: list[str],
    strategy_cfg: dict[str, Any],
    param_x: str,
    values_x: list[float],
    param_y: str,
    values_y: list[float],
    start_date: str | None = None,
    end_date: str | None = None,
    benchmark_symbol: str | None = None,
    initial_capital: float = 10_000.0,
    fees_bps: float = 10.0,
    slippage_bps: float = 5.0,
    execution_timing: str = "next_open",
    custom_formulas: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Évalue une grille 2D `param_x × param_y` en réutilisant le même `BacktestMarketPanel` pré-calculé."""
    vx = [float(x) for x in values_x[:10]]
    vy = [float(y) for y in values_y[:10]]
    if not vx or not vy:
        raise ValueError("Les deux axes de la grille 2D doivent contenir au moins une valeur.")
    if param_x == param_y:
        raise ValueError("Veuillez sélectionner deux paramètres distincts pour les axes X et Y.")

    panel = build_panel_from_warehouse(
        db_path,
        symbols=symbols,
        strategy_cfg=strategy_cfg,
        start_date=start_date,
        end_date=end_date,
        benchmark_symbol=benchmark_symbol,
        custom_formulas=custom_formulas,
    )

    cells: list[dict[str, Any]] = []
    best_cell: dict[str, Any] | None = None

    for y_val in vy:
        for x_val in vx:
            mut_cfg = copy.deepcopy(strategy_cfg)
            _apply_sweep_param(mut_cfg, param_x, x_val)
            _apply_sweep_param(mut_cfg, param_y, y_val)
            res = _execute_on_panel(
                panel,
                mut_cfg,
                start_date=start_date,
                end_date=end_date,
                initial_capital=initial_capital,
                fees_bps=fees_bps,
                slippage_bps=slippage_bps,
                execution_timing=execution_timing,
            )
            s = res["summary"]
            cell = {
                "x": x_val,
                "y": y_val,
                "sharpe_ratio": s["sharpe_ratio"],
                "cagr_pct": s["cagr_pct"],
                "total_return_pct": s["total_return_pct"],
                "max_drawdown_pct": s["max_drawdown_pct"],
                "calmar_ratio": s["calmar_ratio"],
                "total_trades": s["total_trades"],
            }
            cells.append(cell)
            if best_cell is None or cell["sharpe_ratio"] > best_cell["sharpe_ratio"]:
                best_cell = cell

    return {
        "engine_used": get_backtest_engine_info()["engine"],
        "param_x": param_x,
        "values_x": vx,
        "param_y": param_y,
        "values_y": vy,
        "cells": cells,
        "best_cell": best_cell,
    }
