"use client";

import { useCallback, useRef, useState } from "react";
import { Palette, Plus, RotateCcw } from "lucide-react";
import {
  INTERIOR_NEUTRAL_SWATCHES,
  buildInteriorHarmonyPalette,
  hexToHsl,
  hslToHex,
  type InteriorHarmonyMode,
  type InteriorPaletteEntry,
} from "@/lib/interior-api";
import styles from "./interior-studio-modal.module.css";

interface InteriorColorWheelProps {
  palette: InteriorPaletteEntry[];
  onChange: (next: InteriorPaletteEntry[]) => void;
  onSavePaintToMaterials?: (hex: string, label: string) => void;
}

const HARMONY_OPTIONS: ReadonlyArray<{ id: InteriorHarmonyMode; label: string }> = [
  { id: "neutrals_accent", label: "Neutres + Accent" },
  { id: "black_white", label: "Noir & Blanc" },
  { id: "monochrome", label: "Monochrome" },
  { id: "analogous", label: "Analogue" },
  { id: "complementary", label: "Complémentaire" },
  { id: "triad", label: "Triade" },
  { id: "custom", label: "Libre" },
];

const ROLE_LABELS: Readonly<Record<InteriorPaletteEntry["role"], string>> = {
  dominant: "60 %",
  secondary: "30 %",
  accent: "10 %",
  neutral: "Neutre",
};

