# Plan — Studio Unifié « Cours & Révision »

- **Créé le** : 2026-11-29
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Fusionner définitivement **Cours & Formations** (`LearnModal` / `learn_reports`) et **Mode Réviser** (`StudyModal` / `providers_study.py`) en un **Studio Unifié « Cours & Révision »** complet, résilient et intelligent :
- **Anti-perte absolu** : stockage binaire des fichiers uploadés directement en BDD (`course_document_blobs`, déduplication SHA-256), corbeille réversible (soft-delete) et export/backup ZIP complet en 1 clic.
- **Cahier modulaire façon Notion + Tiroir Sources** : blocs ordonnables/déplaçables (sections de cours Markdown+LaTeX éditables, documents intégrés lisibles inline PDF/image/OCR, notes perso), chacun commentable/annotable.
- **Ingestion multi-sources & OCR hybride** : upload fichiers, texte collé, sujet/concept seul (option Deep Research), passerelles natives (*Mes Vidéos YouTube*, *Documents Illustrés*, *Conversations*), OCR auto (`Mistral OCR` PDF/scans vs `Google Vertex Gemini` images/manuscrits/schémas) + choix manuel, curseur de fidélité (*Fidèle au doc* par défaut).
- **Routage automatique Google Vertex** : un modèle rapide (`google/gemini-3.5-flash-lite`) choisit automatiquement le meilleur modèle Vertex selon le thème et l'activité (ex. STEM/raisonnement → `google/gemini-4-neon` / `google/gemini-4-argon` ; Sciences Humaines/rédaction → `google/gemini-4-hydrogen` ; rapide → `google/gemini-3.8-flash`), avec badge visible et surcharge manuelle.
- **Activités & Profs IA persistés par cours** : Quiz, Flashcards, Textes à trous (longueur/difficulté réglables), 5 Profs IA (*Feynman*, *Socrate*, *Élèves naïfs*, *Prof qui explique*, *Coach Exos*) avec dictée vocale, Mind Map interactive, Question/Réponses, Page Blanche (avec bilan ✅/❌/⚠️ et dictée vocale), Texte Erroné à corriger, Répétition Espacée (SM-2) + « À réviser aujourd'hui », Podcast Audio façon NotebookLM, Fiche Express A4 imprimable, Examen Blanc chronométré `/20`.
- **Sorties riches** : Mode Slides relié au `PresentationStudio` existant (2 modes : *Textuelle* vs *Visuelle avec images*, prompt libre) et Export « Super HTML » autonome hors-ligne avec cases à cocher.
- **Organisation & Recherche transversale** : classement auto dans une taxonomie large de 18 thèmes, date de création, champ Classe/Niveau, et recherche hybride (plein texte + sémantique IA) avec lancement en 1 clic d'une **Session de révision transversale multi-cours** (ex. « la crise de 29 »).

## 2. Décisions Validées (One-Way Doors)
1. **Remplacement total** de `Cours & Formations` et `Mode Réviser` par un Studio unique + migration automatique sans perte des `learn_reports` existants (`ADR-0013`).
2. **Stockage binaire en BDD** (`LargeBinary` + SHA-256) + corbeille réversible (`is_deleted`, `deleted_at`) + Backup ZIP complet (`ADR-0013`).
3. **Cahier par blocs façon Notion + Tiroir Sources** : blocs déplaçables et commentables.
4. **OCR Auto + Manuel & Fidélité au doc par défaut** sur fichier uploadé.
5. **Persistance complète par cours** de toutes les activités, Mind Maps, bilans Page Blanche et fils des 5 Profs IA.
6. **Mode Slides** relié au `PresentationStudio` existant + **Super HTML** autonome tout-en-un configurable.
7. **Recherche hybride + Session de révision transversale multi-cours** en 1 clic.
8. **Bonus inclus** : SM-2, passerelles YouTube/VisualDoc/Tchat, dictée vocale, Podcast Audio TTS, Fiche Express A4 & Examen Blanc `/20`, et **routage automatique Google Vertex** par `gemini-3.5-flash-lite` dans tous les composants avec surcharge manuelle.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Architecture, Schéma BDD, Migration Alembic `0040` & Stockage Anti-Perte**
  `[One-Way] · [Runtime] · [~450 lines / 5 files] · [Seams checked: Yes]`
- [x] **T2 — Moteur Backend Cœur : Routage Vertex Auto, Taxonomie Thèmes, OCR Hybride, Ingestion & Backup ZIP**
  `[Two-Way] · [Runtime] · [~500 lines / 4 files] · [Seams checked: Yes]`
- [x] **T3 — Moteur Pédagogique : Activités, 5 Profs IA, Répétition Espacée (SM-2), Podcast Audio & Recherche Transversale**
  `[Two-Way] · [Runtime] · [~500 lines / 4 files] · [Seams checked: Yes]`
- [x] **T4 — API FastAPI `/api/courses/*`, Passerelle Slides (`PresentationStudio`) & Export « Super HTML » Autonome**
  `[Two-Way] · [Runtime] · [~500 lines / 4 files] · [Seams checked: Yes]`
- [x] **T5 — Frontend API Client & Coque du Studio Unifié (Bibliothèque, Filtres, Corbeille, Backup ZIP, Création & Recherche Transversale)**
  `[Two-Way] · [Runtime] · [~480 lines / 4 files] · [Seams checked: Yes]`
- [x] **T6 — Frontend Cahier Modulaire de Cours (Blocs Déplaçables, Liseuse Document Inline, Commentaires & Tiroir Sources)**
  `[Two-Way] · [Runtime] · [~480 lines / 4 files] · [Seams checked: Yes]`
- [x] **T7 — Frontend Activités de Révision, 5 Profs IA (+ Dictée Vocale), Mind Map, Slides & Super HTML**
  `[Two-Way] · [Runtime] · [~500 lines / 5 files] · [Seams checked: Yes]`
- [x] **T8 — Remplacement Global dans l'App (`ToolsModal`, `ChatApp`, `/studio/learn`, `StudioStandaloneShell`, `chat_studio_tools`) & Vérification Finale**
  `[Two-Way] · [Runtime] · [~300 lines / 6 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Backend `pytest`** (`HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_courses_store.py backend/tests/test_courses_ingestion.py backend/tests/test_courses_activities.py backend/tests/test_courses_api.py backend/tests/test_learn_mode.py -q`) : **20 passed, 0 failed**.
- **Frontend `eslint --max-warnings 0`** sur `courses-api.ts`, `course-studio-modal.tsx`, `course-notebook-editor.tsx`, `course-activities-panel.tsx`, `course-tutors-panel.tsx`, `course-exports-panel.tsx`, `studio-standalone-shell.tsx` : **0 error, 0 warning**.
- **Frontend `typecheck`** (`npm --prefix frontend run typecheck`) : **PASS (0 error)**.
- **Frontend `test`** (`npm --prefix frontend test`) : **86 passed, 0 failed**.
- **Frontend `build`** (`npm --prefix frontend run build`) : **PASS** (`next build` Turbopack).

## 5. Prochaine Tranche
Aucune — Plan clôturé (`TERMINÉ`).
