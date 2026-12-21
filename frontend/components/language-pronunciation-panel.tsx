"use client";

import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  AudioWaveform,
  CheckCircle2,
  Eye,
  EyeOff,
  LoaderCircle,
  Mic,
  Play,
  RotateCcw,
  Snail,
  Sparkles,
  Square,
  Trophy,
  Volume2,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  analyzePronunciationAudio,
  completePronunciationSession,
  formatLevelRange,
  generatePronunciationDrills,
  isLevelInRange,
  type PronunciationAnalysis,
  type PronunciationDrillItem,
  type PronunciationDrillStyle,
} from "@/lib/language-api";
import { useSpeechPlayer } from "@/lib/language-audio";
import {
  parsePronunciationInput,
  pronunciationVerdict,
  summarizePronunciationSession,
} from "@/lib/language-pronunciation-helpers";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import type { LanguageContext } from "./language-studio";
import styles from "./language-studio.module.css";
import { VoiceRecorderButton } from "./voice-recorder-button";

type InputMode = "custom" | "ai";

interface ActiveSession {
  title: string;
  intro_fr: string;
  items: PronunciationDrillItem[];
}

const STYLE_OPTIONS: Array<{ id: PronunciationDrillStyle; label: string; desc: string }> = [
  { id: "natural", label: "Quotidien", desc: "Phrases naturelles et fluides" },
  { id: "phonetics", label: "Sons difficiles", desc: "Virelangues et pièges phonétiques" },
  { id: "professional", label: "Professionnel", desc: "Oral soigné, réunions, présentations" },
];

