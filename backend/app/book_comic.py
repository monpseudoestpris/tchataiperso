"""Présentation BD de livre via Gemini Helium (storyboard) + Google Nano Banana 3 (planches illustrées avec bulles).

- Étape 1 : Génère une bible graphique cohérente + un storyboard structuré de N planches
  (cartouches narratifs + cases + bulles de dialogue en français) à partir de la fiche du livre.
- Étape 2 : Rend chaque planche via `google/gemini-nano-banana-3` (`2K`, `thinking_level="HIGH"`,
  repli `google/gemini-3-pro-image`) et sauvegarde les images localement sur disque dans
  `APP_DATA_DIR/books_comics/<safe_user_id>/<sheet_id>/page_<N>.<ext>` (100 % consultable hors-ligne).
- En `demo_mode=True`, génère un storyboard complet et des planches PNG valides locales sans appel externe.
"""

from __future__ import annotations

import asyncio
import base64
import io
import logging
import random
import re
import shutil
from pathlib import Path
from typing import Any

from PIL import Image

from .book_generator import _call_book_llm
from .courses_router_ai import extract_json_object
from .google_cloud import ProviderError
from .models import now
from .offline_mode import OfflineModeError, assert_online_provider
from .providers_images import generate_image

_logger = logging.getLogger("uvicorn.error")

COMIC_IMAGE_PRIMARY_MODEL = "google/gemini-nano-banana-3"
COMIC_IMAGE_FALLBACK_MODEL = "google/gemini-3-pro-image"
COMIC_INTER_PAGE_DELAY_SECONDS = 3.5
COMIC_RETRY_BACKOFF_SECONDS: tuple[float, ...] = (4.0, 10.0)
_TRANSIENT_ERROR_MARKERS = (
    "429",
    "quota",
    "rate",
    "resource_exhausted",
    "500",
    "502",
    "503",
    "504",
    "timeout",
    "timed out",
    "overloaded",
    "unavailable",
    "connection",
)

