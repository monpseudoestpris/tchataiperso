"use client";

import { Box, Sparkles, SunMedium } from "lucide-react";
import { useMemo, useState } from "react";
import {
  HUE_SHIFT_AMBIANCES,
  type HueShiftAmbianceId,
} from "@/lib/miniature-paint-catalog";
import {
  computeHueShiftedRamp,
  contrastInkForHex,
  normalizeHex,
} from "@/lib/miniature-paint-color";
import styles from "./miniature-paint-modal.module.css";

export interface MiniaturePaintHueShiftTabProps {
  activeHex: string;
  ambianceId: HueShiftAmbianceId;
  onChangeAmbiance: (id: HueShiftAmbianceId) => void;
  onUseColor: (hex: string) => void;
  onPreviewIn3D: (ambianceId: HueShiftAmbianceId) => void;
}

export function MiniaturePaintHueShiftTab({
  activeHex,
  ambianceId,
  onChangeAmbiance,
  onUseColor,
  onPreviewIn3D,
}: MiniaturePaintHueShiftTabProps) {
  const currentAmbiance = useMemo(
    () => HUE_SHIFT_AMBIANCES.find((a) => a.id === ambianceId) ?? HUE_SHIFT_AMBIANCES[0],
    [ambianceId],
  );
  const [intensityPct, setIntensityPct] = useState<number>(68);

  const ramp = useMemo(
    () =>
      computeHueShiftedRamp(activeHex, ambianceId, {
        intensity: ambianceId === "neutral_studio" ? 0 : intensityPct / 100,
      }),
    [activeHex, ambianceId, intensityPct],
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* Choix d'ambiance lumineuse */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <h3 className={styles.cardTitle}>
              <SunMedium size={16} />
              Ambiance lumineuse (Hue Shifting)
            </h3>
            <div className={styles.colorPickerCard} style={{ padding: "4px 10px 4px 4px" }}>
              <label
                className={styles.colorPickerSwatch}
                style={{ width: 28, height: 28, background: activeHex }}
                title="Cliquer pour changer la couleur de base"
              >
                <input
                  type="color"
                  className={styles.colorPickerInput}
                  value={activeHex}
                  aria-label="Choisir la couleur de base"
                  onChange={(e) => onUseColor(normalizeHex(e.target.value))}
                />
              </label>
              <span style={{ fontSize: "0.74rem", fontWeight: 600 }}>Base</span>
              <span className={styles.activeHexText}>{activeHex}</span>
            </div>
          </div>
          <button
            type="button"
            className={`${styles.actionBtn} ${styles.actionBtnPrimary}`}
            onClick={() => onPreviewIn3D(ambianceId)}
          >
            <Box size={14} />
            Appliquer cette ambiance en 3D
          </button>
        </div>

        <div className={styles.pillRow} role="radiogroup" aria-label="Ambiance lumineuse">
          {HUE_SHIFT_AMBIANCES.map((amb) => (
            <button
              key={amb.id}
              type="button"
              role="radio"
              aria-checked={ambianceId === amb.id}
              className={styles.pillBtn}
              data-active={ambianceId === amb.id}
              onClick={() => onChangeAmbiance(amb.id)}
            >
              {amb.name}
            </button>
          ))}
        </div>

        <p className={styles.cardHint}>{currentAmbiance.description}</p>

        {ambianceId !== "neutral_studio" && (
          <label className={styles.sliderRow} style={{ maxWidth: 420 }}>
            <span className={styles.sliderLabelRow}>
              <span>Intensité du décalage de teinte</span>
              <span className={styles.monoValue}>{intensityPct} %</span>
            </span>
            <input
              type="range"
              min={15}
              max={100}
              value={intensityPct}
              className={styles.rangeInput}
              onChange={(e) => setIntensityPct(Number(e.target.value))}
            />
          </label>
        )}
      </section>

      {/* Rampe décalée (vivante) */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>
            Rampe avec Hue Shifting — {currentAmbiance.shortName}
          </h3>
          <span className={styles.ratioBadge}>
            Ombres → {currentAmbiance.shadowTintName} · Lumières → {currentAmbiance.highlightTintName}
          </span>
        </div>

        <div className={styles.rampStrip}>
          {ramp.steps.map((step) => {
            const ink = contrastInkForHex(step.shiftedHex);
            return (
              <button
                key={step.id}
                type="button"
                className={styles.rampCard}
                onClick={() => onUseColor(step.shiftedHex)}
                title={`Définir ${step.shiftedHex} comme couleur active`}
              >
                <div className={styles.rampBand} style={{ background: step.shiftedHex, color: ink }}>
                  <span className={styles.swatchGloss} />
                  <span
                    style={{
                      position: "absolute",
                      bottom: 6,
                      left: 8,
                      fontFamily: "var(--font-mono)",
                      fontSize: "0.72rem",
                      fontWeight: 700,
                    }}
                  >
                    {step.shiftedHex}
                  </span>
                </div>
                <div className={styles.rampFooter}>
                  <span className={styles.swatchRole}>{step.label}</span>
                  <span className={styles.swatchHex} style={{ fontFamily: "var(--font-sans)" }}>
                    {step.recipeHint}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Comparateur direct : Noir / Blanc pur */}
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
          <span className={styles.presetLabel}>
            Comparaison : sans Hue Shifting (Noir / Blanc pur — rendu plus terne / crayeux)
          </span>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 8 }}>
            {ramp.steps.map((step) => {
              const ink = contrastInkForHex(step.naiveHex);
              return (
                <div
                  key={`naive-${step.id}`}
                  style={{
                    height: 36,
                    borderRadius: 8,
                    background: step.naiveHex,
                    color: ink,
                    border: "1px solid var(--border-subtle)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontFamily: "var(--font-mono)",
                    fontSize: "0.7rem",
                    fontWeight: 600,
                  }}
                >
                  {step.naiveHex}
                </div>
              );
            })}
          </div>
        </div>

        <div className={styles.tipBanner}>
          <Sparkles size={16} style={{ flexShrink: 0, marginTop: 2, color: "var(--accent-primary)" }} />
          <span>
            <strong>Règle d&apos;or :</strong> Évitez d&apos;éclaircir un rouge ou une peau avec du
            blanc pur (qui donne du rose crayeux) : ajoutez plutôt de l&apos;<strong>Ivoire</strong>{" "}
            ou du <strong>Jaune pâle</strong>. De même, ombrez vos jaunes/verts avec du{" "}
            <strong>Violet</strong> ou du <strong>Bleu-vert</strong> plutôt que du noir pur.
          </span>
        </div>
      </section>
    </div>
  );
}
