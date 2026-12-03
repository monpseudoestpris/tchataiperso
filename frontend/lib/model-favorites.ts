"use client";

import { useMemo, useSyncExternalStore } from "react";

export type ModelCategory = "llm" | "image";

export const FAVORITE_LLM_MODELS_KEY = "clair_favorite_models";
export const FAVORITE_IMAGE_MODELS_KEY = "clair_favorite_image_models";
export const MODEL_FAVORITES_EVENT = "clair-model-favorites-changed";

export function getFavoritesStorageKey(category: ModelCategory = "llm"): string {
  return category === "image" ? FAVORITE_IMAGE_MODELS_KEY : FAVORITE_LLM_MODELS_KEY;
}

export function readFavoriteModels(category: ModelCategory = "llm"): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(getFavoritesStorageKey(category));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
  } catch {
    return [];
  }
}

export function saveFavoriteModels(models: string[], category: ModelCategory = "llm"): boolean {
  if (typeof window === "undefined") return false;
  const unique = Array.from(new Set(models.filter((item): item is string => typeof item === "string" && item.trim().length > 0)));
  const key = getFavoritesStorageKey(category);
  try {
    window.localStorage.setItem(key, JSON.stringify(unique));
  } catch {
    return false;
  }

  try {
    window.dispatchEvent(
      new CustomEvent(MODEL_FAVORITES_EVENT, {
        detail: { category, favorites: unique },
      })
    );
  } catch {
    // CustomEvent dispatch failure is non-fatal
  }
  return true;
}

export function toggleFavoriteModel(modelId: string, category: ModelCategory = "llm"): boolean {
  if (!modelId) return false;
  const current = readFavoriteModels(category);
  const exists = current.includes(modelId);
  const updated = exists ? current.filter((id) => id !== modelId) : [modelId, ...current];
  saveFavoriteModels(updated, category);
  return !exists;
}

export function isModelFavorite(modelId: string, favorites: string[] | Set<string>): boolean {
  if (!modelId) return false;
  if (favorites instanceof Set) return favorites.has(modelId);
  return favorites.includes(modelId);
}

/**
 * Sorts an array of models so that favorite models appear at the top ("en tête"),
 * preserving relative order among favorites and non-favorites.
 */
export function sortModelsWithFavorites<T extends { id: string }>(
  items: T[],
  favorites: string[] | Set<string>,
  currentModelId?: string
): T[] {
  const favSet = favorites instanceof Set ? favorites : new Set(favorites);

  return [...items].sort((a, b) => {
    const aFav = favSet.has(a.id);
    const bFav = favSet.has(b.id);

    // 1. Favorites come first
    if (aFav && !bFav) return -1;
    if (!aFav && bFav) return 1;

    // 2. Active model first within its category (within favorites or non-favorites)
    if (currentModelId) {
      if (a.id === currentModelId) return -1;
      if (b.id === currentModelId) return 1;
    }

    return 0;
  });
}

const cachedRaw: Record<ModelCategory, string | null> = { llm: null, image: null };
const cachedParsed: Record<ModelCategory, string[]> = { llm: [], image: [] };

function getFavoritesSnapshot(category: ModelCategory): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(getFavoritesStorageKey(category));
    if (raw === cachedRaw[category]) {
      return cachedParsed[category];
    }
    cachedRaw[category] = raw;
    if (!raw) {
      cachedParsed[category] = [];
    } else {
      const parsed = JSON.parse(raw);
      cachedParsed[category] = Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        : [];
    }
    return cachedParsed[category];
  } catch {
    return [];
  }
}

const SERVER_EMPTY_SNAPSHOT: string[] = [];

/**
 * React hook for accessing and toggling favorite models with cross-component synchronization.
 */
export function useModelFavorites(category: ModelCategory = "llm") {
  const favorites = useSyncExternalStore(
    (onStoreChange) => {
      const handleCustom = (e: Event) => {
        const custom = e as CustomEvent<{ category?: ModelCategory }>;
        if (!custom.detail || custom.detail.category === category) {
          onStoreChange();
        }
      };

      const handleStorage = (e: StorageEvent) => {
        if (e.key === getFavoritesStorageKey(category)) {
          onStoreChange();
        }
      };

      window.addEventListener(MODEL_FAVORITES_EVENT, handleCustom);
      window.addEventListener("storage", handleStorage);

      return () => {
        window.removeEventListener(MODEL_FAVORITES_EVENT, handleCustom);
        window.removeEventListener("storage", handleStorage);
      };
    },
    () => getFavoritesSnapshot(category),
    () => SERVER_EMPTY_SNAPSHOT
  );

  const favoritesSet = useMemo(() => new Set(favorites), [favorites]);

  const isFavorite = (modelId: string) => favoritesSet.has(modelId);

  const toggleFavorite = (modelId: string) => {
    return toggleFavoriteModel(modelId, category);
  };

  const setFavorites = (models: string[]) => {
    saveFavoriteModels(models, category);
  };

  return {
    favorites,
    favoritesSet,
    isFavorite,
    toggleFavorite,
    setFavorites,
  };
}

