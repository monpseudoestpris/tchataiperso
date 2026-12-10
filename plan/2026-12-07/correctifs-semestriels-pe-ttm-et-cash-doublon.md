# Correctifs TTM Semestriels, PER TTM Comptable, YoY 12 Mois & Garde-fou Anti-Doublon Trésorerie

Créé le : 2026-12-07 · Statut : TERMINÉ

## Demande & Objectif Vérifiable
Suite aux validations de **Dassault Aviation (`AM.PA`)** et **Fountaine Pajot (`ALFPC.PA`)** (publications semestrielles françaises, exercices décalés et trésorerie placée en CT) :
1. **Anti-double-comptage `Cash + ShortTermInvestments` (`NetDebt`)** : privilégier `cashAndShortTermInvestments` d'EODHD lorsqu'il est présent et `>= cash` (et sinon plafonner `cash + sti` par `CurrentAssets - Inventory - AccountsReceivable`), afin de ne plus compter deux fois les VMP lorsque `cash` les inclut déjà (`ALFPC.PA` `FY25`, `ADP.PA`) ni déduire les portefeuilles d'actifs assurés (`ALV.XETRA`, `ADM.LSE`), tout en gardant `cash + sti` complet sur les industrielles/tech (`NVDA.US`, `TTE.PA`, `AM.PA`).
2. **PER TTM comptable (`pe_ttm`)** : calculer prioritairement `pe_ttm = price_rep / eps_ttm` (`None` si `eps_ttm <= 0`), éliminant le `Highlights.PERatio` EODHD cassé sur les valeurs semestrielles (`ALFPC.PA` : `26,46×` → **`6,64×`**).
3. **Flux TTM 12 mois glissants (`cfo_ttm_m`, `fcf_ttm_m`, `ebit_ttm_m`, `ebitda_ttm_m`, `fcf_yield_pct`), bilan intermédiaire récent (`net_debt_m`, `p_tbv`, `ev_eur_m`, `current_ratio`) & YoY à 12 mois (`eps_q_yoy_pct`, `rev_yoy_pct`)** : supporter nativement `4 × 3 mois` ET `2 × 6 mois`, exiger un vrai bilan intermédiaire complet, reporter le dernier `GoodwillAndIntangibleAssets` connu s'il est omis au trimestre, et comparer à **12 mois d'écart** (même durée de période).
4. **Ré-extraction & recalcul local à 0 crédit EODHD** + reconstruction complète de la pile Docker + contrôle en direct.

## Découpage & Suivi des Tranches
- [x] **T1 — Gardes comptables dans `finance_statements.py` (`_complete_balance_gaps`, `compute_ttm_flow`, `latest_interim_balance_date`, `compute_interim_yoy_pct`, `compute_accounting_pe_ttm`) + tests unitaires**
  `Two-Way · Runtime · ~160 lignes / 2 fichiers · Seams checked: Yes`
- [x] **T2 — Câblage `pe_ttm`, flux TTM, bilan récent et YoY 12M dans `finance_screener.py`, `finance_screener_metrics.py` (`METRICS_SCHEMA_VERSION = 7`), `finance_screener_presets_uncle_stock.py` & `finance_dossier.py`**
  `Two-Way · Runtime · ~130 lignes / 4 fichiers · Seams checked: Yes`
- [x] **T3 — Rebuild Docker complet + ré-extraction/recalcul local 0 crédit (`1 552` bilans + `2 610` snapshots) + contrôle live**
  `Two-Way · Runtime (DB dérivée + ops) · script scratch · Seams checked: N/A`

## Journal de Preuves
- **Tests unitaires & intégration Backend** :
  - `backend/tests/test_finance_statements_eodhd_guards.py` + `test_finance_dual_currency.py` + `test_finance_statements.py` + `test_finance_screener.py` : **`48 passed, 0 failed`**.
  - Suite Screener complète (`pytest -k "screener" backend/tests`) : **`34 passed, 0 failed`**.
- **Reconstruction Docker & Recalcul SQLite 0 crédit EODHD** :
  - `./scripts/compose.sh up -d --build --wait` : 5 conteneurs `Up (healthy)`.
  - `scratch/recompute_semiannual_and_cash_guards.py` : **`1 552` titres** ré-extraits localement dans `finance_fundamental_facts` + `finance_annual_computed` (assainissement `Cash / VMP`), puis **`2 610` snapshots fondamentaux** mis à jour en `metrics_json.__v = 7` (0 crédit EODHD).
- **Contrôle Live (`scratch/verify_dual_currency_live.py`)** :
  - **`ALFPC.PA`** : `pe_ttm` `26,46` → **`6,64`** ; `current_ratio` `7,30` → **`1,37`** ; `NetDebt FY25` `-180,87 M€` → **`-86,60 M€`** ; `net_debt_m` (S1 26) = **`-88,96 M€`** ; `cfo_ttm_m` = **`17,15 M€`** (match exact US `17,15 M€`) ; `eps_ttm_eur` = **`11,87 €`** (US `11,86 €`).
  - **`AM.PA`** : `pe_ttm` = **`25,34`** ; `ebit_ttm_m` `593,5` → **`767,06 M€`** (US `767,14 M€`) ; `cfo_ttm_m` `1 848,5` → **`1 461,50 M€`** (US `1,46 Md€`) ; `fcf_ttm_m` `1 653,8` → **`1 336,58 M€`** (US `1,34 Md€`) ; `net_debt_m` `-9 236` → **`-9 914,07 M€`** (S1 26) ; `eps_q_yoy_pct` = **`+9,23 %`** (12 mois).
  - **`NVDA.US`** : `pe_ttm` = **`14,92`** (GAAP) ; `cfo_ttm_m` = **`146,82 Md€`** (US `146,92 Md€`) ; `fcf_ttm_m` = **`137,45 Md€`** (US `137,98 Md€`) ; `ebitda_ttm_m` = **`254,54 Md€`** (US `253,55 Md€`).
  - **`TTE.PA`** : `eps_ttm_eur` = **`9,33 €`** (US `9,32 €`) ; `ebit_ttm_m` = **`36,22 Md€`** (US `36,82 Md€`).
  - **`ADP.PA`, `ALV.XETRA`, `ADM.LSE`** : double comptage VMP et portefeuilles assurantiels éliminés de `NetDebt`.

## Prochaine Tranche
Aucune (plan terminé).
