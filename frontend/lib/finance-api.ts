/** Types et clients HTTP Finance : Screener boursier, quota EODHD et file priorisée des fondamentaux. */

import { api } from "./api-client";
import type { FinanceSyncProgress, FinanceWatchlistMeta } from "./api";

// ---------------------------------------------------------------------------
// Screener boursier intégré (Fondamentaux & Indicateurs techniques)
// ---------------------------------------------------------------------------

export type ScreenerTimeframe = "day" | "week" | "month" | "quarter";

// ---------------------------------------------------------------------------
// Dividendes historiques (courbe du cours & cache entrepôt)
// ---------------------------------------------------------------------------

export type StockDividendItem = {
  date: string;
  value: number;
  unadjusted?: number | null;
  currency?: string;
};

export type StockDividendsResponse = {
  symbol: string;
  canonical_symbol: string;
  currency: string;
  source: string;
  cached: boolean;
  dividends: StockDividendItem[];
};

export async function fetchFinanceDividends(
  symbol: string,
  refresh = false,
  signal?: AbortSignal,
): Promise<StockDividendsResponse> {
  const qs = new URLSearchParams({ symbol: symbol.trim() });
  if (refresh) qs.set("refresh", "true");
  return api<StockDividendsResponse>(`/finance/dividends?${qs.toString()}`, { signal });
}

export type ScreenerAssetType = "" | "stock" | "etf" | "fund";

export type ScreenerEtfExchangeInfo = {
  code: string;
  label: string;
  country: string;
  flag: string;
  catalog_synced: boolean;
  total_symbols: number;
  etf_catalog_count: number;
  etf_in_screener_count: number;
  etf_with_data_count: number;
  synced_at: string | null;
};

export type ScreenerFieldOption = {
  value: number;
  label: string;
};

export type ScreenerFieldMeta = {
  key: string;
  label: string;
  category: "performance" | "valuation" | "quality" | "scores" | "technical";
  subgroup?: string;
  storage?: "snapshot" | "metrics" | "scores" | "dynamic" | string;
  type: "number" | "signal";
  unit?: string;
  scale?: number;
  comparable?: boolean;
  compare_group?: "price" | "isopressure" | "growth" | "piotroski" | string;
  supports_timeframe?: boolean;
  options?: ScreenerFieldOption[];
  description?: string;
};

export type ScreenerRule =
  | {
      kind: "metric" | "score";
      field: string;
      op: "gt" | "gte" | "lt" | "lte" | "eq" | "neq" | "between" | "is_not_null";
      value?: number;
      value_max?: number;
      timeframe?: ScreenerTimeframe;
    }
  | {
      kind: "compare";
      left: string;
      op: "gt" | "gte" | "lt" | "lte";
      right: string;
      multiplier?: number;
      timeframe?: ScreenerTimeframe;
    }
  | {
      kind: "signal";
      field: string;
      op: "eq" | "in";
      value: number | number[];
      timeframe?: ScreenerTimeframe;
    };

export type ScreenerPresetFamily = {
  id: string;
  order: number;
  label: string;
  short_label: string;
  description: string;
};

export type ScreenerHygieneConfig = {
  min_turnover_3m_eur?: number | null;
  exclude_financials_reits?: boolean;
  exclude_utilities?: boolean;
  beneish_guardrail?: boolean;
};

export type ScreenerRankingWeight = {
  field: string;
  weight: number;
  asc?: boolean;
};

export type SavedScreenerColumnGroup =
  | "preset"
  | "overview"
  | "valuation"
  | "quality"
  | "dividends"
  | "scores_iv"
  | "technical"
  | "long_term"
  | "custom";

export type SavedScreenerFilterConfig = {
  timeframe: ScreenerTimeframe;
  asset_type: ScreenerAssetType;
  universe_type: "all" | "watchlist";
  universe_value: string | null;
  index_codes: string[];
  market_zones: string[];
  countries: string[];
  exchanges: string[];
  sector: string;
  currency: string;
  cap_category: string;
  search: string;
  only_with_fundamentals: boolean;
  hygiene: ScreenerHygieneConfig;
  advice_filter: string;
  category_filter: string;
  scoring_method: ScreenerScoringMethod;
  sector_neutral: boolean;
  anti_value_trap_gate: boolean;
  sort_by: string;
  sort_dir: "asc" | "desc";
  column_group: SavedScreenerColumnGroup;
  preset_columns: string[];
  custom_columns?: string[];
  ranking_weights: ScreenerRankingWeight[];
  rules: ScreenerRule[];
  relaxed_rules?: ScreenerRule[];
};

export type SavedScreenerCategoryCount = {
  name: string;
  count: number;
};

export type ScreenerPreset = {
  id: string;
  saved_filter_id?: string;
  seed_key?: string | null;
  is_personal?: boolean;
  is_pinned?: boolean;
  position?: number;
  category?: string;
  number?: number | null;
  family?: string;
  name: string;
  description: string;
  rationale?: string;
  sort_by: string;
  sort_dir: "asc" | "desc";
  default_market_zones?: string[];
  hygiene?: ScreenerHygieneConfig;
  preset_columns?: string[];
  ranking_weights?: ScreenerRankingWeight[];
  rules: ScreenerRule[];
  relaxed_rules?: ScreenerRule[];
  filter_config?: SavedScreenerFilterConfig;
  created_at?: string | null;
  updated_at?: string | null;
};

