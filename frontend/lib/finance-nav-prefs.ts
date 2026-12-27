import { safeGetStorageItem, safeSetStorageItem } from "./safe-storage";

export type RecentFinanceTicker = {
  symbol: string;
  target: string;
  name: string;
  price?: number | null;
  currency?: string;
  changePct?: number | null;
  visitedAt: number;
};

export const FINANCE_LAST_TAB_STORAGE_KEY = "clair_finance_last_tab_v1";
export const FINANCE_LAST_SYMBOL_STORAGE_KEY = "clair_finance_last_symbol_v1";
export const FINANCE_RECENT_TICKERS_STORAGE_KEY = "clair_finance_recent_tickers_v1";
export const MAX_RECENT_FINANCE_TICKERS = 8;

export const FINANCE_MAIN_TAB_LABELS: Record<string, { section: string; group: string }> = {
  search_indices: { section: "Marchés & Indices", group: "Marchés & Secteurs" },
  sectors: { section: "Secteurs", group: "Marchés & Secteurs" },
  journal: { section: "Journal Bourse", group: "Marché & Découverte" },
  cockpit: { section: "Cockpit Pro", group: "Marché & Découverte" },
  fundamentals: { section: "Fiche Valeur", group: "Action active" },
  chart_tech: { section: "Graphique", group: "Action active" },
  screener: { section: "Screener", group: "Marché & Découverte" },
  thematic_reports: { section: "Thématiques & 13F", group: "Marché & Découverte" },
  portfolio: { section: "Portefeuille", group: "Mon Suivi" },
  earnings: { section: "Résultats", group: "Résultats & Insiders" },
  insiders: { section: "Insiders", group: "Résultats & Insiders" },
  data_sync: { section: "Données & Sécurité", group: "Système" },
  trading_game: { section: "Replay", group: "Labo" },
  backtest: { section: "Backtest", group: "Labo" },
};

const ALLOWED_LAST_TABS = new Set<string>(Object.keys(FINANCE_MAIN_TAB_LABELS));

export function getFinanceBreadcrumb(
  mainTab: string,
  symbol?: string | null,
  stockTabLabel?: string | null,
): string[] {
  const trail = ["Finance"];
  if (mainTab === "search_indices") {
    trail.push("Marchés & Secteurs", "Indices & Matières");
    return trail;
  }
  if (mainTab === "sectors") {
    trail.push("Marchés & Secteurs", "Secteurs");
    return trail;
  }
  if (mainTab === "earnings") {
    trail.push("Résultats & Insiders", "Résultats");
    return trail;
  }
  if (mainTab === "insiders") {
    trail.push("Résultats & Insiders", "Insiders");
    return trail;
  }
  const meta = FINANCE_MAIN_TAB_LABELS[mainTab];
  if (meta) {
    trail.push(meta.section);
  }
  if (mainTab === "fundamentals" || mainTab === "chart_tech") {
    const cleanSym = (symbol || "").trim();
    if (cleanSym) trail.push(cleanSym);
    if (mainTab === "fundamentals" && stockTabLabel) {
      trail.push(stockTabLabel);
    }
  }
  return trail;
}

export function loadLastFinanceTab(): string | null {
  const raw = (safeGetStorageItem(FINANCE_LAST_TAB_STORAGE_KEY) || "").trim();
  if (!raw) return null;
  if (raw === "portfolio_generator") return "portfolio";
  return ALLOWED_LAST_TABS.has(raw) ? raw : null;
}

export function saveLastFinanceTab(tab: string): void {
  const normalized = tab === "portfolio_generator" ? "portfolio" : tab;
  if (!ALLOWED_LAST_TABS.has(normalized)) return;
  safeSetStorageItem(FINANCE_LAST_TAB_STORAGE_KEY, normalized);
}

export function loadLastFinanceSymbol(): string | null {
  const raw = (safeGetStorageItem(FINANCE_LAST_SYMBOL_STORAGE_KEY) || "").trim();
  return raw || null;
}

export function saveLastFinanceSymbol(symbol: string): void {
  const clean = symbol.trim();
  if (!clean) return;
  safeSetStorageItem(FINANCE_LAST_SYMBOL_STORAGE_KEY, clean);
}

export function normalizeRecentTickersList(raw: unknown): RecentFinanceTicker[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: RecentFinanceTicker[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Partial<RecentFinanceTicker>;
    const symbol = typeof obj.symbol === "string" ? obj.symbol.trim() : "";
    const target = typeof obj.target === "string" ? obj.target.trim() : symbol;
    if (!symbol && !target) continue;
    const key = (target || symbol).toUpperCase();
    const symKey = (symbol || target).toUpperCase();
    if (seen.has(key) || seen.has(symKey)) continue;
    seen.add(key);
    seen.add(symKey);
    out.push({
      symbol: symbol || target,
      target: target || symbol,
      name: typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : symbol || target,
      price: typeof obj.price === "number" && Number.isFinite(obj.price) ? obj.price : null,
      currency: typeof obj.currency === "string" && obj.currency.trim() ? obj.currency.trim() : undefined,
      changePct: typeof obj.changePct === "number" && Number.isFinite(obj.changePct) ? obj.changePct : null,
      visitedAt: typeof obj.visitedAt === "number" && Number.isFinite(obj.visitedAt) ? obj.visitedAt : 0,
    });
    if (out.length >= MAX_RECENT_FINANCE_TICKERS) break;
  }
  return out;
}

export function loadRecentFinanceTickers(): RecentFinanceTicker[] {
  const raw = safeGetStorageItem(FINANCE_RECENT_TICKERS_STORAGE_KEY);
  if (!raw) return [];
  try {
    return normalizeRecentTickersList(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function pushRecentFinanceTicker(
  existing: readonly RecentFinanceTicker[],
  entry: Omit<RecentFinanceTicker, "visitedAt">,
  nowMs: number = Date.now(),
): RecentFinanceTicker[] {
  const symbol = entry.symbol.trim();
  const target = (entry.target || entry.symbol).trim();
  if (!symbol && !target) return normalizeRecentTickersList(existing);
  const nextEntry: RecentFinanceTicker = {
    symbol: symbol || target,
    target: target || symbol,
    name: (entry.name || symbol || target).trim(),
    price: typeof entry.price === "number" && Number.isFinite(entry.price) ? entry.price : null,
    currency: entry.currency?.trim() || undefined,
    changePct:
      typeof entry.changePct === "number" && Number.isFinite(entry.changePct) ? entry.changePct : null,
    visitedAt: nowMs,
  };
  return normalizeRecentTickersList([nextEntry, ...existing]);
}

export function recordRecentFinanceTicker(
  entry: Omit<RecentFinanceTicker, "visitedAt">,
): RecentFinanceTicker[] {
  const updated = pushRecentFinanceTicker(loadRecentFinanceTickers(), entry);
  safeSetStorageItem(FINANCE_RECENT_TICKERS_STORAGE_KEY, JSON.stringify(updated));
  return updated;
}
