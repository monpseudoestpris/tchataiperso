/**
 * Détection des figures de chandeliers japonais (Module Sprout).
 *
 * Combine :
 * 1. Les 15 formules exactes Pine Script v6 de `repo32` ("Candlestick Patterns Identified")
 * 2. Les détecteurs complémentaires de la librairie `technicalindicators` (v3.1.0 déjà installée :
 *    Three White Soldiers, Three Black Crows, Dark Cloud Cover, Abandoned Baby, Marubozu,
 *    Dragonfly/Gravestone Doji, Tweezer Top/Bottom, Harami Cross, Morning/Evening Doji Star),
 *    invoqués sur des fenêtres exactes `requiredCount` (zéro `console.warn`, zéro perte d'indice 0).
 */

import {
  abandonedbaby,
  bearishengulfingpattern,
  bearishharami,
  bearishharamicross,
  bearishmarubozu,
  bullishengulfingpattern,
  bullishharami,
  bullishharamicross,
  bullishmarubozu,
  darkcloudcover,
  doji as tiDoji,
  dragonflydoji,
  eveningdojistar,
  eveningstar,
  gravestonedoji,
  hammerpattern,
  hangingman,
  morningdojistar,
  morningstar,
  piercingline,
  shootingstar,
  threeblackcrows,
  threewhitesoldiers,
  tweezerbottom,
  tweezertop,
} from "technicalindicators";

export type CandlestickEngineMode = "Hybrid" | "Pine (repo32)" | "Library (TI)";
export type CandlestickLabelLang = "FR" | "EN";
export type CandlestickBias = 1 | -1 | 0;
export type CandlestickShape = "arrowUp" | "arrowDown" | "cross" | "diamond";

export type CandlestickPatternOptions = {
  engine?: CandlestickEngineMode;
  lang?: CandlestickLabelLang;
  trendBars?: number;
  dojiSize?: number;
  showBullish?: boolean;
  showBearish?: boolean;
  showNeutral?: boolean;
};

export type CandlestickSignal = {
  barIndex: number;
  id: string;
  label: string;
  fullTitle: string;
  bias: CandlestickBias;
  position: "aboveBar" | "belowBar";
  shape: CandlestickShape;
  priority: number;
};

type CandleSlice = {
  open: number[];
  high: number[];
  low: number[];
  close: number[];
};

type PatternMeta = {
  id: string;
  fr: string;
  en: string;
  titleFr: string;
  titleEn: string;
  bias: CandlestickBias;
  position: "aboveBar" | "belowBar";
  shape: CandlestickShape;
  priority: number;
};

