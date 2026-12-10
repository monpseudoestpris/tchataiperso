/**
 * Moteur pur de projection des données fondamentales et de leurs évolutions (% YoY, CAGR,
 * TTM, multiples de valorisation dynamiques P/E · P/S · P/FCF et surprises BPA) sur une
 * série de barres boursières OHLCV.
 */

import type {
  AnnualComputedHistoryResponse,
  EarningsHistoryRow,
  EodBar,
  FinancialStatements,
  StatementPeriod,
  StatementRow,
} from "./api";
import { getBucketKey, type BarInterval } from "./bar-aggregation";

export type FundamentalFamily =
  | "income"
  | "cashflow"
  | "balance"
  | "ratios"
  | "valuation"
  | "intrinsic"
  | "scores"
  | "earnings";

export type FundamentalPeriodMode = "annual" | "quarterly" | "ttm";
export type FundamentalDisplayMode = "value" | "yoy" | "combined" | "margin_of_safety";
export type FundamentalPlacement = "pane" | "overlay";
export type FundamentalUnit = "currency" | "price" | "eps" | "pct" | "ratio" | "shares" | "score";
export type FundamentalMetricKind =
  | "flow"
  | "stock"
  | "ratio"
  | "valuation"
  | "intrinsic"
  | "score"
  | "earnings";

export type ScoreGuideThreshold = {
  value: number;
  label: string;
  tone: "good" | "bad" | "neutral";
};

export type FundamentalMetricDef = {
  id: string;
  label: string;
  shortLabel: string;
  family: FundamentalFamily;
  unit: FundamentalUnit;
  kind: FundamentalMetricKind;
  defaultDisplayMode: FundamentalDisplayMode;
  defaultPlacement?: FundamentalPlacement;
  supportsYoy: boolean;
  scoreMax?: number;
  guideThresholds?: readonly ScoreGuideThreshold[];
  keywords: string;
};

export type FundamentalOverlayConfig = {
  metricId: string;
  period: FundamentalPeriodMode;
  displayMode: FundamentalDisplayMode;
  placement: FundamentalPlacement;
  color: string;
};

export type FundamentalPreset = {
  id: string;
  label: string;
  description: string;
  configs: FundamentalOverlayConfig[];
};

export type FundamentalPoint = {
  date: string;
  periodLabel: string;
  value: number;
  yoyPct: number | null;
};

export type WindowEvolutionSummary = {
  firstValue: number | null;
  lastValue: number | null;
  firstLabel: string | null;
  lastLabel: string | null;
  totalChangePct: number | null;
  cagrPct: number | null;
  latestYoyPct: number | null;
  latestMarginOfSafetyPct?: number | null;
  periodCount: number;
  effectivePeriod: FundamentalPeriodMode;
};

export type ProjectedDiscreteBarPoint = {
  barIndex: number;
  barDate: string;
  fiscalDate: string;
  periodLabel: string;
  value: number;
  yoyPct: number | null;
};

export type ProjectedStepBarPoint = {
  barIndex: number;
  barDate: string;
  fiscalDate: string;
  periodLabel: string;
  value: number;
  yoyPct: number | null;
  marginOfSafetyPct?: number | null;
};

export type ProjectedFundamentalSeries = {
  config: FundamentalOverlayConfig;
  def: FundamentalMetricDef;
  currency: string;
  effectivePeriod: FundamentalPeriodMode;
  discretePoints: ProjectedDiscreteBarPoint[];
  stepPoints: ProjectedStepBarPoint[];
  summary: WindowEvolutionSummary;
};

export type ProjectedEarningsSurprise = {
  barIndex: number;
  barDate: string;
  reportDate: string;
  fiscalDate: string;
  epsActual: number | null;
  epsEstimate: number | null;
  epsDifference: number | null;
  surprisePct: number | null;
  currency: string;
};

export const FUNDAMENTAL_PALETTE = [
  "#3b82f6",
  "#8b5cf6",
  "#f59e0b",
  "#06b6d4",
  "#ec4899",
  "#14b8a6",
  "#f97316",
  "#6366f1",
] as const;

export const FUNDAMENTAL_FAMILY_LABELS: Record<FundamentalFamily, string> = {
  income: "Compte de résultat",
  cashflow: "Flux de trésorerie",
  balance: "Bilan",
  ratios: "Marges & Ratios",
  valuation: "Valorisation dynamique",
  intrinsic: "Valorisations intrinsèques",
  scores: "Scores historiques",
  earnings: "Surprises BPA",
};

