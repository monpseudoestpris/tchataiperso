/**
 * Auto Chart Patterns [Trendoscope®] — Moteur mathématique fidèle à Pine Script v6 (Module Sprout).
 *
 * Implémentation TypeScript pure et déterministe (100 % côté client, 0 appel API) :
 * - ZigZag multi-échelles (`Zigzag 1..4` : longueurs 8/13/21/34, profondeurs 55/34/21/13)
 *   avec élévation récursive `nextLevel()` fidèle à `Trendoscope/ZigzagLite`
 * - Validation géométrique sur 5 ou 6 pivots consécutifs :
 *   • Ratio temporel Fibonacci (`checkBarRatio`, `barRatioLimit = 0.382` ↔ `2.618`)
 *   • Tolérance d'ajustement des droites haute/basse (`errorThreshold = 20 %`) et confinement OHLC
 *   • Seuil de pente plate (`flatThreshold = 20 %`) et filtre `avoidOverlap`
 * - Classification complète dans les 13 figures Trendoscope :
 *   1. Canal Ascendant · 2. Canal Descendant · 3. Canal Horizontal
 *   4. Biseau Ascendant Élargi · 5. Biseau Descendant Élargi · 6. Triangle Élargi
 *   7. Triangle Ascendant Élargi · 8. Triangle Descendant Élargi
 *   9. Biseau Ascendant · 10. Biseau Descendant · 11. Triangle Symétrique
 *   12. Triangle Descendant · 13. Triangle Ascendant
 */

export type AcpPatternKind =
  | "ascending_channel"
  | "descending_channel"
  | "ranging_channel"
  | "rising_wedge_expanding"
  | "falling_wedge_expanding"
  | "diverging_triangle"
  | "ascending_triangle_expanding"
  | "descending_triangle_expanding"
  | "rising_wedge_contracting"
  | "falling_wedge_contracting"
  | "converging_triangle"
  | "descending_triangle_contracting"
  | "ascending_triangle_contracting";

export type AcpLastPivotFilter = "both" | "up" | "down" | "custom";
export type AcpLabelLang = "FR" | "EN";

export type AcpZigzagPivot = {
  index: number;
  price: number;
  dir: 1 | -1;
};

export type AcpDetectedPattern = {
  id: string;
  kind: AcpPatternKind;
  patternCode: number;
  label: string;
  category: "channel" | "wedge" | "triangle";
  dynamics: "parallel" | "expanding" | "contracting";
  bias: 1 | -1 | 0;
  startIndex: number;
  endIndex: number;
  drawEndIndex: number;
  upperStart: number;
  upperEnd: number;
  upperDrawEnd: number;
  lowerStart: number;
  lowerEnd: number;
  lowerDrawEnd: number;
  pivots: AcpZigzagPivot[];
  colorIndex: number;
};

export type AcpOptions = {
  useZigzag1?: boolean;
  zigzagLength1?: number;
  depth1?: number;
  useZigzag2?: boolean;
  zigzagLength2?: number;
  depth2?: number;
  useZigzag3?: boolean;
  zigzagLength3?: number;
  depth3?: number;
  useZigzag4?: boolean;
  zigzagLength4?: number;
  depth4?: number;
  numberOfPivots?: 5 | 6;
  errorThreshold?: number;
  flatThreshold?: number;
  lastPivotDirection?: AcpLastPivotFilter;
  checkBarRatio?: boolean;
  barRatioLimit?: number;
  avoidOverlap?: boolean;
  repaint?: boolean;
  allowChannels?: boolean;
  allowWedges?: boolean;
  allowTriangles?: boolean;
  allowRisingPatterns?: boolean;
  allowFallingPatterns?: boolean;
  allowNonDirectionalPatterns?: boolean;
  allowExpandingPatterns?: boolean;
  allowContractingPatterns?: boolean;
  allowParallelChannels?: boolean;
  deleteOldPatterns?: boolean;
  maxPatterns?: number;
  lang?: AcpLabelLang;
};

type PatternSpec = {
  code: number;
  kind: AcpPatternKind;
  fr: string;
  en: string;
  category: "channel" | "wedge" | "triangle";
  direction: "rising" | "falling" | "neutral";
  dynamics: "parallel" | "expanding" | "contracting";
  bias: 1 | -1 | 0;
  customLastDir: 1 | -1 | 0;
};

