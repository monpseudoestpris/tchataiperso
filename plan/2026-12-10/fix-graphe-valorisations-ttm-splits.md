# Plan — Correction des Valorisations Intrinsèques sur le Graphique (TTM, Splits/Actions Gratuites & Cache Annuel)

- **Créé le** : 2026-12-10
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Corriger les 4 anomalies identifiées sur le graphique des valorisations intrinsèques (illustré par Air Liquide `AI.PA`) :
1. **Palier courant TTM manquant** : ajouter en fin de réponse `GET /api/finance/annual-history` un point `fiscal_year = "TTM"` dès que des états trimestriels/semestriels postérieurs au dernier exercice annuel existent (ex. S1 2026 post-acquisition DIG Airgas), afin que la fin de courbe et les badges de surcote/décote coïncident avec le Dossier et le Screener (0 crédit API).
2. **Normalisation des splits / attributions gratuites non rétro-ajustés** : détecter les divisions/attributions gratuites (ex. `11:10` juin 2024 et juin 2026 sur `AI.PA`) non retraitées dans les nombres d'actions et BPA annuels historiques pour les aligner sur l'échelle des barres ajustées (`ADJ`), sans double-ajuster les titres déjà retraités par EODHD (ex. `NVDA.US` `10:1` ou `AI.PA` juin 2022) ni altérer les augmentations de capital payantes.
3. **Parité des paramètres & invalidation du cache `finance_annual_computed` (`v4`)** : passer `bars` (coupées à `ref_price_date`), `minority_interest`, `preferred_stock`, `piotroski_score`, `sector`, `industry`, `macro_context` et `country_iso3` normalisé (`resolve_country_iso3`) dans `compute_annual_computed_rows`, et recalculer automatiquement si `fundamentals_updated_at > computed_at` ou `schema_version < 4`.
4. **Cours de référence post-clôture sans *look-ahead* & bornes `MoS` graphique** : associer chaque clôture annuelle `period_date` à la 1re séance `>= period_date + 90 j` (avec repli propre sur la dernière séance disponible), afficher `TTM YYYY TQ` au survol du point `TTM` et aligner les bornes de `marginOfSafetyPct` dans `chart-fundamentals.ts` sur `[-900 %, +99.9 %]`.

## 2. Décisions Validées (One-Way Doors)
- Aucune migration DDL SQLite requise : incrément de `ANNUAL_COMPUTED_SCHEMA_VERSION` (`3 -> 4`) + point `TTM` calculé à la volée dans `GET /api/finance/annual-history` afin de préserver l'invariant `1 ligne = 1 exercice fiscal annuel` dans `finance_annual_computed` (utilisé par le moteur de backtest PIT).

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Module Sprout `finance_annual_ttm.py`, câblage `annual-history`, projection `chart-fundamentals.ts` & tests**
  `[Two-Way] · [Runtime] · [~420 lines / 5 prod files + 3 test files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers modifiés** : `specs/00-architecture.md`, `specs/04-finance-data-screener-dossier.md`, `backend/app/finance_annual_ttm.py` (Sprout), `backend/app/finance_annual_store.py`, `backend/app/finance_dossier.py`, `backend/app/routers/finance.py`, `frontend/lib/chart-fundamentals.ts`, `backend/tests/test_finance_annual_store.py`, `backend/tests/test_finance_annual_history_route.py`, `frontend/tests/chart-fundamentals.test.mjs`.
- **Commandes & résultats** :
  - `cd backend && PYTHONPATH=. .venv/bin/pytest tests/test_finance_annual_store.py tests/test_finance_annual_history_route.py tests/test_finance_intrinsic.py tests/test_finance_backtest_pit.py tests/test_finance_ratio_aberrations.py tests/test_finance_debug.py -q` → `44 passed`
  - `cd frontend && npx tsc --noEmit && npx eslint lib/chart-fundamentals.ts tests/chart-fundamentals.test.mjs && node --test tests/chart-fundamentals.test.mjs tests/finance-fundamental-chart-wiring.test.mjs` → `0 error`, `8/8 pass`
  - Rebuild Docker local `./scripts/compose.sh up -d --build clair-api clair-web` + vérification SQLite réelle sur `AI.PA` (`TTM 2026-06-30` : `iv_summary_corrected=73.94`, `iv_summary_unclestock=86.24`, `iv_dcf_fcf=44.01`, `iv_dcf_fcf_no_growth=22.47`, `iv_adjusted_lynch=84.97`, `iv_graham_number=41.33`, actions 2020–2025 normalisées à `631–634 M`) et `NVDA.US` (`24.94 Md` actions conservées sans double-ajustement).

## 5. Prochaine Tranche
Aucune (`TERMINÉ`).
