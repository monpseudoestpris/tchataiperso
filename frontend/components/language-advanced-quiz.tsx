"use client";

import { Check, RotateCcw, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { AdvancedQuizItem } from "@/lib/language-api";
import type { SpeechPlayer } from "@/lib/language-audio";
import { ListenButtons, type QuizOutcome } from "./language-quiz";
import type { LanguageContext } from "./language-studio";
import styles from "./language-studio.module.css";

const PROMPTS: Record<AdvancedQuizItem["kind"], string> = {
  match_pairs: "Associez chaque mot à sa traduction",
  word_order: "Remettez les mots dans le bon ordre",
  fill_blank: "Complétez le texte à trous",
};

export function AdvancedQuizRunner({
  items,
  ctx,
  player,
  onFinish,
}: {
  items: AdvancedQuizItem[];
  ctx: LanguageContext;
  player: SpeechPlayer;
  onFinish: (outcome: QuizOutcome) => void;
}) {
  const [index, setIndex] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [verdict, setVerdict] = useState<boolean | null>(null);
  const [pickedOption, setPickedOption] = useState<string | null>(null);
  const [orderIndices, setOrderIndices] = useState<number[]>([]);
  const [selectedLeft, setSelectedLeft] = useState<string | null>(null);
  const [matchedIds, setMatchedIds] = useState<string[]>([]);
  const [wrongPair, setWrongPair] = useState<string | null>(null);

  const item = items[index];

  const shuffledRight = useMemo(() => {
    if (!item || item.kind !== "match_pairs") return [];
    // Déterministe selon la longueur / id sans impureté Math.random pendant le rendu
    return [...item.pairs].sort((a, b) => a.translation.localeCompare(b.translation));
  }, [item]);

  if (!item) return null;

  function record(ok: boolean) {
    setVerdict(ok);
    if (ok) setCorrect((c) => c + 1);
  }

  function next() {
    const nextIdx = index + 1;
    if (nextIdx >= items.length) {
      onFinish({ correct, total: items.length });
      return;
    }
    setIndex(nextIdx);
    setVerdict(null);
    setPickedOption(null);
    setOrderIndices([]);
    setSelectedLeft(null);
    setMatchedIds([]);
    setWrongPair(null);
  }

  function handlePairRight(rightId: string) {
    if (!selectedLeft || verdict !== null || item.kind !== "match_pairs") return;
    if (selectedLeft === rightId) {
      const nextMatched = [...matchedIds, rightId];
      setMatchedIds(nextMatched);
      setSelectedLeft(null);
      setWrongPair(null);
      if (nextMatched.length >= item.pairs.length) {
        record(true);
      }
    } else {
      setWrongPair(rightId);
    }
  }

  function validateOrder() {
    if (item.kind !== "word_order" || verdict !== null) return;
    const built = orderIndices.map((i) => item.tokens[i]).join(" ");
    record(built.toLowerCase() === item.answer_tokens.join(" ").toLowerCase());
  }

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
        {item.kind === "match_pairs" && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, width: "100%", maxWidth: 620 }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {item.pairs.map((p) => {
                const done = matchedIds.includes(p.id);
                const active = selectedLeft === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`${styles.option} ${done ? styles.optionCorrect : active ? styles.tileSelected : ""}`}
                    disabled={done}
                    onClick={() => {
                      setSelectedLeft(p.id);
                      setWrongPair(null);
                    }}
                  >
                    <span lang={ctx.profile.variant}>{p.term}</span>
                  </button>
                );
              })}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {shuffledRight.map((p) => {
                const done = matchedIds.includes(p.id);
                const isWrong = wrongPair === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`${styles.option} ${done ? styles.optionCorrect : isWrong ? styles.optionWrong : ""}`}
                    disabled={done || !selectedLeft}
                    onClick={() => handlePairRight(p.id)}
                  >
                    {p.emoji ? `${p.emoji} ` : ""}
                    {p.translation}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {item.kind === "word_order" && (
          <>
            <span className={styles.wordTranslation}>{item.prompt_fr}</span>
            <div
              className={styles.card}
              style={{ width: "100%", maxWidth: 560, minHeight: 54, display: "flex", flexWrap: "wrap", gap: 6, justifyContent: "center" }}
            >
              {orderIndices.length === 0 && <span className={styles.muted}>Cliquez les mots ci-dessous dans l&apos;ordre…</span>}
              {orderIndices.map((tokIdx, pos) => (
                <button
                  key={`placed-${pos}-${tokIdx}`}
                  type="button"
                  className={styles.btn}
                  disabled={verdict !== null}
                  onClick={() => setOrderIndices((prev) => prev.filter((_, i) => i !== pos))}
                >
                  {item.tokens[tokIdx]}
                </button>
              ))}
            </div>
            <div className={styles.row} style={{ justifyContent: "center", maxWidth: 560 }}>
              {item.tokens.map((tok, tokIdx) => {
                const used = orderIndices.includes(tokIdx);
                return (
                  <button
                    key={`pool-${tokIdx}`}
                    type="button"
                    className={styles.btnGhost}
                    disabled={used || verdict !== null}
                    onClick={() => setOrderIndices((prev) => [...prev, tokIdx])}
                  >
                    {tok}
                  </button>
                );
              })}
            </div>
            {verdict === null && (
              <div className={styles.row} style={{ justifyContent: "center" }}>
                <button type="button" className={styles.btnGhost} onClick={() => setOrderIndices([])} disabled={orderIndices.length === 0}>
                  <RotateCcw size={14} /> Effacer
                </button>
                <button
                  type="button"
                  className={styles.btnPrimary}
                  onClick={validateOrder}
                  disabled={orderIndices.length !== item.tokens.length}
                >
                  Valider
                </button>
              </div>
            )}
          </>
        )}

        {item.kind === "fill_blank" && (
          <>
            <span className={styles.wordTerm} lang={ctx.profile.variant}>
              {item.sentence_masked}
            </span>
            <span className={styles.muted}>{item.prompt_fr}</span>
            <div className={styles.options}>
              {item.options.map((opt) => {
                const state =
                  verdict === null
                    ? ""
                    : opt === item.answer
                      ? styles.optionCorrect
                      : opt === pickedOption
                        ? styles.optionWrong
                        : "";
                return (
                  <button
                    key={opt}
                    type="button"
                    className={`${styles.option} ${state}`}
                    disabled={verdict !== null}
                    onClick={() => {
                      setPickedOption(opt);
                      record(opt === item.answer);
                    }}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>
          </>
        )}

        {verdict !== null && (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
            <span className={styles.row} style={{ fontWeight: 600 }}>
              {verdict ? <Check size={18} aria-hidden="true" /> : <X size={18} aria-hidden="true" />}
              {verdict ? "Correct !" : "Pas tout à fait"}
            </span>
            {item.kind !== "match_pairs" && (
              <>
                <span className={styles.muted}>
                  Phrase : <strong lang={ctx.profile.variant}>{item.term}</strong>
                </span>
                <ListenButtons text={item.term} ctx={ctx} player={player} />
              </>
            )}
            <button type="button" className={styles.btnPrimary} onClick={next} autoFocus>
              {index + 1 >= items.length ? "Terminer" : "Suivant"}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
