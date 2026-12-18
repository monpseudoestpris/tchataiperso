/**
 * Moteur de calcul pur TypeScript d'Ichimoku Kinko Hyo (Goichi Hosoda)
 * + générateur de créneaux temporels futurs pour le Kumo projeté (+26)
 * + moteur de diagnostic pédagogique en direct (`analyzeIchimokuState`).
 *
 * Zéro dépendance externe, 100 % déterministe, sans look-ahead (compatible Mode Jeu & Hors-Ligne).
 */

import type { Time, UTCTimestamp } from "lightweight-charts";

import type { BarInterval } from "./bar-aggregation";
import type { Num } from "./indicators";

export type IchimokuOptions = {
  tenkanPeriod: number;
  kijunPeriod: number;
  senkouBPeriod: number;
  displacement: number;
};

export type IchimokuPresetId = "classic" | "crypto" | "fast";

export type IchimokuPreset = {
  id: IchimokuPresetId;
  label: string;
  subtitle: string;
  params: IchimokuOptions;
};

export const ICHIMOKU_PRESETS: readonly IchimokuPreset[] = [
  {
    id: "classic",
    label: "Classique (9 / 26 / 52)",
    subtitle: "Actions, indices, Forex — paramètres historiques de Goichi Hosoda",
    params: { tenkanPeriod: 9, kijunPeriod: 26, senkouBPeriod: 52, displacement: 26 },
  },
  {
    id: "crypto",
    label: "Crypto 24/7 (20 / 60 / 120)",
    subtitle: "Marchés ouverts 7j/7 — nuage plus lisse, moins de faux signaux",
    params: { tenkanPeriod: 20, kijunPeriod: 60, senkouBPeriod: 120, displacement: 30 },
  },
  {
    id: "fast",
    label: "Réactif / Swing (7 / 22 / 44)",
    subtitle: "Adapté aux semaines boursières de 5 jours — signaux plus précoces",
    params: { tenkanPeriod: 7, kijunPeriod: 22, senkouBPeriod: 44, displacement: 22 },
  },
];

export type IchimokuCrossQuality = "strong" | "neutral" | "weak" | null;
export type IchimokuTwistDir = "bullish" | "bearish" | null;

export type IchimokuSignals = {
  kumoBreakoutUp: boolean[];
  kumoBreakoutDown: boolean[];
  tkCrossUp: boolean[];
  tkCrossDown: boolean[];
  tkCrossQuality: IchimokuCrossQuality[];
  /** Longueur N + displacement (inclut les twists détectés dans le nuage futur). */
  kumoTwist: IchimokuTwistDir[];
};

export type IchimokuResult = {
  tenkan: Num[];
  kijun: Num[];
  /** Senkou Span A alignée à `t + displacement` (longueur `N + displacement`). */
  ssa: Num[];
  /** Senkou Span B alignée à `t + displacement` (longueur `N + displacement`). */
  ssb: Num[];
  /** Chikou Span alignée à `t - displacement` (longueur `N`, `null` sur les `displacement` dernières barres). */
  chikou: Num[];
  displacement: number;
  signals: IchimokuSignals;
};

export type IchimokuPillarStatus = "bull" | "neutral" | "bear";

export type IchimokuPillar = {
  id: "kumo_position" | "future_kumo" | "tk_momentum" | "chikou_filter" | "structure_flats";
  label: string;
  status: IchimokuPillarStatus;
  headline: string;
  detail: string;
};

export type IchimokuVerdict = "strong_bull" | "bull" | "neutral" | "bear" | "strong_bear";

