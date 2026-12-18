/**
 * Modèle pur, vues de colonnes, formatage/coloration, filtre métriques et séries graphiques
 * pour le Cockpit Pro (style Uncle Stock Classic).
 * Sans dépendance React afin d'être testable directement via `node --test`.
 */

import type { FinancialDossier } from "./api";
import type { ScreenerRow } from "./finance-api";

export type CockpitTone = "good" | "bad" | "neutral";
export type CockpitValueFormat = "num" | "pct" | "x" | "score100" | "score9" | "dir";

export type CockpitColumnDef = {
  id: string;
  label: string;
  field: string;
  scoreName?: string;
  format: CockpitValueFormat;
  goodMin?: number;
  badMax?: number;
  /** True si une valeur plus basse est meilleure (ex. P/E, EV/EBITDA, Price/IV). */
  lowerIsBetter?: boolean;
  /** Affiche une flèche tendance ↗/↘ selon le signe. */
  showTrendArrow?: boolean;
};

export type CockpitColumnView = {
  id: string;
  label: string;
  columns: CockpitColumnDef[];
};

export const COCKPIT_COLUMN_VIEWS: readonly CockpitColumnView[] = [
  {
    id: "ih_view",
    label: "Vue IH Score / Uncle Stock",
    columns: [
      { id: "p_fcf", label: "Price/FCF", field: "price_to_fcf", format: "x", lowerIsBetter: true, goodMin: 18, badMax: 35 },
      { id: "rev_5y", label: "Rev 5y", field: "rev_cagr_5y_pct", format: "pct", goodMin: 6, badMax: 0, showTrendArrow: true },
      { id: "ev_rev", label: "EV/Rev", field: "ev_revenue", format: "x", lowerIsBetter: true, goodMin: 2.5, badMax: 6 },
      { id: "pe", label: "P/E", field: "pe_ttm", format: "x", lowerIsBetter: true, goodMin: 16, badMax: 28 },
      { id: "ps", label: "P/S", field: "ps_ttm", format: "x", lowerIsBetter: true, goodMin: 2, badMax: 5 },
      { id: "p_iv", label: "Price/IV", field: "price_to_iv", format: "x", lowerIsBetter: true, goodMin: 0.9, badMax: 1.25 },
      { id: "div_y", label: "Div Yield", field: "dividend_yield_pct", format: "pct", goodMin: 2.5, badMax: 0.5 },
      { id: "ni_5y", label: "NI 5y", field: "ni_cagr_5y_pct", format: "pct", goodMin: 7, badMax: 0, showTrendArrow: true },
      { id: "roic", label: "ROIC", field: "roic_pct", format: "pct", goodMin: 12, badMax: 6 },
      { id: "roe", label: "ROE", field: "roe_pct", format: "pct", goodMin: 15, badMax: 8 },
      { id: "icr", label: "ICR", field: "interest_coverage", format: "x", goodMin: 8, badMax: 3 },
      { id: "gm", label: "Marge Brute", field: "gross_margin_pct", format: "pct", goodMin: 40, badMax: 20 },
      { id: "piotroski", label: "Piotroski F", field: "piotroski_f", format: "score9", goodMin: 7, badMax: 4 },
      { id: "us_score", label: "Uncle Stock", field: "scores", scoreName: "uncle_stock_score", format: "score100", goodMin: 65, badMax: 40 },
      { id: "ih_score", label: "IH Score", field: "ih_score", format: "score9", goodMin: 7, badMax: 4 },
      { id: "ev_ebitda", label: "EV/EBITDA", field: "ev_ebitda", format: "x", lowerIsBetter: true, goodMin: 11, badMax: 18 },
    ],
  },
  {
    id: "valuation",
    label: "Valorisation & Décote",
    columns: [
      { id: "pe", label: "P/E", field: "pe_ttm", format: "x", lowerIsBetter: true, goodMin: 16, badMax: 28 },
      { id: "ev_ebitda", label: "EV/EBITDA", field: "ev_ebitda", format: "x", lowerIsBetter: true, goodMin: 11, badMax: 18 },
      { id: "ev_rev", label: "EV/Rev", field: "ev_revenue", format: "x", lowerIsBetter: true, goodMin: 2.5, badMax: 6 },
      { id: "pb", label: "P/B", field: "pb", format: "x", lowerIsBetter: true, goodMin: 2.5, badMax: 6 },
      { id: "p_fcf", label: "Price/FCF", field: "price_to_fcf", format: "x", lowerIsBetter: true, goodMin: 18, badMax: 35 },
      { id: "p_iv", label: "Price/IV", field: "price_to_iv", format: "x", lowerIsBetter: true, goodMin: 0.9, badMax: 1.25 },
      { id: "mos", label: "Décote VI", field: "mos_intrinsic_pct", format: "pct", goodMin: 15, badMax: -10 },
      { id: "fcf_y", label: "FCF Yield", field: "fcf_yield_pct", format: "pct", goodMin: 5, badMax: 2 },
      { id: "us_score", label: "Uncle Stock", field: "scores", scoreName: "uncle_stock_score", format: "score100", goodMin: 65, badMax: 40 },
      { id: "val_score", label: "Value Score", field: "scores", scoreName: "value_score", format: "score100", goodMin: 65, badMax: 35 },
    ],
  },
  {
    id: "quality",
    label: "Qualité & MOAT",
    columns: [
      { id: "roic", label: "ROIC", field: "roic_pct", format: "pct", goodMin: 15, badMax: 7 },
      { id: "roe", label: "ROE", field: "roe_pct", format: "pct", goodMin: 15, badMax: 8 },
      { id: "gm", label: "Marge Brute", field: "gross_margin_pct", format: "pct", goodMin: 45, badMax: 22 },
      { id: "om", label: "Marge Op.", field: "op_margin_pct", format: "pct", goodMin: 18, badMax: 8 },
      { id: "nm", label: "Marge Nette", field: "net_margin_pct", format: "pct", goodMin: 12, badMax: 5 },
      { id: "icr", label: "ICR", field: "interest_coverage", format: "x", goodMin: 8, badMax: 3 },
      { id: "piotroski", label: "Piotroski F", field: "piotroski_f", format: "score9", goodMin: 7, badMax: 4 },
      { id: "altman", label: "Altman Z", field: "altman_z", format: "num", goodMin: 3, badMax: 1.8 },
      { id: "qual_score", label: "Quality", field: "scores", scoreName: "quality_score", format: "score100", goodMin: 65, badMax: 40 },
      { id: "fh_score", label: "Fin. Health", field: "scores", scoreName: "financial_health_score", format: "score100", goodMin: 65, badMax: 40 },
    ],
  },
  {
    id: "dividends",
    label: "Dividendes & Rente",
    columns: [
      { id: "div_y", label: "Div Yield", field: "dividend_yield_pct", format: "pct", goodMin: 3, badMax: 1 },
      { id: "div_5y", label: "Div 5y CAGR", field: "div_cagr_5y_pct", format: "pct", goodMin: 5, badMax: 0, showTrendArrow: true },
      { id: "payout", label: "Payout %", field: "payout_ratio_pct", format: "pct", lowerIsBetter: true, goodMin: 65, badMax: 90 },
      { id: "fcf_payout", label: "FCF Payout", field: "fcf_payout_pct", format: "pct", lowerIsBetter: true, goodMin: 65, badMax: 95 },
      { id: "chowder", label: "Chowder", field: "chowder_score", format: "num", goodMin: 12, badMax: 7 },
      { id: "roic", label: "ROIC", field: "roic_pct", format: "pct", goodMin: 12, badMax: 6 },
      { id: "pe", label: "P/E", field: "pe_ttm", format: "x", lowerIsBetter: true, goodMin: 16, badMax: 28 },
      { id: "mos", label: "Décote VI", field: "mos_intrinsic_pct", format: "pct", goodMin: 15, badMax: -10 },
      { id: "us_score", label: "Uncle Stock", field: "scores", scoreName: "uncle_stock_score", format: "score100", goodMin: 65, badMax: 40 },
    ],
  },
  {
    id: "growth_tech",
    label: "Croissance & Technique",
    columns: [
      { id: "rev_3y", label: "Rev 3y", field: "rev_cagr_3y_pct", format: "pct", goodMin: 8, badMax: 0, showTrendArrow: true },
      { id: "rev_5y", label: "Rev 5y", field: "rev_cagr_5y_pct", format: "pct", goodMin: 6, badMax: 0, showTrendArrow: true },
      { id: "eps_3y", label: "EPS 3y", field: "eps_cagr_3y_pct", format: "pct", goodMin: 10, badMax: 0, showTrendArrow: true },
      { id: "rsi", label: "RSI 14", field: "rsi_14", format: "num", goodMin: 40, badMax: 75 },
      { id: "dist200", label: "vs MM200", field: "dist_sma200_pct", format: "pct", goodMin: 0, badMax: -10, showTrendArrow: true },
      { id: "st", label: "Supertrend", field: "supertrend_dir", format: "dir", goodMin: 1, badMax: -1 },
      { id: "iso", label: "IsoPress 20/50", field: "isopressure_20_50_diff", format: "num", goodMin: 0.1, badMax: -0.1, showTrendArrow: true },
      { id: "beta", label: "Bêta", field: "beta", format: "num", lowerIsBetter: true, goodMin: 1.0, badMax: 1.4 },
    ],
  },
];

