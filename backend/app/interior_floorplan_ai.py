"""Scan architectural multi-photos → Description ultra-précise → Plan 2D vectoriel (`PlanShape[]`).

Format unifié partagé avec `frontend/components/interior-floorplan-drawer.tsx` :
- Repère canvas : `1000 × 700` px (`50 px = 1 m`, grille `25 px = 0,5 m`).
- Formes autorisées : `wall`, `door`, `window`, `furniture`, `freehand`, `text`.
"""

from __future__ import annotations

import base64
import json
import logging
import math
import re
import uuid
from typing import Any

import httpx

from .ai_models_config import get_task_model
from .config import Settings
from .google_cloud import ProviderError, check_response, json_body, post_chat_completion
from .interior_models import InteriorRoom, InteriorRoomAsset
from .interior_storage import read_interior_file
from .offline_mode import assert_online_provider

_logger = logging.getLogger("clair.interior_floorplan_ai")
_AI_TIMEOUT = httpx.Timeout(connect=15.0, read=120.0, write=30.0, pool=15.0)
_JSON_FENCE_RE = re.compile(r"```(?:json)?\s*\r?\n(.*?)\r?\n?\s*```", re.DOTALL | re.IGNORECASE)


def _extract_choice_text(data: dict[str, Any]) -> str:
    """Extrait le texte de `choices[0].message.content` (str ou liste de blocs multimodaux)."""
    choices = data.get("choices") or []
    if not choices or not isinstance(choices[0], dict):
        return ""
    msg = choices[0].get("message") or {}
    val = msg.get("content")
    if isinstance(val, str):
        return val.strip()
    if isinstance(val, list):
        parts_txt = [
            str(item.get("text") or "")
            for item in val
            if isinstance(item, dict) and item.get("text")
        ]
        return "\n".join(parts_txt).strip()
    return ""

CANVAS_W = 1000
CANVAS_H = 700
PX_PER_METER = 50.0
MAX_FLOORPLAN_SHAPES = 120


def _clamp_x(val: Any) -> int:
    try:
        num = float(val)
    except (TypeError, ValueError):
        return 500
    return int(max(25, min(CANVAS_W - 25, round(num))))


def _clamp_y(val: Any) -> int:
    try:
        num = float(val)
    except (TypeError, ValueError):
        return 350
    return int(max(25, min(CANVAS_H - 25, round(num))))


def _shape_id(raw_id: Any) -> str:
    s = str(raw_id or "").strip()
    if s and len(s) <= 40:
        return s
    return uuid.uuid4().hex[:12]


def sanitize_floorplan_shapes(raw_shapes: Any, *, max_shapes: int = MAX_FLOORPLAN_SHAPES) -> list[dict[str, Any]]:
    """Valide, borne et nettoie un tableau de formes `PlanShape[]` pour l'éditeur 2D."""
    if not isinstance(raw_shapes, list):
        return []
    out: list[dict[str, Any]] = []
    for item in raw_shapes[:max_shapes]:
        if not isinstance(item, dict):
            continue
        kind = str(item.get("kind") or "").strip().lower()
        sid = _shape_id(item.get("id"))

        if kind in {"wall", "door", "window"}:
            a = item.get("a")
            b = item.get("b")
            if not isinstance(a, dict) or not isinstance(b, dict):
                continue
            ax, ay = _clamp_x(a.get("x")), _clamp_y(a.get("y"))
            bx, by = _clamp_x(b.get("x")), _clamp_y(b.get("y"))
            if math.hypot(bx - ax, by - ay) < 12:
                continue
            out.append({"id": sid, "kind": kind, "a": {"x": ax, "y": ay}, "b": {"x": bx, "y": by}})
        elif kind == "furniture":
            x = _clamp_x(item.get("x"))
            y = _clamp_y(item.get("y"))
            try:
                w = int(round(float(item.get("w", 0))))
                h = int(round(float(item.get("h", 0))))
            except (TypeError, ValueError):
                continue
            w = max(-700, min(700, w))
            h = max(-550, min(550, h))
            if abs(w) < 15 or abs(h) < 15:
                continue
            label = str(item.get("label") or "Élément").strip()[:60] or "Élément"
            out.append({"id": sid, "kind": "furniture", "x": x, "y": y, "w": w, "h": h, "label": label})
        elif kind == "text":
            x = _clamp_x(item.get("x"))
            y = _clamp_y(item.get("y"))
            txt = str(item.get("text") or "").strip()[:80]
            if not txt:
                continue
            out.append({"id": sid, "kind": "text", "x": x, "y": y, "text": txt})
        elif kind == "freehand":
            pts_raw = item.get("points")
            if not isinstance(pts_raw, list) or len(pts_raw) < 2:
                continue
            pts = []
            for p in pts_raw[:250]:
                if isinstance(p, dict):
                    pts.append({"x": _clamp_x(p.get("x")), "y": _clamp_y(p.get("y"))})
            if len(pts) >= 2:
                out.append({"id": sid, "kind": "freehand", "points": pts})
    return out