export type ScreenerFacetItem = {
  code: string;
  label: string;
  count: number;
};

export type ScreenerCountryFacet = ScreenerFacetItem & {
  flag: string;
};

export type ScreenerZoneFacet = ScreenerFacetItem & {
  name: string;
  flag: string;
};

export type ScreenerIndexFacet = {
  code: string;
  name: string;
  flag: string;
  region: string;
  tier: string;
  count: number;
};

export type ScreenerCoverage = {
  total_snapshots: number;
  with_technicals: number;
  with_fundamentals: number;
  stock_count?: number;
  etf_count?: number;
  fund_count?: number;
  warehouse_symbols_count: number;
  sectors: string[];
  exchanges: string[];
  exchange_items?: ScreenerFacetItem[];
  etf_exchanges?: ScreenerEtfExchangeInfo[];
  currencies: string[];
  countries?: ScreenerCountryFacet[];
  market_zones?: ScreenerZoneFacet[];
  indices?: ScreenerIndexFacet[];
  cap_categories?: ScreenerFacetItem[];
  last_computed_at: string | null;
};

export type ScreenerMetaResponse = {
  fields: ScreenerFieldMeta[];
  timeframes?: Array<{ key: ScreenerTimeframe; label: string }>;
  preset_families?: ScreenerPresetFamily[];
  presets: ScreenerPreset[];
  saved_filters?: ScreenerPreset[];
  saved_filter_categories?: SavedScreenerCategoryCount[];
  preset_aliases?: Record<string, string>;
  coverage: ScreenerCoverage;
  formula_engine: {
    ready: boolean;
    registered_kinds: string[];
  };
};

