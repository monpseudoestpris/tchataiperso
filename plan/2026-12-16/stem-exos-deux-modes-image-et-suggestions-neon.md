# Plan — Studio Cours · Exos Maths & Physique en 2 Modes (Sur mesure / Photo d'exo & Suggestions Auto Gemini 4 Neon)

- **Créé le** : 2026-12-16
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Enrichir l'onglet **Exos Maths & Physique** (`StemExerciseLab`) du Studio Cours avec **2 modes explicites** :
1. **Mode 1 — Sur mesure / Photo d'exo** : l'utilisateur décrit l'exercice souhaité en texte libre **et/ou** importe (clic, glisser-déposer ou collage `Ctrl+V`) 1 à 3 images d'un exercice ou d'une feuille d'exercices ; l'application lit les images en multimodal et génère un exercice **isomorphe inédit** (même compétence, même structure, **valeurs numériques/fonctions/paramètres renouvelés**).
2. **Mode 2 — Propositions auto du cours (Gemini 4 Neon)** : le modèle `google/gemini-4-neon` analyse le cours du thème courant et propose un **large catalogue de 8 à 12 pistes d'exercices variées et concrètes** couvrant toutes les compétences du chapitre (ex. pour *Fonctions* : lecture graphique, calcul d'images/antécédents, intervalles, résolution graphique d'équations/inéquations, tableau de variations, appartenance à une courbe, modélisation, synthèse contrôle…), lançables en 1 clic.

### Critères de succès mesurables
- L'onglet `Exos Maths & Physique` présente un sélecteur clair à 2 modes : **« Sur mesure / Photo d'exo »** et **« Propositions du cours (Neon) »**.
- En Mode 1, un upload d'image valide (`PNG`/`JPEG`/`WebP`, ≤ 10 Mo, max 3 images, magic bytes vérifiés) transmet les `MediaPart` au LLM avec consigne stricte de reproduction isomorphe à valeurs modifiées ; un fichier invalide (faux MIME, > 10 Mo, > 3 images) renvoie `400` / `413` proprement.
- En Mode 2, `POST /api/flashback/stem/themes/{theme_id}/suggestions` appelle `google/gemini-4-neon` (hors `demo_mode`) sur `compile_theme_context_bundle(...)` et retourne 8 à 12 suggestions structurées (titre, catégorie, résumé, niveau de difficulté, format, schémas vectoriels conseillés, prompt prêt à générer) ; un clic sur une carte génère directement la session d'exercice correspondante.
- Zéro régression sur les routes et tests STEM existants (`test_flashback_stem_exercises.py`, `tsc`, `eslint`).

## 2. Deltas de Spécification (`specs/07-learning-studios.md`)

