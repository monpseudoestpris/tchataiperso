/** Moteur pur de parsing, comparaison ligne à ligne et export des validations Uncle Stock. */

import type {
  FinanceDebugFundamentalsResponse,
  FinanceDebugHistoryPoint,
  FinanceDebugMetric,
  UncleStockCheckEntry,
} from "./finance-debug-api";

export type UncleStockValidationStatus =
  | "unverified"
  | "match"
  | "close"
  | "mismatch"
  | "missing_ours";

export type UncleStockComparison = {
  status: UncleStockValidationStatus;
  deltaPct: number | null;
  deltaAbs: number | null;
  parsedNum: number | null;
};

export function uncleStockCellKey(metricId: string, periodKey: string): string {
  return `${metricId}::${periodKey}`;
}

export function parseUncleStockInput(raw: string): {
  num: number | null;
  boolVal: boolean | null;
  hasPercentSign: boolean;
  hasScaleSuffix: boolean;
} {
  const trimmed = (raw || "").trim();
  if (!trimmed) {
    return { num: null, boolVal: null, hasPercentSign: false, hasScaleSuffix: false };
  }
  const lower = trimmed.toLowerCase();
  if (lower === "oui" || lower === "yes" || lower === "true") {
    return { num: 1, boolVal: true, hasPercentSign: false, hasScaleSuffix: false };
  }
  if (lower === "non" || lower === "no" || lower === "false") {
    return { num: 0, boolVal: false, hasPercentSign: false, hasScaleSuffix: false };
  }

  const hasPercentSign = trimmed.includes("%");
  // Normalise signe moins Unicode et espaces insécables
  let work = trimmed
    .replace(/\u2212/g, "-")
    .replace(/[\s\u00A0\u202F]+/g, "")
    .replace(/%/g, "")
    .replace(/[€$£¥]/g, "")
    .replace(/(EUR|USD|CHF|GBP|JPY|CAD|AUD)$/i, "")
    .replace(/[x×]$/i, "");

  let multiplier = 1;
  let hasScaleSuffix = false;
  const suffixMatch = work.match(/(md|bn|mio|k|m|b|t)$/i);
  if (suffixMatch) {
    hasScaleSuffix = true;
    const suf = suffixMatch[1].toLowerCase();
    work = work.slice(0, -suf.length);
    if (suf === "k") multiplier = 1e3;
    else if (suf === "m" || suf === "mio") multiplier = 1e6;
    else if (suf === "md" || suf === "b" || suf === "bn") multiplier = 1e9;
    else if (suf === "t") multiplier = 1e12;
  }

  // Gestion virgule / point décimal (FR vs US)
  if (work.includes(",") && work.includes(".")) {
    // Le dernier séparateur est la décimale
    if (work.lastIndexOf(",") > work.lastIndexOf(".")) {
      work = work.replace(/\./g, "").replace(",", ".");
    } else {
      work = work.replace(/,/g, "");
    }
  } else if (work.includes(",")) {
    const parts = work.split(",");
    // Ex: 1,234,567 -> milliers US ; 12,34 -> décimale FR
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3 && parts[0].replace(/^-/, "").length >= 1 && !hasScaleSuffix)) {
      // Ambiguïté 1,234 : en finance FR c'est souvent 1,234 ou 1 234. On traite , avec != 3 chiffres comme décimale, sinon si 1 seul groupe de 3 après 0-999 on garde décimale si <= 2 chars? Non: en FR "1,25" -> 1.25.
      work = parts.length > 2 ? work.replace(/,/g, "") : work.replace(",", ".");
    } else {
      work = work.replace(",", ".");
    }
  }

  if (!/^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(work)) {
    return { num: null, boolVal: null, hasPercentSign, hasScaleSuffix };
  }
  const parsed = Number(work) * multiplier;
  if (!Number.isFinite(parsed)) {
    return { num: null, boolVal: null, hasPercentSign, hasScaleSuffix };
  }
  return { num: parsed, boolVal: null, hasPercentSign, hasScaleSuffix };
}

