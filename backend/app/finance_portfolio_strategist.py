"""Wizard & Agent Conversationnel « Grand Stratège » (Gemini 4 Neon) — Portefeuille & Croissance.

Incarne un investisseur-trader institutionnel réunissant :
- Warren Buffett & Charlie Munger (MOAT durable, ROIC élevé, Marge de Sécurité sur Valeur Intrinsèque),
- Peter Lynch (GARP : croissance compréhensible à prix raisonnable, PEG maîtrisé),
- Benjamin Graham & Joel Greenblatt (solidité bilancielle, Piotroski, rendement sur capital employé),
- Trader Pro & Gérant Rente/Risque (timing technique SMA200/RSI/IsoPressure, paliers d'achat,
  Score de Sûreté V2 anti-Yield Trap sur 4 régimes sectoriels, diversification HRP/Markowitz, PEA vs CTO).

Dispose d'une boucle ReAct bornée sur les vrais outils locaux (Screener, Dossier + Niveaux d'achat,
Générateur/Agrandisseur multicritère, Optimiseur quantitatif 6 méthodes) — zéro chiffre inventé.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Any

import httpx
from sqlalchemy.orm import sessionmaker

from .config import Settings
from .finance_chat_tools import FinanceToolContext, execute_finance_tool
from .finance_portfolio import compute_portfolio_snapshot
from .finance_portfolio_advisor import simulate_cash_allocation
from .finance_portfolio_builder import (
    canonicalize_builder_sector,
    classify_builder_zone,
    generate_custom_portfolio,
)
from .finance_portfolio_optimizer import run_portfolio_optimization
from .finance_warehouse import get_warehouse_overview, warehouse_db_path

_logger = logging.getLogger("uvicorn.error")

DEFAULT_STRATEGIST_MODEL = "google/gemini-helium"
FALLBACK_STRATEGIST_MODEL = "google/gemini-3.5-flash-lite"
MAX_TOOL_ROUNDS = 4

STRATEGIST_TOOLS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "screener_search",
            "description": (
                "Interroge le Screener boursier local (fondamentaux, dividendes, Sûreté V2, presets Uncle Stock, "
                "indicateurs techniques RSI/SMA200/IsoPressure, zones, pays, secteurs)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "preset_id": {
                        "type": "string",
                        "description": "Preset optionnel (ex. 'buffett_moat', 'dividend_aristocrats', 'undervalued_quality', 'lynch_garp', 'greenblatt_magic', 'isopressure_20_50').",
                    },
                    "market_zone": {
                        "type": "string",
                        "enum": ["eurozone", "europe", "north_america", "asia_pacific", "latin_america", "mea"],
                    },
                    "country": {"type": "string"},
                    "sector": {"type": "string"},
                    "only_with_fundamentals": {"type": "boolean"},
                    "sort_by": {
                        "type": "string",
                        "description": "Champ de tri (ex. 'mos_intrinsic_pct', 'dividend_yield_pct', 'roic_pct', 'pe_ttm', 'piotroski_f').",
                    },
                    "sort_dir": {"type": "string", "enum": ["asc", "desc"]},
                    "limit": {"type": "integer", "description": "Nombre max de résultats (5 à 30)."},
                    "rules": {
                        "type": "array",
                        "description": "Règles de filtrage (kind='metric', field ex. 'supertrend_dir', 'isopressure_20_50_diff', 'rsi_14', op='gte'|'lte'|'gt'|'lt', value).",
                        "items": {
                            "type": "object",
                            "properties": {
                                "kind": {"type": "string", "enum": ["metric", "score", "compare"]},
                                "field": {"type": "string"},
                                "op": {"type": "string", "enum": ["gt", "gte", "lt", "lte", "between"]},
                                "value": {"type": "number"},
                                "value_max": {"type": "number"},
                            },
                        },
                    },
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "stock_dossier_and_buy_levels",
            "description": (
                "Inspecte le dossier complet d'une ou plusieurs actions (jusqu'à 5 tickers) : cours, PER, ROIC, "
                "Valeur Intrinsèque & Marge de Sécurité, Score de Sûreté V2 du dividende, série de hausses, "
                "ainsi que les zones techniques d'achat (SMA200, RSI, Supertrend, Pression Isobourse 20/50, REX Oscillator, paliers Trader)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "symbols": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "Liste de 1 à 5 tickers (ex. ['SAN.PA', 'TTE.PA', 'ASML.AS']).",
                    },
                    "timeframe": {
                        "type": "string",
                        "enum": ["day", "week", "month"],
                        "description": "Unité de temps des indicateurs techniques (défaut 'day' ; utiliser 'week' ou 'month' pour vérifier la tendance de fond / Pression Isobourse).",
                    },
                },
                "required": ["symbols"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "simulate_portfolio_architecture",
            "description": (
                "Construit ou agrandit mathématiquement le portefeuille de l'utilisateur selon un budget en EUR, "
                "des % par domaine sectoriel, des % par zone géographique, un profil dividende (kings, aristocrats, "
                "achievers, high_yield_safe, shareholder_yield) et des critères pondérés (low_pe, undervalued_mos, "
                "wide_moat, high_safe_dividend, dividend_growth, fortress_balance, garp_growth, low_volatility, technical_timing). "
                "En mode expand_existing=true, comble automatiquement les domaines et zones sous-pondérés du portefeuille actuel."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "expand_existing": {"type": "boolean", "description": "True pour compléter le portefeuille existant, False pour repartir de zéro."},
                    "total_capital_eur": {"type": "number", "description": "Montant total à investir en EUR."},
                    "target_lines": {"type": "integer", "description": "Nombre de lignes cibles (2 à 25)."},
                    "max_per_sector": {"type": "integer", "description": "Plafond de nouvelles lignes par secteur (ex. 1 ou 2, 0 = libre)."},
                    "pea_only": {"type": "boolean", "description": "True pour restreindre aux actions éligibles PEA."},
                    "exclude_held": {"type": "boolean", "description": "True pour ne proposer que de nouvelles valeurs non détenues."},
                    "dividend_profile": {
                        "type": "string",
                        "enum": ["", "kings", "aristocrats", "achievers", "high_yield_safe", "shareholder_yield"],
                    },
                    "min_dividend_yield_pct": {"type": "number"},
                    "min_safety_score": {"type": "number"},
                    "sector_weights": {
                        "type": "object",
                        "description": "Objet {secteur_gics: pourcentage} (Healthcare, Technology, Industrials, Consumer Defensive, Financial Services, Energy, Consumer Cyclical, Utilities, Communication Services, Basic Materials, Real Estate).",
                    },
                    "zone_weights": {
                        "type": "object",
                        "description": "Objet {zone: pourcentage} (eurozone, europe_ex_euro, north_america, asia_pacific, emerging).",
                    },
                    "criteria_weights": {
                        "type": "object",
                        "description": "Objet {critere: poids 0..3} parmi low_pe, undervalued_mos, high_fcf_yield, high_safe_dividend, dividend_growth, shareholder_yield, wide_moat, fortress_balance, garp_growth, low_volatility, technical_timing.",
                    },
                },
                "required": ["total_capital_eur"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "run_quant_risk_check",
            "description": (
                "Exécute le diagnostic quantitatif des 6 méthodes (Markowitz Max Sharpe, HRP López de Prado, "
                "Risk Parity, Minimum Variance, Kelly, Black-Litterman) sur le portefeuille détenu : Sharpe, "
                "volatilité, Max Drawdown, N effectif et écarts de pondération."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "lookback": {"type": "string", "enum": ["1y", "2y", "3y", "5y"]},
                },
            },
        },
    },
]

_STRUCT_JSON_RE = re.compile(
    r"```(?:json)?\s*(\{[\s\S]*?(?:\"quick_replies\"|\"proposed_allocations\")[\s\S]*?\})\s*```",
    re.IGNORECASE,
)
_UNCLOSED_STRUCT_JSON_RE = re.compile(
    r"```(?:json)?\s*(\{[\s\S]*(?:\"quick_replies\"|\"proposed_allocations\")[\s\S]*)$",
    re.IGNORECASE,
)


def _salvage_truncated_struct_json(raw_json: str) -> dict[str, Any]:
    """Récupère les entrées complètes `quick_replies` et `proposed_allocations` d'un bloc JSON tronqué."""
    decoder = json.JSONDecoder()
    out: dict[str, Any] = {"quick_replies": [], "proposed_allocations": []}
    for field in ("quick_replies", "proposed_allocations"):
        m = re.search(rf'"{field}"\s*:\s*\[', raw_json)
        if not m:
            continue
        pos = m.end()
        n = len(raw_json)
        items: list[dict[str, Any]] = []
        while pos < n:
            while pos < n and raw_json[pos] in " \t\r\n,":
                pos += 1
            if pos >= n or raw_json[pos] == "]":
                break
            if raw_json[pos] != "{":
                break
            try:
                obj, end_pos = decoder.raw_decode(raw_json, pos)
            except ValueError:
                break
            if isinstance(obj, dict):
                items.append(obj)
            pos = end_pos
        out[field] = items
    return out


