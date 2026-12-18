"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertOctagon,
  Brain,
  CheckCircle2,
  ChevronDown,
  Clock,
  Compass,
  Cpu,
  FileText,
  Sigma,
  Flame,
  Layers,
  Mic,
  Pencil,
  Plus,
  RotateCcw,
  Shuffle,
  Target,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import {
  backgroundJobsStore,
  taskKeys,
  useBackgroundTask,
  useRunningBackgroundKeys,
} from "@/lib/flashback/backgroundJobsStore";
import { BlankPageLab, QuickDrillLab, SaboteurLab } from "./ActiveRecallLabs";
import { CommentaryLab } from "./CommentaryLab";
import { DifficultySlider10, difficultyTierFromLevel10 } from "./DifficultySlider10";
import { FlashcardDeck3D } from "./FlashcardDeck3D";
import { GenerationHistoryPicker, formatHistoryDate } from "./GenerationHistoryPicker";
import { MethodoAutomatismesPanel } from "./MethodoAutomatismesPanel";
import { QuizStepViewer } from "./QuizStepViewer";
import { RecitationLab } from "./RecitationLab";
import { StemExerciseLab } from "./StemExerciseLab";
import { MathText, SmartMathContent } from "./RichMarkdownMath";
import { SessionCelebration } from "./SessionCelebration";
import styles from "./StudioShell.module.css";
import { WorkshopFocusModal } from "./WorkshopFocusModal";
import { ManualFlashcardDrawer } from "./WorkshopOfflineControls";
import {
  createCustomFlashcard,
  replayQuizQuestions,
  updateCustomFlashcard,
} from "@/lib/flashback/workshopReplay";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import wStyles from "./WorkshopsPanel.module.css";

type ActiveSubWorkshop =
  | "flashcards"
  | "quiz"
  | "failed"
  | "recitation"
  | "blank_page"
  | "saboteur"
  | "drill"
  | "commentary"
  | "methodo"
  | "stem_exercises";

const ACTIVE_LAB_SUBTABS: ReadonlyArray<{ id: ActiveSubWorkshop; label: string }> = [
  { id: "recitation", label: "Réciter 10×10" },
  { id: "blank_page", label: "Page Blanche" },
  { id: "saboteur", label: "Trouver l'Erreur" },
  { id: "drill", label: "Drill Rapide" },
];

const VALID_SUBTABS = new Set<ActiveSubWorkshop>([
  "flashcards",
  "quiz",
  "failed",
  "recitation",
  "blank_page",
  "saboteur",
  "drill",
  "commentary",
  "methodo",
  "stem_exercises",
]);

function readStoredSubTab(themeId: string): ActiveSubWorkshop {
  try {
    const raw = window.localStorage.getItem(`clair_fb_subtab_${themeId}`) as ActiveSubWorkshop | null;
    if (raw && VALID_SUBTABS.has(raw)) return raw;
  } catch {
    // ignore CSP sandbox
  }
  return "flashcards";
}

function readStoredDifficulty(themeId: string): number {
  try {
    const raw = Number(window.localStorage.getItem(`clair_fb_diff_${themeId}`));
    if (Number.isFinite(raw) && raw >= 1 && raw <= 10) return Math.round(raw);
  } catch {
    // ignore CSP sandbox
  }
  return 5;
}

interface FlashcardDto {
  id: string;
  card_kind: "standard" | "bilingual" | "image_occlusion";
  difficulty_tier: string;
  front_markdown: string;
  back_markdown: string;
  source_anchor_code: string | null;
  occlusion_figure_anchor_id: string | null;
  occlusion_masks: Array<{
    id: string;
    x_pct: number;
    y_pct: number;
    w_pct: number;
    h_pct: number;
    label: string;
  }> | null;
  stability: number;
  difficulty: number;
  reps: number;
  due_at?: string;
  set_id?: string | null;
}

interface FlashcardSetDto {
  id: string;
  label: string;
  focus_prompt: string | null;
  difficulty_tier: string | null;
  created_at: string;
  card_count: number | null;
}

interface QuizQuestionDto {
  id: string;
  stem: string;
  choices: string[];
  correct_answer: string;
  explanation: string;
  anchor_code: string | null;
}

interface QuizSessionSummaryDto {
  id: string;
  workshop_kind: string;
  difficulty_tier: string;
  score_pct: number | null;
  created_at: string;
  questions: QuizQuestionDto[];
  answers: Record<string, string>;
}

interface FailedQuestionDto {
  id: string;
  question_stem: string;
  correct_answer: string;
  wrong_user_answer: string;
  explanation_markdown: string;
  consecutive_correct: number;
  linked_flashcard_id: string | null;
}

export interface WorkshopsPanelProps {
  themeId: string;
  themeTitle?: string;
  subjectName?: string;
  courseMode?: string;
  targetLanguage?: string | null;
  courses?: ReadonlyArray<{ id: string; title: string }>;
  nativeLanguage?: string;
  sttEnabled?: boolean;
  onOpenOscours?: (payload: {
    sourceOrigin: "quiz" | "exercise";
    topic: string;
    context?: Record<string, unknown>;
  }) => void;
  discoveryQuizTrigger?: { nonce: number; topic: string } | null;
  onDiscoveryQuizConsumed?: () => void;
  onError: (msg: string) => void;
}

const WORKSHOP_BATCH_SIZE = 5;
const WORKSHOP_COUNT_OPTIONS = [5, 10, 15, 20, 25, 30] as const;

interface ThemeFlashcardsPayload {
  cards?: FlashcardDto[];
  sets?: FlashcardSetDto[];
  legacy_count?: number;
}

function readWallClockMs(): number {
  return Date.now();
}

async function fetchThemeFlashcardsPayload(
  themeId: string,
  signal?: AbortSignal,
): Promise<ThemeFlashcardsPayload | null> {
  const r = await fetch(`/api/flashback/workshops/themes/${themeId}/flashcards`, { signal });
  if (!r.ok || signal?.aborted) {
    return null;
  }
  return (await r.json()) as ThemeFlashcardsPayload;
}

async function fetchThemeFailedQuestionsPayload(
  themeId: string,
  signal?: AbortSignal,
): Promise<FailedQuestionDto[] | null> {
  const r = await fetch(`/api/flashback/workshops/themes/${themeId}/failed-questions`, { signal });
  if (!r.ok || signal?.aborted) {
    return null;
  }
  const data = (await r.json()) as { failed_questions?: FailedQuestionDto[] };
  return data.failed_questions ?? [];
}

async function fetchThemeQuizSessionsPayload(
  themeId: string,
  signal?: AbortSignal,
): Promise<QuizSessionSummaryDto[] | null> {
  const r = await fetch(`/api/flashback/workshops/themes/${themeId}/quiz/sessions`, { signal });
  if (!r.ok || signal?.aborted) {
    return null;
  }
  const data = (await r.json()) as { sessions?: QuizSessionSummaryDto[] };
  return data.sessions ?? [];
}

export function WorkshopsPanel(props: WorkshopsPanelProps) {
  return <WorkshopsPanelScoped key={props.themeId} {...props} />;
}

