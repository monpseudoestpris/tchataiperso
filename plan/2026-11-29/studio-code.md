# Plan — Studio Code (`/studio/code`)

- **Créé le** : 2026-11-29
- **Statut** : EN COURS (V1 livrée et vérifiée ; V2 optionnelle en attente)

## 1. Demande & Objectif Vérifiable
Ajouter un studio autonome « Apprendre un langage informatique / une techno » (`/studio/code`) sur le modèle du Studio Langues (`ADR-0014`) avec :
- Profils par langage/techno (catalogue curé + techno libre) et « langage passerelle » optionnel ;
- 5 niveaux de difficulté (`L1` Découverte → `L5` Expert) et 4 formats d'exercices (`write`, `debug`, `fill`, `refactor`) ;
- Atelier en **split-view** : énoncé, critères, indices progressifs, Coach Socratique contextuel et revue de code à gauche ; **éditeur CodeMirror 6 avec coloration syntaxique** et annotations de lignes à droite ;
- Fiches mémo / mini-cours persistés et flashcards SM-2 réutilisant `backend/app/srs.py`.

## 2. Décisions Validées (One-Way Doors)
1. **Éditeur** : CodeMirror 6 (`@codemirror/view`, `@codemirror/state`, `@codemirror/language`, `@codemirror/commands` + packs de langages légers) synchronisé aux thèmes clair/sombre de cLAIr (`ADR-0015`).
2. **Sécurité & évaluation** : zéro exécution de code utilisateur côté backend (zéro RCE). Validation IA structurée en V1 (tous langages/technos) ; exécution réelle 100 % navigateur sandboxée réservée à la V2.
3. **Schéma BDD** : tables dédiées (`code_profiles`, `code_exercises`, `code_submissions`, `code_cards`, `code_lessons`) en module Sprout `code_models.py` + `srs.py` partagé.

## 3. Découpage & Suivi des Tranches
### V1 — Socle & Atelier d'Exercices
- [x] **T1a — Catalogue `code_catalog.py`, modèles `code_models.py`, migration `0042_add_code_studio.py` + enregistrement métadonnées (`env.py`, `db_bootstrap.py`, `cli.py`)**
  `[One-Way] · [Runtime] · [~360 lines / 6 files] · [Seams checked: N/A]`
- [x] **T1b — Moteur IA `code_engine.py`, persistance `code_store.py`, API `routers/code_studio.py` + tests `test_code_studio_api.py`**
  `[Two-Way] · [Runtime] · [~480 lines / 5 files] · [Seams checked: Yes]`
- [x] **T2a — Composant `CodeEditor` (CodeMirror 6), client `lib/code-api.ts`, enregistrement `/studio/code` et `tools-modal.tsx`**
  `[Two-Way] · [Runtime] · [~420 lines / 6 files] · [Seams checked: Yes]`
- [x] **T2b — Interface principale `CodeStudio` & Atelier split-view (`code-exercise-workspace.tsx`, `code-studio.module.css`)**
  `[Two-Way] · [Runtime] · [~480 lines / 4 files] · [Seams checked: N/A]`
- [x] **T2c — Coach Socratique (`code-coach-drawer.tsx`), Fiches & Mini-cours (`code-lessons-panel.tsx`), Flashcards SM-2 (`code-review-panel.tsx`)**
  `[Two-Way] · [Runtime] · [~420 lines / 4 files] · [Seams checked: N/A]`

### V2 — Exécution Navigateur, Carnet d'Erreurs & Gamification (ultérieur)
- [ ] **T3a — Exécution sandboxée 100 % navigateur (JS/TS Web Worker, HTML/CSS `iframe sandbox`, WASM optionnel)**
  `[Two-Way] · [Runtime] · [~450 lines / 4 files] · [Seams checked: N/A]`
- [ ] **T3b — Carnet d'erreurs, exercices « Prédire la sortie » & parcours multi-étapes**
  `[Two-Way] · [Runtime] · [~450 lines / 4 files] · [Seams checked: N/A]`
- [ ] **T3c — Gamification complète, test de positionnement L1→L5 & outil tchat `/code`**
  `[Two-Way] · [Runtime] · [~420 lines / 5 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **V1 T1a→T2c (2026-11-29)** :
  - Backend : `code_catalog.py`, `code_models.py`, `code_engine.py`, `code_store.py`, `routers/code_studio.py`, `migrations/versions/0042_add_code_studio.py`, `tests/test_code_studio_api.py` ; modifiés `migrations/env.py`, `db_bootstrap.py`, `cli.py`, `main.py`.
  - Frontend : `lib/code-api.ts`, `components/code-editor.tsx`, `components/code-studio.tsx`, `components/code-exercise-workspace.tsx`, `components/code-coach-drawer.tsx`, `components/code-lessons-panel.tsx`, `components/code-review-panel.tsx`, `components/code-studio.module.css` ; modifiés `package.json`, `package-lock.json`, `lib/studio-standalone-registry.ts`, `lib/chat-studio-dispatcher.ts`, `components/studio-standalone-shell.tsx`, `components/tools-modal.tsx`, `tests/cross-tab-bridge.test.mjs`.
  - Preuves exécutées :
    - `pytest backend/tests` : **805 passed** + correction `cli.py` → `pytest backend/tests/test_migrations.py backend/tests/test_code_studio_api.py` : **5 passed, 0 failed** (total 806 verts).
    - `npm --prefix frontend run typecheck` : **0 erreur**.
    - ESLint ciblé (11 fichiers Studio Code `--max-warnings 0`) : **0 erreur, 0 warning**.
    - `npm --prefix frontend test` : **88 passed, 0 failed**.
    - `npm --prefix frontend run build` : **PASS** (`/studio/[tool]` compilé en 10.3s).

## 5. Prochaine Tranche
`T3a` (V2) sur demande utilisateur, ou recette manuelle de `/studio/code` dans le navigateur + commit sur demande explicite.
