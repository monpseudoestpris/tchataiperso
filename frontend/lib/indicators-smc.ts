/**
 * Smart Money Concepts [LuxAlgo] — Moteur mathématique fidèle à Pine Script v5 (Module Sprout).
 *
 * Implémentation TypeScript pure et déterministe (100 % côté client, 0 appel API) :
 * - Structure de marché Interne (taille 5) & Swing (`swingsLength`) : `BOS` et `CHoCH` sans look-ahead
 * - Filtre de volatilité `ATR(200)` de Wilder ou `Cumulative Mean Range` sur les mèches d'Order Blocks
 * - Order Blocks Internes & Swing avec mitigation dynamique (`High/Low` ou `Close`)
 * - Points de Swing (`HH`, `HL`, `LH`, `LL`) & Liquidité `EQH` / `EQL` (`threshold × ATR`)
 * - Fair Value Gaps (`FVG`) avec seuil auto cumulatif, double boîte médiane et mitigation
 * - Extrêmes suiveurs (`Strong/Weak High & Low`), zones `Premium` / `Equilibrium` / `Discount`
 * - Niveaux Multi-Timeframes précédents (`PDH`/`PDL`, `PWH`/`PWL`, `PMH`/`PML`) sans look-ahead
 * - Coloration optionnelle des bougies selon le biais de structure interne & alertes de dernière barre.
 */

export type SmcMode = "Historical" | "Present";
export type SmcStyle = "Colored" | "Monochrome";
export type SmcStructureFilter = "All" | "BOS" | "CHoCH";
export type SmcOrderBlockFilter = "Atr" | "Cumulative Mean Range";
export type SmcOrderBlockMitigation = "High/Low" | "Close";
export type SmcBias = 1 | -1;

export type SmcOptions = {
  mode?: SmcMode;
  style?: SmcStyle;
  colorCandles?: boolean;
  showInternals?: boolean;
  showInternalBull?: SmcStructureFilter;
  showInternalBear?: SmcStructureFilter;
  internalFilterConfluence?: boolean;
  showStructure?: boolean;
  showSwingBull?: SmcStructureFilter;
  showSwingBear?: SmcStructureFilter;
  showSwings?: boolean;
  swingsLength?: number;
  showHighLowSwings?: boolean;
  showInternalOrderBlocks?: boolean;
  internalOrderBlocksSize?: number;
  showSwingOrderBlocks?: boolean;
  swingOrderBlocksSize?: number;
  orderBlockFilter?: SmcOrderBlockFilter;
  orderBlockMitigation?: SmcOrderBlockMitigation;
  showEqualHighsLows?: boolean;
  equalHighsLowsLength?: number;
  equalHighsLowsThreshold?: number;
  showFairValueGaps?: boolean;
  fairValueGapsThreshold?: boolean;
  fairValueGapsExtend?: number;
  showDailyLevels?: boolean;
  showWeeklyLevels?: boolean;
  showMonthlyLevels?: boolean;
  showPremiumDiscountZones?: boolean;
};

export type SmcStructureBreak = {
  startIndex: number;
  endIndex: number;
  price: number;
  tag: "BOS" | "CHoCH";
  bias: SmcBias;
  internal: boolean;
};

export type SmcSwingLabel = {
  barIndex: number;
  price: number;
  tag: "HH" | "HL" | "LH" | "LL";
  bias: SmcBias;
};

export type SmcEqualHighLow = {
  startIndex: number;
  endIndex: number;
  startPrice: number;
  endPrice: number;
  tag: "EQH" | "EQL";
  bias: SmcBias;
};

export type SmcOrderBlock = {
  barIndex: number;
  top: number;
  bottom: number;
  bias: SmcBias;
  internal: boolean;
};

export type SmcFairValueGap = {
  startIndex: number;
  endIndex: number;
  top: number;
  mid: number;
  bottom: number;
  bias: SmcBias;
};

export type SmcTrailingSwings = {
  top: number;
  bottom: number;
  lastTopIndex: number;
  lastBottomIndex: number;
  anchorIndex: number;
  topTag: "Strong High" | "Weak High";
  bottomTag: "Strong Low" | "Weak Low";
  swingBias: SmcBias | 0;
};

export type SmcPremiumDiscountZones = {
  startIndex: number;
  endIndex: number;
  premiumTop: number;
  premiumBottom: number;
  equilibriumTop: number;
  equilibriumBottom: number;
  equilibriumMid: number;
  discountTop: number;
  discountBottom: number;
};

export type SmcMtfLevel = {
  timeframe: "D" | "W" | "M";
  top: number;
  bottom: number;
  topStartIndex: number;
  bottomStartIndex: number;
  topLabel: "PDH" | "PWH" | "PMH";
  bottomLabel: "PDL" | "PWL" | "PML";
};

