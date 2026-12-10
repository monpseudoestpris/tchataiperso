# Plan — Valorisations Intrinsèques, Scores & Formules Hybrides dans le Backtest

Créé le : 2026-12-10 · Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
Exposer en Point-in-Time dans le Backtest (`VectorBT`) :
- 14 facteurs de valorisation intrinsèque & marge de sécurité (VI Uncle Stock, Indépendante, Buffett, Lynch, Graham, DCF FCF, EPV + décotes journalières `mos_*_pct` + `price_to_iv_unclestock`),
- 15 scores Uncle Stock & Santé (`us_uncle_stock_score`, `us_quality_score`, `us_financial_health_score`, `us_value_score`, `us_predictability_score`, `us_ohlson_o_score`, `us_beneish_m_score`, `us_montier_c_score`, `us_mohanram_g_score`, `fs_score_10`, `ih_score`, `us_levermann_score`, `us_greenblatt_score`, `us_slater_score`, `us_trap_score`),
- Et injecter tous les facteurs fondamentaux PIT dans l'évaluateur AST (`finance_backtest_ast.py`) pour permettre des formules hybrides technique + fondamental.

## 2. Décisions Validées (One-Way Doors)
- Zéro look-ahead bias : alignement `merge_asof(..., direction="backward")` sur `effective_date = filing_date ?? (period_date + annual_lag_days)`.
- Rétrocompatibilité totale : paramètre optionnel `annual_computed_by_symbol=None` sur `populate_pit_fundamentals`.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Lecture bulk SQLite & facteurs PIT valorisations/scores dans `finance_backtest_factors.py` et `finance_backtest_engine.py`**
  `[Two-Way] · [Runtime] · [~240 lines / 3 files] · [Seams checked: Yes]`
- [x] **T2 — Formules AST hybrides (`finance_backtest_ast.py`) + tests complets (`test_finance_backtest_pit.py`)**
  `[Two-Way] · [Runtime] · [~180 lines / 4 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers modifiés** : `backend/app/finance_annual_store.py`, `backend/app/finance_backtest_factors.py`, `backend/app/finance_backtest_ast.py`, `backend/app/finance_backtest_engine.py`, `backend/app/finance_backtest_strategy.py`, `backend/tests/test_finance_backtest_pit.py`.
- **Commandes exécutées** :
  - `cd backend && PYTHONPATH=. .venv/bin/pytest tests/test_finance_backtest_pit.py tests/test_finance_backtest_engine.py tests/test_finance_backtest_api.py tests/test_finance_annual_history_route.py` → **15 passed**.
  - `cd frontend && npx tsc --noEmit` → **0 erreur**.

## 5. Prochaine Tranche
Terminé.
