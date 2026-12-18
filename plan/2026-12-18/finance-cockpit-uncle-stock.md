# Plan · Cockpit Pro « Vue Uncle Stock Classic » (Onglet dédié Finance)

- **Créé le** : 2026-12-18
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Ajouter dans le module **Finances** un nouvel onglet dédié **« Cockpit Pro »** reproduisant l'ergonomie dense en écran scindé (*split-screen*) de **Uncle Stock Classic**, alimenté à **0 crédit EODHD supplémentaire** par les endpoints locaux existants (`/finance/watchlists`, `/finance/screener/saved-filters`, `/finance/screener/query`, `/finance/dossier`, `/finance/annual-history`, `/finance/news`) :
1. **Partie haute (Tableau comparatif multi-listes & multi-vues)** : onglets de listes (*Tableau libre / White board*, *Watchlists* utilisateur, *Screeners sauvegardés*), sélecteur de jeu de colonnes (ex. *Vue IH Score*, *Valorisation*, *Qualité & MOAT*, *Dividendes*), tableau haute densité coloré vert/rouge, où **1 clic sur une action (ou flèches `↑`/`↓`) charge instantanément tout le poste de travail du bas**.
2. **Partie basse (Cockpit 4 colonnes sur l'action sélectionnée)** avec recherche instantanée de métrique (`Search metric...`) et raccourcis vers *Fondamentaux / Graphique* :
   - **Colonne 1 (Gauche)** : verdict de valorisation (*Sous-évaluée / Prix juste / Surévaluée* + décote VI), tableau **Recommandations analystes**, et tableau complet des **31 Scores Uncle Stock** avec coloration vert/rouge et infobulle explicative au survol.
   - **Colonne 2 (Centre-gauche)** : description synthétique de la société + blocs **Valeur de marché vs Revenus** et **Cash-Flow & Rentabilité** avec indicateurs de croissance `↗ / ↘` et codes couleur.
   - **Colonne 3 (Centre-droit)** : **2 graphiques historiques empilés en permanence** (*CA / EBIT / Résultat net / Cours* en haut, *CFO / FCF / FCFF / Cours* en bas) avec case **Échelle logarithmique** (`Apply log scale`) et infobulle par année.
   - **Colonne 4 (Droite)** : **fil News** dédié au titre sélectionné (défilement indépendant, sentiment EODHD, liens externes sécurisés).
3. **100 % compatible Mode Hors-Ligne** (`Local-DB-First`) et thèmes clair/sombre de monClair.

## 2. Deltas de Spécification (`specs/04-finance-data-screener-dossier.md`)

### ADDED
- **Onglet dédié « Cockpit Pro » (style Uncle Stock Classic — `FinanceCockpitPanel`)** :
  - **Navigation** : nouvel onglet principal `cockpit` (libellé **Cockpit Pro**, icône `LayoutDashboard`) dans le groupe *Analyse* de la barre latérale de `FinanceModal`.
  - **Tableau supérieur multi-sources & multi-vues (`FinanceCockpitTopTable`)** :
    - Onglets de source : *White board* (liste rapide de travail persistée en `localStorage` avec ajout/retrait de ticker en 1 clic), toutes les **Watchlists** de l'utilisateur et ses **Screeners sauvegardés**.
    - Sélecteur de vue de colonnes prédéfinies (*Vue IH Score*, *Valorisation & Décote*, *Qualité & MOAT*, *Dividendes & Rentabilité*, *Croissance & Cash-Flow*) avec tri par colonne et coloration sémantique vert/rouge/neutre.
    - Sélection instantanée d'une action au clic ou au clavier (`ArrowUp` / `ArrowDown`) mettant à jour le cockpit inférieur avec protection anti-race (`AbortController` + compteur de séquence).
  - **Cockpit inférieur 4 colonnes (`Overview`)** :
    - Barre d'en-tête du titre sélectionné (ticker, nom, secteur, bouton d'ouverture dans *Fondamentaux* ou *Graphique*, champ `Search metric...` filtrant en temps réel les scores et ratios affichés).
    - *Colonne 1* : verdict de valorisation (`mos_intrinsic_pct`), tableau consensus **Recommandations analystes** (répartition `Strong Buy` → `Strong Sell`, note moyenne, objectif de cours), et tableau des **31 Scores Uncle Stock** avec infobulles `FinanceMetricLabel` et codes couleur.
    - *Colonne 2* : description de la société + blocs **Valeur de marché vs Revenus** (`EV/Rev`, `P/E`, `Earnings yield`, `Dividend yield`, `Net Payout yield`, croissances `↗ / ↘`) et **Cash-Flow & Rentabilité** (`ROIC`, `CROIC`, `ROE`, `ICR`, `CFO`, `FCF`, marges).
    - *Colonne 3* : 2 graphiques historiques SVG empilés (`FinanceCockpitCharts`) alimentés par `GET /api/finance/annual-history` (0 crédit API), avec séries activables/désactivables, infobulle annuelle et bascule **Échelle logarithmique**.
    - *Colonne 4* : fil **News** dédié à l'action sélectionnée (`GET /api/finance/news?symbol=...`), défilement indépendant et liens externes sécurisés (`rel="noopener noreferrer"`).
  - **Mode Hors-Ligne & Zéro crédit** : aucune nouvelle route backend requise ; toutes les lectures s'appuient sur les endpoints existants (`background_sync=false` en Mode Hors-Ligne) et restent intégralement fonctionnelles depuis `finance_warehouse.db`.
  - **Critères d'Acceptation Vérifiables** :
    - Cliquer une ligne du tableau supérieur (Watchlist, Screener sauvegardé ou White board) met à jour simultanément les 4 colonnes du cockpit inférieur sans race condition.
    - Saisir un mot-clé dans `Search metric...` (ex. `ROIC`, `Piotroski`, `FCF`) filtre instantanément les scores et ratios correspondants dans le cockpit.
    - Les 2 graphiques historiques s'affichent depuis `/api/finance/annual-history` et basculent proprement entre échelle linéaire et échelle logarithmique (sans erreur sur valeurs nulles ou négatives).
    - L'onglet reste 100 % utilisable en Mode Hors-Ligne sur les titres présents en base locale.

