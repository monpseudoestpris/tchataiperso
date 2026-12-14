from __future__ import annotations

import re
from typing import Any
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import (
    AiProviderError,
    AiTaskKind,
    DifficultyTier,
    GenerationRequest,
    ModelRouter,
    SubjectDomainHint,
    VertexGenAiAdapter,
)
from app.flashback.ai.json_utils import (
    parse_llm_json_list,
    parse_llm_json_object,
    salvage_json_object_list,
)
from app.flashback.config import AppSettings
from app.flashback.context_bundle import compile_theme_context_bundle
from app.flashback.models import CourseMode, utc_now
from app.flashback.models_learning import MemoSheet
from app.flashback.pedagogical_prompts import (
    LATEX_RULES_JSON,
    TRIPLE_VALIDATION_CALCUL,
    UNIVERSAL_AUTONOMY_AND_UTILITY_RULE,
)
from app.flashback.workshop_coverage import build_theme_coverage_context
from app.flashback.workshop_text_hygiene import (
    clean_self_contained_text,
    strip_figure_descriptions_from_markdown,
    truncate_at_sentence_boundary,
)

MINDMAP_STORAGE_TITLE = "__mindmap__"

_DENSITY_PROFILES: dict[int, tuple[str, str]] = {
    1: (
        "Superficielle",
        "Niveau 1 - Superficielle : 3-4 branches niveau 1, 0-2 enfants niveau 2, pas de niveau 3 (total 6-14 nœuds). Clarté macro maximale.",
    ),
    2: (
        "Légère",
        "Niveau 2 - Légère : 4-6 branches niveau 1, 1-3 enfants niveau 2, niveau 3 rare (total 12-28 nœuds).",
    ),
    3: (
        "Équilibrée",
        "Niveau 3 - Équilibrée : 5-7 branches niveau 1, 2-4 enfants niveau 2, 1-2 enfants niveau 3 (total 28-65 nœuds).",
    ),
    4: (
        "Détaillée",
        "Niveau 4 - Détaillée : 6-8 branches niveau 1, 3-5 enfants niveau 2, 2-3 enfants niveau 3, quelques preuves/formules niveau 4 (total 55-110 nœuds).",
    ),
    5: (
        "Très précise",
        "Niveau 5 - Très précise : 7-9 branches niveau 1, 3-5 enfants niveau 2, 2-4 enfants niveau 3, détails/dates/formules/exemples niveau 4 (total 80-150 nœuds).",
    ),
}

MINDMAP_MAX_VERSIONS = 10


def sanitize_density_level(level: int) -> int:
    return max(1, min(5, int(level)))


