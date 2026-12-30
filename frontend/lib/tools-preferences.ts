"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { safeGetStorageItem, safeSetStorageItem } from "./safe-storage";

export const TOOLS_PREFS_STORAGE_KEY = "clair_tools_prefs_v1";
export const TOOLS_PREFS_EVENT = "clair-tools-prefs-changed";

export interface ToolsPreferences {
  favorites: string[];
  groupOrder: string[];
  cardOrderByGroup: Record<string, string[]>;
}

export const DEFAULT_TOOLS_PREFERENCES: ToolsPreferences = {
  favorites: [],
  groupOrder: [],
  cardOrderByGroup: {},
};

function normalizeIdArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function normalizeToolsPreferences(raw: unknown): ToolsPreferences {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { favorites: [], groupOrder: [], cardOrderByGroup: {} };
  }
  const obj = raw as Record<string, unknown>;
  const favorites = normalizeIdArray(obj.favorites);
  const groupOrder = normalizeIdArray(obj.groupOrder);
  const cardOrderByGroup: Record<string, string[]> = {};
  if (obj.cardOrderByGroup && typeof obj.cardOrderByGroup === "object" && !Array.isArray(obj.cardOrderByGroup)) {
    for (const [key, val] of Object.entries(obj.cardOrderByGroup as Record<string, unknown>)) {
      const cleanKey = key.trim();
      if (!cleanKey) continue;
      const list = normalizeIdArray(val);
      if (list.length > 0) {
        cardOrderByGroup[cleanKey] = list;
      }
    }
  }
  return { favorites, groupOrder, cardOrderByGroup };
}

export function toggleToolFavorite(prefs: ToolsPreferences, itemId: string): ToolsPreferences {
  const cleanId = itemId.trim();
  if (!cleanId) return prefs;
  const exists = prefs.favorites.includes(cleanId);
  const nextFavorites = exists
    ? prefs.favorites.filter((id) => id !== cleanId)
    : [...prefs.favorites, cleanId];
  return {
    ...prefs,
    favorites: nextFavorites,
  };
}

export function reorderIdList(currentIds: readonly string[], fromId: string, toId: string): string[] {
  const next = [...currentIds];
  if (!fromId || !toId || fromId === toId) return next;
  const fromIdx = next.indexOf(fromId);
  const toIdx = next.indexOf(toId);
  if (fromIdx < 0 || toIdx < 0) return next;
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

export function moveIdByDelta(currentIds: readonly string[], itemId: string, delta: -1 | 1): string[] {
  const next = [...currentIds];
  const idx = next.indexOf(itemId);
  if (idx < 0) return next;
  const targetIdx = idx + delta;
  if (targetIdx < 0 || targetIdx >= next.length) return next;
  const [moved] = next.splice(idx, 1);
  next.splice(targetIdx, 0, moved);
  return next;
}

export function applyCustomOrder<T extends { id: string }>(
  items: readonly T[],
  customOrder: readonly string[] | undefined,
): T[] {
  if (!customOrder || customOrder.length === 0) {
    return [...items];
  }
  const byId = new Map<string, T>();
  for (const item of items) {
    byId.set(item.id, item);
  }
  const ordered: T[] = [];
  const used = new Set<string>();
  for (const id of customOrder) {
    const found = byId.get(id);
    if (found && !used.has(id)) {
      ordered.push(found);
      used.add(id);
    }
  }
  for (const item of items) {
    if (!used.has(item.id)) {
      ordered.push(item);
      used.add(item.id);
    }
  }
  return ordered;
}

export function resetToolsOrder(prefs: ToolsPreferences): ToolsPreferences {
  return {
    favorites: [...prefs.favorites],
    groupOrder: [],
    cardOrderByGroup: {},
  };
}

export function hasCustomToolsOrder(prefs: ToolsPreferences): boolean {
  return prefs.groupOrder.length > 0 || Object.keys(prefs.cardOrderByGroup).length > 0;
}

export function readToolsPreferences(): ToolsPreferences {
  const raw = safeGetStorageItem(TOOLS_PREFS_STORAGE_KEY);
  if (!raw) return DEFAULT_TOOLS_PREFERENCES;
  try {
    return normalizeToolsPreferences(JSON.parse(raw));
  } catch {
    return DEFAULT_TOOLS_PREFERENCES;
  }
}

export function saveToolsPreferences(prefs: ToolsPreferences): boolean {
  const normalized = normalizeToolsPreferences(prefs);
  const ok = safeSetStorageItem(TOOLS_PREFS_STORAGE_KEY, JSON.stringify(normalized));
  if (ok && typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent(TOOLS_PREFS_EVENT, { detail: normalized }));
    } catch {
      // Non-fatal
    }
  }
  return ok;
}

