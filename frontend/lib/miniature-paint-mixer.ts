/**
 * Modèle physique soustractif Kubelka-Munk (K/S multi-bandes), simulation de
 * couvrance sur sous-couches (Noire / Grise / Blanche), solveur inverse de
 * ratios simples d'atelier et moteur de dégradés A -> B anti-zone boueuse.
 */

import {
  PRIMER_COATS,
  type CoverageLevel,
  type MiniaturePaint,
} from "./miniature-paint-catalog";
import {
  angularDistance,
  clamp,
  deltaE2000,
  hexToHsl,
  hexToRgb,
  hslToHex,
  labChroma,
  lerpHue,
  normalizeHex,
  rgbHueToRybHue,
  rgbToHex,
  rgbToLab,
  rybHueToRgbHue,
  wrapHue,
} from "./miniature-paint-color";

export interface MixIngredient {
  paint: MiniaturePaint;
  parts: number;
}

export interface PrimerPreview {
  primerId: "black" | "gray" | "white";
  primerLabel: string;
  primerHex: string;
  coat1Hex: string;
  coat2Hex: string;
  coat3Hex: string;
}

export interface MixRecipe {
  ingredients: MixIngredient[];
  ratioLabel: string;
  predictedHex: string;
  naiveRgbHex: string;
  deltaE: number;
  accuracyPct: number;
  effectiveOpacity: number;
  coverage: CoverageLevel;
  recommendedCoats: number;
  primerPreviews: PrimerPreview[];
}

export interface GradientStep {
  index: number;
  ratioLabel: string;
  hex: string;
  naiveRgbHex: string;
}

export interface PaintGradientResult {
  colorA: string;
  colorB: string;
  stepsCount: number;
  directSteps: GradientStep[];
  isMuddy: boolean;
  muddyReason: string | null;
  pivotHex: string;
  pivotLabel: string;
  pivotSteps: GradientStep[];
  glazeTip: string;
}

/**
 * 7 bandes spectrales visibles (nm : 430, 470, 510, 550, 590, 630, 670).
 * Chaque canal primaire physique (R, G, B) est décomposé en courbes de
 * réflectance pigmentaires réalistes (notamment : le bleu réfléchit aussi
 * autour de 510 nm et le jaune autour de 510..670 nm -> Bleu + Jaune = Vert).
 */
const BANDS = 7;

// Courbes de base (réflectance d'un pigment idéal pour Rouge-Orange, Vert-Jaune, Cyan-Bleu)
// Calibrées sur la physique pigmentaire (le bleu réfléchit jusqu'au vert 510-550 nm,
// le jaune absorbe fortement 430-470 nm -> Bleu + Jaune = Vert riche).
const BASIS_R = [0.01, 0.01, 0.03, 0.14, 0.74, 0.98, 1.0];
const BASIS_G = [0.01, 0.14, 0.84, 1.0, 0.72, 0.08, 0.01];
const BASIS_B = [0.98, 0.92, 0.58, 0.26, 0.03, 0.01, 0.01];

