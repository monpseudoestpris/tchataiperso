"""Moteur déterministe de Conseil Dividendes, Verdict Valorisation & Simulation d'Allocation Cash.

Module Sprout 100 % local (0 crédit EODHD) :
1. Analyse l'existant du portefeuille et les liquidités disponibles par poche (PEA vs CTO/AV).
2. Évalue objectivement chaque action à dividendes (`bon_prix`, `prix_juste`, `trop_chere`, `piege_potentiel`)
   via PER, EV/EBIT, Valeur Intrinsèque / Marge de Sécurité, Score de Sûreté /100, RSI & SMA200.
3. Génère 3 scénarios d'allocation d'une fraction des liquidités et simule le portefeuille Avant → Après
   (dividendes annuels/mensuels, calendrier Jan→Déc, PER harmonique pondéré, secteurs, projection 5A/10A DRIP).
4. Permet d'appliquer atomiquement une simulation validée par l'utilisateur (`apply_cash_simulation`).
"""

from __future__ import annotations

import datetime
import json
import math
from pathlib import Path
from typing import Any

from .finance_portfolio import (
    _estimate_monthly_dividends,
    add_portfolio_holding,
    compute_portfolio_snapshot,
)
from .finance_screener_metrics import convert_amount_to_eur, load_fx_to_eur_map
from .finance_warehouse import _connect, get_snapshot, init_warehouse

# Places boursières Euronext / EEE éligibles au PEA français
_PEA_EXCHANGES: frozenset[str] = frozenset(
    {"PA", "AS", "BR", "LS", "MC", "MI", "XETRA", "F", "HE", "ST", "CO", "OL", "VI", "IR", "WA"}
)
_PEA_ZONES: frozenset[str] = frozenset({"eurozone"})


def _num(val: Any) -> float | None:
    if isinstance(val, bool) or val is None:
        return None
    try:
        parsed = float(val)
    except (TypeError, ValueError):
        return None
    return parsed if math.isfinite(parsed) else None


def _round_opt(val: float | None, digits: int = 2) -> float | None:
    if val is None or not math.isfinite(val):
        return None
    return round(val, digits)


def is_pea_eligible(symbol: str, exchange: str = "", market_zone: str = "") -> bool:
    sym_up = (symbol or "").strip().upper()
    if "." in sym_up:
        suffix = sym_up.rsplit(".", 1)[1]
        if suffix in _PEA_EXCHANGES:
            return True
        if suffix in ("US", "LSE", "SW", "TO", "AU", "HK", "TSE"):
            return False
    ex_up = (exchange or "").strip().upper()
    if ex_up in _PEA_EXCHANGES:
        return True
    if (market_zone or "").strip().lower() in _PEA_ZONES:
        return True
    return False