COMIC_STYLE_PRESETS: dict[str, dict[str, str]] = {
    "franco_belge": {
        "label": "Ligne claire franco-belge",
        "directive": (
            "STRICT HERGÉ / EDGAR P. JACOBS FRANCO-BELGIAN LIGNE CLAIRE COMIC STYLE: uniform crisp black ink "
            "outlines of constant weight, completely flat luminous matte color fills with almost NO gradients "
            "and NO painterly brush textures, meticulous architectural backgrounds, clear readable silhouettes."
        ),
        "avoid": "NO 3D rendering, NO photorealism, NO anime/manga eyes, NO heavy cross-hatching, NO blurry airbrush shading.",
        "pacing": "Cadrages posés et lisibles, plans d'ensemble architecturaux soignés, clarté narrative exemplaire.",
    },
    "moderne": {
        "label": "BD moderne expressive",
        "directive": (
            "MODERN EUROPEAN GRAPHIC NOVEL COMIC STYLE (Dupuis / Dargaud contemporary): dynamic modulated black "
            "brush-pen ink lines, vibrant cel-shaded digital colors with soft directional rim lighting, "
            "expressive stylized anatomy and lively cinematic framing."
        ),
        "avoid": "NO photorealism, NO stiff stock-photo poses, NO dull desaturated grey palette.",
        "pacing": "Cadrages dynamiques variés (plongées, gros plans expressifs), transitions rythmées.",
    },
    "manga": {
        "label": "Manga couleur expressif",
        "directive": (
            "AUTHENTIC JAPANESE FULL-COLOR SEINEN/SHONEN MANGA STYLE: sharp angular ink linework, expressive "
            "Japanese anime/manga facial proportions and eyes, kinetic speedlines and impact frames, vibrant "
            "cel-shading with dramatic backlit highlights and skewed dynamic panel angles."
        ),
        "avoid": "NO Western Franco-Belgian ligne claire, NO oil painting, NO photorealism, NO stiff symmetrical panels.",
        "pacing": "Angles de caméra nerveux, gros plans intenses sur les regards, lignes de vitesse et onomatopées dynamiques.",
    },
    "manga_nb": {
        "label": "Manga noir & blanc tramé",
        "directive": (
            "STRICT PURE BLACK-AND-WHITE JAPANESE MANGA PAGE (ZERO COLOR, 100% MONOCHROME INK ONLY): "
            "sharp G-pen black ink lines, authentic halftone screentone dot patterns for midtones and shadows, "
            "dramatic solid black ink fills, crisp white speech bubbles, dramatic manga speedlines."
        ),
        "avoid": "ABSOLUTE ZERO COLOR (no sepia, no blue, no red, no warm tint), NO watercolor, NO 3D, NO photorealism.",
        "pacing": "Contrastes dramatiques noir/blanc, découpages nerveux, silences visuels et gros plans saisissants.",
    },
    "aquarelle": {
        "label": "Roman graphique aquarelle",
        "directive": (
            "HAND-PAINTED WATERCOLOR GRAPHIC NOVEL ON TEXTURED COLD-PRESS PAPER: delicate sepia-brown fountain-pen "
            "ink lines, translucent layered watercolor washes with visible pigment blooms, soft bleeding edges, "
            "warm sunlit poetic atmosphere and hand-lettered organic speech bubbles."
        ),
        "avoid": "NO hard digital cel-shading, NO neon colors, NO heavy black comic borders, NO glossy 3D look.",
        "pacing": "Plans contemplatifs et poétiques, importance de la lumière naturelle et des atmosphères.",
    },
    "polar_noir": {
        "label": "Roman noir clair-obscur",
        "directive": (
            "HIGH-CONTRAST FILM NOIR GRAPHIC NOVEL (Frank Miller Sin City / Blacksad dark mood): 70% deep pure "
            "black ink shadows, stark venetian-blind light slashes, dramatic chiaroscuro silhouettes, rain-slicked "
            "surfaces, limited palette of stark black, white, and a single muted amber/crimson accent."
        ),
        "avoid": "NO bright pastel colors, NO cheerful cartoon look, NO flat even daylight lighting.",
        "pacing": "Ombres menaçantes, contre-plongées tendues, gros plans sur les regards et les mains.",
    },
    "comics_us": {
        "label": "Comics américain dynamique",
        "directive": (
            "CLASSIC & MODERN AMERICAN COMIC BOOK ART (DC/Marvel ink & color tradition): bold heroic black brush "
            "inking with dense feathering and cross-hatching in shadows, bold primary CMYK comic colors, Ben-Day "
            "halftone texture accents, dramatic low-angle perspectives and punchy action poses."
        ),
        "avoid": "NO soft watercolor, NO minimalist flat icons, NO chibi/cute anime proportions.",
        "pacing": "Perspectives héroïques en contre-plongée, poses puissantes, tension dramatique maximale.",
    },
    "ghibli": {
        "label": "Animation poétique (style Ghibli)",
        "directive": (
            "HAND-DRAWN STUDIO GHIBLI / HAYAO MIYAZAKI ANIME FILM STILLS IN COMIC PANELS: fine warm dark-brown "
            "pencil/ink outlines (never thick harsh black), lush hand-painted gouache backgrounds with towering "
            "luminous cumulus clouds, dappled sunlight, gentle expressive character faces, nostalgic painterly warmth."
        ),
        "avoid": "NO harsh black vector outlines, NO gritty dark noir, NO 3D CGI plastic look, NO heavy cross-hatching.",
        "pacing": "Respiration visuelle, décors grandioses et vivants, gestes tendres et humains.",
    },
    "gravure_classique": {
        "label": "Gravure & livre illustré XIXe",
        "directive": (
            "19TH-CENTURY ANTIQUE WOOD-ENGRAVING & ETCHING BOOK ILLUSTRATION (Gustave Doré / Jules Verne Hetzel "
            "editions): intricate fine cross-hatched copperplate engraving lines in deep sepia-black ink on aged "
            "cream parchment paper, delicate antique tinted wash, ornate classical panel frames."
        ),
        "avoid": "NO modern digital cel-shading, NO anime/manga style, NO neon or saturated modern colors, NO glossy look.",
        "pacing": "Compositions théâtrales classiques, décors historiques minutieux, gravité littéraire.",
    },
    "peinture_huile": {
        "label": "BD peinte (couleur directe)",
        "directive": (
            "DIRECT-COLOR OIL & GOUACHE PAINTED GRAPHIC NOVEL (Enki Bilal / Alex Ross / Juanjo Guarnido): "
            "rich visible painterly brushstrokes, dramatic chiaroscuro museum-grade lighting, sculpted realistic "
            "expressions without harsh black cartoon outlines, cinematic textured atmosphere."
        ),
        "avoid": "NO flat cartoon colors, NO thick uniform black ink outlines, NO simplistic chibi/minimalist drawing.",
        "pacing": "Tableaux cinématographiques denses, jeux d'ombres et de matières, forte intensité émotionnelle.",
    },
    "minimaliste": {
        "label": "Roman graphique minimaliste / bichromie",
        "directive": (
            "CONTEMPORARY MINIMALIST DUOTONE INDIE GRAPHIC NOVEL: ultra-clean sparse monoline ink drawing, "
            "STRICT TWO-COLOR PALETTE ONLY (deep charcoal ink + one single warm terracotta/ochre accent color) "
            "on an off-white paper background, generous negative space, crisp modern typography in bubbles."
        ),
        "avoid": "NO full multicolor spectrum, NO complex gradients, NO heavy painted textures, NO cluttered backgrounds.",
        "pacing": "Épure visuelle, symboles forts, focalisation sur les dialogues et les silences.",
    },
    "enfant_conte": {
        "label": "Album illustré / Conte",
        "directive": (
            "WARM STORYBOOK GOUACHE & COLORED-PENCIL ILLUSTRATION: soft rounded friendly shapes, textured matte "
            "gouache brushstrokes, luminous pastel storybook palette, whimsical enchanting details, cozy warm light."
        ),
        "avoid": "NO gritty dark noir, NO sharp aggressive manga angles, NO photorealism, NO harsh neon colors.",
        "pacing": "Mise en scène chaleureuse et merveilleuse, expressions lisibles et attachantes.",
    },
}

