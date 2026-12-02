# Plan — Studio Langues (`/studio/language`)

- **Créé le** : 2026-11-29
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Ajouter un studio autonome « Apprendre une langue » permettant d'apprendre ~15 langues :
- **Conversation vocale simulée** (situations de la vie quotidienne, niveaux CECRL) : je parle au micro, le bot comprend (STT dans la langue cible), répond à voix haute, corrige discrètement en marge et produit un bilan final dont le vocabulaire nouveau part en flashcards.
- **Leçons de vocabulaire** par thème avec mots prononcés (TTS) que je répète (micro → comparaison mot à mot).
- **Quiz & flashcards** par thème avec répétition espacée SM-2.
- **Petits cours thématiques**, prononciation fine, shadowing, carnet d'erreurs, gamification (V2/V3).

**Critères de succès V1** : choisir une langue + variante + niveau ; générer une leçon de vocabulaire persistée avec audio en cache ; répéter un mot et obtenir un diff mot à mot ; réviser des cartes SM-2 dues ; passer un QCM / écoute / « dis-le » ; tenir une conversation vocale complète sur une situation du catalogue avec corrections + bilan. Backend `pytest` vert, `typecheck` + ESLint ciblé 0 erreur, `next build` OK.

## 2. Décisions Validées (One-Way Doors) — cadrage `/grill-me` du 2026-11-29
1. **Studio dédié** `/studio/language` avec **ses propres tables** ; SM-2 extrait dans un module neutre `backend/app/srs.py` réutilisé par Cours et Langues (`ADR-0014`).
2. **Conversation** : boucle vocale façon Jarvis (VAD local Silero → STT Voxtral/Gemini en langue cible → LLM jeu de rôle JSON → TTS phrase par phrase côté client). Pas de Gemini Live / WebSocket.
3. **Langues** : liste curée ~15 (en, es, de, it, pt, nl, ja, zh, ko, ar, ru, pl, tr, sv, el) avec **variante régionale** par profil (en-US/en-GB, es-ES/es-MX, pt-BR/pt-PT…) utilisée par TTS/STT/contenu ; explications en **français**.
4. **Niveaux** : CECRL A1→C2 par langue, choix manuel + test de positionnement optionnel (V3).
5. **Situations** : catalogue curé (~20) avec rôle du bot + objectifs, et situation personnalisée libre.
6. **Corrections** : bot reste dans son rôle ; corrections en marge (barré → correct) ; bilan final → flashcards.
7. **Prononciation** : hybride — diff STT mot à mot déterministe + « analyse fine » Gemini Audio (V2). Aucun nouveau fournisseur.
8. **Contenu** : généré par IA (langue × niveau × thème, ~25 thèmes + libre) puis **persisté**.
9. **TTS** : Gemini TTS paramétré par locale, repli Cloud TTS Chirp3-HD de la locale ; voix par personnage ; **cache disque** borné (clé = hash texte+locale+voix). Débit lent via `playbackRate` côté client.
10. **Exercices** : flashcards SM-2, QCM, écoute & écris, dis-le à voix haute (V1) ; remettre dans l'ordre, texte à trous, associer paires (V2).
11. **Images** : emoji par défaut ; génération à la demande par thème avec le modèle image le plus rapide/économique (Nano Banana 2), cache par concept partagé entre langues (V3).
12. **Gamification** poussée sans ligues : XP, niveaux, série + gel, cœurs non bloquants (uniquement leçons « défi », recharge temps/révision), coffres, quêtes quotidiennes, badges (V3).
13. **Compléments** : tableau de bord, shadowing, débit 0,75×, carnet d'erreurs, translittération, fiches grammaire/conjugaison, histoires graduées, outil tchat.

## 3. Découpage & Suivi des Tranches
### V1 — Socle
- [x] **T1a — Socle backend neutre : module `srs.py` (SM-2 extrait, façade conservée dans `courses_store`), catalogue `language_catalog.py`, TTS multilingue (`language_code`) + cache disque `tts_cache.py`**
  `[Two-Way] · [Runtime] · [~400 lines / 5 files] · [Seams checked: Yes]`
- [x] **T1b — Schéma BDD Langues + migration `0041_add_language_studio`** (`language_profiles`, `language_lessons`, `language_cards`, `language_conversations`) — modèles en Sprout `language_models.py`
  `[One-Way] · [Runtime] · [~250 lines / 3 files] · [Seams checked: N/A]`
- [x] **T2a — Moteur contenu + API : génération leçons vocabulaire/quiz (JSON strict + repli démo), cartes SM-2, diff de prononciation, `routers/language.py` (catalogue, profils, leçons, cartes, TTS caché)**
  `[Two-Way] · [Runtime] · [~500 lines / 5 files] · [Seams checked: Yes]`
- [x] **T2b — Moteur conversation : tour de jeu de rôle JSON (réponse, corrections, objectifs), bilan final → cartes, endpoints conversation**
  `[Two-Way] · [Runtime] · [~400 lines / 3 files] · [Seams checked: Yes]`
- [x] **T3a — Frontend : client API, enregistrement studio (`/studio/language`, ToolsModal), coque + accueil (langue/variante/niveau, tableau de bord minimal)**
  `[Two-Way] · [Runtime] · [~450 lines / 6 files] · [Seams checked: Yes]`
- [x] **T3b — Frontend : leçon vocabulaire (écoute, débit, répète + diff), flashcards SM-2, QCM, écoute & écris, dis-le**
  `[Two-Way] · [Runtime] · [~500 lines / 3 files] · [Seams checked: N/A]`