def evaluate_valuation_verdict(
    *,
    price: float | None,
    pe_ttm: float | None,
    pe_forward: float | None,
    mos_intrinsic_pct: float | None,
    iv_corrected: float | None,
    dividend_yield_pct: float | None,
    div_safety_score: float | None,
    fcf_payout_pct: float | None,
    roic_pct: float | None,
    rsi_14: float | None = None,
    sma200: float | None = None,
) -> dict[str, Any]:
    """Qualifie objectivement si l'action vaut le coup au prix actuel ou si elle est trop chère / piégeuse."""
    reasons: list[str] = []

    # 1. Détection prioritaire d'un piège à rendement (Yield Trap)
    is_trap = (
        (div_safety_score is not None and div_safety_score < 48.0)
        or (fcf_payout_pct is not None and fcf_payout_pct > 96.0)
        or (dividend_yield_pct is not None and dividend_yield_pct > 10.5)
    )
    if is_trap:
        if div_safety_score is not None and div_safety_score < 48.0:
            reasons.append(f"Sûreté faible ({div_safety_score:.0f}/100)")
        if fcf_payout_pct is not None and fcf_payout_pct > 96.0:
            reasons.append(f"Payout FCF tendu ({fcf_payout_pct:.0f} %)")
        if dividend_yield_pct is not None and dividend_yield_pct > 10.5:
            reasons.append(f"Rendement optique suspect ({dividend_yield_pct:.1f} %)")
        return {
            "verdict": "piege_potentiel",
            "label": "Risque Yield Trap",
            "reason": " · ".join(reasons) or "Couverture du dividende fragile.",
            "target_buy_price": _round_opt(iv_corrected * 0.85, 2) if (iv_corrected and iv_corrected > 0) else None,
            "attractiveness_score": 15.0,
        }

    # Prix cible raisonnable (le plus prudent entre VI corrigée et SMA200)
    target_candidates = [x for x in (iv_corrected, sma200) if x is not None and x > 0]
    target_buy = round(min(target_candidates), 2) if target_candidates else None

    # 2. Détection d'une surévaluation manifeste (« Trop chère »)
    eff_pe = pe_forward if (pe_forward and pe_forward > 0) else pe_ttm
    overvalued_mos = mos_intrinsic_pct is not None and mos_intrinsic_pct < -15.0
    overvalued_pe = eff_pe is not None and eff_pe > 28.0 and (mos_intrinsic_pct is None or mos_intrinsic_pct < 0)
    overbought_rsi = rsi_14 is not None and rsi_14 > 76.0 and (mos_intrinsic_pct is None or mos_intrinsic_pct < 5.0)

    if overvalued_mos or overvalued_pe or overbought_rsi:
        if overvalued_mos and mos_intrinsic_pct is not None:
            reasons.append(f"Surcote de {abs(mos_intrinsic_pct):.0f} % vs Valeur Intrinsèque")
        if overvalued_pe and eff_pe is not None:
            reasons.append(f"PER élevé ({eff_pe:.1f}×)")
        if overbought_rsi and rsi_14 is not None:
            reasons.append(f"Surachat court terme (RSI {rsi_14:.0f})")
        return {
            "verdict": "trop_chere",
            "label": "Trop chère (attendre repli)",
            "reason": " · ".join(reasons),
            "target_buy_price": target_buy,
            "attractiveness_score": 32.0,
        }

    # 3. Détection d'une décote / opportunité (« Bon prix »)
    good_mos = mos_intrinsic_pct is not None and mos_intrinsic_pct >= 12.0
    good_pe = eff_pe is not None and 4.0 <= eff_pe <= 15.5 and (roic_pct is None or roic_pct >= 9.0)
    near_sma200 = (
        price is not None and sma200 is not None and sma200 > 0 and ((price / sma200) - 1.0) <= 0.03
    )

    score = 62.0
    if div_safety_score is not None:
        score += (div_safety_score - 60.0) * 0.35
    if dividend_yield_pct is not None:
        score += min(dividend_yield_pct, 7.5) * 2.2
    if mos_intrinsic_pct is not None:
        score += max(-15.0, min(35.0, mos_intrinsic_pct)) * 0.45

    if good_mos or good_pe:
        if good_mos and mos_intrinsic_pct is not None:
            reasons.append(f"Décote +{mos_intrinsic_pct:.0f} % sous VI")
        if good_pe and eff_pe is not None:
            reasons.append(f"PER attractif ({eff_pe:.1f}×)")
        if near_sma200:
            reasons.append("Proche MM200")
        return {
            "verdict": "bon_prix",
            "label": "Bon prix (Opportunité)",
            "reason": " · ".join(reasons) or "Valorisation décotée et dividende solide.",
            "target_buy_price": _round_opt(price, 2),
            "attractiveness_score": round(min(99.0, max(70.0, score + 10.0)), 1),
        }

    # 4. Prix juste / raisonnable
    if eff_pe is not None:
        reasons.append(f"PER {eff_pe:.1f}×")
    if mos_intrinsic_pct is not None:
        reasons.append(f"MoS {mos_intrinsic_pct:+.0f} %")
    if near_sma200:
        reasons.append("Sur support MM200")
    return {
        "verdict": "prix_juste",
        "label": "Prix juste",
        "reason": " · ".join(reasons) or "Valorisation équilibrée au cours actuel.",
        "target_buy_price": target_buy or _round_opt(price, 2),
        "attractiveness_score": round(min(92.0, max(50.0, score)), 1),
    }