export type SmcAlerts = {
  internalBullishBOS: boolean;
  internalBearishBOS: boolean;
  internalBullishCHoCH: boolean;
  internalBearishCHoCH: boolean;
  swingBullishBOS: boolean;
  swingBearishBOS: boolean;
  swingBullishCHoCH: boolean;
  swingBearishCHoCH: boolean;
  internalBullishOrderBlock: boolean;
  internalBearishOrderBlock: boolean;
  swingBullishOrderBlock: boolean;
  swingBearishOrderBlock: boolean;
  equalHighs: boolean;
  equalLows: boolean;
  bullishFairValueGap: boolean;
  bearishFairValueGap: boolean;
};

export type SmartMoneyConceptsResult = {
  structures: SmcStructureBreak[];
  swingLabels: SmcSwingLabel[];
  equalHighsLows: SmcEqualHighLow[];
  internalOrderBlocks: SmcOrderBlock[];
  swingOrderBlocks: SmcOrderBlock[];
  fairValueGaps: SmcFairValueGap[];
  trailingSwings: SmcTrailingSwings | null;
  premiumDiscountZones: SmcPremiumDiscountZones | null;
  mtfLevels: SmcMtfLevel[];
  candleBias: (SmcBias | 0)[];
  lastAlerts: SmcAlerts;
};

const BULLISH_LEG = 1;
const BEARISH_LEG = 0;
const BULLISH: SmcBias = 1;
const BEARISH: SmcBias = -1;

type PivotState = {
  currentLevel: number | null;
  lastLevel: number | null;
  crossed: boolean;
  barIndex: number;
};

type LegTracker = {
  leg: number;
  prevLeg: number | null;
};

type InternalObRecord = {
  barIndex: number;
  top: number;
  bottom: number;
  bias: SmcBias;
};

type InternalFvgRecord = {
  startIndex: number;
  endIndex: number;
  top: number;
  mid: number;
  bottom: number;
  /** En Pine Script LuxAlgo, `fairValueGap.new(currentHigh, last2Low, BEARISH)` stocke `currentHigh` dans `top` pour le test `high > top`. */
  bearishMitigateLevel: number;
  bias: SmcBias;
};

function emptyAlerts(): SmcAlerts {
  return {
    internalBullishBOS: false,
    internalBearishBOS: false,
    internalBullishCHoCH: false,
    internalBearishCHoCH: false,
    swingBullishBOS: false,
    swingBearishBOS: false,
    swingBullishCHoCH: false,
    swingBearishCHoCH: false,
    internalBullishOrderBlock: false,
    internalBearishOrderBlock: false,
    swingBullishOrderBlock: false,
    swingBearishOrderBlock: false,
    equalHighs: false,
    equalLows: false,
    bullishFairValueGap: false,
    bearishFairValueGap: false,
  };
}

/**
 * Calcule `ta.atr(length)` selon Pine Script v5 (amorce SMA sur `length` barres puis RMA de Wilder).
 * Sur séries courtes (`n < length`, ex. horizon 3M/6M), replie sur la moyenne cumulée du True Range
 * afin que `EQH/EQL` et le filtre ATR des Order Blocks restent opérationnels.
 */
function computePineAtr(highs: readonly number[], lows: readonly number[], closes: readonly number[], length: number): {
  atr: (number | null)[];
  cumMeanRange: (number | null)[];
} {
  const n = highs.length;
  const atr = new Array<number | null>(n).fill(null);
  const cumMeanRange = new Array<number | null>(n).fill(null);
  if (n === 0) return { atr, cumMeanRange };

  const shortSeriesFallback = n < length;
  let cumTr = 0;
  let rma = 0;

  for (let i = 0; i < n; i++) {
    const tr1 = highs[i] - lows[i];
    const tr =
      i === 0
        ? tr1
        : Math.max(tr1, Math.abs(highs[i] - closes[i - 1]), Math.abs(lows[i] - closes[i - 1]));

    cumTr += tr;
    cumMeanRange[i] = i > 0 ? cumTr / i : null;

    if (shortSeriesFallback) {
      atr[i] = cumTr / (i + 1);
    } else if (i === length - 1) {
      rma = cumTr / length;
      atr[i] = rma;
    } else if (i >= length) {
      rma = (rma * (length - 1) + tr) / length;
      atr[i] = rma;
    }
  }

  return { atr, cumMeanRange };
}

function stepLeg(
  tracker: LegTracker,
  i: number,
  size: number,
  highs: readonly number[],
  lows: readonly number[],
): { newPivot: boolean; pivotLow: boolean; pivotHigh: boolean } {
  let currentLeg = tracker.leg;
  if (i >= size && size >= 1) {
    let highestRecent = -Infinity;
    let lowestRecent = Infinity;
    for (let k = i - size + 1; k <= i; k++) {
      if (highs[k] > highestRecent) highestRecent = highs[k];
      if (lows[k] < lowestRecent) lowestRecent = lows[k];
    }
    const candidateHigh = highs[i - size];
    const candidateLow = lows[i - size];
    if (candidateHigh > highestRecent) {
      currentLeg = BEARISH_LEG;
    } else if (candidateLow < lowestRecent) {
      currentLeg = BULLISH_LEG;
    }
  }

  const prev = tracker.prevLeg;
  tracker.leg = currentLeg;
  tracker.prevLeg = currentLeg;

  if (prev === null) {
    return { newPivot: false, pivotLow: false, pivotHigh: false };
  }
  const diff = currentLeg - prev;
  return {
    newPivot: diff !== 0,
    pivotLow: diff === 1,
    pivotHigh: diff === -1,
  };
}

