"use client";

import { ArrowRight, Box, RefreshCw, Sparkles, SunMedium } from "lucide-react";
import { useMemo, useRef, useState, type PointerEvent } from "react";
import {
  clamp,
  computeColorHarmony,
  contrastInkForHex,
  hexToHsl,
  hslToHex,
  rgbHueToRybHue,
  rybHueToRgbHue,
  wrapHue,
  type ColorWheelMode,
  type HarmonyId,
} from "@/lib/miniature-paint-color";
import styles from "./miniature-paint-modal.module.css";

export interface MiniaturePaintWheelTabProps {
  activeHex: string;
  onChangeHex: (hex: string) => void;
  onSendToVolumes: (hex: string) => void;
  onSendToHueShift: (hex: string) => void;
  onSendToMixer: (hex: string) => void;
}

const HARMONIES: ReadonlyArray<{ id: HarmonyId; label: string }> = [
  { id: "complementary", label: "Complémentaire" },
  { id: "split_complementary", label: "Complém. divisée" },
  { id: "triadic", label: "Triadique" },
  { id: "analogous", label: "Analogue" },
  { id: "tetradic", label: "Tétradique" },
  { id: "monochrome", label: "Monochrome" },
];

const WHEEL_SEGMENTS = 48;
const CX = 210;
const CY = 210;
const R_OUTER = 192;
const R_INNER = 112;
const R_MARKER = 152;

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number): [number, number] {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function buildRingSlicePath(startDeg: number, endDeg: number): string {
  const [x1, y1] = polarToCartesian(CX, CY, R_OUTER, startDeg);
  const [x2, y2] = polarToCartesian(CX, CY, R_OUTER, endDeg);
  const [x3, y3] = polarToCartesian(CX, CY, R_INNER, endDeg);
  const [x4, y4] = polarToCartesian(CX, CY, R_INNER, startDeg);
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${R_OUTER} ${R_OUTER} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)} L ${x3.toFixed(2)} ${y3.toFixed(2)} A ${R_INNER} ${R_INNER} 0 0 0 ${x4.toFixed(2)} ${y4.toFixed(2)} Z`;
}

export function MiniaturePaintWheelTab({
  activeHex,
  onChangeHex,
  onSendToVolumes,
  onSendToHueShift,
  onSendToMixer,
}: MiniaturePaintWheelTabProps) {
  const [wheelMode, setWheelMode] = useState<ColorWheelMode>("ryb");
  const [harmonyId, setHarmonyId] = useState<HarmonyId>("split_complementary");
  const [roleShift, setRoleShift] = useState<number>(0);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const draggingRef = useRef(false);

  const hsl = useMemo(() => hexToHsl(activeHex), [activeHex]);
  const harmony = useMemo(
    () => computeColorHarmony(activeHex, harmonyId, wheelMode),
    [activeHex, harmonyId, wheelMode],
  );

  const wheelSlices = useMemo(() => {
    const step = 360 / WHEEL_SEGMENTS;
    return Array.from({ length: WHEEL_SEGMENTS }, (_, i) => {
      const startDeg = i * step;
      const midDeg = startDeg + step / 2;
      const rgbH = wheelMode === "ryb" ? rybHueToRgbHue(midDeg) : midDeg;
      return {
        idx: i,
        path: buildRingSlicePath(startDeg - 0.3, startDeg + step + 0.3),
        fill: hslToHex({ h: rgbH, s: Math.max(hsl.s, 58), l: clamp(hsl.l, 32, 64) }),
      };
    });
  }, [wheelMode, hsl.s, hsl.l]);

  const baseWheelDeg = wheelMode === "ryb" ? rgbHueToRybHue(hsl.h) : hsl.h;

  const updateHueFromPointer = (e: PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 420 - CX;
    const y = ((e.clientY - rect.top) / rect.height) * 420 - CY;
    const angle = wrapHue((Math.atan2(y, x) * 180) / Math.PI + 90);
    const rgbH = wheelMode === "ryb" ? rybHueToRgbHue(angle) : angle;
    onChangeHex(hslToHex({ h: rgbH, s: Math.max(hsl.s, 20), l: clamp(hsl.l, 18, 82) }));
  };

  const schemeColors = useMemo(() => {
    const arr = [
      harmony.scheme603010.primary60,
      harmony.scheme603010.secondary30,
      harmony.scheme603010.accent10,
    ];
    return {
      armor60: arr[roleShift % 3],
      cloak30: arr[(roleShift + 1) % 3],
      accent10: arr[(roleShift + 2) % 3],
    };
  }, [harmony.scheme603010, roleShift]);

  const markerPoints = harmony.swatches.map((sw) => {
    const [x, y] = polarToCartesian(CX, CY, R_MARKER, sw.hueDeg);
    return { ...sw, x, y };
  });

  return (
    <div className={styles.splitGrid}>
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>Roue chromatique interactive</h3>
          <div className={styles.segmented} role="group" aria-label="Modèle de roue">
            <button
              type="button"
              className={styles.segBtn}
              data-active={wheelMode === "ryb"}
              onClick={() => setWheelMode("ryb")}
            >
              RYB · Peinture
            </button>
            <button
              type="button"
              className={styles.segBtn}
              data-active={wheelMode === "rgb"}
              onClick={() => setWheelMode("rgb")}
            >
              RVB · Écran
            </button>
          </div>
        </div>
        <p className={styles.cardHint}>
          Cliquez ou glissez sur l&apos;anneau pour choisir votre teinte. La roue{" "}
          <strong>RYB</strong> place le Rouge face au Vert et le Bleu face à l&apos;Orange,
          comme sur votre palette humide.
        </p>

        <div className={styles.wheelStage}>
          <svg
            ref={svgRef}
            viewBox="0 0 420 420"
            className={styles.wheelSvg}
            role="img"
            aria-label="Roue chromatique interactive"
            onPointerDown={(e) => {
              draggingRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              updateHueFromPointer(e);
            }}
            onPointerMove={(e) => {
              if (draggingRef.current) updateHueFromPointer(e);
            }}
            onPointerUp={() => {
              draggingRef.current = false;
            }}
          >
            {wheelSlices.map((s) => (
              <path key={s.idx} d={s.path} fill={s.fill} />
            ))}
            <circle cx={CX} cy={CY} r={R_INNER - 8} fill={activeHex} stroke="rgba(255,255,255,0.48)" strokeWidth="3" />
            <text
              x={CX}
              y={CY - 6}
              textAnchor="middle"
              fill={contrastInkForHex(activeHex)}
              fontSize="20"
              fontWeight="700"
              fontFamily="var(--font-mono)"
            >
              {activeHex}
            </text>
            <text
              x={CX}
              y={CY + 20}
              textAnchor="middle"
              fill={contrastInkForHex(activeHex)}
              fontSize="14"
              opacity="0.86"
            >
              {wheelMode === "ryb" ? "RYB" : "RVB"} {Math.round(baseWheelDeg)}°
            </text>

            {markerPoints.length > 1 && (
              <polygon
                points={markerPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")}
                fill="none"
                stroke="rgba(255,255,255,0.88)"
                strokeWidth="2"
                strokeDasharray="4 3"
              />
            )}

            {markerPoints.map((pt, idx) => (
              <g key={`${pt.role}-${idx}`}>
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={idx === 0 ? 15 : 11.5}
                  fill={pt.hex}
                  stroke="#ffffff"
                  strokeWidth={idx === 0 ? 3.5 : 2.5}
                />
              </g>
            ))}
          </svg>

          <div style={{ width: "100%", display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <label className={styles.sliderRow}>
              <span className={styles.sliderLabelRow}>
                <span>Saturation</span>
                <span className={styles.monoValue}>{Math.round(hsl.s)} %</span>
              </span>
              <input
                type="range"
                min={5}
                max={96}
                value={Math.round(hsl.s)}
                className={styles.rangeInput}
                onChange={(e) =>
                  onChangeHex(hslToHex({ h: hsl.h, s: Number(e.target.value), l: hsl.l }))
                }
              />
            </label>
            <label className={styles.sliderRow}>
              <span className={styles.sliderLabelRow}>
                <span>Luminosité</span>
                <span className={styles.monoValue}>{Math.round(hsl.l)} %</span>
              </span>
              <input
                type="range"
                min={14}
                max={86}
                value={Math.round(hsl.l)}
                className={styles.rangeInput}
                onChange={(e) =>
                  onChangeHex(hslToHex({ h: hsl.h, s: hsl.s, l: Number(e.target.value) }))
                }
              />
            </label>
          </div>
        </div>
      </section>

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>Harmonies & Schéma 60 / 30 / 10</h3>
        </div>

        <div className={styles.pillRow} role="group" aria-label="Type d'harmonie">
          {HARMONIES.map((h) => (
            <button
              key={h.id}
              type="button"
              className={styles.pillBtn}
              data-active={harmonyId === h.id}
              onClick={() => setHarmonyId(h.id)}
            >
              {h.label}
            </button>
          ))}
        </div>

        <div className={styles.swatchGrid}>
          {harmony.swatches.map((sw) => {
            const ink = contrastInkForHex(sw.hex);
            return (
              <button
                key={sw.role}
                type="button"
                className={styles.swatchCard}
                onClick={() => onChangeHex(sw.hex)}
                title={`Définir ${sw.hex} comme couleur active`}
              >
                <div className={styles.swatchColorBar} style={{ background: sw.hex, color: ink }}>
                  <span className={styles.swatchGloss} />
                  <span style={{ fontSize: "0.72rem", fontWeight: 700, position: "relative" }}>
                    {sw.percentage} %
                  </span>
                </div>
                <div className={styles.swatchMeta}>
                  <span className={styles.swatchRole}>{sw.role}</span>
                  <span className={styles.swatchHex}>{sw.hex}</span>
                </div>
              </button>
            );
          })}
        </div>

        <div className={styles.schemePreviewBox}>
          <svg
            viewBox="0 0 140 175"
            width="136"
            height="170"
            role="img"
            aria-label="Aperçu du schéma 60/30/10 sur figurine"
          >
            <ellipse cx="70" cy="158" rx="46" ry="11" fill="#2c2926" stroke="#47423c" strokeWidth="2" />
            <path
              d="M42 54 L22 146 Q70 156 118 146 L98 54 Z"
              fill={schemeColors.cloak30}
              stroke="rgba(0,0,0,0.3)"
              strokeWidth="1.5"
            />
            <rect x="50" y="102" width="16" height="50" rx="6" fill={schemeColors.armor60} stroke="rgba(0,0,0,0.28)" strokeWidth="1.5" />
            <rect x="74" y="102" width="16" height="50" rx="6" fill={schemeColors.armor60} stroke="rgba(0,0,0,0.28)" strokeWidth="1.5" />
            <path
              d="M46 54 L94 54 L88 106 L52 106 Z"
              fill={schemeColors.armor60}
              stroke="rgba(0,0,0,0.28)"
              strokeWidth="1.5"
            />
            <circle cx="38" cy="64" r="16" fill={schemeColors.armor60} stroke="rgba(0,0,0,0.3)" strokeWidth="1.5" />
            <circle cx="102" cy="64" r="16" fill={schemeColors.armor60} stroke="rgba(0,0,0,0.3)" strokeWidth="1.5" />
            <circle cx="70" cy="36" r="17" fill={schemeColors.armor60} stroke="rgba(0,0,0,0.3)" strokeWidth="1.5" />
            <path d="M70 8 Q88 14 82 26 L62 24 Q60 12 70 8 Z" fill={schemeColors.accent10} />
            <rect x="59" y="34" width="22" height="5" rx="2.5" fill={schemeColors.accent10} />
            <polygon points="70,66 78,76 70,86 62,76" fill={schemeColors.accent10} stroke="rgba(255,255,255,0.5)" strokeWidth="1" />
            <path
              d="M16 74 L44 74 L42 108 L30 124 L18 108 Z"
              fill={schemeColors.cloak30}
              stroke={schemeColors.accent10}
              strokeWidth="3"
            />
          </svg>

          <div style={{ display: "flex", flexDirection: "column", gap: 10, width: "100%" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <strong style={{ fontSize: "0.84rem" }}>Répartition 60 / 30 / 10</strong>
              <button
                type="button"
                className={styles.actionBtn}
                onClick={() => setRoleShift((r) => (r + 1) % 3)}
                style={{ padding: "4px 9px", fontSize: "0.74rem" }}
              >
                <RefreshCw size={13} />
                Permuter
              </button>
            </div>
            <div className={styles.schemeBar}>
              <div style={{ width: "60%", background: schemeColors.armor60 }} title="60 % Armure" />
              <div style={{ width: "30%", background: schemeColors.cloak30 }} title="30 % Cape & Bouclier" />
              <div style={{ width: "10%", background: schemeColors.accent10 }} title="10 % Gemme & Cimier" />
            </div>
            <div style={{ fontSize: "0.76rem", color: "var(--ink-secondary)", lineHeight: 1.45 }}>
              <div><strong>60 %</strong> Armure / Volume principal ({schemeColors.armor60})</div>
              <div><strong>30 %</strong> Cape, tissu & bouclier ({schemeColors.cloak30})</div>
              <div><strong>10 %</strong> Gemmes, visière & accents ({schemeColors.accent10})</div>
            </div>
          </div>
        </div>

        <div className={styles.tipBanner}>
          <Sparkles size={16} style={{ flexShrink: 0, marginTop: 2, color: "var(--accent-primary)" }} />
          <span>{harmony.tip}</span>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <button type="button" className={`${styles.actionBtn} ${styles.actionBtnPrimary}`} onClick={() => onSendToVolumes(activeHex)}>
            <Box size={14} />
            Voir les ombres en 3D
          </button>
          <button type="button" className={styles.actionBtn} onClick={() => onSendToHueShift(activeHex)}>
            <SunMedium size={14} />
            Décaler la teinte
          </button>
          <button type="button" className={styles.actionBtn} onClick={() => onSendToMixer(activeHex)}>
            Trouver le mélange
            <ArrowRight size={14} />
          </button>
        </div>
      </section>
    </div>
  );
}