def _load_candidate_pool(
    db_path: Path,
    *,
    pea_only: bool,
    fx_map: dict[str, float],
    held_symbols: set[str],
    sector_weights: dict[str, float],
) -> list[dict[str, Any]]:
    """Extrait et note les actions à dividendes de l'entrepôt local."""
    with _connect(db_path) as conn:
        rows = conn.execute(
            """
            SELECT s.symbol, s.eod_ticker, s.name, s.exchange, s.market_zone, s.currency,
                   s.sector, s.price, s.pe_ttm, s.pe_forward, s.pb_ratio, s.ev_ebitda,
                   s.fcf_yield_pct, s.roic_pct, s.dividend_yield_pct, s.mos_intrinsic_pct,
                   s.piotroski_f, s.metrics_json,
                   t.rsi_14, t.sma200
            FROM finance_screener_snapshots s
            LEFT JOIN finance_screener_technicals t
              ON t.symbol = s.symbol AND t.timeframe = 'day'
            WHERE s.asset_type = 'stock'
              AND s.price IS NOT NULL AND s.price > 0
              AND s.dividend_yield_pct IS NOT NULL AND s.dividend_yield_pct >= 1.5
            ORDER BY s.dividend_yield_pct DESC
            LIMIT 1200
            """
        ).fetchall()

    candidates: list[dict[str, Any]] = []
    for r in rows:
        sym = str(r["symbol"]).upper()
        exch = str(r["exchange"] or "")
        mzone = str(r["market_zone"] or "")
        pea_ok = is_pea_eligible(sym, exch, mzone)
        if pea_only and not pea_ok:
            continue

        metrics: dict[str, Any] = {}
        if r["metrics_json"]:
            try:
                parsed = json.loads(str(r["metrics_json"]))
                if isinstance(parsed, dict):
                    metrics = parsed
            except ValueError:
                pass

        turnover = _num(metrics.get("avg_turnover_3m_eur"))
        if turnover is not None and turnover < 50_000 and sym not in held_symbols:
            continue

        price = _num(r["price"])
        curr = str(r["currency"] or "EUR").upper()
        fx_unit = convert_amount_to_eur(1.0, curr, is_per_share_price=True, fx_map=fx_map) or 1.0
        price_eur = round((price or 0.0) * fx_unit, 2) if price else None

        div_yield = _num(r["dividend_yield_pct"]) or 0.0
        safety = _num(metrics.get("div_safety_score"))
        streak = int(_num(metrics.get("div_consecutive_growth_years")) or 0)
        tier = int(_num(metrics.get("div_tier")) or 0)
        cagr5 = _num(metrics.get("div_cagr_5y_pct"))
        chowder = _num(metrics.get("chowder_score"))
        fcf_payout = _num(metrics.get("fcf_payout_pct"))
        iv_corr = _num(metrics.get("iv_corrected"))
        mos = _num(r["mos_intrinsic_pct"])
        pe_ttm = _num(r["pe_ttm"])
        pe_fwd = _num(r["pe_forward"])
        roic = _num(r["roic_pct"])
        rsi_v = _num(r["rsi_14"])
        sma200_v = _num(r["sma200"])
        freq = int(_num(metrics.get("div_payments_per_year")) or 0) or None

        verdict_info = evaluate_valuation_verdict(
            price=price,
            pe_ttm=pe_ttm,
            pe_forward=pe_fwd,
            mos_intrinsic_pct=mos,
            iv_corrected=iv_corr,
            dividend_yield_pct=div_yield,
            div_safety_score=safety,
            fcf_payout_pct=fcf_payout,
            roic_pct=roic,
            rsi_14=rsi_v,
            sma200=sma200_v,
        )

        sector = str(r["sector"] or "Autre")
        cur_sec_w = sector_weights.get(sector, 0.0)
        diversifies = cur_sec_w < 12.0
        rank_score = float(verdict_info["attractiveness_score"])
        if diversifies:
            rank_score += 5.0
        elif cur_sec_w > 28.0:
            rank_score -= 8.0
        if streak >= 25:
            rank_score += 6.0

        candidates.append(
            {
                "symbol": sym,
                "eod_ticker": str(r["eod_ticker"] or sym),
                "name": str(r["name"] or sym),
                "sector": sector,
                "currency": curr,
                "price": _round_opt(price, 2),
                "price_eur": price_eur,
                "pea_eligible": pea_ok,
                "already_held": sym in held_symbols,
                "current_sector_weight_pct": round(cur_sec_w, 1),
                "diversifies_portfolio": diversifies,
                "dividend_yield_pct": round(div_yield, 2),
                "div_safety_score": _round_opt(safety, 0),
                "div_consecutive_growth_years": streak,
                "div_tier": tier,
                "div_cagr_5y_pct": _round_opt(cagr5, 1),
                "chowder_score": _round_opt(chowder, 1),
                "fcf_payout_pct": _round_opt(fcf_payout, 0),
                "div_payments_per_year": freq,
                "pe_ttm": _round_opt(pe_ttm, 1),
                "pe_forward": _round_opt(pe_fwd, 1),
                "mos_intrinsic_pct": _round_opt(mos, 1),
                "iv_corrected": _round_opt(iv_corr, 2),
                "rsi_14": _round_opt(rsi_v, 1),
                "sma200": _round_opt(sma200_v, 2),
                **verdict_info,
                "rank_score": round(rank_score, 1),
            }
        )

    candidates.sort(key=lambda c: c["rank_score"], reverse=True)
    return candidates


