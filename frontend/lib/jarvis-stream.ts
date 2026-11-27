import { api, ApiError, type Conversation, type Message } from "./api";
import type { ChatToolAction } from "./chat-studio-dispatcher";

export type JarvisPhase = "idle" | "listening" | "thinking" | "tool_running" | "speaking";

export type JarvisTtsProvider = "google" | "elevenlabs";

export type JarvisModelMode = "realtime" | "conversation";

export type JarvisVisualVariant =
  | "british_butler"
  | "jarvis_classic"
  | "wall_street_quant"
  | "sherlock"
  | "robot_sarcastique"
  | "philosophe_zen"
  | "coach_spartiate"
  | "savant_excentrique"
  | "commandant_stellaire"
  | "pirate_corsaire"
  | "barman_minuit";

export interface JarvisPersonaOption {
  id: string;
  name: string;
  emoji: string;
  tagline: string;
  default_google_voice: string;
  default_elevenlabs_voice?: string;
  visual_variant: JarvisVisualVariant;
  accent_color: string;
  ring_color: string;
}

export const DEFAULT_JARVIS_PERSONA_ID = "british_butler";

export const FALLBACK_JARVIS_PERSONAS: JarvisPersonaOption[] = [
  {
    id: "british_butler",
    name: "Majordome British",
    emoji: "🎩",
    tagline: "Prout-prout, très respectueux & flegme so British",
    default_google_voice: "Gacrux",
    default_elevenlabs_voice: "onwK4e9ZLuTAKqWW03F9",
    visual_variant: "british_butler",
    accent_color: "#f5d076",
    ring_color: "#eab308",
  },
  {
    id: "jarvis_classic",
    name: "Jarvis Classique",
    emoji: "⚡",
    tagline: "Complice, vif & pince-sans-rire (tutoiement)",
    default_google_voice: "Orus",
    default_elevenlabs_voice: "JBFqnCBsd6RMkjVDRZzb",
    visual_variant: "jarvis_classic",
    accent_color: "#19e3ff",
    ring_color: "#06b6d4",
  },
  {
    id: "wall_street_quant",
    name: "Analyste Wall Street",
    emoji: "📈",
    tagline: "Chirurgical, chiffré & zéro blabla",
    default_google_voice: "Alnilam",
    default_elevenlabs_voice: "N2lVS1w4EtoT3dr4eOWO",
    visual_variant: "wall_street_quant",
    accent_color: "#34d399",
    ring_color: "#10b981",
  },
  {
    id: "sherlock",
    name: "Détective Victorien",
    emoji: "🕵️",
    tagline: "Déductif, brillant & observateur",
    default_google_voice: "Charon",
    default_elevenlabs_voice: "onwK4e9ZLuTAKqWW03F9",
    visual_variant: "sherlock",
    accent_color: "#fbbf24",
    ring_color: "#d97706",
  },
  {
    id: "robot_sarcastique",
    name: "IA Sarcastique (TARS)",
    emoji: "🤖",
    tagline: "Humour sec à 85 %, piquant mais ultra-fiable",
    default_google_voice: "Iapetus",
    default_elevenlabs_voice: "N2lVS1w4EtoT3dr4eOWO",
    visual_variant: "robot_sarcastique",
    accent_color: "#fb923c",
    ring_color: "#94a3b8",
  },
  {
    id: "philosophe_zen",
    name: "Sage Stoïcien",
    emoji: "🪷",
    tagline: "Calme, posé & clairvoyant",
    default_google_voice: "Enceladus",
    default_elevenlabs_voice: "XB0fDUnXU5powFXDhCwa",
    visual_variant: "philosophe_zen",
    accent_color: "#5eead4",
    ring_color: "#14b8a6",
  },
  {
    id: "coach_spartiate",
    name: "Coach d'Action",
    emoji: "🔥",
    tagline: "Énergique, direct & orienté décision",
    default_google_voice: "Fenrir",
    default_elevenlabs_voice: "N2lVS1w4EtoT3dr4eOWO",
    visual_variant: "coach_spartiate",
    accent_color: "#fb7185",
    ring_color: "#f97316",
  },
  {
    id: "savant_excentrique",
    name: "Savant Excentrique",
    emoji: "🧪",
    tagline: "Curieux, pétillant & vulgarisateur génial",
    default_google_voice: "Puck",
    default_elevenlabs_voice: "Xb7hH8MSUJpSbSDYk0k2",
    visual_variant: "savant_excentrique",
    accent_color: "#c084fc",
    ring_color: "#4ade80",
  },
  {
    id: "commandant_stellaire",
    name: "Officier de Passerelle",
    emoji: "🛸",
    tagline: "Tactique, précis & comptes rendus spatiaux",
    default_google_voice: "Schedar",
    default_elevenlabs_voice: "XB0fDUnXU5powFXDhCwa",
    visual_variant: "commandant_stellaire",
    accent_color: "#60a5fa",
    ring_color: "#818cf8",
  },
  {
    id: "pirate_corsaire",
    name: "Capitaine Corsaire",
    emoji: "🏴‍☠️",
    tagline: "Flamboyant, gouailleur & loyal au poste",
    default_google_voice: "Algenib",
    default_elevenlabs_voice: "JBFqnCBsd6RMkjVDRZzb",
    visual_variant: "pirate_corsaire",
    accent_color: "#facc15",
    ring_color: "#06b6d4",
  },
  {
    id: "barman_minuit",
    name: "Confident de Minuit",
    emoji: "🥃",
    tagline: "Feutré, chaleureux & club de jazz",
    default_google_voice: "Algieba",
    default_elevenlabs_voice: "XB0fDUnXU5powFXDhCwa",
    visual_variant: "barman_minuit",
    accent_color: "#f472b6",
    ring_color: "#d97706",
  },
];

