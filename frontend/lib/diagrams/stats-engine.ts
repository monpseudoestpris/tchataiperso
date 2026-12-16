/**
 * Moteur déterministe pour statistiques & lois de probabilité (SVG pur, 0 dépendance).
 * Modes : `boxplot` (boîtes à moustaches), `histogram` / `bar`, `scatter` (+ régression linéaire),
 * et `normal` (loi normale N(mu, sigma²) avec zone P(a <= X <= b) calculée par erf).
 */

export type StatsMode = "boxplot" | "histogram" | "scatter" | "normal";

export interface BoxplotSeriesSpec {
  label: string;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
}

export interface HistogramBinSpec {
  label: string;
  value: number;
}

export interface ScatterPointSpec {
  x: number;
  y: number;
}

export interface StatsSpec {
  title?: string;
  mode: StatsMode;
  xLabel?: string;
  yLabel?: string;
  series: BoxplotSeriesSpec[];
  bins: HistogramBinSpec[];
  points: ScatterPointSpec[];
  regression: boolean;
  mu: number;
  sigma: number;
  shadeFrom?: number;
  shadeTo?: number;
}

export interface StatsLayout {
  width: number;
  height: number;
  viewBox: string;
  subtitle?: string;
  rects: Array<{ x: number; y: number; width: number; height: number; fill: string; opacity: number; stroke?: string }>;
  lines: Array<{ x1: number; y1: number; x2: number; y2: number; stroke: string; strokeWidth: number; dashed?: boolean }>;
  paths: Array<{ d: string; fill: string; fillOpacity?: number; stroke: string; strokeWidth: number }>;
  circles: Array<{ cx: number; cy: number; r: number; fill: string }>;
  texts: Array<{ x: number; y: number; text: string; fill: string; anchor?: "start" | "middle" | "end"; bold?: boolean; fontSize?: number }>;
}

function cleanStr(raw: unknown, maxLen = 40): string {
  if (raw === null || raw === undefined) return "";
  return String(raw).trim().slice(0, maxLen);
}

function num(raw: unknown, fallback = 0): number {
  return typeof raw === "number" && Number.isFinite(raw) ? raw : fallback;
}

/** Approximation d'Abramowitz & Stegun pour erf(x), précision < 1.5e-7. */
function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-ax * ax));
  return sign * y;
}

function normalCdf(x: number, mu: number, sigma: number): number {
  return 0.5 * (1 + erf((x - mu) / (sigma * Math.SQRT2)));
}

export function parseStatsSpec(source: string): StatsSpec {
  let raw: unknown;
  try {
    raw = JSON.parse(source.trim());
  } catch {
    throw new Error("JSON invalide pour le bloc clair-stats.");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Le bloc clair-stats doit contenir un objet JSON.");
  }
  const obj = raw as Record<string, unknown>;
  const rawMode = cleanStr(obj.mode || obj.type, 20).toLowerCase();
  let mode: StatsMode = "histogram";
  if (rawMode.includes("box") || Array.isArray(obj.series)) mode = "boxplot";
  else if (rawMode.includes("scatter") || rawMode.includes("nuage") || Array.isArray(obj.points)) mode = "scatter";
  else if (rawMode.includes("normal") || rawMode.includes("gauss") || obj.mu !== undefined) mode = "normal";

  const series: BoxplotSeriesSpec[] = Array.isArray(obj.series)
    ? obj.series
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
        .slice(0, 6)
        .map((s, idx) => ({
          label: cleanStr(s.label || s.name, 24) || `Série ${idx + 1}`,
          min: num(s.min, 0),
          q1: num(s.q1, 25),
          median: num(s.median ?? s.med, 50),
          q3: num(s.q3, 75),
          max: num(s.max, 100),
        }))
    : [];

  const bins: HistogramBinSpec[] = Array.isArray(obj.bins)
    ? obj.bins
        .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === "object"))
        .slice(0, 24)
        .map((b, idx) => ({
          label: cleanStr(b.label ?? b.x, 18) || String(idx + 1),
          value: Math.max(0, num(b.value ?? b.y ?? b.freq, 0)),
        }))
    : [];

  const points: ScatterPointSpec[] = Array.isArray(obj.points)
    ? obj.points
        .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === "object"))
        .slice(0, 60)
        .map((p) => ({ x: num(p.x, 0), y: num(p.y, 0) }))
    : [];

  return {
    title: cleanStr(obj.title, 90) || undefined,
    mode,
    xLabel: cleanStr(obj.xLabel, 28) || undefined,
    yLabel: cleanStr(obj.yLabel, 28) || undefined,
    series,
    bins,
    points,
    regression: obj.regression !== undefined ? Boolean(obj.regression) : true,
    mu: num(obj.mu ?? obj.mean, 0),
    sigma: Math.max(0.05, num(obj.sigma ?? obj.std, 1)),
    shadeFrom: typeof obj.shadeFrom === "number" && Number.isFinite(obj.shadeFrom) ? obj.shadeFrom : undefined,
    shadeTo: typeof obj.shadeTo === "number" && Number.isFinite(obj.shadeTo) ? obj.shadeTo : undefined,
  };
}