def simulate_cash_allocation(
    db_path: Path,
    user_id: str,
    *,
    portfolio_id: str | None = "all",
    allocations: list[dict[str, Any]],
) -> dict[str, Any]:
    """Simule le portefeuille Avant → Après en plaçant une somme en € sur une sélection d'actions."""
    init_warehouse(db_path)
    snap = compute_portfolio_snapshot(db_path, user_id, portfolio_id=portfolio_id, range_key="1y")
    fx_map = load_fx_to_eur_map(db_path)
    summary_before = snap["summary"]
    cal_before = [float(c["amount_eur"]) for c in snap["dividend_calendar"]]

    # Indexer les métriques des symboles demandés
    req_syms = sorted({str(a.get("symbol") or "").strip().upper() for a in allocations if a.get("symbol")})
    snap_by_sym: dict[str, dict[str, Any]] = {}
    if req_syms:
        placeholders = ",".join("?" for _ in req_syms)
        with _connect(db_path) as conn:
            rows = conn.execute(
                f"SELECT * FROM finance_screener_snapshots WHERE symbol IN ({placeholders})",
                req_syms,
            ).fetchall()
            for r in rows:
                snap_by_sym[str(r["symbol"]).upper()] = dict(r)

    cal_added = [0.0] * 12
    deployed_eur = 0.0
    added_annual_div_eur = 0.0
    sim_lines: list[dict[str, Any]] = []

    # Accumulateurs PER harmonique (existant + achats)
    pe_val_before = 0.0
    pe_earn_before = 0.0
    for h in snap["holdings"]:
        if h["asset_type"] == "stock" and h.get("pe_ttm") and h["pe_ttm"] > 0 and h["value_eur"] > 0:
            pe_val_before += float(h["value_eur"])
            pe_earn_before += float(h["value_eur"]) / float(h["pe_ttm"])

    pe_val_after = pe_val_before
    pe_earn_after = pe_earn_before
    cagr_weighted_sum = 0.0
    cagr_div_sum = 0.0

    for alloc in allocations:
        sym = str(alloc.get("symbol") or "").strip().upper()
        amt_eur = float(_num(alloc.get("amount_eur")) or 0.0)
        if not sym or amt_eur <= 0:
            continue
        sr = snap_by_sym.get(sym) or {}
        metrics: dict[str, Any] = {}
        if sr.get("metrics_json"):
            try:
                parsed = json.loads(str(sr["metrics_json"]))
                if isinstance(parsed, dict):
                    metrics = parsed
            except ValueError:
                pass

        curr = str(sr.get("currency") or "EUR").upper()
        px = _num(sr.get("price"))
        fx_unit = convert_amount_to_eur(1.0, curr, is_per_share_price=True, fx_map=fx_map) or 1.0
        px_eur = (px * fx_unit) if (px and px > 0) else None
        est_shares = round(amt_eur / px_eur, 4) if (px_eur and px_eur > 0) else None

        div_yield = _num(sr.get("dividend_yield_pct")) or _num(alloc.get("dividend_yield_pct")) or 0.0
        line_div_eur = round(amt_eur * (div_yield / 100.0), 2)
        deployed_eur += amt_eur
        added_annual_div_eur += line_div_eur

        cagr5 = max(0.0, min(10.0, _num(metrics.get("div_cagr_5y_pct")) or 4.0))
        cagr_weighted_sum += line_div_eur * cagr5
        cagr_div_sum += line_div_eur

        div_snap = get_snapshot(db_path, sym, "dividends", include_raw=True) if line_div_eur > 0 else None
        div_raw = div_snap.get("raw") if (div_snap and isinstance(div_snap.get("raw"), list)) else None
        freq = int(_num(metrics.get("div_payments_per_year")) or 0) or None
        if line_div_eur > 0:
            m_add = _estimate_monthly_dividends(line_div_eur, div_raw, freq)
            for idx in range(12):
                cal_added[idx] = round(cal_added[idx] + m_add[idx], 2)

        pe_ttm = _num(sr.get("pe_ttm"))
        if pe_ttm and pe_ttm > 0:
            pe_val_after += amt_eur
            pe_earn_after += amt_eur / pe_ttm

        sim_lines.append(
            {
                "symbol": sym,
                "name": str(sr.get("name") or sym),
                "sector": str(sr.get("sector") or "Autre"),
                "pocket_id": str(alloc.get("pocket_id") or ""),
                "amount_eur": round(amt_eur, 2),
                "price_eur": _round_opt(px_eur, 2),
                "estimated_shares": est_shares,
                "dividend_yield_pct": round(div_yield, 2),
                "added_annual_dividend_eur": line_div_eur,
                "pe_ttm": _round_opt(pe_ttm, 1),
            }
        )

    cash_before = float(summary_before["cash_eur"])
    cash_after = round(cash_before - deployed_eur, 2)
    # Si l'utilisateur simule un apport au-delà du cash existant, le total patrimoine augmente de l'apport
    extra_capital = max(0.0, deployed_eur - cash_before)
    total_val_before = float(summary_before["total_value_eur"])
    total_val_after = round(total_val_before + extra_capital, 2)

    # Répartition par domaine de la sélection achetée + exposition sectorielle globale Avant -> Après
    sel_by_sector: dict[str, dict[str, float]] = {}
    for ln in sim_lines:
        sec_name = str(ln.get("sector") or "Autre")
        bucket = sel_by_sector.setdefault(sec_name, {"amount_eur": 0.0, "lines_count": 0.0})
        bucket["amount_eur"] += float(ln["amount_eur"])
        bucket["lines_count"] += 1.0

    sector_breakdown_selection = [
        {
            "sector": sec_name,
            "amount_eur": round(vals["amount_eur"], 2),
            "share_pct": round((vals["amount_eur"] / deployed_eur) * 100.0, 1) if deployed_eur > 0 else 0.0,
            "lines_count": int(vals["lines_count"]),
        }
        for sec_name, vals in sorted(sel_by_sector.items(), key=lambda kv: kv[1]["amount_eur"], reverse=True)
    ]

    sec_eur_before: dict[str, float] = {}
    sec_pct_before: dict[str, float] = {}
    for b in snap["breakdowns"]["by_sector"]:
        lbl = str(b["label"] or "Autre")
        sec_eur_before[lbl] = float(b["value_eur"])
        sec_pct_before[lbl] = float(b["weight_pct"])

    all_sec_names = set(sec_eur_before) | set(sel_by_sector)
    sector_breakdown_after = []
    for sec_name in all_sec_names:
        b_eur = sec_eur_before.get(sec_name, 0.0)
        add_eur = sel_by_sector.get(sec_name, {}).get("amount_eur", 0.0)
        a_eur = round(b_eur + add_eur, 2)
        sector_breakdown_after.append(
            {
                "sector": sec_name,
                "before_pct": round(sec_pct_before.get(sec_name, 0.0), 1),
                "after_eur": a_eur,
                "after_pct": round((a_eur / total_val_after) * 100.0, 1) if total_val_after > 0 else 0.0,
            }
        )
    sector_breakdown_after.sort(key=lambda item: item["after_eur"], reverse=True)

    div_before = float(summary_before["annual_dividend_eur"])
    div_after = round(div_before + added_annual_div_eur, 2)
    yield_before = float(summary_before["dividend_yield_pct"])
    yield_after = round((div_after / total_val_after) * 100.0, 2) if total_val_after > 0 else 0.0
    pe_after = round(pe_val_after / pe_earn_after, 2) if pe_earn_after > 0 else summary_before["weighted_pe"]

    # Projection de rente à 5 et 10 ans (croissance organique + réinvestissement optionnel DRIP)
    avg_div_growth = (cagr_weighted_sum / cagr_div_sum) / 100.0 if cagr_div_sum > 0 else 0.04
    eff_yield_dec = (yield_after / 100.0) if yield_after > 0 else 0.035

    def _project_income(years: int, *, drip: bool) -> float:
        inc = div_after
        cap = total_val_after
        for _ in range(years):
            inc *= 1.0 + avg_div_growth
            if drip and cap > 0:
                inc += inc * eff_yield_dec
        return round(inc, 2)

    return {
        "deployed_eur": round(deployed_eur, 2),
        "extra_capital_simulated_eur": round(extra_capital, 2),
        "cash_before_eur": round(cash_before, 2),
        "cash_after_eur": max(0.0, cash_after),
        "annual_dividend_before_eur": round(div_before, 2),
        "annual_dividend_after_eur": div_after,
        "delta_annual_dividend_eur": round(added_annual_div_eur, 2),
        "monthly_dividend_before_eur": round(div_before / 12.0, 2),
        "monthly_dividend_after_eur": round(div_after / 12.0, 2),
        "delta_monthly_dividend_eur": round(added_annual_div_eur / 12.0, 2),
        "yield_before_pct": yield_before,
        "yield_after_pct": yield_after,
        "weighted_pe_before": summary_before["weighted_pe"],
        "weighted_pe_after": pe_after,
        "calendar_comparison": [
            {
                "month": idx + 1,
                "before_eur": round(cal_before[idx], 2),
                "added_eur": round(cal_added[idx], 2),
                "after_eur": round(cal_before[idx] + cal_added[idx], 2),
            }
            for idx in range(12)
        ],
        "projections": {
            "assumed_div_cagr_pct": round(avg_div_growth * 100.0, 2),
            "year_5_no_drip_eur": _project_income(5, drip=False),
            "year_5_with_drip_eur": _project_income(5, drip=True),
            "year_10_no_drip_eur": _project_income(10, drip=False),
            "year_10_with_drip_eur": _project_income(10, drip=True),
        },
        "sector_breakdown_selection": sector_breakdown_selection,
        "sector_breakdown_after": sector_breakdown_after,
        "lines": sim_lines,
    }


