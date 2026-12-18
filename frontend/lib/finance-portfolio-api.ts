/** Types TypeScript, clients REST et helpers purs pour le Portefeuille Multi-Poches & Optimiseur. */

import { api } from "./api-client";
import type { NextEarningsInfo } from "./api";

export type PortfolioAccountType =
  | "pea"
  | "cto"
  | "assurance_vie"
  | "per"
  | "pee"
  | "compte_bancaire"
  | "autre";
export type PortfolioAssetType = "stock" | "etf" | "fund" | "other";

export const ACCOUNT_TYPE_LABELS: Record<PortfolioAccountType, string> = {
  pea: "PEA",
  cto: "CTO",
  assurance_vie: "Assurance Vie",
  per: "PER",
  pee: "PEE",
  compte_bancaire: "Compte bancaire",
  autre: "Autres",
};

export const MONTH_LABELS_FR: readonly string[] = [
  "Jan",
  "Fév",
  "Mar",
  "Avr",
  "Mai",
  "Juin",
  "Juil",
  "Août",
  "Sep",
  "Oct",
  "Nov",
  "Déc",
];

export type PortfolioMeta = {
  id: string;
  name: string;
  account_type: PortfolioAccountType;
  currency: string;
  cash_balance: number;
  notes: string;
  position: number;
  holdings_count: number;
  value_eur?: number;
  created_at: string | null;
  updated_at: string | null;
};

export type PortfolioHoldingRow = {
  id: string;
  portfolio_id: string;
  portfolio_name: string;
  symbol: string;
  eod_ticker: string;
  yahoo_symbol: string;
  isin: string;
  name: string;
  asset_type: PortfolioAssetType;
  sector: string;
  quantity: number;
  avg_cost: number | null;
  cost_currency: string;
  purchase_date: string | null;
  manual_price: number | null;
  manual_dividend_yield_pct: number | null;
  note: string;
  price: number | null;
  currency: string;
  value_eur: number;
  cost_eur: number | null;
  gain_eur: number | null;
  gain_pct: number | null;
  weight_pct: number;
  change_1d_pct: number | null;
  change_1m_pct: number | null;
  change_3m_pct: number | null;
  change_6m_pct: number | null;
  change_ytd_pct: number | null;
  change_1y_pct: number | null;
  dividend_yield_pct: number | null;
  yield_on_cost_pct: number | null;
  annual_dividend_eur: number;
  div_tier: number | null;
  div_consecutive_growth_years: number | null;
  div_safety_score: number | null;
  div_payments_per_year: number | null;
  div_ex_date: string | null;
  next_earnings?: NextEarningsInfo | null;
  pe_ttm: number | null;
  pe_forward: number | null;
  pb_ratio: number | null;
  ev_ebitda: number | null;
  ev_ebit: number | null;
  fcf_yield_pct: number | null;
  roic_pct: number | null;
  roe_pct: number | null;
  mos_intrinsic_pct: number | null;
  iv_corrected: number | null;
  uncle_stock_score: number | null;
  market_cap_eur: number | null;
};

export type PortfolioBreakdownItem = {
  id: string;
  label: string;
  value_eur: number;
  weight_pct: number;
};

export type PortfolioSnapshotResponse = {
  portfolio_id: string;
  range: string;
  portfolios: PortfolioMeta[];
  summary: {
    total_value_eur: number;
    all_portfolios_total_eur?: number;
    invested_value_eur: number;
    cash_eur: number;
    total_cost_eur: number | null;
    total_gain_eur: number | null;
    total_gain_pct: number | null;
    day_change_eur: number;
    annual_dividend_eur: number;
    monthly_dividend_eur: number;
    dividend_yield_pct: number;
    yield_on_cost_pct: number | null;
    weighted_pe: number | null;
    holdings_count: number;
    volatility_pct: number | null;
    sharpe: number | null;
    max_drawdown_pct: number | null;
  };
  holdings: PortfolioHoldingRow[];
  dividend_calendar: Array<{ month: number; amount_eur: number }>;
  history: Array<{ date: string; value_eur: number; return_pct: number }>;
  breakdowns: {
    by_portfolio: PortfolioBreakdownItem[];
    by_asset_type: PortfolioBreakdownItem[];
    by_sector: PortfolioBreakdownItem[];
    by_currency: PortfolioBreakdownItem[];
  };
};