function srgbToLinear(c: number): number {
  const n = clamp(c, 0, 255) / 255;
  return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(lin: number): number {
  const c = clamp(lin, 0, 1);
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
  return clamp(Math.round(s * 255), 0, 255);
}

/** Convertit un sRGB en spectre de réflectance 7 bandes R(lambda) in [0.006, 0.994]. */
function rgbToSpectrum(hex: string): number[] {
  const { r, g, b } = hexToRgb(hex);
  const rl = srgbToLinear(r);
  const gl = srgbToLinear(g);
  const bl = srgbToLinear(b);

  const spec = new Array<number>(BANDS);
  for (let i = 0; i < BANDS; i++) {
    const raw = rl * BASIS_R[i] + gl * BASIS_G[i] + bl * BASIS_B[i];
    const norm = BASIS_R[i] + BASIS_G[i] + BASIS_B[i];
    spec[i] = clamp(raw / norm, 0.006, 0.994);
  }
  return spec;
}

/** Reprojette un spectre 7 bandes en sRGB linéaire. */
function spectrumToHex(spec: readonly number[]): string {
  const bBand = spec[0] * 0.62 + spec[1] * 0.38;
  const gBand = spec[2] * 0.3 + spec[3] * 0.55 + spec[4] * 0.15;
  const rBand = spec[4] * 0.16 + spec[5] * 0.5 + spec[6] * 0.34;

  const rl = clamp(rBand * 1.12 - gBand * 0.1 - bBand * 0.02, 0, 1);
  const gl = clamp(gBand * 1.24 - rBand * 0.1 - bBand * 0.14, 0, 1);
  const bl = clamp(bBand * 1.06 - gBand * 0.05 - rBand * 0.01, 0, 1);

  return rgbToHex({
    r: linearToSrgb(rl),
    g: linearToSrgb(gl),
    b: linearToSrgb(bl),
  });
}

function reflectanceToKS(R: number): number {
  const r = clamp(R, 0.006, 0.994);
  return ((1 - r) * (1 - r)) / (2 * r);
}

function ksToReflectance(ks: number): number {
  const k = Math.max(0, ks);
  return clamp(1 + k - Math.sqrt(k * k + 2 * k), 0.006, 0.994);
}

/**
 * Mélange physique soustractif Kubelka-Munk (K/S) de N peintures pondérées
 * par leur nombre de parts et leur force colorante (tintingStrength).
 */
export function mixKubelkaMunk(
  entries: ReadonlyArray<{ hex: string; weight: number; tintingStrength?: number }>,
): string {
  const valid = entries.filter((e) => e.weight > 0);
  if (valid.length === 0) return "#808080";
  if (valid.length === 1) return normalizeHex(valid[0].hex);

  let totalWeight = 0;
  const ksMix = new Array<number>(BANDS).fill(0);
  for (const entry of valid) {
    const w = entry.weight * (entry.tintingStrength ?? 1);
    totalWeight += w;
    const spec = rgbToSpectrum(entry.hex);
    for (let i = 0; i < BANDS; i++) {
      ksMix[i] += w * reflectanceToKS(spec[i]);
    }
  }
  if (totalWeight <= 0) return "#808080";

  const outSpec = ksMix.map((ks) => ksToReflectance(ks / totalWeight));
  return spectrumToHex(outSpec);
}

/** Mélange RGB linéaire classique (utilisé uniquement comme contre-exemple pédagogique). */
export function mixNaiveRgb(
  entries: ReadonlyArray<{ hex: string; weight: number }>,
): string {
  let total = 0;
  let r = 0;
  let g = 0;
  let b = 0;
  for (const e of entries) {
    if (e.weight <= 0) continue;
    const rgb = hexToRgb(e.hex);
    r += rgb.r * e.weight;
    g += rgb.g * e.weight;
    b += rgb.b * e.weight;
    total += e.weight;
  }
  if (total <= 0) return "#808080";
  return rgbToHex({ r: r / total, g: g / total, b: b / total });
}

export function opacityToCoverageLevel(opacity: number): CoverageLevel {
  if (opacity >= 0.8) return "opaque";
  if (opacity >= 0.62) return "semi-opaque";
  if (opacity >= 0.45) return "semi-transparent";
  return "transparent";
}

export function estimateRecommendedCoats(opacity: number): number {
  if (opacity >= 0.84) return 2;
  if (opacity >= 0.65) return 2;
  if (opacity >= 0.48) return 3;
  return 4;
}

/**
 * Simule le rendu d'une peinture d'opacité `opacity` appliquée en `coats` couches
 * fines sur une sous-couche donnée (`primerHex`).
 */
export function simulatePaintOverPrimer(
  paintHex: string,
  opacity: number,
  primerHex: string,
  coats: number,
): string {
  const alpha = clamp(opacity, 0.12, 0.96);
  const coverage = clamp(1 - (1 - alpha) ** Math.max(1, coats), 0, 1);
  // Combinaison physique : la couche de peinture filtre et diffuse sur la sous-couche
  const paintRgb = hexToRgb(paintHex);
  const primerRgb = hexToRgb(primerHex);
  const pR = srgbToLinear(paintRgb.r);
  const pG = srgbToLinear(paintRgb.g);
  const pB = srgbToLinear(paintRgb.b);
  const bR = srgbToLinear(primerRgb.r);
  const bG = srgbToLinear(primerRgb.g);
  const bB = srgbToLinear(primerRgb.b);

  // Composante transmise (filtre) + composante diffusée (opaque)
  const outR = pR * coverage + bR * (1 - coverage) * (0.38 + 0.62 * pR);
  const outG = pG * coverage + bG * (1 - coverage) * (0.38 + 0.62 * pG);
  const outB = pB * coverage + bB * (1 - coverage) * (0.38 + 0.62 * pB);

  return rgbToHex({
    r: linearToSrgb(outR),
    g: linearToSrgb(outG),
    b: linearToSrgb(outB),
  });
}

export function buildPrimerPreviews(
  paintHex: string,
  opacity: number,
): PrimerPreview[] {
  return PRIMER_COATS.map((p) => ({
    primerId: p.id,
    primerLabel: p.label,
    primerHex: p.hex,
    coat1Hex: simulatePaintOverPrimer(paintHex, opacity, p.hex, 1),
    coat2Hex: simulatePaintOverPrimer(paintHex, opacity, p.hex, 2),
    coat3Hex: simulatePaintOverPrimer(paintHex, opacity, p.hex, 3),
  }));
}

export function evaluateMix(
  ingredients: readonly MixIngredient[],
  targetHex?: string,
): MixRecipe {
  const valid = ingredients.filter((i) => i.parts > 0);
  const predictedHex = mixKubelkaMunk(
    valid.map((i) => ({
      hex: i.paint.hex,
      weight: i.parts,
      tintingStrength: i.paint.tintingStrength,
    })),
  );
  const naiveRgbHex = mixNaiveRgb(
    valid.map((i) => ({ hex: i.paint.hex, weight: i.parts })),
  );
  const totalParts = valid.reduce((acc, i) => acc + i.parts, 0) || 1;
  const effectiveOpacity = valid.reduce(
    (acc, i) => acc + (i.paint.opacity * i.parts) / totalParts,
    0,
  );
  const deltaE = targetHex ? deltaE2000(targetHex, predictedHex) : 0;
  const accuracyPct = clamp(Math.round(100 - deltaE * 2.4), 0, 100);
  const ratioLabel = valid.map((i) => `${i.parts}`).join(":");

  return {
    ingredients: [...valid],
    ratioLabel,
    predictedHex,
    naiveRgbHex,
    deltaE: Math.round(deltaE * 10) / 10,
    accuracyPct,
    effectiveOpacity: Math.round(effectiveOpacity * 100) / 100,
    coverage: opacityToCoverageLevel(effectiveOpacity),
    recommendedCoats: estimateRecommendedCoats(effectiveOpacity),
    primerPreviews: buildPrimerPreviews(predictedHex, effectiveOpacity),
  };
}

const TWO_PAINT_RATIOS: ReadonlyArray<readonly [number, number]> = [
  [1, 1],
  [2, 1],
  [3, 1],
  [4, 1],
  [5, 1],
  [3, 2],
];

const THREE_PAINT_RATIOS: ReadonlyArray<readonly [number, number, number]> = [
  [2, 1, 1],
  [3, 1, 1],
  [2, 2, 1],
  [4, 1, 1],
  [3, 2, 1],
];

/**
 * Solveur inverse : trouve les meilleures recettes en ratios simples d'atelier
 * (1, 2 ou 3 peintures) minimisant le Delta E 2000 par rapport à `targetHex`.
 */
export function solvePaintMix(
  targetHex: string,
  availablePaints: readonly MiniaturePaint[],
  maxResults = 3,
): MixRecipe[] {
  if (availablePaints.length < 2) {
    return [];
  }
  const target = normalizeHex(targetHex);
  const candidates: MixRecipe[] = [];

  // 1. Peintures pures très proches
  const rankedSingles = availablePaints
    .map((paint) => ({
      paint,
      dE: deltaE2000(target, paint.hex),
    }))
    .sort((a, b) => a.dE - b.dE);

  if (rankedSingles[0] && rankedSingles[0].dE <= 4.5) {
    candidates.push(evaluateMix([{ paint: rankedSingles[0].paint, parts: 1 }], target));
  }

  // 2. Tous les mélanges à 2 peintures en ratios simples
  for (let i = 0; i < availablePaints.length; i++) {
    for (let j = i + 1; j < availablePaints.length; j++) {
      const pA = availablePaints[i];
      const pB = availablePaints[j];
      for (const [rA, rB] of TWO_PAINT_RATIOS) {
        candidates.push(
          evaluateMix(
            [
              { paint: pA, parts: rA },
              { paint: pB, parts: rB },
            ],
            target,
          ),
        );
        if (rA !== rB) {
          candidates.push(
            evaluateMix(
              [
                { paint: pB, parts: rA },
                { paint: pA, parts: rB },
              ],
              target,
            ),
          );
        }
      }
    }
  }

  // 3. Mélanges à 3 peintures parmi les 7 peintures les plus pertinentes + Blanc/Noir
  const topPoolMap = new Map<string, MiniaturePaint>();
  for (const item of rankedSingles.slice(0, 6)) {
    topPoolMap.set(item.paint.id, item.paint);
  }
  for (const p of availablePaints) {
    if (p.id === "titanium_white" || p.id === "abyss_black" || p.id === "bone_ivory") {
      topPoolMap.set(p.id, p);
    }
  }
  const pool = Array.from(topPoolMap.values());
  if (pool.length >= 3) {
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++) {
        for (let k = j + 1; k < pool.length; k++) {
          const triplet = [pool[i], pool[j], pool[k]];
          for (const [r1, r2, r3] of THREE_PAINT_RATIOS) {
            const perms: Array<[MiniaturePaint, MiniaturePaint, MiniaturePaint]> = [
              [triplet[0], triplet[1], triplet[2]],
              [triplet[1], triplet[0], triplet[2]],
              [triplet[2], triplet[0], triplet[1]],
            ];
            for (const [p1, p2, p3] of perms) {
              candidates.push(
                evaluateMix(
                  [
                    { paint: p1, parts: r1 },
                    { paint: p2, parts: r2 },
                    { paint: p3, parts: r3 },
                  ],
                  target,
                ),
              );
            }
          }
        }
      }
    }
  }

  // Tri par Delta E avec léger bonus de simplicité (2 peintures préférées à égalité)
  candidates.sort((a, b) => {
    const scoreA = a.deltaE + (a.ingredients.length - 1) * 0.55;
    const scoreB = b.deltaE + (b.ingredients.length - 1) * 0.55;
    return scoreA - scoreB;
  });

  // Déduplication par signature d'ingrédients triée
  const unique: MixRecipe[] = [];
  const seen = new Set<string>();
  for (const rec of candidates) {
    const key = rec.ingredients
      .map((i) => i.paint.id)
      .sort()
      .join("+");
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(rec);
    if (unique.length >= maxResults) break;
  }
  return unique;
}

