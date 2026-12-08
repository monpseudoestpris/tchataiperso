/**
 * Indicateurs techniques avancés fidèles à Pine Script v5 (Module Sprout).
 *
 * Implémentation TypeScript pure (100 % côté client, 0 appel API) :
 * 1. Laguerre RSI (John Ehlers / Kıvanç Özbilgiç)
 * 2. SuperTrend+ (SuperTrend ATR + filtres EMA/Volume + niveaux SL/TP1/TP2 dynamiques)
 * 3. Waddah Attar Explosion (WAE v2 avec DeadZone ATR)
 * 4. Squeeze Momentum Indicator (LazyBear / SQZMOM_LB)
 * 5. Helper de confluence combinant les 4 signaux.
 *
 * Conventions mathématiques alignées sur Pine Script v5 :
 * - Écart-type population (`ddof = 0`) pour les Bandes de Bollinger
 * - Moyenne mobile de Wilder (`ta.rma`, alpha = 1 / length) pour l'ATR et la DeadZone
 * - Régression linéaire glissante (`ta.linreg`) par produit scalaire pondéré
 */

import type { Num } from "./indicators";

// ==============================================================================
// UTILITAIRES COMMUNS (TRUE RANGE, RMA DE WILDER, EMA, STDEV POP, LINREG)
// ==============================================================================

export function trueRange(highs: number[], lows: number[], closes: number[]): number[] {
  const n = Math.min(highs.length, lows.length, closes.length);
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const tr1 = highs[i] - lows[i];
    if (i === 0) {
      out[i] = tr1;
    } else {
      const prevClose = closes[i - 1];
      const tr2 = Math.abs(highs[i] - prevClose);
      const tr3 = Math.abs(lows[i] - prevClose);
      out[i] = Math.max(tr1, tr2, tr3);
    }
  }
  return out;
}

/**
 * Moyenne mobile de Wilder (RMA / `ta.rma` Pine Script).
 * Équivalent exact à `series.ewm(alpha=1/length, adjust=False, min_periods=length).mean()`.
 */
export function wilderRma(values: readonly Num[], length: number): Num[] {
  const n = values.length;
  const out: Num[] = new Array(n).fill(null);
  if (length <= 0 || n === 0) return out;

  const alpha = 1 / length;
  let emaVal = 0;
  let validCount = 0;

  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (v == null || !Number.isFinite(v)) continue;
    if (validCount === 0) {
      emaVal = v;
    } else {
      emaVal = alpha * v + (1 - alpha) * emaVal;
    }
    validCount += 1;
    if (validCount >= length) {
      out[i] = emaVal;
    }
  }
  return out;
}

/**
 * EMA récursive amorcée dès la première barre (`ewm(span=length, adjust=False).mean()`).
 */
export function emaRecursive(values: readonly number[], span: number): Num[] {
  const n = values.length;
  const out: Num[] = new Array(n).fill(null);
  if (span <= 0 || n === 0) return out;

  const alpha = 2 / (span + 1);
  let emaVal = 0;
  let started = false;

  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    if (!started) {
      emaVal = v;
      started = true;
    } else {
      emaVal = alpha * v + (1 - alpha) * emaVal;
    }
    out[i] = emaVal;
  }
  return out;
}

function rollingMean(values: readonly number[], length: number): Num[] {
  const n = values.length;
  const out: Num[] = new Array(n).fill(null);
  if (length <= 0 || n < length) return out;

  // Somme directe par fenêtre (évite l'annulation catastrophique IEEE-754 d'une somme glissante).
  for (let i = length - 1; i < n; i++) {
    let sum = 0;
    let ok = true;
    for (let j = i - length + 1; j <= i; j++) {
      const v = values[j];
      if (!Number.isFinite(v)) {
        ok = false;
        break;
      }
      sum += v;
    }
    if (ok) {
      out[i] = sum / length;
    }
  }
  return out;
}

/**
 * Écart-type glissant de population (`ddof = 0`, sémantique `ta.stdev` de Pine Script).
 */
