"""Tests backend pour le mode BD & Storyboard et les routes Nano Banana 3 (Vertex AI)."""

from __future__ import annotations

import base64
import json
from pathlib import Path

import httpx

from app import comic_studio, providers
from app.config import Settings
from tests.test_api import authenticated_client

_MINI_PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\nIDATx\x9cc\x00\x01"
    b"\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
)
_MINI_PNG_DATA_URL = "data:image/png;base64," + base64.b64encode(_MINI_PNG).decode("ascii")


def _settings(tmp_path: Path, **overrides) -> Settings:
    defaults = dict(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path / 'test.db'}",
        upload_dir=tmp_path / "uploads",
        app_data_dir=tmp_path / "app_data",
        brain_data_dir=tmp_path / "brain_data",
        finance_data_dir=tmp_path / "finance_data",
        demo_mode=False,
        google_cloud_mode="gemini_api",
        google_api_key="AIza-test-key",
        ideogram_api_key="",
        cors_origins="http://testserver",
    )
    defaults.update(overrides)
    return Settings(**defaults)


def test_compile_comic_prompt_preserves_default_do_dont_and_silent_mode():
    prompt, neg = comic_studio.compile_comic_prompt(
        title="Le chat trader",
        layout="strip-3",
        language="fr",
        characters=[{"name": "Milo", "appearance": "chat roux avec cravate verte"}],
        panels=[
            {
                "shot": "Plan moyen",
                "description": "Milo fixe un écran boursier avec de grands yeux ronds.",
                "dialogue": "J'ai tout misé sur les croquettes !",
                "caption": "Lundi matin, 9h00",
                "sfx": "CLIC!",
            }
        ],
    )
    assert "Le chat trader" in prompt
    assert "contours noirs nets à épaisseur modulée" in prompt
    assert "expressions faciales exagérées" in prompt
    assert "Milo : chat roux avec cravate verte" in prompt
    assert 'Bulle : "J\'ai tout misé sur les croquettes !"' in prompt
    assert 'Cartouche : "Lundi matin, 9h00"' in prompt
    assert 'Onomatopée : "CLIC!"' in prompt
    assert "décor hospitalier" in neg
    assert "photoréaliste" in neg

    silent_prompt, silent_neg = comic_studio.compile_comic_prompt(
        title="Gag muet",
        layout="single",
        language="none",
        panels=[{"shot": "Gros plan", "description": "Regard consterné.", "dialogue": "Ne doit pas apparaître"}],
    )
    assert "AUCUNE bulle de dialogue" in silent_prompt
    assert "Ne doit pas apparaître" not in silent_prompt
    assert "bulles de dialogue" in silent_neg


def test_comic_storyboard_and_render_endpoints(tmp_path: Path, monkeypatch):
    settings = _settings(tmp_path)

    async def fake_post_chat(settings, payload, timeout=60.0):
        story = {
            "title": "Café du matin",
            "characters": [{"name": "Léo", "appearance": "développeur ébouriffé, pull jaune"}],
            "panels": [
                {
                    "shot": "Plan moyen",
                    "description": "Léo verse son café à côté de la tasse, yeux mi-clos.",
                    "dialogue": "Tout va bien.",
                    "caption": "7h05",
                    "sfx": "PLOUF!",
                },
                {
                    "shot": "Gros plan",
                    "description": "Le chat observe la flaque d'un air jugemental.",
                    "dialogue": "Encore un lundi…",
                    "caption": "",
                    "sfx": "",
                },
            ],
        }
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(story)}}]})

    captured: dict = {}

    async def fake_generate_image(settings, prompt, aspect_ratio="1:1", negative_prompt=None, model="ideogram", **kwargs):
        captured.update({"prompt": prompt, "aspect_ratio": aspect_ratio, "negative_prompt": negative_prompt, "model": model, **kwargs})
        return _MINI_PNG, "image/png"

    monkeypatch.setattr(comic_studio, "post_chat_completion", fake_post_chat)
    monkeypatch.setattr(providers, "generate_image", fake_generate_image)

    with authenticated_client(settings) as client:
        headers = {"Origin": "http://testserver"}

        sb = client.post(
            "/api/images/comic/storyboard",
            json={"idea": "Un dev fatigué renverse son café", "layout": "strip-3", "tone": "humor", "language": "fr"},
            headers=headers,
        )
        assert sb.status_code == 200, sb.text
        sb_data = sb.json()
        assert sb_data["title"] == "Café du matin"
        assert len(sb_data["panels"]) == 2
        assert "compiled_prompt" in sb_data
        assert "décor hospitalier" in sb_data["negative_prompt"]

        # L'utilisateur édite le storyboard avant le rendu
        sb_data["panels"][0]["dialogue"] = "C'est parfaitement maîtrisé !"
        rendered = client.post(
            "/api/images/comic/render",
            json={
                "title": sb_data["title"],
                "layout": "strip-3",
                "aspect_ratio": "16:9",
                "language": "fr",
                "model": "google/gemini-nano-banana-3",
                "characters": sb_data["characters"],
                "panels": sb_data["panels"],
                "image_size": "2K",
                "thinking_level": "HIGH",
            },
            headers=headers,
        )
        assert rendered.status_code == 201, rendered.text
        res = rendered.json()
        assert res["edit_action"] == "comic"
        assert res["filename"].startswith("comic-")
        assert "C'est parfaitement maîtrisé !" in captured["prompt"]
        assert captured["image_size"] == "2K"
        assert captured["thinking_level"] == "HIGH"

        # Vérification persistance galerie
        gallery = client.get("/api/images")
        assert gallery.status_code == 200
        assert any(item["id"] == res["id"] for item in gallery.json())