export const FUNDAMENTAL_METRIC_CATALOG: readonly FundamentalMetricDef[] = [
  // Compte de résultat
  { id: "TotalRevenue", label: "Chiffre d'affaires", shortLabel: "CA", family: "income", unit: "currency", kind: "flow", defaultDisplayMode: "combined", supportsYoy: true, keywords: "ca chiffre affaires revenue ventes sales croissance" },
  { id: "GrossProfit", label: "Marge brute (montant)", shortLabel: "M. brute", family: "income", unit: "currency", kind: "flow", defaultDisplayMode: "combined", supportsYoy: true, keywords: "marge brute gross profit" },
  { id: "OperatingIncome", label: "Résultat d'exploitation", shortLabel: "Rés. opé.", family: "income", unit: "currency", kind: "flow", defaultDisplayMode: "combined", supportsYoy: true, keywords: "resultat exploitation ebit operating income" },
  { id: "EBITDA", label: "EBITDA", shortLabel: "EBITDA", family: "income", unit: "currency", kind: "flow", defaultDisplayMode: "combined", supportsYoy: true, keywords: "ebitda" },
  { id: "NetIncome", label: "Résultat net", shortLabel: "Rés. net", family: "income", unit: "currency", kind: "flow", defaultDisplayMode: "combined", supportsYoy: true, keywords: "resultat net benefice profit net income" },
  { id: "DilutedEPS", label: "BPA dilué (EPS)", shortLabel: "BPA", family: "income", unit: "eps", kind: "flow", defaultDisplayMode: "combined", supportsYoy: true, keywords: "bpa eps benefice par action diluted" },

  // Flux de trésorerie
  { id: "FreeCashFlow", label: "Free Cash Flow (FCF)", shortLabel: "FCF", family: "cashflow", unit: "currency", kind: "flow", defaultDisplayMode: "combined", supportsYoy: true, keywords: "fcf free cash flow tresorerie libre" },
  { id: "OperatingCashFlow", label: "Flux d'exploitation (OCF)", shortLabel: "OCF", family: "cashflow", unit: "currency", kind: "flow", defaultDisplayMode: "value", supportsYoy: true, keywords: "ocf operating cash flow exploitation" },
  { id: "CapitalExpenditure", label: "Investissements (CAPEX)", shortLabel: "CAPEX", family: "cashflow", unit: "currency", kind: "flow", defaultDisplayMode: "value", supportsYoy: true, keywords: "capex investissements" },
  { id: "CashDividendsPaid", label: "Dividendes versés", shortLabel: "Div. versés", family: "cashflow", unit: "currency", kind: "flow", defaultDisplayMode: "value", supportsYoy: true, keywords: "dividendes verses cash paid" },
  { id: "RepurchaseOfCapitalStock", label: "Rachats d'actions", shortLabel: "Rachats", family: "cashflow", unit: "currency", kind: "flow", defaultDisplayMode: "value", supportsYoy: true, keywords: "rachats actions buybacks repurchase" },

  // Bilan
  { id: "CashAndCashEquivalents", label: "Trésorerie & équivalents", shortLabel: "Cash", family: "balance", unit: "currency", kind: "stock", defaultDisplayMode: "value", supportsYoy: true, keywords: "tresorerie cash equivalents" },
  { id: "TotalDebt", label: "Dette totale", shortLabel: "Dette", family: "balance", unit: "currency", kind: "stock", defaultDisplayMode: "value", supportsYoy: true, keywords: "dette totale debt" },
  { id: "NetDebt", label: "Dette nette", shortLabel: "Dette nette", family: "balance", unit: "currency", kind: "stock", defaultDisplayMode: "value", supportsYoy: true, keywords: "dette nette net debt" },
  { id: "StockholdersEquity", label: "Capitaux propres", shortLabel: "Cap. propres", family: "balance", unit: "currency", kind: "stock", defaultDisplayMode: "value", supportsYoy: true, keywords: "capitaux propres equity fonds propres" },
  { id: "CommonStockSharesOutstanding", label: "Actions en circulation", shortLabel: "Actions", family: "balance", unit: "shares", kind: "stock", defaultDisplayMode: "value", supportsYoy: true, keywords: "actions circulation shares dilution" },

  // Marges & Ratios
  { id: "gross_margin", label: "Marge brute (%)", shortLabel: "M. brute %", family: "ratios", unit: "pct", kind: "ratio", defaultDisplayMode: "value", supportsYoy: false, keywords: "marge brute pct gross margin" },
  { id: "operating_margin", label: "Marge opérationnelle (%)", shortLabel: "M. opé. %", family: "ratios", unit: "pct", kind: "ratio", defaultDisplayMode: "value", supportsYoy: false, keywords: "marge operationnelle operating margin" },
  { id: "ebitda_margin", label: "Marge EBITDA (%)", shortLabel: "M. EBITDA %", family: "ratios", unit: "pct", kind: "ratio", defaultDisplayMode: "value", supportsYoy: false, keywords: "marge ebitda margin" },
  { id: "net_margin", label: "Marge nette (%)", shortLabel: "M. nette %", family: "ratios", unit: "pct", kind: "ratio", defaultDisplayMode: "value", supportsYoy: false, keywords: "marge nette net margin" },
  { id: "fcf_margin", label: "Marge FCF (%)", shortLabel: "M. FCF %", family: "ratios", unit: "pct", kind: "ratio", defaultDisplayMode: "value", supportsYoy: false, keywords: "marge fcf cash margin" },
  { id: "roe", label: "ROE (%)", shortLabel: "ROE", family: "ratios", unit: "pct", kind: "ratio", defaultDisplayMode: "value", supportsYoy: false, keywords: "roe rentabilite capitaux propres" },
  { id: "roa", label: "ROA (%)", shortLabel: "ROA", family: "ratios", unit: "pct", kind: "ratio", defaultDisplayMode: "value", supportsYoy: false, keywords: "roa rentabilite actifs" },
  { id: "debt_to_equity", label: "Dette / Capitaux propres", shortLabel: "Dette/CP", family: "ratios", unit: "ratio", kind: "ratio", defaultDisplayMode: "value", supportsYoy: false, keywords: "dette capitaux propres gearing leverage" },
  { id: "net_debt_to_ebitda", label: "Dette nette / EBITDA", shortLabel: "DN/EBITDA", family: "ratios", unit: "ratio", kind: "ratio", defaultDisplayMode: "value", supportsYoy: false, keywords: "dette nette ebitda levier" },

  // Valorisation dynamique
  { id: "val_pe", label: "P/E historique (Cours / BPA)", shortLabel: "P/E", family: "valuation", unit: "ratio", kind: "valuation", defaultDisplayMode: "value", supportsYoy: false, keywords: "pe per price earnings valorisation multiple" },
  { id: "val_ps", label: "P/S historique (Cap. / CA)", shortLabel: "P/S", family: "valuation", unit: "ratio", kind: "valuation", defaultDisplayMode: "value", supportsYoy: false, keywords: "ps price sales chiffre affaires valorisation" },
  { id: "val_pfcf", label: "P/FCF historique (Cap. / FCF)", shortLabel: "P/FCF", family: "valuation", unit: "ratio", kind: "valuation", defaultDisplayMode: "value", supportsYoy: false, keywords: "pfcf price free cash flow valorisation" },
  { id: "val_fcf_yield", label: "FCF Yield historique (%)", shortLabel: "FCF Yield", family: "valuation", unit: "pct", kind: "valuation", defaultDisplayMode: "value", supportsYoy: false, keywords: "fcf yield rendement cash flow valorisation" },

  // Valorisations intrinsèques (en devise/action, superposées sur le cours par défaut)
  { id: "iv_summary_unclestock", label: "VI Moyenne Pondérée (Uncle Stock)", shortLabel: "VI Uncle Stock", family: "intrinsic", unit: "price", kind: "intrinsic", defaultDisplayMode: "value", defaultPlacement: "overlay", supportsYoy: true, keywords: "vi valeur intrinseque moyenne ponderee uncle stock synthese fair value valorisation" },
  { id: "iv_summary_corrected", label: "VI Moyenne Pondérée (Indépendante)", shortLabel: "VI Moy.", family: "intrinsic", unit: "price", kind: "intrinsic", defaultDisplayMode: "value", defaultPlacement: "overlay", supportsYoy: true, keywords: "vi valeur intrinseque moyenne independante corrigee synthese fair value valorisation" },
  { id: "iv_buffett", label: "Valeur Intrinsèque Buffett", shortLabel: "Buffett", family: "intrinsic", unit: "price", kind: "intrinsic", defaultDisplayMode: "value", defaultPlacement: "overlay", supportsYoy: true, keywords: "buffett warren valeur intrinseque ddm book value valorisation" },
  { id: "iv_lynch", label: "Valeur Intrinsèque Peter Lynch", shortLabel: "Lynch", family: "intrinsic", unit: "price", kind: "intrinsic", defaultDisplayMode: "value", defaultPlacement: "overlay", supportsYoy: true, keywords: "lynch peter valeur intrinseque peg croissance valorisation" },
  { id: "iv_adjusted_lynch", label: "Peter Lynch Ajusté", shortLabel: "Lynch Aj.", family: "intrinsic", unit: "price", kind: "intrinsic", defaultDisplayMode: "value", defaultPlacement: "overlay", supportsYoy: true, keywords: "lynch ajuste peter valeur intrinseque valorisation" },
  { id: "iv_graham_formula", label: "Formule de Benjamin Graham", shortLabel: "Graham F.", family: "intrinsic", unit: "price", kind: "intrinsic", defaultDisplayMode: "value", defaultPlacement: "overlay", supportsYoy: true, keywords: "graham benjamin formule valeur intrinseque valorisation" },
  { id: "iv_graham_number", label: "Nombre de Graham (Graham Number)", shortLabel: "Graham N.", family: "intrinsic", unit: "price", kind: "intrinsic", defaultDisplayMode: "value", defaultPlacement: "overlay", supportsYoy: true, keywords: "graham number nombre benjamin valeur intrinseque actif net" },
  { id: "iv_dcf_fcf", label: "DCF FCF (Unlevered)", shortLabel: "DCF FCF", family: "intrinsic", unit: "price", kind: "intrinsic", defaultDisplayMode: "value", defaultPlacement: "overlay", supportsYoy: true, keywords: "dcf fcf discounted cash flow actualisation valorisation" },
  { id: "iv_dcf_fcf_no_growth", label: "DCF FCF (Sans croissance)", shortLabel: "DCF 0%", family: "intrinsic", unit: "price", kind: "intrinsic", defaultDisplayMode: "value", defaultPlacement: "overlay", supportsYoy: true, keywords: "dcf fcf no growth sans croissance conservateur" },
  { id: "iv_dcf_oe", label: "DCF Owner Earnings (Buffett OE)", shortLabel: "DCF OE", family: "intrinsic", unit: "price", kind: "intrinsic", defaultDisplayMode: "value", defaultPlacement: "overlay", supportsYoy: true, keywords: "dcf oe owner earnings buffett cash flow" },
  { id: "iv_dcf_oe_regression", label: "DCF OE Régression (Conservateur)", shortLabel: "DCF OE Rég.", family: "intrinsic", unit: "price", kind: "intrinsic", defaultDisplayMode: "value", defaultPlacement: "overlay", supportsYoy: true, keywords: "dcf oe regression conservateur owner earnings" },
  { id: "iv_epv", label: "Earnings Power Value (EPV Greenwald)", shortLabel: "EPV", family: "intrinsic", unit: "price", kind: "intrinsic", defaultDisplayMode: "value", defaultPlacement: "overlay", supportsYoy: true, keywords: "epv greenwald earnings power value capacite beneficiaire" },
  { id: "iv_residual_income", label: "Residual Income Model", shortLabel: "Res. Inc.", family: "intrinsic", unit: "price", kind: "intrinsic", defaultDisplayMode: "value", defaultPlacement: "overlay", supportsYoy: true, keywords: "residual income revenu residuel valorisation" },
  { id: "iv_value_driver", label: "Value Driver (McKinsey)", shortLabel: "McKinsey", family: "intrinsic", unit: "price", kind: "intrinsic", defaultDisplayMode: "value", defaultPlacement: "overlay", supportsYoy: true, keywords: "value driver mckinsey roic croic valorisation" },
  { id: "iv_ebitda_7_5x", label: "Multiple 7,5× EBITDA", shortLabel: "7,5× EBITDA", family: "intrinsic", unit: "price", kind: "intrinsic", defaultDisplayMode: "value", defaultPlacement: "overlay", supportsYoy: true, keywords: "ebitda multiple 7.5x valorisation" },
  { id: "iv_hold_5y", label: "Hold 5 Years (Rendement OE)", shortLabel: "Hold 5A", family: "intrinsic", unit: "price", kind: "intrinsic", defaultDisplayMode: "value", defaultPlacement: "overlay", supportsYoy: true, keywords: "hold 5 years owner earnings valorisation" },

  // Scores historiques (panneau dédié avec lignes de seuils métier)
  { id: "us_piotroski_f_score", label: "Piotroski F-Score (/9)", shortLabel: "Piotroski", family: "scores", unit: "score", kind: "score", defaultDisplayMode: "value", supportsYoy: false, scoreMax: 9, guideThresholds: [{ value: 7, label: "Fort ≥7", tone: "good" }, { value: 3, label: "Faible ≤3", tone: "bad" }], keywords: "piotroski f-score score qualite sante financiere" },
  { id: "fs_score_10", label: "FS-Score (/10)", shortLabel: "FS-Score", family: "scores", unit: "score", kind: "score", defaultDisplayMode: "value", supportsYoy: false, scoreMax: 10, guideThresholds: [{ value: 7, label: "Fort ≥7", tone: "good" }, { value: 4, label: "Faible ≤4", tone: "bad" }], keywords: "fs score fcf piotroski sante financiere" },
  { id: "us_mohanram_g_score", label: "Mohanram G-Score (/8)", shortLabel: "Mohanram G", family: "scores", unit: "score", kind: "score", defaultDisplayMode: "value", supportsYoy: false, scoreMax: 8, guideThresholds: [{ value: 6, label: "Fort ≥6", tone: "good" }, { value: 3, label: "Faible ≤3", tone: "bad" }], keywords: "mohanram g-score croissance qualite" },
  { id: "us_altman_z_score", label: "Altman Z-Score (Solvabilité)", shortLabel: "Altman Z", family: "scores", unit: "score", kind: "score", defaultDisplayMode: "value", supportsYoy: false, guideThresholds: [{ value: 3.0, label: "Sûr ≥3.0", tone: "good" }, { value: 1.8, label: "Détresse <1.8", tone: "bad" }], keywords: "altman z-score faillite solvabilite sante" },
  { id: "us_ohlson_o_score", label: "Ohlson O-Score (% Faillite)", shortLabel: "Ohlson O%", family: "scores", unit: "pct", kind: "score", defaultDisplayMode: "value", supportsYoy: false, guideThresholds: [{ value: 50, label: "Risque ≥50%", tone: "bad" }], keywords: "ohlson o-score probabilite faillite risque" },
  { id: "us_beneish_m_score", label: "Beneish M-Score (Manipulation)", shortLabel: "Beneish M", family: "scores", unit: "score", kind: "score", defaultDisplayMode: "value", supportsYoy: false, guideThresholds: [{ value: -1.78, label: "Alerte >-1.78", tone: "bad" }], keywords: "beneish m-score manipulation comptable fraude" },
  { id: "us_montier_c_score", label: "Montier C-Score (/6)", shortLabel: "Montier C", family: "scores", unit: "score", kind: "score", defaultDisplayMode: "value", supportsYoy: false, scoreMax: 6, guideThresholds: [{ value: 3, label: "Alerte ≥3", tone: "bad" }], keywords: "montier c-score manipulation comptable" },
  { id: "us_dechow_f_score", label: "Dechow F-Score", shortLabel: "Dechow F", family: "scores", unit: "score", kind: "score", defaultDisplayMode: "value", supportsYoy: false, guideThresholds: [{ value: 1.0, label: "Seuil 1.0", tone: "bad" }], keywords: "dechow f-score manipulation comptable" },
  { id: "us_trap_score", label: "Value Trap Score", shortLabel: "Value Trap", family: "scores", unit: "score", kind: "score", defaultDisplayMode: "value", supportsYoy: false, keywords: "trap value piege risque" },
  { id: "us_uncle_stock_score", label: "Uncle Stock Score (/100)", shortLabel: "Uncle Stock", family: "scores", unit: "score", kind: "score", defaultDisplayMode: "value", supportsYoy: false, scoreMax: 100, guideThresholds: [{ value: 70, label: "Fort ≥70", tone: "good" }, { value: 40, label: "Faible ≤40", tone: "bad" }], keywords: "uncle stock score global synthese" },
  { id: "us_quality_score", label: "Quality Score (/100)", shortLabel: "Quality", family: "scores", unit: "score", kind: "score", defaultDisplayMode: "value", supportsYoy: false, scoreMax: 100, guideThresholds: [{ value: 70, label: "Fort ≥70", tone: "good" }, { value: 40, label: "Faible ≤40", tone: "bad" }], keywords: "quality score qualite uncle stock" },
  { id: "us_financial_health_score", label: "Financial Health (/100)", shortLabel: "Fin. Health", family: "scores", unit: "score", kind: "score", defaultDisplayMode: "value", supportsYoy: false, scoreMax: 100, guideThresholds: [{ value: 70, label: "Sain ≥70", tone: "good" }, { value: 40, label: "Fragile ≤40", tone: "bad" }], keywords: "financial health sante financiere uncle stock" },
  { id: "us_value_score", label: "Value Score (/100)", shortLabel: "Value", family: "scores", unit: "score", kind: "score", defaultDisplayMode: "value", supportsYoy: false, scoreMax: 100, guideThresholds: [{ value: 70, label: "Sous-éval. ≥70", tone: "good" }], keywords: "value score valorisation uncle stock" },
  { id: "us_predictability_score", label: "Predictability Score (%)", shortLabel: "Prévisib.", family: "scores", unit: "pct", kind: "score", defaultDisplayMode: "value", supportsYoy: false, guideThresholds: [{ value: 70, label: "Stable ≥70%", tone: "good" }], keywords: "predictability previsibilite regularite r2" },
  { id: "ih_score", label: "IH Score (Investir Heureux)", shortLabel: "IH Score", family: "scores", unit: "score", kind: "score", defaultDisplayMode: "value", supportsYoy: false, scoreMax: 100, guideThresholds: [{ value: 70, label: "Fort ≥70", tone: "good" }], keywords: "ih score investir heureux qualite" },
  { id: "us_levermann_score", label: "Levermann Score", shortLabel: "Levermann", family: "scores", unit: "score", kind: "score", defaultDisplayMode: "value", supportsYoy: false, guideThresholds: [{ value: 4, label: "Achat ≥4", tone: "good" }], keywords: "levermann score strategie" },
  { id: "us_greenblatt_score", label: "Greenblatt Magic Formula", shortLabel: "Greenblatt", family: "scores", unit: "score", kind: "score", defaultDisplayMode: "value", supportsYoy: false, keywords: "greenblatt magic formula roic earnings yield" },
  { id: "us_slater_score", label: "Slater (Zulu) Score", shortLabel: "Slater", family: "scores", unit: "score", kind: "score", defaultDisplayMode: "value", supportsYoy: false, keywords: "slater zulu peg croissance" },

  // Surprises de résultats
  { id: "earnings_surprise", label: "Surprises BPA (Réel vs Estimé)", shortLabel: "Surpr. BPA", family: "earnings", unit: "pct", kind: "earnings", defaultDisplayMode: "value", supportsYoy: false, keywords: "surprises bpa eps earnings beat miss resultats" },
] as const;

