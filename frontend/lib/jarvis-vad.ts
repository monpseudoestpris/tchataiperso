"use client";

export interface JarvisVadCallbacks {
  onSpeechStart?: () => void;
  onSpeechEnd?: (audioBlob: Blob, filename: string) => void;
  onVADMisfire?: () => void;
  onBargeIn?: () => void;
  onLevel?: (level: number, speechProb: number) => void;
  onError?: (message: string) => void;
}

export interface JarvisVadHandle {
  engine: "silero" | "rms-fallback";
  pause: () => void;
  resume: () => void;
  setBargeInMode: (active: boolean) => void;
  flushNow: () => void;
  destroy: () => void;
}

function computeFrameRms(frame: Float32Array): number {
  if (frame.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < frame.length; i += 1) {
    sumSq += frame[i] * frame[i];
  }
  return Math.sqrt(sumSq / frame.length);
}

function normalizeSpeechGain(samples: Float32Array): Float32Array {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const abs = Math.abs(samples[i]);
    if (abs > peak) peak = abs;
  }
  // Ne pas amplifier un bruit de fond infime ; remonter proprement une voix un peu distante
  if (peak < 0.025 || peak >= 0.55) return samples;
  const gain = Math.min(3.2, 0.72 / peak);
  const boosted = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    boosted[i] = Math.max(-0.98, Math.min(0.98, samples[i] * gain));
  }
  return boosted;
}

const FALLBACK_MIME_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/mp4",
];

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  for (const mime of FALLBACK_MIME_TYPES) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "";
}

function extForMime(mime: string): string {
  const low = mime.toLowerCase();
  if (low.includes("ogg")) return "ogg";
  if (low.includes("mp4") || low.includes("m4a")) return "m4a";
  if (low.includes("wav")) return "wav";
  return "webm";
}

// ~256 ms (8 trames Silero de 512 échantillons à 16 kHz) de voix franche pour confirmer un barge-in sans faux positif d'écho
const BARGE_IN_CONFIRM_FRAMES = 8;
const BARGE_IN_PROB_THRESHOLD = 0.55;
const BARGE_IN_RMS_THRESHOLD = 0.024;

/**
 * Démarre la détection automatique de voix côté navigateur :
 * 1. Priorité à `@ricky0123/vad-web` (Silero VAD ONNX/WASM auto-hébergé dans `/vad/`, zéro CDN).
 * 2. Repli automatique sur `MediaRecorder` + analyse RMS Web Audio si WASM/AudioWorklet est bloqué.
 * Supporte en V2 le mode `bargeInMode` : maintient le micro ouvert avec annulation d'écho pendant que
 * Jarvis parle et déclenche `onBargeIn` après ~250 ms de voix humaine confirmée tout en conservant le début de phrase.
 */