def test_nb3_decompose_layers_upscale_8k_and_svg_without_ideogram_key(tmp_path: Path, monkeypatch):
    # Aucune clé Ideogram : uniquement Google Cloud Vertex/Gemini activé !
    settings = _settings(tmp_path, ideogram_api_key="")

    async def fake_generate_image(settings, prompt, aspect_ratio="1:1", negative_prompt=None, model="ideogram", **kwargs):
        out_meta = kwargs.get("out_metadata")
        if kwargs.get("edit_action") == "decompose_layers" and isinstance(out_meta, dict):
            out_meta["layers"] = [(_MINI_PNG, "image/png"), (_MINI_PNG, "image/png"), (_MINI_PNG, "image/png")]
        return _MINI_PNG, "image/png"

    async def fake_nb3_upscale(settings, reference_image, *, resolution_tier="4K", prompt=None, thinking_level="MEDIUM"):
        assert resolution_tier == "8K"
        return _MINI_PNG, "image/png"

    async def fake_nb3_svg(settings, operation, *, prompt="", reference_image=None, aspect_ratio="auto", thinking_level="MEDIUM"):
        return b'<svg xmlns="http://www.w3.org/2000/svg"><g><text>OK</text></g></svg>', "image/svg+xml"

    monkeypatch.setattr(providers, "generate_image", fake_generate_image)
    monkeypatch.setattr(providers, "upscale_image_with_nb3", fake_nb3_upscale)
    monkeypatch.setattr(providers, "generate_svg_with_nb3", fake_nb3_svg)

    with authenticated_client(settings) as client:
        headers = {"Origin": "http://testserver"}

        # 1. /api/images/upscale-models expose nano-banana-3 quand Google Cloud est actif
        up_models = client.get("/api/images/upscale-models")
        assert up_models.status_code == 200
        assert any(m["id"] == "nano-banana-3" for m in up_models.json())

        # 2. Décomposition en calques RGBA via NB3
        dec = client.post(
            "/api/images",
            json={
                "model": "google/gemini-nano-banana-3",
                "edit_action": "decompose_layers",
                "reference_image_data": _MINI_PNG_DATA_URL,
                "aspect_ratio": "1:1",
            },
            headers=headers,
        )
        assert dec.status_code == 201, dec.text
        dec_data = dec.json()
        assert dec_data["edit_action"] == "decompose_layers"
        assert len(dec_data["layers"]) == 3

        # 3. Upscale 8K via Nano Banana 3 sans clé Ideogram
        up = client.post(
            "/api/images/upscale",
            json={
                "model": "nano-banana-3",
                "resolution_tier": "8K",
                "reference_image_data": _MINI_PNG_DATA_URL,
                "thinking_level": "HIGH",
            },
            headers=headers,
        )
        assert up.status_code == 201, up.text
        assert "8K" in up.json()["prompt"]

        # 4. SVG en calques via Nano Banana 3 sans clé Ideogram + CSP sandbox sur /file
        svg = client.post(
            "/api/images/svg",
            json={
                "engine": "nano-banana-3",
                "operation": "generate",
                "prompt": "Un logo géométrique moderne",
                "aspect_ratio": "1:1",
            },
            headers=headers,
        )
        assert svg.status_code == 201, svg.text
        svg_id = svg.json()["id"]
        svg_file = client.get(f"/api/images/{svg_id}/file")
        assert svg_file.status_code == 200
        assert "sandbox" in svg_file.headers.get("content-security-policy", "")
        assert svg_file.headers.get("x-content-type-options") == "nosniff"
