/**
 * Moteur Local-First « Zéro Perte » (ADR 0001) :
 * - Lecture locale instantanée (0 ms) via IndexedDB (avec repli mémoire sûr si SSR, bac à sable CSP ou tests).
 * - File d'écriture Outbox persistante (client_op_id UUID idempotent) synchronisée vers POST /api/sync/batch (même origine).
 * - Reprise automatique au retour réseau ('online') sans aucune duplication grâce au journal serveur SyncOperation.
 */

import type { CourseAiDigestDto, CourseDocumentRecord } from "./courseDocuments";

export type SubjectColorToken = "cobalt" | "coral" | "emerald" | "amber" | "iris" | "rose";
export type CourseMode = "standard" | "language";
export type SyncEntityType = "subject" | "theme" | "course";
export type SyncOperationKind = "upsert" | "soft_delete" | "restore";

export interface SubjectRecord {
  id: string;
  name: string;
  color_token: SubjectColorToken;
  icon_name: string;
  is_locked_by_user: boolean;
  deleted_at?: string | null;
}

export interface ThemeRecord {
  id: string;
  subject_id: string;
  parent_theme_id: string | null;
  title: string;
  course_mode: CourseMode;
  native_language: string;
  target_language: string | null;
  is_locked_by_user: boolean;
  deleted_at?: string | null;
}

export interface CourseRecord {
  id: string;
  theme_id: string;
  theme_ids?: string[];
  source_id: string | null;
  source_mime_type?: string | null;
  source_filename?: string | null;
  document_count?: number;
  documents?: CourseDocumentRecord[];
  ai_digest?: CourseAiDigestDto;
  title: string;
  course_mode: CourseMode;
  native_language: string;
  target_language: string | null;
  ocr_markdown: string;
  styled_html: string;
  token_estimate: number;
  version: number;
  deleted_at: string | null;
  created_at?: string;
  updated_at: string;
}

/** Retourne la liste ordonnée et sans doublon des thèmes liés à un cours (thème principal en tête). */
export function getCourseThemeIds(
  course: Pick<CourseRecord, "theme_id" | "theme_ids">,
): string[] {
  const ordered: string[] = [course.theme_id];
  if (Array.isArray(course.theme_ids)) {
    for (const tid of course.theme_ids) {
      if (tid && !ordered.includes(tid)) {
        ordered.push(tid);
      }
    }
  }
  return ordered;
}

export interface OutboxEntry {
  client_op_id: string;
  entity_type: SyncEntityType;
  operation_kind: SyncOperationKind;
  entity_id: string;
  payload: Record<string, unknown>;
  created_at: string;
  attempts: number;
}

export type SyncStatus =
  | { kind: "saved"; pendingCount: 0; lastSyncedAt: string | null }
  | { kind: "saving"; pendingCount: number }
  | { kind: "offline_queued"; pendingCount: number }
  | { kind: "sync_error"; pendingCount: number; message: string };

export interface WorkspaceSnapshot {
  subjects: SubjectRecord[];
  themes: ThemeRecord[];
  courses: CourseRecord[];
  trashedCourses: CourseRecord[];
  syncStatus: SyncStatus;
}

export interface KeyValueStorageAdapter {
  readAll<T>(storeName: StoreName): Promise<T[]>;
  put<T>(storeName: StoreName, recordId: string, value: T): Promise<void>;
  delete(storeName: StoreName, recordId: string): Promise<void>;
  clearAll(): Promise<void>;
  close?(): Promise<void>;
}

type StoreName = "subjects" | "themes" | "courses" | "outbox";
const ALL_STORES: readonly StoreName[] = ["subjects", "themes", "courses", "outbox"];
const IDB_PREFIX = "clair_fb_ws_v2";
const IDB_VERSION = 1;

export function sanitizeFlashbackUserScope(userId?: string | null): string {
  const cleaned = (userId ?? "").trim().replace(/[^a-zA-Z0-9_-]/g, "_");
  return cleaned || "anonymous";
}

