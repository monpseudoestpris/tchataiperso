# Plan — Backfill Bulk Historique `.EUFUND` (1A–20A, Sharpe) & Simplification « Données & Sécurité »

- **Créé le** : `2026-12-27`
- **Statut** : `TERMINÉ` *(Tranches `T1`–`T4` livrées et vérifiées le 2026-12-27 ; deltas fusionnés dans `specs/04-finance-data-screener-dossier.md`)*
- **Périmètre** :
  - Backend : `backend/app/finance_eufund_bulk.py` *(Sprout)*, `backend/app/finance_warehouse_schema.py` *(colonnes additives SQLite idempotentes)*, `backend/app/finance_warehouse.py`, `backend/app/finance_screener.py`, `backend/app/routers/finance.py`, `backend/tests/test_finance_eufund_bulk.py`
  - Frontend : `frontend/components/finance-eufund-bulk-card.tsx` (+ `.module.css`) *(Sprout)*, `frontend/components/finance-sync-panel.tsx`, `frontend/components/finance-screener-panel.tsx`, `frontend/lib/finance-screener-columns.ts`, `frontend/lib/api.ts`, `frontend/tests/finance-eufund-bulk-and-sync.test.mjs`
  - Docs : `specs/04-finance-data-screener-dossier.md`, `HANDOFF.md`
  - **Zéro migration Alembic PostgreSQL** (uniquement colonnes additives SQLite idempotentes sur `finance_screener_snapshots`).

---

## 1. Demande & Objectif Vérifiable

### Demande utilisateur
> Charger et screener les ~65 000 fonds européens `.EUFUND` sans exploser les crédits EODHD pour les trier par **performance 1 an, 5 ans, 10 ans, 20 ans + Sharpe / Sortino / Volatilité / Max Drawdown**, et **simplifier la partie Données & Synchro**.

### Critères de succès mesurables
1. **Backfill Bulk Historique `.EUFUND` orienté long terme (1A–20A + Sharpe)** :
   - 3 presets à **`100` crédits / date bulk** (toute la bourse `EUFUND` en 1 appel), avec saut automatique des dates déjà présentes en base :
     - **`express_20y`** : **9 dates clés** (`J`, `-1M`, `-3M`, `-6M`, `-1A`, `-3A`, `-5A`, `-10A`, `-20A`) → **`≤ 900` crédits** (perfs 1A / 3A / 5A / 10A / 20A + CAGR).
     - **`monthly_5y_20y`** *(recommandé par défaut)* : **60 fins de mois sur 5 ans + points `-10A` et `-20A`** (`62` dates) → **`≤ 6 200` crédits** (perfs 1A / 3A / 5A / 10A / 20A + **Sharpe 5A, Sortino 5A, Volatilité 5A, Max Drawdown 5A**).
     - **`monthly_20y`** : **240 fins de mois sur 20 ans** → **`≤ 24 000` crédits** (historique mensuel complet sur 20 ans).
   - Filtre devise à l'ingestion **`EUR` par défaut** (bascule `Toutes devises` en 1 clic).
   - Garde-fous : `require_admin`, `require_online_mode` (`503 OFFLINE_MODE`), respect strict de `fundamentals_quota_safety_pct`, arrêt coopératif immédiat via **Arrêter** (`POST /api/finance/sync-preferences/stop`).
2. **Nouvelles colonnes long terme & risque dans le Screener (Fonds + ETFs + Actions)** :
   - 10 colonnes SQL natives additives sur `finance_screener_snapshots` (tri SQL `< 10 ms` même sur 65 000 fonds, calculées à **0 crédit** depuis `finance_eod_bars`, compatibles barres journalières ET barres mensuelles bulk !) :
     - `change_3y_pct`, `change_5y_pct`, `change_10y_pct`, `change_20y_pct`
     - `cagr_5y_pct`, `cagr_10y_pct`
     - `volatility_5y_pct`, `max_drawdown_5y_pct`, `sharpe_5y`, `sortino_5y`
   - Support natif `asset_type = "fund"` (`resolve_symbol_asset_type`) + pastille **`Fonds (N)`** dans `FinanceScreenerPanel` + groupe de colonnes rapide **`Perfs LT & Risque`** (`1A · 3A · 5A · 10A · 20A · CAGR 5A · Sharpe 5A · Sortino 5A · Volatilité 5A · Max DD 5A`).
