# BPA comptable direct, BPA TTM, Dette nette élargie & garde-fous de bilan partiel

Créé le : 2026-12-07 · Statut : TERMINÉ

## Demande & Objectif Vérifiable
Suite à la validation Air Liquide (AI.PA) / NVIDIA (NVDA.US) contre Uncle Stock :
1. `DilutedEPS` = `NetIncome / Actions` dès que calculable (suppression de la tolérance 5 % qui laissait passer du BPA non-GAAP EODHD) ; repli sur `Earnings.epsActual` seulement si non calculable.
2. BPA TTM = somme des BPA des périodes couvrant exactement les 12 derniers mois (trimestres OU semestres — AI.PA publie en semestriel), et non `NetIncome_TTM / actions du dernier trimestre`.
3. `NetDebt = TotalDebt − (CashAndCashEquivalents + coalesce(ShortTermInvestments, 0))`, prioritaire sur le champ `netDebt` EODHD (qui ne retire que le cash).
4. Garde-fous sur les trous de bilan (mesurés au 2026-12-07 sur le dernier exercice annuel : RE manquant 200/2 591, LTD manquante 297/2 591, NetTangibleAssets manquant 2 590/2 591 → P/TBV calculé sur une valeur périmée) : dérivés à l'ingestion quand absents.
5. Recalcul local 0 crédit EODHD + reconstruction `clair-api` + contrôle API sur AI.PA et NVDA.US.

Critères : tests de non-régression verts ; AI.PA BPA FY22→FY25 = 5,27/5,89/5,74/6,10 € ; NVDA FY2024 = 2,938 USD (2,72 €) ; NetDebt NVDA 2026-01 < 0 ; NetTangibleAssets présent sur le dernier exercice.

## Décisions Validées
- Dérivés stockés sous les clés canoniques à l'ingestion (motif existant : TotalDebt, WorkingCapital, NetDebt, EBITDA, FreeCashFlow déjà dérivés si absents) → un seul mécanisme, tous les consommateurs (scores Altman/Piotroski/P-TBV dans ~6 modules) en bénéficient sans patch dispersé.
- `LongTermDebt` absent → `TotalDebt − coalesce(ShortTermDebt, 0)` (≥ 0) : identique au repli « TotalDebt » quand la dette CT est inconnue, et sans surestimer quand elle est connue.
- `RetainedEarnings` absent → `RE(t−1) + NetIncome(t) − |CashDividendsPaid(t)|` (même type de période, dates croissantes, chaînage autorisé).
- `eod_balance_netTangibleAssets` absent → `StockholdersEquity − coalesce(GoodwillAndIntangibleAssets, 0)` (formule identique aux valeurs EODHD historiques : NVDA 2022 = 26,612 − 6,688 = 19,924 Md$).
- `pe_ttm` reste la valeur fournisseur (EODHD `TrailingPE`) : hors périmètre, signalé.

## Découpage & Suivi des Tranches
- [x] **T1 — Ingestion `finance_statements.py`** : BPA comptable direct ; NetDebt élargie ; dérivés NTA / RE / LTD + tests `test_finance_statements_eodhd_guards.py`.
  `Two-Way · Runtime · ~110 lignes / 2 fichiers · Seams checked: Yes (test_finance_statements NetDebt sans STI inchangé)`
- [x] **T2 — BPA TTM** : helper pur `compute_ttm_eps` (couverture 12 mois par écarts de dates 3/6 mois) + branchement `eps_ttm_eur` (Screener) + tests.
  `Two-Way · Runtime · ~60 lignes / 3 fichiers · Seams checked: Yes`
- [x] **T3 — Audit des scores sur valeurs nulles résiduelles** : aucun patch module par module nécessaire. Constat : `_latest` / `_last_valid` (finance_scores, presets Uncle Stock, quant_algos) renvoient la **dernière valeur non nulle**, donc un trou sur le dernier exercice produisait une valeur **périmée** (ex. P/TBV NVDA calculé sur l'actif tangible 2023, AI.PA sur 2022) plutôt qu'un 0/None ; `finance_backtest_factors` mettait Altman à None. Corrigé à la source par T1 (dérivés stockés sur toutes les périodes).
  `Two-Way · Runtime · audit, 0 ligne · Seams checked: Yes`
- [x] **T4 — Recalcul local 0 crédit** : 2 740 snapshots, 2 590 titres modifiés, Screener + `finance_annual_computed` recalculés.
  `Two-Way · Runtime (DB dérivée) · script scratch · Seams checked: N/A`
- [x] **T5 — Reconstruction `clair-api` + contrôle** AI.PA / NVDA.US.
  `Two-Way · Runtime (ops) · 0 fichier · Seams checked: N/A`

## Journal de Preuves
- **T1/T2** : `backend/app/finance_statements.py` (`reconcile_reported_eps` sans tolérance + remplissage BPA comptable sur toutes les périodes calculables, `_complete_balance_gaps`, `_roll_forward_retained_earnings`, `compute_ttm_eps`), `backend/app/finance_screener_metrics.py` (+2), `backend/app/finance_screener_presets_uncle_stock.py` (`ttm_eps`), `backend/tests/test_finance_statements_eodhd_guards.py` (19 tests ; 6 échouaient avant T1). `pytest -k finance` : **276 passed, 1 failed** (échec préexistant daté `test_holdings_report_computes_risk_and_world_benchmark`).
- **T4** : sauvegarde `brain/<conv>/scratch/facts_derived_backup_v2_20261207.json.gz` (952 581 lignes). Ré-extraction : DilutedEPS 49 893 modifiés + 65 592 nouveaux ; NetDebt 91 288 modifiés ; RetainedEarnings 19 387 / LongTermDebt 63 611 / NetTangibleAssets 142 187 dérivés ajoutés ; WorkingCapital inchangé. Screener 2 590 snapshots (823 s), annuel 2 590 titres (218 s).
- **T5** : `./scripts/compose.sh up -d --wait` — ⚠️ le wrapper exécute `docker compose down --remove-orphans` avant tout `up` : la première commande ciblée (`up --no-deps clair-api`) a arrêté toute la pile ; relancée intégralement, 5 conteneurs `healthy`, volumes intacts, mêmes ports.
- **Contrôle sorties** : AI.PA `eps_ttm_eur` 5,84 € (Uncle Stock 5,91), NTA 2025 10,83 Md€ (= Uncle Stock), `p_tbv` 11,05 ; NVDA `eps_ttm_eur` 8,60 € (Uncle Stock 8,61), BPA FY2024 2,9382 USD, NetDebt 2026-01 -51,1 Md$, NTA 133,2 Md$ (= 113,35 Md€ Uncle Stock), `net_debt_ebitda` -0,35.

## Prochaine Tranche
Aucune (plan TERMINÉ). Pistes hors périmètre : `pe_ttm` reste le `TrailingPE` EODHD (NVDA 13,48 vs cours / BPA TTM comptable ≈ 14,9) ; `eps_q_yoy` compare `qtr_dates[-5]` et `[-1]` (faux pour les publications semestrielles).
