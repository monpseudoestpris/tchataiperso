"""Tests unitaires du moteur Sprout `finance_slides.py` et de la migration `0052`."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

from app import finance_slides
from app.config import Settings
from app.google_cloud import ProviderError


def _sample_dossier() -> dict:
    return {
        "symbol": "MC.PA",
        "currency": "EUR",
        "reporting_currency": "EUR",
        "header": {
            "name": "LVMH Moët Hennessy Louis Vuitton",
            "sector": "Consumer Cyclical",
            "industry": "Luxury Goods",
            "country": "France",
            "price": 680.5,
            "description": "Leader mondial du luxe (mode, maroquinerie, vins & spiritueux, joaillerie).",
        },
        "capital_valuation": {
            "market_cap": 340_000_000_000,
            "pe_ttm": 22.4,
            "ev_ebitda": 13.8,
            "p_fcf": 24.1,
            "dividend_yield_pct": 1.9,
            "net_debt_ebitda": 0.6,
            "target_price": 760.0,
        },
        "intrinsic_valuation": {
            "summary": {
                "corrected": {
                    "weighted_iv": 745.0,
                    "margin_of_safety_pct": 8.7,
                    "valid_models_count": 11,
                }
            }
        },
        "performance_risk": {
            "return_1y_pct": -6.2,
            "return_5y_pct": 54.3,
            "max_drawdown_pct": -28.4,
            "volatility_pct": 24.5,
        },
        "uncle_stock_scores": {
            "summary": {
                "uncle_stock_score": 78,
                "quality_score": 86,
                "financial_health_score": 82,
                "value_score": 61,
            }
        },
        "ih_score": {"score": 7.5, "max_score": 9, "label": "Très bon"},
        "piotroski": {"score": 7, "max_score": 9},
        "altman": {"score": 4.2, "zone": "Sûre"},
        "annual_tables": {
            "years": ["2020", "2021", "2022", "2023", "2024"],
            "activity": [{"key": "revenue", "values": [44.6, 64.2, 79.2, 86.2, 84.7]}],
            "profitability": [{"key": "roce", "values": [14.2, 22.1, 24.8, 25.1, 23.0]}],
            "cashflow": [{"key": "fcf", "values": [6.1, 13.5, 10.1, 8.1, 10.5]}],
        },
    }


def test_validate_slide_request_accepts_valid_and_rejects_invalid():
    assert finance_slides.validate_slide_request(" mc.pa ", 2, "sketchnote_fun") == (
        "MC.PA",
        2,
        "sketchnote_fun",
    )
    assert finance_slides.validate_slide_request("AAPL.US", 1, "comics_pop") == (
        "AAPL.US",
        1,
        "comics_pop",
    )
    assert finance_slides.validate_slide_request("NVDA.US", 5, "whiteboard_markers") == (
        "NVDA.US",
        5,
        "whiteboard_markers",
    )

    with pytest.raises(ValueError, match="Symbole"):
        finance_slides.validate_slide_request("", 2, "sketchnote_fun")
    with pytest.raises(ValueError, match="nombre de slides"):
        finance_slides.validate_slide_request("MC.PA", 0, "sketchnote_fun")
    with pytest.raises(ValueError, match="nombre de slides"):
        finance_slides.validate_slide_request("MC.PA", 6, "sketchnote_fun")
    with pytest.raises(ValueError, match="Style"):
        finance_slides.validate_slide_request("MC.PA", 2, "inconnu")


def test_extract_compact_dossier_context_merges_all_sources():
    moat = SimpleNamespace(
        moat_rating="wide",
        moat_score=91,
        strengths=["Marques patrimoniales", "Pricing power"],
        weaknesses=["Exposition Chine"],
        summary_markdown="Avantage concurrentiel très large.",
    )
    news = [
        SimpleNamespace(
            search_query="LVMH actualités",
            company_name="LVMH",
            summary_markdown="Croissance résiliente sur la maroquinerie.",
            articles=[{"title": "Résultats solides", "snippet": "Marge en hausse."}],
        )
    ]
    web = [{"title": "Outlook 2026", "snippet": "Reprise attendue en Asie."}]

    ctx = finance_slides.extract_compact_dossier_context(
        _sample_dossier(),
        moat=moat,
        news_items=news,
        web_results=web,
    )
    assert ctx["symbol"] == "MC.PA"
    assert ctx["scores"]["uncle_stock_score"] == 78
    assert ctx["scores"]["ih_score"] == "7.5/9"
    assert ctx["intrinsic"]["margin_of_safety_pct"] == 8.7
    assert ctx["annual_5y"]["years"] == ["2020", "2021", "2022", "2023", "2024"]
    assert ctx["moat"]["rating"] == "wide"
    assert len(ctx["news"]) == 2
    assert len(ctx["web_perspectives"]) == 1
    assert len(ctx["sources_used"]) == 4


@pytest.mark.anyio
async def test_collect_stock_slide_context_matches_real_dossier_signature_and_orm_models(monkeypatch):
    import inspect
    from sqlalchemy.orm import sessionmaker
    from app.finance_dossier import get_financial_dossier as real_get_dossier
    from app.models import Base, FinanceQuarterlyReport, FinanceStockMoat, FinanceStockNews, User

    real_sig = inspect.signature(real_get_dossier)
    captured: list[tuple] = []

    async def _checked_get_dossier(*args, **kwargs):
        real_sig.bind(*args, **kwargs)  # Fails immediately if signature drifts
        captured.append((args, kwargs))
        return _sample_dossier()

    monkeypatch.setattr(finance_slides, "get_financial_dossier", _checked_get_dossier)

    eng = sa.create_engine("sqlite:///:memory:")
    Base.metadata.create_all(eng)
    SessionLocal = sessionmaker(bind=eng)
    with SessionLocal() as db:
        u = User(username="sigcheck", password_hash="x", is_admin=True, active=True)
        db.add(u)
        db.flush()
        db.add(FinanceStockMoat(user_id=u.id, symbol="MC.PA", company_name="LVMH", moat_rating="wide", moat_score=90))
        db.add(
            FinanceStockNews(
                user_id=u.id,
                symbol="MC.PA",
                company_name="LVMH",
                search_query="LVMH news",
                summary_markdown="Synthèse actu",
                articles=[{"title": "T1 solide", "snippet": "CA en hausse"}],
            )
        )
        db.add(
            FinanceQuarterlyReport(
                user_id=u.id,
                symbol="MC.PA",
                company_name="LVMH",
                title="Rapport Q3",
                period_label="Q3 2026",
                summary_markdown="Marges stables",
            )
        )
        db.commit()

        settings = Settings(_env_file=None, demo_mode=True)
        ctx = await finance_slides.collect_stock_slide_context(
            db, settings, u.id, "MC.PA", include_web_search=False
        )
        assert len(captured) == 1
        assert ctx["moat"]["rating"] == "wide"
        assert len(ctx["news"]) == 2
        assert len(ctx["reports"]) == 1
        assert ctx["reports"][0]["period"] == "Q3 2026"


def test_extract_compact_dossier_context_real_prod_shape_nvidia():
    """Vérifie l'extraction exacte du cours, scores et courbes sur le format réel de get_financial_dossier."""
    prod_dossier = {
        "symbol": "NVDA.US",
        "currency": "USD",
        "reporting_currency": "USD",
        "header": {
            "name": "NVIDIA Corporation",
            "market_cap": 3_400_000_000_000,
            "dividend_yield_pct": 0.03,
            "sector": "Technology",
            "industry": "Semiconductors",
            "ih_score": 8.2,
            "ih_quality": "Excellente",
            "description": "Leader mondial des GPU et de l'infrastructure IA.",
        },
        "performance_chart": [
            {"date": "2025-11-30", "price": 138.2, "adj_price": 138.2},
            {"date": "2025-12-14", "price": 142.85, "adj_price": 142.85},
        ],
        "capital_valuation": {
            "pe_ttm": 48.5,
            "pe_forward": 31.2,
            "ev_ebitda": 40.1,
            "op_margin_ttm": 62.4,
            "net_margin_ttm": 55.1,
        },
        "performance": {
            "horizons": [
                {"label": "1A", "return_pct": 145.2},
                {"label": "5A", "return_pct": 1950.0},
            ]
        },
        "risk": {"5y": {"max_drawdown_pct": -66.3, "volatility_pct": 52.1}},
        "stakeholders": {"analysts": {"target_price": 175.0, "rating": "Strong Buy"}},
        "intrinsic_valuation": {
            "available": True,
            "current_price": 142.85,
            "summary": {
                "corrected": {
                    "intrinsic_value": 158.4,
                    "price_to_iv": 0.90,
                    "margin_of_safety_pct": 9.8,
                    "weight_used": 24,
                }
            },
        },
        "uncle_stock_scores": {
            "available": True,
            "summary": {"uncle_stock_score": 84},
            "items": [
                {"id": "quality", "available": True, "verified": {"display_value": "92/100"}},
                {"id": "financial_health", "available": True, "verified": {"display_value": "89/100"}},
            ],
        },
        "annual_tables": {
            "years": ["2021", "2022", "2023", "2024", "2025"],
            "summary": [
                {"key": "sales", "label": "Chiffre d'affaires", "values": [16.7, 26.9, 27.0, 60.9, 130.5]},
                {"key": "free_cash_flow", "label": "Free Cash Flow", "values": [4.7, 8.1, 3.8, 27.0, 60.8]},
            ],
            "profitability": [
                {"key": "roce", "label": "ROCE", "values": [24.0, 35.1, 14.2, 68.5, 92.4]},
            ],
            "ih_score": {"latest_score": 8.2, "quality_label": "Excellente"},
            "piotroski": {"latest_score": 8},
            "altman": {"latest_score": 52.4},
        },
    }
    ctx = finance_slides.extract_compact_dossier_context(prod_dossier)
    assert ctx["price"] == 142.85
    assert ctx["price_date"] == "2025-12-14"
    assert ctx["market_cap"] == 3_400_000_000_000
    assert ctx["valuation"]["forward_pe"] == 31.2
    assert ctx["valuation"]["target_price"] == 175.0
    assert ctx["intrinsic"]["weighted_iv"] == 158.4
    assert ctx["performance_risk"]["perf_1y_pct"] == 145.2
    assert ctx["performance_risk"]["max_drawdown_pct"] == -66.3
    assert ctx["scores"]["ih_score"] == "8.2/9"
    assert ctx["scores"]["piotroski"] == "8/9"
    assert ctx["scores"]["quality"] == "92/100"
    assert ctx["annual_5y"]["series"]["Chiffre d'affaires"][-1] == 130.5
    assert ctx["annual_5y"]["series"]["ROCE %"][-1] == 92.4