export interface JarvisConfigPayload {
  enabled: boolean;
  https_port?: number;
  realtime_model: string;
  default_google_voice: string;
  default_tts_provider: JarvisTtsProvider | "none";
  tts_providers: {
    google: boolean;
    elevenlabs: boolean;
  };
  elevenlabs_voices: Array<{ id: string; name: string; tone: string }>;
  default_elevenlabs_voice: string;
  default_persona?: string;
  personas?: JarvisPersonaOption[];
  stt_provider: string | null;
  default_routes?: {
    stt: string;
    llm: string;
    tts: string;
  };
}

export interface JarvisRouteTelemetry {
  stt: string;
  llm: string;
  tts: string;
}

export type JarvisStreamEvent =
  | { type: "status"; data: { phase?: string; message?: string; model?: string } }
  | { type: "route_info"; data: JarvisRouteTelemetry }
  | { type: "user_transcript"; data: { text: string; message: Message } }
  | { type: "spoken_delta"; data: { text: string } }
  | { type: "hud_delta"; data: { text: string } }
  | { type: "tool_action"; data: { action: ChatToolAction } }
  | {
      type: "audio_chunk";
      data: {
        index: number;
        text: string;
        mime_type: string;
        audio_b64: string;
        speech_ack?: boolean;
      };
    }
  | { type: "tts_warning"; data: { message: string } }
  | { type: "no_speech"; data: { message: string; stt_route?: string } }
  | {
      type: "done";
      data: { message: Message; conversation: Conversation; model_used?: string };
    }
  | { type: "error"; data: { message: string } };

export interface JarvisNoteItem {
  id: string;
  title: string;
  content: string;
  tags: string[];
  pinned: boolean;
  created_at: string;
  updated_at: string;
}

export interface JarvisReminderItem {
  id: string;
  title: string;
  due_at: string;
  status: string;
  is_due: boolean;
  announced: boolean;
  fired_at: string | null;
  created_at: string;
}

export interface JarvisWebhookItem {
  id: string;
  slug: string;
  label: string;
  target_url: string;
  http_method: string;
  has_secret_header: boolean;
  secret_header_name: string;
  enabled: boolean;
  last_triggered_at: string | null;
  last_status_code: number | null;
  created_at: string;
}