_SAFE_SEGMENT_RE = re.compile(r"[^A-Za-z0-9_.-]+")

# PNG 1x1 valide minimal (pour le mode démo / tests sans dépendance externe)
_DEMO_PNG_BYTES = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


def _safe_seg(raw: str) -> str:
    cleaned = _SAFE_SEGMENT_RE.sub("_", (raw or "default").strip())[:64]
    return cleaned or "default"


def comic_sheet_dir(settings: Any, user_id: str, sheet_id: str) -> Path:
    base = Path(getattr(settings, "app_data_dir", Path("./data"))).resolve()
    return base / "books_comics" / _safe_seg(user_id) / _safe_seg(sheet_id)


def delete_comic_sheet_assets(settings: Any, user_id: str, sheet_id: str) -> None:
    target = comic_sheet_dir(settings, user_id, sheet_id)
    if target.exists():
        shutil.rmtree(target, ignore_errors=True)


def get_comic_page_image_path(settings: Any, user_id: str, sheet_id: str, page_number: int) -> tuple[Path, str] | None:
    folder = comic_sheet_dir(settings, user_id, sheet_id)
    if not folder.is_dir():
        return None
    for ext, mime in (("png", "image/png"), ("webp", "image/webp"), ("jpg", "image/jpeg")):
        candidate = folder / f"page_{page_number}.{ext}"
        if candidate.is_file():
            return candidate, mime
    return None


def _save_page_image(settings: Any, user_id: str, sheet_id: str, page_number: int, data: bytes, mime: str) -> str:
    folder = comic_sheet_dir(settings, user_id, sheet_id)
    folder.mkdir(parents=True, exist_ok=True)
    ext = "png"
    if "webp" in mime:
        ext = "webp"
    elif "jpeg" in mime or "jpg" in mime:
        ext = "jpg"
    # Nettoyer d'anciennes extensions éventuelles pour cette page
    for old_ext in ("png", "webp", "jpg"):
        old_path = folder / f"page_{page_number}.{old_ext}"
        if old_path.is_file() and old_ext != ext:
            old_path.unlink(missing_ok=True)
    target = folder / f"page_{page_number}.{ext}"
    tmp = target.with_suffix(f".{ext}.tmp")
    tmp.write_bytes(data)
    tmp.replace(target)
    return f"/api/books/{sheet_id}/comic/pages/{page_number}/image"


