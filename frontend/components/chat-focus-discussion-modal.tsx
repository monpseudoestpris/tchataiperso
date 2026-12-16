"use client";

import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  LoaderCircle,
  Pause,
  SendHorizontal,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  isValidElement,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from "react";
import ReactMarkdown from "react-markdown";
import {
  markdownRehypePlugins,
  markdownRemarkPlugins,
  normalizeMathMarkdown,
} from "@/components/chat-attachment-analysis";
import { ChatInteractiveBlock, interactiveKindFromClass } from "@/components/chat-interactive-block";
import { ChatDiagramBlock, extractDiagramFromPreChildren } from "@/components/diagrams/ChatDiagramBlock";
import { FocusMicReactor, type FocusMicPhase } from "@/components/focus-mic-reactor";
import { errorMessage, type Message, type QaCacheHitMeta, type VisualDocQAItem, type VisualDocSummary } from "@/lib/api";
import { safeChatUrlTransform, safeExternalHref } from "@/lib/url-safety";
import {
  isIncompleteLocalDocImage,
  isLocalVisualDocImage,
  linkifyPageCitations,
  parseAssetCitationHref,
  parsePageCitationHref,
  prepareStreamingVisualMarkdown,
} from "@/lib/visual-doc-markdown";
import { transcribeAudio } from "@/lib/voice-api";
import styles from "./chat-focus-discussion-modal.module.css";

const PREFERRED_MIME_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/mp4",
];

const FONT_SIZE_STEPS = [18, 21, 24, 28] as const;
const FONT_SIZE_STORAGE_ID = "clair_focus_discussion_font_size";

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  for (const mime of PREFERRED_MIME_TYPES) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return "";
}

function extensionForMime(mime: string): string {
  const base = mime.split(";")[0].toLowerCase();
  if (base.includes("ogg")) return "ogg";
  if (base.includes("mp4") || base.includes("m4a")) return "m4a";
  if (base.includes("wav")) return "wav";
  return "webm";
}

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function loadInitialFontSize(): number {
  if (typeof window === "undefined") return 21;
  try {
    const saved = Number(window.localStorage.getItem(FONT_SIZE_STORAGE_ID));
    if ((FONT_SIZE_STEPS as readonly number[]).includes(saved)) {
      return saved;
    }
  } catch {
    // Fallback mémoire si localStorage indisponible
  }
  return 21;
}

export interface ChatFocusDiscussionModalProps {
  isOpen: boolean;
  onClose: () => void;
  conversationTitle: string;
  modelName: string;
  activeVisualDocs?: VisualDocSummary[];
  messages: Message[];
  streamingMessageId: string | null;
  working: boolean;
  sttEnabled: boolean;
  sttProvider?: string | null;
  ttsEnabled: boolean;
  autoReadEnabled?: boolean;
  onToggleAutoRead?: () => void;
  speakingMessageId: string | null;
  isSpeechPaused: boolean;
  loadingTtsMessageId: string | null;
  ttsProgress?: { current: number; total: number } | null;
  onTogglePauseSpeech?: () => void;
  qaCacheHitsByMessageId?: Record<string, QaCacheHitMeta>;
  pendingQaPrompt?: { question: string; match: VisualDocQAItem } | null;
  onAcceptQaPrompt?: () => Promise<void> | void;
  onDeclineQaPrompt?: () => Promise<void> | void;
  onDismissQaPrompt?: () => void;
  onRegenerateWithoutQaCache?: (question: string) => Promise<void> | void;
  onSendText: (text: string) => Promise<void> | void;
  onStopStream: () => void;
  onSpeakMessage: (message: Message) => void;
  onStopSpeech: () => void;
}

