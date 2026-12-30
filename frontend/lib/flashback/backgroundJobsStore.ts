import { useSyncExternalStore } from "react";
import {
  fetchIngestionJobs,
  type IngestionJobItemDto,
} from "./processInboxApi";

export type BackgroundTaskStatus = "idle" | "running" | "success" | "error";

export interface BackgroundTaskState<T = unknown> {
  status: BackgroundTaskStatus;
  data: T | null;
  error: string | null;
  revision: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface BackgroundTaskSnapshotItem {
  taskKey: string;
  state: BackgroundTaskState<unknown>;
}

export interface ImportTeaserDto {
  headline: string;
  fun_hook: string;
  warmup_questions: string[];
  mode_badge: string;
}

export interface SourceStatusDto {
  source_id: string;
  ingestion_status: "queued" | "teaser_ready" | "processing" | "completed" | "failed";
  import_teaser: ImportTeaserDto | null;
  course_id: string | null;
  theme_id: string | null;
  theme_title: string | null;
  subject_id: string | null;
  subject_name: string | null;
  job: {
    job_id: string;
    progress_pct: number;
    progress_message: string;
    last_error: string | null;
  } | null;
}

export interface ImportPollingState {
  activeSourceId: string | null;
  liveStatus: SourceStatusDto | null;
  isPolling: boolean;
}

export interface ImportCompletedMeta {
  subjectId: string | null;
  themeId: string | null;
  subjectName: string | null;
  themeTitle: string | null;
}

export interface InboxSummary {
  activeCount: number;
  failedCount: number;
  totalRunning: number;
  jobsCount: number;
}

export interface RunTaskOptions<T> {
  onSuccess?: (result: T) => void;
  onError?: (message: string) => void;
  preservePreviousData?: boolean;
}

const IDLE_TASK_STATE: BackgroundTaskState<never> = Object.freeze({
  status: "idle",
  data: null,
  error: null,
  revision: 0,
  startedAt: null,
  finishedAt: null,
});

const IDLE_IMPORT_STATE: ImportPollingState = Object.freeze({
  activeSourceId: null,
  liveStatus: null,
  isPolling: false,
});

const EMPTY_JOBS_LIST: readonly IngestionJobItemDto[] = Object.freeze([]);
const EMPTY_TASKS_LIST: readonly BackgroundTaskSnapshotItem[] = Object.freeze([]);
const EMPTY_INBOX_SUMMARY: InboxSummary = Object.freeze({
  activeCount: 0,
  failedCount: 0,
  totalRunning: 0,
  jobsCount: 0,
});

type Listener = () => void;
type ImportCompletedListener = (job: IngestionJobItemDto) => void;

export class BackgroundJobsStore {
  private readonly tasks = new Map<string, BackgroundTaskState<unknown>>();
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private readonly taskControllers = new Map<string, AbortController>();
  private readonly importStates = new Map<string, ImportPollingState>();
  // Registre multi-imports concurrents indexé par sourceId (aucun import n'en écrase un autre)
  private readonly sourceTimers = new Map<string, ReturnType<typeof setInterval>>();
  private readonly sourceScopeBySourceId = new Map<string, string>();
  private readonly listeners = new Set<Listener>();
  private runningKeysSnapshot: ReadonlySet<string> = new Set();

  private ingestionJobsSnapshot: readonly IngestionJobItemDto[] = EMPTY_JOBS_LIST;
  private tasksSnapshot: readonly BackgroundTaskSnapshotItem[] = EMPTY_TASKS_LIST;
  private inboxSummarySnapshot: InboxSummary = EMPTY_INBOX_SUMMARY;
  private inboxPollTimer: ReturnType<typeof setInterval> | null = null;
  private inboxSyncInFlight = false;
  private inboxSyncPending = false;
  private inboxFetcher: typeof fetch = fetch;
  private readonly knownJobStatuses = new Map<string, string>();
  private readonly completionListeners = new Set<ImportCompletedListener>();

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  subscribeImportCompleted(listener: ImportCompletedListener): () => void {
    this.completionListeners.add(listener);
    return () => {
      this.completionListeners.delete(listener);
    };
  }

