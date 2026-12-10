"""Rapport Thématique 1 — Foncières Cotées (REIT) & Infrastructures.

Combine toutes les foncières (`sector = Real Estate` / `REIT`) déjà présentes dans
`finance_screener_snapshots` avec un référentiel curaté d'acteurs majeurs
(US, Europe, Asie-Pacifique, Infrastructures), 100 % local à 0 crédit API.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from .finance_thematic_common import (
    THEMATIC_SNAPSHOT_COLS,
    compute_five_pillars_scorecard,
    compute_synthetic_credit_rating,
    normalize_base_snapshot_row,
)
from .finance_warehouse import _connect, init_warehouse

REIT_TYPOLOGIES: tuple[dict[str, str], ...] = (
    {"id": "industrial", "label": "Industriel & Logistique"},
    {"id": "retail", "label": "Commerces"},
    {"id": "residential", "label": "Résidentiel"},
    {"id": "healthcare", "label": "Santé"},
    {"id": "storage", "label": "Box de stockage"},
    {"id": "datacenter_tower", "label": "Datacenters & Tours"},
    {"id": "office", "label": "Bureaux"},
    {"id": "hospitality", "label": "Hôtellerie & Loisirs"},
    {"id": "infrastructure", "label": "Infrastructures"},
    {"id": "diversified", "label": "Diversifié / Spécialisé"},
)

_TYPOLOGY_LABELS = {t["id"]: t["label"] for t in REIT_TYPOLOGIES}

CURATED_REIT_INFRA_UNIVERSE: dict[str, dict[str, str]] = {
    "PLD.US": {"name": "Prologis", "typology": "industrial", "country": "USA"},
    "STAG.US": {"name": "STAG Industrial", "typology": "industrial", "country": "USA"},
    "REXR.US": {"name": "Rexford Industrial Realty", "typology": "industrial", "country": "USA"},
    "FR.US": {"name": "First Industrial Realty", "typology": "industrial", "country": "USA"},
    "EGP.US": {"name": "EastGroup Properties", "typology": "industrial", "country": "USA"},
    "SPG.US": {"name": "Simon Property Group", "typology": "retail", "country": "USA"},
    "O.US": {"name": "Realty Income", "typology": "retail", "country": "USA"},
    "NNN.US": {"name": "NNN REIT", "typology": "retail", "country": "USA"},
    "ADC.US": {"name": "Agree Realty", "typology": "retail", "country": "USA"},
    "KIM.US": {"name": "Kimco Realty", "typology": "retail", "country": "USA"},
    "REG.US": {"name": "Regency Centers", "typology": "retail", "country": "USA"},
    "FRT.US": {"name": "Federal Realty Investment", "typology": "retail", "country": "USA"},
    "VICI.US": {"name": "VICI Properties", "typology": "hospitality", "country": "USA"},
    "GLPI.US": {"name": "Gaming and Leisure Properties", "typology": "hospitality", "country": "USA"},
    "PSA.US": {"name": "Public Storage", "typology": "storage", "country": "USA"},
    "EXR.US": {"name": "Extra Space Storage", "typology": "storage", "country": "USA"},
    "CUBE.US": {"name": "CubeSmart", "typology": "storage", "country": "USA"},
    "NSA.US": {"name": "National Storage Affiliates", "typology": "storage", "country": "USA"},
    "EQIX.US": {"name": "Equinix", "typology": "datacenter_tower", "country": "USA"},
    "DLR.US": {"name": "Digital Realty Trust", "typology": "datacenter_tower", "country": "USA"},
    "AMT.US": {"name": "American Tower", "typology": "datacenter_tower", "country": "USA"},
    "CCI.US": {"name": "Crown Castle", "typology": "datacenter_tower", "country": "USA"},
    "SBAC.US": {"name": "SBA Communications", "typology": "datacenter_tower", "country": "USA"},
    "IRM.US": {"name": "Iron Mountain", "typology": "datacenter_tower", "country": "USA"},
    "WELL.US": {"name": "Welltower", "typology": "healthcare", "country": "USA"},
    "VTR.US": {"name": "Ventas", "typology": "healthcare", "country": "USA"},
    "DOC.US": {"name": "Healthpeak Properties", "typology": "healthcare", "country": "USA"},
    "OHI.US": {"name": "Omega Healthcare Investors", "typology": "healthcare", "country": "USA"},
    "AVB.US": {"name": "AvalonBay Communities", "typology": "residential", "country": "USA"},
    "EQR.US": {"name": "Equity Residential", "typology": "residential", "country": "USA"},
    "ESS.US": {"name": "Essex Property Trust", "typology": "residential", "country": "USA"},
    "MAA.US": {"name": "Mid-America Apartment", "typology": "residential", "country": "USA"},
    "INVH.US": {"name": "Invitation Homes", "typology": "residential", "country": "USA"},
    "SUI.US": {"name": "Sun Communities", "typology": "residential", "country": "USA"},
    "ELS.US": {"name": "Equity LifeStyle Properties", "typology": "residential", "country": "USA"},
    "BXP.US": {"name": "BXP Inc.", "typology": "office", "country": "USA"},
    "ARE.US": {"name": "Alexandria Real Estate", "typology": "office", "country": "USA"},
    "WPC.US": {"name": "W. P. Carey", "typology": "diversified", "country": "USA"},
    "URW.PA": {"name": "Unibail-Rodamco-Westfield", "typology": "retail", "country": "France"},
    "LI.PA": {"name": "Klépierre", "typology": "retail", "country": "France"},
    "GFC.PA": {"name": "Gecina", "typology": "office", "country": "France"},
    "COV.PA": {"name": "Covivio", "typology": "diversified", "country": "France"},
    "ICAD.PA": {"name": "Icade", "typology": "office", "country": "France"},
    "MERY.PA": {"name": "Mercialys", "typology": "retail", "country": "France"},
    "VNA.XETRA": {"name": "Vonovia", "typology": "residential", "country": "Germany"},
    "LEG.XETRA": {"name": "LEG Immobilien", "typology": "residential", "country": "Germany"},
    "WDP.BR": {"name": "Warehouses De Pauw", "typology": "industrial", "country": "Belgium"},
    "AED.BR": {"name": "Aedifica", "typology": "healthcare", "country": "Belgium"},
    "COFB.BR": {"name": "Cofinimmo", "typology": "healthcare", "country": "Belgium"},
    "SHUR.BR": {"name": "Shurgard Self Storage", "typology": "storage", "country": "Belgium"},
    "SGRO.LSE": {"name": "Segro", "typology": "industrial", "country": "United Kingdom"},
    "LAND.LSE": {"name": "Land Securities", "typology": "diversified", "country": "United Kingdom"},
    "BLND.LSE": {"name": "British Land", "typology": "diversified", "country": "United Kingdom"},
    "BBOX.LSE": {"name": "Tritax Big Box REIT", "typology": "industrial", "country": "United Kingdom"},
    "DG.PA": {"name": "Vinci", "typology": "infrastructure", "country": "France"},
    "FGR.PA": {"name": "Eiffage", "typology": "infrastructure", "country": "France"},
    "ADP.PA": {"name": "Aéroports de Paris", "typology": "infrastructure", "country": "France"},
    "CLNX.MC": {"name": "Cellnex Telecom", "typology": "datacenter_tower", "country": "Spain"},
    "AENA.MC": {"name": "Aena SME", "typology": "infrastructure", "country": "Spain"},
    "FER.MC": {"name": "Ferrovial", "typology": "infrastructure", "country": "Spain"},
    "BIP.US": {"name": "Brookfield Infrastructure Partners", "typology": "infrastructure", "country": "Canada"},
    "BEP.US": {"name": "Brookfield Renewable Partners", "typology": "infrastructure", "country": "Canada"},
    "ENB.US": {"name": "Enbridge", "typology": "infrastructure", "country": "Canada"},
    "WMB.US": {"name": "Williams Companies", "typology": "infrastructure", "country": "USA"},
    "KMI.US": {"name": "Kinder Morgan", "typology": "infrastructure", "country": "USA"},
    "GMG.AU": {"name": "Goodman Group", "typology": "industrial", "country": "Australia"},
    "TCL.AU": {"name": "Transurban Group", "typology": "infrastructure", "country": "Australia"},
}


def classify_reit_typology(
    industry: str | None,
    name: str | None = "",
    *,
    curated_hint: str = "",
) -> str:
    """Classe une foncière / infrastructure dans l'une des 10 typologies canoniques."""
    if curated_hint and curated_hint in _TYPOLOGY_LABELS:
        return curated_hint
    text = f"{industry or ''} {name or ''}".lower()
    if any(k in text for k in ("self-storage", "self storage", "storage", "shurgard")):
        return "storage"
    if any(k in text for k in ("data center", "datacenter", "tower", "telecom", "equinix", "digital realty", "cellnex")):
        return "datacenter_tower"
    if any(k in text for k in ("industrial", "warehouse", "logistic", "prologis", "segro")):
        return "industrial"
    if any(k in text for k in ("retail", "mall", "shopping", "net lease", "realty income", "klepierre", "klépierre", "unibail")):
        return "retail"
    if any(k in text for k in ("health", "medical", "senior", "care", "welltower", "aedifica")):
        return "healthcare"
    if any(k in text for k in ("residential", "apartment", "multifamily", "housing", "vonovia", "home")):
        return "residential"
    if any(k in text for k in ("office", "workspace", "gecina", "icade")):
        return "office"
    if any(k in text for k in ("hotel", "motel", "resort", "gaming", "leisure", "hospitality", "vici")):
        return "hospitality"
    if any(k in text for k in ("infra", "airport", "aéroport", "toll", "pipeline", "grid", "renewable", "vinci", "aena")):
        return "infrastructure"
    return "diversified"


