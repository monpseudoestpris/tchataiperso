"""Moteur de Rendu Photoréaliste Avant/Après pour le Studio Aménagement d'Intérieur.

Utilise **Nano Banana 3** (`google/gemini-nano-banana-3`, repli `google/gemini-3-pro-image`)
sur Vertex AI avec :
- `reference_image` : photo originale de la pièce OU rendu précédent (itération en arbre V1→V2)
- `extra_reference_images` : jusqu'à 6 images supplémentaires (éléments de la Matériauthèque + plan 2D optionnel)
- `hex_colors` : codes couleurs issus de la Roue Chromatique / proposition Architecte
- `image_size` : `1K` (défaut) | `2K` | `4K`
"""

from __future__ import annotations

import base64
import io
import json
import logging
from typing import Any

import httpx
from PIL import Image, ImageEnhance

from .ai_models_config import get_task_model
from .config import Settings
from .google_cloud import check_response, generate_google_cloud_image, json_body, post_chat_completion
from .interior_floorplan_ai import summarize_floorplan_shapes
from .interior_models import INTERIOR_EDIT_MODES, INTERIOR_RESOLUTIONS, InteriorMaterial, InteriorRoom
from .interior_storage import compute_best_aspect_ratio, normalize_hex_color, read_interior_file
from .offline_mode import assert_online_provider
from .providers import ProviderError

_logger = logging.getLogger("clair.interior_renderer")
_SPATIAL_BRIEF_TIMEOUT = httpx.Timeout(connect=10.0, read=30.0, write=15.0, pool=10.0)

PRIMARY_INTERIOR_IMAGE_MODEL = "google/gemini-nano-banana-3"
FALLBACK_INTERIOR_IMAGE_MODEL = "google/gemini-3-pro-image"

_CATEGORY_LABELS_EN: dict[str, str] = {
    "paint": "Paint / Wall color",
    "tile": "Tile / Wall tile",
    "flooring": "Flooring / Wood floor",
    "wallpaper": "Wallpaper / Plaster wall finish",
    "sofa": "Sofa / Armchair",
    "table": "Table / Desk",
    "chair": "Chair / Stool",
    "bookshelf": "Bookshelf / Shelving unit",
    "storage": "Cabinet / Sideboard / TV unit / Storage",
    "bed": "Bed / Wardrobe",
    "furniture": "Furniture",
    "bathtub": "Bathtub",
    "shower": "Shower / Glass screen",
    "vanity": "Bathroom vanity / Sink",
    "toilet": "Toilet / WC",
    "faucet": "Faucet / Towel rail / Hardware",
    "kitchen_unit": "Kitchen cabinet / Island / Countertop",
    "appliance": "Kitchen appliance / Sink",
    "door_window": "Door / Glass partition / Window",
    "lighting": "Lighting fixture",
    "fabric": "Curtains / Fabric / Rug",
    "plant": "Indoor plant",
    "decor": "Decor / Wall art / Mirror",
    "outdoor_item": "Outdoor / Patio furniture",
    "inspiration": "Style inspiration",
}


_GOAL_DIRECTIVES_EN: dict[str, str] = {
    "add_decor": (
        "OBJECTIVE — ADD DECOR & STYLING ONLY: Keep all existing walls, floors, ceiling, fixtures, and main furniture strictly untouched. "
        "Add tasteful decorative elements (plants, framed wall art, rugs, cushions, throws, vases, small accents) that match the room."
    ),
    "restyle_surfaces": (
        "OBJECTIVE — RESTYLE COLORS & SURFACES: Keep the exact furniture layout and existing pieces, "
        "and focus modifications on wall paint colors, tiles, flooring, backsplash, and material finishes."
    ),
    "rearrange_furniture": (
        "OBJECTIVE — REARRANGE / REPLACE FURNITURE: Preserve walls, windows, doors, and floor finishes, "
        "while improving furniture selection, proportions, and spatial circulation."
    ),
    "lighting_ambiance": (
        "OBJECTIVE — LIGHTING & AMBIANCE: Upgrade lighting fixtures, warm/balanced layered lighting, curtains, and cozy atmosphere "
        "without heavy structural changes."
    ),
    "declutter_stage": (
        "OBJECTIVE — DECLUTTER & HOME STAGING: Remove visual clutter, streamline surfaces, and stage the existing room cleanly to maximize light and perceived space."
    ),
    "full_renovation": (
        "OBJECTIVE — FULL RENOVATION: Redesign surfaces (walls, flooring, tiles), furniture, lighting, and decor cohesively from scratch "
        "while keeping the exact architectural shell (walls, ceiling, windows, doors)."
    ),
}

