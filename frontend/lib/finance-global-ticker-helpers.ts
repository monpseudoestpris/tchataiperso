import type { CatalogSearchItem, WatchlistItem } from "./api";

export type GlobalTickerOption = {
  id: string;
  target: string;
  displayName: string;
  symbolTag: string;
  subtitle?: string;
  metaBadge?: string;
  price?: number | null;
  currency?: string;
  change1dPct?: number | null;
  cached?: boolean;
  isCurrent?: boolean;
  source: "watchlist" | "catalog" | "direct";
};

export function normalizeTickerKey(value?: string | null): string {
  return (value || "").trim().toUpperCase();
}

export function isTickerScopedMainTab(mainTab: string): boolean {
  return mainTab === "fundamentals" || mainTab === "chart_tech";
}

export function resolveMainTabAfterGlobalTickerSelect(currentMainTab: string): string {
  return isTickerScopedMainTab(currentMainTab) ? currentMainTab : "fundamentals";
}

export function resolveMainTabAfterWatchlistSelect(currentMainTab: string): string {
  if (currentMainTab === "fundamentals" || currentMainTab === "chart_tech" || currentMainTab === "cockpit") {
    return currentMainTab;
  }
  return "fundamentals";
}

export function buildCurrentTickerKeys(
  currentSymbol?: string | null,
  currentEodTicker?: string | null,
  currentYahooSymbol?: string | null,
): Set<string> {
  const keys = new Set<string>();
  for (const candidate of [currentSymbol, currentEodTicker, currentYahooSymbol]) {
    const norm = normalizeTickerKey(candidate);
    if (norm) keys.add(norm);
  }
  return keys;
}

export function isWatchlistItemActive(item: WatchlistItem, currentKeys: Set<string>): boolean {
  return (
    currentKeys.has(normalizeTickerKey(item.symbol)) ||
    currentKeys.has(normalizeTickerKey(item.eod_ticker)) ||
    currentKeys.has(normalizeTickerKey(item.yahoo_symbol))
  );
}

export function getAdjacentWatchlistItems(
  watchlist: WatchlistItem[],
  currentKeys: Set<string>,
): { prev: WatchlistItem | null; next: WatchlistItem | null } {
  if (watchlist.length < 2) {
    return { prev: null, next: null };
  }
  const idx = watchlist.findIndex(item => isWatchlistItemActive(item, currentKeys));
  if (idx < 0) {
    return {
      prev: watchlist[watchlist.length - 1],
      next: watchlist[0],
    };
  }
  return {
    prev: watchlist[(idx - 1 + watchlist.length) % watchlist.length],
    next: watchlist[(idx + 1) % watchlist.length],
  };
}

export function buildGlobalTickerOptions(params: {
  searchText: string;
  watchlist: WatchlistItem[];
  catalogMatches: CatalogSearchItem[];
  currentKeys: Set<string>;
}): GlobalTickerOption[] {
  const { searchText, watchlist, catalogMatches, currentKeys } = params;
  const trimmed = searchText.trim();
  const lower = trimmed.toLowerCase();
  const out: GlobalTickerOption[] = [];
  const seenTargets = new Set<string>();

  const matchingWatchlist = trimmed
    ? watchlist.filter(item => {
        const hay = `${item.symbol} ${item.eod_ticker} ${item.yahoo_symbol} ${item.name}`.toLowerCase();
        return hay.includes(lower);
      })
    : watchlist;

  for (const item of matchingWatchlist.slice(0, trimmed ? 8 : 12)) {
    const target = item.eod_ticker || item.yahoo_symbol || item.symbol;
    const norm = normalizeTickerKey(target);
    if (norm) seenTargets.add(norm);
    if (item.symbol) seenTargets.add(normalizeTickerKey(item.symbol));
    out.push({
      id: `wl-${item.id}`,
      target,
      displayName: item.name || item.symbol,
      symbolTag: item.symbol || target,
      metaBadge: item.exchange || undefined,
      price: item.price,
      currency: item.currency,
      change1dPct: item.change_1d_pct,
      isCurrent: isWatchlistItemActive(item, currentKeys),
      source: "watchlist",
    });
  }

  if (trimmed.length >= 2) {
    for (const m of catalogMatches) {
      const target = m.eod_ticker || m.yahoo_symbol || m.symbol;
      const normTarget = normalizeTickerKey(target);
      const normSym = normalizeTickerKey(m.symbol);
      if ((normTarget && seenTargets.has(normTarget)) || (normSym && seenTargets.has(normSym))) {
        continue;
      }
      if (normTarget) seenTargets.add(normTarget);
      out.push({
        id: `cat-${target}-${m.index_code ?? ""}`,
        target,
        displayName: m.name || target,
        symbolTag: target,
        subtitle: m.sector || undefined,
        metaBadge: m.index_code || m.exchange || undefined,
        cached: m.cached,
        isCurrent:
          currentKeys.has(normTarget) ||
          currentKeys.has(normSym) ||
          currentKeys.has(normalizeTickerKey(m.yahoo_symbol)),
        source: "catalog",
      });
    }
  }

  if (trimmed.length > 0) {
    const normTrimmed = normalizeTickerKey(trimmed);
    if (!seenTargets.has(normTrimmed)) {
      out.push({
        id: `direct-${normTrimmed}`,
        target: trimmed,
        displayName: `Rechercher « ${trimmed} »`,
        symbolTag: trimmed.toUpperCase(),
        subtitle: "Recherche directe EODHD / Yahoo Finance (synchro en tâche de fond)",
        source: "direct",
      });
    }
  }

  return out;
}
