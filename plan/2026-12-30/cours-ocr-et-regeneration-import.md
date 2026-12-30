# Plan — Studio Cours : Visualisation de l'OCR par document importé & Régénération fiable (HTML + Condensé) à l'import

- **Créé le** : 2026-12-30
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
L'utilisateur souhaite trois améliorations dans le **Studio Cours (Flashback)** :
1. **Voir l'OCR généré sur un document importé** (PDF, image, binaire) directement depuis la visionneuse des documents du cours (`Document original` / `Côte-à-côte`), afin de vérifier le texte extrait par l'OCR pour chaque document individuellement.
2. **Garantir que l'import d'un nouveau document dans un cours régénère systématiquement le HTML illustré (`styled_html`) ET le condensé IA (`ai_digest_markdown`)** — sans race condition en import mono- ou multi-fichiers, sans perte de `target_language`, et avec rafraîchissement automatique et visible dans l'interface utilisateur.
3. **Classer et ranger les documents d'un cours multi-documents par ordre et par niveau d'importance** (`primary` Principal · `standard` Standard · `secondary` Complémentaire) afin que cet ordre et cette hiérarchie pilotent directement la recompilation, la synthèse IA du cours HTML et le condensé IA (donc tous les ateliers dérivés).

### Critères de succès mesurables
- Sur tout document importé (`pdf`, `image`, `other`) dans `OriginalSourceViewer`, l'utilisateur peut basculer entre **Document**, **OCR généré** (avec sous-bascule **Rendu formaté** `RichMarkdownMath` ↔ **Texte brut** + bouton **Copier** + compteur de mots) et **Côte à côte** (hors mode compact/étroit), ainsi que déplier l'OCR de chaque carte en vue **Tous (N)**.
- L'ajout d'un document unique (fichier, URL, YouTube) ou d'un lot multi-fichiers dans un cours existant (`target_course_id != None`) met en file **une seule** régénération complète (`regenerate_course_full`) à la fin de l'ingestion, sans gaspillage d'appel condensé intermédiaire, propage `target_language` et le titre résolu, et produit un `styled_html` et un `ai_digest_markdown` à jour (y compris en mode démo / repli sans perte).
- Côté frontend, `BackgroundJobsStore.syncIngestionJobs` ne perd plus aucune synchronisation déclenchée pendant un appel déjà en vol (`inboxSyncPending`), et `StudioShell` suit et rafraîchit automatiquement le cours (`styled_html` + `ai_digest` + `documents`) dès la fin de `regenerate_course_full`, même après changement d'onglet.

## 2. Décisions Validées (One-Way Doors)
- **Zéro migration DB** : `fb_course_documents.markdown_content` contient déjà l'OCR généré de chaque document importé et est déjà exposé par `GET /api/flashback/courses/{course_id}` (`documents[].markdown_content`). `fb_courses.styled_html` et `fb_courses.ai_digest_markdown` existent déjà.
- **Rétro-compatibilité totale** : aucun changement cassant sur les schémas API existants.

## 3. Deltas de Spécification (`specs/07-learning-studios.md`)

