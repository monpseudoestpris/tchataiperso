/**
 * Streaming TTS pipeliné côté client :
 * 1. `StreamingSentenceChunker` découpe un flux SSE Markdown en morceaux propres
 *    (1er morceau rapide de 1–2 phrases, puis par paquets de 2 phrases) sans couper
 *    sur les abréviations (`p. 6`, `fig. 2`, `etc.`), les décimaux (`3.14`) ni les
 *    blocs `<think>` / code / images Markdown `/api/docs/...`.
 * 2. `PipelinedTtsPlayer` pré-génère jusqu'à 2 morceaux audio en parallèle pendant
 *    que l'utilisateur écoute le morceau en cours, puis les enchaîne sans blanc.
 */

import { synthesizeSpeech } from "./voice-api";

const ABBREVIATIONS = new Set([
  "p",
  "pp",
  "fig",
  "figs",
  "cf",
  "ex",
  "etc",
  "m",
  "mr",
  "mme",
  "mlle",
  "dr",
  "pr",
  "st",
  "ste",
  "vol",
  "ch",
  "chap",
  "art",
  "no",
  "nos",
  "vs",
  "al",
  "ed",
  "env",
  "approx",
  "max",
  "min",
]);

const FIRST_CHUNK_MIN_CHARS = 60;
const SOFT_MAX_CHUNK_CHARS = 480;
const HARD_MAX_CHUNK_CHARS = 620;
const MAX_PREFETCH = 2;

