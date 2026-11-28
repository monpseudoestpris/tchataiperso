/**
 * Indicateurs graphiques quantitatifs & institutionnels (Module Sprout).
 *
 * Calcule 100 % côté client (0 appel API) sur toute série OHLCV :
 * - Overlays : Phases de Stan Weinstein (1–4 autour de la 30 WMA hebdo), Minervini SEPA (SMA 150 + 7 règles),
 *   et Marqueurs sur bougies (Pocket Pivot, Episodic Pivot, VCP, NR7 + Inside Bar).
 * - Oscillateurs : TTM Squeeze (Bollinger dans Keltner + Momentum linéaire 4 nuances), Mansfield RS (52S),
 *   Ratio ATR (court/long), Frog-in-the-Pan ID glissant et Illiquidité d'Amihud glissante.
 */

import { atr, bollinger, ema, sma, type Num } from "./indicators";

export type WeinsteinStageNum = 1 | 2 | 3 | 4;

export type QuantCandleMarker = {
  time: string;
  position: "aboveBar" | "belowBar";
  shape: "arrowUp" | "arrowDown" | "circle" | "square";
  color: string;
  text: string;
};

export const WEINSTEIN_STAGE_COLORS: Record<WeinsteinStageNum, string> = {
  1: "#94a3b8", // Phase 1 : Fondation / Base latérale (Ardoise)
  2: "#10b981", // Phase 2 : Avancée haussière achetable (Émeraude)
  3: "#f59e0b", // Phase 3 : Distribution / Plafond (Ambre)
  4: "#f43f5e", // Phase 4 : Déclin baissier (Corail)
};

function isoMondayKey(dateStr: string): string {
  const clean = dateStr.slice(0, 10);
  const parts = clean.split("-").map(Number);
  if (parts.length < 3 || parts.some(n => !Number.isFinite(n))) return clean;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const dow = dt.getUTCDay(); // 0=dimanche .. 6=samedi
  const diffToMon = dow === 0 ? -6 : 1 - dow;
  dt.setUTCDate(dt.getUTCDate() + diffToMon);
  return dt.toISOString().slice(0, 10);
}

function estimateAverageDayGap(dates: string[]): number {
  if (dates.length < 3) return 1;
  const sampleCount = Math.min(dates.length - 1, 25);
  let sumDays = 0;
  let valid = 0;
  for (let i = dates.length - sampleCount; i < dates.length; i++) {
    const t0 = Date.parse(`${dates[i - 1].slice(0, 10)}T00:00:00Z`);
    const t1 = Date.parse(`${dates[i].slice(0, 10)}T00:00:00Z`);
    if (Number.isFinite(t0) && Number.isFinite(t1) && t1 >= t0) {
      sumDays += (t1 - t0) / 86_400_000;
      valid++;
    }
  }
  return valid > 0 ? sumDays / valid : 1;
}

/**
 * Calcule la MM 30 semaines de Stan Weinstein, la phase (1..4) barre par barre et les marqueurs de transition.
 * S'adapte automatiquement si le graphique est déjà en bougies hebdomadaires ou mensuelles.
 */
