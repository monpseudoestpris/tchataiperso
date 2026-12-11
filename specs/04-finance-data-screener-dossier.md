# 04 — Finance : Entrepôt, Screener, Dossier, Scores & Valorisations

> Périmètre : `routers/finance.py`, `routers/finance_saved_screeners.py` (monté sous `/api/finance`), `finance_warehouse.py`, `finance_annual_store.py`, `finance_provider.py`, `finance_eodhd_usage.py`, `finance_funds.py`, `finance_screener*.py`, `finance_scores.py`, `finance_intrinsic.py`, `finance_dossier.py`, `finance_buy_levels.py`, `finance_chat_tools.py`.

## 1. Modèles de Données (Stockage Dual `ADR-0001`)

- **SQLite WAL (`finance_warehouse.db`, données marché partagées)** : `finance_instruments`, `finance_index_constituents`, `finance_exchange_symbols`, `finance_eod_bars`, `finance_fundamental_facts`, `finance_raw_snapshots`, `finance_screener_snapshots` (`METRICS_SCHEMA_VERSION = 13`), `finance_screener_technicals`, `finance_annual_computed` (`ANNUAL_COMPUTED_SCHEMA_VERSION = 4`), `finance_fundamentals_queue`, `finance_sync_preferences`, `finance_sync_runtime_state`, `finance_eodhd_daily_usage`, `finance_earnings_calendar`, `finance_insider_transactions`, `finance_manager_13f_holdings`, `finance_debug_uncle_stock_checks`.
- **SQLite (données utilisateur)** : `finance_ai_analyses` + miroirs locaux `finance_user_watchlists`, `finance_user_watchlist_items`, `finance_user_saved_screeners`.
- **PostgreSQL (`models.py`, toutes `user_id` + `CASCADE`)** : `finance_watchlists`, `finance_watchlist_items` (unique `(list_id, symbol)`), `finance_custom_indicators`, `finance_saved_screeners` (unique `(user_id, seed_key)`, soft-delete `is_deleted`), `finance_stock_news`, `finance_quarterly_reports`, `finance_stock_moats`.

## 2. Contrats d'Endpoints (`/api/finance/*`)

| Catégorie | Endpoints principaux | Notes & Accès |
| --- | --- | --- |
| Marché & Historique | `GET /details`, `/statements`, `/annual-history`, `/dividends*`, `/indices*`, `/commodities`, `/catalog/{search,exchanges}`, `/funds/{eufund,search}`, `/sectors/heatmap`, `/markets/overview` | `GET /annual-history` lit `finance_annual_computed` en < 5 ms (calcul lazy 0 crédit API). |
| Synchronisation & Mutations Entrepôt | `POST /catalog/exchanges/sync`, `PUT /sync-preferences`, `POST /sync-preferences/{run,upgrade-eodhd,run-source,ensure-counts}`, `POST /earnings-calendar/sync`, `POST /insiders/sync`, `POST /thematic/managers/sync-13f`, `POST /screener/{rebuild,hydrate,hydrate-bars,etf-exchanges/load}`, `POST /fundamentals-queue/{boost,run}` | Toutes protégées par `require_admin`. |
| Screener & File | `GET /screener/meta`, `POST /screener/{query,export-watchlist}`, `GET /screener/etf-exchanges`, `GET /fundamentals-queue`, CRUD `/screener/saved-filters*` (dont `reorder`, `restore-defaults`) | Filtrage et classement libre sur ~115 champs & 31 scores ; ~30 276 symboles indexés. |
| Dossier & IA | `GET /dossier`, `POST /dossier/{analyze,expert}`, `GET /experts`, `GET/DELETE /ai-history*`, CRUD `/watchlists*`, `/indicators*`, `/news*`, `/reports*` (dont `/{id}/file`, `/{id}/visual-doc`), `/moat*` | Données utilisateur isolées par `user_id`. |
| Thématiques & Debug | `GET /peers`, `GET /thematic/{reits,holdings,managers}`, `POST /thematic/managers/sync-13f`, `GET/POST /earnings-calendar*`, `GET/POST /insiders*`, `/debug/{uncle-stock,fundamentals}` | Contrôles croisés Uncle Stock persistés par `user_id`. |
| Outils Tchat | `finance_chat_tools.py` + `finance_write_tools.py` | 9 outils lecture + 6 outils écriture exposés au LLM dans le tchat. |

## 3. Règles Métier & Cas Limites

