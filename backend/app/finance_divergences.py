"""Moteur Python pur de détection causale des divergences prix / oscillateurs (Module Sprout).

Détecte sans aucune dépendance externe (ni NumPy, ni Pandas, 0 crédit API, 100 % hors-ligne) :
- Divergences positives régulières (`+2`, retournement haussier : prix Lower Low + oscillateur Higher Low)
- Divergences négatives régulières (`-2`, retournement baissier : prix Higher High + oscillateur Lower High)
- Divergences positives cachées (`+1`, continuation haussière : prix Higher Low + oscillateur Lower Low)
- Divergences négatives cachées (`-1`, continuation baissière : prix Lower High + oscillateur Higher High)

Invariant causal (`ADR-0012`) :
Un pivot situé à la barre `p` avec une fenêtre de confirmation droite `pivot_right` n'est
observable qu'à partir de `confirm_index = p + pivot_right`. La tolérance d'alignement local
entre l'extrémum de prix et l'extrémum de l'oscillateur est bornée à `<= pivot_right` afin
d'interdire toute fuite du futur dans le Screener, le Backtester et le Mode Jeu.
"""

from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Mapping, Sequence

Num = float | None

SIGNAL_BULL_REGULAR = 2
SIGNAL_BULL_HIDDEN = 1
SIGNAL_NONE = 0
SIGNAL_BEAR_HIDDEN = -1
SIGNAL_BEAR_REGULAR = -2

MIN_HISTORY_BARS = 30
_LOS_REL_TOLERANCE = 0.03


@dataclass(frozen=True)
class DivergenceConfig:
    """Paramètres immuables de détection des divergences par pivots causaux."""

    pivot_left: int = 5
    pivot_right: int = 2
    min_bars: int = 5
    max_bars: int = 60
    max_pivot_steps: int = 3
    pivot_source: str = "hl"  # "hl" (mèches High/Low) ou "close"
    align_tolerance: int = 1
    check_line_of_sight: bool = True
    include_hidden: bool = True
    min_osc_delta: float = 0.0
    extreme_low: float | None = None
    extreme_high: float | None = None


@dataclass(frozen=True)
class DetectedDivergence:
    """Figure de divergence validée entre deux pivots `p1 < p2`."""

    kind: str  # "bullish_regular" | "bearish_regular" | "bullish_hidden" | "bearish_hidden"
    signal: int  # +2 | -2 | +1 | -1
    p1: int
    p2: int
    confirm_index: int
    price1: float
    price2: float
    osc_idx1: int
    osc_idx2: int
    osc1: float
    osc2: float
    strength: float


@dataclass(frozen=True)
class _PricePivot:
    index: int
    price: float
    confirm_index: int


def _is_finite(val: Num) -> bool:
    return val is not None and not isinstance(val, bool) and math.isfinite(val)


def _sanitized_bounds(cfg: DivergenceConfig) -> tuple[int, int, int, int, int]:
    left = max(1, min(50, int(cfg.pivot_left)))
    right = max(1, min(30, int(cfg.pivot_right)))
    tol = max(0, min(int(cfg.align_tolerance), right))
    min_b = max(2, int(cfg.min_bars))
    max_b = max(min_b + 1, int(cfg.max_bars))
    return left, right, tol, min_b, max_b


def _find_price_pivots(
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    cfg: DivergenceConfig,
) -> tuple[list[_PricePivot], list[_PricePivot]]:
    """Extrait en une passe tous les pivots bas et hauts confirmés (`p + pivot_right < n`)."""
    n = min(len(highs), len(lows), len(closes))
    left, right, _, _, _ = _sanitized_bounds(cfg)
    if n <= left + right:
        return [], []

    use_close = cfg.pivot_source.strip().lower() == "close"
    src_low = closes if use_close else lows
    src_high = closes if use_close else highs

    pivot_lows: list[_PricePivot] = []
    pivot_highs: list[_PricePivot] = []

    for p in range(left, n - right):
        lv = src_low[p]
        if _is_finite(lv):
            if _is_pivot_low(src_low, p, left, right, float(lv)):
                pivot_lows.append(_PricePivot(p, float(lv), p + right))

        hv = src_high[p]
        if _is_finite(hv):
            if _is_pivot_high(src_high, p, left, right, float(hv)):
                pivot_highs.append(_PricePivot(p, float(hv), p + right))

    return pivot_lows, pivot_highs