export function computeStatsLayout(spec: StatsSpec): StatsLayout {
  const width = 560;
  const height = 310;
  const rects: StatsLayout["rects"] = [];
  const lines: StatsLayout["lines"] = [];
  const paths: StatsLayout["paths"] = [];
  const circles: StatsLayout["circles"] = [];
  const texts: StatsLayout["texts"] = [];
  let subtitle: string | undefined;

  if (spec.mode === "boxplot") {
    const series = spec.series.length > 0 ? spec.series : [{ label: "Série A", min: 4, q1: 9, median: 12, q3: 15, max: 19 }];
    const minVal = Math.min(...series.map((s) => s.min));
    const maxVal = Math.max(...series.map((s) => s.max));
    const span = Math.max(1e-6, maxVal - minVal);
    const xL = 105;
    const xR = width - 36;
    const toX = (v: number) => xL + ((v - minVal) / span) * (xR - xL);
    const axisY = height - 42;

    lines.push({ x1: xL, y1: axisY, x2: xR, y2: axisY, stroke: "var(--ink-primary)", strokeWidth: 1.5 });
    for (let i = 0; i <= 5; i++) {
      const val = minVal + (span * i) / 5;
      const tx = toX(val);
      lines.push({ x1: tx, y1: axisY - 4, x2: tx, y2: axisY + 4, stroke: "var(--ink-primary)", strokeWidth: 1.2 });
      texts.push({ x: tx, y: axisY + 18, text: Number(val.toFixed(1)).toString(), fill: "var(--ink-secondary)", fontSize: 11 });
    }

    const rowH = Math.min(64, (axisY - 44) / series.length);
    series.forEach((s, i) => {
      const cy = 44 + i * rowH + rowH / 2;
      const boxH = Math.min(28, rowH * 0.55);
      const xMin = toX(s.min);
      const xQ1 = toX(s.q1);
      const xMed = toX(s.median);
      const xQ3 = toX(s.q3);
      const xMax = toX(s.max);

      texts.push({ x: xL - 12, y: cy + 4, text: s.label, fill: "var(--ink-primary)", anchor: "end", bold: true, fontSize: 12 });
      // Moustaches
      lines.push(
        { x1: xMin, y1: cy, x2: xQ1, y2: cy, stroke: "var(--ink-primary)", strokeWidth: 1.8 },
        { x1: xQ3, y1: cy, x2: xMax, y2: cy, stroke: "var(--ink-primary)", strokeWidth: 1.8 },
        { x1: xMin, y1: cy - 8, x2: xMin, y2: cy + 8, stroke: "var(--ink-primary)", strokeWidth: 1.8 },
        { x1: xMax, y1: cy - 8, x2: xMax, y2: cy + 8, stroke: "var(--ink-primary)", strokeWidth: 1.8 },
      );
      // Boîte Q1..Q3
      rects.push({
        x: xQ1,
        y: cy - boxH / 2,
        width: Math.max(2, xQ3 - xQ1),
        height: boxH,
        fill: "var(--chroma-indigo, #6366f1)",
        opacity: 0.22,
        stroke: "var(--chroma-indigo, #4f46e5)",
      });
      // Médiane
      lines.push({ x1: xMed, y1: cy - boxH / 2, x2: xMed, y2: cy + boxH / 2, stroke: "var(--chroma-rose, #e11d48)", strokeWidth: 2.6 });
    });
  } else if (spec.mode === "histogram") {
    const bins = spec.bins.length > 0 ? spec.bins : [{ label: "A", value: 4 }, { label: "B", value: 7 }, { label: "C", value: 5 }];
    const xL = 56;
    const xR = width - 28;
    const yTop = 32;
    const yBot = height - 48;
    const maxV = Math.max(1, ...bins.map((b) => b.value));
    lines.push(
      { x1: xL, y1: yBot, x2: xR, y2: yBot, stroke: "var(--ink-primary)", strokeWidth: 1.6 },
      { x1: xL, y1: yTop, x2: xL, y2: yBot, stroke: "var(--ink-primary)", strokeWidth: 1.6 },
    );
    const slotW = (xR - xL - 16) / bins.length;
    const barW = Math.max(12, slotW * 0.72);
    bins.forEach((b, i) => {
      const bx = xL + 8 + i * slotW + (slotW - barW) / 2;
      const bh = (b.value / maxV) * (yBot - yTop - 16);
      const by = yBot - bh;
      rects.push({
        x: bx,
        y: by,
        width: barW,
        height: bh,
        fill: "var(--chroma-indigo, #6366f1)",
        opacity: 0.78,
      });
      texts.push({ x: bx + barW / 2, y: by - 6, text: String(b.value), fill: "var(--ink-primary)", bold: true, fontSize: 11 });
      texts.push({ x: bx + barW / 2, y: yBot + 16, text: b.label, fill: "var(--ink-secondary)", fontSize: 11 });
    });
  } else if (spec.mode === "scatter") {
    const pts = spec.points.length > 0 ? spec.points : [{ x: 1, y: 2 }, { x: 2, y: 3.8 }, { x: 3, y: 6.1 }, { x: 4, y: 7.9 }];
    const xL = 56;
    const xR = width - 32;
    const yTop = 30;
    const yBot = height - 48;
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const padX = Math.max(0.5, (maxX - minX) * 0.12);
    const padY = Math.max(0.5, (maxY - minY) * 0.12);
    const loX = minX - padX;
    const hiX = maxX + padX;
    const loY = minY - padY;
    const hiY = maxY + padY;
    const toX = (v: number) => xL + ((v - loX) / Math.max(1e-6, hiX - loX)) * (xR - xL);
    const toY = (v: number) => yBot - ((v - loY) / Math.max(1e-6, hiY - loY)) * (yBot - yTop);

    lines.push(
      { x1: xL, y1: yBot, x2: xR, y2: yBot, stroke: "var(--ink-primary)", strokeWidth: 1.5 },
      { x1: xL, y1: yTop, x2: xL, y2: yBot, stroke: "var(--ink-primary)", strokeWidth: 1.5 },
    );
    pts.forEach((p) => {
      circles.push({ cx: toX(p.x), cy: toY(p.y), r: 4.5, fill: "var(--chroma-indigo, #4f46e5)" });
    });

    if (spec.regression && pts.length >= 2) {
      const meanX = xs.reduce((a, b) => a + b, 0) / pts.length;
      const meanY = ys.reduce((a, b) => a + b, 0) / pts.length;
      let numCov = 0;
      let denVar = 0;
      for (const p of pts) {
        numCov += (p.x - meanX) * (p.y - meanY);
        denVar += (p.x - meanX) ** 2;
      }
      if (denVar > 1e-9) {
        const a = numCov / denVar;
        const b = meanY - a * meanX;
        lines.push({
          x1: toX(loX),
          y1: toY(a * loX + b),
          x2: toX(hiX),
          y2: toY(a * hiX + b),
          stroke: "var(--chroma-rose, #e11d48)",
          strokeWidth: 2,
          dashed: true,
        });
        subtitle = `Régression : y = ${a.toFixed(2)}x ${b >= 0 ? "+" : "−"} ${Math.abs(b).toFixed(2)}`;
      }
    }
  } else {
    // Loi normale N(mu, sigma²)
    const mu = spec.mu;
    const sigma = spec.sigma;
    const xMin = mu - 3.6 * sigma;
    const xMax = mu + 3.6 * sigma;
    const xL = 44;
    const xR = width - 44;
    const yTop = 34;
    const yBot = height - 48;
    const toX = (v: number) => xL + ((v - xMin) / (xMax - xMin)) * (xR - xL);
    const pdf = (x: number) => Math.exp(-0.5 * ((x - mu) / sigma) ** 2) / (sigma * Math.sqrt(2 * Math.PI));
    const maxPdf = pdf(mu);
    const toY = (v: number) => yBot - (v / maxPdf) * (yBot - yTop - 10);

    lines.push({ x1: xL, y1: yBot, x2: xR, y2: yBot, stroke: "var(--ink-primary)", strokeWidth: 1.6 });
    lines.push({ x1: toX(mu), y1: yTop, x2: toX(mu), y2: yBot, stroke: "var(--ink-muted)", strokeWidth: 1.2, dashed: true });

    const steps = 90;
    let dCurve = "";
    for (let i = 0; i <= steps; i++) {
      const xv = xMin + ((xMax - xMin) * i) / steps;
      const sx = toX(xv);
      const sy = toY(pdf(xv));
      dCurve += `${i === 0 ? "M" : "L"} ${sx.toFixed(1)} ${sy.toFixed(1)} `;
    }

    // Aire hachurée P(a <= X <= b)
    if (spec.shadeFrom !== undefined || spec.shadeTo !== undefined) {
      const a = spec.shadeFrom ?? xMin;
      const b = spec.shadeTo ?? xMax;
      const lo = Math.max(xMin, Math.min(a, b));
      const hi = Math.min(xMax, Math.max(a, b));
      let dShade = `M ${toX(lo).toFixed(1)} ${yBot} `;
      const shadeSteps = 48;
      for (let i = 0; i <= shadeSteps; i++) {
        const xv = lo + ((hi - lo) * i) / shadeSteps;
        dShade += `L ${toX(xv).toFixed(1)} ${toY(pdf(xv)).toFixed(1)} `;
      }
      dShade += `L ${toX(hi).toFixed(1)} ${yBot} Z`;
      paths.push({ d: dShade, fill: "var(--chroma-indigo, #6366f1)", fillOpacity: 0.28, stroke: "none", strokeWidth: 0 });
      const prob = Math.max(
        0,
        (spec.shadeTo !== undefined ? normalCdf(spec.shadeTo, mu, sigma) : 1) -
          (spec.shadeFrom !== undefined ? normalCdf(spec.shadeFrom, mu, sigma) : 0),
      );
      subtitle = `N(μ=${mu}, σ=${sigma}) · P ≈ ${prob.toFixed(4)} (${(prob * 100).toFixed(1)} %)`;
    } else {
      subtitle = `Loi normale N(μ = ${mu}, σ = ${sigma})`;
    }

    paths.push({ d: dCurve, fill: "none", stroke: "var(--chroma-indigo, #4f46e5)", strokeWidth: 2.4 });
    [-2, -1, 0, 1, 2].forEach((k) => {
      const xv = mu + k * sigma;
      texts.push({ x: toX(xv), y: yBot + 16, text: Number(xv.toFixed(1)).toString(), fill: "var(--ink-secondary)", fontSize: 11 });
    });
  }

  return { width, height, viewBox: `0 0 ${width} ${height}`, subtitle, rects, lines, paths, circles, texts };
}
