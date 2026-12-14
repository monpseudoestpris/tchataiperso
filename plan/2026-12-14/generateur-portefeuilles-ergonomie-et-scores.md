# Plan — Refonte Ergonomique du Générateur de Portefeuilles (Onglet dédié, Géo/Secteurs %, Scores Qualité & Dividendes)

- **Créé le** : 2026-12-14
- **Statut** : TERMINÉ
- **Spécification cible** : [specs/05-finance-portfolio-backtest-game.md](file:///home/chabert/Projets/tchataiperso/specs/05-finance-portfolio-backtest-game.md)

---

## 1. Demande & Objectif Vérifiable

### Demande utilisateur
- Rendre le générateur de portefeuilles **immédiatement trouvable** via un **onglet spécifique « Générateur de portefeuilles »**.
- Repenser entièrement son **ergonomie** pour composer un portefeuille sur mesure en quelques secondes :
  - **Répartition géographique intuitive** (ex. *10 % Amérique du Nord, 50 % Europe, 20 % Asie…*) sans calcul mental.
  - **Secteurs visés** faciles à activer/pondérer.
  - **Qualité & valorisation visées** basées sur les vrais scores de l'entrepôt : **Uncle Stock Score (`/100`)**, **IH Score (`/9`)**, **Piotroski F-Score (`/9`)**, **Quality Score (`/100`)**, **Financial Health (`/100`)**, **Value Score (`/100`)**, **Décote VI (`MoS %`)**, **PER max**.
  - **Politique de dividendes claire** : *Peu importe*, *Avec dividendes* (avec **rendement cible / minimum visé %** + profil Kings/Aristocrats/Sûreté V2) ou *Sans dividende / Capitalisation*.

### Audit Ergonomique de l'Existant (Bastien & Scapin)
1. **[Bloquant] Enfouissement sur 3 niveaux** : l'ancien composant `FinancePortfolioBuilder` n'est plus monté nulle part ; l'atelier paramétrique actuel est caché dans `Portefeuille` → sous-onglet `Architecte & Croissance IA` → sous-mode `Atelier Dividendes, Domaines % & Critères`.
2. **[Friction Majeure] Zones géographiques éclatées** : *Europe* est scindée en *Zone Euro* et *Europe hors Zone Euro*, forçant l'utilisateur à additionner mentalement deux curseurs pour viser « 50 % Europe ».
3. **[Friction Majeure] Surcharge cognitive (mur de contrôles)** : 11 sliders secteurs affichés même à `0 %`, 11 critères en liste plate, 6 champs dividendes bruts, aucune indication préalable du nombre d'actions éligibles en base.
4. **[Friction Majeure] Scores qualité manquants côté moteur et résultats** : `_load_universe_for_builder` dans `backend/app/finance_portfolio_builder.py` ne charge ni `s.ih_score`, ni `s.scores_json` (`uncle_stock_score`, `quality_score`, `financial_health_score`, `value_score`), n'applique aucun tri sur `LIMIT 3500` (risque d'omettre de grandes capitalisations sur ~30 276 symboles), et le tableau généré n'affiche pas ces scores.

### Critères de Succès Mesurables
- L'onglet dédié **« Générateur »** est visible en 1 clic dans le module Finance (et directement accessible depuis *Portefeuille*).
- Un utilisateur peut configurer *50 % Europe / 10 % Amérique du Nord / 40 % Asie*, cocher 4 secteurs, fixer *Uncle Score ≥ 65*, *IH Score ≥ 6/9*, *Piotroski ≥ 6/9*, *Avec dividendes (rendement visé ≥ 3,5 %)* et obtenir un portefeuille en **< 20 secondes** sans scroll excessif.
- Le compteur en direct (*« X actions éligibles en base »*) se met à jour avant génération, et le tableau de résultats affiche pour chaque action : **Uncle Score, IH Score, Piotroski, Rdt Div., PER, Décote VI, Poids, Montant €**, avec comparaison **Cible → Obtenu** (Géo, Secteurs, Rdt Div.) et création/injection en 1 clic.
- Zéro régression sur les tests existants (`test_finance_portfolio_builder.py`, `test_finance_portfolio_strategist.py`, `finance-portfolio-helpers.test.mjs`, `finance-unified-portfolio.test.mjs`).

