# Plan de Remédiation — Aberrations de Formules, Ratios, Scores & Données Importées

- **Créé le** : 2026-12-07
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Corriger l'ensemble des **18 familles d'aberrations** mises en évidence par l'audit croisé (scan empirique SQLite des `20 805` actions primaires / `2 602` hydratées + revue ligne à ligne des 12 modules Finance) :
1. **Zéro inversion de signe sur augmentations de capital** : `net_payout_yield_pct` négatif lors d'émissions dilutives (`salePurchaseOfStock > 0`, ex. `ALSAF.PA`), plus aucun bonus `+2` au `FS-Score /10` sur dilution.
2. **Zéro désynchronisation temporelle** : fin des lectures `_last_valid` / `_latest` / `_pair_latest` piochant des dividendes/rachats/créances vieux de 5 à 10 ans (`SCOIN.OL` `+40,37 M%`, `SIGHT.PA` Beneish `+3,81 M`).
3. **Zéro inversion `- / - = +` ou `+ / - < 0`** : `net_debt_ebitda` `None` si `EBITDA <= 0` (`311` titres corrigés dont `RNO.PA`, `MSTR.US`), `roe_pct` / `roic_pct` / `croic_pct` / `debt_to_equity_pct` / `payout` `None` si dénominateur `<= 0` (`ALREE.PA`, `ALADO.PA`, `MCD.US`), et calcul TTM/intermédiaire sur les colonnes top-level du Screener (`FISV.US`, `GILD.US`).
4. **Suppression du seuil magique `abs(v) <= 2.5`** : conversions typées `dec_to_pct` (`248` cas corrigés dont `STX.US` `2,59 % → 259,35 %`, `RMV.LSE` `2,82 % → 282,36 %`) + suppression de la double multiplication `× 100` dans `build_screener_snapshot_from_dossier`.
5. **Séries de dividendes fidèles** : inclusion des années à `0,0` (suspensions COVID / arrêts de dividende), conservation des vraies coupes `> 30 %` sur exercices clos, conversion de devise/`GBX` sur `hist_avg_yield_pct`, et retrait de la sentinelle numérique `999.0` de `metrics_json`.
6. **Barres EOD & indicateurs techniques ajustés des splits** : normalisation OHLC continue ancrée sur le spot courant + neutralisation des sauts de regroupements non rétro-ajustés par `bulk-last-day` (`ALEUP.PA +494 900 %`, `ALALO.PA`, `NEWCAP.CO +502 412 %`).
7. **Filtrage des imports bruts aberrants & assainissement primaire** : rejet de `ev_ebitda <= 0` (`261` cas), `peg_ratio <= 0` (`7` cas), `pe_ttm <= 0` / `pb_ratio <= 0` (`12` cas), `institutions_pct > 100 %` (`114` cas dont `ELLOS.ST 1 321 %`), `|beta| > 10`, `analyst_upside_pct` pré-regroupement obsolètes, sauts d'échelle isolés `×1 000` sur le nombre d'actions (`ALADO.PA`), et déclassement `is_primary_listing = 0` des CDR canadiens (`GOOG.TO`, `LVMH.TO`), actions préférentielles (`HEIM-PREF.ST`, `HEN3.XETRA`, séries `Pref`) et lignes secondaires (`ASML.US`, `-SEK.ST`).
8. **Alignement des scores & de `finance_annual_computed`** : correction de `cs0` dans `Dechow F-Score`, conversion EUR des facteurs de taille dans `Ohlson`/`Quality`/`Slater`/`_cap_category`, marge brute dans Piotroski Dossier, et migration locale à **0 crédit EODHD** (`METRICS_SCHEMA_VERSION = 9`, `ANNUAL_COMPUTED_SCHEMA_VERSION = 2`).

## 2. Décisions Validées (One-Way Doors)
- **Aucune One-Way Door irréversible** : aucune suppression destructive en base, aucun changement cassant de schéma HTTP/JSON, recalcul 100 % local depuis `finance_raw_snapshots` et `finance_eod_bars` (0 crédit EODHD).

## 3. Découpage & Suivi des Tranches
- [x] **`T1` — Univers primaire (CDR / Préférentielles / Secondaires), Échelle d'actions & Barres EOD ajustées des splits**
  `[Two-Way] · [Runtime] · [~240 lines / 4 files] · [Seams checked: Yes]`
  - Fichiers : `backend/app/finance_universe_dedup.py`, `backend/app/finance_statements.py`, `backend/app/finance_technicals.py`, `backend/app/finance_watchlist.py`.
- [x] **`T2` — Module Sprout `finance_ratio_guards.py`, Dénominateurs positifs, Fin du seuil `2.5` & Ratios TTM Screener/Dossier**
  `[Two-Way] · [Runtime] · [~280 lines / 4 files] · [Seams checked: Yes]`
  - Fichiers : `backend/app/finance_ratio_guards.py` (Sprout), `backend/app/finance_dossier.py`, `backend/app/finance_screener.py`, `backend/app/finance_chat_tools.py`.