def get_reit_report(
    db_path: Path,
    *,
    typology: str = "",
    geo: str = "all",
    min_yield: float | None = None,
    max_ev_ebitda: float | None = None,
    search: str = "",
    limit: int = 250,
) -> dict[str, Any]:
    """Retourne le rapport REIT & Infrastructures calculé sur l'entrepôt SQLite local."""
    init_warehouse(db_path)
    safe_limit = max(1, min(400, int(limit or 250)))
    curated_syms = sorted(CURATED_REIT_INFRA_UNIVERSE)
    placeholders = ",".join("?" for _ in curated_syms)

    with _connect(db_path) as conn:
        rows = conn.execute(
            f"""
            SELECT {THEMATIC_SNAPSHOT_COLS}
            FROM finance_screener_snapshots
            WHERE COALESCE(asset_type, 'stock') = 'stock'
              AND (
                    LOWER(TRIM(sector)) IN ('real estate', 'immobilier')
                 OR LOWER(TRIM(industry)) LIKE '%reit%'
                 OR UPPER(symbol) IN ({placeholders})
                 OR UPPER(COALESCE(eod_ticker, '')) IN ({placeholders})
              )
            ORDER BY COALESCE(market_cap, 0) DESC
            """,
            (*curated_syms, *curated_syms),
        ).fetchall()

    items: list[dict[str, Any]] = []
    seen_eod: set[str] = set()
    typology_counts: dict[str, int] = {}

    for r in rows:
        base = normalize_base_snapshot_row(r)
        eod = base["eod_ticker"]
        if eod in seen_eod:
            continue
        seen_eod.add(eod)

        curated = CURATED_REIT_INFRA_UNIVERSE.get(eod) or CURATED_REIT_INFRA_UNIVERSE.get(base["symbol"])
        typo_id = classify_reit_typology(
            base["industry"],
            base["name"],
            curated_hint=(curated or {}).get("typology", ""),
        )
        typology_counts[typo_id] = typology_counts.get(typo_id, 0) + 1

        credit = compute_synthetic_credit_rating(
            net_debt_ebitda=base["net_debt_ebitda"],
            interest_coverage=base["interest_coverage"],
            ltv_pct=base["ltv_pct"],
            is_reit=True,
        )
        pillars = compute_five_pillars_scorecard(base, is_reit=True)

        base["typology"] = typo_id
        base["typology_label"] = _TYPOLOGY_LABELS.get(typo_id, "Diversifié / Spécialisé")
        base["credit_grade"] = credit["grade"]
        base["credit_outlook"] = credit["outlook"]
        base["credit_is_estimated"] = True
        base["pillars"] = pillars
        base["is_curated"] = bool(curated)
        items.append(base)

    clean_typo = typology.strip().lower()
    clean_geo = geo.strip().lower()
    q = search.strip().lower()

    filtered: list[dict[str, Any]] = []
    for it in items:
        if clean_typo and it["typology"] != clean_typo:
            continue
        if clean_geo == "us" and it["market_zone"] != "us":
            continue
        if clean_geo == "europe" and it["market_zone"] != "europe":
            continue
        if clean_geo == "asia" and it["market_zone"] not in ("asia", "asia_pacific"):
            continue
        if min_yield is not None and (it["dividend_yield_pct"] is None or it["dividend_yield_pct"] < min_yield):
            continue
        if max_ev_ebitda is not None and (it["ev_ebitda"] is None or it["ev_ebitda"] <= 0 or it["ev_ebitda"] > max_ev_ebitda):
            continue
        if q and not (
            q in it["name"].lower()
            or q in it["eod_ticker"].lower()
            or q in it["typology_label"].lower()
            or q in it["country"].lower()
        ):
            continue
        filtered.append(it)

    yields = [it["dividend_yield_pct"] for it in filtered if it["dividend_yield_pct"] is not None and it["dividend_yield_pct"] > 0]
    ev_vals = [it["ev_ebitda"] for it in filtered if it["ev_ebitda"] is not None and 0 < it["ev_ebitda"] < 150]
    safety_vals = [it["div_safety_score"] for it in filtered if it["div_safety_score"] is not None]

    def _med(vals: list[float]) -> float | None:
        if not vals:
            return None
        s = sorted(vals)
        m = len(s) // 2
        return round(s[m] if len(s) % 2 == 1 else (s[m - 1] + s[m]) / 2.0, 2)

    missing_curated = [sym for sym in curated_syms if sym not in seen_eod]

    return {
        "total_universe": len(items),
        "filtered_count": len(filtered),
        "curated_total": len(curated_syms),
        "curated_missing_count": len(missing_curated),
        "typologies": [
            {"id": t["id"], "label": t["label"], "count": typology_counts.get(t["id"], 0)}
            for t in REIT_TYPOLOGIES
        ],
        "summary": {
            "median_yield_pct": _med(yields),
            "median_ev_ebitda": _med(ev_vals),
            "avg_safety_score": round(sum(safety_vals) / len(safety_vals), 1) if safety_vals else None,
        },
        "items": filtered[:safe_limit],
    }
