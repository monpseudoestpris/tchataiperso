# HANDOFF — État de Session

## 1. Aperçu du Projet
Application full-stack (`backend/` FastAPI + SQLite `finance_warehouse.db`, `frontend/` Next.js + TradingView Lightweight Charts v5) avec module Finance (screener ~30 276 symboles, 31 scores Uncle Stock, 13 modèles de valorisation intrinsèque, indicateurs techniques MTF, niveaux d'achat, backtest `vectorbt`).

## 2. Santé de Référence
- **Tests backend** : `test_finance_ratio_aberrations.py` + `test_finance_universe_dedup.py` + `test_finance_scores.py` (`23 passed`), `test_finance.py` (`40 passed`), suite complète `pytest -k "finance"` (`305+ passed`, 0 régression liée aux modifications ; seuls 2 tests synthétiques datés dans `test_finance_thematic_reports.py` échouent hors scope).
- **Frontend** : `npx tsc --noEmit` passe avec 0 erreur.
- **Docker** : 5 services (`clair-api`, `clair-web`, `clair-db`, `clair-hermes`, `clair-searxng`) `Up (healthy)` ; `METRICS_SCHEMA_VERSION = 11`, `ANNUAL_COMPUTED_SCHEMA_VERSION = 3`.

## 3. Plan Actif
- **Validation croisée Uncle Stock Gold (50 actions aléatoires Europe/USA)** : [validation-unclestock-runs.md](file:///home/chabert/Projets/tchataiperso/plan/2026-12-08/validation-unclestock-runs.md) · Ledger : [validation-unclestock-ledger.json](file:///home/chabert/Projets/tchataiperso/plan/2026-12-08/validation-unclestock-ledger.json).
  - **Runs #1–#4 (40 actions)** + **4 règles générales déployées en `v11`** (`9 429` lignes SQLite migrées à 0 crédit API) + **Run #5 de contrôle (10 nouvelles actions, 3 couches : bilans + ratios + scores)** terminé le 2026-12-08 : **52/54 lignes comptables exactes (96,3 %)**, **0 aberration sur les ratios**, **Altman Z 9/9**, **Ohlson O-Score 9/9**, **Beneish M 8/9**, **Quality 10/10** alignés avec Uncle Stock Gold. Aucune nouvelle règle corrective détectée.

## 4. Travaux Ponctuels Récents
- **Remédiation Passe 2 terminée** ([remediation-passe2-scores-ratios-tech.md](file:///home/chabert/Projets/tchataiperso/plan/2026-12-08/remediation-passe2-scores-ratios-tech.md)) :
  - `Ohlson O-Score` corrigé (`assets_ref_usd / 500.0`) : médiane passée de `81,55 %` à **`1,57 %`** (`> 50 %` : `1 892` → `295` sociétés), `Uncle Stock Score` médian `55,45` → `64,17`, `Financial Health` médian `50,11` → `69,53`.
  - `Cash-NOPAT yield` branché sur `cash_nopat_l`, `Altman Z` borné `[-50, 50]`, `Dechow` `d_roa` borné, `Growth rate` borné `[-95 %, +200 %]`, `iv_residual_income` négatif exclu (`None`), `price_to_iv` non arrondi à `0.0`.
  - `resolve_eod_dividend_yield_pct` neutralise les dividendes pré-split (`ML.PA` `14,19 %` → `4,55 %`) et `div_forward_yield_pct` plafonné à `35 %` (`LARK.ST` `88,89 %` → `None`).
  - `normalize_split_adjusted_bars` neutralise les glitches `0.0001` et RTO extrêmes (`FLERIE.ST` `vol_36m_pct` `390 839 %` → `64,02 %`), aligné dans `finance_buy_levels.py`, `finance_dossier.py`, `finance.py`, et `rollingMean()` corrigé dans `frontend/lib/indicators-pro.ts`.

## 5. Risques & Blocages Connus
- Les 4 anomalies identifiées lors des Runs #1–#4 sont toutes corrigées et validées sur le Run #5 (`v11`).
- `backfill_annual_computed_fast (v3)` interrompu avant fin lors du kill de `task-2038` (à relancer rapidement en autonomie si besoin, non bloquant pour le screener `v11`).
- Différence méthodologique connue (non bloquante) : `Financial Health` local applique une pondération moyenne alors qu'Uncle Stock pénalise plus fortement les profils à `Altman Z < 1.8` ou `Ohlson > 50%`.

## 6. Prochaine Action Immédiate
Validation Uncle Stock Gold bouclée sur 50 actions (0 nouvelle règle à corriger). Prêt pour l'étape suivante souhaitée par l'utilisateur (ex. LVMH / Schneider, ou commit Git si demandé).
