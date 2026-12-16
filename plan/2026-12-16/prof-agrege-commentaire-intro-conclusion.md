# Plan — Studio Cours · Atelier « Prof Agrégé » Toutes Matières (Commentaire 2–3 Textes, Introduction, Conclusion & Plan)

- **Créé le** : 2026-12-16
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Étendre l'atelier d'exercices du Studio Cours pour que le module se comporte comme un **professeur agrégé dans toutes les matières** (pas uniquement Maths & Physique, mais aussi Français, Histoire-Géo, Philosophie, SES, SVT/SHS) :
- **Propositions automatiques de sujets sur le thème appris** générées par **`google/gemini-4-neon`** (au lieu de `gemini-4-hydrogen`).
- **4 formats d'entraînement guidés avec allers-retours socratiques et bilan `/20`** :
  1. **Commentaire / Corpus (2–3 textes)** : génère 2 à 3 textes/documents à analyser en lien avec le thème, un questionnaire progressif, des allers-retours de correction guidée et un bilan `/20`.
  2. **Atelier Introduction** (Français, Histoire-Géo, Philo, SES…) : l'élève rédige une introduction complète (accroche, contexte, problématique, annonce du plan) sur un sujet du thème ; le prof agrégé la critique critère par critère en allers-retours jusqu'à maîtrise + corrigé type + note `/20`.
  3. **Atelier Conclusion** : à partir d'un sujet et d'un plan donné sur le thème, l'élève rédige une conclusion (bilan répondant à la problématique + ouverture pertinente) avec allers-retours guidés + note `/20`.
  4. **Problématique & Plan détaillé** : l'élève élabore la problématique et la structure argumentée en 2–3 parties avec exemples du cours.
- **Accès unifié** : accessible directement dans l'onglet **Commentaire & Rédaction** ET via un 3e pôle **« Lettres · Histoire-Géo · SHS »** dans **Exos Maths & Physique** (bascule fluide sans dupliquer le moteur ni les sessions).

## 2. Deltas de Spécification (`specs/07-learning-studios.md`)

### ADDED
- **Formats « Prof Agrégé » dans l'atelier Commentaire (`commentary_engine.py`, `commentary_prompts.py`, `CommentaryLab.tsx`)** :
  - Paramètre optionnel `exercise_mode: Literal["corpus_commentary", "introduction", "conclusion", "essay_plan"] = "corpus_commentary"` sur `POST /api/flashback/commentary/themes/{theme_id}/topics` et `POST /api/flashback/commentary/themes/{theme_id}/sessions` (strictement rétro-compatible, défaut `"corpus_commentary"`).
  - En mode `corpus_commentary`, génère 2 à 3 textes/documents riches à analyser + 3 à 5 questions progressives + allers-retours socratiques.
  - En mode `introduction`, génère le sujet + 1–2 courts extraits/repères si pertinent + une grille d'étapes guidées (Accroche & contexte → Problématique → Annonce du plan → Rédaction intégrale) avec critique socratique d'un prof agrégé en allers-retours.
  - En mode `conclusion`, génère le sujet + le plan détaillé du développement déjà traité + étapes guidées (Bilan synthétique → Réponse à la problématique → Ouverture pertinente → Rédaction intégrale) avec allers-retours.
  - En mode `essay_plan`, génère un sujet de dissertation/composition + guidage sur l'analyse du sujet, la problématique et le plan en 2–3 parties.
  - Le `exercise_mode` est conservé dans la session (dans les métadonnées de `documents_json` / réponse sérialisée, 0 migration DB) pour que les allers-retours socratiques et l'évaluation `/20` appliquent exactement le barème d'un prof agrégé pour ce format.
- **Passerelle unifiée dans `WorkshopsPanel` / `StemExerciseLab`** :
  - Ajout d'un bouton de discipline **« Lettres · Hist-Géo · SHS »** dans `StemExerciseLab` qui bascule directement sur l'onglet **Commentaire & Rédaction** (renommé de *Commentaire* en *Commentaire & Rédaction*).

### MODIFIED
- **Routage modèle `propose_commentary_topics`** (`commentary_engine.py`) : passe de `google/gemini-4-hydrogen` (via `PROGRESSIVE_BATCH` `GENERAL`) à **`google/gemini-4-neon`** explicite (génération de dossier sur `Neon`, dialogue socratique & bilan `/20` sur **`google/gemini-4-argon`**).

### REMOVED
- Aucune suppression (strictement additif ; 0 migration DB).

## 3. Décisions Validées (One-Way Doors)
- **Zéro migration DB** : réutilisation intégrale de `fb_commentary_sessions` et du moteur socratique existant (`commentary_engine.py`) ; le `exercise_mode` est porté dans la charge JSON existante et exposé par le sérialiseur.
- **Modèles garantis** : `google/gemini-4-neon` pour la proposition de sujets et la génération de dossiers/textes ; `google/gemini-4-argon` pour les allers-retours socratiques et l'évaluation `/20`.

## 4. Découpage & Suivi des Tranches
- [x] **T1 — Backend Prompts & Moteur « Prof Agrégé » (`commentary_prompts.py`, `commentary_engine.py`, `commentary_router.py`) + Tests**
  `[Two-Way] · [Runtime] · [~220 lines / 4 files] · [Seams checked: Yes]`
- [x] **T2 — Frontend `CommentaryLab.tsx` (Sélecteur 4 formats Prof Agrégé) + Passerelle `StemExerciseLab` / `WorkshopsPanel` + Tests**
  `[Two-Way] · [Runtime] · [~160 lines / 4 files] · [Seams checked: Yes]`

## 5. Journal de Preuves
- **Backend** : `commentary_prompts.py`, `commentary_engine.py`, `commentary_router.py`, `test_flashback_stem_exercises.py` — `.venv/bin/python -m pytest tests/test_flashback_stem_exercises.py` : `7 passed`.
- **Frontend** : `commentaryApi.ts`, `CommentaryLab.tsx`, `WorkshopsPanel.tsx`, `StemExerciseLab.tsx`, `flashback-studio.test.mjs` — `20/20 pass` Node tests, `npx eslint --max-warnings 0 ...` (`0` erreur/warning), `npm run typecheck` (`0` erreur).

## 6. Prochaine Tranche
Aucune — plan **TERMINÉ** et deltas fusionnés dans `specs/07-learning-studios.md`.
