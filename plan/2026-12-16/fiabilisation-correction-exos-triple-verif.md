# Plan — Studio Cours · Fiabilisation Correction Exercices (Corrigé Transmis + Triple Relecture Multi-Méthodes)

- **Créé le** : 2026-12-16
- **Statut** : TERMINÉ *(T1 & T2 livrées, vérifiées et fusionnées dans `specs/07-learning-studios.md`)*

## 1. Demande & Objectif Vérifiable
Éliminer les faux négatifs en correction (ex. inéquation graphique répondue juste et marquée fausse) sur **tous les exercices** du Studio Cours :
1. L'agent qui génère l'exercice produit systématiquement le **corrigé complet structuré** (`expected_answer`, `accepted_answers`, `solution_markdown`, `verification_notes`) qui est transmis intégralement à l'agent correcteur **avec l'énoncé complet (`statement_markdown` / courbes `clair-plot`)**.
2. Imposer dans les prompts (générateurs ET correcteurs) de **relire 3 fois les solutions et de les vérifier par au moins 2 méthodes différentes** (méthode directe + contrôle inverse / point test / bornes ouvertes-fermées).

## 2. Deltas de Spécification (`specs/07-learning-studios.md`)

### ADDED
- Directives canoniques partagées `TRIPLE_VERIFICATION_GENERATION_RULE` et `TRIPLE_VERIFICATION_GRADING_RULE` dans `pedagogical_prompts.py`.
- Champs JSON rétro-compatibles `accepted_answers: list[str]` et `verification_notes: str` sur les questions d'exercices (`questions_json`, zéro migration DB).
- Transmission systématique de `statement_markdown` + clé de correction complète à `grade_single_question` (Exercices 6 matières, Photo d'exo, Variantes, Exos inline Tchat), ainsi qu'aux correcteurs Commentaire, Récitation 10×10 et Labos actifs.

### MODIFIED
- Normalisation tolérante QCM / notations mathématiques équivalentes dans `grade_single_question` (espaces, `$`, `U`/`\cup`, `<=`/`\le`, `;`/`,`).
- Routage correction `open` vers `DifficultyTier.HARD` (`google/gemini-4-neon`) pour la rigueur scientifique.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Directives Canoniques + Pipeline Exercices (`clair_adapter.py`, `pedagogical_prompts.py`, `stem_exercises_engine.py`, `stem_exercise_modes.py`, `stem_router.py`)**
  `[Two-Way] · [Runtime] · [~160 lines / 5 files] · [Seams checked: Yes]`
- [x] **T2 — Extension Tous Ateliers (`commentary_*`, `recitation_engine.py`) + Tests + Rebuild Docker**
  `[Two-Way] · [Runtime] · [~110 lines / 4 files] · [Seams checked: Yes]`
