"""Sprout module : liaison automatique de 2 thèmes par cours (Agent Bibliothécaire).

Garantit qu'à chaque ajout ou import de cours, l'agent choisit et rattache exactement 2 thèmes
distincts (thème principal `Course.theme_id` + thème secondaire via `CourseThemeLink`), en
réutilisant prioritairement les thèmes existants pertinents de l'utilisateur.
"""

from __future__ import annotations

import json
import re
from typing import Sequence

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import (
    AiProviderError,
    AiTaskKind,
    GenerationRequest,
    ModelRouter,
    VertexGenAiAdapter,
)
from app.flashback.config import AppSettings
from app.flashback.coverage_text import sample_text_evenly
from app.flashback.models import Course, CourseMode, CourseThemeLink, Subject, Theme, utc_now

_TOKEN_RE = re.compile(r"[a-zA-ZÀ-ÿ]{4,}")
_FALLBACK_SECONDARY_THEMES: dict[str, tuple[str, ...]] = {
    "Mathématiques": ("Méthodes & Démonstrations", "Applications & Modélisation"),
    "Physique & Ingénierie": ("Lois Fondamentales", "Modélisation & Expérimentation"),
    "Chimie": ("Réactions & Mécanismes", "Analyse & Expérimentation"),
    "Informatique & Algorithmique": ("Architecture & Systèmes", "Complexité & Optimisation"),
    "Biologie & SVT": ("Mécanismes Cellulaires & Physiologie", "Évolution & Écosystèmes"),
    "Histoire-Géographie": ("Enjeux Géopolitiques", "Repères Chronologiques & Sociétés"),
    "Français & Littérature": ("Analyse Stylistique", "Mouvements & Contextes"),
    "Philosophie": ("Éthique & Politique", "Épistémologie & Raison"),
    "Économie, Gestion & SES": ("Politiques Économiques", "Marchés & Organisations"),
    "Droit & Sciences Politiques": ("Jurisprudence & Institutions", "Principes Fondamentaux"),
    "Langues Vivantes": ("Grammaire & Syntaxe", "Culture & Expression"),
}


def _clean_theme_title(raw: str) -> str:
    cleaned = re.sub(r"\s+", " ", raw).strip(" -•:;.,\t\n\r")
    return cleaned[:180]


def _pick_secondary_theme_fallback(
    *,
    title: str,
    ocr_markdown: str,
    subject_name: str,
    primary_theme_title: str,
    existing_theme_titles: Sequence[str],
) -> str:
    """Choisit un 2e thème distinct et pertinent sans appel réseau (démo / secours / sync)."""
    primary_cf = primary_theme_title.casefold()
    course_words = {
        w.casefold()
        for w in _TOKEN_RE.findall(f"{title}\n{sample_text_evenly(ocr_markdown, 4000)}")
        if len(w) >= 4
    }

    # 1. Réutiliser un thème existant partageant du vocabulaire avec le cours
    best_existing: str | None = None
    best_overlap = 0
    for candidate in existing_theme_titles:
        clean_cand = _clean_theme_title(candidate)
        if not clean_cand or clean_cand.casefold() == primary_cf:
            continue
        cand_words = {w.casefold() for w in _TOKEN_RE.findall(clean_cand)}
        overlap = len(course_words & cand_words)
        if overlap > best_overlap:
            best_overlap = overlap
            best_existing = clean_cand

    if best_existing is not None and best_overlap >= 1:
        return best_existing

    # 2. Sinon, piocher un thème complémentaire canonique pour la discipline
    candidates = _FALLBACK_SECONDARY_THEMES.get(
        subject_name,
        ("Synthèse & Concepts Clés", "Méthodes & Applications"),
    )
    for cand in candidates:
        if cand.casefold() != primary_cf:
            return cand
    return "Notions Transversales"


