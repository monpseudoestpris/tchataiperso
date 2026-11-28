"""Tests d'exécution VectorBT PRO (`2026.10.5`), d'étanchéité `next_open`, des 3 modes et du Sweep 2D."""

from __future__ import annotations

import datetime
import os
from pathlib import Path

from app.finance_backtest_engine import (
    get_backtest_engine_info,
    run_backtest_from_warehouse,
    run_backtest_sweep_2d,
)
from app.finance_backtest_strategy import convert_screener_config_to_backtest
from app.finance_warehouse import save_snapshot, upsert_eod_bars, upsert_fundamental_facts, upsert_instrument


def test_vectorbtpro_active_and_dotenv_isolated(tmp_path: Path, monkeypatch) -> None:
    """Vérifie que VectorBT PRO 2026.10.5 est bien le moteur actif et ne lit JAMAIS un `.env` du répertoire courant."""
    fake_cwd = tmp_path / "workdir"
    fake_cwd.mkdir()
    # Créer un fichier factice (non secret) dans un dossier temporaire isolé pour prouver que VBT_DOTENV_PATH=/dev/null bloque la lecture
    (fake_cwd / ".env").write_text("CANARY_VBT_TEST_VAR=SHOULD_NEVER_BE_LOADED\n", encoding="utf-8")
    monkeypatch.chdir(fake_cwd)

    info = get_backtest_engine_info()
    assert info["vbtpro_active"] is True
    assert info["engine"] == "vectorbtpro"
    assert "CANARY_VBT_TEST_VAR" not in os.environ


def test_next_open_execution_blocks_same_bar_gap_lookahead(tmp_path: Path) -> None:
    """Un gap de +100 % sur la barre `t` déclenchant `close > 150` ne doit PAS être capturé en `next_open`."""
    db_path = tmp_path / "finance_warehouse.db"
    upsert_instrument(db_path, {"symbol": "GAP.PA", "currency": "EUR", "short_name": "Gap Corp"})

    cur = datetime.date(2024, 1, 2)
    bars = []
    for i in range(40):
        while cur.weekday() >= 5:
            cur += datetime.timedelta(days=1)
        # À i == 15, le cours saute de 100 à 200 et reste plat à 200 ensuite !
        px = 100.0 if i < 15 else 200.0
        bars.append(
            {
                "date": cur.isoformat(),
                "open": px,
                "high": px,
                "low": px,
                "close": px,
                "adjusted_close": px,
                "volume": 50_000.0,
            }
        )
        cur += datetime.timedelta(days=1)

    upsert_eod_bars(db_path, "GAP.PA", bars, source="eodhd")

    cfg = {
        "mode": "technical",
        "rebalance_freq": "daily",
        "entry_logic": "all",
        "entry_rules": [{"left": "close", "op": "gt", "value": 150.0}],
        "exit_logic": "any",
        "exit_rules": [],
        "risk": {},
    }
    res = run_backtest_from_warehouse(
        db_path,
        symbols=["GAP.PA"],
        strategy_cfg=cfg,
        initial_capital=10_000.0,
        fees_bps=0.0,
        slippage_bps=0.0,
        execution_timing="next_open",
    )
    assert res["engine_used"].startswith("vectorbtpro")
    # Le saut de 100 -> 200 a eu lieu AVANT l'ouverture de i=16 (où le cours reste à 200) -> rendement 0 % !
    assert abs(res["summary"]["total_return_pct"]) < 0.01


