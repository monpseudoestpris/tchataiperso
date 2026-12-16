/**
 * Moteur déterministe de représentation d'intervalles réels sur la droite graduée (`clair-interval`).
 * - Crochets français exacts `[` / `]` (tournés vers l'intérieur si fermé, vers l'extérieur si ouvert).
 * - Support des bornes infinies (-∞, +∞), écriture en compréhension { x ∈ ℝ | a ≤ x < b },
 *   et calcul automatique d'intersection (I ∩ J) et de réunion (I ∪ J).
 */

export interface IntervalItemSpec {
  label: string;
  min: number | null; // null => -∞
  max: number | null; // null => +∞
  minClosed: boolean;
  maxClosed: boolean;
  color: "indigo" | "emerald" | "rose" | "amber" | "cyan";
}

export interface IntervalSpec {
  title?: string;
  intervals: IntervalItemSpec[];
  showOperation: "none" | "intersection" | "union" | "both";
  showSetNotation: boolean;
}

export interface IntervalBracketSvg {
  x: number;
  y: number;
  /** Direction d'ouverture du crochet : +1 = branches vers la droite (ex. `[`), -1 = vers la gauche (ex. `]`). */
  armsDir: 1 | -1;
  color: string;
}

export interface IntervalRowLayout {
  label: string;
  y: number;
  segments: Array<{
    x1: number;
    x2: number;
    arrowLeft: boolean;
    arrowRight: boolean;
    color: string;
  }>;
  brackets: IntervalBracketSvg[];
  notation: string;
  setNotation: string;
  color: string;
}

export interface IntervalLayout {
  width: number;
  height: number;
  viewBox: string;
  axisY: number;
  axisX1: number;
  axisX2: number;
  ticks: Array<{ x: number; label: string; isZero: boolean }>;
  rows: IntervalRowLayout[];
  summaryLines: string[];
}

const COLOR_MAP: Record<string, string> = {
  indigo: "var(--chroma-indigo, #4f46e5)",
  emerald: "var(--chroma-emerald, #059669)",
  rose: "var(--chroma-rose, #e11d48)",
  amber: "var(--chroma-amber, #d97706)",
  cyan: "var(--chroma-cyan, #0891b2)",
};

function cleanStr(raw: unknown, maxLen = 40): string {
  if (raw === null || raw === undefined) return "";
  return String(raw).trim().slice(0, maxLen);
}

function parseBound(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const s = String(raw).trim().toLowerCase();
  if (!s || s.includes("inf") || s.includes("∞")) return null;
  const n = Number(s.replace(",", ".").replace("−", "-"));
  return Number.isFinite(n) ? n : null;
}

function fmtNum(n: number): string {
  return Number(n.toFixed(2)).toString().replace(".", ",");
}

export function formatIntervalFrench(it: Pick<IntervalItemSpec, "min" | "max" | "minClosed" | "maxClosed">): string {
  const leftBr = it.min === null ? "]" : it.minClosed ? "[" : "]";
  const rightBr = it.max === null ? "[" : it.maxClosed ? "]" : "[";
  const leftVal = it.min === null ? "-∞" : fmtNum(it.min);
  const rightVal = it.max === null ? "+∞" : fmtNum(it.max);
  return `${leftBr}${leftVal} ; ${rightVal}${rightBr}`;
}

export function formatSetNotation(it: Pick<IntervalItemSpec, "min" | "max" | "minClosed" | "maxClosed">): string {
  if (it.min === null && it.max === null) return "{ x ∈ ℝ }";
  if (it.min === null && it.max !== null) {
    return `{ x ∈ ℝ | x ${it.maxClosed ? "≤" : "<"} ${fmtNum(it.max)} }`;
  }
  if (it.min !== null && it.max === null) {
    return `{ x ∈ ℝ | x ${it.minClosed ? "≥" : ">"} ${fmtNum(it.min)} }`;
  }
  return `{ x ∈ ℝ | ${fmtNum(it.min as number)} ${it.minClosed ? "≤" : "<"} x ${it.maxClosed ? "≤" : "<"} ${fmtNum(it.max as number)} }`;
}

