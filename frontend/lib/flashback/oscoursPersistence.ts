import { safeGetStorageItem, safeRemoveStorageItem, safeSetStorageItem } from "@/lib/safe-storage";
import type {
  OscoursAnalogyUniverse,
  OscoursContextualTrigger,
  OscoursSessionDto,
} from "./oscoursApi";
import type { OscoursDiagnosticAnswer, OscoursDiagnosticQuizDto } from "./oscoursDiagnostic";

const LAST_SESSION_PREFIX = "clair_oscours_last_session_v1:";
const DIAGNOSTIC_CACHE_PREFIX = "clair_oscours_diag_v1:";
const UI_DRAFT_PREFIX = "clair_oscours_ui_draft_v1:";

const VALID_UNIVERSES = new Set<string>([
  "auto",
  "cuisine",
  "jeu_video",
  "sport",
  "cinema",
  "route",
  "musique",
  "bricolage",
]);

export interface OscoursUiDraft {
  customTopic: string;
  selectedUniverse: OscoursAnalogyUniverse;
  selectedMicroChoice: Record<string, number>;
  askDraft: string;
}

export interface PersistedOscoursDiagnostic {
  quiz: OscoursDiagnosticQuizDto;
  answers: Record<string, OscoursDiagnosticAnswer>;
  currentIdx: number;
  phase: "quiz" | "result";
  savedAt: string;
}

function normalizeTopic(raw: string | null | undefined): string {
  return String(raw ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export function readLastOscoursSessionId(themeId: string): string | null {
  if (!themeId) return null;
  const raw = safeGetStorageItem(`${LAST_SESSION_PREFIX}${themeId}`);
  return raw && raw.trim() ? raw.trim() : null;
}

export function writeLastOscoursSessionId(themeId: string, sessionId: string | null): void {
  if (!themeId) return;
  const key = `${LAST_SESSION_PREFIX}${themeId}`;
  if (!sessionId || !sessionId.trim()) {
    safeRemoveStorageItem(key);
    return;
  }
  safeSetStorageItem(key, sessionId.trim());
}

/**
 * Sélectionne automatiquement le parcours Oscours à rouvrir au retour sur un thème :
 * priorité à la dernière session consultée si elle existe encore, sinon la plus récente (`sessions[0]`).
 */
export function pickInitialOscoursSession(
  sessions: ReadonlyArray<OscoursSessionDto>,
  preferredSessionId: string | null,
): OscoursSessionDto | null {
  if (sessions.length === 0) {
    return null;
  }
  if (preferredSessionId) {
    const exact = sessions.find((s) => s.id === preferredSessionId);
    if (exact) {
      return exact;
    }
  }
  return sessions[0] ?? null;
}

/**
 * Recherche un parcours déjà enregistré correspondant à un déclencheur SOS contextuel
 * afin d'éviter de régénérer un doublon à chaque clic sur « Oscours ! » depuis le cours.
 */
export function findMatchingOscoursSession(
  sessions: ReadonlyArray<OscoursSessionDto>,
  trigger: OscoursContextualTrigger,
): OscoursSessionDto | null {
  if (sessions.length === 0) {
    return null;
  }
  const triggerCourseId =
    typeof trigger.source_context?.course_id === "string"
      ? trigger.source_context.course_id.trim()
      : "";
  const triggerTopic = normalizeTopic(trigger.target_topic);

  if (trigger.source_origin === "course") {
    if (triggerCourseId) {
      const byCourseId = sessions.find((s) => {
        const ctxCourseId =
          typeof s.source_context?.course_id === "string"
            ? s.source_context.course_id.trim()
            : "";
        return ctxCourseId === triggerCourseId;
      });
      if (byCourseId) {
        return byCourseId;
      }
    }
    if (triggerTopic) {
      const byTopic = sessions.find(
        (s) => s.source_origin === "course" && normalizeTopic(s.target_topic) === triggerTopic,
      );
      if (byTopic) {
        return byTopic;
      }
    }
    return null;
  }

  if (triggerTopic) {
    return (
      sessions.find(
        (s) =>
          s.source_origin === trigger.source_origin &&
          normalizeTopic(s.target_topic) === triggerTopic,
      ) ?? null
    );
  }
  return null;
}

export function readPersistedOscoursDiagnostic(themeId: string): PersistedOscoursDiagnostic | null {
  if (!themeId) return null;
  const raw = safeGetStorageItem(`${DIAGNOSTIC_CACHE_PREFIX}${themeId}`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedOscoursDiagnostic>;
    if (
      !parsed ||
      !parsed.quiz ||
      !Array.isArray(parsed.quiz.questions) ||
      parsed.quiz.questions.length === 0
    ) {
      return null;
    }
    const phase = parsed.phase === "result" ? "result" : "quiz";
    const maxIdx = Math.max(0, parsed.quiz.questions.length - 1);
    const currentIdx =
      typeof parsed.currentIdx === "number" && Number.isFinite(parsed.currentIdx)
        ? Math.max(0, Math.min(maxIdx, Math.floor(parsed.currentIdx)))
        : 0;
    const answers =
      parsed.answers && typeof parsed.answers === "object"
        ? (parsed.answers as Record<string, OscoursDiagnosticAnswer>)
        : {};
    return {
      quiz: parsed.quiz,
      answers,
      currentIdx,
      phase,
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : "",
    };
  } catch {
    return null;
  }
}

export function writePersistedOscoursDiagnostic(
  themeId: string,
  state: PersistedOscoursDiagnostic | null,
): void {
  if (!themeId) return;
  const key = `${DIAGNOSTIC_CACHE_PREFIX}${themeId}`;
  if (!state) {
    safeRemoveStorageItem(key);
    return;
  }
  safeSetStorageItem(key, JSON.stringify(state));
}

export function readOscoursUiDraft(themeId: string): OscoursUiDraft {
  const empty: OscoursUiDraft = {
    customTopic: "",
    selectedUniverse: "auto",
    selectedMicroChoice: {},
    askDraft: "",
  };
  if (!themeId) return empty;
  const raw = safeGetStorageItem(`${UI_DRAFT_PREFIX}${themeId}`);
  if (!raw) return empty;
  try {
    const parsed = JSON.parse(raw) as Partial<OscoursUiDraft>;
    const universe =
      typeof parsed.selectedUniverse === "string" && VALID_UNIVERSES.has(parsed.selectedUniverse)
        ? (parsed.selectedUniverse as OscoursAnalogyUniverse)
        : "auto";
    const microRaw = parsed.selectedMicroChoice;
    const selectedMicroChoice: Record<string, number> = {};
    if (microRaw && typeof microRaw === "object") {
      for (const [k, v] of Object.entries(microRaw)) {
        if (typeof v === "number" && Number.isFinite(v)) {
          selectedMicroChoice[k] = v;
        }
      }
    }
    return {
      customTopic: typeof parsed.customTopic === "string" ? parsed.customTopic : "",
      selectedUniverse: universe,
      selectedMicroChoice,
      askDraft: typeof parsed.askDraft === "string" ? parsed.askDraft : "",
    };
  } catch {
    return empty;
  }
}

export function writeOscoursUiDraft(themeId: string, draft: OscoursUiDraft): void {
  if (!themeId) return;
  safeSetStorageItem(`${UI_DRAFT_PREFIX}${themeId}`, JSON.stringify(draft));
}
