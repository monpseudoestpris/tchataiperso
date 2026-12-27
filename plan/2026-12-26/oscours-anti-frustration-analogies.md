# Plan — Refonte du mode « Oscours ! » (Anti-Frustration & Analogies Fil Rouge)

- **Créé le** : 2026-12-26
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Revoir le parcours **Oscours** du Studio Cours (`OscoursPanel`, `oscours_prompts.py`, `oscours_engine.py`) sur 2 axes :
1. **Zéro frustration** : accueil apaisé sans quiz imposé d'emblée, voix auto OFF par défaut (mémorisée), divulgation progressive (moins de scroll), stepper cliquable `1..4`, préchargement de l'illustration suivante, bouton Annuler pendant la génération, confirmation 2 temps sur suppression, rebond doux sur micro-check.
2. **Analogies à fond pour ancrer les idées** : univers d'analogie fil rouge choisi par l'élève ou auto-adapté sur les 4 briques, tableau visuel *« Dans l'image ↔ Dans ton cours »* (`analogy_map`), garde-fou *« Où l'image s'arrête »* (`analogy_limit`), accroche mémoire (`memory_hook`) compilée en fin de parcours et intégrée à l'export FSRS, et changement d'univers à la carte sur chaque étape (`preferred_universe`).

## 2. Décisions à Valider (Two-Way Doors / UX)
- **Zéro migration DB** : nouveaux champs stockés dans les colonnes JSON existantes (`steps_json`, `source_context_json`) de `fb_oscours_sessions`, 100 % rétro-compatible avec les parcours déjà enregistrés.
- **Voix auto OFF par défaut** (mémorisée via `safe-storage.ts`).
- **Mini-quiz diagnostic en option secondaire repliable** sur l'écran d'accueil.

## 3. Deltas de Spécification (`specs/07-learning-studios.md`)

### ADDED
- **Univers d'analogie Fil Rouge (`analogy_universe`, `analogy_universe_label`)** : `POST /api/flashback/oscours/themes/{theme_id}/sessions` accepte `analogy_universe` (`auto | cuisine | jeu_video | sport | cinema | route | musique | bricolage`, défaut `auto`), cohérent sur les 4 briques et exposé dans la session sérialisée.
- **Structure cognitive par étape** : chaque étape expose `analogy_map` (`[{ image_part, course_concept }]`, 3–4 paires), `analogy_limit` (1 phrase sur la limite de l'analogie) et `memory_hook` (accroche mnémotechnique compilée dans l'écran final et injectée dans le verso des flashcards FSRS exportées).
- **Changement d'univers à la carte (`preferred_universe`)** : `POST /api/flashback/oscours/sessions/{id}/steps/{idx}/simpler` accepte un corps optionnel `{ preferred_universe?: str }` et retourne une alternative incluant son `analogy_map` (plafond maintenu à `4`/étape pour compatibilité contrat).
- **Ergonomie anti-frustration (`OscoursPanel` + `OscoursAnalogyMappingCard`)** : accueil apaisé avec sélecteur d'univers et diagnostic repliable, voix auto OFF par défaut (`safe-storage`), stepper cliquable `1..4`, préchargement silencieux de l'illustration `stepIdx + 1`, annulation `AbortController` en génération, confirmation inline 2 temps avant suppression, et bouton de rebond analogique sous un micro-check raté.

### MODIFIED
- **Prompts Oscours (`oscours_prompts.py`)** : passage d'une analogie isolée par brique à une histoire fil rouge cohérente + mapping pièce-par-pièce + limite d'analogie + micro-check ancré dans l'analogie.

### REMOVED
- Aucun contrat ou endpoint existant supprimé ; les anciens parcours sans `analogy_map` restent 100 % lisibles.

## 4. Découpage & Suivi des Tranches
- [x] **T1 — Backend Analogies Fil Rouge & Rétro-compatibilité** (`oscours_prompts.py`, `oscours_engine.py`, `oscours_router.py`, `test_flashback_oscours_analogies.py`)
  `[Two-Way] · [Runtime] · [~260 lines / 4 files] · [Seams checked: Yes (test_flashback_oscours.py)]`
- [x] **T2 — Frontend Anti-Frustration & Composant Sprout `OscoursAnalogyMappingCard`** (`oscoursApi.ts`, `OscoursAnalogyMappingCard.tsx`, `OscoursPanel.tsx`, `OscoursPanel.module.css`, `flashback-oscours.test.mjs`)
  `[Two-Way] · [Runtime] · [~420 lines / 5 files] · [Seams checked: Yes (flashback-oscours.test.mjs)]`
- [x] **T3 — Vérification Finale, Merge `specs/07-learning-studios.md` & `HANDOFF.md`**
  `[Two-Way] · [Static] · [~40 lines / 2 files] · [Seams checked: N/A]`

## 5. Journal de Preuves
- **T1** : `cd backend && .venv/bin/python -m pytest tests/test_flashback_oscours_analogies.py tests/test_flashback_oscours.py` → `5 passed`.
- **T2** : `cd frontend && npm run typecheck && npx eslint --max-warnings 0 components/flashback/OscoursPanel.tsx components/flashback/OscoursAnalogyMappingCard.tsx lib/flashback/oscoursApi.ts && node --test tests/flashback-oscours.test.mjs` → `tsc` 0 erreur, `eslint` 0 erreur/0 warning, `8/8 pass`.

## 6. Prochaine Tranche
Aucune — plan terminé et fusionné dans `specs/07-learning-studios.md`.