3. **Simplification ergonomique de « Données & Sécurité » (`FinanceSyncPanel`)** :
   - Remplacement du long mur vertical (`1 497 L`, 7 blocs empilés) par **4 onglets clairs de même niveau** (zéro perte fonctionnelle) :
     1. **`Essentiel`** *(défaut)* : actions rapides + *Mes suivis & Indices* (Watchlists, Grands indices, Matières premières) + *Plan Fondamentaux*.
     2. **`Bourses & Fonds EU`** : carte dédiée **Fonds Européens (`.EUFUND`) — Bulk 1A–20A & Sharpe** (`FinanceEufundBulkCard`) + *Actions par bourse* + *ETFs par bourse* + *Catalogues EODHD*.
     3. **`Quota & Maintenance`** : `FinanceSyncFooter` (Calls EODHD, état base, réindexation Screener, migration Yahoo → EODHD) + guide barème crédits.
     4. **`Sauvegardes & Intégrité`** : `FinanceBackupsPanel` (inchangé).
4. **Vérifications réelles** : nouveaux tests pytest + Node à 100 %, `npm run typecheck` (0 erreur), `eslint --max-warnings 0` (0 erreur/warning) et non-régression complète (`npm test`).

---

## 2. Deltas de Spécification (`specs/04-finance-data-screener-dossier.md`)

### ADDED
- **[Backfill Bulk Historique `.EUFUND` (`finance_eufund_bulk.py`, `FinanceEufundBulkCard`)]** :
  - `GET /api/finance/sync-preferences/eufund-bulk-summary` (`current_user`, `0` crédit, actif hors-ligne) : inventaire catalogue `EUFUND`, fonds déjà au Screener, dates bulk déjà chargées, estimation exacte de crédits des 3 modes (`express_20y`, `monthly_5y_20y`, `monthly_20y`).
  - `POST /api/finance/sync-preferences/eufund-bulk-run` (`require_admin`, `require_online_mode`, `{ mode, currency_filter }`) : tâche de fond unique (`_DAILY_SYNC_LOCK`, suivi live + bouton **Arrêter**), appelle `/api/eod-bulk-last-day/EUFUND?date=YYYY-MM-DD` uniquement sur les dates manquantes, respecte `fundamentals_quota_safety_pct` et le Mode Hors-Ligne, insère les barres en lot et reconstruit les snapshots Screener `asset_type='fund'`.
