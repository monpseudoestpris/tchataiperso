"use client";

import { useRef, type FormEvent } from "react";
import {
  Check, Copy, Download, Languages, LoaderCircle, Mic, Music,
  Radio, RotateCcw, Sparkles, WandSparkles,
} from "lucide-react";
import type { GeneratedSound, SoundModelOption } from "@/lib/api";
import {
  MUSIC_DURATION_PRESETS,
  SUGGESTED_MUSIC,
  formatFileSize,
  formatTime,
  getFormatsForModel,
  getProviderBadgeLabel,
} from "@/lib/sound-studio-catalog";
import { SoundPlayer } from "@/components/sound-studio-player";

type MusicTabProps = {
  models: SoundModelOption[];
  prompt: string;
  setPrompt: (value: string) => void;
  previousPrompt: string | null;
  instrumental: boolean;
  setInstrumental: (value: boolean) => void;
  modelId: string;
  onSelectModel: (id: string) => void;
  durationMode: "auto" | "manual";
  setDurationMode: (mode: "auto" | "manual") => void;
  durationSeconds: number;
  setDurationSeconds: (seconds: number) => void;
  outputFormat: string;
  setOutputFormat: (fmt: string) => void;
  lyrics: string;
  setLyrics: (value: string) => void;
  previousLyrics: string | null;
  lyricsValidated: boolean;
  lyricsRevision: string;
  setLyricsRevision: (value: string) => void;
  onToggleValidateLyrics: () => void;
  onGenerateLyrics: () => void;
  onReviseLyrics: () => void;
  onRevertLyrics: () => void;
  onClearLyrics: () => void;
  negativePrompt: string;
  setNegativePrompt: (value: string) => void;
  seed: string;
  setSeed: (value: string) => void;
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

export function SoundStudioMusicTab({
  models,
  prompt,
  setPrompt,
  previousPrompt,
  instrumental,
  setInstrumental,
  modelId,
  onSelectModel,
  durationMode,
  setDurationMode,
  durationSeconds,
  setDurationSeconds,
  outputFormat,
  setOutputFormat,
  lyrics,
  setLyrics,
  previousLyrics,
  lyricsValidated,
  lyricsRevision,
  setLyricsRevision,
  onToggleValidateLyrics,
  onGenerateLyrics,
  onReviseLyrics,
  onRevertLyrics,
  onClearLyrics,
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
}: MusicTabProps) {
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const lyricsRef = useRef<HTMLTextAreaElement>(null);
  const selectedModel = models.find(m => m.id === modelId) || models[0];
  const isGoogle = selectedModel?.provider === "google_vertex";
  const supportsVocals = selectedModel?.supports_vocals !== false;
  const supportsLyrics = Boolean(selectedModel?.supports_lyrics);
  const supportsNegative = Boolean(selectedModel?.supports_negative_prompt);
  const supportsSeed = Boolean(selectedModel?.supports_seed);
  const needsLyricsFirst = supportsLyrics && !instrumental && !lyrics.trim();
  const minDur = selectedModel?.min_duration ?? 10;
  const maxDur = selectedModel?.max_duration ?? 300;
  const fixedDuration = minDur === maxDur;
  const formats = getFormatsForModel(selectedModel);
  const googleModels = models.filter(m => m.provider === "google_vertex");
  const elevenModels = models.filter(m => m.provider === "elevenlabs");
  const generatedLyrics =
    typeof currentSound?.metadata?.generated_lyrics === "string"
      ? currentSound.metadata.generated_lyrics
      : typeof currentSound?.metadata?.lyrics === "string"
        ? currentSound.metadata.lyrics
        : "";

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    if (needsLyricsFirst) {
      onGenerateLyrics();
      lyricsRef.current?.focus();
      return;
    }
    onGenerate(e);
  }

  function applyPreset(item: (typeof SUGGESTED_MUSIC)[number]) {
    setPrompt(item.prompt);
    const clamped = Math.max(minDur, Math.min(maxDur, item.duration));
    setDurationMode("manual");
    setDurationSeconds(clamped);
    if (supportsVocals) {
      setInstrumental(item.instrumental);
    }
    promptRef.current?.focus();
  }

  return (
    <div className="sound-studio-body sound-music-body">
      <div className="sound-music-banner">
        <div className="sound-music-banner-icon">
          <Music size={22} />
        </div>
        <div className="sound-music-banner-content">
          <div className="sound-music-banner-heading">
            <h3>Composition Musicale — Google Lyria 4 &amp; ElevenLabs Music</h3>
            <span className={`sound-provider-pill ${isGoogle ? "is-vertex" : "is-eleven"}`}>
              {isGoogle ? "Google Cloud Vertex AI" : "ElevenLabs API"}
            </span>
          </div>
          <p>
            Composez des morceaux jusqu&apos;à 5 minutes en 48 kHz stéréo avec{" "}
            <strong>Lyria 4 / Lyria 3</strong> (chant multilingue &amp; paroles),{" "}
            <strong>Lyria 2</strong> (instrumental seedé) ou <strong>Eleven Music</strong>.
          </p>
        </div>
      </div>

      <form onSubmit={handleFormSubmit} className="sound-studio-form">
        <div className="sound-studio-prompt-box sound-music-prompt-box">
          <div className="sound-studio-prompt-header">
            <label htmlFor="music-prompt-input" className="sound-studio-label">
              Idée musicale, genre, instruments &amp; ambiance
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
                  title="Traduire votre idée en anglais musical pour Lyria 2 / ElevenLabs"
                >
                  {busy === "translate" ? <LoaderCircle size={13} className="spin" /> : <Languages size={13} />}
                  <span>Traduire en anglais</span>
                </button>
              )}
              <button
                type="button"
                className="sound-studio-btn-improve is-music-improve"
                onClick={onImprove}
                disabled={busy !== null || !prompt.trim()}
                title="Enrichir le prompt par IA avec tempo BPM, instrumentation, ambiance et structure"
              >
                {busy === "improve" ? <LoaderCircle size={13} className="spin" /> : <WandSparkles size={13} />}
                <span>Améliorer le prompt musique</span>
              </button>
              <span className={`sound-prompt-counter ${prompt.length > 3500 ? "is-warning" : ""}`}>
                {prompt.length} / 4000
              </span>
            </div>
          </div>

          <textarea
            id="music-prompt-input"
            ref={promptRef}
            className="sound-studio-textarea sound-music-textarea"
            rows={4}
            maxLength={4000}
            placeholder="Ex : Chanson électro-pop française à 116 BPM avec synthés analogiques chaleureux, basse funky et refrain lumineux..."
            value={prompt}
            onChange={e => setPrompt(e.target.value)}
            disabled={busy === "generate"}
          />

          <div className="sound-studio-lang-hint">
            <Sparkles size={13} />
            <span>
              {selectedModel?.multilingual ? (
                <>
                  <strong>Multilingue natif (Lyria 4 / 3) :</strong> Rédigez directement en français ou anglais, précisez les repères <code>[Intro]</code>, <code>[Couplet]</code>, <code>[Refrain]</code> et le tempo (BPM).
                </>
              ) : (
                <>
                  <strong>Astuce composition :</strong> Précisez le genre, les instruments clés et le BPM. Les demandes en français sont traduites automatiquement en anglais pour ce moteur.
                </>
              )}
            </span>
          </div>

          <div className="sound-studio-suggestions-row">
            <span className="sound-suggestions-title">Styles &amp; Inspirations :</span>
            <div className="sound-suggestions-scroll">
              {SUGGESTED_MUSIC.map(preset => (
                <button
                  key={preset.label}
                  type="button"
                  className="sound-preset-chip sound-preset-chip-music"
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
            <span className="sound-setting-title">🧠 Moteur &amp; Modèle musical</span>
            <select
              className="sound-studio-select"
              value={modelId}
              onChange={e => onSelectModel(e.target.value)}
              aria-label="Modèle de génération musicale"
            >
              <optgroup label="Google Cloud Vertex AI (Lyria)">
                {googleModels.map(m => (
                  <option key={m.id} value={m.id} disabled={!m.available}>
                    {m.name}{!m.available ? " (Non configuré)" : ""}
                  </option>
                ))}
              </optgroup>
              <optgroup label="ElevenLabs Music">
                {elevenModels.map(m => (
                  <option key={m.id} value={m.id} disabled={!m.available}>
                    {m.name}{!m.available ? " (Clé ElevenLabs requise)" : ""}
                  </option>
                ))}
              </optgroup>
            </select>
            <p className="sound-setting-desc">{selectedModel?.desc}</p>
          </div>

          <div className="sound-setting-card sound-music-card-highlight">
            <span className="sound-setting-title">🎤 Orientation vocale</span>
            <div className="sound-instrumental-toggle">
              <button
                type="button"
                className={`sound-instrumental-btn ${instrumental || !supportsVocals ? "is-active" : ""}`}
                onClick={() => setInstrumental(true)}
              >
                <Radio size={15} />
                <div className="text-left">
                  <strong>Instrumental pur</strong>
                  <small>Strictement sans voix ni paroles</small>
                </div>
              </button>
              <button
                type="button"
                className={`sound-instrumental-btn ${!instrumental && supportsVocals ? "is-active" : ""}`}
                onClick={() => supportsVocals && setInstrumental(false)}
                disabled={!supportsVocals}
                title={supportsVocals ? "Activer les voix et le chant" : "Lyria 2 génère uniquement des instrumentaux"}
              >
                <Mic size={15} />
                <div className="text-left">
                  <strong>Avec voix / chant</strong>
                  <small>{supportsVocals ? "Chanson avec lignes vocales" : "Indisponible sur Lyria 2"}</small>
                </div>
              </button>
            </div>
          </div>

          <div className="sound-setting-card">
            <div className="sound-setting-header">
              <span className="sound-setting-title">⏱️ Durée du morceau</span>
              {!fixedDuration && (
                <div className="sound-duration-toggle">
                  <button
                    type="button"
                    className={`sound-pill-btn ${durationMode === "auto" ? "is-active" : ""}`}
                    onClick={() => setDurationMode("auto")}
                  >
                    Auto
                  </button>
                  <button
                    type="button"
                    className={`sound-pill-btn ${durationMode === "manual" ? "is-active" : ""}`}
                    onClick={() => setDurationMode("manual")}
                  >
                    {durationSeconds} s
                  </button>
                </div>
              )}
            </div>

            {fixedDuration ? (
              <p className="sound-setting-desc">
                Lyria 2 génère une piste instrumentale haute fidélité de <strong>30 secondes</strong> en WAV 48 kHz.
              </p>
            ) : durationMode === "manual" ? (
              <div className="sound-duration-slider-wrap">
                <div className="sound-slider-row">
                  <input
                    type="range"
                    min={minDur}
                    max={maxDur}
                    step={5}
                    value={Math.max(minDur, Math.min(maxDur, durationSeconds))}
                    onChange={e => setDurationSeconds(parseInt(e.target.value, 10))}
                    className="sound-studio-slider sound-music-slider"
                  />
                  <span className="sound-slider-value">
                    {durationSeconds >= 60
                      ? `${Math.floor(durationSeconds / 60)}m ${durationSeconds % 60 ? `${durationSeconds % 60}s` : ""}`
                      : `${durationSeconds} s`}
                  </span>
                </div>
                <div className="sound-preset-durations">
                  {MUSIC_DURATION_PRESETS.slice(1)
                    .filter(p => p.value >= minDur && p.value <= maxDur)
                    .map(p => (
                      <button
                        key={p.value}
                        type="button"
                        className={`sound-duration-chip sound-duration-chip-music ${durationSeconds === p.value ? "is-selected" : ""}`}
                        onClick={() => setDurationSeconds(p.value)}
                      >
                        {p.label}
                      </button>
                    ))}
                </div>
              </div>
            ) : (
              <p className="sound-setting-desc">
                L&apos;IA adapte automatiquement la durée ({minDur} s–{maxDur} s) selon la structure demandée.
              </p>
            )}
          </div>

          <div className="sound-setting-card">
            <span className="sound-setting-title">🎵 Format &amp; Résolution audio</span>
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
              {isGoogle
                ? "Lyria délivre du 48 kHz stéréo studio (MP3 192 kbps ou WAV non compressé)."
                : "MP3 128/192 kbps ou WAV PCM 44.1 kHz pour ElevenLabs."}
            </p>
          </div>

          {supportsLyrics && !instrumental && (
            <div className={`sound-setting-card sound-setting-wide sound-lyrics-workflow-card ${lyricsValidated ? "is-validated" : ""}`}>
              <div className="sound-studio-prompt-header">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`sound-lyrics-step-pill ${lyricsValidated ? "is-validated" : ""}`}>
                    {lyricsValidated ? "✓ Paroles validées" : "Étape 1/2 · Paroles"}
                  </span>
                  <span className="sound-setting-title">
                    📝 Paroles de la chanson ({selectedModel?.badge || "Vocal"})
                  </span>
                </div>
                <div className="sound-studio-prompt-actions">
                  {previousLyrics !== null && (
                    <button
                      type="button"
                      className="sound-studio-btn-revert"
                      onClick={onRevertLyrics}
                      disabled={busy !== null}
                      title="Revenir aux paroles précédentes"
                    >
                      <RotateCcw size={12} />
                      <span>Précédentes</span>
                    </button>
                  )}
                  {lyrics.trim() && (
                    <button
                      type="button"
                      className="sound-studio-btn-revert"
                      onClick={onClearLyrics}
                      disabled={busy !== null}
                      title="Effacer les paroles"
                    >
                      <span>Effacer</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="sound-studio-btn-improve is-music-improve"
                    onClick={() => {
                      onGenerateLyrics();
                      lyricsRef.current?.focus();
                    }}
                    disabled={busy !== null || !prompt.trim()}
                    title="Générer ou régénérer des paroles adaptées à votre idée et à la durée choisie"
                  >
                    {busy === "lyrics" ? (
                      <LoaderCircle size={13} className="spin" />
                    ) : (
                      <WandSparkles size={13} />
                    )}
                    <span>{lyrics.trim() ? "Régénérer les paroles" : "Générer les paroles"}</span>
                  </button>
                  <span className={`sound-prompt-counter ${lyrics.length > 3600 ? "is-warning" : ""}`}>
                    {lyrics.length} / 4000
                  </span>
                </div>
              </div>

              <textarea
                ref={lyricsRef}
                className="sound-studio-textarea sound-lyrics-textarea"
                rows={7}
                maxLength={4000}
                placeholder="Cliquez sur « Générer les paroles » (ou rédigez vos propres couplets/refrains ici) avant de lancer la composition audio..."
                value={lyrics}
                onChange={e => setLyrics(e.target.value)}
                disabled={busy === "generate" || busy === "lyrics"}
              />

              {lyrics.trim() && (
                <>
                  <div className="sound-lyrics-revision-row">
                    <input
                      type="text"
                      className="sound-inline-input"
                      maxLength={500}
                      placeholder="Consigne de retouche IA (ex : refrain plus rythmé, change la fin du couplet 2...)"
                      value={lyricsRevision}
                      onChange={e => setLyricsRevision(e.target.value)}
                      disabled={busy !== null}
                      onKeyDown={e => {
                        if (e.code === "Enter" || e.code === "NumpadEnter") {
                          e.preventDefault();
                          if (lyricsRevision.trim() && busy === null) {
                            onReviseLyrics();
                          }
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="sound-studio-btn-translate"
                      onClick={onReviseLyrics}
                      disabled={busy !== null || !lyricsRevision.trim() || !prompt.trim()}
                      title="Demander à l'IA d'ajuster ces paroles selon votre consigne"
                    >
                      {busy === "lyrics" ? (
                        <LoaderCircle size={13} className="spin" />
                      ) : (
                        <Sparkles size={13} />
                      )}
                      <span>Ajuster par IA</span>
                    </button>
                  </div>

                  <div className="sound-lyrics-validate-bar">
                    <span className="sound-setting-desc">
                      {lyricsValidated
                        ? "Paroles validées : vous pouvez maintenant composer le morceau exact."
                        : "Relisez ou modifiez directement les paroles ci-dessus, puis validez-les avant de composer."}
                    </span>
                    <button
                      type="button"
                      className={`sound-lyrics-validate-btn ${lyricsValidated ? "is-validated" : ""}`}
                      onClick={onToggleValidateLyrics}
                      disabled={busy !== null}
                    >
                      <Check size={14} />
                      <span>
                        {lyricsValidated ? "Paroles validées ✓ (modifier)" : "Valider ces paroles"}
                      </span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {(supportsNegative || supportsSeed) && (
            <div className="sound-setting-card sound-setting-wide">
              <span className="sound-setting-title">🎛️ Contrôles avancés Vertex AI</span>
              <div className="sound-advanced-row">
                {supportsNegative && (
                  <label className="sound-inline-field">
                    <span>Éléments à éviter (negative_prompt)</span>
                    <input
                      type="text"
                      className="sound-inline-input"
                      maxLength={800}
                      placeholder="Ex : vocals, distortion, heavy drums..."
                      value={negativePrompt}
                      onChange={e => setNegativePrompt(e.target.value)}
                    />
                  </label>
                )}
                {supportsSeed && (
                  <label className="sound-inline-field sound-seed-field">
                    <span>Graine (seed — Lyria 2)</span>
                    <input
                      type="number"
                      min={0}
                      max={2147483647}
                      className="sound-inline-input"
                      placeholder="Aléatoire"
                      value={seed}
                      onChange={e => setSeed(e.target.value)}
                    />
                  </label>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="sound-studio-submit-bar">
          <button
            type="submit"
            className="sound-studio-generate-btn sound-music-generate-btn"
            disabled={busy !== null || !prompt.trim()}
          >
            {busy === "lyrics" ? (
              <>
                <LoaderCircle size={18} className="spin" />
                <span>Écriture des paroles en cours…</span>
              </>
            ) : busy === "generate" ? (
              <>
                <LoaderCircle size={18} className="spin" />
                <span>Composition musicale en cours ({selectedModel?.badge || "IA"})…</span>
              </>
            ) : needsLyricsFirst ? (
              <>
                <WandSparkles size={18} />
                <span>Étape 1 : Générer les paroles d&apos;abord</span>
              </>
            ) : (
              <>
                <Music size={18} />
                <span>
                  {supportsLyrics && !instrumental && lyrics.trim()
                    ? lyricsValidated
                      ? `Étape 2 : Composer le morceau avec ces paroles (${selectedModel?.badge || "Musique"})`
                      : `Valider ces paroles et composer le morceau (${selectedModel?.badge || "Musique"})`
                    : `Composer le morceau (${selectedModel?.badge || "Musique"})`}
                </span>
              </>
            )}
          </button>
          {needsLyricsFirst && (
            <button
              type="button"
              className="sound-skip-lyrics-btn"
              onClick={() => onGenerate()}
              disabled={busy !== null || !prompt.trim()}
              title="Lancer directement la composition vocale sans rédiger les paroles au préalable"
            >
              Composer sans paroles prédéfinies
            </button>
          )}
        </div>
      </form>

      {currentSound && currentSound.sound_type === "music" && (
        <div className="sound-result-card sound-music-result-card">
          <div className="sound-result-header">
            <div className="sound-result-title-box">
              <span className="sound-result-badge sound-result-badge-music">
                🎵 {getProviderBadgeLabel(currentSound.model_id, currentSound.provider, currentSound.sound_type)}
              </span>
              <h3 className="sound-result-prompt">{currentSound.prompt}</h3>
              {currentSound.english_prompt && currentSound.english_prompt !== currentSound.prompt && (
                <div className="sound-result-english-box">
                  <span className="sound-result-english-tag">Prompt envoyé en anglais :</span>
                  <span className="sound-result-english-text">{currentSound.english_prompt}</span>
                </div>
              )}
            </div>
            <div className="sound-result-meta-chips">
              {currentSound.duration_seconds && (
                <span className="sound-meta-chip">⏱️ {formatTime(currentSound.duration_seconds)}</span>
              )}
              <span className="sound-meta-chip">
                {currentSound.instrumental ? "🎷 Instrumental" : "🎤 Vocal / Chant"}
              </span>
              {currentSound.model_id && <span className="sound-meta-chip">🧠 {currentSound.model_id}</span>}
              <span className="sound-meta-chip">📦 {formatFileSize(currentSound.size)}</span>
            </div>
          </div>

          <SoundPlayer url={currentSound.url} filename={currentSound.filename} loop={false} autoPlay={false} />

          {generatedLyrics && (
            <details className="sound-generated-lyrics-box">
              <summary>
                <span>📝 Paroles &amp; structure générées par Lyria</span>
                <button
                  type="button"
                  className="sound-lyrics-copy-btn"
                  onClick={e => {
                    e.preventDefault();
                    onCopyPrompt(generatedLyrics, `${currentSound.id}-lyrics`);
                  }}
                >
                  {copiedId === `${currentSound.id}-lyrics` ? <Check size={12} /> : <Copy size={12} />}
                  <span>{copiedId === `${currentSound.id}-lyrics` ? "Copié !" : "Copier"}</span>
                </button>
              </summary>
              <pre className="sound-generated-lyrics-text">{generatedLyrics}</pre>
            </details>
          )}

          <div className="sound-result-actions">
            <a
              href={currentSound.download_url}
              download={currentSound.filename}
              className="sound-action-btn sound-music-action-btn"
              title="Télécharger le fichier musical"
            >
              <Download size={14} />
              <span>Télécharger le morceau ({currentSound.filename.endsWith(".wav") ? ".wav" : ".mp3"})</span>
            </a>
            <button
              type="button"
              className="sound-action-btn"
              onClick={() => onCopyPrompt(currentSound.prompt, currentSound.id)}
              title="Copier le prompt musical"
            >
              {copiedId === currentSound.id ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedId === currentSound.id ? "Copié !" : "Copier le prompt"}</span>
            </button>
            {onSendToChat && (
              <button
                type="button"
                className="sound-action-btn is-highlight sound-music-highlight-btn"
                onClick={() => onSendToChat(currentSound)}
                title="Partager ce morceau dans la discussion en cours"
              >
                <Music size={14} />
                <span>Insérer dans le tchat</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