def summarize_floorplan_shapes(shapes: list[dict[str, Any]]) -> str:
    """Produit un résumé textuel structuré du plan 2D (pour l'Architecte IA et Nano Banana 3)."""
    if not shapes:
        return ""
    walls = [s for s in shapes if s.get("kind") == "wall"]
    doors = [s for s in shapes if s.get("kind") == "door"]
    windows = [s for s in shapes if s.get("kind") == "window"]
    furn = [s for s in shapes if s.get("kind") == "furniture"]
    texts = [s for s in shapes if s.get("kind") == "text"]

    lines: list[str] = [
        f"Plan 2D structuré ({len(walls)} murs, {len(doors)} porte(s), {len(windows)} fenêtre(s), {len(furn)} élément(s)/meuble(s)) :"
    ]
    if walls:
        xs = [p["x"] for w in walls for p in (w["a"], w["b"])]
        ys = [p["y"] for w in walls for p in (w["a"], w["b"])]
        span_w = (max(xs) - min(xs)) / PX_PER_METER
        span_h = (max(ys) - min(ys)) / PX_PER_METER
        lines.append(f"- Emprise globale estimée sur le plan : ~{span_w:.1f} m (largeur G↔D) × ~{span_h:.1f} m (profondeur Haut↔Bas).")
    for f in furn[:16]:
        cx = f["x"] + f["w"] / 2
        cy = f["y"] + f["h"] / 2
        horiz = "gauche" if cx < 420 else ("droite" if cx > 580 else "centre")
        vert = "fond (haut)" if cy < 270 else ("entrée (bas)" if cy > 430 else "milieu")
        wm = abs(f["w"]) / PX_PER_METER
        hm = abs(f["h"]) / PX_PER_METER
        lines.append(f"- Élément « {f['label']} » : zone {horiz} / {vert} (~{wm:.1f} × {hm:.1f} m).")
    if texts:
        labels = ", ".join(t["text"] for t in texts[:8])
        lines.append(f"- Annotations du plan : {labels}.")
    return "\n".join(lines)


def _data_url(data: bytes, mime_type: str) -> str:
    return f"data:{mime_type};base64,{base64.b64encode(data).decode('ascii')}"


SCAN_DESCRIPTION_PROMPT = """Tu es un architecte métreur expert. Analyse attentivement TOUTES les photos fournies de cette pièce pour produire une **description architecturale ultra-précise et structurée en français** qui servira de source de vérité pour dessiner le plan 2D et générer des rendus sans erreur spatiale.

Structure obligatoire (concise, factuelle, zéro bla-bla) :
1. **Forme & dimensions estimées** : forme de la pièce (rectangle, en L, couloir...), largeur × profondeur estimées en mètres, hauteur sous plafond estimée.
2. **Repère d'orientation** : précise clairement la vue de référence (« En entrant par la porte / face au mur du fond »).
3. **Mur du fond (face)** : ouvertures (fenêtre, baie, porte), revêtement actuel, équipements fixes (baignoire, douche, niche, radiateur, cuisine...).
4. **Mur de gauche** : liste du plus proche au plus loin (porte + sens d'ouverture si visible, sèche-serviettes/radiateur, fenêtres, meubles, couleur/carrelage).
5. **Mur de droite** : liste du plus proche au plus loin (WC, muret/cloison, meuble vasque, miroir, colonne de douche, placards, canapé, etc.).
6. **Mur d'entrée (dos)** : porte d'entrée, placards, renfoncements (si visible ou déductible).
7. **Sol, plafond & éclairage** : type et teinte du sol, spots/suspensions, lumière naturelle.

Règle stricte : distingue toujours explicitement GAUCHE et DROITE depuis le même point d'observation cohérent, et signale clairement ce qui est estimé vs directement visible."""


