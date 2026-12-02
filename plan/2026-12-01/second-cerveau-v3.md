# Plan — Deuxième Cerveau V3 : Pipeline Asynchrone, Passages Ancrés, Sérendipité & Apprentissage Actif

- **Créé le** : 2026-12-01
- **Statut** : TERMINÉ
- **ADR associées** : `docs/adr/0016-deuxieme-cerveau-vault-markdown-git-et-index-sqlite.md`, `docs/adr/0017-deuxieme-cerveau-v3-pipeline-async-chunks-et-apprentissage-actif.md`

## 1. Demande & Objectif Vérifiable
Faire évoluer le **Deuxième Cerveau** (`/studio/notes`) sans perdre aucune fonctionnalité existante vers une architecture multimédia fluide à **divulgation progressive** :
1. **Architecture modulaire & 4 modes clairs** : découper `brain-studio.tsx` (>1 600 lignes) en modules profonds, organiser la navigation autour de **Flux · Espace · Vues · Révision**, brancher les vues **Canvas** et **Frise** déjà présentes mais non reliées, et regrouper les boutons d'insertion secondaires dans un menu compact **« + Insérer »**.
2. **Capture asynchrone sans friction** : créer immédiatement (`< 1 s`) la note dans le Flux/Inbox (`processing: pending`) et confier l'extraction (YouTube, web anti-link-rot, PDF/OCR, mémo vocal structuré avec tâches et liens) à un worker `asyncio` adossé à `brain_jobs`.
3. **Passages ancrés & Recherche cross-médias** : découper notes, PDF et transcriptions en passages de 300–500 tokens portant leur ancre exacte (`#page=14`, `#t=252`, `#section`), interrogeables via FTS5 + TF-IDF local (+ embeddings API Gemini optionnels mis en cache).
4. **IA en marge & Jardinier Patch-Only** : pastille discrète de resurfacing temps réel par paragraphe, détection de contradictions, revue hebdomadaire de 3 notes orphelines, propositions de compost et dossiers de synthèse multi-sources à citations cliquables.
5. **Apprentissage actif & Multimédia** : lecture par niveaux de zoom (1..4), flashcards SM-2 (`srs/state.json`), parcours de prérequis (`depends_on`), horodatages vidéo cliquables, extraction de schémas de cours, cartes riches (`à voir / en cours / terminé`), vue Galerie, modes de contexte et estompage d'entropie.

