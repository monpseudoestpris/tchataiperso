"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  BookOpenCheck,
  Brain,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  FileWarning,
  Flame,
  Headphones,
  HelpCircle,
  Layers,
  LoaderCircle,
  Network,
  Printer,
  Sparkles,
  Timer,
  Trash2,
  Trophy,
  XCircle,
} from "lucide-react";
import { MathMarkdown } from "@/components/math-markdown";
import { VoiceRecorderButton } from "@/components/voice-recorder-button";
import { CourseMindMapView } from "@/components/course-mindmap-view";
import {
  deleteCourseArtifact,
  evaluateBlankPage,
  evaluateErroneousText,
  evaluateQaAnswer,
  formatVertexModelShort,
  generateCourseActivity,
  type BlankPageEvaluation,
  type CourseArtifactItem,
  type CourseDetail,
  type MindMapNode,
} from "@/lib/courses-api";
import styles from "./course-studio-modal.module.css";

type ActivitySubTab =
  | "flashcards"
  | "quiz"
  | "cloze"
  | "qa"
  | "mindmap"
  | "blank_page"
  | "erroneous_text"
  | "cheatsheet"
  | "mock_exam"
  | "podcast";

interface CourseActivitiesPanelProps {
  course: CourseDetail;
  artifacts: CourseArtifactItem[];
  overrideModel: string;
  sttEnabled?: boolean;
  onUpdated: () => Promise<void>;
  onPendingChange?: (count: number) => void;
}

