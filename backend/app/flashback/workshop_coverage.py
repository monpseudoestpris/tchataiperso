from __future__ import annotations

import math
import re
from dataclasses import dataclass

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.flashback.context_bundle import AnchorRecord, CompiledThemeBundle
from app.flashback.coverage_text import fair_share_allocations, pick_evenly, sample_text_evenly
from app.flashback.models import Course, CourseDocument, CourseThemeLink
from app.flashback.workshop_text_hygiene import strip_figure_descriptions_from_markdown

_H2_HEADING_RE = re.compile(r"(?m)^##\s+(.+?)\s*$")
_H3_HEADING_RE = re.compile(r"(?m)^###\s+(.+?)\s*$")
_WORD_RE = re.compile(r"[a-zA-ZÀ-ÿ0-9]{3,}", re.UNICODE)

DEFAULT_BATCH_CONTEXT_BUDGET = 80_000
FAST_WAVE0_CONTEXT_BUDGET = 16_000
DEFAULT_SUGGESTIONS_CONTEXT_BUDGET = 32_000


@dataclass(frozen=True)
class ContentSegment:
    """Unité logique de contenu d'un thème (document, cours ou sous-chapitre)."""

    label: str
    content: str
    course_id: str | None = None
    doc_id: str | None = None
    source_id: str | None = None
    anchor_codes: tuple[str, ...] = ()


@dataclass(frozen=True)
class BatchCoveragePlan:
    """Tranche de contexte et directive de couverture calculées pour une vague précise."""

    context_markdown: str
    coverage_directive: str
    assigned_labels: tuple[str, ...]
    total_segments: int


def collect_theme_content_segments(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    anchors_by_code: dict[str, AnchorRecord] | None = None,
) -> list[ContentSegment]:
    """Collecte de façon ordonnée et sans perte tous les documents / cours d'un thème.

    Quand un cours est composé de plusieurs `CourseDocument`, chaque document devient un
    segment distinct afin d'empêcher que le premier document n'écrase les suivants.
    """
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
    if not courses:
        return []

    course_ids = [c.id for c in courses]
    all_docs = (
        db.execute(
            select(CourseDocument)
            .where(
                CourseDocument.course_id.in_(course_ids),
                CourseDocument.user_id == user_id,
            )
            .order_by(CourseDocument.position.asc(), CourseDocument.created_at.asc())
        )
        .scalars()
        .all()
    )
    docs_by_course: dict[str, list[CourseDocument]] = {}
    for doc in all_docs:
        docs_by_course.setdefault(doc.course_id, []).append(doc)

    anchors_list = list((anchors_by_code or {}).values())
    segments: list[ContentSegment] = []

    for course in courses:
        digest_md = (course.ai_digest_markdown or "").strip()
        if digest_md:
            course_anchors = _matching_anchor_codes(
                anchors_list,
                course_id=course.id,
                source_id=None,
            )
            digest_sections = _split_by_markdown_headings(digest_md, _H2_HEADING_RE)
            base_label = course.title.strip() or "Cours principal"
            if len(digest_sections) >= 2:
                for sec_idx, sec_text in enumerate(digest_sections, start=1):
                    sec_clean = sec_text.strip()
                    if not sec_clean:
                        continue
                    first_line = sec_clean.splitlines()[0].lstrip("#").strip()
                    sec_label = (
                        first_line[:120]
                        if len(courses) == 1
                        else f"{base_label} — {first_line[:90]}"
                    )
                    segments.append(
                        ContentSegment(
                            label=sec_label or f"{base_label} ({sec_idx})",
                            content=sec_clean,
                            course_id=course.id,
                            doc_id=None,
                            source_id=course.source_id,
                            anchor_codes=course_anchors,
                        )
                    )
            else:
                segments.append(
                    ContentSegment(
                        label=base_label,
                        content=digest_md,
                        course_id=course.id,
                        doc_id=None,
                        source_id=course.source_id,
                        anchor_codes=course_anchors,
                    )
                )
            continue

        course_docs = [
            d for d in docs_by_course.get(course.id, []) if (d.markdown_content or "").strip()
        ]
        if len(course_docs) >= 2:
            for idx, doc in enumerate(course_docs, start=1):
                cleaned = strip_figure_descriptions_from_markdown(doc.markdown_content).strip()
                if not cleaned:
                    continue
                doc_anchors = _matching_anchor_codes(
                    anchors_list,
                    course_id=course.id,
                    source_id=doc.source_id,
                )
                label = (
                    f"{doc.title.strip()}"
                    if len(courses) == 1
                    else f"{course.title.strip()} — {doc.title.strip()}"
                )
                segments.append(
                    ContentSegment(
                        label=label or f"Document {idx}",
                        content=cleaned,
                        course_id=course.id,
                        doc_id=doc.id,
                        source_id=doc.source_id,
                        anchor_codes=doc_anchors,
                    )
                )
        else:
            raw_md = (course.ocr_markdown or "").strip()
            if not raw_md and course_docs:
                raw_md = (course_docs[0].markdown_content or "").strip()
            cleaned = strip_figure_descriptions_from_markdown(raw_md).strip()
            if not cleaned:
                continue
            doc_ref = course_docs[0] if course_docs else None
            course_anchors = _matching_anchor_codes(
                anchors_list,
                course_id=course.id,
                source_id=None,
            )
            segments.append(
                ContentSegment(
                    label=course.title.strip() or "Cours principal",
                    content=cleaned,
                    course_id=course.id,
                    doc_id=doc_ref.id if doc_ref else None,
                    source_id=doc_ref.source_id if doc_ref else course.source_id,
                    anchor_codes=course_anchors,
                )
            )

    return segments


