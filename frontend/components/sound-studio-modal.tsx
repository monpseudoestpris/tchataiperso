"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  AudioWaveform, Check, CircleAlert, Copy, Download, LoaderCircle,
  Mic, Music, Search, Sparkles, Trash2, Volume2, X,
} from "lucide-react";
import {
  errorMessage, type Config, type GeneratedSound, type SoundModelsCatalog,
  createGeneratedSound, deleteGeneratedSound, fetchGeneratedSounds,
  fetchSoundModels, generateMusicLyrics, improveSoundPrompt, translateSoundPrompt,
} from "@/lib/api";
import {
  FALLBACK_SOUND_CATALOG,
  type SoundStudioTab,
  formatDate,
  formatFileSize,
  formatTime,
  getFormatsForModel,
  getProviderBadgeLabel,
  pickDefaultModelId,
} from "@/lib/sound-studio-catalog";
import { StudioFullscreenButton, useModalEscape, useStudioFullscreen } from "@/components/studio-modal-controls";
import { OfflineModeToggle } from "@/components/offline-mode-toggle";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import { SoundPlayer } from "@/components/sound-studio-player";
import { SoundStudioMusicTab } from "@/components/sound-studio-music-tab";
import { SoundStudioVoiceTab } from "@/components/sound-studio-voice-tab";
import { SoundStudioSfxTab } from "@/components/sound-studio-sfx-tab";

type SoundStudioModalProps = {
  config: Config | null;
  initialPrompt?: string;
  initialTab?: SoundStudioTab;
  onClose: () => void;
  onSendToChat?: (sound: GeneratedSound) => void;
};

