/** Types stricts et client API du Studio de Backtesting Finance (VectorBT PRO). */

import { api } from "./api-client";
import type { SavedScreenerFilterConfig } from "./finance-api";

export type BacktestMode = "technical" | "fundamental" | "hybrid";
export type BacktestRebalanceFreq =
  | "daily"
  | "weekly"
  | "biweekly"
  | "monthly"
  | "quarterly"
  | "semiannual"
  | "annual";
export type BacktestWeighting = "equal" | "score_weighted" | "inv_volatility";
export type BacktestMaxPositionsMode = "capped" | "all_eligible";
export type BacktestAllocationMode = "fixed_slots" | "redistribute";
export type BacktestExecutionTiming = "next_open" | "same_close";
export type BacktestUniverseType = "symbols" | "watchlist" | "index" | "market";

export const REBALANCE_FREQ_OPTIONS: { value: BacktestRebalanceFreq; label: string; shortLabel: string }[] = [
  { value: "monthly", label: "Mensuelle (1er jour ouvré du mois)", shortLabel: "Mensuelle" },
  { value: "quarterly", label: "Trimestrielle (chaque trimestre)", shortLabel: "Trimestrielle" },
  { value: "weekly", label: "Hebdomadaire (chaque semaine)", shortLabel: "Hebdomadaire" },
  { value: "biweekly", label: "Bimensuelle (toutes les 2 sem.)", shortLabel: "Bimensuelle" },
  { value: "semiannual", label: "Semestrielle (chaque semestre)", shortLabel: "Semestrielle" },
  { value: "annual", label: "Annuelle (chaque année)", shortLabel: "Annuelle" },
  { value: "daily", label: "Journalière (chaque séance)", shortLabel: "Journalière" },
];

export function formatRebalanceFreqLabel(freq?: string | null): string {
  const found = REBALANCE_FREQ_OPTIONS.find(o => o.value === freq);
  return found ? found.shortLabel : "Trimestrielle";
}

export type BacktestRuleOp =
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "eq"
  | "neq"
  | "between"
  | "crosses_above"
  | "crosses_below"
  | "is_not_null";

export interface BacktestConditionRule {
  left: string;
  op: BacktestRuleOp;
  value?: number;
  value_max?: number;
  right_field?: string;
  multiplier?: number;
}

export interface BacktestRiskConfig {
  stop_loss_pct?: number;
  trailing_stop_pct?: number;
  take_profit_pct?: number;
  max_position_pct?: number;
}

export interface BacktestMarketRegimeConfig {
  enabled: boolean;
  sma_period: number;
  bear_exposure_pct: number;
}

export interface BacktestStrategyConfig {
  mode: BacktestMode;
  rebalance_freq: BacktestRebalanceFreq;
  max_positions_mode: BacktestMaxPositionsMode;
  allocation_mode: BacktestAllocationMode;
  fundamental_rules: BacktestConditionRule[];
  ranking_field: string;
  ranking_asc: boolean;
  top_n: number;
  keep_top_n: number;
  weighting: BacktestWeighting;
  entry_logic: "all" | "any";
  entry_rules: BacktestConditionRule[];
  exit_logic: "all" | "any";
  exit_rules: BacktestConditionRule[];
  market_regime: BacktestMarketRegimeConfig;
  risk: BacktestRiskConfig;
}

export interface BacktestUniverseSelection {
  universe_type: BacktestUniverseType;
  symbols_text: string;
  watchlist_id: string;
  index_code: string;
  country: string;
}

export interface BacktestExecutionSettings {
  start_date: string;
  end_date: string;
  benchmark_symbol: string;
  initial_capital: number;
  fees_bps: number;
  slippage_bps: number;
  execution_timing: BacktestExecutionTiming;
  use_adjusted_prices: boolean;
  convert_to_eur: boolean;
  annual_lag_days: number;
  quarterly_lag_days: number;
}

export interface BacktestEngineStatus {
  engine: string;
  label: string;
  version: string;
  vbtpro_active: boolean;
}