function matchesStructureFilter(filter: SmcStructureFilter, tag: "BOS" | "CHoCH"): boolean {
  if (filter === "All") return true;
  return filter === tag;
}

function parseDateMs(dateStr: string): number {
  if (dateStr.length <= 10) {
    return Date.parse(`${dateStr}T00:00:00Z`);
  }
  return Date.parse(`${dateStr.replace(" ", "T")}:00Z`);
}

function detectChartGranularitySeconds(dates: readonly string[]): number {
  if (dates.length < 2) return 86_400;
  const deltas: number[] = [];
  const limit = Math.min(dates.length - 1, 30);
  for (let i = dates.length - limit; i < dates.length; i++) {
    const dt = (parseDateMs(dates[i]) - parseDateMs(dates[i - 1])) / 1000;
    if (Number.isFinite(dt) && dt > 0) deltas.push(dt);
  }
  if (deltas.length === 0) return 86_400;
  deltas.sort((a, b) => a - b);
  return deltas[Math.floor(deltas.length / 2)];
}

function getTimeframeBucketKey(dateStr: string, tf: "D" | "W" | "M"): string {
  const dayPart = dateStr.slice(0, 10);
  if (tf === "D") return dayPart;
  if (tf === "M") return dayPart.slice(0, 7);

  const [yStr, mStr, dStr] = dayPart.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return dayPart;
  const utc = new Date(Date.UTC(y, m - 1, d));
  const mondayOffset = (utc.getUTCDay() + 6) % 7;
  utc.setUTCDate(utc.getUTCDate() - mondayOffset);
  return utc.toISOString().slice(0, 10);
}

function computePreviousPeriodLevel(
  dates: readonly string[],
  highs: readonly number[],
  lows: readonly number[],
  tf: "D" | "W" | "M",
  chartSec: number,
): SmcMtfLevel | null {
  const tfSec = tf === "D" ? 86_400 : tf === "W" ? 7 * 86_400 : 28 * 86_400;
  // Équivalent de `not higherTimeframe(tf)` en Pine Script (avec tolérance calendaire)
  if (tf === "D" && chartSec > 1.5 * 86_400) return null;
  if (tf === "W" && chartSec > 10 * 86_400) return null;
  if (tf === "M" && chartSec > 40 * 86_400) return null;

  const n = dates.length;
  if (n === 0) return null;

  const isSameTimeframe =
    (tf === "D" && chartSec >= 0.7 * 86_400 && chartSec <= 1.5 * 86_400) ||
    (tf === "W" && chartSec >= 4 * 86_400 && chartSec <= 10 * 86_400) ||
    (tf === "M" && chartSec >= 20 * 86_400 && chartSec <= 40 * 86_400);

  const topLabel = tf === "D" ? "PDH" : tf === "W" ? "PWH" : "PMH";
  const bottomLabel = tf === "D" ? "PDL" : tf === "W" ? "PWL" : "PML";

  if (isSameTimeframe) {
    // Comportement Pine : sur la même unité de temps, ou sur la bougie précédente si disponible
    const refIdx = n >= 2 ? n - 2 : n - 1;
    return {
      timeframe: tf,
      top: highs[refIdx],
      bottom: lows[refIdx],
      topStartIndex: refIdx,
      bottomStartIndex: refIdx,
      topLabel,
      bottomLabel,
    };
  }

  // Trouve la période complète précédant le bucket courant (zéro look-ahead)
  void tfSec;
  const currentBucket = getTimeframeBucketKey(dates[n - 1], tf);
  let prevEnd = n - 1;
  while (prevEnd >= 0 && getTimeframeBucketKey(dates[prevEnd], tf) === currentBucket) {
    prevEnd--;
  }
  if (prevEnd < 0) return null;

  const prevBucket = getTimeframeBucketKey(dates[prevEnd], tf);
  let prevStart = prevEnd;
  while (prevStart > 0 && getTimeframeBucketKey(dates[prevStart - 1], tf) === prevBucket) {
    prevStart--;
  }

  let top = -Infinity;
  let bottom = Infinity;
  let topStartIndex = prevStart;
  let bottomStartIndex = prevStart;
  for (let i = prevStart; i <= prevEnd; i++) {
    if (highs[i] > top) {
      top = highs[i];
      topStartIndex = i;
    }
    if (lows[i] < bottom) {
      bottom = lows[i];
      bottomStartIndex = i;
    }
  }

  if (!Number.isFinite(top) || !Number.isFinite(bottom)) return null;
  return {
    timeframe: tf,
    top,
    bottom,
    topStartIndex,
    bottomStartIndex,
    topLabel,
    bottomLabel,
  };
}