export async function createJarvisVad(callbacks: JarvisVadCallbacks): Promise<JarvisVadHandle> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw new Error("L'accès au microphone nécessite HTTPS ou localhost.");
  }

  const rawStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  // Tentative Silero VAD ONNX local (/vad/*)
  try {
    const vadModule = await import("@ricky0123/vad-web");
    const AudioContextCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    const sharedAudioCtx = AudioContextCtor ? new AudioContextCtor() : undefined;
    if (sharedAudioCtx && sharedAudioCtx.state === "suspended") {
      await sharedAudioCtx.resume().catch(() => {});
    }

    let paused = false;
    let destroyed = false;
    let bargeInMode = false;
    let bargeInStreak = 0;
    let activeFrames: Float32Array[] = [];
    let collectingSpeech = false;

    const micVad = await vadModule.MicVAD.new({
      audioContext: sharedAudioCtx,
      baseAssetPath: "/vad/",
      onnxWASMBasePath: "/vad/",
      model: "v5",
      positiveSpeechThreshold: 0.32,
      negativeSpeechThreshold: 0.24,
      redemptionMs: 880,
      preSpeechPadMs: 520,
      minSpeechMs: 200,
      startOnLoad: true,
      getStream: async () => rawStream,
      pauseStream: async (s: MediaStream) => {
        s.getAudioTracks().forEach((t) => {
          t.enabled = false;
        });
      },
      resumeStream: async (s: MediaStream) => {
        if (sharedAudioCtx && sharedAudioCtx.state === "suspended") {
          await sharedAudioCtx.resume().catch(() => {});
        }
        s.getAudioTracks().forEach((t) => {
          t.enabled = true;
        });
        return s;
      },
      ortConfig: (ort) => {
        ort.env.logLevel = "error";
        if (ort.env?.wasm) {
          ort.env.wasm.numThreads = 1;
        }
      },
      onFrameProcessed: (probs, frame) => {
        if (paused || destroyed) return;
        const rms = computeFrameRms(frame);
        const visualLevel = Math.min(1, rms * 8.5);
        callbacks.onLevel?.(visualLevel, probs.isSpeech);

        if (bargeInMode) {
          if (probs.isSpeech >= BARGE_IN_PROB_THRESHOLD && rms >= BARGE_IN_RMS_THRESHOLD) {
            bargeInStreak += 1;
            activeFrames.push(new Float32Array(frame));
            if (activeFrames.length > 32) {
              activeFrames.shift();
            }
            if (bargeInStreak >= BARGE_IN_CONFIRM_FRAMES) {
              bargeInMode = false;
              bargeInStreak = 0;
              collectingSpeech = true;
              callbacks.onBargeIn?.();
              callbacks.onSpeechStart?.();
            }
          } else {
            bargeInStreak = Math.max(0, bargeInStreak - 1);
            if (bargeInStreak === 0) {
              activeFrames = [];
            }
          }
          return;
        }

        if (collectingSpeech) {
          activeFrames.push(new Float32Array(frame));
        }
      },
      onSpeechStart: () => {
        if (paused || destroyed) return;
        if (bargeInMode) {
          // Attendre la confirmation anti-écho (~250 ms) dans onFrameProcessed avant d'interrompre Jarvis
          return;
        }
        collectingSpeech = true;
        activeFrames = [];
        callbacks.onSpeechStart?.();
      },
      onVADMisfire: () => {
        if (paused || destroyed) return;
        bargeInStreak = 0;
        collectingSpeech = false;
        activeFrames = [];
        if (!bargeInMode) {
          callbacks.onVADMisfire?.();
        }
      },
      onSpeechEnd: (audio: Float32Array) => {
        if (paused || destroyed) return;
        if (bargeInMode) {
          // Bruit court non confirmé pendant la parole de Jarvis : ignorer l'écho
          bargeInStreak = 0;
          activeFrames = [];
          return;
        }
        collectingSpeech = false;
        activeFrames = [];
        if (audio.length < 1600) {
          callbacks.onVADMisfire?.();
          return;
        }
        // IMPORTANT : normalisation douce + format=1, bitDepth=16 (WAV PCM 16 bits standard) pour Voxtral
        const normalized = normalizeSpeechGain(audio);
        const wavBuffer = vadModule.utils.encodeWAV(normalized, 1, 16000, 1, 16);
        const wavBlob = new Blob([wavBuffer], { type: "audio/wav" });
        callbacks.onSpeechEnd?.(wavBlob, "jarvis.wav");
      },
    });

    return {
      engine: "silero",
      pause: () => {
        if (destroyed || paused) return;
        paused = true;
        bargeInMode = false;
        bargeInStreak = 0;
        collectingSpeech = false;
        activeFrames = [];
        callbacks.onLevel?.(0, 0);
        void micVad.pause().catch(() => {});
      },
      resume: () => {
        if (destroyed) return;
        bargeInMode = false;
        bargeInStreak = 0;
        if (!paused) return;
        paused = false;
        if (sharedAudioCtx && sharedAudioCtx.state === "suspended") {
          void sharedAudioCtx.resume().catch(() => {});
        }
        void micVad.start().catch((err: unknown) => {
          callbacks.onError?.(
            err instanceof Error ? err.message : "Impossible de réactiver le microphone.",
          );
        });
      },
      setBargeInMode: (active: boolean) => {
        if (destroyed) return;
        bargeInMode = active;
        bargeInStreak = 0;
        if (active && paused) {
          paused = false;
          if (sharedAudioCtx && sharedAudioCtx.state === "suspended") {
            void sharedAudioCtx.resume().catch(() => {});
          }
          void micVad.start().catch(() => {});
        }
      },
      flushNow: () => {
        if (destroyed || paused || !collectingSpeech || activeFrames.length === 0) return;
        const totalSamples = activeFrames.reduce((acc, f) => acc + f.length, 0);
        const merged = new Float32Array(totalSamples);
        let offset = 0;
        for (const chunk of activeFrames) {
          merged.set(chunk, offset);
          offset += chunk.length;
        }
        collectingSpeech = false;
        activeFrames = [];
        if (merged.length >= 1600) {
          const normalized = normalizeSpeechGain(merged);
          const wavBuffer = vadModule.utils.encodeWAV(normalized, 1, 16000, 1, 16);
          const wavBlob = new Blob([wavBuffer], { type: "audio/wav" });
          callbacks.onSpeechEnd?.(wavBlob, "jarvis.wav");
        }
      },
      destroy: () => {
        if (destroyed) return;
        destroyed = true;
        bargeInMode = false;
        collectingSpeech = false;
        activeFrames = [];
        void micVad.destroy().catch(() => {});
        if (sharedAudioCtx) {
          void sharedAudioCtx.close().catch(() => {});
        }
        rawStream.getTracks().forEach((t) => t.stop());
      },
    };
  } catch {
    return createRmsFallbackVad(rawStream, callbacks);
  }
}

