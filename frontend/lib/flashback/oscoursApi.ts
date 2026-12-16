export type OscoursEntryMode =
  | "from_scratch"
  | "specific_concept"
  | "course_ok_exos_hard"
  | "contextual_sos";

export type OscoursSourceOrigin = "tab" | "course" | "quiz" | "exercise";

export interface OscoursJargonItem {
  term: string;
  simple: string;
}

export interface OscoursMicroCheck {
  question: string;
  choices: string[];
  correct_index: number;
  gentle_feedback: string;
}

export interface OscoursSimplerVersion {
  angle_label: string;
  explanation_markdown: string;
  tiny_example: string;
}

export interface OscoursDumbQa {
  question: string;
  answer_markdown: string;
  created_at?: string;
}

export interface OscoursStep {
  step_index: number;
  title: string;
  core_idea: string;
  analogy_markdown: string;
  diagram_markdown: string;
  jargon_items: OscoursJargonItem[];
  course_link_markdown: string;
  micro_check: OscoursMicroCheck | null;
  simpler_versions: OscoursSimplerVersion[];
  dumb_qa: OscoursDumbQa[];
}

export interface OscoursGlossaryEntry {
  term: string;
  plain_meaning: string;
  course_note: string;
}

export interface OscoursSessionDto {
  id: string;
  theme_id: string;
  entry_mode: OscoursEntryMode;
  source_origin: OscoursSourceOrigin;
  target_topic: string;
  source_context: Record<string, unknown> | null;
  title: string;
  summary_markdown: string;
  glossary: OscoursGlossaryEntry[];
  steps: OscoursStep[];
  current_step_index: number;
  completed_steps: number[];
  status: "in_progress" | "completed";
  model_id: string;
  created_at: string;
  updated_at: string;
}

export interface OscoursListResponse {
  sessions: OscoursSessionDto[];
  suggested_topics: string[];
}

export interface OscoursContextualTrigger {
  nonce: number;
  source_origin: OscoursSourceOrigin;
  target_topic: string;
  source_context?: Record<string, unknown>;
}

async function readOscoursError(resp: Response, fallback: string): Promise<string> {
  try {
    const body = (await resp.json()) as { detail?: string };
    if (typeof body.detail === "string" && body.detail.trim()) {
      return body.detail.trim();
    }
  } catch {
    // Ignore non-JSON error payloads
  }
  return `${fallback} (HTTP ${resp.status})`;
}

export async function listThemeOscoursSessions(
  themeId: string,
  signal?: AbortSignal,
): Promise<OscoursListResponse> {
  const resp = await fetch(
    `/api/flashback/oscours/themes/${encodeURIComponent(themeId)}/sessions`,
    { signal },
  );
  if (!resp.ok) {
    throw new Error(await readOscoursError(resp, "Impossible de charger les parcours Oscours"));
  }
  return (await resp.json()) as OscoursListResponse;
}

export async function createOscoursSession(
  themeId: string,
  payload: {
    entry_mode: OscoursEntryMode;
    source_origin?: OscoursSourceOrigin;
    target_topic?: string;
    source_context?: Record<string, unknown> | null;
  },
): Promise<OscoursSessionDto> {
  const resp = await fetch(
    `/api/flashback/oscours/themes/${encodeURIComponent(themeId)}/sessions`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entry_mode: payload.entry_mode,
        source_origin: payload.source_origin ?? "tab",
        target_topic: payload.target_topic ?? "",
        source_context: payload.source_context ?? null,
      }),
    },
  );
  if (!resp.ok) {
    throw new Error(await readOscoursError(resp, "Impossible de créer le parcours Oscours"));
  }
  return (await resp.json()) as OscoursSessionDto;
}

export async function updateOscoursProgress(
  sessionId: string,
  payload: {
    current_step_index: number;
    completed_steps: number[];
    mark_completed?: boolean;
  },
): Promise<OscoursSessionDto> {
  const resp = await fetch(
    `/api/flashback/oscours/sessions/${encodeURIComponent(sessionId)}/progress`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        current_step_index: payload.current_step_index,
        completed_steps: payload.completed_steps,
        mark_completed: Boolean(payload.mark_completed),
      }),
    },
  );
  if (!resp.ok) {
    throw new Error(await readOscoursError(resp, "Impossible d'enregistrer ta progression"));
  }
  return (await resp.json()) as OscoursSessionDto;
}

export async function requestSimplerOscoursStep(
  sessionId: string,
  stepIndex: number,
): Promise<OscoursSessionDto> {
  const resp = await fetch(
    `/api/flashback/oscours/sessions/${encodeURIComponent(sessionId)}/steps/${stepIndex}/simpler`,
    { method: "POST" },
  );
  if (!resp.ok) {
    throw new Error(await readOscoursError(resp, "Impossible de simplifier davantage cette étape"));
  }
  return (await resp.json()) as OscoursSessionDto;
}

export async function askOscoursStepQuestion(
  sessionId: string,
  stepIndex: number,
  question: string,
): Promise<OscoursSessionDto> {
  const resp = await fetch(
    `/api/flashback/oscours/sessions/${encodeURIComponent(sessionId)}/steps/${stepIndex}/ask`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
    },
  );
  if (!resp.ok) {
    throw new Error(await readOscoursError(resp, "Impossible d'obtenir une réponse à ta question"));
  }
  return (await resp.json()) as OscoursSessionDto;
}

export async function exportOscoursToFsrs(
  sessionId: string,
): Promise<{ created_count: number; skipped_count: number }> {
  const resp = await fetch(
    `/api/flashback/oscours/sessions/${encodeURIComponent(sessionId)}/export-fsrs`,
    { method: "POST" },
  );
  if (!resp.ok) {
    throw new Error(await readOscoursError(resp, "Export Flashcards FSRS impossible"));
  }
  return (await resp.json()) as { created_count: number; skipped_count: number };
}

export async function deleteOscoursSession(sessionId: string): Promise<void> {
  const resp = await fetch(
    `/api/flashback/oscours/sessions/${encodeURIComponent(sessionId)}`,
    { method: "DELETE" },
  );
  if (!resp.ok && resp.status !== 204) {
    throw new Error(await readOscoursError(resp, "Suppression du parcours impossible"));
  }
}

/** Prépare un texte oral naturel pour le TTS à partir d'une étape Oscours. */
export function buildOscoursSpeechText(step: OscoursStep): string {
  const stripMd = (raw: string) =>
    raw
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/\$\$?([^$\n]+)\$\$?/g, "$1")
      .replace(/[*_`#>]/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  const parts = [
    `Étape ${step.step_index + 1} : ${stripMd(step.title)}.`,
    stripMd(step.core_idea),
    step.analogy_markdown ? `Pour bien te le représenter : ${stripMd(step.analogy_markdown)}` : "",
    step.course_link_markdown ? `Et dans ton cours : ${stripMd(step.course_link_markdown)}` : "",
  ].filter(Boolean);
  return parts.join(" ").slice(0, 2400);
}
