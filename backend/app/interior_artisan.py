"""Agent Artisan / Chef de Chantier IA pour le Studio Aménagement d'Intérieur.

Compare la photo d'origine (Avant) et le rendu proposé (Après) — ainsi que la description
architecturale et le plan 2D — pour juger la faisabilité technique réelle, identifier les
difficultés par corps de métier (plomberie, électricité, étanchéité, structure, sols,
ventilation) et proposer des solutions techniques concrètes.
"""

from __future__ import annotations

import base64
import json
import logging
import re
from typing import Any

import httpx

from .ai_models_config import get_task_model
from .config import Settings
from .google_cloud import ProviderError, check_response, json_body, post_chat_completion
from .interior_floorplan_ai import _extract_choice_text, summarize_floorplan_shapes
from .interior_models import InteriorMaterial, InteriorRender, InteriorRoom, InteriorRoomAsset
from .interior_storage import read_interior_file
from .offline_mode import assert_online_provider

_logger = logging.getLogger("clair.interior_artisan")
_ARTISAN_TIMEOUT = httpx.Timeout(connect=15.0, read=120.0, write=30.0, pool=15.0)
_JSON_FENCE_RE = re.compile(r"```(?:json)?\s*\r?\n(.*?)\r?\n?\s*```", re.DOTALL | re.IGNORECASE)

ARTISAN_SYSTEM_PROMPT = """Tu es un maître d'œuvre / artisan tous corps d'état français très expérimenté (plomberie, électricité NF C 15-100, maçonnerie, carrelage, menuiserie, ventilation VMC, étanchéité pièce d'eau).
On te montre la photo AVANT d'une pièce et, si disponible, le rendu APRÈS souhaité (ainsi que la description du lieu et le plan 2D).

Ta mission : donner un **avis technique honnête, pragmatique et concret** sur la faisabilité réelle des travaux.
Ne fais pas de flatterie : repère les vrais pièges de chantier (déplacement d'évacuation Ø100 WC ou Ø40 vasque, pente d'écoulement, volumes de sécurité électrique salle de bain, mur porteur vs cloison, surépaisseur de carrelage sur ancien sol et rabotage de porte, étanchéité SPEC sous carrelage, fixation sur placo vs mur plein, ventilation/humidité, lumière réelle vs rendue).

Retourne UNIQUEMENT un objet JSON valide dans un bloc ```json ... ``` au format exact :
```json
{
  "verdict": "easy | feasible_with_care | complex | risky",
  "verdict_label": "Libellé court en français (ex: Faisable avec précautions)",
  "feasibility_score": 8,
  "work_level": "Déco légère | Rénovation légère | Gros travaux",
  "summary": "Synthèse directe en 2-3 phrases de chef de chantier.",
  "issues": [
    {
      "trade": "Plomberie | Électricité | Étanchéité | Sol & Carrelage | Maçonnerie | Menuiserie | Ventilation | Peinture",
      "severity": "low | medium | high",
      "title": "Titre précis de la difficulté",
      "problem": "Pourquoi c'est un point de vigilance concret sur cette pièce.",
      "solution": "Solution technique précise pour le réaliser proprement (ou alternative maline moins coûteuse)."
    }
  ],
  "work_order": [
    "1. Protection et dépose...",
    "2. Réseaux (plomberie/électricité)..."
  ],
  "budget_hint": "Fourchette indicative très synthétique (ex: 1 500–3 500 € en DIY / 4 500–8 000 € par artisan)."
}
```
Fournis entre 3 et 6 `issues` concrètes et utiles, et 4 à 7 étapes dans `work_order`."""


def _data_url(data: bytes, mime_type: str) -> str:
    return f"data:{mime_type};base64,{base64.b64encode(data).decode('ascii')}"


