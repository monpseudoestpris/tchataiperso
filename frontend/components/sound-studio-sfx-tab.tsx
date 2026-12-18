"use client";

import { useRef, type FormEvent } from "react";
import {
  Check, Copy, Download, Languages, LoaderCircle, RotateCcw,
  Volume2, WandSparkles,
} from "lucide-react";
import type { GeneratedSound, SoundModelOption } from "@/lib/api";
import {
  SFX_DURATION_PRESETS,
  SUGGESTED_SOUNDS,
  formatFileSize,
  getFormatsForModel,
  getProviderBadgeLabel,
} from "@/lib/sound-studio-catalog";
import { SoundPlayer } from "@/components/sound-studio-player";

type SfxTabProps = {
  models: SoundModelOption[];
  modelId: string;
  onSelectModel: (id: string) => void;
  prompt: string;
  setPrompt: (value: string) => void;
  previousPrompt: string | null;
  durationMode: "auto" | "manual";
  setDurationMode: (mode: "auto" | "manual") => void;
  durationSeconds: number;
  setDurationSeconds: (seconds: number) => void;
  promptInfluence: number;
  setPromptInfluence: (val: number) => void;
  outputFormat: string;
  setOutputFormat: (fmt: string) => void;
  loop: boolean;
  setLoop: (val: boolean) => void;
  negativePrompt: string;
  setNegativePrompt: (val: string) => void;
  seed: string;
  setSeed: (val: string) => void;
  busy: "improve" | "translate" | "lyrics" | "generate" | "delete" | null;
  currentSound: GeneratedSound | null;
  copiedId: string | null;
  onImprove: () => void;
  onTranslate: () => void;
  onRevert: () => void;
  onGenerate: (e?: FormEvent) => void;
  onCopyPrompt: (text: string, id: string) => void;
  onSendToChat?: (sound: GeneratedSound) => void;
};

