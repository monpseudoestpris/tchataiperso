/**
 * Fonctions chromatiques pures pour l'Atelier Peinture Figurines :
 * conversions sRGB / HSL / RYB / CIELAB, Delta E 2000, harmonies artistiques
 * (60/30/10) et Décalage de Teinte (Hue Shifting).
 */

import { HUE_SHIFT_AMBIANCES, type HueShiftAmbianceId } from "./miniature-paint-catalog";

export interface RgbColor {
  r: number; // 0..255
  g: number; // 0..255
  b: number; // 0..255
}

export interface HslColor {
  h: number; // 0..360
  s: number; // 0..100
  l: number; // 0..100
}

export interface LabColor {
  L: number;
  a: number;
  b: number;
}

export type ColorWheelMode = "ryb" | "rgb";

export type HarmonyId =
  | "complementary"
  | "analogous"
  | "triadic"
  | "split_complementary"
  | "tetradic"
  | "monochrome";

export interface HarmonySwatch {
  role: string;
  hex: string;
  hueDeg: number;
  percentage: number;
}

export interface HarmonyResult {
  id: HarmonyId;
  label: string;
  tip: string;
  swatches: HarmonySwatch[];
  scheme603010: {
    primary60: string;
    secondary30: string;
    accent10: string;
  };
}

export type RampStepId =
  | "deep_shadow"
  | "shadow"
  | "base"
  | "highlight"
  | "max_light";

export interface HueShiftStep {
  id: RampStepId;
  label: string;
  shiftedHex: string;
  naiveHex: string;
  recipeHint: string;
}

