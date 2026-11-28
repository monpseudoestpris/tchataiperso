"""Allocation de portefeuille multi-modes (`Max actions` / `Toutes les éligibles`,
`Slots fixes 1/Max + Cash` vs `Pleinement investi plafonné`) et extraction de la
composition exacte du portefeuille à chaque date du backtest.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd

from .finance_backtest_factors import BacktestMarketPanel
from .finance_backtest_strategy import (
    FUNDAMENTAL_FIELD_SET,
    combine_rule_masks,
    compute_rebalance_dates_mask,
)


def compute_regime_exposure_series(
    panel: BacktestMarketPanel,
    regime_cfg: dict[str, Any],
) -> pd.Series:
    """Calcule le multiplicateur d'exposition `[0.0 .. 1.0]` selon le régime du benchmark."""
    if not regime_cfg.get("enabled"):
        return pd.Series(1.0, index=panel.dates, dtype=np.float64)
    bench = panel.benchmark_close
    if bench is None or bench.dropna().empty:
        bench = panel.close_df.mean(axis=1)
    sma_p = int(regime_cfg.get("sma_period") or 200)
    bear_exp = float(regime_cfg.get("bear_exposure_pct") or 0.0) / 100.0
    bench_sma = bench.rolling(sma_p, min_periods=max(20, sma_p // 2)).mean()
    bull = (bench >= bench_sma) | bench_sma.isna()
    return pd.Series(np.where(bull, 1.0, bear_exp), index=panel.dates, dtype=np.float64)


def build_portfolio_target_weights(
    panel: BacktestMarketPanel,
    cfg: dict[str, Any],
    sim_mask: np.ndarray,
) -> tuple[pd.DataFrame, list[dict[str, Any]]]:
    """Construit la matrice clairsemée `target_weights` (`NaN` = conserver, `0..1` = ajuster)
    pour les 3 modes (`technical`, `fundamental`, `hybrid`) en respectant :
    - `max_positions_mode` : `'capped'` (`top_n`) ou `'all_eligible'`
    - `allocation_mode` : `'fixed_slots'` (`1 / Max`, reste en Cash) ou `'redistribute'` (`1 / K` plafonné)
    - priorité de maintien aux positions déjà ouvertes tant qu'elles restent valides
    - tri déterministe des nouvelles candidates par `ranking_field` (`ranking_asc`).
    """
    dates = panel.dates
    syms = panel.symbols
    n_dates, n_syms = len(dates), len(syms)
    sim_indices = np.flatnonzero(sim_mask)
    if len(sim_indices) == 0 or n_syms == 0:
        return pd.DataFrame(np.nan, index=dates, columns=syms), []

    mode = cfg["mode"]
    is_tech_only = mode == "technical"
    is_hybrid = mode == "hybrid"
    has_tech_entry = is_tech_only or is_hybrid
    has_exit_rules = bool(has_tech_entry and cfg["exit_rules"])

    reb_sub = compute_rebalance_dates_mask(dates[sim_mask], cfg["rebalance_freq"])
    reb_full = np.zeros(n_dates, dtype=bool)
    reb_full[sim_indices] = reb_sub
    eval_decision_mask = compute_rebalance_dates_mask(dates, cfg["rebalance_freq"])
    eval_decision_mask[sim_indices] = reb_sub

    fund_mask_df = (
        combine_rule_masks(
            panel,
            cfg["fundamental_rules"],
            "all",
            default_when_empty=True,
            decision_mask=eval_decision_mask,
        )
        if not is_tech_only
        else pd.DataFrame(True, index=dates, columns=syms, dtype=bool)
    )
    tech_entry_df = (
        combine_rule_masks(
            panel,
            cfg["entry_rules"],
            cfg["entry_logic"],
            default_when_empty=not is_tech_only,
            decision_mask=eval_decision_mask,
        )
        if has_tech_entry
        else pd.DataFrame(True, index=dates, columns=syms, dtype=bool)
    )
    tech_exit_df = (
        combine_rule_masks(
            panel,
            cfg["exit_rules"],
            cfg["exit_logic"],
            default_when_empty=False,
            decision_mask=eval_decision_mask,
        )
        if has_exit_rules
        else pd.DataFrame(False, index=dates, columns=syms, dtype=bool)
    )

    rank_key = cfg["ranking_field"]
    try:
        rank_df = panel.get_feature(rank_key)
    except Exception:
        rank_df = panel.close_df
    vol_df = panel.get_feature("vol_63d_pct") if cfg["weighting"] == "inv_volatility" else None
    regime_s = compute_regime_exposure_series(panel, cfg["market_regime"])

    max_pos_mode = cfg.get("max_positions_mode", "capped")
    alloc_mode = cfg.get("allocation_mode", "fixed_slots")
    all_eligible = max_pos_mode == "all_eligible"
    top_n = n_syms if all_eligible else max(1, int(cfg["top_n"]))
    keep_top_n = n_syms if all_eligible else max(top_n, int(cfg.get("keep_top_n") or top_n))
    effective_slots = max(1, n_syms if all_eligible else min(top_n, n_syms))

    asc = bool(cfg["ranking_asc"])
    raw_max_pos_pct = cfg["risk"].get("max_position_pct")
    if raw_max_pos_pct is not None:
        max_pos_cap = min(1.0, max(0.01, float(raw_max_pos_pct) / 100.0))
    else:
        max_pos_cap = 1.0

    sl_pct = float(cfg["risk"].get("stop_loss_pct") or 0.0) / 100.0
    tsl_pct = float(cfg["risk"].get("trailing_stop_pct") or 0.0) / 100.0
    tp_pct = float(cfg["risk"].get("take_profit_pct") or 0.0) / 100.0
    require_finite_rank = (not is_tech_only) and (rank_key in FUNDAMENTAL_FIELD_SET) and not cfg["fundamental_rules"]

    close_np = panel.close_df.to_numpy(dtype=np.float64)
    high_np = panel.high_df.to_numpy(dtype=np.float64)
    low_np = panel.low_df.to_numpy(dtype=np.float64)
    fund_np = fund_mask_df.to_numpy(dtype=bool)
    tent_np = tech_entry_df.to_numpy(dtype=bool)
    texit_np = tech_exit_df.to_numpy(dtype=bool)
    rank_np = rank_df.to_numpy(dtype=np.float64)
    trad_np = panel.tradable_df.to_numpy(dtype=bool)
    vol_np = vol_df.to_numpy(dtype=np.float64) if vol_df is not None else None
    reg_np = regime_s.to_numpy(dtype=np.float64)

    weights_mat = np.full((n_dates, n_syms), np.nan, dtype=np.float64)
    rebalance_log: list[dict[str, Any]] = []

    held: set[int] = set()
    last_target_w = np.zeros(n_syms, dtype=np.float64)
    entry_px = np.full(n_syms, np.nan, dtype=np.float64)
    peak_px = np.full(n_syms, np.nan, dtype=np.float64)

    def _rank_sort_key(j_idx: int, t_idx: int) -> tuple[int, float, int]:
        rv = rank_np[t_idx, j_idx]
        if math.isfinite(rv):
            return (0, rv if asc else -rv, j_idx)
        return (1, 0.0, j_idx)

    for t in sim_indices:
        # 1. Vérifier les stops de protection explicites (SL / Trailing Stop / TP) sur les lignes détenues
        stopped_today: set[int] = set()
        if held and (sl_pct > 0 or tsl_pct > 0 or tp_pct > 0):
            for j in list(held):
                c_t, h_t, l_t = close_np[t, j], high_np[t, j], low_np[t, j]
                if not math.isfinite(c_t):
                    continue
                if math.isfinite(h_t) and (math.isnan(peak_px[j]) or h_t > peak_px[j]):
                    peak_px[j] = h_t
                hit = False
                if sl_pct > 0 and math.isfinite(entry_px[j]) and l_t <= entry_px[j] * (1.0 - sl_pct):
                    hit = True
                if not hit and tsl_pct > 0 and math.isfinite(peak_px[j]) and l_t <= peak_px[j] * (1.0 - tsl_pct):
                    hit = True
                if not hit and tp_pct > 0 and math.isfinite(entry_px[j]) and h_t >= entry_px[j] * (1.0 + tp_pct):
                    hit = True
                if hit:
                    stopped_today.add(j)

            if stopped_today and not reb_full[t]:
                for j in stopped_today:
                    weights_mat[t, j] = 0.0
                    last_target_w[j] = 0.0
                    held.discard(j)
                    entry_px[j] = np.nan
                    peak_px[j] = np.nan

        if not reb_full[t]:
            continue

        # Si un stop a touché le jour même d'un rebalancement, sortir d'abord ces lignes
        if stopped_today:
            for j in stopped_today:
                held.discard(j)
                entry_px[j] = np.nan
                peak_px[j] = np.nan

        # 2. Sélection des titres à la date de décision (`rebalance_freq`)
        if is_tech_only:
            # En mode Technique : conserver toutes les lignes ouvertes qui ne déclenchent pas `exit_rules`,
            # puis remplir les places libres jusqu'à `effective_slots` avec les meilleures nouvelles entrées.
            surviving_held = [
                j
                for j in sorted(held, key=lambda idx: _rank_sort_key(idx, t))
                if trad_np[t, j]
                and math.isfinite(close_np[t, j])
                and not (has_exit_rules and texit_np[t, j])
            ][:effective_slots]

            free_slots = max(0, effective_slots - len(surviving_held))
            new_candidates = [
                j
                for j in range(n_syms)
                if j not in surviving_held
                and j not in stopped_today
                and trad_np[t, j]
                and math.isfinite(close_np[t, j])
                and tent_np[t, j]
                and not texit_np[t, j]
            ]
            new_candidates.sort(key=lambda idx: _rank_sort_key(idx, t))
            chosen = surviving_held + new_candidates[:free_slots]
        else:
            # En modes Fondamental & Mix : filtrage Point-in-Time + hystérésis sur lignes détenues + Keep Top K
            eligible_idx = [
                j
                for j in range(n_syms)
                if j not in stopped_today
                and trad_np[t, j]
                and fund_np[t, j]
                and (
                    (not texit_np[t, j] if has_exit_rules else tent_np[t, j])
                    if j in held
                    else (tent_np[t, j] and not texit_np[t, j])
                )
                and math.isfinite(close_np[t, j])
                and (math.isfinite(rank_np[t, j]) if require_finite_rank else True)
            ]
            eligible_idx.sort(key=lambda idx: _rank_sort_key(idx, t))
            keep_pool = set(eligible_idx[:keep_top_n])
            chosen = [j for j in eligible_idx if j in held and j in keep_pool][:effective_slots]
            for j in eligible_idx:
                if len(chosen) >= effective_slots:
                    break
                if j not in chosen:
                    chosen.append(j)

        # 3. Calcul des poids cibles (`fixed_slots` vs `redistribute`)
        row_w = np.zeros(n_syms, dtype=np.float64)
        k_chosen = len(chosen)
        if k_chosen > 0:
            if cfg["weighting"] == "inv_volatility" and vol_np is not None:
                inv_v = np.array(
                    [
                        1.0 / max(5.0, float(vol_np[t, j])) if math.isfinite(vol_np[t, j]) else 1.0 / 25.0
                        for j in chosen
                    ],
                    dtype=np.float64,
                )
                unit_shares = inv_v / inv_v.sum()
            elif cfg["weighting"] == "score_weighted":
                ranks_w = np.array([float(k_chosen - idx) for idx in range(k_chosen)], dtype=np.float64)
                unit_shares = ranks_w / ranks_w.sum()
            else:
                unit_shares = np.full(k_chosen, 1.0 / float(k_chosen), dtype=np.float64)

            # En `fixed_slots` (défaut), K lignes sur Max déploient K / Max du portefeuille (reste en Cash).
            # Sur un univers mono-titre (`n_syms == 1`), `effective_slots == 1` -> 100 % investi.
            if alloc_mode == "fixed_slots":
                budget_fraction = float(k_chosen) / float(effective_slots)
            else:
                budget_fraction = 1.0

            exposure_mult = float(reg_np[t])
            raw_w = unit_shares * budget_fraction * exposure_mult
            for idx_c, j in enumerate(chosen):
                row_w[j] = min(max_pos_cap, float(raw_w[idx_c]))

        new_held = {j for j in chosen if row_w[j] > 0}
        same_holdings = bool(new_held) and new_held == held and all(
            abs(float(row_w[j]) - float(last_target_w[j])) < 0.015 for j in new_held
        )

        if not same_holdings and (new_held or held):
            if is_tech_only:
                # En mode Technique, ne toucher qu'aux sorties, nouvelles entrées ou changements significatifs de cible
                for j in held - new_held:
                    weights_mat[t, j] = 0.0
                for j in new_held:
                    if j not in held or abs(float(row_w[j]) - float(last_target_w[j])) >= 0.015:
                        weights_mat[t, j] = row_w[j]
            else:
                weights_mat[t, :] = row_w
            last_target_w = row_w.copy()

        for j in new_held:
            if j not in held:
                entry_px[j] = close_np[t, j]
                peak_px[j] = close_np[t, j]
        for j in held - new_held:
            entry_px[j] = np.nan
            peak_px[j] = np.nan
        held = new_held

        should_log_rebalance = (
            (not same_holdings)
            or len(rebalance_log) == 0
            or (not is_tech_only and cfg["rebalance_freq"] != "daily" and len(rebalance_log) < 250)
        )
        if should_log_rebalance:
            rebalance_log.append(
                {
                    "date": dates[t].strftime("%Y-%m-%d"),
                    "selected_count": len(new_held),
                    "exposure_pct": round(float(row_w.sum()) * 100.0, 1),
                    "holdings": [
                        {
                            "symbol": syms[j],
                            "weight_pct": round(float(row_w[j]) * 100.0, 2),
                            "metric_val": round(float(rank_np[t, j]), 2) if math.isfinite(rank_np[t, j]) else None,
                        }
                        for j in chosen
                        if row_w[j] > 0
                    ],
                }
            )

    return pd.DataFrame(weights_mat, index=dates, columns=syms), rebalance_log


def extract_portfolio_composition(
    *,
    sim_dates: pd.DatetimeIndex,
    symbols: list[str],
    meta_by_symbol: dict[str, dict[str, str]],
    assets_df: pd.DataFrame,
    close_sim: pd.DataFrame,
    exec_sim: pd.DataFrame,
    equity_s: pd.Series,
    cash_s: pd.Series,
    sampled_idx: list[int],
    equity_curve: list[dict[str, Any]],
) -> dict[str, Any]:
    """Enrichit `equity_curve` avec `cash`, `exposure_pct` et `holdings_count` jour par jour,
    et construit le payload `composition` (`catalog`, `snapshots` mark-to-market sous le curseur,
    et `events` complet de tous les mouvements `+Entrées` / `-Sorties` / `Maintiens`).
    """
    n_t, n_s = len(sim_dates), len(symbols)
    if n_t == 0 or n_s == 0:
        return {"catalog": [], "snapshots": [], "events": []}

    shares_np = assets_df.reindex(index=sim_dates, columns=symbols).fillna(0.0).to_numpy(dtype=np.float64)
    close_np = close_sim.reindex(index=sim_dates, columns=symbols).ffill().fillna(0.0).to_numpy(dtype=np.float64)
    exec_np = exec_sim.reindex(index=sim_dates, columns=symbols).ffill().fillna(close_sim).to_numpy(dtype=np.float64)
    eq_np = equity_s.reindex(sim_dates).ffill().fillna(0.0).to_numpy(dtype=np.float64)
    cash_np = cash_s.reindex(sim_dates).ffill().fillna(0.0).to_numpy(dtype=np.float64)

    held_mask = shares_np > 1e-7
    val_np = np.where(held_mask, shares_np * close_np, 0.0)
    held_cnt_np = held_mask.sum(axis=1)
    safe_eq = np.where(eq_np > 1e-6, eq_np, 1.0)
    exp_pct_np = np.clip(((eq_np - cash_np) / safe_eq) * 100.0, 0.0, 100.0)

    # Suivi du prix de revient moyen par position pour afficher le PnL latent exact sous le curseur
    cost_px_np = np.full((n_t, n_s), np.nan, dtype=np.float64)
    running_cost = np.full(n_s, np.nan, dtype=np.float64)
    prev_sh = np.zeros(n_s, dtype=np.float64)
    for t in range(n_t):
        for j in range(n_s):
            sh = shares_np[t, j]
            if sh <= 1e-7:
                running_cost[j] = np.nan
            else:
                px_ref = exec_np[t, j] if exec_np[t, j] > 0 else close_np[t, j]
                if prev_sh[j] <= 1e-7 or math.isnan(running_cost[j]):
                    running_cost[j] = px_ref
                elif sh > prev_sh[j] * 1.005 and px_ref > 0:
                    add_sh = sh - prev_sh[j]
                    running_cost[j] = ((prev_sh[j] * running_cost[j]) + (add_sh * px_ref)) / sh
                cost_px_np[t, j] = running_cost[j]
            prev_sh[j] = sh

    # 1. Enrichir chaque point de `equity_curve`
    for k_pos, t_idx in enumerate(sampled_idx):
        if k_pos < len(equity_curve) and 0 <= t_idx < n_t:
            equity_curve[k_pos]["cash"] = round(float(cash_np[t_idx]), 2)
            equity_curve[k_pos]["exposure_pct"] = round(float(exp_pct_np[t_idx]), 1)
            equity_curve[k_pos]["holdings_count"] = int(held_cnt_np[t_idx])

    # 2. Construire le catalogue compact des titres ayant été détenus au moins une fois
    ever_held_mask = held_mask.any(axis=0)
    active_j_list = [int(j) for j in np.flatnonzero(ever_held_mask)]
    j_to_cat: dict[int, int] = {}
    catalog: list[dict[str, str]] = []
    for cat_idx, j in enumerate(active_j_list):
        sym = symbols[j]
        j_to_cat[j] = cat_idx
        catalog.append(
            {
                "symbol": sym,
                "name": (meta_by_symbol.get(sym) or {}).get("name", sym),
            }
        )

    # 3. Identifier 100 % des événements de changement de composition (entrées, sorties, rebalancements)
    events: list[dict[str, Any]] = []
    change_bar_indices: set[int] = {0, n_t - 1}
    prev_set: set[int] = set()
    prev_shares_vec = np.zeros(n_s, dtype=np.float64)

    for t in range(n_t):
        cur_set = {j for j in active_j_list if held_mask[t, j]}
        set_changed = cur_set != prev_set
        rebalanced = False
        if not set_changed and cur_set:
            rebalanced = any(
                prev_shares_vec[j] > 1e-7 and abs(shares_np[t, j] - prev_shares_vec[j]) / prev_shares_vec[j] >= 0.025
                for j in cur_set
            )

        if (set_changed or rebalanced or (t == 0 and cur_set)) and len(events) < 2000:
            change_bar_indices.add(t)
            added_syms = [symbols[j] for j in sorted(cur_set - prev_set)]
            removed_syms = [symbols[j] for j in sorted(prev_set - cur_set)]
            eq_t = max(1e-6, float(eq_np[t]))
            cash_pct_t = round(max(0.0, min(100.0, (float(cash_np[t]) / eq_t) * 100.0)), 1)

            holdings_items = []
            for j in sorted(cur_set, key=lambda idx: -val_np[t, idx]):
                v_j = float(val_np[t, j])
                w_j = (v_j / eq_t) * 100.0
                c_px = cost_px_np[t, j]
                lat_pct = (((close_np[t, j] / c_px) - 1.0) * 100.0) if (math.isfinite(c_px) and c_px > 0) else 0.0
                sym = symbols[j]
                holdings_items.append(
                    {
                        "symbol": sym,
                        "name": (meta_by_symbol.get(sym) or {}).get("name", sym),
                        "weight_pct": round(w_j, 2),
                        "value": round(v_j, 2),
                        "pnl_pct": round(float(lat_pct), 2),
                    }
                )

            events.append(
                {
                    "date": sim_dates[t].strftime("%Y-%m-%d"),
                    "holdings_count": len(cur_set),
                    "exposure_pct": round(float(exp_pct_np[t]), 1),
                    "cash_pct": cash_pct_t,
                    "cash": round(float(cash_np[t]), 2),
                    "equity": round(float(eq_np[t]), 2),
                    "added": added_syms,
                    "removed": removed_syms,
                    "rebalanced": bool(rebalanced and not set_changed),
                    "holdings": holdings_items,
                }
            )

        prev_set = cur_set
        prev_shares_vec = shares_np[t].copy()

    # 4. Construire les snapshots mark-to-market pour l'inspecteur live sous le curseur
    total_cells = int(sum(held_cnt_np[i] for i in sampled_idx if 0 <= i < n_t))
    snap_step = max(1, math.ceil(total_cells / 25_000)) if total_cells > 25_000 else 1
    snap_indices_set = {sampled_idx[k] for k in range(0, len(sampled_idx), snap_step)}
    snap_indices_set.update(change_bar_indices)
    if sampled_idx:
        snap_indices_set.add(sampled_idx[-1])

    snapshots: list[dict[str, Any]] = []
    for t in sorted(i for i in snap_indices_set if 0 <= i < n_t):
        eq_t = max(1e-6, float(eq_np[t]))
        items: list[list[float | int]] = []
        for j in active_j_list:
            if not held_mask[t, j]:
                continue
            v_j = float(val_np[t, j])
            w_j = round((v_j / eq_t) * 100.0, 2)
            c_px = cost_px_np[t, j]
            lat_pct = round((((close_np[t, j] / c_px) - 1.0) * 100.0), 2) if (math.isfinite(c_px) and c_px > 0) else 0.0
            items.append([j_to_cat[j], w_j, round(v_j, 2), lat_pct])
        items.sort(key=lambda row: -float(row[1]))
        snapshots.append(
            {
                "date": sim_dates[t].strftime("%Y-%m-%d"),
                "equity": round(float(eq_np[t]), 2),
                "cash": round(float(cash_np[t]), 2),
                "cash_pct": round(max(0.0, min(100.0, (float(cash_np[t]) / eq_t) * 100.0)), 1),
                "exposure_pct": round(float(exp_pct_np[t]), 1),
                "items": items,
            }
        )

    return {
        "catalog": catalog,
        "snapshots": snapshots,
        "events": events,
    }
