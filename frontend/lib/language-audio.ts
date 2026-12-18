"use client";

import { useEffect, useState } from "react";
import { fetchLanguageSpeech } from "./language-api";

export interface SpeakOptions {
  language: string;
  variant?: string | null;
  voice?: string | null;
  /** Vitesse de lecture (0.5 – 1.25), 0.75 = « lent ». */
  rate?: number;
}

const MAX_CACHED_CLIPS = 120;

/** Découpe une réplique en phrases pour une synthèse/lecture progressive (ponctuation latine, CJK et arabe). */
export function splitSentences(text: string): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const parts = clean.match(/[^.!?。！？؟…]+[.!?。！？؟…]*["»”’)]*\s*/g) ?? [clean];
  return parts.map((p) => p.trim()).filter(Boolean);
}

function clipIdFor(text: string, opts: SpeakOptions): string {
  return [opts.language, opts.variant ?? "", opts.voice ?? "", text].join("\u001f");
}

/**
 * Lecteur TTS du Studio Langues : cache mémoire d'URL objets (LRU borné, en plus du cache disque serveur),
 * un seul `HTMLAudioElement`, vitesse réglable et lecture séquentielle de phrases avec préchargement.
 */
export class SpeechPlayer {
  private readonly clips = new Map<string, Promise<string>>();
  private audio: HTMLAudioElement | null = null;
  private generation = 0;

  private evictOldest(): void {
    for (const [oldestId, oldest] of this.clips) {
      this.clips.delete(oldestId);
      void oldest.then((url) => URL.revokeObjectURL(url)).catch(() => undefined);
      return;
    }
  }

  private load(text: string, opts: SpeakOptions): Promise<string> {
    const id = clipIdFor(text, opts);
    const existing = this.clips.get(id);
    if (existing) {
      this.clips.delete(id);
      this.clips.set(id, existing);
      return existing;
    }
    const pending = fetchLanguageSpeech({
      text,
      language: opts.language,
      variant: opts.variant ?? null,
      voice: opts.voice ?? null,
    }).then((blob) => URL.createObjectURL(blob));
    pending.catch(() => this.clips.delete(id));
    this.clips.set(id, pending);
    while (this.clips.size > MAX_CACHED_CLIPS) this.evictOldest();
    return pending;
  }

  prefetch(text: string, opts: SpeakOptions): void {
    if (text.trim()) void this.load(text.trim(), opts).catch(() => undefined);
  }

  stop(): void {
    this.generation += 1;
    if (this.audio) {
      this.audio.pause();
      this.audio.currentTime = 0;
    }
  }

  private playUrl(url: string, rate: number, generation: number): Promise<void> {
    return new Promise((resolve, reject) => {
      if (generation !== this.generation) {
        resolve();
        return;
      }
      const audio = this.audio ?? new Audio();
      this.audio = audio;
      audio.src = url;
      audio.playbackRate = Math.max(0.5, Math.min(1.25, rate));
      audio.onended = () => resolve();
      audio.onpause = () => resolve();
      audio.onerror = () => reject(new Error("Lecture audio impossible."));
      audio.play().catch(reject);
    });
  }

  /** Joue un texte court (mot, phrase) ; interrompt la lecture en cours. */
  async speak(text: string, opts: SpeakOptions): Promise<void> {
    const clean = text.trim();
    if (!clean) return;
    this.stop();
    const generation = this.generation;
    const url = await this.load(clean, opts);
    await this.playUrl(url, opts.rate ?? 1, generation);
  }

  /** Joue une réplique phrase par phrase en préchargeant la suivante (latence perçue réduite). */
  async speakSentences(text: string, opts: SpeakOptions): Promise<void> {
    this.stop();
    const generation = this.generation;
    const sentences = splitSentences(text);
    for (let i = 0; i < sentences.length; i += 1) {
      if (generation !== this.generation) return;
      if (i + 1 < sentences.length) this.prefetch(sentences[i + 1], opts);
      const url = await this.load(sentences[i], opts);
      await this.playUrl(url, opts.rate ?? 1, generation);
    }
  }

  dispose(): void {
    this.stop();
    for (const pending of this.clips.values()) {
      void pending.then((url) => URL.revokeObjectURL(url)).catch(() => undefined);
    }
    this.clips.clear();
    this.audio = null;
  }
}

/** Instance unique par composant, libérée au démontage. */
export function useSpeechPlayer(): SpeechPlayer {
  const [player] = useState(() => new SpeechPlayer());
  useEffect(() => () => player.dispose(), [player]);
  return player;
}