- [x] **`T3` — Alignement temporel récent, `Net Payout Yield`, `FS-Score`, Séries de dividendes & 31 Scores Uncle Stock**
  `[Two-Way] · [Runtime] · [~280 lines / 4 files] · [Seams checked: Yes]`
  - Fichiers : `backend/app/finance_screener_metrics.py`, `backend/app/finance_screener_presets_uncle_stock.py`, `backend/app/finance_screener_quant_algos.py`, `backend/app/finance_scores.py`.
- [x] **`T4` — `finance_annual_computed` v2, Tests unitaires de régression, Build Docker & Migration SQLite 0 crédit + Ré-audit**
  `[Two-Way] · [Runtime] · [~220 lines / 2 files + tests] · [Seams checked: Yes]`
  - Fichiers : `backend/app/finance_annual_store.py`, `backend/tests/test_finance_ratio_aberrations.py`, `backend/tests/test_finance_universe_dedup.py`.

## 4. Journal de Preuves
- `T1` : `49 passed` (`test_finance_universe_dedup.py`, `test_finance_technicals.py`, `test_finance_statements_eodhd_guards.py`, `test_finance_statements.py`).
- `T2` : `38 passed` (`test_finance_screener.py`, `test_finance_dual_currency.py`, `test_finance_chat_tools.py`, `test_finance_statements.py`, `test_finance_scores.py`).
- `T3` & `T4` (tests unitaires) : **`305 passed, 0 régression`** sur la suite `pytest -k "finance"` (+12 nouveaux tests couvrant les 18 familles dans `test_finance_ratio_aberrations.py` et `test_finance_universe_dedup.py`).
- `T4` (pile Docker & migration SQLite 0 crédit EODHD) :
  - `./scripts/compose.sh up -d --build --wait` : **5/5 conteneurs `Up (healthy)`**.
  - `finance_fundamental_facts` : `151/151` séries d'actions à saut d'échelle ré-extraites localement, **`0` ligne `Shares <= 0`** (contre `14` avant).
  - `reconcile_screener_primary_listings` : **`30 276` évaluées → `16 001` actions primaires propres, `14 275` secondaires/CDR/OTC/préférentielles déclassées** (`GOOG.TO`, `LVMH.TO`, `ASML.US`, `HEIM-PREF.ST`, `OBDU-PREF-B.ST`, `NOKBF.US` → `is_primary_listing = 0`, tandis que `ASML.AS` et `PAH3.XETRA` restent `1`).
  - `finance_screener_snapshots` + MTF + `metrics_json` (`METRICS_SCHEMA_VERSION = 9`) : **`2 773` snapshots hydratés/splits reconstruits** (`preserve_fundamentals_if_missing=False`) + **`6 501` snapshots barres seules** migrés en v9 + **`2 601` historiques multi-décennaux** (`51 507` lignes) recalculés dans `finance_annual_computed` (`ANNUAL_COMPUTED_SCHEMA_VERSION = 2`).
  - **Ré-audit empirique post-migration (`full_data_and_ratios_audit.py`)** :
    - `[A] net_debt_ebitda < 0` avec `NetDebt > 0` : **`311 → 0 cas`**
    - `[D] pe_ttm / pe_forward / pb_ratio <= 0` : **`12 → 0 cas`**
    - `[I] debt_to_equity_pct < 0` : **`137 → 0 cas`**
    - `ev_ebitda <= 0` / `peg_ratio <= 0` : **`268 → 0 cas`**
    - Sentinelle numérique `999.0` dans `metrics_json` : **`339 → 0 cas`** (`s999 = 0` partout)
    - `institutions_pct > 100 %` : **`114 (max 1 321 %) → 0 cas (max 100,0 %)`**
    - `STX.US` `roe_pct` : **`2,59 % → 156,44 %`** ; `RMV.LSE` `roe_pct` : **`2,82 % → 281,32 %`** ; `AM.PA` `roic_pct` : **`11,14 %`**
    - `ALEUP.PA` `change_1y_pct` : **`+494 900 % → -99,97 %`** (`pim_van_vliet_score` : **`95,9 → 26,7`**)
    - `SCOIN.OL` `net_payout_yield_pct` : **`+40 374 974 % → None`** ; `ALCOG.PA` `fcf_to_lt_debt_5y_pct` : **`+9,70 Md% → 127,72 %`** ; `ALQGC.PA` `beneish_m_score` / `rule_of_40_sbc_adj_pct` : **`+3,81 M / -217,8 M% → None`** ; `sma150 < 0` : **`0 cas`**.

## 5. Prochaine Tranche
- Aucune — plan intégralement terminé et vérifié en base réelle.
