export type IngestionJobStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export interface IngestionJobItemDto {
  job_id: string;
  job_kind: "ingest_source" | "ingest_source_batch" | string;
  status: IngestionJobStatus;
  progress_pct: number;
  progress_message: string;
  last_error: string | null;
  attempts: number;
  max_attempts: number;
  source_id: string | null;
  source_ids: string[];
  source_kind: string | null;
  label: string;
  file_count: number;
  is_append: boolean;
  course_id: string | null;
  course_title: string | null;
  theme_id: string | null;
  theme_title: string | null;
  subject_id: string | null;
  subject_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface IngestionJobsListDto {
  active_count: number;
  jobs: IngestionJobItemDto[];
}

export async function fetchIngestionJobs(
  limit = 30,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<IngestionJobsListDto> {
  const safeLimit = Math.max(1, Math.min(100, Math.round(limit)));
  const resp = await fetcher(`/api/flashback/ingestion/jobs?limit=${safeLimit}`, { signal });
  if (!resp.ok) {
    throw new Error(`Impossible de charger l'Inbox (HTTP ${resp.status}).`);
  }
  return (await resp.json()) as IngestionJobsListDto;
}

export async function cancelIngestionJob(
  jobId: string,
  fetcher: typeof fetch = fetch,
): Promise<{ job_id: string; status: IngestionJobStatus }> {
  const resp = await fetcher(`/api/flashback/ingestion/jobs/${encodeURIComponent(jobId)}/cancel`, {
    method: "POST",
  });
  if (!resp.ok) {
    const body = (await resp.json().catch(() => ({}))) as { detail?: string };
    throw new Error(body.detail || `Impossible d'arrêter la tâche (HTTP ${resp.status}).`);
  }
  return (await resp.json()) as { job_id: string; status: IngestionJobStatus };
}
