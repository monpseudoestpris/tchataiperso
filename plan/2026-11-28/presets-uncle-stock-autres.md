# Intégration des 19 Préréglages Uncle Stock dans la liste « Autres » du Screener

- **Créé le** : 2026-11-28
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Extraire les **19 préréglages distincts** issus des 21 captures d'écran Uncle Stock du répertoire `/home/chabert/Documents/screener_images` (`10-42-28` et `10-42-36` étant deux vues de `Baggers Monde 2 2`, et `10-43-14` un recadrage partiel accidentel de 1 Ko) et les intégrer dans l'onglet **Screener** de cLAIr au sein d'une liste de préréglages **« Autres »** :
1. `Stratégie 3 conq` (`PER < 13`, `Dette/FP < 70 %`, `TCAM RN 5A > 30 %`, tri `Perf 1A desc`)
2. `Baggers Monde 2 2` (`Surperf 6M vs Secteur > 4 %`, `Cap ≥ 6,5 M€`, `Current Ratio > 1,6`, `EBIT > 0`, `US Score > 65`, `EV/CA < 0,60`, `TCAM CA 5A > 5 %`, `Allen EV/EBITDA < 6`, hors financières/foncières, Europe + Asie-Pacifique)
3. `Stratégie 4 conqu` (`PER < 15`, `Dette/FP < 70 %`, `TCAM RN 5A > 30 %`, tri `Perf 1A desc`)
4. `Abadie - deep val (NCAV)` (`P/NCAV < 0,67`, `CFO > 0`, Amérique du Nord + Europe)
5. `NCAV + NNCW` (`P/NCAV < 2,0`, `P/NNWC < 3,0`)
6. `NCAC<0.67 + EV/EB` (`P/NCAV < 0,67`, `Allen EV/EBITDA < 0`, Europe)
7. `Ultra Baggers Mix (P/GP)` (`Price/Gross Profit < 0,50`, `BPA < 11 €`, `Current Ratio > 1,5`, `Cap < 460 M€`, `Croiss. CA 1A > 8 %`, Europe)
8. `Ultra Baggers Cro` (`Price/Gross Profit < 0,75`, `Croiss. CA 1A > 8 %`, `EV/EBITDA < 5`, `Cap < 460 M€`, Europe)
9. `Ultra Baggers Cyc` (`P/S < 0,40`, `P/TBV < 1,0`, `EBITDA > 0`, `Dette nette/FP < 100 %`, `Cap < 460 M€`, Europe)
10. `Baggers Europe 20` (`Cap ≥ 4,6 M€`, `EV/CA < 0,40`, `Surperf 6M vs Secteur > 4 %`, `US Score > 65`, `EBIT > 0`, Europe)
11. `micro cap pio + n` (`Cours/VI < 0,80`, `Cap < 275 M€`, `VE ≤ 0 M€`, Amérique du Nord + Europe)
12. `Stratégie 1 conqu` (`P/B < 0,80`, `PER < 13`, `Dette/FP < 60 %`, Europe, tri `Perf 1A desc`)
13. `Uncle stock score` (`Perf 6M > 10 %`, Europe, tri `US Score desc`)
14. `NCAV<0.67 + EV/EB` (`P/NCAV < 0,67`, `Allen EV/EBITDA < 0`, `Cours > 0,92 €`, `FCF/Dette LT moy. 5A > 10 %`, Amérique du Nord + Europe)
15. `Baggers Europe 2` (`P/S < 0,30`, `EV/EBITDA < 6`, `P/TBV < 1,0`, `Surperf 6M vs Secteur > 4 %`, `Cap ≥ 4,6 M€`, Europe)
16. `Greenblatt + scor` (`ROIC > 15 %`, `EBIT Yield > 17 %`, `Piotroski moy. 5A > 5`, `US Score > 65`, hors financières/foncières, Amérique du Nord + Europe, tri `ROIC desc`)
17. `Greenblatt magic` (`ROIC > 15 %`, `EBIT Yield > 17 %`, hors financières/foncières, Amérique du Nord + Europe, tri `ROIC desc`)
18. `Abadie - deep val (Expert P7)` (`Current Ratio > 2`, `P/B < 1`, `P/CFO < 10`, `Allen EV/EBITDA < 10`, `Piotroski continu > 6`, Amérique du Nord + Europe)
19. `Ultra Baggers Mix (P/S)` (`P/S < 0,50`, `BPA < 11 €`, `Current Ratio > 1,5`, `Cap < 460 M€`, `Croiss. CA 1A > 8 %`, Europe)

## 2. Décisions Validées (Two-Way Door)
- **Zéro migration DDL** : enrichissement 100 % local (0 crédit EODHD) de `metrics_json` (`METRICS_SCHEMA_VERSION = 3`) avec backfill asynchrone automatique non-bloquant.
- **Architecture Sprout** : `finance_screener_presets.py` (> 800 L) et `finance_screener_metrics.py` (> 800 L) restent propres grâce au module Sprout dédié `backend/app/finance_screener_presets_uncle_stock.py`.
- **Liste « Autres » ergonomique** : famille `id = "autres"` (`Autres`) accessible à la fois comme onglet de famille et via un sélecteur déroulant dédié `Liste « Autres » (19)…` dans `FinanceScreenerPresetsBar`, avec pré-sélection automatique réversible des zones géographiques (`default_market_zones`) enregistrées dans chaque filtre Uncle Stock.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Moteur Backend : Ratios Uncle Stock complémentaires & 19 Préréglages « Autres »**
  `[Two-Way] · [Runtime] · [~420 lines / 5 files] · [Seams checked: Yes]`
- [x] **T2 — Interface Screener : Liste de préréglages « Autres », Zones par défaut, Tests & Documentation**
  `[Two-Way] · [Runtime] · [~160 lines / 5 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **T1 (Backend)** :
  - Fichiers créés/modifiés : `backend/app/finance_screener_presets_uncle_stock.py`, `backend/app/finance_screener_metrics.py`, `backend/app/finance_screener_presets.py`, `backend/app/finance_screener.py`, `backend/app/finance_chat_tools.py`, `backend/tests/test_finance_screener_presets.py`.
  - Exécution : `HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests -q` -> **740 passed, 0 failed**.
- **T2 (Frontend & Documentation)** :
  - Fichiers modifiés : `frontend/lib/finance-api.ts`, `frontend/lib/finance-screener-columns.ts`, `frontend/components/finance-screener-presets-bar.tsx`, `frontend/components/finance-screener-panel.tsx`, `frontend/components/finance-screener-panel.module.css`, `frontend/tests/finance-screener-presets.test.mjs`, `GLOSSARY.md`, `HANDOFF.md`.
  - Exécutions :
    - `npm --prefix frontend run typecheck` -> **0 error**
    - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/lib/finance-api.ts frontend/lib/finance-screener-columns.ts frontend/components/finance-screener-presets-bar.tsx frontend/components/finance-screener-panel.tsx --max-warnings 0` -> **0 error, 0 warning**
    - `npm --prefix frontend test` -> **65 passed, 0 failed**

## 5. Prochaine Tranche
Aucune — plan terminé.
