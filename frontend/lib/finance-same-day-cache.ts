/**
 * Cache mémoire LRU même-jour pour les vues d'une action Finance.
 *
 * Permet de revenir instantanément (0 ms) sur une action déjà consultée le jour même
 * (détails/cours, dossier, états financiers, historique annuel, actualités) sans
 * relancer de requêtes réseau tant que l'utilisateur ne demande pas d'actualisation.
 */

export type FinanceSameDayBucket = "details" | "dossier" | "statements" | "annualHistory" | "news";

const ALL_BUCKETS: FinanceSameDayBucket[] = ["details", "dossier", "statements", "annualHistory", "news"];
const MAX_ENTRIES_PER_BUCKET = 40;

type CacheEntry<T> = {
  day: string;
  value: T;
};

const buckets: Record<FinanceSameDayBucket, Map<string, CacheEntry<unknown>>> = {
  details: new Map(),
  dossier: new Map(),
  statements: new Map(),
  annualHistory: new Map(),
  news: new Map(),
};

export function getLocalDayStamp(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function normId(raw: string): string {
  return raw.trim().toUpperCase();
}

export function getSameDayFinanceCache<T>(
  bucket: FinanceSameDayBucket,
  id: string,
  dayStamp: string = getLocalDayStamp(),
): T | null {
  const k = normId(id);
  if (!k) return null;
  const map = buckets[bucket];
  const entry = map.get(k);
  if (!entry) return null;
  if (entry.day !== dayStamp) {
    map.delete(k);
    return null;
  }
  map.delete(k);
  map.set(k, entry);
  return entry.value as T;
}

export function setSameDayFinanceCache<T>(
  bucket: FinanceSameDayBucket,
  ids: string | string[],
  value: T,
  dayStamp: string = getLocalDayStamp(),
): void {
  const list = Array.isArray(ids) ? ids : [ids];
  const map = buckets[bucket];
  for (const raw of list) {
    const k = normId(raw);
    if (!k) continue;
    map.delete(k);
    map.set(k, { day: dayStamp, value });
  }
  while (map.size > MAX_ENTRIES_PER_BUCKET) {
    const oldest = map.entries().next().value as [string, CacheEntry<unknown>] | undefined;
    if (!oldest) break;
    map.delete(oldest[0]);
  }
}

export function invalidateSameDayFinanceBucket(
  bucket: FinanceSameDayBucket,
  symbolOrId?: string,
): void {
  const map = buckets[bucket];
  if (!symbolOrId) {
    map.clear();
    return;
  }
  const needle = normId(symbolOrId);
  if (!needle) return;
  for (const [existing] of Array.from(map.entries())) {
    if (existing === needle || existing.startsWith(`${needle}::`)) {
      map.delete(existing);
    }
  }
}

export function clearSameDayFinanceCache(): void {
  for (const b of ALL_BUCKETS) {
    buckets[b].clear();
  }
}
