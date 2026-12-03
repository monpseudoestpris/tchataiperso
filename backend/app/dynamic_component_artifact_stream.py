"""Génération & itération en streaming SSE d'un Artifact UI (`custom_html`) pour un Composant Dynamique.

Combine :
- La direction artistique `design_config` du composant (palette, polices, logo SVG, image de fond)
- Le câblage temps réel `window.clair.runComponent()` / `getState()` / `setState()` (`ADR-0006` / `ADR-0009`)
- L'itération chirurgicale Click-to-Edit (`picked_selector`, `picked_html`) sur une UI existante
"""

from __future__ import annotations

import json
import re
from collections.abc import AsyncIterator
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from . import providers
from .config import Settings
from .dynamic_component_engine import (
    _resolve_model,
    inject_component_bridge_runtime_html,
)
from .dynamic_component_manifest import (
    MAX_VERSIONS_HISTORY,
    normalize_manifest,
)
from .google_cloud import has_llm_access
from .models import DynamicComponent


def _strip_markdown_fences(raw: str) -> str:
    fenced = re.search(r"```(?:html)?\s*([\s\S]*?)```", raw, flags=re.IGNORECASE)
    if fenced:
        return fenced.group(1).strip()
    cleaned = re.sub(r"^\s*```(?:html)?\s*\n?", "", raw, flags=re.IGNORECASE)
    cleaned = re.sub(r"\n?```\s*$", "", cleaned)
    return cleaned.strip()


def _build_demo_artifact_html(
    comp_name: str,
    tagline: str,
    manifest: dict[str, Any],
    design_notes: str,
) -> str:
    dc = manifest.get("design_config") or {}
    accent = dc.get("accent_color") or "#15803d"
    badge = dc.get("hero_badge") or "Artifact Sur-Mesure"
    fields_html = "".join(
        f'<label class="f-lbl">{ib["label"]}'
        f'<input id="inp_{ib["key"]}" value="{ib.get("default_value", "")}" placeholder="{ib.get("placeholder", "")}"/></label>'
        for ib in (manifest.get("input_bricks") or [])
    )
    collect_js = ", ".join(
        f'{json.dumps(ib["key"])}: (document.getElementById("inp_{ib["key"]}") || {{}}).value || ""'
        for ib in (manifest.get("input_bricks") or [])
    )
    note_comment = f"<!-- Consigne: {re.sub(r'[-<>]', '', design_notes[:120])} -->" if design_notes else ""
    return f"""<!doctype html>
<html lang="fr"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>{comp_name}</title>
<style>
  :root {{ --accent: {accent}; }}
  body {{ margin:0; padding:28px; font-family:'Plus Jakarta Sans',system-ui,sans-serif; background:#faf9f6; color:#1c1917; }}
  @media (prefers-color-scheme: dark) {{ body {{ background:#141311; color:#f5f3ef; }} .shell {{ background:#1e1c19; border-color:#2e2b26; }} input {{ background:#141311; color:#f5f3ef; border-color:#3a3630; }} }}
  .shell {{ max-width:920px; margin:0 auto; background:#ffffff; border:1px solid #e5e1d7; border-top:4px solid var(--accent); border-radius:18px; padding:26px; box-shadow:0 8px 24px rgba(0,0,0,0.06); }}
  .badge {{ display:inline-block; padding:4px 10px; border-radius:999px; font-size:11px; font-weight:700; text-transform:uppercase; background:color-mix(in srgb, var(--accent) 14%, transparent); color:var(--accent); }}
  h1 {{ margin:10px 0 6px; font-size:24px; }}
  .sub {{ margin:0 0 20px; color:#78716c; font-size:14px; }}
  .f-lbl {{ display:block; margin-bottom:12px; font-size:13px; font-weight:600; }}
  input {{ display:block; width:100%; box-sizing:border-box; margin-top:5px; padding:9px 12px; border-radius:9px; border:1px solid #d4cfc3; font-size:13.5px; }}
  button {{ background:var(--accent); color:#fff; border:none; border-radius:9px; padding:10px 18px; font-weight:600; cursor:pointer; }}
  pre {{ white-space:pre-wrap; background:rgba(120,113,108,0.08); border-radius:12px; padding:16px; margin-top:18px; font-size:13px; font-variant-numeric:tabular-nums; }}
</style></head>
<body>{note_comment}<div class="shell">
  <span class="badge">{badge}</span>
  <h1>{comp_name}</h1>
  <p class="sub">{tagline}</p>
  <div>{fields_html}</div>
  <button id="runBtn" type="button">Exécuter le composant</button>
  <pre id="outBox">Prêt à exécuter.</pre>
</div>
<script>
document.getElementById("runBtn").addEventListener("click", async function() {{
  var out = document.getElementById("outBox");
  out.textContent = "Exécution en cours…";
  try {{
    var res = await window.clair.runComponent({{ {collect_js} }});
    out.textContent = (res && res.outputs && res.outputs.markdown) ? res.outputs.markdown : JSON.stringify(res, null, 2);
  }} catch (err) {{
    out.textContent = "Erreur : " + (err && err.message ? err.message : String(err));
  }}
}});
</script></body></html>"""


