# Plan · Le Journal de la Bourse (Finance : News EODHD Suivies + Presse Financière SearXNG)

- **Créé le** : 2026-12-18
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Ajouter dans le module **Finances** une section dédiée **« Le Journal de la Bourse »** rassemblant dans une vue éditoriale lisible :
1. Les actualités **EODHD** (avec repli Yahoo si besoin) portant sur les **entreprises suivies** par l'utilisateur (positions du portefeuille + listes de suivi) et sur les **indices suivis** (indices configurés dans `finance_sync_preferences` + indices présents en watchlist, avec repli sur les grands indices `major`).
2. Les articles de **presse financière et boursière** récupérés via **SearXNG** (sites spécialisés bourse/finance/économie), avec un **filtrage strict anti-pages d'accueil / rubriques vides / fiches de cours nues** afin de ne retenir que de vrais articles datés et informatifs.
3. Un fonctionnement **économe en crédits EODHD** (cache SQLite par ticker + cache d'édition par utilisateur) et **100 % compatible Mode Hors-Ligne** (`Local-DB-First`).

## 2. Deltas de Spécification (`specs/04-finance-data-screener-dossier.md`)

### ADDED
- **Section « Le Journal de la Bourse » (`finance_journal.py`, `FinanceJournalPanel`)** :
  - **Périmètre suivi isolé par `user_id`** :
    - *Entreprises suivies* : union dédupliquée des titres détenus en portefeuille (`finance_user_portfolio_holdings`) et des titres des listes de suivi (`finance_user_watchlists` / `finance_user_watchlist_items`, resynchronisées depuis PostgreSQL si nécessaire), avec conservation de la provenance (`portfolio`, `watchlist`, noms de listes).
    - *Indices suivis* : indices configurés dans `finance_sync_preferences.index_codes` (complétés par tout indice `.INDX` / `^...` suivi en watchlist), avec repli sur les indices `major` de `INDEX_DEFINITIONS` si aucune préférence n'est définie.
  - **Collecte multi-sources & maîtrise du quota** :
    - *EODHD `/api/news`* (repli Yahoo Finance) : réutilise en priorité le cache SQLite `finance_raw_snapshots` (`snapshot_type="news"`, TTL 6 h) ; lors d'une actualisation en ligne, rafraîchit au maximum un budget borné de tickers (ex. 12 entreprises prioritaires portefeuille/watchlists + jusqu'à 6 indices suivis, concurrence bornée `Semaphore(4)`, timeout explicite 12 s) et conserve le sentiment EODHD (`polarity`, `pos`, `neu`, `neg`), les tags et la date de publication.
    - *SearXNG Presse Financière & Boursière* : exécute des requêtes ciblées (`categories="news"`, `time_range="week"` / `"day"`, timeout 10 s) sur l'actualité boursière générale, les grands indices suivis et des médias financiers/boursiers reconnus (Les Échos, Zonebourse, Boursorama, Investir, Le Revenu, BFM Bourse, La Tribune, Reuters, Bloomberg, Financial Times, MarketWatch, CNBC, Yahoo Finance).
  - **Filtrage strict anti-pages d'accueil / pages vides (`is_valid_journal_article`)** :
    - Réutilise `is_landing_or_index_url` et `looks_like_article_url` de `blog.py` et rejette en plus les URL boursières non-éditoriales : racines de domaines, pages de cotation/fiche valeur (`/cours/`, `/cotation/`, `/quote/`, `/symbol/`, `/stock/`, `/chart/`, `/palmares/`, `/direct-bourse/`, `/live/` sans slug d'article daté ou identifiant numérique), pages de recherche/pagination (`?s=`, `?q=`, `?page=`), ainsi que les résultats sans titre éditorial substantiel (`len(title) < 20`) ou au titre purement générique (ex. nom du site seul, « Bourse en direct », « Accueil »).
    - Déduplication canonique par URL normalisée (hors paramètres de suivi `utm_*`) et par empreinte de titre normalisé.
  - **Contrats API** :
    - `GET /api/finance/journal` : retourne l'édition courante du Journal pour l'utilisateur authentifié (`generated_at`, `from_cache`, `offline`, `followed_companies`, `followed_indices`, `sections`: `companies_news`, `indices_news`, `press_news`, `stats`, `warnings`). En Mode Hors-Ligne, retourne immédiatement le cache SQLite (`__JOURNAL__:{user_id}`) ou reconstruit depuis les snapshots `"news"` locaux existants avec `0` appel réseau sortant.
    - `POST /api/finance/journal/refresh` : protégé par `require_online_mode` (`HTTP 503 OFFLINE_MODE` hors-ligne), force une nouvelle collecte EODHD + SearXNG, met à jour le cache SQLite `__JOURNAL__:{user_id}` sans écraser les articles précédents si une source est temporairement vide/en erreur, et retourne la nouvelle édition.
  - **Interface UI (`FinanceJournalPanel` dans `FinanceModal`)** :
    - Nouvel onglet principal **« Journal de la Bourse »** (clé `journal`, icône `Newspaper`) dans le groupe *Marchés* de la barre latérale Finance.
    - Présentation éditoriale structurée en 3 rubriques filtrables (**Presse Financière & Marchés**, **Mes Entreprises suivies**, **Mes Indices suivis**) + vue combinée **Toute l'édition**, filtres par sentiment EODHD (`Positif / Neutre / Négatif`), par entreprise/indice suivi, recherche instantanée, clic sur une pastille ticker pour ouvrir le Dossier de l'action dans Finance, liens externes sécurisés (`rel="noopener noreferrer"`), et bouton **« Actualiser l'édition »** désactivé automatiquement en Mode Hors-Ligne.
  - **Critères d'Acceptation Vérifiables** :
    - Les URL de pages d'accueil (`https://www.boursorama.com/`, `https://www.zonebourse.com/bourse/actions/`), pages de cours (`/cours/1rPAI/`, `/quote/AAPL`) et pages rubriques génériques sont systématiquement rejetées par le filtre du Journal, tandis que les vrais articles datés/slugs détaillés sont conservés.
    - Un utilisateur ne voit que les entreprises de **son** portefeuille et de **ses** watchlists (isolation `user_id`).
    - En Mode Hors-Ligne, `GET /api/finance/journal` répond `200` depuis le cache local sans aucun appel réseau sortant et `POST /api/finance/journal/refresh` répond `503` (`OFFLINE_MODE`).
    - Un clic sur un ticker dans une dépêche *Mes Entreprises suivies* ouvre directement le Dossier du titre dans `FinanceModal`.

### MODIFIED
- **`specs/04-finance-data-screener-dossier.md`** : ajout de `finance_journal.py`, `GET /api/finance/journal` et `POST /api/finance/journal/refresh` dans le tableau des endpoints et la liste des routes gardées en Mode Hors-Ligne.

### REMOVED
- Aucune suppression.

## 3. Décisions Validées (One-Way Doors)
- **Zéro migration DB** : persistance du cache d'édition dans `finance_raw_snapshots` (`symbol="__JOURNAL__:{user_id}"`, `snapshot_type="bourse_journal"`) et réutilisation des snapshots `"news"` par ticker dans `finance_warehouse.db`.

## 4. Découpage & Suivi des Tranches

- [x] **T1 — Moteur backend `finance_journal.py` + routes `/api/finance/journal*` + tests unitaires & offline**
  `[Two-Way] · [Runtime] · [~350 lines / 3 files] · [Seams checked: N/A]`
  - Créer `backend/app/finance_journal.py` (résolution univers suivi par `user_id`, collecte EODHD/Yahoo cachée + budgetée, collecte SearXNG presse financière, filtre strict anti-pages d'accueil `is_valid_journal_article`, déduplication, cache SQLite `__JOURNAL__:{user_id}` + support Mode Hors-Ligne).
  - Exposer `GET /api/finance/journal` et `POST /api/finance/journal/refresh` dans `backend/app/routers/finance.py`.
  - Ajouter `backend/tests/test_finance_journal.py` (filtrage anti-pages d'accueil / pages de cours, isolation `user_id`, agrégation entreprises + indices suivis + SearXNG, comportement Mode Hors-Ligne `200` cache / `503` refresh).

- [x] **T2 — Client API & interface éditoriale « Le Journal de la Bourse » (`FinanceJournalPanel`)**
  `[Two-Way] · [Runtime] · [~380 lines / 4 files] · [Seams checked: N/A]`
  - Créer `frontend/lib/finance-journal-api.ts` (types stricts + appels `fetchFinanceJournal` / `refreshFinanceJournal`).
  - Créer `frontend/components/finance-journal-panel.tsx` et `frontend/components/finance-journal-panel.module.css` (mise en page éditoriale claire, rubriques *Presse Financière*, *Mes Entreprises*, *Mes Indices*, filtres rubrique/sentiment/ticker/recherche, badges sentiment EODHD, clic ticker → ouverture Dossier, état Mode Hors-Ligne).
  - Brancher l'onglet principal **« Journal de la Bourse »** (`journal`) dans le groupe *Marchés* de `frontend/components/finance-modal.tsx`.
  - Vérifications : `npm run typecheck`, `eslint --max-warnings 0`, tests backend + fusion des deltas dans `specs/04-finance-data-screener-dossier.md` et mise à jour `HANDOFF.md`.

## 5. Journal de Preuves
- **T1** : `backend/app/finance_journal.py`, `backend/app/routers/finance.py`, `backend/tests/test_finance_journal.py` — `pytest tests/test_finance_journal.py tests/test_finance_portfolio.py tests/test_finance_offline_guards_api.py -q` → `9 passed`.
- **T2** : `frontend/lib/finance-journal-api.ts`, `frontend/components/finance-journal-panel.tsx`, `frontend/components/finance-journal-panel.module.css`, `frontend/components/finance-modal.tsx` — `eslint --max-warnings 0` et `npm run typecheck` (`tsc --noEmit`) → 0 erreur, 0 warning.

## 6. Prochaine Tranche
Aucune — plan terminé et fusionné dans `specs/04-finance-data-screener-dossier.md`.
