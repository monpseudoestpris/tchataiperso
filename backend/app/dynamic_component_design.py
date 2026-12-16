"""Moteur de direction artistique & thèmes sur-mesure pour les Composants Dynamiques.

Fournit :
- 7 presets visuels thématiques (couleurs, paires typographiques, motifs, styles de cartes)
- 8 logos SVG vectoriels thématiques assainis (`viewBox="0 0 64 64"`)
- Inférence automatique d'identité visuelle depuis le sujet métier (`infer_design_config_from_text`)
- Assainissement strict des SVG (`sanitize_svg_bytes`) et des URLs d'images de fond locales
- Génération asynchrone d'image de fond IA 16:9 via le pipeline `providers.generate_image`
"""

from __future__ import annotations

import logging
import re
from pathlib import Path
from typing import Any
from uuid import uuid4

import httpx
from sqlalchemy.orm import sessionmaker

from . import providers
from .config import Settings
from .google_cloud import is_google_model
from .models import GeneratedImage
from .presentation_studio import resolve_preferred_image_model
from .providers import ProviderError
from .svg_sanitize import sanitize_svg_bytes

_logger = logging.getLogger("uvicorn.error")

_HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
_SAFE_LOCAL_BG_URL_RE = re.compile(r"^/api/(?:images|files|components)/[a-zA-Z0-9._/\-]+$")
_MAX_CUSTOM_SVG_BYTES = 12_000

THEMATIC_LOGOS_SVG: dict[str, str] = {
    "nutrition": (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">'
        '<rect width="64" height="64" rx="16" fill="#ecfdf5"/>'
        '<path d="M14 35h36c0 10.5-8 18-18 18s-18-7.5-18-18Z" fill="#059669"/>'
        '<path d="M18 35c2-9 9-15 16-16-1 8-5 13-11 16" fill="#34d399"/>'
        '<path d="M46 35c-2-8-7-13-14-14 1 6 4 11 9 14" fill="#10b981"/>'
        '<circle cx="32" cy="24" r="5" fill="#f59e0b"/>'
        '<circle cx="24" cy="29" r="3" fill="#fb7185"/>'
        '<circle cx="40" cy="29" r="2.8" fill="#84cc16"/>'
        '<path d="M22 53h20" stroke="#047857" stroke-width="3" stroke-linecap="round"/>'
        "</svg>"
    ),
    "travel": (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">'
        '<rect width="64" height="64" rx="16" fill="#eff6ff"/>'
        '<circle cx="44" cy="19" r="6" fill="#fbbf24"/>'
        '<path d="M10 46 25 25l10 13 7-9 12 17H10Z" fill="#0284c7"/>'
        '<path d="M25 25l5 7-4 2-4-2 3-7Z" fill="#e0f2fe"/>'
        '<path d="M12 50c7-3 14 3 21 0s13-3 19 0" stroke="#0ea5e9" stroke-width="3" stroke-linecap="round"/>'
        "</svg>"
    ),
    "finance": (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">'
        '<rect width="64" height="64" rx="16" fill="#f1f5f9"/>'
        '<path d="M14 48h36" stroke="#94a3b8" stroke-width="2.5" stroke-linecap="round"/>'
        '<rect x="17" y="33" width="7" height="12" rx="2" fill="#0f766e"/>'
        '<rect x="28" y="25" width="7" height="20" rx="2" fill="#0d9488"/>'
        '<rect x="39" y="18" width="7" height="27" rx="2" fill="#14b8a6"/>'
        '<path d="M16 26 28 19l10 4 11-10" stroke="#0f172a" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>'
        '<circle cx="49" cy="13" r="3" fill="#f59e0b"/>'
        "</svg>"
    ),
    "learning": (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">'
        '<rect width="64" height="64" rx="16" fill="#fffbeb"/>'
        '<path d="M14 22c6-2 13-1 18 3 5-4 12-5 18-3v24c-6-2-13-1-18 3-5-4-12-5-18-3V22Z" fill="#d97706"/>'
        '<path d="M32 25v24" stroke="#fef3c7" stroke-width="2.5"/>'
        '<path d="M32 10l2.2 4.5 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5-3.6-3.5 5-.7L32 10Z" fill="#f59e0b"/>'
        "</svg>"
    ),
    "fitness": (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">'
        '<rect width="64" height="64" rx="16" fill="#fef2f2"/>'
        '<path d="M34 12c6 7 11 13 11 22a13 13 0 1 1-26 0c0-6 3-11 7-15 0 4 2 6 4 7 0-6 2-10 4-14Z" fill="#e11d48"/>'
        '<path d="M32 28c3 3 5 6 5 10a6 6 0 1 1-12 0c0-3 2-5 4-7 0 2 1 3 3-3Z" fill="#fda4af"/>'
        "</svg>"
    ),
    "creative": (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">'
        '<rect width="64" height="64" rx="16" fill="#f5f3ff"/>'
        '<path d="M32 14c11 0 19 7.5 19 16.5 0 4.5-3.2 7.5-7.5 7.5H39c-2.2 0-3.8 1.8-3.5 4 .3 2.5 1.5 4.2 1.5 6 0 2.4-2.2 4-5 4-11 0-19-8.5-19-19S21 14 32 14Z" fill="#7c3aed"/>'
        '<circle cx="24" cy="27" r="3" fill="#fbbf24"/>'
        '<circle cx="33" cy="22" r="3" fill="#34d399"/>'
        '<circle cx="42" cy="27" r="3" fill="#fb7185"/>'
        '<circle cx="23" cy="37" r="3" fill="#38bdf8"/>'
        "</svg>"
    ),
    "tech": (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">'
        '<rect width="64" height="64" rx="16" fill="#eef2ff"/>'
        '<path d="M24 23 15 32l9 9M40 23l9 9-9 9M35 19l-6 26" stroke="#4f46e5" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>'
        "</svg>"
    ),
    "productivity": (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">'
        '<rect width="64" height="64" rx="16" fill="#fef3c7"/>'
        '<rect x="14" y="16" width="36" height="34" rx="7" fill="#b4532a"/>'
        '<path d="M14 25h36" stroke="#fef3c7" stroke-width="2.5"/>'
        '<path d="M23 36l6 6 13-13" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>'
        "</svg>"
    ),
}

