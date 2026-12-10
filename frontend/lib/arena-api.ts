/** Client API, types stricts et helpers purs pour le Studio « Arène de Réflexion ». */

import { api, responseError } from "./api-client";

export type ArenaPostureId = "neutral" | "skeptic" | "formalist" | "pragmatist" | "alternative";
export type ArenaReasoningEffort = "auto" | "none" | "minimal" | "low" | "medium" | "high";
export type ArenaStanceBadge = "initial" | "maintains" | "adjusts" | "concedes";
export type ArenaDebateStatus = "draft" | "running" | "paused" | "completed";
export type ArenaExecutionMode = "sequential" | "parallel";

export interface ArenaPostureSpec {
  id: ArenaPostureId;
  label: string;
  short_label: string;
  description: string;
  instruction: string;
}

export interface ArenaPresetSpec {
  id: string;
  label: string;
  description: string;
  default_rounds: number;
  default_reasoning_effort: ArenaReasoningEffort;
  seat_postures: ArenaPostureId[];
  seat_labels: string[];
}

export interface ArenaPresetsResponse {
  presets: ArenaPresetSpec[];
  postures: ArenaPostureSpec[];
  seat_colors: string[];
  min_seats: number;
  max_seats: number;
  max_rounds: number;
}

export interface ArenaSeatConfig {
  id: string;
  label: string;
  model: string;
  posture: ArenaPostureId;
  reasoning_effort: ArenaReasoningEffort;
  color: string;
}

export interface ArenaAttachment {
  filename: string;
  content: string;
  mime_type: string;
  image_data_url?: string;
}

export const ARENA_ACCEPTED_IMAGE_TYPES = ".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp";

export const ARENA_ACCEPTED_FILE_TYPES =
  ".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp,.pdf,.doc,.docx,.txt,.md,.py,.ts,.tsx,.js,.jsx,.json,.sql,.rs,.go,.cpp,.c,.java,.yaml,.yml,.csv,.html,.css";

export function isImageAttachment(attachment: ArenaAttachment): boolean {
  return Boolean(
    attachment.image_data_url &&
      attachment.image_data_url.startsWith("data:image/") &&
      attachment.mime_type.startsWith("image/")
  );
}

export interface ArenaWebSource {
  title: string;
  url: string;
  snippet: string;
}

export interface ArenaTurn {
  id: string;
  debate_id: string;
  round_number: number;
  seat_id: string;
  seat_index: number;
  seat_label: string;
  model: string;
  posture: ArenaPostureId;
  reasoning_effort: ArenaReasoningEffort;
  user_directive: string;
  thinking: string;
  content: string;
  stance_badge: ArenaStanceBadge;
  duration_ms: number;
  error_message: string;
  created_at: string;
}

export interface ArenaPanel {
  id: string;
  name: string;
  description: string;
  preset_kind: string;
  seats: ArenaSeatConfig[];
  judge_model: string;
  default_rounds: number;
  default_reasoning_effort: ArenaReasoningEffort;
  created_at: string;
  updated_at: string;
}

export interface ArenaVerdict {
  id: string;
  debate_id: string;
  verdict_index: number;
  round_number: number;
  model: string;
  reasoning_effort: ArenaReasoningEffort;
  thinking: string;
  content: string;
  duration_ms: number;
  created_at: string;
}

export interface ArenaDebateSummary {
  id: string;
  title: string;
  topic: string;
  preset_kind: string;
  seats: ArenaSeatConfig[];
  judge_model: string;
  default_reasoning_effort: ArenaReasoningEffort;
  target_rounds: number;
  step_by_step: boolean;
  web_search_enabled: boolean;
  current_round: number;
  status: ArenaDebateStatus;
  is_running?: boolean;
  live_status?: string;
  has_verdict: boolean;
  verdict_count?: number;
  created_at: string;
  updated_at: string;
}

export interface ArenaDebateDetail extends ArenaDebateSummary {
  context_code: string;
  attachments: ArenaAttachment[];
  web_sources: ArenaWebSource[];
  verdict_content: string;
  verdict_thinking: string;
  verdict_model: string;
  verdicts?: ArenaVerdict[];
  turns: ArenaTurn[];
}

