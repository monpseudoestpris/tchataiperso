/**
 * Helpers purs pour le Générateur de Portefeuilles ergonomique.
 * Gère les zones simplifiées (Europe / Amérique du Nord / Asie / Émergents),
 * les presets Qualité (Uncle Score, IH Score, Piotroski, Quality, Health),
 * l'auto-complétion à 100 %, et le résumé lisible de la recette.
 */

import type { BuilderDividendPolicy } from "@/lib/finance-portfolio-api";

export type SimpleZoneId = "europe" | "north_america" | "asia_pacific" | "emerging_other";

export type SimpleZoneMeta = {
  id: SimpleZoneId;
  label: string;
  shortLabel: string;
  hint: string;
  colorVar: string;
};

export const SIMPLE_ZONES: readonly SimpleZoneMeta[] = [
  {
    id: "europe",
    label: "Europe",
    shortLabel: "Europe",
    hint: "Zone Euro + UK, Suisse, Nordiques",
    colorVar: "var(--accent, #3b82f6)",
  },
  {
    id: "north_america",
    label: "Amérique du Nord",
    shortLabel: "Am. Nord",
    hint: "États-Unis, Canada",
    colorVar: "var(--success, #10b981)",
  },
  {
    id: "asia_pacific",
    label: "Asie-Pacifique",
    shortLabel: "Asie-Pac.",
    hint: "Japon, Australie, Asie développée",
    colorVar: "var(--warning, #f59e0b)",
  },
  {
    id: "emerging_other",
    label: "Émergents & Autres",
    shortLabel: "Émergents",
    hint: "Amérique latine, Moyen-Orient, Afrique",
    colorVar: "var(--accent-secondary, #8b5cf6)",
  },
];

export type QualityPresetId = "free" | "standard" | "high" | "elite";

export type QualityThresholds = {
  minUncleScore: number | null;
  minIhScore: number | null;
  minPiotroski: number | null;
  minQualityScore: number | null;
  minFinancialHealth: number | null;
  minMosPct: number | null;
  maxPeTtm: number | null;
};

export type QualityPreset = {
  id: QualityPresetId;
  label: string;
  subtitle: string;
  thresholds: QualityThresholds;
  criteriaWeights: Record<string, number>;
};

export const QUALITY_PRESETS: readonly QualityPreset[] = [
  {
    id: "free",
    label: "Libre",
    subtitle: "Aucun seuil bloquant",
    thresholds: {
      minUncleScore: null,
      minIhScore: null,
      minPiotroski: null,
      minQualityScore: null,
      minFinancialHealth: null,
      minMosPct: null,
      maxPeTtm: null,
    },
    criteriaWeights: {
      uncle_stock_score: 2,
      wide_moat: 2,
      undervalued_mos: 1,
    },
  },
  {
    id: "standard",
    label: "Qualité Standard",
    subtitle: "Uncle ≥ 55 · IH ≥ 5 · Pio ≥ 5",
    thresholds: {
      minUncleScore: 55,
      minIhScore: 5,
      minPiotroski: 5,
      minQualityScore: null,
      minFinancialHealth: null,
      minMosPct: null,
      maxPeTtm: 30,
    },
    criteriaWeights: {
      uncle_stock_score: 2,
      ih_score: 2,
      wide_moat: 2,
      fortress_balance: 1,
      undervalued_mos: 1,
    },
  },
  {
    id: "high",
    label: "Haute Qualité",
    subtitle: "Uncle ≥ 65 · IH ≥ 6 · Pio ≥ 6",
    thresholds: {
      minUncleScore: 65,
      minIhScore: 6,
      minPiotroski: 6,
      minQualityScore: 60,
      minFinancialHealth: 55,
      minMosPct: null,
      maxPeTtm: 28,
    },
    criteriaWeights: {
      uncle_stock_score: 3,
      ih_score: 2,
      quality_health_score: 2,
      wide_moat: 2,
      fortress_balance: 2,
    },
  },
  {
    id: "elite",
    label: "Élite / Compounders",
    subtitle: "Uncle ≥ 72 · IH ≥ 7 · Pio ≥ 7",
    thresholds: {
      minUncleScore: 72,
      minIhScore: 7,
      minPiotroski: 7,
      minQualityScore: 70,
      minFinancialHealth: 65,
      minMosPct: 0,
      maxPeTtm: null,
    },
    criteriaWeights: {
      uncle_stock_score: 3,
      ih_score: 3,
      quality_health_score: 3,
      wide_moat: 2,
      fcf_machine: 2,
    },
  },
];