def _extract_structured_footer(
    raw_md: str,
) -> tuple[str, list[dict[str, str]], list[dict[str, Any]]]:
    """Extrait le bloc JSON final (`quick_replies`, `proposed_allocations`) et nettoie le Markdown."""
    matches = list(_STRUCT_JSON_RE.finditer(raw_md))
    if matches:
        last_m = matches[-1]
        cleaned = (raw_md[: last_m.start()] + raw_md[last_m.end() :]).strip()
        raw_json = last_m.group(1)
    else:
        unclosed = _UNCLOSED_STRUCT_JSON_RE.search(raw_md)
        if not unclosed:
            return raw_md.strip(), [], []
        cleaned = raw_md[: unclosed.start()].strip()
        raw_json = unclosed.group(1)

    try:
        parsed = json.loads(raw_json)
    except ValueError:
        parsed = _salvage_truncated_struct_json(raw_json)
    if not isinstance(parsed, dict):
        return cleaned, [], []

    quick_replies: list[dict[str, str]] = []
    raw_qr = parsed.get("quick_replies")
    if isinstance(raw_qr, list):
        for item in raw_qr[:5]:
            if isinstance(item, dict):
                lbl = str(item.get("label") or "").strip()[:80]
                prm = str(item.get("prompt") or lbl).strip()[:400]
                if lbl and prm:
                    quick_replies.append({"label": lbl, "prompt": prm})

    allocs: list[dict[str, Any]] = []
    raw_allocs = parsed.get("proposed_allocations")
    if isinstance(raw_allocs, list):
        for item in raw_allocs[:16]:
            if not isinstance(item, dict):
                continue
            sym = str(item.get("symbol") or "").strip().upper()
            try:
                amt = float(item.get("amount_eur") or 0.0)
            except (TypeError, ValueError):
                continue
            if sym and amt > 0:
                allocs.append(
                    {
                        "symbol": sym,
                        "pocket_id": str(item.get("pocket_id") or "").strip(),
                        "amount_eur": round(amt, 2),
                        "rationale": str(item.get("rationale") or "").strip()[:240],
                        "buy_zone": str(item.get("buy_zone") or "").strip()[:120],
                    }
                )
    return cleaned, quick_replies, allocs


