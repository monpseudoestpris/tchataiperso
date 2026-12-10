/** Client HTTP & types pour l'onglet Admin Debug des métriques fondamentales Finance. */

import { api } from "./api-client";

export type FinanceDebugStep = {
  label: string;
  value: string;
  source_field: string;
  note: string;
};

export type FinanceDebugHistoryPoint = {
  year: string;
  raw_value: number | string | boolean | null;
  formatted_value: string;
  calculation: string;
  steps?: FinanceDebugStep[];
};

export type FinanceDebugMetricStatus = "ok" | "missing" | "mismatch";

export type FinanceDebugMetricSource =
  | "dossier"
  | "screener"
  | "scores"
  | "intrinsic"
  | "catalog_508"
  | "statement";

export type FinanceDebugMetric = {
  metric_id: string;
  label: string;
  category: string;
  sub_category: string;
  source: FinanceDebugMetricSource;
  raw_value: number | string | boolean | null;
  formatted_value: string;
  unit: string;
  period: string;
  formula: string;
  substitution: string;
  steps: FinanceDebugStep[];
  screener_key: string | null;
  screener_value: number | string | boolean | null;
  screener_formatted: string | null;
  screener_delta_pct: number | null;
  status: FinanceDebugMetricStatus;
  notes: string;
  history_5y?: FinanceDebugHistoryPoint[];
};

export type FinanceDebugCategoryCounts = {
  total: number;
  ok: number;
  missing: number;
  mismatch: number;
};

export type FinanceDebugCategory = {
  id: string;
  label: string;
  order: number;
  counts: FinanceDebugCategoryCounts;
  metrics: FinanceDebugMetric[];
};

export type FinanceDebugFundamentalsResponse = {
  symbol: string;
  name: string;
  currency: string;
  source_provider: string;
  source_label: string;
  sector: string;
  industry: string;
  price: number | null;
  latest_fiscal_year: string;
  fiscal_years: string[];
  history_years?: string[];
  screener_snapshot_present: boolean;
  screener_computed_at: string | null;
  fundamentals_updated_at: string | null;
  warehouse_stats: Record<string, number | string | null>;
  summary: {
    total: number;
    ok: number;
    missing: number;
    mismatch: number;
    catalog_508_total: number;
    catalog_508_computed: number;
  };
  categories: FinanceDebugCategory[];
};

export type UncleStockCheckEntry = {
  metric_id: string;
  period_key: string;
  uncle_stock_raw: string;
  uncle_stock_num: number | null;
  note: string;
  updated_at: string;
};

export type UncleStockChecksResponse = {
  symbol: string;
  checks: UncleStockCheckEntry[];
};

export type UncleStockUpsertInput = {
  metric_id: string;
  period_key: string;
  uncle_stock_raw: string;
  uncle_stock_num: number | null;
  note?: string;
};

export type UncleStockUpsertResponse = {
  symbol: string;
  saved_count: number;
  deleted_count: number;
  checks: UncleStockCheckEntry[];
};

export async function fetchFinanceDebugFundamentals(
  symbol: string,
  refresh = false,
  signal?: AbortSignal,
): Promise<FinanceDebugFundamentalsResponse> {
  const qs = new URLSearchParams({ symbol: symbol.trim() });
  if (refresh) qs.set("refresh", "true");
  return api<FinanceDebugFundamentalsResponse>(`/finance/debug/fundamentals?${qs.toString()}`, {
    signal,
  });
}

export async function fetchFinanceDebugUncleStock(
  symbol: string,
  signal?: AbortSignal,
): Promise<UncleStockChecksResponse> {
  const qs = new URLSearchParams({ symbol: symbol.trim() });
  return api<UncleStockChecksResponse>(`/finance/debug/uncle-stock?${qs.toString()}`, {
    signal,
  });
}

export async function saveFinanceDebugUncleStock(
  symbol: string,
  entries: UncleStockUpsertInput[],
): Promise<UncleStockUpsertResponse> {
  return api<UncleStockUpsertResponse>("/finance/debug/uncle-stock", {
    method: "PUT",
    body: JSON.stringify({ symbol: symbol.trim(), entries }),
  });
}

export async function deleteFinanceDebugUncleStock(
  symbol: string,
): Promise<{ symbol: string; deleted_count: number }> {
  const qs = new URLSearchParams({ symbol: symbol.trim() });
  return api<{ symbol: string; deleted_count: number }>(`/finance/debug/uncle-stock?${qs.toString()}`, {
    method: "DELETE",
  });
}

export function formatDebugReportMarkdown(
  data: FinanceDebugFundamentalsResponse,
  categories: FinanceDebugCategory[],
  checksMap?: Record<string, UncleStockCheckEntry>,
): string {
  const hasUs = Boolean(checksMap && Object.values(checksMap).some((c) => c.uncle_stock_raw.trim()));
  const lines: string[] = [
    `# Audit Fondamentaux — ${data.name} (${data.symbol})`,
    `- **Devise** : ${data.currency} · **Source** : ${data.source_label || data.source_provider || "—"} · **Dernier exercice** : ${data.latest_fiscal_year || "—"}`,
    `- **Synthèse** : ${data.summary.ok} calculées · ${data.summary.missing} manquantes · ${data.summary.mismatch} écarts Dossier↔Screener`,
    "",
  ];
  for (const cat of categories) {
    if (cat.metrics.length === 0) continue;
    lines.push(`## ${cat.order}. ${cat.label} (${cat.metrics.length})`);
    if (hasUs) {
      lines.push("| Métrique | ID | Valeur | Uncle Stock (Actuel) | Screener | Formule | Substitution |");
      lines.push("|---|---|---|---|---|---|---|");
    } else {
      lines.push("| Métrique | ID | Valeur | Screener | Formule | Substitution |");
      lines.push("|---|---|---|---|---|---|");
    }
    for (const m of cat.metrics) {
      const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
      const scr = m.screener_formatted
        ? m.screener_delta_pct != null
          ? `${m.screener_formatted} (${m.screener_delta_pct > 0 ? "+" : ""}${m.screener_delta_pct}%)`
          : m.screener_formatted
        : "—";
      if (hasUs) {
        const usCur = checksMap?.[`${m.metric_id}::current`]?.uncle_stock_raw?.trim() || "—";
        lines.push(
          `| ${esc(m.label)} | \`${esc(m.metric_id)}\` | ${esc(m.formatted_value)} | ${esc(usCur)} | ${esc(scr)} | ${esc(m.formula || "—")} | ${esc(m.substitution || "—")} |`,
        );
      } else {
        lines.push(
          `| ${esc(m.label)} | \`${esc(m.metric_id)}\` | ${esc(m.formatted_value)} | ${esc(scr)} | ${esc(m.formula || "—")} | ${esc(m.substitution || "—")} |`,
        );
      }
    }
    lines.push("");
  }
  return lines.join("\n");
}
