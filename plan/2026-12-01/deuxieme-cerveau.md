# Plan — Deuxième Cerveau (`/studio/notes`)

- **Créé le** : 2026-12-01
- **Statut** : TERMINÉ (suite évolutive reprise dans `plan/2026-12-01/second-cerveau-v3.md`)
- **ADR associée** : `docs/adr/0016-deuxieme-cerveau-vault-markdown-git-et-index-sqlite.md`

## 1. Demande & Objectif Vérifiable
Greffer dans **cLAIr** un composant **Deuxième Cerveau** autonome (`/studio/notes`) alliant stockage souverain Markdown + YAML frontmatter + JSON Canvas 1.0 sous Git, double indexation locale (SQLite WAL + FTS5 + embeddings hybrides RRF), éditeur hybride Live Preview CodeMirror 6, 5 vues polymorphiques (Arbre, Kanban, Canvas, Timeline, Graphe), requêtes Dataview & blocs `calc` sans `eval`, et capacités IA-natives non destructives (Cristallisation avec provenance, Chat confiné au sous-graphe conscient des statuts épistémiques `🌱/🌿/🌳/🪨`, Jardinier à patchs validables en 1 clic, import/export Joplin/Obsidian).

**Critères de succès** :
- Fichiers `.md` + `.canvas` souverains sur disque, isolés par `user_id`, versionnés sous Git, exportables en ZIP.
- Séparation totale entre `Memory` (`/api/memories`) et le Deuxième Cerveau ; aucune écriture silencieuse de l'IA sur les notes (patchs validables uniquement).
- Suites `pytest` (dont nouveaux tests `test_brain_*.py`), `npm --prefix frontend run typecheck`, `eslint --max-warnings 0`, `npm --prefix frontend test` et `npm --prefix frontend run build` au vert.

## 2. Décisions Validées (One-Way Doors)
1. **Stockage disque** : `BRAIN_DATA_DIR` (`data/brain/<user_id>/` en local, volume `brain_data:/app/brain_data` en Docker) + option resync dossier local monté.
2. **Liens typés** : double support inline compatible Obsidian (`[[Note]]`, `[[Note|Alias]]`, `[[Note::depends_on]]`, `[[Note::contradicts|libellé]]`) et frontmatter `relations:`.
3. **Embeddings hybrides** : API Vertex/OpenRouter avec cache SHA-256 dans `brain_index.db` + repli local TF-IDF/cosinus (`scikit-learn`/`numpy`), fusion RRF avec FTS5.
4. **Git dans Docker** : ajout de `git` dans `backend/Dockerfile` + repli gracieux si absent.

## 3. Découpage & Suivi des Tranches

### Phase 1 — Socle Souverain, Index FTS5/Graphe & Éditeur Live Preview (MVP)
- [x] **T1a** — ADR-0016, Vault Markdown/YAML, liens typés, tâches & wrapper Git (`brain_vault.py`, `brain_git.py`, `config.py`)
  `[One-Way] · [Runtime] · [~420 lines / 4 files] · [Seams checked: N/A]`
- [x] **T1b** — Index SQLite WAL, FTS5, Graphe BFS/impact & file de patchs (`brain_index.py`, `test_brain_core.py`)
  `[One-Way] · [Runtime] · [~450 lines / 2 files] · [Seams checked: N/A]`
- [x] **T1c** — API REST socle (`/api/brain/*`, `routers/brain.py`, `main.py`, `test_brain_api.py`)
  `[Two-Way] · [Runtime] · [~420 lines / 3 files] · [Seams checked: Yes]`
- [x] **T1d** — Enregistrement Studio autonome `/studio/notes` & client API (`studio-standalone-registry.ts`, `chat-studio-dispatcher.ts`, `tools-modal.tsx`, `studio-standalone-shell.tsx`, `lib/brain-api.ts`)
  `[Two-Way] · [Runtime] · [~320 lines / 5 files] · [Seams checked: Yes]`
- [x] **T1e** — Éditeur hybride Live Preview CodeMirror 6 (`brain-editor.tsx`) & coquille Studio Arbre/Inbox/Rétro-liens/Git (`brain-studio.tsx`, `brain-studio.module.css`)
  `[Two-Way] · [Runtime] · [~490 lines / 3 files] · [Seams checked: N/A]`

### Phase 2 — Vues Polymorphiques, Dataview, Blocs `calc` & Pont Multi-Formats / Joplin
- [x] **T2a** — Moteur Dataview (`brain_query.py`) & évaluateur AST `calc` sans `eval` (`brain_calc.py`, `test_brain_dsl.py`)
  `[Two-Way] · [Runtime] · [~420 lines / 4 files] · [Seams checked: N/A]`