def compile_comic_page_prompt(
    *,
    book_title: str,
    book_author: str,
    style_id: str,
    aspect_ratio: str,
    visual_bible: str,
    page: dict[str, Any],
    revision_note: str = "",
) -> str:
    """Compile le prompt Nano Banana 3 d'une planche BD complète avec bulles et cartouches en français."""
    style = COMIC_STYLE_PRESETS.get(style_id, COMIC_STYLE_PRESETS["franco_belge"])
    panels = page.get("panels") if isinstance(page.get("panels"), list) else []
    layout_desc = (
        f"Planche de bande dessinée horizontale 16:9 découpée en {max(3, min(4, len(panels) or 3))} cases "
        "bien délimitées par des bordures noires propres et des gouttières blanches."
        if aspect_ratio == "16:9"
        else f"Page complète d'album de bande dessinée verticale 3:4 découpée en {max(4, min(6, len(panels) or 4))} cases "
        "structurées en grille claire (bordures noires propres, gouttières blanches, sens de lecture gauche→droite, haut→bas)."
    )

    lines: list[str] = [
        f"MANDATORY VISUAL ART STYLE — {style['label'].upper()} : {style['directive']}",
        f"STRICT STYLE EXCLUSIONS (DO NOT VIOLATE) : {style['avoid']}",
        f"Planche BD n°{page.get('page_number', 1)} adaptant le livre « {book_title} » ({book_author}).",
        f"Mise en page : {layout_desc}",
        f"Bible visuelle constante des personnages et décors : {visual_bible}",
        f"Ambiance lumineuse & émotionnelle de cette planche : {str(page.get('page_mood') or 'fidèle à la scène').strip()}",
        f"Bandeau titre discret en haut de planche : « {page.get('title', '')} ».",
    ]
    narration = str(page.get("narration_caption") or "").strip()
    if narration:
        lines.append(f"Cartouche narratif rectangulaire en haut de la case 1 : « {narration} ».")

    lines.append("Détail précis de chaque case (respecte l'ordre exact et écris les bulles en FRANÇAIS lisible sans aucune faute) :")
    for idx, panel in enumerate(panels[:6], start=1):
        if not isinstance(panel, dict):
            continue
        shot = str(panel.get("shot") or "Plan moyen").strip()
        camera = str(panel.get("camera_angle") or "").strip()
        scene = str(panel.get("scene") or "").strip()
        speaker = str(panel.get("speaker") or "").strip()
        bubble = str(panel.get("bubble") or "").strip()
        sfx = str(panel.get("sfx") or "").strip()
        framing = f"{shot}, {camera}" if camera else shot
        panel_line = f"- Case {idx} ({framing}) : {scene}"
        if bubble:
            who = f" ({speaker})" if speaker else ""
            panel_line += f' | Bulle de dialogue blanche bien lisible{who} : « {bubble} »'
        if sfx:
            panel_line += f' | Onomatopée graphique : « {sfx} »'
        lines.append(panel_line)

    if revision_note.strip():
        lines.append(f"Correction demandée pour cette planche : {revision_note.strip()}")

    lines.append(
        f"RAPPEL IMPÉRATIF DE STYLE : L'image entière DOIT être immédiatement reconnaissable comme du style "
        f"« {style['label']} » ({style['directive']}). {style['avoid']} "
        "TOUS les textes dans les bulles et cartouches doivent être EXCLUSIVEMENT en FRANÇAIS "
        "avec une typographie BD propre, nette, grande et parfaitement lisible. ZÉRO mot en anglais, zéro charabia, "
        "zéro texte coupé par les bords. Respecte fidèlement l'apparence des personnages définie dans la bible visuelle."
    )
    return "\n".join(lines)


def _build_demo_storyboard(
    *,
    book_title: str,
    book_author: str,
    pages_count: int,
    style_id: str,
    aspect_ratio: str,
) -> dict[str, Any]:
    pages: list[dict[str, Any]] = []
    for idx in range(1, pages_count + 1):
        pages.append(
            {
                "page_number": idx,
                "title": f"Planche {idx} — Acte {idx} de {book_title}",
                "chapter_ref": f"Partie {idx}",
                "narration_caption": f"Épisode {idx} : l'histoire de {book_title} avance vers un tournant décisif.",
                "panels": [
                    {
                        "shot": "Plan large",
                        "scene": f"Décor emblématique de {book_title}, lumière expressive.",
                        "speaker": "Protagoniste",
                        "bubble": f"Tout commence vraiment ici, dans ce chapitre {idx}…",
                    },
                    {
                        "shot": "Plan rapproché",
                        "scene": "Échange tendu entre les deux personnages principaux.",
                        "speaker": "Interlocuteur",
                        "bubble": "Tu ne peux pas ignorer les conséquences de ce choix !",
                    },
                    {
                        "shot": "Gros plan",
                        "scene": "Expression déterminée du protagoniste face à son destin.",
                        "speaker": "Protagoniste",
                        "bubble": "J'irai jusqu'au bout, quoi qu'il en coûte.",
                    },
                ],
                "image_url": None,
                "status": "pending",
                "error": None,
            }
        )
    return {
        "style": style_id,
        "aspect_ratio": aspect_ratio,
        "model": COMIC_IMAGE_PRIMARY_MODEL,
        "visual_bible": f"Protagoniste en tenue d'époque fidèle à {book_title} ({book_author}), décors cohérents et lumineux.",
        "pages": pages,
        "generated_at": now().isoformat(),
    }