export function computeIntersection(
  a: IntervalItemSpec,
  b: IntervalItemSpec,
): IntervalItemSpec | null {
  let min: number | null;
  let minClosed: boolean;
  if (a.min === null) {
    min = b.min;
    minClosed = b.minClosed;
  } else if (b.min === null) {
    min = a.min;
    minClosed = a.minClosed;
  } else if (a.min > b.min) {
    min = a.min;
    minClosed = a.minClosed;
  } else if (b.min > a.min) {
    min = b.min;
    minClosed = b.minClosed;
  } else {
    min = a.min;
    minClosed = a.minClosed && b.minClosed;
  }

  let max: number | null;
  let maxClosed: boolean;
  if (a.max === null) {
    max = b.max;
    maxClosed = b.maxClosed;
  } else if (b.max === null) {
    max = a.max;
    maxClosed = a.maxClosed;
  } else if (a.max < b.max) {
    max = a.max;
    maxClosed = a.maxClosed;
  } else if (b.max < a.max) {
    max = b.max;
    maxClosed = b.maxClosed;
  } else {
    max = a.max;
    maxClosed = a.maxClosed && b.maxClosed;
  }

  if (min !== null && max !== null) {
    if (min > max) return null;
    if (min === max && !(minClosed && maxClosed)) return null;
  }
  return { label: `${a.label} ∩ ${b.label}`, min, max, minClosed, maxClosed, color: "rose" };
}

export function computeUnion(a: IntervalItemSpec, b: IntervalItemSpec): IntervalItemSpec[] {
  const inter = computeIntersection(a, b);
  // Touchent-ils en un point où l'un au moins est fermé ?
  const touches =
    (a.max !== null && b.min !== null && a.max === b.min && (a.maxClosed || b.minClosed)) ||
    (b.max !== null && a.min !== null && b.max === a.min && (b.maxClosed || a.minClosed));
  if (!inter && !touches) {
    return [a, b];
  }
  let min: number | null;
  let minClosed: boolean;
  if (a.min === null || b.min === null) {
    min = null;
    minClosed = false;
  } else if (a.min < b.min) {
    min = a.min;
    minClosed = a.minClosed;
  } else if (b.min < a.min) {
    min = b.min;
    minClosed = b.minClosed;
  } else {
    min = a.min;
    minClosed = a.minClosed || b.minClosed;
  }

  let max: number | null;
  let maxClosed: boolean;
  if (a.max === null || b.max === null) {
    max = null;
    maxClosed = false;
  } else if (a.max > b.max) {
    max = a.max;
    maxClosed = a.maxClosed;
  } else if (b.max > a.max) {
    max = b.max;
    maxClosed = b.maxClosed;
  } else {
    max = a.max;
    maxClosed = a.maxClosed || b.maxClosed;
  }
  return [{ label: `${a.label} ∪ ${b.label}`, min, max, minClosed, maxClosed, color: "amber" }];
}

export function parseIntervalSpec(source: string): IntervalSpec {
  let raw: unknown;
  try {
    raw = JSON.parse(source.trim());
  } catch {
    throw new Error("JSON invalide pour le bloc clair-interval.");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Le bloc clair-interval doit contenir un objet JSON.");
  }
  const obj = raw as Record<string, unknown>;
  const defaults: Array<IntervalItemSpec["color"]> = ["indigo", "emerald", "rose", "amber", "cyan"];
  const rawList = Array.isArray(obj.intervals) ? obj.intervals : [obj];
  const intervals: IntervalItemSpec[] = [];

  rawList.slice(0, 5).forEach((item, idx) => {
    if (!item || typeof item !== "object") return;
    const rec = item as Record<string, unknown>;
    const min = parseBound(rec.min ?? rec.from ?? rec.start);
    const max = parseBound(rec.max ?? rec.to ?? rec.end);
    if (min !== null && max !== null && min > max) return;
    const colRaw = cleanStr(rec.color, 16);
    const color = (
      ["indigo", "emerald", "rose", "amber", "cyan"].includes(colRaw)
        ? colRaw
        : defaults[idx % defaults.length]
    ) as IntervalItemSpec["color"];
    intervals.push({
      label: cleanStr(rec.label, 16) || (idx === 0 ? "I" : idx === 1 ? "J" : `I${idx + 1}`),
      min,
      max,
      minClosed: min === null ? false : rec.minClosed !== undefined ? Boolean(rec.minClosed) : true,
      maxClosed: max === null ? false : rec.maxClosed !== undefined ? Boolean(rec.maxClosed) : true,
      color,
    });
  });

  if (intervals.length === 0) {
    throw new Error("Le bloc clair-interval nécessite au moins un intervalle valide.");
  }

  const rawOp = cleanStr(obj.showOperation ?? obj.operation, 20).toLowerCase();
  const showOperation: IntervalSpec["showOperation"] =
    rawOp === "intersection" || rawOp === "union" || rawOp === "both" ? rawOp : "none";

  return {
    title: cleanStr(obj.title, 90) || undefined,
    intervals,
    showOperation,
    showSetNotation: obj.showSetNotation !== undefined ? Boolean(obj.showSetNotation) : true,
  };
}

