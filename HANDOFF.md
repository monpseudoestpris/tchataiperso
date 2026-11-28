# HANDOFF.md — Routeur de Session

## 1. Aperçu du Projet
**cLAIr** (`tchataiperso`) est une plateforme de tchat IA multi-fournisseurs (Google Cloud Vertex/Gemini natif, OpenRouter, Mistral OCR/Voxtral, Ideogram, ElevenLabs, EODHD) articulée autour d'un backend **FastAPI / SQLAlchemy 2 / Alembic / SQLite WAL** (`backend/`) et d'un frontend **Next.js 16 / React 19 / TypeScript** (`frontend/`). Les concepts métier et choix d'architecture sont figés dans `GLOSSARY.md` et `docs/adr/0001..0012`.

## 2. Santé de Référence
- **Backend `pytest` complet** (`HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests -q`) : **PASS** (`762 passed, 0 failed` ; suites `test_model_profiles` + `test_openrouter` + `test_google_cloud` + `test_api` vérifiées `83 passed`).
- **Frontend `typecheck`** (`npm --prefix frontend run typecheck`) : **PASS** (`0 error`).
- **Frontend `lint` ciblé** (`frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs ... --max-warnings 0`) : **PASS** (`0 error, 0 warning` sur tous les modules récents).
- **Frontend `test`** (`npm --prefix frontend test`) : **PASS** (`86 passed, 0 failed`).
- **Frontend `build`** (`npm --prefix frontend run build`) : **PASS** (`next build` Turbopack OK, incluant `/studio/[tool]`).

## 3. Plan Actif
- Aucun (`plan/2026-11-28/fiches-modeles-benchmarks-concurrents-searxng.md` clôturé en `TERMINÉ`).

## 4. Travaux Ponctuels Récents
- **Fiches Modèles Francophones (Usages, Benchmarks, Concurrents & Enrichissement SearXNG) + Nouveautés à l'actualisation (`plan/2026-11-28/fiches-modeles-benchmarks-concurrents-searxng.md`, `plan/2026-11-28/nouveaux-modeles-actualisation-modales.md`, `TERMINÉ`)** : moteur backend 3 couches `backend/app/model_profiles.py` (catalogue curé FR LLM & Image avec repères publics réels, cache disque atomique `model_profiles_cache.json`, heuristique FR sans invention de scores + enrichissement web `POST /api/models/enrich-profile` via SearXNG), suivi des nouveaux modèles `frontend/lib/model-catalog-diff.ts` (`created` OpenRouter, onglet `Nouveaux (N)`, tri `Plus récents`), et composant partagé `frontend/components/model-profile-card-section.tsx` intégré dans `ModelModal`, `ImageModelModal` et `ModelPickerModal` (usages `Idéal pour`, scores `Tests`, concurrents cliquables, tiroir points forts/vigilance/sources web et bouton 1-clic `Compléter scores via SearXNG`).
- **Capacité « Max Actions », Allocation Cash vs Réparti, Composition Dynamique & Guide d'Installation Nouvelle Machine (`plan/2026-11-28/portefeuille-max-lignes-et-composition-backtest.md`, `docs/INSTALLATION_NOUVELLE_MACHINE.md`, `TERMINÉ`)** : modules *Sprout* `backend/app/finance_backtest_portfolio.py` et `frontend/components/finance-backtest-composition.tsx`.
- **Studio de Backtesting Finance propulsé par VectorBT PRO `2026.10.5` (`plan/2026-11-28/backtesting-finance-vectorbt-pro.md`, `ADR-0012`, `TERMINÉ`)** & **Studios Autonomes Multi-Onglets `/studio/[tool]` (`ADR-0011`)**.

## 5. Risques & Blocages Connus
- **Point d'attention `run_command` sandbox** : `.env.example` déclaré en chemin relatif dans la conf sandbox locale bloque l'exécution standard sans `BypassSandbox`.
- **Dettes préexistantes (hors plan)** : erreurs/warnings ESLint anciens sur `chat-app.tsx` (`25`), `finance-modal.tsx` (`19`), `blog-modal.tsx` (`13`), `image-studio-modal.tsx` (`6`) et `settings-modal.tsx` (`1`) ; fichier vide parasite `--system-prompt=Règle absolue...` ; `OLDPROJECT.md` conservé volontairement.

## 6. Prochaine Action Immédiate
En attente de la prochaine demande utilisateur.
