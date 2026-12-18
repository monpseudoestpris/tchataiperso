"use client";

import { useRef, type FormEvent } from "react";
import {
  Check, Copy, Download, LoaderCircle, Mic, RotateCcw,
  Sparkles, User, Users, WandSparkles,
} from "lucide-react";
import type { GeneratedSound, SoundModelOption } from "@/lib/api";
import {
  SUGGESTED_VOICES,
  VOICE_EXPRESSIVE_TAGS,
  formatFileSize,
  getProviderBadgeLabel,
} from "@/lib/sound-studio-catalog";
import { SoundPlayer } from "@/components/sound-studio-player";

type VoiceTabProps = {
  models: SoundModelOption[];
  voices: { id: string; name: string; tone: string }[];
  tones: { id: string; label: string }[];
  languages: { code: string; label: string }[];
  prompt: string;
  setPrompt: (value: string) => void;
  previousPrompt: string | null;
  modelId: string;
  setModelId: (id: string) => void;
  speakerMode: "single" | "dialogue";
  setSpeakerMode: (mode: "single" | "dialogue") => void;
  voiceName: string;
  setVoiceName: (voice: string) => void;
  voiceNameB: string;
  setVoiceNameB: (voice: string) => void;
  tone: string;
  setTone: (tone: string) => void;
  languageCode: string;
  setLanguageCode: (code: string) => void;
  busy: "improve" | "translate" | "lyrics" | "generate" | "delete" | null;
  currentSound: GeneratedSound | null;
  copiedId: string | null;
  onImprove: () => void;
  onRevert: () => void;
  onGenerate: (e?: FormEvent) => void;
  onCopyPrompt: (text: string, id: string) => void;
  onSendToChat?: (sound: GeneratedSound) => void;
};

