"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { ModelCategory } from "./model-favorites";

export const CATALOG_LLM_STORAGE_KEY = "clair_model_catalog_state_llm_v1";
export const CATALOG_IMAGE_STORAGE_KEY = "clair_model_catalog_state_image_v1";
export const MODEL_CATALOG_CHANGED_EVENT = "clair-model-catalog-changed";

export const NEW_BADGE_RETENTION_MS = 24 * 60 * 60 * 1000; // 24 hours
export const RECENT_RELEASE_WINDOW_SEC = 14 * 24 * 60 * 60; // 14 days

export type CatalogTrackableModel = {
  id: string;
  name?: string;
  created?: number | null;
};

export type ModelCatalogSnapshot = {
  knownIds: string[];
  newIds: string[];
  detectedAt: number | null;
  lastRefreshedAt: number | null;
};

export type RefreshReconcileOutcome = {
  status: "found_new" | "found_session_new" | "up_to_date";
  addedNowIds: string[];
  addedNowNames: string[];
  activeNewIds: string[];
  activeNewNames: string[];
  recentIds: string[];
  totalCount: number;
  completedAt: number;
};

const EMPTY_SNAPSHOT: ModelCatalogSnapshot = {
  knownIds: [],
  newIds: [],
  detectedAt: null,
  lastRefreshedAt: null,
};

const pendingPreRefreshByCat: Record<ModelCategory, string[] | null> = {
  llm: null,
  image: null,
};

const lastRefreshOutcomeByCat: Record<ModelCategory, RefreshReconcileOutcome | null> = {
  llm: null,
  image: null,
};

export function getCatalogStorageKey(category: ModelCategory = "llm"): string {
  return category === "image" ? CATALOG_IMAGE_STORAGE_KEY : CATALOG_LLM_STORAGE_KEY;
}

function sanitizeIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        out.push(trimmed);
      }
    }
  }
  return out;
}

export function readModelCatalogSnapshot(
  category: ModelCategory = "llm",
): ModelCatalogSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(getCatalogStorageKey(category));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const knownIds = sanitizeIdList(parsed.knownIds);
    const newIds = sanitizeIdList(parsed.newIds);
    const detectedAt =
      typeof parsed.detectedAt === "number" && Number.isFinite(parsed.detectedAt)
        ? parsed.detectedAt
        : null;
    const lastRefreshedAt =
      typeof parsed.lastRefreshedAt === "number" && Number.isFinite(parsed.lastRefreshedAt)
        ? parsed.lastRefreshedAt
        : null;
    return { knownIds, newIds, detectedAt, lastRefreshedAt };
  } catch {
    return null;
  }
}

export function writeModelCatalogSnapshot(
  snapshot: ModelCatalogSnapshot,
  category: ModelCategory = "llm",
): boolean {
  if (typeof window === "undefined") return false;
  const normalized: ModelCatalogSnapshot = {
    knownIds: sanitizeIdList(snapshot.knownIds),
    newIds: sanitizeIdList(snapshot.newIds),
    detectedAt: snapshot.detectedAt,
    lastRefreshedAt: snapshot.lastRefreshedAt,
  };
  try {
    window.localStorage.setItem(
      getCatalogStorageKey(category),
      JSON.stringify(normalized),
    );
  } catch {
    return false;
  }
  try {
    window.dispatchEvent(
      new CustomEvent(MODEL_CATALOG_CHANGED_EVENT, {
        detail: { category, snapshot: normalized },
      }),
    );
  } catch {
    // Non-fatal in restricted environments
  }
  return true;
}

function getUnexpiredNewIds(
  snapshot: ModelCatalogSnapshot | null,
  availableIds: Set<string>,
  nowMs: number,
): string[] {
  if (!snapshot || snapshot.newIds.length === 0) return [];
  if (
    snapshot.detectedAt !== null &&
    nowMs - snapshot.detectedAt > NEW_BADGE_RETENTION_MS
  ) {
    return [];
  }
  return snapshot.newIds.filter((id) => availableIds.has(id));
}

/**
 * Synchronizes the local catalog snapshot when models load passively:
 * - On very first visit, records the baseline without marking all models as "new".
 * - On subsequent visits, records any unseen IDs as newly discovered.
 */
