"""Intelligence Dividendes : Dividend Kings (50+ ans), Aristocrats (25+ ans), Score de Sûreté & Univers."""

from __future__ import annotations

import math
from typing import Any

DIVIDEND_EXTENDED_FIELDS: tuple[dict[str, Any], ...] = (
    {
        "key": "div_consecutive_growth_years",
        "label": "Années consécutives de hausse div.",
        "category": "quality",
        "subgroup": "Dividendes",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Nombre d'années consécutives d'augmentation du dividende (≥50 King · ≥25 Aristocrat · ≥10 Achiever)",
    },
    {
        "key": "div_consecutive_paid_years",
        "label": "Années consécutives de versement",
        "category": "quality",
        "subgroup": "Dividendes",
        "type": "number",
        "unit": "ratio",
        "storage": "metrics",
        "description": "Nombre d'années consécutives durant lesquelles un dividende a été versé sans interruption",
    },
    {
        "key": "div_tier",
        "label": "Statut Dividende (King / Aristocrat)",
        "category": "quality",
        "subgroup": "Dividendes",
        "type": "signal",
        "options": [
            {"value": 4, "label": "👑 Dividend King (≥ 50 ans)"},
            {"value": 3, "label": "🏅 Dividend Aristocrat (≥ 25 ans)"},
            {"value": 2, "label": "📈 Dividend Achiever (≥ 10 ans)"},
            {"value": 1, "label": "Contender (≥ 5 ans)"},
            {"value": 0, "label": "Payeur standard"},
        ],
        "storage": "metrics",
        "description": "Catégorie de régularité de croissance du dividende (4=King, 3=Aristocrat, 2=Achiever, 1=Contender)",
    },
    {
        "key": "div_safety_score",
        "label": "Score de Sûreté Dividende (/100)",
        "category": "scores",
        "subgroup": "Dividendes",
        "type": "number",
        "unit": "index",
        "storage": "metrics",
        "description": "Fiabilité du dividende /100 : Payout FCF & RN, Dette nette/EBITDA, Couverture intérêts, Piotroski & historique sans coupe",
    },
    {
        "key": "div_cagr_3y_pct",
        "label": "TCAM Dividende 3A (%/an)",
        "category": "quality",
        "subgroup": "Dividendes",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "Croissance annuelle composée du dividende par action sur 3 ans (%)",
    },
    {
        "key": "div_cagr_10y_pct",
        "label": "TCAM Dividende 10A (%/an)",
        "category": "quality",
        "subgroup": "Dividendes",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "Croissance annuelle composée du dividende par action sur 10 ans (%)",
    },
    {
        "key": "div_payments_per_year",
        "label": "Fréquence dividendes (/an)",
        "category": "quality",
        "subgroup": "Dividendes",
        "type": "signal",
        "options": [
            {"value": 12, "label": "Mensuel (12×/an)"},
            {"value": 4, "label": "Trimestriel (4×/an)"},
            {"value": 2, "label": "Semestriel (2×/an)"},
            {"value": 1, "label": "Annuel (1×/an)"},
        ],
        "storage": "metrics",
        "description": "Nombre de versements de dividendes par an (12 = Mensuel, 4 = Trimestriel, 2 = Semestriel, 1 = Annuel)",
    },
    {
        "key": "div_forward_yield_pct",
        "label": "Rendement Dividende Prospectif (%)",
        "category": "valuation",
        "subgroup": "Rendements Cash",
        "type": "number",
        "unit": "pct",
        "storage": "metrics",
        "description": "Rendement annuel prospectif du dividende annoncé (Forward Annual Dividend Yield, %)",
    },
)

