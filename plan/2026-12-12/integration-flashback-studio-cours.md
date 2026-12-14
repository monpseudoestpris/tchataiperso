# Plan — Intégration Complète de Flashback (flash2) dans le Studio Cours & Révision de clAIr

- **Créé le** : `2026-12-12`
- **Statut** : `TERMINÉ`

---

## 1. Demande & Objectif Vérifiable

**Intention** : Remplacer l'actuel Studio « Cours & Révision » (`CourseStudioModal`, `/studio/learn` & alias `/studio/study`) de **clAIr** par l'expérience complète d'apprentissage IA **Flashback (`flash2`)** intégrée nativement dans `clair-api`, `clair-db` et `clair-web` (zéro conteneur Docker supplémentaire, même session/auth/famille, même routage Vertex AI & `ApiKeyVault`), tout en y greffant les exclusivités pédagogiques de clAIr (**Mode Réciter 10×10 vocal/écrit**, **Backup ZIP intégral**, **4 ponts inter-studios Tchat / Famille / Deuxième Cerveau / Documents Illustrés**), la **migration automatique sans perte** des cours/cartes SM-2 existants de clAIr et un **outil d'import à la demande** des données existantes de `/home/chabert/Projets_Oscar/flash2/data`.

**Constat factuel issu de l'audit croisé des deux dépôts** :
1. `clair-db` utilise `postgres:17-alpine` (sans extension `pgvector`) et contient actuellement `4` cours, `1` document binaire (`course_document_blobs`), `16` activités et `25` cartes SM-2. Dans `flash2`, la similarité cosinus sur `CitationAnchor.embedding` est déjà calculée en Python (`context_bundle.py:192`) : stocker `embedding` en `JSON` (`JSONB` sur PG / `TEXT` sur SQLite) évite tout changement d'image Docker PostgreSQL.
2. `flash2/data/storage` contient `172` fichiers (`raw` + `derived`) + base PostgreSQL locale à rendre importables vers un compte utilisateur clAIr.
3. Pour respecter l'isolation des modules profonds (`HANDOFF.md` signale déjà `routers/courses.py` à 1 604 L) et la stratégie **Expand & Contract** (`db-and-migrations`), le nouveau domaine vit dans `backend/app/flashback/` + `backend/app/routers/flashback_*.py` sous le préfixe API `/api/flashback/*` et des tables préfixées `fb_*` (comme `arena_*`, `language_*`, `code_*`), ce qui évite toute collision avec `courses`/`course_documents`/`messages`, préserve les coutures existantes (`courses_router_ai.extract_json_object` utilisé par `language_courses.py` et `brain_crystallize.py`) et garantit une réversibilité totale pendant la migration.
4. `flash2` utilisait le SDK `google-genai` ; dans clAIr, un adaptateur dédié `backend/app/flashback/ai_clair_adapter.py` implémente le contrat `AiAdapter` de Flashback directement au-dessus des briques canoniques de clAIr (`google_cloud.py`, `providers.py`, `vertex_ocr.py`, `nano_banana_3.py`, `voice.py`, `ApiKeyVault`, `DEMO_MODE`), sans ajouter `google-genai` ni `argon2-cffi`. Seules `python-pptx` et `reportlab` sont ajoutées à `backend/requirements.txt` (approuvées par l'utilisateur pour l'export natif `.pptx` / `.pdf` des Slides de révision).
5. Côté navigateur, les bases IndexedDB (`localFirstStore` et `audioChunkOutbox`) de Flashback doivent être strictement préfixées par `user_id` (`clair-fb-ws:${userId}`, `clair-fb-audio:${userId}`) et fermées/réinitialisées lors d'un `logout` ou `family/switch` pour garantir zéro fuite entre membres d'une même famille sur un poste partagé.

---

## 2. Décisions Validées lors du `/grill-me` (One-Way Doors)