async def stream_component_artifact_ui_events(
    *,
    settings: Settings,
    sessions: sessionmaker,
    component_id: str,
    user_id: int,
    design_notes: str = "",
    picked_selector: str = "",
    picked_html: str = "",
    model_override: str | None = None,
    snapshot_fn: Any,
    detail_json_fn: Any,
) -> AsyncIterator[str]:
    """Streame les événements SSE (`chunk`, `done`, `error`) de construction/itération de l'Artifact UI."""
    with sessions() as db:
        comp = db.scalar(
            select(DynamicComponent).where(
                DynamicComponent.id == component_id,
                DynamicComponent.user_id == user_id,
            )
        )
        if not comp:
            yield f"data: {json.dumps({'type': 'error', 'detail': 'Composant introuvable.'}, ensure_ascii=False)}\n\n"
            return
        comp_name = comp.name
        comp_tagline = comp.tagline or comp.mission
        comp_mission = comp.mission
        comp_model = comp.model
        existing_html = (comp.custom_html or "").strip()
        manifest = normalize_manifest(comp.manifest_json)

    target_model = _resolve_model(settings, model_override, comp_model)
    dc = manifest.get("design_config") or {}
    inputs_spec = json.dumps(manifest.get("input_bricks") or [], ensure_ascii=False, indent=2)
    ui_spec = json.dumps(manifest.get("ui_bricks") or [], ensure_ascii=False, indent=2)

    if getattr(settings, "demo_mode", False) or not has_llm_access(settings, target_model):
        demo_raw = _build_demo_artifact_html(comp_name, comp_tagline, manifest, design_notes)
        # Streame en quelques tranches pour exercer le pipeline SSE de bout en bout
        step = max(120, len(demo_raw) // 4)
        for idx in range(0, len(demo_raw), step):
            piece = demo_raw[idx : idx + step]
            yield f"data: {json.dumps({'type': 'chunk', 'delta': piece}, ensure_ascii=False)}\n\n"
        final_html = inject_component_bridge_runtime_html(demo_raw, component_id)
    else:
        sys_prompt = (
            "Tu es un directeur artistique et ingénieur UI senior. Génère un Artifact HTML5 complet et autonome "
            "(CSS soigné dans <style>, Vanilla JS propre dans <script>, support thème clair et sombre via prefers-color-scheme, "
            "chiffres alignés en tabular-nums, zéro dépendance CDN JS obligatoire).\n"
            "IDENTITÉ VISUELLE SUR-MESURE À APPLIQUER :\n"
            f"- Couleur principale : {dc.get('accent_color') or '#15803d'} | Secondaire : {dc.get('secondary_color') or '#d97706'}\n"
            f"- Style typographique : {dc.get('font_pairing') or 'editorial_serif'} | Badge : {dc.get('hero_badge') or comp_name}\n"
            f"- Image de fond locale (si présente) : {dc.get('background_image_url') or 'aucune'}\n"
            f"- Logo SVG (à intégrer dans l'en-tête si présent) : {(dc.get('custom_logo_svg') or '')[:2500]}\n\n"
            "PONT D'EXÉCUTION CLAIR INJECTÉ AUTOMATIQUEMENT :\n"
            "- `const res = await window.clair.runComponent(inputsObj, optionalChatMessage)` renvoie `{ title, outputs, messages, state_json }`.\n"
            "- `await window.clair.getState()` et `await window.clair.setState(patchObj)`.\n"
            "Construis tous les champs `input_bricks`, rends visuellement toutes les sections `ui_bricks` (graphiques SVG, cartes, jauges, planning, accordéons) "
            "et gère proprement les états Chargement / Vide / Erreur.\n"
            "Réponds UNIQUEMENT par le document HTML complet commençant par `<!doctype html>` (sans texte avant ni après)."
        )

        user_parts = [
            f"Nom : {comp_name}\nMission : {comp_mission}",
            f"Instructions utilisateur : {design_notes or 'Crée une interface sur-mesure spacieuse, fluide et très personnalisée au métier.'}",
            f"Briques d'entrées :\n{inputs_spec}\n\nBriques UI attendues :\n{ui_spec}",
        ]
        if existing_html and (design_notes.strip() or picked_selector.strip()):
            user_parts.append(f"HTML ACTUEL À FAIRE ÉVOLUER :\n{existing_html[:32000]}")
        if picked_selector.strip():
            user_parts.append(
                f"ÉLÉMENT PRÉCIS CIBLÉ PAR L'UTILISATEUR (`{picked_selector.strip()}`) :\n"
                f"{picked_html[:1500]}\n"
                "Applique la modification demandée en priorité sur cet élément tout en renvoyant le document HTML complet."
            )

        accumulated: list[str] = []
        try:
            async for delta in providers.stream_chat(
                settings,
                [
                    {"role": "system", "content": sys_prompt},
                    {"role": "user", "content": "\n\n".join(user_parts)},
                ],
                target_model,
                enable_cache=False,
                sampling_params={"temperature": 0.3, "max_tokens": 12000},
            ):
                if delta:
                    accumulated.append(delta)
                    yield f"data: {json.dumps({'type': 'chunk', 'delta': delta}, ensure_ascii=False)}\n\n"
        except (httpx.HTTPError, OSError, ValueError, providers.ProviderError) as exc:
            yield f"data: {json.dumps({'type': 'error', 'detail': str(exc)[:300]}, ensure_ascii=False)}\n\n"
            return

        clean_html = _strip_markdown_fences("".join(accumulated))
        if not clean_html:
            yield f"data: {json.dumps({'type': 'error', 'detail': 'Réponse HTML vide du modèle.'}, ensure_ascii=False)}\n\n"
            return
        final_html = inject_component_bridge_runtime_html(clean_html, component_id)

    with sessions() as db:
        comp_db = db.scalar(
            select(DynamicComponent).where(
                DynamicComponent.id == component_id,
                DynamicComponent.user_id == user_id,
            )
        )
        if not comp_db:
            yield f"data: {json.dumps({'type': 'error', 'detail': 'Composant introuvable.'}, ensure_ascii=False)}\n\n"
            return
        comp_db.versions_history = [
            snapshot_fn(comp_db),
            *(comp_db.versions_history or []),
        ][:MAX_VERSIONS_HISTORY]
        comp_db.version_number = comp_db.version_number + 1
        comp_db.custom_html = final_html
        comp_db.render_mode = "custom_html"
        db.commit()
        db.refresh(comp_db)
        detail = detail_json_fn(comp_db)

    yield f"data: {json.dumps({'type': 'done', 'component': detail}, ensure_ascii=False)}\n\n"
