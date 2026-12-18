# Plan — Studio Langues : Mode Prononciation (Mots libres & Phrases IA)

Créé le : 2026-12-17
Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
Ajouter un **mode Prononciation** dédié dans le **Studio Langues** (`LanguageStudio`) permettant à l'élève de s'entraîner à l'oral selon deux entrées :
1. **Mes mots & phrases** : l'élève tape un ou plusieurs mots (ou phrases) dans la langue cible et s'entraîne immédiatement à les répéter (avec option pour demander à l'IA d'en faire des phrases naturelles).
2. **Phrases générées par l'IA** : l'IA génère une série de phrases adaptées à la langue, à la variante régionale et au niveau CECRL du profil (par thème ou style : quotidien, sons difficiles/virelangues, professionnel).

Dans **tous les cas**, l'IA lit automatiquement chaque mot/phrase dans la bonne langue et variante (`POST /api/language/tts` + vitesse normale/lente), l'élève répète au micro, et l'IA écoute et juge sa prononciation via Gemini Audio multimodal (`POST /api/language/pronunciation/analyze` : score global, fluidité, intonation, diff mot à mot, mots mal prononcés et conseils articulatoires en français).

**Critères de succès mesurables** :
- Aucune migration DB requise (réutilisation de `LanguageProfile`, `award_xp`, `record_profile_activity`, `/api/language/tts` et `/api/language/pronunciation/analyze`).
- Nouvel onglet **Prononciation** accessible directement dans la navigation du Studio Langues et depuis la grille d'accueil (`HomePanel`).
- Lecture TTS automatique dans la langue/variante active + boutons `Réécouter` (`1x`) et `Lent` (`0.75x`) + réécoute de son propre enregistrement.
- Jugement phonétique IA systématique en mode en ligne sans double appel STT inutile (`skipTranscription` sur `VoiceRecorderButton`).
- Respect strict du cloisonnement `user_id` (`404` inter-utilisateurs) et du Mode Hors-Ligne (`503 OFFLINE_MODE` backend, contrôles désactivés frontend).

## 2. Deltas de Spécification (`specs/07-learning-studios.md`)

