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
| Portefeuilles | `GET/POST /api/finance/portfolios`, `GET/PATCH/DELETE /{portfolio_id}`, `POST /{portfolio_id}/holdings`, `PATCH/DELETE /holdings/{holding_id}` | CRUD portefeuilles et lignes (positions) avec sauvegarde JSON automatique dans `FINANCE_BACKUP_DIR`. |
| Portefeuilles | `GET /snapshot` (`?seed_example=true`), `POST /seed-example`, `POST /sync-prices`, `POST /optimize` | Valorisation consolidée (et création one-shot d'un `PEA Exemple` TotalEnergies/LVMH/Air Liquide au premier accès), rafraîchissement cours, optimisation mathématique (`finance_portfolio_optimizer.py`). |
| Sauvegarde JSON | `GET /api/finance/portfolios/export`, `POST /api/finance/portfolios/import-json` | Téléchargement JSON complet (`attachment` + `nosniff`, 100 % des champs poches + positions) et réimportation/fusion idempotente (`merge | replace`, compatible aussi `data/finance_backups/latest.json`), 100 % actifs en Mode Hors-Ligne (`finance_portfolio_backup_io.py`). |
| Import Multi-Sources | `POST /api/finance/portfolios/import-screenshot/analyze`, `POST /{portfolio_id}/holdings/bulk` | Analyse multi-sources (0 à 10 fichiers : captures PNG/JPEG/WebP ≤ 10 Mo, PDF ≤ 15 Mo/30 p., Word `.doc`/`.docx` ≤ 15 Mo, `.txt`/`.csv` ≤ 2 Mo + `raw_text` collé ≤ 120 000 car.), `sources_summary` par source, déduplication & cumul d'aperçu, résolution `finance_exchange_symbols` et import groupé `merge | replace` (`finance_portfolio_import_sources.py`, `finance_portfolio_screenshot_import.py`). |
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
- **Sauvegarde Automatique Hôte, Restauration & Durcissement SQLite (`finance_user_backup.py`, `FINANCE_BACKUP_DIR`)** :
  - Chaque mutation réussie sur les portefeuilles/positions (`routers/finance_portfolio.py`) ou sur les listes de suivi (`_backup_user_watchlists_to_warehouse` dans `routers/finance.py`), ainsi que la pré-synchro nocturne (`finance_funds.py`), déclenche `backup_finance_user_tables_json` vers `settings.resolved_finance_backup_dir` (bind-mount `./data/finance_backups:/app/finance_backups`, ignoré par Git).
  - Produit de façon atomique (`tmp` + `fsync` + `os.replace`) `latest.json`, `latest.prev.json` et `history/finance_user_backup_<timestamp>.json` (rétention glissante de 30 versions), couvrant les 6 tables canoniques `finance_sync_preferences`, `finance_user_watchlists`, `finance_user_watchlist_items`, `finance_user_portfolios`, `finance_user_portfolio_holdings` et `finance_user_saved_screeners`.
  - **Garde anti-écrasement vide** : si `latest.json` contient au moins 1 portefeuille/position ou 1 watchlist/item et que la base SQLite courante tombe à `0` sur l'un de ces groupes, l'écriture est bloquée (`allow_empty_overwrite=False`), sauf suppression volontaire explicite par l'utilisateur (`allow_empty_overwrite=True`).
  - Restauration idempotente via CLI : `python -m app.cli restore-finance-backup [--file <chemin>] [--dry-run]`.
  - À l'arrêt FastAPI (`main.py`), `shutdown_finance_worker(wait=True)` draine la transaction SQLite en cours du sous-processus worker avant `checkpoint_warehouse` (`PRAGMA wal_checkpoint(TRUNCATE)`).
- **Import de Portefeuille Multi-Sources (`finance_portfolio_import_sources.py`, `finance_portfolio_screenshot_import.py`, `FinancePortfolioScreenshotImportModal`)** :
  - Upload multipart borné (0 à 10 fichiers + `raw_text` collé optionnel ≤ 120 000 car., au moins 1 fichier ou texte requis) : images `PNG`/`JPEG`/`WebP` (`<= 10 Mo`, magic bytes stricts) via Vision LLM, `PDF` (`<= 15 Mo`, `<= 30` pages via `normalize_unlocked_pdf` + repli `vertex_ocr.py` si scanné), Word `.doc`/`.docx` (`<= 15 Mo`, décompression bornée 40 Mo via `doc_legacy.extract_legacy_doc_text`), et `.txt`/`.csv` (`<= 2 Mo`).
  - Extraction sans aucune écriture DB (encadrement anti-prompt-injection `<untrusted_portfolio_source>`), retour `sources_summary` détaillant le nombre de lignes par source, normalisation FR/EN, déduplication multi-sources et résolution `finance_exchange_symbols` (`matched | ambiguous | unresolved`).
  - Côté UI : collage `Ctrl+V` inspectant `clipboardData.items` et `clipboardData.files`, miniatures numérotées (`#1`, `#2`…), zone **Copier-coller texte** dédiée, et **cumul par défaut** (`mergeExtractedPortfolioRows`) des lignes extraites lors d'analyses successives sans jamais écraser les captures précédentes (avant `POST /{portfolio_id}/holdings/bulk`).
- **Backtesting Point-in-Time (`ADR-0012`, `finance_backtest_engine.py`, `finance_backtest_factors.py`)** :
  - Isolation environnement avant import `vectorbtpro` : force `VBT_DOTENV_PATH=/dev/null` et `NUMBA_CACHE_DIR=/tmp/clair_numba_cache`.
  - **Fallback autonome** : si `vectorbtpro` n'est pas installé, exécution sur moteur vectorisé NumPy/Pandas (`_fallback_target_weights_sim`).
  - **Zéro look-ahead** : pré-chauffage de 420 jours avant `[start_date, end_date]`, exécution par défaut sur `next_open`, et alignement `merge_asof` des séries fondamentales/valorisations/scores (`FUNDAMENTAL_PIT_FIELDS` via `get_annual_computed_rows_bulk`) sur `filing_date ?? (period_date + annual_lag_days)`.
  - **AST Hybride sans `eval` (`finance_backtest_ast.py`, parité `custom-indicators.ts`)** : lexer/parseur dédié combinant opérateurs arithmétiques/booléens, indicateurs techniques (`sma`, `ema`, `rsi`, `mfi`, `obv`, `williams_r`, fonctions causales de divergence `divergence`, `bull_div`, `bear_div`, `hidden_bull_div`, `hidden_bear_div`, etc.) et séries fondamentales PIT (incluant `iv_summary_unclestock`, décotes `mos_*_pct`, scores Uncle Stock/IH/FS-Score). Le `TECHNICAL_CATALOG` et la passerelle Screener → Backtest (`_SCREENER_TO_PIT_FIELD_MAP`) exposent également `cci_20`, `mfi_14`, `obv`, les 7 signaux `*_div` et les compteurs de confluence `div_bull_count` / `div_bear_count` (maintien causal 3 séances post-confirmation `t = p2 + pivotRight`, zéro look-ahead).
- **Jeu Finance (`finance_game.py`)** :
  - Capital initial `10_000`, timeframes `day/week/month`, horizons `1w..5y`, univers `all/index/watchlist/symbol`.
  - Dates synthétiques exposées au joueur (anti-spoil sur le titre/la période réelle), sorties intrabar Stop-Loss / Take-Profit évaluées via `evaluate_intrabar_exit`.
- **Mode Hors-Ligne Portefeuilles, Générateur,Backtest & Jeu** :
  - En Mode Hors-Ligne, `POST /portfolios/import-screenshot/analyze`, `POST /portfolios/sync-prices`, `POST /portfolios/advisor/ask` et `POST /portfolios/strategist/chat` retournent `HTTP 503` (`OFFLINE_MODE`), tandis que le CRUD portefeuilles/positions (`holdings/bulk` inclus), `GET /snapshot`, l'Optimiseur Quant (`POST /optimize`), le Conseiller déterministe (`POST /advisor/{overview,simulate,apply}`), le Générateur 14 critères (`builder/{catalog,preview-count,generate,apply}`) et le Jeu Finance demeurent 100 % fonctionnels sur `finance_warehouse.db`.
  - Dans `POST /api/finance/backtest/{run,sweep}`, si le benchmark demandé possède `< 40` barres locales en Mode Hors-Ligne, le téléchargement externe est court-circuité en `0 ms` au profit du benchmark équipondéré local.

## 4. Critères d'Acceptation Vérifiables

- [ ] Un backtest avec facteur fondamental PIT n'utilise jamais un chiffre publié après la date de décision (`filing_date ?? period_date + annual_lag_days`).
- [ ] Une expression AST invalide ou contenant du code Python arbitraire est rejetée par le parseur sans jamais appeler `eval`/`exec`.
- [ ] En l'absence de `vectorbtpro`, `POST /api/finance/backtest/run` bascule proprement sur le moteur NumPy/Pandas sans erreur 500.
- [ ] Dans le Jeu Finance, un round actif ne révèle ni le nom réel ni les dates calendaires exactes avant `finish`, et un SL/TP touché en intrabar déclenche la sortie au prix cible.
- [ ] Un utilisateur ne peut accéder qu'à ses propres portefeuilles, stratégies, runs et rounds (`user_id = ?`).
- [ ] Toute mutation de portefeuille ou de watchlist met à jour `FINANCE_BACKUP_DIR/latest.json` (+ `history/` plafonné à 30 versions), et une base SQLite réinitialisée à `0` ligne n'écrase jamais un `latest.json` non vide.
- [x] L'analyse multi-sources rejette les formats non autorisés (`415`) ou hors bornes (`400`/`413`) avant tout appel LLM, traite intégralement 3+ captures simultanées ainsi que `raw_text`, `.pdf`, `.doc`/`.docx`, cumule les analyses successives côté UI sans écraser les captures précédentes et résout les ISIN/tickers connus.
- [x] `GET /api/finance/portfolios/export` et `POST /api/finance/portfolios/import-json` exportent et réimportent 100 % des champs de portefeuilles et positions (y compris `cash_balance`, `notes`, `purchase_date`, `manual_price`, `manual_dividend_yield_pct`, `note`) en Mode Hors-Ligne, restent idempotents en mode `merge`, acceptent `data/finance_backups/latest.json`, et isolent strictement chaque `user_id` (`404` sur accès croisé).
- [x] En Mode Hors-Ligne, `POST /api/finance/backtest/{run,sweep,inspect}`, l'Optimiseur Quant, le Générateur de portefeuilles et le Jeu Finance s'exécutent à 100 % sur `finance_warehouse.db` (repli benchmark équipondéré en `0 ms`), tandis que `sync-prices`, `import-screenshot/analyze` et le Stratège IA retournent `503` (`OFFLINE_MODE`).
- [x] Sécurité des données & Sauvegardes Complètes (`/api/finance/backups/*`, 100 % actives hors-ligne) : filtrage strict `user_id` sur `import-json` multi-utilisateurs (`latest.json`), transactions SQLite atomiques uniques + snapshot `pre_restore` avant tout `replace`, borne `5 MiB`, restauration PG ← SQLite sur `finance_backtest_strategies`, couverture auto-backup étendue aux 12 tables SQLite user + SHA-256 + `chmod 0600` + garde anti-vide par `user_id` + boucle 04h00 active hors-ligne + réconciliation PG CLI, archive portable `.zip` `clair_finance_backup_v1` (SQLite+PG+PDFs/slides+préférences navigateur, anti ZIP-bomb, aperçu dry-run), `PRAGMA quick_check`, snapshot `.backup()` admin, `scripts/backup.sh` (`pg_dump`) et panneau UI **Sauvegardes & Intégrité** (dans `Données & Sécurité`).
