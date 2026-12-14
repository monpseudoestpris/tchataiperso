import { sanitizeFlashbackUserScope, type CourseMode } from "./localFirstStore";

export interface QueuedAudioChunk {
  chunk_id: string;
  recording_id: string;
  chunk_index: number;
  start_offset_seconds: number;
  duration_seconds: number;
  mime_type: string;
  sha256: string;
  bytes: Uint8Array;
  uploaded: boolean;
}

export interface FinalizeLectureOptions {
  recording_id: string;
  title: string;
  theme_id: string | null;
  course_mode: CourseMode;
  native_language: string;
  target_language: string | null;
  mime_type?: string;
}

export interface FinalizedLectureResult {
  course_id: string;
  source_id: string;
  theme_id: string;
  chapter_count: number;
  anchor_count: number;
  duration_seconds: number;
}

export interface AudioChunkStoreAdapter {
  listByRecording(recordingId: string): Promise<QueuedAudioChunk[]>;
  put(chunk: QueuedAudioChunk): Promise<void>;
  remove(chunkId: string): Promise<void>;
  close?(): Promise<void>;
}

const AUDIO_IDB_PREFIX = "clair_fb_audio_v2";
const AUDIO_STORE = "chunks";

export function buildAudioIdbName(userId?: string | null): string {
  return `${AUDIO_IDB_PREFIX}_${sanitizeFlashbackUserScope(userId)}`;
}

export class MemoryAudioChunkStore implements AudioChunkStoreAdapter {
  private readonly map = new Map<string, QueuedAudioChunk>();

  async listByRecording(recordingId: string): Promise<QueuedAudioChunk[]> {
    return Array.from(this.map.values())
      .filter((c) => c.recording_id === recordingId)
      .sort((a, b) => a.chunk_index - b.chunk_index);
  }

  async put(chunk: QueuedAudioChunk): Promise<void> {
    this.map.set(chunk.chunk_id, {
      ...chunk,
      bytes: new Uint8Array(chunk.bytes),
    });
  }

  async remove(chunkId: string): Promise<void> {
    this.map.delete(chunkId);
  }

  async close(): Promise<void> {
    // No-op en mémoire
  }
}

export class IndexedDbAudioChunkStore implements AudioChunkStoreAdapter {
  readonly dbName: string;
  private dbPromise: Promise<IDBDatabase> | null = null;
  private readonly fallback = new MemoryAudioChunkStore();
  private useFallback = false;

  constructor(userId?: string | null) {
    this.dbName = buildAudioIdbName(userId);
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
      const req = indexedDB.open(this.dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(AUDIO_STORE)) {
          db.createObjectStore(AUDIO_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("Ouverture coffre audio échouée."));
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
      // Ignorer si non ouvert
    }
  }

  async listByRecording(recordingId: string): Promise<QueuedAudioChunk[]> {
    if (this.useFallback) {
      return this.fallback.listByRecording(recordingId);
    }
    try {
      const db = await this.openDb();
      const all = await new Promise<QueuedAudioChunk[]>((resolve, reject) => {
        const tx = db.transaction(AUDIO_STORE, "readonly");
        const req = tx.objectStore(AUDIO_STORE).getAll();
        req.onsuccess = () => resolve((req.result as QueuedAudioChunk[]) ?? []);
        req.onerror = () => reject(req.error);
      });
      return all
        .filter((c) => c.recording_id === recordingId)
        .sort((a, b) => a.chunk_index - b.chunk_index);
    } catch {
      this.useFallback = true;
      return this.fallback.listByRecording(recordingId);
    }
  }

  async put(chunk: QueuedAudioChunk): Promise<void> {
    if (this.useFallback) {
      return this.fallback.put(chunk);
    }
    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(AUDIO_STORE, "readwrite");
        tx.objectStore(AUDIO_STORE).put(chunk, chunk.chunk_id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      this.useFallback = true;
      await this.fallback.put(chunk);
    }
  }

  async remove(chunkId: string): Promise<void> {
    if (this.useFallback) {
      return this.fallback.remove(chunkId);
    }
    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(AUDIO_STORE, "readwrite");
        tx.objectStore(AUDIO_STORE).delete(chunkId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      this.useFallback = true;
      await this.fallback.remove(chunkId);
    }
  }
}

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  let acc = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    acc ^= bytes[i] ?? 0;
    acc = Math.imul(acc, 0x01000193) >>> 0;
  }
  return acc.toString(16).padStart(8, "0").repeat(8);
}

export type ChunkUploadTransport = (chunk: QueuedAudioChunk) => Promise<void>;
export type FinalizeLectureTransport = (
  opts: FinalizeLectureOptions,
) => Promise<FinalizedLectureResult>;