def build_mindmap_prompt(
    *,
    theme_title: str,
    course_mode: str,
    native_language: str,
    target_language: str | None,
    density_level: int,
    clean_context: str,
) -> str:
    """Portage fidèle des prompts `TEXT_TO_MINDMAP_PROMPT` & `TEXT_TO_MINDMAP_LANGUAGE_PROMPT`."""
    level = sanitize_density_level(density_level)
    _, profile_desc = _DENSITY_PROFILES[level]
    is_lang = course_mode == CourseMode.LANGUAGE.value and bool(target_language)

    if is_lang and target_language:
        return (
            "Tu es un Cartographe Linguistique Bilingue.\n"
            f"Transforme le support de cours en une Mind Map conceptuelle claire pour apprendre le **{target_language}** "
            f"(explications/traductions en **{native_language}**).\n"
            f"Densité demandée : {level}/5 — {profile_desc}\n\n"
            "RÈGLES DE PROFONDEUR :\n"
            f"- Racine (id='root', parentId=null, relation='') : sujet central en {target_language} (avec traduction {native_language}).\n"
            f"- Niveau 1 : grandes catégories en {target_language}.\n"
            f"- Niveau 2 : vocabulaire ou règles en {target_language}.\n"
            f"- Niveau 3 : traduction en {native_language} ou exemple court en {target_language}.\n"
            "- CHAMP 'relation' (OBLIGATOIRE sauf root) : lien court de 1 à 3 mots entre le parent et ce nœud "
            "(ex. 'catégorie', 'règle', 'exemple', 'traduction', 'exception').\n"
            "- CHAMP 'summary' (OBLIGATOIRE) : 1 à 2 phrases autonomes expliquant le sens, la nuance ou un exemple concret.\n"
            "CODE COULEUR SÉMANTIQUE ('color') : #2563eb (catégories/grammaire), #d97706 (vocabulaire), "
            "#16a34a (exemples/traductions), #dc2626 (exceptions/faux-amis), #6366f1 (nuances/contextes).\n"
            "VALIDATION STRICTE : chaque 'parentId' (sauf root) DOIT exister dans 'nodes'. Labels courts (1-4 mots + emoji pertinent).\n\n"
            f"{UNIVERSAL_AUTONOMY_AND_UTILITY_RULE}\n\n"
            f"{LATEX_RULES_JSON}\n\n"
            'Réponds UNIQUEMENT en JSON strict : {"root_id": "root", "nodes": [{"id": "root", "label": "...", '
            '"parentId": null, "relation": "", "summary": "...", "color": "#2563eb", "anchor_code": ""}, ...]}\n\n'
            f"Thème : {theme_title}\nContenu :\n{clean_context}"
        )

    return (
        "Tu es un Cartographe de la Pensée et un Expert en Déconstruction Cognitive.\n"
        f"Transforme ce cours sur « {theme_title} » en une Mind Map CONCEPTUELLE et FRACTALE en **{native_language}**.\n"
        f"Densité demandée : {level}/5 — {profile_desc}\n\n"
        "PHILOSOPHIE — CARTE CONCEPTUELLE CLAIRE (PAS UN SOMMAIRE PLAT) :\n"
        "- Tu ne recopies JAMAIS le sommaire OCR (« I Les vecteurs du plan », « A La translation », « B Les propriétés »).\n"
        "- Tu construis un vrai arbre en PROFONDEUR : Racine (`root`) → 4 à 6 piliers majeurs (Niveau 1) → "
        "Mécanismes / Relations (Niveau 2) → Concepts & Formules précises (Niveau 3) → Exemples concrets / Cas limites (Niveau 4).\n"
        "- Chaque branche se lit comme une chaîne logique limpide de gauche à droite grâce aux étiquettes de relation :\n"
        "  ex. `🧠 Les vecteurs` --[se déplacent par]--> `📐 Translation` --[caractérisée par]--> "
        "`Image de $C$ par $\\overrightarrow{AB}$` --[équivaut à]--> `Parallélogramme $ABDC$`.\n\n"
        "RÈGLES D'OR POUR LES NŒUDS :\n"
        "1. MICRO-LABELS STRICTS : 1 à 4 mots MAXIMUM par `label` (ou 1 formule courte). JAMAIS une phrase entière dans `label`.\n"
        "2. LIEN SÉMANTIQUE (`relation`) : sur chaque nœud (sauf `root`), écris un verbe ou connecteur de 1 à 3 mots "
        "explicitant le lien depuis le parent (ex. `inclut`, `implique`, `formule`, `condition`, `exemple`, `piège`, `s'oppose à`).\n"
        "3. EXPLICATION AUTONOME (`summary`) : sur chaque nœud, écris 1 à 2 phrases complètes et 100 % autonomes "
        "(règle précise, formule ou exemple concret) pour qu'un élève qui clique sur le nœud comprenne immédiatement sans ouvrir le cours.\n"
        "4. ZÉRO MOT VIDE : bannis « Introduction », « Conclusion », « Divers », « Propriétés », « Définition », « COURS » comme `label`.\n"
        "5. VISUAL ANCHORS : commence les piliers majeurs par un emoji pertinent (ex. '📐 Translation', '🧭 Caractéristiques', '➕ Relation de Chasles').\n"
        "6. CODE COULEUR SÉMANTIQUE ('color') :\n"
        "   - #2563eb : Concepts théoriques, notions clés, structures.\n"
        "   - #16a34a : Résultats, applications, exemples concrets.\n"
        "   - #d97706 : Formules majeures, dates clés, théorèmes.\n"
        "   - #dc2626 : Pièges classiques, exceptions, contre-exemples.\n"
        "   - #6366f1 : Méthodes, conditions d'application, détails techniques.\n"
        "7. VALIDATION STRUCTURELLE : 1 seul nœud racine (`id='root'`, `parentId=null`, `relation=''`), IDs hiérarchiques (`c1`, `c1-1`, `c1-1-1`), "
        "CHAQUE `parentId` (sauf root) DOIT exister exactement dans `nodes`, maximum 6–7 enfants directs sous `root`.\n\n"
        f"{UNIVERSAL_AUTONOMY_AND_UTILITY_RULE}\n\n"
        f"{TRIPLE_VALIDATION_CALCUL}\n\n"
        f"{LATEX_RULES_JSON}\n\n"
        'Réponds UNIQUEMENT en JSON strict : {"root_id": "root", "nodes": [{"id": "root", "label": "...", '
        '"parentId": null, "relation": "", "summary": "...", "color": "#2563eb", "anchor_code": ""}, ...]}\n\n'
        f"Contenu source :\n{clean_context}"
    )


