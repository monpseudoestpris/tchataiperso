# Plan — Quiz Diagnostic d'Entrée dans « Oscours » (Studio Cours)

- **Créé le** : 2026-12-17
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable

**Demande utilisateur** :
> « dans oscours dans cours, mettre au début un quizz pour juger de la compréhension de l'élève pour savoir s'il a rien compris du tout ou si en fait ça va »

**Objectif vérifiable** :
Permettre à l'élève, dès l'ouverture de l'onglet **« Oscours ! »** d'un thème dans le Studio Cours, de passer un **mini-quiz diagnostic express en 4 questions** (sans note punitive, avec option explicite *« Je ne sais pas du tout »*) pour évaluer rapidement son niveau réel de compréhension :
1. **Verdict « En fait, ça va ! »** (`all_good`, ≥ 75 % de bonnes réponses et 0 « Je ne sais pas ») : rassure l'élève, affiche ce qu'il maîtrise déjà, et lui propose de passer directement au Quiz / retourner au Cours (ou de cibler le seul point éventuellement manqué).
2. **Verdict « Tu as déjà des bases ! »** (`partial`, 40 % à 74 %, ou ≥ 75 % avec au moins 1 « Je ne sais pas ») : distingue clairement les notions acquises des points précis qui bloquent, et propose en 1 clic un parcours Oscours **ciblé sur ses seuls points faibles**.
3. **Verdict « On repart de zéro, sans stress »** (`from_scratch`, < 40 %) : dédramatise et lance en 1 clic un parcours Oscours **depuis les bases**, calibré sur les questions ratées / ignorées.
4. **Aucune obligation bloquante** : les boutons d'accès direct existants (*« Je suis largué dès le début »*, *« Je comprends le cours, pas les exos »*, notion précise) restent accessibles sous la carte diagnostic si l'élève souhaite sauter l'évaluation.

## 2. Décisions Validées (One-Way Doors)

- **Zéro migration DB** : le quiz diagnostic est généré à la volée sur un nouvel endpoint dédié (`POST /api/flashback/oscours/themes/{theme_id}/diagnostic-quiz`), son verdict est calculé de manière déterministe côté client (`oscoursDiagnostic.ts`), et le bilan diagnostic est transmis dans `source_context` (colonne `source_context_json` déjà existante sur `fb_oscours_sessions`) lors du lancement d'un parcours Oscours personnalisé.
- **Anti-accrétion (modules Sprout)** : `oscours_engine.py` (815 L) et `OscoursPanel.tsx` (1013 L) dépassant 800 lignes, toute la nouvelle logique est extraite dans des modules dédiés (`backend/app/flashback/oscours_diagnostic.py`, `frontend/lib/flashback/oscoursDiagnostic.ts`, `frontend/components/flashback/OscoursDiagnosticCard.tsx`).

## 3. Deltas de Spécification (`specs/07-learning-studios.md`)

### ADDED
- **[Endpoint Quiz Diagnostic Oscours]** : `POST /api/flashback/oscours/themes/{theme_id}/diagnostic-quiz` (authentifié `require_current_user`, isolé par `user_id`, thème inconnu ou autre utilisateur → `404`, anonyme → `401`). Corps JSON optionnel `{ "target_topic": "" }` (`max_length=500`, `extra="forbid"`). Retourne `{ "theme_id", "target_topic", "questions": [...] }` contenant **4 questions QCM progressives** (`level`: `"base" | "concept" | "application" | "nuance"`), chacune avec `id`, `concept_tag`, `question`, `choices` (3 choix distincts, sans fuite de raisonnement ni option absurde), `correct_index` (`0..2`) et `explanation` (feedback court et bienveillant).
- **[Règle Démo vs Production sur le Quiz Diagnostic]** : En mode démo hors-ligne (`_is_offline_demo_vertex`), retourne 4 questions déterministes adaptées au thème/sujet sans appel réseau. Hors démo, utilise `compile_theme_context_bundle` + `ModelRouter` (`DifficultyTier.EASY`, `response_mime_type="application/json"`, `TRIPLE_VERIFICATION_QCM_SILENT_RULE`, purge `strip_thinking_tags` + `strip_llm_reasoning_leaks`), avec au plus 2 tentatives JSON et **aucun repli silencieux vers le payload démo** (lève `AiProviderError` → HTTP `502` si réponse invalide).
- **[Moteur de Verdict Diagnostic Déterministe]** : `evaluateOscoursDiagnostic(questions, answers)` calcule `score`, `total`, `dontKnowCount`, `ratio`, `masteredConcepts`, `weakConcepts`, `missedQuestions`, `recommendedEntryMode` et un `verdict` en 3 paliers :
  - `all_good` : `ratio >= 0.75` et `dontKnowCount === 0` ;
  - `partial` : `ratio >= 0.4` et non `all_good` ;
  - `from_scratch` : `ratio < 0.4`.
