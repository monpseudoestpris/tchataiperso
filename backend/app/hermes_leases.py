"""Gestion des baux temporaires de mission Hermes Gateway (couche Domaine).

Extrait de `routers/hermes_mcp.py` pour maintenir une dépendance strictement
unidirectionnelle (`Routers -> Domain`) et borner le registre mémoire.
"""

from __future__ import annotations

import hmac
import secrets
import time
from dataclasses import dataclass, field
from typing import Any

_LEASE_TTL_SECONDS = 300.0
_MAX_ACTIVE_LEASES = 512


@dataclass
class GatewayMissionLease:
    session_id: str
    user_id: str
    allowed_permissions: set[str]
    model: str | None = None
    mission_token: str = field(default_factory=lambda: secrets.token_urlsafe(32))
    created_pages: list[dict[str, Any]] = field(default_factory=list)
    studio_actions: list[dict[str, Any]] = field(default_factory=list)
    created_at: float = field(default_factory=time.monotonic)


_ACTIVE_LEASES: dict[str, GatewayMissionLease] = {}


def _prune_expired_leases() -> None:
    now_ts = time.monotonic()
    expired = [sid for sid, lease in _ACTIVE_LEASES.items() if (now_ts - lease.created_at) > _LEASE_TTL_SECONDS]
    for sid in expired:
        _ACTIVE_LEASES.pop(sid, None)


def register_gateway_mission_lease(
    session_id: str,
    user_id: str,
    allowed_permissions: set[str],
    model: str | None = None,
) -> GatewayMissionLease:
    _prune_expired_leases()
    if session_id not in _ACTIVE_LEASES and len(_ACTIVE_LEASES) >= _MAX_ACTIVE_LEASES:
        oldest_sid = min(_ACTIVE_LEASES, key=lambda sid: _ACTIVE_LEASES[sid].created_at)
        _ACTIVE_LEASES.pop(oldest_sid, None)
    lease = GatewayMissionLease(
        session_id=session_id,
        user_id=user_id,
        allowed_permissions=set(allowed_permissions),
        model=model,
    )
    _ACTIVE_LEASES[session_id] = lease
    return lease


def unregister_gateway_mission_lease(
    session_id: str,
    *,
    expected_token: str | None = None,
) -> list[dict[str, Any]]:
    existing = _ACTIVE_LEASES.get(session_id)
    if existing is None:
        return []
    if expected_token and existing.mission_token != expected_token:
        return []
    lease = _ACTIVE_LEASES.pop(session_id, None)
    return list(lease.created_pages) if lease else []


def pop_gateway_mission_artifacts(
    session_id: str,
    *,
    expected_token: str | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    existing = _ACTIVE_LEASES.get(session_id)
    if existing is None:
        return [], []
    if expected_token and existing.mission_token != expected_token:
        return [], []
    lease = _ACTIVE_LEASES.pop(session_id, None)
    if lease is None:
        return [], []
    return list(lease.created_pages), list(lease.studio_actions)


def resolve_gateway_mission_lease(
    session_id: str | None,
    mission_token: str | None = None,
    *,
    require_token: bool = False,
) -> GatewayMissionLease | None:
    """Résout strictement le bail de mission correspondant à `session_id` (aucun repli inter-utilisateur)."""
    _prune_expired_leases()
    clean_sid = (session_id or "").strip()
    if not clean_sid:
        return None
    lease = _ACTIVE_LEASES.get(clean_sid)
    if lease is None:
        return None
    if require_token:
        clean_token = (mission_token or "").strip()
        if not clean_token or not hmac.compare_digest(lease.mission_token, clean_token):
            return None
    return lease