function WorkshopsPanelScoped({
  themeId,
  themeTitle,
  subjectName,
  courseMode,
  targetLanguage,
  courses,
  nativeLanguage,
  sttEnabled,
  onOpenOscours,
  discoveryQuizTrigger,
  onDiscoveryQuizConsumed,
  onError,
}: WorkshopsPanelProps) {
  const [subTab, setSubTabState] = useState<ActiveSubWorkshop>(() => readStoredSubTab(themeId));
  const [difficultyLevel, setDifficultyLevelState] = useState<number>(() =>
    readStoredDifficulty(themeId),
  );
  const [labsMenuOpen, setLabsMenuOpen] = useState(false);
  const [targetCount, setTargetCount] = useState<number>(10);

  const setSubTab = useCallback(
    (next: ActiveSubWorkshop) => {
      setSubTabState(next);
      setLabsMenuOpen(false);
      try {
        window.localStorage.setItem(`clair_fb_subtab_${themeId}`, next);
      } catch {
        // ignore CSP sandbox
      }
    },
    [themeId],
  );

  const setDifficultyLevel = useCallback(
    (next: number) => {
      setDifficultyLevelState(next);
      try {
        window.localStorage.setItem(`clair_fb_diff_${themeId}`, String(next));
      } catch {
        // ignore CSP sandbox
      }
    },
    [themeId],
  );
  const [focusPrompt, setFocusPrompt] = useState<string>("");
  const [focusModalMode, setFocusModalMode] = useState<"flashcards" | "quiz" | "exam" | null>(null);
  const lastDiscoveryNonceRef = useRef<number>(0);

  useEffect(() => {
    if (!discoveryQuizTrigger || discoveryQuizTrigger.nonce === lastDiscoveryNonceRef.current) {
      return;
    }
    lastDiscoveryNonceRef.current = discoveryQuizTrigger.nonce;
    setSubTab("quiz");
    setDifficultyLevel(2);
    setFocusPrompt(discoveryQuizTrigger.topic);
    onDiscoveryQuizConsumed?.();
  }, [discoveryQuizTrigger, onDiscoveryQuizConsumed, setDifficultyLevel, setSubTab]);

  const [cards, setCards] = useState<FlashcardDto[]>([]);
  const [nowTs, setNowTs] = useState<number>(0);
  const [fcFilterMode, setFcFilterMode] = useState<"due" | "all">("due");
  const [cardSets, setCardSets] = useState<FlashcardSetDto[]>([]);
  const [legacyCardCount, setLegacyCardCount] = useState(0);
  const [fcSetFilter, setFcSetFilter] = useState<string>("all");
  const [cardIndex, setCardIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [fcBatchIdx, setFcBatchIdx] = useState(0);
  const [requeuedIds, setRequeuedIds] = useState<string[]>([]);

  const [quizSessions, setQuizSessions] = useState<QuizSessionSummaryDto[]>([]);
  const [quizSessionId, setQuizSessionId] = useState<string | null>(null);
  const [quizQuestions, setQuizQuestions] = useState<QuizQuestionDto[]>([]);
  const [quizBatchIdx, setQuizBatchIdx] = useState(0);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, string>>({});
  const [quizScore, setQuizScore] = useState<number | null>(null);
  const [quizViewMode, setQuizViewMode] = useState<"step" | "list">("step");
  const [examSecondsLeft, setExamSecondsLeft] = useState<number | null>(null);
  const [quizReplayNonce, setQuizReplayNonce] = useState<number>(0);
  const [quizReplayShuffle, setQuizReplayShuffle] = useState<boolean>(true);
  const [manualCardEditor, setManualCardEditor] = useState<"create" | "edit" | null>(null);
  const [manualCardBusy, setManualCardBusy] = useState<boolean>(false);
  const { isOffline } = useOfflineMode();

  const fcTaskKey = taskKeys.flashcards(themeId);
  const quizTaskKey = taskKeys.quiz(themeId);
  const fcTask = useBackgroundTask<{
    modelUsed: string | null;
    nextBatchIdx: number;
    generatedCount: number;
    targetCount: number;
    wave: number;
    latestCards?: FlashcardDto[];
    setId?: string | null;
  }>(fcTaskKey);
  const quizTask = useBackgroundTask<{
    sessionId: string;
    modelUsed: string | null;
    examMode: boolean;
    nextBatchIdx: number;
    generatedCount: number;
    targetCount: number;
    wave: number;
  }>(quizTaskKey);
  const runningKeys = useRunningBackgroundKeys();

  const fcLoading = fcTask.status === "running";
  const fcModelUsed = fcTask.data?.modelUsed ?? null;
  const fcProgressLabel =
    fcLoading && fcTask.data
      ? `Génération ${fcTask.data.generatedCount}/${fcTask.data.targetCount}...`
      : "Génération 0/" + targetCount + "...";
  const quizLoading = quizTask.status === "running";
  const quizModelUsed = quizTask.data?.modelUsed ?? null;
  const quizProgressLabel =
    quizLoading && quizTask.data
      ? `Génération ${quizTask.data.generatedCount}/${quizTask.data.targetCount}...`
      : "Génération 0/" + targetCount + "...";

  const [failedItems, setFailedItems] = useState<FailedQuestionDto[]>([]);
  const [ratingBusy, setRatingBusy] = useState(false);
  const [quizActionBusy, setQuizActionBusy] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    detail: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const examAutoSubmittedRef = useRef<string | null>(null);
  const consumedFcRevRef = useRef<number>(0);
  const consumedQuizRevRef = useRef<number>(0);

  useEffect(() => {
    const refreshClock = () => setNowTs(readWallClockMs());
    const immediate = setTimeout(refreshClock, 0);
    const interval = setInterval(refreshClock, 30_000);
    return () => {
      clearTimeout(immediate);
      clearInterval(interval);
    };
  }, []);

  const applyFlashcardsPayload = useCallback(
    (
      data: ThemeFlashcardsPayload,
      mode: "reset" | "preserve" | "jump_to_new" = "reset",
    ) => {
      const list = data.cards ?? [];
      const sets = data.sets ?? [];
      setNowTs(readWallClockMs());
      setCardSets(sets);
      setLegacyCardCount(data.legacy_count ?? 0);
      setFcSetFilter((cur) =>
        cur === "all" || (cur === "legacy" && (data.legacy_count ?? 0) > 0) || sets.some((s) => s.id === cur)
          ? cur
          : "all",
      );
      setCards((prev) => {
        if (mode === "reset") {
          setCardIndex(0);
          setFlipped(false);
          setRequeuedIds([]);
        } else if (mode === "jump_to_new" && list.length > prev.length) {
          setCardIndex(prev.length);
          setFlipped(false);
        } else {
          setCardIndex((idx) => Math.min(idx, Math.max(0, list.length - 1)));
        }
        return list;
      });
    },
    [],
  );

  const loadExistingFlashcards = useCallback(
    async (signal?: AbortSignal, mode: "reset" | "preserve" | "jump_to_new" = "reset") => {
      const data = await fetchThemeFlashcardsPayload(themeId, signal);
      if (data && !signal?.aborted) {
        applyFlashcardsPayload(data, mode);
      }
    },
    [applyFlashcardsPayload, themeId],
  );

  const loadFailedQuestions = useCallback(
    async (signal?: AbortSignal) => {
      const items = await fetchThemeFailedQuestionsPayload(themeId, signal);
      if (items && !signal?.aborted) {
        setFailedItems(items);
      }
    },
    [themeId],
  );

  const applyQuizSessionsList = useCallback(
    (
      list: QuizSessionSummaryDto[],
      preferSessionId?: string | null,
      preserveLocalAnswers = false,
      currentQuizSessionId?: string | null,
    ) => {
      setQuizSessions(list);
      const target =
        (preferSessionId ? list.find((s) => s.id === preferSessionId) : null) ??
        (currentQuizSessionId ? list.find((s) => s.id === currentQuizSessionId) : null) ??
        list[0] ??
        null;
      if (target) {
        setQuizSessionId(target.id);
        setQuizQuestions(target.questions);
        setQuizAnswers((prev) =>
          preserveLocalAnswers ? { ...(target.answers ?? {}), ...prev } : (target.answers ?? {}),
        );
        setQuizScore(target.score_pct);
        setQuizBatchIdx(Math.max(1, Math.ceil(target.questions.length / WORKSHOP_BATCH_SIZE)));
      } else {
        setQuizSessionId(null);
        setQuizQuestions([]);
        setQuizAnswers({});
        setQuizScore(null);
      }
    },
    [],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    void fetchThemeFlashcardsPayload(themeId, ctrl.signal)
      .then((data) => {
        if (data && !ctrl.signal.aborted) {
          applyFlashcardsPayload(data, "reset");
        }
      })
      .catch(() => undefined);
    void fetchThemeFailedQuestionsPayload(themeId, ctrl.signal)
      .then((items) => {
        if (items && !ctrl.signal.aborted) {
          setFailedItems(items);
        }
      })
      .catch(() => undefined);
    void fetchThemeQuizSessionsPayload(themeId, ctrl.signal)
      .then((list) => {
        if (list && !ctrl.signal.aborted) {
          applyQuizSessionsList(list, null, false, null);
        }
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [applyFlashcardsPayload, applyQuizSessionsList, themeId]);

  useEffect(() => {
    if (
      fcTask.revision === 0 ||
      !fcTask.data ||
      consumedFcRevRef.current === fcTask.revision
    ) {
      return;
    }
    consumedFcRevRef.current = fcTask.revision;
    const newSetId = fcTask.data.setId ?? null;
    const mode = fcTask.data.wave === 1 && !newSetId ? "jump_to_new" : "preserve";
    const ctrl = new AbortController();
    void fetchThemeFlashcardsPayload(themeId, ctrl.signal)
      .then((data) => {
        if (data && !ctrl.signal.aborted) {
          applyFlashcardsPayload(data, mode);
        }
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [applyFlashcardsPayload, fcTask.revision, fcTask.data, themeId]);

  useEffect(() => {
    if (
      quizTask.revision === 0 ||
      !quizTask.data ||
      consumedQuizRevRef.current === quizTask.revision
    ) {
      return;
    }
    consumedQuizRevRef.current = quizTask.revision;
    const targetId = quizTask.data.sessionId;
    const preserveAnswers = quizTask.data.wave > 1;
    const ctrl = new AbortController();
    void fetchThemeQuizSessionsPayload(themeId, ctrl.signal)
      .then((list) => {
        if (list && !ctrl.signal.aborted) {
          applyQuizSessionsList(list, targetId, preserveAnswers, quizSessionId);
        }
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [applyQuizSessionsList, quizSessionId, quizTask.revision, quizTask.data, themeId]);

  const submitQuizForSession = useCallback(
    async (sessionId: string, answersSnapshot: Record<string, string>) => {
      setQuizActionBusy(true);
      try {
        const resp = await fetch(`/api/flashback/workshops/quiz/${sessionId}/submit`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ answers: answersSnapshot }),
        });
        if (!resp.ok) {
          const errBody = (await resp.json().catch(() => ({}))) as { detail?: string };
          onError(errBody.detail || "Impossible de corriger le quiz. Réessaie dans un instant.");
          return;
        }
        const data = (await resp.json()) as { score_pct: number };
        setQuizScore(data.score_pct);
        void loadFailedQuestions();
      } catch (err) {
        onError(err instanceof Error ? err.message : "Erreur réseau lors de la soumission du quiz.");
      } finally {
        setQuizActionBusy(false);
      }
    },
    [loadFailedQuestions, onError],
  );

  useEffect(() => {
    if (examSecondsLeft === null || quizScore !== null) {
      return;
    }
    if (examSecondsLeft <= 0) {
      if (quizSessionId && examAutoSubmittedRef.current !== quizSessionId) {
        examAutoSubmittedRef.current = quizSessionId;
        void submitQuizForSession(quizSessionId, quizAnswers);
      }
      return;
    }
    const t = setInterval(() => {
      setExamSecondsLeft((s) => (s !== null && s > 0 ? s - 1 : 0));
    }, 1_000);
    return () => clearInterval(t);
  }, [examSecondsLeft, quizAnswers, quizScore, quizSessionId, submitQuizForSession]);

  function applyIncomingFlashcardWave(
    waveCards: FlashcardDto[],
    waveNumber: number,
    newSetId: string | null,
    nextIdx: number,
  ) {
    setFcBatchIdx(nextIdx);
    if (waveCards.length > 0) {
      setCards((prev) => {
        const knownIds = new Set(prev.map((c) => c.id));
        const fresh = waveCards.filter((c) => !knownIds.has(c.id));
        if (fresh.length === 0) {
          return prev;
        }
        if (waveNumber === 1 && !newSetId) {
          setCardIndex(prev.length);
          setFlipped(false);
        }
        return [...prev, ...fresh];
      });
    }
    if (waveNumber === 1 && newSetId) {
      setFcSetFilter(newSetId);
      setFcFilterMode("all");
      setCardIndex(0);
      setFlipped(false);
    }
  }

  function generateFlashcards5x5(overrideFocusPrompt?: string) {
    if (fcLoading) {
      return;
    }
    const targetThemeId = themeId;
    const batchStart = fcBatchIdx;
    const diffLevel = difficultyLevel;
    const diff = difficultyTierFromLevel10(diffLevel);
    const desiredTotal = Math.max(WORKSHOP_BATCH_SIZE, Math.min(30, targetCount));
    const totalWaves = Math.ceil(desiredTotal / WORKSHOP_BATCH_SIZE);
    const activeFocus = (overrideFocusPrompt !== undefined ? overrideFocusPrompt : focusPrompt).trim();

    void backgroundJobsStore.runTask(
      fcTaskKey,
      async (signal) => {
        let generatedSoFar = 0;
        let lastModel: string | null = null;
        let nextIdx = batchStart;
        let emptyWavesInRow = 0;
        const accumulatedCards: FlashcardDto[] = [];
        let runSetId: string | null = null;

        for (let waveIdx = 0; waveIdx < totalWaves; waveIdx += 1) {
          if (signal.aborted) {
            break;
          }
          const resp = await fetch(`/api/flashback/workshops/themes/${targetThemeId}/flashcards/batch-5`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal,
            body: JSON.stringify({
              difficulty: diff,
              difficulty_level: diffLevel,
              batch_index: waveIdx,
              total_batches: totalWaves,
              focus_prompt: activeFocus || null,
              set_id: runSetId,
            }),
          });
          if (!resp.ok) {
            const errBody = (await resp.json().catch(() => ({}))) as { detail?: string };
            if (waveIdx === 0) {
              throw new Error(errBody.detail || "Échec génération des 5 premières cartes.");
            }
            onError(errBody.detail || `Génération interrompue après ${generatedSoFar} cartes.`);
            break;
          }
          const data = (await resp.json()) as {
            cards?: FlashcardDto[];
            model_used?: string;
            set?: { id: string };
          };
          runSetId = data.set?.id ?? runSetId;
          const waveCards = Array.isArray(data.cards) ? data.cards : [];
          lastModel = data.model_used ?? lastModel;
          if (waveCards.length === 0) {
            emptyWavesInRow += 1;
            if (emptyWavesInRow >= 2) {
              break;
            }
            continue;
          }
          emptyWavesInRow = 0;
          accumulatedCards.push(...waveCards);
          generatedSoFar += waveCards.length;
          nextIdx += 1;

          applyIncomingFlashcardWave(waveCards, waveIdx + 1, runSetId, nextIdx);

          const progressPayload = {
            modelUsed: lastModel,
            nextBatchIdx: nextIdx,
            generatedCount: Math.min(desiredTotal, generatedSoFar),
            targetCount: desiredTotal,
            wave: waveIdx + 1,
            latestCards: [...accumulatedCards],
            setId: runSetId,
          };
          if (waveIdx < totalWaves - 1) {
            backgroundJobsStore.setTaskData(taskKeys.flashcards(targetThemeId), progressPayload);
          } else {
            return progressPayload;
          }
        }

        return {
          modelUsed: lastModel,
          nextBatchIdx: nextIdx,
          generatedCount: Math.min(desiredTotal, generatedSoFar),
          targetCount: desiredTotal,
          wave: Math.max(1, nextIdx - batchStart),
          latestCards: [...accumulatedCards],
          setId: runSetId,
        };
      },
      { onError, preservePreviousData: false },
    );
  }

  async function rateCurrentFlashcard(rating: 1 | 2 | 3 | 4) {
    const current = activeCard;
    if (!current || ratingBusy) {
      return;
    }
    setRatingBusy(true);
    try {
      const resp = await fetch(`/api/flashback/workshops/flashcards/${current.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating }),
      });
      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => ({}))) as { detail?: string };
        onError(
          errBody.detail || "Impossible d'enregistrer ta révision. Vérifie ta connexion et réessaie.",
        );
        return;
      }
      const updatedCard = (await resp.json()) as FlashcardDto;
      setNowTs(readWallClockMs());

      const shouldRequeue = rating <= 2 && !requeuedIds.includes(current.id);
      let nextLength = cards.length;
      setCards((prev) => {
        const refreshed = prev.map((c) => (c.id === updatedCard.id ? updatedCard : c));
        if (!shouldRequeue) {
          nextLength = refreshed.length;
          return refreshed;
        }
        const curPos = refreshed.findIndex((c) => c.id === updatedCard.id);
        if (curPos === -1 || refreshed.length <= 1) {
          nextLength = refreshed.length;
          return refreshed;
        }
        const withoutCurrent = refreshed.filter((c) => c.id !== updatedCard.id);
        const insertAt = Math.min(withoutCurrent.length, curPos + 3);
        const reordered = [
          ...withoutCurrent.slice(0, insertAt),
          updatedCard,
          ...withoutCurrent.slice(insertAt),
        ];
        nextLength = reordered.length;
        return reordered;
      });

      if (shouldRequeue) {
        setRequeuedIds((prev) => [...prev, current.id]);
      }

      setFlipped(false);
      setCardIndex((idx) => {
        if (fcFilterMode === "due") {
          return 0;
        }
        if (shouldRequeue) {
          return Math.min(idx, Math.max(0, nextLength - 1));
        }
        const scopeLength = fcFilterMode === "all" ? setScopedCards.length : nextLength;
        return idx + 1 < scopeLength ? idx + 1 : 0;
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : "Erreur réseau lors de la sauvegarde FSRS.");
    } finally {
      setRatingBusy(false);
    }
  }

  function handleFlashcardPatched(cardId: string, frontMarkdown: string, backMarkdown: string) {
    setCards((prev) =>
      prev.map((c) =>
        c.id === cardId
          ? { ...c, front_markdown: frontMarkdown, back_markdown: backMarkdown }
          : c,
      ),
    );
  }

  async function deleteCurrentFlashcard() {
    const current = activeCard;
    if (!current) {
      return;
    }
    try {
      const resp = await fetch(`/api/flashback/workshops/flashcards/${current.id}`, { method: "DELETE" });
      if (!resp.ok) {
        throw new Error("Impossible de supprimer cette flashcard.");
      }
      setCards((prev) => {
        const next = prev.filter((c) => c.id !== current.id);
        setCardIndex((idx) => Math.min(idx, Math.max(0, next.length - 1)));
        setFlipped(false);
        return next;
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : "Erreur suppression flashcard.");
    }
  }

  async function clearAllFlashcards() {
    if (cards.length === 0) {
      return;
    }
    try {
      const resp = await fetch(`/api/flashback/workshops/themes/${themeId}/flashcards`, { method: "DELETE" });
      if (!resp.ok) {
        throw new Error("Impossible de vider les flashcards du thème.");
      }
      setCards([]);
      setCardSets([]);
      setLegacyCardCount(0);
      setFcSetFilter("all");
      setCardIndex(0);
      setFlipped(false);
      setFcBatchIdx(0);
      setRequeuedIds([]);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Erreur réinitialisation flashcards.");
    }
  }

  async function deleteFlashcardSet(setId: string) {
    const resp = await fetch(`/api/flashback/workshops/flashcards/sets/${setId}`, { method: "DELETE" });
    if (!resp.ok) {
      onError("Impossible de supprimer ce set de flashcards. Réessaie dans un instant.");
      return;
    }
    setFcSetFilter("all");
    await loadExistingFlashcards(undefined, "reset");
  }

  function selectFlashcardSet(setId: string) {
    setFcSetFilter(setId);
    if (setId !== "all") {
      setFcFilterMode("all");
    }
    setCardIndex(0);
    setFlipped(false);
  }

  function selectQuizSession(sess: QuizSessionSummaryDto) {
    setQuizSessionId(sess.id);
    setQuizQuestions(sess.questions);
    setQuizAnswers(sess.answers ?? {});
    setQuizScore(sess.score_pct);
    setExamSecondsLeft(null);
    setQuizBatchIdx(Math.max(1, Math.ceil(sess.questions.length / 5)));
  }

  function replayCurrentQuiz(examMode = false) {
    if (quizQuestions.length === 0) return;
    const nextQuestions = replayQuizQuestions(quizQuestions, {
      shuffleQuestions: quizReplayShuffle,
      shuffleChoices: quizReplayShuffle,
    });
    setQuizQuestions(nextQuestions);
    setQuizAnswers({});
    setQuizScore(null);
    setQuizReplayNonce((n) => n + 1);
    setExamSecondsLeft(examMode ? Math.max(10, nextQuestions.length) * 60 : null);
  }

  async function handleSaveManualFlashcard(frontMarkdown: string, backMarkdown: string) {
    setManualCardBusy(true);
    try {
      if (manualCardEditor === "edit" && activeCard) {
        const updated = await updateCustomFlashcard<FlashcardDto>(activeCard.id, {
          front_markdown: frontMarkdown,
          back_markdown: backMarkdown,
        });
        setCards((prev) => prev.map((c) => (c.id === activeCard.id ? { ...c, ...updated } : c)));
      } else {
        const tier = difficultyTierFromLevel10(difficultyLevel);
        const created = await createCustomFlashcard<FlashcardDto>(themeId, {
          front_markdown: frontMarkdown,
          back_markdown: backMarkdown,
          difficulty_tier: tier,
          set_id: fcSetFilter !== "all" && fcSetFilter !== "legacy" ? fcSetFilter : null,
        });
        setCards((prev) => [created, ...prev]);
        setFcFilterMode("all");
        setCardIndex(0);
        setFlipped(false);
      }
      setManualCardEditor(null);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Impossible d'enregistrer la flashcard.");
    } finally {
      setManualCardBusy(false);
    }
  }

  async function deleteQuizSession(targetSessionId: string) {
    try {
      const resp = await fetch(`/api/flashback/workshops/quiz/${targetSessionId}`, { method: "DELETE" });
      if (!resp.ok) {
        throw new Error("Impossible de supprimer ce set de quiz.");
      }
      setQuizSessions((prev) => {
        const next = prev.filter((s) => s.id !== targetSessionId);
        if (quizSessionId === targetSessionId) {
          const fallback = next[0];
          if (fallback) {
            setQuizSessionId(fallback.id);
            setQuizQuestions(fallback.questions);
            setQuizAnswers(fallback.answers ?? {});
            setQuizScore(fallback.score_pct);
          } else {
            setQuizSessionId(null);
            setQuizQuestions([]);
            setQuizAnswers({});
            setQuizScore(null);
          }
        }
        return next;
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : "Erreur suppression quiz.");
    }
  }

  function appendMoreQuizQuestions() {
    if (!quizSessionId || quizLoading || quizScore !== null) {
      return;
    }
    const targetThemeId = themeId;
    const targetSessionId = quizSessionId;
    const batchIdx = quizBatchIdx;
    const diffLevel = difficultyLevel;
    const diff = difficultyTierFromLevel10(diffLevel);
    void backgroundJobsStore.runTask(
      quizTaskKey,
      async () => {
        const resp = await fetch(`/api/flashback/workshops/themes/${targetThemeId}/quiz/batch-5`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            difficulty: diff,
            difficulty_level: diffLevel,
            batch_index: batchIdx,
            exam_mode: false,
            session_id: targetSessionId,
            focus_prompt: focusPrompt.trim() || null,
          }),
        });
        if (!resp.ok) {
          throw new Error("Impossible d'ajouter 5 questions supplémentaires.");
        }
        const data = (await resp.json()) as { questions: QuizQuestionDto[]; model_used?: string };
        return {
          sessionId: targetSessionId,
          modelUsed: data.model_used ?? null,
          examMode: false,
          nextBatchIdx: batchIdx + 1,
          generatedCount: (batchIdx + 1) * WORKSHOP_BATCH_SIZE,
          targetCount: (batchIdx + 1) * WORKSHOP_BATCH_SIZE,
          wave: 2,
        };
      },
      { onError },
    );
  }

  function startQuiz5x5(examMode: boolean, overrideFocusPrompt?: string) {
    if (quizLoading) {
      return;
    }
    const targetThemeId = themeId;
    const diffLevel = difficultyLevel;
    const diff = difficultyTierFromLevel10(diffLevel);
    const desiredTotal = Math.max(WORKSHOP_BATCH_SIZE, Math.min(30, targetCount));
    const totalWaves = Math.ceil(desiredTotal / WORKSHOP_BATCH_SIZE);
    const activeFocus = (overrideFocusPrompt !== undefined ? overrideFocusPrompt : focusPrompt).trim();
    setQuizScore(null);
    setQuizAnswers({});
    setQuizViewMode(examMode ? "list" : "step");
    setExamSecondsLeft(examMode ? Math.max(600, desiredTotal * 60) : null);

    void backgroundJobsStore.runTask(
      quizTaskKey,
      async (signal) => {
        let sessionId = "";
        let lastModel: string | null = null;
        let generatedSoFar = 0;

        for (let waveIdx = 0; waveIdx < totalWaves; waveIdx += 1) {
          if (signal.aborted) {
            break;
          }
          const resp = await fetch(`/api/flashback/workshops/themes/${targetThemeId}/quiz/batch-5`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal,
            body: JSON.stringify({
              difficulty: diff,
              difficulty_level: diffLevel,
              batch_index: waveIdx,
              total_batches: totalWaves,
              exam_mode: examMode,
              time_limit_seconds: examMode ? Math.max(600, desiredTotal * 60) : null,
              session_id: sessionId || null,
              focus_prompt: activeFocus || null,
            }),
          });
          if (!resp.ok) {
            const errBody = (await resp.json().catch(() => ({}))) as { detail?: string };
            if (waveIdx === 0) {
              throw new Error(errBody.detail || "Impossible de générer les 5 premières questions.");
            }
            onError(errBody.detail || `Génération du quiz interrompue après ${generatedSoFar} questions.`);
            break;
          }
          const data = (await resp.json()) as {
            session_id: string;
            questions?: QuizQuestionDto[];
            model_used?: string;
          };
          const waveQuestions = Array.isArray(data.questions) ? data.questions : [];
          sessionId = data.session_id || sessionId;
          lastModel = data.model_used ?? lastModel;
          if (waveQuestions.length === 0) {
            break;
          }
          generatedSoFar += waveQuestions.length;

          const progressPayload = {
            sessionId,
            modelUsed: lastModel,
            examMode,
            nextBatchIdx: waveIdx + 1,
            generatedCount: Math.min(desiredTotal, generatedSoFar),
            targetCount: desiredTotal,
            wave: waveIdx + 1,
          };
          if (waveIdx < totalWaves - 1) {
            backgroundJobsStore.setTaskData(taskKeys.quiz(targetThemeId), progressPayload);
          } else {
            return progressPayload;
          }
        }

        return {
          sessionId,
          modelUsed: lastModel,
          examMode,
          nextBatchIdx: Math.ceil(generatedSoFar / WORKSHOP_BATCH_SIZE),
          generatedCount: Math.min(desiredTotal, generatedSoFar),
          targetCount: desiredTotal,
          wave: Math.max(1, Math.ceil(generatedSoFar / WORKSHOP_BATCH_SIZE)),
        };
      },
      { onError, preservePreviousData: false },
    );
  }

  async function handleSubmitQuiz() {
    if (!quizSessionId || quizActionBusy) {
      return;
    }
    await submitQuizForSession(quizSessionId, quizAnswers);
  }

  async function startFailedRetryQuiz() {
    if (quizActionBusy) {
      return;
    }
    setQuizActionBusy(true);
    try {
      const resp = await fetch(`/api/flashback/workshops/themes/${themeId}/failed-questions/retry-session`, {
        method: "POST",
      });
      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => ({}))) as { detail?: string };
        onError(errBody.detail || "Impossible de lancer la session de rattrapage.");
        return;
      }
      const data = (await resp.json()) as { session_id: string; questions: QuizQuestionDto[] };
      setQuizSessionId(data.session_id);
      setQuizQuestions(data.questions);
      setQuizAnswers({});
      setQuizScore(null);
      setSubTab("quiz");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Erreur réseau lors du rattrapage.");
    } finally {
      setQuizActionBusy(false);
    }
  }

  async function convertFailedToFsrs(failedId: string) {
    if (quizActionBusy) {
      return;
    }
    setQuizActionBusy(true);
    try {
      const resp = await fetch(`/api/flashback/workshops/failed-questions/${failedId}/to-flashcard`, {
        method: "POST",
      });
      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => ({}))) as { detail?: string };
        onError(errBody.detail || "Impossible de convertir cette erreur en flashcard.");
        return;
      }
      await loadExistingFlashcards();
      await loadFailedQuestions();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Erreur réseau lors de la conversion.");
    } finally {
      setQuizActionBusy(false);
    }
  }

  const dueCards = cards.filter((c) => {
    if (!c.due_at || nowTs === 0) {
      return true;
    }
    const ts = Date.parse(c.due_at);
    return Number.isNaN(ts) || ts <= nowTs;
  });
  const setScopedCards =
    fcSetFilter === "all"
      ? cards
      : fcSetFilter === "legacy"
        ? cards.filter((c) => !c.set_id)
        : cards.filter((c) => c.set_id === fcSetFilter);
  const visibleCards = fcFilterMode === "due" ? dueCards : setScopedCards;
  const safeCardIndex = Math.min(cardIndex, Math.max(0, visibleCards.length - 1));
  const activeCard = visibleCards[safeCardIndex] ?? null;
  const isExamLocked = examSecondsLeft !== null && quizScore === null;

  return (
    <section className={styles.viewerSheet} aria-label="Ateliers d'apprentissage actif">
      <div className={styles.sectionHeader}>
        <div className={styles.tripleViewTabs} role="tablist" aria-label="Sélection de l'atelier">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "flashcards"}
            className={`${styles.tabBtn} ${subTab === "flashcards" ? styles.tabBtnActive : ""}`}
            onClick={() => setSubTab("flashcards")}
          >
            <Layers size={14} strokeWidth={1.75} aria-hidden="true" />
            Flashcards FSRS ({cards.length})
            {runningKeys.has(fcTaskKey) && (
              <span className={styles.livePulseDot} aria-label="Génération en cours" />
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "quiz"}
            className={`${styles.tabBtn} ${subTab === "quiz" ? styles.tabBtnActive : ""}`}
            onClick={() => setSubTab("quiz")}
          >
            <CheckCircle2 size={14} strokeWidth={1.75} aria-hidden="true" />
            Quiz 5x5 & Examen
            {runningKeys.has(quizTaskKey) && (
              <span className={styles.livePulseDot} aria-label="Génération en cours" />
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "stem_exercises"}
            className={`${styles.tabBtn} ${subTab === "stem_exercises" ? styles.tabBtnActive : ""}`}
            onClick={() => setSubTab("stem_exercises")}
          >
            <Sigma size={14} strokeWidth={1.75} aria-hidden="true" />
            Exercices
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "methodo"}
            className={`${styles.tabBtn} ${subTab === "methodo" ? styles.tabBtnActive : ""}`}
            onClick={() => setSubTab("methodo")}
          >
            <Compass size={14} strokeWidth={1.75} aria-hidden="true" />
            Méthodo
            {runningKeys.has(`methodo:cards:${themeId}`) && (
              <span className={styles.livePulseDot} aria-label="Génération en cours" />
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "commentary"}
            className={`${styles.tabBtn} ${subTab === "commentary" ? styles.tabBtnActive : ""}`}
            onClick={() => setSubTab("commentary")}
          >
            <FileText size={14} strokeWidth={1.75} aria-hidden="true" />
            Commentaire &amp; Rédaction
            {(runningKeys.has(taskKeys.commentaryTopics(themeId)) ||
              runningKeys.has(taskKeys.commentarySession(themeId))) && (
              <span className={styles.livePulseDot} aria-label="Génération en cours" />
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "failed"}
            className={`${styles.tabBtn} ${subTab === "failed" ? styles.tabBtnActive : ""}`}
            onClick={() => setSubTab("failed")}
          >
            <AlertOctagon size={14} strokeWidth={1.75} aria-hidden="true" />
            Ratées ({failedItems.length})
          </button>

          <div className={wStyles.labsMenuWrap}>
            {(() => {
              const activeLab = ACTIVE_LAB_SUBTABS.find((l) => l.id === subTab);
              const anyLabBusy =
                runningKeys.has(taskKeys.blankPage(themeId)) ||
                runningKeys.has(taskKeys.saboteur(themeId)) ||
                runningKeys.has(taskKeys.drill(themeId));
              return (
                <>
                  <button
                    type="button"
                    aria-expanded={labsMenuOpen}
                    aria-haspopup="menu"
                    className={`${styles.tabBtn} ${activeLab ? styles.tabBtnActive : ""}`}
                    onClick={() => setLabsMenuOpen((prev) => !prev)}
                  >
                    <Brain size={14} strokeWidth={1.75} aria-hidden="true" />
                    {activeLab ? activeLab.label : "Labos actifs"}
                    {anyLabBusy && (
                      <span className={styles.livePulseDot} aria-label="Labo en cours" />
                    )}
                    <ChevronDown size={13} aria-hidden="true" />
                  </button>
                  {labsMenuOpen && (
                    <div className={wStyles.labsMenuDropdown} role="menu" aria-label="Labos actifs">
                      <button
                        type="button"
                        role="menuitem"
                        className={`${wStyles.labsMenuItem} ${subTab === "recitation" ? wStyles.labsMenuItemActive : ""}`}
                        onClick={() => setSubTab("recitation")}
                      >
                        <Mic size={14} aria-hidden="true" />
                        <span>Réciter 10×10</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className={`${wStyles.labsMenuItem} ${subTab === "blank_page" ? wStyles.labsMenuItemActive : ""}`}
                        onClick={() => setSubTab("blank_page")}
                      >
                        <Brain size={14} aria-hidden="true" />
                        <span>Page Blanche</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className={`${wStyles.labsMenuItem} ${subTab === "saboteur" ? wStyles.labsMenuItemActive : ""}`}
                        onClick={() => setSubTab("saboteur")}
                      >
                        <Flame size={14} aria-hidden="true" />
                        <span>Trouver l&apos;Erreur</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className={`${wStyles.labsMenuItem} ${subTab === "drill" ? wStyles.labsMenuItemActive : ""}`}
                        onClick={() => setSubTab("drill")}
                      >
                        <Zap size={14} aria-hidden="true" />
                        <span>Drill Rapide</span>
                      </button>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </div>

        {(subTab === "flashcards" || subTab === "quiz") && (
          <div style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
            <select
              className={styles.selectInput}
              style={{ width: "auto", padding: "0.4rem 0.7rem", fontSize: "0.83rem" }}
              value={targetCount}
              onChange={(e) => setTargetCount(Number(e.target.value))}
              aria-label="Nombre d'éléments à générer (par vagues de 5)"
              title="Générés progressivement par vagues de 5 (max 30)"
            >
              {WORKSHOP_COUNT_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n} {subTab === "quiz" ? "questions" : "cartes"} (5×{n / 5})
                </option>
              ))}
            </select>

            <DifficultySlider10
              id={`workshop-difficulty-${themeId}`}
              value={difficultyLevel}
              onChange={setDifficultyLevel}
              compact
            />
          </div>
        )}
      </div>

      {subTab === "flashcards" && (
        <div className={wStyles.workshopStageFill}>
          <div className={wStyles.workshopActionStrip}>
            <div className={styles.topbarActions}>
              <button
                type="button"
                className={`${styles.btnPrimary} tabular-nums`}
                onClick={() => void generateFlashcards5x5()}
                disabled={fcLoading || isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
              >
                <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
                {fcLoading ? fcProgressLabel : `Nouveau set (+${targetCount} cartes)`}
              </button>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setManualCardEditor((m) => (m === "create" ? null : "create"))}
                title="Créer une flashcard FSRS manuellement (100 % hors-ligne)"
              >
                <Plus size={14} strokeWidth={1.9} aria-hidden="true" />
                Carte manuelle
              </button>
              {activeCard && (
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => setManualCardEditor((m) => (m === "edit" ? null : "edit"))}
                  title="Modifier le recto et le verso de cette carte (100 % hors-ligne)"
                >
                  <Pencil size={13} strokeWidth={1.9} aria-hidden="true" />
                  Modifier
                </button>
              )}
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setFocusModalMode("flashcards")}
                disabled={fcLoading || isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : "Cibler une partie précise du cours avec un prompt ou 10 suggestions automatiques"}
              >
                <Target size={14} strokeWidth={1.9} aria-hidden="true" />
                Cibler une partie…
              </button>
              {focusPrompt.trim() && (
                <span className={styles.modeChip} title={focusPrompt}>
                  Cible : {focusPrompt.trim().slice(0, 36)}
                  {focusPrompt.trim().length > 36 ? "…" : ""}
                  <button
                    type="button"
                    onClick={() => setFocusPrompt("")}
                    aria-label="Retirer le ciblage"
                    style={{
                      background: "transparent",
                      border: "none",
                      color: "inherit",
                      cursor: "pointer",
                      padding: 0,
                      display: "inline-flex",
                    }}
                  >
                    <X size={12} />
                  </button>
                </span>
              )}
              {activeCard && (
                <button
                  type="button"
                  className={styles.btnGhost}
                  onClick={() =>
                    setPendingConfirm({
                      title: "Supprimer cette flashcard ?",
                      detail: "Cette carte sera définitivement retirée de ton paquet de révision.",
                      confirmLabel: "Supprimer la carte",
                      onConfirm: deleteCurrentFlashcard,
                    })
                  }
                  title="Supprimer cette flashcard"
                >
                  <Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />
                  Enlever cette carte
                </button>
              )}
              {cards.length > 0 && (
                <button
                  type="button"
                  className={styles.btnGhost}
                  style={{ marginLeft: "0.75rem" }}
                  onClick={() =>
                    setPendingConfirm({
                      title: `Supprimer les ${cards.length} flashcards ?`,
                      detail:
                        "Toutes les cartes FSRS et leur progression sur ce thème seront supprimées définitivement.",
                      confirmLabel: `Supprimer les ${cards.length} cartes`,
                      onConfirm: clearAllFlashcards,
                    })
                  }
                  title="Supprimer toutes les flashcards de ce thème"
                >
                  <Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />
                  Tout vider ({cards.length})
                </button>
              )}
            </div>
            {cards.length > 0 && (
              <div className={styles.tripleViewTabs} role="group" aria-label="Filtre des flashcards FSRS">
                <button
                  type="button"
                  className={`${styles.tabBtn} ${fcFilterMode === "due" ? styles.tabBtnActive : ""}`}
                  title="Révision espacée commune à tous les sets"
                  onClick={() => {
                    setFcFilterMode("due");
                    setFcSetFilter("all");
                    setCardIndex(0);
                    setFlipped(false);
                  }}
                >
                  À réviser ({dueCards.length})
                </button>
                <button
                  type="button"
                  className={`${styles.tabBtn} ${fcFilterMode === "all" ? styles.tabBtnActive : ""}`}
                  onClick={() => {
                    setFcFilterMode("all");
                    setCardIndex(0);
                    setFlipped(false);
                  }}
                >
                  {fcSetFilter === "all" ? `Toutes (${cards.length})` : `Ce set (${setScopedCards.length})`}
                </button>
              </div>
            )}
            {cardSets.length > 0 && (
              <GenerationHistoryPicker
                title="Sets de flashcards"
                items={[
                  { id: "all", label: "Toutes les cartes", meta: `${cards.length} cartes`, deletable: false },
                  ...cardSets.map((s) => ({
                    id: s.id,
                    label: s.label,
                    meta: [formatHistoryDate(s.created_at), `${s.card_count ?? 0} cartes`, s.difficulty_tier?.toUpperCase() ?? ""]
                      .filter(Boolean)
                      .join(" · "),
                  })),
                  ...(legacyCardCount > 0
                    ? [{ id: "legacy", label: "Cartes précédentes", meta: `${legacyCardCount} cartes`, deletable: false }]
                    : []),
                ]}
                activeId={fcSetFilter}
                onSelect={selectFlashcardSet}
                onDelete={(id) => void deleteFlashcardSet(id)}
              />
            )}
          </div>

          {manualCardEditor && (
            <ManualFlashcardDrawer
              key={manualCardEditor === "edit" ? `edit:${activeCard?.id ?? ""}` : "create"}
              mode={manualCardEditor}
              initialFront={manualCardEditor === "edit" ? (activeCard?.front_markdown ?? "") : ""}
              initialBack={manualCardEditor === "edit" ? (activeCard?.back_markdown ?? "") : ""}
              busy={manualCardBusy}
              onSave={handleSaveManualFlashcard}
              onCancel={() => setManualCardEditor(null)}
            />
          )}

          {activeCard ? (
            <FlashcardDeck3D
              themeId={themeId}
              card={activeCard}
              cardIndex={safeCardIndex}
              totalCards={visibleCards.length}
              flipped={flipped}
              isWeaknessCopy={requeuedIds.includes(activeCard.id)}
              modelUsed={fcModelUsed}
              onToggleFlip={() => setFlipped((f) => !f)}
              onPrev={() => {
                setFlipped(false);
                setCardIndex((idx) => (idx - 1 + visibleCards.length) % visibleCards.length);
              }}
              onNext={() => {
                setFlipped(false);
                setCardIndex((idx) => (idx + 1) % visibleCards.length);
              }}
              onRate={(rating) => void rateCurrentFlashcard(rating)}
              onCardPatched={handleFlashcardPatched}
              onEditCard={() => setManualCardEditor((m) => (m === "edit" ? null : "edit"))}
              onError={onError}
            />
          ) : cards.length > 0 && fcFilterMode === "due" ? (
            <SessionCelebration
              icon={<CheckCircle2 size={28} strokeWidth={1.8} aria-hidden="true" />}
              title="Session du jour terminée — toutes tes cartes dues sont consolidées !"
              message={
                <>
                  Tes {cards.length} flashcards de ce thème sont planifiées par FSRS pour tes
                  prochaines révisions optimales. Tu peux revoir librement tout le paquet ou générer
                  de nouvelles cartes.
                </>
              }
            >
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => {
                  setFcFilterMode("all");
                  setCardIndex(0);
                  setFlipped(false);
                }}
              >
                Revoir toutes les cartes ({cards.length})
              </button>
              <button
                type="button"
                className={`${styles.btnPrimary} tabular-nums`}
                onClick={() => void generateFlashcards5x5()}
                disabled={fcLoading || isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
              >
                <Plus size={15} strokeWidth={1.8} aria-hidden="true" />
                {fcLoading ? fcProgressLabel : `Générer +${targetCount} nouvelles cartes`}
              </button>
            </SessionCelebration>
          ) : (
            <div className={wStyles.emptyWorkshopHero}>
              <Layers size={28} strokeWidth={1.6} aria-hidden="true" />
              <strong>Aucune flashcard active sur ce thème</strong>
              <p style={{ margin: 0, maxWidth: "56ch", color: "var(--ink-secondary)" }}>
                Lance un premier paquet de 5 flashcards autonomes ou crée une carte FSRS manuellement (disponible hors-ligne).
              </p>
              <div className={styles.topbarActions}>
                <button
                  type="button"
                  className={`${styles.btnPrimary} tabular-nums`}
                  onClick={() => void generateFlashcards5x5()}
                  disabled={fcLoading || isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                >
                  <Plus size={16} strokeWidth={1.8} aria-hidden="true" />
                  {fcLoading ? fcProgressLabel : `Générer ${targetCount} flashcards (5 par 5)`}
                </button>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => setManualCardEditor("create")}
                >
                  <Plus size={15} strokeWidth={1.8} aria-hidden="true" />
                  Créer une carte manuelle
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === "quiz" && (
        <div className={wStyles.workshopStageFill}>
          <div className={wStyles.workshopActionStrip}>
            <div className={styles.topbarActions}>
              <button
                type="button"
                className={`${styles.btnPrimary} tabular-nums`}
                onClick={() => void startQuiz5x5(false)}
                disabled={quizLoading || isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
              >
                <Plus size={15} strokeWidth={1.8} aria-hidden="true" />
                {quizLoading ? quizProgressLabel : `Nouveau Set Quiz (${targetCount} q.)`}
              </button>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setFocusModalMode("quiz")}
                disabled={quizLoading || isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : "Cibler une partie précise du cours avec un prompt ou 10 suggestions automatiques"}
              >
                <Target size={14} strokeWidth={1.9} aria-hidden="true" />
                Cibler une partie…
              </button>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => void startQuiz5x5(true)}
                disabled={quizLoading || isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
              >
                <Clock size={14} strokeWidth={1.75} aria-hidden="true" />
                Mode Examen ({Math.max(10, targetCount)} min)
              </button>
              {quizQuestions.length > 0 && (
                <>
                  <button
                    type="button"
                    className={styles.btnSecondary}
                    onClick={() => replayCurrentQuiz(false)}
                    title="Réinitialiser les réponses et rejouer ce set de quiz (fonctionne 100 % hors-ligne)"
                  >
                    <RotateCcw size={14} strokeWidth={1.85} aria-hidden="true" />
                    Rejouer ce quiz
                  </button>
                  <button
                    type="button"
                    className={styles.btnGhost}
                    onClick={() => replayCurrentQuiz(true)}
                    title="Rejouer ce set existant en mode Examen chronométré (100 % hors-ligne)"
                  >
                    <Clock size={13} strokeWidth={1.8} aria-hidden="true" />
                    Rejouer Examen
                  </button>
                  <label
                    style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem", fontSize: "0.77rem", cursor: "pointer" }}
                    title="Mélanger l'ordre des questions et des choix QCM lors du rejeu"
                  >
                    <input
                      type="checkbox"
                      checked={quizReplayShuffle}
                      onChange={(e) => setQuizReplayShuffle(e.target.checked)}
                    />
                    <Shuffle size={12} aria-hidden="true" />
                    <span>Mélanger</span>
                  </label>
                </>
              )}
              {focusPrompt.trim() && (
                <span className={styles.modeChip} title={focusPrompt}>
                  Cible : {focusPrompt.trim().slice(0, 36)}
                  {focusPrompt.trim().length > 36 ? "…" : ""}
                  <button
                    type="button"
                    onClick={() => setFocusPrompt("")}
                    aria-label="Retirer le ciblage"
                    style={{
                      background: "transparent",
                      border: "none",
                      color: "inherit",
                      cursor: "pointer",
                      padding: 0,
                      display: "inline-flex",
                    }}
                  >
                    <X size={12} />
                  </button>
                </span>
              )}
              {quizSessionId && quizScore === null && (
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => void appendMoreQuizQuestions()}
                  disabled={quizLoading || isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                >
                  <Plus size={14} strokeWidth={1.8} aria-hidden="true" />
                  +5 questions
                </button>
              )}
              {examSecondsLeft !== null && (
                <span className={`${styles.modeChip} tabular-nums`}>
                  Temps restant : {Math.floor(examSecondsLeft / 60)}:
                  {String(examSecondsLeft % 60).padStart(2, "0")}
                </span>
              )}
            </div>

            <div style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
              {quizQuestions.length > 0 && !isExamLocked && (
                <div className={styles.tripleViewTabs} role="group" aria-label="Mode d'affichage du quiz">
                  <button
                    type="button"
                    className={`${styles.tabBtn} ${quizViewMode === "step" ? styles.tabBtnActive : ""}`}
                    onClick={() => setQuizViewMode("step")}
                  >
                    Pas-à-pas
                  </button>
                  <button
                    type="button"
                    className={`${styles.tabBtn} ${quizViewMode === "list" ? styles.tabBtnActive : ""}`}
                    onClick={() => setQuizViewMode("list")}
                  >
                    Vue Liste
                  </button>
                </div>
              )}
              {isExamLocked && (
                <span className={styles.modeChip}>
                  Examen en cours · Correction à la soumission
                </span>
              )}
              {quizModelUsed && quizScore === null && quizQuestions.length > 0 && (
                <span className={wStyles.modelPill}>
                  <Cpu size={12} strokeWidth={2} aria-hidden="true" />
                  {quizModelUsed}
                </span>
              )}
            </div>
          </div>

          {quizSessions.length > 0 && (
            <div className={styles.topbarActions} aria-label="Sets de quiz générés">
              {quizSessions.map((sess, sIdx) => {
                const isActive = sess.id === quizSessionId;
                return (
                  <div
                    key={sess.id}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "0.25rem",
                      padding: "0.2rem 0.35rem",
                      borderRadius: "var(--radius-sm)",
                      border: `1px solid ${isActive ? "var(--accent-primary)" : "var(--border-subtle)"}`,
                      background: isActive ? "var(--accent-soft-bg)" : "var(--bg-panel)",
                    }}
                  >
                    <button
                      type="button"
                      className={styles.btnGhost}
                      style={{ padding: "0.14rem 0.4rem", fontSize: "0.74rem" }}
                      onClick={() => selectQuizSession(sess)}
                    >
                      Set #{quizSessions.length - sIdx} · {sess.difficulty_tier.toUpperCase()} ·{" "}
                      {sess.questions.length}q
                      {sess.score_pct !== null ? ` · ${sess.score_pct}%` : ""}
                    </button>
                    <button
                      type="button"
                      className={styles.btnGhost}
                      style={{ padding: "0.12rem 0.28rem" }}
                      onClick={() =>
                        setPendingConfirm({
                          title: `Supprimer le set de quiz #${quizSessions.length - sIdx} ?`,
                          detail: `Ce set de ${sess.questions.length} question(s) et son score seront supprimés définitivement.`,
                          confirmLabel: "Supprimer le set",
                          onConfirm: () => deleteQuizSession(sess.id),
                        })
                      }
                      title="Supprimer ce set de quiz"
                      aria-label={`Supprimer le set de quiz ${quizSessions.length - sIdx}`}
                    >
                      <Trash2 size={13} strokeWidth={1.8} aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {quizScore !== null && quizViewMode === "list" && (
            <div className={wStyles.quizScoreBanner}>
              <strong className="tabular-nums" style={{ fontSize: "0.95rem" }}>
                Score obtenu : {quizScore} %
              </strong>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => replayCurrentQuiz(false)}
              >
                <RotateCcw size={14} aria-hidden="true" />
                Rejouer ce quiz
              </button>
              {quizModelUsed && (
                <span className={wStyles.modelPill}>
                  <Cpu size={12} strokeWidth={2} aria-hidden="true" />
                  {quizModelUsed}
                </span>
              )}
            </div>
          )}

          {quizQuestions.length === 0 ? (
            <div className={wStyles.emptyWorkshopHero}>
              <CheckCircle2 size={28} strokeWidth={1.6} aria-hidden="true" />
              <strong>Prêt à lancer un Quiz 5 par 5 ou un Examen chronométré</strong>
              <p style={{ margin: 0, maxWidth: "56ch", color: "var(--ink-secondary)" }}>
                Chaque question inclut toutes les données, formules et hypothèses nécessaires sans
                dépendre du support de cours. Tes erreurs alimentent automatiquement le carnet de
                rattrapage.
              </p>
              <div className={styles.topbarActions}>
                <button
                  type="button"
                  className={styles.btnPrimary}
                  onClick={() => void startQuiz5x5(false)}
                  disabled={quizLoading || isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                >
                  <Plus size={16} strokeWidth={1.8} aria-hidden="true" />
                  {quizLoading ? quizProgressLabel : `Lancer un Quiz (${targetCount} questions)`}
                </button>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => void startQuiz5x5(true)}
                  disabled={quizLoading || isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                >
                  <Clock size={15} strokeWidth={1.75} aria-hidden="true" />
                  Mode Examen ({Math.max(10, targetCount)} min)
                </button>
              </div>
            </div>
          ) : quizViewMode === "step" && !isExamLocked ? (
            <QuizStepViewer
              themeId={themeId}
              sessionId={quizSessionId}
              replayNonce={quizReplayNonce}
              questions={quizQuestions}
              answers={quizAnswers}
              finalScore={quizScore}
              onSelectAnswer={(questionId, choice) =>
                setQuizAnswers((prev) => ({ ...prev, [questionId]: choice }))
              }
              onSubmitAll={handleSubmitQuiz}
              onReplay={() => replayCurrentQuiz(false)}
              onQuestionPatched={(questionId, patched) =>
                setQuizQuestions((prev) =>
                  prev.map((q) => (q.id === questionId ? patched : q)),
                )
              }
              onOpenOscours={
                onOpenOscours
                  ? (topic, context) =>
                      onOpenOscours({ sourceOrigin: "quiz", topic, context })
                  : undefined
              }
              onError={onError}
            />
          ) : (
            <div className={wStyles.quizList}>
              {quizQuestions.map((q, idx) => {
                const letters = ["A", "B", "C", "D"];
                const selected = quizAnswers[q.id];
                return (
                  <div key={q.id} className={wStyles.quizCard}>
                    <div className={wStyles.quizStemRow}>
                      <span className={wStyles.quizNumBadge}>{idx + 1}</span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <SmartMathContent text={q.stem} />
                      </div>
                    </div>
                    <div className={wStyles.choiceGrid} role="radiogroup" aria-label={`Question ${idx + 1}`}>
                      {q.choices.map((ch, cIdx) => {
                        const isSelected = selected === ch;
                        const isCorrect = quizScore !== null && ch === q.correct_answer;
                        const isWrongSelected =
                          quizScore !== null && isSelected && ch !== q.correct_answer;
                        const stateCls = isCorrect
                          ? wStyles.choiceCardCorrect
                          : isWrongSelected
                            ? wStyles.choiceCardWrong
                            : isSelected
                              ? wStyles.choiceCardSelected
                              : "";
                        return (
                          <button
                            key={`${q.id}-${cIdx}`}
                            type="button"
                            role="radio"
                            aria-checked={isSelected}
                            disabled={quizScore !== null}
                            className={`${wStyles.choiceCard} ${stateCls}`}
                            onClick={() => setQuizAnswers((prev) => ({ ...prev, [q.id]: ch }))}
                          >
                            <span className={wStyles.choiceLetter}>{letters[cIdx] ?? cIdx + 1}</span>
                            <span style={{ flex: 1, minWidth: 0 }}>
                              <SmartMathContent text={ch} />
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {quizScore !== null && (
                      <div className={wStyles.explanationBox}>
                        <strong>Explication :</strong> <SmartMathContent text={q.explanation} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {quizQuestions.length > 0 && quizScore === null && quizViewMode === "list" && (
            <button
              type="button"
              className={styles.btnPrimary}
              onClick={() => void handleSubmitQuiz()}
            >
              Valider mes réponses (enregistre automatiquement les erreurs)
            </button>
          )}
        </div>
      )}

      {subTab === "failed" && (
        <div
          className={wStyles.workshopStageFill}
          style={{ gap: "0.75rem" }}
        >
          <div className={styles.sectionHeader}>
            <strong>Questions à retravailler (répétition espacée jusqu&apos;à 2 réussites)</strong>
            {failedItems.length > 0 && (
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={() => void startFailedRetryQuiz()}
              >
                <RotateCcw size={14} strokeWidth={1.75} aria-hidden="true" />
                Rejouer mes erreurs ({failedItems.length})
              </button>
            )}
          </div>
          {failedItems.length === 0 ? (
            <p>Aucune question ratée en attente sur ce thème — bravo !</p>
          ) : (
            failedItems.map((f) => (
              <div
                key={f.id}
                style={{
                  padding: "0.9rem 1rem",
                  borderRadius: "var(--radius-md)",
                  backgroundColor: "var(--status-err-bg)",
                  border: "1px solid var(--status-err-border)",
                  color: "var(--status-err-ink)",
                }}
              >
                <div>
                  <strong>
                    <SmartMathContent text={f.question_stem} />
                  </strong>
                </div>
                <div style={{ fontSize: "0.86rem", marginTop: "0.3rem" }}>
                  Ta réponse : <MathText text={f.wrong_user_answer} /> · Attendu :{" "}
                  <strong>
                    <MathText text={f.correct_answer} />
                  </strong>
                </div>
                {f.explanation_markdown && (
                  <div
                    style={{
                      fontSize: "0.84rem",
                      marginTop: "0.45rem",
                      padding: "0.5rem 0.65rem",
                      borderRadius: "var(--radius-sm)",
                      backgroundColor: "var(--bg-panel)",
                      color: "var(--ink-primary)",
                    }}
                  >
                    <strong>Explication :</strong> <SmartMathContent text={f.explanation_markdown} />
                  </div>
                )}
                <div className={styles.topbarActions} style={{ marginTop: "0.5rem" }}>
                  <span className="tabular-nums">
                    Série réussie : {f.consecutive_correct} / 2
                  </span>
                  {!f.linked_flashcard_id && (
                    <button
                      type="button"
                      className={styles.btnSecondary}
                      onClick={() => void convertFailedToFsrs(f.id)}
                    >
                      Convertir en Flashcard FSRS
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {subTab === "recitation" && (
        <div className={wStyles.workshopStageFill}>
          <RecitationLab
            themeId={themeId}
            themeTitle={themeTitle}
            courses={courses}
            nativeLanguage={nativeLanguage}
            sttEnabled={sttEnabled}
            onFlashcardCreated={() => {
              void loadExistingFlashcards(undefined, "preserve");
            }}
          />
        </div>
      )}
      {subTab === "blank_page" && (
        <div className={wStyles.workshopStageFill}>
          <BlankPageLab themeId={themeId} onError={onError} />
        </div>
      )}
      {subTab === "saboteur" && (
        <div className={wStyles.workshopStageFill}>
          <SaboteurLab themeId={themeId} onError={onError} />
        </div>
      )}
      {subTab === "drill" && (
        <div className={wStyles.workshopStageFill}>
          <QuickDrillLab themeId={themeId} onError={onError} />
        </div>
      )}
      {subTab === "commentary" && (
        <div className={wStyles.workshopStageFill}>
          <CommentaryLab themeId={themeId} onError={onError} />
        </div>
      )}
      {subTab === "methodo" && (
        <div className={wStyles.workshopStageFill}>
          <MethodoAutomatismesPanel
            themeId={themeId}
            difficultyLevel={difficultyLevel}
            onDifficultyChange={setDifficultyLevel}
            onError={onError}
            onFlashcardsExported={() => {
              void fetchThemeFlashcardsPayload(themeId).then((payload) => {
                if (payload) {
                  setCards(payload.cards ?? []);
                  setCardSets(payload.sets ?? []);
                  setLegacyCardCount(payload.legacy_count ?? 0);
                }
              });
            }}
          />
        </div>
      )}
      {subTab === "stem_exercises" && (
        <div className={wStyles.workshopStageFill}>
          <StemExerciseLab
            themeId={themeId}
            subjectName={subjectName}
            themeTitle={themeTitle}
            courseMode={courseMode}
            targetLanguage={targetLanguage}
            onError={onError}
            onOpenCommentary={() => setSubTab("commentary")}
            onOpenOscours={
              onOpenOscours
                ? (topic, context) =>
                    onOpenOscours({ sourceOrigin: "exercise", topic, context })
                : undefined
            }
          />
        </div>
      )}

      {focusModalMode && (
        <WorkshopFocusModal
          themeId={themeId}
          mode={focusModalMode}
          targetCount={targetCount}
          initialPrompt={focusPrompt}
          onConfirm={(nextPrompt) => {
            const chosenMode = focusModalMode;
            setFocusPrompt(nextPrompt);
            setFocusModalMode(null);
            if (chosenMode === "flashcards") {
              void generateFlashcards5x5(nextPrompt);
            } else {
              void startQuiz5x5(chosenMode === "exam", nextPrompt);
            }
          }}
          onClose={() => setFocusModalMode(null)}
        />
      )}

      {pendingConfirm && (
        <div
          className={styles.dialogBackdrop}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="workshop-confirm-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setPendingConfirm(null);
            }
          }}
        >
          <div className={styles.dialogCard}>
            <h2 id="workshop-confirm-title" className={styles.sectionHeading}>
              {pendingConfirm.title}
            </h2>
            <p style={{ margin: 0, color: "var(--ink-secondary)" }}>{pendingConfirm.detail}</p>
            <div className={styles.topbarActions}>
              <button
                type="button"
                className={styles.btnSecondary}
                autoFocus
                onClick={() => setPendingConfirm(null)}
              >
                Annuler
              </button>
              <button
                type="button"
                className={styles.btnDanger}
                onClick={() => {
                  const action = pendingConfirm.onConfirm;
                  setPendingConfirm(null);
                  void action();
                }}
              >
                <Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />
                {pendingConfirm.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