_SPATIAL_LOCK_DIRECTIVE = (
    "CRITICAL SPATIAL & LEFT/RIGHT ORIENTATION CHECK (ANTI-MIRRORING): "
    "NEVER mirror, horizontally flip, or swap left and right sides of the room. "
    "Before rendering, mentally reconstruct the true 3D floorplan from the base photo, any additional room angles, and the 2D floorplan: "
    "(1) Lock every architectural anchor (windows, doors, wall corners, beams, radiators, alcoves) to its exact real-world wall and side; "
    "(2) Verify that every furniture piece, cabinet, fixture, and opening stays on the EXACT same physical wall and in the EXACT same relative order (left-to-right along each wall) as in the source photos—only the camera position moves in 3D space; "
    "(3) Do NOT move windows/doors to another wall, do NOT swap left/right furniture placement, and do NOT duplicate or invent impossible geometry."
)

_CAMERA_ANGLE_DIRECTIVES: dict[str, str] = {
    "wide": (
        "NEW CAMERA ANGLE (WIDE PULL-BACK): Step the camera straight back with a wider architectural lens (24mm) along the SAME viewing direction. "
        "Everything currently on the left MUST remain on the left, and everything on the right MUST remain on the right—simply reveal more of the surrounding walls, floor, and ceiling."
    ),
    "three_quarter": (
        "NEW CAMERA ANGLE (ELEVATED 3/4 VIEW): Raise the camera slightly toward a corner looking diagonally across the room in true 3D perspective. "
        "Keep every wall, window, door, and piece of furniture strictly in its exact physical position relative to the room corners (no left/right reversal)."
    ),
    "opposite": (
        "NEW CAMERA ANGLE (TRUE 180° COUNTER-SHOT): Move the camera to the opposite end of the room looking back (a real 3D 180-degree rotation, NOT a mirror flip). "
        "Remember true 3D geometry: the wall that was on the LEFT in the original view is now on the RIGHT when looking back from the opposite side, and the wall that was on the RIGHT is now on the LEFT. "
        "Double-check every window, door, and furniture placement against the other room photos and 2D floorplan so nothing is swapped or mirrored."
    ),
    "corner_left": (
        "NEW CAMERA ANGLE (FROM FRONT-LEFT CORNER): Place the camera inside the front-left corner of the room looking diagonally toward the back-right corner. "
        "The left wall runs away along the left edge of the frame and the opposite/right walls appear on the right—strictly preserving real left/right placement of all windows, doors, and furniture."
    ),
    "corner_right": (
        "NEW CAMERA ANGLE (FROM FRONT-RIGHT CORNER): Place the camera inside the front-right corner of the room looking diagonally toward the back-left corner. "
        "The right wall runs away along the right edge of the frame and the opposite/left walls appear on the left—strictly preserving real left/right placement of all windows, doors, and furniture."
    ),
}