export function getCockpitViewById(viewId: string): CockpitColumnView {
  return COCKPIT_COLUMN_VIEWS.find(v => v.id === viewId) || COCKPIT_COLUMN_VIEWS[0];
}

export function getScreenerFieldValue(row: ScreenerRow, col: CockpitColumnDef): number | null {
  if (col.scoreName) {
    const scoreMap = row.scores;
    if (!scoreMap || typeof scoreMap !== "object") return null;
    const raw = scoreMap[col.scoreName];
    return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
  }
  const raw = (row as Record<string, unknown>)[col.field];
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

export function evaluateCockpitTone(val: number | null, col: CockpitColumnDef): CockpitTone {
  if (val === null || !Number.isFinite(val)) return "neutral";
  if (col.format === "dir") {
    if (val > 0) return "good";
    if (val < 0) return "bad";
    return "neutral";
  }
  if (col.lowerIsBetter) {
    if (col.goodMin !== undefined && val > 0 && val <= col.goodMin) return "good";
    if (col.badMax !== undefined && (val >= col.badMax || val <= 0)) return "bad";
    return "neutral";
  }
  if (col.goodMin !== undefined && val >= col.goodMin) return "good";
  if (col.badMax !== undefined && val <= col.badMax) return "bad";
  return "neutral";
}

export function formatCockpitValue(val: number | null, col: CockpitColumnDef): string {
  if (val === null || !Number.isFinite(val)) return "—";
  if (col.format === "dir") {
    return val > 0 ? "▲ Haussier" : val < 0 ? "▼ Baissier" : "—";
  }
  const arrow = col.showTrendArrow ? (val > 0.05 ? "↗ " : val < -0.05 ? "↘ " : "") : "";
  if (col.format === "pct") return `${arrow}${val.toFixed(1)}%`;
  if (col.format === "x") return `${arrow}${val.toFixed(2)}×`;
  if (col.format === "score100") return `${Math.round(val)}%`;
  if (col.format === "score9") return `${val.toFixed(1)}`;
  return `${arrow}${val.toFixed(2)}`;
}

export type CockpitRatioItem = {
  id: string;
  label: string;
  valueText: string;
  tone: CockpitTone;
};

function fmtNum(val: number | null | undefined, suffix = "", digits = 2, arrow = false): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  const prefix = arrow ? (val > 0.05 ? "↗ " : val < -0.05 ? "↘ " : "") : "";
  return `${prefix}${val.toFixed(digits)}${suffix}`;
}

