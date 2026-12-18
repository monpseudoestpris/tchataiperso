# Plan — Modèles Son, Voix & Musique Google via Vertex AI (Lyria 4, Lyria 3, Lyria 2, Gemini TTS & Chirp 3 HD)

- **Créé le** : 2026-12-16
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Ajouter dans le composant Studio Sons & Musique (`SoundStudioModal`, `/api/sounds*`, `/api/config`, outils tchat et composants dynamiques) l'ensemble des modèles **Son, Voix et Musique de Google via Vertex AI** — notamment **Google Lyria 4** (`google/lyria-4`), **Lyria 3 Pro / 3.5** (`google/lyria-3-pro-preview`), **Lyria 3 Clip** (`google/lyria-3-clip-preview`), **Lyria 2** (`google/lyria-002`), **Gemini 3.8 Flash / Flash-Lite TTS**, **Gemini 2.5 Pro / Flash TTS** et **Google Cloud Chirp 3 HD** — tout en conservant **100 % des modèles et comportements ElevenLabs** existants (`eleven_text_to_sound_v2`, `music_v1`, `music_v2_5`).

## 2. Décisions Validées (One-Way Doors)
1. **Migration DB additive `0057` (`generated_sounds.metadata_json`)** : colonne nullable `TEXT` stockant les métadonnées riches (`provider`, `generated_lyrics`, `lyrics`, `negative_prompt`, `seed`, `voice_name`, `voice_name_b`, `speaker_mode`, `tone`, `language_code`).
2. **Nouvel onglet Voix & Narration (`sound_type="voice"`)** : persisté dans `generated_sounds` et filtrable dans l'Audiothèque, supportant Solo & Dialogue 2 voix (`multiSpeakerVoiceConfig` / assemblage Chirp 3 HD).
3. **Effets sonores & Ambiances Vertex AI** : Lyria 3 Clip / Lyria 4 / Lyria 2 disponibles dans l'onglet Effets Sonores en mode *Ambiances & Design Sonore non musical* ; ElevenLabs reste prioritaire si `ELEVEN_LABS_KEY` est configurée.
4. **ElevenLabs préservé à 100 %** : conservation de tous ses endpoints, formats, paramètres et tests existants.

## 3. Deltas de Spécification (`specs/08-creative-studios-media.md`)

### ADDED
- **[Catalogue unifié Audio Vertex AI & ElevenLabs]** : Endpoint `GET /api/sounds/models` (`current_user`) exposant les modèles par catégorie (`music`, `voice`, `sound_effect`), leur disponibilité réelle (`available`, `provider`), leurs capacités, les voix (`GOOGLE_TTS_VOICES`), tons (`GOOGLE_TTS_TONES`) et langues (`VOICE_LANGUAGES`).
- **[Génération Musicale Google Lyria via Vertex AI]** : Support de `google/lyria-4`, `google/lyria-3-pro-preview`, `google/lyria-3-clip-preview` (`:generateContent` `v1beta1`, `locations/global` → `us-central1` avec repli 404 intra-Vertex, `responseModalities: ["AUDIO", "TEXT"]`, extraction audio + paroles/plan) et `google/lyria-002` (`:predict` `v1`, instrumental 48 kHz WAV avec `negative_prompt` et `seed` mutuellement exclusif de `sample_count`). Les modèles Lyria 4/3 conservent le prompt et les paroles multilingues sans traduction forcée en anglais.
- **[Studio Voix & Narration persisté (`sound_type="voice"`)]** : Nouvel onglet *Voix & Narration* générant et archivant des pistes Solo ou Dialogue 2 voix (`multiSpeakerVoiceConfig`) via `google/gemini-3.8-flash-tts`, `google/gemini-3.8-flash-lite-tts`, `google/gemini-2.5-pro-tts`, `google/gemini-2.5-flash-tts` et `google/chirp3-hd`.
- **[Ambiances & Design Sonore Vertex AI]** : Génération d'ambiances et textures sonores non musicales via `google/lyria-3-clip-preview`, `google/lyria-4` ou `google/lyria-002`.
- **[Colonne `generated_sounds.metadata_json` (`0057`)]** : Stockage JSON des métadonnées spécifiques au fournisseur exposé en `metadata` et `provider` dans `generated_sound_json()`.
- **[Validation stricte des binaires audio Google]** : Contrôle des signatures magiques audio (WAV, MP3, OGG, FLAC) ou encapsulation PCM→WAV, plafond `60 MiB`, timeouts HTTP explicites (`300 s` pour Lyria 4 / Lyria 3 Pro, `120 s` pour les autres).