  private emit(): void {
    const nextRunning = new Set<string>();
    const nextTasks: BackgroundTaskSnapshotItem[] = [];
    for (const [taskName, state] of this.tasks.entries()) {
      nextTasks.push({ taskKey: taskName, state });
      if (state.status === "running") {
        nextRunning.add(taskName);
      }
    }
    for (const [scopeKey, imp] of this.importStates.entries()) {
      if (imp.isPolling) {
        nextRunning.add(`import:${scopeKey}`);
      }
    }
    this.tasksSnapshot = nextTasks;
    this.runningKeysSnapshot = nextRunning;

    let activeJobs = 0;
    let failedJobs = 0;
    for (const j of this.ingestionJobsSnapshot) {
      if (j.status === "queued" || j.status === "running") {
        activeJobs += 1;
      } else if (j.status === "failed") {
        failedJobs += 1;
      }
    }
    let activeLocal = 0;
    for (const t of this.tasks.values()) {
      if (t.status === "running") {
        activeLocal += 1;
      }
    }
    const pollingCount = this.sourceTimers.size;
    const effectiveActiveImports = Math.max(activeJobs, pollingCount);
    this.inboxSummarySnapshot = {
      activeCount: effectiveActiveImports,
      failedCount: failedJobs,
      totalRunning: effectiveActiveImports + activeLocal,
      jobsCount: this.ingestionJobsSnapshot.length,
    };

    for (const listener of this.listeners) {
      listener();
    }
  }

  getTask<T = unknown>(taskName: string): BackgroundTaskState<T> {
    const found = this.tasks.get(taskName);
    if (!found) {
      return IDLE_TASK_STATE as BackgroundTaskState<T>;
    }
    return found as BackgroundTaskState<T>;
  }

  getAllTasks(): readonly BackgroundTaskSnapshotItem[] {
    return this.tasksSnapshot;
  }

  getRunningKeys(): ReadonlySet<string> {
    return this.runningKeysSnapshot;
  }

  getIngestionJobs(): readonly IngestionJobItemDto[] {
    return this.ingestionJobsSnapshot;
  }

  getInboxSummary(): InboxSummary {
    return this.inboxSummarySnapshot;
  }

  setTaskData<T>(taskName: string, data: T | null): void {
    const prev = this.tasks.get(taskName);
    this.tasks.set(taskName, {
      status: prev?.status ?? "idle",
      data,
      error: prev?.error ?? null,
      revision: (prev?.revision ?? 0) + 1,
      startedAt: prev?.startedAt ?? null,
      finishedAt: prev?.finishedAt ?? null,
    });
    this.emit();
  }

  clearTaskError(taskName: string): void {
    const prev = this.tasks.get(taskName);
    if (!prev || prev.error === null) {
      return;
    }
    this.tasks.set(taskName, {
      ...prev,
      error: null,
      status: prev.status === "error" ? "idle" : prev.status,
    });
    this.emit();
  }

  cancelTask(taskName: string): void {
    const ctrl = this.taskControllers.get(taskName);
    if (ctrl) {
      ctrl.abort();
      this.taskControllers.delete(taskName);
    }
    this.inFlight.delete(taskName);
    const prev = this.tasks.get(taskName);
    if (!prev) {
      return;
    }
    this.tasks.set(taskName, {
      status: "idle",
      data: prev.data,
      error: null,
      revision: prev.revision + 1,
      startedAt: prev.startedAt,
      finishedAt: Date.now(),
    });
    this.emit();
  }

  cancelAllLocalTasks(): void {
    const entries = Array.from(this.tasks.entries());
    let changed = false;
    for (const [taskName, state] of entries) {
      if (state.status === "running" || state.status === "error") {
        const ctrl = this.taskControllers.get(taskName);
        if (ctrl) {
          ctrl.abort();
          this.taskControllers.delete(taskName);
        }
        this.inFlight.delete(taskName);
        this.tasks.set(taskName, {
          status: "idle",
          data: state.data,
          error: null,
          revision: state.revision + 1,
          startedAt: state.startedAt,
          finishedAt: Date.now(),
        });
        changed = true;
      }
    }
    if (changed) {
      this.emit();
    }
  }

