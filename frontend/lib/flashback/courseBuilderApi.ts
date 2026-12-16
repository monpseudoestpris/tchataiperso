import { useSyncExternalStore } from "react";
import type { CourseMode } from "./localFirstStore";

export type CourseGenMode = "new_course" | "append_course";
export type CourseGenStatus =
  | "outline_draft"
  | "generating"
  | "paused"
  | "completed"
  | "failed";
export type ExpertiseLevel =
  | "debutant"
  | "lycee"
  | "superieur"
  | "avance"
  | "expert"
  | "loisir_decouverte"
  | "loisir_pratique"
  | "loisir_perfectionnement";
export type CourseFormatDepth = "essentiel" | "complet" | "exhaustif";

export interface CourseOutlinePartDto {
  index: number;
  title: string;
  objective: string;
  key_points: string[];
  status: "pending" | "generating" | "done" | "error";
  summary: string;
  document_id: string | null;
  image_url: string | null;
  videos?: Array<{
    video_id: string;
    url: string;
    title: string;
    author?: string;
    duration?: string;
    point_covered?: string;
    summary?: string;
    key_moments?: Array<{ seconds: number; label: string; timestamp: string; url: string }>;
  }>;
  model_used: string;
  error_message: string | null;
}

export interface CourseOutlineDto {
  title: string;
  subtitle: string;
  learning_objectives: string[];
  parts: CourseOutlinePartDto[];
}

export interface CourseBuilderSessionDto {
  id: string;
  mode: CourseGenMode;
  status: CourseGenStatus;
  subject_id: string | null;
  theme_id: string | null;
  course_id: string | null;
  subject_name: string;
  theme_title: string;
  topic: string;
  expertise_level: ExpertiseLevel;
  expertise_detail: string;
  format_depth: CourseFormatDepth;
  course_mode: CourseMode;
  native_language: string;
  target_language: string | null;
  custom_instruction: string;
  generate_illustrations: boolean;
  include_youtube_videos?: boolean;
  outline: CourseOutlineDto;
  created_at: string;
  updated_at: string;
}

export interface CreateBuilderSessionPayload {
  mode: CourseGenMode;
  subject_id?: string | null;
  theme_id?: string | null;
  course_id?: string | null;
  subject_name: string;
  theme_title: string;
  topic: string;
  expertise_level: ExpertiseLevel;
  expertise_detail?: string;
  format_depth: CourseFormatDepth;
  course_mode: CourseMode;
  native_language: string;
  target_language?: string | null;
  custom_instruction?: string;
  generate_illustrations?: boolean;
  include_youtube_videos?: boolean;
}

export interface GeneratePartResultDto {
  session: CourseBuilderSessionDto;
  course_id: string;
  document_id: string;
  part_index: number;
  model_used: string;
}

const VALIDATION_FIELD_LABELS: Record<string, string> = {
  topic: "Sujet du cours",
  theme_title: "Thème",
  subject_name: "Matière",
  expertise_detail: "Précision sur le niveau",
  custom_instruction: "Consigne pédagogique",
  target_language: "Langue cible",
  native_language: "Langue source",
  course_id: "Cours cible",
};

async function readApiError(resp: Response, fallback: string): Promise<string> {
  const body = (await resp.json().catch(() => null)) as { detail?: unknown } | null;
  if (body && typeof body.detail === "string" && body.detail.trim()) {
    return body.detail;
  }
  if (body && Array.isArray(body.detail) && body.detail.length > 0) {
    const messages = body.detail
      .map((item) => {
        if (!item || typeof item !== "object") {
          return null;
        }
        const entry = item as { loc?: unknown; msg?: unknown };
        const msg = typeof entry.msg === "string" ? entry.msg.trim() : "";
        if (!msg) {
          return null;
        }
        const locArr = Array.isArray(entry.loc) ? entry.loc : [];
        const rawField = locArr.length > 0 ? String(locArr[locArr.length - 1]) : "";
        const fieldLabel = VALIDATION_FIELD_LABELS[rawField] || rawField;
        return fieldLabel && fieldLabel !== "body" ? `${fieldLabel} : ${msg}` : msg;
      })
      .filter((m): m is string => Boolean(m));
    if (messages.length > 0) {
      return messages.slice(0, 2).join(" · ");
    }
  }
  return fallback;
}