export function SoundStudioSfxTab({
  models,
  modelId,
  onSelectModel,
  prompt,
  setPrompt,
  previousPrompt,
  durationMode,
  setDurationMode,
  durationSeconds,
  setDurationSeconds,
  promptInfluence,
  setPromptInfluence,
  outputFormat,
  setOutputFormat,
  loop,
  setLoop,
  negativePrompt,
  setNegativePrompt,
  seed,
  setSeed,
  busy,
  currentSound,
  copiedId,
  onImprove,
  onTranslate,
  onRevert,
  onGenerate,
  onCopyPrompt,
  onSendToChat,
}: SfxTabProps) {
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const selectedModel = models.find(m => m.id === modelId) || models[0];
  const isGoogle = selectedModel?.provider === "google_vertex";
  const supportsInfluence = selectedModel?.supports_prompt_influence !== false && !isGoogle;
  const supportsNegative = Boolean(selectedModel?.supports_negative_prompt);
  const supportsSeed = Boolean(selectedModel?.supports_seed);
  const minDur = selectedModel?.min_duration ?? 0.5;
  const maxDur = selectedModel?.max_duration ?? 30.0;
  const fixedDuration = minDur === maxDur;
  const formats = getFormatsForModel(selectedModel);

  function applyPreset(item: (typeof SUGGESTED_SOUNDS)[number]) {
    setPrompt(item.prompt);
    setDurationMode("manual");
    setDurationSeconds(Math.max(minDur, Math.min(maxDur, item.duration)));
    promptRef.current?.focus();
  }

  return (
    <div className="sound-studio-body">
      <form onSubmit={onGenerate} className="sound-studio-form">
        <div className="sound-studio-prompt-box">
          <div className="sound-studio-prompt-header">
            <label htmlFor="sfx-prompt-input" className="sound-studio-label">
              Description du bruitage ou de l&apos;ambiance sonore
            </label>
            <div className="sound-studio-prompt-actions">
              {previousPrompt && (
                <button
                  type="button"
                  className="sound-studio-btn-revert"
                  onClick={onRevert}
                  disabled={busy !== null}
                  title="Revenir à la formulation avant amélioration"
                >
                  <RotateCcw size={12} />
                  <span>Original</span>
                </button>
              )}
              {!selectedModel?.multilingual && (
                <button
                  type="button"
                  className="sound-studio-btn-translate"
                  onClick={onTranslate}
                  disabled={busy !== null || !prompt.trim()}
                  title="Traduire directement la description en anglais audio"
                >
                  {busy === "translate" ? <LoaderCircle size={13} className="spin" /> : <Languages size={13} />}
                  <span>Traduire en anglais</span>
                </button>
              )}
              <button
                type="button"
                className="sound-studio-btn-improve"
                onClick={onImprove}
                disabled={busy !== null || !prompt.trim()}
                title="Enrichir le prompt sonore par IA"
              >
                {busy === "improve" ? <LoaderCircle size={13} className="spin" /> : <WandSparkles size={13} />}
                <span>Améliorer le prompt</span>
              </button>
              <span className={`sound-prompt-counter ${prompt.length > 400 ? "is-warning" : ""}`}>
                {prompt.length} / {isGoogle ? 1500 : 450}
              </span>
            </div>
          </div>

          <textarea
            id="sfx-prompt-input"
            ref={promptRef}
            className="sound-studio-textarea"
            rows={3}
            maxLength={isGoogle ? 1500 : 450}
            placeholder="Ex : Épée laser s'allumant avec bourdonnement d'énergie pure, ou orage nocturne grondant au loin avec pluie battante..."
            value={prompt}
            onChange={e => setPrompt(e.target.value)}
            disabled={busy === "generate"}
          />

          <div className="sound-studio-lang-hint">
            <Languages size={13} />
            <span>
              {isGoogle ? (
                <>
                  <strong>Mode Ambiances &amp; Design Sonore (Vertex AI) :</strong>{" "}
                  {selectedModel?.badge} génère des paysages sonores et textures acoustiques non musicales. Pour des bruitages ponctuels ultra-courts (0,5–3 s), préférez <strong>ElevenLabs SFX</strong>.
                </>
              ) : (
                <>
                  <strong>Optimisation anglaise :</strong> ElevenLabs Sound Effects est entraîné en anglais. Vos demandes en français sont traduites avec précision avant l&apos;envoi.
                </>
              )}
            </span>
          </div>

          <div className="sound-studio-suggestions-row">
            <span className="sound-suggestions-title">Inspirations :</span>
            <div className="sound-suggestions-scroll">
              {SUGGESTED_SOUNDS.map(preset => (
                <button
                  key={preset.label}
                  type="button"
                  className="sound-preset-chip"
                  onClick={() => applyPreset(preset)}
                  title={preset.prompt}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="sound-studio-settings-grid">
          <div className="sound-setting-card">
            <span className="sound-setting-title">🧠 Moteur audio</span>
            <select
              className="sound-studio-select"
              value={modelId}
              onChange={e => onSelectModel(e.target.value)}
              aria-label="Moteur d'effets sonores"
            >
              {models.map(m => (
                <option key={m.id} value={m.id} disabled={!m.available}>
                  {m.name}{!m.available ? " (Non configuré)" : ""}
                </option>
              ))}
            </select>
            <p className="sound-setting-desc">{selectedModel?.desc}</p>
          </div>

          <div className="sound-setting-card">
            <div className="sound-setting-header">
              <span className="sound-setting-title">⏱️ Durée</span>
              {!fixedDuration && (
                <div className="sound-duration-toggle">
                  <button
                    type="button"
                    className={`sound-pill-btn ${durationMode === "auto" ? "is-active" : ""}`}
                    onClick={() => setDurationMode("auto")}
                  >
                    Auto (IA)
                  </button>
                  <button
                    type="button"
                    className={`sound-pill-btn ${durationMode === "manual" ? "is-active" : ""}`}
                    onClick={() => setDurationMode("manual")}
                  >
                    Manuelle
                  </button>
                </div>
              )}
            </div>

            {fixedDuration ? (
              <p className="sound-setting-desc">Durée fixe de 30 secondes (WAV 48 kHz) sur Lyria 2.</p>
            ) : durationMode === "manual" ? (
              <div className="sound-duration-slider-wrap">
                <div className="sound-slider-row">
                  <input
                    type="range"
                    min={minDur}
                    max={maxDur}
                    step={isGoogle ? 5 : 0.5}
                    value={Math.max(minDur, Math.min(maxDur, durationSeconds))}
                    onChange={e => setDurationSeconds(parseFloat(e.target.value))}
                    className="sound-studio-slider"
                  />
                  <span className="sound-slider-value">{durationSeconds.toFixed(1)} s</span>
                </div>
                <div className="sound-preset-durations">
                  {SFX_DURATION_PRESETS.slice(1)
                    .filter(p => p.value >= minDur && p.value <= maxDur)
                    .map(p => (
                      <button
                        key={p.value}
                        type="button"
                        className={`sound-duration-chip ${durationSeconds === p.value ? "is-selected" : ""}`}
                        onClick={() => setDurationSeconds(p.value)}
                      >
                        {p.label}
                      </button>
                    ))}
                </div>
              </div>
            ) : (
              <p className="sound-setting-desc">
                Le modèle détermine automatiquement la durée idéale selon la texture sonore décrite.
              </p>
            )}
          </div>

          <div className="sound-setting-card">
            <span className="sound-setting-title">🎧 Format &amp; Qualité audio</span>
            <select
              className="sound-studio-select"
              value={outputFormat}
              onChange={e => setOutputFormat(e.target.value)}
            >
              {formats.map(f => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
            <p className="sound-setting-desc">
              {isGoogle ? "48 kHz stéréo Vertex AI (MP3 ou WAV)." : "MP3 128 kbps recommandé pour ElevenLabs."}
            </p>
          </div>

          {supportsInfluence ? (
            <div className="sound-setting-card">
              <div className="sound-setting-header">
                <span className="sound-setting-title">🎯 Fidélité au prompt</span>
                <span className="sound-slider-value">{promptInfluence.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0.0}
                max={1.0}
                step={0.05}
                value={promptInfluence}
                onChange={e => setPromptInfluence(parseFloat(e.target.value))}
                className="sound-studio-slider"
              />
              <div className="sound-slider-hints">
                <span>Créatif (0.1)</span>
                <span>Équilibré (0.3)</span>
                <span>Strict (0.8)</span>
              </div>
            </div>
          ) : (
            supportsNegative && (
              <div className="sound-setting-card">
                <span className="sound-setting-title">🚫 Éléments à éviter (negative_prompt)</span>
                <input
                  type="text"
                  className="sound-inline-input"
                  maxLength={800}
                  placeholder="Ex : music, melody, speech..."
                  value={negativePrompt}
                  onChange={e => setNegativePrompt(e.target.value)}
                />
                {supportsSeed && (
                  <input
                    type="number"
                    min={0}
                    max={2147483647}
                    className="sound-inline-input mt-2"
                    placeholder="Graine seed (optionnel)"
                    value={seed}
                    onChange={e => setSeed(e.target.value)}
                  />
                )}
              </div>
            )
          )}

          <div className="sound-setting-card sound-loop-card">
            <label className="sound-loop-label">
              <input
                type="checkbox"
                checked={loop}
                onChange={e => setLoop(e.target.checked)}
                className="sound-checkbox"
              />
              <div>
                <span className="sound-loop-title">🔁 Boucle audio continue (Loop)</span>
                <p className="sound-setting-desc">
                  Idéal pour ambiances immersives (pluie, vent, drones, cascades) sans coupure.
                </p>
              </div>
            </label>
          </div>
        </div>

        <div className="sound-studio-submit-bar">
          <button
            type="submit"
            className="sound-studio-generate-btn"
            disabled={busy !== null || !prompt.trim()}
          >
            {busy === "generate" ? (
              <>
                <LoaderCircle size={18} className="spin" />
                <span>Synthèse sonore en cours ({selectedModel?.badge || "Audio"})…</span>
              </>
            ) : (
              <>
                <Volume2 size={18} />
                <span>Générer l’effet sonore</span>
              </>
            )}
          </button>
        </div>
      </form>

      {currentSound && currentSound.sound_type === "sound_effect" && (
        <div className="sound-result-card">
          <div className="sound-result-header">
            <div className="sound-result-title-box">
              <span className="sound-result-badge">
                🔊 {getProviderBadgeLabel(currentSound.model_id, currentSound.provider, currentSound.sound_type)}
              </span>
              <h3 className="sound-result-prompt">{currentSound.prompt}</h3>
              {currentSound.english_prompt && currentSound.english_prompt !== currentSound.prompt && (
                <div className="sound-result-english-box">
                  <span className="sound-result-english-tag">Envoyé en anglais :</span>
                  <span className="sound-result-english-text">{currentSound.english_prompt}</span>
                </div>
              )}
            </div>
            <div className="sound-result-meta-chips">
              {currentSound.duration_seconds && (
                <span className="sound-meta-chip">⏱️ {currentSound.duration_seconds.toFixed(1)} s</span>
              )}
              <span className="sound-meta-chip">📦 {formatFileSize(currentSound.size)}</span>
              <span className="sound-meta-chip">🎧 {currentSound.output_format}</span>
            </div>
          </div>

          <SoundPlayer
            url={currentSound.url}
            filename={currentSound.filename}
            loop={currentSound.loop}
            autoPlay={false}
          />

          <div className="sound-result-actions">
            <a
              href={currentSound.download_url}
              download={currentSound.filename}
              className="sound-action-btn"
              title="Télécharger le fichier audio"
            >
              <Download size={14} />
              <span>Télécharger ({currentSound.filename.endsWith(".wav") ? ".wav" : ".mp3"})</span>
            </a>
            <button
              type="button"
              className="sound-action-btn"
              onClick={() => onCopyPrompt(currentSound.prompt, currentSound.id)}
              title="Copier le prompt du son"
            >
              {copiedId === currentSound.id ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedId === currentSound.id ? "Copié !" : "Copier la description"}</span>
            </button>
            {onSendToChat && (
              <button
                type="button"
                className="sound-action-btn is-highlight"
                onClick={() => onSendToChat(currentSound)}
                title="Partager ce son dans la discussion en cours"
              >
                <Volume2 size={14} />
                <span>Insérer dans le tchat</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
