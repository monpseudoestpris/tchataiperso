# ADR 0010 — Mode Jarvis : boucle vocale temps réel sur SSE pipeliné, VAD local et HUD hybride

- **Statut** : Accepté
- **Date** : 2026-11-27

## Contexte
L'ancien « Mode Vocal Plein Écran » (`VoiceFullscreenModal`) reposait sur un seuil sonore RMS fragile, coupait le microphone pendant la réponse et attendait l'événement final `done` avant de synthétiser tout le message écrit d'un bloc (4 à 12 s de latence). Or, dans l'architecture de déploiement cLAIr (`ADR-0002`, `compose.yaml`), seul `clair-web` (`next start` standalone, port `3001`) est exposé au navigateur et au LAN mobile, ce qui rend un WebSocket natif incompatible sans serveur proxy custom.

## Décision
1. **Unification canonique & HUD Stark** : Le Mode Jarvis remplace le « Mode Vocal Plein Écran » (`studio = "voice_fullscreen"`, commandes `/jarvis` et `/vocal`) par un cockpit HUD minimaliste à 4 états (*Écoute · Réflexion · Outil · Parole*) avec panneau contextuel à ouverture conditionnelle, tout en persistant les échanges dans la conversation active.
2. **Pipeline SSE temps réel phrase par phrase (conforme `ADR-0002`)** : La détection de voix tourne localement dans le navigateur via `@ricky0123/vad-web` (poids ONNX/WASM auto-hébergés dans `public/vad/`, zéro CDN externe). Chaque tour vocal déclenche un `POST /api/conversations/{id}/jarvis` streamé en SSE qui enchaîne STT (Voxtral/Gemini) → LLM profil Temps Réel (`thinkingBudget = 0` / `MINIMAL` par défaut) → découpage phrase par phrase → synthèse TTS parallèle (`audio_chunk` streamés au fil de l'eau) avec coupure instantanée par `AbortController` lors d'un barge-in.
3. **Voix GCP prioritaire (`ADR-0003`) + option ElevenLabs Flash & Actions sécurisées** : Google TTS (`Chirp3-HD` / `gemini-2.5-flash-tts`, voix `Orus` par défaut) reste le moteur par défaut sur crédits GCP, complété en option par ElevenLabs `eleven_flash_v2_5` si `ELEVEN_LABS_KEY` est active. En V2, la sortie hybride (`---HUD---`), la délégation asynchrone Hermes et les actions perso (Notes/Rappels SQL scopés `user_id`, santé interne sans shell, webhooks pré-déclarés dans Paramètres) complètent l'assistant.

## Conséquences
- **Positives** : Latence `< 1,5 s` au premier mot parlé, compatibilité native Docker standalone / cookies `HttpOnly` / mobile `--lan`, zéro appel CDN tiers pour le VAD, et préservation de l'historique conversationnel.
- **Contraintes** : Ne jamais bloquer la synthèse vocale sur la fin complète du flux LLM en mode Jarvis ; ne jamais exposer d'exécution shell ni d'URL webhook libre dictée au LLM ; conserver l'identifiant technique `voice_fullscreen` dans `StudioToolId` pour la rétrocompatibilité des cartes d'actions.
