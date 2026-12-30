# Plan — Tuteurs IA du mode Cours dans les Fiches de Lecture

- **Créé le** : 2026-12-30
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Permettre de discuter dans la Fiche de Lecture (`/studio/books`) avec les 4 tuteurs pédagogiques du Studio Cours (**Socrate**, **Le Professeur**, **Feynman**, **Le Coach**) ayant la connaissance complète du livre (résumé/chapitres, personnages, lieux, intrigues, intention/morale, auteur, faits historiques, style, citations, études de français, critiques, notes personnelles et extraits des sources retenues).

## 2. Décisions Validées (Approuvées)
1. **Emplacement UI** : Nouvel onglet `Tuteurs IA` dans `BookSheetsModal` reprenant l'ergonomie du panneau `ChatPersonasPanel` (4 sous-onglets, amorces auto + `quick_replies`, arc Socrate 4 étapes, réglette `Niveau 1..10`, compléments hors-fiche badgés `[HORS_FICHE]`, streaming SSE).
2. **Stockage zéro migration DB** : Stockage additif dans `BookSheet.summary_json["tutor_chats"]` (borné à 80 messages/tuteur, préservé lors des régénérations, inclus dans le backup disque/JSON et le cache hors-ligne).
3. **Modèle IA** : Tâche `courses_chat` de `ai_models.yaml` (`google/gemini-3.8-flash` par défaut, compatible `IA+` et `reasoning_effort`).

## 3. Découpage & Suivi des Tranches

- [x] **T1** — Moteur Backend Sprout (`book_tutors.py`), persistance (`book_store.py`), routes `/api/books/{sheet_id}/tutors/*` (`routers/books.py`) & tests (`test_book_tutors.py`)
  `[Two-Way] · [Runtime] · [~480 lines / 4 files] · [Seams checked: Yes]`
- [x] **T2** — Proxy SSE Next.js (`app/api/books/[sheetId]/tutors/[persona]/messages/route.ts`), client API (`books-api.ts`), helpers (`books-tutors-helpers.ts`), composant `BookTutorsTab` (`book-sheets-tutors-tab.tsx` + `.module.css`), intégration `book-sheets-modal.tsx` & tests (`books-tutors.test.mjs`)
  `[Two-Way] · [Runtime] · [~460 lines / 6 files] · [Seams checked: Yes]`
- [x] **T3** — Fusion specs (`specs/07-learning-studios.md`, `specs/00-architecture.md`), clôture plan, mise à jour `HANDOFF.md` & walkthrough
  `[Two-Way] · [Static] · [~30 lines / 4 files] · [Seams checked: N/A]`

## 4. Journal de Preuves
- **T1 (Backend)** :
  - Fichiers : `backend/app/book_tutors.py`, `backend/app/book_store.py`, `backend/app/routers/books.py`, `backend/tests/test_book_tutors.py`.
  - Commande : `cd backend && .venv/bin/python -m pytest tests/test_book_tutors.py tests/test_books_api.py tests/test_books_backup_offline.py tests/test_book_revision.py` → **`10 passed`**.
- **T2 (Frontend)** :
  - Fichiers : `frontend/app/api/books/[sheetId]/tutors/[persona]/messages/route.ts`, `frontend/lib/books-tutors-helpers.ts`, `frontend/lib/books-api.ts`, `frontend/components/book-sheets-tutors-tab.tsx`, `frontend/components/book-sheets-tutors-tab.module.css`, `frontend/components/book-sheets-modal.tsx`, `frontend/tests/books-tutors.test.mjs`.
  - Commandes :
    - `cd frontend && npm run typecheck` → **0 erreur**.
    - `cd frontend && npx eslint --max-warnings 0 components/book-sheets-tutors-tab.tsx components/book-sheets-modal.tsx lib/books-api.ts lib/books-tutors-helpers.ts "app/api/books/[sheetId]/tutors/[persona]/messages/route.ts"` → **0 erreur / 0 warning**.
    - `cd frontend && node --test tests/books-tutors.test.mjs tests/books-helpers.test.mjs tests/books-studio.test.mjs` → **`7/7 pass`**.

## 5. Prochaine Tranche
Aucune — Plan terminé.