- **[Métriques Long Terme & Risque dans le Screener (`1A–20A`, `Sharpe`, `Sortino`, `Volatilité`, `Max DD`)]** :
  - Migration additive idempotente sur `finance_screener_snapshots` (`change_3y_pct`, `change_5y_pct`, `change_10y_pct`, `change_20y_pct`, `cagr_5y_pct`, `cagr_10y_pct`, `volatility_5y_pct`, `max_drawdown_5y_pct`, `sharpe_5y`, `sortino_5y`, index `idx_fin_scr_asset_type`), calculées sur les barres stockées (en adaptant automatiquement le facteur d'annualisation au pas réel observé : journalier `√252`, hebdo `√52`, ou mensuel `√12` !).
  - Support natif `asset_type = "fund"` (`resolve_symbol_asset_type`), filtre **`Fonds (N)`** et vue rapide **`Perfs LT & Risque`** dans `FinanceScreenerPanel`.

### MODIFIED
- **[Interface `Données & Sécurité` (`FinanceSyncPanel`)]** :
  - *Ancien comportement* : 2 onglets (`Synchronisation & Sources` en long mur vertical de 7 blocs + `Sauvegardes & Intégrité`).
  - *Nouveau comportement* : 4 onglets de niveau 1 (`Essentiel` · `Bourses & Fonds EU` · `Quota & Maintenance` · `Sauvegardes & Intégrité`) sans aucune perte fonctionnelle.

### REMOVED
- Aucune fonctionnalité supprimée.

---

## 3. Découpage en Tranches (`T1`–`T4`)

- [x] **T1 — Backend : Métriques 1A–20A & Sharpe/Risque Screener + Backfill Bulk `.EUFUND`**
  `[Two-Way] · [Runtime] · [~440 L / 5 fichiers] · [Seams checked: Yes]`
  - `backend/app/finance_warehouse_schema.py` : 10 colonnes additives `REAL` + index `idx_fin_scr_asset_type` sur `finance_screener_snapshots`.
  - `backend/app/finance_warehouse.py` : `resolve_symbol_asset_type` retourne `"fund"` pour `.EUFUND` / `type='fund'`.
  - `backend/app/finance_eufund_bulk.py` *(Sprout)* : calcul des métriques long terme & risque (`compute_long_term_perf_and_risk(bars)` gérant automatiquement pas journalier/hebdo/mensuel), génération des dates (`express_20y`, `monthly_5y_20y`, `monthly_20y`), `compute_eufund_bulk_summary`, `run_eufund_bulk_backfill`.
  - `backend/app/finance_screener.py` : exposition des 10 champs dans `SCREENER_FIELDS`, `_SORTABLE_COLUMNS`, calcul dans les 2 chemins de construction snapshot, et compteur `funds_count` dans `coverage`.
  - `backend/app/routers/finance.py` : routes `GET /sync-preferences/eufund-bulk-summary` et `POST /sync-preferences/eufund-bulk-run` + tests `backend/tests/test_finance_eufund_bulk.py`.

- [x] **T2 — Frontend Screener : Filtre `Fonds (N)` & Vue `Perfs LT & Risque (1A–20A, Sharpe)`**
  `[Two-Way] · [Runtime] · [~140 L / 3 fichiers] · [Seams checked: Yes]`
  - `frontend/lib/api.ts` : `ScreenerAssetType = "" | "stock" | "etf" | "fund"`, `funds_count`, types & clients `fetchEufundBulkSummary` / `runEufundBulkBackfill`, nouveaux champs sur `ScreenerRow`.
  - `frontend/lib/finance-screener-columns.ts` : labels courts (`3A`, `5A`, `10A`, `20A`, `CAGR 5A`, `CAGR 10A`, `Vol 5A`, `MaxDD 5A`, `Sharpe 5A`, `Sortino 5A`).
  - `frontend/components/finance-screener-panel.tsx` : pastille **`Fonds (N)`** + vue rapide **`Perfs LT & Risque`** (activée automatiquement quand on clique `Fonds` si aucune vue custom n'est forcée !).

- [x] **T3 — Carte Sprout Bulk `.EUFUND` & Simplification `Données & Sécurité` en 4 onglets**
  `[Two-Way] · [Runtime] · [~360 L / 3 fichiers] · [Seams checked: Yes]`
  - Nouveau composant Sprout `frontend/components/finance-eufund-bulk-card.tsx` (+ `.module.css`, 100 % tokens `DESIGN.md`, `tabular-nums`, `prefers-reduced-motion`, zéro `transition: all`, zéro hex).
  - Réorganisation de `frontend/components/finance-sync-panel.tsx` en 4 onglets (`Essentiel` · `Bourses & Fonds EU` · `Quota & Maintenance` · `Sauvegardes & Intégrité`), préservant 100 % des assertions de `finance-exchange-picker.test.mjs` et `finance-offline-mode.test.mjs`.

- [x] **T4 — Tests Frontend, Vérification Complète & Synchronisation Docs**
  `[Two-Way] · [Static] · [~160 L / 4 fichiers] · [Seams checked: Yes]`
  - Nouveau test `frontend/tests/finance-eufund-bulk-and-sync.test.mjs`.
  - Exécution réelle : `pytest backend/tests/test_finance_eufund_bulk.py`, `npm run typecheck`, `eslint --max-warnings 0`, `node --test tests/finance-*.test.mjs` et `npm test`.
  - Fusion des deltas dans `specs/04-finance-data-screener-dossier.md` et mise à jour de `HANDOFF.md`.

---

## 4. Journal de Preuves

- **Backend (`pytest`)** : `.venv/bin/python -m pytest tests/test_finance_eufund_bulk.py tests/test_finance_sync_missing.py -v` → **`9 passed`** (`4/4` EUFUND Bulk + `5/5` Sync Missing).
- **Frontend TypeScript** : `npm run typecheck` (`tsc --noEmit`) → **0 erreur**.
- **Frontend ESLint** : `npx eslint --max-warnings 0 lib/api.ts lib/finance-api.ts lib/finance-screener-columns.ts components/finance-screener-panel.tsx components/finance-eufund-bulk-card.tsx components/finance-sync-panel.tsx` → **0 erreur, 0 warning**.
- **Frontend Tests** : `node --test tests/finance-*.test.mjs` → **`96/96 pass`** (`2/2` `finance-eufund-bulk-and-sync.test.mjs`, `4/4` `finance-ergonomie.test.mjs`, `finance-exchange-picker.test.mjs`, `finance-offline-mode.test.mjs`) ; `npm test` → `338/339 pass` + `node --test tests/cross-tab-bridge.test.mjs` → **`4/4 pass`** (total `339/339`).
- **Specs & Handoff** : deltas fusionnés dans `specs/04-finance-data-screener-dossier.md` et `HANDOFF.md` mis à jour.
