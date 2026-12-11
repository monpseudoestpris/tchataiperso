# Plan — Finance : Filtre Résultats ±1 an & Modale d'Alerte Jour Même (Watchlists)

- **Créé le** : 2026-12-10
- **Statut** : TERMINÉ

---

## 1. Demande & Objectif Vérifiable

**Demande utilisateur** :
> « Dans la partie finance, dans la partie résultats faut que je puisse filtrer sur +- un an, et que j'ai une modale qui s'affiche dans l'app quand j'ai un résultat qui sort le jour même sur une action que je suis dans une de mes listes. »

**Objectifs vérifiables** :
1. Dans l'onglet **Résultats** du module Finance (`FinanceEarningsCalendarPanel`), l'utilisateur peut filtrer les publications sur une plage allant jusqu'à **±1 an** (`J-365` à `J+365`), via des presets rapides (`7j`, `30j`, `90j`, `+1 an`, `Publiés 14j`, `Passés 1 an`, `±1 an`) **et** deux sélecteurs de dates personnalisés `Du` / `Au` bornés à `[J-365, J+365]`, avec filtre de statut (`Tous / À venir / Publiés`) et synchronisation EODHD optionnelle sur `±1 an` (pour les admins).
2. À l'ouverture de l'application (`ChatApp`), lorsqu'au moins une action suivie dans l'une des **watchlists** de l'utilisateur connecté  ou dans le portefeuille ou dans l'un des grands indices  publie ses résultats **le jour même** (date locale du navigateur), une **modale dédiée** s'affiche automatiquement (0 crédit EODHD, lecture SQLite locale) avec la liste des titres concernés, le nom de leurs listes (`watchlist_names`), le moment de séance, le BPA estimé/publié, et des raccourcis directs vers la fiche titre ou l'onglet Calendrier.
3. Une fois fermée par l'utilisateur, la modale ne réapparaît plus durant la même journée pour les mêmes titres (acquittement journalier par utilisateur en `localStorage`), mais réapparaît si un nouveau titre publiant aujourd'hui est ajouté à une liste ou le lendemain.

---

## 2. Deltas de Spécification (`specs/04-finance-data-screener-dossier.md`)

> À relire depuis le disque après validation/édition utilisateur avant d'écrire les tests et le code, puis à fusionner dans [specs/04-finance-data-screener-dossier.md](file:///home/chabert/Projets/tchataiperso/specs/04-finance-data-screener-dossier.md) une fois toutes les tranches vérifiées.