const METRIC_MAP = new Map<string, FundamentalMetricDef>(
  FUNDAMENTAL_METRIC_CATALOG.map(m => [m.id, m]),
);

export const FUNDAMENTAL_PRESETS: readonly FundamentalPreset[] = [
  {
    id: "growth",
    label: "Croissance CA & Rés. net",
    description: "Chiffre d'affaires et Résultat net en valeur + variation % YoY",
    configs: [
      { metricId: "TotalRevenue", period: "annual", displayMode: "combined", placement: "pane", color: FUNDAMENTAL_PALETTE[0] },
      { metricId: "NetIncome", period: "annual", displayMode: "combined", placement: "pane", color: FUNDAMENTAL_PALETTE[1] },
    ],
  },
  {
    id: "quality_cash",
    label: "Qualité & Cash",
    description: "Marge opérationnelle (%) et Free Cash Flow + % YoY",
    configs: [
      { metricId: "operating_margin", period: "annual", displayMode: "value", placement: "pane", color: FUNDAMENTAL_PALETTE[3] },
      { metricId: "FreeCashFlow", period: "annual", displayMode: "combined", placement: "pane", color: FUNDAMENTAL_PALETTE[5] },
    ],
  },
  {
    id: "valuation",
    label: "Valorisation (P/E & P/FCF)",
    description: "Multiples dynamiques croisés avec le cours historique",
    configs: [
      { metricId: "val_pe", period: "ttm", displayMode: "value", placement: "pane", color: FUNDAMENTAL_PALETTE[2] },
      { metricId: "val_pfcf", period: "ttm", displayMode: "value", placement: "pane", color: FUNDAMENTAL_PALETTE[4] },
    ],
  },
  {
    id: "value_legends",
    label: "Légendes Value (Uncle Stock · Buffett · Lynch · Graham)",
    description: "VI Moyenne Uncle Stock, Buffett, Lynch et Graham superposées directement sur le cours",
    configs: [
      { metricId: "iv_summary_unclestock", period: "annual", displayMode: "value", placement: "overlay", color: FUNDAMENTAL_PALETTE[2] },
      { metricId: "iv_buffett", period: "annual", displayMode: "value", placement: "overlay", color: FUNDAMENTAL_PALETTE[0] },
      { metricId: "iv_lynch", period: "annual", displayMode: "value", placement: "overlay", color: FUNDAMENTAL_PALETTE[1] },
      { metricId: "iv_graham_formula", period: "annual", displayMode: "value", placement: "overlay", color: FUNDAMENTAL_PALETTE[5] },
    ],
  },
  {
    id: "health_scores",
    label: "Scores (Piotroski · Altman · Uncle Stock)",
    description: "Évolution historique des scores de santé financière et de qualité",
    configs: [
      { metricId: "us_piotroski_f_score", period: "annual", displayMode: "value", placement: "pane", color: FUNDAMENTAL_PALETTE[5] },
      { metricId: "us_altman_z_score", period: "annual", displayMode: "value", placement: "pane", color: FUNDAMENTAL_PALETTE[3] },
      { metricId: "us_uncle_stock_score", period: "annual", displayMode: "value", placement: "pane", color: FUNDAMENTAL_PALETTE[0] },
    ],
  },
  {
    id: "earnings",
    label: "BPA & Surprises",
    description: "BPA dilué + panneau et marqueurs de surprises trimestrielles",
    configs: [
      { metricId: "DilutedEPS", period: "ttm", displayMode: "combined", placement: "pane", color: FUNDAMENTAL_PALETTE[0] },
      { metricId: "earnings_surprise", period: "quarterly", displayMode: "value", placement: "pane", color: FUNDAMENTAL_PALETTE[2] },
    ],
  },
];

