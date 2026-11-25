# HANDOFF.md — Routeur de Session

## 1. Aperçu du Projet
**cLAIr** (`tchataiperso`) est une plateforme de tchat IA multi-fournisseurs (Google Cloud Vertex/Gemini natif, OpenRouter, Mistral OCR/Voxtral, Ideogram, ElevenLabs, EODHD) articulée autour d'un backend **FastAPI / SQLAlchemy 2 / Alembic / SQLite WAL** (`backend/`) et d'un frontend **Next.js 16 / React 19 / TypeScript** (`frontend/`). Les concepts métier et choix d'architecture sont figés dans `GLOSSARY.md` et `docs/adr/0001..0008`.

## 2. Santé de Référence
- **Backend `pytest` complet** (`cd backend && HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 .venv/bin/python -m pytest -q`) : **PASS** (`693 passed, 0 failed`).
- **Frontend `typecheck`** (`cd frontend && npm run typecheck`) : **PASS** (`0 error`).
- **Frontend `lint` ciblé** (`cd frontend && npx eslint components/presentation-studio-modal.tsx components/presentation-sources-panel.tsx components/presentation-stage-viewer.tsx components/tools-modal.tsx lib/api.ts --max-warnings 0`) : **PASS** (`0 error, 0 warning`).
- **Frontend `test`** (`cd frontend && npm test`) : **PASS** (`39 passed, 0 failed`).
- **Frontend `build`** (`cd frontend && npm run build`) : **PASS** (`next build` Turbopack OK).

## 3. Plan Actif
- **Aucun** (`plan/2026-11-25/studio-presentations-notebooklm.md` **TERMINÉ**).

## 4. Travaux Ponctuels Récents
- **Correctif anti-quota RPM sur les dernières slides du Studio Présentations** : séquencement `Semaphore(1)` sur les modèles `google/*` (Nano Banana Pro), retry exponentiel automatique (`5s / 12s / 22s`) sur `HTTP 429` / réponse image vide / `5xx` avec retour SSE temps réel + passe finale de rattrapage en fin de deck (`presentation_studio.py`, `presentation-studio-modal.tsx`, `test_presentation_studio_engine.py`).
- **Studio Présentations façon NotebookLM (`plan/2026-11-25/studio-presentations-notebooklm.md`, `ADR-0008`, `TERMINÉ`)** : composant autonome `PresentationStudioModal` (`PresentationSourcesPanel` + `PresentationStageViewer`) accessible depuis `ToolsModal` ; ingestion multi-sources (consigne, blocs texte, upload PDF / `.docx` / `.doc` natif via `doc_legacy.py` OLE2+RTF+XML+OOXML, `VisualDocument`, `SavedVideo`) ; 8 styles prédéfinis, modes `visual_deck` (planches 16:9 intégrales) et `hybrid`, formats `presenter`/`detailed`, double sélecteur de modèles avec **Nano Banana Pro** (`google/gemini-3-pro-image`, Google Cloud strict) par défaut ; validation/édition préalable du plan ou génération SSE directe, régénération unitaire par slide, mode présentateur plein écran, persistance `0034_add_presentations_studio` et exports PDF 16:9 (`Pillow`) + HTML autonome hors-ligne (`ADR-0006`).
- **Studio Image — Exclusivité Google Cloud Gemini, Upscale Ideogram v2 (8 modèles) & Vecteurs SVG (`plan/2026-11-25/studio-images-gemini-upscale-svg.md`, `TERMINÉ`)** : isolation Google Cloud sur les images Gemini, upscale 8 modèles et SVG sanitizé.
- **Coffre-fort Clés API « Write-Only » (`plan/2026-11-25/api-key-vault-settings.md`, `ADR-0007`, `TERMINÉ`)** : `api_key_overrides` `AES-256-GCM`.

## 5. Risques & Blocages Connus
- **Point d'attention `run_command` sandbox** : `.env.example` déclaré en chemin relatif dans la conf sandbox locale bloque l'exécution standard sans `BypassSandbox`.
- **Dettes préexistantes (hors plan)** : erreurs/warnings ESLint anciens sur `chat-app.tsx` (`24`), `finance-modal.tsx` (`18`), `image-studio-modal.tsx` (`6` lignes 539–594) et `settings-modal.tsx` (`1` ligne 98) ; fichier vide parasite `--system-prompt=Règle absolue...` ; `OLDPROJECT.md` conservé volontairement.

## 6. Prochaine Action Immédiate
Ouvrir **Boîte à outils & Studios IA → Studio Présentations** dans le navigateur pour tester un dossier réel (PDF + `.doc`/`.docx` + notes) avec **Nano Banana Pro** en mode *Planches Visuelles 16:9* et exporter le PDF 16:9, puis examiner `git status` si un commit est souhaité.
