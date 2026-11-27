# Screener Multi-Marchés, 20 Presets Quantitatifs, 3 Guides Uncle Stock & Visibilité Totale des Paramètres

- **Créé le** : 2026-11-27
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Enrichir de bout en bout le mode **Finances** (`Fiche Complète`, `Screener`, `Aide` et outil tchat/Jarvis `finance_screener_query`) :
1. **Multi-sélection des marchés dans le Screener** : pouvoir choisir simultanément plusieurs **Pays** (ex. *France + Italie*), **Places boursières** (ex. *PA + MI*), **Zones boursières** et **Indices** (`OU` logique intra-facette, `ET` inter-facettes), dans l'UI comme dans le tchat/Jarvis.
2. **20 nouveaux presets quantitatifs (`#1..#20` en 5 familles) + 4 presets cLAIr Technique/Intrinsèque + 4 réglages transversaux** :
   - **Value & Deep Value** (`#1..#4`), **Quality & Compounders** (`#5..#8`), **Croissance & GARP** (`#9..#12`), **Dividendes & Cash-Flow** (`#13..#16`), **Quant Hybride & Momentum** (`#17..#20`), **Technique & Intrinsèque cLAIr** (*IsoPressure 20 > 50*, *Value & Marge de sécurité*, *Rebond sur-vendu*, *Momentum & Supertrend*).
   - **Hygiène & Ranking** : filtre de liquidité 3M (`≥ 150 k€` éditable), exclusion sectorielle auto (*Financières & Foncières* + *Utilities* sur Greenblatt `#2`), garde-fou *Beneish M-Score ≤ -1,78*, **Score de Rang Composite (`/100`)** sur-mesure par preset et bascule 1-clic `Seuils types (Strict) / Seuils assouplis (Ranking)`.
3. **Audit & Complétion intégrale des 3 pages de référence Uncle Stock** :
   - Accès direct et explicite aux **3 guides HTML complets** (*Valeurs intrinsèques — 20 chapitres*, *31 Scores Uncle Stock — 36 chapitres*, *Référentiel Ratios & Calculs — 508 métriques*) depuis l'en-tête Finance, le Screener et la Fiche Valeur, avec barre d'onglets bien visible dans `FinanceHelpModal`.
   - Complétion fidèle des termes manquants repérés à l'audit dans `Slater score` (`EPS.inc`, `Dividend.inc`), `Levermann score` (grille complète 13 critères) et des ~37 formules calculables restantes dans `finance_uncle_stock_catalog.py`.
