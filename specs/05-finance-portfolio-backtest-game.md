# 05 — Finance : Portefeuilles, Backtesting PIT & Jeu Finance

> Périmètre : `routers/finance_portfolio.py`, `routers/finance_backtest.py` (monté sous `/api/finance`), `routers/finance_game.py`, et services `finance_portfolio*.py`, `finance_backtest_*.py`, `finance_game.py`.

## 1. Modèles de Données

- **Portefeuilles (SQLite `finance_warehouse.db`, filtrés `user_id = ?`)** : `finance_user_portfolios`, `finance_user_portfolio_holdings`.
- **Backtesting** :
  - PostgreSQL (`models.py`) : `finance_backtest_strategies` (`user_id`, `CASCADE`).
  - SQLite (`finance_backtest_store.py`) : `finance_backtest_runs` (résultats persistés par `user_id`) + miroir local `finance_user_backtest_strategies`.
- **Jeu Finance (SQLite, filtrés `user_id = ?`)** : `finance_game_profiles`, `finance_game_rounds`.

## 2. Contrats d'Endpoints (tous `current_user` + isolation `user_id`)

| Sous-domaine | Méthode & Chemin | Rôle |
| --- | --- | --- |
| Portefeuilles | `GET/POST /api/finance/portfolios`, `GET/PATCH/DELETE /{portfolio_id}`, `POST /{portfolio_id}/holdings`, `PATCH/DELETE /holdings/{holding_id}` | CRUD portefeuilles et lignes (positions). |
| Portefeuilles | `GET /snapshot`, `POST /sync-prices`, `POST /optimize` | Valorisation consolidée, rafraîchissement cours, optimisation mathématique (`finance_portfolio_optimizer.py`). |
| Conseiller & Architecte | `POST /advisor/{overview,simulate,apply,ask}`, `GET/POST /builder/{catalog,preview-count,generate,apply}`, `POST /strategist/chat` | Diagnostic/simulation IA, comptage éligible live (0 crédit EODHD), construction multi-critères (14 critères, seuils Uncle/IH/Piotroski/Quality/Health, politique dividendes) et application transactionnelle. |
| Backtesting | `GET /api/finance/backtest/metadata`, `POST .../import-screener` | Métadonnées des facteurs PIT/techniques et import de filtres screener. |
| Backtesting | `POST /api/finance/backtest/run`, `POST .../sweep`, `POST .../inspect` | Exécution simulation simple, balayage paramétrique 2D et inspection d'un signal/date. |
| Backtesting | CRUD `/api/finance/backtest/strategies*`, `GET/DELETE /api/finance/backtest/runs*` | Sauvegarde des stratégies et historique des runs. |
| Jeu Finance | `GET /api/finance/game/state`, `POST /rounds`, `GET /rounds/{id}`, `POST /rounds/{id}/{position,step,close,finish}`, `POST /reset` | Simulation de trading pas à pas avec clôture automatique des rounds actifs abandonnés. |

## 3. Règles Métier & Cas Limites

- **Portefeuilles & Générateur (`finance_portfolio_builder.py`, `finance_portfolio_generator_filters.py`)** :
  - Chargement de l'univers trié par `has_fundamentals DESC, market_cap DESC LIMIT 5000` incluant `ih_score` et `scores_json` (`uncle_stock_score`, `quality_score`, `financial_health_score`, `value_score`).
  - Scoring composite sur 14 critères (0–100, incluant `uncle_stock_score`, `ih_score`, `quality_health_score`), seuils qualité minimums (`min_uncle_score`, `min_ih_score`, `min_piotroski_f`, `min_quality_score`, `min_financial_health_score`, `min_value_score`, `min_mos_pct`, `max_pe_ttm`), raccourci géographique `"europe"` (`eurozone + europe_ex_euro`), politique dividendes `any | dividend | no_dividend` (`no_dividend_strict` 0 % ou `≤ 1 %`, `target_dividend_yield_pct`), exclusions manuelles `exclude_symbols`, comptage temps réel `POST /builder/preview-count` et application transactionnelle sur `finance_user_portfolio_holdings`.
  - Exposé côté UI via un onglet principal dédié `portfolio_generator` (*Générateur*) dans `FinanceModal` et un 3e sous-onglet `generator` dans `FinancePortfolioPanel` (`FinancePortfolioGenerator`).
- **Backtesting Point-in-Time (`ADR-0012`, `finance_backtest_engine.py`, `finance_backtest_factors.py`)** :
  - Isolation environnement avant import `vectorbtpro` : force `VBT_DOTENV_PATH=/dev/null` et `NUMBA_CACHE_DIR=/tmp/clair_numba_cache`.
  - **Fallback autonome** : si `vectorbtpro` n'est pas installé, exécution sur moteur vectorisé NumPy/Pandas (`_fallback_target_weights_sim`).
  - **Zéro look-ahead** : pré-chauffage de 420 jours avant `[start_date, end_date]`, exécution par défaut sur `next_open`, et alignement `merge_asof` des séries fondamentales/valorisations/scores (`FUNDAMENTAL_PIT_FIELDS` via `get_annual_computed_rows_bulk`) sur `filing_date ?? (period_date + annual_lag_days)`.
  - **AST Hybride sans `eval` (`finance_backtest_ast.py`)** : lexer/parseur dédié combinant opérateurs arithmétiques/booléens, indicateurs techniques (`sma`, `ema`, `rsi`, `obv`, `williams_r`, etc.) et séries fondamentales PIT (incluant `iv_summary_unclestock`, décotes `mos_*_pct`, scores Uncle Stock/IH/FS-Score).
- **Jeu Finance (`finance_game.py`)** :
  - Capital initial `10_000`, timeframes `day/week/month`, horizons `1w..5y`, univers `all/index/watchlist/symbol`.
  - Dates synthétiques exposées au joueur (anti-spoil sur le titre/la période réelle), sorties intrabar Stop-Loss / Take-Profit évaluées via `evaluate_intrabar_exit`.

## 4. Critères d'Acceptation Vérifiables

- [ ] Un backtest avec facteur fondamental PIT n'utilise jamais un chiffre publié après la date de décision (`filing_date ?? period_date + annual_lag_days`).
- [ ] Une expression AST invalide ou contenant du code Python arbitraire est rejetée par le parseur sans jamais appeler `eval`/`exec`.
- [ ] En l'absence de `vectorbtpro`, `POST /api/finance/backtest/run` bascule proprement sur le moteur NumPy/Pandas sans erreur 500.
- [ ] Dans le Jeu Finance, un round actif ne révèle ni le nom réel ni les dates calendaires exactes avant `finish`, et un SL/TP touché en intrabar déclenche la sortie au prix cible.
- [ ] Un utilisateur ne peut accéder qu'à ses propres portefeuilles, stratégies, runs et rounds (`user_id = ?`).
