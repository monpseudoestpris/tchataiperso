# Plan — Agent Conseiller Dividendes & Simulateur de Placement des Liquidités (Portefeuille)

Créé le : 2026-12-03 · Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
- Ajouter dans l'onglet **Portefeuille** un sous-espace **« Agent & Simulateur Cash »** analysant les positions actuelles et les liquidités disponibles par poche (PEA, CTO, Assurance Vie…), évaluant objectivement si les actions à dividendes candidates valent le coup au cours actuel (`bon_prix`, `prix_juste`, `trop_chere`, `piege_potentiel`), simulant l'impact Avant → Après du placement d'une fraction choisie des liquidités (dividendes annuels/mensuels, calendrier 12 mois, PER pondéré, secteurs, projection 5A/10A DRIP), et intégrant un Agent IA conversationnel capable d'injecter sa proposition dans le simulateur en 1 clic.

## 2. Décisions Validées (One-Way Doors)
- **Zéro migration SQLite** : réutilisation stricte de `finance_user_portfolios`, `finance_user_portfolio_holdings` et `finance_screener_snapshots`.
- **Sécurité d'écriture** : simulation 100 % en lecture seule par défaut ; mise à jour atomique du portefeuille uniquement sur clic explicite *« Appliquer cette simulation »*.

## 3. Découpage & Suivi des Tranches
- [x] **T1** — Moteur de Diagnostic Valorisation (« Trop chère / Bon prix ») & Simulateur Avant/Après (Backend)
  `[Two-Way] · [Runtime] · [~450 lines / 3 files] · [Seams checked: Yes]`
- [x] **T2** — Agent IA Conseiller Dividendes & Valorisation (Backend)
  `[Two-Way] · [Runtime] · [~280 lines / 3 files] · [Seams checked: Yes]`
- [x] **T3** — Types API TypeScript & Recalcul Temps Réel (Frontend)
  `[Two-Way] · [Static] · [~180 lines / 2 files] · [Seams checked: Yes]`
- [x] **T4** — Interface « Agent & Simulateur Cash » dans l'onglet Portefeuille (Frontend)
  `[Two-Way] · [Runtime] · [~480 lines / 3 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Backend (`T1`, `T2`)** :
  - Fichiers créés : `backend/app/finance_portfolio_advisor.py`, `backend/app/finance_portfolio_ai_agent.py`, `backend/tests/test_finance_portfolio_advisor.py`.
  - Fichier modifié : `backend/app/routers/finance_portfolio.py` (`/advisor/overview`, `/advisor/simulate`, `/advisor/apply`, `/advisor/ask`).
  - `backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_finance_portfolio_advisor.py backend/tests/test_finance_portfolio.py -q -p no:logging` → **PASS (`5 passed, 0 failed`)**.
- **Frontend (`T3`, `T4`)** :
  - Fichiers créés : `frontend/components/finance-portfolio-advisor.tsx`, `frontend/components/finance-portfolio-advisor.module.css`.
  - Fichiers modifiés : `frontend/lib/finance-portfolio-api.ts`, `frontend/components/finance-portfolio-panel.tsx`, `frontend/tests/finance-portfolio-helpers.test.mjs`.
  - `eslint --max-warnings 0` → **PASS (`0 error, 0 warning`)**.
  - `npm --prefix frontend test` → **PASS (`135 passed, 0 failed`)**.
  - `npm --prefix frontend run typecheck` → **PASS (`0 error`)**.

## 5. Prochaine Tranche
- Aucune — plan `TERMINÉ`.
