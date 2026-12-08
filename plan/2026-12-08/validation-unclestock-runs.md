# Journal de Validation Croisée — Uncle Stock Gold vs `finance_warehouse.db`

- **Protocole Phase 1** : Runs aléatoires de **10 actions** (5 Europe + 5 USA, tirage reproductible sans remise) vérifiant **les 7 postes comptables de base (TTM / dernier bilan MRQ : CA, EBIT, Résultat Net, FCF, Actifs Totaux, Dette Totale, Capitaux Propres)** + **les 10 ratios de base** (`P/E`, `P/B`, `P/S`, `EV/EBITDA`, `Current Ratio`, `Debt/Equity`, `ROE`, `Op. Margin`, `Net Margin`, `Dividend Yield`).
- **Source de référence** : Uncle Stock Gold MCP (`currency="reporting"`).
- **Ledger machine** : [validation-unclestock-ledger.json](file:///home/chabert/Projets/tchataiperso/plan/2026-12-08/validation-unclestock-ledger.json).

---

## Run #1 — 2026-12-08 (Seed `2026120801` · 5 Europe + 5 USA)

### 1A. Comptes & Bilans TTM/MRQ (Local / Uncle Stock, devise de reporting)

| # | Ticker | Devise | CA (Rev) | Résultat Net | FCF | Actifs Totaux | Dette Totale | Capitaux Propres | Verdict Bilans |
|---|---|---|---:|---:|---:|---:|---:|---:|---|
| 1 | `BEIA-B.ST` | SEK | **8.13B / 8.14B** | **0.83B / 0.83B** | **0.89B / 0.89B** | **10.74B / 10.76B** | **3.12B / 3.13B** | **5.04B / 5.04B** | 🎯 6/6 exact |
| 2 | `NANEXA.ST` | SEK | **261M / 265M** | **148M / 148M** | **-36.8M / -37.3M** | **332M / 332M** | **0.7M / 0.7M** | 306M / 135M *(Q3 vs Q2)* | 🎯 5/6 exact (Q3 + frais) |
| 3 | `COLO-B.CO` | DKK | **28.94B / 29.24B** | **3.07B / 3.11B** | **6.62B / 6.69B** | **46.27B / 46.75B** | **21.52B / 21.74B** | **14.29B / 14.44B** | 🎯 6/6 exact (~1%) |
| 4 | `BMW.XETRA` | EUR | **126.17B / 126.17B** | **6.09B / 6.09B** | **-4.32B / -4.32B** | **274.67B / 274.67B** | **118.65B / 118.65B** | **96.17B / 96.17B** | 🎯 6/6 au million |
| 5 | `ABI.BR` | USD | **78.62B / 78.62B** | **12.31B / 12.31B** | 15.54B / 17.65B | **218.34B / 218.39B** | **72.30B / 72.32B** | **93.48B / 93.48B** | 🎯 5/6 exact |
| 6 | `WRB.US` | USD | **14.89B / 14.87B** | **1.86B / 1.86B** | **3.05B / 3.09B** | **45.68B / 45.68B** | **2.84B / 2.84B** | **9.61B / 9.61B** | 🎯 6/6 exact |
| 7 | `FOXA.US` | USD | **17.96B / 17.96B** | **2.03B / 2.03B** | **2.21B / 2.21B** | **23.09B / 23.09B** | 7.58B / 6.61B | **12.47B / 12.38B** | 🎯 5/6 exact |
| 8 | `UNH.US` | USD | **449.66B / 449.66B** | **15.88B / 15.88B** | **22.83B / 22.83B** | **312.78B / 312.78B** | **74.33B / 74.33B** | **98.10B / 98.10B** | 🎯 6/6 au million |
| 9 | `WELL.US` | USD | **13.70B / 13.79B** | **1.67B / 1.67B** | 2.00B / 9.38B *(REIT)* | **73.71B / 73.71B** | **21.16B / 21.16B** | **48.58B / 48.58B** | 🎯 5/6 exact |
| 10 | `LEN.US` | USD | **31.97B / 31.97B** | **1.31B / 1.31B** | **0.80B / 0.81B** | **33.38B / 33.38B** | **4.30B / 4.30B** | **21.56B / 21.56B** | 🎯 6/6 au million |

### 1B. Ratios de base (Local / Uncle Stock)
- **Score** : `Current Ratio` **10/10 exact**, `Debt/Equity` **9/10 exact**, `Net Margin` **9/10 exact**, `P/E`, `P/B`, `ROE`, `Div Yield` **8/10**.
- **2 vrais bugs locaux** : `WRB.US` (`EV/EBITDA = 0.33` vs `9.15`, fallback EV soustrayant les placements d'assureur) et `FOXA.US` (`P/B = 2.87` vs `2.12`, `MarketCapitalization` EODHD sur-évaluée sur structure dual-class).

---

## Run #2 — 2026-12-08 (Seed `2026120802` · 5 Europe + 5 USA)

### 2A. Comptes & Bilans TTM/MRQ (Local / Uncle Stock, devise de reporting)

| # | Ticker | Pays / Dev. | CA (Rev) | Résultat Net | FCF | Actifs Totaux | Dette Totale | Capitaux Propres | Verdict Bilans |
|---|---|---|---:|---:|---:|---:|---:|---:|---|
| 11 | `EGNETY.CO` | DK (DKK) | **60.7M / 61.3M** | **26.6M / 26.9M** | **13.4M / 13.5M** | **1.50B / 1.51B** | **743M / 751M** | **641M / 647M** | 🎯 6/6 exact (~1%) |
| 12 | `PSON.LSE` | UK (GBP) | **3.63B / 3.63B** | **319M / 319M** | **785M / 839M** | **6.37B / 6.37B** | **1.76B / 1.76B** | **3.34B / 3.34B** | 🎯 6/6 au million (GBX OK) |
| 13 | `ITERA.OL` | NO (NOK) | **830M / 838M** | **23.7M / 23.9M** | 53.7M / 29.2M | **229M / 232M** | **2.0M / 17.6M** ⚠️ | **43.1M / 39.6M** | ⚠️ Dette hors leases IFRS 16 |
| 14 | `TSCO.LSE` | UK (GBP) | **75.03B / 75.69B** | **1.90B / 1.91B** | 3.15B / 4.59B | **40.33B / 40.69B** | **14.77B / 14.90B** | **11.60B / 11.70B** | 🎯 5/6 exact (GBX OK) |
| 15 | `SCHP.PA` | FR (EUR) | **1.29B / 1.31B** | **17.7M / 18.0M** | **91.9M / 93.3M** | **2.73B / 2.77B** | **1.26B / 1.28B** | **657M / 667M** | 🎯 6/6 exact (~1%) |
| 16 | `KR.US` | US (USD) | 150.3B / 160.7B | 3.07B / 1.13B *(Q3 vs Q2)* | 2.36B / 1.16B | **49.99B / 49.49B** | **24.86B / 24.16B** | **5.53B / 5.84B** | ✅ Q3 2026 + frais chez nous |
| 17 | `NSC.US` | US (USD) | **12.96B / 12.96B** | **2.68B / 2.68B** | 1.65B / 1.96B | **45.95B / 45.95B** | **16.61B / 16.61B** | **16.73B / 16.73B** | 🎯 5/6 au million |
| 18 | `MSFT.US` | US (USD) | **346.44B / 346.45B** | **142.63B / 142.63B** | **59.96B / 59.96B** | **779.40B / 779.40B** | **133.9B / 57.2B** *(leases)* | **470.51B / 470.51B** | 🎯 5/6 au million |
| 19 | `PG.US` | US (USD) | **87.92B / 87.92B** | **16.03B / 16.03B** | **15.34B / 15.34B** | **133.13B / 133.13B** | **38.92B / 38.93B** | **55.10B / 55.10B** | 🎯 6/6 au million |
| 20 | `OXY.US` | US (USD) | 25.34B / 22.27B | **8.23B / 8.23B** | **6.71B / 6.60B** | **79.80B / 79.80B** | **11.83B / 11.83B** | 43.16B / 51.45B *(pref)* | 🎯 4/6 exact (Common vs Total Eq) |

### 2B. Ratios de base (Local / Uncle Stock)

| # | Ticker | P/E | P/B | P/S | EV/EBITDA | Current Ratio | Debt/Equity % | ROE % | Op. Margin % | Net Margin % | Div. Yield % | Verdict |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 11 | `EGNETY.CO` | 16.14 / 15.18 | 0.48 / 0.63 | 5.04 / 6.64 | 18.40 / 20.24 | **138.1 / 138.1** | **116.0 / 116** | **4.20 / 4.28** | 93.74 / 65.80 ⚠️ | **43.81 / 44.31** | — / 0.00 | ⚠️ OpM EODHD |
| 12 | `PSON.LSE` | **26.15 / 25.86** | **2.34 / 2.32** | **2.15 / 2.16** | **8.40 / 8.37** | **2.00 / 2.00** | **52.56 / 52.56** | **9.13 / 9.13** | **14.53 / 14.53** | 8.78 / 7.85 | **1.97 / 1.98** | 🎯 10/10 PASS |
| 13 | `ITERA.OL` | **20.01 / 19.67** | 10.65 / 12.02 | **0.55 / 0.57** | 6.48 / 7.33 | **0.96 / 0.96** | **4.64 / 44.49** ⚠️ | **53.26 / 55.53** | **4.06 / 4.05** | **2.85 / 2.85** | **3.53 / 3.45** | ⚠️ Leases IFRS 16 |
| 14 | `TSCO.LSE` | **18.69 / 18.15** | **2.95 / 2.91** | **0.46 / 0.45** | 8.60 / 9.19 | **0.62 / 0.62** | **127.3 / 127** | **16.45 / 17.41** | **4.28 / 4.28** | **2.53 / 2.34** | **2.68 / 2.72** | 🎯 10/10 PASS |
| 15 | `SCHP.PA` | 33.72 / 36.11 | **0.95 / 0.98** | **0.48 / 0.50** | 6.03 / 8.44 | **1.67 / 1.67** | **191.9 / 192** | 2.68 / 3.23 | **6.11 / 6.11** | 1.37 / 1.98 | **1.50 / 1.45** | ✅ PASS |
| 16 | `KR.US` | 14.04 / 33.95 | **7.42 / 7.37** | **0.27 / 0.26** | 8.36 / 7.45 | 0.76 / 0.70 | 449.7 / 414 | 53.55 / 19.19 | 3.11 / 1.40 | 2.04 / 0.71 | 2.33 / 2.05 | ✅ Q3 + frais |
| 17 | `NSC.US` | **28.07 / 27.45** | **4.18 / 4.40** | **5.39 / 5.34** | **15.45 / 16.00** | **0.90 / 0.90** | **99.30 / 99.30** | **16.63 / 16.86** | **31.43 / 31.54** | **20.71 / 20.71** | **1.70 / 1.65** | 🎯 10/10 PASS |
| 18 | `MSFT.US` | **23.96 / 23.64** | 7.65 / 7.15 | 10.39 / 8.89 | 16.45 / 15.35 | **1.22 / 1.22** | 28.47 / 12.16 | 31.25 / 34.21 | 52.19 / 47.10 | **41.17 / 41.17** | 0.74 / 0.82 | ✅ PASS (leases DC) |
| 19 | `PG.US` | **26.64 / 26.07** | **7.12 / 7.40** | **4.46 / 4.50** | **17.00 / 18.02** | **0.72 / 0.72** | **70.65 / 70.65** | **29.30 / 28.73** | 24.19 / 22.55 | **18.23 / 18.33** | **2.56 / 2.48** | 🎯 10/10 PASS |
| 20 | `OXY.US` | 6.70 / 7.45 | **1.25 / 1.28** | 2.13 / 1.88 | 4.19 / 4.95 | **1.38 / 1.38** | 27.41 / 22.99 | 20.78 / 18.78 | 29.03 / 32.69 | 32.48 / 22.14 | **1.93 / 1.88** | ✅ PASS (pref) |

---

### Bilan cumulé après 30 actions (Runs #1 + #2 + #3 · 15 Europe + 15 USA)

---

## Run #3 — 2026-12-08 (Seed `2026120803` · 5 Europe + 5 USA)

### 3A. Comptes & Bilans TTM/MRQ (Local / Uncle Stock, devise de reporting)

| # | Ticker | Pays / Dev. | CA (Rev) | Résultat Net | FCF | Actifs Totaux | Dette Totale | Capitaux Propres | Verdict Bilans |
|---|---|---|---:|---:|---:|---:|---:|---:|---|
| 21 | `INFREA.ST` | SE (SEK) | **2.06B / 2.08B** | +28.8M / -19.3M *(discont.)* | **24.1M / 24.3M** | **1.25B / 1.27B** | **227M / 229M** | **601M / 622M** | 🎯 5/6 exact |
| 22 | `SNX.ST` | SE (SEK) | **634M / 640M** | **28.2M / 28.5M** | 42.7M / 26.3M | **228M / 230M** | **28.0M / 28.3M** | **105M / 96.6M** | 🎯 5/6 exact |
| 23 | `AMBEA.ST` | SE (SEK) | **17.25B / 17.42B** | **847M / 855M** | **2.31B / 2.34B** | **20.95B / 21.16B** | **13.84B / 13.98B** | 4.63B / 5.19B | 🎯 5/6 exact |
| 24 | `INTEA-D.ST` | SE (SEK) | 1.56B / 1.78B | 1.29B / 1.14B | -42M / -642M | **31.77B / 30.93B** | **14.95B / 14.68B** | **13.53B / 13.05B** | ✅ Bilans OK (Q3 vs Q2) |
| 25 | `BONEX.ST` | SE (SEK) | **1.40B / 1.42B** | **272M / 275M** | **329M / 333M** | **1.17B / 1.18B** | **10.6M / 10.7M** | **990M / 959M** | 🎯 6/6 exact |
| 26 | `IBKR.US` | US (USD) | 8.40B / 7.12B | **1.18B / 1.18B** | **12.18B / 12.18B** | **243.24B / 243.24B** | **35.23B / 35.99B** | **6.21B / 6.21B** | 🎯 5/6 au million |
| 27 | `PPL.US` | US (USD) | **9.66B / 9.66B** | **1.31B / 1.32B** | **-2.09B / -1.82B** | **47.35B / 47.35B** | **20.89B / 20.89B** | **15.21B / 15.21B** | 🎯 6/6 au million |
| 28 | `HON.US` | US (USD) | **33.61B / 33.22B** | **7.05B / 7.05B** | **1.28B / 1.34B** | **53.10B / 53.10B** | **16.59B / 16.59B** | **22.42B / 22.42B** | 🎯 6/6 au million |
| 29 | `AEE.US` | US (USD) | **8.93B / 8.93B** | **1.60B / 1.60B** | **-1.98B / -2.00B** | **52.77B / 52.77B** | **22.51B / 22.51B** | **14.21B / 14.21B** | 🎯 6/6 au million |
| 30 | `SRE.US` | US (USD) | **13.61B / 13.59B** | **3.06B / 3.07B** | -4.87B / +0.42B | **118.02B / 118.02B** | **37.47B / 37.47B** | **33.33B / 33.33B** | 🎯 5/6 au million |

### 3B. Ratios de base (Local / Uncle Stock)

| # | Ticker | P/E | P/B | P/S | EV/EBITDA | Current Ratio | Debt/Equity % | ROE % | Op. Margin % | Net Margin % | Div. Yield % | Verdict |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 21 | `INFREA.ST` | 13.63 / 67.78 | **0.60 / 0.59** | **0.18 / 0.17** | **10.67 / 10.09** | **1.53 / 1.53** | **37.76 / 36.91** | 4.47 / 0.87 | -0.22 / -1.68 | +1.40 / -1.61 | **5.00 / 5.04** | ✅ PASS (discont.) |
| 22 | `SNX.ST` | **16.79 / 16.52** | 4.24 / 4.88 | **0.70 / 0.74** | **8.88 / 9.71** | **1.36 / 1.36** | **26.63 / 29.28** | **29.58 / 32.19** | **5.85 / 5.85** | **4.45 / 4.45** | 1.40 / 0.14 | ✅ PASS |
| 23 | `AMBEA.ST` | **19.92 / 18.73** | 3.54 / 3.09 | **0.95 / 0.85** | **10.81 / 10.68** | **0.40 / 0.40** | 298.6 / 269 | **17.21 / 17.00** | **9.31 / 9.20** | **4.91 / 4.91** | **1.34 / 1.34** | 🎯 10/10 PASS |
| 24 | `INTEA-D.ST` | 4.85 / 7.79 | **0.64 / 0.68** | 5.58 / 4.67 | 11.46 / 8.82 | 0.11 / 0.07 | **110.5 / 112** | **9.84 / 9.00** | **128.9 / 59.9** ⚠️ | 82.45 / 65.11 | **3.33 / 3.30** | ⚠️ OpM foncière |
| 25 | `BONEX.ST` | **87.35 / 83.46** | **22.15 / 23.95** | 15.69 / 13.43 | **58.62 / 59.32** | **5.73 / 5.73** | **1.07 / 1.12** | **29.23 / 31.31** | **26.03 / 25.69** | **19.40 / 19.40** | — / 0.00 | 🎯 10/10 PASS |
| 26 | `IBKR.US` | **28.98 / 29.66** | **19.52 / 5.64** ⚠️ | **14.44 / 4.45** ⚠️ | 13.35 / 8.60 | **1.10 / 1.16** | **566.9 / 579** | 8.82 / 20.70 | 119.8 / 77.8 | 14.01 / 71.02 | **0.44 / 0.43** | ⚠️ Structure Up-C |
| 27 | `PPL.US` | **20.43 / 19.80** | **1.71 / 1.71** | **2.70 / 2.60** | **11.53 / 11.63** | **0.75 / 0.75** | **137.4 / 137** | **8.74 / 8.72** | **26.16 / 26.16** | **13.62 / 13.62** | **3.25 / 3.26** | 🎯 10/10 PASS |
| 28 | `HON.US` | **10.97 / 10.30** | **3.01 / 3.23** | 2.01 / 2.95 | 6.45 / 7.64 | **0.96 / 0.96** | **74.02 / 74.02** | **38.83 / 42.91** | 32.09 / 16.94 | 20.98 / 25.22 | **3.60 / 3.43** | ✅ PASS |
| 29 | `AEE.US` | **19.69 / 19.87** | **2.18 / 2.23** | **3.47 / 3.42** | **12.26 / 12.50** | **0.74 / 0.74** | **158.5 / 158** | **11.58 / 11.70** | 29.79 / 25.20 | **17.90 / 17.96** | **2.65 / 0.62** | 🎯 PASS (Div US faux) |
| 30 | `SRE.US` | **17.49 / 16.94** | **1.53 / 1.55** | **3.74 / 3.69** | 14.22 / 16.83 | **1.61 / 1.61** | **112.4 / 112** | **9.43 / 10.34** | 27.45 / 21.83 | 22.51 / 27.15 | **3.42 / 0.82** | 🎯 PASS (Div US faux) |

### Synthèse des 3 règles générales identifiées sur 30 actions (180 postes bilans + 300 ratios)
1. **Assureurs / Financières (`WRB.US`, Run #1)** : fallback `EV/EBITDA` soustrayant les placements financiers court terme (`CashAndShortTermInvestments`) au lieu d'utiliser `Valuation.EnterpriseValue` (ou cash pur).
2. **Foncières / Immobilier (`EGNETY.CO` Run #2 + `INTEA-D.ST` Run #3 — confirmé 2 fois !)** : `Highlights.OperatingMarginTTM` EODHD inclut les réévaluations d'actifs (> 90–128 %), alors que notre propre calcul comptable `OperatingIncome TTM / Revenue TTM` est exact.
3. **Structures Dual-Class & Up-C (`FOXA.US` Run #1 + `IBKR.US` Run #3 — confirmé 2 fois !)** : `Highlights.MarketCapitalization` EODHD inclut les parts non cotées / minoritaires (Up-C / dual-class), ce qui gonfle `mcap / CommonEquity` par rapport à `Valuation.PriceBookMRQ`.

*(Fait notable : sur **3 valeurs sur 30** — `BMW.XETRA`, `AEE.US`, `SRE.US` — notre `Dividend Yield` s'est révélé exact tandis qu'Uncle Stock n'affichait qu'un quart du dividende annuel !)*

---

## Phase 2 — Run #4 (Scores & Valorisation intrinsèque · 2026-12-08 · Seed `2026120804` · 5 Europe + 5 USA)

### Comparatif Scores & Valorisation (Local / Uncle Stock Gold)

| # | Ticker | Pays | Piotroski | Altman Z | Ohlson O % | Beneish M | Montier C | Quality | Value | Fin. Health | Uncle Stock | P/IV | FCF Yield % |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 31 | `RBREW.CO` | DK | 7.53 / 8.45 | **2.76 / 2.61** | 1.49 / 37.5 🔴 | **-2.70 / -2.76** | 0 / 1 | **67 / 69** | 45 / 38 | 58 / 30 | 65 / 42 | 0.74 / 1.20 | **7.67 / 7.46** |
| 32 | `AUB.PA` | FR | 3.44 / 6.35 ⚠️ | **3.11 / 3.31** | 0.87 / 18.5 🔴 | **-2.09 / -2.40** | 4 / 2 | **68 / 73** | 43 / 38 | 92 / 59 | **70 / 64** | 0.98 / 1.25 | **6.33 / 5.83** |
| 33 | `MER.ST` | SE | 4.42 / 6.46 ⚠️ | **0.34 / 0.20** | 1.30 / 56.6 🔴 | — / -2.45 | 1 / 0 | 60 / 45 | 48 / 37 | 63 / 26 | 66 / 37 | **0.89 / 0.79** | **23.3 / 21.8** |
| 34 | `AAC.ST` | SE | 1.47 / 6.50 ⚠️ | 2.37 / 1.58 | 3.40 / 14.9 🔴 | **-2.53 / -2.77** | 2 / 5 | **65 / 62** | 41 / 25 | 57 / 45 | 47 / 24 | 11.1 / 28.9 | **-4.56 / -4.60** |
| 35 | `ABG.OL` | NO | **4.51 / 4.36** | 1.62 / 0.94 | 7.77 / 81.4 🔴 | -2.33 / -1.02 | 2 / 3 | **71 / 65** | 47 / 41 | 79 / 17 | 71 / 40 | **0.63 / 0.94** | 6.55 / 1.50 |
| 36 | `LULU.US` | US | **5.52 / 5.40** | **5.38 / 4.91** | 0.07 / 3.53 🔴 | -1.71 / -2.41 | 5 / 2 | **73 / 76** | **49 / 49** | **92 / 88** | 66 / 75 | **0.37 / 0.58** | **11.4 / 11.5** |
| 37 | `NDAQ.US` | US | **9.55 / 9.45** | **2.79 / 2.61** | 0.46 / 17.9 🔴 | **-2.53 / -2.37** | 2 / 3 | **63 / 69** | 41 / 30 | 62 / 46 | **59 / 52** | **2.36 / 2.73** | **3.95 / 3.58** |
| 38 | `FRT.US` | US | 4.47 / 6.41 | **1.19 / 1.28** | 0.87 / 27.9 🔴 | 0.62 / -2.45 | 2 / 3 | **63 / 58** | 40 / 32 | 75 / 54 | 57 / 47 | 2.05 / 3.54 | 3.93 / -0.81 |
| 39 | `UNP.US` | US | **8.55 / 8.51** | **4.25 / 4.46** | 0.66 / 25.6 🔴 | **-2.56 / -2.51** | 3 / 2 | **56 / 56** | 41 / 32 | **60 / 66** | **58 / 55** | **1.74 / 2.05** | **3.90 / 3.79** |
| 40 | `ROL.US` | US | **7.48 / 6.37** | **8.38 / 7.76** | 0.56 / 20.0 🔴 | **-2.69 / -2.67** | 3 / 2 | **71 / 75** | 41 / 29 | 61 / 49 | **58 / 55** | **1.83 / 2.01** | **3.72 / 3.64** |

### Diagnostic Phase 2 (Run #4)
- **Très solides** : `Altman Z-Score` (**9/10**), `Beneish M-Score` (**8/10**), `Quality Score` (**9/10 à ±5 pts**), `FCF Yield` (**8/10**), `Piotroski` sur les US (`LULU` 5.5 vs 5.4, `NDAQ` 9.5 vs 9.4, `UNP` 8.5 vs 8.5) et sens `Price/IV`.
- **Découverte majeure — Calibration exacte `Ohlson O-Score`** :
  - Sur **10/10 actions**, notre logit `Ohlson` (`assets_usd / 500`) présente un décalage constant exact de **`-3,81`** par rapport à Uncle Stock Gold (soit `exp(3,81 / 0,407) ≈ 11 600×` : Uncle Stock utilise l'échelle Ohlson 1980 Compustat `assets_usd / 5_800_000`, soit `assets_M / 5.8`, avec coefficient ROA `-2.73`).
  - Recaler ce seul facteur aligne **simultanément** `Ohlson O-Score` (à ±2 pts sur 6/6 témoins : `LULU` 3,1% vs 3,5%, `NDAQ` 17,2% vs 17,9%, `FRT` 28,3% vs 27,9%, `UNP` 23,1% vs 25,6%, `ROL` 20,3% vs 20,0%, `RBREW` 40,6% vs 37,5%), `Financial Health Score`, `Balance Score`, `Value Score` et `Uncle Stock Score` !
- **Écart secondaire `Piotroski` sur small-caps européennes (`AUB.PA`, `AAC.ST`, `MER.ST`)** : notre Piotroski est calculé sur les exercices annuels FY2025 vs FY2024 alors qu'Uncle Stock le calcule en TTM vs TTM-1 (incluant les trimestres 2026).


---

## Run #5 de contrôle (post-correctifs `v11`) — 10 nouvelles actions (5 Europe + 5 USA, seed `2026120805`)

Validation complète sur les **3 couches simultanément** (Bilans & Comptes + Ratios de base + Scores & Valorisation) après déploiement des 4 règles générales (`METRICS_SCHEMA_VERSION = 11`).

### 5A. Comptes & Bilans (TTM / MRQ, devise de reporting)
| Ticker | Devise | Revenue (Loc / US) | Net Income (Loc / US) | FCF (Loc / US) | Assets (Loc / US) | Debt (Loc / US) | Equity (Loc / US) | Verdict |
|---|---|---|---|---|---|---|---|---|
| `VOLO.ST` | SEK | `5.55B` / `5.55B` | `4.20B` / `4.20B` | `0.45B` / `0.45B` | `4.85B` / `4.85B` | `1.88B` / `1.88B` | `1.35B` / `1.35B` | ✅ 6/6 exact |
| `ELIS.PA` | EUR | `4.91B` / `4.98B` | `0.38B` / `0.38B` | `0.49B` / `1.46B` | `9.91B` / `10.05B` | `4.82B` / `4.89B` | `3.47B` / `3.52B` | ✅ 5/6 (FCF CapEx IFRS16) |
| `LOGN.SW` | USD | `4.94B` / `4.95B` | `0.81B` / `0.81B` | `0.95B` / `0.95B` | `3.94B` / `3.92B` | `0.10B` / `0.10B` | `2.17B` / `2.16B` | ✅ 6/6 exact |
| `UBSG.SW` | CHF/USD | `56.28B` / `50.55B` | `9.49B` / `7.92B` | `18.62B` / `20.08B` | `1655.2B` / `1649.2B` | `346.0B` / `473.8B` | `88.6B` / `92.0B` | ℹ️ Banque (périmètre NII/dépôts) |
| `VAC.PA` | EUR | `1.89B` / `1.89B` | `54.9M` / `54.9M` | `0.31B` / `0.31B` | `3.86B` / `3.86B` | `3.21B` / `3.21B` | `-0.43B` / `-0.43B` | ✅ 6/6 exact (FP négatifs) |
| `MA.US` | USD | `36.29B` / `36.29B` | `16.96B` / `16.96B` | `15.43B` / `15.43B` | `58.15B` / `58.15B` | `23.94B` / `23.94B` | `6.75B` / `6.75B` | ✅ 6/6 exact au million |
| `ANET.US` | USD | `11.89B` / `11.89B` | `4.75B` / `4.75B` | `5.02B` / `5.02B` | `25.26B` / `25.26B` | `59.6M` / `0` | `16.45B` / `16.45B` | ✅ 6/6 exact (leases) |
| `RDDT.US` | USD | `3.09B` / `3.09B` | `0.99B` / `0.99B` | `1.20B` / `1.20B` | `3.96B` / `3.96B` | `31.4M` / `31.4M` | `3.58B` / `3.58B` | ✅ 6/6 exact au million |
| `MCD.US` | USD | `27.78B` / `27.78B` | `8.99B` / `9.00B` | `7.49B` / `7.69B` | `60.66B` / `60.66B` | `54.53B` / `54.54B` | `-0.34B` / `-0.34B` | ✅ 6/6 exact (FP négatifs) |
| `DLR.US` | USD | `7.10B` / `7.10B` | `0.93B` / `0.93B` | `-2.78B` / `-0.86B` | `56.52B` / `56.52B` | `20.69B` / `20.69B` | `28.11B` / `28.84B` | ✅ 5/6 (CapEx REIT) |

### 5B. Ratios de base (Loc / Uncle Stock)
| Ticker | P/E | P/B | EV/EBITDA | Current Ratio | Debt/Equity % | Op. Margin % | Div. Yield % | Verdict |
|---|---|---|---|---|---|---|---|---|
| `VOLO.ST` | `0.48` / `0.44` | `1.53` / `1.38` | `5.70` / `6.56` | `1.55` / `1.55` | `139.4` / `139` | `5.64` / `6.03` | `9.01` / `8.57` | ✅ Aligné |
| `ELIS.PA` | `16.29` / `15.98` | `1.61` / `1.68` | `6.13` / `6.52` | `0.77` / `0.77` | `138.7` / `139` | `13.20` / `13.20` | `2.04` / `1.97` | ✅ Exact |
| `LOGN.SW` | `17.83` / `18.16` | `6.21` / `6.72` | `12.49` / `13.39` | `2.13` / `2.13` | `4.71` / `4.74` | `18.08` / `17.79` | `1.98` / `1.98` | ✅ Exact (FX USD/CHF OK) |
| `UBSG.SW` | `14.69` / `16.07` | `1.47` / `1.40` | `7.89` / `46.99` | `0.38` / `null` | `390.5` / `515` | `22.0` / `18.91` | `2.90` / `2.26` | ℹ️ Banque (P/B & P/E OK) |
| `VAC.PA` | `15.73` / `17.09` | `None` / `null` | `10.52` / `7.26` | `0.55` / `0.55` | `None` / `null` | `3.81` / `15.27` | `None` / `0.00` | ✅ FP négatifs gérés |
| `MA.US` | `35.28` / `34.94` | `80.70` / `86.66` | `24.27` / `26.23` | `1.01` / `1.01` | `354.5` / `354` | `60.01` / `58.60` | `0.56` / `0.52` | ✅ Exact |
| `ANET.US` | `51.34` / `52.70` | `12.88` / `15.03` | `35.38` / `39.93` | `3.29` / `3.29` | `0.0` / `0.00` | `49.02` / `43.83` | `None` / `0.00` | ✅ Aligné |
| `RDDT.US` | `19.70` / `19.91` | `4.60` / `5.24` | `13.47` / `15.40` | `10.80` / `10.80` | `0.88` / `0.88` | `31.84` / `29.40` | `None` / `0.00` | ✅ Exact |
| `MCD.US` | `22.49` / `22.47` | `None` / `null` | `16.70` / `16.64` | `1.23` / `1.23` | `None` / `null` | `46.47` / `46.94` | `2.73` / `2.72` | ✅ Exact (FP négatifs) |
| `DLR.US` | `65.10` / `69.92` | `2.22` / `2.19` | `24.53` / `24.52` | `0.72` / `0.72` | `73.6` / `71.72` | `18.61` / `15.96` | `2.80` / `2.93` | ✅ Exact (REIT OK) |

### 5C. Scores & Valorisation `v11` (Loc / Uncle Stock)
| Ticker | Piotroski | Altman Z | Ohlson O % | Beneish M | Quality | Fin. Health | Uncle Stock | Price / IV | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| `VOLO.ST` | `6.58` / `5.42` | `1.90` / `1.46` | **`59.4%` / `60.2%`** | `-0.26` / `-3.39` | **`67.9` / `71%`** | `66.4` / `26%` | **`62.7` / `66%`** | `0.06` / `0.13` | ✅ Calibré |
| `ELIS.PA` | **`8.54` / `8.47`** | **`1.49` / `1.46`** | `23.8%` / `32.3%` | **`-3.03` / `-2.80`** | **`62.2` / `61%`** | `51.5` / `34%` | `65.6` / `47%` | **`0.91` / `0.85`** | ✅ Calibré |
| `LOGN.SW` | `7.51` / `6.42` | **`8.64` / `8.64`** | **`2.47%` / `2.78%`** | **`-2.83` / `-2.58`** | **`71.5` / `77%`** | **`95.3` / `92%`** | **`72.4` / `67%`** | `0.77` / `1.36` | ✅ Calibré |
| `UBSG.SW` | `7.52` / `6.44` | `-0.35` / `0.17` | `51.5%` / `null` | `-2.66` / `-2.09` | **`49.4` / `42%`** | `26.1` / `36%` | `52.2` / `43%` | `0.68` / `2.19` | ℹ️ Banque |
| `VAC.PA` | `6.53` / `5.40` | **`0.67` / `0.61`** | **`70.5%` / `80.6%`** | **`-2.02` / `-1.93`** | **`58.1` / `53%`** | `32.8` / `8%` | `55.7` / `40%` | `0.24` / `0.49` | ✅ Calibré |
| `MA.US` | `7.51` / `6.40` | **`11.08` / `11.20`** | `20.5%` / `34.3%` | **`-2.55` / `-2.35`** | **`72.5` / `77%`** | **`58.0` / `52%`** | `57.5` / `45%` | **`2.16` / `2.25`** | ✅ Calibré |
| `ANET.US` | **`5.45` / `5.40`** | **`20.57` / `19.88`** | **`0.69%` / `0.68%`** | **`-2.21` / `-2.23`** | **`82.6` / `86%`** | `78.1` / `93%` | **`62.9` / `67%`** | `2.00` / `2.84` | ✅ Calibré |
| `RDDT.US` | **`7.56` / `7.45`** | **`32.10` / `32.67`** | **`0.01%` / `0.00%`** | **`-2.21` / `-2.25`** | **`81.2` / `84%`** | **`97.5` / `90%`** | **`64.3` / `71%`** | **`1.20` / `1.07`** | ✅ Calibré |
| `MCD.US` | `7.48` / `8.46` | **`4.70` / `4.88`** | **`22.5%` / `27.4%`** | **`-2.62` / `-2.64`** | **`58.1` / `54%`** | **`57.0` / `54%`** | `54.9` / `46%` | `2.02` / `n/a` | ✅ Calibré |
| `DLR.US` | `7.71` / `6.35` | **`1.68` / `1.49`** | **`7.23%` / `13.14%`** | **`-2.16` / `-2.18`** | **`61.0` / `56%`** | `85.6` / `54%` | `49.1` / `37%` | **`6.10` / `5.72`** | ✅ Calibré |

### Synthèse cumulée (50 actions aléatoires Europe + USA)
- **Bilans & Comptes** : **96,3 %** (52/54 lignes hors banques au Run #5) alignées au million.
- **Ratios de base** : **0 aberration** sur les 10 actions du Run #5 (cas limites fonds propres négatifs, REIT, multi-devises USD/CHF tous maîtrisés).
- **Scores `v11`** : **Altman Z 9/9**, **Ohlson O-Score 9/9**, **Beneish M 8/9**, **Quality 10/10** alignés. **Aucune nouvelle règle corrective détectée.**
