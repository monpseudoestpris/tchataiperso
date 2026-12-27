import { useSyncExternalStore } from "react";

export type ChatPersonaType = "professor" | "socrates" | "feynman" | "coach";

export interface VerifiedAnchorBadge {
  anchor_code: string;
  locator_kind: string;
  course_id: string | null;
  course_title?: string;
  page_number: number | null;
  timestamp_seconds: number | null;
  excerpt: string;
}

export type ChatRoutingTier = "fast" | "standard" | "deep";

export interface SocratesProgressDto {
  current_turn: number;
  max_turns: number;
  stage_label: string;
  bridge_ready: boolean;
}

export interface ChatMessageDto {
  id: string;
  role: "user" | "assistant";
  content_markdown: string;
  verified_anchors: VerifiedAnchorBadge[];
  quick_replies?: string[];
  is_absent_from_course: boolean;
  includes_off_course_supplement: boolean;
  model_id?: string | null;
  routing_tier?: ChatRoutingTier | null;
  routing_rationale?: string | null;
}

export interface ChatSessionDto {
  id: string;
  theme_id?: string;
  persona: ChatPersonaType;
  title: string;
  allow_off_course: boolean;
}

export interface ChatChannelState {
  session: ChatSessionDto | null;
  messages: ChatMessageDto[];
  streamingText: string;
  streamingModelId: string | null;
  streamingTier: ChatRoutingTier | null;
  streamingRationale: string | null;
  sending: boolean;
  opening: boolean;
  hydrating: boolean;
  hydrated: boolean;
  draft: string;
  error: string | null;
  socratesProgress: SocratesProgressDto | null;
}

const EMPTY_CHANNEL: ChatChannelState = Object.freeze({
  session: null,
  messages: [],
  streamingText: "",
  streamingModelId: null,
  streamingTier: null,
  streamingRationale: null,
  sending: false,
  opening: false,
  hydrating: false,
  hydrated: false,
  draft: "",
  error: null,
  socratesProgress: null,
});

const EMPTY_RUNNING_CHANNELS: ReadonlySet<string> = new Set();

type Listener = () => void;

export function makeChatChannelKey(themeId: string, persona: ChatPersonaType): string {
  return `${themeId}::${persona}`;
}

export class ChatStreamsStore {
  private readonly channels = new Map<string, ChatChannelState>();
  private readonly channelEpochs = new Map<string, number>();
  private readonly listeners = new Set<Listener>();
  private runningChannelsSnapshot: ReadonlySet<string> = EMPTY_RUNNING_CHANNELS;
  private readonly fetcher: typeof fetch;
  private generationEpoch = 0;