_LEGACY_COLOR_REMAP: dict[str, str] = {
    "#4b5563": "#6366f1",
    "#ff5733": "#dc2626",
}


def _normalize_node_color(raw_color: str | None) -> str | None:
    if not raw_color:
        return None
    cleaned = raw_color.strip()
    if not cleaned:
        return None
    return _LEGACY_COLOR_REMAP.get(cleaned.lower(), cleaned)


def validate_and_repair_mindmap_payload(
    raw_obj: dict[str, Any],
    *,
    fallback_title: str,
    valid_anchor_codes: set[str] | None = None,
) -> dict[str, Any]:
    """Garantit une structure d'arbre valide (root unique, aucun orphelin, aucun cycle, labels propres)."""
    raw_nodes = raw_obj.get("nodes")
    if not isinstance(raw_nodes, list) or not raw_nodes:
        return {
            "root_id": "root",
            "nodes": [
                {
                    "id": "root",
                    "label": f"🧠 {fallback_title}",
                    "parentId": None,
                    "relation": "",
                    "summary": f"Vue d'ensemble structurée du thème « {fallback_title} ».",
                    "color": "#2563eb",
                    "anchor_code": None,
                }
            ],
        }

    root_id = str(raw_obj.get("root_id") or "root").strip() or "root"
    dedup_nodes: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for idx, item in enumerate(raw_nodes[:180]):
        if not isinstance(item, dict):
            continue
        nid = str(item.get("id") or f"n{idx}").strip()
        if not nid or nid in seen_ids:
            continue
        raw_label = str(item.get("label") or "").strip()
        label = clean_self_contained_text(raw_label) or raw_label
        if not label:
            continue
        safe_label = (
            truncate_at_sentence_boundary(label, max_chars=96)
            if len(label) > 96
            else label
        )
        parent_raw = item.get("parentId")
        parent_id = (
            str(parent_raw).strip()
            if parent_raw is not None and str(parent_raw).strip()
            else None
        )
        color = _normalize_node_color(str(item.get("color") or "").strip() or None)
        raw_rel = clean_self_contained_text(str(item.get("relation") or "").strip())
        relation = raw_rel[:42].strip() if raw_rel else ""
        raw_summary = clean_self_contained_text(str(item.get("summary") or "").strip())
        summary = (
            truncate_at_sentence_boundary(raw_summary, max_chars=360)
            if len(raw_summary) > 360
            else raw_summary
        )
        raw_anchor = str(item.get("anchor_code") or "").strip()
        anchor_code = (
            raw_anchor
            if raw_anchor and (valid_anchor_codes is None or raw_anchor in valid_anchor_codes)
            else None
        )
        seen_ids.add(nid)
        dedup_nodes.append(
            {
                "id": nid,
                "label": safe_label,
                "parentId": parent_id,
                "relation": relation,
                "summary": summary,
                "color": color,
                "anchor_code": anchor_code,
            }
        )

    if not dedup_nodes:
        return {
            "root_id": "root",
            "nodes": [
                {
                    "id": "root",
                    "label": f"🧠 {fallback_title}",
                    "parentId": None,
                    "relation": "",
                    "summary": f"Vue d'ensemble structurée du thème « {fallback_title} ».",
                    "color": "#2563eb",
                    "anchor_code": None,
                }
            ],
        }

    if root_id not in seen_ids:
        explicit_roots = [n for n in dedup_nodes if n["parentId"] is None]
        if explicit_roots:
            root_id = str(explicit_roots[0]["id"])
        else:
            root_id = "root"
            dedup_nodes.insert(
                0,
                {
                    "id": "root",
                    "label": f"🧠 {fallback_title}",
                    "parentId": None,
                    "relation": "",
                    "summary": f"Vue d'ensemble structurée du thème « {fallback_title} ».",
                    "color": "#2563eb",
                    "anchor_code": None,
                },
            )
            seen_ids.add("root")

    for n in dedup_nodes:
        if n["id"] == root_id:
            n["parentId"] = None
            n["relation"] = ""
        elif not n["parentId"] or n["parentId"] not in seen_ids or n["parentId"] == n["id"]:
            n["parentId"] = root_id

    children_map: dict[str, list[dict[str, Any]]] = {}
    for n in dedup_nodes:
        pid = n["parentId"]
        if pid is not None:
            children_map.setdefault(pid, []).append(n)

    node_by_id = {n["id"]: n for n in dedup_nodes}
    ordered: list[dict[str, Any]] = []
    visited: set[str] = {root_id}
    queue = [node_by_id[root_id]]
    while queue:
        curr = queue.pop(0)
        ordered.append(curr)
        for child in children_map.get(curr["id"], []):
            if child["id"] not in visited:
                visited.add(child["id"])
                queue.append(child)

    for n in dedup_nodes:
        if n["id"] not in visited:
            n["parentId"] = root_id
            ordered.append(n)

    return {"root_id": root_id, "nodes": ordered}