export type GeoPreset = {
  id: string;
  label: string;
  weights: Record<SimpleZoneId, number>;
  peaOnly?: boolean;
};

export const GEO_PRESETS: readonly GeoPreset[] = [
  {
    id: "europe_heavy",
    label: "50 % Europe · 35 % US · 15 % Asie",
    weights: { europe: 50, north_america: 35, asia_pacific: 15, emerging_other: 0 },
  },
  {
    id: "world_balanced",
    label: "40 % Europe · 40 % US · 15 % Asie · 5 % Ém.",
    weights: { europe: 40, north_america: 40, asia_pacific: 15, emerging_other: 5 },
  },
  {
    id: "us_leader",
    label: "60 % US · 30 % Europe · 10 % Asie",
    weights: { europe: 30, north_america: 60, asia_pacific: 10, emerging_other: 0 },
  },
  {
    id: "europe_100",
    label: "100 % Europe",
    weights: { europe: 100, north_america: 0, asia_pacific: 0, emerging_other: 0 },
  },
];

export function sumPositiveWeights(weights: Record<string, number>): number {
  let s = 0;
  for (const v of Object.values(weights)) {
    if (Number.isFinite(v) && v > 0) s += v;
  }
  return Math.round(s * 10) / 10;
}

/**
 * Répartit équitablement 100 % entre les clés actives (ex. secteurs cochés).
 */
export function equalizeActiveKeys(allKeys: readonly string[], activeKeys: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of allKeys) out[k] = 0;
  const uniq = activeKeys.filter(k => allKeys.includes(k));
  if (uniq.length === 0) return out;
  const base = Math.floor((1000 / uniq.length)) / 10;
  let assigned = 0;
  uniq.forEach((k, idx) => {
    if (idx === uniq.length - 1) {
      out[k] = Math.round((100 - assigned) * 10) / 10;
    } else {
      out[k] = base;
      assigned += base;
    }
  });
  return out;
}

/**
 * Met à jour `changedId` à `newValue` (borné à [0, 100]) et réajuste automatiquement
 * les autres éléments de `ids` pour que la somme reste exactement égale à 100 %.
 */
export function adjustWeightAndRebalance<T extends string>(
  weights: Record<T, number>,
  ids: readonly T[],
  changedId: T,
  newValue: number,
): Record<T, number> {
  const out = { ...weights };
  const activeIds = ids.filter((id, idx) => ids.indexOf(id) === idx);
  if (activeIds.length === 0) return out;
  if (activeIds.length === 1 && activeIds[0] === changedId) {
    out[changedId] = 100;
    return out;
  }

  const clamped = Math.max(0, Math.min(100, Math.round((Number.isFinite(newValue) ? newValue : 0) * 10) / 10));
  out[changedId] = clamped;

  const others = activeIds.filter(id => id !== changedId);
  const remaining = Math.max(0, Math.round((100 - clamped) * 10) / 10);

  if (remaining <= 0) {
    for (const id of others) out[id] = 0;
    return out;
  }

  let othersSum = 0;
  for (const id of others) {
    const v = weights[id];
    if (Number.isFinite(v) && v > 0) othersSum += v;
  }

  // Répartition en dixièmes de % (entiers sur 1000) par méthode des plus forts restes pour garantir somme === 100.0 %
  const remTenths = Math.round(remaining * 10);
  const rawTenths = others.map(id => {
    const base =
      othersSum > 0 ? Math.max(0, Number.isFinite(weights[id]) ? weights[id] : 0) / othersSum : 1 / others.length;
    const exact = base * remTenths;
    const floored = Math.floor(exact);
    return { id, floored, frac: exact - floored };
  });

  const assignedTenths = rawTenths.reduce((acc, item) => acc + item.floored, 0);
  const deficit = remTenths - assignedTenths;
  if (deficit > 0) {
    const byFrac = [...rawTenths].sort((a, b) => b.frac - a.frac);
    for (let i = 0; i < deficit; i += 1) {
      byFrac[i % byFrac.length].floored += 1;
    }
  }

  for (const item of rawTenths) {
    out[item.id] = item.floored / 10;
  }
  return out;
}

