"""Socle commun pur et déterministe pour les Rapports Thématiques Finances.

Regroupe les calculs réutilisés par :
- REIT & Infrastructures (`finance_reit_report.py`)
- Holdings & Private Equity coté (`finance_holdings_report.py`)
- Convictions des Gérants (`finance_managers_report.py`)

Aucun appel réseau ni crédit API EODHD : opère uniquement sur l'entrepôt SQLite local.
"""

from __future__ import annotations

import datetime
import json
import math
import sqlite3
from typing import Any

from .finance_geography import canonicalize_country, resolve_market_zone

THEMATIC_SNAPSHOT_COLS = """
    symbol, eod_ticker, yahoo_symbol, name, exchange, country, market_zone,
    currency, sector, industry, cap_category, market_cap, price,
    change_1d_pct, change_1m_pct, change_3m_pct, change_ytd_pct, change_1y_pct,
    dist_52w_high_pct, dist_52w_low_pct,
    pe_ttm, pe_forward, ev_ebitda, pb_ratio, fcf_yield_pct, dividend_yield_pct,
    roic_pct, roe_pct, op_margin_pct, net_margin_pct,
    net_debt_ebitda, debt_to_equity_pct, current_ratio,
    rev_cagr_3y_pct, eps_cagr_3y_pct, beta, analyst_upside_pct,
    ih_score, piotroski_f, altman_z, mos_intrinsic_pct,
    has_fundamentals, metrics_json
"""