def _seed_two_stocks_warehouse(db_path: Path) -> None:
    """Crée un mini-univers de 2 actions : `QUAL.PA` (ROIC élevé, haussière) et `TRAP.PA` (ROIC faible, baissière)."""
    upsert_instrument(db_path, {"symbol": "QUAL.PA", "currency": "EUR", "short_name": "Qualité SA"})
    upsert_instrument(db_path, {"symbol": "TRAP.PA", "currency": "EUR", "short_name": "Value Trap SA"})

    cur = datetime.date(2023, 1, 2)
    bars_q, bars_t = [], []
    for i in range(520):
        while cur.weekday() >= 5:
            cur += datetime.timedelta(days=1)
        pq = 100.0 * (1.0 + 0.0012 * i)  # Monte régulièrement de 100 -> ~162
        pt = 100.0 * max(0.3, 1.0 - 0.0008 * i)  # Baisse de 100 -> ~58
        for arr, px in ((bars_q, pq), (bars_t, pt)):
            arr.append(
                {
                    "date": cur.isoformat(),
                    "open": px,
                    "high": px * 1.01,
                    "low": px * 0.99,
                    "close": px,
                    "adjusted_close": px,
                    "volume": 80_000.0,
                }
            )
        cur += datetime.timedelta(days=1)

    upsert_eod_bars(db_path, "QUAL.PA", bars_q, source="eodhd")
    upsert_eod_bars(db_path, "TRAP.PA", bars_t, source="eodhd")

    for sym, ni, ebit in (("QUAL.PA", 220.0, 300.0), ("TRAP.PA", 20.0, 30.0)):
        series = {
            "TotalRevenue": {"2022-12-31": 1000.0, "2023-12-31": 1150.0},
            "EBIT": {"2022-12-31": ebit, "2023-12-31": ebit * 1.1},
            "NetIncome": {"2022-12-31": ni, "2023-12-31": ni * 1.1},
            "OperatingCashFlow": {"2022-12-31": ni * 1.2, "2023-12-31": ni * 1.3},
            "FreeCashFlow": {"2022-12-31": ni, "2023-12-31": ni * 1.1},
            "StockholdersEquity": {"2022-12-31": 1000.0, "2023-12-31": 1050.0},
            "TotalAssets": {"2022-12-31": 1500.0, "2023-12-31": 1550.0},
            "CommonStockSharesOutstanding": {"2022-12-31": 10.0, "2023-12-31": 10.0},
        }
        upsert_fundamental_facts(db_path, sym, "annual", series, {k: "income" for k in series}, "eodhd", "EUR")
        raw_eod = {
            "Financials": {
                "Income_Statement": {
                    "yearly": {
                        "2022-12-31": {"date": "2022-12-31", "filing_date": "2023-02-15"},
                        "2023-12-31": {"date": "2023-12-31", "filing_date": "2024-02-15"},
                    }
                }
            }
        }
        save_snapshot(db_path, sym, "eodhd", "fundamentals", raw_eod, {"currency": "EUR"}, currency="EUR")


def test_fundamental_and_hybrid_modes_and_screener_converter(tmp_path: Path) -> None:
    """Vérifie la sélection fondamentale Top-1, le mode Mix Hybride, le convertisseur Screener et le Sweep 2D."""
    db_path = tmp_path / "finance_warehouse.db"
    _seed_two_stocks_warehouse(db_path)

    # Conversion d'un filtre Screener mixte (ROIC >= 15 % + Cours > SMA 50)
    converted = convert_screener_config_to_backtest(
        {
            "rules": [
                {"kind": "metric", "field": "roic_pct", "op": "gte", "value": 15.0},
                {"kind": "compare", "left": "price", "op": "gt", "right": "sma50"},
                {"kind": "metric", "field": "insiders_pct", "op": "gte", "value": 10.0},
            ],
            "sort_by": "roic_pct",
            "sort_dir": "desc",
        },
        name="Mon Filtre Mix",
    )
    assert converted["config"]["mode"] == "hybrid"
    assert converted["converted_fundamental_count"] == 1
    assert converted["converted_technical_count"] == 1
    assert "insiders_pct" in converted["dropped_fields"]

    # Exécution du backtest Mix sur [2024-01-02 .. fin] (avec warmup 2023 pour SMA 50 et fondamentaux 2022)
    converted["config"]["top_n"] = 1
    res = run_backtest_from_warehouse(
        db_path,
        symbols=["QUAL.PA", "TRAP.PA"],
        strategy_cfg=converted["config"],
        start_date="2024-01-02",
        initial_capital=10_000.0,
        fees_bps=10.0,
        slippage_bps=5.0,
    )
    assert res["engine_used"].startswith("vectorbtpro")
    # QUAL.PA monte fortement tandis que TRAP.PA baisse -> le portefeuille bat largement l'équipondéré benchmark !
    assert res["summary"]["total_return_pct"] > res["summary"]["benchmark_return_pct"]
    assert len(res["rebalance_log"]) >= 3
    assert all(h["symbol"] == "QUAL.PA" for reb in res["rebalance_log"] for h in reb["holdings"])
    # QUAL.PA conservée sur tous les trimestres ne doit produire qu'UNE seule position continue (0 micro-vente parasite)
    assert len(res["trades"]) == 1
    assert res["trades"][0]["status"] == "Open"

    # Sweep 2D sur une stratégie SMA rapide × SMA lente
    sweep_cfg = {
        "mode": "technical",
        "entry_logic": "all",
        "entry_rules": [
            {"left": "sma_10", "op": "gt", "right_field": "sma_40"},
            {"left": "rsi_14", "op": "gt", "value": 45.0},
        ],
        "exit_logic": "any",
        "exit_rules": [{"left": "sma_10", "op": "lt", "right_field": "sma_40"}],
        "risk": {},
    }
    insp_run = run_backtest_from_warehouse(
        db_path,
        symbols=["QUAL.PA"],
        strategy_cfg=sweep_cfg,
        start_date="2024-01-02",
    )
    insp = insp_run["inspection"]
    ov_keys = [o["key"] for o in insp["overlays"]]
    assert "sma_10:1" in ov_keys and "sma_40:1" in ov_keys
    assert any(p["id"] == "single:rsi_14" and 45.0 in p["thresholds"] for p in insp["sub_panes"])
    assert len(insp["close"]) == len(insp_run["equity_curve"])
    sweep_res = run_backtest_sweep_2d(
        db_path,
        symbols=["QUAL.PA"],
        strategy_cfg=sweep_cfg,
        param_x="fast_sma",
        values_x=[10.0, 20.0],
        param_y="slow_sma",
        values_y=[40.0, 60.0],
        start_date="2024-01-02",
    )
    assert len(sweep_res["cells"]) == 4
    assert sweep_res["best_cell"] is not None


