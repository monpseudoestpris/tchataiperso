# Intégration du Guide HTML « Algorithmes de Screening » & Extension Quantitative du Screener

- **Créé le** : 2026-11-28
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
À partir de l'étude de référence de 31 pages *« Algorithmes et métriques de screening actions : architectures fondamentales, techniques et hybrides »* :
1. **Intégrer le document complet en page HTML interactive et imprimable** dans **Marchés Financiers** (`frontend/public/guides/quant-screening-algorithms-guide.html`), accessible comme **Guide 4/4** dans `FinanceHelpModal`, l'en-tête *Marchés Financiers* et la barre du *Screener* (sommaire sticky, recherche instantanée, thème clair/sombre synchronisé, pipeline SVG 4 couches, graphiques comparatifs TUM / Trending Value / McLean & Pontiff, tableaux complets et bibliographie pliable, zéro CDN externe).
2. **Extraire et implémenter 100 % localement (`0 crédit EODHD`, `0 migration DDL`) les algorithmes, normalisations statistiques et presets absents du Screener** :
   - **Normalisation statistique institutionnelle** : Z-Score winsorisé (±3σ) + transformation non linéaire MSCI (`scoring_method = "zscore_msci"`), **neutralisation sectorielle** (`sector_neutral`) et **verrou non linéaire Anti-Value Trap** (`anti_value_trap_gate`).
   - **Liquidité, Forensique & Routage sectoriel** : ratio d'illiquidité d'Amihud (`amihud_illiq`, `zero_vol_days_pct`), Altman `Z''` hors industrie & routage auto (`altman_z_double_prime`, `altman_z_adapted`), `fs_score_10` (`/10`), accruals `tata_accruals_pct`, `roiic_3y_pct`, `sgr_pct`, `net_payout_yield_pct`, `is_reit_sector` + `p_ffo` + `ltv_pct` (REITs), `rotce_pct` (Banques), `rule_of_40_sbc_adj_pct` (SaaS hors SBC).
   - **Momentum quantitatif & PEAD** : `mom_12_1_pct`, `mom_6_1_pct`, `vol_36m_pct`, `risk_adj_mom_score`, `frog_in_pan_id`, `sue_score`, `earnings_surprise_pct`.
   - **Analyse technique de screening** : `sma150`, `sma200_slope_20d_pct`, `minervini_7_rules` + `minervini_score` (`/8`), `weinstein_stage` (`1..4` sur 30 WMA hebdo), `mansfield_rs`, `dmi_plus`/`dmi_minus`/`dmi_bullish`, `ttm_squeeze_state`, `boll_squeeze_6m`, `atr_ratio_5_60`, `vcp_detected`, `nr7_inside_signal`, `pocket_pivot_signal`, `episodic_pivot_signal`, `gap_open_pct`.
   - **8 nouveaux Presets institutionnels** (portant le total à **51 presets**) exposés dans l'UI et l'outil tchat/Jarvis `finance_screener_query`.

## 2. Décisions d'Architecture (Two-Way Doors)
- **Zéro migration DDL SQLite & Zéro appel réseau EODHD** : stockage dans `metrics_json` (`METRICS_SCHEMA_VERSION = 4`) avec backfill asynchrone automatique non-bloquant et filtrage SQL Passe 1 (`json_extract`).
- **Architecture Sprout stricte** : extraction dans `backend/app/finance_screener_quant_algos.py` et `backend/app/finance_screener_scoring.py` sans alourdir les fichiers > 800 lignes.
- **Rétrocompatibilité totale** : maintien par défaut de `scoring_method = "percentile"`.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Page HTML « Algorithmes & Métriques de Screening » (`Guide 4/4`) & Intégration Aide Finance**
  `[Two-Way] · [Runtime] · [~480 lines / 4 files] · [Seams checked: Yes]`
- [x] **T2 — Module Sprout Backend : Algorithmes Quantitatifs, Forensiques, Sectoriels & Techniques (`__v = 4`)**
  `[Two-Way] · [Runtime] · [~450 lines / 4 files] · [Seams checked: Yes]`
- [x] **T3 — Normalisation Statistique Institutionnelle (Z-Score MSCI, Neutralisation Sectorielle, Anti-Value Trap) & 8 Nouveaux Presets**
  `[Two-Way] · [Runtime] · [~380 lines / 5 files] · [Seams checked: Yes]`
- [x] **T4 — Interface Screener (Contrôles de Normalisation, Colonnes, Badges Signaux), Tests Frontend & Documentation**
  `[Two-Way] · [Runtime] · [~280 lines / 6 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers créés / modifiés** :
  - Aide HTML : `frontend/public/guides/quant-screening-algorithms-guide.html`, `frontend/components/finance-help-modal.tsx`, `frontend/components/finance-modal.tsx`.
  - Backend Screener : `backend/app/finance_screener_quant_algos.py`, `backend/app/finance_screener_scoring.py`, `backend/app/finance_screener_metrics.py`, `backend/app/finance_screener_presets.py`, `backend/app/finance_screener.py`, `backend/app/routers/finance.py`, `backend/app/finance_chat_tools.py`, `backend/tests/test_finance_screener_quant_algos.py`, `backend/tests/test_finance_screener_presets.py`.
  - Frontend Screener & Doc : `frontend/lib/finance-api.ts`, `frontend/lib/finance-screener-columns.ts`, `frontend/components/finance-screener-presets-bar.tsx`, `frontend/components/finance-screener-panel.tsx`, `frontend/tests/finance-screener-presets.test.mjs`, `GLOSSARY.md`, `HANDOFF.md`.
- **Commandes exécutées & résultats** :
  - `HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests -q` -> **PASS (`746 passed, 0 failed`)**.
  - `npm --prefix frontend run typecheck` -> **PASS (`0 error`)**.
  - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/components/finance-help-modal.tsx frontend/components/finance-screener-presets-bar.tsx frontend/components/finance-screener-panel.tsx frontend/lib/finance-screener-columns.ts frontend/lib/finance-api.ts --max-warnings 0` -> **PASS (`0 error, 0 warning`)**.
  - `npm --prefix frontend test` -> **PASS (`69 passed, 0 failed`)**.
  - `npm --prefix frontend run build` -> **PASS (`next build` Turbopack OK)**.

## 5. Prochaine Tranche
Aucune — plan terminé.