DIVIDEND_KINGS_US: tuple[tuple[str, str, int, str], ...] = (
    ("AWR.US", "American States Water", 70, "north_america"),
    ("DOV.US", "Dover Corporation", 69, "north_america"),
    ("NWN.US", "Northwest Natural Holding", 69, "north_america"),
    ("GPC.US", "Genuine Parts Company", 68, "north_america"),
    ("PG.US", "Procter & Gamble", 68, "north_america"),
    ("PH.US", "Parker-Hannifin", 68, "north_america"),
    ("EMR.US", "Emerson Electric", 67, "north_america"),
    ("CINF.US", "Cincinnati Financial", 64, "north_america"),
    ("KO.US", "Coca-Cola", 62, "north_america"),
    ("JNJ.US", "Johnson & Johnson", 62, "north_america"),
    ("LANC.US", "Lancaster Colony", 62, "north_america"),
    ("LOW.US", "Lowe's Companies", 62, "north_america"),
    ("CL.US", "Colgate-Palmolive", 61, "north_america"),
    ("NDSN.US", "Nordson Corporation", 61, "north_america"),
    ("FMCB.US", "Farmers & Merchants Bancorp", 59, "north_america"),
    ("HRL.US", "Hormel Foods", 58, "north_america"),
    ("ABM.US", "ABM Industries", 57, "north_america"),
    ("CWT.US", "California Water Service", 57, "north_america"),
    ("FRT.US", "Federal Realty Investment Trust", 57, "north_america"),
    ("SJW.US", "SJW Group", 57, "north_america"),
    ("SWK.US", "Stanley Black & Decker", 57, "north_america"),
    ("TGT.US", "Target Corporation", 56, "north_america"),
    ("MO.US", "Altria Group", 55, "north_america"),
    ("CBSH.US", "Commerce Bancshares", 56, "north_america"),
    ("FUL.US", "H.B. Fuller", 55, "north_america"),
    ("MSEX.US", "Middlesex Water", 52, "north_america"),
    ("SYY.US", "Sysco Corporation", 55, "north_america"),
    ("UVV.US", "Universal Corporation", 54, "north_america"),
    ("BKH.US", "Black Hills Corporation", 54, "north_america"),
    ("PPG.US", "PPG Industries", 53, "north_america"),
    ("PEP.US", "PepsiCo", 52, "north_america"),
    ("GWW.US", "W.W. Grainger", 53, "north_america"),
    ("ABT.US", "Abbott Laboratories", 52, "north_america"),
    ("ABBV.US", "AbbVie", 52, "north_america"),
    ("BDX.US", "Becton, Dickinson & Co.", 52, "north_america"),
    ("KMB.US", "Kimberly-Clark", 52, "north_america"),
    ("NUE.US", "Nucor Corporation", 51, "north_america"),
    ("SPGI.US", "S&P Global", 51, "north_america"),
    ("WMT.US", "Walmart", 51, "north_america"),
    ("RPM.US", "RPM International", 51, "north_america"),
    ("ED.US", "Consolidated Edison", 50, "north_america"),
    ("ADP.US", "Automatic Data Processing", 50, "north_america"),
    ("UBSI.US", "United Bankshares", 50, "north_america"),
    ("ITW.US", "Illinois Tool Works", 51, "north_america"),
    ("NFG.US", "National Fuel Gas", 54, "north_america"),
    ("MSA.US", "MSA Safety", 53, "north_america"),
    ("SCL.US", "Stepan Company", 56, "north_america"),
    ("TR.US", "Tootsie Roll Industries", 58, "north_america"),
    ("TNC.US", "Tennant Company", 52, "north_america"),
)

DIVIDEND_ARISTOCRATS_US: tuple[tuple[str, str, int, str], ...] = (
    ("MCD.US", "McDonald's", 48, "north_america"),
    ("MDT.US", "Medtronic", 47, "north_america"),
    ("CLX.US", "Clorox", 47, "north_america"),
    ("SHW.US", "Sherwin-Williams", 46, "north_america"),
    ("BF-B.US", "Brown-Forman", 41, "north_america"),
    ("AFL.US", "Aflac", 42, "north_america"),
    ("APD.US", "Air Products & Chemicals", 42, "north_america"),
    ("XOM.US", "Exxon Mobil", 42, "north_america"),
    ("CTAS.US", "Cintas Corporation", 41, "north_america"),
    ("BEN.US", "Franklin Resources", 44, "north_america"),
    ("PNR.US", "Pentair", 48, "north_america"),
    ("CVX.US", "Chevron Corporation", 37, "north_america"),
    ("TROW.US", "T. Rowe Price", 38, "north_america"),
    ("MKC.US", "McCormick & Company", 38, "north_america"),
    ("ECL.US", "Ecolab", 33, "north_america"),
    ("GD.US", "General Dynamics", 33, "north_america"),
    ("LIN.US", "Linde plc", 31, "north_america"),
    ("CB.US", "Chubb Limited", 31, "north_america"),
    ("O.US", "Realty Income (Mensuel)", 30, "north_america"),
    ("AOS.US", "A. O. Smith", 31, "north_america"),
    ("BRO.US", "Brown & Brown", 31, "north_america"),
    ("CAT.US", "Caterpillar", 31, "north_america"),
    ("EXPD.US", "Expeditors International", 30, "north_america"),
    ("NEE.US", "NextEra Energy", 30, "north_america"),
    ("ROP.US", "Roper Technologies", 32, "north_america"),
    ("WST.US", "West Pharmaceutical Services", 32, "north_america"),
    ("ALB.US", "Albemarle", 30, "north_america"),
    ("IBM.US", "IBM", 29, "north_america"),
    ("ESS.US", "Essex Property Trust", 30, "north_america"),
    ("ATO.US", "Atmos Energy", 40, "north_america"),
    ("CAH.US", "Cardinal Health", 38, "north_america"),
    ("CHRW.US", "C.H. Robinson Worldwide", 26, "north_america"),
    ("FAST.US", "Fastenal", 25, "north_america"),
    ("K.US", "Kellanova", 25, "north_america"),
    ("CHD.US", "Church & Dwight", 28, "north_america"),
    ("JKHY.US", "Jack Henry & Associates", 34, "north_america"),
    ("SJM.US", "J.M. Smucker", 27, "north_america"),
    ("KVUE.US", "Kenvue", 25, "north_america"),
    ("FDS.US", "FactSet Research Systems", 25, "north_america"),
    ("ERIE.US", "Erie Indemnity", 34, "north_america"),
)

