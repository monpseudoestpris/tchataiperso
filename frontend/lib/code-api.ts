/**
 * Client API TypeScript strict du Studio Code (ADR-0015).
 * Requêtes same-origin (proxy Next `/api`) : le cookie de session est envoyé par défaut.
 */

export type CodeLevelId = "L1" | "L2" | "L3" | "L4" | "L5";
export type CodeExerciseKindId = "write" | "debug" | "fill" | "refactor";
export type CodeVerdict = "passed" | "partial" | "needs_work";

export interface CodeLevelSpec {
  id: CodeLevelId;
  label: string;
  short_label: string;
  description: string;
}

export interface CodeExerciseKindSpec {
  id: CodeExerciseKindId;
  label: string;
  short_label: string;
  description: string;
}

export type CodeTechCategory = "language" | "web" | "gaming" | "data" | "devops";

export interface CodeCategorySpec {
  id: CodeTechCategory;
  label: string;
}

export interface CodeTechSpec {
  id: string;
  name: string;
  category: CodeTechCategory;
  editor_lang: string;
  file_ext: string;
  badge: string;
  description: string;
  themes: string[];
}

export interface CodeCatalog {
  categories?: CodeCategorySpec[];
  levels: CodeLevelSpec[];
  exercise_kinds: CodeExerciseKindSpec[];
  techs: CodeTechSpec[];
}

export interface CodeProfile {
  id: string;
  tech_id: string;
  tech_label: string;
  editor_lang: string;
  bridge_tech: string;
  level: CodeLevelId;
  daily_goal_xp: number;
  xp_total: number;
  xp_today: number;
  streak_days: number;
  due_cards_count: number;
  total_cards_count: number;
  passed_exercises_count: number;
  total_exercises_count: number;
  created_at: string | null;
  updated_at: string | null;
}

export interface CodeTestCase {
  name: string;
  input: string;
  expected: string;
}

export interface CodeConceptCardInput {
  front: string;
  back: string;
  code_snippet: string;
}

export interface CodeCoachMessage {
  role: "user" | "assistant";
  content: string;
}

export interface CodeTestResult {
  name: string;
  passed: boolean;
  detail: string;
}

export interface CodeLineComment {
  line: number;
  severity: "error" | "warn" | "info";
  message: string;
}

export interface CodeReview {
  verdict: CodeVerdict;
  score_pct: number;
  summary: string;
  strengths: string[];
  improvements: string[];
  test_results: CodeTestResult[];
  line_comments: CodeLineComment[];
  suggested_cards: CodeConceptCardInput[];
}

export interface CodeSubmission {
  id: string;
  exercise_id: string;
  code: string;
  verdict: CodeVerdict;
  score_pct: number;
  review: CodeReview;
  created_at: string | null;
}

export interface CodeExercise {
  id: string;
  profile_id: string;
  kind: CodeExerciseKindId;
  theme_label: string;
  level: CodeLevelId;
  title: string;
  prompt_md: string;
  starter_code: string;
  draft_code: string;
  solution_code: string;
  hints: string[];
  tests: CodeTestCase[];
  key_concepts: CodeConceptCardInput[];
  coach_messages: CodeCoachMessage[];
  status: "todo" | "in_progress" | "passed";
  best_score_pct: number;
  attempts_count: number;
  latest_submission: CodeSubmission | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface CodeCard {
  id: string;
  profile_id: string;
  exercise_id: string | null;
  front: string;
  back: string;
  code_snippet: string;
  theme_label: string;
  ease_factor: number;
  interval_days: number;
  repetitions: number;
  next_review_at: string | null;
  last_reviewed_at: string | null;
}

export interface CodeLessonSection {
  heading: string;
  body_md: string;
  code_example: string;
}

export interface CodeLesson {
  id: string;
  profile_id: string;
  kind: "lesson" | "cheatsheet";
  theme_label: string;
  level: CodeLevelId;
  title: string;
  content: {
    title?: string;
    summary?: string;
    sections?: CodeLessonSection[];
    key_concepts?: CodeConceptCardInput[];
  };
  created_at: string | null;
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!resp.ok) {
    let detail = `Erreur HTTP ${resp.status}`;
    try {
      const body = (await resp.json()) as { detail?: string };
      if (body?.detail) detail = body.detail;
    } catch {
      // corps non-JSON
    }
    throw new Error(detail);
  }
  return (await resp.json()) as T;
}

export async function fetchCodeCatalog(): Promise<CodeCatalog> {
  return apiJson<CodeCatalog>("/api/code/catalog");
}

