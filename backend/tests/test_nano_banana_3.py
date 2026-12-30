"""Tests unitaires de l'adaptateur Google Nano Banana 3 (Vertex AI `locations/global`)."""

from __future__ import annotations

import base64
import pytest

from app.config import DEFAULT_IMAGE_MODELS
from app.google_cloud import _google_image_fallback_targets
from app.nano_banana_3 import (
    NANO_BANANA_3_MODEL_ID,
    augment_nb3_prompt,
    build_nb3_generate_content_body,
    extract_nb3_media_from_payload,
    is_nano_banana_3_model,
    normalize_hex_colors,
)

_MINI_PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\nIDATx\x9cc\x00\x01"
    b"\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
)


def test_nb3_catalog_registration_and_detection():
    assert is_nano_banana_3_model("google/gemini-nano-banana-3")
    assert is_nano_banana_3_model("gemini-nano-banana-3")
    assert is_nano_banana_3_model("google/gemini-nano-banana-3-preview")
    assert not is_nano_banana_3_model("google/gemini-3-pro-image")
    assert not is_nano_banana_3_model("ideogram-4-5")

    match = [m for m in DEFAULT_IMAGE_MODELS if m["id"] == NANO_BANANA_3_MODEL_ID]
    assert len(match) == 1
    assert match[0]["supports_image_editing"] is True
    assert "8K" in match[0]["supported_resolutions"]


def test_nb3_fallback_targets_prioritize_global_endpoint():
    targets = _google_image_fallback_targets("gemini-nano-banana-3", "europe-west1", "vertex_oauth")
    assert targets[0] == ("global", "gemini-nano-banana-3")
    assert targets[1] == ("global", "gemini-nano-banana-3-preview")
    assert ("europe-west1", "gemini-nano-banana-3") in targets


def test_nb3_payload_builder_covers_image_config_thinking_grounding_and_masks():
    body = build_nb3_generate_content_body(
        "Remplace la tasse par un mug doré",
        aspect_ratio="4:5",
        reference_image=(_MINI_PNG, "image/png"),
        mask_image=(_MINI_PNG, "image/png"),
        edit_action="inpaint",
        image_size="4K",
        thinking_level="HIGH",
        background_mode="TRANSPARENT",
        grounding_search=True,
        hex_colors=["#bb800c", "not-a-color", "#BB800C", "#112233"],
        typography_font="Phudu Black",
    )

    assert body["tools"] == [{"google_search": {}}]
    gen_cfg = body["generationConfig"]
    assert gen_cfg["responseModalities"] == ["IMAGE"]
    assert gen_cfg["thinkingConfig"] == {"thinkingLevel": "HIGH"}
    assert gen_cfg["imageConfig"] == {
        "aspectRatio": "4:5",
        "imageSize": "4K",
        "background": "TRANSPARENT",
    }

    parts = body["contents"][0]["parts"]
    assert len(parts) == 3
    assert "#BB800C" in parts[0]["text"]
    assert "#112233" in parts[0]["text"]
    assert "Phudu Black" in parts[0]["text"]
    assert parts[1]["imageMetadata"] == {"reference_type": "BASE_IMAGE"}
    assert parts[2]["imageMetadata"] == {"reference_type": "MASK"}


def test_nb3_payload_builder_svg_layering_and_decompose_layers():
    svg_body = build_nb3_generate_content_body(
        "Un badge vectoriel",
        aspect_ratio="auto",
        task="SVG_LAYERING",
        thinking_level="MEDIUM",
    )
    assert svg_body["generationConfig"]["responseModalities"] == ["TEXT", "IMAGE"]
    assert svg_body["generationConfig"]["imageConfig"] == {"task": "SVG_LAYERING"}

    layers_body = build_nb3_generate_content_body(
        "Décompose la scène",
        edit_action="decompose_layers",
        background_mode="TRANSPARENT",
        reference_image=(_MINI_PNG, "image/png"),
    )
    assert layers_body["generationConfig"]["responseModalities"] == ["TEXT", "IMAGE"]
    # Le fond (Layer 0) doit rester opaque : pas de background=TRANSPARENT forcé en mode decompose_layers
    assert "background" not in layers_body["generationConfig"].get("imageConfig", {})


def test_nb3_extract_multi_layers_and_sanitized_svg():
    b64_png = base64.b64encode(_MINI_PNG).decode("ascii")
    layers_payload = {
        "candidates": [
            {
                "content": {
                    "parts": [
                        {"inlineData": {"mimeType": "image/png", "data": b64_png}},
                        {"inlineData": {"mimeType": "image/png", "data": b64_png}},
                        {"inlineData": {"mimeType": "image/png", "data": b64_png}},
                    ]
                }
            }
        ]
    }
    extracted = extract_nb3_media_from_payload(layers_payload, expect_svg=False)
    assert len(extracted) == 3
    assert all(mime == "image/png" and data == _MINI_PNG for data, mime in extracted)

    dirty_svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">'
        "<script>alert(1)</script>"
        '<g id="title"><text x="10" y="50" onclick="evil()">Bonjour</text></g>'
        "</svg>"
    )
    svg_payload = {
        "candidates": [
            {
                "content": {
                    "parts": [
                        {"text": f"Voici le SVG :\n{dirty_svg}"},
                    ]
                }
            }
        ]
    }
    svg_items = extract_nb3_media_from_payload(svg_payload, expect_svg=True)
    assert len(svg_items) == 1
    svg_bytes, svg_mime = svg_items[0]
    assert svg_mime == "image/svg+xml"
    assert b"<script" not in svg_bytes
    assert b"onclick" not in svg_bytes
    assert b"Bonjour" in svg_bytes


def test_normalize_hex_colors_and_augment_prompt():
    assert normalize_hex_colors(["#aa00ff", "#AA00FF", "bad", "#123456"]) == ["#AA00FF", "#123456"]
    prompt = augment_nb3_prompt("Une affiche", hex_colors=["#bb800c"], typography_font="Inter Bold")
    assert "#BB800C" in prompt
    assert "Inter Bold" in prompt


def test_nb3_extra_reference_images_and_cap():
    extras = [(_MINI_PNG, "image/png", f"Matériau {i}") for i in range(8)]
    body = build_nb3_generate_content_body(
        "Réaménage le salon",
        reference_image=(_MINI_PNG, "image/png"),
        extra_reference_images=extras,
        image_size="1K",
        hex_colors=["#F5F2EB", "#7D8C75"],
    )
    parts = body["contents"][0]["parts"]
    inline_parts = [p for p in parts if "inlineData" in p]
    # 1 base reference + max 6 extra references = 7
    assert len(inline_parts) == 7
    text_labels = [p["text"] for p in parts if "text" in p]
    assert any("Matériau 0" in t for t in text_labels)
    assert any("Matériau 5" in t for t in text_labels)
    assert not any("Matériau 6" in t for t in text_labels)
