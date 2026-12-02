/**
 * Turtle Breakout - Revelio (Pine Script v6) — Module Sprout TypeScript pur.
 *
 * Règles du système (Long-only) :
 * 1. Sur bougies intraday (1, 5, 15, 30 min ou horaire) : journées de trading définies
 *    de 17:00 à 17:00 heure de New York (`America/New_York`), avec gestion DST automatique.
 *    La première journée chargée (potentiellement incomplète) est ignorée.
 *    Sur bougies journalières/hebdo/mensuelles : chaque bougie correspond directement
 *    à une session complète et le mode day-trading intraday est automatiquement désactivé.
 * 2. Entrée (Breakout) : le High dépasse le plus haut des `nEntry` dernières journées complètes (défaut 20).
 * 3. Stop Loss fixe : `atrMult * ATR(atrLen)` sous le prix d'entrée (`max(entryLevel, open)`).
 * 4. Sortie suiveuse : le plus bas des `mExit` dernières journées complètes (défaut 10).
 *    Le stop actif est `max(stop, exitLevel)`.
 * 5. Mode Day-Trading (intraday) : clôture programmée à `closeH:closeMin` (16:30 NY),
 *    ré-entrée dès `openH:openMin` (18:00 NY) si le signal est toujours actif, flat le week-end.
 */

import type { Num } from "./indicators";

const ROLLOVER_H = 17;
const ROLLOVER_MIN = 0;
const ROLLOVER_M = ROLLOVER_H * 60 + ROLLOVER_MIN;

export interface TurtleBreakoutOptions {
  nEntry?: number;
  mExit?: number;
  atrLen?: number;
  atrMult?: number;
  dayTrading?: boolean;
  closeH?: number;
  closeMin?: number;
  openH?: number;
  openMin?: number;
  barMinutes?: number;
}

export interface TurtleTradeRecord {
  entryTime: string;
  entryPrice: number;
  exitTime: string;
  exitPrice: number;
  pnl: number;
  returnPct: number;
  exitWhileFlat: boolean;
}

export interface TurtleBreakoutResult {
  entryLevel: Num[];
  exitLevel: Num[];
  atr: Num[];
  activeStop: Num[];
  signalLong: boolean[];
  held: boolean[];
  shadeHeld: boolean[];
  allowed: boolean[];
  entryEvent: boolean[];
  reentryEvent: boolean[];
  closeEvent: boolean[];
  exitEvent: boolean[];
  entryMark: Num[];
  exitMark: Num[];
  exitWhileFlat: boolean[];
  trades: TurtleTradeRecord[];
  isIntraday: boolean;
}

type NyParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** 0 = Lun, ..., 4 = Ven, 5 = Sam, 6 = Dim (convention Python weekday()) */
  weekday: number;
};

const WEEKDAY_MAP: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};

const NY_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  weekday: "short",
  hourCycle: "h23",
});

function utcMsToNyParts(utcMs: number): NyParts {
  const parts = NY_FORMATTER.formatToParts(new Date(utcMs));
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let weekday = 0;
  for (const p of parts) {
    if (p.type === "year") year = Number(p.value);
    else if (p.type === "month") month = Number(p.value);
    else if (p.type === "day") day = Number(p.value);
    else if (p.type === "hour") hour = Number(p.value) % 24;
    else if (p.type === "minute") minute = Number(p.value);
    else if (p.type === "weekday") weekday = WEEKDAY_MAP[p.value] ?? 0;
  }
  return { year, month, day, hour, minute, weekday };
}

function addCalendarDays(year: number, month: number, day: number, deltaDays: number): {
  year: number;
  month: number;
  day: number;
  weekday: number;
} {
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const jsDow = d.getUTCDay(); // 0=Dim..6=Sam
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    weekday: jsDow === 0 ? 6 : jsDow - 1,
  };
}

/**
 * Convertit une heure murale New York (year, month, day, hour, minute) en timestamp UTC ms,
 * exact à travers les transitions EST/EDT.
 */