def _is_pivot_low(src: Sequence[float], p: int, left: int, right: int, val: float) -> bool:
    strictly_lower_seen = False
    for j in range(p - left, p):
        v = src[j]
        if not _is_finite(v) or float(v) < val:
            return False
        if float(v) > val:
            strictly_lower_seen = True
    if not strictly_lower_seen:
        return False
    for j in range(p + 1, p + right + 1):
        v = src[j]
        if not _is_finite(v) or float(v) <= val:
            return False
    return True


def _is_pivot_high(src: Sequence[float], p: int, left: int, right: int, val: float) -> bool:
    strictly_higher_seen = False
    for j in range(p - left, p):
        v = src[j]
        if not _is_finite(v) or float(v) > val:
            return False
        if float(v) < val:
            strictly_higher_seen = True
    if not strictly_higher_seen:
        return False
    for j in range(p + 1, p + right + 1):
        v = src[j]
        if not _is_finite(v) or float(v) >= val:
            return False
    return True


def _anchor_oscillator_extremum(
    osc: Sequence[Num],
    center: int,
    tol: int,
    confirm_idx: int,
    *,
    is_low: bool,
) -> tuple[int, float] | None:
    """Ancre l'extrémum local de l'oscillateur dans `[center - tol, min(confirm_idx, center + tol)]`."""
    lo = max(0, center - tol)
    hi = min(len(osc) - 1, confirm_idx, center + tol)
    best_idx: int | None = None
    best_val: float | None = None
    for idx in range(lo, hi + 1):
        raw = osc[idx]
        if raw is None or isinstance(raw, bool) or not math.isfinite(raw):
            continue
        val = float(raw)
        if best_val is None or best_idx is None:
            best_idx, best_val = idx, val
            continue
        better = val < best_val if is_low else val > best_val
        same_closer = val == best_val and abs(idx - center) < abs(best_idx - center)
        if better or same_closer:
            best_idx, best_val = idx, val
    if best_idx is None or best_val is None:
        return None
    return best_idx, best_val


def _passes_line_of_sight(
    series: Sequence[Num],
    i1: int,
    v1: float,
    i2: int,
    v2: float,
    span_scale: float,
    *,
    is_trough: bool,
) -> bool:
    """Vérifie qu'aucun point intermédiaire ne casse franchement le segment `(i1, v1) -> (i2, v2)`."""
    dx = i2 - i1
    if dx <= 1:
        return True
    eps = _LOS_REL_TOLERANCE * max(span_scale, 1e-9)
    slope = (v2 - v1) / float(dx)
    for k in range(i1 + 1, i2):
        vk = series[k]
        if vk is None or isinstance(vk, bool) or not math.isfinite(vk):
            continue
        val = float(vk)
        interp = v1 + slope * float(k - i1)
        if is_trough and val < interp - eps:
            return False
        if not is_trough and val > interp + eps:
            return False
    return True


def _local_osc_span(osc: Sequence[Num], i1: int, i2: int, fallback_ref: float) -> float:
    lo = max(0, min(i1, i2))
    hi = min(len(osc) - 1, max(i1, i2))
    vals = [
        float(v)
        for v in osc[lo : hi + 1]
        if v is not None and not isinstance(v, bool) and math.isfinite(v)
    ]
    raw_span = (max(vals) - min(vals)) if len(vals) >= 2 else 0.0
    return max(raw_span, abs(fallback_ref) * 1e-3, 1e-6)