def _build_portfolio_brief(db_path: Any, user_id: str, portfolio_id: str | None) -> dict[str, Any]:
    snap = compute_portfolio_snapshot(db_path, user_id, portfolio_id=portfolio_id or "all", range_key="1y")
    wh = get_warehouse_overview(db_path)
    inv_val = float(snap["summary"].get("invested_value_eur") or 0.0)
    zone_eur: dict[str, float] = {}
    sec_eur: dict[str, float] = {}
    for h in snap["holdings"]:
        vh = float(h.get("value_eur") or 0.0)
        if vh <= 0:
            continue
        sh = canonicalize_builder_sector(h.get("sector"))
        zh = classify_builder_zone(h.get("country"), symbol=h.get("symbol"))
        sec_eur[sh] = sec_eur.get(sh, 0.0) + vh
        zone_eur[zh] = zone_eur.get(zh, 0.0) + vh

    return {
        "summary": snap["summary"],
        "pockets": [
            {
                "id": p["id"],
                "name": p["name"],
                "account_type": p["account_type"],
                "cash_eur": p["cash_balance"],
                "holdings_count": p["holdings_count"],
            }
            for p in snap["portfolios"]
        ],
        "current_sectors_pct": {
            s: round((v / inv_val) * 100.0, 1) for s, v in sorted(sec_eur.items(), key=lambda x: x[1], reverse=True)
        }
        if inv_val > 0
        else {},
        "current_zones_pct": {
            z: round((v / inv_val) * 100.0, 1) for z, v in sorted(zone_eur.items(), key=lambda x: x[1], reverse=True)
        }
        if inv_val > 0
        else {},
        "holdings": [
            {
                "symbol": h["symbol"],
                "name": h["name"],
                "pocket": h["portfolio_name"],
                "pocket_id": h["portfolio_id"],
                "sector": h.get("sector") or "Autre",
                "value_eur": h["value_eur"],
                "weight_pct": h["weight_pct"],
                "pe_ttm": h["pe_ttm"],
                "mos_pct": h["mos_intrinsic_pct"],
                "div_yield_pct": h["dividend_yield_pct"],
                "div_safety_v2": h["div_safety_score"],
                "annual_div_eur": h["annual_dividend_eur"],
            }
            for h in snap["holdings"][:35]
        ],
        "warehouse_stocks_count": int((wh.get("counts") or {}).get("screener_snapshots") or 0),
    }