export type ArenaRoundStreamEvent =
  | { type: "status"; message: string }
  | { type: "ping" }
  | { type: "web_sources"; sources: ArenaWebSource[] }
  | {
      type: "seat_start";
      round_number: number;
      seat_index: number;
      seat_id: string;
      seat_label: string;
      model: string;
      posture: ArenaPostureId;
      reasoning_effort: ArenaReasoningEffort;
    }
  | { type: "seat_thought"; round_number: number; seat_id: string; text: string }
  | { type: "seat_delta"; round_number: number; seat_id: string; text: string }
  | {
      type: "seat_done";
      round_number: number;
      seat_id: string;
      stance_badge: ArenaStanceBadge;
      duration_ms: number;
      content: string;
      thinking: string;
      error_message: string;
    }
  | { type: "seat_error"; round_number: number; seat_id: string; error: string; duration_ms: number }
  | { type: "round_done"; round_number: number; turns: ArenaTurn[]; web_sources: ArenaWebSource[] }
  | { type: "error"; message: string };

export type ArenaVerdictStreamEvent =
  | { type: "verdict_start"; model: string; reasoning_effort?: ArenaReasoningEffort }
  | { type: "verdict_thought"; text: string }
  | { type: "verdict_delta"; text: string }
  | {
      type: "verdict_done";
      model: string;
      reasoning_effort?: ArenaReasoningEffort;
      thinking: string;
      content: string;
      duration_ms?: number;
      verdict?: ArenaVerdict;
    }
  | { type: "error"; message: string };

export interface ArenaLiveSeatSnapshot {
  seat_id: string;
  seat_index: number;
  seat_label: string;
  model: string;
  posture: ArenaPostureId;
  reasoning_effort: ArenaReasoningEffort;
  thinking: string;
  content: string;
  done: boolean;
  stance_badge: ArenaStanceBadge;
  duration_ms: number;
  error_message: string;
}

export type ArenaJobEvent =
  | ArenaRoundStreamEvent
  | ArenaVerdictStreamEvent
  | {
      type: "snapshot";
      job_id: string;
      debate_id: string;
      kind: "rounds" | "verdict";
      status_message: string;
      round_number: number | null;
      live_seats: Record<string, ArenaLiveSeatSnapshot>;
      live_verdict: { running: boolean; model: string; thinking: string; content: string } | null;
    }
  | { type: "idle"; debate_id: string }
  | { type: "job_done"; debate_id: string }
  | { type: "job_cancelled"; debate_id: string }
  | { type: "job_error"; message: string };

export interface ArenaStanceMeta {
  label: string;
  tone: "neutral" | "info" | "warn" | "success";
}

export function getStanceMeta(badge: ArenaStanceBadge | string): ArenaStanceMeta {
  switch (badge) {
    case "maintains":
      return { label: "Maintient", tone: "info" };
    case "adjusts":
      return { label: "Ajuste", tone: "warn" };
    case "concedes":
      return { label: "Se rallie", tone: "success" };
    default:
      return { label: "Initial", tone: "neutral" };
  }
}

export function getEffortLabel(effort: ArenaReasoningEffort | string): string {
  switch (effort) {
    case "none":
      return "Désactivée";
    case "minimal":
      return "Minimale";
    case "low":
      return "Rapide (Low)";
    case "medium":
      return "Équilibrée (Mid)";
    case "high":
      return "Profonde (High)";
    default:
      return "Auto";
  }
}

export interface ArenaRoundGroup {
  roundNumber: number;
  userDirective: string;
  turns: ArenaTurn[];
}

export function groupTurnsByRound(turns: ArenaTurn[]): ArenaRoundGroup[] {
  const byRound = new Map<number, ArenaTurn[]>();
  for (const turn of turns) {
    const list = byRound.get(turn.round_number) ?? [];
    list.push(turn);
    byRound.set(turn.round_number, list);
  }
  return Array.from(byRound.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([roundNumber, list]) => {
      const sorted = [...list].sort((a, b) => a.seat_index - b.seat_index);
      const directive = sorted.find((t) => t.user_directive.trim())?.user_directive.trim() ?? "";
      return { roundNumber, userDirective: directive, turns: sorted };
    });
}

export function getDebateVerdicts(debate: ArenaDebateDetail): ArenaVerdict[] {
  if (debate.verdicts && debate.verdicts.length > 0) {
    return debate.verdicts;
  }
  if (debate.verdict_content && debate.verdict_content.trim()) {
    return [
      {
        id: "legacy",
        debate_id: debate.id,
        verdict_index: 1,
        round_number: debate.current_round || 1,
        model: debate.verdict_model || debate.judge_model || "",
        reasoning_effort: "high",
        thinking: debate.verdict_thinking || "",
        content: debate.verdict_content,
        duration_ms: 0,
        created_at: debate.updated_at || debate.created_at || "",
      },
    ];
  }
  return [];
}

