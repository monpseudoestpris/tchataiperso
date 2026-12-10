# Plan — Concurrents & Sociétés du Même Secteur (Finances)

- **Créé le** : 2026-12-04
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Dans la partie **Finances**, afficher pour une action donnée ses **sociétés concurrentes (même industrie)** et les **sociétés du même secteur**, avec comparatif chiffré face aux médianes des pairs, rang relatif, filtres (portée industrie/secteur, zone géographique, vues de colonnes), tableau triable/réordonnable et navigation 1-clic vers chaque concurrent.

## 2. Décisions Validées (One-Way Doors)
- **Option A validée par l'utilisateur (2026-12-04)** : exécuter ce socle local 100 % déterministe (`0` crédit) en priorité, avant un futur plan dédié aux 3 rapports thématiques (REIT, Holdings, Gérants).
- Emplacement principal : onglet dédié **« Concurrents & Secteur »** dans la fiche action (`FinanceModal`) + raccourci 1-clic **« Concurrents »** dans la `Fiche Complète` (`FinanceDossierPanel`).

## 3. Découpage & Suivi des Tranches
- [x] **`T1` — Moteur Backend Sprout `finance_peers.py`, Index SQLite & Route `/api/finance/peers`**
  `[Two-Way] · [Runtime] · [~380 lines / 3 files] · [Seams checked: Yes]`
- [x] **`T2` — Client API `finance-api.ts` & Composant `FinancePeersPanel` (Tableau + Médianes + Filtres)**
  `[Two-Way] · [Runtime] · [~460 lines / 4 files] · [Seams checked: Yes]`
- [x] **`T3` — Intégration `FinanceModal` / `FinanceDossierPanel`, Tests BE/FE & Vérification Complète**
  `[Two-Way] · [Runtime] · [~220 lines / 4 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers créés / modifiés** :
  - `backend/app/finance_warehouse.py` (index additif `idx_fin_scr_asset_sec_ind`)
  - `backend/app/finance_peers.py` (moteur Sprout local 0 crédit : normalisation sectorielle, dédoublonnage multi-places, scoring de proximité, médianes & rangs, repli `finance_instruments` / `fundamentals` brut)
  - `backend/app/routers/finance.py` (route `GET /api/finance/peers` authentifiée `current_user` + validation `is_valid_symbol`)
  - `backend/tests/test_finance_peers.py` (5 tests unitaires, SQLite & API REST)
  - `frontend/lib/finance-api.ts` (types + `fetchStockPeers` + helpers `formatPeerMarketCap`, `formatPeerDelta`, `filterPeersLocally`)
  - `frontend/components/finance-peers-panel.tsx` & `frontend/components/finance-peers-panel.module.css`
  - `frontend/components/finance-modal.tsx` (onglet `Concurrents & Secteur`) & `frontend/components/finance-dossier-panel.tsx` (raccourci `Concurrents`)
  - `frontend/tests/finance-peers.test.mjs` (3 tests contrats & sécurité CSS)
- **Vérifications exécutées** :
  - `backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_finance_peers.py -q -p no:logging` → **PASS** (`5 passed`)
  - `backend/.venv/bin/python -m pytest -o pythonpath=backend -k "finance" backend/tests -q -p no:logging` → **PASS** (`248 passed, 0 failed`)
  - `npm --prefix frontend test` → **PASS** (`171 passed, 0 failed`)
  - `npm --prefix frontend run typecheck` → **PASS** (`0 error`)
  - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/components/finance-peers-panel.tsx frontend/components/finance-dossier-panel.tsx frontend/lib/finance-api.ts --max-warnings 0` → **PASS** (`0 error, 0 warning`)
  - `npm --prefix frontend run build` → **PASS**

## 5. Prochaine Tranche
Aucune — plan `TERMINÉ`. (Prochaine piste évoquée par l'utilisateur : hub Rapports Thématiques REIT / Holdings / Gérants sur demande.)
