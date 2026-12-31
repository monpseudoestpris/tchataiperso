# Plan — Mémoire d'activité unifiée & Classement par Thèmes du Deuxième Cerveau

Créé le : 2026-12-31 · Statut : **EN COURS** (T0 validé, A1–A2 livrés ; prochaine tranche A3a)

## 1. Demande & Objectif Vérifiable

**Intention** : étendre le Deuxième Cerveau pour qu'il retienne ce que je fais, ce qui m'intéresse et ce que j'ai déjà trouvé, alimenté par plusieurs composants. Tout ce qui y est sauvé automatiquement doit être **classé par thèmes hiérarchiques et reliés** (ex. *Elden Ring* → `Jeux vidéo` + `Souls-like`, `Souls-like` étant un sous-thème de `Jeux vidéo`). À chaque sauvegarde, l'agent **propose** un ou plusieurs thèmes.

**Critères de succès** :
- [ ] Une note sauvée automatiquement (capture, export de studio, outil `studio_notes` du tchat, distillation) porte 1 à 3 thèmes, en réutilisant en priorité les thèmes existants.
- [ ] La page d'un thème (`Jeux vidéo`) liste toutes les notes du thème **et de ses sous-thèmes** (`Souls-like`…), et le graphe montre ces liens.
- [ ] Quand l'agent du tchat sauve une info, sa réponse indique les thèmes proposés.
- [ ] « Ai-je déjà étudié X ? » trouve la trace dans le journal ou dans `Mémoire/` (outil `memory_recall` et bloc « Déjà vu ou trouvé »).
- [ ] `POST /api/brain/reindex` reconstruit les thèmes et leurs liens depuis les `.md`, sans perte.
- [ ] Mode hors-ligne : classement heuristique local, sans appel externe.

## 2. Décisions Validées (grill-me du 2026-12-31)

### Mémoire d'activité
| # | Décision |
| --- | --- |
| D1 | Finalité : rappel « déjà fait ou trouvé » **et** contexte automatique du tchat. |
| D2 | Journal d'activité brut dans **PostgreSQL** (une ligne par événement : `user_id`, source, type, référence de l'objet, titre, résumé, compteur, date), puis distillation périodique en notes du vault. L'index SQLite du Cerveau reste 100 % reconstructible depuis les `.md`. |
| D3 | Granularité : résultats et intentions fortes ; consultations regroupées (une ligne par objet et par jour, avec compteur). |
| D4 | Composants de la V1 : Tchat, Deep Search/Learn, Finance, Lecteur de docs/Fiches de lecture, Cours/Langues/Code (résumé hebdomadaire), Vidéos. **Exclus** : Arène, Hermès, studios créatifs. |
| D5 | Point d'entrée backend unique `record_activity(...)`, qui ne bloque rien : un échec est journalisé et n'affecte jamais le studio. Les erreurs de code ne sont **pas** masquées. |
| D6 | IA : modèle léger, palier standard (jamais IA+), seulement pour le résumé d'une conversation inactive (≥ 30 min) et la distillation quotidienne ; ailleurs, résumés déterministes. Hors-ligne : la distillation est différée. |
| D7 | Sortie dans le vault : `Mémoire/Journal/AAAA-MM-JJ.md` et fiches de sujet, enrichies dans une section réservée, avec garde `sha256` (aucune modification manuelle écrasée). |
| D8 | `memories` (100 faits) reste séparé : identité et préférences. La distillation n'y écrit jamais. |
| D9 | Tchat : recherche locale (FTS + TF-IDF) à chaque message ; bloc « Déjà vu ou trouvé » d'environ 1 500 tokens au maximum, injecté seulement au-dessus d'un seuil ; outil `memory_recall`. |
| D10 | Contrôle : interrupteur global (activé par défaut), choix par composant, conversation privée (aucune trace), suppression d'une trace ou d'une journée, purge des traces brutes après 12 mois. |
| D11 | Fiche de sujet proposée automatiquement à partir de ≥ 3 traces sur ≥ 2 jours en 30 jours ; validée ou rejetée en un clic ; un sujet rejeté n'est jamais reproposé. |
| D12 | Interface : vue « Mémoire » dans le Cerveau (construite sur `brain-timeline-view`), réglages dans Paramètres, `Mémoire/` exclu par défaut des partages. |