export async function listBuilderSessions(
  fetcher: typeof fetch = fetch,
): Promise<CourseBuilderSessionDto[]> {
  const resp = await fetcher("/api/flashback/course-builder/sessions");
  if (!resp.ok) {
    throw new Error(await readApiError(resp, `Erreur HTTP ${resp.status}.`));
  }
  const data = (await resp.json()) as { sessions?: CourseBuilderSessionDto[] };
  return Array.isArray(data.sessions) ? data.sessions : [];
}

export async function createBuilderSession(
  payload: CreateBuilderSessionPayload,
  fetcher: typeof fetch = fetch,
): Promise<CourseBuilderSessionDto> {
  const resp = await fetcher("/api/flashback/course-builder/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    throw new Error(await readApiError(resp, "Impossible de générer le plan du cours."));
  }
  const data = (await resp.json()) as { session: CourseBuilderSessionDto };
  return data.session;
}

export async function getBuilderSession(
  sessionId: string,
  fetcher: typeof fetch = fetch,
): Promise<CourseBuilderSessionDto> {
  const resp = await fetcher(`/api/flashback/course-builder/sessions/${encodeURIComponent(sessionId)}`);
  if (!resp.ok) {
    throw new Error(await readApiError(resp, "Session introuvable."));
  }
  const data = (await resp.json()) as { session: CourseBuilderSessionDto };
  return data.session;
}

export async function refineBuilderOutline(
  sessionId: string,
  feedback: string,
  fetcher: typeof fetch = fetch,
): Promise<CourseBuilderSessionDto> {
  const resp = await fetcher(
    `/api/flashback/course-builder/sessions/${encodeURIComponent(sessionId)}/refine-outline`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ feedback }),
    },
  );
  if (!resp.ok) {
    throw new Error(await readApiError(resp, "Impossible d'ajuster le plan."));
  }
  const data = (await resp.json()) as { session: CourseBuilderSessionDto };
  return data.session;
}

export async function saveBuilderOutline(
  sessionId: string,
  outline: {
    title: string;
    subtitle: string;
    learning_objectives: string[];
    parts: Array<{ title: string; objective: string; key_points: string[] }>;
  },
  fetcher: typeof fetch = fetch,
): Promise<CourseBuilderSessionDto> {
  const resp = await fetcher(
    `/api/flashback/course-builder/sessions/${encodeURIComponent(sessionId)}/outline`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(outline),
    },
  );
  if (!resp.ok) {
    throw new Error(await readApiError(resp, "Impossible d'enregistrer les modifications du plan."));
  }
  const data = (await resp.json()) as { session: CourseBuilderSessionDto };
  return data.session;
}

export async function validateBuilderSession(
  sessionId: string,
  fetcher: typeof fetch = fetch,
): Promise<CourseBuilderSessionDto> {
  const resp = await fetcher(
    `/api/flashback/course-builder/sessions/${encodeURIComponent(sessionId)}/validate`,
    { method: "POST" },
  );
  if (!resp.ok) {
    throw new Error(await readApiError(resp, "Impossible de valider le plan."));
  }
  const data = (await resp.json()) as { session: CourseBuilderSessionDto };
  return data.session;
}

export async function generateBuilderPart(
  sessionId: string,
  partIndex: number,
  regenerationInstruction = "",
  fetcher: typeof fetch = fetch,
): Promise<GeneratePartResultDto> {
  const resp = await fetcher(
    `/api/flashback/course-builder/sessions/${encodeURIComponent(sessionId)}/parts/${partIndex}/generate`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ regeneration_instruction: regenerationInstruction }),
    },
  );
  if (!resp.ok) {
    throw new Error(
      await readApiError(resp, `Échec sur la partie ${partIndex + 1} (HTTP ${resp.status}).`),
    );
  }
  return (await resp.json()) as GeneratePartResultDto;
}

export async function pauseBuilderSession(
  sessionId: string,
  fetcher: typeof fetch = fetch,
): Promise<CourseBuilderSessionDto> {
  const resp = await fetcher(
    `/api/flashback/course-builder/sessions/${encodeURIComponent(sessionId)}/pause`,
    { method: "POST" },
  );
  if (!resp.ok) {
    throw new Error(await readApiError(resp, "Impossible de mettre en pause."));
  }
  const data = (await resp.json()) as { session: CourseBuilderSessionDto };
  return data.session;
}

export interface BuilderRunnerState {
  activeSession: CourseBuilderSessionDto | null;
  isRunning: boolean;
  activePartIndex: number | null;
  stepByStep: boolean;
  pauseRequested: boolean;
  lastError: string | null;
}

const INITIAL_RUNNER_STATE: BuilderRunnerState = Object.freeze({
  activeSession: null,
  isRunning: false,
  activePartIndex: null,
  stepByStep: false,
  pauseRequested: false,
  lastError: null,
});

