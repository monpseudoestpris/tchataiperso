# Plan : Vue États Financiers & Synthèse Uncle Stock (Bilingue EN / FR)

- **Créé le** : 2026-12-12
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Dans la section **Finances → Fondamentaux** (`Bilan & Trésorerie` et `Fondamentaux (Historique)`), fournir :
1. Une vue tabulaire hiérarchisée fidèle à **Uncle Stock** pour les 3 états financiers (**Compte de résultat / Income**, **Bilan / Balance Sheet**, **Flux de trésorerie / Cash Flow**), avec :
   - **Libellés bilingues Anglais & Français** (`EN · FR`, recherche bilingue) ;
   - **Sections et sous-sections** Uncle Stock exactes, lignes de totaux en gras, colonne `Unité / Submetric`, colonne `TTM` (Compte de résultat & Flux) / `Récent` (Bilan) à droite de la vue Annuelle ;
   - **Infobulle de formule avec substitution numérique par cellule** (ex. `CE = [Total Assets 49,52 Md] − [Current Liabilities 8,90 Md]`) ;
   - **Tiroir inline dépliable (`>`)** avec mini-sparkline, évolution, moyenne 5 ans et définition `uncle_stock_reference.json` ;
   - Bascule **Classé Uncle Stock** (défaut) ↔ **Vue brute EODHD** et conservation de `Ratios` & `BPA / Surprises`.
2. Une **vue Synthèse « Stock & Key Fundamentals »** fidèle à la 5e capture Uncle Stock :
   - Bloc **Stock · Cours & Titre** (12 lignes 2 colonnes : `Last trade date | Price`, `Previous close`, `Day min | day max`, `Day change | %`, `Day volume | %`, `BOY | % chg from`, `52 wk low | high`, `Avg | dollar volume`, `Beta`, `Short % | DaysCover`, `Insider % | growth`, `Shares | Float`) ;
   - Bloc **Key Fundamentals · Fondamentaux Clés** (23 lignes 2 colonnes avec flèches `↗` / `↘` et coloration vert/rouge : `Market cap`, `Enterprise Value`, `Intrinsic Value`, `Price/IV | P/BV`, `Cash & ST Inv. | Total Debt`, `CFO | OE'`, `FCF | Uncle Stock score`, `Price target | %`, `Revenue | growth`, `P/S | EV/Revenue`, `EV/EBITDA | growth`, `EBIT yield | growth`, `Net Income | growth`, `Earnings yield | P/E`, `PEGY`, `CROIC | CAGR`, `ROCE | CAGR`, `Current Ratio | growth`, `Liabilities/Equity`, `Net Debt/EBITDA`, `Analyst Reco | EPS rev. %`, `Gross Dividend | growth`, `Dividend yield | Payout ratio`).
   - Accessible en **panneau latéral activable** (mode cockpit côte à côte) et en **onglet dédié `Synthèse (Stock & Key)`**.

### Delta Spécification (`specs/04-finance-data-screener-dossier.md`)
- **ADDED** : `GET /api/finance/statements` expose un champ additif `unclestock` (`annual`, `quarterly`, `summary`) calculé à 0 crédit API depuis SQLite (`finance_uncle_stock_catalog` + `finance_eod_bars` + `finance_screener_snapshots` + `compute_ttm_flow`/`latest_interim_balance_date`).
- **ADDED** : Composants frontend `FinanceStatementsUncleStock` (tableau hiérarchisé bilingue EN/FR + tooltips formules + tiroir `>`) et `FinanceUncleStockSummaryCard` (vue 2 colonnes `Stock` & `Key Fundamentals`).

## 2. Décisions Validées (One-Way Doors)
- Aucun One-Way Door (champ API strictement additif, 0 changement de schéma BDD, 0 crédit API supplémentaire).
- Libellés bilingues **Anglais & Français** validés par l'utilisateur ; ajout de la vue **Stock & Key Fundamentals** validé par l'utilisateur.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Moteur backend `finance_statements_unclestock.py` + synthèse `Stock & Key Fundamentals` + tests**
  `[Two-Way] · [Runtime] · [~480 lignes / 4 fichiers] · [Seams checked: Yes]`
- [x] **T2 — Composants frontend `FinanceStatementsUncleStock` + `FinanceUncleStockSummaryCard` + intégration & tests**
  `[Two-Way] · [Runtime] · [~550 lignes / 6 fichiers] · [Seams checked: Yes]`
- [x] **T3 — Vérification complète (`pytest`, `tsc`, `eslint`, `node --test`), sync `specs/04` & `HANDOFF.md`, `walkthrough.md`**
  `[Two-Way] · [Static] · [~40 lignes / 2 fichiers] · [Seams checked: N/A]`

## 4. Journal de Preuves
- **Backend** : `cd backend && python3 -m pytest -q tests/test_finance_statements_unclestock.py tests/test_finance_statements_eodhd_guards.py tests/test_finance_statements.py -k "not test_news_endpoint_includes_eodhd_feed_and_cache"` → `39 passed` (0 échec ; `test_news_endpoint_includes_eodhd_feed_and_cache` est un échec préexistant hors périmètre).
- **Frontend** : `cd frontend && npx tsc --noEmit` (0 erreur), `npx eslint --max-warnings 0 components/finance-statements.tsx components/finance-statements-unclestock.tsx lib/api.ts lib/finance-statements-unclestock-helpers.ts` (0 erreur/warning), `node --test tests/finance-statements-unclestock.test.mjs tests/finance-fundamental-chart-wiring.test.mjs` (`5/5 pass`).

## 5. Prochaine Tranche
Aucune — plan terminé.
