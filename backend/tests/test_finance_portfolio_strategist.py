"""Tests unitaires hors-ligne pour `finance_portfolio_strategist.py` (Grand Stratège Neon)."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import httpx

from app.config import Settings
from app.finance_portfolio import add_portfolio_holding, create_user_portfolio
from app.finance_portfolio_strategist import DEFAULT_STRATEGIST_MODEL, chat_portfolio_strategist
from app.finance_warehouse import init_warehouse, upsert_screener_snapshots, warehouse_db_path


def _seed_strategist_db(db_path: Path) -> None:
    init_warehouse(db_path)
    rows = [
        ("SAN.PA", "Sanofi", "France", "europe", "Healthcare", 98.0, 12.0, 22.0, 17.0, 4.1, 86.0),
        ("TTE.PA", "TotalEnergies", "France", "europe", "Energy", 60.0, 8.2, 24.0, 16.5, 5.1, 82.0),
        ("ASML.AS", "ASML Holding", "Pays-Bas", "europe", "Technology", 700.0, 25.0, 6.0, 33.0, 1.1, 88.0),
        ("JNJ.US", "Johnson & Johnson", "États-Unis", "north_america", "Healthcare", 152.0, 15.0, 11.0, 18.0, 3.3, 91.0),
    ]
    upsert_screener_snapshots(
        db_path,
        [
            {
                "symbol": sym,
                "eod_ticker": sym,
                "yahoo_symbol": sym,
                "asset_type": "stock",
                "name": name,
                "exchange": sym.split(".")[-1],
                "country": country,
                "market_zone": mz,
                "currency": "EUR",
                "sector": sec,
                "price": px,
                "pe_ttm": pe,
                "mos_intrinsic_pct": mos,
                "roic_pct": roic,
                "op_margin_pct": 19.0,
                "dividend_yield_pct": dy,
                "piotroski_f": 8.0,
                "net_debt_ebitda": 0.8,
                "fcf_yield_pct": 6.4,
                "has_fundamentals": 1,
                "metrics_json": json.dumps(
                    {
                        "__v": 6,
                        "avg_turnover_3m_eur": 90_000_000,
                        "div_safety_score": safety,
                        "div_consecutive_growth_years": 28,
                        "div_payments_per_year": 4,
                        "fcf_payout_pct": 45.0,
                    }
                ),
            }
            for sym, name, country, mz, sec, px, pe, mos, roic, dy, safety in rows
        ],
    )


def test_strategist_react_loop_with_neon_and_tools(tmp_path: Path, monkeypatch: Any) -> None:
    settings = Settings(_env_file=None, app_data_dir=tmp_path, google_api_key="test-key-offline")
    db_path = warehouse_db_path(settings)
    _seed_strategist_db(db_path)

    pocket = create_user_portfolio(db_path, "u_strat", name="PEA Principal", account_type="pea", cash_balance=6000.0)
    pid = pocket["id"]
    add_portfolio_holding(db_path, "u_strat", pid, symbol="ASML.AS", quantity=10.0, avg_cost=650.0)

    captured_models: list[str] = []
    call_counter = {"n": 0}

    async def fake_post_chat_completion(
        _settings: Any,
        payload: dict[str, Any],
        *,
        client: Any = None,
        extra_headers: Any = None,
    ) -> httpx.Response:
        captured_models.append(str(payload.get("model") or ""))
        call_counter["n"] += 1
        if call_counter["n"] == 1:
            # Tour 1 : Gemini 4 Neon appelle `simulate_portfolio_architecture` avec thought_signature
            body = {
                "id": "resp_1",
                "object": "chat.completion",
                "model": DEFAULT_STRATEGIST_MODEL,
                "choices": [
                    {
                        "index": 0,
                        "finish_reason": "tool_calls",
                        "message": {
                            "role": "assistant",
                            "content": "",
                            "tool_calls": [
                                {
                                    "id": "call_0",
                                    "type": "function",
                                    "thought_signature": "sig-neon-test",
                                    "function": {
                                        "name": "simulate_portfolio_architecture",
                                        "arguments": json.dumps(
                                            {
                                                "expand_existing": True,
                                                "total_capital_eur": 3000.0,
                                                "target_lines": 2,
                                                "pea_only": True,
                                                "exclude_held": True,
                                                "sector_weights": {"Technology": 50, "Healthcare": 25, "Energy": 25},
                                            }
                                        ),
                                    },
                                }
                            ],
                        },
                    }
                ],
            }
            return httpx.Response(200, json=body)

        # Tour 2 : Vérifier que le résultat de l'outil ET thought_signature ont bien été transmis
        msgs = payload.get("messages") or []
        assert any(m.get("role") == "tool" and "SAN.PA" in str(m.get("content")) for m in msgs)
        assistant_msgs = [m for m in msgs if m.get("role") == "assistant" and m.get("tool_calls")]
        assert assistant_msgs[0]["tool_calls"][0]["thought_signature"] == "sig-neon-test"

        final_md = (
            "### Diagnostic & Proposition\n"
            "Votre PEA est concentré à 100 % en Technologie (`ASML.AS`). Je complète avec la Santé et l'Énergie à bon prix.\n\n"
            "```json\n"
            + json.dumps(
                {
                    "quick_replies": [
                        {"label": "Passer à 4 500 €", "prompt": "Monte le budget à 4 500 € sur ces deux secteurs."}
                    ],
                    "proposed_allocations": [
                        {
                            "symbol": "SAN.PA",
                            "pocket_id": pid,
                            "amount_eur": 1500,
                            "rationale": "Santé défensive, PER 12x, décote VI +22%",
                            "buy_zone": "Achat immédiat (< 102 €)",
                        },
                        {
                            "symbol": "TTE.PA",
                            "pocket_id": pid,
                            "amount_eur": 1500,
                            "rationale": "Rendement 5,1 %, Sûreté V2 82/100",
                            "buy_zone": "Bon prix (< 62 €)",
                        },
                    ],
                }
            )
            + "\n```"
        )
        body2 = {
            "id": "resp_2",
            "object": "chat.completion",
            "model": DEFAULT_STRATEGIST_MODEL,
            "choices": [
                {
                    "index": 0,
                    "finish_reason": "stop",
                    "message": {"role": "assistant", "content": final_md},
                }
            ],
        }
        return httpx.Response(200, json=body2)

    import app.google_cloud as gc_mod

    monkeypatch.setattr(gc_mod, "has_llm_access", lambda _s: True)
    monkeypatch.setattr(gc_mod, "post_chat_completion", fake_post_chat_completion)

    out = asyncio.run(
        chat_portfolio_strategist(
            settings,
            None,
            "u_strat",
            messages=[{"role": "user", "content": "Comment placer 3 000 € de mon PEA intelligemment ?"}],
            portfolio_id=pid,
        )
    )

    assert out["model"] == DEFAULT_STRATEGIST_MODEL
    assert captured_models == [DEFAULT_STRATEGIST_MODEL, DEFAULT_STRATEGIST_MODEL]
    assert "Architecture & Simulation" in out["tool_badges"]
    assert "```json" not in out["markdown"]
    assert len(out["quick_replies"]) == 1
    assert len(out["proposed_allocations"]) == 2
    assert out["simulation"] is not None
    assert out["simulation"]["delta_annual_dividend_eur"] > 100.0


def test_strategist_run_quant_risk_check_handles_list_methods_and_dict_weights(tmp_path: Path, monkeypatch):
    """Régression : `run_portfolio_optimization` renvoie `methods` en liste et `weights` en dict."""
    import app.finance_portfolio_strategist as strat_mod

    settings = Settings(_env_file=None, app_data_dir=tmp_path / "app", finance_data_dir=tmp_path / "fin", demo_mode=False)
    db_path = warehouse_db_path(settings)

    def _fake_opt(_db_path, _uid, *, portfolio_id="all", lookback="3y"):
        return {
            "portfolio_id": portfolio_id,
            "lookback": lookback,
            "observations": 252,
            "total_eligible_eur": 12000.0,
            "methods": [
                {
                    "id": "current",
                    "label": "Portefeuille Actuel",
                    "expected_return_pct": 8.1,
                    "volatility_pct": 14.2,
                    "sharpe": 0.45,
                    "max_drawdown_pct": -18.5,
                    "dividend_yield_pct": 3.2,
                    "effective_n": 3.5,
                    "weights": {"AI.PA": 40.0, "TTE.PA": 35.0, "SAN.PA": 25.0},
                },
                {
                    "id": "hrp",
                    "label": "Hierarchical Risk Parity (HRP)",
                    "expected_return_pct": 8.6,
                    "volatility_pct": 12.1,
                    "sharpe": 0.58,
                    "max_drawdown_pct": -14.2,
                    "dividend_yield_pct": 3.4,
                    "effective_n": 4.0,
                    "weights": {"AI.PA": 34.0, "SAN.PA": 36.0, "TTE.PA": 30.0},
                },
            ],
        }

    monkeypatch.setattr(strat_mod, "run_portfolio_optimization", _fake_opt)
    tool_out, badge = asyncio.run(
        strat_mod._run_strategist_tool(
            "run_quant_risk_check",
            {"lookback": "3y"},
            ctx=strat_mod.FinanceToolContext(settings=settings, sessions=None, user_id="u_strat"),
            db_path=db_path,
            user_id="u_strat",
            portfolio_id="all",
            last_builder_lines=[],
        )
    )

    assert badge == "Optimiseur Quant (HRP / Markowitz)"
    assert tool_out["current_portfolio"]["sharpe"] == 0.45
    assert set(tool_out["methods"].keys()) == {"current", "hrp"}
    assert list(tool_out["methods"]["hrp"]["weights"].keys())[0] == "SAN.PA"
