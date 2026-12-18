# Plan — Passe Ergonomique, Didactique & Sécurité des Données (Module Finance)

- **Créé le** : `2026-12-19`
- **Statut** : `TERMINÉ` *(Toutes tranches T1a–T4 livrées et vérifiées le 2026-12-19)*

---

## 1. Demande & Objectif Vérifiable

### Demande utilisateur
> Faire une passe ergonomique complète sur toute la partie Finances (supprimer les répétitions et améliorer la trouvabilité), rendre l'ensemble nettement plus didactique (rajouter des aides, explications et parcours guidés) et renforcer fortement la sécurité des données (sauvegardes, intégrité, reprise après sinistre).

### Critères de succès mesurables
1. **Sécurité & Sauvegardes des données (Zéro perte silencieuse)** :
   - Aucune faille d'isolation inter-utilisateurs (`user_id`) lors d'un import/restauration, y compris sur un `latest.json` multi-utilisateurs (`404` / filtrage strict vérifié par tests).
   - 100 % des opérations `replace` (import JSON, bulk, restauration) sont atomiques en transaction unique et précédées d'un snapshot automatique `pre_restore`.
   - 100 % des données utilisateur Finance (12 tables SQLite + 9 tables PG + PDFs `finrep-*` + images `finance_slide_*` + préférences/tracés navigateur `localStorage`) sont couvertes par une sauvegarde vérifiée par SHA-256 et restaurable après aperçu *dry-run*.
   - Un panneau dédié **Sauvegardes & Intégrité** (dans `Données & Sécurité`, 100 % fonctionnel hors-ligne) permet en 1 clic : état de santé (`PRAGMA quick_check` + SHA-256), export `.zip` complet, snapshot manuel, aperçu diff + restauration depuis fichier ou historique serveur (`history/`).
   - La boucle de sauvegarde quotidienne (04h00) s'exécute même si la synchro réseau est désactivée ou en Mode Hors-Ligne ; `scripts/backup.sh` protège PostgreSQL (`pg_dump`) et l'arrêt propre avant `update.sh` / `start.sh stop`.
2. **Ergonomie & Déduplication (Orientation < 3 s, max 2 niveaux d'onglets)** :
   - Zéro fonctionnalité majeure dupliquée (fin du triple Générateur de portefeuille, fin du triple montage de `FinanceStatements`, suppression des 5 tableaux statiques Yahoo redondants dans `Fondamentaux`, correction du bug FCF = Cash).
   - `Fondamentaux` (`Fiche Valeur`) réduit de **17 → 7 sous-onglets** clairs ; `Portefeuille` clarifié en **4 sous-onglets** de même niveau ; tous les anciens identifiants d'onglets (`portfolio_generator`, `stock_key`, `balance_sheet`, etc.) restent acceptés en alias rétro-compatibles (Tchat, Jarvis, `/studio/finance`, liens internes).
   - Cohérence 100 % sur la sélection d'un titre (Watchlist, Recherche globale `Ctrl+K`, `Cockpit Pro`, `/studio/finance?tab=cockpit|journal`).
   - Zéro suppression destructrice en 1 clic sans confirmation inline explicite (12 actions sécurisées + Undo Whiteboard) ; cibles motrices ≥ 28–32 px et navigation clavier ARIA complète sur les barres d'onglets.
3. **Didactique & Aides (Autonomie complète sans encombrer les experts)** :
   - Un **Centre d'Aide & Académie Finance** unifié exposant : « Par où commencer ? », le **Glossaire universel searchable** (460+ notions fusionnant les 3 glossaires fragmentés), et **les 7 guides & cours complets** (rendant enfin visibles les 3 cours actuellement cachés : *Analyse Fondamentale*, *Analyse Technique*, *Trading & Gestion du Risque*).
   - Couverture d'aides contextuelles (`?` + bandeaux repliables *« Comprendre cet écran »*) sur les 5 pôles actuellement opaques : **Backtest PIT & Sweep 2D**, **Optimiseur Quant & Portefeuille (dont piège GBX/pence)**, **Cockpit Pro & Métriques Historiques**, **Données/Crédits EODHD & Screener (Value Trap)**, **Thématiques 13F / Résultats / Insiders / Replay**.
   - Les 8 états vides impasses sont remplacés par des écrans guidés actionnables ; zéro hex hardcodé ni bordure unilatérale sur le moteur d'infobulles (`DESIGN.md`).

---

## 2. Diagnostic Factuel Vérifié (Audit du 2026-12-19)

### 2.1 Sécurité & Sauvegardes — Failles critiques détectées dans le code actuel
- **Injection / fuite cross-user (`BOLA`)** : `normalize_portfolio_import_payload` (`backend/app/finance_portfolio_backup_io.py:139-165`) ne filtre pas `latest.json` (multi-utilisateurs) par `user_id` → importer `latest.json` absorbe les portefeuilles des autres comptes !
- **Mode `replace` non atomique** : `import_user_portfolios_json` (`finance_portfolio_backup_io.py:244-363`) et `bulk_import_portfolio_holdings` (`finance_portfolio_screenshot_import.py:765-842`) font `DELETE` + `commit()` avant la boucle d'insertion (perte définitive en cas d'erreur en cours de route, sans snapshot `pre_restore`).
- **Effacement destructif du miroir Backtest** : `_list_and_sync_strategies` (`routers/finance_backtest.py:85-116`) appelle inconditionnellement `DELETE` sur le miroir SQLite quand PG est vide (zéro restauration PG ← SQLite).
- **Bug silencieux `finance_journal.py:328`** : appel à `sync_user_watchlists_to_warehouse` avec 3 arguments au lieu de 4 (`TypeError` avalé).
- **Permissions & bornes manquantes** : `chmod 0777` sur `data/finance_backups` (`scripts/compose.sh:8`), pas de `0o600` dans `_atomic_write_json` (`finance_user_backup.py:47-56`), aucun plafond d'octets avant parsing sur `/portfolios/import-json`, `storage_name` non vérifié sur `GET/DELETE /api/finance/reports/{id}`.
- **Trous massifs de couverture backup** : sur 18 familles de données utilisateur Finance, seules 2 (portefeuilles/positions) sont fiablement sauvegardées ; manquent à l'appel **indicateurs custom, stratégies & runs backtest, analyses IA/MOAT/News, rapports PDF (`finrep-*`), Fiches Slides + images (`finance_slide_*`), Jeu Replay, vérifs Debug, et les 14 clés `localStorage` navigateur (dont tous les tracés graphiques et le Whiteboard Cockpit !)**.
- **Déclencheurs incomplets & intégrité absente** : aucun backup déclenché sur Saved Screeners, `PUT /sync-preferences`, outils Tchat `finance_write_tools.py`, ni `lifespan` shutdown ; cron 04h00 inactif si synchro désactivée ou hors-ligne ; zéro `PRAGMA quick_check`, zéro SHA-256, zéro `pg_dump`, zéro backup avant `scripts/update.sh` / `start.sh stop` ; zéro UI de gestion des sauvegardes.

