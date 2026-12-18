"""Tests unitaires pour les nouveaux outils Finance (Portefeuilles, Journal Bourse, Fiches Slides)."""

from __future__ import annotations

import asyncio
from pathlib import Path

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.chat_studio_tools import StudioToolContext, execute_chat_studio_tool
from app.config import Settings
from app.finance_chat_tools import (
    FINANCE_CHAT_TOOLS,
    FinanceToolContext,
    execute_finance_tool,
    format_tool_status_label,
)
from app.finance_portfolio import add_portfolio_holding, create_user_portfolio
from app.finance_warehouse import init_warehouse, save_snapshot, warehouse_db_path
from app.models import Base, FinanceStockSlideDeck, User
from app.offline_mode import set_offline_mode


def _make_env(tmp_path: Path):
    db_url = f"sqlite:///{tmp_path / 'test.db'}"
    settings = Settings(
        _env_file=None,
        database_url=db_url,
        app_data_dir=tmp_path / "app_data",
        finance_data_dir=tmp_path / "finance_data",
        demo_mode=True,
    )
    engine = create_engine(db_url, future=True)
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    with sessions() as db:
        u1 = User(username="alice", password_hash="x", is_admin=True)
        u2 = User(username="bob", password_hash="x", is_admin=False)
        db.add_all([u1, u2])
        db.commit()
        db.refresh(u1)
        db.refresh(u2)
        u1_id, u2_id = u1.id, u2.id
    return settings, sessions, u1_id, u2_id


def test_new_finance_tools_registered_and_labeled():
    names = {t["function"]["name"] for t in FINANCE_CHAT_TOOLS}
    assert {"finance_get_portfolios", "finance_get_journal", "finance_get_stock_slides"}.issubset(names)
    assert "Portefeuilles".lower() in format_tool_status_label("finance_get_portfolios", {}).lower()
    assert "Journal".lower() in format_tool_status_label("finance_get_journal", {"category": "press"}).lower()
    assert "Slides".lower() in format_tool_status_label("finance_get_stock_slides", {"symbol": "MC.PA"}).lower()


def test_finance_get_portfolios_isolation_and_offline(tmp_path: Path):
    settings, sessions, u1_id, u2_id = _make_env(tmp_path)
    db_path = warehouse_db_path(settings)
    init_warehouse(db_path)

    p1 = create_user_portfolio(db_path, u1_id, name="PEA Principal", account_type="PEA", currency="EUR", cash_balance=1500.0)
    add_portfolio_holding(db_path, u1_id, p1["id"], symbol="AI.PA", name="Air Liquide", quantity=10, avg_cost=150.0)
    create_user_portfolio(db_path, u2_id, name="CTO Bob", account_type="CTO", currency="EUR", cash_balance=500.0)

    set_offline_mode(settings, True)
    try:
        ctx1 = FinanceToolContext(settings=settings, sessions=sessions, user_id=u1_id)
        res1 = asyncio.run(execute_finance_tool("finance_get_portfolios", {}, ctx1))
        assert "error" not in res1
        assert res1["count"] == 1
        assert res1["portfolios"][0]["name"] == "PEA Principal"
        assert res1["holdings_count"] == 1
        assert res1["holdings"][0]["symbol"] == "AI.PA"
        assert res1["studio_action"]["tab"] == "portfolio"

        # Isolation : Bob ne voit jamais le PEA d'Alice
        ctx2 = FinanceToolContext(settings=settings, sessions=sessions, user_id=u2_id)
        res2 = asyncio.run(execute_finance_tool("finance_get_portfolios", {}, ctx2))
        assert res2["count"] == 1
        assert res2["portfolios"][0]["name"] == "CTO Bob"
    finally:
        set_offline_mode(settings, False)


def test_finance_get_journal_offline_cache_and_refresh_guard(tmp_path: Path):
    settings, sessions, u1_id, _ = _make_env(tmp_path)
    db_path = warehouse_db_path(settings)
    init_warehouse(db_path)

    save_snapshot(
        db_path,
        f"__JOURNAL__:{u1_id}",
        "clair",
        "bourse_journal",
        None,
        {
            "generated_at": "2026-12-18T08:00:00+00:00",
            "sections": {
                "companies_news": [
                    {"title_fr": "Air Liquide accélère dans l'hydrogène", "symbol": "AI.PA", "source": "EODHD"}
                ],
                "indices_news": [],
                "press_news": [{"title_fr": "CAC 40 en hausse", "source": "Les Échos"}],
                "advisory_news": [{"title_fr": "Conseil gérant qualité", "source": "Investir"}],
            },
            "stats": {"companies_count": 1, "press_count": 1, "advisory_count": 1},
        },
    )

    set_offline_mode(settings, True)
    try:
        ctx = FinanceToolContext(settings=settings, sessions=sessions, user_id=u1_id)
        res_cached = asyncio.run(execute_finance_tool("finance_get_journal", {"category": "all"}, ctx))
        assert "error" not in res_cached
        assert res_cached["offline"] is True
        assert res_cached["from_cache"] is True
        assert len(res_cached["sections"]["companies_news"]) == 1
        assert res_cached["studio_action"]["tab"] == "journal"

        res_refresh = asyncio.run(execute_finance_tool("finance_get_journal", {"refresh": True}, ctx))
        assert res_refresh.get("code") == "OFFLINE_MODE"
    finally:
        set_offline_mode(settings, False)


def test_finance_get_stock_slides_isolation(tmp_path: Path):
    settings, sessions, u1_id, u2_id = _make_env(tmp_path)
    with sessions() as db:
        db.add(
            FinanceStockSlideDeck(
                user_id=u1_id,
                symbol="MC.PA",
                company_name="LVMH",
                slide_count=2,
                style_preset="sketchnote_fun",
                status="ready",
                slides_json=[{"index": 1, "title": "Moat Luxe"}],
            )
        )
        db.commit()

    ctx1 = FinanceToolContext(settings=settings, sessions=sessions, user_id=u1_id)
    res1 = asyncio.run(execute_finance_tool("finance_get_stock_slides", {"symbol": "MC.PA"}, ctx1))
    assert res1["count"] == 1
    assert res1["decks"][0]["company_name"] == "LVMH"

    ctx2 = FinanceToolContext(settings=settings, sessions=sessions, user_id=u2_id)
    res2 = asyncio.run(execute_finance_tool("finance_get_stock_slides", {}, ctx2))
    assert res2["count"] == 0


def test_studio_finance_supports_new_tabs_and_images_comic(tmp_path: Path):
    settings, sessions, u1_id, _ = _make_env(tmp_path)
    sctx = StudioToolContext(settings=settings, sessions=sessions, user_id=u1_id)

    for tab in ("cockpit", "journal", "portfolio", "portfolio_generator", "backtest"):
        res = asyncio.run(execute_chat_studio_tool("studio_finance", {"tab": tab}, sctx))
        assert res.get("opened") is True
        assert res.get("tab") == tab

    res_comic = asyncio.run(
        execute_chat_studio_tool("studio_images", {"operation": "open_studio", "mode": "comic", "prompt": "BD espace"}, sctx)
    )
    assert "error" not in res_comic
    assert res_comic["ui_action"]["tab"] == "comic"