### ADDED
- **Mode Prononciation dédié (`/api/language/profiles/{profile_id}/pronunciation/*` & onglet `Prononciation`)** :
  - `POST /api/language/profiles/{profile_id}/pronunciation/generate` (protégé `current_user`, cloisonné `user_id`, accès croisé → `404`) génère une liste structurée d'items à prononcer (`{ title, intro_fr, items: [{ text, translation, transliteration, focus_fr }], model_used }`) selon deux modes :
    - `mode="sentences"` : génère `count` (`3..10`, défaut `6`) phrases graduées sur un `theme_id` du catalogue ou un `theme_label` libre (≤ 160 car.), avec un `style` parmi `natural | phonetics | professional` (défaut `natural`).
    - `mode="from_words"` : génère `count` (`3..10`) phrases naturelles intégrant les `seed_words` fournis par l'élève (1 à 12 mots/expressions non vides, ≤ 120 car. chacun ; rejet `400` si liste vide).
    - En `demo_mode=True`, retourne un jeu déterministe sans appel externe ; en mode hors-ligne (`offline_mode=True`), échoue immédiatement avec `503 OFFLINE_MODE`.
  - `POST /api/language/profiles/{profile_id}/pronunciation/complete` (protégé `current_user`, cloisonné `user_id`) valide une session de prononciation (`items_practiced: 1..50`, `average_score_pct: 0..100`), attribue un gain XP borné (`min(20, max(5, items_practiced * 3))`), met à jour la série/activité du profil et retourne `{ progress, profile }`.
  - **Parcours Frontend (`LanguagePronunciationPanel`)** :
    - Sous-mode **Mes mots & phrases** : saisie libre (un mot/phrase par ligne, ou séparés par `,` / `;`, plafonné à 20 items dédupliqués) lançant immédiatement la répétition (0 appel LLM), ou génération de phrases IA à partir de ces mots (`mode="from_words"`).
    - Sous-mode **Phrases générées par l'IA** : sélection de style, nombre de phrases, thème du catalogue ou sujet libre (`mode="sentences"`).
    - **Boucle Coach Oral** : lecture TTS automatique à l'affichage de chaque item (interrupteur *Lecture auto* activé par défaut), contrôles `Réécouter` (`1x`) et `Lent` (`0.75x`), enregistrement micro sans appel STT redondant (`VoiceRecorderButton` `skipTranscription=true`), réécoute locale de son propre enregistrement (URL objet révoquée au changement d'item/démontage), verdict visuel (`≥ 75 %` Réussi · `50–74 %` Presque · `< 50 %` À retravailler), scores Prononciation/Fluidité/Intonation, diff mot à mot, mots mal prononcés + conseils articulatoires en français, bouton *Réessayer*, et bilan de fin de session avec option *Retravailler mes points faibles*.
  - **Critères d'acceptation vérifiables** :
    - `POST /api/language/profiles/{id}/pronunciation/generate` renvoie `200` avec 3 à 10 items valides en modes `sentences` et `from_words`, renvoie `400` si `from_words` sans mot valide ou `style`/`mode` invalide, `404` sur un profil appartenant à un autre utilisateur, et `503 OFFLINE_MODE` hors-ligne.
    - `POST /api/language/profiles/{id}/pronunciation/complete` crédite l'XP du profil propriétaire et renvoie `404` pour un autre utilisateur.
    - `parsePronunciationInput` découpe proprement lignes/virgules/points-virgules, ignore les entrées vides, déduplique et borne à 20 items ; `pronunciationVerdict` classe correctement les 3 paliers (`passed` / `almost` / `retry`).

### MODIFIED
- **`analyze_pronunciation_audio` (`backend/app/language_pronunciation.py`)** : formulation du prompt ajustée pour évaluer indifféremment un mot isolé ou une phrase complète, et garde explicite `assert_online_provider` hors `demo_mode` (retourne `503 OFFLINE_MODE` en `0 ms` si le mode hors-ligne est actif).
- **`VoiceRecorderButton` (`frontend/components/voice-recorder-button.tsx`)** : ajout de la prop optionnelle rétro-compatible `skipTranscription?: boolean` (défaut `false`) permettant de transmettre uniquement le blob audio enregistré via `onRecordedBlob` sans lancer d'appel `/api/voice/transcribe` redondant.
- **`LanguageStudio` (`frontend/components/language-studio.tsx`)** : ajout de l'onglet `pronunciation` (*« Prononciation »*) dans la barre d'onglets et d'une tuile d'accès rapide dans `HomePanel`.

### REMOVED
- Aucune règle ou route existante supprimée (le mode *Shadowing* existant dans *Cours & oral* reste intact).

## 3. Décisions Validées (One-Way Doors)
Aucune porte à sens unique : pas de migration DB, pas de changement cassant d'API publique existante, pas de nouvelle dépendance.

## 4. Découpage & Suivi des Tranches

- [x] **T1 — Backend : Générateur de prononciation, complétion XP & tests pytest**
  `[Two-Way] · [Runtime] · [~190 lines / 3 files] · [Seams checked: Yes]`
  - `backend/app/language_pronunciation.py` : `generate_pronunciation_drills` (`sentences` + `from_words`, styles `natural`/`phonetics`/`professional`, garde `assert_online_provider`, démo déterministe) + affinage prompt `analyze_pronunciation_audio` (mot ou phrase + garde hors-ligne).
  - `backend/app/routers/language.py` : routes `POST /profiles/{profile_id}/pronunciation/generate` et `POST /profiles/{profile_id}/pronunciation/complete`.
  - `backend/tests/test_language_pronunciation_mode.py` : couverture complète (génération 2 modes, validation, isolation `404`, XP `complete`, hors-ligne `503`, analyse mot isolé).

