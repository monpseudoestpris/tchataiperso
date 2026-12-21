/**
 * Moteur TypeScript pur de détection causale des divergences prix / oscillateurs (Module Sprout).
 *
 * Parité mathématique exacte avec `backend/app/finance_divergences.py` :
 * - Divergences positives régulières (`+2` : Prix Lower Low + Oscillateur Higher Low)
 * - Divergences négatives régulières (`-2` : Prix Higher High + Oscillateur Lower High)
 * - Divergences positives cachées (`+1` : Prix Higher Low + Oscillateur Lower Low)
 * - Divergences négatives cachées (`-1` : Prix Lower High + Oscillateur Higher High)
 *
 * Zéro look-ahead (`ADR-0012`) :
 * Un pivot d'indice `p` n'est confirmé qu'à `confirmIndex = p + pivotRight`, et l'alignement
 * local de l'oscillateur est borné à `<= p + pivotRight` (compatible Mode Jeu & Backtester).
 */

import type { DivergenceOscillatorScope, IndicatorParamsMap } from "./indicator-params";
import {
  cci,
  isoPressure,
  macd,
  mfi,
  obv,
  rex,
  roc,
  rsi,
  stochastic,
  williamsR,
  type Num,
} from "./indicators";
import { laguerreRsi, squeezeMomentumLazybear } from "./indicators-pro";

export const SIGNAL_BULL_REGULAR = 2;
export const SIGNAL_BULL_HIDDEN = 1;
export const SIGNAL_NONE = 0;
export const SIGNAL_BEAR_HIDDEN = -1;
export const SIGNAL_BEAR_REGULAR = -2;

export type DivergenceKind =
  | "bullish_regular"
  | "bearish_regular"
  | "bullish_hidden"
  | "bearish_hidden";

export type DivergenceConfig = {
  pivotLeft?: number;
  pivotRight?: number;
  minBars?: number;
  maxBars?: number;
  maxPivotSteps?: number;
  pivotSource?: "hl" | "close";
  alignTolerance?: number;
  checkLineOfSight?: boolean;
  includeHidden?: boolean;
  minOscDelta?: number;
  extremeLow?: number | null;
  extremeHigh?: number | null;
};

export type DetectedDivergence = {
  kind: DivergenceKind;
  signal: 2 | 1 | -1 | -2;
  p1: number;
  p2: number;
  confirmIndex: number;
  price1: number;
  price2: number;
  oscIdx1: number;
  oscIdx2: number;
  osc1: number;
  osc2: number;
  strength: number;
};

type PricePivot = {
  index: number;
  price: number;
  confirmIndex: number;
};

const LOS_REL_TOLERANCE = 0.03;

function isFiniteNum(v: Num | undefined): v is number {
  return v != null && Number.isFinite(v);
}

function sanitizeConfig(cfg?: DivergenceConfig) {
  const left = Math.max(1, Math.min(50, Math.round(cfg?.pivotLeft ?? 5)));
  const right = Math.max(1, Math.min(30, Math.round(cfg?.pivotRight ?? 2)));
  const tol = Math.max(0, Math.min(Math.round(cfg?.alignTolerance ?? 1), right));
  const minBars = Math.max(2, Math.round(cfg?.minBars ?? 5));
  const maxBars = Math.max(minBars + 1, Math.round(cfg?.maxBars ?? 60));
  const maxSteps = Math.max(1, Math.min(8, Math.round(cfg?.maxPivotSteps ?? 3)));
  return {
    left,
    right,
    tol,
    minBars,
    maxBars,
    maxSteps,
    useClose: (cfg?.pivotSource ?? "hl").toLowerCase() === "close",
    checkLos: cfg?.checkLineOfSight ?? true,
    includeHidden: cfg?.includeHidden ?? true,
    minOscDelta: Math.max(0, Number(cfg?.minOscDelta ?? 0)),
    extremeLow: cfg?.extremeLow ?? null,
    extremeHigh: cfg?.extremeHigh ?? null,
  };
}

