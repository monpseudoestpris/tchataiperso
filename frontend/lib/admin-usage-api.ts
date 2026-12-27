import { api } from "./api";

export type AdminUsageFilters = {
  date_from?: string;
  date_to?: string;
  days?: number;
  component?: string;
  model?: string;
  provider?: string;
  call_kind?: string;
  ai_tier?: string;
  user_id?: string;
  status?: string;
  search?: string;
};

export type AdminUsageDayRow = {
  day: string;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  thinking_tokens: number;
  cached_tokens: number;
  total_tokens: number;
  error_calls: number;
  cost_usd: number;
  cost_eur: number;
};

export type AdminUsageComponentRow = {
  component: string;
  label: string;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  thinking_tokens: number;
  total_tokens: number;
  cost_usd: number;
  cost_eur: number;
  share_pct: number;
};

export type AdminUsageModelRow = {
  model: string;
  provider: string;
  provider_label: string;
  call_kind: string;
  call_kind_label: string;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  thinking_tokens: number;
  total_tokens: number;
  cost_usd: number;
  cost_eur: number;
  share_pct: number;
};

export type AdminUsageProviderRow = {
  provider: string;
  label: string;
  calls: number;
  cost_usd: number;
  cost_eur: number;
  share_pct: number;
};

export type AdminUsageUserRow = {
  user_id: string;
  username: string;
  calls: number;
  cost_usd: number;
  cost_eur: number;
};

export type AdminUsageEodhdToday = {
  date_utc: string;
  total_requests: number;
  total_calls: number;
  by_endpoint: Array<{ endpoint: string; label?: string; requests: number; calls: number }>;
};

export type AdminUsageSummary = {
  currency: "EUR";
  usd_to_eur: number;
  date_from: string;
  date_to: string;
  today: string;
  totals: {
    calls: number;
    ok_calls: number;
    error_calls: number;
    input_tokens: number;
    output_tokens: number;
    thinking_tokens: number;
    cached_tokens: number;
    total_tokens: number;
    cost_usd: number;
    cost_eur: number;
    avg_daily_cost_eur: number;
    avg_latency_ms: number;
    premium_calls: number;
    premium_cost_usd: number;
    premium_cost_eur: number;
    today_calls: number;
    today_cost_usd: number;
    today_cost_eur: number;
    month_cost_usd: number;
    month_cost_eur: number;
  };
  by_day: AdminUsageDayRow[];
  by_component: AdminUsageComponentRow[];
  by_model: AdminUsageModelRow[];
  by_provider: AdminUsageProviderRow[];
  by_user: AdminUsageUserRow[];
  filters: {
    components: Array<{ value: string; label: string }>;
    models: string[];
    providers: Array<{ value: string; label: string }>;
    call_kinds: Array<{ value: string; label: string }>;
    users: Array<{ id: string; username: string }>;
  };
  eodhd_today: AdminUsageEodhdToday;
};

export type AdminUsageEventItem = {
  id: string;
  created_at: string;
  day: string;
  user_id: string;
  username: string;
  component: string;
  component_label: string;
  operation: string;
  provider: string;
  provider_label: string;
  call_kind: string;
  call_kind_label: string;
  model: string;
  ai_tier: string;
  input_tokens: number;
  output_tokens: number;
  thinking_tokens: number;
  cached_tokens: number;
  total_tokens: number;
  unit_count: number;
  cost_usd: number;
  cost_eur: number;
  pricing_source: string;
  status: string;
  http_status: number | null;
  latency_ms: number;
};

export type AdminUsageEventsResponse = {
  currency: "EUR";
  usd_to_eur: number;
  date_from: string;
  date_to: string;
  total: number;
  limit: number;
  offset: number;
  items: AdminUsageEventItem[];
};

export type EventSortField =
  | "created_at"
  | "day"
  | "component"
  | "model"
  | "provider"
  | "call_kind"
  | "ai_tier"
  | "input_tokens"
  | "output_tokens"
  | "total_tokens"
  | "estimated_cost_usd"
  | "latency_ms"
  | "status";

