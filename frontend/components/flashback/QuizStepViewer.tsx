"use client";

import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  CheckCircle2,
  ChevronRight,
  Flame,
  HelpCircle,
  LifeBuoy,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { computeCorrectStreak } from "@/lib/flashback/quizStreak";
import { SPRING_BOUNCY, SPRING_SMOOTH, SPRING_SNAPPY, TAP_SCALE } from "@/lib/flashback/motion";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import { SmartMathContent } from "./RichMarkdownMath";
import styles from "./StudioShell.module.css";
import wStyles from "./WorkshopsPanel.module.css";

export interface StepQuizQuestion {
  id: string;
  stem: string;
  choices: string[];
  correct_answer: string;
  explanation: string;
  anchor_code: string | null;
}

const CHECK_CHIPS: ReadonlyArray<{ label: string; value: string }> = [
  { label: "⬆ Trop difficile", value: "trop difficile" },
  { label: "⬇ Trop facile", value: "trop facile" },
  { label: "⚠ Réponse incorrecte", value: "réponse incorrecte" },
  { label: "🌀 Ambiguë", value: "question ambiguë" },
  { label: "📚 Hors-sujet", value: "hors-sujet" },
];

const VISUALLY_HIDDEN: React.CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
};

export function QuizStepViewer({
  themeId,
  sessionId,
  replayNonce = 0,
  questions,
  answers,
  finalScore,
  onSelectAnswer,
  onSubmitAll,
  onReplay,
  onQuestionPatched,
  onOpenOscours,
  onError,
}: {
  themeId: string;
  sessionId: string | null;
  replayNonce?: number;
  questions: StepQuizQuestion[];
  answers: Record<string, string>;
  finalScore: number | null;
  onSelectAnswer: (questionId: string, choice: string) => void;
  onSubmitAll: () => Promise<void>;
  onReplay?: () => void;
  onQuestionPatched: (questionId: string, patched: StepQuizQuestion) => void;
  onOpenOscours?: (topic: string, context: Record<string, unknown>) => void;
  onError: (msg: string) => void;
}) {
  const { isOffline } = useOfflineMode();
  const sessionScope = `${sessionId ?? "__default__"}:${replayNonce}`;
  const [stepState, setStepState] = useState<{
    scope: string;
    idx: number;
    checkOpen: boolean;
    checkNote: string;
    checkFeedback: string | null;
  }>({
    scope: sessionScope,
    idx: 0,
    checkOpen: false,
    checkNote: "",
    checkFeedback: null,
  });
  const [checking, setChecking] = useState(false);

  const rawIdx = stepState.scope === sessionScope ? stepState.idx : 0;
  const stepIdx = questions.length > 0 ? Math.min(rawIdx, questions.length - 1) : 0;
  const checkOpen = stepState.scope === sessionScope ? stepState.checkOpen : false;
  const checkNote = stepState.scope === sessionScope ? stepState.checkNote : "";
  const checkFeedback = stepState.scope === sessionScope ? stepState.checkFeedback : null;

  const current = questions[stepIdx] ?? null;

  useEffect(() => {
    if (!current) {
      return;
    }
    const q = current;
    const isAns = Boolean(answers[q.id]);
    function onQuizKey(ev: KeyboardEvent) {
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (ev.metaKey || ev.ctrlKey || ev.altKey) {
        return;
      }
      if (!isAns && finalScore === null) {
        const keyMap: Record<string, number> = {
          Digit1: 0,
          Numpad1: 0,
          KeyA: 0,
          Digit2: 1,
          Numpad2: 1,
          KeyB: 1,
          Digit3: 2,
          Numpad3: 2,
          KeyC: 2,
          Digit4: 3,
          Numpad4: 3,
          KeyD: 3,
        };
        const choiceIdx = keyMap[ev.code];
        if (choiceIdx !== undefined && q.choices[choiceIdx]) {
          ev.preventDefault();
          onSelectAnswer(q.id, q.choices[choiceIdx]);
        }
      } else if (ev.code === "Enter" || ev.code === "ArrowRight") {
        if (stepIdx < questions.length - 1) {
          ev.preventDefault();
          setStepState({
            scope: sessionScope,
            idx: Math.min(questions.length - 1, stepIdx + 1),
            checkOpen: false,
            checkNote: "",
            checkFeedback: null,
          });
        }
      }
    }
    window.addEventListener("keydown", onQuizKey);
    return () => window.removeEventListener("keydown", onQuizKey);
  }, [answers, current, finalScore, onSelectAnswer, questions.length, sessionScope, stepIdx]);

  if (!current) {
    return null;
  }

  const letters = ["A", "B", "C", "D"];
  const selected = answers[current.id] ?? null;
  const isAnswered = selected !== null;
  const progressPct = Math.round(((stepIdx + 1) / Math.max(1, questions.length)) * 100);
  const answeredCount = questions.filter((q) => Boolean(answers[q.id])).length;
  const liveCorrectCount = questions.filter(
    (q) => answers[q.id] && answers[q.id] === q.correct_answer,
  ).length;
  const streak = computeCorrectStreak(questions, answers);
  const answeredCorrectly = isAnswered && selected === current.correct_answer;

  async function handleRunAiCheck() {
    if (!current || checking) {
      return;
    }
    setChecking(true);
    setStepState((prev) => ({
      scope: sessionScope,
      idx: stepIdx,
      checkOpen: prev.scope === sessionScope ? prev.checkOpen : false,
      checkNote,
      checkFeedback: null,
    }));
    try {
      const resp = await fetch("/api/flashback/workshops/check-item", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          theme_id: themeId,
          item_kind: "quiz",
          question: current.stem,
          expected_answer: current.correct_answer,
          choices: current.choices,
          explanation: current.explanation,
          student_note: checkNote,
          session_id: sessionId,
          question_id: current.id,
        }),
      });
      if (!resp.ok) {
        throw new Error(`Vérification IA impossible (HTTP ${resp.status}).`);
      }
      const data = (await resp.json()) as {
        status: "valid" | "corrected";
        diagnostic: string;
        question: string;
        expected_answer: string;
        choices: string[] | null;
        explanation: string;
      };
      if (data.status === "corrected" && data.choices && data.choices.length >= 2) {
        onQuestionPatched(current.id, {
          ...current,
          stem: data.question,
          choices: data.choices,
          correct_answer: data.expected_answer,
          explanation: data.explanation,
        });
      }
      setStepState({
        scope: sessionScope,
        idx: stepIdx,
        checkOpen: false,
        checkNote,
        checkFeedback:
          data.status === "corrected"
            ? `✓ Question corrigée : ${data.diagnostic}`
            : `✓ Question validée : ${data.diagnostic}`,
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : "Erreur de vérification IA.");
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className={wStyles.quizList}>
      {/* En-tête progression + score en direct */}
      <div className={wStyles.deckProgressRow}>
        <span className="tabular-nums">
          Question <strong>{stepIdx + 1}</strong> / {questions.length} · Score en direct :{" "}
          <strong>
            {liveCorrectCount} / {answeredCount}
          </strong>
          <AnimatePresence>
            {streak >= 2 && (
              <motion.span
                key={streak}
                className={wStyles.streakChip}
                initial={{ opacity: 0, scale: 0.6, y: 4 }}
                animate={{ opacity: 1, scale: 1, y: 0, transition: SPRING_BOUNCY }}
                exit={{ opacity: 0, scale: 0.8, transition: { duration: 0.12 } }}
                aria-label={`Série de ${streak} bonnes réponses`}
              >
                <Flame size={13} strokeWidth={2.2} aria-hidden="true" />
                {streak} d&apos;affilée
              </motion.span>
            )}
          </AnimatePresence>
          {finalScore !== null && (
            <span
              className={styles.modeChip}
              style={{ marginLeft: "0.5rem", padding: "0.1rem 0.5rem", fontSize: "0.74rem" }}
              title="Les questions ratées reviendront dans tes prochaines révisions"
            >
              Score final : {finalScore} %
            </span>
          )}
        </span>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem" }}>
          <button
            type="button"
            className={styles.btnGhost}
            style={{ padding: "0.24rem 0.55rem", fontSize: "0.78rem" }}
            disabled={isOffline}
            title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
            onClick={() =>
              setStepState({
                scope: sessionScope,
                idx: stepIdx,
                checkOpen: !checkOpen,
                checkNote,
                checkFeedback: null,
              })
            }
          >
            <ShieldCheck size={13} strokeWidth={1.9} aria-hidden="true" />
            Check la question
          </button>
          {stepIdx > 0 && (
            <button
              type="button"
              className={styles.btnGhost}
              style={{ padding: "0.24rem 0.55rem", fontSize: "0.78rem" }}
              onClick={() =>
                setStepState({
                  scope: sessionScope,
                  idx: 0,
                  checkOpen: false,
                  checkNote: "",
                  checkFeedback: null,
                })
              }
            >
              <RefreshCw size={12} /> Début
            </button>
          )}
        </div>
      </div>

      <div className={wStyles.deckProgressTrack} aria-hidden="true">
        <motion.div
          className={wStyles.deckProgressFill}
          initial={false}
          animate={{ width: `${progressPct}%` }}
          transition={SPRING_SMOOTH}
        />
      </div>

      <span style={VISUALLY_HIDDEN} aria-live="polite">
        {isAnswered
          ? answeredCorrectly
            ? "Bonne réponse."
            : `Réponse incorrecte. La bonne réponse était : ${current.correct_answer}`
          : ""}
      </span>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={current.id}
          className={wStyles.quizCard}
          initial={{ opacity: 0, x: 40 }}
          animate={{ opacity: 1, x: 0, transition: SPRING_SMOOTH }}
          exit={{ opacity: 0, x: -40, transition: { duration: 0.16, ease: [0.4, 0, 1, 1] } }}
        >
          <div className={wStyles.quizStemRow}>
            <span className={wStyles.quizNumBadge}>{stepIdx + 1}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <SmartMathContent text={current.stem} />
            </div>
          </div>

          {checkOpen && (
            <div className={wStyles.checkPanel}>
              <div style={{ fontSize: "0.8rem", fontWeight: 700 }}>
                Quel doute as-tu sur cette question ?
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
                {CHECK_CHIPS.map((chip) => (
                  <button
                    key={chip.value}
                    type="button"
                    className={`${styles.btnGhost} ${
                      checkNote === chip.value ? wStyles.choiceCardSelected : ""
                    }`}
                    style={{
                      padding: "0.22rem 0.55rem",
                      fontSize: "0.75rem",
                      border: "1px solid var(--border-subtle)",
                    }}
                    onClick={() =>
                      setStepState({
                        scope: sessionScope,
                        idx: stepIdx,
                        checkOpen: true,
                        checkNote: checkNote === chip.value ? "" : chip.value,
                        checkFeedback,
                      })
                    }
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
              <input
                type="text"
                className={styles.textInput}
                style={{ padding: "0.42rem 0.65rem", fontSize: "0.82rem" }}
                placeholder="Ou précise ton doute (facultatif)..."
                value={checkNote}
                onChange={(e) =>
                  setStepState({
                    scope: sessionScope,
                    idx: stepIdx,
                    checkOpen: true,
                    checkNote: e.target.value,
                    checkFeedback,
                  })
                }
              />
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.4rem" }}>
                <button
                  type="button"
                  className={styles.btnGhost}
                  style={{ padding: "0.3rem 0.65rem", fontSize: "0.8rem" }}
                  onClick={() =>
                    setStepState({
                      scope: sessionScope,
                      idx: stepIdx,
                      checkOpen: false,
                      checkNote,
                      checkFeedback,
                    })
                  }
                >
                  Annuler
                </button>
                <button
                  type="button"
                  className={styles.btnPrimary}
                  style={{ padding: "0.3rem 0.75rem", fontSize: "0.8rem" }}
                  disabled={checking || isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                  onClick={() => void handleRunAiCheck()}
                >
                  {checking ? "Vérification IA..." : "Vérifier & corriger"}
                </button>
              </div>
            </div>
          )}

          {checkFeedback && (
            <div
              style={{
                fontSize: "0.82rem",
                padding: "0.45rem 0.7rem",
                borderRadius: "var(--radius-sm)",
                background: "var(--status-ok-bg)",
                border: "1px solid var(--status-ok-border)",
                color: "var(--status-ok-ink)",
              }}
            >
              {checkFeedback}
            </div>
          )}

          <motion.div
            className={wStyles.choiceGrid}
            role="radiogroup"
            aria-label={`Question ${stepIdx + 1}`}
            initial="hidden"
            animate="shown"
            variants={{ shown: { transition: { staggerChildren: 0.05, delayChildren: 0.06 } } }}
          >
            {current.choices.map((ch, cIdx) => {
              const isSelected = selected === ch;
              const isCorrect = isAnswered && ch === current.correct_answer;
              const isWrongSelected = isAnswered && isSelected && ch !== current.correct_answer;
              const stateCls = isCorrect
                ? wStyles.choiceCardCorrect
                : isWrongSelected
                  ? wStyles.choiceCardWrong
                  : isSelected
                    ? wStyles.choiceCardSelected
                    : "";
              return (
                <motion.button
                  key={`${current.id}-${cIdx}`}
                  variants={{
                    hidden: { opacity: 0, y: 12 },
                    shown: { opacity: 1, y: 0, transition: SPRING_SNAPPY },
                  }}
                  animate={
                    isCorrect
                      ? { opacity: 1, y: 0, scale: [1, 1.045, 1], transition: SPRING_BOUNCY }
                      : isWrongSelected
                        ? { opacity: 1, y: 0, x: [0, -7, 7, -5, 5, 0], transition: { duration: 0.38 } }
                        : undefined
                  }
                  whileHover={isAnswered || finalScore !== null ? undefined : { y: -2 }}
                  whileTap={isAnswered || finalScore !== null ? undefined : { scale: TAP_SCALE }}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  disabled={isAnswered || finalScore !== null}
                  className={`${wStyles.choiceCard} ${stateCls}`}
                  onClick={() => onSelectAnswer(current.id, ch)}
                >
                  <span className={wStyles.choiceLetter}>{letters[cIdx] ?? cIdx + 1}</span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <SmartMathContent text={ch} />
                  </span>
                  {isCorrect && (
                    <motion.span
                      initial={{ scale: 0, rotate: -30 }}
                      animate={{ scale: 1, rotate: 0, transition: SPRING_BOUNCY }}
                      style={{ display: "inline-flex" }}
                    >
                      <CheckCircle2 size={18} aria-hidden="true" />
                    </motion.span>
                  )}
                  {isWrongSelected && <XCircle size={18} aria-hidden="true" />}
                </motion.button>
              );
            })}
          </motion.div>

          <AnimatePresence initial={false}>
            {isAnswered && current.explanation && (
              <motion.div
                className={wStyles.explanationBox}
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto", transition: SPRING_SMOOTH }}
                exit={{ opacity: 0, height: 0 }}
                style={{ overflow: "hidden" }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "0.5rem",
                    flexWrap: "wrap",
                    marginBottom: "0.25rem",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
                    <HelpCircle size={14} aria-hidden="true" />
                    <strong>Explication :</strong>
                  </div>
                  {onOpenOscours && (
                    <button
                      type="button"
                      className={styles.btnGhost}
                      style={{ padding: "0.18rem 0.5rem", fontSize: "0.75rem" }}
                      onClick={() =>
                        onOpenOscours(current.stem.slice(0, 180), {
                          question: current.stem,
                          student_answer: selected,
                          correct_answer: current.correct_answer,
                          explanation: current.explanation,
                        })
                      }
                    >
                      <LifeBuoy size={13} aria-hidden="true" />
                      Oscours ! J&apos;ai pas compris
                    </button>
                  )}
                </div>
                <SmartMathContent text={current.explanation} />
              </motion.div>
            )}
          </AnimatePresence>

          <div className={wStyles.cardNavRow}>
            <button
              type="button"
              className={styles.btnSecondary}
              disabled={stepIdx === 0}
              onClick={() =>
                setStepState({
                  scope: sessionScope,
                  idx: Math.max(0, stepIdx - 1),
                  checkOpen: false,
                  checkNote: "",
                  checkFeedback: null,
                })
              }
            >
              Précédente
            </button>

            {stepIdx < questions.length - 1 ? (
              <button
                type="button"
                className={isAnswered ? styles.btnPrimary : styles.btnSecondary}
                onClick={() =>
                  setStepState({
                    scope: sessionScope,
                    idx: Math.min(questions.length - 1, stepIdx + 1),
                    checkOpen: false,
                    checkNote: "",
                    checkFeedback: null,
                  })
                }
              >
                {isAnswered || finalScore !== null ? "Question suivante" : "Passer"}
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            ) : finalScore === null ? (
              <button
                type="button"
                className={styles.btnPrimary}
                disabled={answeredCount === 0}
                onClick={() => void onSubmitAll()}
              >
                Enregistrer mon score ({liveCorrectCount}/{questions.length})
              </button>
            ) : (
              <div style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem" }}>
                <span className={styles.modeChip}>Session enregistrée ({finalScore} %)</span>
                {onReplay && (
                  <button
                    type="button"
                    className={styles.btnPrimary}
                    onClick={onReplay}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                    Rejouer ce quiz
                  </button>
                )}
              </div>
            )}
          </div>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
