/**
 * Client API TypeScript strict du Studio Création Littéraire (`/api/writing/*`).
 * Propage automatiquement `X-Clair-Offline: 1` via `withOfflineHeader`.
 */

import { withOfflineHeader } from "./offline-mode-store";

export type WritingProjectKind = "book" | "short";
export type WritingProjectStatus = "planning" | "drafting" | "revising" | "finished";
export type WritingChapterStatus = "planned" | "drafting" | "revising" | "done";
export type WritingNoteCategory = "character" | "place" | "plot" | "research" | "lexicon" | "other";
export type WritingAuthorLevel = "beginner" | "novice" | "intermediate" | "advanced" | "confirmed";
export type WritingReviewFocus = "global" | "rhythm" | "style" | "dialogue" | "show_dont_tell" | "spelling";
export type WritingProfessorTone = "benevolent" | "strict" | "creative";
export type WritingAutoStoryType = "rpg_scenario" | "investigation" | "short_story" | "tale" | "custom";
export type WritingAutoStep = "outline" | "characters" | "npcs" | "locations" | "items" | "events" | "scenario" | "pitch";

export interface WritingChapter {
  id: string;
  project_id: string;
  position: number;
  title: string;
  summary: string;
  status: WritingChapterStatus;
  target_word_count: number;
  word_count: number;
  content_json?: Record<string, unknown>;
  content_html?: string;
  content_text?: string;
  created_at: string;
  updated_at: string;
}

export interface WritingNote {
  id: string;
  project_id: string;
  category: WritingNoteCategory;
  title: string;
  content_md: string;
  created_at: string;
  updated_at: string;
}

export interface WritingAnnotation {
  quote: string;
  category: string;
  severity: string;
  comment: string;
  suggestion: string;
}

export interface WritingReviewMessage {
  role: "user" | "assistant";
  content: string;
  created_at?: string;
}

export interface WritingReview {
  id: string;
  project_id: string;
  chapter_id: string | null;
  reviewer_kind: "editor" | "writer";
  reviewer_id: string;
  reviewer_name: string;
  focus: string;
  selected_excerpt: string;
  summary_md: string;
  annotations: WritingAnnotation[];
  messages: WritingReviewMessage[];
  model_used: string;
  created_at: string;
  updated_at: string;
}

export interface WritingProjectSummary {
  id: string;
  kind: WritingProjectKind;
  title: string;
  subtitle: string;
  genre: string;
  synopsis: string;
  target_word_count: number;
  status: WritingProjectStatus;
  settings: Record<string, unknown>;
  chapters_count: number;
  total_words: number;
  created_at: string;
  updated_at: string;
}

export interface WritingProjectDetail extends WritingProjectSummary {
  chapters: WritingChapter[];
  notes: WritingNote[];
  reviews: WritingReview[];
}

export interface WritingSnapshot {
  id: string;
  label: string;
  created_at: string;
  total_words: number;
  chapters_count: number;
}

export interface WritingWriter {
  id: string;
  raw_id?: string;
  is_custom: boolean;
  name: string;
  tagline: string;
  genres: string[];
  avatar_initials: string;
  accent_color: string;
  style_focus: string;
  priorities: string[];
  voice_instructions: string;
}

export interface WritingLexiconResult {
  mode: "synonyms" | "lexicon";
  query: string;
  model_used: string;
  groups?: { register: string; items: string[] }[];
  antonyms?: string[];
  categories?: { name: string; items: string[] }[];
  usage_tip: string;
}

export interface WritingAuthorProfile {
  author_level: WritingAuthorLevel;
  author_level_label: string;
  preferred_genres: string[];
  writing_goals: string;
  strengths: string[];
  recurring_tics: string[];
  completed_count: number;
  history: { workshop_id: string; title: string; category: string; date: string }[];
  levels_catalog: { id: WritingAuthorLevel; label: string; description: string }[];
}

export interface WritingStudent {
  id: string;
  name: string;
  age: number;
  background: string;
  personality: string;
  literary_taste: string;
  speech_tics: string;
  avatar_color: string;
}