export async function fetchCodeProfiles(): Promise<CodeProfile[]> {
  const data = await apiJson<{ profiles: CodeProfile[] }>("/api/code/profiles");
  return data.profiles;
}

export async function upsertCodeProfile(payload: {
  tech_id: string;
  tech_label?: string;
  bridge_tech?: string;
  level: CodeLevelId;
  daily_goal_xp?: number;
}): Promise<CodeProfile> {
  const data = await apiJson<{ profile: CodeProfile }>("/api/code/profiles", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.profile;
}

export async function patchCodeProfile(
  profileId: string,
  payload: { level?: CodeLevelId; bridge_tech?: string; daily_goal_xp?: number }
): Promise<CodeProfile> {
  const data = await apiJson<{ profile: CodeProfile }>(`/api/code/profiles/${encodeURIComponent(profileId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
  return data.profile;
}

export async function deleteCodeProfile(profileId: string): Promise<void> {
  await apiJson<{ deleted: boolean }>(`/api/code/profiles/${encodeURIComponent(profileId)}`, {
    method: "DELETE",
  });
}

export async function fetchCodeExercises(profileId: string, limit = 25): Promise<CodeExercise[]> {
  const data = await apiJson<{ exercises: CodeExercise[] }>(
    `/api/code/profiles/${encodeURIComponent(profileId)}/exercises?limit=${limit}`
  );
  return data.exercises;
}

export async function generateCodeExercise(
  profileId: string,
  payload: { kind: CodeExerciseKindId; theme: string; level?: CodeLevelId }
): Promise<CodeExercise> {
  const data = await apiJson<{ exercise: CodeExercise }>(
    `/api/code/profiles/${encodeURIComponent(profileId)}/exercises/generate`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
  return data.exercise;
}

export async function saveCodeDraft(exerciseId: string, code: string): Promise<void> {
  await apiJson<{ saved: boolean }>(`/api/code/exercises/${encodeURIComponent(exerciseId)}/draft`, {
    method: "PATCH",
    body: JSON.stringify({ code }),
  });
}

export async function submitCodeExercise(
  exerciseId: string,
  code: string
): Promise<{ submission: CodeSubmission; exercise: CodeExercise; profile: CodeProfile }> {
  return apiJson<{ submission: CodeSubmission; exercise: CodeExercise; profile: CodeProfile }>(
    `/api/code/exercises/${encodeURIComponent(exerciseId)}/submit`,
    {
      method: "POST",
      body: JSON.stringify({ code }),
    }
  );
}

export async function askCodeCoach(
  exerciseId: string,
  question: string,
  code: string
): Promise<{ reply: string; coach_messages: CodeCoachMessage[] }> {
  return apiJson<{ reply: string; coach_messages: CodeCoachMessage[] }>(
    `/api/code/exercises/${encodeURIComponent(exerciseId)}/coach`,
    {
      method: "POST",
      body: JSON.stringify({ question, code }),
    }
  );
}

export async function fetchCodeDueCards(profileId: string, limit = 20): Promise<CodeCard[]> {
  const data = await apiJson<{ cards: CodeCard[] }>(
    `/api/code/profiles/${encodeURIComponent(profileId)}/cards/due?limit=${limit}`
  );
  return data.cards;
}

export async function addCodeCards(
  profileId: string,
  payload: { exercise_id?: string; theme_label?: string; cards: CodeConceptCardInput[] }
): Promise<{ added: number; profile: CodeProfile }> {
  return apiJson<{ added: number; profile: CodeProfile }>(
    `/api/code/profiles/${encodeURIComponent(profileId)}/cards`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export async function reviewCodeCard(
  cardId: string,
  quality: number
): Promise<{ card: CodeCard; profile: CodeProfile }> {
  return apiJson<{ card: CodeCard; profile: CodeProfile }>(
    `/api/code/cards/${encodeURIComponent(cardId)}/review`,
    {
      method: "POST",
      body: JSON.stringify({ quality }),
    }
  );
}

export async function fetchCodeLessons(profileId: string, limit = 25): Promise<CodeLesson[]> {
  const data = await apiJson<{ lessons: CodeLesson[] }>(
    `/api/code/profiles/${encodeURIComponent(profileId)}/lessons?limit=${limit}`
  );
  return data.lessons;
}

export async function generateCodeLesson(
  profileId: string,
  payload: { kind: "lesson" | "cheatsheet"; theme: string; level?: CodeLevelId }
): Promise<CodeLesson> {
  const data = await apiJson<{ lesson: CodeLesson }>(
    `/api/code/profiles/${encodeURIComponent(profileId)}/lessons/generate`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
  return data.lesson;
}