def infer_dual_themes_from_content(
    *,
    title: str,
    ocr_markdown: str,
    course_mode: str,
    target_language: str | None,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
    existing_theme_titles: Sequence[str] = (),
    fixed_primary_theme: str | None = None,
) -> tuple[str, str, list[str]]:
    """Détecte (Matière, Couleur, [Thème1, Thème2]) — toujours exactement 2 thèmes distincts.

    Si `fixed_primary_theme` est fourni (thème choisi manuellement par l'utilisateur), il est
    conservé en position 0 et l'agent choisit un 2e thème complémentaire distinct.
    """
    from app.flashback.librarian import (
        CANONICAL_DISCIPLINE_RULES,
        _infer_subject_fallback_from_text,
        _normalize_canonical_subject,
    )

    subj_name, color_tok, fallback_primary = _infer_subject_fallback_from_text(
        title=title,
        ocr_markdown=ocr_markdown,
        course_mode=course_mode,
        target_language=target_language,
    )
    primary_title = _clean_theme_title(fixed_primary_theme or fallback_primary) or "Nouveau Thème"
    secondary_title = _pick_secondary_theme_fallback(
        title=title,
        ocr_markdown=ocr_markdown,
        subject_name=subj_name,
        primary_theme_title=primary_title,
        existing_theme_titles=existing_theme_titles,
    )

    if not settings.demo_mode:
        router = ModelRouter(settings)
        route = router.route(task=AiTaskKind.TAXONOMY_AND_DRILL)
        allowed_subjects = ", ".join(name for name, _, _ in CANONICAL_DISCIPLINE_RULES)
        existing_list = [
            _clean_theme_title(t) for t in existing_theme_titles if _clean_theme_title(t)
        ][:40]
        existing_hint = (
            f"Thèmes existants de l'élève (réutilise-les en priorité s'ils sont pertinents) : {existing_list}\n"
            if existing_list
            else ""
        )
        fixed_hint = (
            f"Le thème principal est déjà fixé à « {primary_title} » : garde-le en 1er élément "
            "et choisis un 2e thème complémentaire distinct en 2e élément.\n"
            if fixed_primary_theme
            else "Choisis EXACTEMENT 2 thèmes courts (2 à 5 mots), précis et distincts à lier à ce cours.\n"
        )
        prompt = (
            f"Titre du document : {title}\nExtrait OCR :\n{sample_text_evenly(ocr_markdown, 4000)}\n\n"
            f"{existing_hint}{fixed_hint}"
            f"Choisis PRIORITAIREMENT `subject` parmi : [{allowed_subjects}]. "
            "N'utilise 'Culture & Études Générales' qu'en dernier recours.\n"
            'Réponds en JSON strict : {"subject": "...", "color_token": "cobalt|coral|emerald|amber|iris|rose", '
            '"themes": ["Thème 1", "Thème 2"]}.'
        )
        try:
            gen = vertex.generate_text(
                GenerationRequest(prompt=prompt, response_mime_type="application/json"),
                route,
            )
            parsed = json.loads(gen.text)
            if isinstance(parsed, dict):
                if parsed.get("subject"):
                    subj_name, color_tok = _normalize_canonical_subject(
                        str(parsed["subject"]),
                        str(parsed.get("color_token") or color_tok),
                    )
                raw_themes = parsed.get("themes")
                if isinstance(raw_themes, list):
                    cleaned_ai: list[str] = []
                    for item in raw_themes:
                        ct = _clean_theme_title(str(item))
                        if ct and ct.casefold() not in {x.casefold() for x in cleaned_ai}:
                            cleaned_ai.append(ct)
                    if fixed_primary_theme:
                        for cand in cleaned_ai:
                            if cand.casefold() != primary_title.casefold():
                                secondary_title = cand
                                break
                    elif len(cleaned_ai) >= 2:
                        primary_title, secondary_title = cleaned_ai[0], cleaned_ai[1]
                    elif len(cleaned_ai) == 1:
                        primary_title = cleaned_ai[0]
                        secondary_title = _pick_secondary_theme_fallback(
                            title=title,
                            ocr_markdown=ocr_markdown,
                            subject_name=subj_name,
                            primary_theme_title=primary_title,
                            existing_theme_titles=existing_theme_titles,
                        )
        except (AiProviderError, json.JSONDecodeError, ValueError):
            pass

    if secondary_title.casefold() == primary_title.casefold():
        secondary_title = f"{primary_title} — Approfondissement"[:180]

    return (subj_name, color_tok, [primary_title, secondary_title])


def resolve_or_create_subject(
    db: Session,
    *,
    user_id: str,
    name: str,
    color_token: str,
) -> Subject:
    clean_name = name.strip()[:140] or "Culture & Études Générales"
    existing = (
        db.execute(
            select(Subject).where(
                Subject.user_id == user_id,
                Subject.name == clean_name,
                Subject.deleted_at.is_(None),
            )
        )
        .scalars()
        .first()
    )
    if existing is not None:
        return existing
    subj = Subject(
        user_id=user_id,
        name=clean_name,
        color_token=color_token,
        is_locked_by_user=False,
    )
    db.add(subj)
    db.flush()
    return subj


def resolve_or_create_theme(
    db: Session,
    *,
    user_id: str,
    subject_id: str,
    title: str,
    course_mode: str,
    native_language: str,
    target_language: str | None,
) -> Theme:
    """Réutilise un thème actif portant ce titre DANS la matière cible, ou le crée."""
    clean_title = _clean_theme_title(title) or "Nouveau Thème"
    in_subject = (
        db.execute(
            select(Theme).where(
                Theme.user_id == user_id,
                Theme.subject_id == subject_id,
                Theme.title == clean_title,
                Theme.deleted_at.is_(None),
            )
        )
        .scalars()
        .first()
    )
    if in_subject is not None:
        return in_subject

    new_theme = Theme(
        user_id=user_id,
        subject_id=subject_id,
        title=clean_title,
        course_mode=course_mode,
        native_language=native_language,
        target_language=target_language,
        is_locked_by_user=False,
    )
    db.add(new_theme)
    db.flush()
    return new_theme