export function buildCockpitRatioBlocks(dossier: FinancialDossier | null): {
  valuationVsIncome: CockpitRatioItem[];
  cashFlowAndReturns: CockpitRatioItem[];
  solvency: CockpitRatioItem[];
  liquidity: CockpitRatioItem[];
} {
  if (!dossier) {
    return { valuationVsIncome: [], cashFlowAndReturns: [], solvency: [], liquidity: [] };
  }
  const cv = dossier.capital_valuation;
  const h = dossier.header;
  const earningsYield = cv.pe_ttm && cv.pe_ttm > 0 ? 100 / cv.pe_ttm : null;
  const revYieldOnEv = cv.ev_revenue && cv.ev_revenue > 0 ? 100 / cv.ev_revenue : null;
  const mosPct =
    dossier.intrinsic_valuation?.summary?.corrected?.margin_of_safety_pct ??
    dossier.intrinsic_valuation?.summary?.unclestock?.margin_of_safety_pct ??
    null;
  const priceToIv =
    dossier.intrinsic_valuation?.summary?.corrected?.price_to_iv ??
    dossier.intrinsic_valuation?.summary?.unclestock?.price_to_iv ??
    null;
  const ivValue =
    dossier.intrinsic_valuation?.summary?.corrected?.intrinsic_value ??
    dossier.intrinsic_valuation?.summary?.unclestock?.intrinsic_value ??
    null;
  const analystTarget =
    dossier.stakeholders?.analysts?.target_price ?? cv.target_price ?? null;
  const currPrice = cv.price ?? null;
  const hybridTarget =
    analystTarget !== null && ivValue !== null
      ? (analystTarget + ivValue) / 2
      : ivValue ?? analystTarget;
  const analystUpside =
    analystTarget !== null && currPrice && currPrice > 0
      ? ((analystTarget - currPrice) / currPrice) * 100
      : null;
  const hybridUpside =
    hybridTarget !== null && currPrice && currPrice > 0
      ? ((hybridTarget - currPrice) / currPrice) * 100
      : null;
  const cur = dossier.currency || "";

  const valuationVsIncome: CockpitRatioItem[] = [
    {
      id: "analyst_target",
      label: "Obj. Analystes (marché)",
      valueText:
        analystTarget !== null
          ? `${analystTarget.toFixed(2)} ${cur}${analystUpside !== null ? ` (${analystUpside >= 0 ? "+" : ""}${analystUpside.toFixed(1)}%)` : ""}`
          : "—",
      tone: analystUpside !== null ? (analystUpside >= 10 ? "good" : analystUpside <= -10 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "hybrid_target",
      label: "Cible hybride Uncle Stock",
      valueText:
        hybridTarget !== null
          ? `${hybridTarget.toFixed(2)} ${cur}${hybridUpside !== null ? ` (${hybridUpside >= 0 ? "+" : ""}${hybridUpside.toFixed(1)}%)` : ""}`
          : "—",
      tone: hybridUpside !== null ? (hybridUpside >= 10 ? "good" : hybridUpside <= -10 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "intrinsic_val",
      label: "Valeur Intrinsèque (VI)",
      valueText: ivValue !== null ? `${ivValue.toFixed(2)} ${cur}` : "—",
      tone: mosPct !== null ? (mosPct >= 15 ? "good" : mosPct <= -15 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "rev_yield_ev",
      label: "Revenue yield on EV",
      valueText: fmtNum(revYieldOnEv, "%", 1),
      tone: revYieldOnEv !== null ? (revYieldOnEv >= 35 ? "good" : revYieldOnEv < 15 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "rev_growth",
      label: "Revenue growth (YoY)",
      valueText: fmtNum(cv.rev_growth_q_yoy, "%", 1, true),
      tone: cv.rev_growth_q_yoy !== null ? (cv.rev_growth_q_yoy >= 5 ? "good" : cv.rev_growth_q_yoy < 0 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "ev_revenue",
      label: "EV / Revenue",
      valueText: fmtNum(cv.ev_revenue, "×", 2),
      tone: cv.ev_revenue !== null ? (cv.ev_revenue <= 2.5 ? "good" : cv.ev_revenue >= 6 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "pe_ttm",
      label: "P/E ratio (TTM)",
      valueText: fmtNum(cv.pe_ttm, "×", 2),
      tone: cv.pe_ttm !== null ? (cv.pe_ttm > 0 && cv.pe_ttm <= 16 ? "good" : cv.pe_ttm >= 28 || cv.pe_ttm <= 0 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "pe_forward",
      label: "P/E forward",
      valueText: fmtNum(cv.pe_forward, "×", 2),
      tone: cv.pe_forward !== null ? (cv.pe_forward > 0 && cv.pe_forward <= 15 ? "good" : cv.pe_forward >= 26 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "earnings_yield",
      label: "Earnings yield",
      valueText: fmtNum(earningsYield, "%", 2),
      tone: earningsYield !== null ? (earningsYield >= 6 ? "good" : earningsYield < 3.5 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "peg",
      label: "PEG ratio",
      valueText: fmtNum(cv.peg, "×", 2),
      tone: cv.peg !== null ? (cv.peg > 0 && cv.peg <= 1.2 ? "good" : cv.peg >= 2.2 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "price_to_iv",
      label: "Price / Valeur Intrinsèque",
      valueText: fmtNum(priceToIv, "×", 2),
      tone: priceToIv !== null ? (priceToIv <= 0.9 ? "good" : priceToIv >= 1.2 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "mos_pct",
      label: "Marge de Sécurité (VI)",
      valueText: fmtNum(mosPct, "%", 1, true),
      tone: mosPct !== null ? (mosPct >= 15 ? "good" : mosPct <= -15 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "div_yield",
      label: "Dividend yield",
      valueText: fmtNum(h.dividend_yield_pct, "%", 2),
      tone: h.dividend_yield_pct !== null ? (h.dividend_yield_pct >= 2.5 ? "good" : "neutral") : "neutral",
    },
  ];

  const cashFlowAndReturns: CockpitRatioItem[] = [
    {
      id: "ev_ebitda",
      label: "EV / EBITDA",
      valueText: fmtNum(cv.ev_ebitda, "×", 2),
      tone: cv.ev_ebitda !== null ? (cv.ev_ebitda > 0 && cv.ev_ebitda <= 11 ? "good" : cv.ev_ebitda >= 18 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "pb",
      label: "Price / Book (P/B)",
      valueText: fmtNum(cv.pb, "×", 2),
      tone: cv.pb !== null ? (cv.pb > 0 && cv.pb <= 2.5 ? "good" : cv.pb >= 6 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "gross_margin",
      label: "Marge brute (TTM)",
      valueText: fmtNum(cv.gross_margin_ttm, "%", 1),
      tone: cv.gross_margin_ttm !== null ? (cv.gross_margin_ttm >= 40 ? "good" : cv.gross_margin_ttm < 20 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "op_margin",
      label: "Marge opérationnelle",
      valueText: fmtNum(cv.op_margin_ttm, "%", 1),
      tone: cv.op_margin_ttm !== null ? (cv.op_margin_ttm >= 16 ? "good" : cv.op_margin_ttm < 7 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "net_margin",
      label: "Marge nette",
      valueText: fmtNum(cv.net_margin_ttm, "%", 1),
      tone: cv.net_margin_ttm !== null ? (cv.net_margin_ttm >= 12 ? "good" : cv.net_margin_ttm < 5 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "roe",
      label: "ROE (TTM)",
      valueText: fmtNum(cv.roe_ttm, "%", 1),
      tone: cv.roe_ttm !== null ? (cv.roe_ttm >= 15 ? "good" : cv.roe_ttm < 8 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "roa",
      label: "ROA (TTM)",
      valueText: fmtNum(cv.roa_ttm, "%", 1),
      tone: cv.roa_ttm !== null ? (cv.roa_ttm >= 7 ? "good" : cv.roa_ttm < 3 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "eps_growth",
      label: "Croissance BPA (YoY)",
      valueText: fmtNum(cv.eps_growth_q_yoy, "%", 1, true),
      tone: cv.eps_growth_q_yoy !== null ? (cv.eps_growth_q_yoy >= 6 ? "good" : cv.eps_growth_q_yoy < 0 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "beta",
      label: "Bêta (volatilité)",
      valueText: fmtNum(h.beta, "", 2),
      tone: h.beta !== null ? (h.beta <= 0.95 ? "good" : h.beta >= 1.35 ? "bad" : "neutral") : "neutral",
    },
  ];

  const latestFromTable = (candidates: readonly string[]): number | null => {
    const vals = findAnnualRow(dossier, candidates);
    if (!vals) return null;
    for (let i = vals.length - 1; i >= 0; i--) {
      const v = vals[i];
      if (typeof v === "number" && Number.isFinite(v)) return v;
    }
    return null;
  };

  const debtToEquity = latestFromTable(["debt_to_equity", "dette / fonds propres", "net_debt_equity"]);
  const netDebtEbitda = latestFromTable(["net_debt_ebitda", "dette nette / ebitda", "dettes / ebitda"]);
  const icr = latestFromTable(["interest_coverage", "couverture des intérêts", "icr"]);
  const debtRatio = latestFromTable(["debt_ratio", "ratio d'endettement", "debt_to_assets"]);
  const fcfToDebt = latestFromTable(["fcf_to_debt", "fcf / dette"]);
  const currentRatio = latestFromTable(["current_ratio", "liquidité générale"]);
  const quickRatio = latestFromTable(["quick_ratio", "liquidité réduite"]);

  const solvency: CockpitRatioItem[] = [
    {
      id: "debt_ratio",
      label: "Debt ratio",
      valueText: fmtNum(debtRatio, "%", 1),
      tone: debtRatio !== null ? (debtRatio <= 45 ? "good" : debtRatio >= 70 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "debt_to_equity",
      label: "Net Debt / Equity",
      valueText: fmtNum(debtToEquity, "%", 1),
      tone: debtToEquity !== null ? (debtToEquity <= 60 ? "good" : debtToEquity >= 120 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "net_debt_ebitda",
      label: "Net Debt / EBITDA",
      valueText: fmtNum(netDebtEbitda, "×", 2),
      tone: netDebtEbitda !== null ? (netDebtEbitda <= 2.0 ? "good" : netDebtEbitda >= 3.5 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "fcf_to_debt",
      label: "FCF / Long-Term Debt",
      valueText: fmtNum(fcfToDebt, "%", 1),
      tone: fcfToDebt !== null ? (fcfToDebt >= 20 ? "good" : fcfToDebt < 10 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "icr",
      label: "Interest Coverage (ICR)",
      valueText: fmtNum(icr, "×", 2),
      tone: icr !== null ? (icr >= 8 ? "good" : icr < 3 ? "bad" : "neutral") : "neutral",
    },
  ];

  const liquidity: CockpitRatioItem[] = [
    {
      id: "current_ratio",
      label: "Current Ratio",
      valueText: fmtNum(currentRatio, "×", 2),
      tone: currentRatio !== null ? (currentRatio >= 1.3 ? "good" : currentRatio < 1.0 ? "bad" : "neutral") : "neutral",
    },
    {
      id: "quick_ratio",
      label: "Quick / Flow Ratio",
      valueText: fmtNum(quickRatio, "×", 2),
      tone: quickRatio !== null ? (quickRatio >= 1.0 ? "good" : quickRatio < 0.8 ? "bad" : "neutral") : "neutral",
    },
  ];

  return { valuationVsIncome, cashFlowAndReturns, solvency, liquidity };
}

export function matchesMetricSearch(label: string, extra: string | undefined, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return `${label} ${extra || ""}`.toLowerCase().includes(q);
}

export type CockpitChartSeries = {
  id: string;
  label: string;
  color: string;
  isPrice?: boolean;
  values: (number | null)[];
};

export type CockpitChartDataset = {
  years: string[];
  incomeSeries: CockpitChartSeries[];
  cashFlowSeries: CockpitChartSeries[];
  profitabilitySeries: CockpitChartSeries[];
};

function findAnnualRow(
  dossier: FinancialDossier,
  candidates: readonly string[],
): (number | null)[] | null {
  const allRows = [
    ...(dossier.annual_tables?.summary || []),
    ...(dossier.annual_tables?.profitability || []),
    ...(dossier.annual_tables?.solvency || []),
    ...(dossier.annual_tables?.distribution || []),
    ...(dossier.annual_tables?.efficiency || []),
  ];
  const lowered = candidates.map(k => k.toLowerCase());
  for (const row of allRows) {
    const { key: rowId, label: rowLabel, values } = row;
    const rk = (rowId || "").toLowerCase();
    const rl = (rowLabel || "").toLowerCase();
    if (lowered.some(cand => rk === cand || rk.includes(cand) || rl.includes(cand))) {
      return values || null;
    }
  }
  return null;
}

export function extractCockpitChartDataset(
  dossier: FinancialDossier | null,
  annualPricesByYear?: Record<string, number | null>,
): CockpitChartDataset {
  const years = dossier?.annual_tables?.years || [];
  if (!dossier || years.length === 0) {
    return { years: [], incomeSeries: [], cashFlowSeries: [], profitabilitySeries: [] };
  }

  const priceVals = years.map(yr => {
    if (annualPricesByYear && annualPricesByYear[yr] !== undefined) {
      return annualPricesByYear[yr];
    }
    const pts = dossier.performance_chart || [];
    const matching = pts.filter(p => (p.date || "").startsWith(yr));
    if (matching.length > 0) return matching[matching.length - 1].price;
    return null;
  });

  const rev = findAnnualRow(dossier, ["revenue", "chiffre d'affaires", "total_revenue"]);
  const ebit = findAnnualRow(dossier, ["ebit", "operating_income", "résultat opérationnel"]);
  const ni = findAnnualRow(dossier, ["net_income", "résultat net"]);
  const cfo = findAnnualRow(dossier, ["operating_cash_flow", "cfo", "flux opérationnel"]);
  const fcf = findAnnualRow(dossier, ["free_cash_flow", "fcf", "cash-flow libre"]);
  const capex = findAnnualRow(dossier, ["capex", "investissements"]);

  const incomeSeries: CockpitChartSeries[] = [];
  if (rev) incomeSeries.push({ id: "revenue", label: "Chiffre d'affaires", color: "#3b82f6", values: rev });
  if (ebit) incomeSeries.push({ id: "ebit", label: "EBIT", color: "#f59e0b", values: ebit });
  if (ni) incomeSeries.push({ id: "net_income", label: "Résultat net", color: "#10b981", values: ni });
  if (priceVals.some(v => v !== null)) {
    incomeSeries.push({ id: "price", label: "Cours", color: "#94a3b8", isPrice: true, values: priceVals });
  }

  const cashFlowSeries: CockpitChartSeries[] = [];
  if (cfo) cashFlowSeries.push({ id: "cfo", label: "CFO", color: "#06b6d4", values: cfo });
  if (fcf) cashFlowSeries.push({ id: "fcf", label: "FCF", color: "#22c55e", values: fcf });
  if (capex) cashFlowSeries.push({ id: "capex", label: "CapEx", color: "#f97316", values: capex });
  if (priceVals.some(v => v !== null)) {
    cashFlowSeries.push({ id: "price", label: "Cours", color: "#94a3b8", isPrice: true, values: priceVals });
  }

  const grossMargin = findAnnualRow(dossier, ["gross_margin", "marge brute"]);
  const roic = findAnnualRow(dossier, ["roic", "croic", "roce"]);
  const roe = findAnnualRow(dossier, ["roe", "rendement des fonds propres"]);

  const profitabilitySeries: CockpitChartSeries[] = [];
  if (grossMargin) profitabilitySeries.push({ id: "gross_margin", label: "Marge brute %", color: "#3b82f6", values: grossMargin });
  if (roic) profitabilitySeries.push({ id: "roic", label: "ROIC / ROCE %", color: "#f97316", values: roic });
  if (roe) profitabilitySeries.push({ id: "roe", label: "ROE %", color: "#10b981", values: roe });
  if (priceVals.some(v => v !== null)) {
    profitabilitySeries.push({ id: "price", label: "Cours", color: "#94a3b8", isPrice: true, values: priceVals });
  }

  return { years, incomeSeries, cashFlowSeries, profitabilitySeries };
}

/** Transforme une valeur pour l'affichage linéaire ou logarithmique sécurisé (`<= 0` -> `null` en log). */
export function scaleChartValue(val: number | null, logScale: boolean): number | null {
  if (val === null || !Number.isFinite(val)) return null;
  if (!logScale) return val;
  if (val <= 0) return null;
  return Math.log10(val);
}
