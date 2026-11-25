# Studio Présentations façon NotebookLM (`Nano Banana Pro`)

- **Créé le** : 2026-11-25
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Créer un **Studio Présentations** autonome inspiré de NotebookLM permettant :
1. L'ingestion multi-sources : consigne libre, blocs de texte collés, import de fichiers **PDF, `.docx`, `.doc`, `.txt`, `.md`, `.csv`**, ainsi que la sélection depuis **Documents Illustrés** (`VisualDocument`) et **Mes Vidéos** (`SavedVideo`).
2. Deux modes de rendu au choix : **Planches Visuelles 16:9** (`visual_deck`, planches graphiques intégrales composées par IA avec notes présentateur séparées) et **Diaporama Hybride** (`hybrid`, mise en page HTML/CSS nette + illustrations IA).
3. Deux formats NotebookLM (`presenter` vs `detailed`), 8 styles visuels prédéfinis, choix de longueur (`short`, `standard`, `long`), langue, et double sélecteur de modèles avec **Google : Nano Banana Pro (`google/gemini-3-pro-image`)** par défaut sur Google Cloud (Vertex AI / Gemini API).
4. Orchestration flexible : génération directe en 1 clic en flux SSE **ou** validation/édition préalable du plan des slides avant génération des images, régénération d'une diapositive à l'unité, bibliothèque persistante par utilisateur, mode présentateur plein écran et exports **PDF 16:9 natif** + **HTML autonome hors-ligne**.

## 2. Décisions Validées (One-Way Doors)
- **Rendu** : Support des deux modes `visual_deck` (planches 16:9 complètes) et `hybrid` (HTML éditorial + illustrations IA).
- **Flux** : Génération directe 1 clic (SSE) ET étape optionnelle d'aperçu/modification du plan avant rendu des images + régénération unitaire par slide.
- **Persistance & Exports** : Tables dédiées `presentations` & `presentation_slides` (migration Alembic `0034_add_presentations_studio`, référencée dans `cli.py` et `db_bootstrap.py`) + exports PDF 16:9 binaire (`Pillow`) et HTML autonome hors-ligne (`ADR-0006`).
- **Modèles & Dépendances** : Double sélecteur (Modèle Image = `google/gemini-3-pro-image` par défaut routé strictement via Google Cloud `ADR-0003` ; Modèle Texte = libre) ; extraction `.doc` en Python pur (`doc_legacy.py`) sans nouvelle dépendance de production (`ADR-0008`).

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Schéma DB (`0034`), Extracteur `.doc` Python pur, Glossaire & ADR-0008**
  `[One-Way] · [Runtime] · [~330 lines / 6 files] · [Seams checked: Yes]`
- [x] **T2 — Moteur Backend NotebookLM : Styles, Planification IA, Rendu `Nano Banana Pro` & Exports PDF/HTML**
  `[Two-Way] · [Runtime] · [~470 lines / 4 files] · [Seams checked: Yes]`
- [x] **T3 — Routeur REST/SSE `/api/presentations/*` & Client API TypeScript**
  `[Two-Way] · [Runtime] · [~380 lines / 3 files] · [Seams checked: Yes]`
- [x] **T4a — Composants Sprout UI : Panneau Multi-Sources, Sélecteurs Modèles & Styles**
  `[Two-Way] · [Runtime] · [~450 lines / 2 files] · [Seams checked: N/A]`
- [x] **T4b — Scène 16:9, Éditeur de Plan, Mode Présentateur & Intégration `ToolsModal`**
  `[Two-Way] · [Runtime] · [~480 lines / 4 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **T1** : `backend/app/models.py`, `backend/migrations/versions/0034_add_presentations_studio.py`, `backend/app/cli.py`, `backend/app/db_bootstrap.py`, `backend/app/doc_legacy.py`, `backend/app/documents.py`, `GLOSSARY.md`, `docs/adr/0008-studio-presentations-notebooklm-nano-banana.md`, `backend/tests/test_doc_legacy_and_presentations_db.py` (`2 passed`).
- **T2** : `backend/app/presentation_studio.py`, `backend/app/presentation_export.py`, `backend/app/schemas.py`, `backend/app/serializers.py`, `backend/tests/test_presentation_studio_engine.py` (`2 passed`).
- **T3** : `backend/app/routers/presentations.py`, `backend/app/main.py`, `frontend/lib/api.ts`, `backend/tests/test_presentations_api.py` (`1 passed` couvrant le cycle complet + isolation multi-utilisateurs).
- **T4a & T4b** : `frontend/components/presentation-studio-modal.module.css`, `frontend/components/presentation-sources-panel.tsx`, `frontend/components/presentation-stage-viewer.tsx`, `frontend/components/presentation-studio-modal.tsx`, `frontend/components/tools-modal.tsx`, `frontend/components/chat-app.tsx`, `frontend/tests/presentation-studio-ui.test.mjs`.
- **Vérification globale hors-ligne** :
  - Backend : `HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 .venv/bin/python -m pytest -q` + `pytest tests/test_migrations.py` → **`692 passed, 0 failed`**.
  - Frontend : `npm run typecheck` (`0 error`), `npx eslint components/presentation-studio-modal.tsx components/presentation-sources-panel.tsx components/presentation-stage-viewer.tsx components/tools-modal.tsx lib/api.ts --max-warnings 0` (`0 error, 0 warning`), `npm test` (`39 passed, 0 failed`), `npm run build` (`next build` Turbopack OK).

## 5. Prochaine Tranche
Aucune — plan terminé.
