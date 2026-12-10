# Séparation Devise de Cotation vs Devise des États Financiers (334 titres multi-devises & sous-unités GBX)

Créé le : 2026-12-07 · Statut : TERMINÉ

## Demande & Objectif Vérifiable
Suite à la validation de TotalEnergies (`TTE.PA`, cotée en `EUR` mais publiant ses comptes en `USD`) :
1. Stocker la **vraie devise des états financiers** (`Financials.*.currency_symbol`, ex. `USD` pour `TTE.PA`, `GBP` pour `ADM.LSE`) dans `finance_fundamental_facts`, tout en conservant la **devise de cotation** (`General.CurrencyCode`, ex. `EUR`, `SEK`, `GBX`) sur l'instrument, le cours et la capitalisation.
2. Aligner systématiquement les deux devises (ainsi que le facteur `÷ 100` des sous-unités `GBX`/`ZAC`/`ILA` sur les cours unitaires) dans le Screener (`eps_ttm_eur`, `ebitda_ttm_m`, `cfo_ttm_m`, `ev_eur_m`, `p_tbv`, `ps_ratio`, `ev_fcf`, `fcf_yield_pct`, `mos_intrinsic_pct`), les scores (Altman Z, Uncle Stock), le Dossier et `finance_annual_computed`, **sans polluer les croissances organiques ni les marges par le change**.
3. Recalculer localement (0 crédit EODHD) les titres multi-devises et sous-unités de l'entrepôt, reconstruire la pile applicative complète, et vérifier la cohérence sur `TTE.PA`, `ABB.ST` vs `ABBN.SW`, `AAL.LSE`, `ADM.LSE`, `AI.PA` et `NVDA.US`.

## Décisions Validées
- **Vérité en stockage** : `finance_fundamental_facts.currency` porte `reporting_currency` (jamais de conversion FX irréversible sur les chiffres comptables bruts).
- **Croissances et ratios internes en devise comptable** : marges, ROE, ROIC, Piotroski et CAGR restent calculés dans `reporting_currency` (0 bruit de change).
- **Frontière unique `finance_currency.py` (module Sprout)** : `extract_eodhd_reporting_currency`, `major_currency_and_unit_factor`, `conversion_factor` et `scale_bars_prices` convertissent `price`, `bars` et `market_cap` vers `reporting_currency` uniquement lorsqu'ils sont croisés avec les états financiers, tandis que `price_eur`, `market_cap_eur` et `avg_turnover_3m_eur` restent convertis depuis `trading_currency`.

## Découpage & Suivi des Tranches
- [x] **T1 — Module Sprout `finance_currency.py` + ingestion `finance_provider.py` + tests `test_finance_dual_currency.py`**
  `Two-Way · Runtime · ~130 lignes / 3 fichiers · Seams checked: Yes`
- [x] **T2 — Alignement multi-devises & sous-unités dans Screener, Dossier, Annual Store & UI Dossier**
  `Two-Way · Runtime · ~120 lignes / 9 fichiers · Seams checked: Yes`
- [x] **T3 — Migration locale 0 crédit des 334 titres + rebuild pile complète + contrôle final (`TTE.PA`, `ABB.ST`, `ABBN.SW`, `AAL.LSE`, `ADM.LSE`, `AI.PA`, `NVDA.US`)**
  `Two-Way · Runtime (DB dérivée + ops) · script scratch · Seams checked: N/A`

## Journal de Preuves
- **Tests unitaires & intégration Backend** :
  - `backend/tests/test_finance_dual_currency.py` (`3/3` PASS — échouaient `3/3` avant correctif : `TTE.PA` `EUR`/`USD`, `ABB.ST` `SEK`/`USD`, `ADM.LSE` `GBX`/`GBP`) + correctif borne 4 trimestres / 2 semestres exacts dans `compute_ttm_eps` (`backend/app/finance_statements.py`).
  - `py_compile` sur les 8 modules backend touchés : **PASS**.
  - Suite complète Finance (`pytest -k "finance" backend/tests`) : **279 passed, 1 failed** (unique échec préexistant `test_holdings_report_computes_risk_and_world_benchmark` sur date du jour).
- **Vérifications Frontend** :
  - `eslint --max-warnings 0` sur `frontend/lib/api.ts`, `frontend/components/finance-dossier-panel.tsx` et `frontend/components/finance-dossier-charts.tsx` : **PASS (`0 error, 0 warning`)**.
  - `npm --prefix frontend run typecheck` : **PASS (`0 error`)**.
- **Reconstruction Docker & Migration SQLite 0 crédit EODHD** :
  - `./scripts/compose.sh up -d --build --wait` : 5 conteneurs reconstruits et `healthy` (`clair-web`, `clair-api`, `clair-db`, `clair-hermes`, `clair-searxng`).
  - `scratch/migrate_dual_currency.py` exécuté dans `clair-api` (0 appel EODHD, 157,96 s) : `2 740` snapshots scannés, **`1 894 336` faits fondamentaux** mis à jour vers leur vraie `reporting_currency` sur **`334` titres multi-devises**, et **`377` titres hydratés** (multi-devises + sous-unités `GBX`/`ZAC`/`ILA` + historiques courts) ré-indexés dans `finance_screener_snapshots` et `finance_annual_computed`.
- **Contrôle Live des Ratios Finaux (`scratch/verify_dual_currency_live.py`)** :
  - **`TTE.PA`** (`EUR` / `USD`) : `facts_currencies = ["USD"]`, `eps_ttm_eur = 9,33 €` (vs Uncle Stock `9,32 €`, avant `10,09 €`), `ebitda_ttm_m = 35 908,48 M€` (avant `38 854`), `p_tbv = 2,39`, `fcf_yield_pct = 5,83 %`, `altman_z = 1,96`, `mos_intrinsic_pct = +25,2 %`. Rapport mis à jour dans `data/totalenergies_TTE_PA_comparison.json`.
  - **`ABB.ST` (`SEK`/`USD`) vs `ABBN.SW` (`CHF`/`USD`)** : alignement complet entre Stockholm et Zurich — `price_eur = 74,85 €` vs `74,75 €`, `p_tbv = 24,99` (avant `265` ×10 faux) vs `25,37`, `ps_ratio = 3,85` vs `4,07`, `ev_fcf = 28,99` vs `30,82`, `altman_z = 4,02` vs `4,16`, `uncle_stock_score = 54,72` vs `54,89`.
  - **`ADM.LSE` (`GBX`/`GBP`) & `AAL.LSE` (`GBX`/`USD`)** : suppression de la distorsion `×100` des pence — `ADM.LSE` : `price_eur = 48,05 €`, `altman_z = 2,02` (avant `64`), `mos_intrinsic_pct = +10,2 %` (avant `-8 891 %`), `p_tbv = 10,53` ; `AAL.LSE` : `price_eur = 41,91 €`, `altman_z = 1,98` (avant `45`), `mos_intrinsic_pct = -18,7 %` (avant `-10 634 %`), `p_tbv = 2,49`.
  - **Non-régression `AI.PA` (`EUR`/`EUR`) & `NVDA.US` (`USD`/`USD`)** : `AI.PA` (`eps_ttm_eur = 5,84 €`, `p_tbv = 11,05`, `altman_z = 3,62`) et `NVDA.US` (`eps_ttm_eur = 8,60 €`, `p_tbv = 22,76`, `altman_z = 56,84`) strictement inchangés.

## Prochaine Tranche
Aucune (plan terminé).
