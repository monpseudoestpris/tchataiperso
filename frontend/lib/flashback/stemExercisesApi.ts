export type StemDiscipline =
  | "math"
  | "physics"
  | "svt"
  | "technology"
  | "history_geo"
  | "languages";

export const STEM_DISCIPLINE_OPTIONS: ReadonlyArray<{
  id: StemDiscipline;
  label: string;
}> = [
  { id: "math", label: "Mathématiques" },
  { id: "physics", label: "Physique-Chimie" },
  { id: "svt", label: "SVT" },
  { id: "technology", label: "Technologie" },
  { id: "history_geo", label: "Histoire-Géo" },
  { id: "languages", label: "Langues" },
];

export function defaultVisualsForDiscipline(discipline: StemDiscipline): StemVisualType[] {
  switch (discipline) {
    case "math":
      return ["plot", "variation"];
    case "physics":
      return ["mechanics", "circuit"];
    case "svt":
      return ["plot", "stats"];
    case "technology":
      return ["circuit", "graph"];
    case "history_geo":
      return ["stats", "graph"];
    case "languages":
      return [];
  }
}

function normalizeForMatch(raw: string | null | undefined): string {
  return (raw ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function inferDisciplineFromSubject(input: {
  subjectName?: string | null;
  themeTitle?: string | null;
  courseMode?: string | null;
}): StemDiscipline {
  if (input.courseMode === "language") {
    return "languages";
  }
  const haystack = `${normalizeForMatch(input.subjectName)} ${normalizeForMatch(input.themeTitle)}`.trim();
  if (!haystack) {
    return "math";
  }
  if (
    /\b(svt|biolog|geolog|sciences?\s+de\s+la\s+vie|ecolog|genetiqu|cellul|immunolog|photosynthese|tectonique)\b/.test(
      haystack,
    )
  ) {
    return "svt";
  }
  if (
    /\b(techno|technologie|sciences?\s+de\s+l.?ingenieur|\bsi\b|nsi|informatique|electronique|robotique|mecanisme|algorithme)\b/.test(
      haystack,
    )
  ) {
    return "technology";
  }
  if (
    /\b(histoire|geographie|\bgeo\b|hist-?geo|hggsp|\bemc\b|geopolitique|\bses\b|economie|sociologie|civique)\b/.test(
      haystack,
    )
  ) {
    return "history_geo";
  }
  if (
    /\b(langue|anglais|english|espagnol|spanish|allemand|german|italien|italian|portugais|chinois|japonais|arabe|russe|latin|grec|\blv1\b|\blv2\b|\blva\b|\blvb\b)\b/.test(
      haystack,
    )
  ) {
    return "languages";
  }
  if (
    /\b(physique|chimie|\bpc\b|mecanique|optique|electricite|thermodynamique|electromagnetisme|quantique|atome|molecule)\b/.test(
      haystack,
    )
  ) {
    return "physics";
  }
  if (/\b(math|mathematique|algebre|geometrie|analyse|probabilite|statistique|fonction|derivee|integrale)\b/.test(haystack)) {
    return "math";
  }
  return "math";
}
export type StemLevel = "college" | "seconde" | "premiere" | "terminale" | "superieur";
export type StemFormat = "guided_steps" | "bac_problem" | "application" | "challenge";
export type StemDifficultyBadge = "echauffement" | "classique" | "approfondissement" | "controle";
export type StemVisualType =
  | "plot"
  | "variation"
  | "geometry"
  | "geo3d"
  | "circuit"
  | "graph"
  | "mechanics"
  | "optics"
  | "stats"
  | "interval";

export interface StemSuggestionDto {
  id: string;
  title: string;
  category: string;
  summary: string;
  difficulty_badge: StemDifficultyBadge;
  discipline: StemDiscipline;
  level: StemLevel;
  exercise_format: StemFormat;
  visual_types: StemVisualType[];
  topic_prompt: string;
  is_custom?: boolean;
}

export interface StemSuggestionsResponseDto {
  theme_id: string;
  model_id: string;
  suggestions: StemSuggestionDto[];
  cached: boolean;
}

export interface StemQuestionDto {
  id: string;
  prompt_markdown: string;
  question_type: "numeric" | "mcq" | "open";
  choices: string[];
  unit: string;
  points: number;
  total_hints: number;
  revealed_hints: string[];
  expected_answer?: string;
  solution_markdown?: string;
}

export interface StemQuestionGradeDto {
  question_id: string;
  is_correct: boolean;
  earned_points: number;
  max_points: number;
  feedback_markdown: string;
}

export interface StemSessionDto {
  id: string;
  theme_id: string | null;
  discipline: StemDiscipline;
  level: StemLevel;
  exercise_format: StemFormat;
  visual_types: StemVisualType[];
  title: string;
  topic_prompt: string;
  statement_markdown: string;
  questions: StemQuestionDto[];
  student_answers: Record<string, string>;
  revealed_hints: Record<string, number>;
  grading: {
    results: StemQuestionGradeDto[];
    earned_points: number;
    max_points: number;
    score_20: number;
  } | null;
  score_20: number | null;
  status: "in_progress" | "graded";
  source_origin: "studio" | "chat";
  model_id: string;
  created_at: string | null;
  updated_at: string | null;
}

async function parseJsonOrThrow<T>(resp: Response): Promise<T> {
  if (!resp.ok) {
    let msg = `Erreur HTTP ${resp.status}`;
    try {
      const data = (await resp.json()) as { detail?: string };
      if (data?.detail) msg = data.detail;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return (await resp.json()) as T;
}

export async function listStemSessions(themeId?: string): Promise<StemSessionDto[]> {
  const qs = themeId ? `?theme_id=${encodeURIComponent(themeId)}` : "";
  const resp = await fetch(`/api/flashback/stem/sessions${qs}`, { credentials: "include" });
  return parseJsonOrThrow<StemSessionDto[]>(resp);
}

export async function generateThemeStemExercise(
  themeId: string,
  payload: {
    discipline: StemDiscipline;
    level: StemLevel;
    exercise_format: StemFormat;
    visual_types: StemVisualType[];
    topic_prompt: string;
    difficulty_level?: number;
  },
): Promise<StemSessionDto> {
  const resp = await fetch(`/api/flashback/stem/themes/${encodeURIComponent(themeId)}/generate`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<StemSessionDto>(resp);
}

export async function generateThemeStemExerciseFromImages(
  themeId: string,
  payload: {
    images: File[];
    discipline: StemDiscipline;
    level: StemLevel;
    exercise_format: StemFormat;
    visual_types: StemVisualType[];
    topic_prompt: string;
    difficulty_level?: number;
  },
): Promise<StemSessionDto> {
  const form = new FormData();
  for (const img of payload.images) {
    form.append("images", img, img.name || "exercice.png");
  }
  form.append("discipline", payload.discipline);
  form.append("level", payload.level);
  form.append("exercise_format", payload.exercise_format);
  form.append("visual_types", JSON.stringify(payload.visual_types));
  form.append("topic_prompt", payload.topic_prompt);
  if (payload.difficulty_level !== undefined) {
    form.append("difficulty_level", String(payload.difficulty_level));
  }

  const resp = await fetch(
    `/api/flashback/stem/themes/${encodeURIComponent(themeId)}/generate-from-image`,
    {
      method: "POST",
      credentials: "include",
      body: form,
    },
  );
  return parseJsonOrThrow<StemSessionDto>(resp);
}

export async function fetchThemeStemSuggestions(
  themeId: string,
  payload: {
    discipline: StemDiscipline;
    level: StemLevel;
    force_refresh?: boolean;
    difficulty_level?: number;
  },
): Promise<StemSuggestionsResponseDto> {
  const resp = await fetch(
    `/api/flashback/stem/themes/${encodeURIComponent(themeId)}/suggestions`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        discipline: payload.discipline,
        level: payload.level,
        force_refresh: Boolean(payload.force_refresh),
        difficulty_level: payload.difficulty_level ?? 5,
      }),
    },
  );
  return parseJsonOrThrow<StemSuggestionsResponseDto>(resp);
}

export async function addCustomThemeStemSuggestion(
  themeId: string,
  payload: {
    description: string;
    title?: string;
    category?: string;
    difficulty_badge?: StemDifficultyBadge;
    discipline: StemDiscipline;
    level: StemLevel;
    exercise_format?: StemFormat;
    visual_types?: StemVisualType[];
  },
): Promise<StemSuggestionsResponseDto> {
  const resp = await fetch(
    `/api/flashback/stem/themes/${encodeURIComponent(themeId)}/suggestions/custom`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  return parseJsonOrThrow<StemSuggestionsResponseDto>(resp);
}

export async function deleteThemeStemSuggestion(
  themeId: string,
  suggestionId: string,
): Promise<StemSuggestionsResponseDto> {
  const resp = await fetch(
    `/api/flashback/stem/themes/${encodeURIComponent(themeId)}/suggestions/${encodeURIComponent(suggestionId)}`,
    {
      method: "DELETE",
      credentials: "include",
    },
  );
  return parseJsonOrThrow<StemSuggestionsResponseDto>(resp);
}

export async function revealStemHint(sessionId: string, questionId: string): Promise<StemSessionDto> {
  const resp = await fetch(`/api/flashback/stem/sessions/${encodeURIComponent(sessionId)}/hint`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question_id: questionId }),
  });
  return parseJsonOrThrow<StemSessionDto>(resp);
}

