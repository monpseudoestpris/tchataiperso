/**
 * Client API TypeScript strict du Studio Unifié « Cours & Révision » (ADR-0013).
 */

export interface CourseComment {
  id: string;
  author: string;
  text: string;
  page?: number | null;
  created_at: string;
}

export interface CourseBlock {
  id: string;
  type: "section" | "document" | "note";
  title: string;
  content_markdown: string;
  document_id?: string | null;
  comments: CourseComment[];
  collapsed?: boolean;
  updated_at?: string;
}

export interface CourseDocumentItem {
  id: string;
  course_id: string;
  blob_sha256: string | null;
  filename: string;
  mime_type: string;
  size_bytes: number;
  ocr_engine: string;
  ocr_text: string;
  ocr_pages: Array<{ index: number; markdown: string }>;
  description_markdown: string;
  comments: CourseComment[];
  position: number;
  is_deleted: boolean;
  deleted_at: string | null;
  created_at: string;
  raw_url: string;
}

import type { PresentationDetail } from "@/lib/api";

export interface CourseSummary {
  id: string;
  title: string;
  theme: string;
  subthemes: string[];
  class_level: string;
  description: string;
  source_kind: string;
  vertex_model_override: string;
  auto_model_last: string;
  blocks_count: number;
  docs_count: number;
  due_srs_count: number;
  is_deleted: boolean;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CourseDetail extends CourseSummary {
  blocks: CourseBlock[];
}

export interface CourseArtifactItem {
  id: string;
  course_id: string;
  kind: string;
  title: string;
  config: Record<string, unknown>;
  payload: Record<string, unknown>;
  score_pct: number | null;
  model_used: string;
  created_at: string;
  updated_at: string;
}

export interface CourseTutorMessage {
  role: "user" | "assistant";
  content: string;
  model_used?: string;
  created_at?: string;
  verdict?: "ok" | "repeat" | "prompt";
  score_pct?: number | null;
  current_topic?: string;
  validated_topic?: string;
  missing_points?: string[];
  question_style?: "precise" | "open";
  difficulty_level?: number;
  strictness_level?: number;
  action?: string;
}

export interface CourseTutorThreadItem {
  id: string;
  course_id: string;
  persona: string;
  messages: CourseTutorMessage[];
  model_used: string;
  created_at: string;
  updated_at: string;
}

export interface CourseSrsCardItem {
  id: string;
  course_id: string;
  course_title: string;
  front: string;
  back: string;
  source_kind: string;
  ease_factor: number;
  interval_days: number;
  repetitions: number;
  next_review_at: string;
  last_reviewed_at: string | null;
}

export interface ReciteLevelSpec {
  level: number;
  label: string;
  short: string;
}

export interface CourseMetaResponse {
  themes: string[];
  vertex_models: Array<{ id: string; label: string; profile: string }>;
  tutor_personas: Array<{ id: string; name: string; tagline: string }>;
  recite_difficulty_levels?: ReciteLevelSpec[];
  recite_strictness_levels?: ReciteLevelSpec[];
}

export interface CourseSearchResult {
  course_id: string;
  title: string;
  theme: string;
  class_level: string;
  created_at: string;
  docs_count: number;
  score: number;
  snippets: string[];
  reason: string;
}

export interface MindMapNode {
  label: string;
  summary?: string;
  children?: MindMapNode[];
}

export interface BlankPageEvaluation {
  score_pct: number;
  summary: string;
  mastered: string[];
  missed: Array<{ concept: string; detail: string }>;
  errors: Array<{ claim: string; correction: string }>;
  advice: string;
  srs_suggestions?: Array<{ front: string; back: string }>;
}

export function formatVertexModelShort(modelId: string | null | undefined): string {
  const raw = (modelId || "").trim();
  if (!raw) return "Vertex Auto";
  const withoutPrefix = raw.includes("/") ? raw.split("/").slice(1).join("/") : raw;
  return withoutPrefix
    .split("-")
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : part))
    .join(" ");
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "include", ...init });
  if (!res.ok) {
    let msg = `Erreur ${res.status}`;
    try {
      const err = (await res.json()) as { detail?: string };
      if (err?.detail) msg = err.detail;
    } catch {
      // ignore non-json error body
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export async function fetchCoursesMeta(): Promise<CourseMetaResponse> {
  return apiJson<CourseMetaResponse>("/api/courses/meta");
}

export async function fetchCoursesList(params?: {
  theme?: string;
  class_level?: string;
  include_deleted?: boolean;
}): Promise<{ courses: CourseSummary[]; trash_count: number; migrated_legacy_count: number }> {
  const sp = new URLSearchParams();
  if (params?.theme && params.theme !== "Tous") sp.set("theme", params.theme);
  if (params?.class_level) sp.set("class_level", params.class_level);
  if (params?.include_deleted) sp.set("include_deleted", "true");
  const qs = sp.toString();
  return apiJson(`/api/courses${qs ? `?${qs}` : ""}`);
}

export async function fetchCourseDetail(courseId: string): Promise<{
  course: CourseDetail;
  documents: CourseDocumentItem[];
  artifacts: CourseArtifactItem[];
  tutor_threads: CourseTutorThreadItem[];
}> {
  return apiJson(`/api/courses/${encodeURIComponent(courseId)}`);
}

export async function createCourseFromPayload(payload: {
  title: string;
  source_kind: string;
  source_text?: string;
  theme?: string;
  class_level?: string;
  fidelity?: "faithful" | "enriched";
  vertex_model_override?: string;
  saved_video_id?: string | null;
  visual_doc_id?: string | null;
  conversation_id?: string | null;
}): Promise<{ course: CourseSummary; routing_reason: string; model_used: string }> {
  return apiJson("/api/courses", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function createCourseFromUpload(formData: FormData): Promise<{
  course: CourseSummary;
  documents: CourseDocumentItem[];
  routing_reason: string;
  model_used: string;
}> {
  return apiJson("/api/courses/upload", { method: "POST", body: formData });
}

export async function updateCourse(
  courseId: string,
  payload: Partial<{
    title: string;
    theme: string;
    subthemes: string[];
    class_level: string;
    description: string;
    blocks: CourseBlock[];
    vertex_model_override: string;
  }>,
): Promise<{ course: CourseDetail }> {
  return apiJson(`/api/courses/${encodeURIComponent(courseId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function deleteCourse(courseId: string, permanent = false): Promise<{ deleted: boolean }> {
  return apiJson(`/api/courses/${encodeURIComponent(courseId)}${permanent ? "?permanent=true" : ""}`, {
    method: "DELETE",
  });
}

export async function restoreCourse(courseId: string): Promise<{ course: CourseSummary }> {
  return apiJson(`/api/courses/${encodeURIComponent(courseId)}/restore`, { method: "POST" });
}

export async function uploadCourseDocument(
  courseId: string,
  file: File,
  ocrMode = "auto",
  insertBlock = true,
): Promise<{ document: CourseDocumentItem; blocks: CourseBlock[] }> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("ocr_mode", ocrMode);
  fd.append("insert_block", insertBlock ? "true" : "false");
  return apiJson(`/api/courses/${encodeURIComponent(courseId)}/documents`, {
    method: "POST",
    body: fd,
  });
}

export async function patchCourseDocument(
  courseId: string,
  docId: string,
  payload: Partial<{
    filename: string;
    description_markdown: string;
    ocr_text: string;
    position: number;
    comments: CourseComment[];
    add_comment: string;
    add_comment_page: number | null;
  }>,
): Promise<{ document: CourseDocumentItem }> {
  return apiJson(`/api/courses/${encodeURIComponent(courseId)}/documents/${encodeURIComponent(docId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function deleteCourseDocument(courseId: string, docId: string): Promise<{ deleted: boolean; blocks: CourseBlock[] }> {
  return apiJson(`/api/courses/${encodeURIComponent(courseId)}/documents/${encodeURIComponent(docId)}`, {
    method: "DELETE",
  });
}

export async function restoreCourseDocument(courseId: string, docId: string): Promise<{ document: CourseDocumentItem; blocks: CourseBlock[] }> {
  return apiJson(`/api/courses/${encodeURIComponent(courseId)}/documents/${encodeURIComponent(docId)}/restore`, {
    method: "POST",
  });
}

export async function reocrCourseDocument(
  courseId: string,
  docId: string,
  ocrMode = "auto",
): Promise<{ document: CourseDocumentItem }> {
  return apiJson(
    `/api/courses/${encodeURIComponent(courseId)}/documents/${encodeURIComponent(docId)}/reocr?ocr_mode=${encodeURIComponent(ocrMode)}`,
    { method: "POST" },
  );
}

export async function generateCourseActivity(
  courseId: string,
  payload: {
    kind: string;
    count?: number;
    difficulty?: "easy" | "medium" | "hard";
    custom_prompt?: string;
    override_model?: string;
    add_to_srs?: boolean;
    append_to_artifact_id?: string | null;
  },
): Promise<{ artifact: CourseArtifactItem; routing_reason: string; srs_added: number }> {
  return apiJson(`/api/courses/${encodeURIComponent(courseId)}/activities`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function deleteCourseArtifact(courseId: string, artifactId: string): Promise<{ deleted: boolean }> {
  return apiJson(`/api/courses/${encodeURIComponent(courseId)}/artifacts/${encodeURIComponent(artifactId)}`, {
    method: "DELETE",
  });
}

export async function evaluateBlankPage(
  courseId: string,
  studentText: string,
  overrideModel = "",
): Promise<{ artifact: CourseArtifactItem; evaluation: BlankPageEvaluation; srs_added: number; routing_reason: string }> {
  return apiJson(`/api/courses/${encodeURIComponent(courseId)}/blank-page/evaluate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ student_text: studentText, override_model: overrideModel, add_missed_to_srs: true }),
  });
}

export async function evaluateErroneousText(
  courseId: string,
  artifactId: string,
  studentCorrection: string,
  overrideModel = "",
): Promise<{ evaluation: { score_pct: number; found: string[]; missed: string[]; feedback: string }; artifact: CourseArtifactItem }> {
  return apiJson(`/api/courses/${encodeURIComponent(courseId)}/erroneous-text/${encodeURIComponent(artifactId)}/evaluate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ student_correction: studentCorrection, override_model: overrideModel }),
  });
}

export async function evaluateQaAnswer(
  courseId: string,
  payload: { question: string; expected_answer: string; student_answer: string; override_model?: string },
): Promise<{ evaluation: { score_pct: number; feedback: string; missing_points: string[] } }> {
  return apiJson(`/api/courses/${encodeURIComponent(courseId)}/qa/evaluate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function sendTutorMessage(
  courseId: string,
  persona: string,
  message: string,
  overrideModel = "",
): Promise<{ thread: CourseTutorThreadItem; routing_reason: string }> {
  return apiJson(`/api/courses/${encodeURIComponent(courseId)}/tutors/${encodeURIComponent(persona)}/message`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, override_model: overrideModel }),
  });
}

export async function resetTutorThread(courseId: string, persona: string): Promise<{ reset: boolean }> {
  return apiJson(`/api/courses/${encodeURIComponent(courseId)}/tutors/${encodeURIComponent(persona)}`, {
    method: "DELETE",
  });
}

export async function sendReciteTurn(
  courseId: string,
  payload: {
    message?: string;
    action: "start" | "answer" | "hint" | "skip";
    difficulty_level: number;
    strictness_level: number;
    override_model?: string;
  },
): Promise<{
  thread: CourseTutorThreadItem;
  verdict: "ok" | "repeat" | "prompt";
  score_pct: number | null;
  current_topic: string;
  validated_topics: string[];
  missing_points: string[];
  question_style?: "precise" | "open";
  routing_reason: string;
}> {
  return apiJson(`/api/courses/${encodeURIComponent(courseId)}/recite`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: payload.message ?? "",
      action: payload.action,
      difficulty_level: payload.difficulty_level,
      strictness_level: payload.strictness_level,
      override_model: payload.override_model ?? "",
    }),
  });
}

export async function resetReciteSession(courseId: string): Promise<{ reset: boolean }> {
  return apiJson(`/api/courses/${encodeURIComponent(courseId)}/recite`, {
    method: "DELETE",
  });
}

export async function fetchDueSrsCards(courseId?: string): Promise<{ cards: CourseSrsCardItem[] }> {
  const qs = courseId ? `?course_id=${encodeURIComponent(courseId)}` : "";
  return apiJson(`/api/courses/srs/due${qs}`);
}

export async function reviewSrsCard(cardId: string, quality: number): Promise<{ card: CourseSrsCardItem }> {
  return apiJson(`/api/courses/srs/${encodeURIComponent(cardId)}/review`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ quality }),
  });
}

export async function searchCourses(payload: {
  query: string;
  theme?: string;
  class_level?: string;
}): Promise<{ query: string; results: CourseSearchResult[]; semantic_used: boolean }> {
  return apiJson("/api/courses/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function runCrossCourseRevision(payload: {
  course_ids: string[];
  query: string;
  kind: string;
  count?: number;
  difficulty?: "easy" | "medium" | "hard";
  persona?: string;
  user_message?: string;
}): Promise<{
  context: { title: string; theme: string; course_count: number; course_titles?: string[] };
  kind: string;
  result: Record<string, unknown>;
}> {
  return apiJson("/api/courses/cross-revision", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function createSlidesFromCourse(
  courseId: string,
  payload: {
    mode: "text_only" | "visual_images";
    deck_format?: "presenter" | "detailed";
    prompt: string;
    length_preset?: "short" | "standard" | "long";
    style_preset?: string;
    custom_style?: string;
    image_model?: string;
  },
): Promise<{
  presentation_id: string;
  presentation?: PresentationDetail | null;
  render_mode: string;
  mode: string;
  artifact: CourseArtifactItem;
  routing_reason: string;
}> {
  return apiJson(`/api/courses/${encodeURIComponent(courseId)}/slides`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function fetchCourseSuperHtml(
  courseId: string,
  options: Record<string, boolean>,
): Promise<string> {
  const res = await fetch(`/api/courses/${encodeURIComponent(courseId)}/super-html`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(options),
  });
  if (!res.ok) throw new Error(`Erreur export Super HTML (${res.status})`);
  return res.text();
}