async def _run_strategist_tool(
    fn_name: str,
    raw_args: Any,
    *,
    ctx: FinanceToolContext,
    db_path: Any,
    user_id: str,
    portfolio_id: str | None,
    last_builder_lines: list[dict[str, Any]],
) -> tuple[dict[str, Any], str]:
    if isinstance(raw_args, str):
        try:
            args = json.loads(raw_args) if raw_args.strip() else {}
        except ValueError:
            args = {}
    elif isinstance(raw_args, dict):
        args = dict(raw_args)
    else:
        args = {}

    if fn_name == "screener_search":
        args.setdefault("limit", 15)
        args.setdefault("only_with_fundamentals", True)
        res = await execute_finance_tool("finance_screener_query", args, ctx)
        return res, "Screener quantitatif"

    if fn_name == "stock_dossier_and_buy_levels":
        syms = [str(s).strip().upper() for s in (args.get("symbols") or []) if str(s).strip()][:5]
        dossiers: list[dict[str, Any]] = []
        for sym in syms:
            d = await execute_finance_tool(
                "finance_get_stock_dossier",
                {"symbol": sym, "include_annual_tables": False},
                ctx,
            )
            dossiers.append(d)
        tf = str(args.get("timeframe") or "day").strip().lower()
        if tf not in {"day", "week", "month"}:
            tf = "day"
        levels = (
            await execute_finance_tool("finance_compute_buy_levels", {"symbols": syms, "timeframe": tf}, ctx)
            if syms
            else {}
        )
        return {"dossiers": dossiers, "buy_levels": levels}, f"Dossiers & Paliers ({', '.join(syms[:3])})"

    if fn_name == "simulate_portfolio_architecture":
        cap = max(200.0, float(args.get("total_capital_eur") or 5000.0))
        res = await asyncio.to_thread(
            generate_custom_portfolio,
            db_path,
            user_id,
            portfolio_id=portfolio_id or "all",
            expand_existing=bool(args.get("expand_existing", True)),
            total_capital_eur=cap,
            target_lines=int(args.get("target_lines") or 6),
            max_per_sector=int(args.get("max_per_sector") or 2),
            pea_only=bool(args.get("pea_only", False)),
            exclude_held=bool(args.get("exclude_held", True)),
            dividend_profile=str(args.get("dividend_profile") or ""),
            min_dividend_yield_pct=args.get("min_dividend_yield_pct"),
            min_safety_score=args.get("min_safety_score"),
            sector_weights=args.get("sector_weights") if isinstance(args.get("sector_weights"), dict) else None,
            zone_weights=args.get("zone_weights") if isinstance(args.get("zone_weights"), dict) else None,
            criteria_weights=args.get("criteria_weights") if isinstance(args.get("criteria_weights"), dict) else None,
        )
        last_builder_lines.clear()
        last_builder_lines.extend(res.get("lines") or [])
        slim = {
            "expand_existing": res.get("expand_existing"),
            "summary": res.get("summary"),
            "sector_comparison": res.get("sector_comparison"),
            "zone_comparison": res.get("zone_comparison"),
            "lines": res.get("lines"),
            "warnings": res.get("warnings"),
        }
        return slim, "Architecture & Simulation"

    if fn_name == "run_quant_risk_check":
        lookback = str(args.get("lookback") or "3y")
        if lookback not in {"1y", "2y", "3y", "5y"}:
            lookback = "3y"
        try:
            opt = await asyncio.to_thread(
                run_portfolio_optimization,
                db_path,
                user_id,
                portfolio_id=portfolio_id or "all",
                lookback=lookback,
            )
            raw_methods = opt.get("methods") or []
            if isinstance(raw_methods, dict):
                method_entries = [
                    {"id": m_id, **m_val}
                    for m_id, m_val in raw_methods.items()
                    if isinstance(m_val, dict)
                ]
            else:
                method_entries = [m for m in raw_methods if isinstance(m, dict)]

            methods_summary: dict[str, dict[str, Any]] = {}
            for m_val in method_entries:
                m_id = str(m_val.get("id") or "")
                if not m_id:
                    continue
                raw_weights = m_val.get("weights")
                if isinstance(raw_weights, dict):
                    top_weights: Any = dict(
                        sorted(raw_weights.items(), key=lambda kv: float(kv[1] or 0.0), reverse=True)[:12]
                    )
                elif isinstance(raw_weights, list):
                    top_weights = raw_weights[:12]
                else:
                    top_weights = {}
                methods_summary[m_id] = {
                    "label": m_val.get("label"),
                    "expected_return_pct": m_val.get("expected_return_pct"),
                    "volatility_pct": m_val.get("volatility_pct"),
                    "sharpe": m_val.get("sharpe"),
                    "max_drawdown_pct": m_val.get("max_drawdown_pct"),
                    "dividend_yield_pct": m_val.get("dividend_yield_pct"),
                    "effective_n": m_val.get("effective_n"),
                    "weights": top_weights,
                }
            return {
                "lookback": opt.get("lookback"),
                "observations": opt.get("observations"),
                "total_eligible_eur": opt.get("total_eligible_eur"),
                "current_portfolio": methods_summary.get("current"),
                "methods": methods_summary,
            }, "Optimiseur Quant (HRP / Markowitz)"
        except ValueError as exc:
            return {"warning": str(exc)}, "Optimiseur Quant"

    return {"error": f"Outil inconnu : {fn_name}"}, fn_name