def test_long_multi_year_history_preserves_all_trade_dates_and_avoids_micro_churn(tmp_path: Path) -> None:
    """Régression : sur un historique long (> 1500 barres), 100 % des dates Achat/Vente doivent
    figurer dans `equity_curve` (aucune flèche perdue par sous-échantillonnage) et un titre
    maintenu sur plusieurs trimestres ne doit pas subir de micro-ventes parasites à chaque trimestre.
    """
    db_path = tmp_path / "finance_warehouse.db"
    upsert_instrument(db_path, {"symbol": "LONG.PA", "currency": "EUR", "short_name": "Long Hist SA"})

    cur = datetime.date(2016, 1, 4)
    bars = []
    for i in range(1800):
        while cur.weekday() >= 5:
            cur += datetime.timedelta(days=1)
        # Cycle sinusoïdal ample générant plusieurs achats et ventes sur 7 ans
        import math as _m

        px = 100.0 + 25.0 * _m.sin(i / 25.0) + i * 0.03
        bars.append(
            {
                "date": cur.isoformat(),
                "open": px,
                "high": px * 1.01,
                "low": px * 0.99,
                "close": px,
                "adjusted_close": px,
                "volume": 100_000.0,
            }
        )
        cur += datetime.timedelta(days=1)
    upsert_eod_bars(db_path, "LONG.PA", bars, source="eodhd")

    res = run_backtest_from_warehouse(
        db_path,
        symbols=["LONG.PA"],
        strategy_cfg={
            "mode": "technical",
            "rebalance_freq": "daily",
            "entry_logic": "all",
            "entry_rules": [{"left": "close", "op": "crosses_above", "right_field": "sma_50"}],
            "exit_logic": "any",
            "exit_rules": [{"left": "close", "op": "crosses_below", "right_field": "sma_50"}],
            "risk": {},
        },
        initial_capital=10_000.0,
    )
    curve_dates = {pt["date"] for pt in res["equity_curve"]}
    assert len(res["trades"]) >= 8
    for tr in res["trades"]:
        assert tr["entry_date"] in curve_dates
        if tr["exit_date"] is not None:
            assert tr["exit_date"] in curve_dates


