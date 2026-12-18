"""Module Sprout pour la normalisation historique des splits/attributions gratuites,
l'ancrage sans look-ahead des cours de référence annuels et le point courant TTM
de `GET /api/finance/annual-history` (0 crédit API, lecture SQLite pure).
"""

from __future__ import annotations

import bisect
from datetime import date, datetime, timedelta, timezone
import math
from pathlib import Path
from typing import Any

from .finance_currency import (
    conversion_factor,
    extract_eodhd_reporting_currency,
    major_currency_and_unit_factor,
    scale_bars_prices,
)
from .finance_eodhd_extras import resolve_country_iso3
from .finance_intrinsic import (
    compute_intrinsic_valuations,
    extract_consensus_revenue_growth,
    resolve_domicile_country_iso2,
)
from .finance_ratio_guards import resolve_eod_dividend_yield_pct, sanitize_beta
from .finance_scores import compute_uncle_stock_scores
from .finance_screener_metrics import load_fx_to_eur_map
from .finance_technicals import _EODHD_ADJ_OVERFLOW_CAP, normalize_split_adjusted_bars
from .finance_warehouse import (
    _connect,
    get_snapshot,
    get_stored_eod_bars,
    load_fundamental_series,
)

_COUNTRY_NAME_TO_ISO3 = {
    "FRANCE": "FRA",
    "GERMANY": "DEU",
    "ALLEMAGNE": "DEU",
    "UNITED STATES": "USA",
    "USA": "USA",
    "US": "USA",
    "ÉTATS-UNIS": "USA",
    "ETATS-UNIS": "USA",
    "UNITED KINGDOM": "GBR",
    "UK": "GBR",
    "ROYAUME-UNI": "GBR",
    "SWITZERLAND": "CHE",
    "SUISSE": "CHE",
    "NETHERLANDS": "NLD",
    "PAYS-BAS": "NLD",
    "BELGIUM": "BEL",
    "BELGIQUE": "BEL",
    "ITALY": "ITA",
    "ITALIE": "ITA",
    "SPAIN": "ESP",
    "ESPAGNE": "ESP",
    "JAPAN": "JPN",
    "JAPON": "JPN",
    "CANADA": "CAN",
    "AUSTRALIA": "AUS",
    "IRELAND": "IRL",
    "SWEDEN": "SWE",
    "SUÈDE": "SWE",
    "DENMARK": "DNK",
    "FINLAND": "FIN",
    "NORWAY": "NOR",
    "CHINA": "CHN",
    "TAIWAN": "TWN",
    "SOUTH KOREA": "KOR",
}


def _num(val: Any) -> float | None:
    if isinstance(val, bool) or val is None:
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def _r(val: float | None, ndigits: int = 2) -> float | None:
    if val is None or not math.isfinite(val):
        return None
    return round(val, ndigits)


def normalize_country_iso3(raw_country: str | None, symbol: str = "", eod_fund: dict[str, Any] | None = None) -> str:
    """Normalise un code ou libellé pays (`France`, `FR`, `FRA`) en code ISO-3 attendu par `_MARGINAL_TAX_RATES`."""
    if eod_fund:
        resolved = resolve_country_iso3(eod_fund, symbol)
        if resolved and len(resolved) == 3:
            return resolved
    cleaned = (raw_country or "").strip().upper()
    if len(cleaned) == 3 and cleaned.isalpha():
        return cleaned
    if cleaned in _COUNTRY_NAME_TO_ISO3:
        return _COUNTRY_NAME_TO_ISO3[cleaned]
    if symbol:
        return resolve_country_iso3(None, symbol)
    return "USA"


