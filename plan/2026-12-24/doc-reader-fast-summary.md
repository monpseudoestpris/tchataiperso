# Plan — Résumé & Analyse Rapide dans le Lecteur de Documents (`doc-reader`)

- **Créé le** : 2026-12-24
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Ajouter dans le composant réutilisable **Lecteur de Documents** (`DocumentReaderPanel`) un résumé rapide et une analyse structurée du document ouvert :
- Extraction de texte rapide 100 % locale (`pypdf` par plage de pages `<= 80` p. ou `extract_document_content` pour les autres formats).
- Synthèse / analyse en français via le modèle rapide `settings.summary_model` (`google/gemini-3.5-flash-lite`, repli `google/gemini-3.8-flash`), avec garde Mode Hors-Ligne (`503 OFFLINE_MODE`) et mode Démo déterministe.
- Panneau latéral Sprout `DocReaderSummaryDrawer` côte à côte avec le document, sélecteur de mode (**Résumé rapide** / **Analyse**), sélecteur de chapitre/plage PDF, champ d'angle optionnel, cache mémoire de session et copie 1 clic.

## 2. Décisions Validées
- **Two-Way Door / Stateless** : aucune table DB, aucune écriture disque, cache mémoire côté navigateur uniquement.
- **PDF scanné sans texte (`< 40` caractères)** : `HTTP 422` explicite orientant vers l'export 2ᵉ Cerveau avec OCR.
- **Correction d'anomalie `doc_reader.py`** : suppression du bloc dupliqué lignes 749–878 et rétablissement du retour `kind="text"` dans `extract_document_content`.

## 3. Deltas de Spécification (`specs/04-finance-data-screener-dossier.md`)

### ADDED
- **[Résumé & Analyse Rapide dans le Lecteur de Documents (`doc_reader_summary.py`)]** :
  - Routes authentifiées (`current_user`) : `POST /api/doc-reader/summarize` (bibliothèque locale via `resolve_safe_document_path`), `POST /api/doc-reader/summarize-upload` (fichier local PC stateless `<= 50 Mo`), `POST /api/doc-reader/summarize-text` (texte déjà chargé `<= 120 000` car.).
  - Extraction locale rapide (`<= 80` pages PDF, troncature `120 000` car.), garde `< 40` car. (`422`), synthèse via `settings.summary_model` (`google/gemini-3.5-flash-lite`, repli `google/gemini-3.8-flash`, timeout `60 s`), `503 OFFLINE_MODE` hors-ligne, fallback déterministe en `demo_mode`.
  - Composant Sprout `DocReaderSummaryDrawer` intégré dans `DocumentReaderPanel` (panneau latéral droit repliable, modes Résumé rapide / Analyse, plage PDF / chapitre, angle optionnel, badges télémétrie, copie 1 clic, désactivé hors-ligne).

### MODIFIED
- **[`backend/app/doc_reader.py`]** : suppression du bloc dupliqué (`_open_pdf_reader`, `get_pdf_metadata`, `extract_pdf_page_range`) et rétablissement du retour `kind="text"` dans `extract_document_content`.

## 4. Découpage & Suivi des Tranches
- [x] **T1** — Service backend `doc_reader_summary.py`, nettoyage `doc_reader.py`, routes `/api/doc-reader/summarize*` et tests pytest.
  `[Two-Way] · [Runtime] · [~280 lines / 4 files] · [Seams checked: Yes]`
- [x] **T2** — Client API `doc-reader-api.ts`, panneau Sprout `DocReaderSummaryDrawer`, câblage `DocumentReaderPanel` et tests Node.
  `[Two-Way] · [Runtime] · [~320 lines / 4 files] · [Seams checked: Yes]`

## 5. Journal de Preuves
- **T1** (`backend/app/doc_reader.py`, `backend/app/doc_reader_summary.py`, `backend/app/routers/doc_reader.py`, `backend/tests/test_doc_reader.py`) :
  - `cd backend && .venv/bin/python -m pytest tests/test_doc_reader.py -v` → **13 passed**.
- **T2** (`frontend/lib/doc-reader-api.ts`, `frontend/components/doc-reader-summary-drawer.tsx`, `frontend/components/document-reader-panel.tsx`, `frontend/components/document-reader-panel.module.css`, `frontend/tests/doc-reader-and-courses.test.mjs`) :
  - `cd frontend && npm run typecheck` → **0 erreur**.
  - `cd frontend && npx eslint --max-warnings 0 lib/doc-reader-api.ts components/doc-reader-summary-drawer.tsx components/document-reader-panel.tsx` → **0 erreur, 0 warning**.
  - `cd frontend && node --test tests/doc-reader-and-courses.test.mjs` → **3/3 pass**.
  - `cd frontend && npm test` → **321/321 pass**.
- **Spécifications** : deltas fusionnés dans `specs/04-finance-data-screener-dossier.md`.

## 6. Prochaine Tranche
Aucune (plan terminé).