def _sanitize_audit(parsed: Any) -> dict[str, Any]:
    if not isinstance(parsed, dict):
        raise ProviderError("Format de réponse Artisan invalide.")

    verdict = str(parsed.get("verdict") or "feasible_with_care").strip().lower()
    if verdict not in {"easy", "feasible_with_care", "complex", "risky"}:
        verdict = "feasible_with_care"

    default_labels = {
        "easy": "Faisable facilement",
        "feasible_with_care": "Faisable avec précautions",
        "complex": "Complexe — artisan recommandé",
        "risky": "Difficile / contraintes lourdes",
    }
    verdict_label = str(parsed.get("verdict_label") or default_labels[verdict]).strip()[:100]

    try:
        score = max(1, min(10, int(round(float(parsed.get("feasibility_score", 7))))))
    except (TypeError, ValueError):
        score = 7

    work_level = str(parsed.get("work_level") or "Rénovation légère").strip()[:80]
    summary = str(parsed.get("summary") or "").strip()[:1200]
    budget_hint = str(parsed.get("budget_hint") or "").strip()[:300]

    issues: list[dict[str, str]] = []
    raw_issues = parsed.get("issues")
    if isinstance(raw_issues, list):
        for item in raw_issues[:10]:
            if not isinstance(item, dict):
                continue
            title = str(item.get("title") or "").strip()[:160]
            problem = str(item.get("problem") or "").strip()[:600]
            solution = str(item.get("solution") or "").strip()[:600]
            if not title or (not problem and not solution):
                continue
            sev = str(item.get("severity") or "medium").strip().lower()
            if sev not in {"low", "medium", "high"}:
                sev = "medium"
            trade = str(item.get("trade") or "Général").strip()[:60]
            issues.append(
                {
                    "trade": trade,
                    "severity": sev,
                    "title": title,
                    "problem": problem,
                    "solution": solution,
                }
            )

    work_order: list[str] = []
    raw_order = parsed.get("work_order")
    if isinstance(raw_order, list):
        for step in raw_order[:10]:
            s = str(step or "").strip()[:240]
            if s:
                work_order.append(s)

    return {
        "verdict": verdict,
        "verdict_label": verdict_label,
        "feasibility_score": score,
        "work_level": work_level,
        "summary": summary,
        "issues": issues,
        "work_order": work_order,
        "budget_hint": budget_hint,
    }


def _demo_artisan_audit(room: InteriorRoom, render: InteriorRender | None) -> tuple[dict[str, Any], str]:
    target_label = f"le projet « {render.title} »" if render else f"la pièce « {room.name} »"
    audit = {
        "verdict": "feasible_with_care",
        "verdict_label": "Faisable avec précautions",
        "feasibility_score": 8,
        "work_level": "Rénovation légère",
        "summary": (
            f"Techniquement réaliste pour {target_label} : l'implantation principale est respectée, "
            "les points de vigilance portent surtout sur la préparation des supports, l'étanchéité/finition et les surépaisseurs."
        ),
        "issues": [
            {
                "trade": "Sol & Carrelage",
                "severity": "medium",
                "title": "Surépaisseur du nouveau revêtement et jeu sous porte",
                "problem": "Poser un nouveau carrelage ou parquet par-dessus l'existant ajoute 8 à 15 mm et peut bloquer l'ouverture de la porte.",
                "solution": "Prévoir un rabotage du bas de porte (ou dépose de l'ancien sol + primaire d'accrochage et ragréage P3).",
            },
            {
                "trade": "Peinture & Supports",
                "severity": "low",
                "title": "Accroche et tenue des teintes foncées",
                "problem": "Les teintes sombres ou saturées marquent facilement les défauts de planéité et les traces en lumière rasante.",
                "solution": "Appliquer un enduit de lissage + impression universelle puis 2 couches de peinture velours/satin lessivable (spéciale pièce humide si salle d'eau).",
            },
            {
                "trade": "Électricité & Éclairage",
                "severity": "medium",
                "title": "Alimentation des nouveaux points lumineux",
                "problem": "Ajouter un luminaire mural ou un miroir rétroéclairé nécessite une arrivée électrique encastrée conforme.",
                "solution": "Vérifier le passage dans le doublage/plafond ou utiliser un profilé discret ; respecter les volumes IP44/IP65 en pièce d'eau.",
            },
        ],
        "work_order": [
            "1. Protection des éléments conservés et dépose des anciens accessoires.",
            "2. Travaux réseaux (saignées électriques / plomberie si besoin) et rebouchage.",
            "3. Préparation des murs (enduit, ponçage, primaire) puis peinture plafond et murs.",
            "4. Pose du revêtement de sol / carrelage et joints.",
            "5. Pose du mobilier, luminaires, finitions silicone et déco.",
        ],
        "budget_hint": "Estimatif indicatif : 1 200 – 3 000 € en DIY · 3 500 – 7 000 € via artisan.",
    }
    return audit, "demo/interior-artisan"