export function buildArenaMarkdownExport(debate: ArenaDebateDetail): string {
  const lines: string[] = [
    `# ${debate.title}`,
    "",
    `- **Studio** : Arène de Réflexion`,
    `- **Modèles** : ${debate.seats.map((s) => `${s.label} (\`${s.model}\`)`).join(" · ")}`,
    `- **Rounds effectués** : ${debate.current_round}`,
    "",
    "## Sujet",
    "",
    debate.topic.trim(),
    "",
  ];

  if (debate.context_code.trim()) {
    lines.push("## Contexte / Code fourni", "", "```", debate.context_code.trim(), "```", "");
  }

  const imageAttachments = (debate.attachments ?? []).filter(isImageAttachment);
  if (imageAttachments.length > 0) {
    lines.push(
      `- **Images jointes** : ${imageAttachments.map((img) => `\`${img.filename}\``).join(" · ")}`,
      ""
    );
  }

  const verdicts = getDebateVerdicts(debate);
  if (verdicts.length === 1) {
    const v = verdicts[0];
    lines.push(
      `## Verdict final (${v.model || debate.judge_model})`,
      "",
      v.content.trim(),
      "",
      "---",
      ""
    );
  } else if (verdicts.length > 1) {
    lines.push("## Verdicts comparés", "");
    for (const v of verdicts) {
      lines.push(
        `### Verdict #${v.verdict_index} · ${v.model || debate.judge_model} (après Round ${v.round_number})`,
        "",
        v.content.trim(),
        ""
      );
    }
    lines.push("---", "");
  }

  for (const group of groupTurnsByRound(debate.turns)) {
    lines.push(`## Round ${group.roundNumber}`, "");
    if (group.userDirective) {
      lines.push(`> **Intervention utilisateur** : ${group.userDirective}`, "");
    }
    for (const turn of group.turns) {
      const stance = getStanceMeta(turn.stance_badge).label;
      lines.push(
        `### ${turn.seat_label} (\`${turn.model}\` · ${stance})`,
        "",
        turn.content.trim() || `*(Erreur : ${turn.error_message || "réponse vide"})*`,
        ""
      );
    }
    lines.push("---", "");
  }

  return lines.join("\n").trim() + "\n";
}

