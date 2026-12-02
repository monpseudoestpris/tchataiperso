/**
 * Client API TypeScript strict du Deuxième Cerveau (/api/brain/*, ADR-0016).
 * Requêtes same-origin (proxy Next `/api`) : le cookie de session est envoyé par défaut.
 */

export type EpistemicStatus = "seed" | "sprout" | "evergreen" | "archive";
export type BrainNoteType = "note" | "moc" | "project" | "task" | "decision" | "scene" | "log";
export type BrainRelationType =
  | "references"
  | "depends_on"
  | "contradicts"
  | "precedes"
  | "causes"
  | "improves";

export interface BrainFolderCount {
  path: string;
  count: number;
}

export interface BrainTagCount {
  tag: string;
  count: number;
}

export interface BrainProjectCount {
  project: string;
  count: number;
}

export interface BrainTreeSummary {
  folders: BrainFolderCount[];
  tags: BrainTagCount[];
  statuses: Record<string, number>;
  projects: BrainProjectCount[];
  notes_count: number;
  task_total: number;
  task_done: number;
  pending_patches: number;
  git_available: boolean;
  epistemic_statuses: EpistemicStatus[];
  note_types: BrainNoteType[];
  relation_types: BrainRelationType[];
}

export interface BrainNoteSummary {
  note_id: string;
  rel_path: string;
  folder: string;
  title: string;
  status: EpistemicStatus;
  note_type: BrainNoteType;
  tags: string[];
  date: string;
  order: number | null;
  kanban_column: string;
  project: string;
  pinned?: boolean;
  source_conversation_id: string;
  source_message_id: string;
  word_count: number;
  task_total: number;
  task_done: number;
  created_at: string;
  updated_at: string;
  snippet?: string;
  view_count?: number;
  last_viewed_at?: string;
  entropy_opacity?: number;
  cover_url?: string;
  media_status?: string;
  archived_at?: string;
  source_type?: string;
}

export interface BrainTaskItem {
  line_no: number;
  text: string;
  checked: boolean;
  due_date: string;
  priority: string;
}

export interface BrainOutgoingLink {
  target_raw: string;
  target_note_id: string | null;
  target_title: string;
  target_rel_path: string | null;
  target_status: EpistemicStatus | null;
  relation_type: BrainRelationType;
  alias: string;
  context: string;
  resolved: boolean;
}

export interface BrainBacklink {
  source_note_id: string;
  source_title: string;
  source_rel_path: string;
  source_status: EpistemicStatus;
  relation_type: BrainRelationType;
  alias: string;
  context: string;
}

export interface BrainNoteDetail extends BrainNoteSummary {
  frontmatter: Record<string, unknown>;
  body: string;
  raw_content: string;
  sha256: string;
  tasks: BrainTaskItem[];
  links: {
    outgoing: BrainOutgoingLink[];
    backlinks: BrainBacklink[];
  };
}

export interface BrainGitCommit {
  sha: string;
  short_sha: string;
  timestamp: string;
  author: string;
  message: string;
}

export interface BrainGraphNode {
  id: string;
  title: string;
  rel_path: string;
  folder: string;
  status: EpistemicStatus;
  note_type: BrainNoteType;
  project: string;
  tags: string[];
  is_center?: boolean;
}

export interface BrainGraphEdge {
  source: string;
  target: string;
  relation_type: BrainRelationType;
  alias: string;
}

export interface BrainGraphPayload {
  nodes: BrainGraphNode[];
  edges: BrainGraphEdge[];
}

export interface CreateNotePayload {
  title: string;
  folder?: string;
  body?: string;
  status?: EpistemicStatus;
  note_type?: BrainNoteType;
  tags?: string[];
  project?: string;
  date?: string;
  order?: number | null;
  kanban_column?: string;
  source_conversation_id?: string;
  source_message_id?: string;
}

export interface UpdateNotePayload {
  raw_content?: string;
  title?: string;
  body?: string;
  status?: EpistemicStatus;
  note_type?: BrainNoteType;
  tags?: string[];
  project?: string;
  date?: string;
  order?: number | null;
  kanban_column?: string;
  folder?: string;
  commit_message?: string;
}