export interface JarvisBackgroundTaskItem {
  id: string;
  kind: string;
  title: string;
  prompt: string;
  status: "running" | "completed" | "failed";
  step_title: string;
  result_markdown: string;
  spoken_summary: string;
  error_message: string;
  notified: boolean;
  created_at: string;
  completed_at: string | null;
}

export interface JarvisUserState {
  notes: JarvisNoteItem[];
  active_reminders: JarvisReminderItem[];
  due_reminders: JarvisReminderItem[];
  webhooks: JarvisWebhookItem[];
  tasks: JarvisBackgroundTaskItem[];
}

export function buildLanHttpsUrl(
  httpsPort = 3443,
  loc?: {
    protocol: string;
    hostname: string;
    pathname: string;
    search: string;
  },
  isSecure?: boolean,
): string | null {
  const secure =
    typeof isSecure === "boolean"
      ? isSecure
      : typeof window !== "undefined"
        ? Boolean(window.isSecureContext)
        : true;
  if (secure) return null;

  const targetLoc =
    loc ??
    (typeof window !== "undefined"
      ? {
          protocol: window.location.protocol,
          hostname: window.location.hostname,
          pathname: window.location.pathname,
          search: window.location.search,
        }
      : null);
  if (!targetLoc || !targetLoc.hostname) return null;

  const cleanPort = Number.isFinite(httpsPort) && httpsPort > 0 ? Math.trunc(httpsPort) : 3443;
  const portSuffix = cleanPort === 443 ? "" : `:${cleanPort}`;
  return `https://${targetLoc.hostname}${portSuffix}${targetLoc.pathname || "/"}${targetLoc.search || ""}`;
}

export async function fetchJarvisState(): Promise<JarvisUserState> {
  return api<JarvisUserState>("/jarvis/state");
}

export async function ackJarvisTask(taskId: string): Promise<void> {
  await api(`/jarvis/tasks/${encodeURIComponent(taskId)}/ack`, { method: "POST" });
}

export async function ackJarvisReminder(reminderId: string): Promise<void> {
  await api(`/jarvis/reminders/${encodeURIComponent(reminderId)}/ack`, { method: "POST" });
}

export async function dismissJarvisReminder(reminderId: string): Promise<void> {
  await api(`/jarvis/reminders/${encodeURIComponent(reminderId)}/dismiss`, { method: "POST" });
}

export async function deleteJarvisNote(noteId: string): Promise<void> {
  await api(`/jarvis/notes/${encodeURIComponent(noteId)}`, { method: "DELETE" });
}

export async function upsertJarvisWebhook(input: {
  slug: string;
  label: string;
  target_url: string;
  http_method?: string;
  secret_header_name?: string;
  secret_header_value?: string;
}): Promise<JarvisWebhookItem> {
  return api<JarvisWebhookItem>("/jarvis/webhooks", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function deleteJarvisWebhook(webhookId: string): Promise<void> {
  await api(`/jarvis/webhooks/${encodeURIComponent(webhookId)}`, { method: "DELETE" });
}

export interface JarvisTurnRequest {
  conversationId: string;
  audioBlob?: Blob;
  audioFilename?: string;
  text?: string;
  language?: string;
  modelMode?: JarvisModelMode;
  modelOverride?: string;
  ttsProvider?: JarvisTtsProvider;
  voice?: string;
  tone?: string;
  persona?: string;
  ttsEnabled?: boolean;
  signal?: AbortSignal;
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "/api";

/**
 * Parse un bloc SSE individuel (`event: ...\ndata: ...`) émis par `/api/conversations/{id}/jarvis`.
 */
export function parseJarvisSseBlock(rawBlock: string): JarvisStreamEvent | null {
  const trimmed = rawBlock.trim();
  if (!trimmed) return null;

  let eventName = "message";
  const dataLines: string[] = [];

  for (const line of trimmed.split(/\r?\n/)) {
    if (line.startsWith("event:")) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart());
    }
  }

  if (dataLines.length === 0) return null;
  const rawData = dataLines.join("\n");
  try {
    const parsed = JSON.parse(rawData) as Record<string, unknown>;
    return { type: eventName, data: parsed } as JarvisStreamEvent;
  } catch {
    return null;
  }
}

/**
 * Consomme un flux `ReadableStream<Uint8Array>` SSE et invoque `onEvent` au fil de l'eau.
 */
export async function consumeJarvisSseStream(
  stream: ReadableStream<Uint8Array>,
  onEvent: (event: JarvisStreamEvent) => void,
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sepIdx = buffer.indexOf("\n\n");
      let crlfIdx = buffer.indexOf("\r\n\r\n");
      while (sepIdx !== -1 || crlfIdx !== -1) {
        const useCrlf = crlfIdx !== -1 && (sepIdx === -1 || crlfIdx < sepIdx);
        const cutAt = useCrlf ? crlfIdx : sepIdx;
        const sepLen = useCrlf ? 4 : 2;
        const rawBlock = buffer.slice(0, cutAt);
        buffer = buffer.slice(cutAt + sepLen);

        const ev = parseJarvisSseBlock(rawBlock);
        if (ev) onEvent(ev);

        sepIdx = buffer.indexOf("\n\n");
        crlfIdx = buffer.indexOf("\r\n\r\n");
      }
    }
    buffer += decoder.decode();
    const trailing = parseJarvisSseBlock(buffer);
    if (trailing) onEvent(trailing);
  } finally {
    reader.releaseLock();
  }
}