export function buildWorkspaceIdbName(userId?: string | null): string {
  return `${IDB_PREFIX}_${sanitizeFlashbackUserScope(userId)}`;
}

export class MemoryStorageAdapter implements KeyValueStorageAdapter {
  private readonly buckets: Record<StoreName, Map<string, unknown>> = {
    subjects: new Map(),
    themes: new Map(),
    courses: new Map(),
    outbox: new Map(),
  };

  async readAll<T>(storeName: StoreName): Promise<T[]> {
    return Array.from(this.buckets[storeName].values()) as T[];
  }

  async put<T>(storeName: StoreName, recordId: string, value: T): Promise<void> {
    this.buckets[storeName].set(recordId, structuredClone(value));
  }

  async delete(storeName: StoreName, recordId: string): Promise<void> {
    this.buckets[storeName].delete(recordId);
  }

  async clearAll(): Promise<void> {
    for (const name of ALL_STORES) {
      this.buckets[name].clear();
    }
  }

  async close(): Promise<void> {
    // No-op en mémoire
  }
}

export class IndexedDbStorageAdapter implements KeyValueStorageAdapter {
  readonly dbName: string;
  private dbPromise: Promise<IDBDatabase> | null = null;
  private readonly fallback = new MemoryStorageAdapter();
  private useFallback = false;

  constructor(userId?: string | null) {
    this.dbName = buildWorkspaceIdbName(userId);
  }

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) {
      return this.dbPromise;
    }
    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === "undefined") {
        reject(new Error("IndexedDB indisponible."));
        return;
      }
      const req = indexedDB.open(this.dbName, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const name of ALL_STORES) {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name);
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("Échec ouverture IndexedDB."));
    });
    return this.dbPromise;
  }

  async close(): Promise<void> {
    const pending = this.dbPromise;
    this.dbPromise = null;
    if (!pending) {
      return;
    }
    try {
      const db = await pending;
      db.close();
    } catch {
      // Ignorer si jamais ouvert
    }
  }

  async readAll<T>(storeName: StoreName): Promise<T[]> {
    if (this.useFallback) {
      return this.fallback.readAll<T>(storeName);
    }
    try {
      const db = await this.openDb();
      return await new Promise<T[]>((resolve, reject) => {
        const tx = db.transaction(storeName, "readonly");
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve((req.result as T[]) ?? []);
        req.onerror = () => reject(req.error);
      });
    } catch {
      this.useFallback = true;
      return this.fallback.readAll<T>(storeName);
    }
  }

  async put<T>(storeName: StoreName, key: string, value: T): Promise<void> {
    if (this.useFallback) {
      return this.fallback.put(storeName, key, value);
    }
    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(storeName, "readwrite");
        tx.objectStore(storeName).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      this.useFallback = true;
      await this.fallback.put(storeName, key, value);
    }
  }

  async delete(storeName: StoreName, key: string): Promise<void> {
    if (this.useFallback) {
      return this.fallback.delete(storeName, key);
    }
    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(storeName, "readwrite");
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      this.useFallback = true;
      await this.fallback.delete(storeName, key);
    }
  }

  async clearAll(): Promise<void> {
    if (this.useFallback) {
      return this.fallback.clearAll();
    }
    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction([...ALL_STORES], "readwrite");
        for (const name of ALL_STORES) {
          tx.objectStore(name).clear();
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      this.useFallback = true;
      await this.fallback.clearAll();
    }
  }
}

export type SyncTransport = (operations: OutboxEntry[]) => Promise<string[]>;

function generateUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `op-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export async function defaultHttpSyncTransport(operations: OutboxEntry[]): Promise<string[]> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15_000);
  try {
    // Appel même-origine (/api/* routé par Traefik ou rewrite Next.js) : cookie HttpOnly transmis nativement
    const response = await fetch("/api/flashback/sync/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        operations: operations.map((op) => ({
          client_op_id: op.client_op_id,
          entity_type: op.entity_type,
          operation_kind: op.operation_kind,
          entity_id: op.entity_id,
          payload: op.payload,
        })),
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Synchronisation refusée (HTTP ${response.status}).`);
    }
    const data = (await response.json()) as {
      results?: Array<{ client_op_id: string }>;
    };
    return (data.results ?? []).map((r) => r.client_op_id);
  } finally {
    clearTimeout(timeoutId);
  }
}

