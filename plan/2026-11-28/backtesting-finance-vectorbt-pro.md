# Plan — Studio de Backtesting Finance propulsé par VectorBT PRO (`2026.10.5`)

- **Créé le** : 2026-11-28
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Intégrer dans le mode **Marchés Financiers** un studio complet de **Backtesting** propulsé par **VectorBT PRO (`2026.10.5`)** permettant de tester, optimiser (Sweep 2D) et sauvegarder des stratégies **Techniques** (indicateurs natifs, `IsoPressure`, `Weinstein`, `Minervini`, formules AST `FinanceCustomIndicator`), **Fondamentales Point-in-Time** (états financiers datés par `filing_date` / `reportDate` sans *look-ahead bias*, import 1-clic des Presets & `FinanceSavedScreener`) et **Mix Hybrides** (sélection fondamentale `Top N` rebalancée + timing/stops techniques + filtre de régime de marché), exposées dans un nouvel **Onglet `7 · Backtest`** et via l'outil Tchat IA `finance_run_backtest`.

## 2. Décisions Validées (One-Way Doors)
1. **Moteur principal `VectorBT PRO 2026.10.5` + Packaging hors-ligne sans secret (`ADR-0012`)** : génération d'un wheel propre `backend/vendor/wheels/vectorbtpro-2026.10.5-py3-none-any.whl` (ignoré par Git, purgé de `direct_url.json`), dépendances publiques verrouillées par hash dans `requirements.lock.txt`, isolation `VBT_DOTENV_PATH=/dev/null`, et repli vectorisé autonome `numpy`/`pandas` si le wheel privé est absent en CI.
2. **Double base (`ADR-0001` & `ADR-0011`)** : table ORM `FinanceBacktestStrategy` (`0039_add_finance_backtest_strategies`, scopée `user_id`) répliquée vers `finance_user_backtest_strategies` + historique analytique `finance_backtest_runs` dans `finance_warehouse.db`.
3. **Périmètre complet V1** : 3 modes (`technical`, `fundamental`, `hybrid`), Grille 2D (`Sweep`), passerelle Screener et outil Tchat `finance_run_backtest`.

## 3. Découpage & Suivi des Tranches
- [x] **T1a — Packaging Wheel `vectorbtpro 2026.10.5`, Dépendances Lockées, `ADR-0012` & Schéma DB (`0039` + Warehouse PIT)**
  `[One-Way] · [Runtime] · [~320 lines / 6 files] · [Seams checked: Yes]`
- [x] **T1b — Matrices Point-in-Time (Cours Total Return, Fondamentaux `filing_date`, Indicateurs Tech & AST Custom)**
  `[Two-Way] · [Runtime] · [~450 lines / 2 files] · [Seams checked: Yes]`
- [x] **T2 — Compilateur 3 Modes (Tech / Fondamental / Mix), Exécuteur `VectorBTProBackend` + Sweep 2D & Tests Anti-Look-Ahead**
  `[Two-Way] · [Runtime] · [~480 lines / 3 files] · [Seams checked: Yes]`
- [x] **T3 — Routes `/api/finance/backtest/*`, CRUD Stratégies Persos & Outil Tchat `finance_run_backtest`**
  `[Two-Way] · [Runtime] · [~430 lines / 5 files] · [Seams checked: Yes]`
- [x] **T4a — Client TypeScript & Constructeur UI `FinanceBacktestBuilder` (3 Modes, Import Screener, Sweep 2D)**
  `[Two-Way] · [Runtime] · [~460 lines / 3 files] · [Seams checked: N/A]`
- [x] **T4b — Résultats `FinanceBacktestResults` (Graphiques Équité/Drawdown, Heatmap Mensuelle/Sweep, Trades), Onglet `7 · Backtest` & Passerelle Screener**
  `[Two-Way] · [Runtime] · [~480 lines / 5 files] · [Seams checked: N/A]`

## 4. Journal de Preuves
- **Packaging & Lockfile** :
  - `backend/.venv/bin/python scripts/package_vbtpro_wheel.py` -> `OK: vectorbtpro-2026.10.5-py3-none-any.whl (2053 KiB)` (ignoré par `.gitignore`, zéro `direct_url.json`).
  - `uv pip compile --python 3.12 --generate-hashes backend/requirements.txt -o backend/requirements.lock.txt` -> `Resolved 74 packages`.
- **Tests Backend (`pytest`)** :
  - `backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_finance_backtest_pit.py backend/tests/test_finance_backtest_engine.py backend/tests/test_finance_backtest_api.py -q` -> **PASS (`8 passed, 0 failed`)**.
  - Suite complète hors-ligne (`HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9`) -> **PASS (`756 passed, 0 failed`)**.
- **Vérifications Frontend** :
  - `npm --prefix frontend run typecheck` -> **PASS (`0 error`)**.
  - `eslint --max-warnings 0` sur tous les fichiers Backtest & Screener modifiés -> **PASS (`0 error, 0 warning`)**.
  - `npm --prefix frontend test` -> **PASS (`77 passed, 0 failed`)**.
  - `npm --prefix frontend run build` -> **PASS (`next build` Turbopack OK)**.

## 5. Prochaine Tranche
Aucune — plan intégralement exécuté et vérifié (`TERMINÉ`).
