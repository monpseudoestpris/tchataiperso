# Plan — Sauvegarde Automatique Hôte des Portefeuilles & Données Utilisateur Finance

Date : 2026-12-16  
Domaine : `specs/05-finance-portfolio-backtest-game.md` (et `compose.yaml` / `backend/app/config.py`)

## Contexte
À la suite de la corruption SQLite du 14 décembre sur `finance_warehouse.db`, les tables `finance_user_portfolios` et `finance_user_portfolio_holdings` ont été perdues car :
1. Aucune sauvegarde n'était écrite en dehors du volume Docker `finance_data` sur un dossier directement visible sur l'hôte.
2. `finance_user_backup.py` ne tournait qu'avant la synchro nocturne (04h00) et ciblait d'anciens noms de tables inexistants (`finance_portfolios` au lieu de `finance_user_portfolios`).

Objectif : garantir qu'une sauvegarde lisible, versionnée et protégée contre l'écrasement vide soit automatiquement maintenue dans `./data/finance_backups/` (ignoré par Git) à chaque modification du portefeuille, avec restauration simple en une commande.

---

## Deltas de Spécification (`specs/05-finance-portfolio-backtest-game.md`)

### ADDED
- **Répertoire de sauvegarde dédié (`FINANCE_BACKUP_DIR`)** :
  - Nouveau paramètre `Settings.finance_backup_dir: Path | None = None` avec propriété `resolved_finance_backup_dir` (par défaut `resolved_finance_data_dir / "backups"` hors Docker ; monté sur `/app/finance_backups` via bind-mount `./data/finance_backups:/app/finance_backups` dans `compose.yaml`, dossier déjà couvert par `data/` dans `.gitignore`).