- **Pipeline EODHD-first & Budget (`ADR-0005`)** : repli Yahoo via `finance_provider.py` avec fusion non destructive (`merge_financial_stats`). Barème crédits EODHD : `eod`/`div`/`calendar` = 1, `news`/`sentiments` = 5, `fundamentals`/`insider-transactions`/`historical-market-cap` = 10, `eod-bulk-last-day` = 100. Quota vérifié via `/api/user` (0 crédit, cache 60 s). Budget quotidien file fondamentaux stocké dans `__FUNDAMENTALS_BUDGET__` (défaut 10 % de `daily_limit`, coût léger 11 calls/titre).
- **31 Scores Uncle Stock (`finance_scores.py`)** : calculés en modes `unclestock` et `corrected` (Altman Z borné `[-50, 50]`, Ohlson O-Score normalisé `assets_ref_usd / 500.0`, Beneish, Dechow, Montier, Piotroski, Mohanram, Levermann, Quality, Financial Health, Value, Uncle Stock Score, Greenblatt, O'Shaughnessy VC3, Pim van Vliet, ERP5, Slater, Trap, etc.).
- **13 Valorisations Intrinsèques (`finance_intrinsic.py`)** : moyenne pondérée sur 13 modèles en mode `unclestock` (poids max 30 incluant `current_price` poids 1) ou 12 en mode `corrected` (poids max 29). Un modèle en échec/négatif vaut `0 €` tout en gardant son poids au dénominateur (anti-Value Trap) ; `mos` borné `[-900 %, +99.9 %]`.
- **IH Score (`finance_dossier.py`)** : `ROCE ≥ 18 %`, `Semi-volatilité ≤ 18 %`, société sans dette = `1,0`, 7 critères de Tendance sans biais `i == 0`.
- **Qualité de données** : `normalize_split_adjusted_bars` neutralise les glitches `0.0001` et RTO extrêmes ; `resolve_eod_dividend_yield_pct` écarte les dividendes pré-split ; `div_forward_yield_pct` plafonné à `35 %` ; `growth_rate` borné `[-95 %, +200 %]`.
- **Niveaux d'achat (`finance_buy_levels.py`)** : clustering de pivots swing (`tolerance_pct = 0.015`) sur 4 timeframes (`day/week/month/quarter`), batch borné à `_MAX_BATCH_SYMBOLS = 10`.
- **Graphiques fondamentaux & valorisations** : 30 métriques fondamentales (Annuel/Trim./TTM), 15 séries de valorisation intrinsèque superposables (`Valeur` ou `Décote %`, bornée `[-900 %, +99.9 %]`) et 17 scores historiques en panneau dédié, calculés à 0 crédit API depuis SQLite (`finance_annual_computed` + point `TTM` courant si des comptes intermédiaires post-clôture existent). Les séries historiques annuelles normalisent les divisions/attributions gratuites non rétro-ajustées (sans double-ajuster les titres déjà retraités), ancrent `ref_price` après la clôture fiscale (`>= period_date + 90 j`, sans *look-ahead*), et invalident le cache si `fundamentals_updated_at > computed_at`.
- **Calendrier des résultats (`finance_earnings_calendar.py`)** : filtrable jusqu'à `±1 an` (`J-365 → J+365`, `limit ≤ 1000`, synchro EODHD admin `days_back/days_ahead ∈ [0..365]`), portée `followed` (`portefeuille ∪ watchlists ∪ grands indices`), exposition de `watchlist_names` isolée par `user_id` avec resync PG→SQLite, et modale d'alerte globale (`EarningsTodayAlertModal`) au chargement de l'app pour les publications du jour même (acquittement journalier par utilisateur en `localStorage`).

## 4. Critères d'Acceptation Vérifiables

- [ ] `GET /api/finance/annual-history?symbol=...` ne consomme aucun crédit EODHD, recalcule automatiquement si `schema_version < 4` ou `fundamentals_updated_at > computed_at`, et ajoute un point final `fiscal_year = "TTM"` aligné sur le Dossier dès que des comptes trimestriels/semestriels post-clôture existent.
- [ ] Un utilisateur ne peut ni lire ni modifier les watchlists, screeners sauvegardés, indicateurs, moats, rapports ou analyses IA d'un autre utilisateur (`404`).
- [ ] En mode `unclestock`, un modèle de valorisation intrinsèque négatif est compté `0 €` dans la synthèse sans retirer son poids du dénominateur ; `mos` reste dans `[-900, 99.9]`.
- [ ] Les glitches de cours (`0.0001`) et rendements dividendes aberrants (`> 35 %`) sont neutralisés avant le calcul des scores et de la volatilité.
- [ ] Toutes les routes de synchronisation et de mutation de l'entrepôt partagé (`catalog/exchanges/sync`, `sync-preferences/*`, `earnings-calendar/sync`, `insiders/sync`, `thematic/managers/sync-13f`, `screener/{rebuild,hydrate,hydrate-bars,etf-exchanges/load}`, `fundamentals-queue/{boost,run}`) retournent `403` pour un non-admin.
- [ ] Si le miroir SQLite `finance_user_watchlists` est vide ou désaligné par rapport aux listes PostgreSQL d'un utilisateur, la lecture des watchlists le resynchronise automatiquement.