async def generate_book_comic_storyboard(
    settings: Any,
    *,
    book_title: str,
    book_author: str,
    summary_text: str,
    characters: list[dict[str, Any]],
    places: list[dict[str, Any]],
    pages_count: int = 6,
    style_id: str = "franco_belge",
    aspect_ratio: str = "16:9",
) -> dict[str, Any]:
    """Génère le storyboard BD complet (bible visuelle + N planches avec bulles FR) via Gemini Helium."""
    clamped_pages = max(3, min(12, int(pages_count)))
    if style_id not in COMIC_STYLE_PRESETS:
        style_id = "franco_belge"
    if aspect_ratio not in {"16:9", "3:4"}:
        aspect_ratio = "16:9"

    if getattr(settings, "demo_mode", False):
        return _build_demo_storyboard(
            book_title=book_title,
            book_author=book_author,
            pages_count=clamped_pages,
            style_id=style_id,
            aspect_ratio=aspect_ratio,
        )

    assert_online_provider(settings, "la création du storyboard BD")
    style = COMIC_STYLE_PRESETS[style_id]
    chars_txt = ", ".join(
        f"{c.get('name', '')} ({c.get('role', '')} — {str(c.get('portrait') or '')[:120]})"
        for c in characters[:8]
    ) or "Personnages principaux"
    places_txt = ", ".join(
        f"{p.get('name', '')} ({str(p.get('description') or '')[:100]})"
        for p in places[:6]
    ) or "Lieux clés"
    panels_per_page = 3 if aspect_ratio == "16:9" else 4

    prompt = f"""Tu es un scénariste de bande dessinée primé à Angoulême. Adapte le livre « {book_title} » ({book_author}) en un storyboard BANDE DESSINÉE complet et cinématographique de {clamped_pages} planches qui raconte fidèlement TOUTE l'histoire du début à la fin (exposition → élément perturbateur → péripéties → climax → dénouement).

Style graphique retenu : {style['label']} — {style['pacing']}
Personnages clés : {chars_txt}
Lieux clés : {places_txt}
Résumé de l'œuvre :
{summary_text[:6500]}

Exigences de scénarisation (QUALITÉ PRO) :
- `visual_bible` (5-7 phrases précises) : décris pour chacun des 2 à 4 personnages principaux son âge, visage, coiffure, costume exact (couleurs/accessoires fixes) et les traits architecturaux/chromatiques des décors majeurs afin qu'ils restent 100 % reconnaissables de la planche 1 à la planche {clamped_pages}.
- Exactement {clamped_pages} planches (`page_number` 1..{clamped_pages}) avec une vraie progression dramatique (aucun trou narratif entre deux planches).
- Chaque planche contient {panels_per_page} cases (`panels`) :
  - `scene` : description visuelle ULTRA-CONCRÈTE et filmique (action physique, posture, expression du visage, objet en main, arrière-plan précis, lumière) — INTERDIT d'écrire des résumés abstraits comme « ils discutent de leurs problèmes ».
  - `shot` + `camera_angle` : varie les cadrages (Plan large, Plan moyen, Plan américain, Gros plan, Très gros plan ; Niveau des yeux, Plongée, Contre-plongée, Amorces).
  - `bubble` : dialogue naturel, vivant et percutant en FRANÇAIS (strictement ≤ 14 mots pour une lisibilité parfaite sur la planche), jamais redondant avec le cartouche narratif.
  - `sfx` : onomatopée BD optionnelle courte (ex. « CRAC ! », « TOC TOC ! », ou vide "").
  - `page_mood` : ambiance lumineuse & émotionnelle de la planche (ex. « Crépuscule doré mélancolique », « Clarté froide et tendue »).

Retourne EXCLUSIVEMENT cet objet JSON valide :
{{
  "visual_bible": "Bible visuelle précise et constante des personnages et décors...",
  "pages": [
    {{
      "page_number": 1,
      "title": "Titre évocateur de la planche",
      "chapter_ref": "Chapitre / Acte correspondant",
      "page_mood": "Ambiance lumineuse et émotionnelle",
      "narration_caption": "Cartouche narratif court et percutant en français (≤ 18 mots)",
      "panels": [
        {{
          "shot": "Plan large / Plan moyen / Gros plan",
          "camera_angle": "Contre-plongée / Niveau des yeux / Plongée",
          "scene": "Description visuelle concrète, postures, expressions, décor, lumière",
          "speaker": "Nom du personnage qui parle (ou vide)",
          "bubble": "Dialogue court et naturel en français (≤ 14 mots)",
          "sfx": ""
        }}
      ]
    }}
  ]
}}"""

    raw = await _call_book_llm(
        settings,
        [
            {"role": "system", "content": "Tu es scénariste de bande dessinée exigeant et professeur de Lettres. Réponds uniquement en JSON valide en français."},
            {"role": "user", "content": prompt},
        ],
        max_tokens=9000,
        temperature=0.45,
        timeout_seconds=120.0,
    )
    parsed = extract_json_object(raw) or {}
    raw_pages = parsed.get("pages") if isinstance(parsed.get("pages"), list) else []
    if not raw_pages:
        raise ProviderError("Le storyboard BD n'a pas pu être généré en JSON valide.")

    return _normalize_storyboard_payload(
        parsed,
        clamped_pages=clamped_pages,
        style_id=style_id,
        aspect_ratio=aspect_ratio,
    )