export interface WritingWorkshop {
  id: string;
  title: string;
  category: string;
  technique: string;
  professor_tone: WritingProfessorTone;
  prompt_md: string;
  target_words: number;
  status: string;
  students: WritingStudent[];
  v1_html: string;
  v1_text: string;
  v2_html: string;
  v2_text: string;
  student_comments: {
    student_id: string;
    student_name: string;
    avatar_color: string;
    comment: string;
    favorite_line: string;
    model_used?: string;
  }[];
  student_drafts: {
    student_id: string;
    student_name: string;
    avatar_color: string;
    approach_note: string;
    excerpt: string;
    model_used?: string;
  }[];
  professor_v1: {
    summary_md?: string;
    strengths?: string[];
    improvements?: string[];
    rewrite_mission?: string;
    annotations?: { quote: string; comment: string; suggestion?: string }[];
    model_used?: string;
  };
  professor_v2: {
    summary_md?: string;
    progress_highlights?: string[];
    next_exercise_suggestion?: string;
    model_used?: string;
  };
  writer_guest: {
    writer_id?: string;
    writer_name?: string;
    comment_md?: string;
    model_used?: string;
  };
  discussion: {
    role: "user" | "assistant";
    speaker: string;
    target: string;
    content: string;
    model_used?: string;
    created_at?: string;
  }[];
  created_at: string;
  updated_at: string;
}

export interface WritingWorkshopCatalogExercise {
  id: string;
  num?: number;
  level?: number;
  category: string;
  title: string;
  technique: string;
  target_words: number;
  prompt_md: string;
}

export interface WritingSuggestedExercise {
  title: string;
  category: string;
  technique: string;
  level: number;
  target_words: number;
  starter_sentence?: string;
  example_md?: string;
  prompt_md: string;
  inspired_by: { num: number; title: string; level: number };
  model_used: string;
}

export interface WritingStyleAuthor {
  id: string;
  name: string;
  genre: string;
  signature: string;
}

export interface WritingAutoStory {
  id: string;
  story_type: WritingAutoStoryType;
  story_type_label: string;
  title: string;
  brief_md: string;
  universe_md: string;
  tone: string;
  art_style: string;
  style_author: string;
  outline_md: string;
  outline_validated: boolean;
  pitch_md: string;
  characters: Record<string, string>[];
  npcs: Record<string, string>[];
  locations: Record<string, string>[];
  items: Record<string, string>[];
  events: Record<string, string>[];
  scenario_sections: { id?: string; title: string; content_md: string; image_prompt?: string }[];
  images: {
    slot_id: string;
    target_kind: string;
    title: string;
    prompt: string;
    filename: string;
    url: string;
    model_used: string;
    created_at: string;
  }[];
  revisions_history: { step: string; instruction: string; model_used: string; created_at: string }[];
  linked_project_id: string | null;
  created_at: string;
  updated_at: string;
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = withOfflineHeader({
    "Content-Type": "application/json",
    ...(init?.headers ?? {}),
  });
  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    let msg = `Erreur HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (typeof data?.detail === "string") msg = data.detail;
      else if (data?.detail?.message) msg = data.detail.message;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export const writingApi = {
  getVaultStatus: () => apiJson<{ vault_dir: string; exists: boolean; projects_count: number }>("/api/writing/vault/status"),
  getProfile: () => apiJson<WritingAuthorProfile>("/api/writing/profile"),
  updateProfile: (body: { author_level?: WritingAuthorLevel; preferred_genres?: string[]; writing_goals?: string }) =>
    apiJson<WritingAuthorProfile>("/api/writing/profile", { method: "PATCH", body: JSON.stringify(body) }),

  listProjects: () => apiJson<{ projects: WritingProjectSummary[] }>("/api/writing/projects"),
  getProject: (id: string) => apiJson<WritingProjectDetail>(`/api/writing/projects/${id}`),
  createProject: (body: {
    title: string;
    kind?: WritingProjectKind;
    subtitle?: string;
    genre?: string;
    synopsis?: string;
    target_word_count?: number;
    initial_chapters?: string[];
  }) => apiJson<WritingProjectDetail>("/api/writing/projects", { method: "POST", body: JSON.stringify(body) }),
  updateProject: (id: string, body: Partial<{ title: string; subtitle: string; genre: string; synopsis: string; target_word_count: number; status: WritingProjectStatus }>) =>
    apiJson<WritingProjectDetail>(`/api/writing/projects/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteProject: (id: string) => apiJson<{ deleted: boolean }>(`/api/writing/projects/${id}`, { method: "DELETE" }),