export function cleanSpeakableSegment(raw: string): string {
  let text = raw || "";
  // Retirer les images Markdown ![alt](url)
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  // Remplacer les liens Markdown [label](url) par leur libellé
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  // Retirer les citations de pages [p. 6], [pp. 4-5], [Livret, p. 3] qui cassent la diction
  text = text.replace(/\[(?:pp?\.?|pages?)\s*\d[^\]]*\]/gi, " ");
  text = text.replace(/\[[^\]\n]{2,50},\s*(?:pp?\.?|pages?)\s*\d[^\]]*\]/gi, " ");
  // Retirer le formatage Markdown léger (*, _, `, #, >)
  text = text.replace(/^[ \t]*#{1,6}[ \t]+/gm, "");
  text = text.replace(/^[ \t]*>[ \t]?/gm, "");
  text = text.replace(/[*_`~]+/g, "");
  // Normaliser les espaces
  text = text.replace(/\s+/g, " ").trim();
  return text;
}

function isFalseSentenceBoundary(buffer: string, punctIdx: number): boolean {
  const ch = buffer[punctIdx];
  if (ch !== ".") return false;

  const prev = punctIdx > 0 ? buffer[punctIdx - 1] : "";
  const next = punctIdx + 1 < buffer.length ? buffer[punctIdx + 1] : "";

  // Nombre décimal : 3.14 ou 1.5
  if (/\d/.test(prev) && /\d/.test(next)) {
    return true;
  }

  // Points de suspension (...) : laisser le dernier point décider
  if (next === ".") {
    return true;
  }

  // Puce numérotée en début de ligne : "1. " ou "12. "
  const lineStart = buffer.lastIndexOf("\n", punctIdx) + 1;
  const beforeOnLine = buffer.slice(lineStart, punctIdx).trim();
  if (/^\d{1,3}$/.test(beforeOnLine)) {
    return true;
  }

  // Abréviation connue juste avant le point (ex. "p.", "fig.", "etc.", "M.")
  const wordMatch = buffer.slice(Math.max(0, punctIdx - 12), punctIdx).match(/([A-Za-zÀ-ÖØ-öø-ÿ]+)$/);
  if (wordMatch && ABBREVIATIONS.has(wordMatch[1].toLowerCase())) {
    return true;
  }

  return false;
}

function findNextSentenceEnd(buffer: string): number {
  for (let i = 0; i < buffer.length; i += 1) {
    const ch = buffer[i];

    // Saut de paragraphe (\n\n) = fin de bloc naturelle si contenu significatif avant
    if (ch === "\n" && buffer[i + 1] === "\n") {
      if (buffer.slice(0, i).trim().length >= 20) {
        return i + 2;
      }
      continue;
    }

    if (ch === "." || ch === "!" || ch === "?" || ch === "…") {
      const next = buffer[i + 1] ?? "";
      // Exiger un séparateur après la ponctuation (espace, retour ligne, guillemet fermant)
      // pour éviter de couper un mot/URL encore en cours de streaming.
      const followedByDelimiter =
        next === " " ||
        next === "\n" ||
        next === "\r" ||
        next === "\t" ||
        next === "»" ||
        next === '"' ||
        next === ")";
      if (!followedByDelimiter) continue;
      if (isFalseSentenceBoundary(buffer, i)) continue;

      let endIdx = i + 1;
      while (endIdx < buffer.length && /[»"')\]\s]/.test(buffer[endIdx])) {
        endIdx += 1;
        if (buffer[endIdx - 1] === "\n") break;
      }
      return endIdx;
    }
  }
  return -1;
}

function findHardSplitPoint(buffer: string): number {
  // Chercher une virgule, point-virgule ou deux-points proche de SOFT_MAX_CHUNK_CHARS
  for (let i = Math.min(buffer.length - 1, HARD_MAX_CHUNK_CHARS); i >= SOFT_MAX_CHUNK_CHARS - 120; i -= 1) {
    if (buffer[i] === ";" || buffer[i] === ":" || buffer[i] === "," || buffer[i] === "\n") {
      return i + 1;
    }
  }
  const spaceIdx = buffer.lastIndexOf(" ", HARD_MAX_CHUNK_CHARS);
  return spaceIdx > 200 ? spaceIdx + 1 : HARD_MAX_CHUNK_CHARS;
}

export class StreamingSentenceChunker {
  private rawBuffer = "";
  private inThinkBlock = false;
  private inCodeFence = false;
  private pendingSentences: string[] = [];
  private emittedCount = 0;

  push(delta: string): string[] {
    if (!delta) return [];
    this.rawBuffer += delta;
    return this.drain(false);
  }

  flush(): string[] {
    return this.drain(true);
  }

  private stripNonSpeakableStreamState(isFinal: boolean): string {
    // Gère les blocs <think>...</think> et ```...``` en streaming sans jamais les envoyer au TTS.
    let speakable = "";
    let rest = this.rawBuffer;

    while (rest.length > 0) {
      if (this.inThinkBlock) {
        const closeIdx = rest.indexOf("</think>");
        if (closeIdx === -1) {
          // Garder les 8 derniers caractères au cas où "</think>" est coupé entre deux deltas
          this.rawBuffer = isFinal ? "" : rest.slice(-8);
          return speakable;
        }
        this.inThinkBlock = false;
        rest = rest.slice(closeIdx + "</think>".length);
        continue;
      }

      if (this.inCodeFence) {
        const closeIdx = rest.indexOf("```");
        if (closeIdx === -1) {
          this.rawBuffer = isFinal ? "" : rest.slice(-3);
          return speakable;
        }
        this.inCodeFence = false;
        rest = rest.slice(closeIdx + 3);
        continue;
      }

      const thinkIdx = rest.indexOf("<think>");
      const fenceIdx = rest.indexOf("```");

      let nextSpecial = -1;
      let kind: "think" | "fence" | null = null;
      if (thinkIdx !== -1 && (fenceIdx === -1 || thinkIdx < fenceIdx)) {
        nextSpecial = thinkIdx;
        kind = "think";
      } else if (fenceIdx !== -1) {
        nextSpecial = fenceIdx;
        kind = "fence";
      }

      if (nextSpecial !== -1 && kind) {
        speakable += rest.slice(0, nextSpecial);
        if (kind === "think") {
          this.inThinkBlock = true;
          rest = rest.slice(nextSpecial + "<think>".length);
        } else {
          this.inCodeFence = true;
          rest = rest.slice(nextSpecial + 3);
        }
        continue;
      }

      // Ne pas libérer une fin partielle qui pourrait débuter `<think>` ou ` ``` ` ou `![...](...`
      if (!isFinal) {
        const incompleteImgIdx = rest.lastIndexOf("![");
        if (incompleteImgIdx !== -1 && !rest.slice(incompleteImgIdx).includes(")")) {
          speakable += rest.slice(0, incompleteImgIdx);
          this.rawBuffer = rest.slice(incompleteImgIdx);
          return speakable;
        }
        const tailGuard = Math.min(7, rest.length);
        const tail = rest.slice(-tailGuard);
        const partialTag = tail.includes("<") || tail.includes("`");
        if (partialTag) {
          speakable += rest.slice(0, rest.length - tailGuard);
          this.rawBuffer = tail;
          return speakable;
        }
      }

      speakable += rest;
      rest = "";
    }

    this.rawBuffer = "";
    return speakable;
  }

  private sentenceBuffer = "";

  private drain(isFinal: boolean): string[] {
    const filtered = this.stripNonSpeakableStreamState(isFinal);
    if (filtered) {
      this.sentenceBuffer += filtered;
    }

    const out: string[] = [];

    // Extraire toutes les phrases complètes du buffer courant
    while (true) {
      const endIdx = findNextSentenceEnd(this.sentenceBuffer);
      if (endIdx !== -1) {
        const piece = cleanSpeakableSegment(this.sentenceBuffer.slice(0, endIdx));
        this.sentenceBuffer = this.sentenceBuffer.slice(endIdx);
        if (piece) {
          this.pendingSentences.push(piece);
        }
        continue;
      }

      // Garde-fou si une phrase unique dépasse HARD_MAX_CHUNK_CHARS sans point final
      if (!isFinal && this.sentenceBuffer.length >= HARD_MAX_CHUNK_CHARS) {
        const splitIdx = findHardSplitPoint(this.sentenceBuffer);
        const piece = cleanSpeakableSegment(this.sentenceBuffer.slice(0, splitIdx));
        this.sentenceBuffer = this.sentenceBuffer.slice(splitIdx);
        if (piece) {
          this.pendingSentences.push(piece);
        }
        continue;
      }

      break;
    }

    // Regrouper les phrases en paquets prêts pour le TTS
    while (this.pendingSentences.length > 0) {
      const joinedLen = this.pendingSentences.reduce((sum, s) => sum + s.length + 1, 0);
      const isFirstChunk = this.emittedCount === 0;

      if (isFirstChunk) {
        // 1er morceau rapide : 1 phrase si >= 60 car., sinon dès 2 phrases
        if (
          (this.pendingSentences.length >= 1 && this.pendingSentences[0].length >= FIRST_CHUNK_MIN_CHARS) ||
          this.pendingSentences.length >= 2
        ) {
          const take = this.pendingSentences[0].length >= FIRST_CHUNK_MIN_CHARS ? 1 : 2;
          const chunk = this.pendingSentences.splice(0, take).join(" ").trim();
          if (chunk) {
            out.push(chunk);
            this.emittedCount += 1;
          }
          continue;
        }
        break;
      }

      // Morceaux suivants : par paquets de 2 phrases (ou 1 seule si déjà très longue)
      if (this.pendingSentences.length >= 2 || joinedLen >= SOFT_MAX_CHUNK_CHARS) {
        const take = this.pendingSentences[0].length >= SOFT_MAX_CHUNK_CHARS ? 1 : Math.min(2, this.pendingSentences.length);
        const chunk = this.pendingSentences.splice(0, take).join(" ").trim();
        if (chunk) {
          out.push(chunk);
          this.emittedCount += 1;
        }
        continue;
      }
      break;
    }

    if (isFinal) {
      const tail = cleanSpeakableSegment(this.sentenceBuffer);
      this.sentenceBuffer = "";
      if (tail) {
        this.pendingSentences.push(tail);
      }
      if (this.pendingSentences.length > 0) {
        const finalChunk = this.pendingSentences.splice(0, this.pendingSentences.length).join(" ").trim();
        if (finalChunk) {
          out.push(finalChunk);
          this.emittedCount += 1;
        }
      }
    }

    return out;
  }
}

