export type EarningsStorageLike = Pick<Storage, "getItem" | "setItem">;

const STORAGE_PREFIX = "clair_earnings_alert_dismissed";

export function buildEarningsAlertStorageKey(userId: string, todayIso: string): string {
  return `${STORAGE_PREFIX}:${userId}:${todayIso}`;
}

export function normalizeAlertSymbol(symbol: string | null | undefined): string {
  return String(symbol || "").trim().toUpperCase();
}

export function buildDividendAlertKey(
  symbol: string | null | undefined,
  eventType: string | null | undefined,
  eventDate: string | null | undefined,
): string {
  const sym = normalizeAlertSymbol(symbol);
  const typ = String(eventType || "").trim().toUpperCase();
  const dt = String(eventDate || "").trim().slice(0, 10);
  if (!sym || !dt) return "";
  return `DIV:${sym}:${typ || "EX"}:${dt}`;
}

export function readDismissedEarningsSymbols(
  storage: EarningsStorageLike | null | undefined,
  userId: string,
  todayIso: string,
): Set<string> {
  if (!storage || !userId || !todayIso) return new Set();
  try {
    const raw = storage.getItem(buildEarningsAlertStorageKey(userId, todayIso));
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    const out = new Set<string>();
    for (const entry of parsed) {
      const norm = normalizeAlertSymbol(typeof entry === "string" ? entry : "");
      if (norm) out.add(norm);
    }
    return out;
  } catch {
    return new Set();
  }
}

export function writeDismissedEarningsSymbols(
  storage: EarningsStorageLike | null | undefined,
  userId: string,
  todayIso: string,
  symbols: Iterable<string>,
): void {
  if (!storage || !userId || !todayIso) return;
  try {
    const existing = readDismissedEarningsSymbols(storage, userId, todayIso);
    for (const sym of symbols) {
      const norm = normalizeAlertSymbol(sym);
      if (norm) existing.add(norm);
    }
    const sorted = Array.from(existing).sort();
    storage.setItem(buildEarningsAlertStorageKey(userId, todayIso), JSON.stringify(sorted));
  } catch {
    // Stockage bloqué (ex. mode privé strict ou sandbox) : ignorer sans casser l'UI.
  }
}

export function getUnseenEarningsSymbols(
  symbols: Iterable<string>,
  dismissed: ReadonlySet<string>,
): string[] {
  const unseen: string[] = [];
  const seen = new Set<string>();
  for (const raw of symbols) {
    const norm = normalizeAlertSymbol(raw);
    if (!norm || seen.has(norm) || dismissed.has(norm)) continue;
    seen.add(norm);
    unseen.push(norm);
  }
  return unseen;
}

export function shouldOpenEarningsAlert(
  symbols: Iterable<string>,
  dismissed: ReadonlySet<string>,
): boolean {
  return getUnseenEarningsSymbols(symbols, dismissed).length > 0;
}
