/**
 * Client API typé & lecteur SSE pour le module « Fiche Slides » Finance
 * (`/api/finance/slides/*` — Gemini 4 Neon + Nano Banana 3).
 */

import { api } from "@/lib/api";

export type FinanceSlideStyleId = "sketchnote_fun" | "comics_pop" | "whiteboard_markers";

export type FinanceSlideStylePreset = {
  id: FinanceSlideStyleId;
  name: string;
  tagline: string;
  colors: Record<string, string>;
};

export type FinanceSlidePresetsResponse = {
  styles: FinanceSlideStylePreset[];
  slide_counts: number[];
  default_slide_count: number;
  default_style: FinanceSlideStyleId;
  aspect_ratio: string;
  image_size: string;
  text_model: string;
  image_model: string;
};

export type FinanceSlideItem = {
  slide_number: number;
  role: string;
  title: string;
  subtitle: string;
  brief_markdown: string;
  visual_elements: string[];
  visual_prompt: string;
  image_id: string | null;
  image_url: string | null;
  model_used: string;
  status: "ready" | "error" | "pending" | string;
  error: string | null;
};

export type FinanceSlideDeck = {
  id: string;
  symbol: string;
  company_name: string;
  slide_count: number;
  style_preset: FinanceSlideStyleId | string;
  include_web_search: boolean;
  status: "ready" | "partial" | "error" | string;
  text_model: string;
  image_model: string;
  sources_used: string[];
  slides: FinanceSlideItem[];
  created_at: string | null;
  updated_at: string | null;
};

export type FinanceSlideProgressEvent = {
  stage: "collecting" | "synthesizing" | "rendering";
  message: string;
  step: number;
  total_steps: number;
  slide_number?: number;
  slide_count?: number;
  sources_used?: string[];
};

export type FinanceSlideCount = 1 | 2 | 3 | 4 | 5;

export type GenerateFinanceSlidesPayload = {
  symbol: string;
  slide_count: FinanceSlideCount;
  style_preset: FinanceSlideStyleId;
  include_web_search: boolean;
};

export type RegenerateFinanceSlidePayload = {
  title?: string;
  subtitle?: string;
  brief_markdown?: string;
  instruction?: string;
  style_preset?: FinanceSlideStyleId;
};

export async function fetchFinanceSlidePresets(signal?: AbortSignal): Promise<FinanceSlidePresetsResponse> {
  return api<FinanceSlidePresetsResponse>("/finance/slides/presets", { signal });
}

export async function listFinanceSlideDecks(
  symbol: string,
  signal?: AbortSignal,
): Promise<FinanceSlideDeck[]> {
  const qs = symbol.trim() ? `?symbol=${encodeURIComponent(symbol.trim().toUpperCase())}` : "";
  return api<FinanceSlideDeck[]>(`/finance/slides${qs}`, { signal });
}

export async function regenerateFinanceSlide(
  deckId: string,
  slideNumber: number,
  payload: RegenerateFinanceSlidePayload,
): Promise<FinanceSlideDeck> {
  return api<FinanceSlideDeck>(`/finance/slides/${encodeURIComponent(deckId)}/slides/${slideNumber}/regenerate`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function deleteFinanceSlideDeck(deckId: string): Promise<void> {
  await api<void>(`/finance/slides/${encodeURIComponent(deckId)}`, {
    method: "DELETE",
  });
}

export function getFinanceSlideDeckPdfUrl(deckId: string): string {
  return `/api/finance/slides/${encodeURIComponent(deckId)}/pdf`;
}

export async function generateFinanceSlidesStream(
  payload: GenerateFinanceSlidesPayload,
  handlers: {
    signal?: AbortSignal;
    onProgress?: (ev: FinanceSlideProgressEvent) => void;
    onSlide?: (slide: FinanceSlideItem) => void;
  } = {},
): Promise<FinanceSlideDeck> {
  const res = await fetch("/api/finance/slides/generate-stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: handlers.signal,
  });

  if (!res.ok) {
    let detail = `Erreur HTTP ${res.status}`;
    try {
      const parsed = (await res.json()) as { detail?: string };
      if (parsed?.detail) detail = parsed.detail;
    } catch {
      // ignore non-json error body
    }
    throw new Error(detail);
  }

  if (!res.body) {
    throw new Error("Flux SSE indisponible.");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let finalDeck: FinanceSlideDeck | null = null;
  let streamError: string | null = null;

  const processBlock = (block: string) => {
    const lines = block.split("\n");
    let eventName = "message";
    const dataLines: string[] = [];
    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) return;
    const rawData = dataLines.join("\n");
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawData) as Record<string, unknown>;
    } catch {
      return;
    }
    if (eventName === "progress" && handlers.onProgress) {
      handlers.onProgress(parsed as unknown as FinanceSlideProgressEvent);
    } else if (eventName === "slide" && handlers.onSlide) {
      handlers.onSlide(parsed as unknown as FinanceSlideItem);
    } else if (eventName === "done" && parsed.deck) {
      finalDeck = parsed.deck as FinanceSlideDeck;
    } else if (eventName === "error") {
      streamError = typeof parsed.detail === "string" ? parsed.detail : "Erreur lors de la génération.";
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx = buffer.indexOf("\n\n");
      while (idx !== -1) {
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        if (block.trim()) processBlock(block);
        idx = buffer.indexOf("\n\n");
      }
    }
    if (buffer.trim()) {
      processBlock(buffer);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }

  if (streamError) {
    throw new Error(streamError);
  }
  if (!finalDeck) {
    throw new Error("La génération s'est terminée sans retourner de fiche.");
  }
  return finalDeck;
}