export function getFundamentalMetricDef(metricId: string): FundamentalMetricDef | undefined {
  return METRIC_MAP.get(metricId);
}

export function pickNextFundamentalColor(existing: readonly FundamentalOverlayConfig[]): string {
  const used = new Set(existing.map(c => c.color));
  for (const color of FUNDAMENTAL_PALETTE) {
    if (!used.has(color)) return color;
  }
  return FUNDAMENTAL_PALETTE[existing.length % FUNDAMENTAL_PALETTE.length];
}

export function createDefaultFundamentalConfig(
  metricId: string,
  existing: readonly FundamentalOverlayConfig[],
  preferredPeriod: FundamentalPeriodMode = "annual",
): FundamentalOverlayConfig | null {
  const def = getFundamentalMetricDef(metricId);
  if (!def) return null;
  const period: FundamentalPeriodMode =
    def.kind === "earnings"
      ? "quarterly"
      : def.kind === "valuation"
        ? "ttm"
        : def.kind === "intrinsic" || def.kind === "score"
          ? "annual"
          : preferredPeriod;
  return {
    metricId: def.id,
    period,
    displayMode: def.defaultDisplayMode,
    placement: def.defaultPlacement ?? "pane",
    color: pickNextFundamentalColor(existing),
  };
}

export function normalizeFundamentalConfigs(raw: unknown): FundamentalOverlayConfig[] {
  if (!Array.isArray(raw)) return [];
  const validPeriods = new Set<FundamentalPeriodMode>(["annual", "quarterly", "ttm"]);
  const validModes = new Set<FundamentalDisplayMode>(["value", "yoy", "combined", "margin_of_safety"]);
  const validPlacements = new Set<FundamentalPlacement>(["pane", "overlay"]);
  const seen = new Set<string>();
  const out: FundamentalOverlayConfig[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Partial<FundamentalOverlayConfig>;
    if (typeof obj.metricId !== "string" || seen.has(obj.metricId)) continue;
    const def = getFundamentalMetricDef(obj.metricId);
    if (!def) continue;
    seen.add(def.id);
    const period: FundamentalPeriodMode =
      def.kind === "intrinsic" || def.kind === "score"
        ? "annual"
        : obj.period && validPeriods.has(obj.period)
          ? obj.period
          : "annual";
    const rawMode = obj.displayMode && validModes.has(obj.displayMode) ? obj.displayMode : def.defaultDisplayMode;
    let displayMode: FundamentalDisplayMode = rawMode;
    if (rawMode === "margin_of_safety" && def.kind !== "intrinsic") {
      displayMode = def.defaultDisplayMode;
    } else if ((rawMode === "yoy" || rawMode === "combined") && !def.supportsYoy) {
      displayMode = "value";
    }
    const placement: FundamentalPlacement =
      def.kind === "earnings" || displayMode === "margin_of_safety"
        ? "pane"
        : obj.placement && validPlacements.has(obj.placement)
          ? obj.placement
          : def.defaultPlacement ?? "pane";
    const color =
      typeof obj.color === "string" && /^#[0-9a-fA-F]{6}$/.test(obj.color)
        ? obj.color
        : pickNextFundamentalColor(out);
    out.push({ metricId: def.id, period, displayMode, placement, color });
  }
  return out;
}