export function weinsteinStages(
  dates: string[],
  closes: number[],
  weeksPeriod = 30,
  slopeThresholdPct = 0.35,
  showTransitions = true,
): {
  ma: Num[];
  stage: (WeinsteinStageNum | null)[];
  regime: (1 | -1 | null)[];
  markers: QuantCandleMarker[];
} {
  const n = closes.length;
  const maOut: Num[] = new Array(n).fill(null);
  const stageOut: (WeinsteinStageNum | null)[] = new Array(n).fill(null);
  const regimeOut: (1 | -1 | null)[] = new Array(n).fill(null);
  const markers: QuantCandleMarker[] = [];
  if (n < 10 || weeksPeriod < 4) {
    return { ma: maOut, stage: stageOut, regime: regimeOut, markers };
  }

  const avgGap = estimateAverageDayGap(dates);
  const isDaily = avgGap < 4.2;

  if (!isDaily) {
    // Série déjà hebdomadaire ou mensuelle : calcul direct avec période adaptée
    const effPeriod = avgGap >= 20 ? Math.max(6, Math.round(weeksPeriod / 4.33)) : weeksPeriod;
    const lookbackSlope = avgGap >= 20 ? 1 : 4;
    const wma = sma(closes, effPeriod);
    for (let i = 0; i < n; i++) {
      const mNow = wma[i];
      const mPrev = i >= lookbackSlope ? wma[i - lookbackSlope] : null;
      maOut[i] = mNow;
      if (mNow == null || mNow <= 0 || mPrev == null || mPrev <= 0) continue;
      const slopePct = ((mNow / mPrev) - 1) * 100;
      const priorIdx = Math.max(0, i - lookbackSlope * 2);
      const mOlder = wma[priorIdx] ?? mPrev;
      let st: WeinsteinStageNum;
      if (closes[i] > mNow && slopePct > slopeThresholdPct) st = 2;
      else if (closes[i] < mNow && slopePct < -slopeThresholdPct) st = 4;
      else if (closes[i] >= mNow) st = mOlder < mPrev ? 3 : 1;
      else st = slopePct >= -slopeThresholdPct ? 1 : 4;
      stageOut[i] = st;
      regimeOut[i] = st === 2 ? 1 : st === 4 ? -1 : null;
    }
  } else {
    // Série journalière : agrégation hebdomadaire ISO exacte puis projection sur chaque séance
    const weekKeys: string[] = [];
    const weekCloses: number[] = [];
    const barWeekIndex: number[] = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      const wk = isoMondayKey(dates[i]);
      if (weekKeys.length === 0 || weekKeys[weekKeys.length - 1] !== wk) {
        weekKeys.push(wk);
        weekCloses.push(closes[i]);
      } else {
        weekCloses[weekCloses.length - 1] = closes[i];
      }
      barWeekIndex[i] = weekKeys.length - 1;
    }

    const wSma = sma(weekCloses, weeksPeriod);
    const wStage: (WeinsteinStageNum | null)[] = new Array(weekCloses.length).fill(null);
    for (let w = 0; w < weekCloses.length; w++) {
      const mNow = wSma[w];
      const mPrev = w >= 4 ? wSma[w - 4] : w >= 1 ? wSma[w - 1] : null;
      if (mNow == null || mNow <= 0 || mPrev == null || mPrev <= 0) continue;
      const slopePct = ((mNow / mPrev) - 1) * 100;
      const mOlder = (w >= 8 ? wSma[w - 8] : null) ?? mPrev;
      if (weekCloses[w] > mNow && slopePct > slopeThresholdPct) wStage[w] = 2;
      else if (weekCloses[w] < mNow && slopePct < -slopeThresholdPct) wStage[w] = 4;
      else if (weekCloses[w] >= mNow) wStage[w] = mOlder < mPrev ? 3 : 1;
      else wStage[w] = slopePct >= -slopeThresholdPct ? 1 : 4;
    }

    // Interpolation linéaire douce intra-semaine de la MM30 hebdo pour éviter l'effet d'escalier brutal
    const weekStartBar: number[] = new Array(weekKeys.length).fill(0);
    const weekEndBar: number[] = new Array(weekKeys.length).fill(0);
    for (let i = 0; i < n; i++) {
      const wi = barWeekIndex[i];
      if (i === 0 || barWeekIndex[i - 1] !== wi) weekStartBar[wi] = i;
      weekEndBar[wi] = i;
    }

    for (let i = 0; i < n; i++) {
      const wi = barWeekIndex[i];
      const curM = wSma[wi];
      const prevM = wi > 0 ? wSma[wi - 1] : null;
      if (curM != null && prevM != null) {
        const span = Math.max(1, weekEndBar[wi] - weekStartBar[wi] + 1);
        const frac = (i - weekStartBar[wi] + 1) / span;
        maOut[i] = prevM + (curM - prevM) * frac;
      } else {
        maOut[i] = curM;
      }
      const st = wStage[wi];
      // Si en cours de semaine le cours casse franchement la MM30, ajuster réactivement la phase affichée
      if (st != null && maOut[i] != null) {
        stageOut[i] = st;
        regimeOut[i] = st === 2 ? 1 : st === 4 ? -1 : null;
      }
    }
  }

  if (showTransitions) {
    const minBarsBetweenMarkers = isDaily ? 12 : 3;
    let lastStage: WeinsteinStageNum | null = null;
    let lastMarkerIdx = -minBarsBetweenMarkers;
    for (let i = 0; i < n; i++) {
      const st = stageOut[i];
      if (st == null) continue;
      if (lastStage !== null && st !== lastStage && i - lastMarkerIdx >= minBarsBetweenMarkers) {
        markers.push({
          time: dates[i],
          position: st === 2 ? "belowBar" : st === 4 ? "aboveBar" : "aboveBar",
          shape: st === 2 ? "arrowUp" : st === 4 ? "arrowDown" : "circle",
          color: WEINSTEIN_STAGE_COLORS[st],
          text: st === 2 ? "P2 ▲" : st === 4 ? "P4 ▼" : `P${st}`,
        });
        lastMarkerIdx = i;
        lastStage = st;
      } else if (lastStage === null) {
        lastStage = st;
      }
    }
  }

  return { ma: maOut, stage: stageOut, regime: regimeOut, markers };
}