function isPivotLow(src: readonly number[], p: number, left: number, right: number, val: number): boolean {
  let strictlyHigherSeen = false;
  for (let j = p - left; j < p; j++) {
    const v = src[j];
    if (!Number.isFinite(v) || v < val) return false;
    if (v > val) strictlyHigherSeen = true;
  }
  if (!strictlyHigherSeen) return false;
  for (let j = p + 1; j <= p + right; j++) {
    const v = src[j];
    if (!Number.isFinite(v) || v <= val) return false;
  }
  return true;
}

function isPivotHigh(src: readonly number[], p: number, left: number, right: number, val: number): boolean {
  let strictlyLowerSeen = false;
  for (let j = p - left; j < p; j++) {
    const v = src[j];
    if (!Number.isFinite(v) || v > val) return false;
    if (v < val) strictlyLowerSeen = true;
  }
  if (!strictlyLowerSeen) return false;
  for (let j = p + 1; j <= p + right; j++) {
    const v = src[j];
    if (!Number.isFinite(v) || v >= val) return false;
  }
  return true;
}

function findPricePivots(
  highs: readonly number[],
  lows: readonly number[],
  closes: readonly number[],
  cfg: ReturnType<typeof sanitizeConfig>,
): { lows: PricePivot[]; highs: PricePivot[] } {
  const n = Math.min(highs.length, lows.length, closes.length);
  if (n <= cfg.left + cfg.right) return { lows: [], highs: [] };
  const srcLow = cfg.useClose ? closes : lows;
  const srcHigh = cfg.useClose ? closes : highs;
  const outLows: PricePivot[] = [];
  const outHighs: PricePivot[] = [];

  for (let p = cfg.left; p < n - cfg.right; p++) {
    const lv = srcLow[p];
    if (Number.isFinite(lv) && isPivotLow(srcLow, p, cfg.left, cfg.right, lv)) {
      outLows.push({ index: p, price: lv, confirmIndex: p + cfg.right });
    }
    const hv = srcHigh[p];
    if (Number.isFinite(hv) && isPivotHigh(srcHigh, p, cfg.left, cfg.right, hv)) {
      outHighs.push({ index: p, price: hv, confirmIndex: p + cfg.right });
    }
  }
  return { lows: outLows, highs: outHighs };
}

function anchorOscillatorExtremum(
  osc: readonly Num[],
  center: number,
  tol: number,
  confirmIdx: number,
  isLow: boolean,
): { idx: number; val: number } | null {
  const lo = Math.max(0, center - tol);
  const hi = Math.min(osc.length - 1, confirmIdx, center + tol);
  let bestIdx = -1;
  let bestVal: number | null = null;

  for (let i = lo; i <= hi; i++) {
    const raw = osc[i];
    if (!isFiniteNum(raw)) continue;
    if (bestVal === null) {
      bestIdx = i;
      bestVal = raw;
      continue;
    }
    const better = isLow ? raw < bestVal : raw > bestVal;
    const sameCloser = raw === bestVal && Math.abs(i - center) < Math.abs(bestIdx - center);
    if (better || sameCloser) {
      bestIdx = i;
      bestVal = raw;
    }
  }
  return bestVal === null ? null : { idx: bestIdx, val: bestVal };
}

function passesLineOfSight(
  series: readonly Num[],
  i1: number,
  v1: number,
  i2: number,
  v2: number,
  spanScale: number,
  isTrough: boolean,
): boolean {
  const dx = i2 - i1;
  if (dx <= 1) return true;
  const eps = LOS_REL_TOLERANCE * Math.max(spanScale, 1e-9);
  const slope = (v2 - v1) / dx;
  for (let k = i1 + 1; k < i2; k++) {
    const vk = series[k];
    if (!isFiniteNum(vk)) continue;
    const interp = v1 + slope * (k - i1);
    if (isTrough && vk < interp - eps) return false;
    if (!isTrough && vk > interp + eps) return false;
  }
  return true;
}

function localOscSpan(osc: readonly Num[], i1: number, i2: number, fallbackRef: number): number {
  const lo = Math.max(0, Math.min(i1, i2));
  const hi = Math.min(osc.length - 1, Math.max(i1, i2));
  let minV = Infinity;
  let maxV = -Infinity;
  let count = 0;
  for (let i = lo; i <= hi; i++) {
    const v = osc[i];
    if (isFiniteNum(v)) {
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
      count++;
    }
  }
  const rawSpan = count >= 2 ? maxV - minV : 0;
  return Math.max(rawSpan, Math.abs(fallbackRef) * 1e-3, 1e-6);
}

