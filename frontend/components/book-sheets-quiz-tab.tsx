"use client";

import { useMemo, useState } from "react";
import { CheckCircle2, HelpCircle, Layers, RefreshCw, RotateCcw, Sparkles, Trophy } from "lucide-react";

import type {
  BookQuizMode,
  BookQuizQuestion,
  BookRevisionCount,
  BookRevisionTheme,
} from "@/lib/books-api";
import {
  buildFlashcardFromQuizQuestion,
  flashcardCategoryLabel,
  QUIZ_MODE_OPTIONS,
  REVISION_COUNT_OPTIONS,
  REVISION_THEME_OPTIONS,
} from "@/lib/books-helpers";

import styles from "./book-sheets-modal.module.css";

interface BookQuizTabProps {
  sheetId: string;
  bookTitle: string;
  questions: BookQuizQuestion[];
  bestScorePct: number;
  attemptsCount: number;
  offline: boolean;
  regenerating: boolean;
  onRecordScore: (scorePct: number) => Promise<void>;
  onRegenerateQuiz: (opts: {
    count: BookRevisionCount;
    theme: BookRevisionTheme;
    quizMode: BookQuizMode;
  }) => Promise<void>;
  onCreateFlashcardFromError: (payload: {
    front: string;
    back: string;
    hint: string;
    category: string;
  }) => Promise<void>;
}