/**
 * Minervini SEPA Trend Template : calcule la SMA 150 et colore chaque barre selon le score structurel (/7).
 */
export function minerviniSepaOverlay(
  highs: number[],
  lows: number[],
  closes: number[],
  smaPeriod = 150,
): {
  sma150: Num[];
  score7: (number | null)[];
  colors: string[];
  regime: (1 | -1 | null)[];
} {
  const n = closes.length;
  const s50 = sma(closes, 50);
  const s150 = sma(closes, smaPeriod);
  const s200 = sma(closes, 200);
  const score7: (number | null)[] = new Array(n).fill(null);
  const colors: string[] = new Array(n).fill("#94a3b8");
  const regime: (1 | -1 | null)[] = new Array(n).fill(null);

  for (let i = 0; i < n; i++) {
    const m50 = s50[i];
    const m150 = s150[i];
    const m200 = s200[i];
    const m200Prev = i >= 20 ? s200[i - 20] : null;
    if (m50 == null || m150 == null || m200 == null || m200Prev == null) continue;

    const winStart = Math.max(0, i - 251);
    let hi52 = -Infinity;
    let lo52 = Infinity;
    for (let j = winStart; j <= i; j++) {
      if (highs[j] > hi52) hi52 = highs[j];
      if (lows[j] < lo52) lo52 = lows[j];
    }
    const c = closes[i];
    const pts =
      Number(c > m150 && c > m200) +
      Number(m150 > m200) +
      Number(m200 > m200Prev) +
      Number(m50 > m150 && m50 > m200) +
      Number(c > m50) +
      Number(lo52 > 0 && c >= 1.3 * lo52) +
      Number(hi52 > 0 && c >= 0.75 * hi52);

    score7[i] = pts;
    if (pts === 7) {
      colors[i] = "#10b981";
      regime[i] = 1;
    } else if (pts >= 5) {
      colors[i] = "#f59e0b";
      regime[i] = null;
    } else {
      colors[i] = "#f43f5e";
      regime[i] = -1;
    }
  }

  return { sma150: s150, score7, colors, regime };
}

/**
 * Détecte sur l'historique complet les marqueurs Pocket Pivot (PP), Episodic Pivot (EP), VCP et NR7+IB.
 */