def _num(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def parse_metrics_json(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                return parsed
        except (ValueError, TypeError):
            return {}
    return {}


def compute_52w_range_position(
    dist_low_pct: float | None,
    dist_high_pct: float | None,
) -> float | None:
    """Position normalisée [0..100] du cours entre le plus bas (0) et le plus haut (100) 52 sem.

    Conventions Screener :
    - `dist_52w_low_pct` = `(price / low_52w - 1) * 100` (>= 0)
    - `dist_52w_high_pct` = `(price / high_52w - 1) * 100` (<= 0)
    """
    dl = _num(dist_low_pct)
    dh = _num(dist_high_pct)
    if dl is None or dh is None:
        return None
    denom_low = 1.0 + dl / 100.0
    denom_high = 1.0 + dh / 100.0
    if denom_low <= 0 or denom_high <= 0:
        return None
    low_rel = 1.0 / denom_low
    high_rel = 1.0 / denom_high
    span = high_rel - low_rel
    if span <= 1e-9:
        return 50.0
    pos = ((1.0 - low_rel) / span) * 100.0
    return round(max(0.0, min(100.0, pos)), 1)


def compute_target_price(price: float | None, analyst_upside_pct: float | None) -> float | None:
    p = _num(price)
    up = _num(analyst_upside_pct)
    if p is None or p <= 0 or up is None:
        return None
    target = p * (1.0 + up / 100.0)
    return round(target, 2) if target > 0 else None


def resolve_dividend_frequency_code(
    metrics: dict[str, Any],
    dividend_yield_pct: float | None = None,
    country: str = "",
) -> str:
    """Retourne le code court de fréquence de dividende (`M`, `T`, `S`, `A`, ou ``)."""
    raw_freq = _num(metrics.get("div_frequency") or metrics.get("dividend_frequency"))
    if raw_freq is not None:
        if raw_freq >= 10:
            return "M"
        if raw_freq >= 3.5:
            return "T"
        if raw_freq >= 1.5:
            return "S"
        if raw_freq >= 0.5:
            return "A"
    text_freq = str(metrics.get("div_frequency_label") or "").strip().lower()
    if "mens" in text_freq or "month" in text_freq:
        return "M"
    if "trim" in text_freq or "quart" in text_freq:
        return "T"
    if "sem" in text_freq or "semi" in text_freq:
        return "S"
    if "ann" in text_freq:
        return "A"
    # Heuristique douce quand un dividende positif existe sans fréquence explicite
    dy = _num(dividend_yield_pct)
    if dy is not None and dy > 0.05:
        c = country.strip().lower()
        if c in ("usa", "united states", "canada"):
            return "T"
        if c in ("united kingdom", "uk", "australia", "japan", "hong kong"):
            return "S"
        return "A"
    return ""


def compute_synthetic_credit_rating(
    *,
    net_debt_ebitda: float | None = None,
    interest_coverage: float | None = None,
    altman_z: float | None = None,
    ltv_pct: float | None = None,
    is_reit: bool = False,
) -> dict[str, Any]:
    """Note de solidité crédit synthétique estimée (`AAA`..`CCC`), substitut transparent à S&P."""
    score = 50.0
    signals = 0

    nde = _num(net_debt_ebitda)
    if nde is not None:
        signals += 1
        if is_reit:
            if nde <= 4.0:
                score += 24.0
            elif nde <= 5.5:
                score += 14.0
            elif nde <= 7.0:
                score += 4.0
            elif nde <= 9.0:
                score -= 10.0
            else:
                score -= 24.0
        else:
            if nde <= 0.5:
                score += 26.0
            elif nde <= 1.5:
                score += 16.0
            elif nde <= 2.5:
                score += 6.0
            elif nde <= 4.0:
                score -= 10.0
            else:
                score -= 24.0

    icr = _num(interest_coverage)
    if icr is not None:
        signals += 1
        if icr >= 10.0:
            score += 20.0
        elif icr >= 5.0:
            score += 12.0
        elif icr >= 3.0:
            score += 4.0
        elif icr >= 1.8:
            score -= 8.0
        else:
            score -= 22.0

    ltv = _num(ltv_pct)
    if is_reit and ltv is not None:
        signals += 1
        if ltv <= 30.0:
            score += 18.0
        elif ltv <= 42.0:
            score += 8.0
        elif ltv <= 52.0:
            score -= 4.0
        else:
            score -= 18.0

    az = _num(altman_z)
    if not is_reit and az is not None:
        signals += 1
        if az >= 4.0:
            score += 18.0
        elif az >= 2.8:
            score += 10.0
        elif az >= 1.8:
            score -= 2.0
        else:
            score -= 18.0

    if signals == 0:
        return {"grade": "—", "outlook": "—", "score": None, "is_estimated": True}

    clamped = max(0.0, min(100.0, score))
    if clamped >= 86:
        grade, outlook = "AA", "Stab."
    elif clamped >= 74:
        grade, outlook = "A", "Stab."
    elif clamped >= 62:
        grade, outlook = "A-", "Stab."
    elif clamped >= 50:
        grade, outlook = "BBB+", "Stab."
    elif clamped >= 40:
        grade, outlook = "BBB", "Stab."
    elif clamped >= 30:
        grade, outlook = "BB+", "Nég."
    elif clamped >= 20:
        grade, outlook = "BB", "Nég."
    else:
        grade, outlook = "B", "Nég."

    return {
        "grade": grade,
        "outlook": outlook,
        "score": round(clamped, 1),
        "is_estimated": True,
    }


def compute_five_pillars_scorecard(item: dict[str, Any], *, is_reit: bool = False) -> dict[str, Any]:
    """Synthèse déterministe 5 piliers inspirée de l'analyse fondamentale rapide."""
    op_m = _num(item.get("op_margin_pct"))
    roic = _num(item.get("roic_pct"))
    roe = _num(item.get("roe_pct"))
    rev_g = _num(item.get("rev_cagr_3y_pct"))
    nde = _num(item.get("net_debt_ebitda"))
    ih = _num(item.get("ih_score"))
    ins = _num(item.get("insiders_pct"))
    safety = _num(item.get("div_safety_score"))

    def _level(val: float | None, hi: float, mid: float, invert: bool = False) -> str:
        if val is None:
            return "neutral"
        if invert:
            return "strong" if val <= hi else ("moderate" if val <= mid else "weak")
        return "strong" if val >= hi else ("moderate" if val >= mid else "weak")

    # 1. Modèle d'affaires (marge opérationnelle / récurrence)
    business_model = _level(op_m, 35.0 if is_reit else 20.0, 18.0 if is_reit else 10.0)
    # 2. Dynamique sectorielle / croissance CA 3A
    sector_dyn = _level(rev_g, 8.0, 2.0)
    # 3. Position compétitive (ROIC / ROE / Score IH)
    comp_metric = ih if ih is not None else (roic if roic is not None else roe)
    competitive = (
        _level(ih, 14.5, 11.0)
        if ih is not None
        else _level(comp_metric, 12.0 if not is_reit else 7.0, 7.0 if not is_reit else 4.0)
    )
    # 4. Levier financier (Dette nette / EBITDA)
    leverage = _level(nde, 5.0 if is_reit else 1.8, 7.5 if is_reit else 3.5, invert=True)
    # 5. Gouvernance / alignement (% insiders ou sûreté dividende)
    if safety is not None:
        governance = _level(safety, 75.0, 55.0)
    elif ins is not None:
        governance = _level(ins, 5.0, 1.0)
    else:
        governance = "neutral"

    strengths: list[str] = []
    watchouts: list[str] = []
    if business_model == "strong":
        strengths.append("marges opérationnelles solides")
    elif business_model == "weak":
        watchouts.append("marges sous pression")
    if sector_dyn == "strong":
        strengths.append("croissance soutenue sur 3 ans")
    elif sector_dyn == "weak":
        watchouts.append("croissance du CA atone")
    if leverage == "strong":
        strengths.append("bilan bien maîtrisé")
    elif leverage == "weak":
        watchouts.append("levier financier élevé")
    if safety is not None and safety >= 75:
        strengths.append(f"dividende sûr ({int(round(safety))}/100)")

    name = str(item.get("name") or item.get("symbol") or "Ce titre")
    if strengths and watchouts:
        summary = f"{name} s'appuie sur {', '.join(strengths[:2])}, avec une vigilance sur {', '.join(watchouts[:2])}."
    elif strengths:
        summary = f"{name} affiche un profil équilibré porté par {', '.join(strengths[:2])}."
    elif watchouts:
        summary = f"{name} présente un profil plus exigeant ({', '.join(watchouts[:2])})."
    else:
        summary = f"Données fondamentales partielles sur {name} — ouvrir la Fiche Complète pour l'audit détaillé."

    return {
        "business_model": business_model,
        "sector": sector_dyn,
        "competitive": competitive,
        "leverage": leverage,
        "governance": governance,
        "summary": summary,
    }


def compute_eod_risk_and_perf_metrics(
    bars: list[tuple[str, float]],
    *,
    rf_rate: float = 0.035,
    risk_years: int = 3,
) -> dict[str, float | None]:
    """Calcule perfs 1M→10A + Semi-volatilité, Max Drawdown, Ulcer, Sortino, Martin et Efficience."""
    out: dict[str, float | None] = {
        "perf_1m_pct": None,
        "perf_3m_pct": None,
        "perf_1y_pct": None,
        "perf_3y_pct": None,
        "perf_5y_pct": None,
        "perf_10y_pct": None,
        "cagr_3y_pct": None,
        "semi_vol_pct": None,
        "max_drawdown_pct": None,
        "ulcer_index_pct": None,
        "sortino_ratio": None,
        "martin_ratio": None,
        "efficiency_score": None,
    }
    pts: list[tuple[datetime.date, float]] = []
    for dt_str, px in bars:
        p = _num(px)
        if p is None or p <= 0 or not dt_str:
            continue
        try:
            d = datetime.date.fromisoformat(dt_str[:10])
        except ValueError:
            continue
        pts.append((d, p))
    if len(pts) < 20:
        return out

    pts.sort(key=lambda x: x[0])
    last_dt, last_px = pts[-1]

    def _perf_since(days_back: int, min_span_days: int) -> float | None:
        cutoff = last_dt - datetime.timedelta(days=days_back)
        base_dt, base_px = None, None
        for d, p in pts:
            if d >= cutoff:
                base_dt, base_px = d, p
                break
        if base_dt is None or base_px is None or base_px <= 0:
            return None
        if (last_dt - base_dt).days < min_span_days:
            return None
        return round(((last_px / base_px) - 1.0) * 100.0, 1)

    out["perf_1m_pct"] = _perf_since(31, 18)
    out["perf_3m_pct"] = _perf_since(92, 60)
    out["perf_1y_pct"] = _perf_since(365, 290)
    out["perf_3y_pct"] = _perf_since(1096, 850)
    out["perf_5y_pct"] = _perf_since(1826, 1500)
    out["perf_10y_pct"] = _perf_since(3652, 3100)

    # Fenêtre risque : 3 ans par défaut, sinon 1 an si historique plus court
    risk_sub: list[tuple[datetime.date, float]] = []
    for yr in (risk_years, 1):
        cutoff = last_dt - datetime.timedelta(days=int(yr * 365.25))
        cand = [pt for pt in pts if pt[0] >= cutoff]
        if len(cand) >= 40 and (last_dt - cand[0][0]).days >= int(yr * 280):
            risk_sub = cand
            break
    if not risk_sub:
        return out

    rets: list[float] = []
    for i in range(1, len(risk_sub)):
        prev_p, cur_p = risk_sub[i - 1][1], risk_sub[i][1]
        if prev_p > 0:
            rets.append((cur_p - prev_p) / prev_p)
    if len(rets) < 20:
        return out

    neg_sq = [min(0.0, r) ** 2 for r in rets]
    semi_vol = math.sqrt(sum(neg_sq) / len(rets)) * math.sqrt(252.0)

    peak = risk_sub[0][1]
    max_dd = 0.0
    dd_sq_sum = 0.0
    for _, px in risk_sub:
        if px >= peak:
            peak = px
        dd = (peak - px) / peak if peak > 0 else 0.0
        if dd > max_dd:
            max_dd = dd
        dd_sq_sum += dd * dd
    ulcer = math.sqrt(dd_sq_sum / len(risk_sub))

    total_ret = (risk_sub[-1][1] / risk_sub[0][1]) - 1.0 if risk_sub[0][1] > 0 else 0.0
    elapsed_years = max(0.5, (risk_sub[-1][0] - risk_sub[0][0]).days / 365.25)
    ann_ret = ((1.0 + total_ret) ** (1.0 / elapsed_years) - 1.0) if (1.0 + total_ret) > 0 else total_ret
    excess = ann_ret - rf_rate

    sortino = (excess / semi_vol) if semi_vol > 1e-6 else None
    martin = (excess / ulcer) if ulcer > 1e-6 else None

    out["cagr_3y_pct"] = round(ann_ret * 100.0, 1)
    out["semi_vol_pct"] = round(semi_vol * 100.0, 1)
    out["max_drawdown_pct"] = round(-max_dd * 100.0, 1)
    out["ulcer_index_pct"] = round(ulcer * 100.0, 1)
    out["sortino_ratio"] = round(sortino, 2) if sortino is not None else None
    out["martin_ratio"] = round(martin, 2) if martin is not None else None

    # Score d'efficience [0..100] combinant Sortino (50%), Martin (35%) et maîtrise Drawdown (15%)
    eff_parts: list[tuple[float, float]] = []
    if sortino is not None:
        eff_parts.append((max(0.0, min(100.0, (sortino + 0.5) / 2.5 * 100.0)), 0.50))
    if martin is not None:
        eff_parts.append((max(0.0, min(100.0, (martin + 0.5) / 3.5 * 100.0)), 0.35))
    dd_score = max(0.0, min(100.0, (1.0 - max_dd / 0.65) * 100.0))
    eff_parts.append((dd_score, 0.15))
    total_w = sum(w for _, w in eff_parts)
    if total_w > 0:
        out["efficiency_score"] = round(sum(s * w for s, w in eff_parts) / total_w, 1)

    return out


def load_eod_closes_map(
    conn: sqlite3.Connection,
    symbols: list[str],
    *,
    years_back: int = 11,
) -> dict[str, list[tuple[str, float]]]:
    """Charge en une requête SQL groupée les cours ajustés EOD sur `years_back` années."""
    clean_syms = sorted({s.strip().upper() for s in symbols if s and s.strip()})
    if not clean_syms:
        return {}
    cutoff = (datetime.date.today() - datetime.timedelta(days=int(years_back * 365.25))).isoformat()
    out: dict[str, list[tuple[str, float]]] = {}
    batch_size = 200
    for start in range(0, len(clean_syms), batch_size):
        chunk = clean_syms[start : start + batch_size]
        placeholders = ",".join("?" for _ in chunk)
        rows = conn.execute(
            f"""
            SELECT UPPER(symbol) AS sym, bar_date, COALESCE(adjusted_close, close) AS px
            FROM finance_eod_bars
            WHERE UPPER(symbol) IN ({placeholders})
              AND bar_date >= ?
              AND COALESCE(adjusted_close, close) > 0
            ORDER BY sym ASC, bar_date ASC
            """,
            (*chunk, cutoff),
        ).fetchall()
        for r in rows:
            out.setdefault(str(r["sym"]), []).append((str(r["bar_date"]), float(r["px"])))
    return out


def normalize_base_snapshot_row(row: sqlite3.Row | dict[str, Any]) -> dict[str, Any]:
    """Normalise une ligne `finance_screener_snapshots` en socle commun thématique."""
    d = dict(row)
    sym = str(d.get("symbol") or "").strip().upper()
    eod = str(d.get("eod_ticker") or "").strip().upper() or sym
    exch = str(d.get("exchange") or "").strip().upper()
    country = canonicalize_country(d.get("country"), exchange=exch, symbol=eod)
    market_zone = str(d.get("market_zone") or "").strip().lower() or resolve_market_zone(
        country, exchange=exch, symbol=eod
    )
    metrics = parse_metrics_json(d.get("metrics_json"))
    price = _num(d.get("price"))
    upside = _num(d.get("analyst_upside_pct"))
    div_yield = _num(d.get("dividend_yield_pct"))

    return {
        "symbol": sym,
        "eod_ticker": eod,
        "yahoo_symbol": str(d.get("yahoo_symbol") or "").strip().upper() or None,
        "name": str(d.get("name") or sym).strip(),
        "exchange": exch,
        "country": country,
        "market_zone": market_zone,
        "currency": str(d.get("currency") or "").strip().upper(),
        "sector": str(d.get("sector") or "").strip(),
        "industry": str(d.get("industry") or "").strip(),
        "market_cap": _num(d.get("market_cap")),
        "price": price,
        "target_price": compute_target_price(price, upside),
        "analyst_upside_pct": upside,
        "range_52w_pos_pct": compute_52w_range_position(d.get("dist_52w_low_pct"), d.get("dist_52w_high_pct")),
        "dist_52w_high_pct": _num(d.get("dist_52w_high_pct")),
        "dist_52w_low_pct": _num(d.get("dist_52w_low_pct")),
        "change_1m_pct": _num(d.get("change_1m_pct")),
        "change_ytd_pct": _num(d.get("change_ytd_pct")),
        "change_1y_pct": _num(d.get("change_1y_pct")),
        "pe_ttm": _num(d.get("pe_ttm")),
        "pe_forward": _num(d.get("pe_forward")),
        "ev_ebitda": _num(d.get("ev_ebitda")),
        "pb_ratio": _num(d.get("pb_ratio")),
        "fcf_yield_pct": _num(d.get("fcf_yield_pct")),
        "dividend_yield_pct": div_yield,
        "div_frequency": resolve_dividend_frequency_code(metrics, div_yield, country),
        "div_safety_score": _num(metrics.get("div_safety_score")),
        "insiders_pct": _num(metrics.get("insiders_pct")),
        "interest_coverage": _num(metrics.get("interest_coverage")),
        "ltv_pct": _num(metrics.get("ltv_pct") or metrics.get("reit_ltv_pct")),
        "roic_pct": _num(d.get("roic_pct")),
        "roe_pct": _num(d.get("roe_pct")),
        "op_margin_pct": _num(d.get("op_margin_pct")),
        "net_margin_pct": _num(d.get("net_margin_pct")),
        "net_debt_ebitda": _num(d.get("net_debt_ebitda")),
        "rev_cagr_3y_pct": _num(d.get("rev_cagr_3y_pct")),
        "beta": _num(d.get("beta")),
        "ih_score": _num(d.get("ih_score")),
        "altman_z": _num(d.get("altman_z")),
        "mos_intrinsic_pct": _num(d.get("mos_intrinsic_pct")),
        "has_fundamentals": bool(int(d.get("has_fundamentals") or 0)),
    }