export function BookQuizTab({
  bookTitle,
  questions,
  bestScorePct,
  attemptsCount,
  offline,
  regenerating,
  onRecordScore,
  onRegenerateQuiz,
  onCreateFlashcardFromError,
}: BookQuizTabProps) {
  const [indices, setIndices] = useState<number[]>(() => questions.map((_, idx) => idx));
  const [step, setStep] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [showHint, setShowHint] = useState(false);
  const [wrongIndices, setWrongIndices] = useState<number[]>([]);
  const [correctCount, setCorrectCount] = useState(0);
  const [finished, setFinished] = useState(false);

  const [genCount, setGenCount] = useState<BookRevisionCount>(10);
  const [genTheme, setGenTheme] = useState<BookRevisionTheme>("lecture_comprehension");
  const [genMode, setGenMode] = useState<BookQuizMode>("mixte");

  const [exportedIndices, setExportedIndices] = useState<number[]>([]);
  const [exportingErrors, setExportingErrors] = useState(false);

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

  async function handleExportOneError(qIdx: number) {
    const q = questions[qIdx];
    if (!q || exportedIndices.includes(qIdx)) return;
    setExportingErrors(true);
    try {
      await onCreateFlashcardFromError(buildFlashcardFromQuizQuestion(bookTitle, q));
      setExportedIndices((prev) => (prev.includes(qIdx) ? prev : [...prev, qIdx]));
    } finally {
      setExportingErrors(false);
    }
  }

  async function handleExportAllErrors() {
    const pending = wrongIndices.filter((idx) => !exportedIndices.includes(idx));
    if (pending.length === 0) return;
    setExportingErrors(true);
    try {
      for (const qIdx of pending) {
        const q = questions[qIdx];
        if (!q) continue;
        await onCreateFlashcardFromError(buildFlashcardFromQuizQuestion(bookTitle, q));
        setExportedIndices((prev) => (prev.includes(qIdx) ? prev : [...prev, qIdx]));
      }
    } finally {
      setExportingErrors(false);
    }
  }

  const currentQuestionIndex = indices[step];
  const currentAlreadyExported =
    currentQuestionIndex !== undefined && exportedIndices.includes(currentQuestionIndex);
  const pendingErrorsCount = wrongIndices.filter((idx) => !exportedIndices.includes(idx)).length;

  return (
    <section className={styles.card}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <h3 className={styles.cardTitle}>
          <CheckCircle2 size={17} />
          Quiz Lecture &amp; Compréhension ({questions.length} questions)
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
        </div>
      </div>

      {/* Sélecteur 10 / 20 / 30 questions + Mode (Contrôle de lecture / Compréhension) + Thème */}
      <div
        style={{
          display: "flex",
          gap: 10,
          alignItems: "flex-end",
          flexWrap: "wrap",
          padding: "10px 12px",
          borderRadius: 10,
          border: "1px solid var(--border, rgba(120, 120, 120, 0.22))",
          background: "var(--surface-2, rgba(120, 120, 120, 0.05))",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span className={styles.label}>Nombre de questions</span>
          <div style={{ display: "flex", gap: 6 }}>
            {REVISION_COUNT_OPTIONS.map((n) => (
              <button
                key={n}
                type="button"
                className={`${styles.chip} ${genCount === n ? styles.chipActive : ""}`}
                onClick={() => setGenCount(n)}
              >
                {n} Q
              </button>
            ))}
          </div>
        </div>

        <label className={styles.field} style={{ minWidth: 210, flex: "1 1 210px" }}>
          <span className={styles.label}>Mode de test</span>
          <select
            className={styles.select}
            value={genMode}
            onChange={(e) => setGenMode(e.target.value as BookQuizMode)}
          >
            {QUIZ_MODE_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className={styles.field} style={{ minWidth: 210, flex: "1 1 210px" }}>
          <span className={styles.label}>Aspect du livre</span>
          <select
            className={styles.select}
            value={genTheme}
            onChange={(e) => setGenTheme(e.target.value as BookRevisionTheme)}
          >
            {REVISION_THEME_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          className={styles.primaryBtn}
          disabled={offline || regenerating}
          title={offline ? "Indisponible hors-ligne" : `Générer ${genCount} questions de quiz uniques`}
          onClick={() => void onRegenerateQuiz({ count: genCount, theme: genTheme, quizMode: genMode })}
        >
          {regenerating ? <RefreshCw size={14} className={styles.spin} /> : <Sparkles size={14} />}
          {regenerating ? `Génération (${genCount})…` : `Générer ${genCount} questions`}
        </button>
      </div>

      {questions.length === 0 ? (
        <p className={styles.muted}>Aucune question disponible. Choisissez 10, 20 ou 30 questions et lancez la génération.</p>
      ) : finished ? (
        <div className={styles.card}>
          <h4 className={styles.cardTitle}>
            <Trophy size={18} />
            Bilan : {correctCount} / {indices.length} ({Math.round((correctCount / Math.max(1, indices.length)) * 100)} %)
          </h4>
          <p className={styles.muted} style={{ margin: 0 }}>
            {wrongIndices.length === 0
              ? "Excellent sans-faute ! Vous maîtrisez la lecture et la compréhension de cette œuvre."
              : `${wrongIndices.length} question(s) à consolider pour ancrer durablement ces repères.`}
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
            {pendingErrorsCount > 0 && (
              <button
                type="button"
                className={styles.iconBtn}
                disabled={exportingErrors}
                onClick={() => void handleExportAllErrors()}
              >
                <Layers size={14} />
                {exportingErrors
                  ? "Création…"
                  : `Transformer mes ${pendingErrorsCount} erreur(s) en flashcards SM-2`}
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
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span className={`${styles.badge} ${styles.badgeAccent}`}>
              Question {step + 1} / {indices.length}
            </span>
            <span className={styles.badge}>{flashcardCategoryLabel(activeQuestion.category)}</span>
            {activeQuestion.focus_mode && (
              <span className={styles.badge}>
                {activeQuestion.focus_mode === "controle_lecture"
                  ? "Contrôle de lecture"
                  : "Compréhension & Analyse"}
              </span>
            )}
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
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button type="button" className={styles.primaryBtn} onClick={() => void handleNext()}>
                  {step + 1 < indices.length ? "Question suivante" : "Voir le bilan"}
                </button>
                {selected !== activeQuestion.correct_index && currentQuestionIndex !== undefined && (
                  <button
                    type="button"
                    className={styles.iconBtn}
                    disabled={exportingErrors || currentAlreadyExported}
                    onClick={() => void handleExportOneError(currentQuestionIndex)}
                  >
                    <Layers size={14} />
                    {currentAlreadyExported ? "Ajoutée aux flashcards ✓" : "+ En faire une flashcard SM-2"}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