export function buildUsageQueryString(
  filters: AdminUsageFilters,
  extra?: Record<string, string | number | undefined>,
): string {
  const params = new URLSearchParams();
  const entries: Array<[string, string | number | undefined]> = [
    ["date_from", filters.date_from],
    ["date_to", filters.date_to],
    ["days", filters.date_from || filters.date_to ? undefined : filters.days],
    ["component", filters.component],
    ["model", filters.model],
    ["provider", filters.provider],
    ["call_kind", filters.call_kind],
    ["ai_tier", filters.ai_tier],
    ["user_id", filters.user_id],
    ["status", filters.status],
    ["search", filters.search?.trim() || undefined],
  ];
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      entries.push([k, v]);
    }
  }
  for (const [k, v] of entries) {
    if (v !== undefined && v !== null && String(v).trim() !== "") {
      params.set(k, String(v));
    }
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export function fetchAdminUsageSummary(filters: AdminUsageFilters): Promise<AdminUsageSummary> {
  return api<AdminUsageSummary>(`/admin/usage/summary${buildUsageQueryString(filters)}`);
}

export function fetchAdminUsageEvents(
  filters: AdminUsageFilters,
  options: {
    sort_by?: EventSortField;
    sort_dir?: "asc" | "desc";
    limit?: number;
    offset?: number;
  } = {},
): Promise<AdminUsageEventsResponse> {
  return api<AdminUsageEventsResponse>(
    `/admin/usage/events${buildUsageQueryString(filters, {
      sort_by: options.sort_by,
      sort_dir: options.sort_dir,
      limit: options.limit,
      offset: options.offset,
    })}`,
  );
}

export function buildAdminUsageCsvUrl(filters: AdminUsageFilters): string {
  return `/api/admin/usage/export.csv${buildUsageQueryString(filters)}`;
}

export type AdminModelOption = {
  id: string;
  label: string;
  input_eur_1m: number;
  output_eur_1m: number;
};

export type AdminTierMeta = {
  key: string;
  label: string;
  description: string;
};

export type AdminTaskMeta = {
  key: string;
  group: string;
  label: string;
  description: string;
};

export type AdminReasoningOption = {
  value: string;
  label: string;
};

export type AdminModelsConfig = {
  tiers: Record<string, string>;
  tasks: Record<string, string>;
  tier_reasoning: Record<string, string>;
  task_reasoning: Record<string, string>;
  reasoning_options: AdminReasoningOption[];
  usd_to_eur: number;
  pricing: Record<string, Record<string, number>>;
  tier_catalog: AdminTierMeta[];
  task_catalog: AdminTaskMeta[];
  defaults: {
    tiers: Record<string, string>;
    tasks: Record<string, string>;
    tier_reasoning: Record<string, string>;
    task_reasoning: Record<string, string>;
    usd_to_eur: number;
  };
  available_models: AdminModelOption[];
  config_path: string;
  writable: boolean;
};

export function fetchAdminModelsConfig(): Promise<AdminModelsConfig> {
  return api<AdminModelsConfig>("/admin/usage/models-config");
}

export function saveAdminModelsConfig(payload: {
  tiers?: Record<string, string>;
  tasks?: Record<string, string>;
  tier_reasoning?: Record<string, string>;
  task_reasoning?: Record<string, string>;
  usd_to_eur?: number;
}): Promise<AdminModelsConfig> {
  return api<AdminModelsConfig>("/admin/usage/models-config", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function resetAdminModelsConfig(): Promise<AdminModelsConfig> {
  return api<AdminModelsConfig>("/admin/usage/models-config/reset", {
    method: "POST",
  });
}

export function formatEur(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  if (safe === 0) return "0,00 €";
  if (safe > 0 && safe < 0.01) {
    return `${safe.toFixed(4).replace(".", ",")} €`;
  }
  return `${safe.toFixed(2).replace(".", ",")} €`;
}

export function formatUsd(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  if (safe === 0) return "$0.00";
  if (safe > 0 && safe < 0.01) {
    return `$${safe.toFixed(4)}`;
  }
  return `$${safe.toFixed(2)}`;
}

export function formatTokens(count: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(count) ? count : 0));
  if (safe >= 1_000_000) return `${(safe / 1_000_000).toFixed(2).replace(".", ",")} M`;
  if (safe >= 10_000) return `${(safe / 1_000).toFixed(1).replace(".", ",")} k`;
  return safe.toLocaleString("fr-FR");
}

export function formatLatency(ms: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(ms) ? ms : 0));
  if (safe >= 1000) return `${(safe / 1000).toFixed(1).replace(".", ",")} s`;
  return `${safe} ms`;
}

export function sortRows<T>(
  rows: readonly T[],
  key: keyof T,
  dir: "asc" | "desc",
): T[] {
  const factor = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = a[key];
    const vb = b[key];
    if (typeof va === "number" && typeof vb === "number") {
      return (va - vb) * factor;
    }
    return String(va ?? "").localeCompare(String(vb ?? ""), "fr", { numeric: true }) * factor;
  });
}