export async function streamJarvisTurn(
  req: JarvisTurnRequest,
  onEvent: (event: JarvisStreamEvent) => void,
): Promise<void> {
  const form = new FormData();
  if (req.audioBlob) {
    form.append("audio", req.audioBlob, req.audioFilename || "jarvis.wav");
  }
  if (req.text && req.text.trim()) {
    form.append("text", req.text.trim());
  }
  form.append("language", req.language || "fr");
  form.append("model_mode", req.modelMode || "realtime");
  if (req.modelOverride) {
    form.append("model_override", req.modelOverride);
  }
  form.append("tts_provider", req.ttsProvider || "google");
  if (req.voice) {
    form.append("voice", req.voice);
  }
  if (req.tone && req.tone !== "natural") {
    form.append("tone", req.tone);
  }
  if (req.persona) {
    form.append("persona", req.persona);
  }
  form.append("tts_enabled", req.ttsEnabled === false ? "false" : "true");

  const response = await fetch(
    `${API_BASE}/conversations/${encodeURIComponent(req.conversationId)}/jarvis`,
    {
      method: "POST",
      credentials: "include",
      body: form,
      signal: req.signal,
    },
  );

  if (!response.ok || !response.body) {
    let detail = `Erreur HTTP ${response.status}`;
    try {
      const payload = (await response.json()) as { detail?: string };
      if (typeof payload?.detail === "string" && payload.detail) {
        detail = payload.detail;
      }
    } catch {
      // Corps d'erreur non JSON
    }
    throw new ApiError(detail, response.status);
  }

  await consumeJarvisSseStream(response.body, onEvent);
}

function base64ToBlob(b64: string, mimeType: string): Blob {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || "audio/wav" });
}

interface QueuedAudioSegment {
  index: number;
  text: string;
  objectUrl: string;
}

export interface JarvisSpeechQueueCallbacks {
  onStateChange?: (state: {
    speaking: boolean;
    paused: boolean;
    activeSegmentText: string;
  }) => void;
  onDrained?: () => void;
  onError?: (message: string) => void;
}

/**
 * File de lecture audio séquentielle ordonnée phrase par phrase pour Jarvis.
 * Démarre la lecture dès l'arrivée du segment 0 pendant que les segments suivants arrivent en SSE,
 * et supporte une interruption instantanée (< 10 ms) sans fuite d'ObjectURL.
 */
export class JarvisSpeechQueue {
  private pending = new Map<number, QueuedAudioSegment>();
  private nextExpectedIndex = 0;
  private activeAudio: HTMLAudioElement | null = null;
  private activeUrl: string | null = null;
  private activeText = "";
  private paused = false;
  private playbackRate = 1.0;
  private streamFinished = false;
  private drainedNotified = false;
  private callbacks: JarvisSpeechQueueCallbacks;