### ADDED
- **[Visualisation OCR par document importé — `OriginalSourceViewer`]** : Pour tout document importé de type `pdf`, `image` ou `other`, la visionneuse `OriginalSourceViewer` expose une bascule de vue par document (**Document** par défaut · **OCR généré** · **Côte à côte** sur affichage non compact), une sous-bascule **Rendu formaté** (`RichMarkdownMath`) ↔ **Texte brut** (`<pre>` monospace), un bouton **Copier l'OCR** et un compteur de mots. Si `markdown_content` est vide, un état vide explicite (*« Aucun texte OCR extrait pour ce document. »*) est affiché. En vue **Tous (N)**, chaque carte `pdf`/`image`/`other` dispose d'un panneau dépliable indépendant **Voir l'OCR**. En repli hérité sans tableau `documents`, `CourseTripleViewer` transmet `activeCourse.ocr_markdown` comme `fallbackOcrMarkdown`.
- **[Synchronisation fiable des jobs d'arrière-plan — `BackgroundJobsStore`]** : Si `syncIngestionJobs()` est invoqué alors qu'une requête est déjà en cours (`inboxSyncInFlight`), un drapeau `inboxSyncPending` déclenche automatiquement une resynchronisation immédiate à la fin du vol courant, empêchant l'arrêt prématuré du polling Inbox juste après l'enfilement automatique d'un job `regenerate_course_full`.
- **[Classement et importance des documents d'un cours — zéro migration DB]** : Chaque `CourseDocument` stocke son ordre dans `position` (`0..N-1`) et son niveau d'importance dans `section_meta_json["importance"]` (`"primary" | "standard" | "secondary"`, défaut `"standard"`), exposé en champ `importance` par `list_course_documents_with_source_meta`. L'endpoint `PATCH /api/flashback/courses/{course_id}/documents/order` (cloisonné `user_id` → `404`, validation stricte des `doc_id` appartenant au cours → `400/422`) persiste l'ordre et l'importance, recompile immédiatement le cours et (si `regenerate=true`, défaut) met en file `regenerate_course_full`. `course_rewriter` injecte le rang et la consigne de priorité (`primary` = pilier structurant, `standard` = continuité, `secondary` = complément synthétique) lors de la réécriture HTML et du calcul du condensé IA. Côté UI, un panneau Sprout `CourseDocumentsOrderPanel` accessible depuis la barre des documents (`OriginalSourceViewer`) permet de réordonner (drag & drop + boutons `↑`/`↓`), de choisir l'importance (`Principal` · `Standard` · `Complément`) et d'appliquer avec régénération automatique.

### MODIFIED
- **[Ingestion dans un cours existant & lot multi-fichiers — `SourceIngestionPipeline` & `course_synthesizer`]** :
  - *Ancien comportement* : En import dans un cours existant (`target_course_id != None`), `run_for_source` calculait inutilement un `precomputed_digest` non utilisé ; en lot multi-fichiers (`run_for_source_batch`), `enqueue_course_full_regeneration` était déclenché dès le 1er document du lot ; `run_full_course_regeneration_job` passait `target_language=None` à `generate_course_ai_digest` ; et le frontend `StudioShell` ne relançait pas le suivi du job `regenerate_course_full` après `CourseAppendDialog` et ignorait le rafraîchissement si l'utilisateur avait changé de cours.
  - *Nouveau comportement* :
    1. `run_for_source(..., defer_regeneration=False)` ne calcule `precomputed_digest` que lors de la création d'un nouveau cours (`target_course_id is None`).
    2. `run_for_source_batch` passe `defer_regeneration=True` à chaque document du lot et appelle `enqueue_course_full_regeneration(..., trigger_reason="auto_append_batch")` **une seule fois** à la fin du lot lorsque le cours contient au moins un document ajouté, puis réveille le worker (`wake_flashback_worker()`).
    3. `run_full_course_regeneration_job` capture et propage `course.target_language` ainsi que le titre résolu (`parsed_h1 or fallback_ai_title or course_title_snapshot`) vers `generate_course_ai_digest`, garantissant la mise à jour conjointe de `styled_html` et `ai_digest_markdown` (y compris sur le chemin de repli `recompile_course_from_documents`).
    4. Dans `StudioShell`, `CourseAppendDialog.onCourseUpdated` déclenche immédiatement `backgroundJobsStore.syncIngestionJobs()` + `ensureInboxPolling()` avec une notification explicite de régénération HTML & condensé en cours, et la complétion d'un job `regenerate_course_full` rafraîchit systématiquement le cours (`hydrateWorkspace` + `refreshCourseDetail`).

### REMOVED
- Aucune règle ni fonctionnalité retirée.

## 4. Découpage & Suivi des Tranches
- [x] **T1 — Backend : Régénération complète HTML + Condensé fiable à l'import (mono & batch)**
  `[Two-Way] · [Runtime] · [~110 lines / 3 files] · [Seams checked: Yes]`
  - Fichiers : `backend/app/flashback/ingestion/pipeline.py`, `backend/app/flashback/course_synthesizer.py`, `backend/app/flashback/course_rewriter.py`, `backend/tests/test_flashback_import_ocr_regen.py`.
- [x] **T2 — Backend : Classement & Importance des documents d'un cours (`PATCH /documents/order` + pondération `course_rewriter`)**
  `[Two-Way] · [Runtime] · [~140 lines / 4 files] · [Seams checked: Yes]`
  - Fichiers : `backend/app/flashback/course_documents_service.py`, `backend/app/flashback/course_rewriter.py`, `backend/app/flashback/course_synthesizer.py`, `backend/app/flashback/routers/workspace_router.py`, `backend/tests/test_flashback_import_ocr_regen.py`.
- [x] **T3 — Frontend : Visualisation OCR par doc + Panneau Classement/Importance + Suivi régénération fiable**
  `[Two-Way] · [Runtime] · [~320 lines / 6 files] · [Seams checked: Yes]`
  - Fichiers : `frontend/lib/flashback/courseDocuments.ts`, `frontend/lib/flashback/backgroundJobsStore.ts`, `frontend/components/flashback/CourseDocumentsOrderPanel.tsx`, `frontend/components/flashback/OriginalSourceViewer.tsx`, `frontend/components/flashback/OriginalSourceViewer.module.css`, `frontend/components/flashback/CourseTripleViewer.tsx`, `frontend/components/flashback/StudioShell.tsx`, `frontend/tests/flashback-ocr-and-regen.test.mjs`.

## 5. Journal de Preuves
- Backend : `cd backend && .venv/bin/python -m pytest tests/test_flashback_import_ocr_regen.py tests/test_flashback_t2_ingestion_workspace.py -q` → **`11 passed`** (`0` échec).
- Frontend :
  - `cd frontend && npm run typecheck` (`tsc --noEmit`) → **0 erreur**.
  - `npx eslint --max-warnings 0 lib/flashback/courseDocuments.ts lib/flashback/backgroundJobsStore.ts components/flashback/CourseDocumentsOrderPanel.tsx components/flashback/OriginalSourceViewer.tsx components/flashback/CourseTripleViewer.tsx components/flashback/StudioShell.tsx` → **0 erreur / 0 warning**.
  - `node --test tests/flashback-ocr-and-regen.test.mjs tests/flashback-ergonomie.test.mjs tests/flashback-oscours.test.mjs` → **`17/17 pass`**.

## 6. Prochaine Tranche
Aucune — plan terminé et fusionné dans `specs/07-learning-studios.md`.