export type IchimokuDiagnostic = {
  insufficientData: boolean;
  verdict: IchimokuVerdict;
  verdictLabel: string;
  /** Score de 0 à 5 (1 par pilier haussier, 0.5 par pilier neutre). */
  score: number;
  bullCount: number;
  bearCount: number;
  sanYaku: "koten" | "gyakuten" | "none";
  futureTwist: IchimokuTwistDir;
  futureTwistBarsAhead: number | null;
  elasticWarning: "overextended_up" | "overextended_down" | null;
  pillars: IchimokuPillar[];
  levels: {
    close: number | null;
    tenkan: number | null;
    kijun: number | null;
    ssa: number | null;
    ssb: number | null;
    futureSsa: number | null;
    futureSsb: number | null;
    cloudThicknessPct: number | null;
    kijunDistancePct: number | null;
    flatKijunLevel: number | null;
    flatSsbLevel: number | null;
  };
  summaryText: string;
};

function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

/** Calcule (Max(High, period) + Min(Low, period)) / 2 sur fenêtre glissante. */
export function rollingMidpoint(
  highs: readonly number[],
  lows: readonly number[],
  period: number,
): Num[] {
  const n = Math.min(highs.length, lows.length);
  const p = clampInt(period, 1, 500, 9);
  const out: Num[] = new Array<Num>(n).fill(null);
  if (n < p) return out;

  for (let i = p - 1; i < n; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    let valid = true;
    for (let j = i - p + 1; j <= i; j++) {
      const h = highs[j];
      const l = lows[j];
      if (!Number.isFinite(h) || !Number.isFinite(l)) {
        valid = false;
        break;
      }
      if (h > hi) hi = h;
      if (l < lo) lo = l;
    }
    if (valid && Number.isFinite(hi) && Number.isFinite(lo)) {
      out[i] = (hi + lo) / 2;
    }
  }
  return out;
}

export function computeIchimoku(
  highs: readonly number[],
  lows: readonly number[],
  closes: readonly number[],
  options: Partial<IchimokuOptions> = {},
): IchimokuResult {
  const n = Math.min(highs.length, lows.length, closes.length);
  const tenkanPeriod = clampInt(options.tenkanPeriod ?? 9, 2, 100, 9);
  const kijunPeriod = clampInt(options.kijunPeriod ?? 26, 5, 200, 26);
  const senkouBPeriod = clampInt(options.senkouBPeriod ?? 52, 10, 300, 52);
  const displacement = clampInt(options.displacement ?? 26, 1, 100, 26);

  const tenkan = rollingMidpoint(highs.slice(0, n), lows.slice(0, n), tenkanPeriod);
  const kijun = rollingMidpoint(highs.slice(0, n), lows.slice(0, n), kijunPeriod);
  const ssbRaw = rollingMidpoint(highs.slice(0, n), lows.slice(0, n), senkouBPeriod);

  const extLen = n + displacement;
  const ssa: Num[] = new Array<Num>(extLen).fill(null);
  const ssb: Num[] = new Array<Num>(extLen).fill(null);
  const chikou: Num[] = new Array<Num>(n).fill(null);

  for (let i = 0; i < n; i++) {
    const t = tenkan[i];
    const k = kijun[i];
    if (t != null && k != null) {
      ssa[i + displacement] = (t + k) / 2;
    }
    const b = ssbRaw[i];
    if (b != null) {
      ssb[i + displacement] = b;
    }
    if (i >= displacement && Number.isFinite(closes[i])) {
      chikou[i - displacement] = closes[i];
    }
  }

  const kumoBreakoutUp = new Array<boolean>(n).fill(false);
  const kumoBreakoutDown = new Array<boolean>(n).fill(false);
  const tkCrossUp = new Array<boolean>(n).fill(false);
  const tkCrossDown = new Array<boolean>(n).fill(false);
  const tkCrossQuality = new Array<IchimokuCrossQuality>(n).fill(null);
  const kumoTwist = new Array<IchimokuTwistDir>(extLen).fill(null);

  for (let i = 1; i < n; i++) {
    const c = closes[i];
    const pc = closes[i - 1];
    const a = ssa[i];
    const b = ssb[i];
    const pa = ssa[i - 1];
    const pb = ssb[i - 1];

    if (
      Number.isFinite(c) &&
      Number.isFinite(pc) &&
      a != null &&
      b != null &&
      pa != null &&
      pb != null
    ) {
      const top = Math.max(a, b);
      const bot = Math.min(a, b);
      const prevTop = Math.max(pa, pb);
      const prevBot = Math.min(pa, pb);
      if (c > top && pc <= prevTop) {
        kumoBreakoutUp[i] = true;
      } else if (c < bot && pc >= prevBot) {
        kumoBreakoutDown[i] = true;
      }
    }

    const t = tenkan[i];
    const k = kijun[i];
    const pt = tenkan[i - 1];
    const pk = kijun[i - 1];
    if (t != null && k != null && pt != null && pk != null) {
      const crossedUp = t > k && pt <= pk;
      const crossedDown = t < k && pt >= pk;
      if (crossedUp) {
        tkCrossUp[i] = true;
        if (a != null && b != null) {
          const top = Math.max(a, b);
          const bot = Math.min(a, b);
          tkCrossQuality[i] = t > top ? "strong" : t < bot ? "weak" : "neutral";
        } else {
          tkCrossQuality[i] = "neutral";
        }
      } else if (crossedDown) {
        tkCrossDown[i] = true;
        if (a != null && b != null) {
          const top = Math.max(a, b);
          const bot = Math.min(a, b);
          tkCrossQuality[i] = t < bot ? "strong" : t > top ? "weak" : "neutral";
        } else {
          tkCrossQuality[i] = "neutral";
        }
      }
    }
  }

  for (let j = 1; j < extLen; j++) {
    const a = ssa[j];
    const b = ssb[j];
    const pa = ssa[j - 1];
    const pb = ssb[j - 1];
    if (a == null || b == null || pa == null || pb == null) continue;
    const prevDiff = pa - pb;
    const diff = a - b;
    if (diff > 0 && prevDiff <= 0) {
      kumoTwist[j] = "bullish";
    } else if (diff < 0 && prevDiff >= 0) {
      kumoTwist[j] = "bearish";
    }
  }

  return {
    tenkan,
    kijun,
    ssa,
    ssb,
    chikou,
    displacement,
    signals: {
      kumoBreakoutUp,
      kumoBreakoutDown,
      tkCrossUp,
      tkCrossDown,
      tkCrossQuality,
      kumoTwist,
    },
  };
}