def _select_sector_balanced_candidates(
    items: list[dict[str, Any]],
    *,
    limit: int = 28,
    per_sector_initial_cap: int = 3,
) -> list[dict[str, Any]]:
    """Garantit que l'univers candidat ne soit pas trusté par 1 ou 2 seuls domaines."""
    if len(items) <= limit:
        return list(items)
    picked: list[dict[str, Any]] = []
    leftovers: list[dict[str, Any]] = []
    sec_counts: dict[str, int] = {}
    for c in items:
        sec = str(c.get("sector") or "Autre")
        cnt = sec_counts.get(sec, 0)
        if cnt < per_sector_initial_cap:
            sec_counts[sec] = cnt + 1
            picked.append(c)
            if len(picked) >= limit:
                return picked
        else:
            leftovers.append(c)
    for c in leftovers:
        picked.append(c)
        if len(picked) >= limit:
            break
    return picked


def _pick_with_sector_rules(
    ordered: list[dict[str, Any]],
    *,
    target_lines: int,
    max_per_sector: int,
    exclude_overweight_sectors: bool,
    overweight_threshold_pct: float = 25.0,
) -> list[dict[str, Any]]:
    """Sélectionne jusqu'à `target_lines` valeurs en respectant strictement le plafond par secteur."""
    n_target = max(1, min(12, int(target_lines)))
    cap = max(0, int(max_per_sector))

    def _run_pass(source: list[dict[str, Any]]) -> list[dict[str, Any]]:
        chosen: list[dict[str, Any]] = []
        counts: dict[str, int] = {}
        for cand in source:
            sec = str(cand.get("sector") or "Autre")
            cur = counts.get(sec, 0)
            if cap > 0 and cur >= cap:
                continue
            counts[sec] = cur + 1
            chosen.append(cand)
            if len(chosen) >= n_target:
                break
        return chosen

    if exclude_overweight_sectors:
        underweight_pool = [
            c for c in ordered if float(c.get("current_sector_weight_pct") or 0.0) < overweight_threshold_pct
        ]
        picked = _run_pass(underweight_pool)
        if picked:
            return picked

    return _run_pass(ordered)


