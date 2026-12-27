# Plan — « À quoi ça sert ? » (Studio Cours) & « Intention, Morale & Essentiel » (Fiches de Lecture)

- **Créé le** : 2026-12-26
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
1. **Studio Cours (`CourseTripleViewer`)** : ajouter un composant compact **« À quoi ça sert ? »** à **4 mini-onglets** (*Le problème* | *En vrai* | *Pour la suite* | *Grosse analogie*), personnalisé avec les centres d'intérêt du profil élève et persisté par thème.
2. **Studio Fiches de Lecture (`books`)** : ajouter une section **« Pourquoi ce livre ? Intention, morale, apports & essentiel à retenir »**, strictement ancrée dans les sources disponibles (avec transparence si une info manque), incluse dans l'export `.md` et générable en 1 clic sur les fiches existantes.

## 2. Décisions à Valider
1. **Migration Alembic additive `0061_add_theme_why_it_matters.py`** (One-Way Door léger) : ajout de `why_it_matters_json` nullable sur `fb_themes` (+ garde `db_bootstrap.py`) pour la persistance et la consultation hors-ligne.
2. **Zéro migration DB côté Fiches de Lecture** : stockage de `purpose_and_takeaways` dans `book_sheets.critiques_json` (préservé lors des régénérations de résumé) et exposition au premier niveau du DTO.

## 3. Deltas de Spécification (`specs/07-learning-studios.md`)

### ADDED
- **Composant « À quoi ça sert ? » (`0061_add_theme_why_it_matters`)** : colonne nullable `fb_themes.why_it_matters_json`, module `why_it_matters_engine.py`, routes `GET/POST /api/flashback/knowledge/themes/{theme_id}/why-it-matters` (cloisonnées `user_id` → `404`, GET actif hors-ligne, POST `503 OFFLINE_MODE`, repli démo déterministe, personnalisation via `UserProfile`) et carte compacte `CourseWhyItMattersCard` dans `CourseTripleViewer` à 4 mini-onglets (*Le problème* · *En vrai* · *Pour la suite* · *Grosse analogie* avec `big_analogies` + correspondances `image_part → course_concept`).
- **Fiches de Lecture — Section « Intention, morale, apports & essentiel » arbitrée par `gemini-decision-2`** : bloc structuré `purpose_and_takeaways` où chaque sous-bloc (`why_author_wrote`, `moral_and_message`, `what_it_brings`) et chaque point clé (`key_takeaways`) porte un statut épistémique explicite `basis: "sourced" | "interpreted" | "mixed"` et une référence lisible `source_ref` (sans marqueur opaque), arbitré indépendamment en 1 appel 0-token par `google/gemini-decision-2` (`verified_by: "gemini-decision-2" | "generator"`), accompagné de `sources_honesty_note` ; persisté dans `critiques_json`, exposé sur `BookSheetDetail`, inclus dans l'export `.md` avec balises `[Sourcé : …]` / `[Interprété]`, régénérable unitairement via `POST /api/books/{sheet_id}/regenerate-purpose` et affiché en carte dédiée avec badges visuels dans `BookSummaryTab`.
- **Fiches de Lecture — Bouton « Mettre à jour (SearXNG) » (`POST /api/books/{sheet_id}/refresh-web`)** : relance SearXNG pour les livres récents, fusionne les nouvelles sources par URL sans doublon, actualise `critiques_json` (dont `purpose_and_takeaways`) et `french_studies_json` tout en préservant `personal_notes`, `rating`, `flashcards` SM-2 et `summary_json` (`user_id` → `404`, `503 OFFLINE_MODE`), et renvoie `{ sheet, added_sources_count }`.

### MODIFIED
- **`book_generator.py` & `book_store.py`** : enrichissement de l'appel d'analyse et de la sérialisation sans casser les fiches existantes.

### REMOVED
- Aucun contrat existant supprimé.

## 4. Découpage & Suivi des Tranches
- [x] **T1 — Studio Cours « À quoi ça sert ? » (Backend + Migration `0061` + Tests)** (`0061_add_theme_why_it_matters.py`, `models.py`, `db_bootstrap.py`, `why_it_matters_engine.py`, `knowledge_router.py`, `test_flashback_why_it_matters.py`)
  `[One-Way (migration additive)] · [Runtime] · [~280 lines / 6 files] · [Seams checked: Yes]`
- [x] **T2 — Studio Cours « À quoi ça sert ? » (Frontend `CourseWhyItMattersCard` + `CourseTripleViewer`)** (`CourseWhyItMattersCard.tsx`, `CourseWhyItMattersCard.module.css`, `CourseTripleViewer.tsx`, `flashback-why-it-matters.test.mjs`)
  `[Two-Way] · [Runtime] · [~260 lines / 4 files] · [Seams checked: Yes]`
- [x] **T3 — Fiches de Lecture « Intention, morale & essentiel » (Backend + Frontend + Tests)** (`book_purpose_grounding.py`, `book_generator.py`, `book_store.py`, `routers/books.py`, `books-api.ts`, `books-helpers.ts`, `book-sheets-content-tabs.tsx`, `book-sheets-modal.tsx`, `test_book_purpose_and_refresh.py`)
  `[Two-Way] · [Runtime] · [~380 lines / 9 files] · [Seams checked: Yes (test_books_api.py, test_books_backup_offline.py)]`
- [x] **T4 — Vérification Finale, Merge `specs/07-learning-studios.md` & `HANDOFF.md`**
  `[Two-Way] · [Static] · [~40 lines / 2 files] · [Seams checked: N/A]`

## 5. Journal de Preuves
- **Backend (T1 + T3)** : `cd backend && .venv/bin/python -m pytest tests/test_flashback_why_it_matters.py tests/test_book_purpose_and_refresh.py tests/test_books*.py` → `8 passed`.
- **Frontend (T2 + T3)** : `cd frontend && npm run typecheck && npx eslint --max-warnings 0 components/flashback/CourseWhyItMattersCard.tsx components/flashback/CourseTripleViewer.tsx components/book-sheets-content-tabs.tsx components/book-sheets-modal.tsx lib/books-api.ts lib/books-helpers.ts && node --test tests/flashback-why-it-matters.test.mjs tests/books*.test.mjs` → `tsc` 0 erreur, `eslint` 0 erreur/0 warning, `4/4 pass`.

## 6. Prochaine Tranche
Aucune — plan terminé et fusionné dans `specs/07-learning-studios.md`.
