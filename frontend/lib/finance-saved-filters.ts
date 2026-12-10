/** Logique pure des « Filtres persos » du Screener : capture d'état, détection d'écarts, tri et groupement par catégorie. */

import type {
  SavedScreenerColumnGroup,
  SavedScreenerFilterConfig,
  ScreenerAssetType,
  ScreenerFieldMeta,
  ScreenerPreset,
  ScreenerRankingWeight,
  ScreenerRule,
  ScreenerScoringMethod,
  ScreenerTimeframe,
} from "./finance-api";
import { resolveSortFieldLabel } from "./finance-screener-columns";

export const PERSONAL_FILTERS_FAMILY_ID = "filtres_persos";
export const DEFAULT_SAVED_FILTER_CATEGORY = "Mes stratégies";

export const SUGGESTED_FILTER_CATEGORIES: readonly string[] = [
  "Mes stratégies",
  "Baggers & Multibaggers",
  "Deep Value & NCAV",
  "Conquérir la Bourse",
  "Qualité & Greenblatt",
  "PEA & Europe",
  "Swing & Momentum",
  "Dividendes & Rendement",
];

const TF_LABELS: Record<ScreenerTimeframe, string> = {
  day: "Jour",
  week: "Semaine",
  month: "Mois",
  quarter: "3 Mois",
};

export type CaptureScreenerStateInput = {
  timeframe: ScreenerTimeframe;
  assetType: ScreenerAssetType;
  universeType: "all" | "watchlist";
  universeValue: string;
  selectedIndices: string[];
  selectedZones: string[];
  selectedCountries: string[];
  selectedExchanges: string[];
  sectorFilter: string;
  currencyFilter: string;
  capCategoryFilter: string;
  searchText: string;
  onlyWithFundamentals: boolean;
  liquidityEnabled: boolean;
  minTurnoverKeur: number;
  excludeFinancialsReits: boolean;
  excludeUtilities: boolean;
  beneishGuardrail: boolean;
  adviceFilter: string;
  categoryFilter: string;
  scoringMethod: ScreenerScoringMethod;
  sectorNeutral: boolean;
  antiValueTrapGate: boolean;
  sortBy: string;
  sortDir: "asc" | "desc";
  columnGroup: SavedScreenerColumnGroup;
  presetColumns: string[];
  customColumns: string[];
  rankingWeights: ScreenerRankingWeight[];
  apiRules: ScreenerRule[];
  relaxedRules?: ScreenerRule[];
};

export function isPersonalPreset(preset: ScreenerPreset | null | undefined): boolean {
  if (!preset) return false;
  return Boolean(
    preset.is_personal ||
      preset.family === PERSONAL_FILTERS_FAMILY_ID ||
      preset.id.startsWith("saved:"),
  );
}

export function captureScreenerFilterConfig(input: CaptureScreenerStateInput): SavedScreenerFilterConfig {
  const minTurnEur =
    input.liquidityEnabled && Number.isFinite(input.minTurnoverKeur) && input.minTurnoverKeur > 0
      ? Math.round(input.minTurnoverKeur * 1000)
      : null;

  const effectivePresetCols =
    input.columnGroup === "custom"
      ? [...input.customColumns]
      : input.presetColumns.length > 0
        ? [...input.presetColumns]
        : [];

  return {
    timeframe: input.timeframe,
    asset_type: input.assetType,
    universe_type: input.universeType,
    universe_value: input.universeType === "watchlist" ? input.universeValue || null : null,
    index_codes: [...input.selectedIndices],
    market_zones: [...input.selectedZones],
    countries: [...input.selectedCountries],
    exchanges: [...input.selectedExchanges],
    sector: input.sectorFilter.trim(),
    currency: input.currencyFilter.trim().toUpperCase(),
    cap_category: input.capCategoryFilter.trim(),
    search: input.searchText.trim(),
    only_with_fundamentals: Boolean(input.onlyWithFundamentals),
    hygiene: {
      min_turnover_3m_eur: minTurnEur,
      exclude_financials_reits: Boolean(input.excludeFinancialsReits),
      exclude_utilities: Boolean(input.excludeUtilities),
      beneish_guardrail: Boolean(input.beneishGuardrail),
    },
    advice_filter: input.adviceFilter.trim(),
    category_filter: input.categoryFilter.trim(),
    scoring_method: input.scoringMethod,
    sector_neutral: Boolean(input.sectorNeutral),
    anti_value_trap_gate: Boolean(input.antiValueTrapGate),
    sort_by: input.sortBy || "market_cap",
    sort_dir: input.sortDir,
    column_group: input.columnGroup,
    preset_columns: effectivePresetCols,
    custom_columns: input.columnGroup === "custom" ? [...input.customColumns] : [],
    ranking_weights: [...input.rankingWeights],
    rules: [...input.apiRules],
    relaxed_rules: input.relaxedRules ? [...input.relaxedRules] : [],
  };
}

