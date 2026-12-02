/**
 * Canaux techniques de volatilité, suivi de tendance et régression (Module Sprout).
 *
 * Implémentation TypeScript pure (100 % côté client, 0 appel API) :
 * 1. Canaux de Keltner (Keltner Channels — EMA/SMA + ATR de Wilder)
 * 2. Canal de Donchian (Donchian Channels — Plus Haut / Médiane / Plus Bas + cassures)
 * 3. Standard Deviation Channel (Régression linéaire OLS ± kσ + ±1σ + Pearson R)
 * 4. Log Regression Channel (Régression linéaire sur ln(close) reprojetée par exp)
 */

import type { Num } from "./indicators";
import { emaRecursive, trueRange, wilderRma } from "./indicators-pro";

// ==============================================================================
// UTILITAIRES INTERNES (SMA GLISSANTE & RÉGRESSION OLS)
// ==============================================================================

function rollingSma(values: readonly number[], length: number): Num[] {
  const n = values.length;
  const p = Math.max(1, Math.round(length));
  const out: Num[] = new Array(n).fill(null);
  if (n < p) return out;

  let sum = 0;
  let invalid = 0;
  for (let i = 0; i < n; i++) {
    const cur = values[i];
    if (Number.isFinite(cur)) sum += cur;
    else invalid += 1;

    if (i >= p) {
      const old = values[i - p];
      if (Number.isFinite(old)) sum -= old;
      else invalid -= 1;
    }
    if (i >= p - 1 && invalid === 0) {
      out[i] = sum / p;
    }
  }
  return out;
}

type OlsFit = {
  slope: number;
  intercept: number;
  stdDev: number;
  pearsonR: number;
};

/**
 * Régression linéaire par moindres carrés ordinaires (OLS) sur des couples (x, y).
 * Écart-type population (`ddof = 0`) des résidus, aligné sur TradingView.
 */
function computeOlsRegression(xs: readonly number[], ys: readonly number[]): OlsFit | null {
  const m = Math.min(xs.length, ys.length);
  if (m < 2) return null;

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < m; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / m;
  const meanY = sumY / m;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < m; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  if (sxx <= 0) return null;

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  let ssRes = 0;
  for (let i = 0; i < m; i++) {
    const resid = ys[i] - (intercept + slope * xs[i]);
    ssRes += resid * resid;
  }
  const stdDev = Math.sqrt(ssRes / m);
  const denom = Math.sqrt(sxx * syy);
  const pearsonR = denom > 0 ? Math.max(-1, Math.min(1, sxy / denom)) : 0;

  return { slope, intercept, stdDev, pearsonR };
}

// ==============================================================================
// 1. CANAUX DE KELTNER (KELTNER CHANNELS)
// ==============================================================================

export type KeltnerOptions = {
  period?: number;
  atrPeriod?: number;
  mult?: number;
  useEma?: boolean;
};

export type KeltnerResult = {
  upper: Num[];
  mid: Num[];
  lower: Num[];
  atr: Num[];
};

export function keltnerChannels(
  highs: number[],
  lows: number[],
  closes: number[],
  opts: KeltnerOptions = {},
): KeltnerResult {
  const n = Math.min(highs.length, lows.length, closes.length);
  const period = Math.max(2, Math.round(opts.period ?? 20));
  const atrPeriod = Math.max(2, Math.round(opts.atrPeriod ?? 10));
  const mult = Math.max(0.1, opts.mult ?? 2.0);
  const useEma = opts.useEma ?? true;

  const upper: Num[] = new Array(n).fill(null);
  const lower: Num[] = new Array(n).fill(null);
  if (n === 0) return { upper, mid: [], lower, atr: [] };

  const sliceCloses = closes.length === n ? closes : closes.slice(0, n);
  const mid = useEma ? emaRecursive(sliceCloses, period) : rollingSma(sliceCloses, period);
  const tr = trueRange(highs, lows, closes);
  const atr = wilderRma(tr, atrPeriod);

  for (let i = 0; i < n; i++) {
    const m = mid[i];
    const a = atr[i];
    if (m != null && a != null && Number.isFinite(m) && Number.isFinite(a)) {
      upper[i] = m + mult * a;
      lower[i] = m - mult * a;
    }
  }

  return { upper, mid, lower, atr };
}

// ==============================================================================
// 2. CANAL DE DONCHIAN (DONCHIAN CHANNELS)
// ==============================================================================

export type DonchianResult = {
  upper: Num[];
  mid: Num[];
  lower: Num[];
  breakoutUp: boolean[];
  breakoutDown: boolean[];
};