async function brainRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    let detail = `Erreur HTTP ${res.status}`;
    try {
      const data = (await res.json()) as { detail?: string };
      if (data?.detail) detail = data.detail;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(detail);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

export function fetchBrainTree(signal?: AbortSignal): Promise<BrainTreeSummary> {
  return brainRequest<BrainTreeSummary>("/api/brain/tree", { signal });
}

export function fetchBrainNotes(
  params?: {
    folder?: string;
    tag?: string;
    status?: string;
    note_type?: string;
    project?: string;
    q?: string;
    limit?: number;
  },
  signal?: AbortSignal,
): Promise<{ notes: BrainNoteSummary[]; count: number }> {
  const qs = new URLSearchParams();
  if (params?.folder) qs.set("folder", params.folder);
  if (params?.tag) qs.set("tag", params.tag);
  if (params?.status) qs.set("status", params.status);
  if (params?.note_type) qs.set("note_type", params.note_type);
  if (params?.project) qs.set("project", params.project);
  if (params?.q) qs.set("q", params.q);
  if (params?.limit) qs.set("limit", String(params.limit));
  const query = qs.toString();
  return brainRequest<{ notes: BrainNoteSummary[]; count: number }>(
    query ? `/api/brain/notes?${query}` : "/api/brain/notes",
    { signal },
  );
}

export function fetchBrainNote(noteId: string, signal?: AbortSignal): Promise<BrainNoteDetail> {
  return brainRequest<BrainNoteDetail>(`/api/brain/notes/${encodeURIComponent(noteId)}`, { signal });
}

export function createBrainNote(payload: CreateNotePayload): Promise<BrainNoteDetail> {
  return brainRequest<BrainNoteDetail>("/api/brain/notes", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function captureBrainInbox(payload: {
  text: string;
  title?: string;
  tags?: string[];
  folder?: string;
}): Promise<BrainNoteDetail> {
  return brainRequest<BrainNoteDetail>("/api/brain/inbox", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateBrainNote(noteId: string, payload: UpdateNotePayload): Promise<BrainNoteDetail> {
  return brainRequest<BrainNoteDetail>(`/api/brain/notes/${encodeURIComponent(noteId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteBrainNote(noteId: string): Promise<void> {
  return brainRequest<void>(`/api/brain/notes/${encodeURIComponent(noteId)}`, {
    method: "DELETE",
  });
}

export function toggleBrainTask(noteId: string, lineNo: number): Promise<BrainNoteDetail> {
  return brainRequest<BrainNoteDetail>(`/api/brain/notes/${encodeURIComponent(noteId)}/tasks/toggle`, {
    method: "POST",
    body: JSON.stringify({ line_no: lineNo }),
  });
}

export function fetchBrainNoteHistory(
  noteId: string,
  signal?: AbortSignal,
): Promise<{ note_id: string; rel_path: string; commits: BrainGitCommit[] }> {
  return brainRequest<{ note_id: string; rel_path: string; commits: BrainGitCommit[] }>(
    `/api/brain/notes/${encodeURIComponent(noteId)}/history`,
    { signal },
  );
}

export function fetchBrainNoteCommitDiff(
  noteId: string,
  sha: string,
): Promise<{ note_id: string; sha: string; content: string; diff: string }> {
  return brainRequest<{ note_id: string; sha: string; content: string; diff: string }>(
    `/api/brain/notes/${encodeURIComponent(noteId)}/history/${encodeURIComponent(sha)}`,
  );
}

export function restoreBrainNoteCommit(noteId: string, sha: string): Promise<BrainNoteDetail> {
  return brainRequest<BrainNoteDetail>(`/api/brain/notes/${encodeURIComponent(noteId)}/restore`, {
    method: "POST",
    body: JSON.stringify({ sha }),
  });
}

export function fetchBrainGraph(
  params?: { center_note_id?: string; depth?: number; folder?: string; tag?: string },
  signal?: AbortSignal,
): Promise<BrainGraphPayload> {
  const qs = new URLSearchParams();
  if (params?.center_note_id) qs.set("center_note_id", params.center_note_id);
  if (params?.depth !== undefined) qs.set("depth", String(params.depth));
  if (params?.folder) qs.set("folder", params.folder);
  if (params?.tag) qs.set("tag", params.tag);
  const query = qs.toString();
  return brainRequest<BrainGraphPayload>(query ? `/api/brain/graph?${query}` : "/api/brain/graph", { signal });
}

export function reindexBrainVault(): Promise<{ indexed: number; removed: number; total: number }> {
  return brainRequest<{ indexed: number; removed: number; total: number }>("/api/brain/reindex", {
    method: "POST",
  });
}

export interface BrainQueryResult {
  mode: "TABLE" | "LIST" | "TASK";
  columns: string[];
  rows: Array<Record<string, unknown>>;
}

export interface BrainCalcRow {
  line: number;
  label: string;
  expression: string;
  value: number;
}

export interface BrainCalcResult {
  rows: BrainCalcRow[];
  variables: Record<string, number>;
}

export interface BrainCanvasNode {
  id: string;
  type: "text" | "file" | "link" | "group";
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  file?: string;
  note_id?: string;
  title?: string;
  url?: string;
  label?: string;
  color?: string;
}

export interface BrainCanvasEdge {
  id: string;
  fromNode: string;
  toNode: string;
  fromSide?: "top" | "right" | "bottom" | "left";
  toSide?: "top" | "right" | "bottom" | "left";
  label?: string;
  color?: string;
}

export interface BrainCanvasSummary {
  rel_path: string;
  title: string;
  nodes_count: number;
  edges_count: number;
  updated_at: number;
}

export interface BrainCanvasDetail {
  rel_path: string;
  title: string;
  nodes: BrainCanvasNode[];
  edges: BrainCanvasEdge[];
}

export interface BrainFileImportResult {
  note_id: string;
  rel_path: string;
  title: string;
  asset_path: string | null;
  asset_url?: string;
  extracted_chars: number;
}

export interface BrainZipImportResult {
  imported_notes: number;
  imported_canvases: number;
  imported_assets: number;
  total_notes: number;
}

export function runBrainQuery(dsl: string, signal?: AbortSignal): Promise<BrainQueryResult> {
  return brainRequest<BrainQueryResult>("/api/brain/query", {
    method: "POST",
    body: JSON.stringify({ dsl }),
    signal,
  });
}

export function runBrainCalc(script: string, signal?: AbortSignal): Promise<BrainCalcResult> {
  return brainRequest<BrainCalcResult>("/api/brain/calc", {
    method: "POST",
    body: JSON.stringify({ script }),
    signal,
  });
}

export function fetchBrainCanvases(signal?: AbortSignal): Promise<{ canvases: BrainCanvasSummary[]; count: number }> {
  return brainRequest<{ canvases: BrainCanvasSummary[]; count: number }>("/api/brain/canvases", { signal });
}

export function createBrainCanvas(title: string): Promise<BrainCanvasDetail> {
  return brainRequest<BrainCanvasDetail>("/api/brain/canvases", {
    method: "POST",
    body: JSON.stringify({ title }),
  });
}

export function fetchBrainCanvas(relPath: string, signal?: AbortSignal): Promise<BrainCanvasDetail> {
  return brainRequest<BrainCanvasDetail>(`/api/brain/canvases/detail?rel_path=${encodeURIComponent(relPath)}`, {
    signal,
  });
}

export function saveBrainCanvas(payload: {
  rel_path: string;
  nodes: BrainCanvasNode[];
  edges: BrainCanvasEdge[];
}): Promise<BrainCanvasDetail> {
  return brainRequest<BrainCanvasDetail>("/api/brain/canvases", {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteBrainCanvas(relPath: string): Promise<void> {
  return brainRequest<void>(`/api/brain/canvases?rel_path=${encodeURIComponent(relPath)}`, {
    method: "DELETE",
  });
}

export async function importBrainFile(file: File, folder = "Sources"): Promise<BrainFileImportResult> {
  const form = new FormData();
  form.append("file", file);
  form.append("folder", folder);
  const res = await fetch("/api/brain/import-file", {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    let detail = `Erreur import (${res.status})`;
    try {
      const data = (await res.json()) as { detail?: string };
      if (data?.detail) detail = data.detail;
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  return (await res.json()) as BrainFileImportResult;
}

export interface BrainAttachedDoc {
  filename: string;
  asset_path: string;
  asset_url: string;
  mime: string;
  extraction_method?: string;
  video_id?: string;
  status?: string;
  page_count?: number;
  summary_1l?: string;
  archived_at?: string;
}

export function attachBrainUrlToNote(
  noteId: string,
  url: string,
): Promise<{ note: BrainNoteDetail; attachment: BrainAttachedDoc; extracted_chars: number }> {
  return brainRequest(`/api/brain/notes/${encodeURIComponent(noteId)}/attach-url`, {
    method: "POST",
    body: JSON.stringify({ url }),
  });
}

export async function attachBrainFileToNote(
  noteId: string,
  file: File,
  appendOcr = true,
): Promise<{ note: BrainNoteDetail; attachment: BrainAttachedDoc; extracted_chars: number }> {
  const form = new FormData();
  form.append("file", file);
  form.append("append_ocr", appendOcr ? "true" : "false");
  const res = await fetch(`/api/brain/notes/${encodeURIComponent(noteId)}/attach`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    let detail = `Erreur pièce jointe (${res.status})`;
    try {
      const data = (await res.json()) as { detail?: string };
      if (data?.detail) detail = data.detail;
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  return (await res.json()) as { note: BrainNoteDetail; attachment: BrainAttachedDoc; extracted_chars: number };
}

export async function importBrainZip(file: File, folder = "Import"): Promise<BrainZipImportResult> {
  const form = new FormData();
  form.append("file", file);
  form.append("folder", folder);
  const res = await fetch("/api/brain/import-zip", {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    let detail = `Erreur import ZIP (${res.status})`;
    try {
      const data = (await res.json()) as { detail?: string };
      if (data?.detail) detail = data.detail;
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  return (await res.json()) as BrainZipImportResult;
}

export const BRAIN_EXPORT_ZIP_URL = "/api/brain/export-zip";

export interface BrainBriefing {
  date: string;
  overdue_tasks: Array<{
    note_id: string;
    note_title: string;
    line_no: number;
    text: string;
    due_date: string;
  }>;
  today_notes: Array<{ note_id: string; title: string; folder: string }>;
  reading_reminder: { note_id: string; title: string; folder: string; updated_at: string } | null;
}

export interface BrainDailyNoteDetail extends BrainNoteDetail {
  briefing: BrainBriefing;
}

export interface BrainTriageProposal {
  title: string;
  folder: string;
  category: string;
  tags: string[];
  date: string;
  properties: Record<string, unknown>;
  cleaned_body: string;
  ai_used: boolean;
}

export interface BrainFolderTable {
  folder: string;
  columns: string[];
  rows: Array<{
    note_id: string;
    title: string;
    folder: string;
    status: EpistemicStatus;
    date: string;
    kanban_column: string;
    project: string;
    pinned: boolean;
    task_total: number;
    task_done: number;
    updated_at: string;
    properties: Record<string, unknown>;
  }>;
  sort_by: string;
  sort_dir: "asc" | "desc";
}

export interface BrainSemanticHit {
  note_id: string;
  chunk_idx?: number;
  title: string;
  rel_path: string;
  folder: string;
  status: EpistemicStatus;
  date: string;
  heading?: string;
  anchor?: string;
  anchor_label?: string;
  score: number;
  passage: string;
}

export interface BrainConnections {
  similar: Array<{
    note_id: string;
    title: string;
    folder: string;
    status: EpistemicStatus;
    similarity: number;
    excerpt: string;
  }>;
  backlinks: BrainBacklink[];
  outgoing: BrainOutgoingLink[];
}

export function openOrCreateDailyNote(): Promise<BrainDailyNoteDetail> {
  return brainRequest<BrainDailyNoteDetail>("/api/brain/daily", { method: "POST" });
}

export function fetchBrainBriefing(signal?: AbortSignal): Promise<BrainBriefing> {
  return brainRequest<BrainBriefing>("/api/brain/briefing", { signal });
}

export function analyzeExpressCapture(payload: {
  text: string;
  auto_file?: boolean;
}): Promise<{ proposal: BrainTriageProposal; saved: { note_id: string; folder: string; title: string } | null }> {
  return brainRequest("/api/brain/capture-express", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function confirmExpressCapture(payload: {
  title: string;
  folder: string;
  body: string;
  tags: string[];
  date: string;
  category: string;
  properties: Record<string, unknown>;
}): Promise<{ note_id: string; rel_path: string; folder: string; title: string }> {
  return brainRequest("/api/brain/capture-express/confirm", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchBrainFolderTable(
  params?: { folder?: string; sort_by?: string; sort_dir?: "asc" | "desc" },
  signal?: AbortSignal,
): Promise<BrainFolderTable> {
  const qs = new URLSearchParams();
  if (params?.folder) qs.set("folder", params.folder);
  if (params?.sort_by) qs.set("sort_by", params.sort_by);
  if (params?.sort_dir) qs.set("sort_dir", params.sort_dir);
  const query = qs.toString();
  return brainRequest<BrainFolderTable>(query ? `/api/brain/folder-table?${query}` : "/api/brain/folder-table", {
    signal,
  });
}

export function runBrainFolderTableCommand(folder: string, command: string): Promise<BrainFolderTable> {
  return brainRequest<BrainFolderTable>("/api/brain/folder-table/command", {
    method: "POST",
    body: JSON.stringify({ folder, command }),
  });
}

export function patchBrainNoteProperty(noteId: string, field: string, value: unknown): Promise<void> {
  return brainRequest<void>(`/api/brain/notes/${encodeURIComponent(noteId)}/property`, {
    method: "PATCH",
    body: JSON.stringify({ field, value }),
  });
}

export function searchBrainSemantic(
  q: string,
  limit = 12,
  signal?: AbortSignal,
): Promise<{ query: string; results: BrainSemanticHit[]; count: number }> {
  const qs = new URLSearchParams({ q, limit: String(limit) });
  return brainRequest(`/api/brain/search?${qs.toString()}`, { signal });
}

export function fetchBrainConnections(noteId: string, signal?: AbortSignal): Promise<BrainConnections> {
  return brainRequest<BrainConnections>(`/api/brain/notes/${encodeURIComponent(noteId)}/connections`, { signal });
}

export function runBrainInlineAi(payload: {
  action: "fix" | "shorten" | "tasks" | "translate";
  text: string;
  target_lang?: string;
}): Promise<{ action: string; result: string; ai_used: boolean }> {
  return brainRequest("/api/brain/inline-ai", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function askBrainQuick(
  question: string,
): Promise<{ answer: string; sources: BrainSemanticHit[]; ai_used: boolean }> {
  return brainRequest("/api/brain/ask", {
    method: "POST",
    body: JSON.stringify({ question }),
  });
}

export function importSavedVideosToBrain(payload: {
  saved_video_ids: string[];
  target_note_id?: string | null;
  folder?: string;
  include_transcript?: boolean;
}): Promise<{ note: BrainNoteDetail; added_count: number }> {
  return brainRequest<{ note: BrainNoteDetail; added_count: number }>("/api/brain/from-saved-videos", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function transcribeVoiceBlob(blob: Blob): Promise<string> {
  const form = new FormData();
  form.append("file", blob, "memo.webm");
  const res = await fetch("/api/voice/transcribe", {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    throw new Error(`Transcription vocale indisponible (${res.status})`);
  }
  const data = (await res.json()) as { text?: string; transcript?: string };
  return (data.text ?? data.transcript ?? "").trim();
}

export interface BrainHtmlExportResult {
  title: string;
  filename: string;
  rel_path: string;
  html: string;
  ai_used: boolean;
  notes_count: number;
}

export function fetchBrainNoteHtml(
  noteId: string,
  signal?: AbortSignal,
): Promise<{ exists: boolean; title: string | null; filename: string | null; rel_path?: string; html: string | null }> {
  return brainRequest(`/api/brain/notes/${encodeURIComponent(noteId)}/html`, { signal });
}

export type BrainHtmlTheme = "editorial" | "dark" | "sepia" | "magazine" | "minimal";

export interface BrainHtmlFormatOptions {
  theme?: BrainHtmlTheme;
  length_pct?: number;
  include_toc?: boolean;
  include_callouts?: boolean;
  include_theme_toggle?: boolean;
}

export function formatBrainHtml(
  payload: {
    scope: "note" | "folder" | "all";
    note_id?: string | null;
    folder?: string;
  } & BrainHtmlFormatOptions,
): Promise<BrainHtmlExportResult> {
  return brainRequest<BrainHtmlExportResult>("/api/brain/format-html", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export interface BrainSuggestedLink {
  note_id: string;
  title: string;
  folder: string;
  relation_type: BrainRelationType;
  similarity_pct?: number;
  reason: string;
}

export interface BrainSuggestedMetadata {
  author?: string;
  source_date?: string;
  source_type?: string;
}

export interface BrainNoteAnalysis {
  note_id: string;
  suggested_title: string;
  suggested_folder: string;
  suggested_tags: string[];
  suggested_metadata?: BrainSuggestedMetadata;
  suggested_links: BrainSuggestedLink[];
  suggested_summary?: string;
  summary_pct?: number;
  existing_summary_pct?: number;
  use_para?: boolean;
  model: string;
  ai_used: boolean;
}

export function analyzeBrainNote(
  noteId: string,
  signal?: AbortSignal,
  options?: { summary_pct?: number; use_para?: boolean },
): Promise<BrainNoteAnalysis> {
  return brainRequest<BrainNoteAnalysis>(`/api/brain/notes/${encodeURIComponent(noteId)}/analyze`, {
    method: "POST",
    body: JSON.stringify({
      summary_pct: options?.summary_pct ?? 0,
      use_para: Boolean(options?.use_para),
    }),
    signal,
  });
}

export interface BrainJob {
  job_id: string;
  note_id: string;
  job_kind: string;
  status: "pending" | "running" | "done" | "failed";
  attempts: number;
  max_attempts: number;
  error_msg: string;
  created_at: string;
  updated_at: string;
  note_title: string;
  note_folder: string;
}

export interface BrainAsyncCaptureResponse {
  job_id: string;
  note_id: string;
  rel_path: string;
  folder: string;
  title: string;
  job_kind: string;
  status: "pending";
}

export function enqueueBrainAsyncCapture(payload: {
  text: string;
  is_voice_memo?: boolean;
  use_para?: boolean;
}): Promise<BrainAsyncCaptureResponse> {
  return brainRequest<BrainAsyncCaptureResponse>("/api/brain/capture-express/async", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchBrainJobs(
  limit = 25,
  signal?: AbortSignal,
): Promise<{ jobs: BrainJob[]; active_count: number }> {
  return brainRequest<{ jobs: BrainJob[]; active_count: number }>(`/api/brain/jobs?limit=${limit}`, { signal });
}

export function retryBrainJob(jobId: string): Promise<{ job_id: string; status: string }> {
  return brainRequest<{ job_id: string; status: string }>(
    `/api/brain/jobs/${encodeURIComponent(jobId)}/retry`,
    { method: "POST" },
  );
}

export interface BrainCrystallizePayload {
  content: string;
  question?: string;
  conversation_id?: string;
  conversation_title?: string;
  message_id?: string;
  model_name?: string;
  title?: string;
  folder?: string;
  tags?: string[];
  save?: boolean;
}

export interface BrainCrystallizeResult {
  saved: boolean;
  note_id?: string;
  rel_path?: string;
  folder: string;
  title: string;
  tags: string[];
  body: string;
  provenance: Record<string, string>;
  model?: string;
  ai_used?: boolean;
}

export function crystallizeChatToBrain(
  payload: BrainCrystallizePayload,
  signal?: AbortSignal,
): Promise<BrainCrystallizeResult> {
  return brainRequest<BrainCrystallizeResult>("/api/brain/crystallize", {
    method: "POST",
    body: JSON.stringify(payload),
    signal,
  });
}

export function resurfaceBrainPassage(
  noteId: string,
  passage: string,
  limit = 3,
  signal?: AbortSignal,
): Promise<{ hits: BrainSemanticHit[]; count: number }> {
  return brainRequest<{ hits: BrainSemanticHit[]; count: number }>("/api/brain/resurface", {
    method: "POST",
    body: JSON.stringify({ note_id: noteId, passage, limit }),
    signal,
  });
}

export interface BrainPatchItem {
  id: string;
  note_id: string;
  source_kind: string;
  title: string;
  rationale: string;
  diff_unified: string;
  status: string;
  created_at: string;
  note_title: string;
  note_folder: string;
}

export interface BrainOrphanItem {
  note_id: string;
  title: string;
  folder: string;
  updated_at: string;
  suggested_target: {
    note_id: string;
    title: string;
    similarity_pct: number;
  } | null;
}

export interface BrainGardenerState {
  patches: BrainPatchItem[];
  orphan_trio: BrainOrphanItem[];
  pending_count?: number;
  created_patches?: number;
}

export function fetchBrainGardener(signal?: AbortSignal): Promise<BrainGardenerState> {
  return brainRequest<BrainGardenerState>("/api/brain/gardener", { signal });
}

export function scanBrainGardener(compostDays = 180): Promise<BrainGardenerState> {
  return brainRequest<BrainGardenerState>(`/api/brain/gardener/scan?compost_days=${compostDays}`, {
    method: "POST",
  });
}

export function applyBrainPatch(patchId: string): Promise<{ patch_id: string; note_id: string; status: string }> {
  return brainRequest(`/api/brain/patches/${encodeURIComponent(patchId)}/apply`, {
    method: "POST",
  });
}

export function dismissBrainPatch(patchId: string): Promise<{ patch_id: string; status: string }> {
  return brainRequest(`/api/brain/patches/${encodeURIComponent(patchId)}/dismiss`, {
    method: "POST",
  });
}

export function mergeBrainOrphan(
  sourceNoteId: string,
  targetNoteId: string,
): Promise<{ target_note_id: string; source_note_id: string; target_title: string }> {
  return brainRequest("/api/brain/gardener/merge", {
    method: "POST",
    body: JSON.stringify({ source_note_id: sourceNoteId, target_note_id: targetNoteId }),
  });
}

export interface BrainSynthesisResult {
  note_id: string;
  rel_path: string;
  folder: string;
  title: string;
  sources_count: number;
  model: string;
  ai_used: boolean;
}

export function synthesizeBrainNotes(payload: {
  note_ids: string[];
  title?: string;
  folder?: string;
  topic_focus?: string;
}): Promise<BrainSynthesisResult> {
  return brainRequest<BrainSynthesisResult>("/api/brain/synthesize", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export interface BrainSrsCard {
  card_id: string;
  note_id: string;
  note_title: string;
  note_folder: string;
  kind: "qa" | "cloze";
  front: string;
  back: string;
  ease_factor: number;
  interval_days: number;
  repetitions: number;
  last_reviewed_at: string | null;
  next_review_at: string;
  is_due: boolean;
}

export interface BrainSrsStats {
  total_cards: number;
  due_cards: number;
  mastered_cards: number;
  notes_with_cards: number;
}

export interface BrainSrsListResponse {
  cards: BrainSrsCard[];
  stats: BrainSrsStats;
}

export function fetchBrainSrs(
  params?: { note_id?: string; due_only?: boolean },
  signal?: AbortSignal,
): Promise<BrainSrsListResponse> {
  const qs = new URLSearchParams();
  if (params?.note_id) qs.set("note_id", params.note_id);
  if (params?.due_only) qs.set("due_only", "true");
  const query = qs.toString();
  return brainRequest<BrainSrsListResponse>(query ? `/api/brain/srs?${query}` : "/api/brain/srs", { signal });
}

export function reviewBrainSrsCard(
  cardId: string,
  quality: number,
): Promise<{ card: BrainSrsCard; stats: BrainSrsStats }> {
  return brainRequest("/api/brain/srs/review", {
    method: "POST",
    body: JSON.stringify({ card_id: cardId, quality }),
  });
}

export function generateBrainNoteFlashcards(
  noteId: string,
  count = 5,
): Promise<{
  added_count: number;
  ai_used: boolean;
  cards: BrainSrsCard[];
  stats: BrainSrsStats;
  note: BrainNoteDetail;
}> {
  return brainRequest(`/api/brain/notes/${encodeURIComponent(noteId)}/flashcards`, {
    method: "POST",
    body: JSON.stringify({ count }),
  });
}

export interface BrainQuizQuestion {
  question: string;
  options: string[];
  correct_index: number;
  explanation: string;
  note_title: string;
}

export function generateBrainQuiz(payload?: {
  note_id?: string;
  count?: number;
}): Promise<{ questions: BrainQuizQuestion[]; ai_used: boolean }> {
  return brainRequest("/api/brain/srs/quiz", {
    method: "POST",
    body: JSON.stringify({ note_id: payload?.note_id ?? "", count: payload?.count ?? 4 }),
  });
}

export interface BrainPrerequisiteStep {
  step: number;
  level: number;
  note_id: string;
  title: string;
  folder: string;
  status: EpistemicStatus;
  prerequisites: Array<{ note_id: string; title: string }>;
  unlocks_count: number;
}

export interface BrainPrerequisiteRoadmap {
  steps: BrainPrerequisiteStep[];
  edges: Array<{ from: string; to: string; relation: string }>;
  has_cycle: boolean;
  total_linked: number;
}

export function fetchBrainPrerequisites(
  targetNoteId = "",
  signal?: AbortSignal,
): Promise<BrainPrerequisiteRoadmap> {
  const qs = targetNoteId ? `?target_note_id=${encodeURIComponent(targetNoteId)}` : "";
  return brainRequest<BrainPrerequisiteRoadmap>(`/api/brain/prerequisites${qs}`, { signal });
}

export interface BrainZoomThemeGroup {
  theme: string;
  summary: string;
  ideas: string[];
}

export interface BrainZoomIndexCard {
  number: number;
  theme: string;
  title: string;
  points: string[];
  takeaway: string;
}

export type BrainZoomResponse =
  | { kind: "key_ideas"; themes: BrainZoomThemeGroup[]; ai_used: boolean }
  | { kind: "index_cards"; cards: BrainZoomIndexCard[]; ai_used: boolean }
  | { kind: "three_lines"; lines: string[]; ai_used: boolean };

export function fetchBrainNoteZoom(
  noteId: string,
  kind: "key_ideas" | "index_cards" | "three_lines",
  options?: { refresh?: boolean; signal?: AbortSignal },
): Promise<BrainZoomResponse> {
  return brainRequest<BrainZoomResponse>(`/api/brain/notes/${encodeURIComponent(noteId)}/zoom`, {
    method: "POST",
    body: JSON.stringify({ kind, refresh: Boolean(options?.refresh) }),
    signal: options?.signal,
  });
}

export function fetchBrainNoteZoomSummary(
  noteId: string,
  signal?: AbortSignal,
): Promise<{ lines: string[]; ai_used: boolean }> {
  return brainRequest(`/api/brain/notes/${encodeURIComponent(noteId)}/zoom-summary`, {
    method: "POST",
    signal,
  });
}

export function patchBrainAttachmentStatus(
  noteId: string,
  assetUrl: string,
  status: "à voir" | "en cours" | "terminé",
): Promise<{ note_id: string; asset_url: string; status: string; note: BrainNoteDetail }> {
  return brainRequest(`/api/brain/notes/${encodeURIComponent(noteId)}/attachment-status`, {
    method: "PATCH",
    body: JSON.stringify({ asset_url: assetUrl, status }),
  });
}

export function extractBrainNoteDocs(activeNote: BrainNoteDetail | null): BrainAttachedDoc[] {
  if (!activeNote) return [];
  const list: BrainAttachedDoc[] = [];
  const seen = new Set<string>();
  const fm = activeNote.frontmatter ?? {};
  if (Array.isArray(fm.attachments)) {
    for (const item of fm.attachments) {
      if (item && typeof item === "object" && "asset_url" in item) {
        const rec = item as Record<string, unknown>;
        const url = String(rec.asset_url ?? "");
        if (url && !seen.has(url)) {
          seen.add(url);
          list.push({
            filename: String(rec.filename ?? "Document"),
            asset_path: String(rec.asset_path ?? ""),
            asset_url: url,
            mime: String(rec.mime ?? "application/octet-stream"),
            extraction_method: rec.extraction_method ? String(rec.extraction_method) : undefined,
            video_id: rec.video_id ? String(rec.video_id) : undefined,
            status: rec.status ? String(rec.status) : undefined,
            page_count: typeof rec.page_count === "number" ? rec.page_count : undefined,
            summary_1l: rec.summary_1l ? String(rec.summary_1l) : undefined,
            archived_at: rec.archived_at ? String(rec.archived_at) : undefined,
          });
        }
      }
    }
  }
  if (typeof fm.source_file === "string" && fm.source_file.trim()) {
    const assetName = fm.source_file.split("/").pop() ?? "";
    const url = `/api/brain/assets/${encodeURIComponent(assetName)}`;
    if (assetName && !seen.has(url)) {
      seen.add(url);
      list.push({
        filename: typeof fm.source_filename === "string" ? fm.source_filename : assetName,
        asset_path: fm.source_file,
        asset_url: url,
        mime: typeof fm.source_mime === "string" ? fm.source_mime : "application/pdf",
        extraction_method: typeof fm.extraction_method === "string" ? fm.extraction_method : undefined,
        page_count: typeof fm.page_count === "number" ? fm.page_count : undefined,
      });
    }
  }
  return list;
}

// ---------------------------------------------------------------------------
// Base de Connaissances & Enseignements classée par thèmes (à la demande)
// ---------------------------------------------------------------------------

export type BrainKnowledgeKind =
  | "enseignement"
  | "concept"
  | "principe"
  | "methode"
  | "chiffre_cle"
  | "attention";

export interface BrainKnowledgeItem {
  id: string;
  note_id: string;
  note_title: string;
  theme: string;
  kind: BrainKnowledgeKind | string;
  title: string;
  summary: string;
  application: string;
  quote: string;
  tags: string[];
  confidence: string;
  pinned: boolean;
  created_at: string;
  updated_at: string;
}

export interface BrainKnowledgeListResponse {
  items: BrainKnowledgeItem[];
  themes: Array<{ theme: string; count: number }>;
  kinds: Array<{ kind: string; count: number }>;
  total_count: number;
  pinned_count: number;
}

export interface BrainKnowledgeExtractResponse {
  extracted_count: number;
  notes_processed: number;
  ai_used: boolean;
  model: string;
  items: BrainKnowledgeItem[];
}

export function fetchBrainKnowledge(
  params: {
    theme?: string;
    kind?: string;
    q?: string;
    note_id?: string;
    pinned_only?: boolean;
  } = {},
  signal?: AbortSignal,
): Promise<BrainKnowledgeListResponse> {
  const qs = new URLSearchParams();
  if (params.theme) qs.set("theme", params.theme);
  if (params.kind) qs.set("kind", params.kind);
  if (params.q) qs.set("q", params.q);
  if (params.note_id) qs.set("note_id", params.note_id);
  if (params.pinned_only) qs.set("pinned_only", "true");
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return brainRequest<BrainKnowledgeListResponse>(`/api/brain/knowledge${suffix}`, { signal });
}

export function extractBrainKnowledge(payload: {
  note_id?: string;
  folder?: string;
  max_items_per_note?: number;
  replace_note_items?: boolean;
}): Promise<BrainKnowledgeExtractResponse> {
  return brainRequest<BrainKnowledgeExtractResponse>("/api/brain/knowledge/extract", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateBrainKnowledgeItem(
  itemId: string,
  payload: {
    pinned?: boolean;
    theme?: string;
    title?: string;
    summary?: string;
    application?: string;
  },
): Promise<{ item: BrainKnowledgeItem }> {
  return brainRequest<{ item: BrainKnowledgeItem }>(`/api/brain/knowledge/${encodeURIComponent(itemId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteBrainKnowledgeItem(itemId: string): Promise<{ deleted: boolean; id: string }> {
  return brainRequest<{ deleted: boolean; id: string }>(`/api/brain/knowledge/${encodeURIComponent(itemId)}`, {
    method: "DELETE",
  });
}
