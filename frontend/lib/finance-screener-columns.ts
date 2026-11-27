/** Logique pure du Screener : colonnes dynamiques, formatage universel des cellules et conversion des règles. */

import type {
  ScreenerAssetType,
  ScreenerFieldMeta,
  ScreenerPreset,
  ScreenerQueryRequest,
  ScreenerRow,
  ScreenerRule,
  ScreenerTimeframe,
} from "./finance-api";

export type EditableRule = {
  id: string;
  kind: "metric" | "compare" | "signal" | "score";
  field: string;
  op: string;
  value: string;
  valueMax: string;
  left: string;
  right: string;
  multiplier: string;
  timeframe: "" | ScreenerTimeframe;
};

export type FormattedCell = {
  text: string;
  tone: "plain" | "pos" | "neg" | "badgePos" | "badgeNeg" | "badgeNeutral" | "rank";
  title?: string;
};

export const CUSTOM_COLUMNS_STORAGE_KEY = "clair:screener:customColumns:v2";

export const DEFAULT_CUSTOM_COLUMNS: readonly string[] = [
  "composite_rank_score",
  "market_cap_eur",
  "avg_turnover_3m_eur",
  "ev_ebit",
  "roic_pct",
  "fcf_yield_pct",
  "piotroski_f",
  "mos_intrinsic_pct",
  "iv_corrected",
  "score:uncle_stock_score",
  "score:quality_score",
  "score:value_score",
  "score:beneish_m_score",
  "us_advice",
];

export const SPECIAL_TEXT_COLUMNS: ReadonlyArray<{
  key: string;
  label: string;
  shortLabel: string;
  subgroup: string;
  description: string;
}> = [
  {
    key: "us_advice",
    label: "US · Advice (Verdict)",
    shortLabel: "Advice US",
    subgroup: "31 Scores Uncle Stock",
    description: "Recommandation synthétique Uncle Stock (Strong Buy, Buy, Hold, Sell…)",
  },
  {
    key: "us_categories",
    label: "US · Categories (Profils)",
    shortLabel: "Profils US",
    subgroup: "31 Scores Uncle Stock",
    description: "Profils qualitatifs attribués par Uncle Stock (Quality, Value, GARP, Dividend, Turnaround…)",
  },
];

let ruleSeq = 0;
export function nextEditableRuleId(): string {
  ruleSeq += 1;
  return `scr-rule-${ruleSeq}`;
}

export function ruleToEditable(rule: ScreenerRule): EditableRule {
  const tf = rule.timeframe ?? "";
  if (rule.kind === "compare") {
    return {
      id: nextEditableRuleId(),
      kind: "compare",
      field: "rsi_14",
      op: rule.op,
      value: "",
      valueMax: "",
      left: rule.left,
      right: rule.right,
      multiplier: rule.multiplier != null && rule.multiplier !== 1 ? String(rule.multiplier) : "",
      timeframe: tf,
    };
  }
  if (rule.kind === "signal") {
    const valStr = Array.isArray(rule.value) ? String(rule.value[0] ?? 1) : String(rule.value ?? 1);
    return {
      id: nextEditableRuleId(),
      kind: "signal",
      field: rule.field,
      op: "eq",
      value: valStr,
      valueMax: "",
      left: "price",
      right: "sma200",
      multiplier: "",
      timeframe: tf,
    };
  }
  const normalizedField =
    rule.kind === "score" && !rule.field.startsWith("score:") ? `score:${rule.field}` : rule.field;
  return {
    id: nextEditableRuleId(),
    kind: normalizedField.startsWith("score:") ? "score" : "metric",
    field: normalizedField,
    op: rule.op,
    value: rule.value != null ? String(rule.value) : "",
    valueMax: rule.value_max != null ? String(rule.value_max) : "",
    left: "price",
    right: "sma200",
    multiplier: "",
    timeframe: tf,
  };
}

