# Plan — Studio « Fiches de Lecture & Découverte » (`books`)

- **Créé le** : 2026-12-21
- **Statut** : TERMINÉ

---

## 1. Demande & Objectif Vérifiable

Ajouter à **clAIr** un nouveau Studio natif **Fiches de Lecture & Découverte (`books`)** comprenant :
1. **Fiches de Lecture via SearXNG + IA** : résumé paramétrable au choix (*X pages* `1..15` ou *Chapitre par chapitre*, régénérable sans perte), personnages, lieux clés, intrigues & structure, critiques & réception, enseignements pour les études de français (problématiques, plans, thèmes, procédés stylistiques, citations commentées, ouvertures), flashcards autosuffisantes SM-2, quiz diagnostique avec indices & explications, notes personnelles persistantes + notation `/5`.
2. **Découvrir & Critiques (SearXNG) selon les goûts** : profil de goûts persisté (genres, ambiances, auteurs/livres aimés + fiches ≥ 4★, à éviter, longueur), recommandations personnalisées avec synthèses critiques SearXNG + sources cliquables, Radar Critiques d'un livre précis, liste *À lire* (wishlist) et création de fiche en 1 clic.
3. **100 % consultable et révisable hors-ligne** après génération (`503 OFFLINE_MODE` sur les appels SearXNG/IA uniquement) et **Mode Démo** déterministe.

---

## 2. Décisions Validées (One-Way Doors)

1. **Intégration clAIr** : Option A — Studio natif `books` inscrit dans `USER_MODULE_IDS` (`18` modules), catégorie *Savoir & Notes*, `/studio/books`, `ToolsModal`, `Ctrl+K`, `/livre`, `/fiche-livre`.
2. **Persistance** : Option A — Module Sprout `backend/app/book_models.py` + migration Alembic `0058_add_book_sheets.py` (`book_sheets`, `book_flashcards`, `book_taste_profiles`, cloisonnés `user_id` `ON DELETE CASCADE`).
3. **Pipeline SearXNG + IA** : Option A — 4 requêtes SearXNG parallèles + 2 appels LLM JSON parallèles pour les fiches, et 2–3 requêtes SearXNG + 1 appel LLM JSON pour découverte/critiques.

---

## 3. Deltas de Spécification (`specs/07-learning-studios.md`)

### ADDED
- **[Studio natif `books` — Fiches de Lecture & Découverte]** : Studio autonome `books` dans `USER_MODULE_IDS` (`18` modules), catégorie *Savoir & Notes*, route `/studio/books` (alias `livre`, `livres`, `lecture`, `fiches-lecture`), slash commands `/livre`, `/fiche-livre`.
- **[Tables `book_sheets`, `book_flashcards` & `book_taste_profiles` (`0058_add_book_sheets`)]** : Tables PostgreSQL/SQLite isolées par `user_id` (`ON DELETE CASCADE`, `404` BOLA). Flashcards révisées via `srs.apply_sm2`.
- **[Endpoints `/api/books/*`]** : CRUD fiches, génération SearXNG+IA (`POST /api/books/generate`), régénération résumé (`pages` 1..15 ↔ `chapters`), régénération révision, score quiz, CRUD & révision SM-2 flashcards, profil de goûts (`GET/PUT /api/books/taste-profile`), idées de lectures SearXNG (`POST /api/books/discover`), critiques livre SearXNG (`POST /api/books/reviews-lookup`), wishlist (`POST/DELETE /api/books/wishlist`).
- **[Mode Hors-Ligne & Mode Démo]** : `503 OFFLINE_MODE` sur appels SearXNG/IA ; lecture, notes, notation, SM-2, quiz, profil de goûts, cache recommandations et wishlist 100 % actifs hors-ligne ; génération déterministe en `demo_mode=True`.

### MODIFIED
- **[Registre Modules & Shell Studios]** : `USER_MODULE_IDS` et `STANDALONE_STUDIO_SPECS` passent de `17` à `18` modules avec `books`.

### REMOVED
- Aucun comportement existant supprimé.

---

## 4. Découpage & Suivi des Tranches

- [x] **T1a — Modèles DB, Migration `0058` & Couche Store**
  `[One-Way] · [Runtime] · [~340 lines / 4 files] · [Seams checked: Yes]`
- [x] **T1b — Recherche SearXNG & Moteur de Génération IA (Fiches, Idées & Critiques)**
  `[Two-Way] · [Runtime] · [~490 lines / 3 files] · [Seams checked: Yes]`
- [x] **T1c — API REST `/api/books/*` & Tests Backend**
  `[Two-Way] · [Runtime] · [~420 lines / 3 files] · [Seams checked: Yes]`
- [x] **T2a — Client API Frontend & Helpers Purs**
  `[Two-Way] · [Static] · [~380 lines / 3 files] · [Seams checked: Yes]`
- [x] **T2b — Coquille UI & Onglets Lecture / Analyse / Notes**
  `[Two-Way] · [Runtime] · [~490 lines / 4 files] · [Seams checked: Yes]`
- [x] **T2c — Onglet Révision Interactive (Flashcards SM-2 & Quiz)**
  `[Two-Way] · [Runtime] · [~420 lines / 2 files] · [Seams checked: Yes]`
- [x] **T2d — Vue « Découvrir, Goûts & Critiques SearXNG »**
  `[Two-Way] · [Runtime] · [~460 lines / 2 files] · [Seams checked: Yes]`
- [x] **T3 — Câblage clAIr, Registres, Slash Commands, Vérification & Merge Specs**
  `[One-Way] · [Runtime] · [~220 lines / 9 files (+ tests)] · [Seams checked: Yes]`

---

## 5. Journal de Preuves

- **Backend (`T1a`–`T1c`)** : `book_models.py`, `0058_add_book_sheets.py`, `db_bootstrap.py`, `book_store.py`, `book_research.py`, `book_generator.py`, `routers/books.py`, `main.py`, `test_book_generator.py`, `test_books_api.py` — `.venv/bin/python -m pytest tests/test_book_generator.py tests/test_books_api.py` (`6 passed`) et `.venv/bin/python -m pytest tests/ -k "user_module or disabled_module"` (`6 passed`).
- **Frontend (`T2a`–`T3`)** : `books-api.ts`, `books-helpers.ts`, `book-sheets-modal.tsx` (+ `.module.css`), `book-sheets-content-tabs.tsx`, `book-sheets-notes-tab.tsx`, `book-sheets-flashcards-tab.tsx`, `book-sheets-quiz-tab.tsx`, `book-sheets-discover-tab.tsx`, câblage `user_modules` (`18`), `studio-standalone-registry.ts`, `chat-studio-dispatcher.ts`, `tools-modal.tsx`, `studio-standalone-shell.tsx`, `spatial-command-palette.tsx`, `chat-app.tsx` — `npm run typecheck` (`0 erreur`), `eslint --max-warnings 0` (`0 erreur / 0 warning`), `node --test tests/cross-tab-bridge.test.mjs tests/books-helpers.test.mjs tests/books-studio.test.mjs tests/user-modules.test.mjs` (`10/10 pass`, suite complète `310/310`).

---

## 6. Prochaine Tranche

Aucune — livraison complète et fusionnée dans `specs/07-learning-studios.md` et `HANDOFF.md`.
