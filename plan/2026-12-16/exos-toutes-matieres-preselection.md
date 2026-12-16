# Plan — Studio Cours · Exercices Toutes Matières (SVT, Techno, Hist-Géo, Langues) & Pré-sélection Auto

- **Créé le** : 2026-12-16
- **Statut** : TERMINÉ *(T1 & T2 livrées, vérifiées et fusionnées dans `specs/07-learning-studios.md`)*

## 1. Demande & Objectif Vérifiable
Étendre l'onglet **Exercices** du Studio Cours (`StemExerciseLab` / `/api/flashback/stem/*`) au-delà de Maths & Physique :
1. **Pré-sélection automatique de la matière** à l'ouverture de l'onglet en fonction de la matière et du thème du cours actif (`activeSubject.name`, `activeTheme.course_mode`, `activeTheme.title`).
2. **Ajout des disciplines manquantes** : **SVT**, **Technologie**, **Histoire-Géo** et **Langues** (en plus de **Mathématiques** et **Physique-Chimie**, tout en conservant le raccourci vers l'atelier **Commentaire & Rédaction**).

### Critères de succès mesurables
- Les 6 disciplines (`math`, `physics`, `svt`, `technology`, `history_geo`, `languages`) sont supportées de bout en bout (génération texte, photo d'exo, propositions auto Neon sauvegardées, ajout perso, correction `/20`, indices `1→2→3`, pont FSRS).
- Ouvrir l'onglet **Exercices** sur un cours de Maths pré-sélectionne *Mathématiques*, sur un cours de Physique-Chimie pré-sélectionne *Physique-Chimie*, sur *SVT* → *SVT*, sur *Technologie / NSI / SI* → *Technologie*, sur *Histoire-Géo / HGGSP / EMC* → *Histoire-Géo*, et sur un cours de langue (`course_mode="language"` ou *Anglais / Espagnol / Allemand / ...*) → *Langues*.
- Zéro migration DB (`fb_stem_exercise_sessions.discipline` est déjà `VARCHAR(32)`).
- Les visuels scientifiques deviennent optionnels (0 visuel autorisé par défaut pour *Langues* et décochable pour *Histoire-Géo* / *SVT* / *Techno*).
- Zéro régression sur les tests backend (`pytest`) et frontend (`node --test`, `tsc`, `eslint`).

## 2. Deltas de Spécification (`specs/07-learning-studios.md`)

### ADDED
- **6 disciplines canoniques dans l'atelier Exercices (`/api/flashback/stem/*` & `StemExerciseLab`)** :
  - `math` (*Mathématiques*), `physics` (*Physique-Chimie*), `svt` (*SVT*), `technology` (*Technologie*), `history_geo` (*Histoire-Géo*), `languages` (*Langues*).
  - Consignes pédagogiques dédiées par discipline dans `stem_exercises_engine.py` et `stem_exercise_modes.py` (génération texte, reproduction photo d'exo, propositions auto Neon et correction `/20`).
- **Pré-sélection automatique par matière (`inferDisciplineFromSubject`)** :
  - `StudioShell` transmet `subjectName`, `courseMode` et `targetLanguage` à `WorkshopsPanel` → `StemExerciseLab`.
  - L'onglet *Exercices* initialise automatiquement `discipline` (et les supports visuels recommandés) selon la matière du cours ouvert, tout en laissant l'utilisateur basculer manuellement sur une autre discipline si besoin.

### MODIFIED
- **Onglet `WorkshopsPanel`** : renommé *« Exercices »* (au lieu de *« Exos Maths & Physique »*) pour refléter l'ouverture toutes matières.
- **Supports visuels (`StemExerciseLab`)** : autorise 0 visuel sélectionné (par défaut `[]` pour *Langues*, `["stats", "graph"]` pour *Histoire-Géo*, `["plot", "stats"]` pour *SVT*, `["circuit", "graph"]` pour *Technologie*, `["mechanics", "circuit"]` pour *Physique-Chimie*, `["plot", "variation"]` pour *Mathématiques*).

### REMOVED
- Restriction `Literal["math", "physics"]` sur `StemGenerateRequest`, `StemSuggestionsRequest`, `StemCustomSuggestionRequest` et `/generate-from-image`.

## 3. Décisions Validées (One-Way Doors)
- **Zéro migration DB** : `fb_stem_exercise_sessions.discipline` (`String(32)`) et `fb_themes.stem_suggestions_json` acceptent nativement les 6 codes de discipline sans modification de schéma.

## 4. Découpage & Suivi des Tranches
- [x] **T1 — Backend 6 Disciplines (`stem_router.py`, `stem_exercises_engine.py`, `stem_exercise_modes.py`) + Tests**
  `[Two-Way] · [Runtime] · [~120 lines / 4 files] · [Seams checked: Yes]`
  - Étendre `VALID_DISCIPLINES` et `Literal[...]` aux 6 disciplines.
  - Ajouter le dictionnaire canonique `DISCIPLINE_META` (libellé, profil prof agrégé, visuels par défaut, exemples de catégories pour les propositions auto Neon).
  - Permettre `visual_types = []` sur les disciplines textuelles (`languages`, `history_geo`).
  - Tests pytest dédiés sur les nouvelles disciplines (`svt`, `technology`, `history_geo`, `languages`).
- [x] **T2 — Frontend Pré-sélection Matière & 6 Pastilles (`StudioShell`, `WorkshopsPanel`, `StemExerciseLab`, `stemExercisesApi`) + Tests + Rebuild Docker**
  `[Two-Way] · [Runtime] · [~130 lines / 5 files] · [Seams checked: Yes]`
  - Propager `subjectName`, `courseMode`, `targetLanguage` depuis `StudioShell` → `WorkshopsPanel` → `StemExerciseLab`.
  - Ajouter `inferDisciplineFromSubject` + 6 pastilles matières + gestion visuels par défaut / décochables + renommage onglet *« Exercices »*.
  - Tests Node (`flashback-studio.test.mjs`), `eslint --max-warnings 0`, `npm run typecheck`, fusion `specs/07-learning-studios.md` + `HANDOFF.md`, et rebuild Docker.

## 5. Journal de Preuves
- Backend : `cd backend && .venv/bin/python -m pytest tests/test_flashback_stem_exercises.py tests/test_flashback_foundation.py` → `15 passed` (dont génération + suggestions Neon pour `svt`, `technology`, `history_geo`, `languages` avec `visual_types=[]`).
- Frontend : `node --test tests/flashback-studio.test.mjs tests/flashback-latex.test.mjs tests/scientific-diagrams-engines.test.mjs` → `20/20 pass` ; `eslint --max-warnings 0` (5 fichiers touchés) → 0 erreur/0 warning ; `npm run typecheck` (`tsc --noEmit`) → 0 erreur.

## 6. Prochaine Tranche
Aucune — plan clos.