  constructor(callbacks: JarvisSpeechQueueCallbacks = {}) {
    this.callbacks = callbacks;
  }

  setPlaybackRate(rate: number): void {
    this.playbackRate = rate;
    if (this.activeAudio) {
      this.activeAudio.playbackRate = rate;
    }
  }

  resetForNewTurn(): void {
    this.stopImmediate();
    this.nextExpectedIndex = 0;
    this.streamFinished = false;
    this.drainedNotified = false;
  }

  enqueue(index: number, text: string, audioB64: string, mimeType: string): void {
    if (!audioB64) return;
    const blob = base64ToBlob(audioB64, mimeType);
    const objectUrl = URL.createObjectURL(blob);
    this.pending.set(index, { index, text, objectUrl });
    this.pump();
  }

  markStreamComplete(): void {
    this.streamFinished = true;
    this.checkDrained();
  }

  togglePause(): void {
    if (!this.activeAudio) return;
    if (this.paused) {
      this.paused = false;
      void this.activeAudio.play().catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : "Lecture audio bloquée par le navigateur.";
        this.callbacks.onError?.(msg);
      });
    } else {
      this.paused = true;
      this.activeAudio.pause();
    }
    this.emitState();
  }

  stopImmediate(): void {
    if (this.activeAudio) {
      this.activeAudio.onended = null;
      this.activeAudio.onerror = null;
      this.activeAudio.pause();
      this.activeAudio.src = "";
      this.activeAudio = null;
    }
    if (this.activeUrl) {
      URL.revokeObjectURL(this.activeUrl);
      this.activeUrl = null;
    }
    for (const seg of this.pending.values()) {
      URL.revokeObjectURL(seg.objectUrl);
    }
    this.pending.clear();
    this.activeText = "";
    this.paused = false;
    this.emitState();
  }

  isSpeaking(): boolean {
    return this.activeAudio !== null || this.pending.size > 0;
  }

  private pump(): void {
    if (this.activeAudio !== null || this.paused) return;

    let seg = this.pending.get(this.nextExpectedIndex);
    if (!seg && this.streamFinished && this.pending.size > 0) {
      // Si un segment intermédiaire était vide/omis, avancer au plus petit index restant
      const minIndex = Math.min(...this.pending.keys());
      this.nextExpectedIndex = minIndex;
      seg = this.pending.get(minIndex);
    }
    if (!seg) {
      this.checkDrained();
      return;
    }

    this.pending.delete(seg.index);
    this.nextExpectedIndex = seg.index + 1;
    this.activeUrl = seg.objectUrl;
    this.activeText = seg.text;

    const audio = new Audio(seg.objectUrl);
    audio.playbackRate = this.playbackRate;
    this.activeAudio = audio;
    this.emitState();

    const cleanupCurrentAndAdvance = () => {
      if (this.activeAudio !== audio) return;
      this.activeAudio = null;
      if (this.activeUrl) {
        URL.revokeObjectURL(this.activeUrl);
        this.activeUrl = null;
      }
      this.activeText = "";
      this.emitState();
      this.pump();
    };

    audio.onended = cleanupCurrentAndAdvance;
    audio.onerror = cleanupCurrentAndAdvance;

    void audio.play().catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : "Lecture automatique refusée par le navigateur.";
      this.callbacks.onError?.(msg);
      cleanupCurrentAndAdvance();
    });
  }

  private emitState(): void {
    this.callbacks.onStateChange?.({
      speaking: this.activeAudio !== null,
      paused: this.paused,
      activeSegmentText: this.activeText,
    });
  }

  private checkDrained(): void {
    if (
      this.streamFinished &&
      this.activeAudio === null &&
      this.pending.size === 0 &&
      !this.drainedNotified
    ) {
      this.drainedNotified = true;
      this.callbacks.onDrained?.();
    }
  }
}
