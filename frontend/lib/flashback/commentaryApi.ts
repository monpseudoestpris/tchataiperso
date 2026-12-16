export type CommentaryMediaType = "text" | "chart" | "table" | "image";
export type CommentaryExerciseMode =
  | "corpus_commentary"
  | "introduction"
  | "conclusion"
  | "essay_plan";
export type CommentaryChartType = "line" | "bar" | "scatter" | "area";

export interface CommentaryExerciseModeOption {
  id: CommentaryExerciseMode;
  label: string;
  shortDesc: string;
  defaultDocs: number;
  defaultQuestions: number;
}

export const COMMENTARY_EXERCISE_MODES: readonly CommentaryExerciseModeOption[] = [
  {
    id: "corpus_commentary",
    label: "Corpus (2–3 textes)",
    shortDesc: "2 à 3 textes/docs à analyser + questions & allers-retours",
    defaultDocs: 2,
    defaultQuestions: 4,
  },
  {
    id: "introduction",
    label: "Atelier Introduction",
    shortDesc: "Accroche, contexte, problématique & annonce du plan",
    defaultDocs: 1,
    defaultQuestions: 4,
  },
  {
    id: "conclusion",
    label: "Atelier Conclusion",
    shortDesc: "Bilan synthétique, réponse à la problématique & ouverture",
    defaultDocs: 1,
    defaultQuestions: 4,
  },
  {
    id: "essay_plan",
    label: "Problématique & Plan",
    shortDesc: "Analyse du sujet, problématique & plan en 2–3 parties",
    defaultDocs: 1,
    defaultQuestions: 3,
  },
] as const;
export type ChartColorToken = "accent" | "cobalt" | "coral" | "emerald" | "iris" | "amber";
export type CommentaryReplyStatus = "needs_precision" | "partially_correct" | "validated";
export type CommentaryNextAction = "clarify" | "next_question";

export interface DifficultyPreset {
  level: 1 | 2 | 3 | 4 | 5;
  defaultDocs: 1 | 2 | 3;
  defaultQuestions: 2 | 3 | 4 | 5;
  postureKey: "coach_guide" | "structured_professor" | "rigorous_examiner";
  shortLabel: string;
  postureLabel: string;
  description: string;
}

export const DIFFICULTY_PRESETS: readonly DifficultyPreset[] = [
  {
    level: 1,
    defaultDocs: 1,
    defaultQuestions: 2,
    postureKey: "coach_guide",
    shortLabel: "Niv. 1",
    postureLabel: "Coach bienveillant",
    description: "1 doc · 2 questions · guidage pas à pas",
  },
  {
    level: 2,
    defaultDocs: 1,
    defaultQuestions: 3,
    postureKey: "coach_guide",
    shortLabel: "Niv. 2",
    postureLabel: "Coach structurant",
    description: "1 doc · 3 questions · méthode guidée",
  },
  {
    level: 3,
    defaultDocs: 2,
    defaultQuestions: 3,
    postureKey: "structured_professor",
    shortLabel: "Niv. 3",
    postureLabel: "Professeur structuré",
    description: "2 docs · 3 questions · citations attendues",
  },
  {
    level: 4,
    defaultDocs: 3,
    defaultQuestions: 4,
    postureKey: "rigorous_examiner",
    shortLabel: "Niv. 4",
    postureLabel: "Examinateur exigeant",
    description: "3 docs · 4 questions · niveau Bac / Licence",
  },
  {
    level: 5,
    defaultDocs: 3,
    defaultQuestions: 5,
    postureKey: "rigorous_examiner",
    shortLabel: "Niv. 5",
    postureLabel: "Jury Concours",
    description: "3 docs · 5 questions · synthèse critique",
  },
] as const;

export function getDifficultyPreset(level: number): DifficultyPreset {
  const clamped = Math.max(1, Math.min(5, Math.round(level)));
  const fallback: DifficultyPreset = {
    level: 3,
    defaultDocs: 2,
    defaultQuestions: 3,
    postureKey: "structured_professor",
    shortLabel: "Niv. 3",
    postureLabel: "Professeur structuré",
    description: "2 docs · 3 questions · citations attendues",
  };
  return DIFFICULTY_PRESETS[clamped - 1] ?? DIFFICULTY_PRESETS[2] ?? fallback;
}

export interface CommentaryTopicDto {
  id: string;
  title: string;
  angle: string;
  discipline_tag: string;
  suggested_media: CommentaryMediaType[];
  why_relevant: string;
}

export interface ChartPointDto {
  x: number | string;
  y: number;
  label?: string;
}

export interface ChartSeriesDto {
  name: string;
  color_token: ChartColorToken;
  points: ChartPointDto[];
}

export interface ChartAnnotationDto {
  x: number | string;
  y?: number;
  label: string;
}

export interface CommentaryChartSpecDto {
  chart_type: CommentaryChartType;
  title: string;
  x_label: string;
  y_label: string;
  x_unit: string;
  y_unit: string;
  series: ChartSeriesDto[];
  annotations: ChartAnnotationDto[];
}