DESIGN_PRESETS: dict[str, dict[str, Any]] = {
    "botanical_fresh": {
        "preset_id": "botanical_fresh",
        "accent_color": "#15803d",
        "secondary_color": "#d97706",
        "font_pairing": "editorial_serif",
        "bg_pattern": "botanical_waves",
        "card_style": "soft_tinted",
        "hero_enabled": True,
        "hero_style": "photo_backdrop",
        "logo_key": "nutrition",
        "default_bg_prompt": (
            "Overhead minimal editorial food photography of fresh organic salad greens, herbs, "
            "avocado and citrus on warm linen stone table, soft natural morning daylight, calm composition, "
            "plenty of clean negative space, no text, no watermark"
        ),
    },
    "editorial_warm": {
        "preset_id": "editorial_warm",
        "accent_color": "#b4532a",
        "secondary_color": "#d97706",
        "font_pairing": "editorial_serif",
        "bg_pattern": "dots",
        "card_style": "elevated",
        "hero_enabled": True,
        "hero_style": "editorial",
        "logo_key": "productivity",
        "default_bg_prompt": (
            "Warm architectural studio desk in natural terracotta and travertine tones, soft sunlight shadows, "
            "minimalist editorial aesthetic, subtle depth of field, no text, no watermark"
        ),
    },
    "ocean_travel": {
        "preset_id": "ocean_travel",
        "accent_color": "#0284c7",
        "secondary_color": "#f59e0b",
        "font_pairing": "modern_sans",
        "bg_pattern": "topography",
        "card_style": "elevated",
        "hero_enabled": True,
        "hero_style": "photo_backdrop",
        "logo_key": "travel",
        "default_bg_prompt": (
            "Serene aerial Mediterranean coastline and sunlit turquoise coves at golden hour, "
            "refined travel magazine photography, soft atmospheric horizon, no text, no watermark"
        ),
    },
    "fintech_slate": {
        "preset_id": "fintech_slate",
        "accent_color": "#0f766e",
        "secondary_color": "#3b82f6",
        "font_pairing": "mono_precision",
        "bg_pattern": "grid",
        "card_style": "bordered",
        "hero_enabled": True,
        "hero_style": "gradient_mesh",
        "logo_key": "finance",
        "default_bg_prompt": (
            "Minimalist abstract glass architecture with subtle emerald and slate reflections, "
            "clean financial editorial aesthetic, calm diffused lighting, no text, no watermark"
        ),
    },
    "academic_atelier": {
        "preset_id": "academic_atelier",
        "accent_color": "#b45309",
        "secondary_color": "#4f46e5",
        "font_pairing": "literary_classic",
        "bg_pattern": "diagonal_soft",
        "card_style": "soft_tinted",
        "hero_enabled": True,
        "hero_style": "editorial",
        "logo_key": "learning",
        "default_bg_prompt": (
            "Sunlit European library study table with warm oak wood, brass lamp and subtle paper textures, "
            "quiet academic atmosphere, soft bokeh, no text, no watermark"
        ),
    },
    "creative_studio": {
        "preset_id": "creative_studio",
        "accent_color": "#7c3aed",
        "secondary_color": "#e11d48",
        "font_pairing": "geometric_tech",
        "bg_pattern": "dots",
        "card_style": "glass",
        "hero_enabled": True,
        "hero_style": "gradient_mesh",
        "logo_key": "creative",
        "default_bg_prompt": (
            "Abstract sculptural frosted glass waves in indigo, violet and soft coral light, "
            "refined modern design studio backdrop, no text, no watermark"
        ),
    },
    "minimal_clean": {
        "preset_id": "minimal_clean",
        "accent_color": "#334155",
        "secondary_color": "#0891b2",
        "font_pairing": "modern_sans",
        "bg_pattern": "none",
        "card_style": "bordered",
        "hero_enabled": True,
        "hero_style": "minimal",
        "logo_key": "tech",
        "default_bg_prompt": (
            "Ultra-clean minimalist alabaster studio surface with soft diffused architectural shadow, "
            "calm contemporary design, no text, no watermark"
        ),
    },
}