FLOORPLAN_GENERATION_PROMPT = """Tu es un architecte dessinateur 2D. À partir de la description architecturale (source de vérité prioritaire) et des photos de la pièce, génère un **plan 2D propre et réaliste** au format JSON strict compatible avec notre éditeur interactif.

Repère du canvas :
- Dimensions : `1000 × 700` px.
- Échelle : `50 px = 1 m` (1 carreau = `25 px = 0,5 m`). Arrondis toutes les coordonnées à des multiples de `25`.
- Orientation conventionnelle :
  - **HAUT du plan (`y` petit, ex. `125`)** = **Mur du fond** (ex. fenêtre / baignoire / mur principal face à l'entrée).
  - **BAS du plan (`y` grand, ex. `575`)** = **Mur d'entrée** (porte d'entrée).
  - **GAUCHE du plan (`x` petit)** = **Mur de gauche** (quand on regarde vers le mur du fond).
  - **DROITE du plan (`x` grand)** = **Mur de droite** (quand on regarde vers le mur du fond).
- Centre la pièce dans la zone `[150..850] × [100..600]`.

Format JSON STRICT (retourne UNIQUEMENT un tableau JSON valide dans un bloc ```json ... ```) :
Chaque objet doit être l'un des types suivants :
- Mur ou cloison/muret : `{"kind":"wall","a":{"x":250,"y":150},"b":{"x":750,"y":150}}`
- Porte (sur un mur) : `{"kind":"door","a":{"x":275,"y":550},"b":{"x":350,"y":550}}`
- Fenêtre (sur un mur) : `{"kind":"window","a":{"x":425,"y":150},"b":{"x":575,"y":150}}`
- Meuble ou équipement fixe (baignoire, douche, vasque, WC, canapé, table, lit, sèche-serviettes...) :
  `{"kind":"furniture","x":550,"y":250,"w":150,"h":75,"label":"Meuble vasque"}`
- Étiquette texte : `{"kind":"text","x":500,"y":85,"text":"Mur du fond"}`

Règles de qualité :
1. Trace le périmètre complet de la pièce avec des `wall` jointifs (plus les cloisons/murets intérieurs éventuels).
2. Place les `window` et `door` exactement sur les segments de murs correspondants.
3. Place chaque équipement/meuble important (`furniture`) sur le BON côté (gauche vs droite, fond vs entrée) avec des proportions réalistes (`50 px = 1 m`) et un `label` court en français.
4. Maximum 45 éléments, zéro chevauchement absurde."""