def test_parse_neon_slide_plan_handles_valid_fenced_and_malformed_json():
    ctx = finance_slides.extract_compact_dossier_context(_sample_dossier())
    fenced = '```json\n' + json.dumps(
        {
            "slides": [
                {
                    "slide_number": 1,
                    "role": "fundamentals_evolution",
                    "title": "LVMH — Fondamentaux",
                    "subtitle": "Cours 680,5 €",
                    "brief_markdown": "- CA 84,7 Md€\n- PER 22,4x",
                    "visual_elements": ["Mini-graphe CA 5 ans"],
                },
                {
                    "slide_number": 2,
                    "role": "scores_pros_cons_outlook",
                    "title": "LVMH — Scores & Perspectives",
                    "subtitle": "Uncle Stock 78/100",
                    "brief_markdown": "- Les + : Moat large\n- Les - : Chine",
                    "visual_elements": ["Jauges scores"],
                },
            ]
        }
    ) + "\n```"

    slides = finance_slides.parse_neon_slide_plan(fenced, 2, ctx)
    assert len(slides) == 2
    assert slides[0]["title"] == "LVMH — Fondamentaux"
    assert slides[1]["slide_number"] == 2

    fallback = finance_slides.parse_neon_slide_plan("NOT JSON AT ALL", 1, ctx)
    assert len(fallback) == 1
    assert fallback[0]["role"] == "one_pager"
    assert "MC.PA" in fallback[0]["title"]


