# ADR-0014 — Studio Langues : tables dédiées, SM-2 neutre, boucle vocale Jarvis et TTS multilingue en cache

- **Statut** : Accepté (2026-11-29)
- **Contexte** : L'utilisateur veut apprendre ~15 langues avec conversation vocale simulée, leçons de vocabulaire prononcées, quiz/flashcards et suivi de progression. L'application dispose déjà d'une dictée (`voice.transcribe_audio`, paramètre `language`), d'une synthèse Gemini TTS (codée en dur `fr-FR`), d'une boucle vocale Jarvis (VAD Silero local + SSE, `ADR-0010`) et d'un SM-2 couplé au Studio Cours (`courses_store.apply_sm2_review`, `ADR-0013`).
- **Décision** :
  1. Créer un **Studio Langues autonome** `/studio/language` (`ADR-0011`) adossé à des **tables dédiées** (`language_profiles`, `language_lessons`, `language_cards`, `language_conversations`, migration `0041_add_language_studio`), isolées par `user_id`. Un « cours » du Studio Cours n'est pas réutilisé comme conteneur de langue : les concepts (profil langue × variante × niveau CECRL, situations, corrections, prononciation) diffèrent trop.
  2. Extraire l'algorithme **SM-2** dans un module neutre `backend/app/srs.py` (fonction pure sur un objet portant `ease_factor`, `interval_days`, `repetitions`, `last_reviewed_at`, `next_review_at`) ; `courses_store.apply_sm2_review` devient une façade compatible.
  3. **Conversation** : boucle vocale façon Jarvis sans nouvelle infra temps réel (pas de Gemini Live / WebSocket) : VAD local → `POST /api/voice/transcribe` avec la langue cible → tour LLM en **JSON strict** (`reply`, `corrections`, `objectives_done`, `ended`) → TTS phrase par phrase côté client. Le JSON structuré étant incompatible avec un streaming token par token, le tour est renvoyé en une réponse et la synthèse est parallélisée par phrase côté client.
  4. **TTS multilingue** : `synthesize_speech_google(..., language_code=…)` (défaut `fr-FR`, contrat inchangé pour l'existant), repli Cloud TTS `<locale>-Chirp3-HD-<voix>` ; **cache disque** borné en taille (clé SHA-256 de texte + locale + voix + ton), éviction LRU par date d'accès.
  5. **Prononciation** : diff mot à mot déterministe entre transcription et phrase attendue (V1), analyse audio Gemini multimodale optionnelle (V2). Aucun nouveau fournisseur payant.
- **Conséquences** :
  - Toute requête Langues filtre par `user_id` ; les audios en cache ne contiennent que du texte pédagogique non personnel, partageable entre utilisateurs.
  - Le cache TTS est un répertoire régénérable (perte sans gravité), exclu des sauvegardes critiques.
  - Les contenus générés (leçons, quiz) sont persistés pour être rejoués sans coût LLM.
  - Gamification (XP, cœurs non bloquants, coffres, quêtes) et images sont reportées en V3 dans les mêmes tables (colonnes JSON de profil) ou via migration ultérieure.