DIVIDEND_ARISTOCRATS_EU: tuple[tuple[str, str, int, str], ...] = (
    ("AI.PA", "Air Liquide", 31, "eurozone"),
    ("OR.PA", "L'Oréal", 38, "eurozone"),
    ("SAN.PA", "Sanofi", 30, "eurozone"),
    ("TTE.PA", "TotalEnergies", 25, "eurozone"),
    ("MC.PA", "LVMH", 15, "eurozone"),
    ("SU.PA", "Schneider Electric", 15, "eurozone"),
    ("RI.PA", "Pernod Ricard", 14, "eurozone"),
    ("RMS.PA", "Hermès International", 14, "eurozone"),
    ("RUI.PA", "Rubis", 28, "eurozone"),
    ("VIE.PA", "Veolia Environnement", 10, "eurozone"),
    ("CS.PA", "AXA", 12, "eurozone"),
    ("EN.PA", "Bouygues", 12, "eurozone"),
    ("DG.PA", "Vinci", 11, "eurozone"),
    ("NESN.SW", "Nestlé", 29, "europe"),
    ("ROG.SW", "Roche Holding", 37, "europe"),
    ("NOVN.SW", "Novartis", 27, "europe"),
    ("GIVN.SW", "Givaudan", 23, "europe"),
    ("ZURN.SW", "Zurich Insurance", 15, "europe"),
    ("FRE.XETRA", "Fresenius SE", 29, "eurozone"),
    ("ALV.XETRA", "Allianz SE", 15, "eurozone"),
    ("MUV2.XETRA", "Munich Re", 15, "eurozone"),
    ("SAP.XETRA", "SAP SE", 15, "eurozone"),
    ("SIE.XETRA", "Siemens AG", 12, "eurozone"),
    ("DTE.XETRA", "Deutsche Telekom", 12, "eurozone"),
    ("WKL.AS", "Wolters Kluwer", 18, "eurozone"),
    ("ASML.AS", "ASML Holding", 10, "eurozone"),
    ("AD.AS", "Ahold Delhaize", 11, "eurozone"),
    ("NOVO-B.CO", "Novo Nordisk", 26, "europe"),
    ("COLO-B.CO", "Coloplast", 25, "europe"),
    ("DGE.LSE", "Diageo", 26, "europe"),
    ("ULVR.LSE", "Unilever", 25, "europe"),
    ("BA.LSE", "BAE Systems", 20, "europe"),
    ("REL.LSE", "RELX", 14, "europe"),
    ("NG.LSE", "National Grid", 15, "europe"),
    ("IBE.MC", "Iberdrola", 12, "eurozone"),
    ("ITX.MC", "Inditex", 11, "eurozone"),
    ("ENEL.MI", "Enel", 11, "eurozone"),
    ("UCB.BR", "UCB", 15, "eurozone"),
    ("KNEBV.HE", "KONE", 15, "eurozone"),
    ("ASSA-B.ST", "Assa Abloy", 14, "europe"),
)

CURATED_DIVIDEND_MAP: dict[str, dict[str, Any]] = {}
for _univ_id, _entries in (
    ("aristocrats_eu", DIVIDEND_ARISTOCRATS_EU),
    ("aristocrats_us", DIVIDEND_ARISTOCRATS_US),
    ("kings", DIVIDEND_KINGS_US),
):
    for _sym, _name, _streak, _zone in _entries:
        existing = CURATED_DIVIDEND_MAP.get(_sym)
        if existing is None or _streak > int(existing["curated_streak_years"]):
            CURATED_DIVIDEND_MAP[_sym] = {
                "symbol": _sym,
                "name": _name,
                "curated_streak_years": _streak,
                "universe": _univ_id,
                "zone": _zone,
            }

DIVIDEND_UNIVERSES_META: dict[str, dict[str, Any]] = {
    "kings": {
        "id": "kings",
        "label": "Dividend Kings (US · ≥ 50 ans)",
        "description": "Sociétés américaines ayant augmenté leur dividende au moins 50 années consécutives.",
        "entries": DIVIDEND_KINGS_US,
    },
    "aristocrats_us": {
        "id": "aristocrats_us",
        "label": "Dividend Aristocrats (US · ≥ 25 ans)",
        "description": "Membres historiques du S&P 500 ayant augmenté leur dividende au moins 25 années de suite.",
        "entries": DIVIDEND_ARISTOCRATS_US,
    },
    "aristocrats_eu": {
        "id": "aristocrats_eu",
        "label": "Dividend Aristocrats Europe & PEA",
        "description": "Valeurs européennes et françaises à politique de dividende croissant sur 10 à 38+ ans.",
        "entries": DIVIDEND_ARISTOCRATS_EU,
    },
}


def _num(val: Any) -> float | None:
    if isinstance(val, bool) or val is None:
        return None
    try:
        parsed = float(val)
    except (TypeError, ValueError):
        return None
    return parsed if math.isfinite(parsed) else None


def _cagr(series: list[float], years: int, *, min_span: int = 2) -> float | None:
    valid = [v for v in series if v is not None and math.isfinite(v)]
    if len(valid) < min_span + 1:
        return None
    step = min(years, len(valid) - 1)
    if step < min_span:
        return None
    v0, v1 = valid[-1 - step], valid[-1]
    if v0 <= 0 or v1 <= 0:
        return None
    return round(((v1 / v0) ** (1.0 / step) - 1.0) * 100.0, 2)


