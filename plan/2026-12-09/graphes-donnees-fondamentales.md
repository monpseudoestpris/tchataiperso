# Plan — Données Fondamentales & Évolutions sur les Graphiques

Créé le : 2026-12-09 · Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
Permettre d'afficher sur les graphiques boursiers (`FinanceTvChart`) les données fondamentales historiques (Compte de résultat, Cash-flow, Bilan, Marges/Ratios en Annuel/Trimestriel/TTM, Valorisation dynamique P/E·P/S·P/FCF·FCF Yield, Surprises BPA) ainsi que leurs évolutions (`Valeur`, `% YoY`, `Combiné`, `CAGR`), en panneau dédié ou superposées sur le prix (axe gauche), avec bandeau au survol et persistance par onglet.

## 2. Décisions Validées (One-Way Doors)
- Aucun One-Way Door backend (réutilisation intégrale de `GET /api/finance/statements` en cache SQLite).
- Placement : panneaux dédiés sous le cours + option de superposition sur le prix (axe gauche).
- Modes par métrique : `Valeur` | `% YoY` | `Combiné` (barres valeur + courbe `% YoY` sur axe gauche) + bandeau au survol.
- Familles incluses : Compte de résultat, Flux de trésorerie, Bilan, Marges & Ratios, Valorisation dynamique (`P/E`, `P/S`, `P/FCF`, `FCF Yield`), Surprises de résultats BPA.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Moteur pur `chart-fundamentals.ts` & tests unitaires**
  `[Two-Way] · [Runtime] · [~450 lines / 2 files] · [Seams checked: Yes]`
- [x] **T2 — Rendu Lightweight Charts v5 & composant `FinanceFundamentalPicker`**
  `[Two-Way] · [Runtime] · [~450 lines / 3 files] · [Seams checked: Yes]`
- [x] **T3 — Intégration `FinanceTvChart` & `FinanceModal` + tests d'intégration & vérif**
  `[Two-Way] · [Runtime] · [~220 lines / 3 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers créés** : `frontend/lib/chart-fundamentals.ts`, `frontend/lib/finance-tv-fundamental-series.ts`, `frontend/components/finance-fundamental-picker.tsx`, `frontend/components/finance-fundamental-picker.module.css`, `frontend/tests/chart-fundamentals.test.mjs`, `frontend/tests/finance-fundamental-chart-wiring.test.mjs`.
- **Fichiers modifiés** : `frontend/components/finance-tv-chart.tsx`, `frontend/components/finance-modal.tsx`.
- **Commandes exécutées** :
  - `cd frontend && node --test tests/chart-fundamentals.test.mjs tests/finance-fundamental-chart-wiring.test.mjs tests/finance-indicator-picker.test.mjs tests/indicators-*.test.mjs` → **41/41 pass (0 fail)**.
  - `cd frontend && npx tsc --noEmit` → **0 erreur**.
  - `cd frontend && npx eslint lib/chart-fundamentals.ts lib/finance-tv-fundamental-series.ts components/finance-fundamental-picker.tsx components/finance-tv-chart.tsx components/finance-modal.tsx` → **0 erreur** (0 warning sur nos fichiers).

## 5. Prochaine Tranche
Terminé.
