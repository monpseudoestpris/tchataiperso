"use client";

/**
 * Enregistreur & importeur Audio du Deuxième Cerveau :
 * - Temps réel : transcription en direct (Web Speech API si disponible) + enregistrement audio simultané (`MediaRecorder`).
 * - Enregistré : réécoute immédiate (`<audio controls>`), affinage STT serveur (Mistral Voxtral / Gemini Audio),
 *   et import direct de fichiers audio (`.mp3`, `.wav`, `.m4a`, `.ogg`, `.webm`, `.flac`).
 */

import { FileAudio, Loader2, Mic, Pause, Play, Sparkles, Square, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { transcribeVoiceBlob } from "@/lib/brain-api";
import styles from "./brain-studio.module.css";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export interface BrainAudioRecorderProps {
  disabled?: boolean;
  onLiveTranscriptAppend: (finalChunk: string) => void;
  onReplaceOrAppendTranscript: (transcript: string, mode: "append" | "replace") => void;
  onRecordedFileChange: (file: File | null) => void;
  onUploadRecordedAudioFile: (file: File) => Promise<void>;
  onError: (msg: string | null) => void;
}

export function BrainAudioRecorder({
  disabled = false,
  onLiveTranscriptAppend,
  onReplaceOrAppendTranscript,
  onRecordedFileChange,
  onUploadRecordedAudioFile,
  onError,
}: BrainAudioRecorderProps) {
  const [status, setStatus] = useState<"idle" | "recording" | "paused">("idle");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [levelPct, setLevelPct] = useState(0);
  const [interimText, setInterimText] = useState("");
  const [liveSupported] = useState(() => getSpeechRecognitionCtor() !== null);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null);
  const [refining, setRefining] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const statusRef = useRef<"idle" | "recording" | "paused">("idle");
  const audioFileInputRef = useRef<HTMLInputElement | null>(null);

  const cleanupMedia = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // noop
      }
      recognitionRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setLevelPct(0);
    setInterimText("");
  }, []);

  useEffect(() => {
    return () => {
      cleanupMedia();
      if (recordedUrl) URL.revokeObjectURL(recordedUrl);
    };
  }, [cleanupMedia, recordedUrl]);

  const startRecording = async () => {
    if (disabled || status !== "idle") return;
    onError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const preferredMime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "";
      const rec = preferredMime ? new MediaRecorder(stream, { mimeType: preferredMime }) : new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        const mimeType = rec.mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: mimeType });
        setRecordedBlob(blob);
        setRecordedUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return URL.createObjectURL(blob);
        });
        const ext = mimeType.includes("mp4") ? "m4a" : mimeType.includes("ogg") ? "ogg" : "webm";
        const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
        const file = new File([blob], `memo-audio-${stamp}.${ext}`, { type: mimeType });
        onRecordedFileChange(file);
        cleanupMedia();
        // Si la reconnaissance temps réel navigateur n'est pas dispo, on transcrit automatiquement via Voxtral/Gemini
        if (!liveSupported && blob.size > 0) {
          setRefining(true);
          void transcribeVoiceBlob(blob)
            .then((txt) => {
              if (txt) onReplaceOrAppendTranscript(txt, "append");
            })
            .catch((err) => onError(err instanceof Error ? err.message : "Transcription audio indisponible."))
            .finally(() => setRefining(false));
        }
      };

      recorderRef.current = rec;
      rec.start(400);
      statusRef.current = "recording";
      setStatus("recording");
      setElapsedSec(0);

      // Chronomètre 1s
      timerRef.current = window.setInterval(() => {
        if (statusRef.current === "recording") {
          setElapsedSec((prev) => prev + 1);
        }
      }, 1000);

      // Niveau audio sobre via Web Audio API
      try {
        const ctx = new AudioContext();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          if (statusRef.current === "idle") return;
          if (statusRef.current === "recording") {
            analyser.getByteFrequencyData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i += 1) sum += data[i];
            const avg = sum / Math.max(1, data.length);
            setLevelPct(Math.min(100, Math.round((avg / 96) * 100)));
          } else {
            setLevelPct(0);
          }
          rafRef.current = window.requestAnimationFrame(tick);
        };
        rafRef.current = window.requestAnimationFrame(tick);
      } catch {
        // AudioContext optionnel
      }

      // Transcription temps réel (Web Speech API)
      const Ctor = getSpeechRecognitionCtor();
      if (Ctor) {
        const recog = new Ctor();
        recog.continuous = true;
        recog.interimResults = true;
        recog.lang = "fr-FR";
        recog.onresult = (ev) => {
          let interim = "";
          let finalized = "";
          for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
            const res = ev.results[i];
            const seg = (res[0]?.transcript ?? "").trim();
            if (!seg) continue;
            if (res.isFinal) finalized += `${seg} `;
            else interim += `${seg} `;
          }
          setInterimText(interim.trim());
          if (finalized.trim()) {
            onLiveTranscriptAppend(finalized.trim());
          }
        };
        recog.onerror = () => {
          // Ne jamais bloquer MediaRecorder si Web Speech API échoue
        };
        recog.onend = () => {
          if (statusRef.current === "recording") {
            try {
              recog.start();
            } catch {
              // noop
            }
          }
        };
        recognitionRef.current = recog;
        try {
          recog.start();
        } catch {
          // noop
        }
      }
    } catch {
      onError("Accès au microphone refusé ou indisponible.");
      cleanupMedia();
      statusRef.current = "idle";
      setStatus("idle");
    }
  };

  const togglePause = () => {
    const rec = recorderRef.current;
    if (!rec) return;
    if (status === "recording" && rec.state === "recording") {
      rec.pause();
      statusRef.current = "paused";
      setStatus("paused");
      try {
        recognitionRef.current?.stop();
      } catch {
        // noop
      }
    } else if (status === "paused" && rec.state === "paused") {
      rec.resume();
      statusRef.current = "recording";
      setStatus("recording");
      try {
        recognitionRef.current?.start();
      } catch {
        // noop
      }
    }
  };

  const stopRecording = () => {
    statusRef.current = "idle";
    setStatus("idle");
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    } else {
      cleanupMedia();
    }
  };

  const handleRefineWithServerStt = async () => {
    if (!recordedBlob || refining || disabled) return;
    setRefining(true);
    onError(null);
    try {
      const transcript = await transcribeVoiceBlob(recordedBlob);
      if (transcript) {
        onReplaceOrAppendTranscript(transcript, "replace");
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : "Transcription haute fidélité indisponible.");
    } finally {
      setRefining(false);
    }
  };

  const handleDiscardRecording = () => {
    if (recordedUrl) URL.revokeObjectURL(recordedUrl);
    setRecordedBlob(null);
    setRecordedUrl(null);
    setElapsedSec(0);
    onRecordedFileChange(null);
  };

  return (
    <div className={styles.audioPanel}>
      <div className={styles.audioToolbarRow}>
        <input
          ref={audioFileInputRef}
          type="file"
          accept=".mp3,.wav,.m4a,.ogg,.webm,.flac,audio/*"
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onUploadRecordedAudioFile(f);
            e.target.value = "";
          }}
        />

        {status === "idle" ? (
          <>
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
              onClick={() => void startRecording()}
              disabled={disabled || refining}
              title="Enregistrer au microphone avec transcription en direct"
            >
              <Mic size={14} aria-hidden="true" />
              <span>Audio temps réel</span>
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => audioFileInputRef.current?.click()}
              disabled={disabled || refining}
              title="Importer un fichier audio enregistré (MP3, WAV, M4A, OGG, WebM, FLAC)"
            >
              <FileAudio size={14} aria-hidden="true" />
              <span>Importer audio</span>
            </button>
          </>
        ) : (
          <>
            <span className={styles.audioLiveDot} aria-hidden="true" />
            <span className={styles.audioTimer}>{formatDuration(elapsedSec)}</span>
            <div className={styles.audioLevelTrack} aria-hidden="true">
              <div className={styles.audioLevelFill} style={{ width: `${Math.max(8, levelPct)}%` }} />
            </div>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={togglePause}
              title={status === "paused" ? "Reprendre l'enregistrement" : "Mettre en pause"}
            >
              {status === "paused" ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
              <span>{status === "paused" ? "Reprendre" : "Pause"}</span>
            </button>
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
              onClick={stopRecording}
            >
              <Square size={12} aria-hidden="true" />
              <span>Arrêter</span>
            </button>
          </>
        )}
      </div>

      {status !== "idle" && (
        <p className={styles.audioInterimLine}>
          {interimText
            ? `En direct : ${interimText}`
            : liveSupported
              ? "Écoute temps réel active — parlez naturellement, le texte s'affiche au fil de l'eau."
              : "Enregistrement en cours — transcription automatique à l'arrêt via Voxtral / Gemini Audio."}
        </p>
      )}

      {recordedUrl && status === "idle" && (
        <div className={styles.audioPreviewRow}>
          <audio controls preload="metadata" src={recordedUrl} className={styles.audioPlayerCompact} />
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
            <button
              type="button"
              className={styles.ghostIconBtn}
              onClick={() => void handleRefineWithServerStt()}
              disabled={refining || disabled}
              title="Transcrire l'enregistrement complet avec Mistral Voxtral / Gemini Audio"
            >
              {refining ? <Loader2 size={12} aria-hidden="true" /> : <Sparkles size={12} aria-hidden="true" />}
              <span>{refining ? "Transcription…" : "Affiner Voxtral"}</span>
            </button>
            <button
              type="button"
              className={styles.ghostIconBtn}
              onClick={handleDiscardRecording}
              disabled={refining || disabled}
              aria-label="Supprimer la prise audio"
              title="Supprimer la prise audio"
            >
              <Trash2 size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