export interface CommentaryTableDataDto {
  headers: string[];
  rows: string[][];
}

export interface CommentaryDocumentDto {
  doc_id: string;
  doc_type: CommentaryMediaType;
  title: string;
  subtitle: string;
  source_credit: string;
  content_markdown: string;
  show_line_numbers: boolean;
  chart_spec: CommentaryChartSpecDto | null;
  table_data: CommentaryTableDataDto | null;
  image_alt: string;
  image_url: string | null;
  image_error: string | null;
}

export interface CommentaryQuestionDto {
  id: string;
  order: number;
  prompt_markdown: string;
  target_doc_ids: string[];
  expected_points: string[];
  hint_ladder: string[];
  model_answer_markdown: string;
}

export interface CommentaryTurnDto {
  id: string;
  role: "user" | "assistant";
  kind: "answer" | "feedback" | "hint" | "model_answer";
  status?: CommentaryReplyStatus;
  content_markdown: string;
  strengths?: string[];
  missing_points?: string[];
  follow_up_question?: string;
  suggested_next_action?: CommentaryNextAction;
  hint_index?: number;
  hints_total?: number;
  created_at: string;
}

export interface CommentaryCriterionDto {
  label: string;
  pct: number;
  comment: string;
}

export interface CommentaryEvaluationDto {
  score_on_20: number;
  score_pct: number;
  criteria: CommentaryCriterionDto[];
  overall_feedback_markdown: string;
  key_takeaways: string[];
  missed_notions: string[];
  full_model_commentary_markdown: string;
}

export interface CommentarySessionSummaryDto {
  id: string;
  theme_id: string;
  subject_title: string;
  difficulty_level: number;
  difficulty_label: string;
  posture_key: string;
  doc_count: number;
  question_count: number;
  answered_count: number;
  status: "active" | "completed";
  score_on_20: number | null;
  score_pct: number | null;
  created_at: string;
  updated_at: string;
}

export interface CommentarySessionDto extends CommentarySessionSummaryDto {
  documents: CommentaryDocumentDto[];
  questions: CommentaryQuestionDto[];
  turns_by_question: Record<string, CommentaryTurnDto[]>;
  evaluation: CommentaryEvaluationDto | null;
}

export interface NumericDomain {
  min: number;
  max: number;
  ticks: number[];
}

export function computeNiceNumericDomain(values: readonly number[], tickCount = 5): NumericDomain {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) {
    return { min: 0, max: 10, ticks: [0, 2.5, 5, 7.5, 10] };
  }
  let rawMin = Math.min(...finite);
  let rawMax = Math.max(...finite);
  if (rawMin === rawMax) {
    const pad = Math.abs(rawMin) > 1 ? Math.abs(rawMin) * 0.2 : 1;
    rawMin -= pad;
    rawMax += pad;
  }
  if (rawMin > 0 && rawMin < rawMax * 0.25) {
    rawMin = 0;
  }
  const span = rawMax - rawMin;
  const roughStep = span / Math.max(2, tickCount - 1);
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const fraction = roughStep / magnitude;
  let niceFraction = 1;
  if (fraction <= 1) niceFraction = 1;
  else if (fraction <= 2) niceFraction = 2;
  else if (fraction <= 5) niceFraction = 5;
  else niceFraction = 10;
  const step = niceFraction * magnitude;

  const min = Math.floor(rawMin / step) * step;
  const max = Math.ceil(rawMax / step) * step;
  const ticks: number[] = [];
  const safeMaxSteps = 12;
  for (let i = 0; i <= safeMaxSteps; i += 1) {
    const val = Number((min + i * step).toPrecision(10));
    ticks.push(val);
    if (val >= max - step * 1e-6) {
      break;
    }
  }
  return { min, max: ticks[ticks.length - 1] ?? max, ticks };
}

export function formatAxisTick(value: number): string {
  if (!Number.isFinite(value)) {
    return "";
  }
  if (Math.abs(value) >= 1000 || (Math.abs(value) > 0 && Math.abs(value) < 0.01)) {
    return value.toExponential(1);
  }
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

async function readErrorDetail(resp: Response, fallback: string): Promise<string> {
  try {
    const body = (await resp.json()) as { detail?: unknown };
    if (typeof body.detail === "string" && body.detail.trim()) {
      return body.detail;
    }
  } catch {
    // ignore non-JSON errors
  }
  return fallback;
}

export async function proposeCommentaryTopics(
  themeId: string,
  params: {
    focusPrompt?: string;
    excludeTitles?: string[];
    exerciseMode?: CommentaryExerciseMode;
    signal?: AbortSignal;
  },
): Promise<{ topics: CommentaryTopicDto[]; model_used: string; exercise_mode?: CommentaryExerciseMode }> {
  const resp = await fetch(`/api/flashback/commentary/themes/${themeId}/topics`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: params.signal,
    body: JSON.stringify({
      focus_prompt: params.focusPrompt ?? "",
      exclude_titles: params.excludeTitles ?? [],
      exercise_mode: params.exerciseMode ?? "corpus_commentary",
    }),
  });
  if (!resp.ok) {
    throw new Error(await readErrorDetail(resp, "Impossible de proposer 10 sujets de commentaire."));
  }
  return (await resp.json()) as {
    topics: CommentaryTopicDto[];
    model_used: string;
    exercise_mode?: CommentaryExerciseMode;
  };
}