def _build_scenario_allocations(
    candidates: list[dict[str, Any]],
    *,
    budget_eur: float,
    default_pocket_id: str,
    pea_pocket_id: str,
    non_pea_pocket_id: str,
    mode: str,
    max_per_sector: int = 1,
    target_lines: int = 5,
    exclude_overweight_sectors: bool = True,
) -> list[dict[str, Any]]:
    if budget_eur <= 0 or not candidates:
        return []

    eligible = [c for c in candidates if c["verdict"] in ("bon_prix", "prix_juste")]
    if not eligible:
        eligible = [c for c in candidates if c["verdict"] != "piege_potentiel"]

    if mode == "safe_value_yield":
        ranked = sorted(
            eligible,
            key=lambda c: (
                1 if c["verdict"] == "bon_prix" else 0,
                (c["dividend_yield_pct"] or 0.0) * 0.6 + ((c["div_safety_score"] or 60.0) / 20.0),
            ),
            reverse=True,
        )
    elif mode == "kings_growth":
        ranked = sorted(
            eligible,
            key=lambda c: (
                1 if (c["div_consecutive_growth_years"] or 0) >= 15 else 0,
                (c["chowder_score"] or c["dividend_yield_pct"] or 0.0),
                c["rank_score"],
            ),
            reverse=True,
        )
    else:  # diversified_monthly : privilégie versements fréquents + secteurs absents/sous-pondérés
        ranked = sorted(
            eligible,
            key=lambda x: (
                1 if x["diversifies_portfolio"] else 0,
                1 if (x["div_payments_per_year"] or 0) >= 4 else 0,
                -float(x.get("current_sector_weight_pct") or 0.0),
                x["rank_score"],
            ),
            reverse=True,
        )

    eff_cap = 1 if (mode == "diversified_monthly" and max_per_sector == 0) else max_per_sector
    picked = _pick_with_sector_rules(
        ranked,
        target_lines=target_lines,
        max_per_sector=eff_cap,
        exclude_overweight_sectors=exclude_overweight_sectors,
    )
    if not picked:
        return []
    per_line = round(budget_eur / len(picked), 2)
    out = []
    for c in picked:
        if c["pea_eligible"] and pea_pocket_id:
            pid = pea_pocket_id
        elif non_pea_pocket_id:
            pid = non_pea_pocket_id
        else:
            pid = default_pocket_id
        out.append({"symbol": c["symbol"], "pocket_id": pid, "amount_eur": per_line})
    return out


