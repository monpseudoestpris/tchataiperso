"""Schéma canonique `ComponentManifest`, validation DAG, templates et recettes JSON (ADR-0009).

Ce module profond concentre les invariants structurels d'un Composant Dynamique :
- Normalisation et validation stricte des briques d'entrées, de capacités/connecteurs,
  de médias génératifs, d'affichage UI natif, de tchat multi-tours et d'état persistant.
- Vérification de graphe acyclique (DAG) et plafond de profondeur (`MAX_SUBCOMPONENT_DEPTH = 2`)
  pour l'imbrication de sous-composants réutilisables.
- Conversion sans perte depuis les anciennes mini-apps `WebPage(kind='app')` et `PageBrick`.
- Export et import assainis de recettes portables `.json` (zéro donnée personnelle ni secret).
- Galerie intégrée de modèles de départ prêts à cloner (`STARTER_COMPONENT_TEMPLATES`).
"""

from __future__ import annotations

import ast
import json
import re
import unicodedata
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from .dynamic_component_design import (
    sanitize_background_image_url,
    sanitize_custom_logo_svg,
    sanitize_hex_color,
)
from .page_bricks import normalize_bricks

MAX_SUBCOMPONENT_DEPTH = 2
MAX_VERSIONS_HISTORY = 20

ComponentInputType = Literal[
    "text",
    "textarea",
    "number",
    "slider",
    "select",
    "multiselect",
    "weighted_mix",
    "boolean",
    "file_text",
    "youtube_url",
    "ticker",
    "chat_context",
]

TRAVEL_STYLE_OPTIONS: list[str] = [
    "Détente & Plage",
    "Sport & Randonnée",
    "Culture & Patrimoine",
    "Gastronomie & Terroir",
    "Nature & Grands espaces",
    "Aventure & Insolite",
    "Bien-être & Spa",
    "Immersion & Vie locale",
    "City-trip & Architecture",
    "Road-trip & Liberté",
    "Famille & Ludique",
    "Photographie & Paysages",
]

ComponentCapabilityId = Literal[
    "web_search",
    "finance_eod",
    "visual_docs",
    "saved_videos",
    "memories",
    "topics",
    "skills",
    "image_gen",
    "svg_gen",
    "audio_gen",
]

ComponentUiBrickKind = Literal[
    "markdown",
    "kpi_cards",
    "bento_cards",
    "checklist",
    "table",
    "chart",
    "histogram",
    "line_chart",
    "radar_chart",
    "progress_bars",
    "gauge",
    "map",
    "mind_map",
    "timeline",
    "schedule_grid",
    "decision_matrix",
    "accordion",
    "kanban",
    "comparison",
    "quiz",
    "flashcards",
    "cloze",
    "study_sheet",
    "exam_drill",
    "blank_sheet",
    "media_gallery",
    "chat",
    "sub_component",
]

ComponentRenderMode = Literal["native", "custom_html"]
ComponentCategory = Literal[
    "productivite",
    "finance",
    "recherche",
    "apprentissage",
    "documents",
    "medias",
    "carte_reutilisable",
]
ComponentAccentTone = Literal["accent", "info", "emerald", "amber", "crimson"]

VALID_ICON_KEYS = frozenset({
    "puzzle",
    "sparkles",
    "radar",
    "trending-up",
    "compass",
    "book-open",
    "graduation-cap",
    "bot",
    "code-2",
    "image",
    "volume-2",
    "file-text",
    "layout-grid",
    "layers",
    "wand-2",
    "bar-chart-3",
    "message-square",
    "check-square",
    "map-pin",
    "git-branch",
    "list-checks",
    "line-chart",
    "pie-chart",
    "pen-tool",
    "award",
    "brain",
})


_SERIALIZED_OPTION_LABEL_RE = re.compile(
    r"""['"](?:label|name|title|text)['"]\s*:\s*['"]([^'"]+)['"]""",
    re.IGNORECASE,
)
_SERIALIZED_OPTION_WEIGHT_RE = re.compile(
    r"""['"](?:default|weight|pct|percent|percentage|value)['"]\s*:\s*(\d{1,3})""",
    re.IGNORECASE,
)


def _extract_option_label_and_weight(raw: Any) -> tuple[str, int | None]:
    """Extrait un libellé humain propre (et un poids % optionnel) d'une option.

    Corrige les options générées sous forme d'objets dict (`{"label": "Protéines", "default": 40}`)
    ou déjà sérialisées en chaîne Python/JSON (`"{'label': 'Protéines', 'default': 40}"`).
    """
    obj: dict[str, Any] | None = None
    if isinstance(raw, dict):
        obj = raw
    elif isinstance(raw, str):
        s = raw.strip()
        if not s:
            return "", None
        if s.startswith("{") and s.endswith("}"):
            for loader in (json.loads, ast.literal_eval):
                try:
                    parsed = loader(s)
                    if isinstance(parsed, dict):
                        obj = parsed
                        break
                except (ValueError, SyntaxError, TypeError):
                    continue
        if obj is None and ("'label'" in s or '"label"' in s or "'name'" in s or '"name"' in s):
            m_lbl = _SERIALIZED_OPTION_LABEL_RE.search(s)
            if m_lbl:
                lbl = m_lbl.group(1).strip()[:120]
                m_w = _SERIALIZED_OPTION_WEIGHT_RE.search(s)
                w = int(m_w.group(1)) if m_w else None
                return lbl, w
        if obj is None:
            return s[:120], None
    else:
        s = str(raw).strip()
        return s[:120], None

    label_raw = (
        obj.get("label")
        or obj.get("name")
        or obj.get("title")
        or obj.get("text")
        or obj.get("key")
        or ""
    )
    if not label_raw and isinstance(obj.get("value"), str):
        label_raw = obj.get("value")
    label = str(label_raw or "").strip()[:120]

    weight: int | None = None
    for wk in ("default", "weight", "pct", "percent", "percentage", "ratio", "value"):
        w_val = obj.get(wk)
        if isinstance(w_val, bool):
            continue
        if isinstance(w_val, (int, float)):
            weight = max(0, min(100, int(round(w_val))))
            break
        if isinstance(w_val, str):
            m_num = re.match(r"^\s*(\d{1,3})\s*%?\s*$", w_val)
            if m_num:
                weight = max(0, min(100, int(m_num.group(1))))
                break
    return label, weight


def _clean_weighted_default_value(raw_default: Any, option_weights: list[tuple[str, int]]) -> str:
    """Normalise `default_value` pour un champ `weighted_mix` en chaîne `40% Protéines, ...`."""
    if isinstance(raw_default, list):
        pairs: list[tuple[str, int]] = []
        for entry in raw_default:
            lbl, w = _extract_option_label_and_weight(entry)
            if lbl and w is not None:
                pairs.append((lbl, w))
        if pairs:
            return ", ".join(f"{w}% {lbl}" for lbl, w in pairs)[:2000]
    if isinstance(raw_default, dict):
        pairs = []
        for k, v in raw_default.items():
            lbl, _ = _extract_option_label_and_weight(k)
            if lbl and isinstance(v, (int, float)) and not isinstance(v, bool):
                pairs.append((lbl, max(0, min(100, int(round(v))))))
        if pairs:
            return ", ".join(f"{w}% {lbl}" for lbl, w in pairs)[:2000]

    s = str(raw_default or "").strip()
    if s and ("'label'" in s or '"label"' in s or s.startswith("{") or s.startswith("[")):
        # Tenter d'extraire des paires propres depuis un résidu sérialisé
        for loader in (json.loads, ast.literal_eval):
            try:
                parsed = loader(s)
                if isinstance(parsed, (list, dict)):
                    cleaned = _clean_weighted_default_value(parsed, option_weights)
                    if cleaned:
                        return cleaned
            except (ValueError, SyntaxError, TypeError):
                continue
        if option_weights:
            return ", ".join(f"{w}% {lbl}" for lbl, w in option_weights)[:2000]
        # Sinon nettoyer les fragments `{'label': 'Protéines'` -> `Protéines`
        s = _SERIALIZED_OPTION_LABEL_RE.sub(lambda m: m.group(1), s)
        s = re.sub(r"[{}]", "", s).strip()

    if not s and option_weights:
        return ", ".join(f"{w}% {lbl}" for lbl, w in option_weights)[:2000]
    return s[:2000]