export function rollingStdevPop(values: readonly number[], length: number): Num[] {
  const n = values.length;
  const out: Num[] = new Array(n).fill(null);
  if (length <= 0 || n < length) return out;

  for (let i = length - 1; i < n; i++) {
    let sum = 0;
    let ok = true;
    for (let j = i - length + 1; j <= i; j++) {
      const v = values[j];
      if (!Number.isFinite(v)) {
        ok = false;
        break;
      }
      sum += v;
    }
    if (!ok) continue;
    const mean = sum / length;
    let sqSum = 0;
    for (let j = i - length + 1; j <= i; j++) {
      const d = values[j] - mean;
      sqSum += d * d;
    }
    out[i] = Math.sqrt(sqSum / length);
  }
  return out;
}

/**
 * Régression linéaire glissante (`ta.linreg(series, length, offset)` de Pine Script).
 */
export function linreg(values: readonly Num[], length: number, offset = 0): Num[] {
  const n = values.length;
  const out: Num[] = new Array(n).fill(null);
  if (length <= 1 || n < length) return out;

  const xMean = (length - 1) / 2;
  let denom = 0;
  for (let k = 0; k < length; k++) {
    const xc = k - xMean;
    denom += xc * xc;
  }
  const xEval = length - 1 - offset - xMean;
  const weights = new Float64Array(length);
  for (let k = 0; k < length; k++) {
    weights[k] = 1 / length + ((k - xMean) * xEval) / denom;
  }

  for (let i = length - 1; i < n; i++) {
    let acc = 0;
    let ok = true;
    const base = i - length + 1;
    for (let k = 0; k < length; k++) {
      const v = values[base + k];
      if (v == null || !Number.isFinite(v)) {
        ok = false;
        break;
      }
      acc += v * weights[k];
    }
    if (ok) out[i] = acc;
  }
  return out;
}

// ==============================================================================
// 1. LAGUERRE RSI (John Ehlers / Kıvanç Özbilgiç)
// ==============================================================================

export type LaguerreRsiResult = {
  larsi: Num[];
  buy: boolean[];
  sell: boolean[];
};

export function laguerreRsi(
  closes: readonly number[],
  alpha = 0.2,
  oversold = 20,
  overbought = 80,
): LaguerreRsiResult {
  const n = closes.length;
  const larsi: Num[] = new Array(n).fill(null);
  const buy = new Array<boolean>(n).fill(false);
  const sell = new Array<boolean>(n).fill(false);
  if (n === 0 || !(alpha > 0 && alpha <= 1)) {
    return { larsi, buy, sell };
  }

  const gamma = 1 - alpha;
  let l0 = 0;
  let l1 = 0;
  let l2 = 0;
  let l3 = 0;

  for (let i = 0; i < n; i++) {
    const price = closes[i];
    if (!Number.isFinite(price)) continue;

    const prevL0 = l0;
    const prevL1 = l1;
    const prevL2 = l2;
    const prevL3 = l3;

    l0 = (1 - gamma) * price + gamma * prevL0;
    l1 = -gamma * l0 + prevL0 + gamma * prevL1;
    l2 = -gamma * l1 + prevL1 + gamma * prevL2;
    l3 = -gamma * l2 + prevL2 + gamma * prevL3;

    let cu = 0;
    let cd = 0;
    if (l0 > l1) cu += l0 - l1;
    else cd += l1 - l0;
    if (l1 > l2) cu += l1 - l2;
    else cd += l2 - l1;
    if (l2 > l3) cu += l2 - l3;
    else cd += l3 - l2;

    const denom = cu + cd;
    larsi[i] = denom === 0 ? 0 : (cu / denom) * 100;

    if (i > 0) {
      const prev = larsi[i - 1];
      const cur = larsi[i];
      if (prev != null && cur != null) {
        buy[i] = prev <= oversold && cur > oversold;
        sell[i] = prev >= overbought && cur < overbought;
      }
    }
  }

  return { larsi, buy, sell };
}

// ==============================================================================
// 2. SUPERTREND+ (SUPERTREND ATR + FILTRES EMA/VOLUME + GESTION TP/SL)
// ==============================================================================

export type SupertrendPlusOptions = {
  atrPeriod?: number;
  multiplier?: number;
  emaPeriod?: number;
  volMaPeriod?: number;
  useEmaFilter?: boolean;
  useVolFilter?: boolean;
  tp1Mult?: number;
  tp2Mult?: number;
};

