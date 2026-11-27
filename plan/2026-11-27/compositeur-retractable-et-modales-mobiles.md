# Plan — Compositeur rétractable & Ergonomie des modales sur mobile

Créé le : 2026-11-27 · Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
- Permettre de **rétracter vers le bas la fenêtre de saisie** (`.composer-area`) pour libérer la lecture des messages à l’écran, particulièrement sur smartphone (et disponible aussi sur desktop), avec un bandeau bas compact (~44 px) affichant l’aperçu du brouillon / modes actifs / bouton Stop si streaming et permettant de redéplier en un tap ou par glissement tactile.
- Corriger l’ergonomie mobile des modales dont l’en-tête fixe écrase le contenu (`ModelModal`, `ImageModelModal`, `SettingsModal`, `ToolsModal`, `DeepSearchModal`/`LearnModal`/`StudyModal`, `MultiAgentModal`, `ModelPickerModal` et `.modal` générique).
- Critères de succès : `npm run typecheck`, `npx eslint` ciblé (`--max-warnings 0`), `npm test`, `npm run build` au vert.

## 2. Décisions Validées (One-Way Doors)
- Aucun One-Way Door (changements 100 % frontend réversibles).
- Architecture Sprout : création de `frontend/components/composer-collapse-bar.tsx` + `composer-collapse-bar.module.css` pour limiter l’accrétion sur `chat-app.tsx`.
- Garde `pointer: fine` sur l’auto-focus recherche dans `ModelModal` / `ImageModelModal` pour éviter l’ouverture forcée du clavier virtuel mobile.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Compositeur rétractable vers le bas (Mobile & Desktop)**
  `[Two-Way] · [Runtime] · [~190 lignes / 4 fichiers] · [Seams checked: Yes]`
- [x] **T2 — Ergonomie mobile des modales (`ModelModal`, `ImageModelModal` & modales principales)**
  `[Two-Way] · [Runtime] · [~220 lignes / 5 fichiers] · [Seams checked: Yes]`
- [x] **T3 — Tests & Vérification complète**
  `[Two-Way] · [Static] · [~45 lignes / 1 fichier test] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **T1** : `frontend/components/composer-collapse-bar.tsx` (NEW), `frontend/components/composer-collapse-bar.module.css` (NEW), `frontend/components/chat-app.tsx`, `frontend/app/editorial-shell.css`.
- **T2** : `frontend/components/model-modal.tsx`, `frontend/components/image-model-modal.tsx`, `frontend/app/editorial-modals.css`, `frontend/components/tools-modal.module.css`, `frontend/components/model-picker-modal.module.css`.
- **T3** : `frontend/tests/mobile-composer-and-modals.test.mjs` (NEW).
- **Vérification exécutée** :
  `cd frontend && npm run typecheck && npx eslint components/composer-collapse-bar.tsx components/model-modal.tsx components/image-model-modal.tsx tests/mobile-composer-and-modals.test.mjs --max-warnings 0 && npm test && npm run build`
  → **PASS** (`tsc --noEmit` : 0 erreur ; `eslint` : 0 erreur / 0 warning ; `node --test` : **52 passed, 0 failed** ; `next build` Turbopack OK).

## 5. Prochaine Tranche
Aucune — plan **TERMINÉ**.