def resolve_post_period_ref_prices(
    bars: list[dict[str, Any]] | None,
    sorted_dates: list[str],
    *,
    lag_days: int = 90,
) -> tuple[dict[str, float], dict[str, str]]:
    """Associe à chaque clôture fiscale `dt` la 1re séance `>= dt + lag_days` (sans look-ahead).

    Repli gracieux sur la 1re séance `>= dt`, puis sur la dernière séance disponible si l'historique
    boursier fourni s'arrête avant `dt` (ex. fixtures synthétiques de test).
    """
    prices: dict[str, float] = {}
    ref_dates: dict[str, str] = {}
    if not bars or not sorted_dates:
        return prices, ref_dates

    norm_bars = normalize_split_adjusted_bars(bars)
    dated_bars: list[tuple[str, float]] = []
    for b in norm_bars:
        ds = str(b.get("date") or "")[:10]
        px = _num(b.get("adjusted_close")) or _num(b.get("close"))
        if len(ds) == 10 and px is not None and px > 0:
            dated_bars.append((ds, round(px, 4)))
    if not dated_bars:
        return prices, ref_dates

    dated_bars.sort(key=lambda item: item[0])
    bar_dates = [item[0] for item in dated_bars]

    for dt in sorted_dates:
        iso_dt = str(dt)[:10]
        yr = iso_dt[:4]
        try:
            target_dt = (date.fromisoformat(iso_dt) + timedelta(days=max(0, lag_days))).isoformat()
        except ValueError:
            target_dt = iso_dt
        idx = bisect.bisect_left(bar_dates, target_dt)
        if idx >= len(dated_bars):
            idx = bisect.bisect_left(bar_dates, iso_dt)
        if idx >= len(dated_bars):
            idx = len(dated_bars) - 1
        chosen_dt, chosen_px = dated_bars[idx]
        prices[iso_dt] = chosen_px
        ref_dates[iso_dt] = chosen_dt
        prices[yr] = chosen_px
        ref_dates[yr] = chosen_dt
    return prices, ref_dates


def _parse_split_factor(raw_factor: Any) -> float | None:
    if raw_factor is None:
        return None
    txt = str(raw_factor).strip().replace("/", ":")
    if ":" in txt:
        parts = txt.split(":", 1)
        num_v, den_v = _num(parts[0]), _num(parts[1])
        if num_v and den_v and num_v > 0 and den_v > 0:
            return num_v / den_v
    val = _num(txt)
    return val if (val is not None and val > 0) else None


def detect_corporate_split_events(
    raw_bars: list[dict[str, Any]] | None,
    eod_fund: dict[str, Any] | None = None,
) -> list[tuple[str, float]]:
    """Détecte les dates et ratios de splits / attributions gratuites (ex. 11:10 -> 1.10, 10:1 -> 10.0)."""
    candidates: list[tuple[str, float]] = []
    if raw_bars:
        valid: list[tuple[str, float, float]] = []
        for b in raw_bars:
            if not isinstance(b, dict):
                continue
            ds = str(b.get("date") or b.get("bar_date") or "")[:10]
            c = _num(b.get("raw_close")) or _num(b.get("close"))
            a = _num(b.get("adjusted_close"))
            if len(ds) == 10 and c and c > 0 and a and 0 < a < _EODHD_ADJ_OVERFLOW_CAP:
                valid.append((ds, c, a))
        valid.sort(key=lambda x: x[0])
        for i in range(1, len(valid)):
            d1, c1, a1 = valid[i]
            _d0, c0, a0 = valid[i - 1]
            r_raw = c1 / c0
            r_adj = a1 / a0
            if r_raw <= 0 or r_adj <= 0:
                continue
            factor = r_adj / r_raw
            # Filtre les détachements de dividendes ordinaires (< 8.5%) ; validé ensuite contre le saut d'actions
            if factor >= 1.085 or factor <= (1.0 / 1.085):
                candidates.append((d1, factor))

    splits_meta = (eod_fund or {}).get("SplitsDividends") or {}
    last_dt = str(splits_meta.get("LastSplitDate") or "").strip()[:10]
    last_fac = _parse_split_factor(splits_meta.get("LastSplitFactor"))
    if len(last_dt) == 10 and last_fac and (last_fac >= 1.085 or last_fac <= (1.0 / 1.085)):
        candidates.append((last_dt, last_fac))

    if not candidates:
        return []
    candidates.sort(key=lambda x: x[0])
    deduped: list[tuple[str, float]] = []
    for ds, fac in candidates:
        if deduped:
            prev_ds, _ = deduped[-1]
            try:
                if abs((date.fromisoformat(ds) - date.fromisoformat(prev_ds)).days) <= 15:
                    deduped[-1] = (ds, fac)
                    continue
            except ValueError:
                pass
        deduped.append((ds, fac))
    return deduped


