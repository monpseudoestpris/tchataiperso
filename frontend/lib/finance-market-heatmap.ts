/**
 * Moteur pur de classification Heatmap (7 paliers adaptatifs par horizon),
 * formatage chiffré et génération de sparklines SVG pour les onglets
 * « Secteurs » et « Marchés » du mode Finances.
 */

export type HeatmapHorizon = "1d" | "1w" | "1m" | "3m" | "ytd" | "1y";
export type HeatmapThresholdHorizon = HeatmapHorizon | "6m";

export type HeatmapTone =
  | "strong_neg"
  | "neg"
  | "mild_neg"
  | "neutral"
  | "mild_pos"
  | "pos"
  | "strong_pos"
  | "empty";

export type SectorAggregationMode = "cap_weighted" | "median" | "trimmed_mean";

export const HEATMAP_HORIZONS: ReadonlyArray<{
  key: HeatmapHorizon;
  label: string;
  shortLabel: string;
}> = [
  { key: "1d", label: "1 Jour", shortLabel: "1J" },
  { key: "1w", label: "1 Semaine", shortLabel: "1S" },
  { key: "1m", label: "1 Mois", shortLabel: "1M" },
  { key: "3m", label: "3 Mois", shortLabel: "3M" },
  { key: "ytd", label: "YTD", shortLabel: "YTD" },
  { key: "1y", label: "1 An", shortLabel: "1A" },
];

export const AGGREGATION_MODES: ReadonlyArray<{
  key: SectorAggregationMode;
  label: string;
  description: string;
}> = [
  {
    key: "cap_weighted",
    label: "Pondérée Cap.",
    description: "Moyenne pondérée par la capitalisation boursière (reflet réel du secteur)",
  },
  {
    key: "median",
    label: "Médiane",
    description: "Performance médiane des actions du secteur (insensible aux extrêmes)",
  },
  {
    key: "trimmed_mean",
    label: "Moyenne 5%",
    description: "Moyenne équipondérée tronquée à 5 % haut/bas pour filtrer les outliers",
  },
];

/**
 * Seuils [strongNeg, neg, mildNeg, mildPos, pos, strongPos] en % par horizon.
 * Permet à un +3 % sur 1J d'apparaître en vert foncé, tout en restant jaune/vert pâle sur 1 An.
 */
export const HEATMAP_THRESHOLDS: Record<
  HeatmapThresholdHorizon,
  readonly [number, number, number, number, number, number]
> = {
  "1d": [-2.5, -1.0, -0.25, 0.25, 1.0, 2.5],
  "1w": [-5.0, -2.0, -0.5, 0.5, 2.0, 5.0],
  "1m": [-10.0, -4.0, -1.0, 1.0, 4.0, 10.0],
  "3m": [-18.0, -8.0, -2.0, 2.0, 8.0, 18.0],
  "6m": [-22.0, -9.0, -2.5, 2.5, 9.0, 22.0],
  ytd: [-20.0, -8.0, -2.0, 2.0, 8.0, 20.0],
  "1y": [-25.0, -10.0, -3.0, 3.0, 10.0, 25.0],
};

export function classifyHeatmapTone(
  value: number | null | undefined,
  horizon: HeatmapThresholdHorizon,
): HeatmapTone {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "empty";
  }
  const [strongNeg, neg, mildNeg, mildPos, pos, strongPos] = HEATMAP_THRESHOLDS[horizon];
  if (value <= strongNeg) return "strong_neg";
  if (value <= neg) return "neg";
  if (value < mildNeg) return "mild_neg";
  if (value <= mildPos) return "neutral";
  if (value < pos) return "mild_pos";
  if (value < strongPos) return "pos";
  return "strong_pos";
}

export function formatSignedPct(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : "";
  const formatted = value.toLocaleString("fr-FR", {
    minimumFractionDigits: Math.abs(value) >= 100 ? 0 : 1,
    maximumFractionDigits: Math.abs(value) >= 100 ? 0 : 2,
  });
  return `${sign}${formatted} %`;
}

export function formatCompactMarketCap(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return "—";
  if (value >= 1e12) return `${(value / 1e12).toFixed(1).replace(".", ",")} T`;
  if (value >= 1e9) return `${(value / 1e9).toFixed(0)} Md`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(0)} M`;
  return value.toLocaleString("fr-FR");
}

export function formatMarketPrice(
  price: number | null | undefined,
  currency?: string,
): string {
  if (typeof price !== "number" || !Number.isFinite(price)) return "—";
  const digits = price >= 1000 ? 0 : price >= 100 ? 1 : 2;
  const num = price.toLocaleString("fr-FR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  if (!currency) return num;
  if (currency === "EUR") return `${num} €`;
  if (currency === "USD") return `${num} $`;
  if (currency === "GBP") return `${num} £`;
  if (currency === "JPY") return `${num} ¥`;
  if (currency === "CHF") return `${num} CHF`;
  return `${num} ${currency}`;
}

export function getPerfForHorizon<
  T extends {
    perf_1d: number | null;
    perf_1w: number | null;
    perf_1m: number | null;
    perf_3m: number | null;
    perf_ytd: number | null;
    perf_1y: number | null;
  },
>(item: T, horizon: HeatmapHorizon): number | null {
  switch (horizon) {
    case "1d":
      return item.perf_1d;
    case "1w":
      return item.perf_1w;
    case "1m":
      return item.perf_1m;
    case "3m":
      return item.perf_3m;
    case "ytd":
      return item.perf_ytd;
    case "1y":
      return item.perf_1y;
  }
}

export function buildSparklinePath(
  points: readonly number[],
  width: number,
  height: number,
  pad = 2,
): string {
  const clean = points.filter((v) => typeof v === "number" && Number.isFinite(v));
  if (clean.length < 2 || width <= pad * 2 || height <= pad * 2) return "";
  let min = clean[0];
  let max = clean[0];
  for (const v of clean) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min;
  const usableW = width - pad * 2;
  const usableH = height - pad * 2;

  return clean
    .map((val, idx) => {
      const x = pad + (idx / (clean.length - 1)) * usableW;
      const y =
        span > 0
          ? pad + usableH - ((val - min) / span) * usableH
          : pad + usableH / 2;
      return `${idx === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}
