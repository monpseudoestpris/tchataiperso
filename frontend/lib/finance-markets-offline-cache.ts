/**
 * Cache local navigateur pour Secteurs & Marchés (Indices + Matières premières).
 *
 * Garantit qu'au passage hors-ligne les dernières données reçues restent immédiatement
 * consultables et mises à jour à chaque synchronisation réussie (0 appel réseau requis).
 */

import type {
  CommodityQuoteItem,
  PrincipalIndexInfo,
  WarehouseOverview,
} from "@/lib/api";
import type { SectorHeatmapResponse } from "@/lib/finance-markets-api";
import { safeGetStorageItem, safeSetStorageItem } from "@/lib/safe-storage";

const SECTORS_CACHE_PREFIX = "clair:finance:sectors:v1:";
const INDICES_CACHE_KEY = "clair:finance:indices:v1";
const COMMODITIES_CACHE_KEY = "clair:finance:commodities:v1";

type CachedEnvelope<T> = {
  savedAt: string;
  data: T;
};

type CachedIndicesBundle = {
  indices: PrincipalIndexInfo[];
  warehouse: WarehouseOverview | null;
};

function readEnvelope<T>(key: string): CachedEnvelope<T> | null {
  const raw = safeGetStorageItem(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CachedEnvelope<T>> | null;
    if (!parsed || typeof parsed !== "object" || parsed.data === undefined) {
      return null;
    }
    return {
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : "",
      data: parsed.data as T,
    };
  } catch {
    return null;
  }
}

function writeEnvelope<T>(key: string, data: T): void {
  const payload: CachedEnvelope<T> = {
    savedAt: new Date().toISOString(),
    data,
  };
  safeSetStorageItem(key, JSON.stringify(payload));
}

function sectorCacheKey(scope: string, cap: string, mode: string): string {
  return `${SECTORS_CACHE_PREFIX}${scope}|${cap}|${mode}`;
}

export function loadCachedSectorHeatmap(
  scope: string,
  cap: string,
  mode: string,
): SectorHeatmapResponse | null {
  const env = readEnvelope<SectorHeatmapResponse>(sectorCacheKey(scope, cap, mode));
  if (!env?.data || !Array.isArray(env.data.sectors)) return null;
  return env.data;
}

export function saveCachedSectorHeatmap(payload: SectorHeatmapResponse): void {
  if (!payload || !Array.isArray(payload.sectors) || payload.sectors.length === 0) return;
  writeEnvelope(sectorCacheKey(payload.scope, payload.cap, payload.mode), payload);
}

export function loadCachedPrincipalIndices(): CachedIndicesBundle | null {
  const env = readEnvelope<CachedIndicesBundle>(INDICES_CACHE_KEY);
  if (!env?.data || !Array.isArray(env.data.indices) || env.data.indices.length === 0) {
    return null;
  }
  return env.data;
}

export function saveCachedPrincipalIndices(
  indices: PrincipalIndexInfo[],
  warehouse: WarehouseOverview | null,
): void {
  if (!Array.isArray(indices) || indices.length === 0) return;
  writeEnvelope<CachedIndicesBundle>(INDICES_CACHE_KEY, { indices, warehouse });
}

export function loadCachedCommodities(): CommodityQuoteItem[] | null {
  const env = readEnvelope<CommodityQuoteItem[]>(COMMODITIES_CACHE_KEY);
  if (!env?.data || !Array.isArray(env.data) || env.data.length === 0) return null;
  return env.data;
}

export function saveCachedCommodities(items: CommodityQuoteItem[]): void {
  if (!Array.isArray(items) || items.length === 0) return;
  writeEnvelope(COMMODITIES_CACHE_KEY, items);
}