def _evaluate_pivot_chain(
    pivots: Sequence[_PricePivot],
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    osc: Sequence[Num],
    cfg: DivergenceConfig,
    *,
    is_low: bool,
) -> list[DetectedDivergence]:
    """Compare chaque pivot confirmé à ses `max_pivot_steps` prédécesseurs pour qualifier une divergence."""
    _, _, tol, min_b, max_b = _sanitized_bounds(cfg)
    max_steps = max(1, min(8, int(cfg.max_pivot_steps)))
    anchored: list[tuple[_PricePivot, int, float]] = []
    for piv in pivots:
        anc = _anchor_oscillator_extremum(osc, piv.index, tol, piv.confirm_index, is_low=is_low)
        if anc is not None:
            anchored.append((piv, anc[0], anc[1]))

    found: list[DetectedDivergence] = []
    for idx2 in range(1, len(anchored)):
        piv2, oi2, ov2 = anchored[idx2]
        start_step = max(0, idx2 - max_steps)
        for idx1 in range(idx2 - 1, start_step - 1, -1):
            piv1, oi1, ov1 = anchored[idx1]
            bar_span = piv2.index - piv1.index
            if bar_span < min_b or oi2 <= oi1:
                continue
            if bar_span > max_b:
                break

            kind, sig = _classify_pair(
                piv1.price,
                piv2.price,
                ov1,
                ov2,
                cfg,
                is_low=is_low,
            )
            if sig == SIGNAL_NONE:
                continue

            p_span = max(
                max(highs[piv1.index : piv2.index + 1]) - min(lows[piv1.index : piv2.index + 1]),
                abs(piv1.price) * 1e-4,
                1e-9,
            )
            o_span = _local_osc_span(osc, oi1, oi2, ov1)

            if cfg.check_line_of_sight:
                if not _passes_line_of_sight(
                    closes, piv1.index, piv1.price, piv2.index, piv2.price, p_span, is_trough=is_low
                ):
                    continue
                if not _passes_line_of_sight(osc, oi1, ov1, oi2, ov2, o_span, is_trough=is_low):
                    continue

            p_rel = min(1.0, (abs(piv2.price - piv1.price) / p_span) * 1.5)
            o_rel = min(1.0, (abs(ov2 - ov1) / o_span) * 1.5)
            strength = round(max(0.05, min(1.0, 0.5 * p_rel + 0.5 * o_rel)), 3)

            found.append(
                DetectedDivergence(
                    kind=kind,
                    signal=sig,
                    p1=piv1.index,
                    p2=piv2.index,
                    confirm_index=piv2.confirm_index,
                    price1=piv1.price,
                    price2=piv2.price,
                    osc_idx1=oi1,
                    osc_idx2=oi2,
                    osc1=ov1,
                    osc2=ov2,
                    strength=strength,
                )
            )
            break
    return found


def _classify_pair(
    price1: float,
    price2: float,
    osc1: float,
    osc2: float,
    cfg: DivergenceConfig,
    *,
    is_low: bool,
) -> tuple[str, int]:
    delta = max(0.0, float(cfg.min_osc_delta))
    if is_low:
        if cfg.extreme_low is not None and min(osc1, osc2) > cfg.extreme_low:
            return "", SIGNAL_NONE
        if price2 < price1 and osc2 > osc1 + delta:
            return "bullish_regular", SIGNAL_BULL_REGULAR
        if cfg.include_hidden and price2 > price1 and osc2 < osc1 - delta:
            return "bullish_hidden", SIGNAL_BULL_HIDDEN
        return "", SIGNAL_NONE

    if cfg.extreme_high is not None and max(osc1, osc2) < cfg.extreme_high:
        return "", SIGNAL_NONE
    if price2 > price1 and osc2 < osc1 - delta:
        return "bearish_regular", SIGNAL_BEAR_REGULAR
    if cfg.include_hidden and price2 < price1 and osc2 > osc1 + delta:
        return "bearish_hidden", SIGNAL_BEAR_HIDDEN
    return "", SIGNAL_NONE


def detect_oscillator_divergences(
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    osc: Sequence[Num],
    config: DivergenceConfig | None = None,
) -> list[DetectedDivergence]:
    """Détecte toutes les divergences confirmées entre le prix et la série `osc`."""
    n = min(len(highs), len(lows), len(closes), len(osc))
    if n < 10:
        return []
    cfg = config or DivergenceConfig()
    h_s, l_s, c_s, o_s = highs[:n], lows[:n], closes[:n], osc[:n]
    pivot_lows, pivot_highs = _find_price_pivots(h_s, l_s, c_s, cfg)
    bulls = _evaluate_pivot_chain(pivot_lows, h_s, l_s, c_s, o_s, cfg, is_low=True)
    bears = _evaluate_pivot_chain(pivot_highs, h_s, l_s, c_s, o_s, cfg, is_low=False)
    merged = bulls + bears
    merged.sort(key=lambda d: (d.confirm_index, abs(d.signal), d.strength))
    return merged


def _prefer_signal(current: int, candidate: int) -> int:
    """Arbitre deux signaux sur la même bougie : divergence régulière (`±2`) prioritaire sur cachée (`±1`)."""
    if current == SIGNAL_NONE:
        return candidate
    if abs(candidate) > abs(current):
        return candidate
    return current