function parseIsoDayMs(isoDay: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDay);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(ms) ? ms : null;
}

export function formatFiscalPeriodLabel(isoDate: string, period: FundamentalPeriodMode): string {
  const day = isoDate.slice(0, 10);
  const year = day.slice(0, 4);
  if (period === "annual") return `FY ${year}`;
  const month = Number(day.slice(5, 7));
  if (Number.isFinite(month) && month >= 1 && month <= 12) {
    const q = Math.ceil(month / 3);
    return period === "ttm" ? `TTM ${year} T${q}` : `${year} T${q}`;
  }
  return day;
}

function findRowValues(block: StatementPeriod | undefined, metricId: string): { dates: string[]; values: (number | null)[] } | null {
  if (!block || !Array.isArray(block.dates) || block.dates.length === 0) return null;
  const allRows: StatementRow[] = [
    ...(block.income ?? []),
    ...(block.balance ?? []),
    ...(block.cashflow ?? []),
    ...(block.ratios ?? []),
  ];
  const found = allRows.find(r => r["key"] === metricId);
  if (found && found.values.some(v => v != null && Number.isFinite(v))) {
    return { dates: block.dates, values: found.values };
  }
  // Repli FreeCashFlow = OperatingCashFlow - |CapitalExpenditure|
  if (metricId === "FreeCashFlow") {
    const ocf = allRows.find(r => r["key"] === "OperatingCashFlow");
    const capex = allRows.find(r => r["key"] === "CapitalExpenditure");
    if (ocf && capex) {
      const vals = block.dates.map((_, idx) => {
        const o = ocf.values[idx];
        const c = capex.values[idx];
        return o != null && c != null && Number.isFinite(o) && Number.isFinite(c) ? o - Math.abs(c) : null;
      });
      if (vals.some(v => v != null)) return { dates: block.dates, values: vals };
    }
  }
  return null;
}

function extractRawDatedValues(
  block: StatementPeriod | undefined,
  metricId: string,
): { date: string; value: number }[] {
  const found = findRowValues(block, metricId);
  if (!found) return [];
  const pairs: { date: string; value: number }[] = [];
  for (let i = 0; i < found.dates.length; i += 1) {
    const d = found.dates[i]?.slice(0, 10);
    const v = found.values[i];
    if (!d || v == null || !Number.isFinite(v)) continue;
    pairs.push({ date: d, value: v });
  }
  pairs.sort((a, b) => a.date.localeCompare(b.date));
  return pairs;
}

/** Détecte si la série périodique est semestrielle (~180j) ou trimestrielle (~90j) pour le calcul TTM. */
function detectSubAnnualWindowSize(dated: { date: string; value: number }[]): number {
  if (dated.length < 2) return 4;
  const gaps: number[] = [];
  for (let i = 1; i < dated.length; i += 1) {
    const prev = parseIsoDayMs(dated[i - 1].date);
    const curr = parseIsoDayMs(dated[i].date);
    if (prev != null && curr != null && curr > prev) {
      gaps.push((curr - prev) / 86_400_000);
    }
  }
  if (gaps.length === 0) return 4;
  gaps.sort((a, b) => a - b);
  const medianGap = gaps[Math.floor(gaps.length / 2)];
  return medianGap >= 145 && medianGap <= 230 ? 2 : 4;
}

function computeRollingTtm(dated: { date: string; value: number }[]): { date: string; value: number }[] {
  const windowSize = detectSubAnnualWindowSize(dated);
  if (dated.length < windowSize) return [];
  const out: { date: string; value: number }[] = [];
  for (let i = windowSize - 1; i < dated.length; i += 1) {
    const firstMs = parseIsoDayMs(dated[i - windowSize + 1].date);
    const lastMs = parseIsoDayMs(dated[i].date);
    // Vérifie que la fenêtre couvre bien ~1 an (évite d'additionner des trimestres séparés par des trous de 2 ans)
    if (firstMs == null || lastMs == null || (lastMs - firstMs) / 86_400_000 > 430) continue;
    let sum = 0;
    for (let j = i - windowSize + 1; j <= i; j += 1) {
      sum += dated[j].value;
    }
    out.push({ date: dated[i].date, value: sum });
  }
  return out;
}

export function computeYoyPoints(
  dated: { date: string; value: number }[],
  period: FundamentalPeriodMode,
): FundamentalPoint[] {
  const msList = dated.map(p => parseIsoDayMs(p.date));
  return dated.map((pt, i) => {
    let prevVal: number | null = null;
    if (period === "annual") {
      if (i > 0) prevVal = dated[i - 1].value;
    } else {
      const currMs = msList[i];
      if (currMs != null) {
        const targetMs = currMs - 365 * 86_400_000;
        let bestDiff = 55 * 86_400_000;
        for (let j = i - 1; j >= 0; j -= 1) {
          const candMs = msList[j];
          if (candMs == null) continue;
          const diff = Math.abs(candMs - targetMs);
          if (diff <= bestDiff) {
            bestDiff = diff;
            prevVal = dated[j].value;
          }
          if (candMs < targetMs - 55 * 86_400_000) break;
        }
      }
    }
    let yoyPct: number | null = null;
    if (prevVal != null && Math.abs(prevVal) > 1e-9) {
      const raw = ((pt.value - prevVal) / Math.abs(prevVal)) * 100;
      if (Number.isFinite(raw) && Math.abs(raw) <= 5000) {
        yoyPct = Number(raw.toFixed(2));
      }
    }
    return {
      date: pt.date,
      periodLabel: formatFiscalPeriodLabel(pt.date, period),
      value: pt.value,
      yoyPct,
    };
  });
}

