# Plan — Mode « Jarvis » : Assistant Vocal Temps Réel, HUD Minimaliste & Sortie Hybride

Créé le : 2026-11-27 · Statut : TERMINÉ (Paliers V1 & V2 livrés, vérifiés et déployés)

## 1. Demande & Objectif Vérifiable
Transformer le « Mode Vocal Plein Écran » actuel de cLAIr en véritable **Mode Jarvis** (inspiré du J.A.R.V.I.S. de Tony Stark), structuré en deux paliers livrables :
- **Palier V1 — Voix fluide & HUD Stark (implémenté dans cette session)** :
  1. Détection automatique de prise et fin de parole côté navigateur via `@ricky0123/vad-web` (Silero VAD ONNX/WASM auto-hébergé dans `frontend/public/vad/`, zéro CDN externe) + repli Web Audio si indisponible.
  2. Pipeline temps réel en streaming SSE de bout en bout (`POST /api/conversations/{id}/jarvis` via route proxy Next.js non bufferisée) chaînant **STT** (Voxtral / Gemini) → **LLM profil Temps Réel** (modèle Flash rapide sans latence de réflexion par défaut + sélecteur vers le modèle de la conversation) avec **prompt oral dédié** (2–4 phrases directes, tutoiement complice & incisif, zéro Markdown lu) → **TTS parallèle phrase par phrase** (`audio_chunk` émis dès la 1re phrase, Google Cloud TTS Chirp3-HD / Gemini Flash TTS avec voix `Orus` par défaut + option ElevenLabs `eleven_flash_v2_5`).
  3. **HUD minimaliste « Stark HUD »** (cockpit sombre obsidienne par défaut + option thème cLAIr actif) affichant clairement les 4 états (*Écoute · Réflexion · Exécution d'outil · Parole*), le sous-titre temps réel, un gros bouton **Mute/Pause**, un bouton **Couper la parole** (`AbortController` + arrêt audio `< 10 ms`), une bascule **Transcription** et un panneau contextuel latéral / feuille mobile (`<= 760px`), avec sauvegarde propre dans la conversation active.
- **Palier V2 — Vrai Jarvis (planifié et découpé, à lancer après validation micro de la V1)** :
  4. **Barge-in vocal automatique** confirmé (~250 ms de voix humaine détectée par Silero VAD avec `echoCancellation` pendant que Jarvis parle) + **Sortie Hybride Voix + Écran** via séparateur de flux `---HUD---` (résumé oral court lu immédiatement + tableau/code/sources/schémas affichés automatiquement dans le panneau contextuel et archivés proprement en base).
  5. **Outils temps réel** (SearXNG, Documents Illustrés, Finance/Watchlists, Vidéothèque, Studios) avec **accusé vocal d'attente automatique** (`speech_ack`, ex. *« Je vérifie ça »*) dès qu'un outil dépasse ~700 ms.
  6. **Délégation asynchrone non-bloquante** des missions longues (> 5 s : Hermes Agent, DeepSearch, générations Studio) avec jauge de progression dans le HUD et annonce vocale du résultat lors d'un moment de silence.
  7. **Actions perso sécurisées** (`0037_add_jarvis_personal_actions`) : Notes rapides & Rappels persistants avec alerte sonore/HUD à échéance, Info système interne cLAIr (sans shell), et Webhooks nommés pré-enregistrés dans Paramètres.

- **Critères de succès V1** : `pytest` backend complet au vert (incluant nouveaux tests `test_jarvis.py` et non-régression `test_voice.py` / `test_settings.py`), `npm run typecheck` (`0 error`), `eslint` ciblé (`0 error, 0 warning`), `npm test` (tous les tests Node + `jarvis-stream.test.mjs` au vert) et `npm run build` OK.

## 2. Décisions Validées (One-Way Doors)
1. **Unification canonique (`ADR-0010`)** : Remplacement du « Mode Vocal Plein Écran » par le Mode Jarvis (`studio = "voice_fullscreen"` conservé pour compatibilité ascendante, ajout de la commande `/jarvis` aux côtés de `/vocal`), échanges persistés dans la conversation active.
2. **Transport SSE pipeliné même-origine (`ADR-0002` + `ADR-0010`)** : Pas de serveur WebSocket custom devant Next.js standalone ; flux `POST` SSE unique émettant `user_transcript`, `status`, `spoken_delta`, `audio_chunk` (phrase par phrase) et `done`, annulable instantanément par `AbortController` (100 % compatible Docker standalone, cookies `HttpOnly` et LAN mobile).
3. **Moteurs TTS (`ADR-0003`)** : Google Cloud TTS par défaut (`Chirp3-HD` prioritaire en mode faible latence + `gemini-2.5-flash-tts`, voix `Orus` par défaut pour Jarvis, tout en préservant `Aoede` sur `/api/config.voice.default_voice`), plus support optionnel d'ElevenLabs Flash v2.5 (`eleven_flash_v2_5`) lorsque `ELEVEN_LABS_KEY` est active.
4. **Dépendance npm approuvée** : `@ricky0123/vad-web` avec hébergement local des artefacts `.onnx` / `.wasm` / worklet dans `frontend/public/vad/` (aucun appel CDN externe).
5. **Profil LLM & Ton oral** : Modèle Flash rapide avec réflexion désactivée/minimale par défaut (`thinkingBudget: 0` / `MINIMAL`) + bascule 1-clic dans le HUD vers le modèle actif de la conversation ; ton « Jarvis complice & incisif » en tutoiement naturel.
6. **Sécurité Actions Perso (V2)** : Tables dédiées `jarvis_notes`, `jarvis_reminders`, `jarvis_webhooks` scopées `user_id` ; zéro accès shell ; webhooks déclenchables uniquement via identifiant pré-enregistré dans Paramètres.

## 3. Découpage & Suivi des Tranches

### Palier V1 — Voix fluide, Streaming Phrase par Phrase & HUD Stark
- [x] **T1 — Pipeline Backend SSE Jarvis & Synthèse TTS rapide Google / ElevenLabs**
  `[Two-Way] · [Runtime] · [~380 lignes / 5 fichiers] · [Seams checked: Yes]`
- [x] **T2 — Intégration locale Silero VAD (`@ricky0123/vad-web`) & Client SSE / File Audio Frontend**
  `[One-Way] · [Runtime] · [~320 lignes / 4 fichiers + dépendance npm] · [Seams checked: Yes]`
- [x] **T3 — Cockpit « Stark HUD » Minimaliste & Branchement `chat-app.tsx`**
  `[Two-Way] · [Runtime] · [~460 lignes / 5 fichiers] · [Seams checked: Yes]`
- [x] **T4 — Tests Automatisés V1 & Vérification Adversariale 3 Axes**
  `[Two-Way] · [Static] · [~220 lignes / 2 fichiers tests] · [Seams checked: Yes]`

### Palier V2 — Vrai Jarvis (Après validation terrain de la V1)
- [x] **T5 — Barge-in Vocal Automatique Confirmé & Sortie Hybride (`---HUD---`)**
  `[Two-Way] · [Runtime] · [~280 lignes / 4 fichiers] · [Seams checked: Yes]`
  - Maintenir l'écoute Silero VAD active pendant la parole (`echoCancellation: true` + fenêtre de confirmation vocale ~250 ms) pour couper instantanément la voix et le flux SSE sans clic.
  - Activer le contrat hybride `---HUD---` : lecture vocale uniquement de la synthèse orale de tête, déploiement automatique du panneau HUD dès réception de `hud_delta` (tableaux Screener, code, schémas, sources) et archivage combiné propre dans `Message.content`.
- [x] **T6 — Branchement Outils Temps Réel & Accusés Vocaux d'Attente (`speech_ack`)**
  `[Two-Way] · [Runtime] · [~320 lignes / 4 fichiers] · [Seams checked: Yes]`
  - Connecter `FINANCE_CHAT_TOOLS` (`finance_screener_query`, dossiers boursiers, watchlists, indices, ratios), SearXNG (`jarvis_web_search`), Documents Illustrés et `CHAT_STUDIO_TOOLS` dans `jarvis_tools.py` avec émission d'un court accusé vocal synthétisé/caché en mémoire (*« Un instant, je filtre le screener. »*, *« Je vérifie ça sur le web. »*) si un appel d'outil dépasse ~600 ms.
- [x] **T7 — Exécution Asynchrone Non-Bloquante des Missions Longues (Hermes & DeepSearch)**
  `[Two-Way] · [Runtime] · [~340 lignes / 5 fichiers] · [Seams checked: Yes]`
  - Gestionnaire de tâches de fond Jarvis par utilisateur (`JarvisBackgroundTaskManager`) : lancement non-bloquant de Hermes, pastille de progression en direct dans le HUD, et notification vocale + ouverture du panneau résultat dès un créneau de silence.
- [x] **T8 — Actions Perso Sécurisées (`0037_add_jarvis_personal_actions`)**
  `[One-Way] · [Runtime] · [~420 lignes / 6 fichiers] · [Seams checked: Yes]`
  - Migration Alembic `0037` (`jarvis_notes`, `jarvis_reminders`, `jarvis_webhooks`) + autorisation dans `cli.py`, outils Jarvis dédiés (prise de note rapide, rappel avec alerte sonore/HUD à échéance, diagnostic santé interne cLAIr sans shell, déclenchement de webhooks nommés avec validation anti-SSRF).

## 4. Journal de Preuves
- **Architecture & Glossaire** : `docs/adr/0010-mode-jarvis-boucle-vocale-sse-et-hud-hybride.md` (NEW), `GLOSSARY.md` (`14 ter. Mode Jarvis`).
- **T1 (Backend)** : `backend/app/jarvis.py` (NEW), `backend/app/routers/jarvis.py` (NEW), `backend/app/main.py`, `backend/app/routers/system.py`, `backend/app/chat_studio_agent.py`.
- **T2 (VAD local & Client SSE/Audio)** : `frontend/package.json`, `frontend/package-lock.json`, `.gitignore`, `frontend/scripts/sync-vad-assets.mjs` (NEW), `frontend/app/api/conversations/[id]/jarvis/route.ts` (NEW), `frontend/lib/jarvis-stream.ts` (NEW), `frontend/lib/jarvis-vad.ts` (NEW).
- **T3 (HUD Stark & Intégration UI)** : `frontend/components/voice-fullscreen-modal.tsx`, `frontend/components/jarvis-hud-core.tsx` (NEW — médaillon cybernétique sur écran noir `#000000` avec fondu circulaire `public/jarvis-hud-core.webp`, anneaux orbitaux SVG et impulsion lumineuse buccale), `frontend/components/jarvis-hud-drawer.tsx` (NEW), `frontend/components/voice-fullscreen-modal.module.css`, `frontend/lib/api.ts`, `frontend/lib/chat-studio-dispatcher.ts`, `frontend/components/chat-app.tsx`.
- **T4 (Tests & Vérification complète)** : `backend/tests/test_jarvis.py` (NEW), `frontend/tests/jarvis-stream.test.mjs` (NEW), correctifs terrain post-diagnostic dans `backend/app/voice.py` (repli automatique STT Mistral HTTP 401 → Google Gemini Audio sur `default_model` `gemini-3.5-flash-lite`), `backend/app/jarvis.py` (priorité au `default_model` Flash actif + `reasoning_effort="minimal"` compatible Vertex OpenAPI) et `frontend/lib/jarvis-vad.ts` (encodage WAV PCM 16 bits `format=1` + seuil natif Silero v5 `0.32` + `AudioContext.resume()`).
  - `HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests -q` → **PASS** (`725 passed, 0 failed`, dont `13 passed` sur `test_jarvis.py` + `test_voice.py`).
  - `npm --prefix frontend run typecheck` → **PASS** (`0 error`).
  - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/components/voice-fullscreen-modal.tsx frontend/components/jarvis-hud-drawer.tsx frontend/lib/jarvis-stream.ts frontend/lib/jarvis-vad.ts frontend/lib/chat-studio-dispatcher.ts "frontend/app/api/conversations/[id]/jarvis/route.ts" frontend/tests/jarvis-stream.test.mjs --max-warnings 0` → **PASS** (`0 error, 0 warning`).
  - `npm --prefix frontend test` → **PASS** (`55 passed, 0 failed`).
  - `npm --prefix frontend run build` → **PASS** (`next build` Turbopack OK, route `/api/conversations/[id]/jarvis` compilée).
- **T5..T8 (Palier V2 — Sortie Hybride, Screener/Outils, Hermes Async, Barge-in & Actions Perso)** :
  - Backend : `backend/app/models.py` (`JarvisNote`, `JarvisReminder`, `JarvisWebhook`), `backend/migrations/versions/0037_add_jarvis_personal_actions.py` (NEW), `backend/app/cli.py`, `backend/app/jarvis_actions.py` (NEW), `backend/app/jarvis_tools.py` (NEW — `HybridStreamSplitter`, `FINANCE_CHAT_TOOLS` / Screener, `jarvis_web_search`, `CHAT_STUDIO_TOOLS`, `speech_ack` caché), `backend/app/jarvis.py`, `backend/app/routers/jarvis.py`.
  - Frontend : `frontend/lib/jarvis-vad.ts` (`setBargeInMode` confirmé ~250 ms), `frontend/lib/jarvis-stream.ts` (`tool_action` + API `/jarvis/state`), `frontend/components/jarvis-hud-drawer.tsx` (liens `clair-finance://screener` & `clair-finance://ticker/...` + onglet `Actions`), `frontend/components/voice-fullscreen-modal.tsx`, `frontend/components/voice-fullscreen-modal.module.css`, `frontend/components/chat-app.tsx`.
  - Preuves V2 exécutées :
    - `pytest` complet : **PASS** (`730 passed, 0 failed`, incluant `10` tests `test_jarvis.py` et `test_migrations.py`).
    - `eslint --max-warnings 0` sur tous les fichiers Jarvis : **PASS** (`0 error, 0 warning`).
    - `npm --prefix frontend run typecheck` : **PASS** (`0 error`).
    - `npm --prefix frontend test` : **PASS** (`55 passed, 0 failed`).
    - `npm --prefix frontend run build` : **PASS** (`next build` Turbopack OK).

## 5. Prochaine Tranche
Aucune — Plan intégralement terminé (`T1`..`T8`).