export function editableToApiRules(
  rules: EditableRule[],
  fieldsByKey: Map<string, ScreenerFieldMeta>,
): ScreenerRule[] {
  const out: ScreenerRule[] = [];
  for (const r of rules) {
    const tfPart = r.timeframe ? { timeframe: r.timeframe } : {};
    if (r.kind === "compare") {
      if (r.left && r.right && r.left !== r.right) {
        const multNum = r.multiplier.trim() !== "" ? Number(r.multiplier.replace(",", ".")) : undefined;
        const multPart = multNum != null && Number.isFinite(multNum) && multNum !== 1 ? { multiplier: multNum } : {};
        out.push({
          kind: "compare",
          left: r.left,
          op: (["gt", "gte", "lt", "lte"].includes(r.op) ? r.op : "gt") as "gt" | "gte" | "lt" | "lte",
          right: r.right,
          ...multPart,
          ...tfPart,
        });
      }
      continue;
    }

    const meta = fieldsByKey.get(r.field);
    const isScoreField = r.field.startsWith("score:");
    if (!meta && !isScoreField) continue;

    if ((r.kind === "signal" || meta?.type === "signal") && !isScoreField) {
      const n = Number(r.value);
      if (Number.isFinite(n)) {
        out.push({ kind: "signal", field: r.field, op: "eq", value: n, ...tfPart });
      }
      continue;
    }

    const apiKind: "metric" | "score" = isScoreField ? "score" : "metric";
    const apiField = isScoreField ? r.field.slice(6) : r.field;

    if (r.op === "between") {
      const lo = Number(r.value.replace(",", "."));
      const hi = Number(r.valueMax.replace(",", "."));
      if (Number.isFinite(lo) && Number.isFinite(hi)) {
        out.push({ kind: apiKind, field: apiField, op: "between", value: lo, value_max: hi, ...tfPart });
      }
      continue;
    }

    if (r.op === "is_not_null") {
      out.push({ kind: apiKind, field: apiField, op: "is_not_null", ...tfPart });
      continue;
    }

    const v = Number(r.value.replace(",", "."));
    if (r.value.trim() !== "" && Number.isFinite(v)) {
      out.push({
        kind: apiKind,
        field: apiField,
        op: (["gt", "gte", "lt", "lte", "eq", "neq"].includes(r.op) ? r.op : "gte") as
          | "gt"
          | "gte"
          | "lt"
          | "lte"
          | "eq"
          | "neq",
        value: v,
        ...tfPart,
      });
    }
  }
  return out;
}

export function getPresetRulesForMode(preset: ScreenerPreset, mode: "strict" | "relaxed"): ScreenerRule[] {
  if (mode === "relaxed" && preset.relaxed_rules && preset.relaxed_rules.length > 0) {
    return preset.relaxed_rules;
  }
  return preset.rules;
}

export function loadSavedScreenerColumns(): string[] {
  if (typeof window === "undefined") return [...DEFAULT_CUSTOM_COLUMNS];
  try {
    const raw = window.localStorage.getItem(CUSTOM_COLUMNS_STORAGE_KEY);
    if (!raw) return [...DEFAULT_CUSTOM_COLUMNS];
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const valid = parsed.filter((x): x is string => typeof x === "string" && x.trim().length > 0);
      if (valid.length > 0) return valid;
    }
  } catch {
    /* fallback mémoire en contexte sandboxé */
  }
  return [...DEFAULT_CUSTOM_COLUMNS];
}

export function saveScreenerColumns(cols: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CUSTOM_COLUMNS_STORAGE_KEY, JSON.stringify(cols));
  } catch {
    /* ignore storage quota / sandbox */
  }
}

export function shortColumnHeader(colKey: string, meta?: ScreenerFieldMeta): string {
  const special = SPECIAL_TEXT_COLUMNS.find(s => s.key === colKey);
  if (special) return special.shortLabel;
  if (colKey === "composite_rank_score") return "Rang /100";
  if (colKey === "market_cap_eur") return "Cap. (€)";
  if (colKey === "avg_turnover_3m_eur") return "Liq. 3M";
  if (colKey === "p_ncav") return "P/NCAV";
  if (colKey === "net_cash_to_mcap_pct") return "Cash/Cap";
  if (colKey === "shares_change_3y_pct") return "Act. 3A";
  if (colKey === "shares_cagr_3y_pct") return "Rachat/an";
  if (colKey === "shareholder_yield_pct") return "Sh. Yield";
  if (colKey === "gp_to_assets_pct") return "GP/Actifs";
  if (colKey === "roe_5y_avg_pct") return "ROE 5A";
  if (colKey === "fcf_to_ni_pct") return "FCF/RN";
  if (colKey === "interest_coverage") return "EBIT/Int.";
  if (colKey === "eps_cagr_5y_pct") return "BPA 5A";
  if (colKey === "rule_of_40_pct") return "Rule 40";
  if (colKey === "ebit_margin_exp_3y_pts") return "ΔMarge 3A";
  if (colKey === "fcf_ev_yield_pct") return "FCF/EV";
  if (colKey === "capex_to_cfo_pct") return "Capex/CFO";
  if (colKey === "chowder_score") return "Chowder";
  if (colKey === "fcf_payout_pct") return "Payout FCF";
  if (colKey === "div_cagr_5y_pct") return "Div. 5A";
  if (colKey === "rs_12m_pct") return "RS 12M";
  if (colKey === "eps_q_yoy_pct") return "BPA T/T";
  if (colKey === "dist_52w_high_pct") return "vs +Haut 52S";
  if (colKey === "piotroski_f_prev") return "Pio. N-1";
  if (colKey === "iv_corrected") return "VI Corr.";
  if (colKey === "price_to_iv") return "Cours/VI";
  if (colKey === "economic_spread_pct") return "ROIC−WACC";
  if (!meta) return colKey.replace(/^score:/, "");
  return meta.label
    .replace(/^US · /, "")
    .replace(/\s*\([^)]*\)\s*$/, "")
    .trim();
}

