"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  HelpCircle,
  Loader2,
  RotateCcw,
  Sparkles,
  Target,
} from "lucide-react";
import type { OscoursEntryMode, OscoursSourceOrigin } from "@/lib/flashback/oscoursApi";
import {
  buildDiagnosticSourceContext,
  DIAGNOSTIC_LEVEL_LABELS,
  evaluateOscoursDiagnostic,
  generateOscoursDiagnosticQuiz,
  type OscoursDiagnosticAnswer,
  type OscoursDiagnosticQuizDto,
} from "@/lib/flashback/oscoursDiagnostic";
import { OFFLINE_DISABLED_REASON } from "@/lib/offline-mode";
import { SmartMathContent } from "./RichMarkdownMath";
import oStyles from "./OscoursPanel.module.css";
import styles from "./StudioShell.module.css";

export interface OscoursDiagnosticCardProps {
  themeId: string;
  themeTitle: string;
  targetTopic?: string;
  isOffline: boolean;
  onStartTailoredPath: (
    entryMode: OscoursEntryMode,
    opts: { targetTopic: string; sourceContext: Record<string, unknown> },
  ) => void;
  onLaunchDiscoveryQuiz?: (topic: string) => void;
  onReturnToOrigin?: (origin: OscoursSourceOrigin) => void;
  onError: (msg: string) => void;
}