  stopPollingForSourceIds(sourceIds: readonly string[]): void {
    let changed = false;
    for (const sourceId of sourceIds) {
      const timer = this.sourceTimers.get(sourceId);
      if (timer) {
        clearInterval(timer);
        this.sourceTimers.delete(sourceId);
        changed = true;
      }
      const scopeName = this.sourceScopeBySourceId.get(sourceId);
      if (scopeName) {
        this.sourceScopeBySourceId.delete(sourceId);
        const cur = this.importStates.get(scopeName);
        if (cur?.activeSourceId === sourceId) {
          this.importStates.delete(scopeName);
          changed = true;
        }
      }
    }
    if (changed) {
      this.emit();
    }
  }

  runTask<T>(
    taskName: string,
    runner: (signal: AbortSignal) => Promise<T>,
    options?: RunTaskOptions<T>,
  ): Promise<T | null> {
    const existing = this.inFlight.get(taskName);
    if (existing) {
      return existing as Promise<T | null>;
    }

    const controller = new AbortController();
    this.taskControllers.set(taskName, controller);

    const prev = this.tasks.get(taskName);
    const keepData = options?.preservePreviousData !== false;
    this.tasks.set(taskName, {
      status: "running",
      data: keepData ? (prev?.data ?? null) : null,
      error: null,
      revision: prev?.revision ?? 0,
      startedAt: Date.now(),
      finishedAt: prev?.finishedAt ?? null,
    });
    this.emit();

    const runPromise = runner(controller.signal)
      .then((result) => {
        if (controller.signal.aborted || this.taskControllers.get(taskName) !== controller) {
          return null;
        }
        const latest = this.tasks.get(taskName);
        this.tasks.set(taskName, {
          status: "success",
          data: result,
          error: null,
          revision: (latest?.revision ?? 0) + 1,
          startedAt: latest?.startedAt ?? null,
          finishedAt: Date.now(),
        });
        this.inFlight.delete(taskName);
        this.taskControllers.delete(taskName);
        this.emit();
        options?.onSuccess?.(result);
        return result;
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || this.taskControllers.get(taskName) !== controller) {
          return null;
        }
        const message = err instanceof Error ? err.message : "Erreur lors de l'opération asynchrone.";
        const latest = this.tasks.get(taskName);
        this.tasks.set(taskName, {
          status: "error",
          data: latest?.data ?? null,
          error: message,
          revision: (latest?.revision ?? 0) + 1,
          startedAt: latest?.startedAt ?? null,
          finishedAt: Date.now(),
        });
        this.inFlight.delete(taskName);
        this.taskControllers.delete(taskName);
        this.emit();
        options?.onError?.(message);
        return null;
      });

    this.inFlight.set(taskName, runPromise);
    return runPromise;
  }

  getImportState(scopeKey: string): ImportPollingState {
    return this.importStates.get(scopeKey) ?? IDLE_IMPORT_STATE;
  }