export function pivotAndCompressionMarkers(
  dates: string[],
  opens: number[],
  highs: number[],
  lows: number[],
  closes: number[],
  volumes: number[],
  opts: {
    showPP?: boolean;
    showEP?: boolean;
    showVCP?: boolean;
    showNR7?: boolean;
  } = {},
): QuantCandleMarker[] {
  const { showPP = true, showEP = true, showVCP = true, showNR7 = false } = opts;
  const n = closes.length;
  const out: QuantCandleMarker[] = [];
  if (n < 25) return out;

  const s10 = sma(closes, 10);
  const s50 = sma(closes, 50);
  const s200 = sma(closes, 200);
  const atr14 = atr(highs, lows, closes, 14);

  let lastVcpIdx = -15;
  let lastPpIdx = -3;

  for (let i = 21; i < n; i++) {
    // 1. Episodic Pivot (Stockbee / Qullamaggie)
    if (showEP && closes[i - 1] > 0) {
      const gapPct = ((opens[i] / closes[i - 1]) - 1) * 100;
      const dayRet = ((closes[i] / closes[i - 1]) - 1) * 100;
      let vSum = 0;
      let vCnt = 0;
      for (let j = i - 20; j < i; j++) {
        if (volumes[j] > 0) {
          vSum += volumes[j];
          vCnt++;
        }
      }
      const avgV20 = vCnt >= 5 ? vSum / vCnt : 0;
      const rng = highs[i] - lows[i];
      const upperHalf = rng <= 0 || closes[i] - lows[i] >= 0.45 * rng;
      const a14 = atr14[i];
      const okStop = a14 == null || a14 <= 0 || rng <= 2.5 * a14;
      if (
        (gapPct >= 8 || dayRet >= 10) &&
        closes[i] >= opens[i] * 0.98 &&
        avgV20 > 0 &&
        volumes[i] >= 2.0 * avgV20 &&
        upperHalf &&
        okStop
      ) {
        out.push({
          time: dates[i],
          position: "belowBar",
          shape: "arrowUp",
          color: "#0ea5e9",
          text: "EP",
        });
        continue;
      }
    }

    // 2. Pocket Pivot (Morales & Kacher)
    if (showPP && i >= 50 && i - lastPpIdx >= 3 && closes[i] > closes[i - 1] && volumes[i] > 0) {
      const m10 = s10[i];
      const m50 = s50[i];
      const m200 = s200[i];
      if (m50 != null && closes[i] >= m50 && (m200 == null || closes[i] >= m200)) {
        let maxDownVol = 0;
        let hasDown = false;
        for (let j = i - 10; j < i; j++) {
          if (closes[j] < closes[j - 1]) {
            hasDown = true;
            if (volumes[j] > maxDownVol) maxDownVol = volumes[j];
          }
        }
        const nearMa = (m10 != null && lows[i] <= 1.035 * m10) || lows[i] <= 1.05 * m50;
        if (hasDown && volumes[i] > maxDownVol && nearMa) {
          out.push({
            time: dates[i],
            position: "belowBar",
            shape: "arrowUp",
            color: "#10b981",
            text: "PP",
          });
          lastPpIdx = i;
        }
      }
    }

    // 3. VCP (Volatility Contraction Pattern)
    if (showVCP && i >= 60 && i - lastVcpIdx >= 12) {
      const winDepth = (a: number, b: number) => {
        let hh = -Infinity;
        let ll = Infinity;
        for (let k = a; k < b; k++) {
          if (highs[k] > hh) hh = highs[k];
          if (lows[k] < ll) ll = lows[k];
        }
        return hh > 0 ? (hh - ll) / hh : 1;
      };
      const dOld = winDepth(i - 59, i - 29);
      const dMid = winDepth(i - 29, i - 9);
      const dNow = winDepth(i - 9, i + 1);
      let hi60 = 0;
      for (let k = i - 59; k <= i; k++) if (highs[k] > hi60) hi60 = highs[k];
      let v5 = 0;
      for (let k = i - 4; k <= i; k++) v5 += volumes[k];
      v5 /= 5;
      let v30 = 0;
      for (let k = i - 34; k <= i - 5; k++) v30 += volumes[k];
      v30 /= 30;
      const m50 = s50[i];
      if (
        dNow < 0.12 &&
        dNow < 0.75 * dMid &&
        dMid < 0.9 * dOld &&
        hi60 > 0 &&
        closes[i] >= 0.85 * hi60 &&
        (m50 == null || closes[i] >= 0.97 * m50) &&
        (v30 <= 0 || v5 <= 0.9 * v30)
      ) {
        out.push({
          time: dates[i],
          position: "aboveBar",
          shape: "square",
          color: "#f59e0b",
          text: "VCP",
        });
        lastVcpIdx = i;
      }
    }

    // 4. Double compression Crabel NR7 + Inside Bar (en tendance haussière > SMA50)
    if (showNR7 && i >= 7) {
      const m50 = s50[i];
      if (m50 == null || closes[i] >= m50) {
        const curRng = highs[i] - lows[i];
        let minPrev6 = Infinity;
        for (let k = i - 6; k < i; k++) {
          const r = highs[k] - lows[k];
          if (r < minPrev6) minPrev6 = r;
        }
        const isInside = highs[i] < highs[i - 1] && lows[i] > lows[i - 1];
        if (curRng > 0 && curRng <= minPrev6 && isInside) {
          out.push({
            time: dates[i],
            position: "aboveBar",
            shape: "circle",
            color: "#a855f7",
            text: "NR7",
          });
        }
      }
    }
  }

  return out;
}