export type PipelinedTtsState = {
  playing: boolean;
  paused: boolean;
  loading: boolean;
  currentIndex: number;
  totalChunks: number;
};

export interface AudioLike {
  playbackRate: number;
  onended: (() => void) | null;
  onerror: (() => void) | null;
  play: () => Promise<void>;
  pause: () => void;
}

function createBrowserAudio(url: string): AudioLike {
  const el = new Audio(url);
  return {
    get playbackRate() {
      return el.playbackRate;
    },
    set playbackRate(value: number) {
      el.playbackRate = value;
    },
    get onended() {
      return el.onended as (() => void) | null;
    },
    set onended(fn: (() => void) | null) {
      el.onended = fn ? () => fn() : null;
    },
    get onerror() {
      return el.onerror as (() => void) | null;
    },
    set onerror(fn: (() => void) | null) {
      el.onerror = fn ? () => fn() : null;
    },
    play: () => el.play(),
    pause: () => el.pause(),
  };
}

export type SynthesizeSpeechFn = (
  text: string,
  voice?: string,
  tone?: string,
  signal?: AbortSignal,
) => Promise<Blob>;

type QueueSlot = {
  index: number;
  text: string;
  status: "queued" | "fetching" | "ready" | "playing" | "done" | "error";
  controller?: AbortController;
  objectUrl?: string;
};