async def scan_room_description(
    settings: Settings,
    *,
    user_id: str,
    room: InteriorRoom,
    assets: list[InteriorRoomAsset],
) -> tuple[str, str]:
    """Scanne jusqu'à 6 photos d'angles de la pièce et produit une description architecturale précise."""
    assert_online_provider(settings, "le scan architectural de la pièce")

    photos = [a for a in assets if a.kind == "photo"]
    if not photos:
        raise ProviderError("Ajoutez au moins une photo de la pièce avant de lancer le scan.")

    if settings.demo_mode:
        demo_desc = (
            f"### 1. Forme & dimensions estimées\n"
            f"- Pièce **{room.name}** ({room.room_type}) de forme rectangulaire, estimée à **4,0 m × 3,0 m** (~12 m²), hauteur sous plafond ~2,50 m.\n\n"
            f"### 2. Repère d'orientation\n"
            f"- Observation depuis la porte d'entrée en regardant vers le mur du fond ({len(photos)} photo(s) analysée(s)).\n\n"
            f"### 3. Mur du fond (face)\n"
            f"- Fenêtre centrale lumineuse, revêtement mural uni.\n\n"
            f"### 4. Mur de gauche\n"
            f"- Libre sur la partie avant, radiateur mural en milieu de paroi.\n\n"
            f"### 5. Mur de droite\n"
            f"- Zone d'aménagement principale (mobilier / équipements fixes).\n\n"
            f"### 6. Mur d'entrée (dos)\n"
            f"- Porte d'entrée côté gauche ouvrant vers l'intérieur.\n\n"
            f"### 7. Sol, plafond & éclairage\n"
            f"- Sol homogène clair, plafond blanc avec éclairage central."
        )
        return demo_desc, "demo/interior-scan"

    primary_id = room.primary_asset_id
    photos_sorted = sorted(photos, key=lambda a: (0 if a.id == primary_id else 1, a.created_at))[:6]

    parts: list[dict[str, Any]] = [
        {
            "type": "text",
            "text": (
                f"Pièce : {room.name} (type : {room.room_type})\n"
                f"Notes existantes de l'utilisateur : {room.notes or 'Aucune.'}\n"
                f"Nombre de photos fournies : {len(photos_sorted)}"
            ),
        }
    ]
    for idx, photo in enumerate(photos_sorted, start=1):
        raw = read_interior_file(settings, user_id, photo.file_path)
        if raw:
            tag = "Photo principale" if photo.id == primary_id else f"Angle {idx}"
            parts.append({"type": "text", "text": f"[{tag} : {photo.label}]"})
            parts.append({"type": "image_url", "image_url": {"url": _data_url(raw, photo.mime_type)}})

    model = get_task_model("interior_architect")
    fallback_model = "google/gemini-3.8-flash"
    req_body: dict[str, Any] = {
        "model": model,
        "messages": [
            {"role": "system", "content": SCAN_DESCRIPTION_PROMPT},
            {"role": "user", "content": parts},
        ],
        "temperature": 0.25,
        "max_tokens": 4096,
        "reasoning": {"effort": "low"},
    }

    async with httpx.AsyncClient(timeout=_AI_TIMEOUT, follow_redirects=False) as client:
        resp = await post_chat_completion(settings, req_body, client=client)
        check_response(resp, "Scan architectural")
        data = json_body(resp, "Scan architectural")
        content = _extract_choice_text(data)
        used_model = str(data.get("model") or model)

        if not content:
            finish = (data.get("choices") or [{}])[0].get("finish_reason")
            _logger.warning(
                "Scan architectural vide sur %s (finish_reason=%s) — nouvelle tentative sur %s sans réflexion longue.",
                used_model,
                finish,
                fallback_model,
            )
            retry_body = {
                "model": fallback_model,
                "messages": req_body["messages"],
                "temperature": 0.25,
                "max_tokens": 4096,
            }
            resp2 = await post_chat_completion(settings, retry_body, client=client)
            check_response(resp2, "Scan architectural")
            data2 = json_body(resp2, "Scan architectural")
            content = _extract_choice_text(data2)
            used_model = str(data2.get("model") or fallback_model)

    if not content:
        raise ProviderError("Le scan architectural a retourné une description vide.")
    return content, used_model