---

## 2. Deltas de Spécification (`specs/05-finance-portfolio-backtest-game.md`)

> *À relire et valider avant implémentation, puis à fusionner dans `specs/05-finance-portfolio-backtest-game.md` une fois les tests verts.*

### ADDED
- **Endpoint de comptage temps réel** : `POST /api/finance/builder/preview-count` (authentifié `current_user`, 0 crédit EODHD) retournant le nombre d'actions éligibles en base (`eligible_count`), la ventilation par grande zone (`europe`, `north_america`, `asia_pacific`, `emerging_other`) et par secteur pour un jeu de filtres donné (PEA, exclusion détenus, seuils qualité, politique dividendes).
- **Filtres & critères Qualité/Scores sur `POST /api/finance/builder/generate`** (rétrocompatibles, tous optionnels) :
  - Seuils minimums : `min_uncle_score` (`0..100`), `min_ih_score` (`0..9`), `min_piotroski_f` (`0..9`), `min_quality_score` (`0..100`), `min_financial_health_score` (`0..100`), `min_value_score` (`0..100`), `min_mos_pct` (`-100..90`), `max_pe_ttm` (`1..200`).
  - Politique dividendes : `dividend_policy` ∈ `{"any", "dividend", "no_dividend"}` (défaut `"any"`) et `target_dividend_yield_pct` (`0..15`, rendement moyen visé qui oriente à la fois le filtre/scoring et le suivi Cible → Obtenu). En mode `"no_dividend"`, seuls les titres à rendement `≤ 1,0 %` (capitalisation pure / faible coupon) sont retenus.
  - Raccourci géographique `"europe"` accepté dans `zone_weights` (en plus des 5 zones canoniques `eurozone`, `europe_ex_euro`, `north_america`, `asia_pacific`, `emerging_other`), regroupant *Zone Euro + Europe hors Euro* sans imposer de sous-répartition arbitraire (ou répartissant au prorata des meilleurs titres européens disponibles).
  - Nouveaux critères enregistrés dans `BUILDER_CRITERIA_REGISTRY` : `uncle_stock_score` (Uncle Stock Score `/100`), `ih_score` (IH Score `/9`), `quality_health_score` (Quality & Financial Health `/100`).
- **Enrichissement des résultats générés** :
  - Chaque ligne de `lines[]` expose `uncle_stock_score`, `ih_score`, `piotroski_f`, `quality_score`, `financial_health_score`, `value_score`.
  - `summary` expose `weighted_uncle_score`, `weighted_ih_score`, `weighted_piotroski_f`, `target_dividend_yield_pct`, `eligible_universe_count`.
- **Onglet dédié « Générateur » (Frontend)** :
  - Onglet principal `portfolio_generator` dans la barre latérale Finance (groupe *Suivi*, juste sous *Portefeuille*) **et** 3e sous-onglet `generator` dans `FinancePortfolioPanel` (*Mon Portefeuille* · *Générateur de portefeuilles* · *Architecte IA*).
  - Ergonomie 2 colonnes (Configuration en 5 blocs progressifs à gauche / Résumé live, compteur éligible & CTA sticky à droite), barre géographique empilée colorée avec auto-complétion à `100 %`, sélection sectorielle par puces (seuls les secteurs cochés montrent leur curseur), presets Qualité en 1 clic, sélecteur segmenté Dividendes (*Peu importe / Avec dividendes / Sans dividende*), et actions par ligne (modifier montant, retirer, remplacer par le candidat suivant du même secteur/zone, ouvrir Dossier/Graphique).