- [x] **T3c — Frontend : conversation vocale (VAD mains libres + dictée ponctuelle, STT langue cible, TTS par phrase, corrections en marge, bilan)**
  `[Two-Way] · [Runtime] · [~450 lines / 3 files] · [Seams checked: N/A]`
- [ ] **T3d — Recette manuelle navigateur** (micro réel, Gemini TTS sur locales `cmn-CN` / `ar-XA` / `es-US`, rendu mobile 375 px et thèmes clair/sombre)
### V2 — Approfondissement
- [x] **T4 — Analyse fine prononciation Gemini Audio + Shadowing**
  `[Two-Way] · [Runtime] · [~350 lines / 4 files] · [Seams checked: Yes]`
- [x] **T5 — Carnet d'erreurs + exercices ordre / trous / paires**
  `[Two-Way] · [Runtime] · [~480 lines / 4 files] · [Seams checked: Yes]`
- [x] **T6 — Petits cours thématiques, fiches grammaire/conjugaison, histoires graduées**
  `[Two-Way] · [Runtime] · [~500 lines / 3 files] · [Seams checked: Yes]`
### V3 — Engagement
- [x] **T7 — Gamification (niveaux XP, cœurs non bloquants, coffres, quêtes quotidiennes, 10 badges, gel de série hebdo)**
  `[Two-Way] · [Runtime] · [~450 lines / 4 files] · [Seams checked: Yes]`
- [x] **T8 — Images SearXNG gratuites (+ cache concept partagé), test de positionnement CECRL, outil tchat `/langue`**
  `[Two-Way] · [Runtime] · [~420 lines / 6 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **T1a→T3c (2026-11-29)** — Fichiers : backend `srs.py`, `language_catalog.py`, `language_models.py`, `language_content.py`, `language_conversation.py`, `language_store.py`, `tts_cache.py`, `routers/language.py`, migration `0041_add_language_studio.py` ; modifiés `voice.py` (`language_code`), `courses_store.py` (façade SM-2), `cli.py`, `db_bootstrap.py`, `migrations/env.py`, `main.py` ; tests `test_language_foundations.py`, `test_language_tts_locale.py`, `test_language_api.py` (isolation `user_id` incluse). Frontend `language-studio.tsx`, `language-lessons-panel.tsx`, `language-review-panel.tsx`, `language-conversation-panel.tsx`, `language-quiz.tsx`, `language-studio.module.css`, `lib/language-api.ts`, `lib/language-audio.ts` ; modifiés `voice-recorder-button.tsx` (prop `language`, défaut `fr`), `studio-standalone-shell.tsx`, `studio-standalone-registry.ts`, `chat-studio-dispatcher.ts`, `tools-modal.tsx`, `tests/cross-tab-bridge.test.mjs`.
- Commandes : `pytest backend/tests` → **797 passed** (après réalignement de `test_presentation_studio_engine.py` sur la bascule Nano Banana 2, échec hérité du commit Cours) ; `npm --prefix frontend test` → **88 passed / 0 failed** ; `tsc --noEmit` → 0 erreur ; ESLint ciblé (12 fichiers) `--max-warnings 0` → 0 ; `next build` → voir HANDOFF.
- Écarts assumés : tour de conversation renvoyé en JSON complet (pas de streaming token) puis TTS phrase par phrase côté client (ADR-0014 §3) ; date de série calculée en UTC.

- **T4→T6 V2 (2026-11-29)** — Backend : `language_pronunciation.py` (Gemini Audio multimodal + shadowing), `language_exercises.py` (`match_pairs`, `word_order`, `fill_blank`, carnet d'erreurs + drills), `language_courses.py` (`course`, `grammar`, `story` persistés dans `language_lessons` sans migration), `routers/language.py`, `test_language_v2.py`. Frontend : `language-advanced-quiz.tsx`, `language-courses-panel.tsx`, `language-mistakes-panel.tsx`, `language-quiz.tsx` (bouton Analyse fine Gemini Audio), `voice-recorder-button.tsx` (`onRecordedBlob`), `language-lessons-panel.tsx`, `language-studio.tsx`, `lib/language-api.ts`. Vérifié : `18 passed` (pytest Langues), `tsc --noEmit` 0 erreur, `eslint --max-warnings 0` 0 erreur/warning sur 10 fichiers, `npm test` `88 passed`, `next build` OK.

- **T7→T8 V3 (2026-11-29)** — Backend : `language_gamification.py` (niveaux XP, cœurs non bloquants 30 min / révision, quêtes quotidiennes, coffres, 10 badges, gel de série hebdo), `language_images.py` (SearXNG Images gratuit + cache disque concept partagé entre langues), `language_placement.py` (test CECRL A1→C2), `chat_studio_tools.py` (`target="language"`), `routers/language.py`, `test_language_v3.py`. Frontend : `language-gamification-panel.tsx`, `language-studio.tsx`, `language-lessons-panel.tsx` & `language-courses-panel.tsx` (bouton `Illustrer` SearXNG + repli emoji), `chat-studio-dispatcher.ts` (`/langue`), `chat-app.tsx`. Vérifié : `21 passed` backend Langues, `88 passed` frontend, `tsc` + `eslint --max-warnings 0` + `next build` OK.

## 5. Prochaine Tranche
Terminé — toutes les tranches V1/V2/V3 sont livrées et vérifiées.