def _compute_local_streaks(ann_dps: list[float]) -> tuple[int, int, bool]:
    """Retourne `(growth_years, paid_years, recent_cut_detected)` depuis la série DPS annuelle."""
    if not ann_dps:
        return 0, 0, False

    paid = 0
    for v in reversed(ann_dps):
        if v > 0:
            paid += 1
        else:
            break

    growth = 0
    for idx in range(len(ann_dps) - 1, 0, -1):
        curr = ann_dps[idx]
        prev = ann_dps[idx - 1]
        if curr > 0 and prev > 0 and curr >= prev * 1.0005:
            growth += 1
        else:
            break

    recent_cut = False
    tail = ann_dps[-3:]
    for idx in range(1, len(tail)):
        if tail[idx - 1] > 0 and tail[idx] < tail[idx - 1] * 0.95:
            recent_cut = True
            break

    return growth, paid, recent_cut


def _snap_frequency(count: int) -> int | None:
    if count <= 0:
        return None
    if count >= 10:
        return 12
    if count >= 3:
        return 4
    if count == 2:
        return 2
    return 1


def _infer_payments_per_year(
    eod_fund: dict[str, Any] | None,
    dividends_list: list[dict[str, Any]] | None,
) -> int | None:
    """Extrait la fréquence annuelle (12, 4, 2, 1) depuis `SplitsDividends` ou l'historique `dividends`."""
    raw_counts: list[tuple[int, int]] = []
    splits_div = (eod_fund or {}).get("SplitsDividends") if isinstance(eod_fund, dict) else None
    nby = splits_div.get("NumberDividendsByYear") if isinstance(splits_div, dict) else None
    if isinstance(nby, dict):
        for entry in nby.values():
            if not isinstance(entry, dict):
                continue
            yr = _num(entry.get("Year"))
            cnt = _num(entry.get("Count"))
            if yr is not None and cnt is not None and cnt > 0:
                raw_counts.append((int(yr), int(cnt)))
    if raw_counts:
        raw_counts.sort()
        chosen = raw_counts[-1][1]
        if len(raw_counts) >= 2 and raw_counts[-1][1] < raw_counts[-2][1]:
            chosen = raw_counts[-2][1]
        return _snap_frequency(chosen)

    if dividends_list:
        by_yr: dict[int, int] = {}
        for d in dividends_list:
            ds = str(d.get("date") or "")[:4]
            val = _num(d.get("value"))
            if len(ds) == 4 and ds.isdigit() and val and val > 0:
                yr = int(ds)
                by_yr[yr] = by_yr.get(yr, 0) + 1
        if by_yr:
            yrs = sorted(by_yr)
            chosen = by_yr[yrs[-1]]
            if len(yrs) >= 2 and by_yr[yrs[-1]] < by_yr[yrs[-2]]:
                chosen = by_yr[yrs[-2]]
            return _snap_frequency(chosen)

    return None


def _interp_piecewise(val: float | None, knots: tuple[tuple[float, float], ...]) -> float | None:
    """Interpolation linéaire continue par morceaux sur des nœuds `(x_croissant, score)`."""
    if val is None or not math.isfinite(val) or not knots:
        return None
    if val <= knots[0][0]:
        return float(knots[0][1])
    for idx in range(1, len(knots)):
        x0, y0 = knots[idx - 1]
        x1, y1 = knots[idx]
        if val <= x1:
            if abs(x1 - x0) < 1e-9:
                return float(y1)
            ratio = (val - x0) / (x1 - x0)
            return float(y0 + ratio * (y1 - y0))
    return float(knots[-1][1])


def detect_dividend_sector_regime(sector: str = "", industry: str = "") -> str:
    """Classe le titre dans l'un des 4 régimes bilantiels : `reit`, `financial`, `utility_telecom`, `standard`."""
    sec_low = f"{sector} {industry}".lower()
    if any(kw in sec_low for kw in ("reit", "real estate", "immobilier", "fonciere", "foncière")):
        return "reit"
    if any(kw in sec_low for kw in ("financial", "bank", "insurance", "assurance", "capital markets", "asset management")):
        return "financial"
    if any(kw in sec_low for kw in ("utilities", "utility", "telecom", "regulated", "electric", "water", "multi-utilities")):
        return "utility_telecom"
    return "standard"