function normalizeOurValueForComparison(
  ourRaw: number | string | boolean | null | undefined,
  unit: string,
): number | null {
  if (ourRaw == null || typeof ourRaw === "boolean" || typeof ourRaw === "string") return null;
  if (!Number.isFinite(ourRaw)) return null;
  if (unit === "pct_ratio") return ourRaw * 100;
  return ourRaw;
}

export function compareWithUncleStock(
  ourRaw: number | string | boolean | null | undefined,
  unit: string,
  uncleStockRaw: string,
): UncleStockComparison {
  const trimmed = (uncleStockRaw || "").trim();
  if (!trimmed) {
    return { status: "unverified", deltaPct: null, deltaAbs: null, parsedNum: null };
  }

  const parsed = parseUncleStockInput(trimmed);

  if (ourRaw === null || ourRaw === undefined) {
    return {
      status: "missing_ours",
      deltaPct: null,
      deltaAbs: null,
      parsedNum: parsed.num,
    };
  }

  if (unit === "bool" || typeof ourRaw === "boolean") {
    const ourBool = typeof ourRaw === "boolean" ? ourRaw : Number(ourRaw) >= 0.5;
    if (parsed.boolVal !== null) {
      return {
        status: ourBool === parsed.boolVal ? "match" : "mismatch",
        deltaPct: ourBool === parsed.boolVal ? 0 : 100,
        deltaAbs: ourBool === parsed.boolVal ? 0 : 1,
        parsedNum: parsed.num,
      };
    }
  }

  if (parsed.num === null) {
    // Comparaison textuelle si notre valeur est une chaîne
    if (typeof ourRaw === "string") {
      const same = ourRaw.trim().toLowerCase() === trimmed.toLowerCase();
      return { status: same ? "match" : "mismatch", deltaPct: null, deltaAbs: null, parsedNum: null };
    }
    return { status: "unverified", deltaPct: null, deltaAbs: null, parsedNum: null };
  }

  const ours = normalizeOurValueForComparison(ourRaw, unit);
  if (ours === null) {
    return { status: "unverified", deltaPct: null, deltaAbs: null, parsedNum: parsed.num };
  }

  let us = parsed.num;
  // Pour millions_eur, notre raw_value est exprimée en millions (ex: 1500 = 1,5 Md)
  if (unit === "millions_eur" && parsed.hasScaleSuffix) {
    us = us / 1e6;
  }

  const deltaAbs = ours - us;
  if (Math.abs(us) < 1e-9 && Math.abs(ours) < 1e-9) {
    return { status: "match", deltaPct: 0, deltaAbs: 0, parsedNum: us };
  }

  const denom = Math.max(Math.abs(us), 1e-9);
  const deltaPct = Math.round(((ours - us) / denom) * 10000) / 100;
  const absRel = Math.abs(deltaPct);

  if (absRel <= 1.0 || Math.abs(deltaAbs) <= 0.02) {
    return { status: "match", deltaPct, deltaAbs, parsedNum: us };
  }
  if (absRel <= 5.0) {
    return { status: "close", deltaPct, deltaAbs, parsedNum: us };
  }
  return { status: "mismatch", deltaPct, deltaAbs, parsedNum: us };
}

export type UncleStockSummaryCounts = {
  entered: number;
  match: number;
  close: number;
  mismatch: number;
  missing_ours: number;
};

