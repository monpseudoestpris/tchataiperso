"use client";

import type { CSSProperties } from "react";
import styles from "./chat-focus-discussion-modal.module.css";

export type FocusMicPhase = "idle" | "recording" | "transcribing" | "responding";

export interface FocusMicReactorProps {
  phase: FocusMicPhase;
  audioLevel: number;
  disabled?: boolean;
  ariaLabel: string;
  title: string;
  onClick: () => void;
}

const EQ_BARS_LEFT = [
  { x: 66, baseH: 10, gain: 26, delay: "0ms" },
  { x: 74, baseH: 16, gain: 38, delay: "60ms" },
  { x: 82, baseH: 12, gain: 32, delay: "120ms" },
];

const EQ_BARS_RIGHT = [
  { x: 158, baseH: 12, gain: 32, delay: "120ms" },
  { x: 166, baseH: 16, gain: 38, delay: "60ms" },
  { x: 174, baseH: 10, gain: 26, delay: "0ms" },
];

export function FocusMicReactor({
  phase,
  audioLevel,
  disabled = false,
  ariaLabel,
  title,
  onClick,
}: FocusMicReactorProps) {
  const clamped = Math.max(0, Math.min(1, audioLevel));

  return (
    <button
      type="button"
      className={styles.reactorBtn}
      data-phase={phase}
      disabled={disabled}
      onClick={onClick}
      aria-label={ariaLabel}
      title={title}
      style={
        {
          "--audio-level": clamped,
        } as CSSProperties
      }
    >
      <span className={styles.reactorGlow} aria-hidden="true" />
      <span className={styles.sonarRingA} aria-hidden="true" />
      <span className={styles.sonarRingB} aria-hidden="true" />

      <svg
        className={styles.reactorSvg}
        viewBox="0 0 240 240"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <radialGradient id="focusMicCoreBg" cx="50%" cy="42%" r="54%">
            <stop offset="0%" stopColor="var(--reactor-accent)" stopOpacity="0.24" />
            <stop offset="62%" stopColor="var(--reactor-accent)" stopOpacity="0.08" />
            <stop offset="100%" stopColor="var(--reactor-accent)" stopOpacity="0" />
          </radialGradient>

          <linearGradient id="focusMicRadarGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--reactor-accent)" stopOpacity="0.34" />
            <stop offset="55%" stopColor="var(--reactor-accent)" stopOpacity="0.06" />
            <stop offset="100%" stopColor="var(--reactor-accent)" stopOpacity="0" />
          </linearGradient>

          <linearGradient id="focusMicCapsuleGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="var(--reactor-mic-top)" />
            <stop offset="100%" stopColor="var(--reactor-mic-bottom)" />
          </linearGradient>
        </defs>

        {/* Disque lumineux interne */}
        <circle cx="120" cy="120" r="88" fill="url(#focusMicCoreBg)" />

        {/* Balayage radar façon Jarvis */}
        <g className={styles.radarSweep}>
          <path
            d="M 120 120 L 120 14 A 106 106 0 0 1 212 67 Z"
            fill="url(#focusMicRadarGrad)"
          />
          <path
            d="M 120 120 L 120 226 A 106 106 0 0 1 28 173 Z"
            fill="url(#focusMicRadarGrad)"
          />
        </g>

        {/* Anneau orbital extérieur */}
        <g className={styles.outerOrbit}>
          <circle
            cx="120"
            cy="120"
            r="108"
            fill="none"
            stroke="var(--reactor-accent)"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeDasharray="64 34 18 42 82 38"
            strokeOpacity="0.72"
          />
          <circle
            cx="120"
            cy="120"
            r="114"
            fill="none"
            stroke="var(--reactor-accent)"
            strokeWidth="1"
            strokeDasharray="16 14 4 14"
            strokeOpacity="0.42"
          />
        </g>

        {/* Réticule intermédiaire contre-rotatif */}
        <g className={styles.innerOrbit}>
          <circle
            cx="120"
            cy="120"
            r="92"
            fill="none"
            stroke="var(--reactor-accent)"
            strokeWidth="1.6"
            strokeDasharray="24 16 6 16 40 20"
            strokeOpacity="0.54"
          />
          <circle
            cx="120"
            cy="120"
            r="82"
            fill="none"
            stroke="var(--reactor-accent)"
            strokeWidth="1.1"
            strokeDasharray="2 7"
            strokeOpacity="0.45"
          />
        </g>

        {/* Cadre central verre optique */}
        <circle
          cx="120"
          cy="120"
          r="66"
          fill="var(--reactor-disc-bg)"
          stroke="var(--reactor-disc-border)"
          strokeWidth="1.5"
        />

        {/* Barres d'égaliseur réactives au volume micro */}
        <g className={styles.eqGroup}>
          {[...EQ_BARS_LEFT, ...EQ_BARS_RIGHT].map((bar) => {
            const dynamicH =
              phase === "recording"
                ? bar.baseH + clamped * bar.gain
                : phase === "responding"
                  ? bar.baseH + 8
                  : bar.baseH;
            const y = 120 - dynamicH / 2;
            return (
              <rect
                key={bar.x}
                className={styles.eqBar}
                x={bar.x - 1.8}
                y={y}
                width="3.6"
                height={dynamicH}
                rx="1.8"
                fill="var(--reactor-accent)"
                style={{ animationDelay: bar.delay }}
              />
            );
          })}
        </g>

        {/* Micro studio SVG dessiné sur mesure */}
        {phase === "transcribing" ? (
          <g className={styles.transcribeSpinner}>
            <circle
              cx="120"
              cy="120"
              r="24"
              fill="none"
              stroke="var(--reactor-accent)"
              strokeWidth="3.2"
              strokeLinecap="round"
              strokeDasharray="48 96"
            />
            <circle
              cx="120"
              cy="120"
              r="14"
              fill="none"
              stroke="var(--reactor-accent)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray="22 66"
              strokeOpacity="0.65"
            />
          </g>
        ) : (
          <g className={styles.micGlyph}>
            {/* Capsule principale */}
            <rect
              x="105"
              y="84"
              width="30"
              height="48"
              rx="15"
              fill="url(#focusMicCapsuleGrad)"
              stroke="var(--reactor-mic-stroke)"
              strokeWidth="2.2"
            />
            {/* Fentes acoustiques de la grille */}
            <line
              x1="112"
              y1="97"
              x2="128"
              y2="97"
              stroke="var(--reactor-grille)"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <line
              x1="110"
              y1="104"
              x2="130"
              y2="104"
              stroke="var(--reactor-grille)"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <line
              x1="112"
              y1="111"
              x2="128"
              y2="111"
              stroke="var(--reactor-grille)"
              strokeWidth="2"
              strokeLinecap="round"
            />
            {/* Voyant actif au cœur de la capsule */}
            <circle
              className={styles.micLed}
              cx="120"
              cy="122"
              r="3.2"
              fill="var(--reactor-accent)"
            />
            {/* Berceau / suspension en U */}
            <path
              d="M 96 116 A 24 24 0 0 0 144 116"
              fill="none"
              stroke="var(--reactor-mic-stroke)"
              strokeWidth="2.6"
              strokeLinecap="round"
            />
            {/* Pied et socle */}
            <line
              x1="120"
              y1="140"
              x2="120"
              y2="154"
              stroke="var(--reactor-mic-stroke)"
              strokeWidth="2.6"
              strokeLinecap="round"
            />
            <line
              x1="106"
              y1="154"
              x2="134"
              y2="154"
              stroke="var(--reactor-mic-stroke)"
              strokeWidth="2.8"
              strokeLinecap="round"
            />
          </g>
        )}
      </svg>
    </button>
  );
}
