"""Moteur Architecte d'Intérieur IA multimodal (`interior_architect`).

Analyse les photos de la pièce, le plan 2D éventuel, la palette de couleurs 60/30/10
(incluant neutres noirs/blancs) et les éléments de la Matériauthèque sélectionnés,
puis répond en français avec des propositions cliquables « Générer ce rendu »
(zéro appel image déclenché automatiquement).
"""

from __future__ import annotations

import base64
import json
import re
import uuid
from typing import Any

import httpx

from .ai_models_config import get_task_model, get_task_reasoning
from .config import Settings
from .interior_floorplan_ai import summarize_floorplan_shapes
from .interior_models import InteriorChatMessage, InteriorMaterial, InteriorRoom, InteriorRoomAsset
from .interior_storage import normalize_hex_color, read_interior_file
from .offline_mode import assert_online_provider
from .google_cloud import ProviderError, check_response, json_body, post_chat_completion

_ARCHITECT_TIMEOUT = httpx.Timeout(connect=15.0, read=120.0, write=30.0, pool=15.0)
_PROPOSALS_BLOCK_RE = re.compile(
    r"```(?:interior_proposals|json)\s*\r?\n(.*?)\r?\n?\s*```",
    re.DOTALL | re.IGNORECASE,
)
_UNCLOSED_PROPOSALS_RE = re.compile(
    r"```(?:interior_proposals|json)\s*\r?\n([\s\S]*)$",
    re.IGNORECASE,
)
_BARE_PROPOSALS_ARRAY_RE = re.compile(
    r"(\[\s*\{[\s\S]*?\"edit_mode\"[\s\S]*?\}\s*\])\s*$",
    re.DOTALL,
)

_ROLE_LABELS_FR: dict[str, str] = {
    "dominant": "Dominante (60 %)",
    "secondary": "Secondaire (30 %)",
    "accent": "Accent (10 %)",
    "neutral": "Neutre de liaison",
}

_GOAL_LABELS_FR: dict[str, str] = {
    "add_decor": "Ajouter de la déco & textiles (plantes, cadres, tapis, coussins, accessoires — sans travaux ni changement de gros meubles)",
    "restyle_surfaces": "Changer les couleurs & revêtements (peinture murs, carrelage, parquet, crédence — en conservant l'implantation actuelle)",
    "rearrange_furniture": "Réaménager / remplacer le mobilier (optimiser l'agencement et la circulation sans toucher aux murs/sols)",
    "lighting_ambiance": "Optimiser l'éclairage & l'ambiance (luminaires, rideaux, lumière chaleureuse)",
    "declutter_stage": "Épurer / Home staging (désencombrer, harmoniser et valoriser les volumes existants)",
    "full_renovation": "Tout refaire / Rénovation complète (sols, murs, mobilier, éclairage et déco, en respectant uniquement l'enveloppe architecturale)",
}
_CATEGORY_LABELS_FR: dict[str, str] = {
    "paint": "Peinture / Couleur",
    "tile": "Carrelage / Faïence",
    "flooring": "Sol / Parquet",
    "wallpaper": "Papier peint / Enduit",
    "sofa": "Canapé / Fauteuil",
    "table": "Table / Bureau",
    "chair": "Chaise / Tabouret",
    "bookshelf": "Bibliothèque / Étagère",
    "storage": "Meuble TV / Buffet / Rangement",
    "bed": "Lit / Dressing",
    "furniture": "Meuble",
    "bathtub": "Baignoire",
    "shower": "Douche / Paroi",
    "vanity": "Meuble vasque / Lavabo",
    "toilet": "WC / Sanitaire",
    "faucet": "Robinetterie / Sèche-serviettes",
    "kitchen_unit": "Cuisine / Îlot / Plan de travail",
    "appliance": "Électroménager / Évier",
    "door_window": "Porte / Verrière / Fenêtre",
    "lighting": "Luminaire",
    "fabric": "Rideaux / Tissu / Tapis",
    "plant": "Plante / Végétal",
    "decor": "Décoration / Tableau",
    "outdoor_item": "Extérieur / Terrasse",
    "inspiration": "Inspiration",
}

