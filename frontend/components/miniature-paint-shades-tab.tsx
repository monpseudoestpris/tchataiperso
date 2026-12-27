"use client";

import {
  AlertTriangle,
  ArrowRight,
  FlaskConical,
  Layers,
  Sparkles,
} from "lucide-react";
import { useMemo, useState } from "react";
import { MINIATURE_PAINTS } from "@/lib/miniature-paint-catalog";
import { contrastInkForHex, normalizeHex } from "@/lib/miniature-paint-color";
import {
  SHADE_COLOR_FAMILIES,
  computeColorShadeGuide,
  type ShadeColorFamilyId,
  type ShadeVariantRecipe,
} from "@/lib/miniature-paint-shades";
import styles from "./miniature-paint-modal.module.css";

export interface MiniaturePaintShadesTabProps {
  activeHex: string;
  ownedPaintIds: readonly string[];
  onUseColor: (hex: string) => void;
  onSendToMixer: (hex: string) => void;
}

type ShadeFilterMode = "all" | "darken" | "lighten" | "character";

const FILTER_OPTIONS: ReadonlyArray<{ id: ShadeFilterMode; label: string }> = [
  { id: "all", label: "Toutes les nuances (8)" },
  { id: "darken", label: "Foncer (Ombres)" },
  { id: "lighten", label: "Éclaircir (Lumières)" },
  { id: "character", label: "Chaud / Froid / Vieilli" },
];

function matchesFilter(variant: ShadeVariantRecipe, filter: ShadeFilterMode): boolean {
  if (filter === "all") return true;
  if (filter === "darken") {
    return variant.id === "very_dark" || variant.id === "dark" || variant.id === "base";
  }
  if (filter === "lighten") {
    return variant.id === "base" || variant.id === "light" || variant.id === "very_light";
  }
  return variant.group === "character";
}