function createRmsFallbackVad(
  stream: MediaStream,
  callbacks: JarvisVadCallbacks,
): JarvisVadHandle {
  let paused = false;
  let destroyed = false;
  let bargeInMode = false;
  let bargeInSinceMs: number | null = null;
  let recorder: MediaRecorder | null = null;
  let chunks: Blob[] = [];
  let hasSpoken = false;
  let silenceSince: number | null = null;
  let rafId: number | null = null;

  const AudioContextCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  const ctx = AudioContextCtor ? new AudioContextCtor() : null;
  const analyser = ctx ? ctx.createAnalyser() : null;
  if (ctx && analyser) {
    analyser.fftSize = 512;
    const src = ctx.createMediaStreamSource(stream);
    src.connect(analyser);
  }
  const timeDomain = analyser ? new Uint8Array(analyser.fftSize) : null;
  const mimeType = pickSupportedMimeType();

  function startSegmentRecorder() {
    if (destroyed || paused) return;
    chunks = [];
    hasSpoken = false;
    silenceSince = null;
    recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onstop = () => {
      if (destroyed || paused) return;
      const recMime = recorder?.mimeType || mimeType || "audio/webm";
      const blob = new Blob(chunks, { type: recMime });
      chunks = [];
      if (!bargeInMode && hasSpoken && blob.size >= 400) {
        callbacks.onSpeechEnd?.(blob, `jarvis.${extForMime(recMime)}`);
      }
    };
    recorder.start(200);
  }

  function loop() {
    if (destroyed) return;
    if (!paused && analyser && timeDomain && recorder?.state === "recording") {
      analyser.getByteTimeDomainData(timeDomain);
      let sumSq = 0;
      for (let i = 0; i < timeDomain.length; i += 1) {
        const norm = (timeDomain[i] - 128) / 128;
        sumSq += norm * norm;
      }
      const rms = Math.sqrt(sumSq / timeDomain.length);
      callbacks.onLevel?.(Math.min(1, rms * 9), rms >= 0.022 ? 0.85 : 0.1);
      const nowMs = Date.now();

      if (bargeInMode) {
        if (rms >= 0.036) {
          if (bargeInSinceMs === null) {
            bargeInSinceMs = nowMs;
          } else if (nowMs - bargeInSinceMs >= 260) {
            bargeInMode = false;
            bargeInSinceMs = null;
            hasSpoken = true;
            callbacks.onBargeIn?.();
            callbacks.onSpeechStart?.();
          }
        } else {
          bargeInSinceMs = null;
        }
      } else if (rms >= 0.022) {
        if (!hasSpoken) {
          hasSpoken = true;
          callbacks.onSpeechStart?.();
        }
        silenceSince = null;
      } else if (hasSpoken && rms < 0.014) {
        if (silenceSince === null) {
          silenceSince = nowMs;
        } else if (nowMs - silenceSince >= 950) {
          hasSpoken = false;
          silenceSince = null;
          recorder.stop();
        }
      }
    }
    rafId = requestAnimationFrame(loop);
  }

  startSegmentRecorder();
  rafId = requestAnimationFrame(loop);

  return {
    engine: "rms-fallback",
    pause: () => {
      if (destroyed || paused) return;
      paused = true;
      bargeInMode = false;
      bargeInSinceMs = null;
      callbacks.onLevel?.(0, 0);
      stream.getAudioTracks().forEach((t) => {
        t.enabled = false;
      });
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // Ignorer
        }
      }
    },
    resume: () => {
      if (destroyed) return;
      bargeInMode = false;
      bargeInSinceMs = null;
      if (!paused) return;
      paused = false;
      stream.getAudioTracks().forEach((t) => {
        t.enabled = true;
      });
      startSegmentRecorder();
    },
    setBargeInMode: (active: boolean) => {
      if (destroyed) return;
      bargeInMode = active;
      bargeInSinceMs = null;
      if (active && paused) {
        paused = false;
        stream.getAudioTracks().forEach((t) => {
          t.enabled = true;
        });
        startSegmentRecorder();
      }
    },
    flushNow: () => {
      if (destroyed || paused || !recorder || recorder.state === "inactive") return;
      hasSpoken = true;
      recorder.stop();
    },
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // Ignorer
        }
      }
      if (ctx) void ctx.close().catch(() => {});
      stream.getTracks().forEach((t) => t.stop());
    },
  };
}
