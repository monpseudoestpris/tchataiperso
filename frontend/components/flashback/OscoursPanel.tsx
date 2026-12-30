"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  HelpCircle,
  Image as ImageIcon,
  Layers,
  LifeBuoy,
  Lightbulb,
  Loader2,
  MessageCircleQuestion,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  OSCOURS_UNIVERSE_OPTIONS,
  askOscoursStepQuestion,
  buildOscoursSpeechText,
  createOscoursSession,
  deleteOscoursSession,
  exportOscoursToFsrs,
  generateOscoursStepIllustration,
  listThemeOscoursSessions,
  requestSimplerOscoursStep,
  updateOscoursProgress,
  type OscoursAnalogyUniverse,
  type OscoursContextualTrigger,
  type OscoursEntryMode,
  type OscoursSessionDto,
  type OscoursSourceOrigin,
  type OscoursStep,
} from "@/lib/flashback/oscoursApi";
import {
  backgroundJobsStore,
  taskKeys,
  useBackgroundTask,
} from "@/lib/flashback/backgroundJobsStore";
import {
  findMatchingOscoursSession,
  pickInitialOscoursSession,
  readLastOscoursSessionId,
  readOscoursUiDraft,
  writeLastOscoursSessionId,
  writeOscoursUiDraft,
} from "@/lib/flashback/oscoursPersistence";
import { safeGetStorageItem, safeSetStorageItem } from "@/lib/safe-storage";
import { synthesizeSpeech } from "@/lib/voice-api";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import { SmartMathContent } from "./RichMarkdownMath";
import { OscoursAnalogyMappingCard } from "./OscoursAnalogyMappingCard";
import { OscoursDiagnosticCard } from "./OscoursDiagnosticCard";
import oStyles from "./OscoursPanel.module.css";
import styles from "./StudioShell.module.css";

const OSCOURS_AUTOSPEAK_KEY = "clair_oscours_autospeak_v1";

export interface OscoursPanelProps {
  themeId: string;
  themeTitle: string;
  pendingTrigger?: OscoursContextualTrigger | null;
  onTriggerConsumed?: () => void;
  onLaunchDiscoveryQuiz?: (topic: string) => void;
  onReturnToOrigin?: (origin: OscoursSourceOrigin) => void;
  onError: (msg: string) => void;
}

export function OscoursPanel(props: OscoursPanelProps) {
  return <OscoursPanelScoped key={props.themeId} {...props} />;
}