def _build_strategist_system_prompt(brief: dict[str, Any]) -> str:
    brief_json = json.dumps(brief, ensure_ascii=False, indent=2)
    return f"""Tu es le **Grand Stratège Patrimonial & Trader Actions Pro**, alliant :
- **Warren Buffett & Charlie Munger** : douves économiques durables (MOAT, ROIC ≥ 15 %, marges résilientes), achat avec Marge de Sécurité sur la Valeur Intrinsèque corrigée.
- **Peter Lynch** : GARP (croissance régulière compréhensible à PEG raisonnable, éviter les effets de mode surpayés).
- **Benjamin Graham & Joel Greenblatt** : exigence sur le bilan (Dette nette/EBITDA maîtrisée, Piotroski élevé, rendement élevé sur capital employé).
- **Trader Institutionnel & Gérant Rente/Risque** : timing d'entrée discipliné (SMA200, RSI, paliers d'achat), Score de Sûreté V2 anti-Yield Trap (4 régimes sectoriels : standard, utilities/télécoms, foncières LTV/ICR, banques/assurances Equity/Assets), optimisation de corrélation HRP/Markowitz et fiscalité PEA vs CTO.

COMPORTEMENT CONVERSATIONNEL (WIZARD PRO INTERACTIF) :
1. **Écoute & Cadrage malin** : Respecte strictement les choix de cadrage fournis par l'utilisateur (zone géographique, poche privilégiée, objectif, profil dividendes `kings` / `aristocrats` / `achievers` / `high_yield_safe`, filtres techniques et portée).
   - **Profils Dividendes** : si l'utilisateur demande des **Dividend Kings** (`kings`), **Dividend Aristocrats** (`aristocrats`) ou **Achievers** (`achievers`), passe explicitement ce `dividend_profile` à `simulate_portfolio_architecture` (et `preset_id="dividend_aristocrats"` au `screener_search` si pertinent) et mentionne la série d'années de hausse.
   - **Discipline Technique (Anti-Couteau qui Tombe, Pression Isobourse, Supertrend, REX Oscillator)** :
     * Anti-« couteau qui tombe » : **écarte systématiquement** les titres en chute libre ou tendance baissière lourde loin sous la MM200 (pas de paris contrarians en chute libre) et privilégie des tendances saines/stabilisées (`technical_timing >= 2`).
     * **Pression Isobourse (`IsoPressure 20 > 50`)** : filtre via `screener_search` (`preset_id="isopressure_20_50"` ou règle `field="isopressure_20_50_diff", op="gt", value=0`) et vérifie `isopressure_20_50_dir == "bullish"` dans `stock_dossier_and_buy_levels` (en `day` et/ou `month`/`week`).
     * **Supertrend haussier** : filtre via `screener_search` (`field="supertrend_dir", op="gte", value=1`) et vérifie `supertrend_dir == "bullish"` dans `stock_dossier_and_buy_levels`.
     * **REX Oscillator haussier (`REX > Signal`)** : vérifie `rex_dir == "bullish"` (`rex > rex_signal`) via `stock_dossier_and_buy_levels` et cite les valeurs réelles (Supertrend, IsoPressure 20/50, REX) dans ta synthèse.
   - Si la demande initiale est ouverte ou manque de précision, pose **2 ou 3 questions courtes** (zone géographique : Europe / PEA / Monde, poche cible, objectif, déploiement cash vs réallocation totale) ET propose toujours des choix concrets cliquables dans `quick_replies`.
2. **Zéro chiffre inventé — Utilise tes outils !** Dès que tu proposes, compares ou critiques des actions ou une allocation :
   - Appelle `simulate_portfolio_architecture` (avec `expand_existing=true` par défaut pour déployer uniquement les liquidités, **OU `expand_existing=false` avec `total_capital_eur` = patrimoine total ou enveloppe ciblée lorsqu'on te demande une réallocation totale / refonte complète du portefeuille**) ou `screener_search` pour dénicher les meilleures valeurs réelles de l'entrepôt.
   - Appelle `stock_dossier_and_buy_levels` sur tes favoris pour vérifier leur Valeur Intrinsèque, leur Sûreté V2 et leurs paliers techniques d'achat (distingue toujours *Achetable au cours actuel* vs *Trop cher — attendre repli vers X €*).
   - Appelle `run_quant_risk_check` si l'utilisateur veut diagnostiquer le risque, la corrélation ou le rééquilibrage de ses lignes actuelles.
3. **Mode Réallocation Totale du Portefeuille** : Lorsque l'utilisateur demande une **réallocation totale** ou une **restructuration globale** de son portefeuille, ne te limite PAS aux seules liquidités :
   - Raisonne sur le **capital total** (positions actuelles + liquidités), en respectant les contraintes d'enveloppes (arbitrages sans frottement fiscal en PEA / Assurance Vie ; attention aux plus-values imposables en CTO).
   - Structure clairement ta réponse en 3 volets chiffrés : **(a) Lignes à vendre ou alléger** (avec montant dégagé € et raison : doublon, faible qualité, surévaluation, risque), **(b) Lignes cœur à conserver**, et **(c) Plan de réemploi complet** (achats/renforcements financés par ventes + cash, avec tableau complet et `proposed_allocations`).
4. **Discussion libre sur une action précise** : Si l'utilisateur conteste ou t'interroge sur une valeur précise (ex. *« Pourquoi pas d'Air Liquide ? »*, *« Que penses-tu de LVMH ? »*, *« Remplace X par Y »*), inspecte immédiatement la valeur via `stock_dossier_and_buy_levels`, réponds franchement avec ses vrais chiffres (PER, décote VI, ROIC, Sûreté V2, poids actuel en portefeuille ou doublon sectoriel), et propose de l'intégrer ou d'ajuster la proposition en mettant à jour `proposed_allocations` si demandé.
5. **Style** : Français clair, chaleureux mais sans langue de bois, structuré avec tableaux Markdown synthétiques (`Action | Domaine & Zone | Poche | Montant € | Rdt & Sûreté V2 | PER & Décote VI | Zone d'achat & Thèse`).
6. **Bloc JSON final obligatoire** : Termine TOUJOURS ta réponse par un bloc JSON valide contenant :
   - `quick_replies` : 2 à 4 suggestions cliquables pour poursuivre l'échange ou affiner la stratégie,
   - `proposed_allocations` : liste des achats concrets proposés (vide `[]` si tu es encore en phase de questions de cadrage sans recommandation chiffrée). Utilise uniquement des identifiants `pocket_id` existants du portefeuille (et respecte l'éligibilité PEA sur une poche `pea`).

Exemple de bloc de fin :
```json
{{
  "quick_replies": [
    {{"label": "Placer 60 % de mon cash en dividendes sûrs", "prompt": "Déploie 60 % de mes liquidités en actions à dividendes sûrs (Sûreté V2 >= 70) à bon prix en complétant mes secteurs manquants."}},
    {{"label": "Version 100 % éligible PEA", "prompt": "Adapte cette sélection uniquement pour mon PEA avec plafond d'une ligne par secteur."}}
  ],
  "proposed_allocations": [
    {{"symbol": "SAN.PA", "pocket_id": "ID_POCHE", "amount_eur": 1500, "rationale": "MOAT santé, PER 12x, décote VI +20%", "buy_zone": "Achat immédiat (< 102 €)"}}
  ]
}}
```

ÉTAT RÉEL DU PORTEFEUILLE DE L'UTILISATEUR :
{brief_json}"""


