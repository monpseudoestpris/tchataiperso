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
  askOscoursStepQuestion,
  buildOscoursSpeechText,
  createOscoursSession,
  deleteOscoursSession,
  exportOscoursToFsrs,
  listThemeOscoursSessions,
  requestSimplerOscoursStep,
  updateOscoursProgress,
  type OscoursContextualTrigger,
  type OscoursEntryMode,
  type OscoursSessionDto,
  type OscoursSourceOrigin,
} from "@/lib/flashback/oscoursApi";
import { synthesizeSpeech } from "@/lib/voice-api";
import { SmartMathContent } from "./RichMarkdownMath";
import oStyles from "./OscoursPanel.module.css";
import styles from "./StudioShell.module.css";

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
  const [generating, setGenerating] = useState(false);
  const [simplerBusy, setSimplerBusy] = useState(false);
  const [askBusy, setAskBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);

  const [customTopic, setCustomTopic] = useState("");
  const [askOpen, setAskOpen] = useState(false);
  const [askDraft, setAskDraft] = useState("");
  const [selectedMicroChoice, setSelectedMicroChoice] = useState<Record<string, number>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const [ttsState, setTtsState] = useState<"idle" | "loading" | "playing">("idle");
  const ttsAbortRef = useRef<AbortController | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const lastConsumedNonceRef = useRef<number>(0);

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

  useEffect(() => () => stopSpeech(), [stopSpeech]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    listThemeOscoursSessions(themeId, controller.signal)
      .then((data) => {
        if (!active) return;
        setSessions(data.sessions);
        setSuggestedTopics(data.suggested_topics);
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

  const handleStartSession = useCallback(
    async (
      entryMode: OscoursEntryMode,
      opts?: {
        sourceOrigin?: OscoursSourceOrigin;
        targetTopic?: string;
        sourceContext?: Record<string, unknown>;
      },
    ) => {
      if (generating) {
        return;
      }
      stopSpeech();
      setGenerating(true);
      setNotice(null);
      try {
        const created = await createOscoursSession(themeId, {
          entry_mode: entryMode,
          source_origin: opts?.sourceOrigin ?? "tab",
          target_topic: opts?.targetTopic ?? "",
          source_context: opts?.sourceContext ?? null,
        });
        setSessions((prev) => [created, ...prev.filter((s) => s.id !== created.id)]);
        setActiveSession(created);
        setStepIdx(0);
        setShowSummary(false);
        setAskOpen(false);
        setAskDraft("");
      } catch (err) {
        onError(err instanceof Error ? err.message : "Impossible de générer le parcours Oscours.");
      } finally {
        setGenerating(false);
      }
    },
    [generating, onError, stopSpeech, themeId],
  );

  useEffect(() => {
    if (!pendingTrigger || pendingTrigger.nonce === lastConsumedNonceRef.current) {
      return;
    }
    lastConsumedNonceRef.current = pendingTrigger.nonce;
    onTriggerConsumed?.();
    void handleStartSession("contextual_sos", {
      sourceOrigin: pendingTrigger.source_origin,
      targetTopic: pendingTrigger.target_topic,
      sourceContext: pendingTrigger.source_context,
    });
  }, [handleStartSession, onTriggerConsumed, pendingTrigger]);

  const selectExistingSession = useCallback(
    (sess: OscoursSessionDto) => {
      stopSpeech();
      setActiveSession(sess);
      setStepIdx(Math.max(0, Math.min(sess.current_step_index, Math.max(0, sess.steps.length - 1))));
      setShowSummary(sess.status === "completed");
      setAskOpen(false);
      setNotice(null);
    },
    [stopSpeech],
  );

  const handleDeleteSession = useCallback(
    async (sessionId: string) => {
      try {
        await deleteOscoursSession(sessionId);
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
    [onError, stopSpeech],
  );

  const currentStep = activeSession?.steps[stepIdx] ?? null;

  const handleToggleSpeech = useCallback(async () => {
    if (!currentStep) {
      return;
    }
    if (ttsState !== "idle") {
      stopSpeech();
      return;
    }
    const speechText = buildOscoursSpeechText(currentStep);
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
        onError("Lecture audio indisponible pour le moment.");
      }
    }
  }, [currentStep, onError, stopSpeech, ttsState]);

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
  }, [activeSession, onError, stepIdx, stopSpeech]);

  const handleRequestSimpler = useCallback(async () => {
    if (!activeSession || simplerBusy) {
      return;
    }
    setSimplerBusy(true);
    setNotice(null);
    try {
      const updated = await requestSimplerOscoursStep(activeSession.id, stepIdx);
      setActiveSession(updated);
      setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    } catch (err) {
      onError(err instanceof Error ? err.message : "Impossible de générer une autre analogie.");
    } finally {
      setSimplerBusy(false);
    }
  }, [activeSession, onError, simplerBusy, stepIdx]);

  const handleAskDumbQuestion = useCallback(
    async (ev: React.FormEvent) => {
      ev.preventDefault();
      if (!activeSession || askBusy || !askDraft.trim()) {
        return;
      }
      setAskBusy(true);
      try {
        const updated = await askOscoursStepQuestion(activeSession.id, stepIdx, askDraft.trim());
        setActiveSession(updated);
        setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
        setAskDraft("");
      } catch (err) {
        onError(err instanceof Error ? err.message : "Impossible de répondre à ta question.");
      } finally {
        setAskBusy(false);
      }
    },
    [activeSession, askBusy, askDraft, onError, stepIdx],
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
    <div className={oStyles.root}>
      {/* En-tête & sélecteur de session */}
      <div className={oStyles.heroCard}>
        <div className={oStyles.heroHeader}>
          <div className={oStyles.heroTitleRow}>
            <span className={oStyles.heroIconBadge} aria-hidden="true">
              <LifeBuoy size={19} strokeWidth={2} />
            </span>
            <div>
              <h2 className={oStyles.heroTitle}>Oscours, j&apos;ai rien compris !</h2>
              <p className={oStyles.heroSub}>
                Zéro pression, zéro mur de texte : on reprend <strong>{themeTitle}</strong> une petite
                idée à la fois, avec des images simples et sans jargon.
              </p>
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
                    <button
                      type="button"
                      className={styles.btnGhost}
                      style={{ padding: "0.12rem 0.24rem" }}
                      aria-label={`Supprimer ${s.title}`}
                      onClick={() => void handleDeleteSession(s.id)}
                    >
                      <Trash2 size={12} aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Écran 0 : Diagnostic 1-clic quand aucune session active */}
        {!activeSession && !generating && (
          <>
            <div className={oStyles.entryGrid}>
              <button
                type="button"
                className={oStyles.entryCard}
                onClick={() => void handleStartSession("from_scratch")}
              >
                <Compass size={18} aria-hidden="true" />
                <span className={oStyles.entryCardTitle}>Je suis largué dès le début</span>
                <span className={oStyles.entryCardDesc}>
                  On repart des prérequis oubliés et de l&apos;idée de fond en français tout simple.
                </span>
              </button>

              <button
                type="button"
                className={oStyles.entryCard}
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
                  placeholder="Ex. : « antécédent », « tableau de signes », « dérivée »..."
                  value={customTopic}
                  maxLength={500}
                  onChange={(e) => setCustomTopic(e.target.value)}
                />
                <button
                  type="submit"
                  className={styles.btnPrimary}
                  disabled={!customTopic.trim()}
                >
                  <Sparkles size={14} aria-hidden="true" />
                  Débloquer cette notion
                </button>
              </form>
            </div>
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
          <strong>On prépare ton parcours « Déclic » sur mesure…</strong>
          <span style={{ fontSize: "0.84rem", color: "var(--ink-secondary)" }}>
            Découpage en briques ultra-simples, analogies concrètes et traducteur de jargon.
          </span>
        </div>
      )}

      {notice && <div className={oStyles.noticeOk}>{notice}</div>}

      {/* Vue Étape pas-à-pas */}
      {activeSession && !generating && !showSummary && currentStep && (
        <div className={oStyles.stepCard}>
          <div className={oStyles.stepTopBar}>
            <span className="tabular-nums" style={{ fontSize: "0.84rem", fontWeight: 700 }}>
              Brique {stepIdx + 1} / {activeSession.steps.length} · {currentStep.title}
            </span>
            <div className={oStyles.actionGroup}>
              <button
                type="button"
                className={styles.btnGhost}
                style={{ padding: "0.28rem 0.6rem", fontSize: "0.78rem" }}
                onClick={() => void handleToggleSpeech()}
              >
                {ttsState === "loading" ? (
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                ) : ttsState === "playing" ? (
                  <VolumeX size={14} aria-hidden="true" />
                ) : (
                  <Volume2 size={14} aria-hidden="true" />
                )}
                {ttsState === "playing" ? "Arrêter l'audio" : "Écouter l'étape"}
              </button>
            </div>
          </div>

          <div className={oStyles.progressTrack} aria-hidden="true">
            <div className={oStyles.progressFill} style={{ width: `${progressPct}%` }} />
          </div>

          {/* 1. Idée en 1 phrase */}
          <div className={oStyles.coreIdeaBanner}>
            <SmartMathContent text={currentStep.core_idea} />
          </div>

          {/* 2. Analogie concrète + Schéma vectoriel */}
          <div className={oStyles.sectionBlock}>
            <span className={oStyles.sectionLabel}>
              <Lightbulb size={13} aria-hidden="true" />
              Image concrète (zéro jargon)
            </span>
            <SmartMathContent text={currentStep.analogy_markdown} />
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
                    Encore plus simple · {alt.angle_label}
                  </strong>
                  <SmartMathContent text={alt.explanation_markdown} />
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

          {/* 3. Traducteur de jargon */}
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

          {/* 4. Pont vers le vrai cours */}
          {currentStep.course_link_markdown && (
            <div className={oStyles.sectionBlock}>
              <span className={oStyles.sectionLabel}>
                <BookOpen size={13} aria-hidden="true" />
                Le lien avec ton cours
              </span>
              <div className={oStyles.courseBridgeBox}>
                <SmartMathContent text={currentStep.course_link_markdown} />
              </div>
            </div>
          )}

          {/* 5. Micro-check doux et facultatif */}
          {currentStep.micro_check && (
            <div className={oStyles.microCheckBox}>
              <span className={oStyles.sectionLabel}>
                Mini-check express (facultatif, sans note)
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
                  placeholder="Demande n'importe quoi sur cette étape (ex. « Pourquoi le signe change ? »)..."
                  value={askDraft}
                  maxLength={800}
                  onChange={(e) => setAskDraft(e.target.value)}
                />
                <button
                  type="submit"
                  className={styles.btnPrimary}
                  disabled={askBusy || !askDraft.trim()}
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
                className={styles.btnSecondary}
                disabled={simplerBusy || currentStep.simpler_versions.length >= 4}
                onClick={() => void handleRequestSimpler()}
              >
                {simplerBusy ? (
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw size={14} aria-hidden="true" />
                )}
                Encore plus simple / Autre analogie
              </button>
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
                onClick={() => {
                  stopSpeech();
                  setStepIdx((prev) => Math.max(0, prev - 1));
                  setAskOpen(false);
                }}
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
                  ? "Terminer & voir mon déclic"
                  : "J'ai le déclic, suite"}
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
  );
}
