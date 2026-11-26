# Plan — Liste de suivi Plein Écran & Indicateurs Personnalisables

Créé le : 2026-11-26 · Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
- **Demande utilisateur** : « dans le mode finance la liste de suivi est affichée sur le coté: faut pouvoir la voir full screen et y mettre les indicateurs qu'on veut ».
- **Objectif vérifiable** :
  1. Pouvoir basculer la liste de suivi en **plein écran** depuis la barre latérale (et quitter via bouton dédié ou touche `Échap` sans fermer la fenêtre Finance).
  2. Pouvoir choisir librement **quels indicateurs** afficher en colonnes dans la liste de suivi (catalogue complet ~60 indicateurs : Cours & Performances, Sparkline 30j, Valorisation, Qualité & Bilan, Scores & Intrinsèque, Indicateurs Techniques & IsoPressure multi-unités `Jour / Semaine / Mois / 3 Mois`, Secteur), les **réordonner**, utiliser des **préréglages rapides**, **trier** par n'importe quel indicateur actif, et conserver le choix en `localStorage`.
  3. Enrichir `GET /api/finance/watchlist` (avec paramètre optionnel `timeframe`) et `POST /api/finance/watchlist` avec les indicateurs issus de `finance_screener_snapshots` + `finance_screener_technicals` (avec repli technique à la volée depuis `finance_eod_bars` si un titre n'est pas encore indexé dans le Screener), en 100 % rétrocompatibilité.

## 2. Décisions Validées (One-Way Doors)
- **Aucune One-Way Door** : pas de migration DB (les colonnes choisies par l'utilisateur sont persistées en `localStorage` avec validation stricte, et les nouveaux champs de réponse API `indicators`, `sparkline`, `sector`, `has_fundamentals`, `timeframe` sont strictement additifs et rétrocompatibles).

## 3. Découpage & Suivi des Tranches
- `[x]` **T1 — Backend : Enrichissement indicateurs multi-unités sur la Watchlist**
  `[Two-Way] · [Runtime] · [~220 lines / 4 files] · [Seams checked: Yes]`
- `[x]` **T2 — Frontend : Catalogue d'indicateurs & Sélecteur de colonnes (Sprout)**
  `[Two-Way] · [Static/Runtime] · [~450 lines / 4 files] · [Seams checked: N/A]`
- `[x]` **T3 — Frontend : Mode Plein Écran & Tableau Watchlist Dynamique**
  `[Two-Way] · [Runtime] · [~350 lines / 4 files] · [Seams checked: N/A]`

## 4. Journal de Preuves
- **T1 (Backend)** :
  - Fichiers : `backend/app/finance_watchlist_indicators.py`, `backend/app/finance_watchlist.py`, `backend/app/routers/finance.py`, `backend/tests/test_finance_watchlist_indicators.py`.
  - Vérification : `cd backend && HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 .venv/bin/python -m pytest -q tests/test_finance_watchlist_indicators.py tests/test_finance_watchlist_reorder.py tests/test_finance.py tests/test_finance_funds.py tests/test_finance_screener.py` → **61 passed, 0 failed**.
- **T2 & T3 (Frontend)** :
  - Fichiers : `frontend/lib/finance-watchlist-columns.ts`, `frontend/components/finance-watchlist-column-picker.tsx`, `frontend/components/finance-watchlist-column-picker.module.css`, `frontend/tests/finance-watchlist-columns.test.mjs`, `frontend/lib/api.ts`, `frontend/components/finance-watchlist-table.tsx`, `frontend/components/finance-watchlist-table.module.css`, `frontend/components/finance-modal.tsx`, `frontend/app/editorial-finance.css`.
  - Vérifications :
    - `cd frontend && npm test` → **48 passed, 0 failed**.
    - `cd frontend && npm run typecheck` → **0 error**.
    - `cd frontend && npx eslint lib/finance-watchlist-columns.ts components/finance-watchlist-column-picker.tsx components/finance-watchlist-table.tsx lib/api.ts --max-warnings 0` → **0 error, 0 warning**.
    - `cd frontend && npm run build` → **Compiled successfully**.

## 5. Prochaine Tranche
- **Aucune** (plan terminé).
