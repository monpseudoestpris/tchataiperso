# Plan & Delta de Spec — Alerte Dividendes du Mois (Listes de Suivi)

> **Date** : 2026-12-11 · **Spec cible** : `specs/04-finance-data-screener-dossier.md` · **Statut** : **TERMINÉ**

## 1. Delta de Spécification (`specs/04-finance-data-screener-dossier.md`)

### ADDED
- **Endpoint `GET /api/finance/dividends-upcoming`** (authentifié, isolé par `user_id`, **0 crédit API**) :
  - Paramètres : `days_ahead` (`int`, défaut `30`, borné `[1..90]`), `include_portfolio` (`bool`, défaut `false` — périmètre principal : **listes de suivi / watchlists** de l'utilisateur, avec badge `in_portfolio` informatif si le titre est aussi en portefeuille).
  - Resynchronise automatiquement le miroir SQLite `finance_user_watchlists` depuis PostgreSQL si vide/désaligné.
  - Extrait les événements dividendes à **0 crédit API** depuis les snapshots locaux (ordre de priorité) :
    1. `finance_raw_snapshots (payload_type='dividends')` : dates exactes de détachement (`ex_date`), montant par action (`value`), devise (`currency`).
    2. `finance_raw_snapshots (payload_type='fundamentals')` → `SplitsDividends` : `ExDividendDate`, `DividendDate` (`payment_date`), `ForwardAnnualDividendRate`.
    3. Repli `finance_screener_snapshots.metrics_json` : `div_ex_date`, `dividend_yield_pct` / `div_forward_yield_pct`, `div_payments_per_year`.
  - Filtre les événements dont `ex_date` **ou** `payment_date` tombe dans la fenêtre `[today, today + days_ahead]` (aujourd'hui inclus → *« qui tombent ou vont tomber dans le mois »*).
  - Si un titre a à la fois `ex_date` et `payment_date` dans la fenêtre (ou un `ex_date` passé récemment et un `payment_date` à venir dans le mois, ex. `GOOG.US` / `NDAQ.US`), retourne la prochaine échéance (`event_type`: `ex_date` | `payment_date` | `both`) en conservant les deux dates pour affichage.
  - Trie par `event_date` croissante (`days_until == 0` en tête), puis par `symbol`.

### MODIFIED
- **Modale globale d'alerte (`EarningsTodayAlertModal`)** :
  - Charge en parallèle les **résultats publiés aujourd'hui** (`scope="followed"`) et les **dividendes du mois des listes de suivi** (`GET /api/finance/dividends-upcoming?days_ahead=30`).
  - S'ouvre si au moins un événement (résultat du jour ou dividende du mois) n'a pas encore été acquitté pour la date locale courante (`localStorage` par `userId` + `todayIso`).
  - Titre adaptatif : *« Résultats du jour & Dividendes du mois »* (si les deux), *« Résultats publiés aujourd'hui »* (résultats seuls), ou *« Dividendes du mois (listes de suivi) »* (dividendes seuls).
  - Navigation par onglets (`Résultats aujourd'hui` / `Dividendes du mois`) quand les deux types sont présents.
  - Chaque ligne dividende affiche : ticker cliquable (ouvre le Dossier), nom, watchlist(s) (+ portefeuille si détenu), badge timing (`Aujourd'hui` ou `Dans X j`), type (`Détachement` / `Versement` + date FR), montant par action + devise, et rendement annuel (%).

### Critères d'Acceptation
- [ ] `GET /api/finance/dividends-upcoming` consomme **0 crédit EODHD** et isole strictement les watchlists par `user_id`.
- [ ] Les événements avec `ex_date` ou `payment_date` dans `[today, today + 30j]` (ex. `GOOG.US` versement `14/12`, `NDAQ.US` versement `18/12`, `TTE.PA` détachement `31/12`) sont retournés triés chronologiquement avec montant, devise et nom de watchlist.
- [ ] L'acquittement dans `EarningsTodayAlertModal` mémorise ensemble les résultats et dividendes vus pour le jour courant (pas de ré-ouverture intempestive au rechargement, mais ré-ouverture si un nouvel événement apparaît).
- [ ] Tests backend (`test_finance_dividend_alerts.py`) + tests frontend (`earnings-alert-storage` / `finance-earnings-calendar.test.mjs`) + `npx tsc --noEmit` verts.

## 2. Découpage en Slices
1. **Slice 1 (Backend)** : Module Sprout `backend/app/finance_dividend_alerts.py` + route `GET /api/finance/dividends-upcoming` dans `backend/app/routers/finance.py` + tests `backend/tests/test_finance_dividend_alerts.py`.
2. **Slice 2 (Frontend)** : Client API dans `frontend/lib/finance-api.ts`, extension acquittement dans `frontend/lib/earnings-alert-storage.ts`, UI onglet/section dividendes dans `frontend/components/earnings-today-alert-modal.tsx` + `.module.css`, et tests frontend.
3. **Slice 3 (Vérification & Sync)** : `pytest`, `tsc`, `node --test`, build Docker, vérification live sur les watchlists de l'utilisateur, fusion du delta dans `specs/04-finance-data-screener-dossier.md` et mise à jour `HANDOFF.md`.
