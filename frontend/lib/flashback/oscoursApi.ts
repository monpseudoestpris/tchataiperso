export type OscoursEntryMode =
  | "from_scratch"
  | "specific_concept"
  | "course_ok_exos_hard"
  | "contextual_sos";

export type OscoursSourceOrigin = "tab" | "course" | "quiz" | "exercise";

export type OscoursAnalogyUniverse =
  | "auto"
  | "cuisine"
  | "jeu_video"
  | "sport"
  | "cinema"
  | "route"
  | "musique"
  | "bricolage";

export const OSCOURS_UNIVERSE_OPTIONS: ReadonlyArray<{
  id: OscoursAnalogyUniverse;
  emoji: string;
  label: string;
}> = [
  { id: "auto", emoji: "🎲", label: "Surprise" },
  { id: "cuisine", emoji: "🍳", label: "Cuisine" },
  { id: "jeu_video", emoji: "🎮", label: "Jeu vidéo" },
  { id: "sport", emoji: "⚽", label: "Sport" },
  { id: "cinema", emoji: "🎬", label: "Cinéma" },
  { id: "route", emoji: "🚗", label: "Route" },
  { id: "musique", emoji: "🎵", label: "Musique" },
  { id: "bricolage", emoji: "🧰", label: "Bricolage" },
];

export interface OscoursAnalogyPair {
  image_part: string;
  course_concept: string;
}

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
  analogy_map?: OscoursAnalogyPair[];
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
  analogy_map?: OscoursAnalogyPair[];
  analogy_limit?: string;
  memory_hook?: string;
  image_prompt?: string;
  image_url?: string | null;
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
  analogy_universe?: OscoursAnalogyUniverse;
  analogy_universe_label?: string;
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
    analogy_universe?: OscoursAnalogyUniverse;
  },
  signal?: AbortSignal,
): Promise<OscoursSessionDto> {
  const resp = await fetch(
    `/api/flashback/oscours/themes/${encodeURIComponent(themeId)}/sessions`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        entry_mode: payload.entry_mode,
        source_origin: payload.source_origin ?? "tab",
        target_topic: payload.target_topic ?? "",
        source_context: payload.source_context ?? null,
        analogy_universe: payload.analogy_universe ?? "auto",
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
  preferredUniverse: OscoursAnalogyUniverse | "" = "",
): Promise<OscoursSessionDto> {
  const resp = await fetch(
    `/api/flashback/oscours/sessions/${encodeURIComponent(sessionId)}/steps/${stepIndex}/simpler`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preferred_universe: preferredUniverse }),
    },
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

export async function generateOscoursStepIllustration(
  sessionId: string,
  stepIndex: number,
  force = false,
): Promise<OscoursSessionDto> {
  const resp = await fetch(
    `/api/flashback/oscours/sessions/${encodeURIComponent(sessionId)}/steps/${stepIndex}/illustration`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ force }),
    },
  );
  if (!resp.ok) {
    throw new Error(await readOscoursError(resp, "Impossible d'illustrer cette étape"));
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

/** Convertit le Markdown et les commandes LaTeX en français parlé naturel pour le TTS. */
export function cleanTextForFrenchSpeech(raw: string): string {
  if (!raw) {
    return "";
  }
  let s = raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\$\$([\s\S]*?)\$\$/g, " $1 ")
    .replace(/\$([^$\n]+)\$/g, " $1 ")
    .replace(/\{,\}/g, ",")
    .replace(/\\(?:d|t)?frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, " $1 sur $2 ")
    .replace(/\\sqrt\s*\{([^{}]+)\}/g, " racine de $1 ")
    .replace(/\\(?:overrightarrow|vec)\s*\{([^{}]+)\}/g, " vecteur $1 ")
    .replace(/\\(?:text|textbf|textit|mathrm|mathbf|mathcal|mathbb|overline|widehat|hat|bar)\s*\{([^{}]+)\}/g, " $1 ")
    .replace(/\\(?:left|right)\s*\\?[{}\[\]()|.]/g, " ")
    .replace(/\\(?:left|right)\b/g, " ")
    .replace(/\\(?:Leftrightarrow|iff)\b|⇔/g, " équivaut à ")
    .replace(/\\(?:Rightarrow|implies)\b|⇒/g, " implique ")
    .replace(/\\(?:rightarrow|to|mapsto)\b|→|->/g, " : ")
    .replace(/\\leftarrow\b|←/g, " vient de ")
    .replace(/\\(?:leq|le)\b|≤/g, " inférieur ou égal à ")
    .replace(/\\(?:geq|ge)\b|≥/g, " supérieur ou égal à ")
    .replace(/\\(?:neq|ne)\b|≠/g, " différent de ")
    .replace(/\\approx\b|≈/g, " environ égal à ")
    .replace(/\\(?:times|cdot)\b|[×·]/g, " fois ")
    .replace(/\\div\b|÷/g, " divisé par ")
    .replace(/\\pm\b|±/g, " plus ou moins ")
    .replace(/\\notin\b|∉/g, " n'appartient pas à ")
    .replace(/\\in\b|∈/g, " appartient à ")
    .replace(/\\cup\b|∪/g, " union ")
    .replace(/\\cap\b|∩/g, " intersection ")
    .replace(/\\infty\b|∞/g, " l'infini ")
    .replace(/\\(?:emptyset|varnothing)\b|∅/g, " l'ensemble vide ")
    .replace(/\\pi\b|π/g, " pi ")
    .replace(/\\Delta\b|Δ/g, " delta ")
    .replace(/\\alpha\b/g, " alpha ")
    .replace(/\\beta\b/g, " bêta ")
    .replace(/\\theta\b/g, " thêta ")
    .replace(/\^2\b/g, " au carré ")
    .replace(/\^3\b/g, " au cube ")
    .replace(/\\[{}\[\]]/g, " ")
    // Purge toute autre commande LaTeX résiduelle (\sin -> sin, \foo -> espace)
    .replace(/\\(sin|cos|tan|ln|log|exp)\b/g, " $1 ")
    .replace(/\\[A-Za-z]+\b/g, " ")
    .replace(/[*_`#>{}]/g, " ")
    .replace(/\s*:\s*:\s*/g, " : ")
    .replace(/\s+([,.;:?!])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

  // Évite les doubles ponctuations
  s = s.replace(/([.!?:])\1+/g, "$1");
  return s;
}

/** Prépare un texte oral naturel pour le TTS à partir d'une étape Oscours. */
export function buildOscoursSpeechText(step: OscoursStep): string {
  const parts = [
    `Étape ${step.step_index + 1} : ${cleanTextForFrenchSpeech(step.title)}.`,
    cleanTextForFrenchSpeech(step.core_idea),
    step.analogy_markdown ? `Pour bien te le représenter : ${cleanTextForFrenchSpeech(step.analogy_markdown)}` : "",
    step.memory_hook ? `À retenir en une image : ${cleanTextForFrenchSpeech(step.memory_hook)}` : "",
    step.course_link_markdown ? `Et dans ton cours : ${cleanTextForFrenchSpeech(step.course_link_markdown)}` : "",
  ].filter(Boolean);
  return parts.join(" ").slice(0, 2400);
}