export type ScreenerRow = {
  symbol: string;
  eod_ticker: string | null;
  yahoo_symbol: string | null;
  asset_type?: "stock" | "etf" | "fund";
  name: string;
  exchange: string;
  country: string;
  market_zone?: string;
  currency: string;
  sector: string;
  industry: string;
  cap_category: string;
  indices: string[];
  timeframe?: ScreenerTimeframe;
  tf_bars_count?: number;
  composite_rank_score?: number | null;
  market_cap: number | null;
  market_cap_m: number | null;
  market_cap_eur?: number | null;
  market_cap_eur_m?: number | null;
  avg_turnover_3m_eur?: number | null;
  avg_turnover_3m_keur?: number | null;
  price: number | null;
  volume: number | null;
  rel_volume_20d: number | null;
  change_1d_pct: number | null;
  change_1w_pct: number | null;
  change_1m_pct: number | null;
  change_3m_pct: number | null;
  change_6m_pct?: number | null;
  change_6m_vs_sector_pct?: number | null;
  change_ytd_pct: number | null;
  change_1y_pct: number | null;
  change_3y_pct?: number | null;
  change_5y_pct?: number | null;
  change_10y_pct?: number | null;
  change_20y_pct?: number | null;
  cagr_5y_pct?: number | null;
  cagr_10y_pct?: number | null;
  volatility_5y_pct?: number | null;
  max_drawdown_5y_pct?: number | null;
  sharpe_5y?: number | null;
  sortino_5y?: number | null;
  rs_12m_pct?: number | null;
  dist_52w_high_pct: number | null;
  dist_52w_low_pct: number | null;
  pe_ttm: number | null;
  pe_forward: number | null;
  peg_ratio: number | null;
  ev_ebitda: number | null;
  allen_ev_ebitda?: number | null;
  ev_ebit?: number | null;
  ev_fcf?: number | null;
  ev_sales?: number | null;
  ev_eur_m?: number | null;
  pb_ratio: number | null;
  p_tbv?: number | null;
  ps_ratio?: number | null;
  p_gp?: number | null;
  p_cfo?: number | null;
  p_ncav?: number | null;
  p_nnwc?: number | null;
  ebit_yield_pct?: number | null;
  net_cash_to_mcap_pct?: number | null;
  fcf_yield_pct: number | null;
  fcf_ev_yield_pct?: number | null;
  buyback_yield_pct?: number | null;
  shareholder_yield_pct?: number | null;
  div_consecutive_growth_years?: number | null;
  div_consecutive_paid_years?: number | null;
  div_tier?: number | null;
  div_safety_score?: number | null;
  div_cagr_3y_pct?: number | null;
  div_cagr_10y_pct?: number | null;
  div_payments_per_year?: number | null;
  div_forward_yield_pct?: number | null;
  div_ex_date?: string | null;
  dividend_yield_pct: number | null;
  roic_pct: number | null;
  roe_pct: number | null;
  roe_5y_avg_pct?: number | null;
  gp_to_assets_pct?: number | null;
  gross_margin_pct?: number | null;
  op_margin_pct: number | null;
  op_margin_3y_avg_pct?: number | null;
  ebit_margin_exp_3y_pts?: number | null;
  net_margin_pct: number | null;
  fcf_margin_pct?: number | null;
  fcf_to_ni_pct?: number | null;
  capex_to_cfo_pct?: number | null;
  rule_of_40_pct?: number | null;
  rev_yoy_pct?: number | null;
  ebit_yoy_pct?: number | null;
  eps_q_yoy_pct?: number | null;
  net_debt_ebitda: number | null;
  debt_to_equity_pct: number | null;
  net_debt_to_equity_pct?: number | null;
  fcf_to_lt_debt_5y_pct?: number | null;
  current_ratio: number | null;
  fcf_ttm_m?: number | null;
  ebit_ttm_m?: number | null;
  ebitda_ttm_m?: number | null;
  cfo_ttm_m?: number | null;
  eps_ttm_eur?: number | null;
  price_eur?: number | null;
  net_debt_m?: number | null;
  interest_coverage?: number | null;
  shares_change_3y_pct?: number | null;
  shares_cagr_3y_pct?: number | null;
  insiders_pct?: number | null;
  institutions_pct?: number | null;
  ebit_pos_3y?: number | null;
  ni_pos_5y?: number | null;
  fcf_pos_5y?: number | null;
  rev_cagr_3y_pct: number | null;
  rev_cagr_5y_pct?: number | null;
  eps_cagr_3y_pct: number | null;
  eps_cagr_5y_pct?: number | null;
  ni_cagr_5y_pct?: number | null;
  div_cagr_5y_pct?: number | null;
  chowder_score?: number | null;
  fcf_payout_pct?: number | null;
  payout_ratio_pct?: number | null;
  div_no_cut_10y?: number | null;
  div_up_5y?: number | null;
  beta: number | null;
  analyst_upside_pct: number | null;
  ih_score: number | null;
  piotroski_f: number | null;
  piotroski_5y_avg?: number | null;
  piotroski_f_prev?: number | null;
  piotroski_f_delta?: number | null;
  altman_z: number | null;
  mos_intrinsic_pct: number | null;
  iv_corrected?: number | null;
  iv_unclestock?: number | null;
  price_to_iv?: number | null;
  wacc_pct?: number | null;
  economic_spread_pct?: number | null;
  iv_dcf_fcf?: number | null;
  iv_buffett?: number | null;
  iv_residual_income?: number | null;
  iv_graham_formula?: number | null;
  iv_graham_number?: number | null;
  iv_epv?: number | null;
  iv_lynch?: number | null;
  iv_value_driver?: number | null;
  us_advice?: string | null;
  us_categories?: string | null;
  scores?: Record<string, number>;
  sma20: number | null;
  sma50: number | null;
  sma200: number | null;
  ema20: number | null;
  ema50: number | null;
  dist_sma50_pct: number | null;
  dist_sma200_pct: number | null;
  rsi_14: number | null;
  macd_line: number | null;
  macd_signal: number | null;
  macd_hist: number | null;
  macd_cross: number | null;
  sma_golden_cross: number | null;
  boll_pct_b: number | null;
  boll_width_pct: number | null;
  adx_14: number | null;
  stoch_k: number | null;
  atr_pct: number | null;
  roc_12: number | null;
  supertrend_dir: number | null;
  isopressure_raw: number | null;
  isopressure_p5: number | null;
  isopressure_p20: number | null;
  isopressure_p50: number | null;
  isopressure_p100: number | null;
  isopressure_p200: number | null;
  isopressure_20_50_diff: number | null;
  isopressure_20_50_dir: number | null;
  isopressure_20_50_cross: number | null;
  isopressure_5_20_cross: number | null;
  has_fundamentals: boolean;
  bars_count: number;
  bars_date: string | null;
  fundamentals_updated_at: string | null;
  computed_at: string;
  sparkline: number[];
  [key: string]: unknown;
};

export type ScreenerScoringMethod = "percentile" | "zscore_msci";

export type ScreenerQueryRequest = {
  timeframe?: ScreenerTimeframe;
  asset_type?: ScreenerAssetType;
  universe_type?: "all" | "index" | "watchlist" | "exchange" | "zone" | "country";
  universe_value?: string | null;
  index_code?: string;
  index_codes?: string[];
  market_zone?: string;
  market_zones?: string[];
  country?: string;
  countries?: string[];
  cap_category?: string;
  search?: string;
  sector?: string;
  exchange?: string;
  exchanges?: string[];
  currency?: string;
  only_with_fundamentals?: boolean;
  preset_id?: string;
  preset_mode?: "strict" | "relaxed";
  apply_preset_rules?: boolean;
  ranking_weights?: ScreenerRankingWeight[];
  scoring_method?: ScreenerScoringMethod;
  sector_neutral?: boolean;
  anti_value_trap_gate?: boolean;
  min_turnover_3m_eur?: number | null;
  exclude_financials_reits?: boolean;
  exclude_utilities?: boolean;
  beneish_guardrail?: boolean;
  advice_filter?: string;
  category_filter?: string;
  rules?: ScreenerRule[];
  sort_by?: string;
  sort_dir?: "asc" | "desc";
  limit?: number;
  offset?: number;
};