function canonicalComparableSnapshot(cfg: SavedScreenerFilterConfig): string {
  return JSON.stringify({
    tf: cfg.timeframe || "day",
    at: cfg.asset_type || "",
    ut: cfg.universe_type || "all",
    uv: cfg.universe_type === "watchlist" ? cfg.universe_value || null : null,
    idx: [...(cfg.index_codes || [])].sort(),
    zn: [...(cfg.market_zones || [])].sort(),
    ct: [...(cfg.countries || [])].sort(),
    ex: [...(cfg.exchanges || [])].sort(),
    sec: (cfg.sector || "").trim(),
    cur: (cfg.currency || "").trim().toUpperCase(),
    cap: (cfg.cap_category || "").trim(),
    q: (cfg.search || "").trim(),
    owf: Boolean(cfg.only_with_fundamentals),
    hyg: {
      mt: cfg.hygiene?.min_turnover_3m_eur ?? null,
      ef: Boolean(cfg.hygiene?.exclude_financials_reits),
      eu: Boolean(cfg.hygiene?.exclude_utilities),
      bg: Boolean(cfg.hygiene?.beneish_guardrail),
    },
    adv: (cfg.advice_filter || "").trim(),
    cat: (cfg.category_filter || "").trim(),
    sm: cfg.scoring_method || "percentile",
    sn: Boolean(cfg.sector_neutral),
    avt: Boolean(cfg.anti_value_trap_gate),
    sb: cfg.sort_by || "market_cap",
    sd: cfg.sort_dir || "desc",
    rules: cfg.rules || [],
  });
}

export function hasUnsavedChangesFromPreset(
  activePreset: ScreenerPreset | null,
  currentConfig: SavedScreenerFilterConfig,
): boolean {
  if (!activePreset || !isPersonalPreset(activePreset) || !activePreset.filter_config) {
    return false;
  }
  return canonicalComparableSnapshot(activePreset.filter_config) !== canonicalComparableSnapshot(currentConfig);
}

export type PersonalCategoryGroup = {
  category: string;
  items: ScreenerPreset[];
};

export function groupPersonalFiltersByCategory(presets: ScreenerPreset[]): {
  all: ScreenerPreset[];
  pinned: ScreenerPreset[];
  groups: PersonalCategoryGroup[];
  categories: string[];
} {
  const personal = presets.filter(p => isPersonalPreset(p));
  const sorted = [...personal].sort((a, b) => {
    const pinA = a.is_pinned ? 1 : 0;
    const pinB = b.is_pinned ? 1 : 0;
    if (pinA !== pinB) return pinB - pinA;
    const posA = typeof a.position === "number" ? a.position : 9999;
    const posB = typeof b.position === "number" ? b.position : 9999;
    if (posA !== posB) return posA - posB;
    return a.name.localeCompare(b.name, "fr");
  });

  const byCat = new Map<string, ScreenerPreset[]>();
  for (const item of sorted) {
    const cat = (item.category || DEFAULT_SAVED_FILTER_CATEGORY).trim() || DEFAULT_SAVED_FILTER_CATEGORY;
    const bucket = byCat.get(cat);
    if (bucket) {
      bucket.push(item);
    } else {
      byCat.set(cat, [item]);
    }
  }

  const groups: PersonalCategoryGroup[] = Array.from(byCat.entries()).map(([category, items]) => ({
    category,
    items,
  }));

  return {
    all: sorted,
    pinned: sorted.filter(p => Boolean(p.is_pinned)),
    groups,
    categories: groups.map(g => g.category),
  };
}

export function summarizeCapturedFilter(
  config: SavedScreenerFilterConfig,
  fieldsByKey?: ReadonlyMap<string, ScreenerFieldMeta>,
): string[] {
  const pills: string[] = [];
  const rulesCount = config.rules?.length ?? 0;
  pills.push(rulesCount > 0 ? `${rulesCount} critère${rulesCount > 1 ? "s" : ""}` : "0 critère numérique");
  pills.push(`Unité : ${TF_LABELS[config.timeframe] || config.timeframe}`);

  if (config.asset_type === "stock") pills.push("Actions seules");
  else if (config.asset_type === "etf") pills.push("ETFs seuls");

  const geo = [
    ...(config.countries || []),
    ...(config.exchanges || []),
    ...(config.market_zones || []),
    ...(config.index_codes || []),
  ];
  if (config.universe_type === "watchlist") {
    pills.push("Univers : Watchlist");
  } else if (geo.length > 0) {
    pills.push(
      `Marchés : ${geo.slice(0, 3).join(" + ")}${geo.length > 3 ? ` (+${geo.length - 3})` : ""}`,
    );
  }
  if (config.sector) pills.push(`Secteur : ${config.sector}`);
  if (config.hygiene?.min_turnover_3m_eur) {
    pills.push(`Liquidité ≥ ${Math.round(config.hygiene.min_turnover_3m_eur / 1000)} k€/j`);
  }
  if (config.hygiene?.exclude_financials_reits) pills.push("Hors Fin./REITs");
  if (config.hygiene?.beneish_guardrail) pills.push("Beneish ≤ −1,78");
  const sortLabel = fieldsByKey ? resolveSortFieldLabel(config.sort_by, fieldsByKey) : config.sort_by;
  pills.push(`Tri : ${sortLabel} ${config.sort_dir === "asc" ? "↑" : "↓"}`);
  return pills;
}

export function mergePersonalFiltersIntoPresets(
  currentPresets: ScreenerPreset[],
  nextPersonalItems: ScreenerPreset[],
): ScreenerPreset[] {
  const nonPersonal = currentPresets.filter(p => !isPersonalPreset(p));
  return [...nonPersonal, ...nextPersonalItems];
}
