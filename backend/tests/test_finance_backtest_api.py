"""Tests d'intégration des routes `/api/finance/backtest/*`, de l'isolation `user_id` et de l'outil Tchat IA."""

from __future__ import annotations

import asyncio
import datetime
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.auth import hash_password
from app.config import Settings
from app.finance_chat_tools import FinanceToolContext, execute_finance_tool
from app.finance_warehouse import (
    save_snapshot,
    upsert_eod_bars,
    upsert_fundamental_facts,
    upsert_instrument,
    warehouse_db_path,
)
from app.main import create_app
from app.models import Base, User


def _make_env(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        demo_mode=True,
        database_url=f"sqlite:///{tmp_path / 'app.db'}",
        app_data_dir=tmp_path / "data",
        finance_data_dir=tmp_path / "finance_data",
        allowed_origins="http://localhost:3000",
    )
    engine = create_engine(settings.db_url, connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine, expire_on_commit=False)
    with sessions() as db:
        u1 = User(
            username="alice_quant",
            password_hash=hash_password("Password123!Strong"),
            is_admin=True,
            active=True,
        )
        u2 = User(
            username="bob_other",
            password_hash=hash_password("Password123!Strong"),
            is_admin=False,
            active=True,
        )
        db.add_all([u1, u2])
        db.commit()
        db.refresh(u1)
        db.refresh(u2)
        alice_id, bob_id = u1.id, u2.id
    engine.dispose()
    return settings, alice_id, bob_id


def _seed_warehouse(settings: Settings) -> None:
    db_path = warehouse_db_path(settings)
    for sym, drift, ni in (("AI.PA", 0.0011, 220.0), ("SAN.PA", 0.0004, 140.0), ("FCHI.INDX", 0.0006, 0.0)):
        upsert_instrument(
            db_path,
            {"symbol": sym, "eod_ticker": sym, "currency": "EUR", "short_name": sym, "country": "France", "exchange": "INDX" if sym.endswith(".INDX") else "PA"},
        )
        cur = datetime.date(2023, 1, 2)
        bars = []
        for i in range(420):
            while cur.weekday() >= 5:
                cur += datetime.timedelta(days=1)
            px = 100.0 * (1.0 + drift * i)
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
        upsert_eod_bars(db_path, sym, bars, source="eodhd")
        if sym.endswith(".INDX"):
            continue
        series = {
            "TotalRevenue": {"2022-12-31": 1000.0, "2023-12-31": 1150.0},
            "EBIT": {"2022-12-31": ni * 1.3, "2023-12-31": ni * 1.4},
            "NetIncome": {"2022-12-31": ni, "2023-12-31": ni * 1.1},
            "OperatingCashFlow": {"2022-12-31": ni * 1.2, "2023-12-31": ni * 1.25},
            "FreeCashFlow": {"2022-12-31": ni, "2023-12-31": ni * 1.05},
            "StockholdersEquity": {"2022-12-31": 1000.0, "2023-12-31": 1080.0},
            "TotalAssets": {"2022-12-31": 1600.0, "2023-12-31": 1700.0},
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


def _login(client: TestClient, username: str, origin: str) -> dict[str, str]:
    headers = {"Origin": origin}
    r = client.post(
        "/api/auth/login",
        json={"username": username, "password": "Password123!Strong"},
        headers=headers,
    )
    assert r.status_code == 200, r.text
    return headers


def test_backtest_api_crud_run_sweep_and_user_isolation(tmp_path: Path) -> None:
    settings, alice_id, _bob_id = _make_env(tmp_path)
    _seed_warehouse(settings)
    app = create_app(settings)
    origin = settings.origins[0]

    with TestClient(app) as client_a, TestClient(app) as client_b:
        hdrs = _login(client_a, "alice_quant", origin)
        _login(client_b, "bob_other", origin)

        meta = client_a.get("/api/finance/backtest/metadata").json()
        assert meta["engine"]["vbtpro_active"] is True
        assert len(meta["presets"]) >= 6
        assert len(meta["importable_saved_screeners"]) >= 15

        strat_payload = {
            "name": "Ma Stratégie Mix Alice",
            "category": "Quant Perso",
            "is_pinned": True,
            "config": {
                "mode": "hybrid",
                "rebalance_freq": "quarterly",
                "fundamental_rules": [{"left": "roe_pct", "op": "gte", "value": 12.0}],
                "ranking_field": "roe_pct",
                "top_n": 1,
                "entry_rules": [{"left": "close", "op": "gt", "right_field": "sma_20"}],
                "exit_rules": [],
                "risk": {"trailing_stop_pct": 15.0},
            },
        }
        c_res = client_a.post("/api/finance/backtest/strategies", json=strat_payload, headers=hdrs)
        assert c_res.status_code == 201, c_res.text
        strat_id = c_res.json()["item"]["id"]

        # Isolation stricte user_id
        assert client_b.get("/api/finance/backtest/strategies").json()["items"] == []
        assert client_b.delete(f"/api/finance/backtest/strategies/{strat_id}", headers=hdrs).status_code == 404

        run_res = client_a.post(
            "/api/finance/backtest/run",
            json={
                "strategy_id": strat_id,
                "strategy_name": "Ma Stratégie Mix Alice",
                "universe": {"universe_type": "symbols", "symbols": ["AI.PA", "SAN.PA"]},
                "benchmark_symbol": "CAC40",
                "start_date": "2024-01-02",
                "initial_capital": 10_000.0,
                "strategy": strat_payload["config"],
            },
            headers=hdrs,
        )
        assert run_res.status_code == 200, run_res.text
        run_data = run_res.json()
        assert run_data["engine_used"].startswith("vectorbtpro")
        assert run_data["benchmark_label"] == "CAC 40"
        assert run_data["summary"]["final_equity"] > 10_000.0
        run_id = run_data["run_id"]

        assert client_b.get(f"/api/finance/backtest/runs/{run_id}").status_code == 404
        assert client_a.get(f"/api/finance/backtest/runs/{run_id}").status_code == 200

        imp_res = client_a.post(
            "/api/finance/backtest/import-screener",
            json={"saved_screener_id": meta["importable_saved_screeners"][0]["id"]},
            headers=hdrs,
        )
        assert imp_res.status_code == 200, imp_res.text
        assert "config" in imp_res.json()

        # Outil Tchat IA finance_run_backtest
        ctx = FinanceToolContext(settings=settings, sessions=app.state.sessions, user_id=alice_id)
        out = asyncio.run(
            execute_finance_tool(
                "finance_run_backtest",
                {"preset_id": "tech_isopressure_20_50", "symbols": ["AI.PA"], "start_date": "2024-01-02"},
                ctx,
            )
        )
        assert "error" not in out
        assert out["engine_used"].startswith("vectorbtpro")
        assert "sharpe_ratio" in out["summary"]