export function summarizeUncleStockChecks(
  data: FinanceDebugFundamentalsResponse,
  checksMap: Record<string, UncleStockCheckEntry>,
): UncleStockSummaryCounts {
  const counts: UncleStockSummaryCounts = {
    entered: 0,
    match: 0,
    close: 0,
    mismatch: 0,
    missing_ours: 0,
  };
  for (const cat of data.categories) {
    for (const m of cat.metrics) {
      const cur = checksMap[uncleStockCellKey(m.metric_id, "current")];
      if (cur && cur.uncle_stock_raw.trim()) {
        counts.entered += 1;
        const cmp = compareWithUncleStock(m.raw_value, m.unit, cur.uncle_stock_raw);
        if (cmp.status === "match") counts.match += 1;
        else if (cmp.status === "close") counts.close += 1;
        else if (cmp.status === "mismatch") counts.mismatch += 1;
        else if (cmp.status === "missing_ours") counts.missing_ours += 1;
      }
      for (const pt of m.history_5y ?? []) {
        const entry = checksMap[uncleStockCellKey(m.metric_id, pt.year)];
        if (entry && entry.uncle_stock_raw.trim()) {
          counts.entered += 1;
          const cmp = compareWithUncleStock(pt.raw_value, m.unit, entry.uncle_stock_raw);
          if (cmp.status === "match") counts.match += 1;
          else if (cmp.status === "close") counts.close += 1;
          else if (cmp.status === "mismatch") counts.mismatch += 1;
          else if (cmp.status === "missing_ours") counts.missing_ours += 1;
        }
      }
    }
  }
  return counts;
}

export function buildDebugValidationExportJson(
  data: FinanceDebugFundamentalsResponse,
  checksMap: Record<string, UncleStockCheckEntry>,
): string {
  const usSummary = summarizeUncleStockChecks(data, checksMap);
  const categories = data.categories.map((cat) => ({
    id: cat.id,
    label: cat.label,
    order: cat.order,
    counts: cat.counts,
    metrics: cat.metrics.map((m) => {
      const curEntry = checksMap[uncleStockCellKey(m.metric_id, "current")];
      const curRaw = curEntry?.uncle_stock_raw ?? "";
      const curCmp = compareWithUncleStock(m.raw_value, m.unit, curRaw);
      const histByYear = new Map<string, FinanceDebugHistoryPoint>(
        (m.history_5y ?? []).map((pt) => [pt.year, pt]),
      );
      const years =
        data.history_years && data.history_years.length > 0
          ? data.history_years
          : data.fiscal_years.slice(-5);
      const history = years.map((yr) => {
        const pt = histByYear.get(yr);
        const yrEntry = checksMap[uncleStockCellKey(m.metric_id, yr)];
        const yrRaw = yrEntry?.uncle_stock_raw ?? "";
        const yrCmp = compareWithUncleStock(pt?.raw_value ?? null, m.unit, yrRaw);
        return {
          year: yr,
          our_raw: pt?.raw_value ?? null,
          our_formatted: pt?.formatted_value ?? "—",
          calculation: pt?.calculation ?? "",
          steps: pt?.steps ?? [],
          uncle_stock_raw: yrRaw,
          uncle_stock_num: yrEntry?.uncle_stock_num ?? yrCmp.parsedNum,
          validation_status: yrCmp.status,
          delta_pct: yrCmp.deltaPct,
          delta_abs: yrCmp.deltaAbs,
          note: yrEntry?.note ?? "",
        };
      });

      return {
        metric_id: m.metric_id,
        label: m.label,
        source: m.source,
        sub_category: m.sub_category,
        unit: m.unit,
        period: m.period,
        status: m.status,
        our_raw: m.raw_value,
        our_formatted: m.formatted_value,
        screener_key: m.screener_key,
        screener_value: m.screener_value,
        screener_formatted: m.screener_formatted,
        screener_delta_pct: m.screener_delta_pct,
        formula: m.formula,
        substitution: m.substitution,
        steps: m.steps,
        notes: m.notes,
        current_validation: {
          uncle_stock_raw: curRaw,
          uncle_stock_num: curEntry?.uncle_stock_num ?? curCmp.parsedNum,
          validation_status: curCmp.status,
          delta_pct: curCmp.deltaPct,
          delta_abs: curCmp.deltaAbs,
          note: curEntry?.note ?? "",
        },
        history,
      };
    }),
  }));

  return JSON.stringify(
    {
      exported_at: new Date().toISOString(),
      symbol: data.symbol,
      name: data.name,
      currency: data.currency,
      source_provider: data.source_provider,
      latest_fiscal_year: data.latest_fiscal_year,
      summary: data.summary,
      uncle_stock_summary: usSummary,
      categories,
    },
    null,
    2,
  );
}

