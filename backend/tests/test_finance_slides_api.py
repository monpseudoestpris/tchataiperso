"""Tests d'intégration API du router Sprout `/api/finance/slides/*`."""

from __future__ import annotations

import json
from pathlib import Path

from sqlalchemy import select
from starlette.testclient import TestClient

from app.auth import hash_password
from app.config import Settings
from app.google_cloud import ProviderError
from app.main import create_app
from app.models import Base, GeneratedImage, User
from app.routers import finance_slides as slides_router


def _setup_app(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        app_data_dir=tmp_path,
        database_url=f"sqlite:///{tmp_path / 'finance_slides_api.db'}",
        demo_mode=True,
    )
    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)
    with app.state.sessions() as db:
        u1 = User(
            username="alice_fin",
            password_hash=hash_password("AliceFinPass!99"),
            is_admin=True,
            active=True,
        )
        u2 = User(
            username="bob_fin",
            password_hash=hash_password("BobFinPass!99"),
            is_admin=False,
            active=True,
        )
        db.add_all([u1, u2])
        db.commit()
    return app, settings


def _login(client: TestClient, username: str, password: str) -> None:
    r = client.post("/api/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text


def _parse_sse_events(raw_text: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    cur_event = "message"
    for line in raw_text.splitlines():
        if line.startswith("event:"):
            cur_event = line.split(":", 1)[1].strip()
        elif line.startswith("data:"):
            data_str = line.split(":", 1)[1].strip()
            if data_str:
                events.append((cur_event, json.loads(data_str)))
    return events


def _fake_context(symbol: str = "MC.PA") -> dict:
    return {
        "symbol": symbol,
        "company_name": "LVMH",
        "sector": "Consumer Cyclical",
        "currency": "EUR",
        "price": 680.5,
        "market_cap": 340_000_000_000,
        "valuation": {"pe_ttm": 22.4, "dividend_yield_pct": 1.9},
        "intrinsic": {"weighted_iv": 745.0, "margin_of_safety_pct": 8.7},
        "scores": {"uncle_stock_score": 78, "ih_score": "7.5/9"},
        "annual_5y": {"years": ["2020", "2021", "2022", "2023", "2024"], "series": {}},
        "sources_used": ["Dossier monClair (Fondamentaux, Scores & Valorisations)"],
    }


def test_finance_slides_full_lifecycle_bola_pdf_and_cleanup(tmp_path: Path, monkeypatch):
    app, settings = _setup_app(tmp_path)
    origin = settings.origins[0]

    async def _fake_collect(_db, _settings, _user_id, symbol, include_web_search=False):
        return _fake_context(symbol)

    monkeypatch.setattr(slides_router, "collect_stock_slide_context", _fake_collect)

    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client:
        # 1. Auth required
        assert client.get("/api/finance/slides/presets").status_code == 401

        _login(client, "alice_fin", "AliceFinPass!99")

        # 2. Presets
        presets = client.get("/api/finance/slides/presets")
        assert presets.status_code == 200
        pdata = presets.json()
        assert pdata["text_model"] == "google/gemini-4-neon"
        assert pdata["image_model"] == "google/gemini-nano-banana-3"
        assert [s["id"] for s in pdata["styles"]] == ["sketchnote_fun", "comics_pop", "whiteboard_markers"]

        # 3. Validation 422 (hors 1..5 ou style inconnu)
        assert (
            client.post(
                "/api/finance/slides/generate-stream",
                json={"symbol": "MC.PA", "slide_count": 6, "style_preset": "sketchnote_fun"},
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/api/finance/slides/generate-stream",
                json={"symbol": "MC.PA", "slide_count": 0, "style_preset": "sketchnote_fun"},
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/api/finance/slides/generate-stream",
                json={"symbol": "MC.PA", "slide_count": 2, "style_preset": "invalid_style"},
            ).status_code
            == 422
        )

        # 4. Generate 2 slides via SSE
        stream_res = client.post(
            "/api/finance/slides/generate-stream",
            json={
                "symbol": "mc.pa",
                "slide_count": 2,
                "style_preset": "sketchnote_fun",
                "include_web_search": False,
            },
        )
        assert stream_res.status_code == 200
        events = _parse_sse_events(stream_res.text)
        event_names = [e[0] for e in events]
        assert "progress" in event_names
        assert event_names.count("slide") == 2
        assert "done" in event_names

        done_deck = next(d["deck"] for name, d in events if name == "done")
        deck_id = done_deck["id"]
        assert done_deck["symbol"] == "MC.PA"
        assert done_deck["status"] == "ready"
        assert len(done_deck["slides"]) == 2
        img1_id = done_deck["slides"][0]["image_id"]
        img2_id = done_deck["slides"][1]["image_id"]
        assert img1_id and img2_id

        # Image file served properly
        img_resp = client.get(f"/api/images/{img1_id}/file")
        assert img_resp.status_code == 200
        assert img_resp.content.startswith(b"\x89PNG")

        # List & Detail
        listed = client.get("/api/finance/slides?symbol=MC.PA")
        assert listed.status_code == 200
        assert len(listed.json()) == 1
        assert listed.json()[0]["id"] == deck_id

        detail = client.get(f"/api/finance/slides/{deck_id}")
        assert detail.status_code == 200
        assert detail.json()["id"] == deck_id

        # 5. Regenerate slide 1 with edited brief + instruction (replaces old image)
        regen = client.post(
            f"/api/finance/slides/{deck_id}/slides/1/regenerate",
            json={
                "brief_markdown": "## Brief édité\n- PER 22,4x\n- Dividende 1,9 %",
                "instruction": "Ajoute un petit post-it sur le dividende",
                "style_preset": "comics_pop",
            },
        )
        assert regen.status_code == 200
        regen_deck = regen.json()
        new_img1_id = regen_deck["slides"][0]["image_id"]
        assert new_img1_id and new_img1_id != img1_id
        assert regen_deck["slides"][1]["image_id"] == img2_id
        assert "Brief édité" in regen_deck["slides"][0]["brief_markdown"]
        assert regen_deck["style_preset"] == "comics_pop"

        # Old image 1 cleaned up
        with app.state.sessions() as db:
            assert db.scalar(select(GeneratedImage).where(GeneratedImage.id == img1_id)) is None

        # 6. PDF Export
        pdf_res = client.get(f"/api/finance/slides/{deck_id}/pdf")
        assert pdf_res.status_code == 200
        assert pdf_res.content.startswith(b"%PDF-")
        assert "attachment" in pdf_res.headers.get("content-disposition", "")
        assert pdf_res.headers.get("x-content-type-options") == "nosniff"

        # 7. BOLA / Isolation as Bob
        client.post("/api/auth/logout")
        _login(client, "bob_fin", "BobFinPass!99")
        assert client.get("/api/finance/slides?symbol=MC.PA").json() == []
        assert client.get(f"/api/finance/slides/{deck_id}").status_code == 404
        assert (
            client.post(f"/api/finance/slides/{deck_id}/slides/1/regenerate", json={"instruction": "hack"}).status_code
            == 404
        )
        assert client.get(f"/api/finance/slides/{deck_id}/pdf").status_code == 404
        assert client.delete(f"/api/finance/slides/{deck_id}").status_code == 404

        # 8. Delete as Alice cleans up DB + disk files
        client.post("/api/auth/logout")
        _login(client, "alice_fin", "AliceFinPass!99")
        with app.state.sessions() as db:
            img_paths = [
                app.state.upload_dir / rec.storage_name
                for rec in db.scalars(select(GeneratedImage).where(GeneratedImage.id.in_([new_img1_id, img2_id]))).all()
            ]
        assert len(img_paths) == 2
        assert all(p.is_file() for p in img_paths)

        del_res = client.delete(f"/api/finance/slides/{deck_id}")
        assert del_res.status_code == 204
        assert client.get(f"/api/finance/slides/{deck_id}").status_code == 404
        assert all(not p.exists() for p in img_paths)


def test_finance_slides_partial_failure_keeps_slide_1_and_repairs_slide_2(tmp_path: Path, monkeypatch):
    app, settings = _setup_app(tmp_path)
    origin = settings.origins[0]

    async def _fake_collect(_db, _settings, _user_id, symbol, include_web_search=False):
        return _fake_context(symbol)

    call_count = {"n": 0}
    orig_render = slides_router.render_slide_image_nb3

    async def _flaky_render(s, prompt, **kwargs):
        call_count["n"] += 1
        if call_count["n"] == 2:
            raise ProviderError("HTTP 503 temporaire")
        return await orig_render(s, prompt, **kwargs)

    monkeypatch.setattr(slides_router, "collect_stock_slide_context", _fake_collect)
    monkeypatch.setattr(slides_router, "render_slide_image_nb3", _flaky_render)

    with TestClient(app, base_url=origin, headers={"Origin": origin}) as client:
        _login(client, "alice_fin", "AliceFinPass!99")
        res = client.post(
            "/api/finance/slides/generate-stream",
            json={"symbol": "MC.PA", "slide_count": 2, "style_preset": "sketchnote_fun"},
        )
        assert res.status_code == 200
        events = _parse_sse_events(res.text)
        deck = next(d["deck"] for name, d in events if name == "done")
        assert deck["status"] == "partial"
        assert deck["slides"][0]["status"] == "ready"
        assert deck["slides"][1]["status"] == "error"

        # Repair only slide 2
        repaired = client.post(f"/api/finance/slides/{deck['id']}/slides/2/regenerate", json={})
        assert repaired.status_code == 200
        rdeck = repaired.json()
        assert rdeck["status"] == "ready"
        assert rdeck["slides"][0]["image_id"] == deck["slides"][0]["image_id"]
        assert rdeck["slides"][1]["status"] == "ready"
        assert rdeck["slides"][1]["image_id"]
