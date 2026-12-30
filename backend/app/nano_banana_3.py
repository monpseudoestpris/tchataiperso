"""Adaptateur dédié à Google Nano Banana 3 (`gemini-nano-banana-3`, Vertex AI `locations/global`).

Encapsule la construction des requêtes `:generateContent` étendues (résolutions 1K/2K/4K/8K,
transparence alpha native, niveaux de réflexion, ancrage Google Search, masques binaires stricts,
décomposition en calques RGBA et génération SVG structurée en calques) ainsi que l'extraction
multi-médias sanitisée.
"""

from __future__ import annotations

import base64
import binascii
import re
from typing import Any

from .svg_sanitize import sanitize_svg_bytes

NANO_BANANA_3_MODEL_ID = "google/gemini-nano-banana-3"
NANO_BANANA_3_BARE_ID = "gemini-nano-banana-3"

NB3_IMAGE_SIZES = ("1K", "2K", "4K", "8K")
NB3_UPSCALE_TIERS = ("2K", "4K", "8K")
NB3_THINKING_LEVELS = ("MINIMAL", "MEDIUM", "HIGH")
NB3_BACKGROUND_MODES = ("AUTO", "OPAQUE", "TRANSPARENT")
NB3_TASKS = ("SVG_LAYERING", "UPSCALE")
NB3_MAX_LAYERS = 8
NB3_MAX_HIGHRES_BYTES = 30 * 1024 * 1024  # 30 MiB pour 4K / 8K

_HEX_COLOR_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")
_SVG_BLOCK_RE = re.compile(r"<svg\b[\s\S]*?</svg>", re.IGNORECASE)


def is_nano_banana_3_model(model: str | None) -> bool:
    """Return True when `model` targets Google Nano Banana 3 (bare or google/-prefixed)."""
    if not model:
        return False
    cleaned = model.strip().lower()
    if cleaned.startswith("google/"):
        cleaned = cleaned[len("google/"):]
    return cleaned == NANO_BANANA_3_BARE_ID or cleaned.startswith(f"{NANO_BANANA_3_BARE_ID}-")


def normalize_hex_colors(colors: list[str] | None) -> list[str]:
    """Validate and deduplicate up to 6 canonical #RRGGBB hex color codes."""
    if not colors:
        return []
    out: list[str] = []
    seen: set[str] = set()
    for raw in colors:
        token = str(raw or "").strip().upper()
        if _HEX_COLOR_RE.match(token) and token not in seen:
            seen.add(token)
            out.append(token)
        if len(out) >= 6:
            break
    return out


def augment_nb3_prompt(
    prompt: str,
    *,
    edit_action: str | None = None,
    hex_colors: list[str] | None = None,
    typography_font: str | None = None,
    negative_prompt: str | None = None,
) -> str:
    """Assemble the final prompt with structured Nano Banana 3 directives."""
    base = (prompt or "").strip()
    directives: list[str] = []

    if edit_action == "decompose_layers":
        directives.append(
            "Decompose this scene into 3 to 6 distinct full-canvas RGBA raster layers "
            "(Layer 0: clean background plate with inpainted areas behind foreground objects; "
            "Layers 1..N: isolated foreground objects, characters, and text elements on transparent backgrounds)."
        )
    elif edit_action == "remove_background":
        directives.append(
            "Cleanly isolate the main subject on a true transparent PNG alpha channel background "
            "with crisp edges and natural anti-aliasing."
        )
    elif edit_action == "replace_background":
        directives.append(
            "Preserve the foreground subject identically and replace only the background, "
            "adapting ground shadows, reflections, and lighting seamlessly."
        )
    elif edit_action == "remove_object":
        directives.append(
            "Remove the masked object cleanly and inpaint the background naturally so no trace remains, "
            "keeping all unmasked pixels strictly intact."
        )
    elif edit_action == "inpaint":
        directives.append(
            "Edit strictly inside the masked region while keeping all unmasked pixels intact, "
            "matching scene lighting, shadows, and perspective."
        )

    valid_hex = normalize_hex_colors(hex_colors)
    if valid_hex:
        directives.append(f"Use these exact hex color codes in the visual design: {', '.join(valid_hex)}.")

    clean_font = (typography_font or "").strip()[:80]
    if clean_font:
        directives.append(f"Render visible text using the typography style/font: \"{clean_font}\".")

    sections = [part for part in (base, " ".join(directives).strip()) if part]
    final_prompt = "\n\n".join(sections) if sections else "Generate image."
    if negative_prompt and negative_prompt.strip():
        final_prompt = f"{final_prompt}\n\nAvoid / negative prompt: {negative_prompt.strip()}"
    return final_prompt