### 2.2 Ergonomie & Redondances — Frictions majeures détectées
- **Surcharge structurelle** : **15 onglets principaux** + **17 sous-onglets** dans `Fondamentaux` + **9 sous-sous-onglets** dans `Fiche Complète` + **10+ boutons** dans le header + **2 barres latérales ouvertes par défaut** (572–672 px mangés sur 1440 px).
- **Doublons directs** : `FinancePortfolioGenerator` monté 2 fois + 3e constructeur quasi identique dans `Architecte` + bouton redondant `Agrandir & Optimiser` + 3 composants orphelins (`finance-portfolio-advisor`, `finance-portfolio-builder`, `finance-dividends-panel`, 4 545 L avec CSS) ; `FinanceStatements` monté 3 fois (`stock_key`, `balance_sheet`, `fundamentals`, 3 requêtes) ; 5 vieux tableaux statiques Yahoo redondants dont un **bug FCF = Total Cash** (`finance-modal.tsx:3856-3858`) ; `FinanceMetricsExplorer` monté 2 fois ; actualités éclatées en 4 endroits ; 15+ boutons Synchro/Actualiser hétérogènes.
- **Ruptures de parcours** : clic Watchlist sans effet visible sur 11 onglets globaux (`finance-modal.tsx:1380-1391`) ; `Cockpit Pro` déconnecté de la recherche globale (`selectedSymbol` local) ; `studio-standalone-shell.tsx:88-102` oublie `"cockpit"` et `"journal"` ; loader fantôme sur `portfolio_generator` (`finance-modal.tsx:2785`) ; tooltips obsolètes « onglet 5 / onglet 7 » (`finance-screener-panel.tsx`).
- **12 suppressions destructrices en 1 clic sans confirmation ni Undo** (liste de suivi entière sur icône `11px`, ligne de portefeuille, onglet graphique, indicateur custom, stratégie Backtest, deck Slides, rapport PDF, MOAT, News, Experts, Dossier IA, Archive IA) + absence d'ARIA `tablist` sur les 17 sous-onglets et de navigation fléchée clavier.

### 2.3 Didactique & Aides — Déficits majeurs détectés
- **3 cours complets invisibles (36 chapitres)** : `FinanceHelpModal` contient 7 onglets HTML (`cours-analyse-fondamentale`, `cours-analyse-technique`, `cours-trading-gestion-risque`), mais le dropdown Header dit « 4 guides » et les cache totalement ! Numérotation incohérente (`1/3`, `1/4`, `1/7`).
- **3 glossaires fragmentés** : `TECHNICAL_INDICATORS_GLOSSARY` (76/76 riches), `FINANCE_GLOSSARY` (212 entrées mais `why/how/pitfalls = 0`, 73 % sans interprétation), `UNCLE_STOCK_TERM_GUIDES` (174 entrées riches siloées dans 1 seul sous-onglet). Bug sémantique : `finance-info-tip.tsx:112` affiche `"Guide indicateur technique"` en dur. 60+ clés manquantes (48 dans Cockpit Pro, 9 dans Watchlist, etc.).
- **Zones muettes (`0` aide)** : Backtest PIT & Sweep 2D (2 912 L), Optimiseur Quant (Markowitz/Black-Litterman/HRP/Kelly/Ledoit-Wolf), Cockpit Pro, Métriques Historiques, Calendrier Résultats, Barème crédits EODHD, Pickers de colonnes Watchlist et indicateurs fondamentaux.
- **Pièges critiques non signalés** : **GBX vs GBP (pence `.LSE`)** = 0 mention dans tout le frontend ; **Overfitting Sweep 2D** sans mise en garde ; **Look-ahead bias / PIT** non vulgarisé ; **Value Trap** quasi absent ; **délai 45 jours SEC 13F** non indiqué ; **0 onboarding « Par où commencer ? »** ; **8 états vides impasses**.

---

## 3. Décisions à Valider (One-Way Doors)