1. **Stratégie de fusion** : Remplacement complet de l'interface/moteur du Studio Cours par Flashback (`flash2`), avec greffe des exclusivités clAIr (Mode Réciter 10×10, création depuis une conversation Tchat, Backup ZIP complet).
2. **Données existantes** : Migration automatique idempotente des cours/documents/activités/cartes SM-2 existants de clAIr vers `fb_*` (`SM-2 -> FSRS v5`), **et** script/route d'import à la demande pour rapatrier `/home/chabert/Projets_Oscar/flash2/data` (BDD + 172 fichiers) vers un compte clAIr.
3. **Outils de Restitution & Mode Langue** : Intégration de 100 % des outils de Flashback — Mode Cours de langue bilingue (`standard` / `language`), Fiche Mémo, Carte mentale interactive, Podcast à 2 voix, Présentations (`text_dense` / `notebooklm_visual`, 3 formats, export `.pptx` via `python-pptx` et `.pdf` via `reportlab`) + Coach Présentation Orale avec jury IA (`OralRehearsal`), complétés par un bouton optionnel « Ouvrir dans Studio Présentations » de clAIr.
4. **Identité visuelle & Thèmes** : Conservation à 100 % du rendu de cours HTML **« Cahier fun »** (post-its, fiches bristol, tableau noir craie, polaroïds, polices auto-hébergées `Fredoka`, `Caveat`, `PatrickHand`) ; habillage UI du Studio Cours en mode **`Auto (clAIr)` par défaut** (mappé sur les tokens du thème actif de clAIr) + sélecteur des **10 ambiances Flashback** (*Pop Vivant*, *Noir & Doré*, *Cyber Néon*, etc.) strictement scopé au conteneur `.flashbackStudioRoot` sans jamais impacter le reste de clAIr.
5. **Ponts Écosystème clAIr (tous les 4 activés)** :
   - **Tchat ↔ Studio Cours** : création/ajout de cours depuis une conversation clAIr, envoi d'un cours/extrait vers le Tchat, et mise à jour de l'outil IA `chat_studio_tools.py` (`learn` / `study`) pour lister et ouvrir les Thèmes & Cours Flashback.
   - **Partage & Transfert Famille** : `copy` (clonage des fichiers du coffre + remise à zéro FSRS `stability=0, reps=0, lapses=0, fsrs_state='new'`) et `move` d'un Thème ou d'un Cours entre membres du même `family_group_id`.
   - **Deuxième Cerveau (`Brain`) ↔ Cours** : import d'une note du Brain comme Cours/Document de cours, et export d'un Cours ou d'une Fiche Mémo vers le coffre Markdown du Brain.
   - **Documents Illustrés → Cours** : import en 1 clic d'un `VisualDocument` déjà ingéré dans clAIr (Markdown compilé + figures WebP copiées dans `courses_vault`) comme source de cours sans relancer ni repayer l'OCR.
6. **Stockage & Mode Offline** : Stockage des binaires bruts et médias dérivés (PDF, cours audio jusqu'à 60 Mo, DOCX/DOC, PPTX, figures extraites, podcasts 2 voix, images Nano Banana) sur disque persistant `APP_DATA_DIR/courses_vault/<safe_user_id>/{raw,derived}/` (remplaçant le stockage `BYTEA` d'`ADR-0013` via un nouvel `ADR-0018`, avec migration du blob existant et inclusion complète dans le Backup ZIP) + conservation du cache Offline IndexedDB/Outbox côté navigateur cloisonné par `user_id`.
7. **Placement du Mode Réciter** : Intégration comme sous-atelier à part entière dans `WorkshopsPanel` (aux côtés de Flashcards FSRS, Quiz 5×5, Questions Ratées, Page Blanche, Saboteur, Drill et Commentaire `/20`), avec sélecteur de portée (**Thème entier** ou **Cours spécifique du thème**), curseurs Difficulté `1..10` × Sévérité `1..10`, saisie écrite ou dictée vocale STT, lecture TTS optionnelle des relances du prof et création 1-clic de carte FSRS v5 sur les oublis.

---

## 3. Deltas de Spécification (`specs/07-learning-studios.md`, `specs/00-architecture.md`, `GLOSSARY.md` & `ADR-0018`)

> À relire depuis le disque après validation/édition par l'utilisateur avant toute écriture dans `backend/` ou `frontend/`, puis à fusionner dans `specs/` et `GLOSSARY.md` en tranche `T6`.