export interface BacktestFieldCatalogItem {
  key: string;
  label: string;
  group: string;
  unit?: string;
}

export interface BacktestStrategyPreset {
  id: string;
  name: string;
  category: string;
  mode: BacktestMode;
  description: string;
  config: Partial<BacktestStrategyConfig>;
}

export interface BacktestSummaryMetrics {
  initial_capital: number;
  final_equity: number;
  total_return_pct: number;
  cagr_pct: number;
  benchmark_return_pct: number;
  benchmark_cagr_pct: number;
  alpha_pct: number;
  beta: number;
  volatility_pct: number;
  sharpe_ratio: number;
  sortino_ratio: number;
  calmar_ratio: number;
  max_drawdown_pct: number;
  max_drawdown_days: number;
  total_trades: number;
  open_positions: number;
  win_rate_pct: number;
  profit_factor: number;
  avg_win_pct: number;
  avg_loss_pct: number;
  expectancy_pct: number;
  exposure_pct: number;
  turnover_annual_pct: number;
  total_fees: number;
  years_tested: number;
}

export interface SavedBacktestStrategy {
  id: string;
  name: string;
  category: string;
  mode: BacktestMode;
  description: string;
  position: number;
  is_pinned: boolean;
  config: BacktestStrategyConfig & {
    universe?: Partial<BacktestUniverseSelection>;
    execution?: Partial<BacktestExecutionSettings>;
  };
  last_summary: BacktestSummaryMetrics | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface BacktestMetadataResponse {
  engine: BacktestEngineStatus;
  technical_indicators: BacktestFieldCatalogItem[];
  fundamental_fields: BacktestFieldCatalogItem[];
  presets: BacktestStrategyPreset[];
  saved_strategies: SavedBacktestStrategy[];
  importable_saved_screeners: { id: string; name: string; category: string }[];
  importable_screener_presets: { id: string; label: string; family: string }[];
  watchlists: { id: string; name: string }[];
  indices: {
    code: string;
    name: string;
    flag: string;
    region?: string;
    tier?: string;
    eod_ticker?: string;
  }[];
}

export interface BacktestEquityPoint {
  date: string;
  equity: number;
  benchmark: number;
  drawdown_pct: number;
  cash?: number;
  exposure_pct?: number;
  holdings_count?: number;
}

export interface BacktestCompositionCatalogItem {
  symbol: string;
  name: string;
}

export interface BacktestCompositionSnapshot {
  date: string;
  equity: number;
  cash: number;
  cash_pct: number;
  exposure_pct: number;
  /** Tuple compact `[catalog_idx, weight_pct, value_eur, latent_pnl_pct]` */
  items: [number, number, number, number][];
}

export interface BacktestCompositionHolding {
  symbol: string;
  name: string;
  weight_pct: number;
  value: number;
  pnl_pct: number;
}

export interface BacktestCompositionEvent {
  date: string;
  holdings_count: number;
  exposure_pct: number;
  cash_pct: number;
  cash: number;
  equity: number;
  added: string[];
  removed: string[];
  rebalanced: boolean;
  holdings: BacktestCompositionHolding[];
}

export interface BacktestCompositionPayload {
  catalog: BacktestCompositionCatalogItem[];
  snapshots: BacktestCompositionSnapshot[];
  events: BacktestCompositionEvent[];
}

export interface BacktestMonthlyRow {
  year: number;
  months: Record<string, number | null>;
  year_return_pct: number;
  benchmark_return_pct: number;
}

export interface BacktestTradeRecord {
  symbol: string;
  name: string;
  entry_date: string;
  exit_date: string | null;
  entry_price: number | null;
  exit_price: number | null;
  size: number | null;
  pnl: number | null;
  return_pct: number | null;
  fees: number;
  status: string;
}

export interface BacktestRebalanceEntry {
  date: string;
  selected_count: number;
  exposure_pct: number;
  holdings: { symbol: string; weight_pct: number; metric_val: number | null }[];
}

export interface BacktestOverlaySeries {
  key: string;
  label: string;
  color: string;
  dashed?: boolean;
  values: (number | null)[];
}

export interface BacktestSubPaneSeries {
  key: string;
  label: string;
  color: string;
  kind: "line" | "histogram";
  values: (number | null)[];
}

export interface BacktestSubPane {
  id: string;
  title: string;
  series: BacktestSubPaneSeries[];
  thresholds: number[];
}

export interface BacktestSymbolInspection {
  symbol: string;
  name: string;
  currency: string;
  dates: string[];
  close: (number | null)[];
  overlays: BacktestOverlaySeries[];
  sub_panes: BacktestSubPane[];
  symbol_trades: BacktestTradeRecord[];
  available_symbols: { symbol: string; name: string; trades_count: number }[];
}

export interface BacktestRunResult {
  run_id?: string;
  engine_used: string;
  mode: BacktestMode;
  rebalance_freq?: BacktestRebalanceFreq;
  universe_label: string;
  benchmark_label?: string;
  survivorship_notice?: string | null;
  start_date: string;
  end_date: string;
  bars_tested: number;
  symbols_tested: string[];
  symbols_count: number;
  execution_timing: BacktestExecutionTiming;
  fees_bps: number;
  slippage_bps: number;
  summary: BacktestSummaryMetrics;
  equity_curve: BacktestEquityPoint[];
  monthly_returns: BacktestMonthlyRow[];
  trades: BacktestTradeRecord[];
  rebalance_log: BacktestRebalanceEntry[];
  composition?: BacktestCompositionPayload;
  inspection?: BacktestSymbolInspection;
  normalized_config: BacktestStrategyConfig;
}

export interface BacktestRunHistoryItem {
  id: string;
  strategy_id: string | null;
  strategy_name: string;
  mode: BacktestMode;
  engine_used: string;
  universe_label: string;
  symbols_count: number;
  start_date: string;
  end_date: string;
  summary: BacktestSummaryMetrics;
  config: BacktestStrategyConfig;
  created_at: string;
}

export interface BacktestSweepCell {
  x: number;
  y: number;
  sharpe_ratio: number;
  cagr_pct: number;
  total_return_pct: number;
  max_drawdown_pct: number;
  calmar_ratio: number;
  total_trades: number;
}

export interface BacktestSweepResult {
  engine_used: string;
  universe_label: string;
  param_x: string;
  values_x: number[];
  param_y: string;
  values_y: number[];
  cells: BacktestSweepCell[];
  best_cell: BacktestSweepCell | null;
}

export interface ImportedScreenerBacktestPayload {
  name: string;
  config: BacktestStrategyConfig;
  converted_fundamental_count: number;
  converted_technical_count: number;
  dropped_fields: string[];
}

export function createDefaultStrategyConfig(): BacktestStrategyConfig {
  return {
    mode: "hybrid",
    rebalance_freq: "quarterly",
    max_positions_mode: "capped",
    allocation_mode: "fixed_slots",
    fundamental_rules: [
      { left: "roic_pct", op: "gte", value: 12 },
      { left: "pe_ttm", op: "between", value: 3, value_max: 25 },
    ],
    ranking_field: "roic_pct",
    ranking_asc: false,
    top_n: 10,
    keep_top_n: 14,
    weighting: "equal",
    entry_logic: "all",
    entry_rules: [{ left: "close", op: "gt", right_field: "sma_200" }],
    exit_logic: "any",
    exit_rules: [{ left: "close", op: "lt", right_field: "sma_200", multiplier: 0.97 }],
    market_regime: { enabled: false, sma_period: 200, bear_exposure_pct: 25 },
    risk: { trailing_stop_pct: 15 },
  };
}

export function mergePresetIntoConfig(partial: Partial<BacktestStrategyConfig>): BacktestStrategyConfig {
  const base = createDefaultStrategyConfig();
  const mode = partial.mode ?? base.mode;
  const defaultFreq: BacktestRebalanceFreq = mode === "technical" ? "monthly" : "quarterly";
  const defaultRank = mode === "technical" ? "mom_12_1_pct" : "roic_pct";
  return {
    ...base,
    ...partial,
    mode,
    rebalance_freq: partial.rebalance_freq ?? defaultFreq,
    max_positions_mode: partial.max_positions_mode ?? "capped",
    allocation_mode: partial.allocation_mode ?? "fixed_slots",
    ranking_field: partial.ranking_field ?? defaultRank,
    fundamental_rules: partial.fundamental_rules ? [...partial.fundamental_rules] : [],
    entry_rules: partial.entry_rules ? [...partial.entry_rules] : [],
    exit_rules: partial.exit_rules ? [...partial.exit_rules] : [],
    market_regime: { ...base.market_regime, ...(partial.market_regime || {}) },
    risk: { ...(partial.risk || {}) },
  };
}

export async function fetchBacktestMetadata(signal?: AbortSignal): Promise<BacktestMetadataResponse> {
  return api<BacktestMetadataResponse>("/finance/backtest/metadata", { signal });
}

export async function importScreenerIntoBacktest(
  params: {
    saved_screener_id?: string;
    preset_id?: string;
    screener_config?: Partial<SavedScreenerFilterConfig> | Record<string, unknown>;
    name?: string;
  },
  signal?: AbortSignal,
): Promise<ImportedScreenerBacktestPayload> {
  return api<ImportedScreenerBacktestPayload>("/finance/backtest/import-screener", {
    method: "POST",
    body: JSON.stringify(params),
    signal,
  });
}

export async function runFinanceBacktest(
  params: {
    strategy_id?: string | null;
    strategy_name: string;
    universe: BacktestUniverseSelection;
    execution: BacktestExecutionSettings;
    strategy: BacktestStrategyConfig;
    save_run?: boolean;
  },
  signal?: AbortSignal,
): Promise<BacktestRunResult> {
  const { universe, execution, strategy } = params;
  return api<BacktestRunResult>("/finance/backtest/run", {
    method: "POST",
    body: JSON.stringify({
      strategy_id: params.strategy_id || undefined,
      strategy_name: params.strategy_name,
      save_run: params.save_run !== false,
      universe: {
        universe_type: universe.universe_type,
        symbols: universe.symbols_text,
        watchlist_id: universe.watchlist_id || undefined,
        index_code: universe.index_code || undefined,
        countries: universe.country ? [universe.country] : undefined,
      },
      start_date: execution.start_date || undefined,
      end_date: execution.end_date || undefined,
      benchmark_symbol: execution.benchmark_symbol || undefined,
      initial_capital: execution.initial_capital,
      fees_bps: execution.fees_bps,
      slippage_bps: execution.slippage_bps,
      execution_timing: execution.execution_timing,
      use_adjusted_prices: execution.use_adjusted_prices,
      convert_to_eur: execution.convert_to_eur,
      annual_lag_days: execution.annual_lag_days,
      quarterly_lag_days: execution.quarterly_lag_days,
      strategy,
    }),
    signal,
  });
}

export async function runFinanceBacktestSweep(
  params: {
    universe: BacktestUniverseSelection;
    execution: BacktestExecutionSettings;
    strategy: BacktestStrategyConfig;
    param_x: string;
    values_x: number[];
    param_y: string;
    values_y: number[];
  },
  signal?: AbortSignal,
): Promise<BacktestSweepResult> {
  return api<BacktestSweepResult>("/finance/backtest/sweep", {
    method: "POST",
    body: JSON.stringify({
      universe: {
        universe_type: params.universe.universe_type,
        symbols: params.universe.symbols_text,
        watchlist_id: params.universe.watchlist_id || undefined,
        index_code: params.universe.index_code || undefined,
      },
      start_date: params.execution.start_date || undefined,
      end_date: params.execution.end_date || undefined,
      benchmark_symbol: params.execution.benchmark_symbol || undefined,
      initial_capital: params.execution.initial_capital,
      fees_bps: params.execution.fees_bps,
      slippage_bps: params.execution.slippage_bps,
      strategy: params.strategy,
      param_x: params.param_x,
      values_x: params.values_x,
      param_y: params.param_y,
      values_y: params.values_y,
    }),
    signal,
  });
}

export async function createBacktestStrategy(payload: {
  name: string;
  category: string;
  description?: string;
  is_pinned?: boolean;
  config: Record<string, unknown>;
  last_summary?: BacktestSummaryMetrics | null;
}): Promise<{ item: SavedBacktestStrategy; items: SavedBacktestStrategy[] }> {
  return api("/finance/backtest/strategies", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateBacktestStrategy(
  strategyId: string,
  payload: Record<string, unknown>,
): Promise<{ item: SavedBacktestStrategy; items: SavedBacktestStrategy[] }> {
  return api(`/finance/backtest/strategies/${encodeURIComponent(strategyId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deleteBacktestStrategy(strategyId: string): Promise<void> {
  await api(`/finance/backtest/strategies/${encodeURIComponent(strategyId)}`, {
    method: "DELETE",
  });
}

export async function fetchBacktestRuns(limit = 20): Promise<{ items: BacktestRunHistoryItem[] }> {
  return api(`/finance/backtest/runs?limit=${limit}`);
}

export async function fetchBacktestRunDetail(runId: string): Promise<BacktestRunResult> {
  return api(`/finance/backtest/runs/${encodeURIComponent(runId)}`);
}

export async function fetchBacktestSymbolInspection(params: {
  symbol: string;
  dates: string[];
  strategy: BacktestStrategyConfig;
  trades: BacktestTradeRecord[];
  use_adjusted_prices?: boolean;
}): Promise<BacktestSymbolInspection> {
  return api("/finance/backtest/inspect", {
    method: "POST",
    body: JSON.stringify(params),
  });
}

export function buildBacktestChatSummaryMarkdown(
  strategyName: string,
  result: BacktestRunResult,
): string {
  const s = result.summary;
  const benchName = result.benchmark_label || "Benchmark";
  const freqLabel = formatRebalanceFreqLabel(result.rebalance_freq || result.normalized_config?.rebalance_freq);
  const sign = (v: number) => (v >= 0 ? `+${v.toFixed(2)}` : v.toFixed(2));
  return [
    `### Résultat Backtest — ${strategyName}`,
    `- **Moteur** : \`${result.engine_used}\` · Mode \`${result.mode}\` · Fréquence **${freqLabel}** · Exécution \`${result.execution_timing}\``,
    `- **Univers** : ${result.universe_label} (${result.symbols_count} titre(s)) · Période \`${result.start_date}\` → \`${result.end_date}\``,
    `- **Performance** : **${sign(s.total_return_pct)} %** (CAGR **${sign(s.cagr_pct)} %**) vs ${benchName} **${sign(s.benchmark_return_pct)} %** (Alpha **${sign(s.alpha_pct)} %**)`,
    `- **Risque & Ratios** : Sharpe **${s.sharpe_ratio.toFixed(2)}** · Sortino **${s.sortino_ratio.toFixed(2)}** · Calmar **${s.calmar_ratio.toFixed(2)}** · Max Drawdown **-${s.max_drawdown_pct.toFixed(2)} %** (${s.max_drawdown_days} j)`,
    `- **Activité** : ${s.total_trades} trades clos · Win rate **${s.win_rate_pct.toFixed(1)} %** · Profit factor **${s.profit_factor.toFixed(2)}** · Exposition moy. **${s.exposure_pct.toFixed(1)} %**`,
    "",
    "Peux-tu analyser la robustesse de ce backtest, identifier ses angles morts (régimes de marché, drawdown, concentration) et suggérer des pistes d'amélioration ?",
  ].join("\n");
}