function linearRegressionEndValue(slice: number[]): number {
  const m = slice.length;
  if (m < 2) return slice[m - 1] ?? 0;
  const xMean = (m - 1) / 2;
  let ySum = 0;
  for (let i = 0; i < m; i++) ySum += slice[i];
  const yMean = ySum / m;
  let num = 0;
  let den = 0;
  for (let i = 0; i < m; i++) {
    const dx = i - xMean;
    num += dx * (slice[i] - yMean);
    den += dx * dx;
  }
  const slope = den > 0 ? num / den : 0;
  return yMean + slope * (m - 1 - xMean);
}

/**
 * TTM Squeeze (John Carter) : Bandes de Bollinger (20; 2σ) dans Keltner (20; 1,5×ATR)
 * + oscillateur de momentum par régression linéaire à 4 nuances.
 */
export function ttmSqueeze(
  highs: number[],
  lows: number[],
  closes: number[],
  period = 20,
  bbMult = 2.0,
  kcMult = 1.5,
): {
  momentum: Num[];
  histColors: string[];
  squeezeOn: (boolean | null)[];
  dotColors: string[];
} {
  const n = closes.length;
  const bb = bollinger(closes, period, bbMult);
  const kcMid = ema(closes, period);
  const kcAtr = atr(highs, lows, closes, period);
  const smaMid = sma(closes, period);

  const momentum: Num[] = new Array(n).fill(null);
  const histColors: string[] = new Array(n).fill("#64748b");
  const squeezeOn: (boolean | null)[] = new Array(n).fill(null);
  const dotColors: string[] = new Array(n).fill("#94a3b8");

  const rawDelta: Num[] = new Array(n).fill(null);
  for (let i = period - 1; i < n; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (highs[j] > hh) hh = highs[j];
      if (lows[j] < ll) ll = lows[j];
    }
    const midHl = (hh + ll) / 2;
    const sm = smaMid[i] ?? midHl;
    rawDelta[i] = closes[i] - (midHl + sm) / 2;

    const bu = bb.upper[i];
    const bl = bb.lower[i];
    const km = kcMid[i];
    const ka = kcAtr[i];
    if (bu != null && bl != null && km != null && ka != null) {
      const ku = km + kcMult * ka;
      const kl = km - kcMult * ka;
      const on = bu < ku && bl > kl;
      squeezeOn[i] = on;
      dotColors[i] = on ? "#f43f5e" : "#10b981";
    }
  }

  for (let i = period * 2 - 2; i < n; i++) {
    const windowVals: number[] = [];
    let ok = true;
    for (let j = i - period + 1; j <= i; j++) {
      const v = rawDelta[j];
      if (v == null) {
        ok = false;
        break;
      }
      windowVals.push(v);
    }
    if (!ok) continue;
    const mom = linearRegressionEndValue(windowVals);
    momentum[i] = mom;
    const prevMom = momentum[i - 1] ?? 0;
    if (mom >= 0) {
      histColors[i] = mom >= prevMom ? "#10b981dd" : "#05966988";
    } else {
      histColors[i] = mom <= prevMom ? "#f43f5edd" : "#e11d4888";
    }
  }

  return { momentum, histColors, squeezeOn, dotColors };
}

/**
 * Force Relative de Mansfield sur 52 semaines (ligne zéro horizontale).
 */
