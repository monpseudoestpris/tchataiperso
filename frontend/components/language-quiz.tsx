"use client";

import { AudioWaveform, Check, LoaderCircle, Snail, Square, Volume2, X } from "lucide-react";
import { useEffect, useState } from "react";
import {
  analyzePronunciationAudio,
  checkPronunciation,
  checkTypedAnswer,
  type PronunciationAnalysis,
  type PronunciationResult,
  type QuizItem,
} from "@/lib/language-api";
import type { SpeechPlayer } from "@/lib/language-audio";
import type { LanguageContext } from "./language-studio";
import { useOfflineMode } from "@/lib/offline-mode";
import styles from "./language-studio.module.css";
import { VoiceRecorderButton } from "./voice-recorder-button";

export interface QuizOutcome {
  correct: number;
  total: number;
}

const PROMPTS: Record<QuizItem["kind"], string> = {
  mcq_to_fr: "Que signifie ce mot ?",
  mcq_to_target: "Comment dit-on… ?",
  listen_choose: "Écoutez et choisissez la traduction",
  listen_type: "Écoutez et écrivez ce que vous entendez",
  speak: "Dites-le à voix haute",
};

/** Bouton « écouter » (vitesse normale + lente) réutilisé par les leçons, le quiz et les révisions. */
export function ListenButtons({ text, ctx, player }: { text: string; ctx: LanguageContext; player: SpeechPlayer }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function play(rate: number) {
    setBusy(true);
    setError(null);
    try {
      await player.speak(text, { language: ctx.profile.language, variant: ctx.profile.variant, voice: ctx.voice, rate });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.row} style={{ justifyContent: "center" }}>
      <button type="button" className={styles.btn} onClick={() => void play(1)} disabled={busy} aria-label="Écouter">
        {busy ? <LoaderCircle size={15} className="spin" /> : <Volume2 size={15} />}
        Écouter
      </button>
      <button type="button" className={styles.btnGhost} onClick={() => void play(0.75)} disabled={busy} aria-label="Écouter lentement">
        <Snail size={15} aria-hidden="true" />
        Lent
      </button>
      {busy && (
        <button
          type="button"
          className={styles.btnGhost}
          onClick={() => {
            player.stop();
            setBusy(false);
          }}
          aria-label="Arrêter la lecture"
        >
          <Square size={14} aria-hidden="true" />
          Stop
        </button>
      )}
      {error && <span className={styles.muted} role="alert">{error}</span>}
    </div>
  );
}

