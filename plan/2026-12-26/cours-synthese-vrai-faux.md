# Plan & Deltas — Composant « Synthèse Vrai / Faux (20 questions) » dans le Studio Cours

- **Date** : 2026-12-26
- **Statut** : `TERMINÉ`
- **Domaine** : `specs/07-learning-studios.md` (Studio Cours / Flashback)

## Objectif
Ajouter dans la vue Cours (`CourseTripleViewer`) un composant interactif **« Synthèse V/F »** générant **20 questions Vrai / Faux exigeantes** par **Gemini 4 Neon High** (`google/gemini-4-neon`, `reasoning_effort="high"`), avec **4 niveaux de difficulté réglables** conçus pour pousser l'élève dans ses retranchements, l'inciter à relire des passages précis du cours et démonter ses fausses intuitions.

## Deltas de Spécification (`specs/07-learning-studios.md`)

### ADDED
- **Stockage `fb_themes.synthesis_tf_json` (migration `0062_add_theme_synthesis_tf` + `db_bootstrap.py`)** : Colonne JSON nullable stockant les séries de 20 questions Vrai/Faux indexées par niveau de difficulté (`decouverte`, `approfondi`, `exigeant`, `boss`). Isolation stricte par `user_id` (`404` BOLA).
- **Moteur Sprout `backend/app/flashback/synthesis_tf_engine.py`** :
  - `GET /api/flashback/themes/{theme_id}/synthesis-tf` : renvoie les séries déjà générées pour ce thème (100 % fonctionnel hors-ligne).
  - `POST /api/flashback/themes/{theme_id}/synthesis-tf` : génère un lot de 5 questions (`batch_index: 1..4`, total 20 questions) pour le niveau demandé (`difficulty`) via **Gemini 4 Neon High** (`standard_flash_model`, `thinking_budget=12_288` → `reasoning_effort="high"`, `max_output_tokens=12_288`), ancré sur `compile_theme_context_bundle(...)` et le profil élève.
  - Garde `503 OFFLINE_MODE` hors mode démo ; mode démo déterministe renvoyant 20 questions distinctes (4 lots × 5) calibrées par niveau.
  - Contrats pédagogiques par question : `statement` (autosuffisant, sans référence flottante), `is_true` (ratio équilibré ~45–55 % Vrai/Faux sans motif prévisible), `angle` (type de défi cognitif : piège classique, condition limite, nuance de définition, lien inter-notions, contre-intuition), `reread_cue` (indice de relecture du cours sans spoiler la réponse), `explanation` (correction argumentée), `trap_or_nuance` (fausse intuition déjouée), `course_reference` (citation humaine explicite d'une section du cours, zéro marqueur interne `[chunk_X]`), `reflection_prompt` (question de prolongement pour s'interroger).
  - Déduplication inter-lots : chaque lot `2..4` reçoit les énoncés déjà générés du même niveau pour garantir 20 questions uniques.
- **Composant UI `CourseSynthesisTfPanel.tsx` intégré dans `CourseTripleViewer.tsx`** :
  - Bouton **« Synthèse V/F »** dans la barre d'actions du cours (à côté de **« À quoi ça sert ? »**), ouvrant un tiroir interactif au-dessus du cours (permettant de faire défiler et relire le cours juste en dessous).
  - Sélecteur de 4 niveaux de difficulté : **Socle** (`decouverte`), **Pièges** (`approfondi`, défaut), **Retranchements** (`exigeant`), **Épreuve critique** (`boss`) + badge `Neon High`.
  - Génération progressive par lots de 5 (`5/20`, `10/20`, `15/20`, `20/20`) : **toutes les questions sont affichées en même temps** dans une liste verticale complète (les 5 premières apparaissent dès le lot 1, puis les suivantes s'ajoutent en direct jusqu'à 20).
  - Mécanique de validation aveugle (anti-devinette & relecture active) :
    1. L'élève remplit ses réponses **Vrai / Faux** sur les 20 affirmations (modifiables librement ; bouton facultatif **« Où relire ? »** par question pour orienter vers le passage du cours sans spoiler).
    2. Quand les 20 réponses sont remplies, il clique sur **« Valider mes 20 réponses »**.
    3. S'il reste des erreurs, le panneau affiche **uniquement le nombre d'erreurs** (ex. *« Essai n°1 : 4 erreurs sur 20 — Sans te dire lesquelles ! Relis le cours, doute et corrige tes réponses puis revalide. »*) **sans jamais indiquer quelles questions sont fausses**.
    4. L'élève peut ajuster ses réponses et revalider autant de fois que nécessaire (avec suivi de l'évolution : *4 erreurs → 2 erreurs → 0 erreur*).
    5. Déblocage progressif anti-blocage (opt-in explicite après au moins 1 essai) : bouton discret **« Indiquer les questions fausses »** (surligne les cartes en erreur sans donner l'explication) et bouton **« Voir le corrigé complet »**.
    6. À **20/20** (ou sur clic explicite « Voir le corrigé complet »), toutes les corrections détaillées se débloquent sous chaque carte (verdict, explication, piège déjoué, référence de cours, question de prolongement) avec bouton **« Recommencer »** et **« Monter d'un niveau »**.
    7. Persistance locale des réponses et tentatives par thème/niveau via `safe-storage`.

### MODIFIED
- **`CourseTripleViewer.tsx`** : ajout du bouton **« Synthèse V/F »** dans `topbarActions` et ouverture mutuellement exclusive avec le tiroir **« À quoi ça sert ? »** pour éviter toute surcharge verticale.

## Découpage en Slices
1. **Slice 1 — Persistance & Moteur IA (`Neon High`)** : colonne `synthesis_tf_json` (`models.py`, migration `0062`, `db_bootstrap.py`), `synthesis_tf_engine.py`, routes `GET`/`POST /api/flashback/themes/{theme_id}/synthesis-tf` dans `knowledge_router.py`, tests pytest (`test_flashback_synthesis_tf.py`, y compris vérification du routage prod `google/gemini-4-neon` + `thinking_budget > 8192` → `reasoning_effort="high"`).
2. **Slice 2 — UI Interactive & Ergonomie** : `CourseSynthesisTfPanel.tsx`, `CourseSynthesisTfPanel.module.css`, câblage dans `CourseTripleViewer.tsx`, test Node (`frontend/tests/flashback-synthesis-tf.test.mjs`).
3. **Slice 3 — Vérification, Merge Spec & Redémarrage Docker** : `pytest`, `tsc --noEmit`, `eslint --max-warnings 0`, `node --test`, fusion dans `specs/07-learning-studios.md`, mise à jour `HANDOFF.md`, `./scripts/start.sh`.
