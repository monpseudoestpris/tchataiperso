"use client";

import { AlertTriangle, ArrowLeftRight, CheckCircle2, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { MINIATURE_PAINTS } from "@/lib/miniature-paint-catalog";
import { contrastInkForHex, normalizeHex } from "@/lib/miniature-paint-color";
import { computePaintGradient } from "@/lib/miniature-paint-mixer";
import styles from "./miniature-paint-modal.module.css";

export interface MiniaturePaintGradientsTabProps {
  activeHex: string;
  onUseColor: (hex: string) => void;
}

const GRADIENT_PRESETS: ReadonlyArray<{
  label: string;
  a: string;
  b: string;
}> = [
  { label: "Rouge → Vert (Piège boueux !)", a: "#C8242C", b: "#1B6F42" },
  { label: "Violet → Jaune (Piège boueux !)", a: "#4C297B", b: "#F4C81E" },
  { label: "Bleu → Turquoise", a: "#1E3F98", b: "#147E84" },
  { label: "Cramoisi → Orange Feu", a: "#7A1626", b: "#F4C81E" },
  { label: "Bleu Nuit → Ivoire", a: "#1E3F98", b: "#E8DEC4" },
];

export function MiniaturePaintGradientsTab({
  activeHex,
  onUseColor,
}: MiniaturePaintGradientsTabProps) {
  const [colorA, setColorA] = useState<string>(activeHex);
  const [colorB, setColorB] = useState<string>("#F4C81E");
  const [hexDraftA, setHexDraftA] = useState<string>(activeHex);
  const [hexDraftB, setHexDraftB] = useState<string>("#F4C81E");
  const [stepsCount, setStepsCount] = useState<3 | 5 | 7>(5);
  const [pivotDirection, setPivotDirection] = useState<"auto" | "warm" | "cool">("auto");
  const [usePivot, setUsePivot] = useState<boolean>(true);
  const [pickingTarget, setPickingTarget] = useState<"A" | "B">("A");

  const applyColorA = (raw: string) => {
    const norm = normalizeHex(raw, colorA);
    setColorA(norm);
    setHexDraftA(norm);
  };

  const applyColorB = (raw: string) => {
    const norm = normalizeHex(raw, colorB);
    setColorB(norm);
    setHexDraftB(norm);
  };

  const result = useMemo(
    () => computePaintGradient(colorA, colorB, stepsCount, pivotDirection),
    [colorA, colorB, stepsCount, pivotDirection],
  );

  const displayedSteps =
    result.isMuddy && usePivot ? result.pivotSteps : result.directSteps;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* Sélection Couleur A -> Couleur B avec pickers visibles + saisie Hex + palette rapide */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>Dégradé Couleur A → Couleur B : que mettre au milieu ?</h3>
          <div className={styles.segmented} role="group" aria-label="Nombre d'étapes">
            {([3, 5, 7] as const).map((n) => (
              <button
                key={n}
                type="button"
                className={styles.segBtn}
                data-active={stepsCount === n}
                onClick={() => setStepsCount(n)}
              >
                {n} paliers
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          {/* Picker Couleur A */}
          <div
            className={styles.colorPickerCard}
            style={{
              borderColor: pickingTarget === "A" ? "var(--accent-primary)" : undefined,
            }}
            onClick={() => setPickingTarget("A")}
          >
            <label
              className={styles.colorPickerSwatch}
              style={{ background: colorA }}
              title="Cliquer pour choisir la couleur de départ A"
            >
              <input
                type="color"
                className={styles.colorPickerInput}
                value={colorA}
                aria-label="Couleur de départ A"
                onChange={(e) => applyColorA(e.target.value)}
              />
            </label>
            <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              <span style={{ fontSize: "0.72rem", fontWeight: 700, color: "var(--ink-secondary)" }}>
                Départ A (cliquez le carré)
              </span>
              <input
                type="text"
                value={hexDraftA}
                className={styles.hexTextInput}
                aria-label="Code hexadécimal Couleur A"
                onChange={(e) => {
                  const val = e.target.value;
                  setHexDraftA(val);
                  if (/^#?[0-9a-fA-F]{6}$/.test(val.trim())) {
                    setColorA(normalizeHex(val, colorA));
                  }
                }}
                onBlur={() => setHexDraftA(colorA)}
              />
            </div>
          </div>

          <button
            type="button"
            className={styles.actionBtn}
            onClick={() => {
              const prevA = colorA;
              applyColorA(colorB);
              applyColorB(prevA);
            }}
            title="Inverser A et B"
          >
            <ArrowLeftRight size={14} />
            Inverser
          </button>

          {/* Picker Couleur B */}
          <div
            className={styles.colorPickerCard}
            style={{
              borderColor: pickingTarget === "B" ? "var(--accent-primary)" : undefined,
            }}
            onClick={() => setPickingTarget("B")}
          >
            <label
              className={styles.colorPickerSwatch}
              style={{ background: colorB }}
              title="Cliquer pour choisir la couleur d'arrivée B"
            >
              <input
                type="color"
                className={styles.colorPickerInput}
                value={colorB}
                aria-label="Couleur d'arrivée B"
                onChange={(e) => applyColorB(e.target.value)}
              />
            </label>
            <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              <span style={{ fontSize: "0.72rem", fontWeight: 700, color: "var(--ink-secondary)" }}>
                Arrivée B (cliquez le carré)
              </span>
              <input
                type="text"
                value={hexDraftB}
                className={styles.hexTextInput}
                aria-label="Code hexadécimal Couleur B"
                onChange={(e) => {
                  const val = e.target.value;
                  setHexDraftB(val);
                  if (/^#?[0-9a-fA-F]{6}$/.test(val.trim())) {
                    setColorB(normalizeHex(val, colorB));
                  }
                }}
                onBlur={() => setHexDraftB(colorB)}
              />
            </div>
          </div>

          <button
            type="button"
            className={styles.actionBtn}
            onClick={() => (pickingTarget === "A" ? applyColorA(activeHex) : applyColorB(activeHex))}
            title={`Appliquer ${activeHex} sur la couleur ${pickingTarget}`}
          >
            Mettre {activeHex} en {pickingTarget}
          </button>
        </div>

        {/* Palette rapide 1-clic pour remplir A ou B */}
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
            <span className={styles.presetLabel}>
              Palette rapide → clique pour remplir {pickingTarget === "A" ? "Départ A" : "Arrivée B"}
            </span>
            <div className={styles.segmented}>
              <button
                type="button"
                className={styles.segBtn}
                data-active={pickingTarget === "A"}
                onClick={() => setPickingTarget("A")}
              >
                Cibler A
              </button>
              <button
                type="button"
                className={styles.segBtn}
                data-active={pickingTarget === "B"}
                onClick={() => setPickingTarget("B")}
              >
                Cibler B
              </button>
            </div>
          </div>
          <div className={styles.pillRow}>
            {MINIATURE_PAINTS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={styles.presetChip}
                onClick={() => (pickingTarget === "A" ? applyColorA(p.hex) : applyColorB(p.hex))}
                title={`${p.name} (${p.hex})`}
              >
                <span className={styles.presetDot} style={{ background: p.hex }} />
                <span>{p.shortName}</span>
              </button>
            ))}
          </div>
        </div>

        <div className={styles.pillRow}>
          {GRADIENT_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              className={styles.pillBtn}
              data-active={colorA === p.a && colorB === p.b}
              onClick={() => {
                applyColorA(p.a);
                applyColorB(p.b);
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
      </section>

      {/* Diagnostic Zone Boueuse + Contrôle Pivot */}
      {result.isMuddy ? (
        <div className={styles.warnBanner}>
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div style={{ display: "flex", flexDirection: "column", gap: 8, flex: 1 }}>
            <div>
              <strong>Zone boueuse détectée !</strong> {result.muddyReason}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <div className={styles.segmented}>
                <button
                  type="button"
                  className={styles.segBtn}
                  data-active={usePivot}
                  onClick={() => setUsePivot(true)}
                >
                  Passer par une couleur pivot (Recommandé)
                </button>
                <button
                  type="button"
                  className={styles.segBtn}
                  data-active={!usePivot}
                  onClick={() => setUsePivot(false)}
                >
                  Voir le mélange direct (terne)
                </button>
              </div>
              {usePivot && (
                <div className={styles.segmented}>
                  {(
                    [
                      { id: "auto", label: "Pivot Auto" },
                      { id: "warm", label: "Chemin chaud" },
                      { id: "cool", label: "Chemin froid" },
                    ] as const
                  ).map((dir) => (
                    <button
                      key={dir.id}
                      type="button"
                      className={styles.segBtn}
                      data-active={pivotDirection === dir.id}
                      onClick={() => setPivotDirection(dir.id)}
                    >
                      {dir.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className={styles.successBanner}>
          <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            <strong>Transition propre :</strong> pas de zone boueuse entre {colorA} et {colorB}. Vous
            pouvez mélanger A et B directement en suivant les ratios ci-dessous.
          </span>
        </div>
      )}

      {/* Bandeau dégradé continu + Paliers cliquables */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>
            {result.isMuddy && usePivot
              ? `Recette vibrante via ${result.pivotLabel} (${result.pivotHex})`
              : "Recette directe Kubelka-Munk (soustractive)"}
          </h3>
          {result.isMuddy && (
            <span className={styles.ratioBadge}>Pivot : {result.pivotHex}</span>
          )}
        </div>

        <div
          style={{
            height: 38,
            borderRadius: "var(--radius-md, 12px)",
            border: "1px solid var(--border-strong)",
            background: `linear-gradient(90deg, ${displayedSteps.map((s) => s.hex).join(", ")})`,
          }}
        />

        <div className={styles.rampStrip}>
          {displayedSteps.map((step) => {
            const ink = contrastInkForHex(step.hex);
            return (
              <button
                key={`${step.index}-${step.hex}`}
                type="button"
                className={styles.rampCard}
                onClick={() => onUseColor(step.hex)}
                title={`Charger ${step.hex} comme couleur active`}
              >
                <div className={styles.rampBand} style={{ background: step.hex, color: ink }}>
                  <span className={styles.swatchGloss} />
                  <span
                    style={{
                      position: "absolute",
                      bottom: 6,
                      left: 8,
                      fontSize: "0.7rem",
                      fontWeight: 700,
                      fontFamily: "var(--font-mono)",
                    }}
                  >
                    #{step.index + 1}
                  </span>
                </div>
                <div className={styles.rampFooter}>
                  <span className={styles.swatchRole}>{step.ratioLabel}</span>
                  <span className={styles.swatchHex}>{step.hex}</span>
                </div>
              </button>
            );
          })}
        </div>

        <div className={styles.tipBanner}>
          <Sparkles size={16} style={{ flexShrink: 0, marginTop: 2, color: "var(--accent-primary)" }} />
          <span>{result.glazeTip}</span>
        </div>
      </section>
    </div>
  );
}