export type BlackLittermanViewInput = {
  kind: "absolute" | "relative";
  asset: string;
  compare_asset?: string;
  expected_return_pct: number;
  confidence: number;
};

export type PortfolioOptimizeRequest = {
  portfolio_id?: string;
  lookback?: "1y" | "2y" | "3y" | "5y";
  risk_free_rate_pct?: number;
  use_ledoit_wolf?: boolean;
  min_weight_pct?: number;
  max_weight_pct?: number;
  kelly_fraction?: number;
  kelly_normalize?: boolean;
  bl_views?: BlackLittermanViewInput[];
  bl_risk_aversion?: number;
  bl_tau?: number;
  hrp_linkage?: "single" | "ward" | "complete" | "average";
};

export type RebalancingLine = {
  symbol: string;
  name: string;
  current_weight_pct: number;
  target_weight_pct: number;
  delta_weight_pct: number;
  delta_eur: number;
  risk_contribution_pct: number;
};

export type OptimizationMethodResult = {
  id: "current" | "markowitz" | "black_litterman" | "kelly" | "gmv" | "risk_parity" | "hrp";
  label: string;
  family: "reference" | "return_risk" | "risk_only";
  description: string;
  expected_return_pct: number;
  volatility_pct: number;
  sharpe: number;
  max_drawdown_pct: number;
  dividend_yield_pct: number;
  effective_n: number;
  cash_weight_pct: number;
  weights: Record<string, number>;
  rebalancing: RebalancingLine[];
  implied_returns_pct?: Record<string, number>;
  posterior_returns_pct?: Record<string, number>;
  views_applied?: number;
};

export type PortfolioOptimizeResponse = {
  portfolio_id: string;
  lookback: string;
  observations: number;
  date_start: string;
  date_end: string;
  total_eligible_eur: number;
  risk_free_rate_pct: number;
  use_ledoit_wolf: boolean;
  assets: Array<{
    symbol: string;
    name: string;
    value_eur: number;
    annual_return_pct: number;
    annual_volatility_pct: number;
    dividend_yield_pct: number;
  }>;
  excluded_assets: Array<{ symbol: string; name: string; reason: string }>;
  methods: OptimizationMethodResult[];
  efficient_frontier: Array<{ return_pct: number; volatility_pct: number; sharpe: number }>;
  hrp_correlation: {
    symbols: string[];
    matrix: number[][];
  };
};

// ---------------------------------------------------------------------------
// Clients REST
// ---------------------------------------------------------------------------

export async function fetchPortfolioSnapshot(
  portfolioId = "all",
  range = "1y",
  options?: { seedExample?: boolean; signal?: AbortSignal },
): Promise<PortfolioSnapshotResponse> {
  const qs = new URLSearchParams({ portfolio_id: portfolioId, range });
  if (options?.seedExample) qs.set("seed_example", "true");
  return api<PortfolioSnapshotResponse>(`/finance/portfolios/snapshot?${qs.toString()}`, {
    signal: options?.signal,
  });
}

export async function seedExamplePortfolio(): Promise<{
  portfolio?: PortfolioMeta;
  holdings?: PortfolioHoldingRow[];
}> {
  return api("/finance/portfolios/seed-example", { method: "POST" });
}