/** Micro → transcription dans la langue cible → diff mot à mot + analyse fine Gemini Audio optionnelle. */
export function RepeatAndCheck({
  expected,
  ctx,
  onResult,
}: {
  expected: string;
  ctx: LanguageContext;
  onResult?: (result: PronunciationResult) => void;
}) {
  const [result, setResult] = useState<PronunciationResult | null>(null);
  const [analysis, setAnalysis] = useState<PronunciationAnalysis | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [lastClip, setLastClip] = useState<{ blob: Blob; filename: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stt = ctx.language.variants.find((v) => v.id === ctx.profile.variant)?.stt_language ?? ctx.profile.language;

  async function handleTranscript(text: string) {
    setError(null);
    try {
      const res = await checkPronunciation({ expected, transcript: text, language: ctx.profile.language });
      setResult(res);
      onResult?.(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function runFineAnalysis(clip: { blob: Blob; filename: string }) {
    setAnalyzing(true);
    setError(null);
    try {
      const res = await analyzePronunciationAudio({
        blob: clip.blob,
        filename: clip.filename,
        expected,
        language: ctx.profile.language,
        variant: ctx.profile.variant,
      });
      setAnalysis(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAnalyzing(false);
    }
  }

  function handleRecordedBlob(blob: Blob, filename: string) {
    const clip = { blob, filename };
    setLastClip(clip);
    setAnalysis(null);
    if (ctx.geminiAudioEnabled) {
      void runFineAnalysis(clip);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, maxWidth: 560, width: "100%" }}>
      <div className={styles.row} style={{ justifyContent: "center" }}>
        <span className={styles.muted}>Répétez :</span>
        <VoiceRecorderButton
          sttEnabled={ctx.sttEnabled}
          language={stt}
          onRecordedBlob={handleRecordedBlob}
          onTranscribed={(t) => void handleTranscript(t)}
          onError={setError}
        />
      </div>
      {result && (
        <>
          <span className={styles.score} aria-live="polite">
            {result.score_pct} %
          </span>
          <div className={styles.diffWords}>
            {result.words.map((w, i) => (
              <span
                key={`${w.word}-${i}`}
                className={w.status === "ok" ? styles.diffOk : w.status === "wrong" ? styles.diffWrong : styles.diffMissing}
                title={w.status === "wrong" ? `Entendu : ${w.heard}` : undefined}
              >
                {w.word}
              </span>
            ))}
          </div>
          <span className={styles.muted}>Entendu : « {result.transcript || "…"} »</span>
        </>
      )}
      {ctx.geminiAudioEnabled && analyzing && (
        <span className={styles.muted}>
          <LoaderCircle size={14} className="spin" style={{ verticalAlign: "middle", marginRight: 6 }} />
          Analyse phonétique Gemini Audio…
        </span>
      )}
      {ctx.geminiAudioEnabled && lastClip && !analysis && !analyzing && (
        <button type="button" className={styles.btnGhost} onClick={() => void runFineAnalysis(lastClip)}>
          <AudioWaveform size={15} />
          Relancer l&apos;analyse Gemini Audio
        </button>
      )}
      {ctx.geminiAudioEnabled && analysis && (
        <div className={styles.card} style={{ width: "100%", textAlign: "left" }} aria-live="polite">
          <div className={styles.row} style={{ justifyContent: "space-between" }}>
            <strong>Analyse phonétique</strong>
            <span className={styles.tileMeta}>
              Global {analysis.score_pct} % · Fluidité {analysis.fluency_pct} % · Intonation {analysis.intonation_pct} %
            </span>
          </div>
          <p className={styles.muted} style={{ margin: "6px 0 0" }}>
            {analysis.advice_fr}
          </p>
          {analysis.mispronounced.length > 0 && (
            <ul className={styles.muted} style={{ margin: "8px 0 0", paddingLeft: 18 }}>
              {analysis.mispronounced.map((m) => (
                <li key={m.word}>
                  <strong>{m.word}</strong> : {m.issue_fr}
                  {m.tip_fr ? ` — ${m.tip_fr}` : ""}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {error && <span className={styles.muted} role="alert">{error}</span>}
    </div>
  );
}

export function QuizRunner({
  items,
  ctx,
  player,
  onFinish,
  onAnswer,
}: {
  items: QuizItem[];
  ctx: LanguageContext;
  player: SpeechPlayer;
  onFinish: (outcome: QuizOutcome) => void;
  onAnswer?: (item: QuizItem, correct: boolean) => void;
}) {
  const [index, setIndex] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [skipped, setSkipped] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [verdict, setVerdict] = useState<boolean | null>(null);
  const [checking, setChecking] = useState(false);
  const { isOffline } = useOfflineMode();
  const item = items[index];
  const isListen = item?.kind === "listen_choose" || item?.kind === "listen_type";

  useEffect(() => {
    if (!item || !isListen) return;
    void player
      .speak(item.term, { language: ctx.profile.language, variant: ctx.profile.variant, voice: ctx.voice })
      .catch(() => undefined);
  }, [item, isListen, player, ctx.profile.language, ctx.profile.variant, ctx.voice]);

  if (!item) return null;

  function record(ok: boolean) {
    setVerdict(ok);
    if (ok) setCorrect((c) => c + 1);
    onAnswer?.(item, ok);
  }

  function next(wasSkipped = false) {
    const nextSkipped = skipped + (wasSkipped ? 1 : 0);
    if (wasSkipped) setSkipped(nextSkipped);
    const nextIndex = index + 1;
    if (nextIndex >= items.length) {
      onFinish({ correct, total: Math.max(0, items.length - nextSkipped) });
      return;
    }
    setIndex(nextIndex);
    setPicked(null);
    setTyped("");
    setVerdict(null);
  }

  async function submitTyped() {
    if (!typed.trim() || verdict !== null) return;
    setChecking(true);
    try {
      const res = await checkTypedAnswer(item.answer, typed);
      record(res.correct);
    } catch {
      record(false);
    } finally {
      setChecking(false);
    }
  }

  const prompt = item.kind === "mcq_to_target" ? item.translation : item.kind === "speak" ? item.translation : item.term;
  const showTerm = item.kind === "mcq_to_fr";

  return (
    <section className={styles.card} aria-live="polite">
      <div className={styles.row} style={{ justifyContent: "space-between" }}>
        <span className={styles.muted}>{PROMPTS[item.kind]}</span>
        <span className={styles.tileMeta}>
          {index + 1} / {items.length}
        </span>
      </div>
      <div className={styles.progressBar} aria-hidden="true" style={{ margin: "8px 0 16px" }}>
        <div className={styles.progressFill} style={{ transform: `scaleX(${index / items.length})` }} />
      </div>
      <div className={styles.wordCard}>
        {item.emoji && !isListen && <span className={styles.wordEmoji} aria-hidden="true">{item.emoji}</span>}
        {!isListen && <span className={styles.wordTerm}>{prompt}</span>}
        {showTerm && item.transliteration && <span className={styles.wordTranslit}>{item.transliteration}</span>}
        {(isListen || showTerm) && <ListenButtons text={item.term} ctx={ctx} player={player} />}

        {item.options && (
          <div className={styles.options}>
            {item.options.map((opt) => {
              const state =
                verdict === null ? "" : opt === item.answer ? styles.optionCorrect : opt === picked ? styles.optionWrong : "";
              return (
                <button
                  key={opt}
                  type="button"
                  className={`${styles.option} ${state}`}
                  disabled={verdict !== null}
                  onClick={() => {
                    setPicked(opt);
                    record(opt === item.answer);
                  }}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        )}

        {item.kind === "listen_type" && (
          <form
            className={styles.row}
            style={{ width: "100%", maxWidth: 480 }}
            onSubmit={(e) => {
              e.preventDefault();
              void submitTyped();
            }}
          >
            <input
              className={styles.input}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="Écrivez ce que vous entendez"
              aria-label="Votre réponse"
              disabled={verdict !== null}
              autoFocus
            />
            <button type="submit" className={styles.btnPrimary} disabled={checking || verdict !== null || !typed.trim()}>
              Valider
            </button>
          </form>
        )}

        {isOffline && isListen && verdict === null && (
          <button
            type="button"
            className={styles.btnGhost}
            onClick={() => next(true)}
            title="Si l'audio de ce mot n'est pas encore en cache local, passez cette question sans pénalité"
          >
            Passer l&apos;écoute (hors-ligne, sans pénalité)
          </button>
        )}

        {item.kind === "speak" && (
          <>
            {!isOffline ? (
              <RepeatAndCheck
                key={`quiz-speak-${item.id}-${index}`}
                expected={item.answer}
                ctx={ctx}
                onResult={(r) => {
                  if (verdict === null) record(r.passed);
                }}
              />
            ) : (
              verdict === null && (
                <p className={styles.muted} style={{ textAlign: "center" }}>
                  Mode Hors-Ligne : prononcez à voix haute « <strong>{item.answer}</strong> », puis auto-validez ou passez.
                </p>
              )
            )}
            {verdict === null && (
              <div className={styles.row} style={{ justifyContent: "center" }}>
                {isOffline && (
                  <button type="button" className={styles.btnPrimary} onClick={() => record(true)}>
                    J&apos;ai bien prononcé
                  </button>
                )}
                <button type="button" className={styles.btnGhost} onClick={() => (isOffline ? next(true) : record(false))}>
                  {isOffline ? "Passer sans pénalité" : "Je ne sais pas"}
                </button>
              </div>
            )}
          </>
        )}

        {verdict !== null && (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
            <span className={styles.row} style={{ fontWeight: 600 }}>
              {verdict ? <Check size={18} aria-hidden="true" /> : <X size={18} aria-hidden="true" />}
              {verdict ? "Correct !" : "Pas tout à fait"}
            </span>
            {!verdict && (
              <span className={styles.muted}>
                Réponse : <strong>{item.answer}</strong>
                {item.answer !== item.translation ? ` — ${item.translation}` : ` — ${item.term}`}
              </span>
            )}
            <button type="button" className={styles.btnPrimary} onClick={() => next()} autoFocus>
              {index + 1 >= items.length ? "Terminer" : "Suivant"}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