export function computeIntervalLayout(spec: IntervalSpec): IntervalLayout {
  const width = 560;
  const axisX1 = 68;
  const axisX2 = width - 36;

  // Détermine les bornes d'affichage de l'axe gradué
  const finiteBounds: number[] = [];
  spec.intervals.forEach((it) => {
    if (it.min !== null) finiteBounds.push(it.min);
    if (it.max !== null) finiteBounds.push(it.max);
  });
  let lo = finiteBounds.length > 0 ? Math.min(...finiteBounds, 0) : -5;
  let hi = finiteBounds.length > 0 ? Math.max(...finiteBounds, 0) : 5;
  const rawSpan = Math.max(2, hi - lo);
  const margin = Math.max(1.5, rawSpan * 0.25);
  lo = Math.floor(lo - margin);
  hi = Math.ceil(hi + margin);

  const toX = (v: number) => axisX1 + ((v - lo) / Math.max(1e-6, hi - lo)) * (axisX2 - axisX1);

  const step = Math.max(1, Math.ceil((hi - lo) / 10));
  const ticks: IntervalLayout["ticks"] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    ticks.push({ x: toX(v), label: String(v), isZero: v === 0 });
  }

  const buildRow = (
    label: string,
    parts: IntervalItemSpec[],
    y: number,
    colorKey: string,
    overrideNotation?: string,
    overrideSet?: string,
  ): IntervalRowLayout => {
    const color = COLOR_MAP[colorKey] ?? COLOR_MAP.indigo;
    const segments: IntervalRowLayout["segments"] = [];
    const brackets: IntervalBracketSvg[] = [];
    for (const p of parts) {
      const x1 = p.min === null ? axisX1 + 6 : toX(p.min);
      const x2 = p.max === null ? axisX2 - 10 : toX(p.max);
      segments.push({
        x1,
        x2,
        arrowLeft: p.min === null,
        arrowRight: p.max === null,
        color,
      });
      if (p.min !== null) {
        // Fermé : crochet `[` ouvert vers la droite (+1) ; Ouvert : crochet `]` ouvert vers la gauche (-1)
        brackets.push({ x: x1, y, armsDir: p.minClosed ? 1 : -1, color });
      }
      if (p.max !== null) {
        // Fermé : crochet `]` ouvert vers la gauche (-1) ; Ouvert : crochet `[` ouvert vers la droite (+1)
        brackets.push({ x: x2, y, armsDir: p.maxClosed ? -1 : 1, color });
      }
    }
    const notation = overrideNotation ?? parts.map((p) => formatIntervalFrench(p)).join(" ∪ ");
    const setNotation = overrideSet ?? (parts.length === 1 ? formatSetNotation(parts[0]) : "");
    return { label, y, segments, brackets, notation, setNotation, color };
  };

  const rows: IntervalRowLayout[] = [];
  const summaryLines: string[] = [];
  let curY = 36;
  const rowStep = 38;

  spec.intervals.forEach((it) => {
    const r = buildRow(it.label, [it], curY, it.color);
    rows.push(r);
    if (spec.showSetNotation) {
      summaryLines.push(`${it.label} = ${r.notation} = ${r.setNotation}`);
    } else {
      summaryLines.push(`${it.label} = ${r.notation}`);
    }
    curY += rowStep;
  });

  if (spec.intervals.length >= 2 && spec.showOperation !== "none") {
    const a = spec.intervals[0];
    const b = spec.intervals[1];
    if (spec.showOperation === "intersection" || spec.showOperation === "both") {
      const inter = computeIntersection(a, b);
      if (inter) {
        const r = buildRow(`${a.label}∩${b.label}`, [inter], curY, "rose");
        rows.push(r);
        summaryLines.push(`${a.label} ∩ ${b.label} = ${r.notation} = ${r.setNotation}`);
        curY += rowStep;
      } else {
        summaryLines.push(`${a.label} ∩ ${b.label} = ∅ (ensemble vide)`);
      }
    }
    if (spec.showOperation === "union" || spec.showOperation === "both") {
      const unionParts = computeUnion(a, b);
      const r = buildRow(`${a.label}∪${b.label}`, unionParts, curY, "amber");
      rows.push(r);
      summaryLines.push(`${a.label} ∪ ${b.label} = ${r.notation}`);
      curY += rowStep;
    }
  }

  const axisY = curY + 8;
  const height = axisY + 38;

  return {
    width,
    height,
    viewBox: `0 0 ${width} ${height}`,
    axisY,
    axisX1,
    axisX2,
    ticks,
    rows,
    summaryLines,
  };
}