def slugify_component_id(value: str, fallback: str = "composant") -> str:
    """Produit un identifiant stable ASCII en snake_case ou kebab-case propre."""
    normalized = unicodedata.normalize("NFKD", (value or "").strip())
    ascii_only = normalized.encode("ascii", "ignore").decode("ascii")
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "-", ascii_only).strip("-_").lower()
    return cleaned[:80] or fallback


def slugify_field_key(value: str, fallback: str = "champ") -> str:
    normalized = unicodedata.normalize("NFKD", (value or "").strip())
    ascii_only = normalized.encode("ascii", "ignore").decode("ascii")
    cleaned = re.sub(r"[^a-zA-Z0-9_]+", "_", ascii_only).strip("_").lower()
    if cleaned and cleaned[0].isdigit():
        cleaned = f"f_{cleaned}"
    return cleaned[:50] or fallback


class ComponentInputBrick(BaseModel):
    model_config = ConfigDict(extra="ignore")

    key: str = Field(min_length=1, max_length=50)
    label: str = Field(min_length=1, max_length=120)
    type: ComponentInputType = "text"
    required: bool = True
    placeholder: str = Field(default="", max_length=280)
    default_value: str = Field(default="", max_length=2000)
    help_text: str = Field(default="", max_length=280)
    prompt: str = Field(default="", max_length=1200)
    options: list[str] = Field(default_factory=list)
    min_value: float | None = None
    max_value: float | None = None
    step: float | None = None