export function extractFundamentalPoints(
  statements: FinancialStatements | null | undefined,
  metricId: string,
  requestedPeriod: FundamentalPeriodMode,
): { points: FundamentalPoint[]; effectivePeriod: FundamentalPeriodMode } {
  const def = getFundamentalMetricDef(metricId);
  if (!statements || !def || def.kind === "valuation" || def.kind === "earnings") {
    return { points: [], effectivePeriod: requestedPeriod };
  }

  const annualRaw = extractRawDatedValues(statements.annual, metricId);
  const quarterlyRaw = extractRawDatedValues(statements.quarterly, metricId);

  if (requestedPeriod === "annual") {
    return {
      points: computeYoyPoints(annualRaw, "annual"),
      effectivePeriod: "annual",
    };
  }

  if (requestedPeriod === "quarterly") {
    if (quarterlyRaw.length > 0) {
      return {
        points: computeYoyPoints(quarterlyRaw, "quarterly"),
        effectivePeriod: "quarterly",
      };
    }
    return {
      points: computeYoyPoints(annualRaw, "annual"),
      effectivePeriod: "annual",
    };
  }

  // Mode TTM : somme glissante sur 4Q (ou 2S) pour les flux ; valeur instantanée pour bilans & ratios
  if (def.kind === "flow") {
    const ttmRaw = computeRollingTtm(quarterlyRaw);
    if (ttmRaw.length > 0) {
      return {
        points: computeYoyPoints(ttmRaw, "ttm"),
        effectivePeriod: "ttm",
      };
    }
  } else if (quarterlyRaw.length > 0) {
    return {
      points: computeYoyPoints(quarterlyRaw, "quarterly"),
      effectivePeriod: "quarterly",
    };
  }

  return {
    points: computeYoyPoints(annualRaw, "annual"),
    effectivePeriod: "annual",
  };
}

function resolveLatestValueAtDate(
  points: { date: string; value: number }[],
  isoDate: string,
): { date: string; value: number } | null {
  let lo = 0;
  let hi = points.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].date <= isoDate) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best >= 0 ? points[best] : null;
}

function buildPerShareSeries(
  statements: FinancialStatements,
  numeratorId: "TotalRevenue" | "FreeCashFlow" | "NetIncome",
  requestedPeriod: FundamentalPeriodMode,
): { points: { date: string; value: number }[]; effectivePeriod: FundamentalPeriodMode } {
  const numRes = extractFundamentalPoints(statements, numeratorId, requestedPeriod);
  if (numRes.points.length === 0) return { points: [], effectivePeriod: numRes.effectivePeriod };

  const sharesQ = extractRawDatedValues(statements.quarterly, "CommonStockSharesOutstanding");
  const sharesA = extractRawDatedValues(statements.annual, "CommonStockSharesOutstanding");
  const dilQ = extractRawDatedValues(statements.quarterly, "DilutedAverageShares");
  const dilA = extractRawDatedValues(statements.annual, "DilutedAverageShares");
  const sharesPool =
    dilQ.length > 0 ? dilQ : sharesQ.length > 0 ? sharesQ : dilA.length > 0 ? dilA : sharesA;
  if (sharesPool.length === 0) return { points: [], effectivePeriod: numRes.effectivePeriod };

  const out: { date: string; value: number }[] = [];
  for (const pt of numRes.points) {
    const sh = resolveLatestValueAtDate(sharesPool, pt.date) ?? sharesPool[0];
    if (!sh || sh.value <= 0) continue;
    out.push({ date: pt.date, value: pt.value / sh.value });
  }
  return { points: out, effectivePeriod: numRes.effectivePeriod };
}

function computeWindowSummary(
  points: { fiscalDate: string; periodLabel: string; value: number; yoyPct: number | null }[],
  effectivePeriod: FundamentalPeriodMode,
): WindowEvolutionSummary {
  if (points.length === 0) {
    return {
      firstValue: null,
      lastValue: null,
      firstLabel: null,
      lastLabel: null,
      totalChangePct: null,
      cagrPct: null,
      latestYoyPct: null,
      periodCount: 0,
      effectivePeriod,
    };
  }
  const first = points[0];
  const last = points[points.length - 1];
  let totalChangePct: number | null = null;
  if (points.length >= 2 && Math.abs(first.value) > 1e-9) {
    const raw = ((last.value - first.value) / Math.abs(first.value)) * 100;
    if (Number.isFinite(raw)) totalChangePct = Number(raw.toFixed(1));
  }
  let cagrPct: number | null = null;
  const firstMs = parseIsoDayMs(first.fiscalDate);
  const lastMs = parseIsoDayMs(last.fiscalDate);
  if (
    points.length >= 2 &&
    firstMs != null &&
    lastMs != null &&
    first.value > 0 &&
    last.value > 0
  ) {
    const years = (lastMs - firstMs) / (365.25 * 86_400_000);
    if (years >= 0.9) {
      const cagr = (Math.pow(last.value / first.value, 1 / years) - 1) * 100;
      if (Number.isFinite(cagr) && Math.abs(cagr) <= 1000) {
        cagrPct = Number(cagr.toFixed(1));
      }
    }
  }
  return {
    firstValue: first.value,
    lastValue: last.value,
    firstLabel: first.periodLabel,
    lastLabel: last.periodLabel,
    totalChangePct,
    cagrPct,
    latestYoyPct: last.yoyPct,
    periodCount: points.length,
    effectivePeriod,
  };
}

export function computeDynamicValuationSeries(
  bars: EodBar[],
  statements: FinancialStatements | null | undefined,
  config: FundamentalOverlayConfig,
): ProjectedFundamentalSeries | null {
  const def = getFundamentalMetricDef(config.metricId);
  if (!statements || !def || def.kind !== "valuation" || bars.length === 0) return null;

  let denomPoints: { date: string; value: number }[] = [];
  let effectivePeriod: FundamentalPeriodMode = config.period;

  if (def.id === "val_pe") {
    const epsRes = extractFundamentalPoints(statements, "DilutedEPS", config.period);
    if (epsRes.points.length > 0) {
      denomPoints = epsRes.points.map(p => ({ date: p.date, value: p.value }));
      effectivePeriod = epsRes.effectivePeriod;
    } else {
      const fallback = buildPerShareSeries(statements, "NetIncome", config.period);
      denomPoints = fallback.points;
      effectivePeriod = fallback.effectivePeriod;
    }
  } else if (def.id === "val_ps") {
    const res = buildPerShareSeries(statements, "TotalRevenue", config.period);
    denomPoints = res.points;
    effectivePeriod = res.effectivePeriod;
  } else if (def.id === "val_pfcf" || def.id === "val_fcf_yield") {
    const res = buildPerShareSeries(statements, "FreeCashFlow", config.period);
    denomPoints = res.points;
    effectivePeriod = res.effectivePeriod;
  }

  if (denomPoints.length === 0) return null;

  const stepPoints: ProjectedStepBarPoint[] = [];
  for (let i = 0; i < bars.length; i += 1) {
    const close = bars[i].close;
    if (close == null || !Number.isFinite(close) || close <= 0) continue;
    const barDay = bars[i].date.slice(0, 10);
    const ref = resolveLatestValueAtDate(denomPoints, barDay);
    if (!ref || !Number.isFinite(ref.value)) continue;

    let val: number | null = null;
    if (def.id === "val_fcf_yield") {
      const y = (ref.value / close) * 100;
      if (Number.isFinite(y) && y >= -100 && y <= 100) val = Number(y.toFixed(2));
    } else if (ref.value > 0) {
      const mult = close / ref.value;
      if (Number.isFinite(mult) && mult > 0 && mult <= 500) val = Number(mult.toFixed(2));
    }
    if (val == null) continue;
    stepPoints.push({
      barIndex: i,
      barDate: bars[i].date,
      fiscalDate: ref.date,
      periodLabel: formatFiscalPeriodLabel(ref.date, effectivePeriod),
      value: val,
      yoyPct: null,
    });
  }

  return {
    config,
    def,
    currency: statements.currency || "",
    effectivePeriod,
    discretePoints: [],
    stepPoints,
    summary: computeWindowSummary(stepPoints, effectivePeriod),
  };
}

