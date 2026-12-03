# Plan — Studio Finances : Dividendes & Rendement + Portefeuille Multi-Poches & Optimisation

Créé le : 2026-12-03 · Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
- **Volet A (Dividendes & Rendement)** : trouver instantanément les actions à forts dividendes sûrs, les **Dividend Kings** (≥ 50 ans), **Dividend Aristocrats** (≥ 25 ans US & Europe/PEA), **Achievers** (≥ 10 ans) et actions de rendement global (Dividendes + Rachats + FCF), via un moteur unifié (0 crédit EODHD à la requête), 5 nouveaux presets Screener, un groupe de colonnes `Dividendes`, l'hydratation 1-clic des univers manquants et l'onglet dédié `5. Dividendes & Rendement` avec simulateur de revenu passif.
- **Volet B (Portefeuille Multi-Poches & Optimisation)** : gérer plusieurs poches (*Assurance Vie 1/2, PEA, CTO, PER…*), saisir actions, ETFs et fonds par **nom, ticker ou ISIN**, suivre cours, évolution, plus-value, dividendes + calendrier mensuel, ratios de valorisation + PER harmonique pondéré, et exécuter les **6 méthodes d'optimisation** (Markowitz / Frontière efficiente, Black-Litterman, Critère de Kelly fractionnaire, GMV, Risk Parity / ERC, Hierarchical Risk Parity HRP de López de Prado) avec comparateur, heatmap et plan de rééquilibrage en €.

## 2. Décisions Validées (One-Way Doors)
- **Schéma SQLite (`T5`, validé)** : 2 tables isolées par `user_id` dans `finance_warehouse.db` (`finance_user_portfolios` et `finance_user_portfolio_holdings`) avec support optionnel `manual_price` / `manual_dividend_yield_pct` pour fonds euros / UC non cotés.
- **Navigation Finances (validé)** : ajout des onglets principaux `5. Dividendes & Rendement` et `6. Portefeuille` avec grille responsive équilibrée (`.finance-main-tabs-nav`).
- **Zéro nouvelle dépendance Python (validé)** : utilisation de `numpy`, `scipy`, `pandas` et `scikit-learn` déjà présents dans `backend/.venv`.

## 3. Découpage & Suivi des Tranches
- [x] **T1** — Moteur Dividendes, Référentiel Kings/Aristocrats & Métriques Screener (Backend)
  `[Two-Way] · [Runtime] · [~420 lines / 5 files] · [Seams checked: Yes]`
- [x] **T2** — Endpoints Couverture & Hydratation 1-Clic Univers Dividendes (Backend)
  `[Two-Way] · [Runtime] · [~160 lines / 3 files] · [Seams checked: Yes]`
- [x] **T3** — Types API, Formatage Badges & Groupe « Dividendes » dans le Screener (Frontend)
  `[Two-Way] · [Static] · [~220 lines / 4 files] · [Seams checked: Yes]`
- [x] **T4** — Hub Dédié « Dividendes & Rendement » dans le Studio Finances (Frontend)
  `[Two-Way] · [Runtime] · [~460 lines / 4 files] · [Seams checked: Yes]`
- [x] **T5** — Stockage Multi-Poches, Valorisation, Évolution, Dividendes & Ratios/PER (Backend)
  `[One-Way] · [Runtime] · [~490 lines / 4 files] · [Seams checked: Yes]`
- [x] **T6** — Moteur Mathématique d'Optimisation de Portefeuille : 6 Méthodes (Backend)
  `[Two-Way] · [Runtime] · [~480 lines / 3 files] · [Seams checked: Yes]`
- [x] **T7** — UI Onglet Portefeuille : Poches, Positions (Nom/ISIN), Évolution, Dividendes & Valorisation/PER (Frontend)
  `[Two-Way] · [Runtime] · [~480 lines / 5 files] · [Seams checked: Yes]`
- [x] **T8** — UI Optimiseur de Portefeuille : Frontière Efficiente, Black-Litterman, Heatmap HRP & Rééquilibrage (Frontend)
  `[Two-Way] · [Runtime] · [~460 lines / 3 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Backend (`T1`, `T2`, `T5`, `T6`)** :
  - Fichiers créés : `backend/app/finance_dividend_intel.py`, `backend/app/finance_portfolio.py`, `backend/app/finance_portfolio_optimizer.py`, `backend/app/routers/finance_portfolio.py`, `backend/tests/test_finance_dividend_intel.py`, `backend/tests/test_finance_portfolio.py`, `backend/tests/test_finance_portfolio_optimizer.py`.
  - Fichiers modifiés : `backend/app/finance_screener_metrics.py`, `backend/app/finance_screener.py`, `backend/app/finance_screener_presets.py`, `backend/app/finance_dividends.py`, `backend/app/finance_warehouse.py`, `backend/app/routers/finance.py`, `backend/app/main.py`, `backend/tests/test_finance_screener_presets.py`.
  - `backend/.venv/bin/python -m pytest -o pythonpath=backend -k "finance" backend/tests -q -p no:logging` → **PASS (`217 passed, 0 failed`)**.
- **Frontend (`T3`, `T4`, `T7`, `T8`)** :
  - Fichiers créés : `frontend/components/finance-dividends-panel.tsx`, `frontend/components/finance-dividends-panel.module.css`, `frontend/lib/finance-portfolio-api.ts`, `frontend/components/finance-portfolio-panel.tsx`, `frontend/components/finance-portfolio-panel.module.css`, `frontend/components/finance-portfolio-optimizer.tsx`, `frontend/components/finance-portfolio-optimizer.module.css`, `frontend/tests/finance-dividend-columns.test.mjs`, `frontend/tests/finance-portfolio-helpers.test.mjs`.
  - Fichiers modifiés : `frontend/lib/finance-api.ts`, `frontend/lib/api.ts`, `frontend/lib/finance-screener-columns.ts`, `frontend/components/finance-screener-panel.tsx`, `frontend/components/finance-modal.tsx`, `frontend/app/globals.css`.
  - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs ... --max-warnings 0` → **PASS (`0 error, 0 warning`)**.
  - `npm --prefix frontend test` → **PASS (`134 passed, 0 failed`)**.
  - `npm --prefix frontend run typecheck` → **PASS (`0 error`)**.
  - `npm --prefix frontend run build` → **PASS**.

## 5. Prochaine Tranche
- Aucune — plan `TERMINÉ`.