export async function createCommentarySession(
  themeId: string,
  params: {
    subjectTitle: string;
    subjectAngle?: string;
    difficultyLevel: number;
    docCount: number;
    questionCount: number;
    preferredMedia?: CommentaryMediaType[];
    exerciseMode?: CommentaryExerciseMode;
    signal?: AbortSignal;
  },
): Promise<CommentarySessionDto> {
  const resp = await fetch(`/api/flashback/commentary/themes/${themeId}/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: params.signal,
    body: JSON.stringify({
      subject_title: params.subjectTitle,
      subject_angle: params.subjectAngle ?? "",
      difficulty_level: params.difficultyLevel,
      doc_count: params.docCount,
      question_count: params.questionCount,
      preferred_media: params.preferredMedia ?? [],
      exercise_mode: params.exerciseMode ?? "corpus_commentary",
    }),
  });
  if (!resp.ok) {
    throw new Error(await readErrorDetail(resp, "Impossible de générer le dossier de commentaire."));
  }
  return (await resp.json()) as CommentarySessionDto;
}

export async function listCommentarySessions(
  themeId: string,
  signal?: AbortSignal,
): Promise<CommentarySessionSummaryDto[]> {
  const resp = await fetch(`/api/flashback/commentary/themes/${themeId}/sessions`, { signal });
  if (!resp.ok) {
    throw new Error(await readErrorDetail(resp, "Impossible de charger l'historique des commentaires."));
  }
  const data = (await resp.json()) as { sessions?: CommentarySessionSummaryDto[] };
  return Array.isArray(data.sessions) ? data.sessions : [];
}

export async function getCommentarySession(
  sessionId: string,
  signal?: AbortSignal,
): Promise<CommentarySessionDto> {
  const resp = await fetch(`/api/flashback/commentary/sessions/${sessionId}`, { signal });
  if (!resp.ok) {
    throw new Error(await readErrorDetail(resp, "Session de commentaire introuvable."));
  }
  return (await resp.json()) as CommentarySessionDto;
}

export async function submitCommentaryReply(
  sessionId: string,
  questionId: string,
  answerText: string,
): Promise<{
  question_id: string;
  user_turn: CommentaryTurnDto;
  agent_turn: CommentaryTurnDto;
  session: CommentarySessionDto;
}> {
  const resp = await fetch(`/api/flashback/commentary/sessions/${sessionId}/questions/${questionId}/reply`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answer_text: answerText }),
  });
  if (!resp.ok) {
    throw new Error(await readErrorDetail(resp, "Impossible d'envoyer ta réponse pour commentaire."));
  }
  return (await resp.json()) as {
    question_id: string;
    user_turn: CommentaryTurnDto;
    agent_turn: CommentaryTurnDto;
    session: CommentarySessionDto;
  };
}

export async function requestCommentaryAssist(
  sessionId: string,
  questionId: string,
  mode: "hint" | "reveal_answer",
): Promise<{
  question_id: string;
  assist_turn: CommentaryTurnDto;
  session: CommentarySessionDto;
}> {
  const resp = await fetch(`/api/flashback/commentary/sessions/${sessionId}/questions/${questionId}/assist`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode }),
  });
  if (!resp.ok) {
    throw new Error(await readErrorDetail(resp, "Impossible d'obtenir l'aide demandée."));
  }
  return (await resp.json()) as {
    question_id: string;
    assist_turn: CommentaryTurnDto;
    session: CommentarySessionDto;
  };
}

export async function completeCommentarySession(sessionId: string): Promise<CommentarySessionDto> {
  const resp = await fetch(`/api/flashback/commentary/sessions/${sessionId}/complete`, {
    method: "POST",
  });
  if (!resp.ok) {
    throw new Error(await readErrorDetail(resp, "Impossible de calculer le bilan final."));
  }
  return (await resp.json()) as CommentarySessionDto;
}

export async function createFlashcardsFromCommentary(sessionId: string): Promise<{
  set_id: string;
  set_label: string;
  created_count: number;
  flashcard_ids: string[];
}> {
  const resp = await fetch(`/api/flashback/commentary/sessions/${sessionId}/flashcards`, {
    method: "POST",
  });
  if (!resp.ok) {
    throw new Error(await readErrorDetail(resp, "Impossible de créer les flashcards FSRS."));
  }
  return (await resp.json()) as {
    set_id: string;
    set_label: string;
    created_count: number;
    flashcard_ids: string[];
  };
}

export async function deleteCommentarySession(sessionId: string): Promise<void> {
  const resp = await fetch(`/api/flashback/commentary/sessions/${sessionId}`, {
    method: "DELETE",
  });
  if (!resp.ok) {
    throw new Error(await readErrorDetail(resp, "Impossible de supprimer cette session."));
  }
}