export interface PipelinedTtsPlayerOptions {
  voice?: string;
  tone?: string;
  playbackRate?: number;
  maxPrefetch?: number;
  synthesizeFn?: SynthesizeSpeechFn;
  createObjectUrl?: (blob: Blob) => string;
  revokeObjectUrl?: (url: string) => void;
  audioFactory?: (url: string) => AudioLike;
  onStateChange?: (state: PipelinedTtsState) => void;
  onEnded?: () => void;
  onError?: (err: unknown) => void;
}

export class PipelinedTtsPlayer {
  private readonly chunker = new StreamingSentenceChunker();
  private readonly slots: QueueSlot[] = [];
  private readonly voice?: string;
  private readonly tone?: string;
  private readonly maxPrefetch: number;
  private readonly synthesizeFn: SynthesizeSpeechFn;
  private readonly createObjectUrl: (blob: Blob) => string;
  private readonly revokeObjectUrl: (url: string) => void;
  private readonly audioFactory: (url: string) => AudioLike;
  private readonly onStateChange?: (state: PipelinedTtsState) => void;
  private readonly onEnded?: () => void;
  private readonly onError?: (err: unknown) => void;

  private playbackRate: number;
  private activeAudio: AudioLike | null = null;
  private activeSlotIndex = -1;
  private nextToPlay = 0;
  private inFlightCount = 0;
  private paused = false;
  private finishedInput = false;
  private stopped = false;

  constructor(options: PipelinedTtsPlayerOptions = {}) {
    this.voice = options.voice;
    this.tone = options.tone;
    this.playbackRate = options.playbackRate ?? 1.0;
    this.maxPrefetch = Math.max(1, options.maxPrefetch ?? MAX_PREFETCH);
    this.synthesizeFn = options.synthesizeFn ?? synthesizeSpeech;
    this.createObjectUrl = options.createObjectUrl ?? ((blob) => URL.createObjectURL(blob));
    this.revokeObjectUrl = options.revokeObjectUrl ?? ((url) => URL.revokeObjectURL(url));
    this.audioFactory = options.audioFactory ?? createBrowserAudio;
    this.onStateChange = options.onStateChange;
    this.onEnded = options.onEnded;
    this.onError = options.onError;
  }

  pushDelta(delta: string): void {
    if (this.stopped || this.finishedInput) return;
    const chunks = this.chunker.push(delta);
    for (const chunk of chunks) {
      this.enqueueChunk(chunk);
    }
  }

  finish(): void {
    if (this.stopped || this.finishedInput) return;
    this.finishedInput = true;
    const tailChunks = this.chunker.flush();
    for (const chunk of tailChunks) {
      this.enqueueChunk(chunk);
    }
    this.checkIfAllDone();
  }

  enqueueChunk(text: string): void {
    if (this.stopped) return;
    const clean = text.trim();
    if (!clean) return;
    this.slots.push({
      index: this.slots.length,
      text: clean,
      status: "queued",
    });
    this.emitState();
    this.pumpPrefetch();
  }

  pause(): void {
    if (this.stopped || this.paused) return;
    this.paused = true;
    if (this.activeAudio) {
      this.activeAudio.pause();
    }
    this.emitState();
  }

  async resume(): Promise<void> {
    if (this.stopped || !this.paused) return;
    this.paused = false;
    if (this.activeAudio) {
      try {
        await this.activeAudio.play();
      } catch (err) {
        this.onError?.(err);
      }
    } else {
      this.pumpPlayback();
    }
    this.emitState();
  }