- **[UX Quiz Diagnostic au Début d'Oscours]** : Sur l'écran d'accueil de `OscoursPanel` (avant les boutons d'entrée directs), une carte mise en avant propose **« Faire le mini-quiz diagnostic (4 questions · 1 min) »** (désactivée proprement en Mode Hors-Ligne avec `OFFLINE_DISABLED_REASON`). Pendant le quiz, chaque question affiche 3 choix + un bouton explicite **« Je ne sais pas du tout »** (évite de deviner au hasard). L'écran de bilan affiche le verdict bienveillant, les notions acquises vs à revoir, les explications des questions ratées, et des actions 1-clic adaptées au verdict (lancer un parcours Oscours ciblé sur les lacunes ou depuis zéro, passer au Quiz Découverte, ou retourner au Cours).

### MODIFIED
- **[Personnalisation du Parcours Oscours via `source_context`]** : `build_oscours_path_prompt` (`oscours_prompts.py`) détecte la présence d'un bilan diagnostic dans `source_context` (`diagnostic_verdict`, `mastered_concepts`, `weak_concepts`, `missed_questions`) et instruit l'IA de **ne pas réexpliquer les notions déjà acquises** afin de consacrer les 4 briques aux lacunes réelles identifiées.

### REMOVED
- Aucun comportement ou contrat existant supprimé (les 10 routes `/api/flashback/oscours/*` et les 3 entrées directes d'Oscours restent inchangées et rétro-compatibles).

## 4. Découpage & Suivi des Tranches

- [x] **T1 — Backend Quiz Diagnostic Oscours & Prompt Adaptatif**
  `[Two-Way] · [Runtime] · [~220 lines / 4 files] · [Seams checked: Yes]`
  - Créer le module Sprout `backend/app/flashback/oscours_diagnostic.py` (prompt diagnostic anti-fuite, normalisation 4 questions / 3 choix, payload démo, garde production anti-fallback démo).
  - Ajouter `POST /api/flashback/oscours/themes/{theme_id}/diagnostic-quiz` dans `backend/app/flashback/routers/oscours_router.py`.
  - Enrichir `build_oscours_path_prompt` dans `backend/app/flashback/oscours_prompts.py` pour exploiter `diagnostic_verdict` / `mastered_concepts` / `weak_concepts` / `missed_questions`.
  - Étendre `backend/tests/test_flashback_oscours.py` (401 anonyme, 404 thème étranger, 200 payload 4 questions, garde prod `AiProviderError` 2 appels sans fallback démo, injection diagnostic dans le prompt).

- [x] **T2 — Frontend Quiz Diagnostic (`OscoursDiagnosticCard`) & Intégration `OscoursPanel`**
  `[Two-Way] · [Runtime] · [~320 lines / 5 files] · [Seams checked: Yes]`
  - Créer `frontend/lib/flashback/oscoursDiagnostic.ts` (types DTO, appel `generateOscoursDiagnosticQuiz`, fonction pure `evaluateOscoursDiagnostic`).
  - Créer `frontend/components/flashback/OscoursDiagnosticCard.tsx` (interface 4 questions + bouton *« Je ne sais pas du tout »* + bilan 3 verdicts + ponts 1-clic).
  - Brancher `OscoursDiagnosticCard` en tête de l'écran d'accueil de `frontend/components/flashback/OscoursPanel.tsx` (+ styles dédiés dans `OscoursPanel.module.css`).
  - Étendre `frontend/tests/flashback-oscours.test.mjs` (tests unitaires `evaluateOscoursDiagnostic` sur les 3 verdicts, cas `dont_know`, cas 3/4, et câblage UI) + exécuter `npm run typecheck`, `npm run lint`, `npm test` et `pytest`.

## 5. Journal de Preuves

- **T1 (Backend)** : `backend/app/flashback/oscours_diagnostic.py`, `backend/app/flashback/oscours_prompts.py`, `backend/app/flashback/routers/oscours_router.py`, `backend/tests/test_flashback_oscours.py`
  - `cd backend && .venv/bin/python -m pytest tests/test_flashback_oscours.py` → `4 passed` (`0` échec).
- **T2 (Frontend)** : `frontend/lib/flashback/oscoursDiagnostic.ts`, `frontend/components/flashback/OscoursDiagnosticCard.tsx`, `frontend/components/flashback/OscoursPanel.tsx`, `frontend/components/flashback/OscoursPanel.module.css`, `frontend/tests/flashback-oscours.test.mjs`
  - `cd frontend && node --test tests/flashback-oscours.test.mjs` → `7/7 pass`.
  - `cd frontend && npm run typecheck` (`tsc --noEmit`) → `0` erreur.
  - `cd frontend && npx eslint components/flashback/OscoursDiagnosticCard.tsx components/flashback/OscoursPanel.tsx lib/flashback/oscoursDiagnostic.ts --max-warnings 0` → `0` erreur / `0` warning.
- **Spécifications** : deltas fusionnés dans `specs/07-learning-studios.md`.

## 6. Prochaine Tranche

Aucune (plan terminé).