async def _compute_spatial_camera_brief(
    settings: Settings,
    *,
    room: InteriorRoom,
    base_bytes: bytes,
    base_mime: str,
    camera_angle: str,
    other_angle_photos: list[tuple[bytes, str, str]] | None = None,
    floorplan_bytes: tuple[bytes, str] | None = None,
) -> str | None:
    """Pré-analyse 3D rapide : cartographie explicitement gauche/droite/fond/premier-plan pour la nouvelle vue.

    S'appuie sur la description validée + le plan 2D + les photos pour éliminer tout effet miroir.
    """
    angle_directive = _CAMERA_ANGLE_DIRECTIVES.get(camera_angle.lower(), f"Requested camera viewpoint: {camera_angle}")
    desc_block = ""
    if (room.room_description or "").strip():
        desc_block = f"\nVERIFIED ARCHITECTURAL DESCRIPTION OF THE ROOM (AUTHORITATIVE):\n{room.room_description.strip()[:3000]}\n"
    fp_block = ""
    if room.floorplan_json:
        try:
            fp_shapes = json.loads(room.floorplan_json)
            if isinstance(fp_shapes, list):
                fp_sum = summarize_floorplan_shapes(fp_shapes)
                if fp_sum:
                    fp_block = f"\nVERIFIED 2D FLOORPLAN STRUCTURE:\n{fp_sum}\n"
        except (ValueError, TypeError):
            fp_block = ""

    prompt_text = (
        "You are a 3D architectural spatial verifier. Look carefully at the reference room photo(s), verified description, and 2D floorplan.\n"
        f"{desc_block}{fp_block}"
        f"Target new camera viewpoint: {angle_directive}\n\n"
        "Compute the EXACT true 3D placement of every major element (walls, windows, doors, bathtub/shower, vanity/sink, toilet, radiator/towel rail, sofa, table, cabinets) as seen from the NEW camera viewpoint.\n"
        "CRITICAL RULE FOR 180° OPPOSITE / COUNTER-SHOT: When the camera turns 180 degrees to look back, whatever was on the LEFT wall in the reference photo MUST now appear on the RIGHT side of the new frame, and whatever was on the RIGHT wall MUST now appear on the LEFT side of the new frame (true 3D rotation, NEVER mirror!).\n"
        "For wide / same-direction pull-back, LEFT stays LEFT and RIGHT stays RIGHT.\n\n"
        "Output ONLY a concise, concrete checklist in English (max 8 bullet points) with these exact headings:\n"
        "- LEFT SIDE OF NEW FRAME: ...\n"
        "- RIGHT SIDE OF NEW FRAME: ...\n"
        "- FOREGROUND OF NEW FRAME: ...\n"
        "- BACKGROUND / FAR WALL OF NEW FRAME: ...\n"
        "Be explicit with concrete object names from the photo so the image renderer cannot swap left and right."
    )

    parts: list[dict[str, Any]] = [
        {"type": "text", "text": prompt_text},
        {"type": "text", "text": "[Reference base photo]"},
        {
            "type": "image_url",
            "image_url": {"url": f"data:{base_mime};base64,{base64.b64encode(base_bytes).decode('ascii')}"},
        },
    ]
    for raw, mime, label in (other_angle_photos or [])[:2]:
        parts.append({"type": "text", "text": f"[Additional room angle: {label}]"})
        parts.append(
            {
                "type": "image_url",
                "image_url": {"url": f"data:{mime};base64,{base64.b64encode(raw).decode('ascii')}"},
            }
        )
    if floorplan_bytes is not None:
        fp_raw, fp_mime = floorplan_bytes
        parts.append({"type": "text", "text": "[2D Floorplan reference]"})
        parts.append(
            {
                "type": "image_url",
                "image_url": {"url": f"data:{fp_mime};base64,{base64.b64encode(fp_raw).decode('ascii')}"},
            }
        )

    model = get_task_model("interior_architect")
    req_body: dict[str, Any] = {
        "model": model,
        "messages": [{"role": "user", "content": parts}],
        "temperature": 0.1,
        "max_tokens": 500,
    }
    try:
        async with httpx.AsyncClient(timeout=_SPATIAL_BRIEF_TIMEOUT, follow_redirects=False) as client:
            resp = await post_chat_completion(settings, req_body, client=client)
            check_response(resp, "Vérification spatiale 3D")
            data = json_body(resp, "Vérification spatiale 3D")
        choices = data.get("choices") or []
        if choices and isinstance(choices[0], dict):
            content = (choices[0].get("message") or {}).get("content")
            if isinstance(content, str) and content.strip():
                return content.strip()[:1400]
    except Exception as exc:
        _logger.warning("Pré-vérification spatiale 3D ignorée (repli prompt standard) : %s", exc)
    return None


