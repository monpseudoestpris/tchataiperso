# Plan — Assainissement Univers Screener (ISIN / Listing Primaire / ADR), Change FX Fail-Closed & Valorisation Intrinsèque Cycliques

- **Créé le** : 2026-12-07
- **Statut** : `TERMINÉ`

## 1. Demande & Objectif Vérifiable
Suite à la validation MCP Uncle Stock sur **Stellantis (`STLAP.PA`)** et à l'audit du changelog Uncle Stock 2026 sur `finance_warehouse.db` (`31 004` lignes Screener, `30 276` actions, `2 610` hydratées), corriger de bout en bout et sans perte de données ni consommation de crédits EODHD :
1. **Valorisation Intrinsèque anti-Value Trap & `rCAGR` ancré sur le TTM (`finance_intrinsic.py`)** :
   - Conserver au dénominateur de la moyenne pondérée (`_aggregate`) le poids des méthodes fondamentales mises en échec par des pertes/flux négatifs (`status == "excluded"` → contribution `0,0 €`, distincte de `"unavailable"` où la donnée d'entrée manque réellement, et hors `current_price` exclu par conception du mode corrigé).
   - Calculer la croissance `g_cbv` du modèle *Buffett DDM + Book Value* sur la valeur comptable **par action** (`cbv_ps_v`) et non sur les capitaux propres totaux (`cbv_v`, faussés par les fusions dilutives type PSA–FCA 2021), et bloquer toute croissance positive projetée à 10 ans quand l'entreprise est actuellement en perte (`latest_eps <= 0`).
   - Étendre `compute_rcagr_67` (rétrocompatible) pour accepter des dates exactes et un point TTM fractionnaire optionnel `(ttm_date, ttm_value)` (note Uncle Stock du 20 août 2026).
2. **Transition hybride Semestriel → Trimestriel en cours d'année (`finance_statements.py`)** :
   - Dans `compute_ttm_flow` et `compute_ttm_eps` (avec `ann_series` optionnel), détecter lorsqu'un point de clôture annuelle `d_k` situé à 3 mois de `d_{k-1}` porte en réalité un **semestre S2 de 6 mois** (`S1 + d_k ≈ Annuel` alors que la somme naïve des points de l'exercice dépasse nettement l'annuel), afin d'en retenir la quote-part trimestrielle (`0,5 × S2`) au lieu de sommer 15 mois (`STLAP.PA` : `eps_ttm_eur` `-6,90 €` → **`-3,42 €`** vs `-3,46 €` Uncle Stock ; `cfo_ttm_m` `-9 180 M€` → **`-7 998,5 M€`** vs `-7 979,5 M€` Uncle Stock).
3. **Change FX Fail-Closed & Lecture Dynamique Multi-Devises `.FOREX` (`finance_currency.py`, `finance_screener_metrics.py`, `finance_screener_presets_uncle_stock.py`, `finance_backtest_factors.py`, `finance_dossier.py`)** :
   - Suppression de tout repli silencieux `rate = 1.0` dans `conversion_factor` et `convert_amount_to_eur` (`-> None` + journalisation explicite), ajout de `ZMW` et des devises EODHD manquantes dans `DEFAULT_FX_TO_EUR`, et blindage complet des fonctions aval contre `bars_rep = None` / `ev_eod_scale = None`.
   - Lecture dynamique dans `load_fx_to_eur_map` de toutes les paires `EURXXX.FOREX`, `XXXEUR.FOREX`, `USDXXX.FOREX`, `XXXUSD.FOREX` présentes dans `finance_eod_bars` avec garde-fou de plausibilité (`is_plausible_fx_to_eur`).
4. **Dédoublonnage Canonique par ISIN, Listing Domestique Primaire & Exclusion ADR/OTC/Lignes Secondaires (`finance_universe_dedup.py` Sprout + `finance_warehouse.py` + `finance_screener.py` + `finance_sectors.py` + `finance_portfolio_builder.py` + `finance_fundamentals_scheduler.py`)** :
   - Migration additive sans suppression (`isin TEXT`, `is_primary_listing INTEGER NOT NULL DEFAULT 1` + index sur `finance_screener_snapshots`).
   - Élection déterministe d'**exactement 1 listing primaire par ISIN** (`0` doublon ISIN restant parmi les **`20 802`** actions primaires, **`9 474`** lignes secondaires/ADR/IOB/GEM/OTC/Preferred déclassées à `is_primary_listing = 0`, dont les 8 doublons déjà hydratés `AIR.XETRA`, `ABB.ST`, `AZN.ST`, `CCEP.US`, `NDA-DK.CO`, `SAMPO-DKK.CO`, `BETCO-DKK.CO`, `BOOZT-DKK.CO`), tout en préservant les ADS primaires uniques (`ARM.US`) et l'accès direct par ticker explicite / Watchlist / Indice / Dossier.

## 2. Décisions Validées (Two-Way Doors)
- **Zéro suppression destructive en base** : `is_primary_listing = 0` masque proprement les doublons ISIN, ADR secondaires et lignes OTC/IOB/GEM du Screener, de la Heatmap Secteurs, du Générateur de Portefeuille et de la file d'hydratation EODHD tout en laissant 100 % fonctionnels les portefeuilles, watchlists, barres EOD et dossiers ouverts directement par symbole.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Valorisation Intrinsèque anti-Value Trap, `rCAGR` TTM & Bascule Semestriel → Trimestriel**
  `[Two-Way] · [Runtime] · [~195 lines / 5 files] · [Seams checked: Yes]`
- [x] **T2 — Change FX Fail-Closed (`None` si taux manquant) & Lecture Dynamique Multi-Devises `.FOREX`**
  `[Two-Way] · [Runtime] · [~165 lines / 7 files] · [Seams checked: Yes]`
- [x] **T3 — Module Sprout `finance_universe_dedup.py` (ISIN primaire, ADR/OTC/IOB/GEM) & Câblage Screener/Scheduler**
  `[Two-Way] · [Runtime] · [~310 lines / 6 files] · [Seams checked: Yes]`
- [x] **T4 — Reconstruction Docker, Migration Locale 0 Crédit EODHD & Vérification Adversariale**
  `[Two-Way] · [Runtime] · [~110 lines tests + recalcul live 31 004 lignes] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers créés / modifiés** :
  - `backend/app/finance_universe_dedup.py` *(nouveau module Sprout)*
  - `backend/app/finance_intrinsic.py`
  - `backend/app/finance_statements.py`
  - `backend/app/finance_currency.py`
  - `backend/app/finance_screener_metrics.py` (`METRICS_SCHEMA_VERSION = 8`)
  - `backend/app/finance_screener_presets_uncle_stock.py`
  - `backend/app/finance_screener.py`
  - `backend/app/finance_warehouse.py`
  - `backend/app/finance_sectors.py`
  - `backend/app/finance_portfolio_builder.py`
  - `backend/app/finance_fundamentals_scheduler.py`
  - `backend/app/finance_backtest_factors.py`
  - `backend/app/finance_dossier.py`
  - `backend/app/finance_chat_tools.py`
  - `backend/tests/test_finance_universe_dedup.py` *(nouveau)*
  - `backend/tests/test_finance_intrinsic.py`
  - `backend/tests/test_finance_statements_eodhd_guards.py`
  - `backend/tests/test_finance_dual_currency.py`
- **Commandes & Résultats** :
  - `backend/.venv/bin/python -m py_compile ...` → **PASS** (`0 error`).
  - `backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_finance_intrinsic.py backend/tests/test_finance_statements_eodhd_guards.py backend/tests/test_finance_dual_currency.py backend/tests/test_finance_universe_dedup.py -q -p no:logging` → **PASS** (`40 passed, 0 failed`).
  - `backend/.venv/bin/python -m pytest -o pythonpath=backend -k "finance" backend/tests -q -p no:logging` → **`293 passed, 1 failed`** (`+10` nouveaux tests vs baseline `283 passed, 1 failed` ; seul échec préexistant indépendant `test_holdings_report_computes_risk_and_world_benchmark`).
  - `./scripts/compose.sh up -d --build --wait` → **5/5 conteneurs `Healthy`**.
  - Migration locale 0 crédit EODHD sur `finance_warehouse.db` :
    - `reconcile_screener_primary_listings` : **`30 276` actions évaluées → `20 802` actions ordinaires primaires uniques, `9 474` lignes secondaires/ADR/IOB/GEM/OTC/Preferred déclassées, `0` doublon ISIN restant**.
    - Recalcul `METRICS_SCHEMA_VERSION = 8` sur les **`2 610`** actions hydratées :
      - `STLAP.PA` : `eps_ttm_eur` `-6,90 €` → **`-3,42 €`** (Uncle Stock `-3,46 €`), `cfo_ttm_m` `-9 180 M€` → **`-7 998,5 M€`** (Uncle Stock `-7 979,5 M€`), `iv_corrected` **`52,64 €` (`+94,0 %` MoS)** → **`4,73 €`** (`11×` plus bas, fin du mirage Value Trap !).
      - `AI.PA` (`pe=33,27`, `eps=5,84 €`, `iv_corr=105,36 €`), `NVDA.US` (`pe=14,92`, `eps=8,60 €`, `iv_corr=161,87 $`), `TTE.PA` (`pe=8,64`, `eps=9,33 €`), `AM.PA` (`pe=25,34`, `eps=12,91 €`, `cfo=1 461,5 M€`), `ALFPC.PA` (`pe=6,64`, `eps=11,87 €`, `cr=1,37`), `ADM.LSE` (`pe=18,64`, `altZ=2,02`), `AIR.PA` (`primary=1` vs `AIR.XETRA`/`0KVV.LSE`/`EADSF.US` `primary=0`), `ABBN.SW` (`primary=1` vs `ABB.ST` `primary=0`), `ARM.US` (`primary=1`) : **tous validés**.

## 5. Prochaine Tranche
Aucune — plan `TERMINÉ`.
