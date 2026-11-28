# Plan — Fiches Modèles Francophones (Usages, Scores Benchmarks, Concurrents & Enrichissement SearXNG)

- **Créé le** : 2026-11-28
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Afficher en **français** pour chaque modèle (LLM et Image) dans les modales de choix de modèle (`ModelModal`, `ImageModelModal`, `ModelPickerModal`) :
1. **Son usage de prédilection** (`best_for`) et une **synthèse claire en français** (`summary_fr`, remplaçant les descriptions anglaises partielles ou absentes).
2. **Ses scores dans les tests / benchmarks** (`benchmarks` : ex. *SWE-bench Verified*, *GPQA Diamond*, *AIME*, *LiveCodeBench*, *Chatbot Arena Elo*, *Image Arena*, sans jamais inventer de faux chiffres).
3. **Ses modèles concurrents directs** (`competitors`, cliquables dans les modales pour filtrer/comparer immédiatement).
4. **Un enrichissement via SearXNG** (`POST /api/models/enrich-profile`) lorsqu'un modèle n'est pas encore complètement renseigné (`source = "heuristic"`) ou lorsque l'utilisateur souhaite actualiser sa fiche depuis le web, avec mise en cache persistante sur disque (`app_data_dir/model_profiles_cache.json`).

## 2. Décisions Validées (One-Way Doors)
- Aucune *One-Way Door* : pas de migration SQL/Alembic (cache JSON atomique dans `app_data_dir`), contrat API purement additif (`profile?: ModelProfile` sur chaque modèle + `POST /api/models/enrich-profile` authentifié).

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Moteur Backend `model_profiles.py`, Recherche SearXNG & Route API**
  `[Two-Way] · [Runtime] · [~390 lines / 5 files] · [Seams checked: Yes]`
- [x] **T2 — Composant Sprout `ModelProfileCardSection` & Intégration aux 3 Modales**
  `[Two-Way] · [Runtime] · [~340 lines / 6 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers créés / modifiés** :
  - Backend : `backend/app/model_profiles.py`, `backend/app/config.py`, `backend/app/routers/system.py`, `backend/tests/test_model_profiles.py`.
  - Frontend : `frontend/lib/api.ts`, `frontend/components/model-profile-card-section.tsx`, `frontend/components/model-modal-updates.module.css`, `frontend/components/model-modal.tsx`, `frontend/components/image-model-modal.tsx`, `frontend/components/model-picker-modal.tsx`, `frontend/tests/model-profiles-ui.test.mjs`.
- **Commandes de validation exécutées** :
  - `npm --prefix frontend run typecheck` : **PASS** (`0 error`).
  - `cd frontend && ./node_modules/.bin/eslint -c eslint.config.mjs lib/model-catalog-diff.ts components/model-profile-card-section.tsx components/model-modal.tsx components/image-model-modal.tsx components/model-picker-modal.tsx components/studio-standalone-shell.tsx components/presentation-studio-modal.tsx --max-warnings 0` : **PASS** (`0 error, 0 warning`).
  - `npm --prefix frontend test` : **PASS** (`86 passed, 0 failed`).
  - `HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_model_profiles.py backend/tests/test_openrouter.py backend/tests/test_google_cloud.py backend/tests/test_api.py -q` : **PASS** (`83 passed, 0 failed`).
  - `npm --prefix frontend run build` : **PASS** (`next build` Turbopack OK).

## 5. Prochaine Tranche
Aucune — plan clôturé (`TERMINÉ`).
