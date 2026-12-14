from __future__ import annotations

import hashlib
import math
import re
from dataclasses import dataclass
from datetime import timezone
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.flashback.coverage_text import pick_evenly
from app.flashback.course_digest import resolve_effective_course_markdown
from app.flashback.ai import ModelRouter, VertexGenAiAdapter
from app.flashback.ai.contracts import AiTaskKind
from app.flashback.config import AppSettings
from app.flashback.models import (
    AnchorLocatorKind,
    CitationAnchor,
    Course,
    CourseThemeLink,
    Theme,
    utc_now,
)
from app.flashback.models_learning import MemoSheet
from app.flashback.zero_loss import estimate_token_count

_CITATION_BRACKET_RE = re.compile(r"\[([A-Z0-9]{2,14}-[A-Z0-9_]{2,14})\]")
_WORD_TOKEN_RE = re.compile(r"\w+", re.UNICODE)


@dataclass(frozen=True)
class AnchorRecord:
    id: str
    anchor_code: str
    locator_kind: str
    course_id: str | None
    source_id: str | None
    page_number: int | None
    timestamp_seconds: int | None
    verbatim_excerpt: str
    figure_storage_path: str | None
    course_title: str = ""


@dataclass(frozen=True)
class CompiledThemeBundle:
    theme_id: str
    theme_title: str
    course_mode: str
    native_language: str
    target_language: str | None
    level_used: int
    total_tokens: int
    bundle_sha256: str
    context_markdown: str
    anchors_by_code: dict[str, AnchorRecord]
    cached_content_name: str | None = None


@dataclass(frozen=True)
class VerifiedGroundedResponse:
    cleaned_markdown: str
    verified_anchors: list[dict[str, Any]]
    stripped_invalid_codes: list[str]
    is_absent_from_course: bool
    includes_off_course_supplement: bool