export type ScreenerQueryResponse = {
  timeframe?: ScreenerTimeframe;
  total: number;
  universe_total: number;
  with_fundamentals_count?: number;
  missing_data_count?: number;
  offset: number;
  limit: number;
  preset_id?: string | null;
  preset_mode?: "strict" | "relaxed" | null;
  items: ScreenerRow[];
  coverage: ScreenerCoverage;
};

export type ScreenerHydrateResponse = {
  started?: boolean;
  already_running?: boolean;
  progress?: FinanceSyncProgress;
  universe_type: string;
  universe_value: string | null;
  symbols_count: number;
  eod_loaded: number;
  indexed_count: number;
  fundamentals_enriched: number;
  fundamentals_cached: number;
  fundamentals_errors: number;
  coverage: ScreenerCoverage;
};

export async function fetchFinanceScreenerMeta(
  assetType: ScreenerAssetType = "",
): Promise<ScreenerMetaResponse> {
  const qs = assetType ? `?asset_type=${encodeURIComponent(assetType)}` : "";
  return api<ScreenerMetaResponse>(`/finance/screener/meta${qs}`);
}

export type ScreenerEtfExchangeLoadResponse = {
  exchange: string;
  source: string;
  seeded_count: number;
  exchange_info: ScreenerEtfExchangeInfo | null;
  etf_exchanges: ScreenerEtfExchangeInfo[];
  coverage: ScreenerCoverage;
};