export function projectFundamentalSeriesToBars(
  bars: EodBar[],
  statements: FinancialStatements | null | undefined,
  config: FundamentalOverlayConfig,
  interval: BarInterval,
): ProjectedFundamentalSeries | null {
  const def = getFundamentalMetricDef(config.metricId);
  if (!statements || !def || bars.length === 0) return null;
  if (def.kind === "valuation") {
    return computeDynamicValuationSeries(bars, statements, config);
  }
  if (def.kind === "earnings") return null;

  const { points, effectivePeriod } = extractFundamentalPoints(statements, config.metricId, config.period);
  if (points.length === 0) {
    return {
      config,
      def,
      currency: statements.currency || "",
      effectivePeriod,
      discretePoints: [],
      stepPoints: [],
      summary: computeWindowSummary([], effectivePeriod),
    };
  }

  const isIntraday = bars[0].date.length > 10;
  const firstMs = parseIsoDayMs(bars[0].date.slice(0, 10));
  const lastMs = parseIsoDayMs(bars[bars.length - 1].date.slice(0, 10));
  if (firstMs == null || lastMs == null) return null;

  const barIndexByDay = new Map<string, number>();
  const barIndexByBucket = new Map<string, number>();
  const barDaysMs: { index: number; dayMs: number }[] = [];

  for (let i = 0; i < bars.length; i += 1) {
    const dayStr = bars[i].date.slice(0, 10);
    if (!barIndexByDay.has(dayStr)) {
      barIndexByDay.set(dayStr, i);
      const ms = parseIsoDayMs(dayStr);
      if (ms != null) barDaysMs.push({ index: i, dayMs: ms });
    }
    if (interval !== "day" && !isIntraday) {
      barIndexByBucket.set(getBucketKey(dayStr, interval), i);
    }
  }

  const discreteByBarIndex = new Map<number, ProjectedDiscreteBarPoint>();
  const toleranceMs = 7 * 86_400_000;

  for (const pt of points) {
    const ptMs = parseIsoDayMs(pt.date);
    if (ptMs == null) continue;
    let targetIndex: number | undefined;
    if (interval !== "day" && !isIntraday) {
      targetIndex = barIndexByBucket.get(getBucketKey(pt.date, interval));
    } else if (ptMs >= firstMs - toleranceMs && ptMs <= lastMs + toleranceMs) {
      targetIndex = barIndexByDay.get(pt.date);
      if (targetIndex === undefined) {
        let bestDist = toleranceMs;
        for (const entry of barDaysMs) {
          const dist = Math.abs(entry.dayMs - ptMs);
          if (dist <= bestDist) {
            bestDist = dist;
            targetIndex = entry.index;
          }
          if (entry.dayMs > ptMs + toleranceMs) break;
        }
      }
    }
    if (targetIndex === undefined) continue;
    discreteByBarIndex.set(targetIndex, {
      barIndex: targetIndex,
      barDate: bars[targetIndex].date,
      fiscalDate: pt.date,
      periodLabel: pt.periodLabel,
      value: pt.value,
      yoyPct: pt.yoyPct,
    });
  }

  const discretePoints = Array.from(discreteByBarIndex.values()).sort((a, b) => a.barIndex - b.barIndex);

  // Série escalier continue (point-in-time) pour superposition sur le prix et lecture crosshair à toute date
  const stepPoints: ProjectedStepBarPoint[] = [];
  let cursor = -1;
  for (let i = 0; i < bars.length; i += 1) {
    const barDay = bars[i].date.slice(0, 10);
    while (cursor + 1 < points.length && points[cursor + 1].date <= barDay) {
      cursor += 1;
    }
    if (cursor < 0) continue;
    const active = points[cursor];
    stepPoints.push({
      barIndex: i,
      barDate: bars[i].date,
      fiscalDate: active.date,
      periodLabel: active.periodLabel,
      value: active.value,
      yoyPct: active.yoyPct,
    });
  }

  const summarySource = discretePoints.length > 0 ? discretePoints : stepPoints;
  return {
    config,
    def,
    currency: statements.currency || "",
    effectivePeriod,
    discretePoints,
    stepPoints,
    summary: computeWindowSummary(summarySource, effectivePeriod),
  };
}

export function projectEarningsSurprisesToBars(
  bars: EodBar[],
  earningsHistory: readonly EarningsHistoryRow[] | undefined,
  interval: BarInterval,
  fallbackCurrency = "",
): ProjectedEarningsSurprise[] {
  if (!earningsHistory || earningsHistory.length === 0 || bars.length === 0) return [];
  const isIntraday = bars[0].date.length > 10;
  const firstMs = parseIsoDayMs(bars[0].date.slice(0, 10));
  const lastMs = parseIsoDayMs(bars[bars.length - 1].date.slice(0, 10));
  if (firstMs == null || lastMs == null) return [];

  const barIndexByDay = new Map<string, number>();
  const barIndexByBucket = new Map<string, number>();
  const barDaysMs: { index: number; dayMs: number }[] = [];

  for (let i = 0; i < bars.length; i += 1) {
    const dayStr = bars[i].date.slice(0, 10);
    if (!barIndexByDay.has(dayStr)) {
      barIndexByDay.set(dayStr, i);
      const ms = parseIsoDayMs(dayStr);
      if (ms != null) barDaysMs.push({ index: i, dayMs: ms });
    }
    if (interval !== "day" && !isIntraday) {
      barIndexByBucket.set(getBucketKey(dayStr, interval), i);
    }
  }

  const byIndex = new Map<number, ProjectedEarningsSurprise>();
  const toleranceMs = 7 * 86_400_000;

  for (const row of earningsHistory) {
    if (row.eps_actual == null && row.surprise_pct == null) continue;
    const anchorDate = (row.report_date || row.date || "").slice(0, 10);
    const anchorMs = parseIsoDayMs(anchorDate);
    if (anchorMs == null) continue;

    let targetIndex: number | undefined;
    if (interval !== "day" && !isIntraday) {
      targetIndex = barIndexByBucket.get(getBucketKey(anchorDate, interval));
    } else if (anchorMs >= firstMs - toleranceMs && anchorMs <= lastMs + toleranceMs) {
      targetIndex = barIndexByDay.get(anchorDate);
      if (targetIndex === undefined) {
        for (const entry of barDaysMs) {
          if (entry.dayMs >= anchorMs && entry.dayMs - anchorMs <= toleranceMs) {
            targetIndex = entry.index;
            break;
          }
          if (entry.dayMs > anchorMs + toleranceMs) break;
        }
      }
    }
    if (targetIndex === undefined) continue;

    byIndex.set(targetIndex, {
      barIndex: targetIndex,
      barDate: bars[targetIndex].date,
      reportDate: anchorDate,
      fiscalDate: row.date.slice(0, 10),
      epsActual: row.eps_actual,
      epsEstimate: row.eps_estimate,
      epsDifference: row.eps_difference,
      surprisePct: row.surprise_pct,
      currency: (row.currency || fallbackCurrency || "").trim().toUpperCase(),
    });
  }

  return Array.from(byIndex.values()).sort((a, b) => a.barIndex - b.barIndex);
}

