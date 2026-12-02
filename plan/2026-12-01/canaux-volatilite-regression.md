# Plan — Canaux de Volatilité & Régression dans Finances

Créé le : 2026-12-01 · Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
Ajouter dans la partie Finances (graphique TradingView / Lightweight Charts v5) les 4 nouveaux canaux techniques demandés, en complément des **Bandes de Bollinger (`boll`)** déjà présentes et conservées intactes :
1. **Canaux de Keltner** (`keltner`) : EMA (ou SMA) ± multiplicateur × ATR de Wilder (`ta.rma`).
2. **Canal de Donchian** (`donchian`) : Plus Haut / Médiane / Plus Bas sur $N$ périodes avec marqueurs de cassures sans *look-ahead* (`DC↑` / `DC↓`).
3. **Standard Deviation Channel** (`std_dev_channel`) : Canal de régression linéaire OLS ± $k\sigma$ (avec bandes internes ±1σ optionnelles et corrélation $R$ de Pearson).
4. **Log Regression Channel** (`log_reg_channel`) : Canal de régression linéaire dans l'espace $\ln(\text{close})$ reprojeté via $\exp(\hat{z} \pm k\sigma_{\ln})$ pour les actifs à croissance exponentielle / long terme.

## 2. Décisions Validées (One-Way Doors)
- Aucun One-Way Door : ajout purement rétrocompatible de 4 nouvelles clés dans `IndicatorKey` (`keltner`, `donchian`, `std_dev_channel`, `log_reg_channel`) ; `boll` est conservé intact.
- Architecture Sprout : moteur mathématique isolé dans `frontend/lib/indicators-channels.ts` et rendu Lightweight Charts isolé dans `frontend/lib/finance-tv-channel-series.ts`.
- Défauts validés : `log_reg_channel` sur tout l'historique par défaut (`useFullRange: true`, `length: 252` si décoché) ; `std_dev_channel` sur `100` barres par défaut (`useFullRange: false`).

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Moteur mathématique Sprout & tests unitaires**
  `[Two-Way] · [Runtime] · [~320 lines / 2 files] · [Seams checked: Yes]`
- [x] **T2 — Paramètres, remplissages, aide pédagogique, rendu graphique & câblage toolbar**
  `[Two-Way] · [Runtime] · [~380 lines / 5 files] · [Seams checked: Yes]`
- [x] **T3 — Vérification adversariale, typecheck, lint, build & mise à jour HANDOFF.md**
  `[Two-Way] · [Static] · [~25 lines / 2 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- Fichiers créés :
  - `frontend/lib/indicators-channels.ts`
  - `frontend/lib/finance-tv-channel-series.ts`
  - `frontend/tests/indicators-channels.test.mjs`
- Fichiers modifiés :
  - `frontend/lib/indicator-params.ts`
  - `frontend/lib/chart-zone-fills.ts`
  - `frontend/lib/finance-technical-indicators-help.ts`
  - `frontend/components/finance-tv-chart.tsx`
- Commandes exécutées :
  - `npm --prefix frontend test` → **PASS** (`108 passed, 0 failed`, incluant les 5 tests de `indicators-channels.test.mjs`)
  - `npm --prefix frontend run typecheck` → **PASS** (`0 error`)
  - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/lib/indicators-channels.ts frontend/lib/finance-tv-channel-series.ts frontend/lib/indicator-params.ts frontend/lib/chart-zone-fills.ts frontend/lib/finance-technical-indicators-help.ts frontend/components/finance-tv-chart.tsx --max-warnings 0` → **PASS** (`0 error, 0 warning`)
  - `npm --prefix frontend run build` → **PASS** (`✓ Compiled successfully in 15.2s`)

## 5. Prochaine Tranche
Terminé.
