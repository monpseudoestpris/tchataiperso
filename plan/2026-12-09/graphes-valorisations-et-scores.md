# Plan — Valorisations Intrinsèques & Scores Historiques sur les Graphiques

Créé le : 2026-12-09 · Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
Permettre de tracer année par année sur les graphiques `FinanceTvChart` :
- 15 modèles de valorisation intrinsèque (VI Moyenne, Buffett, Lynch, Lynch Ajusté, Graham Formula, Graham Number, DCF FCF, DCF OE, EPV, Residual Income, Value Driver, 7,5× EBITDA, Hold 5Y…) superposés par défaut sur l'axe droit du cours + mode `Décote %` (marge de sécurité) + affichage décote/surcote au crosshair.
- 17 scores historiques (Piotroski F /9, FS-Score /10, Mohanram G /8, Altman Z, Ohlson O %, Beneish M, Montier C /6, Dechow F, Value Trap, Uncle Stock /100, Quality /100, Financial Health /100, Value /100, Predictability %, IH Score, Levermann, Greenblatt, Slater) en panneau dédié avec seuils métier automatiques.

## 2. Décisions Validées (One-Way Doors)
- Endpoint backend léger `GET /api/finance/annual-history` (auth `current_user`, lecture SQLite `finance_annual_computed` < 5 ms, calcul lazy si absent, 0 crédit API).
- Valorisations intrinsèques superposées par défaut sur la courbe de prix avec le même axe que les chandeliers (`priceScaleId: "right"`), basculables en panneau dédié ou en mode `Décote %`.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Endpoint backend `GET /api/finance/annual-history`, client TS et tests backend**
  `[Two-Way] · [Runtime] · [~120 lines / 3 files] · [Seams checked: Yes]`
- [x] **T2 — Moteur `chart-fundamentals.ts`, rendu `finance-tv-fundamental-series.ts` et tests unitaires**
  `[Two-Way] · [Runtime] · [~320 lines / 3 files] · [Seams checked: Yes]`
- [x] **T3 — Intégration `FinanceFundamentalPicker`, `FinanceTvChart`, `FinanceModal` & vérification**
  `[Two-Way] · [Runtime] · [~160 lines / 4 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Backend** : `backend/app/routers/finance.py` (`GET /api/finance/annual-history`), `backend/tests/test_finance_annual_history_route.py`.
- **Frontend** : `frontend/lib/api.ts`, `frontend/lib/chart-fundamentals.ts`, `frontend/lib/finance-tv-fundamental-series.ts`, `frontend/components/finance-fundamental-picker.tsx`, `frontend/components/finance-tv-chart.tsx`, `frontend/components/finance-modal.tsx`, `frontend/tests/chart-fundamentals.test.mjs`, `frontend/tests/finance-fundamental-chart-wiring.test.mjs`.
- **Commandes exécutées** :
  - `cd backend && PYTHONPATH=. .venv/bin/pytest tests/test_finance_annual_history_route.py tests/test_finance_intrinsic.py tests/test_finance_scores.py` → **15 passed**.
  - `cd frontend && node --test tests/chart-fundamentals.test.mjs tests/finance-fundamental-chart-wiring.test.mjs tests/finance-indicator-picker.test.mjs tests/indicators-*.test.mjs` → **42/42 pass**.
  - `cd frontend && npx tsc --noEmit` → **0 erreur**.
  - `cd frontend && npx eslint lib/api.ts lib/chart-fundamentals.ts lib/finance-tv-fundamental-series.ts components/finance-fundamental-picker.tsx components/finance-tv-chart.tsx components/finance-modal.tsx` → **0 erreur**.

## 5. Prochaine Tranche
Terminé.