let cachedRaw: string | null = null;
let cachedSnapshot: ToolsPreferences = DEFAULT_TOOLS_PREFERENCES;

function getToolsPreferencesSnapshot(): ToolsPreferences {
  if (typeof window === "undefined") return DEFAULT_TOOLS_PREFERENCES;
  const raw = safeGetStorageItem(TOOLS_PREFS_STORAGE_KEY);
  if (raw === cachedRaw) {
    return cachedSnapshot;
  }
  cachedRaw = raw;
  if (!raw) {
    cachedSnapshot = DEFAULT_TOOLS_PREFERENCES;
  } else {
    try {
      cachedSnapshot = normalizeToolsPreferences(JSON.parse(raw));
    } catch {
      cachedSnapshot = DEFAULT_TOOLS_PREFERENCES;
    }
  }
  return cachedSnapshot;
}

export function useToolsPreferences() {
  const prefs = useSyncExternalStore(
    (onStoreChange) => {
      if (typeof window === "undefined") return () => {};
      const handleCustom = () => onStoreChange();
      const handleStorage = (e: StorageEvent) => {
        if (e.key === TOOLS_PREFS_STORAGE_KEY) {
          onStoreChange();
        }
      };
      window.addEventListener(TOOLS_PREFS_EVENT, handleCustom);
      window.addEventListener("storage", handleStorage);
      return () => {
        window.removeEventListener(TOOLS_PREFS_EVENT, handleCustom);
        window.removeEventListener("storage", handleStorage);
      };
    },
    getToolsPreferencesSnapshot,
    () => DEFAULT_TOOLS_PREFERENCES,
  );

  const favoriteSet = useMemo(() => new Set(prefs.favorites), [prefs.favorites]);

  const isFavorite = useCallback((id: string) => favoriteSet.has(id), [favoriteSet]);

  const toggleFavorite = useCallback((id: string) => {
    const current = readToolsPreferences();
    saveToolsPreferences(toggleToolFavorite(current, id));
  }, []);

  const setFavoritesOrder = useCallback((nextFavorites: string[]) => {
    const current = readToolsPreferences();
    saveToolsPreferences({ ...current, favorites: nextFavorites });
  }, []);

  const setGroupOrder = useCallback((nextGroupOrder: string[]) => {
    const current = readToolsPreferences();
    saveToolsPreferences({ ...current, groupOrder: nextGroupOrder });
  }, []);

  const setCardOrderForGroup = useCallback((groupKey: string, nextIds: string[]) => {
    const current = readToolsPreferences();
    saveToolsPreferences({
      ...current,
      cardOrderByGroup: {
        ...current.cardOrderByGroup,
        [groupKey]: nextIds,
      },
    });
  }, []);

  const resetOrder = useCallback(() => {
    const current = readToolsPreferences();
    saveToolsPreferences(resetToolsOrder(current));
  }, []);

  return {
    prefs,
    favorites: prefs.favorites,
    favoriteSet,
    isFavorite,
    toggleFavorite,
    setFavoritesOrder,
    setGroupOrder,
    setCardOrderForGroup,
    resetOrder,
    hasCustomOrder: hasCustomToolsOrder(prefs),
  };
}