def _build_deterministic_fallback_mindmap(
    *,
    theme_title: str,
    context_md: str,
    density_level: int,
) -> dict[str, Any]:
    """Construit une Mindmap hiérarchique propre depuis les titres et notions du cours (mode démo / hors-ligne)."""
    purged = strip_figure_descriptions_from_markdown(context_md)
    nodes: list[dict[str, Any]] = [
        {"id": "root", "label": f"🧠 {theme_title}", "parentId": None, "color": "#2563eb"}
    ]
    max_branches = {1: 3, 2: 5, 3: 6, 4: 8, 5: 10}[sanitize_density_level(density_level)]
    max_children = {1: 2, 2: 2, 3: 3, 4: 4, 5: 5}[sanitize_density_level(density_level)]
    branch_colors = ("#2563eb", "#16a34a", "#d97706", "#FF5733", "#4b5563")
    branch_emojis = ("📌", "📐", "⚙️", "💡", "🔍", "🎯")

    current_branch_id: str | None = None
    branch_count = 0
    child_count_by_branch: dict[str, int] = {}

    for raw_line in purged.splitlines():
        ln = raw_line.strip()
        if not ln or ln.startswith("<") or ln.startswith("!["):
            continue
        if ln.startswith("#"):
            heading = re.sub(r"^#+\s*", "", ln).strip()
            heading = clean_self_contained_text(heading)
            if not heading or heading.lower().startswith(
                ("dossier intégral", "registre des ancres", "page ", "section ")
            ):
                continue
            if branch_count >= max_branches:
                break
            branch_count += 1
            bid = f"c{branch_count}"
            current_branch_id = bid
            child_count_by_branch[bid] = 0
            emoji = branch_emojis[(branch_count - 1) % len(branch_emojis)]
            color = branch_colors[(branch_count - 1) % len(branch_colors)]
            nodes.append(
                {
                    "id": bid,
                    "label": f"{emoji} {heading[:58]}",
                    "parentId": "root",
                    "color": color,
                }
            )
        elif (
            current_branch_id is not None
            and child_count_by_branch.get(current_branch_id, 0) < max_children
        ):
            clean_ln = clean_self_contained_text(ln.lstrip("-*•> ").strip())
            if len(clean_ln) < 12 or clean_ln.lower().startswith("mode :"):
                continue
            short_lbl = clean_ln.split(".")[0][:64].strip()
            if short_lbl:
                c_idx = child_count_by_branch[current_branch_id] + 1
                child_count_by_branch[current_branch_id] = c_idx
                nodes.append(
                    {
                        "id": f"{current_branch_id}-{c_idx}",
                        "label": short_lbl,
                        "parentId": current_branch_id,
                        "color": "#16a34a" if c_idx % 2 == 1 else "#d97706",
                    }
                )

    if len(nodes) == 1:
        nodes.extend(
            [
                {"id": "c1", "label": "📌 Définitions clés", "parentId": "root", "color": "#2563eb"},
                {"id": "c2", "label": "⚙️ Propriétés & Méthodes", "parentId": "root", "color": "#16a34a"},
                {"id": "c3", "label": "💡 Applications", "parentId": "root", "color": "#d97706"},
            ]
        )

    return validate_and_repair_mindmap_payload(
        {"root_id": "root", "nodes": nodes}, fallback_title=theme_title
    )