export interface HueShiftRampResult {
  ambianceId: HueShiftAmbianceId;
  steps: HueShiftStep[];
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function wrapHue(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

export function normalizeHex(input: string, fallback = "#2855A8"): string {
  const clean = input.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `#${clean.toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    const expanded = clean
      .split("")
      .map((c) => `${c}${c}`)
      .join("");
    return `#${expanded.toUpperCase()}`;
  }
  return fallback;
}

export function hexToRgb(hex: string): RgbColor {
  const norm = normalizeHex(hex);
  const n = Number.parseInt(norm.slice(1), 16);
  return {
    r: (n >> 16) & 255,
    g: (n >> 8) & 255,
    b: n & 255,
  };
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  const toByte = (v: number) =>
    clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0");
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`.toUpperCase();
}

export function rgbToHsl({ r, g, b }: RgbColor): HslColor {
  const rn = clamp(r, 0, 255) / 255;
  const gn = clamp(g, 0, 255) / 255;
  const bn = clamp(b, 0, 255) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;

  if (d < 1e-6) {
    return { h: 0, s: 0, l: l * 100 };
  }
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) {
    h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
  } else if (max === gn) {
    h = ((bn - rn) / d + 2) * 60;
  } else {
    h = ((rn - gn) / d + 4) * 60;
  }
  return { h: wrapHue(h), s: s * 100, l: l * 100 };
}

export function hslToRgb({ h, s, l }: HslColor): RgbColor {
  const hn = wrapHue(h) / 360;
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;

  if (sn < 1e-6) {
    const v = ln * 255;
    return { r: v, g: v, b: v };
  }
  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  const hue2rgb = (tRaw: number): number => {
    let t = tRaw;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return {
    r: hue2rgb(hn + 1 / 3) * 255,
    g: hue2rgb(hn) * 255,
    b: hue2rgb(hn - 1 / 3) * 255,
  };
}

export function hexToHsl(hex: string): HslColor {
  return rgbToHsl(hexToRgb(hex));
}

export function hslToHex(hsl: HslColor): string {
  return rgbToHex(hslToRgb(hsl));
}

/** Luminance relative WCAG (0..1) pour choisir un texte lisible sur une pastille. */
export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (c: number) => {
    const n = c / 255;
    return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function contrastInkForHex(hex: string): "#141311" | "#FAF9F6" {
  return relativeLuminance(hex) > 0.34 ? "#141311" : "#FAF9F6";
}

/**
 * Conversion de teinte artistique RYB (roue d'Itten) <-> teinte RGB/HSL.
 * Sur la roue RYB : Rouge (0°) <-> Vert (180°), Jaune (120°) <-> Violet (300°),
 * Bleu (240°) <-> Orange (60°).
 */
const RYB_TO_RGB_ANCHORS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [60, 30],
  [120, 60],
  [180, 120],
  [240, 240],
  [300, 285],
  [360, 360],
];

export function rybHueToRgbHue(rybDeg: number): number {
  const h = wrapHue(rybDeg);
  for (let i = 0; i < RYB_TO_RGB_ANCHORS.length - 1; i++) {
    const [x0, y0] = RYB_TO_RGB_ANCHORS[i];
    const [x1, y1] = RYB_TO_RGB_ANCHORS[i + 1];
    if (h >= x0 && h <= x1) {
      const t = (h - x0) / (x1 - x0);
      return wrapHue(y0 + t * (y1 - y0));
    }
  }
  return h;
}

export function rgbHueToRybHue(rgbDeg: number): number {
  const h = wrapHue(rgbDeg);
  for (let i = 0; i < RYB_TO_RGB_ANCHORS.length - 1; i++) {
    const [x0, y0] = RYB_TO_RGB_ANCHORS[i];
    const [x1, y1] = RYB_TO_RGB_ANCHORS[i + 1];
    if (h >= y0 && h <= y1) {
      const t = (h - y0) / (y1 - y0);
      return wrapHue(x0 + t * (x1 - x0));
    }
  }
  return h;
}

export function rgbToLab({ r, g, b }: RgbColor): LabColor {
  const toLinear = (c: number) => {
    const n = clamp(c, 0, 255) / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  };
  const rl = toLinear(r);
  const gl = toLinear(g);
  const bl = toLinear(b);

  // sRGB -> XYZ (D65)
  const x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047;
  const y = rl * 0.2126729 + gl * 0.7151522 + bl * 0.072175;
  const z = (rl * 0.0193339 + gl * 0.119192 + bl * 0.9503041) / 1.08883;

  const f = (t: number) =>
    t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;

  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return {
    L: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

export function labChroma(lab: LabColor): number {
  return Math.hypot(lab.a, lab.b);
}

/** Distance perceptuelle CIEDE2000 (norme industrielle pour la correspondance couleur). */
export function deltaE2000(hex1: string, hex2: string): number {
  const lab1 = rgbToLab(hexToRgb(hex1));
  const lab2 = rgbToLab(hexToRgb(hex2));
  const deg2rad = Math.PI / 180;
  const rad2deg = 180 / Math.PI;

  const C1 = Math.hypot(lab1.a, lab1.b);
  const C2 = Math.hypot(lab2.a, lab2.b);
  const Cbar = (C1 + C2) / 2;
  const Cbar7 = Cbar ** 7;
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + 25 ** 7)));

  const a1p = (1 + G) * lab1.a;
  const a2p = (1 + G) * lab2.a;
  const C1p = Math.hypot(a1p, lab1.b);
  const C2p = Math.hypot(a2p, lab2.b);

  const hp = (bVal: number, apVal: number) => {
    if (Math.abs(bVal) < 1e-7 && Math.abs(apVal) < 1e-7) return 0;
    const deg = Math.atan2(bVal, apVal) * rad2deg;
    return deg >= 0 ? deg : deg + 360;
  };
  const h1p = hp(lab1.b, a1p);
  const h2p = hp(lab2.b, a2p);

  const dLp = lab2.L - lab1.L;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    const diff = h2p - h1p;
    if (Math.abs(diff) <= 180) dhp = diff;
    else if (diff > 180) dhp = diff - 360;
    else dhp = diff + 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * deg2rad);

  const Lbarp = (lab1.L + lab2.L) / 2;
  const Cbarp = (C1p + C2p) / 2;
  let Hbarp = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) Hbarp = (h1p + h2p) / 2;
    else if (h1p + h2p < 360) Hbarp = (h1p + h2p + 360) / 2;
    else Hbarp = (h1p + h2p - 360) / 2;
  }

  const T =
    1 -
    0.17 * Math.cos((Hbarp - 30) * deg2rad) +
    0.24 * Math.cos(2 * Hbarp * deg2rad) +
    0.32 * Math.cos((3 * Hbarp + 6) * deg2rad) -
    0.2 * Math.cos((4 * Hbarp - 63) * deg2rad);

  const dTheta = 30 * Math.exp(-(((Hbarp - 275) / 25) ** 2));
  const Cbarp7 = Cbarp ** 7;
  const Rc = 2 * Math.sqrt(Cbarp7 / (Cbarp7 + 25 ** 7));
  const LbarpMinus50Sq = (Lbarp - 50) ** 2;
  const Sl = 1 + (0.015 * LbarpMinus50Sq) / Math.sqrt(20 + LbarpMinus50Sq);
  const Sc = 1 + 0.045 * Cbarp;
  const Sh = 1 + 0.015 * Cbarp * T;
  const Rt = -Math.sin(2 * dTheta * deg2rad) * Rc;

  const termL = dLp / Sl;
  const termC = dCp / Sc;
  const termH = dHp / Sh;
  return Math.sqrt(termL * termL + termC * termC + termH * termH + Rt * termC * termH);
}

/** Interpolation angulaire le long de l'arc le plus court. */
export function lerpHue(fromDeg: number, toDeg: number, t: number): number {
  const a = wrapHue(fromDeg);
  const b = wrapHue(toDeg);
  let diff = b - a;
  if (diff > 180) diff -= 360;
  if (diff < -180) diff += 360;
  return wrapHue(a + diff * t);
}

export function angularDistance(degA: number, degB: number): number {
  const diff = Math.abs(wrapHue(degA) - wrapHue(degB));
  return diff > 180 ? 360 - diff : diff;
}

const HARMONY_META: Record<
  HarmonyId,
  { label: string; tip: string }
> = {
  complementary: {
    label: "Complémentaire",
    tip: "Contraste maximal : gardez 1 couleur dominante (60 %) et la complémentaire en accents (gemmes, yeux, bannière) pour éviter l'effet criard.",
  },
  analogous: {
    label: "Analogue",
    tip: "Harmonie douce et naturelle : idéale pour une armée cohérente (forêt, désert, glace). Ajoutez du contraste par la luminosité.",
  },
  triadic: {
    label: "Triadique",
    tip: "Schéma héroïque équilibré : désaturez légèrement les 2 teintes secondaires pour que la couleur principale reste la star.",
  },
  split_complementary: {
    label: "Complémentaire divisée",
    tip: "Le favori des peintres de figurines : contraste fort mais plus subtil et plus facile à équilibrer que la complémentaire directe.",
  },
  tetradic: {
    label: "Tétradique (Carré)",
    tip: "Très riche (héraldique, arlequins, unités d'élite) : laissez une teinte dominer largement et utilisez les autres en touches.",
  },
  monochrome: {
    label: "Monochrome",
    tip: "Lisible immédiatement sur la table : jouez à fond sur le contraste clair/sombre et ajoutez un point focal chaud ou froid.",
  },
};

export function computeColorHarmony(
  baseHex: string,
  harmonyId: HarmonyId,
  wheelMode: ColorWheelMode = "ryb",
): HarmonyResult {
  const norm = normalizeHex(baseHex);
  const baseHsl = hexToHsl(norm);
  const wheelHue = wheelMode === "ryb" ? rgbHueToRybHue(baseHsl.h) : baseHsl.h;

  const makeHexAtOffset = (
    offsetDeg: number,
    satDelta = 0,
    lightDelta = 0,
  ): { hex: string; wheelDeg: number } => {
    const targetWheel = wrapHue(wheelHue + offsetDeg);
    const rgbH = wheelMode === "ryb" ? rybHueToRgbHue(targetWheel) : targetWheel;
    return {
      hex: hslToHex({
        h: rgbH,
        s: clamp(baseHsl.s + satDelta, 12, 95),
        l: clamp(baseHsl.l + lightDelta, 16, 84),
      }),
      wheelDeg: targetWheel,
    };
  };

  let swatches: HarmonySwatch[] = [];
  let primary60 = norm;
  let secondary30 = norm;
  let accent10 = norm;

  switch (harmonyId) {
    case "complementary": {
      const comp = makeHexAtOffset(180);
      const midNeutral = hslToHex({
        h: baseHsl.h,
        s: clamp(baseHsl.s * 0.28, 6, 26),
        l: clamp(baseHsl.l > 50 ? 28 : 68, 22, 74),
      });
      swatches = [
        { role: "Base (60 %)", hex: norm, hueDeg: wheelHue, percentage: 60 },
        { role: "Neutre d'appui (30 %)", hex: midNeutral, hueDeg: wheelHue, percentage: 30 },
        { role: "Complémentaire (10 %)", hex: comp.hex, hueDeg: comp.wheelDeg, percentage: 10 },
      ];
      primary60 = norm;
      secondary30 = midNeutral;
      accent10 = comp.hex;
      break;
    }
    case "analogous": {
      const left = makeHexAtOffset(-30, -6, -4);
      const right = makeHexAtOffset(30, 6, 8);
      swatches = [
        { role: "Analogue froid (30 %)", hex: left.hex, hueDeg: left.wheelDeg, percentage: 30 },
        { role: "Base (60 %)", hex: norm, hueDeg: wheelHue, percentage: 60 },
        { role: "Analogue vif (10 %)", hex: right.hex, hueDeg: right.wheelDeg, percentage: 10 },
      ];
      primary60 = norm;
      secondary30 = left.hex;
      accent10 = right.hex;
      break;
    }
    case "triadic": {
      const t1 = makeHexAtOffset(120, -10, -4);
      const t2 = makeHexAtOffset(240, 6, 6);
      swatches = [
        { role: "Base (60 %)", hex: norm, hueDeg: wheelHue, percentage: 60 },
        { role: "Triade 2 (30 %)", hex: t1.hex, hueDeg: t1.wheelDeg, percentage: 30 },
        { role: "Triade 3 · Accent (10 %)", hex: t2.hex, hueDeg: t2.wheelDeg, percentage: 10 },
      ];
      primary60 = norm;
      secondary30 = t1.hex;
      accent10 = t2.hex;
      break;
    }
    case "split_complementary": {
      const s1 = makeHexAtOffset(150, -8, -4);
      const s2 = makeHexAtOffset(210, 6, 6);
      swatches = [
        { role: "Base (60 %)", hex: norm, hueDeg: wheelHue, percentage: 60 },
        { role: "Split 1 (30 %)", hex: s1.hex, hueDeg: s1.wheelDeg, percentage: 30 },
        { role: "Split 2 · Accent (10 %)", hex: s2.hex, hueDeg: s2.wheelDeg, percentage: 10 },
      ];
      primary60 = norm;
      secondary30 = s1.hex;
      accent10 = s2.hex;
      break;
    }
    case "tetradic": {
      const q1 = makeHexAtOffset(90, -10, -4);
      const q2 = makeHexAtOffset(180, 4, 6);
      const q3 = makeHexAtOffset(270, -14, -8);
      swatches = [
        { role: "Base (55 %)", hex: norm, hueDeg: wheelHue, percentage: 55 },
        { role: "Secondaire (25 %)", hex: q1.hex, hueDeg: q1.wheelDeg, percentage: 25 },
        { role: "Accent (10 %)", hex: q2.hex, hueDeg: q2.wheelDeg, percentage: 10 },
        { role: "Détail (10 %)", hex: q3.hex, hueDeg: q3.wheelDeg, percentage: 10 },
      ];
      primary60 = norm;
      secondary30 = q1.hex;
      accent10 = q2.hex;
      break;
    }
    case "monochrome": {
      const dark = makeHexAtOffset(0, 6, -24);
      const light = makeHexAtOffset(0, -10, 22);
      swatches = [
        { role: "Ombre profonde (30 %)", hex: dark.hex, hueDeg: wheelHue, percentage: 30 },
        { role: "Base (60 %)", hex: norm, hueDeg: wheelHue, percentage: 60 },
        { role: "Lumière vive (10 %)", hex: light.hex, hueDeg: wheelHue, percentage: 10 },
      ];
      primary60 = norm;
      secondary30 = dark.hex;
      accent10 = light.hex;
      break;
    }
  }

  return {
    id: harmonyId,
    label: HARMONY_META[harmonyId].label,
    tip: HARMONY_META[harmonyId].tip,
    swatches,
    scheme603010: { primary60, secondary30, accent10 },
  };
}

export interface HueShiftCustomOptions {
  intensity?: number; // 0..1
  highlightTargetHue?: number | null;
  shadowTargetHue?: number | null;
}

/**
 * Génère une rampe complète 5 paliers (Ombre profonde -> Lumière max)
 * avec décalage de teinte (Hue Shifting) et sa version naïve (Noir/Blanc pur).
 */
export function computeHueShiftedRamp(
  baseHex: string,
  ambianceId: HueShiftAmbianceId,
  custom?: HueShiftCustomOptions,
): HueShiftRampResult {
  const norm = normalizeHex(baseHex);
  const baseHsl = hexToHsl(norm);
  const ambiance =
    HUE_SHIFT_AMBIANCES.find((a) => a.id === ambianceId) ?? HUE_SHIFT_AMBIANCES[0];

  const intensity = clamp(
    custom?.intensity ?? ambiance.defaultIntensity,
    0,
    1,
  );
  const hlTarget =
    custom?.highlightTargetHue !== undefined
      ? custom.highlightTargetHue
      : ambiance.highlightTargetHue;
  const shTarget =
    custom?.shadowTargetHue !== undefined
      ? custom.shadowTargetHue
      : ambiance.shadowTargetHue;

  const isNeutral = intensity <= 0.01 || (hlTarget === null && shTarget === null);

  const shiftHue = (targetHue: number | null, strength: number): number => {
    if (isNeutral || targetHue === null) return baseHsl.h;
    return lerpHue(baseHsl.h, targetHue, clamp(strength * intensity, 0, 0.78));
  };

  // Rampe naïve (mélange direct vers noir/blanc -> désaturation et rendu crayeux)
  const naiveDeep = hslToHex({
    h: baseHsl.h,
    s: clamp(baseHsl.s * 0.72, 4, 100),
    l: clamp(baseHsl.l * 0.32, 6, 40),
  });
  const naiveShadow = hslToHex({
    h: baseHsl.h,
    s: clamp(baseHsl.s * 0.85, 6, 100),
    l: clamp(baseHsl.l * 0.62, 12, 65),
  });
  const naiveHighlight = hslToHex({
    h: baseHsl.h,
    s: clamp(baseHsl.s * 0.78, 6, 95),
    l: clamp(baseHsl.l + (100 - baseHsl.l) * 0.36, 35, 86),
  });
  const naiveMax = hslToHex({
    h: baseHsl.h,
    s: clamp(baseHsl.s * 0.52, 4, 85),
    l: clamp(baseHsl.l + (100 - baseHsl.l) * 0.68, 65, 95),
  });

  // Rampe Hue Shifted (ombres plus riches & teintées, lumières lumineuses sans effet plâtre)
  const shiftedDeep = hslToHex({
    h: shiftHue(shTarget, 0.62),
    s: clamp(baseHsl.s + (isNeutral ? -12 : 8 * intensity), 14, 92),
    l: clamp(baseHsl.l * 0.34, 8, 36),
  });
  const shiftedShadow = hslToHex({
    h: shiftHue(shTarget, 0.34),
    s: clamp(baseHsl.s + (isNeutral ? -6 : 5 * intensity), 14, 94),
    l: clamp(baseHsl.l * 0.64, 15, 60),
  });
  const shiftedHighlight = hslToHex({
    h: shiftHue(hlTarget, 0.35),
    s: clamp(baseHsl.s - (isNeutral ? 14 : 6 * (1 - intensity)), 18, 96),
    l: clamp(baseHsl.l + (100 - baseHsl.l) * 0.38, 38, 84),
  });
  const shiftedMax = hslToHex({
    h: shiftHue(hlTarget, 0.68),
    s: clamp(baseHsl.s * 0.72 + (isNeutral ? -18 : 12 * intensity), 16, 90),
    l: clamp(baseHsl.l + (100 - baseHsl.l) * 0.7, 68, 94),
  });

  const steps: HueShiftStep[] = [
    {
      id: "deep_shadow",
      label: "Ombre profonde",
      shiftedHex: shiftedDeep,
      naiveHex: naiveDeep,
      recipeHint: isNeutral
        ? "Base + 1 part Noir"
        : `Base 1:1 ${ambiance.shadowTintName}`,
    },
    {
      id: "shadow",
      label: "Ombre",
      shiftedHex: shiftedShadow,
      naiveHex: naiveShadow,
      recipeHint: isNeutral
        ? "Base 3:1 Noir"
        : `Base 3:1 ${ambiance.shadowTintName}`,
    },
    {
      id: "base",
      label: "Couleur de base",
      shiftedHex: norm,
      naiveHex: norm,
      recipeHint: "Teinte pure (2 couches fines)",
    },
    {
      id: "highlight",
      label: "Éclaircissement",
      shiftedHex: shiftedHighlight,
      naiveHex: naiveHighlight,
      recipeHint: isNeutral
        ? "Base 2:1 Blanc"
        : `Base 2:1 ${ambiance.highlightTintName}`,
    },
    {
      id: "max_light",
      label: "Lumière max / Arête",
      shiftedHex: shiftedMax,
      naiveHex: naiveMax,
      recipeHint: isNeutral
        ? "Base 1:2 Blanc"
        : `Base 1:2 ${ambiance.highlightTintName}`,
    },
  ];

  return { ambianceId: ambiance.id, steps };
}