const PATTERN_CATALOG: Record<string, PatternMeta> = {
  abandoned_baby: {
    id: "abandoned_baby",
    fr: "Bébé\nAbandonné",
    en: "Abandoned\nBaby",
    titleFr: "Bébé Abandonné (Abandoned Baby)",
    titleEn: "Abandoned Baby",
    bias: 1,
    position: "belowBar",
    shape: "arrowUp",
    priority: 100,
  },
  three_white_soldiers: {
    id: "three_white_soldiers",
    fr: "3 Soldats\nBlancs",
    en: "3 White\nSoldiers",
    titleFr: "Trois Soldats Blancs",
    titleEn: "Three White Soldiers",
    bias: 1,
    position: "belowBar",
    shape: "arrowUp",
    priority: 96,
  },
  three_black_crows: {
    id: "three_black_crows",
    fr: "3 Corbeaux\nNoirs",
    en: "3 Black\nCrows",
    titleFr: "Trois Corbeaux Noirs",
    titleEn: "Three Black Crows",
    bias: -1,
    position: "aboveBar",
    shape: "arrowDown",
    priority: 96,
  },
  bull_kicker: {
    id: "bull_kicker",
    fr: "Kicker\nHaussier",
    en: "Bullish\nKicker",
    titleFr: "Kicker Haussier",
    titleEn: "Bullish Kicker",
    bias: 1,
    position: "belowBar",
    shape: "arrowUp",
    priority: 94,
  },
  bear_kicker: {
    id: "bear_kicker",
    fr: "Kicker\nBaissier",
    en: "Bearish\nKicker",
    titleFr: "Kicker Baissier",
    titleEn: "Bearish Kicker",
    bias: -1,
    position: "aboveBar",
    shape: "arrowDown",
    priority: 94,
  },
  morning_star: {
    id: "morning_star",
    fr: "Étoile\ndu Matin",
    en: "Morning\nStar",
    titleFr: "Étoile du Matin (Morning Star)",
    titleEn: "Morning Star",
    bias: 1,
    position: "belowBar",
    shape: "arrowUp",
    priority: 92,
  },
  evening_star: {
    id: "evening_star",
    fr: "Étoile\ndu Soir",
    en: "Evening\nStar",
    titleFr: "Étoile du Soir (Evening Star)",
    titleEn: "Evening Star",
    bias: -1,
    position: "aboveBar",
    shape: "arrowDown",
    priority: 92,
  },
  bull_engulfing: {
    id: "bull_engulfing",
    fr: "Avalement\nHaussier",
    en: "Bullish\nEngulfing",
    titleFr: "Avalement Haussier (Bullish Engulfing)",
    titleEn: "Bullish Engulfing",
    bias: 1,
    position: "belowBar",
    shape: "arrowUp",
    priority: 88,
  },
  bear_engulfing: {
    id: "bear_engulfing",
    fr: "Avalement\nBaissier",
    en: "Bearish\nEngulfing",
    titleFr: "Avalement Baissier (Bearish Engulfing)",
    titleEn: "Bearish Engulfing",
    bias: -1,
    position: "aboveBar",
    shape: "arrowDown",
    priority: 88,
  },
  piercing_line: {
    id: "piercing_line",
    fr: "Pénétrante\nHaussière",
    en: "Piercing\nLine",
    titleFr: "Pénétrante Haussière (Piercing Line)",
    titleEn: "Piercing Line",
    bias: 1,
    position: "belowBar",
    shape: "arrowUp",
    priority: 85,
  },
  dark_cloud_cover: {
    id: "dark_cloud_cover",
    fr: "Couverture\nNuage Noir",
    en: "Dark Cloud\nCover",
    titleFr: "Couverture en Nuage Noir (Dark Cloud Cover)",
    titleEn: "Dark Cloud Cover",
    bias: -1,
    position: "aboveBar",
    shape: "arrowDown",
    priority: 85,
  },
  bull_belt: {
    id: "bull_belt",
    fr: "Ceinture\nHaussière",
    en: "Bullish\nBelt",
    titleFr: "Ceinture Haussière (Bullish Belt Hold)",
    titleEn: "Bullish Belt",
    bias: 1,
    position: "belowBar",
    shape: "arrowUp",
    priority: 82,
  },
  bull_harami: {
    id: "bull_harami",
    fr: "Harami\nHaussier",
    en: "Bullish\nHarami",
    titleFr: "Harami Haussier",
    titleEn: "Bullish Harami",
    bias: 1,
    position: "belowBar",
    shape: "arrowUp",
    priority: 78,
  },
  bear_harami: {
    id: "bear_harami",
    fr: "Harami\nBaissier",
    en: "Bearish\nHarami",
    titleFr: "Harami Baissier",
    titleEn: "Bearish Harami",
    bias: -1,
    position: "aboveBar",
    shape: "arrowDown",
    priority: 78,
  },
  tweezer_bottom: {
    id: "tweezer_bottom",
    fr: "Creux\nen Pince",
    en: "Tweezer\nBottom",
    titleFr: "Creux en Pince (Tweezer Bottom)",
    titleEn: "Tweezer Bottom",
    bias: 1,
    position: "belowBar",
    shape: "arrowUp",
    priority: 75,
  },
  tweezer_top: {
    id: "tweezer_top",
    fr: "Sommet\nen Pince",
    en: "Tweezer\nTop",
    titleFr: "Sommet en Pince (Tweezer Top)",
    titleEn: "Tweezer Top",
    bias: -1,
    position: "aboveBar",
    shape: "arrowDown",
    priority: 75,
  },
  shooting_star: {
    id: "shooting_star",
    fr: "Étoile\nFilante",
    en: "Shooting\nStar",
    titleFr: "Étoile Filante (Shooting Star)",
    titleEn: "Shooting Star",
    bias: -1,
    position: "aboveBar",
    shape: "arrowDown",
    priority: 72,
  },
  hanging_man: {
    id: "hanging_man",
    fr: "Pendu",
    en: "Hanging\nMan",
    titleFr: "Pendu (Hanging Man)",
    titleEn: "Hanging Man",
    bias: -1,
    position: "aboveBar",
    shape: "arrowDown",
    priority: 70,
  },
  bull_marubozu: {
    id: "bull_marubozu",
    fr: "Marubozu\nHaussier",
    en: "Bullish\nMarubozu",
    titleFr: "Marubozu Haussier",
    titleEn: "Bullish Marubozu",
    bias: 1,
    position: "belowBar",
    shape: "arrowUp",
    priority: 65,
  },
  bear_marubozu: {
    id: "bear_marubozu",
    fr: "Marubozu\nBaissier",
    en: "Bearish\nMarubozu",
    titleFr: "Marubozu Baissier",
    titleEn: "Bearish Marubozu",
    bias: -1,
    position: "aboveBar",
    shape: "arrowDown",
    priority: 65,
  },
  dragonfly_doji: {
    id: "dragonfly_doji",
    fr: "Doji\nLibellule",
    en: "Dragonfly\nDoji",
    titleFr: "Doji Libellule (Dragonfly Doji)",
    titleEn: "Dragonfly Doji",
    bias: 0,
    position: "belowBar",
    shape: "cross",
    priority: 45,
  },
  gravestone_doji: {
    id: "gravestone_doji",
    fr: "Doji\nPierre",
    en: "Gravestone\nDoji",
    titleFr: "Doji Pierre Tombale (Gravestone Doji)",
    titleEn: "Gravestone Doji",
    bias: 0,
    position: "aboveBar",
    shape: "cross",
    priority: 45,
  },
  hammer: {
    id: "hammer",
    fr: "M",
    en: "H",
    titleFr: "Marteau (Hammer)",
    titleEn: "Hammer",
    bias: 0,
    position: "belowBar",
    shape: "diamond",
    priority: 40,
  },
  inverted_hammer: {
    id: "inverted_hammer",
    fr: "MI",
    en: "IH",
    titleFr: "Marteau Inversé (Inverted Hammer)",
    titleEn: "Inverted Hammer",
    bias: 0,
    position: "belowBar",
    shape: "diamond",
    priority: 38,
  },
  doji: {
    id: "doji",
    fr: "Doji",
    en: "Doji",
    titleFr: "Doji",
    titleEn: "Doji",
    bias: 0,
    position: "aboveBar",
    shape: "cross",
    priority: 30,
  },
};