def _parse_mindmap_json_object(raw_text: str) -> dict[str, Any] | None:
    """Parse le JSON de Mindmap en tolérant fences Markdown, LaTeX, enveloppes alternatives et troncature de fin."""
    parsed = parse_llm_json_object(raw_text, allow_single_element_list=True)
    if parsed:
        if isinstance(parsed.get("nodes"), list) and parsed["nodes"]:
            return parsed
        nested = parsed.get("mindmap") or parsed.get("tree") or parsed.get("graph")
        if isinstance(nested, dict) and isinstance(nested.get("nodes"), list) and nested["nodes"]:
            return nested
        for alt_key in ("items", "branches", "concepts"):
            if isinstance(parsed.get(alt_key), list) and parsed[alt_key]:
                return {"root_id": str(parsed.get("root_id") or "root"), "nodes": parsed[alt_key]}

    as_list = parse_llm_json_list(raw_text, wrapper_keys=("nodes", "items", "branches"))
    if len(as_list) >= 2 and any("label" in n for n in as_list):
        return {"root_id": "root", "nodes": as_list}

    salvaged = salvage_json_object_list(raw_text, array_keys=("nodes", "items"))
    valid_nodes = [n for n in salvaged if isinstance(n.get("label"), str) and n["label"].strip()]
    if len(valid_nodes) >= 2:
        root_m = re.search(r'"root_id"\s*:\s*"([^"]+)"', raw_text or "")
        return {
            "root_id": root_m.group(1).strip() if root_m else "root",
            "nodes": valid_nodes,
        }
    return None


def get_saved_theme_mindmap(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
) -> dict[str, Any] | None:
    """Charge la Mindmap persistée d'un thème (stockée sans migration SQL dans MemoSheet)."""
    row = (
        db.execute(
            select(MemoSheet).where(
                MemoSheet.user_id == user_id,
                MemoSheet.theme_id == theme_id,
                MemoSheet.title == MINDMAP_STORAGE_TITLE,
            )
        )
        .scalars()
        .first()
    )
    if row is None or not row.highlights_json:
        return None
    first = row.highlights_json[0]
    if not isinstance(first, dict):
        return None
    return {
        "theme_id": theme_id,
        "version_id": str(first.get("version_id") or "v-legacy"),
        "density_level": int(first.get("density_level", 3)),
        "model_used": str(first.get("model_used") or ""),
        "root_id": str(first.get("root_id") or "root"),
        "nodes": list(first.get("nodes") or []),
        "updated_at": row.updated_at.isoformat(),
        "versions": summarize_mindmap_versions(row.highlights_json),
    }


def summarize_mindmap_versions(records: list[Any]) -> list[dict[str, Any]]:
    """Résumé des versions conservées (la 1re est la version affichée)."""
    out: list[dict[str, Any]] = []
    for idx, rec in enumerate(records):
        if not isinstance(rec, dict):
            continue
        out.append(
            {
                "version_id": str(
                    rec.get("version_id") or ("v-legacy" if idx == 0 else f"v-legacy-{idx}")
                ),
                "created_at": str(rec.get("created_at") or ""),
                "density_level": int(rec.get("density_level", 3)),
                "node_count": len(rec.get("nodes") or []),
                "is_current": idx == 0,
            }
        )
    return out


def restore_theme_mindmap_version(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    version_id: str,
) -> dict[str, Any] | None:
    """Remet une ancienne version en tête (sans rien perdre) et la renvoie, ou None si introuvable."""
    row = (
        db.execute(
            select(MemoSheet).where(
                MemoSheet.user_id == user_id,
                MemoSheet.theme_id == theme_id,
                MemoSheet.title == MINDMAP_STORAGE_TITLE,
            )
        )
        .scalars()
        .first()
    )
    if row is None or not row.highlights_json:
        return None
    records = [r for r in row.highlights_json if isinstance(r, dict)]
    ids = [v["version_id"] for v in summarize_mindmap_versions(records)]
    if version_id not in ids:
        return None
    pos = ids.index(version_id)
    row.highlights_json = [records[pos], *records[:pos], *records[pos + 1 :]]
    row.updated_at = utc_now()
    db.flush()
    return get_saved_theme_mindmap(db, user_id=user_id, theme_id=theme_id)