export function projectAnnualComputedSeriesToBars(
  bars: EodBar[],
  annualHistory: AnnualComputedHistoryResponse | null | undefined,
  config: FundamentalOverlayConfig,
): ProjectedFundamentalSeries | null {
  const def = getFundamentalMetricDef(config.metricId);
  if (!annualHistory || !def || (def.kind !== "intrinsic" && def.kind !== "score") || bars.length === 0) {
    return null;
  }

  const SCORE_FALLBACK_ALIASES: Record<string, string> = {
    us_piotroski_f_score: "piotroski_f",
    us_altman_z_score: "altman_z",
  };

  // Pondérations officielles Uncle Stock (total max = 30, incluant Price poids 1)
  const UNCLESTOCK_IV_WEIGHTS: readonly (readonly [string, number])[] = [
    ["iv_dcf_fcf", 5],
    ["iv_buffett", 4],
    ["iv_residual_income", 3],
    ["iv_graham_formula", 3],
    ["iv_epv", 3],
    ["iv_value_driver", 2],
    ["iv_lynch", 2],
    ["iv_graham_number", 2],
    ["iv_ebitda_7_5x", 2],
    ["iv_hold_5y", 1],
    ["iv_dcf_fcf_no_growth", 1],
    ["iv_adjusted_lynch", 1],
    ["iv_current_price", 1],
  ];

  const rawDated: { date: string; value: number; isTtm?: boolean }[] = [];
  for (const row of annualHistory.rows ?? []) {
    const isTtmRow = String(row.fiscal_year || "").trim().toUpperCase() === "TTM";
    const dt = (row.period_date || (!isTtmRow && row.fiscal_year ? `${row.fiscal_year}-12-31` : "")).slice(0, 10);
    if (!dt) continue;
    const bag = def.kind === "intrinsic" ? row.intrinsic : row.scores;
    if (!bag || typeof bag !== "object") continue;
    let val = bag[def.id];
    if ((val == null || !Number.isFinite(val)) && def.id === "iv_summary_unclestock") {
      let weightedSum = 0;
      let totalWeight = 0;
      for (const [mId, weight] of UNCLESTOCK_IV_WEIGHTS) {
        const cand = mId === "iv_current_price" ? (bag[mId] ?? row.ref_price) : bag[mId];
        if (cand != null && Number.isFinite(cand) && cand > 0) {
          weightedSum += cand * weight;
          totalWeight += weight;
        }
      }
      if (totalWeight > 0) {
        val = Number((weightedSum / totalWeight).toFixed(2));
      }
    }
    if ((val == null || !Number.isFinite(val)) && def.id in SCORE_FALLBACK_ALIASES) {
      val = bag[SCORE_FALLBACK_ALIASES[def.id]];
    }
    if (val == null || !Number.isFinite(val)) continue;
    if (def.kind === "intrinsic" && val <= 0) continue;
    rawDated.push({ date: dt, value: val, isTtm: isTtmRow });
  }

  rawDated.sort((a, b) => a.date.localeCompare(b.date));
  const points = computeYoyPoints(rawDated, "annual").map((pt, idx) =>
    rawDated[idx]?.isTtm
      ? { ...pt, periodLabel: formatFiscalPeriodLabel(pt.date, "ttm") }
      : pt,
  );
  if (points.length === 0) {
    return {
      config,
      def,
      currency: annualHistory.currency || "",
      effectivePeriod: "annual",
      discretePoints: [],
      stepPoints: [],
      summary: computeWindowSummary([], "annual"),
    };
  }

  const stepPoints: ProjectedStepBarPoint[] = [];
  let cursor = -1;
  for (let i = 0; i < bars.length; i += 1) {
    const barDay = bars[i].date.slice(0, 10);
    while (cursor + 1 < points.length && points[cursor + 1].date <= barDay) {
      cursor += 1;
    }
    if (cursor < 0) continue;
    const active = points[cursor];
    let marginOfSafetyPct: number | null = null;
    if (def.kind === "intrinsic" && active.value > 0) {
      const close = bars[i].close;
      if (close != null && Number.isFinite(close) && close > 0) {
        const mos = ((active.value - close) / active.value) * 100;
        if (Number.isFinite(mos)) {
          const clampedMos = Math.max(-900, Math.min(99.9, mos));
          marginOfSafetyPct = Number(clampedMos.toFixed(1));
        }
      }
    }
    stepPoints.push({
      barIndex: i,
      barDate: bars[i].date,
      fiscalDate: active.date,
      periodLabel: active.periodLabel,
      value: active.value,
      yoyPct: active.yoyPct,
      marginOfSafetyPct,
    });
  }

  // Résumé basé sur les points fiscaux réellement visibles dans la fenêtre
  const seenFiscal = new Set<string>();
  const visibleFiscalPts: { fiscalDate: string; periodLabel: string; value: number; yoyPct: number | null }[] = [];
  for (const sp of stepPoints) {
    if (!seenFiscal.has(sp.fiscalDate)) {
      seenFiscal.add(sp.fiscalDate);
      visibleFiscalPts.push({
        fiscalDate: sp.fiscalDate,
        periodLabel: sp.periodLabel,
        value: sp.value,
        yoyPct: sp.yoyPct,
      });
    }
  }
  const summary = computeWindowSummary(visibleFiscalPts, "annual");
  const lastStep = stepPoints[stepPoints.length - 1];
  if (lastStep && lastStep.marginOfSafetyPct != null) {
    summary.latestMarginOfSafetyPct = lastStep.marginOfSafetyPct;
  }

  return {
    config,
    def,
    currency: annualHistory.currency || "",
    effectivePeriod: "annual",
    discretePoints: [],
    stepPoints,
    summary,
  };
}

export function formatFundamentalValue(
  value: number | null | undefined,
  unit: FundamentalUnit,
  currency = "",
  scoreMax?: number,
): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const currSuffix = currency ? ` ${currency}` : "";
  if (unit === "pct") {
    return `${value.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`;
  }
  if (unit === "ratio") {
    return `${value.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}x`;
  }
  if (unit === "price" || unit === "eps") {
    return `${value.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${currSuffix}`;
  }
  if (unit === "score") {
    const formatted = value.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
    return scoreMax ? `${formatted}/${scoreMax}` : formatted;
  }
  const abs = Math.abs(value);
  const unitSuffix = unit === "shares" ? "" : currSuffix;
  if (abs >= 1e12) return `${(value / 1e12).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} T${unitSuffix}`;
  if (abs >= 1e9) return `${(value / 1e9).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} Md${unitSuffix}`;
  if (abs >= 1e6) return `${(value / 1e6).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} M${unitSuffix}`;
  if (abs >= 1e3) return `${(value / 1e3).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} k${unitSuffix}`;
  return `${value.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}${unitSuffix}`;
}

export function formatSignedPct(pct: number | null | undefined): string {
  if (pct == null || !Number.isFinite(pct)) return "—";
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`;
}

export function formatMarginOfSafety(pct: number | null | undefined): string {
  if (pct == null || !Number.isFinite(pct)) return "—";
  const label = pct >= 0 ? "Décote" : "Surcote";
  return `${label} ${formatSignedPct(pct)}`;
}
