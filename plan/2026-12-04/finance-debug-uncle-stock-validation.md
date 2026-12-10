# Plan — Validation ligne à ligne Uncle Stock & Export dans Debug Finances

- **Créé le** : 2026-12-04
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Dans l'onglet **Debug** du module Finances (`FinanceDebugPanel`), ajouter dans **chaque case** de valeur (`Actuel / Scr.` et chaque année historique `2021..2025`) un champ de saisie permettant d'entrer la valeur récupérée sur **Uncle Stock** pour valider ligne à ligne toutes les métriques, avec :
1. **Comparaison automatique** (écart en %, statut `match | close | mismatch | missing_ours | unverified`) et indicateur visuel dans chaque case + filtre `Saisies US` / `Écarts US`.
2. **Sauvegarde persistante** en base SQLite (`finance_warehouse.db`), isolée par `(user_id, symbol, metric_id, period_key)`, avec auto-save débouncé (450 ms) + sauvegarde immédiate au `onBlur`/`Enter` et indicateur d'état.
3. **Export complet** (téléchargement `.json` et `.csv` + enrichissement `Copier MD` / `Copier JSON`) incluant toutes les valeurs calculées, formules/substitutions, valeurs Uncle Stock saisies et écarts pour vérification et débogage ultérieurs.

## 2. Décisions Validées (One-Way Doors)
- **Table SQLite WAL additive** `finance_debug_uncle_stock_checks` dans `backend/app/finance_warehouse.py` (zéro migration Alembic destructive, `CREATE TABLE IF NOT EXISTS`, clé unique `(user_id, symbol, metric_id, period_key)`).
- **Module Sprout backend** `backend/app/finance_debug_uncle_stock.py` + routes `/api/finance/debug/uncle-stock` (`GET`, `PUT`, `DELETE`) sous `Depends(current_user)` (aligné sur `GET /api/finance/debug/fundamentals`).
- **Module Sprout frontend** `frontend/lib/finance-debug-validation.ts` pour le parsing FR/US (`%`, `k`, `M`, `Md`/`B`), la comparaison normalisée par unité (`pct`, `pct_ratio`, `millions_eur`, `bool`, etc.) et la génération des exports JSON/CSV.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Persistance Backend SQLite WAL & Endpoints `/api/finance/debug/uncle-stock`**
  `[Two-Way] · [Runtime] · [~220 lines / 4 files] · [Seams checked: Yes]`
- [x] **T2 — Client API, Moteur de Comparaison/Export & UI Inline dans `FinanceDebugPanel`**
  `[Two-Way] · [Runtime] · [~420 lines / 5 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers créés / modifiés** :
  - `backend/app/finance_warehouse.py` (`finance_debug_uncle_stock_checks` + index `idx_fin_dbg_us_user_sym`)
  - `backend/app/finance_debug_uncle_stock.py` (nouveau module Sprout)
  - `backend/app/routers/finance.py` (`GET/PUT/DELETE /api/finance/debug/uncle-stock`)
  - `backend/tests/test_finance_debug.py` (`test_debug_uncle_stock_checks_persistence_and_isolation`)
  - `frontend/lib/finance-debug-api.ts` (types & clients `/finance/debug/uncle-stock` + Markdown enrichi)
  - `frontend/lib/finance-debug-validation.ts` (nouveau module Sprout : parsing FR/US, comparaison par unité, exports CSV/JSON)
  - `frontend/components/finance-debug-panel.tsx` & `frontend/components/finance-debug-panel.module.css` (`UncleStockCellInput` dans chaque case Actuel & 5 ans, KPIs/filtres US, auto-save + boutons `Export CSV` / `Export JSON`)
  - `frontend/tests/finance-debug-panel.test.mjs`
- **Commandes vérifiées** :
  - `backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_finance_debug.py -q -p no:logging` → **PASS (`9 passed, 0 failed`)**
  - `npm --prefix frontend test` → **PASS (`175 passed, 0 failed`)**
  - `npm --prefix frontend run typecheck` → **PASS (`0 error`)**
  - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/lib/finance-debug-api.ts frontend/lib/finance-debug-validation.ts frontend/components/finance-debug-panel.tsx --max-warnings 0` → **PASS (`0 error, 0 warning`)**
  - `npm --prefix frontend run build` → **PASS (`Compiled successfully`)**
  - `backend/.venv/bin/python -m pytest -o pythonpath=backend -k "finance" backend/tests -q -p no:logging` → **PASS (`254 passed, 0 failed`)**

## 5. Prochaine Tranche
Aucune — plan `TERMINÉ`.