- **Sauvegarde automatique à chaque mutation de portefeuille ET de watchlist** :
  - Toute opération d'écriture réussie sur les portefeuilles (`POST/PATCH/DELETE /api/finance/portfolios*`, `POST/PATCH/DELETE .../holdings*`, `POST /api/finance/builder/apply`, `POST /api/finance/advisor/apply`) **et** sur les listes de suivi (via le point central `_backup_user_watchlists_to_warehouse` dans `routers/finance.py`, couvrant création/renommage/suppression de liste, ajout/modification/suppression de titres et import d'indice) déclenche de manière best-effort (sans jamais faire échouer la requête HTTP en cas d'erreur disque) `backup_finance_user_tables_json(db_path, backup_dir=settings.resolved_finance_backup_dir)`.
  - La sauvegarde nocturne pré-synchro (`finance_funds.py`) écrit également dans `settings.resolved_finance_backup_dir` (en plus du miroir local `finance_user_backup.json` à côté de `finance_warehouse.db`).
- **Format, rotation historique & garde anti-écrasement vide** :
  - Fichiers produits dans `backup_dir` :
    - `latest.json` (écriture atomique `.tmp` + `fsync` + `os.replace`, rotation 1 cran vers `latest.prev.json`),
    - `history/finance_user_backup_YYYY-MM-DD_HHMMSS.json` (rétention glissante des **30** fichiers les plus récents).
  - **Garde anti-écrasement vide** : si `latest.json` existe déjà avec au moins 1 portefeuille, 1 position, 1 watchlist ou 1 item de watchlist, et que la base SQLite courante tombe à `0` sur les portefeuilles **et** `0` sur les positions (ou perd toutes ses watchlists), la sauvegarde **refuse d'écraser `latest.json`** (sauf si `allow_empty_overwrite=True` explicitement demandé lors d'une suppression volontaire par l'utilisateur) et journalise un avertissement explicite.
  - Tables exportées canoniquement (`USER_BACKUP_TABLES`) : `finance_sync_preferences`, `finance_user_watchlists`, `finance_user_watchlist_items`, `finance_user_portfolios`, `finance_user_portfolio_holdings`, `finance_user_saved_screeners`.
- **Commande CLI de restauration (`restore-finance-backup`)** :
  - `python -m app.cli restore-finance-backup [--file <chemin>] [--dry-run]` : lit le fichier JSON (par défaut `resolved_finance_backup_dir / "latest.json"`), valide la structure et le schéma des tables, puis réinsère idempotemment (`INSERT OR REPLACE`) dans `finance_warehouse.db` en transaction unique, en affichant le décompte par table restaurée.
  - En mode `--dry-run`, affiche uniquement le décompte sans modifier la base.
- **Durcissement anti-corruption à l'arrêt (`backend/app/main.py`)** :
  - Attendre la fin des threads `finance_worker` (`shutdown_finance_worker(wait=True)`) avant d'exécuter `checkpoint_warehouse(fin_db_path)` lors du `lifespan` shutdown, et journaliser un avertissement explicite si `checkpoint_warehouse` renvoie `busy != 0` (pour ne jamais couper un thread SQLite en pleine écriture WAL).

### MODIFIED
- **Sauvegarde pré-synchro (`finance_user_backup.py`)** :
  - Ancien comportement : écrivait uniquement `finance_user_backup.json` (+ `.prev.json`) dans `db_path.parent`, sans historique ni garde anti-écrasement vide, avec des noms de tables portefeuille obsolètes.
  - Nouveau comportement : exporte les 6 tables utilisateur canoniques vérifiées contre `sqlite_master`, écrit dans `backup_dir` (`latest.json` + `latest.prev.json` + `history/` 30 versions) avec garde anti-écrasement vide, et conserve le miroir `finance_user_backup.json` dans `db_path.parent`.

### REMOVED
- Aucune route ou donnée existante supprimée.

---

## Découpage d'Implémentation (Slices)

1. **Slice 1 — Config & Moteur de sauvegarde/restauration (`backend/app/config.py`, `backend/app/finance_user_backup.py`)**
   - Ajouter `finance_backup_dir` / `resolved_finance_backup_dir` dans `Settings` et documenter `FINANCE_BACKUP_DIR` dans `.env.example`.
   - Étendre `backup_finance_user_tables_json` (paramètres `backup_dir`, `max_history=30`, `allow_empty_overwrite=False`) + ajouter `restore_finance_user_tables_json(db_path, backup_file, *, dry_run=False)`.
   - Tests unitaires dans `backend/tests/test_finance_user_backup.py` : rotation 30 versions, garde anti-écrasement vide, `allow_empty_overwrite=True`, et aller-retour sauvegarde → wipe → restauration exacte.
2. **Slice 2 — Déclenchement auto sur mutations (Portefeuilles & Watchlists) & CLI (`backend/app/routers/finance_portfolio.py`, `backend/app/routers/finance.py`, `backend/app/finance_funds.py`, `backend/app/cli.py`, `compose.yaml`)**
   - Déclencher la sauvegarde après chaque mutation portefeuille/position/builder/advisor dans `routers/finance_portfolio.py` (`allow_empty_overwrite=True` uniquement sur `DELETE /portfolios/{id}` et `DELETE /holdings/{id}`).
   - Déclencher également la sauvegarde dans `_backup_user_watchlists_to_warehouse` (`backend/app/routers/finance.py`) après chaque synchronisation PG → SQLite des watchlists (création/renommage/suppression de liste, ajout/retrait/note d'item, import d'indice).
   - Passer `backup_dir=settings.resolved_finance_backup_dir` dans `finance_funds.py`.
   - Ajouter la sous-commande `restore-finance-backup` dans `backend/app/cli.py`.
   - Ajouter le bind-mount `./data/finance_backups:/app/finance_backups` + `FINANCE_BACKUP_DIR: /app/finance_backups` dans `compose.yaml` (et créer `./data/finance_backups` sur l'hôte).
   - Tests d'intégration dans `backend/tests/test_finance_portfolio.py` vérifiant qu'un `POST /api/finance/portfolios` crée immédiatement `latest.json` + une entrée dans `history/`.

## Critères d'Acceptation Vérifiables
- [ ] Créer, modifier ou supprimer un portefeuille, une position ou une watchlist écrit immédiatement `latest.json` et un fichier horodaté dans `history/` sous `FINANCE_BACKUP_DIR`.
- [ ] Si `finance_user_portfolios` ou `finance_user_watchlists` tombe à `0` ligne (ex. après incident SQLite), une sauvegarde automatique (`allow_empty_overwrite=False`) n'écrase PAS un `latest.json` non vide.
- [ ] L'historique `history/` conserve au maximum 30 fichiers et élague automatiquement les plus anciens.
- [ ] `restore_finance_user_tables_json` restaure à l'identique portefeuilles, positions et watchlists après une réinitialisation de `finance_warehouse.db`, et `--dry-run` n'écrit rien.
- [ ] Tous les noms dans `USER_BACKUP_TABLES` existent réellement dans `sqlite_master` après `init_warehouse`.