export function donchianChannels(
  highs: number[],
  lows: number[],
  closes: number[],
  period = 20,
): DonchianResult {
  const n = Math.min(highs.length, lows.length, closes.length);
  const p = Math.max(2, Math.round(period));

  const upper: Num[] = new Array(n).fill(null);
  const mid: Num[] = new Array(n).fill(null);
  const lower: Num[] = new Array(n).fill(null);
  const breakoutUp: boolean[] = new Array(n).fill(false);
  const breakoutDown: boolean[] = new Array(n).fill(false);

  if (n < p) return { upper, mid, lower, breakoutUp, breakoutDown };

  let wasBreakingUp = false;
  let wasBreakingDown = false;

  for (let i = p - 1; i < n; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    let valid = true;
    for (let k = i - p + 1; k <= i; k++) {
      const h = highs[k];
      const l = lows[k];
      if (!Number.isFinite(h) || !Number.isFinite(l)) {
        valid = false;
        break;
      }
      if (h > hi) hi = h;
      if (l < lo) lo = l;
    }
    if (!valid) continue;

    upper[i] = hi;
    lower[i] = lo;
    mid[i] = (hi + lo) / 2;

    // Détection de cassure sans look-ahead (comparaison aux bornes de la barre précédente)
    if (i >= p) {
      const prevUpper = upper[i - 1];
      const prevLower = lower[i - 1];
      const c = closes[i];
      const isUp = Number.isFinite(c) && prevUpper != null && c > prevUpper;
      const isDown = Number.isFinite(c) && prevLower != null && c < prevLower;

      if (isUp && !wasBreakingUp) {
        breakoutUp[i] = true;
      }
      if (isDown && !wasBreakingDown) {
        breakoutDown[i] = true;
      }
      wasBreakingUp = isUp;
      wasBreakingDown = isDown;
    }
  }

  return { upper, mid, lower, breakoutUp, breakoutDown };
}

// ==============================================================================
// 3. STANDARD DEVIATION CHANNEL (CANAL DE RÉGRESSION LINÉAIRE)
// ==============================================================================

export type RegressionChannelOptions = {
  length?: number;
  upperMult?: number;
  lowerMult?: number;
  useFullRange?: boolean;
};

export type RegressionChannelResult = {
  upper: Num[];
  innerUpper: Num[];
  mid: Num[];
  innerLower: Num[];
  lower: Num[];
  slope: number | null;
  stdDev: number | null;
  pearsonR: number | null;
  startIndex: number;
};

function emptyRegressionResult(n: number): RegressionChannelResult {
  return {
    upper: new Array(n).fill(null),
    innerUpper: new Array(n).fill(null),
    mid: new Array(n).fill(null),
    innerLower: new Array(n).fill(null),
    lower: new Array(n).fill(null),
    slope: null,
    stdDev: null,
    pearsonR: null,
    startIndex: 0,
  };
}

export function standardDeviationChannel(
  closes: number[],
  opts: RegressionChannelOptions = {},
): RegressionChannelResult {
  const n = closes.length;
  const out = emptyRegressionResult(n);
  if (n < 2) return out;

  const length = Math.max(2, Math.round(opts.length ?? 100));
  const upperMult = Math.max(0.1, opts.upperMult ?? 2.0);
  const lowerMult = Math.max(0.1, opts.lowerMult ?? 2.0);
  const useFullRange = opts.useFullRange ?? false;

  const start = useFullRange ? 0 : Math.max(0, n - length);
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = start; i < n; i++) {
    const c = closes[i];
    if (Number.isFinite(c)) {
      xs.push(i - start);
      ys.push(c);
    }
  }

  const fit = computeOlsRegression(xs, ys);
  if (!fit) return out;

  out.slope = fit.slope;
  out.stdDev = fit.stdDev;
  out.pearsonR = fit.pearsonR;
  out.startIndex = start;

  for (let i = start; i < n; i++) {
    const x = i - start;
    const m = fit.intercept + fit.slope * x;
    out.mid[i] = m;
    out.upper[i] = m + upperMult * fit.stdDev;
    out.lower[i] = m - lowerMult * fit.stdDev;
    out.innerUpper[i] = m + fit.stdDev;
    out.innerLower[i] = m - fit.stdDev;
  }

  return out;
}

// ==============================================================================
// 4. LOG REGRESSION CHANNEL (CANAL DE RÉGRESSION LOGARITHMIQUE)
// ==============================================================================

export function logRegressionChannel(
  closes: number[],
  opts: RegressionChannelOptions = {},
): RegressionChannelResult {
  const n = closes.length;
  const out = emptyRegressionResult(n);
  if (n < 2) return out;

  const length = Math.max(2, Math.round(opts.length ?? 252));
  const upperMult = Math.max(0.1, opts.upperMult ?? 2.0);
  const lowerMult = Math.max(0.1, opts.lowerMult ?? 2.0);
  const useFullRange = opts.useFullRange ?? true;

  const start = useFullRange ? 0 : Math.max(0, n - length);
  const xs: number[] = [];
  const logYs: number[] = [];
  for (let i = start; i < n; i++) {
    const c = closes[i];
    if (Number.isFinite(c) && c > 0) {
      xs.push(i - start);
      logYs.push(Math.log(c));
    }
  }

  const fit = computeOlsRegression(xs, logYs);
  if (!fit) return out;

  out.slope = fit.slope;
  out.stdDev = fit.stdDev;
  out.pearsonR = fit.pearsonR;
  out.startIndex = start;

  const safeExp = (z: number): number | null => {
    const v = Math.exp(z);
    return Number.isFinite(v) ? v : null;
  };

  for (let i = start; i < n; i++) {
    const x = i - start;
    const z = fit.intercept + fit.slope * x;
    out.mid[i] = safeExp(z);
    out.upper[i] = safeExp(z + upperMult * fit.stdDev);
    out.lower[i] = safeExp(z - lowerMult * fit.stdDev);
    out.innerUpper[i] = safeExp(z + fit.stdDev);
    out.innerLower[i] = safeExp(z - fit.stdDev);
  }

  return out;
}