export async function loadScreenerEtfExchange(body: {
  exchange: string;
  seed_screener?: boolean;
  refresh_catalog?: boolean;
}): Promise<ScreenerEtfExchangeLoadResponse> {
  return api<ScreenerEtfExchangeLoadResponse>("/finance/screener/etf-exchanges/load", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function hydrateScreenerBarsBatch(body: {
  symbols?: string[];
  screener_filters?: ScreenerQueryRequest;
  batch_size?: number;
  background?: boolean;
}): Promise<{
  started?: boolean;
  already_running?: boolean;
  targeted?: number;
  loaded?: number;
  errors?: number;
  calls?: number;
  progress?: FinanceSyncProgress;
}> {
  return api("/finance/screener/hydrate-bars", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function queryFinanceScreener(
  body: ScreenerQueryRequest,
): Promise<ScreenerQueryResponse> {
  return api<ScreenerQueryResponse>("/finance/screener/query", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function rebuildFinanceScreener(options?: {
  background?: boolean;
}): Promise<{
  indexed_count?: number;
  coverage?: ScreenerCoverage;
  started?: boolean;
  already_running?: boolean;
  progress?: FinanceSyncProgress;
  summary?: { skipped?: boolean; background?: boolean };
}> {
  return api("/finance/screener/rebuild", {
    method: "POST",
    body: JSON.stringify({ background: options?.background ?? true }),
  });
}

export async function hydrateFinanceScreener(body: {
  universe_type: "all" | "index" | "watchlist";
  universe_value?: string | null;
  include_fundamentals?: boolean;
  max_fundamentals?: number;
  refresh_eod?: boolean;
  background?: boolean;
}): Promise<ScreenerHydrateResponse> {
  return api<ScreenerHydrateResponse>("/finance/screener/hydrate", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function exportScreenerToWatchlist(body: {
  list_name?: string;
  list_id?: string | null;
  items: Array<{
    symbol: string;
    eod_ticker?: string | null;
    yahoo_symbol?: string | null;
    name?: string;
    exchange?: string;
    currency?: string;
  }>;
}): Promise<{ list: FinanceWatchlistMeta; added_count: number }> {
  return api<{ list: FinanceWatchlistMeta; added_count: number }>(
    "/finance/screener/export-watchlist",
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  );
}

export type SavedScreenerListResponse = {
  items: ScreenerPreset[];
  categories: SavedScreenerCategoryCount[];
};

export type SavedScreenerMutationResponse = SavedScreenerListResponse & {
  item: ScreenerPreset;
};

export async function fetchSavedScreenerFilters(): Promise<SavedScreenerListResponse> {
  return api<SavedScreenerListResponse>("/finance/screener/saved-filters");
}

export async function createSavedScreenerFilter(body: {
  name: string;
  category?: string;
  description?: string;
  rationale?: string;
  is_pinned?: boolean;
  config: SavedScreenerFilterConfig;
}): Promise<SavedScreenerMutationResponse> {
  return api<SavedScreenerMutationResponse>("/finance/screener/saved-filters", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function updateSavedScreenerFilter(
  filterId: string,
  body: {
    name?: string;
    category?: string;
    description?: string;
    rationale?: string;
    is_pinned?: boolean;
    position?: number;
    config?: SavedScreenerFilterConfig;
  },
): Promise<SavedScreenerMutationResponse> {
  const cleanId = filterId.startsWith("saved:") ? filterId.slice(6) : filterId;
  return api<SavedScreenerMutationResponse>(`/finance/screener/saved-filters/${encodeURIComponent(cleanId)}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function deleteSavedScreenerFilter(filterId: string): Promise<void> {
  const cleanId = filterId.startsWith("saved:") ? filterId.slice(6) : filterId;
  await api<void>(`/finance/screener/saved-filters/${encodeURIComponent(cleanId)}`, {
    method: "DELETE",
  });
}

export async function reorderSavedScreenerFilters(body: {
  ordered_ids?: string[];
  rename_category_from?: string;
  rename_category_to?: string;
}): Promise<SavedScreenerListResponse> {
  return api<SavedScreenerListResponse>("/finance/screener/saved-filters/reorder", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function restoreDefaultSavedScreenerFilters(): Promise<
  SavedScreenerListResponse & { restored_count: number }
> {
  return api<SavedScreenerListResponse & { restored_count: number }>(
    "/finance/screener/saved-filters/restore-defaults",
    { method: "POST" },
  );
}

// ---------------------------------------------------------------------------
// Consommation de l'API EODHD (quota, appels du jour, barème)
// ---------------------------------------------------------------------------

export type EodhdUsageEndpoint = {
  endpoint: string;
  label: string;
  requests: number;
  unit_cost: number;
  calls: number;
};

export type EodhdUsageReport = {
  account: {
    subscription: string;
    api_requests_today: number | null;
    api_requests_date: string | null;
    daily_limit: number | null;
    extra_limit: number | null;
    remaining_today: number | null;
  } | null;
  local: {
    date: string;
    total_requests: number;
    total_calls: number;
    by_endpoint: EodhdUsageEndpoint[];
  };
  cost_table: Array<{ endpoint: string; unit_cost: number; label: string }>;
  sync_estimate: {
    lines: Array<{ label: string; calls: number; periodic?: boolean }>;
    max_daily_calls: number;
    light_load_calls?: number;
    full_dossier_calls_estimate?: number;
    note: string;
  };
  source_url: string;
};

export async function fetchEodhdUsage(): Promise<EodhdUsageReport> {
  return api<EodhdUsageReport>("/finance/eodhd-usage");
}

// ---------------------------------------------------------------------------
// File priorisée des fondamentaux (budget quotidien, échéances intelligentes)
// ---------------------------------------------------------------------------

export type FundamentalsSchedule = {
  symbol: string;
  status: "pending" | "ok" | "error";
  last_fetched_at: string | null;
  last_period_end: string | null;
  last_report_date: string | null;
  cadence: "quarterly" | "semiannual" | "annual" | "";
  next_due_at: string | null;
  reported_pending: number;
  priority: number;
};

export type FundamentalsQueueState = {
  stats: {
    tracked: number;
    never_loaded: number;
    reported: number;
    due: number;
    up_to_date: number;
    errors: number;
    boosted: number;
    to_process: number;
  };
  budget: {
    daily_limit: number;
    daily_limit_known: boolean;
    budget_calls: number;
    spent_today: number;
    remaining_budget: number;
    titles_per_day: number;
    safety_floor: number;
    account_remaining: number | null;
  };
  estimated_days: number;
  next_items: Array<{ symbol: string; priority: number; reason: string; why: string }>;
};

export async function fetchFundamentalsQueue(): Promise<FundamentalsQueueState> {
  return api<FundamentalsQueueState>("/finance/fundamentals-queue");
}

export async function runFundamentalsQueueNow(): Promise<{ started: boolean; already_running: boolean }> {
  return api<{ started: boolean; already_running: boolean }>("/finance/fundamentals-queue/run", { method: "POST" });
}

export async function boostFundamentalsQueue(body: {
  symbols?: string[];
  screener_filters?: ScreenerQueryRequest;
  batch_size?: number;
  run?: boolean;
}): Promise<{ boosted: number; started: boolean; already_running: boolean }> {
  return api<{ boosted: number; started: boolean; already_running: boolean }>("/finance/fundamentals-queue/boost", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export type DividendUniverseItem = {
  symbol: string;
  name: string;
  curated_streak_years: number;
  zone: string;
  in_warehouse: boolean;
  has_fundamentals: boolean;
  dividend_yield_pct: number | null;
  price: number | null;
  currency: string;
};

export type DividendUniverseSummary = {
  id: "kings" | "aristocrats_us" | "aristocrats_eu";
  label: string;
  description: string;
  total: number;
  present: number;
  with_fundamentals: number;
  missing: number;
  missing_symbols: string[];
  items: DividendUniverseItem[];
};

export type DividendUniversesResponse = {
  universes: DividendUniverseSummary[];
};

export type HydrateDividendUniverseResponse = {
  universe: string;
  seeded_count: number;
  queued_count: number;
  enqueued_new: number;
  symbols: string[];
};

export async function fetchDividendUniverses(): Promise<DividendUniversesResponse> {
  return api<DividendUniversesResponse>("/finance/dividends/universes");
}

export async function hydrateDividendUniverse(
  universe: "kings" | "aristocrats_us" | "aristocrats_eu" | "all",
): Promise<HydrateDividendUniverseResponse> {
  return api<HydrateDividendUniverseResponse>("/finance/dividends/hydrate-universe", {
    method: "POST",
    body: JSON.stringify({ universe }),
  });
}

// ---------------------------------------------------------------------------
// Calendrier des publications de résultats (EODHD /api/calendar/earnings)
// ---------------------------------------------------------------------------

export type EarningsCalendarScope = "portfolio" | "watchlist" | "indices" | "followed" | "all";
export type EarningsCalendarStatus = "all" | "upcoming" | "reported";

export type EarningsCalendarItem = {
  symbol: string;
  eod_code: string;
  company_name: string;
  exchange: string;
  sector: string;
  report_date: string;
  fiscal_date: string;
  timing: string;
  timing_code: "before_market" | "after_market" | "";
  currency: string;
  eps_estimate: number | null;
  eps_actual: number | null;
  eps_difference: number | null;
  surprise_pct: number | null;
  days_until: number;
  status: "reported" | "today" | "upcoming" | "past";
  price: number | null;
  change_1d_pct: number | null;
  market_cap: number | null;
  in_portfolio: boolean;
  portfolio_names: string[];
  in_watchlist: boolean;
  watchlist_names?: string[];
  indices: string[];
};

export type EarningsCalendarResponse = {
  items: EarningsCalendarItem[];
  count: number;
  total_stored: number;
  scope: EarningsCalendarScope;
  status: EarningsCalendarStatus;
  from_date: string;
  to_date: string;
  today: string;
  scope_counts: Record<"portfolio" | "watchlist" | "indices" | "all", number>;
  available_indices: Array<{ code: string; name: string; flag: string }>;
  last_synced_at: string | null;
  synced_from: string | null;
  synced_to: string | null;
};

export type EarningsCalendarSyncResponse = {
  ok: boolean;
  reason?: string;
  from_date: string;
  to_date: string;
  rows_upserted: number;
  credits_used: number;
  synced_at?: string;
};

export async function fetchEarningsCalendar(params: {
  scope?: EarningsCalendarScope;
  from_date?: string;
  to_date?: string;
  status?: EarningsCalendarStatus;
  search?: string;
  index_code?: string;
  limit?: number;
  signal?: AbortSignal;
}): Promise<EarningsCalendarResponse> {
  const qs = new URLSearchParams();
  if (params.scope) qs.set("scope", params.scope);
  if (params.from_date) qs.set("from_date", params.from_date);
  if (params.to_date) qs.set("to_date", params.to_date);
  if (params.status) qs.set("status", params.status);
  if (params.search?.trim()) qs.set("search", params.search.trim());
  if (params.index_code?.trim()) qs.set("index_code", params.index_code.trim());
  if (params.limit) qs.set("limit", String(params.limit));
  return api<EarningsCalendarResponse>(`/finance/earnings-calendar?${qs.toString()}`, {
    signal: params.signal,
  });
}

export type UpcomingDividendEventType = "ex_date" | "payment_date" | "both";

export type UpcomingDividendItem = {
  symbol: string;
  eod_ticker: string;
  company_name: string;
  watchlist_names: string[];
  in_portfolio: boolean;
  portfolio_names: string[];
  event_type: UpcomingDividendEventType;
  event_date: string;
  days_until: number;
  ex_date: string | null;
  payment_date: string | null;
  amount: number | null;
  currency: string;
  dividend_yield_pct: number | null;
  payments_per_year: number | null;
};

export type UpcomingDividendsResponse = {
  today: string;
  from_date: string;
  to_date: string;
  days_ahead: number;
  count: number;
  items: UpcomingDividendItem[];
};

export async function fetchUpcomingDividends(params?: {
  days_ahead?: number;
  include_portfolio?: boolean;
  signal?: AbortSignal;
}): Promise<UpcomingDividendsResponse> {
  const qs = new URLSearchParams();
  if (params?.days_ahead) qs.set("days_ahead", String(params.days_ahead));
  if (params?.include_portfolio) qs.set("include_portfolio", "true");
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return api<UpcomingDividendsResponse>(`/finance/dividends-upcoming${suffix}`, {
    signal: params?.signal,
  });
}

export async function syncEarningsCalendar(payload?: {
  days_back?: number;
  days_ahead?: number;
  symbols?: string[];
}): Promise<EarningsCalendarSyncResponse> {
  return api<EarningsCalendarSyncResponse>("/finance/earnings-calendar/sync", {
    method: "POST",
    body: JSON.stringify(payload || {}),
  });
}

export function formatEarningsDateShort(isoDate: string | null | undefined): string {
  if (!isoDate || isoDate.length < 10) return "—";
  const [y, m, d] = isoDate.slice(0, 10).split("-");
  if (!y || !m || !d) return isoDate;
  return `${d}/${m}`;
}

export function formatEarningsCountdown(daysUntil: number | null | undefined): string {
  if (daysUntil == null || !Number.isFinite(daysUntil)) return "";
  if (daysUntil === 0) return "Aujourd'hui";
  if (daysUntil === 1) return "Demain";
  if (daysUntil > 1) return `J-${daysUntil}`;
  return `Il y a ${Math.abs(daysUntil)}j`;
}

export function formatEarningsTimingShort(
  timingCode: string | null | undefined,
): string {
  if (timingCode === "before_market") return "Avant ouv.";
  if (timingCode === "after_market") return "Après clôt.";
  return "";
}

// ── Transactions d'Initiés (SEC Form 4 — EODHD) ─────────────────────────────

export type InsiderTransactionScope = "all" | "portfolio" | "watchlist" | "indices" | "symbol";
export type InsiderTransactionAction = "all" | "buy" | "sell" | "other";

export type InsiderTransactionItem = {
  tx_uid: string;
  symbol: string;
  canonical_symbol: string;
  company_name: string;
  sector: string;
  exchange: string;
  transaction_date: string;
  report_date: string;
  owner_name: string;
  owner_title: string;
  transaction_code: string;
  transaction_code_label: string;
  acquired_disposed: string;
  action: "buy" | "sell" | "other";
  action_label: string;
  shares: number | null;
  price: number | null;
  amount: number | null;
  signed_amount: number | null;
  post_shares: number | null;
  sec_link: string;
  in_portfolio: boolean;
  portfolio_names: string[];
  in_watchlist: boolean;
  indices: string[];
};

export type InsiderSymbolSummary = {
  symbol: string;
  canonical_symbol: string;
  company_name: string;
  sector: string;
  in_portfolio: boolean;
  portfolio_names: string[];
  in_watchlist: boolean;
  tx_count: number;
  buy_count: number;
  sell_count: number;
  distinct_buyers: number;
  distinct_sellers: number;
  buy_volume: number;
  sell_volume: number;
  net_volume: number;
  is_cluster_buy: boolean;
  last_date: string;
};

export type InsiderTransactionsSummary = {
  total_count: number;
  buy_count: number;
  sell_count: number;
  other_count: number;
  buy_volume: number;
  sell_volume: number;
  net_volume: number;
  buy_sell_ratio: number | null;
  unique_symbols: number;
  cluster_buy_count: number;
};

export type InsiderTransactionsResponse = {
  items: InsiderTransactionItem[];
  by_symbol: InsiderSymbolSummary[];
  cluster_buys: InsiderSymbolSummary[];
  summary: InsiderTransactionsSummary;
  scope_counts: {
    all: number;
    portfolio: number;
    watchlist: number;
    indices: number;
  };
  available_indices: Array<{ code: string; name: string; flag: string }>;
  last_synced_at: string | null;
  total_stored: number;
  applied_filters: {
    scope: InsiderTransactionScope;
    action: InsiderTransactionAction;
    only_open_market: boolean;
    from_date: string;
    to_date: string;
    min_amount: number | null;
    search: string;
    symbol: string;
    index_code: string;
  };
};

export type InsiderSyncResponse = {
  ok: boolean;
  reason?: string;
  code: string | null;
  from_date: string;
  to_date: string;
  rows_upserted: number;
  credits_used: number;
  synced_at?: string;
};

export async function fetchInsiderTransactions(
  params: {
    scope?: InsiderTransactionScope;
    action?: InsiderTransactionAction;
    only_open_market?: boolean;
    from_date?: string;
    to_date?: string;
    min_amount?: number | null;
    search?: string;
    symbol?: string;
    index_code?: string;
    limit?: number;
    signal?: AbortSignal;
  } = {},
): Promise<InsiderTransactionsResponse> {
  const qs = new URLSearchParams();
  if (params.scope) qs.set("scope", params.scope);
  if (params.action) qs.set("action", params.action);
  if (params.only_open_market !== undefined) {
    qs.set("only_open_market", params.only_open_market ? "true" : "false");
  }
  if (params.from_date) qs.set("from_date", params.from_date);
  if (params.to_date) qs.set("to_date", params.to_date);
  if (params.min_amount != null && params.min_amount > 0) {
    qs.set("min_amount", String(params.min_amount));
  }
  if (params.search) qs.set("search", params.search);
  if (params.symbol) qs.set("symbol", params.symbol);
  if (params.index_code) qs.set("index_code", params.index_code);
  if (params.limit) qs.set("limit", String(params.limit));
  return api<InsiderTransactionsResponse>(`/finance/insiders?${qs.toString()}`, {
    signal: params.signal,
  });
}

export async function syncInsiderTransactions(
  payload: { code?: string; days_back?: number; limit?: number } = {},
): Promise<InsiderSyncResponse> {
  return api<InsiderSyncResponse>("/finance/insiders/sync", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function isSafeSecUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function formatInsiderMoneyUsd(value: number | null | undefined, signed = false): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const sign = signed ? (value > 0 ? "+" : value < 0 ? "−" : "") : (value < 0 ? "−" : "");
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(2).replace(".", ",")} Md$`;
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(2).replace(".", ",")} M$`;
  if (abs >= 1_000) return `${sign}${Math.round(abs / 1_000).toLocaleString("fr-FR")} k$`;
  return `${sign}${Math.round(abs).toLocaleString("fr-FR")} $`;
}

// ── Concurrents & Pairs Sectoriels (entrepôt SQLite local, 0 crédit API) ───

export type FinancePeerScope = "auto" | "industry" | "sector";
export type FinancePeerGeo = "all" | "zone" | "country";

export type FinancePeerItem = {
  symbol: string;
  eod_ticker: string;
  yahoo_symbol?: string | null;
  name: string;
  exchange: string;
  country: string;
  market_zone: string;
  currency: string;
  sector: string;
  canonical_sector: string;
  sector_label: string;
  industry: string;
  cap_category: string;
  market_cap: number | null;
  price: number | null;
  change_1d_pct: number | null;
  change_1m_pct: number | null;
  change_ytd_pct: number | null;
  change_1y_pct: number | null;
  pe_ttm: number | null;
  pe_forward: number | null;
  peg_ratio: number | null;
  ev_ebitda: number | null;
  pb_ratio: number | null;
  fcf_yield_pct: number | null;
  dividend_yield_pct: number | null;
  roic_pct: number | null;
  roe_pct: number | null;
  gross_margin_pct: number | null;
  op_margin_pct: number | null;
  net_margin_pct: number | null;
  net_debt_ebitda: number | null;
  debt_to_equity_pct: number | null;
  rev_cagr_3y_pct: number | null;
  eps_cagr_3y_pct: number | null;
  beta: number | null;
  analyst_upside_pct: number | null;
  ih_score: number | null;
  piotroski_f: number | null;
  mos_intrinsic_pct: number | null;
  div_safety_score: number | null;
  has_fundamentals: boolean;
  match_level?: "industry" | "sector";
  similarity_score?: number;
};

export type FinancePeersMedians = {
  market_cap: number | null;
  pe_ttm: number | null;
  pe_forward: number | null;
  ev_ebitda: number | null;
  pb_ratio: number | null;
  fcf_yield_pct: number | null;
  dividend_yield_pct: number | null;
  op_margin_pct: number | null;
  net_margin_pct: number | null;
  roe_pct: number | null;
  roic_pct: number | null;
  rev_cagr_3y_pct: number | null;
  eps_cagr_3y_pct: number | null;
  net_debt_ebitda: number | null;
  change_1y_pct: number | null;
  ih_score: number | null;
  mos_intrinsic_pct: number | null;
  div_safety_score: number | null;
};

export type FinancePeerRank = {
  rank: number;
  total: number;
} | null;

export type FinancePeersPositioning = {
  valuation: {
    verdict: "discount" | "inline" | "premium" | "na";
    pe_delta_pct: number | null;
    ev_ebitda_delta_pct: number | null;
    pe_rank: FinancePeerRank;
  };
  profitability: {
    op_margin_delta_pts: number | null;
    roe_delta_pts: number | null;
    op_margin_rank: FinancePeerRank;
  };
  growth: {
    rev_cagr_3y_delta_pts: number | null;
    rev_cagr_3y_rank: FinancePeerRank;
  };
  quality: {
    ih_score_delta_pts: number | null;
    ih_score_rank: FinancePeerRank;
  };
};

export type FinancePeersResponse = {
  symbol: string;
  target: FinancePeerItem;
  scope_requested: FinancePeerScope;
  scope_used: "industry" | "sector" | "mixed" | "none";
  geo_filter: FinancePeerGeo;
  counts: {
    industry_total: number;
    sector_total: number;
    returned: number;
  };
  medians: FinancePeersMedians;
  positioning: FinancePeersPositioning;
  peers: FinancePeerItem[];
};

export async function fetchStockPeers(
  symbol: string,
  opts: {
    scope?: FinancePeerScope;
    geo?: FinancePeerGeo;
    limit?: number;
    signal?: AbortSignal;
  } = {},
): Promise<FinancePeersResponse> {
  const qs = new URLSearchParams();
  qs.set("symbol", symbol.trim());
  if (opts.scope) qs.set("scope", opts.scope);
  if (opts.geo) qs.set("geo", opts.geo);
  if (opts.limit) qs.set("limit", String(opts.limit));
  return api<FinancePeersResponse>(`/finance/peers?${qs.toString()}`, {
    signal: opts.signal,
  });
}

export function formatPeerMarketCap(value: number | null | undefined, currency?: string): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return "—";
  const cur = currency === "EUR" ? "€" : currency === "GBP" ? "£" : currency === "USD" ? "$" : "";
  if (value >= 1e12) return `${(value / 1e12).toFixed(2).replace(".", ",")} T${cur}`;
  if (value >= 1e9) return `${(value / 1e9).toFixed(1).replace(".", ",")} Md${cur}`;
  if (value >= 1e6) return `${Math.round(value / 1e6).toLocaleString("fr-FR")} M${cur}`;
  return `${Math.round(value).toLocaleString("fr-FR")}${cur ? ` ${cur}` : ""}`;
}

export function formatPeerDelta(
  value: number | null | undefined,
  unit: "%" | "pts" = "%",
): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  const formatted = Math.abs(value).toFixed(1).replace(".", ",");
  return `${sign}${formatted} ${unit}`;
}

export function filterPeersLocally(
  peers: readonly FinancePeerItem[],
  query: string,
): FinancePeerItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...peers];
  return peers.filter(p =>
    p.symbol.toLowerCase().includes(q)
    || p.eod_ticker.toLowerCase().includes(q)
    || p.name.toLowerCase().includes(q)
    || p.industry.toLowerCase().includes(q)
    || p.country.toLowerCase().includes(q)
    || p.exchange.toLowerCase().includes(q),
  );
}