### ADDED
- **Mode 1 — Génération sur mesure & reproduction depuis image(s) d'exercice** :
  - Nouvelle route `POST /api/flashback/stem/themes/{theme_id}/generate-from-image` (multipart `multipart/form-data`, authentifiée `require_current_user`, cloisonnée `user_id`, `404` si thème étranger/inexistant).
  - Accepte `images` (1 à 3 fichiers, `image/png`, `image/jpeg`, `image/webp`, taille max `10 Mo` par fichier, contrôle strict des **magic bytes** côté serveur ; `400` si format/magic bytes invalide ou 0 image, `413` si > 10 Mo) + champs formulaire (`discipline`, `level`, `exercise_format`, `visual_types` JSON/CSV, `topic_prompt` optionnel pour préciser une consigne complémentaire comme « uniquement l'exo 2 » ou « plus difficile »).
  - Traitement 100 % en mémoire bornée (aucune écriture disque non sollicitée), transmis via `MediaPart` à `vertex.generate_text(...)` avec consigne stricte : **identifier le type d'exercice, sa structure et ses compétences, puis générer un exercice inédit en changeant systématiquement toutes les valeurs numériques, coefficients, fonctions, points et contextes**.
  - En `demo_mode=True`, retourne une session d'exercice déterministe sans appel payant.
- **Mode 2 — Propositions automatiques d'exercices par Gemini 4 Neon** :
  - Nouvelle route `POST /api/flashback/stem/themes/{theme_id}/suggestions` (authentifiée `require_current_user`, cloisonnée `user_id`, `404` si thème étranger/inexistant ; corps JSON optionnel `{ discipline, level, force_refresh }`).
  - Lit le cours compilé du thème (`compile_theme_context_bundle`) et interroge explicitement **`google/gemini-4-neon`** (`ModelRouteDecision(model_id="google/gemini-4-neon", ...)`, `response_mime_type="application/json"`) pour produire **8 à 12 propositions d'exercices variées** couvrant largement les compétences du chapitre.
  - Chaque suggestion expose : `id`, `title`, `category` (ex. *Lecture graphique*, *Calcul algébrique*, *Intervalles*, *Modélisation*…), `summary` (1–2 phrases), `difficulty_badge` (`echauffement | classique | approfondissement | controle`), `discipline`, `level`, `exercise_format`, `visual_types` (sous-ensemble valide des moteurs vectoriels), `topic_prompt` (prompt détaillé prêt à l'envoi).
  - Un bouton « Actualiser les propositions » (`force_refresh=true`) permet de renouveler la sélection.
  - En `demo_mode=True` ou si le thème ne contient aucun document, fournit un catalogue de repli cohérent (8 propositions couvrant la discipline demandée) sans erreur.
- **Ergonomie 2 modes dans `StemExerciseLab`** :
  - Bascule segmentée en tête d'onglet entre **Mode 1 : Sur mesure / Photo d'exo** (champ texte + zone de dépôt/sélection/collage `Ctrl+V` d'images avec vignettes et suppression unitaire + sélecteurs discipline/niveau/format/visuels) et **Mode 2 : Propositions du cours (Neon)** (chargement automatique à l'ouverture du mode, filtre par catégorie/difficulté si pertinent, grille de 8–12 cartes riches cliquables lançant la génération en 1 clic + bouton « Actualiser »).

### MODIFIED
- **`StemExerciseLab` & `/api/flashback/stem/*`** : l'atelier `Exos Maths & Physique` ne se limite plus à un champ texte unique ; il supporte les deux modes (sur mesure texte/image et propositions automatiques Neon) tout en conservant intact le flux existant de résolution, indices `1→2→3`, correction `/20`, carnet d'erreurs et pont FSRS.

### REMOVED
- Aucune suppression (strictement additif ; zéro changement de schéma DB).

## 3. Décisions Validées (One-Way Doors)
- **Zéro migration DB** : les exercices générés depuis image ou depuis suggestion Neon sont stockés dans la table existante `fb_stem_exercise_sessions` (`topic_prompt` trace la source : consigne/suggestion ou `[Photo d'exo] ...`).
- **Sécurité upload** : validation stricte magic bytes (`PNG`/`JPEG`/`WebP`), plafond `10 Mo` × 3 fichiers max, traitement en mémoire sans persistance de l'image brute dans le vault.
- **Modèle dédié aux suggestions** : `google/gemini-4-neon` explicitement routé pour garantir rapidité et couverture large (8–12 pistes).

## 4. Découpage & Suivi des Tranches
- [x] **T1 — Backend Sprout (`stem_exercise_modes.py`) + Routes `/generate-from-image` & `/suggestions` + Tests**
  `[Two-Way] · [Runtime] · [~280 lines / 3 files] · [Seams checked: Yes]`
  - Module Sprout `backend/app/flashback/stem_exercise_modes.py` (anti-accrétion sur `stem_exercises_engine.py` déjà à 835 L) :
    - Validation magic bytes + taille des images (`validate_stem_reference_images`)
    - Génération multimodale isomorphe à valeurs renouvelées (`generate_stem_exercise_from_images`)
    - Génération des 8–12 suggestions Neon (`suggest_stem_exercises_for_theme`) + parsing/normalisation robuste + catalogue fallback démo.
  - Exposition dans `backend/app/flashback/routers/stem_router.py` (`POST /themes/{theme_id}/generate-from-image`, `POST /themes/{theme_id}/suggestions`).
  - Tests pytest complets dans `backend/tests/test_flashback_stem_exercises.py` (magic bytes, >10 Mo, >3 images, isolation `404` cross-user, chemin multimodal `MediaPart`, chemin suggestions Neon 8–12 items).
- [x] **T2 — Frontend `StemExerciseLab` 2 Modes (Upload/Paste Photo + Grille Suggestions Neon) + Tests**
  `[Two-Way] · [Runtime] · [~320 lines / 4 files] · [Seams checked: Yes]`
  - Client API typé dans `frontend/lib/flashback/stemExercisesApi.ts` (`generateThemeStemExerciseFromImages`, `fetchThemeStemSuggestions`, type `StemSuggestionDto`).
  - Sous-composant dédié `frontend/components/flashback/StemSuggestionsPanel.tsx` (grille de 8–12 cartes par catégorie/difficulté, filtre rapide, bouton « Actualiser », lancement 1-clic).
  - Mise à jour `frontend/components/flashback/StemExerciseLab.tsx` + `StemExerciseLab.module.css` (bascule 2 modes, zone drop/click/paste `Ctrl+V` 1–3 images avec aperçu miniature et suppression).
  - Vérifications : `npm run typecheck`, `eslint --max-warnings 0`, test frontend ciblé, mise à jour `specs/07-learning-studios.md` et `HANDOFF.md`.

## 5. Journal de Preuves
- **T1 (Backend)** : `backend/app/flashback/stem_exercise_modes.py`, `backend/app/flashback/routers/stem_router.py`, `backend/tests/test_flashback_stem_exercises.py` — `.venv/bin/python -m pytest tests/test_flashback_stem_exercises.py` : `5 passed`.
- **T2 (Frontend + Spec)** : `frontend/lib/flashback/stemExercisesApi.ts`, `frontend/components/flashback/StemSuggestionsPanel.tsx`, `frontend/components/flashback/StemExerciseLab.tsx`, `frontend/components/flashback/StemExerciseLab.module.css`, `frontend/tests/flashback-studio.test.mjs`, `specs/07-learning-studios.md` — `node --test tests/flashback-studio.test.mjs tests/flashback-latex.test.mjs` (`8/8 pass`), `npx eslint --max-warnings 0 ...` (`0` erreur/warning), `npm run typecheck` (`0` erreur).

## 6. Prochaine Tranche
Aucune — plan **TERMINÉ** et deltas fusionnés dans `specs/07-learning-studios.md`.
