# Plan — Studio Cours · Schémas Vectoriels Scientifiques dans les Flashcards & Quiz

- **Créé le** : 2026-12-16
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
1. Permettre aux **Flashcards FSRS** (`FlashcardDeck3D`) et aux **Quiz / Questions ratées** (`WorkshopsPanel`) du Studio Cours d'intégrer et de rendre les **13 moteurs de schémas vectoriels scientifiques** (`clair-plot`, `clair-variation`, `clair-interval`, `clair-geometry`, `clair-geo3d`, `clair-circuit`, `clair-graph`, `clair-mechanics`, `clair-optics`, `clair-stats`, `clair-lewis`, `clair-molecule`, `mermaid`, `clair-svg`).
2. Garantir que **les propositions d'exercices (Gemini 4 Neon), la génération d'exercices (texte, photo ou suggestion) et la correction** ne s'arrêtent jamais et ne perdent pas leur résultat lorsqu'on change d'onglet.
3. **Sauvegarder automatiquement** la liste de propositions d'exercices générée pour un thème en base de données (pour ne plus la regénérer à chaque visite ou redémarrage) et permettre d'**ajouter manuellement** ses propres idées d'exercices (titre + description) ou d'en retirer, tout en conservant les idées manuelles lors d'une actualisation Neon.

### Critères de succès mesurables
- Côté **génération backend** (`workshops_engine.py` + `pedagogical_prompts.py`), lorsque le thème relève du domaine `STEM` (hors cours de langue), les prompts de génération de flashcards et de quiz exposent les moteurs vectoriels disponibles (`SCIENTIFIC_DIAGRAMS_COMPACT_PROMPT`, sans `clair-exercise`) et encouragent l'inclusion de 1 à 2 cartes/questions visuelles pertinentes par lot de 5 (courbes à lire, tableaux de variations/signes, intervalles sur $\mathbb{R}$, circuits, forces, optique, molécules…).
- Côté **rendu frontend** (`FlashcardDeck3D.tsx`, `WorkshopsPanel.tsx`, `RichMarkdownMath.tsx`), tout champ contenant un bloc clôturé ```` ```clair-* ```` / ```` ```mermaid ```` est rendu par `RichMarkdownMath` (`compact`) via `ChatDiagramBlock`, tandis que les cartes/questions purement textuelles conservent le rendu léger `MathText` sans décalage visuel.
- Sur une flashcard 3D, interagir avec un schéma (zoom, réticule, rotation 3D, export) ne retourne pas accidentellement la carte (`stopPropagation`).
- Zéro régression sur les tests backend (`test_flashback_*`) et frontend (`tsc`, `eslint`, `node --test`).

## 2. Deltas de Spécification (`specs/07-learning-studios.md`)

