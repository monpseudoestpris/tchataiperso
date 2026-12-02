# Plan : Persistance BDD de tous les calculs annuels (`finance_annual_computed`)

- **Créé le** : 2026-12-01
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Calculer **toutes** les métriques annuelles (ratios de valorisation/marges/rentabilité/croissance/solvabilité/distribution/liquidité, scores IH/Piotroski/Altman/Z''/FS-Score, **31+ scores Uncle Stock**, et **WACC + VI moyenne + 20 méthodes de Valeur Intrinsèque**) sur **toutes les années fiscales disponibles en BDD** (10 à 20+ ans) pour tous les titres chargés, les stocker dans `finance_warehouse.db`, et les consommer directement sans recalcul inutile.

Critères de succès :
1. Table `finance_annual_computed` créée de façon idempotente dans `finance_warehouse.db` (`PRIMARY KEY (symbol, fiscal_year) WITHOUT ROWID`).
2. Module Sprout `backend/app/finance_annual_store.py` calculant et persistant les valeurs numériques seules (léger) pour toutes les années fiscales d'un titre, plus un backfill incrémental non-bloquant (0 crédit EODHD) pour tous les titres chargés (`has_fundamentals = 1`).
3. Synchronisation au fil de l'eau (Dossier / Screener rebuild / backfill async) et lecture directe depuis la BDD dans `finance_debug_metrics.py` (avec reconstruction à la volée des preuves/opérandes pour le Debug).
4. Suite `pytest` Finance verte avec tests dédiés sur SQLite isolé (`test_finance_annual_store.py`).

## 2. Décisions Validées (One-Way Doors)
- **Schéma BDD** : Table dédiée `finance_annual_computed (symbol, fiscal_year, period_date, currency, ref_price_date, ref_price, ratios_json, scores_json, intrinsic_json, schema_version, computed_at)` avec `PRIMARY KEY (symbol, fiscal_year) WITHOUT ROWID`.
- **Profondeur d'historique** : **Toutes les années fiscales disponibles en BDD** (10 à 20+ ans).
- **Granularité stockée** : **Valeurs numériques seules en BDD** (très léger) ; preuves et étapes intermédiaires reconstruites à la volée dans l'onglet Debug.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Schéma `finance_annual_computed` & Module Sprout `finance_annual_store.py`**
  `[One-Way] · [Runtime] · [~320 lines / 2 files] · [Seams checked: Yes]`
  - Table `finance_annual_computed` + index `idx_fin_ann_comp_sym_ver` dans `backend/app/finance_warehouse.py`.
  - Module Sprout `backend/app/finance_annual_store.py` : calcul pur sur toutes les années fiscales, `upsert_annual_computed_rows`, `get_annual_computed_rows`, `compute_and_store_annual_for_symbol`, `backfill_annual_computed_fast`, `ensure_annual_computed_backfill_async`.
- [x] **T2 — Intégration Dossier, Screener & Debug**
  `[Two-Way] · [Runtime] · [~45 lines / 3 files] · [Seams checked: Yes]`
  - `finance_debug_metrics.py` : lecture/persistance `finance_annual_computed` + exposition `annual_computed_years`.
  - `finance_dossier.py` : persistance automatique lors du chargement/refresh d'un dossier.
  - `finance_screener.py` : déclenchement non-bloquant `ensure_annual_computed_backfill_async` au fil de l'eau et sur `rebuild_screener_snapshots_from_warehouse`.
- [x] **T3 — Tests SQLite isolés & Vérification complète**
  `[Two-Way] · [Runtime] · [~160 lines / 1 file] · [Seams checked: Yes]`
  - `backend/tests/test_finance_annual_store.py` : création schéma, calcul 8 exercices complets, upsert idempotent, backfill batch + `force=True`.

## 4. Journal de Preuves
- `HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_finance_annual_store.py backend/tests/test_finance_debug.py backend/tests/test_finance_scores.py backend/tests/test_finance_screener.py backend/tests/test_finance_screener_quant_algos.py backend/tests/test_finance_statements.py backend/tests/test_finance_intrinsic.py -q -p no:logging` → **42 passed, 0 failed** (10.17s).

## 5. Prochaine Tranche
Aucune — plan terminé.