def test_compile_nb3_slide_prompt_includes_style_figures_and_instruction():
    prompt = finance_slides.compile_nb3_slide_prompt(
        {
            "title": "LVMH — Fondamentaux",
            "subtitle": "PER 22,4x",
            "brief_markdown": "CA 84,7 Md€, ROCE 23 %",
            "visual_elements": ["Post-it vert"],
        },
        style_preset="sketchnote_fun",
        company_name="LVMH",
        symbol="MC.PA",
        slide_number=1,
        total_slides=2,
        instruction="Mettre plus en avant le dividende",
    )
    assert "sketchnote" in prompt.lower()
    assert "CA 84,7 Md€, ROCE 23 %" in prompt
    assert "Mettre plus en avant le dividende" in prompt
    assert "8% safe breathing margin" in prompt
    assert "SYNTHETIC CHARTS & TABLES" in prompt
    assert "hand-sketched SYNTHETIC CHARTS" in prompt
    assert "compact SYNTHETIC TABLES" in prompt


@pytest.mark.anyio
async def test_synthesize_slides_with_neon_prefers_neon_and_falls_back(monkeypatch):
    ctx = finance_slides.extract_compact_dossier_context(_sample_dossier())
    called_models: list[str] = []

    class _FakeResp:
        def __init__(self, status_code: int, body: dict):
            self.status_code = status_code
            self.is_success = 200 <= status_code < 300
            self._body = body
            self.text = json.dumps(body)

        def json(self):
            return self._body

    async def _fake_post(_settings, payload, client=None):
        called_models.append(payload["model"])
        if payload["model"] == "google/gemini-helium":
            return _FakeResp(429, {"error": "quota"})
        return _FakeResp(
            200,
            {
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "slides": [
                                        {
                                            "slide_number": 1,
                                            "role": "one_pager",
                                            "title": "LVMH Express",
                                            "subtitle": "Synthèse",
                                            "brief_markdown": "PER 22,4x",
                                            "visual_elements": ["Post-it"],
                                        }
                                    ]
                                }
                            )
                        }
                    }
                ]
            },
        )

    monkeypatch.setattr(finance_slides, "post_chat_completion", _fake_post)
    settings = Settings(_env_file=None, demo_mode=False)
    slides, model_used = await finance_slides.synthesize_slides_with_neon(
        settings, ctx, slide_count=1, style_preset="sketchnote_fun"
    )
    assert called_models == ["google/gemini-helium", "google/gemini-3.5-flash-lite"]
    assert model_used == "google/gemini-3.5-flash-lite"
    assert len(slides) == 1
    assert slides[0]["title"] == "LVMH Express"