const PATTERN_SPECS: Record<number, PatternSpec> = {
  1: {
    code: 1,
    kind: "ascending_channel",
    fr: "Canal Ascendant",
    en: "Ascending Channel",
    category: "channel",
    direction: "rising",
    dynamics: "parallel",
    bias: 1,
    customLastDir: 0,
  },
  2: {
    code: 2,
    kind: "descending_channel",
    fr: "Canal Descendant",
    en: "Descending Channel",
    category: "channel",
    direction: "falling",
    dynamics: "parallel",
    bias: -1,
    customLastDir: 0,
  },
  3: {
    code: 3,
    kind: "ranging_channel",
    fr: "Canal Horizontal",
    en: "Ranging Channel",
    category: "channel",
    direction: "neutral",
    dynamics: "parallel",
    bias: 0,
    customLastDir: 0,
  },
  4: {
    code: 4,
    kind: "rising_wedge_expanding",
    fr: "Biseau Asc. Élargi",
    en: "Rising Wedge (Exp)",
    category: "wedge",
    direction: "rising",
    dynamics: "expanding",
    bias: -1,
    customLastDir: -1,
  },
  5: {
    code: 5,
    kind: "falling_wedge_expanding",
    fr: "Biseau Desc. Élargi",
    en: "Falling Wedge (Exp)",
    category: "wedge",
    direction: "falling",
    dynamics: "expanding",
    bias: 1,
    customLastDir: 1,
  },
  6: {
    code: 6,
    kind: "diverging_triangle",
    fr: "Triangle Élargi",
    en: "Diverging Triangle",
    category: "triangle",
    direction: "neutral",
    dynamics: "expanding",
    bias: 0,
    customLastDir: 0,
  },
  7: {
    code: 7,
    kind: "ascending_triangle_expanding",
    fr: "Triangle Asc. Élargi",
    en: "Ascending Triangle (Exp)",
    category: "triangle",
    direction: "rising",
    dynamics: "expanding",
    bias: 1,
    customLastDir: 1,
  },
  8: {
    code: 8,
    kind: "descending_triangle_expanding",
    fr: "Triangle Desc. Élargi",
    en: "Descending Triangle (Exp)",
    category: "triangle",
    direction: "falling",
    dynamics: "expanding",
    bias: -1,
    customLastDir: -1,
  },
  9: {
    code: 9,
    kind: "rising_wedge_contracting",
    fr: "Biseau Ascendant",
    en: "Rising Wedge",
    category: "wedge",
    direction: "rising",
    dynamics: "contracting",
    bias: -1,
    customLastDir: -1,
  },
  10: {
    code: 10,
    kind: "falling_wedge_contracting",
    fr: "Biseau Descendant",
    en: "Falling Wedge",
    category: "wedge",
    direction: "falling",
    dynamics: "contracting",
    bias: 1,
    customLastDir: 1,
  },
  11: {
    code: 11,
    kind: "converging_triangle",
    fr: "Triangle Symétrique",
    en: "Converging Triangle",
    category: "triangle",
    direction: "neutral",
    dynamics: "contracting",
    bias: 0,
    customLastDir: 0,
  },
  12: {
    code: 12,
    kind: "descending_triangle_contracting",
    fr: "Triangle Descendant",
    en: "Descending Triangle",
    category: "triangle",
    direction: "falling",
    dynamics: "contracting",
    bias: -1,
    customLastDir: -1,
  },
  13: {
    code: 13,
    kind: "ascending_triangle_contracting",
    fr: "Triangle Ascendant",
    en: "Ascending Triangle",
    category: "triangle",
    direction: "rising",
    dynamics: "contracting",
    bias: 1,
    customLastDir: 1,
  },
};

export const TRENDOSCOPE_DARK_PALETTE: readonly string[] = [
  "#fbf46d",
  "#8dba51",
  "#4a9ff5",
  "#ff998c",
  "#ff9500",
  "#00ead3",
  "#a799b7",
  "#ffd271",
  "#77d970",
  "#5f81e4",
  "#eb92be",
  "#c68b59",
];

export const TRENDOSCOPE_LIGHT_PALETTE: readonly string[] = [
  "#ca8a04",
  "#4d7c0f",
  "#1d4ed8",
  "#e11d48",
  "#d97706",
  "#0d9488",
  "#6d28d9",
  "#b45309",
  "#15803d",
  "#3730a3",
  "#be185d",
  "#9a3412",
];

