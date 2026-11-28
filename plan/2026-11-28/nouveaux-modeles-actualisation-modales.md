# Plan — Affichage des nouveaux modèles lors de l'actualisation des modales de choix de modèle

- **Créé le** : 2026-11-28
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Permettre à l'utilisateur, lorsqu'il clique sur **« Actualiser »** dans les modales de choix de modèle (`ModelModal`, `ImageModelModal`, `ModelPickerModal`), de **voir immédiatement les nouveaux modèles** :
1. Exposer côté backend le timestamp `created` d'OpenRouter sur les modèles LLM (`/api/models`, `/api/config`) et Image (`/api/images/models`, `/api/config`), et supporter `refresh=true` / `force_refresh=true` de bout en bout.
2. Corriger tous les callbacks parents (`ChatApp`, `StudioStandaloneShell`, `FinanceModal`, `ImageStudioModal`, `PresentationStudioModal`) pour que le bouton « Actualiser » interroge réellement le serveur en contournant le cache mémoire de 15 minutes (tant pour les LLM que pour les modèles d'image).
3. Détecter les nouveaux modèles par diff persistant (`localStorage` + diff en direct au clic sur « Actualiser ») complété par les sorties récentes (`created`), afficher un bandeau de retour clair (nombre de nouveaux modèles, erreur éventuelle avec réessai, ou bascule sur les dernières sorties si aucun ID inédit), un onglet/filtre `Nouveaux` / `Récents`, un tri `Plus récents (Nouveautés)` et des badges `Nouveau` / `Récent` sur les cartes.

## 2. Décisions Validées (One-Way Doors)
- Aucune *One-Way Door* : tous les ajouts API (`created?: number | null`, query param `refresh` en alias optionnel de `force_refresh`) et stockage navigateur (`clair_model_catalog_state_*_v1`) sont 100 % rétro-compatibles (*Two-Way Door*).

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Backend `created` & Module Sprout de détection/tri des nouveaux modèles**
  `[Two-Way] · [Runtime] · [~170 lines / 4 files] · [Seams checked: Yes]`
- [x] **T2 — Intégration UI dans les 3 modales & câblage `onRefreshModels` parent**
  `[Two-Way] · [Runtime] · [~260 lines / 6 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers créés / modifiés** :
  - Backend : `backend/app/openrouter.py`, `backend/app/routers/images.py`, `backend/tests/test_openrouter.py`.
  - Frontend : `frontend/lib/api.ts`, `frontend/lib/model-catalog-diff.ts`, `frontend/components/model-modal-updates.module.css`, `frontend/components/model-modal.tsx`, `frontend/components/image-model-modal.tsx`, `frontend/components/model-picker-modal.tsx`, `frontend/components/model-picker-modal.module.css`, `frontend/components/chat-app.tsx`, `frontend/components/studio-standalone-shell.tsx`, `frontend/components/finance-modal.tsx`, `frontend/components/image-studio-modal.tsx`, `frontend/components/presentation-studio-modal.tsx`, `frontend/tests/model-catalog-diff.test.mjs`.
- **Commandes de validation exécutées** :
  - `npm --prefix frontend run typecheck` : **PASS** (`0 error`).
  - `cd frontend && ./node_modules/.bin/eslint -c eslint.config.mjs lib/model-catalog-diff.ts components/model-modal.tsx components/image-model-modal.tsx components/model-picker-modal.tsx components/studio-standalone-shell.tsx components/presentation-studio-modal.tsx --max-warnings 0` : **PASS** (`0 error, 0 warning`).
  - `npm --prefix frontend test` : **PASS** (`83 passed, 0 failed`).
  - `HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_openrouter.py backend/tests/test_google_cloud.py backend/tests/test_api.py -q` : **PASS** (`80 passed, 0 failed`).
  - `npm --prefix frontend run build` : **PASS** (`next build` Turbopack OK).

## 5. Prochaine Tranche
Aucune — plan clôturé (`TERMINÉ`).
