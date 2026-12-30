/**
 * Helpers purs (sans DOM) pour les 4 Tuteurs IA des Fiches de Lecture.
 */

export type BookTutorPersona = "socrates" | "professor" | "feynman" | "coach";

export interface BookTutorPersonaMeta {
  id: BookTutorPersona;
  label: string;
  desc: string;
  openingHint: string;
}

export const BOOK_TUTOR_PERSONAS: ReadonlyArray<BookTutorPersonaMeta> = [
  {
    id: "socrates",
    label: "Socrate",
    desc: "Déclic · Énigme sur le livre en 4 échanges sans jargon",
    openingHint: "Socrate prépare une énigme sur mesure tirée du livre…",
  },
  {
    id: "professor",
    label: "Le Professeur",
    desc: "Explication · Clarifie personnages, thèmes, style et contexte",
    openingHint: "Le Professeur prépare ses pistes d'ouverture sur le livre…",
  },
  {
    id: "feynman",
    label: "Feynman",
    desc: "Élève naïf · Te fait expliquer le livre sans jargon",
    openingHint: "Feynman ouvre ta fiche et prépare sa première question naïve…",
  },
  {
    id: "coach",
    label: "Le Coach",
    desc: "Entraînement · Mini-défis, contrôle de lecture et citations",
    openingHint: "Le Coach prépare ton premier mini-défi sur le livre…",
  },
];

export interface ParsedSseEvent {
  event: string;
  data: Record<string, unknown>;
}

/**
 * Découpe un buffer SSE accumulé en événements complets + reste non terminé.
 */
export function parseSseEventsFromBuffer(buffer: string): {
  events: ParsedSseEvent[];
  rest: string;
} {
  const normalized = buffer.replace(/\r\n/g, "\n");
  const blocks = normalized.split("\n\n");
  const rest = blocks.pop() ?? "";
  const events: ParsedSseEvent[] = [];

  for (const block of blocks) {
    const lines = block.split("\n").filter((ln) => ln.trim().length > 0);
    if (lines.length === 0) continue;
    let eventName = "message";
    const dataParts: string[] = [];
    for (const line of lines) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataParts.push(line.slice(5).trim());
      }
    }
    if (dataParts.length === 0) continue;
    try {
      const parsed = JSON.parse(dataParts.join("\n")) as unknown;
      if (parsed && typeof parsed === "object") {
        events.push({ event: eventName, data: parsed as Record<string, unknown> });
      }
    } catch {
      // Ignorer un bloc JSON malformé sans casser le flux
    }
  }

  return { events, rest };
}

export function formatBookTutorModelLabel(modelId?: string | null): string | null {
  if (!modelId) return null;
  const low = modelId.toLowerCase();
  if (low === "demo-book-tutor") return "Mode Démo";
  if (low.includes("3.8-flash")) return "Gemini 3.8 Flash";
  if (low.includes("3.5-flash-lite")) return "Gemini 3.5 Flash-Lite";
  if (low.includes("helium") || low.includes("hydrogen")) return "Gemini Helium";
  if (low.includes("neon")) return "Gemini 4 Neon";
  if (low.includes("carbon")) return "Gemini 4 Carbon";
  return modelId;
}