### `MODIFIED` — Section `1. Studio Cours & Révision` dans `specs/07-learning-studios.md` (et `ADR-0018` remplaçant partiellement `ADR-0013`)
- **Hiérarchie & Modèles PostgreSQL (`fb_*`, 100 % cloisonnés par `user_id` FK `users.id ON DELETE CASCADE`)** :
  - Catalogue & Profil : `fb_student_profiles` (`native_language`, `hobbies`, `interests`, `tastes`), `fb_subjects` (matières + `color_token`, `icon_name`, soft-delete `deleted_at`), `fb_themes` (`subject_id`, `parent_theme_id` avec garde anti-cycle `422`, `course_mode` `'standard' | 'language'`, `native_language`, `target_language`, `bundle_sha256`, `vertex_cache_name`, `vertex_cache_expires_at`, soft-delete).
  - Sources & Cours : `fb_source_documents` (`pdf | image | audio | docx | pptx | web_url | youtube | visual_doc | brain_note | chat_conv`, `sha256`, `byte_size <= 60 MiB`, `raw_storage_path`, `ingestion_status`, `import_teaser_json`), `fb_courses` (**Triple Vue** : `source_id` / `fb_course_documents` ordonnés + `ocr_markdown` + `styled_html` « Cahier fun » sanitisé + `ai_digest_markdown`, `version >= 1`, `legacy_clair_course_id` unique par `user_id`, soft-delete), `fb_course_documents` (`imported_source | generated_section | manual_note`, `position >= 0`), `fb_course_theme_links` (N–N thème principal + secondaires), `fb_course_revisions` (instantanés immuables zéro perte), `fb_citation_anchors` (`S{n}-P{page}`, `S{n}-T{sec}`, `C{n}-B{block}`, figure extraite, `embedding` JSON 768d), `fb_course_generation_sessions` (`new_course | append_course`, `expertise_level`, `format_depth`, `outline_json`).
  - Sync & Jobs : `fb_sync_operations` (idempotence Outbox `(user_id, client_op_id)`), `fb_background_jobs` (file persistée `queued | running | completed | failed | cancelled | paused`, progression `0..100`).
  - Apprentissage actif, Tuteurs & Restitution : `fb_flashcard_sets`, `fb_flashcards` (**FSRS v5** : `stability`, `difficulty`, `due_at`, `reps`, `lapses`, `fsrs_state`, types `standard | bilingual | image_occlusion` avec `occlusion_masks_json`), `fb_practice_sessions` (`quiz | exam | failed_quiz_retry | blank_page | find_error | drill`), `fb_failed_questions` (carnet d'erreurs auto + répétition espacée + pont FSRS), `fb_commentary_sessions` (1–3 docs hybrides texte/vers/courbe SVG/tableau/image Nano Banana, 1–6 questions, difficulté 1–5, dialogue socratique, bilan `/20` + pont FSRS), `fb_recitation_sessions` (difficulté 1–10 × sévérité 1–10, portée `theme_id` + `course_id` optionnel, historique de tours + pont FSRS), `fb_chat_sessions` & `fb_chat_messages` (personas `professor | socrates | feynman | coach`, mode `allow_off_course`, ancres de citations vérifiées en Python), `fb_memo_sheets`, `fb_theme_links`, `fb_audio_briefings` (podcast 2 voix Gemini TTS + script horodaté), `fb_slide_decks` (`text_dense | notebooklm_visual`, `pitch_5m | detailed_lecture | visual_review`, export `.pptx` & `.pdf`) et `fb_oral_rehearsals` (Coach Présentation Orale + 3 questions du jury IA).
- **Stockage disque & Sécurité (`APP_DATA_DIR/courses_vault/<safe_user_id>/`)** :
  - Fichiers bruts dédupliqués sous `raw/<sha256>` et fichiers dérivés sous `derived/` (plafond upload **60 MiB** `413` par fichier ; écriture streamée par blocs de `64 KiB` sans charger 60 Mo en RAM).
  - Validation SSRF par saut (`ssrf_guard`) sur les imports `web_url` (blocage IP privées/loopback/link-local/metadata cloud, plafond taille & timeout explicite).
  - Extraction `.doc`/`.docx`/`.rtf`/OLE2 et `.pptx` en Python pur bornée contre les bombes ZIP/OLE (`_MAX_DOC_UNCOMPRESSED_BYTES = 40 MiB`).
  - Tout binaire servi au navigateur vérifie `user_id` (`404` sinon) et les **magic bytes** : seuls PDF, images sûres (PNG/JPEG/WebP/GIF) et audio (WAV/MP3/WebM/OGG/M4A/FLAC) sont servis avec `X-Content-Type-Options: nosniff` ; tout autre binaire est forcé en `Content-Disposition: attachment` avec `Content-Security-Policy: sandbox; default-src 'none'`.
  - Le HTML éditorial (`styled_html` « Cahier fun ») est systématiquement purifié côté serveur (`html_sanitizer.py`, liste blanche stricte sans `<script>`, `on*`, `javascript:`, `<iframe>`, `<object>`) et exporté avec `INLINE_HTML_SANDBOX_CSP`.

### `ADDED` — Migration Automatique clAIr, Import `flash2/data` & 4 Ponts Écosystème (`specs/07-learning-studios.md` & `specs/00-architecture.md`)
- **Migration auto `courses` -> `fb_*` (`legacy_clair_migrator.py`)** : au premier accès authentifié d'un utilisateur (ou au boot), tout `Course` historique non encore migré (`legacy_clair_course_id`) crée/réutilise la `FbSubject` / `FbTheme` correspondante (`course.theme` + `subthemes_json`), migre ses blocs Markdown + `CourseDocument` (en extrayant `course_document_blobs.content_bytes` vers `courses_vault/<safe_user_id>/raw/`), génère le `styled_html` « Cahier fun », convertit les `CourseSrsCard` SM-2 en `FbFlashcard` FSRS v5 en préservant l'échéance `due_at = next_review_at` et l'historique (`reps = repetitions`), et conserve les fils de tuteurs/activités. Les tables historiques `courses*` sont conservées en lecture seule durant la transition (zéro perte).
- **Importeur `flash2/data` (`POST /api/flashback/import/flash2-directory` admin + CLI `scripts/import_flash2_data.py`)** : importe de façon idempotente (par UUID / SHA-256) les matières, thèmes, cours, documents, flashcards FSRS, sessions et les fichiers de `/home/chabert/Projets_Oscar/flash2/data/storage/{raw,derived}` vers un `user_id` cible de clAIr (validation stricte anti-path-traversal sur tous les chemins relatifs copiés).
- **Ponts inter-studios** :
  1. **Tchat ↔ Cours** : `POST /api/flashback/bridges/from-conversation` transforme une conversation clAIr (ou sélection de messages) en cours/document dans un thème ; `chat_studio_tools.py` (`learn` / `study`) interroge désormais `fb_themes` & `fb_courses` (avec repli `LearnReport`) et ouvre `/studio/learn` sur le thème/cours ciblé.
  2. **Famille (`POST /api/flashback/themes/{id}/share-family` & `POST /api/flashback/courses/{id}/share-family`)** : modes `copy` (multi-destinataires ou toute la famille, clonage des fichiers du coffre sous le `<safe_dest_user_id>`, réinitialisation FSRS des flashcards copiées à l'état `'new'`) et `move` (transfert de propriété), strictement bornés au même `family_group_id` (`404`/`400` sinon, `409` si un job d'ingestion est en cours sur la ressource).
  3. **Deuxième Cerveau (`Brain`) ↔ Cours** : `POST /api/flashback/bridges/to-brain` exporte un `FbCourse` ou une `FbMemoSheet` en note Markdown frontmatter YAML dans le coffre Brain de l'utilisateur (avec indexation `brain_jobs`), et `POST /api/flashback/bridges/from-brain` importe une note Brain existante comme cours/document sans appel OCR.
  4. **Documents Illustrés → Cours** : `POST /api/flashback/bridges/from-visual-doc` crée un `FbCourse` (ou ajoute un `FbCourseDocument`) à partir d'un `VisualDocument` `ready` du même `user_id`, en copiant ses figures `.webp` dans `courses_vault/<safe_user_id>/derived/` et en réécrivant proprement les liens d'images vers les ancres/assets du cours, à **0 crédit OCR**.
- **Cycle de vie serveur (`specs/00-architecture.md`)** : `flashback_worker` démarre dans `lifespan` (`main.py`), bascule au boot tout `fb_background_jobs` resté `running` en `paused`/`queued` sûr, et s'arrête coopérativement lors de `POST /api/system/prepare-shutdown` (puis redémarre sur `POST /api/system/resume`). Un Route Handler Next.js dédié `frontend/app/api/flashback/chat/sessions/[id]/messages/route.ts` assure le streaming SSE sans buffering des tuteurs IA.
- **Cloisonnement Navigateur (`IndexedDB`)** : les bases IndexedDB `clair-fb-ws:<user_id>` et `clair-fb-audio:<user_id>` sont isolées par identifiant utilisateur ; tout changement de compte (`logout`, `family/switch`) ferme l'instance active et interdit toute lecture croisée.

### `ADDED` — Nouvelles entrées canoniques dans `GLOSSARY.md`
- Ajout des concepts `FbSubject` (Matière), `FbTheme` (Thème / Sous-thème & `ThemeContextBundle`), `FbCourse` (Cours Triple Vue + « Cahier fun »), `FbFlashcard` (Carte FSRS v5 + Occlusion), `FbCommentarySession` (Session de Commentaire `/20`), `FbRecitationSession` (Session de Récitation 10×10), `FbOralRehearsal` (Coach Présentation Orale).

### Critères d'Acceptation Vérifiables
- [x] `alembic upgrade head` -> `downgrade -1` -> `upgrade head` sur `0050_add_flashback_learning_studio` passe sans erreur et sans altérer les tables existantes de clAIr.
- [x] Les cours existants d'un utilisateur clAIr (et ses cartes SM-2) sont automatiquement migrés une seule fois vers `fb_subjects` / `fb_themes` / `fb_courses` / `fb_flashcards` (FSRS v5) avec leurs binaires copiés dans `courses_vault/<safe_user_id>/raw/`.
- [x] Un cycle dans `parent_theme_id` (`A -> B -> A`) est rejeté en `422` ; tout accès croisé entre `user_a` et `user_b` sur l'ensemble des routes `/api/flashback/*` et des fichiers du coffre retourne `404`.
- [x] L'upload d'un fichier > `60 MiB` retourne `413` ; un fichier dont les magic bytes ne correspondent pas à PDF/image/audio sûr est servi en `Content-Disposition: attachment` avec `CSP: sandbox; default-src 'none'` ; une URL locale/privée en import Web est bloquée par `ssrf_guard`.
- [x] Les ateliers FSRS v5 (classique, bilingue, occlusion), Quiz 5×5, Carnet de Questions Ratées, Page Blanche, Saboteur, Drill, Commentaire de documents `/20` (texte/SVG/tableau/Nano Banana) et **Mode Réciter 10×10** (portée Thème ou Cours + pont FSRS) fonctionnent de bout en bout (y compris en `DEMO_MODE=true` sans appel externe).
- [x] Les exports `.pptx` (`python-pptx` / OpenXML stdlib), `.pdf` (`reportlab`), `.html` « Cahier fun » sanitisé et `GET /api/flashback/backup-zip` génèrent des fichiers valides et isolés par `user_id`.
- [x] Les 4 ponts clAIr (Conversation Tchat + `chat_studio_tools`, Partage/Transfert Famille `copy`/`move` avec reset FSRS sur copie, Brain ↔ Cours, Document Illustré → Cours à 0 crédit OCR) et l'importeur `flash2/data` sont couverts par des tests d'intégration dédiés.
- [x] Côté frontend (`clair-web`), le thème `Auto (clAIr)` s'applique par défaut, les 10 thèmes Flashback restent strictement confinés à `.flashbackStudioRoot`, le rendu « Cahier fun » charge les polices locales `Fredoka`/`Caveat`/`PatrickHand`, les bases IndexedDB sont isolées par `user_id`, et `npx tsc --noEmit`, `npx eslint` ainsi que `node --test` passent à 0 erreur.

---

## 4. Découpage & Suivi des Tranches

- [x] **T1a — Schéma BDD `0050`, modèles `fb_*`, coffre disque `courses_vault` & dépendances `python-pptx`/`reportlab`**
  `[One-Way] · [Runtime] · [~480 lines / 6 files + migration] · [Seams checked: Yes]`
- [x] **T1b — Adaptateur IA unifié `ai_clair_adapter.py` & `json_utils.py` branchés sur `google_cloud.py` / `providers.py` / `vertex_ocr.py` / `nano_banana_3.py` / `voice.py` / `ApiKeyVault`**
  `[Two-Way] · [Runtime] · [~460 lines / 4 files] · [Seams checked: Yes]`
- [x] **T1c — Worker coopératif `fb_background_jobs` (`lifespan` + `prepare-shutdown`/`resume`) & migrateur idempotent des cours/cartes SM-2 existants de clAIr**
  `[One-Way] · [Runtime] · [~420 lines / 5 files] · [Seams checked: Yes]`
- [x] **T2a — Catalogue Matières/Thèmes, Zéro-Perte, Bundle de Thème, Condensé IA & routes `/api/flashback/workspace*` + `/notes*`**
  `[Two-Way] · [Runtime] · [~490 lines / 5 files] · [Seams checked: Yes]`
- [x] **T2b — Pipeline d'ingestion multi-sources sécurisé (PDF, Images, DOCX/DOC/RTF/OLE2, PPTX, Audio chunks, Web `ssrf_guard`, YouTube, Teaser < 2 s & HTML « Cahier fun » sanitisé)**
  `[Two-Way] · [Runtime] · [~500 lines / 6 files] · [Seams checked: Yes]`
- [x] **T2c — Création de cours de zéro par plan validable (`course_builder`) & routes `/api/flashback/ingestion*`, `/audio*`, `/course-builder*`**
  `[Two-Way] · [Runtime] · [~480 lines / 5 files] · [Seams checked: Yes]`
- [x] **T3a — Moteur FSRS v5, couverture de cours & Ateliers actifs (Flashcards sets/bilingues/occlusion, Quiz 5×5, Examen, Questions Ratées, Page Blanche, Saboteur, Drill)**
  `[Two-Way] · [Runtime] · [~500 lines / 5 files] · [Seams checked: Yes]`
- [x] **T3b — Mode Commentaire de Documents `/20` (SVG + Nano Banana + dialogue socratique) & greffe du Mode Réciter 10×10 (portée Thème ou Cours + pont FSRS)**
  `[Two-Way] · [Runtime] · [~480 lines / 5 files] · [Seams checked: Yes]`
- [x] **T3c — Tuteurs IA à citations vérifiées (+ Route Handler SSE Next.js), Restitution (Fiche Mémo, Mindmap, Podcast 2 voix, Slides PPTX/PDF + Coach Oral jury IA) & Maîtrise**
  `[Two-Way] · [Runtime] · [~500 lines / 6 files] · [Seams checked: Yes]`
- [x] **T4 — Backup ZIP intégral, importeur `flash2/data` (172 fichiers + BDD) & les 4 ponts Écosystème clAIr (Tchat/Outil IA, Famille `copy`/`move`, Brain ↔ Cours, Docs Illustrés → Cours)**
  `[Two-Way] · [Runtime] · [~490 lines / 6 files] · [Seams checked: Yes]`
- [x] **T5a — Socle Frontend dans `clair-web` : polices locales « Cahier fun », thèmes scopés (`Auto clAIr` + 10 ambiances Flashback) & stores Offline IndexedDB/Outbox cloisonnés par `user_id`**
  `[Two-Way] · [Runtime] · [~450 lines / 6 files] · [Seams checked: Yes]`
- [x] **T5b — UI Catalogue, Barre latérale Thèmes, Inbox multi-imports, Enregistreur audio de cours & Modale Course Builder**
  `[Two-Way] · [Runtime] · [~500 lines / 15 files] · [Seams checked: Yes]`
- [x] **T5c — UI Triple Vue du Cours (Original / Éditeur Markdown hybride à révisions / Vue HTML « Cahier fun » + KaTeX + Condensé IA)**
  `[Two-Way] · [Runtime] · [~480 lines / 8 files] · [Seams checked: Yes]`
- [x] **T5d — UI Ateliers actifs (`WorkshopsPanel`, `FlashcardDeck3D` FSRS + Occlusion, `QuizStepViewer`, `ActiveRecallLabs`, `CommentaryLab` SVG & `RecitationLab` 10×10 vocal/écrit)**
  `[Two-Way] · [Runtime] · [~500 lines / 12 files] · [Seams checked: Yes]`
- [x] **T5e — UI Tuteurs, Restitution/Maîtrise (+ pont Studio Présentations), dialogues des 4 ponts clAIr + import `flash2/data` & montage dans `CourseStudioModal` (`/studio/learn`)**
  `[Two-Way] · [Runtime] · [~490 lines / 9 files] · [Seams checked: Yes]`
- [x] **T6 — Vérification adversariale complète (`pytest`, `tsc`, `eslint`, `node --test`, audit sécurité BOLA/SSRF/CSP/Famille/IndexedDB), `ADR-0018`, fusion `specs/` & `GLOSSARY.md`, clôture `HANDOFF.md`**
  `[One-Way] · [Static] · [~280 lines / 6 files] · [Seams checked: Yes]`

---

## 5. Journal de Preuves

- **Migration Alembic `0050_add_flashback_learning_studio`** : `alembic upgrade head -> downgrade -1 -> upgrade head` sur SQLite temporaire -> `ALEMBIC_0050_ROUNDTRIP_OK` (25 tables `fb_*` créées/supprimées/recréées sans perte sur les tables historiques de clAIr).
- **Sécurité des 15 routeurs `/api/flashback/*`** : audit introspectif FastAPI -> `Total Flashback routes across 15 routers: 117, unauthenticated: 0` (100 % protégées par `require_current_user` + filtrage BOLA `user_id` + headers `nosniff`/`CSP: sandbox` + `ssrf_guard`).
- **Tests d'intégration Backend (`pytest`)** :
  - `pytest backend/tests/test_flashback_foundation.py backend/tests/test_flashback_t2_ingestion_workspace.py backend/tests/test_flashback_t3ab_workshops_recite.py backend/tests/test_flashback_t3c_chat_studio.py backend/tests/test_flashback_t4_bridges.py backend/tests/test_courses_api.py backend/tests/test_shutdown.py backend/tests/test_family.py backend/tests/test_visual_documents.py backend/tests/test_presentations_api.py -q` -> **`46 passed`**.
  - `pytest backend/tests/test_brain*.py backend/tests/test_learn*.py backend/tests/test_chat_studio*.py -q` -> **`40 passed`** (total vérifié : **`86 passed, 0 failed`**).
  - CLI `python scripts/import_flash2_data.py --help` -> OK (exit 0).
- **Vérifications Frontend (`clair-web`)** :
  - `npx tsc --noEmit` -> **PASS (`0` erreur)**.
  - `npx eslint lib/flashback components/flashback components/course-studio-modal.tsx components/studio-standalone-shell.tsx app/layout.tsx "app/api/flashback/chats/[sessionId]/messages/route.ts" tests/course-theme-cloud.test.mjs tests/flashback-studio.test.mjs --max-warnings 0` -> **PASS (`0` erreur, `0` warning)**.
  - `node --test tests/flashback-studio.test.mjs tests/course-theme-cloud.test.mjs tests/studio-controls-and-tools-list.test.mjs` -> **`11/11 pass`** (`214/215` sur `npm test` complet ; seul échec pré-existant non lié : `tests/finance-saved-filters.test.mjs` `require` ESM sur `lib/finance-saved-filters.ts` non touché).
  - Audit hygiène statique : `0` `any`, `0` `@ts-ignore`, `0` `# type: ignore`, `0` `window.confirm`/`alert`/`prompt`.

---

## 6. Prochaine Tranche

Aucune — plan terminé et fusionné dans `ADR-0018`, `specs/00-architecture.md`, `specs/07-learning-studios.md` et `GLOSSARY.md`.