export type SupertrendPlusResult = {
  supertrend: Num[];
  direction: (1 | -1 | null)[];
  ema: Num[];
  buy: boolean[];
  sell: boolean[];
  sl: Num[];
  tp1: Num[];
  tp2: Num[];
};

export function supertrendPlus(
  highs: number[],
  lows: number[],
  closes: number[],
  volumes: number[] = [],
  options: SupertrendPlusOptions = {},
): SupertrendPlusResult {
  const {
    atrPeriod = 10,
    multiplier = 3.0,
    emaPeriod = 200,
    volMaPeriod = 20,
    useEmaFilter = true,
    useVolFilter = false,
    tp1Mult = 1.5,
    tp2Mult = 3.0,
  } = options;

  const n = Math.min(highs.length, lows.length, closes.length);
  const stLine: Num[] = new Array(n).fill(null);
  const direction: (1 | -1 | null)[] = new Array(n).fill(null);
  const buy = new Array<boolean>(n).fill(false);
  const sell = new Array<boolean>(n).fill(false);
  const sl: Num[] = new Array(n).fill(null);
  const tp1: Num[] = new Array(n).fill(null);
  const tp2: Num[] = new Array(n).fill(null);

  if (n === 0 || atrPeriod <= 0 || multiplier <= 0) {
    return { supertrend: stLine, direction, ema: new Array(n).fill(null), buy, sell, sl, tp1, tp2 };
  }

  const tr = trueRange(highs, lows, closes);
  const atr = wilderRma(tr, atrPeriod);
  const upperBand: Num[] = new Array(n).fill(null);
  const lowerBand: Num[] = new Array(n).fill(null);

  for (let i = 0; i < n; i++) {
    const a = atr[i];
    const c = closes[i];
    if (a == null || !Number.isFinite(c)) continue;

    const hl2 = (highs[i] + lows[i]) / 2;
    const upperBasic = hl2 + multiplier * a;
    const lowerBasic = hl2 - multiplier * a;

    if (i === 0 || upperBand[i - 1] == null || lowerBand[i - 1] == null) {
      upperBand[i] = upperBasic;
      lowerBand[i] = lowerBasic;
      direction[i] = 1;
      stLine[i] = lowerBasic;
      continue;
    }

    const prevUpper = upperBand[i - 1]!;
    const prevLower = lowerBand[i - 1]!;
    const prevClose = closes[i - 1];

    upperBand[i] = upperBasic < prevUpper || prevClose > prevUpper ? upperBasic : prevUpper;
    lowerBand[i] = lowerBasic > prevLower || prevClose < prevLower ? lowerBasic : prevLower;

    const prevDir = direction[i - 1] ?? 1;
    let curDir: 1 | -1 = prevDir;
    if (prevDir === -1 && c > prevUpper) curDir = 1;
    else if (prevDir === 1 && c < prevLower) curDir = -1;

    direction[i] = curDir;
    stLine[i] = curDir === 1 ? lowerBand[i] : upperBand[i];
  }

  const emaFilter = emaRecursive(closes.slice(0, n), Math.max(1, Math.round(emaPeriod)));
  const volSma =
    useVolFilter && volumes.length >= n
      ? rollingMean(volumes.slice(0, n), Math.max(1, Math.round(volMaPeriod)))
      : new Array<Num>(n).fill(null);

  for (let i = 1; i < n; i++) {
    const rawBuy = direction[i] === 1 && direction[i - 1] === -1;
    const rawSell = direction[i] === -1 && direction[i - 1] === 1;
    if (!rawBuy && !rawSell) continue;

    const emaVal = emaFilter[i];
    const condEmaBuy = !useEmaFilter || (emaVal != null && closes[i] > emaVal);
    const condEmaSell = !useEmaFilter || (emaVal != null && closes[i] < emaVal);
    const condVol =
      !useVolFilter || (volSma[i] != null && i < volumes.length && volumes[i] > volSma[i]!);

    const isBuy = rawBuy && condEmaBuy && condVol;
    const isSell = rawSell && condEmaSell && condVol;
    buy[i] = isBuy;
    sell[i] = isSell;

    const a = atr[i];
    if (isBuy) {
      sl[i] = stLine[i];
      if (a != null) {
        tp1[i] = closes[i] + tp1Mult * a;
        tp2[i] = closes[i] + tp2Mult * a;
      }
    } else if (isSell) {
      sl[i] = stLine[i];
      if (a != null) {
        tp1[i] = closes[i] - tp1Mult * a;
        tp2[i] = closes[i] - tp2Mult * a;
      }
    }
  }

  return { supertrend: stLine, direction, ema: emaFilter, buy, sell, sl, tp1, tp2 };
}