def compile_interior_render_prompt(
    *,
    room: InteriorRoom,
    user_prompt: str,
    edit_mode: str,
    materials: list[InteriorMaterial],
    palette: list[dict[str, Any]],
    palette_hex: list[str],
    include_floorplan: bool,
    is_iteration: bool,
    camera_angle: str | None = None,
    spatial_brief: str | None = None,
    goals: list[str] | None = None,
) -> str:
    """Compile un prompt photoréaliste précis garantissant la fidélité géométrique de la pièce."""
    angle_clean = (camera_angle or "").strip()
    changing_angle = bool(angle_clean and angle_clean.lower() != "same")

    lines: list[str] = [
        "Photorealistic architectural interior photography, natural daylight and balanced ambient lighting, crisp realistic textures, zero text overlays, zero watermarks.",
        f"PRIMARY EDIT INSTRUCTION (HIGHEST PRIORITY — APPLY THIS CHANGE CLEARLY AND COMPLETELY):\n{user_prompt.strip()}",
    ]

    if materials:
        mat_lines = [
            "MANDATORY VISUAL REFERENCE MATCH: Replace the target surface/object in IMAGE 1 with the EXACT color, wood grain, plank/tile pattern, veining, and finish shown in the attached REFERENCE MATERIAL image(s) below. "
            "Do NOT keep the old floor, tile, or finish from IMAGE 1, and do NOT average or blend it with the old material—match the reference swatch photo faithfully:"
        ]
        for mat in materials[:6]:
            cat = _CATEGORY_LABELS_EN.get(mat.category, mat.category)
            bits = [f"{mat.category}: {mat.name} ({cat})"]
            if mat.color_hex:
                bits.append(f"color {mat.color_hex}")
            if mat.dimensions:
                bits.append(f"dimensions {mat.dimensions}")
            if mat.notes:
                bits.append(mat.notes[:160])
            mat_lines.append("- " + " — ".join(bits))
        lines.append("\n".join(mat_lines))
    if changing_angle:
        directive = _CAMERA_ANGLE_DIRECTIVES.get(
            angle_clean.lower(),
            f"NEW CAMERA ANGLE: Reposition the camera in true 3D space to this exact requested viewpoint: {angle_clean}. "
            "Reconstruct the room faithfully from the provided room photos and floorplan while preserving exact physical wall/opening/furniture positions.",
        )
        lines.append(directive)
        lines.append(_SPATIAL_LOCK_DIRECTIVE)
        if spatial_brief and spatial_brief.strip():
            lines.append(
                "VERIFIED 3D OBJECT PLACEMENT FOR THIS NEW VIEWPOINT (FOLLOW STRICTLY — DO NOT SWAP LEFT AND RIGHT):\n"
                + spatial_brief.strip()
            )
        if edit_mode == "targeted":
            lines.append(
                "TARGETED CONSISTENCY: Keep the existing furniture, finishes, and room identity consistent from the new viewpoint, applying only the requested modifications."
            )
        else:
            lines.append(
                "FULL REDESIGN MODE: Preserve the room architectural envelope (walls, ceiling, windows, doors) from the new viewpoint while redesigning furniture, surfaces, colors, and lighting cohesively."
            )
    elif edit_mode == "targeted":
        lines.append(
            "STRICT PRESERVATION MODE: Keep the exact camera angle, room geometry, walls, ceiling, windows, doors, "
            "perspective, lighting direction, and every unmentioned object strictly identical to the base photo. "
            "Apply ONLY the requested changes cleanly and seamlessly."
        )
    else:
        lines.append(
            "FULL REDESIGN MODE: Preserve the exact room architectural envelope (walls, ceiling height, windows, doors, "
            "camera perspective and natural light sources) from the base photo, while fully redesigning the furniture, "
            "surfaces, colors, lighting fixtures and decor cohesively."
        )

    if is_iteration:
        lines.append(
            "ITERATION: The base image is already a previous design iteration; refine it according to the new request "
            "while maintaining visual continuity for unchanged elements."
        )

    clean_goals = [g for g in (goals or []) if g in _GOAL_DIRECTIVES_EN]
    if clean_goals:
        lines.append("\n".join(_GOAL_DIRECTIVES_EN[g] for g in clean_goals))

    lines.append(f"Room context: {room.name} ({room.room_type}).")
    if (room.room_description or "").strip():
        lines.append(
            "Room layout & geometry reference (NOTE: ignore any old floor/wall color/material mentioned here if overridden by the PRIMARY EDIT INSTRUCTION or REFERENCE MATERIAL above):\n"
            + room.room_description.strip()[:2500]
        )
    if room.floorplan_json:
        try:
            fp_shapes = json.loads(room.floorplan_json)
            if isinstance(fp_shapes, list):
                fp_sum = summarize_floorplan_shapes(fp_shapes)
                if fp_sum:
                    lines.append("Authoritative 2D floorplan structure:\n" + fp_sum)
        except (ValueError, TypeError):
            pass
    if room.notes.strip():
        lines.append(f"Room constraints/notes: {room.notes.strip()[:500]}")

    if palette:
        palette_desc = []
        for entry in palette[:6]:
            role = str(entry.get("role") or "color")
            hex_code = str(entry.get("hex") or "").upper()
            label = str(entry.get("label") or "").strip()
            palette_desc.append(f"{role}={hex_code}" + (f" ({label})" if label else ""))
        lines.append("Interior 60/30/10 color scheme: " + ", ".join(palette_desc) + ".")
    elif palette_hex:
        lines.append("Target color palette: " + ", ".join(palette_hex[:6]) + ".")

    if include_floorplan:
        lines.append("Use the attached 2D floorplan reference to respect spatial layout and circulation.")

    return "\n\n".join(lines)


