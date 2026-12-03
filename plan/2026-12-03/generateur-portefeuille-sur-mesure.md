# Plan — Générateur de Portefeuilles sur Mesure (Domaines %, Zones %, Critères Évolutifs)

- **Créé le** : 2026-12-03
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Permettre à l'utilisateur, depuis **Finances → Portefeuille**, de générer un portefeuille d'actions sur mesure à partir :
1. D'une **allocation cible par domaine/secteur (%)** (Technologie, Santé, Industrie, Énergie, Consommation défensive/cyclique, Services financiers, Utilities, Matériaux, Télécoms, Immobilier),
2. D'une **allocation cible par zone géographique (%)** (Zone Euro, Europe hors Zone Euro, Amérique du Nord, Asie-Pacifique, Émergents & Reste du monde),
3. D'une **sélection pondérée de critères fondamentaux & qualitatifs** (*PER bas*, *Sous-valorisées / Décote VI*, *Dividendes sûrs & élevés*, *Croissance du dividende*, *MOAT / ROIC & Marges*, *Bilan forteresse & Piotroski*, *Machine à Cash-Flow FCF*, *Croissance GARP*, *Faible volatilité*) conçue via un **registre déclaratif extensible** (`BUILDER_CRITERIA_REGISTRY`) pour pouvoir ajouter de nouveaux critères ultérieurement sans modifier l'API ni l'UI,
4. D'une **création / injection en 1 clic** sous forme de nouvelle poche de portefeuille ou dans les poches existantes (avec routage fiscal PEA / CTO).

**Critères de succès vérifiables** :
- Le moteur sélectionne `N` actions et optimise leurs poids `w_i` afin de respecter simultanément les `% par domaine`, les `% par zone géographique` et le plafond par ligne (`max_single_stock_pct`), tout en maximisant le score multicritère choisi.
- L'ajout futur d'un critère ne requiert qu'une entrée déclarative dans `BUILDER_CRITERIA_REGISTRY` (rendu dynamique côté UI via `/api/finance/portfolios/builder/catalog`).
- `pytest` Finance, `eslint --max-warnings 0`, `tsc --noEmit`, `npm --prefix frontend test` et déploiement Docker `clair-api` + `clair-web` passent à 100 %.

## 2. Décisions Validées (One-Way Doors)
- **Aucune One-Way Door bloquante** : 0 migration SQLite requise (s'appuie sur `finance_screener_snapshots`, `finance_screener_technicals`, `finance_user_portfolios` et `finance_user_portfolio_holdings`). Toutes les routes ajoutées sous `/api/finance/portfolios/builder/*` sont additives et isolées par `user_id`.

## 3. Découpage & Suivi des Tranches

- [x] **T1 — Moteur Backend `finance_portfolio_builder.py` (Registre de critères évolutif + Allocation conjointe Domaine × Zone) & Routes API**
  `[Two-Way] · [Runtime] · [~420 lines / 3 files] · [Seams checked: Yes]`
  - Nouveau module Sprout `backend/app/finance_portfolio_builder.py` + routes `/builder/catalog`, `/builder/generate`, `/builder/apply` + `backend/tests/test_finance_portfolio_builder.py` (`3/3` PASS).

- [x] **T2 — Interface `FinancePortfolioBuilder` dans l'onglet Portefeuille, Tests Frontend & Déploiement Docker**
  `[Two-Way] · [Runtime] · [~460 lines / 5 files] · [Seams checked: Yes]`
  - Types et clients REST dans `frontend/lib/finance-portfolio-api.ts` (réexportés via `frontend/lib/api.ts`).
  - Nouveau composant Sprout `frontend/components/finance-portfolio-builder.tsx` + `finance-portfolio-builder.module.css` intégré comme sous-onglet **Générateur sur mesure** (et accessible dès l'état vide) dans `frontend/components/finance-portfolio-panel.tsx`.

## 4. Journal de Preuves
- **T1** : `backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_finance_portfolio_builder.py backend/tests/test_finance_portfolio_advisor.py backend/tests/test_finance_portfolio.py -q -p no:logging` → **`9 passed in 2.29s`**.
- **T2** :
  - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/components/finance-portfolio-builder.tsx frontend/components/finance-portfolio-panel.tsx frontend/components/finance-portfolio-advisor.tsx frontend/lib/finance-portfolio-api.ts --max-warnings 0` → **`0 error, 0 warning`**.
  - `npm --prefix frontend run typecheck` → **`0 error`**.
  - `npm --prefix frontend test` → **`136 passed, 0 failed`**.

## 5. Prochaine Tranche
Aucune — plan terminé. Prêt pour l'ajout de nouveaux critères dans `BUILDER_CRITERIA_REGISTRY` sur demande.
