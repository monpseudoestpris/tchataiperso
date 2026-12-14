"""Primitives de couverture intégrale d'un texte long (jamais « seulement le début »).

Mécanisme canonique utilisé partout où un texte de cours doit tenir dans un budget :
prompts IA, classement thématique, ancres de citation, contexte de chat.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import TypeVar

_T = TypeVar("_T")
_GAP_MARKER = "\n\n[…]\n\n"


def pick_evenly(items: Sequence[_T], count: int) -> list[_T]:
    """Garde `count` éléments répartis du premier au dernier (jamais seulement les premiers)."""
    if count <= 0 or not items:
        return []
    if count >= len(items):
        return list(items)
    if count == 1:
        return [items[0]]
    return [items[round(i * (len(items) - 1) / (count - 1))] for i in range(count)]


def _paragraphs(text: str) -> list[str]:
    return [p for p in text.split("\n\n") if p.strip()]


def sample_text_evenly(text: str, max_chars: int, *, windows: int = 6) -> str:
    """Réduit `text` à `max_chars` en gardant des fenêtres réparties du début à la fin.

    Les coupes se font aux frontières de paragraphes quand c'est possible ; chaque fenêtre
    reçoit la même part du budget, si bien que la fin d'un document (ou le dernier document
    d'un cours multi-documents concaténé) est toujours représentée.
    """
    if max_chars <= 0:
        return ""
    if len(text) <= max_chars:
        return text
    paras = _paragraphs(text)
    windows = max(1, min(windows, len(paras) or 1))
    usable = max(200, max_chars - len(_GAP_MARKER) * (windows - 1))
    share = max(100, usable // windows)

    if len(paras) <= 1:
        # Bloc unique sans paragraphes : fenêtres de caractères régulièrement espacées.
        if windows == 1:
            return text[:max_chars]
        step = (len(text) - share) / (windows - 1)
        parts = [text[round(i * step) : round(i * step) + share].strip() for i in range(windows)]
        return _GAP_MARKER.join(p for p in parts if p)[:max_chars]

    starts = [round(i * (len(paras) - 1) / max(1, windows - 1)) for i in range(windows)] if windows > 1 else [0]
    picked: list[str] = []
    last_end = -1
    for start in starts:
        if start <= last_end:
            start = last_end + 1
        if start >= len(paras):
            break
        chunk: list[str] = []
        size = 0
        idx = start
        while idx < len(paras) and size < share:
            para = paras[idx]
            room = share - size
            chunk.append(para if len(para) <= room else para[:room].rstrip() + "…")
            size += min(len(para), room) + 2
            idx += 1
        last_end = idx - 1
        picked.append("\n\n".join(chunk))
    return _GAP_MARKER.join(picked)[:max_chars]


def fair_share_allocations(lengths: list[int], budget: int, *, floor: int = 600) -> list[int]:
    """Répartit `budget` caractères entre plusieurs textes : part égale garantie, surplus redistribué.

    Un document court ne consomme que sa taille ; le reste profite aux longs. Aucun texte n'est
    jamais réduit à zéro parce que les précédents ont tout pris.
    """
    if not lengths:
        return []
    if sum(lengths) <= budget:
        return list(lengths)
    base = max(floor, budget // len(lengths))
    alloc = [min(n, base) for n in lengths]
    surplus = budget - sum(alloc)
    hungry = [i for i, n in enumerate(lengths) if n > alloc[i]]
    while surplus > 0 and hungry:
        extra = max(1, surplus // len(hungry))
        still: list[int] = []
        for i in hungry:
            give = min(lengths[i] - alloc[i], extra, surplus)
            alloc[i] += give
            surplus -= give
            if lengths[i] > alloc[i]:
                still.append(i)
            if surplus <= 0:
                break
        hungry = still
    return alloc


def split_text_chunks(text: str, max_chars: int) -> list[str]:
    """Découpe `text` en morceaux consécutifs ≤ `max_chars` (frontières de paragraphes), sans perte."""
    clean = text.strip()
    if not clean:
        return []
    if len(clean) <= max_chars:
        return [clean]
    chunks: list[str] = []
    current: list[str] = []
    size = 0
    for para in _paragraphs(clean):
        while len(para) > max_chars:
            if current:
                chunks.append("\n\n".join(current))
                current, size = [], 0
            chunks.append(para[:max_chars])
            para = para[max_chars:]
        if size + len(para) + 2 > max_chars and current:
            chunks.append("\n\n".join(current))
            current, size = [], 0
        if para.strip():
            current.append(para)
            size += len(para) + 2
    if current:
        chunks.append("\n\n".join(current))
    return chunks