def normalize_unadjusted_split_series(
    ann_series: dict[str, dict[str, float | None]],
    sorted_dates: list[str],
    *,
    raw_bars: list[dict[str, Any]] | None = None,
    eod_fund: dict[str, Any] | None = None,
    qtr_series: dict[str, dict[str, float | None]] | None = None,
    latest_shares: float | None = None,
) -> dict[str, dict[str, float | None]]:
    """Ajuste les actions et BPA annuels historiques uniquement pour les splits/attributions non retraités.

    Un événement `(split_date, factor)` n'est appliqué aux exercices `< split_date` que si le nombre
    d'actions publié autour de `split_date` saute effectivement d'un facteur `~factor` (±7,5 %), ce qui :
    - corrige les attributions gratuites non rétro-ajustées dans EODHD (ex. Air Liquide 11:10 en 2024 et 2026) ;
    - ne double-ajuste jamais les splits déjà retraités par le fournisseur (ex. NVDA 10:1 ou Air Liquide 2022) ;
    - n'altère jamais les augmentations de capital payantes (absentes des corporate actions de split).
    """
    events = detect_corporate_split_events(raw_bars, eod_fund)
    if not events or not ann_series or not sorted_dates:
        return ann_series

    obs_map: dict[str, float] = {}
    for dt in sorted_dates:
        sh = _num((ann_series.get("CommonStockSharesOutstanding") or {}).get(dt)) or _num(
            (ann_series.get("DilutedAverageShares") or {}).get(dt)
        )
        if sh and sh > 0:
            obs_map[str(dt)[:10]] = sh
    if qtr_series:
        q_sh_map = qtr_series.get("CommonStockSharesOutstanding") or qtr_series.get("DilutedAverageShares") or {}
        for q_dt, q_val in q_sh_map.items():
            q_sh = _num(q_val)
            iso_q = str(q_dt)[:10]
            if len(iso_q) == 10 and q_sh and q_sh > 0 and iso_q > str(sorted_dates[-1])[:10]:
                obs_map[iso_q] = q_sh
    if latest_shares and latest_shares > 0:
        max_dt = max(obs_map, default=str(sorted_dates[-1])[:10])
        if max_dt <= events[-1][0]:
            obs_map["9999-12-31"] = latest_shares

    obs_timeline = sorted(obs_map.items(), key=lambda x: x[0])
    if len(obs_timeline) < 2:
        return ann_series

    unadjusted_splits: list[tuple[str, float]] = []
    for sp_dt, sp_fac in events:
        before = [sh for dt_o, sh in obs_timeline if dt_o < sp_dt]
        after = [sh for dt_o, sh in obs_timeline if dt_o >= sp_dt]
        if not before or not after:
            continue
        sh_before, sh_after = before[-1], after[0]
        if sh_before <= 0 or sh_after <= 0:
            continue
        jump_ratio = (sh_after / sh_before) / sp_fac
        if 0.925 <= jump_ratio <= 1.075:
            unadjusted_splits.append((sp_dt, sp_fac))

    if not unadjusted_splits:
        return ann_series

    adjusted = {k: dict(v) if isinstance(v, dict) else v for k, v in ann_series.items()}
    share_cols = ("CommonStockSharesOutstanding", "DilutedAverageShares")
    per_share_cols = ("DilutedEPS", "BasicEPS")

    for dt in sorted_dates:
        iso_dt = str(dt)[:10]
        cum_factor = 1.0
        for sp_dt, sp_fac in unadjusted_splits:
            if iso_dt < sp_dt:
                cum_factor *= sp_fac
        if abs(cum_factor - 1.0) <= 1e-6:
            continue
        for sk in share_cols:
            if sk in adjusted and dt in adjusted[sk] and _num(adjusted[sk][dt]) is not None:
                adjusted[sk][dt] = float(adjusted[sk][dt]) * cum_factor  # type: ignore[arg-type]
        for pk in per_share_cols:
            if pk in adjusted and dt in adjusted[pk] and _num(adjusted[pk][dt]) is not None:
                adjusted[pk][dt] = float(adjusted[pk][dt]) / cum_factor  # type: ignore[arg-type]

    return adjusted


