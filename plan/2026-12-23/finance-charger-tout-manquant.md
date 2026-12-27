# Plan — Finance : Tout charger ce qui manque en une fois (Données & Synchro)

- **Créé le** : 2026-12-23
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable

**Demande utilisateur** :
> « dans la partie finances données & synchro ajouter la possibilité de tout charger ce qui manque en une fois »

**Problème constaté** :
Dans l'onglet *Finance → Données & Synchro*, les actions actuelles sont toutes plafonnées par lots ou par budget quotidien étalé :
- *Tout synchroniser maintenant* (`POST /api/finance/sync-preferences/run`) limite l'hydratation des historiques EOD manquants à `80` titres par bourse (`DEFAULT_DAILY_HYDRATE_BATCH`) et les fondamentaux au plafond quotidien étalé (`fundamentals_budget_pct`, ex. `10 %`/j).
- *Charger tout de suite* sur une source (`POST /api/finance/sync-preferences/run-source`) ne traite qu'une source et est limité à `150` historiques (max `300`).
- *Charger un lot maintenant* (`POST /api/finance/fundamentals-queue/run`) s'arrête au budget quotidien étalé.
- Aucun bouton *Arrêter* ne permet d'interrompre proprement un chargement massif en cours.

**Objectif vérifiable** :
Permettre à l'administrateur de visualiser en un coup d'œil tout ce qui manque sur ses sources configurées (catalogues vides, historiques de cours EOD manquants sur watchlists / matières premières / indices / bourses d'actions & ETFs, fondamentaux en attente dans la file) et de **tout charger en une seule opération en arrière-plan**, sans les limites artificielles de lots (80/150) ni le plafond quotidien étalé, tout en conservant **la marge de sécurité du quota compte EODHD (`fundamentals_quota_safety_pct`)**, le respect strict du **Mode Hors-Ligne** et un bouton **Arrêter** coopératif.

## 2. Décisions Validées (One-Way Doors)

- Aucune modification de schéma DB (`Two-Way Door` additif uniquement).
- Les garde-fous de sécurité EODHD (`fundamentals_quota_safety_pct`, défaut `15 %` du quota journalier du compte) restent **toujours actifs** même en mode « tout charger ce qui manque » afin d'éviter l'épuisement total du quota EODHD du compte.
- Le chargement massif est exposé dans un nouveau module Sprout `backend/app/finance_sync_missing.py` pour ne pas grossir `finance_funds.py`.

## 3. Deltas de Spécification (`specs/04-finance-data-screener-dossier.md`)

### ADDED
- **Inventaire local des données manquantes (`GET /api/finance/sync-preferences/missing-summary`)** :
  - Route accessible à `current_user`, 100 % locale (`0` crédit EODHD, active en Mode Hors-Ligne).
  - Retourne le décompte exact de ce qui manque sur les sources configurées dans `finance_sync_preferences` :
    - `missing_catalogs` (liste de codes bourses/catalogues actifs ayant `0` titre en base),
    - `missing_watchlist_bars` (titres des watchlists sans barre EOD si `watchlists` actif),
    - `missing_commodities` (matières premières sans historique si `commodities` actif),
    - `missing_index_bars` (actions manquantes dans les grands indices et indices additionnels actifs),
    - `missing_stock_bars` (actions sans barre EOD sur `stock_price_exchanges ∪ full_data_exchanges`, avec détail par bourse),
    - `missing_etf_bars` (ETFs sans barre EOD sur `etf_exchanges`, avec détail par bourse),
    - `missing_fundamentals` (titres `to_process` dans `finance_fundamentals_queue` si `screener_fundamentals` actif ou sources fondamentales configurées),
    - `total_missing_items` et `estimated_calls` (estimation des crédits EODHD : `1` par catalogue/cours manquant, `11` par fondamental manquant).
- **Chargement en une fois de tout ce qui manque (`POST /api/finance/sync-preferences/load-missing`)** :
  - Protégée par `require_admin` (`403` pour non-admin) et `require_online_mode` (`503 OFFLINE_MODE` hors-ligne).
  - Accepte `{ include_catalogs?: bool = true, include_bars?: bool = true, include_fundamentals?: bool = true, background?: bool = true }`.
  - Exécute dans l'ordre en tâche de fond suivie par `GET /api/finance/sync-preferences/status` :
    1. Catalogues manquants + seeding Screener (actions & ETFs).
    2. Historiques EOD manquants des watchlists (par lots de `150` sans plafond global) et matières premières manquantes.
    3. Compositions et cours manquants des indices suivis incomplets.
    4. Tous les historiques EOD manquants des bourses d'actions (`stock_price_exchanges ∪ full_data_exchanges`) et d'ETFs (`etf_exchanges`), en bouclant par lots de `150` avec ensemble `exclude_symbols` anti-boucle infinie sur les tickers sans données.
    5. Tous les fondamentaux en attente dans la file (`run_fundamentals_budget(..., ignore_daily_budget=True)`), en levant uniquement le plafond quotidien étalé (`fundamentals_budget_pct`) tout en conservant la marge de sécurité du quota compte (`safety_floor = fundamentals_quota_safety_pct %`).
    6. Réindexation locale finale du Screener (`0` crédit) si au moins un élément a été chargé.
  - S'arrête proprement et sans perte de données si : (a) le quota restant du compte EODHD passe sous `safety_floor`, (b) le Mode Hors-Ligne est activé, (c) l'utilisateur clique sur *Arrêter* (`CancelledError`), ou (d) plus aucun élément ne manque.
- **Arrêt coopératif depuis l'UI (`POST /api/finance/sync-preferences/stop`)** :
  - Protégée par `require_admin`. Annule proprement la tâche de synchronisation active (`stop_active_sync_task`) et retourne `{ stopped: bool, progress }`.
- **Interface Données & Synchro (`FinanceSyncPanel`)** :
  - Bouton **« Tout charger ce qui manque »** (avec pastille du nombre total d'éléments manquants) ouvrant un tiroir inline récapitulant les compteurs manquants, les 3 cases de portée (*Catalogues*, *Cours EOD manquants*, *Fondamentaux manquants*), l'estimation de calls EODHD + rappel de la marge de sécurité, et le bouton de lancement *Lancer le chargement complet*. Désactivé en Mode Hors-Ligne ou lorsqu'une synchro tourne déjà.
  - Bouton **« Arrêter »** dans la barre de progression en direct pendant toute synchronisation active.

### MODIFIED
- **`run_fundamentals_budget` (`backend/app/finance_fundamentals_scheduler.py`)** : ajout d'un paramètre optionnel rétro-compatible `ignore_daily_budget: bool = False`. Par défaut (`False`), comportement strictement inchangé ; lorsque `True`, la boucle n'est plus limitée par `remaining_budget` (`fundamentals_budget_pct`) mais continue de respecter `safety_floor` (`fundamentals_quota_safety_pct`), `is_offline_mode(settings)` et l'enregistrement `spent`.
- **`get_missing_bar_symbols_for_exchange` (`backend/app/finance_sync_sources.py`)** : ajout d'un paramètre optionnel rétro-compatible `exclude_symbols: set[str] | None = None` pour permettre la pagination/boucle complète sans jamais retraiter un symbole ayant déjà échoué dans la même passe.

### REMOVED
- Aucune règle ni route supprimée.

## 4. Découpage & Suivi des Tranches

- [x] **T1 — Backend : Inventaire & Orchestrateur « Tout charger ce qui manque » + Arrêt coopératif**
  `[Two-Way] · [Runtime] · [~280 lines / 5 files] · [Seams checked: Yes]`
  - Nouveau module Sprout `backend/app/finance_sync_missing.py` (`compute_missing_data_summary`, `run_load_all_missing`).
  - Paramètres optionnels rétro-compatibles dans `backend/app/finance_fundamentals_scheduler.py` (`ignore_daily_budget=False`) et `backend/app/finance_sync_sources.py` (`exclude_symbols=None`).
  - Wrapper tâche de fond dans `backend/app/finance_funds.py` (`start_load_all_missing_background`, `run_load_all_missing_now`).
  - 3 routes dans `backend/app/routers/finance.py` (`GET /sync-preferences/missing-summary`, `POST /sync-preferences/load-missing`, `POST /sync-preferences/stop`).
  - Tests dédiés `backend/tests/test_finance_sync_missing.py` (inventaire, boucle multi-lots anti-boucle infinie, `ignore_daily_budget` avec respect `safety_floor`, droits admin `403`, Mode Hors-Ligne `503` sur POST / `200` sur GET, arrêt coopératif).
- [x] **T2 — Frontend : Tiroir « Tout charger ce qui manque » & Bouton Arrêter + Clôture specs**
  `[Two-Way] · [Runtime] · [~220 lines / 4 files] · [Seams checked: Yes]`
  - Types & helpers API dans `frontend/lib/api.ts` (`fetchFinanceSyncMissingSummary`, `runFinanceLoadAllMissing`, `stopFinanceSyncNow`).
  - Sous-composant Sprout `frontend/components/finance-sync-missing-drawer.tsx` + intégration dans `frontend/components/finance-sync-panel.tsx` (bouton en-tête + badge manquants + tiroir inline + bouton *Arrêter* dans la barre de progression).
  - Vérifications `npm run typecheck`, `npm run lint`, `npm test`, tests backend ciblés + régression, et fusion finale dans `specs/04-finance-data-screener-dossier.md` + `HANDOFF.md`.

## 5. Journal de Preuves

- **T1 (Backend)** : `backend/app/finance_sync_missing.py`, `backend/app/finance_fundamentals_scheduler.py`, `backend/app/finance_sync_sources.py`, `backend/app/finance_funds.py`, `backend/app/routers/finance.py`, `backend/tests/test_finance_sync_missing.py` — `.venv/bin/python -m pytest tests/test_finance_sync_missing.py tests/test_finance_sync_sources.py tests/test_finance_fundamentals_scheduler.py tests/test_finance_funds.py tests/test_audit_finance_offline_t2.py -q` → `23 passed`.
- **T2 (Frontend & Specs)** : `frontend/lib/api.ts`, `frontend/components/finance-sync-missing-drawer.tsx`, `frontend/components/finance-sync-panel.tsx`, `frontend/components/finance-sync-panel.module.css`, `specs/04-finance-data-screener-dossier.md`, `HANDOFF.md` — `npm run typecheck` (`0` erreur), `npx eslint --max-warnings 0 lib/api.ts components/finance-sync-missing-drawer.tsx components/finance-sync-panel.tsx` (`0` erreur/warning), `npm test` (`321/321 pass`).

## 6. Prochaine Tranche

Aucune — plan terminé.