export function MiniaturePaintShadesTab({
  activeHex,
  ownedPaintIds,
  onUseColor,
  onSendToMixer,
}: MiniaturePaintShadesTabProps) {
  const [filterMode, setFilterMode] = useState<ShadeFilterMode>("all");
  const [familyOverride, setFamilyOverride] = useState<{
    hex: string;
    familyId: ShadeColorFamilyId;
  } | null>(null);

  const ownedPaints = useMemo(() => {
    const set = new Set(ownedPaintIds);
    return MINIATURE_PAINTS.filter((p) => set.has(p.id));
  }, [ownedPaintIds]);

  const effectiveOverride =
    familyOverride && familyOverride.hex.toUpperCase() === activeHex.toUpperCase()
      ? familyOverride.familyId
      : null;

  const guide = useMemo(
    () =>
      computeColorShadeGuide(activeHex, {
        familyOverride: effectiveOverride,
        ownedPaints,
      }),
    [activeHex, effectiveOverride, ownedPaints],
  );

  const valueRamp = useMemo(
    () => guide.variants.filter((v) => v.group === "value"),
    [guide.variants],
  );

  const visibleVariants = useMemo(
    () => guide.variants.filter((v) => matchesFilter(v, filterMode)),
    [guide.variants, filterMode],
  );

  const handleSelectFamily = (familyId: ShadeColorFamilyId, sampleHex: string) => {
    setFamilyOverride({ hex: sampleHex, familyId });
    onUseColor(sampleHex);
  };

  const handlePickCustomHex = (rawHex: string) => {
    setFamilyOverride(null);
    onUseColor(normalizeHex(rawHex));
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* Zone 1 : Choisir une couleur de départ */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <h3 className={styles.cardTitle}>
              <Layers size={16} />
              Choisissez votre couleur de départ
            </h3>
            <div className={styles.colorPickerCard} style={{ padding: "4px 10px 4px 4px" }}>
              <label
                className={styles.colorPickerSwatch}
                style={{ width: 28, height: 28, background: guide.baseHex }}
                title="Cliquer pour choisir n'importe quelle couleur libre"
              >
                <input
                  type="color"
                  className={styles.colorPickerInput}
                  value={guide.baseHex}
                  aria-label="Choisir la couleur de départ"
                  onChange={(e) => handlePickCustomHex(e.target.value)}
                />
              </label>
              <span className={styles.activeHexText}>{guide.baseHex}</span>
            </div>
          </div>
          <span className={styles.ratioBadge}>
            Famille : {guide.familyLabel}
          </span>
        </div>

        <p className={styles.cardHint}>
          Cliquez sur une couleur ci-dessous (ou choisissez une teinte libre) pour voir exactement{" "}
          <strong>quoi ajouter dans votre mélange</strong> pour l&apos;assombrir, l&apos;éclaircir, la
          réchauffer, la refroidir ou la vieillir.
        </p>

        <div className={styles.shadeFamilyGrid} role="radiogroup" aria-label="Familles de couleurs">
          {SHADE_COLOR_FAMILIES.map((fam) => {
            const active = guide.familyId === fam.id;
            return (
              <button
                key={fam.id}
                type="button"
                role="radio"
                aria-checked={active}
                className={styles.shadeFamilyBtn}
                data-active={active}
                onClick={() => handleSelectFamily(fam.id, fam.sampleHex)}
              >
                <span
                  className={styles.shadeFamilyDot}
                  style={{ background: fam.sampleHex }}
                />
                <span>{fam.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Zone 2 : Bandeau visuel de la rampe Foncé -> Clair + Filtres */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>
            Déclinaisons de votre {guide.familyLabel.toLowerCase()} (modèle physique Kubelka-Munk)
          </h3>
          <div className={styles.pillRow} role="tablist" aria-label="Filtrer les nuances">
            {FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={filterMode === opt.id}
                className={styles.pillBtn}
                data-active={filterMode === opt.id}
                onClick={() => setFilterMode(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Bandeau continu des 5 valeurs */}
        <div className={styles.shadeStrip} aria-label="Progression très foncé à très clair">
          {valueRamp.map((step) => {
            const ink = contrastInkForHex(step.predictedHex);
            const isBase = step.id === "base";
            return (
              <button
                key={`strip-${step.id}`}
                type="button"
                className={styles.shadeStripCell}
                data-base={isBase}
                style={{ background: step.predictedHex, color: ink }}
                onClick={() => onUseColor(step.predictedHex)}
                title={`Définir ${step.label} (${step.predictedHex}) comme couleur active`}
              >
                <span className={styles.shadeStripLabel}>{step.label}</span>
                <span className={styles.shadeStripHex}>{step.predictedHex}</span>
              </button>
            );
          })}
        </div>

        {/* Zone 3 : Cartes Recettes « Quoi mélanger » */}
        <div className={styles.shadeCardsGrid}>
          {visibleVariants.map((variant) => {
            const ink = contrastInkForHex(variant.predictedHex);
            const isBase = variant.id === "base";
            return (
              <article
                key={variant.id}
                className={styles.shadeRecipeCard}
                data-base={isBase}
              >
                <div
                  className={styles.shadeRecipeSwatch}
                  style={{ background: variant.predictedHex, color: ink }}
                >
                  <div className={styles.shadeRecipeSwatchTop}>
                    <span className={styles.shadeRecipeName}>{variant.label}</span>
                    <span className={styles.shadeRecipeHex}>{variant.predictedHex}</span>
                  </div>
                  <span className={styles.shadeRecipeUsage}>{variant.usage}</span>
                </div>

                <div className={styles.shadeRecipeBody}>
                  <div className={styles.shadeRecipeMixHeader}>
                    <span className={styles.shadeMixTitle}>Quoi mélanger :</span>
                    <span className={styles.ratioBadge}>{variant.ratioLabel}</span>
                  </div>

                  {/* Pastilles d'ingrédients */}
                  <div className={styles.shadeIngredientsRow}>
                    <span className={styles.shadeIngredientChip}>
                      <span
                        className={styles.presetDot}
                        style={{ background: guide.baseHex }}
                      />
                      <span>
                        <strong>{variant.baseParts}×</strong> Base
                      </span>
                    </span>
                    {variant.additives.map((add) => (
                      <span
                        key={`${variant.id}-${add.paintId}`}
                        className={styles.shadeIngredientChip}
                      >
                        <span style={{ color: "var(--ink-muted)", fontWeight: 700 }}>+</span>
                        <span
                          className={styles.presetDot}
                          style={{ background: add.hex }}
                        />
                        <span>
                          <strong>{add.parts}×</strong> {add.name}
                        </span>
                      </span>
                    ))}
                  </div>

                  <p className={styles.shadeTipText}>{variant.alternativeTip}</p>

                  {variant.warningNote && (
                    <div className={styles.shadeMiniWarn}>
                      <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 1 }} />
                      <span>{variant.warningNote}</span>
                    </div>
                  )}

                  {variant.missingOwnedPaintIds.length > 0 && variant.ownedFallbackRecipe && (
                    <div className={styles.shadeFallbackBox}>
                      <span>
                        <strong>Avec vos pots :</strong>{" "}
                        {variant.ownedFallbackRecipe.ingredients
                          .map((i) => `${i.parts}× ${i.paint.shortName}`)
                          .join(" + ")}{" "}
                        (ratio {variant.ownedFallbackRecipe.ratioLabel})
                      </span>
                    </div>
                  )}

                  <div className={styles.shadeCardActions}>
                    <button
                      type="button"
                      className={styles.actionBtn}
                      onClick={() => onUseColor(variant.predictedHex)}
                    >
                      Utiliser cette teinte
                    </button>
                    <button
                      type="button"
                      className={styles.actionBtn}
                      onClick={() => onSendToMixer(variant.predictedHex)}
                      title="Ouvrir cette teinte cible dans le Solveur avec vos peintures"
                    >
                      <FlaskConical size={13} />
                      Solveur
                      <ArrowRight size={12} />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Zone 4 : Règles d'or & Piège à éviter */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>
            <Sparkles size={16} />
            Règles d&apos;or pour le {guide.familyLabel}
          </h3>
        </div>
        <div className={styles.shadeRulesGrid}>
          <div className={styles.shadeRuleBox}>
            <span className={styles.shadeRuleHeading}>Pour foncer (Ombres)</span>
            <p className={styles.shadeRuleText}>{guide.darkenRule}</p>
          </div>
          <div className={styles.shadeRuleBox}>
            <span className={styles.shadeRuleHeading}>Pour éclaircir (Lumières)</span>
            <p className={styles.shadeRuleText}>{guide.lightenRule}</p>
          </div>
          <div className={`${styles.shadeRuleBox} ${styles.shadeRuleBoxWarn}`}>
            <span className={styles.shadeRuleHeading}>
              <AlertTriangle size={13} />
              Piège à éviter
            </span>
            <p className={styles.shadeRuleText}>{guide.pitfallWarning}</p>
          </div>
        </div>
      </section>
    </div>
  );
}
