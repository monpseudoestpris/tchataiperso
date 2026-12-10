import { api } from "@/lib/api-client";
import type { HeatmapHorizon, SectorAggregationMode } from "@/lib/finance-market-heatmap";

export type SectorScopeOption = {
  key: string;
  label: string;
  kind: "zone" | "country" | "index";
};

export type SectorStockSummary = {
  symbol: string;
  name: string;
  exchange: string;
  currency: string;
  industry: string;
  price: number | null;
  market_cap: number | null;
  perf_1d: number | null;
  perf_1w: number | null;
  perf_1m: number | null;
  perf_3m: number | null;
  perf_ytd: number | null;
  perf_1y: number | null;
};

export type SectorIndustrySummary = {
  industry: string;
  stock_count: number;
  perf_1d: number | null;
  perf_1w: number | null;
  perf_1m: number | null;
  perf_3m: number | null;
  perf_ytd: number | null;
  perf_1y: number | null;
  breadth_1m_pct: number | null;
};

export type SectorHeatmapRow = {
  sector: string;
  label_fr: string;
  stock_count: number;
  total_market_cap: number | null;
  perf_1d: number | null;
  perf_1w: number | null;
  perf_1m: number | null;
  perf_3m: number | null;
  perf_ytd: number | null;
  perf_1y: number | null;
  breadth_1d_pct: number | null;
  breadth_1m_pct: number | null;
  breadth_1y_pct: number | null;
  industries: SectorIndustrySummary[];
  top_stocks: SectorStockSummary[];
  flop_stocks: SectorStockSummary[];
};

export type SectorHeatmapResponse = {
  mode: SectorAggregationMode;
  scope: string;
  cap: string;
  sort_horizon: HeatmapHorizon;
  total_stocks: number;
  sector_count: number;
  as_of: string | null;
  available_scopes: SectorScopeOption[];
  sectors: SectorHeatmapRow[];
};

export type MarketIndexOverviewItem = {
  code: string;
  name: string;
  region: string;
  flag: string;
  tier: string;
  currency: string;
  eod_ticker: string;
  yahoo_symbol: string;
  price: number | null;
  perf_1d: number | null;
  perf_1w: number | null;
  perf_1m: number | null;
  perf_3m: number | null;
  perf_ytd: number | null;
  perf_1y: number | null;
  sparkline_3m: number[];
  last_bar_date: string | null;
  has_data: boolean;
};

export type MarketCommodityOverviewItem = {
  code: string;
  name: string;
  short_name: string;
  category: "precious_metals" | "energy" | "industrial_agri";
  category_label_fr: string;
  kind: string;
  currency: string;
  unit: string;
  eod_ticker: string;
  yahoo_symbol: string;
  price: number | null;
  perf_1d: number | null;
  perf_1w: number | null;
  perf_1m: number | null;
  perf_3m: number | null;
  perf_ytd: number | null;
  perf_1y: number | null;
  sparkline_3m: number[];
  last_bar_date: string | null;
  has_data: boolean;
};

export type MarketsOverviewResponse = {
  as_of: string | null;
  include_minor_indices: boolean;
  indices_count: number;
  indices_with_data: number;
  commodities_count: number;
  commodities_with_data: number;
  indices: MarketIndexOverviewItem[];
  commodities: MarketCommodityOverviewItem[];
};

export async function fetchFinanceSectorHeatmap(
  params: {
    mode?: SectorAggregationMode;
    scope?: string;
    cap?: string;
    sortHorizon?: HeatmapHorizon;
  } = {},
  signal?: AbortSignal,
): Promise<SectorHeatmapResponse> {
  const qs = new URLSearchParams();
  if (params.mode) qs.set("mode", params.mode);
  if (params.scope) qs.set("scope", params.scope);
  if (params.cap) qs.set("cap", params.cap);
  if (params.sortHorizon) qs.set("sort_horizon", params.sortHorizon);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return api<SectorHeatmapResponse>(`/finance/sectors/heatmap${suffix}`, { signal });
}

export async function fetchFinanceMarketsOverview(
  includeMinor = false,
  signal?: AbortSignal,
  refresh = false,
): Promise<MarketsOverviewResponse> {
  const qs = new URLSearchParams();
  if (includeMinor) qs.set("include_minor", "true");
  if (refresh) qs.set("refresh", "true");
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return api<MarketsOverviewResponse>(`/finance/markets/overview${suffix}`, { signal });
}
