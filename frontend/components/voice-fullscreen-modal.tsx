"use client";

import {
  AudioLines,
  BookOpen,
  Brain,
  Cpu,
  Download,
  LoaderCircle,
  Lock,
  MessageSquareText,
  Mic,
  MicOff,
  Pause,
  Play,
  Radio,
  Rocket,
  Sparkles,
  Square,
  SunMoon,
  X,
  Zap,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  errorMessage,
  type Conversation,
  type Message,
  type VisualDocSummary,
} from "@/lib/api";
import type { ChatToolAction } from "@/lib/chat-studio-dispatcher";
import {
  ackJarvisReminder,
  ackJarvisTask,
  buildLanHttpsUrl,
  DEFAULT_JARVIS_PERSONA_ID,
  FALLBACK_JARVIS_PERSONAS,
  fetchJarvisState,
  JarvisSpeechQueue,
  streamJarvisTurn,
  type JarvisBackgroundTaskItem,
  type JarvisConfigPayload,
  type JarvisModelMode,
  type JarvisPhase,
  type JarvisRouteTelemetry,
  type JarvisTtsProvider,
  type JarvisUserState,
} from "@/lib/jarvis-stream";
import { createJarvisVad, type JarvisVadHandle } from "@/lib/jarvis-vad";
import { synthesizeSpeech, type ToneOption, type VoiceOption } from "@/lib/voice-api";
import { VOICE_SPEED_OPTIONS, formatSpeedLabel } from "@/components/voice-settings-menu";
import { JarvisHudCore } from "@/components/jarvis-hud-core";
import { JarvisHudDrawer, type JarvisDrawerTab } from "@/components/jarvis-hud-drawer";
import { JarvisPersonaMenu } from "@/components/jarvis-persona-menu";
import styles from "./voice-fullscreen-modal.module.css";

export interface VoiceFullscreenModalProps {
  isOpen: boolean;
  onClose: () => void;
  conversationId: string | null;
  conversationTitle: string;
  conversationModel: string;
  messages: Message[];
  streamingMessageId: string | null;
  working: boolean;
  activeVisualDocs: VisualDocSummary[];
  onEnsureConversation: () => Promise<string>;
  onConversationSynced: (updated: Conversation) => void;
  onUserMessageCreated?: (msg: Message) => void;
  onOpenFinanceLink?: (symbol?: string, tab?: "screener" | null) => void;
  onTriggerToolAction?: (action: ChatToolAction) => void;
  onAttachVisualDoc: (doc: VisualDocSummary) => Promise<void>;
  onDetachVisualDoc: (docId: string) => Promise<void>;
  onSendText: (text: string) => Promise<void>;
  onStopStream: () => void;
  // TTS / STT & Jarvis config
  jarvisConfig?: JarvisConfigPayload;
  ttsEnabled: boolean;
  sttEnabled: boolean;
  sttProvider?: string | null;
  voices: VoiceOption[];
  tones?: ToneOption[];
  selectedVoice: string;
  selectedTone: string;
  playbackSpeed: number;
  autoReadEnabled: boolean;
  speakingMessageId: string | null;
  isSpeechPaused: boolean;
  loadingTtsMessageId: string | null;
  speechEndTick: number;
  onSelectVoice: (voiceId: string) => void;
  onSelectTone: (tone: string) => void;
  onSelectSpeed: (speed: number) => void;
  onToggleAutoRead: () => void;
  onTogglePauseSpeech: () => void;
  onStopSpeech: () => void;
  onSpeakMessage: (msg: Message) => void;
}

export function VoiceFullscreenModal(props: VoiceFullscreenModalProps) {
  if (!props.isOpen) return null;
  return <JarvisHudSession {...props} />;
}