def sanitize_custom_logo_svg(raw_svg: str) -> str:
    """Assainit un logo SVG via `sanitize_svg_bytes` (XSS-safe, max 12 Ko)."""
    text = (raw_svg or "").strip()
    if not text or "<svg" not in text.lower():
        return ""
    encoded = text.encode("utf-8", errors="ignore")
    if len(encoded) > _MAX_CUSTOM_SVG_BYTES:
        return ""
    try:
        cleaned = sanitize_svg_bytes(encoded).decode("utf-8", errors="ignore").strip()
    except ValueError:
        return ""
    svg_start = cleaned.lower().find("<svg")
    if svg_start == -1 or "</svg>" not in cleaned.lower():
        return ""
    return cleaned[svg_start:]


def sanitize_background_image_url(raw_url: str) -> str:
    """Restreint les images de fond aux routes locales sûres servies par monClair."""
    url = (raw_url or "").strip()
    if not url:
        return ""
    if _SAFE_LOCAL_BG_URL_RE.match(url):
        return url
    return ""


def sanitize_hex_color(raw_color: str) -> str:
    val = (raw_color or "").strip()
    return val if _HEX_COLOR_RE.match(val) else ""


def infer_design_config_from_text(
    text: str,
    category: str = "productivite",
) -> dict[str, Any]:
    """Déduit une identité visuelle complète et thématisée depuis le sujet métier."""
    lower = (text or "").lower()

    preset_id = "editorial_warm"
    logo_key = "productivity"
    hero_badge = "Atelier Sur-mesure"

    if any(k in lower for k in ("nutri", "repas", "menu", "salade", "cuisine", "recette", "aliment", "macro", "régime", "diet", "calorie", "végétar", "santé alimentaire")):
        preset_id = "botanical_fresh"
        logo_key = "nutrition"
        hero_badge = "Nutrition & Cuisine"
    elif any(k in lower for k in ("voyage", "itinéraire", "vacance", "circuit", "road-trip", "plage", "hôtel", "destination", "vol", "crète", "japon")):
        preset_id = "ocean_travel"
        logo_key = "travel"
        hero_badge = "Carnet de Voyage"
    elif category == "finance" or any(k in lower for k in ("finance", "bourse", "action", "ticker", "dividende", "portefeuille", "patrimoine", "invest", "budget", "épargne")):
        preset_id = "fintech_slate"
        logo_key = "finance"
        hero_badge = "Analyse & Marchés"
    elif any(k in lower for k in ("sport", "muscu", "entraînement", "running", "marathon", "fitness", "cardio", "workout", "coach sportif")):
        preset_id = "creative_studio"
        logo_key = "fitness"
        hero_badge = "Performance & Sport"
    elif category == "apprentissage" or any(k in lower for k in ("cours", "révis", "examen", "concours", "flashcard", "quiz", "étude", "langue", "prof", "pédago", "page blanche")):
        preset_id = "academic_atelier"
        logo_key = "learning"
        hero_badge = "Atelier d'Étude"
    elif any(k in lower for k in ("code", "python", "javascript", "dev", "architecture", "api", "logiciel", "serveur", "docker")):
        preset_id = "minimal_clean"
        logo_key = "tech"
        hero_badge = "Studio Ingénierie"
    elif category == "medias" or any(k in lower for k in ("créat", "design", "musique", "vidéo", "studio", "illustration", "branding", "story")):
        preset_id = "creative_studio"
        logo_key = "creative"
        hero_badge = "Studio Créatif"

    # Ajustements explicites issus de la réponse à q_design
    if any(k in lower for k in ("botanique", "vert sauge", "naturel", "frais")):
        preset_id = "botanical_fresh"
    elif any(k in lower for k in ("bistrot", "terracotta", "chaleureux", "éditorial")):
        preset_id = "editorial_warm"
    elif any(k in lower for k in ("océan", "azur", "topograph")):
        preset_id = "ocean_travel"
    elif any(k in lower for k in ("ardoise", "fintech", "sombre précis")):
        preset_id = "fintech_slate"
    elif any(k in lower for k in ("académique", "librairie", "classique")):
        preset_id = "academic_atelier"
    elif any(k in lower for k in ("créatif", "vibrant", "violet", "glass")):
        preset_id = "creative_studio"
    elif any(k in lower for k in ("minimaliste", "épuré", "clinique")):
        preset_id = "minimal_clean"

    preset = DESIGN_PRESETS[preset_id]
    accent_color = preset["accent_color"]
    if logo_key == "fitness" and preset_id == "creative_studio":
        accent_color = "#e11d48"

    return {
        "preset_id": preset["preset_id"],
        "accent_color": accent_color,
        "secondary_color": preset["secondary_color"],
        "font_pairing": preset["font_pairing"],
        "bg_pattern": preset["bg_pattern"],
        "card_style": preset["card_style"],
        "hero_enabled": preset["hero_enabled"],
        "hero_style": preset["hero_style"],
        "hero_badge": hero_badge,
        "custom_logo_svg": THEMATIC_LOGOS_SVG.get(logo_key, THEMATIC_LOGOS_SVG["productivity"]),
        "background_image_url": "",
        "background_image_prompt": preset["default_bg_prompt"],
        "background_opacity": 0.24,
    }


