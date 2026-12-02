# Plan — Ajout de Auto Chart Patterns [Trendoscope®] & Candlestick Patterns dans Finances

Créé le : 2026-12-02 · Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
Ajouter dans la partie Finances (`FinanceTvChart` — Lightweight Charts v5) les deux nouveaux indicateurs superposés demandés, tout en vérifiant et exploitant les librairies existantes pour la détection des bougies :
1. **Audit librairies bougies** : `technicalindicators@^3.1.0` est **déjà installée** dans `frontend/package.json` et embarque 30+ détecteurs de chandeliers japonais (`threewhitesoldiers`, `threeblackcrows`, `darkcloudcover`, `abandonedbaby`, `dragonflydoji`, `gravestonedoji`, `bullishmarubozu`, `bearishmarubozu`, `tweezertop`, `tweezerbottom`, etc.). Plutôt que d'ajouter une dépendance npm externe superflue, nous combinons :
   - les **15 formules exactes Pine Script v6 de `repo32`** (*Doji, Bullish/Bearish Harami, Bullish/Bearish Engulfing, Piercing Line, Bullish Belt, Bullish/Bearish Kicker, Hanging Man, Morning/Evening Star, Shooting Star, Hammer, Inverted Hammer*),
   - et les **figures complémentaires de `technicalindicators`** via un adaptateur typé sans `console.warn` ni perte de l'indice `0`, avec choix de source (`Hybrid`, `Pine (repo32)`, `Library (TI)`) et de langue des étiquettes (`FR` / `EN`).
2. **Auto Chart Patterns [Trendoscope®] (`acp_trendoscope`)** :
   - Moteur **ZigZag multi-échelles** (`Zigzag 1..4` : longueurs `8/13/21/34`, profondeurs `55/34/21/13` + élévation récursive `elevateZigzagLevel()`), sans *look-ahead* par défaut (`repaint: false`).
   - Scanner géométrique sur `5` ou `6` pivots consécutifs validant le ratio temporel Fibonacci (`checkBarRatio`, `barRatioLimit = 0.382`), l'erreur d'ajustement des droites (`errorThreshold = 20 %`), le confinement des bougies intermédiaires, le non-chevauchement (`avoidOverlap`) et la classification dans les **13 figures Trendoscope** (*Canaux Ascendant / Descendant / Horizontal*, *Biseaux Ascendants / Descendants Contractants & Élargis*, *Triangles Symétrique / Élargi / Ascendants / Descendants*).

## 2. Décisions Validées (One-Way Doors)
- **Zéro nouvelle dépendance npm** : réutilisation directe de `technicalindicators@^3.1.0` déjà présente dans `frontend/package.json`.
- **Architecture Sprout** :
  - `frontend/lib/indicators-candlesticks.ts` : moteur hybride `repo32` Pine v6 + `technicalindicators`.
  - `frontend/lib/indicators-chart-patterns.ts` : moteur ZigZag multi-niveaux + 13 figures géométriques Trendoscope.
  - `frontend/lib/finance-tv-patterns-series.ts` : primitives Canvas Lightweight Charts v5 (`AcpCanvasPrimitive` & `CandlestickPatternsPrimitive`) supportant polygones colorés, droites de tendance, tracé ZigZag, flèches/croix/losanges et étiquettes multi-lignes adaptées aux thèmes clair et sombre.

## 3. Découpage & Suivi des Tranches
- [x] **T1a — Moteur Sprout `indicators-candlesticks.ts` (Pine v6 `repo32` + `technicalindicators`) & tests `indicators-candlesticks.test.mjs`**
  `[Two-Way] · [Runtime] · [~360 lines / 2 files] · [Seams checked: Yes]`
- [x] **T1b — Moteur Sprout `indicators-chart-patterns.ts` (`Auto Chart Patterns [Trendoscope®]`) & tests `indicators-chart-patterns.test.mjs`**
  `[Two-Way] · [Runtime] · [~450 lines / 2 files] · [Seams checked: Yes]`
- [x] **T2 — Primitives Canvas (`finance-tv-patterns-series.ts`), paramètres, picker, fiches d'aide & câblage `finance-tv-chart.tsx`**
  `[Two-Way] · [Runtime] · [~460 lines / 6 files] · [Seams checked: Yes]`
- [x] **T3 — Vérification adversariale (`typecheck`, `eslint`, `test`, `build`) & mise à jour finale `HANDOFF.md`**
  `[Two-Way] · [Static] · [~35 lines / 3 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers créés** :
  - `frontend/lib/indicators-candlesticks.ts`
  - `frontend/lib/indicators-chart-patterns.ts`
  - `frontend/lib/finance-tv-patterns-series.ts`
  - `frontend/tests/indicators-candlesticks.test.mjs`
  - `frontend/tests/indicators-chart-patterns.test.mjs`
- **Fichiers modifiés** :
  - `frontend/lib/indicator-params.ts`
  - `frontend/lib/chart-zone-fills.ts`
  - `frontend/components/finance-indicator-picker.tsx`
  - `frontend/components/finance-tv-chart.tsx`
  - `frontend/lib/finance-technical-indicators-help.ts`
- **Commandes exécutées** :
  - `npm --prefix frontend run typecheck` → **PASS** (`0 error`)
  - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/lib/indicators-candlesticks.ts frontend/lib/indicators-chart-patterns.ts frontend/lib/finance-tv-patterns-series.ts frontend/lib/indicator-params.ts frontend/lib/chart-zone-fills.ts frontend/lib/finance-technical-indicators-help.ts frontend/components/finance-indicator-picker.tsx frontend/components/finance-tv-chart.tsx --max-warnings 0` → **PASS** (`0 error, 0 warning`)
  - `node --test frontend/tests/indicators-candlesticks.test.mjs frontend/tests/indicators-chart-patterns.test.mjs` → **PASS** (`6/6` ; suite globale `125` tests)
  - `npm --prefix frontend run build` → **PASS** (`✓ Compiled successfully in 18.9s`)

## 5. Prochaine Tranche
Terminé.