export function SoundStudioVoiceTab({
  models,
  voices,
  tones,
  languages,
  prompt,
  setPrompt,
  previousPrompt,
  modelId,
  setModelId,
  speakerMode,
  setSpeakerMode,
  voiceName,
  setVoiceName,
  voiceNameB,
  setVoiceNameB,
  tone,
  setTone,
  languageCode,
  setLanguageCode,
  busy,
  currentSound,
  copiedId,
  onImprove,
  onRevert,
  onGenerate,
  onCopyPrompt,
  onSendToChat,
}: VoiceTabProps) {
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const selectedModel = models.find(m => m.id === modelId) || models[0];
  const supportsTags = Boolean(selectedModel?.supports_expressive_tags);
  const supportsTone = selectedModel?.supports_tone !== false;

  function insertTag(tag: string) {
    const sep = prompt && !prompt.endsWith(" ") && !prompt.endsWith("\n") ? " " : "";
    setPrompt(`${prompt}${sep}${tag} `);
    promptRef.current?.focus();
  }

  function applyPreset(preset: (typeof SUGGESTED_VOICES)[number]) {
    setPrompt(preset.prompt);
    setSpeakerMode(preset.speakerMode);
    setTone(preset.tone);
    promptRef.current?.focus();
  }

  return (
    <div className="sound-studio-body sound-voice-body">
      <div className="sound-voice-banner">
        <div className="sound-voice-banner-icon">
          <Mic size={22} />
        </div>
        <div className="sound-voice-banner-content">
          <div className="sound-voice-banner-heading">
            <h3>Voix &amp; Narration Studio — Gemini 3.8 TTS &amp; Chirp 3 HD</h3>
            <span className="sound-provider-pill is-vertex">Google Cloud Vertex AI</span>
          </div>
          <p>
            Synthétisez des voix-off expressives en Solo ou des dialogues à 2 intervenants (<code>Nom: réplique</code>), avec sauvegarde permanente dans l&apos;Audiothèque.
          </p>
        </div>
      </div>

      <form onSubmit={onGenerate} className="sound-studio-form">
        <div className="sound-studio-prompt-box sound-voice-prompt-box">
          <div className="sound-studio-prompt-header">
            <label htmlFor="voice-prompt-input" className="sound-studio-label">
              {speakerMode === "dialogue"
                ? "Script du dialogue (format Nom: réplique sur chaque ligne)"
                : "Texte ou narration à synthétiser"}
            </label>
            <div className="sound-studio-prompt-actions">
              {previousPrompt && (
                <button
                  type="button"
                  className="sound-studio-btn-revert"
                  onClick={onRevert}
                  disabled={busy !== null}
                >
                  <RotateCcw size={12} />
                  <span>Original</span>
                </button>
              )}
              <button
                type="button"
                className="sound-studio-btn-improve is-voice-improve"
                onClick={onImprove}
                disabled={busy !== null || !prompt.trim()}
                title="Fluidifier le texte pour l'oral ou le formater en dialogue 2 voix"
              >
                {busy === "improve" ? <LoaderCircle size={13} className="spin" /> : <WandSparkles size={13} />}
                <span>Mettre en scène le script</span>
              </button>
              <span className={`sound-prompt-counter ${prompt.length > 7200 ? "is-warning" : ""}`}>
                {prompt.length} / 8000
              </span>
            </div>
          </div>

          <textarea
            id="voice-prompt-input"
            ref={promptRef}
            className="sound-studio-textarea"
            rows={4}
            maxLength={8000}
            placeholder={
              speakerMode === "dialogue"
                ? "Alice: Bienvenue dans notre studio audio !\nMarc: Merci Alice, la synthèse Vertex AI est impressionnante."
                : "Ex : Bienvenue dans cette visite guidée sonore. Fermez les yeux et imaginez le bruit des vagues..."
            }
            value={prompt}
            onChange={e => setPrompt(e.target.value)}
            disabled={busy === "generate"}
          />

          {supportsTags && (
            <div className="sound-studio-suggestions-row">
              <span className="sound-suggestions-title">Balises Gemini 3.8 :</span>
              <div className="sound-suggestions-scroll">
                {VOICE_EXPRESSIVE_TAGS.map(tag => (
                  <button
                    key={tag}
                    type="button"
                    className="sound-preset-chip"
                    onClick={() => insertTag(tag)}
                    title={`Insérer la balise expressive ${tag}`}
                  >
                    + {tag}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="sound-studio-suggestions-row">
            <span className="sound-suggestions-title">Modèles de scripts :</span>
            <div className="sound-suggestions-scroll">
              {SUGGESTED_VOICES.map(preset => (
                <button
                  key={preset.label}
                  type="button"
                  className="sound-preset-chip sound-preset-chip-voice"
                  onClick={() => applyPreset(preset)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="sound-studio-settings-grid">
          <div className="sound-setting-card">
            <span className="sound-setting-title">🧠 Modèle Vocal Google</span>
            <select
              className="sound-studio-select"
              value={modelId}
              onChange={e => setModelId(e.target.value)}
              aria-label="Modèle de synthèse vocale"
            >
              {models.map(m => (
                <option key={m.id} value={m.id} disabled={!m.available}>
                  {m.name}{!m.available ? " (Vertex AI requis)" : ""}
                </option>
              ))}
            </select>
            <p className="sound-setting-desc">{selectedModel?.desc}</p>
          </div>

          <div className="sound-setting-card">
            <span className="sound-setting-title">🎭 Format de distribution</span>
            <div className="sound-instrumental-toggle">
              <button
                type="button"
                className={`sound-instrumental-btn ${speakerMode === "single" ? "is-active" : ""}`}
                onClick={() => setSpeakerMode("single")}
              >
                <User size={15} />
                <div className="text-left">
                  <strong>Voix Solo</strong>
                  <small>Narration ou annonce</small>
                </div>
              </button>
              <button
                type="button"
                className={`sound-instrumental-btn ${speakerMode === "dialogue" ? "is-active" : ""}`}
                onClick={() => setSpeakerMode("dialogue")}
              >
                <Users size={15} />
                <div className="text-left">
                  <strong>Dialogue 2 voix</strong>
                  <small>Podcast ou échange</small>
                </div>
              </button>
            </div>
          </div>

          <div className="sound-setting-card">
            <span className="sound-setting-title">
              🗣️ {speakerMode === "dialogue" ? "Voix Intervenant 1 & Intervenant 2" : "Voix du narrateur"}
            </span>
            <div className="sound-voice-select-stack">
              <select
                className="sound-studio-select"
                value={voiceName}
                onChange={e => setVoiceName(e.target.value)}
                aria-label="Voix principale"
              >
                {voices.map(v => (
                  <option key={v.id} value={v.id}>
                    {v.name} — {v.tone}
                  </option>
                ))}
              </select>
              {speakerMode === "dialogue" && (
                <select
                  className="sound-studio-select"
                  value={voiceNameB}
                  onChange={e => setVoiceNameB(e.target.value)}
                  aria-label="Seconde voix"
                >
                  {voices.map(v => (
                    <option key={v.id} value={v.id}>
                      Voix 2 : {v.name} — {v.tone}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className="sound-setting-card">
            <span className="sound-setting-title">🌍 Langue &amp; Intention vocale</span>
            <div className="sound-voice-select-stack">
              <select
                className="sound-studio-select"
                value={languageCode}
                onChange={e => setLanguageCode(e.target.value)}
                aria-label="Langue vocale"
              >
                {languages.map(lang => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>
              <select
                className="sound-studio-select"
                value={tone}
                onChange={e => setTone(e.target.value)}
                disabled={!supportsTone}
                aria-label="Ton de la voix"
              >
                {tones.map(t => (
                  <option key={t.id} value={t.id}>
                    Ton : {t.label}
                  </option>
                ))}
              </select>
            </div>
            {!supportsTone && (
              <p className="sound-setting-desc">
                Chirp 3 HD utilise sa prosodie naturelle directe sans directive de ton.
              </p>
            )}
          </div>
        </div>

        <div className="sound-studio-submit-bar">
          <button
            type="submit"
            className="sound-studio-generate-btn sound-voice-generate-btn"
            disabled={busy !== null || !prompt.trim()}
          >
            {busy === "generate" ? (
              <>
                <LoaderCircle size={18} className="spin" />
                <span>Synthèse vocale Google en cours…</span>
              </>
            ) : (
              <>
                <Sparkles size={18} />
                <span>Générer la piste vocale ({selectedModel?.badge || "TTS"})</span>
              </>
            )}
          </button>
        </div>
      </form>

      {currentSound && currentSound.sound_type === "voice" && (
        <div className="sound-result-card sound-voice-result-card">
          <div className="sound-result-header">
            <div className="sound-result-title-box">
              <span className="sound-result-badge sound-result-badge-voice">
                🎙️ {getProviderBadgeLabel(currentSound.model_id, currentSound.provider, currentSound.sound_type)}
              </span>
              <h3 className="sound-result-prompt">{currentSound.prompt}</h3>
            </div>
            <div className="sound-result-meta-chips">
              {currentSound.metadata?.voice_name && (
                <span className="sound-meta-chip">
                  🗣️ {currentSound.metadata.voice_name}
                  {currentSound.metadata.speaker_mode === "dialogue" && currentSound.metadata.voice_name_b
                    ? ` & ${currentSound.metadata.voice_name_b}`
                    : ""}
                </span>
              )}
              {currentSound.metadata?.language_code && (
                <span className="sound-meta-chip">🌍 {currentSound.metadata.language_code}</span>
              )}
              <span className="sound-meta-chip">📦 {formatFileSize(currentSound.size)}</span>
            </div>
          </div>

          <SoundPlayer url={currentSound.url} filename={currentSound.filename} loop={false} autoPlay={false} />

          <div className="sound-result-actions">
            <a
              href={currentSound.download_url}
              download={currentSound.filename}
              className="sound-action-btn"
              title="Télécharger le fichier WAV"
            >
              <Download size={14} />
              <span>Télécharger (.wav)</span>
            </a>
            <button
              type="button"
              className="sound-action-btn"
              onClick={() => onCopyPrompt(currentSound.prompt, currentSound.id)}
            >
              {copiedId === currentSound.id ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedId === currentSound.id ? "Copié !" : "Copier le script"}</span>
            </button>
            {onSendToChat && (
              <button
                type="button"
                className="sound-action-btn is-highlight"
                onClick={() => onSendToChat(currentSound)}
              >
                <Mic size={14} />
                <span>Insérer dans le tchat</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
