import type { Attachment, VisualDocSummary } from "./api";

export const CROSS_TAB_CHANNEL_NAME = "clair_cross_tab_v1";
export const CROSS_TAB_HANDOFF_STORAGE_KEY = "clair_cross_tab_handoff_v1";
const HANDOFF_TTL_MS = 60_000;
const DEFAULT_PING_TIMEOUT_MS = 140;

export type CrossTabCatalogDomain =
  | "skills"
  | "memories"
  | "conversations"
  | "components"
  | "videos"
  | "presentations";

export type CrossTabChatPayload =
  | {
      kind: "insert_draft";
      text: string;
      append?: boolean;
      sourceLabel?: string;
    }
  | {
      kind: "attach_to_chat";
      attachment: Attachment;
      sourceLabel?: string;
    }
  | {
      kind: "open_finance_report_as_doc";
      reportId: string;
      openVoiceFullscreen?: boolean;
    }
  | {
      kind: "start_chat_with_visual_doc";
      doc: VisualDocSummary;
      modelId?: string;
      openVoiceFullscreen?: boolean;
    }
  | {
      kind: "open_conversation";
      conversationId: string;
    }
  | {
      kind: "launch_deep_search_or_learn";
      mode: "deep_search" | "learn";
      queries: string[];
      selectedModel?: string;
      interactionId?: string;
      planFeedback?: string;
    };

export type CrossTabMessage =
  | {
      type: "ping_chat";
      requestId: string;
      senderId: string;
    }
  | {
      type: "ack_chat";
      requestId: string;
      responderId: string;
      isVisible: boolean;
    }
  | {
      type: "chat_command";
      requestId: string;
      senderId: string;
      targetResponderId: string;
      payload: CrossTabChatPayload;
    }
  | {
      type: "ack_command";
      requestId: string;
      responderId: string;
    }
  | {
      type: "auth_logout";
      senderId: string;
    }
  | {
      type: "catalog_mutated";
      senderId: string;
      domain: CrossTabCatalogDomain;
    }
  | {
      type: "offline_mode_changed";
      senderId: string;
      offline: boolean;
    };

interface StoredChatHandoff {
  id: string;
  createdAt: number;
  payload: CrossTabChatPayload;
}

export interface DispatchToChatResult {
  deliveredToLiveTab: boolean;
  openedNewChatTab: boolean;
}

let cachedTabId: string | null = null;

export function getTabInstanceId(): string {
  if (cachedTabId) return cachedTabId;
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    cachedTabId = crypto.randomUUID();
  } else {
    cachedTabId = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
  return cachedTabId;
}

function makeRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function openChannel(): BroadcastChannel | null {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") {
    return null;
  }
  try {
    return new BroadcastChannel(CROSS_TAB_CHANNEL_NAME);
  } catch {
    return null;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function isValidCrossTabMessage(raw: unknown): raw is CrossTabMessage {
  if (!isRecord(raw) || typeof raw.type !== "string" || typeof raw.senderId === "string" === false && raw.type !== "ack_chat" && raw.type !== "ack_command") {
    // Vérification fine par variante ci-dessous
  }
  if (!isRecord(raw) || typeof raw.type !== "string") return false;
  switch (raw.type) {
    case "ping_chat":
      return typeof raw.requestId === "string" && typeof raw.senderId === "string";
    case "ack_chat":
      return (
        typeof raw.requestId === "string" &&
        typeof raw.responderId === "string" &&
        typeof raw.isVisible === "boolean"
      );
    case "chat_command":
      return (
        typeof raw.requestId === "string" &&
        typeof raw.senderId === "string" &&
        typeof raw.targetResponderId === "string" &&
        isRecord(raw.payload) &&
        typeof raw.payload.kind === "string"
      );
    case "ack_command":
      return typeof raw.requestId === "string" && typeof raw.responderId === "string";
    case "auth_logout":
      return typeof raw.senderId === "string";
    case "catalog_mutated":
      return typeof raw.senderId === "string" && typeof raw.domain === "string";
    case "offline_mode_changed":
      return typeof raw.senderId === "string" && typeof raw.offline === "boolean";
    default:
      return false;
  }
}

export function stashPendingChatHandoff(payload: CrossTabChatPayload): boolean {
  if (typeof window === "undefined") return false;
  try {
    const entry: StoredChatHandoff = {
      id: makeRequestId(),
      createdAt: Date.now(),
      payload,
    };
    window.localStorage.setItem(CROSS_TAB_HANDOFF_STORAGE_KEY, JSON.stringify(entry));
    return true;
  } catch {
    return false;
  }
}

export function consumePendingChatHandoff(nowMs: number = Date.now()): CrossTabChatPayload | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CROSS_TAB_HANDOFF_STORAGE_KEY);
    if (!raw) return null;
    window.localStorage.removeItem(CROSS_TAB_HANDOFF_STORAGE_KEY);
    const parsed: unknown = JSON.parse(raw);
    if (
      !isRecord(parsed) ||
      typeof parsed.createdAt !== "number" ||
      !isRecord(parsed.payload) ||
      typeof parsed.payload.kind !== "string"
    ) {
      return null;
    }
    if (nowMs - parsed.createdAt > HANDOFF_TTL_MS) {
      return null;
    }
    return parsed.payload as CrossTabChatPayload;
  } catch {
    return null;
  }
}

