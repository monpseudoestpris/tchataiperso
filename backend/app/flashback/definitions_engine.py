"""Moteur Sprout « Définitions à connaître » (rappel actif par révélation au clic) pour Studio Cours."""

from __future__ import annotations

import re
import unicodedata
from typing import Any
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import (
    AiTaskKind,
    GenerationRequest,
    ModelRouter,
    SubjectDomainHint,
    VertexGenAiAdapter,
)
from app.flashback.ai.clair_adapter import strip_thinking_tags
from app.flashback.ai.json_utils import parse_llm_json_object
from app.flashback.config import AppSettings
from app.flashback.context_bundle import compile_theme_context_bundle
from app.flashback.models import CourseMode, FbTheme, utc_now
from app.flashback.workshop_text_hygiene import strip_llm_reasoning_leaks
from app.offline_mode import assert_online_provider

_MAX_DEFINITIONS = 24
_BOLD_DEF_LINE_RE = re.compile(
    r"^(?:[-*]\s+|>\s*)?\*\*([^*]{2,90})\*\*\s*[:–—-]\s*(.{12,500})$"
)


def _clean(raw: Any, max_len: int = 800) -> str:
    txt = strip_llm_reasoning_leaks(strip_thinking_tags(str(raw or "").strip()))
    return txt[:max_len]


def _norm_key(term: str) -> str:
    nfd = unicodedata.normalize("NFD", term.lower().strip())
    return "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn")