### `MODIFIED` — Endpoints & Service Calendrier des Résultats (`/api/finance/earnings-calendar*`)
- `GET /api/finance/earnings-calendar` :
  - Chaque item retourné inclut désormais `watchlist_names: list[str]` (noms des watchlists de l'utilisateur contenant le titre, sur le modèle de `portfolio_names`), strictement isolé par `user_id`.
  - Supporte la portée additionnelle `scope=followed` (union `in_portfolio OR in_watchlist OR in_indices`) triée par priorité `Portefeuille > Watchlists > Grands indices` (puis capitalisation décroissante).
  - Si le miroir SQLite `finance_user_watchlists` est vide/désaligné par rapport aux watchlists PostgreSQL de l'utilisateur, la route resynchronise le miroir avant de calculer la vue.
  - Plafond `limit` porté à `1000` (défaut `300`) pour absorber les fenêtres jusqu'à `±1 an`.
  - Tri des items : décroissant par `report_date` quand `status == "reported"` ou quand la fenêtre est entièrement passée (`to_date < today`) ; chronologique croissant sinon.
- `POST /api/finance/earnings-calendar/sync` (toujours protégé `require_admin`) :
  - Bornes étendues à `days_back ∈ [0, 365]` et `days_ahead ∈ [1, 365]` (défauts inchangés : `14` et `90` pour la synchro rapide 1 crédit).

### `ADDED` — Filtre temporel `±1 an` (Onglet Résultats)
- L'onglet **Résultats** expose les fenêtres rapides : `7 jours`, `30 jours`, `90 jours`, `+1 an`, `Publiés (14j)`, `Passés (1 an)`, `±1 an` (`J-365 → J+365`), ainsi que deux champs date `Du` / `Au` bornés à `[J-365, J+365]`.
- Sur les fenêtres mixtes (`±1 an` ou plage personnalisée), un filtre de statut (`Tous`, `À venir`, `Publiés`) permet d'affiner sans changer les dates.
- Les badges `Watchlist` affichent le nom de la liste (`watchlist_names[0]`, plus compteur `+N` si le titre appartient à plusieurs listes).
- Un bouton d'action secondaire permet aux administrateurs de lancer une synchronisation EODHD étendue `±1 an` (`days_back=365, days_ahead=365`, 1 crédit) en plus de la synchro rapide `J-14 → J+90`.

### `ADDED` — Modale d'alerte « Résultats du jour » dans l'application
- Un composant autonome (`EarningsTodayAlertModal`) monté dans `ChatApp` interroge silencieusement `GET /api/finance/earnings-calendar?scope=followed&from_date=<YYYY-MM-DD>&to_date=<YYYY-MM-DD>&status=all&limit=100` (date locale du navigateur, 0 crédit API) une fois l'utilisateur authentifié.
- Si au moins un titre suivi dans une watchlist, dans le portefeuille ou dans l'un des grands indices publie aujourd'hui et n'a pas déjà été acquitté pour ce `(user_id, YYYY-MM-DD)` :
  - Affiche une modale accessible (`role="dialog"`, `aria-modal="true"`, fermeture par `Escape` ou clic extérieur) avec onglets de filtrage rapide (`Tous`, `Portefeuille`, `Watchlists`, `Grands indices`) et liste des titres : ticker, société, badges `Portefeuille`, noms des watchlists (`watchlist_names`), badges indices (`indices`), horaire (`Avant ouv.` / `Après clôt.` / `Horaire N/C`), BPA estimé (ou publié + surprise %).
  - Propose en un clic : **Ouvrir la fiche** (ouvre `FinanceModal` sur le titre), **Voir le calendrier** (ouvre `FinanceModal` sur l'onglet `earnings`) et **Compris / Fermer**.
- **Cas limites & non-intrusion** :
  - Acquittement mémorisé en `localStorage` sous `clair_earnings_alert_dismissed:<userId>:<YYYY-MM-DD>` avec la liste des symboles vus (encapsulé en `try/catch` pour tolérer tout stockage bloqué).
  - Si un nouveau titre publiant aujourd'hui apparaît dans les watchlists le même jour, la modale s'affiche à nouveau.
  - En cas d'erreur réseau ou de base vide, échec silencieux (aucun toast d'erreur parasite à l'ouverture de l'app).

### Critères d'Acceptation Vérifiables
- [ ] `GET /api/finance/earnings-calendar?scope=watchlist&from_date=J-365&to_date=J+365` retourne les publications passées et futures sur ±1 an avec `watchlist_names` peuplé et isolé par `user_id`.
- [ ] `POST /api/finance/earnings-calendar/sync` accepte `days_back=365, days_ahead=365` (et reste `403` pour un non-admin).
- [ ] L'onglet Résultats permet de sélectionner `±1 an`, `+1 an`, `Passés (1 an)` ou une plage `Du`/`Au` bornée à `[J-365, J+365]`, et affiche le nom des listes.
- [ ] Quand une action d'une watchlist de l'utilisateur publie aujourd'hui, la modale d'alerte s'affiche dans l'app, permet d'ouvrir la fiche ou le calendrier, et ne se ré-affiche pas après fermeture le même jour pour les mêmes titres.
- [ ] Un utilisateur B ne voit jamais les watchlists ni les alertes de l'utilisateur A.

---

## 3. Décisions Validées (One-Way Doors)

- **Aucun One-Way Door** : aucun changement de schéma SQL (réutilisation complète de `finance_earnings_calendar`, `finance_user_watchlists`, `finance_user_watchlist_items`). Ajout purement rétrocompatible de `watchlist_names` dans la réponse JSON.
- **Périmètre de la modale** : couvre les **watchlists**, le **portefeuille** et les **grands indices** (`scope=followed`), triés par priorité `Portefeuille > Watchlists > Grands indices`.

---

## 4. Découpage & Suivi des Tranches

- [x] **T1 — Backend : fenêtre ±1 an, `watchlist_names`, `scope=followed` et auto-resync watchlists**
  `[Two-Way] · [Runtime] · [~120 lines / 3 files] · [Seams checked: Yes]`
  - `backend/app/finance_earnings_calendar.py` : helper `_load_user_watchlist_symbol_names` (en préservant `_load_user_watchlist_symbols` importé par `finance_insiders.py`), champ `watchlist_names` sur les items, bornes sync `days_back/days_ahead` jusqu'à `365`, `limit` max `1000`, tri adapté aux plages passées.
  - `backend/app/routers/finance.py` : resync PG→SQLite des watchlists sur `GET /earnings-calendar` (si besoin), `limit <= 1000`, bornes `POST /earnings-calendar/sync` portées à `365`.
  - `backend/tests/test_finance_earnings_calendar.py` : tests unitaires + REST couvrant ±1 an, `watchlist_names`, isolation utilisateur et jour même.

- [x] **T2 — Frontend : filtre temporel ±1 an (presets + dates libres) dans l'onglet Résultats**
  `[Two-Way] · [Runtime] · [~220 lines / 4 files] · [Seams checked: Yes]`
  - `frontend/lib/finance-api.ts` : ajout de `watchlist_names?: string[]` sur `EarningsCalendarItem` et portée `"followed"`.
  - `frontend/components/finance-earnings-calendar.tsx` + `frontend/components/finance-earnings-calendar.module.css` : presets étendus (`±1 an`, `+1 an`, `Passés 1 an`, etc.), inputs `Du` / `Au` bornés à `[J-365, J+365]`, filtre de statut sur plages mixtes, affichage des noms de watchlists, bouton secondaire « Synchro ±1 an » (admin).
  - `frontend/tests/finance-earnings-calendar.test.mjs` : couverture des nouveaux presets/bornes et `watchlist_names`.

- [x] **T3 — Frontend : modale d'alerte globale « Résultats du jour » dans l'app**
  `[Two-Way] · [Runtime] · [~280 lines / 4 files] · [Seams checked: Yes]`
  - Module Sprout `frontend/components/earnings-today-alert-modal.tsx` + `frontend/components/earnings-today-alert-modal.module.css` + `frontend/lib/earnings-alert-storage.ts` : détection silencieuse au chargement authentifié (`scope=followed`), acquittement journalier par utilisateur (`localStorage`), filtrage par catégorie (`Tous / Portefeuille / Watchlists / Grands indices`), liste des titres du jour avec listes/horaire/BPA et actions directes (Fiche / Calendrier / Fermer).
  - `frontend/components/chat-app.tsx` : montage chirurgical de `<EarningsTodayAlertModal />` (+7 lignes) relié à `openFinanceModal`.
  - `frontend/tests/finance-earnings-calendar.test.mjs` : tests d'intégration et de structure.

---

## 5. Journal de Preuves

- **T1 (Backend)** :
  - Fichiers : `backend/app/finance_earnings_calendar.py`, `backend/app/routers/finance.py`, `backend/tests/test_finance_earnings_calendar.py`.
  - Commande : `cd backend && PYTHONPATH=. .venv/bin/pytest -q tests/test_finance_earnings_calendar.py tests/test_finance_insiders.py tests/test_security_audit_t1.py` → **`14 passed`**.
- **T2 & T3 (Frontend)** :
  - Fichiers : `frontend/lib/finance-api.ts`, `frontend/lib/earnings-alert-storage.ts`, `frontend/components/finance-earnings-calendar.tsx`, `frontend/components/finance-earnings-calendar.module.css`, `frontend/components/finance-modal.tsx`, `frontend/components/earnings-today-alert-modal.tsx`, `frontend/components/earnings-today-alert-modal.module.css`, `frontend/components/chat-app.tsx`, `frontend/tests/finance-earnings-calendar.test.mjs`.
  - Commandes :
    - `cd frontend && npx tsc --noEmit` → **0 erreur**.
    - `cd frontend && npx eslint components/finance-earnings-calendar.tsx components/earnings-today-alert-modal.tsx lib/earnings-alert-storage.ts lib/finance-api.ts` → **0 erreur, 0 warning**.
    - `cd frontend && node --test tests/finance-earnings-calendar.test.mjs` → **`5/5 pass`**.

---

## 6. Prochaine Tranche

Aucune — plan **TERMINÉ** et deltas fusionnés dans [specs/04-finance-data-screener-dossier.md](file:///home/chabert/Projets/tchataiperso/specs/04-finance-data-screener-dossier.md).
