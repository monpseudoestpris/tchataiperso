/**
 * Moteur déterministe côté client des Zones d'achat, Supports/Résistances pivots,
 * Retracements Fibonacci, Stop-Loss ATR(14) et Objectifs 2R/3R.
 *
 * Aligné 1:1 avec `backend/app/finance_buy_levels.py`.
 */

import { atr, bollinger, ema, sma, supertrend } from "./indicators";

export type BuyZoneItem = {
  tier: 1 | 2 | 3;
  label: string;
  entryLow: number;
  entryMid: number;
  entryHigh: number;
  vsCurrentPct: number;
  rationale: string;
};

export type BuyLevelsResult = {
  currentPrice: number;
  atr14: number;
  atrPct: number;
  supertrendDir: number | null;
  supertrendLevel: number | null;
  supports: number[];
  resistances: number[];
  fibSwingLow: number;
  fibSwingHigh: number;
  fib382: number | null;
  fib500: number | null;
  fib618: number | null;
  zones: BuyZoneItem[];
  referenceEntry: number;
  stopLoss: number;
  stopDistancePct: number;
  firstResistance: number | null;
  rrAtFirstResistance: number | null;
  target2r: number;
  target3r: number;
};

export type BuyLevelsConfig = {
  fibLookback: number;
  atrStopMult: number;
  showFib: boolean;
  showPivots: boolean;
  showTargets: boolean;
};

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function findSwingPivots(
  highs: readonly number[],
  lows: readonly number[],
  windows: readonly number[] = [5, 12],
): { swingLows: number[]; swingHighs: number[] } {
  const n = highs.length;
  const swingLows: number[] = [];
  const swingHighs: number[] = [];

  for (const w of windows) {
    if (n < 2 * w + 1) continue;
    for (let i = w; i < n - w; i++) {
      let minLo = Infinity;
      let maxHi = -Infinity;
      for (let j = i - w; j <= i + w; j++) {
        if (lows[j] < minLo) minLo = lows[j];
        if (highs[j] > maxHi) maxHi = highs[j];
      }
      if (lows[i] <= minLo) swingLows.push(lows[i]);
      if (highs[i] >= maxHi) swingHighs.push(highs[i]);
    }
  }
  return { swingLows, swingHighs };
}

function clusterLevels(levels: number[], tolerancePct = 0.015): number[] {
  if (levels.length === 0) return [];
  const ordered = [...levels].sort((a, b) => a - b);
  const clusters: number[][] = [[ordered[0]]];
  for (let i = 1; i < ordered.length; i++) {
    const val = ordered[i];
    const current = clusters[clusters.length - 1];
    const anchor = current.reduce((acc, x) => acc + x, 0) / current.length;
    if (anchor > 0 && Math.abs(val - anchor) / anchor <= tolerancePct) {
      current.push(val);
    } else {
      clusters.push([val]);
    }
  }
  return clusters.map(c => c.reduce((acc, x) => acc + x, 0) / c.length);
}

function pickNearestBelow(candidates: number[], ref: number, maxCount = 3): number[] {
  const uniq = Array.from(
    new Set(candidates.filter(v => v > 0 && v < ref * 0.997).map(v => Math.round(v * 10000) / 10000)),
  ).sort((a, b) => b - a);
  return uniq.slice(0, maxCount).map(round2);
}

function pickNearestAbove(candidates: number[], ref: number, maxCount = 3): number[] {
  const uniq = Array.from(
    new Set(candidates.filter(v => v > ref * 1.003).map(v => Math.round(v * 10000) / 10000)),
  ).sort((a, b) => a - b);
  return uniq.slice(0, maxCount).map(round2);
}

function buildZone(
  tier: 1 | 2 | 3,
  label: string,
  anchors: number[],
  lastClose: number,
  atrVal: number,
  rationale: string,
): BuyZoneItem | null {
  const valid = anchors.filter(a => Number.isFinite(a) && a > 0);
  if (valid.length === 0) return null;
  const mid = valid.reduce((acc, x) => acc + x, 0) / valid.length;
  const band = atrVal > 0 ? Math.max(atrVal * 0.35, mid * 0.008) : mid * 0.012;
  const entryLow = Math.max(0.01, mid - band);
  const entryHigh = mid + band;
  const vsCurrentPct = lastClose > 0 ? ((mid - lastClose) / lastClose) * 100 : 0;
  return {
    tier,
    label,
    entryLow: round2(entryLow),
    entryMid: round2(mid),
    entryHigh: round2(entryHigh),
    vsCurrentPct: round2(vsCurrentPct),
    rationale,
  };
}