/**
 * Complète automatiquement `targetKey` avec le reste manquant pour atteindre 100 %.
 */
export function fillRemainderForKey<T extends string>(
  weights: Record<T, number>,
  targetKey: T,
): Record<T, number> {
  let others = 0;
  for (const [k, v] of Object.entries(weights) as Array<[T, number]>) {
    if (k !== targetKey && Number.isFinite(v) && v > 0) others += v;
  }
  const rem = Math.max(0, Math.round((100 - others) * 10) / 10);
  return { ...weights, [targetKey]: rem };
}

/**
 * Convertit l'état UI des zones (simple ou Europe détaillée) vers le dictionnaire attendu par le backend.
 */
export function buildZoneWeightsPayload(params: {
  simpleZones: Record<SimpleZoneId, number>;
  detailedEurope: boolean;
  eurozonePct: number;
  europeExEuroPct: number;
  peaOnly: boolean;
}): Record<string, number> {
  const { simpleZones, detailedEurope, eurozonePct, europeExEuroPct, peaOnly } = params;
  if (peaOnly) {
    if (detailedEurope && eurozonePct + europeExEuroPct > 0) {
      return {
        eurozone: Math.max(0, eurozonePct),
        europe_ex_euro: Math.max(0, europeExEuroPct),
      };
    }
    return { europe: 100 };
  }
  const out: Record<string, number> = {};
  if (detailedEurope) {
    if (eurozonePct > 0) out.eurozone = eurozonePct;
    if (europeExEuroPct > 0) out.europe_ex_euro = europeExEuroPct;
  } else if (simpleZones.europe > 0) {
    out.europe = simpleZones.europe;
  }
  if (simpleZones.north_america > 0) out.north_america = simpleZones.north_america;
  if (simpleZones.asia_pacific > 0) out.asia_pacific = simpleZones.asia_pacific;
  if (simpleZones.emerging_other > 0) out.emerging_other = simpleZones.emerging_other;
  return out;
}

/**
 * Construit un résumé synthétique (chips lisibles) de la recette configurée.
 */
export function buildRecipeSummaryChips(params: {
  capitalEur: number;
  targetLines: number;
  peaOnly: boolean;
  activeSectorCount: number;
  thresholds: QualityThresholds;
  dividendPolicy: BuilderDividendPolicy;
  targetDividendYieldPct: number | null;
  noDividendStrict: boolean;
}): string[] {
  const chips: string[] = [
    `${Math.round(params.capitalEur).toLocaleString("fr-FR")} € · ${params.targetLines} actions`,
  ];
  if (params.peaOnly) chips.push("PEA uniquement");
  if (params.activeSectorCount > 0) {
    chips.push(`${params.activeSectorCount} secteur${params.activeSectorCount > 1 ? "s" : ""}`);
  } else {
    chips.push("Tous secteurs");
  }
  if (params.thresholds.minUncleScore != null) chips.push(`Uncle ≥ ${params.thresholds.minUncleScore}`);
  if (params.thresholds.minIhScore != null) chips.push(`IH ≥ ${params.thresholds.minIhScore}/9`);
  if (params.thresholds.minPiotroski != null) chips.push(`Piotroski ≥ ${params.thresholds.minPiotroski}/9`);
  if (params.thresholds.minQualityScore != null) chips.push(`Quality ≥ ${params.thresholds.minQualityScore}`);
  if (params.thresholds.maxPeTtm != null) chips.push(`PER ≤ ${params.thresholds.maxPeTtm}×`);
  if (params.dividendPolicy === "dividend") {
    chips.push(
      params.targetDividendYieldPct != null
        ? `Dividendes ~${params.targetDividendYieldPct.toFixed(1)} %`
        : "Avec dividendes",
    );
  } else if (params.dividendPolicy === "no_dividend") {
    chips.push(params.noDividendStrict ? "0 % dividende" : "Sans div. (≤ 1 %)");
  }
  return chips;
}