// ==============================================================================
// 3. WADDAH ATTAR EXPLOSION (WAE v2)
// ==============================================================================

export type WaeOptions = {
  sensitivity?: number;
  fastLength?: number;
  slowLength?: number;
  channelLength?: number;
  mult?: number;
  deadzoneAtrLen?: number;
  deadzoneMult?: number;
};

export type WaeResult = {
  trendUp: number[];
  trendDown: number[];
  explosion: Num[];
  deadzone: Num[];
  buy: boolean[];
  sell: boolean[];
};

export function waddahAttarExplosion(
  highs: number[],
  lows: number[],
  closes: number[],
  options: WaeOptions = {},
): WaeResult {
  const {
    sensitivity = 150,
    fastLength = 20,
    slowLength = 40,
    channelLength = 20,
    mult = 2.0,
    deadzoneAtrLen = 100,
    deadzoneMult = 3.7,
  } = options;

  const n = Math.min(highs.length, lows.length, closes.length);
  const trendUp = new Array<number>(n).fill(0);
  const trendDown = new Array<number>(n).fill(0);
  const explosion: Num[] = new Array(n).fill(null);
  const deadzone: Num[] = new Array(n).fill(null);
  const buy = new Array<boolean>(n).fill(false);
  const sell = new Array<boolean>(n).fill(false);
  if (n === 0) return { trendUp, trendDown, explosion, deadzone, buy, sell };

  const cSlice = closes.slice(0, n);
  const emaFast = emaRecursive(cSlice, fastLength);
  const emaSlow = emaRecursive(cSlice, slowLength);
  const macdVals: Num[] = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    if (emaFast[i] != null && emaSlow[i] != null) {
      macdVals[i] = emaFast[i]! - emaSlow[i]!;
    }
  }

  for (let i = 1; i < n; i++) {
    const cur = macdVals[i];
    const prev = macdVals[i - 1];
    if (cur != null && prev != null) {
      const t1 = (cur - prev) * sensitivity;
      if (t1 >= 0) {
        trendUp[i] = t1;
        trendDown[i] = 0;
      } else {
        trendUp[i] = 0;
        trendDown[i] = -t1;
      }
    }
  }

  const stdev = rollingStdevPop(cSlice, channelLength);
  for (let i = 0; i < n; i++) {
    explosion[i] = stdev[i] != null ? 2 * mult * stdev[i]! : null;
  }

  const tr = trueRange(highs, lows, closes);
  const dzRma = wilderRma(tr, deadzoneAtrLen);
  for (let i = 0; i < n; i++) {
    deadzone[i] = dzRma[i] != null ? dzRma[i]! * deadzoneMult : null;
  }

  for (let i = 1; i < n; i++) {
    const exp = explosion[i];
    const dz = deadzone[i];
    if (exp == null || dz == null) continue;
    buy[i] = trendUp[i] > exp && trendUp[i] > dz && trendUp[i] > trendUp[i - 1];
    sell[i] = trendDown[i] > exp && trendDown[i] > dz && trendDown[i] > trendDown[i - 1];
  }

  return { trendUp, trendDown, explosion, deadzone, buy, sell };
}

// ==============================================================================
// 4. SQUEEZE MOMENTUM INDICATOR (LAZYBEAR / SQZMOM_LB)
// ==============================================================================

export type SqueezeMomentumOptions = {
  bbLength?: number;
  bbMult?: number;
  kcLength?: number;
  kcMult?: number;
  useTrueRange?: boolean;
  strictLazybear?: boolean;
};

export type SqueezeBarColor = "lime" | "green" | "red" | "maroon";
export type SqueezeDotColor = "blue" | "black" | "gray";

export type SqueezeMomentumResult = {
  val: Num[];
  sqzOn: boolean[];
  sqzOff: boolean[];
  noSqz: boolean[];
  bcolor: SqueezeBarColor[];
  scolor: SqueezeDotColor[];
  buy: boolean[];
  sell: boolean[];
};