### Thèmes (demande du 2026-12-31 ; arbitrage délégué à l'agent par l'utilisateur, 2026-12-31)
| # | Décision |
| --- | --- |
| D13 | **Un thème peut avoir une note pivot** `Thèmes/<Libellé>.md` (frontmatter `type: theme`, `theme_slug`, `parent` = slug du parent, `aliases: [...]`, `theme_status: validated | proposed | rejected`). La taxonomie vit donc dans le vault (Git, reconstructible), pas dans PostgreSQL. Le champ `status` existant (épistémique `seed|sprout|evergreen|archive`) n'est **pas** réutilisé. |
| D14 | *(révisé en T0)* **Un seul mécanisme : les thèmes sont les `tags`.** Le Cerveau affiche déjà une vue « Thèmes » qui regroupe les notes par `tags` (`brain-studio.tsx`, `themeGroups`), et le triage propose déjà 1 à 3 « tags/thèmes ». On **n'ajoute pas** de champ `themes` : la note Elden Ring porte `tags: [jeux-video, souls-like]`. La note pivot ajoute seulement la hiérarchie, le libellé et les alias. Un tag sans note pivot reste un thème racine (rétrocompatible). |
| D15 | *(révisé en T0)* **Liens automatiques sans réécriture** : la page d'un thème est **calculée** par l'API (notes du thème et de ses sous-thèmes) et affichée sous la note pivot. Aucun bloc n'est inséré et aucun pivot n'est réécrit à chaque sauvegarde, donc pas de churn Git ; la sémantique du DSL `query` est inchangée. Le graphe ajoute des arêtes note → thème et sous-thème → parent. |
| D16 | **Les fiches « Intérêt » de la mémoire d'activité (D7/D11) sont des thèmes** : un seul mécanisme. Le seuil de D11 crée un thème `status: proposé`. |
| D17 | Classeur : réutiliser un thème existant (nom, alias, similarité) avant d'en inventer un ; un nouveau thème est toujours rattaché à un parent existant si possible ; heuristique locale hors-ligne. |