function csvCell(value: unknown): string {
  const str = value == null ? "" : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildDebugValidationExportCsv(
  data: FinanceDebugFundamentalsResponse,
  checksMap: Record<string, UncleStockCheckEntry>,
): string {
  const headers = [
    "symbol",
    "category",
    "metric_id",
    "label",
    "source",
    "unit",
    "period",
    "our_formatted",
    "our_raw",
    "screener_formatted",
    "uncle_stock_raw",
    "uncle_stock_num",
    "validation_status",
    "delta_pct",
    "note",
    "formula",
    "substitution",
  ];
  const rows: string[] = [headers.join(",")];
  const years =
    data.history_years && data.history_years.length > 0
      ? data.history_years
      : data.fiscal_years.slice(-5);

  for (const cat of data.categories) {
    for (const m of cat.metrics) {
      const curEntry = checksMap[uncleStockCellKey(m.metric_id, "current")];
      const curRaw = curEntry?.uncle_stock_raw ?? "";
      const curCmp = compareWithUncleStock(m.raw_value, m.unit, curRaw);
      rows.push(
        [
          data.symbol,
          cat.label,
          m.metric_id,
          m.label,
          m.source,
          m.unit,
          "current",
          m.formatted_value,
          m.raw_value ?? "",
          m.screener_formatted ?? "",
          curRaw,
          curEntry?.uncle_stock_num ?? curCmp.parsedNum ?? "",
          curCmp.status,
          curCmp.deltaPct ?? "",
          curEntry?.note ?? "",
          m.formula,
          m.substitution,
        ]
          .map(csvCell)
          .join(","),
      );

      const histByYear = new Map<string, FinanceDebugHistoryPoint>(
        (m.history_5y ?? []).map((pt) => [pt.year, pt]),
      );
      for (const yr of years) {
        const pt = histByYear.get(yr);
        const yrEntry = checksMap[uncleStockCellKey(m.metric_id, yr)];
        const yrRaw = yrEntry?.uncle_stock_raw ?? "";
        const yrCmp = compareWithUncleStock(pt?.raw_value ?? null, m.unit, yrRaw);
        rows.push(
          [
            data.symbol,
            cat.label,
            m.metric_id,
            m.label,
            m.source,
            m.unit,
            yr,
            pt?.formatted_value ?? "—",
            pt?.raw_value ?? "",
            "",
            yrRaw,
            yrEntry?.uncle_stock_num ?? yrCmp.parsedNum ?? "",
            yrCmp.status,
            yrCmp.deltaPct ?? "",
            yrEntry?.note ?? "",
            m.formula,
            pt?.calculation ?? "",
          ]
            .map(csvCell)
            .join(","),
        );
      }
    }
  }

  return "\uFEFF" + rows.join("\r\n");
}

export function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function rowHasUncleStockFlag(
  m: FinanceDebugMetric,
  years: string[],
  checksMap: Record<string, UncleStockCheckEntry>,
  mode: "us_entered" | "us_mismatch",
): boolean {
  const histByYear = new Map<string, FinanceDebugHistoryPoint>(
    (m.history_5y ?? []).map((pt) => [pt.year, pt]),
  );
  const checkCell = (ourRaw: number | string | boolean | null | undefined, periodKey: string): boolean => {
    const entry = checksMap[uncleStockCellKey(m.metric_id, periodKey)];
    const raw = entry?.uncle_stock_raw?.trim() ?? "";
    if (!raw) return false;
    if (mode === "us_entered") return true;
    const cmp = compareWithUncleStock(ourRaw, m.unit, raw);
    return cmp.status === "mismatch" || cmp.status === "missing_ours";
  };

  if (checkCell(m.raw_value, "current")) return true;
  return years.some((yr) => checkCell(histByYear.get(yr)?.raw_value ?? null, yr));
}
