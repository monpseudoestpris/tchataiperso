"use client";

import type { CSSProperties } from "react";
import type { JarvisPhase, JarvisVisualVariant } from "@/lib/jarvis-stream";
import { JarvisPersonaVisual } from "./jarvis-persona-visuals";
import styles from "./voice-fullscreen-modal.module.css";

export interface JarvisHudCoreProps {
  phase: JarvisPhase;
  muted: boolean;
  userSpeaking: boolean;
  audioLevel: number;
  visualVariant?: JarvisVisualVariant;
  accentColor?: string;
  ringColor?: string;
  statusNote: string;
  titleHint: string;
  onClick: () => void;
}

export function JarvisHudCore({
  phase,
  muted,
  userSpeaking,
  audioLevel,
  visualVariant = "british_butler",
  accentColor = "#f5d076",
  ringColor = "#eab308",
  statusNote,
  titleHint,
  onClick,
}: JarvisHudCoreProps) {
  const clampedLevel = Math.max(0, Math.min(1, audioLevel));
  const coreState =
    muted && phase === "idle"
      ? "muted"
      : userSpeaking && phase === "listening"
        ? "voice_active"
        : phase;

  return (
    <div
      className={styles.reactorWrap}
      data-core-phase={coreState}
      data-visual-variant={visualVariant}
      style={
        {
          "--audio-level": clampedLevel,
          "--persona-accent": accentColor,
          "--persona-ring": ringColor,
        } as CSSProperties
      }
    >
      <div className={styles.ambientGlow} aria-hidden="true" />
      <span className={styles.sonarWaveA} aria-hidden="true" />
      <span className={styles.sonarWaveB} aria-hidden="true" />

      <svg
        className={styles.hudSvg}
        viewBox="0 0 400 400"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <filter id="jarvisHoloTransparency" colorInterpolationFilters="sRGB">
            <feColorMatrix
              type="matrix"
              values="
                1.05 0    0    0 0
                0    1.08 0    0 0
                0    0    1.12 0 0
                0.32 0.95 1.22 -0.07 0"
            />
          </filter>

          <radialGradient id="jarvisEdgeMaskGrad" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.92" />
            <stop offset="68%" stopColor="#ffffff" stopOpacity="0.86" />
            <stop offset="90%" stopColor="#ffffff" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </radialGradient>

          <mask id="jarvisCircularFade">
            <circle cx="200" cy="200" r="196" fill="url(#jarvisEdgeMaskGrad)" />
          </mask>

          <linearGradient id="jarvisRadarSweep" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={accentColor} stopOpacity="0.34" />
            <stop offset="45%" stopColor={ringColor} stopOpacity="0.09" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0" />
          </linearGradient>

          <radialGradient id="jarvisSpeakGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
            <stop offset="42%" stopColor={accentColor} stopOpacity="0.72" />
            <stop offset="100%" stopColor={accentColor} stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Balayage radar de fond commun à toutes les personnalités */}
        <g className={styles.radarSweepGroup}>
          <path
            d="M 200 200 L 200 18 A 182 182 0 0 1 356 108 Z"
            fill="url(#jarvisRadarSweep)"
          />
          <path
            d="M 200 200 L 200 382 A 182 182 0 0 1 44 292 Z"
            fill="url(#jarvisRadarSweep)"
          />
        </g>

        {visualVariant === "jarvis_classic" ? (
          <>
            <g className={styles.outerArcsGroup}>
              <circle
                cx="200"
                cy="200"
                r="188"
                fill="none"
                stroke="var(--hud-ring, #19e3ff)"
                strokeWidth="4.2"
                strokeDasharray="112 64 38 82 142 74"
                strokeOpacity="0.78"
              />
              <circle
                cx="200"
                cy="200"
                r="195"
                fill="none"
                stroke="var(--hud-ring, #19e3ff)"
                strokeWidth="1.2"
                strokeDasharray="28 18 8 18"
                strokeOpacity="0.48"
              />
            </g>

            <g className={styles.ticksGroup}>
              <circle
                cx="200"
                cy="200"
                r="174"
                fill="none"
                stroke="var(--hud-ring, #19e3ff)"
                strokeWidth="2.4"
                strokeDasharray="22 14 6 14 54 22"
                strokeOpacity="0.62"
              />
              <circle
                cx="200"
                cy="200"
                r="163"
                fill="none"
                stroke="var(--hud-ring, #19e3ff)"
                strokeWidth="1.4"
                strokeDasharray="2 8"
                strokeOpacity="0.52"
              />
            </g>

            <g className={styles.headGroup} mask="url(#jarvisCircularFade)">
              <image
                className={styles.holoImage}
                href="/jarvis-hud-core.webp"
                x="6"
                y="6"
                width="388"
                height="388"
                filter="url(#jarvisHoloTransparency)"
                preserveAspectRatio="xMidYMid slice"
              />
              <g className={styles.eyesGlow}>
                <ellipse cx="180" cy="203" rx="13" ry="6" fill="url(#jarvisSpeakGlow)" />
                <ellipse cx="218" cy="203" rx="13" ry="6" fill="url(#jarvisSpeakGlow)" />
              </g>
              <ellipse
                className={styles.mouthSlit}
                cx="198.5"
                cy="240.8"
                rx="22"
                ry="9"
                fill="url(#jarvisSpeakGlow)"
              />
            </g>

            <g className={styles.innerReticleGroup}>
              <circle
                cx="200"
                cy="200"
                r="108"
                fill="none"
                stroke="var(--hud-ring, #19e3ff)"
                strokeWidth="1.6"
                strokeDasharray="44 26 12 26"
                strokeOpacity="0.55"
              />
            </g>
          </>
        ) : (
          <JarvisPersonaVisual variant={visualVariant} />
        )}
      </svg>

      <button
        type="button"
        className={styles.coreHitButton}
        onClick={onClick}
        aria-label={statusNote}
        title={titleHint}
      />
    </div>
  );
}