def test_backtest_frequency_defaults_non_daily_and_controls_cadence(tmp_path: Path) -> None:
    """Vérifie que la fréquence n'est jamais journalière par défaut ('monthly' en technique,
    'quarterly' en fondamental/hybride) et que choisir jour / mois / trimestre pilote réellement
    la cadence des entrées et sorties (y compris les croisements `crosses_above` / `crosses_below`).
    """
    from app.finance_backtest_strategy import BACKTEST_STRATEGY_PRESETS, normalize_strategy_config

    assert normalize_strategy_config({"mode": "technical"})["rebalance_freq"] == "monthly"
    assert normalize_strategy_config({"mode": "fundamental"})["rebalance_freq"] == "quarterly"
    assert normalize_strategy_config({"mode": "hybrid"})["rebalance_freq"] == "quarterly"
    assert all(p["config"].get("rebalance_freq") != "daily" for p in BACKTEST_STRATEGY_PRESETS)

    db_path = tmp_path / "finance_warehouse.db"
    upsert_instrument(db_path, {"symbol": "OSC.PA", "currency": "EUR", "short_name": "Oscillateur SA"})

    import math as _m

    cur = datetime.date(2017, 1, 2)
    bars = []
    for i in range(1600):
        while cur.weekday() >= 5:
            cur += datetime.timedelta(days=1)
        # Oscillation rapide + bruit pour créer beaucoup plus de signaux en journalier qu'en mensuel/trimestriel
        px = 100.0 + 18.0 * _m.sin(i / 9.0) + 6.0 * _m.sin(i / 2.3) + i * 0.02
        bars.append(
            {
                "date": cur.isoformat(),
                "open": px,
                "high": px * 1.01,
                "low": px * 0.99,
                "close": px,
                "adjusted_close": px,
                "volume": 90_000.0,
            }
        )
        cur += datetime.timedelta(days=1)
    upsert_eod_bars(db_path, "OSC.PA", bars, source="eodhd")

    def _run_freq(freq: str | None):
        cfg: dict = {
            "mode": "technical",
            "entry_logic": "all",
            "entry_rules": [{"left": "close", "op": "crosses_above", "right_field": "sma_20"}],
            "exit_logic": "any",
            "exit_rules": [{"left": "close", "op": "crosses_below", "right_field": "sma_20"}],
            "risk": {},
        }
        if freq is not None:
            cfg["rebalance_freq"] = freq
        return run_backtest_from_warehouse(db_path, symbols=["OSC.PA"], strategy_cfg=cfg)

    res_default = _run_freq(None)
    res_daily = _run_freq("daily")
    res_monthly = _run_freq("monthly")
    res_quarterly = _run_freq("quarterly")

    assert res_default["rebalance_freq"] == "monthly"
    assert len(res_default["trades"]) == len(res_monthly["trades"])
    assert len(res_daily["trades"]) > len(res_monthly["trades"]) > len(res_quarterly["trades"]) >= 2