def build_advisor_overview(
    db_path: Path,
    user_id: str,
    *,
    portfolio_id: str | None = "all",
    deploy_pct: float = 60.0,
    custom_budget_eur: float | None = None,
    pea_only: bool | None = None,
    max_per_sector: int = 1,
    target_lines: int = 5,
    exclude_overweight_sectors: bool = True,
) -> dict[str, Any]:
    """Construit le tableau de bord complet de l'Agent & Simulateur Cash."""
    init_warehouse(db_path)
    snap = compute_portfolio_snapshot(db_path, user_id, portfolio_id=portfolio_id, range_key="1y")
    fx_map = load_fx_to_eur_map(db_path)
    ports = snap["portfolios"]

    active_ports = (
        [p for p in ports if p["id"] == portfolio_id]
        if (portfolio_id and portfolio_id != "all")
        else ports
    )
    is_single_pea = len(active_ports) == 1 and active_ports[0]["account_type"] == "pea"
    eff_pea_only = pea_only if pea_only is not None else is_single_pea

    cash_pockets = []
    pea_pocket_id = ""
    non_pea_pocket_id = ""
    for p in active_ports:
        c_eur = round(convert_amount_to_eur(p["cash_balance"], p["currency"], fx_map=fx_map) or 0.0, 2)
        cash_pockets.append(
            {
                "id": p["id"],
                "name": p["name"],
                "account_type": p["account_type"],
                "cash_eur": c_eur,
            }
        )
        if p["account_type"] == "pea" and not pea_pocket_id:
            pea_pocket_id = p["id"]
        elif p["account_type"] != "pea" and not non_pea_pocket_id:
            non_pea_pocket_id = p["id"]
    default_pocket_id = active_ports[0]["id"] if active_ports else ""

    total_cash_eur = float(snap["summary"]["cash_eur"])
    pct = max(5.0, min(100.0, float(deploy_pct)))
    if custom_budget_eur is not None and custom_budget_eur > 0:
        target_budget_eur = round(float(custom_budget_eur), 2)
    elif total_cash_eur > 0:
        target_budget_eur = round(total_cash_eur * (pct / 100.0), 2)
    else:
        # Si l'utilisateur a 0 € de liquidités saisies, proposer un budget de simulation par défaut de 2 000 €
        target_budget_eur = 2000.0

    held_syms = {str(h["symbol"]).upper() for h in snap["holdings"]}
    sec_weights = {b["label"]: float(b["weight_pct"]) for b in snap["breakdowns"]["by_sector"]}

    pool = _load_candidate_pool(
        db_path,
        pea_only=eff_pea_only,
        fx_map=fx_map,
        held_symbols=held_syms,
        sector_weights=sec_weights,
    )

    clean_max_sec = max(0, min(12, int(max_per_sector)))
    clean_target_lines = max(2, min(12, int(target_lines)))

    raw_buyable = [c for c in pool if c["verdict"] in ("bon_prix", "prix_juste")]
    buyable = _select_sector_balanced_candidates(raw_buyable, limit=28, per_sector_initial_cap=3)
    expensive_or_trap = _select_sector_balanced_candidates(
        [c for c in pool if c["verdict"] in ("trop_chere", "piege_potentiel")],
        limit=6,
        per_sector_initial_cap=2,
    )
    curated_candidates = buyable + expensive_or_trap

    scenarios = []
    for sc_id, sc_title, sc_desc, sc_mode in (
        (
            "safe_value_yield",
            "Rendement Sûr & Bon Prix",
            "Maximise les dividendes immédiats sur des titres décotés ou à prix juste avec Score de Sûreté élevé.",
            "safe_value_yield",
        ),
        (
            "kings_growth",
            "Dividend Kings & Croissance",
            "Privilégie les séries longues de hausses de dividendes (Kings / Aristocrats / Chowder) sans surpayer.",
            "kings_growth",
        ),
        (
            "diversified_monthly",
            "Diversification & Lissage Mensuel",
            "Complète les secteurs peu représentés de votre portefeuille et renforce la régularité des encaissements.",
            "diversified_monthly",
        ),
    ):
        allocs = _build_scenario_allocations(
            raw_buyable or buyable,
            budget_eur=target_budget_eur,
            default_pocket_id=default_pocket_id,
            pea_pocket_id=pea_pocket_id,
            non_pea_pocket_id=non_pea_pocket_id,
            mode=sc_mode,
            max_per_sector=clean_max_sec,
            target_lines=clean_target_lines,
            exclude_overweight_sectors=exclude_overweight_sectors,
        )
        sim = simulate_cash_allocation(
            db_path,
            user_id,
            portfolio_id=portfolio_id,
            allocations=allocs,
        )
        scenarios.append(
            {
                "id": sc_id,
                "title": sc_title,
                "description": sc_desc,
                "allocations": allocs,
                "simulation": sim,
            }
        )

    overweight_sectors = [
        {"sector": lbl, "weight_pct": round(w, 1)}
        for lbl, w in sorted(sec_weights.items(), key=lambda kv: kv[1], reverse=True)
        if w >= 25.0
    ]

    return {
        "portfolio_id": portfolio_id or "all",
        "pea_only": eff_pea_only,
        "total_cash_eur": round(total_cash_eur, 2),
        "deploy_pct": pct,
        "target_budget_eur": target_budget_eur,
        "diversification": {
            "max_per_sector": clean_max_sec,
            "target_lines": clean_target_lines,
            "exclude_overweight_sectors": bool(exclude_overweight_sectors),
            "overweight_sectors": overweight_sectors,
        },
        "cash_pockets": cash_pockets,
        "candidates": curated_candidates,
        "scenarios": scenarios,
    }