export function squeezeMomentumLazybear(
  highs: number[],
  lows: number[],
  closes: number[],
  options: SqueezeMomentumOptions = {},
): SqueezeMomentumResult {
  const {
    bbLength = 20,
    bbMult = 2.0,
    kcLength = 20,
    kcMult = 1.5,
    useTrueRange = true,
    strictLazybear = true,
  } = options;

  const n = Math.min(highs.length, lows.length, closes.length);
  const sqzOn = new Array<boolean>(n).fill(false);
  const sqzOff = new Array<boolean>(n).fill(false);
  const noSqz = new Array<boolean>(n).fill(true);
  const bcolor = new Array<SqueezeBarColor>(n).fill("maroon");
  const scolor = new Array<SqueezeDotColor>(n).fill("blue");
  const buy = new Array<boolean>(n).fill(false);
  const sell = new Array<boolean>(n).fill(false);

  if (n === 0 || bbLength <= 0 || kcLength <= 1) {
    return { val: new Array(n).fill(null), sqzOn, sqzOff, noSqz, bcolor, scolor, buy, sell };
  }

  const cSlice = closes.slice(0, n);
  const basis = rollingMean(cSlice, bbLength);
  const bbFactor = strictLazybear ? kcMult : bbMult;
  const bbStd = rollingStdevPop(cSlice, bbLength);

  const ma = rollingMean(cSlice, kcLength);
  const barRange = useTrueRange
    ? trueRange(highs, lows, closes)
    : Array.from({ length: n }, (_, i) => highs[i] - lows[i]);
  const rangeMa = rollingMean(barRange, kcLength);

  const delta: Num[] = new Array(n).fill(null);

  for (let i = 0; i < n; i++) {
    const b = basis[i];
    const sd = bbStd[i];
    const m = ma[i];
    const rm = rangeMa[i];

    if (b != null && sd != null && m != null && rm != null) {
      const dev = bbFactor * sd;
      const upperBb = b + dev;
      const lowerBb = b - dev;
      const upperKc = m + rm * kcMult;
      const lowerKc = m - rm * kcMult;

      const on = lowerBb > lowerKc && upperBb < upperKc;
      const off = lowerBb < lowerKc && upperBb > upperKc;
      sqzOn[i] = on;
      sqzOff[i] = off;
      noSqz[i] = !on && !off;
    }

    if (i >= kcLength - 1 && m != null) {
      let hh = -Infinity;
      let ll = Infinity;
      for (let j = i - kcLength + 1; j <= i; j++) {
        if (highs[j] > hh) hh = highs[j];
        if (lows[j] < ll) ll = lows[j];
      }
      const donchianMid = (hh + ll) / 2;
      const baseline = (donchianMid + m) / 2;
      delta[i] = closes[i] - baseline;
    }
  }

  const val = linreg(delta, kcLength, 0);

  for (let i = 0; i < n; i++) {
    const v = val[i];
    const prev = i > 0 && val[i - 1] != null ? val[i - 1]! : 0;

    if (v != null && v > 0) {
      bcolor[i] = v > prev ? "lime" : "green";
    } else if (v != null) {
      bcolor[i] = v < prev ? "red" : "maroon";
    } else {
      bcolor[i] = "maroon";
    }

    scolor[i] = noSqz[i] ? "blue" : sqzOn[i] ? "black" : "gray";

    if (v != null) {
      buy[i] = sqzOff[i] && v > 0 && v > prev;
      sell[i] = sqzOff[i] && v < 0 && v < prev;
    }
  }

  return { val, sqzOn, sqzOff, noSqz, bcolor, scolor, buy, sell };
}

// ==============================================================================
// 5. CONFLUENCE DES QUATRE INDICATEURS
// ==============================================================================