  startImportPolling(
    scopeKey: string,
    sourceId: string,
    onCompleted?: (courseId: string, meta: ImportCompletedMeta) => void,
    fetcher: typeof fetch = fetch,
    intervalMs = 1_000,
  ): void {
    // Nettoie un éventuel ancien timer sur CE même sourceId uniquement (laisse tourner les autres imports)
    const oldTimer = this.sourceTimers.get(sourceId);
    if (oldTimer) {
      clearInterval(oldTimer);
      this.sourceTimers.delete(sourceId);
    }

    this.sourceScopeBySourceId.set(sourceId, scopeKey);
    this.importStates.set(scopeKey, {
      activeSourceId: sourceId,
      liveStatus: null,
      isPolling: true,
    });
    this.emit();

    let pollingInFlight = false;
    const pollOnce = () => {
      if (pollingInFlight) {
        return;
      }
      pollingInFlight = true;
      void fetcher(`/api/flashback/ingestion/sources/${sourceId}/status`)
        .then((r) => (r.ok ? (r.json() as Promise<SourceStatusDto>) : null))
        .then((st) => {
          if (!st) {
            return;
          }
          const isCurrentInScope = this.importStates.get(scopeKey)?.activeSourceId === sourceId;
          if (st.ingestion_status === "completed" && st.course_id) {
            const t = this.sourceTimers.get(sourceId);
            if (t) {
              clearInterval(t);
              this.sourceTimers.delete(sourceId);
            }
            if (isCurrentInScope) {
              this.importStates.set(scopeKey, {
                activeSourceId: null,
                liveStatus: st,
                isPolling: false,
              });
            }
            this.emit();
            onCompleted?.(st.course_id, {
              subjectId: st.subject_id,
              themeId: st.theme_id,
              subjectName: st.subject_name,
              themeTitle: st.theme_title,
            });
            if (fetcher === fetch) {
              void this.syncIngestionJobs(30, fetcher);
            }
          } else if (st.ingestion_status === "failed") {
            const t = this.sourceTimers.get(sourceId);
            if (t) {
              clearInterval(t);
              this.sourceTimers.delete(sourceId);
            }
            if (isCurrentInScope) {
              this.importStates.set(scopeKey, {
                activeSourceId: null,
                liveStatus: st,
                isPolling: false,
              });
            }
            this.emit();
            if (fetcher === fetch) {
              void this.syncIngestionJobs(30, fetcher);
            }
          } else if (isCurrentInScope) {
            this.importStates.set(scopeKey, {
              activeSourceId: sourceId,
              liveStatus: st,
              isPolling: true,
            });
            this.emit();
          }
        })
        .catch(() => undefined)
        .finally(() => {
          pollingInFlight = false;
        });
    };

    pollOnce();
    const timer = setInterval(pollOnce, intervalMs);
    this.sourceTimers.set(sourceId, timer);

    if (fetcher === fetch) {
      this.inboxFetcher = fetcher;
      void this.syncIngestionJobs(30, fetcher);
      this.ensureInboxPolling(fetcher);
    }
  }

  stopImportPolling(scopeKey: string, clearStatus = true): void {
    const trackedSourceId = this.importStates.get(scopeKey)?.activeSourceId;
    if (trackedSourceId) {
      const existingTimer = this.sourceTimers.get(trackedSourceId);
      if (existingTimer) {
        clearInterval(existingTimer);
        this.sourceTimers.delete(trackedSourceId);
      }
      this.sourceScopeBySourceId.delete(trackedSourceId);
    }
    if (clearStatus) {
      this.importStates.delete(scopeKey);
      this.emit();
    }
  }

  async syncIngestionJobs(limit = 30, fetcher: typeof fetch = this.inboxFetcher): Promise<void> {
    if (this.inboxSyncInFlight) {
      this.inboxSyncPending = true;
      return;
    }
    this.inboxSyncInFlight = true;
    this.inboxSyncPending = false;
    try {
      const data = await fetchIngestionJobs(limit, undefined, fetcher);
      const newlyCompleted: IngestionJobItemDto[] = [];
      for (const job of data.jobs) {
        const prevStatus = this.knownJobStatuses.get(job.job_id);
        if (
          (prevStatus === "queued" || prevStatus === "running") &&
          job.status === "completed" &&
          job.course_id
        ) {
          newlyCompleted.push(job);
        }
        this.knownJobStatuses.set(job.job_id, job.status);
      }
      this.ingestionJobsSnapshot = data.jobs;
      this.emit();

      for (const completedJob of newlyCompleted) {
        for (const cb of this.completionListeners) {
          cb(completedJob);
        }
      }

      if (data.active_count > 0) {
        this.ensureInboxPolling(fetcher);
      } else if (this.inboxPollTimer && this.sourceTimers.size === 0) {
        clearInterval(this.inboxPollTimer);
        this.inboxPollTimer = null;
      }
    } catch {
      // Silencieux en cas de micro-coupure réseau
    } finally {
      this.inboxSyncInFlight = false;
      if (this.inboxSyncPending) {
        this.inboxSyncPending = false;
        void this.syncIngestionJobs(limit, fetcher);
      }
    }
  }

  ensureInboxPolling(fetcher: typeof fetch = this.inboxFetcher, intervalMs = 1_500): void {
    this.inboxFetcher = fetcher;
    if (this.inboxPollTimer) {
      return;
    }
    this.inboxPollTimer = setInterval(() => {
      void this.syncIngestionJobs(30, this.inboxFetcher);
    }, intervalMs);
  }

  stopInboxPolling(): void {
    if (this.inboxPollTimer) {
      clearInterval(this.inboxPollTimer);
      this.inboxPollTimer = null;
    }
  }