function readStoredPref(key: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  try {
    return window.localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function writeStoredPref(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignorer si mode privé strict
  }
}

function playHudChime(): void {
  if (typeof window === "undefined") return;
  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    const nowSec = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(660, nowSec);
    osc.frequency.exponentialRampToValueAtTime(990, nowSec + 0.14);
    gain.gain.setValueAtTime(0.001, nowSec);
    gain.gain.exponentialRampToValueAtTime(0.08, nowSec + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, nowSec + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(nowSec);
    osc.stop(nowSec + 0.3);
    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 450);
  } catch {
    // Ignorer si AudioContext indisponible
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function JarvisHudSession({
  onClose,
  conversationId,
  conversationTitle,
  conversationModel,
  messages,
  activeVisualDocs,
  onEnsureConversation,
  onConversationSynced,
  onUserMessageCreated,
  onOpenFinanceLink,
  onTriggerToolAction,
  onAttachVisualDoc,
  onDetachVisualDoc,
  jarvisConfig,
  ttsEnabled,
  sttEnabled,
  voices,
  selectedVoice,
  selectedTone,
  playbackSpeed,
  onSelectVoice,
  onSelectSpeed,
  onStopSpeech,
  onSpeakMessage,
}: VoiceFullscreenModalProps) {
  const elevenlabsAvailable = Boolean(jarvisConfig?.tts_providers?.elevenlabs);
  const googleTtsAvailable = Boolean(ttsEnabled || jarvisConfig?.tts_providers?.google);

  const [hudTheme, setHudTheme] = useState<"stark" | "clair">(() =>
    readStoredPref("clair_jarvis_hud_theme", "stark") === "clair" ? "clair" : "stark",
  );
  const [modelMode, setModelMode] = useState<JarvisModelMode>(() =>
    readStoredPref("clair_jarvis_model_mode", "realtime") === "conversation"
      ? "conversation"
      : "realtime",
  );
  const [bargeInAuto, setBargeInAuto] = useState<boolean>(
    () => readStoredPref("clair_jarvis_barge_in", "true") !== "false",
  );
  // Par défaut strictement Google TTS sur Vertex AI (zéro consommation ElevenLabs non sollicitée)
  const [ttsProvider, setTtsProvider] = useState<JarvisTtsProvider>("google");
  const [elevenVoiceId, setElevenVoiceId] = useState<string>(() =>
    readStoredPref(
      "clair_jarvis_eleven_voice",
      jarvisConfig?.default_elevenlabs_voice || "onwK4e9ZLuTAKqWW03F9",
    ),
  );
  const personaCatalog =
    jarvisConfig?.personas && jarvisConfig.personas.length > 0
      ? jarvisConfig.personas
      : FALLBACK_JARVIS_PERSONAS;
  const [jarvisPersona, setJarvisPersona] = useState<string>(() =>
    readStoredPref(
      "clair_jarvis_persona",
      jarvisConfig?.default_persona || DEFAULT_JARVIS_PERSONA_ID,
    ),
  );
  const initialPersonaObj =
    personaCatalog.find((p) => p.id === jarvisPersona) ?? personaCatalog[0];
  const [jarvisGoogleVoice, setJarvisGoogleVoice] = useState<string>(() => {
    const manualLock = readStoredPref("clair_jarvis_voice_manual_lock", "false") === "true";
    if (manualLock) {
      return readStoredPref(
        "clair_jarvis_google_voice",
        initialPersonaObj?.default_google_voice || jarvisConfig?.default_google_voice || selectedVoice || "Gacrux",
      );
    }
    return (
      initialPersonaObj?.default_google_voice ||
      jarvisConfig?.default_google_voice ||
      selectedVoice ||
      "Gacrux"
    );
  });

  const [muted, setMuted] = useState(false);
  const [vadReady, setVadReady] = useState(false);
  const [vadEngine, setVadEngine] = useState<"silero" | "rms-fallback">("silero");
  const [userSpeakingNow, setUserSpeakingNow] = useState(false);
  const [micLevel, setMicLevel] = useState(0);

  const [phase, setPhase] = useState<JarvisPhase>("idle");
  const [statusNote, setStatusNote] = useState(() =>
    sttEnabled
      ? "Initialisation du capteur vocal…"
      : "Reconnaissance vocale non configurée — utilise le clavier du panneau",
  );
  const [lastUserTranscript, setLastUserTranscript] = useState("");
  const [liveSpokenText, setLiveSpokenText] = useState("");
  const [activeSpokenSegment, setActiveSpokenSegment] = useState("");
  const [hudMarkdown, setHudMarkdown] = useState("");
  const [speechPaused, setSpeechPaused] = useState(false);
  const [localError, setLocalError] = useState("");
  const [jarvisState, setJarvisState] = useState<JarvisUserState | null>(null);
  const [routeTelemetry, setRouteTelemetry] = useState<JarvisRouteTelemetry>(() => ({
    stt: jarvisConfig?.default_routes?.stt || "Voxtral (Mistral / OpenRouter)",
    llm:
      jarvisConfig?.default_routes?.llm ||
      `Vertex AI · ${jarvisConfig?.realtime_model || "google/gemini-3.8-flash"}`,
    tts: `Vertex AI · Google TTS (${jarvisGoogleVoice})`,
  }));

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<JarvisDrawerTab>("transcript");
  const [lightbox, setLightbox] = useState<{ src: string; title: string } | null>(null);

  const mountedRef = useRef(true);
  const mutedRef = useRef(muted);
  const bargeInAutoRef = useRef(bargeInAuto);
  const userSpeakingRef = useRef(userSpeakingNow);
  const phaseRef = useRef(phase);
  const vadRef = useRef<JarvisVadHandle | null>(null);
  const speechQueueRef = useRef<JarvisSpeechQueue | null>(null);
  const turnAbortRef = useRef<AbortController | null>(null);
  const turnRunningRef = useRef(false);
  const notifyingBgRef = useRef(false);

  const conversationIdRef = useRef(conversationId);
  const modelModeRef = useRef(modelMode);
  const ttsProviderRef = useRef(ttsProvider);
  const elevenVoiceRef = useRef(elevenVoiceId);
  const googleVoiceRef = useRef(jarvisGoogleVoice);
  const personaRef = useRef(jarvisPersona);
  const toneRef = useRef(selectedTone);
  const parentCallbacksRef = useRef({
    onClose,
    onEnsureConversation,
    onConversationSynced,
    onUserMessageCreated,
    onOpenFinanceLink,
    onTriggerToolAction,
    onStopSpeech,
  });

  useEffect(() => {
    mutedRef.current = muted;
    bargeInAutoRef.current = bargeInAuto;
    userSpeakingRef.current = userSpeakingNow;
    phaseRef.current = phase;
    conversationIdRef.current = conversationId;
    modelModeRef.current = modelMode;
    ttsProviderRef.current = ttsProvider;
    elevenVoiceRef.current = elevenVoiceId;
    googleVoiceRef.current = jarvisGoogleVoice;
    personaRef.current = jarvisPersona;
    toneRef.current = selectedTone;
    parentCallbacksRef.current = {
      onClose,
      onEnsureConversation,
      onConversationSynced,
      onUserMessageCreated,
      onOpenFinanceLink,
      onTriggerToolAction,
      onStopSpeech,
    };
  });

  useEffect(() => {
    parentCallbacksRef.current.onStopSpeech();
  }, []);

  const resumeListeningIfIdle = useCallback(() => {
    if (!mountedRef.current) return;
    if (mutedRef.current || turnRunningRef.current || speechQueueRef.current?.isSpeaking()) {
      return;
    }
    vadRef.current?.setBargeInMode(false);
    vadRef.current?.resume();
    setPhase("listening");
    setStatusNote("En écoute continue — parle librement");
  }, []);

  useEffect(() => {
    const queue = new JarvisSpeechQueue({
      onStateChange: ({ speaking, paused, activeSegmentText }) => {
        if (!mountedRef.current) return;
        setSpeechPaused(paused);
        if (activeSegmentText) {
          setActiveSpokenSegment(activeSegmentText);
        }
        if (speaking) {
          setPhase("speaking");
          setStatusNote(
            paused
              ? "Voix en pause"
              : bargeInAutoRef.current && !mutedRef.current
                ? "Jarvis te répond — parle pour l'interrompre"
                : "Jarvis te répond…",
          );
          if (bargeInAutoRef.current && !mutedRef.current) {
            vadRef.current?.setBargeInMode(true);
          } else {
            vadRef.current?.pause();
          }
        }
      },
      onDrained: () => {
        if (!mountedRef.current) return;
        turnRunningRef.current = false;
        vadRef.current?.setBargeInMode(false);
        setActiveSpokenSegment("");
        if (mutedRef.current) {
          setPhase("idle");
          setStatusNote("Microphone en pause");
        } else {
          vadRef.current?.resume();
          setPhase("listening");
          setStatusNote("À ton écoute — parle librement");
        }
      },
      onError: (msg) => {
        if (mountedRef.current) setLocalError(msg);
      },
    });
    speechQueueRef.current = queue;
    return () => {
      queue.stopImmediate();
      speechQueueRef.current = null;
    };
  }, []);

  useEffect(() => {
    speechQueueRef.current?.setPlaybackRate(playbackSpeed);
  }, [playbackSpeed]);

  const speakShortSystemNotice = useCallback(
    async (spokenNotice: string) => {
      if (!googleTtsAvailable) return;
      try {
        const blob = await synthesizeSpeech(
          spokenNotice,
          googleVoiceRef.current || "Orus",
          toneRef.current,
        );
        if (!mountedRef.current || turnRunningRef.current || userSpeakingRef.current) return;
        const b64 = await blobToBase64(blob);
        speechQueueRef.current?.resetForNewTurn();
        speechQueueRef.current?.enqueue(0, spokenNotice, b64, blob.type || "audio/wav");
        speechQueueRef.current?.markStreamComplete();
      } catch {
        // Notification visuelle déjà affichée dans le HUD si le TTS échoue
      }
    },
    [googleTtsAvailable],
  );

  const refreshJarvisState = useCallback(async () => {
    try {
      const st = await fetchJarvisState();
      if (!mountedRef.current) return;
      setJarvisState(st);

      const canAnnounceNow =
        !notifyingBgRef.current &&
        !turnRunningRef.current &&
        !userSpeakingRef.current &&
        !speechQueueRef.current?.isSpeaking() &&
        (phaseRef.current === "listening" || phaseRef.current === "idle");

      if (!canAnnounceNow) return;

      const unnotifiedTask = st.tasks.find(
        (t) => (t.status === "completed" || t.status === "failed") && !t.notified,
      );
      if (unnotifiedTask) {
        notifyingBgRef.current = true;
        try {
          await ackJarvisTask(unnotifiedTask.id);
          if (!mountedRef.current) return;
          playHudChime();
          if (unnotifiedTask.result_markdown) {
            setHudMarkdown(unnotifiedTask.result_markdown);
            setDrawerTab("context");
            setDrawerOpen(true);
          }
          if (unnotifiedTask.spoken_summary) {
            setStatusNote(unnotifiedTask.spoken_summary);
            await speakShortSystemNotice(unnotifiedTask.spoken_summary);
          }
          const updated = await fetchJarvisState();
          if (mountedRef.current) setJarvisState(updated);
        } finally {
          notifyingBgRef.current = false;
        }
        return;
      }

      const unannouncedReminder = st.due_reminders.find((r) => !r.announced);
      if (unannouncedReminder) {
        notifyingBgRef.current = true;
        try {
          await ackJarvisReminder(unannouncedReminder.id);
          if (!mountedRef.current) return;
          playHudChime();
          const notice = `Rappel programmé : ${unannouncedReminder.title}.`;
          setStatusNote(notice);
          setDrawerTab("actions");
          setDrawerOpen(true);
          await speakShortSystemNotice(notice);
          const updated = await fetchJarvisState();
          if (mountedRef.current) setJarvisState(updated);
        } finally {
          notifyingBgRef.current = false;
        }
      }
    } catch {
      // Ne pas polluer l'écran HUD en cas d'indisponibilité réseau transitoire
    }
  }, [speakShortSystemNotice]);

  const refreshStateRef = useRef(refreshJarvisState);
  useEffect(() => {
    refreshStateRef.current = refreshJarvisState;
  });

  useEffect(() => {
    const initialTimer = setTimeout(() => {
      void refreshStateRef.current();
    }, 150);
    const interval = setInterval(() => {
      void refreshStateRef.current();
    }, 4000);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, []);

  const interruptJarvisNow = useCallback((rearmMic: boolean) => {
    if (turnAbortRef.current) {
      turnAbortRef.current.abort();
      turnAbortRef.current = null;
    }
    speechQueueRef.current?.stopImmediate();
    turnRunningRef.current = false;
    vadRef.current?.setBargeInMode(false);
    setUserSpeakingNow(false);
    setActiveSpokenSegment("");
    if (rearmMic && !mutedRef.current) {
      vadRef.current?.resume();
      setPhase("listening");
      setStatusNote("Parole coupée — je t'écoute");
    } else {
      vadRef.current?.pause();
      setPhase("idle");
      setStatusNote(mutedRef.current ? "Microphone en pause" : "Prêt");
    }
  }, []);

  const interruptForVocalBargeIn = useCallback(() => {
    // Coupe immédiatement le flux SSE et la voix SANS mettre le VAD en pause afin de capturer la phrase en cours !
    if (turnAbortRef.current) {
      turnAbortRef.current.abort();
      turnAbortRef.current = null;
    }
    speechQueueRef.current?.stopImmediate();
    turnRunningRef.current = false;
    setActiveSpokenSegment("");
    setUserSpeakingNow(true);
    setPhase("listening");
    setStatusNote("Interruption vocale — je t'écoute…");
  }, []);

  const executeTurn = useCallback(
    async (payload: { audioBlob?: Blob; filename?: string; text?: string }) => {
      if (!mountedRef.current) return;
      vadRef.current?.setBargeInMode(false);
      vadRef.current?.pause();
      setMicLevel(0);
      setUserSpeakingNow(false);

      if (turnAbortRef.current) {
        turnAbortRef.current.abort();
      }
      const controller = new AbortController();
      turnAbortRef.current = controller;
      turnRunningRef.current = true;
      speechQueueRef.current?.resetForNewTurn();

      setLocalError("");
      setLiveSpokenText("");
      setActiveSpokenSegment("");
      setPhase("thinking");
      setStatusNote(payload.audioBlob ? "Transcription & réflexion…" : "Jarvis réfléchit…");
      if (payload.text) {
        setLastUserTranscript(payload.text);
      }

      let hasQueuedAnyAudio = false;
      let clearedHudForTurn = false;
      const effectiveProvider: JarvisTtsProvider =
        ttsProviderRef.current === "elevenlabs" && elevenlabsAvailable ? "elevenlabs" : "google";
      const chosenVoice =
        effectiveProvider === "elevenlabs" ? elevenVoiceRef.current : googleVoiceRef.current;

      try {
        let targetConvId = conversationIdRef.current;
        if (!targetConvId) {
          targetConvId = await parentCallbacksRef.current.onEnsureConversation();
          conversationIdRef.current = targetConvId;
        }

        await streamJarvisTurn(
          {
            conversationId: targetConvId,
            audioBlob: payload.audioBlob,
            audioFilename: payload.filename,
            text: payload.text,
            language: "fr",
            modelMode: modelModeRef.current,
            ttsProvider: effectiveProvider,
            voice: chosenVoice,
            tone: toneRef.current,
            persona: personaRef.current,
            ttsEnabled: googleTtsAvailable || elevenlabsAvailable,
            signal: controller.signal,
          },
          (ev) => {
            if (!mountedRef.current || turnAbortRef.current !== controller) return;
            switch (ev.type) {
              case "status": {
                if (ev.data.phase === "tool_running") {
                  setPhase("tool_running");
                } else if (!speechQueueRef.current?.isSpeaking()) {
                  setPhase("thinking");
                }
                if (ev.data.message) setStatusNote(ev.data.message);
                break;
              }
              case "route_info": {
                setRouteTelemetry(ev.data);
                break;
              }
              case "user_transcript": {
                setLastUserTranscript(ev.data.text);
                parentCallbacksRef.current.onUserMessageCreated?.(ev.data.message);
                break;
              }
              case "spoken_delta": {
                setLiveSpokenText((prev) => prev + ev.data.text);
                break;
              }
              case "hud_delta": {
                if (!clearedHudForTurn) {
                  clearedHudForTurn = true;
                  setHudMarkdown(ev.data.text);
                } else {
                  setHudMarkdown((prev) => prev + ev.data.text);
                }
                setDrawerTab("context");
                setDrawerOpen(true);
                break;
              }
              case "tool_action": {
                const act = ev.data.action;
                if (act.auto_open !== false && act.studio !== "voice_fullscreen") {
                  parentCallbacksRef.current.onTriggerToolAction?.(act);
                }
                break;
              }
              case "audio_chunk": {
                hasQueuedAnyAudio = true;
                speechQueueRef.current?.enqueue(
                  ev.data.index,
                  ev.data.text,
                  ev.data.audio_b64,
                  ev.data.mime_type,
                );
                break;
              }
              case "tts_warning": {
                setLocalError(ev.data.message);
                break;
              }
              case "no_speech": {
                if (ev.data.stt_route) {
                  setRouteTelemetry((prev) => ({ ...prev, stt: ev.data.stt_route! }));
                }
                turnRunningRef.current = false;
                resumeListeningIfIdle();
                break;
              }
              case "done": {
                setLiveSpokenText("");
                parentCallbacksRef.current.onConversationSynced(ev.data.conversation);
                void refreshStateRef.current();
                break;
              }
              case "error": {
                setLocalError(ev.data.message);
                turnRunningRef.current = false;
                resumeListeningIfIdle();
                break;
              }
            }
          },
        );

        if (!mountedRef.current || turnAbortRef.current !== controller) return;
        speechQueueRef.current?.markStreamComplete();
        if (!hasQueuedAnyAudio && !speechQueueRef.current?.isSpeaking()) {
          turnRunningRef.current = false;
          resumeListeningIfIdle();
        }
      } catch (err) {
        if (!mountedRef.current) return;
        const isAborted = err instanceof DOMException && err.name === "AbortError";
        if (!isAborted) {
          setLocalError(errorMessage(err));
          turnRunningRef.current = false;
          resumeListeningIfIdle();
        }
      } finally {
        if (turnAbortRef.current === controller) {
          turnAbortRef.current = null;
        }
      }
    },
    [elevenlabsAvailable, googleTtsAvailable, resumeListeningIfIdle],
  );

  const connectVadAsync = useCallback(async () => {
    if (!sttEnabled) return;
    try {
      vadRef.current?.destroy();
      const handle = await createJarvisVad({
        onLevel: (lvl) => {
          if (mountedRef.current) setMicLevel(lvl);
        },
        onBargeIn: () => {
          if (!mountedRef.current || mutedRef.current || !bargeInAutoRef.current) return;
          interruptForVocalBargeIn();
        },
        onSpeechStart: () => {
          if (!mountedRef.current || mutedRef.current) return;
          setUserSpeakingNow(true);
          setPhase("listening");
          setStatusNote("Voix détectée — je t'écoute…");
        },
        onVADMisfire: () => {
          if (!mountedRef.current || mutedRef.current) return;
          setUserSpeakingNow(false);
          if (!turnRunningRef.current && !speechQueueRef.current?.isSpeaking()) {
            setStatusNote("En écoute continue — parle librement");
          }
        },
        onSpeechEnd: (blob, filename) => {
          if (!mountedRef.current || mutedRef.current || turnRunningRef.current) return;
          void executeTurn({ audioBlob: blob, filename });
        },
        onError: (msg) => {
          if (mountedRef.current) setLocalError(msg);
        },
      });
      if (!mountedRef.current) {
        handle.destroy();
        return;
      }
      vadRef.current = handle;
      setVadEngine(handle.engine);
      setVadReady(true);
      setLocalError("");
      if (mutedRef.current) {
        handle.pause();
        setPhase("idle");
        setStatusNote("Microphone en pause");
      } else {
        setPhase("listening");
        setStatusNote("En écoute continue — parle librement");
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setVadReady(false);
      setPhase("idle");
      if (
        err instanceof DOMException &&
        (err.name === "NotAllowedError" || err.name === "PermissionDeniedError")
      ) {
        setLocalError("Accès au micro refusé par le navigateur. Autorise le microphone puis réessaie.");
      } else {
        setLocalError(errorMessage(err));
      }
      setStatusNote("Microphone indisponible");
    }
  }, [executeTurn, interruptForVocalBargeIn, sttEnabled]);

  const connectVadRef = useRef(connectVadAsync);
  useEffect(() => {
    connectVadRef.current = connectVadAsync;
  });

  const retryBootVad = useCallback(() => {
    setLocalError("");
    setStatusNote("Initialisation du capteur vocal…");
    void connectVadRef.current();
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void connectVadRef.current();
    return () => {
      mountedRef.current = false;
      if (turnAbortRef.current) {
        turnAbortRef.current.abort();
        turnAbortRef.current = null;
      }
      vadRef.current?.destroy();
      vadRef.current = null;
      speechQueueRef.current?.stopImmediate();
    };
  }, []);

  function handleToggleMute() {
    const nextMuted = !muted;
    setMuted(nextMuted);
    mutedRef.current = nextMuted;
    if (nextMuted) {
      vadRef.current?.pause();
      setUserSpeakingNow(false);
      setMicLevel(0);
      if (!turnRunningRef.current && !speechQueueRef.current?.isSpeaking()) {
        setPhase("idle");
        setStatusNote("Microphone coupé (Mute)");
      }
    } else if (speechQueueRef.current?.isSpeaking() && bargeInAuto) {
      vadRef.current?.setBargeInMode(true);
    } else if (!turnRunningRef.current && !speechQueueRef.current?.isSpeaking()) {
      if (vadReady) {
        vadRef.current?.resume();
        setPhase("listening");
        setStatusNote("En écoute continue — parle librement");
      } else {
        retryBootVad();
      }
    }
  }

  function toggleBargeInAuto() {
    const next = !bargeInAuto;
    setBargeInAuto(next);
    bargeInAutoRef.current = next;
    writeStoredPref("clair_jarvis_barge_in", next ? "true" : "false");
    if (speechQueueRef.current?.isSpeaking()) {
      if (next && !muted) {
        vadRef.current?.setBargeInMode(true);
      } else {
        vadRef.current?.pause();
      }
    }
  }

  function handleCoreClick() {
    if (phase === "speaking" || phase === "thinking" || phase === "tool_running") {
      interruptJarvisNow(true);
      return;
    }
    if (userSpeakingNow) {
      vadRef.current?.flushNow();
      return;
    }
    if (muted) {
      handleToggleMute();
      return;
    }
    if (!vadReady) {
      retryBootVad();
    }
  }

  useEffect(() => {
    function onKeyDown(ev: globalThis.KeyboardEvent) {
      if (ev.key === "Escape") {
        if (lightbox) {
          setLightbox(null);
        } else if (drawerOpen) {
          setDrawerOpen(false);
        } else {
          onClose();
        }
        return;
      }
      const target = ev.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === "TEXTAREA" ||
          target.tagName === "INPUT" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (ev.code === "Space" && !isTyping) {
        ev.preventDefault();
        if (phase === "speaking" || phase === "thinking" || phase === "tool_running") {
          interruptJarvisNow(true);
        } else if (userSpeakingNow) {
          vadRef.current?.flushNow();
        } else {
          handleToggleMute();
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  function toggleHudTheme() {
    const next = hudTheme === "stark" ? "clair" : "stark";
    setHudTheme(next);
    writeStoredPref("clair_jarvis_hud_theme", next);
  }

  function toggleModelMode() {
    const next: JarvisModelMode = modelMode === "realtime" ? "conversation" : "realtime";
    setModelMode(next);
    writeStoredPref("clair_jarvis_model_mode", next);
  }

  function handleChangeProvider(next: JarvisTtsProvider) {
    setTtsProvider(next);
    writeStoredPref("clair_jarvis_tts_provider", next);
  }

  function handleChangeVoice(nextId: string) {
    if (ttsProvider === "elevenlabs" && elevenlabsAvailable) {
      setElevenVoiceId(nextId);
      writeStoredPref("clair_jarvis_eleven_voice", nextId);
    } else {
      setJarvisGoogleVoice(nextId);
      writeStoredPref("clair_jarvis_google_voice", nextId);
      writeStoredPref("clair_jarvis_voice_manual_lock", "true");
      setRouteTelemetry((prev) => ({
        ...prev,
        tts: `Vertex AI · Google TTS (${nextId})`,
      }));
      onSelectVoice(nextId);
    }
  }

  function handleChangePersona(nextPersonaId: string) {
    setJarvisPersona(nextPersonaId);
    personaRef.current = nextPersonaId;
    writeStoredPref("clair_jarvis_persona", nextPersonaId);
    writeStoredPref("clair_jarvis_voice_manual_lock", "false");

    const matched = personaCatalog.find((p) => p.id === nextPersonaId);
    if (matched) {
      const nextGoogleVoice = matched.default_google_voice || "Gacrux";
      setJarvisGoogleVoice(nextGoogleVoice);
      googleVoiceRef.current = nextGoogleVoice;
      writeStoredPref("clair_jarvis_google_voice", nextGoogleVoice);
      onSelectVoice(nextGoogleVoice);

      if (matched.default_elevenlabs_voice) {
        setElevenVoiceId(matched.default_elevenlabs_voice);
        elevenVoiceRef.current = matched.default_elevenlabs_voice;
        writeStoredPref("clair_jarvis_eleven_voice", matched.default_elevenlabs_voice);
      }

      if (ttsProvider !== "elevenlabs" || !elevenlabsAvailable) {
        setRouteTelemetry((prev) => ({
          ...prev,
          tts: `Vertex AI · Google TTS (${nextGoogleVoice})`,
        }));
      }
    }
  }

  function cycleSpeed() {
    const idx = VOICE_SPEED_OPTIONS.findIndex((s) => Math.abs(s - playbackSpeed) < 0.01);
    const next = VOICE_SPEED_OPTIONS[(idx + 1) % VOICE_SPEED_OPTIONS.length];
    onSelectSpeed(next);
  }

  function handleInspectTaskInHud(task: JarvisBackgroundTaskItem) {
    if (!task.result_markdown) return;
    setHudMarkdown(task.result_markdown);
    setDrawerTab("context");
    setDrawerOpen(true);
  }

  const lastAssistantMessage = [...messages].reverse().find((m) => m.role === "assistant");
  const subtitleSpoken =
    activeSpokenSegment ||
    liveSpokenText ||
    (phase === "speaking" && lastAssistantMessage ? lastAssistantMessage.content : "");

  const stateBadgeLabel =
    phase === "speaking"
      ? speechPaused
        ? "PAROLE EN PAUSE"
        : "PAROLE"
      : phase === "tool_running"
        ? "EXÉCUTION D'OUTIL"
        : phase === "thinking"
          ? "RÉFLEXION"
          : muted
            ? "MICRO COUPÉ"
            : userSpeakingNow
              ? "VOIX DÉTECTÉE"
              : phase === "listening"
                ? "ÉCOUTE"
                : "VEILLE";

  const activeProvider: JarvisTtsProvider =
    ttsProvider === "elevenlabs" && elevenlabsAvailable ? "elevenlabs" : "google";
  const voiceCatalog =
    activeProvider === "elevenlabs" ? (jarvisConfig?.elevenlabs_voices ?? []) : voices;
  const currentVoiceId = activeProvider === "elevenlabs" ? elevenVoiceId : jarvisGoogleVoice;

  const isBusyOrSpeaking =
    phase === "thinking" || phase === "tool_running" || phase === "speaking";
  const runningBgTasks =
    jarvisState?.tasks.filter((t) => t.status === "running") ?? [];
  const activePersonaObj =
    personaCatalog.find((p) => p.id === jarvisPersona) ?? personaCatalog[0];
  const httpsPort = jarvisConfig?.https_port || 3443;
  const insecureOriginHttpsUrl = buildLanHttpsUrl(httpsPort);

  return (
    <div
      className={styles.hudOverlay}
      data-hud-theme={hudTheme}
      data-phase={muted && !isBusyOrSpeaking ? "muted" : phase}
      style={
        hudTheme === "stark" && activePersonaObj
          ? ({
              "--persona-accent": activePersonaObj.accent_color,
              "--persona-ring": activePersonaObj.ring_color,
            } as CSSProperties)
          : undefined
      }
      role="dialog"
      aria-modal="true"
      aria-label="Mode Jarvis — Assistant vocal temps réel"
    >
      <header className={styles.topBar}>
        <div className={styles.topLeft}>
          <span className={styles.jarvisBrand}>
            <Radio size={14} />
            <span>JARVIS</span>
          </span>
          <span className={styles.convLabel} title={conversationTitle}>
            {conversationTitle || "Session vocale"}
          </span>
          <span className={styles.vadChip} title="Moteur local de détection de voix">
            {vadEngine === "silero" ? "Silero VAD" : "Web Audio"}
          </span>
          {runningBgTasks.length > 0 && (
            <button
              type="button"
              className={styles.taskStatusBadge}
              onClick={() => {
                setDrawerTab("actions");
                setDrawerOpen(true);
              }}
              title={runningBgTasks[0].step_title}
            >
              <LoaderCircle size={12} className="spin" />
              <span>Hermes ({runningBgTasks.length})</span>
            </button>
          )}
        </div>

        <div className={styles.topRight}>
          <JarvisPersonaMenu
            personas={personaCatalog}
            selectedId={jarvisPersona}
            onSelect={handleChangePersona}
          />

          <button
            type="button"
            className={`${styles.hudPillBtn} ${bargeInAuto ? styles.hudPillAccent : ""}`}
            onClick={toggleBargeInAuto}
            aria-pressed={bargeInAuto}
            title="Barge-in vocal automatique : coupe la parole de Jarvis dès que tu parles (~250 ms)"
          >
            <AudioLines size={13} />
            <span>Barge-in</span>
          </button>

          <button
            type="button"
            className={`${styles.hudPillBtn} ${modelMode === "realtime" ? styles.hudPillAccent : ""}`}
            onClick={toggleModelMode}
            title={
              modelMode === "realtime"
                ? `Profil Temps Réel actif (${jarvisConfig?.realtime_model || "Flash"}) — cliquer pour basculer sur le modèle de la discussion (${conversationModel})`
                : `Modèle de la discussion actif (${conversationModel}) — cliquer pour revenir au profil Temps Réel Flash`
            }
          >
            {modelMode === "realtime" ? <Zap size={13} /> : <Brain size={13} />}
            <span>{modelMode === "realtime" ? "Temps réel" : "Modèle tchat"}</span>
          </button>

          {elevenlabsAvailable && (
            <button
              type="button"
              className={`${styles.hudPillBtn} ${activeProvider === "elevenlabs" ? styles.hudPillAccent : ""}`}
              onClick={() =>
                handleChangeProvider(activeProvider === "elevenlabs" ? "google" : "elevenlabs")
              }
              title="Basculer entre Google Cloud TTS et ElevenLabs Flash v2.5"
            >
              <Cpu size={13} />
              <span>{activeProvider === "elevenlabs" ? "ElevenLabs" : "Google TTS"}</span>
            </button>
          )}

          {voiceCatalog.length > 0 && (
            <select
              className={styles.voiceSelect}
              value={currentVoiceId}
              onChange={(e) => handleChangeVoice(e.target.value)}
              aria-label="Voix de Jarvis"
              title="Choisir le timbre vocal de Jarvis"
            >
              {voiceCatalog.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} — {v.tone}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            className={styles.hudPillBtn}
            onClick={cycleSpeed}
            title="Vitesse de diction"
          >
            <span>{formatSpeedLabel(playbackSpeed)}</span>
          </button>

          <button
            type="button"
            className={styles.hudPillBtn}
            onClick={() => {
              setDrawerTab("actions");
              setDrawerOpen((prev) => (drawerTab === "actions" ? !prev : true));
            }}
            title="Missions Hermes, Rappels, Notes rapides & Webhooks"
          >
            <Rocket size={13} />
            <span>Actions</span>
          </button>

          <button
            type="button"
            className={styles.hudPillBtn}
            onClick={() => {
              setDrawerTab("docs");
              setDrawerOpen((prev) => (drawerTab === "docs" ? !prev : true));
            }}
            title="Attacher ou consulter des Documents Illustrés et Rapports Financiers"
          >
            <BookOpen size={13} />
            <span>Docs{activeVisualDocs.length > 0 ? ` (${activeVisualDocs.length})` : ""}</span>
          </button>

          <button
            type="button"
            className={styles.iconBtn}
            onClick={toggleHudTheme}
            aria-label="Basculer entre le cockpit Stark sombre et le thème actif de monClair"
            title={hudTheme === "stark" ? "Passer au thème actif monClair" : "Revenir au cockpit Stark sombre"}
          >
            <SunMoon size={15} />
          </button>

          <button
            type="button"
            className={styles.exitBtn}
            onClick={onClose}
            title="Quitter le Mode Jarvis (Échap)"
          >
            <X size={15} />
            <span>Quitter</span>
          </button>
        </div>
      </header>

      <div className={styles.workspace}>
        <main className={styles.centerStage}>
          {insecureOriginHttpsUrl && (
            <div className={styles.httpsNoticeBanner} role="region" aria-label="Connexion HTTPS requise pour le microphone">
              <div className={styles.httpsNoticeText}>
                <strong>Microphone bloqué par le navigateur en HTTP sur le réseau local</strong>
                <span>
                  Bascule sur le port HTTPS sécurisé (<code>:{httpsPort}</code>) pour activer la voix et Jarvis.
                  Sur mobile ou Safari, installe une seule fois le certificat local.
                </span>
              </div>
              <div className={styles.httpsNoticeActions}>
                <a href={insecureOriginHttpsUrl} className={styles.httpsJumpBtn}>
                  <Lock size={13} />
                  <span>Ouvrir en HTTPS (:{httpsPort})</span>
                </a>
                <a
                  href="/api/system/lan-ca.crt"
                  download="clair-lan-ca.crt"
                  className={styles.caCertBtn}
                  title="Télécharger le certificat public mkcert (clair-lan-ca.crt) pour ne plus avoir d'alerte navigateur"
                >
                  <Download size={13} />
                  <span>Certificat CA</span>
                </a>
              </div>
            </div>
          )}

          {localError && !insecureOriginHttpsUrl && (
            <div className={styles.errorBanner} role="alert">
              <span>{localError}</span>
              <div className={styles.errorActions}>
                {!vadReady && sttEnabled && (
                  <button
                    type="button"
                    className={styles.retryBtn}
                    onClick={retryBootVad}
                  >
                    Réessayer
                  </button>
                )}
                <button
                  type="button"
                  className={styles.iconBtn}
                  onClick={() => setLocalError("")}
                  aria-label="Fermer l'alerte"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          )}

          <div className={styles.stateHeader}>
            <span className={styles.statePill}>{stateBadgeLabel}</span>
            <p className={styles.stateNote}>{statusNote}</p>
          </div>

          <JarvisHudCore
            phase={phase}
            muted={muted}
            userSpeaking={userSpeakingNow}
            audioLevel={micLevel}
            visualVariant={activePersonaObj?.visual_variant}
            accentColor={activePersonaObj?.accent_color}
            ringColor={activePersonaObj?.ring_color}
            statusNote={statusNote}
            titleHint={
              isBusyOrSpeaking
                ? "Cliquer (ou Espace, ou parler en direct) pour couper la parole immédiatement"
                : userSpeakingNow
                  ? "Cliquer pour envoyer ta phrase sans attendre"
                  : muted
                    ? "Réactiver le micro"
                    : "Noyau vocal Jarvis actif"
            }
            onClick={handleCoreClick}
          />

          <div className={styles.telemetryStrip} aria-label="Routage des modèles en direct">
            <span className={styles.telemetryItem}>
              <strong>OREILLE</strong> {routeTelemetry.stt}
            </span>
            <span className={styles.telemetrySep} aria-hidden="true">·</span>
            <span className={styles.telemetryItem}>
              <strong>CERVEAU</strong> {routeTelemetry.llm}
            </span>
            <span className={styles.telemetrySep} aria-hidden="true">·</span>
            <span className={styles.telemetryItem}>
              <strong>VOIX</strong> {routeTelemetry.tts}
            </span>
          </div>

          <div className={styles.subtitlesZone} aria-live="polite">
            {lastUserTranscript && (
              <p className={styles.userCaption}>« {lastUserTranscript} »</p>
            )}
            {subtitleSpoken ? (
              <p className={styles.jarvisCaption}>{subtitleSpoken}</p>
            ) : (
              !lastUserTranscript && (
                <p className={styles.idleHint}>
                  Parle naturellement : interroge le Screener boursier, le web, tes documents ou
                  prends une note — Jarvis te répond à voix haute et affiche les tableaux sur le HUD.
                </p>
              )
            )}
          </div>

          <div className={styles.controlsDock}>
            <button
              type="button"
              className={`${styles.primaryControlBtn} ${muted ? styles.controlMuted : ""}`}
              onClick={handleToggleMute}
              aria-pressed={muted}
            >
              {muted ? <MicOff size={18} /> : <Mic size={18} />}
              <span>{muted ? "Réactiver le micro" : "Mute / Pause"}</span>
            </button>

            {phase === "speaking" && (
              <button
                type="button"
                className={styles.secondaryControlBtn}
                onClick={() => speechQueueRef.current?.togglePause()}
              >
                {speechPaused ? <Play size={16} /> : <Pause size={16} />}
                <span>{speechPaused ? "Reprendre" : "Suspendre voix"}</span>
              </button>
            )}

            <button
              type="button"
              className={`${styles.stopControlBtn} ${isBusyOrSpeaking ? styles.stopControlActive : ""}`}
              disabled={!isBusyOrSpeaking}
              onClick={() => interruptJarvisNow(true)}
              title="Couper immédiatement la voix ou la réflexion (Barre Espace)"
            >
              <Square size={15} fill="currentColor" />
              <span>Couper la parole</span>
            </button>

            <button
              type="button"
              className={`${styles.secondaryControlBtn} ${drawerOpen && drawerTab === "transcript" ? styles.controlActive : ""}`}
              onClick={() => {
                if (drawerOpen && drawerTab === "transcript") {
                  setDrawerOpen(false);
                } else {
                  setDrawerTab("transcript");
                  setDrawerOpen(true);
                }
              }}
            >
              <MessageSquareText size={16} />
              <span>Transcription{messages.length > 0 ? ` (${messages.length})` : ""}</span>
            </button>

            <button
              type="button"
              className={`${styles.secondaryControlBtn} ${drawerOpen && drawerTab === "context" ? styles.controlActive : ""}`}
              onClick={() => {
                if (drawerOpen && drawerTab === "context") {
                  setDrawerOpen(false);
                } else {
                  setDrawerTab("context");
                  setDrawerOpen(true);
                }
              }}
            >
              <Sparkles size={16} />
              <span>Écran HUD</span>
            </button>
          </div>
        </main>

        <JarvisHudDrawer
          isOpen={drawerOpen}
          activeTab={drawerTab}
          onSelectTab={setDrawerTab}
          onClose={() => setDrawerOpen(false)}
          messages={messages}
          liveSpokenText={liveSpokenText}
          hudMarkdown={hudMarkdown}
          localError={localError}
          isTurnRunning={isBusyOrSpeaking}
          activeVisualDocs={activeVisualDocs}
          jarvisState={jarvisState}
          onRefreshJarvisState={refreshJarvisState}
          onInspectTaskInHud={handleInspectTaskInHud}
          onOpenFinanceLink={onOpenFinanceLink}
          onTriggerToolAction={onTriggerToolAction}
          onAttachVisualDoc={onAttachVisualDoc}
          onDetachVisualDoc={onDetachVisualDoc}
          onSubmitText={async (txt) => {
            await executeTurn({ text: txt });
          }}
          onReplayMessage={onSpeakMessage}
          onOpenLightbox={setLightbox}
          onError={setLocalError}
        />
      </div>

      {lightbox && (
        <div
          className={styles.lightbox}
          role="dialog"
          aria-modal="true"
          onClick={() => setLightbox(null)}
        >
          <div className={styles.lightboxCard} onClick={(e) => e.stopPropagation()}>
            <div className={styles.lightboxHead}>
              <strong>{lightbox.title}</strong>
              <button
                type="button"
                className={styles.exitBtn}
                onClick={() => setLightbox(null)}
              >
                <X size={15} />
                <span>Fermer</span>
              </button>
            </div>
            <div className={styles.lightboxBody}>
              <img src={lightbox.src} alt={lightbox.title} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