def attach_course_to_themes(
    db: Session,
    *,
    user_id: str,
    course: Course,
    primary_theme_id: str,
    secondary_theme_ids: Sequence[str],
) -> list[str]:
    """Enregistre de manière idempotente les liens N–N `course_theme_links` et invalide les caches."""
    ordered_ids: list[str] = [primary_theme_id]
    for tid in secondary_theme_ids:
        if tid and tid not in ordered_ids:
            ordered_ids.append(tid)

    existing_links = (
        db.execute(
            select(CourseThemeLink).where(
                CourseThemeLink.course_id == course.id,
                CourseThemeLink.user_id == user_id,
            )
        )
        .scalars()
        .all()
    )
    by_theme_id = {lnk.theme_id: lnk for lnk in existing_links}

    for idx, tid in enumerate(ordered_ids):
        is_prim = idx == 0
        existing = by_theme_id.get(tid)
        if existing is None:
            db.add(
                CourseThemeLink(
                    user_id=user_id,
                    course_id=course.id,
                    theme_id=tid,
                    is_primary=is_prim,
                )
            )
        elif existing.is_primary != is_prim:
            existing.is_primary = is_prim

    # Invalider le bundle_sha256 de tous les thèmes concernés
    themes = (
        db.execute(
            select(Theme).where(
                Theme.id.in_(ordered_ids),
                Theme.user_id == user_id,
            )
        )
        .scalars()
        .all()
    )
    now = utc_now()
    for th in themes:
        th.bundle_sha256 = None
        th.updated_at = now

    db.flush()
    return ordered_ids


def ensure_course_dual_themes_local(
    db: Session,
    *,
    user_id: str,
    course: Course,
) -> list[str]:
    """Garantit en pur local (sans appel réseau) qu'un cours créé via Sync possède 2 thèmes liés."""
    existing_links = (
        db.execute(
            select(CourseThemeLink)
            .where(
                CourseThemeLink.course_id == course.id,
                CourseThemeLink.user_id == user_id,
            )
            .order_by(CourseThemeLink.is_primary.desc(), CourseThemeLink.created_at.asc())
        )
        .scalars()
        .all()
    )
    existing_ids = [lnk.theme_id for lnk in existing_links]
    if course.theme_id in existing_ids and len(existing_ids) >= 2:
        return existing_ids

    primary_theme = db.execute(
        select(Theme).where(Theme.id == course.theme_id, Theme.user_id == user_id)
    ).scalar_one_or_none()
    if primary_theme is None:
        return attach_course_to_themes(
            db,
            user_id=user_id,
            course=course,
            primary_theme_id=course.theme_id,
            secondary_theme_ids=[],
        )

    other_themes = (
        db.execute(
            select(Theme).where(
                Theme.user_id == user_id,
                Theme.subject_id == primary_theme.subject_id,
                Theme.id != primary_theme.id,
                Theme.deleted_at.is_(None),
            )
        )
        .scalars()
        .all()
    )
    if not other_themes:
        return attach_course_to_themes(
            db,
            user_id=user_id,
            course=course,
            primary_theme_id=primary_theme.id,
            secondary_theme_ids=[],
        )

    # Réutilise un thème secondaire UNIQUEMENT dans la même matière et avec >= 2 mots métier partagés
    stop_words = {
        "dans", "avec", "pour", "sans", "sous", "entre", "vers", "chez", "plus", "moins",
        "tres", "tout", "tous", "toute", "toutes", "cette", "ceux", "celui", "celle",
        "leur", "leurs", "notre", "votre", "cours", "chapitre", "partie", "introduction",
        "synthese", "preparation", "methode", "base", "bases", "etude", "analyse",
        "notion", "notions", "concept", "concepts", "general", "generale", "generaux",
    }
    primary_cf = primary_theme.title.casefold()
    course_words = {
        w.casefold()
        for w in _TOKEN_RE.findall(f"{course.title}\n{sample_text_evenly(course.ocr_markdown, 4000)}")
        if len(w) >= 4 and w.casefold() not in stop_words
    }
    best_theme: Theme | None = None
    best_overlap = 0
    for cand in other_themes:
        if cand.title.casefold() == primary_cf:
            continue
        cand_words = {
            w.casefold()
            for w in _TOKEN_RE.findall(cand.title)
            if len(w) >= 4 and w.casefold() not in stop_words
        }
        overlap = len(course_words & cand_words)
        if overlap >= 2 and overlap > best_overlap:
            best_overlap = overlap
            best_theme = cand

    return attach_course_to_themes(
        db,
        user_id=user_id,
        course=course,
        primary_theme_id=primary_theme.id,
        secondary_theme_ids=[best_theme.id] if best_theme is not None else [],
    )
