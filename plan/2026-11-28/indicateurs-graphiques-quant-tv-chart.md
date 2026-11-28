# Intégration des Indicateurs Graphiques Quantitatifs & Phases de Weinstein sur `FinanceTvChart`

- **Créé le** : 2026-11-28
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Afficher directement comme **indicateurs natifs activables et paramétrables** sur le graphique boursier TradingView (`FinanceTvChart`, vue normale et plein écran, 100 % calculés en local sans appel API) les algorithmes intégrés au Screener :
1. **Barre « Tendance & prix »** : `Weinstein (30S)` (MM 30 semaines interpolée colorée par phase 1 à 4 + marqueurs `P1 / P2 ▲ / P3 / P4 ▼` + zone fill), `Minervini (150)` (SMA 150 colorée selon les 7 critères de structure SEPA) et `Pivots & VCP` (marqueurs sur bougies `PP`, `EP`, `VCP`, `NR7` activables séparément).
2. **Barre « Oscillateurs »** : `TTM Squeeze (20)` (histogramme de momentum linéaire 4 nuances + points sur la ligne `0` Bollinger dans Keltner), `Mansfield RS (52S)`, `ATR 5/60`, `Frog ID (126)` et `Amihud (21)`.

## 2. Décisions d'Architecture (Two-Way Doors)
- **Architecture Sprout stricte** : calculs isolés dans `frontend/lib/indicators-quant.ts` et rendu Lightweight Charts v5 isolé dans `frontend/lib/finance-tv-quant-series.ts`.
- **Fusion unique des marqueurs (`createSeriesMarkers`)** : fusion chronologique propre des marqueurs externes et des marqueurs natifs (`weinstein`, `pivots`).

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Moteur TypeScript Sprout (`indicators-quant.ts`) & Paramètres (`indicator-params.ts`)**
  `[Two-Way] · [Runtime] · [~360 lines / 3 files] · [Seams checked: Yes]`
- [x] **T2 — Rendu Graphique Sprout (`finance-tv-quant-series.ts`), Câblage `FinanceTvChart`, Tests & Doc**
  `[Two-Way] · [Runtime] · [~240 lines / 5 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers créés / modifiés** : `frontend/lib/indicators-quant.ts`, `frontend/lib/finance-tv-quant-series.ts`, `frontend/lib/indicator-params.ts`, `frontend/lib/chart-zone-fills.ts`, `frontend/components/finance-tv-chart.tsx`, `frontend/tests/indicators-quant.test.mjs`, `GLOSSARY.md`, `HANDOFF.md`.
- **Commandes exécutées & résultats** :
  - `npm --prefix frontend run typecheck` -> **PASS (`0 error`)**.
  - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/lib/indicators-quant.ts frontend/lib/finance-tv-quant-series.ts frontend/lib/indicator-params.ts frontend/lib/chart-zone-fills.ts frontend/components/finance-tv-chart.tsx --max-warnings 0` -> **PASS (`0 error, 0 warning`)**.
  - `npm --prefix frontend test` -> **PASS (`72 passed, 0 failed`)**.
  - `npm --prefix frontend run build` -> **PASS (`next build` Turbopack OK)**.

## 5. Prochaine Tranche
Aucune — plan terminé.