def extract_balance_deductions_by_year(
    eod_fund: dict[str, Any] | None,
) -> tuple[dict[str, float], dict[str, float], float | None, float | None]:
    """Extrait `(pref_by_year, nci_by_year, latest_pref, latest_nci)` depuis le snapshot EODHD local."""
    pref_by_yr: dict[str, float] = {}
    nci_by_yr: dict[str, float] = {}
    latest_pref: float | None = None
    latest_nci: float | None = None
    fin = ((eod_fund or {}).get("Financials") or {}).get("Balance_Sheet") or {}
    yearly = fin.get("yearly") if isinstance(fin, dict) else None
    last_y_dt = ""
    if isinstance(yearly, dict):
        for dt_k in sorted(yearly):
            row = yearly.get(dt_k)
            if not isinstance(row, dict):
                continue
            yr = str(dt_k)[:4]
            p_val = _num(row.get("preferredStockTotalEquity")) or _num(row.get("preferredStockRedeemable"))
            n_val = _num(row.get("noncontrollingInterestInConsolidatedEntity")) or _num(row.get("minorityInterest"))
            if p_val is not None:
                pref_by_yr[yr] = p_val
                latest_pref = p_val
            if n_val is not None:
                nci_by_yr[yr] = n_val
                latest_nci = n_val
            last_y_dt = str(dt_k)[:10]
    quarterly = fin.get("quarterly") if isinstance(fin, dict) else None
    if isinstance(quarterly, dict):
        q_dates = sorted(k for k in quarterly if str(k)[:10] > last_y_dt and isinstance(quarterly.get(k), dict))
        if q_dates:
            q_row = quarterly[q_dates[-1]]
            qp = _num(q_row.get("preferredStockTotalEquity")) or _num(q_row.get("preferredStockRedeemable"))
            qn = _num(q_row.get("noncontrollingInterestInConsolidatedEntity")) or _num(q_row.get("minorityInterest"))
            if qp is not None:
                latest_pref = qp
            if qn is not None:
                latest_nci = qn
    return pref_by_yr, nci_by_yr, latest_pref, latest_nci