4. **Accès visuel à TOUS les paramètres dans les Données et dans le Screener** :
   - **Dans les Données (`Fiche Complète`)** : promotion d'un sous-onglet de 1er niveau dédié **« Tous les paramètres (508) »** (aux côtés de *Scores (31)* et *Intrinsèque (19)*) exposant l'intégralité des indicateurs, historiques annuels, sous-métriques et formules.
   - **Dans le Screener** : exposition complète en filtres, tris et **colonnes personnalisables à la carte** (en plus de l'onglet automatique *« Vue Preset »*) des **31 Scores Uncle Stock** (y compris `Advice` et `Categories`), des **Valeurs Intrinsèques & WACC** et de **tous les ratios fondamentaux, dividendes, croissance et indicateurs techniques**.

## 2. Décisions Validées (`/grill-me`)
1. **Multi-Marchés** : Multi-sélection recherchable à cases à cocher + pastilles supprimables sur **Pays**, **Bourses**, **Zones** et **Indices** (`countries`, `exchanges`, `market_zones`, `index_codes` rétrocompatibles avec les champs singuliers).
2. **Organisation des Presets** : **6 onglets de familles**, remplacement des 2 doublons basiques `quality_moat` / `garp_growth` par `#5` et `#9` (alias conservés côté API/tchat) et encart explicatif **« Logique & Intérêt »** sous le preset actif.
3. **Pré-filtres d'hygiène** : Barre visible et décochable auto-configurée par preset (Liquidité 3M `≥ 150 k€` éditable, Exclusion *Financières & Foncières* + *Utilities* sur `#2`, Garde-fou *Beneish ≤ -1,78* tolérant `NULL` en mode hygiène hors `#20 Quant Trifecta` où Beneish est un critère strict).
4. **Ranking Composite & Seuils** : Score de rang pondéré `/100` propre à chaque preset + bascule `Seuils types (Strict) / Seuils assouplis (Ranking)` positionnée par défaut sur `Strict`.
5. **Devises** : Normalisation automatique de la capitalisation (`market_cap_eur`) et de la liquidité 3M (`avg_turnover_3m_eur`) en équivalent **EUR** (`GBX`/`GBp` ÷ 100 + table de change locale / `.FOREX` en cache).
6. **3 Guides d'Aide & Visibilité Totale des Paramètres** :
   - Accès direct aux 3 guides dans le header Finance + Screener + onglets proéminents dans `FinanceHelpModal`.
   - Onglet de 1er niveau **« Tous les paramètres (508) »** dans `FinanceDossierPanel` + complétion des formules manquantes (`Slater`, `Levermann`, 37 ratios).
   - Sélecteur libre **« Colonnes »** + onglet automatique **« Vue Preset »** + filtres complets dans le Screener couvrant les **31 Scores** (dont `Advice` / `Categories`), les **Valeurs Intrinsèques** et **tous les ratios** ; recalcul 100 % local (`0` crédit EODHD).

## 3. Découpage & Suivi des Tranches

- [x] **T1 — Complétion fidèle des 31 Scores (`Slater`, `Levermann`) & des Formules du Référentiel 508**
  `[Two-Way] · [Runtime] · [~320 lines / 3 files] · [Seams checked: Yes]`
  - Ajouter les termes `EPS.inc` et `Traditional Gross Dividend.inc` au `Slater score` et compléter la grille complète des critères du `Levermann score` dans `backend/app/finance_scores.py`.
  - Implémenter dans `backend/app/finance_uncle_stock_catalog.py` les ~37 formules calculables localement qui n'étaient pas encore mappées (*Incremental Economic Spread*, *Risk-Adjusted Incremental Economic Spread*, *Earnings Power Growth*, *Long-term Reinvestments return*, *Money Flow Index*, *WASO*, *Payables*, *Certain other non-cash charges*, *Maintenance CapEx Greenwald*, *12-1 change*, *5y/10y momentum*, *DR%*, *inc / inc %*, etc.).
  - Vérifier par tests dans `backend/tests/test_finance_scores.py`.

- [x] **T2 — Métriques Quantitatives Étendues, 31 Scores, Valeurs Intrinsèques, Normalisation EUR & SQLite (`metrics_json`)**
  `[Two-Way] · [Runtime] · [~460 lines / 4 files] · [Seams checked: Yes]`
  - Créer le module Sprout `backend/app/finance_screener_metrics.py` calculant localement les ~30 nouveaux ratios des 20 presets, `market_cap_eur` & `avg_turnover_3m_eur` (`GBX`/`GBp` ÷ 100 + taux FX), les Valeurs Intrinsèques clés (`iv_corrected`, `iv_unclestock`, `price_to_iv`, `wacc_pct`, `economic_spread_pct`, `iv_dcf_fcf`, `iv_buffett`, `iv_graham_number`, `iv_epv`, `iv_lynch`, `iv_value_driver`) ainsi que `advice` et `categories`.
  - Ajouter `metrics_json TEXT NOT NULL DEFAULT '{}'` sur `finance_screener_snapshots` dans `finance_warehouse.py` avec backfill local automatique unique (0 appel réseau).
  - Exposer dans `SCREENER_FIELDS` l'ensemble des **31 Scores Uncle Stock**, des **Valeurs Intrinsèques & WACC** et de **tous les ratios fondamentaux & techniques**.

- [x] **T3 — Catalogue des 24 Presets (6 Familles), Multi-Marchés SQL, Hygiène & Ranking Composite**
  `[Two-Way] · [Runtime] · [~460 lines / 4 files] · [Seams checked: Yes]`
  - Créer `backend/app/finance_screener_presets.py` (6 familles, 24 presets avec `rules` strictes + `relaxed_rules` assouplies + `rationale` + `hygiene` + `preset_columns` + `ranking_weights` + alias `quality_moat` / `garp_growth`, percentile `rs_12m_pct` et `composite_rank_score` `/100`).
  - Étendre `query_screener`, `/api/finance/screener/*` et `finance_screener_query` (multi-marchés `countries`/`exchanges`/`market_zones`/`index_codes`, filtres texte/enum sur `advice` et `categories`, filtres d'hygiène, `preset_mode`, comparaisons inter-champs avec multiplicateur).

- [x] **T4 — Visibilité des 3 Guides d'Aide & Onglet « Tous les paramètres (508) » dans les Données**
  `[Two-Way] · [Runtime] · [~280 lines / 5 files] · [Seams checked: Yes]`
  - Mettre en avant les 3 guides dans `FinanceHelpModal` (barre d'onglets claire et numérotée *Valeurs intrinsèques · 31 Scores · 508 Ratios*), ajouter un accès rapide aux 3 guides depuis l'en-tête de `FinanceModal` et passer `onOpenHelp` au Screener.
  - Ajouter un sous-onglet de premier niveau **« Tous les paramètres (508) »** dans `FinanceDossierPanel` ouvrant directement le référentiel complet calculé (valeurs pluriannuelles, sous-métriques, formules et recherche instantanée).

- [x] **T5 — UI Screener : Multi-Marchés, 24 Presets/Hygiène, « Vue Preset », Sélecteur libre « Colonnes » & Vérification Finale**
  `[Two-Way] · [Runtime] · [~490 lines / 6 files] · [Seams checked: Yes]`
  - Créer les composants Sprout `finance-screener-multi-select.tsx`, `finance-screener-presets-bar.tsx`, `finance-screener-column-picker.tsx` et `lib/finance-screener-columns.ts` permettant d'afficher en visu n'importe quel score, valeur intrinsèque, ratio ou indicateur dans le tableau du Screener, en plus des onglets **« Vue Preset »** et **« 31 Scores & VI »**.
  - Intégrer dans `finance-screener-panel.tsx`, exécuter toute la suite de vérification (`pytest`, `npm test`, `typecheck`, `eslint --max-warnings 0`, `next build`) et mettre à jour `GLOSSARY.md` + `HANDOFF.md`.

## 4. Journal de Preuves
- **T1 (`finance_scores.py`, `finance_uncle_stock_catalog.py`, `test_finance_scores.py`)** : `pytest backend/tests/test_finance_scores.py backend/tests/test_finance_intrinsic.py -q` → `8 passed in 0.77s`.
- **T2 & T3 (`finance_screener_metrics.py`, `finance_screener_presets.py`, `finance_screener.py`, `finance_warehouse.py`, `routers/finance.py`, `finance_chat_tools.py`, `test_finance_screener_presets.py`)** : `pytest backend/tests/test_finance_screener_presets.py backend/tests/test_finance_screener.py backend/tests/test_finance_chat_tools.py backend/tests/test_finance_scores.py -q` → `23 passed in 6.51s`.
- **Suite Backend complète** (`HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests -q`) : **`737 passed`**.
- **Frontend `typecheck`** (`npm --prefix frontend run typecheck`) : **`0 error`**.
- **Frontend `eslint --max-warnings 0`** sur les 9 modules créés/modifiés (`finance-api.ts`, `finance-screener-columns.ts`, `finance-help-modal.tsx`, `finance-dossier-panel.tsx`, `finance-ratios-catalog-panel.tsx`, `finance-screener-multi-select.tsx`, `finance-screener-presets-bar.tsx`, `finance-screener-column-picker.tsx`, `finance-screener-panel.tsx`) : **`0 error, 0 warning`**.
- **Frontend `test`** (`npm --prefix frontend test`) : **`63 passed, 0 failed`**.
- **Frontend `build`** (`npm --prefix frontend run build`) : **Next.js 16.4.6 Turbopack `Compiled successfully` & `Finished TypeScript`**.

## 5. Prochaine Tranche
Aucune — Plan entièrement terminé et vérifié.