function classifyPair(
  price1: number,
  price2: number,
  osc1: number,
  osc2: number,
  cfg: ReturnType<typeof sanitizeConfig>,
  isLow: boolean,
): { kind: DivergenceKind; signal: 2 | 1 | -1 | -2 } | null {
  const delta = cfg.minOscDelta;
  if (isLow) {
    if (cfg.extremeLow != null && Math.min(osc1, osc2) > cfg.extremeLow) return null;
    if (price2 < price1 && osc2 > osc1 + delta) {
      return { kind: "bullish_regular", signal: SIGNAL_BULL_REGULAR };
    }
    if (cfg.includeHidden && price2 > price1 && osc2 < osc1 - delta) {
      return { kind: "bullish_hidden", signal: SIGNAL_BULL_HIDDEN };
    }
    return null;
  }

  if (cfg.extremeHigh != null && Math.max(osc1, osc2) < cfg.extremeHigh) return null;
  if (price2 > price1 && osc2 < osc1 - delta) {
    return { kind: "bearish_regular", signal: SIGNAL_BEAR_REGULAR };
  }
  if (cfg.includeHidden && price2 < price1 && osc2 > osc1 + delta) {
    return { kind: "bearish_hidden", signal: SIGNAL_BEAR_HIDDEN };
  }
  return null;
}

function evaluatePivotChain(
  pivots: readonly PricePivot[],
  highs: readonly number[],
  lows: readonly number[],
  closes: readonly number[],
  osc: readonly Num[],
  cfg: ReturnType<typeof sanitizeConfig>,
  isLow: boolean,
): DetectedDivergence[] {
  const anchored: Array<{ piv: PricePivot; oscIdx: number; oscVal: number }> = [];
  for (const piv of pivots) {
    const anc = anchorOscillatorExtremum(osc, piv.index, cfg.tol, piv.confirmIndex, isLow);
    if (anc) anchored.push({ piv, oscIdx: anc.idx, oscVal: anc.val });
  }

  const found: DetectedDivergence[] = [];
  for (let idx2 = 1; idx2 < anchored.length; idx2++) {
    const { piv: piv2, oscIdx: oi2, oscVal: ov2 } = anchored[idx2];
    const startStep = Math.max(0, idx2 - cfg.maxSteps);
    for (let idx1 = idx2 - 1; idx1 >= startStep; idx1--) {
      const { piv: piv1, oscIdx: oi1, oscVal: ov1 } = anchored[idx1];
      const barSpan = piv2.index - piv1.index;
      if (barSpan < cfg.minBars || oi2 <= oi1) continue;
      if (barSpan > cfg.maxBars) break;

      const cls = classifyPair(piv1.price, piv2.price, ov1, ov2, cfg, isLow);
      if (!cls) continue;

      let hh = -Infinity;
      let ll = Infinity;
      for (let k = piv1.index; k <= piv2.index; k++) {
        if (highs[k] > hh) hh = highs[k];
        if (lows[k] < ll) ll = lows[k];
      }
      const pSpan = Math.max(hh - ll, Math.abs(piv1.price) * 1e-4, 1e-9);
      const oSpan = localOscSpan(osc, oi1, oi2, ov1);

      if (cfg.checkLos) {
        if (!passesLineOfSight(closes, piv1.index, piv1.price, piv2.index, piv2.price, pSpan, isLow)) {
          continue;
        }
        if (!passesLineOfSight(osc, oi1, ov1, oi2, ov2, oSpan, isLow)) {
          continue;
        }
      }

      const pRel = Math.min(1, (Math.abs(piv2.price - piv1.price) / pSpan) * 1.5);
      const oRel = Math.min(1, (Math.abs(ov2 - ov1) / oSpan) * 1.5);
      const strength = Number(Math.max(0.05, Math.min(1, 0.5 * pRel + 0.5 * oRel)).toFixed(3));

      found.push({
        kind: cls.kind,
        signal: cls.signal,
        p1: piv1.index,
        p2: piv2.index,
        confirmIndex: piv2.confirmIndex,
        price1: piv1.price,
        price2: piv2.price,
        oscIdx1: oi1,
        oscIdx2: oi2,
        osc1: ov1,
        osc2: ov2,
        strength,
      });
      break;
    }
  }
  return found;
}