function formatUtcIsoDate(d: Date): string {
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function addMonthsClampedUtc(year: number, monthIdx: number, day: number, deltaMonths: number): Date {
  const totalMonths = year * 12 + monthIdx + deltaMonths;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);
  return new Date(Date.UTC(targetYear, targetMonth, clampedDay));
}

/**
 * Génère `count` créneaux temporels futurs strictement croissants pour projeter
 * le nuage Kumo (`+displacement` barres) sur Lightweight Charts v5.
 */
export function buildFutureChartTimes(
  dates: readonly string[],
  count: number,
  interval: BarInterval = "day",
): Time[] {
  const steps = clampInt(count, 0, 120, 0);
  if (steps === 0 || dates.length === 0) return [];
  const lastRaw = dates[dates.length - 1];
  const out: Time[] = [];

  // Mode intraday ("YYYY-MM-DD HH:MM") -> timestamps UTC espacés du pas médian observé
  if (lastRaw.length > 10) {
    const parseSec = (s: string) => Date.parse(s.replace(" ", "T") + ":00Z") / 1000;
    const lastSec = parseSec(lastRaw);
    if (!Number.isFinite(lastSec)) return [];
    const diffs: number[] = [];
    for (let i = Math.max(1, dates.length - 20); i < dates.length; i++) {
      const d = parseSec(dates[i]) - parseSec(dates[i - 1]);
      if (Number.isFinite(d) && d > 0) diffs.push(d);
    }
    diffs.sort((a, b) => a - b);
    const stepSec = diffs.length > 0 ? diffs[Math.floor(diffs.length / 2)] : 3600;
    for (let k = 1; k <= steps; k++) {
      out.push((lastSec + k * stepSec) as UTCTimestamp);
    }
    return out;
  }

  // Mode journalier / hebdo / mensuel / trimestriel ("YYYY-MM-DD")
  const [yStr, mStr, dStr] = lastRaw.slice(0, 10).split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return [];

  if (interval === "month" || interval === "quarter") {
    const stepMonths = interval === "quarter" ? 3 : 1;
    for (let k = 1; k <= steps; k++) {
      const next = addMonthsClampedUtc(y, m - 1, d, k * stepMonths);
      out.push(formatUtcIsoDate(next));
    }
    return out;
  }

  const cursor = new Date(Date.UTC(y, m - 1, d));
  if (interval === "week") {
    for (let k = 1; k <= steps; k++) {
      cursor.setUTCDate(cursor.getUTCDate() + 7);
      out.push(formatUtcIsoDate(cursor));
    }
    return out;
  }

  // Jours ouvrés (lundi à vendredi)
  let added = 0;
  while (added < steps) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const dow = cursor.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    out.push(formatUtcIsoDate(cursor));
    added++;
  }
  return out;
}

