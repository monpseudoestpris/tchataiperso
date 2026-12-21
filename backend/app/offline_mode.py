"""Gestion centralisée du Mode Hors-Ligne utilisateur global de clAIr.

Le Mode Hors-Ligne est déclenché explicitement par l'utilisateur (zéro sonde réseau).
Lorsqu'il est actif :
- l'état est persisté atomiquement dans `<app_data_dir>/offline_mode.json` ;
- chaque instance `app_data_dir` (notamment `tmp_path` sous `pytest`) est strictement isolée ;
- l'en-tête HTTP `X-Clair-Offline: 1` active également la protection pour la requête courante ;
- tous les adaptateurs IA / Web externes lèvent immédiatement `OfflineModeError` (`HTTP 503`).
"""

from __future__ import annotations

from contextlib import contextmanager
from contextvars import ContextVar
import json
import os
from pathlib import Path
import threading
import time
from typing import Any, Iterator

from fastapi import Depends, Request

from .deps import get_settings
from .google_cloud import ProviderError


OFFLINE_ERROR_CODE = "OFFLINE_MODE"
_OFFLINE_FILENAME = "offline_mode.json"

_REQUEST_OFFLINE_HEADER: ContextVar[bool] = ContextVar("clair_request_offline_header", default=False)
_LOCK = threading.Lock()
_CACHE_BY_DIR: dict[Path, tuple[bool, float | None]] = {}
_HOST_UNREACHABLE_UNTIL: dict[str, float] = {}
_HOST_CIRCUIT_BREAKER_SEC = 30.0


def is_host_temporarily_unreachable(host: str) -> bool:
    """Retourne `True` si l'hôte externe vient d'échouer en connexion (circuit-breaker 30 s)."""
    key = (host or "").strip().lower()
    if not key:
        return False
    now_mono = time.monotonic()
    with _LOCK:
        until = _HOST_UNREACHABLE_UNTIL.get(key, 0.0)
        if until <= now_mono:
            _HOST_UNREACHABLE_UNTIL.pop(key, None)
            return False
        return True


def record_host_unreachable(host: str, ttl_seconds: float = _HOST_CIRCUIT_BREAKER_SEC) -> None:
    """Marque un hôte externe comme temporairement injoignable après ConnectError/ConnectTimeout."""
    key = (host or "").strip().lower()
    if not key:
        return
    with _LOCK:
        _HOST_UNREACHABLE_UNTIL[key] = time.monotonic() + max(5.0, float(ttl_seconds))


def record_host_reachable(host: str) -> None:
    """Réinitialise le circuit-breaker dès qu'un hôte externe répond."""
    key = (host or "").strip().lower()
    if not key:
        return
    with _LOCK:
        _HOST_UNREACHABLE_UNTIL.pop(key, None)


def reset_host_circuit_breaker() -> None:
    """Réinitialise le circuit-breaker (tests)."""
    with _LOCK:
        _HOST_UNREACHABLE_UNTIL.clear()


class OfflineModeError(ProviderError):
    """Erreur levée lorsqu'une opération IA ou réseau externe est invoquée en Mode Hors-Ligne."""

    def __init__(self, message: str | None = None) -> None:
        super().__init__(
            message
            or "Mode Hors-Ligne actif : cette fonctionnalité nécessite Internet ou un modèle IA distant."
        )
        self.code = OFFLINE_ERROR_CODE


def _resolve_data_dir(settings: Any) -> Path | None:
    if settings is None:
        return None
    raw = getattr(settings, "app_data_dir", None)
    if raw is None:
        return None
    try:
        return Path(raw).resolve()
    except (TypeError, ValueError, OSError):
        return None


def _read_disk_state(data_dir: Path) -> tuple[bool, float | None]:
    target = data_dir / _OFFLINE_FILENAME
    if not target.is_file():
        return False, None
    try:
        payload = json.loads(target.read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError):
        return False, None
    if not isinstance(payload, dict):
        return False, None
    offline = bool(payload.get("offline", False))
    raw_ts = payload.get("updated_at")
    updated_at = float(raw_ts) if isinstance(raw_ts, (int, float)) and not isinstance(raw_ts, bool) else None
    return offline, updated_at


def _get_persisted_state(settings: Any) -> tuple[bool, float | None]:
    data_dir = _resolve_data_dir(settings)
    if data_dir is None:
        return False, None
    with _LOCK:
        cached = _CACHE_BY_DIR.get(data_dir)
        if cached is not None:
            return cached
        state = _read_disk_state(data_dir)
        _CACHE_BY_DIR[data_dir] = state
        return state


def is_offline_mode(settings: Any = None) -> bool:
    """Retourne `True` si l'utilisateur a activé le Mode Hors-Ligne (serveur ou en-tête requête)."""
    if _REQUEST_OFFLINE_HEADER.get():
        return True
    offline, _ = _get_persisted_state(settings)
    return offline


def get_offline_mode_payload(settings: Any) -> dict[str, Any]:
    """Retourne l'état sérialisable du Mode Hors-Ligne."""
    persisted_offline, updated_at = _get_persisted_state(settings)
    effective_offline = bool(persisted_offline or _REQUEST_OFFLINE_HEADER.get())
    return {
        "offline": effective_offline,
        "persisted_offline": persisted_offline,
        "updated_at": updated_at,
    }


def set_offline_mode(settings: Any, offline: bool) -> dict[str, Any]:
    """Persiste atomiquement le Mode Hors-Ligne dans `<app_data_dir>/offline_mode.json`."""
    flag = bool(offline)
    now_ts = time.time()
    data_dir = _resolve_data_dir(settings)
    if data_dir is not None:
        data_dir.mkdir(parents=True, exist_ok=True)
        target = data_dir / _OFFLINE_FILENAME
        tmp_path = data_dir / f".{_OFFLINE_FILENAME}.{os.getpid()}.{threading.get_ident()}.tmp"
        serialized = json.dumps({"offline": flag, "updated_at": now_ts}, indent=2)
        with tmp_path.open("w", encoding="utf-8") as fh:
            fh.write(serialized)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, target)
        with _LOCK:
            _CACHE_BY_DIR[data_dir] = (flag, now_ts)
    return {
        "offline": flag,
        "persisted_offline": flag,
        "updated_at": now_ts,
    }


@contextmanager
def request_offline_scope(header_value: str | None) -> Iterator[None]:
    """Active le contexte hors-ligne sur la requête courante si `X-Clair-Offline` vaut `1`/`true`."""
    normalized = (header_value or "").strip().lower()
    active = normalized in {"1", "true", "yes", "on"}
    token = _REQUEST_OFFLINE_HEADER.set(active)
    try:
        yield
    finally:
        _REQUEST_OFFLINE_HEADER.reset(token)


def assert_online_provider(settings: Any = None, feature: str = "Cette fonctionnalité") -> None:
    """Lève `OfflineModeError` immédiatement (`0 ms`) lorsque le Mode Hors-Ligne est actif."""
    if is_offline_mode(settings):
        raise OfflineModeError(
            f"Mode Hors-Ligne actif : {feature} est désactivé sans connexion réseau / IA."
        )


def require_online_mode(
    request: Request,
    settings: Any = Depends(get_settings),
) -> None:
    """Dépendance FastAPI bloquant en `HTTP 503 OFFLINE_MODE` les routes IA ou de synchro externe."""
    app_flag = bool(getattr(request.app.state, "offline_mode", False))
    if app_flag or is_offline_mode(settings):
        raise OfflineModeError(
            "Mode Hors-Ligne actif : les fonctions IA et synchronisations externes sont désactivées."
        )