/** Détecte toutes les divergences confirmées entre le prix et un oscillateur unique. */
export function detectOscillatorDivergences(
  highs: readonly number[],
  lows: readonly number[],
  closes: readonly number[],
  osc: readonly Num[],
  config?: DivergenceConfig,
): DetectedDivergence[] {
  const n = Math.min(highs.length, lows.length, closes.length, osc.length);
  if (n < 10) return [];
  const cfg = sanitizeConfig(config);
  const hSlice = highs.slice(0, n);
  const lSlice = lows.slice(0, n);
  const cSlice = closes.slice(0, n);
  const oSlice = osc.slice(0, n);
  const pivs = findPricePivots(hSlice, lSlice, cSlice, cfg);
  const bulls = evaluatePivotChain(pivs.lows, hSlice, lSlice, cSlice, oSlice, cfg, true);
  const bears = evaluatePivotChain(pivs.highs, hSlice, lSlice, cSlice, oSlice, cfg, false);
  return [...bulls, ...bears].sort(
    (a, b) => a.confirmIndex - b.confirmIndex || Math.abs(a.signal) - Math.abs(b.signal) || a.strength - b.strength,
  );
}

/** Construit une série causale alignée sur `closes` (zéro look-ahead, émission dès `p2 + pivotRight`). */
export function buildCausalDivergenceSeries(
  highs: readonly number[],
  lows: readonly number[],
  closes: readonly number[],
  osc: readonly Num[],
  config?: DivergenceConfig,
  holdBars = 1,
): Num[] {
  const n = Math.min(highs.length, lows.length, closes.length, osc.length);
  if (n === 0) return [];
  const firstValid = osc.findIndex(v => isFiniteNum(v));
  if (firstValid === -1) return new Array<Num>(n).fill(null);

  const out: Num[] = Array.from({ length: n }, (_, i) => (i < firstValid ? null : SIGNAL_NONE));
  const span = Math.max(1, Math.min(20, Math.round(holdBars)));
  const divs = detectOscillatorDivergences(highs, lows, closes, osc, config);
  for (const d of divs) {
    const end = Math.min(n, d.confirmIndex + span);
    for (let t = d.confirmIndex; t < end; t++) {
      const prev = out[t] ?? SIGNAL_NONE;
      if (prev === SIGNAL_NONE || Math.abs(d.signal) > Math.abs(prev)) {
        out[t] = d.signal;
      }
    }
  }
  return out;
}

// ==============================================================================
// ORCHESTRATEUR MULTI-OSCILLATEURS & DIAGNOSTIC LIVE POUR `FinanceTvChart`
// ==============================================================================

export type OscillatorDivergenceHit = DetectedDivergence & {
  oscId: string;
  familyId: string;
  shortLabel: string;
  paneTarget: string;
};

export type DivergencePriceCluster = {
  kind: DivergenceKind;
  signal: 2 | 1 | -1 | -2;
  isBullish: boolean;
  isHidden: boolean;
  p1: number;
  p2: number;
  confirmIndex: number;
  price1: number;
  price2: number;
  strength: number;
  confluence: number;
  oscillatorLabels: string[];
  badgeText: string;
};

export type DivergenceVerdict = "strong_bull" | "bull" | "strong_bear" | "bear" | "neutral";

export type DivergenceLiveDiagnostic = {
  verdict: DivergenceVerdict;
  verdictLabel: string;
  summaryText: string;
  totalClusters: number;
  recentBullCount: number;
  recentBearCount: number;
  latestCluster: DivergencePriceCluster | null;
  latestConfirmBarsAgo: number | null;
  scannedCount: number;
};

export type MultiOscillatorScanResult = {
  priceClusters: DivergencePriceCluster[];
  byPaneTarget: Record<string, OscillatorDivergenceHit[]>;
  diagnostic: DivergenceLiveDiagnostic;
};

