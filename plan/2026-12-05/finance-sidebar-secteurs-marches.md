# Plan : Sidebar Verticale Finances, Heatmap Secteurs & Tableau de Bord Marchés

- **Créé le** : 2026-12-05
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
1. **Navigation verticale à gauche dans Finances** : remplacer la barre horizontale `.finance-main-tabs-nav` par une sidebar verticale rétractable à gauche (`192px` déployée / `56px` réduite en icônes + infobulles, mémorisée en `localStorage`, repli propre en mobile `<= 900px`) regroupant les **13 onglets principaux** en 4 familles (*Marchés · Analyse · Suivi · Outils*), en conservant les sous-onglets de `Fondamentaux` en horizontal.
2. **Nouvel onglet « Secteurs » (Heatmap des tendances sectorielles)** : afficher les performances agrégées par secteur GICS sur `1J · 1S · 1M · 3M · YTD · 1A` à `0` crédit EODHD depuis `finance_screener_snapshots`, avec bascule `Pondérée Cap.` (défaut) / `Médiane` / `Moyenne 5%`, filtres rapides de zone/indice & capitalisation, palette 7 paliers à seuils adaptés par horizon, bascule `Matrice` / `Tuiles`, et dépliage inline (sous-secteurs + Top 5 / Flop 5 + lien *Ouvrir dans le Screener* pré-filtré).
3. **Nouvel onglet « Marchés » (Grands Indices & Matières Premières en 1 coup d'œil)** : afficher les 9 grands indices majeurs (+ bascule secondaires) et les 12 matières premières sous forme de cartes avec sparklines 3M + tableau heatmap multi-horizons `1J · 1S · 1M · 3M · YTD · 1A`, cliquables vers le graphique complet, avec bouton *Actualiser*.

## 2. Décisions Validées (One-Way Doors & Design)
- **Sidebar gauche** : rétractable (icône+libellé / icônes seules) regroupée en 4 mini-sections ; sous-onglets `Fondamentaux` conservés en horizontal.
- **Calcul Secteurs** : bascule 1-clic `cap_weighted` (défaut) / `median` / `trimmed_mean` sur `finance_screener_snapshots` (`asset_type = 'stock'`), filtres zone/indice & taille de capitalisation.
- **Palette Heatmap** : 7 niveaux (`strong_neg`→`strong_pos`) à seuils adaptatifs par horizon (`1d`→`1y`), compatible clair/sombre.
- **Onglet Marchés** : dédié et séparé de `Indices` (compositions) ; périmètre strict Grands Indices + Matières Premières ; onglet par défaut à l'ouverture de Finances inchangé.

## 3. Découpage & Suivi des Tranches

- [x] **T1 — Backend Sprout `finance_sectors.py` & `finance_markets_overview.py` + routes API + tests BE**
  - `[Two-Way] · [Runtime] · [~420 lines / 4 files] · [Seams checked: Yes]`
- [x] **T2 — Moteur Heatmap pur & Client API Frontend + tests FE**
  - `[Two-Way] · [Static] · [~240 lines / 3 files] · [Seams checked: Yes]`
- [x] **T3 — Panneaux UI `FinanceSectorsPanel` & `FinanceMarketsPanel`**
  - `[Two-Way] · [Runtime] · [~480 lines / 4 files] · [Seams checked: Yes]`
- [x] **T4 — Sidebar verticale gauche rétractable + câblage onglets & pré-filtre Screener + vérification complète**
  - `[Two-Way] · [Runtime] · [~320 lines / 5 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- `backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_finance_sectors_and_markets.py -q -p no:logging` → `4 passed`
- `npm --prefix frontend run typecheck` → `0 error`
- `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs ... --max-warnings 0` → `0 error, 0 warning` sur les 6 fichiers neufs/modifiés
- `npm --prefix frontend test` → `182 passed, 0 failed` (incluant `finance-sectors-and-markets.test.mjs`)
- Suite `pytest` Finance complète et `next build` en validation finale.

## 5. Prochaine Tranche
- **Aucune** — plan `TERMINÉ`.
