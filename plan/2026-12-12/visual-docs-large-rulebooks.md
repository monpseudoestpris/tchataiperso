# Plan — Documents Illustrés : Livres de Règles Grand Format (250–400 pages, type Blood Bowl)

- **Créé le** : 2026-12-12
- **Statut** : TERMINÉ

---

## 1. Demande & Objectif Vérifiable

**Intention** : Permettre l'ingestion fiable, économique, résiliente (sans timeout ni pic RAM) et l'interrogation de haute précision (type arbitre de jeu avec schémas WebP, renvois croisés et Errata/FAQ) de livres de règles illustrés lourds (**250 à 400 pages**, **jusqu'à 150 Mo**, **200 à 400 illustrations/tableaux**, VO ou VF).

**Points critiques identifiés lors de la contre-analyse du code existant** :
1. **Multiplication réseau & pic RAM** : `extract_visual_ocr_pages` (`backend/app/visual_documents.py:440`) ré-encodait l'intégralité du PDF en base64 à *chaque* lot de 4 pages (~6,7 Go envoyés sur 250 pages) et `create_visual_doc` lisait tout l'upload en `bytes` RAM. → **Correctif** : écriture streaming par blocs de `64 KiB` sur disque (`_source.pdf`), découpage `pypdf` en sous-PDF réels de 8 pages (auto-subdivisés à 4/2/1 pages si un lot dépasse `24 Mo`) et **remapping strict des index** (`global_index = batch_start + local_index`, car Mistral OCR numérote chaque sous-PDF à partir de `0`).
2. **Contention `_PDF_RENDER_LOCK` & arrêt coopératif** : rendre 400 pages d'un seul tenant sous `_PDF_RENDER_LOCK` bloquerait tout autre PDF pendant ~45 s. → **Correctif** : rendu `pypdfium2` par micro-lots de 8 pages relâchant le verrou entre chaque lot et vérifiant l'annulation coopérative.
3. **Rétrocompatibilité API/Tests & Anti-boucle financière au redémarrage** : conserver `async_ingest: bool = Form(False)` par défaut sur `POST /api/visual-docs` (`201 Created` synchrone préservé pour 100 % des tests existants et petits livrets API) tandis que l'UI envoie `async_ingest=true` (`202 Accepted` immédiat + job de fond). Au redémarrage serveur (`lifespan`) ou lors de `POST /api/system/prepare-shutdown`, tout job en vol passe en `ingest_status = "paused"` (jamais de relance automatique infinie consommant des crédits Mistral/VLM sur un PDF problématique ; reprise explicite via `POST /api/visual-docs/{id}/resume` repartant du dernier `_ingest_checkpoint.json`).
4. **Couture Sync/Async du contexte LLM (`context.py`)** : `build_context` est synchrone. → **Correctif** : le pré-routage par petit modèle sur le Sommaire (`route_visual_doc_pages_via_toc`, timeout strict `4.5 s`) s'exécute en amont async dans `routers/messages.py` et `jarvis.py`, injectant `_routed_pages` et `_routed_keywords` (synonymes bilingues VO/VF) dans le payload transmis au moteur synchrone pur `visual_doc_retrieval.py` (avec repli 0 erreur sur BM25 + Sommaire + renvois `[p. X]` en mode démo, test unitaire ou timeout).
5. **Plafond d'édition & Gel DOM Frontend sur 250+ pages** : `UpdateVisualDocumentRequest.compiled_markdown` plafonnait à `2_000_000` car. (`schemas.py:1832`) → relevé à `5_000_000`. Dans `VisualDocModal`, `<ReactMarkdown>` rendait tout `compiled_markdown` (~1 Mo / >15 000 nœuds DOM) d'un bloc sur l'onglet « Markdown compilé » → pagination par tranches de 25 pages au-delà de 40 pages (et paliers de 60 vignettes sur les grilles « Pages » / « Schémas »), tandis que `VisualDocBookReader` (déjà O(1) avec 2 pages montées) reçoit un tiroir **Sommaire & Recherche plein texte**.

---

## 2. Deltas de Spécification (`specs/08-creative-studios-media.md` & `specs/00-architecture.md`)

> Relire ce fichier depuis le disque après validation/édition utilisateur avant d'écrire les tests et le code, puis fusionner dans `specs/08-creative-studios-media.md` et `specs/00-architecture.md` une fois toutes les tranches vérifiées.

### `MODIFIED` — Bornes, Upload Streaming & Découpage Mistral OCR (`specs/08-creative-studios-media.md`)
- `MAX_VISUAL_DOC_PAGES` passe de `150` à `400` (`422` au-delà).
- `MAX_VISUAL_DOC_UPLOAD_MB = 150` (`413` au-delà), streamé sur disque par blocs de `64 KiB` ; `proxyClientMaxBodySize` dans `frontend/next.config.ts` passe de `"45mb"` à `"160mb"`.
- `UpdateVisualDocumentRequest.compiled_markdown` accepte jusqu'à `5_000_000` caractères.
- Découpage PDF Mistral OCR (`visual_doc_pdf_batches.py`) : lots de `MAX_OCR_BATCH_PAGES = 8` pages extraits en sous-PDF autonomes via `pypdf` (auto-réduits à 4/2/1 pages si > `24 MiB`), exécutés avec `Semaphore(3)`, `2` tentatives sur erreur transitoire (`429`/`5xx`/timeout) et remapping `global_index = start + local_index`.
- Paramètre `vision_mode` (`"smart" | "all" | "none"`, défaut `"smart"`, rétrocompatible avec `enrich_vision: bool`) : `100 %` des figures restent découpées en WebP avec leur annotation Mistral OCR (`RulebookFigureAnnotation` enrichie de `visual_role`), mais en mode `"smart"` seuls les visuels fonctionnels (`diagram`, `table`, `component`, `example`) déclenchent un appel VLM `_enrich_figure_with_vision`, en ignorant les illustrations purement décoratives (`decorative`).

### `ADDED` — Ingestion Asynchrone à Checkpoints, Reprise & Cycle de Vie (`specs/08-creative-studios-media.md` & `specs/00-architecture.md`)
- Migration Alembic `0049_add_visual_doc_ingest_and_toc.py` (révisant `0048_add_visual_doc_qa_memory`) + DDL idempotent dans `db_bootstrap.py` ajoutant sur `visual_documents` :
  - `ingest_status VARCHAR(24) NOT NULL DEFAULT 'ready'` (`queued | rendering | ocr | vision | translating | ready | paused | failed`)
  - `ingest_stage VARCHAR(32) NOT NULL DEFAULT ''`
  - `ingest_done INTEGER NOT NULL DEFAULT 0`
  - `ingest_total INTEGER NOT NULL DEFAULT 0`
  - `ingest_error TEXT NOT NULL DEFAULT ''`
  - `vision_mode VARCHAR(16) NOT NULL DEFAULT 'smart'`
  - `toc_index JSON NOT NULL DEFAULT '[]'`
- `POST /api/visual-docs` avec `async_ingest=true` valide les entrées, écrit `_source.pdf` dans le dossier du document, crée l'enregistrement `VisualDocument` (`ingest_status="queued"`) et retourne `202 Accepted` en < 1 s. Avec `async_ingest=false` (défaut API bas niveau), le comportement synchrone `201 Created` est intégralement préservé.
- Checkpoints atomiques `_ingest_checkpoint.json` par lot de pages OCR, par figure Vision et par page traduite, **sans jamais maintenir de session/transaction SQL ouverte pendant un appel HTTP externe**. `_source.pdf` est conservé tant que `ingest_status != "ready"` puis supprimé une fois `ready`.
- `POST /api/visual-docs/{id}/resume` (`current_user`, `202 Accepted`) relance un document `paused` ou `failed` depuis son dernier checkpoint sans repayer les lots déjà validés (`404` si autre utilisateur, `409` si déjà en cours ou `ready`).
- Gardes de concurrence : `POST /{id}/translate` et `POST /{id}/share-family` retournent `409 Conflict` tant que `ingest_status` est actif (`queued | rendering | ocr | vision | translating`). `DELETE /{id}` annule coopérativement la tâche en cours avant suppression BDD + disque.
- Cycle de vie (`main.py` & `POST /api/system/prepare-shutdown`) : `visual_doc_jobs.cancel_all(timeout_seconds=5.0)` interrompt proprement les ingestions actives et les bascule en `paused` ; au démarrage (`lifespan`), toute ligne restée en statut actif après un arrêt brutal est basculée en `paused`.

### `ADDED` — Moteur RAG « Livre de Règles » (`visual_doc_retrieval.py`) (`specs/08-creative-studios-media.md`)
- Index structurel `toc_index` généré déterministement à la compilation/traduction (et calculé à la volée en secours pour les documents existants où `toc_index` est vide) : titres `# / ## / ###`, intitulés de tableaux Markdown, titres courts des schémas et pages cibles des renvois internes (`p. X`, `page X`).
- Pour tout document tenant dans le budget complet ou Hybride Niveau 1 (ex. livrets ≤ ~45 pages), le comportement existant `100 % des pages` est conservé à l'identique.
- Pour les grands ouvrages dépassant le budget Hybride Niveau 1 (ex. 250–400 pages) :
  1. Injection systématique de l'en-tête, des **ressources complémentaires avec bannière de priorité explicite pour les Errata / FAQ** sur le livre de base, et du **Sommaire & Index complet du livre** (`[p. 1]` à `[p. N]`).
  2. Pré-routage asynchrone optionnel (`route_visual_doc_pages_via_toc`, modèle rapide `web_search_decision_model` / `summary_model`, `timeout=4.5 s`, `max_tokens=180`) lisant uniquement le Sommaire + la question pour suggérer `{pages, keywords}` (incluant les équivalents bilingues VO/VF). Repli silencieux immédiat en cas de timeout, erreur ou `demo_mode`.
  3. Sélection de pages par **BM25 (`k1=1.5, b=0.75`)** pondéré (titres & en-têtes de tableaux `×2.5`, titres de figures `×1.5`, bonus pages routées & références explicites `[p. N]`), suivie d'une **expansion `p-1 / p+1`** et d'un **suivi automatique à 1 saut des renvois internes `[p. X]`** détectés dans les meilleures pages (jusqu'à 6 pages référencées).
  4. Double niveau de légendes : descriptions anatomiques intégrales sur le noyau des pages les plus pertinentes (~18–25 pages) et légendes condensées (`_compact_page_figure_alts`) sur les pages de voisinage/renvois, en préservant `100 %` des URLs `/api/docs/<slug>/...webp`.

### `ADDED` — Ergonomie Grand Format dans l'UI (`VisualDocModal`, `VisualDocGallery`, `VisualDocBookReader`)
- Progression d'ingestion temps réel (polling léger `2,5 s` actif uniquement lorsqu'un document est en cours, arrêté proprement au démontage) + bouton **« Reprendre l'ingestion »** sur statut `paused`/`failed` + sélecteur de mode Vision (`smart` par défaut).
- Tiroir **Sommaire & Recherche plein texte** dans `VisualDocBookReader` (navigation par chapitres/tableaux, recherche instantanée multi-pages avec extraits et saut direct au folio `[p. N]`).
- Pagination anti-gel DOM de l'onglet « Markdown compilé » par tranches de 25 pages pour les documents > 40 pages, et affichage par paliers de 60 éléments sur les grilles « Pages » et « Schémas ».

### Critères d'Acceptation Vérifiables
- [x] Un PDF jusqu'à `400` pages et `150 Mo` est découpé en sous-PDF réels par `visual_doc_pdf_batches.py` avec remapping exact des index `global_index = start + local_index`, tandis qu'un PDF > `400` pages ou > `150 Mo` est rejeté (`422` / `413`).
- [x] En mode `vision_mode="smart"`, toutes les figures restent découpées en WebP, mais les illustrations `decorative` ne déclenchent aucun appel `_enrich_figure_with_vision` (les schémas/tableaux/plateaux/exemples sont enrichis).
- [x] `POST /api/visual-docs` avec `async_ingest=true` retourne `202 Accepted` avec `ingest_status="queued"` ; une interruption ou erreur en cours de route laisse le document en `paused`/`failed` avec checkpoint disque, et `POST /api/visual-docs/{id}/resume` (`202`) achève l'ingestion sans repayer les lots OCR déjà validés puis supprime `_source.pdf` une fois `ready`.
- [x] `POST /api/visual-docs/{id}/resume` retourne `404` pour un autre utilisateur (`user_id`), `409` sur `translate`/`share-family` pendant une ingestion active, et `POST /api/system/prepare-shutdown` bascule les ingestions actives en `paused`.
- [x] Sur un livret simulé de 250 pages type *Blood Bowl*, `build_visual_docs_context` injecte le Sommaire permanent, applique la priorité Errata/FAQ, suit au moins 1 saut de renvoi interne `[p. X]`, résiste à un timeout du routeur petit modèle (repli BM25) et préserve 100 % des balises `.webp` intactes (sans régression sur le mode hybride ≤ 40 pages).
- [x] Le frontend compile sans erreur (`npx tsc --noEmit`, `npx eslint`), les tests frontend `node --test` passent, la pagination anti-gel DOM de « Markdown compilé » (> 40 pages) et le tiroir Sommaire/Recherche de la Liseuse 3D fonctionnent.

---

## 3. Décisions Validées (One-Way Doors)

1. **Plafonds** : `400 pages` max / `150 Mo` max upload (`160mb` proxy Next.js) / `5 Mo` texte Markdown éditable.
2. **Ingestion** : Asynchrone à checkpoints disque + reprise (`/resume`) + bascule `paused` au shutdown/redémarrage, avec rétrocompatibilité synchrone (`async_ingest=False` par défaut API).
3. **Vision & Retrieval** : Filtrage Vision `smart` par défaut (ignore les artworks décoratifs, enrichit schémas/tableaux/plateaux/exemples) + Retrieval **Option A** (Sommaire permanent + pré-routage petit modèle `4.5 s` + BM25 + suivi 1-saut des renvois `[p. X]` + priorité Errata/FAQ).

---

## 4. Découpage & Suivi des Tranches

- [x] **T1 — Découpage PDF par sous-lots réels, upload streaming 150 Mo / 400 pages & filtrage Vision `smart`**
  `[One-Way] · [Runtime] · [~320 lines / 5 files] · [Seams checked: Yes]`
  - Nouveau module Sprout `backend/app/visual_doc_pdf_batches.py`, mises à jour ciblées de `backend/app/visual_documents.py`, `backend/app/routers/visual_docs.py`, `backend/app/schemas.py`, `frontend/next.config.ts`.
  - Tests dans `backend/tests/test_visual_doc_large_rulebooks.py` + non-régression `backend/tests/test_visual_documents.py`.

- [x] **T2a — Schéma BDD (`0049`) & moteur Sprout `visual_doc_jobs.py` (checkpoints disque & reprise sans transaction ouverte)**
  `[One-Way] · [Runtime] · [~340 lines / 5 files + migration] · [Seams checked: Yes]`
  - `backend/migrations/versions/0049_add_visual_doc_ingest_and_toc.py`, `backend/app/models.py`, `backend/app/db_bootstrap.py`, `backend/app/visual_doc_jobs.py`, `backend/app/serializers.py`.
  - Tests unitaires du worker, des checkpoints par lot, de la reprise après erreur et de la purge `_source.pdf` une fois `ready`.

- [x] **T2b — Branchement routes async (`202 Accepted`, `/resume`, gardes `409`) & cycle de vie serveur (`main.py`, `prepare-shutdown`)**
  `[Two-Way] · [Runtime] · [~160 lines / 3 files] · [Seams checked: Yes]`
  - `backend/app/routers/visual_docs.py`, `backend/app/main.py`, `backend/app/routers/system.py`.
  - Tests d'intégration HTTP (`202`, `/resume`, isolation BOLA `404`, garde `409` sur `translate`/`share-family`, `DELETE` annulant un job actif, `prepare-shutdown` basculant en `paused`).

- [x] **T3 — Moteur RAG « Livre de Règles » (`visual_doc_retrieval.py`) : Sommaire permanent, routage petit modèle, BM25, renvois `[p. X]` & priorité Errata**
  `[Two-Way] · [Runtime] · [~390 lines / 5 files] · [Seams checked: Yes]`
  - Nouveau module Sprout `backend/app/visual_doc_retrieval.py`, branchements légers dans `backend/app/visual_documents.py`, `backend/app/routers/visual_docs.py`, `backend/app/routers/messages.py`, `backend/app/jarvis.py`.
  - Tests sur un livret simulé de 250 pages type *Blood Bowl* (renvois croisés entre règles et compétences, synonymes VO/VF, timeout routeur → repli BM25, priorité Errata/FAQ, intégrité 100 % URLs `.webp` et non-régression 40 pages hybride).

- [x] **T4a — Frontend Ingestion Grand Format : upload async, suivi temps réel, bouton « Reprendre » & mode Vision `smart`**
  `[Two-Way] · [Runtime] · [~280 lines / 4 files] · [Seams checked: Yes]`
  - `frontend/lib/api.ts`, nouveau composant `frontend/components/visual-doc-ingest-progress.tsx`, `frontend/components/visual-doc-gallery.tsx`, `frontend/components/visual-doc-modal.tsx`.
  - Vérification `npx tsc --noEmit` et `npx eslint`.

- [x] **T4b — Liseuse 3D & Fiche Détail 250–400 pages : tiroir Sommaire & Recherche plein texte + pagination anti-freeze DOM & fusion `specs/`**
  `[Two-Way] · [Runtime] · [~340 lines / 4 files] · [Seams checked: Yes]`
  - Nouveau composant `frontend/components/visual-doc-book-toc-drawer.tsx`, `frontend/components/visual-doc-book-reader.tsx`, `frontend/components/visual-doc-book-reader.module.css`, `frontend/components/visual-doc-modal.tsx`.
  - Tests frontend (`node --test`), `npx tsc --noEmit`, `npx eslint`, fusion des deltas dans `specs/08-creative-studios-media.md` & `specs/00-architecture.md`, mise à jour finale `HANDOFF.md`.

---

## 5. Journal de Preuves

- **T1 (`2026-12-12`)** :
  - Fichiers créés/modifiés : `backend/app/visual_doc_pdf_batches.py`, `backend/app/visual_documents.py`, `backend/app/routers/visual_docs.py`, `backend/app/schemas.py`, `frontend/next.config.ts`, `backend/tests/test_visual_doc_large_rulebooks.py`.
  - Commandes exécutées : `cd backend && PYTHONPATH=. .venv/bin/pytest tests/test_visual_doc_large_rulebooks.py` (`6 passed`) + run préalable `tests/test_visual_documents.py tests/test_visual_doc_qa.py` (`20 passed`).
- **T2a (`2026-12-12`)** :
  - Fichiers créés/modifiés : `backend/migrations/versions/0049_add_visual_doc_ingest_and_toc.py`, `backend/app/models.py`, `backend/app/db_bootstrap.py`, `backend/app/serializers.py`, `backend/app/visual_doc_jobs.py`, `backend/tests/test_visual_doc_large_rulebooks.py`.
  - Commandes exécutées : `cd backend && PYTHONPATH=. .venv/bin/pytest tests/test_visual_doc_large_rulebooks.py` (`8 passed` incluant checkpoint/reprise sans double appel et `upgrade -> downgrade -> upgrade` `0049`).
- **T2b (`2026-12-12`)** :
  - Fichiers modifiés : `backend/app/routers/visual_docs.py`, `backend/app/main.py`, `backend/app/routers/system.py`, `backend/tests/test_visual_doc_large_rulebooks.py`.
  - Commandes exécutées : `cd backend && PYTHONPATH=. .venv/bin/pytest tests/test_visual_doc_large_rulebooks.py tests/test_shutdown.py tests/test_visual_documents.py` (`30 passed`).
- **T3 (`2026-12-12`)** :
  - Fichiers créés/modifiés : `backend/app/visual_doc_retrieval.py`, `backend/app/visual_documents.py`, `backend/app/routers/visual_docs.py`, `backend/app/routers/messages.py`, `backend/app/jarvis.py`, `backend/tests/test_visual_doc_large_rulebooks.py`.
  - Commandes exécutées : `cd backend && PYTHONPATH=. .venv/bin/pytest tests/test_visual_doc_large_rulebooks.py` (`11 passed`) + run préalable `tests/test_visual_documents.py tests/test_visual_doc_qa.py tests/test_shutdown.py` (`23 passed`).
- **T4a (`2026-12-12`)** :
  - Fichiers créés/modifiés : `frontend/lib/api.ts`, `frontend/components/visual-doc-ingest-progress.tsx`, `frontend/components/visual-doc-gallery.tsx`, `frontend/components/visual-doc-modal.tsx`.
  - Commandes exécutées : `cd frontend && npx tsc --noEmit && npx eslint components/visual-doc-ingest-progress.tsx components/visual-doc-gallery.tsx components/visual-doc-modal.tsx lib/api.ts` (`0 erreur`).
- **T4b (`2026-12-12`)** :
  - Fichiers créés/modifiés : `frontend/lib/visual-doc-book-nav.ts`, `frontend/components/visual-doc-book-toc-drawer.tsx`, `frontend/components/visual-doc-book-reader.tsx`, `frontend/components/visual-doc-book-reader.module.css`, `frontend/components/visual-doc-modal.tsx`, `frontend/tests/visual-doc-large-book.test.mjs`, `specs/08-creative-studios-media.md`, `specs/00-architecture.md`.
  - Commandes exécutées :
    - `cd frontend && npx tsc --noEmit && npx eslint lib/api.ts lib/visual-doc-book-nav.ts components/visual-doc-ingest-progress.tsx components/visual-doc-book-toc-drawer.tsx components/visual-doc-book-reader.tsx components/visual-doc-gallery.tsx components/visual-doc-modal.tsx && node --test tests/visual-doc-markdown.test.mjs tests/visual-doc-large-book.test.mjs` (`0 erreur`, `8/8 pass`).
    - `cd backend && PYTHONPATH=. .venv/bin/pytest tests/test_visual_doc_large_rulebooks.py tests/test_visual_documents.py tests/test_visual_doc_qa.py tests/test_shutdown.py` (`34 passed`).

---

## 6. Prochaine Tranche

Aucune (plan **TERMINÉ**).
