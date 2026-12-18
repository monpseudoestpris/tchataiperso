"use client";

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  ArrowRight,
  Award,
  CheckCircle2,
  Eye,
  FileText,
  Layers,
  Lightbulb,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  backgroundJobsStore,
  taskKeys,
  useBackgroundTask,
} from "@/lib/flashback/backgroundJobsStore";
import {
  COMMENTARY_EXERCISE_MODES,
  completeCommentarySession,
  createCommentarySession,
  createFlashcardsFromCommentary,
  deleteCommentarySession,
  DIFFICULTY_PRESETS,
  getCommentarySession,
  getDifficultyPreset,
  listCommentarySessions,
  proposeCommentaryTopics,
  requestCommentaryAssist,
  submitCommentaryReply,
  type CommentaryExerciseMode,
  type CommentaryMediaType,
  type CommentarySessionDto,
  type CommentarySessionSummaryDto,
  type CommentaryTopicDto,
  type CommentaryTurnDto,
} from "@/lib/flashback/commentaryApi";
import { AccessibleDialog } from "./AccessibleDialog";
import cStyles from "./CommentaryLab.module.css";
import { CommentaryDocumentCard } from "./CommentaryDocumentCard";
import { formatHistoryDate } from "./GenerationHistoryPicker";
import { RichMarkdownMath } from "./RichMarkdownMath";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import styles from "./StudioShell.module.css";

const MEDIA_LABELS: Record<CommentaryMediaType, string> = {
  text: "Texte",
  chart: "Courbe",
  table: "Tableau",
  image: "Image",
};

function getQuestionProgressState(
  turns: readonly CommentaryTurnDto[],
): "pending" | "in_progress" | "validated" {
  let hasUser = false;
  for (const t of turns) {
    if (t.role === "user") {
      hasUser = true;
    }
    if (t.role === "assistant" && t.status === "validated") {
      return "validated";
    }
  }
  return hasUser ? "in_progress" : "pending";
}

function readCommentaryDraft(storageId: string | null): string {
  if (!storageId || typeof window === "undefined") {
    return "";
  }
  try {
    return window.sessionStorage.getItem(storageId) ?? "";
  } catch {
    return "";
  }
}

export function CommentaryLab({
  themeId,
  onError,
}: {
  themeId: string;
  onError: (msg: string) => void;
}) {
  return <CommentaryLabScoped key={themeId} themeId={themeId} onError={onError} />;
}

