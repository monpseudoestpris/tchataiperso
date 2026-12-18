# Plan — Stress-Test Validation MCP Uncle Stock « Actions Rock and Roll » (`v15` / `annual v5`)

> **Date** : 2026-12-18 · **Objectif** : Éprouver le moteur Finance (`v15` + `annual v5`) sur **12 actions pièges inédites** (hors les 110 déjà validées, CAC 40 et `EC.PA`) contre **Uncle Stock Gold MCP** (`currency="reporting"`, `exclude_minor_exchanges=false`).

## 1. Sélection des 12 Titres « Rock and Roll » (6 catégories de pièges)

| # | Catégorie de stress-test | Ticker | Entreprise | Pièges ciblés |
| :-: | :--- | :--- | :--- | :--- |
| 1 | **GBX pence + USD + Minière** | `RIO.LSE` | Rio Tinto plc | Cotation `GBX` (÷100), reporting `USD`, cyclique, div `8 %` |
| 2 | **Afrique + NOK/USD + Méga-div** | `PNOR.OL` | PetroNor E&P Ltd | Coté `NOK`, actifs Afrique (Congo), reporting `USD`, β `-0,37`, div `28,9 %`, `P/IV 0,13` |
| 3 | **Assureur UK (`GBX`)** | `ADM.LSE` | Admiral Group plc | Bilan assureur (EV/EBITDA piège), cotation `GBX`, β `0,20` |
| 4 | **Banque régionale US** | `KEY.US` | KeyCorp | Exclusion DCF/Value Driver banque (`v13`), bilan bancaire |
| 5 | **Foncière / REIT FR** | `MERY.PA` | Mercialys SA | Réévaluations IFRS, dette élevée, div `9,9 %` |
| 6 | **Holding / Asset Manager** | `TKO.PA` | Tikehau Capital | Structure holding/gestion d'actifs, marge opé & FCF atypiques |
| 7 | **Biotech pré-revenus (NOK)** | `NYKD.OL` | Nykode Therapeutics | Pertes structurelles, Ohlson élevé, IV proche de 0 |
| 8 | **Biotech / CRO (DKK)** | `GUBRA.CO` | Gubra A/S | Multiples extrêmes, devise `DKK`, valorisation croissance |
| 9 | **Shipping cyclique + Bermudes** | `HAFNI.OL` | Hafnia Ltd | Holding `BM` cotée `NOK`, reporting `USD`, β `-0,21`, div `12,1 %`, `P/IV 0,20` |
| 10 | **Double devise rare (`SEK/PLN`)** | `ARP.ST` | Arctic Paper S.A. | Société polonaise cotée à Stockholm (`SEK`), reporting `PLN`, CRP Pologne |
| 11 | **Pétrole Afrique/LatAm à Paris** | `MAU.PA` | Maurel & Prom SA | Coté `EUR`, reporting `USD`, β `0,10`, actifs Gabon/Venezuela/Tanzanie |
| 12 | **Minière en restructuration (`GBX`)** | `AAL.LSE` | Anglo American plc | Cotation `GBX`, reporting `USD`, actifs Afrique du Sud/LatAm, FCF volatil |

## 2. Protocole d'Audit (5 couches par titre)

Pour chacun des 12 titres, extraction automatisée depuis notre SQLite Docker (`v15`) et comparaison croisée avec **Uncle Stock Gold MCP** :

1. **Comptes & Bilans TTM/MRQ (6 postes)** : CA, Résultat Net, FCF, Total Actifs, Dette Totale, Capitaux Propres (contrôle strict de la conversion FX et de l'échelle `GBX ÷ 100` / `PLN` / `NOK` / `USD`).
2. **Ratios de base (7 métriques)** : P/E, P/B, EV/EBITDA, Current Ratio, Debt/Equity %, Marge Opérationnelle %, Rendement Dividende %.
3. **Scores `v15` (8 scores)** : Piotroski, Altman Z, Ohlson O %, Beneish M, Quality, Financial Health, Uncle Stock Score, IH Score.
4. **Valorisations Intrinsèques `v15` (WACC + 7 modèles `Price / IV`)** : WACC (vérification CRP Damodaran & plancher `Ke`), Composite, DCF FCF, Buffett, Graham, Peter Lynch, RIM, Value Driver + vérification absence d'outlier `dcf_oe_quadratic`.
5. **Cohérence courbe historique (`annual v5`)** : vérification sur 2–3 cas critiques (`PNOR.OL`, `HAFNI.OL`, `ARP.ST`) qu'il n'y a aucun décrochage artificiel entre `FY 2024` et `TTM`.

## 3. Découpage d'Exécution (3 Slices)

1. **Slice 1 — Extraction locale & Interrogation MCP (2 vagues de 6 titres)** :
   - Extraire les 12 snapshots locaux `v15` (Dossier + Screener + `cost_of_capital`) dans `scratch/run12_rocknroll_local.json`.
   - Interroger Uncle Stock Gold MCP en 2 vagues parallèles de 6 (`search_stocks` + fallback `get_stock_history` si besoin, incluant `WACC`).
2. **Slice 2 — Diagnostic & Classification des écarts** :
   - Exécuter le script de comparaison 5 couches.
   - Classer chaque écart significatif en : **(a) Bug / règle générale locale à corriger**, **(b) Écart amont EODHD vs Uncle Stock**, ou **(c) Différence méthodologique assumée** (ex. CRP Damodaran vs spread souverain extrême).
3. **Slice 3 — Correctifs généraux (si détectés), Tests & Journalisation** :
   - Si ≥ 1 règle générale émerge : implémenter + tests unitaires + rebuild Docker + re-contrôle.
   - Archiver le Run #12 « Rock and Roll » dans `plan/2026-12-08/validation-unclestock-runs.md` et `validation-unclestock-ledger.json` (total = 122 titres + 40 CAC 40 + `EC.PA` = 163 validations) et mettre à jour `HANDOFF.md`.

## 4. Critères de Sortie
- [ ] 12/12 titres matchés sur Uncle Stock Gold MCP (avec remplacement immédiat si un titre est absent du catalogue MCP).
- [ ] 0 erreur de devise ou d'échelle (`GBX ÷ 100`, `SEK/PLN`, `NOK/USD`, `EUR/USD`).
- [ ] Toute anomalie générale détectée corrigée et couverte par un test unitaire dédié.
- [ ] Rapport synthétique en français avec tableaux comparatifs et verdict par catégorie.