type Listener = () => void;

export class CourseBuilderRunner {
  private state: BuilderRunnerState = INITIAL_RUNNER_STATE;
  private readonly listeners = new Set<Listener>();
  private runToken = 0;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): BuilderRunnerState => this.state;

  private updateState(patch: Partial<BuilderRunnerState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener();
    }
  }

  setSession(session: CourseBuilderSessionDto | null): void {
    this.updateState({ activeSession: session, lastError: null });
  }

  setStepByStep(enabled: boolean): void {
    this.updateState({ stepByStep: enabled });
  }

  async requestPause(fetcher: typeof fetch = fetch): Promise<void> {
    this.updateState({ pauseRequested: true });
    const current = this.state.activeSession;
    if (!current) {
      return;
    }
    try {
      const paused = await pauseBuilderSession(current.id, fetcher);
      this.updateState({ activeSession: paused });
    } catch {
      // Le flag pauseRequested arrêtera la boucle dès la fin de la partie courante
    }
  }

  async runRemainingParts(
    initialSession: CourseBuilderSessionDto,
    options?: {
      onPartReady?: (courseId: string, session: CourseBuilderSessionDto) => void;
      onError?: (msg: string) => void;
      fetcher?: typeof fetch;
    },
  ): Promise<CourseBuilderSessionDto> {
    const fetcher = options?.fetcher ?? fetch;
    const myToken = ++this.runToken;
    let current = initialSession;

    this.updateState({
      activeSession: current,
      isRunning: true,
      pauseRequested: false,
      lastError: null,
    });

    try {
      while (myToken === this.runToken) {
        if (this.state.pauseRequested) {
          const paused = await pauseBuilderSession(current.id, fetcher).catch(() => current);
          this.updateState({
            activeSession: paused,
            isRunning: false,
            activePartIndex: null,
          });
          return paused;
        }

        const nextPart = current.outline.parts.find(
          (p) => p.status === "pending" || p.status === "error",
        );
        if (!nextPart) {
          this.updateState({
            activeSession: current,
            isRunning: false,
            activePartIndex: null,
          });
          return current;
        }

        this.updateState({
          activePartIndex: nextPart.index,
          lastError: null,
        });

        const res = await generateBuilderPart(current.id, nextPart.index, "", fetcher);
        current = res.session;
        this.updateState({ activeSession: current });
        options?.onPartReady?.(res.course_id, current);

        const stillPending = current.outline.parts.some(
          (p) => p.status === "pending" || p.status === "error",
        );
        if (this.state.stepByStep && stillPending) {
          const paused = await pauseBuilderSession(current.id, fetcher).catch(() => current);
          this.updateState({
            activeSession: paused,
            isRunning: false,
            activePartIndex: null,
          });
          return paused;
        }
      }
      return current;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erreur pendant la rédaction du cours.";
      const refreshed = await getBuilderSession(current.id, fetcher).catch(() => current);
      this.updateState({
        activeSession: refreshed,
        isRunning: false,
        activePartIndex: null,
        lastError: msg,
      });
      options?.onError?.(msg);
      return refreshed;
    }
  }

  async regenerateSinglePart(
    sessionId: string,
    partIndex: number,
    instruction: string,
    options?: {
      onPartReady?: (courseId: string, session: CourseBuilderSessionDto) => void;
      onError?: (msg: string) => void;
      fetcher?: typeof fetch;
    },
  ): Promise<CourseBuilderSessionDto | null> {
    const fetcher = options?.fetcher ?? fetch;
    this.updateState({ isRunning: true, activePartIndex: partIndex, lastError: null });
    try {
      const res = await generateBuilderPart(sessionId, partIndex, instruction, fetcher);
      this.updateState({
        activeSession: res.session,
        isRunning: false,
        activePartIndex: null,
      });
      options?.onPartReady?.(res.course_id, res.session);
      return res.session;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Impossible de régénérer cette partie.";
      this.updateState({
        isRunning: false,
        activePartIndex: null,
        lastError: msg,
      });
      options?.onError?.(msg);
      return null;
    }
  }

  reset(): void {
    this.runToken += 1;
    this.state = INITIAL_RUNNER_STATE;
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const courseBuilderRunner = new CourseBuilderRunner();

export function useCourseBuilderRunner(): BuilderRunnerState {
  return useSyncExternalStore(
    courseBuilderRunner.subscribe,
    courseBuilderRunner.getSnapshot,
    () => INITIAL_RUNNER_STATE,
  );
}