/** Détecte un plateau horizontal (plat de Kijun ou plat de SSB) sur au moins `minRun` barres consécutives. */
export function detectFlatLevel(
  series: readonly Num[],
  endIdx: number,
  minRun = 5,
  lookback = 18,
): number | null {
  const stop = Math.min(endIdx, series.length - 1);
  if (stop < minRun - 1) return null;
  const start = Math.max(0, stop - lookback);
  let runVal: number | null = null;
  let runLen = 0;
  for (let i = stop; i >= start; i--) {
    const v = series[i];
    if (v == null || !Number.isFinite(v)) {
      runVal = null;
      runLen = 0;
      continue;
    }
    if (runVal != null && Math.abs(v - runVal) <= Math.max(1e-6, Math.abs(runVal) * 1e-4)) {
      runLen++;
      if (runLen >= minRun) return runVal;
    } else {
      runVal = v;
      runLen = 1;
    }
  }
  return null;
}

function fmtPrice(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return Math.abs(v) >= 100 ? v.toFixed(2) : v.toFixed(3).replace(/0$/, "");
}

/**
 * Analyse déterministe complète de l'état Ichimoku sur la dernière séance disponible.
 * Fournit un diagnostic pédagogique en 5 piliers pour la grande aide d'interprétation.
 */