ARCHITECT_SYSTEM_PROMPT = """Tu es un architecte d'intérieur senior francophone, pragmatique, précis et créatif.
Tu conseilles l'utilisateur sur l'aménagement, la circulation, les couleurs (règle 60/30/10, neutres noirs/blancs/gris/beiges), les matières, l'éclairage et l'intégration concrète des meubles/carreaux fournis.

Règles strictes :
1. Réponds toujours en français clair, structuré et concret (observe réellement les photos et le plan fournis : lumière, ouvertures, volumes, sols, murs).
2. Ne prétends jamais avoir déjà généré une image : tu proposes des pistes visuelles que l'utilisateur pourra lancer en 1 clic.
3. Quand la demande s'y prête (ou dès que tu proposes une ou plusieurs pistes d'aménagement/couleurs/matériaux), termine ta réponse par UN SEUL bloc balisé ```interior_proposals contenant un tableau JSON valide de 1 à 3 propositions cliquables au format exact :
```interior_proposals
[
  {
    "title": "Titre court de la proposition (ex: Ambiance Sauge & Chêne clair)",
    "summary": "Résumé en 1-2 phrases des changements clés.",
    "prompt": "Description photoréaliste détaillée en anglais ou français pour Nano Banana 3 décrivant précisément les couleurs, matériaux, meubles, éclairage et éléments à conserver.",
    "edit_mode": "targeted",
    "palette_hex": ["#F5F2EB", "#7D8C75", "#16181D"],
    "material_ids": [],
    "recommended_resolution": "1K"
  }
]
```
4. Utilise `"edit_mode": "targeted"` pour des retouches ciblées (peinture d'un mur, changement de carrelage, ajout/remplacement d'un meuble en conservant le reste) et `"full"` pour un réaménagement complet.
5. Référence uniquement des `material_ids` réellement présents dans la liste fournie (sinon `[]`).
"""


def _data_url(data: bytes, mime_type: str) -> str:
    b64 = base64.b64encode(data).decode("ascii")
    return f"data:{mime_type};base64,{b64}"