export function mansfieldRs(
  dates: string[],
  closes: number[],
  weeksPeriod = 52,
  annualBenchmarkDriftPct = 8.0,
): Num[] {
  const n = closes.length;
  const out: Num[] = new Array(n).fill(null);
  if (n < 20 || weeksPeriod < 10) return out;

  const avgGap = estimateAverageDayGap(dates);
  const barsPeriod = avgGap < 4.2 ? Math.round(weeksPeriod * 5) : avgGap >= 20 ? Math.max(6, Math.round(weeksPeriod / 4.33)) : weeksPeriod;
  const perBarDrift = Math.pow(1 + annualBenchmarkDriftPct / 100, avgGap / 365.25);

  const drs: number[] = new Array(n);
  let bench = 100;
  for (let i = 0; i < n; i++) {
    if (i > 0) bench *= perBarDrift;
    drs[i] = (closes[i] / bench) * 100;
  }

  const drsSma = sma(drs, barsPeriod);
  for (let i = 0; i < n; i++) {
    const m = drsSma[i];
    if (m != null && m > 0) {
      out[i] = ((drs[i] / m) - 1) * 100;
    }
  }
  return out;
}

/**
 * Ratio d'ATR court / long (ex. ATR 5 / ATR 60) mesurant la contraction auto-adaptative de volatilité.
 */
export function atrRatio(
  highs: number[],
  lows: number[],
  closes: number[],
  fastPeriod = 5,
  slowPeriod = 60,
): Num[] {
  const n = closes.length;
  const aFast = atr(highs, lows, closes, fastPeriod);
  const aSlow = atr(highs, lows, closes, slowPeriod);
  const out: Num[] = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const f = aFast[i];
    const s = aSlow[i];
    if (f != null && s != null && s > 0) {
      out[i] = f / s;
    }
  }
  return out;
}

/**
 * Frog-in-the-Pan Information Discreteness (Da, Gurun & Warachka) glissant :
 * ID = sgn(PRET) × (%neg − %pos). Négatif = progression régulière continue.
 */
export function frogInPanRolling(closes: number[], windowBars = 126): Num[] {
  const n = closes.length;
  const out: Num[] = new Array(n).fill(null);
  if (windowBars < 15 || n <= windowBars) return out;

  for (let i = windowBars; i < n; i++) {
    const c0 = closes[i - windowBars];
    const c1 = closes[i];
    if (c0 <= 0) continue;
    const pret = c1 / c0 - 1;
    if (pret === 0) {
      out[i] = 0;
      continue;
    }
    let pos = 0;
    let neg = 0;
    let span = 0;
    for (let j = i - windowBars + 1; j <= i; j++) {
      if (closes[j - 1] <= 0) continue;
      const diff = closes[j] - closes[j - 1];
      span++;
      if (diff > 0) pos++;
      else if (diff < 0) neg++;
    }
    if (span > 0) {
      const sgn = pret > 0 ? 1 : -1;
      out[i] = sgn * ((neg - pos) / span);
    }
  }
  return out;
}

/**
 * Ratio d'illiquidité d'Amihud (2002) glissant : moyenne de |R_t| (%) par million de devise échangé.
 */
export function amihudRolling(closes: number[], volumes: number[], windowBars = 21): Num[] {
  const n = closes.length;
  const out: Num[] = new Array(n).fill(null);
  if (windowBars < 5 || n <= windowBars) return out;

  const dailyIlliq: Num[] = new Array(n).fill(null);
  for (let i = 1; i < n; i++) {
    const prev = closes[i - 1];
    const turn = closes[i] * volumes[i];
    if (prev > 0 && turn > 100) {
      const absRetPct = Math.abs(closes[i] / prev - 1) * 100;
      dailyIlliq[i] = absRetPct / (turn / 1_000_000);
    }
  }

  for (let i = windowBars; i < n; i++) {
    const terms: number[] = [];
    for (let j = i - windowBars + 1; j <= i; j++) {
      const v = dailyIlliq[j];
      if (v != null && Number.isFinite(v)) terms.push(v);
    }
    if (terms.length >= Math.max(3, Math.floor(windowBars * 0.4))) {
      terms.sort((a, b) => a - b);
      const cap = terms[Math.min(terms.length - 1, Math.floor(0.95 * terms.length))];
      let sum = 0;
      for (const x of terms) sum += Math.min(x, cap);
      out[i] = sum / terms.length;
    }
  }
  return out;
}
