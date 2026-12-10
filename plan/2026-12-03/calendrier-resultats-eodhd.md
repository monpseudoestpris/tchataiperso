# Plan — Calendrier des Publications de Résultats (EODHD)

- **Créé le** : 2026-12-03
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Afficher les **dates de publications de résultats** (à venir et récentes) dans le Studio Finances à partir de l'API **EOD Historical Data (`/api/calendar/earnings`)**.

### Constat technique (API EODHD & Existant)
- **Endpoint EODHD confirmé** : `GET https://eodhd.com/api/calendar/earnings?from=YYYY-MM-DD&to=YYYY-MM-DD&fmt=json` (inclus dans les plans *Fundamentals / All-In-One*, coût **1 seul crédit API** par plage de dates pour toutes les sociétés mondiales).
- **Champs disponibles** : `code`, `report_date`, `date` (fin de période fiscale), `before_after_market` (*Avant ouverture / Après clôture*), `currency`, `estimate`, `actual`, `difference`, `percent` (surprise %).

## 2. Décisions Validées (One-Way Doors)
- **Schéma SQLite WAL** : Table additive `finance_earnings_calendar` dans `backend/app/finance_warehouse.py` (`PRIMARY KEY (symbol, report_date, fiscal_date) WITHOUT ROWID` + index `idx_fin_earn_report_date` et `idx_fin_earn_symbol_date`).
- **Emplacement UI principal** : **9ᵉ onglet principal « Résultats »** dans la barre principale de Finances (`mainTab = "earnings"` dans `finance-modal.tsx`) + **pastille cliquable « Proch. résultats »** dans le Hero Banner de chaque fiche titre + **colonne triable `Proch. résultats`** dans Portefeuille et Watchlist.

## 3. Découpage & Suivi des Tranches

### T1 — Stockage SQLite WAL & Service Calendrier EODHD (`finance_earnings_calendar.py`)
`[One-Way] · [Runtime] · [~280 lines / 4 files] · [Seams checked: Yes]`
- [x] Table additive `finance_earnings_calendar` dans `backend/app/finance_warehouse.py`.
- [x] Connecteur plage `fetch_eodhd_earnings_calendar_range` dans `backend/app/finance_eodhd_extras.py`.
- [x] Module Sprout `backend/app/finance_earnings_calendar.py` (`sync_earnings_calendar_window`, `upsert_earnings_calendar_rows`, `load_symbol_earnings_calendar`, `get_next_earnings_map`, `get_earnings_calendar_view` avec isolation stricte `user_id`).
- [x] Persistance globale `J-14 → J+90` branchée dans `apply_earnings_calendar` (`backend/app/finance_fundamentals_scheduler.py`) + lecture cache SQLite prioritaire dans `backend/app/finance_dossier.py`.
- [x] Tests unitaires dans `backend/tests/test_finance_earnings_calendar.py`.

### T2 — API REST & Enrichissement Portefeuille / Watchlist / Détail Titre
`[Two-Way] · [Runtime] · [~180 lines / 5 files] · [Seams checked: Yes]`
- [x] Routes `GET /api/finance/earnings-calendar` et `POST /api/finance/earnings-calendar/sync` dans `backend/app/routers/finance.py`.
- [x] Enrichissement additif `next_earnings` sur `GET /api/finance/details`, `GET /api/finance/watchlist` et le snapshot Portefeuille (`backend/app/finance_portfolio.py`).
- [x] Tests REST dans `backend/tests/test_finance_earnings_calendar.py`.

### T3 — Nouvel onglet principal « Résultats » (`FinanceEarningsCalendarPanel`)
`[Two-Way] · [Runtime] · [~380 lines / 4 files] · [Seams checked: N/A]`
- [x] Types & clients HTTP (`fetchEarningsCalendar`, `syncEarningsCalendar`, helpers de formatage) dans `frontend/lib/finance-api.ts`, `frontend/lib/api.ts`, `frontend/lib/finance-portfolio-api.ts` + entrée glossaire `next_earnings` dans `frontend/lib/finance-glossary.ts`.
- [x] Composant Sprout `frontend/components/finance-earnings-calendar.tsx` + `frontend/components/finance-earnings-calendar.module.css` (100 % tokens CSS, clair/sombre, responsive).
- [x] Nouvel onglet principal **« Résultats »** (`mainTab = "earnings"`) dans `frontend/components/finance-modal.tsx`.

### T4 — Pastille Hero Banner, Colonnes Portefeuille/Watchlist & Vérification Finale
`[Two-Way] · [Runtime] · [~160 lines / 4 files] · [Seams checked: N/A]`
- [x] Pastille cliquable `Résultats : JJ/MM (J-X · Avant ouv./Après clôt.)` dans `renderHeroBanner` (`frontend/components/finance-modal.tsx`).
- [x] Colonne triable `Résultats` (`next_earnings`) dans `frontend/components/finance-portfolio-panel.tsx` et dans le catalogue de colonnes Watchlist (`frontend/lib/finance-watchlist-columns.ts`).
- [x] Tests frontend `frontend/tests/finance-earnings-calendar.test.mjs` + suite complète de vérifications.

## 4. Journal de Preuves
- **Backend `pytest` Finance** (`backend/.venv/bin/python -m pytest -o pythonpath=backend -k "finance" backend/tests -q -p no:logging`) : **PASS** (`236 passed, 0 failed`).
- **Frontend `typecheck`** (`npm --prefix frontend run typecheck`) : **PASS** (`0 error`).
- **Frontend `eslint`** (`frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/components/finance-earnings-calendar.tsx frontend/components/finance-portfolio-panel.tsx frontend/lib/finance-api.ts frontend/lib/finance-portfolio-api.ts frontend/lib/finance-watchlist-columns.ts frontend/lib/finance-glossary.ts --max-warnings 0`) : **PASS** (`0 error, 0 warning`).
- **Frontend `test`** (`npm --prefix frontend test`) : **PASS** (`149 passed, 0 failed`).
- **Frontend `build`** (`npm --prefix frontend run build`) : **PASS**.

## 5. Prochaine Tranche
Aucune — plan `TERMINÉ`.