export function OscoursDiagnosticCard({
  themeId,
  themeTitle,
  targetTopic = "",
  isOffline,
  onStartTailoredPath,
  onLaunchDiscoveryQuiz,
  onReturnToOrigin,
  onError,
}: OscoursDiagnosticCardProps) {
  const [phase, setPhase] = useState<"idle" | "loading" | "quiz" | "result">("idle");
  const [quiz, setQuiz] = useState<OscoursDiagnosticQuizDto | null>(null);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, OscoursDiagnosticAnswer>>({});
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleLaunchDiagnostic = useCallback(async () => {
    if (isOffline || phase === "loading") {
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase("loading");
    setAnswers({});
    setCurrentIdx(0);
    try {
      const data = await generateOscoursDiagnosticQuiz(themeId, targetTopic, controller.signal);
      if (controller.signal.aborted) {
        return;
      }
      setQuiz(data);
      setPhase("quiz");
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setPhase("idle");
        onError(
          err instanceof Error ? err.message : "Impossible de lancer le mini-quiz diagnostic.",
        );
      }
    }
  }, [isOffline, onError, phase, targetTopic, themeId]);

  const handleReset = useCallback(() => {
    abortRef.current?.abort();
    setPhase("idle");
    setQuiz(null);
    setAnswers({});
    setCurrentIdx(0);
  }, []);

  const currentQuestion = quiz?.questions[currentIdx] ?? null;

  const handleAnswer = useCallback(
    (answer: OscoursDiagnosticAnswer) => {
      if (!quiz || !currentQuestion) {
        return;
      }
      const nextAnswers = { ...answers, [currentQuestion.id]: answer };
      setAnswers(nextAnswers);
      if (currentIdx + 1 >= quiz.questions.length) {
        setPhase("result");
      } else {
        setCurrentIdx((idx) => idx + 1);
      }
    },
    [answers, currentIdx, currentQuestion, quiz],
  );

  const evaluation = useMemo(() => {
    if (!quiz || phase !== "result") {
      return null;
    }
    return evaluateOscoursDiagnostic(quiz.questions, answers, quiz.target_topic || targetTopic);
  }, [answers, phase, quiz, targetTopic]);

  if (phase === "idle") {
    return (
      <div className={oStyles.diagnosticIntroCard}>
        <div className={oStyles.diagnosticIntroTop}>
          <span className={oStyles.diagnosticBadge}>
            <ClipboardCheck size={14} aria-hidden="true" />
            Mini-quiz diagnostic · 4 questions · ~1 min
          </span>
          <h3 className={oStyles.diagnosticTitle}>
            On vérifie vite où tu en es sur « {targetTopic.trim() || themeTitle} » ?
          </h3>
          <p className={oStyles.diagnosticSub}>
            Sans note ni pression : 4 petites questions express (avec un bouton{" "}
            <strong>« Je ne sais pas du tout »</strong>) pour savoir si on repart de zéro ou si,
            en fait, ça va déjà pas mal !
          </p>
        </div>
        <div className={oStyles.diagnosticIntroActions}>
          <button
            type="button"
            className={styles.btnPrimary}
            disabled={isOffline}
            title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
            onClick={() => void handleLaunchDiagnostic()}
          >
            <Sparkles size={15} aria-hidden="true" />
            Faire le mini-quiz diagnostic
          </button>
        </div>
      </div>
    );
  }

  if (phase === "loading") {
    return (
      <div className={oStyles.diagnosticCard}>
        <div className={oStyles.loadingHero} style={{ border: "none", padding: "1.4rem 0.5rem" }}>
          <Loader2 size={22} className="animate-spin" aria-hidden="true" />
          <strong>Préparation de tes 4 questions diagnostic…</strong>
          <span style={{ fontSize: "0.84rem", color: "var(--ink-secondary)" }}>
            Questions progressives tirées de ton cours, sans piège gratuit.
          </span>
        </div>
      </div>
    );
  }

  if (phase === "quiz" && quiz && currentQuestion) {
    const pct = Math.round(((currentIdx + 1) / Math.max(1, quiz.questions.length)) * 100);
    return (
      <div className={oStyles.diagnosticCard}>
        <div className={oStyles.stepTopBar}>
          <div>
            <span className={`${oStyles.stepCounter} tabular-nums`}>
              Diagnostic {currentIdx + 1} / {quiz.questions.length} ·{" "}
              {DIAGNOSTIC_LEVEL_LABELS[currentQuestion.level]}
            </span>
            <div className={oStyles.diagnosticConceptPill}>{currentQuestion.concept_tag}</div>
          </div>
          <button type="button" className={styles.btnGhost} onClick={handleReset}>
            Passer le diagnostic
          </button>
        </div>

        <div className={oStyles.progressTrack} aria-hidden="true">
          <div className={oStyles.progressFill} style={{ width: `${pct}%` }} />
        </div>

        <div className={oStyles.diagnosticQuestion}>
          <SmartMathContent text={currentQuestion.question} />
        </div>

        <div className={oStyles.microChoices}>
          {currentQuestion.choices.map((choice, cIdx) => (
            <button
              key={`${currentQuestion.id}-c-${cIdx}`}
              type="button"
              className={oStyles.microChoiceBtn}
              onClick={() => handleAnswer(cIdx)}
            >
              <SmartMathContent text={choice} />
            </button>
          ))}
          <button
            type="button"
            className={oStyles.diagnosticDontKnowBtn}
            onClick={() => handleAnswer("dont_know")}
          >
            <HelpCircle size={16} aria-hidden="true" />
            Je ne sais pas du tout (sans deviner)
          </button>
        </div>
      </div>
    );
  }

  if (phase === "result" && evaluation) {
    const verdictClass =
      evaluation.verdict === "all_good"
        ? oStyles.verdictAllGood
        : evaluation.verdict === "partial"
          ? oStyles.verdictPartial
          : oStyles.verdictFromScratch;

    const launchTailored = () => {
      onStartTailoredPath(evaluation.recommendedEntryMode, {
        targetTopic: evaluation.recommendedTopic,
        sourceContext: buildDiagnosticSourceContext(evaluation),
      });
    };

    return (
      <div className={`${oStyles.diagnosticCard} ${verdictClass}`}>
        <div className={oStyles.stepTopBar}>
          <div className={oStyles.heroTitleRow}>
            {evaluation.verdict === "all_good" ? (
              <CheckCircle2 size={22} color="var(--status-ok-ink, #059669)" aria-hidden="true" />
            ) : evaluation.verdict === "partial" ? (
              <Target size={22} color="var(--accent-primary, #7c3aed)" aria-hidden="true" />
            ) : (
              <AlertCircle size={22} color="#d97706" aria-hidden="true" />
            )}
            <div>
              <span className={`${oStyles.stepCounter} tabular-nums`}>
                Bilan diagnostic · {evaluation.score} / {evaluation.total} réussi(s)
              </span>
              <h3 className={oStyles.heroTitle}>{evaluation.headline}</h3>
            </div>
          </div>
          <button
            type="button"
            className={styles.btnGhost}
            disabled={isOffline}
            onClick={() => void handleLaunchDiagnostic()}
          >
            <RotateCcw size={13} aria-hidden="true" />
            Refaire
          </button>
        </div>

        <p className={oStyles.heroSub} style={{ margin: 0 }}>
          {evaluation.subtitle}
        </p>

        <div className={oStyles.diagnosticPillGroups}>
          {evaluation.masteredConcepts.length > 0 && (
            <div className={oStyles.sectionBlock}>
              <span className={oStyles.sectionLabel}>Déjà acquis</span>
              <div className={oStyles.chipRow}>
                {evaluation.masteredConcepts.map((concept) => (
                  <span key={`ok-${concept}`} className={oStyles.conceptPillOk}>
                    ✓ {concept}
                  </span>
                ))}
              </div>
            </div>
          )}

          {evaluation.weakConcepts.length > 0 && (
            <div className={oStyles.sectionBlock}>
              <span className={oStyles.sectionLabel}>À éclaircir ensemble</span>
              <div className={oStyles.chipRow}>
                {evaluation.weakConcepts.map((concept) => (
                  <span key={`weak-${concept}`} className={oStyles.conceptPillWeak}>
                    • {concept}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        {evaluation.missedQuestions.length > 0 && (
          <div className={oStyles.sectionBlock}>
            <span className={oStyles.sectionLabel}>Mini-débrief rapide</span>
            <div className={oStyles.diagnosticReviewList}>
              {evaluation.missedQuestions.map((item, idx) => (
                <div key={`missed-${idx}`} className={oStyles.diagnosticReviewItem}>
                  <strong>{item.concept_tag}</strong>
                  <span style={{ fontSize: "0.86rem", color: "var(--ink-secondary)" }}>
                    Réponse attendue : <SmartMathContent text={item.correct_choice} />
                  </span>
                  <div style={{ fontSize: "0.86rem" }}>
                    <SmartMathContent text={item.explanation} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className={oStyles.bridgeActions}>
          {evaluation.verdict === "all_good" ? (
            <>
              {onLaunchDiscoveryQuiz && (
                <button
                  type="button"
                  className={styles.btnPrimary}
                  onClick={() => onLaunchDiscoveryQuiz(themeTitle)}
                >
                  <Sparkles size={15} aria-hidden="true" />
                  Passer directement au Quiz
                </button>
              )}
              {onReturnToOrigin && (
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => onReturnToOrigin("course")}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  Retourner au Cours
                </button>
              )}
              <button
                type="button"
                className={styles.btnGhost}
                disabled={isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                onClick={launchTailored}
              >
                {evaluation.weakConcepts.length > 0
                  ? `Revoir juste « ${evaluation.weakConcepts[0]} »`
                  : "Quand même faire un parcours exos"}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className={styles.btnPrimary}
                disabled={isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                onClick={launchTailored}
              >
                <Sparkles size={15} aria-hidden="true" />
                {evaluation.verdict === "partial"
                  ? "Lancer mon parcours Déclic sur mes points faibles"
                  : "Lancer mon parcours Déclic depuis zéro"}
              </button>
              <button type="button" className={styles.btnGhost} onClick={handleReset}>
                Choisir un autre mode
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  return null;
}
