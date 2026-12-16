# Plan — Audit & Mise à Niveau Globale : LaTeX 100 %, Schémas `clair-*` Partout & Triple Vérification dans Tous les Prompts

- **Créé le** : 2026-12-16
- **Statut** : TERMINÉ *(T1 & T2 livrées, vérifiées et fusionnées dans `specs/07-learning-studios.md`)*

## 1. Objectif Vérifiable
Fermer 100 % des trous identifiés lors de l'audit du Studio Cours sur les 3 axes :
1. **LaTeX 100 % fiable partout** :
   - Aligner `editorial_prestige.py` (Vue HTML « Cahier fun ») sur `latexMathPreview.ts` : réparer `[$ ... $]`, `$ ... $` espacés, `$\n...$`, entités HTML (`&infin;`, `&le;`, etc.).
   - Passer les titres/résumés de `StemSuggestionsPanel.tsx` par `MathText`.
2. **Schémas vectoriels `clair-*` partout (Prompts + Rendu)** :
   - **Cours HTML (« Cahier fun »)** : injecter `SCIENTIFIC_DIAGRAMS_COMPACT_PROMPT` dans `course_builder.py` (et `course_synthesizer.py` / `course_rewriter.py`) + hydrater les blocs `<pre><code class="language-clair-...">` (et `mermaid`) en vrais `<ChatDiagramBlock>` interactifs dans `PrestigeCourseHtmlView.tsx` (même mécanisme sûr que `.prestige-youtube-card`).
   - **Méthodo & Automatismes** : autoriser `clair-*` dans `methodo_engine.py` et passer `MethodoAutomatismesPanel.tsx` de `MathText` à `SmartMathContent`.
   - **Récitation 10×10, Fiches Mémo, Slides texte & Drill Rapide** : injecter `SCIENTIFIC_DIAGRAMS_COMPACT_PROMPT` dans `recitation_engine.py`, `studio_engine.py`, `workshops_engine.py` (Drill/Saboteur) et passer `ActiveRecallLabs.tsx` (Drill) à `SmartMathContent`.
3. **Triple vérification (3 relectures + 2 méthodes indépendantes) dans TOUS les prompts** :
   - Injecter `TRIPLE_VERIFICATION_GENERATION_RULE` / `TRIPLE_VERIFICATION_GRADING_RULE` partout où elle manquait encore :
     - `course_builder.py`, `course_synthesizer.py`, `course_rewriter.py`,
     - `methodo_engine.py`,
     - `pedagogical_prompts.py` (`build_flashcards_generation_prompt`),
     - `workshops_engine.py` (Page Blanche, Saboteur, Drill Rapide, Check & Repair),
     - `personas_chat.py` (commun aux 4 Personas),
     - `studio_engine.py` (Fiches Mémo) et `mindmap_engine.py`.

## 2. Découpage en Tranches
- [x] **T1 — Backend : LaTeX `editorial_prestige.py` + Triple Vérification & Schémas dans Tous les Prompts**
  `[Two-Way] · [Runtime] · [~140 lines / 9 files]`
- [x] **T2 — Frontend : Hydratation `ChatDiagramBlock` dans `PrestigeCourseHtmlView.tsx`, `SmartMathContent` dans `MethodoAutomatismesPanel` & `ActiveRecallLabs`, `MathText` dans `StemSuggestionsPanel` + Tests + Rebuild Docker**
  `[Two-Way] · [Runtime] · [~90 lines / 5 files]`