  setPlaybackRate(rate: number): void {
    this.playbackRate = rate;
    if (this.activeAudio) {
      this.activeAudio.playbackRate = rate;
    }
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.paused = false;
    if (this.activeAudio) {
      this.activeAudio.onended = null;
      this.activeAudio.onerror = null;
      this.activeAudio.pause();
      this.activeAudio = null;
    }
    for (const slot of this.slots) {
      if (slot.controller) {
        slot.controller.abort();
        slot.controller = undefined;
      }
      if (slot.objectUrl) {
        this.revokeObjectUrl(slot.objectUrl);
        slot.objectUrl = undefined;
      }
    }
    this.emitState();
  }

  private pumpPrefetch(): void {
    if (this.stopped) return;
    while (this.inFlightCount < this.maxPrefetch) {
      const nextSlot = this.slots.find((s) => s.status === "queued");
      if (!nextSlot) break;
      this.startFetch(nextSlot);
    }
  }

  private startFetch(slot: QueueSlot): void {
    slot.status = "fetching";
    const controller = new AbortController();
    slot.controller = controller;
    this.inFlightCount += 1;
    this.emitState();

    void this.synthesizeFn(slot.text, this.voice, this.tone, controller.signal)
      .then((blob) => {
        if (this.stopped) return;
        slot.objectUrl = this.createObjectUrl(blob);
        slot.status = "ready";
        slot.controller = undefined;
      })
      .catch((err: unknown) => {
        if (this.stopped) return;
        const aborted = err instanceof DOMException && err.name === "AbortError";
        slot.status = "error";
        slot.controller = undefined;
        if (!aborted) {
          this.onError?.(err);
        }
      })
      .finally(() => {
        this.inFlightCount = Math.max(0, this.inFlightCount - 1);
        if (this.stopped) return;
        this.pumpPrefetch();
        this.pumpPlayback();
        this.checkIfAllDone();
      });
  }

  private pumpPlayback(): void {
    if (this.stopped || this.paused || this.activeAudio) return;

    // Sauter d'éventuels morceaux en erreur pour ne pas bloquer la suite
    while (this.nextToPlay < this.slots.length && this.slots[this.nextToPlay].status === "error") {
      this.nextToPlay += 1;
    }

    const slot = this.slots[this.nextToPlay];
    if (!slot || slot.status !== "ready" || !slot.objectUrl) {
      this.emitState();
      return;
    }

    slot.status = "playing";
    this.activeSlotIndex = slot.index;
    const audio = this.audioFactory(slot.objectUrl);
    audio.playbackRate = this.playbackRate;
    this.activeAudio = audio;
    this.emitState();

    const finishSlot = () => {
      if (this.activeAudio !== audio) return;
      this.activeAudio = null;
      slot.status = "done";
      if (slot.objectUrl) {
        this.revokeObjectUrl(slot.objectUrl);
        slot.objectUrl = undefined;
      }
      this.nextToPlay += 1;
      this.pumpPrefetch();
      this.pumpPlayback();
      this.checkIfAllDone();
    };

    audio.onended = finishSlot;
    audio.onerror = finishSlot;

    void audio.play().catch((err: unknown) => {
      if (this.stopped) return;
      this.onError?.(err);
      finishSlot();
    });
  }

  private checkIfAllDone(): void {
    if (this.stopped || !this.finishedInput) return;
    if (this.activeAudio || this.inFlightCount > 0) {
      this.emitState();
      return;
    }
    const allSettled = this.slots.every((s) => s.status === "done" || s.status === "error");
    if (allSettled && this.nextToPlay >= this.slots.length) {
      this.emitState();
      this.onEnded?.();
    }
  }

  private emitState(): void {
    const playing = !this.stopped && (this.activeAudio !== null || this.slots.some((s) => s.status === "playing"));
    const loading =
      !this.stopped &&
      !playing &&
      (this.inFlightCount > 0 || this.slots.some((s) => s.status === "queued" || s.status === "fetching"));
    this.onStateChange?.({
      playing,
      paused: this.paused,
      loading,
      currentIndex: this.activeSlotIndex >= 0 ? this.activeSlotIndex + 1 : 0,
      totalChunks: this.slots.length,
    });
  }
}
