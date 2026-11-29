"""Recherche hybride transversale multi-cours (« réviser tout ce qui touche à la crise de 29 ») (T3)."""

from __future__ import annotations

import re
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from .courses_router_ai import call_course_llm, extract_json_object
from .courses_store import compile_course_full_markdown
from .models import Course, CourseDocument


def _normalize(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").lower()).strip()


def _extract_snippets(full_text: str, terms: list[str], max_snippets: int = 3) -> list[str]:
    if not full_text or not terms:
        return []
    snippets: list[str] = []
    lower = full_text.lower()
    for term in terms:
        if len(term) < 2:
            continue
        start = 0
        while len(snippets) < max_snippets:
            idx = lower.find(term, start)
            if idx == -1:
                break
            lo = max(0, idx - 90)
            hi = min(len(full_text), idx + len(term) + 140)
            frag = full_text[lo:hi].replace("\n", " ").strip()
            if frag and frag not in snippets:
                snippets.append(f"…{frag}…")
            start = idx + len(term)
            if len(snippets) >= max_snippets:
                break
    return snippets[:max_snippets]


async def search_courses_hybrid(
    db: Session,
    settings: Any,
    *,
    user_id: str,
    query: str,
    theme: str = "",
    class_level: str = "",
    limit: int = 20,
) -> dict[str, Any]:
    """Recherche plein texte + sémantique IA sur tous les cours, textes OCR et commentaires."""
    q = (query or "").strip()
    stmt = select(Course).where(Course.user_id == user_id, Course.is_deleted.is_(False))
    if theme and theme != "Tous":
        stmt = stmt.where(Course.theme == theme)
    if class_level:
        stmt = stmt.where(Course.class_level.ilike(f"%{class_level}%"))
    courses = db.scalars(stmt.order_by(Course.created_at.desc())).all()
    if not courses:
        return {"query": q, "results": [], "semantic_used": False}

    # Charger tous les documents non supprimés de l'utilisateur en 1 requête
    docs_by_course: dict[str, list[CourseDocument]] = {}
    all_docs = db.scalars(
        select(CourseDocument).where(CourseDocument.user_id == user_id, CourseDocument.is_deleted.is_(False))
    ).all()
    for d in all_docs:
        docs_by_course.setdefault(d.course_id, []).append(d)

    raw_terms = [t for t in re.findall(r"[a-zA-Z0-9À-ÿ]+", q.lower()) if len(t) >= 2]
    scored: list[dict[str, Any]] = []
    catalog_for_llm: list[str] = []

    for c in courses:
        docs = docs_by_course.get(c.id, [])
        full_md = compile_course_full_markdown(c, docs)
        norm_title = _normalize(c.title)
        norm_full = _normalize(full_md)

        lexical_score = 0.0
        if q and q.lower() in norm_title:
            lexical_score += 50.0
        if q and q.lower() in norm_full:
            lexical_score += 30.0
        for term in raw_terms:
            if term in norm_title:
                lexical_score += 15.0
            hits = norm_full.count(term)
            if hits:
                lexical_score += min(20.0, hits * 3.0)

        snippets = _extract_snippets(full_md, [q.lower()] + raw_terms if q else [])
        scored.append(
            {
                "course_id": c.id,
                "title": c.title,
                "theme": c.theme,
                "class_level": c.class_level or "",
                "created_at": c.created_at.isoformat() if c.created_at else "",
                "docs_count": len(docs),
                "score": lexical_score,
                "snippets": snippets or [full_md[:200].replace("\n", " ")],
                "reason": "Correspondance directe" if lexical_score > 0 else "",
            }
        )
        catalog_for_llm.append(f"- ID={c.id} | Titre={c.title} | Thème={c.theme} | Extrait={full_md[:320].replace(chr(10), ' ')}")

    semantic_used = False
    if q and len(courses) >= 1:
        sys_p = (
            "Tu es un moteur de recherche sémantique pour une bibliothèque de cours. "
            "Identifie TOUS les cours qui ont un rapport direct ou indirect avec la requête de révision de l'utilisateur "
            "(ex: pour 'crise de 29', inclure Krach de Wall Street, New Deal, Keynes, Grande Dépression, montée des totalitarismes). "
            'Réponds UNIQUEMENT en JSON strict : {"matches": [{"course_id": "...", "relevance": 0-100, "reason": "Pourquoi ce cours est pertinent"}]}.'
        )
        usr_p = f"Requête de révision : {q}\n\nCatalogue des cours :\n" + "\n".join(catalog_for_llm[:40])
        llm_res = await call_course_llm(
            settings,
            system_prompt=sys_p,
            user_prompt=usr_p,
            title=q,
            activity="search_rank",
            temperature=0.0,
            max_tokens=1000,
            timeout_seconds=18.0,
        )
        if not llm_res.get("offline_fallback") and llm_res.get("content"):
            semantic_used = True
            data = extract_json_object(llm_res["content"])
            sem_map = {str(m.get("course_id")): m for m in (data.get("matches") or []) if m.get("course_id")}
            for item in scored:
                m = sem_map.get(item["course_id"])
                if m:
                    rel = float(m.get("relevance") or 0)
                    item["score"] = max(item["score"], rel) + (rel * 0.5)
                    if m.get("reason"):
                        item["reason"] = str(m["reason"])[:180]

    filtered = [s for s in scored if (not q) or s["score"] > 0]
    filtered.sort(key=lambda x: x["score"], reverse=True)
    return {
        "query": q,
        "results": filtered[: max(1, min(limit, 50))],
        "semantic_used": semantic_used,
    }


def build_cross_course_context(
    db: Session,
    *,
    user_id: str,
    course_ids: list[str],
    query: str = "",
) -> dict[str, Any]:
    """Assemble plusieurs cours sélectionnés en un corpus unifié pour une session de révision transversale."""
    ids = [cid for cid in course_ids if cid]
    if not ids:
        return {"title": query or "Révision transversale", "theme": "Autre", "markdown": "", "course_count": 0}

    courses = db.scalars(
        select(Course).where(Course.user_id == user_id, Course.id.in_(ids), Course.is_deleted.is_(False))
    ).all()
    if not courses:
        return {"title": query or "Révision transversale", "theme": "Autre", "markdown": "", "course_count": 0}

    parts: list[str] = []
    themes: list[str] = []
    for c in courses:
        docs = db.scalars(
            select(CourseDocument).where(
                CourseDocument.course_id == c.id,
                CourseDocument.user_id == user_id,
                CourseDocument.is_deleted.is_(False),
            )
        ).all()
        themes.append(c.theme)
        parts.append(compile_course_full_markdown(c, docs))

    primary_theme = max(set(themes), key=themes.count) if themes else "Autre"
    title = f"Révision transversale : {query}" if query else f"Révision multi-cours ({len(courses)} cours)"
    return {
        "title": title,
        "theme": primary_theme,
        "markdown": "\n\n---\n\n".join(parts)[:45000],
        "course_count": len(courses),
        "course_titles": [c.title for c in courses],
    }