### MODIFIED
- **`specs/04-finance-data-screener-dossier.md`** : documentation de l'onglet dédié **Cockpit Pro** (`FinanceCockpitPanel`) consommant les contrats existants (`/dossier`, `/annual-history`, `/news`, `/watchlists`, `/screener/*`).

### REMOVED
- Aucune suppression.

## 3. Décisions Validées (One-Way Doors)
- **Onglet dédié** dans la barre latérale Finance (`cockpit` → **Cockpit Pro**).
- **Zéro migration DB & zéro nouvelle route backend** : réutilisation intégrale des endpoints locaux existants (0 crédit EODHD supplémentaire).

## 4. Découpage & Suivi des Tranches

- [x] **T1 — Modèle de vues de colonnes, formatage/coloration, filtre métriques & tests unitaires Node**
  `[Two-Way] · [Static] · [~280 lines / 2 files] · [Seams checked: N/A]`
  - Créer `frontend/lib/finance-cockpit-views.ts` (vues de colonnes *Vue IH Score / Valorisation / Qualité / Dividendes / Croissance*, règles de coloration vert/rouge, builders des blocs *Market value vs Income* / *Cash Flow* / *Scores*, filtre `Search metric...`, helpers échelle linéaire/log sécurisés).
  - Créer `frontend/tests/finance-cockpit.test.mjs` (tests unitaires Node sur vues, coloration, filtrage métriques et projection échelle log).

- [x] **T2 — Tableau supérieur split-screen (`FinanceCockpitTopTable`) & 2 Graphiques historiques SVG (`FinanceCockpitCharts`)**
  `[Two-Way] · [Runtime] · [~420 lines / 3 files] · [Seams checked: N/A]`
  - Créer `frontend/components/finance-cockpit-top-table.tsx` (onglets *White board* / *Watchlists* / *Screeners sauvegardés*, sélecteur de vue de colonnes, tri, navigation souris + clavier `↑/↓`, ajout/retrait ticker en White board).
  - Créer `frontend/components/finance-cockpit-charts.tsx` (2 graphiques SVG empilés *Revenus & Profits vs Cours* + *CFO & FCF vs Cours*, légendes cliquables, infobulle au survol, case *Échelle log*).

- [x] **T3 — Cockpit 4 colonnes (`FinanceCockpitPanel`) + intégration dans `FinanceModal` + vérifications**
  `[Two-Way] · [Runtime] · [~450 lines / 4 files] · [Seams checked: N/A]`
  - Créer `frontend/components/finance-cockpit-panel.tsx` et `frontend/components/finance-cockpit-panel.module.css` (split-screen haut/bas, barre titre + `Search metric...`, 4 colonnes *Scores & Analystes* / *Description & Ratios* / *2 Graphiques* / *Colonne News*, anti-race `AbortController`, Mode Hors-Ligne).
  - Brancher l'onglet dédié **Cockpit Pro** (`cockpit`) dans `frontend/components/finance-modal.tsx`.
  - Vérifications : `npm run typecheck`, `eslint --max-warnings 0`, `node --test tests/finance-cockpit.test.mjs` + fusion dans `specs/04-finance-data-screener-dossier.md` et mise à jour `HANDOFF.md`.

## 5. Journal de Preuves
- **T1** : `frontend/lib/finance-cockpit-views.ts`, `frontend/tests/finance-cockpit.test.mjs` — `node --test tests/finance-cockpit.test.mjs` → `4/4 pass`.
- **T2 & T3** : `frontend/components/finance-cockpit-top-table.tsx`, `frontend/components/finance-cockpit-charts.tsx`, `frontend/components/finance-cockpit-panel.tsx`, `frontend/components/finance-cockpit-panel.module.css`, `frontend/components/finance-modal.tsx` — `eslint --max-warnings 0` et `npm run typecheck` (`tsc --noEmit`) → 0 erreur, 0 warning.

## 6. Prochaine Tranche
Aucune — plan terminé et fusionné dans `specs/04-finance-data-screener-dossier.md`.