async def generate_room_floorplan(
    settings: Settings,
    *,
    user_id: str,
    room: InteriorRoom,
    assets: list[InteriorRoomAsset],
) -> tuple[list[dict[str, Any]], str]:
    """Déduit un plan 2D vectoriel (`PlanShape[]`) depuis la description validée et les photos."""
    assert_online_provider(settings, "la génération du plan 2D")

    photos = [a for a in assets if a.kind == "photo"]
    description = (room.room_description or "").strip()
    if not description and not photos:
        raise ProviderError("Renseignez une description ou ajoutez au moins une photo avant de générer le plan 2D.")

    if settings.demo_mode:
        demo_shapes = sanitize_floorplan_shapes(
            [
                {"kind": "wall", "a": {"x": 275, "y": 150}, "b": {"x": 725, "y": 150}},
                {"kind": "wall", "a": {"x": 725, "y": 150}, "b": {"x": 725, "y": 550}},
                {"kind": "wall", "a": {"x": 725, "y": 550}, "b": {"x": 275, "y": 550}},
                {"kind": "wall", "a": {"x": 275, "y": 550}, "b": {"x": 275, "y": 150}},
                {"kind": "window", "a": {"x": 425, "y": 150}, "b": {"x": 575, "y": 150}},
                {"kind": "door", "a": {"x": 325, "y": 550}, "b": {"x": 400, "y": 550}},
                {"kind": "furniture", "x": 550, "y": 250, "w": 150, "h": 125, "label": "Zone principale"},
                {"kind": "text", "x": 450, "y": 115, "text": "Mur du fond"},
            ]
        )
        return demo_shapes, "demo/interior-floorplan"

    parts: list[dict[str, Any]] = [
        {
            "type": "text",
            "text": (
                f"Pièce : {room.name} (type : {room.room_type})\n"
                f"Notes : {room.notes or 'Aucune.'}\n\n"
                f"DESCRIPTION ARCHITECTURALE VALIDÉE (SOURCE DE VÉRITÉ) :\n"
                f"{description or 'Non renseignée — déduis depuis les photos.'}"
            ),
        }
    ]
    primary_id = room.primary_asset_id
    photos_sorted = sorted(photos, key=lambda a: (0 if a.id == primary_id else 1, a.created_at))[:4]
    for photo in photos_sorted:
        raw = read_interior_file(settings, user_id, photo.file_path)
        if raw:
            parts.append({"type": "text", "text": f"[Photo : {photo.label}]"})
            parts.append({"type": "image_url", "image_url": {"url": _data_url(raw, photo.mime_type)}})

    model = get_task_model("interior_architect")
    fallback_model = "google/gemini-3.8-flash"
    req_body: dict[str, Any] = {
        "model": model,
        "messages": [
            {"role": "system", "content": FLOORPLAN_GENERATION_PROMPT},
            {"role": "user", "content": parts},
        ],
        "temperature": 0.15,
        "max_tokens": 4096,
        "reasoning": {"effort": "low"},
    }

    async with httpx.AsyncClient(timeout=_AI_TIMEOUT, follow_redirects=False) as client:
        resp = await post_chat_completion(settings, req_body, client=client)
        check_response(resp, "Génération plan 2D")
        data = json_body(resp, "Génération plan 2D")
        raw_text = _extract_choice_text(data)
        used_model = str(data.get("model") or model)

        if not raw_text:
            _logger.warning("Génération plan 2D vide sur %s — nouvelle tentative sur %s.", used_model, fallback_model)
            retry_body = {
                "model": fallback_model,
                "messages": req_body["messages"],
                "temperature": 0.15,
                "max_tokens": 4096,
            }
            resp2 = await post_chat_completion(settings, retry_body, client=client)
            check_response(resp2, "Génération plan 2D")
            data2 = json_body(resp2, "Génération plan 2D")
            raw_text = _extract_choice_text(data2)
            used_model = str(data2.get("model") or fallback_model)

    match = _JSON_FENCE_RE.search(raw_text)
    blob = match.group(1).strip() if match else raw_text
    if not blob.startswith("["):
        start = blob.find("[")
        end = blob.rfind("]")
        if start != -1 and end > start:
            blob = blob[start : end + 1]

    try:
        parsed = json.loads(blob)
    except (ValueError, TypeError) as exc:
        raise ProviderError("Impossible de décoder le plan 2D JSON retourné par l'IA.") from exc

    shapes = sanitize_floorplan_shapes(parsed)
    if not shapes:
        raise ProviderError("Le plan 2D généré ne contient aucune forme exploitable.")
    return shapes, used_model