  resetAll(): void {
    for (const ctrl of this.taskControllers.values()) {
      ctrl.abort();
    }
    this.taskControllers.clear();
    for (const timer of this.sourceTimers.values()) {
      clearInterval(timer);
    }
    this.sourceTimers.clear();
    this.sourceScopeBySourceId.clear();
    this.stopInboxPolling();
    this.importStates.clear();
    this.tasks.clear();
    this.inFlight.clear();
    this.ingestionJobsSnapshot = EMPTY_JOBS_LIST;
    this.knownJobStatuses.clear();
    this.emit();
  }

  resetForUserSwitch(): void {
    this.resetAll();
  }
}

export const backgroundJobsStore = new BackgroundJobsStore();

export function useBackgroundTask<T = unknown>(taskName: string): BackgroundTaskState<T> {
  return useSyncExternalStore(
    backgroundJobsStore.subscribe,
    () => backgroundJobsStore.getTask<T>(taskName),
    () => IDLE_TASK_STATE as BackgroundTaskState<T>,
  );
}

export function useRunningBackgroundKeys(): ReadonlySet<string> {
  return useSyncExternalStore(
    backgroundJobsStore.subscribe,
    () => backgroundJobsStore.getRunningKeys(),
    () => EMPTY_STRING_SET,
  );
}

export function useImportPollingState(scopeKey: string): ImportPollingState {
  return useSyncExternalStore(
    backgroundJobsStore.subscribe,
    () => backgroundJobsStore.getImportState(scopeKey),
    () => IDLE_IMPORT_STATE,
  );
}

export function useIngestionJobs(): readonly IngestionJobItemDto[] {
  return useSyncExternalStore(
    backgroundJobsStore.subscribe,
    () => backgroundJobsStore.getIngestionJobs(),
    () => EMPTY_JOBS_LIST,
  );
}

export function useInboxSummary(): InboxSummary {
  return useSyncExternalStore(
    backgroundJobsStore.subscribe,
    () => backgroundJobsStore.getInboxSummary(),
    () => EMPTY_INBOX_SUMMARY,
  );
}

export function useAllBackgroundTasks(): readonly BackgroundTaskSnapshotItem[] {
  return useSyncExternalStore(
    backgroundJobsStore.subscribe,
    () => backgroundJobsStore.getAllTasks(),
    () => EMPTY_TASKS_LIST,
  );
}

const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

export const taskKeys = {
  flashcards: (themeId: string) => `workshops:flashcards:${themeId}`,
  quiz: (themeId: string) => `workshops:quiz:${themeId}`,
  blankPage: (themeId: string) => `workshops:blank_page:${themeId}`,
  saboteur: (themeId: string) => `workshops:saboteur:${themeId}`,
  drill: (themeId: string) => `workshops:drill:${themeId}`,
  commentaryTopics: (themeId: string) => `workshops:commentary_topics:${themeId}`,
  commentarySession: (themeId: string) => `workshops:commentary_session:${themeId}`,
  mindmap: (themeId: string) => `mindmap:${themeId}`,
  podcast: (themeId: string) => `studio:podcast:${themeId}`,
  slides: (themeId: string) => `studio:slides:${themeId}`,
  rehearsal: (themeId: string) => `studio:rehearsal:${themeId}`,
  memo: (themeId: string) => `courses:memo:${themeId}`,
  customCourse: (themeId: string) => `courses:custom_course:${themeId}`,
  oscoursGenerate: (themeId: string) => `oscours:generate:${themeId}`,
  oscoursDiagnostic: (themeId: string) => `oscours:diagnostic:${themeId}`,
  oscoursIllustration: (sessionId: string, stepIndex: number, themeId: string) =>
    `oscours:illustration:${sessionId}:${stepIndex}:${themeId}`,
  oscoursSimpler: (sessionId: string, stepIndex: number, themeId: string) =>
    `oscours:simpler:${sessionId}:${stepIndex}:${themeId}`,
  oscoursAsk: (sessionId: string, stepIndex: number, themeId: string) =>
    `oscours:ask:${sessionId}:${stepIndex}:${themeId}`,
  importScope: (themeId: string | null) => themeId ?? "__auto__",
};