### ADDED
- **Schémas vectoriels scientifiques dans Flashcards & Quiz** :
  - `build_flashcards_generation_prompt` et `build_quiz_generation_prompt` (`pedagogical_prompts.py`) acceptent `include_scientific_diagrams: bool = False`, activé automatiquement par `workshops_engine.py` lorsque `domain == SubjectDomainHint.STEM` (et hors cours de langue).
  - Les champs `front_markdown` / `back_markdown` (Flashcards 3D), `stem` / `choices` / `explanation` (Quiz) et `question_stem` / `explanation_markdown` (Carnet d'erreurs) supportent le rendu vectoriel interactif des 13 moteurs scientifiques via un composant canonique `SmartMathContent` (délègue à `RichMarkdownMath compact` dès qu'un bloc ```` ``` ```` est détecté, sinon `MathText`).
  - Dans `FlashcardDeck3D`, le conteneur du bloc visuel isole les clics (`stopPropagation`) pour préserver l'interactivité du schéma sans déclencher le retournement 3D de la carte.
- **Persistance inter-onglets des générations STEM (`backgroundJobsStore`)** :
  - Les opérations longues de `StemExerciseLab` (chargement des propositions Neon `stem:suggestions:${themeId}:${discipline}:${level}`, génération d'exercice texte/photo/suggestion `stem:generate:${themeId}` et correction `stem:submit:${themeId}`) sont exécutées via le mécanisme canonique `backgroundJobsStore.runTask(...)` et observées via `useBackgroundTask(...)`.
  - Changer d'onglet pendant une génération ou un chargement de propositions ne l'annule jamais : la tâche continue en arrière-plan (avec indicateur actif dans la barre du Studio), son état `running` / `success` / `error` et ses données (`suggestions`, dernier exercice généré/corrigé) sont automatiquement restaurés au retour sur l'onglet, et purgés proprement par `backgroundJobsStore.resetForUserSwitch()` lors d'un changement d'utilisateur.
- **Sauvegarde automatique en base & ajout manuel de propositions d'exercices (`0054`)** :
  - Colonne JSON nullable `fb_themes.stem_suggestions_json` (migration Alembic réversible `0054_add_fb_theme_stem_suggestions.py` + garde `db_bootstrap.py`), stockant la liste sauvée du thème (`model_id`, `discipline`, `level`, `updated_at`, `suggestions[]` avec flag `is_custom: bool`).
  - `POST /api/flashback/stem/themes/{theme_id}/suggestions` sauvegarde automatiquement la liste générée en base. Tant que `force_refresh=false` et qu'une liste sauvée existe pour ce thème, elle est servie immédiatement depuis la base (0 appel LLM). Lorsque `force_refresh=true`, Gemini 4 Neon régénère les propositions automatiques tout en **préservant les propositions manuelles (`is_custom=true`)**.
  - Nouvelle route `POST /api/flashback/stem/themes/{theme_id}/suggestions/custom` : ajoute une proposition manuelle (`title` optionnel déduit de la description si omis, `description`/`topic_prompt` requis, `category`, `difficulty_badge`, `discipline`, `level`, `visual_types`), marquée `is_custom=true`, immédiatement persistée dans `fb_themes.stem_suggestions_json`.
  - Nouvelle route `DELETE /api/flashback/stem/themes/{theme_id}/suggestions/{suggestion_id}` : supprime une proposition (manuelle ou auto) de la liste sauvée du thème (`404` si thème étranger ou inexistant).
  - Dans `StemSuggestionsPanel`, un formulaire compact **« + Ajouter une idée d'exo »** permet de saisir une description (et un titre optionnel) qui s'ajoute instantanément à la grille (badgée *« Perso »*) et peut être lancée en 1 clic ou supprimée.

### MODIFIED
- **`FlashcardDeck3D` & `WorkshopsPanel`** : remplacent les appels directs à `MathText` par `SmartMathContent` sur les énoncés, réponses et explications afin de rendre les courbes et schémas vectoriels en plus du LaTeX.

### REMOVED
- Aucune suppression (strictement additif ; zéro migration DB).

## 3. Décisions Validées (One-Way Doors)
- **Schéma DB (One-Way Door réversible)** : ajout d'une colonne JSON nullable `fb_themes.stem_suggestions_json` (migration Alembic `0054_add_fb_theme_stem_suggestions.py` avec `downgrade()`). Les blocs ```` ```clair-* ```` dans Flashcards & Quiz n'exigent aucune migration (stockés dans les champs Markdown existants).
- **Activation ciblée STEM** : les directives de schémas scientifiques ne sont injectées que pour les thèmes `STEM` (afin de ne pas polluer les cours littéraires, d'histoire ou de langues).

## 4. Découpage & Suivi des Tranches
- [x] **T1 — Backend Prompts (`pedagogical_prompts.py` + `workshops_engine.py`) + Tests**
  `[Two-Way] · [Runtime] · [~65 lines / 3 files] · [Seams checked: Yes]`
- [x] **T2 — Frontend `SmartMathContent` (`RichMarkdownMath.tsx`, `FlashcardDeck3D.tsx`, `QuizStepViewer.tsx`, `WorkshopsPanel.tsx`) + Tests**
  `[Two-Way] · [Runtime] · [~80 lines / 4 files] · [Seams checked: Yes]`
- [x] **T3 — Persistance inter-onglets STEM via `backgroundJobsStore` (`StemExerciseLab.tsx`) + Tests**
  `[Two-Way] · [Runtime] · [~90 lines / 2 files] · [Seams checked: Yes]`
- [x] **T4 — Sauvegarde auto en base (`0054`) + Ajout manuel / Suppression de propositions STEM**
  `[One-Way] · [Runtime] · [~220 lines / 6 files] · [Seams checked: Yes]`

## 5. Journal de Preuves
- **Backend** : `0054_add_fb_theme_stem_suggestions.py`, `models.py`, `stem_exercise_modes.py`, `stem_router.py`, `pedagogical_prompts.py`, `workshops_engine.py`, `test_flashback_stem_exercises.py` — `.venv/bin/python -m pytest tests/test_flashback_stem_exercises.py` : `6 passed`.
- **Frontend** : `RichMarkdownMath.tsx`, `FlashcardDeck3D.tsx`, `QuizStepViewer.tsx`, `WorkshopsPanel.tsx`, `StemExerciseLab.tsx`, `StemSuggestionsPanel.tsx`, `StemExerciseLab.module.css`, `stemExercisesApi.ts`, `flashback-studio.test.mjs` — `19/19 pass` Node tests, `npx eslint --max-warnings 0 ...` (`0` erreur/warning), `npm run typecheck` (`0` erreur).

## 6. Prochaine Tranche
Aucune — plan **TERMINÉ** et deltas fusionnés dans `specs/07-learning-studios.md`.