@pytest.mark.anyio
async def test_render_slide_image_nb3_uses_2k_high_and_falls_back_on_429(monkeypatch):
    calls: list[dict] = []

    async def _fake_gen(_settings, prompt, **kwargs):
        calls.append({"prompt": prompt, **kwargs})
        if kwargs.get("model") == finance_slides.PREFERRED_IMAGE_MODEL:
            raise ProviderError("HTTP 429 resource_exhausted")
        return b"\x89PNG\r\n\x1a\nfake", "image/png"

    monkeypatch.setattr(finance_slides.providers, "generate_image", _fake_gen)
    monkeypatch.setattr(finance_slides, "_RETRY_BACKOFF_SCALE", 0.0)
    settings = Settings(_env_file=None, demo_mode=False)

    content, mime, model_used = await finance_slides.render_slide_image_nb3(
        settings,
        "Prompt test",
        style_preset="whiteboard_markers",
    )
    assert content.startswith(b"\x89PNG")
    assert mime == "image/png"
    assert model_used == finance_slides.FALLBACK_IMAGE_MODEL
    assert calls[0]["model"] == "google/gemini-nano-banana-3"
    assert calls[0]["aspect_ratio"] == "16:9"
    assert calls[0]["image_size"] == "2K"
    assert calls[0]["thinking_level"] == "HIGH"


def test_build_slides_pdf_bytes_creates_valid_pdf(tmp_path: Path):
    slide_spec = {"title": "Test", "subtitle": "Sub", "brief_markdown": "- CA 10 Md€"}
    png1 = finance_slides.build_demo_slide_png(
        slide_spec, style_preset="sketchnote_fun", symbol="MC.PA", company_name="LVMH", slide_number=1, total_slides=2
    )
    png2 = finance_slides.build_demo_slide_png(
        slide_spec, style_preset="comics_pop", symbol="MC.PA", company_name="LVMH", slide_number=2, total_slides=2
    )
    p1 = tmp_path / "s1.png"
    p2 = tmp_path / "s2.png"
    p1.write_bytes(png1)
    p2.write_bytes(png2)

    pdf = finance_slides.build_slides_pdf_bytes([p1, p2], "Fiche LVMH")
    assert pdf.startswith(b"%PDF-")
    assert len(pdf) > 1000

    with pytest.raises(ValueError, match="Aucune image"):
        finance_slides.build_slides_pdf_bytes([], "Vide")


def test_migration_0052_roundtrip():
    mig_path = Path(__file__).resolve().parents[1] / "migrations" / "versions" / "0052_add_finance_stock_slide_decks.py"
    spec = importlib.util.spec_from_file_location("mig0052_test", mig_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    eng = sa.create_engine("sqlite:///:memory:")
    with eng.begin() as conn:
        conn.execute(sa.text("CREATE TABLE users (id VARCHAR(36) PRIMARY KEY)"))
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            mod.upgrade()
            assert "finance_stock_slide_decks" in set(sa.inspect(conn).get_table_names())
            mod.downgrade()
            assert "finance_stock_slide_decks" not in set(sa.inspect(conn).get_table_names())
            mod.upgrade()
            assert "finance_stock_slide_decks" in set(sa.inspect(conn).get_table_names())