**Critères de succès** :
- Zéro régression sur les fonctionnalités V1/V2 livrées (10+ tests `pytest` backend + suite `node --test` frontend + `tsc --noEmit` + `eslint --max-warnings 0` sur tous les fichiers touchés + `next build` au vert).
- Aucune dépendance IA locale lourde (pas d'Ollama ni `sentence-transformers`).
- Respect absolu de la souveraineté Markdown/Git et de la politique zéro écrasement silencieux (`ADR-0016` & `ADR-0017`).

## 2. Décisions Validées (One-Way Doors)
1. **Pas d'IA locale** : utilisation exclusive de `google/gemini-4-hydrogen` (`reasoning_effort="low"`) + repli déterministe local (TF-IDF / heuristiques). Zéro démon local Ollama ou poids PyTorch.
2. **Recherche sémantique de passages (`T2a`/`T2b`)** : FTS5 + TF-IDF local par passage en standard + embeddings API Gemini optionnels mis en cache SHA-256 dans `brain_embeddings` (calcul cosinus `numpy`).
3. **Compost non destructif (`T3b`/`T5d`)** : l'estompage visuel d'entropie est automatique à l'affichage (`brain_views` hors Git), mais le passage au statut `compost`/`archive` est toujours proposé par le Jardinier et validé en 1 clic.
4. **Classement (`T1c`)** : dossiers libres conservés par défaut, avec suggestion optionnelle de taxonomie **PARA** (*Projets · Domaines · Ressources · Archives*).
5. **Format SRS (`T4b`)** : syntaxe compatible Obsidian (`==concept==` et `Question :: Réponse`) dans les `.md`, état SM-2 stocké dans `<vault>/srs/state.json` versionné sous Git.

## 3. Découpage & Suivi des Tranches

### Phase 0 — Découpage Modulaire & Navigation 4 Modes
- [x] **T0a** — Extraction statique de l'inspecteur Connexions/Git (`brain-inspector-drawer.tsx`) hors de `brain-studio.tsx` + test de caractérisation (`brain-studio.test.mjs`)
  `[Two-Way] · [Static] · [~220 lines / 3 files] · [Seams checked: Yes]`
- [x] **T0b** — Rail de navigation 4 modes (**Flux · Espace · Vues · Révision**, `brain-sidebar.tsx`, `brain-modes-views.tsx`), branchement des vues **Canvas** (`brain-canvas-view.tsx`) & **Frise** (`brain-timeline-view.tsx`), et menu compact **« + Insérer »** (`brain-insert-menu.tsx`)
  `[Two-Way] · [Runtime] · [~420 lines / 6 files] · [Seams checked: Yes]`

### Phase 1 — Pipeline d'Ingestion Asynchrone, Flux Inbox & Voix Structurée
- [x] **T1a** — Table `brain_jobs`, worker `asyncio` borné (timeouts, 3 essais, garde `sha256`, reprise au boot sur `processing: pending`) & capture non bloquante `< 1 s`
  `[One-Way] · [Runtime] · [~420 lines / 5 files] · [Seams checked: Yes]`
- [x] **T1b** — Mode **Flux / Inbox** dédié : suivi temps réel des jobs d'extraction, cartes de triage rapide (Valider classement · Déplacer · Composter · Réessayer)
  `[Two-Way] · [Runtime] · [~380 lines / 4 files] · [Seams checked: N/A]`
- [x] **T1c** — Mémo vocal vers note structurée (résumé, tâches `- [ ]` extraites, liens auto) + fiche métadonnées (auteur, date, source) & option **PARA**
  `[Two-Way] · [Runtime] · [~320 lines / 3 files] · [Seams checked: Yes]`

### Phase 2 — Passages Ancrés (`brain_chunks`) & Recherche Cross-Médias
- [x] **T2a** — Découpage sémantique 300–500 tokens avec ancres exactes (`#page=N`, `#t=SS`, `#section`), table `brain_chunks` + FTS5/TF-IDF RRF au niveau passage
  `[Two-Way] · [Runtime] · [~440 lines / 4 files] · [Seams checked: Yes]`
- [x] **T2b** — Cache d'embeddings API Gemini optionnels dans `brain_embeddings` + fusion RRF `numpy` (zéro modèle local)
  `[Two-Way] · [Runtime] · [~240 lines / 3 files] · [Seams checked: N/A]`
- [x] **T2c** — Palette `Ctrl+K` enrichie : résultats par passage ancré avec saut direct à la page PDF ou au timestamp vidéo
  `[Two-Way] · [Runtime] · [~220 lines / 3 files] · [Seams checked: N/A]`

### Phase 3 — Sérendipité en Marge, Jardinier & Synthèse Multi-Sources
- [x] **T3a** — Resurfacing temps réel en marge : pastille passive « N connexions » par paragraphe actif (debounce 2 s) ouvrant les extraits anciens liés
  `[Two-Way] · [Runtime] · [~350 lines / 4 files] · [Seams checked: N/A]`
- [x] **T3b** — Jardinier Patch-Only (`brain_gardener.py`, `brain-gardener-panel.tsx`) : détecteur de contradictions, lot hebdomadaire de 3 notes orphelines (Relier · Fusionner · Composter) et propositions de compost validables en 1 clic
  `[Two-Way] · [Runtime] · [~470 lines / 4 files] · [Seams checked: N/A]`
- [x] **T3c** — Dossier de synthèse multi-sources à la volée : sélection de notes/cours/vidéos → fiche unique avec citations cliquables (`[[Note#page=14]]`, `[[Vidéo#t=405]]`)
  `[Two-Way] · [Runtime] · [~380 lines / 4 files] · [Seams checked: N/A]`

### Phase 4 — Apprentissage Actif (Zoom Progressif, Flashcards SM-2 & Prérequis)
- [x] **T4a** — Résumé progressif natif à 4 niveaux de zoom dans la lecture de note (1 : Brut · 2 : Gras · 3 : Surligné `==...==` · 4 : Synthèse 3 lignes)
  `[Two-Way] · [Runtime] · [~250 lines / 3 files] · [Seams checked: N/A]`
- [x] **T4b** — Moteur Flashcards du coffre (`brain_srs.py` + `<vault>/srs/state.json`), raccourci sélection → carte dans `brain-editor.tsx` & génération IA depuis cours/vidéo
  `[One-Way] · [Runtime] · [~450 lines / 5 files] · [Seams checked: Yes]`
- [x] **T4c** — Mode **Révision** dédié (session SM-2 + mini-quiz d'application) & Graphe de prérequis (tri topologique des liens `depends_on` / `precedes`)
  `[Two-Way] · [Runtime] · [~400 lines / 4 files] · [Seams checked: N/A]`

### Phase 5 — Unification Multimédia, Cartes Riches, Contextes & Entropie
- [x] **T5a** — Horodatages vidéo intelligents (`[t:MM:SS]` cliquables pilotant le lecteur YouTube intégré + bouton « Horodater ») & split-view automatique à l'ouverture d'un média
  `[Two-Way] · [Runtime] · [~340 lines / 3 files] · [Seams checked: N/A]`
- [x] **T5b** — Ingestion avancée de cours (extraction de schémas/figures en images réutilisables dans `assets/`) & archive locale anti-link-rot horodatée (`archived_at`)
  `[Two-Way] · [Runtime] · [~350 lines / 4 files] · [Seams checked: Yes]`
- [x] **T5c** — Cartes de ressources riches (durée/pages, résumé 1 ligne, statut `à voir / en cours / terminé`), vue **Galerie** & sélecteur global de **Modes de contexte** (`Travail · Perso · Recherche · Écriture`)
  `[Two-Way] · [Runtime] · [~410 lines / 5 files] · [Seams checked: N/A]`
- [x] **T5d** — Compteur de consultations hors Git (`brain_views`) & estompage visuel progressif des notes froides non épinglées (Entropie)
  `[Two-Way] · [Runtime] · [~210 lines / 3 files] · [Seams checked: N/A]`

## 4. Journal de Preuves
- **Phase 0 (`T0a` + `T0b`) — 2026-12-01** :
  - Fichiers créés : `docs/adr/0017-deuxieme-cerveau-v3-pipeline-async-chunks-et-apprentissage-actif.md`, `frontend/components/brain-inspector-drawer.tsx`, `frontend/components/brain-sidebar.tsx`, `frontend/components/brain-insert-menu.tsx`, `frontend/components/brain-modes-views.tsx`, `frontend/tests/brain-studio.test.mjs`.
  - Fichiers modifiés : `frontend/components/brain-studio.tsx` (réduit de 1 676 à 1 386 lignes), `frontend/components/brain-studio.module.css`, `plan/2026-12-01/deuxieme-cerveau.md` (clôturé en `TERMINÉ`).
  - Preuves exécutées :
    - `npm --prefix frontend run typecheck` → **PASS (0 error)**.
    - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/components/brain-studio.tsx frontend/components/brain-inspector-drawer.tsx frontend/components/brain-sidebar.tsx frontend/components/brain-insert-menu.tsx frontend/components/brain-modes-views.tsx --max-warnings 0` → **PASS (0 error, 0 warning)**.
    - `npm --prefix frontend test` → **PASS (103 passed, 0 failed)**.
    - `npm --prefix frontend run build` → **PASS**.
- **Phase 1 (`T1a` + `T1b` + `T1c`) — 2026-12-01** :
  - Fichiers créés : `backend/app/brain_jobs.py`, `backend/tests/test_brain_jobs.py`.
  - Fichiers modifiés : `backend/app/brain_index.py` (table `brain_jobs`), `backend/app/brain_triage.py` (`use_para` + `suggested_metadata`), `backend/app/main.py` (`lifespan` worker), `backend/app/routers/brain.py` (`/capture-express/async`, `/jobs`, `/jobs/{id}/retry`), `frontend/lib/brain-api.ts`, `frontend/components/brain-capture-modal.tsx`, `frontend/components/brain-modes-views.tsx`, `frontend/components/brain-analyze-modal.tsx`, `frontend/components/brain-studio.tsx`.
  - Preuves exécutées :
    - `HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_brain_*.py -q -p no:logging` → **PASS (11 passed, 0 failed)**.
    - `npm --prefix frontend run typecheck` → **PASS (0 error)**.
    - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/lib/brain-api.ts frontend/components/brain-capture-modal.tsx frontend/components/brain-modes-views.tsx frontend/components/brain-analyze-modal.tsx frontend/components/brain-studio.tsx --max-warnings 0` → **PASS (0 error, 0 warning)**.
    - `npm --prefix frontend test` → **PASS (103 passed, 0 failed)**.
    - `npm --prefix frontend run build` → **PASS**.
- **Phase 2 (`T2a` + `T2b` + `T2c`) — 2026-12-01** :
  - Fichiers créés : `backend/app/brain_chunks.py`, `backend/tests/test_brain_chunks.py`.
  - Fichiers modifiés : `backend/app/brain_index.py` (tables `brain_chunks` + `brain_chunks_fts` + indexation/purge auto), `backend/app/brain_semantic.py`, `backend/app/brain_jobs.py`, `backend/app/routers/brain.py`, `frontend/lib/brain-api.ts`, `frontend/components/brain-doc-stack.tsx` (saut `#page=N` et `?start=SS`), `frontend/components/brain-command-palette.tsx`, `frontend/components/brain-studio.tsx`.
  - Preuves exécutées :
    - `HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_brain_*.py -q -p no:logging` → **PASS (13 passed, 0 failed)**.
    - `npm --prefix frontend run typecheck` → **PASS (0 error)**.
    - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/lib/brain-api.ts frontend/components/brain-doc-stack.tsx frontend/components/brain-command-palette.tsx frontend/components/brain-studio.tsx --max-warnings 0` → **PASS (0 error, 0 warning)**.
    - `npm --prefix frontend test` → **PASS (103 passed, 0 failed)**.
    - `npm --prefix frontend run build` → **PASS**.
- **Phase 3 (`T3a` + `T3b` + `T3c`) — 2026-12-01** :
  - Fichiers créés : `backend/app/brain_gardener.py`, `backend/app/brain_synthesis.py`, `backend/tests/test_brain_phase3.py`, `frontend/components/brain-margin-resurface.tsx`, `frontend/components/brain-gardener-panel.tsx`, `frontend/components/brain-synthesis-modal.tsx`, `frontend/components/brain-note-web-pane.tsx`.
  - Fichiers modifiés : `backend/app/brain_chunks.py` (`resurface_for_passage`), `backend/app/brain_index.py` (résolution de `_resolve_user_links` sur wikilinks ancrés `#page=N` / `#t=SS`), `backend/app/routers/brain.py` (`/resurface`, `/gardener`, `/gardener/scan`, `/patches/{id}/apply`, `/patches/{id}/dismiss`, `/gardener/merge`, `/synthesize`), `frontend/lib/brain-api.ts`, `frontend/components/brain-editor.tsx` (`onActiveParagraphChange`), `frontend/components/brain-modes-views.tsx` (onglet `Jardinier` dans le Flux), `frontend/components/brain-sidebar.tsx` (bouton `Synthèse`), `frontend/components/brain-studio.tsx` (~1 330 lignes `< 1 450`), `frontend/components/brain-studio.module.css`.
  - Preuves exécutées :
    - `backend/.venv/bin/python -m pytest -o pythonpath=backend -k brain backend/tests -q -p no:logging` → **PASS (15 passed, 0 failed)**.
    - `npm --prefix frontend run typecheck` → **PASS (0 error)**.
    - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/lib/brain-api.ts frontend/components/brain-editor.tsx frontend/components/brain-margin-resurface.tsx frontend/components/brain-gardener-panel.tsx frontend/components/brain-synthesis-modal.tsx frontend/components/brain-note-web-pane.tsx frontend/components/brain-modes-views.tsx frontend/components/brain-sidebar.tsx frontend/components/brain-studio.tsx --max-warnings 0` → **PASS (0 error, 0 warning)**.
    - `npm --prefix frontend test` → **PASS (103 passed, 0 failed)**.
    - `npm --prefix frontend run build` → **PASS**.
- **Phase 4 (`T4a` + `T4b` + `T4c`) — 2026-12-01** :
  - Fichiers créés : `backend/app/brain_srs.py`, `backend/tests/test_brain_phase4.py`, `frontend/components/brain-zoom-reader.tsx`, `frontend/components/brain-srs-review-panel.tsx`.
  - Fichiers modifiés : `backend/app/brain_io.py` (restauration `srs/state.json` à l'import ZIP), `backend/app/routers/brain.py` (`/srs`, `/srs/review`, `/notes/{id}/flashcards`, `/srs/quiz`, `/prerequisites`, `/notes/{id}/zoom-summary`), `frontend/lib/brain-api.ts`, `frontend/components/brain-editor.tsx` (coloration `==concept==`, commandes `/flashcard` et `/prereq`, boutons de sélection `Surligner / Cloze` & `Carte Q/R`), `frontend/components/brain-modes-views.tsx` (4 onglets dans Révision : `Cartes SM-2`, `Mini-Quiz`, `Prérequis`, `Maturation`), `frontend/components/brain-studio.tsx` (~1 388 lignes `< 1 450`), `frontend/components/brain-studio.module.css`.
  - Preuves exécutées :
    - `backend/.venv/bin/python -m pytest -o pythonpath=backend -k brain backend/tests -q -p no:logging` → **PASS (17 passed, 0 failed)**.
    - `npm --prefix frontend run typecheck` → **PASS (0 error)**.
    - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/lib/brain-api.ts frontend/components/brain-editor.tsx frontend/components/brain-zoom-reader.tsx frontend/components/brain-srs-review-panel.tsx frontend/components/brain-modes-views.tsx frontend/components/brain-studio.tsx --max-warnings 0` → **PASS (0 error, 0 warning)**.
    - `npm --prefix frontend test` → **PASS (103 passed, 0 failed)**.
    - `npm --prefix frontend run build` → **PASS**.
- **Phase 5 (`T5a` + `T5b` + `T5c` + `T5d`) — 2026-12-01** :
  - Fichiers créés : `frontend/components/brain-gallery-view.tsx`, `backend/tests/test_brain_phase5.py`.
  - Fichiers modifiés : `backend/app/brain_index.py` (table `brain_views` hors Git + `record_note_view` + `entropy_opacity` + `cover_url` / `media_status` / `archived_at`), `backend/app/brain_io.py` (`extract_pdf_figures_to_assets`, `save_anti_link_rot_copy`, `update_note_attachment_status`), `backend/app/brain_jobs.py` (`save_anti_link_rot_copy` sur `url_capture`), `backend/app/routers/brain.py` (`GET /notes/{id}` + `PATCH /notes/{id}/attachment-status`), `frontend/lib/brain-api.ts` (`extractBrainNoteDocs`, `patchBrainAttachmentStatus`), `frontend/components/brain-editor.tsx` (décoration et clic `[t:MM:SS]` / `[MM:SS]` + commande `/timestamp`), `frontend/components/brain-insert-menu.tsx` (`Horodater la vidéo`), `frontend/components/brain-doc-stack.tsx` (cartes riches + badge `Archive` + sélecteur `à voir / en cours / terminé`), `frontend/components/brain-sidebar.tsx` (opacité d'entropie), `frontend/components/brain-studio.tsx` (~1 412 lignes `< 1 450`, split-view auto média, vue `Galerie`, `BrainContextSwitcher`), `frontend/components/brain-studio.module.css`.
  - Preuves exécutées :
    - `backend/.venv/bin/python -m pytest -o pythonpath=backend -k brain backend/tests -q -p no:logging` → **PASS (19 passed, 0 failed)**.
    - `npm --prefix frontend run typecheck` → **PASS (0 error)**.
    - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/lib/brain-api.ts frontend/components/brain-editor.tsx frontend/components/brain-insert-menu.tsx frontend/components/brain-doc-stack.tsx frontend/components/brain-gallery-view.tsx frontend/components/brain-sidebar.tsx frontend/components/brain-studio.tsx --max-warnings 0` → **PASS (0 error, 0 warning)**.
    - `npm --prefix frontend test` → **PASS (103 passed, 0 failed)**.
    - `npm --prefix frontend run build` → **PASS**.

## 5. Statut Final
**TERMINÉ** — Toutes les tranches `T0a` → `T5d` ont été livrées, testées et vérifiées sans aucune dépendance IA locale.