/**
 * Calcule un dégradé A -> B en modèle soustractif, détecte les zones boueuses
 * (chute de chroma ou couleurs quasi-complémentaires) et propose une couleur pivot.
 */
export function computePaintGradient(
  rawA: string,
  rawB: string,
  stepsCount: 3 | 5 | 7 = 5,
  pivotDirection: "auto" | "warm" | "cool" = "auto",
): PaintGradientResult {
  const colorA = normalizeHex(rawA);
  const colorB = normalizeHex(rawB);

  const directSteps: GradientStep[] = [];
  const ratioLabels5 = ["100 % A", "3:1 (A:B)", "1:1 (Milieu)", "1:3 (A:B)", "100 % B"];
  const ratioLabels3 = ["100 % A", "1:1 (Milieu)", "100 % B"];
  const ratioLabels7 = [
    "100 % A",
    "5:1",
    "2:1",
    "1:1 (Milieu)",
    "1:2",
    "1:5",
    "100 % B",
  ];
  const labels =
    stepsCount === 3 ? ratioLabels3 : stepsCount === 7 ? ratioLabels7 : ratioLabels5;

  for (let i = 0; i < stepsCount; i++) {
    const t = i / (stepsCount - 1);
    const hex = mixKubelkaMunk([
      { hex: colorA, weight: 1 - t },
      { hex: colorB, weight: t },
    ]);
    const naiveRgbHex = mixNaiveRgb([
      { hex: colorA, weight: 1 - t },
      { hex: colorB, weight: t },
    ]);
    directSteps.push({ index: i, ratioLabel: labels[i] ?? `${Math.round(t * 100)} %`, hex, naiveRgbHex });
  }

  // Détection de zone boueuse (chute de chroma au milieu + écart RYB quasi-complémentaire)
  const labA = rgbToLab(hexToRgb(colorA));
  const labB = rgbToLab(hexToRgb(colorB));
  const endChroma = (labChroma(labA) + labChroma(labB)) / 2;
  const midSteps = directSteps.slice(1, -1);
  const minMidChroma = Math.min(...midSteps.map((s) => labChroma(rgbToLab(hexToRgb(s.hex)))));

  const hslA = hexToHsl(colorA);
  const hslB = hexToHsl(colorB);
  const rybA = rgbHueToRybHue(hslA.h);
  const rybB = rgbHueToRybHue(hslB.h);
  const rybGap = angularDistance(rybA, rybB);

  const isMuddy =
    endChroma > 24 &&
    ((minMidChroma < endChroma * 0.56) || (rybGap >= 142 && minMidChroma < endChroma * 0.72));

  const muddyReason = isMuddy
    ? `Ces deux teintes sont proches d'être complémentaires (${Math.round(rybGap)}° sur la roue RYB) : les mélanger directement crée un gris-brun terne au milieu.`
    : null;

  // Calcul d'une couleur pivot vibrante sur la roue RYB
  let pivotRybHue = lerpHue(rybA, rybB, 0.5);
  if (pivotDirection === "warm") {
    // Choisir le chemin passant du côté chaud (Rouge-Orange-Jaune ~ 60° RYB)
    const cand1 = wrapHue(rybA + 90);
    const cand2 = wrapHue(rybA - 90);
    pivotRybHue =
      angularDistance(cand1, 70) <= angularDistance(cand2, 70) ? cand1 : cand2;
  } else if (pivotDirection === "cool") {
    const cand1 = wrapHue(rybA + 90);
    const cand2 = wrapHue(rybA - 90);
    pivotRybHue =
      angularDistance(cand1, 240) <= angularDistance(cand2, 240) ? cand1 : cand2;
  } else if (rybGap >= 140) {
    // En auto pour complémentaires : privilégier un passage lumineux vers l'arc le plus proche du jaune/turquoise
    const cand1 = wrapHue(rybA + 90);
    const cand2 = wrapHue(rybA - 90);
    pivotRybHue =
      angularDistance(cand1, 110) <= angularDistance(cand2, 110) ? cand1 : cand2;
  }

  const pivotRgbHue = rybHueToRgbHue(pivotRybHue);
  const pivotHex = hslToHex({
    h: pivotRgbHue,
    s: clamp(Math.max(hslA.s, hslB.s) * 0.92, 48, 92),
    l: clamp((hslA.l + hslB.l) / 2 + 4, 34, 66),
  });

  const pivotLabel =
    pivotDirection === "warm"
      ? "Pivot chaud (vibrant)"
      : pivotDirection === "cool"
        ? "Pivot froid (profond)"
        : "Couleur pivot recommandée";

  // Construction de la rampe A -> Pivot -> B
  const pivotSteps: GradientStep[] = [];
  const half = (stepsCount - 1) / 2;
  for (let i = 0; i < stepsCount; i++) {
    let hex: string;
    let label: string;
    if (i === 0) {
      hex = colorA;
      label = "100 % A";
    } else if (i === stepsCount - 1) {
      hex = colorB;
      label = "100 % B";
    } else if (i === half) {
      hex = pivotHex;
      label = "100 % Pivot";
    } else if (i < half) {
      const t = i / half;
      hex = mixKubelkaMunk([
        { hex: colorA, weight: 1 - t },
        { hex: pivotHex, weight: t },
      ]);
      label = t <= 0.5 ? "A + Pivot (2:1)" : "A + Pivot (1:2)";
    } else {
      const t = (i - half) / half;
      hex = mixKubelkaMunk([
        { hex: pivotHex, weight: 1 - t },
        { hex: colorB, weight: t },
      ]);
      label = t <= 0.5 ? "Pivot + B (2:1)" : "Pivot + B (1:2)";
    }
    pivotSteps.push({
      index: i,
      ratioLabel: label,
      hex,
      naiveRgbHex: hex,
    });
  }

  const glazeTip = isMuddy
    ? "Ne mélangez pas A et B directement : posez A, puis le Pivot pur au centre, puis B, et liez chaque jonction par 2 glacis fins (1:5)."
    : "Transition naturelle sans zone terne : posez les paliers successifs puis passez un glacis très dilué (1:5) de la teinte médiane pour fondre les démarcations.";

  return {
    colorA,
    colorB,
    stepsCount,
    directSteps,
    isMuddy,
    muddyReason,
    pivotHex,
    pivotLabel,
    pivotSteps,
    glazeTip,
  };
}