export function buildConfluenceSignals(
  highs: number[],
  lows: number[],
  closes: number[],
  volumes: number[] = [],
) {
  const larsi = laguerreRsi(closes, 0.2, 20, 80);
  const st = supertrendPlus(highs, lows, closes, volumes, {
    atrPeriod: 10,
    multiplier: 3.0,
    emaPeriod: 200,
  });
  const wae = waddahAttarExplosion(highs, lows, closes, { sensitivity: 150 });
  const sqz = squeezeMomentumLazybear(highs, lows, closes);

  const n = Math.min(highs.length, lows.length, closes.length);
  const confluenceLong = new Array<boolean>(n).fill(false);
  const confluenceShort = new Array<boolean>(n).fill(false);

  for (let i = 0; i < n; i++) {
    confluenceLong[i] = st.direction[i] === 1 && larsi.buy[i] && wae.buy[i] && sqz.buy[i];
    confluenceShort[i] = st.direction[i] === -1 && larsi.sell[i] && wae.sell[i] && sqz.sell[i];
  }

  return { larsi, st, wae, sqz, confluenceLong, confluenceShort };
}

// ==============================================================================
// 6. SUPPORT RESISTANCE CHANNELS (SRchannel — © LonesomeTheBlue, Pine Script v6)
// ==============================================================================

export type SrPivotSource = "High/Low" | "Close/Open";
export type SrChannelType = "resistance" | "support" | "in_channel";

export interface SupportResistanceChannelsOptions {
  prd?: number;
  ppsrc?: SrPivotSource;
  channelW?: number;
  minStrength?: number;
  maxNumSr?: number;
  loopback?: number;
}

export interface SrChannelZone {
  rank: number;
  type: SrChannelType;
  top: number;
  bottom: number;
  mid: number;
  strength: number;
  distFromClosePct: number;
}

export interface SupportResistanceChannelsResult {
  pivotHigh: Num[];
  pivotLow: Num[];
  cwidth: Num[];
  inChannel: boolean[];
  resistanceBroken: boolean[];
  supportBroken: boolean[];
  activeChannels: SrChannelZone[];
  /** Bornes [top, bottom, strength, type] des maxNumSr canaux à la dernière bougie (triés par force) */
  srHighs: Array<Num[]>;
  srLows: Array<Num[]>;
  srStrengths: Array<Num[]>;
}

/**
 * Support Resistance Channels (SRchannel) — © LonesomeTheBlue (Pine Script v6).
 *
 * 1. Détecte Pivot Highs / Pivot Lows sur fenêtre symétrique `prd` (zéro look-ahead).
 * 2. Conserve les pivots actifs dans la fenêtre `loopback`.
 * 3. Regroupe les pivots proches dans une largeur max `cwidth` (% de l'amplitude sur 300 bougies).
 * 4. Calcule la force : +20 par pivot inclus, +1 par bougie du `loopback` touchant le canal.
 * 5. Sélectionne gloutonnement jusqu'à `maxNumSr` canaux non chevauchants les plus forts.
 * 6. Détecte les cassures `resistanceBroken` / `supportBroken` uniquement hors de tout canal actif.
 */