export async function createPortfolio(payload: {
  name: string;
  account_type: PortfolioAccountType;
  currency?: string;
  cash_balance?: number;
  notes?: string;
}): Promise<PortfolioMeta> {
  return api<PortfolioMeta>("/finance/portfolios", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updatePortfolio(
  portfolioId: string,
  payload: Partial<{
    name: string;
    account_type: PortfolioAccountType;
    currency: string;
    cash_balance: number;
    notes: string;
  }>,
): Promise<PortfolioMeta> {
  return api<PortfolioMeta>(`/finance/portfolios/${encodeURIComponent(portfolioId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deletePortfolio(portfolioId: string): Promise<void> {
  await api<void>(`/finance/portfolios/${encodeURIComponent(portfolioId)}`, {
    method: "DELETE",
  });
}

export async function addPortfolioHolding(
  portfolioId: string,
  payload: {
    symbol?: string;
    isin?: string;
    name?: string;
    asset_type?: PortfolioAssetType;
    quantity: number;
    avg_cost?: number | null;
    cost_currency?: string;
    purchase_date?: string | null;
    manual_price?: number | null;
    manual_dividend_yield_pct?: number | null;
    note?: string;
  },
): Promise<PortfolioHoldingRow> {
  return api<PortfolioHoldingRow>(`/finance/portfolios/${encodeURIComponent(portfolioId)}/holdings`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updatePortfolioHolding(
  holdingId: string,
  payload: Partial<{
    portfolio_id: string;
    symbol: string;
    name: string;
    isin: string;
    asset_type: PortfolioAssetType;
    quantity: number;
    avg_cost: number | null;
    cost_currency: string;
    purchase_date: string | null;
    manual_price: number | null;
    manual_dividend_yield_pct: number | null;
    note: string;
  }>,
): Promise<PortfolioHoldingRow> {
  return api<PortfolioHoldingRow>(`/finance/portfolios/holdings/${encodeURIComponent(holdingId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deletePortfolioHolding(holdingId: string): Promise<void> {
  await api<void>(`/finance/portfolios/holdings/${encodeURIComponent(holdingId)}`, {
    method: "DELETE",
  });
}

export async function syncPortfolioPrices(
  portfolioId = "all",
): Promise<{ refreshed_count: number; refreshed: string[]; errors: string[] }> {
  const qs = new URLSearchParams({ portfolio_id: portfolioId });
  return api<{ refreshed_count: number; refreshed: string[]; errors: string[] }>(
    `/finance/portfolios/sync-prices?${qs.toString()}`,
    { method: "POST" },
  );
}

export async function optimizePortfolio(
  payload: PortfolioOptimizeRequest,
): Promise<PortfolioOptimizeResponse> {
  return api<PortfolioOptimizeResponse>("/finance/portfolios/optimize", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

// ---------------------------------------------------------------------------
// Helpers purs (testables sous Node)
// ---------------------------------------------------------------------------

export function parseFrenchNumber(raw: string): number | null {
  const cleaned = raw.replace(/\s+/g, "").replace(",", ".").trim();
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

export function formatRebalancingCsv(methodLabel: string, lines: RebalancingLine[]): string {
  const header = "Methode;Symbole;Nom;Poids_Actuel_Pct;Poids_Cible_Pct;Ecart_Pct;Action_EUR;Contribution_Risque_Pct";
  const rows = lines.map(
    l =>
      `${methodLabel};${l.symbol};${l.name.replace(/;/g, ",")};${l.current_weight_pct.toFixed(2)};${l.target_weight_pct.toFixed(2)};${l.delta_weight_pct.toFixed(2)};${l.delta_eur.toFixed(2)};${l.risk_contribution_pct.toFixed(2)}`,
  );
  return [header, ...rows].join("\n");
}


// ---------------------------------------------------------------------------
// Agent Conseiller Dividendes & Simulateur de Placement des Liquidités
// ---------------------------------------------------------------------------

export type ValuationVerdict = "bon_prix" | "prix_juste" | "trop_chere" | "piege_potentiel";

export type AdvisorCashPocket = {
  id: string;
  name: string;
  account_type: PortfolioAccountType;
  cash_eur: number;
};

export type AdvisorCandidate = {
  symbol: string;
  eod_ticker: string;
  name: string;
  sector: string;
  currency: string;
  price: number | null;
  price_eur: number | null;
  pea_eligible: boolean;
  already_held: boolean;
  current_sector_weight_pct: number;
  diversifies_portfolio: boolean;
  dividend_yield_pct: number;
  div_safety_score: number | null;
  div_consecutive_growth_years: number;
  div_tier: number;
  div_cagr_5y_pct: number | null;
  chowder_score: number | null;
  fcf_payout_pct: number | null;
  div_payments_per_year: number | null;
  pe_ttm: number | null;
  pe_forward: number | null;
  mos_intrinsic_pct: number | null;
  iv_corrected: number | null;
  rsi_14: number | null;
  sma200: number | null;
  verdict: ValuationVerdict;
  label: string;
  reason: string;
  target_buy_price: number | null;
  attractiveness_score: number;
  rank_score: number;
};

export type AdvisorAllocationLine = {
  symbol: string;
  pocket_id: string;
  amount_eur: number;
  rationale?: string;
};

export type PortfolioSimulationResult = {
  deployed_eur: number;
  extra_capital_simulated_eur: number;
  cash_before_eur: number;
  cash_after_eur: number;
  annual_dividend_before_eur: number;
  annual_dividend_after_eur: number;
  delta_annual_dividend_eur: number;
  monthly_dividend_before_eur: number;
  monthly_dividend_after_eur: number;
  delta_monthly_dividend_eur: number;
  yield_before_pct: number;
  yield_after_pct: number;
  weighted_pe_before: number | null;
  weighted_pe_after: number | null;
  calendar_comparison: Array<{
    month: number;
    before_eur: number;
    added_eur: number;
    after_eur: number;
  }>;
  projections: {
    assumed_div_cagr_pct: number;
    year_5_no_drip_eur: number;
    year_5_with_drip_eur: number;
    year_10_no_drip_eur: number;
    year_10_with_drip_eur: number;
  };
  sector_breakdown_selection?: Array<{
    sector: string;
    amount_eur: number;
    share_pct: number;
    lines_count: number;
  }>;
  sector_breakdown_after?: Array<{
    sector: string;
    before_pct: number;
    after_eur: number;
    after_pct: number;
  }>;
  lines: Array<{
    symbol: string;
    name: string;
    sector?: string;
    pocket_id: string;
    amount_eur: number;
    price_eur: number | null;
    estimated_shares: number | null;
    dividend_yield_pct: number;
    added_annual_dividend_eur: number;
    pe_ttm: number | null;
  }>;
};

export type AdvisorScenario = {
  id: string;
  title: string;
  description: string;
  allocations: AdvisorAllocationLine[];
  simulation: PortfolioSimulationResult;
};

export type PortfolioAdvisorOverviewResponse = {
  portfolio_id: string;
  pea_only: boolean;
  total_cash_eur: number;
  deploy_pct: number;
  target_budget_eur: number;
  diversification?: {
    max_per_sector: number;
    target_lines: number;
    exclude_overweight_sectors: boolean;
    overweight_sectors: Array<{ sector: string; weight_pct: number }>;
  };
  cash_pockets: AdvisorCashPocket[];
  candidates: AdvisorCandidate[];
  scenarios: AdvisorScenario[];
};

export type AdvisorAiResponse = {
  model: string;
  markdown: string;
  proposed_allocations: AdvisorAllocationLine[];
  simulation: PortfolioSimulationResult;
};

export async function fetchPortfolioAdvisorOverview(params: {
  portfolioId?: string;
  deployPct?: number;
  customBudgetEur?: number | null;
  peaOnly?: boolean | null;
  maxPerSector?: number;
  targetLines?: number;
  excludeOverweightSectors?: boolean;
}): Promise<PortfolioAdvisorOverviewResponse> {
  const qs = new URLSearchParams({
    portfolio_id: params.portfolioId || "all",
    deploy_pct: String(params.deployPct ?? 60),
    max_per_sector: String(params.maxPerSector ?? 1),
    target_lines: String(params.targetLines ?? 5),
    exclude_overweight_sectors: params.excludeOverweightSectors === false ? "false" : "true",
  });
  if (params.customBudgetEur != null && params.customBudgetEur > 0) {
    qs.set("custom_budget_eur", String(params.customBudgetEur));
  }
  if (params.peaOnly != null) {
    qs.set("pea_only", params.peaOnly ? "true" : "false");
  }
  return api<PortfolioAdvisorOverviewResponse>(`/finance/portfolios/advisor/overview?${qs.toString()}`);
}

export async function simulatePortfolioAllocation(
  portfolioId: string,
  allocations: AdvisorAllocationLine[],
): Promise<PortfolioSimulationResult> {
  return api<PortfolioSimulationResult>("/finance/portfolios/advisor/simulate", {
    method: "POST",
    body: JSON.stringify({ portfolio_id: portfolioId, allocations }),
  });
}

export async function applyPortfolioSimulation(
  portfolioId: string,
  allocations: AdvisorAllocationLine[],
): Promise<{ applied_count: number; total_debited_eur: number }> {
  return api<{ applied_count: number; total_debited_eur: number }>("/finance/portfolios/advisor/apply", {
    method: "POST",
    body: JSON.stringify({ portfolio_id: portfolioId, allocations }),
  });
}

export async function askPortfolioAdvisor(payload: {
  portfolio_id?: string;
  deploy_pct?: number;
  custom_budget_eur?: number | null;
  pea_only?: boolean | null;
  max_per_sector?: number;
  target_lines?: number;
  exclude_overweight_sectors?: boolean;
  focus_goal?: string;
  question?: string;
  model?: string | null;
}): Promise<AdvisorAiResponse> {
  return api<AdvisorAiResponse>("/finance/portfolios/advisor/ask", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function computeInstantAllocationPreview(
  allocations: Record<string, number>,
  candidatesBySymbol: Record<string, { dividend_yield_pct: number; price_eur: number | null; sector?: string }>,
): {
  totalDeployedEur: number;
  addedAnnualDivEur: number;
  addedMonthlyDivEur: number;
  sectorBreakdown: Array<{ sector: string; amountEur: number; sharePct: number; linesCount: number }>;
} {
  let totalDeployedEur = 0;
  let addedAnnualDivEur = 0;
  const bySec: Record<string, { amountEur: number; linesCount: number }> = {};
  for (const [sym, amt] of Object.entries(allocations)) {
    if (!Number.isFinite(amt) || amt <= 0) continue;
    totalDeployedEur += amt;
    const cand = candidatesBySymbol[sym];
    if (cand && Number.isFinite(cand.dividend_yield_pct) && cand.dividend_yield_pct > 0) {
      addedAnnualDivEur += amt * (cand.dividend_yield_pct / 100);
    }
    const secName = cand?.sector || "Autre";
    const cur = bySec[secName] || { amountEur: 0, linesCount: 0 };
    cur.amountEur += amt;
    cur.linesCount += 1;
    bySec[secName] = cur;
  }
  const sectorBreakdown = Object.entries(bySec)
    .map(([sector, v]) => ({
      sector,
      amountEur: Math.round(v.amountEur * 100) / 100,
      sharePct: totalDeployedEur > 0 ? Math.round((v.amountEur / totalDeployedEur) * 1000) / 10 : 0,
      linesCount: v.linesCount,
    }))
    .sort((a, b) => b.amountEur - a.amountEur);

  return {
    totalDeployedEur: Math.round(totalDeployedEur * 100) / 100,
    addedAnnualDivEur: Math.round(addedAnnualDivEur * 100) / 100,
    addedMonthlyDivEur: Math.round((addedAnnualDivEur / 12) * 100) / 100,
    sectorBreakdown,
  };
}


// ---------------------------------------------------------------------------
// Générateur de Portefeuilles sur Mesure (Domaines %, Zones %, Critères)
// ---------------------------------------------------------------------------

export type BuilderDimensionMeta = {
  id: string;
  label: string;
  available_count: number;
  current_pct?: number;
};

export type BuilderCriterionMeta = {
  id: string;
  label: string;
  category: string;
  description: string;
};

export type BuilderDividendProfileMeta = {
  id: string;
  label: string;
  description: string;
};

export type BuilderTemplateMeta = {
  id: string;
  name: string;
  description: string;
  pea_only: boolean;
  target_lines: number;
  sector_weights: Record<string, number>;
  zone_weights: Record<string, number>;
  criteria_weights: Record<string, number>;
};

export type PortfolioBuilderCatalogResponse = {
  sectors: BuilderDimensionMeta[];
  zones: BuilderDimensionMeta[];
  criteria_categories: Array<{ id: string; label: string }>;
  criteria: BuilderCriterionMeta[];
  dividend_profiles?: BuilderDividendProfileMeta[];
  dividend_universes?: Array<{
    id: string;
    label: string;
    total: number;
    cached_with_fundamentals: number;
    missing_count: number;
  }>;
  templates: BuilderTemplateMeta[];
  portfolios: PortfolioMeta[];
  current_summary?: PortfolioSnapshotResponse["summary"];
};

export type PortfolioBuilderComparisonItem = {
  id: string;
  label: string;
  target_pct: number;
  achieved_pct: number;
  delta_pct: number;
};

export type BuilderDividendPolicy = "any" | "dividend" | "no_dividend";

export type PortfolioBuilderLine = {
  symbol: string;
  eod_ticker: string;
  name: string;
  sector_id: string;
  sector_label: string;
  zone_id: string;
  zone_label: string;
  country: string;
  pea_eligible: boolean;
  suggested_pocket_id: string;
  currency: string;
  price: number;
  price_eur: number;
  weight_pct: number;
  amount_eur: number;
  estimated_shares: number;
  composite_score: number;
  match_badges: string[];
  pe_ttm: number | null;
  roic_pct: number | null;
  mos_intrinsic_pct: number | null;
  uncle_stock_score?: number | null;
  ih_score?: number | null;
  piotroski_f?: number | null;
  quality_score?: number | null;
  financial_health_score?: number | null;
  value_score?: number | null;
  dividend_yield_pct: number;
  annual_dividend_eur: number;
  div_safety_score?: number | null;
  div_consecutive_growth_years?: number;
  chowder_score?: number | null;
  verdict?: string;
};

export type PortfolioBuilderGenerateResponse = {
  expand_existing?: boolean;
  summary: {
    total_capital_eur: number;
    lines_count: number;
    distinct_sectors: number;
    distinct_zones: number;
    eligible_universe_count?: number;
    annual_dividend_eur: number;
    monthly_dividend_eur: number;
    dividend_yield_pct: number;
    target_dividend_yield_pct?: number | null;
    weighted_pe: number | null;
    weighted_roic_pct: number | null;
    weighted_mos_pct: number | null;
    weighted_uncle_score?: number | null;
    weighted_ih_score?: number | null;
    weighted_piotroski_f?: number | null;
    weighted_quality_score?: number | null;
    weighted_financial_health_score?: number | null;
    avg_composite_score: number;
  };
  sector_comparison: PortfolioBuilderComparisonItem[];
  zone_comparison: PortfolioBuilderComparisonItem[];
  dividend_calendar: Array<{ month: number; amount_eur: number }>;
  before_after_simulation?: PortfolioSimulationResult;
  lines: PortfolioBuilderLine[];
  warnings: string[];
};

export type PortfolioBuilderPreviewCountRequest = {
  pea_only?: boolean;
  exclude_held?: boolean;
  exclude_symbols?: string[];
  dividend_policy?: BuilderDividendPolicy;
  no_dividend_strict?: boolean;
  target_dividend_yield_pct?: number | null;
  dividend_profile?: string;
  min_dividend_yield_pct?: number | null;
  min_safety_score?: number | null;
  min_growth_streak_years?: number | null;
  min_chowder_score?: number | null;
  max_fcf_payout_pct?: number | null;
  payment_frequency?: number | null;
  min_uncle_score?: number | null;
  min_ih_score?: number | null;
  min_piotroski_f?: number | null;
  min_quality_score?: number | null;
  min_financial_health_score?: number | null;
  min_value_score?: number | null;
  min_mos_pct?: number | null;
  max_pe_ttm?: number | null;
};

export type PortfolioBuilderPreviewCountResponse = {
  eligible_count: number;
  total_universe_count: number;
  by_zone: Record<string, number>;
  by_simple_zone: Record<string, number>;
  by_sector: Record<string, number>;
};

export async function fetchPortfolioBuilderCatalog(): Promise<PortfolioBuilderCatalogResponse> {
  return api<PortfolioBuilderCatalogResponse>("/finance/portfolios/builder/catalog");
}

export async function previewPortfolioBuilderCount(
  payload: PortfolioBuilderPreviewCountRequest,
  options?: { signal?: AbortSignal },
): Promise<PortfolioBuilderPreviewCountResponse> {
  return api<PortfolioBuilderPreviewCountResponse>("/finance/portfolios/builder/preview-count", {
    method: "POST",
    body: JSON.stringify(payload),
    signal: options?.signal,
  });
}

export async function generateCustomPortfolio(
  payload: PortfolioBuilderPreviewCountRequest & {
    portfolio_id?: string;
    expand_existing?: boolean;
    total_capital_eur: number;
    target_lines: number;
    max_per_sector?: number;
    pea_only: boolean;
    exclude_held: boolean;
    max_single_stock_pct: number;
    sector_weights: Record<string, number>;
    zone_weights: Record<string, number>;
    criteria_weights: Record<string, number>;
  },
): Promise<PortfolioBuilderGenerateResponse> {
  return api<PortfolioBuilderGenerateResponse>("/finance/portfolios/builder/generate", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export type StrategistChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export type StrategistQuickReply = {
  label: string;
  prompt: string;
};

export type StrategistProposedAllocation = {
  symbol: string;
  pocket_id: string;
  amount_eur: number;
  rationale: string;
  buy_zone?: string;
};

export type StrategistChatResponse = {
  model: string;
  markdown: string;
  quick_replies: StrategistQuickReply[];
  tool_badges: string[];
  consulted_symbols: string[];
  proposed_allocations: StrategistProposedAllocation[];
  simulation: PortfolioSimulationResult | null;
};

export async function chatPortfolioStrategist(
  payload: {
    portfolio_id?: string;
    model?: string | null;
    messages: StrategistChatMessage[];
  },
  options?: { signal?: AbortSignal },
): Promise<StrategistChatResponse> {
  return api<StrategistChatResponse>("/finance/portfolios/strategist/chat", {
    method: "POST",
    body: JSON.stringify(payload),
    signal: options?.signal,
  });
}

export async function applyGeneratedPortfolio(payload: {
  mode: "new_pocket" | "existing_pockets";
  pocket_name: string;
  account_type: PortfolioAccountType;
  target_pocket_id?: string | null;
  lines: Array<{ symbol: string; amount_eur: number; pocket_id?: string | null }>;
}): Promise<{
  portfolio_id: string;
  portfolio_name?: string;
  created_pocket: boolean;
  applied_count: number;
  total_debited_eur: number;
}> {
  return api("/finance/portfolios/builder/apply", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function rebalancePercentageMap(weights: Record<string, number>): Record<string, number> {
  let sum = 0;
  for (const [, v] of Object.entries(weights)) {
    if (Number.isFinite(v) && v > 0) sum += v;
  }
  if (sum <= 0) return { ...weights };
  const next: Record<string, number> = {};
  for (const [k, v] of Object.entries(weights)) {
    next[k] = v > 0 ? Math.round((v / sum) * 1000) / 10 : 0;
  }
  return next;
}

// ---------------------------------------------------------------------------
// Import de portefeuille par captures d'écran (Vision IA)
// ---------------------------------------------------------------------------

export type ScreenshotResolutionStatus = "matched" | "ambiguous" | "unresolved";

export type ScreenshotExtractedHolding = {
  symbol: string;
  isin: string;
  name: string;
  asset_type: PortfolioAssetType | "crypto";
  quantity: number;
  avg_cost: number | null;
  cost_currency: string;
  exchange: string;
  resolution_status: ScreenshotResolutionStatus;
  confidence: "high" | "medium" | "low";
  already_in_pocket: boolean;
  estimated_avg_cost: boolean;
  eod_current_price?: number | null;
  detected_market_price?: number | null;
  price_gap_pct?: number | null;
  price_warning?: string | null;
  raw_label: string;
  note: string;
};

export type PortfolioImportSourceSummary = {
  label: string;
  kind: string;
  holdings_count: number;
};

export type ScreenshotAnalyzeResponse = {
  items: ScreenshotExtractedHolding[];
  detected_account_type: PortfolioAccountType | null;
  detected_account_name: string | null;
  detected_cash_balance: number | null;
  detected_cash_currency: string;
  warnings: string[];
  files_analyzed: number;
  sources_summary?: PortfolioImportSourceSummary[];
};

export type BulkHoldingImportItem = {
  symbol: string;
  isin: string;
  name: string;
  asset_type: string;
  quantity: number;
  avg_cost: number | null;
  cost_currency: string;
  manual_price?: number | null;
  note?: string;
};

export async function analyzePortfolioScreenshots(
  files: File[],
  portfolioId = "",
  signal?: AbortSignal,
  rawText = "",
): Promise<ScreenshotAnalyzeResponse> {
  const form = new FormData();
  for (const file of files) {
    form.append("files", file, file.name || "fichier");
  }
  const cleanText = rawText.trim();
  if (cleanText) {
    form.append("raw_text", cleanText);
  }
  if (portfolioId && portfolioId !== "all") {
    form.append("portfolio_id", portfolioId);
  }
  return api<ScreenshotAnalyzeResponse>("/finance/portfolios/import-screenshot/analyze", {
    method: "POST",
    body: form,
    signal,
  });
}

export async function bulkImportPortfolioHoldings(
  portfolioId: string,
  payload: {
    mode: "merge" | "replace";
    update_cash_balance?: number | null;
    items: BulkHoldingImportItem[];
  },
): Promise<{
  portfolio_id: string;
  mode: string;
  imported_count: number;
  updated_count: number;
}> {
  return api(`/finance/portfolios/${encodeURIComponent(portfolioId)}/holdings/bulk`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

// ---------------------------------------------------------------------------
// Sauvegarde (Export JSON) & Restauration complète des portefeuilles (hors-ligne)
// ---------------------------------------------------------------------------

export type PortfolioJsonImportResult = {
  mode: "merge" | "replace";
  portfolios_created: number;
  portfolios_updated: number;
  holdings_created: number;
  holdings_updated: number;
  first_portfolio_id: string;
};

export async function downloadPortfoliosJson(portfolioId = "all"): Promise<{ filename: string }> {
  const qs = new URLSearchParams({ portfolio_id: portfolioId || "all" });
  const res = await fetch(`/api/finance/portfolios/export?${qs.toString()}`, {
    method: "GET",
    cache: "no-store",
  });
  if (!res.ok) {
    let detail = `Échec du téléchargement de la sauvegarde (${res.status}).`;
    try {
      const body = await res.json();
      if (typeof body?.detail === "string") detail = body.detail;
    } catch {
      /* ignore */
    }
    throw new Error(detail);
  }
  const cd = res.headers.get("content-disposition") || "";
  const match = cd.match(/filename="?([^";]+)"?/i);
  const today = new Date().toISOString().slice(0, 10);
  const filename = match?.[1] || `clair-portefeuilles-${today}.json`;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
  return { filename };
}

export async function importPortfoliosJson(
  data: Record<string, unknown> | Array<Record<string, unknown>>,
  mode: "merge" | "replace" = "merge",
): Promise<PortfolioJsonImportResult> {
  return api<PortfolioJsonImportResult>("/finance/portfolios/import-json", {
    method: "POST",
    body: JSON.stringify({ mode, data }),
  });
}
