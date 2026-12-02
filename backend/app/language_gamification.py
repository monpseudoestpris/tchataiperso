"""Moteur de gamification du Studio Langues : niveaux XP, cœurs non bloquants, quêtes, coffres, badges et gel de série (ADR-0014, T7).

Persisté dans `LanguageProfile.gamification_json` (aucune migration BDD requise).
"""

from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Any

MAX_HEARTS = 5
HEART_RECHARGE_SECONDS = 1800  # 30 minutes par cœur
MAX_FREEZES = 3
XP_PER_LEVEL = 100

BADGE_CATALOG: tuple[dict[str, str], ...] = (
    {"id": "first_lesson", "label": "Premier pas", "desc": "Terminer une première leçon"},
    {"id": "first_conv", "label": "Brise-glace", "desc": "Terminer une première conversation vocale"},
    {"id": "first_perfect", "label": "Sans faute", "desc": "Obtenir 100 % à un quiz"},
    {"id": "shadowing_1", "label": "Écho natif", "desc": "Terminer une session de shadowing"},
    {"id": "words_25", "label": "Lexique actif", "desc": "Apprendre 25 mots"},
    {"id": "words_100", "label": "Centurion", "desc": "Apprendre 100 mots"},
    {"id": "streak_3", "label": "Régularité", "desc": "Atteindre 3 jours de série"},
    {"id": "streak_7", "label": "Semaine parfaite", "desc": "Atteindre 7 jours de série"},
    {"id": "xp_500", "label": "Endurance", "desc": "Cumuler 500 XP dans cette langue"},
    {"id": "quest_claimer", "label": "Chasseur de coffres", "desc": "Ouvrir un premier coffre"},
)


def _iso_week(ts: datetime) -> str:
    cal = ts.date().isocalendar()
    return f"{cal.year}-W{cal.week:02d}"


def _today_str(ts: datetime) -> str:
    return ts.date().isoformat()


def _default_quests(daily_goal_xp: int) -> list[dict[str, Any]]:
    goal = max(10, int(daily_goal_xp or 30))
    return [
        {"id": "xp_daily", "label": f"Gagner {goal} XP aujourd'hui", "target": goal, "progress": 0, "reward_xp": 15, "claimed": False},
        {"id": "cards_5", "label": "Réviser 5 cartes SM-2", "target": 5, "progress": 0, "reward_xp": 15, "claimed": False},
        {"id": "activity_1", "label": "Terminer 1 leçon ou conversation", "target": 1, "progress": 0, "reward_xp": 20, "claimed": False},
    ]