type OscSourceSpec = {
  oscId: string;
  familyId: string;
  shortLabel: string;
  paneTarget: string;
  groups: ReadonlyArray<"classic" | "momentum" | "flow">;
  extremeLow: number | null;
  extremeHigh: number | null;
  compute: () => Num[] | null;
};

function matchesScope(
  spec: OscSourceSpec,
  scope: DivergenceOscillatorScope,
  activePaneTargets: ReadonlySet<string>,
): boolean {
  if (scope === "Oscillateurs ouverts uniquement") {
    return activePaneTargets.has(spec.paneTarget);
  }
  if (scope === "Classiques (RSI, MACD, Stoch, CCI, MFI, OBV)") {
    return spec.groups.includes("classic");
  }
  if (scope === "Momentum (RSI, MACD, Stoch, Will %R, ROC, LaRSI)") {
    return spec.groups.includes("momentum");
  }
  if (scope === "Flux & Pression (MFI, OBV, IsoPressure, REX)") {
    return spec.groups.includes("flow");
  }
  return true;
}

function buildShortBadgeText(
  kind: DivergenceKind,
  labels: readonly string[],
): string {
  const prefix =
    kind === "bullish_regular"
      ? "Div+"
      : kind === "bearish_regular"
        ? "Div-"
        : kind === "bullish_hidden"
          ? "H+"
          : "H-";
  const shown = labels.slice(0, 3).join("+");
  const extra = labels.length > 3 ? `+${labels.length - 3}` : "";
  return labels.length >= 2
    ? `${prefix} (${labels.length}) · ${shown}${extra}`
    : `${prefix} · ${shown}`;
}

