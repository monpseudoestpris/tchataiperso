# ADR 0012 — Moteur de Backtesting Point-in-Time Hybride propulsé par VectorBT PRO

- **Statut** : Accepté
- **Date** : 2026-11-28

## Contexte
Le mode Finance de **cLAIr** doit permettre de backtester et d'optimiser des stratégies techniques, fondamentales (issues notamment des `FinanceSavedScreener` et des 32 presets) et mixtes sur `finance_warehouse.db` (0 crédit EODHD), en utilisant la licence privée **VectorBT PRO (`2026.10.5`)** sous `Python 3.12` sans exposer de code propriétaire ni de jeton GitHub dans le dépôt ou l'image Docker, et sans jamais lire `.env` lors des imports (`vectorbtpro/__init__.py` appelant `load_dotenv()` par défaut).

## Décision
1. **Pipeline Point-in-Time canonique (`pandas` / `numpy`)** : toute donnée fondamentale historique est alignée par `merge_asof` sur sa date réelle de publication (`filing_date` / `reportDate` extraits de `finance_raw_snapshots`, ou délai prudentiel configurable `+45j` trimestriel / `+90j` annuel) et exécutée par défaut à l'ouverture suivante (`next_open`).
2. **Exécution `VectorBTProBackend` isolée + Packaging `.whl` hors-ligne** : `VBT_DOTENV_PATH=/dev/null` et `NUMBA_CACHE_DIR=/tmp/clair_numba_cache` sont forcés avant tout import de `vectorbtpro`. Les dépendances publiques sont figées par hash dans `requirements.lock.txt`, tandis que `vectorbtpro` est packagé hors Git dans `backend/vendor/wheels/*.whl` (sans `direct_url.json`), avec un repli vectorisé autonome si le wheel privé est absent.
3. **Persistance double base (`ADR-0001`)** : les configurations de stratégies utilisateur vivent dans `finance_backtest_strategies` (`0039`) répliquées vers `finance_user_backtest_strategies`, et les résultats analytiques (`finance_backtest_runs`) dans `finance_warehouse.db`.

## Conséquences
- Zéro *look-ahead bias* sur les bilans et signaux de clôture, exécution ultra-rapide des portefeuilles multi-actifs et grilles 2D Numba via VectorBT PRO, et portabilité intacte du build Docker même sur un clone vierge dépourvu du wheel privé.
