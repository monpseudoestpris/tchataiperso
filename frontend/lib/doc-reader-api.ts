import { readOfflineMode } from "@/lib/offline-mode";

function offlineHeaders(): Record<string, string> {
  return readOfflineMode() ? { "X-Clair-Offline": "1" } : {};
}

export interface DocReaderRoot {
  id: string;
  label: string;
  description: string;
  path?: string;
  builtin?: boolean;
  available: boolean;
  file_count: number;
}

export type BrainHtmlTheme = "editorial" | "dark" | "sepia" | "magazine" | "minimal";
export type DocReaderOcrMode = "none" | "vertex" | "mistral";
export type DocSummaryMode = "summary" | "analysis";

export interface DocSummaryResponse {
  title: string;
  mode: DocSummaryMode;
  content_markdown: string;
  model: string;
  extract_ms: number;
  llm_ms: number;
  char_count: number;
  truncated: boolean;
  page_start: number | null;
  page_end: number | null;
  page_count: number | null;
  demo_used: boolean;
}

export interface SendToBrainResponse {
  note_id: string;
  title: string;
  folder: string;
  rel_path: string;
  html_rel_path: string | null;
  html_filename: string | null;
  ai_used: boolean;
  ocr_used?: boolean;
  ocr_provider?: "mistral" | "vertex" | null;
  ocr_fallback_warning?: string | null;
  images_count?: number;
  brain_url: string;
}

export interface DocTreeDirNode {
  type: "dir";
  name: string;
  path: string;
  file_count: number;
  children: DocTreeNode[];
}

export interface DocTreeFileNode {
  type: "file";
  name: string;
  path: string;
  ext: string;
  size_bytes: number;
  modified_at: string;
}

export type DocTreeNode = DocTreeDirNode | DocTreeFileNode;

export interface DocTreeResponse {
  root: DocReaderRoot;
  query: string;
  total_files: number;
  entries: DocTreeNode[];
}

export type DocContentKind = "pdf" | "document" | "markdown" | "csv" | "json" | "html" | "text";

export interface PdfOutlineItem {
  title: string;
  page: number;
  end_page: number;
  level: number;
}

export interface PdfMetaResponse {
  root: string;
  path: string;
  filename: string;
  title: string;
  size_bytes: number;
  page_count: number;
  outline: PdfOutlineItem[];
}

export interface DocContentResponse {
  filename: string;
  title: string;
  ext: string;
  size_bytes: number;
  truncated: boolean;
  kind: DocContentKind;
  text: string;
  root?: string;
  path?: string;
  page_count?: number;
  page_start?: number;
  page_end?: number;
  pages?: string[];
  tables?: string[][][];
  rows?: string[][];
}

export const DOC_READER_ACCEPT =
  ".pdf,.doc,.docx,.rtf,.txt,.md,.csv,.json,.html,.htm,.itf,.log";

async function readJsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail = `Erreur HTTP ${res.status}`;
    try {
      const data = (await res.json()) as { detail?: string };
      if (data?.detail) detail = data.detail;
    } catch {
      // ignore JSON parse failure
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

export async function fetchDocReaderRoots(signal?: AbortSignal): Promise<DocReaderRoot[]> {
  const res = await fetch("/api/doc-reader/roots", {
    credentials: "include",
    headers: offlineHeaders(),
    signal,
  });
  const data = await readJsonOrThrow<{ roots: DocReaderRoot[] }>(res);
  return data.roots ?? [];
}

export async function addDocReaderRoot(
  label: string,
  path: string,
): Promise<{ root: DocReaderRoot; roots: DocReaderRoot[] }> {
  const res = await fetch("/api/doc-reader/roots", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", ...offlineHeaders() },
    body: JSON.stringify({ label, path }),
  });
  return readJsonOrThrow<{ root: DocReaderRoot; roots: DocReaderRoot[] }>(res);
}

export async function deleteDocReaderRoot(rootId: string): Promise<DocReaderRoot[]> {
  const res = await fetch(`/api/doc-reader/roots/${encodeURIComponent(rootId)}`, {
    method: "DELETE",
    credentials: "include",
    headers: offlineHeaders(),
  });
  const data = await readJsonOrThrow<{ ok: boolean; roots: DocReaderRoot[] }>(res);
  return data.roots ?? [];
}

export async function sendLibraryDocToBrain(params: {
  root: string;
  path: string;
  folder: string;
  theme: BrainHtmlTheme;
  page_start?: number;
  page_end?: number;
  chapter_title?: string;
  use_ocr?: boolean;
  ocr_mode?: DocReaderOcrMode;
}): Promise<SendToBrainResponse> {
  const res = await fetch("/api/doc-reader/send-to-brain", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", ...offlineHeaders() },
    body: JSON.stringify(params),
  });
  return readJsonOrThrow<SendToBrainResponse>(res);
}