- [x] **T2 — Frontend : Onglet Prononciation, Coach Audio & tests Node**
  `[Two-Way] · [Runtime] · [~420 lines / 6 files] · [Seams checked: Yes]`
  - `frontend/components/voice-recorder-button.tsx` : prop rétro-compatible `skipTranscription?: boolean`.
  - `frontend/lib/language-api.ts` : types & clients `generatePronunciationDrills`, `completePronunciationSession`.
  - `frontend/lib/language-pronunciation-helpers.ts` : parsing saisie libre, verdicts, bilan & filtrage points faibles.
  - `frontend/components/language-pronunciation-panel.tsx` + `frontend/components/language-studio.module.css` : interface complète 2 sous-modes + boucle Lecture auto → Micro → Verdict IA → Bilan.
  - `frontend/components/language-studio.tsx` : onglet `Prononciation` + tuile `HomePanel`.
  - `frontend/tests/language-pronunciation.test.mjs` : tests unitaires Node + `typecheck` + `lint` + `npm test`.

- [x] **T3 — *(Audit · Validé)* Correctifs Critiques Backend & Frontend**
  `[Two-Way] · [Runtime] · [~220 lines / 6 files] · [Seams checked: Yes]`
  - Backend : laisser remonter `OfflineModeError` en `503 OFFLINE_MODE` (`language_content.py`, `routers/language.py`, `language_pronunciation.py`) ; propager `card_id` dans `build_quiz` pour `/review-quiz` ; sécuriser `_safe_http_url` (anti-SSRF/mixed-content) et neutraliser `>>>` dans les prompts ; corriger `fill_blank` (`\b` + distracteurs sans article + déduplication).
  - Frontend : `key={ctx.profile.id}` sur `HomePanel` / `LanguageGamificationPanel` (anti-corruption profil sur test de positionnement) ; conserver le feedback `RepeatAndCheck` après `verdict` dans le quiz `speak` ; corriger hydration mismatch `localStorage` (`useSyncExternalStore`) ; garder `key` dynamique sur `MiniQuiz` après régénération ; corriger race `handleIllustrate` (`active.id`) et bouton Stop sur `ListenButtons`.

- [x] **T4 — *(Audit · Validé)* Quick-wins Ergonomie & Fonctions**
  `[Two-Way] · [Runtime] · [~280 lines / 6 files] · [Seams checked: Yes]`
  - Ajout d'un champ texte de secours dans `LanguageConversationPanel` (pouvoir converser sans micro).
  - Accès direct au Quiz dès l'ouverture d'une leçon sauvegardée + bouton « Abandonner » sur Erreurs & Positionnement + raccourcis clavier flashcards (`Espace` / `1-4`).
  - Allègement du header (regroupement des options `Gemini Audio` / `Illustrer` dans un popover *Réglages*) + possibilité de modifier la variante régionale et l'objectif XP dans `HomePanel` + suppression (`DELETE`) d'une leçon / conversation.

## 5. Journal de Preuves
- **Backend** : `cd backend && .venv/bin/python -m pytest tests/test_language_pronunciation_mode.py tests/test_language_api.py tests/test_language_foundations.py tests/test_language_tts_locale.py tests/test_language_v2.py tests/test_language_v3.py tests/test_offline_studios_and_brain.py` → **`26 passed`**.
- **Frontend** : `cd frontend && npm run typecheck` (`0` erreur), `npx eslint --max-warnings 0` sur les 13 fichiers touchés (`0` erreur / `0` warning), `node --test tests/language-pronunciation.test.mjs` → **`4/4 pass`**.
- **Specs** : deltas fusionnés dans `specs/07-learning-studios.md`.

## 6. Prochaine Tranche
Aucune — plan terminé.