def parse_architect_proposals(
    raw_text: str,
    *,
    allowed_material_ids: set[str],
    default_palette_hex: list[str] | None = None,
) -> tuple[str, list[dict[str, Any]]]:
    """Extrait les cartes propositions depuis le bloc JSON et retire toujours le JSON brut du Markdown."""
    if not raw_text:
        return "", []

    json_blob: str | None = None
    clean_markdown = raw_text.strip()

    # 1. Bloc fermé ```interior_proposals ou ```json contenant des propositions
    matches = list(_PROPOSALS_BLOCK_RE.finditer(raw_text))
    target_match = None
    for m in reversed(matches):
        candidate = m.group(1).strip()
        if "interior_proposals" in m.group(0).lower() or '"prompt"' in candidate or '"edit_mode"' in candidate:
            target_match = m
            break

    if target_match is not None:
        json_blob = target_match.group(1).strip()
        clean_markdown = (raw_text[: target_match.start()] + raw_text[target_match.end() :]).strip()
    else:
        # 2. Bloc non fermé (tronqué par max_tokens) -> nettoyer pour ne jamais exposer de JSON brut
        unclosed = _UNCLOSED_PROPOSALS_RE.search(raw_text)
        if unclosed and (
            "interior_proposals" in unclosed.group(0).lower()
            or '"prompt"' in unclosed.group(1)
            or '"edit_mode"' in unclosed.group(1)
        ):
            json_blob = unclosed.group(1).strip()
            clean_markdown = raw_text[: unclosed.start()].strip()
        else:
            # 3. Tableau JSON nu en fin de réponse sans fences
            bare = _BARE_PROPOSALS_ARRAY_RE.search(raw_text)
            if bare:
                json_blob = bare.group(1).strip()
                clean_markdown = raw_text[: bare.start()].strip()

    if not json_blob:
        return clean_markdown, []

    try:
        parsed = json.loads(json_blob)
    except (ValueError, TypeError):
        return clean_markdown, []

    if not isinstance(parsed, list):
        return clean_markdown, []

    proposals: list[dict[str, Any]] = []
    for item in parsed[:3]:
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "").strip()[:140]
        prompt = str(item.get("prompt") or "").strip()[:2400]
        if not title or not prompt:
            continue
        summary = str(item.get("summary") or "").strip()[:400]
        edit_mode = str(item.get("edit_mode") or "targeted").strip().lower()
        if edit_mode not in {"targeted", "full"}:
            edit_mode = "targeted"
        resolution = str(item.get("recommended_resolution") or "1K").strip().upper()
        if resolution not in {"1K", "2K", "4K"}:
            resolution = "1K"

        hex_list: list[str] = []
        raw_hexes = item.get("palette_hex")
        if isinstance(raw_hexes, list):
            for h in raw_hexes[:6]:
                try:
                    norm = normalize_hex_color(str(h))
                except Exception:
                    norm = None
                if norm and norm not in hex_list:
                    hex_list.append(norm)
        if not hex_list and default_palette_hex:
            hex_list = list(default_palette_hex[:6])

        mat_ids: list[str] = []
        raw_mats = item.get("material_ids")
        if isinstance(raw_mats, list):
            for mid in raw_mats[:6]:
                mid_s = str(mid).strip()
                if mid_s in allowed_material_ids and mid_s not in mat_ids:
                    mat_ids.append(mid_s)

        proposals.append(
            {
                "id": uuid.uuid4().hex[:12],
                "title": title,
                "summary": summary,
                "prompt": prompt,
                "edit_mode": edit_mode,
                "palette_hex": hex_list,
                "material_ids": mat_ids,
                "recommended_resolution": resolution,
            }
        )

    return clean_markdown, proposals


def _format_palette_summary(palette: list[dict[str, Any]]) -> str:
    if not palette:
        return "Aucune palette imposée (tu peux proposer une harmonie 60/30/10 adaptée)."
    lines: list[str] = []
    for entry in palette[:8]:
        role = _ROLE_LABELS_FR.get(str(entry.get("role") or ""), str(entry.get("role") or "Couleur"))
        hex_code = str(entry.get("hex") or "").upper()
        label = str(entry.get("label") or "").strip()
        suffix = f" ({label})" if label else ""
        lines.append(f"- {role} : {hex_code}{suffix}")
    return "\n".join(lines)


def _demo_architect_response(
    room: InteriorRoom,
    user_message: str,
    palette: list[dict[str, Any]],
    materials: list[InteriorMaterial],
) -> tuple[str, list[dict[str, Any]], str]:
    palette_hex = [str(p.get("hex")).upper() for p in palette if p.get("hex")][:4] or [
        "#F5F2EB",
        "#7D8C75",
        "#16181D",
    ]
    mat_ids = [m.id for m in materials[:4]]
    mat_names = ", ".join(m.name for m in materials[:4]) if materials else "matériaux naturels et tons neutres"

    content = (
        f"### Analyse de la pièce « {room.name} »\n\n"
        f"J'ai bien pris en compte ta demande (*« {user_message[:140]} »*), la palette sélectionnée "
        f"({', '.join(palette_hex)}) et les éléments disponibles ({mat_names}).\n\n"
        "Voici deux pistes complémentaires que tu peux visualiser en 1 clic ci-dessous :\n"
        "1. **Retouche ciblée** : conserve intégralement la géométrie, la lumière et les éléments existants en mettant à jour les couleurs et revêtements choisis.\n"
        "2. **Réaménagement complet** : harmonise l'ensemble du mobilier, des textiles et de l'éclairage autour de ta palette 60/30/10."
    )
    proposals = [
        {
            "id": uuid.uuid4().hex[:12],
            "title": f"Retouche ciblée — {room.name}",
            "summary": f"Applique la palette {', '.join(palette_hex)} et intègre {mat_names} tout en conservant la structure actuelle.",
            "prompt": (
                f"Targeted photorealistic interior redesign of {room.name}: {user_message}. "
                f"Apply color palette {', '.join(palette_hex)} and integrate {mat_names} cleanly while strictly preserving architecture, walls, windows and perspective."
            ),
            "edit_mode": "targeted",
            "palette_hex": palette_hex,
            "material_ids": mat_ids,
            "recommended_resolution": "1K",
        },
        {
            "id": uuid.uuid4().hex[:12],
            "title": f"Réaménagement complet — {room.name}",
            "summary": "Refonte complète de l'ambiance, du mobilier et de l'éclairage dans le respect du volume de la pièce.",
            "prompt": (
                f"Complete photorealistic interior design makeover of {room.name}: {user_message}. "
                f"Use 60/30/10 color harmony {', '.join(palette_hex)}, integrate {mat_names}, warm architectural lighting, keep room envelope and windows intact."
            ),
            "edit_mode": "full",
            "palette_hex": palette_hex,
            "material_ids": mat_ids,
            "recommended_resolution": "1K",
        },
    ]
    return content, proposals, "demo/interior-architect"