export async function sendUploadDocToBrain(
  file: File,
  folder: string,
  theme: BrainHtmlTheme,
  ocrMode: DocReaderOcrMode = "none",
): Promise<SendToBrainResponse> {
  const form = new FormData();
  form.append("file", file);
  form.append("folder", folder);
  form.append("theme", theme);
  form.append("ocr_mode", ocrMode);
  if (ocrMode !== "none") form.append("use_ocr", "true");
  const res = await fetch("/api/doc-reader/send-upload-to-brain", {
    method: "POST",
    credentials: "include",
    headers: offlineHeaders(),
    body: form,
  });
  return readJsonOrThrow<SendToBrainResponse>(res);
}

export async function fetchDocReaderTree(
  root: string,
  query = "",
  signal?: AbortSignal,
): Promise<DocTreeResponse> {
  const params = new URLSearchParams({ root });
  if (query.trim()) params.set("q", query.trim());
  const res = await fetch(`/api/doc-reader/tree?${params.toString()}`, {
    credentials: "include",
    headers: offlineHeaders(),
    signal,
  });
  return readJsonOrThrow<DocTreeResponse>(res);
}

export async function fetchDocReaderPdfMeta(
  root: string,
  path: string,
  signal?: AbortSignal,
): Promise<PdfMetaResponse> {
  const params = new URLSearchParams({ root, path });
  const res = await fetch(`/api/doc-reader/pdf-meta?${params.toString()}`, {
    credentials: "include",
    headers: offlineHeaders(),
    signal,
  });
  return readJsonOrThrow<PdfMetaResponse>(res);
}

export async function fetchDocReaderContent(
  root: string,
  path: string,
  signal?: AbortSignal,
  opts?: { pageStart?: number; pageEnd?: number },
): Promise<DocContentResponse> {
  const params = new URLSearchParams({ root, path });
  if (opts?.pageStart && opts.pageStart >= 1) params.set("page_start", String(opts.pageStart));
  if (opts?.pageEnd && opts.pageEnd >= 1) params.set("page_end", String(opts.pageEnd));
  const res = await fetch(`/api/doc-reader/content?${params.toString()}`, {
    credentials: "include",
    headers: offlineHeaders(),
    signal,
  });
  return readJsonOrThrow<DocContentResponse>(res);
}

export async function parseLocalUploadedDoc(
  file: File,
  signal?: AbortSignal,
): Promise<DocContentResponse> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/api/doc-reader/parse-upload", {
    method: "POST",
    credentials: "include",
    headers: offlineHeaders(),
    body: form,
    signal,
  });
  return readJsonOrThrow<DocContentResponse>(res);
}

export async function summarizeLibraryDoc(
  params: {
    root: string;
    path: string;
    mode: DocSummaryMode;
    page_start?: number;
    page_end?: number;
    focus?: string;
  },
  signal?: AbortSignal,
): Promise<DocSummaryResponse> {
  const res = await fetch("/api/doc-reader/summarize", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", ...offlineHeaders() },
    body: JSON.stringify(params),
    signal,
  });
  return readJsonOrThrow<DocSummaryResponse>(res);
}

export async function summarizeUploadedDoc(
  params: {
    file: File;
    mode: DocSummaryMode;
    page_start?: number;
    page_end?: number;
    focus?: string;
  },
  signal?: AbortSignal,
): Promise<DocSummaryResponse> {
  const form = new FormData();
  form.append("file", params.file);
  form.append("mode", params.mode);
  if (params.page_start && params.page_start >= 1) form.append("page_start", String(params.page_start));
  if (params.page_end && params.page_end >= 1) form.append("page_end", String(params.page_end));
  if (params.focus?.trim()) form.append("focus", params.focus.trim());
  const res = await fetch("/api/doc-reader/summarize-upload", {
    method: "POST",
    credentials: "include",
    headers: offlineHeaders(),
    body: form,
    signal,
  });
  return readJsonOrThrow<DocSummaryResponse>(res);
}

export async function summarizeRawTextDoc(
  params: {
    title: string;
    text: string;
    mode: DocSummaryMode;
    focus?: string;
  },
  signal?: AbortSignal,
): Promise<DocSummaryResponse> {
  const res = await fetch("/api/doc-reader/summarize-text", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", ...offlineHeaders() },
    body: JSON.stringify(params),
    signal,
  });
  return readJsonOrThrow<DocSummaryResponse>(res);
}

export async function fetchSameOriginPdfAsFile(
  pdfUrl: string,
  title: string,
  signal?: AbortSignal,
): Promise<File> {
  const res = await fetch(pdfUrl, {
    credentials: "include",
    headers: offlineHeaders(),
    signal,
  });
  if (!res.ok) {
    throw new Error(`Impossible de récupérer le PDF externe (HTTP ${res.status}).`);
  }
  const blob = await res.blob();
  const filename = title.toLowerCase().endsWith(".pdf") ? title : `${title}.pdf`;
  return new File([blob], filename, { type: "application/pdf" });
}

export function buildDocReaderFileUrl(root: string, path: string, download = false): string {
  const params = new URLSearchParams({ root, path });
  if (download) params.set("download", "true");
  return `/api/doc-reader/file?${params.toString()}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 o";
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}
