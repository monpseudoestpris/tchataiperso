"""Tests des outils Finance d'écriture et du moteur de niveaux d'achat (`T1`)."""

from __future__ import annotations

import asyncio
import datetime
import math
from pathlib import Path

from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.config import Settings
from app.finance_buy_levels import compute_batch_buy_levels, compute_stock_buy_levels
from app.finance_chat_tools import (
    FINANCE_CHAT_TOOLS,
    FinanceToolContext,
    execute_finance_tool,
)
from app.finance_warehouse import (
    upsert_eod_bars,
    upsert_instrument,
    upsert_screener_snapshots,
    warehouse_db_path,
)
from app.finance_write_tools import FINANCE_WRITE_CHAT_TOOLS
from app.models import (
    Base,
    FinanceCustomIndicator,
    FinanceSavedScreener,
    FinanceWatchlist,
    FinanceWatchlistItem,
    User,
)


def _settings_for(tmp_path: Path) -> Settings:
    return Settings(
        _env_file=None,
        app_data_dir=tmp_path / "app_data",
        finance_data_dir=tmp_path / "finance_data",
        demo_mode=False,
    )


def _make_wave_bars(count: int = 280, *, base_price: float = 120.0, drop_last: int = 0) -> list[dict]:
    """Génère une série OHLCV réaliste avec oscillations (pivots/supports/résistances)."""
    start = datetime.date(2024, 9, 1)
    bars: list[dict] = []
    for i in range(count):
        trend = i * 0.14
        wave = 7.0 * math.sin(i * 0.25)
        c = max(15.0, base_price + trend + wave)
        if drop_last > 0 and i >= count - drop_last:
            c = max(15.0, c - (i - (count - drop_last) + 1) * 2.8)
        bars.append(
            {
                "date": (start + datetime.timedelta(days=i)).isoformat(),
                "open": round(c - 0.4, 2),
                "high": round(c + 1.8, 2),
                "low": round(max(1.0, c - 1.7), 2),
                "close": round(c, 2),
                "adjusted_close": round(c, 2),
                "volume": 420_000,
            }
        )
    return bars


def _setup_env(tmp_path: Path) -> tuple[Settings, sessionmaker]:
    settings = _settings_for(tmp_path)
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

    with SessionLocal() as db:
        db.add_all(
            [
                User(id="user-a", username="alice", password_hash="x", is_admin=False),
                User(id="user-b", username="bob", password_hash="x", is_admin=False),
            ]
        )
        db.commit()

    db_path = warehouse_db_path(settings)
    bars_ai = _make_wave_bars(280, base_price=150.0, drop_last=6)
    bars_mc = _make_wave_bars(280, base_price=600.0, drop_last=0)

    upsert_instrument(db_path, {"symbol": "AI.PA", "eod_ticker": "AI.PA", "long_name": "Air Liquide", "exchange": "PA", "country": "France", "sector": "Materials", "currency": "EUR"})
    upsert_instrument(db_path, {"symbol": "MC.PA", "eod_ticker": "MC.PA", "long_name": "LVMH", "exchange": "PA", "country": "France", "sector": "Consumer Cyclical", "currency": "EUR"})
    upsert_eod_bars(db_path, "AI.PA", bars_ai, source="eodhd")
    upsert_eod_bars(db_path, "MC.PA", bars_mc, source="eodhd")

    upsert_screener_snapshots(
        db_path,
        [
            {
                "symbol": "AI.PA",
                "eod_ticker": "AI.PA",
                "yahoo_symbol": "AI.PA",
                "asset_type": "stock",
                "name": "Air Liquide",
                "exchange": "PA",
                "country": "France",
                "market_zone": "eurozone",
                "currency": "EUR",
                "sector": "Materials",
                "cap_category": "Large-Cap",
                "indices_csv": "CAC40,STOXX600",
                "market_cap": 95_000_000_000.0,
                "price": bars_ai[-1]["close"],
                "pe_ttm": 22.5,
                "roic_pct": 12.4,
                "piotroski_f": 7,
                "ih_score": 78.0,
                "mos_intrinsic_pct": 18.5,
                "rsi_14": 34.0,
                "sma20": 176.0,
                "sma50": 172.0,
                "sma200": 165.0,
                "supertrend_dir": 1,
                "has_fundamentals": 1,
                "bars_count": len(bars_ai),
                "bars_date": bars_ai[-1]["date"],
                "computed_at": "2026-12-02T10:00:00Z",
            },
            {
                "symbol": "MC.PA",
                "eod_ticker": "MC.PA",
                "yahoo_symbol": "MC.PA",
                "asset_type": "stock",
                "name": "LVMH",
                "exchange": "PA",
                "country": "France",
                "market_zone": "eurozone",
                "currency": "EUR",
                "sector": "Consumer Cyclical",
                "cap_category": "Large-Cap",
                "indices_csv": "CAC40,STOXX600",
                "market_cap": 320_000_000_000.0,
                "price": bars_mc[-1]["close"],
                "pe_ttm": 24.0,
                "roic_pct": 16.0,
                "piotroski_f": 8,
                "ih_score": 82.0,
                "mos_intrinsic_pct": 10.0,
                "rsi_14": 58.0,
                "sma20": 635.0,
                "sma50": 625.0,
                "sma200": 610.0,
                "supertrend_dir": 1,
                "has_fundamentals": 1,
                "bars_count": len(bars_mc),
                "bars_date": bars_mc[-1]["date"],
                "computed_at": "2026-12-02T10:00:00Z",
            },
        ],
    )
    return settings, SessionLocal