type TiDetectorEntry = {
  id: keyof typeof PATTERN_CATALOG;
  requiredCount: number;
  fn: (data: CandleSlice) => boolean;
  extraOnly?: boolean;
};

const TI_DETECTORS: readonly TiDetectorEntry[] = [
  { id: "abandoned_baby", requiredCount: 3, fn: abandonedbaby, extraOnly: true },
  { id: "three_white_soldiers", requiredCount: 3, fn: threewhitesoldiers, extraOnly: true },
  { id: "three_black_crows", requiredCount: 3, fn: threeblackcrows, extraOnly: true },
  { id: "dark_cloud_cover", requiredCount: 2, fn: darkcloudcover, extraOnly: true },
  { id: "tweezer_bottom", requiredCount: 5, fn: tweezerbottom, extraOnly: true },
  { id: "tweezer_top", requiredCount: 5, fn: tweezertop, extraOnly: true },
  { id: "bull_marubozu", requiredCount: 1, fn: bullishmarubozu, extraOnly: true },
  { id: "bear_marubozu", requiredCount: 1, fn: bearishmarubozu, extraOnly: true },
  { id: "dragonfly_doji", requiredCount: 1, fn: dragonflydoji, extraOnly: true },
  { id: "gravestone_doji", requiredCount: 1, fn: gravestonedoji, extraOnly: true },
  { id: "morning_star", requiredCount: 3, fn: d => morningstar(d) || morningdojistar(d) },
  { id: "evening_star", requiredCount: 3, fn: d => eveningstar(d) || eveningdojistar(d) },
  { id: "bull_engulfing", requiredCount: 2, fn: bullishengulfingpattern },
  { id: "bear_engulfing", requiredCount: 2, fn: bearishengulfingpattern },
  { id: "bull_harami", requiredCount: 2, fn: d => bullishharami(d) || bullishharamicross(d) },
  { id: "bear_harami", requiredCount: 2, fn: d => bearishharami(d) || bearishharamicross(d) },
  { id: "piercing_line", requiredCount: 2, fn: piercingline },
  { id: "shooting_star", requiredCount: 5, fn: shootingstar },
  { id: "hanging_man", requiredCount: 5, fn: hangingman },
  { id: "hammer", requiredCount: 5, fn: hammerpattern },
  { id: "doji", requiredCount: 1, fn: tiDoji },
];