function fmtCompactMoney(v: number, suffix = ""): string {
  const abs = Math.abs(v);
  if (abs >= 1e12) return `${(v / 1e12).toFixed(2)} T${suffix}`;
  if (abs >= 1e9) return `${(v / 1e9).toFixed(1)} Md${suffix}`;
  if (abs >= 1e6) return `${(v / 1e6).toFixed(0)} M${suffix}`;
  if (abs >= 1e3) return `${(v / 1e3).toFixed(0)} k${suffix}`;
  return `${v.toFixed(0)}${suffix}`;
}

export function extractScreenerNumeric(row: ScreenerRow, colKey: string): number | null {
  if (colKey.startsWith("score:")) {
    const sid = colKey.slice(6);
    const direct = row[colKey];
    if (typeof direct === "number" && Number.isFinite(direct)) return direct;
    const fromMap = row.scores?.[sid];
    return typeof fromMap === "number" && Number.isFinite(fromMap) ? fromMap : null;
  }
  const raw = row[colKey];
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

export function formatScreenerCellValue(
  row: ScreenerRow,
  colKey: string,
  meta?: ScreenerFieldMeta,
): FormattedCell {
  if (colKey === "us_advice") {
    const adv = typeof row.us_advice === "string" ? row.us_advice.trim() : "";
    if (!adv) return { text: "—", tone: "plain" };
    const low = adv.toLowerCase();
    const tone = low.includes("buy") ? "badgePos" : low.includes("sell") ? "badgeNeg" : "badgeNeutral";
    return { text: adv, tone };
  }
  if (colKey === "us_categories") {
    const cats = typeof row.us_categories === "string" ? row.us_categories.trim() : "";
    if (!cats) return { text: "—", tone: "plain" };
    return { text: cats.length > 26 ? `${cats.slice(0, 24)}…` : cats, tone: "badgeNeutral", title: cats };
  }

  const val = extractScreenerNumeric(row, colKey);
  if (val == null) return { text: "—", tone: "plain" };

  if (colKey === "composite_rank_score") {
    const tone = val >= 75 ? "badgePos" : val >= 45 ? "rank" : "badgeNeutral";
    return { text: `${val.toFixed(1)}`, tone, title: "Score de rang centile pondéré sur 100" };
  }

  if (colKey === "market_cap_eur") {
    return { text: fmtCompactMoney(val, "€"), tone: "plain" };
  }
  if (colKey === "market_cap") {
    return { text: fmtCompactMoney(val), tone: "plain" };
  }
  if (colKey === "avg_turnover_3m_eur") {
    return { text: `${fmtCompactMoney(val, "€")}/j`, tone: val >= 150_000 ? "plain" : "neg" };
  }

  if (meta?.type === "signal") {
    if (colKey === "supertrend_dir") {
      return val === 1 ? { text: "Haussier", tone: "badgePos" } : { text: "Baissier", tone: "badgeNeg" };
    }
    const matched = meta.options?.find(o => o.value === val);
    if (matched) {
      return { text: val > 0 ? "Oui" : "Non", tone: val > 0 ? "badgePos" : "badgeNeg", title: matched.label };
    }
    return { text: val > 0 ? "Oui" : "Non", tone: val > 0 ? "badgePos" : "badgeNeutral" };
  }

  if (colKey === "score:beneish_m_score") {
    return {
      text: val.toFixed(2),
      tone: val <= -1.78 ? "badgePos" : "badgeNeg",
      title: val <= -1.78 ? "Zone saine (≤ -1,78)" : "Alerte comptable (> -1,78)",
    };
  }
  if (colKey === "score:trap_score" || colKey === "score:montier_c_score") {
    return { text: val.toFixed(1), tone: val <= 2 ? "badgePos" : val >= 5 ? "badgeNeg" : "plain" };
  }
  if (colKey.startsWith("score:")) {
    const unit = meta?.unit;
    if (unit === "pct") return { text: `${val.toFixed(1)}%`, tone: "plain" };
    if (unit === "index") {
      return { text: `${val.toFixed(0)}/100`, tone: val >= 70 ? "badgePos" : val < 40 ? "badgeNeg" : "badgeNeutral" };
    }
    return { text: val.toFixed(1), tone: "plain" };
  }

  const unit = meta?.unit;
  if (unit === "score9") {
    return { text: `${val.toFixed(0)}/9`, tone: val >= 7 ? "badgePos" : val <= 3 ? "badgeNeg" : "badgeNeutral" };
  }
  if (unit === "currency") {
    return { text: `${val.toFixed(2)} ${row.currency || ""}`.trim(), tone: "plain" };
  }
  if (unit === "pct") {
    const signed =
      colKey.startsWith("change_") ||
      colKey.startsWith("dist_") ||
      colKey.includes("yoy") ||
      colKey.includes("cagr") ||
      colKey === "mos_intrinsic_pct" ||
      colKey === "ebit_margin_exp_3y_pts" ||
      colKey === "shares_change_3y_pct" ||
      colKey === "economic_spread_pct";
    const suffix = colKey === "ebit_margin_exp_3y_pts" ? " pts" : "%";
    const text = `${signed && val > 0 ? "+" : ""}${val.toFixed(1)}${suffix}`;
    if (colKey === "shares_change_3y_pct" || colKey === "shares_cagr_3y_pct") {
      return { text, tone: val <= 0 ? "pos" : "neg" };
    }
    if (signed) {
      return { text, tone: val > 0 ? "pos" : val < 0 ? "neg" : "plain" };
    }
    return { text, tone: "plain" };
  }
  if (colKey === "fcf_ttm_m" || colKey === "net_debt_m") {
    const tone = colKey === "fcf_ttm_m" ? (val > 0 ? "pos" : "neg") : val <= 0 ? "pos" : "plain";
    return { text: `${val.toFixed(1)} M€`, tone };
  }
  if (unit === "index") {
    return { text: val.toFixed(1), tone: colKey === "rs_12m_pct" && val >= 75 ? "pos" : "plain" };
  }
  const xCols = new Set([
    "pe_ttm",
    "pe_forward",
    "ev_ebitda",
    "ev_ebit",
    "ev_fcf",
    "pb_ratio",
    "ps_ratio",
    "p_ncav",
    "net_debt_ebitda",
    "interest_coverage",
    "price_to_iv",
  ]);
  return { text: `${val.toFixed(2)}${xCols.has(colKey) ? "×" : ""}`, tone: "plain" };
}

export function buildScreenerQueryPayload(params: {
  timeframe: ScreenerTimeframe;
  assetType: ScreenerAssetType;
  universeType: "all" | "watchlist";
  universeValue: string;
  selectedIndices: string[];
  selectedZones: string[];
  selectedCountries: string[];
  selectedExchanges: string[];
  currencyFilter: string;
  capCategoryFilter: string;
  searchText: string;
  sectorFilter: string;
  onlyWithFundamentals: boolean;
  activePresetId: string | null;
  presetMode: "strict" | "relaxed";
  liquidityEnabled: boolean;
  minTurnoverKeur: number;
  excludeFinancialsReits: boolean;
  excludeUtilities: boolean;
  beneishGuardrail: boolean;
  adviceFilter: string;
  categoryFilter: string;
  apiRules: ScreenerRule[];
  sortBy: string;
  sortDir: "asc" | "desc";
  limit?: number;
}): ScreenerQueryRequest {
  const minTurnEur =
    params.liquidityEnabled && Number.isFinite(params.minTurnoverKeur) && params.minTurnoverKeur > 0
      ? Math.round(params.minTurnoverKeur * 1000)
      : null;

  return {
    timeframe: params.timeframe,
    asset_type: params.assetType,
    universe_type: params.universeType,
    universe_value: params.universeType === "all" ? null : params.universeValue || null,
    index_codes: params.selectedIndices,
    market_zones: params.selectedZones,
    countries: params.selectedCountries,
    exchanges: params.selectedExchanges,
    currency: params.currencyFilter,
    cap_category: params.capCategoryFilter,
    search: params.searchText,
    sector: params.sectorFilter,
    only_with_fundamentals: params.onlyWithFundamentals,
    preset_id: params.activePresetId || "",
    preset_mode: params.presetMode,
    apply_preset_rules: false,
    min_turnover_3m_eur: minTurnEur,
    exclude_financials_reits: params.excludeFinancialsReits,
    exclude_utilities: params.excludeUtilities,
    beneish_guardrail: params.beneishGuardrail,
    advice_filter: params.adviceFilter,
    category_filter: params.categoryFilter,
    rules: params.apiRules,
    sort_by: params.sortBy,
    sort_dir: params.sortDir,
    limit: params.limit ?? 120,
    offset: 0,
  };
}