export function syncModelCatalogOnLoad(
  models: readonly CatalogTrackableModel[],
  category: ModelCategory = "llm",
  nowMs: number = Date.now(),
): ModelCatalogSnapshot {
  const incomingIds = sanitizeIdList(models.map((m) => m.id));
  if (incomingIds.length === 0) {
    return readModelCatalogSnapshot(category) ?? EMPTY_SNAPSHOT;
  }

  const existing = readModelCatalogSnapshot(category);
  if (!existing || existing.knownIds.length === 0) {
    const initial: ModelCatalogSnapshot = {
      knownIds: incomingIds,
      newIds: [],
      detectedAt: null,
      lastRefreshedAt: null,
    };
    writeModelCatalogSnapshot(initial, category);
    return initial;
  }

  const knownSet = new Set(existing.knownIds);
  const incomingSet = new Set(incomingIds);
  const unseen = incomingIds.filter((id) => !knownSet.has(id));
  const retainedNew = getUnexpiredNewIds(existing, incomingSet, nowMs);

  if (unseen.length === 0 && retainedNew.length === existing.newIds.length) {
    return existing;
  }

  const mergedNew = sanitizeIdList([...unseen, ...retainedNew]);
  const updated: ModelCatalogSnapshot = {
    knownIds: sanitizeIdList([...existing.knownIds, ...unseen]),
    newIds: mergedNew,
    detectedAt: unseen.length > 0 ? nowMs : mergedNew.length > 0 ? existing.detectedAt : null,
    lastRefreshedAt: existing.lastRefreshedAt,
  };
  writeModelCatalogSnapshot(updated, category);
  return updated;
}

/**
 * Computes recent model IDs based on OpenRouter's `created` Unix timestamp (in seconds).
 * Uses the newest timestamp in the catalog (or `nowMs`) as anchor to stay resilient to clock skew.
 */
export function getRecentModelIds(
  models: readonly CatalogTrackableModel[],
  nowMs: number = Date.now(),
  windowSec: number = RECENT_RELEASE_WINDOW_SEC,
): string[] {
  const withCreated = models.filter(
    (m): m is CatalogTrackableModel & { created: number } =>
      typeof m.created === "number" && Number.isFinite(m.created) && m.created > 0,
  );
  if (withCreated.length === 0) return [];

  const nowSec = Math.floor(nowMs / 1000);
  const maxCatalogSec = withCreated.reduce(
    (acc, item) => (item.created > acc ? item.created : acc),
    0,
  );
  const anchorSec = Math.min(nowSec, maxCatalogSec);
  const cutoffSec = anchorSec - windowSec;

  return withCreated
    .filter((m) => m.created >= cutoffSec)
    .sort((a, b) => b.created - a.created)
    .map((m) => m.id);
}

/**
 * Reconciles the catalog right after an explicit user click on "Actualiser".
 */
export function reconcileCatalogAfterRefresh(
  preRefreshIds: Iterable<string>,
  freshModels: readonly CatalogTrackableModel[],
  category: ModelCategory = "llm",
  nowMs: number = Date.now(),
): RefreshReconcileOutcome {
  const preSet = new Set(preRefreshIds);
  const freshIds = sanitizeIdList(freshModels.map((m) => m.id));
  const freshSet = new Set(freshIds);
  const nameById = new Map<string, string>();
  for (const m of freshModels) {
    nameById.set(m.id, m.name?.trim() || m.id);
  }

  const existing = readModelCatalogSnapshot(category);
  const knownBefore = existing && existing.knownIds.length > 0 ? new Set(existing.knownIds) : preSet;

  const addedNowIds = freshIds.filter((id) => !preSet.has(id) || !knownBefore.has(id));
  const retainedSessionNew = getUnexpiredNewIds(existing, freshSet, nowMs);
  const activeNewIds = sanitizeIdList([...addedNowIds, ...retainedSessionNew]);
  const recentIds = getRecentModelIds(freshModels, nowMs);

  if (freshIds.length > 0) {
    const baseKnown = existing ? existing.knownIds : Array.from(preSet);
    const nextSnapshot: ModelCatalogSnapshot = {
      knownIds: sanitizeIdList([...baseKnown, ...freshIds]),
      newIds: activeNewIds,
      detectedAt:
        addedNowIds.length > 0
          ? nowMs
          : activeNewIds.length > 0
            ? existing?.detectedAt ?? nowMs
            : null,
      lastRefreshedAt: nowMs,
    };
    writeModelCatalogSnapshot(nextSnapshot, category);
  }

  const addedNowNames = addedNowIds.map((id) => nameById.get(id) ?? id);
  const activeNewNames = activeNewIds.map((id) => nameById.get(id) ?? id);

  const outcome: RefreshReconcileOutcome =
    addedNowIds.length > 0
      ? {
          status: "found_new",
          addedNowIds,
          addedNowNames,
          activeNewIds,
          activeNewNames,
          recentIds,
          totalCount: freshIds.length,
          completedAt: nowMs,
        }
      : activeNewIds.length > 0
        ? {
            status: "found_session_new",
            addedNowIds: [],
            addedNowNames: [],
            activeNewIds,
            activeNewNames,
            recentIds,
            totalCount: freshIds.length,
            completedAt: nowMs,
          }
        : {
            status: "up_to_date",
            addedNowIds: [],
            addedNowNames: [],
            activeNewIds: [],
            activeNewNames: [],
            recentIds,
            totalCount: freshIds.length,
            completedAt: nowMs,
          };

  lastRefreshOutcomeByCat[category] = outcome;
  return outcome;
}

export function beginCatalogRefresh(
  currentModels: readonly CatalogTrackableModel[],
  category: ModelCategory = "llm",
): void {
  pendingPreRefreshByCat[category] = sanitizeIdList(currentModels.map((m) => m.id));
}

