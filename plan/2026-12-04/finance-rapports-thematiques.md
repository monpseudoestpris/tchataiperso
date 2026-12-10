# Plan — Hub « Rapports Thématiques » (REIT · Holdings · Gérants)

- **Créé le** : 2026-12-04
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Ajouter dans le studio **Finances** un onglet principal **« Rapports »** (`thematic_reports`) regroupant 3 tableaux de bord thématiques inspirés de *L'investisseur heureux* :
1. **REIT & Infrastructures** (typologies immobilières, jauge 52 sem., fréquence dividende `M/T/S/A`, cours cible, EV/EBITDA, bêta, crédit estimé, Sûreté V2 REIT, vue 5 piliers).
2. **Holdings & Private Equity coté** (univers curaté ~75+ titres, P/B, PER, `% initiés`, perfs 1M→10A, Semi-volatilité, Max Drawdown, Ulcer Index, Sortino, Martin, Score d'efficience, Matrice SVG vs ETF World).
3. **Convictions des Gérants** (Top 5/10/15/20/25, nombre de fonds, pondération cumulée %, double source : `Holders.Funds` local immédiat + synchro SEC EDGAR 13F officielle gratuite).

## 2. Décisions Validées (One-Way Doors)
- Plan approuvé par l'utilisateur (2026-12-04) :
  - 1 onglet principal **« Rapports »** (`thematic_reports`) avec 3 sous-onglets internes.
  - Note de solidité crédit synthétique estimée (`AA`→`B`) en remplacement transparent de la notation S&P propriétaire.
  - Table SQLite WAL additive `finance_manager_13f_holdings` + synchronisation SEC EDGAR 13F à la demande (allowlist stricte `data.sec.gov`/`www.sec.gov`, parseur XML anti-XXE).

## 3. Découpage & Suivi des Tranches
- [x] **`T1` — Socle partagé `finance_thematic_common.py` + Rapport 1 `finance_reit_report.py` & Route `/api/finance/thematic/reits`**
  `[Two-Way] · [Runtime] · [~460 lines / 3 files] · [Seams checked: Yes]`
- [x] **`T2` — Rapport 2 `finance_holdings_report.py` (Univers curaté + Risque baissier/Sortino/Martin/Ulcer + Matrice ETF World) & Route `/api/finance/thematic/holdings`**
  `[Two-Way] · [Runtime] · [~450 lines / 2 files] · [Seams checked: Yes]`
- [x] **`T3` — Rapport 3 `finance_managers_report.py` (Table SQLite `finance_manager_13f_holdings`, connecteur SEC EDGAR 13F + repli `Holders.Funds`) & Routes `/api/finance/thematic/managers*`**
  `[Two-Way] · [Runtime] · [~480 lines / 3 files] · [Seams checked: Yes]`
- [x] **`T4` — Client API + Hub UI `FinanceThematicReportsPanel` (Sous-vues REIT & Infrastructures + Holdings & PE + Matrice SVG + Jauge 52 sem.)**
  `[Two-Way] · [Runtime] · [~500 lines / 4 files] · [Seams checked: Yes]`
- [x] **`T5` — Sous-vue UI « Convictions des Gérants », Glossaire `?`, Intégration `FinanceModal` / `StudioStandaloneShell` + Tests complets**
  `[Two-Way] · [Runtime] · [~420 lines / 5 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers créés / modifiés** :
  - Backend : `finance_thematic_common.py`, `finance_reit_report.py`, `finance_holdings_report.py`, `finance_managers_report.py`, `finance_warehouse.py` (`finance_manager_13f_holdings`), `routers/finance.py` (4 routes `/api/finance/thematic/*`), `tests/test_finance_thematic_reports.py`.
  - Frontend : `lib/finance-thematic-api.ts`, `lib/finance-glossary.ts`, `components/finance-thematic-widgets.tsx`, `components/finance-thematic-reports-panel.tsx` + `.module.css`, `components/finance-modal.tsx`, `components/studio-standalone-shell.tsx`, `tests/finance-thematic-reports.test.mjs`.
- **Vérifications exécutées** :
  - `backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_finance_thematic_reports.py -q -p no:logging` → **PASS** (`5 passed`)
  - `backend/.venv/bin/python -m pytest -o pythonpath=backend -k "finance" backend/tests -q -p no:logging` → **PASS** (`253 passed, 0 failed`)
  - `npm --prefix frontend test` → **PASS** (`174 passed, 0 failed`)
  - `npm --prefix frontend run typecheck` → **PASS** (`0 error`)
  - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/components/finance-thematic-reports-panel.tsx frontend/components/finance-thematic-widgets.tsx frontend/lib/finance-thematic-api.ts frontend/lib/finance-glossary.ts frontend/components/studio-standalone-shell.tsx --max-warnings 0` → **PASS** (`0 error, 0 warning`)
  - `npm --prefix frontend run build` → **PASS**

## 5. Prochaine Tranche
Aucune — plan `TERMINÉ`.
