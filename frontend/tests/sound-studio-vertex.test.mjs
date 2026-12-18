import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..");

test("sound-studio-catalog exposes Google Vertex AI (Lyria 4/3/2, Gemini TTS, Chirp 3) and preserves ElevenLabs", () => {
  const catalogSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, "lib/sound-studio-catalog.ts"),
    "utf8",
  );

  for (const modelId of [
    "google/lyria-4",
    "google/lyria-3-pro-preview",
    "google/lyria-3-clip-preview",
    "google/lyria-002",
    "music_v1",
    "music_v2_5",
    "google/gemini-3.8-flash-tts",
    "google/gemini-3.8-flash-lite-tts",
    "google/gemini-2.5-pro-tts",
    "google/gemini-2.5-flash-tts",
    "google/chirp3-hd",
    "eleven_text_to_sound_v2",
  ]) {
    assert.match(catalogSrc, new RegExp(modelId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `Missing model ${modelId}`);
  }
});

test("SoundStudioModal and sub-tabs support Music, Voice, SFX and Library with fullscreen contracts", () => {
  const modalSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "components/sound-studio-modal.tsx"), "utf8");
  const musicSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "components/sound-studio-music-tab.tsx"), "utf8");
  const voiceSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "components/sound-studio-voice-tab.tsx"), "utf8");
  const sfxSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "components/sound-studio-sfx-tab.tsx"), "utf8");

  assert.match(modalSrc, /SoundStudioMusicTab/);
  assert.match(modalSrc, /SoundStudioVoiceTab/);
  assert.match(modalSrc, /SoundStudioSfxTab/);
  assert.match(modalSrc, /fetchSoundModels/);
  assert.match(modalSrc, /libraryFilter === "voice"/);

  assert.match(musicSrc, /Google Cloud Vertex AI \(Lyria\)/);
  assert.match(musicSrc, /ElevenLabs Music/);
  assert.match(musicSrc, /generated_lyrics/);
  assert.match(musicSrc, /negative_prompt/);

  assert.match(voiceSrc, /Solo/);
  assert.match(voiceSrc, /Dialogue 2 voix/);
  assert.match(voiceSrc, /VOICE_EXPRESSIVE_TAGS/);

  assert.match(sfxSrc, /Ambiances/);
  assert.match(sfxSrc, /promptInfluence/);
});

test("Music tab enforces 2-step lyrics generation, editing, AI revision, and validation", () => {
  const modalSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "components/sound-studio-modal.tsx"), "utf8");
  const musicSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "components/sound-studio-music-tab.tsx"), "utf8");
  const catalogSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "lib/sound-studio-catalog.ts"), "utf8");
  const apiSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "lib/api.ts"), "utf8");

  assert.match(apiSrc, /generateMusicLyrics/);
  assert.match(apiSrc, /\/sounds\/lyrics/);
  assert.match(modalSrc, /generateMusicLyrics/);
  assert.match(modalSrc, /musicLyricsValidated/);
  assert.match(musicSrc, /Étape 1/);
  assert.match(musicSrc, /Valider ces paroles/);
  assert.match(musicSrc, /Ajuster par IA/);
  assert.match(musicSrc, /Composer sans paroles prédéfinies/);
  assert.doesNotMatch(catalogSrc, /id:\s*"music_v1"[\s\S]*?supports_lyrics:\s*false/);
  assert.doesNotMatch(catalogSrc, /id:\s*"music_v2_5"[\s\S]*?supports_lyrics:\s*false/);
});