function enforceAlternatingPivots(chronological: readonly AcpZigzagPivot[]): AcpZigzagPivot[] {
  const out: AcpZigzagPivot[] = [];
  for (const p of chronological) {
    if (out.length === 0) {
      out.push({ ...p });
      continue;
    }
    const prev = out[out.length - 1];
    if (prev.dir === p.dir) {
      if ((p.dir === 1 && p.price >= prev.price) || (p.dir === -1 && p.price <= prev.price)) {
        out[out.length - 1] = { ...p };
      }
    } else {
      out.push({ ...p });
    }
  }
  return out;
}

/**
 * Élève une liste chronologique de pivots ZigZag au niveau supérieur (`mlzigzag.nextlevel()`).
 */
export function elevateZigzagLevel(chronological: readonly AcpZigzagPivot[]): AcpZigzagPivot[] {
  if (chronological.length < 5) return [];
  const filtered: AcpZigzagPivot[] = [];
  for (let i = 0; i < chronological.length; i++) {
    const curr = chronological[i];
    const prevSame = i >= 2 ? chronological[i - 2] : null;
    const nextSame = i + 2 < chronological.length ? chronological[i + 2] : null;

    if (curr.dir === 1) {
      const okPrev = prevSame === null || curr.price >= prevSame.price;
      const okNext = nextSame === null || curr.price >= nextSame.price;
      if (okPrev && okNext) filtered.push(curr);
    } else {
      const okPrev = prevSame === null || curr.price <= prevSame.price;
      const okNext = nextSame === null || curr.price <= nextSame.price;
      if (okPrev && okNext) filtered.push(curr);
    }
  }
  const alt = enforceAlternatingPivots(filtered);
  return alt.length < chronological.length ? alt : [];
}

type LineEq = { slope: number; intercept: number };

function fitPivotLine(pivots: readonly AcpZigzagPivot[]): LineEq | null {
  if (pivots.length < 2) return null;
  if (pivots.length === 2) {
    const dx = pivots[1].index - pivots[0].index;
    if (dx === 0) return null;
    const slope = (pivots[1].price - pivots[0].price) / dx;
    return { slope, intercept: pivots[0].price - slope * pivots[0].index };
  }
  // Régression linéaire OLS sur les 3 pivots du même côté
  let sumX = 0;
  let sumY = 0;
  for (const p of pivots) {
    sumX += p.index;
    sumY += p.price;
  }
  const meanX = sumX / pivots.length;
  const meanY = sumY / pivots.length;
  let num = 0;
  let den = 0;
  for (const p of pivots) {
    const dx = p.index - meanX;
    num += dx * (p.price - meanY);
    den += dx * dx;
  }
  if (den === 0) return null;
  const slope = num / den;
  return { slope, intercept: meanY - slope * meanX };
}

function evalLine(line: LineEq, x: number): number {
  return line.slope * x + line.intercept;
}

function classifyPatternCode(
  dUpper: number,
  dLower: number,
  wStart: number,
  wEnd: number,
  height: number,
  flatRatio: number,
): number | null {
  const flatTol = flatRatio * height;
  const uDir: "up" | "down" | "flat" =
    Math.abs(dUpper) <= flatTol ? "flat" : dUpper > 0 ? "up" : "down";
  const lDir: "up" | "down" | "flat" =
    Math.abs(dLower) <= flatTol ? "flat" : dLower > 0 ? "up" : "down";

  const wDiff = wEnd - wStart;
  const parallelTol = Math.max(flatTol, 0.22 * Math.max(wStart, wEnd));
  const dynamics: "parallel" | "expanding" | "contracting" =
    Math.abs(wDiff) <= parallelTol ? "parallel" : wDiff > 0 ? "expanding" : "contracting";

  if (dynamics === "parallel") {
    if (uDir === "up" && lDir === "up") return 1;
    if (uDir === "down" && lDir === "down") return 2;
    if (uDir === "flat" && lDir === "flat") return 3;
    // Quasi-parallèle où une borne frôle le seuil flat mais la pente moyenne est franche
    const avgDelta = 0.5 * (dUpper + dLower);
    if (avgDelta > flatTol) return 1;
    if (avgDelta < -flatTol) return 2;
    return 3;
  }

  if (dynamics === "expanding") {
    if (uDir === "up" && lDir === "up") return 4;
    if (uDir === "down" && lDir === "down") return 5;
    if (uDir === "up" && lDir === "down") return 6;
    if (uDir === "up" && lDir === "flat") return 7;
    if (uDir === "flat" && lDir === "down") return 8;
    return null;
  }

  // dynamics === "contracting"
  if (uDir === "up" && lDir === "up") return 9;
  if (uDir === "down" && lDir === "down") return 10;
  if (uDir === "down" && lDir === "up") return 11;
  if (uDir === "down" && lDir === "flat") return 12;
  if (uDir === "flat" && lDir === "up") return 13;
  return null;
}

