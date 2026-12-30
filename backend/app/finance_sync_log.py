"""Journal temps réel structuré des synchronisations Finance (ring-buffer RAM + résumé).

Module Sprout isolé :
- Conserve en RAM les 300 derniers événements horodatés (`info` / `success` / `warning` / `error`)
  pour alimenter la fenêtre « Moniteur & Journal de Synchronisation » sans surcharger SQLite.
- Déduplique les messages consécutifs strictement identiques (même phase, niveau, message) pour
  éviter le bruit lors des boucles de progression répétitives.
- Thread-safe (`threading.Lock`) afin de pouvoir être appelé aussi bien depuis la boucle asyncio
  que depuis `run_in_finance_worker` (threads).
"""

from __future__ import annotations

import collections
import datetime
import threading
from typing import Any

_MAX_EVENTS = 300
_ALLOWED_LEVELS = frozenset({"info", "success", "warning", "error"})

_LOCK = threading.Lock()
_SEQ = 0
_EVENTS: collections.deque[dict[str, Any]] = collections.deque(maxlen=_MAX_EVENTS)


def _now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def append_sync_log(
    message: str,
    *,
    level: str = "info",
    phase: str = "sync",
    detail: str | None = None,
    dedupe: bool = True,
) -> dict[str, Any] | None:
    """Enregistre un événement horodaté dans le ring-buffer de synchro Finance."""
    global _SEQ
    clean_msg = (message or "").strip()
    if not clean_msg:
        return None
    clean_level = level if level in _ALLOWED_LEVELS else "info"
    clean_phase = (phase or "sync").strip()[:48] or "sync"
    clean_detail = (detail or "").strip()[:500] or None

    with _LOCK:
        if dedupe and _EVENTS:
            last = _EVENTS[-1]
            if (
                last.get("message") == clean_msg
                and last.get("level") == clean_level
                and last.get("phase") == clean_phase
                and last.get("detail") == clean_detail
            ):
                last["ts"] = _now_iso()
                return dict(last)

        _SEQ += 1
        entry: dict[str, Any] = {
            "id": _SEQ,
            "ts": _now_iso(),
            "level": clean_level,
            "phase": clean_phase,
            "message": clean_msg[:300],
            "detail": clean_detail,
        }
        _EVENTS.append(entry)
        return dict(entry)


def get_sync_logs(
    *,
    limit: int = 200,
    level: str = "all",
    after_id: int = 0,
) -> list[dict[str, Any]]:
    """Retourne les événements récents (ordre chronologique croissant), filtrables par niveau et `after_id`."""
    safe_limit = max(1, min(_MAX_EVENTS, int(limit or 200)))
    clean_level = (level or "all").strip().lower()
    min_id = max(0, int(after_id or 0))

    with _LOCK:
        items = list(_EVENTS)

    if min_id > 0:
        items = [e for e in items if int(e.get("id") or 0) > min_id]
    if clean_level in _ALLOWED_LEVELS:
        items = [e for e in items if e.get("level") == clean_level]

    if len(items) > safe_limit:
        items = items[-safe_limit:]
    return [dict(e) for e in items]


def get_sync_log_counts() -> dict[str, int]:
    """Retourne les compteurs par gravité pour badge/pastille dans l'interface."""
    with _LOCK:
        items = list(_EVENTS)
    errors = sum(1 for e in items if e.get("level") == "error")
    warnings = sum(1 for e in items if e.get("level") == "warning")
    successes = sum(1 for e in items if e.get("level") == "success")
    return {
        "total": len(items),
        "errors": errors,
        "warnings": warnings,
        "successes": successes,
    }


def clear_sync_logs() -> int:
    """Vide le journal en mémoire et retourne le nombre d'événements supprimés."""
    with _LOCK:
        n = len(_EVENTS)
        _EVENTS.clear()
        return n
