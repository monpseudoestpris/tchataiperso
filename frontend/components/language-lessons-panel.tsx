"use client";

import { ArrowLeft, ArrowRight, BookOpen, Image as ImageIcon, LoaderCircle, Plus, RefreshCw, Sparkles, Trash2, Trophy } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  completeLesson,
  createLesson,
  deleteLesson,
  fetchLesson,
  fetchLessonAdvancedQuiz,
  fetchLessonQuiz,
  fetchLessons,
  formatLevelRange,
  illustrateLesson,
  isLevelInRange,
  type AdvancedQuizItem,
  type LanguageLesson,
  type QuizItem,
} from "@/lib/language-api";
import { useSpeechPlayer } from "@/lib/language-audio";
import { AdvancedQuizRunner } from "./language-advanced-quiz";
import { ListenButtons, QuizRunner, RepeatAndCheck, type QuizOutcome } from "./language-quiz";
import type { LanguageContext } from "./language-studio";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import styles from "./language-studio.module.css";

type View =
  | { kind: "list" }
  | { kind: "learn"; lesson: LanguageLesson; index: number }
  | { kind: "quiz"; lesson: LanguageLesson; items: QuizItem[] }
  | { kind: "adv_quiz"; lesson: LanguageLesson; items: AdvancedQuizItem[] }
  | { kind: "done"; lesson: LanguageLesson; outcome: QuizOutcome; cardsCreated: number; xp: number };