def _demo_render_image(base_bytes: bytes, *, edit_mode: str) -> tuple[bytes, str]:
    """Produit un PNG local déterministe en mode Démo (légère retouche colorimétrique de l'image source)."""
    with Image.open(io.BytesIO(base_bytes)) as img:
        rgb = img.convert("RGB")
        factor = 1.08 if edit_mode == "targeted" else 1.15
        enhanced = ImageEnhance.Color(rgb).enhance(factor)
        enhanced = ImageEnhance.Contrast(enhanced).enhance(1.05)
        out = io.BytesIO()
        enhanced.save(out, format="PNG")
        return out.getvalue(), "image/png"


async def generate_interior_render(
    settings: Settings,
    *,
    user_id: str,
    room: InteriorRoom,
    base_bytes: bytes,
    base_mime: str,
    base_width: int,
    base_height: int,
    user_prompt: str,
    edit_mode: str = "targeted",
    resolution: str = "1K",
    aspect_ratio: str | None = None,
    materials: list[InteriorMaterial] | None = None,
    other_angle_photos: list[tuple[bytes, str, str]] | None = None,
    floorplan_bytes: tuple[bytes, str] | None = None,
    palette: list[dict[str, Any]] | None = None,
    palette_hex: list[str] | None = None,
    is_iteration: bool = False,
    camera_angle: str | None = None,
    goals: list[str] | None = None,
) -> tuple[bytes, str, str, str]:
    """Génère un rendu photoréaliste et retourne `(image_bytes, mime_type, model_used, used_aspect_ratio)`."""
    assert_online_provider(settings, "la génération de rendus d'aménagement d'intérieur")

    mode_clean = edit_mode.strip().lower()
    if mode_clean not in INTERIOR_EDIT_MODES:
        mode_clean = "targeted"
    res_clean = resolution.strip().upper()
    if res_clean not in INTERIOR_RESOLUTIONS:
        res_clean = "1K"

    used_ratio = (aspect_ratio or "").strip() or compute_best_aspect_ratio(base_width, base_height)
    mats = list(materials or [])
    pal = list(palette or [])

    hex_codes: list[str] = []
    for raw_hex in palette_hex or []:
        try:
            norm = normalize_hex_color(raw_hex)
        except Exception:
            norm = None
        if norm and norm not in hex_codes:
            hex_codes.append(norm)
    if not hex_codes:
        for entry in pal:
            try:
                norm = normalize_hex_color(str(entry.get("hex") or ""))
            except Exception:
                norm = None
            if norm and norm not in hex_codes:
                hex_codes.append(norm)
    for mat in mats:
        if mat.color_hex and mat.color_hex not in hex_codes:
            hex_codes.append(mat.color_hex)
    hex_codes = hex_codes[:6]

    if settings.demo_mode:
        img_bytes, img_mime = _demo_render_image(base_bytes, edit_mode=mode_clean)
        return img_bytes, img_mime, "demo/nano-banana-3", used_ratio

    changing_angle = bool((camera_angle or "").strip() and (camera_angle or "").strip().lower() != "same")
    spatial_brief: str | None = None
    if changing_angle and camera_angle:
        spatial_brief = await _compute_spatial_camera_brief(
            settings,
            room=room,
            base_bytes=base_bytes,
            base_mime=base_mime,
            camera_angle=camera_angle.strip(),
            other_angle_photos=other_angle_photos,
            floorplan_bytes=floorplan_bytes,
        )

    compiled_prompt = compile_interior_render_prompt(
        room=room,
        user_prompt=user_prompt,
        edit_mode=mode_clean,
        materials=mats,
        palette=pal,
        palette_hex=hex_codes,
        include_floorplan=floorplan_bytes is not None,
        is_iteration=is_iteration,
        camera_angle=camera_angle,
        spatial_brief=spatial_brief,
        goals=goals,
    )

    extra_refs: list[tuple[bytes, str, str | None]] = []
    # Ajoute jusqu'à 2 autres angles de la pièce pour aider Nano Banana 3 à comprendre le volume 3D
    for angle_bytes, angle_mime, angle_label in (other_angle_photos or [])[:2]:
        if angle_bytes and len(extra_refs) < 6:
            extra_refs.append((angle_bytes, angle_mime, f"Other room angle: {angle_label}"))

    for mat in mats:
        if len(extra_refs) >= 5 and floorplan_bytes is not None:
            break
        if len(extra_refs) >= 6:
            break
        if mat.file_path and mat.mime_type:
            raw = read_interior_file(settings, user_id, mat.file_path)
            if raw:
                extra_refs.append((raw, mat.mime_type, f"{mat.category}: {mat.name}"))

    if floorplan_bytes is not None and len(extra_refs) < 6:
        fp_data, fp_mime = floorplan_bytes
        extra_refs.append((fp_data, fp_mime, "2D Room Floorplan"))

    neg_prompt = (
        "mirrored room, horizontally flipped image, swapped left and right walls, moved windows or doors, "
        "inconsistent furniture placement, duplicated doors or windows, impossible architectural geometry"
        if changing_angle
        else None
    )

    # En retouche ciblée avec photos de matériaux de référence (ex. parquet/carrelage),
    # ne pas imposer les hex_colors de la palette générale pour ne pas altérer la vraie teinte de la photo du matériau.
    has_photo_material = any(bool(m.file_path) for m in mats)
    effective_hex_colors = None if (mode_clean == "targeted" and has_photo_material) else (hex_codes or None)

    _logger.info(
        "Interior render start room=%s mode=%s res=%s mats=%s extra_refs=%d hex_override=%s",
        room.id,
        mode_clean,
        res_clean,
        [f"{m.category}:{m.name}" for m in mats],
        len(extra_refs),
        bool(effective_hex_colors),
    )

    last_err: Exception | None = None
    for candidate_model in (PRIMARY_INTERIOR_IMAGE_MODEL, FALLBACK_INTERIOR_IMAGE_MODEL):
        try:
            img_bytes, img_mime = await generate_google_cloud_image(
                settings,
                candidate_model,
                compiled_prompt,
                aspect_ratio=used_ratio,
                negative_prompt=neg_prompt,
                reference_image=(base_bytes, base_mime),
                extra_reference_images=extra_refs or None,
                image_size=res_clean,
                thinking_level="HIGH" if (changing_angle or has_photo_material or res_clean != "1K") else "MEDIUM",
                hex_colors=effective_hex_colors,
            )
            return img_bytes, img_mime, candidate_model, used_ratio
        except ProviderError as exc:
            last_err = exc
            if candidate_model == FALLBACK_INTERIOR_IMAGE_MODEL:
                raise
    raise last_err or ProviderError("Échec de génération du rendu d'intérieur.")
