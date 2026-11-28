"use client";

import { useEffect, useRef } from "react";
import {
  consumePendingChatHandoff,
  getTabInstanceId,
  subscribeCrossTabMessages,
  type CrossTabCatalogDomain,
  type CrossTabChatPayload,
} from "./cross-tab-bridge";

export interface UseCrossTabChatReceiverOptions {
  enabled: boolean;
  onChatPayload: (payload: CrossTabChatPayload) => void | Promise<void>;
  onRemoteLogout: () => void;
  onCatalogMutated?: (domain: CrossTabCatalogDomain) => void;
}

export function useCrossTabChatReceiver({
  enabled,
  onChatPayload,
  onRemoteLogout,
  onCatalogMutated,
}: UseCrossTabChatReceiverOptions): void {
  const callbacksRef = useRef({
    onChatPayload,
    onRemoteLogout,
    onCatalogMutated,
  });

  useEffect(() => {
    callbacksRef.current = {
      onChatPayload,
      onRemoteLogout,
      onCatalogMutated,
    };
  });

  useEffect(() => {
    if (!enabled) return;

    const pending = consumePendingChatHandoff();
    if (pending) {
      void callbacksRef.current.onChatPayload(pending);
    }

    const responderId = getTabInstanceId();
    const unsubscribe = subscribeCrossTabMessages((msg, reply) => {
      if (msg.type === "ping_chat") {
        const isVisible =
          typeof document !== "undefined" ? document.visibilityState === "visible" : true;
        reply({
          type: "ack_chat",
          requestId: msg.requestId,
          responderId,
          isVisible,
        });
        return;
      }

      if (msg.type === "chat_command") {
        if (msg.targetResponderId !== responderId) return;
        reply({
          type: "ack_command",
          requestId: msg.requestId,
          responderId,
        });
        void callbacksRef.current.onChatPayload(msg.payload);
        return;
      }

      if (msg.type === "auth_logout") {
        callbacksRef.current.onRemoteLogout();
        return;
      }

      if (msg.type === "catalog_mutated") {
        callbacksRef.current.onCatalogMutated?.(msg.domain);
      }
    });

    return unsubscribe;
  }, [enabled]);
}
