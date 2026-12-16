# Plan & Deltas de Spécification — Blindage Quiz (Anti-Fuite & Choix Math) + Mode « Oscours, j'ai rien compris ! »

- **Créé le** : `2026-12-16`
- **Statut** : `TERMINÉ`
- **Domaine cible** : `specs/07-learning-studios.md`

---

## 1. Demande & Objectif Vérifiable

1. **Volet A — Blindage complet des Quiz (`stem`, `choices`, `correct_answer`, `explanation`) & Durcissement Universel LaTeX** :
   - Éliminer définitivement les fuites de réflexion/raisonnement interne de l'IA dans les QCM (`<think>...</think>`, `<internal_validation>...</internal_validation>`, monologues *« Passe 1/2/3 »*, *« Vérification par une 2e méthode »*, auto-rectifications) **à la génération ET rétroactivement à l'affichage** des sessions de quiz déjà enregistrées.
   - Corriger le bug de déduplication destructrice des choix QCM : empêcher `_normalize_option_for_dedup` d'effacer les bornes/opérateurs mathématiques (`[`, `]`, `-`, `+`, `<`, `>`, etc.) et empêcher `is_polluted_or_fragmentary_choice` de rejeter les réponses valides d'un seul caractère (`0`, `1`, `2`, `x`, `a`…), afin que des choix comme `$x \in [-3 ; 4[$`, `$x \in [-3 ; 4]$`, `$x \in ]-3 ; 4[$` et `$x \in ]-3 ; 4]$` ne soient plus réduits à 1 choix + 3 phrases génériques hors-sujet (*« Une généralisation abusive… »*, *« La proposition inverse… »*).
   - Corriger les derniers ratés de rendu LaTeX repérés dans les choix QCM et les textes du Studio Cours : ensembles/expressions LaTeX orphelins sans `$...$` (ex. `\{-1{,}5; 0\}`, `\{0; 1\}`, `\{1; 1{,}5\}`, `\left\{...\right\}`, `\left[...\right]`, `\dfrac`, `\overline`, `\widehat`, `\ce`, symboles grecs/logiques), lookahead `$ \{...\} $` avec espaces, et protection JSON contre les séquences d'échappement silencieuses (`\right` → `\r`, `\begin`/`\boxed` → `\b`, `\to`/`\tilde` → `\t`, `\forall` → `\f`, `\neg` → `\n`).

