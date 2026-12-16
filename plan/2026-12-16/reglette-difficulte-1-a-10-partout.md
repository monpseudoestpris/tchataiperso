# Plan — Studio Cours · Réglette de Difficulté 1 à 10 Unifiée (Exos, Quiz, Flashcards & Chats)

- **Créé le** : 2026-12-16
- **Statut** : TERMINÉ *(T1 & T2 livrées, vérifiées et fusionnées dans `specs/07-learning-studios.md`)*

## 1. Demande & Objectif Vérifiable
Ajouter une **réglette de difficulté fine de 1 à 10** sur l'ensemble des ateliers d'entraînement et de discussion du Studio Cours :
1. **Flashcards FSRS & Quiz** (`WorkshopsPanel.tsx`) : remplace le menu 3 choix (*Facile / Moyen / Difficile*) par la réglette `1..10` qui pilote à la fois le tier interne (`1–3 → EASY`, `4–7 → MEDIUM`, `8–10 → HARD`) et une directive de calibrage fine `1/10..10/10` dans le prompt.
2. **Exos Maths & Physique** (`StemExerciseLab.tsx`) : réglette `1..10` transmise à la génération texte, photo d'exo et suggestions Neon (et utilisée pour router `1–3` / `4–7` / `8–10` + calibrer la complexité mathématique/physique).
3. **Chats du cours (4 Personas : Le Professeur, Socrate, Feynman, Le Coach)** (`ChatPersonasPanel.tsx`) : réglette `1..10` transmise à chaque message SSE pour adapter en direct la profondeur, le formalisme, le vocabulaire et l'exigence des réponses du tuteur.

### Critères de succès mesurables
- Un composant UI canonique unique `DifficultySlider10.tsx` (`<input type="range" min={1} max={10}>`, badge `tabular-nums` `N/10 · palier`) est affiché dans **Flashcards & Quiz**, **Exos Maths & Physique** et **Chats du cours (4 Personas)**.
- Tous les endpoints backend acceptent `difficulty_level: int | None = Field(default=None, ge=1, le=10)` de façon 100 % rétro-compatible (défaut `5` ; rejet `422` si `< 1` ou `> 10`), sans aucune migration DB.
- Les prompts backend (`pedagogical_prompts.py`, `stem_exercises_engine.py`, `stem_exercise_modes.py`, `personas_chat.py`) intègrent la directive exacte correspondant au cran `1..10`.
- Zéro régression sur les tests backend et frontend (`pytest`, `node --test`, `tsc`, `eslint`).

## 2. Deltas de Spécification (`specs/07-learning-studios.md`)

### ADDED
- **Échelle unifiée de difficulté `1..10` (`DifficultySlider10` + `build_difficulty_10_directive`)** :
  - Paliers canoniques : `1–2` *Découverte très guidée*, `3–4` *Bases & application directe*, `5–6` *Maîtrise du cours*, `7–8` *Approfondissement exigeant (Bac/Licence)*, `9–10` *Expert / Prépa / Concours*.
  - Mapping rétro-compatible vers `DifficultyTier` : `1..3 → EASY`, `4..7 → MEDIUM`, `8..10 → HARD`.
  - **Flashcards & Quiz** (`POST /api/flashback/workshops/themes/{id}/flashcards/batch-5` & `/quiz/batch-5`) : acceptent `difficulty_level: int | None` (`1..10`), mappent `difficulty` automatiquement et injectent la directive fine `1..10` dans le prompt.
  - **Exos Maths & Physique** (`POST /api/flashback/stem/themes/{id}/generate`, `/generate-from-image`, `/suggestions`, `/generate`) : acceptent `difficulty_level: int = 5` (`1..10`), calibre l'énoncé/questions/indices et le `DifficultyTier` du routeur.
  - **Chats du cours 4 Personas** (`POST /api/flashback/chats/{session_id}/messages`) : accepte `difficulty_level: int | None` (`1..10`, défaut `5`), transmis par `chatStreamsStore.sendMessage` et injecté dans l'instruction système du persona actif.

### MODIFIED
- **`WorkshopsPanel`**, **`StemExerciseLab`** et **`ChatPersonasPanel`** : exposent la réglette `DifficultySlider10` dans leur barre de contrôle.

### REMOVED
- Menu `<select>` 3 choix (*Facile / Moyen / Difficile*) dans `WorkshopsPanel` (remplacé par `DifficultySlider10` 1–10).

## 3. Décisions Validées (One-Way Doors)
- **Zéro migration DB** : `difficulty_level` est un paramètre de génération/conversation 100 % rétro-compatible sur les schémas Pydantic existants.

## 4. Découpage & Suivi des Tranches
- [x] **T1 — Backend Directive `1..10` & Routes Workshops / STEM / Chat + Tests**
  `[Two-Way] · [Runtime] · [~140 lines / 7 files] · [Seams checked: Yes]`
  - Helper canonique `difficulty_tier_from_level_10` + `build_difficulty_10_directive` dans `pedagogical_prompts.py`.
  - Câblage `difficulty_level` (`1..10`) sur `workshops_router.py`/`workshops_engine.py`, `stem_router.py`/`stem_exercises_engine.py`/`stem_exercise_modes.py`, `chat_router.py`/`personas_chat.py`.
  - Tests pytest dédiés (validation `1..10`, rejet `422` hors bornes, présence de la directive dans les prompts).
- [x] **T2 — Frontend `DifficultySlider10` & Intégration Workshops / STEM / Chat + Tests + Rebuild Docker**
  `[Two-Way] · [Runtime] · [~160 lines / 6 files] · [Seams checked: Yes]`
  - Composant réutilisable `frontend/components/flashback/DifficultySlider10.tsx` (+ CSS).
  - Intégration dans `WorkshopsPanel.tsx`, `StemExerciseLab.tsx`, `ChatPersonasPanel.tsx` + `chatStreamsStore.ts` + `stemExercisesApi.ts`.
  - Vérifications (`pytest`, `node --test`, `tsc`, `eslint --max-warnings 0`), fusion `specs/07-learning-studios.md` + `HANDOFF.md`.

## 5. Journal de Preuves
- Backend : `cd backend && .venv/bin/python -m pytest tests/test_flashback_stem_exercises.py tests/test_flashback_foundation.py` → `15 passed` (dont `test_difficulty_10_slider_calibration_and_validation` : mapping `1..10 → EASY/MEDIUM/HARD`, injection prompt Flashcards/Quiz/Chat, validation `422` hors `[1..10]` et `201` valide).
- Frontend : `node --test tests/flashback-studio.test.mjs tests/flashback-latex.test.mjs tests/scientific-diagrams-engines.test.mjs` → `20/20 pass` ; `eslint --max-warnings 0` sur les 7 fichiers touchés → 0 erreur/0 warning ; `npm run typecheck` (`tsc --noEmit`) → 0 erreur.

## 6. Prochaine Tranche
Aucune — plan clos.
