# Plan — Vidéos YouTube dans Documents Illustrés & Cours Générés (Formations)

- **Créé le** : 2026-12-13
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
1. **Documents Illustrés** : permettre d'importer une vidéo YouTube en **document principal** (`source_type="youtube"`) ou en **document/lien complémentaire**, en extrayant son transcript horodaté (`[MM:SS]`). L'agent IA (Tchat et Mode Vocal) exploite les documents et le transcript en fournissant des **liens cliquables vers la minute/seconde exacte** (`https://www.youtube.com/watch?v=<id>&t=<sec>s`) en complément des citations `[p. X]` et schémas WebP.
2. **Cours & Formations (`Course Builder` Flashback)** : permettre lors de la génération d'un cours de zéro (ou ajout de chapitres) de rechercher des vidéos YouTube explicatives via **SearXNG** (`engines=youtube`), récupérer leur transcript horodaté (SSRF-safe), vérifier par l'IA que la vidéo convient réellement, et injecter dans le HTML (« Cahier fun » v2 + export `.html`) les vidéos validées avec leur **résumé vérifié** et leurs **moments clés cliquables**.

## 2. Décisions Validées (One-Way Doors)
- **Zéro migration Alembic** : `VisualDocument.source_type` accepte `"youtube"`, `CourseGenerationSession.outline_json` stocke `include_youtube_videos`, et `CourseDocument.section_meta_json` stocke `videos`.
- **Sécurité HTML / CSP** : aucun `<iframe>` ni `src` externe autorisé dans `html_sanitizer.py` ; utilisation de `<figure class="prestige-youtube-card" data-youtube-id="...">` hydraté côté client en lecteur click-to-play `youtube-nocookie.com` validé par regex stricte `^[A-Za-z0-9_-]{11}$`.
- **Option YouTube Formations** : activée par défaut lorsque SearXNG est configuré (désactivable en 1 clic), plafond 1–2 vidéos vérifiées par partie.
- **Vidéo principale sans transcript** : rejet explicite `422` dans Documents Illustrés.

## 3. Découpage & Suivi des Tranches
- [x] **T1** — Backend Documents Illustrés (`visual_doc_youtube.py`, `routers/visual_docs.py`, `serializers.py`, `visual_documents.py`, `context.py`) · `[Two-Way] · [Runtime] · [~380 lines / 5 files] · [Seams checked: Yes]`
- [x] **T2** — Frontend Documents Illustrés (`api.ts`, `visual-doc-markdown.ts`, `visual-doc-modal.tsx`, `visual-doc-gallery.tsx`) · `[Two-Way] · [Runtime] · [~280 lines / 4 files] · [Seams checked: Yes]`
- [x] **T3** — Backend Formations Curation YouTube (`config_adapter.py`, `course_youtube_curator.py`, `course_builder.py`, `course_builder_router.py`) · `[Two-Way] · [Runtime] · [~420 lines / 4 files] · [Seams checked: Yes]`
- [x] **T4** — Rendu HTML & Frontend Formations (`html_sanitizer.py`, `course_documents_service.py`, `editorial_prestige.py`, `courseBuilderApi.ts`, `CourseBuilderBriefStep.tsx`, `CourseBuilderModal.tsx`, `PrestigeCourseHtmlView.tsx`, `PrestigeCourseHtmlView.module.css`) · `[Two-Way] · [Runtime] · [~340 lines / 8 files] · [Seams checked: Yes]`
- [x] **T5** — Tests automatisés (`test_visual_doc_youtube.py`, `test_flashback_course_youtube.py`, `visual-doc-youtube-links.test.mjs`), mise à jour `specs/07-learning-studios.md`, `specs/08-creative-studios-media.md` & `HANDOFF.md` · `[Two-Way] · [Runtime] · [~350 lines / 6 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Backend** : `PYTHONPATH=. .venv/bin/pytest tests/test_visual_doc_youtube.py tests/test_flashback_course_youtube.py tests/test_visual_documents.py tests/test_visual_doc_large_rulebooks.py tests/test_flashback_foundation.py tests/test_flashback_t2_ingestion_workspace.py -q` → **`50 passed, 0 failed`**.
- **Frontend** :
  - `npx tsc --noEmit` → **0 erreur**.
  - `npx eslint --max-warnings 0 lib/visual-doc-markdown.ts lib/api.ts components/visual-doc-modal.tsx components/visual-doc-gallery.tsx components/flashback/CourseBuilderBriefStep.tsx components/flashback/CourseBuilderModal.tsx components/flashback/PrestigeCourseHtmlView.tsx lib/flashback/courseBuilderApi.ts tests/visual-doc-youtube-links.test.mjs` → **0 erreur, 0 warning**.
  - `node --test tests/visual-doc-youtube-links.test.mjs tests/visual-doc-large-book.test.mjs tests/flashback-studio.test.mjs` → **`12/12 passed`**.

## 5. Prochaine Tranche
Aucune — plan **TERMINÉ**.
