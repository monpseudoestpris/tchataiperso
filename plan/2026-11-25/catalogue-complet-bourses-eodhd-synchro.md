# Catalogue complet des bourses EODHD dans « Données & Synchro »

- **Créé le** : 2026-11-25
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Permettre à l'utilisateur, dans **Finances → Données & Synchro** (ainsi que dans le navigateur de catalogues EODHD associé), de choisir parmi **toutes les places boursières et catalogues supportés par EODHD** (tels que listés sur `https://eodhd.com/list-of-stock-markets` et `/api/exchanges-list/` : 75+ marchés mondiaux d'actions/ETFs et catalogues virtuels `EUFUND`, `CC`, `FOREX`, `GBOND`, `MONEY`), au lieu d'être limité aux seules 10 bourses codées en dur (`DEFAULT_ETF_EXCHANGE_CODES`).

## 2. Décisions Validées (One-Way Doors)
- **Aucune One-Way Door** : aucun changement de schéma SQL/Alembic ni rupture de contrat JSON. Extraction par **Sprout Pattern** (`finance_eodhd_exchanges.py` côté backend, `finance-exchange-picker.tsx` côté frontend) pour préserver `finance_funds.py` et `finance-sync-panel.tsx`.

## 3. Découpage & Suivi des Tranches

- [x] **T1 — Référentiel EODHD complet, géographie & sources unifiées (Backend + Tests)**
  `[Two-Way] · [Runtime] · [~220 lines / 5 files] · [Seams checked: Yes]`
- [x] **T2 — Sélecteur multi-bourses EODHD recherchable dans « Données & Synchro » (Frontend + Vérifications)**
  `[Two-Way] · [Runtime] · [~240 lines / 6 files] · [Seams checked: Yes]`

## 4. Journal de Preuves

### T1 — Backend & Tests
- **Fichiers créés / modifiés** :
  - `backend/app/finance_eodhd_exchanges.py` (créé — 79 bourses d'actions/ETFs + 5 catalogues virtuels `EUFUND`, `CC`, `FOREX`, `GBOND`, `MONEY` avec MIC, pays FR, devise, zone et fusion dynamique `/api/exchanges-list/`)
  - `backend/app/finance_geography.py` (pays, drapeaux, alias et correspondances codes bourses complétés pour toutes les places de `eodhd.com/list-of-stock-markets`)
  - `backend/app/finance_sync_sources.py`, `backend/app/finance_warehouse.py`, `backend/app/finance_funds.py`
  - `backend/tests/test_finance_sync_sources.py` (`test_full_eodhd_stock_markets_catalog_and_dynamic_merge`)
- **Preuves d'exécution** :
  - `cd backend && HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 .venv/bin/python -m pytest tests/test_finance_sync_sources.py tests/test_finance_funds.py tests/test_finance_screener.py tests/test_finance_fundamentals_scheduler.py -q` → **PASS (`24 passed` in 9.83s)**
  - `cd backend && HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 .venv/bin/python -m pytest -q` → **PASS (`694 passed, 0 failed` in 214.45s)**

### T2 — Frontend & Vérifications UI
- **Fichiers créés / modifiés** :
  - `frontend/components/finance-exchange-picker.tsx` (créé — recherche sans accents par code, nom FR/EN, MIC, pays, devise + filtres par zone géographique + actualisation `/api/exchanges-list/` + saisie de code libre)
  - `frontend/components/finance-sync-panel.tsx`, `frontend/components/finance-sync-panel.module.css`
  - `frontend/components/finance-fundamentals-plan-card.tsx`, `frontend/components/finance-eufund-browser.tsx`, `frontend/lib/api.ts`
  - `frontend/tests/finance-exchange-picker.test.mjs`, `GLOSSARY.md`
- **Preuves d'exécution** :
  - `cd frontend && npm run typecheck` → **PASS (`0 error`)**
  - `cd frontend && npx eslint components/finance-exchange-picker.tsx components/finance-sync-panel.tsx components/finance-fundamentals-plan-card.tsx components/finance-eufund-browser.tsx lib/api.ts --max-warnings 0` → **PASS (`0 error, 0 warning`)**
  - `cd frontend && npm test` → **PASS (`40 passed, 0 failed`)**
  - `cd frontend && npm run build` → **PASS (`next build` Turbopack OK)**

## 5. Prochaine Tranche
Aucune — plan intégralement terminé et vérifié.