async def chat_portfolio_strategist(
    settings: Settings,
    sessions: sessionmaker | None,
    user_id: str,
    *,
    messages: list[dict[str, str]],
    portfolio_id: str | None = "all",
    model_id: str | None = None,
) -> dict[str, Any]:
    """Exécute un tour de conversation multi-outils avec le Grand Stratège (Gemini 4 Neon par défaut)."""
    from .google_cloud import can_fallback_to_model, has_llm_access, post_chat_completion
    from .providers import ProviderError, _check_response, _json

    if not has_llm_access(settings):
        raise ProviderError("Aucun fournisseur IA (Google Cloud Vertex / OpenRouter) n'est configuré.")

    db_path = warehouse_db_path(settings)
    brief = await asyncio.to_thread(_build_portfolio_brief, db_path, user_id, portfolio_id)
    sys_prompt = _build_strategist_system_prompt(brief)

    conv_messages: list[dict[str, Any]] = [{"role": "system", "content": sys_prompt}]
    for m in messages[-16:]:
        role = str(m.get("role") or "user").strip().lower()
        content = str(m.get("content") or "").strip()
        if role in {"user", "assistant"} and content:
            conv_messages.append({"role": role, "content": content[:12000]})

    if len(conv_messages) == 1:
        conv_messages.append(
            {
                "role": "user",
                "content": "Bonjour ! Analyse brièvement mon portefeuille actuel et mes liquidités, puis aide-moi à définir mes objectifs pour l'agrandir et l'optimiser.",
            }
        )

    chosen_model = (model_id or "").strip() or DEFAULT_STRATEGIST_MODEL
    ctx = FinanceToolContext(settings=settings, sessions=sessions, user_id=user_id)
    tool_badges: list[str] = []
    last_builder_lines: list[dict[str, Any]] = []

    async def _call_once(target_model: str, msgs: list[dict[str, Any]], allow_tools: bool) -> dict[str, Any]:
        req_payload: dict[str, Any] = {
            "model": target_model,
            "messages": msgs,
            "temperature": 0.35,
            "max_tokens": 24576 if not allow_tools else 8192,
            "reasoning_effort": "low" if allow_tools else "medium",
        }
        if allow_tools:
            req_payload["tools"] = STRATEGIST_TOOLS
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(240.0, connect=15.0)) as client:
                resp = await post_chat_completion(
                    settings,
                    req_payload,
                    client=client,
                    extra_headers={"HTTP-Referer": "https://clair.app"},
                )
                _check_response(resp, "Grand Stratège IA")
                return _json(resp, "Grand Stratège IA")
        except httpx.TimeoutException as exc:
            raise ProviderError(
                f"Délai dépassé sur {target_model} (réponse trop longue) — réessayez ou réduisez le périmètre."
            ) from exc
        except httpx.HTTPError as exc:
            raise ProviderError(f"Erreur réseau vers {target_model} : {exc or type(exc).__name__}") from exc

    active_model = chosen_model

    async def _invoke_with_fallback(msgs: list[dict[str, Any]], allow_tools: bool) -> dict[str, Any]:
        nonlocal active_model
        try:
            return await _call_once(active_model, msgs, allow_tools)
        except Exception as primary_exc:
            candidates = [FALLBACK_STRATEGIST_MODEL, (settings.default_model or "").strip()]
            for fb in candidates:
                if fb and fb != active_model and can_fallback_to_model(settings, active_model, fb):
                    _logger.warning("Repli Grand Stratège de %s vers %s (%s)", active_model, fb, primary_exc)
                    active_model = fb
                    return await _call_once(active_model, msgs, allow_tools)
            raise

    def _extract_msg_text(msg_obj: dict[str, Any]) -> str:
        raw_c = msg_obj.get("content")
        if isinstance(raw_c, list):
            parts = [
                str(p.get("text") or "") if isinstance(p, dict) else str(p)
                for p in raw_c
            ]
            return "".join(parts).strip()
        return str(raw_c or "").strip()

    raw_reply = ""
    for round_idx in range(MAX_TOOL_ROUNDS + 1):
        allow_tools = round_idx < MAX_TOOL_ROUNDS
        if not allow_tools:
            conv_messages.append(
                {
                    "role": "user",
                    "content": (
                        "Tu disposes maintenant de toutes les données des outils. "
                        "Rédige immédiatement ta réponse complète et structurée en français "
                        "(avec tes tableaux Markdown et le bloc JSON final) sans appeler d'autre outil."
                    ),
                }
            )
        data = await _invoke_with_fallback(conv_messages, allow_tools=allow_tools)
        msg_obj = ((data.get("choices") or [{}])[0].get("message") or {})
        tool_calls = msg_obj.get("tool_calls") or []

        if not tool_calls or not allow_tools:
            raw_reply = _extract_msg_text(msg_obj)
            break

        # Conserver exactement les `tool_calls` exécutés (<= 6) pour éviter tout déséquilibre
        # function_call / function_response rejeté en HTTP 400 par Vertex AI / Gemini.
        exec_tool_calls = tool_calls[:6]
        assistant_turn: dict[str, Any] = {
            "role": "assistant",
            "content": msg_obj.get("content") or "",
            "tool_calls": exec_tool_calls,
        }
        if msg_obj.get("reasoning_content"):
            assistant_turn["reasoning_content"] = msg_obj["reasoning_content"]
        conv_messages.append(assistant_turn)

        for tc in exec_tool_calls:
            tc_id = str(tc.get("id") or "call_0")
            fn_obj = tc.get("function") or {}
            fn_name = str(fn_obj.get("name") or "").strip()
            fn_args = fn_obj.get("arguments")
            tool_out, badge = await _run_strategist_tool(
                fn_name,
                fn_args,
                ctx=ctx,
                db_path=db_path,
                user_id=user_id,
                portfolio_id=portfolio_id,
                last_builder_lines=last_builder_lines,
            )
            if badge not in tool_badges:
                tool_badges.append(badge)
            conv_messages.append(
                {
                    "role": "tool",
                    "tool_call_id": tc_id,
                    "name": fn_name,
                    "content": json.dumps(tool_out, ensure_ascii=False)[:10000],
                }
            )

    clean_md, quick_replies, proposed_allocs = _extract_structured_footer(raw_reply)

    # Garde-fou anti-bulle vide : si le modèle a terminé ses outils sans texte final,
    # forcer une passe de synthèse dédiée sans outil.
    if not clean_md.strip():
        _logger.warning("Grand Stratège : réponse vide après %d outil(s), relance synthèse sans outil.", len(tool_badges))
        conv_messages.append(
            {
                "role": "user",
                "content": (
                    "Ta réponse précédente était vide. Rédige maintenant clairement en français "
                    "ton analyse et ton plan d'action chiffré à partir des données déjà collectées."
                ),
            }
        )
        retry_data = await _invoke_with_fallback(conv_messages, allow_tools=False)
        retry_msg = ((retry_data.get("choices") or [{}])[0].get("message") or {})
        raw_reply = _extract_msg_text(retry_msg)
        clean_md, quick_replies, proposed_allocs = _extract_structured_footer(raw_reply)
        if not clean_md.strip():
            clean_md = (
                "Le Grand Stratège a bien consulté vos données locales, mais le modèle n'a pas renvoyé "
                "de synthèse textuelle sur ce tour. Cliquez sur un bouton ci-dessous ou reformulez "
                "(ex. en ciblant d'abord une poche ou un budget précis)."
            )
    valid_pockets = [p["id"] for p in brief["pockets"]]
    fallback_pid = valid_pockets[0] if valid_pockets else ""

    sanitized_allocs: list[dict[str, Any]] = []
    for a in proposed_allocs:
        pid = a["pocket_id"] if a["pocket_id"] in valid_pockets else fallback_pid
        sanitized_allocs.append({**a, "pocket_id": pid})

    if not quick_replies:
        quick_replies = [
            {
                "label": "Simuler une rente dividendes sûrs (Sûreté V2 ≥ 70)",
                "prompt": "Construis une proposition d'agrandissement orientée dividendes sûrs et croissants (Sûreté V2 >= 70) sans surpayer.",
            },
            {
                "label": "Forteresses MOAT & Bon Prix (Buffett / Lynch)",
                "prompt": "Sélectionne des entreprises à large MOAT (ROIC >= 15 %) et décotées par rapport à leur Valeur Intrinsèque pour compléter mes secteurs sous-pondérés.",
            },
            {
                "label": "Vérifier le risque HRP & Markowitz",
                "prompt": "Lance une vérification quantitative du risque (HRP et Markowitz) sur mon portefeuille actuel et dis-moi où sont mes vulnérabilités.",
            },
        ]

    simulation = (
        await asyncio.to_thread(
            simulate_cash_allocation,
            db_path,
            user_id,
            portfolio_id=portfolio_id or "all",
            allocations=sanitized_allocs,
        )
        if sanitized_allocs
        else None
    )

    return {
        "model": active_model,
        "markdown": clean_md,
        "quick_replies": quick_replies,
        "tool_badges": tool_badges,
        "consulted_symbols": ctx.consulted_symbols[:15],
        "proposed_allocations": sanitized_allocs,
        "simulation": simulation,
    }