async def run_interior_artisan_audit(
    settings: Settings,
    *,
    user_id: str,
    room: InteriorRoom,
    base_asset: InteriorRoomAsset | None,
    render: InteriorRender | None,
    floorplan_asset: InteriorRoomAsset | None,
    materials: list[InteriorMaterial],
) -> tuple[dict[str, Any], str]:
    """Évalue la faisabilité technique d'un rendu (ou d'une pièce) avec un agent Artisan IA."""
    assert_online_provider(settings, "l'expertise technique Artisan IA")

    if base_asset is None and render is None:
        raise ProviderError("Importez au moins une photo ou générez un rendu avant de demander l'avis Artisan.")

    if settings.demo_mode:
        return _demo_artisan_audit(room, render)

    fp_summary = ""
    if room.floorplan_json:
        try:
            shapes = json.loads(room.floorplan_json)
            if isinstance(shapes, list):
                fp_summary = summarize_floorplan_shapes(shapes)
        except (ValueError, TypeError):
            fp_summary = ""

    context_lines = [
        f"Pièce : {room.name} (type : {room.room_type})",
        f"Contraintes / éléments à conserver : {room.notes or 'Non précisé.'}",
    ]
    if (room.room_description or "").strip():
        context_lines.append("DESCRIPTION ARCHITECTURALE DU LIEU :\n" + room.room_description.strip()[:3000])
    if fp_summary:
        context_lines.append(fp_summary)
    if render is not None:
        context_lines.append(
            f"PROJET VISÉ (RENDU APRÈS « {render.title} », mode={render.edit_mode}) :\n{render.prompt}"
        )
    else:
        context_lines.append("AUDIT DE L'ÉTAT ACTUEL : évalue le potentiel technique, les contraintes visibles et les solutions pour aménager cette pièce.")
    if materials:
        mat_txt = ", ".join(f"{m.name} ({m.category})" for m in materials[:6])
        context_lines.append(f"Matériaux / meubles envisagés : {mat_txt}")

    parts: list[dict[str, Any]] = [{"type": "text", "text": "\n\n".join(context_lines)}]

    if base_asset is not None:
        raw_before = read_interior_file(settings, user_id, base_asset.file_path)
        if raw_before:
            parts.append({"type": "text", "text": f"[PHOTO AVANT (État actuel) : {base_asset.label}]"})
            parts.append({"type": "image_url", "image_url": {"url": _data_url(raw_before, base_asset.mime_type)}})

    if render is not None:
        raw_after = read_interior_file(settings, user_id, render.file_path)
        if raw_after:
            parts.append({"type": "text", "text": f"[RENDU APRÈS (Projet visé) : {render.title}]"})
            parts.append({"type": "image_url", "image_url": {"url": _data_url(raw_after, render.mime_type)}})

    if floorplan_asset is not None:
        raw_fp = read_interior_file(settings, user_id, floorplan_asset.file_path)
        if raw_fp:
            parts.append({"type": "text", "text": "[PLAN 2D DE LA PIÈCE]"})
            parts.append({"type": "image_url", "image_url": {"url": _data_url(raw_fp, floorplan_asset.mime_type)}})

    model = get_task_model("interior_architect")
    fallback_model = "google/gemini-3.8-flash"
    req_body: dict[str, Any] = {
        "model": model,
        "messages": [
            {"role": "system", "content": ARTISAN_SYSTEM_PROMPT},
            {"role": "user", "content": parts},
        ],
        "temperature": 0.25,
        "max_tokens": 4096,
        "reasoning": {"effort": "low"},
    }

    async with httpx.AsyncClient(timeout=_ARTISAN_TIMEOUT, follow_redirects=False) as client:
        resp = await post_chat_completion(settings, req_body, client=client)
        check_response(resp, "Avis Artisan")
        data = json_body(resp, "Avis Artisan")
        raw_text = _extract_choice_text(data)
        used_model = str(data.get("model") or model)

        if not raw_text:
            _logger.warning("Avis Artisan vide sur %s — repli sur %s.", used_model, fallback_model)
            retry_body = {
                "model": fallback_model,
                "messages": req_body["messages"],
                "temperature": 0.25,
                "max_tokens": 4096,
            }
            resp2 = await post_chat_completion(settings, retry_body, client=client)
            check_response(resp2, "Avis Artisan")
            data2 = json_body(resp2, "Avis Artisan")
            raw_text = _extract_choice_text(data2)
            used_model = str(data2.get("model") or fallback_model)

    if not raw_text:
        raise ProviderError("L'agent Artisan a retourné une réponse vide.")

    match = _JSON_FENCE_RE.search(raw_text)
    blob = match.group(1).strip() if match else raw_text
    if not blob.startswith("{"):
        start = blob.find("{")
        end = blob.rfind("}")
        if start != -1 and end > start:
            blob = blob[start : end + 1]

    try:
        parsed = json.loads(blob)
    except (ValueError, TypeError) as exc:
        raise ProviderError("Impossible de décoder le rapport technique de l'agent Artisan.") from exc

    return _sanitize_audit(parsed), used_model
