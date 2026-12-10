# Plan — Module Insiders (Transactions d'Initiés SEC Form 4 via EODHD)

- **Créé le** : 2026-12-04
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Ajouter une **section complète « Insiders » (Transactions d'initiés)** dans le Studio Finances, alimentée par l'API **EOD Historical Data (`/api/insider-transactions`)** (`https://eodhd.com/financial-apis/insider-transactions-api`).

### Constat technique (API EODHD & Existant dans cLAIr)
- **Endpoint EODHD** : `GET https://eodhd.com/api/insider-transactions`
  - Paramètres : `api_token` (requis), `code` (optionnel, ex. `AAPL.US` — **si omis, renvoie le flux global des dernières transactions SEC Form 4 sur tout le marché US**), `from` / `to` (`YYYY-MM-DD`, optionnels), `limit` (`1..1000`), `fmt=json`.
  - **Coût API** : **10 crédits API** par requête (déjà référencé dans `backend/app/finance_eodhd_usage.py` : `"insider-transactions": (10, "Transactions d'initiés")`).
  - **Périmètre des données** : déclarations **SEC Form 4** (sociétés cotées aux États-Unis et ADR US ; les titres purement européens sans cotation US ne sont pas couverts par Form 4 — à indiquer clairement dans l'UI).
  - **Champs disponibles** : `code`, `exchange`, `date`, `reportDate`, `transactionDate`, `ownerCik`, `ownerName`, `ownerTitle` / `ownerRelationship` / `officerTitle`, `transactionCode` (`P` achat marché ouvert, `S` vente marché ouvert, `M` exercice d'options, `A` attribution/RSU, `F` retenue fiscale, `G` don, etc.), `transactionAcquiredDisposed` (`A`/`D`), `transactionAmount` (quantité), `transactionPrice` (cours), `postTransactionAmount` (actions détenues après opération), `secLink` / `link` (lien officiel SEC EDGAR).
- **Existant dans le dépôt** :
  - `backend/app/finance_eodhd_extras.py` possède déjà `fetch_eodhd_insider_transactions(ticker, api_key, limit=40)` utilisé uniquement par `finance_dossier.py` (cache snapshot 12 h, 30 lignes max, sans `reportDate`, `transactionCode`, `postTransactionAmount`, `secLink` ni mode flux global).
  - **Seams de tests vérifiés** : `backend/tests/test_finance_statements.py` (L705, L721) patche `app.finance_dossier.fetch_eodhd_insider_transactions` — sa signature et ses clés existantes doivent rester 100 % rétrocompatibles.

### Critères de succès mesurables
1. Une table SQLite WAL `finance_insider_transactions` stocke les transactions Form 4 dédoublonnées, sans consommer de crédit EODHD en consultation.
2. L'onglet **« Insiders »** dans Finances permet d'explorer les opérations par portée (**Tout le marché · Mon Portefeuille · Mes Watchlists · Indices US · Titre précis**), de filtrer par **Marché ouvert (`P`/`S`)**, **Achats / Ventes / Autres**, montant minimal, période et recherche texte, de basculer entre **Flux chronologique** et **Synthèse par société**, et de repérer les **Cluster Buys** (achats groupés d'au moins 2 initiés distincts en marché ouvert).
3. La synchronisation EODHD (globale `limit=1000` ou ciblée sur un ticker) est déclenchée à la demande (jamais automatiquement en boucle pour préserver le quota de 10 crédits), avec liens SEC Form 4 validés `https://` anti-XSS et isolation stricte `user_id` sur *Portefeuille* et *Watchlists*.
4. La fiche **Dossier** (`#dossier-inities`) bénéficie du cache SQLite local (0 crédit quand déjà synchronisé), des codes Form 4, des liens SEC et d'un raccourci vers l'onglet Insiders filtré sur le titre.
5. Suites `pytest` Finance, `typecheck`, `eslint --max-warnings 0`, `npm test` et `next build` au vert.

## 2. Décisions Validées (One-Way Doors)
*(À valider par l'utilisateur avant exécution de T1)*
1. **Schéma SQLite WAL (`finance_warehouse.py`)** : ajout de la table additive `finance_insider_transactions` (`tx_uid TEXT PRIMARY KEY` calculé par empreinte déterministe + index `idx_fin_ins_tx_date`, `idx_fin_ins_sym_date`, `idx_fin_ins_code`).
2. **Emplacement UI** : nouvel onglet principal **« Insiders »** (`mainTab = "insiders"`) dans la barre principale de `finance-modal.tsx` (aux côtés de `Résultats`) + enrichissement de la section `Opérations d'initiés` dans `finance-dossier-panel.tsx`.
3. **Politique de synchro & droits (`POST /api/finance/insiders/sync`)** : synchro **à la demande** (globale 10 crédits ou par ticker 10 crédits), réservée aux administrateurs (`require_admin`, cohérent avec `/earnings-calendar/sync` et l'audit sécurité `T1`), consultation `GET /api/finance/insiders` ouverte à tout utilisateur authentifié (`current_user`) avec isolation stricte `user_id`.

## 3. Découpage & Suivi des Tranches

### T1 — Stockage SQLite WAL, Connecteur Flux EODHD & Service Sprout (`finance_insiders.py`)
`[One-Way] · [Runtime] · [~360 lines / 4 files] · [Seams checked: Yes]`
- [x] Ajouter la table additive `finance_insider_transactions` et ses index dans `backend/app/finance_warehouse.py`.
- [x] Ajouter `fetch_eodhd_insider_transactions_feed(api_key, *, code=None, from_date=None, to_date=None, limit=1000)` dans `backend/app/finance_eodhd_extras.py` (normalisation complète Form 4, validation URL `sec_link` `https://` uniquement, zéro rupture sur `fetch_eodhd_insider_transactions`).
- [x] Créer le module Sprout `backend/app/finance_insiders.py` :
  - `upsert_insider_transactions`, `sync_insider_transactions` (flux global ou ticker ciblé + métadonnées dernière synchro),
  - `get_insider_transactions_view` (portées `all | portfolio | watchlist | indices | symbol` avec isolation stricte `user_id`, filtres `only_open_market`, `action`, `min_amount`, `from_date`/`to_date`, `search`, KPIs, détection **Cluster Buys**, agrégation **Synthèse par société**),
  - `load_symbol_insider_transactions` & `get_insider_signal_map` (cache local 0 crédit).
- [x] Brancher la lecture cache SQLite prioritaire dans `backend/app/finance_dossier.py` (en conservant les seams de `test_finance_statements.py`).
- [x] Tests unitaires complets dans `backend/tests/test_finance_insiders.py` (parsing, dédoublonnage, isolation `user_id`, détection Cluster Buys, sanitisation `sec_link`, préservation des seams existants).

### T2 — API REST Insiders & Sécurité (`routers/finance.py`)
`[Two-Way] · [Runtime] · [~110 lines / 2 files] · [Seams checked: Yes]`
- [x] Ajouter `GET /api/finance/insiders` (`Depends(current_user)`, lecture SQLite locale 0 crédit, paramètres `scope`, `action`, `only_open_market`, `from_date`, `to_date`, `min_amount`, `search`, `symbol`, `index_code`, `limit`).
- [x] Ajouter `POST /api/finance/insiders/sync` (`Depends(require_admin)`, synchro globale ou par `code`, bornes `days_back` / `limit`, gestion clé API / mode démo).
- [x] Tests d'intégration FastAPI dans `backend/tests/test_finance_insiders.py` (contrôle 403/400/200, isolation inter-utilisateurs).

### T3 — Client HTTP, Glossaire & Onglet Principal « Insiders » (`FinanceInsidersPanel`)
`[Two-Way] · [Runtime] · [~460 lines / 5 files] · [Seams checked: N/A]`
- [x] Ajouter types TypeScript, `fetchInsiderTransactions`, `syncInsiderTransactions` et helpers de formatage dans `frontend/lib/finance-api.ts` (et enrichir les champs optionnels `transaction_code`, `post_shares`, `sec_link` sur `Stakeholders.insiders` dans `frontend/lib/api.ts`).
- [x] Ajouter les fiches pédagogiques (`insider_form4`, `insider_cluster_buy`, `insider_net_amount`, `insider_post_shares`, `insider_buy_sell_ratio`) dans `frontend/lib/finance-glossary.ts`.
- [x] Créer `frontend/components/finance-insiders-panel.tsx` + `frontend/components/finance-insiders-panel.module.css` (100 % tokens CSS clair/sombre, zéro `transition: all`, responsive).
- [x] Brancher l'onglet principal **« Insiders »** (`mainTab = "insiders"`) dans `frontend/components/finance-modal.tsx` et `VALID_FINANCE_TABS` dans `frontend/components/studio-standalone-shell.tsx`.

### T4 — Enrichissement Fiche Dossier, Tests Frontend & Vérification Finale
`[Two-Way] · [Runtime] · [~140 lines / 3 files] · [Seams checked: N/A]`
- [x] Enrichir la section `#dossier-inities` dans `frontend/components/finance-dossier-panel.tsx` (badge code Form 4 `P`/`S`/`M`, lien SEC sécurisé, bouton *Voir tout dans Insiders* filtré sur le ticker courant).
- [x] Créer `frontend/tests/finance-insiders.test.mjs` (helpers, sécurité URL SEC, contrat UI).
- [x] Vérification finale complète : `pytest` Finance, `typecheck`, `eslint --max-warnings 0`, `npm test`, `next build` + mise à jour `HANDOFF.md`.

## 4. Journal de Preuves
- **Backend `pytest` Finance** (`backend/.venv/bin/python -m pytest -o pythonpath=backend -k "finance" backend/tests -q -p no:logging`) : **PASS** (`243 passed, 0 failed`).
- **Frontend `typecheck`** (`npm --prefix frontend run typecheck`) : **PASS** (`0 error`).
- **Frontend `eslint`** (`frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/components/finance-insiders-panel.tsx frontend/components/finance-dossier-panel.tsx frontend/lib/finance-api.ts frontend/lib/finance-glossary.ts frontend/lib/api.ts --max-warnings 0`) : **PASS** (`0 error, 0 warning`).
- **Frontend `test`** (`npm --prefix frontend test`) : **PASS** (`168 passed, 0 failed`).
- **Frontend `build`** (`npm --prefix frontend run build`) : **PASS**.

## 5. Prochaine Tranche
Aucune — plan `TERMINÉ`.
