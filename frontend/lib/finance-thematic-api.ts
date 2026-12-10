import { api } from "@/lib/api-client";

export type ThematicGeoFilter = "all" | "us" | "europe" | "asia";
export type ThematicPillarLevel = "strong" | "moderate" | "weak" | "neutral";

export type ThematicFivePillars = {
  business_model: ThematicPillarLevel;
  sector: ThematicPillarLevel;
  competitive: ThematicPillarLevel;
  leverage: ThematicPillarLevel;
  governance: ThematicPillarLevel;
  summary: string;
};

export type ThematicBaseStock = {
  symbol: string;
  eod_ticker: string;
  yahoo_symbol?: string | null;
  name: string;
  exchange: string;
  country: string;
  market_zone: string;
  currency: string;
  sector: string;
  industry: string;
  market_cap: number | null;
  price: number | null;
  target_price: number | null;
  analyst_upside_pct: number | null;
  range_52w_pos_pct: number | null;
  dist_52w_high_pct?: number | null;
  dist_52w_low_pct?: number | null;
  change_1m_pct?: number | null;
  change_ytd_pct?: number | null;
  change_1y_pct?: number | null;
  pe_ttm: number | null;
  pe_forward?: number | null;
  ev_ebitda: number | null;
  pb_ratio?: number | null;
  dividend_yield_pct: number | null;
  div_frequency: string;
  div_safety_score?: number | null;
  insiders_pct?: number | null;
  beta: number | null;
  ih_score?: number | null;
  has_fundamentals: boolean;
};

export type ReitReportItem = ThematicBaseStock & {
  typology: string;
  typology_label: string;
  credit_grade: string;
  credit_outlook: string;
  credit_is_estimated: boolean;
  pillars: ThematicFivePillars;
  is_curated: boolean;
};

export type ReitReportResponse = {
  total_universe: number;
  filtered_count: number;
  curated_total: number;
  curated_missing_count: number;
  typologies: Array<{ id: string; label: string; count: number }>;
  summary: {
    median_yield_pct: number | null;
    median_ev_ebitda: number | null;
    avg_safety_score: number | null;
  };
  items: ReitReportItem[];
};

export type HoldingReportItem = ThematicBaseStock & {
  category: string;
  category_label: string;
  anchor_shareholder: string;
  credit_grade: string;
  credit_outlook: string;
  credit_is_estimated: boolean;
  perf_1m_pct: number | null;
  perf_3m_pct: number | null;
  perf_1y_pct: number | null;
  perf_3y_pct: number | null;
  perf_5y_pct: number | null;
  perf_10y_pct: number | null;
  cagr_3y_pct: number | null;
  semi_vol_pct: number | null;
  max_drawdown_pct: number | null;
  ulcer_index_pct: number | null;
  sortino_ratio: number | null;
  martin_ratio: number | null;
  efficiency_score: number | null;
  vs_world_quadrant: "leader" | "dynamic" | "defensive" | "lagging" | "na";
  alpha_vs_world_pct: number | null;
};

export type HoldingsReportResponse = {
  total_universe: number;
  filtered_count: number;
  curated_total: number;
  curated_missing_count: number;
  benchmark: {
    symbol: string | null;
    label: string;
    cagr_3y_pct: number | null;
    ulcer_index_pct: number | null;
    sortino_ratio: number | null;
    martin_ratio: number | null;
    source: "etf_world" | "universe_median";
  };
  categories: Array<{ id: string; label: string; count: number }>;
  summary: {
    median_pb: number | null;
    avg_sortino: number | null;
    avg_ulcer_pct: number | null;
    leaders_count: number;
  };
  items: HoldingReportItem[];
};

export type ManagerHoldingDetail = {
  manager_name: string;
  manager_style: string;
  weight_pct: number;
  position_rank: number;
  filing_date: string;
};

export type ManagersReportItem = ThematicBaseStock & {
  funds_count: number;
  cumulative_weight_pct: number;
  avg_weight_pct: number;
  best_rank: number;
  managers: ManagerHoldingDetail[];
};

export type ManagersReportResponse = {
  source: "sec_13f" | "local_holders";
  top_n: number;
  managers_analyzed: number;
  curated_managers_count: number;
  last_synced_at: string | null;
  total_stocks: number;
  filtered_count: number;
  available_sectors: string[];
  items: ManagersReportItem[];
};

export type Managers13fSyncResponse = {
  ok: boolean;
  reason: string;
  managers_synced: number;
  managers_attempted?: number;
  positions_upserted: number;
  credits_used: number;
  synced_at?: string;
  errors_count?: number;
};

export async function fetchReitReport(params: {
  typology?: string;
  geo?: ThematicGeoFilter;
  min_yield?: number;
  max_ev_ebitda?: number;
  search?: string;
  limit?: number;
  signal?: AbortSignal;
}): Promise<ReitReportResponse> {
  const qs = new URLSearchParams();
  if (params.typology) qs.set("typology", params.typology);
  if (params.geo && params.geo !== "all") qs.set("geo", params.geo);
  if (params.min_yield != null && params.min_yield > 0) qs.set("min_yield", String(params.min_yield));
  if (params.max_ev_ebitda != null && params.max_ev_ebitda > 0) qs.set("max_ev_ebitda", String(params.max_ev_ebitda));
  if (params.search?.trim()) qs.set("search", params.search.trim());
  if (params.limit) qs.set("limit", String(params.limit));
  return api<ReitReportResponse>(`/finance/thematic/reits?${qs.toString()}`, {
    signal: params.signal,
  });
}

export async function fetchHoldingsReport(params: {
  category?: string;
  geo?: ThematicGeoFilter;
  max_pb?: number;
  min_efficiency?: number;
  search?: string;
  limit?: number;
  signal?: AbortSignal;
}): Promise<HoldingsReportResponse> {
  const qs = new URLSearchParams();
  if (params.category) qs.set("category", params.category);
  if (params.geo && params.geo !== "all") qs.set("geo", params.geo);
  if (params.max_pb != null && params.max_pb > 0) qs.set("max_pb", String(params.max_pb));
  if (params.min_efficiency != null && params.min_efficiency > 0) {
    qs.set("min_efficiency", String(params.min_efficiency));
  }
  if (params.search?.trim()) qs.set("search", params.search.trim());
  if (params.limit) qs.set("limit", String(params.limit));
  return api<HoldingsReportResponse>(`/finance/thematic/holdings?${qs.toString()}`, {
    signal: params.signal,
  });
}

export async function fetchManagersReport(params: {
  top_n?: number;
  sector?: string;
  search?: string;
  limit?: number;
  signal?: AbortSignal;
}): Promise<ManagersReportResponse> {
  const qs = new URLSearchParams();
  if (params.top_n != null) qs.set("top_n", String(params.top_n));
  if (params.sector) qs.set("sector", params.sector);
  if (params.search?.trim()) qs.set("search", params.search.trim());
  if (params.limit) qs.set("limit", String(params.limit));
  return api<ManagersReportResponse>(`/finance/thematic/managers?${qs.toString()}`, {
    signal: params.signal,
  });
}

export async function syncManagers13f(maxManagers = 28): Promise<Managers13fSyncResponse> {
  return api<Managers13fSyncResponse>("/finance/thematic/managers/sync-13f", {
    method: "POST",
    body: JSON.stringify({ max_managers: maxManagers }),
  });
}