def generate_theme_mindmap(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    density_level: int,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
) -> dict[str, Any]:
    """Génère (via Vertex AI ou repli déterministe en mode démo) et persiste une Mindmap."""
    bundle = compile_theme_context_bundle(
        db, user_id=user_id, theme_id=theme_id, settings=settings
    )
    level = sanitize_density_level(density_level)
    coverage = build_theme_coverage_context(
        db, user_id=user_id, theme_id=theme_id, bundle=bundle, max_chars=70_000, target_count=6
    )
    prompt = build_mindmap_prompt(
        theme_title=bundle.theme_title,
        course_mode=bundle.course_mode,
        native_language=bundle.native_language,
        target_language=bundle.target_language,
        density_level=level,
        clean_context=coverage.context_markdown,
    )
    prompt = (
        f"{prompt}\n\n{coverage.coverage_directive}\n"
        "Pour la carte mentale : chaque document ou partie listé doit alimenter au moins un pilier "
        "ou une branche identifiable ; ne concentre jamais l'arbre sur le premier document."
    )

    router = ModelRouter(settings)
    route = router.route(
        task=AiTaskKind.MEMO_AND_STYLED_HTML,
        domain=SubjectDomainHint.GENERAL,
        course_mode=CourseMode(bundle.course_mode),
        difficulty=DifficultyTier.HARD if level >= 4 else DifficultyTier.MEDIUM,
        context_tokens=bundle.total_tokens,
    )
    model_used = route.model_id
    raw_obj: dict[str, Any] | None = None

    if not settings.demo_mode:
        gen = vertex.generate_text(
            GenerationRequest(
                prompt=prompt,
                cached_content_name=bundle.cached_content_name,
                response_mime_type="application/json",
            ),
            route,
        )
        raw_obj = _parse_mindmap_json_object(gen.text)
        model_used = gen.model_id or model_used
        if raw_obj is None:
            fallback_route = router.route(
                task=AiTaskKind.COURSE_SECTION_WRITING,
                domain=SubjectDomainHint.GENERAL,
                course_mode=CourseMode(bundle.course_mode),
                difficulty=DifficultyTier.MEDIUM,
                context_tokens=bundle.total_tokens,
            )
            gen_retry = vertex.generate_text(
                GenerationRequest(
                    prompt=prompt,
                    cached_content_name=bundle.cached_content_name,
                    response_mime_type="application/json",
                ),
                fallback_route,
            )
            raw_obj = _parse_mindmap_json_object(gen_retry.text)
            model_used = gen_retry.model_id or fallback_route.model_id
        if raw_obj is None:
            raise AiProviderError(
                f"Mindmap JSON invalide retournée par Google Vertex AI ({model_used}).",
                provider="vertex_ai",
                operation="generate_theme_mindmap",
            )

    if raw_obj is not None:
        validated = validate_and_repair_mindmap_payload(
            raw_obj,
            fallback_title=bundle.theme_title,
            valid_anchor_codes=set(bundle.anchors_by_code),
        )
    else:
        validated = _build_deterministic_fallback_mindmap(
            theme_title=bundle.theme_title,
            context_md=bundle.context_markdown,
            density_level=level,
        )

    payload_record = {
        "version_id": str(uuid.uuid4()),
        "created_at": utc_now().isoformat(),
        "density_level": level,
        "model_used": model_used,
        "root_id": validated["root_id"],
        "nodes": validated["nodes"],
    }

    existing = (
        db.execute(
            select(MemoSheet).where(
                MemoSheet.user_id == user_id,
                MemoSheet.theme_id == theme_id,
                MemoSheet.title == MINDMAP_STORAGE_TITLE,
            )
        )
        .scalars()
        .first()
    )
    if existing is None:
        existing = MemoSheet(
            user_id=user_id,
            theme_id=theme_id,
            title=MINDMAP_STORAGE_TITLE,
            course_mode=bundle.course_mode,
            content_markdown=f"# Mindmap : {bundle.theme_title}",
            highlights_json=[payload_record],
            bundle_sha256=bundle.bundle_sha256,
        )
        db.add(existing)
    else:
        previous = [r for r in (existing.highlights_json or []) if isinstance(r, dict)]
        existing.highlights_json = [payload_record, *previous[: MINDMAP_MAX_VERSIONS - 1]]
        existing.bundle_sha256 = bundle.bundle_sha256
        existing.updated_at = utc_now()
    db.flush()

    return {
        "theme_id": theme_id,
        "density_level": level,
        "model_used": model_used,
        "root_id": validated["root_id"],
        "nodes": validated["nodes"],
        "updated_at": existing.updated_at.isoformat(),
        "version_id": payload_record["version_id"],
        "versions": summarize_mindmap_versions(existing.highlights_json),
    }
