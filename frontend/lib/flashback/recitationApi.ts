export type RecitationAction = "start" | "answer" | "hint" | "skip";
export type RecitationVerdict = "ok" | "partial" | "miss";

export interface RecitationLevelMetaDto {
  level: number;
  label: string;
  short: string;
  prompt: string;
}

export interface RecitationMetaDto {
  difficulty_levels: RecitationLevelMetaDto[];
  strictness_levels: RecitationLevelMetaDto[];
}

export interface RecitationSuggestedFlashcardDto {
  front: string;
  back: string;
}

export interface RecitationStatsDto {
  turns_count: number;
  ok_count: number;
  partial_count: number;
  miss_count: number;
  last_verdict: RecitationVerdict | null;
  current_topic: string;
  validated_topics: string[];
}

export interface RecitationMessageDto {
  id: string;
  role: "user" | "assistant";
  action: RecitationAction;
  content: string;
  verdict?: RecitationVerdict | null;
  score_0_100?: number | null;
  missing_points?: string[];
  suggested_flashcard?: RecitationSuggestedFlashcardDto | null;
  next_question?: string;
  current_topic?: string;
  difficulty_level: number;
  strictness_level: number;
  created_at: string;
}

export interface RecitationSessionDto {
  id: string;
  theme_id: string;
  course_id: string | null;
  difficulty_level: number;
  strictness_level: number;
  stats: RecitationStatsDto;
  model_id: string;
  created_at: string;
  updated_at: string;
  messages?: RecitationMessageDto[];
}

export interface RecitationTurnResultDto {
  session_id: string;
  theme_id: string;
  course_id: string | null;
  action: RecitationAction;
  difficulty_level: number;
  strictness_level: number;
  verdict: RecitationVerdict | null;
  score_0_100: number | null;
  teacher_reply: string;
  missing_points: string[];
  suggested_flashcard: RecitationSuggestedFlashcardDto | null;
  next_question: string;
  current_topic: string;
  stats: RecitationStatsDto;
  model_used: string;
  session: RecitationSessionDto;
}

export interface CreatedRecitationFlashcardDto {
  id: string;
  theme_id: string;
  course_id: string | null;
  front_markdown: string;
  back_markdown: string;
  state: string;
}

async function readErrorDetail(resp: Response, fallback: string): Promise<string> {
  try {
    const body = (await resp.json()) as { detail?: string };
    if (typeof body.detail === "string" && body.detail.trim()) {
      return body.detail.trim();
    }
  } catch {
    // Ignorer corps non-JSON
  }
  return `${fallback} (HTTP ${resp.status}).`;
}

export async function fetchRecitationMeta(): Promise<RecitationMetaDto> {
  const resp = await fetch("/api/flashback/recitation/meta");
  if (!resp.ok) {
    throw new Error(await readErrorDetail(resp, "Impossible de charger les niveaux de récitation"));
  }
  return (await resp.json()) as RecitationMetaDto;
}

export async function listRecitationSessions(
  themeId: string,
  courseId?: string | null,
): Promise<RecitationSessionDto[]> {
  const qs = courseId ? `?course_id=${encodeURIComponent(courseId)}` : "";
  const resp = await fetch(`/api/flashback/recitation/themes/${encodeURIComponent(themeId)}/sessions${qs}`);
  if (!resp.ok) {
    throw new Error(await readErrorDetail(resp, "Impossible de lister les sessions de récitation"));
  }
  const data = (await resp.json()) as { sessions?: RecitationSessionDto[] };
  return data.sessions ?? [];
}

export async function fetchRecitationSession(sessionId: string): Promise<RecitationSessionDto> {
  const resp = await fetch(`/api/flashback/recitation/sessions/${encodeURIComponent(sessionId)}`);
  if (!resp.ok) {
    throw new Error(await readErrorDetail(resp, "Session de récitation introuvable"));
  }
  return (await resp.json()) as RecitationSessionDto;
}

export async function runRecitationTurn(params: {
  themeId: string;
  sessionId?: string | null;
  courseId?: string | null;
  action: RecitationAction;
  userAnswer?: string;
  difficultyLevel: number;
  strictnessLevel: number;
}): Promise<RecitationTurnResultDto> {
  const resp = await fetch(`/api/flashback/recitation/themes/${encodeURIComponent(params.themeId)}/turn`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      session_id: params.sessionId ?? null,
      course_id: params.courseId ?? null,
      action: params.action,
      user_answer: params.userAnswer ?? "",
      difficulty_level: params.difficultyLevel,
      strictness_level: params.strictnessLevel,
    }),
  });
  if (!resp.ok) {
    throw new Error(await readErrorDetail(resp, "Échec du tour de récitation"));
  }
  return (await resp.json()) as RecitationTurnResultDto;
}

export async function createFlashcardFromRecitationSession(params: {
  sessionId: string;
  frontMarkdown?: string | null;
  backMarkdown?: string | null;
}): Promise<CreatedRecitationFlashcardDto> {
  const resp = await fetch(
    `/api/flashback/recitation/sessions/${encodeURIComponent(params.sessionId)}/flashcard`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        front_markdown: params.frontMarkdown ?? null,
        back_markdown: params.backMarkdown ?? null,
      }),
    },
  );
  if (!resp.ok) {
    throw new Error(await readErrorDetail(resp, "Impossible de créer la flashcard FSRS"));
  }
  return (await resp.json()) as CreatedRecitationFlashcardDto;
}

export async function deleteRecitationSession(sessionId: string): Promise<void> {
  const resp = await fetch(`/api/flashback/recitation/sessions/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
  });
  if (!resp.ok && resp.status !== 404) {
    throw new Error(await readErrorDetail(resp, "Impossible de supprimer la session de récitation"));
  }
}
