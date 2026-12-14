"""Limiteur de débit par fenêtre glissante en mémoire bornée pour les routes Flashback."""

from __future__ import annotations

import math
import threading
import time
from collections import deque

from fastapi import HTTPException, Request, status

_MAX_TRACKED_BUCKETS = 10_000


class SlidingWindowRateLimiter:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = {}

    def check(
        self,
        *,
        bucket_key: str,
        max_requests: int,
        window_seconds: float,
        now: float | None = None,
    ) -> tuple[bool, int]:
        ts = time.monotonic() if now is None else now
        cutoff = ts - window_seconds
        with self._lock:
            if len(self._buckets) >= _MAX_TRACKED_BUCKETS and bucket_key not in self._buckets:
                stale_keys = [k for k, q in self._buckets.items() if not q or q[-1] <= cutoff]
                for k in stale_keys:
                    del self._buckets[k]
                if len(self._buckets) >= _MAX_TRACKED_BUCKETS:
                    oldest_key = next(iter(self._buckets))
                    del self._buckets[oldest_key]

            q = self._buckets.setdefault(bucket_key, deque())
            while q and q[0] <= cutoff:
                q.popleft()

            if len(q) >= max_requests:
                retry_after = max(1, math.ceil((q[0] + window_seconds) - ts))
                return False, retry_after

            q.append(ts)
            return True, 0


def enforce_rate_limit(
    request: Request,
    *,
    scope: str,
    subject_key: str,
    max_requests: int,
    window_seconds: float,
) -> None:
    limiter: SlidingWindowRateLimiter | None = getattr(request.app.state, "fb_rate_limiter", None)
    if limiter is None:
        limiter = SlidingWindowRateLimiter()
        request.app.state.fb_rate_limiter = limiter
    allowed, retry_after = limiter.check(
        bucket_key=f"{scope}:{subject_key}",
        max_requests=max_requests,
        window_seconds=window_seconds,
    )
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Trop de requêtes effectuées. Merci de patienter quelques instants.",
            headers={"Retry-After": str(retry_after)},
        )