### MODIFIED
- **[Condition d'activation du Studio Audio]** : `GET /api/config` active `features.sound_effects` et `features.music_generation` dès que **Google Cloud Vertex AI** OU `ELEVEN_LABS_KEY` est configuré, et expose `features.voice_studio`. Si aucune des deux n'est active, `POST /api/sounds` retourne `503`.
- **[Contrats `/api/sounds*`]** : Extension rétro-compatible de `sound_type` à `{"sound_effect", "music", "voice"}`, ajout des formats `mp3_48000_192`, `wav_48000`, `wav_24000`, prompt jusqu'à `8000` car. pour `voice`, routage adaptatif Vertex AI + ElevenLabs.
- **[Outil tchat `studio_sound` & brique `audio_gen`]** : Routage vers Vertex AI lorsque Google Cloud est actif sans `ELEVEN_LABS_KEY`, tout en préservant ElevenLabs si configuré.
- **[Décomposition Sprout de `sound-studio-modal.tsx`]** : Découpage en shell léger + sous-composants (`sound-studio-music-tab.tsx`, `sound-studio-voice-tab.tsx`, `sound-studio-sfx-tab.tsx`, `sound-studio-player.tsx`, `lib/sound-studio-catalog.ts`).

### REMOVED
- Aucune suppression de fonctionnalité ni de modèle ElevenLabs existant.

## 4. Découpage & Suivi des Tranches
- [x] `T1` — Adaptateur Sprout Google Vertex AI Audio (`google_audio_vertex.py`, `google_cloud.py`, `providers_audio.py`, `providers.py`) — `[Two-Way] · [Runtime] · [~480 lines / 4 files] · [Seams checked: Yes]`
- [x] `T2` — Migration `0057`, schémas, router `/api/sounds*`, `/api/config` & ponts Tchat/Composants — `[One-Way] · [Runtime] · [~320 lines / 7 files + 1 migration] · [Seams checked: Yes]`
- [x] `T3` — Frontend modulaire : catalogue API, lecteur & 3 onglets Sprout (Musique, Voix, Effets) — `[Two-Way] · [Runtime] · [~480 lines / 6 files] · [Seams checked: Yes]`
- [x] `T4` — Assemblage `SoundStudioModal`, Audiothèque, badges globaux, CSS, tests & clôture specs — `[Two-Way] · [Runtime] · [~320 lines / 6 files + tests] · [Seams checked: Yes]`

## 5. Journal de Preuves
- **Migration Alembic `0057`** : `DATABASE_URL=sqlite:////tmp/test_mig_0057.db .venv/bin/alembic upgrade head` -> migration jusqu'à `0057_add_generated_sounds_metadata_json` OK.
- **Tests Backend** : `.venv/bin/python -m pytest tests/test_sounds.py tests/test_google_audio_vertex.py tests/test_google_cloud.py tests/test_voice.py tests/test_chat_studio_tools.py -q` -> `39 passed` (0 échec).
- **Typecheck & Lint Frontend** : `npm run typecheck` (`tsc --noEmit`) -> 0 erreur ; `npx eslint --max-warnings 0 lib/api.ts lib/sound-studio-catalog.ts components/sound-studio-modal.tsx components/sound-studio-player.tsx components/sound-studio-music-tab.tsx components/sound-studio-voice-tab.tsx components/sound-studio-sfx-tab.tsx components/chat-app.tsx components/studio-standalone-shell.tsx components/tools-modal.tsx components/spatial-command-palette.tsx tests/sound-studio-vertex.test.mjs` -> 0 erreur, 0 warning.
- **Tests Node Frontend** : `node --test tests/sound-studio-vertex.test.mjs tests/studio-controls-and-tools-list.test.mjs` -> `7/7 pass`.

## 6. Prochaine Tranche
Aucune — plan terminé et fusionné dans `specs/08-creative-studios-media.md`.
