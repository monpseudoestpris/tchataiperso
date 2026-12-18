"use client";

import {
  ArrowLeft,
  ArrowRight,
  AudioWaveform,
  BookMarked,
  BookOpenText,
  Check,
  Eye,
  EyeOff,
  GraduationCap,
  Image as ImageIcon,
  LoaderCircle,
  Plus,
  RefreshCw,
  Trash2,
  Trophy,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  completeLesson,
  createLesson,
  deleteLesson,
  fetchLesson,
  fetchLessons,
  formatLevelRange,
  illustrateLesson,
  isLevelInRange,
  type ComprehensionQuestion,
  type LanguageLesson,
} from "@/lib/language-api";
import { useSpeechPlayer } from "@/lib/language-audio";
import { ListenButtons, RepeatAndCheck } from "./language-quiz";
import type { LanguageContext } from "./language-studio";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import styles from "./language-studio.module.css";

type ContentMode = "shadowing" | "course" | "grammar" | "story";

const MODES: Array<{ id: ContentMode; label: string; desc: string; placeholder: string }> = [
  {
    id: "shadowing",
    label: "Shadowing",
    desc: "Écoutez une phrase et répétez-la aussitôt en imitant le rythme, avec analyse fine Gemini Audio.",
    placeholder: "Thème libre (ex. « négocier un délai »)",
  },
  {
    id: "course",
    label: "Petit cours",
    desc: "Mini-cours structuré en français avec exemples prononcés, pièges et mini-quiz.",
    placeholder: "Sujet du cours (ex. « la politesse au travail »)",
  },
  {
    id: "grammar",
    label: "Grammaire & conjugaison",
    desc: "Fiche synthétique avec tableaux de conjugaison/règles, exemples audio et quiz.",
    placeholder: "Point de grammaire (ex. « le prétérit », « les déclinaisons »)",
  },
  {
    id: "story",
    label: "Histoire graduée",
    desc: "Court récit adapté à votre niveau, lu à voix haute avec traduction masquable et compréhension.",
    placeholder: "Idée d'histoire (ex. « un train manqué à Tokyo »)",
  },
];

const GRAMMAR_SUGGESTIONS: Record<string, string[]> = {
  A1: ["Présent simple", "Articles et genre", "Poser une question", "Négation de base"],
  A2: ["Passé usuel", "Futur proche", "Comparatifs", "Prépositions de lieu"],
  B1: ["Passé composé vs imparfait", "Conditionnel de politesse", "Pronoms relatifs", "Voix passive"],
  B2: ["Subjonctif et nuances", "Discours indirect", "Connecteurs logiques", "Phrases hypothétiques"],
  C1: ["Nuances modales", "Registre soutenu vs courant", "Inversions stylistiques", "Idiomes et verbes à particules"],
  C2: ["Subtilités syntaxiques", "Sous-entendus et ironie", "Style journalistique", "Expressions idiomatiques avancées"],
};