def test_write_tool_schemas_flat_and_readonly_list_intact():
    assert len(FINANCE_CHAT_TOOLS) == 9
    assert len(FINANCE_WRITE_CHAT_TOOLS) == 6
    for tool in FINANCE_WRITE_CHAT_TOOLS:
        raw = str(tool)
        assert "$defs" not in raw
        assert "anyOf" not in raw
        assert tool["type"] == "function"


def test_compute_stock_and_batch_buy_levels_deterministic(tmp_path: Path):
    settings, _ = _setup_env(tmp_path)
    res = compute_stock_buy_levels(settings, "AI.PA", timeframe="day")

    assert res["symbol"] == "AI.PA"
    assert res["name"] == "Air Liquide"
    assert res["current_price"] > 0
    assert res["trend"]["atr_14"] > 0
    assert len(res["buy_zones"]) >= 1
    first_zone = res["buy_zones"][0]
    assert first_zone["entry_low"] <= first_zone["entry_mid"] <= first_zone["entry_high"]

    risk = res["risk_plan"]
    assert risk["stop_loss"] < risk["reference_entry"]
    assert risk["targets"]["target_2r"] > risk["reference_entry"]
    assert risk["targets"]["target_3r"] > risk["targets"]["target_2r"]
    assert res["fundamentals"]["mos_intrinsic_pct"] == 18.5
    assert res["fundamentals"]["intrinsic_value_avg"] is not None

    batch = compute_batch_buy_levels(settings, ["AI.PA", "UNKNOWN.XX"], timeframe="week")
    assert batch["count"] == 2
    assert batch["items"][0]["symbol"] == "AI.PA"
    assert "error" in batch["items"][1]