export function supportResistanceChannels(
  opens: number[],
  highs: number[],
  lows: number[],
  closes: number[],
  options: SupportResistanceChannelsOptions = {},
): SupportResistanceChannelsResult {
  const prd = Math.max(4, Math.min(30, Math.round(options.prd ?? 10)));
  const ppsrc: SrPivotSource = options.ppsrc === "Close/Open" ? "Close/Open" : "High/Low";
  const channelW = Math.max(1, Math.min(8, Number(options.channelW ?? 5)));
  const minStrength = Math.max(1, Math.round(options.minStrength ?? 1));
  const maxNumSr = Math.max(1, Math.min(10, Math.round(options.maxNumSr ?? 6)));
  const loopback = Math.max(100, Math.min(400, Math.round(options.loopback ?? 290)));

  const n = Math.min(highs.length, lows.length, closes.length);
  const pivotHigh: Num[] = new Array(n).fill(null);
  const pivotLow: Num[] = new Array(n).fill(null);
  const cwidth: Num[] = new Array(n).fill(null);
  const inChannel = new Array<boolean>(n).fill(false);
  const resistanceBroken = new Array<boolean>(n).fill(false);
  const supportBroken = new Array<boolean>(n).fill(false);
  const srHighs: Array<Num[]> = Array.from({ length: maxNumSr }, () => new Array(n).fill(null));
  const srLows: Array<Num[]> = Array.from({ length: maxNumSr }, () => new Array(n).fill(null));
  const srStrengths: Array<Num[]> = Array.from({ length: maxNumSr }, () => new Array(n).fill(null));

  if (n === 0) {
    return {
      pivotHigh,
      pivotLow,
      cwidth,
      inChannel,
      resistanceBroken,
      supportBroken,
      activeChannels: [],
      srHighs,
      srLows,
      srStrengths,
    };
  }

  // Sources des pivots
  const srcHigh = new Float64Array(n);
  const srcLow = new Float64Array(n);
  if (ppsrc === "Close/Open" && opens.length >= n) {
    for (let i = 0; i < n; i++) {
      srcHigh[i] = Math.max(closes[i], opens[i]);
      srcLow[i] = Math.min(closes[i], opens[i]);
    }
  } else {
    for (let i = 0; i < n; i++) {
      srcHigh[i] = highs[i];
      srcLow[i] = lows[i];
    }
  }

  // 1. Détection des Pivot Highs / Pivot Lows (confirmés sur la bougie i = center + prd)
  for (let i = 2 * prd; i < n; i++) {
    const center = i - prd;
    const valH = srcHigh[center];
    const valL = srcLow[center];

    if (Number.isFinite(valH)) {
      let isPh = true;
      for (let j = center - prd; j < center; j++) {
        if (!Number.isFinite(srcHigh[j]) || srcHigh[j] > valH) {
          isPh = false;
          break;
        }
      }
      if (isPh) {
        for (let j = center + 1; j <= i; j++) {
          if (!Number.isFinite(srcHigh[j]) || srcHigh[j] >= valH) {
            isPh = false;
            break;
          }
        }
      }
      if (isPh) pivotHigh[i] = valH;
    }

    if (Number.isFinite(valL)) {
      let isPl = true;
      for (let j = center - prd; j < center; j++) {
        if (!Number.isFinite(srcLow[j]) || srcLow[j] < valL) {
          isPl = false;
          break;
        }
      }
      if (isPl) {
        for (let j = center + 1; j <= i; j++) {
          if (!Number.isFinite(srcLow[j]) || srcLow[j] <= valL) {
            isPl = false;
            break;
          }
        }
      }
      if (isPl) pivotLow[i] = valL;
    }
  }

  // 2. Largeur maximale de canal sur 300 bougies (repli gracieux si la fenêtre chargée a < 300 bougies)
  const rangeWin = Math.min(300, Math.max(2 * prd + 1, n));
  const minPeriods = n >= 300 ? 300 : Math.min(rangeWin, Math.max(2 * prd + 1, Math.floor(n * 0.4)));
  for (let i = minPeriods - 1; i < n; i++) {
    const start = Math.max(0, i - rangeWin + 1);
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = start; j <= i; j++) {
      if (highs[j] > hh) hh = highs[j];
      if (lows[j] < ll) ll = lows[j];
    }
    if (Number.isFinite(hh) && Number.isFinite(ll) && hh >= ll) {
      cwidth[i] = (hh - ll) * (channelW / 100);
    }
  }

  // 3. Noyau bar-by-bar de LonesomeTheBlue
  const pivotVals: number[] = [];
  const pivotLocs: number[] = [];
  const currHi = new Float64Array(10);
  const currLo = new Float64Array(10);
  const currSt = new Float64Array(10);
  const minStrengthScore = minStrength * 20;

  for (let i = 0; i < n; i++) {
    const phVal = pivotHigh[i];
    const plVal = pivotLow[i];

    if (phVal != null || plVal != null) {
      // Priorité à ph si ph et pl coïncident, comme en Pine Script
      const newVal = phVal != null ? phVal : plVal!;
      pivotVals.unshift(newVal);
      pivotLocs.unshift(i);

      while (pivotLocs.length > 0 && i - pivotLocs[pivotLocs.length - 1] > loopback) {
        pivotVals.pop();
        pivotLocs.pop();
      }

      const cw = cwidth[i];
      const numPivots = pivotVals.length;
      if (cw != null && Number.isFinite(cw) && numPivots > 0) {
        const candStren = new Float64Array(numPivots);
        const candHi = new Float64Array(numPivots);
        const candLo = new Float64Array(numPivots);

        // Regroupement des pivots dans la largeur max cwidth
        for (let x = 0; x < numPivots; x++) {
          let lo = pivotVals[x];
          let hi = lo;
          let numpp = 0;
          for (let y = 0; y < numPivots; y++) {
            const cpp = pivotVals[y];
            const wdth = cpp <= hi ? hi - cpp : cpp - lo;
            if (wdth <= cw) {
              if (cpp <= hi) {
                if (cpp < lo) lo = cpp;
              } else if (cpp > hi) {
                hi = cpp;
              }
              numpp += 20;
            }
          }
          candStren[x] = numpp;
          candHi[x] = hi;
          candLo[x] = lo;
        }

        // Ajout des touches High/Low sur la fenêtre loopback
        const maxY = i >= loopback ? loopback : i;
        for (let x = 0; x < numPivots; x++) {
          const hLvl = candHi[x];
          const lLvl = candLo[x];
          let touches = 0;
          for (let y = 0; y <= maxY; y++) {
            const idxBar = i - y;
            const hBar = highs[idxBar];
            const lBar = lows[idxBar];
            if ((lLvl <= hBar && hBar <= hLvl) || (lLvl <= lBar && lBar <= hLvl)) {
              touches += 1;
            }
          }
          candStren[x] += touches;
        }

        // Sélection gloutonne des 10 canaux non chevauchants les plus forts
        currHi.fill(0);
        currLo.fill(0);
        currSt.fill(0);

        let srcIdx = 0;
        for (let iter = 0; iter < numPivots; iter++) {
          let stv = -1;
          let stl = -1;
          for (let y = 0; y < numPivots; y++) {
            if (candStren[y] > stv && candStren[y] >= minStrengthScore) {
              stv = candStren[y];
              stl = y;
            }
          }
          if (stl >= 0) {
            const hh = candHi[stl];
            const ll = candLo[stl];
            currHi[srcIdx] = hh;
            currLo[srcIdx] = ll;
            currSt[srcIdx] = stv;

            for (let y = 0; y < numPivots; y++) {
              if (
                (ll <= candHi[y] && candHi[y] <= hh) ||
                (ll <= candLo[y] && candLo[y] <= hh)
              ) {
                candStren[y] = -1;
              }
            }
            srcIdx += 1;
            if (srcIdx >= 10) break;
          } else {
            break;
          }
        }
      }
    }

    const cNow = closes[i];
    let notInChannel = true;
    for (let k = 0; k < maxNumSr; k++) {
      if (currHi[k] !== 0) {
        srHighs[k][i] = currHi[k];
        srLows[k][i] = currLo[k];
        srStrengths[k][i] = currSt[k];
        if (currLo[k] <= cNow && cNow <= currHi[k]) {
          notInChannel = false;
        }
      }
    }
    inChannel[i] = !notInChannel;

    if (notInChannel && i > 0) {
      const cPrev = closes[i - 1];
      for (let k = 0; k < maxNumSr; k++) {
        if (currHi[k] !== 0) {
          if (cPrev <= currHi[k] && cNow > currHi[k]) {
            resistanceBroken[i] = true;
          }
          if (cPrev >= currLo[k] && cNow < currLo[k]) {
            supportBroken[i] = true;
          }
        }
      }
    }
  }

  // Extraction des canaux actifs sur la dernière bougie
  const lastClose = closes[n - 1];
  const activeChannels: SrChannelZone[] = [];
  for (let k = 0; k < maxNumSr; k++) {
    const top = srHighs[k][n - 1];
    const bottom = srLows[k][n - 1];
    const strength = srStrengths[k][n - 1];
    if (top != null && bottom != null && strength != null) {
      const type: SrChannelType =
        top > lastClose && bottom > lastClose
          ? "resistance"
          : top < lastClose && bottom < lastClose
            ? "support"
            : "in_channel";
      const mid = (top + bottom) / 2;
      const distFromClosePct =
        lastClose !== 0 ? Math.round(((mid - lastClose) / lastClose) * 10000) / 100 : 0;
      activeChannels.push({
        rank: k + 1,
        type,
        top,
        bottom,
        mid,
        strength,
        distFromClosePct,
      });
    }
  }
  activeChannels.sort((a, b) => b.top - a.top);

  return {
    pivotHigh,
    pivotLow,
    cwidth,
    inChannel,
    resistanceBroken,
    supportBroken,
    activeChannels,
    srHighs,
    srLows,
    srStrengths,
  };
}