export async function submitStemAnswers(
  sessionId: string,
  answers: Record<string, string>,
): Promise<StemSessionDto> {
  const resp = await fetch(`/api/flashback/stem/sessions/${encodeURIComponent(sessionId)}/submit`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answers }),
  });
  return parseJsonOrThrow<StemSessionDto>(resp);
}

export async function convertStemErrorsToFlashcards(
  sessionId: string,
  targetThemeId?: string,
): Promise<{ created_count: number }> {
  const resp = await fetch(`/api/flashback/stem/sessions/${encodeURIComponent(sessionId)}/flashcards`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target_theme_id: targetThemeId ?? null }),
  });
  return parseJsonOrThrow<{ created_count: number }>(resp);
}

export async function deleteStemSession(sessionId: string): Promise<void> {
  const resp = await fetch(`/api/flashback/stem/sessions/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
    credentials: "include",
  });
  await parseJsonOrThrow<{ deleted: boolean }>(resp);
}

export async function generateStemSessionVariant(
  sessionId: string,
  difficultyLevel = 5,
): Promise<StemSessionDto> {
  const resp = await fetch(`/api/flashback/stem/sessions/${encodeURIComponent(sessionId)}/variant`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ difficulty_level: difficultyLevel }),
  });
  return parseJsonOrThrow<StemSessionDto>(resp);
}

export async function gradeInlineStemQuestion(payload: {
  question_id: string;
  prompt_markdown: string;
  question_type: "numeric" | "mcq" | "open";
  expected_answer: string;
  expected_numeric?: number | null;
  tolerance_pct?: number;
  solution_markdown?: string;
  points?: number;
  student_answer: string;
}): Promise<StemQuestionGradeDto> {
  const resp = await fetch("/api/flashback/stem/grade-inline", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<StemQuestionGradeDto>(resp);
}

export async function saveStemExerciseFromChat(payload: {
  theme_id?: string | null;
  discipline: StemDiscipline;
  level: StemLevel;
  title: string;
  statement_markdown: string;
  questions: Array<Record<string, unknown>>;
  visual_types: string[];
}): Promise<StemSessionDto> {
  const resp = await fetch("/api/flashback/stem/save-from-chat", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<StemSessionDto>(resp);
}