export function LanguageCoursesPanel({ ctx }: { ctx: LanguageContext }) {
  const player = useSpeechPlayer();
  const [mode, setMode] = useState<ContentMode>("shadowing");
  const [items, setItems] = useState<LanguageLesson[] | null>(null);
  const [active, setActive] = useState<LanguageLesson | null>(null);
  const [shadowIdx, setShadowIdx] = useState(0);
  const [showTrans, setShowTrans] = useState(false);
  const [showAllLevels, setShowAllLevels] = useState(false);
  const [freeTopic, setFreeTopic] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [completedInfo, setCompletedInfo] = useState<{ xp: number; cards: number } | null>(null);
  const [bannerBroken, setBannerBroken] = useState(false);
  const [regenVersion, setRegenVersion] = useState(0);
  const profileId = ctx.profile.id;
  const { isOffline } = useOfflineMode();

  const loadList = useCallback(
    async (targetMode: ContentMode) => {
      try {
        const list = await fetchLessons(profileId, targetMode);
        setError(null);
        setItems(list);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [profileId],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await fetchLessons(profileId, mode);
        if (!cancelled) setItems(list);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [profileId, mode]);

  function maybeAutoIllustrate(lesson: LanguageLesson) {
    if (!ctx.illustrateEnabled || isOffline) return;
    if (!lesson.content?.banner_image_url) {
      void handleIllustrate(lesson.id);
    }
  }

  async function generate(body: { theme_id?: string; theme_label?: string; force_regenerate?: boolean }, busyKey: string) {
    setBusy(busyKey);
    setError(null);
    setCompletedInfo(null);
    try {
      const created = await createLesson(profileId, { kind: mode, ...body, count: mode === "shadowing" ? 6 : 10 });
      setItems((prev) => [created, ...(prev ?? []).filter((item) => item.id !== created.id)]);
      setActive(created);
      setShadowIdx(0);
      setRegenVersion((v) => v + 1);
      if (busyKey === "free") setFreeTopic("");
      maybeAutoIllustrate(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function openLesson(summary: LanguageLesson) {
    setBusy(summary.id);
    setError(null);
    setCompletedInfo(null);
    try {
      const detail = await fetchLesson(summary.id);
      setActive(detail);
      setShadowIdx(0);
      maybeAutoIllustrate(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleIllustrate(lessonId: string, force = false) {
    setBusy("illustrate");
    setError(null);
    setBannerBroken(false);
    try {
      const res = await illustrateLesson(lessonId, force);
      setActive((curr) => (curr && curr.id === lessonId ? res.lesson : curr));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleDelete(lessonId: string) {
    setBusy(`del-${lessonId}`);
    setError(null);
    try {
      await deleteLesson(lessonId);
      setItems((prev) => (prev ?? []).filter((item) => item.id !== lessonId));
      setActive((curr) => (curr && curr.id === lessonId ? null : curr));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function markComplete(lessonId: string, scorePct: number) {
    try {
      const res = await completeLesson(lessonId, scorePct);
      setCompletedInfo({ xp: res.progress.gained, cards: res.cards_created });
      ctx.onProgress();
      void loadList(mode);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const modeSpec = MODES.find((m) => m.id === mode) ?? MODES[0];
  const matchingThemes = ctx.catalog.themes.filter((t) => isLevelInRange(ctx.profile.level, t.min_level, t.max_level));
  const visibleThemes = showAllLevels ? ctx.catalog.themes : matchingThemes;

  if (active) {
    const content = active.content ?? {};
    return (
      <>
        <div className={styles.row} style={{ justifyContent: "space-between" }}>
          <button type="button" className={styles.btnGhost} onClick={() => setActive(null)}>
            <ArrowLeft size={15} /> Retour
          </button>
          <span className={styles.tileMeta}>
            {active.title} · {active.level}
          </span>
          <div className={styles.row}>
            {ctx.illustrateEnabled && (
              <button
                type="button"
                className={styles.btnGhost}
                disabled={busy !== null}
                onClick={() => void handleIllustrate(active.id, true)}
                title="Chercher une illustration gratuite via SearXNG"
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
                    theme_id: active.theme_id || undefined,
                    theme_label: active.theme_id ? undefined : active.theme_label,
                    force_regenerate: true,
                  },
                  "regen",
                )
              }
              title={isOffline ? OFFLINE_DISABLED_REASON : "Générer une nouvelle version de ce contenu"}
            >
              {busy === "regen" ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}
              Régénérer
            </button>
          </div>
        </div>
        {ctx.illustrateEnabled && content.banner_image_url && !bannerBroken && (
          <img
            src={content.banner_image_url}
            alt={active.title}
            referrerPolicy="no-referrer"
            loading="lazy"
            onError={() => setBannerBroken(true)}
            style={{ width: "100%", maxHeight: 260, objectFit: "cover", borderRadius: 12, border: "1px solid var(--line)" }}
          />
        )}
        {error && (
          <div className={styles.error} role="alert">
            {error}
          </div>
        )}
        {completedInfo && (
          <div className={styles.card}>
            <div className={styles.row}>
              <Trophy size={18} aria-hidden="true" />
              <strong>
                +{completedInfo.xp} XP
                {completedInfo.cards > 0 ? ` · ${completedInfo.cards} mot(s) ajouté(s) aux révisions` : ""}
              </strong>
            </div>
          </div>
        )}

        {active.kind === "shadowing" && (
          <ShadowingView
            lesson={active}
            index={shadowIdx}
            onIndex={setShadowIdx}
            ctx={ctx}
            player={player}
            onComplete={() => void markComplete(active.id, 100)}
          />
        )}

        {active.kind === "course" && (
          <section className={styles.card} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <h2 className={styles.sectionTitle}>{active.title}</h2>
            {content.summary_fr && <p className={styles.muted}>{content.summary_fr}</p>}
            {(content.sections ?? []).map((sec) => (
              <div key={sec.heading} className={styles.card} style={{ background: "var(--bg)" }}>
                <h3 className={styles.sectionTitle}>{sec.heading}</h3>
                <p className={styles.muted} style={{ marginTop: 6 }}>
                  {sec.body_fr}
                </p>
                {sec.examples.map((ex, i) => (
                  <div key={`${ex.text}-${i}`} style={{ marginTop: 10 }}>
                    <div lang={ctx.profile.variant} style={{ fontWeight: 600 }}>
                      {ex.text}
                    </div>
                    {ex.transliteration && <div className={styles.wordTranslit}>{ex.transliteration}</div>}
                    <div className={styles.muted}>{ex.translation}</div>
                    <div style={{ marginTop: 6, display: "flex" }}>
                      <ListenButtons text={ex.text} ctx={ctx} player={player} />
                    </div>
                  </div>
                ))}
              </div>
            ))}
            {(content.pitfalls_fr ?? []).length > 0 && (
              <div>
                <h3 className={styles.sectionTitle}>Pièges fréquents</h3>
                <ul className={styles.muted} style={{ paddingLeft: 18 }}>
                  {(content.pitfalls_fr ?? []).map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </div>
            )}
            <MiniQuiz key={`${active.id}-${regenVersion}`} questions={content.questions ?? []} onDone={(pct) => void markComplete(active.id, pct)} />
          </section>
        )}

        {active.kind === "grammar" && (
          <section className={styles.card} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <h2 className={styles.sectionTitle}>{active.title}</h2>
            {content.rule_fr && <p className={styles.muted}>{content.rule_fr}</p>}
            {(content.tables ?? []).map((tbl) => (
              <div key={tbl.title} style={{ overflowX: "auto" }}>
                <h3 className={styles.sectionTitle} style={{ marginBottom: 8 }}>
                  {tbl.title}
                </h3>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
                  <thead>
                    <tr>
                      {tbl.headers.map((h) => (
                        <th key={h} style={{ textAlign: "left", padding: "8px 10px", borderBottom: "1px solid var(--line)" }}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {tbl.rows.map((row, ri) => (
                      <tr key={ri}>
                        {row.map((cell, ci) => (
                          <td key={ci} style={{ padding: "7px 10px", borderBottom: "1px solid var(--line)" }}>
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
            {(content.examples ?? []).map((ex, i) => (
              <div key={`${ex.text}-${i}`} className={styles.card} style={{ background: "var(--bg)" }}>
                <div lang={ctx.profile.variant} style={{ fontWeight: 600 }}>
                  {ex.text}
                </div>
                {ex.transliteration && <div className={styles.wordTranslit}>{ex.transliteration}</div>}
                <div className={styles.muted}>{ex.translation}</div>
                <div style={{ marginTop: 6, display: "flex" }}>
                  <ListenButtons text={ex.text} ctx={ctx} player={player} />
                </div>
              </div>
            ))}
            {(content.exceptions_fr ?? []).length > 0 && (
              <div>
                <h3 className={styles.sectionTitle}>Exceptions & astuces</h3>
                <ul className={styles.muted} style={{ paddingLeft: 18 }}>
                  {(content.exceptions_fr ?? []).map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </div>
            )}
            <MiniQuiz key={`${active.id}-${regenVersion}`} questions={content.questions ?? []} onDone={(pct) => void markComplete(active.id, pct)} />
          </section>
        )}

        {active.kind === "story" && (
          <section className={styles.card} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div className={styles.row} style={{ justifyContent: "space-between" }}>
              <h2 className={styles.sectionTitle}>{active.title}</h2>
              <button type="button" className={styles.btnGhost} onClick={() => setShowTrans((v) => !v)}>
                {showTrans ? <EyeOff size={15} /> : <Eye size={15} />}
                {showTrans ? "Masquer traduction" : "Afficher traduction"}
              </button>
            </div>
            {(content.paragraphs ?? []).map((p, i) => (
              <div key={i} className={styles.card} style={{ background: "var(--bg)" }}>
                <p lang={ctx.profile.variant} style={{ margin: 0, fontSize: 16, lineHeight: 1.65, maxWidth: "70ch" }}>
                  {p.text}
                </p>
                {p.transliteration && <p className={styles.wordTranslit}>{p.transliteration}</p>}
                {showTrans && (
                  <p className={styles.muted} style={{ margin: "6px 0 0" }}>
                    {p.translation}
                  </p>
                )}
                <div style={{ marginTop: 8, display: "flex" }}>
                  <ListenButtons text={p.text} ctx={ctx} player={player} />
                </div>
              </div>
            ))}
            <MiniQuiz key={`${active.id}-${regenVersion}`} questions={content.questions ?? []} onDone={(pct) => void markComplete(active.id, pct)} />
          </section>
        )}
      </>
    );
  }

  const grammarList = GRAMMAR_SUGGESTIONS[ctx.profile.level] ?? GRAMMAR_SUGGESTIONS.A1;

  return (
    <>
      <div className={styles.row}>
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            className={mode === m.id ? styles.btnPrimary : styles.btn}
            aria-pressed={mode === m.id}
            onClick={() => {
              if (mode !== m.id) setItems(null);
              setMode(m.id);
              setError(null);
            }}
          >
            {m.id === "shadowing" && <AudioWaveform size={15} />}
            {m.id === "course" && <GraduationCap size={15} />}
            {m.id === "grammar" && <BookMarked size={15} />}
            {m.id === "story" && <BookOpenText size={15} />}
            {m.label}
          </button>
        ))}
      </div>

      <section className={styles.card}>
        <div className={styles.row} style={{ justifyContent: "space-between" }}>
          <div>
            <h2 className={styles.sectionTitle}>{modeSpec.label}</h2>
            <p className={styles.muted}>
              {modeSpec.desc} Niveau {ctx.profile.level}.
            </p>
          </div>
          {mode !== "grammar" && (
            <button type="button" className={styles.btnGhost} onClick={() => setShowAllLevels((v) => !v)}>
              {showAllLevels ? `Niveau ${ctx.profile.level} uniquement` : `Voir tous les niveaux (${ctx.catalog.themes.length})`}
            </button>
          )}
        </div>

        <div className={styles.grid} style={{ marginTop: 12 }}>
          {mode === "grammar"
            ? grammarList.map((topic) => {
                const saved = items?.find(
                  (i) => i.level === ctx.profile.level && i.theme_label.toLowerCase() === topic.toLowerCase(),
                );
                return (
                  <button
                    key={topic}
                    type="button"
                    className={styles.tile}
                    disabled={busy !== null || (!saved && isOffline)}
                    title={!saved && isOffline ? OFFLINE_DISABLED_REASON : undefined}
                    onClick={() => (saved ? void openLesson(saved) : void generate({ theme_label: topic }, topic))}
                  >
                    <span className={styles.tileTitle}>{topic}</span>
                    <span className={styles.tileMeta}>
                      {busy === topic || (saved && busy === saved.id)
                        ? saved
                          ? "Ouverture…"
                          : "Génération…"
                        : saved
                          ? "✓ Enregistrée"
                          : ctx.profile.level}
                    </span>
                  </button>
                );
              })
            : visibleThemes.map((t) => {
                const saved = items?.find((i) => i.theme_id === t.id && i.level === ctx.profile.level);
                return (
                  <button
                    key={t.id}
                    type="button"
                    className={styles.tile}
                    disabled={busy !== null || (!saved && isOffline)}
                    title={!saved && isOffline ? OFFLINE_DISABLED_REASON : undefined}
                    onClick={() => (saved ? void openLesson(saved) : void generate({ theme_id: t.id }, t.id))}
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
                          ? "✓ Enregistré"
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
            if (freeTopic.trim()) void generate({ theme_label: freeTopic.trim() }, "free");
          }}
        >
          <input
            className={styles.input}
            value={freeTopic}
            disabled={isOffline}
            maxLength={160}
            onChange={(e) => setFreeTopic(e.target.value)}
            placeholder={isOffline ? OFFLINE_DISABLED_REASON : modeSpec.placeholder}
            aria-label="Sujet libre"
          />
          <button
            type="submit"
            className={styles.btnPrimary}
            disabled={busy !== null || !freeTopic.trim() || isOffline}
            title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
          >
            {busy === "free" ? <LoaderCircle size={15} className="spin" /> : <Plus size={15} />} Générer
          </button>
        </form>
      </section>

      {error && (
        <div className={styles.error} role="alert">
          {error}
        </div>
      )}

      <section>
        <h2 className={styles.sectionTitle}>Mes contenus · {modeSpec.label}</h2>
        {items === null && !error && <div className={styles.skeleton} style={{ marginTop: 10 }} />}
        {items && items.length === 0 && (
          <div className={styles.empty}>Aucun contenu enregistré dans cette catégorie : générez-en un ci-dessus.</div>
        )}
        {items && items.length > 0 && (
          <div className={styles.grid} style={{ marginTop: 10 }}>
            {items.map((item) => (
              <div key={item.id} className={styles.tileWithAction}>
                <button
                  type="button"
                  className={styles.tile}
                  disabled={busy !== null}
                  title={item.title || item.theme_label}
                  onClick={() => void openLesson(item)}
                >
                  <span className={styles.tileTitle}>{item.title || item.theme_label}</span>
                  <span className={styles.tileMeta}>
                    {item.level} · meilleur score {item.best_score_pct} %
                  </span>
                </button>
                <button
                  type="button"
                  className={styles.tileDeleteBtn}
                  disabled={busy !== null}
                  onClick={() => void handleDelete(item.id)}
                  aria-label={`Supprimer ${item.title || item.theme_label}`}
                  title="Supprimer ce contenu"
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

function ShadowingView({
  lesson,
  index,
  onIndex,
  ctx,
  player,
  onComplete,
}: {
  lesson: LanguageLesson;
  index: number;
  onIndex: (n: number) => void;
  ctx: LanguageContext;
  player: ReturnType<typeof useSpeechPlayer>;
  onComplete: () => void;
}) {
  const sentences = lesson.content?.sentences ?? [];
  const item = sentences[index];
  if (!item) return <div className={styles.empty}>Aucune phrase dans cette session.</div>;
  const last = index >= sentences.length - 1;

  return (
    <section className={`${styles.card} ${styles.wordCard}`}>
      <span className={styles.tileMeta}>
        Phrase {index + 1} / {sentences.length}
      </span>
      <span className={styles.wordTerm} lang={ctx.profile.variant}>
        {item.sentence}
      </span>
      {item.transliteration && <span className={styles.wordTranslit}>{item.transliteration}</span>}
      <span className={styles.wordTranslation}>{item.translation}</span>
      {item.focus_fr && <span className={styles.muted}>🎯 {item.focus_fr}</span>}
      <ListenButtons key={`sh-listen-${index}`} text={item.sentence} ctx={ctx} player={player} />
      <RepeatAndCheck key={`sh-repeat-${index}`} expected={item.sentence} ctx={ctx} />
      <div className={styles.row} style={{ justifyContent: "center" }}>
        <button type="button" className={styles.btn} disabled={index === 0} onClick={() => onIndex(index - 1)}>
          <ArrowLeft size={15} /> Précédent
        </button>
        {last ? (
          <button type="button" className={styles.btnPrimary} onClick={onComplete}>
            <Trophy size={15} /> Terminer la session
          </button>
        ) : (
          <button type="button" className={styles.btnPrimary} onClick={() => onIndex(index + 1)}>
            Suivant <ArrowRight size={15} />
          </button>
        )}
      </div>
    </section>
  );
}

function MiniQuiz({ questions, onDone }: { questions: ComprehensionQuestion[]; onDone: (scorePct: number) => void }) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);

  if (questions.length === 0) {
    return (
      <button type="button" className={styles.btnPrimary} onClick={() => onDone(100)} style={{ alignSelf: "flex-start" }}>
        Valider la lecture (+XP)
      </button>
    );
  }

  const allPicked = questions.every((q) => Boolean(answers[q.id]));
  const correctCount = questions.filter((q) => answers[q.id] === q.answer).length;

  function submit() {
    setSubmitted(true);
    onDone(Math.round((100 * correctCount) / questions.length));
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 8 }}>
      <h3 className={styles.sectionTitle}>Mini-quiz de validation</h3>
      {questions.map((q) => (
        <div key={q.id} className={styles.card} style={{ background: "var(--bg)" }}>
          <div style={{ fontWeight: 600, marginBottom: 8 }}>{q.question_fr}</div>
          <div className={styles.options}>
            {q.options.map((opt) => {
              const picked = answers[q.id] === opt;
              const cls = !submitted
                ? picked
                  ? styles.tileSelected
                  : ""
                : opt === q.answer
                  ? styles.optionCorrect
                  : picked
                    ? styles.optionWrong
                    : "";
              return (
                <button
                  key={opt}
                  type="button"
                  className={`${styles.option} ${cls}`}
                  disabled={submitted}
                  onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                >
                  {opt}
                </button>
              );
            })}
          </div>
          {submitted && (
            <div className={styles.row} style={{ marginTop: 8 }}>
              {answers[q.id] === q.answer ? <Check size={15} /> : <X size={15} />}
              <span className={styles.muted}>{q.explanation_fr || `Réponse : ${q.answer}`}</span>
            </div>
          )}
        </div>
      ))}
      {!submitted && (
        <button type="button" className={styles.btnPrimary} disabled={!allPicked} onClick={submit} style={{ alignSelf: "flex-start" }}>
          Vérifier mes réponses
        </button>
      )}
    </div>
  );
}