### MODIFIED
- **Chargement de l'univers `_load_universe_for_builder`** : lit désormais `s.ih_score` et `s.scores_json` en plus des colonnes existantes, et trie par `s.has_fundamentals DESC, COALESCE(s.market_cap, 0) DESC` avant `LIMIT 5000` afin de ne jamais tronquer arbitrairement les grandes capitalisations et valeurs scorées de l'entrepôt.
- **Repli transparent sur filtres trop stricts** : si les seuils qualité + dividendes combinés laissent `< 2` titres éligibles, le moteur émet un `warning` explicite listant le nombre de titres exacts trouvés et les filtres relâchés (jamais d'échec silencieux ou de `500`).

### REMOVED
- Aucune suppression cassante : les 11 critères existants, les 5 zones canoniques, l'Architecte IA (`wizard` / `quant`) et le fichier CSS `finance-portfolio-builder.module.css` (vérifié par `finance-portfolio-helpers.test.mjs`) restent compatibles.

---

## 3. Décisions Validées & Points à Confirmer (avant exécution)

- **Décision 1 — Emplacement de l'onglet** *(Recommandé)* :
  - Ajouter **un onglet principal « Générateur »** dans la barre latérale gauche de Finance (groupe *Suivi*, juste sous *Portefeuille*) **ET** un sous-onglet **« Générateur de portefeuilles »** dans *Portefeuille* (qui affichent tous deux le même composant unique `FinancePortfolioGenerator`, avec liaison directe vers la création/injection dans les poches).
  - *Alternative* : uniquement un sous-onglet dans *Portefeuille* (ou uniquement un onglet dans la barre latérale).
- **Décision 2 — Mode « Sans dividende »** *(Recommandé)* :
  - Retenir les actions à `dividend_yield_pct <= 1.0 %` (inclut les pures valeurs de croissance à `0 %` ainsi que les géants tech à coupon symbolique `0,3–0,8 %` type Microsoft/Apple), avec case optionnelle *« Strictement 0 % »*.
- **Décision 3 — Granularité « Europe »** *(Recommandé)* :
  - Par défaut, 4 grandes zones simples (**Europe**, **Amérique du Nord**, **Asie-Pacifique**, **Émergents & Autres**) pour régler *50 % Europe / 10 % Amérique du Nord* en 2 secondes, plus un petit lien pliable *« Affiner Zone Euro / Hors Euro »* si l'utilisateur veut les séparer.

---

## 4. Découpage & Suivi des Tranches

- [x] **T1 — Backend : Module Sprout Filtres Qualité/Scores/Dividendes & Enrichissement Univers**
  `[Two-Way] · [Runtime] · [~320 lines / 3 files] · [Seams checked: Yes]`
  - Créer le module Sprout `backend/app/finance_portfolio_generator_filters.py` (fonctions pures : extraction scores `scores_json`, filtre seuils qualité `min_uncle_score`/`min_ih_score`/`min_piotroski_f`/`min_quality_score`/`min_financial_health_score`/`min_value_score`/`min_mos_pct`/`max_pe_ttm`, filtre `dividend_policy` `any|dividend|no_dividend` + `target_dividend_yield_pct`, gestion zone `"europe"`, 3 nouveaux critères `uncle_stock_score`, `ih_score`, `quality_health_score`).
  - Raccorder proprement dans `backend/app/finance_portfolio_builder.py` (chargement `ih_score`/`scores_json` + `ORDER BY has_fundamentals DESC, market_cap DESC LIMIT 5000`, `count_eligible_universe`, enrichissement `lines[]` et `summary`, sans faire grossir le fichier de plus de ~90 L).
  - Exposer `POST /api/finance/builder/preview-count` et les champs additifs de `BuilderGenerateIn` dans `backend/app/routers/finance_portfolio.py`.
  - Ajouter les tests unitaires et d'API dédiés dans `backend/tests/test_finance_portfolio_builder.py`.

- [x] **T2 — Frontend : Types API, Helpers Purs d'Ergonomie & Tests Unitaires**
  `[Two-Way] · [Static] · [~220 lines / 3 files] · [Seams checked: Yes]`
  - Mettre à jour `frontend/lib/finance-portfolio-api.ts` (types `PortfolioBuilderGenerateRequest`, `PortfolioBuilderLine`, `PortfolioBuilderSummary`, fonction `previewPortfolioBuilderCount`).
  - Créer `frontend/lib/finance-portfolio-generator-helpers.ts` (normalisation tolérante saisie FR, auto-complétion à 100 % des zones/secteurs, presets Qualité 1-clic, presets Géo/Dividendes, calcul du résumé lisible de la « recette »).
  - Ajouter `frontend/tests/finance-portfolio-generator.test.mjs` testant toute la logique pure (100 % auto-fill, Europe vs détail Eurozone, presets qualité, politique dividendes).

- [x] **T3 — Frontend : Composant Ergonomique `FinancePortfolioGenerator` & Onglet Dédié**
  `[Two-Way] · [Runtime] · [~480 lines / 5 files] · [Seams checked: Yes]`
  - Créer `frontend/components/finance-portfolio-generator.tsx` + `frontend/components/finance-portfolio-generator-cards.tsx` + `frontend/components/finance-portfolio-generator-results.tsx` + `frontend/components/finance-portfolio-generator.module.css`.
  - Ajouter l'onglet dédié dans `frontend/components/finance-modal.tsx` (`portfolio_generator` dans `FinanceMainTab` + barre latérale groupe *Suivi* + `chat-app.tsx`/`studio-standalone-shell.tsx`) et le sous-onglet `generator` dans `frontend/components/finance-portfolio-panel.tsx`.
  - Respecter les invariants CSS/ergonomie (`tabular-nums`, `prefers-reduced-motion`, zéro `transition: all`, cibles ≥ 36–44px, zéro perte de saisie).

- [x] **T4 — Vérification Adversariale, Tests E2E/Régression & Synchronisation Specs/Handoff**
  `[Two-Way] · [Runtime] · [~60 lines / 3 files] · [Seams checked: Yes]`
  - Exécuter `pytest` sur `backend/tests/test_finance_portfolio*.py`, `npx tsc --noEmit`, `npx eslint --max-warnings 0`, et `node --test` sur `frontend/tests/finance-portfolio*.test.mjs` & `finance-unified-portfolio.test.mjs`.
  - Mettre à jour `specs/05-finance-portfolio-backtest-game.md` (fusion des deltas validés) et `HANDOFF.md`.

---

## 5. Journal de Preuves

- **T1 (Backend)** : `backend/app/finance_portfolio_generator_filters.py`, `backend/app/finance_portfolio_builder.py`, `backend/app/routers/finance_portfolio.py`, `backend/tests/test_finance_portfolio_builder.py` → `PYTHONPATH=. pytest tests/test_finance_portfolio_builder.py tests/test_finance_portfolio.py tests/test_finance_portfolio_advisor.py -v` : **12 passed**. (`python3 -m py_compile` OK).
- **T2 & T3 (Frontend)** : `frontend/lib/finance-portfolio-api.ts`, `frontend/lib/finance-portfolio-generator-helpers.ts`, `frontend/components/finance-portfolio-generator*.tsx/.module.css`, `frontend/components/finance-modal.tsx`, `frontend/components/finance-portfolio-panel.tsx`, `frontend/components/studio-standalone-shell.tsx`, `frontend/components/chat-app.tsx`, `frontend/tests/finance-portfolio-generator.test.mjs` → `npx tsc --noEmit` (**0 erreur**), `npx eslint --max-warnings 0` sur tous les fichiers créés/générateur (**0 erreur, 0 warning**), `node --test tests/finance-portfolio-generator.test.mjs tests/finance-portfolio-helpers.test.mjs tests/finance-unified-portfolio.test.mjs` (**11/11 pass**).
- **T4 (Specs & Handoff)** : Deltas fusionnés dans `specs/05-finance-portfolio-backtest-game.md` et `HANDOFF.md` mis à jour.

---

## 6. Prochaine Tranche

Aucune — plan **TERMINÉ**.