export class LocalFirstWorkspaceEngine {
  readonly userScope: string;
  private readonly storage: KeyValueStorageAdapter;
  private readonly transport: SyncTransport;
  private readonly isOnlineCheck: () => boolean;
  private readonly listeners = new Set<(snapshot: WorkspaceSnapshot) => void>();
  private readonly handleWindowOnline: () => void;
  private syncInFlight = false;
  private disposed = false;
  private lastSyncedAt: string | null = null;
  private lastErrorMessage: string | null = null;

  constructor(options?: {
    userId?: string | null;
    storage?: KeyValueStorageAdapter;
    transport?: SyncTransport;
    isOnlineCheck?: () => boolean;
  }) {
    this.userScope = sanitizeFlashbackUserScope(options?.userId);
    this.storage = options?.storage ?? new IndexedDbStorageAdapter(this.userScope);
    this.transport = options?.transport ?? defaultHttpSyncTransport;
    this.isOnlineCheck =
      options?.isOnlineCheck ??
      (() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
    this.handleWindowOnline = () => {
      if (!this.disposed) {
        void this.flushOutbox();
      }
    };

    if (typeof window !== "undefined") {
      window.addEventListener("online", this.handleWindowOnline);
    }
  }

  async dispose(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.listeners.clear();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.handleWindowOnline);
    }
    if (this.storage.close) {
      await this.storage.close();
    }
  }

  subscribe(listener: (snapshot: WorkspaceSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async getSnapshot(): Promise<WorkspaceSnapshot> {
    const [allSubjects, allThemes, allCourses, outbox] = await Promise.all([
      this.storage.readAll<SubjectRecord>("subjects"),
      this.storage.readAll<ThemeRecord>("themes"),
      this.storage.readAll<CourseRecord>("courses"),
      this.storage.readAll<OutboxEntry>("outbox"),
    ]);

    const pendingCount = outbox.length;
    let syncStatus: SyncStatus;
    if (pendingCount === 0) {
      syncStatus = { kind: "saved", pendingCount: 0, lastSyncedAt: this.lastSyncedAt };
    } else if (this.syncInFlight) {
      syncStatus = { kind: "saving", pendingCount };
    } else if (!this.isOnlineCheck()) {
      syncStatus = { kind: "offline_queued", pendingCount };
    } else if (this.lastErrorMessage) {
      syncStatus = { kind: "sync_error", pendingCount, message: this.lastErrorMessage };
    } else {
      syncStatus = { kind: "saving", pendingCount };
    }

    return {
      subjects: allSubjects
        .filter((s) => !s.deleted_at)
        .sort((a, b) => a.name.localeCompare(b.name)),
      themes: allThemes.filter((t) => !t.deleted_at),
      courses: allCourses
        .filter((c) => !c.deleted_at)
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
      trashedCourses: allCourses
        .filter((c) => Boolean(c.deleted_at))
        .sort((a, b) => (b.deleted_at ?? "").localeCompare(a.deleted_at ?? "")),
      syncStatus,
    };
  }

  async hydrateFromServerBootstrap(serverData: {
    subjects: SubjectRecord[];
    themes: ThemeRecord[];
    courses: CourseRecord[];
    trash?: { courses?: CourseRecord[] };
  }): Promise<WorkspaceSnapshot> {
    const outbox = await this.storage.readAll<OutboxEntry>("outbox");
    const dirtyIds = new Set(outbox.map((o) => `${o.entity_type}:${o.entity_id}`));
    const existingCourses = await this.storage.readAll<CourseRecord>("courses");
    const courseById = new Map(existingCourses.map((c) => [c.id, c]));

    for (const subj of serverData.subjects) {
      if (!dirtyIds.has(`subject:${subj.id}`)) {
        await this.storage.put("subjects", subj.id, { ...subj, deleted_at: null });
      }
    }
    for (const theme of serverData.themes) {
      if (!dirtyIds.has(`theme:${theme.id}`)) {
        await this.storage.put("themes", theme.id, { ...theme, deleted_at: null });
      }
    }
    for (const course of serverData.courses) {
      if (!dirtyIds.has(`course:${course.id}`)) {
        const prior = courseById.get(course.id);
        await this.storage.put("courses", course.id, {
          ...course,
          theme_ids:
            course.theme_ids && course.theme_ids.length > 0
              ? course.theme_ids
              : (prior?.theme_ids ?? [course.theme_id]),
          ocr_markdown: course.ocr_markdown ?? prior?.ocr_markdown ?? "",
          styled_html: course.styled_html ?? prior?.styled_html ?? "",
          document_count:
            course.document_count ??
            course.documents?.length ??
            prior?.document_count ??
            prior?.documents?.length,
          documents: course.documents ?? prior?.documents,
          ai_digest: course.ai_digest ?? prior?.ai_digest,
          created_at: course.created_at ?? prior?.created_at ?? course.updated_at,
          deleted_at: null,
        });
      }
    }
    for (const trashed of serverData.trash?.courses ?? []) {
      if (!dirtyIds.has(`course:${trashed.id}`)) {
        await this.storage.put("courses", trashed.id, {
          ...trashed,
          ocr_markdown: trashed.ocr_markdown ?? "",
          styled_html: trashed.styled_html ?? "",
        });
      }
    }

    this.lastSyncedAt = new Date().toISOString();
    return this.emitSnapshot();
  }

  async upsertSubject(record: SubjectRecord): Promise<void> {
    const clean: SubjectRecord = { ...record, deleted_at: null };
    await this.storage.put("subjects", clean.id, clean);
    await this.enqueueMutation("subject", "upsert", clean.id, {
      name: clean.name,
      color_token: clean.color_token,
      icon_name: clean.icon_name,
      is_locked_by_user: clean.is_locked_by_user,
    });
  }

  async upsertTheme(record: ThemeRecord): Promise<void> {
    if (record.course_mode === "language" && !record.target_language) {
      throw new Error("Un thème de langue doit préciser la langue apprise.");
    }
    const clean: ThemeRecord = { ...record, deleted_at: null };
    await this.storage.put("themes", clean.id, clean);
    await this.enqueueMutation("theme", "upsert", clean.id, {
      subject_id: clean.subject_id,
      parent_theme_id: clean.parent_theme_id,
      title: clean.title,
      course_mode: clean.course_mode,
      native_language: clean.native_language,
      target_language: clean.target_language,
      is_locked_by_user: clean.is_locked_by_user,
    });
  }

  async upsertCourse(
    record: CourseRecord,
    changeReason: string = "user_edit",
  ): Promise<void> {
    if (record.course_mode === "language" && !record.target_language) {
      throw new Error("Un cours de langue doit préciser la langue apprise.");
    }
    const existingCourses = await this.storage.readAll<CourseRecord>("courses");
    const prior = existingCourses.find((c) => c.id === record.id);
    const nowIso = new Date().toISOString();
    const updated: CourseRecord = {
      ...record,
      deleted_at: null,
      created_at: record.created_at ?? prior?.created_at ?? nowIso,
      updated_at: nowIso,
      token_estimate: Math.max(1, Math.ceil(record.ocr_markdown.length / 4)),
    };
    await this.storage.put("courses", updated.id, updated);
    await this.enqueueMutation("course", "upsert", updated.id, {
      theme_id: updated.theme_id,
      source_id: updated.source_id,
      title: updated.title,
      course_mode: updated.course_mode,
      native_language: updated.native_language,
      target_language: updated.target_language,
      ocr_markdown: updated.ocr_markdown,
      styled_html: updated.styled_html,
      change_reason: changeReason,
    });
  }

  async softDeleteSubject(subjectId: string): Promise<void> {
    const [subjects, themes, courses] = await Promise.all([
      this.storage.readAll<SubjectRecord>("subjects"),
      this.storage.readAll<ThemeRecord>("themes"),
      this.storage.readAll<CourseRecord>("courses"),
    ]);
    const target = subjects.find((s) => s.id === subjectId);
    if (!target) {
      return;
    }
    const nowIso = new Date().toISOString();
    await this.storage.put("subjects", subjectId, { ...target, deleted_at: nowIso });

    const childThemeIds = new Set<string>();
    for (const th of themes) {
      if (th.subject_id === subjectId && !th.deleted_at) {
        childThemeIds.add(th.id);
        await this.storage.put("themes", th.id, { ...th, deleted_at: nowIso });
      }
    }
    for (const c of courses) {
      if (childThemeIds.has(c.theme_id) && !c.deleted_at) {
        await this.storage.put("courses", c.id, { ...c, deleted_at: nowIso });
      }
    }
    await this.enqueueMutation("subject", "soft_delete", subjectId, {});
  }

  async softDeleteCourse(courseId: string): Promise<void> {
    const courses = await this.storage.readAll<CourseRecord>("courses");
    const target = courses.find((c) => c.id === courseId);
    if (!target) {
      return;
    }
    await this.storage.put("courses", courseId, {
      ...target,
      deleted_at: new Date().toISOString(),
    });
    await this.enqueueMutation("course", "soft_delete", courseId, {});
  }

  async restoreCourse(courseId: string): Promise<void> {
    const courses = await this.storage.readAll<CourseRecord>("courses");
    const target = courses.find((c) => c.id === courseId);
    if (!target) {
      return;
    }
    await this.storage.put("courses", courseId, {
      ...target,
      deleted_at: null,
      updated_at: new Date().toISOString(),
    });
    await this.enqueueMutation("course", "restore", courseId, {});
  }

  async flushOutbox(): Promise<void> {
    if (this.syncInFlight) {
      return;
    }
    const pending = (await this.storage.readAll<OutboxEntry>("outbox")).sort((a, b) =>
      a.created_at.localeCompare(b.created_at),
    );
    if (pending.length === 0) {
      this.lastErrorMessage = null;
      await this.emitSnapshot();
      return;
    }
    if (!this.isOnlineCheck()) {
      await this.emitSnapshot();
      return;
    }

    this.syncInFlight = true;
    this.lastErrorMessage = null;
    await this.emitSnapshot();

    try {
      const batch = pending.slice(0, 50);
      const ackedIds = await this.transport(batch);
      const ackSet = new Set(ackedIds.length > 0 ? ackedIds : batch.map((b) => b.client_op_id));
      for (const op of batch) {
        if (ackSet.has(op.client_op_id)) {
          await this.storage.delete("outbox", op.client_op_id);
        }
      }
      this.lastSyncedAt = new Date().toISOString();
    } catch (err) {
      this.lastErrorMessage =
        err instanceof Error ? err.message : "Erreur réseau temporaire (sauvegardé en local).";
      for (const op of pending.slice(0, 50)) {
        await this.storage.put("outbox", op.client_op_id, {
          ...op,
          attempts: op.attempts + 1,
        });
      }
    } finally {
      this.syncInFlight = false;
      await this.emitSnapshot();
    }
  }

  async clearLocalCache(): Promise<void> {
    await this.storage.clearAll();
    this.lastSyncedAt = null;
    this.lastErrorMessage = null;
    await this.emitSnapshot();
  }

  private async enqueueMutation(
    entityType: SyncEntityType,
    opKind: SyncOperationKind,
    entityId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const entry: OutboxEntry = {
      client_op_id: generateUuid(),
      entity_type: entityType,
      operation_kind: opKind,
      entity_id: entityId,
      payload,
      created_at: new Date().toISOString(),
      attempts: 0,
    };
    await this.storage.put("outbox", entry.client_op_id, entry);
    await this.emitSnapshot();
    void this.flushOutbox();
  }

  private async emitSnapshot(): Promise<WorkspaceSnapshot> {
    const snapshot = await this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
    return snapshot;
  }
}
