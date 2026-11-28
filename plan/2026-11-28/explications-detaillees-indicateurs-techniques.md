# Explications Détaillées (`?`) sur Tous les Indicateurs Techniques

- **Créé le** : 2026-11-28
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Ajouter sur **chaque indicateur technique** de l'application (les **29 indicateurs graphiques natifs** + indicateurs personnalisés de `FinanceTvChart`, ainsi que les critères/colonnes techniques du **Screener** et de la **Watchlist**) un badge d'aide **`?`** visible, accessible au survol et épinglable au clic, présentant en français une fiche pédagogique structurée :
1. **Pourquoi l'utiliser ?** (*phénomène de marché capturé, utilité concrète et contexte d'emploi*),
2. **Comment ça marche ?** (*mécanique de calcul, paramètres et formule mathématique*),
3. **Comment l'interpréter ?** (*signaux haussiers/baissiers, lecture des couleurs/seuils et pièges classiques à éviter*).

## 2. Décisions d'Architecture (Two-Way Doors)
- **Module Sprout dédié (`frontend/lib/finance-technical-indicators-help.ts`)** : respecte la règle anti-accrétion sur `finance-glossary.ts` en isolant le référentiel pédagogique complet des 29 indicateurs graphiques et de toutes les métriques/signaux techniques du Screener et de la Watchlist, fusionné dans `FINANCE_GLOSSARY` et `ALIAS_MAP`.
- **Composant UI réutilisable `FinanceIndicatorHelpButton` + CSS Module scopé (`finance-info-tip.module.css`)** : bouton `<button type="button">` `?` autonome (aperçu au survol + épinglage interactif au clic avec bouton `×`, touche `Escape`, clic extérieur, `stopPropagation` pour ne jamais activer/trier par erreur, et calcul dynamique de `maxHeight` et du placement haut/bas selon l'espace écran disponible).
- **Zéro imbrication `<button>` dans `<button>`** : rendu comme frère sémantique dans `FinanceTvChart` (y compris `Volume`), `FinanceScreenerPanel` et `FinanceWatchlistTable`.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Référentiel Sprout Pédagogique (`finance-technical-indicators-help.ts`) & Popover Riche Épinglable (`finance-info-tip.tsx` + `.module.css`)**
  `[Two-Way] · [Runtime] · [~650 lines / 4 files] · [Seams checked: Yes]`
- [x] **T2 — Câblage du `?` sur `FinanceTvChart`, `FinanceScreenerPanel`, `FinanceWatchlistTable` / Colonnes, Tests & Doc**
  `[Two-Way] · [Runtime] · [~220 lines / 6 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers créés / modifiés** : `frontend/lib/finance-technical-indicators-help.ts`, `frontend/lib/finance-glossary.ts`, `frontend/lib/finance-watchlist-columns.ts`, `frontend/components/finance-info-tip.tsx`, `frontend/components/finance-info-tip.module.css`, `frontend/components/finance-tv-chart.tsx`, `frontend/components/finance-screener-panel.tsx`, `frontend/components/finance-watchlist-table.tsx`, `frontend/tests/indicators-quant.test.mjs`, `HANDOFF.md`.
- **Commandes exécutées & résultats** :
  - `npm --prefix frontend run typecheck` -> **PASS (`0 error`)**.
  - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/lib/finance-technical-indicators-help.ts frontend/lib/finance-glossary.ts frontend/lib/finance-watchlist-columns.ts frontend/components/finance-info-tip.tsx frontend/components/finance-tv-chart.tsx frontend/components/finance-screener-panel.tsx frontend/components/finance-watchlist-table.tsx --max-warnings 0` -> **PASS (`0 error, 0 warning`)**.
  - `npm --prefix frontend test` -> **PASS (`73 passed, 0 failed`)**.
  - `npm --prefix frontend run build` -> **PASS (`next build` Turbopack OK)**.

## 5. Prochaine Tranche
Aucune — plan terminé.
