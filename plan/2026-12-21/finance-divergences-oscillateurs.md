# Plan — Calcul & Détection des Divergences Multi-Oscillateurs (Graphique, Screener/Watchlists & Backtesting)

- **Créé le** : 2026-12-21
- **Statut** : TERMINÉ

## Demande & Objectif Vérifiable
Ajouter sur les indicateurs financiers le calcul des divergences **positives (haussières)** et **négatives (baissières)** — régulières par défaut + cachées en option — sur le RSI et l'ensemble des oscillateurs du module Finance :
1. **Graphique interactif (`FinanceTvChart`)** : scanner multi-oscillateurs en confluence sur les chandeliers + tracé synchronisé des segments divergents directement sur chaque sous-panneau d'oscillateur ouvert (`RSI`, `MACD`, `Stoch`, `CCI`, `Williams %R`, `MFI` nouvellement exposé, `ROC`, `OBV`, `IsoPressure`, `Laguerre RSI`, `REX`, `Squeeze Mom.` et oscillateurs personnalisés) + bandeau de diagnostic live.
2. **Screener Multi-Marchés & Watchlists (`day / week / month / quarter`)** : colonnes pré-calculées dans `finance_screener_technicals` (`mfi_14`, `rsi_div`, `macd_div`, `stoch_div`, `cci_div`, `mfi_div`, `obv_div`, `isopressure_div`, `div_bull_count`, `div_bear_count`) avec migration SQLite additive idempotente et backfill local asynchrone à 0 crédit API.
3. **Studio de Backtesting Point-in-Time & Formules AST** : séries de signaux strictement causales (zéro *look-ahead*, confirmation à `p2 + pivotRight`), exposées dans `TECHNICAL_CATALOG`, la passerelle *Backtester ce filtre* et les parseurs AST Python/TypeScript (`divergence`, `bull_div`, `bear_div`, `hidden_bull_div`, `hidden_bear_div`, `mfi`).

## Décisions Validées (One-Way Doors)
- **Périmètre** : Suite complète (*Graphique + Screener/Watchlists 4 unités + Backtesting PIT & AST*).
- **Types** : Divergences régulières (`+2` positive / `-2` négative) activées par défaut + divergences cachées (`+1` positive cachée / `-1` négative cachée) activables en option.
- **Schéma SQLite (`finance_screener_technicals`)** : 10 colonnes additives (`mfi_14 REAL`, 7 signaux `*_div INTEGER`, `div_bull_count INTEGER`, `div_bear_count INTEGER`) + index `idx_fin_scr_tech_tf_div`, peuplées par backfill local non-bloquant (0 appel réseau, actif hors-ligne).
- **Causalité stricte (`ADR-0012`)** : `pivotLeft = 5`, `pivotRight = 2` par défaut ; tolérance d'alignement prix/oscillateur bornée à `<= pivotRight` et émission des séries temporelles uniquement à partir de `confirm_index = p2 + pivotRight`.

## Deltas de Spécification (`specs/04` & `specs/05`) — FUSIONNÉS
- Fusionnés dans `specs/04-finance-data-screener-dossier.md`, `specs/05-finance-portfolio-backtest-game.md` et `GLOSSARY.md`.

## Découpage & Suivi des Tranches
- [x] **T1 — Moteur Python pur de Divergences & Calcul Multi-Unités (`day/week/month/quarter`)**
  `[Two-Way] · [Runtime] · [~340 lines / 2 files] · [Seams checked: Yes]`
- [x] **T2 — Schéma SQLite Additif `finance_screener_technicals`, Screener, Backfill Local & Watchlists Backend**
  `[One-Way] · [Runtime] · [~290 lines / 4 files] · [Seams checked: Yes]`
- [x] **T3 — Studio de Backtesting Point-in-Time (`TECHNICAL_CATALOG`) & Parseur AST Python**
  `[Two-Way] · [Runtime] · [~220 lines / 3 files] · [Seams checked: Yes]`
- [x] **T4 — Moteur TypeScript pur de Divergences, Parité AST Client, Paramètres & Glossaire Pédagogique**
  `[Two-Way] · [Static] · [~420 lines / 5 files] · [Seams checked: Yes]`
- [x] **T5a — Primitives Canvas Multi-Panneaux (`FinanceTvChart`), Panneau MFI & Bandeau Live**
  `[Two-Way] · [Runtime] · [~360 lines / 5 files] · [Seams checked: Yes]`
- [x] **T5b — Colonnes & Badges UI Screener / Watchlists + Fusion Zero-Drift (`specs/`, `GLOSSARY.md`, `HANDOFF.md`)**
  `[Two-Way] · [Runtime] · [~180 lines / 2 files] · [Seams checked: Yes]`

## Journal de Preuves
- **Fichiers créés** :
  - `backend/app/finance_divergences.py`, `backend/tests/test_finance_divergences.py`, `backend/tests/test_finance_screener_divergences.py`, `backend/tests/test_finance_backtest_divergences.py`
  - `frontend/lib/indicators-divergences.ts`, `frontend/lib/finance-tv-divergence-series.ts`, `frontend/components/finance-divergence-banner.tsx`, `frontend/components/finance-divergence-banner.module.css`, `frontend/tests/indicators-divergences.test.mjs`
- **Fichiers modifiés** :
  - `backend/app/finance_technicals.py`, `backend/app/finance_warehouse.py`, `backend/app/finance_warehouse_schema.py`, `backend/app/finance_screener.py`, `backend/app/finance_watchlist_indicators.py`, `backend/app/finance_backtest_factors.py`, `backend/app/finance_backtest_strategy.py`, `backend/app/finance_backtest_ast.py`
  - `frontend/lib/indicator-params.ts`, `frontend/lib/chart-zone-fills.ts`, `frontend/lib/custom-indicators.ts`, `frontend/lib/finance-technical-indicators-help.ts`, `frontend/lib/finance-screener-columns.ts`, `frontend/lib/finance-watchlist-columns.ts`, `frontend/components/finance-indicator-picker.tsx`, `frontend/components/finance-tv-chart.tsx`
- **Commandes & Résultats exécutés** :
  - `cd backend && .venv/bin/python -m pytest tests/test_finance_screener_divergences.py tests/test_finance_screener.py tests/test_finance_user_backup.py tests/test_finance_divergences.py` → **20 passed in 13.52s** (inclut le test de régression Red→Green `test_init_warehouse_migrates_legacy_screener_technicals_before_index` validant la migration d'un `finance_warehouse.db` pré-existant sans `OperationalError: no such column: rsi_div`)
  - `cd backend && .venv/bin/python -m pytest tests/test_finance_backtest_divergences.py tests/test_audit_finance_offline_t2.py tests/test_finance_offline_guards_api.py tests/test_finance_screener_presets.py tests/test_finance_backtest_engine.py` → **22 passed**
  - `cd frontend && node --test tests/indicators-divergences.test.mjs tests/indicators-quant.test.mjs tests/indicators-pro.test.mjs tests/finance-indicator-picker.test.mjs` → **16/16 pass**
  - `cd frontend && npm run typecheck` (`tsc --noEmit`) → **0 erreur**
  - `cd frontend && npx eslint --max-warnings 0 <11 fichiers frontend modifiés/créés>` → **0 erreur / 0 warning**
  - `cd frontend && npm test` → **316/316 pass**

## Prochaine Tranche
Aucune — livraison terminée.
