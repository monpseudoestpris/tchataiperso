export type CourseDocumentKind = "imported_source" | "generated_section" | "manual_note";

export interface CourseDocumentRecord {
  id: string;
  position: number;
  doc_kind: CourseDocumentKind;
  title: string;
  source_id: string | null;
  source_kind?: string | null;
  raw_url: string | null;
  mime_type: string | null;
  filename: string | null;
  markdown_content: string;
  section_meta?: Record<string, unknown>;
  created_at: string;
}

export interface TranscriptTimestampEntry {
  label: string;
  seconds: number;
  text: string;
}

const TIMESTAMP_LINE_RE = /^(?:\*\*)?\[(\d{1,2}:\d{2}(?::\d{2})?)\](?:\*\*)?(?:\s*\[[A-Z0-9_-]+\])?\s*(.*)$/;

/** Extrait les repères horodatés `[MM:SS]` ou `[HH:MM:SS]` d'un transcript YouTube/Audio. */
/** Garde `count` éléments répartis du début à la fin (jamais seulement les premiers). */
export function pickEvenlySpaced<T>(items: readonly T[], count: number): T[] {
  if (count <= 0) {
    return [];
  }
  if (items.length <= count) {
    return [...items];
  }
  if (count === 1) {
    return [items[0] as T];
  }
  const out: T[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(items[Math.round((i * (items.length - 1)) / (count - 1))] as T);
  }
  return out;
}

export function parseTranscriptTimestamps(markdown: string): TranscriptTimestampEntry[] {
  if (!markdown) {
    return [];
  }
  const entries: TranscriptTimestampEntry[] = [];
  for (const rawLine of markdown.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      continue;
    }
    const match = TIMESTAMP_LINE_RE.exec(trimmed);
    if (!match) {
      continue;
    }
    const label = match[1] ?? "";
    const text = (match[2] ?? "").trim();
    const parts = label.split(":").map((part) => Number.parseInt(part, 10));
    if (parts.some((n) => Number.isNaN(n))) {
      continue;
    }
    let seconds = 0;
    if (parts.length === 2) {
      seconds = (parts[0] ?? 0) * 60 + (parts[1] ?? 0);
    } else if (parts.length === 3) {
      seconds = (parts[0] ?? 0) * 3600 + (parts[1] ?? 0) * 60 + (parts[2] ?? 0);
    }
    entries.push({ label, seconds, text });
  }
  return entries;
}

export interface DeleteCourseDocumentResult {
  course_id: string;
  version: number;
  ocr_markdown: string;
  styled_html: string;
  documents: CourseDocumentRecord[];
}

/** Détermine si un geste tactile/pointeur horizontal correspond à un swipe gauche/droite valide. */
export function resolveSwipeDirection(
  deltaX: number,
  deltaY: number,
  thresholdPx = 48,
): "next" | "prev" | null {
  if (Math.abs(deltaX) < thresholdPx) {
    return null;
  }
  if (Math.abs(deltaX) <= Math.abs(deltaY) * 1.15) {
    return null;
  }
  return deltaX < 0 ? "next" : "prev";
}

export interface RenameCourseTitleResponse {
  id: string;
  title: string;
  styled_html: string;
  version: number;
  updated_at: string;
}

export async function renameCourseTitle(
  courseId: string,
  title: string,
  fetcher: typeof fetch = fetch,
): Promise<RenameCourseTitleResponse> {
  const resp = await fetcher(`/api/flashback/courses/${encodeURIComponent(courseId)}/title`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
  if (!resp.ok) {
    const body = (await resp.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(body?.detail ?? `Impossible de renommer le cours (HTTP ${resp.status}).`);
  }
  return (await resp.json()) as RenameCourseTitleResponse;
}

export interface RegenerateCourseResponse {
  job_id: string;
  course_id: string;
  status: string;
  already_queued: boolean;
  progress_message?: string | null;
}

export async function regenerateCourseFull(
  courseId: string,
  fetcher: typeof fetch = fetch,
): Promise<RegenerateCourseResponse> {
  const resp = await fetcher(`/api/flashback/courses/${encodeURIComponent(courseId)}/regenerate`, {
    method: "POST",
  });
  if (!resp.ok) {
    const body = (await resp.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(body?.detail ?? `Impossible de lancer la régénération (HTTP ${resp.status}).`);
  }
  return (await resp.json()) as RegenerateCourseResponse;
}

export interface CourseAiDigestDto {
  has_digest: boolean;
  markdown: string;
  digest_tokens: number;
  raw_tokens: number;
  savings_pct: number;
  updated_at: string | null;
}

export async function regenerateCourseAiDigest(
  courseId: string,
  fetcher: typeof fetch = fetch,
): Promise<CourseAiDigestDto> {
  const resp = await fetcher(`/api/flashback/courses/${encodeURIComponent(courseId)}/digest`, {
    method: "POST",
  });
  if (!resp.ok) {
    const body = (await resp.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(
      body?.detail ?? `Impossible de générer le condensé IA (HTTP ${resp.status}).`,
    );
  }
  return (await resp.json()) as CourseAiDigestDto;
}

export function getCourseHtmlExportUrl(courseId: string): string {
  return `/api/flashback/courses/${encodeURIComponent(courseId)}/export-html`;
}

export async function fetchCourseDocuments(
  courseId: string,
  fetcher: typeof fetch = fetch,
): Promise<CourseDocumentRecord[]> {
  const resp = await fetcher(`/api/flashback/courses/${encodeURIComponent(courseId)}/documents`);
  if (!resp.ok) {
    const body = (await resp.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(body?.detail ?? `Impossible de charger les documents (HTTP ${resp.status}).`);
  }
  const data = (await resp.json()) as { documents?: CourseDocumentRecord[] };
  return Array.isArray(data.documents) ? data.documents : [];
}

export async function deleteCourseDocument(
  courseId: string,
  docId: string,
  fetcher: typeof fetch = fetch,
): Promise<DeleteCourseDocumentResult> {
  const resp = await fetcher(
    `/api/flashback/courses/${encodeURIComponent(courseId)}/documents/${encodeURIComponent(docId)}`,
    { method: "DELETE" },
  );
  if (!resp.ok) {
    const body = (await resp.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(body?.detail ?? `Suppression impossible (HTTP ${resp.status}).`);
  }
  return (await resp.json()) as DeleteCourseDocumentResult;
}