export function completeCatalogRefresh(
  freshModels: readonly CatalogTrackableModel[],
  category: ModelCategory = "llm",
  nowMs: number = Date.now(),
): RefreshReconcileOutcome {
  const preIds = pendingPreRefreshByCat[category] ?? freshModels.map((m) => m.id);
  pendingPreRefreshByCat[category] = null;
  return reconcileCatalogAfterRefresh(preIds, freshModels, category, nowMs);
}

export function hasPendingCatalogRefresh(category: ModelCategory = "llm"): boolean {
  return pendingPreRefreshByCat[category] !== null;
}

export function getLastRefreshOutcome(
  category: ModelCategory = "llm",
): RefreshReconcileOutcome | null {
  return lastRefreshOutcomeByCat[category];
}

/**
 * Formats an OpenRouter `created` timestamp (seconds) into a compact French label.
 */
export function formatModelReleaseDate(
  createdSec?: number | null,
  nowMs: number = Date.now(),
): string | null {
  if (typeof createdSec !== "number" || !Number.isFinite(createdSec) || createdSec <= 0) {
    return null;
  }
  const nowSec = Math.floor(nowMs / 1000);
  const diffSec = Math.max(0, nowSec - createdSec);
  const diffDays = Math.floor(diffSec / 86_400);

  if (diffDays === 0) return "Aujourd'hui";
  if (diffDays === 1) return "Hier";
  if (diffDays < 14) return `il y a ${diffDays} j`;

  try {
    const date = new Date(createdSec * 1000);
    const sameYear = date.getFullYear() === new Date(nowMs).getFullYear();
    return date.toLocaleDateString("fr-FR", {
      day: "numeric",
      month: "short",
      ...(sameYear ? {} : { year: "2-digit" }),
    });
  } catch {
    return null;
  }
}

const cachedRawByCat: Record<ModelCategory, string | null> = { llm: null, image: null };
const cachedSnapByCat: Record<ModelCategory, ModelCatalogSnapshot> = {
  llm: EMPTY_SNAPSHOT,
  image: EMPTY_SNAPSHOT,
};

function getCatalogSnapshotStore(category: ModelCategory): ModelCatalogSnapshot {
  if (typeof window === "undefined") return EMPTY_SNAPSHOT;
  try {
    const raw = window.localStorage.getItem(getCatalogStorageKey(category));
    if (raw === cachedRawByCat[category]) {
      return cachedSnapByCat[category];
    }
    cachedRawByCat[category] = raw;
    cachedSnapByCat[category] = readModelCatalogSnapshot(category) ?? EMPTY_SNAPSHOT;
    return cachedSnapByCat[category];
  } catch {
    return EMPTY_SNAPSHOT;
  }
}

export function useModelCatalogTracker(
  category: ModelCategory,
  models: readonly CatalogTrackableModel[],
) {
  const [mountedAtMs] = useState(() => Date.now());
  const snapshot = useSyncExternalStore(
    (onStoreChange) => {
      const handleCustom = (e: Event) => {
        const custom = e as CustomEvent<{ category?: ModelCategory }>;
        if (!custom.detail || custom.detail.category === category) {
          onStoreChange();
        }
      };
      const handleStorage = (e: StorageEvent) => {
        if (e.key === getCatalogStorageKey(category)) {
          onStoreChange();
        }
      };
      window.addEventListener(MODEL_CATALOG_CHANGED_EVENT, handleCustom);
      window.addEventListener("storage", handleStorage);
      return () => {
        window.removeEventListener(MODEL_CATALOG_CHANGED_EVENT, handleCustom);
        window.removeEventListener("storage", handleStorage);
      };
    },
    () => getCatalogSnapshotStore(category),
    () => EMPTY_SNAPSHOT,
  );

  useEffect(() => {
    if (models.length === 0) return;
    if (hasPendingCatalogRefresh(category)) {
      completeCatalogRefresh(models, category);
    } else {
      syncModelCatalogOnLoad(models, category);
    }
  }, [models, category]);

  const effectiveNowMs = Math.max(
    mountedAtMs,
    snapshot.lastRefreshedAt ?? 0,
    snapshot.detectedAt ?? 0,
  );

  const newModelIdsSet = useMemo(() => {
    const availableIds = new Set(models.map((m) => m.id));
    return new Set(getUnexpiredNewIds(snapshot, availableIds, effectiveNowMs));
  }, [snapshot, models, effectiveNowMs]);

  const recentModelIdsSet = useMemo(
    () => new Set(getRecentModelIds(models, effectiveNowMs)),
    [models, effectiveNowMs],
  );

  return {
    snapshot,
    referenceNowMs: effectiveNowMs,
    newModelIdsSet,
    recentModelIdsSet,
    isNewModel: (id: string) => newModelIdsSet.has(id),
    isRecentModel: (id: string) => recentModelIdsSet.has(id),
  };
}
