# Plan — Refonte Ergonomique & Recherche Universelle du Module Finance

- **Créé le** : `2026-12-27`
- **Statut** : `TERMINÉ` *(Tranches `T1`–`T5` livrées et vérifiées le 2026-12-27 ; deltas fusionnés dans `specs/04-finance-data-screener-dossier.md`)*
- **Périmètre** : Frontend Finance (`frontend/components/finance-*`, `frontend/lib/finance-*`, `frontend/tests/finance-*.test.mjs`) + `specs/04-finance-data-screener-dossier.md` (zéro migration DB, zéro rupture d'API backend, zéro suppression fonctionnelle).

---

## 1. Demande & Objectif Vérifiable

### Demande utilisateur
> Audit ergonomie : la partie Finance est complexe (normale) mais parfois dur de trouver une info — repenser l'ergonomie et l'UI pour faciliter le parcours et la recherche d'infos.

### Constat factuel issu de l'audit
- **14 onglets dans la sidebar** mêlant vues globales (marchés, portefeuille, outils) et vues centrées sur l'action active (`Fiche Valeur`, `Graphique`).
- **Jusqu'à 4 niveaux d'onglets imbriqués** dans `Fiche Valeur` (`7` onglets + `9` sous-sous-onglets dans `Fiche Complète` + `5` sous-sous-onglets dans `Studio IA`).
- **Recouvrements et collisions de noms** : *Actualités* ×2 (*Actualités & Veille* vs *Actus & Macro* dans `Fiche Complète`), *Comptes / États Financiers* ×2, *Ratios / Métriques Hist. / 508 Paramètres / Vérif. Calculs* ×4, et collision *Rapports* (thématiques & 13F dans la sidebar) vs *Rapports trimestriels* (PDF dans `Studio IA`).
- **Recherche `Ctrl+K` limitée aux seuls tickers** (`FinanceGlobalTickerSearch`) : impossible de rechercher un ratio, un score, une métrique, un écran, un outil ou une définition du glossaire.
- **En-tête global chargé** (`8+` contrôles côte à côte + titre répétant le bandeau hero) et **jusqu'à 5 bandeaux empilés** avant d'accéder aux données utiles.

### Critères de succès mesurables
1. **Navigation principale réduite à ~10 entrées claires** avec bloc **Action active** épinglé en haut (`Fiche Valeur` + `Graphique`), et **100 % de rétro-compatibilité** des identifiants `FinanceMainTab` existants (URL `/studio/finance?tab=...`, Tchat, Jarvis et tests).
2. **Recherche universelle Omnisearch (`Ctrl+K`) en 4 blocs** (*Titres & Récents* · *Données & métriques de l'action active avec valeur en aperçu + saut surligné* · *Écrans & Outils* · *Glossaire 460+ & Cours*) complétée par un **filtre rapide local** dans `Fiche Valeur`.
3. **`Fiche Valeur` aplatie en 6 onglets de niveau 1** orientés questions d'investisseur (`Synthèse` · `Valorisation & Scores` · `Finances & Ratios` · `Concurrents & Parties` · `Actualités` · `Studio IA & Docs`), zéro doublon.
4. **En-tête global épuré** (fil d'Ariane + Omnisearch centrale + `Synchro` / `Listes` / `Aide` + menu `⋯ Outils`), **reprise automatique du dernier écran** & **historique des 8 derniers titres consultés**, et **bandeau titre actif compact** commun à `Fiche Valeur` et `Graphique` (~100 px verticaux récupérés) avec bascule directe `Fiche ↔ Graphique`.
5. **Zéro régression fonctionnelle** : `npm run typecheck`, `npm run lint` (`--max-warnings 0`) et `node --test tests/finance-*.test.mjs` passent à 100 %.

---

## 2. Décisions Validées (Entretien `/grill-me`)

- **Périmètre** : refonte globale cohérente en divulgation progressive (navigation + recherche universelle + aplatissement `Fiche Valeur` + allègement header/bandeau titre), sans aucune fonctionnalité supprimée.
- **Navigation latérale** : allégée à **~10 entrées** avec bloc **Action active** épinglé en haut (`Fiche Valeur` + `Graphique` + accès rapide derniers titres), regroupement *Marchés & Secteurs* (`search_indices` ↔ `sectors`) et *Résultats & Insiders* (`earnings` ↔ `insiders`), renommage *Rapports* → **Thématiques & 13F**, et *Données & Sécurité* placé discrètement en bas.
- **Recherche d'infos** : **Omnisearch unifiée** dans la barre du haut (`Ctrl+K`) structurée en 4 blocs (*Titres & Récents*, *Données & métriques de l'action active*, *Écrans & Outils*, *Glossaire 460+ & Cours*), complétée par un filtre rapide local dans `Fiche Valeur` + défilement et surbrillance temporaire à l'arrivée.
- **`Fiche Valeur`** : aplatie en **6 onglets de niveau 1** orientés questions d'investisseur, avec sélecteurs segmentés internes uniquement là où nécessaire (fin des 9 sous-sous-onglets redondants de `Fiche Complète`).
- **En-tête global, ouverture & bandeau titre** : fil d'Ariane + Omnisearch centrale + `Synchro` / `Listes` / `Aide` + menu **`⋯ Outils`** (badge `Hors-ligne` visible s'il est actif) ; reprise automatique du dernier écran et des 8 derniers titres consultés ; bandeau titre actif compact partagé entre `Fiche Valeur` et `Graphique` (~100 px gagnés) avec bascule directe `Fiche ↔ Graphique`.

---

## 3. Deltas de Spécification (`specs/04-finance-data-screener-dossier.md`)

### ADDED
- **[Palette Omnisearch Finance (`Ctrl+K`) & Saut Surligné]** :
  - `frontend/lib/finance-omnisearch.ts` : moteur pur d'indexation et de classement en 4 blocs (*Titres & Récents*, *Données & métriques de l'action active* avec aperçu de la valeur courante et cible de navigation, *Écrans & Outils*, *Glossaire 460+ & Cours*).
  - `frontend/lib/finance-jump-highlight.ts` : utilitaire de défilement doux et surbrillance temporaire (respectant `prefers-reduced-motion`) à l'arrivée sur une section ou métrique ciblée.
  - Évolution rétro-compatible de `FinanceGlobalTickerSearch` en Omnisearch unifiée + ajout de `FinanceStockQuickFilter` (filtre rapide local dans `Fiche Valeur`).
  - Pré-filtrage `initialGlossaryQuery` supporté par `FinanceHelpModal` et `FinanceHelpGlossaryPanel` pour ouvrir directement le glossaire sur la notion cherchée depuis `Ctrl+K`.