def compute_dividend_safety_score(
    *,
    sector: str = "",
    industry: str = "",
    dividend_yield_pct: float | None,
    fcf_payout_pct: float | None,
    payout_ratio_pct: float | None,
    net_debt_ebitda: float | None,
    interest_coverage: float | None,
    piotroski_f: float | None,
    div_no_cut_10y: int | None,
    consecutive_growth_years: int = 0,
    fcf_payout_3y_pct: float | None = None,
    cfo_ffo_payout_pct: float | None = None,
    ltv_pct: float | None = None,
    reit_icr: float | None = None,
    equity_to_assets_pct: float | None = None,
    roe_5y_avg_pct: float | None = None,
    ni_pos_5y: int | None = None,
    ebitda_positive: bool | None = None,
    hist_avg_yield_pct: float | None = None,
) -> float | None:
    """Calcule le Score de Sûreté du Dividende V2 (/100) sur 4 régimes sectoriels sans effet de falaise."""
    if dividend_yield_pct is not None and dividend_yield_pct <= 0 and consecutive_growth_years == 0:
        return None

    regime = detect_dividend_sector_regime(sector, industry)
    sec_low = f"{sector} {industry}".lower()
    components: list[tuple[float, float]] = []
    has_payout_pillar = False
    has_solvency_pillar = False

    def _score_payout(val: float | None, knots: tuple[tuple[float, float], ...]) -> float | None:
        if val is None or not math.isfinite(val):
            return None
        # Dénominateur négatif (FCF <= 0 ou RN <= 0 avec dividende versé -> ratio < 0 ou 999)
        if val < 0:
            return 0.0
        return _interp_piecewise(val, knots)

    # 1. Pilier Historique & Régularité (commun, poids selon régime)
    hist_w = 15.0 if regime in ("reit", "financial") else 10.0
    if consecutive_growth_years >= 25:
        components.append((hist_w, 100.0))
    elif consecutive_growth_years >= 10:
        components.append((hist_w, 88.0))
    elif div_no_cut_10y == 1:
        components.append((hist_w, 78.0))
    elif consecutive_growth_years >= 5:
        components.append((hist_w, 72.0))
    elif div_no_cut_10y == 0:
        components.append((hist_w, 22.0))

    # 2. Piliers Payout & Solvabilité selon les 4 régimes
    if regime == "reit":
        # Foncières / REITs : Payout sur FFO/CFO (jamais Piotroski ni RN IFRS brut si FFO/CFO dispo)
        reit_po_src = cfo_ffo_payout_pct if cfo_ffo_payout_pct is not None else (
            fcf_payout_pct if fcf_payout_pct is not None else payout_ratio_pct
        )
        s_reit_po = _score_payout(
            reit_po_src,
            ((0.0, 100.0), (65.0, 100.0), (80.0, 84.0), (92.0, 62.0), (105.0, 25.0), (120.0, 0.0)),
        )
        if s_reit_po is not None:
            components.append((35.0, s_reit_po))
            has_payout_pillar = True

        if ltv_pct is not None and math.isfinite(ltv_pct):
            s_ltv = 100.0 if ltv_pct <= 0 else _interp_piecewise(
                ltv_pct,
                ((0.0, 100.0), (32.0, 100.0), (42.0, 82.0), (50.0, 58.0), (60.0, 22.0), (72.0, 0.0)),
            )
            if s_ltv is not None:
                components.append((30.0, s_ltv))
                has_solvency_pillar = True
        elif net_debt_ebitda is not None and math.isfinite(net_debt_ebitda):
            if ebitda_positive is False or net_debt_ebitda < -20.0:
                s_reit_nd: float | None = 0.0
            elif net_debt_ebitda <= 0:
                s_reit_nd = 100.0 if ebitda_positive is not None else 0.0
            else:
                s_reit_nd = _interp_piecewise(
                    net_debt_ebitda,
                    ((0.0, 100.0), (4.5, 100.0), (6.0, 84.0), (7.5, 58.0), (9.5, 22.0), (11.5, 0.0)),
                )
            if s_reit_nd is not None:
                components.append((30.0, s_reit_nd))
                has_solvency_pillar = True

        icr_src = reit_icr if reit_icr is not None else interest_coverage
        if icr_src is not None and math.isfinite(icr_src):
            s_icr = 0.0 if icr_src <= 0 else _interp_piecewise(
                icr_src,
                ((0.0, 0.0), (1.2, 12.0), (1.8, 45.0), (2.5, 74.0), (3.5, 88.0), (5.0, 100.0)),
            )
            if s_icr is not None:
                components.append((20.0, s_icr))
                has_solvency_pillar = True

    elif regime == "financial":
        # Banques & Assurances : Payout RN + Solvabilité Capitaux propres/Actifs + ROE 5A (0 Piotroski)
        s_fin_po = _score_payout(
            payout_ratio_pct,
            ((0.0, 100.0), (42.0, 100.0), (58.0, 84.0), (72.0, 62.0), (90.0, 28.0), (108.0, 0.0)),
        )
        if s_fin_po is not None:
            components.append((35.0, s_fin_po))
            has_payout_pillar = True

        if equity_to_assets_pct is not None and math.isfinite(equity_to_assets_pct):
            is_bank = "bank" in sec_low
            eq_knots = (
                ((0.0, 0.0), (3.5, 18.0), (5.5, 55.0), (7.5, 80.0), (10.0, 96.0), (14.0, 100.0))
                if is_bank
                else ((0.0, 0.0), (4.0, 18.0), (8.0, 52.0), (13.0, 80.0), (20.0, 96.0), (28.0, 100.0))
            )
            s_eq = 0.0 if equity_to_assets_pct <= 0 else _interp_piecewise(equity_to_assets_pct, eq_knots)
            if s_eq is not None:
                components.append((25.0, s_eq))
                has_solvency_pillar = True

        if roe_5y_avg_pct is not None and math.isfinite(roe_5y_avg_pct):
            s_roe = 5.0 if roe_5y_avg_pct <= 0 else _interp_piecewise(
                roe_5y_avg_pct,
                ((0.0, 5.0), (6.0, 46.0), (10.0, 74.0), (14.0, 92.0), (18.0, 100.0)),
            )
            if s_roe is not None:
                if ni_pos_5y == 0:
                    s_roe = max(5.0, s_roe - 18.0)
                components.append((25.0, s_roe))
                if not has_solvency_pillar and equity_to_assets_pct is None:
                    has_solvency_pillar = True

    else:
        # Régime Standard & Régime Utilities / Télécoms
        is_util = regime == "utility_telecom"
        fcf_knots = (
            ((0.0, 100.0), (55.0, 100.0), (75.0, 82.0), (90.0, 58.0), (105.0, 25.0), (122.0, 0.0))
            if is_util
            else ((0.0, 100.0), (40.0, 100.0), (60.0, 85.0), (75.0, 68.0), (90.0, 42.0), (110.0, 15.0), (130.0, 0.0))
        )
        s_fcf_cur = _score_payout(fcf_payout_pct, fcf_knots)
        s_fcf_3y = _score_payout(fcf_payout_3y_pct, fcf_knots)
        if s_fcf_cur is not None and s_fcf_3y is not None:
            s_fcf: float | None = 0.60 * s_fcf_3y + 0.40 * s_fcf_cur
        else:
            s_fcf = s_fcf_3y if s_fcf_3y is not None else s_fcf_cur
        if s_fcf is not None:
            components.append((25.0, s_fcf))
            has_payout_pillar = True

        s_pr = _score_payout(
            payout_ratio_pct,
            ((0.0, 100.0), (45.0, 100.0), (65.0, 82.0), (80.0, 60.0), (100.0, 25.0), (120.0, 0.0)),
        )
        if s_pr is not None:
            components.append((15.0, s_pr))
            has_payout_pillar = True

        if net_debt_ebitda is not None and math.isfinite(net_debt_ebitda):
            if ebitda_positive is False:
                s_nd: float | None = 0.0
            elif net_debt_ebitda < 0:
                # Si `ebitda_positive` n'est pas confirmé et le ratio est fortement négatif, suspecter EBITDA < 0
                s_nd = 100.0 if (ebitda_positive is True or net_debt_ebitda >= -1.5) else 0.0
            else:
                nd_knots = (
                    ((0.0, 100.0), (2.5, 100.0), (3.6, 82.0), (4.5, 62.0), (5.5, 32.0), (6.8, 0.0))
                    if is_util
                    else ((0.0, 100.0), (0.5, 100.0), (1.5, 85.0), (2.5, 68.0), (3.5, 42.0), (5.0, 16.0), (6.5, 0.0))
                )
                s_nd = _interp_piecewise(net_debt_ebitda, nd_knots)
            if s_nd is not None:
                components.append((20.0, s_nd))
                has_solvency_pillar = True

        if interest_coverage is not None and math.isfinite(interest_coverage):
            if interest_coverage <= 0:
                s_ic: float | None = 0.0
            else:
                ic_knots = (
                    ((0.0, 0.0), (1.4, 15.0), (2.2, 50.0), (3.2, 76.0), (5.0, 94.0), (8.0, 100.0))
                    if is_util
                    else ((0.0, 0.0), (1.5, 22.0), (3.5, 62.0), (6.0, 82.0), (10.0, 100.0))
                )
                s_ic = _interp_piecewise(interest_coverage, ic_knots)
            if s_ic is not None:
                components.append((15.0, s_ic))
                has_solvency_pillar = True

        if piotroski_f is not None and math.isfinite(piotroski_f):
            s_pio = _interp_piecewise(
                piotroski_f,
                ((0.0, 5.0), (3.0, 20.0), (5.0, 50.0), (6.0, 70.0), (7.0, 85.0), (8.0, 100.0), (9.0, 100.0)),
            )
            if s_pio is not None:
                components.append((15.0, s_pio))

    # 3. Garde anti-données lacunaires : au moins 60 % de la pondération + 1 Payout + 1 Solvabilité
    total_w = sum(w for w, _ in components)
    if total_w < 60.0 or not has_payout_pillar or not has_solvency_pillar:
        return None

    raw_score = sum(w * s for w, s in components) / total_w

    # 4. Malus progressif « Yield Trap » + écart historique + Plafond dur (Hard Cap)
    if dividend_yield_pct is not None and dividend_yield_pct > 0:
        y_start = 8.0 if regime in ("reit", "financial", "utility_telecom") else 7.0
        if dividend_yield_pct > y_start:
            raw_score -= min(26.0, (dividend_yield_pct - y_start) * 3.8)
        if hist_avg_yield_pct is not None and hist_avg_yield_pct >= 0.8:
            if dividend_yield_pct > max(6.2, hist_avg_yield_pct * 1.65):
                ratio_spread = (dividend_yield_pct / hist_avg_yield_pct) - 1.65
                raw_score -= min(12.0, ratio_spread * 14.0)
        if dividend_yield_pct > 11.0:
            raw_score = min(raw_score, 58.0)
        elif dividend_yield_pct > 9.5:
            raw_score = min(raw_score, 68.0)

    return round(max(0.0, min(100.0, raw_score)), 1)