export function detectAutoChartPatterns(
  opens: readonly number[],
  highs: readonly number[],
  lows: readonly number[],
  closes: readonly number[],
  options: AcpOptions = {},
): AcpDetectedPattern[] {
  const n = Math.min(opens.length, highs.length, lows.length, closes.length);
  if (n < 12) return [];

  const numPivots: 5 | 6 = options.numberOfPivots === 6 ? 6 : 5;
  const errorRatio = Math.max(0.02, (options.errorThreshold ?? 20) / 100);
  const flatRatio = Math.max(0.02, (options.flatThreshold ?? 20) / 100);
  const lastPivotDirection = options.lastPivotDirection ?? "both";
  const checkBarRatio = options.checkBarRatio ?? true;
  const barRatioLimit = Math.max(0.1, Math.min(0.8, options.barRatioLimit ?? 0.382));
  const avoidOverlap = options.avoidOverlap ?? true;
  const repaint = options.repaint ?? false;
  const deleteOldPatterns = options.deleteOldPatterns ?? true;
  const maxPatterns = Math.max(1, Math.round(options.maxPatterns ?? 20));
  const lang: AcpLabelLang = options.lang ?? "FR";

  const allowChannels = options.allowChannels ?? true;
  const allowWedges = options.allowWedges ?? true;
  const allowTriangles = options.allowTriangles ?? true;
  const allowRising = options.allowRisingPatterns ?? true;
  const allowFalling = options.allowFallingPatterns ?? true;
  const allowNeutral = options.allowNonDirectionalPatterns ?? true;
  const allowExpanding = options.allowExpandingPatterns ?? true;
  const allowContracting = options.allowContractingPatterns ?? true;
  const allowParallel = options.allowParallelChannels ?? true;

  const isPatternAllowed = (spec: PatternSpec, lastDir: 1 | -1): boolean => {
    if (spec.category === "channel" && !allowChannels) return false;
    if (spec.category === "wedge" && !allowWedges) return false;
    if (spec.category === "triangle" && !allowTriangles) return false;

    if (spec.direction === "rising" && !allowRising) return false;
    if (spec.direction === "falling" && !allowFalling) return false;
    if (spec.direction === "neutral" && !allowNeutral) return false;

    if (spec.dynamics === "parallel" && !allowParallel) return false;
    if (spec.dynamics === "expanding" && !allowExpanding) return false;
    if (spec.dynamics === "contracting" && !allowContracting) return false;

    const reqDir: 1 | -1 | 0 =
      lastPivotDirection === "up"
        ? 1
        : lastPivotDirection === "down"
          ? -1
          : lastPivotDirection === "custom"
            ? spec.customLastDir
            : 0;

    if (reqDir !== 0 && lastDir !== reqDir) return false;
    return true;
  };

  const zigzagConfigs: Array<{ length: number; depth: number }> = [];
  if (options.useZigzag1 ?? true) {
    zigzagConfigs.push({
      length: Math.max(2, Math.round(options.zigzagLength1 ?? 8)),
      depth: Math.max(10, Math.round(options.depth1 ?? 55)),
    });
  }
  if (options.useZigzag2 ?? false) {
    zigzagConfigs.push({
      length: Math.max(2, Math.round(options.zigzagLength2 ?? 13)),
      depth: Math.max(10, Math.round(options.depth2 ?? 34)),
    });
  }
  if (options.useZigzag3 ?? false) {
    zigzagConfigs.push({
      length: Math.max(2, Math.round(options.zigzagLength3 ?? 21)),
      depth: Math.max(10, Math.round(options.depth3 ?? 21)),
    });
  }
  if (options.useZigzag4 ?? false) {
    zigzagConfigs.push({
      length: Math.max(2, Math.round(options.zigzagLength4 ?? 34)),
      depth: Math.max(10, Math.round(options.depth4 ?? 13)),
    });
  }
  if (zigzagConfigs.length === 0) return [];

  // État par ZigZag (simulation chronologique fidèle à `Scanner.scan()`)
  const states = zigzagConfigs.map(cfg => ({
    ...cfg,
    pivots: [] as AcpZigzagPivot[], // ordre chronologique ; dernier élément = pointe courante
    lastCheckedBarByLevel: new Map<number, number>(),
  }));

  const acceptedPatterns: AcpDetectedPattern[] = [];
  const seenKeys = new Set<string>();
  let colorSeq = 0;

  const tryEvaluateWindow = (windowPivots: readonly AcpZigzagPivot[], evalBarIdx: number) => {
    const startIdx = windowPivots[0].index;
    const endIdx = windowPivots[windowPivots.length - 1].index;
    if (endIdx - startIdx < numPivots) return;

    const dedupKey = `${startIdx}:${endIdx}:${windowPivots.length}`;
    if (seenKeys.has(dedupKey)) return;

    if (avoidOverlap) {
      for (const existing of acceptedPatterns) {
        if (startIdx < existing.endIndex && endIdx > existing.startIndex) {
          return;
        }
      }
    }

    // 1. Ratio temporel entre jambes consécutives (`barRatioLimit` ↔ `1 / barRatioLimit`)
    if (checkBarRatio) {
      const maxRatio = 1 / barRatioLimit;
      for (let j = 0; j < windowPivots.length - 2; j++) {
        const legA = windowPivots[j + 1].index - windowPivots[j].index;
        const legB = windowPivots[j + 2].index - windowPivots[j + 1].index;
        if (legA <= 0 || legB <= 0) return;
        const ratio = legB / legA;
        if (ratio < barRatioLimit * 0.65 || ratio > maxRatio * 1.5) return;
      }
    }

    const highPivots = windowPivots.filter(p => p.dir === 1);
    const lowPivots = windowPivots.filter(p => p.dir === -1);
    if (highPivots.length < 2 || lowPivots.length < 2) return;

    let maxHigh = -Infinity;
    let minLow = Infinity;
    for (const p of highPivots) if (p.price > maxHigh) maxHigh = p.price;
    for (const p of lowPivots) if (p.price < minLow) minLow = p.price;
    const height = maxHigh - minLow;
    if (!Number.isFinite(height) || height <= 0) return;

    const upperLine = fitPivotLine(highPivots);
    const lowerLine = fitPivotLine(lowPivots);
    if (!upperLine || !lowerLine) return;

    const tol = errorRatio * height;

    // 2. Validation des pivots sur leurs droites respectives
    for (const hp of highPivots) {
      if (Math.abs(hp.price - evalLine(upperLine, hp.index)) > tol) return;
    }
    for (const lp of lowPivots) {
      if (Math.abs(lp.price - evalLine(lowerLine, lp.index)) > tol) return;
    }

    const uStart = evalLine(upperLine, startIdx);
    const uEnd = evalLine(upperLine, endIdx);
    const lStart = evalLine(lowerLine, startIdx);
    const lEnd = evalLine(lowerLine, endIdx);
    const wStart = uStart - lStart;
    const wEnd = uEnd - lEnd;
    if (wStart <= tol * 0.25 || wEnd <= tol * 0.25) return;

    // 3. Confinement des bougies entre `startIdx` et `endIdx`
    const containTol = tol * 1.15;
    for (let b = startIdx; b <= endIdx; b++) {
      const uAtB = evalLine(upperLine, b);
      const lAtB = evalLine(lowerLine, b);
      if (uAtB <= lAtB) return;
      if (Math.max(opens[b], closes[b]) > uAtB + containTol) return;
      if (Math.min(opens[b], closes[b]) < lAtB - containTol) return;
    }

    // 4. Classification dans les 13 figures Trendoscope
    const code = classifyPatternCode(
      uEnd - uStart,
      lEnd - lStart,
      wStart,
      wEnd,
      height,
      flatRatio,
    );
    if (code === null) return;

    const spec = PATTERN_SPECS[code];
    const lastDir = windowPivots[windowPivots.length - 1].dir;
    if (!isPatternAllowed(spec, lastDir)) return;

    // Extension visuelle jusqu'à la cassure ou +20 % de la largeur (sans dépasser l'apex)
    const maxProj = Math.min(n - 1, endIdx + Math.max(3, Math.round(0.22 * (endIdx - startIdx))));
    let drawEndIdx = endIdx;
    for (let b = endIdx + 1; b <= maxProj; b++) {
      const uB = evalLine(upperLine, b);
      const lB = evalLine(lowerLine, b);
      if (uB <= lB + height * 0.03) break;
      drawEndIdx = b;
      if (b <= evalBarIdx || repaint) {
        if (closes[b] > uB + tol * 0.5 || closes[b] < lB - tol * 0.5) {
          break;
        }
      }
    }

    seenKeys.add(dedupKey);
    const pattern: AcpDetectedPattern = {
      id: `acp_${code}_${startIdx}_${endIdx}`,
      kind: spec.kind,
      patternCode: code,
      label: lang === "FR" ? spec.fr : spec.en,
      category: spec.category,
      dynamics: spec.dynamics,
      bias: spec.bias,
      startIndex: startIdx,
      endIndex: endIdx,
      drawEndIndex: drawEndIdx,
      upperStart: uStart,
      upperEnd: uEnd,
      upperDrawEnd: evalLine(upperLine, drawEndIdx),
      lowerStart: lStart,
      lowerEnd: lEnd,
      lowerDrawEnd: evalLine(lowerLine, drawEndIdx),
      pivots: windowPivots.map(p => ({ ...p })),
      colorIndex: colorSeq++ % TRENDOSCOPE_DARK_PALETTE.length,
    };

    acceptedPatterns.push(pattern);
    if (deleteOldPatterns && acceptedPatterns.length > maxPatterns) {
      acceptedPatterns.shift();
    }
  };

  for (let i = 1; i < n; i++) {
    for (const st of states) {
      const winStart = Math.max(0, i - st.length + 1);
      let highest = -Infinity;
      let lowest = Infinity;
      for (let k = winStart; k <= i; k++) {
        if (highs[k] > highest) highest = highs[k];
        if (lows[k] < lowest) lowest = lows[k];
      }

      const isNewHigh = highs[i] >= highest;
      const isNewLow = lows[i] <= lowest;
      let newPivotConfirmed = false;

      if (st.pivots.length === 0) {
        if (isNewHigh) {
          st.pivots.push({ index: i, price: highs[i], dir: 1 });
        } else if (isNewLow) {
          st.pivots.push({ index: i, price: lows[i], dir: -1 });
        }
      } else {
        const tip = st.pivots[st.pivots.length - 1];
        if (tip.dir === 1) {
          if (highs[i] >= tip.price) {
            tip.index = i;
            tip.price = highs[i];
          } else if (isNewLow && i > tip.index) {
            st.pivots.push({ index: i, price: lows[i], dir: -1 });
            newPivotConfirmed = true;
          }
        } else {
          if (lows[i] <= tip.price) {
            tip.index = i;
            tip.price = lows[i];
          } else if (isNewHigh && i > tip.index) {
            st.pivots.push({ index: i, price: highs[i], dir: 1 });
            newPivotConfirmed = true;
          }
        }
      }

      if (st.pivots.length > st.depth * 3) {
        st.pivots.splice(0, st.pivots.length - st.depth * 3);
      }

      const shouldScan = newPivotConfirmed || (repaint && i === n - 1);
      if (!shouldScan) continue;

      const offsetFromTip = repaint && i === n - 1 ? 0 : 1;
      let level = 0;
      let levelPivots = st.pivots.slice(-st.depth);

      while (levelPivots.length >= numPivots + offsetFromTip && level <= 4) {
        const endExclusive = levelPivots.length - offsetFromTip;
        const windowPivots = levelPivots.slice(endExclusive - numPivots, endExclusive);
        const lastPivotBar = windowPivots[windowPivots.length - 1].index;
        const prevChecked = st.lastCheckedBarByLevel.get(level) ?? -1;

        if (lastPivotBar > prevChecked) {
          st.lastCheckedBarByLevel.set(level, lastPivotBar);
          tryEvaluateWindow(windowPivots, i);
        } else if (!repaint) {
          break;
        }

        levelPivots = elevateZigzagLevel(levelPivots);
        level += 1;
      }
    }
  }

  return acceptedPatterns;
}