// ---------------------------------------------------------------------------
// Persistance du modèle par défaut utilisateur & sélection rapide Google
// ---------------------------------------------------------------------------

export const DEFAULT_LLM_MODEL_STORAGE_NAME = "clair_default_llm_model";
export const DEFAULT_LLM_MODEL_EVENT = "clair-default-llm-model-changed";
export const PREFERRED_DEFAULT_GOOGLE_MODEL = "google/gemini-4-hydrogen";

export function readDefaultModelPreference(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(DEFAULT_LLM_MODEL_STORAGE_NAME);
    const cleaned = (raw || "").trim();
    return cleaned.length > 0 ? cleaned : null;
  } catch {
    return null;
  }
}

export function saveDefaultModelPreference(modelId: string | null): boolean {
  if (typeof window === "undefined") return false;
  try {
    const cleaned = (modelId || "").trim();
    if (cleaned) {
      window.localStorage.setItem(DEFAULT_LLM_MODEL_STORAGE_NAME, cleaned);
    } else {
      window.localStorage.removeItem(DEFAULT_LLM_MODEL_STORAGE_NAME);
    }
  } catch {
    return false;
  }
  try {
    window.dispatchEvent(
      new CustomEvent(DEFAULT_LLM_MODEL_EVENT, { detail: { modelId: modelId || null } }),
    );
  } catch {
    // Non-fatal
  }
  return true;
}

export function useDefaultModelPreference() {
  const savedDefaultModel = useSyncExternalStore(
    (onStoreChange) => {
      const handleEvent = () => onStoreChange();
      window.addEventListener(DEFAULT_LLM_MODEL_EVENT, handleEvent);
      window.addEventListener("storage", handleEvent);
      return () => {
        window.removeEventListener(DEFAULT_LLM_MODEL_EVENT, handleEvent);
        window.removeEventListener("storage", handleEvent);
      };
    },
    () => readDefaultModelPreference(),
    () => null,
  );

  return {
    savedDefaultModel,
    setDefaultModel: (modelId: string) => saveDefaultModelPreference(modelId),
    clearDefaultModel: () => saveDefaultModelPreference(null),
  };
}

/**
 * Détermine le modèle actif au démarrage ou lors d'un nouveau tchat :
 * 1. Préférence mémorisée par l'utilisateur (si présente dans le catalogue)
 * 2. `google/gemini-4-hydrogen` si présent et que le défaut serveur est vide ou un `flash-lite`
 * 3. Défaut renvoyé par le serveur (ou 1er modèle disponible)
 */
export function resolveStartupDefaultModel<T extends { id: string }>(
  models: T[],
  serverDefaultModel?: string | null,
  savedPreference?: string | null,
): string {
  const idSet = new Set(models.map((m) => m.id));
  const pref = (savedPreference ?? readDefaultModelPreference() ?? "").trim();
  if (pref && (idSet.size === 0 || idSet.has(pref))) {
    return pref;
  }
  const srv = (serverDefaultModel || "").trim();
  if (
    idSet.has(PREFERRED_DEFAULT_GOOGLE_MODEL) &&
    (!srv || /flash-lite/i.test(srv))
  ) {
    return PREFERRED_DEFAULT_GOOGLE_MODEL;
  }
  if (srv && (idSet.size === 0 || idSet.has(srv))) {
    return srv;
  }
  if (idSet.has(PREFERRED_DEFAULT_GOOGLE_MODEL)) {
    return PREFERRED_DEFAULT_GOOGLE_MODEL;
  }
  return models[0]?.id ?? srv;
}

export interface QuickGoogleModelItem {
  id: string;
  shortLabel: string;
  fullName: string;
  tier: "lite" | "fast" | "balanced" | "pro";
}

const GOOGLE_QUICK_SPECS: {
  match: RegExp;
  shortLabel: string;
  tier: QuickGoogleModelItem["tier"];
}[] = [
  { match: /^google\/gemini-3\.5-flash-lite$/i, shortLabel: "Flash Lite", tier: "lite" },
  { match: /^google\/gemini-3\.8-flash$/i, shortLabel: "Flash 3.8", tier: "fast" },
  { match: /^google\/gemini-4-hydrogen$/i, shortLabel: "Hydrogen", tier: "balanced" },
  { match: /^google\/gemini-4-argon$/i, shortLabel: "Argon", tier: "pro" },
  { match: /^google\/gemini-4-carbon$/i, shortLabel: "Carbon", tier: "pro" },
  { match: /^google\/gemini-4-neon$/i, shortLabel: "Neon", tier: "pro" },
];

export function selectQuickGoogleModels<T extends { id: string; name?: string }>(
  models: T[],
): QuickGoogleModelItem[] {
  const picked: QuickGoogleModelItem[] = [];
  const usedIds = new Set<string>();
  for (const spec of GOOGLE_QUICK_SPECS) {
    const found = models.find((m) => spec.match.test(m.id) && !usedIds.has(m.id));
    if (found) {
      usedIds.add(found.id);
      picked.push({
        id: found.id,
        shortLabel: spec.shortLabel,
        fullName: found.name || found.id,
        tier: spec.tier,
      });
    }
  }
  return picked;
}