export async function probeActiveChatTab(timeoutMs: number = DEFAULT_PING_TIMEOUT_MS): Promise<string | null> {
  const channel = openChannel();
  if (!channel) return null;

  const senderId = getTabInstanceId();
  const requestId = makeRequestId();

  return new Promise<string | null>((resolve) => {
    let bestResponder: string | null = null;
    let settled = false;

    const finish = (winner: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      channel.close();
      resolve(winner);
    };

    const timer = setTimeout(() => {
      finish(bestResponder);
    }, timeoutMs);

    channel.onmessage = (event: MessageEvent<unknown>) => {
      const msg = event.data;
      if (!isValidCrossTabMessage(msg)) return;
      if (msg.type === "ack_chat" && msg.requestId === requestId && msg.responderId !== senderId) {
        if (msg.isVisible) {
          finish(msg.responderId);
          return;
        }
        if (!bestResponder) {
          bestResponder = msg.responderId;
        }
      }
    };

    const ping: CrossTabMessage = {
      type: "ping_chat",
      requestId,
      senderId,
    };
    channel.postMessage(ping);
  });
}

export async function dispatchToChatTab(
  payload: CrossTabChatPayload,
  options?: { pingTimeoutMs?: number; openFallbackWindow?: boolean },
): Promise<DispatchToChatResult> {
  const pingTimeoutMs = options?.pingTimeoutMs ?? DEFAULT_PING_TIMEOUT_MS;
  const openFallback = options?.openFallbackWindow !== false;

  const targetResponderId = await probeActiveChatTab(pingTimeoutMs);
  if (targetResponderId) {
    const channel = openChannel();
    if (channel) {
      const requestId = makeRequestId();
      const senderId = getTabInstanceId();
      const delivered = await new Promise<boolean>((resolve) => {
        let done = false;
        const timer = setTimeout(() => {
          if (done) return;
          done = true;
          channel.close();
          resolve(false);
        }, pingTimeoutMs);

        channel.onmessage = (event: MessageEvent<unknown>) => {
          const msg = event.data;
          if (!isValidCrossTabMessage(msg)) return;
          if (
            msg.type === "ack_command" &&
            msg.requestId === requestId &&
            msg.responderId === targetResponderId
          ) {
            if (done) return;
            done = true;
            clearTimeout(timer);
            channel.close();
            resolve(true);
          }
        };

        const command: CrossTabMessage = {
          type: "chat_command",
          requestId,
          senderId,
          targetResponderId,
          payload,
        };
        channel.postMessage(command);
      });

      if (delivered) {
        return { deliveredToLiveTab: true, openedNewChatTab: false };
      }
    }
  }

  stashPendingChatHandoff(payload);
  let openedNewChatTab = false;
  if (openFallback && typeof window !== "undefined" && typeof window.open === "function") {
    const win = window.open("/?handoff=1", "_blank", "noopener");
    openedNewChatTab = win !== null;
  }
  return { deliveredToLiveTab: false, openedNewChatTab };
}

export function broadcastCrossTabLogout(): void {
  const channel = openChannel();
  if (!channel) return;
  try {
    const msg: CrossTabMessage = {
      type: "auth_logout",
      senderId: getTabInstanceId(),
    };
    channel.postMessage(msg);
  } finally {
    channel.close();
  }
}

export function broadcastCatalogMutated(domain: CrossTabCatalogDomain): void {
  const channel = openChannel();
  if (!channel) return;
  try {
    const msg: CrossTabMessage = {
      type: "catalog_mutated",
      senderId: getTabInstanceId(),
      domain,
    };
    channel.postMessage(msg);
  } finally {
    channel.close();
  }
}

export function broadcastOfflineModeChanged(offline: boolean): void {
  const channel = openChannel();
  if (!channel) return;
  try {
    const msg: CrossTabMessage = {
      type: "offline_mode_changed",
      senderId: getTabInstanceId(),
      offline,
    };
    channel.postMessage(msg);
  } finally {
    channel.close();
  }
}

export function subscribeCrossTabMessages(
  onMessage: (msg: CrossTabMessage, reply: (response: CrossTabMessage) => void) => void,
): () => void {
  const channel = openChannel();
  if (!channel) return () => undefined;

  const selfId = getTabInstanceId();
  const reply = (response: CrossTabMessage) => {
    try {
      channel.postMessage(response);
    } catch {
      // Canal déjà fermé
    }
  };

  channel.onmessage = (event: MessageEvent<unknown>) => {
    const msg = event.data;
    if (!isValidCrossTabMessage(msg)) return;
    if ("senderId" in msg && msg.senderId === selfId) return;
    onMessage(msg, reply);
  };

  return () => {
    channel.close();
  };
}
