# 07 — Studios d'Apprentissage (Cours, Langues & Code)

> Périmètre : `routers/courses.py`, `routers/language.py`, `routers/code_studio.py`, et services `courses_*.py`, `language_*.py`, `code_*.py`, `srs.py`, `tts_cache.py`.

## 1. Studio Cours & Révision (`ADR-0013`)

- **Modèles PostgreSQL (`models.py`)** : `course_document_blobs` (binaires dédupliqués SHA-256 en BDD), `courses` (blocs JSON, soft-delete `is_deleted`/`deleted_at`, lien `legacy_learn_report_id`), `course_documents` (OCR, pages, commentaires, soft-delete), `course_artifacts` (quiz, flashcards, cloze, qa, mindmap, blank_page, erroneous_text, cheatsheet, mock_exam, podcast, slides), `course_tutor_threads` (unique `(course_id, user_id, persona)`), `course_srs_cards` (SM-2).
- **Endpoints (`/api/courses/*`, 27 routes, 100 % `current_user` + `user_id`)** :
  - CRUD cours/documents, `/restore`, `/backup-zip`, `/upload` (max **45 MiB**), `/{id}/documents/{doc_id}/raw`, `/reocr`.
  - Activités & évaluation : `/activities`, `/blank-page/evaluate`, `/erroneous-text/{art_id}/evaluate`, `/qa/evaluate`, `/tutors/{persona}/message`, `/recite` (10 niveaux progressifs, `courses_recite.py`).
  - Exports & SRS : `/slides`, `/super-html`, `/srs/due`, `/srs/{card_id}/review`, `/search`, `/cross-revision`.
- **Règles métier & sécurité** :
  - Routage Vertex automatique STEM vs Humanités (`courses_router_ai.py`).
  - `/{id}/documents/{doc_id}/raw` vérifie les **magic bytes** (PDF, PNG, JPEG, GIF, WebP) avant de servir en `inline` ; tout autre binaire est forcé en `attachment`, avec `Content-Security-Policy: sandbox; default-src 'none'`.
  - `/super-html` applique `INLINE_HTML_SANDBOX_CSP` + `inject_sandbox_storage_shim`.

## 2. Studio Langues (`ADR-0014`)

- **Modèles PostgreSQL (`language_models.py`)** : `language_profiles`, `language_lessons`, `language_cards` (SM-2), `language_conversations`.
- **Cache disque (`tts_cache.py`)** : fichiers WAV partagés par clé `SHA-256(locale|voice|tone|text)`, écriture atomique et éviction LRU plafonnée à **512 MiB** (`DEFAULT_MAX_CACHE_BYTES`).
- **Endpoints (`/api/language/*`, 26 routes, 100 % `current_user` + `user_id`)** :
  - `/catalog`, `/profiles*`, `/lessons*` (quiz, advanced-quiz, complete, illustrate), `/cards/due`, `/review-quiz`, `/cards/{id}/review`.
  - Audio & pratique : `/pronunciation/{check,analyze}` (audio borné à `MAX_STT_AUDIO_BYTES`), `/mistakes*`, `/answers/check`, `/tts` (`nosniff`, `Cache-Control: private`), `/conversations*`.
  - Progression : `/quests/*/claim`, `/chests/open`, `/hearts/spend`, `/placement/{start,submit}`.
- **Règles métier** : algorithme SM-2 neutre partagé (`srs.py`) — `quality` borné `[0..5]`, échec (`quality < 3`) réinitialise `repetitions = 0` et `interval_days = 1`, `ease_factor ≥ 1.3`.

## 3. Studio Code (`ADR-0015`)

- **Modèles PostgreSQL (`code_models.py`)** : `code_profiles`, `code_exercises`, `code_submissions`, `code_cards` (SM-2), `code_lessons`.
- **Endpoints (`/api/code/*`, 14 routes, 100 % `current_user` + `user_id`)** :
  - `/catalog`, `/profiles*`, `/exercises*` (generate, draft, submit, coach), `/cards/due`, `/cards`, `/cards/{id}/review`, `/lessons*`.
- **Règles métier (invariant anti-RCE)** :
  - **Aucune exécution de code utilisateur côté serveur** (`code_engine.py` n'utilise ni `subprocess`, ni `eval`, ni `exec`).
  - L'évaluation des soumissions repose exclusivement sur une revue IA structurée (`gemini-3.8-flash`, repli `flash-lite`, fallback démo déterministe hors clé API).

## 4. Critères d'Acceptation Vérifiables

- [ ] Un fichier non-PDF/image servi par `GET /api/courses/{id}/documents/{doc_id}/raw` est renvoyé en `Content-Disposition: attachment` avec `CSP: sandbox; default-src 'none'`.
- [ ] `POST /api/courses/upload` rejette tout fichier dépassant 45 MiB (`413`).
- [ ] Dans `srs.py`, une révision avec `quality < 3` remet `repetitions = 0` et `interval_days = 1`, et `ease_factor` ne descend jamais sous `1.3`.
- [ ] Le cache TTS (`tts_cache.py`) applique une éviction LRU pour rester sous 512 MiB et sert `/api/language/tts` avec `X-Content-Type-Options: nosniff`.
- [ ] Soumettre du code malveillant (ex. appel OS/shell) sur `POST /api/code/exercises/{id}/submit` ne lance aucun sous-processus serveur et retourne une évaluation IA structurée.