export function analyzeIchimokuState(
  highs: readonly number[],
  lows: readonly number[],
  closes: readonly number[],
  result: IchimokuResult,
): IchimokuDiagnostic {
  const n = closes.length;
  const last = n - 1;
  const d = result.displacement;

  const emptyLevels: IchimokuDiagnostic["levels"] = {
    close: last >= 0 && Number.isFinite(closes[last]) ? closes[last] : null,
    tenkan: last >= 0 ? result.tenkan[last] ?? null : null,
    kijun: last >= 0 ? result.kijun[last] ?? null : null,
    ssa: last >= 0 ? result.ssa[last] ?? null : null,
    ssb: last >= 0 ? result.ssb[last] ?? null : null,
    futureSsa: last >= 0 ? result.ssa[last + d] ?? null : null,
    futureSsb: last >= 0 ? result.ssb[last + d] ?? null : null,
    cloudThicknessPct: null,
    kijunDistancePct: null,
    flatKijunLevel: null,
    flatSsbLevel: null,
  };

  if (n === 0 || emptyLevels.close == null || (emptyLevels.tenkan == null && emptyLevels.kijun == null)) {
    return {
      insufficientData: true,
      verdict: "neutral",
      verdictLabel: "Historique insuffisant",
      score: 0,
      bullCount: 0,
      bearCount: 0,
      sanYaku: "none",
      futureTwist: null,
      futureTwistBarsAhead: null,
      elasticWarning: null,
      pillars: [],
      levels: emptyLevels,
      summaryText:
        "Il faut davantage de séances sur ce graphique pour calculer l'ensemble des lignes Ichimoku (Tenkan 9, Kijun 26, Senkou B 52).",
    };
  }

  const close = emptyLevels.close;
  const tenkan = emptyLevels.tenkan;
  const kijun = emptyLevels.kijun;
  const ssa = emptyLevels.ssa;
  const ssb = emptyLevels.ssb;
  const futureSsa = emptyLevels.futureSsa;
  const futureSsb = emptyLevels.futureSsb;

  const cloudTop = ssa != null && ssb != null ? Math.max(ssa, ssb) : null;
  const cloudBot = ssa != null && ssb != null ? Math.min(ssa, ssb) : null;
  const cloudThicknessPct =
    cloudTop != null && cloudBot != null && close > 0
      ? ((cloudTop - cloudBot) / close) * 100
      : null;
  const kijunDistancePct =
    kijun != null && kijun > 0 ? ((close - kijun) / kijun) * 100 : null;

  const flatKijunLevel = detectFlatLevel(result.kijun, last, 5, 16);
  const flatSsbLevel = detectFlatLevel(result.ssb, last + d, 6, 26);

  // Détection d'un Kumo Twist dans le nuage futur (indices last+1 .. last+d)
  let futureTwist: IchimokuTwistDir = null;
  let futureTwistBarsAhead: number | null = null;
  for (let k = 1; k <= d; k++) {
    const tw = result.signals.kumoTwist[last + k];
    if (tw) {
      futureTwist = tw;
      futureTwistBarsAhead = k;
      break;
    }
  }

  // Pilier 1 : Cours vs Nuage (Kumo)
  let kumoStatus: IchimokuPillarStatus = "neutral";
  let kumoHeadline = "Nuage non encore formé";
  let kumoDetail =
    "Il faut au moins 52 + 26 séances pour disposer d'un nuage Kumo complet sous le prix actuel.";
  let priceVsCloud: "above" | "inside" | "below" | "unknown" = "unknown";
  if (cloudTop != null && cloudBot != null) {
    const thickLabel =
      cloudThicknessPct != null
        ? cloudThicknessPct >= 5
          ? `nuage épais (${cloudThicknessPct.toFixed(1)} %, solide zone tampon)`
          : `nuage fin (${cloudThicknessPct.toFixed(1)} %, plus facile à traverser)`
        : "";
    if (close > cloudTop) {
      priceVsCloud = "above";
      kumoStatus = "bull";
      kumoHeadline = "Cours au-dessus du Kumo";
      kumoDetail = `Tendance de fond haussière : le prix (${fmtPrice(close)}) évolue au-dessus du sommet du nuage (${fmtPrice(cloudTop)}), ${thickLabel}.`;
    } else if (close < cloudBot) {
      priceVsCloud = "below";
      kumoStatus = "bear";
      kumoHeadline = "Cours sous le Kumo";
      kumoDetail = `Tendance de fond baissière : le prix (${fmtPrice(close)}) reste sous le plancher du nuage (${fmtPrice(cloudBot)}), qui agit comme plafond de résistance (${thickLabel}).`;
    } else {
      priceVsCloud = "inside";
      kumoStatus = "neutral";
      kumoHeadline = "Cours dans le Kumo (Zone neutre)";
      kumoDetail = `Zone d'équilibre et de turbulences entre ${fmtPrice(cloudBot)} et ${fmtPrice(cloudTop)} : mieux vaut attendre une sortie franche en clôture.`;
    }
  }

  // Pilier 2 : Nuage futur (+displacement) & Twist
  let futureStatus: IchimokuPillarStatus = "neutral";
  let futureHeadline = "Nuage futur en construction";
  let futureDetail = "Pas encore assez d'historique pour projeter SSA et SSB dans le futur.";
  if (futureSsa != null && futureSsb != null) {
    const twistNote =
      futureTwist === "bullish"
        ? ` Twist haussier projeté dans ~${futureTwistBarsAhead} séances (zone de vulnérabilité / retournement potentiel).`
        : futureTwist === "bearish"
          ? ` Twist baissier projeté dans ~${futureTwistBarsAhead} séances (vigilance sur un essoufflement).`
          : "";
    if (futureSsa > futureSsb) {
      futureStatus = "bull";
      futureHeadline = futureTwist ? "Kumo futur vert · Twist détecté" : "Kumo futur haussier (vert)";
      futureDetail = `SSA projetée (${fmtPrice(futureSsa)}) > SSB (${fmtPrice(futureSsb)}) : la dynamique projetée à +${d} périodes reste constructive.${twistNote}`;
    } else if (futureSsa < futureSsb) {
      futureStatus = "bear";
      futureHeadline = futureTwist ? "Kumo futur rouge · Twist détecté" : "Kumo futur baissier (rouge)";
      futureDetail = `SSA projetée (${fmtPrice(futureSsa)}) < SSB (${fmtPrice(futureSsb)}) : la projection à +${d} périodes traduit une pression vendeuse.${twistNote}`;
    } else {
      futureStatus = "neutral";
      futureHeadline = "Kumo futur en croisement (Twist)";
      futureDetail = `SSA et SSB convergent exactement au niveau ${fmtPrice(futureSsa)} : point d'inflexion à surveiller.${twistNote}`;
    }
  }

  // Pilier 3 : Tenkan vs Kijun & Effet élastique
  let tkStatus: IchimokuPillarStatus = "neutral";
  let tkHeadline = "Tenkan / Kijun en cours de calcul";
  let tkDetail = "En attente de la Kijun-sen (26 séances).";
  let elasticWarning: IchimokuDiagnostic["elasticWarning"] = null;
  if (kijunDistancePct != null && kijunDistancePct > 8) {
    elasticWarning = "overextended_up";
  } else if (kijunDistancePct != null && kijunDistancePct < -8) {
    elasticWarning = "overextended_down";
  }

  if (tenkan != null && kijun != null) {
    const elasticNote =
      elasticWarning === "overextended_up"
        ? ` Attention « effet élastique » : le prix est +${kijunDistancePct!.toFixed(1)} % au-dessus de la Kijun, risque de respiration vers ${fmtPrice(kijun)}.`
        : elasticWarning === "overextended_down"
          ? ` Écart tendu (${kijunDistancePct!.toFixed(1)} % sous la Kijun) : risque de rebond technique vers ${fmtPrice(kijun)}.`
          : "";
    if (tenkan > kijun) {
      tkStatus = "bull";
      tkHeadline = "Tenkan > Kijun (Momentum haussier)";
      tkDetail = `La ligne rapide Tenkan (${fmtPrice(tenkan)}) domine la Kijun (${fmtPrice(kijun)}), soutenant la pression acheteuse.${elasticNote}`;
    } else if (tenkan < kijun) {
      tkStatus = "bear";
      tkHeadline = "Tenkan < Kijun (Momentum baissier)";
      tkDetail = `La Tenkan (${fmtPrice(tenkan)}) reste sous la Kijun (${fmtPrice(kijun)}), signe d'un courant vendeur à court/moyen terme.${elasticNote}`;
    } else {
      tkStatus = "neutral";
      tkHeadline = "Tenkan = Kijun (Équilibre)";
      tkDetail = `Les deux lignes se touchent à ${fmtPrice(kijun)} : phase de compression avant nouvelle impulsion.`;
    }
  }

  // Pilier 4 : Chikou Span (-displacement)
  let chikouStatus: IchimokuPillarStatus = "neutral";
  let chikouHeadline = "Chikou non comparable";
  let chikouDetail = `Il faut plus de ${d} séances pour comparer la Chikou aux cours d'il y a ${d} périodes.`;
  const refIdx = last - d;
  if (refIdx >= 0) {
    const refHigh = highs[refIdx];
    const refLow = lows[refIdx];
    const refClose = closes[refIdx];
    const refSsa = result.ssa[refIdx];
    const refSsb = result.ssb[refIdx];
    const refCloudTop = refSsa != null && refSsb != null ? Math.max(refSsa, refSsb) : null;
    const refCloudBot = refSsa != null && refSsb != null ? Math.min(refSsa, refSsb) : null;

    if (close > refHigh && (refCloudTop == null || close > refCloudTop)) {
      chikouStatus = "bull";
      chikouHeadline = "Chikou libre au-dessus des obstacles";
      chikouDetail = `Voie dégagée : la clôture actuelle (${fmtPrice(close)}) dépasse les prix et le nuage d'il y a ${d} séances (${fmtPrice(refHigh)}), validant la hausse.`;
    } else if (close < refLow && (refCloudBot == null || close < refCloudBot)) {
      chikouStatus = "bear";
      chikouHeadline = "Chikou libre sous les prix";
      chikouDetail = `Validation baissière : la Chikou évolue sous les prix et le nuage d'il y a ${d} séances (${fmtPrice(refLow)}), sans obstacle immédiat en dessous.`;
    } else {
      chikouStatus = "neutral";
      chikouHeadline = "Chikou freinée par les prix / le Kumo";
      chikouDetail = `La Chikou (${fmtPrice(close)}) rencontre les bougies ou le nuage d'il y a ${d} séances (clôture réf. ${fmtPrice(refClose)}) : prudence sur la poursuite immédiate.`;
    }
  }

  // Pilier 5 : Structure, Alignement & Plats (Aimants)
  let structStatus: IchimokuPillarStatus = "neutral";
  let structHeadline = "Structure mixte";
  let structDetail = "";
  const flatNotes: string[] = [];
  if (flatKijunLevel != null) flatNotes.push(`plat de Kijun à ${fmtPrice(flatKijunLevel)}`);
  if (flatSsbLevel != null) flatNotes.push(`plat de SSB à ${fmtPrice(flatSsbLevel)}`);
  const flatSuffix =
    flatNotes.length > 0
      ? ` Niveaux horizontaux majeurs (aimants / S-R) détectés : ${flatNotes.join(" et ")}.`
      : " Aucun plat horizontal prolongé détecté sur Kijun/SSB.";

  if (tenkan != null && kijun != null && close > tenkan && tenkan > kijun && priceVsCloud === "above") {
    structStatus = "bull";
    structHeadline = "Alignement haussier propre (Prix > T > K > Kumo)";
    structDetail = `Hiérarchie idéale des lignes sans friction.${flatSuffix}`;
  } else if (tenkan != null && kijun != null && close < tenkan && tenkan < kijun && priceVsCloud === "below") {
    structStatus = "bear";
    structHeadline = "Alignement baissier propre (Prix < T < K < Kumo)";
    structDetail = `Toutes les lignes coiffent le cours en résistance dynamique.${flatSuffix}`;
  } else {
    structStatus = "neutral";
    structHeadline = flatNotes.length > 0 ? "Plats clés détectés (Consolidation)" : "Alignement partiel / Transition";
    structDetail = `Les lignes ne sont pas toutes empilées dans le même ordre : privilégier les rebonds sur niveaux clés.${flatSuffix}`;
  }

  const pillars: IchimokuPillar[] = [
    { id: "kumo_position", label: "Prix vs Nuage (Kumo)", status: kumoStatus, headline: kumoHeadline, detail: kumoDetail },
    { id: "future_kumo", label: `Nuage futur (+${d})`, status: futureStatus, headline: futureHeadline, detail: futureDetail },
    { id: "tk_momentum", label: "Tenkan / Kijun", status: tkStatus, headline: tkHeadline, detail: tkDetail },
    { id: "chikou_filter", label: `Chikou Span (-${d})`, status: chikouStatus, headline: chikouHeadline, detail: chikouDetail },
    { id: "structure_flats", label: "Alignement & Plats", status: structStatus, headline: structHeadline, detail: structDetail },
  ];

  let bullCount = 0;
  let bearCount = 0;
  let score = 0;
  for (const p of pillars) {
    if (p.status === "bull") {
      bullCount++;
      score += 1;
    } else if (p.status === "bear") {
      bearCount++;
    } else {
      score += 0.5;
    }
  }

  const sanYaku: IchimokuDiagnostic["sanYaku"] =
    priceVsCloud === "above" && tkStatus === "bull" && chikouStatus === "bull"
      ? "koten"
      : priceVsCloud === "below" && tkStatus === "bear" && chikouStatus === "bear"
        ? "gyakuten"
        : "none";

  let verdict: IchimokuVerdict = "neutral";
  let verdictLabel = "Neutre / Indécis";
  if (priceVsCloud === "inside") {
    verdict = "neutral";
    verdictLabel = "Neutre (Dans le nuage)";
  } else if (sanYaku === "koten" && bullCount >= 4) {
    verdict = "strong_bull";
    verdictLabel = "Haussier fort · San-Yaku Koten";
  } else if (score >= 3.5) {
    verdict = "bull";
    verdictLabel = "Biais haussier";
  } else if (sanYaku === "gyakuten" && bearCount >= 4) {
    verdict = "strong_bear";
    verdictLabel = "Baissier fort · San-Yaku Gyakuten";
  } else if (score <= 1.5) {
    verdict = "bear";
    verdictLabel = "Biais baissier";
  }

  let summaryText: string;
  if (verdict === "strong_bull") {
    summaryText = `Configuration reine haussière (San-Yaku Koten) : le cours évolue au-dessus du nuage, Tenkan > Kijun et la Chikou a la voie libre. Surveiller la Kijun (${fmtPrice(kijun)}) comme support dynamique de suivi.`;
  } else if (verdict === "bull") {
    summaryText = `Le biais reste constructif (${bullCount}/5 piliers haussiers), mais tous les feux ne sont pas encore au vert. Vérifier la Chikou et les niveaux Kijun (${fmtPrice(kijun)}) / Kumo avant d'agir.`;
  } else if (verdict === "strong_bear") {
    summaryText = `Configuration baissière complète (San-Yaku Gyakuten) : le prix est sous le nuage, Tenkan < Kijun et la Chikou confirme la faiblesse. Éviter les achats à contre-tendance tant que le Kumo n'est pas reconquis.`;
  } else if (verdict === "bear") {
    summaryText = `Le biais penche à la baisse (${bearCount}/5 piliers baissiers). La Kijun (${fmtPrice(kijun)}) et le nuage font office de résistances majeures sur rebond.`;
  } else {
    summaryText =
      priceVsCloud === "inside"
        ? `Le titre évolue à l'intérieur du nuage Kumo (${fmtPrice(cloudBot)} – ${fmtPrice(cloudTop)}), zone classique d'équilibre et de faux signaux. Patience recommandée jusqu'à une cassure franche en clôture.`
        : `Les signaux Ichimoku sont partagés (${bullCount} haussiers, ${bearCount} baissiers) : phase de transition ou de consolidation en cours.`;
  }

  return {
    insufficientData: false,
    verdict,
    verdictLabel,
    score,
    bullCount,
    bearCount,
    sanYaku,
    futureTwist,
    futureTwistBarsAhead,
    elasticWarning,
    pillars,
    levels: {
      close,
      tenkan,
      kijun,
      ssa,
      ssb,
      futureSsa,
      futureSsb,
      cloudThicknessPct,
      kijunDistancePct,
      flatKijunLevel,
      flatSsbLevel,
    },
    summaryText,
  };
}