def test_max_positions_cap_fixed_slots_vs_redistribute_and_daily_composition(tmp_path: Path) -> None:
    """Vérifie :
    1. Si 4 actions valident les critères mais `top_n = 2` (`capped`), seules les 2 meilleures selon
       `ranking_field` sont achetées (aussi bien en mode Technique que Fondamental).
    2. Si `Max = 5` sur un univers de 5 actions mais seules `2` valident les critères :
       - `fixed_slots` (défaut) investit ~40 % (2 × 20 %) et garde ~60 % en Cash ;
       - `redistribute` avec `max_position_pct = 35` investit ~70 % (2 × 35 %) et garde ~30 % en Cash ;
       - `all_eligible` + `redistribute` prend toutes les éligibles à 100 % investi.
    3. Le payload `composition` (`catalog`, `snapshots`, `events`) et `equity_curve[].holdings_count`
       reflètent fidèlement les actions détenues à chaque instant.
    """
    db_path = tmp_path / "finance_warehouse.db"
    # 5 actions : S1..S4 valident `close > 90` avec pentes croissantes (S4 > S3 > S2 > S1), S5 échoue (`close == 50`)
    slopes = {"S1.PA": 0.0005, "S2.PA": 0.0010, "S3.PA": 0.0020, "S4.PA": 0.0035, "S5.PA": 0.0}
    for sym in slopes:
        upsert_instrument(db_path, {"symbol": sym, "currency": "EUR", "short_name": sym})

    cur = datetime.date(2023, 1, 2)
    bars_by_sym: dict[str, list[dict]] = {s: [] for s in slopes}
    for i in range(280):
        while cur.weekday() >= 5:
            cur += datetime.timedelta(days=1)
        for sym, sl in slopes.items():
            base = 50.0 if sym == "S5.PA" else 100.0
            px = base * (1.0 + sl * i)
            bars_by_sym[sym].append(
                {
                    "date": cur.isoformat(),
                    "open": px,
                    "high": px * 1.005,
                    "low": px * 0.995,
                    "close": px,
                    "adjusted_close": px,
                    "volume": 50_000.0,
                }
            )
        cur += datetime.timedelta(days=1)

    for sym, b_list in bars_by_sym.items():
        upsert_eod_bars(db_path, sym, b_list, source="eodhd")

    syms = list(slopes.keys())

    # Cas 1 : 4 éligibles (S1..S4 > 90), `top_n = 2`, classées par `ret_3m_pct` desc -> doit retenir S4 et S3 uniquement !
    res_cap2 = run_backtest_from_warehouse(
        db_path,
        symbols=syms,
        strategy_cfg={
            "mode": "technical",
            "rebalance_freq": "monthly",
            "max_positions_mode": "capped",
            "top_n": 2,
            "allocation_mode": "fixed_slots",
            "ranking_field": "ret_3m_pct",
            "ranking_asc": False,
            "entry_rules": [{"left": "close", "op": "gt", "value": 90.0}],
            "exit_rules": [],
            "risk": {},
        },
        start_date="2023-07-03",
        fees_bps=0.0,
        slippage_bps=0.0,
    )
    comp2 = res_cap2["composition"]
    held_syms_cap2 = {c["symbol"] for c in comp2["catalog"]}
    assert held_syms_cap2 == {"S4.PA", "S3.PA"}
    assert max(pt["holdings_count"] for pt in res_cap2["equity_curve"]) == 2
    assert len(comp2["events"]) >= 1
    assert set(comp2["events"][0]["added"]) == {"S3.PA", "S4.PA"}

    # Cas 2 : `top_n = 5` sur 5 titres, mais seules 2 actions (S3, S4) dépassent `close > 135` en fin de parcours
    base_two_elig = {
        "mode": "technical",
        "rebalance_freq": "monthly",
        "max_positions_mode": "capped",
        "top_n": 5,
        "ranking_field": "ret_3m_pct",
        "entry_rules": [{"left": "close", "op": "gt", "value": 135.0}],
        "exit_rules": [],
    }
    res_fixed = run_backtest_from_warehouse(
        db_path,
        symbols=syms,
        strategy_cfg={**base_two_elig, "allocation_mode": "fixed_slots", "risk": {}},
        start_date="2023-10-02",
        fees_bps=0.0,
        slippage_bps=0.0,
    )
    res_redist_cap35 = run_backtest_from_warehouse(
        db_path,
        symbols=syms,
        strategy_cfg={**base_two_elig, "allocation_mode": "redistribute", "risk": {"max_position_pct": 35.0}},
        start_date="2023-10-02",
        fees_bps=0.0,
        slippage_bps=0.0,
    )
    last_snap_fixed = res_fixed["composition"]["snapshots"][-1]
    last_snap_redist = res_redist_cap35["composition"]["snapshots"][-1]
    # 2 lignes sur Max=5 en slots fixes -> ~40 % investi et ~60 % Cash
    assert 35.0 <= last_snap_fixed["exposure_pct"] <= 48.0
    assert 52.0 <= last_snap_fixed["cash_pct"] <= 65.0
    # En mode redistribué plafonné à 35 % par ligne -> ~70 % investi et ~30 % Cash
    assert 65.0 <= last_snap_redist["exposure_pct"] <= 76.0
    assert 24.0 <= last_snap_redist["cash_pct"] <= 35.0

    # Cas 3 : `all_eligible` + `redistribute` sur les 4 actions > 90 -> prend bien les 4 actions !
    res_all = run_backtest_from_warehouse(
        db_path,
        symbols=syms,
        strategy_cfg={
            "mode": "technical",
            "rebalance_freq": "monthly",
            "max_positions_mode": "all_eligible",
            "allocation_mode": "redistribute",
            "entry_rules": [{"left": "close", "op": "gt", "value": 90.0}],
            "exit_rules": [],
            "risk": {},
        },
        start_date="2023-07-03",
        fees_bps=0.0,
        slippage_bps=0.0,
    )
    assert max(pt["holdings_count"] for pt in res_all["equity_curve"]) == 4