def build_causal_divergence_series(
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    osc: Sequence[Num],
    config: DivergenceConfig | None = None,
    *,
    hold_bars: int = 1,
) -> list[int | None]:
    """Construit une série causale alignée sur `closes` (zéro look-ahead).

    - Avant que l'oscillateur ne dispose d'une première valeur valide : `None`.
    - À partir de `confirm_index = p2 + pivot_right` (et pendant `hold_bars` barres vers l'avant uniquement) :
      émet `+2` (positive régulière), `+1` (positive cachée), `-1` (négative cachée) ou `-2` (négative régulière).
    - Partout ailleurs après l'amorçage : `0`.
    """
    n = min(len(highs), len(lows), len(closes), len(osc))
    if n == 0:
        return []
    first_valid = next((i for i in range(n) if _is_finite(osc[i])), None)
    if first_valid is None:
        return [None] * n

    out: list[int | None] = [None if i < first_valid else SIGNAL_NONE for i in range(n)]
    span = max(1, min(20, int(hold_bars)))
    divs = detect_oscillator_divergences(highs[:n], lows[:n], closes[:n], osc[:n], config)
    for div in divs:
        for t in range(div.confirm_index, min(n, div.confirm_index + span)):
            prev = out[t]
            out[t] = _prefer_signal(SIGNAL_NONE if prev is None else prev, div.signal)
    return out


def recent_divergence_signal(
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    osc: Sequence[Num] | None,
    *,
    freshness_bars: int = 5,
    config: DivergenceConfig | None = None,
) -> int | None:
    """Retourne le signal de divergence le plus récent et significatif sur les `freshness_bars` dernières barres."""
    if osc is None:
        return None
    n = min(len(highs), len(lows), len(closes), len(osc))
    if n < MIN_HISTORY_BARS:
        return None
    valid_count = sum(1 for v in osc[:n] if _is_finite(v))
    if valid_count < 12:
        return None

    cfg = config or DivergenceConfig()
    _, right, _, _, max_b = _sanitized_bounds(cfg)
    fresh = max(1, int(freshness_bars))
    tail_len = min(n, max_b * 2 + right + fresh + 20)
    offset = n - tail_len

    divs = detect_oscillator_divergences(
        highs[offset:n],
        lows[offset:n],
        closes[offset:n],
        osc[offset:n],
        cfg,
    )
    return _pick_recent_signal(divs, tail_len, fresh)


def _pick_recent_signal(divs: Sequence[DetectedDivergence], length: int, freshness_bars: int) -> int:
    cutoff = max(0, length - max(1, freshness_bars))
    recent = [d for d in divs if d.confirm_index >= cutoff]
    if not recent:
        return SIGNAL_NONE
    # Priorité : divergence régulière (`|2|`) avant cachée (`|1|`), puis la plus récente.
    best = max(recent, key=lambda d: (abs(d.signal), d.confirm_index, d.strength))
    return best.signal


def compute_multi_oscillator_divergences(
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    oscillators: Mapping[str, Sequence[Num] | None],
    *,
    freshness_bars: int = 5,
    config: DivergenceConfig | None = None,
) -> dict[str, int | None]:
    """Évalue en une seule passe de pivots prix les signaux de divergence de plusieurs oscillateurs.

    Optimisé pour le Screener (~30 000 titres × 4 unités) : factorise `_find_price_pivots` sur la
    queue utile et calcule `div_bull_count` (oscillateurs en `+2`) et `div_bear_count` (oscillateurs en `-2`).
    """
    n = min(len(highs), len(lows), len(closes))
    out: dict[str, int | None] = {k: None for k in oscillators}
    out["div_bull_count"] = None
    out["div_bear_count"] = None
    if n < MIN_HISTORY_BARS:
        return out

    cfg = config or DivergenceConfig()
    _, right, _, _, max_b = _sanitized_bounds(cfg)
    fresh = max(1, int(freshness_bars))
    tail_len = min(n, max_b * 2 + right + fresh + 20)
    offset = n - tail_len

    h_tail = highs[offset:n]
    l_tail = lows[offset:n]
    c_tail = closes[offset:n]
    pivot_lows, pivot_highs = _find_price_pivots(h_tail, l_tail, c_tail, cfg)

    bull_regular_count = 0
    bear_regular_count = 0
    evaluated_any = False

    for key, series in oscillators.items():
        if series is None or len(series) < n:
            out[key] = None
            continue
        o_tail = series[offset:n]
        if sum(1 for v in o_tail if _is_finite(v)) < 12:
            out[key] = None
            continue
        evaluated_any = True
        bulls = _evaluate_pivot_chain(pivot_lows, h_tail, l_tail, c_tail, o_tail, cfg, is_low=True)
        bears = _evaluate_pivot_chain(pivot_highs, h_tail, l_tail, c_tail, o_tail, cfg, is_low=False)
        sig = _pick_recent_signal(bulls + bears, tail_len, fresh)
        out[key] = sig
        if sig == SIGNAL_BULL_REGULAR:
            bull_regular_count += 1
        elif sig == SIGNAL_BEAR_REGULAR:
            bear_regular_count += 1

    if evaluated_any:
        out["div_bull_count"] = bull_regular_count
        out["div_bear_count"] = bear_regular_count
    return out
