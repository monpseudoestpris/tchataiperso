/**
 * Accès sécurisé à `window.localStorage` (invariant ADR-0006 / SSR).
 *
 * Sous iframe `sandbox` (origine opaque `null`), en navigation privée stricte ou lors du rendu SSR,
 * `window.localStorage` peut être indisponible ou lever `SecurityError` / `QuotaExceededError`.
 * Ce module centralise ces replis pour éviter les `catch {}` muets dupliqués dans les composants.
 */

export function safeGetStorageItem(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function safeSetStorageItem(key: string, value: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function safeRemoveStorageItem(key: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