async def generate_component_design_background_image(
    *,
    settings: Settings,
    sessions: sessionmaker,
    user_id: int,
    upload_dir: Path | None,
    prompt: str,
) -> str:
    """Génère une image de fond 16:9 dédiée au composant et retourne son URL locale `/api/images/{id}/file`.

    Retourne `""` gracieusement si aucun fournisseur image n'est actif ou en mode démo.
    """
    clean_prompt = (prompt or "").strip()[:800]
    if not clean_prompt or settings.demo_mode or upload_dir is None:
        return ""

    img_model = resolve_preferred_image_model(settings, None)
    can_live_img = (
        (is_google_model(img_model) and settings.google_cloud_enabled)
        or (providers.is_ideogram_model(img_model) and settings.enabled(settings.ideogram_api_key))
    )
    if not can_live_img:
        return ""

    enriched_prompt = (
        f"{clean_prompt}. Soft background texture suitable for a modern web application header banner, "
        "subtle calm composition, high visual elegance, strictly no text, no letters, no logos, no watermark."
    )[:950]

    try:
        content, mime = await providers.generate_image(
            settings,
            enriched_prompt,
            "16:9",
            "",
            model=img_model,
        )
        upload_dir.mkdir(parents=True, exist_ok=True)
        storage_name = str(uuid4())
        (upload_dir / storage_name).write_bytes(content)
        ext = {"image/png": "png", "image/webp": "webp"}.get(mime, "jpg")
        image_id = str(uuid4())
        with sessions() as db:
            db.add(
                GeneratedImage(
                    id=image_id,
                    user_id=user_id,
                    prompt=enriched_prompt,
                    aspect_ratio="16:9",
                    filename=f"comp-bg-{image_id[:8]}.{ext}",
                    mime_type=mime,
                    size=len(content),
                    storage_name=storage_name,
                )
            )
            db.commit()
        return f"/api/images/{image_id}/file"
    except (httpx.HTTPError, OSError, ValueError, ProviderError) as exc:
        _logger.warning("Génération image de fond design composant ignorée: %s", exc)
        return ""
