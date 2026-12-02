"""Exécuteur domaine partagé pour l'outil Tchat IA `finance_run_backtest`.

Extrait de `routers/finance_backtest.py` pour éliminer l'import inversé
`finance_chat_tools.py -> routers.finance_backtest`.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from .finance_backtest_engine import run_backtest_from_warehouse
from .finance_backtest_store import resolve_universe_symbols
from .finance_backtest_strategy import (
    BACKTEST_STRATEGY_PRESETS,
    convert_screener_config_to_backtest,
)
from .finance_saved_screeners import list_user_saved_screeners_payload
from .finance_screener import resolve_screener_preset
from .finance_warehouse import warehouse_db_path
from .models import FinanceCustomIndicator


def load_user_custom_formulas(
    db: Session, user_id: str
) -> tuple[dict[str, str], list[dict[str, str]], dict[str, str]]:
    rows = (
        db.execute(
            select(FinanceCustomIndicator)
            .where(FinanceCustomIndicator.user_id == user_id)
            .order_by(FinanceCustomIndicator.created_at.asc())
        )
        .scalars()
        .all()
    )
    formulas = {r.id: r.formula for r in rows}
    names = {r.id: r.name for r in rows}
    catalog_entries = [
        {
            "key": f"custom:{r.id}",
            "label": f"★ {r.name}",
            "group": "Mes Indicateurs Persos",
        }
        for r in rows
    ]
    return formulas, catalog_entries, names


def execute_chat_backtest_tool(args: dict[str, Any], ctx: Any) -> dict[str, Any]:
    """Implémentation compacte et 100 % locale de l'outil Tchat IA `finance_run_backtest`."""
    db_path = warehouse_db_path(ctx.settings)

    preset_id = str(args.get("preset_id") or "").strip()
    saved_filter = str(args.get("saved_filter") or "").strip()

    strat_cfg: dict[str, Any] | None = None
    strat_label = "Stratégie sur mesure"

    if saved_filter:
        with ctx.sessions() as db:
            listing = list_user_saved_screeners_payload(db, ctx.user_id, settings=ctx.settings)
        needle = saved_filter.lower()
        match = next(
            (
                x
                for x in (listing.get("items") or [])
                if x["id"].lower() == needle or needle in x["name"].lower()
            ),
            None,
        )
        if match is not None:
            conv = convert_screener_config_to_backtest(match.get("config") or {}, name=match["name"])
            strat_cfg = conv["config"]
            strat_label = match["name"]

    if strat_cfg is None and preset_id:
        p_bt = next((p for p in BACKTEST_STRATEGY_PRESETS if p["id"] == preset_id), None)
        if p_bt is not None:
            strat_cfg = dict(p_bt["config"])
            strat_label = p_bt["name"]
        else:
            scr_p = resolve_screener_preset(preset_id)
            if scr_p is not None:
                conv = convert_screener_config_to_backtest(scr_p, name=str(scr_p.get("label") or preset_id))
                strat_cfg = conv["config"]
                strat_label = str(scr_p.get("label") or preset_id)

    if strat_cfg is None:
        mode = str(args.get("mode") or "technical").lower()
        norm_mode = mode if mode in {"technical", "fundamental", "hybrid"} else "technical"
        default_freq = "monthly" if norm_mode == "technical" else "quarterly"
        strat_cfg = {
            "mode": norm_mode,
            "rebalance_freq": str(args.get("rebalance_freq") or default_freq),
            "fundamental_rules": args.get("fundamental_rules") or [],
            "ranking_field": str(args.get("ranking_field") or "roic_pct"),
            "top_n": int(args.get("top_n") or 10),
            "entry_rules": args.get("entry_rules") or [
                {"left": "isopressure_p20", "op": "crosses_above", "right_field": "isopressure_p50"}
            ],
            "exit_rules": args.get("exit_rules") or [
                {"left": "isopressure_p20", "op": "crosses_below", "right_field": "isopressure_p50"}
            ],
            "risk": {},
        }
    elif args.get("rebalance_freq"):
        strat_cfg["rebalance_freq"] = str(args["rebalance_freq"])
    if args.get("top_n"):
        strat_cfg["top_n"] = int(args["top_n"])
    if args.get("max_positions_mode"):
        strat_cfg["max_positions_mode"] = str(args["max_positions_mode"])
    if args.get("allocation_mode"):
        strat_cfg["allocation_mode"] = str(args["allocation_mode"])
    if args.get("stop_loss_pct"):
        strat_cfg.setdefault("risk", {})["stop_loss_pct"] = float(args["stop_loss_pct"])
    if args.get("trailing_stop_pct"):
        strat_cfg.setdefault("risk", {})["trailing_stop_pct"] = float(args["trailing_stop_pct"])

    raw_syms = args.get("symbols") or ([] if not args.get("symbol") else [args["symbol"]])
    sym_list = [str(s).strip() for s in raw_syms if str(s).strip()] if isinstance(raw_syms, list) else [str(raw_syms).strip()]
    index_code = str(args.get("index_code") or "").strip() or None
    u_type = "index" if index_code else ("market" if args.get("country") else "symbols")
    countries = [str(args["country"])] if args.get("country") else None

    resolved_syms, u_label = resolve_universe_symbols(
        db_path,
        user_id=ctx.user_id,
        universe_type=u_type,
        symbols=sym_list,
        index_code=index_code,
        countries=countries,
        max_symbols=60,
    )
    if not resolved_syms:
        return {"error": "Aucun titre avec historique EOD trouvé dans l'entrepôt pour cet univers."}

    with ctx.sessions() as db:
        custom_formulas, _, _ = load_user_custom_formulas(db, ctx.user_id)

    res = run_backtest_from_warehouse(
        db_path,
        symbols=resolved_syms,
        strategy_cfg=strat_cfg,
        start_date=str(args.get("start_date") or "").strip()[:10] or None,
        end_date=str(args.get("end_date") or "").strip()[:10] or None,
        initial_capital=float(args.get("initial_capital") or 10_000.0),
        custom_formulas=custom_formulas,
    )
    for s in resolved_syms[:5]:
        ctx.track_symbol(s)
    return {
        "strategy_name": strat_label,
        "engine_used": res["engine_used"],
        "mode": res["mode"],
        "rebalance_freq": res["rebalance_freq"],
        "universe": u_label,
        "symbols_count": res["symbols_count"],
        "period": f"{res['start_date']} -> {res['end_date']}",
        "execution_timing": res["execution_timing"],
        "summary": res["summary"],
        "yearly_returns": [
            {"year": y["year"], "strategy_pct": y["year_return_pct"], "benchmark_pct": y["benchmark_return_pct"]}
            for y in res["monthly_returns"]
        ],
        "recent_trades": res["trades"][:8],
        "recent_rebalances": res["rebalance_log"][-4:],
    }