export function scanChartMultiOscillatorDivergences(args: {
  opens: number[];
  highs: number[];
  lows: number[];
  closes: number[];
  volumes: number[];
  params: IndicatorParamsMap;
  activePaneTargets: ReadonlySet<string>;
  customOscillators?: ReadonlyArray<{ id: string; name: string; values: Num[] }>;
}): MultiOscillatorScanResult {
  const { opens, highs, lows, closes, volumes, params, activePaneTargets, customOscillators = [] } = args;
  const n = Math.min(opens.length, highs.length, lows.length, closes.length);
  const divCfg = params.divergences;

  if (n < 20) {
    return {
      priceClusters: [],
      byPaneTarget: {},
      diagnostic: {
        verdict: "neutral",
        verdictLabel: "Historique court",
        summaryText: "Historique insuffisant pour détecter des pivots de divergence confirmés.",
        totalClusters: 0,
        recentBullCount: 0,
        recentBearCount: 0,
        latestCluster: null,
        latestConfirmBarsAgo: null,
        scannedCount: 0,
      },
    };
  }

  const hasVolume = volumes.some(v => v != null && Number.isFinite(v) && v > 0);
  let cachedMacd: ReturnType<typeof macd> | null = null;
  const getMacd = () => {
    cachedMacd ??= macd(closes, params.macd.fast, params.macd.slow, params.macd.signal);
    return cachedMacd;
  };

  const nativeSpecs: OscSourceSpec[] = [
    {
      oscId: "rsi",
      familyId: "rsi",
      shortLabel: "RSI",
      paneTarget: "rsi",
      groups: ["classic", "momentum"],
      extremeLow: params.rsi.oversold + 5,
      extremeHigh: params.rsi.overbought - 5,
      compute: () => rsi(closes, params.rsi.period),
    },
    {
      oscId: "macd_line",
      familyId: "macd",
      shortLabel: "MACD",
      paneTarget: "macd",
      groups: ["classic", "momentum"],
      extremeLow: 0,
      extremeHigh: 0,
      compute: () => getMacd().line,
    },
    {
      oscId: "macd_hist",
      familyId: "macd",
      shortLabel: "MACD-H",
      paneTarget: "macd",
      groups: ["classic", "momentum"],
      extremeLow: 0,
      extremeHigh: 0,
      compute: () => getMacd().hist,
    },
    {
      oscId: "stoch",
      familyId: "stoch",
      shortLabel: "Stoch",
      paneTarget: "stoch",
      groups: ["classic", "momentum"],
      extremeLow: 25,
      extremeHigh: 75,
      compute: () => stochastic(highs, lows, closes, params.stoch.period, params.stoch.signal).k,
    },
    {
      oscId: "cci",
      familyId: "cci",
      shortLabel: "CCI",
      paneTarget: "cci",
      groups: ["classic"],
      extremeLow: -100,
      extremeHigh: 100,
      compute: () => cci(highs, lows, closes, params.cci.period),
    },
    {
      oscId: "willr",
      familyId: "willr",
      shortLabel: "%R",
      paneTarget: "willr",
      groups: ["momentum"],
      extremeLow: -75,
      extremeHigh: -25,
      compute: () => williamsR(highs, lows, closes, params.willr.period),
    },
    {
      oscId: "mfi",
      familyId: "mfi",
      shortLabel: "MFI",
      paneTarget: "mfi",
      groups: ["classic", "flow"],
      extremeLow: params.mfi.oversold + 5,
      extremeHigh: params.mfi.overbought - 5,
      compute: () => (hasVolume ? mfi(highs, lows, closes, volumes, params.mfi.period) : null),
    },
    {
      oscId: "roc",
      familyId: "roc",
      shortLabel: "ROC",
      paneTarget: "roc",
      groups: ["momentum"],
      extremeLow: 0,
      extremeHigh: 0,
      compute: () => roc(closes, params.roc.period),
    },
    {
      oscId: "obv",
      familyId: "obv",
      shortLabel: "OBV",
      paneTarget: "obv",
      groups: ["classic", "flow"],
      extremeLow: null,
      extremeHigh: null,
      compute: () => (hasVolume ? obv(closes, volumes) : null),
    },
    {
      oscId: "isopressure",
      familyId: "isopressure",
      shortLabel: "IsoP",
      paneTarget: "isopressure",
      groups: ["flow"],
      extremeLow: null,
      extremeHigh: null,
      compute: () => isoPressure(highs, lows, closes, volumes, params.isopressure).p20,
    },
    {
      oscId: "laguerre_rsi",
      familyId: "laguerre_rsi",
      shortLabel: "LaRSI",
      paneTarget: "laguerre_rsi",
      groups: ["momentum"],
      extremeLow: params.laguerre_rsi.oversold + 5,
      extremeHigh: params.laguerre_rsi.overbought - 5,
      compute: () =>
        laguerreRsi(closes, params.laguerre_rsi.alpha, params.laguerre_rsi.oversold, params.laguerre_rsi.overbought)
          .larsi,
    },
    {
      oscId: "rex",
      familyId: "rex",
      shortLabel: "REX",
      paneTarget: "rex",
      groups: ["flow"],
      extremeLow: 0,
      extremeHigh: 0,
      compute: () => rex(opens, highs, lows, closes, params.rex.period, params.rex.signal).rex,
    },
    {
      oscId: "sqzmom_lb",
      familyId: "sqzmom_lb",
      shortLabel: "SQZ",
      paneTarget: "sqzmom_lb",
      groups: ["momentum"],
      extremeLow: 0,
      extremeHigh: 0,
      compute: () =>
        squeezeMomentumLazybear(highs, lows, closes, {
          bbLength: params.sqzmom_lb.bbLength,
          bbMult: params.sqzmom_lb.bbMult,
          kcLength: params.sqzmom_lb.kcLength,
          kcMult: params.sqzmom_lb.kcMult,
          useTrueRange: params.sqzmom_lb.useTrueRange,
          strictLazybear: params.sqzmom_lb.strictLazybear,
        }).val,
    },
  ];

  const customSpecs: OscSourceSpec[] = customOscillators.map(co => ({
    oscId: `custom:${co.id}`,
    familyId: `custom:${co.id}`,
    shortLabel: co.name.trim().slice(0, 10) || "Perso",
    paneTarget: `custom:${co.id}`,
    groups: ["classic", "momentum", "flow"],
    extremeLow: null,
    extremeHigh: null,
    compute: () => co.values,
  }));

  const baseCfg = sanitizeConfig({
    pivotLeft: divCfg.pivotLeft,
    pivotRight: divCfg.pivotRight,
    minBars: 5,
    maxBars: divCfg.maxLookbackBars,
    pivotSource: divCfg.pivotSource === "Close" ? "close" : "hl",
    checkLineOfSight: divCfg.checkLineOfSight,
    includeHidden: divCfg.showHiddenBull || divCfg.showHiddenBear,
  });

  const pivs = findPricePivots(highs, lows, closes, baseCfg);
  const allHits: OscillatorDivergenceHit[] = [];
  const scannedFamilies = new Set<string>();

  for (const spec of [...nativeSpecs, ...customSpecs]) {
    if (!matchesScope(spec, divCfg.oscillatorScope, activePaneTargets)) continue;
    const series = spec.compute();
    if (!series || series.length < n) continue;
    scannedFamilies.add(spec.familyId);

    const specCfg = {
      ...baseCfg,
      extremeLow: divCfg.extremeZoneOnly ? spec.extremeLow : null,
      extremeHigh: divCfg.extremeZoneOnly ? spec.extremeHigh : null,
    };
    const bulls = evaluatePivotChain(pivs.lows, highs, lows, closes, series, specCfg, true);
    const bears = evaluatePivotChain(pivs.highs, highs, lows, closes, series, specCfg, false);

    for (const d of [...bulls, ...bears]) {
      if (d.kind === "bullish_regular" && !divCfg.showRegularBull) continue;
      if (d.kind === "bearish_regular" && !divCfg.showRegularBear) continue;
      if (d.kind === "bullish_hidden" && !divCfg.showHiddenBull) continue;
      if (d.kind === "bearish_hidden" && !divCfg.showHiddenBear) continue;
      allHits.push({
        ...d,
        oscId: spec.oscId,
        familyId: spec.familyId,
        shortLabel: spec.shortLabel,
        paneTarget: spec.paneTarget,
      });
    }
  }

  allHits.sort((a, b) => a.p2 - b.p2 || a.p1 - b.p1 || b.strength - a.strength);

  // Regroupement par pivot final `(kind, p2 ± 1)` en comptant les familles d'oscillateurs distinctes
  type WorkingCluster = {
    kind: DivergenceKind;
    signal: 2 | 1 | -1 | -2;
    p1: number;
    p2: number;
    confirmIndex: number;
    price1: number;
    price2: number;
    strength: number;
    families: Map<string, string>;
    hits: OscillatorDivergenceHit[];
  };

  const rawClusters: WorkingCluster[] = [];
  for (const hit of allHits) {
    const existing = rawClusters.find(c => c.kind === hit.kind && Math.abs(c.p2 - hit.p2) <= 1);
    if (existing) {
      if (!existing.families.has(hit.familyId)) {
        existing.families.set(hit.familyId, hit.shortLabel);
      }
      if (hit.strength > existing.strength) {
        existing.p1 = hit.p1;
        existing.price1 = hit.price1;
        existing.strength = hit.strength;
      }
      existing.hits.push(hit);
    } else {
      const families = new Map<string, string>([[hit.familyId, hit.shortLabel]]);
      rawClusters.push({
        kind: hit.kind,
        signal: hit.signal,
        p1: hit.p1,
        p2: hit.p2,
        confirmIndex: hit.confirmIndex,
        price1: hit.price1,
        price2: hit.price2,
        strength: hit.strength,
        families,
        hits: [hit],
      });
    }
  }

  const minConf = Math.max(1, Math.round(divCfg.minConfluence));
  const qualified = rawClusters.filter(c => c.families.size >= minConf);
  const maxShown = Math.max(1, Math.min(60, Math.round(divCfg.maxDisplayed)));
  const visibleWorking = qualified.slice(-maxShown);

  const priceClusters: DivergencePriceCluster[] = visibleWorking.map(c => {
    const oscillatorLabels = Array.from(c.families.values());
    const isBullish = c.signal > 0;
    const isHidden = Math.abs(c.signal) === 1;
    return {
      kind: c.kind,
      signal: c.signal,
      isBullish,
      isHidden,
      p1: c.p1,
      p2: c.p2,
      confirmIndex: c.confirmIndex,
      price1: c.price1,
      price2: c.price2,
      strength: c.strength,
      confluence: oscillatorLabels.length,
      oscillatorLabels,
      badgeText: buildShortBadgeText(c.kind, oscillatorLabels),
    };
  });

  const byPaneTarget: Record<string, OscillatorDivergenceHit[]> = {};
  for (const wc of visibleWorking) {
    for (const hit of wc.hits) {
      const list = (byPaneTarget[hit.paneTarget] ??= []);
      // Éviter de superposer MACD Ligne et MACD-H sur le même pivot dans le panneau MACD
      if (list.some(prev => prev.kind === hit.kind && Math.abs(prev.p2 - hit.p2) <= 1)) {
        continue;
      }
      list.push(hit);
    }
  }

  return {
    priceClusters,
    byPaneTarget,
    diagnostic: buildLiveDiagnostic(priceClusters, n, scannedFamilies.size),
  };
}

