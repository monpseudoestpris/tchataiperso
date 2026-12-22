"use client";

import { AlertTriangle, Check, Droplets, FlaskConical, Minus, Plus, RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";
import {
  MINIATURE_PAINTS,
  type CoverageLevel,
  type MiniaturePaint,
} from "@/lib/miniature-paint-catalog";
import { contrastInkForHex, normalizeHex } from "@/lib/miniature-paint-color";
import {
  evaluateMix,
  solvePaintMix,
  type MixIngredient,
  type MixRecipe,
} from "@/lib/miniature-paint-mixer";
import styles from "./miniature-paint-modal.module.css";

export interface MiniaturePaintMixerTabProps {
  activeHex: string;
  ownedPaintIds: readonly string[];
  onToggleOwned: (paintId: string) => void;
  onSetOwnedPreset: (paintIds: string[]) => void;
  onUseColor: (hex: string) => void;
}

const COVERAGE_LABELS: Record<CoverageLevel, string> = {
  opaque: "Opaque (couvrant)",
  "semi-opaque": "Semi-opaque",
  "semi-transparent": "Semi-transparent",
  transparent: "Transparent (faible couvrance)",
};

const PRIMARY_KIT_IDS = [
  "titanium_white",
  "abyss_black",
  "solar_yellow",
  "vermilion_red",
  "ultramarine_blue",
  "burnt_sienna",
];

function PrimerSimulationGrid({ recipe }: { recipe: MixRecipe }) {
  return (
    <div className={styles.primerGrid}>
      {recipe.primerPreviews.map((p) => (
        <div key={p.primerId} className={styles.primerCard}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.72rem", fontWeight: 600 }}>
            <span>{p.primerLabel}</span>
            <span style={{ color: "var(--ink-muted)" }}>0 → 3 couches</span>
          </div>
          <div className={styles.primerCoatsRow}>
            <div style={{ background: p.primerHex }} title="Sous-couche nue" />
            <div style={{ background: p.coat1Hex }} title="1 couche fine" />
            <div style={{ background: p.coat2Hex }} title="2 couches fines" />
            <div style={{ background: p.coat3Hex }} title="3 couches fines" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function MiniaturePaintMixerTab({
  activeHex,
  ownedPaintIds,
  onToggleOwned,
  onSetOwnedPreset,
  onUseColor,
}: MiniaturePaintMixerTabProps) {
  const [mode, setMode] = useState<"solver" | "sandbox">("solver");
  const [drops, setDrops] = useState<Record<string, number>>({
    ultramarine_blue: 1,
    solar_yellow: 1,
  });

  const ownedPaints = useMemo(() => {
    const set = new Set(ownedPaintIds);
    return MINIATURE_PAINTS.filter((p) => set.has(p.id));
  }, [ownedPaintIds]);

  const recipes = useMemo(
    () => solvePaintMix(activeHex, ownedPaints, 3),
    [activeHex, ownedPaints],
  );

  const sandboxIngredients = useMemo<MixIngredient[]>(() => {
    const list: MixIngredient[] = [];
    for (const paint of MINIATURE_PAINTS) {
      const count = drops[paint.id] ?? 0;
      if (count > 0) {
        list.push({ paint, parts: count });
      }
    }
    return list;
  }, [drops]);

  const sandboxRecipe = useMemo(
    () => (sandboxIngredients.length > 0 ? evaluateMix(sandboxIngredients) : null),
    [sandboxIngredients],
  );

  const adjustDrop = (paintId: string, delta: number) => {
    setDrops((prev) => {
      const nextVal = Math.max(0, Math.min(8, (prev[paintId] ?? 0) + delta));
      const copy = { ...prev };
      if (nextVal === 0) delete copy[paintId];
      else copy[paintId] = nextVal;
      return copy;
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* Bascule Solveur vs Bac à sable */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div className={styles.segmented} role="tablist" aria-label="Mode du mixeur">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "solver"}
            className={styles.segBtn}
            data-active={mode === "solver"}
            onClick={() => setMode("solver")}
          >
            Trouver la recette (Solveur)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "sandbox"}
            className={styles.segBtn}
            data-active={mode === "sandbox"}
            onClick={() => setMode("sandbox")}
          >
            Bac à sable à gouttes (Kubelka-Munk)
          </button>
        </div>

        <span className={styles.deltaBadge}>
          Modèle soustractif Kubelka-Munk (K/S) · Bleu + Jaune = Vert
        </span>
      </div>

      {/* MODE 1 : SOLVEUR INVERSE */}
      {mode === "solver" && (
        <div className={styles.splitGridWideLeft}>
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <h3 className={styles.cardTitle}>
                  <FlaskConical size={16} />
                  Couleur cible :
                </h3>
                <div className={styles.colorPickerCard} style={{ padding: "4px 10px 4px 4px" }}>
                  <label
                    className={styles.colorPickerSwatch}
                    style={{ width: 28, height: 28, background: activeHex }}
                    title="Cliquer pour changer la couleur cible à reproduire"
                  >
                    <input
                      type="color"
                      className={styles.colorPickerInput}
                      value={activeHex}
                      aria-label="Choisir la couleur cible"
                      onChange={(e) => onUseColor(normalizeHex(e.target.value))}
                    />
                  </label>
                  <span className={styles.activeHexText}>{activeHex}</span>
                </div>
              </div>
              <span className={styles.deltaBadge}>
                {ownedPaints.length} / {MINIATURE_PAINTS.length} pots actifs
              </span>
            </div>

            {ownedPaints.length < 2 ? (
              <div className={styles.warnBanner}>
                <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>
                  Cochez au moins <strong>2 peintures</strong> dans votre palette à droite pour
                  calculer des recettes de mélange.
                </span>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {recipes.map((rec, idx) => (
                  <div key={`${rec.ratioLabel}-${idx}`} className={styles.recipeCard}>
                    <div className={styles.recipeHeader}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span className={styles.ratioBadge}>Ratio {rec.ratioLabel}</span>
                        <strong style={{ fontSize: "0.86rem" }}>
                          {rec.ingredients
                            .map((i) => `${i.parts}× ${i.paint.name}`)
                            .join(" + ")}
                        </strong>
                      </div>
                      <span className={styles.deltaBadge}>
                        Fidélité {rec.accuracyPct} % · ΔE {rec.deltaE}
                      </span>
                    </div>

                    {/* Comparateur Cible / Kubelka-Munk / RGB naïf */}
                    <div className={styles.compareSplit}>
                      <div
                        className={styles.compareCell}
                        style={{ background: activeHex, color: contrastInkForHex(activeHex) }}
                      >
                        <span>Teinte cible</span>
                        <span style={{ fontFamily: "var(--font-mono)" }}>{activeHex}</span>
                      </div>
                      <div
                        className={styles.compareCell}
                        style={{
                          background: rec.predictedHex,
                          color: contrastInkForHex(rec.predictedHex),
                        }}
                      >
                        <span>Mélange physique (K/S)</span>
                        <span style={{ fontFamily: "var(--font-mono)" }}>{rec.predictedHex}</span>
                      </div>
                      <div
                        className={styles.compareCell}
                        style={{
                          background: rec.naiveRgbHex,
                          color: contrastInkForHex(rec.naiveRgbHex),
                        }}
                      >
                        <span>RGB naïf (pour comparer)</span>
                        <span style={{ fontFamily: "var(--font-mono)" }}>{rec.naiveRgbHex}</span>
                      </div>
                    </div>

                    {/* Infos couvrance & sous-couches */}
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "0.76rem", color: "var(--ink-secondary)", flexWrap: "wrap", gap: 6 }}>
                      <span>
                        <strong>Couvrance :</strong> {COVERAGE_LABELS[rec.coverage]} ({Math.round(rec.effectiveOpacity * 100)} %)
                      </span>
                      <span>
                        <strong>Couches fines estimées :</strong> ~{rec.recommendedCoats} couches
                      </span>
                    </div>

                    <PrimerSimulationGrid recipe={rec} />
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Inventaire "Mes peintures" */}
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <h3 className={styles.cardTitle}>Mes peintures disponibles</h3>
            </div>
            <p className={styles.cardHint}>
              Décochez les pots que vous n&apos;avez pas : le solveur recalcule instantanément avec
              votre vraie boîte de peintures.
            </p>
            <div className={styles.pillRow}>
              <button
                type="button"
                className={styles.pillBtn}
                onClick={() => onSetOwnedPreset(MINIATURE_PAINTS.map((p) => p.id))}
              >
                Tout cocher (20)
              </button>
              <button
                type="button"
                className={styles.pillBtn}
                onClick={() => onSetOwnedPreset(PRIMARY_KIT_IDS)}
              >
                Kit 6 primaires
              </button>
            </div>
            <div className={styles.paintInventoryGrid}>
              {MINIATURE_PAINTS.map((paint: MiniaturePaint) => {
                const owned = ownedPaintIds.includes(paint.id);
                return (
                  <button
                    key={paint.id}
                    type="button"
                    className={styles.paintCheckBtn}
                    data-owned={owned}
                    onClick={() => onToggleOwned(paint.id)}
                    title={`${paint.name} · ${COVERAGE_LABELS[paint.coverage]}`}
                  >
                    <span className={styles.presetDot} style={{ background: paint.hex, flexShrink: 0 }} />
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
                      {paint.shortName}
                    </span>
                    {owned && <Check size={12} style={{ flexShrink: 0 }} />}
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* MODE 2 : BAC À SABLE À GOUTTES */}
      {mode === "sandbox" && (
        <div className={styles.splitGrid}>
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <h3 className={styles.cardTitle}>
                <Droplets size={16} />
                Palette humide (ajoutez vos gouttes)
              </h3>
              <button
                type="button"
                className={styles.actionBtn}
                onClick={() => setDrops({ ultramarine_blue: 1, solar_yellow: 1 })}
              >
                <RotateCcw size={13} />
                Bleu + Jaune
              </button>
            </div>

            <div className={styles.paintInventoryGrid}>
              {MINIATURE_PAINTS.map((paint) => {
                const count = drops[paint.id] ?? 0;
                return (
                  <div
                    key={paint.id}
                    className={styles.paintCheckBtn}
                    data-owned={count > 0}
                    style={{ justifyContent: "space-between", cursor: "default" }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                      <span className={styles.presetDot} style={{ background: paint.hex, flexShrink: 0 }} />
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {paint.shortName}
                      </span>
                    </div>
                    <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <button
                        type="button"
                        className={styles.copyTinyBtn}
                        onClick={() => adjustDrop(paint.id, -1)}
                        disabled={count === 0}
                        aria-label={`Retirer une goutte de ${paint.name}`}
                      >
                        <Minus size={12} />
                      </button>
                      <span className={styles.monoValue} style={{ minWidth: 14, textAlign: "center" }}>
                        {count}
                      </span>
                      <button
                        type="button"
                        className={styles.copyTinyBtn}
                        onClick={() => adjustDrop(paint.id, 1)}
                        aria-label={`Ajouter une goutte de ${paint.name}`}
                      >
                        <Plus size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <h3 className={styles.cardTitle}>Résultat physique du mélange</h3>
              {sandboxRecipe && (
                <button
                  type="button"
                  className={`${styles.actionBtn} ${styles.actionBtnPrimary}`}
                  onClick={() => onUseColor(sandboxRecipe.predictedHex)}
                >
                  Utiliser {sandboxRecipe.predictedHex}
                </button>
              )}
            </div>

            {!sandboxRecipe ? (
              <p className={styles.cardHint}>
                Ajoutez au moins une goutte de peinture à gauche pour simuler le mélange Kubelka-Munk.
              </p>
            ) : (
              <>
                <div className={styles.compareSplit} style={{ gridTemplateColumns: "1fr 1fr" }}>
                  <div
                    className={styles.compareCell}
                    style={{
                      minHeight: 90,
                      background: sandboxRecipe.predictedHex,
                      color: contrastInkForHex(sandboxRecipe.predictedHex),
                    }}
                  >
                    <span>Peinture physique (Kubelka-Munk)</span>
                    <span style={{ fontFamily: "var(--font-mono)", fontSize: "0.86rem" }}>
                      {sandboxRecipe.predictedHex}
                    </span>
                  </div>
                  <div
                    className={styles.compareCell}
                    style={{
                      minHeight: 90,
                      background: sandboxRecipe.naiveRgbHex,
                      color: contrastInkForHex(sandboxRecipe.naiveRgbHex),
                    }}
                  >
                    <span>Mélange RGB écran (contre-exemple)</span>
                    <span style={{ fontFamily: "var(--font-mono)", fontSize: "0.86rem" }}>
                      {sandboxRecipe.naiveRgbHex}
                    </span>
                  </div>
                </div>

                <div style={{ fontSize: "0.8rem", color: "var(--ink-secondary)" }}>
                  <strong>Recette :</strong>{" "}
                  {sandboxRecipe.ingredients
                    .map((i) => `${i.parts} goutte${i.parts > 1 ? "s" : ""} ${i.paint.name}`)
                    .join(" + ")}{" "}
                  · <strong>Couvrance :</strong> {COVERAGE_LABELS[sandboxRecipe.coverage]} (~
                  {sandboxRecipe.recommendedCoats} couches fines).
                </div>

                <PrimerSimulationGrid recipe={sandboxRecipe} />
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
