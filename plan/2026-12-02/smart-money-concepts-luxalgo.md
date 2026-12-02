# Plan — Ajout de l'indicateur Smart Money Concepts [LuxAlgo] dans Finances

Créé le : 2026-12-02 · Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
Intégrer nativement dans le graphique Finances (`FinanceTvChart` — Lightweight Charts v5) l'indicateur Pine Script v5 **Smart Money Concepts [LuxAlgo]** (`smc_luxalgo`), 100 % côté client (0 appel API / 0 crédit EODHD), avec fidélité mathématique et visuelle complète :
1. **Structure de marché Interne & Swing** : détection sans *look-ahead* des cassures `BOS` (*Break of Structure*) et `CHoCH` (*Change of Character*), lignes horizontales (pleines pour Swing, tiretées pour Interne), filtre de confluence interne optionnel, points de swing (`HH`, `HL`, `LH`, `LL`), modes `Historical` et `Present`.
2. **Order Blocks (Internes & Swing)** : extraction sur mèches filtrées haute volatilité (`ATR(200)` de Wilder ou `Cumulative Mean Range`), affichage des `N` blocs actifs jusqu'au bord droit et suppression automatique à la mitigation (`High/Low` ou `Close`).
3. **Liquidité & Déséquilibres (`EQH`/`EQL` & `Fair Value Gaps`)** : détection des doubles sommets/creux (`EQH` / `EQL` bornés par `threshold × ATR`) et des `Fair Value Gaps` haussiers/baissiers (seuil auto cumulatif, double boîte avec médiane, extension et mitigation).
4. **Zones institutionnelles & Niveaux Multi-Timeframes** : extrêmes dynamiques `Strong/Weak High & Low`, zones `Premium` / `Equilibrium` / `Discount`, niveaux précédents `PDH`/`PDL` (Jour), `PWH`/`PWL` (Semaine), `PMH`/`PML` (Mois), thèmes `Colored` / `Monochrome` et coloration optionnelle des bougies selon le biais interne.

## 2. Décisions Validées (One-Way Doors)
- **Aucun One-Way Door** : ajout rétrocompatible de la clé `"smc_luxalgo"` dans `IndicatorKey` sans modifier ni impacter les 43 indicateurs existants ni le schéma BDD.
- **Architecture Sprout en 2 modules dédiés** :
  - `frontend/lib/indicators-smc.ts` : moteur mathématique pur et déterministe fidèle au script Pine Script v5 de LuxAlgo.
  - `frontend/lib/finance-tv-smc-series.ts` : primitive Canvas `ISeriesPrimitive<Time>` haute performance (2 plans `bottom` pour les boîtes OB/FVG/Zones et `top` pour les segments et étiquettes, avec *viewport culling*) évitant toute multiplication de `LineSeries`.
- **Ergonomie progressive (`ux-ergonomist`)** : les sous-paramètres conditionnels (tailles OB, filtre/mitigation OB, seuils EQH/EQL, options FVG, sous-filtres structure) ne s'affichent dans le panneau d'engrenage que lorsque leur fonctionnalité parente est cochée.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Moteur mathématique Sprout (`indicators-smc.ts`) & tests de parité Pine Script v5 (`indicators-smc.test.mjs`)**
  `[Two-Way] · [Runtime] · [~450 lines / 2 files] · [Seams checked: Yes]`
- [x] **T2 — Primitive Canvas Lightweight Charts (`finance-tv-smc-series.ts`), paramètres, picker, fiche d'aide & intégration `finance-tv-chart.tsx`**
  `[Two-Way] · [Runtime] · [~460 lines / 6 files] · [Seams checked: Yes]`
- [x] **T3 — Vérification adversariale (`test`, `typecheck`, `eslint`, `build`) & mise à jour finale `HANDOFF.md`**
  `[Two-Way] · [Static] · [~35 lines / 3 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers créés** :
  - `frontend/lib/indicators-smc.ts`
  - `frontend/lib/finance-tv-smc-series.ts`
  - `frontend/tests/indicators-smc.test.mjs`
- **Fichiers modifiés** :
  - `frontend/lib/indicator-params.ts`
  - `frontend/lib/chart-zone-fills.ts`
  - `frontend/components/finance-indicator-picker.tsx`
  - `frontend/components/finance-tv-chart.tsx`
  - `frontend/lib/finance-technical-indicators-help.ts`
- **Commandes exécutées** :
  - `npm --prefix frontend run typecheck` → **PASS** (`0 error`)
  - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/lib/indicators-smc.ts frontend/lib/finance-tv-smc-series.ts frontend/lib/indicator-params.ts frontend/lib/chart-zone-fills.ts frontend/lib/finance-technical-indicators-help.ts frontend/components/finance-indicator-picker.tsx frontend/components/finance-tv-chart.tsx --max-warnings 0` → **PASS** (`0 error, 0 warning`)
  - `npm --prefix frontend test` → **PASS** (`118 passed, 0 failed`, dont `4/4` dans `indicators-smc.test.mjs`)
  - `npm --prefix frontend run build` → **PASS** (`✓ Compiled successfully in 21.0s`)

## 5. Prochaine Tranche
Terminé.