def _normalize_storyboard_payload(
    parsed: dict[str, Any],
    *,
    clamped_pages: int,
    style_id: str,
    aspect_ratio: str,
) -> dict[str, Any]:
    raw_pages = parsed.get("pages") if isinstance(parsed.get("pages"), list) else []
    norm_pages: list[dict[str, Any]] = []
    for idx, item in enumerate(raw_pages[:clamped_pages], start=1):
        if not isinstance(item, dict):
            continue
        panels_raw = item.get("panels") if isinstance(item.get("panels"), list) else []
        panels = [
            {
                "shot": str(p.get("shot") or "Plan moyen").strip()[:60],
                "camera_angle": str(p.get("camera_angle") or "").strip()[:60],
                "scene": str(p.get("scene") or "").strip()[:600],
                "speaker": str(p.get("speaker") or "").strip()[:80],
                "bubble": str(p.get("bubble") or "").strip()[:220],
                "sfx": str(p.get("sfx") or "").strip()[:40],
            }
            for p in panels_raw[:6]
            if isinstance(p, dict) and str(p.get("scene") or "").strip()
        ]
        norm_pages.append(
            {
                "page_number": idx,
                "title": str(item.get("title") or f"Planche {idx}").strip()[:140],
                "chapter_ref": str(item.get("chapter_ref") or "").strip()[:80],
                "page_mood": str(item.get("page_mood") or "").strip()[:140],
                "narration_caption": str(item.get("narration_caption") or "").strip()[:260],
                "panels": panels,
                "image_url": None,
                "status": "pending",
                "error": None,
            }
        )

    return {
        "style": style_id,
        "aspect_ratio": aspect_ratio,
        "model": COMIC_IMAGE_PRIMARY_MODEL,
        "visual_bible": str(parsed.get("visual_bible") or "").strip()[:2000],
        "review_notes": [
            str(n).strip()[:280]
            for n in (parsed.get("review_notes") if isinstance(parsed.get("review_notes"), list) else [])[:6]
            if str(n).strip()
        ],
        "pages": norm_pages,
        "generated_at": now().isoformat(),
    }


