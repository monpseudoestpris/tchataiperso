"""Sous-routeur FastAPI du Studio de Backtesting Finance (`/api/finance/backtest/*`)
et exécuteur partagé pour l'outil Tchat IA `finance_run_backtest`.
"""

from __future__ import annotations

import asyncio
from typing import Any

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Response
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from ..config import Settings
from ..deps import current_user, get_sessions, get_settings
from ..finance_backtest_engine import (
    build_panel_from_warehouse,
    get_backtest_engine_info,
    run_backtest_from_warehouse,
    run_backtest_sweep_2d,
)
from ..finance_backtest_factors import FUNDAMENTAL_PIT_FIELDS
from ..finance_backtest_inspect import build_strategy_inspection_payload
from ..finance_backtest_store import (
    backtest_user_lock,
    get_backtest_run_detail,
    list_backtest_runs,
    resolve_universe_symbols,
    save_backtest_run,
    sync_user_backtest_strategies_to_warehouse,
)
from ..finance_backtest_strategy import (
    BACKTEST_STRATEGY_PRESETS,
    TECHNICAL_CATALOG,
    convert_screener_config_to_backtest,
    normalize_strategy_config,
)
from ..finance import (
    DEFAULT_USER_AGENT,
    _to_adjusted_ohlc_bar,
    fetch_eodhd_historical_eod,
    fetch_yahoo_chart,
)
from ..finance_indices import INDEX_DEFINITIONS
from ..finance_saved_screeners import list_user_saved_screeners_payload
from ..finance_screener import SCREENER_PRESETS, resolve_screener_preset
from ..finance_warehouse import (
    get_stored_eod_bars,
    resolve_canonical_symbol,
    upsert_eod_bars,
    upsert_instrument,
    warehouse_db_path,
)
from ..models import (
    FinanceBacktestStrategy,
    FinanceCustomIndicator,
    FinanceWatchlist,
    User,
    now,
)

router = APIRouter()


def _serialize_strategy(item: FinanceBacktestStrategy) -> dict[str, Any]:
    return {
        "id": item.id,
        "name": item.name,
        "category": item.category,
        "mode": item.mode,
        "description": item.description,
        "position": item.position,
        "is_pinned": bool(item.is_pinned),
        "config": item.config_json or {},
        "last_summary": item.last_summary_json,
        "created_at": item.created_at.isoformat() if item.created_at else None,
        "updated_at": item.updated_at.isoformat() if item.updated_at else None,
    }


def _list_and_sync_strategies(db: Session, user_id: str, settings: Settings) -> list[dict[str, Any]]:
    rows = (
        db.execute(
            select(FinanceBacktestStrategy)
            .where(FinanceBacktestStrategy.user_id == user_id)
            .order_by(
                FinanceBacktestStrategy.is_pinned.desc(),
                FinanceBacktestStrategy.position.asc(),
                FinanceBacktestStrategy.created_at.desc(),
            )
        )
        .scalars()
        .all()
    )
    items = [
        {
            "id": r.id,
            "name": r.name,
            "category": r.category,
            "mode": r.mode,
            "description": r.description,
            "position": r.position,
            "is_pinned": bool(r.is_pinned),
            "config_json": r.config_json or {},
            "last_summary_json": r.last_summary_json,
            "created_at": r.created_at.isoformat() if r.created_at else "",
            "updated_at": r.updated_at.isoformat() if r.updated_at else "",
        }
        for r in rows
    ]
    sync_user_backtest_strategies_to_warehouse(warehouse_db_path(settings), user_id, items)
    return [_serialize_strategy(r) for r in rows]


def _load_user_custom_formulas(db: Session, user_id: str) -> tuple[dict[str, str], list[dict[str, str]], dict[str, str]]:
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