def build_nb3_generate_content_body(
    prompt: str,
    *,
    aspect_ratio: str | None = "1:1",
    negative_prompt: str | None = None,
    reference_image: tuple[bytes, str] | None = None,
    extra_reference_images: list[tuple[bytes, str, str | None]] | None = None,
    mask_image: tuple[bytes, str] | None = None,
    edit_action: str | None = None,
    transparent_background: bool = False,
    image_size: str | None = None,
    thinking_level: str | None = None,
    background_mode: str | None = None,
    grounding_search: bool = False,
    task: str | None = None,
    hex_colors: list[str] | None = None,
    typography_font: str | None = None,
) -> dict[str, Any]:
    """Build a Vertex AI `:generateContent` payload tailored for `gemini-nano-banana-3`."""
    final_prompt = augment_nb3_prompt(
        prompt,
        edit_action=edit_action,
        hex_colors=hex_colors,
        typography_font=typography_font,
        negative_prompt=negative_prompt,
    )

    parts: list[dict[str, Any]] = [{"text": final_prompt}]
    if reference_image is not None:
        ref_bytes, ref_mime = reference_image
        if extra_reference_images:
            parts.append({"text": "[IMAGE 1 — BASE ROOM PHOTO TO EDIT]"})
        ref_part: dict[str, Any] = {
            "inlineData": {
                "mimeType": ref_mime,
                "data": base64.b64encode(ref_bytes).decode("ascii"),
            }
        }
        if mask_image is not None:
            ref_part["imageMetadata"] = {"reference_type": "BASE_IMAGE"}
        parts.append(ref_part)

    if extra_reference_images:
        for idx, (extra_bytes, extra_mime, extra_label) in enumerate(extra_reference_images[:6], start=2):
            if not extra_bytes:
                continue
            clean_label = (extra_label or "").strip()[:120]
            if clean_label:
                parts.append({"text": f"[IMAGE {idx} — REFERENCE MATERIAL/ITEM TO APPLY: {clean_label}]"})
            parts.append(
                {
                    "inlineData": {
                        "mimeType": extra_mime or "image/png",
                        "data": base64.b64encode(extra_bytes).decode("ascii"),
                    }
                }
            )

    if mask_image is not None:
        mask_bytes, mask_mime = mask_image
        parts.append(
            {
                "inlineData": {
                    "mimeType": mask_mime or "image/png",
                    "data": base64.b64encode(mask_bytes).decode("ascii"),
                },
                "imageMetadata": {"reference_type": "MASK"},
            }
        )

    image_cfg: dict[str, Any] = {}
    if aspect_ratio and aspect_ratio.lower() != "auto":
        image_cfg["aspectRatio"] = aspect_ratio

    norm_size = (image_size or "").strip().upper()
    if norm_size in NB3_IMAGE_SIZES:
        image_cfg["imageSize"] = norm_size

    norm_task = (task or "").strip().upper()
    if norm_task in NB3_TASKS:
        image_cfg["task"] = norm_task

    norm_bg = (background_mode or "").strip().upper()
    if edit_action == "decompose_layers":
        # Pour la décomposition en calques, laisser AUTO afin que le fond (Layer 0) reste opaque.
        norm_bg = ""
    elif transparent_background or edit_action == "remove_background":
        norm_bg = "TRANSPARENT"
    if norm_bg in NB3_BACKGROUND_MODES:
        image_cfg["background"] = norm_bg

    needs_text_and_image = norm_task == "SVG_LAYERING" or edit_action == "decompose_layers"
    gen_cfg: dict[str, Any] = {
        "responseModalities": ["TEXT", "IMAGE"] if needs_text_and_image else ["IMAGE"],
    }
    if image_cfg:
        gen_cfg["imageConfig"] = image_cfg

    norm_thinking = (thinking_level or "").strip().upper()
    if norm_thinking in NB3_THINKING_LEVELS:
        gen_cfg["thinkingConfig"] = {"thinkingLevel": norm_thinking}

    req_body: dict[str, Any] = {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": gen_cfg,
    }
    if grounding_search:
        req_body["tools"] = [{"google_search": {}}]
    return req_body


def extract_nb3_media_from_payload(
    data: dict[str, Any],
    *,
    expect_svg: bool = False,
    max_layers: int = NB3_MAX_LAYERS,
) -> list[tuple[bytes, str]]:
    """Extract all generated images (or sanitized SVG) from a Gemini/Vertex response payload."""
    candidates = data.get("candidates") or []
    raster_items: list[tuple[bytes, str]] = []
    svg_items: list[tuple[bytes, str]] = []

    for cand in candidates:
        if not isinstance(cand, dict):
            continue
        parts = (cand.get("content") or {}).get("parts") or []
        for part in parts:
            if not isinstance(part, dict):
                continue
            inline = part.get("inlineData") or part.get("inline_data")
            if isinstance(inline, dict) and inline.get("data"):
                raw_b64 = re.sub(r"\s+", "", str(inline["data"]))
                try:
                    raw_bytes = base64.b64decode(raw_b64)
                except (binascii.Error, ValueError):
                    continue
                mime = str(inline.get("mimeType") or inline.get("mime_type") or "image/png").split(";")[0].strip().lower()
                if mime == "image/svg+xml" or (expect_svg and raw_bytes.lstrip().startswith(b"<svg")):
                    svg_items.append((sanitize_svg_bytes(raw_bytes), "image/svg+xml"))
                elif len(raster_items) < max_layers:
                    raster_items.append((raw_bytes, mime))
            elif expect_svg and isinstance(part.get("text"), str):
                match = _SVG_BLOCK_RE.search(part["text"])
                if match:
                    svg_bytes = sanitize_svg_bytes(match.group(0).encode("utf-8"))
                    svg_items.append((svg_bytes, "image/svg+xml"))

    if expect_svg:
        return svg_items[:1]
    return raster_items