async def review_book_comic_storyboard(
    settings: Any,
    *,
    book_title: str,
    book_author: str,
    style_id: str,
    aspect_ratio: str,
    storyboard: dict[str, Any],
) -> dict[str, Any]:
    """Agent Relecteur & Directeur Artistique : audite et muscle le storyboard avant l'envoi vers Nano Banana 3."""
    pages = storyboard.get("pages") if isinstance(storyboard.get("pages"), list) else []
    clamped_pages = max(1, len(pages))
    if getattr(settings, "demo_mode", False):
        reviewed = dict(storyboard)
        reviewed["review_notes"] = [
            "Transitions narratives vérifiées entre toutes les planches.",
            "Bulles raccourcies pour une lisibilité optimale en BD.",
            f"Cadrages et ambiances alignés sur le style « {COMIC_STYLE_PRESETS.get(style_id, COMIC_STYLE_PRESETS['franco_belge'])['label']} ».",
        ]
        return reviewed

    assert_online_provider(settings, "la relecture du storyboard BD")
    style = COMIC_STYLE_PRESETS.get(style_id, COMIC_STYLE_PRESETS["franco_belge"])
    import json as _json

    draft_json = _json.dumps(
        {
            "visual_bible": storyboard.get("visual_bible", ""),
            "pages": [
                {
                    "page_number": p.get("page_number"),
                    "title": p.get("title"),
                    "chapter_ref": p.get("chapter_ref"),
                    "page_mood": p.get("page_mood", ""),
                    "narration_caption": p.get("narration_caption"),
                    "panels": p.get("panels", []),
                }
                for p in pages
                if isinstance(p, dict)
            ],
        },
        ensure_ascii=False,
    )[:14000]

    review_prompt = f"""Tu es Directeur Artistique et Éditeur en chef de bande dessinée.
Relis, corrige et MUSCLE ce brouillon de storyboard adaptant « {book_title} » ({book_author}) avant son envoi au dessinateur Nano Banana 3.

Style graphique cible : {style['label']} ({style['pacing']})

Brouillon à relire :
{draft_json}

Grille de relecture obligatoire :
1. **Continuité & fidélité** : vérifie que l'histoire avance logiquement du début à la fin sans saut obscur et que les personnages conservent exactement les mêmes vêtements/attributs visuels.
2. **Puissance visuelle** : remplace toute description vague (« ils discutent », « il est triste ») par une mise en scène visuelle concrète (posture, regard, décor, lumière, objet, angle de caméra) adaptée au style « {style['label']} ».
3. **Bulles percutantes & lisibles** : raccourcis toute bulle dépassant 14 mots, corrige toute faute d'orthographe en français, supprime toute redondance entre cartouche narratif et bulles.
4. **Règle de format** : conserve exactement {clamped_pages} planches et le même nombre de cases par planche.

Retourne EXCLUSIVEMENT un objet JSON valide contenant la version améliorée :
{{
  "review_notes": ["Amélioration concrète 1", "Amélioration concrète 2", "Amélioration concrète 3"],
  "visual_bible": "Bible visuelle consolidée...",
  "pages": [ ... ]
}}"""

    try:
        raw = await _call_book_llm(
            settings,
            [
                {"role": "system", "content": "Tu es éditeur BD et directeur artistique exigeant. Réponds uniquement en JSON valide en français."},
                {"role": "user", "content": review_prompt},
            ],
            max_tokens=9500,
            temperature=0.35,
            timeout_seconds=120.0,
        )
        parsed = extract_json_object(raw)
        if parsed and isinstance(parsed.get("pages"), list) and len(parsed["pages"]) >= max(1, clamped_pages - 1):
            return _normalize_storyboard_payload(
                parsed,
                clamped_pages=clamped_pages,
                style_id=style_id,
                aspect_ratio=aspect_ratio,
            )
    except OfflineModeError:
        raise
    except Exception as exc:
        _logger.warning("Agent relecteur storyboard BD non bloquant : %s", exc)

    return storyboard


def _is_transient_image_error(exc: Exception) -> bool:
    msg = f"{type(exc).__name__} {exc}".lower()
    return any(marker in msg for marker in _TRANSIENT_ERROR_MARKERS)