export function LanguagePronunciationPanel({ ctx }: { ctx: LanguageContext }) {
  const player = useSpeechPlayer();
  const { isOffline } = useOfflineMode();
  const [inputMode, setInputMode] = useState<InputMode>("custom");
  const [rawInput, setRawInput] = useState("");
  const [style, setStyle] = useState<PronunciationDrillStyle>("natural");
  const [count, setCount] = useState<number>(6);
  const [freeTopic, setFreeTopic] = useState("");
  const [showAllLevels, setShowAllLevels] = useState(false);

  const [session, setSession] = useState<ActiveSession | null>(null);
  const [index, setIndex] = useState(0);
  const [autoPlay, setAutoPlay] = useState(true);
  const [showTranslation, setShowTranslation] = useState(true);
  const [speaking, setSpeaking] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [currentAnalysis, setCurrentAnalysis] = useState<PronunciationAnalysis | null>(null);
  const [bestByIndex, setBestByIndex] = useState<Record<number, PronunciationAnalysis>>({});
  const [attempts, setAttempts] = useState(0);
  const [userAudioUrl, setUserAudioUrl] = useState<string | null>(null);

  const [finished, setFinished] = useState(false);
  const [xpAwarded, setXpAwarded] = useState<number | null>(null);
  const [completing, setCompleting] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const analyzeReqRef = useRef(0);
  const userAudioUrlRef = useRef<string | null>(null);

  const revokeUserAudio = useCallback(() => {
    if (userAudioUrlRef.current) {
      URL.revokeObjectURL(userAudioUrlRef.current);
      userAudioUrlRef.current = null;
      setUserAudioUrl(null);
    }
  }, []);

  useEffect(() => () => revokeUserAudio(), [revokeUserAudio]);

  const parsedCustomItems = useMemo(() => parsePronunciationInput(rawInput), [rawInput]);
  const matchingThemes = useMemo(
    () => ctx.catalog.themes.filter((t) => isLevelInRange(ctx.profile.level, t.min_level, t.max_level)),
    [ctx.catalog.themes, ctx.profile.level],
  );
  const visibleThemes = showAllLevels ? ctx.catalog.themes : matchingThemes;

  const activeItem = session && !finished ? session.items[index] ?? null : null;
  const variantInfo = ctx.language.variants.find((v) => v.id === ctx.profile.variant);
  const sttLang = variantInfo?.stt_language ?? ctx.profile.language;

  const playTarget = useCallback(
    async (text: string, rate = 1) => {
      if (!text.trim()) return;
      setSpeaking(true);
      setError(null);
      try {
        await player.speak(text, {
          language: ctx.profile.language,
          variant: ctx.profile.variant,
          voice: ctx.voice,
          rate,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setSpeaking(false);
      }
    },
    [player, ctx.profile.language, ctx.profile.variant, ctx.voice],
  );

  const stopTarget = useCallback(() => {
    player.stop();
    setSpeaking(false);
  }, [player]);

  // Lecture automatique dans la bonne langue à chaque nouveau mot/phrase (y compris WAV en cache hors-ligne)
  useEffect(() => {
    if (!activeItem || !autoPlay) return;
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setSpeaking(true);
      try {
        await player.speak(activeItem.text, {
          language: ctx.profile.language,
          variant: ctx.profile.variant,
          voice: ctx.voice,
          rate: 1,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!cancelled && !(isOffline && /hors[- ]ligne|503|offline/i.test(msg))) {
          setError(msg);
        }
      } finally {
        if (!cancelled) setSpeaking(false);
      }
    })();
    return () => {
      cancelled = true;
      player.stop();
    };
  }, [activeItem, autoPlay, isOffline, player, ctx.profile.language, ctx.profile.variant, ctx.voice]);

  function startSession(next: ActiveSession) {
    player.stop();
    revokeUserAudio();
    analyzeReqRef.current += 1;
    setSession(next);
    setIndex(0);
    setCurrentAnalysis(null);
    setBestByIndex({});
    setAttempts(0);
    setFinished(false);
    setXpAwarded(null);
    setError(null);
  }

  function goToIndex(nextIndex: number) {
    player.stop();
    revokeUserAudio();
    analyzeReqRef.current += 1;
    setIndex(nextIndex);
    setCurrentAnalysis(bestByIndex[nextIndex] ?? null);
    setAttempts(0);
    setError(null);
  }

  function exitSession() {
    player.stop();
    revokeUserAudio();
    analyzeReqRef.current += 1;
    setSession(null);
    setFinished(false);
    setCurrentAnalysis(null);
    setError(null);
  }

  function launchCustomDirect() {
    if (parsedCustomItems.length === 0) return;
    startSession({
      title: `Mes mots & phrases (${ctx.language.name_fr})`,
      intro_fr: "L'IA lit chaque mot ou phrase dans la bonne langue : répétez ensuite au micro pour obtenir votre note.",
      items: parsedCustomItems,
    });
  }

  async function launchFromWordsAI() {
    if (parsedCustomItems.length === 0 || isOffline) return;
    setBusy("from_words");
    setError(null);
    try {
      const seedWords = parsedCustomItems.slice(0, 12).map((item) => item.text);
      const res = await generatePronunciationDrills(ctx.profile.id, {
        mode: "from_words",
        seed_words: seedWords,
        count: Math.max(3, Math.min(8, seedWords.length)),
      });
      startSession({ title: res.title, intro_fr: res.intro_fr, items: res.items });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function launchAISentences(params: { theme_id?: string; theme_label?: string }, busyKey: string) {
    if (isOffline) return;
    setBusy(busyKey);
    setError(null);
    try {
      const res = await generatePronunciationDrills(ctx.profile.id, {
        mode: "sentences",
        style,
        count,
        ...params,
      });
      startSession({ title: res.title, intro_fr: res.intro_fr, items: res.items });
      if (busyKey === "free") setFreeTopic("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleRecorded(blob: Blob, filename: string) {
    if (!activeItem) return;
    player.stop();
    revokeUserAudio();
    const localUrl = URL.createObjectURL(blob);
    userAudioUrlRef.current = localUrl;
    setUserAudioUrl(localUrl);

    const reqId = analyzeReqRef.current + 1;
    analyzeReqRef.current = reqId;
    setAnalyzing(true);
    setError(null);
    try {
      const res = await analyzePronunciationAudio({
        blob,
        filename,
        expected: activeItem.text,
        language: ctx.profile.language,
        variant: ctx.profile.variant,
      });
      if (analyzeReqRef.current !== reqId) return;
      setCurrentAnalysis(res);
      setAttempts((n) => n + 1);
      setBestByIndex((prev) => {
        const existing = prev[index];
        if (!existing || res.score_pct >= existing.score_pct) {
          return { ...prev, [index]: res };
        }
        return prev;
      });
    } catch (err) {
      if (analyzeReqRef.current === reqId) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (analyzeReqRef.current === reqId) {
        setAnalyzing(false);
      }
    }
  }

  async function finishSession() {
    if (!session) return;
    player.stop();
    setFinished(true);
    const summary = summarizePronunciationSession(session.items, bestByIndex);
    if (summary.practicedCount > 0 && xpAwarded === null && !completing) {
      setCompleting(true);
      try {
        const res = await completePronunciationSession(ctx.profile.id, {
          items_practiced: summary.practicedCount,
          average_score_pct: summary.averageScorePct,
        });
        setXpAwarded(res.progress.gained);
        ctx.onProgress();
      } catch {
        // Ne bloque pas l'affichage du bilan si la sauvegarde XP échoue
      } finally {
        setCompleting(false);
      }
    }
  }

  // ------------------------------------------------------------------ Écran Bilan
  if (session && finished) {
    const summary = summarizePronunciationSession(session.items, bestByIndex);
    return (
      <section className={`${styles.card} ${styles.pronSummaryCard}`}>
        <div className={styles.row} style={{ justifyContent: "space-between", width: "100%" }}>
          <h2 className={styles.sectionTitle}>Bilan de prononciation</h2>
          {xpAwarded !== null && (
            <span className={styles.pronXpBadge}>
              <Trophy size={14} aria-hidden="true" /> +{xpAwarded} XP
            </span>
          )}
        </div>
        <div className={styles.pronMetricsRow}>
          <div className={styles.pronMetricBox}>
            <span className={styles.tileMeta}>Score moyen</span>
            <strong className={styles.pronMetricValue}>{summary.averageScorePct} %</strong>
          </div>
          <div className={styles.pronMetricBox}>
            <span className={styles.tileMeta}>Réussis (≥ 75 %)</span>
            <strong className={styles.pronMetricValue}>
              {summary.passedCount} / {summary.practicedCount || session.items.length}
            </strong>
          </div>
          <div className={styles.pronMetricBox}>
            <span className={styles.tileMeta}>À retravailler</span>
            <strong className={styles.pronMetricValue}>{summary.weakItems.length}</strong>
          </div>
        </div>

        {summary.weakItems.length > 0 && (
          <div className={styles.pronWeakList}>
            <h3 className={styles.sectionTitle}>Points à consolider</h3>
            <ul className={styles.pronWeakUl}>
              {summary.weakItems.map((item) => (
                <li key={item.text} lang={ctx.profile.variant}>
                  <strong>{item.text}</strong>
                  {item.translation ? <span className={styles.muted}> — {item.translation}</span> : null}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className={styles.row} style={{ justifyContent: "center" }}>
          {summary.weakItems.length > 0 && (
            <button
              type="button"
              className={styles.btnPrimary}
              onClick={() =>
                startSession({
                  title: "Consolidation · Points faibles",
                  intro_fr: "Reprenez calmement les mots ou phrases qui ont posé difficulté.",
                  items: summary.weakItems,
                })
              }
            >
              <RotateCcw size={15} aria-hidden="true" /> Retravailler mes points faibles ({summary.weakItems.length})
            </button>
          )}
          <button type="button" className={styles.btn} onClick={exitSession}>
            Nouvelle session
          </button>
        </div>
      </section>
    );
  }

  // ------------------------------------------------------------------ Écran Coach Actif
  if (session && activeItem) {
    const last = index >= session.items.length - 1;
    const verdict = currentAnalysis ? pronunciationVerdict(currentAnalysis.score_pct) : null;
    const progressRatio = (index + 1) / Math.max(1, session.items.length);

    return (
      <>
        <div className={styles.row} style={{ justifyContent: "space-between" }}>
          <button type="button" className={styles.btnGhost} onClick={exitSession}>
            <ArrowLeft size={15} aria-hidden="true" /> Quitter
          </button>
          <span className={styles.tileMeta}>
            {session.title} · {index + 1} / {session.items.length}
          </span>
          <label className={styles.pronToggle}>
            <input type="checkbox" checked={autoPlay} onChange={(e) => setAutoPlay(e.target.checked)} />
            <span>Lecture auto</span>
          </label>
        </div>

        <div className={styles.progressBar} aria-hidden="true">
          <div className={styles.progressFill} style={{ transform: `scaleX(${progressRatio})` }} />
        </div>

        <section className={`${styles.card} ${styles.wordCard}`}>
          <span className={styles.tileMeta}>
            {ctx.language.flag} {ctx.language.name_fr} · {variantInfo?.label ?? ctx.profile.variant}
          </span>
          <span className={styles.wordTerm} lang={ctx.profile.variant}>
            {activeItem.text}
          </span>
          {activeItem.transliteration && <span className={styles.wordTranslit}>{activeItem.transliteration}</span>}
          {activeItem.translation && (
            <div className={styles.row} style={{ justifyContent: "center" }}>
              {showTranslation && <span className={styles.wordTranslation}>{activeItem.translation}</span>}
              <button
                type="button"
                className={styles.btnGhost}
                onClick={() => setShowTranslation((v) => !v)}
                aria-label={showTranslation ? "Masquer la traduction" : "Afficher la traduction"}
              >
                {showTranslation ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
              </button>
            </div>
          )}
          {activeItem.focus_fr && <span className={styles.muted}>🎯 {activeItem.focus_fr}</span>}

          {/* Étape 1 : Écouter l'IA dans la bonne langue */}
          <div className={styles.row} style={{ justifyContent: "center" }}>
            <button
              type="button"
              className={styles.btn}
              disabled={speaking}
              onClick={() => void playTarget(activeItem.text, 1)}
            >
              {speaking ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Volume2 size={15} aria-hidden="true" />}
              Réécouter
            </button>
            <button
              type="button"
              className={styles.btnGhost}
              disabled={speaking}
              onClick={() => void playTarget(activeItem.text, 0.75)}
            >
              <Snail size={15} aria-hidden="true" /> Lent
            </button>
            {speaking && (
              <button type="button" className={styles.btnGhost} onClick={stopTarget} aria-label="Arrêter la lecture">
                <Square size={14} aria-hidden="true" /> Stop
              </button>
            )}
          </div>

          {/* Étape 2 : Répéter au micro */}
          <div className={styles.pronRecordBox}>
            <span className={styles.muted}>
              {isOffline
                ? OFFLINE_DISABLED_REASON
                : attempts === 0
                  ? "Cliquez sur le micro et répétez à voix haute :"
                  : `Essai ${attempts} · Vous pouvez réessayer pour améliorer votre score :`}
            </span>
            <VoiceRecorderButton
              disabled={analyzing || isOffline}
              sttEnabled={ctx.sttEnabled && !isOffline}
              language={sttLang}
              skipTranscription
              onRecordedBlob={(blob, filename) => void handleRecorded(blob, filename)}
              onError={setError}
            />
            {analyzing && (
              <span className={styles.muted} role="status">
                <LoaderCircle size={14} className="spin" aria-hidden="true" style={{ verticalAlign: "middle", marginRight: 6 }} />
                Écoute et analyse phonétique par l&apos;IA…
              </span>
            )}
            {userAudioUrl && (
              <div className={styles.pronPlayback}>
                <span className={styles.tileMeta}>Votre enregistrement :</span>
                <audio controls src={userAudioUrl} className={styles.pronAudioEl} />
              </div>
            )}
          </div>

          {/* Étape 3 : Verdict & conseils phonétiques IA */}
          {currentAnalysis && verdict && (
            <div className={styles.pronVerdictCard} aria-live="polite">
              <div className={styles.row} style={{ justifyContent: "space-between" }}>
                <span
                  className={`${styles.pronVerdictBadge} ${
                    verdict.tier === "passed"
                      ? styles.pronVerdictPassed
                      : verdict.tier === "almost"
                        ? styles.pronVerdictAlmost
                        : styles.pronVerdictRetry
                  }`}
                >
                  {verdict.tier === "passed" && <CheckCircle2 size={16} aria-hidden="true" />}
                  {verdict.tier === "almost" && <AlertTriangle size={16} aria-hidden="true" />}
                  {verdict.tier === "retry" && <XCircle size={16} aria-hidden="true" />}
                  {verdict.label}
                </span>
                <div className={styles.pronScorePills}>
                  <span className={styles.pronScorePill}>
                    Prononciation <strong>{currentAnalysis.score_pct} %</strong>
                  </span>
                  <span className={styles.pronScorePill}>
                    Fluidité <strong>{currentAnalysis.fluency_pct} %</strong>
                  </span>
                  <span className={styles.pronScorePill}>
                    Intonation <strong>{currentAnalysis.intonation_pct} %</strong>
                  </span>
                </div>
              </div>

              {currentAnalysis.words.length > 0 && (
                <div className={styles.diffWords} style={{ justifyContent: "flex-start" }}>
                  {currentAnalysis.words.map((w, wi) => (
                    <span
                      key={`${w.word}-${wi}`}
                      className={w.status === "ok" ? styles.diffOk : w.status === "wrong" ? styles.diffWrong : styles.diffMissing}
                      title={w.status === "wrong" ? `Entendu : ${w.heard}` : undefined}
                    >
                      {w.word}
                    </span>
                  ))}
                </div>
              )}

              <p className={styles.muted} style={{ margin: 0 }}>
                Entendu par l&apos;IA : « <strong>{currentAnalysis.transcript || "…"}</strong> »
              </p>

              <p className={styles.pronAdvice}>{currentAnalysis.advice_fr}</p>

              {currentAnalysis.mispronounced.length > 0 && (
                <ul className={styles.pronMispronounced}>
                  {currentAnalysis.mispronounced.map((m, mi) => (
                    <li key={`${m.word}-${mi}`}>
                      <strong>{m.word}</strong> : {m.issue_fr}
                      {m.tip_fr ? ` — ${m.tip_fr}` : ""}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {error && (
            <div className={styles.error} role="alert" style={{ width: "100%" }}>
              {error}
            </div>
          )}

          <div className={styles.row} style={{ justifyContent: "center" }}>
            <button type="button" className={styles.btn} disabled={index === 0 || analyzing} onClick={() => goToIndex(index - 1)}>
              <ArrowLeft size={15} aria-hidden="true" /> Précédent
            </button>
            {last ? (
              <button type="button" className={styles.btnPrimary} disabled={analyzing} onClick={() => void finishSession()}>
                <Trophy size={15} aria-hidden="true" /> Voir mon bilan
              </button>
            ) : (
              <button type="button" className={styles.btnPrimary} disabled={analyzing} onClick={() => goToIndex(index + 1)}>
                Suivant <ArrowRight size={15} aria-hidden="true" />
              </button>
            )}
          </div>
        </section>
      </>
    );
  }

  // ------------------------------------------------------------------ Écran de Configuration (2 sous-modes)
  return (
    <>
      <div className={styles.row}>
        <button
          type="button"
          className={inputMode === "custom" ? styles.btnPrimary : styles.btn}
          aria-pressed={inputMode === "custom"}
          onClick={() => {
            setInputMode("custom");
            setError(null);
          }}
        >
          <Mic size={15} aria-hidden="true" /> Mes mots &amp; phrases
        </button>
        <button
          type="button"
          className={inputMode === "ai" ? styles.btnPrimary : styles.btn}
          aria-pressed={inputMode === "ai"}
          onClick={() => {
            setInputMode("ai");
            setError(null);
          }}
        >
          <Sparkles size={15} aria-hidden="true" /> Phrases générées par l&apos;IA
        </button>
      </div>

      {error && (
        <div className={styles.error} role="alert">
          {error}
        </div>
      )}

      {inputMode === "custom" ? (
        <section className={styles.card}>
          <h2 className={styles.sectionTitle}>
            Tapez vos mots ou phrases en {ctx.language.name_fr} ({variantInfo?.label ?? ctx.profile.variant})
          </h2>
          <p className={styles.muted}>
            Un mot ou une phrase par ligne (ou des mots séparés par des virgules). L&apos;IA les lira dans la bonne langue et jugera votre prononciation.
          </p>
          <textarea
            className={`${styles.textarea} ${styles.pronTextarea}`}
            rows={5}
            value={rawInput}
            onChange={(e) => setRawInput(e.target.value)}
            placeholder={`Exemples :\nsquirrel, thorough, schedule\nCould you repeat that slowly, please?`}
            aria-label="Mots ou phrases à prononcer"
          />
          <div className={styles.row} style={{ justifyContent: "space-between", marginTop: 12 }}>
            <span className={styles.tileMeta}>
              {parsedCustomItems.length} élément{parsedCustomItems.length > 1 ? "s" : ""} prêt
              {parsedCustomItems.length > 1 ? "s" : ""} (max 20)
            </span>
            <div className={styles.row}>
              <button
                type="button"
                className={styles.btn}
                disabled={parsedCustomItems.length === 0 || busy !== null || isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : "Demander à l'IA de construire des phrases naturelles contenant vos mots"}
                onClick={() => void launchFromWordsAI()}
              >
                {busy === "from_words" ? (
                  <LoaderCircle size={15} className="spin" aria-hidden="true" />
                ) : (
                  <AudioWaveform size={15} aria-hidden="true" />
                )}
                En faire des phrases IA
              </button>
              <button
                type="button"
                className={styles.btnPrimary}
                disabled={parsedCustomItems.length === 0 || busy !== null}
                onClick={launchCustomDirect}
              >
                <Play size={15} aria-hidden="true" /> Lancer la répétition
              </button>
            </div>
          </div>
        </section>
      ) : (
        <section className={styles.card}>
          <div className={styles.row} style={{ justifyContent: "space-between" }}>
            <div>
              <h2 className={styles.sectionTitle}>Phrases générées par l&apos;IA · Niveau {ctx.profile.level}</h2>
              <p className={styles.muted}>
                Choisissez un style et un thème : l&apos;IA crée des phrases adaptées à votre niveau, les lit et juge votre prononciation.
              </p>
            </div>
            <button type="button" className={styles.btnGhost} onClick={() => setShowAllLevels((v) => !v)}>
              {showAllLevels ? `Niveau ${ctx.profile.level} uniquement` : `Voir tous les niveaux (${ctx.catalog.themes.length})`}
            </button>
          </div>

          <div className={styles.row} style={{ marginTop: 12 }}>
            {STYLE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={style === opt.id ? styles.btnPrimary : styles.btn}
                aria-pressed={style === opt.id}
                title={opt.desc}
                onClick={() => setStyle(opt.id)}
              >
                {opt.label}
              </button>
            ))}
            <select
              className={styles.select}
              value={count}
              onChange={(e) => setCount(Number(e.target.value))}
              aria-label="Nombre de phrases"
            >
              <option value={4}>4 phrases</option>
              <option value={6}>6 phrases</option>
              <option value={8}>8 phrases</option>
            </select>
          </div>

          <div className={styles.grid} style={{ marginTop: 12 }}>
            {visibleThemes.map((t) => (
              <button
                key={t.id}
                type="button"
                className={styles.tile}
                disabled={busy !== null || isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : t.label}
                onClick={() => void launchAISentences({ theme_id: t.id }, t.id)}
              >
                <span className={styles.tileTitle}>
                  {t.emoji} {t.label}
                </span>
                <span className={styles.tileMeta}>
                  {busy === t.id ? "Génération…" : formatLevelRange(t.min_level, t.max_level)}
                </span>
              </button>
            ))}
          </div>

          <form
            className={styles.row}
            style={{ marginTop: 12 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (freeTopic.trim()) void launchAISentences({ theme_label: freeTopic.trim() }, "free");
            }}
          >
            <input
              className={styles.input}
              value={freeTopic}
              disabled={isOffline}
              maxLength={160}
              onChange={(e) => setFreeTopic(e.target.value)}
              placeholder={isOffline ? OFFLINE_DISABLED_REASON : "Sujet libre (ex. « commander au restaurant », « les sons th et r »)"}
              aria-label="Sujet libre de prononciation"
            />
            <button
              type="submit"
              className={styles.btnPrimary}
              disabled={busy !== null || !freeTopic.trim() || isOffline}
              title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
            >
              {busy === "free" ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Sparkles size={15} aria-hidden="true" />}
              Générer
            </button>
          </form>
        </section>
      )}
    </>
  );
}