async function consumeSseStream<TEvent>(
  response: Response,
  onEvent: (event: TEvent) => void
): Promise<void> {
  if (!response.body) {
    throw new Error("Flux SSE indisponible.");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split("\n\n");
      buffer = parts.pop() ?? "";
      for (const block of parts) {
        const dataLines = block
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trim());
        if (dataLines.length === 0) continue;
        const raw = dataLines.join("\n");
        if (!raw || raw === "[DONE]") continue;
        try {
          const parsed = JSON.parse(raw) as TEvent;
          onEvent(parsed);
        } catch {
          // Ignore malformed keepalive fragments
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export function fetchArenaPresets(): Promise<ArenaPresetsResponse> {
  return api<ArenaPresetsResponse>("/arena/presets");
}

export function fetchArenaPanels(): Promise<{ panels: ArenaPanel[] }> {
  return api<{ panels: ArenaPanel[] }>("/arena/panels");
}

export function createArenaPanel(payload: {
  name: string;
  description?: string;
  preset_kind?: string;
  seats: ArenaSeatConfig[];
  judge_model?: string;
  default_rounds?: number;
  default_reasoning_effort?: ArenaReasoningEffort;
}): Promise<ArenaPanel> {
  return api<ArenaPanel>("/arena/panels", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function deleteArenaPanel(panelId: string): Promise<void> {
  return api<void>(`/arena/panels/${encodeURIComponent(panelId)}`, { method: "DELETE" });
}

export function fetchArenaDebates(limit = 40): Promise<{ debates: ArenaDebateSummary[] }> {
  return api<{ debates: ArenaDebateSummary[] }>(`/arena/debates?limit=${limit}`);
}

export function fetchArenaDebate(debateId: string): Promise<ArenaDebateDetail> {
  return api<ArenaDebateDetail>(`/arena/debates/${encodeURIComponent(debateId)}`);
}

export function createArenaDebate(payload: {
  title?: string;
  topic: string;
  context_code?: string;
  attachments?: ArenaAttachment[];
  preset_kind?: string;
  seats: ArenaSeatConfig[];
  judge_model?: string;
  default_reasoning_effort?: ArenaReasoningEffort;
  target_rounds?: number;
  step_by_step?: boolean;
  web_search_enabled?: boolean;
}): Promise<ArenaDebateDetail> {
  return api<ArenaDebateDetail>("/arena/debates", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function deleteArenaDebate(debateId: string): Promise<void> {
  return api<void>(`/arena/debates/${encodeURIComponent(debateId)}`, { method: "DELETE" });
}

export function updateArenaDebateSeats(
  debateId: string,
  seats: ArenaSeatConfig[]
): Promise<ArenaDebateDetail> {
  return api<ArenaDebateDetail>(`/arena/debates/${encodeURIComponent(debateId)}/seats`, {
    method: "PUT",
    body: JSON.stringify({ seats }),
  });
}

export function deleteArenaVerdict(
  debateId: string,
  verdictId: string
): Promise<ArenaDebateDetail> {
  return api<ArenaDebateDetail>(
    `/arena/debates/${encodeURIComponent(debateId)}/verdicts/${encodeURIComponent(verdictId)}`,
    { method: "DELETE" }
  );
}

export async function streamArenaRound(
  debateId: string,
  userDirective: string,
  onEvent: (event: ArenaRoundStreamEvent) => void,
  signal?: AbortSignal,
  executionMode: ArenaExecutionMode = "sequential"
): Promise<void> {
  const response = await fetch(`/api/arena/debates/${encodeURIComponent(debateId)}/round`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user_directive: userDirective, execution_mode: executionMode }),
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw await responseError(response);
  await consumeSseStream<ArenaRoundStreamEvent>(response, onEvent);
}

export async function streamArenaVerdict(
  debateId: string,
  payload: { judge_model?: string; reasoning_effort?: ArenaReasoningEffort },
  onEvent: (event: ArenaVerdictStreamEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const response = await fetch(`/api/arena/debates/${encodeURIComponent(debateId)}/verdict`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw await responseError(response);
  await consumeSseStream<ArenaVerdictStreamEvent>(response, onEvent);
}

export function extractArenaFile(
  file: File
): Promise<ArenaAttachment & { chars: number }> {
  const form = new FormData();
  form.append("file", file);
  return api<ArenaAttachment & { chars: number }>("/arena/extract-file", {
    method: "POST",
    body: form,
  });
}

export function startArenaRoundsJob(
  debateId: string,
  payload: {
    rounds_count: number;
    user_directive?: string;
    attachments?: ArenaAttachment[];
    execution_mode?: ArenaExecutionMode;
  }
): Promise<{ job_id: string; debate_id: string; status: string; kind: string }> {
  return api<{ job_id: string; debate_id: string; status: string; kind: string }>(
    `/arena/debates/${encodeURIComponent(debateId)}/jobs/rounds`,
    {
      method: "POST",
      body: JSON.stringify({
        rounds_count: payload.rounds_count,
        user_directive: payload.user_directive ?? "",
        attachments: payload.attachments ?? [],
        execution_mode: payload.execution_mode ?? "sequential",
      }),
    }
  );
}

export function startArenaVerdictJob(
  debateId: string,
  payload: { judge_model?: string; reasoning_effort?: ArenaReasoningEffort }
): Promise<{ job_id: string; debate_id: string; status: string; kind: string }> {
  return api<{ job_id: string; debate_id: string; status: string; kind: string }>(
    `/arena/debates/${encodeURIComponent(debateId)}/jobs/verdict`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function stopArenaJob(debateId: string): Promise<{ debate_id: string; stopped: boolean }> {
  return api<{ debate_id: string; stopped: boolean }>(
    `/arena/debates/${encodeURIComponent(debateId)}/jobs/stop`,
    { method: "POST" }
  );
}

export async function subscribeArenaEvents(
  debateId: string,
  onEvent: (event: ArenaJobEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const response = await fetch(`/api/arena/debates/${encodeURIComponent(debateId)}/events`, {
    method: "GET",
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw await responseError(response);
  await consumeSseStream<ArenaJobEvent>(response, onEvent);
}

export function exportArenaDebateToBrain(
  debateId: string
): Promise<{ note_id: string; rel_path: string; open_url: string }> {
  return api<{ note_id: string; rel_path: string; open_url: string }>(
    `/arena/debates/${encodeURIComponent(debateId)}/export-brain`,
    { method: "POST" }
  );
}

export function continueArenaDebateInChat(
  debateId: string,
  verdictId?: string
): Promise<{ conversation_id: string; title: string }> {
  const qs = verdictId ? `?verdict_id=${encodeURIComponent(verdictId)}` : "";
  return api<{ conversation_id: string; title: string }>(
    `/arena/debates/${encodeURIComponent(debateId)}/continue-chat${qs}`,
    { method: "POST" }
  );
}