function buildSlice(
  opens: readonly number[],
  highs: readonly number[],
  lows: readonly number[],
  closes: readonly number[],
  endIdx: number,
  len: number,
): CandleSlice {
  const start = endIdx - len + 1;
  return {
    open: opens.slice(start, endIdx + 1),
    high: highs.slice(start, endIdx + 1),
    low: lows.slice(start, endIdx + 1),
    close: closes.slice(start, endIdx + 1),
  };
}

export function detectCandlestickPatterns(
  opens: readonly number[],
  highs: readonly number[],
  lows: readonly number[],
  closes: readonly number[],
  options: CandlestickPatternOptions = {},
): CandlestickSignal[] {
  const n = Math.min(opens.length, highs.length, lows.length, closes.length);
  if (n === 0) return [];

  const engine: CandlestickEngineMode = options.engine ?? "Hybrid";
  const lang: CandlestickLabelLang = options.lang ?? "FR";
  const trend = Math.max(1, Math.round(options.trendBars ?? 5));
  const dojiSize = Math.max(0.01, options.dojiSize ?? 0.05);
  const showBullish = options.showBullish ?? true;
  const showBearish = options.showBearish ?? true;
  const showNeutral = options.showNeutral ?? true;

  const usePine = engine === "Hybrid" || engine === "Pine (repo32)";
  const useTiAll = engine === "Library (TI)";
  const useTiExtras = engine === "Hybrid";

  const out: CandlestickSignal[] = [];

  for (let i = 0; i < n; i++) {
    const matchedIds = new Set<string>();
    const o = opens[i];
    const h = highs[i];
    const l = lows[i];
    const c = closes[i];
    const range = h - l;
    const body = Math.abs(o - c);

    if (usePine) {
      // 1. Doji
      if (range > 0 && body <= range * dojiSize) {
        matchedIds.add("doji");
      }

      if (i >= 1) {
        const o1 = opens[i - 1];
        const h1 = highs[i - 1];
        const l1 = lows[i - 1];
        const c1 = closes[i - 1];

        // 2-3. Harami (avec filtre de tendance `open[trend]`)
        if (i >= trend) {
          const oTrend = opens[i - trend];
          if (c1 > o1 && o > c && o <= c1 && o1 <= c && o - c < c1 - o1 && oTrend < o) {
            matchedIds.add("bear_harami");
          }
          if (o1 > c1 && c > o && c <= o1 && c1 <= o && c - o < o1 - c1 && oTrend > o) {
            matchedIds.add("bull_harami");
          }

          // 4-5. Engulfing
          if (c1 > o1 && o > c && o >= c1 && o1 >= c && o - c > c1 - o1 && oTrend < o) {
            matchedIds.add("bear_engulfing");
          }
          if (o1 > c1 && c > o && c >= o1 && c1 >= o && c - o > o1 - c1 && oTrend > o) {
            matchedIds.add("bull_engulfing");
          }

          // 6. Piercing Line
          if (c1 < o1 && o < l1 && c > c1 + (o1 - c1) / 2 && c < o1 && oTrend > o) {
            matchedIds.add("piercing_line");
          }

          // 7. Bullish Belt (`lower = ta.lowest(10)[1]`)
          if (i >= 10) {
            let lower10 = Infinity;
            for (let k = i - 10; k <= i - 1; k++) {
              if (lows[k] < lower10) lower10 = lows[k];
            }
            if (l === o && o < lower10 && o < c && c > (h1 - l1) / 2 + l1 && oTrend > o) {
              matchedIds.add("bull_belt");
            }
          }

          // 8-9. Bullish & Bearish Kicker
          if (o1 > c1 && o >= o1 && c > o && oTrend > o) {
            matchedIds.add("bull_kicker");
          }
          if (o1 < c1 && o <= o1 && c <= o && oTrend < o) {
            matchedIds.add("bear_kicker");
          }

          // 10. Hanging Man
          if (
            i >= 2 &&
            range > 4 * body &&
            (c - l) / (0.001 + range) >= 0.75 &&
            (o - l) / (0.001 + range) >= 0.75 &&
            oTrend < o &&
            h1 < o &&
            highs[i - 2] < o
          ) {
            matchedIds.add("hanging_man");
          }
        }

        // 13. Shooting Star
        if (
          o1 < c1 &&
          o > c1 &&
          h - Math.max(o, c) >= body * 3 &&
          Math.min(c, o) - l <= body
        ) {
          matchedIds.add("shooting_star");
        }
      }

      // 11-12. Evening Star & Morning Star
      if (i >= 2) {
        const o2 = opens[i - 2];
        const c2 = closes[i - 2];
        const min1 = Math.min(opens[i - 1], closes[i - 1]);
        const max1 = Math.max(opens[i - 1], closes[i - 1]);
        if (c2 > o2 && min1 > c2 && o < min1 && c < o) {
          matchedIds.add("evening_star");
        }
        if (c2 < o2 && max1 < c2 && o > max1 && c > o) {
          matchedIds.add("morning_star");
        }
      }

      // 14-15. Hammer & Inverted Hammer
      if (
        range > 3 * body &&
        (c - l) / (0.001 + range) > 0.6 &&
        (o - l) / (0.001 + range) > 0.6
      ) {
        matchedIds.add("hammer");
      }
      if (
        range > 3 * body &&
        (h - c) / (0.001 + range) > 0.6 &&
        (h - o) / (0.001 + range) > 0.6
      ) {
        matchedIds.add("inverted_hammer");
      }
    }

    if (useTiAll || useTiExtras) {
      const sliceCache = new Map<number, CandleSlice>();
      const getSlice = (len: number): CandleSlice => {
        const cached = sliceCache.get(len);
        if (cached) return cached;
        const s = buildSlice(opens, highs, lows, closes, i, len);
        sliceCache.set(len, s);
        return s;
      };

      for (const det of TI_DETECTORS) {
        if (useTiExtras && !det.extraOnly && matchedIds.has(det.id)) continue;
        if (useTiExtras && !det.extraOnly) continue;
        if (i + 1 < det.requiredCount) continue;
        if (det.fn(getSlice(det.requiredCount))) {
          matchedIds.add(det.id);
        }
      }
    }

    if (matchedIds.size === 0) continue;

    // Sélectionne au plus 1 signal au-dessus et 1 signal en dessous par bougie (priorité maximale)
    let bestAbove: PatternMeta | null = null;
    let bestBelow: PatternMeta | null = null;

    for (const id of matchedIds) {
      const meta = PATTERN_CATALOG[id];
      if (!meta) continue;
      if (meta.bias === 1 && !showBullish) continue;
      if (meta.bias === -1 && !showBearish) continue;
      if (meta.bias === 0 && !showNeutral) continue;

      if (meta.position === "aboveBar") {
        if (!bestAbove || meta.priority > bestAbove.priority) {
          bestAbove = meta;
        }
      } else if (!bestBelow || meta.priority > bestBelow.priority) {
        bestBelow = meta;
      }
    }

    for (const chosen of [bestBelow, bestAbove]) {
      if (!chosen) continue;
      out.push({
        barIndex: i,
        id: chosen.id,
        label: lang === "FR" ? chosen.fr : chosen.en,
        fullTitle: lang === "FR" ? chosen.titleFr : chosen.titleEn,
        bias: chosen.bias,
        position: chosen.position,
        shape: chosen.shape,
        priority: chosen.priority,
      });
    }
  }

  return out;
}
