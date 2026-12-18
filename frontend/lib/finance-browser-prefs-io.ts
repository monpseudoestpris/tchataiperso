/**
 * Collecte et restauration sécurisées des préférences & tracés Finance stockés en `localStorage`.
 * Permet d'inclure les tracés graphiques, onglets multi-UT, Tableau libre (Whiteboard),
 * colonnes personnalisées et paramètres d'indicateurs dans l'archive `.zip` portable.
 */

const EXACT_FINANCE_PREF_NAMES: ReadonlySet<string> = new Set([
  "clair_finance_indicator_params_v1",
  "clair_finance_custom_fills_v1",
  "clair_finance_chart_tabs_v1",
  "clair_finance_active_chart_tab_v1",
  "clair_cockpit_whiteboard_v1",
  "clair_finance_watchlist_columns_v1",
  "clair:screener:customColumns:v2",
  "clair:screener:nameColWidth",
  "clair_finance_nav_collapsed_v1",
  "clair_finance_wl_sidebar_open_v1",
  "clair_finance_wl_sidebar_wide_v1",
  "clair_active_watchlist_id_v1",
]);

const ALLOWED_FINANCE_PREF_PREFIXES: readonly string[] = [
  "clair_finance_drawings_",
  "clair:fin-col-order:",
];

export function isAllowedFinancePrefKey(name: string): boolean {
  if (EXACT_FINANCE_PREF_NAMES.has(name)) return true;
  return ALLOWED_FINANCE_PREF_PREFIXES.some((prefix) => name.startsWith(prefix));
}

export type BrowserFinancePrefsSummary = {
  totalKeys: number;
  drawingsSymbols: number;
  whiteboardCount: number;
  hasCustomColumns: boolean;
};

export function collectFinanceBrowserPreferences(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const result: Record<string, string> = {};
  try {
    for (const [entryName, rawVal] of Object.entries(window.localStorage)) {
      if (!entryName || !isAllowedFinancePrefKey(entryName)) continue;
      if (typeof rawVal === "string") {
        result[entryName] = rawVal;
      }
    }
  } catch {
    return {};
  }
  return result;
}

export function summarizeFinanceBrowserPreferences(
  prefs?: Record<string, string>,
): BrowserFinancePrefsSummary {
  const map = prefs ?? collectFinanceBrowserPreferences();
  const entries = Object.entries(map);
  let drawingsSymbols = 0;
  let whiteboardCount = 0;
  for (const [entryName, rawVal] of entries) {
    if (entryName.startsWith("clair_finance_drawings_")) {
      try {
        const parsed = JSON.parse(rawVal || "[]");
        if (Array.isArray(parsed) && parsed.length > 0) drawingsSymbols += 1;
      } catch {
        // Ignorer une entrée corrompue
      }
    }
    if (entryName === "clair_cockpit_whiteboard_v1") {
      try {
        const parsed = JSON.parse(rawVal || "[]");
        if (Array.isArray(parsed)) whiteboardCount = parsed.length;
      } catch {
        // Ignorer
      }
    }
  }
  return {
    totalKeys: entries.length,
    drawingsSymbols,
    whiteboardCount,
    hasCustomColumns:
      "clair:screener:customColumns:v2" in map || "clair_finance_watchlist_columns_v1" in map,
  };
}

export function restoreFinanceBrowserPreferences(
  prefs: Record<string, unknown> | null | undefined,
): number {
  if (typeof window === "undefined" || !prefs || typeof prefs !== "object") return 0;
  let restored = 0;
  try {
    const storage = window.localStorage;
    for (const [entryName, rawVal] of Object.entries(prefs)) {
      if (!isAllowedFinancePrefKey(entryName)) continue;
      const serialized = typeof rawVal === "string" ? rawVal : JSON.stringify(rawVal);
      if (serialized.length > 2_000_000) continue;
      storage.setItem(entryName, serialized);
      restored += 1;
    }
  } catch {
    return restored;
  }
  return restored;
}
