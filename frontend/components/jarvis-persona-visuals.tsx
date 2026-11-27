"use client";

import type { JarvisVisualVariant } from "@/lib/jarvis-stream";
import styles from "./voice-fullscreen-modal.module.css";

export interface JarvisPersonaVisualProps {
  variant: Exclude<JarvisVisualVariant, "jarvis_classic">;
}

function renderOuterRings(variant: Exclude<JarvisVisualVariant, "jarvis_classic">) {
  switch (variant) {
    case "british_butler":
      return (
        <>
          {/* Horlogerie de Westminster : couronne d'heures + rouages d'or */}
          <g className={styles.outerArcsGroup}>
            <circle cx="200" cy="200" r="192" fill="none" stroke="var(--hud-ring)" strokeWidth="2.8" strokeDasharray="4 28" strokeOpacity="0.9" />
            <circle cx="200" cy="200" r="182" fill="none" stroke="var(--hud-accent)" strokeWidth="1.4" strokeOpacity="0.48" />
            <circle cx="200" cy="200" r="171" fill="none" stroke="var(--hud-ring)" strokeWidth="6.5" strokeDasharray="9 11" strokeOpacity="0.48" />
          </g>
          <g className={styles.ticksGroup}>
            <circle cx="200" cy="200" r="158" fill="none" stroke="var(--hud-accent)" strokeWidth="2.4" strokeDasharray="24 14 4 14" strokeOpacity="0.58" />
          </g>
        </>
      );

    case "wall_street_quant":
      return (
        <>
          {/* Prisme octogonal algorithmique & couronne de ticks financiers */}
          <g className={styles.outerArcsGroup}>
            <circle cx="200" cy="200" r="192" fill="none" stroke="var(--hud-ring)" strokeWidth="2.6" strokeDasharray="52 16 12 16" strokeOpacity="0.82" />
            <polygon
              points="200,14 331,69 386,200 331,331 200,386 69,331 14,200 69,69"
              fill="none"
              stroke="var(--hud-accent)"
              strokeWidth="1.6"
              strokeOpacity="0.46"
            />
          </g>
          <g className={styles.ticksGroup}>
            <circle cx="200" cy="200" r="168" fill="none" stroke="var(--hud-accent)" strokeWidth="4.5" strokeDasharray="3 9" strokeOpacity="0.62" />
          </g>
        </>
      );

    case "sherlock":
      return (
        <>
          {/* Boussole victorienne & constellation d'indices périphériques */}
          <g className={styles.outerArcsGroup}>
            <circle cx="200" cy="200" r="191" fill="none" stroke="var(--hud-ring)" strokeWidth="3.2" strokeDasharray="84 22 10 22" strokeOpacity="0.8" />
            <circle cx="200" cy="200" r="177" fill="none" stroke="var(--hud-accent)" strokeWidth="1.4" strokeDasharray="2 9" strokeOpacity="0.62" />
          </g>
          <g className={styles.ticksGroup}>
            <polygon
              points="200,24 352,112 352,288 200,376 48,288 48,112"
              fill="none"
              stroke="var(--hud-accent)"
              strokeWidth="1.3"
              strokeDasharray="6 6"
              strokeOpacity="0.5"
            />
            {[
              [200, 24],
              [352, 112],
              [352, 288],
              [200, 376],
              [48, 288],
              [48, 112],
            ].map(([cx, cy], idx) => (
              <circle key={idx} cx={cx} cy={cy} r="5.5" fill="var(--hud-accent)" />
            ))}
          </g>
        </>
      );

    case "robot_sarcastique":
      return (
        <>
          {/* Cadre monolithique angulaire style TARS */}
          <g className={styles.outerArcsGroup}>
            <rect x="24" y="24" width="352" height="352" rx="54" fill="none" stroke="var(--hud-ring)" strokeWidth="2.4" strokeDasharray="104 38" strokeOpacity="0.68" />
            <circle cx="200" cy="200" r="190" fill="none" stroke="var(--hud-accent)" strokeWidth="2.4" strokeDasharray="22 44" strokeOpacity="0.78" />
          </g>
          <g className={styles.ticksGroup}>
            <circle cx="200" cy="200" r="168" fill="none" stroke="var(--hud-ring)" strokeWidth="3" strokeDasharray="40 20 8 20" strokeOpacity="0.52" />
          </g>
        </>
      );

    case "philosophe_zen":
      return (
        <>
          {/* Couronne mandala lotus sacré */}
          <g className={styles.outerArcsGroup}>
            <circle cx="200" cy="200" r="190" fill="none" stroke="var(--hud-ring)" strokeWidth="1.6" strokeOpacity="0.52" />
            {[0, 30, 60, 90, 120, 150].map((deg) => (
              <ellipse
                key={deg}
                cx="200"
                cy="200"
                rx="186"
                ry="72"
                fill="none"
                stroke="var(--hud-accent)"
                strokeWidth="1.3"
                strokeOpacity="0.38"
                transform={`rotate(${deg} 200 200)`}
              />
            ))}
          </g>
          <g className={styles.ticksGroup}>
            <circle cx="200" cy="200" r="164" fill="none" stroke="var(--hud-accent)" strokeWidth="1.8" strokeDasharray="36 18" strokeOpacity="0.55" />
          </g>
        </>
      );

    case "coach_spartiate":
      return (
        <>
          {/* Bouclier hexagonal magma & couronne d'énergie */}
          <g className={styles.outerArcsGroup}>
            <circle cx="200" cy="200" r="192" fill="none" stroke="var(--hud-ring)" strokeWidth="5.5" strokeDasharray="14 14" strokeOpacity="0.82" />
          </g>
          <g className={styles.ticksGroup}>
            <polygon
              points="200,18 358,109 358,291 200,382 42,291 42,109"
              fill="none"
              stroke="var(--hud-accent)"
              strokeWidth="3"
              strokeOpacity="0.72"
            />
          </g>
        </>
      );

    case "savant_excentrique":
      return (
        <>
          {/* 3 orbites électroniques quantiques autour d'Einstein */}
          <g className={styles.atomOrbitA}>
            <ellipse cx="200" cy="200" rx="190" ry="68" fill="none" stroke="var(--hud-accent)" strokeWidth="2.2" strokeOpacity="0.72" />
            <circle cx="390" cy="200" r="7" fill="#4ade80" />
          </g>
          <g className={styles.atomOrbitB}>
            <ellipse cx="200" cy="200" rx="190" ry="68" fill="none" stroke="#4ade80" strokeWidth="2" strokeOpacity="0.68" transform="rotate(60 200 200)" />
            <circle cx="295" cy="364" r="7" fill="var(--hud-accent)" />
          </g>
          <g className={styles.atomOrbitC}>
            <ellipse cx="200" cy="200" rx="190" ry="68" fill="none" stroke="var(--hud-accent)" strokeWidth="2" strokeOpacity="0.68" transform="rotate(120 200 200)" />
            <circle cx="105" cy="364" r="7" fill="#ffffff" />
          </g>
        </>
      );

    case "commandant_stellaire":
      return (
        <>
          {/* Astrolabe spatial & réticule de passerelle */}
          <g className={styles.outerArcsGroup}>
            <circle cx="200" cy="200" r="192" fill="none" stroke="var(--hud-accent)" strokeWidth="2.8" strokeDasharray="120 28 20 28" />
            <line x1="200" y1="4" x2="200" y2="34" stroke="var(--hud-accent)" strokeWidth="2.6" />
            <line x1="200" y1="366" x2="200" y2="396" stroke="var(--hud-accent)" strokeWidth="2.6" />
            <line x1="4" y1="200" x2="34" y2="200" stroke="var(--hud-accent)" strokeWidth="2.6" />
            <line x1="366" y1="200" x2="396" y2="200" stroke="var(--hud-accent)" strokeWidth="2.6" />
          </g>
          <g className={styles.ticksGroup}>
            <circle cx="200" cy="200" r="172" fill="none" stroke="var(--hud-ring)" strokeWidth="2" strokeDasharray="18 10" strokeOpacity="0.62" />
          </g>
        </>
      );

    case "pirate_corsaire":
      return (
        <>
          {/* Roue de gouvernail corsaire périphérique & anneau bioluminescent */}
          <g className={styles.ticksGroup}>
            <circle cx="200" cy="200" r="192" fill="none" stroke="var(--hud-ring)" strokeWidth="2.2" strokeDasharray="24 12 4 12" strokeOpacity="0.72" />
          </g>
          <g className={styles.helmWheelGroup}>
            <circle cx="200" cy="200" r="172" fill="none" stroke="var(--hud-accent)" strokeWidth="5.5" strokeOpacity="0.78" />
            {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
              <g key={deg} transform={`rotate(${deg} 200 200)`}>
                <line x1="200" y1="28" x2="200" y2="8" stroke="var(--hud-accent)" strokeWidth="5" strokeLinecap="round" />
                <circle cx="200" cy="7" r="5.5" fill="var(--hud-accent)" />
              </g>
            ))}
          </g>
        </>
      );

    case "barman_minuit":
      return (
        <>
          {/* Sillons de vinyle 33 tours néon autour du crooner jazz */}
          <g className={styles.vinylSpinGroup}>
            <circle cx="200" cy="200" r="192" fill="none" stroke="var(--hud-accent)" strokeWidth="2.6" strokeOpacity="0.78" />
            {[182, 172, 162].map((r, idx) => (
              <circle
                key={r}
                cx="200"
                cy="200"
                r={r}
                fill="none"
                stroke={idx % 2 === 0 ? "var(--hud-accent)" : "var(--hud-ring)"}
                strokeWidth="1.5"
                strokeDasharray="96 32 42 24"
                strokeOpacity="0.58"
              />
            ))}
          </g>
        </>
      );
  }
}

export function JarvisPersonaVisual({ variant }: JarvisPersonaVisualProps) {
  return (
    <>
      {renderOuterRings(variant)}

      {/* Portrait holographique translucide dédié en lévitation / rebond vocal */}
      <g className={styles.headGroup}>
        <image
          className={styles.holoFaceImage}
          href={`/jarvis-faces/${variant}.webp`}
          x="22"
          y="22"
          width="356"
          height="356"
          preserveAspectRatio="xMidYMid meet"
        />
        {/* Onde lumineuse buccale/vocale réactive à la parole */}
        <ellipse
          className={styles.mouthSlit}
          cx="200"
          cy="248"
          rx="28"
          ry="10"
          fill="url(#jarvisSpeakGlow)"
        />
      </g>

      {/* Anneau réticule interne subtil devant le buste */}
      <g className={styles.innerReticleGroup}>
        <circle
          cx="200"
          cy="200"
          r="146"
          fill="none"
          stroke="var(--hud-accent)"
          strokeWidth="1.3"
          strokeDasharray="38 32 10 32"
          strokeOpacity="0.45"
        />
      </g>
    </>
  );
}
