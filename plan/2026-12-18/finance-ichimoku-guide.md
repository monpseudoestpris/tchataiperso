# Plan — Indicateur Technique Ichimoku Kinko Hyo & Grande Aide d'Interprétation

- **Créé le** : 2026-12-18
- **Statut** : TERMINÉ

## Demande & Objectif Vérifiable
Ajouter **Ichimoku Kinko Hyo** (`ichimoku`) aux indicateurs techniques graphiques (`FinanceTvChart`) avec ses 5 composantes canoniques (Tenkan, Kijun, SSA/SSB projetées `+26`, Chikou `-26`), la détection des signaux clés et une **grande aide interactive d'interprétation** (bandeau de diagnostic live + modale Guide complet 4 onglets avec schéma SVG et préréglages 1-clic + fiche glossaire `?`), 100 % local, 0 crédit API, compatible Mode Hors-Ligne et Mode Jeu.

## Décisions Validées (One-Way Doors)
- Aucun One-Way Door (zéro migration DB, périmètre 100 % graphique frontend Two-Way Door validé par l'utilisateur).

## Deltas de Spécification (`specs/04-finance-data-screener-dossier.md`) — FUSIONNÉS
- Ajouté dans `specs/04-finance-data-screener-dossier.md` (sections 3 et 4).

## Découpage & Suivi des Tranches
- [x] **T1 — Moteur pur Ichimoku, Diagnostic live & Tests unitaires**
  `[Two-Way] · [Static] · [~340 lines / 2 files] · [Seams checked: N/A]`
- [x] **T2 — Rendu Lightweight Charts v5, Paramètres, Picker & Fiche Glossaire `?`**
  `[Two-Way] · [Runtime] · [~280 lines / 6 files] · [Seams checked: Yes]`
- [x] **T3 — Grande Aide Interactive (`FinanceIchimokuGuideModal`) & Bandeau Live**
  `[Two-Way] · [Runtime] · [~420 lines / 3 files] · [Seams checked: N/A]`

## Journal de Preuves
- **T1–T3** :
  - Fichiers créés : `frontend/lib/indicators-ichimoku.ts`, `frontend/lib/finance-tv-ichimoku-series.ts`, `frontend/components/finance-ichimoku-guide-modal.tsx`, `frontend/components/finance-ichimoku-guide-modal.module.css`, `frontend/tests/indicators-ichimoku.test.mjs`.
  - Fichiers modifiés : `frontend/lib/indicator-params.ts`, `frontend/lib/chart-zone-fills.ts`, `frontend/lib/finance-technical-indicators-help.ts`, `frontend/components/finance-indicator-picker.tsx`, `frontend/components/finance-tv-chart.tsx`, `specs/04-finance-data-screener-dossier.md`.
  - Vérifications exécutées :
    - `cd frontend && node --test tests/indicators-ichimoku.test.mjs` → **6/6 pass**
    - `cd frontend && npm test` → **296/296 pass**
    - `cd frontend && npm run typecheck` (`tsc --noEmit`) → **0 erreur**
    - `cd frontend && npm run lint` (`eslint . --max-warnings 0`) → **0 erreur / 0 warning**

## Prochaine Tranche
Aucune — livraison terminée.