function OscoursPanelScoped({
  themeId,
  themeTitle,
  pendingTrigger = null,
  onTriggerConsumed,
  onLaunchDiscoveryQuiz,
  onReturnToOrigin,
  onError,
}: OscoursPanelProps) {
  const [sessions, setSessions] = useState<OscoursSessionDto[]>([]);
  const [suggestedTopics, setSuggestedTopics] = useState<string[]>([]);
  const [activeSession, setActiveSession] = useState<OscoursSessionDto | null>(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [showSummary, setShowSummary] = useState(false);

  const [loadingList, setLoadingList] = useState(true);
  const [exportBusy, setExportBusy] = useState(false);

  const initialDraft = readOscoursUiDraft(themeId);
  const [customTopic, setCustomTopic] = useState(() => initialDraft.customTopic);
  const [selectedUniverse, setSelectedUniverse] = useState<OscoursAnalogyUniverse>(
    () => initialDraft.selectedUniverse,
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const [askDraft, setAskDraft] = useState(() => initialDraft.askDraft);
  const [selectedMicroChoice, setSelectedMicroChoice] = useState<Record<string, number>>(
    () => initialDraft.selectedMicroChoice,
  );
  const [notice, setNotice] = useState<string | null>(null);

  const genTaskKey = taskKeys.oscoursGenerate(themeId);
  const genTask = useBackgroundTask<OscoursSessionDto>(genTaskKey);
  const generating = genTask.status === "running";

  const currentImgTaskKey = activeSession
    ? taskKeys.oscoursIllustration(activeSession.id, stepIdx, themeId)
    : "__oscours_img_idle__";
  const currentImgTask = useBackgroundTask<OscoursSessionDto>(currentImgTaskKey);
  const isCurrentImgLoading = Boolean(activeSession && currentImgTask.status === "running");
  const isCurrentImgFailed = Boolean(activeSession && currentImgTask.status === "error");

  const currentSimplerTaskKey = activeSession
    ? taskKeys.oscoursSimpler(activeSession.id, stepIdx, themeId)
    : "__oscours_simpler_idle__";
  const currentSimplerTask = useBackgroundTask<OscoursSessionDto>(currentSimplerTaskKey);
  const simplerBusy = Boolean(activeSession && currentSimplerTask.status === "running");

  const currentAskTaskKey = activeSession
    ? taskKeys.oscoursAsk(activeSession.id, stepIdx, themeId)
    : "__oscours_ask_idle__";
  const currentAskTask = useBackgroundTask<OscoursSessionDto>(currentAskTaskKey);
  const askBusy = Boolean(activeSession && currentAskTask.status === "running");

  const [ttsState, setTtsState] = useState<"idle" | "loading" | "playing">("idle");
  const [autoSpeak, setAutoSpeak] = useState<boolean>(
    () => safeGetStorageItem(OSCOURS_AUTOSPEAK_KEY) === "1",
  );
  const { isOffline } = useOfflineMode();
  const ttsAbortRef = useRef<AbortController | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const lastConsumedNonceRef = useRef<number>(0);
  const lastAppliedGenRevRef = useRef<number>(genTask.revision);
  const lastAppliedImgTokenRef = useRef<string>(`${currentImgTaskKey}:${currentImgTask.revision}`);
  const lastAppliedSimplerTokenRef = useRef<string>(
    `${currentSimplerTaskKey}:${currentSimplerTask.revision}`,
  );
  const lastAppliedAskTokenRef = useRef<string>(`${currentAskTaskKey}:${currentAskTask.revision}`);
  const hasPendingTriggerRef = useRef<boolean>(Boolean(pendingTrigger));
  const ensureStepIllustrationRef = useRef<
    (sessionId: string, targetIdx: number, force?: boolean) => void
  >(() => {});

  useEffect(() => {
    writeOscoursUiDraft(themeId, {
      customTopic,
      selectedUniverse,
      selectedMicroChoice,
      askDraft,
    });
  }, [askDraft, customTopic, selectedMicroChoice, selectedUniverse, themeId]);

  useEffect(() => {
    hasPendingTriggerRef.current = Boolean(pendingTrigger);
  }, [pendingTrigger]);

  const stopSpeech = useCallback(() => {
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setTtsState("idle");
  }, []);

  useEffect(() => {
    return () => {
      stopSpeech();
    };
  }, [stopSpeech]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    listThemeOscoursSessions(themeId, controller.signal)
      .then((data) => {
        if (!active) return;
        setSessions(data.sessions);
        setSuggestedTopics(data.suggested_topics);
        if (!hasPendingTriggerRef.current && data.sessions.length > 0) {
          const initial = pickInitialOscoursSession(
            data.sessions,
            readLastOscoursSessionId(themeId),
          );
          if (initial) {
            const targetIdx = Math.max(
              0,
              Math.min(initial.current_step_index, Math.max(0, initial.steps.length - 1)),
            );
            setActiveSession((prev) => prev ?? initial);
            setStepIdx(targetIdx);
            setShowSummary(initial.status === "completed");
            writeLastOscoursSessionId(themeId, initial.id);
            const step = initial.steps[targetIdx] ?? null;
            if (initial.status !== "completed" && step && !step.image_url) {
              ensureStepIllustrationRef.current(initial.id, targetIdx, false);
            }
          }
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        if ((err as Error).name !== "AbortError") {
          onError(err instanceof Error ? err.message : "Erreur lors du chargement d'Oscours.");
        }
      })
      .finally(() => {
        if (active) {
          setLoadingList(false);
        }
      });
    return () => {
      active = false;
      controller.abort();
      stopSpeech();
    };
  }, [onError, stopSpeech, themeId]);

  const speakStep = useCallback(
    async (step: OscoursStep | null, silentAutoplay = false) => {
      if (!step || isOffline) {
        return;
      }
      stopSpeech();
      const speechText = buildOscoursSpeechText(step);
      if (!speechText) {
        return;
      }
      setTtsState("loading");
      const controller = new AbortController();
      ttsAbortRef.current = controller;
      try {
        const blob = await synthesizeSpeech(speechText, undefined, undefined, controller.signal);
        if (controller.signal.aborted) {
          return;
        }
        const url = URL.createObjectURL(blob);
        audioUrlRef.current = url;
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.onended = () => stopSpeech();
        audio.onerror = () => stopSpeech();
        setTtsState("playing");
        await audio.play();
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          stopSpeech();
          if (!silentAutoplay) {
            onError("Lecture audio indisponible pour le moment.");
          }
        }
      }
    },
    [isOffline, onError, stopSpeech],
  );

  const ensureStepIllustration = useCallback(
    (sessionId: string, targetIdx: number, force = false) => {
      if (isOffline) {
        return;
      }
      const imgTaskKey = taskKeys.oscoursIllustration(sessionId, targetIdx, themeId);
      if (force) {
        backgroundJobsStore.cancelTask(imgTaskKey);
      }
      void backgroundJobsStore.runTask<OscoursSessionDto>(
        imgTaskKey,
        () => generateOscoursStepIllustration(sessionId, targetIdx, force),
        {
          preservePreviousData: false,
        },
      );
    },
    [isOffline, themeId],
  );

  useEffect(() => {
    ensureStepIllustrationRef.current = ensureStepIllustration;
  }, [ensureStepIllustration]);

  const handleStartSession = useCallback(
    async (
      entryMode: OscoursEntryMode,
      opts?: {
        sourceOrigin?: OscoursSourceOrigin;
        targetTopic?: string;
        sourceContext?: Record<string, unknown>;
        analogyUniverse?: OscoursAnalogyUniverse;
      },
    ) => {
      if (generating) {
        return;
      }
      stopSpeech();
      setNotice(null);
      await backgroundJobsStore.runTask<OscoursSessionDto>(
        genTaskKey,
        (signal) =>
          createOscoursSession(
            themeId,
            {
              entry_mode: entryMode,
              source_origin: opts?.sourceOrigin ?? "tab",
              target_topic: opts?.targetTopic ?? "",
              source_context: opts?.sourceContext ?? null,
              analogy_universe: opts?.analogyUniverse ?? selectedUniverse,
            },
            signal,
          ),
        {
          preservePreviousData: false,
          onSuccess: (created) => {
            writeLastOscoursSessionId(themeId, created.id);
          },
          onError: (msg) => {
            onError(msg || "Impossible de générer le parcours Oscours.");
          },
        },
      );
    },
    [genTaskKey, generating, onError, selectedUniverse, stopSpeech, themeId],
  );

  useEffect(() => {
    if (
      genTask.status !== "success" ||
      !genTask.data ||
      genTask.revision <= lastAppliedGenRevRef.current
    ) {
      return;
    }
    lastAppliedGenRevRef.current = genTask.revision;
    const created = genTask.data;
    queueMicrotask(() => {
      setSessions((prev) => [created, ...prev.filter((s) => s.id !== created.id)]);
      setActiveSession(created);
      writeLastOscoursSessionId(themeId, created.id);
      setStepIdx(0);
      setShowSummary(false);
      setAskOpen(false);
      setAskDraft("");
      const firstStep = created.steps[0] ?? null;
      if (firstStep && !firstStep.image_url) {
        ensureStepIllustrationRef.current(created.id, 0, false);
      }
      if (autoSpeak && firstStep) {
        void speakStep(firstStep, true);
      }
    });
  }, [autoSpeak, genTask.data, genTask.revision, genTask.status, speakStep, themeId]);

  useEffect(() => {
    const token = `${currentImgTaskKey}:${currentImgTask.revision}`;
    if (
      currentImgTask.status !== "success" ||
      !currentImgTask.data ||
      lastAppliedImgTokenRef.current === token
    ) {
      return;
    }
    lastAppliedImgTokenRef.current = token;
    const updated = currentImgTask.data;
    queueMicrotask(() => {
      setActiveSession((prev) => (prev?.id === updated.id ? updated : prev));
      setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    });
  }, [currentImgTask.data, currentImgTask.revision, currentImgTask.status, currentImgTaskKey]);

  useEffect(() => {
    const token = `${currentSimplerTaskKey}:${currentSimplerTask.revision}`;
    if (
      currentSimplerTask.status !== "success" ||
      !currentSimplerTask.data ||
      lastAppliedSimplerTokenRef.current === token
    ) {
      return;
    }
    lastAppliedSimplerTokenRef.current = token;
    const updated = currentSimplerTask.data;
    queueMicrotask(() => {
      setActiveSession((prev) => (prev?.id === updated.id ? updated : prev));
      setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    });
  }, [
    currentSimplerTask.data,
    currentSimplerTask.revision,
    currentSimplerTask.status,
    currentSimplerTaskKey,
  ]);

  useEffect(() => {
    const token = `${currentAskTaskKey}:${currentAskTask.revision}`;
    if (
      currentAskTask.status !== "success" ||
      !currentAskTask.data ||
      lastAppliedAskTokenRef.current === token
    ) {
      return;
    }
    lastAppliedAskTokenRef.current = token;
    const updated = currentAskTask.data;
    queueMicrotask(() => {
      setActiveSession((prev) => (prev?.id === updated.id ? updated : prev));
      setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      setAskDraft("");
    });
  }, [currentAskTask.data, currentAskTask.revision, currentAskTask.status, currentAskTaskKey]);

  const selectExistingSession = useCallback(
    (sess: OscoursSessionDto) => {
      stopSpeech();
      const targetIdx = Math.max(0, Math.min(sess.current_step_index, Math.max(0, sess.steps.length - 1)));
      setActiveSession(sess);
      writeLastOscoursSessionId(themeId, sess.id);
      setStepIdx(targetIdx);
      setShowSummary(sess.status === "completed");
      setAskOpen(false);
      setNotice(null);
      const step = sess.steps[targetIdx] ?? null;
      if (sess.status !== "completed" && step && !step.image_url) {
        ensureStepIllustration(sess.id, targetIdx, false);
      }
      if (sess.status !== "completed" && autoSpeak && step) {
        void speakStep(step, true);
      }
    },
    [autoSpeak, ensureStepIllustration, speakStep, stopSpeech, themeId],
  );

  useEffect(() => {
    if (loadingList || !pendingTrigger || pendingTrigger.nonce === lastConsumedNonceRef.current) {
      return;
    }
    lastConsumedNonceRef.current = pendingTrigger.nonce;
    const triggerSnapshot = pendingTrigger;
    const existing = findMatchingOscoursSession(sessions, triggerSnapshot);
    onTriggerConsumed?.();
    queueMicrotask(() => {
      if (existing) {
        selectExistingSession(existing);
        setNotice(
          "Parcours déjà enregistré repris. Clique sur « Nouveau déclic » si tu veux en générer un autre.",
        );
        return;
      }
      void handleStartSession("contextual_sos", {
        sourceOrigin: triggerSnapshot.source_origin,
        targetTopic: triggerSnapshot.target_topic,
        sourceContext: triggerSnapshot.source_context,
      });
    });
  }, [handleStartSession, loadingList, onTriggerConsumed, pendingTrigger, selectExistingSession, sessions]);

  const handleDeleteSession = useCallback(
    async (sessionId: string) => {
      try {
        await deleteOscoursSession(sessionId);
        if (readLastOscoursSessionId(themeId) === sessionId) {
          writeLastOscoursSessionId(themeId, null);
        }
        setSessions((prev) => prev.filter((s) => s.id !== sessionId));
        setActiveSession((prev) => {
          if (prev?.id === sessionId) {
            stopSpeech();
            setShowSummary(false);
            return null;
          }
          return prev;
        });
      } catch (err) {
        onError(err instanceof Error ? err.message : "Suppression impossible.");
      }
    },
    [onError, stopSpeech, themeId],
  );

  const currentStep = activeSession?.steps[stepIdx] ?? null;

  // Précharge silencieusement l'illustration de l'étape suivante pour supprimer l'attente au clic
  useEffect(() => {
    if (!activeSession || showSummary || isOffline || !currentStep?.image_url) {
      return;
    }
    const nextIdx = stepIdx + 1;
    const nextStep = activeSession.steps[nextIdx];
    if (nextStep && !nextStep.image_url) {
      ensureStepIllustration(activeSession.id, nextIdx, false);
    }
  }, [activeSession, currentStep?.image_url, ensureStepIllustration, isOffline, showSummary, stepIdx]);

  const jumpToStep = useCallback(
    (targetIdx: number) => {
      if (!activeSession || targetIdx < 0 || targetIdx >= activeSession.steps.length) {
        return;
      }
      stopSpeech();
      setStepIdx(targetIdx);
      setShowSummary(false);
      setAskOpen(false);
      const targetStep = activeSession.steps[targetIdx] ?? null;
      if (targetStep && !targetStep.image_url) {
        ensureStepIllustration(activeSession.id, targetIdx, false);
      }
      if (autoSpeak && targetStep) {
        void speakStep(targetStep, true);
      }
      const sessionId = activeSession.id;
      void updateOscoursProgress(sessionId, {
        current_step_index: targetIdx,
        completed_steps: activeSession.completed_steps,
        mark_completed: activeSession.status === "completed",
      })
        .then((updated) => {
          setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
          setActiveSession((prev) => (prev?.id === updated.id ? updated : prev));
        })
        .catch(() => {
          // Navigation locale conservée même si la sauvegarde réseau échoue ponctuellement
        });
    },
    [activeSession, autoSpeak, ensureStepIllustration, speakStep, stopSpeech],
  );

  const handleToggleSpeech = useCallback(async () => {
    if (!currentStep) {
      return;
    }
    if (ttsState !== "idle") {
      stopSpeech();
      return;
    }
    await speakStep(currentStep, false);
  }, [currentStep, speakStep, stopSpeech, ttsState]);

  const handleAdvanceStep = useCallback(async () => {
    if (!activeSession) {
      return;
    }
    stopSpeech();
    const total = activeSession.steps.length;
    const completedSet = new Set([...activeSession.completed_steps, stepIdx]);
    const nextCompleted = Array.from(completedSet).sort((a, b) => a - b);
    const isLast = stepIdx >= total - 1;
    const nextIdx = isLast ? stepIdx : stepIdx + 1;

    setStepIdx(nextIdx);
    setAskOpen(false);
    if (isLast) {
      setShowSummary(true);
    } else {
      const nextStep = activeSession.steps[nextIdx] ?? null;
      if (nextStep && !nextStep.image_url) {
        ensureStepIllustration(activeSession.id, nextIdx, false);
      }
      if (autoSpeak && nextStep) {
        void speakStep(nextStep, true);
      }
    }

    try {
      const updated = await updateOscoursProgress(activeSession.id, {
        current_step_index: nextIdx,
        completed_steps: nextCompleted,
        mark_completed: isLast,
      });
      setActiveSession(updated);
      setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    } catch (err) {
      onError(err instanceof Error ? err.message : "Progression non sauvegardée.");
    }
  }, [activeSession, autoSpeak, ensureStepIllustration, onError, speakStep, stepIdx, stopSpeech]);

  const handleRequestSimpler = useCallback(
    async (preferredUniverse: OscoursAnalogyUniverse | "" = "") => {
      if (!activeSession || simplerBusy) {
        return;
      }
      setNotice(null);
      const taskKey = taskKeys.oscoursSimpler(activeSession.id, stepIdx, themeId);
      await backgroundJobsStore.runTask<OscoursSessionDto>(
        taskKey,
        () => requestSimplerOscoursStep(activeSession.id, stepIdx, preferredUniverse),
        {
          preservePreviousData: false,
          onError: (msg) => onError(msg || "Impossible de générer une autre analogie."),
        },
      );
    },
    [activeSession, onError, simplerBusy, stepIdx, themeId],
  );

  const handleAskDumbQuestion = useCallback(
    async (ev: React.FormEvent) => {
      ev.preventDefault();
      if (!activeSession || askBusy || !askDraft.trim()) {
        return;
      }
      const questionText = askDraft.trim();
      const taskKey = taskKeys.oscoursAsk(activeSession.id, stepIdx, themeId);
      await backgroundJobsStore.runTask<OscoursSessionDto>(
        taskKey,
        () => askOscoursStepQuestion(activeSession.id, stepIdx, questionText),
        {
          preservePreviousData: false,
          onError: (msg) => onError(msg || "Impossible de répondre à ta question."),
        },
      );
    },
    [activeSession, askBusy, askDraft, onError, stepIdx, themeId],
  );

  const handleExportFsrs = useCallback(async () => {
    if (!activeSession || exportBusy) {
      return;
    }
    setExportBusy(true);
    setNotice(null);
    try {
      const res = await exportOscoursToFsrs(activeSession.id);
      if (res.created_count > 0) {
        setNotice(
          `✓ ${res.created_count} flashcard(s) FSRS ajoutée(s) (${res.skipped_count} déjà présente(s)).`,
        );
      } else {
        setNotice("Toutes les bases de ce parcours sont déjà dans tes Flashcards FSRS.");
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : "Export FSRS impossible.");
    } finally {
      setExportBusy(false);
    }
  }, [activeSession, exportBusy, onError]);

  const progressPct = activeSession
    ? Math.round(((stepIdx + 1) / Math.max(1, activeSession.steps.length)) * 100)
    : 0;

  return (
    <div className={oStyles.scrollViewport}>
      <div className={oStyles.root}>
        {/* En-tête & sélecteur de session */}
        <div
          className={`${oStyles.heroCard} ${activeSession ? oStyles.heroCardCompact : ""}`}
        >
          <div className={oStyles.heroHeader}>
            <div className={oStyles.heroTitleRow}>
              <span className={oStyles.heroIconBadge} aria-hidden="true">
                <LifeBuoy size={19} strokeWidth={2} />
              </span>
              <div>
                <h2 className={oStyles.heroTitle}>Oscours, j&apos;ai rien compris !</h2>
                {!activeSession && (
                  <p className={oStyles.heroSub}>
                    Zéro pression, zéro mur de texte : on reprend <strong>{themeTitle}</strong> une
                    petite idée à la fois, avec des images simples et sans jargon.
                  </p>
                )}
              </div>
            </div>
          {activeSession && (
            <button
              type="button"
              className={styles.btnGhost}
              onClick={() => {
                stopSpeech();
                setActiveSession(null);
                setShowSummary(false);
                setNotice(null);
              }}
            >
              <ArrowLeft size={14} aria-hidden="true" />
              Nouveau déclic
            </button>
          )}
        </div>

        {sessions.length > 0 && (
          <div className={oStyles.sessionsStrip}>
            <span className={oStyles.sectionLabel}>Parcours enregistrés ({sessions.length})</span>
            <div className={oStyles.sessionList}>
              {sessions.map((s) => {
                const isActive = activeSession?.id === s.id;
                return (
                  <div
                    key={s.id}
                    className={`${oStyles.sessionPill} ${isActive ? oStyles.sessionPillActive : ""}`}
                  >
                    <button
                      type="button"
                      className={styles.btnGhost}
                      style={{ padding: "0.14rem 0.38rem", fontSize: "0.76rem" }}
                      onClick={() => selectExistingSession(s)}
                    >
                      {s.status === "completed" ? "✓ " : ""}
                      {s.title}
                    </button>
                    {confirmDeleteId === s.id ? (
                      <span className={oStyles.inlineConfirmDelete} role="alert">
                        <button
                          type="button"
                          className={styles.btnDanger}
                          style={{ padding: "0.12rem 0.42rem", fontSize: "0.72rem" }}
                          onClick={() => {
                            setConfirmDeleteId(null);
                            void handleDeleteSession(s.id);
                          }}
                        >
                          Supprimer
                        </button>
                        <button
                          type="button"
                          className={styles.btnGhost}
                          style={{ padding: "0.12rem 0.36rem", fontSize: "0.72rem" }}
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          Garder
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className={styles.btnGhost}
                        style={{ padding: "0.12rem 0.24rem" }}
                        aria-label={`Supprimer ${s.title}`}
                        onClick={() => setConfirmDeleteId(s.id)}
                      >
                        <Trash2 size={12} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Écran 0 : Accueil apaisé (choix d'univers + départ 1 clic) + Diagnostic repliable en option */}
        {!activeSession && !generating && (
          <>
            <div className={oStyles.universePickerBox}>
              <span className={oStyles.sectionLabel}>
                <Sparkles size={13} aria-hidden="true" />
                Choisis l&apos;univers de ton histoire fil rouge (facultatif)
              </span>
              <div className={oStyles.universeChipRow} role="radiogroup" aria-label="Univers d'analogie">
                {OSCOURS_UNIVERSE_OPTIONS.map((u) => {
                  const active = selectedUniverse === u.id;
                  return (
                    <button
                      key={u.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`${oStyles.topicChip} ${active ? oStyles.topicChipActive : ""}`}
                      onClick={() => setSelectedUniverse(u.id)}
                    >
                      <span aria-hidden="true">{u.emoji}</span> {u.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className={oStyles.entryGrid}>
              <button
                type="button"
                className={oStyles.entryCard}
                disabled={isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                onClick={() => void handleStartSession("from_scratch")}
              >
                <Compass size={18} aria-hidden="true" />
                <span className={oStyles.entryCardTitle}>Je suis largué dès le début</span>
                <span className={oStyles.entryCardDesc}>
                  Une seule histoire concrète en 4 petites briques pour avoir le déclic sans jargon.
                </span>
              </button>

              <button
                type="button"
                className={oStyles.entryCard}
                disabled={isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                onClick={() => void handleStartSession("course_ok_exos_hard")}
              >
                <Lightbulb size={18} aria-hidden="true" />
                <span className={oStyles.entryCardTitle}>Je comprends le cours, pas les exos</span>
                <span className={oStyles.entryCardDesc}>
                  On décortique le 1er réflexe sur un mini-exemple guidé étape par étape.
                </span>
              </button>
            </div>

            <div className={oStyles.conceptBox}>
              <span className={oStyles.sectionLabel}>
                <HelpCircle size={13} aria-hidden="true" />
                Ou cible une notion / un mot / une formule qui te bloque
              </span>
              {suggestedTopics.length > 0 && (
                <div className={oStyles.chipRow}>
                  {suggestedTopics.map((topic) => (
                    <button
                      key={topic}
                      type="button"
                      className={`${oStyles.topicChip} ${
                        customTopic === topic ? oStyles.topicChipActive : ""
                      }`}
                      onClick={() => setCustomTopic(topic)}
                    >
                      {topic}
                    </button>
                  ))}
                </div>
              )}
              <form
                className={oStyles.inlineForm}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (customTopic.trim()) {
                    void handleStartSession("specific_concept", {
                      targetTopic: customTopic.trim(),
                    });
                  }
                }}
              >
                <input
                  type="text"
                  className={oStyles.inlineInput}
                  placeholder={isOffline ? OFFLINE_DISABLED_REASON : "Ex. : « antécédent », « tableau de signes », « dérivée »..."}
                  value={customTopic}
                  disabled={isOffline}
                  maxLength={500}
                  onChange={(e) => setCustomTopic(e.target.value)}
                />
                <button
                  type="submit"
                  className={styles.btnPrimary}
                  disabled={!customTopic.trim() || isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                >
                  <Sparkles size={14} aria-hidden="true" />
                  Débloquer cette notion
                </button>
              </form>
            </div>

            <details className={oStyles.softDetails}>
              <summary className={oStyles.softDetailsSummary}>
                <HelpCircle size={14} aria-hidden="true" />
                Tu ne sais pas où tu bloques ? Faire le mini-quiz diagnostic (4 questions · ~1 min, sans note)
              </summary>
              <div className={oStyles.softDetailsBody}>
                <OscoursDiagnosticCard
                  themeId={themeId}
                  themeTitle={themeTitle}
                  targetTopic={customTopic}
                  isOffline={isOffline}
                  onStartTailoredPath={(entryMode, opts) =>
                    void handleStartSession(entryMode, {
                      sourceOrigin: "tab",
                      targetTopic: opts.targetTopic,
                      sourceContext: opts.sourceContext,
                    })
                  }
                  onLaunchDiscoveryQuiz={onLaunchDiscoveryQuiz}
                  onReturnToOrigin={onReturnToOrigin}
                  onError={onError}
                />
              </div>
            </details>
          </>
        )}
      </div>

      {loadingList && !activeSession && !generating && (
        <div className={oStyles.loadingHero}>
          <Loader2 size={22} className="animate-spin" aria-hidden="true" />
          <span>Chargement de tes parcours Oscours…</span>
        </div>
      )}

      {generating && (
        <div className={oStyles.loadingHero}>
          <Loader2 size={24} className="animate-spin" aria-hidden="true" />
          <strong>On construit ton histoire fil rouge sur mesure…</strong>
          <span style={{ fontSize: "0.84rem", color: "var(--ink-secondary)" }}>
            Découpage en 4 briques simples, correspondances Image ↔ Cours et mémos mentaux.
          </span>
          <button
            type="button"
            className={styles.btnGhost}
            onClick={() => {
              backgroundJobsStore.cancelTask(genTaskKey);
            }}
          >
            Annuler
          </button>
        </div>
      )}

      {notice && <div className={oStyles.noticeOk}>{notice}</div>}

      {/* Vue Étape pas-à-pas */}
      {activeSession && !generating && !showSummary && currentStep && (
        <div className={oStyles.stepCard}>
          <div className={oStyles.stepTopBar}>
            <div>
              <div className={oStyles.stepMetaRow}>
                <span className={`${oStyles.stepCounter} tabular-nums`}>
                  Brique {stepIdx + 1} / {activeSession.steps.length}
                </span>
                {activeSession.analogy_universe_label && (
                  <span className={oStyles.universeBadge}>
                    <Sparkles size={11} aria-hidden="true" />
                    Fil rouge : {activeSession.analogy_universe_label}
                  </span>
                )}
              </div>
              <h3 className={oStyles.stepHeading}>{currentStep.title}</h3>
            </div>
            <div className={oStyles.actionGroup}>
              <button
                type="button"
                className={`${styles.btnSecondary} ${ttsState === "playing" ? oStyles.voiceActiveBtn : ""}`}
                style={{ padding: "0.4rem 0.85rem", fontSize: "0.88rem" }}
                disabled={isOffline && ttsState !== "playing"}
                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                onClick={() => void handleToggleSpeech()}
              >
                {ttsState === "loading" ? (
                  <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                ) : ttsState === "playing" ? (
                  <VolumeX size={15} aria-hidden="true" />
                ) : (
                  <Volume2 size={15} aria-hidden="true" />
                )}
                {ttsState === "playing" ? "Arrêter la voix" : "Écouter"}
              </button>
              <button
                type="button"
                className={`${styles.btnGhost} ${autoSpeak ? oStyles.voiceActiveBtn : ""}`}
                style={{ padding: "0.38rem 0.72rem", fontSize: "0.8rem" }}
                aria-pressed={autoSpeak}
                onClick={() => {
                  const next = !autoSpeak;
                  setAutoSpeak(next);
                  safeSetStorageItem(OSCOURS_AUTOSPEAK_KEY, next ? "1" : "0");
                  if (!next) {
                    stopSpeech();
                  } else if (currentStep) {
                    void speakStep(currentStep, false);
                  }
                }}
              >
                {autoSpeak ? "Voix auto : ON" : "Voix auto : OFF"}
              </button>
            </div>
          </div>

          <div className={oStyles.stepperRow} role="tablist" aria-label="Navigation directe entre les briques">
            {activeSession.steps.map((st, idx) => {
              const isCurrent = idx === stepIdx;
              const isDone = activeSession.completed_steps.includes(idx);
              return (
                <button
                  key={`step-tab-${idx}`}
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  className={`${oStyles.stepperBtn} ${
                    isCurrent ? oStyles.stepperBtnCurrent : isDone ? oStyles.stepperBtnDone : ""
                  }`}
                  onClick={() => jumpToStep(idx)}
                  title={st.title}
                >
                  <span className="tabular-nums">{isDone && !isCurrent ? "✓" : idx + 1}</span>
                  <span className={oStyles.stepperBtnTitle}>{st.title}</span>
                </button>
              );
            })}
          </div>

          <div className={oStyles.progressTrack} aria-hidden="true">
            <div className={oStyles.progressFill} style={{ width: `${progressPct}%` }} />
          </div>

          {/* 0. Illustration Nano Banana 3 en vedette (16:9) */}
          <div className={oStyles.visualStage}>
            {currentStep.image_url ? (
              <>
                <img
                  src={currentStep.image_url}
                  alt={currentStep.title}
                  className={oStyles.visualImg}
                />
                <button
                  type="button"
                  className={oStyles.visualOverlayBtn}
                  disabled={isCurrentImgLoading || isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                  onClick={() => ensureStepIllustration(activeSession.id, stepIdx, true)}
                >
                  {isCurrentImgLoading ? (
                    <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw size={13} aria-hidden="true" />
                  )}
                  Régénérer l&apos;image
                </button>
              </>
            ) : isCurrentImgLoading ? (
              <div className={oStyles.visualSkeleton}>
                <Loader2 size={24} className="animate-spin" aria-hidden="true" />
                <span>Nano Banana 3 dessine ton analogie…</span>
              </div>
            ) : (
              <div className={oStyles.visualSkeleton}>
                <ImageIcon size={26} aria-hidden="true" />
                <span>
                  {isCurrentImgFailed
                    ? "L'illustration n'a pas pu être générée."
                    : "Illustration visuelle Nano Banana 3"}
                </span>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  disabled={isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                  onClick={() => ensureStepIllustration(activeSession.id, stepIdx, true)}
                >
                  <Sparkles size={14} aria-hidden="true" />
                  {isCurrentImgFailed ? "Réessayer l'illustration" : "Dessiner cette étape"}
                </button>
              </div>
            )}
          </div>

          {/* 1. Idée choc en gros */}
          <div className={oStyles.coreIdeaBanner}>
            <SmartMathContent text={currentStep.core_idea} />
          </div>

          {/* 2. Analogie fil rouge + Tableau Image ↔ Cours + Mémo mental + Changer d'univers */}
          <div className={oStyles.sectionBlock}>
            <span className={oStyles.sectionLabel}>
              <Lightbulb size={14} aria-hidden="true" />
              L&apos;image simple
            </span>
            <div className={oStyles.analogyText}>
              <SmartMathContent text={currentStep.analogy_markdown} />
            </div>
            <OscoursAnalogyMappingCard
              analogyMap={currentStep.analogy_map ?? []}
              analogyLimit={currentStep.analogy_limit}
              memoryHook={currentStep.memory_hook}
              simplerBusy={simplerBusy}
              simplerCount={currentStep.simpler_versions.length}
              isOffline={isOffline}
              onRequestUniverse={(u) => void handleRequestSimpler(u)}
            />
            {currentStep.diagram_markdown && (
              <SmartMathContent text={currentStep.diagram_markdown} />
            )}
          </div>

          {/* Alternatives "Encore plus simple" */}
          {currentStep.simpler_versions.length > 0 && (
            <div className={oStyles.sectionBlock}>
              {currentStep.simpler_versions.map((alt, idx) => (
                <div key={`${alt.angle_label}-${idx}`} className={oStyles.simplerBox}>
                  <strong style={{ fontSize: "0.84rem" }}>
                    Autre univers · {alt.angle_label}
                  </strong>
                  <SmartMathContent text={alt.explanation_markdown} />
                  {alt.analogy_map && alt.analogy_map.length > 0 && (
                    <div className={oStyles.analogyMapRows}>
                      {alt.analogy_map.map((pair, pIdx) => (
                        <div key={`${pair.image_part}-${pIdx}`} className={oStyles.analogyMapRow}>
                          <span className={oStyles.analogyMapImage}>
                            <SmartMathContent text={pair.image_part} />
                          </span>
                          <span aria-hidden="true">→</span>
                          <span className={oStyles.analogyMapCourse}>
                            <SmartMathContent text={pair.course_concept} />
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {alt.tiny_example && (
                    <div style={{ fontSize: "0.86rem" }}>
                      <strong>Mini-exemple : </strong>
                      <SmartMathContent text={alt.tiny_example} />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* 3. Traducteur de jargon (affiché uniquement s'il complète le tableau Image ↔ Cours) */}
          {currentStep.jargon_items.length > 0 && (
            <div className={oStyles.sectionBlock}>
              <span className={oStyles.sectionLabel}>Traducteur de jargon</span>
              <div className={oStyles.jargonGrid}>
                {currentStep.jargon_items.map((j) => (
                  <div key={j.term} className={oStyles.jargonCard}>
                    <strong>
                      <SmartMathContent text={j.term} />
                    </strong>
                    <span>
                      → <SmartMathContent text={j.simple} />
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 4. Pont vers le vrai cours (repliable pour alléger le scroll) */}
          {currentStep.course_link_markdown && (
            <details className={oStyles.softDetails}>
              <summary className={oStyles.softDetailsSummary}>
                <BookOpen size={13} aria-hidden="true" />
                Voir le lien exact avec ton cours
              </summary>
              <div className={oStyles.courseBridgeBox}>
                <SmartMathContent text={currentStep.course_link_markdown} />
              </div>
            </details>
          )}

          {/* 5. Micro-check doux et facultatif avec rebond analogique si erreur */}
          {currentStep.micro_check && (
            <div className={oStyles.microCheckBox}>
              <span className={oStyles.sectionLabel}>
                Mini-check express dans l&apos;image (facultatif, sans note)
              </span>
              <div style={{ fontSize: "0.9rem", fontWeight: 600 }}>
                <SmartMathContent text={currentStep.micro_check.question} />
              </div>
              <div className={oStyles.microChoices}>
                {currentStep.micro_check.choices.map((ch, cIdx) => {
                  const key = `${activeSession.id}:${stepIdx}`;
                  const picked = selectedMicroChoice[key];
                  const isPicked = picked === cIdx;
                  const isRight = picked !== undefined && cIdx === currentStep.micro_check?.correct_index;
                  const isSoftWrong =
                    isPicked && cIdx !== currentStep.micro_check?.correct_index;
                  return (
                    <button
                      key={`${key}-${cIdx}`}
                      type="button"
                      className={`${oStyles.microChoiceBtn} ${
                        isRight
                          ? oStyles.microChoiceRight
                          : isSoftWrong
                            ? oStyles.microChoiceSoftWrong
                            : ""
                      }`}
                      onClick={() =>
                        setSelectedMicroChoice((prev) => ({ ...prev, [key]: cIdx }))
                      }
                    >
                      <SmartMathContent text={ch} />
                    </button>
                  );
                })}
              </div>
              {selectedMicroChoice[`${activeSession.id}:${stepIdx}`] !== undefined && (
                <div className={oStyles.feedbackPill}>
                  <SmartMathContent text={currentStep.micro_check.gentle_feedback} />
                  {selectedMicroChoice[`${activeSession.id}:${stepIdx}`] !==
                    currentStep.micro_check.correct_index &&
                    currentStep.simpler_versions.length < 4 &&
                    !isOffline && (
                      <div style={{ marginTop: "0.45rem" }}>
                        <button
                          type="button"
                          className={styles.btnGhost}
                          disabled={simplerBusy}
                          onClick={() => void handleRequestSimpler("")}
                        >
                          <RefreshCw size={13} aria-hidden="true" />
                          Voir avec une autre image
                        </button>
                      </div>
                    )}
                </div>
              )}
            </div>
          )}

          {/* 6. Tiroir "Poser une question bête" */}
          {askOpen && (
            <div className={oStyles.dumbQaDrawer}>
              <span className={oStyles.sectionLabel}>
                <MessageCircleQuestion size={13} aria-hidden="true" />
                Il n&apos;y a jamais de question bête
              </span>
              {currentStep.dumb_qa.map((qa, qIdx) => (
                <div key={`${qa.created_at ?? qIdx}`} className={oStyles.qaItem}>
                  <strong>Toi : {qa.question}</strong>
                  <SmartMathContent text={qa.answer_markdown} />
                </div>
              ))}
              <form className={oStyles.inlineForm} onSubmit={(e) => void handleAskDumbQuestion(e)}>
                <input
                  type="text"
                  className={oStyles.inlineInput}
                  placeholder={isOffline ? OFFLINE_DISABLED_REASON : "Demande n'importe quoi sur cette étape (ex. « Pourquoi le signe change ? »)..."}
                  value={askDraft}
                  disabled={isOffline}
                  maxLength={800}
                  onChange={(e) => setAskDraft(e.target.value)}
                />
                <button
                  type="submit"
                  className={styles.btnPrimary}
                  disabled={askBusy || !askDraft.trim() || isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                >
                  {askBusy ? (
                    <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Send size={14} aria-hidden="true" />
                  )}
                  Demander
                </button>
              </form>
            </div>
          )}

          {/* Barre de secours + navigation */}
          <div className={oStyles.stepActionsRow}>
            <div className={oStyles.actionGroup}>
              <button
                type="button"
                className={styles.btnGhost}
                onClick={() => setAskOpen((v) => !v)}
              >
                <MessageCircleQuestion size={14} aria-hidden="true" />
                Poser une question bête ({currentStep.dumb_qa.length})
              </button>
            </div>

            <div className={oStyles.actionGroup}>
              <button
                type="button"
                className={styles.btnGhost}
                disabled={stepIdx === 0}
                onClick={() => jumpToStep(Math.max(0, stepIdx - 1))}
              >
                <ChevronLeft size={15} aria-hidden="true" />
                Précédente
              </button>
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={() => void handleAdvanceStep()}
              >
                {stepIdx >= activeSession.steps.length - 1
                  ? "Voir mes images mentales"
                  : "Étape suivante"}
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Écran de fin : Après le déclic */}
      {activeSession && !generating && showSummary && (
        <div className={oStyles.summaryCard}>
          <div className={oStyles.heroTitleRow}>
            <CheckCircle2 size={22} color="var(--status-ok-ink, #059669)" aria-hidden="true" />
            <h3 className={oStyles.heroTitle}>Bravo, tu viens de débloquer les bases !</h3>
          </div>

          {activeSession.summary_markdown && (
            <SmartMathContent text={activeSession.summary_markdown} />
          )}

          {activeSession.steps.some((st) => Boolean(st.memory_hook)) && (
            <div className={oStyles.sectionBlock}>
              <span className={oStyles.sectionLabel}>
                Tes images mentales à retenir
                {activeSession.analogy_universe_label
                  ? ` · ${activeSession.analogy_universe_label}`
                  : ""}
              </span>
              <div className={oStyles.memoryHooksGrid}>
                {activeSession.steps
                  .filter((st) => Boolean(st.memory_hook))
                  .map((st, idx) => (
                    <div key={`hook-${idx}`} className={oStyles.memoryHookCard}>
                      <strong>
                        {idx + 1}. {st.title}
                      </strong>
                      <span>
                        <SmartMathContent text={st.memory_hook ?? ""} />
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {activeSession.glossary.length > 0 && (
            <div className={oStyles.sectionBlock}>
              <span className={oStyles.sectionLabel}>Ton antisèche zéro-jargon</span>
              <div className={oStyles.jargonGrid}>
                {activeSession.glossary.map((g) => (
                  <div key={g.term} className={oStyles.jargonCard}>
                    <strong>
                      <SmartMathContent text={g.term} />
                    </strong>
                    <span>
                      <SmartMathContent text={g.plain_meaning} />
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className={oStyles.bridgeActions}>
            {onLaunchDiscoveryQuiz && (
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={() =>
                  onLaunchDiscoveryQuiz(activeSession.target_topic || themeTitle)
                }
              >
                <Sparkles size={15} aria-hidden="true" />
                Tester un Quiz Découverte (niveau 2/10)
              </button>
            )}
            <button
              type="button"
              className={styles.btnSecondary}
              disabled={exportBusy}
              onClick={() => void handleExportFsrs()}
            >
              <Layers size={15} aria-hidden="true" />
              {exportBusy ? "Export en cours..." : "Sauver ces bases en Flashcards FSRS"}
            </button>
            {onReturnToOrigin && (
              <button
                type="button"
                className={styles.btnGhost}
                onClick={() => onReturnToOrigin(activeSession.source_origin)}
              >
                <ArrowLeft size={14} aria-hidden="true" />
                {activeSession.source_origin === "quiz"
                  ? "Retourner au Quiz"
                  : activeSession.source_origin === "exercise"
                    ? "Retourner à l'Exercice"
                    : "Retourner au Cours"}
              </button>
            )}
            <button
              type="button"
              className={styles.btnGhost}
              onClick={() => {
                setShowSummary(false);
                setStepIdx(0);
              }}
            >
              Revoir les étapes
            </button>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