async def _render_single_banana3_image(
    settings: Any,
    prompt: str,
    *,
    aspect_ratio: str,
) -> tuple[bytes, str]:
    if getattr(settings, "demo_mode", False):
        return _DEMO_PNG_BYTES, "image/png"

    assert_online_provider(settings, "le rendu d'une planche BD Nano Banana 3")
    last_exc: Exception | None = None
    model_attempts: list[tuple[str, int]] = [
        (COMIC_IMAGE_PRIMARY_MODEL, 3),
        (COMIC_IMAGE_FALLBACK_MODEL, 2),
    ]
    for model_id, max_attempts in model_attempts:
        for attempt in range(max_attempts):
            try:
                kwargs: dict[str, Any] = {
                    "aspect_ratio": aspect_ratio,
                    "model": model_id,
                    "image_size": "2K",
                }
                if model_id == COMIC_IMAGE_PRIMARY_MODEL:
                    kwargs["thinking_level"] = "HIGH"
                return await generate_image(settings, prompt, **kwargs)
            except OfflineModeError:
                raise
            except Exception as exc:
                last_exc = exc
                is_transient = _is_transient_image_error(exc)
                _logger.warning(
                    "Planche BD (%s) tentative %d/%d échouée : %s",
                    model_id,
                    attempt + 1,
                    max_attempts,
                    exc,
                )
                if is_transient and attempt + 1 < max_attempts:
                    base_wait = COMIC_RETRY_BACKOFF_SECONDS[min(attempt, len(COMIC_RETRY_BACKOFF_SECONDS) - 1)]
                    await asyncio.sleep(base_wait + random.uniform(0.3, 1.4))
                    continue
                break
    raise ProviderError(f"Échec du rendu Nano Banana 3 après tentatives et repli : {last_exc}")


async def render_book_comic_pages(
    settings: Any,
    *,
    user_id: str,
    sheet_id: str,
    book_title: str,
    book_author: str,
    comic_data: dict[str, Any],
    only_page_number: int | None = None,
    revision_note: str = "",
) -> dict[str, Any]:
    """Rend toutes les planches (ou une seule planche) via Nano Banana 3 et les enregistre sur disque."""
    style_id = str(comic_data.get("style") or "franco_belge")
    aspect_ratio = str(comic_data.get("aspect_ratio") or "16:9")
    visual_bible = str(comic_data.get("visual_bible") or "")
    pages = comic_data.get("pages") if isinstance(comic_data.get("pages"), list) else []

    for page in pages:
        if not isinstance(page, dict):
            continue
        pnum = int(page.get("page_number") or 0)
        if only_page_number is not None and pnum != only_page_number:
            continue
        prompt = compile_comic_page_prompt(
            book_title=book_title,
            book_author=book_author,
            style_id=style_id,
            aspect_ratio=aspect_ratio,
            visual_bible=visual_bible,
            page=page,
            revision_note=revision_note if only_page_number == pnum else "",
        )
        try:
            img_bytes, mime = await _render_single_banana3_image(
                settings,
                prompt,
                aspect_ratio=aspect_ratio,
            )
            url = _save_page_image(settings, user_id, sheet_id, pnum, img_bytes, mime)
            page["image_url"] = f"{url}?v={int(now().timestamp())}"
            page["status"] = "ready"
            page["error"] = None
        except OfflineModeError:
            raise
        except Exception as exc:
            page["status"] = "error"
            page["error"] = str(exc)[:300]

    comic_data["updated_at"] = now().isoformat()
    return comic_data


def build_book_comic_pdf(
    settings: Any,
    *,
    user_id: str,
    sheet_id: str,
    comic_data: dict[str, Any],
) -> bytes | None:
    """Assemble toutes les planches BD locales en un unique document PDF multi-pages (100 % hors-ligne)."""
    pages = comic_data.get("pages") if isinstance(comic_data.get("pages"), list) else []
    page_numbers = sorted(
        {int(p.get("page_number") or 0) for p in pages if isinstance(p, dict) and int(p.get("page_number") or 0) > 0}
    )
    rgb_pages: list[Image.Image] = []
    try:
        for pnum in page_numbers:
            found = get_comic_page_image_path(settings, user_id, sheet_id, pnum)
            if found is None:
                continue
            path, _mime = found
            with Image.open(path) as img:
                rgb_pages.append(img.convert("RGB"))
        if not rgb_pages:
            return None
        buf = io.BytesIO()
        rgb_pages[0].save(
            buf,
            format="PDF",
            save_all=True,
            append_images=rgb_pages[1:],
            resolution=150.0,
        )
        return buf.getvalue()
    finally:
        for im in rgb_pages:
            im.close()