def _ensure_user_theme(db: Session, *, user_id: str, theme_id: str) -> FbTheme:
    theme = db.execute(
        select(FbTheme).where(
            FbTheme.id == theme_id,
            FbTheme.user_id == user_id,
            FbTheme.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if theme is None:
        raise LookupError("Thème introuvable.")
    return theme


def _normalize_items(raw_items: Any) -> list[dict[str, Any]]:
    if not isinstance(raw_items, list):
        return []
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for entry in raw_items:
        if not isinstance(entry, dict):
            continue
        term = _clean(entry.get("term") or entry.get("word") or entry.get("mot"), 140)
        definition = _clean(entry.get("definition") or entry.get("def") or entry.get("explication"), 700)
        if not term or not definition:
            continue
        key = _norm_key(term)
        if not key or key in seen:
            continue
        seen.add(key)
        item_id = str(entry.get("id") or "").strip() or f"def-{uuid4().hex[:10]}"
        out.append(
            {
                "id": item_id[:48],
                "term": term,
                "definition": definition,
                "is_custom": bool(entry.get("is_custom", False)),
            }
        )
        if len(out) >= _MAX_DEFINITIONS:
            break
    return out


def _normalize_store(raw: Any, *, theme_title: str) -> dict[str, Any]:
    data = raw if isinstance(raw, dict) else {}
    return {
        "theme_title": theme_title,
        "items": _normalize_items(data.get("items")),
        "updated_at": str(data.get("updated_at") or utc_now().isoformat()),
    }


def _extract_local_definitions(course_text: str, *, theme_title: str) -> list[dict[str, Any]]:
    """Extraction déterministe locale (mode démo ou repli) depuis les lignes `**Terme** : définition`."""
    found: list[dict[str, Any]] = []
    for raw_line in (course_text or "").splitlines():
        line = raw_line.strip()
        m = _BOLD_DEF_LINE_RE.match(line)
        if not m:
            continue
        term = m.group(1).strip().rstrip(":")
        definition = m.group(2).strip()
        if term.lower() in {"définition", "definition", "exemple", "attention", "à retenir", "règle", "propriété"}:
            continue
        found.append({"id": f"def-{uuid4().hex[:10]}", "term": term, "definition": definition, "is_custom": False})
        if len(found) >= 12:
            break

    if found:
        return _normalize_items(found)

    return _normalize_items(
        [
            {
                "term": f"Notion clé — {theme_title}",
                "definition": f"Concept fondamental introduit dans le chapitre « {theme_title} » et mobilisé dans les exercices d'application.",
            },
            {
                "term": "Condition d'application",
                "definition": f"Hypothèse indispensable à vérifier avant d'utiliser une propriété ou une formule de « {theme_title} ».",
            },
            {
                "term": "Grandeur / Mécanisme caractéristique",
                "definition": f"Élément central permettant de décrire et prévoir le comportement étudié dans « {theme_title} ».",
            },
        ]
    )


def get_theme_definitions(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
) -> dict[str, Any]:
    """Retourne les définitions persistées du thème (100 % compatible hors-ligne)."""
    theme = _ensure_user_theme(db, user_id=user_id, theme_id=theme_id)
    cached = theme.definitions_json if isinstance(theme.definitions_json, dict) else None
    if not cached:
        return {"data": None}
    return {"data": _normalize_store(cached, theme_title=theme.title)}


def generate_theme_definitions(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
    force: bool = False,
) -> dict[str, Any]:
    """Extrait les définitions essentielles du cours via IA et les persiste dans `fb_themes.definitions_json`."""
    assert_online_provider(settings, feature="La zone « Définitions à connaître »")
    theme = _ensure_user_theme(db, user_id=user_id, theme_id=theme_id)
    existing = _normalize_store(theme.definitions_json, theme_title=theme.title) if isinstance(theme.definitions_json, dict) else None

    if existing and existing["items"] and not force:
        return {"data": existing}

    custom_items = [item for item in (existing["items"] if existing else []) if item.get("is_custom")]
    bundle = compile_theme_context_bundle(db, user_id=user_id, theme_id=theme_id, settings=settings, focus_query="")
    course_excerpt = (bundle.context_markdown or "")[:36_000]

    ai_items: list[dict[str, Any]] = []
    if settings.demo_mode:
        ai_items = _extract_local_definitions(course_excerpt, theme_title=theme.title)
    else:
        lang_hint = theme.native_language or "fr"
        system_prompt = (
            "Tu es un professeur exigeant et clair. À partir du cours fourni, extrais les DÉFINITIONS À CONNAÎTRE "
            "par cœur (mots-clés, concepts, lois, notions, vocabulaire technique ou formules définies).\n"
            f"Langue : {lang_hint}.\n"
            "Règles strictes :\n"
            "1. Extrais entre 6 et 16 définitions réellement présentes dans le cours (jamais inventées).\n"
            "2. `term` : le mot ou la notion exacte (court, 1 à 6 mots, sans deux-points en fin).\n"
            "3. `definition` : définition précise, claire et autosuffisante (1 à 2 phrases max, LaTeX `$...$` autorisé pour les formules).\n"
            "4. Aucun doublon, aucun méta-commentaire. Réponds UNIQUEMENT en JSON strict :\n"
            '{"items": [{"term": "string", "definition": "string"}]}'
        )
        user_prompt = (
            f"Thème : {theme.title}\n\n"
            f"Contenu du cours :\n{course_excerpt or '(cours vide)'}"
        )
        router = ModelRouter(settings)
        course_mode = CourseMode(theme.course_mode) if theme.course_mode in {m.value for m in CourseMode} else CourseMode.STANDARD
        route = router.route(
            task=AiTaskKind.MEMO_AND_STYLED_HTML,
            domain=SubjectDomainHint.GENERAL,
            course_mode=course_mode,
            context_tokens=max(400, len(user_prompt) // 4),
        )
        res = vertex.generate_text(
            GenerationRequest(
                system_instruction=system_prompt,
                prompt=user_prompt,
                response_mime_type="application/json",
            ),
            route,
        )
        raw_text = (res.text or "").strip()
        if raw_text and not raw_text.startswith("[DEMO:"):
            parsed = parse_llm_json_object(raw_text)
            if isinstance(parsed, dict):
                ai_items = _normalize_items(parsed.get("items"))
        if not ai_items:
            ai_items = _extract_local_definitions(course_excerpt, theme_title=theme.title)

    merged = _normalize_items([*custom_items, *ai_items])
    payload = {
        "theme_title": theme.title,
        "items": merged,
        "updated_at": utc_now().isoformat(),
    }
    theme.definitions_json = payload
    theme.updated_at = utc_now()
    db.commit()
    return {"data": payload}


def add_custom_theme_definition(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    term: str,
    definition: str,
) -> dict[str, Any]:
    """Ajoute manuellement une définition personnalisée (100 % hors-ligne)."""
    theme = _ensure_user_theme(db, user_id=user_id, theme_id=theme_id)
    clean_term = _clean(term, 140)
    clean_def = _clean(definition, 700)
    if not clean_term or not clean_def:
        raise ValueError("Le mot et sa définition sont obligatoires.")

    existing = (
        _normalize_store(theme.definitions_json, theme_title=theme.title)
        if isinstance(theme.definitions_json, dict)
        else {"theme_title": theme.title, "items": [], "updated_at": utc_now().isoformat()}
    )
    new_item = {
        "id": f"def-{uuid4().hex[:10]}",
        "term": clean_term,
        "definition": clean_def,
        "is_custom": True,
    }
    # Remplace une éventuelle entrée existante du même mot, sinon ajoute en tête
    target_key = _norm_key(clean_term)
    filtered = [it for it in existing["items"] if _norm_key(str(it.get("term", ""))) != target_key]
    payload = {
        "theme_title": theme.title,
        "items": _normalize_items([new_item, *filtered]),
        "updated_at": utc_now().isoformat(),
    }
    theme.definitions_json = payload
    theme.updated_at = utc_now()
    db.commit()
    return {"data": payload, "item": new_item}


def delete_theme_definition(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    item_id: str,
) -> dict[str, Any]:
    """Supprime une définition du thème (100 % hors-ligne)."""
    theme = _ensure_user_theme(db, user_id=user_id, theme_id=theme_id)
    existing = (
        _normalize_store(theme.definitions_json, theme_title=theme.title)
        if isinstance(theme.definitions_json, dict)
        else None
    )
    if not existing:
        raise LookupError("Définition introuvable.")
    remaining = [it for it in existing["items"] if it.get("id") != item_id]
    if len(remaining) == len(existing["items"]):
        raise LookupError("Définition introuvable.")
    payload = {
        "theme_title": theme.title,
        "items": remaining,
        "updated_at": utc_now().isoformat(),
    }
    theme.definitions_json = payload
    theme.updated_at = utc_now()
    db.commit()
    return {"data": payload}
