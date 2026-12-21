"""Routeur REST du Portefeuille Multi-Poches (AV, PEA, CTO, PER…) et de son Optimiseur."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from pydantic import BaseModel, Field, ValidationError

from ..config import Settings
from ..deps import current_user, get_sessions, get_settings
from ..offline_mode import require_online_mode
from ..finance_dividends import get_stock_dividends
from ..finance_portfolio import (
    add_portfolio_holding,
    compute_portfolio_snapshot,
    create_user_portfolio,
    delete_portfolio_holding,
    delete_user_portfolio,
    list_user_portfolios,
    seed_example_pea_portfolio,
    update_portfolio_holding,
    update_user_portfolio,
)
from ..finance_portfolio_optimizer import run_portfolio_optimization
from ..finance_user_backup import trigger_finance_user_backup_safe
from ..finance_warehouse import warehouse_db_path
from ..models import User

router = APIRouter()


class PortfolioCreateIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    account_type: str = Field(default="cto", max_length=32)
    currency: str = Field(default="EUR", max_length=8)
    cash_balance: float = Field(default=0.0, ge=0.0)
    notes: str = Field(default="", max_length=500)


class PortfolioUpdateIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    account_type: str | None = Field(default=None, max_length=32)
    currency: str | None = Field(default=None, max_length=8)
    cash_balance: float | None = Field(default=None, ge=0.0)
    notes: str | None = Field(default=None, max_length=500)


class HoldingCreateIn(BaseModel):
    symbol: str = Field(default="", max_length=40)
    isin: str = Field(default="", max_length=24)
    name: str = Field(default="", max_length=120)
    asset_type: str = Field(default="", max_length=24)
    quantity: float = Field(..., ge=0.0)
    avg_cost: float | None = Field(default=None, ge=0.0)
    cost_currency: str = Field(default="", max_length=8)
    purchase_date: str | None = Field(default=None, max_length=16)
    manual_price: float | None = Field(default=None, ge=0.0)
    manual_dividend_yield_pct: float | None = Field(default=None, ge=0.0, le=100.0)
    note: str = Field(default="", max_length=300)


class HoldingUpdateIn(BaseModel):
    portfolio_id: str | None = Field(default=None, max_length=64)
    symbol: str | None = Field(default=None, max_length=40)
    name: str | None = Field(default=None, max_length=120)
    isin: str | None = Field(default=None, max_length=24)
    asset_type: str | None = Field(default=None, max_length=24)
    quantity: float | None = Field(default=None, ge=0.0)
    avg_cost: float | None = Field(default=None, ge=0.0)
    cost_currency: str | None = Field(default=None, max_length=8)
    purchase_date: str | None = Field(default=None, max_length=16)
    manual_price: float | None = Field(default=None, ge=0.0)
    manual_dividend_yield_pct: float | None = Field(default=None, ge=0.0, le=100.0)
    note: str | None = Field(default=None, max_length=300)


@router.get("")
async def list_portfolios_endpoint(
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    db_path = warehouse_db_path(settings)
    return {"portfolios": list_user_portfolios(db_path, user.id)}


@router.post("", status_code=201)
async def create_portfolio_endpoint(
    payload: PortfolioCreateIn,
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    db_path = warehouse_db_path(settings)
    try:
        res = create_user_portfolio(
            db_path,
            user.id,
            name=payload.name,
            account_type=payload.account_type,
            currency=payload.currency,
            cash_balance=payload.cash_balance,
            notes=payload.notes,
        )
        trigger_finance_user_backup_safe(db_path, settings.resolved_finance_backup_dir)
        return res
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.get("/snapshot")
async def get_portfolio_snapshot_endpoint(
    portfolio_id: str | None = Query(default="all", max_length=64),
    range_key: str = Query(default="1y", alias="range", max_length=12),
    seed_example: bool = Query(default=False),
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    db_path = warehouse_db_path(settings)
    if seed_example:
        seeded = seed_example_pea_portfolio(db_path, user.id, only_if_first_time=True)
        if seeded is not None:
            trigger_finance_user_backup_safe(db_path, settings.resolved_finance_backup_dir)
    try:
        return compute_portfolio_snapshot(
            db_path,
            user.id,
            portfolio_id=portfolio_id,
            range_key=range_key,
        )
    except KeyError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.post("/seed-example", status_code=201)
async def seed_example_portfolio_endpoint(
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    db_path = warehouse_db_path(settings)
    created = seed_example_pea_portfolio(db_path, user.id, only_if_first_time=False)
    trigger_finance_user_backup_safe(db_path, settings.resolved_finance_backup_dir)
    return created or {}


class BulkHoldingItemIn(BaseModel):
    symbol: str = Field(default="", max_length=40)
    isin: str = Field(default="", max_length=24)
    name: str = Field(default="", max_length=120)
    asset_type: str = Field(default="", max_length=24)
    quantity: float = Field(..., gt=0.0)
    avg_cost: float | None = Field(default=None, ge=0.0)
    cost_currency: str = Field(default="EUR", max_length=8)
    manual_price: float | None = Field(default=None, ge=0.0)
    note: str = Field(default="", max_length=300)


class BulkHoldingsImportIn(BaseModel):
    mode: str = Field(default="merge", pattern="^(merge|replace)$")
    update_cash_balance: float | None = Field(default=None, ge=0.0)
    items: list[BulkHoldingItemIn] = Field(default_factory=list, max_length=200)


@router.post("/import-screenshot/analyze")
async def analyze_portfolio_screenshot_endpoint(
    files: list[UploadFile] = File(default_factory=list),
    raw_text: str = Form(default="", max_length=120_000),
    portfolio_id: str = Form(default="", max_length=64),
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    """Analyse 1 à 10 sources (captures d'écran, PDF, .doc/.docx, .txt/.csv) et/ou texte collé sans modifier la base."""
    from ..finance_portfolio_screenshot_import import (
        MAX_IMPORT_UPLOAD_BYTES,
        MAX_SCREENSHOT_FILES,
        ScreenshotValidationError,
        analyze_portfolio_screenshots,
    )
    from ..google_cloud import ProviderError
    from ..offline_mode import OfflineModeError

    if not files and not (raw_text or "").strip():
        raise HTTPException(
            400,
            "Veuillez fournir au moins une capture, un document (PDF/Word/CSV) ou du texte collé.",
        )
    if len(files) > MAX_SCREENSHOT_FILES:
        raise HTTPException(
            400,
            f"Maximum {MAX_SCREENSHOT_FILES} fichiers par analyse.",
        )

    raw_files: list[tuple[str, bytes]] = []
    for f in files:
        chunk = await f.read(MAX_IMPORT_UPLOAD_BYTES + 1)
        raw_files.append((f.filename or "fichier", chunk))

    try:
        return await analyze_portfolio_screenshots(
            settings,
            user.id,
            raw_files,
            raw_text=raw_text,
            portfolio_id=portfolio_id,
        )
    except OfflineModeError:
        raise
    except ScreenshotValidationError as exc:
        raise HTTPException(exc.status_code, exc.detail) from exc
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from exc


@router.post("/{portfolio_id}/holdings/bulk")
async def bulk_import_holdings_endpoint(
    portfolio_id: str,
    payload: BulkHoldingsImportIn,
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    """Importe en masse les positions validées par l'utilisateur et sauvegarde immédiatement."""
    from ..finance_portfolio_screenshot_import import bulk_import_portfolio_holdings

    db_path = warehouse_db_path(settings)
    try:
        if payload.mode == "replace":
            trigger_finance_user_backup_safe(db_path, settings.resolved_finance_backup_dir)
        res = bulk_import_portfolio_holdings(
            db_path,
            user.id,
            portfolio_id,
            items=[it.model_dump() for it in payload.items],
            mode=payload.mode,
            update_cash_balance=payload.update_cash_balance,
        )
        trigger_finance_user_backup_safe(db_path, settings.resolved_finance_backup_dir)
        return res
    except KeyError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


MAX_PORTFOLIO_IMPORT_JSON_BYTES = 5 * 1024 * 1024


class PortfolioJsonImportIn(BaseModel):
    mode: str = Field(default="merge", pattern="^(merge|replace)$")
    data: dict[str, Any] | list[dict[str, Any]]


@router.get("/export")
async def export_portfolios_json_endpoint(
    portfolio_id: str | None = Query(default="all", max_length=64),
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
):
    """Télécharge un fichier JSON complet des portefeuilles et positions (actif hors-ligne)."""
    import datetime as _dt
    import json as _json
    from fastapi.responses import Response
    from ..finance_portfolio_backup_io import export_user_portfolios_json

    db_path = warehouse_db_path(settings)
    try:
        payload = export_user_portfolios_json(db_path, user.id, portfolio_id=portfolio_id or "all")
    except KeyError as exc:
        raise HTTPException(404, str(exc)) from exc

    today_str = _dt.date.today().isoformat()
    filename = f"clair-portefeuilles-{today_str}.json"
    body = _json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
    return Response(
        content=body,
        media_type="application/json; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
        },
    )


@router.post("/import-json")
async def import_portfolios_json_endpoint(
    request: Request,
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    """Réimporte un fichier JSON sauvegardé (natif ou backup serveur) sans IA, actif hors-ligne."""
    from ..finance_portfolio_backup_io import import_user_portfolios_json

    content_len = request.headers.get("content-length")
    if content_len and content_len.isdigit() and int(content_len) > MAX_PORTFOLIO_IMPORT_JSON_BYTES:
        raise HTTPException(413, "Fichier JSON trop volumineux (maximum 5 Mo).")
    raw_body = await request.body()
    if len(raw_body) > MAX_PORTFOLIO_IMPORT_JSON_BYTES:
        raise HTTPException(413, "Fichier JSON trop volumineux (maximum 5 Mo).")
    try:
        payload = PortfolioJsonImportIn.model_validate_json(raw_body)
    except ValidationError as exc:
        raise HTTPException(422, f"Payload JSON invalide : {exc.errors()[0].get('msg', 'format incorrect')}") from exc

    db_path = warehouse_db_path(settings)
    try:
        if payload.mode == "replace":
            trigger_finance_user_backup_safe(db_path, settings.resolved_finance_backup_dir)
        res = import_user_portfolios_json(db_path, user.id, payload.data, mode=payload.mode)
        trigger_finance_user_backup_safe(db_path, settings.resolved_finance_backup_dir)
        return res
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/sync-prices", dependencies=[Depends(require_online_mode)])
async def sync_portfolio_prices_endpoint(
    portfolio_id: str | None = Query(default="all", max_length=64),
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    """Rafraîchit les cours EOD & historiques de dividendes des positions détenues (borné à 40 titres)."""
    from ..finance import get_financial_dashboard_data

    db_path = warehouse_db_path(settings)
    try:
        snap = compute_portfolio_snapshot(db_path, user.id, portfolio_id=portfolio_id, range_key="1y")
    except KeyError as exc:
        raise HTTPException(404, str(exc)) from exc

    seen: set[str] = set()
    refreshed: list[str] = []
    errors: list[str] = []
    for h in snap["holdings"]:
        sym = str(h.get("eod_ticker") or h.get("symbol") or "").strip().upper()
        if not sym or sym in seen or h.get("manual_price") is not None:
            continue
        seen.add(sym)
        if len(seen) > 40:
            break
        try:
            await get_financial_dashboard_data(settings, sym, range_key="5y")
            await get_stock_dividends(settings, sym, refresh=False)
            refreshed.append(sym)
        except Exception as exc:
            errors.append(f"{sym}: {exc}")

    return {"refreshed_count": len(refreshed), "refreshed": refreshed, "errors": errors[:10]}


@router.patch("/{portfolio_id}")
async def update_portfolio_endpoint(
    portfolio_id: str,
    payload: PortfolioUpdateIn,
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    db_path = warehouse_db_path(settings)
    try:
        res = update_user_portfolio(
            db_path,
            user.id,
            portfolio_id,
            name=payload.name,
            account_type=payload.account_type,
            currency=payload.currency,
            cash_balance=payload.cash_balance,
            notes=payload.notes,
        )
        trigger_finance_user_backup_safe(db_path, settings.resolved_finance_backup_dir)
        return res
    except KeyError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.delete("/{portfolio_id}", status_code=204)
async def delete_portfolio_endpoint(
    portfolio_id: str,
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> None:
    db_path = warehouse_db_path(settings)
    try:
        delete_user_portfolio(db_path, user.id, portfolio_id)
        trigger_finance_user_backup_safe(
            db_path,
            settings.resolved_finance_backup_dir,
            allow_empty_overwrite=True,
        )
    except KeyError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.post("/{portfolio_id}/holdings", status_code=201)
async def add_holding_endpoint(
    portfolio_id: str,
    payload: HoldingCreateIn,
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    db_path = warehouse_db_path(settings)
    try:
        res = add_portfolio_holding(
            db_path,
            user.id,
            portfolio_id,
            symbol=payload.symbol,
            isin=payload.isin,
            name=payload.name,
            asset_type=payload.asset_type,
            quantity=payload.quantity,
            avg_cost=payload.avg_cost,
            cost_currency=payload.cost_currency,
            purchase_date=payload.purchase_date,
            manual_price=payload.manual_price,
            manual_dividend_yield_pct=payload.manual_dividend_yield_pct,
            note=payload.note,
        )
        trigger_finance_user_backup_safe(db_path, settings.resolved_finance_backup_dir)
        return res
    except KeyError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.patch("/holdings/{holding_id}")
async def update_holding_endpoint(
    holding_id: str,
    payload: HoldingUpdateIn,
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    db_path = warehouse_db_path(settings)
    updates = payload.model_dump(exclude_unset=True)
    try:
        res = update_portfolio_holding(db_path, user.id, holding_id, **updates)
        trigger_finance_user_backup_safe(db_path, settings.resolved_finance_backup_dir)
        return res
    except KeyError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.delete("/holdings/{holding_id}", status_code=204)
async def delete_holding_endpoint(
    holding_id: str,
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> None:
    db_path = warehouse_db_path(settings)
    try:
        delete_portfolio_holding(db_path, user.id, holding_id)
        trigger_finance_user_backup_safe(
            db_path,
            settings.resolved_finance_backup_dir,
            allow_empty_overwrite=True,
        )
    except KeyError as exc:
        raise HTTPException(404, str(exc)) from exc


class BlackLittermanViewIn(BaseModel):
    kind: str = Field(default="absolute", pattern="^(absolute|relative)$")
    asset: str = Field(..., min_length=1, max_length=40)
    compare_asset: str | None = Field(default=None, max_length=40)
    expected_return_pct: float = Field(..., ge=-80.0, le=200.0)
    confidence: float = Field(default=0.6, ge=0.05, le=0.99)


class PortfolioOptimizeIn(BaseModel):
    portfolio_id: str | None = Field(default="all", max_length=64)
    lookback: str = Field(default="3y", pattern="^(1y|2y|3y|5y)$")
    risk_free_rate_pct: float = Field(default=3.0, ge=-2.0, le=20.0)
    use_ledoit_wolf: bool = Field(default=True)
    min_weight_pct: float = Field(default=0.0, ge=0.0, le=50.0)
    max_weight_pct: float = Field(default=100.0, ge=5.0, le=100.0)
    kelly_fraction: float = Field(default=0.5, ge=0.1, le=1.0)
    kelly_normalize: bool = Field(default=False)
    bl_views: list[BlackLittermanViewIn] = Field(default_factory=list, max_length=20)
    bl_risk_aversion: float = Field(default=2.5, ge=0.5, le=10.0)
    bl_tau: float = Field(default=0.05, ge=0.005, le=0.5)
    hrp_linkage: str = Field(default="single", pattern="^(single|ward|complete|average)$")


@router.post("/optimize")
async def optimize_portfolio_endpoint(
    payload: PortfolioOptimizeIn,
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    """Calcule les 6 méthodes d'optimisation (Markowitz, Black-Litterman, Kelly, GMV, ERC, HRP) + rééquilibrage."""
    db_path = warehouse_db_path(settings)
    try:
        return run_portfolio_optimization(
            db_path,
            user.id,
            portfolio_id=payload.portfolio_id,
            lookback=payload.lookback,
            risk_free_rate_pct=payload.risk_free_rate_pct,
            use_ledoit_wolf=payload.use_ledoit_wolf,
            min_weight_pct=payload.min_weight_pct,
            max_weight_pct=payload.max_weight_pct,
            kelly_fraction=payload.kelly_fraction,
            kelly_normalize=payload.kelly_normalize,
            bl_views=[v.model_dump() for v in payload.bl_views],
            bl_risk_aversion=payload.bl_risk_aversion,
            bl_tau=payload.bl_tau,
            hrp_linkage=payload.hrp_linkage,
        )
    except KeyError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


class AdvisorAllocationItemIn(BaseModel):
    symbol: str = Field(..., min_length=1, max_length=40)
    pocket_id: str = Field(default="", max_length=64)
    amount_eur: float = Field(..., gt=0.0, le=50_000_000.0)


class AdvisorSimulateIn(BaseModel):
    portfolio_id: str | None = Field(default="all", max_length=64)
    allocations: list[AdvisorAllocationItemIn] = Field(default_factory=list, max_length=40)


class AdvisorAskIn(BaseModel):
    portfolio_id: str | None = Field(default="all", max_length=64)
    deploy_pct: float = Field(default=60.0, ge=5.0, le=100.0)
    custom_budget_eur: float | None = Field(default=None, ge=0.0, le=50_000_000.0)
    pea_only: bool | None = Field(default=None)
    max_per_sector: int = Field(default=1, ge=0, le=12)
    target_lines: int = Field(default=5, ge=2, le=12)
    exclude_overweight_sectors: bool = Field(default=True)
    focus_goal: str = Field(default="balanced", max_length=32)
    question: str = Field(default="", max_length=1500)
    model: str | None = Field(default=None, max_length=120)


@router.get("/advisor/overview")
async def get_portfolio_advisor_overview_endpoint(
    portfolio_id: str | None = Query(default="all", max_length=64),
    deploy_pct: float = Query(default=60.0, ge=5.0, le=100.0),
    custom_budget_eur: float | None = Query(default=None, ge=0.0),
    pea_only: bool | None = Query(default=None),
    max_per_sector: int = Query(default=1, ge=0, le=12),
    target_lines: int = Query(default=5, ge=2, le=12),
    exclude_overweight_sectors: bool = Query(default=True),
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    from ..finance_portfolio_advisor import build_advisor_overview

    db_path = warehouse_db_path(settings)
    try:
        return build_advisor_overview(
            db_path,
            user.id,
            portfolio_id=portfolio_id,
            deploy_pct=deploy_pct,
            custom_budget_eur=custom_budget_eur,
            pea_only=pea_only,
            max_per_sector=max_per_sector,
            target_lines=target_lines,
            exclude_overweight_sectors=exclude_overweight_sectors,
        )
    except KeyError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.post("/advisor/simulate")
async def simulate_portfolio_advisor_endpoint(
    payload: AdvisorSimulateIn,
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    from ..finance_portfolio_advisor import simulate_cash_allocation

    db_path = warehouse_db_path(settings)
    try:
        return simulate_cash_allocation(
            db_path,
            user.id,
            portfolio_id=payload.portfolio_id,
            allocations=[a.model_dump() for a in payload.allocations],
        )
    except KeyError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/advisor/apply")
async def apply_portfolio_advisor_endpoint(
    payload: AdvisorSimulateIn,
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    from ..finance_portfolio_advisor import apply_cash_simulation

    db_path = warehouse_db_path(settings)
    try:
        res = apply_cash_simulation(
            db_path,
            user.id,
            allocations=[a.model_dump() for a in payload.allocations],
        )
        trigger_finance_user_backup_safe(db_path, settings.resolved_finance_backup_dir)
        return res
    except KeyError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/advisor/ask", dependencies=[Depends(require_online_mode)])
async def ask_portfolio_advisor_endpoint(
    payload: AdvisorAskIn,
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    from ..finance_portfolio_ai_agent import ask_portfolio_dividend_advisor
    from ..providers import ProviderError

    try:
        return await ask_portfolio_dividend_advisor(
            settings,
            user.id,
            portfolio_id=payload.portfolio_id,
            deploy_pct=payload.deploy_pct,
            custom_budget_eur=payload.custom_budget_eur,
            pea_only=payload.pea_only,
            max_per_sector=payload.max_per_sector,
            target_lines=payload.target_lines,
            exclude_overweight_sectors=payload.exclude_overweight_sectors,
            focus_goal=payload.focus_goal,
            question=payload.question,
            model_id=payload.model,
        )
    except KeyError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from exc


class BuilderPreviewCountIn(BaseModel):
    pea_only: bool = Field(default=False)
    exclude_held: bool = Field(default=False)
    exclude_symbols: list[str] = Field(default_factory=list, max_length=100)
    dividend_policy: str = Field(default="any", pattern="^(any|dividend|no_dividend)$")
    no_dividend_strict: bool = Field(default=False)
    target_dividend_yield_pct: float | None = Field(default=None, ge=0.0, le=20.0)
    dividend_profile: str = Field(default="", max_length=32)
    min_dividend_yield_pct: float | None = Field(default=None, ge=0.0, le=30.0)
    min_safety_score: float | None = Field(default=None, ge=0.0, le=100.0)
    min_growth_streak_years: int | None = Field(default=None, ge=0, le=100)
    min_chowder_score: float | None = Field(default=None, ge=0.0, le=100.0)
    max_fcf_payout_pct: float | None = Field(default=None, ge=10.0, le=200.0)
    payment_frequency: int | None = Field(default=None, ge=0, le=12)
    min_uncle_score: float | None = Field(default=None, ge=0.0, le=100.0)
    min_ih_score: float | None = Field(default=None, ge=0.0, le=9.0)
    min_piotroski_f: float | None = Field(default=None, ge=0.0, le=9.0)
    min_quality_score: float | None = Field(default=None, ge=0.0, le=100.0)
    min_financial_health_score: float | None = Field(default=None, ge=0.0, le=100.0)
    min_value_score: float | None = Field(default=None, ge=0.0, le=100.0)
    min_mos_pct: float | None = Field(default=None, ge=-100.0, le=95.0)
    max_pe_ttm: float | None = Field(default=None, ge=1.0, le=200.0)


class BuilderGenerateIn(BuilderPreviewCountIn):
    portfolio_id: str | None = Field(default="all", max_length=64)
    expand_existing: bool = Field(default=False)
    total_capital_eur: float = Field(default=10_000.0, ge=200.0, le=100_000_000.0)
    target_lines: int = Field(default=10, ge=2, le=40)
    max_per_sector: int = Field(default=0, ge=0, le=20)
    max_single_stock_pct: float = Field(default=18.0, ge=5.0, le=100.0)
    sector_weights: dict[str, float] = Field(default_factory=dict)
    zone_weights: dict[str, float] = Field(default_factory=dict)
    criteria_weights: dict[str, float] = Field(default_factory=dict)


class BuilderApplyLineIn(BaseModel):
    symbol: str = Field(..., min_length=1, max_length=32)
    amount_eur: float = Field(..., gt=0.0, le=50_000_000.0)
    pocket_id: str | None = Field(default=None, max_length=64)


class BuilderApplyIn(BaseModel):
    mode: str = Field(default="new_pocket", pattern="^(new_pocket|existing_pockets)$")
    pocket_name: str = Field(default="Portefeuille Sur Mesure", min_length=1, max_length=80)
    account_type: str = Field(default="cto", pattern="^(pea|cto|av|per|pee|other)$")
    target_pocket_id: str | None = Field(default=None, max_length=64)
    lines: list[BuilderApplyLineIn] = Field(default_factory=list, max_length=50)


@router.get("/builder/catalog")
async def get_portfolio_builder_catalog_endpoint(
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    from ..finance_portfolio_builder import get_builder_catalog

    db_path = warehouse_db_path(settings)
    return get_builder_catalog(db_path, user.id)


@router.post("/builder/preview-count")
async def preview_portfolio_builder_count_endpoint(
    payload: BuilderPreviewCountIn,
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    from ..finance_portfolio_builder import preview_builder_universe_count

    db_path = warehouse_db_path(settings)
    return preview_builder_universe_count(
        db_path,
        user.id,
        pea_only=payload.pea_only,
        exclude_held=payload.exclude_held,
        exclude_symbols=payload.exclude_symbols,
        dividend_policy=payload.dividend_policy,
        no_dividend_strict=payload.no_dividend_strict,
        target_dividend_yield_pct=payload.target_dividend_yield_pct,
        dividend_profile=payload.dividend_profile,
        min_dividend_yield_pct=payload.min_dividend_yield_pct,
        min_safety_score=payload.min_safety_score,
        min_growth_streak_years=payload.min_growth_streak_years,
        min_chowder_score=payload.min_chowder_score,
        max_fcf_payout_pct=payload.max_fcf_payout_pct,
        payment_frequency=payload.payment_frequency,
        min_uncle_score=payload.min_uncle_score,
        min_ih_score=payload.min_ih_score,
        min_piotroski_f=payload.min_piotroski_f,
        min_quality_score=payload.min_quality_score,
        min_financial_health_score=payload.min_financial_health_score,
        min_value_score=payload.min_value_score,
        min_mos_pct=payload.min_mos_pct,
        max_pe_ttm=payload.max_pe_ttm,
    )


@router.post("/builder/generate")
async def generate_portfolio_builder_endpoint(
    payload: BuilderGenerateIn,
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    from ..finance_portfolio_builder import generate_custom_portfolio

    db_path = warehouse_db_path(settings)
    try:
        return generate_custom_portfolio(
            db_path,
            user.id,
            portfolio_id=payload.portfolio_id,
            expand_existing=payload.expand_existing,
            total_capital_eur=payload.total_capital_eur,
            target_lines=payload.target_lines,
            max_per_sector=payload.max_per_sector,
            pea_only=payload.pea_only,
            exclude_held=payload.exclude_held,
            exclude_symbols=payload.exclude_symbols,
            max_single_stock_pct=payload.max_single_stock_pct,
            sector_weights=payload.sector_weights,
            zone_weights=payload.zone_weights,
            criteria_weights=payload.criteria_weights,
            dividend_policy=payload.dividend_policy,
            no_dividend_strict=payload.no_dividend_strict,
            target_dividend_yield_pct=payload.target_dividend_yield_pct,
            dividend_profile=payload.dividend_profile,
            min_dividend_yield_pct=payload.min_dividend_yield_pct,
            min_safety_score=payload.min_safety_score,
            min_growth_streak_years=payload.min_growth_streak_years,
            min_chowder_score=payload.min_chowder_score,
            max_fcf_payout_pct=payload.max_fcf_payout_pct,
            payment_frequency=payload.payment_frequency,
            min_uncle_score=payload.min_uncle_score,
            min_ih_score=payload.min_ih_score,
            min_piotroski_f=payload.min_piotroski_f,
            min_quality_score=payload.min_quality_score,
            min_financial_health_score=payload.min_financial_health_score,
            min_value_score=payload.min_value_score,
            min_mos_pct=payload.min_mos_pct,
            max_pe_ttm=payload.max_pe_ttm,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/builder/apply")
async def apply_portfolio_builder_endpoint(
    payload: BuilderApplyIn,
    settings: Settings = Depends(get_settings),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    from ..finance_portfolio_builder import apply_generated_portfolio

    db_path = warehouse_db_path(settings)
    try:
        res = apply_generated_portfolio(
            db_path,
            user.id,
            mode=payload.mode,
            pocket_name=payload.pocket_name,
            account_type=payload.account_type,
            target_pocket_id=payload.target_pocket_id,
            lines=[ln.model_dump() for ln in payload.lines],
        )
        trigger_finance_user_backup_safe(db_path, settings.resolved_finance_backup_dir)
        return res
    except KeyError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


class StrategistChatMsgIn(BaseModel):
    role: str = Field(..., pattern="^(user|assistant)$")
    content: str = Field(..., min_length=1, max_length=40000)


class StrategistChatIn(BaseModel):
    portfolio_id: str | None = Field(default="all", max_length=64)
    model: str | None = Field(default=None, max_length=120)
    messages: list[StrategistChatMsgIn] = Field(default_factory=list, max_length=40)


@router.post("/strategist/chat", dependencies=[Depends(require_online_mode)])
async def chat_portfolio_strategist_endpoint(
    payload: StrategistChatIn,
    settings: Settings = Depends(get_settings),
    sessions: Any = Depends(get_sessions),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    """Wizard & Tchat interactif du Grand Stratège (Gemini 4 Neon par défaut + outils Screener/Dossier/Builder/Quant)."""
    from ..finance_portfolio_strategist import chat_portfolio_strategist
    from ..providers import ProviderError

    try:
        return await chat_portfolio_strategist(
            settings,
            sessions,
            user.id,
            messages=[m.model_dump() for m in payload.messages],
            portfolio_id=payload.portfolio_id,
            model_id=payload.model,
        )
    except KeyError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except ProviderError as exc:
        raise HTTPException(502, str(exc)) from exc
