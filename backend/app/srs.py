"""Algorithme de répétition espacée SuperMemo SM-2, neutre vis-à-vis du domaine (ADR-0014).

Fonctionne sur tout objet exposant `ease_factor`, `interval_days`, `repetitions`,
`last_reviewed_at` et `next_review_at` (cartes du Studio Cours et du Studio Langues).
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Protocol, TypeVar


class SrsCardLike(Protocol):
    ease_factor: float
    interval_days: int
    repetitions: int
    last_reviewed_at: datetime | None
    next_review_at: datetime


CardT = TypeVar("CardT", bound=SrsCardLike)


def apply_sm2(card: CardT, quality: int, reviewed_at: datetime | None = None) -> CardT:
    """Applique SM-2 (`quality` de 0 à 5, bornée) et met à jour la carte en place."""
    q = max(0, min(5, int(quality)))
    ts = reviewed_at or datetime.now(timezone.utc)

    if q < 3:
        card.repetitions = 0
        card.interval_days = 1
    else:
        if card.repetitions == 0:
            card.interval_days = 1
        elif card.repetitions == 1:
            card.interval_days = 6
        else:
            card.interval_days = max(1, round(card.interval_days * card.ease_factor))
        card.repetitions += 1

    ef = card.ease_factor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))
    card.ease_factor = round(max(1.3, ef), 4)
    card.last_reviewed_at = ts
    card.next_review_at = ts + timedelta(days=card.interval_days)
    return card
