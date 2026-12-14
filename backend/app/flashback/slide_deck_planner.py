"""Planification du nombre de diapositives et des vagues de génération (couverture intégrale)."""

from __future__ import annotations

from dataclasses import dataclass
import math
import re

from app.flashback.workshop_coverage import ContentSegment, _split_single_segment_into_parts

FORMAT_SLIDE_COUNTS: dict[str, int] = {
    "pitch_5m": 5,
    "visual_review": 6,
    "detailed_lecture": 8,
}
MIN_SLIDES_LIMIT = 3
MAX_SLIDES_LIMIT = 30
MAX_SLIDES_PER_CALL = 10
CHARS_PER_SLIDE = 4_500

_SLIDE_WORD = r"(?:slides?|diapositives?|diapos?)"
_FOCUS_RANGE_RE = re.compile(
    rf"(?:entre\s+)?(\d{{1,2}})\s*(?:et|à|a|-|–|—)\s*(\d{{1,2}})\s*{_SLIDE_WORD}\b",
    re.IGNORECASE,
)
_FOCUS_SINGLE_RE = re.compile(
    rf"\b(\d{{1,2}})\s*{_SLIDE_WORD}\b",
    re.IGNORECASE,
)


def extract_slide_range_from_focus(focus_prompt: str) -> tuple[int, int] | None:
    """Extrait une fourchette ou un nombre explicite de slides depuis la consigne libre (ex. 'entre 15 et 20 slides')."""
    if not focus_prompt:
        return None
    m_range = _FOCUS_RANGE_RE.search(focus_prompt)
    if m_range:
        a = max(MIN_SLIDES_LIMIT, min(MAX_SLIDES_LIMIT, int(m_range.group(1))))
        b = max(MIN_SLIDES_LIMIT, min(MAX_SLIDES_LIMIT, int(m_range.group(2))))
        return (a, b) if a <= b else (b, a)
    m_single = _FOCUS_SINGLE_RE.search(focus_prompt)
    if m_single:
        n = max(MIN_SLIDES_LIMIT, min(MAX_SLIDES_LIMIT, int(m_single.group(1))))
        return (n, n)
    return None


@dataclass(frozen=True)
class SlideBatch:
    segments: tuple[ContentSegment, ...]
    slide_count: int
    is_first: bool


def resolve_slide_count(
    *,
    format_kind: str,
    min_slides: int | None,
    max_slides: int | None,
    course_chars: int,
    segment_count: int,
) -> int:
    """Sans fourchette : nombre fixe du format. Avec fourchette : selon la longueur, borné à [min, max]."""
    if min_slides is None and max_slides is None:
        return FORMAT_SLIDE_COUNTS.get(format_kind, 5)
    low = max(MIN_SLIDES_LIMIT, min(MAX_SLIDES_LIMIT, min_slides or MIN_SLIDES_LIMIT))
    high = max(low, min(MAX_SLIDES_LIMIT, max_slides or MAX_SLIDES_LIMIT))
    wanted = max(1 + segment_count, 1 + math.ceil(course_chars / CHARS_PER_SLIDE))
    return max(low, min(high, wanted))


def _ensure_enough_segments(segments: list[ContentSegment], needed: int) -> list[ContentSegment]:
    """Découpe les plus gros segments (titres Markdown) jusqu'à disposer d'au moins `needed` blocs."""
    out = list(segments)
    guard = 0
    while len(out) < needed and guard < needed * 2:
        guard += 1
        biggest = max(range(len(out)), key=lambda i: len(out[i].content))
        parts = _split_single_segment_into_parts(out[biggest], part_count=2)
        if len(parts) < 2:
            break
        out[biggest : biggest + 1] = parts
    return out


def plan_slide_batches(segments: list[ContentSegment], target_count: int) -> list[SlideBatch]:
    """Blocs consécutifs de segments, chacun avec ≤ MAX_SLIDES_PER_CALL slides (somme = target_count)."""
    if not segments:
        return [SlideBatch(segments=(), slide_count=target_count, is_first=True)]
    batch_count = max(1, math.ceil(target_count / MAX_SLIDES_PER_CALL))
    if batch_count == 1:
        return [SlideBatch(segments=tuple(segments), slide_count=target_count, is_first=True)]

    segs = _ensure_enough_segments(segments, batch_count)
    total_len = sum(max(1, len(s.content)) for s in segs)
    split_segs: list[ContentSegment] = []
    for seg in segs:
        expected = target_count * max(1, len(seg.content)) / total_len
        if expected > MAX_SLIDES_PER_CALL:
            split_segs.extend(
                _split_single_segment_into_parts(
                    seg, part_count=math.ceil(expected / MAX_SLIDES_PER_CALL)
                )
            )
        else:
            split_segs.append(seg)
    segs = split_segs
    batch_count = max(batch_count, min(len(segs), math.ceil(target_count / MAX_SLIDES_PER_CALL)))
    batch_count = min(batch_count, len(segs))
    total = sum(max(1, len(s.content)) for s in segs)
    target_per_batch = total / batch_count

    groups: list[list[ContentSegment]] = [[]]
    acc = 0
    for idx, seg in enumerate(segs):
        remaining_segs = len(segs) - idx
        remaining_groups = batch_count - len(groups)
        if (
            groups[-1]
            and acc >= target_per_batch * 0.85
            and remaining_groups > 0
            and remaining_segs >= remaining_groups
        ):
            groups.append([])
            acc = 0
        groups[-1].append(seg)
        acc += max(1, len(seg.content))

    weights = [sum(max(1, len(s.content)) for s in g) for g in groups]
    counts = [max(1, math.floor(target_count * w / total)) for w in weights]
    counts[0] = max(counts[0], 2)
    while sum(counts) < target_count:
        i = max(range(len(counts)), key=lambda k: weights[k] / counts[k])
        counts[i] += 1
    while sum(counts) > target_count:
        i = max(range(len(counts)), key=lambda k: counts[k] if counts[k] > 1 else -1)
        counts[i] -= 1
    return [
        SlideBatch(segments=tuple(g), slide_count=c, is_first=(i == 0))
        for i, (g, c) in enumerate(zip(groups, counts))
        if c > 0
    ]
