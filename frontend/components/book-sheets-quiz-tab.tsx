"use client";

import { useMemo, useState } from "react";
import { CheckCircle2, HelpCircle, RefreshCw, RotateCcw, Trophy } from "lucide-react";

import type { BookQuizQuestion } from "@/lib/books-api";
import { flashcardCategoryLabel } from "@/lib/books-helpers";

import styles from "./book-sheets-modal.module.css";

interface BookQuizTabProps {
  sheetId: string;
  questions: BookQuizQuestion[];
  bestScorePct: number;
  attemptsCount: number;
  offline: boolean;
  regenerating: boolean;
  onRecordScore: (scorePct: number) => Promise<void>;
  onRegenerateQuiz: () => Promise<void>;
}

export function BookQuizTab({
  questions,
  bestScorePct,
  attemptsCount,
  offline,
  regenerating,
  onRecordScore,
  onRegenerateQuiz,
}: BookQuizTabProps) {
  const [indices, setIndices] = useState<number[]>(() => questions.map((_, idx) => idx));
  const [step, setStep] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [showHint, setShowHint] = useState(false);
  const [wrongIndices, setWrongIndices] = useState<number[]>([]);
  const [correctCount, setCorrectCount] = useState(0);
  const [finished, setFinished] = useState(false);

  const activeQuestion = useMemo(() => {
    const qIdx = indices[step];
    return qIdx === undefined ? null : questions[qIdx] ?? null;
  }, [indices, step, questions]);

  function startSession(nextIndices: number[]) {
    setIndices(nextIndices);
    setStep(0);
    setSelected(null);
    setShowHint(false);
    setWrongIndices([]);
    setCorrectCount(0);
    setFinished(false);
  }

  function handleChoose(optIdx: number) {
    if (selected !== null || !activeQuestion) return;
    setSelected(optIdx);
    const qIdx = indices[step];
    if (optIdx === activeQuestion.correct_index) {
      setCorrectCount((c) => c + 1);
    } else if (qIdx !== undefined) {
      setWrongIndices((prev) => (prev.includes(qIdx) ? prev : [...prev, qIdx]));
    }
  }

  async function handleNext() {
    if (step + 1 < indices.length) {
      setStep((s) => s + 1);
      setSelected(null);
      setShowHint(false);
      return;
    }
    setFinished(true);
    if (indices.length > 0) {
      const pct = Math.round((correctCount / indices.length) * 100);
      await onRecordScore(pct);
    }
  }

  return (
    <section className={styles.card}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <h3 className={styles.cardTitle}>
          <CheckCircle2 size={17} />
          Quiz de révision ({questions.length} questions)
        </h3>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span className={styles.badge}>
            Meilleur score : {bestScorePct} % ({attemptsCount} essai{attemptsCount > 1 ? "s" : ""})
          </span>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => startSession(questions.map((_, idx) => idx))}
          >
            <RotateCcw size={14} />
            Rejouer
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            disabled={offline || regenerating}
            title={offline ? "Indisponible hors-ligne" : "Générer de nouvelles questions IA"}
            onClick={() => void onRegenerateQuiz()}
          >
            <RefreshCw size={14} />
            {regenerating ? "Génération…" : "Nouveau quiz IA"}
          </button>
        </div>
      </div>

      {questions.length === 0 ? (
        <p className={styles.muted}>Aucune question disponible. Cliquez sur « Nouveau quiz IA » pour en générer.</p>
      ) : finished ? (
        <div className={styles.card}>
          <h4 className={styles.cardTitle}>
            <Trophy size={18} />
            Bilan : {correctCount} / {indices.length} ({Math.round((correctCount / Math.max(1, indices.length)) * 100)} %)
          </h4>
          <p className={styles.muted} style={{ margin: 0 }}>
            {wrongIndices.length === 0
              ? "Excellent sans-faute ! Vous maîtrisez les points clés de cette œuvre."
              : `${wrongIndices.length} question(s) à consolider pour ancrer durablement ces notions.`}
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {wrongIndices.length > 0 && (
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={() => startSession(wrongIndices)}
              >
                Retravailler mes erreurs ({wrongIndices.length})
              </button>
            )}
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => startSession(questions.map((_, idx) => idx))}
            >
              Recommencer tout le quiz
            </button>
          </div>
        </div>
      ) : activeQuestion ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span className={`${styles.badge} ${styles.badgeAccent}`}>
              Question {step + 1} / {indices.length}
            </span>
            <span className={styles.badge}>{flashcardCategoryLabel(activeQuestion.category)}</span>
          </div>

          <p className={styles.flashcardQuestion}>{activeQuestion.question}</p>

          {selected === null && activeQuestion.hint && (
            <div>
              {showHint ? (
                <p className={styles.muted} style={{ margin: 0 }}>
                  <strong>Indice :</strong> {activeQuestion.hint}
                </p>
              ) : (
                <button type="button" className={styles.iconBtn} onClick={() => setShowHint(true)}>
                  <HelpCircle size={14} />
                  Indice
                </button>
              )}
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {activeQuestion.options.map((opt, optIdx) => {
              const isChosen = selected === optIdx;
              const isCorrect = optIdx === activeQuestion.correct_index;
              let cls = styles.quizOption;
              if (selected !== null) {
                if (isCorrect) cls = `${cls} ${styles.quizOptionCorrect}`;
                else if (isChosen) cls = `${cls} ${styles.quizOptionWrong}`;
              }
              return (
                <button
                  key={optIdx}
                  type="button"
                  className={cls}
                  disabled={selected !== null}
                  onClick={() => handleChoose(optIdx)}
                >
                  {opt}
                </button>
              );
            })}
          </div>

          {selected !== null && (
            <div className={styles.card}>
              <strong>
                {selected === activeQuestion.correct_index ? "Bonne réponse !" : "Pas tout à fait — voici l'explication :"}
              </strong>
              {activeQuestion.explanation && <p className={styles.prose}>{activeQuestion.explanation}</p>}
              <div>
                <button type="button" className={styles.primaryBtn} onClick={() => void handleNext()}>
                  {step + 1 < indices.length ? "Question suivante" : "Voir le bilan"}
                </button>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