export function InteriorColorWheel({
  palette,
  onChange,
  onSavePaintToMaterials,
}: InteriorColorWheelProps) {
  const [harmony, setHarmony] = useState<InteriorHarmonyMode>("neutrals_accent");
  const [activeSlot, setActiveSlot] = useState<number>(2);
  const [hue, setHue] = useState<number>(135);
  const [sat, setSat] = useState<number>(38);
  const [light, setLight] = useState<number>(48);
  const wheelRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const currentHex = hslToHex(hue, sat, light);

  const applyColorToPalette = useCallback(
    (nextHex: string, nextHarmony: InteriorHarmonyMode, slotIndex: number, customLabel?: string) => {
      if (nextHarmony === "custom" && palette.length > 0) {
        const clampedIdx = Math.min(slotIndex, palette.length - 1);
        const updated = palette.map((entry, idx) =>
          idx === clampedIdx ? { ...entry, hex: nextHex, label: customLabel || entry.label || nextHex } : entry,
        );
        onChange(updated);
        return;
      }
      onChange(buildInteriorHarmonyPalette(nextHex, nextHarmony));
    },
    [onChange, palette],
  );

  const pickFromWheelPointer = useCallback(
    (clientX: number, clientY: number) => {
      const rect = wheelRef.current?.getBoundingClientRect();
      if (!rect) return;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = clientX - cx;
      const dy = clientY - cy;
      const radius = rect.width / 2;
      const dist = Math.min(radius, Math.hypot(dx, dy));
      const angleDeg = ((Math.atan2(dy, dx) * 180) / Math.PI + 90 + 360) % 360;
      const nextHue = Math.round(angleDeg);
      const nextSat = Math.round((dist / radius) * 100);
      setHue(nextHue);
      setSat(nextSat);
      const nextHex = hslToHex(nextHue, nextSat, light);
      const effectiveMode = harmony === "black_white" ? "neutrals_accent" : harmony;
      if (effectiveMode !== harmony) setHarmony(effectiveMode);
      applyColorToPalette(nextHex, effectiveMode, activeSlot);
    },
    [activeSlot, applyColorToPalette, harmony, light],
  );

  const handleHarmonySelect = (mode: InteriorHarmonyMode) => {
    setHarmony(mode);
    if (mode === "black_white") {
      setSat(0);
      setLight(18);
      onChange(buildInteriorHarmonyPalette("#141619", "black_white"));
      return;
    }
    if (mode === "custom") {
      if (palette.length === 0) {
        onChange(buildInteriorHarmonyPalette(currentHex, "neutrals_accent"));
      }
      return;
    }
    onChange(buildInteriorHarmonyPalette(currentHex, mode));
  };

  const handleNeutralClick = (hex: string, label: string) => {
    const parsed = hexToHsl(hex);
    setHue(parsed.h);
    setSat(parsed.s);
    setLight(parsed.l);
    if (palette.length === 0) {
      onChange([
        { role: "dominant", hex, label },
        { role: "secondary", hex: "#2A2E35", label: "Anthracite" },
        { role: "accent", hex: "#141619", label: "Noir mat" },
      ]);
      return;
    }
    const idx = Math.min(activeSlot, palette.length - 1);
    const updated = palette.map((entry, i) => (i === idx ? { ...entry, hex, label } : entry));
    onChange(updated);
  };

  const markerAngleRad = ((hue - 90) * Math.PI) / 180;
  const markerDistPct = (sat / 100) * 48;
  const markerLeft = 50 + Math.cos(markerAngleRad) * markerDistPct;
  const markerTop = 50 + Math.sin(markerAngleRad) * markerDistPct;

  return (
    <div className={styles.colorWheelBox}>
      <div className={styles.sectionHeaderRow}>
        <span className={styles.sectionLabel}>
          <Palette size={13} /> Roue & Thème Couleurs
        </span>
        {palette.length > 0 && (
          <button
            type="button"
            className={styles.iconTinyBtn}
            onClick={() => onChange([])}
            title="Réinitialiser la palette"
            aria-label="Réinitialiser la palette"
          >
            <RotateCcw size={12} />
          </button>
        )}
      </div>

      <div className={styles.harmonyRow}>
        {HARMONY_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            className={`${styles.chipBtn} ${harmony === opt.id ? styles.chipBtnActive : ""}`}
            onClick={() => handleHarmonySelect(opt.id)}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <div className={styles.wheelLayout}>
        <div
          ref={wheelRef}
          className={styles.wheelDisc}
          onPointerDown={(e) => {
            draggingRef.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            pickFromWheelPointer(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (!draggingRef.current) return;
            pickFromWheelPointer(e.clientX, e.clientY);
          }}
          onPointerUp={(e) => {
            draggingRef.current = false;
            try {
              e.currentTarget.releasePointerCapture(e.pointerId);
            } catch {
              // ignore
            }
          }}
          title="Cliquer ou glisser pour choisir une teinte"
        >
          <div className={styles.wheelWhiteCore} />
          <div
            className={styles.wheelThumb}
            style={{
              left: `${markerLeft}%`,
              top: `${markerTop}%`,
              backgroundColor: currentHex,
            }}
          />
        </div>

        <div className={styles.wheelSliders}>
          <label className={styles.sliderMiniLabel}>
            <span>Luminosité ({light}%)</span>
            <input
              type="range"
              min={6}
              max={96}
              value={light}
              onChange={(e) => {
                const nextL = Number(e.target.value);
                setLight(nextL);
                const nextHex = hslToHex(hue, sat, nextL);
                applyColorToPalette(nextHex, harmony, activeSlot);
              }}
            />
          </label>
          <div className={styles.currentHexRow}>
            <span className={styles.hexPreviewDot} style={{ backgroundColor: currentHex }} />
            <code className={styles.hexCodeText}>{currentHex}</code>
            {onSavePaintToMaterials && (
              <button
                type="button"
                className={styles.miniActionBtn}
                onClick={() => onSavePaintToMaterials(currentHex, `Peinture ${currentHex}`)}
                title="Enregistrer cette couleur dans la Matériauthèque"
              >
                <Plus size={11} /> Peinture
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Bande dédiée Noirs / Blancs / Gris / Neutres chauds */}
      <div className={styles.neutralsLabel}>Noirs, Blancs & Neutres (clique pour la case active)</div>
      <div className={styles.neutralsRow}>
        {INTERIOR_NEUTRAL_SWATCHES.map((sw) => (
          <button
            key={sw.hex}
            type="button"
            className={styles.neutralSwatch}
            style={{ backgroundColor: sw.hex }}
            title={`${sw.label} (${sw.hex})`}
            aria-label={`${sw.label} ${sw.hex}`}
            onClick={() => handleNeutralClick(sw.hex, sw.label)}
          />
        ))}
      </div>

      {/* Aperçu proportionnel 60 / 30 / 10 */}
      {palette.length > 0 && (
        <div className={styles.paletteSlots}>
          {palette.map((entry, idx) => (
            <button
              key={`${entry.role}-${idx}`}
              type="button"
              className={`${styles.paletteSlotBtn} ${activeSlot === idx ? styles.paletteSlotActive : ""}`}
              onClick={() => {
                setActiveSlot(idx);
                const parsed = hexToHsl(entry.hex);
                setHue(parsed.h);
                setSat(parsed.s);
                setLight(parsed.l);
              }}
              title={`${entry.label || entry.role} — ${entry.hex}`}
            >
              <span className={styles.paletteSlotSwatch} style={{ backgroundColor: entry.hex }} />
              <span className={styles.paletteSlotRole}>{ROLE_LABELS[entry.role]}</span>
              <span className={styles.paletteSlotHex}>{entry.hex}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