  constructor(fetcher?: typeof fetch) {
    this.fetcher = fetcher ?? ((input, init) => fetch(input, init));
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(): void {
    const nextRunning = new Set<string>();
    for (const [key, ch] of this.channels.entries()) {
      if (ch.sending || ch.opening) {
        nextRunning.add(key);
      }
    }
    this.runningChannelsSnapshot = nextRunning;
    for (const listener of this.listeners) {
      listener();
    }
  }

  getChannel(themeId: string, persona: ChatPersonaType): ChatChannelState {
    return this.channels.get(makeChatChannelKey(themeId, persona)) ?? EMPTY_CHANNEL;
  }

  getRunningChannels(): ReadonlySet<string> {
    return this.runningChannelsSnapshot;
  }

  private updateChannel(
    key: string,
    updater: (prev: ChatChannelState) => ChatChannelState,
  ): ChatChannelState {
    const prev = this.channels.get(key) ?? EMPTY_CHANNEL;
    const next = updater(prev);
    this.channels.set(key, next);
    this.emit();
    return next;
  }

  setDraft(themeId: string, persona: ChatPersonaType, draft: string): void {
    const key = makeChatChannelKey(themeId, persona);
    const prev = this.channels.get(key) ?? EMPTY_CHANNEL;
    if (prev.draft === draft) {
      return;
    }
    this.updateChannel(key, (curr) => ({ ...curr, draft }));
  }

  clearError(themeId: string, persona: ChatPersonaType): void {
    const key = makeChatChannelKey(themeId, persona);
    const prev = this.channels.get(key);
    if (!prev || prev.error === null) {
      return;
    }
    this.updateChannel(key, (curr) => ({ ...curr, error: null }));
  }

  async hydrateChannel(themeId: string, persona: ChatPersonaType): Promise<void> {
    const key = makeChatChannelKey(themeId, persona);
    const current = this.channels.get(key) ?? EMPTY_CHANNEL;
    if (current.hydrated || current.hydrating || current.sending) {
      return;
    }
    const epoch = this.generationEpoch;
    this.updateChannel(key, (curr) => ({ ...curr, hydrating: true }));

    try {
      const listResp = await this.fetcher(`/api/flashback/chats/theme/${themeId}`);
      if (epoch !== this.generationEpoch) {
        return;
      }
      if (!listResp.ok) {
        this.updateChannel(key, (curr) => ({ ...curr, hydrating: false, hydrated: true }));
        return;
      }
      const listData = (await listResp.json()) as { sessions?: ChatSessionDto[] };
      const matching = (listData.sessions ?? []).find((s) => s.persona === persona) ?? null;

      if (!matching) {
        this.updateChannel(key, (curr) => ({ ...curr, hydrating: false, hydrated: true }));
        return;
      }

      const msgResp = await this.fetcher(`/api/flashback/chats/${matching.id}/messages`);
      if (epoch !== this.generationEpoch) {
        return;
      }
      if (!msgResp.ok) {
        this.updateChannel(key, (curr) => ({
          ...curr,
          session: curr.session ?? matching,
          hydrating: false,
          hydrated: true,
        }));
        return;
      }
      const msgData = (await msgResp.json()) as {
        session?: ChatSessionDto;
        messages?: ChatMessageDto[];
        socrates_progress?: SocratesProgressDto | null;
      };

      // Ne jamais écraser un flux lancé entre-temps pendant l'hydratation
      this.updateChannel(key, (curr) => {
        if (curr.sending || curr.opening || curr.messages.length > 0) {
          return {
            ...curr,
            session: curr.session ?? msgData.session ?? matching,
            hydrating: false,
            hydrated: true,
          };
        }
        return {
          ...curr,
          session: msgData.session ?? matching,
          messages: msgData.messages ?? [],
          socratesProgress: msgData.socrates_progress ?? null,
          hydrating: false,
          hydrated: true,
        };
      });
    } catch {
      if (epoch === this.generationEpoch) {
        this.updateChannel(key, (curr) => ({ ...curr, hydrating: false, hydrated: true }));
      }
    }
  }

  private async ensureSession(
    themeId: string,
    persona: ChatPersonaType,
    epoch: number,
  ): Promise<ChatSessionDto> {
    const key = makeChatChannelKey(themeId, persona);
    const existing = this.channels.get(key)?.session;
    if (existing) {
      return existing;
    }

    const resp = await this.fetcher("/api/flashback/chats", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        theme_id: themeId,
        persona,
        title: `Session ${persona}`,
        allow_off_course: false,
      }),
    });
    if (!resp.ok) {
      throw new Error("Impossible d'ouvrir la session pédagogique.");
    }
    const created = (await resp.json()) as ChatSessionDto;
    if (epoch === this.generationEpoch) {
      this.updateChannel(key, (curr) => ({ ...curr, session: created, hydrated: true }));
    }
    return created;
  }

  async ensurePersonaOpener(
    themeId: string,
    persona: ChatPersonaType,
    difficultyLevel?: number,
    onError?: (msg: string) => void,
  ): Promise<void> {
    const key = makeChatChannelKey(themeId, persona);
    const existing = this.channels.get(key) ?? EMPTY_CHANNEL;
    if (existing.opening || existing.sending || existing.messages.length > 0) {
      return;
    }

    const epoch = this.generationEpoch;
    const chEpoch = this.channelEpochs.get(key) ?? 0;
    this.updateChannel(key, (curr) => ({ ...curr, opening: true, error: null }));

    try {
      const activeSess = await this.ensureSession(themeId, persona, epoch);
      if (epoch !== this.generationEpoch || chEpoch !== (this.channelEpochs.get(key) ?? 0)) {
        return;
      }
      const body: { difficulty_level?: number } = {};
      if (difficultyLevel !== undefined) {
        body.difficulty_level = difficultyLevel;
      }
      const resp = await this.fetcher(`/api/flashback/chats/${activeSess.id}/opener`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (epoch !== this.generationEpoch || chEpoch !== (this.channelEpochs.get(key) ?? 0)) {
        return;
      }
      if (!resp.ok) {
        let detail = `Impossible d'ouvrir la discussion (HTTP ${resp.status}).`;
        try {
          const errBody = (await resp.json()) as { detail?: string | { message?: string } };
          if (typeof errBody.detail === "string" && errBody.detail.trim()) {
            detail = errBody.detail.trim();
          } else if (errBody.detail && typeof errBody.detail === "object" && errBody.detail.message) {
            detail = errBody.detail.message;
          }
        } catch {
          // conserver le message HTTP par défaut
        }
        throw new Error(detail);
      }
      const data = (await resp.json()) as {
        message?: ChatMessageDto;
        socrates_progress?: SocratesProgressDto | null;
      };
      this.updateChannel(key, (curr) => ({
        ...curr,
        opening: false,
        hydrated: true,
        messages:
          curr.messages.length === 0 && data.message ? [data.message] : curr.messages,
        socratesProgress: data.socrates_progress ?? curr.socratesProgress,
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erreur lors de l'ouverture du chat.";
      if (epoch === this.generationEpoch && chEpoch === (this.channelEpochs.get(key) ?? 0)) {
        this.updateChannel(key, (curr) => ({ ...curr, opening: false, error: msg }));
      }
      onError?.(msg);
    }
  }

  async ensureSocratesOpener(
    themeId: string,
    difficultyLevel?: number,
    onError?: (msg: string) => void,
  ): Promise<void> {
    return this.ensurePersonaOpener(themeId, "socrates", difficultyLevel, onError);
  }

  async toggleOffCourse(
    themeId: string,
    persona: ChatPersonaType,
    nextVal: boolean,
    onError?: (msg: string) => void,
  ): Promise<void> {
    const key = makeChatChannelKey(themeId, persona);
    const epoch = this.generationEpoch;
    try {
      const current = await this.ensureSession(themeId, persona, epoch);
      const resp = await this.fetcher(`/api/flashback/chats/${current.id}/grounding`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ allow_off_course: nextVal }),
      });
      if (resp.ok && epoch === this.generationEpoch) {
        const updated = (await resp.json()) as ChatSessionDto;
        this.updateChannel(key, (curr) => ({ ...curr, session: updated }));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erreur bascule ancrage.";
      if (epoch === this.generationEpoch) {
        this.updateChannel(key, (curr) => ({ ...curr, error: msg }));
      }
      onError?.(msg);
    }
  }

  async sendQuestion(
    themeId: string,
    persona: ChatPersonaType,
    rawQuestion: string,
    onError?: (msg: string) => void,
    difficultyLevel?: number,
  ): Promise<void> {
    const trimmed = rawQuestion.trim();
    const key = makeChatChannelKey(themeId, persona);
    const existing = this.channels.get(key) ?? EMPTY_CHANNEL;
    if (!trimmed || existing.sending) {
      return;
    }

    const epoch = this.generationEpoch;
    const chEpoch = this.channelEpochs.get(key) ?? 0;
    const tempUserMsg: ChatMessageDto = {
      id: `u-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      role: "user",
      content_markdown: trimmed,
      verified_anchors: [],
      is_absent_from_course: false,
      includes_off_course_supplement: false,
    };

    this.updateChannel(key, (curr) => ({
      ...curr,
      sending: true,
      draft: "",
      streamingText: "",
      streamingModelId: null,
      streamingTier: null,
      streamingRationale: null,
      error: null,
      hydrated: true,
      messages: [...curr.messages, tempUserMsg],
    }));

    try {
      const activeSess = await this.ensureSession(themeId, persona, epoch);
      if (epoch !== this.generationEpoch || chEpoch !== (this.channelEpochs.get(key) ?? 0)) {
        return;
      }
      const payload: { question: string; difficulty_level?: number } = { question: trimmed };
      if (difficultyLevel !== undefined) {
        payload.difficulty_level = difficultyLevel;
      }
      const resp = await this.fetcher(`/api/flashback/chats/${activeSess.id}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!resp.ok || !resp.body) {
        throw new Error(`Flux pédagogique interrompu (HTTP ${resp.status}).`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }
        if (epoch !== this.generationEpoch || chEpoch !== (this.channelEpochs.get(key) ?? 0)) {
          await reader.cancel().catch(() => undefined);
          return;
        }

        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";

        for (const rawEv of events) {
          const lines = rawEv.trim().split("\n");
          const evLine = lines.find((l) => l.startsWith("event:"));
          const dataLine = lines.find((l) => l.startsWith("data:"));
          if (!evLine || !dataLine) {
            continue;
          }
          const evName = evLine.slice(6).trim();
          const parsed = JSON.parse(dataLine.slice(5).trim()) as Record<string, unknown>;

          if (evName === "routing") {
            const routedModel = typeof parsed.model_id === "string" ? parsed.model_id : null;
            const routedTier =
              parsed.tier === "fast" || parsed.tier === "standard" || parsed.tier === "deep"
                ? parsed.tier
                : null;
            const routedRationale = typeof parsed.rationale === "string" ? parsed.rationale : null;
            this.updateChannel(key, (curr) => ({
              ...curr,
              streamingModelId: routedModel,
              streamingTier: routedTier,
              streamingRationale: routedRationale,
            }));
          } else if (evName === "delta" && typeof parsed.text === "string") {
            const deltaText = parsed.text;
            this.updateChannel(key, (curr) => ({
              ...curr,
              streamingText: curr.streamingText + deltaText,
            }));
          } else if (evName === "error") {
            const errMsg = String(parsed.message ?? "Erreur pendant le streaming IA.");
            this.updateChannel(key, (curr) => ({
              ...curr,
              streamingText: "",
              streamingModelId: null,
              streamingTier: null,
              streamingRationale: null,
              error: errMsg,
            }));
            onError?.(errMsg);
          } else if (evName === "verified") {
            const finalTier =
              parsed.routing_tier === "fast" ||
              parsed.routing_tier === "standard" ||
              parsed.routing_tier === "deep"
                ? parsed.routing_tier
                : null;
            const finalMsg: ChatMessageDto = {
              id: String(parsed.message_id ?? `a-${Date.now()}`),
              role: "assistant",
              content_markdown: String(parsed.cleaned_markdown ?? ""),
              verified_anchors: (parsed.verified_anchors as VerifiedAnchorBadge[]) ?? [],
              quick_replies: Array.isArray(parsed.quick_replies)
                ? parsed.quick_replies.map((item) => String(item))
                : [],
              is_absent_from_course: Boolean(parsed.is_absent_from_course),
              includes_off_course_supplement: Boolean(parsed.includes_off_course_supplement),
              model_id: typeof parsed.model_id === "string" ? parsed.model_id : null,
              routing_tier: finalTier,
              routing_rationale:
                typeof parsed.routing_rationale === "string" ? parsed.routing_rationale : null,
            };
            const nextSocratesProgress =
              parsed.socrates_progress && typeof parsed.socrates_progress === "object"
                ? (parsed.socrates_progress as SocratesProgressDto)
                : null;
            this.updateChannel(key, (curr) => ({
              ...curr,
              streamingText: "",
              streamingModelId: null,
              streamingTier: null,
              streamingRationale: null,
              socratesProgress: nextSocratesProgress ?? curr.socratesProgress,
              messages: [...curr.messages, finalMsg],
            }));
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erreur de discussion.";
      if (epoch === this.generationEpoch && chEpoch === (this.channelEpochs.get(key) ?? 0)) {
        this.updateChannel(key, (curr) => ({
          ...curr,
          streamingText: "",
          streamingModelId: null,
          streamingTier: null,
          streamingRationale: null,
          error: msg,
        }));
      }
      onError?.(msg);
    } finally {
      if (epoch === this.generationEpoch && chEpoch === (this.channelEpochs.get(key) ?? 0)) {
        this.updateChannel(key, (curr) => ({
          ...curr,
          sending: false,
          streamingModelId: null,
          streamingTier: null,
          streamingRationale: null,
        }));
      }
    }
  }

  async resetChannel(
    themeId: string,
    persona: ChatPersonaType,
    onError?: (msg: string) => void,
  ): Promise<void> {
    const key = makeChatChannelKey(themeId, persona);
    const current = this.channels.get(key);
    const sessionId = current?.session?.id ?? null;

    // Invalide tout flux SSE en cours sur ce canal immédiatement
    this.channelEpochs.set(key, (this.channelEpochs.get(key) ?? 0) + 1);

    if (sessionId) {
      try {
        const resp = await this.fetcher(`/api/flashback/chats/${sessionId}`, { method: "DELETE" });
        if (!resp.ok && resp.status !== 404) {
          throw new Error(`Impossible de réinitialiser le chat (HTTP ${resp.status}).`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Erreur lors de la réinitialisation du chat.";
        onError?.(msg);
        return;
      }
    }

    this.channels.set(key, {
      ...EMPTY_CHANNEL,
      hydrated: true,
    });
    this.emit();
  }

  resetAll(): void {
    this.generationEpoch += 1;
    this.channels.clear();
    this.channelEpochs.clear();
    this.emit();
  }

  resetForUserSwitch(): void {
    this.resetAll();
  }
}

export const chatStreamsStore = new ChatStreamsStore();

export function useChatChannel(themeId: string, persona: ChatPersonaType): ChatChannelState {
  return useSyncExternalStore(
    chatStreamsStore.subscribe,
    () => chatStreamsStore.getChannel(themeId, persona),
    () => EMPTY_CHANNEL,
  );
}

export function useRunningChatChannels(): ReadonlySet<string> {
  return useSyncExternalStore(
    chatStreamsStore.subscribe,
    () => chatStreamsStore.getRunningChannels(),
    () => EMPTY_RUNNING_CHANNELS,
  );
}