def test_save_list_update_screener_and_user_isolation(tmp_path: Path):
    settings, SessionLocal = _setup_env(tmp_path)
    ctx_a = FinanceToolContext(settings=settings, sessions=SessionLocal, user_id="user-a")
    ctx_b = FinanceToolContext(settings=settings, sessions=SessionLocal, user_id="user-b")

    saved_res = asyncio.run(
        execute_finance_tool(
            "finance_save_screener",
            {
                "name": "Repli RSI France Haussier",
                "countries": ["France"],
                "timeframe": "day",
                "rules": [
                    {"kind": "metric", "field": "rsi_14", "op": "lt", "value": 45},
                    {"kind": "metric", "field": "piotroski_f", "op": "gte", "value": 6},
                ],
                "sort_by": "mos_intrinsic_pct",
                "sort_dir": "desc",
                "run_immediately": True,
            },
            ctx_a,
        )
    )
    assert "error" not in saved_res
    screener_info = saved_res["saved_screener"]
    assert screener_info["name"] == "Repli RSI France Haussier"
    assert screener_info["rules_count"] == 2
    assert saved_res["studio_action"]["studio"] == "finance"
    assert saved_res["studio_action"]["tab"] == "screener"
    assert saved_res["screener_results"]["total"] == 1
    assert saved_res["screener_results"]["items"][0]["symbol"] == "AI.PA"

    # Vérifier persistance ORM pour user-a
    with SessionLocal() as db:
        rows_a = list(
            db.scalars(
                select(FinanceSavedScreener).where(
                    FinanceSavedScreener.user_id == "user-a",
                    FinanceSavedScreener.seed_key.is_(None),
                )
            )
        )
        assert len(rows_a) == 1

    # user-b ne voit pas le screener perso de user-a et ne peut pas le modifier
    list_b = asyncio.run(execute_finance_tool("finance_list_saved_screeners", {}, ctx_b))
    assert not any(it["name"] == "Repli RSI France Haussier" for it in list_b["items"])

    upd_b = asyncio.run(
        execute_finance_tool(
            "finance_update_screener",
            {"filter_id": screener_info["id"], "name": "Hacked"},
            ctx_b,
        )
    )
    assert "error" in upd_b

    # user-a peut le mettre à jour
    upd_a = asyncio.run(
        execute_finance_tool(
            "finance_update_screener",
            {
                "filter_id": screener_info["id"],
                "rules": [{"kind": "metric", "field": "piotroski_f", "op": "gte", "value": 7}],
                "run_immediately": True,
            },
            ctx_a,
        )
    )
    assert upd_a["screener_results"]["total"] == 2


def test_create_custom_indicator_and_manage_watchlist(tmp_path: Path):
    settings, SessionLocal = _setup_env(tmp_path)
    ctx_a = FinanceToolContext(settings=settings, sessions=SessionLocal, user_id="user-a")
    ctx_b = FinanceToolContext(settings=settings, sessions=SessionLocal, user_id="user-b")

    ind_res = asyncio.run(
        execute_finance_tool(
            "finance_create_custom_indicator",
            {
                "name": "Spread EMA 20-50",
                "formula": "EMA(20) - EMA(50)",
                "pane": "oscillator",
                "series_type": "histogram",
                "color": "#10b981",
                "guide_lines": [{"value": 0, "color": "#64748b"}],
            },
            ctx_a,
        )
    )
    assert "error" not in ind_res
    assert ind_res["indicator"]["name"] == "Spread EMA 20-50"
    assert ind_res["studio_action"]["tab"] == "chart"

    wl_res = asyncio.run(
        execute_finance_tool(
            "finance_manage_watchlist",
            {
                "action": "add_symbols",
                "list_name": "Opportunités Repli",
                "items": [
                    {"symbol": "AI.PA", "note": "Zone 1: 165-169 | Stop: 158 | TP: 185"},
                ],
            },
            ctx_a,
        )
    )
    assert "error" not in wl_res
    assert wl_res["list"]["name"] == "Opportunités Repli"
    assert wl_res["added"][0]["symbol"] == "AI.PA"
    assert wl_res["studio_action"]["tab"] == "watchlist"

    # Vérifier compute_buy_levels via execute_finance_tool + isolation watchlist user-b
    bl_res = asyncio.run(
        execute_finance_tool(
            "finance_compute_buy_levels",
            {"symbols": ["AI.PA", "MC.PA"], "timeframe": "day"},
            ctx_a,
        )
    )
    assert bl_res["count"] == 2
    assert "AI.PA" in ctx_a.consulted_symbols

    with SessionLocal() as db:
        assert len(list(db.scalars(select(FinanceCustomIndicator).where(FinanceCustomIndicator.user_id == "user-a")))) == 1
        assert len(list(db.scalars(select(FinanceWatchlist).where(FinanceWatchlist.user_id == "user-b")))) == 0
        assert len(list(db.scalars(select(FinanceWatchlistItem).where(FinanceWatchlistItem.user_id == "user-a")))) == 1