def classify_dividend_tier(consecutive_growth_years: int) -> int:
    if consecutive_growth_years >= 50:
        return 4
    if consecutive_growth_years >= 25:
        return 3
    if consecutive_growth_years >= 10:
        return 2
    if consecutive_growth_years >= 5:
        return 1
    return 0


def compute_dividend_intel_metrics(
    *,
    symbol: str = "",
    sector: str = "",
    industry: str = "",
    dividend_yield_pct: float | None,
    ann_dps: list[float],
    fcf_payout_pct: float | None,
    payout_ratio_pct: float | None,
    net_debt_ebitda: float | None,
    interest_coverage: float | None,
    piotroski_f: float | None,
    div_no_cut_10y: int | None,
    eod_fund: dict[str, Any] | None = None,
    dividends_list: list[dict[str, Any]] | None = None,
    fcf_payout_3y_pct: float | None = None,
    cfo_ffo_payout_pct: float | None = None,
    ltv_pct: float | None = None,
    reit_icr: float | None = None,
    equity_to_assets_pct: float | None = None,
    roe_5y_avg_pct: float | None = None,
    ni_pos_5y: int | None = None,
    ebitda_positive: bool | None = None,
    hist_avg_yield_pct: float | None = None,
) -> dict[str, Any]:
    """Calcule l'ensemble des métriques avancées de dividendes pour `metrics_json` (0 crédit EODHD)."""
    clean_sym = symbol.strip().upper()
    curated = CURATED_DIVIDEND_MAP.get(clean_sym)

    local_growth, local_paid, recent_cut = _compute_local_streaks(ann_dps)

    if curated and not recent_cut:
        curated_streak = int(curated["curated_streak_years"])
        consecutive_growth = max(local_growth, curated_streak)
        consecutive_paid = max(local_paid, curated_streak)
    else:
        consecutive_growth = local_growth
        consecutive_paid = local_paid

    tier = classify_dividend_tier(consecutive_growth)

    splits_div = (eod_fund or {}).get("SplitsDividends") if isinstance(eod_fund, dict) else None
    fwd_raw = _num(splits_div.get("ForwardAnnualDividendYield")) if isinstance(splits_div, dict) else None
    fwd_yield_pct = (
        round(fwd_raw * 100.0, 2)
        if (fwd_raw is not None and abs(fwd_raw) <= 1.5)
        else (round(fwd_raw, 2) if fwd_raw is not None else None)
    )
    ex_date_raw = str(splits_div.get("ExDividendDate") or "").strip()[:10] if isinstance(splits_div, dict) else ""
    div_ex_date = ex_date_raw if len(ex_date_raw) == 10 and ex_date_raw[0].isdigit() else None

    payments_per_year = _infer_payments_per_year(eod_fund, dividends_list)

    safety_score = compute_dividend_safety_score(
        sector=sector,
        industry=industry,
        dividend_yield_pct=dividend_yield_pct,
        fcf_payout_pct=fcf_payout_pct,
        payout_ratio_pct=payout_ratio_pct,
        net_debt_ebitda=net_debt_ebitda,
        interest_coverage=interest_coverage,
        piotroski_f=piotroski_f,
        div_no_cut_10y=div_no_cut_10y,
        consecutive_growth_years=consecutive_growth,
        fcf_payout_3y_pct=fcf_payout_3y_pct,
        cfo_ffo_payout_pct=cfo_ffo_payout_pct,
        ltv_pct=ltv_pct,
        reit_icr=reit_icr,
        equity_to_assets_pct=equity_to_assets_pct,
        roe_5y_avg_pct=roe_5y_avg_pct,
        ni_pos_5y=ni_pos_5y,
        ebitda_positive=ebitda_positive,
        hist_avg_yield_pct=hist_avg_yield_pct,
    )

    has_any_div = bool(
        (dividend_yield_pct is not None and dividend_yield_pct > 0)
        or consecutive_paid > 0
        or (curated is not None and not recent_cut)
    )

    return {
        "div_consecutive_growth_years": consecutive_growth if has_any_div else None,
        "div_consecutive_paid_years": consecutive_paid if has_any_div else None,
        "div_tier": tier if has_any_div else None,
        "div_safety_score": safety_score,
        "div_cagr_3y_pct": _cagr(ann_dps, 3, min_span=2),
        "div_cagr_10y_pct": _cagr(ann_dps, 10, min_span=6),
        "div_payments_per_year": payments_per_year,
        "div_forward_yield_pct": fwd_yield_pct,
        "div_ex_date": div_ex_date,
    }


