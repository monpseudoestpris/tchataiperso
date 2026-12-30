# Plan & Deltas — Journal de la Bourse : intégration des actualités générales & macro EODHD

Date : `2026-12-30`  
Statut : **TERMINÉ** (validé, implémenté, testé et fusionné dans `specs/04-finance-data-screener-dossier.md`)

## 1. Contexte & Constat
Actuellement, dans **Le Journal de la Bourse** (`backend/app/finance_journal.py`, `frontend/components/finance-journal-panel.tsx`) :
- Les rubriques **Mes Entreprises suivies** (`companies_news`) et **Mes Indices suivis** (`indices_news`) collectent déjà les dépêches EODHD `/api/news?s=<TICKER>` pour les valeurs du portefeuille/watchlists et les indices suivis.
- En revanche, les rubriques **Presse Financière & Marchés** (`press_news`) et **Conseils, Gérants & Macro** (`advisory_news`) reposent **exclusivement sur SearXNG**, sans exploiter les flux généraux et thématiques de l'API EODHD `/api/news` (qui fournissent pourtant des dépêches marchés & macro en temps réel avec `symbols`, `tags` et `sentiment` natif pour `5` crédits/appel).

## 2. Deltas de Spécification (`specs/04-finance-data-screener-dossier.md`)

### ADDED
- **Collecte EODHD globale & macro pour le Journal de la Bourse (`finance_news.py` / `finance_journal_eodhd.py`)** :
  - Ajout d'un connecteur `fetch_eodhd_market_news(api_key, *, topic=None, limit=30)` interrogeant `https://eodhd.com/api/news` sans ticker (`limit=30`, flux général marchés mondiaux) ou avec un tag thématique (`t=<topic>`, ex. `t=economy` pour le flux macro), comptabilisé via `record_eodhd_call` (`5` crédits/appel) et extrayant `title`, `url` (filtré `_safe_web_url`), `source`, `published_at`, `snippet`, `tags`, `symbols` (tickers associés, max 4) et `sentiment`.
  - Ajout d'un cache SQLite `Local-DB-First` dans `finance_raw_snapshots` (`__EODHD_MARKET_NEWS__` et `__EODHD_MACRO_NEWS__`, `snapshot_type="news"`, `provider="eodhd"`, zéro migration DB) via `get_cached_or_fetch_eodhd_market_news(settings, *, topic=None, refresh=False, limit=30)` :
    - Si `refresh=False` et qu'un snapshot frais existe, retourne le cache (`0` crédit API).
    - En **Mode Hors-Ligne**, retourne uniquement le cache local (`0` appel réseau).
    - En **Mode Démo** (`demo_mode=True`), retourne des dépêches de démonstration déterministes (`0` appel réseau).
    - Si la clé EODHD est absente ou si l'API renvoie une erreur/liste vide, repli gracieux sur le cache précédent (zéro-écrasement) ou liste vide sans bloquer le reste du Journal.
- **Intégration dans `press_news` et `advisory_news` (`finance_journal.py`)** :
  - `press_news` fusionne et déduplique les dépêches du flux général EODHD (`origin="eodhd"`, `category="press"`) avec les articles SearXNG (`origin="searxng"`), triés par date décroissante.
  - `advisory_news` fusionne et déduplique les dépêches du flux macro EODHD (`t=economy`, `origin="eodhd"`, `category="advisory"`, tag `"Macro EODHD"` + tags EODHD) avec les dossiers SearXNG.
  - Les dépêches EODHD non-francophones bénéficient de la traduction automatique en français (`_translate_articles_to_french`) et conservent leur `sentiment` / `sentiment_label` natif ainsi que leurs `symbols` cliquables (enrichis avec `company_names` si le ticker fait partie des valeurs suivies).
  - En reconstruction hors-ligne (`_build_offline_from_local_news`), les snapshots locaux `__EODHD_MARKET_NEWS__` et `__EODHD_MACRO_NEWS__` sont également relus pour peupler `press_news` et `advisory_news`.

### MODIFIED
- **En-têtes et badges du Journal de la Bourse (`frontend/components/finance-journal-panel.tsx`)** :
  - Ancien comportement : la rubrique `Presse Financière & Marchés` affichait `(SearXNG)` et les cartes `advisory` masquaient la provenance `EODHD`.
  - Nouveau comportement : la rubrique affiche `Presse Financière & Marchés (EODHD · SearXNG)`, la rubrique `Conseils, Paroles de Gérants & Macro` inclut les dépêches macro EODHD (badge `EODHD · Macro` quand `origin === "eodhd"`), et le bandeau/tooltip d'actualisation reflète les deux sources (EODHD marchés/suivis + SearXNG).
- **Avertissement SearXNG dans `finance_journal.py`** :
  - Lorsque SearXNG n'est pas configuré ou temporairement indisponible mais que des dépêches EODHD globales sont collectées, `press_news` et `advisory_news` restent alimentées par EODHD.

### REMOVED
- Aucune suppression de comportement ou d'endpoint existant (rétrocompatibilité stricte de `GET /api/finance/journal`, `POST /api/finance/journal/refresh` et `finance_get_journal`).

## 3. Découpage en Tranches (Slices)
1. **Slice 1 — Connecteur & Cache EODHD Marchés/Macro (Backend)** :
   - Ajouter `fetch_eodhd_market_news` dans `backend/app/finance_news.py` (extraction `symbols` incluse).
   - Créer un module Sprout `backend/app/finance_journal_eodhd.py` pour le cache `Local-DB-First` (`__EODHD_MARKET_NEWS__`, `__EODHD_MACRO_NEWS__`), la normalisation vers le schéma d'article Journal, et la lecture hors-ligne (sans alourdir `finance_journal.py`).
2. **Slice 2 — Agrégation Journal & Tests Backend** :
   - Brancher `finance_journal_eodhd.py` dans `build_finance_journal` et `_build_offline_from_local_news` (`backend/app/finance_journal.py`).
   - Ajouter les tests unitaires et d'intégration dans `backend/tests/test_finance_journal.py` (agrégation EODHD + SearXNG dans `press_news` et `advisory_news`, déduplication, conservation `symbols` & `sentiment`, mode hors-ligne sans appel réseau, zéro-écrasement si EODHD échoue).
3. **Slice 3 — UI Journal & Vérification** :
   - Mettre à jour les libellés et badges origine dans `frontend/components/finance-journal-panel.tsx`.
   - Exécuter `pytest` ciblé, `npm run typecheck`, `npm run lint`, et fusionner les deltas dans `specs/04-finance-data-screener-dossier.md` + mettre à jour `HANDOFF.md`.

## 4. Critères d'Acceptation Vérifiables
- [x] `GET /api/finance/journal` et `POST /api/finance/journal/refresh` agrègent les dépêches générales EODHD (`/api/news`) dans `sections.press_news` et les dépêches macro EODHD (`/api/news?t=economy`) dans `sections.advisory_news`, en plus de SearXNG.
- [x] Chaque dépêche EODHD conserve `origin="eodhd"`, son `sentiment` / `sentiment_label` natif et ses `symbols` cliquables.
- [x] En Mode Hors-Ligne, `0` appel réseau n'est effectué et les snapshots locaux `__EODHD_MARKET_NEWS__` / `__EODHD_MACRO_NEWS__` sont relus si disponibles.
- [x] Si SearXNG est absent/indisponible, `press_news` et `advisory_news` contiennent tout de même les dépêches EODHD.
- [x] Les tests backend (`test_finance_journal.py`, `test_new_finance_chat_tools.py`) et contrôles frontend (`typecheck`, `lint`) passent à 100 %.
