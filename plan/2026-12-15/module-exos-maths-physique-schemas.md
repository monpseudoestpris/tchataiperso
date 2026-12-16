# Plan — Module Exercices Maths & Physique + Schémas Scientifiques Étendus (Cours & Tchat)

- **Créé le** : 2026-12-15
- **Statut** : TERMINÉ *(livré et vérifié le 2026-12-15)*

---

## 1. Demande & Objectif Vérifiable

Ajouter dans **monClair** un module complet **Maths & Physique** capable de générer, afficher et corriger des exercices structurés s'appuyant sur **7 familles de supports visuels vectoriels interactifs (0 dépendance lourde)** :
1. **Courbes** (`clair-plot` — existant, enrichi au besoin : unités d'axes physiques, courbes paramétriques/nuages)
2. **Tableaux de variations & de signes** (`clair-variation` — nouveau)
3. **Géométrie 2D euclidienne** (`clair-geometry` — existant)
4. **Géométrie 3D interactive** (`clair-geo3d` — nouveau, rotation souris/tactile + arêtes cachées)
5. **Circuits électriques** (`clair-circuit` — existant)
6. **Graphes & arbres pondérés** (`clair-graph` — nouveau : graphes orientés/non orientés, probabilités, Markov)
7. **Mécanique & bilan des forces** (`clair-mechanics` — nouveau : plan incliné, poulie, ressort, pendule, projectile, vecteurs forces & projections)

Le module doit fonctionner à la fois :
- **Dans le Studio Cours (`Flashback`)** : onglet dédié **« Exos Maths & Physique »** dans `WorkshopsPanel`, ancré sur le thème/cours actif (ou en mode libre), avec génération progressive, échelle d'indices graduels (3 niveaux), vérification numérique déterministe Python + correction explicative `/20`, et pont 1-clic vers **Flashcards FSRS** & **Carnet d'erreurs**.
- **Dans le Tchat principal (et surfaces Markdown)** : les 4 nouveaux schémas fonctionnent nativement dans toutes les réponses IA, et une commande `/exo` (ou demande naturelle) génère un bloc interactif inline ```` ```clair-exercise ```` (saisie, indices 1→2→3, vérification locale/IA, bouton « Enregistrer dans Studio Cours »).

### Critères de succès mesurables
- Les 4 nouveaux moteurs (`clair-variation`, `clair-geo3d`, `clair-graph`, `clair-mechanics`) rendent du SVG déterministe, sans `eval`/`new Function`, avec export `.svg`/`.png`, dans le Tchat et dans le Studio Cours (`RichMarkdownMath`).
- Les exercices générés respectent les principes pédagogiques clés : énoncé **100 % autosuffisant** (données, unités, schéma), **jamais de solution révélée avant tentative**, **échelle d'indices graduels** (1. Notion → 2. Méthode → 3. Début de calcul), **feedback diagnostique** (pourquoi c'est juste/faux, erreur typique) et pont FSRS.
- Isolation stricte `user_id` (`404` sur accès croisé), migration Alembic `0053` réversible, zéro appel payant en `DEMO_MODE=true`.

---

## 2. Décisions à Valider (One-Way Doors)

Avant de lancer `T1a`, valider les 3 choix structurants suivants :
1. **Persistance DB (`0053_add_stem_exercises.py`)** : créer une table dédiée `fb_stem_exercise_sessions` (cloisonnée `user_id`, `theme_id` nullable pour fonctionner aussi bien dans un Thème du Studio Cours que depuis le Tchat en mode libre), sur le modèle exact de `fb_commentary_sessions` et `fb_recitation_sessions`.
2. **Nouveaux langages de blocs Markdown inline (`diagram-registry.ts`)** : ajouter `clair-variation`, `clair-geo3d`, `clair-graph`, `clair-mechanics` (4 nouveaux moteurs vectoriels 0-dépendance dans `ChatDiagramBlock`) + `clair-exercise` (bloc exercice interactif inline), tous exclus de `extractCanvasFiles` (hors `path="..."`).
3. **Correction & vérification** : combinée — vérification numérique déterministe côté Python (parser AST sûr + tolérance relative/unités) pour les questions numériques/QCM + correction IA socratique/explicative pour les questions ouvertes/démonstrations, avec enregistrement optionnel des erreurs dans `fb_failed_questions` et conversion 1-clic en Flashcard FSRS.

---

## 3. Deltas de Spécification

### `specs/07-learning-studios.md`

#### ADDED
- **[Table `fb_stem_exercise_sessions` — Migration `0053_add_stem_exercises.py`]** : stocke les sessions d'exercices Maths & Physique par utilisateur (`user_id` FK `users.id ON DELETE CASCADE`, `theme_id` FK nullable vers `fb_themes.id ON DELETE SET NULL`, `discipline` `'math' | 'physics'`, `level` `'college' | 'seconde' | 'premiere' | 'terminale' | 'superieur'`, `exercise_format` `'guided_steps' | 'bac_problem' | 'application' | 'challenge'`, `visual_types_json`, `title`, `statement_markdown`, `questions_json`, `student_answers_json`, `revealed_hints_json`, `grading_json`, `score_20`, `status` `'in_progress' | 'graded'`, `source_origin` `'studio' | 'chat'`). Tout accès croisé retourne `404`.
- **[API `/api/flashback/stem/*`]** :
  - `POST /api/flashback/stem/themes/{theme_id}/generate` et `POST /api/flashback/stem/generate` (mode libre sans thème) : génère un exercice autosuffisant avec les schémas `clair-*` demandés et un mode démo déterministe.
  - `GET /api/flashback/stem/sessions` (filtrable par `theme_id` ou `discipline`), `GET /api/flashback/stem/sessions/{id}`, `DELETE /api/flashback/stem/sessions/{id}`.
  - `POST /api/flashback/stem/sessions/{id}/hint` : débloque le palier d'indice suivant (`1 → 2 → 3`) pour une question donnée et le persiste.
  - `POST /api/flashback/stem/sessions/{id}/submit` : corrige les réponses (vérification numérique AST sûre sans `eval` + correction IA explicative), calcule la note `/20`, enregistre les erreurs dans `fb_failed_questions` si lié à un thème, et renvoie le corrigé détaillé.
  - `POST /api/flashback/stem/sessions/{id}/flashcards` : convertit les points faibles / erreurs de l'exercice en flashcards FSRS autonomes dans le thème cible.
  - `POST /api/flashback/stem/grade-inline` et `POST /api/flashback/stem/save-from-chat` : corrige une réponse depuis un bloc `clair-exercise` du Tchat et permet de sauvegarder l'exercice dans le Studio Cours en 1 clic.
- **[Atelier Studio Cours `StemExerciseLab`]** : onglet « Exos Maths & Physique » dans `WorkshopsPanel` permettant de choisir discipline, niveau, format et types de schémas souhaités, de résoudre question par question avec échelle d'indices 1→2→3 avant solution, et de consulter l'historique des exercices du thème.
- **[4 nouveaux moteurs vectoriels dans `RichMarkdownMath`]** : `clair-variation`, `clair-geo3d`, `clair-graph`, `clair-mechanics` (portant `ChatDiagramBlock` à 11 moteurs vectoriels).

#### MODIFIED
- **[`RichMarkdownMath` & `personas_chat.py`]** : prise en charge étendue de 7 à **11 moteurs de schémas scientifiques** (`clair-variation`, `clair-geo3d`, `clair-graph`, `clair-mechanics` ajoutés) + rendu du bloc interactif `clair-exercise`.

#### REMOVED
- Aucune suppression.

---

### `specs/02-chat-messages-context.md`

#### ADDED
- **[4 nouveaux moteurs de schémas inline dans `ChatDiagramBlock`]** :
  - ```` ```clair-variation ```` : tableaux de signes et de variations (lignes `sign` / `variation`, valeurs de $x$, double-barres de valeurs interdites `||`, flèches diagonales ↗/↘, limites et extremums en KaTeX).
  - ```` ```clair-geo3d ```` : géométrie 3D interactive en SVG pur avec rotation souris/tactile, projection cavalière/perspective, arêtes visibles pleines vs cachées pointillées, solides usuels, repère 3D et sections planes.
  - ```` ```clair-graph ```` : graphes orientés/non orientés pondérés, arbres de probabilités pondérés et chaînes de Markov avec layout déterministe et mise en évidence de chemins.
  - ```` ```clair-mechanics ```` : schémas de mécanique & bilan des forces (plan incliné $\alpha$, sol horizontal, poulie, ressort, pendule, projectile, vecteurs forces colorés, projections orthogonales et repère).
- **[Bloc exercice interactif inline ```` ```clair-exercise ```` & commande `/exo`]** :
  - Commande slash `/exo` (alias `/exercice`, `/maths`, `/physique`, respectant `user.disabled_modules` sur le module `courses`) et détection naturelle permettant à l'IA d'émettre un exercice interactif directement dans le tchat.
  - Rendu par `ChatExerciseBlock` (jamais capturé par Code Canvas hors `path="..."`) : énoncé avec schémas vectoriels imbriqués, champs de réponse par question, échelle d'indices progressifs 1→2→3, vérification instantanée (QCM/numérique avec tolérance), bouton « Corriger avec l'IA » (`/api/flashback/stem/grade-inline`) et bouton « Enregistrer dans Studio Cours » (`/api/flashback/stem/save-from-chat`).

#### MODIFIED
- **[`SCIENTIFIC_DIAGRAMS_PROMPT` & `NON_CANVAS_DIAGRAM_LANGS`]** : ajout des 4 nouveaux schémas et de `clair-exercise`.

#### REMOVED
- Aucune suppression.

---

## 4. Découpage & Suivi des Tranches

- [x] **T1a — Moteurs `clair-variation` (tableaux var./signes/avancement) & `clair-graph` (graphes/arbres pondérés)**
  `[Two-Way] · [Runtime] · [~480 lines / 4 files] · [Seams checked: Yes]`
  - `frontend/lib/diagrams/variation-engine.ts` + `frontend/components/diagrams/VariationTableView.tsx` (tableaux de signes, de variations et mode tableau d'avancement chimique)
  - `frontend/lib/diagrams/graph-engine.ts` + `frontend/components/diagrams/GraphDiagramView.tsx`

- [x] **T1b — Moteur `clair-geo3d` (géométrie 3D interactive SVG + rotation)**
  `[Two-Way] · [Runtime] · [~420 lines / 2 files] · [Seams checked: Yes]`
  - `frontend/lib/diagrams/geo3d-engine.ts` + `frontend/components/diagrams/Geo3dDiagramView.tsx`

- [x] **T1c — Moteurs `clair-mechanics` (forces & niveaux d'énergie), `clair-optics` (optique géométrique) & `clair-stats` (boxplots/histogrammes/lois)**
  `[Two-Way] · [Runtime] · [~600 lines / 6 files] · [Seams checked: Yes]`
  - `frontend/lib/diagrams/mechanics-engine.ts` + `frontend/components/diagrams/MechanicsDiagramView.tsx`
  - `frontend/lib/diagrams/optics-engine.ts` + `frontend/components/diagrams/OpticsDiagramView.tsx`
  - `frontend/lib/diagrams/stats-engine.ts` + `frontend/components/diagrams/StatsDiagramView.tsx`

- [x] **T1d — Enrichissement `clair-plot` (unités, axe log Bode, cycles) + câblage universel `ChatDiagramBlock` (13 moteurs) + tests Node**
  `[One-Way] · [Runtime] · [~320 lines / 5 files] · [Seams checked: Yes]`
  - Mise à jour `diagram-registry.ts`, `ChatDiagramBlock.tsx`, `frontend/tests/scientific-diagrams-engines.test.mjs`

- [x] **T2a — Migration Alembic `0053`, modèle `StemExerciseSession` & moteur `stem_exercises_engine.py`**
  `[One-Way] · [Runtime] · [~480 lines / 4 files] · [Seams checked: Yes]`
  - `backend/migrations/versions/0053_add_stem_exercises.py`
  - `backend/app/flashback/models_learning.py` (ajout `FbStemExerciseSession` / `StemExerciseSession`)
  - `backend/app/flashback/stem_exercises_engine.py`

- [x] **T2b — Routeur `/api/flashback/stem/*` + tests pytest complets**
  `[One-Way] · [Runtime] · [~350 lines / 4 files] · [Seams checked: Yes]`
  - `backend/app/flashback/routers/stem_router.py` + montage dans `routers/__init__.py`
  - `backend/tests/test_flashback_stem_exercises.py`

- [x] **T3a — Frontend Studio Cours : `stemExercisesApi.ts` & `StemExerciseLab.tsx`**
  `[Two-Way] · [Runtime] · [~480 lines / 3 files] · [Seams checked: Yes]`
  - `frontend/lib/flashback/stemExercisesApi.ts`
  - `frontend/components/flashback/StemExerciseLab.tsx` + `StemExerciseLab.module.css`

- [x] **T3b — Intégration dans `WorkshopsPanel.tsx`**
  `[Two-Way] · [Runtime] · [~180 lines / 3 files] · [Seams checked: Yes]`
  - Ajout onglet `stem_exercises` (« Exos Maths & Physique ») dans `WorkshopsPanel.tsx`

- [x] **T4a — Intégration Tchat Backend : `scientific_diagrams_prompt.py`**
  `[Two-Way] · [Runtime] · [~220 lines / 4 files] · [Seams checked: Yes]`
  - Mise à jour `backend/app/scientific_diagrams_prompt.py` (6 nouveaux schémas + `clair-exercise`)

- [x] **T4b — Bloc interactif Tchat `ChatExerciseBlock.tsx` + câblage `ChatInteractiveBlock` + fusion `specs/`**
  `[Two-Way] · [Runtime] · [~420 lines / 5 files] · [Seams checked: Yes]`
  - `frontend/components/diagrams/ChatExerciseBlock.tsx` + `frontend/components/chat-interactive-block.tsx`
  - Fusion des deltas dans `specs/02-chat-messages-context.md` et `specs/07-learning-studios.md`

---

## 5. Journal de Preuves

*(À renseigner au fil de l'avancement des tranches.)*

---

## 6. Prochaine Tranche

**`T1a`** — dès validation par l'utilisateur du plan, des 3 One-Way Doors et des deltas de spécification ci-dessus.