> Merci de confirmer (ou d'éditer directement ici) vos choix avant que je lance l'implémentation. Par défaut, les options marquées **(Recommandé)** seront appliquées.

- **[D1] Consolidation de la navigation Finance** :
  - **Option A (Recommandé)** :
    - Sidebar principale ramenée de **15 → 13 onglets** : suppression de l'entrée doublon `Générateur` (accessible directement dans `Portefeuille`, alias `portfolio_generator` conservé pour le Tchat/URL), renommage de `Synchro` → **`Données & Sécurité`**, conservation de `Résultats` et `Insiders` en accès direct 1 clic.
    - `Fondamentaux` (`Fiche Valeur`) ramené de **17 → 7 sous-onglets** : `Synthèse & Dossier` · `États Financiers` *(1 seule instance)* · `Métriques (Hist.)` · `Concurrents` · `Actualités` · `Studio IA` *(MOAT · Avis Experts · Rapports PDF · Fiches Slides · Archives IA)* · `Vérif. Calculs`.
    - `Portefeuille` clarifié en **4 sous-onglets de même niveau** : `Mes Positions` · `Créer un portefeuille` · `Stratège IA` · `Optimiseur Quant`.
  - *Option B* : Regrouper en plus `Résultats` + `Insiders` en un seul onglet `Agenda & Flux` (12 onglets principaux) et/ou garder `MOAT`, `Experts`, `Rapports`, `Slides` en sous-onglets de niveau 1 dans `Fiche Valeur` (10 sous-onglets).
  - **Décision** : `Validé — Option A` (2026-12-19)

- **[D2] Nettoyage des 3 composants Finance orphelins (`-4 545 L` de code mort)** :
  - **Option A (Recommandé)** : Supprimer `finance-portfolio-advisor.tsx`, `finance-portfolio-builder.tsx` et `finance-dividends-panel.tsx` (+ leurs 3 CSS modules) et nettoyer les assertions mortes dans `finance-portfolio-helpers.test.mjs`.
  - *Option B* : Conserver ces fichiers en l'état.
  - **Décision** : `Validé — Option A` (2026-12-19)

- **[D3] Format d'Archive Complète Finance Utilisateur (`.zip`)** :
  - **Option A (Recommandé)** : Nouveau format portable `clair_finance_backup_v1` (`.zip` isolé par `user_id`, manifest + SHA-256 par fichier, anti ZIP-bomb) incluant toutes les tables Finance SQLite + PostgreSQL de l'utilisateur, les préférences/tracés navigateur (`browser_preferences.json`), et une case cochée par défaut *« Inclure les PDFs de rapports et images Slides »* (permettant aussi un export léger `< 2 Mo` à la demande).
  - *Option B* : Export JSON uniquement (sans PDFs ni images Slides).
  - **Décision** : `Validé — Option A` (2026-12-19)

- **[D4] Sauvegarde de `finance_warehouse.db` (~4,2 Go) & PostgreSQL (`pg_dump`)** :
  - **Option A (Recommandé)** :
    - `pg_dump` compressé via `scripts/backup.sh` et exécuté automatiquement avant `scripts/update.sh`, plus appel `prepare-shutdown` avant `scripts/start.sh stop` / `scripts/update.sh`.
    - Données utilisateur SQLite + PG sauvegardées en JSON rotatif léger (`latest.json` + 30 versions dans `./data/finance_backups/`, `0600`, SHA-256) à chaque mutation + chaque nuit 04h00 (même hors-ligne) + arrêt `lifespan`.
    - `finance_warehouse.db` (~4,2 Go, cache marché reconstruisible) : **pas** de copie automatique nocturne de 4,2 Go par défaut (préserve le disque), **mais** `PRAGMA quick_check` exposé dans l'UI + bouton admin **« Snapshot SQLite à chaud (`.backup()`, max 2 versions) »** et option `--with-warehouse` dans `scripts/backup.sh`.
  - *Option B* : Activer en plus un snapshot hebdomadaire automatique `.backup()` de `finance_warehouse.db` (prévoir ~8–12 Go disque).
  - **Décision** : `Validé — Option A` (2026-12-19)

- **[D5] Panneau latéral droit Watchlists par défaut** :
  - **Option A (Recommandé)** : Sur écrans `< 1600px`, démarrer avec le panneau Watchlists replié en rail fin (1 clic sur `Listes (N)` pour l'ouvrir, préférence mémorisée par utilisateur en `localStorage`) afin de libérer ~420 px pour les tableaux denses (`Cockpit Pro`, `Screener`, `États Financiers`, `Portefeuille`).
  - *Option B* : Laisser le panneau Watchlists ouvert par défaut sur toutes les largeurs desktop.
  - **Décision** : `Validé — Option A` (2026-12-19)

---

## 4. Deltas de Spécification (`spec-driven-dev`)

### 4.1 Deltas pour `specs/00-architecture.md`

#### ADDED
- **[Backup Ops & Arrêt Sécurisé]** : Un script dédié `scripts/backup.sh` produit des sauvegardes horodatées et rotatives de PostgreSQL (`pg_dump --format=custom`), des backups JSON utilisateur Finance et, sur option `--with-warehouse`, un instantané cohérent SQLite à chaud (`conn.backup()`) de `finance_warehouse.db`. `scripts/update.sh` et `scripts/start.sh stop` déclenchent un arrêt coopératif (`prepare-shutdown` si l'API répond) et une sauvegarde pré-opération avant tout `docker compose down`.

#### MODIFIED
- **[Cycle de Vie `lifespan` & `POST /api/system/resume`]** :
  - Ancien comportement : `lifespan` shutdown effectuait `checkpoint_warehouse` sans forcer de backup JSON Finance, et `POST /api/system/resume` ne relançait pas `app.state.sync_task`.
  - Nouveau comportement : `lifespan` shutdown déclenche `backup_finance_user_tables_json` après arrêt du worker et avant `checkpoint_warehouse` ; `POST /api/system/resume` relance la tâche de fond Finance (synchro + backup quotidien 04h00).
- **[Durcissement PRAGMA SQLite]** : Aligner `docs/adr/0001` et toutes les connexions SQLite Finance (y compris `?mode=ro` et `checkpoint_warehouse`) ainsi que la base locale SQLite (`main.py`) sur `PRAGMA synchronous=FULL`, `PRAGMA mmap_size=0` et `timeout=30.0`.

---

### 4.2 Deltas pour `specs/04-finance-data-screener-dossier.md`

#### ADDED
- **[Centre d'Aide & Académie Finance Unifié (`FinanceHelpModal`)]** : Un unique point d'entrée (`Centre d'Aide & Cours` dans le header + liens contextuels) regroupe : (1) un parcours interactif **« Par où commencer ? »** (4 étapes + 5 pièges classiques), (2) un **Glossaire universel searchable** (460+ notions unifiant `TECHNICAL_INDICATORS_GLOSSARY`, `FINANCE_GLOSSARY` enrichi et `UNCLE_STOCK_TERM_GUIDES`), et (3) les **7 guides & cours complets** (3 Cours Académie : *Analyse Fondamentale*, *Analyse Technique*, *Trading & Gestion du Risque* + 4 Référentiels : *Valeurs Intrinsèques*, *31 Scores*, *508 Ratios*, *Algorithmes Quant*).
- **[Aides Contextuelles & Garde-Fous Pédagogiques]** : Bandeaux repliables mémorisés (*« Comprendre cet écran »*) et infobulles `?` multi-catégories (`FinanceIndicatorHelpButton` / `FinanceMetricLabel` sans hex hardcodé ni kicker technique en dur) sur Cockpit Pro, Métriques Historiques, Barème crédits EODHD (`Données & Sécurité`), Screener (logique `ET`, Value Trap), Thématiques (`13F` délai 45j, `LTV/FFO/ICR`), Résultats (`BMO/AMC`, Surprise BPA), Insiders (Form 4 `P/S`, clusters) et Pickers de colonnes/indicateurs.
- **[Sécurité contre les suppressions accidentelles]** : Toute action destructive Finance (liste de suivi, onglet graphique, indicateur custom, deck Slides, rapport trimestriel, analyse MOAT, veille News, avis Expert, dossier/archive IA) exige une confirmation inline explicite à 2 temps (`FinanceConfirmDeleteButton`) ; le retrait d'un titre du Tableau libre (`Cockpit Pro`) offre un bouton `Annuler` (*Undo*).
- **[États vides guidés & erreurs actionnables]** : Tous les écrans Finance exposent un état vide explicatif avec CTA direct (`Rechercher`, `Ouvrir Données & Sécurité`, `Réinitialiser les filtres`, `Actualiser`, `Réessayer`) et traduisent les erreurs courantes (Mode Hors-Ligne, quota EODHD, base vide) en langage domaine (`GLOSSARY.md`).

#### MODIFIED
- **[Navigation `Fondamentaux` (`Fiche Valeur`) & États Financiers]** :
  - Ancien comportement : 17 sous-onglets plats incluant 5 tableaux statiques Yahoo redondants (avec bug FCF affichant `total_cash` dans `balance_sheet`) et 3 instances distinctes de `FinanceStatements` (`stock_key`, `balance_sheet`, `fundamentals`).
  - Nouveau comportement : 7 sous-onglets structurés (`Synthèse & Dossier`, `États Financiers` en instance unique avec sous-vues internes `Stock & Key / Résultat / Bilan / Cash-Flow / BPA`, `Métriques (Hist.)`, `Concurrents`, `Actualités`, `Studio IA` regroupant `MOAT / Avis Experts / Rapports PDF / Fiches Slides / Archives IA`, `Vérif. Calculs`). Les identifiants internes historiques restent acceptés par redirection d'état.
- **[Cohérence sélection de titre, `Cockpit Pro` & `/studio/finance`]** :
  - Ancien comportement : cliquer un titre dans la Watchlist ne quittait pas les 11 onglets globaux hors `search_indices` ; `Cockpit Pro` maintenait un `selectedSymbol` isolé ; `studio-standalone-shell.tsx` ignorait `tab=cockpit` et `tab=journal`.
  - Nouveau comportement : tout clic Watchlist ou recherche globale `Ctrl+K` bascule sur `Fiche Valeur` depuis un onglet global (et reste sur `Graphique` ou `Cockpit Pro` en y synchronisant le titre actif) ; `VALID_FINANCE_TABS` dans `studio-standalone-shell.tsx` couvre 100 % des onglets et alias historiques (`cockpit`, `journal`, `portfolio_generator`, `chart`, `watchlist`, `dividends`).
- **[Durcissement rapports & journal]** : `GET /api/finance/reports/{id}/file` et `DELETE /api/finance/reports/{id}` vérifient strictement `storage_name` contre toute traversée de chemin ; `finance_journal.py` appelle `sync_user_watchlists_to_warehouse` avec sa signature complète à 4 arguments sans masquer `TypeError`.

#### REMOVED
- **[Doublons de tableaux statiques Yahoo & code mort infobulles]** : Suppression des 5 sous-onglets statiques Yahoo redondants (`valuation`, `profitability`, bloc statique `balance_sheet`, `analysts`, `profile`) déjà intégralement couverts par `Fiche Complète` et `États Financiers`, et suppression du composant mort `FinanceHoverTip`.

---

### 4.3 Deltas pour `specs/05-finance-portfolio-backtest-game.md`

#### ADDED
- **[API Sauvegardes Complètes & Intégrité (`/api/finance/backups/*`, 100 % active Hors-Ligne)]** :
  - `GET /api/finance/backups/status` : retourne l'état de santé des sauvegardes (dernier snapshot, horodatage, SHA-256, compteurs par domaine utilisateur, historique disponible, et `warehouse_health` issu de `PRAGMA quick_check`).
  - `POST /api/finance/backups/snapshot` : crée un snapshot horodaté vérifié (`manual` / `pre_restore` / `pre_delete`) et retourne son checksum SHA-256.
  - `POST /api/finance/backups/export-zip` : génère et stream une archive `.zip` portable `clair_finance_backup_v1` isolée par `user_id` (`attachment` + `nosniff`, manifest + SHA-256 par entrée), contenant : portefeuilles & positions, watchlists, screeners sauvegardés, indicateurs custom, stratégies & runs backtest, analyses IA/MOAT/News, rapports trimestriels (+ PDFs optionnels), Fiches Slides (+ images optionnelles), Jeu Replay, vérifs Debug, et les préférences/tracés navigateur (`browser_preferences.json`) fournis par le client.
  - `POST /api/finance/backups/preview-restore` : analyse sans écriture (*dry-run*) une archive `.zip` ou un `.json` (y compris `latest.json` filtré `user_id`), valide SHA-256 + limites anti ZIP-bomb (`≤ 500 MiB`, `≤ 4 000` entrées, anti path-traversal), et retourne le diff détaillé par section.
  - `POST /api/finance/backups/restore` (`mode: merge | replace`, `sections`) et `POST /api/finance/backups/restore-history/{snapshot_id}` : crée automatiquement un snapshot `pre_restore` avant toute écriture, restaure atomiquement dans PostgreSQL + SQLite + stockage fichiers (filtrage strict `user_id`), et renvoie les `browser_preferences` à restaurer côté navigateur.
  - `POST /api/finance/backups/warehouse-snapshot` (`require_admin`) : crée un instantané cohérent à chaud de `finance_warehouse.db` via `sqlite3.Connection.backup()` (rotation max 2 versions) + `PRAGMA quick_check`.
- **[Panneau UI « Sauvegardes & Intégrité »]** : Monté en 2ᵉ sous-onglet de `Données & Sécurité` (`data_sync`), affichant l'indicateur de santé, les compteurs couverts (y compris tracés graphiques & Whiteboard), les actions Export `.zip`, Snapshot, Vérification d'intégrité, Restauration guidée avec aperçu diff, et l'historique des 30 sauvegardes automatiques.
- **[Didactique Backtest, Portefeuille & Replay]** : Infobulles `?` complètes sur tous les paramètres & métriques Backtest PIT (`filing_date`, `next_open`, `Keep Top K`, `Sharpe/Sortino/Calmar/MaxDD/Profit Factor`), bandeau anti-overfitting sur Sweep 2D, infobulles sur les 6 méthodes de l'Optimiseur Quant (`Markowitz`, `Black-Litterman`, `HRP`, `Kelly`, `GMV`, `ERC`, `Ledoit-Wolf`), avertissement explicite **GBX vs GBP (pence `.LSE`)** dans l'ajout/import de positions, et mini-débriefing pédagogique en fin de partie Replay.

#### MODIFIED
- **[Isolation, Atomicité & Sécurité des imports/backups Portefeuilles & Backtest]** :
  - Ancien comportement : `normalize_portfolio_import_payload` importait tous les utilisateurs d'un `latest.json` sans filtre `user_id` ; le mode `replace` exécutait `DELETE` + `commit()` avant la boucle d'insertion ; `/import-json` n'avait pas de borne en octets ; `_list_and_sync_strategies` effaçait le miroir SQLite quand PG était vide ; `finance_user_backup.py` ne couvrait que 6 tables avec garde anti-vide globale (non scopée `user_id`), umask `0644`, `chmod 0777` et backup 04h00 coupé hors-ligne.
  - Nouveau comportement : filtrage strict `user_id` sur tout import multi-utilisateurs (`latest.json`) ; transactions SQLite uniques atomiques (`BEGIN IMMEDIATE` + rollback + snapshot `pre_restore` avant tout `replace`) ; plafond `5 MiB` sur `/portfolios/import-json` ; restauration automatique PG ← miroir SQLite sur `finance_backtest_strategies` quand PG est vide ; couverture auto-backup étendue à toutes les tables utilisateur Finance (SQLite + PG) avec checksum SHA-256, garde anti-vide par `user_id` et par groupe, permissions restreintes (`0600` fichiers, `0750` dossier), verrou `_BACKUP_LOCK` partagé avec `restore`, déclenchement sur 100 % des mutations (y compris screeners, sync-prefs, `finance_write_tools`, `lifespan` shutdown) + boucle quotidienne 04h00 active même hors-ligne ou synchro désactivée, et restauration dual-DB complète (PG + SQLite) dans `cli.py restore-finance-backup`.
- **[Navigation Portefeuille unifiée]** :
  - Ancien comportement : `Générateur` présent en onglet principal ET sous-onglet, plus 3ᵉ atelier redondant et bouton doublon `Agrandir & Optimiser`, Optimiseur Quant enterré au 3ᵉ niveau, suppression de position en 1 clic.
  - Nouveau comportement : onglet principal `Portefeuille` unique (l'ID `portfolio_generator` redirige vers `portfolio` / sous-onglet `generator`) avec 4 sous-onglets de niveau 1 (`Mes Positions`, `Créer un portefeuille`, `Stratège IA`, `Optimiseur Quant`), suppression de position protégée par confirmation inline, et aperçu diff serveur avant restauration JSON.

#### REMOVED
- **[Doublons Portefeuille & composants orphelins]** : Retrait de l'entrée doublon `Générateur` dans la barre latérale (alias conservé), retrait du bouton redondant `Agrandir & Optimiser` et du 3ᵉ constructeur redondant dans `Architecte` *(et selon D2, suppression des 3 fichiers orphelins `finance-portfolio-advisor`, `finance-portfolio-builder`, `finance-dividends-panel`)*.

---

## 5. Découpage & Suivi des Tranches

> Chaque tranche respecte les plafonds `plan-and-slice` (≤ 500 L éditées, ≤ 6 fichiers prod, max 1 extraction de monolithe > 1 500 L, séparation `[Static]` / `[Runtime]` et `[Two-Way]` / `[One-Way]`, coutures de tests vérifiées).

### Phase 1 — Sécurité des Données, Intégrité & Sauvegardes
- [x] **`T1a` — Correctifs sécurité critiques & atomicité transactions Finance**
  `[Two-Way] · [Runtime] · [~220 lines / 6 files] · [Seams checked: Yes]`
  - Périmètre : filtrage strict `user_id` sur `normalize_portfolio_import_payload` (`finance_portfolio_backup_io.py`), transaction SQLite atomique unique sur `replace` (`finance_portfolio_backup_io.py`, `finance_portfolio_screenshot_import.py`), borne `5 MiB` sur `/portfolios/import-json` (`routers/finance_portfolio.py`), restauration PG ← SQLite sur `_list_and_sync_strategies` (`routers/finance_backtest.py`), correctif 4 arguments `finance_journal.py:328`, garde `storage_name` anti path-traversal sur `GET/DELETE /api/finance/reports/{id}` (`routers/finance.py`) + tests de régression sécurité/atomicité.
- [x] **`T1b` — Durcissement SQLite PRAGMA, écriture atomique SHA-256/`0600` & verrou restore**
  `[Two-Way] · [Runtime] · [~260 lines / 6 files] · [Seams checked: Yes]`
  - Périmètre : enveloppe SHA-256 + validation relecture + `chmod 0o600` + écriture atomique sans fenêtre d'absence + `_BACKUP_LOCK` sur `restore` + garde anti-vide par `user_id` & par groupe (`finance_user_backup.py`) ; `PRAGMA mmap_size=0` + `timeout=30.0` (`finance_warehouse.py`, `finance_buy_levels.py`, `finance_write_tools.py`, `main.py` SQLite local) ; remplacement `chmod 0777` par permissions durcies (`scripts/compose.sh`) + tests unitaires.
- [x] **`T1c` — Auto-backup exhaustif (SQLite + PG), déclencheurs complets, cron hors-ligne & restore dual-DB CLI**
  `[One-Way] · [Runtime] · [~420 lines / 6 files] · [Seams checked: Yes]`
  - Périmètre : création dès `init_warehouse` des tables `finance_user_backtest_strategies` & `finance_backtest_runs` (`finance_warehouse_schema.py`) ; extension `USER_BACKUP_TABLES` + export complémentaire PG (`finance_user_backup.py`) ; ajout déclencheurs sur saved screeners (`finance_saved_screeners.py`), `PUT /sync-preferences`, `finance_write_tools.py` (avec `_watchlist_user_lock`) et `lifespan` shutdown (`main.py`) ; découplage backup quotidien 04h00 de la synchro réseau/hors-ligne (`finance_funds.py`) et reprise sur `POST /api/system/resume` (`routers/system.py`) ; restauration dual-DB (PG + SQLite) dans `cli.py restore-finance-backup`.
- [x] **`T1d` — Module Sprout Archive Complète Finance `.zip`, Dry-Run, `PRAGMA quick_check` & API `/api/finance/backups/*`**
  `[One-Way] · [Runtime] · [~480 lines / 4 files] · [Seams checked: Yes]`
  - Périmètre : création `backend/app/finance_full_backup.py` (export `.zip` isolé `user_id` + SHA-256 + PDFs/slides optionnels + `browser_preferences.json`, `preview_restore` dry-run anti ZIP-bomb, `restore` transactionnel avec snapshot auto `pre_restore`, `run_warehouse_integrity_check` `PRAGMA quick_check`, `create_warehouse_online_backup` `conn.backup()` rotatif 2 versions admin), création `backend/app/routers/finance_backups.py`, montage dans `main.py` (100 % autorisé en Mode Hors-Ligne) + suite `test_finance_full_backup_api.py` (isolation BOLA 2 users, roundtrip complet, anti ZIP-bomb, mode hors-ligne).
- [x] **`T1e` — Scripts Ops sauvegarde PostgreSQL (`pg_dump`) & arrêt propre avant arrêt/update**
  `[One-Way] · [Runtime] · [~220 lines / 3 files] · [Seams checked: N/A]`
  - Périmètre : création `scripts/backup.sh` (`pg_dump --format=custom` rotatif + backup JSON Finance + option `--with-warehouse`), intégration garde-fou `prepare-shutdown` + backup préalable dans `scripts/update.sh` et `scripts/start.sh stop`.
- [x] **`T1f` — Panneau UI « Sauvegardes & Intégrité », Export Préférences Navigateur & Aperçu Diff Restauration**
  `[One-Way] · [Runtime] · [~490 lines / 6 files] · [Seams checked: Yes]`
  - Périmètre : création `frontend/lib/finance-backups-api.ts` et `frontend/lib/finance-browser-prefs-io.ts` (collecte/restauration sûre des 14 clés `localStorage` Finance : tracés graphiques, onglets, Whiteboard, colonnes custom, params indicateurs), création `frontend/components/finance-backups-panel.tsx` + `.module.css` (conforme `DESIGN.md`), intégration en 2ᵉ sous-onglet de `FinanceSyncPanel` (`Synchronisation & Sources` | `Sauvegardes & Intégrité`), et upgrade de la modale Restaurer JSON de `finance-portfolio-panel.tsx` vers `preview-restore` serveur filtré `user_id` + lien vers la sauvegarde complète.

### Phase 2 — Passe Ergonomique, Déduplication & Sécurité des Actions
- [x] **`T2a` — Correctifs parcours critiques & contrats URL (`Watchlist`, `Cockpit Pro`, `/studio/finance`, tooltips)**
  `[Two-Way] · [Runtime] · [~240 lines / 5 files] · [Seams checked: Yes]`
  - Périmètre : ajout `"cockpit"` et `"journal"` + alias dans `VALID_FINANCE_TABS` (`studio-standalone-shell.tsx`), correction `handleSelectWatchlistStock` & loader `portfolio_generator` (`finance-modal.tsx`, `finance-global-ticker-helpers.ts`), synchronisation du titre actif dans `Cockpit Pro` (`finance-cockpit-panel.tsx`), mise à jour des tooltips obsolètes « onglet 5/7 » (`finance-screener-panel.tsx`).
- [x] **`T2b` — Rationalisation Sidebar (`15 → 13`), Header allégé, Watchlist repliée `< 1600px` & CSS propre**
  `[One-Way] · [Runtime] · [~340 lines / 4 files] · [Seams checked: Yes]`
  - Périmètre : retrait de l'entrée sidebar doublon `Générateur` (alias `portfolio_generator → portfolio/generator` préservé), renommage `Synchro → Données & Sécurité`, allègement du header (retrait pilules décoratives + double répétition Hero sur `search_indices`), repli par défaut Watchlists sur `< 1600px` mémorisé (`finance-modal.tsx`, `editorial-finance.css`, nettoyage `@media` morts `globals.css`, `chat-studio-dispatcher.ts`).
- [x] **`T2c` — Consolidation `Fondamentaux` (`Fiche Valeur` : `17 → 7` sous-onglets, 1 seule instance `FinanceStatements`, fix FCF=Cash)**
  `[One-Way] · [Runtime] · [~420 lines / 4 files] · [Seams checked: Yes]`
  - Périmètre : extraction du composant hub `frontend/components/finance-ai-studio-hub.tsx` + `.module.css` (`MOAT · Avis Experts · Rapports PDF · Fiches Slides · Archives IA`), fusion des 3 montages `FinanceStatements` en 1 seule instance (`États Financiers`), suppression des 5 tableaux statiques Yahoo redondants (éliminant le bug `FCF = total_cash` à `finance-modal.tsx:3856`), préservation des redirections d'état pour les anciens sous-onglets (`finance-modal.tsx`) + mise à jour explicite des tests seams (`finance-statements-unclestock.test.mjs`, `finance-slides.test.mjs`, `finance-peers.test.mjs`).
- [x] **`T2d` — Déduplication interne `Portefeuille` (4 sous-onglets de niveau 1, retrait 3ᵉ constructeur & bouton doublon)**
  `[One-Way] · [Runtime] · [~280 lines / 2 files] · [Seams checked: Yes]`
  - Périmètre : promotion de `Optimiseur Quant` en 4ᵉ sous-onglet direct de `FinancePortfolioPanel` (`Mes Positions · Créer un portefeuille · Stratège IA · Optimiseur Quant`), retrait du bouton redondant `Agrandir & Optimiser`, recentrage de `FinancePortfolioArchitect` sur le diagnostic & la réallocation IA (suppression du 3ᵉ constructeur doublon) + mise à jour `finance-unified-portfolio.test.mjs` / `finance-offline-mode.test.mjs`.
- [x] **`T2e` — Suppression des 3 composants orphelins historiques (`-4 545 L`)** *(conditionné à D2)*
  `[One-Way] · [Static] · [~120 lines edited / 6 files removed] · [Seams checked: Yes]`
  - Périmètre : suppression `finance-portfolio-advisor.{tsx,module.css}`, `finance-portfolio-builder.{tsx,module.css}`, `finance-dividends-panel.{tsx,module.css}` et nettoyage des assertions mortes dans `frontend/tests/finance-portfolio-helpers.test.mjs`.
- [x] **`T2f` — Garde-fou anti-suppression en 1 clic (`FinanceConfirmDeleteButton` + Undo Whiteboard) — Lot 1**
  `[Two-Way] · [Runtime] · [~280 lines / 6 files] · [Seams checked: Yes]`
  - Périmètre : création `frontend/components/finance-confirm-delete-button.tsx` (+ CSS tokens `DESIGN.md`, cibles ≥ 28–32 px, séparation ≥ 10 px), câblage sur suppression Watchlist (`finance-watchlist-table.tsx`), Position Portefeuille (`finance-portfolio-panel.tsx`), Onglet Graphique (`finance-modal.tsx`), Indicateur custom (`finance-indicator-picker.tsx`), Stratégie Backtest (`finance-backtest-panel.tsx`) + Undo retrait Whiteboard (`finance-cockpit-top-table.tsx`).
- [x] **`T2g` — Garde-fou anti-suppression — Lot 2 & Accessibilité Clavier ARIA (`tablist` + flèches)**
  `[Two-Way] · [Runtime] · [~260 lines / 6 files] · [Seams checked: Yes]`
  - Périmètre : câblage `FinanceConfirmDeleteButton` sur Slides (`finance-slides-panel.tsx`), Rapports (`finance-reports-panel.tsx`), MOAT (`finance-moat-panel.tsx`), News (`finance-news-panel.tsx`), Experts (`finance-experts-panel.tsx`), Dossier/Archives IA (`finance-ai-history-panel.tsx`, `finance-dossier-panel.tsx`) + attributs ARIA `tablist/tab/aria-selected` et navigation fléchée clavier sur la sidebar et `Fiche Valeur`.

### Phase 3 — Passe Didactique, Centre d'Aide & États Vides Actionnables
- [x] **`T3a` — Moteur d'infobulles corrigé (`DESIGN.md`), unification des 3 glossaires & enrichissement 80 notions clés**
  `[Two-Way] · [Runtime] · [~480 lines / 5 files] · [Seams checked: Yes]`
  - Périmètre : façade unifiée `frontend/lib/finance-glossary-unified.ts` fusionnant `FINANCE_GLOSSARY`, `TECHNICAL_INDICATORS_GLOSSARY` et `UNCLE_STOCK_TERM_GUIDES` + `frontend/lib/finance-glossary-enrichment.ts` (enrichissement complet `why/how/interpretation/pitfalls` des ~80 notions prioritaires + comblement des 60+ clés manquantes Cockpit/Watchlist/Screener/Architecte) ; correction kicker dynamique + retrait `FinanceHoverTip` mort (`finance-info-tip.tsx`) et migration 100 % tokens `DESIGN.md` sans hex ni `border-left` (`finance-info-tip.module.css`).
- [x] **`T3b` — Centre d'Aide & Académie Finance unifié (« Par où commencer ? », Glossaire 460+, 7 Guides/Cours exposés)**
  `[One-Way] · [Runtime] · [~480 lines / 6 files] · [Seams checked: Yes]`
  - Périmètre : création `frontend/components/finance-help-start-panel.tsx` (parcours 4 étapes + 5 pièges + accès direct onglets) et `frontend/components/finance-help-glossary-panel.tsx` (recherche NFD filtrée par thème sur 460+ notions), refonte `finance-help-modal.tsx` exposant clairement les 3 Cours Académie + 4 Référentiels, mise à jour du menu Header (`finance-modal.tsx` conservant la classe/ancre `finance-guides-dropdown`), harmonisation des numérotations dans `finance-screener-presets-bar.tsx` et `finance-ratios-catalog-panel.tsx`.
- [x] **`T3c` — Aides contextuelles & garde-fous : Backtest PIT / Sweep 2D & Portefeuille / Optimiseur / GBX**
  `[Two-Way] · [Runtime] · [~380 lines / 6 files] · [Seams checked: Yes]`
  - Périmètre : composant réutilisable `frontend/components/finance-help-banner.tsx` (bandeau pédagogique repliable et mémorisé + lien cours), ajout `?` et garde-fous sur `finance-backtest-panel.tsx`, `finance-backtest-builder.tsx` (`PIT`, `filing_date`, `next_open`, `Keep Top K`, `Régime`, `Slippage`), `finance-backtest-results.tsx` (`Sharpe/Sortino/Calmar/MaxDD/Profit Factor`, alerte **anti-overfitting Sweep 2D**, pistes `0 trade`), `finance-portfolio-optimizer.tsx` (6 méthodes quant + prérequis ≥ 2 titres), et encadré **GBX vs GBP (pence `.LSE`)** dans `finance-portfolio-screenshot-import-modal.tsx` / `finance-portfolio-panel.tsx`.
- [x] **`T3d` — Aides contextuelles : Cockpit Pro, Métriques Historiques, Graphique (Ichimoku & Cours direct) & Watchlist Picker**
  `[Two-Way] · [Runtime] · [~360 lines / 6 files] · [Seams checked: Yes]`
  - Périmètre : branchement `?` + légende vert/rouge + explication Tableau libre dans `finance-cockpit-panel.tsx` & `finance-cockpit-top-table.tsx`, `?` sur lignes de `finance-metrics-explorer.tsx`, accès direct **Guide Ichimoku** & **Cours Analyse Technique** dans `finance-tv-chart.tsx`, `?` sur `finance-fundamental-picker.tsx` et `finance-watchlist-column-picker.tsx`.
- [x] **`T3e` — Aides contextuelles : Données/Crédits EODHD, Screener (Value Trap), Thématiques/Résultats/Insiders & Replay**
  `[Two-Way] · [Runtime] · [~380 lines / 6 files] · [Seams checked: Yes]`
  - Périmètre : carte barème crédits EODHD (`1/5/10/100`) & presets de démarrage dans `finance-sync-panel.tsx` ; aide logique `ET` & alerte **Value Trap** dans `finance-screener-panel.tsx` ; bandeaux pédagogiques courts sur `finance-thematic-reports-panel.tsx` (délai `13F` 45j, `LTV/FFO/ICR`), `finance-earnings-calendar.tsx` (`BMO/AMC`, Surprise BPA), `finance-insiders-panel.tsx` (hiérarchie Form 4 `P/S`, clusters) ; mini-débriefing pédagogique fin de partie + lien Cours Trading dans `finance-game-hud.tsx`.
- [x] **`T3f` — Réparation des 8 états vides impasses, francisation résiduelle & erreurs actionnables**
  `[Two-Way] · [Runtime] · [~300 lines / 6 files] · [Seams checked: Yes]`
  - Périmètre : composant `frontend/components/finance-empty-state.tsx` + helper de traduction des erreurs (`offline`, quota EODHD, base vide), déploiement sur les 8 impasses identifiées (`finance-modal.tsx` sans titre, `finance-cockpit-panel.tsx`, `finance-metrics-explorer.tsx`, `finance-thematic-reports-panel.tsx`, `finance-journal-panel.tsx`, `finance-indices-panel.tsx`) et francisation cohérente (`White board → Tableau libre`, `Overview → Vue d'ensemble`, `Metrics → Métriques`, `Solvency/Liquidity`, `Debug → Vérif. Calculs`).

### Phase 4 — Vérification Complète & Fusion Zero-Drift des Specs
- [x] **`T4` — Non-régression complète (`regression-guard` + `adversarial-verify`) & fusion des deltas dans `specs/`**
  `[Two-Way] · [Static] · [~200 lines / 5 doc files] · [Seams checked: Yes]`
  - Périmètre : exécution des suites pytest Finance/backup/shutdown/offline, `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, vérification navigateur sur les parcours clés si le serveur tourne, fusion des deltas validés dans `specs/00-architecture.md`, `specs/04-finance-data-screener-dossier.md`, `specs/05-finance-portfolio-backtest-game.md`, mise à jour `GLOSSARY.md`, `docs/adr/0001` et `HANDOFF.md`.

---

## 6. Journal de Preuves

- **Phase 1 (`T1a`–`T1f`)** : `cd backend && .venv/bin/python -m pytest tests/test_finance_full_backup_api.py tests/test_finance_user_backup.py tests/test_finance_portfolio_json_io.py tests/test_finance_portfolio_screenshot_import.py tests/test_finance_portfolio.py tests/test_finance_backtest_api.py tests/test_finance_saved_screeners.py tests/test_finance_journal.py tests/test_finance_offline_reads.py tests/test_finance_offline_guards_api.py tests/test_shutdown.py tests/test_maintainability_hardening.py` → **`47 passed`** ; `bash -n scripts/backup.sh scripts/start.sh scripts/update.sh scripts/compose.sh` → `0`.
- **Phases 2 & 3 (`T2a`–`T3f`)** : `cd frontend && npm run typecheck` → **0 erreur** ; `npx eslint --max-warnings 0` sur l'ensemble des fichiers Finance touchés → **0 erreur, 0 warning** ; `npm test` → **`296/296 pass`**.
- **Phase 4 (`T4`)** : fusion zero-drift dans `specs/00-architecture.md`, `specs/04-finance-data-screener-dossier.md`, `specs/05-finance-portfolio-backtest-game.md`, `docs/adr/0001-dual-database-and-finance-warehouse.md` et `HANDOFF.md`.

---

## 7. Prochaine Tranche

Aucune — plan **TERMINÉ**.
