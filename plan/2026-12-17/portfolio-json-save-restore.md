# Sauvegarde (Export JSON) & Réimportation Complète des Portefeuilles

- **Créé le** : `2026-12-17`
- **Statut** : `TERMINÉ`

---

## 1. Objectif

Permettre depuis l'onglet **Portefeuille** de :
1. **Télécharger une sauvegarde JSON complète** de ses portefeuilles (toutes les poches ou la poche sélectionnée) avec **100 % des détails** (métadonnées de chaque poche : `name`, `account_type`, `currency`, `cash_balance`, `notes`, `position` ; et chaque ligne : `symbol`, `eod_ticker`, `isin`, `name`, `asset_type`, `quantity`, `avg_cost`, `cost_currency`, `purchase_date`, `manual_price`, `manual_dividend_yield_pct`, `note`, `created_at`, `updated_at`), **100 % fonctionnel en Mode Hors-Ligne**.
2. **Réimporter ce fichier `.json`** (sans appel IA, fonctionne aussi en Mode Hors-Ligne) pour restaurer ou fusionner fidèlement les poches et toutes leurs positions, avec aperçu avant validation (`merge` par défaut ou `replace` explicite) et déclenchement automatique de la sauvegarde hôte `./data/finance_backups/latest.json`.

---

## 2. Deltas de Spécification (`specs/05-finance-portfolio-backtest-game.md`)

### ADDED
- **[Export & Import JSON Complet des Portefeuilles (`finance_portfolio_backup_io.py`)]** :
  - **`GET /api/finance/portfolios/export?portfolio_id=all|<id>`** (`Depends(current_user)`, actif en Mode Hors-Ligne) :
    - Exporte uniquement les poches et positions de `current_user.id` (`404` si `portfolio_id` n'appartient pas à l'utilisateur).
    - Retourne un JSON structuré (`schema_version: 1`, `app: "clair"`, `exported_at`, `scope`, `portfolios: [{ id, name, account_type, currency, cash_balance, notes, position, holdings: [...] }]`) avec en-têtes `Content-Disposition: attachment; filename="clair-portefeuilles-YYYY-MM-DD.json"` et `X-Content-Type-Options: nosniff`.
  - **`POST /api/finance/portfolios/import-json`** (`Depends(current_user)`, actif en Mode Hors-Ligne) :
    - Accepte un payload JSON borné (max `50` poches, max `500` lignes totales) avec `mode: "merge" | "replace"` (défaut `"merge"`).
    - Tolère à la fois le format natif `clair-portefeuilles-*.json` (`portfolios: [...]`) **et** le format des sauvegardes serveur `./data/finance_backups/latest.json` (`tables.finance_user_portfolios` + `tables.finance_user_portfolio_holdings` filtrés / réattribués à `current_user.id`).
    - En mode `merge` : retrouve une poche existante par `(name, account_type)` (insensible à la casse) ou la crée, met à jour `cash_balance`/`notes`/`currency` et fusionne/ajoute les positions par `(isin | symbol | eod_ticker)` en préservant tous les champs (`purchase_date`, `manual_price`, `manual_dividend_yield_pct`, `note`).
    - En mode `replace` : supprime les poches existantes de `current_user.id` puis recrée exactement les poches et positions du fichier dans une transaction propre.
    - Déclenche `trigger_finance_user_backup_safe` après commit.
  - **Interface (`FinancePortfolioPanel`)** :
    - Bouton **« Sauvegarder »** (icône `Download`) dans la barre d'actions du portefeuille téléchargeant le fichier JSON (poche courante ou tout le portefeuille selon la sélection active, actif hors-ligne).
    - Bouton **« Restaurer JSON »** (icône `Upload`) ouvrant un sélecteur `.json` suivi d'un panneau inline de confirmation indiquant le nombre de poches & lignes détectées dans le fichier, le choix du mode (*Fusionner / compléter* vs *Remplacer mes portefeuilles*) et le bouton d'application (actif hors-ligne, zéro `window.confirm`).

### Critères d'Acceptation Vérifiables
- [x] `GET /api/finance/portfolios/export` renvoie `200` avec `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, et uniquement les poches/positions de `current_user` (accès croisé sur `portfolio_id` → `404`).
- [x] Exporter un portefeuille contenant `cash_balance`, `notes`, `purchase_date`, `manual_price`, `manual_dividend_yield_pct`, `note`, le supprimer, puis le réimporter via `POST /api/finance/portfolios/import-json` restaure **100 % des champs à l'identique** et fonctionne en **Mode Hors-Ligne**.
- [x] `POST /api/finance/portfolios/import-json` accepte aussi directement un fichier `data/finance_backups/latest.json` et rejette tout JSON invalide ou hors bornes (`400` / `422`).
- [x] En mode `merge`, réimporter le même fichier deux fois est **idempotent** (zéro doublon de poche ni de position).

---

## 3. Découpage en Tranches

- [x] **`T1` — Backend Export/Import JSON (`finance_portfolio_backup_io.py`, `routers/finance_portfolio.py`, `tests/test_finance_portfolio_json_io.py`)**
  `[Two-Way] · [Runtime] · [~220 lines / 2 prod files + 1 test file]`
- [x] **`T2` — Frontend Boutons « Sauvegarder » & « Restaurer JSON » (`finance-portfolio-api.ts`, `finance-portfolio-panel.tsx`, tests Node)**
  `[Two-Way] · [Runtime] · [~170 lines / 2 prod files + 1 test file]`
- [x] **`T3` — Vérification, Fusion `specs/05` & Mise à jour `HANDOFF.md`**
  `[Two-Way] · [Static] · [~30 lines / 2 docs]`