def ensure_gamification_state(
    raw: dict[str, Any] | None,
    *,
    daily_goal_xp: int = 30,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Normalise l'état de gamification, recharge les cœurs par le temps et renouvelle quêtes / gel hebdo."""
    ts = now or datetime.now(timezone.utc)
    today = _today_str(ts)
    week = _iso_week(ts)
    state: dict[str, Any] = dict(raw or {})

    # Gel de série : 1 gratuit par semaine (plafonné à MAX_FREEZES)
    freezes = int(state.get("streak_freezes", 1))
    if state.get("last_freeze_week") != week:
        freezes = min(MAX_FREEZES, max(1, freezes + (1 if state.get("last_freeze_week") else 0)))
        state["last_freeze_week"] = week
    state["streak_freezes"] = max(0, min(MAX_FREEZES, freezes))

    # Cœurs non bloquants : recharge temporelle
    hearts = max(0, min(MAX_HEARTS, int(state.get("hearts", MAX_HEARTS))))
    last_heart_ts = float(state.get("hearts_updated_at") or ts.timestamp())
    if hearts < MAX_HEARTS:
        elapsed = max(0.0, ts.timestamp() - last_heart_ts)
        recovered = int(elapsed // HEART_RECHARGE_SECONDS)
        if recovered > 0:
            hearts = min(MAX_HEARTS, hearts + recovered)
            last_heart_ts = ts.timestamp() if hearts == MAX_HEARTS else last_heart_ts + recovered * HEART_RECHARGE_SECONDS
    else:
        last_heart_ts = ts.timestamp()
    state["hearts"] = hearts
    state["hearts_updated_at"] = last_heart_ts

    # Quêtes quotidiennes
    if state.get("quests_date") != today or not isinstance(state.get("quests"), list) or not state.get("quests"):
        state["quests_date"] = today
        state["quests"] = _default_quests(daily_goal_xp)

    state["unopened_chests"] = max(0, int(state.get("unopened_chests", 0)))
    state["chests_opened"] = max(0, int(state.get("chests_opened", 0)))
    state["badges"] = list(dict.fromkeys(str(b) for b in (state.get("badges") or []) if b))
    return state


def apply_streak_with_freeze(
    *,
    last_active_on: str,
    streak_days: int,
    state: dict[str, Any],
    today: str,
) -> tuple[int, bool]:
    """Vérifie le changement de jour : consomme un gel de série si exactement 1 jour a été manqué."""
    if not last_active_on or last_active_on == today:
        return streak_days, False
    try:
        gap = (date.fromisoformat(today) - date.fromisoformat(last_active_on)).days
    except ValueError:
        return 0, False
    if gap <= 1:
        return streak_days, False
    if gap == 2 and int(state.get("streak_freezes", 0)) > 0:
        state["streak_freezes"] = int(state["streak_freezes"]) - 1
        return streak_days, True
    return 0, False


def record_activity(
    state: dict[str, Any],
    *,
    xp_today: int,
    xp_total: int,
    streak_days: int,
    cards_total: int,
    event: str,
    score_pct: int = 0,
    lesson_kind: str = "",
) -> dict[str, Any]:
    """Met à jour les quêtes et débloque les badges suite à un événement (`lesson`, `card`, `conversation`)."""
    quests = [dict(q) for q in (state.get("quests") or [])]
    for q in quests:
        if q.get("id") == "xp_daily":
            q["progress"] = min(int(q["target"]), int(xp_today))
        elif q.get("id") == "cards_5" and event == "card":
            q["progress"] = min(int(q["target"]), int(q.get("progress", 0)) + 1)
        elif q.get("id") == "activity_1" and event in {"lesson", "conversation"}:
            q["progress"] = min(int(q["target"]), int(q.get("progress", 0)) + 1)
    state["quests"] = quests

    badges = set(state.get("badges") or [])
    if event == "lesson":
        badges.add("first_lesson")
        if lesson_kind == "shadowing":
            badges.add("shadowing_1")
        if score_pct >= 100:
            badges.add("first_perfect")
    elif event == "conversation":
        badges.add("first_conv")
    if cards_total >= 25:
        badges.add("words_25")
    if cards_total >= 100:
        badges.add("words_100")
    if streak_days >= 3:
        badges.add("streak_3")
    if streak_days >= 7:
        badges.add("streak_7")
    if xp_total >= 500:
        badges.add("xp_500")
    state["badges"] = sorted(badges)

    # Réviser une carte recharge 1 cœur gratuitement (jamais bloquant)
    if event == "card" and int(state.get("hearts", MAX_HEARTS)) < MAX_HEARTS:
        state["hearts"] = min(MAX_HEARTS, int(state["hearts"]) + 1)
    return state


def claim_quest(state: dict[str, Any], quest_id: str) -> tuple[dict[str, Any], int]:
    """Réclame une quête terminée : renvoie `(state, reward_xp)` et ajoute 1 coffre."""
    quests = [dict(q) for q in (state.get("quests") or [])]
    reward = 0
    found = False
    for q in quests:
        if q.get("id") == quest_id:
            found = True
            if q.get("claimed"):
                raise ValueError("Quête déjà réclamée aujourd'hui.")
            if int(q.get("progress", 0)) < int(q.get("target", 1)):
                raise ValueError("Quête non terminée.")
            q["claimed"] = True
            reward = int(q.get("reward_xp", 15))
            state["unopened_chests"] = int(state.get("unopened_chests", 0)) + 1
            break
    if not found:
        raise ValueError("Quête introuvable.")
    state["quests"] = quests
    return state, reward


def open_chest(state: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """Ouvre un coffre : alterne de façon déterministe entre +25 XP et +1 gel de série."""
    unopened = int(state.get("unopened_chests", 0))
    if unopened <= 0:
        raise ValueError("Aucun coffre à ouvrir pour l'instant.")
    opened = int(state.get("chests_opened", 0)) + 1
    state["unopened_chests"] = unopened - 1
    state["chests_opened"] = opened
    badges = set(state.get("badges") or [])
    badges.add("quest_claimer")
    state["badges"] = sorted(badges)

    if opened % 2 == 0 and int(state.get("streak_freezes", 0)) < MAX_FREEZES:
        state["streak_freezes"] = int(state.get("streak_freezes", 0)) + 1
        return state, {"kind": "streak_freeze", "amount": 1, "label": "+1 gel de série"}
    return state, {"kind": "xp", "amount": 25, "label": "+25 XP bonus"}


def spend_heart(state: dict[str, Any], *, now: datetime | None = None) -> dict[str, Any]:
    ts = now or datetime.now(timezone.utc)
    hearts = int(state.get("hearts", MAX_HEARTS))
    if hearts > 0:
        state["hearts"] = hearts - 1
        if hearts == MAX_HEARTS:
            state["hearts_updated_at"] = ts.timestamp()
    return state


def serialize_gamification(
    raw: dict[str, Any] | None,
    *,
    xp_total: int,
    daily_goal_xp: int,
    now: datetime | None = None,
) -> dict[str, Any]:
    ts = now or datetime.now(timezone.utc)
    state = ensure_gamification_state(raw, daily_goal_xp=daily_goal_xp, now=ts)
    hearts = int(state["hearts"])
    next_heart_sec = 0
    if hearts < MAX_HEARTS:
        elapsed = max(0.0, ts.timestamp() - float(state["hearts_updated_at"]))
        next_heart_sec = max(1, int(HEART_RECHARGE_SECONDS - (elapsed % HEART_RECHARGE_SECONDS)))
    unlocked = set(state["badges"])
    return {
        "xp_level": 1 + max(0, int(xp_total)) // XP_PER_LEVEL,
        "xp_in_level": max(0, int(xp_total)) % XP_PER_LEVEL,
        "xp_next_level": XP_PER_LEVEL,
        "hearts": hearts,
        "max_hearts": MAX_HEARTS,
        "next_heart_seconds": next_heart_sec,
        "streak_freezes": int(state["streak_freezes"]),
        "max_freezes": MAX_FREEZES,
        "unopened_chests": int(state["unopened_chests"]),
        "quests": state["quests"],
        "badges": [
            {"id": b["id"], "label": b["label"], "desc": b["desc"], "unlocked": b["id"] in unlocked}
            for b in BADGE_CATALOG
        ],
    }
