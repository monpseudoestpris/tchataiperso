/**
 * Store global pur (sans dépendance React) du Mode Hors-Ligne utilisateur (100 % explicite, zéro sonde réseau).
 *
 * - Synchronisé entre tous les onglets (`/` et `/studio/[tool]`) via `BroadcastChannel` + `localStorage`.
 * - Persisté côté serveur via `POST /api/system/offline-mode` et hydraté depuis `GET /api/config`.
 * - Lu de façon synchrone par `api-client.ts` et `api.ts` pour injecter `X-Clair-Offline: 1`.
 */

import { broadcastOfflineModeChanged, subscribeCrossTabMessages } from "./cross-tab-bridge";

export const OFFLINE_MODE_STORAGE_SLOT = "clair_offline_mode_v1";
export const OFFLINE_DISABLED_REASON =
  "Mode Hors-Ligne actif : cette fonction nécessite l'IA ou une connexion Internet.";

let memoryOfflineFlag = false;
let initializedFromStorage = false;
const listeners = new Set<() => void>();
let globalListenersAttached = false;

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function readStorageFlag(): boolean | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(OFFLINE_MODE_STORAGE_SLOT);
    if (raw === "1" || raw === "true") return true;
    if (raw === "0" || raw === "false") return false;
    return null;
  } catch {
    return null;
  }
}

function writeStorageFlag(offline: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(OFFLINE_MODE_STORAGE_SLOT, offline ? "1" : "0");
  } catch {
    // Stockage navigateur indisponible : `memoryOfflineFlag` assure la continuité en mémoire.
  }
}

function ensureGlobalListeners(): void {
  if (globalListenersAttached || typeof window === "undefined") return;
  globalListenersAttached = true;

  window.addEventListener("storage", () => {
    const stored = readStorageFlag();
    if (stored !== null && stored !== memoryOfflineFlag) {
      memoryOfflineFlag = stored;
      notifyListeners();
    }
  });

  subscribeCrossTabMessages((msg) => {
    if (msg.type === "offline_mode_changed") {
      if (msg.offline !== memoryOfflineFlag) {
        memoryOfflineFlag = msg.offline;
        writeStorageFlag(msg.offline);
        notifyListeners();
      }
    }
  });
}

export function readOfflineMode(): boolean {
  if (!initializedFromStorage && typeof window !== "undefined") {
    initializedFromStorage = true;
    const stored = readStorageFlag();
    if (stored !== null) {
      memoryOfflineFlag = stored;
    }
  }
  return memoryOfflineFlag;
}

/** Retourne des en-têtes enrichis avec `X-Clair-Offline: 1` si le Mode Hors-Ligne est actif. */
export function withOfflineHeader(init?: HeadersInit): Headers {
  const headers = new Headers(init);
  if (readOfflineMode()) {
    headers.set("X-Clair-Offline", "1");
  }
  return headers;
}

export function subscribeOfflineMode(listener: () => void): () => void {
  ensureGlobalListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Hydrate l'état local à partir de `config.offline_mode` retourné par le serveur. */
export function hydrateOfflineModeFromServer(serverOffline: boolean | undefined): void {
  if (typeof serverOffline !== "boolean") return;
  initializedFromStorage = true;
  if (memoryOfflineFlag !== serverOffline) {
    memoryOfflineFlag = serverOffline;
    writeStorageFlag(serverOffline);
    notifyListeners();
  } else {
    writeStorageFlag(serverOffline);
  }
}

/** Active ou désactive explicitement le Mode Hors-Ligne sur tous les onglets et sur le backend. */
export async function setOfflineMode(nextOffline: boolean): Promise<boolean> {
  const flag = Boolean(nextOffline);
  initializedFromStorage = true;
  memoryOfflineFlag = flag;
  writeStorageFlag(flag);
  notifyListeners();
  broadcastOfflineModeChanged(flag);

  if (typeof fetch !== "undefined") {
    try {
      const res = await fetch("/api/system/offline-mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ offline: flag }),
        cache: "no-store",
      });
      if (res.ok) {
        const data = (await res.json()) as { offline?: boolean };
        if (typeof data.offline === "boolean" && data.offline !== memoryOfflineFlag) {
          memoryOfflineFlag = data.offline;
          writeStorageFlag(data.offline);
          notifyListeners();
        }
      }
    } catch {
      // L'état local et l'en-tête X-Clair-Offline garantissent le mode hors-ligne.
    }
  }
  return memoryOfflineFlag;
}