- [x] **T2b** — Vues Tableau/Kanban (`brain-kanban-view.tsx`), Timeline multi-pistes (`brain-timeline-view.tsx`) & rendu inline `query`/`calc` (`brain-live-blocks.tsx`)
  `[Two-Way] · [Runtime] · [~480 lines / 4 files] · [Seams checked: N/A]`
- [x] **T2c** — Canvas spatial infini JSON Canvas 1.0 (`brain_canvas.py`, `brain-canvas-view.tsx`) & Graphe de connaissances (`brain-graph-view.tsx`)
  `[Two-Way] · [Runtime] · [~490 lines / 4 files] · [Seams checked: N/A]`
- [x] **T2d** — Ingestion multi-formats (`PDF`, `DOCX`, `DOC`, `HTML`, `TXT`, `CSV`, `JSON`, images → `assets/` + `.md`) & Pont ZIP Joplin/Obsidian (`brain_io.py`, `test_brain_io.py`)
  `[Two-Way] · [Runtime] · [~460 lines / 4 files] · [Seams checked: N/A]`

### Phase 3 — Intelligence Native (Embeddings, Cristallisation, Sous-Graphe & Jardinier)
- [-] **T3a** — Index vectoriel hybride & recherche RRF (`brain_embeddings.py`, `test_brain_embeddings.py`) *(repris en niveau passage ancré dans V3 `T2a`/`T2b`)*
  `[Two-Way] · [Runtime] · [~400 lines / 3 files] · [Seams checked: N/A]`
- [x] **T3b** — Cristallisation depuis le tchat avec provenance (`brain_crystallize.py`, `chat-app.tsx`, `brain-crystallize-modal.tsx`)
  `[Two-Way] · [Runtime] · [~420 lines / 4 files] · [Seams checked: Yes]`
- [-] **T3c** — Chat confiné à un sous-graphe SSE conscient des statuts épistémiques *(repris en Synthèse multi-sources ancrée dans V3 `T3c`)*
  `[Two-Way] · [Runtime] · [~450 lines / 3 files] · [Seams checked: N/A]`
- [-] **T3d** — Le Jardinier automatique & file de patchs validables en 1 clic *(repris avec contradictions, orphelines et compost dans V3 `T3b`)*
  `[Two-Way] · [Runtime] · [~480 lines / 3 files] · [Seams checked: N/A]`

### Phase 4 — Outils Tchat Global, Docker & Documentation
- [x] **T4a** — Outils agent dans `chat_studio_tools.py`, `git` + volume dans `Dockerfile`/`compose.yaml`, `GLOSSARY.md`
  `[Two-Way] · [Runtime] · [~350 lines / 5 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Phase 1 (`T1a`–`T1e`) — 2026-12-01** :
  - Fichiers créés : `docs/adr/0016-deuxieme-cerveau-vault-markdown-git-et-index-sqlite.md`, `backend/app/brain_vault.py`, `backend/app/brain_git.py`, `backend/app/brain_index.py`, `backend/app/routers/brain.py`, `backend/tests/test_brain_core.py`, `backend/tests/test_brain_api.py`, `frontend/lib/brain-api.ts`, `frontend/components/brain-editor.tsx`, `frontend/components/brain-studio.tsx`, `frontend/components/brain-studio.module.css`.
  - Fichiers modifiés : `backend/app/config.py`, `backend/app/main.py`, `frontend/lib/chat-studio-dispatcher.ts`, `frontend/lib/studio-standalone-registry.ts`, `frontend/components/tools-modal.tsx`, `frontend/components/studio-standalone-shell.tsx`, `frontend/tests/cross-tab-bridge.test.mjs`.
  - Preuves exécutées :
    - `HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_brain_core.py backend/tests/test_brain_api.py -q -p no:logging` → **PASS (5 passed, 0 failed)**.
    - `npm --prefix frontend run typecheck` → **PASS (0 error)**.
    - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/components/brain-editor.tsx frontend/components/brain-studio.tsx frontend/lib/brain-api.ts frontend/lib/studio-standalone-registry.ts frontend/lib/chat-studio-dispatcher.ts --max-warnings 0` → **PASS (0 error, 0 warning)**.
    - `npm --prefix frontend test` → **PASS (90 passed, 0 failed)**.
    - `npm --prefix frontend run build` → **PASS**.
