# Plan — Recherche Globale de Ticker & Synchro Non Bloquante (Finance)

Créé le : 2026-12-13 · Statut : TERMINÉ

## Demande & Objectif Vérifiable
- Placer une barre de recherche de ticker dans la barre générale du module Finance (`.finance-modal-header`) pour pouvoir changer de titre depuis n'importe quel onglet.
- Rendre la synchronisation par titre automatique en tâche de fond sans bloquer la navigation ni l'affichage (*Stale-While-Revalidate* + worker *single-flight* + auto-rafraîchissement transparent de l'UI).

## Décisions Validées
- Paramètre optionnel `background_sync: bool = False` sur `GET /api/finance/details`, `/statements`, `/dossier` (défaut `False` pour rétrocompatibilité totale des tests et outils existants ; `true` côté UI Finance).
- Retrait du champ de recherche redondant dans l'onglet `Recherche & Indices` (suggestions rapides, indices, matières premières et catalogues EUFUND/INDX conservés).
- Ouverture immédiate sur métadonnées catalogue pour les titres jamais encore téléchargés, avec synchro initiale en tâche de fond et remplissage automatique.

## Découpage & Suivi des Tranches
- [x] **`T1` — Backend · Module Sprout `finance_ticker_sync.py`, mode `background_sync=true` (SWR) & route `/ticker-sync/status`**
  `[Two-Way] · [Runtime] · [~320 lines / 6 files] · [Seams checked: Yes]`
- [x] **`T2` — Frontend · Composant Sprout `FinanceGlobalTickerSearch` dans la barre générale + client API**
  `[Two-Way] · [Runtime] · [~380 lines / 4 files] · [Seams checked: Yes]`
- [x] **`T3` — Frontend · Auto-rafraîchissement non bloquant dans `FinanceModal`, `FinanceDossierPanel`, `FinanceStatements` + nettoyage doublon & tests**
  `[Two-Way] · [Runtime] · [~240 lines / 5 files] · [Seams checked: Yes]`

## Journal de Preuves
- **`T1`** : `backend/app/finance_ticker_sync.py`, `backend/app/finance.py`, `backend/app/finance_provider.py`, `backend/app/finance_statements.py`, `backend/app/finance_dossier.py`, `backend/app/routers/finance.py`, `backend/app/main.py`, `backend/app/routers/system.py`, `backend/tests/test_finance_ticker_sync.py`.
  - `PYTHONPATH=backend backend/.venv/bin/pytest backend/tests/test_finance_ticker_sync.py -q` → `6 passed`.
  - Non-régression (`test_finance.py`, `test_finance_provider_eod_priority.py`, `test_finance_statements.py`, `test_finance_statements_unclestock.py`, `test_finance_scores.py`, `test_shutdown.py`) → `72 passed`.
- **`T2` & `T3`** : `frontend/lib/api.ts`, `frontend/lib/finance-global-ticker-helpers.ts`, `frontend/components/finance-global-ticker-search.tsx`, `frontend/components/finance-global-ticker-search.module.css`, `frontend/components/finance-modal.tsx`, `frontend/components/finance-dossier-panel.tsx`, `frontend/components/finance-statements.tsx`, `frontend/tests/finance-global-ticker-search.test.mjs`.
  - `cd frontend && npx tsc --noEmit` → `0 erreur`.
  - `cd frontend && npx eslint --max-warnings 0 components/finance-global-ticker-search.tsx components/finance-dossier-panel.tsx components/finance-statements.tsx lib/finance-global-ticker-helpers.ts lib/api.ts` → `0 erreur, 0 warning`.
  - `cd frontend && node --test tests/finance-global-ticker-search.test.mjs` → `4/4 pass`.

## Prochaine Tranche
Aucune — chantier terminé et fusionné dans `specs/04-finance-data-screener-dossier.md`.