export function computeBuyLevels(
  highs: readonly number[],
  lows: readonly number[],
  closes: readonly number[],
  cfg?: Partial<BuyLevelsConfig>,
): BuyLevelsResult | null {
  if (closes.length < 20) return null;

  const winStart = Math.max(0, closes.length - 260);
  const wHighs = highs.slice(winStart);
  const wLows = lows.slice(winStart);
  const wCloses = closes.slice(winStart);
  const n = wCloses.length;
  const lastClose = wCloses[n - 1];
  if (!Number.isFinite(lastClose) || lastClose <= 0) return null;

  const fibLookback = Math.max(20, Math.min(260, Math.round(cfg?.fibLookback ?? 120)));
  const atrStopMult = Math.max(0.5, Math.min(4.0, Number(cfg?.atrStopMult ?? 1.5)));

  const sma20 = sma(wCloses, 20)[n - 1];
  const sma50 = sma(wCloses, 50)[n - 1];
  const sma200 = sma(wCloses, 200)[n - 1];
  const ema20 = ema(wCloses, 20)[n - 1];
  const ema50 = ema(wCloses, 50)[n - 1];

  const atrRaw = atr(wHighs, wLows, wCloses, 14)[n - 1];
  const atrEff = atrRaw !== null && atrRaw > 0 ? atrRaw : lastClose * 0.02;
  const atrPct = (atrEff / lastClose) * 100;

  const boll = bollinger(wCloses, 20, 2);
  const bollLow = boll.lower[n - 1];

  const st = supertrend(wHighs, wLows, wCloses, 10, 3);
  const stDir = st.direction[n - 1];
  const stVal = st.value[n - 1];

  const { swingLows, swingHighs } = findSwingPivots(wHighs, wLows);
  const supports = pickNearestBelow(clusterLevels(swingLows), lastClose, 3);
  const resistances = pickNearestAbove(clusterLevels(swingHighs), lastClose, 3);

  const fibStart = Math.max(0, n - fibLookback);
  let swingHigh = -Infinity;
  let swingLow = Infinity;
  for (let i = fibStart; i < n; i++) {
    if (wHighs[i] > swingHigh) swingHigh = wHighs[i];
    if (wLows[i] < swingLow) swingLow = wLows[i];
  }
  const span = Math.max(0, swingHigh - swingLow);
  const fib382 = span > 0 ? round2(swingHigh - 0.382 * span) : null;
  const fib500 = span > 0 ? round2(swingHigh - 0.5 * span) : null;
  const fib618 = span > 0 ? round2(swingHigh - 0.618 * span) : null;

  const z1Cand: number[] = [];
  const z1Reasons: string[] = [];
  for (const [lbl, val] of [
    ["EMA20", ema20],
    ["SMA20", sma20],
    ["Support", supports[0] ?? null],
    ["Fib 38,2%", fib382],
  ] as const) {
    if (val !== null && val <= lastClose * 1.015 && val >= lastClose * 0.85) {
      z1Cand.push(val);
      z1Reasons.push(lbl);
    }
  }
  if (z1Cand.length === 0) {
    z1Cand.push(supports[0] ?? lastClose - 0.8 * atrEff);
    z1Reasons.push(supports[0] ? "Support" : "-0,8×ATR");
  }

  const z2Cand: number[] = [];
  const z2Reasons: string[] = [];
  for (const [lbl, val] of [
    ["SMA50", sma50],
    ["EMA50", ema50],
    ["Boll basse", bollLow],
    ["Supertrend", stDir === 1 ? stVal : null],
    ["Fib 50%", fib500],
    ["Support 2", supports[1] ?? supports[0] ?? null],
  ] as const) {
    if (val !== null && val < lastClose * 0.99) {
      z2Cand.push(val);
      z2Reasons.push(lbl);
    }
  }
  if (z2Cand.length === 0) {
    z2Cand.push(Math.max(0.01, lastClose - 2.0 * atrEff));
    z2Reasons.push("-2×ATR");
  }

  const z3Cand: number[] = [];
  const z3Reasons: string[] = [];
  for (const [lbl, val] of [
    ["SMA200", sma200],
    ["Fib 61,8%", fib618],
    ["Support 3", supports[2] ?? null],
  ] as const) {
    if (val !== null && val < lastClose * 0.97) {
      z3Cand.push(val);
      z3Reasons.push(lbl);
    }
  }

  const zone1 = buildZone(1, "Zone 1 · Repli", z1Cand, lastClose, atrEff, z1Reasons.slice(0, 3).join(", "));
  const zone2 = buildZone(2, "Zone 2 · Support", z2Cand, lastClose, atrEff, z2Reasons.slice(0, 3).join(", "));
  const zone3 =
    z3Cand.length > 0
      ? buildZone(3, "Zone 3 · Valeur", z3Cand, lastClose, atrEff, z3Reasons.slice(0, 3).join(", "))
      : null;

  const zones = [zone1, zone2, zone3].filter((z): z is BuyZoneItem => z !== null);
  const primary = zone1 ?? zone2;
  const referenceEntry = primary ? primary.entryMid : lastClose;
  const belowSup = supports.filter(s => s < referenceEntry * 0.985);
  const rawStop =
    belowSup.length > 0
      ? Math.min(belowSup[0] - 0.5 * atrEff, referenceEntry - atrStopMult * atrEff)
      : referenceEntry - (atrStopMult + 0.3) * atrEff;
  const stopLoss = Math.max(0.01, round2(rawStop));
  const risk = Math.max(0.01, referenceEntry - stopLoss);
  const stopDistancePct = referenceEntry > 0 ? round2(((stopLoss - referenceEntry) / referenceEntry) * 100) : 0;

  const firstResistance = resistances[0] ?? null;
  const rrAtFirstResistance =
    firstResistance !== null && firstResistance > referenceEntry
      ? round2((firstResistance - referenceEntry) / risk)
      : null;

  return {
    currentPrice: round2(lastClose),
    atr14: round2(atrEff),
    atrPct: round2(atrPct),
    supertrendDir: stDir,
    supertrendLevel: stVal !== null ? round2(stVal) : null,
    supports,
    resistances,
    fibSwingLow: round2(swingLow),
    fibSwingHigh: round2(swingHigh),
    fib382,
    fib500,
    fib618,
    zones,
    referenceEntry: round2(referenceEntry),
    stopLoss,
    stopDistancePct,
    firstResistance,
    rrAtFirstResistance,
    target2r: round2(referenceEntry + 2 * risk),
    target3r: round2(referenceEntry + 3 * risk),
  };
}