- **Phase 2 (`T2a`–`T2d`) — 2026-12-01** :
  - Fichiers créés : `backend/app/brain_query.py`, `backend/app/brain_calc.py`, `backend/app/brain_canvas.py`, `backend/app/brain_io.py`, `backend/tests/test_brain_dsl.py`, `backend/tests/test_brain_io.py`, `frontend/components/brain-kanban-view.tsx`, `frontend/components/brain-timeline-view.tsx`, `frontend/components/brain-canvas-view.tsx`, `frontend/components/brain-graph-view.tsx`, `frontend/components/brain-live-blocks.tsx`, `frontend/components/brain-views.module.css`.
  - Fichiers modifiés : `backend/app/routers/brain.py`, `frontend/lib/brain-api.ts`, `frontend/components/brain-studio.tsx`.
  - Preuves exécutées :
    - `HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_brain_core.py backend/tests/test_brain_api.py backend/tests/test_brain_dsl.py backend/tests/test_brain_io.py -q -p no:logging` → **PASS (9 passed, 0 failed)**.
    - `npm --prefix frontend run typecheck` → **PASS (0 error)**.
    - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/components/brain-*.tsx frontend/lib/brain-api.ts --max-warnings 0` → **PASS (0 error, 0 warning)**.
    - `npm --prefix frontend test` → **PASS (90 passed, 0 failed)**.
    - `npm --prefix frontend run build` → **PASS**.
- **Refonte V2 « Feuille Blanche & Divulgation Progressive » (`V2-T1`–`V2-T5`) — 2026-12-01** :
  - Fichiers créés : `backend/app/brain_triage.py`, `backend/app/brain_folder_db.py`, `backend/app/brain_semantic.py`, `backend/tests/test_brain_v2.py`, `frontend/components/brain-capture-modal.tsx`, `frontend/components/brain-command-palette.tsx`, `frontend/components/brain-folder-table-view.tsx`.
  - Fichiers modifiés : `backend/app/brain_index.py`, `backend/app/brain_io.py` (Mistral OCR + Google Vision prioritaire), `backend/app/routers/brain.py`, `frontend/lib/brain-api.ts`, `frontend/components/brain-editor.tsx`, `frontend/components/brain-studio.tsx`, `frontend/components/brain-studio.module.css`, `frontend/components/brain-views.module.css`.
  - Preuves exécutées :
    - `HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_brain_*.py -q -p no:logging` → **PASS (10 passed, 0 failed)**.
    - `npm --prefix frontend run typecheck` → **PASS (0 error)**.
    - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/components/brain-*.tsx frontend/lib/brain-api.ts --max-warnings 0` → **PASS (0 error, 0 warning)**.
    - `npm --prefix frontend test` → **PASS (90 passed, 0 failed)**.
    - `npm --prefix frontend run build` → **PASS**.

- **Tranches `T3b` (Cristallisation) + `T4a` (Outil tchat `studio_notes`, Docker `git` + volume `brain_data`, `GLOSSARY.md`) + seuil liens `>= 10 %` — 2026-12-01** :
  - Fichiers créés : `backend/app/brain_crystallize.py`, `backend/app/brain_chat_tools.py`, `frontend/components/brain-crystallize-modal.tsx`.
  - Fichiers modifiés : `backend/app/brain_triage.py`, `backend/app/brain_semantic.py`, `backend/app/routers/brain.py`, `backend/app/chat_studio_tools.py`, `backend/app/chat_studio_agent.py`, `backend/Dockerfile`, `compose.yaml`, `GLOSSARY.md`, `frontend/lib/brain-api.ts`, `frontend/components/brain-analyze-modal.tsx`, `frontend/components/chat-app.tsx`, `backend/tests/test_brain_v2.py`.
  - Preuves exécutées :
    - `pytest backend/tests/test_brain_*.py` → **PASS (10 passed, 0 failed)** + `compose.yaml` YAML valide.
    - `npm --prefix frontend run typecheck` → **PASS (0 error)**.
    - `eslint --max-warnings 0` sur `brain-analyze-modal.tsx`, `brain-crystallize-modal.tsx`, `brain-api.ts` → **PASS**.
    - `npm --prefix frontend test` → **PASS (90 passed, 0 failed)** ; `npm --prefix frontend run build` → **PASS**.

## 5. Prochaine Tranche
Recette utilisateur sur `/studio/notes` et sur le bouton « Cristalliser » du tchat, puis au choix `T3c` (Chat confiné à un sous-graphe) / `T3d` (Jardinier à patchs validables) ou commit sur demande explicite.
