"use client";

import { Layers, LoaderCircle, Repeat2, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { fetchDueCards, fetchReviewQuiz, reviewCard, type LanguageCard, type QuizItem } from "@/lib/language-api";
import { useSpeechPlayer } from "@/lib/language-audio";
import { ListenButtons, QuizRunner, RepeatAndCheck, type QuizOutcome } from "./language-quiz";
import type { LanguageContext } from "./language-studio";
import styles from "./language-studio.module.css";

/** Qualités SM-2 proposées à l'auto-évaluation (0..5). */
const QUALITIES: Array<{ q: number; label: string }> = [
  { q: 1, label: "Oublié" },
  { q: 3, label: "Difficile" },
  { q: 4, label: "Bien" },
  { q: 5, label: "Facile" },
];

type Mode = "cards" | "quiz";

export function LanguageReviewPanel({ ctx }: { ctx: LanguageContext }) {
  const player = useSpeechPlayer();
  const [mode, setMode] = useState<Mode>("cards");
  const [cards, setCards] = useState<LanguageCard[] | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reviewed, setReviewed] = useState(0);
  const [quiz, setQuiz] = useState<QuizItem[] | null>(null);
  const [quizResult, setQuizResult] = useState<QuizOutcome | null>(null);
  const profileId = ctx.profile.id;
  const { onProgress } = ctx;

  const load = useCallback(async () => {
    try {
      const due = await fetchDueCards(profileId, 30);
      setError(null);
      setCards(due);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [profileId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const due = await fetchDueCards(profileId, 30);
        if (!cancelled) setCards(due);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [profileId]);

  const card = cards?.[0] ?? null;

  useEffect(() => {
    if (!card || !flipped) return;
    void player
      .speak(card.term, { language: ctx.profile.language, variant: ctx.profile.variant, voice: ctx.voice })
      .catch(() => undefined);
  }, [card, flipped, player, ctx.profile.language, ctx.profile.variant, ctx.voice]);

  const grade = useCallback(
    async (quality: number) => {
      if (!card || saving) return;
      setSaving(true);
      setError(null);
      try {
        await reviewCard(card.id, quality);
        setCards((prev) => {
          const rest = (prev ?? []).slice(1);
          return quality < 3 ? [...rest, card] : rest;
        });
        setFlipped(false);
        setReviewed((n) => n + 1);
        onProgress();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setSaving(false);
      }
    },
    [card, saving, onProgress],
  );

  useEffect(() => {
    if (mode !== "cards" || !card) return;
    function onKeyDown(evt: KeyboardEvent) {
      const target = evt.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      const { key: pressed } = evt;
      if (!flipped && (pressed === " " || pressed === "Enter")) {
        evt.preventDefault();
        setFlipped(true);
      } else if (flipped && !saving) {
        const idx = Number(pressed) - 1;
        if (idx >= 0 && idx < QUALITIES.length) {
          evt.preventDefault();
          void grade(QUALITIES[idx].q);
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, card, flipped, saving, grade]);

  async function launchQuiz() {
    setError(null);
    setQuizResult(null);
    try {
      const res = await fetchReviewQuiz(profileId, 10);
      setQuiz(res.items);
      setMode("quiz");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <>
      <div className={styles.row} style={{ justifyContent: "space-between" }}>
        <h2 className={styles.sectionTitle}>Révisions espacées</h2>
        <div className={styles.row}>
          <button type="button" className={mode === "cards" ? styles.btnPrimary : styles.btn} onClick={() => setMode("cards")}>
            <Layers size={15} /> Flashcards
          </button>
          <button
            type="button"
            className={mode === "quiz" ? styles.btnPrimary : styles.btn}
            onClick={() => void launchQuiz()}
            disabled={!cards || cards.length < 1}
          >
            <Sparkles size={15} /> Quiz des cartes dues
          </button>
        </div>
      </div>
      {error && (
        <div className={styles.error} role="alert">
          {error}
          <button type="button" className={styles.btnGhost} onClick={() => void load()}>
            Réessayer
          </button>
        </div>
      )}
      {cards === null && !error && <div className={styles.skeleton} />}

      {mode === "quiz" && quiz && quiz.length === 0 && !quizResult && (
        <div className={`${styles.card} ${styles.empty}`}>
          <span>Aucune question disponible pour ce quiz de révision.</span>
          <button type="button" className={styles.btnPrimary} onClick={() => setMode("cards")}>
            Revenir aux flashcards
          </button>
        </div>
      )}
      {mode === "quiz" && quiz && quiz.length > 0 && !quizResult && (
        <QuizRunner items={quiz} ctx={ctx} player={player} onFinish={setQuizResult} />
      )}
      {mode === "quiz" && quizResult && (
        <section className={`${styles.card} ${styles.empty}`}>
          <span className={styles.score}>
            {quizResult.correct} / {quizResult.total}
          </span>
          <span>Le quiz n&apos;affecte pas le calendrier : notez vos cartes en mode Flashcards.</span>
          <button type="button" className={styles.btnPrimary} onClick={() => setMode("cards")}>
            Revenir aux flashcards
          </button>
        </section>
      )}

      {mode === "cards" && cards && !card && (
        <div className={`${styles.card} ${styles.empty}`}>
          <Repeat2 size={24} aria-hidden="true" />
          {reviewed > 0 ? `Bravo, ${reviewed} carte(s) révisée(s) ! Rien d'autre à revoir aujourd'hui.` : "Aucune carte à réviser aujourd'hui."}
          <span className={styles.muted}>Terminez une leçon ou une conversation pour ajouter des mots.</span>
        </div>
      )}

      {mode === "cards" && card && (
        <section className={`${styles.card} ${styles.wordCard}`} aria-live="polite">
          <span className={styles.tileMeta}>{cards?.length ?? 0} restante(s)</span>
          {card.emoji && <span className={styles.wordEmoji} aria-hidden="true">{card.emoji}</span>}
          <span className={styles.wordTerm}>{card.translation}</span>
          {!flipped ? (
            <button type="button" className={styles.btnPrimary} onClick={() => setFlipped(true)} autoFocus>
              Afficher la réponse
            </button>
          ) : (
            <>
              <span className={styles.wordTerm} lang={ctx.profile.variant}>{card.term}</span>
              {card.transliteration && <span className={styles.wordTranslit}>{card.transliteration}</span>}
              <ListenButtons text={card.term} ctx={ctx} player={player} />
              <RepeatAndCheck key={card.id} expected={card.term} ctx={ctx} />
              {card.example && (
                <p className={styles.example}>
                  <span lang={ctx.profile.variant}>{card.example}</span>
                  <br />
                  {card.example_translation}
                </p>
              )}
              <div className={styles.qualityRow}>
                {QUALITIES.map(({ q, label }, qi) => (
                  <button
                    key={q}
                    type="button"
                    className={styles.btn}
                    disabled={saving}
                    onClick={() => void grade(q)}
                    title={`Raccourci clavier : touche ${qi + 1}`}
                  >
                    {saving ? <LoaderCircle size={14} className="spin" /> : null}
                    {label} ({qi + 1})
                  </button>
                ))}
              </div>
            </>
          )}
        </section>
      )}
    </>
  );
}