export function LanguageLessonsPanel({ ctx }: { ctx: LanguageContext }) {
  const player = useSpeechPlayer();
  const [lessons, setLessons] = useState<LanguageLesson[] | null>(null);
  const [view, setView] = useState<View>({ kind: "list" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [freeTheme, setFreeTheme] = useState("");
  const [showAllLevels, setShowAllLevels] = useState(false);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const profileId = ctx.profile.id;
  const { isOffline } = useOfflineMode();

  const load = useCallback(async () => {
    try {
      const list = await fetchLessons(profileId, "vocab");
      setError(null);
      setLessons(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [profileId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await fetchLessons(profileId, "vocab");
        if (!cancelled) setLessons(list);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [profileId]);

  function maybeAutoIllustrate(lesson: LanguageLesson) {
    if (!ctx.illustrateEnabled || isOffline) return;
    const words = lesson.content?.words ?? [];
    if (words.some((w) => !w.thumbnail_url && !w.image_url)) {
      void handleIllustrate(lesson);
    }
  }

  async function generate(body: { theme_id?: string; theme_label?: string; force_regenerate?: boolean }, busyKey: string) {
    setBusy(busyKey);
    setError(null);
    try {
      const lesson = await createLesson(profileId, { ...body, count: 10 });
      setLessons((prev) => [lesson, ...(prev ?? []).filter((item) => item.id !== lesson.id)]);
      setView({ kind: "learn", lesson, index: 0 });
      maybeAutoIllustrate(lesson);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function open(summary: LanguageLesson) {
    setBusy(summary.id);
    setError(null);
    try {
      const detail = await fetchLesson(summary.id);
      setView({ kind: "learn", lesson: detail, index: 0 });
      maybeAutoIllustrate(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function startQuiz(lesson: LanguageLesson) {
    setBusy("quiz");
    setError(null);
    try {
      const quiz = await fetchLessonQuiz(lesson.id, 10);
      setView({ kind: "quiz", lesson, items: quiz.items });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function startAdvancedQuiz(lesson: LanguageLesson) {
    setBusy("adv_quiz");
    setError(null);
    try {
      const quiz = await fetchLessonAdvancedQuiz(lesson.id, 8);
      setView({ kind: "adv_quiz", lesson, items: quiz.items });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleIllustrate(lesson: LanguageLesson, force = false) {
    setBusy("illustrate");
    setError(null);
    if (force) setBrokenImages({});
    try {
      const res = await illustrateLesson(lesson.id, force);
      setView((curr) => (curr.kind === "learn" && curr.lesson.id === lesson.id ? { ...curr, lesson: res.lesson } : curr));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function finish(lesson: LanguageLesson, outcome: QuizOutcome) {
    const pct = outcome.total ? (100 * outcome.correct) / outcome.total : 0;
    try {
      const res = await completeLesson(lesson.id, pct);
      setView({ kind: "done", lesson, outcome, cardsCreated: res.cards_created, xp: res.progress.gained });
      ctx.onProgress();
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setView({ kind: "list" });
    }
  }

  const errorBox = error && (
    <div className={styles.error} role="alert">
      {error}
    </div>
  );

  if (view.kind === "learn") {
    const words = view.lesson.content?.words ?? [];
    const word = words[view.index];
    const last = view.index >= words.length - 1;
    return (
      <>
        <div className={styles.row} style={{ justifyContent: "space-between" }}>
          <button type="button" className={styles.btnGhost} onClick={() => setView({ kind: "list" })}>
            <ArrowLeft size={15} /> Leçons
          </button>
          <span className={styles.tileMeta}>
            {view.lesson.title} · {view.index + 1}/{words.length}
          </span>
          <div className={styles.row}>
            <button
              type="button"
              className={styles.btn}
              disabled={busy !== null || words.length === 0}
              onClick={() => void startQuiz(view.lesson)}
              title="Accéder directement au quiz de cette leçon"
            >
              {busy === "quiz" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />}
              Quiz
            </button>
            {ctx.illustrateEnabled && (
              <button
                type="button"
                className={styles.btnGhost}
                disabled={busy !== null}
                onClick={() => void handleIllustrate(view.lesson, true)}
                title="Chercher des illustrations gratuites via SearXNG"
              >
                {busy === "illustrate" ? <LoaderCircle size={14} className="spin" /> : <ImageIcon size={14} />}
                Illustrer
              </button>
            )}
            <button
              type="button"
              className={styles.btnGhost}
              disabled={busy !== null || isOffline}
              onClick={() =>
                void generate(
                  {
                    theme_id: view.lesson.theme_id || undefined,
                    theme_label: view.lesson.theme_id ? undefined : view.lesson.theme_label,
                    force_regenerate: true,
                  },
                  "regen",
                )
              }
              title={isOffline ? OFFLINE_DISABLED_REASON : "Générer une nouvelle version de cette leçon"}
            >
              {busy === "regen" ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}
              Régénérer
            </button>
          </div>
        </div>
        {view.index === 0 && view.lesson.content?.intro_fr && <p className={styles.muted}>{view.lesson.content.intro_fr}</p>}
        {errorBox}
        {word ? (
          <section className={`${styles.card} ${styles.wordCard}`}>
            {ctx.illustrateEnabled && (word.image_url || word.thumbnail_url) && !brokenImages[word.term] ? (
              <img
                src={word.image_url || word.thumbnail_url}
                alt={word.translation}
                referrerPolicy="no-referrer"
                loading="lazy"
                onError={() => setBrokenImages((prev) => ({ ...prev, [word.term]: true }))}
                style={{
                  width: "min(340px, 100%)",
                  height: 220,
                  objectFit: "cover",
                  borderRadius: 12,
                  border: "1px solid var(--line)",
                }}
              />
            ) : (
              word.emoji && <span className={styles.wordEmoji} aria-hidden="true">{word.emoji}</span>
            )}
            <span className={styles.wordTerm} lang={ctx.profile.variant}>{word.term}</span>
            {word.transliteration && <span className={styles.wordTranslit}>{word.transliteration}</span>}
            <span className={styles.wordTranslation}>{word.translation}</span>
            <ListenButtons key={`listen-${view.index}`} text={word.term} ctx={ctx} player={player} />
            <RepeatAndCheck key={`repeat-${view.index}`} expected={word.term} ctx={ctx} />
            {word.example && (
              <p className={styles.example}>
                <span lang={ctx.profile.variant}>{word.example}</span>
                <br />
                {word.example_translation}
              </p>
            )}
            {word.example && <ListenButtons key={`ex-${view.index}`} text={word.example} ctx={ctx} player={player} />}
            {word.tip_fr && <p className={styles.muted}>💡 {word.tip_fr}</p>}
            <div className={styles.row} style={{ justifyContent: "center" }}>
              <button
                type="button"
                className={styles.btn}
                disabled={view.index === 0}
                onClick={() => setView({ ...view, index: view.index - 1 })}
              >
                <ArrowLeft size={15} /> Précédent
              </button>
              {last ? (
                <>
                  <button type="button" className={styles.btn} onClick={() => void startAdvancedQuiz(view.lesson)} disabled={busy !== null}>
                    {busy === "adv_quiz" ? <LoaderCircle size={15} className="spin" /> : <Sparkles size={15} />} Paires / ordre / trous
                  </button>
                  <button type="button" className={styles.btnPrimary} onClick={() => void startQuiz(view.lesson)} disabled={busy !== null}>
                    {busy === "quiz" ? <LoaderCircle size={15} className="spin" /> : <Sparkles size={15} />} Passer au quiz
                  </button>
                </>
              ) : (
                <button type="button" className={styles.btnPrimary} onClick={() => setView({ ...view, index: view.index + 1 })}>
                  Suivant <ArrowRight size={15} />
                </button>
              )}
            </div>
          </section>
        ) : (
          <div className={styles.empty}>Cette leçon ne contient aucun mot.</div>
        )}
      </>
    );
  }

  if (view.kind === "quiz") {
    return (
      <>
        <button type="button" className={styles.btnGhost} onClick={() => setView({ kind: "list" })} style={{ alignSelf: "flex-start" }}>
          <ArrowLeft size={15} /> Abandonner
        </button>
        {errorBox}
        {view.items.length ? (
          <QuizRunner items={view.items} ctx={ctx} player={player} onFinish={(o) => void finish(view.lesson, o)} />
        ) : (
          <div className={styles.empty}>Pas assez de mots pour un quiz.</div>
        )}
      </>
    );
  }

  if (view.kind === "adv_quiz") {
    return (
      <>
        <button type="button" className={styles.btnGhost} onClick={() => setView({ kind: "list" })} style={{ alignSelf: "flex-start" }}>
          <ArrowLeft size={15} /> Abandonner
        </button>
        {errorBox}
        {view.items.length ? (
          <AdvancedQuizRunner items={view.items} ctx={ctx} player={player} onFinish={(o) => void finish(view.lesson, o)} />
        ) : (
          <div className={styles.empty}>Pas assez de phrases d&apos;exemple pour les exercices avancés.</div>
        )}
      </>
    );
  }

  if (view.kind === "done") {
    return (
      <section className={`${styles.card} ${styles.empty}`}>
        <Trophy size={28} aria-hidden="true" />
        <span className={styles.score}>
          {view.outcome.correct} / {view.outcome.total}
        </span>
        <span>
          +{view.xp} XP · {view.cardsCreated} nouvelle(s) carte(s) ajoutée(s) aux révisions
        </span>
        <div className={styles.row}>
          <button type="button" className={styles.btn} onClick={() => void startQuiz(view.lesson)}>
            Refaire le quiz
          </button>
          <button type="button" className={styles.btnPrimary} onClick={() => setView({ kind: "list" })}>
            Retour aux leçons
          </button>
        </div>
      </section>
    );
  }

  const matchingThemes = ctx.catalog.themes.filter((t) => isLevelInRange(ctx.profile.level, t.min_level, t.max_level));
  const visibleThemes = showAllLevels ? ctx.catalog.themes : matchingThemes;

  return (
    <>
      <section className={styles.card}>
        <div className={styles.row} style={{ justifyContent: "space-between" }}>
          <div>
            <h2 className={styles.sectionTitle}>Nouvelle leçon de vocabulaire</h2>
            <p className={styles.muted}>
              10 mots du thème choisi, prononcés, à répéter au micro, puis un quiz.{" "}
              {showAllLevels
                ? `Tous les niveaux (${ctx.catalog.themes.length} thèmes).`
                : `Thèmes adaptés au niveau ${ctx.profile.level} (${matchingThemes.length}).`}
            </p>
          </div>
          <button type="button" className={styles.btnGhost} onClick={() => setShowAllLevels((v) => !v)}>
            {showAllLevels ? `Niveau ${ctx.profile.level} uniquement` : `Voir tous les niveaux (${ctx.catalog.themes.length})`}
          </button>
        </div>
        <div className={styles.grid} style={{ marginTop: 12 }}>
          {visibleThemes.map((t) => {
            const saved = lessons?.find((l) => l.theme_id === t.id && l.level === ctx.profile.level);
            return (
              <button
                key={t.id}
                type="button"
                className={styles.tile}
                disabled={busy !== null || (!saved && isOffline)}
                title={!saved && isOffline ? OFFLINE_DISABLED_REASON : undefined}
                onClick={() => (saved ? void open(saved) : void generate({ theme_id: t.id }, t.id))}
              >
                <span className={styles.tileTitle}>
                  {t.emoji} {t.label}
                </span>
                <span className={styles.tileMeta}>
                  {busy === t.id || (saved && busy === saved.id)
                    ? saved
                      ? "Ouverture…"
                      : "Génération…"
                    : saved
                      ? `✓ Enregistrée · ${saved.best_score_pct} %`
                      : formatLevelRange(t.min_level, t.max_level)}
                </span>
              </button>
            );
          })}
        </div>
        <form
          className={styles.row}
          style={{ marginTop: 12 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (freeTheme.trim()) void generate({ theme_label: freeTheme.trim() }, "free");
          }}
        >
          <input
            className={styles.input}
            value={freeTheme}
            disabled={isOffline}
            maxLength={160}
            onChange={(e) => setFreeTheme(e.target.value)}
            placeholder={isOffline ? OFFLINE_DISABLED_REASON : "Thème libre (ex. « vocabulaire du ski »)"}
            aria-label="Thème libre"
          />
          <button
            type="submit"
            className={styles.btnPrimary}
            disabled={busy !== null || !freeTheme.trim() || isOffline}
            title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
          >
            {busy === "free" ? <LoaderCircle size={15} className="spin" /> : <Plus size={15} />} Générer
          </button>
        </form>
      </section>
      {errorBox}
      <section>
        <h2 className={styles.sectionTitle}>Mes leçons</h2>
        {lessons === null && !error && <div className={styles.skeleton} style={{ marginTop: 10 }} />}
        {lessons && lessons.length === 0 && (
          <div className={styles.empty}>
            <BookOpen size={22} aria-hidden="true" />
            Aucune leçon pour l&apos;instant : choisissez un thème ci-dessus.
          </div>
        )}
        {lessons && lessons.length > 0 && (
          <div className={styles.grid} style={{ marginTop: 10 }}>
            {lessons.map((l) => (
              <div key={l.id} className={styles.tileWithAction}>
                <button
                  type="button"
                  className={styles.tile}
                  title={l.title || l.theme_label}
                  onClick={() => void open(l)}
                  disabled={busy !== null}
                >
                  <span className={styles.tileTitle}>{l.title || l.theme_label}</span>
                  <span className={styles.tileMeta}>
                    {l.level} · {l.word_count} mots · meilleur score {l.best_score_pct} %
                  </span>
                </button>
                <button
                  type="button"
                  className={styles.tileDeleteBtn}
                  disabled={busy !== null}
                  onClick={() => {
                    setBusy(`del-${l.id}`);
                    void deleteLesson(l.id)
                      .then(() => setLessons((prev) => (prev ?? []).filter((item) => item.id !== l.id)))
                      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
                      .finally(() => setBusy(null));
                  }}
                  aria-label={`Supprimer ${l.title || l.theme_label}`}
                  title="Supprimer cette leçon"
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