- **[Reprise d'Écran & Historique des Derniers Titres]** :
  - `frontend/lib/finance-nav-prefs.ts` : persistance `safe-storage` (résiliente sous CSP `sandbox`) de `lastMainTab`, `lastSymbol` et de la file LRU des **8 derniers titres consultés** (symbole, nom, horodatage), pour reprise automatique à l'ouverture (hors `initialMainTab` / `initialQuery` / `initialData` explicites) et alternance rapide.
- **[Bandeau Titre Actif Compact & Menu `⋯ Outils`]** :
  - `FinanceStockCompactHeader` : bandeau dense unique partagé par `Fiche Valeur` et `Graphique` (~100 px gagnés), affichant identité, cours/variation, statut suivi, consensus compact, prochains résultats, bouton *Tout recharger* et bascule directe **`Fiche ↔ Graphique`**.
  - `FinanceHeaderToolsMenu` : menu déroulant `⋯ Outils` regroupant *Thème visuel*, *Ouvrir dans un onglet*, *Plein écran*, *Mode Hors-Ligne* et *Quitter l'application* (avec pastille `Hors-ligne` maintenue visible dans le header lorsque le mode hors-ligne est actif).

### MODIFIED
- **[Navigation Latérale Finance (`FinanceSidebarNav`)]** :
  - *Ancien comportement* : 14 entrées dans 4 groupes mêlant vues globales et vues liées au titre actif, libellé ambigu `Rapports`.
  - *Nouveau comportement* : composant Sprout `FinanceSidebarNav` structuré avec un bloc épinglé **Action active** en haut (`Fiche Valeur` + `Graphique` + raccourcis derniers titres), puis ~10 entrées réparties en *Marché & Découverte* (`Marchés & Secteurs` [bascule segmentée `search_indices` ↔ `sectors`], `Journal Bourse`, `Screener`, `Thématiques & 13F` [`thematic_reports`]), *Mon Suivi* (`Cockpit Pro`, `Portefeuille`, `Résultats & Insiders` [bascule segmentée `earnings` ↔ `insiders`]), *Labo* (`Backtest`, `Replay`), et *Données & Sécurité* (`data_sync`) discret en bas. Tous les identifiants `FinanceMainTab` existants restent inchangés et routables (`studio-standalone-shell.tsx`, Tchat, Jarvis, tests).
- **[En-tête Global Finance]** :
  - *Ancien comportement* : titre d'action répétant le bandeau hero + `8+` boutons juxtaposés à droite.
  - *Nouveau comportement* : fil d'Ariane `Finance › Section`, Omnisearch centrale (`Ctrl+K`), `FinanceHeaderSyncPill`, `Listes (N)`, `Aide & Cours`, badge `Hors-ligne` visible uniquement si actif, menu `⋯ Outils`, et bouton `Fermer` en mode modale.
- **[Structure de la Fiche Valeur]** :
  - *Ancien comportement* : `7` onglets + `9` sous-sous-onglets `Fiche Complète` avec doublons (*Actualités*, *Comptes*, *Ratios*) et `5` sous-sous-onglets `Studio IA`.
  - *Nouveau comportement* : **6 onglets de niveau 1** orientés questions d'investisseur :
    1. `Synthèse` (profil, KPIs, résumé IA, points clés)
    2. `Valorisation & Scores` (valeurs intrinsèques, 31 scores Uncle Stock, IH/Piotroski/Altman, risque & perf.)
    3. `Finances & Ratios` (sélecteur segmenté : `Ratios clés` · `États Financiers` · `Métriques (Hist.)` · `508 Paramètres` · `Vérif. Calculs`)
    4. `Concurrents & Parties` (sélecteur segmenté : `Concurrents & Secteur` · `Analystes, Insiders & Fonds` · `Dividendes & Calendrier BPA`)
    5. `Actualités` (fil unique unifiant dépêches, avis/consensus news & macro)
    6. `Studio IA & Docs` (`MOAT` · `Avis Experts` · `Rapports trimestriels` · `Fiche Slides` · `Archives IA`)
    Les anciens identifiants `ActiveTab` sont automatiquement redirigés vers leur nouvel emplacement sans rupture.

### REMOVED
- Aucune fonctionnalité métier supprimée — uniquement déduplication des vues redondantes (*Actus & Macro* et *Comptes & BPA* dupliquées dans l'ancienne coquille `Fiche Complète`) et retrait de la répétition du titre entre le header global et le bandeau hero.

---

## 4. Découpage & Suivi des Tranches (`T1`–`T5`)

> Approche **Sprout** stricte : ne pas gonfler les monolithes `finance-modal.tsx` (`4 381 L`) ni `finance-dossier-panel.tsx` (`2 821 L`).

- [x] **T1 — En-tête épuré, `⋯ Outils`, fil d'Ariane & reprise de navigation**
  `[Two-Way] · [Runtime] · [~320 lines / 4 files] · [Seams checked: Yes]`
  - Nouveaux modules Sprout : `frontend/lib/finance-nav-prefs.ts` (persistance `safe-storage` de `lastMainTab`, `lastSymbol`, historique LRU 8 titres), `frontend/components/finance-header-tools-menu.tsx` (+ `.module.css`).
  - Mise à jour chirurgicale de `frontend/components/finance-modal.tsx` : fil d'Ariane `Finance › Section`, badge `Hors-ligne` conditionnel, menu `⋯ Outils`, reprise automatique au montage (sans écraser les props explicites `initialMainTab`/`initialQuery`/`initialData`).

- [x] **T2 — Sidebar allégée (~10 entrées), bloc « Action active » & sous-vues segmentées**
  `[Two-Way] · [Runtime] · [~380 lines / 3 files] · [Seams checked: Yes]`
  - Nouveau composant Sprout : `frontend/components/finance-sidebar-nav.tsx` (+ `.module.css`) avec bloc épinglé **Action active** (`Fiche Valeur`, `Graphique`, derniers titres consultés), ~10 entrées groupées, renommage *Thématiques & 13F*, et *Données & Sécurité* en pied de rail.
  - Intégration dans `frontend/components/finance-modal.tsx` avec barres segmentées internes pour *Marchés & Secteurs* (`search_indices` ↔ `sectors`) et *Résultats & Insiders* (`earnings` ↔ `insiders`), tout en préservant à l'identique `FinanceMainTab` et `switchMainTab(...)`.

- [x] **T3 — Omnisearch universelle (`Ctrl+K`, 4 blocs) & saut surligné**
  `[Two-Way] · [Runtime] · [~440 lines / 6 files] · [Seams checked: Yes]`
  - Nouveaux modules Sprout : `frontend/lib/finance-omnisearch.ts` (index 4 blocs : Titres & Récents, Métriques action active + aperçu valeur, Écrans & Outils, Glossaire 460+ & Cours), `frontend/lib/finance-jump-highlight.ts` (scroll doux + highlight temporaire respectant `prefers-reduced-motion`).
  - Évolution rétro-compatible de `frontend/components/finance-global-ticker-search.tsx` (conservation de la signature et des hooks existants).
  - Support de `initialGlossaryQuery` dans `frontend/components/finance-help-modal.tsx` et `frontend/components/finance-help-glossary-panel.tsx`.
  - Câblage dans `frontend/components/finance-modal.tsx` (exécution du saut vers écran, section, onglet, glossaire ou changement de titre).

- [x] **T4 — Aplatissement `Fiche Valeur` (6 onglets), bandeau titre compact & filtre local**
  `[Two-Way] · [Runtime] · [~450 lines / 6 files] · [Seams checked: Yes]`
  - Nouveaux composants Sprout : `frontend/components/finance-stock-compact-header.tsx` (+ `.module.css`, ~100 px gagnés, commun `Fiche Valeur` & `Graphique` avec bascule rapide `Fiche ↔ Graphique`), `frontend/components/finance-stock-quick-filter.tsx` (filtre local de métriques/sections dans `Fiche Valeur`).
  - Adaptation minimale de `frontend/components/finance-dossier-panel.tsx` (pilotage contrôlé des sections demandées + suppression des sous-sous-onglets redondants *Actus & Macro* et *Comptes & BPA* en vue par défaut) et câblage des 6 onglets niveau 1 dans `frontend/components/finance-modal.tsx` (avec redirection des anciens `ActiveTab`).

- [x] **T5 — Tests dédiés, vérification complète & synchronisation `specs/` + `HANDOFF.md`**
  `[Two-Way] · [Static] · [~200 lines / 3 files] · [Seams checked: Yes]`
  - Nouveau test : `frontend/tests/finance-ergonomie.test.mjs` couvrant T1–T4 (reprise/LRU 8 titres, navigation & rétro-compatibilité `FinanceMainTab`, Omnisearch 4 blocs, mapping 6 onglets `Fiche Valeur`, bandeau compact).
  - Vérifications réellement exécutées : `npm run typecheck`, `eslint --max-warnings 0` sur tous les fichiers touchés, `node --test tests/finance-*.test.mjs` et `npm test`.
  - Revue `adversarial-verify` / `regression-guard`, fusion des deltas validés dans `specs/04-finance-data-screener-dossier.md` et mise à jour de `HANDOFF.md`.

---

## 5. Coutures & Pièges Identifiés

- **Assertions de tests existants à préserver impérativement** :
  - `frontend/tests/finance-global-ticker-search.test.mjs` : vérifie la présence de `<FinanceGlobalTickerSearch`, `fetchTickerSyncStatus`, `handleGlobalSelectTicker` et l'absence de `handleSearchSubmit` dans `finance-modal.tsx`.
  - `frontend/tests/finance-thematic-reports.test.mjs` : vérifie `| "thematic_reports"` et `switchMainTab("thematic_reports")` dans `finance-modal.tsx`.
  - `frontend/tests/finance-sectors-and-markets.test.mjs` : vérifie `switchMainTab("search_indices")` dans `finance-modal.tsx`.
- **Contraintes visuelles & sécurité (`DESIGN.md`)** :
  - 100 % tokens CSS issus de `frontend/app/design-tokens.css` (fonctionnel sur les 12 palettes clair/sombre), zéro hex codé en dur, zéro `transition: all`, zéro bordure colorée unilatérale sur cartes arrondies.
  - Contraste WCAG AA (`≥ 4.5:1`), respect de `prefers-reduced-motion` pour la surbrillance de saut, et usage systématique de `safe-storage` pour `localStorage` sous CSP `sandbox`.
- **Hygiène d'architecture (`safe-refactor`)** :
  - `finance-modal.tsx` (`4 381 L`) et `finance-dossier-panel.tsx` (`2 821 L`) sont des monolithes : toute nouvelle logique et UI passe par des modules Sprout dédiés avec interfaces étroites.

---

## 6. Journal de Preuves & Prochaine Action

### Vérifications exécutées (`2026-12-27`)
- **Modules Sprout créés** : `frontend/lib/finance-nav-prefs.ts`, `frontend/lib/finance-jump-highlight.ts`, `frontend/lib/finance-omnisearch.ts`, `frontend/components/finance-header-tools-menu.tsx` (+ `.module.css`), `frontend/components/finance-sidebar-nav.tsx` (+ `.module.css`), `frontend/components/finance-stock-compact-header.tsx` (+ `.module.css`), `frontend/components/finance-stock-quick-filter.tsx` (+ `.module.css`), `frontend/tests/finance-ergonomie.test.mjs`.
- **Fichiers modifiés** : `frontend/components/finance-modal.tsx`, `frontend/components/finance-dossier-panel.tsx`, `frontend/components/finance-global-ticker-search.tsx` (+ `.module.css`), `frontend/components/finance-help-modal.tsx`, `frontend/components/finance-help-glossary-panel.tsx`, `frontend/app/editorial-finance.css`, `specs/04-finance-data-screener-dossier.md`, `HANDOFF.md`.
- **Micro-correctifs post-revue** :
  - `portfolioInitialSubView` élargi à `"my_portfolio" | "generator" | "architect" | "optimizer" | undefined` pour ouvrir réellement `optimizer` depuis l'Omnisearch.
  - `activeMode` nullable sur `FinanceStockCompactHeader` afin qu'aucun bouton `Fiche`/`Graphique` ne paraisse actif depuis `Marchés & Secteurs`.
- **Commandes réellement exécutées** :
  - `cd frontend && npm run typecheck` (`tsc --noEmit`) : **0 erreur**.
  - `cd frontend && npx eslint --max-warnings 0 <12 fichiers créés/modifiés>` : **0 erreur, 0 warning**.
  - `cd frontend && npx eslint --max-warnings 0 components/finance-modal.tsx components/finance-stock-compact-header.tsx` (après micro-correctifs) : **0 erreur, 0 warning**.
  - `cd frontend && node --test tests/finance-*.test.mjs` : **94/94 pass, 0 fail** (dont `4/4` sur `tests/finance-ergonomie.test.mjs`).
  - `cd frontend && npm test` : **337/337 pass, 0 fail**.
- **Point hook `impeccable`** : `frontend/app/editorial-finance.css:1420` (`side-tab` sur `.finance-watchlist-row.is-selected td:first-child`) est pré-existant hors périmètre (mes ajouts sont aux lignes 2067–2198) ; laissé intact sans élargir la tâche ni ajouter d'ignore.

### Prochaine action
Aucune — plan **TERMINÉ**. Redémarrer `clair-web` (`./scripts/start.sh restart web`) pour charger la nouvelle interface Finance dans le navigateur.
