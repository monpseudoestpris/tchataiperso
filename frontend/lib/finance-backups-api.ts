/**
 * Client API typé pour le panneau Sauvegardes & Intégrité Finance (`/api/finance/backups/*`).
 * 100 % actif en Mode Hors-Ligne.
 */

import { api } from "./api-client";

export type FinanceBackupLatestInfo = {
  exists: boolean;
  exported_at?: string | null;
  reason?: string;
  sha256?: string | null;
  integrity_ok?: boolean;
  size_bytes?: number;
};

export type FinanceBackupHistoryItem = {
  id: string;
  exported_at?: string | null;
  reason?: string;
  sha256?: string | null;
  integrity_ok?: boolean;
  size_bytes: number;
  user_counts: {
    portfolios: number;
    holdings: number;
    watchlists: number;
  };
};

export type FinanceWarehouseHealth = {
  exists: boolean;
  ok: boolean | null;
  details?: string[];
  size_bytes: number;
  checked_at?: string | null;
};

export type FinanceBackupStatusResponse = {
  latest: FinanceBackupLatestInfo;
  counts: Record<string, number>;
  history: FinanceBackupHistoryItem[];
  warehouse_health: FinanceWarehouseHealth;
  warehouse_snapshots: Array<{
    filename: string;
    size_bytes: number;
    modified_at: string;
  }>;
};

export type FinanceBackupPreviewResponse = {
  format: string;
  exported_at?: string | null;
  integrity_ok: boolean;
  sections: Record<string, { incoming: number; current: number }>;
  has_browser_preferences: boolean;
  files_count: number;
  warnings: string[];
};

export type FinanceBackupRestoreResponse = {
  format: string;
  mode: "merge" | "replace";
  restored: Record<string, number>;
  browser_preferences?: Record<string, unknown> | null;
};

async function readErrorMessage(resp: Response, fallback: string): Promise<string> {
  try {
    const data = (await resp.json()) as { detail?: unknown };
    if (typeof data?.detail === "string" && data.detail.trim()) return data.detail;
  } catch {
    // Repli sur le message par défaut
  }
  return fallback;
}

export async function fetchFinanceBackupStatus(
  checkIntegrity = false,
): Promise<FinanceBackupStatusResponse> {
  const qs = checkIntegrity ? "?check_integrity=true" : "";
  return api<FinanceBackupStatusResponse>(`/api/finance/backups/status${qs}`);
}

export async function createFinanceBackupSnapshot(
  reason = "manual",
): Promise<{ saved: boolean; path: string }> {
  return api<{ saved: boolean; path: string }>("/api/finance/backups/snapshot", {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
}

export async function downloadFinanceBackupZip(options: {
  includeFiles: boolean;
  browserPreferences?: Record<string, string>;
}): Promise<{ blob: Blob; filename: string }> {
  const resp = await fetch("/api/finance/backups/export-zip", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      include_files: options.includeFiles,
      browser_preferences: options.browserPreferences ?? null,
    }),
  });
  if (!resp.ok) {
    throw new Error(await readErrorMessage(resp, "Impossible de générer l'archive de sauvegarde."));
  }
  const cd = resp.headers.get("content-disposition") || "";
  const match = /filename="([^"]+)"/i.exec(cd);
  const filename = match?.[1] || `clair-finance-backup-${new Date().toISOString().slice(0, 10)}.zip`;
  return { blob: await resp.blob(), filename };
}

export async function previewFinanceBackupRestore(file: File): Promise<FinanceBackupPreviewResponse> {
  const form = new FormData();
  form.append("file", file);
  const resp = await fetch("/api/finance/backups/preview-restore", {
    method: "POST",
    body: form,
  });
  if (!resp.ok) {
    throw new Error(await readErrorMessage(resp, "Archive de sauvegarde invalide ou corrompue."));
  }
  return (await resp.json()) as FinanceBackupPreviewResponse;
}

export async function restoreFinanceBackupArchive(
  file: File,
  mode: "merge" | "replace",
): Promise<FinanceBackupRestoreResponse> {
  const form = new FormData();
  form.append("file", file);
  form.append("mode", mode);
  const resp = await fetch("/api/finance/backups/restore", {
    method: "POST",
    body: form,
  });
  if (!resp.ok) {
    throw new Error(await readErrorMessage(resp, "Échec de la restauration de la sauvegarde."));
  }
  return (await resp.json()) as FinanceBackupRestoreResponse;
}

export async function restoreFinanceHistorySnapshot(
  snapshotId: string,
  mode: "merge" | "replace",
  dryRun = false,
): Promise<{
  snapshot_id: string;
  exported_at?: string | null;
  dry_run: boolean;
  counts?: Record<string, number>;
  restored?: Record<string, number>;
}> {
  return api(`/api/finance/backups/restore-history/${encodeURIComponent(snapshotId)}`, {
    method: "POST",
    body: JSON.stringify({ mode, dry_run: dryRun }),
  });
}

export async function createWarehouseOnlineSnapshot(): Promise<{
  filename: string;
  size_bytes: number;
  created_at: string;
  integrity_ok: boolean;
}> {
  return api("/api/finance/backups/warehouse-snapshot", {
    method: "POST",
  });
}