## 3. Arbitrages Complémentaires (tranchés par l'agent le 2026-12-31, à la demande de l'utilisateur)
| # | Décision | Raison |
| --- | --- | --- |
| D18 | **Application des thèmes** : sur une sauvegarde automatique, les thèmes **existants et validés** sont appliqués directement ; un **nouveau** thème est créé en `status: proposé` et appliqué à la note, avec un badge « à valider ». S'il est rejeté, il est retiré de la note et n'est plus jamais reproposé. | Le classement est utile immédiatement, sans file d'attente de validation ; seule l'invention de nouveaux thèmes demande un contrôle humain, pour éviter que les thèmes se multiplient. |
| D19 | **Hiérarchie** : 2 niveaux au maximum (thème racine > sous-thème) et **un seul parent** par thème. Le croisement entre domaines passe par les thèmes multiples d'une note (une note peut être `Finance` + `Psychologie`). | Plus simple à comprendre, à valider et à afficher ; aucun risque de cycle ; couvre l'exemple `Jeux vidéo > Souls-like`. |
| D20 | **Entités** (Elden Ring, Nvidia, un livre…) : ce sont des **notes**, classées dans leurs thèmes. Une entité devient un thème seulement si le seuil D11 est atteint (≥ 3 notes ou traces sur ≥ 2 jours en 30 jours), sous forme de proposition. | Évite de créer un thème par objet ; reste cohérent avec D11/D16. |
| D21 | **Dossiers et thèmes** : le dossier physique reste décidé par le triage actuel ; les thèmes sont un **classement transversal**. Les notes générées par la mémoire vont dans `Mémoire/`. | Pas de déplacement de fichiers (historique Git et liens stables) ; aucun changement de comportement pour l'existant. |
| D22 | **Rattrapage du vault existant** : job A6 déclenché manuellement depuis la vue Thèmes. Il **propose** des thèmes (badge « à valider ») sans les appliquer automatiquement, et respecte la garde `sha256`. Il traite au plus 50 notes par lot. | L'existant a été organisé à la main : on ne le modifie jamais sans validation. Le traitement par lots borne le coût IA. |
| D23 | **Recherche dans le journal** : PostgreSQL `to_tsvector('french', titre \|\| résumé)` avec un index GIN ; en mode SQLite local, repli `LIKE` sur les colonnes `titre`/`résumé` (volume personnel faible). Le tout est encapsulé dans `activity_journal.search(...)`. | Un seul point d'accès ; pas de dépendance nouvelle. |
| D24 | **Ordonnanceur** : une tâche asyncio lancée dans `lifespan` (mono-processus) fait la distillation quotidienne à **03:00 heure locale** et le résumé hebdomadaire le **lundi 03:30**. Au démarrage, elle rattrape les jours non distillés (7 jours au plus). Elle est idempotente grâce à un marqueur par jour et par utilisateur, et différée en mode hors-ligne. | Pas de dépendance cron externe ; survit aux arrêts de la pile. |
| D25 | **Seuil d'injection dans le tchat (D9)** : réglage `memory_injection_min_score` (valeur initiale 0,35 sur un score RRF normalisé), au plus 5 éléments et 1 500 tokens ; calibré dans B7 sur un jeu de fixtures (questions pertinentes ou non). | Paramétrable sans redéploiement, avec une valeur vérifiée par des tests. |
| D26 | *(T0)* **Propositions sur l'existant = Patchs** : le rattrapage A6 et toute modification d'une note **manuelle** passent par le mécanisme Patch existant (`brain_patches`, politique Patch-Only d'`ADR-0016`), validable en un clic. | Réutilise un mécanisme existant ; aucun nouvel état « suggestion » à stocker. |
| D27 | *(T0)* **`Mémoire/Journal/` est distinct du `Journal/` quotidien manuel** (`GET /api/brain/daily`). La distillation n'écrit jamais dans `Journal/`. | La note du jour reste à l'utilisateur ; aucune collision. |
| D28 | *(T0)* **Liens vers les objets d'origine** : chaque trace porte un lien interne `clair-studio://<studio>?...`, déjà utilisé par les actions studio du tchat (`ChatToolAction`). | Un seul format de lien profond, déjà géré par le frontend. |

## 3 bis. Deltas de Spécification

> Rédigés en T0 (2026-12-31). **À relire avant tout code** ; toute modification manuelle de cette section fait foi.

### `specs/06-brain-second-brain.md`

#### ADDED — Thèmes hiérarchiques
- **Porteur unique** : les thèmes d'une note sont ses `tags` (slugs normalisés par `sanitize_suggested_tags`, 1 à 3 posés automatiquement, sans plafond en édition manuelle). Aucun champ `themes` distinct.
- **Note pivot** : `Thèmes/<Libellé>.md` avec `type: theme`, `theme_slug` (obligatoire, unique par utilisateur), `parent` (slug ou vide), `aliases` (slugs), `theme_status` (`validated` par défaut | `proposed` | `rejected`). Un tag sans pivot = thème racine `validated` implicite.
- **Hiérarchie** : 2 niveaux au maximum, un seul parent. Un pivot dont le `parent` est lui-même un sous-thème, inconnu ou lui-même est indexé **sans parent** et signalé `parent_invalid=true` (jamais d'erreur bloquante à l'indexation).
- **Alias** : à l'enregistrement d'une note par l'IA, un tag égal à l'alias d'un thème est remplacé par le `theme_slug` canonique. En édition manuelle, les tags ne sont jamais réécrits.
- **Index dérivé** (reconstruit par `POST /reindex`) : `brain_themes (user_id, slug, label, parent_slug, status, pivot_note_id, parent_invalid)` et `brain_theme_aliases (user_id, alias, slug)`. Les appartenances restent dans `brain_tags`.
- **Classeur** (`brain_theme_classifier.propose_themes`) : entrée = titre + corps (tronqué à 6 000 caractères) + thèmes existants (slug, libellé, alias, parent) ; sortie = 1 à 3 propositions `{slug, label, parent_slug, is_new}`. Il réutilise un thème existant `validated` en priorité, ne propose jamais un thème `rejected` ni un de ses alias, et rattache un nouveau thème à une racine existante si possible. Modèle léger, palier standard, timeout explicite ; hors-ligne ou en échec réseau : heuristique locale (correspondance avec les slugs/alias existants et les règles de `_heuristic_triage`) sans thème nouveau.
- **Application (sauvegardes automatiques)** : capture express (sync/async), outil tchat `studio_notes create_note`, exports Arène / Lecteur de docs / Flashback / Écriture / Vidéos sauvegardées, distillation. Les thèmes `validated` sont appliqués ; un thème nouveau crée un pivot `proposed` (en un commit Git avec la note) et est appliqué. La réponse de l'endpoint ou de l'outil inclut `themes: [{slug, label, parent_slug, status}]`.
- **Validation** : `validate` passe le pivot à `validated`. `reject` passe le pivot à `rejected`, retire le tag de toutes les notes qui le portent **et dont le tag a été posé par l'IA** (marqueur frontmatter `auto_tags`), en un seul commit Git ; les notes où l'utilisateur a posé ce tag lui-même sont laissées intactes.
- **Endpoints** (tous `current_user`, `?owner_id=` respecté en lecture selon les partages existants, écriture réservée au propriétaire ou au droit `write`) :
  - `GET /api/brain/themes` → arbre `{slug, label, parent_slug, status, note_count, children[]}` (`note_count` inclut les descendants).
  - `GET /api/brain/themes/{slug}` → pivot (si présent) + notes du thème et de ses sous-thèmes, paginées (`limit` ≤ 200).
  - `POST /api/brain/themes` (création manuelle d'un pivot), `POST /api/brain/themes/{slug}/validate`, `POST /api/brain/themes/{slug}/reject`.
  - `POST /api/brain/themes/{slug}/rename` `{new_slug, label}` et `POST /api/brain/themes/{slug}/merge` `{into_slug}` : réécrivent les `tags` des notes concernées et les `parent` des sous-thèmes en **un seul commit Git** ; garde `sha256` par fichier, toute note modifiée entre-temps est ignorée et listée dans `skipped[]`.
  - `PATCH /api/brain/notes/{id}/themes` `{add[], remove[]}`.
  - `POST /api/brain/themes/backfill` `{limit ≤ 50}` (`202`) : job `brain_jobs` qui crée des **Patchs** (`source_kind = "theme_backfill"`) sur les notes sans thème, sans rien appliquer.
- **Interface** : la vue « Thèmes » existante devient un arbre (racines → sous-thèmes) ; une page de thème affiche le pivot et la liste calculée ; puces de thèmes avec badge « à valider » dans l'éditeur et la modale de capture ; arêtes de thème dans le graphe.

#### ADDED — Mémoire d'activité (journal + distillation)
- **Table PostgreSQL `activity_events`** (migration `0070`) : `id`, `user_id` (FK, `ON DELETE CASCADE`), `source` (`chat|deep_search|learn|finance|doc_reader|book_sheets|courses|language|code|videos`), `kind` (ex. `report_created`, `symbol_viewed`, `dossier_generated`, `watchlist_item_added`, `screener_saved`, `backtest_run`, `document_read`, `sheet_created`, `video_saved`, `video_viewed`, `conversation_summary`, `weekly_progress`), `ref_type`, `ref_id`, `title` (≤ 300), `summary` (≤ 2 000), `link` (`clair-studio://…`, ≤ 500), `occurrences` (≥ 1), `day` (date locale), `tags` (JSON, rempli à la distillation), `created_at`, `updated_at`, `distilled_at` (nullable). Contrainte `UNIQUE (user_id, source, kind, ref_type, ref_id, day)` ; index `(user_id, day)` ; index GIN `to_tsvector('french', title || ' ' || summary)` sur PostgreSQL uniquement.
- **Réglages** (colonnes `users`) : `activity_memory_enabled` (bool, `true` par défaut), `activity_memory_sources` (JSON, liste des sources désactivées, vide par défaut). **Conversation privée** : colonne `conversations.is_private` (bool, `false`).
- **`activity_journal.record_activity(...)`** : point d'entrée unique, appelé **après** le commit du résultat métier. Il ne fait rien si la mémoire est désactivée, si la source est exclue ou si la conversation est privée. Sur la clé unique, il fait un upsert (`occurrences += 1`, `updated_at`, titre/résumé mis à jour). Les échecs de base de données attendus (`SQLAlchemyError`) sont journalisés et **n'interrompent jamais** le studio ; les erreurs de programmation ne sont pas masquées.
- **Branchements V1** : Deep Search/Learn (rapport créé) ; Finance (symbole consulté via le dossier ou la fiche, dossier généré, ajout en watchlist, screener enregistré, backtest lancé) ; Lecteur de docs (document lu ou résumé) et Fiches de lecture (fiche créée) ; Vidéos (vidéo sauvegardée, vidéo ouverte) ; Tchat (résumé de conversation inactive) ; Cours/Langues/Code (résumé hebdomadaire).
- **Résumé de conversation inactive** : toutes les 10 min, l'ordonnanceur sélectionne les conversations non privées dont le dernier message date de ≥ 30 min et qui sont postérieures à leur trace `conversation_summary` du jour ; modèle léger → titre + 3 à 6 points (sujets, conclusions, faits trouvés), au plus 20 conversations par passe.
- **Résumé hebdomadaire** (lundi 03:30) : une trace `weekly_progress` par source active (`courses`, `language`, `code`), calculée de façon **déterministe** à partir des données de révision (thèmes étudiés, taux de réussite, lacunes) sans les copier.
- **Distillation quotidienne** (03:00 locale, rattrapage jusqu'à 7 jours, idempotente via `distilled_at`) : traces du jour J → `Mémoire/Journal/AAAA-MM-JJ.md` (frontmatter `type: memory_journal`, `tags` = thèmes du jour), entrées groupées par thème avec lien `clair-studio://`. Le contenu généré se trouve entre `<!-- clair:memoire:start -->` et `<!-- clair:memoire:end -->` ; le sha256 de cette section est stocké (`memoire_sha256`). Si la section a été modifiée à la main, le contenu est proposé sous forme de **Patch** au lieu d'être écrit. Hors-ligne : différée.
- **Proposition de thème par fréquence** : à la distillation, un sujet (thème inexistant ou entité `ref_type/ref_id`) présent dans ≥ 3 traces sur ≥ 2 jours distincts en 30 jours crée un pivot `proposed`, sauf s'il est `rejected`.
- **Purge** : traces brutes de plus de 12 mois supprimées chaque jour. Les notes distillées restent dans le vault.
- **Endpoints** (`routers/activity.py`, `current_user`) : `GET /api/activity?from&to&source&q&limit≤200`, `DELETE /api/activity/{id}` (`404` si autre utilisateur), `DELETE /api/activity?day=AAAA-MM-JJ&include_note=bool` (supprime aussi `Mémoire/Journal/<jour>.md` si demandé ; l'historique Git conserve les versions passées, ce que l'interface signale), `GET/PATCH /api/activity/settings`.
- **Partage** : `Mémoire/` est exclu de `POST /api/brain/send` et des partages `scope="studio"`, sauf partage explicite du dossier `Mémoire/` lui-même.
- **Interface** : vue « Mémoire » dans le Cerveau (frise par jour filtrable par source et par date, recherche, suppression d'une trace ou d'une journée, thèmes `proposed` à valider), réglages dans Paramètres.

#### MODIFIED
- **Stockage** : « Aucune table `brain_*` dans PostgreSQL » reste vrai ; la nouvelle table `activity_events` (PostgreSQL) **n'est pas** une table du Cerveau : c'est la source brute, et le vault reste la source de vérité des notes.
- **Index SQLite** : ajout des tables dérivées `brain_themes` et `brain_theme_aliases`, intégralement reconstructibles.

#### Critères d'acceptation ajoutés
- [ ] `reindex` sur un vault contenant `Thèmes/Souls-like.md` (`parent: jeux-video`) et une note `tags: [souls-like]` → `GET /themes/jeux-video` renvoie la note.
- [ ] Un pivot dont le parent est un sous-thème (3ᵉ niveau) ou lui-même est indexé sans parent, avec `parent_invalid=true`.
- [ ] Capture d'une note « Elden Ring » (mode démo, classeur simulé) → `tags` contient `jeux-video` (existant, appliqué) et `souls-like` (nouveau, pivot `proposed` créé, même commit).
- [ ] `reject` d'un thème retire le tag des notes où il est listé dans `auto_tags` et conserve les notes où il a été ajouté à la main.
- [ ] `rename`/`merge` ignorent une note modifiée entre-temps (`skipped[]`) et produisent un seul commit.
- [ ] Un thème `rejected` (ou son alias) n'est plus jamais proposé par le classeur.
- [ ] Hors-ligne : le classeur n'appelle aucun service externe et ne crée aucun thème nouveau.
- [ ] `record_activity` deux fois sur le même symbole le même jour → une ligne avec `occurrences = 2`.
- [ ] `record_activity` ne crée rien si la mémoire est désactivée, si la source est exclue ou si la conversation est privée ; une erreur de base de données n'interrompt pas l'endpoint appelant.
- [ ] Accès à une trace d'un autre utilisateur → `404`.
- [ ] Distillation relancée pour un jour déjà distillé → aucune nouvelle écriture ; section modifiée à la main → Patch créé, fichier intact.
- [ ] `POST /api/brain/send` d'un dossier racine n'emporte pas `Mémoire/`.

### `specs/02-chat-messages-context.md`

#### ADDED
- **Bloc « Déjà vu ou trouvé »** : à chaque message d'une conversation non privée, si la mémoire d'activité est active, une recherche **locale** (journal via `activity_journal.search` + notes `Mémoire/` via FTS5/TF-IDF, **sans embedding externe**) est fusionnée par RRF. Les éléments dont le score normalisé est ≥ `memory_injection_min_score` (0,35 par défaut) sont injectés, 5 au maximum et 1 500 tokens au maximum, avec leur date et leur lien. Les traces de la conversation courante sont exclues. Le bloc est placé après les `memories`, pour préserver le cache KV du préfixe stable.
- **Outil `memory_recall`** (orchestrateur d'outils du tchat) : entrée `{query ≤ 300, from?, to?, source?, limit ≤ 20}` ; sortie : traces et extraits de `Mémoire/` avec liens. Lecture seule, filtré par `ctx.user_id`.
- **Outil `studio_notes create_note`** : la réponse inclut `themes` (cf. specs/06) et l'agent les annonce à l'utilisateur.
- **Conversation privée** : `conversations.is_private` (bascule dans l'interface) → aucune trace, aucun résumé d'inactivité, pas de bloc « Déjà vu ou trouvé ». `PATCH /api/conversations/{id}` accepte `is_private`.

#### MODIFIED
- **Mémoire automatique** : `process_memory_turn` est inchangé ; la distillation n'écrit jamais dans `memories` (rôles séparés : identité/préférences vs activité vs savoir).

#### Critères d'acceptation ajoutés
- [ ] Message sans rapport avec l'historique → aucun bloc injecté ; message sur un symbole consulté la veille → bloc avec date et lien.
- [ ] Le bloc ne dépasse jamais 1 500 tokens ni 5 éléments.
- [ ] Conversation privée → zéro ligne dans `activity_events` après un échange, et pas de bloc.
- [ ] `memory_recall` ne renvoie jamais de trace d'un autre utilisateur.

### `specs/00-architecture.md`

#### ADDED
- **Ordonnanceur mono-processus de la mémoire** : une tâche asyncio démarrée et arrêtée proprement dans `lifespan` (annulation sur `prepare-shutdown`/`SIGTERM`), avec des passes bornées (nombre d'utilisateurs ou de conversations par passe, timeouts LLM explicites). Elle ne suppose jamais plusieurs workers.

## 4. Découpage & Suivi des Tranches

### Socle
- [x] **T0 — Specs & ADR** (validé par l'utilisateur le 2026-12-31) : deltas `ADDED/MODIFIED` dans ce fichier pour `specs/06` (thèmes, mémoire, vue) et `specs/02` (injection, `memory_recall`, conversation privée) ; `docs/adr/0019-memoire-activite-et-taxonomie-themes.md` ; termes `Thème`, `Note pivot`, `Trace d'activité`, `Distillation` dans `GLOSSARY.md`. Pause pour relecture.
  `One-Way` · `Static` · `~250 lignes / 4 fichiers` · Seams : N/A

### Partie A — Thèmes du Cerveau (prérequis de B6)
- [x] **A1 — Modèle & index des thèmes** : parsing du frontmatter `themes`/`parent`/`aliases`/`status` (`brain_vault.py`), tables dérivées `brain_themes` et `brain_note_themes` dans l'index SQLite (reconstruites par `reindex`), résolution des descendants. Tests : reindex, isolation `user_id`, cycles de parenté refusés.
  `One-Way` (format du vault) · `Runtime` · `~350 lignes / 4 fichiers` · Seams : à vérifier (`brain_index`)
- [x] **A2 — Classeur de thèmes** (Sprout `brain_theme_classifier.py`) : `propose_themes(text, existing_themes) -> [ThemeProposal]` (réutilisation, normalisation, alias, parent), LLM léger avec sortie JSON bornée, heuristique hors-ligne. Tests déterministes (mode démo).
  `Two-Way` · `Runtime` · `~300 lignes / 2 fichiers` · Seams : N/A (nouveau module)
- [ ] **A3a — Branchement sur la capture et le tchat** : `analyze_express_capture`, `save_triaged_capture`, `brain_jobs` et l'outil `studio_notes create_note` renvoient et appliquent `proposed_themes` ; l'agent les annonce dans sa réponse.
  `Two-Way` · `Runtime` · `~200 lignes / 4 fichiers` · Seams : à vérifier (`brain_triage`, `chat_studio_tools`)
- [ ] **A3b — Branchement sur les exports** : Arène (`export_debate_to_brain`), `doc_reader_brain`, `flashback/bridges_service`, `writing_store`, vidéos sauvegardées.
  `Two-Way` · `Runtime` · `~200 lignes / 5 fichiers` · Seams : à vérifier
- [ ] **A4 — API des thèmes** : `GET /api/brain/themes` (arbre), `GET /themes/{id}` (notes incluant les descendants), `POST /themes/{id}/validate|reject|merge|rename` (renommage et fusion réécrivent le frontmatter des notes concernées en un commit Git), `PATCH /notes/{id}/themes`. Partage : respecter `owner_id` et les droits existants.
  `One-Way` (contrat API) · `Runtime` · `~350 lignes / 3 fichiers` · Seams : à vérifier (`routers/brain.py`)
- [ ] **A5a — Interface : puces de thèmes** : thèmes proposés et validés dans l'éditeur et dans la modale de capture (accepter, refuser, ajouter).
  `Two-Way` · `Runtime` · `~300 lignes / 4 fichiers` · Seams : N/A
- [ ] **A5b — Interface : arbre des thèmes et page pivot** : arbre dans la barre latérale, page pivot avec le bloc `query` des descendants, arêtes thème dans `brain-graph-view`.
  `Two-Way` · `Runtime` · `~400 lignes / 5 fichiers` · Seams : N/A
- [ ] **A6 — Rattrapage du vault existant** : job `brain_jobs` qui propose des thèmes pour les notes non classées (propositions à valider), sans réécrire une note modifiée entre-temps (`sha256`).
  `Two-Way` · `Runtime` · `~200 lignes / 3 fichiers` · Seams : à vérifier (`brain_jobs`)

### Partie B — Mémoire d'activité
- [ ] **B1 — Journal d'activité** : migration Alembic `0070_add_activity_events` (contrainte unique d'upsert journalier, index `user_id, created_at`), module `activity_journal.py` (`record_activity`, purge à 12 mois), réglages utilisateur (interrupteur global, choix par composant). Tests PostgreSQL et SQLite.
  `One-Way` (schéma BDD) · `Runtime` · `~350 lignes / 5 fichiers` · Seams : N/A
- [ ] **B2 — Traces Deep Search/Learn + Finance** (rapports, symboles consultés regroupés, dossiers, watchlists, screeners, backtests).
  `Two-Way` · `Runtime` · `~200 lignes / 6 fichiers` · Seams : à vérifier
- [ ] **B3 — Traces Lecteur de docs/Fiches de lecture + Vidéos**.
  `Two-Way` · `Runtime` · `~150 lignes / 5 fichiers` · Seams : à vérifier
- [ ] **B4 — Résumé des conversations inactives** (≥ 30 min, modèle léger, conversation privée exclue).
  `Two-Way` · `Runtime` · `~250 lignes / 4 fichiers` · Seams : à vérifier (`routers/messages.py`)
- [ ] **B5 — Résumé hebdomadaire Cours/Langues/Code** (maîtrise et lacunes, sans copier les données de révision).
  `Two-Way` · `Runtime` · `~250 lignes / 4 fichiers` · Seams : à vérifier
- [ ] **B6 — Distillation quotidienne** : `Mémoire/Journal/AAAA-MM-JJ.md` (liens vers les objets d'origine), classement par thèmes via A2, proposition de thèmes selon le seuil D11, garde `sha256`, rattrapage hors-ligne.
  `Two-Way` · `Runtime` · `~400 lignes / 4 fichiers` · Seams : N/A · **Dépend de A1, A2, B1**
- [ ] **B7 — Usage par le tchat** : bloc « Déjà vu ou trouvé » avec seuil et budget de tokens, outil `memory_recall`.
  `Two-Way` · `Runtime` · `~300 lignes / 4 fichiers` · Seams : à vérifier (`context.py`, `chat_studio_tools`)
- [ ] **B8 — Interface Mémoire & réglages** : vue « Mémoire » (frise filtrable, suppression, thèmes à valider), réglages dans Paramètres, bascule « conversation privée », exclusion de `Mémoire/` des partages.
  `Two-Way` · `Runtime` · `~450 lignes / 6 fichiers` · Seams : N/A

**Ordre conseillé** : T0 → A1 → A2 → A3a → A4 → A5a → (A3b, A5b, A6) → B1 → B2/B3 → B6 → B7 → B4/B5 → B8.

## 5. Journal de Preuves
- **T0 (rédigé, 2026-12-31)** : deltas §3 bis (`specs/06`, `specs/02`, `specs/00`), `docs/adr/0019-memoire-activite-et-taxonomie-themes.md` (statut *Proposé*), `GLOSSARY.md` §14 sexies-bis/ter. Constat d'exploration : la vue « Thèmes » existante regroupe déjà les notes par `tags` (`frontend/components/brain-studio.tsx`, `themeGroups`), d'où la révision de D14/D15 ; `Journal/` est déjà utilisé par `GET /api/brain/daily` (D27). Aucun code ni test modifié.
- **A1 (2026-12-31)** : nouveau module Sprout [brain_themes.py](file:///home/chabert/Projets/tchataiperso/backend/app/brain_themes.py) (DDL `brain_themes`/`brain_theme_aliases`, `refresh_user_themes` recalculé à chaque mutation d'index, `list_themes`, `get_theme_tree`, `list_theme_notes`, `get_theme_alias_map`) ; câblage minimal dans `brain_index.py` (DDL ajouté à `_SCHEMA_SQL`, appel de `refresh_user_themes` dans `upsert_indexed_note`, `delete_indexed_note` et `sync_user_vault`). Règles : slug = même normalisation que les tags, pivot détecté par `json_extract(frontmatter_json,'$.type')='theme'`, doublon → premier `rel_path`, parent invalide (auto-parent, inconnu, sous-thème, rejeté) → racine + `parent_invalid`, alias = slug existant ignorés, alias des thèmes rejetés exclus de la table de correspondance, notes pivots exclues des membres. Tests : `.venv/bin/python -m pytest tests/test_brain_themes.py` → **10 passed** ; `pytest tests/test_brain_*.py tests/test_offline_studios_and_brain.py tests/test_flashback_t4_bridges.py` → **42 passed** ; 25 fichiers de tests voisins qui touchent au Cerveau (Arène, Lecteur de docs, partage, Flashback, audits, arrêt) → **120 passed**.
- **A2 (2026-12-31)** : nouveau module Sprout [brain_theme_classifier.py](file:///home/chabert/Projets/tchataiperso/backend/app/brain_theme_classifier.py) (`ThemeProposal`, `propose_themes`, `propose_themes_local`, `load_existing_themes`) + exposition des alias des pivots `rejected` dans `list_themes` ([brain_themes.py](file:///home/chabert/Projets/tchataiperso/backend/app/brain_themes.py), tout en gardant `brain_theme_aliases` / `get_theme_alias_map` exclusifs aux thèmes actifs). Règles : troncature du corps à 6 000 caractères, 1 à 3 propositions max, réutilisation prioritaire des thèmes `validated` (slug/libellé/alias), blocage absolu des thèmes `rejected` et de leurs alias, hiérarchie bornée à 2 niveaux (parent limité aux racines existantes), filtrage via `sanitize_suggested_tags`, timeout 20 s via `call_brain_fast_llm`, repli déterministe local sans thème nouveau hors-ligne/démo/échec. Vérification : `.venv/bin/ruff check app/brain_theme_classifier.py app/brain_themes.py tests/test_brain_theme_classifier.py tests/test_brain_themes.py` → `All checks passed!` ; `.venv/bin/python -m pytest tests/test_brain_theme_classifier.py tests/test_brain_themes.py tests/test_brain_tags_regression.py tests/test_offline_studios_and_brain.py -q` → **24 passed** (8 nouveaux tests A2).

## 6. Prochaine Tranche
**A3a — Branchement sur la capture et le tchat** (`analyze_express_capture`, `save_triaged_capture`, `brain_jobs`, outil `studio_notes create_note` : application des thèmes validés, création des pivots `proposed` en un commit Git, annonce des thèmes dans la réponse de l'agent).