def _matching_anchor_codes(
    anchors: list[AnchorRecord],
    *,
    course_id: str,
    source_id: str | None,
) -> tuple[str, ...]:
    if not anchors:
        return ()
    if source_id:
        by_source = [a.anchor_code for a in anchors if a.source_id == source_id]
        if by_source:
            return tuple(by_source[:40])
    by_course = [a.anchor_code for a in anchors if a.course_id == course_id]
    return tuple(by_course[:40])


def _split_single_segment_into_parts(
    segment: ContentSegment,
    *,
    part_count: int,
) -> list[ContentSegment]:
    """Découpe un segment en `part_count` tranches équilibrées en privilégiant les titres Markdown."""
    if part_count <= 1 or len(segment.content) < 400:
        return [segment]

    text = segment.content
    sections = _split_by_markdown_headings(text, _H2_HEADING_RE)
    if len(sections) < part_count:
        h3_sections = _split_by_markdown_headings(text, _H3_HEADING_RE)
        if len(h3_sections) > len(sections):
            sections = h3_sections

    if len(sections) >= part_count:
        grouped = _group_weighted_sections(sections, target_groups=part_count)
        return [
            ContentSegment(
                label=f"{segment.label} (partie {i + 1}/{len(grouped)})",
                content="\n\n".join(grouped[i]).strip(),
                course_id=segment.course_id,
                doc_id=segment.doc_id,
                source_id=segment.source_id,
                anchor_codes=segment.anchor_codes,
            )
            for i in range(len(grouped))
            if grouped[i]
        ]

    # Repli : découpe sur frontières de paragraphes en tranches de taille homogène
    paragraphs = [p.strip() for p in text.split("\n\n") if p.strip()]
    if len(paragraphs) >= part_count:
        grouped_p = _group_weighted_sections(paragraphs, target_groups=part_count)
        return [
            ContentSegment(
                label=f"{segment.label} (partie {i + 1}/{len(grouped_p)})",
                content="\n\n".join(grouped_p[i]).strip(),
                course_id=segment.course_id,
                doc_id=segment.doc_id,
                source_id=segment.source_id,
                anchor_codes=segment.anchor_codes,
            )
            for i in range(len(grouped_p))
            if grouped_p[i]
        ]

    # Dernier recours : découpe équilibrée sur frontières de phrases/espaces
    chunk_len = max(1, math.ceil(len(text) / part_count))
    parts: list[ContentSegment] = []
    start = 0
    for idx in range(part_count):
        if start >= len(text):
            break
        if idx == part_count - 1:
            end = len(text)
        else:
            raw_end = min(len(text), start + chunk_len)
            space_pos = text.rfind(" ", start + chunk_len // 2, raw_end)
            end = space_pos if space_pos > start else raw_end
        chunk = text[start:end].strip()
        if chunk:
            parts.append(
                ContentSegment(
                    label=f"{segment.label} (partie {idx + 1}/{part_count})",
                    content=chunk,
                    course_id=segment.course_id,
                    doc_id=segment.doc_id,
                    source_id=segment.source_id,
                    anchor_codes=segment.anchor_codes,
                )
            )
        start = end
    return parts or [segment]


def _split_by_markdown_headings(text: str, pattern: re.Pattern[str]) -> list[str]:
    matches = list(pattern.finditer(text))
    if len(matches) < 2:
        return [text]
    blocks: list[str] = []
    preamble = text[: matches[0].start()].strip()
    for idx, match in enumerate(matches):
        start = match.start()
        end = matches[idx + 1].start() if idx + 1 < len(matches) else len(text)
        chunk = text[start:end].strip()
        if idx == 0 and preamble:
            chunk = f"{preamble}\n\n{chunk}"
        if chunk:
            blocks.append(chunk)
    return blocks


def _group_weighted_sections(sections: list[str], *, target_groups: int) -> list[list[str]]:
    """Regroupe des sections contiguës en `target_groups` tranches de poids en caractères proches."""
    n = len(sections)
    if target_groups <= 1 or n <= 1:
        return [sections]
    k = min(target_groups, n)
    total_len = sum(max(1, len(s)) for s in sections)
    ideal_group_len = total_len / k

    groups: list[list[str]] = []
    current: list[str] = []
    current_len = 0
    for idx, sec in enumerate(sections):
        remaining_sections = n - idx
        remaining_groups = k - len(groups)
        current.append(sec)
        current_len += max(1, len(sec))
        # Ferme le groupe si on atteint le poids cible et qu'il reste assez de sections
        if (
            len(groups) < k - 1
            and current_len >= ideal_group_len * 0.82
            and remaining_sections - 1 >= remaining_groups - 1
        ):
            groups.append(current)
            current = []
            current_len = 0
    if current:
        groups.append(current)
    return groups


def _format_segments_within_budget(
    segments: list[ContentSegment],
    *,
    max_chars: int,
) -> str:
    """Formate plusieurs segments en garantissant une part équitable du budget à chacun (zéro troncature muette des derniers docs)."""
    if not segments:
        return ""
    header_overhead = 140
    usable_budget = max(1_000, max_chars - header_overhead * len(segments))

    blocks: list[str] = []
    allocations = fair_share_allocations([len(s.content) for s in segments], usable_budget)

    for idx, (seg, cap) in enumerate(zip(segments, allocations), start=1):
        anc_str = ", ".join(f"[{c}]" for c in pick_evenly(seg.anchor_codes, 25))
        anc_attr = f' anchors="{anc_str}"' if anc_str else ""
        # Échantillonnage réparti dans le segment (début, milieu ET fin), jamais une simple tête.
        excerpt = sample_text_evenly(seg.content, cap).strip()
        blocks.append(
            f'<document index="{idx}" title="{seg.label}"{anc_attr}>\n'
            f"{excerpt}\n"
            "</document>"
        )
    return "\n\n".join(blocks)


def build_balanced_overview_context(
    segments: list[ContentSegment],
    *,
    fallback_context: str,
    max_chars: int = DEFAULT_SUGGESTIONS_CONTEXT_BUDGET,
) -> str:
    """Produit un contexte équilibré couvrant TOUS les documents (ex. suggestions de ciblage)."""
    if not segments:
        return sample_text_evenly(strip_figure_descriptions_from_markdown(fallback_context), max_chars)
    return _format_segments_within_budget(segments, max_chars=max_chars)


@dataclass(frozen=True)
class ThemeCoverageContext:
    """Contexte équilibré couvrant tous les documents/parties d'un thème + consigne de couverture."""

    context_markdown: str
    coverage_directive: str
    segments: tuple[ContentSegment, ...]


def coverage_segments_with_parts(segments: list[ContentSegment], *, min_parts: int = 4) -> list[ContentSegment]:
    """Un thème réduit à un seul long document est découpé en parties (titres Markdown) pour la couverture."""
    if len(segments) == 1 and len(segments[0].content) > 6_000:
        return _split_single_segment_into_parts(segments[0], part_count=min_parts)
    return segments


def build_theme_coverage_context(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    bundle: CompiledThemeBundle,
    max_chars: int,
    target_count: int = 6,
) -> ThemeCoverageContext:
    """Point d'entrée canonique : tout générateur IA d'un thème passe par ici (jamais `context[:N]`)."""
    segments = coverage_segments_with_parts(
        collect_theme_content_segments(
            db, user_id=user_id, theme_id=theme_id, anchors_by_code=bundle.anchors_by_code
        )
    )
    context = build_balanced_overview_context(
        segments, fallback_context=bundle.context_markdown, max_chars=max_chars
    )
    directive = build_full_course_coverage_directive(segments, target_count=target_count)
    return ThemeCoverageContext(context_markdown=context, coverage_directive=directive, segments=tuple(segments))


def build_full_course_coverage_directive(
    segments: list[ContentSegment],
    *,
    target_count: int,
) -> str:
    """Consigne imposant une couverture de TOUT le cours (diapositives, podcast) et pas seulement de son début."""
    if not segments:
        return (
            "COUVERTURE OBLIGATOIRE : répartis le contenu sur l'ENSEMBLE du cours fourni, du début à la fin, "
            "dans l'ordre ; ne te limite jamais aux premières parties."
        )
    titles = "\n".join(f"- Document {i} : {seg.label}" for i, seg in enumerate(segments, start=1))
    if len(segments) <= target_count:
        rule = (
            f"Chacun des {len(segments)} documents ci-dessous doit être couvert par AU MOINS un élément, "
            "proportionnellement à son importance, dans l'ordre des documents."
        )
    else:
        rule = (
            f"Il y a plus de documents ({len(segments)}) que d'éléments ({target_count}) : regroupe les documents "
            "voisins pour que chaque élément synthétise un bloc consécutif, et que l'ensemble couvre TOUS les documents."
        )
    return (
        "COUVERTURE OBLIGATOIRE DE TOUT LE COURS (pas seulement le début) :\n"
        f"{rule}\n{titles}"
    )


def spread_indices(total: int, count: int) -> list[int]:
    """Choisit `count` indices répartis uniformément sur `[0, total)` (début, milieu et fin inclus)."""
    if total <= 0 or count <= 0:
        return []
    if count == 1:
        return [0]
    return [round(i * (total - 1) / (count - 1)) for i in range(count)]


_FOCUS_STOPWORDS = frozenset(
    {
        "les", "des", "une", "un", "sur", "pour", "avec", "dans", "par", "que", "qui", "quoi", "est",
        "sont", "veux", "voudrais", "fais", "faire", "moi", "mes", "aux", "the", "and", "slides", "slide",
        "cours", "partie", "parties", "chapitre", "uniquement", "seulement", "surtout", "plus", "tout",
        "toute", "tous", "toutes", "explique", "expliquer", "montre", "comment", "pourquoi", "entre",
    }
)


def _focus_tokens(focus_prompt: str) -> set[str]:
    return {
        tok.casefold()
        for tok in _WORD_RE.findall(focus_prompt)
        if tok.casefold() not in _FOCUS_STOPWORDS
    }


def select_segments_for_focus(
    segments: list[ContentSegment],
    *,
    focus_prompt: str,
    part_chars: int = 8_000,
) -> list[ContentSegment]:
    """Garde, dans l'ordre du cours, les documents/parties qui traitent de la demande de l'élève.

    Les longs segments sont d'abord découpés en parties (~`part_chars`) pour cibler finement ;
    si rien ne correspond, tout le cours est conservé (la consigne reste alors appliquée par l'IA).
    """
    tokens = _focus_tokens(focus_prompt)
    if not tokens or not segments:
        return segments
    fine: list[ContentSegment] = []
    for seg in segments:
        if len(seg.content) > part_chars * 1.5:
            fine.extend(_split_single_segment_into_parts(seg, part_count=math.ceil(len(seg.content) / part_chars)))
        else:
            fine.append(seg)
    scores = [sum(1 for tok in tokens if tok in f"{s.label}\n{s.content}".casefold()) for s in fine]
    best = max(scores)
    if best == 0:
        return segments
    threshold = max(1, math.ceil(best * 0.6))
    return [s for s, sc in zip(fine, scores) if sc >= threshold]


def _rank_segments_for_focus(
    segments: list[ContentSegment],
    *,
    focus_prompt: str,
) -> list[ContentSegment]:
    tokens = {tok.casefold() for tok in _WORD_RE.findall(focus_prompt)}
    if not tokens:
        return segments
    scored: list[tuple[int, int, ContentSegment]] = []
    for idx, seg in enumerate(segments):
        haystack = f"{seg.label}\n{seg.content}".casefold()
        score = sum(1 for tok in tokens if tok in haystack)
        scored.append((score, -idx, seg))
    scored.sort(key=lambda t: (t[0], t[1]), reverse=True)
    return [seg for _, _, seg in scored]


def build_batch_coverage_plan(
    *,
    segments: list[ContentSegment],
    fallback_context: str,
    batch_index: int,
    total_batches: int | None = None,
    focus_prompt: str | None = None,
    max_chars: int = DEFAULT_BATCH_CONTEXT_BUDGET,
) -> BatchCoveragePlan:
    """Construit le contexte et la directive de couverture pour une vague donnée.

    Garantit qu'un set de 5 à 30 cartes/questions couvre l'ENSEMBLE des documents et chapitres
    d'un cours, sans biais de primauté sur le 1er document ni troncature silencieuse à 80k car.
    """
    if not segments:
        cleaned_fallback = strip_figure_descriptions_from_markdown(fallback_context)[:max_chars]
        return BatchCoveragePlan(
            context_markdown=cleaned_fallback,
            coverage_directive="",
            assigned_labels=(),
            total_segments=0,
        )

    cleaned_focus = " ".join((focus_prompt or "").strip().split())
    if cleaned_focus:
        ordered = _rank_segments_for_focus(segments, focus_prompt=cleaned_focus)
        ctx = _format_segments_within_budget(ordered, max_chars=max_chars)
        return BatchCoveragePlan(
            context_markdown=ctx,
            coverage_directive="",
            assigned_labels=tuple(s.label for s in ordered),
            total_segments=len(segments),
        )

    n_docs = len(segments)
    resolved_total_batches = max(1, total_batches) if total_batches is not None else 1

    # Cas 1 : Vague #0 (les 5 premières cartes/questions) → amorçage ultra-rapide (budget compact 16k car.)
    # axé sur les NOTIONS GÉNÉRALES & FONDAMENTALES de tout le cours pour capter l'attention immédiatement.
    if batch_index == 0:
        wave0_budget = min(max_chars, FAST_WAVE0_CONTEXT_BUDGET)
        wave_suffix = f" (Vague 1/{resolved_total_batches})" if total_batches is not None else ""
        if n_docs > 1:
            ctx = _format_segments_within_budget(segments, max_chars=wave0_budget)
            doc_list = ", ".join(f"« {s.label} »" for s in segments)
            directive = (
                f"### AMORÇAGE RAPIDE — NOTIONS GÉNÉRALES & FONDAMENTALES{wave_suffix}\n"
                f"Ce cours comprend {n_docs} documents distincts : {doc_list}.\n"
                "Ces 5 premiers items doivent capter l'attention immédiatement : vise UNIQUEMENT les notions "
                "très générales, grandes définitions, principes fondateurs et repères essentiels du cours "
                "(aucun micro-détail obscur). Répartis-les sur L'ENSEMBLE des documents (jamais tous sur le premier).\n\n"
            )
            return BatchCoveragePlan(
                context_markdown=ctx,
                coverage_directive=directive,
                assigned_labels=tuple(s.label for s in segments),
                total_segments=n_docs,
            )

        # Document unique : aperçu panoramique (début / milieu / fin) sur les notions générales du cours
        single = segments[0]
        if len(single.content) > wave0_budget:
            overview_parts = _split_single_segment_into_parts(single, part_count=3)
            ctx = _format_segments_within_budget(overview_parts, max_chars=wave0_budget)
        else:
            ctx = _format_segments_within_budget([single], max_chars=wave0_budget)
        directive = (
            f"### AMORÇAGE RAPIDE — NOTIONS GÉNÉRALES & FONDAMENTALES{wave_suffix}\n"
            "Ces 5 premiers items doivent capter l'attention immédiatement : vise les notions les plus "
            "générales, définitions clés, idées directrices et repères essentiels de l'ensemble du cours "
            "(pas de micro-détail secondaire sur cette première vague).\n\n"
        )
        return BatchCoveragePlan(
            context_markdown=ctx,
            coverage_directive=directive,
            assigned_labels=(single.label,),
            total_segments=1,
        )

    # Cas 2 : Vagues suivantes (batch_index >= 1) — approfondissement équilibré sur tout le cours
    remaining_waves = (
        max(1, resolved_total_batches - 1) if total_batches is not None else 1
    )
    effective_wave_idx = batch_index - 1

    if total_batches is not None and n_docs > 1 and remaining_waves < n_docs:
        wave_slot = effective_wave_idx % remaining_waves
        start_i = (wave_slot * n_docs) // remaining_waves
        end_i = ((wave_slot + 1) * n_docs) // remaining_waves
        assigned = segments[start_i:end_i] or [segments[wave_slot % n_docs]]
        ctx = _format_segments_within_budget(assigned, max_chars=max_chars)
        doc_list = ", ".join(f"« {s.label} »" for s in assigned)
        directive = (
            f"### COUVERTURE ÉQUILIBRÉE DU COURS (Vague {batch_index + 1}/{resolved_total_batches})\n"
            f"Pour garantir une couverture intégrale des {n_docs} documents du cours, concentre cette vague "
            f"EXCLUSIVEMENT sur les documents assignés ci-dessous : {doc_list}.\n"
            "Répartis les items de cette vague sur chacun de ces documents assignés.\n\n"
        )
        return BatchCoveragePlan(
            context_markdown=ctx,
            coverage_directive=directive,
            assigned_labels=tuple(s.label for s in assigned),
            total_segments=n_docs,
        )

    # Cas 3 : Rotation round-robin par document (+ sous-tranches si un doc est visité plusieurs fois)
    doc_idx = effective_wave_idx % n_docs
    target_doc = segments[doc_idx]

    visits_for_doc = (
        sum(1 for b in range(remaining_waves) if b % n_docs == doc_idx)
        if total_batches is not None
        else 1
    )
    visit_rank = effective_wave_idx // n_docs

    if visits_for_doc > 1:
        sub_parts = _split_single_segment_into_parts(target_doc, part_count=visits_for_doc)
        chosen = sub_parts[visit_rank % len(sub_parts)]
    else:
        chosen = target_doc

    ctx = _format_segments_within_budget([chosen], max_chars=max_chars)
    wave_label = (
        f"Vague {batch_index + 1}/{resolved_total_batches}"
        if total_batches is not None
        else f"Vague {batch_index + 1}"
    )
    directive = (
        f"### COUVERTURE ÉQUILIBRÉE DU COURS ({wave_label})\n"
        f"Pour couvrir l'intégralité du cours ({n_docs} document(s) au total), cette vague est dédiée "
        f"EXCLUSIVEMENT au segment suivant : « {chosen.label} ».\n"
        "Tire TOUS les items de cette vague uniquement du contenu fourni ci-dessous, en variant les notions "
        "du début à la fin de ce segment.\n\n"
    )
    return BatchCoveragePlan(
        context_markdown=ctx,
        coverage_directive=directive,
        assigned_labels=(chosen.label,),
        total_segments=n_docs,
    )