2. **Volet B — Nouveau mode « Oscours, j'ai rien compris ! » dans le Studio Cours** :
   - Offrir un parcours **« Déclic » pas-à-pas** (4 à 6 briques atomiques, **1 écran = 1 idée fondamentale**) conçu pour débloquer un élève perdu sans mur de texte ni jargon.
   - Chaque étape combine : ① l'idée clé en 1 phrase limpide, ② une analogie concrète personnalisée (profil élève) + **schéma vectoriel `clair-*`** automatique si pertinent, ③ un **traducteur de jargon** (*mot barbare → en vrai français*), ④ le **lien concret avec le cours** (formule/exemple décortiqué), un bouton **« Écouter l'étape »** (audio TTS à la demande via `synthesizeSpeech`), un **micro-check doux facultatif** (2–3 choix, sans note ni chrono), un bouton **« Encore plus simple / Autre analogie ↻ »** (remonte dans les prérequis / change d'angle) et un tiroir **« Poser une question bête »** (réponse courte 3–5 lignes sans jargon).
   - **Double accès** : onglet dédié **« Oscours ! »** dans la barre principale du thème (`StudioShell`) + boutons SOS contextuels depuis le **Cours**, une **question de Quiz ratée** et un **Exercice** (pré-ciblant la notion qui bloque).
   - **Persistance & Fin de parcours** : table PostgreSQL/SQLite `fb_oscours_sessions` (migration `0056`), historique et reprise par thème, plus écran de fin *« Après le déclic »* avec mini-bilan, glossaire traduit et 3 ponts (Quiz Découverte `2/10`, Export Flashcards FSRS 1-clic dédupliqué, Retour au Cours/Quiz/Exo).

---

## 2. Décisions Validées (One-Way Doors)

- **Blindage Quiz** : Couverture complète de `stem`, `choices` A/B/C/D, `correct_answer` et `explanation`, appliquée à la génération ET rétroactivement à la lecture des quiz existants ; déduplication math-safe préservant les caractères mathématiques discriminants et les réponses d'1 caractère.
- **Support principal « Oscours ! »** : Parcours « Déclic » pas-à-pas (1 écran = 1 idée) + tiroir « Question bête » contextuel sur l'étape.
- **Accès** : Double accès — onglet dédié « Oscours ! » dans la barre du thème (`StudioShell`, à côté de `Cours`) + boutons SOS contextuels depuis `CourseTripleViewer`, `QuizStepViewer` et `StemExerciseLab`.
- **Diagnostic d'entrée (1 clic)** : *« Je suis largué dès le début »* (`from_scratch`), *« Je bloque sur une notion / formule précise »* (`specific_concept` avec puces extraites du cours + champ libre), *« Je comprends le cours mais je bloque sur les exos »* (`course_ok_exos_hard`), ou pré-ciblé (`contextual_sos`).
- **Interactivité** : Micro-check doux et facultatif (sans note, sans chrono, bouton *« J'ai le déclic, suite → »* toujours accessible).
- **Multimodalité** : 14 moteurs vectoriels `clair-*` automatiques + lecture audio TTS à la demande (`synthesizeSpeech`), sans génération d'image bloquante.
- **Persistance DB (`One-Way Door`)** : Nouvelle table `fb_oscours_sessions` via migration Alembic réversible `0056_add_fb_oscours_sessions.py`, cloisonnée par `user_id` (`ON DELETE CASCADE`) et `theme_id` (`ON DELETE CASCADE`), accès croisé → `404`.
- **Fin de parcours** : Mini-bilan *« Ce que tu viens de débloquer »* + glossaire traduit + 3 ponts : Quiz Découverte (`difficulty_level=2`), Export Flashcards FSRS 1-clic dédupliqué, Retour à l'origine.

---

## 3. Deltas de Spécification (`specs/07-learning-studios.md`)

### ADDED

- **Assainissement anti-fuite de réflexion IA sur les Quiz (`clair_adapter.py`, `workshop_text_hygiene.py`, `workshops_engine.py`, `workshops_router.py`)** :
  - `ClairAiAdapter.generate_text` et `stream_text` suppriment systématiquement tout bloc `<think>...</think>` ou `<internal_validation>...</internal_validation>` (y compris une balise ouvrante non refermée en fin de texte).
  - `workshop_text_hygiene.py` expose un nettoyeur dédié (`strip_llm_reasoning_leaks`) qui purge dans `stem`, `choices`, `correct_answer` et `explanation` les balises `<think>` / `<internal_validation>` et les monologues de vérification interne (*« Passe 1/2/3 »*, *« Méthode directe / Vérification par une 2e méthode »*, *« Raisonnement interne »*, *« Auto-vérification »*, *« Rectification : »*), sans altérer les formules mathématiques légitimes ni le français pédagogique normal.
  - `sanitize_quiz_question_dict` applique ce nettoyage à la création (`generate_quiz_batch_5`) **et** rétroactivement à la lecture (`GET /api/flashback/workshops/themes/{theme_id}/quiz/sessions` et `create_failed_questions_retry_quiz`), tout en maintenant l'invariant `correct_answer in choices`.

- **Déduplication math-safe des choix QCM (`pedagogical_prompts.py`, `workshop_text_hygiene.py`, `workshops_engine.py`)** :
  - `_normalize_option_for_dedup` conserve explicitement les symboles mathématiquement discriminants (`[`, `]`, `(`, `)`, `{`, `}`, `+`, `-`, `=`, `<`, `>`, `≤`, `≥`, `≠`, `∈`, `∉`, `∪`, `∩`, `∞`, `^`, `_`, `/`, `|`, `!`, `;`, `,`).
  - La règle d'exclusion par recouvrement (`len(opt_norm)/len(correct_norm) > 0.78`) n'est **pas** appliquée lorsque l'option ou la réponse contient une expression mathématique/symbolique (`$`, chiffres, opérateurs, intervalles, variables isolées), afin que `[-3 ; 4[`, `[-3 ; 4]`, `]-3 ; 4[` et `]-3 ; 4]` restent 4 choix strictement distincts.
  - `is_polluted_or_fragmentary_choice` accepte les réponses courtes valides d'un seul caractère (chiffre, lettre, symbole mathématique ou `$x$`).
  - Les phrases génériques du `fallback_pool` (*« Une généralisation abusive… »*, *« La proposition inverse… »*) ne doivent jamais compléter une question lorsque des distracteurs mathématiques valides existent ; si après filtrage un item généré par le LLM compte moins de 2 ou 4 choix réellement distincts à cause d'un doublon réel sur une question mathématique/numérique, l'item défectueux est écarté plutôt que rempli par des phrases hors-sujet (sauf ultime repli de secours hors perte de session).

- **Durcissement universel LaTeX (`latexMathPreview.ts`, `editorial_prestige.py`, `json_utils.py`, `pedagogical_prompts.py`)** :
  - `fixBrokenMath` (`frontend/lib/flashback/latexMathPreview.ts`) répare les ensembles et délimiteurs LaTeX orphelins hors `$...$` : `\{...\}` (y compris avec accolades imbriquées comme `\{-1{,}5; 0\}` ou `\{\frac{1}{2}; 1\}`), `\left\{...\right\}`, `\left[...\right]`, `\left(...\right)`, `\dfrac`, `\tfrac`, `\binom`, `\overline`, `\widehat`, `\bar`, `\hat`, `\tilde`, `\ce`, `\text`, ainsi que les symboles LaTeX usuels (`\emptyset`, `\varnothing`, `\pm`, `\mp`, `\cdot`, `\div`, `\subset`, `\subseteq`, `\forall`, `\exists`, `\Rightarrow`, `\Leftarrow`, `\Leftrightarrow`, `\leftrightarrow`, `\leftarrow`, `\to`, `\mapsto`, lettres grecques) — sans jamais casser les montants en dollars (`10 $ et 20 $`) ni les blocs déjà délimités.
  - Les expressions espacées `$ \{...\} $` sont reconnues dans `latexMathPreview.ts` et `editorial_prestige.py` (ajout de `\\[{}\[\]()]` au lookahead des délimiteurs espacés).
  - `_LATEX_CTRL_CMD_RE` (`backend/app/flashback/ai/json_utils.py`) protège également `\begin`, `\boxed`, `\big*`, `\bullet`, `\forall`, `\neg`, `\nleq`, `\ngeq`, `\right*`, `\rceil`, `\rfloor`, `\rangle`, `\to`, `\top`, `\tilde`, `\tiny` contre l'interprétation JSON en caractères de contrôle (`\b`, `\f`, `\n`, `\r`, `\t`).
  - `LATEX_RULES_JSON` (`pedagogical_prompts.py`) rappelle explicitement que chaque choix QCM mathématique (y compris un simple ensemble `$\{-1{,}5 ; 0\}$`) doit être encadré par `$...$`.

- **Mode « Oscours, j'ai rien compris ! » (`0056_add_fb_oscours_sessions.py`, `models_learning.py`, `oscours_prompts.py`, `oscours_engine.py`, `oscours_router.py`, `OscoursPanel.tsx`)** :
  - **Table `fb_oscours_sessions`** (migration `0056_add_fb_oscours_sessions`, index `ix_fb_oscours_sessions_user_theme`) :
    - `id` (`String(36)` PK), `user_id` (`String(36)` FK `users.id ON DELETE CASCADE`), `theme_id` (`String(36)` FK `fb_themes.id ON DELETE CASCADE`), `entry_mode` (`from_scratch | specific_concept | course_ok_exos_hard | contextual_sos`), `source_origin` (`tab | course | quiz | exercise`), `target_topic` (`Text`), `source_context_json` (`JSON`), `title` (`String(240)`), `summary_markdown` (`Text`), `glossary_json` (`JSON`, liste `{term, plain_meaning, course_note}`), `steps_json` (`JSON`, 4 à 6 étapes `{step_index, title, core_idea, analogy_markdown, diagram_markdown, jargon_items, course_link_markdown, micro_check, simpler_versions, dumb_qa}`), `current_step_index` (`Integer`), `completed_steps_json` (`JSON`), `status` (`in_progress | completed`), `model_id` (`String(120)`), `created_at` (`DateTime(timezone=True)`), `updated_at` (`DateTime(timezone=True)`).
  - **Endpoints `/api/flashback/oscours/*`** (tous sous `require_current_user` + cloisonnement `user_id`, accès croisé → `404`, validation Pydantic `422` hors bornes) :
    - `GET /api/flashback/oscours/themes/{theme_id}/sessions` : liste des parcours du thème (triés par `updated_at DESC`), plus puces de concepts clés extraits du cours pour le sélecteur d'entrée.
    - `POST /api/flashback/oscours/themes/{theme_id}/sessions` (`201 Created`) : génère un parcours « Déclic » de 4–6 briques atomiques ancrées sur le bundle du thème (`entry_mode`, `source_origin`, `target_topic`, `source_context` optionnels) avec personnalisation via `fb_student_profiles` et schémas `clair-*` si pertinent ; repli déterministe propre en `DEMO_MODE`.
    - `GET /api/flashback/oscours/sessions/{session_id}` : détail d'une session.
    - `PATCH /api/flashback/oscours/sessions/{session_id}/progress` : met à jour `current_step_index`, `completed_steps_json` et `status` (`in_progress | completed`), avec bornes sur `step_index`.
    - `POST /api/flashback/oscours/sessions/{session_id}/steps/{step_index}/simpler` : génère et persiste une variante d'explication plus simple / prérequis amont dans `steps_json[step_index]["simpler_versions"]` (plafonné à 4 alternatives par étape, `422` au-delà ou `404` si étape invalide).
    - `POST /api/flashback/oscours/sessions/{session_id}/steps/{step_index}/ask` : répond en 3–5 lignes sans jargon à une « question bête » contextualisée sur l'étape et le cours, et persiste la paire Q/R dans `steps_json[step_index]["dumb_qa"]` (plafonné à 10 questions par étape et question non vide ≤ 800 caractères).
    - `POST /api/flashback/oscours/sessions/{session_id}/export-fsrs` : crée ou complète un jeu de flashcards FSRS v5 (`Oscours — <titre>`) avec déduplication sur le recto normalisé.
    - `DELETE /api/flashback/oscours/sessions/{session_id}` : supprime la session (`204 No Content`).
  - **Contrat UI (`OscoursPanel`, `StudioShell`, `CourseTripleViewer`, `QuizStepViewer`, `StemExerciseLab`, `WorkshopsPanel`)** :
    - Nouvel onglet `oscours` (« Oscours ! ») dans `StudioShell` entre `Cours` et `Chat`.
    - Boutons SOS contextuels (*« Oscours ! J'ai pas compris »*) dans `CourseTripleViewer`, `QuizStepViewer` (lorsqu'une réponse est fausse ou sur la carte courante) et `StemExerciseLab` (sur l'énoncé / correction), ouvrant l'onglet `oscours` et pré-remplissant/lançant le parcours ciblé avec bouton de retour vers l'origine.
    - Rendu des formules LaTeX et 14 moteurs `clair-*` via `SmartMathContent` ; lecture vocale à la demande via `synthesizeSpeech` ; micro-check doux facultatif (jamais bloquant) ; écran de fin *« Après le déclic »* avec mini-bilan, glossaire traduit, bouton *« Lancer un Quiz Découverte (2/10) »*, bouton *« Sauver les bases en Flashcards FSRS »* et bouton *« Retourner d'où je viens »*.

### MODIFIED

- **`build_quiz_generation_prompt` (`backend/app/flashback/pedagogical_prompts.py`)** : remplacement de la double injection de `TRIPLE_VERIFICATION_GENERATION_RULE` (qui demandait `verification_notes` et `solution_markdown` hors schéma QCM) par une règle silencieuse dédiée aux QCM (`TRIPLE_VERIFICATION_QCM_SILENT_RULE`) effectuant la triple vérification exclusivement en interne (`raisonnement`), et interdisant explicitement toute mention de « Passe 1/2/3 », de vérification ou de monologue dans `stem`, `choices`, `correct_answer` et `explanation`.

### REMOVED

- Retrait de l'effacement destructif des crochets/signes mathématiques (`[ ] - + < > = ...`) dans `_normalize_option_for_dedup` (`pedagogical_prompts.py`) et du rejet abusif `len(stripped) < 2` sur les réponses mathématiques d'un caractère dans `is_polluted_or_fragmentary_choice` (`workshop_text_hygiene.py`).

### Critères d'Acceptation Vérifiables

- [x] `validate_and_shuffle_quiz_options` préserve intégralement les 4 intervalles `["$x \\in [-3 ; 4[$", "$x \\in [-3 ; 4]$", "$x \\in ]-3 ; 4[$", "$x \\in ]-3 ; 4]$"]` ainsi que les choix courts d'un caractère (`"0"`, `"1"`, `"-1"`, `"2"`) sans injecter de phrases du `fallback_pool`.
- [x] `sanitize_quiz_question_dict` supprime les balises `<think>...</think>`, `<internal_validation>...</internal_validation>` et les segments de vérification interne (*« Passe 1… »*, *« Vérifions… »*, *« En fait non… »*) dans `stem`, `choices`, `correct_answer` et `explanation`, à la génération ET lors du `GET /api/flashback/workshops/themes/{theme_id}/quiz/sessions`.
- [x] `fixBrokenMath` et `splitTextWithMath` rendent sans erreur KaTeX les ensembles LaTeX orphelins `\{-1{,}5; 0\}`, `\{0; 1\}`, `\{1; 1{,}5\}`, `\left]-\infty ; 2\right]`, `$ \{0; 1\} $` et `\dfrac{1}{2}`, sans altérer `10 $ et 20 $` ; `_LATEX_CTRL_CMD_RE` dans `json_utils.py` préserve `\right`, `\begin`, `\boxed`, `\to`, `\tilde`, `\forall`, `\neg` dans les JSON LLM.
- [x] `build_quiz_generation_prompt` n'injecte plus deux fois `TRIPLE_VERIFICATION_GENERATION_RULE` et ne demande ni `verification_notes` ni `solution_markdown` dans le JSON QCM.
- [x] La migration Alembic `0056_add_fb_oscours_sessions` exécute proprement `upgrade -> downgrade -> upgrade` sur SQLite/PostgreSQL et cloisonne `fb_oscours_sessions` par `user_id` et `theme_id` (`ON DELETE CASCADE`).
- [x] Les 8 routes `/api/flashback/oscours/*` exigent l'authentification (`401` anonyme), isolent strictement par `user_id` (`404` sur accès croisé), génèrent un parcours valide en `DEMO_MODE` comme avec adaptateur IA mocké, persistent les versions `simpler` (max 4/étape), les réponses `ask` (max 10/étape), la progression et l'export FSRS dédupliqué.
- [x] Côté frontend, l'onglet « Oscours ! » est accessible depuis `StudioShell` et via les boutons SOS de `CourseTripleViewer`, `QuizStepViewer` et `StemExerciseLab` ; `npm run typecheck`, `npm run lint` (`--max-warnings 0`) et les tests Node `frontend/tests/flashback-oscours.test.mjs` passent à 0 erreur.

---

## 4. Découpage & Suivi des Tranches

- [x] **T1a — Blindage Quiz : Anti-fuite de réflexion + Déduplication math-safe des choix A/B/C/D**
  `[Two-Way] · [Runtime] · [~240 lines / 4 files] · [Seams checked: Yes]`
  - Périmètre : `backend/app/flashback/pedagogical_prompts.py`, `backend/app/flashback/ai/clair_adapter.py`, `backend/app/flashback/workshop_text_hygiene.py`, `backend/app/flashback/workshops_engine.py`, tests `backend/tests/test_flashback_quiz_hygiene.py`.

- [x] **T1b — Durcissement Universel LaTeX (Ensembles `\{...\}`, Commandes Orphelines & Échappements JSON)**
  `[Two-Way] · [Runtime] · [~140 lines / 3 files] · [Seams checked: Yes]`
  - Périmètre : `frontend/lib/flashback/latexMathPreview.ts`, `backend/app/flashback/editorial_prestige.py`, `backend/app/flashback/ai/json_utils.py`, tests `frontend/tests/flashback-latex.test.mjs` et `backend/tests/test_flashback_quiz_hygiene.py`.

- [x] **T2 — Modèle de données & Migration Alembic `0056` (`fb_oscours_sessions`)**
  `[One-Way] · [Runtime] · [~160 lines / 2 files] · [Seams checked: Yes]`
  - Périmètre : `backend/migrations/versions/0056_add_fb_oscours_sessions.py`, `backend/app/flashback/models_learning.py`, tests aller-retour migration dans `backend/tests/test_flashback_oscours.py`.

- [x] **T3 — Moteur Backend & API REST `/api/flashback/oscours/*`**
  `[Two-Way] · [Runtime] · [~450 lines / 4 files] · [Seams checked: Yes]`
  - Périmètre : `backend/app/flashback/oscours_prompts.py`, `backend/app/flashback/oscours_engine.py`, `backend/app/flashback/routers/oscours_router.py`, `backend/app/flashback/routers/__init__.py`, tests API & isolation dans `backend/tests/test_flashback_oscours.py`.

- [x] **T4a — Frontend « Oscours ! » : Client API & Parcours Déclic (`OscoursPanel`)**
  `[Two-Way] · [Runtime] · [~460 lines / 3 files] · [Seams checked: Yes]`
  - Périmètre : `frontend/lib/flashback/oscoursApi.ts`, `frontend/components/flashback/OscoursPanel.tsx`, `frontend/components/flashback/OscoursPanel.module.css`.

- [x] **T4b — Intégration `StudioShell`, Boutons SOS Contextuels, Ponts & Tests Frontend**
  `[Two-Way] · [Runtime] · [~260 lines / 6 files] · [Seams checked: Yes]`
  - Périmètre : `frontend/components/flashback/StudioShell.tsx`, `frontend/components/flashback/QuizStepViewer.tsx`, `frontend/components/flashback/WorkshopsPanel.tsx`, `frontend/components/flashback/StemExerciseLab.tsx`, `frontend/components/flashback/CourseTripleViewer.tsx`, tests `frontend/tests/flashback-oscours.test.mjs`.

---

## 5. Journal de Preuves

- **Backend** : `cd backend && .venv/bin/python -m pytest tests/test_flashback_quiz_hygiene.py tests/test_flashback_oscours.py tests/test_flashback_stem_exercises.py tests/test_flashback_foundation.py` → **`24 passed`**, 0 échec (inclut aller-retour Alembic `0056`, isolation `user_id` → `404`, assainissement rétroactif `GET /quiz/sessions`, préservation intervalles & réponses 1 car., protection JSON LaTeX).
- **Frontend** : `cd frontend && npm run typecheck` (`0 erreur`), `npx eslint --max-warnings 0` sur les 9 fichiers touchés (`0 erreur / 0 warning`), `node --test tests/flashback-latex.test.mjs tests/flashback-oscours.test.mjs tests/flashback-studio.test.mjs` → **`13/13 pass`**.

---

## 6. Prochaine Tranche

Aucune — plan clos et fusionné dans `specs/07-learning-studios.md`.
