"use client";

import {
  ArrowRight,
  CheckCircle2,
  GitBranch,
  HelpCircle,
  Loader2,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { BrainRichText } from "@/lib/brain-rich-text";
import {
  fetchBrainPrerequisites,
  fetchBrainSrs,
  generateBrainNoteFlashcards,
  generateBrainQuiz,
  reviewBrainSrsCard,
  type BrainNoteSummary,
  type BrainPrerequisiteRoadmap,
  type BrainQuizQuestion,
  type BrainSrsCard,
  type BrainSrsStats,
} from "@/lib/brain-api";
import styles from "./brain-studio.module.css";

export interface BrainSrsReviewPanelProps {
  notes: BrainNoteSummary[];
  activeTab: "srs" | "quiz" | "prereq";
  onOpenNote: (noteId: string) => void;
  onMutated?: (msg: string) => Promise<void>;
}

export function BrainSrsReviewPanel({
  notes,
  activeTab,
  onOpenNote,
  onMutated,
}: BrainSrsReviewPanelProps) {
  const [cards, setCards] = useState<BrainSrsCard[]>([]);
  const [stats, setStats] = useState<BrainSrsStats>({
    total_cards: 0,
    due_cards: 0,
    mastered_cards: 0,
    notes_with_cards: 0,
  });
  const [loadingSrs, setLoadingSrs] = useState(true);
  const [revealed, setRevealed] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [genNoteId, setGenNoteId] = useState("");
  const [generatingCards, setGeneratingCards] = useState(false);

  const [quizTargetId, setQuizTargetId] = useState("");
  const [quizBusy, setQuizBusy] = useState(false);
  const [quizQuestions, setQuizQuestions] = useState<BrainQuizQuestion[]>([]);
  const [quizAnswers, setQuizAnswers] = useState<Record<number, number>>({});

  const [prereqTargetId, setPrereqTargetId] = useState("");
  const [roadmap, setRoadmap] = useState<BrainPrerequisiteRoadmap | null>(null);
  const [loadingPrereq, setLoadingPrereq] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetchBrainSrs(undefined, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setCards(res.cards);
          setStats(res.stats);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : "Impossible de charger vos cartes mémoire.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingSrs(false);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (activeTab !== "prereq") return;
    const controller = new AbortController();
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) setLoadingPrereq(true);
    });
    void fetchBrainPrerequisites(prereqTargetId, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setRoadmap(res);
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : "Impossible de calculer le graphe de prérequis.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingPrereq(false);
      });
    return () => controller.abort();
  }, [activeTab, prereqTargetId]);

  const dueQueue = useMemo(() => cards.filter((c) => c.is_due), [cards]);
  const currentCard = dueQueue[0] ?? null;
  const activeNotes = useMemo(() => notes.filter((n) => n.status !== "archive"), [notes]);

  const handleGrade = async (quality: number) => {
    if (!currentCard || reviewing) return;
    setReviewing(true);
    setError(null);
    try {
      const res = await reviewBrainSrsCard(currentCard.card_id, quality);
      setRevealed(false);
      setStats(res.stats);
      const refreshed = await fetchBrainSrs();
      setCards(refreshed.cards);
      if (onMutated) await onMutated("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de l'enregistrement SM-2.");
    } finally {
      setReviewing(false);
    }
  };

  const handleGenerateCardsFromNote = async () => {
    const targetId = genNoteId || activeNotes[0]?.note_id || "";
    if (!targetId || generatingCards) return;
    setGeneratingCards(true);
    setError(null);
    try {
      const res = await generateBrainNoteFlashcards(targetId, 5);
      const refreshed = await fetchBrainSrs();
      setCards(refreshed.cards);
      setStats(refreshed.stats);
      if (onMutated) {
        await onMutated(`${res.added_count} carte(s) mémoire générée(s) et prêtes à réviser.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de générer des cartes sur cette note.");
    } finally {
      setGeneratingCards(false);
    }
  };

  const handleStartQuiz = async () => {
    if (quizBusy) return;
    setQuizBusy(true);
    setError(null);
    setQuizAnswers({});
    try {
      const res = await generateBrainQuiz({ note_id: quizTargetId, count: 4 });
      setQuizQuestions(res.questions);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de générer le mini-quiz.");
    } finally {
      setQuizBusy(false);
    }
  };

  const quizScore = useMemo(() => {
    let correct = 0;
    let answered = 0;
    quizQuestions.forEach((q, idx) => {
      if (quizAnswers[idx] !== undefined) {
        answered += 1;
        if (quizAnswers[idx] === q.correct_index) correct += 1;
      }
    });
    return { correct, answered, total: quizQuestions.length };
  }, [quizQuestions, quizAnswers]);

  return (
    <div className={styles.fluxList}>
      {error && <div className={styles.modalError}>{error}</div>}

      {activeTab === "srs" && (
        <>
          <div className={styles.reviewStatsRow}>
            <div className={styles.reviewStatCard}>
              <span className={styles.reviewStatValue}>{stats.due_cards}</span>
              <span className={styles.reviewStatLabel}>Cartes dues aujourd&apos;hui</span>
            </div>
            <div className={styles.reviewStatCard}>
              <span className={styles.reviewStatValue}>{stats.total_cards}</span>
              <span className={styles.reviewStatLabel}>Total cartes du coffre</span>
            </div>
            <div className={styles.reviewStatCard}>
              <span className={styles.reviewStatValue}>{stats.mastered_cards}</span>
              <span className={styles.reviewStatLabel}>Ancrées (&ge; 14 j)</span>
            </div>
          </div>

          {activeNotes.length > 0 && (
            <div className={styles.fluxCard} style={{ padding: "10px 14px" }}>
              <span style={{ fontSize: "0.81rem", color: "var(--ink-secondary, var(--muted))" }}>
                Extraire 5 cartes mémoire depuis un cours, une vidéo ou une note :
              </span>
              <div className={styles.fluxCardActions}>
                <select
                  className={styles.propSelect}
                  style={{ width: "auto", maxWidth: 230, fontSize: "0.78rem" }}
                  value={genNoteId}
                  onChange={(e) => setGenNoteId(e.target.value)}
                  aria-label="Choisir une note source pour les flashcards"
                >
                  {activeNotes.map((n) => (
                    <option key={n.note_id} value={n.note_id}>
                      {n.title}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
                  disabled={generatingCards}
                  onClick={() => void handleGenerateCardsFromNote()}
                >
                  {generatingCards ? <Loader2 size={13} aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />}
                  <span>{generatingCards ? "Génération…" : "Générer 5 cartes"}</span>
                </button>
              </div>
            </div>
          )}

          {loadingSrs ? (
            <div className={styles.emptyState} style={{ padding: "36px 16px" }}>
              <Loader2 size={22} className={styles.inboxIcon} aria-hidden="true" />
              <p className={styles.emptyDesc}>Synchronisation de vos cartes mémoire…</p>
            </div>
          ) : !currentCard ? (
            <div className={styles.emptyState} style={{ padding: "36px 16px" }}>
              <CheckCircle2 size={26} className={styles.inboxIcon} aria-hidden="true" />
              <p className={styles.emptyTitle}>
                {stats.total_cards === 0 ? "Aucune carte mémoire pour l'instant" : "Session du jour terminée !"}
              </p>
              <p className={styles.emptyDesc}>
                {stats.total_cards === 0
                  ? "Surlignez un concept avec ==concept==, écrivez Question :: Réponse dans une note, ou générez 5 cartes ci-dessus."
                  : `Vos ${stats.total_cards} cartes sont à jour dans srs/state.json.`}
              </p>
            </div>
          ) : (
            <div className={styles.srsCardBox}>
              <div className={styles.fluxCardMeta} style={{ justifyContent: "space-between" }}>
                <button
                  type="button"
                  className={styles.tableLink}
                  onClick={() => onOpenNote(currentCard.note_id)}
                >
                  Source : {currentCard.note_title}
                </button>
                <span>
                  Reste {dueQueue.length} carte{dueQueue.length > 1 ? "s" : ""} · Intervalle actuel : {currentCard.interval_days} j
                </span>
              </div>

              <div className={styles.srsPromptText}>
                <BrainRichText text={currentCard.front} preserveNewlines />
              </div>

              {revealed ? (
                <>
                  <div className={styles.srsAnswerBox}>
                    <BrainRichText text={currentCard.back} preserveNewlines />
                  </div>
                  <div className={styles.srsGradeRow} role="group" aria-label="Auto-évaluation SuperMemo SM-2">
                    <button
                      type="button"
                      className={styles.srsGradeBtn}
                      disabled={reviewing}
                      onClick={() => void handleGrade(1)}
                    >
                      <strong>À revoir</strong>
                      <small>1 jour</small>
                    </button>
                    <button
                      type="button"
                      className={styles.srsGradeBtn}
                      disabled={reviewing}
                      onClick={() => void handleGrade(3)}
                    >
                      <strong>Difficile</strong>
                      <small>Court terme</small>
                    </button>
                    <button
                      type="button"
                      className={`${styles.srsGradeBtn} ${styles.srsGradeBtnGood}`}
                      disabled={reviewing}
                      onClick={() => void handleGrade(4)}
                    >
                      <strong>Bien</strong>
                      <small>Rythme SM-2</small>
                    </button>
                    <button
                      type="button"
                      className={`${styles.srsGradeBtn} ${styles.srsGradeBtnEasy}`}
                      disabled={reviewing}
                      onClick={() => void handleGrade(5)}
                    >
                      <strong>Facile</strong>
                      <small>Intervalle long</small>
                    </button>
                  </div>
                </>
              ) : (
                <div style={{ display: "flex", justifyContent: "center", paddingTop: 8 }}>
                  <button
                    type="button"
                    className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
                    onClick={() => setRevealed(true)}
                  >
                    <span>Révéler la réponse</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {activeTab === "quiz" && (
        <section className={styles.fluxList} aria-label="Mini-quiz d'application">
          <div className={styles.fluxCard}>
            <div className={styles.fluxCardMain}>
              <span style={{ fontWeight: 650, fontSize: "0.9rem" }}>Mini-quiz ciblé (4 questions QCM)</span>
              <span className={styles.fluxCardMeta}>
                Testez votre compréhension active sur l&apos;ensemble de votre coffre ou sur un cours précis.
              </span>
            </div>
            <div className={styles.fluxCardActions}>
              <select
                className={styles.propSelect}
                style={{ width: "auto", maxWidth: 220, fontSize: "0.78rem" }}
                value={quizTargetId}
                onChange={(e) => setQuizTargetId(e.target.value)}
                aria-label="Cible du mini-quiz"
              >
                <option value="">Toutes mes notes actives</option>
                {activeNotes.map((n) => (
                  <option key={n.note_id} value={n.note_id}>
                    {n.title}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
                disabled={quizBusy || activeNotes.length === 0}
                onClick={() => void handleStartQuiz()}
              >
                {quizBusy ? <Loader2 size={13} aria-hidden="true" /> : <RotateCcw size={13} aria-hidden="true" />}
                <span>{quizBusy ? "Préparation…" : quizQuestions.length > 0 ? "Nouveau quiz" : "Lancer un quiz"}</span>
              </button>
            </div>
          </div>

          {quizQuestions.length === 0 ? (
            <div className={styles.emptyState} style={{ padding: "32px 16px" }}>
              <HelpCircle size={24} className={styles.inboxIcon} aria-hidden="true" />
              <p className={styles.emptyDesc}>
                Cliquez sur « Lancer un quiz » pour générer 4 questions d&apos;application à partir de vos cours et transcriptions.
              </p>
            </div>
          ) : (
            <>
              {quizScore.answered > 0 && (
                <p className={styles.sectionLabel} style={{ margin: "4px 0" }}>
                  Score : {quizScore.correct} / {quizScore.total} ({quizScore.answered} répondue{quizScore.answered > 1 ? "s" : ""})
                </p>
              )}
              {quizQuestions.map((q, qIdx) => {
                const picked = quizAnswers[qIdx];
                const isAnswered = picked !== undefined;
                return (
                  <div key={qIdx} className={styles.srsCardBox} style={{ gap: 10 }}>
                    <div className={styles.fluxCardMeta}>
                      <span>Question {qIdx + 1}</span>
                      {q.note_title && <span>· {q.note_title}</span>}
                    </div>
                    <p style={{ margin: 0, fontWeight: 650, fontSize: "0.95rem" }}>
                      <BrainRichText text={q.question} />
                    </p>
                    <div className={styles.fluxList}>
                      {q.options.map((opt, oIdx) => {
                        const isCorrect = oIdx === q.correct_index;
                        const isPicked = picked === oIdx;
                        let borderTone = "var(--border-subtle, var(--line))";
                        if (isAnswered && isCorrect) borderTone = "#16a34a";
                        else if (isAnswered && isPicked && !isCorrect) borderTone = "#dc2626";
                        return (
                          <button
                            key={oIdx}
                            type="button"
                            className={styles.paletteActionBtn}
                            style={{ borderColor: borderTone }}
                            disabled={isAnswered}
                            onClick={() => setQuizAnswers((prev) => ({ ...prev, [qIdx]: oIdx }))}
                          >
                            <span><BrainRichText text={opt} /></span>
                          </button>
                        );
                      })}
                    </div>
                    {isAnswered && q.explanation && (
                      <p className={styles.linkContext} style={{ margin: 0 }}>
                        <BrainRichText text={q.explanation} />
                      </p>
                    )}
                  </div>
                );
              })}
            </>
          )}
        </section>
      )}

      {activeTab === "prereq" && (
        <section className={styles.fluxList} aria-label="Graphe et ordre logique des prérequis">
          <div className={styles.fluxCard}>
            <div className={styles.fluxCardMain}>
              <span style={{ fontWeight: 650, fontSize: "0.9rem" }}>Ordre logique de lecture &amp; Prérequis</span>
              <span className={styles.fluxCardMeta}>
                Basé sur vos liens typés <code>[[Base::depends_on]]</code> et <code>[[Suite::precedes]]</code>.
              </span>
            </div>
            <select
              className={styles.propSelect}
              style={{ width: "auto", maxWidth: 230, fontSize: "0.78rem" }}
              value={prereqTargetId}
              onChange={(e) => setPrereqTargetId(e.target.value)}
              aria-label="Filtrer les prérequis pour une note avancée"
            >
              <option value="">Tout le graphe de prérequis</option>
              {activeNotes.map((n) => (
                <option key={n.note_id} value={n.note_id}>
                  Pour comprendre : {n.title}
                </option>
              ))}
            </select>
          </div>

          {loadingPrereq ? (
            <div className={styles.emptyState} style={{ padding: "32px 16px" }}>
              <Loader2 size={22} className={styles.inboxIcon} aria-hidden="true" />
              <p className={styles.emptyDesc}>Calcul du tri topologique…</p>
            </div>
          ) : !roadmap || roadmap.steps.length === 0 ? (
            <div className={styles.emptyState} style={{ padding: "32px 16px" }}>
              <GitBranch size={24} className={styles.inboxIcon} aria-hidden="true" />
              <p className={styles.emptyDesc}>
                Aucun lien de prérequis détecté. Ajoutez <code>[[Concept de base::depends_on]]</code> (ou tapez <code>/prereq</code> dans l&apos;éditeur) pour ordonner automatiquement vos cours.
              </p>
            </div>
          ) : (
            roadmap.steps.map((st) => (
              <article key={st.note_id} className={styles.fluxCard}>
                <div className={styles.fluxCardMain}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span className={styles.modeNavBadge}>Étape {st.step}</span>
                    <button
                      type="button"
                      className={styles.fluxCardTitle}
                      onClick={() => onOpenNote(st.note_id)}
                    >
                      <span>{st.title}</span>
                      <ArrowRight size={13} aria-hidden="true" />
                    </button>
                  </div>
                  <div className={styles.fluxCardMeta}>
                    <span>Palier {st.level + 1}</span>
                    <span>· {st.folder || "Racine"}</span>
                    {st.prerequisites.length > 0 ? (
                      <span>
                        · Requiert : {st.prerequisites.map((p) => p.title).join(", ")}
                      </span>
                    ) : (
                      <span>· Fondamental (aucun prérequis)</span>
                    )}
                  </div>
                </div>
              </article>
            ))
          )}
        </section>
      )}
    </div>
  );
}