def apply_cash_simulation(
    db_path: Path,
    user_id: str,
    *,
    allocations: list[dict[str, Any]],
) -> dict[str, Any]:
    """Applique atomiquement une simulation validée : crée/renforce les lignes et débite les liquidités."""
    init_warehouse(db_path)
    fx_map = load_fx_to_eur_map(db_path)
    if not allocations:
        raise ValueError("Aucune allocation à appliquer.")

    applied_count = 0
    total_debited_eur = 0.0

    with _connect(db_path) as conn:
        ports = {
            str(r["id"]): dict(r)
            for r in conn.execute(
                "SELECT * FROM finance_user_portfolios WHERE user_id = ?",
                (user_id,),
            ).fetchall()
        }
        if not ports:
            raise ValueError("Créez d'abord une poche de portefeuille.")
        fallback_pid = next(iter(ports))

        for alloc in allocations:
            sym = str(alloc.get("symbol") or "").strip().upper()
            amt_eur = float(_num(alloc.get("amount_eur")) or 0.0)
            if not sym or amt_eur <= 0:
                continue
            pid = str(alloc.get("pocket_id") or "").strip() or fallback_pid
            if pid not in ports:
                raise KeyError("Poche de destination introuvable.")

            sr = conn.execute(
                "SELECT name, currency, price FROM finance_screener_snapshots WHERE symbol = ?",
                (sym,),
            ).fetchone()
            px = _num(sr["price"]) if sr else None
            curr = str(sr["currency"] if sr and sr["currency"] else "EUR").upper()
            name = str(sr["name"] if sr and sr["name"] else sym)
            if not px or px <= 0:
                raise ValueError(f"Cours indisponible pour {sym}.")
            fx_unit = convert_amount_to_eur(1.0, curr, is_per_share_price=True, fx_map=fx_map) or 1.0
            px_eur = px * fx_unit
            qty_add = round(amt_eur / px_eur, 4)
            if qty_add <= 0:
                continue

            existing = conn.execute(
                """
                SELECT id, quantity, avg_cost FROM finance_user_portfolio_holdings
                WHERE user_id = ? AND portfolio_id = ? AND UPPER(symbol) = ?
                LIMIT 1
                """,
                (user_id, pid, sym),
            ).fetchone()
            now_iso = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat()
            if existing:
                old_q = float(existing["quantity"] or 0.0)
                old_c = _num(existing["avg_cost"])
                new_q = round(old_q + qty_add, 4)
                new_c = (
                    round(((old_q * old_c) + (qty_add * px)) / new_q, 4)
                    if (old_c is not None and old_c > 0 and new_q > 0)
                    else px
                )
                conn.execute(
                    """
                    UPDATE finance_user_portfolio_holdings
                    SET quantity = ?, avg_cost = ?, updated_at = ?
                    WHERE id = ? AND user_id = ?
                    """,
                    (new_q, new_c, now_iso, existing["id"], user_id),
                )
            else:
                conn.commit()
                add_portfolio_holding(
                    db_path,
                    user_id,
                    pid,
                    symbol=sym,
                    name=name,
                    asset_type="stock",
                    quantity=qty_add,
                    avg_cost=px,
                    cost_currency=curr,
                )

            # Débiter le cash de la poche (dans la devise de la poche, borné à >= 0)
            p_row = conn.execute(
                "SELECT cash_balance, currency FROM finance_user_portfolios WHERE id = ? AND user_id = ?",
                (pid, user_id),
            ).fetchone()
            if p_row:
                p_curr = str(p_row["currency"] or "EUR").upper()
                p_fx = convert_amount_to_eur(1.0, p_curr, fx_map=fx_map) or 1.0
                debit_native = amt_eur / p_fx if p_fx > 0 else amt_eur
                new_cash = max(0.0, round(float(p_row["cash_balance"] or 0.0) - debit_native, 2))
                conn.execute(
                    "UPDATE finance_user_portfolios SET cash_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?",
                    (new_cash, now_iso, pid, user_id),
                )

            applied_count += 1
            total_debited_eur += amt_eur

        conn.commit()

    return {
        "applied_count": applied_count,
        "total_debited_eur": round(total_debited_eur, 2),
    }
