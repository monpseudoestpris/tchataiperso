"""Rapport Thématique 2 — Holdings, Conglomérats & Private Equity Coté.

Calcule à 0 crédit API sur l'entrepôt SQLite local :
- Valorisation & fondamentaux (P/B, PER, rendement & fréquence, % initiés, crédit estimé)
- Historique de performance (1M, 3M, 1A, 3A, 5A, 10A)
- Risque baissier (Semi-volatilité, Max Drawdown, Indice d'Ulcer)
- Rentabilité ajustée au risque (Sortino, Martin, Score d'efficience global)
- Matrice de positionnement vs ETF World (URTH / IWDA / CW8 / SWDA, ou médiane univers).
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from .finance_thematic_common import (
    THEMATIC_SNAPSHOT_COLS,
    compute_eod_risk_and_perf_metrics,
    compute_synthetic_credit_rating,
    load_eod_closes_map,
    normalize_base_snapshot_row,
)
from .finance_warehouse import _connect, init_warehouse

HOLDING_CATEGORIES: tuple[dict[str, str], ...] = (
    {"id": "family_holding", "label": "Holding familiale"},
    {"id": "private_equity", "label": "Private Equity coté"},
    {"id": "conglomerate", "label": "Conglomérat diversifié"},
    {"id": "investment_trust", "label": "Investment Trust / Fonds fermé"},
)

_CATEGORY_LABELS = {c["id"]: c["label"] for c in HOLDING_CATEGORIES}

_WORLD_BENCHMARK_CANDIDATES: tuple[tuple[str, str], ...] = (
    ("URTH.US", "MSCI World (URTH)"),
    ("IWDA.AS", "MSCI World (IWDA)"),
    ("CW8.PA", "MSCI World (CW8)"),
    ("SWDA.LSE", "MSCI World (SWDA)"),
    ("VT.US", "FTSE Global All Cap (VT)"),
)

CURATED_HOLDINGS_UNIVERSE: dict[str, dict[str, str]] = {
    # Amérique du Nord
    "BRK-B.US": {"name": "Berkshire Hathaway", "category": "conglomerate", "anchor": "Warren Buffett", "country": "USA"},
    "BRK-A.US": {"name": "Berkshire Hathaway (A)", "category": "conglomerate", "anchor": "Warren Buffett", "country": "USA"},
    "KKR.US": {"name": "KKR & Co.", "category": "private_equity", "anchor": "H. Kravis / G. Roberts", "country": "USA"},
    "BX.US": {"name": "Blackstone", "category": "private_equity", "anchor": "Stephen Schwarzman", "country": "USA"},
    "APO.US": {"name": "Apollo Global Management", "category": "private_equity", "anchor": "Marc Rowan", "country": "USA"},
    "CG.US": {"name": "Carlyle Group", "category": "private_equity", "anchor": "Fondateurs Carlyle", "country": "USA"},
    "ARES.US": {"name": "Ares Management", "category": "private_equity", "anchor": "Antony Ressler", "country": "USA"},
    "TPG.US": {"name": "TPG Inc.", "category": "private_equity", "anchor": "Jon Winkelried", "country": "USA"},
    "OWL.US": {"name": "Blue Owl Capital", "category": "private_equity", "anchor": "Doug Ostrover", "country": "USA"},
    "BN.US": {"name": "Brookfield Corporation", "category": "private_equity", "anchor": "Bruce Flatt", "country": "Canada"},
    "BAM.US": {"name": "Brookfield Asset Management", "category": "private_equity", "anchor": "Brookfield Corp.", "country": "Canada"},
    "MKL.US": {"name": "Markel Group", "category": "conglomerate", "anchor": "Tom Gayner", "country": "USA"},
    "L.US": {"name": "Loews Corporation", "category": "family_holding", "anchor": "Famille Tisch", "country": "USA"},
    "IEP.US": {"name": "Icahn Enterprises", "category": "conglomerate", "anchor": "Carl Icahn", "country": "USA"},
    "FFH.TO": {"name": "Fairfax Financial", "category": "conglomerate", "anchor": "Prem Watsa", "country": "Canada"},
    "POW.TO": {"name": "Power Corporation of Canada", "category": "family_holding", "anchor": "Famille Desmarais", "country": "Canada"},
    "ONEX.TO": {"name": "Onex Corporation", "category": "private_equity", "anchor": "Gerry Schwartz", "country": "Canada"},
    "CSU.TO": {"name": "Constellation Software", "category": "conglomerate", "anchor": "Mark Leonard", "country": "Canada"},
    "DHR.US": {"name": "Danaher Corporation", "category": "conglomerate", "anchor": "Frères Rales", "country": "USA"},
    "IAC.US": {"name": "IAC Inc.", "category": "family_holding", "anchor": "Barry Diller", "country": "USA"},
    # France & Benelux
    "MF.PA": {"name": "Wendel", "category": "family_holding", "anchor": "Famille Wendel", "country": "France"},
    "RF.PA": {"name": "Eurazeo", "category": "private_equity", "anchor": "JCDecaux Holding", "country": "France"},
    "BOL.PA": {"name": "Bolloré", "category": "family_holding", "anchor": "Vincent Bolloré", "country": "France"},
    "PEUG.PA": {"name": "Peugeot Invest", "category": "family_holding", "anchor": "Famille Peugeot", "country": "France"},
    "ALTA.PA": {"name": "Altamir", "category": "private_equity", "anchor": "Amboise / Apax", "country": "France"},
    "TKO.PA": {"name": "Tikehau Capital", "category": "private_equity", "anchor": "A. Flamarion / M. Chabran", "country": "France"},
    "ANTIN.PA": {"name": "Antin Infrastructure Partners", "category": "private_equity", "anchor": "Alain Rauscher", "country": "France"},
    "IDIP.PA": {"name": "IDI", "category": "private_equity", "anchor": "Christian Langlois-Meurinne", "country": "France"},
    "SOF.BR": {"name": "Sofina", "category": "family_holding", "anchor": "Famille Boël", "country": "Belgium"},
    "GBLB.BR": {"name": "Groupe Bruxelles Lambert", "category": "family_holding", "anchor": "Familles Frère & Desmarais", "country": "Belgium"},
    "ACKB.BR": {"name": "Ackermans & van Haaren", "category": "family_holding", "anchor": "Scaldis Invest", "country": "Belgium"},
    "DIE.BR": {"name": "D'Ieteren Group", "category": "family_holding", "anchor": "Famille D'Ieteren", "country": "Belgium"},
    "BREB.BR": {"name": "Brederode", "category": "family_holding", "anchor": "Famille van der Mersch", "country": "Belgium"},
    "GIMB.BR": {"name": "Gimv", "category": "private_equity", "anchor": "WorxInvest", "country": "Belgium"},
    "PRX.AS": {"name": "Prosus", "category": "conglomerate", "anchor": "Naspers", "country": "Netherlands"},
    "EXO.AS": {"name": "Exor N.V.", "category": "family_holding", "anchor": "Famille Agnelli", "country": "Netherlands"},
    "HAL.AS": {"name": "HAL Trust", "category": "family_holding", "anchor": "Famille van der Vorm", "country": "Netherlands"},
    "PSH.AS": {"name": "Pershing Square Holdings", "category": "investment_trust", "anchor": "Bill Ackman", "country": "Netherlands"},
    "CVC.AS": {"name": "CVC Capital Partners", "category": "private_equity", "anchor": "Partners CVC", "country": "Netherlands"},
    # Nordiques, Suisse, Allemagne, Italie
    "INVE-B.ST": {"name": "Investor AB", "category": "family_holding", "anchor": "Famille Wallenberg", "country": "Sweden"},
    "EQT.ST": {"name": "EQT AB", "category": "private_equity", "anchor": "Investor AB / Partners", "country": "Sweden"},
    "INDU-C.ST": {"name": "Industrivärden", "category": "family_holding", "anchor": "Fredrik Lundberg", "country": "Sweden"},
    "LUND-B.ST": {"name": "L E Lundbergföretagen", "category": "family_holding", "anchor": "Fredrik Lundberg", "country": "Sweden"},
    "KINV-B.ST": {"name": "Kinnevik", "category": "family_holding", "anchor": "Famille Stenbeck", "country": "Sweden"},
    "LATO-B.ST": {"name": "Investment AB Latour", "category": "family_holding", "anchor": "Famille Douglas", "country": "Sweden"},
    "LIFCO-B.ST": {"name": "Lifco AB", "category": "conglomerate", "anchor": "Carl Bennet", "country": "Sweden"},
    "PGHN.SW": {"name": "Partners Group", "category": "private_equity", "anchor": "Fondateurs Partners Group", "country": "Switzerland"},
    "PARG.SW": {"name": "Pargesa / GBL", "category": "family_holding", "anchor": "Familles Frère & Desmarais", "country": "Switzerland"},
    "PAH3.XETRA": {"name": "Porsche Automobil Holding", "category": "family_holding", "anchor": "Familles Porsche & Piëch", "country": "Germany"},
    "IND.XETRA": {"name": "INDUS Holding", "category": "conglomerate", "anchor": "PME industrielles DACH", "country": "Germany"},
    "IP.MI": {"name": "Interpump / TIP", "category": "conglomerate", "anchor": "Management", "country": "Italy"},
    "TIP.MI": {"name": "Tamburi Investment Partners", "category": "private_equity", "anchor": "Giovanni Tamburi", "country": "Italy"},
    "ALB.MC": {"name": "Corporación Financiera Alba", "category": "family_holding", "anchor": "Famille March", "country": "Spain"},
    # Royaume-Uni (Investment Trusts & PE)
    "III.LSE": {"name": "3i Group", "category": "private_equity", "anchor": "Action / PE européen", "country": "United Kingdom"},
    "ICP.LSE": {"name": "Intermediate Capital Group", "category": "private_equity", "anchor": "Gestion crédit & PE", "country": "United Kingdom"},
    "SMT.LSE": {"name": "Scottish Mortgage Investment Trust", "category": "investment_trust", "anchor": "Baillie Gifford", "country": "United Kingdom"},
    "RCP.LSE": {"name": "RIT Capital Partners", "category": "family_holding", "anchor": "Famille Rothschild", "country": "United Kingdom"},
    "FCIT.LSE": {"name": "F&C Investment Trust", "category": "investment_trust", "anchor": "Columbia Threadneedle", "country": "United Kingdom"},
    "CAL.LSE": {"name": "Caledonia Investments", "category": "family_holding", "anchor": "Famille Cayzer", "country": "United Kingdom"},
    "HVPE.LSE": {"name": "HarbourVest Global PE", "category": "investment_trust", "anchor": "HarbourVest", "country": "United Kingdom"},
    "PIN.LSE": {"name": "Pantheon International", "category": "investment_trust", "anchor": "Pantheon", "country": "United Kingdom"},
    "ATT.LSE": {"name": "Allianz Technology Trust", "category": "investment_trust", "anchor": "AllianzGI", "country": "United Kingdom"},
    "PCT.LSE": {"name": "Polar Capital Technology Trust", "category": "investment_trust", "anchor": "Polar Capital", "country": "United Kingdom"},
    # Asie-Pacifique
    "9984.TSE": {"name": "SoftBank Group", "category": "conglomerate", "anchor": "Masayoshi Son", "country": "Japan"},
    "8058.TSE": {"name": "Mitsubishi Corporation", "category": "conglomerate", "anchor": "Sogo Shosha", "country": "Japan"},
    "8001.TSE": {"name": "ITOCHU Corporation", "category": "conglomerate", "anchor": "Sogo Shosha", "country": "Japan"},
    "8031.TSE": {"name": "Mitsui & Co.", "category": "conglomerate", "anchor": "Sogo Shosha", "country": "Japan"},
    "8053.TSE": {"name": "Sumitomo Corporation", "category": "conglomerate", "anchor": "Sogo Shosha", "country": "Japan"},
    "8002.TSE": {"name": "Marubeni Corporation", "category": "conglomerate", "anchor": "Sogo Shosha", "country": "Japan"},
    "SOL.AU": {"name": "Washington H. Soul Pattinson", "category": "family_holding", "anchor": "Famille Millner", "country": "Australia"},
    "0001.HK": {"name": "CK Hutchison Holdings", "category": "family_holding", "anchor": "Famille Li Ka-shing", "country": "Hong Kong"},
}


def _classify_quadrant(
    cagr: float | None,
    ulcer: float | None,
    bench_cagr: float | None,
    bench_ulcer: float | None,
) -> str:
    if cagr is None or ulcer is None or bench_cagr is None or bench_ulcer is None:
        return "na"
    outperf = cagr >= bench_cagr
    low_risk = ulcer <= bench_ulcer
    if outperf and low_risk:
        return "leader"
    if outperf and not low_risk:
        return "dynamic"
    if not outperf and low_risk:
        return "defensive"
    return "lagging"


def get_holdings_report(
    db_path: Path,
    *,
    category: str = "",
    geo: str = "all",
    max_pb: float | None = None,
    min_efficiency: float | None = None,
    search: str = "",
    limit: int = 150,
) -> dict[str, Any]:
    """Retourne le rapport Holdings & Private Equity coté + matrice vs ETF World."""
    init_warehouse(db_path)
    safe_limit = max(1, min(250, int(limit or 150)))
    curated_syms = sorted(CURATED_HOLDINGS_UNIVERSE)
    placeholders = ",".join("?" for _ in curated_syms)

    with _connect(db_path) as conn:
        rows = conn.execute(
            f"""
            SELECT {THEMATIC_SNAPSHOT_COLS}
            FROM finance_screener_snapshots
            WHERE COALESCE(asset_type, 'stock') = 'stock'
              AND (
                    UPPER(symbol) IN ({placeholders})
                 OR UPPER(COALESCE(eod_ticker, '')) IN ({placeholders})
                 OR LOWER(TRIM(industry)) = 'conglomerates'
              )
            ORDER BY COALESCE(market_cap, 0) DESC
            """,
            (*curated_syms, *curated_syms),
        ).fetchall()

        base_items: list[dict[str, Any]] = []
        seen_eod: set[str] = set()
        eod_query_syms: list[str] = []
        for r in rows:
            base = normalize_base_snapshot_row(r)
            eod = base["eod_ticker"]
            if eod in seen_eod:
                continue
            seen_eod.add(eod)
            base_items.append(base)
            eod_query_syms.append(base["symbol"])
            if eod != base["symbol"]:
                eod_query_syms.append(eod)

        bench_syms = [b[0] for b in _WORLD_BENCHMARK_CANDIDATES]
        closes_map = load_eod_closes_map(conn, eod_query_syms + bench_syms, years_back=11)

    # Benchmark ETF World depuis l'entrepôt local
    bench_info: dict[str, Any] = {
        "symbol": None,
        "label": "Médiane de l'univers",
        "cagr_3y_pct": None,
        "ulcer_index_pct": None,
        "sortino_ratio": None,
        "martin_ratio": None,
        "source": "universe_median",
    }
    for b_sym, b_label in _WORLD_BENCHMARK_CANDIDATES:
        b_bars = closes_map.get(b_sym)
        if b_bars and len(b_bars) >= 60:
            bm = compute_eod_risk_and_perf_metrics(b_bars)
            if bm["cagr_3y_pct"] is not None and bm["ulcer_index_pct"] is not None:
                bench_info = {
                    "symbol": b_sym,
                    "label": b_label,
                    "cagr_3y_pct": bm["cagr_3y_pct"],
                    "ulcer_index_pct": bm["ulcer_index_pct"],
                    "sortino_ratio": bm["sortino_ratio"],
                    "martin_ratio": bm["martin_ratio"],
                    "source": "etf_world",
                }
                break

    cat_counts: dict[str, int] = {}
    enriched: list[dict[str, Any]] = []
    for base in base_items:
        eod = base["eod_ticker"]
        curated = CURATED_HOLDINGS_UNIVERSE.get(eod) or CURATED_HOLDINGS_UNIVERSE.get(base["symbol"])
        cat_id = (curated or {}).get("category", "conglomerate")
        cat_counts[cat_id] = cat_counts.get(cat_id, 0) + 1

        bars = closes_map.get(eod) or closes_map.get(base["symbol"]) or []
        risk_perf = compute_eod_risk_and_perf_metrics(bars)
        credit = compute_synthetic_credit_rating(
            net_debt_ebitda=base["net_debt_ebitda"],
            interest_coverage=base["interest_coverage"],
            altman_z=base["altman_z"],
            is_reit=False,
        )

        base["category"] = cat_id
        base["category_label"] = _CATEGORY_LABELS.get(cat_id, "Conglomérat diversifié")
        base["anchor_shareholder"] = (curated or {}).get("anchor", "")
        base["credit_grade"] = credit["grade"]
        base["credit_outlook"] = credit["outlook"]
        base["credit_is_estimated"] = True
        base.update(risk_perf)
        # Si perf_1y_pct manquante sur barres, repli sur change_1y_pct du snapshot
        if base["perf_1y_pct"] is None:
            base["perf_1y_pct"] = base["change_1y_pct"]
        if base["perf_1m_pct"] is None:
            base["perf_1m_pct"] = base["change_1m_pct"]
        enriched.append(base)

    # Repli benchmark sur médiane univers si aucun ETF World en base
    if bench_info["cagr_3y_pct"] is None:
        cagrs = sorted(it["cagr_3y_pct"] for it in enriched if it["cagr_3y_pct"] is not None)
        ulcers = sorted(it["ulcer_index_pct"] for it in enriched if it["ulcer_index_pct"] is not None)
        if cagrs:
            bench_info["cagr_3y_pct"] = cagrs[len(cagrs) // 2]
        if ulcers:
            bench_info["ulcer_index_pct"] = ulcers[len(ulcers) // 2]

    for it in enriched:
        it["vs_world_quadrant"] = _classify_quadrant(
            it.get("cagr_3y_pct"),
            it.get("ulcer_index_pct"),
            bench_info.get("cagr_3y_pct"),
            bench_info.get("ulcer_index_pct"),
        )
        it["alpha_vs_world_pct"] = (
            round(it["cagr_3y_pct"] - bench_info["cagr_3y_pct"], 1)
            if it.get("cagr_3y_pct") is not None and bench_info.get("cagr_3y_pct") is not None
            else None
        )

    clean_cat = category.strip().lower()
    clean_geo = geo.strip().lower()
    q = search.strip().lower()

    filtered: list[dict[str, Any]] = []
    for it in enriched:
        if clean_cat and it["category"] != clean_cat:
            continue
        if clean_geo == "us" and it["market_zone"] != "us":
            continue
        if clean_geo == "europe" and it["market_zone"] != "europe":
            continue
        if clean_geo == "asia" and it["market_zone"] not in ("asia", "asia_pacific"):
            continue
        if max_pb is not None and (it["pb_ratio"] is None or it["pb_ratio"] <= 0 or it["pb_ratio"] > max_pb):
            continue
        if min_efficiency is not None and (it["efficiency_score"] is None or it["efficiency_score"] < min_efficiency):
            continue
        if q and not (
            q in it["name"].lower()
            or q in it["eod_ticker"].lower()
            or q in it["anchor_shareholder"].lower()
            or q in it["country"].lower()
        ):
            continue
        filtered.append(it)

    pbs = sorted(it["pb_ratio"] for it in filtered if it["pb_ratio"] is not None and 0 < it["pb_ratio"] < 30)
    sortinos = [it["sortino_ratio"] for it in filtered if it["sortino_ratio"] is not None]
    ulcers = [it["ulcer_index_pct"] for it in filtered if it["ulcer_index_pct"] is not None]
    missing_curated = [s for s in curated_syms if s not in seen_eod]

    return {
        "total_universe": len(enriched),
        "filtered_count": len(filtered),
        "curated_total": len(curated_syms),
        "curated_missing_count": len(missing_curated),
        "benchmark": bench_info,
        "categories": [
            {"id": c["id"], "label": c["label"], "count": cat_counts.get(c["id"], 0)}
            for c in HOLDING_CATEGORIES
        ],
        "summary": {
            "median_pb": round(pbs[len(pbs) // 2], 2) if pbs else None,
            "avg_sortino": round(sum(sortinos) / len(sortinos), 2) if sortinos else None,
            "avg_ulcer_pct": round(sum(ulcers) / len(ulcers), 1) if ulcers else None,
            "leaders_count": sum(1 for it in filtered if it["vs_world_quadrant"] == "leader"),
        },
        "items": filtered[:safe_limit],
    }
