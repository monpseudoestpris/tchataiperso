# Plan — Ajout des 4 Indicateurs Techniques Pro (Pine Script v5)

Créé le : 2026-12-01 · Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
Ajouter dans la partie Finances (graphique TradingView / Lightweight Charts v5) les 4 indicateurs techniques fournis dans l'exemple Python (fidèles à Pine Script v5) :
1. **Laguerre RSI** (`laguerre_rsi` — John Ehlers / Kıvanç Özbilgiç) : oscillateur 0–100 + signaux achat/vente.
2. **SuperTrend+** (`supertrend_plus` — SuperTrend ATR + filtres EMA/Volume + niveaux dynamiques SL/TP1/TP2) : superposition graphique avec ligne colorée, EMA de tendance, marqueurs de signaux et niveaux SL/TP1/TP2.
3. **Waddah Attar Explosion** (`wae` — WAE v2 avec DeadZone ATR) : oscillateur avec histogramme de tendance, ligne d'explosion Bollinger et zone morte ATR.
4. **Squeeze Momentum LB** (`sqzmom_lb` — LazyBear / SQZMOM_LB) : oscillateur histogramme 4 couleurs + points de compression sur la ligne zéro (`strictLazybear` activable).

## 2. Décisions Validées (One-Way Doors)
- Aucun One-Way Door : ajout purement rétrocompatible de 4 nouvelles clés dans `IndicatorKey` (`supertrend_plus`, `laguerre_rsi`, `wae`, `sqzmom_lb`) sans modifier ni supprimer `supertrend` ni `ttm_squeeze`.
- Architecture Sprout : moteur mathématique isolé dans `frontend/lib/indicators-pro.ts` et rendu Lightweight Charts isolé dans `frontend/lib/finance-tv-pro-series.ts` afin de ne pas alourdir `finance-tv-chart.tsx`.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Moteur mathématique & tests de parité Pine Script v5**
  `[Two-Way] · [Runtime] · [~420 lines / 2 files] · [Seams checked: Yes]`
- [x] **T2 — Paramètres, aide pédagogique, rendu graphique & intégration toolbar**
  `[Two-Way] · [Runtime] · [~410 lines / 5 files] · [Seams checked: Yes]`
- [x] **T3 — Vérification adversariale & mise à jour HANDOFF.md**
  `[Two-Way] · [Static] · [~30 lines / 2 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- Fichiers créés :
  - `frontend/lib/indicators-pro.ts`
  - `frontend/lib/finance-tv-pro-series.ts`
  - `frontend/tests/indicators-pro.test.mjs`
- Fichiers modifiés :
  - `frontend/lib/indicator-params.ts`
  - `frontend/lib/chart-zone-fills.ts`
  - `frontend/lib/finance-technical-indicators-help.ts`
  - `frontend/components/finance-tv-chart.tsx`
- Commandes exécutées :
  - `npm --prefix frontend test` → **PASS** (`96 passed, 0 failed`)
  - `npm --prefix frontend run typecheck` → **PASS** (`0 error`)
  - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/lib/indicators-pro.ts frontend/lib/finance-tv-pro-series.ts frontend/lib/indicator-params.ts frontend/lib/chart-zone-fills.ts frontend/lib/finance-technical-indicators-help.ts frontend/components/finance-tv-chart.tsx --max-warnings 0` → **PASS** (`0 error, 0 warning`)
  - `npm --prefix frontend run build` → **PASS** (`✓ Compiled successfully in 16.9s`)

## 5. Prochaine Tranche
Terminé.