async def _resolve_and_ensure_benchmark(
    settings: Settings,
    raw_benchmark: str | None,
) -> tuple[str | None, str]:
    """Résout un code d'indice (ex. `CAC40`, `NASDAQ100`, `SP500`) ou un ticker en symbole d'entrepôt,
    et télécharge une seule fois son historique EOD en cache s'il manque en base.
    """
    clean = str(raw_benchmark or "").strip().upper()
    if not clean or clean == "AUTO":
        return None, "Équipondéré univers"

    db_path = warehouse_db_path(settings)
    matched_idx = next(
        (
            d
            for d in INDEX_DEFINITIONS
            if clean in {
                str(d.get("code") or "").upper(),
                str(d.get("eod_ticker") or "").upper(),
                str(d.get("yahoo_symbol") or "").upper(),
            }
            or clean in {str(x).upper() for x in (d.get("eod_alt_tickers") or [])}
        ),
        None,
    )

    if matched_idx is not None:
        label = str(matched_idx.get("name") or matched_idx["code"])
        eod_primary = str(matched_idx.get("eod_ticker") or matched_idx["code"]).upper()
        yahoo_sym = str(matched_idx.get("yahoo_symbol") or "").strip()
        candidates = [
            eod_primary,
            *[str(x).upper() for x in (matched_idx.get("eod_alt_tickers") or [])],
            *([yahoo_sym.upper()] if yahoo_sym else []),
            str(matched_idx["code"]).upper(),
        ]
        for cand in candidates:
            canon = resolve_canonical_symbol(db_path, cand) or cand
            if len(get_stored_eod_bars(db_path, canon)) >= 40:
                return canon, label

        if not settings.demo_mode:
            import httpx

            eod_key = (getattr(settings, "eodhd_api_key", "") or "").strip()
            async with httpx.AsyncClient(headers={"User-Agent": DEFAULT_USER_AGENT}, timeout=20.0) as client:
                if eod_key:
                    for cand_eod in [eod_primary, *[str(x).upper() for x in (matched_idx.get("eod_alt_tickers") or [])]]:
                        raw_eod = await fetch_eodhd_historical_eod(client, cand_eod, eod_key, limit=7500)
                        parsed = [
                            b_adj
                            for b in reversed(raw_eod)
                            if (
                                b_adj := _to_adjusted_ohlc_bar(
                                    str(b.get("date") or "")[:10],
                                    b.get("open"),
                                    b.get("high"),
                                    b.get("low"),
                                    b.get("close"),
                                    b.get("adjusted_close"),
                                    b.get("volume"),
                                )
                            )
                        ]
                        if len(parsed) >= 20:
                            upsert_instrument(
                                db_path,
                                {
                                    "symbol": cand_eod,
                                    "eod_ticker": cand_eod,
                                    "yahoo_symbol": yahoo_sym,
                                    "short_name": label,
                                    "long_name": label,
                                    "currency": str(matched_idx.get("currency") or "EUR"),
                                    "exchange": "INDX",
                                },
                            )
                            upsert_eod_bars(db_path, cand_eod, parsed, "eodhd", requested_limit=7500)
                            return cand_eod, label

                if yahoo_sym:
                    chart = await fetch_yahoo_chart(client, yahoo_sym, range_period="10y", interval="1d")
                    bars_y = (chart or {}).get("bars") or []
                    if len(bars_y) >= 20:
                        upsert_instrument(
                            db_path,
                            {
                                "symbol": eod_primary,
                                "eod_ticker": eod_primary,
                                "yahoo_symbol": yahoo_sym,
                                "short_name": label,
                                "long_name": label,
                                "currency": str(matched_idx.get("currency") or "EUR"),
                                "exchange": "INDX",
                            },
                        )
                        upsert_eod_bars(db_path, eod_primary, bars_y, "yahoo_finance", requested_limit=2600)
                        return eod_primary, label

        return eod_primary, label

    canon_custom = resolve_canonical_symbol(db_path, clean) or clean
    return canon_custom, canon_custom