function CommentaryLabScoped({
  themeId,
  onError,
}: {
  themeId: string;
  onError: (msg: string) => void;
}) {
  const [sessions, setSessions] = useState<CommentarySessionSummaryDto[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const [activeSession, setActiveSession] = useState<CommentarySessionDto | null>(null);
  const [showDossierOnEval, setShowDossierOnEval] = useState(false);

  // Configuration d'un nouveau commentaire (étape 1)
  const [exerciseMode, setExerciseMode] = useState<CommentaryExerciseMode>("corpus_commentary");
  const [difficultyLevel, setDifficultyLevel] = useState<number>(3);
  const [docCount, setDocCount] = useState<number>(2);
  const [questionCount, setQuestionCount] = useState<number>(3);
  const [focusInput, setFocusInput] = useState<string>("");
  const [customSubject, setCustomSubject] = useState<string>("");
  const [localTopics, setLocalTopics] = useState<CommentaryTopicDto[] | null>(null);
  const [seenTitles, setSeenTitles] = useState<string[]>([]);
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);

  // Navigation dans la session active
  const [activeDocIndex, setActiveDocIndex] = useState<number>(0);
  const [activeQuestionIndex, setActiveQuestionIndex] = useState<number>(0);
  const [draftState, setDraftState] = useState<{ scope: string | null; value: string }>({
    scope: null,
    value: "",
  });
  const [actionBusy, setActionBusy] = useState<
    null | "reply" | "hint" | "reveal" | "complete" | "flashcards" | "delete"
  >(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [flashcardNotice, setFlashcardNotice] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const deleteDialogTitleId = useId();

  const threadRef = useRef<HTMLDivElement | null>(null);
  const pinnedToBottomRef = useRef(true);
  const consumedSessionRevRef = useRef(0);

  const topicsTaskKey = taskKeys.commentaryTopics(themeId);
  const sessionTaskKey = taskKeys.commentarySession(themeId);
  const topicsTask = useBackgroundTask<{ topics: CommentaryTopicDto[] }>(topicsTaskKey);
  const sessionTask = useBackgroundTask<CommentarySessionDto>(sessionTaskKey);

  const topicsBusy = topicsTask.status === "running";
  const createBusy = sessionTask.status === "running";
  const { isOffline } = useOfflineMode();

  const topics =
    localTopics ?? (topicsTask.status === "success" && topicsTask.data ? topicsTask.data.topics : []);
  const effectiveSelectedTopicId = selectedTopicId ?? topics[0]?.id ?? null;

  const loadHistory = useCallback(
    async (signal?: AbortSignal) => {
      setHistoryLoading(true);
      setHistoryError(null);
      try {
        const list = await listCommentarySessions(themeId, signal);
        setSessions(list);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        const msg =
          err instanceof Error ? err.message : "Impossible de charger l'historique.";
        setHistoryError(msg);
      } finally {
        setHistoryLoading(false);
      }
    },
    [themeId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void listCommentarySessions(themeId, controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) {
          setSessions(list);
          setHistoryLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          return;
        }
        const msg =
          err instanceof Error ? err.message : "Impossible de charger l'historique.";
        setHistoryError(msg);
        setHistoryLoading(false);
      });
    return () => controller.abort();
  }, [themeId]);

  useEffect(() => {
    if (
      sessionTask.status === "success" &&
      sessionTask.data &&
      consumedSessionRevRef.current !== sessionTask.revision
    ) {
      consumedSessionRevRef.current = sessionTask.revision;
      void listCommentarySessions(themeId)
        .then((list) => {
          setSessions(list);
          setHistoryLoading(false);
        })
        .catch(() => undefined);
    }
  }, [sessionTask.status, sessionTask.data, sessionTask.revision, themeId]);

  const activeQuestion =
    activeSession?.questions[
      Math.min(activeQuestionIndex, Math.max(0, (activeSession?.questions.length ?? 1) - 1))
    ] ?? null;

  const draftStorageId =
    activeSession && activeQuestion
      ? `flash2:draft:commentary:${activeSession.id}:${activeQuestion.id}`
      : null;

  const answerDraft =
    draftState.scope === draftStorageId ? draftState.value : readCommentaryDraft(draftStorageId);

  function updateAnswerDraft(next: string) {
    setDraftState({ scope: draftStorageId, value: next });
    if (!draftStorageId || typeof window === "undefined") {
      return;
    }
    try {
      if (next) {
        window.sessionStorage.setItem(draftStorageId, next);
      } else {
        window.sessionStorage.removeItem(draftStorageId);
      }
    } catch {
      // ignore quota errors
    }
  }

  function handleSelectDifficulty(level: number) {
    const preset = getDifficultyPreset(level);
    setDifficultyLevel(preset.level);
    setDocCount(preset.defaultDocs);
    setQuestionCount(preset.defaultQuestions);
  }

  function handleProposeTopics(renew: boolean) {
    if (topicsBusy) {
      return;
    }
    setLocalError(null);
    const exclude = renew ? seenTitles : [];
    const currentFocus = focusInput.trim();
    void backgroundJobsStore.runTask(
      topicsTaskKey,
      async (signal) => {
        const res = await proposeCommentaryTopics(themeId, {
          focusPrompt: currentFocus,
          excludeTitles: exclude,
          exerciseMode,
          signal,
        });
        const mergedSeen = Array.from(
          new Set([...(renew ? seenTitles : []), ...res.topics.map((t) => t.title)]),
        );
        setSeenTitles(mergedSeen);
        setLocalTopics(res.topics);
        setSelectedTopicId(res.topics[0]?.id ?? null);
        return { topics: res.topics };
      },
      {
        onError: (msg) => {
          setLocalError(msg);
          onError(msg);
        },
      },
    );
  }

  const chosenTopic = topics.find((t) => t.id === effectiveSelectedTopicId) ?? null;
  const effectiveSubjectTitle = customSubject.trim() || chosenTopic?.title || "";

  function handleCreateSession() {
    if (createBusy || !effectiveSubjectTitle) {
      return;
    }
    setLocalError(null);
    setFlashcardNotice(null);
    const title = effectiveSubjectTitle;
    const angle = customSubject.trim() ? "" : chosenTopic?.angle ?? "";
    const media = customSubject.trim() ? [] : chosenTopic?.suggested_media ?? [];

    void backgroundJobsStore.runTask(
      sessionTaskKey,
      async (signal) => {
        const created = await createCommentarySession(themeId, {
          subjectTitle: title,
          subjectAngle: angle,
          difficultyLevel,
          docCount,
          questionCount,
          preferredMedia: media,
          exerciseMode,
          signal,
        });
        setActiveSession(created);
        setActiveDocIndex(0);
        setActiveQuestionIndex(0);
        setShowDossierOnEval(false);
        return created;
      },
      {
        onError: (msg) => {
          setLocalError(msg);
          onError(msg);
        },
      },
    );
  }

  async function handleOpenExistingSession(sessionId: string) {
    if (!sessionId) {
      setActiveSession(null);
      return;
    }
    setLocalError(null);
    setFlashcardNotice(null);
    try {
      const full = await getCommentarySession(sessionId);
      setActiveSession(full);
      setActiveDocIndex(0);
      setActiveQuestionIndex(0);
      setShowDossierOnEval(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Impossible d'ouvrir la session.";
      setLocalError(msg);
      onError(msg);
    }
  }

  function scrollThreadIfPinned() {
    const el = threadRef.current;
    if (!el || !pinnedToBottomRef.current) {
      return;
    }
    requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
  }

  async function handleSubmitReply() {
    if (!activeSession || !activeQuestion || actionBusy) {
      return;
    }
    const trimmed = answerDraft.trim();
    if (!trimmed) {
      return;
    }
    setActionBusy("reply");
    setLocalError(null);
    try {
      const res = await submitCommentaryReply(activeSession.id, activeQuestion.id, trimmed);
      setActiveSession(res.session);
      updateAnswerDraft("");
      scrollThreadIfPinned();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erreur lors de l'envoi.";
      setLocalError(msg);
      onError(msg);
    } finally {
      setActionBusy(null);
    }
  }

  async function handleAssist(mode: "hint" | "reveal_answer") {
    if (!activeSession || !activeQuestion || actionBusy) {
      return;
    }
    setActionBusy(mode === "hint" ? "hint" : "reveal");
    setLocalError(null);
    try {
      const res = await requestCommentaryAssist(activeSession.id, activeQuestion.id, mode);
      setActiveSession(res.session);
      scrollThreadIfPinned();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erreur lors de la demande d'aide.";
      setLocalError(msg);
      onError(msg);
    } finally {
      setActionBusy(null);
    }
  }

  async function handleCompleteSession() {
    if (!activeSession || actionBusy) {
      return;
    }
    setActionBusy("complete");
    setLocalError(null);
    try {
      const updated = await completeCommentarySession(activeSession.id);
      setActiveSession(updated);
      setShowDossierOnEval(false);
      await loadHistory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Impossible de finaliser le bilan.";
      setLocalError(msg);
      onError(msg);
    } finally {
      setActionBusy(null);
    }
  }

  async function handleCreateFlashcards() {
    if (!activeSession || actionBusy) {
      return;
    }
    setActionBusy("flashcards");
    setLocalError(null);
    try {
      const res = await createFlashcardsFromCommentary(activeSession.id);
      setFlashcardNotice(
        `${res.created_count} flashcard(s) FSRS ajoutée(s) dans le set « ${res.set_label} ».`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Impossible de créer les flashcards.";
      setLocalError(msg);
      onError(msg);
    } finally {
      setActionBusy(null);
    }
  }

  async function handleConfirmDeleteSession() {
    if (!activeSession || actionBusy) {
      return;
    }
    const targetId = activeSession.id;
    setActionBusy("delete");
    setConfirmDeleteOpen(false);
    setLocalError(null);
    try {
      await deleteCommentarySession(targetId);
      setActiveSession(null);
      await loadHistory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Impossible de supprimer la session.";
      setLocalError(msg);
      onError(msg);
    } finally {
      setActionBusy(null);
    }
  }

  const activePreset = getDifficultyPreset(difficultyLevel);
  const activeDoc =
    activeSession?.documents[
      Math.min(activeDocIndex, Math.max(0, (activeSession?.documents.length ?? 1) - 1))
    ] ?? null;
  const activeTurns =
    activeSession && activeQuestion
      ? activeSession.turns_by_question[activeQuestion.id] ?? []
      : [];
  const hintsUsedOnActive = activeTurns.filter((t) => t.kind === "hint").length;
  const totalHintsOnActive = activeQuestion?.hint_ladder.length ?? 0;

  return (
    <div className={cStyles.commentaryRoot}>
      {/* Barre de navigation et historique */}
      <div className={cStyles.headerBar}>
        <div className={cStyles.headerGroup}>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.35rem",
              fontWeight: 700,
              fontSize: "0.9rem",
              color: "var(--ink-primary)",
            }}
          >
            <FileText size={15} strokeWidth={1.85} aria-hidden="true" />
            Mode Commentaire
          </span>

          <select
            className={styles.selectInput}
            style={{ width: "auto", maxWidth: "340px", padding: "0.36rem 0.65rem", fontSize: "0.82rem" }}
            value={activeSession?.id ?? ""}
            disabled={historyLoading}
            onChange={(e) => void handleOpenExistingSession(e.target.value)}
            aria-label="Historique des commentaires du thème"
          >
            <option value="">
              {historyLoading
                ? "Chargement des sessions…"
                : sessions.length === 0
                  ? "Aucun commentaire enregistré"
                  : `Nouveau / Reprendre (${sessions.length})`}
            </option>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.subject_title.slice(0, 42)} · Niv.{s.difficulty_level} ·{" "}
                {s.status === "completed" && s.score_on_20 !== null
                  ? `${s.score_on_20}/20`
                  : `${s.answered_count}/${s.question_count} q.`}
                {" · "}
                {formatHistoryDate(s.created_at)}
              </option>
            ))}
          </select>
        </div>

        <div className={cStyles.headerGroup}>
          {activeSession && (
            <>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => {
                  setActiveSession(null);
                  setShowDossierOnEval(false);
                }}
              >
                <Plus size={14} strokeWidth={1.8} aria-hidden="true" />
                Nouveau commentaire
              </button>
              <button
                type="button"
                className={styles.btnDanger}
                onClick={() => setConfirmDeleteOpen(true)}
                disabled={actionBusy === "delete"}
              >
                <Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />
                Supprimer
              </button>
            </>
          )}
        </div>
      </div>

      {(localError || historyError) && (
        <div className={cStyles.errorBox} role="alert">
          <span>{localError || historyError}</span>
          <div style={{ display: "inline-flex", gap: "0.4rem" }}>
            {historyError && (
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => void loadHistory()}
              >
                Réessayer
              </button>
            )}
            <button
              type="button"
              className={styles.btnSecondary}
              onClick={() => {
                setLocalError(null);
                setHistoryError(null);
              }}
            >
              Fermer
            </button>
          </div>
        </div>
      )}

      {flashcardNotice && (
        <div className={cStyles.noticeBox} role="status">
          <span>{flashcardNotice}</span>
          <button
            type="button"
            className={styles.btnSecondary}
            onClick={() => setFlashcardNotice(null)}
          >
            OK
          </button>
        </div>
      )}

      {/* VUE 1 : Configuration Difficulté 1-5 + 10 Sujets */}
      {!activeSession && (
        <div className={cStyles.paneScroll}>
          <div className={cStyles.setupCard}>
            <div>
              <h3 style={{ margin: 0, fontSize: "1rem", color: "var(--ink-primary)" }}>
                Format d&apos;entraînement (Professeur Agrégé · toutes matières)
              </h3>
              <p style={{ margin: "0.18rem 0 0", fontSize: "0.82rem", color: "var(--ink-secondary)" }}>
                Choisis un atelier : corpus de 2–3 textes à commenter, rédaction d&apos;introduction, conclusion ou problématique &amp; plan, avec allers-retours guidés et bilan /20.
              </p>
            </div>
            <div className={cStyles.difficultyRow} role="radiogroup" aria-label="Format d'entraînement littéraire et SHS">
              {COMMENTARY_EXERCISE_MODES.map((m) => {
                const selected = exerciseMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`${cStyles.difficultyPill} ${selected ? cStyles.difficultyPillActive : ""}`}
                    onClick={() => {
                      setExerciseMode(m.id);
                      setDocCount(m.defaultDocs);
                      setQuestionCount(m.defaultQuestions);
                    }}
                  >
                    <strong style={{ fontSize: "0.84rem" }}>{m.label}</strong>
                    <span className={cStyles.difficultyMeta}>{m.shortDesc}</span>
                  </button>
                );
              })}
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.6rem", flexWrap: "wrap", marginTop: "0.35rem" }}>
              <div>
                <h3 style={{ margin: 0, fontSize: "1rem", color: "var(--ink-primary)" }}>
                  1. Calibrage de l&apos;épreuve (Difficulté 1 à 5)
                </h3>
                <p style={{ margin: "0.18rem 0 0", fontSize: "0.82rem", color: "var(--ink-secondary)" }}>
                  Posture de l&apos;agent : <strong>{activePreset.postureLabel}</strong> — {activePreset.description}
                </p>
              </div>
            </div>

            <div className={cStyles.difficultyRow} role="radiogroup" aria-label="Niveau de difficulté de 1 à 5">
              {DIFFICULTY_PRESETS.map((preset) => {
                const selected = difficultyLevel === preset.level;
                return (
                  <button
                    key={preset.level}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`${cStyles.difficultyPill} ${selected ? cStyles.difficultyPillActive : ""}`}
                    onClick={() => handleSelectDifficulty(preset.level)}
                  >
                    <strong style={{ fontSize: "0.85rem" }}>{preset.shortLabel}</strong>
                    <span className={cStyles.difficultyMeta}>{preset.postureLabel}</span>
                    <span className={cStyles.difficultyMeta}>
                      {preset.defaultDocs} doc · {preset.defaultQuestions} q.
                    </span>
                  </button>
                );
              })}
            </div>

            <div className={cStyles.controlsRow}>
              <label className={cStyles.controlField}>
                <span>Documents (X)</span>
                <select
                  className={styles.selectInput}
                  style={{ width: "auto", padding: "0.38rem 0.65rem" }}
                  value={docCount}
                  onChange={(e) => setDocCount(Number(e.target.value))}
                >
                  {[1, 2, 3].map((n) => (
                    <option key={n} value={n}>
                      {n} document{n > 1 ? "s" : ""}
                    </option>
                  ))}
                </select>
              </label>

              <label className={cStyles.controlField}>
                <span>Questions (Y)</span>
                <select
                  className={styles.selectInput}
                  style={{ width: "auto", padding: "0.38rem 0.65rem" }}
                  value={questionCount}
                  onChange={(e) => setQuestionCount(Number(e.target.value))}
                >
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <option key={n} value={n}>
                      {n} question{n > 1 ? "s" : ""}
                    </option>
                  ))}
                </select>
              </label>

              <label className={cStyles.controlField} style={{ flex: 1, minWidth: "220px" }}>
                <span>Orientation optionnelle pour l&apos;agent (ex. Baudelaire, cinétique, graphe)</span>
                <input
                  type="text"
                  className={styles.textInput}
                  placeholder="Ex. Poème de Baudelaire, courbe d'absorption, document historique…"
                  value={focusInput}
                  onChange={(e) => setFocusInput(e.target.value)}
                />
              </label>

              <button
                type="button"
                className={styles.btnSecondary}
                disabled={topicsBusy || isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                onClick={() => handleProposeTopics(topics.length > 0)}
              >
                {topicsBusy ? (
                  <Loader2 size={14} className={styles.spin} aria-hidden="true" />
                ) : topics.length > 0 ? (
                  <RefreshCw size={14} strokeWidth={1.8} aria-hidden="true" />
                ) : (
                  <Sparkles size={14} strokeWidth={1.8} aria-hidden="true" />
                )}
                {topicsBusy
                  ? "Recherche de 10 sujets…"
                  : topics.length > 0
                    ? "10 autres sujets"
                    : "Proposer 10 sujets"}
              </button>
            </div>
          </div>

          <div className={cStyles.setupCard}>
            <div>
              <h3 style={{ margin: 0, fontSize: "1rem", color: "var(--ink-primary)" }}>
                Format d&apos;entraînement (Professeur Agrégé · toutes matières)
              </h3>
              <p style={{ margin: "0.18rem 0 0", fontSize: "0.82rem", color: "var(--ink-secondary)" }}>
                Choisis un atelier : corpus de 2–3 textes à commenter, rédaction d&apos;introduction, conclusion ou problématique &amp; plan, avec allers-retours guidés et bilan /20.
              </p>
            </div>
            <div className={cStyles.difficultyRow} role="radiogroup" aria-label="Format d'entraînement littéraire et SHS">
              {COMMENTARY_EXERCISE_MODES.map((m) => {
                const selected = exerciseMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`${cStyles.difficultyPill} ${selected ? cStyles.difficultyPillActive : ""}`}
                    onClick={() => {
                      setExerciseMode(m.id);
                      setDocCount(m.defaultDocs);
                      setQuestionCount(m.defaultQuestions);
                    }}
                  >
                    <strong style={{ fontSize: "0.84rem" }}>{m.label}</strong>
                    <span className={cStyles.difficultyMeta}>{m.shortDesc}</span>
                  </button>
                );
              })}
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.6rem", flexWrap: "wrap", marginTop: "0.35rem" }}>
              <h3 style={{ margin: 0, fontSize: "1rem", color: "var(--ink-primary)" }}>
                2. Choisis un des 10 sujets ou saisis un sujet libre
              </h3>
              <button
                type="button"
                className={styles.btnPrimary}
                disabled={!effectiveSubjectTitle || createBusy || isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                onClick={handleCreateSession}
              >
                {createBusy ? (
                  <Loader2 size={15} className={styles.spin} aria-hidden="true" />
                ) : (
                  <Sparkles size={15} strokeWidth={1.8} aria-hidden="true" />
                )}
                {createBusy
                  ? "Génération du dossier…"
                  : `Générer le dossier (${docCount} doc · ${questionCount} q.)`}
              </button>
            </div>

            <input
              type="text"
              className={styles.textInput}
              placeholder="Ou écris directement ton sujet libre (prioritaire sur la sélection ci-dessous)…"
              value={customSubject}
              onChange={(e) => setCustomSubject(e.target.value)}
              aria-label="Sujet libre de commentaire"
            />

            {topics.length === 0 && !topicsBusy && (
              <div
                style={{
                  padding: "1.1rem",
                  borderRadius: "10px",
                  border: "1px dashed var(--border-strong)",
                  textAlign: "center",
                  color: "var(--ink-secondary)",
                  fontSize: "0.88rem",
                }}
              >
                Clique sur <strong>« Proposer 10 sujets »</strong> pour que l&apos;agent analyse le cours du thème
                et te suggère 10 sujets d&apos;application (textes, courbes, tableaux, images), ou saisis un sujet libre ci-dessus.
              </div>
            )}

            {topics.length > 0 && (
              <div className={cStyles.topicsGrid}>
                {topics.map((topic) => {
                  const isSelected = !customSubject.trim() && effectiveSelectedTopicId === topic.id;
                  return (
                    <button
                      key={topic.id}
                      type="button"
                      className={`${cStyles.topicCard} ${isSelected ? cStyles.topicCardSelected : ""}`}
                      onClick={() => {
                        setCustomSubject("");
                        setSelectedTopicId(topic.id);
                      }}
                    >
                      <div className={cStyles.topicHeader}>
                        <span className={cStyles.topicTag}>{topic.discipline_tag}</span>
                        <span className={cStyles.mediaChipRow}>
                          {topic.suggested_media.map((m) => (
                            <span key={m} className={cStyles.mediaChip}>
                              {MEDIA_LABELS[m]}
                            </span>
                          ))}
                        </span>
                      </div>
                      <strong style={{ fontSize: "0.92rem", lineHeight: 1.3 }}>{topic.title}</strong>
                      <span style={{ fontSize: "0.8rem", color: "var(--ink-secondary)", lineHeight: 1.35 }}>
                        {topic.angle}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* VUE 2 : Bilan final (/20 + critères + corrigé modèle + Pont FSRS) */}
      {activeSession && activeSession.status === "completed" && activeSession.evaluation && !showDossierOnEval && (
        <div className={cStyles.paneScroll}>
          <div className={cStyles.evalCard}>
            <div className={cStyles.scoreBanner}>
              <div>
                <div style={{ fontSize: "0.8rem", color: "var(--ink-muted)" }}>
                  {activeSession.difficulty_label} · {activeSession.doc_count} document(s) · {activeSession.question_count} question(s)
                </div>
                <h3 style={{ margin: "0.2rem 0 0", fontSize: "1.15rem", color: "var(--ink-primary)" }}>
                  {activeSession.subject_title}
                </h3>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "0.85rem", flexWrap: "wrap" }}>
                <span className={cStyles.scoreBig}>
                  {activeSession.evaluation.score_on_20} / 20
                </span>
                <span className={styles.modeChip} style={{ fontVariantNumeric: "tabular-nums" }}>
                  {activeSession.evaluation.score_pct}%
                </span>
              </div>
            </div>

            <div className={cStyles.criteriaGrid}>
              {activeSession.evaluation.criteria.map((crit) => (
                <div key={crit.label} className={cStyles.criterionBox}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.84rem", fontWeight: 600 }}>
                    <span>{crit.label}</span>
                    <span style={{ fontVariantNumeric: "tabular-nums", color: "var(--accent-primary)" }}>
                      {crit.pct}%
                    </span>
                  </div>
                  <div className={cStyles.progressTrack}>
                    <div className={cStyles.progressFill} style={{ width: `${Math.min(100, Math.max(0, crit.pct))}%` }} />
                  </div>
                  <span style={{ fontSize: "0.8rem", color: "var(--ink-secondary)" }}>{crit.comment}</span>
                </div>
              ))}
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.55rem" }}>
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={() => void handleCreateFlashcards()}
                disabled={actionBusy === "flashcards" || isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
              >
                {actionBusy === "flashcards" ? (
                  <Loader2 size={14} className={styles.spin} aria-hidden="true" />
                ) : (
                  <Layers size={14} strokeWidth={1.8} aria-hidden="true" />
                )}
                Créer des Flashcards FSRS sur mes lacunes
              </button>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setShowDossierOnEval(true)}
              >
                <Eye size={14} strokeWidth={1.8} aria-hidden="true" />
                Revoir le dossier & mes échanges
              </button>
            </div>

            <div>
              <h4 style={{ margin: "0 0 0.35rem", fontSize: "0.95rem" }}>Synthèse de l&apos;examinateur</h4>
              <RichMarkdownMath markdown={activeSession.evaluation.overall_feedback_markdown} />
            </div>

            {activeSession.evaluation.missed_notions.length > 0 && (
              <div>
                <h4 style={{ margin: "0 0 0.35rem", fontSize: "0.92rem" }}>Axes & notions à consolider</h4>
                <ul style={{ margin: 0, paddingLeft: "1.2rem", color: "var(--ink-secondary)" }}>
                  {activeSession.evaluation.missed_notions.map((item, idx) => (
                    <li key={`miss-${idx}`}>{item}</li>
                  ))}
                </ul>
              </div>
            )}

            <div>
              <h4 style={{ margin: "0 0 0.45rem", fontSize: "0.95rem" }}>Corrigé modèle rédigé</h4>
              <div
                style={{
                  padding: "0.85rem 1rem",
                  borderRadius: "12px",
                  border: "1px solid var(--border-subtle)",
                  background: "var(--bg-elevated)",
                }}
              >
                <RichMarkdownMath markdown={activeSession.evaluation.full_model_commentary_markdown} />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* VUE 3 : Split-screen Documents à gauche | Dialogue question par question à droite */}
      {activeSession && (activeSession.status !== "completed" || showDossierOnEval) && (
        <div className={cStyles.splitWorkspace}>
          {/* Colonne gauche : Dossier documentaire */}
          <section className={cStyles.pane} aria-label="Dossier documentaire à commenter">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
              <div className={cStyles.stepperRow} role="tablist" aria-label="Documents du dossier">
                {activeSession.documents.map((doc, idx) => (
                  <button
                    key={doc.doc_id}
                    type="button"
                    role="tab"
                    aria-selected={activeDocIndex === idx}
                    className={`${cStyles.stepBtn} ${activeDocIndex === idx ? cStyles.stepBtnActive : ""}`}
                    onClick={() => setActiveDocIndex(idx)}
                  >
                    Doc {idx + 1} · {MEDIA_LABELS[doc.doc_type]}
                  </button>
                ))}
              </div>
              {activeSession.status === "completed" && (
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => setShowDossierOnEval(false)}
                >
                  <Award size={14} strokeWidth={1.8} aria-hidden="true" />
                  Retour au bilan
                </button>
              )}
            </div>

            <div className={cStyles.paneScroll}>
              {activeDoc ? (
                <CommentaryDocumentCard doc={activeDoc} />
              ) : (
                <p style={{ color: "var(--ink-muted)" }}>Aucun document disponible.</p>
              )}
            </div>
          </section>

          {/* Colonne droite : Question active & Fil socratique */}
          <section className={cStyles.pane} aria-label="Questions et dialogue de commentaire">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
              <div className={cStyles.stepperRow} role="tablist" aria-label="Navigation par question">
                {activeSession.questions.map((q, idx) => {
                  const qTurns = activeSession.turns_by_question[q.id] ?? [];
                  const qState = getQuestionProgressState(qTurns);
                  const isCurrent = activeQuestionIndex === idx;
                  const stateClass = isCurrent
                    ? cStyles.stepBtnActive
                    : qState === "validated"
                      ? cStyles.stepBtnDone
                      : qState === "in_progress"
                        ? cStyles.stepBtnProgress
                        : "";
                  return (
                    <button
                      key={q.id}
                      type="button"
                      role="tab"
                      aria-selected={isCurrent}
                      className={`${cStyles.stepBtn} ${stateClass}`}
                      onClick={() => setActiveQuestionIndex(idx)}
                    >
                      Q{q.order}
                    </button>
                  );
                })}
              </div>

              {activeSession.status !== "completed" && (
                <button
                  type="button"
                  className={styles.btnPrimary}
                  onClick={() => void handleCompleteSession()}
                  disabled={actionBusy !== null || isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                >
                  {actionBusy === "complete" ? (
                    <Loader2 size={14} className={styles.spin} aria-hidden="true" />
                  ) : (
                    <Award size={14} strokeWidth={1.8} aria-hidden="true" />
                  )}
                  Terminer & Noter /20
                </button>
              )}
            </div>

            {activeQuestion && (
              <>
                <div
                  style={{
                    padding: "0.65rem 0.78rem",
                    borderRadius: "10px",
                    border: "1px solid var(--border-subtle)",
                    background: "var(--bg-elevated)",
                    flexShrink: 0,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", marginBottom: "0.3rem", flexWrap: "wrap" }}>
                    <span style={{ fontSize: "0.76rem", fontWeight: 700, color: "var(--accent-primary)" }}>
                      Question {activeQuestion.order} / {activeSession.questions.length}
                    </span>
                    {activeQuestion.target_doc_ids.map((did) => {
                      const docIdx = activeSession.documents.findIndex((d) => d.doc_id === did);
                      return (
                        <button
                          key={did}
                          type="button"
                          className={styles.modeChip}
                          onClick={() => {
                            if (docIdx >= 0) {
                              setActiveDocIndex(docIdx);
                            }
                          }}
                          style={{ cursor: "pointer" }}
                        >
                          {docIdx >= 0 ? `Voir Doc ${docIdx + 1}` : did}
                        </button>
                      );
                    })}
                  </div>
                  <RichMarkdownMath markdown={activeQuestion.prompt_markdown} />
                </div>

                <div
                  ref={threadRef}
                  className={cStyles.paneScroll}
                  onScroll={(e) => {
                    const el = e.currentTarget;
                    pinnedToBottomRef.current =
                      el.scrollHeight - el.scrollTop - el.clientHeight < 48;
                  }}
                >
                  {activeTurns.length === 0 ? (
                    <p style={{ margin: "0.4rem 0", fontSize: "0.86rem", color: "var(--ink-secondary)" }}>
                      Rédige ta réponse ci-dessous en citant les documents du dossier. L&apos;agent va commenter
                      tes acquis, relever les manques éventuels et te demander des précisions.
                    </p>
                  ) : (
                    activeTurns.map((turn) => {
                      if (turn.role === "user") {
                        return (
                          <div key={turn.id} className={cStyles.turnBubbleUser}>
                            <div style={{ fontSize: "0.74rem", color: "var(--ink-muted)", marginBottom: "0.2rem" }}>
                              Ta réponse
                            </div>
                            <RichMarkdownMath markdown={turn.content_markdown} />
                          </div>
                        );
                      }

                      if (turn.kind === "hint") {
                        return (
                          <div key={turn.id} className={`${cStyles.turnBubbleAgent} ${cStyles.turnBubbleHint}`}>
                            <strong style={{ fontSize: "0.8rem" }}>
                              Indice {turn.hint_index ?? 1}/{turn.hints_total ?? 1}
                            </strong>
                            <RichMarkdownMath markdown={turn.content_markdown} />
                          </div>
                        );
                      }

                      if (turn.kind === "model_answer") {
                        return (
                          <div key={turn.id} className={cStyles.turnBubbleAgent}>
                            <strong style={{ fontSize: "0.8rem", color: "var(--accent-primary)" }}>
                              Corrigé attendu pour la question {activeQuestion.order}
                            </strong>
                            <RichMarkdownMath markdown={turn.content_markdown} />
                          </div>
                        );
                      }

                      return (
                        <div key={turn.id} className={cStyles.turnBubbleAgent}>
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.4rem", flexWrap: "wrap" }}>
                            <strong style={{ fontSize: "0.8rem", color: "var(--ink-secondary)" }}>
                              Retour de l&apos;examinateur
                            </strong>
                            {turn.status === "validated" && (
                              <span
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "0.25rem",
                                  fontSize: "0.74rem",
                                  padding: "0.14rem 0.5rem",
                                  borderRadius: "999px",
                                  background: "var(--status-ok-bg)",
                                  color: "var(--status-ok-ink)",
                                  border: "1px solid var(--status-ok-border)",
                                }}
                              >
                                <CheckCircle2 size={12} />
                                Validé
                              </span>
                            )}
                            {turn.status && turn.status !== "validated" && (
                              <span
                                style={{
                                  fontSize: "0.74rem",
                                  padding: "0.14rem 0.5rem",
                                  borderRadius: "999px",
                                  background: "var(--status-warn-bg)",
                                  color: "var(--status-warn-ink)",
                                  border: "1px solid var(--status-warn-border)",
                                }}
                              >
                                {turn.status === "partially_correct" ? "À compléter" : "À préciser"}
                              </span>
                            )}
                          </div>

                          <RichMarkdownMath markdown={turn.content_markdown} />

                          {turn.strengths && turn.strengths.length > 0 && (
                            <div style={{ fontSize: "0.82rem", color: "var(--status-ok-ink)" }}>
                              <strong>Acquis :</strong> {turn.strengths.join(" · ")}
                            </div>
                          )}

                          {turn.missing_points && turn.missing_points.length > 0 && (
                            <div style={{ fontSize: "0.82rem", color: "var(--status-warn-ink)" }}>
                              <strong>À approfondir :</strong> {turn.missing_points.join(" · ")}
                            </div>
                          )}

                          {turn.follow_up_question && (
                            <div className={cStyles.followUpPrompt}>
                              {turn.follow_up_question}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                {activeSession.status !== "completed" && (
                  <div className={cStyles.composerBox}>
                    <textarea
                      className={styles.textInput}
                      rows={3}
                      placeholder={isOffline ? OFFLINE_DISABLED_REASON : "Rédige ta réponse ou ta précision (Ctrl+Entrée pour envoyer)…"}
                      value={answerDraft}
                      disabled={actionBusy !== null || isOffline}
                      onChange={(e) => updateAnswerDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.code === "Enter" && !isOffline) {
                          e.preventDefault();
                          void handleSubmitReply();
                        }
                      }}
                    />

                    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "0.45rem" }}>
                      <div style={{ display: "inline-flex", flexWrap: "wrap", gap: "0.4rem" }}>
                        <button
                          type="button"
                          className={styles.btnSecondary}
                          disabled={actionBusy !== null || isOffline}
                          title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                          onClick={() => void handleAssist("hint")}
                        >
                          <Lightbulb size={14} strokeWidth={1.8} aria-hidden="true" />
                          Indice ({Math.min(hintsUsedOnActive, totalHintsOnActive)}/{Math.max(1, totalHintsOnActive)})
                        </button>
                        <button
                          type="button"
                          className={styles.btnSecondary}
                          disabled={actionBusy !== null || isOffline}
                          title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                          onClick={() => void handleAssist("reveal_answer")}
                        >
                          <Eye size={14} strokeWidth={1.8} aria-hidden="true" />
                          Corrigé question
                        </button>
                      </div>

                      <div style={{ display: "inline-flex", flexWrap: "wrap", gap: "0.4rem" }}>
                        {activeQuestionIndex < activeSession.questions.length - 1 && (
                          <button
                            type="button"
                            className={styles.btnSecondary}
                            onClick={() => setActiveQuestionIndex((i) => i + 1)}
                          >
                            Question suivante
                            <ArrowRight size={14} strokeWidth={1.8} aria-hidden="true" />
                          </button>
                        )}
                        <button
                          type="button"
                          className={styles.btnPrimary}
                          disabled={!answerDraft.trim() || actionBusy !== null || isOffline}
                          title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                          onClick={() => void handleSubmitReply()}
                        >
                          {actionBusy === "reply" ? (
                            <Loader2 size={14} className={styles.spin} aria-hidden="true" />
                          ) : (
                            <Send size={14} strokeWidth={1.8} aria-hidden="true" />
                          )}
                          Envoyer
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}

      {confirmDeleteOpen && activeSession && (
        <AccessibleDialog
          role="alertdialog"
          labelledBy={deleteDialogTitleId}
          onClose={() => setConfirmDeleteOpen(false)}
        >
          <div className={styles.dialogCard}>
            <h2 id={deleteDialogTitleId} className={styles.sectionHeading}>
              Supprimer cette session de commentaire ?
            </h2>
            <p style={{ margin: 0, color: "var(--ink-secondary)" }}>
              Le dossier « {activeSession.subject_title} », tes échanges et les images générées seront définitivement supprimés.
            </p>
            <div className={styles.topbarActions}>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setConfirmDeleteOpen(false)}
              >
                Conserver
              </button>
              <button
                type="button"
                className={styles.btnDanger}
                onClick={() => void handleConfirmDeleteSession()}
              >
                <Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />
                Supprimer le commentaire
              </button>
            </div>
          </div>
        </AccessibleDialog>
      )}
    </div>
  );
}
