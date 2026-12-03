"""Processus worker OS dédié aux tâches CPU/SQLite lourdes du module Finance.

Isole complètement le GIL Python et l'utilisation CPU des reconstructions du Screener
et des écritures SQLite en masse hors du processus FastAPI principal (`clair-api`),
afin que les requêtes HTTP (`/api/auth/session`, `/api/health`, chat, SSE) restent
instantanées même pendant une synchronisation boursière complète.

Architecture :
- Contexte `spawn` (jamais `fork` depuis un serveur FastAPI multi-thread) pour éviter
  tout deadlock sur verrous SQLite/PostgreSQL/logging hérités.
- `max_workers=1` : sérialise naturellement les écritures SQLite lourdes du worker
  tout en laissant 100 % du processus API libre.
- Repli explicite vers `asyncio.to_thread` uniquement si l'appelant n'est pas
  sérialisable par `pickle` (ex. mock local dans les tests unitaires).
"""

from __future__ import annotations

import asyncio
import functools
import logging
import multiprocessing
import pickle
import threading
from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from typing import Any, Callable, TypeVar

_logger = logging.getLogger("uvicorn.error")

_T = TypeVar("_T")

_POOL_LOCK = threading.Lock()
_POOL: ProcessPoolExecutor | None = None


def _get_executor() -> ProcessPoolExecutor:
    """Retourne (ou crée paresseusement) le ProcessPoolExecutor `spawn` à 1 worker."""
    global _POOL
    with _POOL_LOCK:
        if _POOL is None:
            ctx = multiprocessing.get_context("spawn")
            _POOL = ProcessPoolExecutor(max_workers=1, mp_context=ctx)
        return _POOL


def _reset_broken_executor(broken: ProcessPoolExecutor) -> None:
    """Écarte un pool brisé afin que le prochain appel puisse recréer un worker sain."""
    global _POOL
    with _POOL_LOCK:
        if _POOL is broken:
            _POOL = None
    try:
        broken.shutdown(wait=False, cancel_futures=True)
    except Exception:
        pass


def shutdown_finance_worker(*, wait: bool = False) -> None:
    """Arrête proprement le processus worker Finance (appelé dans le lifespan FastAPI)."""
    global _POOL
    with _POOL_LOCK:
        pool = _POOL
        _POOL = None
    if pool is not None:
        try:
            pool.shutdown(wait=wait, cancel_futures=not wait)
        except Exception as exc:
            _logger.debug("Arrêt du worker Finance ignoré: %s", exc)


def _is_picklable_call(fn: Callable[..., Any], args: tuple[Any, ...], kwargs: dict[str, Any]) -> bool:
    """Vérifie avant soumission si `(fn, args, kwargs)` peut transiter vers le processus worker."""
    try:
        pickle.dumps((fn, args, kwargs))
        return True
    except (pickle.PicklingError, TypeError, AttributeError):
        return False


async def run_in_finance_worker(
    fn: Callable[..., _T],
    *args: Any,
    **kwargs: Any,
) -> _T:
    """Exécute `fn(*args, **kwargs)` dans le processus worker Finance isolé (propre GIL).

    Si la fonction ou ses arguments ne sont pas sérialisables (cas typique d'un mock
    local en test unitaire), bascule proprement vers `asyncio.to_thread`.
    """
    if not _is_picklable_call(fn, args, kwargs):
        return await asyncio.to_thread(fn, *args, **kwargs)

    loop = asyncio.get_running_loop()
    call = functools.partial(fn, *args, **kwargs) if kwargs else functools.partial(fn, *args)
    pool = _get_executor()
    try:
        return await loop.run_in_executor(pool, call)
    except BrokenProcessPool as exc:
        _logger.warning("Worker Finance interrompu (%s), recréation du processus…", exc)
        _reset_broken_executor(pool)
        fresh_pool = _get_executor()
        return await loop.run_in_executor(fresh_pool, call)