@router.get("/backtest/metadata")
async def get_backtest_metadata_endpoint(
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    """Retourne le catalogue d'indicateurs, ratios fondamentaux PIT, presets, filtres persos et état du moteur."""

    def _run() -> dict[str, Any]:
        with backtest_user_lock(user.id), sessions() as db:
            _, custom_cat, _ = _load_user_custom_formulas(db, user.id)
            strategies = _list_and_sync_strategies(db, user.id, settings)
            saved_scr = list_user_saved_screeners_payload(db, user.id, settings=settings)
            wls = (
                db.execute(
                    select(FinanceWatchlist)
                    .where(FinanceWatchlist.user_id == user.id)
                    .order_by(FinanceWatchlist.position.asc())
                )
                .scalars()
                .all()
            )
            watchlist_items = [{"id": w.id, "name": w.name} for w in wls]

        screener_presets_min = [
            {"id": p["id"], "label": str(p.get("name") or p.get("label") or p["id"]), "family": str(p.get("family") or "")}
            for p in SCREENER_PRESETS
        ]
        saved_filters_min = [
            {
                "id": it["id"],
                "name": it["name"],
                "category": it.get("category", "Mes stratégies"),
            }
            for it in (saved_scr.get("items") or [])
        ]
        indices_min = [
            {
                "code": d["code"],
                "name": d["name"],
                "flag": d.get("flag", "📊"),
                "region": d.get("region", ""),
                "tier": d.get("tier", "minor"),
                "eod_ticker": d.get("eod_ticker", ""),
            }
            for d in INDEX_DEFINITIONS
        ]
        return {
            "engine": get_backtest_engine_info(),
            "technical_indicators": [*custom_cat, *TECHNICAL_CATALOG],
            "fundamental_fields": list(FUNDAMENTAL_PIT_FIELDS),
            "presets": list(BACKTEST_STRATEGY_PRESETS),
            "saved_strategies": strategies,
            "importable_saved_screeners": saved_filters_min,
            "importable_screener_presets": screener_presets_min,
            "watchlists": watchlist_items,
            "indices": indices_min,
        }

    return await asyncio.to_thread(_run)


@router.post("/backtest/import-screener")
async def import_screener_into_backtest_endpoint(
    body: dict[str, Any] = Body(...),
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    """Convertit un Filtre perso (`saved_screener_id`), un `preset_id` ou un `screener_config` brut en stratégie Backtest."""

    def _run() -> dict[str, Any]:
        saved_id = str(body.get("saved_screener_id") or "").strip()
        preset_id = str(body.get("preset_id") or "").strip()
        raw_cfg = body.get("screener_config")

        if saved_id:
            with sessions() as db:
                listing = list_user_saved_screeners_payload(db, user.id, settings=settings)
            match = next((x for x in (listing.get("items") or []) if x["id"] == saved_id), None)
            if match is None:
                raise HTTPException(404, "Filtre personnel Screener introuvable.")
            return convert_screener_config_to_backtest(match.get("config") or {}, name=match.get("name") or "")

        if preset_id:
            preset = resolve_screener_preset(preset_id)
            if preset is None:
                raise HTTPException(404, f"Preset Screener inconnu : {preset_id}")
            return convert_screener_config_to_backtest(
                {
                    "rules": preset.get("rules") or [],
                    "sort_by": preset.get("sort_by") or "roic_pct",
                    "sort_dir": preset.get("sort_dir") or "desc",
                },
                name=str(preset.get("name") or preset.get("label") or preset_id),
            )

        if isinstance(raw_cfg, dict):
            return convert_screener_config_to_backtest(raw_cfg, name=str(body.get("name") or "Filtre actif du Screener"))

        raise HTTPException(400, "Fournissez `saved_screener_id`, `preset_id` ou `screener_config`.")

    try:
        return await asyncio.to_thread(_run)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/backtest/run")
async def run_backtest_endpoint(
    body: dict[str, Any] = Body(...),
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    """Exécute un backtest complet (Technique, Fondamental Point-in-Time ou Mix Hybride)."""
    raw_bench = str(body.get("benchmark_symbol") or "").strip() or None
    resolved_bench_sym, bench_label = await _resolve_and_ensure_benchmark(settings, raw_bench)

    def _run() -> dict[str, Any]:
        db_path = warehouse_db_path(settings)
        u_in = body.get("universe") if isinstance(body.get("universe"), dict) else body
        universe_type = str(u_in.get("universe_type") or "symbols").strip().lower()
        raw_syms = u_in.get("symbols")
        if isinstance(raw_syms, str):
            sym_list = [s.strip() for s in raw_syms.replace(";", ",").split(",") if s.strip()]
        elif isinstance(raw_syms, list):
            sym_list = [str(s).strip() for s in raw_syms if str(s).strip()]
        else:
            sym_list = []

        max_syms = max(1, min(200, int(body.get("max_symbols") or 80)))
        resolved_syms, universe_label = resolve_universe_symbols(
            db_path,
            user_id=user.id,
            universe_type=universe_type,
            symbols=sym_list,
            watchlist_id=str(u_in.get("watchlist_id") or "").strip() or None,
            index_code=str(u_in.get("index_code") or "").strip() or None,
            countries=u_in.get("countries") if isinstance(u_in.get("countries"), list) else None,
            exchanges=u_in.get("exchanges") if isinstance(u_in.get("exchanges"), list) else None,
            max_symbols=max_syms,
        )
        if not resolved_syms:
            raise ValueError(
                "Aucun titre de l'univers sélectionné ne dispose d'historique de cours dans l'entrepôt local. "
                "Vérifiez le ticker ou synchronisez d'abord la liste/indice."
            )

        with sessions() as db:
            custom_formulas, _, custom_names = _load_user_custom_formulas(db, user.id)

        strat_raw = body.get("strategy") if isinstance(body.get("strategy"), dict) else body
        initial_capital = max(100.0, min(100_000_000.0, float(body.get("initial_capital") or 10_000.0)))
        fees_bps = max(0.0, min(500.0, float(body.get("fees_bps") if body.get("fees_bps") is not None else 10.0)))
        slippage_bps = max(0.0, min(500.0, float(body.get("slippage_bps") if body.get("slippage_bps") is not None else 5.0)))
        execution_timing = "same_close" if str(body.get("execution_timing") or "next_open") == "same_close" else "next_open"
        start_date = str(body.get("start_date") or "").strip()[:10] or None
        end_date = str(body.get("end_date") or "").strip()[:10] or None
        use_adjusted = bool(body.get("use_adjusted_prices", True))
        convert_eur = bool(body.get("convert_to_eur", False))
        annual_lag = max(0, min(365, int(body.get("annual_lag_days") if body.get("annual_lag_days") is not None else 90)))
        quarterly_lag = max(0, min(180, int(body.get("quarterly_lag_days") if body.get("quarterly_lag_days") is not None else 45)))

        result = run_backtest_from_warehouse(
            db_path,
            symbols=resolved_syms,
            strategy_cfg=strat_raw,
            start_date=start_date,
            end_date=end_date,
            benchmark_symbol=resolved_bench_sym,
            initial_capital=initial_capital,
            fees_bps=fees_bps,
            slippage_bps=slippage_bps,
            execution_timing=execution_timing,
            use_adjusted_prices=use_adjusted,
            convert_to_eur=convert_eur,
            annual_lag_days=annual_lag,
            quarterly_lag_days=quarterly_lag,
            custom_formulas=custom_formulas,
            custom_names=custom_names,
            inspect_symbol=str(body.get("inspect_symbol") or "").strip() or None,
        )
        result["universe_label"] = universe_label
        result["benchmark_label"] = bench_label
        result["survivorship_notice"] = (
            "Univers évalué sur les constituants présents dans l'entrepôt local (attention au biais du survivant sur longue période)."
            if len(resolved_syms) > 1
            else None
        )

        strategy_id = str(body.get("strategy_id") or "").strip() or None
        strategy_name = str(body.get("strategy_name") or "").strip() or f"Backtest {result['mode'].capitalize()}"
        if bool(body.get("save_run", True)):
            run_id = save_backtest_run(
                db_path,
                user_id=user.id,
                strategy_id=strategy_id,
                strategy_name=strategy_name,
                mode=result["mode"],
                engine_used=result["engine_used"],
                universe_label=universe_label,
                symbols_count=len(resolved_syms),
                start_date=result["start_date"],
                end_date=result["end_date"],
                summary=result["summary"],
                config=result["normalized_config"],
                full_payload=result,
            )
            result["run_id"] = run_id

        if strategy_id:
            with backtest_user_lock(user.id), sessions() as db:
                st_row = db.execute(
                    select(FinanceBacktestStrategy).where(
                        FinanceBacktestStrategy.id == strategy_id,
                        FinanceBacktestStrategy.user_id == user.id,
                    )
                ).scalar_one_or_none()
                if st_row is not None:
                    st_row.last_summary_json = result["summary"]
                    st_row.updated_at = now()
                    db.commit()
                    _list_and_sync_strategies(db, user.id, settings)

        return result

    try:
        return await asyncio.to_thread(_run)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/backtest/sweep")
async def run_backtest_sweep_endpoint(
    body: dict[str, Any] = Body(...),
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    """Exécute une grille de sensibilité 2D (`param_x × param_y`) sous VectorBT PRO."""
    raw_bench = str(body.get("benchmark_symbol") or "").strip() or None
    resolved_bench_sym, _ = await _resolve_and_ensure_benchmark(settings, raw_bench)

    def _run() -> dict[str, Any]:
        db_path = warehouse_db_path(settings)
        u_in = body.get("universe") if isinstance(body.get("universe"), dict) else body
        raw_syms = u_in.get("symbols")
        sym_list = (
            [s.strip() for s in raw_syms.split(",") if s.strip()]
            if isinstance(raw_syms, str)
            else [str(s).strip() for s in (raw_syms or []) if str(s).strip()]
        )
        resolved_syms, universe_label = resolve_universe_symbols(
            db_path,
            user_id=user.id,
            universe_type=str(u_in.get("universe_type") or "symbols"),
            symbols=sym_list,
            watchlist_id=str(u_in.get("watchlist_id") or "").strip() or None,
            index_code=str(u_in.get("index_code") or "").strip() or None,
            max_symbols=60,
        )
        if not resolved_syms:
            raise ValueError("Aucun titre valide avec historique EOD pour lancer la grille 2D.")
        with sessions() as db:
            custom_formulas, _, custom_names = _load_user_custom_formulas(db, user.id)
        strat_raw = body.get("strategy") if isinstance(body.get("strategy"), dict) else {}
        res = run_backtest_sweep_2d(
            db_path,
            symbols=resolved_syms,
            strategy_cfg=strat_raw,
            param_x=str(body.get("param_x") or "fast_sma"),
            values_x=[float(x) for x in (body.get("values_x") or [])],
            param_y=str(body.get("param_y") or "slow_sma"),
            values_y=[float(y) for y in (body.get("values_y") or [])],
            start_date=str(body.get("start_date") or "").strip()[:10] or None,
            end_date=str(body.get("end_date") or "").strip()[:10] or None,
            benchmark_symbol=resolved_bench_sym,
            initial_capital=float(body.get("initial_capital") or 10_000.0),
            fees_bps=float(body.get("fees_bps") if body.get("fees_bps") is not None else 10.0),
            slippage_bps=float(body.get("slippage_bps") if body.get("slippage_bps") is not None else 5.0),
            custom_formulas=custom_formulas,
        )
        res["universe_label"] = universe_label
        return res

    try:
        return await asyncio.to_thread(_run)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.get("/backtest/strategies")
async def list_backtest_strategies_endpoint(
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    def _run() -> dict[str, Any]:
        with backtest_user_lock(user.id), sessions() as db:
            return {"items": _list_and_sync_strategies(db, user.id, settings)}

    return await asyncio.to_thread(_run)


@router.post("/backtest/strategies", status_code=201)
async def create_backtest_strategy_endpoint(
    body: dict[str, Any] = Body(...),
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    name = str(body.get("name") or "").strip()[:120]
    if not name:
        raise HTTPException(400, "Veuillez donner un nom à votre stratégie.")

    def _run() -> dict[str, Any]:
        raw_cfg = body.get("config") if isinstance(body.get("config"), dict) else {}
        norm_cfg = normalize_strategy_config(raw_cfg)
        # Conserver aussi les préférences d'univers optionnelles à côté des règles
        full_cfg = {**norm_cfg}
        if isinstance(raw_cfg.get("universe"), dict):
            full_cfg["universe"] = raw_cfg["universe"]
        if isinstance(raw_cfg.get("execution"), dict):
            full_cfg["execution"] = raw_cfg["execution"]

        with backtest_user_lock(user.id), sessions() as db:
            item = FinanceBacktestStrategy(
                user_id=user.id,
                name=name,
                category=str(body.get("category") or "Mes stratégies").strip()[:80] or "Mes stratégies",
                mode=norm_cfg["mode"],
                description=str(body.get("description") or "").strip()[:500],
                is_pinned=bool(body.get("is_pinned", False)),
                config_json=full_cfg,
                last_summary_json=body.get("last_summary") if isinstance(body.get("last_summary"), dict) else None,
            )
            db.add(item)
            db.commit()
            db.refresh(item)
            items = _list_and_sync_strategies(db, user.id, settings)
            return {"item": _serialize_strategy(item), "items": items}

    try:
        return await asyncio.to_thread(_run)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.patch("/backtest/strategies/{strategy_id}")
async def update_backtest_strategy_endpoint(
    strategy_id: str,
    body: dict[str, Any] = Body(...),
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    def _run() -> dict[str, Any]:
        with backtest_user_lock(user.id), sessions() as db:
            item = db.execute(
                select(FinanceBacktestStrategy).where(
                    FinanceBacktestStrategy.id == strategy_id,
                    FinanceBacktestStrategy.user_id == user.id,
                )
            ).scalar_one_or_none()
            if item is None:
                raise HTTPException(404, "Stratégie introuvable.")
            if "name" in body:
                nm = str(body["name"] or "").strip()[:120]
                if not nm:
                    raise ValueError("Le nom de la stratégie ne peut pas être vide.")
                item.name = nm
            if "category" in body:
                item.category = str(body["category"] or "Mes stratégies").strip()[:80] or "Mes stratégies"
            if "description" in body:
                item.description = str(body["description"] or "").strip()[:500]
            if "is_pinned" in body:
                item.is_pinned = bool(body["is_pinned"])
            if "config" in body and isinstance(body["config"], dict):
                norm_cfg = normalize_strategy_config(body["config"])
                full_cfg = {**norm_cfg}
                if isinstance(body["config"].get("universe"), dict):
                    full_cfg["universe"] = body["config"]["universe"]
                if isinstance(body["config"].get("execution"), dict):
                    full_cfg["execution"] = body["config"]["execution"]
                item.config_json = full_cfg
                item.mode = norm_cfg["mode"]
            item.updated_at = now()
            db.commit()
            db.refresh(item)
            items = _list_and_sync_strategies(db, user.id, settings)
            return {"item": _serialize_strategy(item), "items": items}

    try:
        return await asyncio.to_thread(_run)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.delete("/backtest/strategies/{strategy_id}", status_code=204)
async def delete_backtest_strategy_endpoint(
    strategy_id: str,
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> Response:
    def _run() -> bool:
        with backtest_user_lock(user.id), sessions() as db:
            item = db.execute(
                select(FinanceBacktestStrategy).where(
                    FinanceBacktestStrategy.id == strategy_id,
                    FinanceBacktestStrategy.user_id == user.id,
                )
            ).scalar_one_or_none()
            if item is None:
                return False
            db.delete(item)
            db.commit()
            _list_and_sync_strategies(db, user.id, settings)
            return True

    deleted = await asyncio.to_thread(_run)
    if not deleted:
        raise HTTPException(404, "Stratégie introuvable.")
    return Response(status_code=204)


@router.get("/backtest/runs")
async def list_backtest_runs_endpoint(
    limit: int = Query(25, ge=1, le=100),
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    return await asyncio.to_thread(
        lambda: {"items": list_backtest_runs(warehouse_db_path(settings), user.id, limit=limit)}
    )


@router.get("/backtest/runs/{run_id}")
async def get_backtest_run_detail_endpoint(
    run_id: str,
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    detail = await asyncio.to_thread(get_backtest_run_detail, warehouse_db_path(settings), user.id, run_id)
    if detail is None:
        raise HTTPException(404, "Exécution de backtest introuvable.")
    return detail


@router.post("/backtest/inspect")
async def inspect_backtest_symbol_endpoint(
    body: dict[str, Any] = Body(...),
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
) -> dict[str, Any]:
    """Retourne les courbes explicatives (Cours + Overlays + Sous-panneaux des critères) d'un titre précis."""
    symbol = str(body.get("symbol") or "").strip().upper()
    curve_dates = body.get("dates")
    if not symbol or not isinstance(curve_dates, list) or not curve_dates:
        raise HTTPException(400, "Paramètres `symbol` et `dates` requis.")

    def _run() -> dict[str, Any]:
        db_path = warehouse_db_path(settings)
        canon = resolve_canonical_symbol(db_path, symbol) or symbol
        with sessions() as db:
            custom_formulas, _, custom_names = _load_user_custom_formulas(db, user.id)
        strat_raw = body.get("strategy") if isinstance(body.get("strategy"), dict) else {}
        cfg = normalize_strategy_config(strat_raw)
        panel = build_panel_from_warehouse(
            db_path,
            symbols=[canon],
            strategy_cfg=cfg,
            start_date=str(curve_dates[0])[:10],
            end_date=str(curve_dates[-1])[:10],
            use_adjusted_prices=bool(body.get("use_adjusted_prices", True)),
            custom_formulas=custom_formulas,
        )
        trades_in = body.get("trades") if isinstance(body.get("trades"), list) else []
        return build_strategy_inspection_payload(
            panel,
            cfg,
            curve_dates=[str(d)[:10] for d in curve_dates],
            trades_list=trades_in,
            target_symbol=canon,
            custom_names=custom_names,
        )

    try:
        return await asyncio.to_thread(_run)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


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
        custom_formulas, _, _ = _load_user_custom_formulas(db, ctx.user_id)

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