  createChapter: (projectId: string, body: { title: string; summary?: string; status?: WritingChapterStatus; target_word_count?: number }) =>
    apiJson<WritingChapter>(`/api/writing/projects/${projectId}/chapters`, { method: "POST", body: JSON.stringify(body) }),
  updateChapter: (
    chapterId: string,
    body: Partial<{
      title: string;
      summary: string;
      status: WritingChapterStatus;
      target_word_count: number;
      content_json: Record<string, unknown>;
      content_html: string;
      content_text: string;
    }>,
  ) => apiJson<WritingChapter>(`/api/writing/chapters/${chapterId}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteChapter: (chapterId: string) => apiJson<{ deleted: boolean }>(`/api/writing/chapters/${chapterId}`, { method: "DELETE" }),
  reorderChapters: (projectId: string, chapterIds: string[]) =>
    apiJson<{ chapters: WritingChapter[] }>(`/api/writing/projects/${projectId}/chapters/reorder`, {
      method: "POST",
      body: JSON.stringify({ chapter_ids: chapterIds }),
    }),

  createNote: (projectId: string, body: { category: WritingNoteCategory; title: string; content_md: string }) =>
    apiJson<WritingNote>(`/api/writing/projects/${projectId}/notes`, { method: "POST", body: JSON.stringify(body) }),
  updateNote: (noteId: string, body: Partial<{ category: WritingNoteCategory; title: string; content_md: string }>) =>
    apiJson<WritingNote>(`/api/writing/notes/${noteId}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteNote: (noteId: string) => apiJson<{ deleted: boolean }>(`/api/writing/notes/${noteId}`, { method: "DELETE" }),

  listSnapshots: (projectId: string) => apiJson<{ snapshots: WritingSnapshot[] }>(`/api/writing/projects/${projectId}/snapshots`),
  createSnapshot: (projectId: string, label: string) =>
    apiJson<WritingSnapshot>(`/api/writing/projects/${projectId}/snapshots`, { method: "POST", body: JSON.stringify({ label }) }),
  exportUrl: (projectId: string, format: "docx" | "md" | "txt" | "html") =>
    `/api/writing/projects/${projectId}/export?format=${format}`,

  listWriters: () => apiJson<{ writers: WritingWriter[] }>("/api/writing/writers"),
  createCustomWriter: (body: { name: string; tagline?: string; style_focus?: string; voice_instructions?: string; priorities?: string[] }) =>
    apiJson<WritingWriter>("/api/writing/writers/custom", { method: "POST", body: JSON.stringify(body) }),
  deleteCustomWriter: (writerId: string) =>
    apiJson<{ deleted: boolean }>(`/api/writing/writers/custom/${encodeURIComponent(writerId)}`, { method: "DELETE" }),

  runReview: (
    projectId: string,
    body: {
      chapter_id?: string | null;
      selected_excerpt?: string;
      reviewer_kind?: "editor" | "writer";
      writer_id?: string | null;
      focus?: WritingReviewFocus;
      include_universe_notes?: boolean;
    },
  ) => apiJson<WritingReview>(`/api/writing/projects/${projectId}/review`, { method: "POST", body: JSON.stringify(body) }),
  replyReview: (reviewId: string, message: string) =>
    apiJson<WritingReview>(`/api/writing/reviews/${reviewId}/reply`, { method: "POST", body: JSON.stringify({ message }) }),

  queryLexicon: (body: { mode: "synonyms" | "lexicon"; query: string; context_sentence?: string }) =>
    apiJson<WritingLexiconResult>("/api/writing/lexicon", { method: "POST", body: JSON.stringify(body) }),

  getWorkshopCatalog: () =>
    apiJson<{
      exercises: WritingWorkshopCatalogExercise[];
      levels?: { level: number; label: string; objective: string }[];
      professor_tones: { id: WritingProfessorTone; label: string }[];
      progress: WritingAuthorProfile;
    }>("/api/writing/workshops/catalog"),
  suggestWorkshopExercise: (body: { level_filter?: number | null; theme_hint?: string }) =>
    apiJson<WritingSuggestedExercise>("/api/writing/workshops/suggest", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  listWorkshops: () => apiJson<{ workshops: WritingWorkshop[] }>("/api/writing/workshops"),
  createWorkshop: (body: {
    catalog_id?: string | null;
    custom_topic?: string;
    professor_tone?: WritingProfessorTone;
    student_count?: number;
    reuse_students_from_id?: string | null;
    custom_title?: string;
    custom_category?: string;
    custom_technique?: string;
    custom_prompt_md?: string;
    target_words_override?: number;
  }) => apiJson<WritingWorkshop>("/api/writing/workshops", { method: "POST", body: JSON.stringify(body) }),
  deleteWorkshop: (id: string) => apiJson<{ deleted: boolean }>(`/api/writing/workshops/${id}`, { method: "DELETE" }),
  rerollStudents: (id: string, count = 4) =>
    apiJson<WritingWorkshop>(`/api/writing/workshops/${id}/reroll-students`, { method: "POST", body: JSON.stringify({ count }) }),
  saveWorkshopDraft: (id: string, body: { version: "v1" | "v2"; content_html: string; content_text: string }) =>
    apiJson<WritingWorkshop>(`/api/writing/workshops/${id}/draft`, { method: "PATCH", body: JSON.stringify(body) }),
  submitWorkshop: (id: string, version: "v1" | "v2") =>
    apiJson<WritingWorkshop>(`/api/writing/workshops/${id}/submit`, { method: "POST", body: JSON.stringify({ version }) }),
  generateStudentDrafts: (id: string) =>
    apiJson<WritingWorkshop>(`/api/writing/workshops/${id}/student-drafts`, { method: "POST" }),
  discussWorkshop: (id: string, target: string, message: string) =>
    apiJson<WritingWorkshop>(`/api/writing/workshops/${id}/discuss`, { method: "POST", body: JSON.stringify({ target, message }) }),
  inviteWriterToWorkshop: (id: string, writerId: string) =>
    apiJson<WritingWorkshop>(`/api/writing/workshops/${id}/invite-writer`, { method: "POST", body: JSON.stringify({ writer_id: writerId }) }),

  listStyleAuthors: () =>
    apiJson<{ authors: WritingStyleAuthor[]; story_types: { id: WritingAutoStoryType; label: string }[] }>(
      "/api/writing/auto-stories/style-authors",
    ),
  listAutoStories: () => apiJson<{ stories: WritingAutoStory[] }>("/api/writing/auto-stories"),
  createAutoStory: (body: {
    title: string;
    story_type: WritingAutoStoryType;
    brief_md: string;
    universe_md: string;
    tone: string;
    art_style: string;
    style_author: string;
  }) => apiJson<WritingAutoStory>("/api/writing/auto-stories", { method: "POST", body: JSON.stringify(body) }),
  updateAutoStory: (id: string, body: Record<string, unknown>) =>
    apiJson<WritingAutoStory>(`/api/writing/auto-stories/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteAutoStory: (id: string) => apiJson<{ deleted: boolean }>(`/api/writing/auto-stories/${id}`, { method: "DELETE" }),
  generateAutoStep: (id: string, step: WritingAutoStep, instruction = "") =>
    apiJson<WritingAutoStory>(`/api/writing/auto-stories/${id}/generate-step`, {
      method: "POST",
      body: JSON.stringify({ step, instruction }),
    }),
  generateAutoImage: (
    id: string,
    body: { slot_id: string; target_kind: "cover" | "character" | "npc" | "location" | "item" | "scene"; title: string; prompt: string; aspect_ratio?: string },
  ) => apiJson<WritingAutoStory>(`/api/writing/auto-stories/${id}/generate-image`, { method: "POST", body: JSON.stringify(body) }),
  convertAutoStoryToProject: (id: string) =>
    apiJson<WritingProjectDetail>(`/api/writing/auto-stories/${id}/to-project`, { method: "POST" }),
};