def _parse_iso_ts(raw_ts: str | None) -> datetime | None:
    if not raw_ts:
        return None
    txt = str(raw_ts).strip()
    if not txt:
        return None
    if txt.endswith("Z"):
        txt = txt[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(txt)
    except ValueError:
        return None
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def is_annual_computed_stale(
    rows: list[dict[str, Any]],
    *,
    schema_version: int,
    fundamentals_updated_at: str | None = None,
) -> bool:
    """Vérifie si les lignes précalculées doivent être régénérées (version schéma ou fondamentaux plus récents)."""
    if not rows:
        return True
    if any(int(r.get("schema_version") or 0) < schema_version for r in rows):
        return True
    fund_dt = _parse_iso_ts(fundamentals_updated_at)
    if fund_dt is None:
        return False
    comp_dts = [_parse_iso_ts(r.get("computed_at")) for r in rows]
    valid_comp = [d for d in comp_dts if d is not None]
    if not valid_comp:
        return True
    # Tolérance de 5s pour éviter un recalcul redondant juste après une écriture synchrone du Dossier
    return (fund_dt - min(valid_comp)).total_seconds() > 5.0


def get_fundamentals_latest_timestamp(db_path: Path, symbol: str) -> str | None:
    """Retourne le plus récent `updated_at` local des fondamentaux/snapshots screener d'un titre."""
    sym = (symbol or "").strip().upper()
    if not sym or not db_path.exists():
        return None
    candidates: list[str] = []
    snap = get_snapshot(db_path, sym, "fundamentals", include_raw=False)
    if snap and snap.get("updated_at"):
        candidates.append(str(snap["updated_at"]))
    try:
        with _connect(db_path) as conn:
            row = conn.execute(
                "SELECT fundamentals_updated_at FROM finance_screener_snapshots WHERE symbol = ? LIMIT 1",
                (sym,),
            ).fetchone()
            if row and row[0]:
                candidates.append(str(row[0]))
            f_row = conn.execute(
                "SELECT MAX(updated_at) FROM finance_fundamental_facts WHERE symbol = ?",
                (sym,),
            ).fetchone()
            if f_row and f_row[0]:
                candidates.append(str(f_row[0]))
    except Exception:
        pass
    parsed = [(ts, _parse_iso_ts(ts)) for ts in candidates]
    valid = [(ts, dt) for ts, dt in parsed if dt is not None]
    if not valid:
        return None
    return max(valid, key=lambda item: item[1])[0]


def _dedupe_annual_by_year(
    ann_series: dict[str, dict[str, float | None]],
) -> tuple[dict[str, dict[str, float | None]], list[str]]:
    raw_dates = sorted({str(d) for vals in ann_series.values() if isinstance(vals, dict) for d, v in vals.items() if v is not None})
    if not raw_dates:
        return {}, []
    by_yr: dict[str, list[str]] = {}
    for d in raw_dates:
        by_yr.setdefault(d[:4], []).append(d)
    deduped_dates: list[str] = []
    merged: dict[str, dict[str, float | None]] = {}
    for yr in sorted(by_yr):
        yr_dates = by_yr[yr]
        canon_dt = yr_dates[-1]
        deduped_dates.append(canon_dt)
        for mk, d_map in ann_series.items():
            if not isinstance(d_map, dict):
                continue
            chosen: float | None = None
            for d in yr_dates:
                v = _num(d_map.get(d))
                if v is not None:
                    chosen = v
            if chosen is not None:
                merged.setdefault(mk, {})[canon_dt] = chosen
    return merged, deduped_dates


def build_ttm_history_row(db_path: Path, symbol: str) -> dict[str, Any] | None:
    """Construit le point final `fiscal_year = 'TTM'` depuis SQLite dès qu'un trimestre post-clôture existe."""
    sym = (symbol or "").strip().upper()
    if not sym or not db_path.exists():
        return None

    ann_raw, ann_curr, _, _ = load_fundamental_series(db_path, sym, "annual")
    qtr_series, qtr_curr, _, _ = load_fundamental_series(db_path, sym, "quarterly")
    ann_series, ann_dates = _dedupe_annual_by_year(ann_raw)
    if not ann_dates or not qtr_series:
        return None

    last_ann_dt = str(ann_dates[-1])[:10]
    interim_dates = sorted({
        str(d)[:10]
        for m_map in qtr_series.values()
        if isinstance(m_map, dict)
        for d, v in m_map.items()
        if _num(v) is not None and len(str(d)) >= 10 and str(d)[:10] > last_ann_dt
    })
    if not interim_dates:
        return None
    ttm_date = interim_dates[-1]

    fund_snap = get_snapshot(db_path, sym, "fundamentals", include_raw=True)
    eod_fund = (fund_snap or {}).get("raw") if isinstance((fund_snap or {}).get("raw"), dict) else None
    gen = (eod_fund or {}).get("General") or {}
    hl = (eod_fund or {}).get("Highlights") or {}
    tech = (eod_fund or {}).get("Technicals") or {}
    shares_st = (eod_fund or {}).get("SharesStats") or {}

    snap_row: dict[str, Any] = {}
    try:
        with _connect(db_path) as conn:
            r = conn.execute(
                "SELECT currency, country, beta, market_cap, price, dividend_yield_pct, piotroski_f, altman_z, ih_score "
                "FROM finance_screener_snapshots WHERE symbol = ? LIMIT 1",
                (sym,),
            ).fetchone()
            if r:
                snap_row = dict(r)
    except Exception:
        snap_row = {}

    stored_bars = get_stored_eod_bars(db_path, sym)
    last_bar_px = (_num(stored_bars[-1].get("close")) or _num(stored_bars[-1].get("adjusted_close"))) if stored_bars else None
    trading_cur = str(gen.get("CurrencyCode") or snap_row.get("currency") or ann_curr or qtr_curr or "USD").strip().upper()
    rep_cur = (
        extract_eodhd_reporting_currency(eod_fund, fallback=str(ann_curr or qtr_curr or ""))
        or major_currency_and_unit_factor(trading_cur)[0]
        or trading_cur
    )
    fx_rates = load_fx_to_eur_map(db_path)
    px_to_rep = conversion_factor(trading_cur, rep_cur, from_is_per_share_price=True, fx_map=fx_rates)
    mc_to_rep = conversion_factor(trading_cur, rep_cur, from_is_per_share_price=False, fx_map=fx_rates)

    price_raw = last_bar_px or _num(snap_row.get("price"))
    mcap_raw = _num(hl.get("MarketCapitalization")) or _num(snap_row.get("market_cap"))
    price_rep = (price_raw * px_to_rep) if (price_raw is not None and px_to_rep is not None) else price_raw
    mcap_rep = (mcap_raw * mc_to_rep) if (mcap_raw is not None and mc_to_rep is not None) else mcap_raw
    bars_rep = scale_bars_prices(stored_bars, px_to_rep)

    shares_out = _num(shares_st.get("SharesOutstanding"))
    eff_shares = shares_out or ((mcap_rep / price_rep) if (mcap_rep and price_rep and price_rep > 0) else None)
    beta_val = sanitize_beta(_num(tech.get("Beta")) if _num(tech.get("Beta")) is not None else _num(snap_row.get("beta")))
    div_yield_pct = resolve_eod_dividend_yield_pct(eod_fund, None, market_cap=mcap_raw)
    if div_yield_pct is None:
        div_yield_pct = _num(snap_row.get("dividend_yield_pct"))

    country_iso3 = normalize_country_iso3(snap_row.get("country"), symbol=sym, eod_fund=eod_fund)
    macro_snap = get_snapshot(db_path, f"__MACRO_{country_iso3}__", "macro_context", include_raw=False)
    macro_ctx = (macro_snap or {}).get("normalized") if isinstance((macro_snap or {}).get("normalized"), dict) else None
    _, _, latest_pref, latest_nci = extract_balance_deductions_by_year(eod_fund)
    pio_f = _num(snap_row.get("piotroski_f"))

    _cons_rg, _cons_n = extract_consensus_revenue_growth(eod_fund)
    iv_res = compute_intrinsic_valuations(
        ann_series=ann_series,
        dates=ann_dates,
        current_price=price_rep,
        currency=rep_cur,
        country_iso3=country_iso3,
        beta=beta_val,
        shares_override=eff_shares,
        dividend_yield_pct=div_yield_pct,
        preferred_stock=latest_pref,
        minority_interest=latest_nci,
        macro_context=macro_ctx,
        piotroski_score=int(round(pio_f)) if pio_f is not None else None,
        bars=bars_rep,
        qtr_series=qtr_series,
        sector=gen.get("Sector"),
        industry=gen.get("Industry"),
        consensus_rev_growth=_cons_rg,
        consensus_analysts=_cons_n,
        domicile_country_iso2=resolve_domicile_country_iso2(eod_fund),
    )
    if not iv_res.get("available"):
        return None

    iv_map: dict[str, float] = {}
    w_val = _num((iv_res.get("cost_of_capital") or {}).get("wacc_pct"))
    if w_val is not None and (_rw := _r(w_val)) is not None:
        iv_map["wacc_pct"] = _rw
    s_corr = _num(((iv_res.get("summary") or {}).get("corrected") or {}).get("intrinsic_value"))
    if s_corr is not None and (_rc := _r(s_corr)) is not None:
        iv_map["iv_summary_corrected"] = _rc
    s_us = _num(((iv_res.get("summary") or {}).get("unclestock") or {}).get("intrinsic_value"))
    if s_us is not None and (_ru := _r(s_us)) is not None:
        iv_map["iv_summary_unclestock"] = _ru
    for m in iv_res.get("methods") or []:
        if not isinstance(m, dict) or not m.get("id"):
            continue
        mv = _num(m.get("corrected_value"))
        if mv is None:
            mv = _num(m.get("unclestock_value"))
        if mv is not None and (_rm := _r(mv)) is not None:
            iv_map[f"iv_{m['id']}"] = _rm

    scores_map: dict[str, float] = {}
    for sk in ("ih_score", "piotroski_f", "altman_z"):
        sv = _num(snap_row.get(sk))
        if sv is not None and (_rs := _r(sv)) is not None:
            scores_map[sk] = _rs
    try:
        us_scores = compute_uncle_stock_scores(
            ann_series=ann_series,
            dates=ann_dates,
            current_price=price_rep,
            shares_override=eff_shares,
            eod_fund=eod_fund,
            capital_valuation={"price": price_rep, "market_cap": mcap_rep, "dividend_yield_pct": div_yield_pct},
            intrinsic_valuation=iv_res,
            piotroski_score=int(round(pio_f)) if pio_f is not None else None,
            bars=bars_rep,
            currency=rep_cur,
            fx_map=fx_rates,
        )
        for item in us_scores.get("items") or []:
            if not isinstance(item, dict) or not item.get("id"):
                continue
            ver = item.get("verified") or {}
            if ver.get("available") and (_vs := _num(ver.get("final_score"))) is not None and (_rvs := _r(_vs)) is not None:
                scores_map[f"us_{item['id']}"] = _rvs
    except Exception:
        pass

    return {
        "fiscal_year": "TTM",
        "period_date": ttm_date,
        "ref_price": round(price_rep, 4) if price_rep is not None else None,
        "scores": scores_map,
        "intrinsic": iv_map,
    }