export function CourseActivitiesPanel({
  course,
  artifacts,
  overrideModel,
  sttEnabled = true,
  onUpdated,
  onPendingChange,
}: CourseActivitiesPanelProps) {
  const [subTab, setSubTab] = useState<ActivitySubTab>("flashcards");
  const [count, setCount] = useState(10);
  const [mindmapDepth, setMindmapDepth] = useState(3);
  const [difficulty, setDifficulty] = useState<"easy" | "medium" | "hard">("medium");
  const [customPrompt, setCustomPrompt] = useState("");
  const [pendingTabs, setPendingTabs] = useState<Partial<Record<ActivitySubTab, boolean>>>({});
  const [progressByTab, setProgressByTab] = useState<Partial<Record<ActivitySubTab, string>>>({});
  const [errorByTab, setErrorByTab] = useState<Partial<Record<ActivitySubTab, string | null>>>({});
  const [noticeByTab, setNoticeByTab] = useState<Partial<Record<ActivitySubTab, string | null>>>({});

  // États interactifs locaux
  const [fcIndex, setFcIndex] = useState(0);
  const [fcFlipped, setFcFlipped] = useState(false);
  const [fcMastered, setFcMastered] = useState<Record<number, boolean>>({});
  const [quizAnswers, setQuizAnswers] = useState<Record<number, number>>({});
  const [quizFocusMode, setQuizFocusMode] = useState(true);
  const [quizCursor, setQuizCursor] = useState(0);
  const [bristolIndex, setBristolIndex] = useState(0);
  const [swipeStartX, setSwipeStartX] = useState<number | null>(null);
  const [streak, setStreak] = useState(0);
  const [sessionXp, setSessionXp] = useState(0);
  const [blankText, setBlankText] = useState("");
  const [errDraft, setErrDraft] = useState("");
  const [qaDrafts, setQaDrafts] = useState<Record<string, string>>({});
  const [qaFeedback, setQaFeedback] = useState<Record<string, { score_pct: number; feedback: string }>>({});

  const pendingCount = Object.values(pendingTabs).filter(Boolean).length;
  useEffect(() => {
    onPendingChange?.(pendingCount);
  }, [pendingCount, onPendingChange]);

  const listForTab = artifacts.filter((a) => a.kind === subTab);
  const latest = listForTab[0] || null;
  const isCurrentPending = Boolean(pendingTabs[subTab]);
  const currentError = errorByTab[subTab] || null;
  const currentNotice = noticeByTab[subTab] || null;

  const BATCHED_KINDS: ActivitySubTab[] = ["flashcards", "quiz", "cloze", "qa"];

  async function handleGenerate(kind: ActivitySubTab, appendArtifactId: string | null = null) {
    if (pendingTabs[kind]) return;
    setPendingTabs((p) => ({ ...p, [kind]: true }));
    setErrorByTab((p) => ({ ...p, [kind]: null }));
    setNoticeByTab((p) => ({ ...p, [kind]: null }));

    const isBatched = BATCHED_KINDS.includes(kind);
    const totalTarget = appendArtifactId ? 5 : kind === "mindmap" ? mindmapDepth : count;
    const batchSize = isBatched ? 5 : totalTarget;
    const totalBatches = isBatched ? Math.max(1, Math.ceil(totalTarget / batchSize)) : 1;

    try {
      let currentArtifactId: string | null = appendArtifactId;
      let totalSrsAdded = 0;
      let lastModelUsed = "";

      for (let batchIdx = 0; batchIdx < totalBatches; batchIdx++) {
        const remaining = totalTarget - batchIdx * batchSize;
        const thisCount = isBatched ? Math.min(batchSize, remaining) : totalTarget;

        if (isBatched) {
          setProgressByTab((p) => ({
            ...p,
            [kind]:
              totalBatches > 1
                ? `Lot ${batchIdx + 1}/${totalBatches} (+${thisCount} sans doublons)…`
                : `Génération de +${thisCount} éléments…`,
          }));
        }

        const res = await generateCourseActivity(course.id, {
          kind,
          count: thisCount,
          difficulty,
          custom_prompt: customPrompt,
          override_model: overrideModel,
          add_to_srs: kind === "flashcards",
          append_to_artifact_id: currentArtifactId,
        });

        currentArtifactId = res.artifact.id;
        lastModelUsed = res.artifact.model_used;
        totalSrsAdded += res.srs_added || 0;

        if (!appendArtifactId && batchIdx === 0) {
          if (kind === "quiz") setQuizAnswers({});
          if (kind === "flashcards") {
            setFcIndex(0);
            setFcFlipped(false);
          }
        }

        // Affichage progressif immédiat dès la réception de chaque lot de 5
        await onUpdated();
      }

      setNoticeByTab((p) => ({
        ...p,
        [kind]: `${formatVertexModelShort(lastModelUsed)}${totalSrsAdded ? ` · +${totalSrsAdded} SM-2` : ""}`,
      }));
    } catch (e) {
      setErrorByTab((p) => ({ ...p, [kind]: e instanceof Error ? e.message : "Erreur de génération." }));
    } finally {
      setPendingTabs((p) => ({ ...p, [kind]: false }));
      setProgressByTab((p) => ({ ...p, [kind]: undefined }));
    }
  }

  async function handleBlankPageSubmit() {
    if (!blankText.trim() || pendingTabs.blank_page) return;
    setPendingTabs((p) => ({ ...p, blank_page: true }));
    setErrorByTab((p) => ({ ...p, blank_page: null }));
    try {
      const res = await evaluateBlankPage(course.id, blankText, overrideModel);
      setNoticeByTab((p) => ({
        ...p,
        blank_page: `Score ${res.evaluation.score_pct}% · ${formatVertexModelShort(res.artifact.model_used)}${res.srs_added ? ` · +${res.srs_added} SM-2` : ""}`,
      }));
      await onUpdated();
    } catch (e) {
      setErrorByTab((p) => ({ ...p, blank_page: e instanceof Error ? e.message : "Erreur d'évaluation Page Blanche." }));
    } finally {
      setPendingTabs((p) => ({ ...p, blank_page: false }));
    }
  }

  const families: Array<{
    id: string;
    title: string;
    sub: string;
    activeClass: string;
    items: Array<{ id: ActivitySubTab; label: string; icon: React.ReactNode }>;
  }> = [
    {
      id: "cards",
      title: "Cartes & Fiches",
      sub: "Mémoriser l'essentiel vite",
      activeClass: styles.familyCard1Active,
      items: [
        { id: "flashcards", label: "Cartes 3D", icon: <Layers size={14} /> },
        { id: "cheatsheet", label: "Fiches Bristol", icon: <Sparkles size={14} /> },
      ],
    },
    {
      id: "challenges",
      title: "Défis & Quiz",
      sub: "Tester ses réflexes",
      activeClass: styles.familyCard2Active,
      items: [
        { id: "quiz", label: "Quiz Express", icon: <ClipboardCheck size={14} /> },
        { id: "cloze", label: "Textes à trous", icon: <BookOpenCheck size={14} /> },
        { id: "erroneous_text", label: "Texte piégé", icon: <FileWarning size={14} /> },
        { id: "qa", label: "Questions Flash", icon: <HelpCircle size={14} /> },
      ],
    },
    {
      id: "exam",
      title: "Mémoire & Contrôle",
      sub: "Prêt pour l'évaluation",
      activeClass: styles.familyCard3Active,
      items: [
        { id: "blank_page", label: "Page Blanche", icon: <Brain size={14} /> },
        { id: "mock_exam", label: "Contrôle Blanc /20", icon: <Timer size={14} /> },
      ],
    },
    {
      id: "visual",
      title: "Visuel & Audio",
      sub: "Comprendre autrement",
      activeClass: styles.familyCard4Active,
      items: [
        { id: "mindmap", label: "Mind Map", icon: <Network size={14} /> },
        { id: "podcast", label: "Podcast Audio", icon: <Headphones size={14} /> },
      ],
    },
  ];
  const activeFamily = families.find((f) => f.items.some((it) => it.id === subTab)) || families[0];

  const flashcards = (latest?.payload?.flashcards as Array<{ front: string; back: string; category?: string }>) || [];
  const quizItems =
    (latest?.payload?.quiz as Array<{ question: string; options: string[]; correct_index: number; explanation?: string }>) || [];
  const clozeItems = (latest?.payload?.cloze as Array<{ text: string; answers?: string[]; hint?: string }>) || [];
  const qaItems =
    (latest?.payload?.items as Array<{ id: string; question: string; expected_answer: string; key_points?: string[] }>) || [];
  const mindmapRoot = latest?.payload?.root as MindMapNode | undefined;
  const blankEval = latest?.payload?.evaluation as BlankPageEvaluation | undefined;
  const erroneousErrors =
    (latest?.payload?.errors as Array<{ id?: string; wrong_excerpt: string; correction: string; explanation?: string }>) || [];
  const errEval = latest?.payload?.last_evaluation as
    | { score_pct: number; found: string[]; missed: string[]; feedback: string }
    | undefined;
  const examSections =
    (latest?.payload?.sections as Array<{
      title: string;
      points: number;
      questions: Array<{ id: string; prompt: string; points: number; expected_answer: string }>;
    }>) || [];
  const podcastSegments = (latest?.payload?.segments as Array<{ speaker: string; text: string }>) || [];

  return (
    <div>
      {/* 4 Grandes Familles Visuelles + Barre XP/Série */}
      <div className={styles.activityFamiliesGrid}>
        {families.map((fam) => {
          const isFamActive = fam.id === activeFamily.id;
          const famBusy = fam.items.some((it) => Boolean(pendingTabs[it.id]));
          return (
            <button
              key={fam.id}
              type="button"
              className={`${styles.familyCard} ${isFamActive ? fam.activeClass : ""}`}
              onClick={() => setSubTab(fam.items[0].id)}
            >
              <div className={styles.familyCardTitle}>
                <span>{fam.title}</span>
                {famBusy && <LoaderCircle size={13} className="animate-spin" />}
              </div>
              <div className={styles.familyCardSub}>{fam.sub}</div>
            </button>
          );
        })}
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
        <div className={styles.navPills}>
          {activeFamily.items.map((t) => {
            const tabBusy = Boolean(pendingTabs[t.id]);
            const hasSaved = artifacts.some((a) => a.kind === t.id);
            return (
              <button
                key={t.id}
                type="button"
                className={`${styles.pill} ${subTab === t.id ? styles.pillActive : ""}`}
                onClick={() => setSubTab(t.id)}
              >
                {tabBusy ? <LoaderCircle size={12} className="animate-spin" /> : t.icon}
                {t.label}
                {hasSaved && <span style={{ width: 6, height: 6, borderRadius: 99, background: "#16a34a" }} />}
              </button>
            );
          })}
        </div>

        <div className={styles.masteryStrip}>
          {streak > 0 && (
            <span className={styles.xpBadge}>
              <Flame size={13} /> Série : {streak}
            </span>
          )}
          <span className={styles.xpBadge}>
            <Trophy size={13} /> +{sessionXp} XP
          </span>
        </div>
      </div>

      {currentError && (
        <div className={styles.errorBanner}>
          <span>{currentError}</span>
          <button
            type="button"
            className={styles.btn}
            onClick={() => setErrorByTab((p) => ({ ...p, [subTab]: null }))}
          >
            Fermer
          </button>
        </div>
      )}

      {/* Barre de génération pour les activités génératives */}
      {subTab !== "blank_page" && (
        <div className={styles.card}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            {subTab === "mindmap" && (
              <select
                className={styles.select}
                style={{ width: "auto" }}
                value={mindmapDepth}
                onChange={(e) => setMindmapDepth(Number(e.target.value))}
                aria-label="Profondeur de la Mind Map"
              >
                <option value={2}>Profondeur : 2 niveaux (Synthèse)</option>
                <option value={3}>Profondeur : 3 niveaux (Standard)</option>
                <option value={4}>Profondeur : 4 niveaux (Détaillé)</option>
                <option value={5}>Profondeur : 5 niveaux (Exhaustif)</option>
              </select>
            )}
            {["flashcards", "quiz", "cloze", "qa", "erroneous_text"].includes(subTab) && (
              <>
                <select
                  className={styles.select}
                  style={{ width: "auto" }}
                  value={count}
                  onChange={(e) => setCount(Number(e.target.value))}
                  aria-label="Longueur"
                >
                  <option value={5}>5 éléments</option>
                  <option value={10}>10 éléments</option>
                  <option value={15}>15 éléments</option>
                  <option value={20}>20 éléments</option>
                </select>
                <select
                  className={styles.select}
                  style={{ width: "auto" }}
                  value={difficulty}
                  onChange={(e) => setDifficulty(e.target.value as "easy" | "medium" | "hard")}
                  aria-label="Difficulté"
                >
                  <option value="easy">Facile</option>
                  <option value="medium">Moyen</option>
                  <option value="hard">Difficile / Examen</option>
                </select>
              </>
            )}
            <input
              className={styles.input}
              style={{ flex: 1, minWidth: 180 }}
              placeholder="Consigne optionnelle (ex: insister sur le chapitre 2...)"
              value={customPrompt}
              onChange={(e) => setCustomPrompt(e.target.value)}
            />
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              disabled={isCurrentPending}
              onClick={() => void handleGenerate(subTab, null)}
            >
              {isCurrentPending ? <LoaderCircle size={15} className="animate-spin" /> : <Sparkles size={15} />}
              {isCurrentPending ? "Génération..." : "Générer"}
            </button>
            {latest && BATCHED_KINDS.includes(subTab) && (
              <button
                type="button"
                className={styles.btn}
                disabled={isCurrentPending}
                onClick={() => void handleGenerate(subTab, latest.id)}
                title="Ajouter 5 nouveaux éléments sans répéter ceux déjà générés"
              >
                + 5 nouveaux
              </button>
            )}
          </div>
          {(isCurrentPending || latest?.model_used || currentNotice) && (
            <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              {isCurrentPending ? (
                <span className={styles.modelTagDiscrete}>
                  <LoaderCircle size={10} className="animate-spin" />
                  {progressByTab[subTab] || "En cours"} · {formatVertexModelShort(overrideModel || course.auto_model_last)} (onglets libres)
                </span>
              ) : (
                <>
                  {latest?.model_used && (
                    <span className={styles.modelTagDiscrete} title={`Modèle IA : ${latest.model_used}`}>
                      <Sparkles size={10} /> {formatVertexModelShort(latest.model_used)}
                    </span>
                  )}
                  {currentNotice && (
                    <span className={styles.modelTagDiscrete}>{currentNotice}</span>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* 1. FLASHCARDS 3D RETOURNABLES AU CLIC */}
      {subTab === "flashcards" && flashcards.length > 0 && (() => {
        const safeIdx = Math.min(fcIndex, flashcards.length - 1);
        const card = flashcards[safeIdx];
        const masteredCount = Object.values(fcMastered).filter(Boolean).length;
        const pct = Math.round(((safeIdx + 1) / flashcards.length) * 100);
        return (
          <div className={styles.fcStageWrap}>
            <div className={styles.fcControlsRow}>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <span className={`${styles.badge} ${styles.badgePrimary}`}>
                  Carte {safeIdx + 1} / {flashcards.length}
                </span>
                <span className={`${styles.badge} ${styles.badgeSuccess}`}>
                  Maîtrisées : {masteredCount} / {flashcards.length}
                </span>
              </div>
              {latest?.model_used && (
                <span className={styles.modelTagDiscrete} title={latest.model_used}>
                  <Sparkles size={10} /> {formatVertexModelShort(latest.model_used)}
                </span>
              )}
            </div>

            <div className={styles.fcProgressTrack}>
              <div className={styles.fcProgressFill} style={{ width: `${pct}%` }} />
            </div>

            <div className={styles.fcScene}>
              <button
                type="button"
                className={styles.fcCardBtn}
                onClick={() => setFcFlipped((f) => !f)}
                aria-label={fcFlipped ? "Afficher la question" : "Retourner la carte pour voir la réponse"}
              >
                <div className={`${styles.fc3dInner} ${fcFlipped ? styles.fc3dFlipped : ""}`}>
                  {/* Face Recto */}
                  <div className={`${styles.fcFace} ${styles.fcFaceFront}`}>
                    <div className={styles.fcFaceTop}>
                      <span className={`${styles.badge} ${styles.badgePrimary}`}>Question</span>
                      {card?.category && <span className={styles.badge}>{card.category}</span>}
                    </div>
                    <div className={styles.fcFaceContent}>
                      <strong>
                        <MathMarkdown inline content={card?.front || ""} />
                      </strong>
                    </div>
                    <div className={styles.fcFaceHint}>Cliquer sur la carte pour la retourner</div>
                  </div>

                  {/* Face Verso */}
                  <div className={`${styles.fcFace} ${styles.fcFaceBack}`}>
                    <div className={styles.fcFaceTop}>
                      <span className={`${styles.badge} ${styles.badgeSuccess}`}>Réponse</span>
                      {card?.category && <span className={styles.badge}>{card.category}</span>}
                    </div>
                    <div className={styles.fcFaceContent}>
                      <MathMarkdown content={card?.back || ""} />
                    </div>
                    <div className={styles.fcFaceHint}>Cliquer pour revenir à la question</div>
                  </div>
                </div>
              </button>
            </div>

            <div className={styles.fcControlsRow}>
              <button
                type="button"
                className={styles.btn}
                onClick={() => {
                  setFcIndex((safeIdx - 1 + flashcards.length) % flashcards.length);
                  setFcFlipped(false);
                }}
              >
                ← Précédente
              </button>

              <div style={{ display: "flex", gap: 6 }}>
                <button
                  type="button"
                  className={styles.btn}
                  onClick={() => {
                    setFcMastered((p) => ({ ...p, [safeIdx]: false }));
                    setStreak(0);
                    setFcIndex((safeIdx + 1) % flashcards.length);
                    setFcFlipped(false);
                  }}
                >
                  À revoir
                </button>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnPrimary}`}
                  onClick={() => {
                    if (!fcMastered[safeIdx]) {
                      setSessionXp((x) => x + 10);
                      setStreak((s) => s + 1);
                    }
                    setFcMastered((p) => ({ ...p, [safeIdx]: true }));
                    setFcIndex((safeIdx + 1) % flashcards.length);
                    setFcFlipped(false);
                  }}
                >
                  <CheckCircle2 size={14} /> Maîtrisée (+10 XP)
                </button>
              </div>

              <button
                type="button"
                className={styles.btn}
                onClick={() => {
                  setFcIndex((safeIdx + 1) % flashcards.length);
                  setFcFlipped(false);
                }}
              >
                Suivante →
              </button>
            </div>

            <div className={styles.fcDotsRow}>
              {flashcards.map((_, i) => (
                <button
                  key={`dot-${i}`}
                  type="button"
                  aria-label={`Aller à la carte ${i + 1}`}
                  className={[
                    styles.fcDot,
                    i === safeIdx ? styles.fcDotActive : "",
                    fcMastered[i] && i !== safeIdx ? styles.fcDotMastered : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => {
                    setFcIndex(i);
                    setFcFlipped(false);
                  }}
                />
              ))}
            </div>
          </div>
        );
      })()}

      {/* 2. QUIZ QCM INTERACTIF SOIGNÉ */}
      {subTab === "quiz" && quizItems.length > 0 && (() => {
        const answeredCount = Object.keys(quizAnswers).length;
        const correctCount = quizItems.reduce(
          (acc, q, qi) => acc + (quizAnswers[qi] === q.correct_index ? 1 : 0),
          0,
        );
        const pctAnswered = Math.round((answeredCount / quizItems.length) * 100);
        const safeCursor = Math.min(quizCursor, quizItems.length - 1);
        const visibleIndices = quizFocusMode ? [safeCursor] : quizItems.map((_, i) => i);
        const letters = ["A", "B", "C", "D", "E", "F"];

        return (
          <div className={styles.quizWrap}>
            <div className={styles.quizScoreBar}>
              <div className={styles.quizScoreTop}>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <span className={`${styles.badge} ${styles.badgePrimary}`}>
                    {answeredCount} / {quizItems.length} répondues
                  </span>
                  <span className={`${styles.badge} ${styles.badgeSuccess}`}>
                    Score : {correctCount} / {answeredCount || quizItems.length}
                    {answeredCount > 0 ? ` (${Math.round((correctCount / answeredCount) * 100)}%)` : ""}
                  </span>
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <button
                    type="button"
                    className={`${styles.pill} ${quizFocusMode ? styles.pillActive : ""}`}
                    onClick={() => setQuizFocusMode((v) => !v)}
                  >
                    {quizFocusMode ? "Mode Focus (1 par 1)" : "Mode Liste complète"}
                  </button>
                  {answeredCount > 0 && (
                    <button
                      type="button"
                      className={styles.pill}
                      onClick={() => {
                        setQuizAnswers({});
                        setQuizCursor(0);
                      }}
                    >
                      Recommencer
                    </button>
                  )}
                </div>
              </div>
              <div className={styles.fcProgressTrack}>
                <div className={styles.fcProgressFill} style={{ width: `${pctAnswered}%` }} />
              </div>
            </div>

            {visibleIndices.map((qi) => {
              const q = quizItems[qi];
              const chosen = quizAnswers[qi];
              const hasAnswered = chosen !== undefined;
              return (
                <div key={`q-${qi}`} className={styles.quizCard}>
                  <h4 className={styles.quizQuestionTitle}>
                    <span className={styles.courseSectionNum}>{String(qi + 1).padStart(2, "0")}</span>
                    <span>
                      <MathMarkdown inline content={q.question} />
                    </span>
                  </h4>
                  <div className={styles.quizOptionsGrid}>
                    {(q.options || []).map((opt, oi) => {
                      const isPicked = chosen === oi;
                      const isCorrect = oi === q.correct_index;
                      const stateClass = !hasAnswered
                        ? ""
                        : isCorrect
                          ? styles.quizOptionCorrect
                          : isPicked
                            ? styles.quizOptionWrong
                            : styles.quizOptionMuted;
                      return (
                        <button
                          key={`opt-${oi}`}
                          type="button"
                          className={`${styles.quizOptionBtn} ${stateClass}`}
                          onClick={() => {
                            if (quizAnswers[qi] === undefined) {
                              if (oi === q.correct_index) {
                                setSessionXp((x) => x + 15);
                                setStreak((s) => s + 1);
                              } else {
                                setStreak(0);
                              }
                            }
                            setQuizAnswers((p) => ({ ...p, [qi]: oi }));
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                            <span className={styles.quizOptionLetter}>{letters[oi] || oi + 1}</span>
                            <span>
                              <MathMarkdown inline content={opt} />
                            </span>
                          </div>
                          {hasAnswered && isCorrect && <CheckCircle2 size={17} color="#16a34a" />}
                          {hasAnswered && isPicked && !isCorrect && <XCircle size={17} color="#dc2626" />}
                        </button>
                      );
                    })}
                  </div>
                  {hasAnswered && q.explanation && (
                    <div className={styles.quizExplanation}>
                      <strong style={{ display: "block", marginBottom: 3 }}>
                        {chosen === q.correct_index ? "Bonne réponse !" : "Explication :"}
                      </strong>
                      <MathMarkdown inline content={q.explanation} />
                    </div>
                  )}
                </div>
              );
            })}

            {quizFocusMode && quizItems.length > 1 && (
              <div className={styles.fcControlsRow}>
                <button
                  type="button"
                  className={styles.btn}
                  disabled={safeCursor === 0}
                  onClick={() => setQuizCursor((c) => Math.max(0, c - 1))}
                >
                  ← Précédente
                </button>
                <span className={styles.badge}>
                  Question {safeCursor + 1} / {quizItems.length}
                </span>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnPrimary}`}
                  disabled={safeCursor >= quizItems.length - 1}
                  onClick={() => setQuizCursor((c) => Math.min(quizItems.length - 1, c + 1))}
                >
                  Suivante →
                </button>
              </div>
            )}
          </div>
        );
      })()}

      {/* 3. CLOZE */}
      {subTab === "cloze" && clozeItems.length > 0 && (
        <div className={styles.card}>
          {clozeItems.map((c, idx) => (
            <details key={`cl-${idx}`} style={{ marginBottom: 12 }}>
              <summary style={{ cursor: "pointer", fontWeight: 600, lineHeight: 1.65 }}>
                {idx + 1}.{" "}
                <MathMarkdown inline content={c.text.replace(/\{\{.+?\}\}/g, " [ _____ ] ")} />
              </summary>
              <div style={{ fontSize: 13.5, color: "var(--primary)", marginTop: 6 }}>
                <strong>Réponse :</strong>{" "}
                <MathMarkdown
                  inline
                  content={`${(c.answers || []).join(", ")}${c.hint ? ` (${c.hint})` : ""}`}
                />
              </div>
            </details>
          ))}
        </div>
      )}

      {/* 4. QUESTION / RÉPONSES OUVERTES */}
      {subTab === "qa" && qaItems.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {qaItems.map((item, idx) => {
            const fb = qaFeedback[item.id];
            return (
              <div key={item.id || idx} className={styles.card}>
                <strong style={{ display: "block", marginBottom: 8, lineHeight: 1.6 }}>
                  {idx + 1}. <MathMarkdown inline content={item.question} />
                </strong>
                <textarea
                  className={styles.textarea}
                  rows={3}
                  placeholder="Rédigez votre réponse..."
                  value={qaDrafts[item.id] || ""}
                  onChange={(e) => setQaDrafts((p) => ({ ...p, [item.id]: e.target.value }))}
                />
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnPrimary}`}
                    onClick={async () => {
                      const ans = (qaDrafts[item.id] || "").trim();
                      if (!ans) return;
                      const res = await evaluateQaAnswer(course.id, {
                        question: item.question,
                        expected_answer: item.expected_answer,
                        student_answer: ans,
                        override_model: overrideModel,
                      });
                      setQaFeedback((p) => ({ ...p, [item.id]: res.evaluation }));
                    }}
                  >
                    Corriger ma réponse
                  </button>
                </div>
                {fb && (
                  <div style={{ marginTop: 10, padding: 10, borderRadius: 8, background: "var(--bg)" }}>
                    <strong>Score : {fb.score_pct}%</strong> —{" "}
                    <MathMarkdown inline content={fb.feedback} />
                  </div>
                )}
                <details style={{ marginTop: 8 }}>
                  <summary style={{ cursor: "pointer", fontSize: 12.5, color: "var(--muted)" }}>
                    Voir la réponse modèle
                  </summary>
                  <div style={{ fontSize: 13.5, marginTop: 6 }}>
                    <MathMarkdown className={styles.courseProse} content={item.expected_answer} />
                  </div>
                </details>
              </div>
            );
          })}
        </div>
      )}

      {/* 5. MIND MAP (Markmap interactif avec profondeur réglable) */}
      {subTab === "mindmap" && mindmapRoot && (
        <CourseMindMapView key={latest?.id || "mm"} root={mindmapRoot} modelUsed={latest?.model_used} />
      )}

      {/* 6. PAGE BLANCHE */}
      {subTab === "blank_page" && (
        <div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle} style={{ marginBottom: 8 }}>
              Mode Page Blanche — Rappel libre
            </h3>
            <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0 }}>
              Écrivez ou dictez à l&apos;oral tout ce que vous savez de mémoire sur « {course.title} ». L&apos;IA compare avec votre cours et ajoute automatiquement vos oublis à la répétition espacée.
            </p>
            <textarea
              className={styles.textarea}
              rows={7}
              placeholder="Décrivez tout ce dont vous vous souvenez : définitions, dates, mécanismes, formules, exemples..."
              value={blankText}
              onChange={(e) => setBlankText(e.target.value)}
            />
            <div style={{ display: "flex", gap: 8, marginTop: 10, alignItems: "center", flexWrap: "wrap" }}>
              <VoiceRecorderButton
                sttEnabled={sttEnabled}
                disabled={Boolean(pendingTabs.blank_page)}
                onTranscribed={(txt) => setBlankText((p) => (p ? `${p} ${txt}` : txt))}
                onError={(msg) => setErrorByTab((p) => ({ ...p, blank_page: msg }))}
              />
              <button
                type="button"
                className={`${styles.btn} ${styles.btnPrimary}`}
                disabled={!blankText.trim() || Boolean(pendingTabs.blank_page)}
                onClick={() => void handleBlankPageSubmit()}
              >
                {pendingTabs.blank_page ? <LoaderCircle size={15} className="animate-spin" /> : <Brain size={15} />}
                {pendingTabs.blank_page ? "Évaluation en cours..." : "Évaluer ma restitution"}
              </button>
              {pendingTabs.blank_page && (
                <span className={styles.modelTagDiscrete}>
                  <Sparkles size={10} /> {formatVertexModelShort(overrideModel || course.auto_model_last)}
                </span>
              )}
            </div>
          </div>

          {blankEval && (
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <h4 className={styles.cardTitle}>Dernier bilan : {blankEval.score_pct}% de couverture</h4>
                {latest?.model_used && (
                  <span className={styles.modelTagDiscrete} title={latest.model_used}>
                    <Sparkles size={10} /> {formatVertexModelShort(latest.model_used)}
                  </span>
                )}
              </div>
              <div style={{ fontSize: 13.5, marginBottom: 10 }}>
                <MathMarkdown content={blankEval.summary} />
              </div>
              <div style={{ display: "grid", gap: 10 }}>
                <div>
                  <strong style={{ color: "#15803d", display: "flex", alignItems: "center", gap: 5 }}>
                    <CheckCircle2 size={15} /> Acquis ({(blankEval.mastered || []).length})
                  </strong>
                  <ul>
                    {(blankEval.mastered || []).map((m, i) => (
                      <li key={i}>
                        <MathMarkdown inline content={m} />
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <strong style={{ color: "#dc2626", display: "flex", alignItems: "center", gap: 5 }}>
                    <XCircle size={15} /> Oublis majeurs ({(blankEval.missed || []).length})
                  </strong>
                  <ul>
                    {(blankEval.missed || []).map((m, i) => (
                      <li key={i}>
                        <strong>
                          <MathMarkdown inline content={m.concept} />
                        </strong>{" "}
                        : <MathMarkdown inline content={m.detail} />
                      </li>
                    ))}
                  </ul>
                </div>
                {(blankEval.errors || []).length > 0 && (
                  <div>
                    <strong style={{ color: "#b45309", display: "flex", alignItems: "center", gap: 5 }}>
                      <AlertTriangle size={15} /> Imprécisions / erreurs
                    </strong>
                    <ul>
                      {blankEval.errors.map((er, i) => (
                        <li key={i}>
                          « <MathMarkdown inline content={er.claim} /> » →{" "}
                          <strong>
                            <MathMarkdown inline content={er.correction} />
                          </strong>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 7. TEXTE ERRONÉ À CORRIGER */}
      {subTab === "erroneous_text" && latest && (
        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <h3 className={styles.cardTitle}>Texte erroné à corriger</h3>
            <span className={styles.badge}>{erroneousErrors.length} erreurs cachées</span>
          </div>
          <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 10 }}>
            <MathMarkdown inline content={String(latest.payload.instructions || "")} />
          </div>
          <div
            style={{
              padding: "16px 20px",
              borderRadius: 12,
              border: "1px solid var(--border-subtle, var(--line))",
              background: "var(--bg-canvas, var(--bg))",
              marginBottom: 14,
              lineHeight: 1.78,
            }}
          >
            <MathMarkdown
              className={styles.courseProse}
              content={String(latest.payload.erroneous_text || "")}
            />
          </div>
          <textarea
            className={styles.textarea}
            rows={4}
            placeholder="Listez les erreurs repérées et leurs corrections..."
            value={errDraft}
            onChange={(e) => setErrDraft(e.target.value)}
          />
          <div style={{ display: "flex", gap: 8, marginTop: 10, alignItems: "center" }}>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              disabled={!errDraft.trim() || Boolean(pendingTabs.erroneous_text)}
              onClick={async () => {
                setPendingTabs((p) => ({ ...p, erroneous_text: true }));
                try {
                  await evaluateErroneousText(course.id, latest.id, errDraft, overrideModel);
                  await onUpdated();
                } catch (e) {
                  setErrorByTab((p) => ({
                    ...p,
                    erroneous_text: e instanceof Error ? e.message : "Erreur de correction.",
                  }));
                } finally {
                  setPendingTabs((p) => ({ ...p, erroneous_text: false }));
                }
              }}
            >
              {pendingTabs.erroneous_text && <LoaderCircle size={14} className="animate-spin" />}
              Vérifier mes corrections
            </button>
          </div>
          {errEval && (
            <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: "var(--bg)" }}>
              <strong>Score : {errEval.score_pct}%</strong> —{" "}
              <MathMarkdown inline content={errEval.feedback} />
            </div>
          )}
          <details style={{ marginTop: 12 }}>
            <summary style={{ cursor: "pointer", fontSize: 13, fontWeight: 600 }}>Afficher le corrigé officiel</summary>
            <ul style={{ marginTop: 8, lineHeight: 1.7 }}>
              {erroneousErrors.map((e, i) => (
                <li key={i} style={{ marginBottom: 6 }}>
                  <strong>
                    <MathMarkdown inline content={e.wrong_excerpt} />
                  </strong>{" "}
                  → <MathMarkdown inline content={e.correction} />
                  {e.explanation ? (
                    <>
                      {" "}
                      (<MathMarkdown inline content={e.explanation} />)
                    </>
                  ) : null}
                </li>
              ))}
            </ul>
          </details>
        </div>
      )}

      {/* 8. FICHES EXPRESS CARTONNÉES BRISTOL (1 grande fiche à l'écran + swipe + impression couleur fiche par fiche) */}
      {subTab === "cheatsheet" && latest && (() => {
        const rawCards = (latest.payload.cards as Array<{
          title?: string;
          category?: string;
          content_markdown?: string;
          tip?: string;
        }>) || [];
        const fallbackMd = String(latest.payload.markdown || "");
        const bristolCards =
          rawCards.length > 0
            ? rawCards
            : fallbackMd
                .split(/(?=^#{2,3}\s+)/m)
                .map((chunk) => chunk.trim())
                .filter(Boolean)
                .map((chunk, i) => {
                  const lines = chunk.split("\n");
                  const heading = lines[0].replace(/^#+\s*/, "").trim() || `Idée ${i + 1}`;
                  const body = lines.slice(1).join("\n").trim() || chunk;
                  return { title: heading, category: "Notion clé", content_markdown: body, tip: "" };
                });

        const totalBristol = bristolCards.length;
        const safeBristolIdx = totalBristol > 0 ? Math.min(bristolIndex, totalBristol - 1) : 0;

        function goPrevBristol() {
          if (totalBristol <= 1) return;
          setBristolIndex((safeBristolIdx - 1 + totalBristol) % totalBristol);
        }

        function goNextBristol() {
          if (totalBristol <= 1) return;
          setBristolIndex((safeBristolIdx + 1) % totalBristol);
        }

        function printBristolSelection(indices: number[]) {
          const pagesHtml = indices
            .map((i) => {
              const el = document.getElementById(`bristol-dom-card-${i}`);
              if (!el) return "";
              return `<div class="bristol-print-page">${el.outerHTML}</div>`;
            })
            .filter(Boolean)
            .join("\n");
          if (!pagesHtml) return;

          const headStyles = Array.from(document.querySelectorAll('link[rel="stylesheet"], style'))
            .map((node) => node.outerHTML)
            .join("\n");

          const safeCourseTitle = String(course.title ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
          const cleanHeadStyles = headStyles.replace(/<script\b[\s\S]*?(?:<\/script>|$)/gi, "");
          const cleanPagesHtml = pagesHtml.replace(/<script\b[\s\S]*?(?:<\/script>|$)/gi, "");

          const docHtml = `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<title>Fiches Bristol — ${safeCourseTitle}</title>
${cleanHeadStyles}
<style>
  @page { size: A4 landscape; margin: 14mm; }
  *, *::before, *::after {
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
    color-adjust: exact !important;
  }
  html, body {
    margin: 0 !important;
    padding: 0 !important;
    background: #ffffff !important;
    color: #1c1917 !important;
    font-family: "Plus Jakarta Sans", system-ui, sans-serif;
  }
  .no-print-btn { display: none !important; }
  .bristol-print-page {
    width: 100%;
    min-height: 170mm;
    display: flex;
    flex-direction: column;
    justify-content: flex-start;
    padding: 4mm 0;
    page-break-after: always;
    break-after: page;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .bristol-print-page:last-child {
    page-break-after: auto;
    break-after: auto;
  }
  .bristol-print-page > article {
    display: flex !important;
    width: 100% !important;
    max-width: 100% !important;
    border-radius: 14px !important;
    border: 2px solid #d97706 !important;
    background-color: #fffdf5 !important;
    background-image: repeating-linear-gradient(
      to bottom,
      transparent 0px,
      transparent 29px,
      rgba(59, 130, 246, 0.16) 29px,
      rgba(59, 130, 246, 0.16) 30px
    ) !important;
    box-shadow: none !important;
    padding: 0 26px 24px !important;
    font-size: 16px !important;
  }
  .bristol-print-page > article > header {
    background: #fef3c7 !important;
    border-bottom: 2.5px solid #e11d48 !important;
    margin: 0 -26px 16px !important;
    padding: 14px 24px !important;
  }
</style>
</head>
<body>
${cleanPagesHtml}
</body>
</html>`;

          const iframe = document.createElement("iframe");
          iframe.setAttribute("sandbox", "allow-same-origin allow-modals");
          iframe.style.position = "fixed";
          iframe.style.right = "0";
          iframe.style.bottom = "0";
          iframe.style.width = "0";
          iframe.style.height = "0";
          iframe.style.border = "0";
          document.body.appendChild(iframe);
          const win = iframe.contentWindow;
          const doc = win?.document;
          if (!win || !doc) {
            document.body.removeChild(iframe);
            return;
          }
          doc.open();
          doc.write(docHtml);
          doc.close();
          setTimeout(() => {
            win.focus();
            win.print();
            setTimeout(() => {
              if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
            }, 1500);
          }, 350);
        }

        return (
          <div className={styles.bristolStage}>
            <div className={styles.cardHeader} style={{ marginBottom: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <span className={`${styles.badge} ${styles.badgePrimary}`}>
                  Fiche {safeBristolIdx + 1} / {totalBristol}
                </span>
                <span style={{ fontSize: 12.5, color: "var(--muted)" }}>
                  Glisse (swipe) ou utilise les flèches pour passer d&apos;une fiche à l&apos;autre
                </span>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className={styles.btn}
                  onClick={() => printBristolSelection([safeBristolIdx])}
                >
                  <Printer size={14} /> Imprimer cette fiche
                </button>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnPrimary}`}
                  onClick={() => printBristolSelection(bristolCards.map((_, i) => i))}
                >
                  <Printer size={14} /> Tout imprimer ({totalBristol} fiches · Couleur)
                </button>
              </div>
            </div>

            {/* Puce de sélection rapide #01 .. #N */}
            <div className={styles.navPills} style={{ justifyContent: "center" }}>
              {bristolCards.map((card, idx) => (
                <button
                  key={`b-tab-${idx}`}
                  type="button"
                  className={`${styles.pill} ${idx === safeBristolIdx ? styles.pillActive : ""}`}
                  onClick={() => setBristolIndex(idx)}
                >
                  #{String(idx + 1).padStart(2, "0")} · {(card.title || `Fiche ${idx + 1}`).slice(0, 26)}
                </button>
              ))}
            </div>

            {/* Scène centrale : 1 seule grande fiche Bristol visible + support swipe tactile & souris */}
            <div
              className={styles.bristolCarouselRow}
              onTouchStart={(e) => setSwipeStartX(e.touches[0]?.clientX ?? null)}
              onTouchEnd={(e) => {
                if (swipeStartX === null) return;
                const endX = e.changedTouches[0]?.clientX ?? swipeStartX;
                const diff = endX - swipeStartX;
                if (diff < -45) goNextBristol();
                else if (diff > 45) goPrevBristol();
                setSwipeStartX(null);
              }}
              onPointerDown={(e) => {
                if (e.pointerType === "mouse") setSwipeStartX(e.clientX);
              }}
              onPointerUp={(e) => {
                if (e.pointerType === "mouse" && swipeStartX !== null) {
                  const diff = e.clientX - swipeStartX;
                  if (diff < -60) goNextBristol();
                  else if (diff > 60) goPrevBristol();
                  setSwipeStartX(null);
                }
              }}
            >
              <button
                type="button"
                className={styles.bristolNavArrow}
                onClick={goPrevBristol}
                disabled={totalBristol <= 1}
                aria-label="Fiche précédente"
              >
                <ChevronLeft size={20} />
              </button>

              {bristolCards.map((card, idx) => (
                <article
                  key={`bristol-${idx}-${card.title || idx}`}
                  id={`bristol-dom-card-${idx}`}
                  className={styles.bristolCard}
                  style={{ display: idx === safeBristolIdx ? "flex" : "none" }}
                >
                  <div>
                    <header className={styles.bristolHeader}>
                      <div className={styles.bristolTitleRow}>
                        <span className={styles.bristolNum}>
                          Fiche #{String(idx + 1).padStart(2, "0")}
                        </span>
                        <h4 className={styles.bristolTitle}>
                          <MathMarkdown inline content={card.title || `Idée ${idx + 1}`} />
                        </h4>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        {card.category && <span className={styles.bristolCategory}>{card.category}</span>}
                        <button
                          type="button"
                          className={`${styles.pill} no-print-btn`}
                          style={{ padding: "3px 8px", fontSize: 11 }}
                          title="Imprimer uniquement cette fiche en couleur"
                          onClick={() => printBristolSelection([idx])}
                        >
                          <Printer size={11} /> Imprimer
                        </button>
                      </div>
                    </header>
                    <MathMarkdown className={styles.bristolBody} content={card.content_markdown || ""} />
                  </div>
                  {card.tip && (
                    <div className={styles.bristolTip}>
                      <strong>Mémo :</strong> <MathMarkdown inline content={card.tip} />
                    </div>
                  )}
                </article>
              ))}

              <button
                type="button"
                className={styles.bristolNavArrow}
                onClick={goNextBristol}
                disabled={totalBristol <= 1}
                aria-label="Fiche suivante"
              >
                <ChevronRight size={20} />
              </button>
            </div>

            <div className={styles.fcControlsRow}>
              <button
                type="button"
                className={styles.btn}
                disabled={totalBristol <= 1}
                onClick={goPrevBristol}
              >
                ← Fiche précédente
              </button>
              <div className={styles.fcDotsRow}>
                {bristolCards.map((_, i) => (
                  <button
                    key={`b-dot-${i}`}
                    type="button"
                    aria-label={`Aller à la fiche ${i + 1}`}
                    className={`${styles.fcDot} ${i === safeBristolIdx ? styles.fcDotActive : ""}`}
                    onClick={() => setBristolIndex(i)}
                  />
                ))}
              </div>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnPrimary}`}
                disabled={totalBristol <= 1}
                onClick={goNextBristol}
              >
                Fiche suivante →
              </button>
            </div>
          </div>
        );
      })()}

      {/* 9. EXAMEN BLANC /20 */}
      {subTab === "mock_exam" && examSections.length > 0 && (
        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <h3 className={styles.cardTitle}>
              Contrôle Blanc · {String(latest?.payload?.duration_minutes || 45)} min · /{String(latest?.payload?.total_points || 20)}
            </h3>
            {latest?.model_used && (
              <span className={styles.modelTagDiscrete} title={latest.model_used}>
                <Sparkles size={10} /> {formatVertexModelShort(latest.model_used)}
              </span>
            )}
          </div>
          {examSections.map((sec, si) => (
            <div key={si} style={{ marginBottom: 16 }}>
              <h4>
                <MathMarkdown inline content={sec.title} />
              </h4>
              {sec.questions.map((q, qi) => (
                <details key={q.id || qi} style={{ marginBottom: 10 }}>
                  <summary style={{ cursor: "pointer", lineHeight: 1.65 }}>
                    <strong>({q.points} pts)</strong> <MathMarkdown inline content={q.prompt} />
                  </summary>
                  <div style={{ fontSize: 13.5, color: "var(--muted)", marginTop: 6 }}>
                    <strong>Corrigé :</strong>{" "}
                    <MathMarkdown className={styles.courseProse} content={q.expected_answer} />
                  </div>
                </details>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* 10. PODCAST AUDIO */}
      {subTab === "podcast" && latest && (
        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <h3 className={styles.cardTitle}>{String(latest.payload.title || "Podcast de révision")}</h3>
            <span className={styles.badge}>~{String(latest.payload.duration_estimate_min || 4)} min</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {podcastSegments.map((seg, idx) => (
              <div key={idx} style={{ padding: 10, borderRadius: 10, background: "var(--bg)", border: "1px solid var(--line)" }}>
                <strong style={{ color: "var(--primary)", fontSize: 12.5 }}>{seg.speaker} :</strong>{" "}
                <span style={{ fontSize: 13.5 }}>
                  <MathMarkdown inline content={seg.text} />
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Historique rapide de suppression */}
      {latest && (
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnDanger}`}
            onClick={async () => {
              await deleteCourseArtifact(course.id, latest.id);
              await onUpdated();
            }}
          >
            <Trash2 size={14} /> Supprimer cette version
          </button>
        </div>
      )}
    </div>
  );
}
