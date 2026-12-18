"use client";

import { AlertCircle, ArrowLeft, Check, LoaderCircle, Sparkles, Trophy, X } from "lucide-react";
import { useEffect, useState } from "react";
import { fetchMistakes, generateMistakeDrills, type MistakeDrill, type MistakeEntry } from "@/lib/language-api";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import type { LanguageContext } from "./language-studio";
import styles from "./language-studio.module.css";

export function LanguageMistakesPanel({ ctx }: { ctx: LanguageContext }) {
  const [items, setItems] = useState<MistakeEntry[] | null>(null);
  const [drills, setDrills] = useState<MistakeDrill[] | null>(null);
  const [drillIdx, setDrillIdx] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [score, setScore] = useState(0);
  const [done, setDone] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const profileId = ctx.profile.id;
  const { isOffline } = useOfflineMode();

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetchMistakes(profileId);
        if (!cancelled) setItems(res.items);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [profileId]);

  async function startDrills() {
    setGenerating(true);
    setError(null);
    setDone(false);
    try {
      const res = await generateMistakeDrills(profileId);
      setDrills(res.drills);
      setDrillIdx(0);
      setPicked(null);
      setScore(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  }

  if (drills && done) {
    return (
      <section className={`${styles.card} ${styles.empty}`}>
        <Trophy size={26} aria-hidden="true" />
        <span className={styles.score}>
          {score} / {drills.length}
        </span>
        <span>Entraînement ciblé sur vos erreurs terminé !</span>
        <div className={styles.row}>
          <button type="button" className={styles.btn} onClick={() => void startDrills()} disabled={generating}>
            Nouvelle série
          </button>
          <button type="button" className={styles.btnPrimary} onClick={() => setDrills(null)}>
            Retour au carnet
          </button>
        </div>
      </section>
    );
  }

  if (drills && drills[drillIdx]) {
    const drill = drills[drillIdx];
    const answered = picked !== null;
    const ok = picked === drill.answer;
    return (
      <section className={styles.card} aria-live="polite">
        <div className={styles.row} style={{ justifyContent: "space-between" }}>
          <button
            type="button"
            className={styles.btnGhost}
            onClick={() => {
              setDrills(null);
              setPicked(null);
              setDone(false);
            }}
          >
            <ArrowLeft size={15} aria-hidden="true" /> Abandonner
          </button>
          <span className={styles.muted}>{drill.prompt_fr}</span>
          <span className={styles.tileMeta}>
            {drillIdx + 1} / {drills.length}
          </span>
        </div>
        <div className={styles.wordCard}>
          <span className={styles.wordTerm} lang={ctx.profile.variant}>
            {drill.sentence_masked}
          </span>
          <div className={styles.options}>
            {drill.options.map((opt) => {
              const cls = !answered ? "" : opt === drill.answer ? styles.optionCorrect : opt === picked ? styles.optionWrong : "";
              return (
                <button
                  key={opt}
                  type="button"
                  className={`${styles.option} ${cls}`}
                  disabled={answered}
                  onClick={() => {
                    setPicked(opt);
                    if (opt === drill.answer) setScore((s) => s + 1);
                  }}
                >
                  {opt}
                </button>
              );
            })}
          </div>
          {answered && (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
              <span className={styles.row} style={{ fontWeight: 600 }}>
                {ok ? <Check size={18} aria-hidden="true" /> : <X size={18} aria-hidden="true" />}
                {ok ? "Bien corrigé !" : `Réponse : ${drill.answer}`}
              </span>
              {drill.explanation_fr && <span className={styles.muted}>{drill.explanation_fr}</span>}
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={() => {
                  if (drillIdx + 1 >= drills.length) {
                    setDone(true);
                  } else {
                    setDrillIdx((i) => i + 1);
                    setPicked(null);
                  }
                }}
              >
                {drillIdx + 1 >= drills.length ? "Terminer" : "Suivant"}
              </button>
            </div>
          )}
        </div>
      </section>
    );
  }

  return (
    <>
      <section className={styles.card}>
        <div className={styles.row} style={{ justifyContent: "space-between" }}>
          <div>
            <h2 className={styles.sectionTitle}>Carnet d&apos;erreurs</h2>
            <p className={styles.muted}>
              Vos fautes corrigées pendant les conversations sont regroupées ici pour les transformer en exercices ciblés.
            </p>
          </div>
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={() => void startDrills()}
            disabled={generating || !items || items.length === 0 || isOffline}
            title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
          >
            {generating ? <LoaderCircle size={15} className="spin" /> : <Sparkles size={15} />}
            S&apos;entraîner sur mes erreurs
          </button>
        </div>
      </section>

      {error && (
        <div className={styles.error} role="alert">
          {error}
        </div>
      )}
      {items === null && !error && <div className={styles.skeleton} />}
      {items && items.length === 0 && (
        <div className={`${styles.card} ${styles.empty}`}>
          <AlertCircle size={22} aria-hidden="true" />
          <span>Aucune erreur enregistrée pour l&apos;instant.</span>
          <span className={styles.muted}>Faites une conversation vocale : chaque correction apparaîtra ici automatiquement.</span>
        </div>
      )}
      {items && items.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {items.map((m) => (
            <article key={m.id} className={styles.card}>
              <div className={styles.row} style={{ justifyContent: "space-between" }}>
                <span className={styles.tileMeta}>
                  {m.conversation_title} · {m.level}
                </span>
              </div>
              <div className={styles.correction} style={{ marginTop: 6 }}>
                {m.original && <span className={styles.strike}>{m.original}</span>}
                {m.original && m.corrected ? " → " : ""}
                {m.corrected && (
                  <span className={styles.fixed} lang={ctx.profile.variant}>
                    {m.corrected}
                  </span>
                )}
              </div>
              {m.explanation_fr && <p className={styles.muted} style={{ margin: "4px 0 0" }}>{m.explanation_fr}</p>}
            </article>
          ))}
        </div>
      )}
    </>
  );
}