def get_dividend_universes_status(db_path: Any) -> dict[str, Any]:
    """Calcule la couverture locale dans `finance_screener_snapshots` pour chaque univers curé."""
    from pathlib import Path

    from .finance_warehouse import _connect, init_warehouse

    path = Path(db_path)
    init_warehouse(path)

    all_symbols = sorted(CURATED_DIVIDEND_MAP)
    existing_map: dict[str, dict[str, Any]] = {}
    if all_symbols:
        placeholders = ",".join("?" for _ in all_symbols)
        with _connect(path) as conn:
            rows = conn.execute(
                f"""
                SELECT symbol, name, has_fundamentals, dividend_yield_pct, price, currency
                FROM finance_screener_snapshots
                WHERE symbol IN ({placeholders})
                """,
                all_symbols,
            ).fetchall()
            for r in rows:
                existing_map[str(r["symbol"]).upper()] = {
                    "has_fundamentals": bool(r["has_fundamentals"]),
                    "dividend_yield_pct": _num(r["dividend_yield_pct"]),
                    "price": _num(r["price"]),
                    "currency": str(r["currency"] or ""),
                    "name": str(r["name"] or ""),
                }

    universes_out: list[dict[str, Any]] = []
    for uid in ("kings", "aristocrats_us", "aristocrats_eu"):
        meta = DIVIDEND_UNIVERSES_META[uid]
        entries = meta["entries"]
        present = 0
        with_fund = 0
        missing_symbols: list[str] = []
        preview: list[dict[str, Any]] = []
        for sym, name, streak, zone in entries:
            snap = existing_map.get(sym)
            if snap:
                present += 1
                if snap["has_fundamentals"]:
                    with_fund += 1
                else:
                    missing_symbols.append(sym)
            else:
                missing_symbols.append(sym)
            preview.append(
                {
                    "symbol": sym,
                    "name": snap["name"] if (snap and snap["name"]) else name,
                    "curated_streak_years": streak,
                    "zone": zone,
                    "in_warehouse": bool(snap),
                    "has_fundamentals": bool(snap and snap["has_fundamentals"]),
                    "dividend_yield_pct": snap["dividend_yield_pct"] if snap else None,
                    "price": snap["price"] if snap else None,
                    "currency": snap["currency"] if snap else "",
                }
            )
        universes_out.append(
            {
                "id": uid,
                "label": meta["label"],
                "description": meta["description"],
                "total": len(entries),
                "present": present,
                "with_fundamentals": with_fund,
                "missing": len(missing_symbols),
                "missing_symbols": missing_symbols,
                "items": preview,
            }
        )

    return {"universes": universes_out}