def ensure_course_block_anchors(db: Session, *, course: Course) -> list[CitationAnchor]:
    """Garantit que même un cours rédigé manuellement possède des CitationAnchor vérifiables."""
    existing = (
        db.execute(
            select(CitationAnchor).where(
                CitationAnchor.course_id == course.id,
                CitationAnchor.user_id == course.user_id,
            )
        )
        .scalars()
        .all()
    )
    has_text_anchors = any(
        a.locator_kind != AnchorLocatorKind.FIGURE.value for a in existing
    )
    if has_text_anchors:
        return list(existing)

    short_c = course.id.split("-", 1)[0].upper()[:8]
    paragraphs = [p.strip() for p in course.ocr_markdown.split("\n\n") if p.strip()]
    if not paragraphs:
        paragraphs = [course.title]

    created: list[CitationAnchor] = []
    step = 4
    for idx in range(0, len(paragraphs), step):
        block_num = (idx // step) + 1
        code = f"C{short_c}-B{block_num:02d}"
        excerpt = "\n\n".join(paragraphs[idx : idx + step])[:3500]
        anc = CitationAnchor(
            user_id=course.user_id,
            theme_id=course.theme_id,
            course_id=course.id,
            source_id=course.source_id,
            anchor_code=code,
            locator_kind=AnchorLocatorKind.COURSE_BLOCK.value,
            verbatim_excerpt=excerpt,
        )
        db.add(anc)
        created.append(anc)
    db.flush()
    return list(existing) + created


def _cosine_similarity(vec_a: list[float], vec_b: list[float]) -> float:
    if not vec_a or not vec_b or len(vec_a) != len(vec_b):
        return 0.0
    dot = sum(a * b for a, b in zip(vec_a, vec_b))
    norm_a = math.sqrt(sum(a * a for a in vec_a))
    norm_b = math.sqrt(sum(b * b for b in vec_b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (norm_a * norm_b)


def select_coverage_anchors(
    *,
    query: str,
    anchors: list[CitationAnchor],
    top_k: int,
    has_focus: bool,
) -> list[CitationAnchor]:
    """Sélection d'ancres couvrant TOUT le thème : quota par cours, réparti du début à la fin de chacun.

    Sans requête ciblée, la pertinence lexicale avec le titre du thème favorisait l'introduction
    du premier cours. Avec une requête, la moitié du budget reste à la pertinence, l'autre moitié
    garantit la couverture.
    """
    text_anchors = [a for a in anchors if a.locator_kind != AnchorLocatorKind.FIGURE.value] or list(anchors)
    if len(text_anchors) <= top_k:
        return text_anchors
    relevant: list[CitationAnchor] = []
    if has_focus:
        relevant = hybrid_rrf_rank_anchors(query=query, anchors=text_anchors, top_k=top_k // 2)
    budget = top_k - len(relevant)
    taken = {a.id for a in relevant}
    by_course: dict[str, list[CitationAnchor]] = {}
    for anc in text_anchors:
        if anc.id not in taken:
            by_course.setdefault(anc.course_id or "", []).append(anc)
    total = sum(len(v) for v in by_course.values()) or 1
    spread: list[CitationAnchor] = []
    for course_anchors in by_course.values():
        quota = max(1, round(budget * len(course_anchors) / total))
        spread.extend(pick_evenly(course_anchors, quota))
    order = {a.id: i for i, a in enumerate(text_anchors)}
    picked = relevant + spread[: max(0, budget)]
    return sorted(picked, key=lambda a: order.get(a.id, 0))


def hybrid_rrf_rank_anchors(
    *,
    query: str,
    anchors: list[CitationAnchor],
    query_embedding: list[float] | None = None,
    top_k: int = 24,
) -> list[CitationAnchor]:
    """Fusion de rangs réciproques (RRF) combinant score lexical multilingue et cosinus vectoriel."""
    if not anchors:
        return []
    q_tokens = {tok.casefold() for tok in _WORD_TOKEN_RE.findall(query) if len(tok) >= 2}

    lexical_scored: list[tuple[float, int, CitationAnchor]] = []
    for idx, anc in enumerate(anchors):
        doc_tokens = {tok.casefold() for tok in _WORD_TOKEN_RE.findall(anc.verbatim_excerpt)}
        overlap = len(q_tokens & doc_tokens)
        exact_sub = (
            2.0
            if (query.strip() and query.strip().casefold() in anc.verbatim_excerpt.casefold())
            else 0.0
        )
        lexical_scored.append((overlap + exact_sub, idx, anc))
    lexical_scored.sort(key=lambda t: t[0], reverse=True)

    rrf_scores: dict[str, float] = {anc.id: 0.0 for anc in anchors}
    for rank, (_score, _idx, anc) in enumerate(lexical_scored, start=1):
        rrf_scores[anc.id] += 1.0 / (60.0 + rank)

    if query_embedding is not None:
        vec_scored: list[tuple[float, CitationAnchor]] = []
        for anc in anchors:
            sim = _cosine_similarity(query_embedding, anc.embedding) if anc.embedding else -1.0
            vec_scored.append((sim, anc))
        vec_scored.sort(key=lambda t: t[0], reverse=True)
        for rank, (_sim, anc) in enumerate(vec_scored, start=1):
            rrf_scores[anc.id] += 1.0 / (60.0 + rank)

    by_id = {anc.id: anc for anc in anchors}
    ranked_ids = sorted(list(rrf_scores), key=lambda aid: rrf_scores[aid], reverse=True)
    return [by_id[aid] for aid in ranked_ids[:top_k]]


def compile_theme_context_bundle(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    settings: AppSettings,
    focus_query: str = "",
) -> CompiledThemeBundle:
    """Assemble le cours intégral du thème jusqu'à 800k tokens (ADR 0002), ou repli hybride > 800k."""
    theme = db.execute(
        select(Theme).where(
            Theme.id == theme_id,
            Theme.user_id == user_id,
            Theme.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if theme is None:
        raise ValueError("Thème introuvable ou non autorisé.")

    linked_course_ids = select(CourseThemeLink.course_id).where(
        CourseThemeLink.theme_id == theme_id,
        CourseThemeLink.user_id == user_id,
    )
    courses = (
        db.execute(
            select(Course)
            .where(
                Course.user_id == user_id,
                Course.deleted_at.is_(None),
                or_(
                    Course.theme_id == theme_id,
                    Course.id.in_(linked_course_ids),
                ),
            )
            .order_by(Course.created_at.asc())
        )
        .scalars()
        .all()
    )

    all_anchors: list[CitationAnchor] = []
    for c in courses:
        all_anchors.extend(ensure_course_block_anchors(db, course=c))

    course_titles_by_id = {c.id: c.title for c in courses}
    anchors_by_code: dict[str, AnchorRecord] = {
        a.anchor_code: AnchorRecord(
            id=a.id,
            anchor_code=a.anchor_code,
            locator_kind=a.locator_kind,
            course_id=a.course_id,
            source_id=a.source_id,
            page_number=a.page_number,
            timestamp_seconds=a.timestamp_seconds,
            verbatim_excerpt=a.verbatim_excerpt,
            figure_storage_path=a.figure_storage_path,
            course_title=course_titles_by_id.get(a.course_id or "", ""),
        )
        for a in all_anchors
    }

    resolved_contents: list[tuple[Course, str, int]] = []
    for c in courses:
        eff_md, uses_digest = resolve_effective_course_markdown(c)
        eff_tokens = (
            max(1, c.ai_digest_tokens or estimate_token_count(eff_md))
            if uses_digest
            else max(1, c.token_estimate or estimate_token_count(eff_md))
        )
        resolved_contents.append((c, eff_md, eff_tokens))

    total_tokens = sum(tok for _, _, tok in resolved_contents)
    anchor_manifest_lines = [
        f"- [{code}] ({rec.locator_kind}"
        + (f", p.{rec.page_number}" if rec.page_number else "")
        + (f", t={rec.timestamp_seconds}s" if rec.timestamp_seconds is not None else "")
        + ")"
        for code, rec in sorted(anchors_by_code.items())
    ]
    manifest_header = (
        f"# DOSSIER INTÉGRAL DU THÈME : {theme.title}\n"
        f"Mode : {theme.course_mode} | Langue élève : {theme.native_language}"
        + (f" | Langue apprise : {theme.target_language}\n" if theme.target_language else "\n")
        + "## Registre des Ancres de Citation Autorisées\n"
        + ("\n".join(pick_evenly(anchor_manifest_lines, 500)) or "(Aucun cours dans ce thème)")
    )

    if total_tokens <= settings.direct_context_max_tokens:
        level_used = 1
        course_blocks: list[str] = []
        for c, eff_md, _tok in resolved_contents:
            course_anchors = [a for a in all_anchors if a.course_id == c.id]
            anc_summary = ", ".join(f"[{a.anchor_code}]" for a in pick_evenly(course_anchors, 40))
            course_blocks.append(
                f'<course title="{c.title}" anchors="{anc_summary}">\n'
                f"{eff_md}\n"
                "</course>"
            )
        full_context = manifest_header + "\n\n" + "\n\n".join(course_blocks)
    else:
        level_used = 2
        memos = (
            db.execute(
                select(MemoSheet).where(
                    MemoSheet.theme_id == theme_id,
                    MemoSheet.user_id == user_id,
                    MemoSheet.title != "__mindmap__",
                )
            )
            .scalars()
            .all()
        )
        outline_lines = [f"- Cours « {c.title} » (~{c.token_estimate} jetons)" for c in courses]
        memo_blocks = [f"### Fiche Mémo : {m.title}\n{m.content_markdown}" for m in memos]
        selected_anchors = select_coverage_anchors(
            query=focus_query or theme.title,
            anchors=all_anchors,
            top_k=30,
            has_focus=bool(focus_query and focus_query.strip()),
        )
        section_blocks = [
            f"### Section Vérifiée [{a.anchor_code}]\n{a.verbatim_excerpt}"
            for a in selected_anchors
        ]
        full_context = "\n\n".join(
            [
                manifest_header,
                "## Plan Complet de Tous les Cours du Thème\n" + "\n".join(outline_lines),
                *memo_blocks,
                "## Sections Intégrales Pertinentes\n" + "\n\n".join(section_blocks),
            ]
        )

    bundle_sha = hashlib.sha256(full_context.encode("utf-8")).hexdigest()
    now = utc_now()
    cached_name: str | None = None
    if (
        theme.bundle_sha256 == bundle_sha
        and theme.vertex_cache_name
        and theme.vertex_cache_expires_at is not None
    ):
        exp = (
            theme.vertex_cache_expires_at.replace(tzinfo=timezone.utc)
            if theme.vertex_cache_expires_at.tzinfo is None
            else theme.vertex_cache_expires_at
        )
        if exp > now:
            cached_name = theme.vertex_cache_name
            from app.flashback.ai.clair_adapter import seed_bundle_memory_cache

            seed_bundle_memory_cache(
                cached_name,
                bundle_markdown=full_context,
                expires_at=exp,
            )

    return CompiledThemeBundle(
        theme_id=theme.id,
        theme_title=theme.title,
        course_mode=theme.course_mode,
        native_language=theme.native_language,
        target_language=theme.target_language,
        level_used=level_used,
        total_tokens=total_tokens,
        bundle_sha256=bundle_sha,
        context_markdown=full_context,
        anchors_by_code=anchors_by_code,
        cached_content_name=cached_name,
    )


def warm_theme_context_cache(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
) -> dict[str, Any]:
    """Pré-chauffe proactivement (Warm-on-Open) le Context Cache Vertex AI dès l'ouverture du thème."""
    bundle = compile_theme_context_bundle(
        db,
        user_id=user_id,
        theme_id=theme_id,
        settings=settings,
    )
    theme = db.get(Theme, theme_id)
    if theme is None:
        raise ValueError("Thème introuvable.")

    if bundle.cached_content_name:
        return {
            "theme_id": theme_id,
            "cache_mode": "explicit_vertex_cache_hit",
            "cached_content_name": bundle.cached_content_name,
            "total_tokens": bundle.total_tokens,
            "level_used": bundle.level_used,
        }

    if bundle.level_used == 1 and bundle.total_tokens >= settings.explicit_cache_min_tokens:
        router = ModelRouter(settings)
        route = router.route(
            task=AiTaskKind.PERSONA_CHAT,
            context_tokens=bundle.total_tokens,
        )
        handle = vertex.ensure_context_cache(
            display_name=f"theme-{theme.id[:12]}-{bundle.bundle_sha256[:8]}",
            system_instruction=(
                "Tu es un professeur rigoureux ancré exclusivement sur le dossier de cours ci-joint. "
                "Cite systématiquement les ancres exactes [CODE] du registre."
            ),
            bundle_markdown=bundle.context_markdown,
            model_id=route.model_id,
        )
        theme.bundle_sha256 = bundle.bundle_sha256
        theme.vertex_cache_name = handle.cache_name
        theme.vertex_cache_expires_at = handle.expires_at
        theme.updated_at = utc_now()
        db.flush()
        return {
            "theme_id": theme_id,
            "cache_mode": "explicit_vertex_cache_created",
            "cached_content_name": handle.cache_name,
            "total_tokens": bundle.total_tokens,
            "level_used": bundle.level_used,
        }

    theme.bundle_sha256 = bundle.bundle_sha256
    theme.updated_at = utc_now()
    db.flush()
    return {
        "theme_id": theme_id,
        "cache_mode": "direct_implicit_fast" if bundle.level_used == 1 else "hybrid_rrf_level2",
        "cached_content_name": None,
        "total_tokens": bundle.total_tokens,
        "level_used": bundle.level_used,
    }


def verify_citations_against_bundle(
    raw_markdown: str,
    *,
    anchors_by_code: dict[str, AnchorRecord],
    allow_off_course: bool,
) -> VerifiedGroundedResponse:
    """Valide en Python chaque ancre [CODE] citée et rejette toute citation inventée (ADR 0002)."""
    is_absent = "ABSENT_DU_COURS" in raw_markdown
    has_off_course = "[HORS_COURS]" in raw_markdown or "<hors_cours>" in raw_markdown

    found_codes = list(dict.fromkeys(_CITATION_BRACKET_RE.findall(raw_markdown)))
    verified_list: list[dict[str, Any]] = []
    invalid_codes: list[str] = []
    cleaned = raw_markdown

    for code in found_codes:
        rec = anchors_by_code.get(code)
        if rec is not None:
            verified_list.append(
                {
                    "anchor_code": rec.anchor_code,
                    "locator_kind": rec.locator_kind,
                    "course_id": rec.course_id,
                    "course_title": rec.course_title,
                    "source_id": rec.source_id,
                    "page_number": rec.page_number,
                    "timestamp_seconds": rec.timestamp_seconds,
                    "excerpt": rec.verbatim_excerpt[:240],
                }
            )
        else:
            invalid_codes.append(code)
            cleaned = cleaned.replace(f"[{code}]", "")

    if not allow_off_course and has_off_course:
        has_off_course = False

    return VerifiedGroundedResponse(
        cleaned_markdown=cleaned.strip(),
        verified_anchors=verified_list,
        stripped_invalid_codes=invalid_codes,
        is_absent_from_course=is_absent,
        includes_off_course_supplement=has_off_course,
    )