export function SoundStudioModal({
  config,
  initialPrompt = "",
  initialTab = "effects",
  onClose,
  onSendToChat,
}: SoundStudioModalProps) {
  const { isFullscreen, toggleFullscreen, backdropFsAttr, modalFsAttr } = useStudioFullscreen(false);
  const [tab, setTab] = useState<SoundStudioTab>(initialTab);
  const [catalog, setCatalog] = useState<SoundModelsCatalog>(FALLBACK_SOUND_CATALOG);
  const [sounds, setSounds] = useState<GeneratedSound[]>([]);
  const [loadingSounds, setLoadingSounds] = useState(true);

  // Effets sonores & ambiances
  const [sfxPrompt, setSfxPrompt] = useState(initialPrompt);
  const [sfxPreviousPrompt, setSfxPreviousPrompt] = useState<string | null>(null);
  const [sfxModelId, setSfxModelId] = useState(FALLBACK_SOUND_CATALOG.defaults.sound_effect);
  const [sfxDurationMode, setSfxDurationMode] = useState<"auto" | "manual">("auto");
  const [sfxDurationSeconds, setSfxDurationSeconds] = useState(4.0);
  const [sfxPromptInfluence, setSfxPromptInfluence] = useState(0.3);
  const [sfxOutputFormat, setSfxOutputFormat] = useState("mp3_44100_128");
  const [sfxLoop, setSfxLoop] = useState(false);
  const [sfxNegativePrompt, setSfxNegativePrompt] = useState("");
  const [sfxSeed, setSfxSeed] = useState("");

  // Musique
  const [musicPrompt, setMusicPrompt] = useState(initialPrompt);
  const [musicPreviousPrompt, setMusicPreviousPrompt] = useState<string | null>(null);
  const [musicInstrumental, setMusicInstrumental] = useState(true);
  const [musicModelId, setMusicModelId] = useState(FALLBACK_SOUND_CATALOG.defaults.music);
  const [musicDurationMode, setMusicDurationMode] = useState<"auto" | "manual">("manual");
  const [musicDurationSeconds, setMusicDurationSeconds] = useState(60);
  const [musicOutputFormat, setMusicOutputFormat] = useState("mp3_48000_192");
  const [musicLyrics, setMusicLyrics] = useState("");
  const [musicPreviousLyrics, setMusicPreviousLyrics] = useState<string | null>(null);
  const [musicLyricsValidated, setMusicLyricsValidated] = useState(false);
  const [musicLyricsRevision, setMusicLyricsRevision] = useState("");
  const [musicNegativePrompt, setMusicNegativePrompt] = useState("");
  const [musicSeed, setMusicSeed] = useState("");

  // Voix & Narration
  const [voicePrompt, setVoicePrompt] = useState(initialPrompt);
  const [voicePreviousPrompt, setVoicePreviousPrompt] = useState<string | null>(null);
  const [voiceModelId, setVoiceModelId] = useState(FALLBACK_SOUND_CATALOG.defaults.voice);
  const [voiceSpeakerMode, setVoiceSpeakerMode] = useState<"single" | "dialogue">("single");
  const [voiceName, setVoiceName] = useState(config?.voice?.default_voice || "Aoede");
  const [voiceNameB, setVoiceNameB] = useState("Puck");
  const [voiceTone, setVoiceTone] = useState(config?.voice?.default_tone || "natural");
  const [voiceLanguage, setVoiceLanguage] = useState("fr-FR");

  // États globaux
  const [busy, setBusy] = useState<"improve" | "translate" | "lyrics" | "generate" | "delete" | null>(null);
  const [error, setError] = useState("");
  const [currentSound, setCurrentSound] = useState<GeneratedSound | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [libraryFilter, setLibraryFilter] = useState<"all" | "effects" | "music" | "voice">("all");
  const [searchFilter, setSearchFilter] = useState("");
  const { isOffline } = useOfflineMode();

  useModalEscape(true, onClose, { disabled: Boolean(busy) });

  useEffect(() => {
    let cancelled = false;
    void Promise.allSettled([fetchGeneratedSounds(), fetchSoundModels()])
      .then(([soundsRes, modelsRes]) => {
        if (cancelled) return;
        if (soundsRes.status === "fulfilled") {
          setSounds(soundsRes.value);
          setCurrentSound(prev => prev ?? (soundsRes.value[0] ?? null));
        }
        if (modelsRes.status === "fulfilled") {
          const cat = modelsRes.value;
          setCatalog(cat);
          const defMusic = pickDefaultModelId(cat.music, cat.defaults?.music);
          const defSfx = pickDefaultModelId(cat.sound_effect, cat.defaults?.sound_effect);
          const defVoice = pickDefaultModelId(cat.voice, cat.defaults?.voice);
          if (defMusic) {
            setMusicModelId(defMusic);
            const mObj = cat.music.find(m => m.id === defMusic);
            if (mObj?.default_format) setMusicOutputFormat(mObj.default_format);
            if (mObj?.default_duration) setMusicDurationSeconds(mObj.default_duration);
          }
          if (defSfx) {
            setSfxModelId(defSfx);
            const sObj = cat.sound_effect.find(m => m.id === defSfx);
            if (sObj?.default_format) setSfxOutputFormat(sObj.default_format);
          }
          if (defVoice) setVoiceModelId(defVoice);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSounds(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function handleSelectMusicModel(nextId: string) {
    setMusicModelId(nextId);
    const model = catalog.music.find(m => m.id === nextId);
    if (!model) return;
    if (model.supports_vocals === false) {
      setMusicInstrumental(true);
    }
    const allowedFormats = getFormatsForModel(model);
    if (!allowedFormats.some(f => f.id === musicOutputFormat)) {
      setMusicOutputFormat(model.default_format || allowedFormats[0]?.id || "mp3_44100_128");
    }
    const minDur = model.min_duration ?? 3;
    const maxDur = model.max_duration ?? 300;
    if (musicDurationSeconds < minDur || musicDurationSeconds > maxDur) {
      setMusicDurationSeconds(model.default_duration ?? Math.max(minDur, Math.min(maxDur, 60)));
    }
  }

  function handleSelectSfxModel(nextId: string) {
    setSfxModelId(nextId);
    const model = catalog.sound_effect.find(m => m.id === nextId);
    if (!model) return;
    const allowedFormats = getFormatsForModel(model);
    if (!allowedFormats.some(f => f.id === sfxOutputFormat)) {
      setSfxOutputFormat(model.default_format || allowedFormats[0]?.id || "mp3_44100_128");
    }
    const minDur = model.min_duration ?? 0.5;
    const maxDur = model.max_duration ?? 30;
    if (sfxDurationSeconds < minDur || sfxDurationSeconds > maxDur) {
      setSfxDurationSeconds(model.default_duration ?? minDur);
    }
  }

  async function handleImproveSfxPrompt() {
    if (!sfxPrompt.trim() || busy) return;
    setError("");
    setBusy("improve");
    try {
      const res = await improveSoundPrompt({
        prompt: sfxPrompt.trim(),
        sound_type: "sound_effect",
        model_id: sfxModelId,
        duration_hint: sfxDurationMode === "manual" ? sfxDurationSeconds : undefined,
        loop: sfxLoop,
      });
      if (res.prompt?.trim()) {
        setSfxPreviousPrompt(sfxPrompt);
        setSfxPrompt(res.prompt.trim());
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleTranslateSfxPrompt() {
    if (!sfxPrompt.trim() || busy) return;
    setError("");
    setBusy("translate");
    try {
      const res = await translateSoundPrompt({ prompt: sfxPrompt.trim(), sound_type: "sound_effect" });
      if (res.prompt?.trim()) {
        setSfxPreviousPrompt(sfxPrompt);
        setSfxPrompt(res.prompt.trim());
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleGenerateSfx(e?: FormEvent) {
    if (e) e.preventDefault();
    if (isOffline) {
      setError(OFFLINE_DISABLED_REASON);
      return;
    }
    if (!sfxPrompt.trim() || busy) return;
    setError("");
    setBusy("generate");
    try {
      const parsedSeed = sfxSeed.trim() ? parseInt(sfxSeed.trim(), 10) : null;
      const created = await createGeneratedSound({
        prompt: sfxPrompt.trim(),
        sound_type: "sound_effect",
        model_id: sfxModelId,
        duration_seconds: sfxDurationMode === "manual" ? sfxDurationSeconds : null,
        prompt_influence: sfxPromptInfluence,
        output_format: sfxOutputFormat,
        loop: sfxLoop,
        negative_prompt: sfxNegativePrompt.trim() || null,
        seed: parsedSeed !== null && !Number.isNaN(parsedSeed) ? parsedSeed : null,
      });
      setSounds(prev => [created, ...prev]);
      setCurrentSound(created);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleImproveMusicPrompt() {
    if (!musicPrompt.trim() || busy) return;
    setError("");
    setBusy("improve");
    try {
      const res = await improveSoundPrompt({
        prompt: musicPrompt.trim(),
        sound_type: "music",
        model_id: musicModelId,
        instrumental: musicInstrumental,
        duration_hint: musicDurationMode === "manual" ? musicDurationSeconds : undefined,
      });
      if (res.prompt?.trim()) {
        setMusicPreviousPrompt(musicPrompt);
        setMusicPrompt(res.prompt.trim());
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleTranslateMusicPrompt() {
    if (!musicPrompt.trim() || busy) return;
    setError("");
    setBusy("translate");
    try {
      const res = await translateSoundPrompt({ prompt: musicPrompt.trim(), sound_type: "music" });
      if (res.prompt?.trim()) {
        setMusicPreviousPrompt(musicPrompt);
        setMusicPrompt(res.prompt.trim());
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function handleChangeMusicLyrics(value: string) {
    setMusicLyrics(value);
    setMusicLyricsValidated(false);
  }

  async function handleGenerateMusicLyrics(mode: "generate" | "revise" = "generate") {
    if (!musicPrompt.trim() || busy) return;
    if (mode === "revise" && !musicLyricsRevision.trim()) return;
    setError("");
    setBusy("lyrics");
    try {
      const res = await generateMusicLyrics({
        prompt: musicPrompt.trim(),
        duration_seconds: musicDurationMode === "manual" ? musicDurationSeconds : null,
        existing_lyrics: musicLyrics.trim() || null,
        revision_note: mode === "revise" ? musicLyricsRevision.trim() || null : null,
      });
      if (res.lyrics?.trim()) {
        if (musicLyrics.trim()) {
          setMusicPreviousLyrics(musicLyrics);
        }
        setMusicLyrics(res.lyrics.trim());
        setMusicLyricsValidated(false);
        if (mode === "revise") {
          setMusicLyricsRevision("");
        }
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleGenerateMusic(e?: FormEvent) {
    if (e) e.preventDefault();
    if (!musicPrompt.trim() || busy) return;
    setError("");
    setBusy("generate");
    try {
      const parsedSeed = musicSeed.trim() ? parseInt(musicSeed.trim(), 10) : null;
      const cleanLyrics = !musicInstrumental && musicLyrics.trim() ? musicLyrics.trim() : null;
      if (cleanLyrics) {
        setMusicLyricsValidated(true);
      }
      const created = await createGeneratedSound({
        prompt: musicPrompt.trim(),
        sound_type: "music",
        duration_seconds: musicDurationMode === "manual" ? musicDurationSeconds : null,
        instrumental: musicInstrumental,
        model_id: musicModelId,
        output_format: musicOutputFormat,
        lyrics: cleanLyrics,
        negative_prompt: musicNegativePrompt.trim() || null,
        seed: parsedSeed !== null && !Number.isNaN(parsedSeed) ? parsedSeed : null,
      });
      setSounds(prev => [created, ...prev]);
      setCurrentSound(created);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleImproveVoicePrompt() {
    if (!voicePrompt.trim() || busy) return;
    setError("");
    setBusy("improve");
    try {
      const res = await improveSoundPrompt({
        prompt: voicePrompt.trim(),
        sound_type: "voice",
        model_id: voiceModelId,
        speaker_mode: voiceSpeakerMode,
        tone: voiceTone,
        language_code: voiceLanguage,
      });
      if (res.prompt?.trim()) {
        setVoicePreviousPrompt(voicePrompt);
        setVoicePrompt(res.prompt.trim());
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleGenerateVoice(e?: FormEvent) {
    if (e) e.preventDefault();
    if (!voicePrompt.trim() || busy) return;
    setError("");
    setBusy("generate");
    try {
      const created = await createGeneratedSound({
        prompt: voicePrompt.trim(),
        sound_type: "voice",
        model_id: voiceModelId,
        output_format: "wav_24000",
        voice_name: voiceName,
        voice_name_b: voiceSpeakerMode === "dialogue" ? voiceNameB : null,
        speaker_mode: voiceSpeakerMode,
        tone: voiceTone,
        language_code: voiceLanguage,
      });
      setSounds(prev => [created, ...prev]);
      setCurrentSound(created);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleDelete(soundId: string) {
    if (busy) return;
    setError("");
    setBusy("delete");
    try {
      await deleteGeneratedSound(soundId);
      setSounds(prev => prev.filter(s => s.id !== soundId));
      if (currentSound?.id === soundId) {
        setCurrentSound(null);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function handleCopyPrompt(text: string, id: string) {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  }

  const filteredLibrary = sounds.filter(s => {
    if (libraryFilter === "effects" && (s.sound_type === "music" || s.sound_type === "voice")) return false;
    if (libraryFilter === "music" && s.sound_type !== "music") return false;
    if (libraryFilter === "voice" && s.sound_type !== "voice") return false;
    if (!searchFilter.trim()) return true;
    const q = searchFilter.toLowerCase();
    return (
      s.prompt.toLowerCase().includes(q)
      || s.filename.toLowerCase().includes(q)
      || (s.model_id || "").toLowerCase().includes(q)
    );
  });

  const effectsCount = sounds.filter(s => s.sound_type !== "music" && s.sound_type !== "voice").length;
  const musicCount = sounds.filter(s => s.sound_type === "music").length;
  const voiceCount = sounds.filter(s => s.sound_type === "voice").length;
  const hasVertex = catalog.providers?.google_vertex;
  const hasEleven = catalog.providers?.elevenlabs;

  return (
    <div
      className="sound-studio-backdrop"
      data-studio-backdrop-fullscreen={backdropFsAttr}
      onClick={e => {
        if (
          e.target === e.currentTarget
          && !busy
          && !sfxPrompt.trim()
          && !musicPrompt.trim()
          && !voicePrompt.trim()
        ) {
          onClose();
        }
      }}
    >
      <div
        className="sound-studio-dialog"
        data-studio-modal-fullscreen={modalFsAttr}
        role="dialog"
        aria-modal="true"
        aria-label="Studio Audio, Voix & Musique IA"
        onClick={e => e.stopPropagation()}
      >
        <header className="sound-studio-header">
          <div className="sound-studio-title-group">
            <div className="sound-studio-icon-badge">
              <AudioWaveform size={20} />
            </div>
            <div>
              <div className="sound-studio-title-row">
                <h2>Studio Audio, Voix &amp; Musique IA</h2>
                {hasVertex && (
                  <span className="sound-studio-provider-badge sound-provider-badge-vertex">
                    Google Vertex AI · Lyria 4
                  </span>
                )}
                {hasEleven && (
                  <span className="sound-studio-provider-badge">ElevenLabs API</span>
                )}
              </div>
              <p className="sound-studio-subtitle">
                Composition musicale (Lyria 4 &amp; Eleven Music), synthèse vocale (Gemini TTS &amp; Chirp 3) et bruitages
              </p>
            </div>
          </div>
          <div className="sound-studio-header-actions">
            <OfflineModeToggle variant="compact" />
            <StudioFullscreenButton
              isFullscreen={isFullscreen}
              onToggle={toggleFullscreen}
              className="sound-studio-close-btn"
              size={16}
            />
            <button
              type="button"
              className="sound-studio-close-btn"
              onClick={onClose}
              aria-label="Fermer le studio"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        <div className="sound-studio-tabs">
          <button
            type="button"
            className={`sound-studio-tab ${tab === "effects" ? "is-active" : ""}`}
            onClick={() => setTab("effects")}
          >
            <Volume2 size={16} />
            <span>Effets Sonores</span>
          </button>
          <button
            type="button"
            className={`sound-studio-tab sound-studio-tab-music ${tab === "music" ? "is-active" : ""}`}
            onClick={() => setTab("music")}
          >
            <Music size={16} />
            <span>Musique</span>
            <span className="sound-studio-badge-new">Lyria 4</span>
          </button>
          <button
            type="button"
            className={`sound-studio-tab sound-studio-tab-voice ${tab === "voice" ? "is-active" : ""}`}
            onClick={() => setTab("voice")}
          >
            <Mic size={16} />
            <span>Voix &amp; Narration</span>
            <span className="sound-studio-badge-voice">Gemini TTS</span>
          </button>
          <button
            type="button"
            className={`sound-studio-tab ${tab === "library" ? "is-active" : ""}`}
            onClick={() => setTab("library")}
          >
            <Sparkles size={16} />
            <span>Audiothèque</span>
            <span className="sound-studio-tab-count">{sounds.length}</span>
          </button>
        </div>

        {error && (
          <div className="sound-studio-alert error">
            <CircleAlert size={16} />
            <span>{error}</span>
          </div>
        )}

        {tab === "effects" && (
          <SoundStudioSfxTab
            models={catalog.sound_effect}
            modelId={sfxModelId}
            onSelectModel={handleSelectSfxModel}
            prompt={sfxPrompt}
            setPrompt={setSfxPrompt}
            previousPrompt={sfxPreviousPrompt}
            durationMode={sfxDurationMode}
            setDurationMode={setSfxDurationMode}
            durationSeconds={sfxDurationSeconds}
            setDurationSeconds={setSfxDurationSeconds}
            promptInfluence={sfxPromptInfluence}
            setPromptInfluence={setSfxPromptInfluence}
            outputFormat={sfxOutputFormat}
            setOutputFormat={setSfxOutputFormat}
            loop={sfxLoop}
            setLoop={setSfxLoop}
            negativePrompt={sfxNegativePrompt}
            setNegativePrompt={setSfxNegativePrompt}
            seed={sfxSeed}
            setSeed={setSfxSeed}
            busy={busy}
            currentSound={currentSound}
            copiedId={copiedId}
            onImprove={handleImproveSfxPrompt}
            onTranslate={handleTranslateSfxPrompt}
            onRevert={() => {
              if (sfxPreviousPrompt) {
                setSfxPrompt(sfxPreviousPrompt);
                setSfxPreviousPrompt(null);
              }
            }}
            onGenerate={handleGenerateSfx}
            onCopyPrompt={handleCopyPrompt}
            onSendToChat={onSendToChat}
          />
        )}

        {tab === "music" && (
          <SoundStudioMusicTab
            models={catalog.music}
            prompt={musicPrompt}
            setPrompt={setMusicPrompt}
            previousPrompt={musicPreviousPrompt}
            instrumental={musicInstrumental}
            setInstrumental={setMusicInstrumental}
            modelId={musicModelId}
            onSelectModel={handleSelectMusicModel}
            durationMode={musicDurationMode}
            setDurationMode={setMusicDurationMode}
            durationSeconds={musicDurationSeconds}
            setDurationSeconds={setMusicDurationSeconds}
            outputFormat={musicOutputFormat}
            setOutputFormat={setMusicOutputFormat}
            lyrics={musicLyrics}
            setLyrics={handleChangeMusicLyrics}
            previousLyrics={musicPreviousLyrics}
            lyricsValidated={musicLyricsValidated}
            lyricsRevision={musicLyricsRevision}
            setLyricsRevision={setMusicLyricsRevision}
            onToggleValidateLyrics={() => setMusicLyricsValidated(prev => !prev)}
            onGenerateLyrics={() => void handleGenerateMusicLyrics("generate")}
            onReviseLyrics={() => void handleGenerateMusicLyrics("revise")}
            onRevertLyrics={() => {
              if (musicPreviousLyrics !== null) {
                setMusicLyrics(musicPreviousLyrics);
                setMusicPreviousLyrics(null);
                setMusicLyricsValidated(false);
              }
            }}
            onClearLyrics={() => {
              if (musicLyrics.trim()) {
                setMusicPreviousLyrics(musicLyrics);
              }
              setMusicLyrics("");
              setMusicLyricsValidated(false);
            }}
            negativePrompt={musicNegativePrompt}
            setNegativePrompt={setMusicNegativePrompt}
            seed={musicSeed}
            setSeed={setMusicSeed}
            busy={busy}
            currentSound={currentSound}
            copiedId={copiedId}
            onImprove={handleImproveMusicPrompt}
            onTranslate={handleTranslateMusicPrompt}
            onRevert={() => {
              if (musicPreviousPrompt) {
                setMusicPrompt(musicPreviousPrompt);
                setMusicPreviousPrompt(null);
              }
            }}
            onGenerate={(e) => {
              if (isOffline) {
                e?.preventDefault();
                setError(OFFLINE_DISABLED_REASON);
                return Promise.resolve();
              }
              return handleGenerateMusic(e);
            }}
            onCopyPrompt={handleCopyPrompt}
            onSendToChat={onSendToChat}
          />
        )}

        {tab === "voice" && (
          <SoundStudioVoiceTab
            models={catalog.voice}
            voices={catalog.voices}
            tones={catalog.tones}
            languages={catalog.languages}
            prompt={voicePrompt}
            setPrompt={setVoicePrompt}
            previousPrompt={voicePreviousPrompt}
            modelId={voiceModelId}
            setModelId={setVoiceModelId}
            speakerMode={voiceSpeakerMode}
            setSpeakerMode={setVoiceSpeakerMode}
            voiceName={voiceName}
            setVoiceName={setVoiceName}
            voiceNameB={voiceNameB}
            setVoiceNameB={setVoiceNameB}
            tone={voiceTone}
            setTone={setVoiceTone}
            languageCode={voiceLanguage}
            setLanguageCode={setVoiceLanguage}
            busy={busy}
            currentSound={currentSound}
            copiedId={copiedId}
            onImprove={handleImproveVoicePrompt}
            onRevert={() => {
              if (voicePreviousPrompt) {
                setVoicePrompt(voicePreviousPrompt);
                setVoicePreviousPrompt(null);
              }
            }}
            onGenerate={(e) => {
              if (isOffline) {
                e?.preventDefault();
                setError(OFFLINE_DISABLED_REASON);
                return Promise.resolve();
              }
              return handleGenerateVoice(e);
            }}
            onCopyPrompt={handleCopyPrompt}
            onSendToChat={onSendToChat}
          />
        )}

        {tab === "library" && (
          <div className="sound-library-body">
            <div className="sound-library-toolbar">
              <div className="sound-library-filter-pills">
                <button
                  type="button"
                  className={`sound-lib-pill ${libraryFilter === "all" ? "is-active" : ""}`}
                  onClick={() => setLibraryFilter("all")}
                >
                  Tous ({sounds.length})
                </button>
                <button
                  type="button"
                  className={`sound-lib-pill ${libraryFilter === "effects" ? "is-active" : ""}`}
                  onClick={() => setLibraryFilter("effects")}
                >
                  <Volume2 size={13} />
                  <span>Bruitages ({effectsCount})</span>
                </button>
                <button
                  type="button"
                  className={`sound-lib-pill sound-lib-pill-music ${libraryFilter === "music" ? "is-active" : ""}`}
                  onClick={() => setLibraryFilter("music")}
                >
                  <Music size={13} />
                  <span>Musiques ({musicCount})</span>
                </button>
                <button
                  type="button"
                  className={`sound-lib-pill sound-lib-pill-voice ${libraryFilter === "voice" ? "is-active" : ""}`}
                  onClick={() => setLibraryFilter("voice")}
                >
                  <Mic size={13} />
                  <span>Voix ({voiceCount})</span>
                </button>
              </div>

              <div className="sound-search-wrap">
                <Search size={15} className="sound-search-icon" />
                <input
                  type="text"
                  placeholder="Rechercher parmi vos créations audio…"
                  value={searchFilter}
                  onChange={e => setSearchFilter(e.target.value)}
                  className="sound-search-input"
                />
                {searchFilter && (
                  <button
                    type="button"
                    className="sound-search-clear"
                    aria-label="Effacer le filtre de recherche"
                    title="Effacer"
                    onClick={() => setSearchFilter("")}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>

            {loadingSounds ? (
              <div className="sound-library-loading">
                <LoaderCircle size={24} className="spin" />
                <span>Chargement de votre audiothèque…</span>
              </div>
            ) : filteredLibrary.length === 0 ? (
              <div className="sound-library-empty">
                <div className="sound-empty-icon">
                  {libraryFilter === "music" ? <Music size={36} /> : libraryFilter === "voice" ? <Mic size={36} /> : <Volume2 size={36} />}
                </div>
                <h3>
                  {searchFilter
                    ? "Aucun résultat pour cette recherche"
                    : "Aucune création dans cette catégorie"}
                </h3>
                <p>
                  {searchFilter
                    ? "Essayez une autre recherche ou réinitialisez le filtre ci-dessus."
                    : "Composez avec Lyria 4 / Eleven Music, générez des voix avec Gemini TTS ou créez des bruitages."}
                </p>
                {!searchFilter && (
                  <div className="flex gap-2 justify-center mt-3 flex-wrap">
                    <button type="button" className="sound-studio-btn-primary" onClick={() => setTab("music")}>
                      <Music size={15} />
                      <span>Composer une musique</span>
                    </button>
                    <button type="button" className="sound-studio-btn-primary" onClick={() => setTab("voice")}>
                      <Mic size={15} />
                      <span>Synthétiser une voix</span>
                    </button>
                    <button type="button" className="sound-studio-btn-primary" onClick={() => setTab("effects")}>
                      <Volume2 size={15} />
                      <span>Créer un effet sonore</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="sound-library-grid">
                {filteredLibrary.map(sound => {
                  const isMusic = sound.sound_type === "music";
                  const isVoice = sound.sound_type === "voice";
                  return (
                    <div
                      key={sound.id}
                      className={`sound-card ${isMusic ? "sound-card-music" : isVoice ? "sound-card-voice" : ""}`}
                    >
                      <div className="sound-card-header">
                        <div className="sound-card-title-row">
                          <span className={`sound-card-type-badge ${isMusic ? "is-music" : isVoice ? "is-voice" : "is-sfx"}`}>
                            {isMusic ? "🎵 Musique" : isVoice ? "🎙️ Voix" : "🔊 Bruitage"}
                          </span>
                          <span className="sound-card-badge-provider">
                            {getProviderBadgeLabel(sound.model_id, sound.provider, sound.sound_type)}
                          </span>
                          <span className="sound-card-date">{formatDate(sound.created_at)}</span>
                          {sound.loop && <span className="sound-card-badge-loop">🔁 Boucle</span>}
                          {isMusic && sound.instrumental && (
                            <span className="sound-card-badge-inst">🎷 Instrumental</span>
                          )}
                        </div>
                        <p className="sound-card-prompt" title={sound.prompt}>
                          {sound.prompt}
                        </p>
                      </div>

                      <SoundPlayer url={sound.url} filename={sound.filename} loop={sound.loop} />

                      <div className="sound-card-footer">
                        <div className="sound-card-meta">
                          {sound.duration_seconds && (
                            <span>⏱️ {isMusic ? formatTime(sound.duration_seconds) : `${sound.duration_seconds.toFixed(1)}s`}</span>
                          )}
                          <span>📦 {formatFileSize(sound.size)}</span>
                        </div>
                        <div className="sound-card-actions">
                          <a
                            href={sound.download_url}
                            download={sound.filename}
                            className="sound-card-btn"
                            title="Télécharger le fichier audio"
                          >
                            <Download size={14} />
                          </a>
                          <button
                            type="button"
                            className="sound-card-btn"
                            onClick={() => handleCopyPrompt(sound.prompt, sound.id)}
                            title="Copier la description"
                          >
                            {copiedId === sound.id ? <Check size={14} /> : <Copy size={14} />}
                          </button>
                          {onSendToChat && (
                            <button
                              type="button"
                              className="sound-card-btn is-highlight"
                              onClick={() => onSendToChat(sound)}
                              title="Insérer dans le tchat"
                            >
                              {isMusic ? <Music size={14} /> : isVoice ? <Mic size={14} /> : <Volume2 size={14} />}
                            </button>
                          )}
                          <button
                            type="button"
                            className="sound-card-btn is-danger"
                            onClick={() => handleDelete(sound.id)}
                            title="Supprimer définitivement ce fichier"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
