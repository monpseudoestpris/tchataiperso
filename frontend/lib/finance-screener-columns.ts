/** Logique pure du Screener : colonnes dynamiques, formatage universel des cellules et conversion des règles. */

import type {
  ScreenerAssetType,
  ScreenerFieldMeta,
  ScreenerPreset,
  ScreenerQueryRequest,
  ScreenerRow,
  ScreenerRule,
  ScreenerScoringMethod,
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
    subgroup: "31 Scores Fondamentaux",
    description: "Recommandation synthétique globale (Strong Buy, Buy, Hold, Sell…)",
  },
  {
    key: "us_categories",
    label: "US · Categories (Profils)",
    shortLabel: "Profils US",
    subgroup: "31 Scores Fondamentaux",
    description: "Profils qualitatifs attribués au titre (Quality, Value, GARP, Dividend, Turnaround…)",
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
  if (colKey === "p_nnwc") return "P/NNWC";
  if (colKey === "p_tbv") return "P/TBV";
  if (colKey === "p_gp") return "P/GP";
  if (colKey === "p_cfo") return "P/CFO";
  if (colKey === "ev_sales") return "EV/CA";
  if (colKey === "allen_ev_ebitda") return "Allen EV/EB";
  if (colKey === "ebit_yield_pct") return "EBIT Yield";
  if (colKey === "change_6m_vs_sector_pct") return "6M vs Sect.";
  if (colKey === "change_3y_pct") return "3A";
  if (colKey === "change_5y_pct") return "5A";
  if (colKey === "change_10y_pct") return "10A";
  if (colKey === "change_20y_pct") return "20A";
  if (colKey === "cagr_5y_pct") return "CAGR 5A";
  if (colKey === "cagr_10y_pct") return "CAGR 10A";
  if (colKey === "volatility_5y_pct") return "Vol. 5A";
  if (colKey === "max_drawdown_5y_pct") return "MaxDD 5A";
  if (colKey === "sharpe_5y") return "Sharpe 5A";
  if (colKey === "sortino_5y") return "Sortino 5A";
  if (colKey === "ni_cagr_5y_pct") return "RN 5A";
  if (colKey === "net_debt_to_equity_pct") return "DN/FP";
  if (colKey === "fcf_to_lt_debt_5y_pct") return "FCF/DLT 5A";
  if (colKey === "piotroski_5y_avg") return "Pio. 5A";
  if (colKey === "ev_eur_m") return "VE (€)";
  if (colKey === "ebit_ttm_m") return "EBIT (€)";
  if (colKey === "ebitda_ttm_m") return "EBITDA (€)";
  if (colKey === "cfo_ttm_m") return "CFO (€)";
  if (colKey === "eps_ttm_eur") return "BPA (€)";
  if (colKey === "price_eur") return "Cours (€)";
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
  if (colKey === "payout_ratio_pct") return "Payout RN";
  if (colKey === "div_cagr_3y_pct") return "Div. 3A";
  if (colKey === "div_cagr_5y_pct") return "Div. 5A";
  if (colKey === "div_cagr_10y_pct") return "Div. 10A";
  if (colKey === "div_consecutive_growth_years") return "Série (ans)";
  if (colKey === "div_consecutive_paid_years") return "Versé (ans)";
  if (colKey === "div_tier") return "Statut Div.";
  if (colKey === "div_safety_score") return "Sûreté /100";
  if (colKey === "div_payments_per_year") return "Fréq.";
  if (colKey === "div_forward_yield_pct") return "Rdt Prosp.";
  if (colKey === "div_ex_date") return "Ex-Div.";
  if (colKey === "rs_12m_pct") return "RS 12M";
  if (colKey === "eps_q_yoy_pct") return "BPA T/T";
  if (colKey === "dist_52w_high_pct") return "vs +Haut 52S";
  if (colKey === "piotroski_f_prev") return "Pio. N-1";
  if (colKey === "iv_corrected") return "VI Corr.";
  if (colKey === "price_to_iv") return "Cours/VI";
  if (colKey === "economic_spread_pct") return "ROIC−WACC";
  if (colKey === "amihud_illiq") return "Amihud";
  if (colKey === "zero_vol_days_pct") return "Jours 0 Vol";
  if (colKey === "altman_z_double_prime") return "Altman Z''";
  if (colKey === "altman_z_adapted") return "Altman Z/Z''";
  if (colKey === "fs_score_10") return "FS-Score";
  if (colKey === "tata_accruals_pct") return "TATA Accr.";
  if (colKey === "roiic_3y_pct") return "ROIIC 3A";
  if (colKey === "sgr_pct") return "SGR";
  if (colKey === "net_payout_yield_pct") return "Net Payout";
  if (colKey === "p_ffo") return "P/FFO";
  if (colKey === "ltv_pct") return "LTV";
  if (colKey === "rotce_pct") return "ROTCE";
  if (colKey === "rule_of_40_sbc_adj_pct") return "R40 ex-SBC";
  if (colKey === "mom_12_1_pct") return "Mom 12-1";
  if (colKey === "mom_6_1_pct") return "Mom 6-1";
  if (colKey === "vol_36m_pct") return "Vol. 36M";
  if (colKey === "risk_adj_mom_score") return "Mom/Risque";
  if (colKey === "frog_in_pan_id") return "Frog ID";
  if (colKey === "sue_score") return "SUE (σ)";
  if (colKey === "earnings_surprise_pct") return "Surp. BPA";
  if (colKey === "sma200_slope_20d_pct") return "Pente MM200";
  if (colKey === "minervini_score") return "Minervini";
  if (colKey === "minervini_7_rules") return "Minerv. /7";
  if (colKey === "weinstein_stage") return "Weinstein";
  if (colKey === "mansfield_rs") return "Mansfield RS";
  if (colKey === "dmi_bullish") return "Wilder DMI";
  if (colKey === "ttm_squeeze_state") return "TTM Squeeze";
  if (colKey === "boll_squeeze_6m") return "BB Sqz 6M";
  if (colKey === "atr_ratio_5_60") return "ATR 5/60";
  if (colKey === "vcp_detected") return "VCP";
  if (colKey === "nr7_inside_signal") return "NR7 / IB";
  if (colKey === "pocket_pivot_signal") return "Pocket Piv.";
  if (colKey === "episodic_pivot_signal") return "Episodic Piv.";
  if (colKey === "gap_open_pct") return "Gap 1J";
  if (colKey === "mfi_14") return "MFI (14)";
  if (colKey === "rsi_div") return "Div. RSI";
  if (colKey === "macd_div") return "Div. MACD";
  if (colKey === "stoch_div") return "Div. Stoch";
  if (colKey === "cci_div") return "Div. CCI";
  if (colKey === "mfi_div") return "Div. MFI";
  if (colKey === "obv_div") return "Div. OBV";
  if (colKey === "isopressure_div") return "Div. IsoP20";
  if (colKey === "div_bull_count") return "Confl. Div+";
  if (colKey === "div_bear_count") return "Confl. Div−";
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
  if (colKey === "div_ex_date") {
    const dt = typeof row.div_ex_date === "string" ? row.div_ex_date.trim() : "";
    if (!dt) return { text: "—", tone: "plain" };
    return { text: dt, tone: "plain", title: "Date de détachement du dividende (Ex-Dividend Date)" };
  }

  const val = extractScreenerNumeric(row, colKey);
  if (val == null) return { text: "—", tone: "plain" };

  if (colKey === "div_tier") {
    if (val >= 4) return { text: "👑 King", tone: "badgePos", title: "Dividend King : ≥ 50 ans consécutifs de hausse" };
    if (val >= 3) return { text: "🏅 Aristocrat", tone: "badgePos", title: "Dividend Aristocrat : ≥ 25 ans consécutifs de hausse" };
    if (val >= 2) return { text: "📈 Achiever", tone: "rank", title: "Dividend Achiever : ≥ 10 ans consécutifs de hausse" };
    if (val >= 1) return { text: "Contender", tone: "badgeNeutral", title: "Dividend Contender : ≥ 5 ans consécutifs de hausse" };
    return { text: "Payeur", tone: "plain" };
  }
  if (colKey === "div_consecutive_growth_years") {
    const yrs = Math.round(val);
    const tone = yrs >= 25 ? "badgePos" : yrs >= 10 ? "pos" : "plain";
    return { text: `${yrs} ans`, tone, title: `${yrs} années consécutives d'augmentation du dividende` };
  }
  if (colKey === "div_consecutive_paid_years") {
    return { text: `${Math.round(val)} ans`, tone: "plain" };
  }
  if (colKey === "div_safety_score") {
    const tone = val >= 70 ? "badgePos" : val >= 50 ? "badgeNeutral" : "badgeNeg";
    return { text: `${val.toFixed(0)}/100`, tone, title: "Score de Sûreté du Dividende sur 100" };
  }
  if (colKey === "div_payments_per_year") {
    if (val >= 10) return { text: "Mensuel", tone: "badgePos", title: "12 versements par an" };
    if (val >= 3) return { text: "Trim.", tone: "plain", title: "4 versements par an" };
    if (val === 2) return { text: "Sem.", tone: "plain", title: "2 versements par an" };
    return { text: "Annuel", tone: "plain", title: "1 versement par an" };
  }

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

  if (colKey === "weinstein_stage") {
    if (val === 2) return { text: "Phase 2 ↑", tone: "badgePos", title: "Phase 2 : avancée haussière achetable (30 WMA montante)" };
    if (val === 1) return { text: "Phase 1", tone: "badgeNeutral", title: "Phase 1 : fondation latérale" };
    if (val === 3) return { text: "Phase 3", tone: "badgeNeutral", title: "Phase 3 : plafonnement / distribution" };
    if (val === 4) return { text: "Phase 4 ↓", tone: "badgeNeg", title: "Phase 4 : déclin baissier" };
  }
  if (colKey === "ttm_squeeze_state") {
    if (val === 2) return { text: "Sortie ↑", tone: "badgePos", title: "Relâchement haussier hors Squeeze (≤ 3 séances)" };
    if (val === 1) return { text: "En Squeeze", tone: "rank", title: "Bandes de Bollinger à l'intérieur des canaux de Keltner" };
    if (val === -1) return { text: "Sortie ↓", tone: "badgeNeg", title: "Relâchement baissier hors Squeeze" };
    return { text: "Hors Sqz", tone: "plain" };
  }
  if (colKey === "nr7_inside_signal") {
    if (val === 2) return { text: "NR7 + IB", tone: "badgePos", title: "Double compression : NR7 et Inside Bar simultanés" };
    if (val === 1) return { text: "NR7 / IB", tone: "badgeNeutral", title: "NR7 ou Inside Bar sur la dernière séance" };
    return { text: "Non", tone: "plain" };
  }
  if (colKey === "pocket_pivot_signal") {
    return val === 1
      ? { text: "Pocket ↑", tone: "badgePos", title: "Pocket Pivot institutionnel détecté (≤ 3 séances)" }
      : { text: "—", tone: "plain" };
  }
  if (colKey === "episodic_pivot_signal") {
    return val === 1
      ? { text: "Catalyseur ↑", tone: "badgePos", title: "Episodic Pivot sur volume massif (≤ 5 séances)" }
      : { text: "—", tone: "plain" };
  }
  if (colKey === "minervini_score") {
    const tone = val >= 8 ? "badgePos" : val >= 6 ? "badgeNeutral" : "badgeNeg";
    return { text: `${val.toFixed(0)}/8`, tone, title: "Règles validées du Trend Template de Mark Minervini" };
  }
  if (colKey === "minervini_7_rules") {
    const tone = val >= 7 ? "badgePos" : val >= 5 ? "badgeNeutral" : "badgeNeg";
    return { text: `${val.toFixed(0)}/7`, tone };
  }
  if (colKey === "fs_score_10") {
    const tone = val >= 8 ? "badgePos" : val <= 3 ? "badgeNeg" : "badgeNeutral";
    return { text: `${val.toFixed(0)}/10`, tone, title: "FS-Score Alpha Architect sur 10" };
  }
  if (colKey === "div_bull_count") {
    const n = Math.round(val);
    if (n <= 0) return { text: "—", tone: "plain" };
    return {
      text: `${n} osc. ↑`,
      tone: n >= 2 ? "badgePos" : "pos",
      title: `${n} oscillateur(s) en divergence positive régulière simultanée`,
    };
  }
  if (colKey === "div_bear_count") {
    const n = Math.round(val);
    if (n <= 0) return { text: "—", tone: "plain" };
    return {
      text: `${n} osc. ↓`,
      tone: n >= 2 ? "badgeNeg" : "neg",
      title: `${n} oscillateur(s) en divergence négative régulière simultanée`,
    };
  }
  if (colKey.endsWith("_div")) {
    const sig = Math.round(val);
    if (sig >= 2) {
      return {
        text: "Div+ Rég.",
        tone: "badgePos",
        title: "Divergence positive régulière (Prix Lower Low, Oscillateur Higher Low)",
      };
    }
    if (sig === 1) {
      return {
        text: "Div+ Cach.",
        tone: "pos",
        title: "Divergence positive cachée de continuation (Prix Higher Low, Oscillateur Lower Low)",
      };
    }
    if (sig === -1) {
      return {
        text: "Div− Cach.",
        tone: "neg",
        title: "Divergence négative cachée de continuation (Prix Lower High, Oscillateur Higher High)",
      };
    }
    if (sig <= -2) {
      return {
        text: "Div− Rég.",
        tone: "badgeNeg",
        title: "Divergence négative régulière (Prix Higher High, Oscillateur Lower High)",
      };
    }
    return { text: "—", tone: "plain" };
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
    const digits = colKey === "piotroski_5y_avg" ? 1 : 0;
    return { text: `${val.toFixed(digits)}/9`, tone: val >= 7 ? "badgePos" : val <= 3 ? "badgeNeg" : "badgeNeutral" };
  }
  if (unit === "currency") {
    return { text: `${val.toFixed(2)} ${row.currency || ""}`.trim(), tone: "plain" };
  }
  if (unit === "pct") {
    const signed =
      colKey.startsWith("change_") ||
      colKey.startsWith("dist_") ||
      colKey.startsWith("mom_") ||
      colKey.includes("yoy") ||
      colKey.includes("cagr") ||
      colKey === "mos_intrinsic_pct" ||
      colKey === "ebit_margin_exp_3y_pts" ||
      colKey === "shares_change_3y_pct" ||
      colKey === "economic_spread_pct" ||
      colKey === "earnings_surprise_pct" ||
      colKey === "sma200_slope_20d_pct" ||
      colKey === "gap_open_pct" ||
      colKey === "tata_accruals_pct";
    const suffix = colKey === "ebit_margin_exp_3y_pts" ? " pts" : "%";
    const text = `${signed && val > 0 ? "+" : ""}${val.toFixed(1)}${suffix}`;
    if (colKey === "tata_accruals_pct") {
      return { text, tone: val <= 0 ? "pos" : val > 3.1 ? "neg" : "plain" };
    }
    if (colKey === "shares_change_3y_pct" || colKey === "shares_cagr_3y_pct") {
      return { text, tone: val <= 0 ? "pos" : "neg" };
    }
    if (colKey === "net_debt_to_equity_pct") {
      return { text, tone: val <= 0 ? "pos" : val >= 100 ? "neg" : "plain" };
    }
    if (signed) {
      return { text, tone: val > 0 ? "pos" : val < 0 ? "neg" : "plain" };
    }
    return { text, tone: "plain" };
  }
  if (
    colKey === "fcf_ttm_m" ||
    colKey === "net_debt_m" ||
    colKey === "ev_eur_m" ||
    colKey === "ebit_ttm_m" ||
    colKey === "ebitda_ttm_m" ||
    colKey === "cfo_ttm_m"
  ) {
    const isDebtOrEv = colKey === "net_debt_m" || colKey === "ev_eur_m";
    const tone = isDebtOrEv ? (val <= 0 ? "pos" : "plain") : val > 0 ? "pos" : "neg";
    return { text: `${val.toFixed(1)} M€`, tone };
  }
  if (colKey === "eps_ttm_eur" || colKey === "price_eur") {
    return { text: `${val.toFixed(2)} €`, tone: "plain" };
  }
  if (unit === "index") {
    return { text: val.toFixed(1), tone: colKey === "rs_12m_pct" && val >= 75 ? "pos" : "plain" };
  }
  if (colKey === "frog_in_pan_id") {
    return {
      text: val.toFixed(2),
      tone: val < -0.05 ? "pos" : val > 0.1 ? "neg" : "plain",
      title: "Information Discreteness : négatif = chemin haussier continu régulier",
    };
  }
  if (colKey === "sue_score") {
    return { text: `${val > 0 ? "+" : ""}${val.toFixed(2)}σ`, tone: val >= 1.5 ? "pos" : val < 0 ? "neg" : "plain" };
  }
  if (colKey === "mansfield_rs") {
    return { text: `${val > 0 ? "+" : ""}${val.toFixed(1)}`, tone: val > 0 ? "pos" : val < 0 ? "neg" : "plain" };
  }
  if (colKey === "atr_ratio_5_60") {
    return { text: val.toFixed(2), tone: val <= 0.75 ? "pos" : "plain" };
  }
  const xCols = new Set([
    "pe_ttm",
    "pe_forward",
    "ev_ebitda",
    "allen_ev_ebitda",
    "ev_ebit",
    "ev_fcf",
    "ev_sales",
    "pb_ratio",
    "p_tbv",
    "p_ffo",
    "ps_ratio",
    "p_gp",
    "p_cfo",
    "p_ncav",
    "p_nnwc",
    "net_debt_ebitda",
    "interest_coverage",
    "price_to_iv",
  ]);
  const ratioTone = colKey === "allen_ev_ebitda" && val < 0 ? "pos" : "plain";
  return { text: `${val.toFixed(2)}${xCols.has(colKey) ? "×" : ""}`, tone: ratioTone };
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
  scoringMethod?: ScreenerScoringMethod;
  sectorNeutral?: boolean;
  antiValueTrapGate?: boolean;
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
    scoring_method: params.scoringMethod ?? "percentile",
    sector_neutral: Boolean(params.sectorNeutral),
    anti_value_trap_gate: Boolean(params.antiValueTrapGate),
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


export const DEFAULT_ASC_SORT_KEYS: ReadonlySet<string> = new Set([
  "symbol",
  "name",
  "rsi_14",
  "mfi_14",
  "pe_ttm",
  "pe_forward",
  "peg_ratio",
  "ev_ebit",
  "ev_ebitda",
  "allen_ev_ebitda",
  "ev_fcf",
  "ev_sales",
  "ev_eur_m",
  "pb_ratio",
  "p_tbv",
  "ps_ratio",
  "p_gp",
  "p_cfo",
  "p_ncav",
  "p_nnwc",
  "price_to_iv",
  "net_debt_ebitda",
  "debt_to_equity_pct",
  "beta",
  "score:beneish_m_score",
  "score:ohlson_o_score",
  "score:montier_c_score",
  "score:dechow_f_score",
]);

const NON_DYNAMIC_SORT_COLUMNS: ReadonlySet<string> = new Set([
  "symbol",
  "name",
  "sparkline",
  "chart_action",
  "us_advice",
  "us_categories",
  "asset_type",
  "exchange",
  "country",
  "market_zone",
  "currency",
  "sector",
  "cap_category",
  "bars_date",
  "has_fundamentals",
]);

export function defaultSortDirForField(fieldKey: string): "asc" | "desc" {
  return DEFAULT_ASC_SORT_KEYS.has(fieldKey) ? "asc" : "desc";
}

export function resolveSortFieldLabel(
  sortBy: string,
  fieldsByKey?: ReadonlyMap<string, ScreenerFieldMeta>,
): string {
  if (sortBy === "symbol") return "Titre (alphabétique)";
  if (sortBy === "price") return "Cours";
  if (sortBy === "composite_rank_score") return "Score de Rang (/100)";
  const meta = fieldsByKey?.get(sortBy);
  if (meta?.label) return meta.label;
  return shortColumnHeader(sortBy, meta);
}

/**
 * Garantit que la colonne correspondant au critère de tri choisi (`sortBy`) est visible
 * dans le tableau, en l'insérant juste après les colonnes de base si elle n'est pas déjà affichée.
 */
export function ensureSortColumnVisible(
  baseCols: readonly string[],
  groupCols: readonly string[],
  sortBy: string,
  options?: { hasCompositeRank?: boolean },
): { columns: string[]; injectedSortCol: string | null } {
  const cleanSort = (sortBy || "").trim();
  const alreadyVisible =
    !cleanSort ||
    NON_DYNAMIC_SORT_COLUMNS.has(cleanSort) ||
    baseCols.includes(cleanSort) ||
    groupCols.includes(cleanSort) ||
    (cleanSort === "composite_rank_score" && !options?.hasCompositeRank);

  if (alreadyVisible) {
    return {
      columns: [...baseCols, ...groupCols, "chart_action"],
      injectedSortCol: null,
    };
  }
  return {
    columns: [...baseCols, cleanSort, ...groupCols, "chart_action"],
    injectedSortCol: cleanSort,
  };
}

export function estimateAnnualDividendIncome(
  capitalEur: number,
  dividendYieldPct: number | null | undefined,
): { annual: number; monthly: number } | null {
  if (
    !Number.isFinite(capitalEur) ||
    capitalEur <= 0 ||
    dividendYieldPct == null ||
    !Number.isFinite(dividendYieldPct) ||
    dividendYieldPct <= 0
  ) {
    return null;
  }
  const annual = (capitalEur * dividendYieldPct) / 100;
  return {
    annual: Math.round(annual * 100) / 100,
    monthly: Math.round((annual / 12) * 100) / 100,
  };
}
