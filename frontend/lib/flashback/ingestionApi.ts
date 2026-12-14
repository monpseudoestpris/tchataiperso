import type { CourseMode } from "./localFirstStore";

export type VaultSourceKind = "pdf" | "docx" | "pptx" | "image" | "audio";
export type UrlSourceKind = "web_url" | "youtube";

export const ACCEPTED_COURSE_FILE_TYPES =
  ".pdf,.doc,.docx,.rtf,.pptx,.wav,.mp3,.m4a,.ogg,.webm,.flac,image/*,audio/*";

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/** Extrait l'identifiant (11 caractères) d'une vidéo YouTube (watch, youtu.be, shorts, embed, live). */
export function extractYoutubeVideoId(urlOrId?: string | null): string | null {
  const raw = (urlOrId ?? "").trim();
  if (!raw) {
    return null;
  }
  if (YT_ID_RE.test(raw)) {
    return raw;
  }
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    if (host === "youtu.be" || host === "www.youtu.be") {
      const candidate = parsed.pathname.split("/").filter(Boolean)[0] ?? "";
      return YT_ID_RE.test(candidate) ? candidate : null;
    }
    if (
      host === "youtube.com" ||
      host.endsWith(".youtube.com") ||
      host === "youtube-nocookie.com" ||
      host.endsWith(".youtube-nocookie.com")
    ) {
      const v = parsed.searchParams.get("v");
      if (v && YT_ID_RE.test(v)) {
        return v;
      }
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (parts.length >= 2 && ["embed", "shorts", "live", "v"].includes(parts[0] ?? "")) {
        const candidate = parts[1] ?? "";
        return YT_ID_RE.test(candidate) ? candidate : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function isYoutubeUrl(url: string): boolean {
  return extractYoutubeVideoId(url) !== null;
}

export interface UploadVaultFileParams {
  file: File;
  themeId: string | null;
  targetCourseId?: string | null;
  courseMode: CourseMode;
  nativeLanguage: string;
  targetLanguage?: string | null;
  fetcher?: typeof fetch;
}

export interface UploadVaultFilesBatchParams {
  files: File[];
  themeId: string | null;
  targetCourseId?: string | null;
  courseMode: CourseMode;
  nativeLanguage: string;
  targetLanguage?: string | null;
  fetcher?: typeof fetch;
}

export interface EnqueueUrlImportParams {
  url: string;
  sourceKind: UrlSourceKind;
  themeId: string | null;
  targetCourseId?: string | null;
  courseMode: CourseMode;
  nativeLanguage: string;
  targetLanguage?: string | null;
  fetcher?: typeof fetch;
}

/** Détermine le type de source attendu par /api/vault/upload à partir du nom et du type MIME. */
export function inferSourceKindFromFile(file: Pick<File, "name" | "type">): VaultSourceKind {
  const lower = file.name.toLowerCase();
  const mime = (file.type || "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (
    lower.endsWith(".docx") ||
    lower.endsWith(".doc") ||
    lower.endsWith(".rtf") ||
    mime === "application/msword" ||
    mime === "application/rtf" ||
    mime === "text/rtf" ||
    mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    return "docx";
  }
  if (lower.endsWith(".pptx")) {
    return "pptx";
  }
  if (mime.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/.test(lower)) {
    return "image";
  }
  if (mime.startsWith("audio/") || /\.(mp3|wav|m4a|ogg|webm|flac)$/.test(lower)) {
    return "audio";
  }
  return "pdf";
}

async function readErrorDetail(resp: Response, fallbackMessage: string): Promise<string> {
  const body = (await resp.json().catch(() => null)) as { detail?: unknown } | null;
  if (body && typeof body.detail === "string" && body.detail.trim().length > 0) {
    return body.detail;
  }
  return fallbackMessage;
}

/** Envoie un fichier dans le coffre SHA-256 (/api/vault/upload). Sans themeId, l'IA classe le cours. */
export async function uploadVaultFile({
  file,
  themeId,
  targetCourseId = null,
  courseMode,
  nativeLanguage,
  targetLanguage = null,
  fetcher = fetch,
}: UploadVaultFileParams): Promise<{ source_id: string }> {
  const form = new FormData();
  form.append("file", file);
  form.append("source_kind", inferSourceKindFromFile(file));
  if (themeId) {
    form.append("theme_id", themeId);
  }
  if (targetCourseId) {
    form.append("target_course_id", targetCourseId);
  }
  form.append("course_mode", courseMode);
  form.append("native_language", nativeLanguage);
  if (courseMode === "language" && targetLanguage) {
    form.append("target_language", targetLanguage);
  }

  const resp = await fetcher("/api/flashback/vault/upload", { method: "POST", body: form });
  if (!resp.ok) {
    const detail = await readErrorDetail(resp, `Import refusé (HTTP ${resp.status}).`);
    throw new Error(detail);
  }
  return (await resp.json()) as { source_id: string };
}

/** Envoie 1..20 fichiers vers le coffre SHA-256 pour les regrouper dans UN seul et même cours. */
export async function uploadVaultFilesBatch({
  files,
  themeId,
  targetCourseId = null,
  courseMode,
  nativeLanguage,
  targetLanguage = null,
  fetcher = fetch,
}: UploadVaultFilesBatchParams): Promise<{
  source_id: string;
  source_ids: string[];
  count: number;
}> {
  if (files.length === 0) {
    throw new Error("Aucun fichier sélectionné.");
  }
  if (files.length === 1 && files[0]) {
    const single = await uploadVaultFile({
      file: files[0],
      themeId,
      targetCourseId,
      courseMode,
      nativeLanguage,
      targetLanguage,
      fetcher,
    });
    return { source_id: single.source_id, source_ids: [single.source_id], count: 1 };
  }

  const form = new FormData();
  for (const file of files) {
    form.append("files", file);
  }
  if (themeId) {
    form.append("theme_id", themeId);
  }
  if (targetCourseId) {
    form.append("target_course_id", targetCourseId);
  }
  form.append("course_mode", courseMode);
  form.append("native_language", nativeLanguage);
  if (courseMode === "language" && targetLanguage) {
    form.append("target_language", targetLanguage);
  }

  const resp = await fetcher("/api/flashback/vault/upload-batch", { method: "POST", body: form });
  if (!resp.ok) {
    const detail = await readErrorDetail(resp, `Import groupé refusé (HTTP ${resp.status}).`);
    throw new Error(detail);
  }
  return (await resp.json()) as {
    source_id: string;
    source_ids: string[];
    count: number;
  };
}

/** Planifie l'import d'une page Web ou vidéo YouTube (/api/ingestion/url). */
export async function enqueueUrlImport({
  url,
  sourceKind,
  themeId,
  targetCourseId = null,
  courseMode,
  nativeLanguage,
  targetLanguage = null,
  fetcher = fetch,
}: EnqueueUrlImportParams): Promise<{ source_id: string }> {
  const bodyPayload: Record<string, unknown> = {
    url: url.trim(),
    source_kind: sourceKind,
    theme_id: themeId,
    course_mode: courseMode,
    native_language: nativeLanguage,
    target_language: courseMode === "language" ? targetLanguage : null,
  };
  if (targetCourseId) {
    bodyPayload.target_course_id = targetCourseId;
  }
  const resp = await fetcher("/api/flashback/ingestion/url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(bodyPayload),
  });
  if (!resp.ok) {
    const detail = await readErrorDetail(resp, `Lien refusé (HTTP ${resp.status}).`);
    throw new Error(detail);
  }
  return (await resp.json()) as { source_id: string };
}

/** Relance un job d'ingestion échoué depuis son archive brute SHA-256. */
export async function retryIngestionJob(
  jobId: string,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const resp = await fetcher(`/api/flashback/ingestion/jobs/${jobId}/retry`, { method: "POST" });
  if (!resp.ok) {
    const detail = await readErrorDetail(resp, "Impossible de relancer l'OCR.");
    throw new Error(detail);
  }
}