export function ChatFocusDiscussionModal({
  isOpen,
  onClose,
  conversationTitle,
  modelName,
  activeVisualDocs = [],
  messages,
  streamingMessageId,
  working,
  sttEnabled,
  sttProvider,
  ttsEnabled,
  autoReadEnabled = true,
  onToggleAutoRead,
  speakingMessageId,
  isSpeechPaused,
  loadingTtsMessageId,
  ttsProgress = null,
  onTogglePauseSpeech,
  qaCacheHitsByMessageId = {},
  pendingQaPrompt = null,
  onAcceptQaPrompt,
  onDeclineQaPrompt,
  onDismissQaPrompt,
  onRegenerateWithoutQaCache,
  onSendText,
  onStopStream,
  onSpeakMessage,
  onStopSpeech,
}: ChatFocusDiscussionModalProps) {
  const [lightbox, setLightbox] = useState<{ src: string; title: string } | null>(null);
  const [fontSize, setFontSize] = useState<number>(loadInitialFontSize);
  const [recordPhase, setRecordPhase] = useState<"idle" | "recording" | "transcribing">("idle");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [autoSendVoice, setAutoSendVoice] = useState(true);
  const [draft, setDraft] = useState("");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const isPinnedRef = useRef(true);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const cancelledRef = useRef(false);
  const autoSendRef = useRef(autoSendVoice);

  useEffect(() => {
    autoSendRef.current = autoSendVoice;
  }, [autoSendVoice]);

  const isStreaming = Boolean(streamingMessageId);
  const effectivePhase: FocusMicPhase =
    recordPhase !== "idle"
      ? recordPhase
      : isStreaming || working
        ? "responding"
        : "idle";

  const releaseMediaResources = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    recorderRef.current = null;
  }, []);

  const cleanupMedia = useCallback(() => {
    releaseMediaResources();
    setAudioLevel(0);
  }, [releaseMediaResources]);

  const cancelRecording = useCallback(() => {
    cancelledRef.current = true;
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      try {
        recorderRef.current.stop();
      } catch {
        cleanupMedia();
      }
    } else {
      cleanupMedia();
      setRecordPhase("idle");
      setElapsedSeconds(0);
    }
  }, [cleanupMedia]);

  const handleClose = useCallback(() => {
    cancelRecording();
    setErrorText(null);
    onClose();
  }, [cancelRecording, onClose]);

  // Nettoyage strict des ressources matérielles à la fermeture ou au démontage
  useEffect(() => {
    if (!isOpen) return;
    return () => {
      cancelledRef.current = true;
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // Ignorer au démontage
        }
      }
      releaseMediaResources();
    };
  }, [isOpen, releaseMediaResources]);

  // Auto-scroll intelligent (uniquement tant que l'utilisateur reste en bas)
  const lastMsgContentLen = messages.length > 0 ? (messages[messages.length - 1]?.content?.length ?? 0) : 0;
  useEffect(() => {
    if (!isOpen) return;
    if (isPinnedRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: isStreaming ? "auto" : "smooth", block: "end" });
    }
  }, [isOpen, messages.length, lastMsgContentLen, isStreaming]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const pinned = distanceFromBottom < 90;
    isPinnedRef.current = pinned;
    setShowScrollBottom(!pinned);
  }, []);

  const scrollToBottom = useCallback(() => {
    isPinnedRef.current = true;
    setShowScrollBottom(false);
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, []);

  const updateFontSize = useCallback((delta: -1 | 1) => {
    setFontSize((current) => {
      const idx = (FONT_SIZE_STEPS as readonly number[]).indexOf(current);
      const baseIdx = idx === -1 ? 1 : idx;
      const next = FONT_SIZE_STEPS[Math.max(0, Math.min(FONT_SIZE_STEPS.length - 1, baseIdx + delta))];
      try {
        window.localStorage.setItem(FONT_SIZE_STORAGE_ID, String(next));
      } catch {
        // Ignorer
      }
      return next;
    });
  }, []);

  const startRecording = useCallback(async () => {
    if (!sttEnabled) {
      setErrorText("La transcription vocale (STT) n'est pas configurée sur ce serveur.");
      return;
    }
    if (working || isStreaming || recordPhase !== "idle") return;

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      const host = typeof window !== "undefined" ? window.location.hostname : "";
      const httpsHint =
        host && typeof window !== "undefined" && !window.isSecureContext
          ? ` Ouvrez https://${host}:3443 pour activer le micro sur le réseau local.`
          : "";
      setErrorText(
        `L'accès au micro nécessite une connexion sécurisée (HTTPS ou localhost).${httpsHint}`,
      );
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      setErrorText("L'enregistrement audio n'est pas pris en charge par ce navigateur.");
      return;
    }

    setErrorText(null);
    if (speakingMessageId) {
      onStopSpeech();
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      cancelledRef.current = false;

      // Mesure RMS temps réel pour animer le réacteur micro SVG
      if (typeof window !== "undefined" && typeof window.AudioContext !== "undefined") {
        try {
          const ctx = new window.AudioContext();
          audioCtxRef.current = ctx;
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          analyser.smoothingTimeConstant = 0.72;
          source.connect(analyser);
          const dataArray = new Uint8Array(analyser.frequencyBinCount);
          const tickLevel = () => {
            if (!audioCtxRef.current) return;
            analyser.getByteTimeDomainData(dataArray);
            let sumSq = 0;
            for (let i = 0; i < dataArray.length; i += 1) {
              const norm = (dataArray[i] - 128) / 128;
              sumSq += norm * norm;
            }
            const rms = Math.sqrt(sumSq / dataArray.length);
            const scaled = Math.min(1, rms * 4.2);
            setAudioLevel(scaled);
            rafRef.current = window.requestAnimationFrame(tickLevel);
          };
          rafRef.current = window.requestAnimationFrame(tickLevel);
        } catch {
          // Si AudioContext échoue, l'enregistrement fonctionne quand même sans vu-mètre
        }
      }

      const mimeType = pickSupportedMimeType();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const wasCancelled = cancelledRef.current;
        const recordedMime = recorder.mimeType || mimeType || "audio/webm";
        const recordedChunks = chunksRef.current;
        chunksRef.current = [];
        cleanupMedia();

        if (wasCancelled) {
          setRecordPhase("idle");
          setElapsedSeconds(0);
          return;
        }

        const audioBlob = new Blob(recordedChunks, { type: recordedMime });
        if (audioBlob.size < 256) {
          setRecordPhase("idle");
          setElapsedSeconds(0);
          setErrorText("Enregistrement trop court ou silencieux.");
          return;
        }

        setRecordPhase("transcribing");
        const ext = extensionForMime(recordedMime);
        void transcribeAudio(audioBlob, `focus-dictation.${ext}`, "fr")
          .then((result) => {
            const text = (result.text || "").trim();
            if (!text) {
              setErrorText("Aucune parole détectée dans l'enregistrement.");
              return;
            }
            if (autoSendRef.current) {
              isPinnedRef.current = true;
              void onSendText(text);
            } else {
              setDraft((prev) => (prev.trim() ? `${prev.trimEnd()} ${text}` : text));
              requestAnimationFrame(() => inputRef.current?.focus());
            }
          })
          .catch((err) => {
            setErrorText(errorMessage(err));
          })
          .finally(() => {
            setRecordPhase("idle");
            setElapsedSeconds(0);
          });
      };

      recorder.start(250);
      setElapsedSeconds(0);
      setRecordPhase("recording");
      timerRef.current = window.setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      cleanupMedia();
      setRecordPhase("idle");
      if (err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "PermissionDeniedError")) {
        setErrorText("Accès au micro refusé. Autorisez le microphone dans les réglages du navigateur.");
      } else {
        setErrorText(errorMessage(err));
      }
    }
  }, [sttEnabled, working, isStreaming, recordPhase, speakingMessageId, onStopSpeech, cleanupMedia, onSendText]);

  const finishRecording = useCallback(() => {
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      cancelledRef.current = false;
      recorderRef.current.stop();
    }
  }, []);

  const handleReactorClick = useCallback(() => {
    if (recordPhase === "recording") {
      finishRecording();
    } else if (recordPhase === "idle") {
      if (isStreaming) {
        onStopStream();
        return;
      }
      void startRecording();
    }
  }, [recordPhase, isStreaming, finishRecording, onStopStream, startRecording]);

  // Raccourcis clavier : Échap (annuler micro ou fermer) & Espace (parler)
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code === "Escape") {
        event.preventDefault();
        if (recordPhase === "recording") {
          cancelRecording();
        } else {
          handleClose();
        }
        return;
      }
      if (event.code === "Space" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const tag = (event.target as HTMLElement | null)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "BUTTON") return;
        event.preventDefault();
        handleReactorClick();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, lightbox, recordPhase, cancelRecording, handleClose, handleReactorClick]);

  const handleTextSubmit = useCallback(
    (event: FormEvent) => {
      event.preventDefault();
      const clean = draft.trim();
      if (!clean || working || isStreaming) return;
      setDraft("");
      setErrorText(null);
      isPinnedRef.current = true;
      void onSendText(clean);
    },
    [draft, working, isStreaming, onSendText],
  );

  if (!isOpen) return null;

  const providerLabel =
    sttProvider === "mistral"
      ? "Mistral Voxtral"
      : sttProvider === "google"
        ? "Gemini Audio"
        : "Micro vocal";

  const statusLabel =
    recordPhase === "recording"
      ? `Écoute en cours · ${formatDuration(elapsedSeconds)}`
      : recordPhase === "transcribing"
        ? `Transcription (${providerLabel})…`
        : isStreaming || working
          ? "monClair rédige sa réponse…"
          : sttEnabled
            ? "Cliquer sur le micro ou appuyer sur Espace pour parler"
            : "Micro indisponible — utilisez la saisie ci-dessous";

  const reactorTitle =
    recordPhase === "recording"
      ? autoSendVoice
        ? "Cliquer pour arrêter et envoyer votre réponse"
        : "Cliquer pour arrêter et transcrire dans le champ"
      : recordPhase === "transcribing"
        ? "Transcription en cours…"
        : isStreaming
          ? "Cliquer pour interrompre la génération"
          : `Parler pour répondre (${providerLabel})`;

  const primaryDoc = activeVisualDocs[0] ?? null;
  const hasVisualDocs = activeVisualDocs.length > 0;

  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label={hasVisualDocs ? "Mode Vocal Document Illustré" : "Mode Discussion Plein Écran"}
      style={{ "--focus-font-size": `${fontSize}px` } as CSSProperties}
    >
      {/* Barre supérieure épurée */}
      <header className={styles.topbar}>
        <div className={styles.topbarLeft}>
          <span className={styles.modeBadge}>
            {hasVisualDocs ? (
              <>
                <BookOpen size={12} aria-hidden="true" />
                <span>Document illustré</span>
              </>
            ) : (
              <>
                <span className={styles.modeDot} aria-hidden="true" />
                <span>Discussion</span>
              </>
            )}
          </span>
          <div className={styles.titleGroup}>
            <h2 className={styles.title} title={conversationTitle}>
              {conversationTitle}
            </h2>
            {primaryDoc && (
              <span className={styles.docMetaPill}>
                {primaryDoc.page_count} p.
                {primaryDoc.figure_count > 0 ? ` · ${primaryDoc.figure_count} fig.` : ""}
                {activeVisualDocs.length > 1 ? ` · +${activeVisualDocs.length - 1} doc` : ""}
              </span>
            )}
            {modelName && (
              <span className={styles.modelPill} title={modelName}>
                {modelName}
              </span>
            )}
          </div>
        </div>

        <div className={styles.topbarActions}>
          <div className={styles.fontControls} aria-label="Taille du texte">
            <button
              type="button"
              className={styles.fontBtn}
              disabled={fontSize <= FONT_SIZE_STEPS[0]}
              onClick={() => updateFontSize(-1)}
              title="Réduire la taille du texte"
              aria-label="Réduire la taille du texte"
            >
              A-
            </button>
            <span className={styles.fontSizeLabel}>{fontSize}px</span>
            <button
              type="button"
              className={styles.fontBtn}
              disabled={fontSize >= FONT_SIZE_STEPS[FONT_SIZE_STEPS.length - 1]}
              onClick={() => updateFontSize(1)}
              title="Agrandir la taille du texte"
              aria-label="Agrandir la taille du texte"
            >
              A+
            </button>
          </div>

          {ttsEnabled && onToggleAutoRead && (
            <button
              type="button"
              className={`${styles.pillBtn} ${autoReadEnabled ? styles.pillBtnActive : ""}`}
              onClick={onToggleAutoRead}
              aria-pressed={autoReadEnabled}
              title={
                autoReadEnabled
                  ? "Audio activé par défaut (cliquer pour couper la voix)"
                  : "Audio coupé (cliquer pour réactiver la lecture vocale)"
              }
            >
              {autoReadEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
              <span>{autoReadEnabled ? "Audio activé" : "Audio coupé"}</span>
            </button>
          )}

          {speakingMessageId && (
            <>
              {onTogglePauseSpeech && (
                <button
                  type="button"
                  className={styles.pillBtn}
                  onClick={onTogglePauseSpeech}
                  title={isSpeechPaused ? "Reprendre la lecture vocale" : "Mettre en pause la lecture vocale"}
                >
                  {isSpeechPaused ? <Volume2 size={13} /> : <Pause size={13} />}
                  <span>
                    {isSpeechPaused
                      ? "Reprendre"
                      : ttsProgress
                        ? `Pause (${ttsProgress.current}/${ttsProgress.total})`
                        : "Pause"}
                  </span>
                </button>
              )}
              <button
                type="button"
                className={`${styles.pillBtn} ${styles.pillBtnActive}`}
                onClick={onStopSpeech}
                title="Arrêter la lecture vocale"
              >
                <Square size={12} fill="currentColor" />
                <span>Stop audio</span>
              </button>
            </>
          )}

          <button
            type="button"
            className={styles.closeBtn}
            onClick={handleClose}
            title="Quitter le mode discussion plein écran (Échap)"
          >
            <X size={15} />
            <span>Fermer</span>
          </button>
        </div>
      </header>

      {/* Fil de discussion en gros caractères */}
      <div className={styles.scrollArea} ref={scrollRef} onScroll={handleScroll}>
        {messages.length === 0 ? (
          <div className={styles.emptyStage}>
            <h3 className={styles.emptyTitle}>
              {primaryDoc ? `Prêt à explorer « ${primaryDoc.title} ».` : "Prêt à discuter."}
            </h3>
            <p className={styles.emptySubtitle}>
              {primaryDoc
                ? "Posez votre question à la voix (micro ou barre d'espace) ou au clavier : les réponses s'affichent ici en grand format avec les schémas WebP et les citations [p. X] cliquables."
                : "Appuyez sur le micro ci-dessous (ou sur la barre d'espace) pour parler directement, ou tapez votre message. Les réponses s'afficheront ici en grand format."}
            </p>
          </div>
        ) : (
          <div className={styles.stream}>
            {messages.map((msg) => {
              const isUser = msg.role === "user";
              const isMsgStreaming = streamingMessageId === msg.id;
              const isMsgSpeaking = speakingMessageId === msg.id;
              const isMsgLoadingTts = loadingTtsMessageId === msg.id;

              if (isUser) {
                return (
                  <article key={msg.id} className={`${styles.messageRow} ${styles.messageRowUser}`}>
                    <div className={styles.userBubble}>
                      <div className={styles.prose}>
                        <ReactMarkdown
                          urlTransform={safeChatUrlTransform}
                          remarkPlugins={markdownRemarkPlugins}
                          rehypePlugins={markdownRehypePlugins}
                          components={{
                            a: ({ href, children }) => {
                              const safeHref = safeExternalHref(href);
                              if (!safeHref) return <span>{children}</span>;
                              return (
                                <a href={safeHref} target="_blank" rel="noopener noreferrer">
                                  {children}
                                </a>
                              );
                            },
                          }}
                        >
                          {normalizeMathMarkdown(msg.content || "")}
                        </ReactMarkdown>
                      </div>
                    </div>
                  </article>
                );
              }

              const qaHit = qaCacheHitsByMessageId[msg.id];
              return (
                <article key={msg.id} className={`${styles.messageRow} ${styles.messageRowAssistant}`}>
                  <div className={styles.assistantMeta}>
                    <span className={styles.assistantAuthor}>
                      {isMsgStreaming && <span className={styles.streamingDot} aria-hidden="true" />}
                      <span>monClair</span>
                      {qaHit && (
                        <span
                          className={styles.docMetaPill}
                          title={`Réponse retrouvée sur ce document (${Math.round(qaHit.score * 100)} %) · Question d'origine : ${qaHit.original_question}`}
                        >
                          Mémoire doc · {Math.round(qaHit.score * 100)} %
                        </span>
                      )}
                    </span>
                    <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      {qaHit && onRegenerateWithoutQaCache && !isMsgStreaming && (
                        <button
                          type="button"
                          className={styles.speakMiniBtn}
                          disabled={working}
                          onClick={() => void onRegenerateWithoutQaCache(qaHit.original_question)}
                          title="Ignorer la réponse enregistrée et générer une nouvelle réponse avec l'IA"
                        >
                          <span>Régénérer avec l&apos;IA</span>
                        </button>
                      )}
                    {ttsEnabled && !isMsgStreaming && msg.content?.trim() && (
                      <button
                        type="button"
                        className={`${styles.speakMiniBtn} ${isMsgSpeaking ? styles.speakMiniBtnActive : ""}`}
                        onClick={() => onSpeakMessage(msg)}
                        disabled={isMsgLoadingTts}
                        title={isMsgSpeaking ? (isSpeechPaused ? "Reprendre la lecture" : "Mettre en pause") : "Écouter cette réponse"}
                      >
                        {isMsgLoadingTts ? (
                          <LoaderCircle size={13} className="spin" />
                        ) : isMsgSpeaking && !isSpeechPaused ? (
                          <Pause size={13} />
                        ) : (
                          <Volume2 size={13} />
                        )}
                        <span>
                          {isMsgLoadingTts
                            ? "Audio…"
                            : isMsgSpeaking
                              ? isSpeechPaused
                                ? "Reprendre"
                                : "Pause"
                              : "Écouter"}
                        </span>
                      </button>
                    )}
                    </div>
                  </div>

                  {msg.content ? (
                    <div className={styles.prose}>
                      <ReactMarkdown
                        urlTransform={safeChatUrlTransform}
                        remarkPlugins={markdownRemarkPlugins}
                        rehypePlugins={markdownRehypePlugins}
                        components={{
                          a: ({ href, children }) => {
                            const pageCit = parsePageCitationHref(href);
                            if (pageCit) {
                              const matchedDoc = activeVisualDocs.find((d) => d.slug === pageCit.slug) ?? primaryDoc;
                              return (
                                <button
                                  type="button"
                                  className={styles.docCitationBtn}
                                  onClick={() =>
                                    setLightbox({
                                      src: `/api/docs/${pageCit.slug}/page_${pageCit.page}.webp`,
                                      title: `${matchedDoc?.title ?? pageCit.slug} — Page ${pageCit.page}`,
                                    })
                                  }
                                  title={`Ouvrir la page ${pageCit.page}`}
                                >
                                  {children}
                                </button>
                              );
                            }
                            const assetCit = parseAssetCitationHref(href);
                            if (assetCit) {
                              const matchedDoc = activeVisualDocs.find((d) => d.slug === assetCit.slug) ?? primaryDoc;
                              return (
                                <button
                                  type="button"
                                  className={styles.docCitationBtn}
                                  onClick={() =>
                                    setLightbox({
                                      src: `/api/docs/${assetCit.slug}/${assetCit.filename}`,
                                      title: `${matchedDoc?.title ?? assetCit.slug}${assetCit.page ? ` — Page ${assetCit.page}` : ""}`,
                                    })
                                  }
                                  title="Ouvrir l'extrait du document"
                                >
                                  {children}
                                </button>
                              );
                            }
                            const safeHref = safeExternalHref(href);
                            if (!safeHref) return <span>{children}</span>;
                            return (
                              <a href={safeHref} target="_blank" rel="noopener noreferrer">
                                {children}
                              </a>
                            );
                          },
                          img: ({ src, alt }) => {
                            const srcStr = typeof src === "string" ? src : "";
                            if (isIncompleteLocalDocImage(srcStr)) {
                              return <span className={styles.docCitationBtn}>Chargement du schéma…</span>;
                            }
                            if (isLocalVisualDocImage(srcStr)) {
                              return (
                                <button
                                  type="button"
                                  className={styles.docFigureBtn}
                                  onClick={() => setLightbox({ src: srcStr, title: alt || primaryDoc?.title || "Schéma" })}
                                  title="Cliquer pour agrandir"
                                >
                                  <img src={srcStr} alt={alt || "Schéma du document"} className={styles.docFigureImg} />
                                </button>
                              );
                            }
                            return <img src={srcStr} alt={alt || ""} className={styles.docFigureImg} />;
                          },
                          pre: ({ children }) => {
                            const child = Array.isArray(children) ? children[0] : children;
                            const props = (isValidElement(child) ? child.props : {}) as { className?: string; children?: ReactNode };
                            const interactive = interactiveKindFromClass(props.className);
                            if (interactive) {
                              return (
                                <ChatInteractiveBlock
                                  kind={interactive}
                                  source={String(props.children ?? "")}
                                  streaming={isMsgStreaming}
                                  onRegenerate={working ? undefined : (p) => void onSendText(p)}
                                />
                              );
                            }
                            const diagram = extractDiagramFromPreChildren(children);
                            if (diagram) {
                              return (
                                <ChatDiagramBlock
                                  kind={diagram.kind}
                                  source={diagram.source}
                                  streaming={isMsgStreaming}
                                  compact
                                  onSendPrompt={working ? undefined : (p) => void onSendText(p)}
                                />
                              );
                            }
                            return <pre>{children}</pre>;
                          },
                        }}
                      >
                        {hasVisualDocs
                          ? linkifyPageCitations(
                              prepareStreamingVisualMarkdown(normalizeMathMarkdown(msg.content), isMsgStreaming),
                              activeVisualDocs,
                            )
                          : normalizeMathMarkdown(msg.content)}
                      </ReactMarkdown>
                    </div>
                  ) : isMsgStreaming ? (
                    <div className={styles.thinkingLine} role="status" aria-live="polite">
                      <LoaderCircle size={17} className="spin" />
                      <span>Réflexion en cours…</span>
                    </div>
                  ) : null}
                </article>
              );
            })}
            <div ref={bottomRef} />
          </div>
        )}

        {showScrollBottom && (
          <button type="button" className={styles.scrollBottomBtn} onClick={scrollToBottom}>
            <ArrowDown size={14} />
            <span>Dernier message</span>
          </button>
        )}
      </div>

      {/* Erreur micro / transcription explicite */}
      {errorText && (
        <div className={styles.errorBanner} role="alert">
          <span>{errorText}</span>
          <button
            type="button"
            className={styles.errorDismissBtn}
            onClick={() => setErrorText(null)}
            aria-label="Fermer l'alerte"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* Dock inférieur : Micro SVG animé façon Jarvis + contrôles */}
      <footer className={styles.dock}>
        <div className={styles.dockStage}>
          <div className={styles.dockSideLeft}>
            <button
              type="button"
              className={`${styles.pillBtn} ${autoSendVoice ? styles.pillBtnActive : ""}`}
              onClick={() => setAutoSendVoice((prev) => !prev)}
              aria-pressed={autoSendVoice}
              title={
                autoSendVoice
                  ? "Envoi automatique dès la fin de la dictée vocale"
                  : "Insérer la dictée dans le champ texte pour relire avant d'envoyer"
              }
            >
              <SendHorizontal size={13} />
              <span>{autoSendVoice ? "Envoi auto : ON" : "Relire avant envoi"}</span>
            </button>
          </div>

          <div className={styles.statusCluster}>
            <FocusMicReactor
              phase={effectivePhase}
              audioLevel={audioLevel}
              disabled={recordPhase === "transcribing" || (!sttEnabled && !isStreaming)}
              ariaLabel={reactorTitle}
              title={reactorTitle}
              onClick={handleReactorClick}
            />
            <span
              className={`${styles.statusText} ${recordPhase === "recording" ? styles.statusTextRecording : ""}`}
              role="status"
              aria-live="polite"
            >
              {recordPhase === "recording" && <span className={styles.recLiveDot} aria-hidden="true" />}
              <span>{statusLabel}</span>
            </span>
          </div>

          <div className={styles.dockSideRight}>
            {recordPhase === "recording" && (
              <button type="button" className={styles.cancelRecBtn} onClick={cancelRecording}>
                <X size={13} />
                <span>Annuler</span>
              </button>
            )}
            {isStreaming && recordPhase === "idle" && (
              <button type="button" className={styles.stopStreamBtn} onClick={onStopStream}>
                <Square size={12} fill="currentColor" />
                <span>Arrêter</span>
              </button>
            )}
          </div>
        </div>

        {/* Proposition si une question similaire existe déjà sur ce document */}
        {pendingQaPrompt && (
          <div
            role="region"
            aria-label="Question similaire déjà posée sur ce document"
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 8,
              padding: "12px 16px",
              marginBottom: 10,
              borderRadius: "var(--radius-md, 12px)",
              border: "1px solid var(--accent-border)",
              background: "var(--accent-soft)",
              color: "var(--ink-primary)",
              fontSize: 14,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <strong>
                Une question similaire avait déjà été posée
                {typeof pendingQaPrompt.match.score === "number"
                  ? ` (${Math.round(pendingQaPrompt.match.score * 100)} %)`
                  : ""}
                {" :"}
              </strong>
              {onDismissQaPrompt && (
                <button
                  type="button"
                  onClick={onDismissQaPrompt}
                  aria-label="Fermer la proposition"
                  style={{ border: "none", background: "transparent", color: "var(--ink-muted)", cursor: "pointer", padding: 2 }}
                >
                  <X size={14} />
                </button>
              )}
            </div>
            <div style={{ fontStyle: "italic", color: "var(--ink-secondary)" }}>
              « {pendingQaPrompt.match.question} »
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={{ fontSize: 13, color: "var(--ink-secondary)" }}>Voulez-vous voir la réponse ?</span>
              {onAcceptQaPrompt && (
                <button
                  type="button"
                  className={`${styles.pillBtn} ${styles.pillBtnActive}`}
                  onClick={() => void onAcceptQaPrompt()}
                  disabled={working}
                >
                  <span>Oui, voir la réponse</span>
                </button>
              )}
              {onDeclineQaPrompt && (
                <button
                  type="button"
                  className={styles.pillBtn}
                  onClick={() => void onDeclineQaPrompt()}
                  disabled={working}
                >
                  <span>Non, demander à l&apos;IA</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Saisie clavier rapide complémentaire */}
        <form className={styles.textForm} onSubmit={handleTextSubmit}>
          <input
            ref={inputRef}
            type="text"
            className={styles.textInput}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              primaryDoc
                ? `Ou posez votre question au clavier sur « ${primaryDoc.title} »…`
                : "Ou écrivez votre réponse ici…"
            }
            disabled={working || isStreaming}
            aria-label="Écrire un message dans le mode discussion plein écran"
          />
          <button
            type="submit"
            className={styles.sendPillBtn}
            disabled={!draft.trim() || working || isStreaming}
            aria-label="Envoyer le message"
            title="Envoyer"
          >
            <ArrowUp size={18} />
          </button>
        </form>
      </footer>

      {lightbox && (
        <div
          className={styles.lightbox}
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.title}
          onClick={() => setLightbox(null)}
        >
          <div className={styles.lightboxCard} onClick={(e) => e.stopPropagation()}>
            <div className={styles.lightboxHead}>
              <strong>{lightbox.title}</strong>
              <button type="button" className={styles.closeBtn} onClick={() => setLightbox(null)}>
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