class ComponentCapabilityBrick(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: ComponentCapabilityId
    enabled: bool = True
    prompt: str = Field(default="", max_length=1200)
    config: dict[str, Any] = Field(default_factory=dict)


class ComponentUiBrick(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str = Field(min_length=1, max_length=60)
    kind: ComponentUiBrickKind = "markdown"
    title: str = Field(default="Résultat", max_length=140)
    subtitle: str = Field(default="", max_length=240)
    prompt: str = Field(default="", max_length=2000)
    data_key: str = Field(default="markdown", max_length=50)
    sub_component_id: str | None = Field(default=None, max_length=64)
    input_mapping: dict[str, str] = Field(default_factory=dict)
    config: dict[str, Any] = Field(default_factory=dict)


class PipelineStepSpec(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str = Field(min_length=1, max_length=60)
    title: str = Field(min_length=1, max_length=140)
    prompt: str = Field(min_length=1, max_length=6000)
    model: str = Field(default="auto", max_length=160)


class ComponentChatConfig(BaseModel):
    model_config = ConfigDict(extra="ignore")

    enabled: bool = False
    welcome_message: str = Field(
        default="Posez vos questions de suivi ou affinez l'analyse en direct.",
        max_length=600,
    )
    placeholder: str = Field(default="Écrivez un message au composant…", max_length=200)
    prompt: str = Field(default="", max_length=1200)
    suggested_starters: list[str] = Field(default_factory=list)


class ComponentStateConfig(BaseModel):
    model_config = ConfigDict(extra="ignore")

    enabled: bool = False
    description: str = Field(default="", max_length=400)
    initial_state: dict[str, Any] = Field(default_factory=dict)


DesignPresetId = Literal[
    "auto",
    "botanical_fresh",
    "editorial_warm",
    "ocean_travel",
    "fintech_slate",
    "academic_atelier",
    "creative_studio",
    "minimal_clean",
]
DesignFontPairing = Literal[
    "editorial_serif",
    "modern_sans",
    "geometric_tech",
    "literary_classic",
    "mono_precision",
]
DesignBgPattern = Literal[
    "none",
    "dots",
    "grid",
    "botanical_waves",
    "topography",
    "diagonal_soft",
]
DesignCardStyle = Literal["elevated", "bordered", "soft_tinted", "glass"]
DesignHeroStyle = Literal["editorial", "gradient_mesh", "photo_backdrop", "minimal"]


class ComponentDesignConfig(BaseModel):
    model_config = ConfigDict(extra="ignore")

    preset_id: DesignPresetId = "auto"
    accent_color: str = Field(default="", max_length=16)
    secondary_color: str = Field(default="", max_length=16)
    font_pairing: DesignFontPairing = "modern_sans"
    bg_pattern: DesignBgPattern = "none"
    card_style: DesignCardStyle = "bordered"
    hero_enabled: bool = True
    hero_style: DesignHeroStyle = "editorial"
    hero_badge: str = Field(default="", max_length=80)
    custom_logo_svg: str = Field(default="", max_length=12_000)
    background_image_url: str = Field(default="", max_length=320)
    background_image_prompt: str = Field(default="", max_length=900)
    background_opacity: float = Field(default=0.24, ge=0.08, le=0.55)


class ComponentManifest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    schema_version: int = 1
    input_bricks: list[ComponentInputBrick] = Field(default_factory=list)
    capability_bricks: list[ComponentCapabilityBrick] = Field(default_factory=list)
    ui_bricks: list[ComponentUiBrick] = Field(default_factory=list)
    pipeline_steps: list[PipelineStepSpec] = Field(default_factory=list)
    chat_config: ComponentChatConfig = Field(default_factory=ComponentChatConfig)
    state_config: ComponentStateConfig = Field(default_factory=ComponentStateConfig)
    design_config: ComponentDesignConfig = Field(default_factory=ComponentDesignConfig)
    legacy_bricks: list[dict[str, Any]] = Field(default_factory=list)


class PortableComponentRecipe(BaseModel):
    """Recette portable `.json` assainie (sans `user_id`, état perso, runs ni clés API)."""

    model_config = ConfigDict(extra="ignore")

    format: Literal["clair_dynamic_component_v1"] = "clair_dynamic_component_v1"
    name: str = Field(min_length=1, max_length=200)
    slug: str = Field(default="composant", max_length=120)
    tagline: str = Field(default="", max_length=280)
    description: str = Field(default="", max_length=4000)
    category: ComponentCategory = "productivite"
    icon: str = Field(default="puzzle", max_length=40)
    accent_tone: ComponentAccentTone = "accent"
    mission: str = Field(default="", max_length=8000)
    system_prompt: str = Field(default="", max_length=12000)
    model: str = Field(default="auto", max_length=160)
    creativity: float = Field(default=0.35, ge=0.0, le=1.0)
    render_mode: ComponentRenderMode = "native"
    is_reusable_card: bool = False
    manifest: ComponentManifest = Field(default_factory=ComponentManifest)
    custom_html: str = Field(default="", max_length=250_000)


_DEFAULT_DATA_KEYS: dict[str, str] = {
    "markdown": "markdown",
    "kpi_cards": "kpis",
    "bento_cards": "cards",
    "checklist": "checklist",
    "table": "table",
    "chart": "chart",
    "histogram": "histogram",
    "line_chart": "line_chart",
    "radar_chart": "radar_chart",
    "progress_bars": "progress_bars",
    "gauge": "gauge",
    "map": "map",
    "mind_map": "mind_map",
    "timeline": "timeline",
    "schedule_grid": "schedule_grid",
    "decision_matrix": "decision_matrix",
    "accordion": "accordion",
    "kanban": "kanban",
    "comparison": "comparison",
    "quiz": "quiz",
    "flashcards": "flashcards",
    "cloze": "cloze",
    "study_sheet": "study_sheet",
    "exam_drill": "exam_drill",
    "blank_sheet": "blank_sheet",
    "media_gallery": "media",
    "chat": "chat",
    "sub_component": "sub_cards",
}


def normalize_manifest(raw: dict[str, Any] | ComponentManifest | None) -> dict[str, Any]:
    """Valide, dédoublonne les clés et garantit un `ComponentManifest` cohérent."""
    if isinstance(raw, ComponentManifest):
        data = raw.model_dump()
    elif isinstance(raw, dict):
        data = dict(raw)
    else:
        data = {}

    # 1. Inputs
    seen_inputs: set[str] = set()
    norm_inputs: list[ComponentInputBrick] = []
    for idx, item in enumerate((data.get("input_bricks") or [])[:25]):
        if not isinstance(item, dict):
            continue
        label = str(item.get("label") or item.get("key") or f"Entrée {idx + 1}").strip()[:120]
        base_key = slugify_field_key(str(item.get("key") or label), fallback=f"entree_{idx + 1}")
        key = base_key
        suffix = 2
        while key in seen_inputs:
            key = f"{base_key}_{suffix}"
            suffix += 1
        seen_inputs.add(key)

        raw_type = str(item.get("type") or "text").strip().lower()
        allowed_types = {
            "text", "textarea", "number", "slider", "select", "multiselect",
            "weighted_mix", "boolean", "file_text", "youtube_url", "ticker", "chat_context",
        }
        f_type: ComponentInputType = raw_type if raw_type in allowed_types else "text"  # type: ignore[assignment]
        opts: list[str] = []
        seen_opts: set[str] = set()
        extracted_weights: list[tuple[str, int]] = []
        for raw_opt in (item.get("options") or [])[:30]:
            opt_label, opt_weight = _extract_option_label_and_weight(raw_opt)
            if opt_label and opt_label.lower() not in seen_opts:
                opts.append(opt_label)
                seen_opts.add(opt_label.lower())
                if opt_weight is not None:
                    extracted_weights.append((opt_label, opt_weight))

        # Auto-enrichissement des champs « Styles de voyage » en mix multi-choix à jauges %
        is_travel_style_field = bool(
            re.search(r"styles?\s*(?:de\s*|_\s*)?voyage", f"{key} {label}", re.IGNORECASE)
        )
        if is_travel_style_field and f_type in {"select", "multiselect", "weighted_mix"}:
            f_type = "weighted_mix"
            existing_lower = {o.lower() for o in opts}
            for extra_style in TRAVEL_STYLE_OPTIONS:
                if extra_style.lower() not in existing_lower and len(opts) < 30:
                    opts.append(extra_style)
                    existing_lower.add(extra_style.lower())
        elif f_type == "weighted_mix" and len(opts) < 2:
            opts = list(TRAVEL_STYLE_OPTIONS[:6])

        raw_default = item.get("default_value")
        if f_type == "weighted_mix":
            default_val = _clean_weighted_default_value(raw_default, extracted_weights)
        else:
            default_val = str(raw_default or "").strip()[:2000]
        if is_travel_style_field and f_type == "weighted_mix" and (not default_val or "%" not in default_val):
            default_val = "80% Détente & Plage, 20% Sport & Randonnée"

        norm_inputs.append(
            ComponentInputBrick(
                key=key,
                label=label,
                type=f_type,
                required=bool(item.get("required", True)),
                placeholder=str(item.get("placeholder") or "").strip()[:280],
                default_value=default_val,
                help_text=str(item.get("help_text") or "").strip()[:280],
                prompt=str(item.get("prompt") or item.get("instruction") or "").strip()[:1200],
                options=opts,
                min_value=float(item["min_value"]) if isinstance(item.get("min_value"), (int, float)) else None,
                max_value=float(item["max_value"]) if isinstance(item.get("max_value"), (int, float)) else None,
                step=float(item["step"]) if isinstance(item.get("step"), (int, float)) else None,
            )
        )

    # 2. Capabilities
    allowed_caps = {
        "web_search", "finance_eod", "visual_docs", "saved_videos",
        "memories", "topics", "skills", "image_gen", "svg_gen", "audio_gen",
    }
    seen_caps: set[str] = set()
    norm_caps: list[ComponentCapabilityBrick] = []
    for item in (data.get("capability_bricks") or [])[:15]:
        if isinstance(item, str):
            item = {"id": item, "enabled": True}
        if not isinstance(item, dict):
            continue
        cid = str(item.get("id") or "").strip().lower()
        if cid not in allowed_caps or cid in seen_caps:
            continue
        seen_caps.add(cid)
        cfg = item.get("config") if isinstance(item.get("config"), dict) else {}
        cap_prompt = str(
            item.get("prompt") or item.get("instruction") or cfg.get("prompt") or ""
        ).strip()[:1200]
        norm_caps.append(
            ComponentCapabilityBrick(
                id=cid,  # type: ignore[arg-type]
                enabled=bool(item.get("enabled", True)),
                prompt=cap_prompt,
                config=cfg,
            )
        )

    # 3. UI Bricks
    allowed_ui = set(_DEFAULT_DATA_KEYS)
    seen_ui: set[str] = set()
    seen_data_keys: set[str] = set()
    norm_ui: list[ComponentUiBrick] = []
    for idx, item in enumerate((data.get("ui_bricks") or [])[:20]):
        if not isinstance(item, dict):
            continue
        raw_kind = str(item.get("kind") or "markdown").strip().lower()
        kind: ComponentUiBrickKind = raw_kind if raw_kind in allowed_ui else "markdown"  # type: ignore[assignment]
        base_id = slugify_field_key(str(item.get("id") or f"{kind}_{idx + 1}"), fallback=f"ui_{idx + 1}")
        uid_val = base_id
        suffix = 2
        while uid_val in seen_ui:
            uid_val = f"{base_id}_{suffix}"
            suffix += 1
        seen_ui.add(uid_val)

        sub_id = str(item.get("sub_component_id") or "").strip()[:64] or None
        raw_map = item.get("input_mapping") if isinstance(item.get("input_mapping"), dict) else {}
        clean_map = {
            slugify_field_key(str(k)): str(v).strip()[:200]
            for k, v in list(raw_map.items())[:20]
            if str(k).strip()
        }
        base_data_key = slugify_field_key(
            str(item.get("data_key") or _DEFAULT_DATA_KEYS[kind]),
            fallback=_DEFAULT_DATA_KEYS[kind],
        )
        data_key = base_data_key
        if kind not in {"chat", "sub_component", "media_gallery"}:
            dk_suffix = 2
            while data_key in seen_data_keys:
                data_key = f"{base_data_key}_{dk_suffix}"
                dk_suffix += 1
            seen_data_keys.add(data_key)

        ub_cfg = item.get("config") if isinstance(item.get("config"), dict) else {}
        ub_prompt = str(
            item.get("prompt") or item.get("instruction") or ub_cfg.get("prompt") or ""
        ).strip()[:2000]
        norm_ui.append(
            ComponentUiBrick(
                id=uid_val,
                kind=kind,
                title=str(item.get("title") or "Résultat").strip()[:140],
                subtitle=str(item.get("subtitle") or "").strip()[:240],
                prompt=ub_prompt,
                data_key=data_key,
                sub_component_id=sub_id if kind == "sub_component" else None,
                input_mapping=clean_map if kind == "sub_component" else {},
                config=ub_cfg,
            )
        )

    # 4. Chat config (synchronised if a `chat` UI brick is present)
    raw_chat = data.get("chat_config") if isinstance(data.get("chat_config"), dict) else {}
    chat_ui_brick = next((b for b in norm_ui if b.kind == "chat" and b.prompt), None)
    has_chat_brick = any(b.kind == "chat" for b in norm_ui)
    chat_enabled = bool(raw_chat.get("enabled", False)) or has_chat_brick
    starters = [
        str(s).strip()[:160]
        for s in (raw_chat.get("suggested_starters") or [])
        if str(s).strip()
    ][:6]
    chat_cfg = ComponentChatConfig(
        enabled=chat_enabled,
        welcome_message=str(
            raw_chat.get("welcome_message")
            or "Posez vos questions de suivi ou affinez l'analyse en direct."
        ).strip()[:600],
        placeholder=str(raw_chat.get("placeholder") or "Écrivez un message au composant…").strip()[:200],
        prompt=str(raw_chat.get("prompt") or (chat_ui_brick.prompt if chat_ui_brick else "") or "").strip()[:1200],
        suggested_starters=starters,
    )

    # Ensure at least one visible output brick if neither UI bricks nor chat exist
    if not norm_ui and not chat_cfg.enabled:
        norm_ui.append(
            ComponentUiBrick(
                id="synthese_markdown",
                kind="markdown",
                title="Synthèse",
                data_key="markdown",
            )
        )

    # 5. Pipeline steps
    seen_steps: set[str] = set()
    norm_steps: list[PipelineStepSpec] = []
    for idx, step in enumerate((data.get("pipeline_steps") or [])[:6]):
        if not isinstance(step, dict) or not str(step.get("prompt") or "").strip():
            continue
        sid = slugify_field_key(str(step.get("id") or f"etape_{idx + 1}"), fallback=f"etape_{idx + 1}")
        while sid in seen_steps:
            sid = f"{sid}_2"
        seen_steps.add(sid)
        norm_steps.append(
            PipelineStepSpec(
                id=sid,
                title=str(step.get("title") or f"Étape {idx + 1}").strip()[:140],
                prompt=str(step["prompt"]).strip()[:6000],
                model=str(step.get("model") or "auto").strip()[:160],
            )
        )

    # 6. State config
    raw_state = data.get("state_config") if isinstance(data.get("state_config"), dict) else {}
    init_state = raw_state.get("initial_state") if isinstance(raw_state.get("initial_state"), dict) else {}
    state_cfg = ComponentStateConfig(
        enabled=bool(raw_state.get("enabled", False)),
        description=str(raw_state.get("description") or "").strip()[:400],
        initial_state=init_state,
    )

    # 7. Design config (thème visuel, logo SVG assaini & bannière de fond)
    raw_design = data.get("design_config") if isinstance(data.get("design_config"), dict) else {}
    allowed_presets = {
        "auto", "botanical_fresh", "editorial_warm", "ocean_travel",
        "fintech_slate", "academic_atelier", "creative_studio", "minimal_clean",
    }
    allowed_fonts = {
        "editorial_serif", "modern_sans", "geometric_tech", "literary_classic", "mono_precision",
    }
    allowed_patterns = {
        "none", "dots", "grid", "botanical_waves", "topography", "diagonal_soft",
    }
    allowed_cards = {"elevated", "bordered", "soft_tinted", "glass"}
    allowed_heroes = {"editorial", "gradient_mesh", "photo_backdrop", "minimal"}

    preset_raw = str(raw_design.get("preset_id") or "auto").strip().lower()
    font_raw = str(raw_design.get("font_pairing") or "modern_sans").strip().lower()
    pattern_raw = str(raw_design.get("bg_pattern") or "none").strip().lower()
    card_raw = str(raw_design.get("card_style") or "bordered").strip().lower()
    hero_raw = str(raw_design.get("hero_style") or "editorial").strip().lower()
    try:
        bg_opacity = float(raw_design.get("background_opacity", 0.24))
    except (TypeError, ValueError):
        bg_opacity = 0.24
    bg_opacity = max(0.08, min(0.55, bg_opacity))

    design_cfg = ComponentDesignConfig(
        preset_id=preset_raw if preset_raw in allowed_presets else "auto",  # type: ignore[arg-type]
        accent_color=sanitize_hex_color(str(raw_design.get("accent_color") or "")),
        secondary_color=sanitize_hex_color(str(raw_design.get("secondary_color") or "")),
        font_pairing=font_raw if font_raw in allowed_fonts else "modern_sans",  # type: ignore[arg-type]
        bg_pattern=pattern_raw if pattern_raw in allowed_patterns else "none",  # type: ignore[arg-type]
        card_style=card_raw if card_raw in allowed_cards else "bordered",  # type: ignore[arg-type]
        hero_enabled=bool(raw_design.get("hero_enabled", True)),
        hero_style=hero_raw if hero_raw in allowed_heroes else "editorial",  # type: ignore[arg-type]
        hero_badge=str(raw_design.get("hero_badge") or "").strip()[:80],
        custom_logo_svg=sanitize_custom_logo_svg(str(raw_design.get("custom_logo_svg") or "")),
        background_image_url=sanitize_background_image_url(str(raw_design.get("background_image_url") or "")),
        background_image_prompt=str(raw_design.get("background_image_prompt") or "").strip()[:900],
        background_opacity=bg_opacity,
    )

    # 8. Legacy PageBricks (for custom_html compatibility)
    legacy_bricks = normalize_bricks(data.get("legacy_bricks")) if data.get("legacy_bricks") else []

    manifest = ComponentManifest(
        schema_version=1,
        input_bricks=norm_inputs,
        capability_bricks=norm_caps,
        ui_bricks=norm_ui,
        pipeline_steps=norm_steps,
        chat_config=chat_cfg,
        state_config=state_cfg,
        design_config=design_cfg,
        legacy_bricks=legacy_bricks,
    )
    return manifest.model_dump()


def extract_subcomponent_ids(manifest_dict: dict[str, Any] | None) -> list[str]:
    """Retourne les IDs uniques des sous-composants référencés dans `ui_bricks`."""
    if not isinstance(manifest_dict, dict):
        return []
    found: list[str] = []
    for item in manifest_dict.get("ui_bricks") or []:
        if isinstance(item, dict) and item.get("kind") == "sub_component":
            sub_id = str(item.get("sub_component_id") or "").strip()
            if sub_id and sub_id not in found:
                found.append(sub_id)
    return found


def validate_subcomponent_dag(
    component_id: str | None,
    manifest_dict: dict[str, Any],
    adjacency_lookup: dict[str, list[str]],
    *,
    max_depth: int = MAX_SUBCOMPONENT_DEPTH,
) -> None:
    """Vérifie l'absence de cycle (DAG strict) et le respect de `max_depth`.

    `adjacency_lookup` associe chaque `other_component_id` existant de l'utilisateur
    à la liste de ses `sub_component_id` directs. Lève `ValueError` si invalide.
    """
    direct_children = extract_subcomponent_ids(manifest_dict)
    if not direct_children:
        return

    self_id = (component_id or "__new__").strip()
    graph = dict(adjacency_lookup)
    graph[self_id] = direct_children

    def _dfs(node: str, path: set[str], depth: int) -> None:
        for child in graph.get(node, []):
            if child == self_id or child in path:
                raise ValueError(
                    f"Référence circulaire détectée dans les sous-composants (`{child}`)."
                )
            if child not in adjacency_lookup and child != self_id:
                raise ValueError(
                    f"Sous-composant `{child}` introuvable dans votre bibliothèque."
                )
            next_depth = depth + 1
            if next_depth > max_depth:
                raise ValueError(
                    f"Profondeur maximale de sous-composants dépassée ({max_depth} niveaux max)."
                )
            _dfs(child, path | {child}, next_depth)

    _dfs(self_id, {self_id}, 0)


def convert_legacy_app_to_component_fields(
    *,
    title: str,
    slug: str,
    bricks: list[dict[str, Any]] | None,
    html_content: str,
    canvas_files: list[dict[str, Any]] | None = None,
    prompt_used: str = "",
) -> dict[str, Any]:
    """Convertit une ancienne `WebPage(kind='app')` en attributs `DynamicComponent`."""
    norm_legacy = normalize_bricks(bricks)
    primary = norm_legacy[0] if norm_legacy else None

    input_bricks: list[dict[str, Any]] = []
    cap_bricks: list[dict[str, Any]] = []
    ui_bricks: list[dict[str, Any]] = [
        {"id": "synthese_markdown", "kind": "markdown", "title": "Résultat", "data_key": "markdown"}
    ]
    chat_enabled = False
    system_prompt = ""
    model = "auto"

    if primary:
        system_prompt = str(primary.get("system_prompt") or "")
        model = str(primary.get("model") or "auto")
        for inp in primary.get("inputs") or []:
            mapped_type = inp.get("type", "text")
            if mapped_type == "json":
                mapped_type = "textarea"
            input_bricks.append({
                "key": inp["key"],
                "label": inp["label"],
                "type": mapped_type,
                "required": inp.get("required", True),
                "placeholder": inp.get("placeholder", ""),
                "default_value": inp.get("default_value", ""),
                "options": inp.get("options", []),
            })
        if primary.get("web_search_enabled"):
            cap_bricks.append({"id": "web_search", "enabled": True, "config": {}})
        if primary.get("finance_data_enabled"):
            cap_bricks.append({"id": "finance_eod", "enabled": True, "config": {}})
        if primary.get("widget_style") == "chatbot":
            chat_enabled = True
            ui_bricks.append({"id": "tchat_integre", "kind": "chat", "title": "Discussion", "data_key": "chat"})

    manifest = normalize_manifest({
        "input_bricks": input_bricks,
        "capability_bricks": cap_bricks,
        "ui_bricks": ui_bricks,
        "chat_config": {"enabled": chat_enabled},
        "legacy_bricks": norm_legacy,
    })

    has_custom_html = bool((html_content or "").strip())
    return {
        "name": (title or "Application importée").strip()[:200],
        "slug": slugify_component_id(slug or title, fallback="app-importee"),
        "tagline": "Mini-application importée depuis monClair Pages",
        "description": (prompt_used or "").strip()[:2000],
        "category": "productivite",
        "icon": "code-2" if has_custom_html else "puzzle",
        "accent_tone": "info",
        "mission": (prompt_used or title or "").strip()[:4000],
        "system_prompt": system_prompt,
        "model": model,
        "render_mode": "custom_html" if has_custom_html else "native",
        "manifest_json": manifest,
        "custom_html": html_content or "",
        "canvas_files": canvas_files or [],
    }


def export_portable_recipe(component_row: Any) -> dict[str, Any]:
    """Exporte un `DynamicComponent` en recette `.json` portable strictement assainie."""
    raw_manifest = dict(getattr(component_row, "manifest_json", None) or {})
    # Sanitize user-specific IDs inside capability configs (doc_ids, video_ids, sub_component_id)
    cleaned_caps: list[dict[str, Any]] = []
    for cap in raw_manifest.get("capability_bricks") or []:
        if not isinstance(cap, dict):
            continue
        cfg = {
            k: v
            for k, v in (cap.get("config") or {}).items()
            if k not in {"doc_ids", "video_ids", "topic_space_id", "watchlist_id"}
        }
        cleaned_caps.append({**cap, "config": cfg})

    cleaned_ui: list[dict[str, Any]] = []
    for ub in raw_manifest.get("ui_bricks") or []:
        if not isinstance(ub, dict):
            continue
        if ub.get("kind") == "sub_component":
            continue
        cleaned_ui.append(ub)

    clean_manifest = normalize_manifest({
        **raw_manifest,
        "capability_bricks": cleaned_caps,
        "ui_bricks": cleaned_ui,
    })

    cat_val = str(getattr(component_row, "category", "productivite") or "productivite")
    allowed_cats = {
        "productivite", "finance", "recherche", "apprentissage",
        "documents", "medias", "carte_reutilisable",
    }
    tone_val = str(getattr(component_row, "accent_tone", "accent") or "accent")
    allowed_tones = {"accent", "info", "emerald", "amber", "crimson"}
    icon_val = str(getattr(component_row, "icon", "puzzle") or "puzzle")

    recipe = PortableComponentRecipe(
        name=str(getattr(component_row, "name", "Composant") or "Composant")[:200],
        slug=slugify_component_id(str(getattr(component_row, "slug", "") or getattr(component_row, "name", ""))),
        tagline=str(getattr(component_row, "tagline", "") or "")[:280],
        description=str(getattr(component_row, "description", "") or "")[:4000],
        category=cat_val if cat_val in allowed_cats else "productivite",  # type: ignore[arg-type]
        icon=icon_val if icon_val in VALID_ICON_KEYS else "puzzle",
        accent_tone=tone_val if tone_val in allowed_tones else "accent",  # type: ignore[arg-type]
        mission=str(getattr(component_row, "mission", "") or "")[:8000],
        system_prompt=str(getattr(component_row, "system_prompt", "") or "")[:12000],
        model=str(getattr(component_row, "model", "auto") or "auto")[:160],
        creativity=max(0.0, min(1.0, float(getattr(component_row, "creativity", 0.35) or 0.35))),
        render_mode=(
            "custom_html"
            if getattr(component_row, "render_mode", "native") == "custom_html"
            else "native"
        ),
        is_reusable_card=bool(getattr(component_row, "is_reusable_card", False)),
        manifest=ComponentManifest(**clean_manifest),
        custom_html=str(getattr(component_row, "custom_html", "") or "")[:250_000],
    )
    return recipe.model_dump()


def parse_portable_recipe(payload: dict[str, Any]) -> dict[str, Any]:
    """Valide et normalise un JSON importé en attributs prêts pour création `DynamicComponent`."""
    parsed = PortableComponentRecipe.model_validate(payload)
    icon_val = parsed.icon if parsed.icon in VALID_ICON_KEYS else "puzzle"
    return {
        "name": parsed.name.strip(),
        "slug": slugify_component_id(parsed.slug or parsed.name),
        "tagline": parsed.tagline.strip(),
        "description": parsed.description.strip(),
        "category": parsed.category,
        "icon": icon_val,
        "accent_tone": parsed.accent_tone,
        "mission": parsed.mission.strip(),
        "system_prompt": parsed.system_prompt.strip(),
        "model": parsed.model.strip() or "auto",
        "creativity": parsed.creativity,
        "render_mode": parsed.render_mode,
        "is_reusable_card": parsed.is_reusable_card,
        "manifest_json": normalize_manifest(parsed.manifest),
        "custom_html": parsed.custom_html,
    }


STARTER_COMPONENT_TEMPLATES: list[dict[str, Any]] = [
    {
        "template_id": "tpl_radar_boursier_actus",
        "name": "Radar Valeur & Catalyseurs",
        "slug": "radar-valeur-catalyseurs",
        "tagline": "Combine les données EODHD, la recherche web temps réel, des cartes KPI, une jauge de conviction et un tchat d'analyse.",
        "description": "Analyse instantanément une action ou matière première en croisant ses indicateurs EODHD et l'actualité récente.",
        "category": "finance",
        "icon": "trending-up",
        "accent_tone": "emerald",
        "is_reusable_card": False,
        "mission": "Produire une fiche d'aide à la décision boursière croisant valorisation, momentum technique et catalyseurs d'actualité.",
        "system_prompt": (
            "Tu es un analyste financier senior rigoureux. Croise uniquement les données EODHD fournies et les sources web récentes "
            "pour remplir les KPI chiffrés, la jauge de conviction (0-100), le tableau des catalyseurs/risques et une synthèse concise."
        ),
        "model": "auto",
        "creativity": 0.2,
        "render_mode": "native",
        "manifest_json": normalize_manifest({
            "input_bricks": [
                {
                    "key": "ticker",
                    "label": "Valeur ou Matière première",
                    "type": "ticker",
                    "required": True,
                    "placeholder": "Ex: AI.PA, AAPL.US, XAUUSD.FOREX",
                    "default_value": "AI.PA",
                },
                {
                    "key": "horizon",
                    "label": "Horizon d'étude",
                    "type": "select",
                    "required": True,
                    "default_value": "Moyen terme (6-18 mois)",
                    "options": ["Court terme (swing)", "Moyen terme (6-18 mois)", "Long terme (3-5 ans)"],
                },
            ],
            "capability_bricks": [
                {"id": "finance_eod", "enabled": True, "config": {"include_watchlists": True}},
                {"id": "web_search", "enabled": True, "config": {"max_results": 5}},
            ],
            "ui_bricks": [
                {"id": "kpi_resume", "kind": "kpi_cards", "title": "Indicateurs Clés", "data_key": "kpis"},
                {"id": "jauge_qualite", "kind": "gauge", "title": "Score Qualité / Momentum", "data_key": "gauge"},
                {"id": "catalyseurs_table", "kind": "table", "title": "Catalyseurs & Risques", "data_key": "table"},
                {"id": "note_synthese", "kind": "markdown", "title": "Thèse d'investissement", "data_key": "markdown"},
                {"id": "tchat_analyste", "kind": "chat", "title": "Interroger l'analyste", "data_key": "chat"},
            ],
            "chat_config": {
                "enabled": True,
                "welcome_message": "Posez une question sur la valorisation, les marges ou un risque précis de ce dossier.",
                "suggested_starters": [
                    "Quels sont les 2 principaux risques baissiers ?",
                    "Compare ce niveau de valorisation à sa moyenne historique.",
                ],
            },
        }),
    },
    {
        "template_id": "tpl_analyseur_doc_youtube",
        "name": "Extracteur Exécutif Document & Vidéo",
        "slug": "extracteur-executif-doc-video",
        "tagline": "Transforme un document, une vidéo YouTube ou vos bibliothèques en cartes Bento, plan d'action filtrable et quiz.",
        "description": "Idéal pour digérer rapidement un rapport, une conférence YouTube ou un livret technique.",
        "category": "documents",
        "icon": "book-open",
        "accent_tone": "accent",
        "is_reusable_card": False,
        "mission": "Extraire les idées maîtresses, les chiffres vérifiables et un plan d'action concret à partir des sources fournies.",
        "system_prompt": (
            "Tu es un directeur de recherche synthétique. Structure le contenu fourni en cartes Bento thématiques, "
            "un tableau d'actions prioritaires et un mini-quiz de vérification des acquis."
        ),
        "model": "auto",
        "creativity": 0.25,
        "render_mode": "native",
        "manifest_json": normalize_manifest({
            "input_bricks": [
                {
                    "key": "document_source",
                    "label": "Texte ou extrait de fichier",
                    "type": "file_text",
                    "required": False,
                    "placeholder": "Importez un fichier ou collez un texte à analyser…",
                },
                {
                    "key": "youtube_url",
                    "label": "Lien YouTube (optionnel)",
                    "type": "youtube_url",
                    "required": False,
                    "placeholder": "https://www.youtube.com/watch?v=...",
                },
                {
                    "key": "angle",
                    "label": "Angle prioritaire",
                    "type": "text",
                    "required": False,
                    "default_value": "Décisions clés, chiffres et points de vigilance",
                },
            ],
            "capability_bricks": [
                {"id": "visual_docs", "enabled": True, "config": {}},
                {"id": "saved_videos", "enabled": True, "config": {}},
            ],
            "ui_bricks": [
                {"id": "cartes_cles", "kind": "bento_cards", "title": "Points Clés Retenus", "data_key": "cards"},
                {"id": "actions_table", "kind": "table", "title": "Plan d'Action Structuré", "data_key": "table"},
                {"id": "quiz_flash", "kind": "quiz", "title": "Auto-évaluation rapide", "data_key": "quiz"},
                {"id": "synthese_md", "kind": "markdown", "title": "Synthèse détaillée", "data_key": "markdown"},
            ],
            "chat_config": {"enabled": True},
        }),
    },
    {
        "template_id": "tpl_veille_factcheck_visuel",
        "name": "Studio Veille Web & Illustration",
        "slug": "studio-veille-web-illustration",
        "tagline": "Vérifie un sujet sur le web via SearXNG, produit un comparatif chiffré et génère un visuel éditorial.",
        "description": "Outil de veille sourcée avec graphique comparatif et illustration IA.",
        "category": "recherche",
        "icon": "compass",
        "accent_tone": "info",
        "is_reusable_card": False,
        "mission": "Mener une veille factuelle sourcée sur une question d'actualité ou technologique avec visualisation claire.",
        "system_prompt": (
            "Tu es un journaliste d'investigation data. Appuie-toi sur les sources web collectées pour vérifier les faits, "
            "construire une série chiffrée comparative et rédiger un brief éditorial."
        ),
        "model": "auto",
        "creativity": 0.3,
        "render_mode": "native",
        "manifest_json": normalize_manifest({
            "input_bricks": [
                {
                    "key": "sujet",
                    "label": "Sujet ou affirmation à investiguer",
                    "type": "text",
                    "required": True,
                    "placeholder": "Ex: État du marché des batteries solides en Europe en 2026",
                },
            ],
            "capability_bricks": [
                {"id": "web_search", "enabled": True, "config": {"max_results": 6}},
                {"id": "image_gen", "enabled": True, "config": {"aspect_ratio": "16:9"}},
            ],
            "ui_bricks": [
                {"id": "kpi_veille", "kind": "kpi_cards", "title": "Repères Chiffrés", "data_key": "kpis"},
                {"id": "graphique", "kind": "chart", "title": "Comparatif Visuel", "data_key": "chart", "config": {"chart_type": "bar"}},
                {"id": "visuel_genere", "kind": "media_gallery", "title": "Illustration Éditoriale", "data_key": "media"},
                {"id": "dossier_md", "kind": "markdown", "title": "Dossier Sourcé", "data_key": "markdown"},
            ],
            "chat_config": {"enabled": False},
        }),
    },
    {
        "template_id": "tpl_coach_progression_etat",
        "name": "Coach d'Entraînement à Mémoire",
        "slug": "coach-entrainement-memoire",
        "tagline": "Tuteur interactif avec tchat, quiz adaptatif et état persistant qui suit votre progression d'une session à l'autre.",
        "description": "Conserve vos scores et points à revoir dans son propre état persistant.",
        "category": "apprentissage",
        "icon": "graduation-cap",
        "accent_tone": "amber",
        "is_reusable_card": False,
        "mission": "Accompagner l'apprentissage actif sur la durée en mémorisant les notions maîtrisées et les lacunes.",
        "system_prompt": (
            "Tu es un coach pédagogique exigeant et bienveillant. Adapte le quiz et tes explications selon l'état persistant "
            "de progression de l'apprenant, et mets à jour le score et les notions à réviser après chaque séance."
        ),
        "model": "auto",
        "creativity": 0.4,
        "render_mode": "native",
        "manifest_json": normalize_manifest({
            "input_bricks": [
                {
                    "key": "theme",
                    "label": "Compétence ou matière travaillée",
                    "type": "text",
                    "required": True,
                    "placeholder": "Ex: Architecture distribuée & SQL avancé",
                },
                {
                    "key": "niveau",
                    "label": "Niveau de difficulté",
                    "type": "slider",
                    "required": True,
                    "default_value": "3",
                    "min_value": 1,
                    "max_value": 5,
                    "step": 1,
                },
            ],
            "capability_bricks": [
                {"id": "memories", "enabled": True, "config": {}},
                {"id": "topics", "enabled": True, "config": {}},
            ],
            "ui_bricks": [
                {"id": "jauge_maitrise", "kind": "gauge", "title": "Maîtrise Estimée", "data_key": "gauge"},
                {"id": "quiz_seance", "kind": "quiz", "title": "Exercice de la séance", "data_key": "quiz"},
                {"id": "tchat_coach", "kind": "chat", "title": "Dialogue avec le Coach", "data_key": "chat"},
            ],
            "chat_config": {
                "enabled": True,
                "welcome_message": "Expliquez un concept avec vos propres mots ou répondez au quiz pour faire évoluer votre jauge.",
            },
            "state_config": {
                "enabled": True,
                "description": "Suit le nombre de séances, le score moyen et les notions restant à consolider.",
                "initial_state": {"seances_terminees": 0, "score_moyen": 0, "notions_a_revoir": []},
            },
        }),
    },
    {
        "template_id": "tpl_carte_scorecard_reutilisable",
        "name": "Carte Scorecard Express (Sous-composant)",
        "slug": "carte-scorecard-express",
        "tagline": "Brique visuelle réutilisable : évalue n'importe quel sujet sur 100 avec 3 forces et 3 vigilances.",
        "description": "Conçue comme carte réutilisable pouvant être imbriquée dans vos autres composants composites.",
        "category": "carte_reutilisable",
        "icon": "layers",
        "accent_tone": "crimson",
        "is_reusable_card": True,
        "mission": "Fournir une carte synthétique standardisée (score /100, forces, vigilances) réutilisable dans un tableau de bord.",
        "system_prompt": (
            "Produis une évaluation concise et objective sur 100 du sujet demandé, accompagnée de 3 forces et 3 points d'attention."
        ),
        "model": "auto",
        "creativity": 0.25,
        "render_mode": "native",
        "manifest_json": normalize_manifest({
            "input_bricks": [
                {
                    "key": "cible",
                    "label": "Élément à évaluer",
                    "type": "text",
                    "required": True,
                    "placeholder": "Ex: Proposition d'architecture, produit, idée…",
                },
            ],
            "capability_bricks": [],
            "ui_bricks": [
                {"id": "score_jauge", "kind": "gauge", "title": "Score Global", "data_key": "gauge"},
                {"id": "forces_bento", "kind": "bento_cards", "title": "Forces & Vigilances", "data_key": "cards"},
            ],
            "chat_config": {"enabled": False},
        }),
    },
    {
        "template_id": "tpl_explorateur_geo_mindmap",
        "name": "Explorateur Géographique & Mind Map",
        "slug": "explorateur-geographique-mindmap",
        "tagline": "Cartographie un sujet sur une Carte GPS interactive, une Mind Map dépliable, une Frise et une Checklist.",
        "description": "Idéal pour explorer un itinéraire, des implantations mondiales, un événement historique ou structurer un projet complexe.",
        "category": "recherche",
        "icon": "map-pin",
        "accent_tone": "info",
        "is_reusable_card": False,
        "mission": "Cartographier géographiquement et conceptuellement un sujet avec coordonnées GPS réelles, Mind Map hiérarchique, chronologie et checklist.",
        "system_prompt": (
            "Tu es un géographe et architecte de l'information. Fournis des coordonnées GPS exactes (`lat`, `lon` en degrés décimaux) "
            "pour les lieux clés dans `map`, une carte mentale claire dans `mind_map`, les jalons dans `timeline` et les actions dans `checklist`."
        ),
        "model": "auto",
        "creativity": 0.3,
        "render_mode": "native",
        "manifest_json": normalize_manifest({
            "input_bricks": [
                {
                    "key": "sujet",
                    "label": "Sujet, région, voyage ou écosystème à cartographier",
                    "type": "text",
                    "required": True,
                    "placeholder": "Ex: Les pôles majeurs des semi-conducteurs dans le monde",
                    "default_value": "Les pôles majeurs des semi-conducteurs dans le monde",
                },
            ],
            "capability_bricks": [
                {"id": "web_search", "enabled": True, "config": {"max_results": 5}},
            ],
            "ui_bricks": [
                {"id": "carte_gps", "kind": "map", "title": "Carte Géographique Interactive", "data_key": "map"},
                {"id": "carte_mentale", "kind": "mind_map", "title": "Mind Map Conceptuelle", "data_key": "mind_map"},
                {"id": "frise_jalons", "kind": "timeline", "title": "Frise Chronologique", "data_key": "timeline"},
                {"id": "liste_actions", "kind": "checklist", "title": "Liste & Points à vérifier", "data_key": "checklist"},
                {"id": "synthese_geo", "kind": "markdown", "title": "Note de synthèse", "data_key": "markdown"},
            ],
            "chat_config": {"enabled": True},
        }),
    },
    {
        "template_id": "tpl_architecte_voyage_sur_mesure",
        "name": "Architecte de Voyage Sur-Mesure",
        "slug": "architecte-voyage-sur-mesure",
        "tagline": "Dosage multi-styles à jauges % (ex: 80% Détente · 20% Sport), Carte GPS des étapes, Programme jour par jour et Checklist.",
        "description": "Conçoit un itinéraire calibré au pourcentage près selon vos envies combinées.",
        "category": "productivite",
        "icon": "compass",
        "accent_tone": "emerald",
        "is_reusable_card": False,
        "mission": "Construire un itinéraire de voyage sur-mesure respectant strictement la pondération en % des styles choisis, avec carte GPS, programme et budget.",
        "system_prompt": (
            "Tu es un travel planner expert. Respecte scrupuleusement les pourcentages de répartition des styles de voyage "
            "(ex: 80% Détente / 20% Sport) dans le choix des étapes GPS (`map`), le rythme quotidien (`timeline`), "
            "les estimations budgétaires (`kpis`) et la checklist pratique (`checklist`)."
        ),
        "model": "auto",
        "creativity": 0.4,
        "render_mode": "native",
        "manifest_json": normalize_manifest({
            "input_bricks": [
                {
                    "key": "destination",
                    "label": "Destination ou région souhaitée",
                    "type": "text",
                    "required": True,
                    "placeholder": "Ex: Crète, Japon, Costa Rica, Bretagne…",
                    "default_value": "Crète",
                },
                {
                    "key": "duree_jours",
                    "label": "Durée (jours)",
                    "type": "slider",
                    "required": True,
                    "default_value": "7",
                    "min_value": 2,
                    "max_value": 21,
                    "step": 1,
                },
                {
                    "key": "styles_de_voyage",
                    "label": "Styles de voyage & Dosage (%)",
                    "type": "weighted_mix",
                    "required": True,
                    "default_value": "80% Détente & Plage, 20% Sport & Randonnée",
                    "options": TRAVEL_STYLE_OPTIONS,
                },
            ],
            "capability_bricks": [
                {"id": "web_search", "enabled": True, "config": {"max_results": 5}},
            ],
            "ui_bricks": [
                {"id": "kpi_voyage", "kind": "kpi_cards", "title": "Budget & Rythme Estimés", "data_key": "kpis"},
                {"id": "carte_etapes", "kind": "map", "title": "Carte Interactive de l'Itinéraire", "data_key": "map"},
                {"id": "programme_jours", "kind": "timeline", "title": "Programme Jour par Jour", "data_key": "timeline"},
                {"id": "preparatifs", "kind": "checklist", "title": "Checklist & Réservations", "data_key": "checklist"},
                {"id": "conseils_md", "kind": "markdown", "title": "Conseils Locaux", "data_key": "markdown"},
                {"id": "tchat_voyage", "kind": "chat", "title": "Ajuster mon itinéraire", "data_key": "chat"},
            ],
            "chat_config": {"enabled": True},
        }),
    },
    {
        "template_id": "tpl_studio_revision_cours_complet",
        "name": "Studio de Révision de Cours Complet",
        "slug": "studio-revision-cours-complet",
        "tagline": "Fiche express (définitions, formules KaTeX, mnémotechniques), Mind Map, Flashcards 3D, QCM noté, Texte à trous & Annales.",
        "description": "Transforme n'importe quel cours (PDF/DOCX importé, notes, vidéo YouTube ou chapitre) en kit complet de révision active.",
        "category": "apprentissage",
        "icon": "graduation-cap",
        "accent_tone": "amber",
        "is_reusable_card": False,
        "mission": "Générer tout l'attirail de révision active d'un cours : fiche mémo, carte mentale, flashcards 3D, QCM commenté, texte à trous et questions d'examen avec barème.",
        "system_prompt": (
            "Tu es un professeur agrégé pédagogue spécialiste des sciences cognitives et du rappel actif. "
            "À partir du cours ou du thème fourni, produis : une fiche de révision rigoureuse (définitions, formules LaTeX, moyens mnémotechniques, pièges d'examen), "
            "une mind map structurée du chapitre, des flashcards 3D, un QCM exigeant, un texte à trous (`[...]`) et des questions d'examen ouvertes avec corrigé et barème."
        ),
        "model": "auto",
        "creativity": 0.3,
        "render_mode": "native",
        "manifest_json": normalize_manifest({
            "input_bricks": [
                {
                    "key": "sujet_chapitre",
                    "label": "Chapitre ou matière à réviser",
                    "type": "text",
                    "required": True,
                    "placeholder": "Ex: Thermodynamique L1, Droit des contrats, Réseaux TCP/IP…",
                    "default_value": "Les lois de la thermodynamique",
                },
                {
                    "key": "cours_source",
                    "label": "Support de cours (PDF, DOCX, notes — optionnel)",
                    "type": "file_text",
                    "required": False,
                    "placeholder": "Importez votre polycopié ou collez vos notes de cours…",
                },
                {
                    "key": "niveau_cible",
                    "label": "Niveau d'exigence",
                    "type": "select",
                    "required": True,
                    "default_value": "Licence / Prépa / Concours",
                    "options": [
                        "Lycée / Bac",
                        "Licence / Prépa / Concours",
                        "Master / Grande École / Certification Pro",
                    ],
                },
            ],
            "capability_bricks": [
                {"id": "visual_docs", "enabled": True, "config": {}},
                {"id": "saved_videos", "enabled": True, "config": {}},
            ],
            "ui_bricks": [
                {"id": "fiche_memo", "kind": "study_sheet", "title": "Fiche de Révision Express", "data_key": "study_sheet"},
                {"id": "plan_mindmap", "kind": "mind_map", "title": "Mind Map du Chapitre", "data_key": "mind_map"},
                {"id": "cartes_3d", "kind": "flashcards", "title": "Flashcards 3D Retournables", "data_key": "flashcards"},
                {"id": "qcm_eval", "kind": "quiz", "title": "Quizz QCM Noté & Commenté", "data_key": "quiz"},
                {"id": "texte_trous", "kind": "cloze", "title": "Texte à Trous Interactif (Cloze)", "data_key": "cloze"},
                {"id": "annales_examen", "kind": "exam_drill", "title": "Questions d'Examen & Barème Caché", "data_key": "exam_drill"},
                {"id": "page_blanche", "kind": "blank_sheet", "title": "La Page Blanche (Récitation & Correcteur)", "data_key": "blank_sheet"},
                {"id": "tuteur_chat", "kind": "chat", "title": "Interroger le Professeur", "data_key": "chat"},
            ],
            "chat_config": {
                "enabled": True,
                "welcome_message": "Posez une question sur un point flou du cours ou demandez un nouvel exercice ciblé.",
                "prompt": "Agis comme un tuteur socratique clair, rigoureux et encourageant.",
            },
            "state_config": {
                "enabled": True,
                "description": "Mémorise les chapitres révisés et les points à retravailler.",
                "initial_state": {"seances_terminees": 0, "chapitres_revises": []},
            },
        }),
    },
    {
        "template_id": "tpl_page_blanche_feynman",
        "name": "La Page Blanche · Agent Correcteur (Feynman)",
        "slug": "la-page-blanche-agent-correcteur",
        "tagline": "Écrivez de mémoire tout ce que vous savez sur un sujet : l'agent corrige vos erreurs, pointe vos oublis et vous relance par allers-retours.",
        "description": "Méthode de la Page Blanche (Blurting / Feynman) : récitation libre sans notes, correction chirurgicale phrase par phrase et progression tour après tour jusqu'à maîtrise complète.",
        "category": "apprentissage",
        "icon": "pen-tool",
        "accent_tone": "crimson",
        "is_reusable_card": False,
        "mission": "Évaluer ce que l'utilisateur restitue de mémoire sur un sujet, corriger chaque inexactitude, identifier les notions oubliées et piloter des allers-retours d'amélioration progressive.",
        "system_prompt": (
            "Tu es un correcteur exigeant, précis et bienveillant appliquant la méthode de la Page Blanche (Feynman / Blurting). "
            "Compare la restitution de l'apprenant aux connaissances exactes (et au support de cours fourni le cas échéant) : "
            "valide ce qui est juste, corrige chaque erreur ou confusion en citant le passage fautif, signale les concepts clés oubliés par des indices ciblés sans tout dévoiler d'emblée, "
            "et propose un défi précis pour l'aller-retour suivant."
        ),
        "model": "auto",
        "creativity": 0.25,
        "render_mode": "native",
        "manifest_json": normalize_manifest({
            "input_bricks": [
                {
                    "key": "sujet",
                    "label": "Sujet, chapitre ou question à réciter",
                    "type": "text",
                    "required": True,
                    "placeholder": "Ex: Le cycle cardiaque, La Révolution française (1789-1799), Le protocole HTTPS/TLS…",
                    "default_value": "Le fonctionnement du protocole HTTPS / TLS",
                },
                {
                    "key": "cours_etalon",
                    "label": "Support de cours étalon pour le correcteur (optionnel — PDF/DOCX/notes)",
                    "type": "file_text",
                    "required": False,
                    "placeholder": "Importez votre cours : le correcteur vérifiera que vous n'oubliez aucun point du polycopié…",
                },
            ],
            "capability_bricks": [
                {"id": "visual_docs", "enabled": True, "config": {}},
                {"id": "memories", "enabled": True, "config": {}},
            ],
            "ui_bricks": [
                {
                    "id": "page_blanche_principale",
                    "kind": "blank_sheet",
                    "title": "Feuille Blanche & Allers-Retours avec le Correcteur",
                    "data_key": "blank_sheet",
                },
                {
                    "id": "dialogue_correcteur",
                    "kind": "chat",
                    "title": "Questions & Débat avec le Correcteur",
                    "data_key": "chat",
                },
            ],
            "chat_config": {
                "enabled": True,
                "welcome_message": "Demandez une précision sur une correction ou défendez votre raisonnement !",
                "prompt": "Explique clairement pourquoi une formulation était imprécise et guide l'apprenant par questions.",
            },
            "state_config": {
                "enabled": True,
                "description": "Suit les sujets récités et la progression des scores entre tentatives.",
                "initial_state": {"seances_terminees": 0, "meilleur_score": 0},
            },
        }),
    },
]
