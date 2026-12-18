/**
 * Hook React et ré-export complet du store global Mode Hors-Ligne (`offline-mode-store.ts`).
 */

import { useCallback, useState, useSyncExternalStore } from "react";
import {
  hydrateOfflineModeFromServer,
  OFFLINE_DISABLED_REASON,
  OFFLINE_MODE_STORAGE_SLOT,
  readOfflineMode,
  setOfflineMode,
  subscribeOfflineMode,
} from "./offline-mode-store";

export {
  hydrateOfflineModeFromServer,
  OFFLINE_DISABLED_REASON,
  OFFLINE_MODE_STORAGE_SLOT,
  readOfflineMode,
  setOfflineMode,
  subscribeOfflineMode,
};

const getServerSnapshot = () => false;

export function useOfflineMode(): {
  isOffline: boolean;
  isUpdating: boolean;
  setOffline: (offline: boolean) => Promise<void>;
  toggleOfflineMode: () => Promise<void>;
} {
  const isOffline = useSyncExternalStore(subscribeOfflineMode, readOfflineMode, getServerSnapshot);
  const [isUpdating, setIsUpdating] = useState(false);

  const setOffline = useCallback(async (next: boolean) => {
    setIsUpdating(true);
    try {
      await setOfflineMode(next);
    } finally {
      setIsUpdating(false);
    }
  }, []);

  const toggleOfflineMode = useCallback(async () => {
    await setOffline(!readOfflineMode());
  }, [setOffline]);

  return { isOffline, isUpdating, setOffline, toggleOfflineMode };
}
