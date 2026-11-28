# Plan — Plafond « Max Actions », Allocation Cash/Investi & Composition Dynamique du Portefeuille Backtest

- **Créé le** : 2026-11-28
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Permettre dans le Studio de Backtesting Finance (`Onglet 7 · Backtest` + outil IA `finance_run_backtest`) :
1. De fixer le **nombre maximum d'actions simultanées** (`Max actions` ou `Toutes les éligibles`) dans **les 3 modes** (*Technique*, *Fondamental*, *Mix*), avec un critère de priorité (`Classer par`) départageant les opportunités excédentaires et conservant en priorité les lignes déjà détenues tant qu'elles restent valides.
2. De choisir la **règle d'allocation** lorsque moins d'actions que `Max` valident les critères :
   - **Slots fixes (`1 / Max`, reste en Cash)** *(défaut)* : ex. `Max = 10` et `2` éligibles → `10 %` chacune + `80 %` en Cash.
   - **Pleinement investi réparti sur les éligibles** : répartit le capital entre les actions retenues avec un plafond **`Poids max par ligne (%)`** (ex. `25 %`).
3. D'inspecter **à chaque instant** la composition exacte du portefeuille :
   - Sur le graphique (`Courbes & Critères`) : bandeau **« Composition au `<date survolée>` »** mis à jour en direct avec le curseur (actions détenues, poids % réel mark-to-market, montant €, PnL latent %, part Cash %/€, clic pour inspecter le titre ou épingler une date) + sous-courbe synchronisée **Exposition %**.
   - Dans un onglet dédié **`Composition (N)`** : journal historique complet (sans troncature à 15) de tous les changements du portefeuille (`+ Entrées`, `- Sorties`, poids %, Cash %).

## 2. Décisions Validées (`/grill-me`)
- **Sélection au-delà de `Max actions`** : Plafond configurable (`capped` à `top_n` ou `all_eligible`) dans les 3 modes + tri déterministe par `ranking_field` + maintien prioritaire des lignes détenues valides.
- **Sous-exposition (`éligibles < Max`)** : Choix explicite entre `fixed_slots` (`1 / Max`, défaut sans sur-concentration, reste en Cash ; auto-adapté à `100 %` sur univers mono-titre) et `redistribute` (réparti entre les éligibles sous plafond `max_position_pct`, défaut `25 %`).
- **Visualisation de la composition** : Combinaison de l'inspecteur dynamique lié au curseur sur la courbe + sous-panneau Exposition % + onglet complet `Composition` listant 100 % des événements de portefeuille.

## 3. Découpage & Suivi des Tranches

- [x] **T1 — Moteur d'allocation unifié (`Max actions`, `Slots fixes` vs `Réparti`) & Chronologie de Composition (`backend/app/finance_backtest_portfolio.py`)**
  `[Two-Way] · [Runtime] · [~290 lines / 4 files] · [Seams checked: Yes]`
- [x] **T2 — Contrôles Constructeur, Inspecteur Live sous Curseur, Courbe Exposition & Onglet `Composition` (`frontend/components/finance-backtest-composition.tsx`)**
  `[Two-Way] · [Runtime] · [~330 lines / 5 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers créés / modifiés** :
  - Backend : `backend/app/finance_backtest_portfolio.py` (*Sprout* unifiant l'allocation et la composition quotidienne mark-to-market), `backend/app/finance_backtest_strategy.py`, `backend/app/finance_backtest_engine.py` (réduit de ~230 lignes), `backend/app/routers/finance_backtest.py`, `backend/app/finance_chat_tools.py`, `backend/tests/test_finance_backtest_engine.py`.
  - Frontend : `frontend/components/finance-backtest-composition.tsx` (*Sprout* regroupant `PortfolioSizingControls`, `LivePortfolioCompositionBar` et `PortfolioCompositionHistoryTab`), `frontend/lib/finance-backtest-api.ts`, `frontend/components/finance-backtest-builder.tsx`, `frontend/components/finance-backtest-charts.tsx`, `frontend/components/finance-backtest-results.tsx`, `frontend/components/finance-backtest-panel.module.css`, `frontend/tests/finance-backtest-api.test.mjs`.
- **Commandes de validation exécutées** :
  - `backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_finance_backtest_pit.py backend/tests/test_finance_backtest_engine.py backend/tests/test_finance_backtest_api.py backend/tests/test_finance_chat_tools.py -q` → **PASS** (`17 passed, 0 failed`).
  - `npm --prefix frontend run typecheck` → **PASS** (`0 error`).
  - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/components/finance-backtest-composition.tsx frontend/components/finance-backtest-builder.tsx frontend/components/finance-backtest-charts.tsx frontend/components/finance-backtest-results.tsx frontend/lib/finance-backtest-api.ts --max-warnings 0` → **PASS** (`0 error, 0 warning`).
  - `node --test frontend/tests/finance-backtest-api.test.mjs` → **PASS** (`1 passed, 0 failed`).

## 5. Prochaine Tranche
Aucune — Plan clôturé en `TERMINÉ`.