function buildLiveDiagnostic(
  clusters: readonly DivergencePriceCluster[],
  totalBars: number,
  scannedCount: number,
): DivergenceLiveDiagnostic {
  const recentCutoff = Math.max(0, totalBars - 10);
  const recent = clusters.filter(c => c.confirmIndex >= recentCutoff);
  const recentBullCount = recent.reduce((acc, c) => acc + (c.isBullish ? c.confluence : 0), 0);
  const recentBearCount = recent.reduce((acc, c) => acc + (!c.isBullish ? c.confluence : 0), 0);
  const latestCluster = clusters.length > 0 ? clusters[clusters.length - 1] : null;
  const latestConfirmBarsAgo = latestCluster ? Math.max(0, totalBars - 1 - latestCluster.confirmIndex) : null;

  if (recent.length === 0) {
    const fallbackNote = latestCluster
      ? `Dernière figure : ${latestCluster.badgeText} (confirmée il y a ${latestConfirmBarsAgo} bougie${latestConfirmBarsAgo && latestConfirmBarsAgo > 1 ? "s" : ""}).`
      : `Aucune divergence détectée sur ${scannedCount} oscillateur${scannedCount > 1 ? "s" : ""} scanné${scannedCount > 1 ? "s" : ""}.`;
    return {
      verdict: "neutral",
      verdictLabel: "Aucune récente (≤ 10 barres)",
      summaryText: fallbackNote,
      totalClusters: clusters.length,
      recentBullCount: 0,
      recentBearCount: 0,
      latestCluster,
      latestConfirmBarsAgo,
      scannedCount,
    };
  }

  const bestRecent = [...recent].sort(
    (a, b) => Math.abs(b.signal) - Math.abs(a.signal) || b.confluence - a.confluence || b.confirmIndex - a.confirmIndex,
  )[0];
  const age = Math.max(0, totalBars - 1 - bestRecent.confirmIndex);
  const ageLabel = age === 0 ? "sur la dernière bougie" : `il y a ${age} bougie${age > 1 ? "s" : ""}`;
  const kindLabel = bestRecent.isBullish
    ? bestRecent.isHidden
      ? "Divergence positive cachée"
      : "Divergence positive régulière"
    : bestRecent.isHidden
      ? "Divergence négative cachée"
      : "Divergence négative régulière";

  const verdict: DivergenceVerdict = bestRecent.isBullish
    ? bestRecent.confluence >= 2 && !bestRecent.isHidden
      ? "strong_bull"
      : "bull"
    : bestRecent.confluence >= 2 && !bestRecent.isHidden
      ? "strong_bear"
      : "bear";

  const verdictLabel =
    verdict === "strong_bull"
      ? `Confluence Positive (${bestRecent.confluence} osc.)`
      : verdict === "bull"
        ? bestRecent.isHidden
          ? "Div. Positive Cachée"
          : "Div. Positive Confirmée"
        : verdict === "strong_bear"
          ? `Confluence Négative (${bestRecent.confluence} osc.)`
          : bestRecent.isHidden
            ? "Div. Négative Cachée"
            : "Div. Négative Confirmée";

  return {
    verdict,
    verdictLabel,
    summaryText: `${kindLabel} (${bestRecent.oscillatorLabels.join(", ")}) confirmée ${ageLabel}.`,
    totalClusters: clusters.length,
    recentBullCount,
    recentBearCount,
    latestCluster: bestRecent,
    latestConfirmBarsAgo: age,
    scannedCount,
  };
}