async function defaultUploadChunkHttp(chunk: QueuedAudioChunk): Promise<void> {
  const form = new FormData();
  const safeCopy = new Uint8Array(chunk.bytes.byteLength);
  safeCopy.set(chunk.bytes);
  const blob = new Blob([safeCopy.buffer], { type: chunk.mime_type });
  form.append("file", blob, `chunk_${chunk.chunk_index}.webm`);
  form.append("chunk_index", String(chunk.chunk_index));
  form.append("start_offset_seconds", String(chunk.start_offset_seconds));
  form.append("duration_seconds", String(chunk.duration_seconds));
  form.append("expected_sha256", chunk.sha256);

  const resp = await fetch(`/api/flashback/audio/recordings/${chunk.recording_id}/chunks`, {
    method: "POST",
    body: form,
  });
  if (!resp.ok) {
    throw new Error(`Échec envoi segment #${chunk.chunk_index} (HTTP ${resp.status}).`);
  }
}

async function defaultFinalizeHttp(
  opts: FinalizeLectureOptions,
): Promise<FinalizedLectureResult> {
  const resp = await fetch(`/api/flashback/audio/recordings/${opts.recording_id}/finalize`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title: opts.title,
      theme_id: opts.theme_id,
      course_mode: opts.course_mode,
      native_language: opts.native_language,
      target_language: opts.target_language,
      mime_type: opts.mime_type ?? "audio/webm",
    }),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { detail?: string };
    throw new Error(err.detail ?? `Échec finalisation audio (HTTP ${resp.status}).`);
  }
  return (await resp.json()) as FinalizedLectureResult;
}

export class ResilientAudioOutbox {
  readonly userScope: string;
  private readonly store: AudioChunkStoreAdapter;
  private readonly uploadChunk: ChunkUploadTransport;
  private readonly finalizeCall: FinalizeLectureTransport;
  private readonly isOnline: () => boolean;
  private draining = false;

  constructor(options?: {
    userId?: string | null;
    store?: AudioChunkStoreAdapter;
    uploadChunk?: ChunkUploadTransport;
    finalizeCall?: FinalizeLectureTransport;
    isOnline?: () => boolean;
  }) {
    this.userScope = sanitizeFlashbackUserScope(options?.userId);
    this.store = options?.store ?? new IndexedDbAudioChunkStore(this.userScope);
    this.uploadChunk = options?.uploadChunk ?? defaultUploadChunkHttp;
    this.finalizeCall = options?.finalizeCall ?? defaultFinalizeHttp;
    this.isOnline =
      options?.isOnline ??
      (() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
  }

  async dispose(): Promise<void> {
    if (this.store.close) {
      await this.store.close();
    }
  }

  async saveAndQueueChunk(params: {
    recording_id: string;
    chunk_index: number;
    start_offset_seconds: number;
    duration_seconds: number;
    mime_type?: string;
    bytes: Uint8Array;
  }): Promise<{ localCount: number; uploadedCount: number }> {
    const sha256 = await computeSha256Hex(params.bytes);
    const chunkId = `${params.recording_id}:${String(params.chunk_index).padStart(5, "0")}`;
    await this.store.put({
      chunk_id: chunkId,
      recording_id: params.recording_id,
      chunk_index: params.chunk_index,
      start_offset_seconds: params.start_offset_seconds,
      duration_seconds: params.duration_seconds,
      mime_type: params.mime_type ?? "audio/webm",
      sha256,
      bytes: params.bytes,
      uploaded: false,
    });

    await this.drainRecordingChunks(params.recording_id);
    return this.getProgress(params.recording_id);
  }

  async drainRecordingChunks(recordingId: string): Promise<void> {
    if (this.draining || !this.isOnline()) {
      return;
    }
    this.draining = true;
    try {
      const items = await this.store.listByRecording(recordingId);
      for (const item of items) {
        if (item.uploaded) {
          continue;
        }
        if (!this.isOnline()) {
          break;
        }
        await this.uploadChunk(item);
        await this.store.put({ ...item, uploaded: true });
      }
    } catch {
      // Le segment reste intégralement protégé dans IndexedDB pour le prochain essai
    } finally {
      this.draining = false;
    }
  }

  async getProgress(recordingId: string): Promise<{ localCount: number; uploadedCount: number }> {
    const items = await this.store.listByRecording(recordingId);
    return {
      localCount: items.length,
      uploadedCount: items.filter((c) => c.uploaded).length,
    };
  }

  async finalizeLecture(opts: FinalizeLectureOptions): Promise<FinalizedLectureResult> {
    await this.drainRecordingChunks(opts.recording_id);
    const items = await this.store.listByRecording(opts.recording_id);
    const pending = items.filter((c) => !c.uploaded);
    if (pending.length > 0) {
      throw new Error(
        `${pending.length} segment(s) audio sont protégés en local en attente de connexion réseau.`,
      );
    }

    const result = await this.finalizeCall(opts);
    for (const item of items) {
      await this.store.remove(item.chunk_id);
    }
    return result;
  }
}