async def run_interior_architect_turn(
    settings: Settings,
    *,
    user_id: str,
    room: InteriorRoom,
    user_message: str,
    history: list[InteriorChatMessage],
    assets: list[InteriorRoomAsset],
    materials: list[InteriorMaterial],
    palette: list[dict[str, Any]],
    include_floorplan: bool = True,
    base_asset_id: str | None = None,
    goals: list[str] | None = None,
) -> tuple[str, list[dict[str, Any]], str]:
    """Exécute un tour de conversation Architecte IA et retourne `(markdown, proposals, model_used)`."""
    assert_online_provider(settings, "l'Architecte d'Intérieur IA")

    if settings.demo_mode:
        return _demo_architect_response(room, user_message, palette, materials)

    model = get_task_model("interior_architect")
    reasoning_effort = get_task_reasoning("interior_architect")

    # Construction du contexte visuel borné : photo principale + max 3 angles + plan 2D + max 6 matériaux
    photos = [a for a in assets if a.kind == "photo"]
    floorplans = [a for a in assets if a.kind == "floorplan"] if include_floorplan else []

    primary_id = base_asset_id or room.primary_asset_id
    photos_sorted = sorted(photos, key=lambda a: (0 if a.id == primary_id else 1, a.created_at))
    selected_photos = photos_sorted[:4]
    selected_floorplans = floorplans[:1]
    selected_materials = materials[:6]

    floorplan_summary = ""
    if room.floorplan_json:
        try:
            fp_shapes = json.loads(room.floorplan_json)
            if isinstance(fp_shapes, list):
                floorplan_summary = summarize_floorplan_shapes(fp_shapes)
        except (ValueError, TypeError):
            floorplan_summary = ""

    context_lines = [
        f"Pièce : {room.name} (type : {room.room_type})",
        f"Éléments à conserver / contraintes utilisateur : {room.notes or 'Aucune contrainte spécifique.'}",
    ]
    clean_goals = [g for g in (goals or []) if g in _GOAL_LABELS_FR]
    if clean_goals:
        context_lines.append(
            "OBJECTIFS PRIORITAIRES CHOISIS PAR L'UTILISATEUR POUR CETTE PIÈCE (RESPECTER STRICTEMENT LE PÉRIMÈTRE) :\n"
            + "\n".join(f"- {_GOAL_LABELS_FR[g]}" for g in clean_goals)
        )
    if (room.room_description or "").strip():
        context_lines.append(
            "DESCRIPTION ARCHITECTURALE VALIDÉE DU LIEU (SOURCE DE VÉRITÉ MUR PAR MUR) :\n"
            + room.room_description.strip()[:4000]
        )
    if floorplan_summary:
        context_lines.append(floorplan_summary)
    context_lines.extend(
        [
            "Thème de couleurs actif (Roue chromatique / 60-30-10) :",
            _format_palette_summary(palette),
        ]
    )
    if selected_materials:
        context_lines.append("Matériauthèque sélectionnée pour cette pièce :")
        for mat in selected_materials:
            cat_fr = _CATEGORY_LABELS_FR.get(mat.category, mat.category)
            extras = []
            if mat.color_hex:
                extras.append(f"couleur {mat.color_hex}")
            if mat.dimensions:
                extras.append(f"dim. {mat.dimensions}")
            if mat.notes:
                extras.append(mat.notes[:140])
            suffix = f" ({', '.join(extras)})" if extras else ""
            context_lines.append(f"- [id={mat.id}] {cat_fr} « {mat.name} »{suffix}")
    else:
        context_lines.append("Aucun élément de matériauthèque sélectionné pour l'instant.")

    user_parts: list[dict[str, Any]] = [
        {"type": "text", "text": "\n".join(context_lines) + f"\n\nDemande utilisateur :\n{user_message}"}
    ]

    for photo in selected_photos:
        raw = read_interior_file(settings, user_id, photo.file_path)
        if raw:
            tag = "Photo principale de la pièce" if photo.id == primary_id else "Autre angle de la pièce"
            user_parts.append({"type": "text", "text": f"[{tag} : {photo.label}]"})
            user_parts.append({"type": "image_url", "image_url": {"url": _data_url(raw, photo.mime_type)}})

    for fp in selected_floorplans:
        raw = read_interior_file(settings, user_id, fp.file_path)
        if raw:
            user_parts.append({"type": "text", "text": f"[Plan 2D de la pièce : {fp.label}]"})
            user_parts.append({"type": "image_url", "image_url": {"url": _data_url(raw, fp.mime_type)}})

    for mat in selected_materials:
        if mat.file_path and mat.mime_type:
            raw = read_interior_file(settings, user_id, mat.file_path)
            if raw:
                cat_fr = _CATEGORY_LABELS_FR.get(mat.category, mat.category)
                user_parts.append({"type": "text", "text": f"[Matériauthèque {cat_fr} : {mat.name} (id={mat.id})]"})
                user_parts.append({"type": "image_url", "image_url": {"url": _data_url(raw, mat.mime_type)}})

    messages_payload: list[dict[str, Any]] = [{"role": "system", "content": ARCHITECT_SYSTEM_PROMPT}]
    for prev in history[-12:]:
        messages_payload.append({"role": prev.role, "content": prev.content})
    messages_payload.append({"role": "user", "content": user_parts})

    req_body: dict[str, Any] = {
        "model": model,
        "messages": messages_payload,
        "temperature": 0.6,
        "max_tokens": 4096,
    }
    if reasoning_effort and reasoning_effort != "auto":
        req_body["reasoning"] = {"effort": reasoning_effort}

    async with httpx.AsyncClient(timeout=_ARCHITECT_TIMEOUT, follow_redirects=False) as client:
        response = await post_chat_completion(settings, req_body, client=client)
        check_response(response, "Architecte d'Intérieur")
        data = json_body(response, "Architecte d'Intérieur")

    choices = data.get("choices") or []
    raw_content = ""
    if choices and isinstance(choices[0], dict):
        msg_obj = choices[0].get("message") or {}
        content_val = msg_obj.get("content")
        if isinstance(content_val, str):
            raw_content = content_val
        elif isinstance(content_val, list):
            raw_content = "\n".join(
                str(part.get("text") or "") for part in content_val if isinstance(part, dict) and part.get("text")
            )

    if not raw_content.strip():
        raise ProviderError("Réponse vide de l'Architecte d'Intérieur.")

    used_model = str(data.get("model") or model)
    allowed_ids = {m.id for m in selected_materials}
    default_hex = [str(p.get("hex")).upper() for p in palette if p.get("hex")][:6]
    clean_md, proposals = parse_architect_proposals(
        raw_content,
        allowed_material_ids=allowed_ids,
        default_palette_hex=default_hex,
    )
    return clean_md, proposals, used_model
