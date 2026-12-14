"use client";

import { animate, motion, useReducedMotion } from "motion/react";
import React, { useEffect, useState, type ReactNode } from "react";
import { SPRING_BOUNCY, SPRING_SMOOTH } from "@/lib/flashback/motion";
import styles from "./SessionCelebration.module.css";

const CONFETTI_COUNT = 26;
const CONFETTI_TONES = [
  "var(--subj-iris-solid)",
  "var(--subj-coral-solid)",
  "var(--subj-emerald-solid)",
  "var(--subj-amber-solid)",
  "var(--subj-rose-solid)",
  "var(--subj-cobalt-solid)",
] as const;

/** Trajectoires déterministes (pas d'aléatoire au rendu → pas de décalage d'hydratation). */
const CONFETTI = Array.from({ length: CONFETTI_COUNT }, (_, i) => {
  const angle = (i / CONFETTI_COUNT) * Math.PI * 2 + (i % 3) * 0.21;
  const distance = 110 + ((i * 37) % 90);
  return {
    x: Math.cos(angle) * distance,
    y: Math.sin(angle) * distance * 0.7 - 40,
    rotate: ((i * 71) % 360) - 180,
    tone: CONFETTI_TONES[i % CONFETTI_TONES.length],
    round: i % 3 === 0,
    delay: (i % 5) * 0.025,
  };
});

/** Ton du message selon le score : encourager sans punir. */
export function celebrationTone(scorePct: number | null): "great" | "good" | "keep" {
  if (scorePct === null || scorePct >= 80) {
    return "great";
  }
  return scorePct >= 50 ? "good" : "keep";
}

function AnimatedPercent({ value }: { value: number }) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (reduce) {
      return;
    }
    const controls = animate(0, value, {
      duration: 0.9,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (v) => setShown(Math.round(v)),
    });
    return () => controls.stop();
  }, [reduce, value]);
  return <span className="tabular-nums">{reduce ? value : shown} %</span>;
}

export function SessionCelebration({
  title,
  message,
  scorePct = null,
  icon,
  children,
}: {
  title: string;
  message?: ReactNode;
  scorePct?: number | null;
  icon?: ReactNode;
  children?: ReactNode;
}) {
  const reduce = useReducedMotion();
  // Les confettis ne fêtent qu'une vraie réussite.
  const showConfetti = !reduce && celebrationTone(scorePct) !== "keep";

  return (
    <motion.section
      className={styles.wrap}
      initial={{ opacity: 0, scale: 0.92, y: 12 }}
      animate={{ opacity: 1, scale: 1, y: 0, transition: SPRING_SMOOTH }}
      aria-live="polite"
    >
      {showConfetti && (
        <div className={styles.confettiLayer} aria-hidden="true">
          {CONFETTI.map((c, i) => (
            <motion.span
              key={i}
              className={styles.confetto}
              style={{ background: c.tone, borderRadius: c.round ? "50%" : "2px" }}
              initial={{ x: 0, y: 0, opacity: 0, scale: 0.4, rotate: 0 }}
              animate={{
                x: c.x,
                y: [0, c.y, c.y + 70],
                opacity: [0, 1, 0],
                scale: 1,
                rotate: c.rotate,
              }}
              transition={{ duration: 1.25, delay: c.delay, ease: [0.16, 1, 0.3, 1] }}
            />
          ))}
        </div>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: "0.65rem", flexWrap: "wrap", minWidth: 0 }}>
        {icon && (
          <motion.div
            className={styles.icon}
            initial={{ scale: 0, rotate: -20 }}
            animate={{ scale: 1, rotate: 0, transition: { ...SPRING_BOUNCY, delay: 0.08 } }}
          >
            {icon}
          </motion.div>
        )}

        {scorePct !== null && (
          <div className={styles.score}>
            <AnimatedPercent value={scorePct} />
          </div>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: "0.1rem", minWidth: 0 }}>
          <strong className={styles.title}>{title}</strong>
          {message && <div className={styles.message}>{message}</div>}
        </div>
      </div>
      {children && <div className={styles.actions}>{children}</div>}
    </motion.section>
  );
}
