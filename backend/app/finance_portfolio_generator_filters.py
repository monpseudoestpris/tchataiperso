"""Filtres qualité/scores, politique de dividendes et raccourci géographique Europe pour le Générateur de Portefeuilles.

Module Sprout purement fonctionnel (zéro I/O SQLite) raccordé à `finance_portfolio_builder.py`.
"""

from __future__ import annotations

import json
import math
from typing import Any


def _num(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def _clamp(v: float, lo: float = 0.0, hi: float = 100.0) -> float:
    return max(lo, min(hi, v))


def extract_scores_from_json(raw_scores_json: Any) -> dict[str, float | None]:
    """Extrait les scores Uncle Stock clés depuis `finance_screener_snapshots.scores_json`."""
    parsed: dict[str, Any] = {}
    if isinstance(raw_scores_json, dict):
        parsed = raw_scores_json
    elif isinstance(raw_scores_json, str) and raw_scores_json.strip():
        try:
            obj = json.loads(raw_scores_json)
            if isinstance(obj, dict):
                parsed = obj
        except ValueError:
            parsed = {}
    return {
        "uncle_stock_score": _num(parsed.get("uncle_stock_score")),
        "quality_score": _num(parsed.get("quality_score")),
        "financial_health_score": _num(parsed.get("financial_health_score")),
        "value_score": _num(parsed.get("value_score")),
        "piotroski_f_score": _num(parsed.get("piotroski_f_score")),
    }


def expand_zone_weights(
    raw_zones: dict[str, float] | None,
    *,
    universe_zone_counts: dict[str, int] | None = None,
    pea_only: bool = False,
) -> dict[str, float]:
    """Développe la clé ergonomique `europe` en (`eurozone`, `europe_ex_euro`) sans perte de précision."""
    if not raw_zones:
        return {}
    out: dict[str, float] = {}
    europe_val = 0.0
    for k, v in raw_zones.items():
        nv = _num(v)
        if nv is None or nv <= 0:
            continue
        if k == "europe":
            europe_val += nv
        else:
            out[k] = out.get(k, 0.0) + nv

    if europe_val > 0:
        if pea_only:
            out["eurozone"] = out.get("eurozone", 0.0) + europe_val * 0.85
            out["europe_ex_euro"] = out.get("europe_ex_euro", 0.0) + europe_val * 0.15
        else:
            counts = universe_zone_counts or {}
            ez_cnt = max(0, int(counts.get("eurozone", 0)))
            ex_cnt = max(0, int(counts.get("europe_ex_euro", 0)))
            if ez_cnt + ex_cnt > 0:
                ez_share = ez_cnt / (ez_cnt + ex_cnt)
                # Garder un plancher/plafond naturel si les deux sous-zones existent
                if ez_cnt > 0 and ex_cnt > 0:
                    ez_share = max(0.25, min(0.80, ez_share))
            else:
                ez_share = 0.68
            out["eurozone"] = out.get("eurozone", 0.0) + europe_val * ez_share
            out["europe_ex_euro"] = out.get("europe_ex_euro", 0.0) + europe_val * (1.0 - ez_share)
    return out


def aggregate_simple_zone_counts(zone_counts: dict[str, int]) -> dict[str, int]:
    """Regroupe les 5 zones canoniques en 4 grandes zones simples pour l'affichage ergonomique."""
    return {
        "europe": int(zone_counts.get("eurozone", 0)) + int(zone_counts.get("europe_ex_euro", 0)),
        "north_america": int(zone_counts.get("north_america", 0)),
        "asia_pacific": int(zone_counts.get("asia_pacific", 0)),
        "emerging_other": int(zone_counts.get("emerging_other", 0)),
    }


def passes_quality_and_policy_filters(
    item: dict[str, Any],
    *,
    min_uncle_score: float | None = None,
    min_ih_score: float | None = None,
    min_piotroski_f: float | None = None,
    min_quality_score: float | None = None,
    min_financial_health_score: float | None = None,
    min_value_score: float | None = None,
    min_mos_pct: float | None = None,
    max_pe_ttm: float | None = None,
    dividend_policy: str = "any",
    no_dividend_strict: bool = False,
    target_dividend_yield_pct: float | None = None,
) -> bool:
    """Vérifie qu'un titre respecte les seuils de qualité/valorisation et la politique de dividendes."""
    if min_uncle_score is not None:
        v = _num(item.get("uncle_stock_score"))
        if v is None or v < min_uncle_score:
            return False
    if min_ih_score is not None:
        v = _num(item.get("ih_score"))
        if v is None or v < min_ih_score:
            return False
    if min_piotroski_f is not None:
        v = _num(item.get("piotroski_f"))
        if v is None or v < min_piotroski_f:
            return False
    if min_quality_score is not None:
        v = _num(item.get("quality_score"))
        if v is None or v < min_quality_score:
            return False
    if min_financial_health_score is not None:
        v = _num(item.get("financial_health_score"))
        if v is None or v < min_financial_health_score:
            return False
    if min_value_score is not None:
        v = _num(item.get("value_score"))
        if v is None or v < min_value_score:
            return False
    if min_mos_pct is not None:
        v = _num(item.get("mos_intrinsic_pct"))
        if v is None or v < min_mos_pct:
            return False
    if max_pe_ttm is not None:
        pe = _num(item.get("pe_ttm")) or _num(item.get("pe_forward"))
        if pe is None or pe <= 0 or pe > max_pe_ttm:
            return False

    dy = _num(item.get("dividend_yield_pct")) or 0.0
    policy = (dividend_policy or "any").strip().lower()
    if policy == "no_dividend":
        cap = 0.05 if no_dividend_strict else 1.0
        if dy > cap:
            return False
    elif policy == "dividend":
        floor = 0.5
        if target_dividend_yield_pct is not None and target_dividend_yield_pct > 0:
            floor = max(0.5, target_dividend_yield_pct * 0.35)
        if dy < floor:
            return False
    return True


def eval_uncle_stock_score(row: dict[str, Any]) -> tuple[float, str | None]:
    """Critère pondérable basé sur l'Uncle Stock Score (/100)."""
    sc = _num(row.get("uncle_stock_score"))
    if sc is None:
        return 42.0, None
    val = _clamp(sc, 0.0, 100.0)
    if val >= 65.0:
        return val, f"Uncle {val:.0f}/100"
    return val, None


def eval_ih_score(row: dict[str, Any]) -> tuple[float, str | None]:
    """Critère pondérable basé sur l'IH Score (/9)."""
    ih = _num(row.get("ih_score"))
    if ih is None:
        return 42.0, None
    val = _clamp((ih / 9.0) * 100.0, 0.0, 100.0)
    if ih >= 6.0:
        return val, f"IH {ih:.1f}/9"
    return val, None


def eval_quality_health_score(row: dict[str, Any]) -> tuple[float, str | None]:
    """Critère combinant Quality Score (/100) et Financial Health (/100)."""
    q = _num(row.get("quality_score"))
    fh = _num(row.get("financial_health_score"))
    if q is None and fh is None:
        return 42.0, None
    if q is not None and fh is not None:
        val = _clamp(0.55 * q + 0.45 * fh, 0.0, 100.0)
    else:
        val = _clamp(q if q is not None else float(fh), 0.0, 100.0)
    if val >= 68.0:
        return val, f"Qualité {val:.0f}/100"
    return val, None


def score_target_dividend_alignment(row: dict[str, Any], target_yield_pct: float) -> float:
    """Note (0..100) d'adéquation d'un titre à un rendement dividende visé (anti-Yield Trap)."""
    dy = _num(row.get("dividend_yield_pct")) or 0.0
    safety = _num(row.get("div_safety_score"))
    if dy <= 0:
        return 10.0
    if dy > 9.5 and safety is not None and safety < 55.0:
        return 18.0
    diff = abs(dy - target_yield_pct)
    # Pénalité plus douce si légèrement au-dessus de la cible que nettement en dessous
    penalty = diff * (10.0 if dy >= target_yield_pct else 16.0)
    safety_adj = ((safety - 55.0) * 0.25) if safety is not None else 0.0
    return _clamp(95.0 - penalty + safety_adj, 10.0, 100.0)


def compute_weighted_score_averages(
    items_and_amounts: list[tuple[dict[str, Any], float]],
) -> dict[str, float | None]:
    """Calcule les moyennes pondérées des scores qualité du portefeuille généré."""
    fields = (
        ("weighted_uncle_score", "uncle_stock_score", 1),
        ("weighted_ih_score", "ih_score", 1),
        ("weighted_piotroski_f", "piotroski_f", 1),
        ("weighted_quality_score", "quality_score", 1),
        ("weighted_financial_health_score", "financial_health_score", 1),
    )
    out: dict[str, float | None] = {}
    for out_key, src_key, digits in fields:
        w_sum = 0.0
        v_sum = 0.0
        for item, amt in items_and_amounts:
            if amt <= 0:
                continue
            val = _num(item.get(src_key))
            if val is not None:
                w_sum += amt * val
                v_sum += amt
        out[out_key] = round(w_sum / v_sum, digits) if v_sum > 0 else None
    return out