def hydrate_dividend_universe(db_path: Any, universe: str) -> dict[str, Any]:
    """Inscrit les titres manquants d'un univers curé dans l'entrepôt et la file prioritaire de fondamentaux."""
    from pathlib import Path

    from .finance_fundamentals_queue import boost_symbols, enqueue_symbols
    from .finance_warehouse import init_warehouse, upsert_instrument, upsert_screener_snapshots

    clean_u = str(universe or "all").strip().lower()
    if clean_u == "all":
        target_ids = ("kings", "aristocrats_us", "aristocrats_eu")
    elif clean_u in DIVIDEND_UNIVERSES_META:
        target_ids = (clean_u,)
    else:
        raise ValueError(f"Univers dividendes inconnu : {universe!r}.")

    path = Path(db_path)
    init_warehouse(path)
    status = get_dividend_universes_status(path)
    by_id = {u["id"]: u for u in status["universes"]}

    to_seed: list[dict[str, Any]] = []
    to_queue: list[str] = []
    seen: set[str] = set()
    for uid in target_ids:
        u_info = by_id[uid]
        for item in u_info["items"]:
            sym = str(item["symbol"]).upper()
            if sym in seen:
                continue
            seen.add(sym)
            if not item["in_warehouse"]:
                exch = sym.rsplit(".", 1)[1] if "." in sym else "US"
                yahoo_sym = sym[:-3] if sym.endswith(".US") else sym
                upsert_instrument(
                    path,
                    {
                        "symbol": sym,
                        "eod_ticker": sym,
                        "yahoo_symbol": yahoo_sym,
                        "short_name": item["name"],
                        "long_name": item["name"],
                        "exchange": exch,
                    },
                )
                to_seed.append(
                    {
                        "symbol": sym,
                        "eod_ticker": sym,
                        "yahoo_symbol": yahoo_sym,
                        "asset_type": "stock",
                        "name": item["name"],
                        "exchange": exch,
                        "market_zone": item["zone"],
                        "has_fundamentals": 0,
                        "metrics_json": {
                            "__v": 5,
                            "div_consecutive_growth_years": int(item["curated_streak_years"]),
                            "div_consecutive_paid_years": int(item["curated_streak_years"]),
                            "div_tier": classify_dividend_tier(int(item["curated_streak_years"])),
                        },
                    }
                )
            if not item["has_fundamentals"]:
                to_queue.append(sym)

    if to_seed:
        upsert_screener_snapshots(path, to_seed)

    enqueued = 0
    if to_queue:
        enqueued = enqueue_symbols(path, to_queue, priority=1, reason=f"dividend_universe:{clean_u}")
        boost_symbols(path, to_queue)

    return {
        "universe": clean_u,
        "seeded_count": len(to_seed),
        "queued_count": len(to_queue),
        "enqueued_new": enqueued,
        "symbols": to_queue,
    }
