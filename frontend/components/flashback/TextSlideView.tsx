"use client";

import React from "react";
import { motion } from "motion/react";
import { SPRING_SMOOTH, SPRING_SNAPPY } from "@/lib/flashback/motion";
import { MathText, RichMarkdownMath } from "./RichMarkdownMath";
import styles from "./TextSlideView.module.css";

export type TextSlideKind =
  | "overview"
  | "concept"
  | "definition"
  | "method"
  | "comparison"
  | "example"
  | "synthesis";

export interface TextSlideData {
  slide_number: number;
  title: string;
  bullets: string[];
  visual_callout: string;
  kind?: string;
  example?: string;
  concrete_example?: string;
  pitfall?: string;
  takeaway?: string;
}

const KIND_LABELS: Record<TextSlideKind, string> = {
  overview: "Plan",
  concept: "Concept",
  definition: "Définition",
  method: "Méthode",
  comparison: "Comparaison",
  example: "Exemple",
  synthesis: "Synthèse",
};

/** 5 ambiances de couleur qui tournent d'une slide à l'autre (encre et fond fixés ensemble). */
const TONES = ["violet", "coral", "mint", "rose", "cobalt"] as const;

function resolveKind(raw: string | undefined, index: number): TextSlideKind {
  if (raw && raw in KIND_LABELS) {
    return raw as TextSlideKind;
  }
  return index === 0 ? "overview" : "concept";
}

export function TextSlideView({ slide, index }: { slide: TextSlideData; index: number }) {
  const kind = resolveKind(slide.kind, index);
  const tone = TONES[index % TONES.length];
  const example = (slide.example || slide.concrete_example || "").trim();
  const pitfall = (slide.pitfall || "").trim();
  const takeaway = (slide.takeaway || "").trim();
  const callout = slide.visual_callout.trim();
  const hasSide = Boolean(callout || example || pitfall);

  return (
    <motion.article
      className={`${styles.slide} ${styles[`tone_${tone}`]}`}
      initial={{ opacity: 0, y: 14, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_SMOOTH }}
      aria-label={`Slide ${slide.slide_number} — ${slide.title}`}
    >
      <header className={styles.header}>
        <span className={styles.kindBadge}>{KIND_LABELS[kind]}</span>
        <h4 className={styles.title}>
          <MathText text={slide.title} />
        </h4>
        <span className={styles.number} aria-hidden="true">
          {String(slide.slide_number).padStart(2, "0")}
        </span>
      </header>

      <div className={`${styles.body} ${hasSide ? styles.bodyWithSide : ""}`}>
        <motion.ol
          className={styles.bullets}
          initial="hidden"
          animate="shown"
          variants={{ shown: { transition: { staggerChildren: 0.05, delayChildren: 0.08 } } }}
        >
          {slide.bullets.map((b, bIdx) => (
            <motion.li
              key={`${slide.slide_number}-${bIdx}`}
              className={styles.bullet}
              variants={{
                hidden: { opacity: 0, x: -10 },
                shown: { opacity: 1, x: 0, transition: SPRING_SNAPPY },
              }}
            >
              <span className={styles.bulletDot} aria-hidden="true">
                {bIdx + 1}
              </span>
              <div className={styles.bulletText}>
                <RichMarkdownMath markdown={b} compact />
              </div>
            </motion.li>
          ))}
        </motion.ol>

        {hasSide && (
          <div className={styles.side}>
            {callout && (
              <div className={styles.chalk}>
                <span className={styles.objLabel}>Formule clé</span>
                <RichMarkdownMath markdown={callout} compact />
              </div>
            )}
            {example && (
              <div className={styles.postitYellow}>
                <span className={styles.objLabel}>Exemple</span>
                <RichMarkdownMath markdown={example} compact />
              </div>
            )}
            {pitfall && (
              <div className={styles.postitPink}>
                <span className={styles.objLabel}>Piège à éviter</span>
                <RichMarkdownMath markdown={pitfall} compact />
              </div>
            )}
          </div>
        )}
      </div>

      {takeaway && (
        <footer className={styles.takeaway}>
          <span className={styles.takeawayStar} aria-hidden="true" />
          <strong>À retenir :</strong>&nbsp;
          <MathText text={takeaway} />
        </footer>
      )}
    </motion.article>
  );
}
