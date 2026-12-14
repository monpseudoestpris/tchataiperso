"""Planificateur FSRS v5 pur et déterministe pour le Studio Cours Flashback."""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Literal

FsrsRating = Literal[1, 2, 3, 4]  # 1=À revoir, 2=Difficile, 3=Bien, 4=Facile
FsrsState = Literal["new", "learning", "review", "relearning"]

# Paramètres standards calibrés FSRS v5 (courbe d'oubli à loi de puissance)
_FSRS_DECAY = -0.5
_FSRS_FACTOR = 19.0 / 81.0  # R(S, S) = 0.90 exact à t = S jours
_TARGET_RETENTION = 0.90

_INITIAL_STABILITY_DAYS: dict[int, float] = {
    1: 0.15,
    2: 1.2,
    3: 3.1,
    4: 8.5,
}
_INITIAL_DIFFICULTY: dict[int, float] = {
    1: 7.2,
    2: 6.1,
    3: 4.9,
    4: 3.4,
}


@dataclass(frozen=True)
class FsrsCardSnapshot:
    stability: float
    difficulty: float
    reps: int
    lapses: int
    fsrs_state: FsrsState
    last_reviewed_at: datetime | None
    due_at: datetime


def compute_retrievability(
    *,
    stability_days: float,
    elapsed_days: float,
) -> float:
    """Calcule la probabilité actuelle de rétention R(t, S) dans [0.0, 1.0]."""
    if stability_days <= 0.0:
        return 0.0
    if elapsed_days <= 0.0:
        return 1.0
    return float(math.pow(1.0 + _FSRS_FACTOR * (elapsed_days / stability_days), _FSRS_DECAY))


def _clamp_difficulty(d: float) -> float:
    return max(1.0, min(10.0, round(d, 4)))


def _interval_days_from_stability(stability: float) -> float:
    if _TARGET_RETENTION >= 0.99:
        return max(0.01, stability)
    factor = (math.pow(_TARGET_RETENTION, 1.0 / _FSRS_DECAY) - 1.0) / _FSRS_FACTOR
    return max(0.02, stability * factor)


def schedule_fsrs_review(
    card: FsrsCardSnapshot,
    *,
    rating: FsrsRating,
    now: datetime | None = None,
) -> FsrsCardSnapshot:
    """Applique une révision FSRS v5 pure et déterministe selon la note 1..4."""
    if rating not in (1, 2, 3, 4):
        raise ValueError("La note FSRS doit appartenir à {1, 2, 3, 4}.")

    review_time = now or datetime.now(timezone.utc)
    if review_time.tzinfo is None:
        review_time = review_time.replace(tzinfo=timezone.utc)

    # 1. Première rencontre d'une carte nouvelle
    if card.reps == 0 or card.fsrs_state == "new" or card.stability <= 0.0:
        s_init = _INITIAL_STABILITY_DAYS[rating]
        d_init = _INITIAL_DIFFICULTY[rating]
        next_state: FsrsState = "learning" if rating == 1 else "review"
        next_due = (
            review_time + timedelta(minutes=10)
            if rating == 1
            else review_time + timedelta(days=_interval_days_from_stability(s_init))
        )
        return FsrsCardSnapshot(
            stability=round(s_init, 4),
            difficulty=d_init,
            reps=1,
            lapses=1 if rating == 1 else 0,
            fsrs_state=next_state,
            last_reviewed_at=review_time,
            due_at=next_due,
        )

    # 2. Carte déjà vue : calcul du temps écoulé et de la rétention R
    prev_time = card.last_reviewed_at or review_time
    if prev_time.tzinfo is None:
        prev_time = prev_time.replace(tzinfo=timezone.utc)
    elapsed_days = max(0.0, (review_time - prev_time).total_seconds() / 86_400.0)
    r_now = compute_retrievability(stability_days=card.stability, elapsed_days=elapsed_days)

    # Mise à jour de la difficulté avec retour vers la moyenne (mean reversion)
    delta_d = -0.85 * (rating - 3)
    d_raw = card.difficulty + delta_d
    d_next = _clamp_difficulty(0.9 * d_raw + 0.1 * _INITIAL_DIFFICULTY[3])

    if rating == 1:
        # Oubli (Lapse) : chute contrôlée de stabilité et re-planification courte (15 min)
        s_lapse = max(
            0.15,
            card.stability
            * 0.28
            * math.pow(11.0 - d_next, 0.15)
            * math.pow(max(0.05, 1.0 - r_now), 0.1),
        )
        return FsrsCardSnapshot(
            stability=round(s_lapse, 4),
            difficulty=d_next,
            reps=card.reps + 1,
            lapses=card.lapses + 1,
            fsrs_state="relearning",
            last_reviewed_at=review_time,
            due_at=review_time + timedelta(minutes=15),
        )

    # Rappel réussi (Difficile=2, Bien=3, Facile=4)
    # Garde-fou intra-session (< 1h) : évite d'exploser la stabilité lorsqu'une carte
    # réinsérée 30 s après un échec est immédiatement notée "Bien".
    if elapsed_days < 0.04:
        short_growth = 1.08 if rating == 2 else (1.28 if rating == 3 else 1.6)
        s_next = min(3_650.0, max(card.stability * 1.05, card.stability * short_growth))
    else:
        hard_penalty = 0.72 if rating == 2 else 1.0
        easy_bonus = 1.38 if rating == 4 else 1.0
        growth = (
            1.0
            + math.exp(1.65)
            * (11.0 - d_next)
            * math.pow(card.stability, -0.18)
            * (math.exp(0.85 * (1.0 - r_now)) - 1.0 + 0.35)
            * hard_penalty
            * easy_bonus
        )
        s_next = min(3_650.0, max(card.stability * 1.05, card.stability * growth))
    interval_days = _interval_days_from_stability(s_next)

    return FsrsCardSnapshot(
        stability=round(s_next, 4),
        difficulty=d_next,
        reps=card.reps + 1,
        lapses=card.lapses,
        fsrs_state="review",
        last_reviewed_at=review_time,
        due_at=review_time + timedelta(days=interval_days),
    )
