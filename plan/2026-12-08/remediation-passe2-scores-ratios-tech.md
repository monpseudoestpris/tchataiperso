# Plan — Remédiation Passe 2 : Scores, Ratios & Indicateurs Techniques

- **Date** : 2026-12-08
- **Statut** : TERMINÉ (tests verts, Docker rebuild healthy, SQLite migré `metrics v10`, 0 crédit API)
- **Périmètre** : Correction des 8 anomalies identifiées lors de la 2e passe d'audit sur `finance_warehouse.db` (30 276 symboles, 0 crédit API EODHD).

## Tranches d'exécution

- **T1 — Scores & Valorisation intrinsèque** (`backend/app/finance_scores.py`, `backend/app/finance_intrinsic.py`)
  1. Corriger la double division `Ohlson O-Score` (`assets_ref_usd / 500.0` au lieu de `cur_assets_m / 500.0` qui divisait par `500 M$`).
  2. Corriger `cash_nopat_yield` dans `finance_scores.py` (`_latest(cash_nopat_l)` au lieu de `cur_nopat` comptable) et aligner `cash_nopat_v` dans `finance_intrinsic.py` sur la formule Uncle Stock (`CFO - D&A + Int*(1-T) - ΔWC`, repli propre `CFO + Int*(1-T)`).
  3. Borner les micro-dénominateurs sur `growth_rate` (clamp composants `[-0.95, 2.0]`), `altman_z_score` (`X4 = price_to_liab` plafonné à `50.0`, Z-Score borné `[-50, 50]`), `dechow_f_score` (`d_roa` borné `[-2.0, 2.0]`), et `buyback_yield` (`[-1.0, 0.35]`).
  4. Corriger `iv_residual_income` négatif (`unclestock_val=iv_ri if iv_ri > 0 else None`) et `price_to_iv = 0.0` par arrondi (`round(p_to_iv, 3) -> max(0.001, ...)` ou 4 décimales si `0 < p_to_iv < 0.001`).

- **T2 — Dividendes pré-split & Plafonds** (`backend/app/finance_ratio_guards.py`, `backend/app/finance_dividend_intel.py`, `backend/app/finance_screener.py`, `backend/app/finance_dossier.py`, `backend/app/finance_chat_tools.py`, `backend/app/finance_scores.py`)
  1. Ajouter `resolve_eod_dividend_yield_pct()` dans `finance_ratio_guards.py` détectant `ExDividendDate < LastSplitDate` (ex. `ML.PA` Michelin `14,19 %` -> `4,55 %`) et divergences fortes `Highlights.DividendYield` vs `ForwardAnnualDividendYield` / `CashDividendsPaid / MarketCap`.
  2. Appliquer `sanitize_dividend_yield_pct(..., max_pct=35.0)` sur `div_forward_yield_pct` dans `finance_dividend_intel.py` (élimine `88,89 %` sur `LARK.ST`).

- **T3 — Séries OHLC, Volatilité 36M & Frontend Pro TS** (`backend/app/finance_technicals.py`, `backend/app/finance_screener_quant_algos.py`, `backend/app/finance_buy_levels.py`, `backend/app/finance_dossier.py`, `backend/app/finance.py`, `frontend/lib/indicators-pro.ts`)
  1. Neutraliser les glitches de quantification `0.0001` et regroupements/RTO extrêmes (`FLERIE.ST`, `EAM.OL`) dans `normalize_split_adjusted_bars` et filtrer/borner les rendements aberrants dans `vol_36m_pct`.
  2. Unifier le flux de barres normalisées splits-seuls (`normalize_split_adjusted_bars`) dans `finance_buy_levels.py`, `finance_dossier.py` (`_year_q2_price_and_date_map`) et le flux graphique `finance.py`.
  3. Remplacer la somme glissante `sum += cur; sum -= old` par une somme de fenêtre directe dans `rollingMean()` de `frontend/lib/indicators-pro.ts`.

- **T4 — Tests de non-régression, Rebuild Docker & Migration SQLite (0 crédit)** (`backend/tests/test_finance_ratio_aberrations.py`, `METRICS_SCHEMA_VERSION = 10`)
  1. Ajouter les tests unitaires dédiés pour les 8 correctifs.
  2. Exécuter `pytest -k "finance"` + `npm run build` frontend.
  3. Reconstruire la stack Docker (`./scripts/compose.sh up -d --build --wait`), recalculer localement les snapshots hydratés + MTF + `v10`, et vérifier empiriquement en SQLite (médiane Ohlson, `ML.PA`, `FLERIE.ST`, `ALALO.PA`, `ALSAF.PA`, `ATLA-DKK.CO`).
