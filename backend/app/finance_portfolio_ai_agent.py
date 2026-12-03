"""Agent IA Conseiller Dividendes & Placement des Liquidités du Portefeuille.

S'appuie à 100 % sur les faits vérifiés de `finance_portfolio_advisor.py` (zéro hallucination de
cours, PER, Valeur Intrinsèque ou dividendes) et renvoie :
- Un rapport d'analyse critique en Markdown (quoi acheter au cours actuel, quoi éviter car trop cher,
  quelle part du cash garder en réserve, quelle poche PEA/CTO utiliser),
- Une proposition d'allocation structurée (`proposed_allocations`) immédiatement simulée via
  `simulate_cash_allocation` pour un chargement 1-clic dans l'interface.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any

import httpx

from .config import Settings
from .finance_dossier import _resolve_gemini_hydrogen_model
from .finance_portfolio import compute_portfolio_snapshot
from .finance_portfolio_advisor import build_advisor_overview, simulate_cash_allocation
from .finance_warehouse import warehouse_db_path

_logger = logging.getLogger("uvicorn.error")

_ALLOC_JSON_RE = re.compile(r"```(?:json)?\s*(\{[\s\S]*?\"proposed_allocations\"[\s\S]*?\})\s*```", re.IGNORECASE)


def _extract_allocations_and_clean_markdown(raw_md: str) -> tuple[str, list[dict[str, Any]]]:
    """Extrait le bloc JSON final `proposed_allocations` et nettoie le Markdown affiché."""
    match = _ALLOC_JSON_RE.search(raw_md)
    if not match:
        return raw_md.strip(), []
    json_str = match.group(1)
    cleaned_md = (raw_md[: match.start()] + raw_md[match.end() :]).strip()
    try:
        parsed = json.loads(json_str)
    except ValueError:
        return raw_md.strip(), []
    raw_list = parsed.get("proposed_allocations") if isinstance(parsed, dict) else None
    if not isinstance(raw_list, list):
        return cleaned_md, []

    allocs: list[dict[str, Any]] = []
    for item in raw_list[:12]:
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
                }
            )
    return cleaned_md, allocs


async def ask_portfolio_dividend_advisor(
    settings: Settings,
    user_id: str,
    *,
    portfolio_id: str | None = "all",
    deploy_pct: float = 60.0,
    custom_budget_eur: float | None = None,
    pea_only: bool | None = None,
    max_per_sector: int = 1,
    target_lines: int = 5,
    exclude_overweight_sectors: bool = True,
    focus_goal: str = "balanced",
    question: str = "",
    model_id: str | None = None,
) -> dict[str, Any]:
    """Exécute le diagnostic complet + recommandation IA d'allocation des liquidités en actions à dividendes."""
    from .google_cloud import can_fallback_to_model, has_llm_access, post_chat_completion
    from .providers import ProviderError, _check_response, _json

    if not has_llm_access(settings):
        raise ProviderError("Aucun fournisseur IA (Google Cloud Vertex / OpenRouter) n'est configuré.")

    db_path = warehouse_db_path(settings)
    snap = compute_portfolio_snapshot(db_path, user_id, portfolio_id=portfolio_id, range_key="1y")
    overview = build_advisor_overview(
        db_path,
        user_id,
        portfolio_id=portfolio_id,
        deploy_pct=deploy_pct,
        custom_budget_eur=custom_budget_eur,
        pea_only=pea_only,
        max_per_sector=max_per_sector,
        target_lines=target_lines,
        exclude_overweight_sectors=exclude_overweight_sectors,
    )

    goal_labels = {
        "income_now": "Maximiser les dividendes immédiats sûrs sans tomber dans un Yield Trap",
        "dividend_growth": "Privilégier la croissance pérenne du dividende (Dividend Kings / Aristocrats / Chowder)",
        "strict_value": "N'acheter que des actions décotées ou à bon prix (discipline stricte sur PER & Valeur Intrinsèque)",
        "balanced": "Équilibre entre rendement immédiat, croissance du coupon, bon prix d'achat et diversification sectorielle",
    }
    goal_desc = goal_labels.get(focus_goal, goal_labels["balanced"])
    div_rules = overview["diversification"]

    context_payload = {
        "objectif_investisseur": goal_desc,
        "question_utilisateur": question.strip() or None,
        "regles_diversification": div_rules,
        "portefeuille_actuel": {
            "resume": snap["summary"],
            "poches_liquidites": overview["cash_pockets"],
            "budget_cible_a_placer_eur": overview["target_budget_eur"],
            "part_liquidites_cible_pct": overview["deploy_pct"],
            "repartition_sectorielle": snap["breakdowns"]["by_sector"][:10],
            "lignes_detenues": [
                {
                    "symbol": h["symbol"],
                    "name": h["name"],
                    "secteur": h.get("sector") or "Autre",
                    "poche": h["portfolio_name"],
                    "valeur_eur": h["value_eur"],
                    "poids_pct": h["weight_pct"],
                    "rendement_div_pct": h["dividend_yield_pct"],
                    "div_annuel_eur": h["annual_dividend_eur"],
                    "per_ttm": h["pe_ttm"],
                    "mos_vi_pct": h["mos_intrinsic_pct"],
                    "surete_100": h["div_safety_score"],
                }
                for h in snap["holdings"][:30]
            ],
        },
        "candidats_dividendes_analyses": overview["candidates"][:26],
        "scenarios_pre_simules": [
            {
                "id": sc["id"],
                "titre": sc["title"],
                "gain_div_annuel_eur": sc["simulation"]["delta_annual_dividend_eur"],
                "div_apres_an_eur": sc["simulation"]["annual_dividend_after_eur"],
                "per_apres": sc["simulation"]["weighted_pe_after"],
                "allocations": sc["allocations"],
            }
            for sc in overview["scenarios"]
        ],
    }

    context_json = json.dumps(context_payload, ensure_ascii=False, indent=2)
    valid_symbols = [c["symbol"] for c in overview["candidates"]] + [h["symbol"] for h in snap["holdings"]]
    valid_pockets = [p["id"] for p in overview["cash_pockets"]]
    sec_cap_val = int(div_rules["max_per_sector"])
    sec_rule_txt = (
        f"Plafond STRICT de {sec_cap_val} action(s) maximum par secteur/domaine dans `proposed_allocations` "
        f"(vise environ {div_rules['target_lines']} lignes réparties dans des domaines différents)."
        if sec_cap_val > 0
        else f"Vise environ {div_rules['target_lines']} lignes bien réparties."
    )
    overweight_names = [x["sector"] for x in div_rules["overweight_sectors"]]
    if div_rules["exclude_overweight_sectors"] and overweight_names:
        sec_rule_txt += f" Évite de renforcer les secteurs déjà surpondérés (> 25 %) du portefeuille : {', '.join(overweight_names)}."

    prompt = f"""Tu es un Ingénieur Patrimonial & Gérant Actions Dividendes senior (style pragmatique, franc, rigoureux sur la valorisation).
Analyse le portefeuille réel de l'utilisateur, ses liquidités par enveloppe (PEA vs CTO/Assurance Vie) et les candidats à dividendes ci-dessous.

RÈGLES STRICTES :
- Appuie-toi EXCLUSIVEMENT sur les chiffres fournis dans `DONNÉES VÉRIFIÉES` (n'invente jamais un cours, un PER, une Valeur Intrinsèque ou un rendement).
- Respecte l'éligibilité fiscale : sur une poche `pea`, ne propose QUE des titres ayant `"pea_eligible": true`.
- Diversification par domaine/secteur : {sec_rule_txt}
- Sois intransigeant sur le prix payé : distingue clairement les actions à **Bon prix / Prix juste** de celles qui sont **Trop chères** ou risquées (**Yield Trap**), et indique à quel prix cible attendre les titres trop chers.
- Structure ta réponse en français clair avec ces 4 sections courtes :
  ### 1. Diagnostic de votre portefeuille & de vos liquidités
  (Ce que vous avez déjà, biais sectoriels éventuels, quelle part de vos liquidités placer maintenant vs conserver en réserve d'opportunité.)
  ### 2. Sélection d'actions à dividendes diversifiées : lesquelles valent le coup au cours actuel ?
  (Tableau Markdown des opportunités retenues : `Action` | `Domaine` | `Poche` | `Montant (€)` | `Rdt % & Sûreté` | `PER & Décote VI` | `Pourquoi maintenant`.)
  ### 3. Titres écartés ou à attendre sur repli (trop chers / risqués / redondants)
  (Cite 1 à 3 valeurs connues de la liste qui sont trop chères, fragiles ou redondantes sectoriellement aujourd'hui et donne leur seuil d'achat raisonnable.)
  ### 4. Ce que ce placement vous rapporterait concrètement
  (Dividendes annuels et mensuels Avant → Après, diversification par domaine obtenue, impact sur le PER global, et réponse directe à la question éventuelle de l'utilisateur.)

IMPORTANT — Termine OBLIGATOIREMENT ta réponse par un bloc JSON valide (utilisant uniquement des `symbol` présents dans {valid_symbols[:30]} et des `pocket_id` dans {valid_pockets}) dont la somme `amount_eur` avoisine `{overview["target_budget_eur"]}` € :
```json
{{
  "proposed_allocations": [
    {{"symbol": "TICKER", "pocket_id": "ID_POCHE", "amount_eur": 1000, "rationale": "Raison courte"}}
  ]
}}
```

DONNÉES VÉRIFIÉES :
{context_json}"""

    chosen_model = (model_id or "").strip() or _resolve_gemini_hydrogen_model(settings, None)

    async def _call_llm(target_model: str) -> str:
        async with httpx.AsyncClient(timeout=90.0) as client:
            resp = await post_chat_completion(
                settings,
                {
                    "model": target_model,
                    "messages": [{"role": "user", "content": prompt}],
                    "temperature": 0.3,
                    "max_tokens": 6000,
                },
                client=client,
                extra_headers={"HTTP-Referer": "https://clair.app"},
            )
            _check_response(resp, "Fournisseur IA")
            data = _json(resp, "Fournisseur IA")
            content = (((data.get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
            if not content:
                raise ProviderError(f"Le modèle {target_model} a renvoyé une réponse vide.")
            return content

    used_model = chosen_model
    try:
        raw_md = await _call_llm(chosen_model)
    except Exception as primary_exc:
        fallback = (settings.default_model or "").strip()
        if fallback and fallback != chosen_model and can_fallback_to_model(settings, chosen_model, fallback):
            _logger.warning("Repli conseiller dividendes de %s vers %s (%s)", chosen_model, fallback, primary_exc)
            used_model = fallback
            raw_md = await _call_llm(fallback)
        else:
            raise

    clean_md, proposed_allocs = _extract_allocations_and_clean_markdown(raw_md)
    fallback_pid = valid_pockets[0] if valid_pockets else ""
    sector_by_sym = {c["symbol"]: str(c.get("sector") or "Autre") for c in overview["candidates"]}
    for h in snap["holdings"]:
        sector_by_sym.setdefault(str(h["symbol"]).upper(), str(h.get("sector") or "Autre"))

    sanitized_allocs = []
    sec_seen_counts: dict[str, int] = {}
    dropped_eur = 0.0
    for a in proposed_allocs:
        pid = a["pocket_id"] if a["pocket_id"] in valid_pockets else fallback_pid
        sec_lbl = sector_by_sym.get(a["symbol"], "Autre")
        cur_cnt = sec_seen_counts.get(sec_lbl, 0)
        if sec_cap_val > 0 and cur_cnt >= sec_cap_val:
            dropped_eur += float(a["amount_eur"])
            continue
        sec_seen_counts[sec_lbl] = cur_cnt + 1
        sanitized_allocs.append({**a, "pocket_id": pid})

    if dropped_eur > 0 and sanitized_allocs:
        bonus_each = round(dropped_eur / len(sanitized_allocs), 2)
        sanitized_allocs = [
            {**item, "amount_eur": round(float(item["amount_eur"]) + bonus_each, 2)}
            for item in sanitized_allocs
        ]

    if not sanitized_allocs and overview["scenarios"]:
        sanitized_allocs = list(overview["scenarios"][0]["allocations"])

    ai_simulation = simulate_cash_allocation(
        db_path,
        user_id,
        portfolio_id=portfolio_id,
        allocations=sanitized_allocs,
    )

    return {
        "model": used_model,
        "markdown": clean_md,
        "proposed_allocations": sanitized_allocs,
        "simulation": ai_simulation,
    }
