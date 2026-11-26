# Bandeau Matières Premières EODHD, Alias de Recherche & Synchro Dédiée

- **Créé le** : 2026-11-26
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Ajouter dans l'espace **Finances** un support complet des **Matières Premières** compatible EODHD :
1. **Référentiel pré-configuré de 12 matières premières** combinant les cours Spot `.FOREX` EODHD (`XAUUSD.FOREX`, `XAUEUR.FOREX`, `XAGUSD.FOREX`, `XAGEUR.FOREX`, `XPTUSD.FOREX`, `XPDUSD.FOREX`, `XBRUSD.FOREX`) et les trackers physiques/liquides OHLCV (`GLD.US`, `USO.US`, `UNG.US`, `CPER.US`, `WEAT.US`), avec repli Yahoo Finance (`GC=F`, `SI=F`, `PL=F`, `PA=F`, `BZ=F`, `CL=F`, `NG=F`, `HG=F`, `ZW=F`) pour le mode démo ou l'intraday `1J`/`1Sem`.
2. **Reconnaissance directe des mots-clés** (`or`, `gold`, `or euro`, `argent`, `silver`, `platine`, `palladium`, `brent`, `pétrole`, `wti`, `gaz naturel`, `cuivre`, `blé`, `xauusd`…) dans l'autocomplétion `/api/finance/catalog/search` et la fiche graphique `/api/finance/details` (avec devise exacte `USD`/`EUR`).
3. **Bandeau visuel « Matières Premières »** dans l'onglet `1 · Recherche & Indices` permettant de filtrer par famille (`Métaux précieux`, `Énergie`, `Industriel & Agri`), consulter les variations en direct, ouvrir le graphique en 1 clic et ajouter à une liste de suivi.
4. **Source dédiée dans l'onglet `5 · Données & Synchro`** (`commodities` : interrupteur `Tous les jours` + bouton `Charger tout de suite` + estimation de coût EODHD = 12 calls/jour si activée).

## 2. Décisions Validées (One-Way Doors)
- **Aucune One-Way Door** : aucun changement de schéma SQL/Alembic ; préférence `commodities: false` par défaut dans `finance_sync_preferences` ; extraction par **Sprout Pattern** (`finance_commodities.py` et `finance-commodities-strip.tsx`).

## 3. Découpage & Suivi des Tranches

- [x] **T1 — Moteur Backend Matières Premières, Résolution d'Alias & Synchro EOD (Backend + Tests)**
  `[Two-Way] · [Runtime] · [~240 lines / 6 files] · [Seams checked: Yes]`
- [x] **T2 — Bandeau UI « Matières Premières » & Ligne « Données & Synchro » (Frontend + Vérifications)**
  `[Two-Way] · [Runtime] · [~220 lines / 5 files] · [Seams checked: Yes]`

## 4. Journal de Preuves

### T1 — Backend & Tests
- **Fichiers créés / modifiés** :
  - `backend/app/finance_commodities.py` (créé — 12 matières premières `.FOREX` & ETFs, résolution d'alias sans accents, cotations avec cache SQLite 15 min, `sync_commodities_eod`)
  - `backend/app/finance_warehouse.py`, `backend/app/finance_sync_sources.py`, `backend/app/finance_funds.py`, `backend/app/finance_eodhd_usage.py`, `backend/app/finance_indices.py`, `backend/app/finance.py`, `backend/app/routers/finance.py` (`GET /api/finance/commodities`)
  - `backend/tests/test_finance_commodities.py` (créé)
- **Preuves d'exécution** :
  - `cd backend && HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 .venv/bin/python -m pytest tests/test_finance_commodities.py tests/test_finance_sync_sources.py tests/test_finance_funds.py -q` → **PASS (`15 passed` in 9.69s)**
  - `cd backend && HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 .venv/bin/python -m pytest -q` → **PASS (`696 passed, 0 failed` in 222.69s)**

### T2 — Frontend & Vérifications UI
- **Fichiers créés / modifiés** :
  - `frontend/components/finance-commodities-strip.tsx` & `frontend/components/finance-commodities-strip.module.css` (créés)
  - `frontend/components/finance-modal.tsx`, `frontend/components/finance-sync-panel.tsx`, `frontend/lib/api.ts`, `frontend/tests/finance-exchange-picker.test.mjs`, `GLOSSARY.md`
- **Preuves d'exécution** :
  - `cd frontend && npm run typecheck` → **PASS (`0 error`)**
  - `cd frontend && npx eslint components/finance-commodities-strip.tsx components/finance-exchange-picker.tsx components/finance-sync-panel.tsx components/finance-fundamentals-plan-card.tsx components/finance-eufund-browser.tsx lib/api.ts --max-warnings 0` → **PASS (`0 error, 0 warning`)**
  - Ratchet ESLint `finance-modal.tsx` : **0 nouveau problème** (les 19 messages existants sont hors lignes modifiées)
  - `cd frontend && npm test` → **PASS (`41 passed, 0 failed`)**
  - `cd frontend && npm run build` → **PASS (`next build` Turbopack OK)**

## 5. Prochaine Tranche
Aucune — plan intégralement terminé et vérifié.