export function computeSmartMoneyConcepts(
  dates: readonly string[],
  opens: readonly number[],
  highs: readonly number[],
  lows: readonly number[],
  closes: readonly number[],
  options: SmcOptions = {},
): SmartMoneyConceptsResult {
  const n = Math.min(dates.length, opens.length, highs.length, lows.length, closes.length);
  const mode: SmcMode = options.mode ?? "Historical";
  const showTrend = options.colorCandles ?? false;

  const showInternals = options.showInternals ?? true;
  const showInternalBull = options.showInternalBull ?? "All";
  const showInternalBear = options.showInternalBear ?? "All";
  const internalFilterConfluence = options.internalFilterConfluence ?? false;

  const showStructure = options.showStructure ?? true;
  const showSwingBull = options.showSwingBull ?? "All";
  const showSwingBear = options.showSwingBear ?? "All";
  const showSwings = options.showSwings ?? false;
  const swingsLength = Math.max(10, Math.round(options.swingsLength ?? 50));
  const showHighLowSwings = options.showHighLowSwings ?? true;

  const showInternalOrderBlocks = options.showInternalOrderBlocks ?? true;
  const internalOrderBlocksSize = Math.max(1, Math.min(20, Math.round(options.internalOrderBlocksSize ?? 5)));
  const showSwingOrderBlocks = options.showSwingOrderBlocks ?? false;
  const swingOrderBlocksSize = Math.max(1, Math.min(20, Math.round(options.swingOrderBlocksSize ?? 5)));
  const orderBlockFilter = options.orderBlockFilter ?? "Atr";
  const orderBlockMitigation = options.orderBlockMitigation ?? "High/Low";

  const showEqualHighsLows = options.showEqualHighsLows ?? true;
  const equalHighsLowsLength = Math.max(1, Math.round(options.equalHighsLowsLength ?? 3));
  const equalHighsLowsThreshold = options.equalHighsLowsThreshold ?? 0.1;

  const showFairValueGaps = options.showFairValueGaps ?? false;
  const fairValueGapsThreshold = options.fairValueGapsThreshold ?? true;
  const fairValueGapsExtend = Math.max(0, Math.round(options.fairValueGapsExtend ?? 1));

  const showDailyLevels = options.showDailyLevels ?? false;
  const showWeeklyLevels = options.showWeeklyLevels ?? false;
  const showMonthlyLevels = options.showMonthlyLevels ?? false;
  const showPremiumDiscountZones = options.showPremiumDiscountZones ?? false;

  if (n === 0) {
    return {
      structures: [],
      swingLabels: [],
      equalHighsLows: [],
      internalOrderBlocks: [],
      swingOrderBlocks: [],
      fairValueGaps: [],
      trailingSwings: null,
      premiumDiscountZones: null,
      mtfLevels: [],
      candleBias: [],
      lastAlerts: emptyAlerts(),
    };
  }

  const { atr: atr200, cumMeanRange } = computePineAtr(highs, lows, closes, 200);
  const parsedHighs = new Array<number>(n);
  const parsedLows = new Array<number>(n);

  const swingHigh: PivotState = { currentLevel: null, lastLevel: null, crossed: false, barIndex: 0 };
  const swingLow: PivotState = { currentLevel: null, lastLevel: null, crossed: false, barIndex: 0 };
  const internalHigh: PivotState = { currentLevel: null, lastLevel: null, crossed: false, barIndex: 0 };
  const internalLow: PivotState = { currentLevel: null, lastLevel: null, crossed: false, barIndex: 0 };
  const equalHigh: PivotState = { currentLevel: null, lastLevel: null, crossed: false, barIndex: 0 };
  const equalLow: PivotState = { currentLevel: null, lastLevel: null, crossed: false, barIndex: 0 };

  const swingLegTracker: LegTracker = { leg: 0, prevLeg: null };
  const internalLegTracker: LegTracker = { leg: 0, prevLeg: null };
  const equalLegTracker: LegTracker = { leg: 0, prevLeg: null };

  let swingTrendBias: SmcBias | 0 = 0;
  let internalTrendBias: SmcBias | 0 = 0;

  let prevInternalHighLevel: number | null = null;
  let prevInternalLowLevel: number | null = null;
  let prevSwingHighLevel: number | null = null;
  let prevSwingLowLevel: number | null = null;

  let trailingTop: number | null = null;
  let trailingBottom: number | null = null;
  let trailingBarIndex = 0;
  let trailingLastTopIndex = 0;
  let trailingLastBottomIndex = 0;

  const swingOrderBlocks: InternalObRecord[] = [];
  const internalOrderBlocks: InternalObRecord[] = [];
  const activeFvgs: InternalFvgRecord[] = [];

  const historicalStructures: SmcStructureBreak[] = [];
  let presentInternalBull: SmcStructureBreak | null = null;
  let presentInternalBear: SmcStructureBreak | null = null;
  let presentSwingBull: SmcStructureBreak | null = null;
  let presentSwingBear: SmcStructureBreak | null = null;

  const historicalSwingLabels: SmcSwingLabel[] = [];
  let presentSwingHighLabel: SmcSwingLabel | null = null;
  let presentSwingLowLabel: SmcSwingLabel | null = null;

  const historicalEquals: SmcEqualHighLow[] = [];
  let presentEqualHigh: SmcEqualHighLow | null = null;
  let presentEqualLow: SmcEqualHighLow | null = null;

  const candleBias = new Array<SmcBias | 0>(n).fill(0);
  let lastAlerts = emptyAlerts();
  let cumAbsFvgDelta = 0;

  const storeOrderBlock = (pivot: PivotState, internal: boolean, bias: SmcBias, barIdx: number) => {
    const start = Math.max(0, Math.min(pivot.barIndex, barIdx));
    const endExclusive = Math.max(start + 1, barIdx);
    let parsedIdx = start;

    if (bias === BEARISH) {
      let maxVal = -Infinity;
      for (let k = start; k < endExclusive; k++) {
        if (parsedHighs[k] > maxVal) {
          maxVal = parsedHighs[k];
          parsedIdx = k;
        }
      }
    } else {
      let minVal = Infinity;
      for (let k = start; k < endExclusive; k++) {
        if (parsedLows[k] < minVal) {
          minVal = parsedLows[k];
          parsedIdx = k;
        }
      }
    }

    const rawHigh = parsedHighs[parsedIdx];
    const rawLow = parsedLows[parsedIdx];
    const ob: InternalObRecord = {
      barIndex: parsedIdx,
      top: Math.max(rawHigh, rawLow),
      bottom: Math.min(rawHigh, rawLow),
      bias,
    };

    const target = internal ? internalOrderBlocks : swingOrderBlocks;
    if (target.length >= 100) {
      target.pop();
    }
    target.unshift(ob);
  };

  for (let i = 0; i < n; i++) {
    const alerts = emptyAlerts();
    const h = highs[i];
    const l = lows[i];
    const o = opens[i];
    const c = closes[i];

    const atrVal = atr200[i];
    const volMeasure = orderBlockFilter === "Atr" ? atrVal : cumMeanRange[i];
    const highVolatilityBar = volMeasure !== null && h - l >= 2 * volMeasure;
    parsedHighs[i] = highVolatilityBar ? l : h;
    parsedLows[i] = highVolatilityBar ? h : l;

    // 1. Mise à jour des extrêmes suiveurs (identique à `updateTrailingExtremes` Pine)
    if (showHighLowSwings || showPremiumDiscountZones) {
      if (trailingTop !== null && h >= trailingTop) {
        trailingTop = h;
        trailingLastTopIndex = i;
      }
      if (trailingBottom !== null && l <= trailingBottom) {
        trailingBottom = l;
        trailingLastBottomIndex = i;
      }
    }

    // 2. Suppression des Fair Value Gaps mitigés avant détection de la barre courante
    if (showFairValueGaps && activeFvgs.length > 0) {
      for (let idx = activeFvgs.length - 1; idx >= 0; idx--) {
        const fvg = activeFvgs[idx];
        const mitigated =
          (fvg.bias === BULLISH && l < fvg.bottom) ||
          (fvg.bias === BEARISH && h > fvg.bearishMitigateLevel);
        if (mitigated) {
          activeFvgs.splice(idx, 1);
        }
      }
    }

    // 3. `getCurrentStructure(swingsLength, false, false)` — Pivots Swing
    {
      const step = stepLeg(swingLegTracker, i, swingsLength, highs, lows);
      if (step.newPivot) {
        const pivIdx = i - swingsLength;
        if (step.pivotLow) {
          const prevLevel = swingLow.currentLevel;
          const level = lows[pivIdx];
          swingLow.lastLevel = prevLevel;
          swingLow.currentLevel = level;
          swingLow.crossed = false;
          swingLow.barIndex = pivIdx;

          trailingBottom = level;
          trailingBarIndex = pivIdx;
          trailingLastBottomIndex = pivIdx;

          if (showSwings && prevLevel !== null) {
            const lbl: SmcSwingLabel = {
              barIndex: pivIdx,
              price: level,
              tag: level < prevLevel ? "LL" : "HL",
              bias: BULLISH,
            };
            if (mode === "Present") presentSwingLowLabel = lbl;
            else historicalSwingLabels.push(lbl);
          }
        } else if (step.pivotHigh) {
          const prevLevel = swingHigh.currentLevel;
          const level = highs[pivIdx];
          swingHigh.lastLevel = prevLevel;
          swingHigh.currentLevel = level;
          swingHigh.crossed = false;
          swingHigh.barIndex = pivIdx;

          trailingTop = level;
          trailingBarIndex = pivIdx;
          trailingLastTopIndex = pivIdx;

          if (showSwings && prevLevel !== null) {
            const lbl: SmcSwingLabel = {
              barIndex: pivIdx,
              price: level,
              tag: level > prevLevel ? "HH" : "LH",
              bias: BEARISH,
            };
            if (mode === "Present") presentSwingHighLabel = lbl;
            else historicalSwingLabels.push(lbl);
          }
        }
      }
    }

    // 4. `getCurrentStructure(5, false, true)` — Pivots Internes
    {
      const step = stepLeg(internalLegTracker, i, 5, highs, lows);
      if (step.newPivot) {
        const pivIdx = i - 5;
        if (step.pivotLow) {
          internalLow.lastLevel = internalLow.currentLevel;
          internalLow.currentLevel = lows[pivIdx];
          internalLow.crossed = false;
          internalLow.barIndex = pivIdx;
        } else if (step.pivotHigh) {
          internalHigh.lastLevel = internalHigh.currentLevel;
          internalHigh.currentLevel = highs[pivIdx];
          internalHigh.crossed = false;
          internalHigh.barIndex = pivIdx;
        }
      }
    }

    // 5. `getCurrentStructure(equalHighsLowsLength, true, false)` — EQH / EQL
    if (showEqualHighsLows) {
      const step = stepLeg(equalLegTracker, i, equalHighsLowsLength, highs, lows);
      if (step.newPivot) {
        const pivIdx = i - equalHighsLowsLength;
        if (step.pivotLow) {
          const level = lows[pivIdx];
          if (
            equalLow.currentLevel !== null &&
            atrVal !== null &&
            Math.abs(equalLow.currentLevel - level) < equalHighsLowsThreshold * atrVal
          ) {
            const eq: SmcEqualHighLow = {
              startIndex: equalLow.barIndex,
              endIndex: pivIdx,
              startPrice: equalLow.currentLevel,
              endPrice: level,
              tag: "EQL",
              bias: BULLISH,
            };
            if (mode === "Present") presentEqualLow = eq;
            else historicalEquals.push(eq);
            alerts.equalLows = true;
          }
          equalLow.lastLevel = equalLow.currentLevel;
          equalLow.currentLevel = level;
          equalLow.crossed = false;
          equalLow.barIndex = pivIdx;
        } else if (step.pivotHigh) {
          const level = highs[pivIdx];
          if (
            equalHigh.currentLevel !== null &&
            atrVal !== null &&
            Math.abs(equalHigh.currentLevel - level) < equalHighsLowsThreshold * atrVal
          ) {
            const eq: SmcEqualHighLow = {
              startIndex: equalHigh.barIndex,
              endIndex: pivIdx,
              startPrice: equalHigh.currentLevel,
              endPrice: level,
              tag: "EQH",
              bias: BEARISH,
            };
            if (mode === "Present") presentEqualHigh = eq;
            else historicalEquals.push(eq);
            alerts.equalHighs = true;
          }
          equalHigh.lastLevel = equalHigh.currentLevel;
          equalHigh.currentLevel = level;
          equalHigh.crossed = false;
          equalHigh.barIndex = pivIdx;
        }
      }
    }

    // 6. `displayStructure(true)` — Structure Interne & Order Blocks Internes
    if (showInternals || showInternalOrderBlocks || showTrend) {
      const bullishBar = internalFilterConfluence
        ? h - Math.max(c, o) > Math.min(c, o - l)
        : true;
      const bearishBar = internalFilterConfluence
        ? h - Math.max(c, o) < Math.min(c, o - l)
        : true;

      const currHigh = internalHigh.currentLevel;
      const crossedUp =
        i > 0 &&
        currHigh !== null &&
        prevInternalHighLevel !== null &&
        c > currHigh &&
        closes[i - 1] <= prevInternalHighLevel;

      if (crossedUp && !internalHigh.crossed && currHigh !== swingHigh.currentLevel && bullishBar) {
        const tag: "BOS" | "CHoCH" = internalTrendBias === BEARISH ? "CHoCH" : "BOS";
        alerts.internalBullishCHoCH = tag === "CHoCH";
        alerts.internalBullishBOS = tag === "BOS";
        internalHigh.crossed = true;
        internalTrendBias = BULLISH;

        if (showInternals && matchesStructureFilter(showInternalBull, tag)) {
          const brk: SmcStructureBreak = {
            startIndex: internalHigh.barIndex,
            endIndex: i,
            price: currHigh,
            tag,
            bias: BULLISH,
            internal: true,
          };
          if (mode === "Present") presentInternalBull = brk;
          else historicalStructures.push(brk);
        }
        if (showInternalOrderBlocks) {
          storeOrderBlock(internalHigh, true, BULLISH, i);
        }
      }

      const currLow = internalLow.currentLevel;
      const crossedDown =
        i > 0 &&
        currLow !== null &&
        prevInternalLowLevel !== null &&
        c < currLow &&
        closes[i - 1] >= prevInternalLowLevel;

      if (crossedDown && !internalLow.crossed && currLow !== swingLow.currentLevel && bearishBar) {
        const tag: "BOS" | "CHoCH" = internalTrendBias === BULLISH ? "CHoCH" : "BOS";
        alerts.internalBearishCHoCH = tag === "CHoCH";
        alerts.internalBearishBOS = tag === "BOS";
        internalLow.crossed = true;
        internalTrendBias = BEARISH;

        if (showInternals && matchesStructureFilter(showInternalBear, tag)) {
          const brk: SmcStructureBreak = {
            startIndex: internalLow.barIndex,
            endIndex: i,
            price: currLow,
            tag,
            bias: BEARISH,
            internal: true,
          };
          if (mode === "Present") presentInternalBear = brk;
          else historicalStructures.push(brk);
        }
        if (showInternalOrderBlocks) {
          storeOrderBlock(internalLow, true, BEARISH, i);
        }
      }

      prevInternalHighLevel = internalHigh.currentLevel;
      prevInternalLowLevel = internalLow.currentLevel;
    }

    // 7. `displayStructure(false)` — Structure Swing & Order Blocks Swing
    if (showStructure || showSwingOrderBlocks || showHighLowSwings) {
      const currHigh = swingHigh.currentLevel;
      const crossedUp =
        i > 0 &&
        currHigh !== null &&
        prevSwingHighLevel !== null &&
        c > currHigh &&
        closes[i - 1] <= prevSwingHighLevel;

      if (crossedUp && !swingHigh.crossed) {
        const tag: "BOS" | "CHoCH" = swingTrendBias === BEARISH ? "CHoCH" : "BOS";
        alerts.swingBullishCHoCH = tag === "CHoCH";
        alerts.swingBullishBOS = tag === "BOS";
        swingHigh.crossed = true;
        swingTrendBias = BULLISH;

        if (showStructure && matchesStructureFilter(showSwingBull, tag)) {
          const brk: SmcStructureBreak = {
            startIndex: swingHigh.barIndex,
            endIndex: i,
            price: currHigh,
            tag,
            bias: BULLISH,
            internal: false,
          };
          if (mode === "Present") presentSwingBull = brk;
          else historicalStructures.push(brk);
        }
        if (showSwingOrderBlocks) {
          storeOrderBlock(swingHigh, false, BULLISH, i);
        }
      }

      const currLow = swingLow.currentLevel;
      const crossedDown =
        i > 0 &&
        currLow !== null &&
        prevSwingLowLevel !== null &&
        c < currLow &&
        closes[i - 1] >= prevSwingLowLevel;

      if (crossedDown && !swingLow.crossed) {
        const tag: "BOS" | "CHoCH" = swingTrendBias === BULLISH ? "CHoCH" : "BOS";
        alerts.swingBearishCHoCH = tag === "CHoCH";
        alerts.swingBearishBOS = tag === "BOS";
        swingLow.crossed = true;
        swingTrendBias = BEARISH;

        if (showStructure && matchesStructureFilter(showSwingBear, tag)) {
          const brk: SmcStructureBreak = {
            startIndex: swingLow.barIndex,
            endIndex: i,
            price: currLow,
            tag,
            bias: BEARISH,
            internal: false,
          };
          if (mode === "Present") presentSwingBear = brk;
          else historicalStructures.push(brk);
        }
        if (showSwingOrderBlocks) {
          storeOrderBlock(swingLow, false, BEARISH, i);
        }
      }

      prevSwingHighLevel = swingHigh.currentLevel;
      prevSwingLowLevel = swingLow.currentLevel;
    }

    // 8. Mitigation des Order Blocks (`deleteOrderBlocks`)
    const bearishMitSrc = orderBlockMitigation === "Close" ? c : h;
    const bullishMitSrc = orderBlockMitigation === "Close" ? c : l;

    if (showInternalOrderBlocks && internalOrderBlocks.length > 0) {
      for (let idx = internalOrderBlocks.length - 1; idx >= 0; idx--) {
        const ob = internalOrderBlocks[idx];
        if (ob.bias === BEARISH && bearishMitSrc > ob.top) {
          alerts.internalBearishOrderBlock = true;
          internalOrderBlocks.splice(idx, 1);
        } else if (ob.bias === BULLISH && bullishMitSrc < ob.bottom) {
          alerts.internalBullishOrderBlock = true;
          internalOrderBlocks.splice(idx, 1);
        }
      }
    }

    if (showSwingOrderBlocks && swingOrderBlocks.length > 0) {
      for (let idx = swingOrderBlocks.length - 1; idx >= 0; idx--) {
        const ob = swingOrderBlocks[idx];
        if (ob.bias === BEARISH && bearishMitSrc > ob.top) {
          alerts.swingBearishOrderBlock = true;
          swingOrderBlocks.splice(idx, 1);
        } else if (ob.bias === BULLISH && bullishMitSrc < ob.bottom) {
          alerts.swingBullishOrderBlock = true;
          swingOrderBlocks.splice(idx, 1);
        }
      }
    }

    // 9. Détection des Fair Value Gaps (`drawFairValueGaps`)
    if (showFairValueGaps && i >= 1) {
      const lastClose = closes[i - 1];
      const lastOpen = opens[i - 1];
      const barDeltaPercent = lastOpen !== 0 ? (lastClose - lastOpen) / (lastOpen * 100) : 0;
      cumAbsFvgDelta += Math.abs(barDeltaPercent);
      const threshold = fairValueGapsThreshold ? (cumAbsFvgDelta / i) * 2 : 0;

      if (i >= 2) {
        const last2High = highs[i - 2];
        const last2Low = lows[i - 2];
        const bullishFvg = l > last2High && lastClose > last2High && barDeltaPercent > threshold;
        const bearishFvg = h < last2Low && lastClose < last2Low && -barDeltaPercent > threshold;

        if (bullishFvg) {
          alerts.bullishFairValueGap = true;
          activeFvgs.unshift({
            startIndex: i - 1,
            endIndex: i + fairValueGapsExtend,
            top: l,
            mid: 0.5 * (l + last2High),
            bottom: last2High,
            bearishMitigateLevel: l,
            bias: BULLISH,
          });
        }
        if (bearishFvg) {
          alerts.bearishFairValueGap = true;
          activeFvgs.unshift({
            startIndex: i - 1,
            endIndex: i + fairValueGapsExtend,
            top: last2Low,
            mid: 0.5 * (h + last2Low),
            bottom: h,
            bearishMitigateLevel: h,
            bias: BEARISH,
          });
        }
      }
    }

    // En Pine LuxAlgo, `candleColor = internalTrend.bias == BULLISH ? swingBullishColor : swingBearishColor`
    candleBias[i] = internalTrendBias === BULLISH ? BULLISH : BEARISH;
    if (i === n - 1) {
      lastAlerts = alerts;
    }
  }

  const structures =
    mode === "Present"
      ? [presentInternalBull, presentInternalBear, presentSwingBull, presentSwingBear].filter(
          (x): x is SmcStructureBreak => x !== null,
        )
      : historicalStructures;

  const swingLabels =
    mode === "Present"
      ? [presentSwingHighLabel, presentSwingLowLabel].filter(
          (x): x is SmcSwingLabel => x !== null,
        )
      : historicalSwingLabels;

  const equalHighsLows =
    mode === "Present"
      ? [presentEqualHigh, presentEqualLow].filter((x): x is SmcEqualHighLow => x !== null)
      : historicalEquals;

  const outInternalObs: SmcOrderBlock[] = showInternalOrderBlocks
    ? internalOrderBlocks.slice(0, internalOrderBlocksSize).map(ob => ({
        barIndex: ob.barIndex,
        top: ob.top,
        bottom: ob.bottom,
        bias: ob.bias,
        internal: true,
      }))
    : [];

  const outSwingObs: SmcOrderBlock[] = showSwingOrderBlocks
    ? swingOrderBlocks.slice(0, swingOrderBlocksSize).map(ob => ({
        barIndex: ob.barIndex,
        top: ob.top,
        bottom: ob.bottom,
        bias: ob.bias,
        internal: false,
      }))
    : [];

  const outFvgs: SmcFairValueGap[] = showFairValueGaps
    ? activeFvgs.map(f => ({
        startIndex: f.startIndex,
        endIndex: f.endIndex,
        top: f.top,
        mid: f.mid,
        bottom: f.bottom,
        bias: f.bias,
      }))
    : [];

  const trailingSwings: SmcTrailingSwings | null =
    showHighLowSwings && trailingTop !== null && trailingBottom !== null
      ? {
          top: trailingTop,
          bottom: trailingBottom,
          lastTopIndex: trailingLastTopIndex,
          lastBottomIndex: trailingLastBottomIndex,
          anchorIndex: trailingBarIndex,
          topTag: swingTrendBias === BEARISH ? "Strong High" : "Weak High",
          bottomTag: swingTrendBias === BULLISH ? "Strong Low" : "Weak Low",
          swingBias: swingTrendBias,
        }
      : null;

  const premiumDiscountZones: SmcPremiumDiscountZones | null =
    showPremiumDiscountZones && trailingTop !== null && trailingBottom !== null
      ? {
          startIndex: trailingBarIndex,
          endIndex: n - 1,
          premiumTop: trailingTop,
          premiumBottom: 0.95 * trailingTop + 0.05 * trailingBottom,
          equilibriumTop: 0.525 * trailingTop + 0.475 * trailingBottom,
          equilibriumBottom: 0.525 * trailingBottom + 0.475 * trailingTop,
          equilibriumMid: 0.5 * (trailingTop + trailingBottom),
          discountTop: 0.95 * trailingBottom + 0.05 * trailingTop,
          discountBottom: trailingBottom,
        }
      : null;

  const mtfLevels: SmcMtfLevel[] = [];
  if (showDailyLevels || showWeeklyLevels || showMonthlyLevels) {
    const chartSec = detectChartGranularitySeconds(dates);
    if (showDailyLevels) {
      const lvl = computePreviousPeriodLevel(dates, highs, lows, "D", chartSec);
      if (lvl) mtfLevels.push(lvl);
    }
    if (showWeeklyLevels) {
      const lvl = computePreviousPeriodLevel(dates, highs, lows, "W", chartSec);
      if (lvl) mtfLevels.push(lvl);
    }
    if (showMonthlyLevels) {
      const lvl = computePreviousPeriodLevel(dates, highs, lows, "M", chartSec);
      if (lvl) mtfLevels.push(lvl);
    }
  }

  return {
    structures,
    swingLabels,
    equalHighsLows,
    internalOrderBlocks: outInternalObs,
    swingOrderBlocks: outSwingObs,
    fairValueGaps: outFvgs,
    trailingSwings,
    premiumDiscountZones,
    mtfLevels,
    candleBias,
    lastAlerts,
  };
}