function nyWallToUtcMs(year: number, month: number, day: number, hour: number, minute: number): number {
  const targetWallUtc = Date.UTC(year, month - 1, day, hour, minute);
  // Estimation initiale (EST = UTC-5) puis raffinement par écart mural
  let guess = targetWallUtc + 5 * 3_600_000;
  for (let iter = 0; iter < 3; iter++) {
    const got = utcMsToNyParts(guess);
    const gotWallUtc = Date.UTC(got.year, got.month - 1, got.day, got.hour, got.minute);
    const diff = targetWallUtc - gotWallUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

function deadlineForNy(ny: NyParts, closeH: number, closeMin: number): number {
  const closeM = closeH * 60 + closeMin;
  const mins = ny.hour * 60 + ny.minute;
  let dayOffset = mins >= closeM ? 1 : 0;
  let d = addCalendarDays(ny.year, ny.month, ny.day, dayOffset);
  while (d.weekday === 5 || d.weekday === 6) {
    dayOffset += 1;
    d = addCalendarDays(ny.year, ny.month, ny.day, dayOffset);
  }
  return nyWallToUtcMs(d.year, d.month, d.day, closeH, closeMin);
}

function parseDateToUtcMs(dateStr: string): number {
  const trimmed = dateStr.trim();
  if (trimmed.length <= 10) {
    return Date.parse(`${trimmed}T00:00:00Z`);
  }
  if (trimmed.includes("T")) {
    const hasTz = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(trimmed);
    return Date.parse(hasTz ? trimmed : `${trimmed}Z`);
  }
  const iso = trimmed.replace(" ", "T");
  return Date.parse(iso.length === 16 ? `${iso}:00Z` : `${iso}Z`);
}

function inferBarMinutesFromTimestamps(utcMsArr: number[]): number {
  if (utcMsArr.length < 2) return 1440;
  const diffs: number[] = [];
  const limit = Math.min(utcMsArr.length, 200);
  for (let i = 1; i < limit; i++) {
    const d = (utcMsArr[i] - utcMsArr[i - 1]) / 60_000;
    if (Number.isFinite(d) && d > 0) diffs.push(d);
  }
  if (diffs.length === 0) return 1440;
  diffs.sort((a, b) => a - b);
  return Math.round(diffs[Math.floor(diffs.length / 2)]);
}

function formatSessionKey(ny: NyParts): string {
  const nyMin = ny.hour * 60 + ny.minute;
  const d = addCalendarDays(ny.year, ny.month, ny.day, nyMin < ROLLOVER_M ? -1 : 0);
  return `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
}

export function turtleBreakoutRevelio(
  dates: string[],
  opens: number[],
  highs: number[],
  lows: number[],
  closes: number[],
  options: TurtleBreakoutOptions = {},
): TurtleBreakoutResult {
  const nEntry = Math.max(2, Math.min(400, Math.round(options.nEntry ?? 20)));
  const mExit = Math.max(2, Math.min(400, Math.round(options.mExit ?? 10)));
  const atrLen = Math.max(2, Math.min(400, Math.round(options.atrLen ?? 20)));
  const atrMult = Math.max(0.5, Number(options.atrMult ?? 2.0));
  const closeH = Math.max(0, Math.min(23, Math.round(options.closeH ?? 16)));
  const closeMin = Math.max(0, Math.min(59, Math.round(options.closeMin ?? 30)));
  const openH = Math.max(0, Math.min(23, Math.round(options.openH ?? 18)));
  const openMin = Math.max(0, Math.min(59, Math.round(options.openMin ?? 0)));

  const n = Math.min(dates.length, opens.length, highs.length, lows.length, closes.length);
  const outEntryLevel: Num[] = new Array(n).fill(null);
  const outExitLevel: Num[] = new Array(n).fill(null);
  const outAtr: Num[] = new Array(n).fill(null);
  const outActiveStop: Num[] = new Array(n).fill(null);
  const outSignalLong = new Array<boolean>(n).fill(false);
  const outHeld = new Array<boolean>(n).fill(false);
  const outShadeHeld = new Array<boolean>(n).fill(false);
  const outAllowed = new Array<boolean>(n).fill(false);
  const outEntryEvent = new Array<boolean>(n).fill(false);
  const outReentryEvent = new Array<boolean>(n).fill(false);
  const outCloseEvent = new Array<boolean>(n).fill(false);
  const outExitEvent = new Array<boolean>(n).fill(false);
  const outEntryMark: Num[] = new Array(n).fill(null);
  const outExitMark: Num[] = new Array(n).fill(null);
  const outExitWhileFlat = new Array<boolean>(n).fill(false);
  const trades: TurtleTradeRecord[] = [];

  if (n === 0) {
    return {
      entryLevel: outEntryLevel,
      exitLevel: outExitLevel,
      atr: outAtr,
      activeStop: outActiveStop,
      signalLong: outSignalLong,
      held: outHeld,
      shadeHeld: outShadeHeld,
      allowed: outAllowed,
      entryEvent: outEntryEvent,
      reentryEvent: outReentryEvent,
      closeEvent: outCloseEvent,
      exitEvent: outExitEvent,
      entryMark: outEntryMark,
      exitMark: outExitMark,
      exitWhileFlat: outExitWhileFlat,
      trades,
      isIntraday: false,
    };
  }

  const hasIntradayStrings = dates.some(d => d.trim().length > 10);
  const utcMsArr = dates.slice(0, n).map(parseDateToUtcMs);
  const inferredMin = options.barMinutes ?? inferBarMinutesFromTimestamps(utcMsArr);
  const isIntraday = hasIntradayStrings && inferredMin < 1440;
  const closeM = closeH * 60 + closeMin;
  const openM = openH * 60 + openMin;
  const dayTrading = Boolean(options.dayTrading ?? true) && isIntraday && closeM < openM;
  const barDeltaMs = Math.max(1, inferredMin) * 60_000;

  // Buffers glissants des journées complètes
  const dailyHighs: number[] = [];
  const dailyLows: number[] = [];
  let atr: number | null = null;
  let atrSeed = 0;
  let atrCount = 0;
  let dHigh: number | null = null;
  let dLow: number | null = null;
  let dClose: number | null = null;
  let prevClose: number | null = null;
  let skipFirst = isIntraday; // Sur intraday, la 1re journée chargée est souvent incomplète
  let prevSessionKey: string | null = null;

  // Machine à états de position
  let signalLong = false;
  let held = false;
  let stop: number | null = null;
  let deadlineMs: number | null = null;
  let signalMarked = false;
  let signalStart = "";
  let signalPrice = 0;
  let lastHeldTime = "";
  let lastHeldPrice = 0;

  for (let i = 0; i < n; i++) {
    const o = opens[i];
    const h = highs[i];
    const l = lows[i];
    const c = closes[i];
    const dtMs = utcMsArr[i];
    const dtCloseMs = dtMs + barDeltaMs;

    let ny: NyParts | null = null;
    let sessionKey: string;
    if (isIntraday && Number.isFinite(dtMs)) {
      ny = utcMsToNyParts(dtMs);
      sessionKey = formatSessionKey(ny);
    } else {
      sessionKey = dates[i].slice(0, 10) || String(i);
    }

    const newSession = prevSessionKey === null || sessionKey !== prevSessionKey;
    prevSessionKey = sessionKey;

    if (newSession) {
      if (dHigh != null && dLow != null && dClose != null) {
        if (skipFirst) {
          skipFirst = false;
        } else {
          dailyHighs.push(dHigh);
          if (dailyHighs.length > nEntry) dailyHighs.shift();
          dailyLows.push(dLow);
          if (dailyLows.length > mExit) dailyLows.shift();

          const tr =
            prevClose == null
              ? dHigh - dLow
              : Math.max(dHigh - dLow, Math.abs(dHigh - prevClose), Math.abs(dLow - prevClose));

          if (atr == null) {
            atrSeed += tr;
            atrCount += 1;
            if (atrCount === atrLen) {
              atr = atrSeed / atrLen;
            }
          } else {
            atr = (atr * (atrLen - 1) + tr) / atrLen;
          }
          prevClose = dClose;
        }
      }
      dHigh = h;
      dLow = l;
      dClose = c;
    } else {
      dHigh = dHigh == null ? h : Math.max(dHigh, h);
      dLow = dLow == null ? l : Math.min(dLow, l);
      dClose = c;
    }

    let entryLevel: number | null = null;
    if (dailyHighs.length === nEntry) {
      let mx = -Infinity;
      for (let k = 0; k < dailyHighs.length; k++) if (dailyHighs[k] > mx) mx = dailyHighs[k];
      entryLevel = mx;
    }
    let exitLevel: number | null = null;
    if (dailyLows.length === mExit) {
      let mn = Infinity;
      for (let k = 0; k < dailyLows.length; k++) if (dailyLows[k] < mn) mn = dailyLows[k];
      exitLevel = mn;
    }

    let allowed = true;
    if (dayTrading && ny != null) {
      const nyMin = ny.hour * 60 + ny.minute;
      const nyDow = ny.weekday;
      allowed =
        (nyMin < closeM || nyMin >= openM) &&
        nyDow !== 5 &&
        !(nyDow === 6 && nyMin < openM) &&
        !(nyDow === 4 && nyMin >= closeM);
    }

    let entryEvent = false;
    let reentryEvent = false;
    let closeEvent = false;
    let exitEvent = false;
    let shadeHeld = held && (!dayTrading || (deadlineMs != null && dtMs < deadlineMs));
    let entryMark: number | null = null;
    let exitMark: number | null = null;
    let exitWhileFlat = false;

    if (entryLevel != null && exitLevel != null && atr != null) {
      const wasLong = signalLong;
      const breakout = !wasLong && h > entryLevel;
      let signalExit: number | null = null;

      if (breakout) {
        signalMarked = false;
        stop = Math.max(entryLevel, o) - atrMult * atr;
        signalLong = true;
        exitEvent = l < stop;
      } else if (wasLong && stop != null) {
        exitEvent = l < Math.max(stop, exitLevel);
      }

      if (exitEvent && stop != null) {
        signalExit = wasLong ? Math.min(o, Math.max(stop, exitLevel)) : stop;
        signalLong = false;
      }

      if (dayTrading && held && deadlineMs != null && dtMs >= deadlineMs) {
        lastHeldTime = dates[i];
        lastHeldPrice = o;
        held = false;
        closeEvent = true;
      }

      if (!held && allowed) {
        entryEvent = breakout;
        reentryEvent = wasLong && stop != null && o >= Math.max(stop, exitLevel);
        if (entryEvent || reentryEvent) {
          if (!signalMarked) {
            entryMark = breakout ? Math.max(entryLevel, o) : o;
            signalStart = dates[i];
            signalPrice = entryMark;
            signalMarked = true;
          }
          held = true;
          deadlineMs = dayTrading && ny != null ? deadlineForNy(ny, closeH, closeMin) : null;
        }
      }

      shadeHeld = held;

      if (held) {
        lastHeldTime = dates[i];
        lastHeldPrice = exitEvent && signalExit != null ? signalExit : c;
        if (exitEvent) {
          held = false;
        } else if (dayTrading && deadlineMs != null && dtCloseMs === deadlineMs) {
          held = false;
          closeEvent = true;
        }
      }

      if (exitEvent && signalMarked && stop != null) {
        exitWhileFlat = !shadeHeld;
        exitMark = exitWhileFlat ? Math.max(stop, exitLevel) : signalExit;
        const pnl = lastHeldPrice - signalPrice;
        const returnPct = signalPrice !== 0 ? Math.round((pnl / signalPrice) * 1_000_000) / 10_000 : 0;
        trades.push({
          entryTime: signalStart,
          entryPrice: signalPrice,
          exitTime: lastHeldTime,
          exitPrice: lastHeldPrice,
          pnl,
          returnPct,
          exitWhileFlat,
        });
        signalMarked = false;
      }
    }

    const activeStop =
      signalLong && stop != null && exitLevel != null ? Math.max(stop, exitLevel) : null;

    outEntryLevel[i] = entryLevel;
    outExitLevel[i] = exitLevel;
    outAtr[i] = atr;
    outActiveStop[i] = activeStop;
    outSignalLong[i] = signalLong;
    outHeld[i] = held;
    outShadeHeld[i] = shadeHeld;
    outAllowed[i] = allowed;
    outEntryEvent[i] = entryEvent;
    outReentryEvent[i] = reentryEvent;
    outCloseEvent[i] = closeEvent;
    outExitEvent[i] = exitEvent;
    outEntryMark[i] = entryMark;
    outExitMark[i] = exitMark;
    outExitWhileFlat[i] = exitWhileFlat;
  }

  return {
    entryLevel: outEntryLevel,
    exitLevel: outExitLevel,
    atr: outAtr,
    activeStop: outActiveStop,
    signalLong: outSignalLong,
    held: outHeld,
    shadeHeld: outShadeHeld,
    allowed: outAllowed,
    entryEvent: outEntryEvent,
    reentryEvent: outReentryEvent,
    closeEvent: outCloseEvent,
    exitEvent: outExitEvent,
    entryMark: outEntryMark,
    exitMark: outExitMark,
    exitWhileFlat: outExitWhileFlat,
    trades,
    isIntraday,
  };
}
