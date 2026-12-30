"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Send, Sparkles, Trash2, Wand2 } from "lucide-react";
import { AiPremiumToggle } from "@/components/ai-premium-toggle";
import type {
  InteriorChatMessage,
  InteriorProposal,
  InteriorResolution,
} from "@/lib/interior-api";
import styles from "./interior-studio-modal.module.css";

interface InteriorArchitectChatProps {
  messages: InteriorChatMessage[];
  offline: boolean;
  sending: boolean;
  rendering: boolean;
  hasRoomPhoto: boolean;
  onSend: (text: string) => Promise<void>;
  onClear: () => Promise<void>;
  onRenderProposal: (proposal: InteriorProposal, resolution: InteriorResolution) => Promise<void>;
}

const QUICK_PROMPTS = [
  "Analyse cette pièce et propose 2 ambiances avec ma palette",
  "Propose des idées de couleurs de murs et de sol",
  "Comment mieux agencer les meubles pour agrandir l'espace ?",
];

function stripResidualProposalsJson(text: string): string {
  return text
    .replace(/```(?:interior_proposals|json)\s*\r?\n[\s\S]*?(?:\r?\n\s*```|$)/gi, "")
    .replace(/\[\s*\{[\s\S]*?"edit_mode"[\s\S]*?\}\s*\]\s*$/g, "")
    .trim();
}

export function InteriorArchitectChat({
  messages,
  offline,
  sending,
  rendering,
  hasRoomPhoto,
  onSend,
  onClear,
  onRenderProposal,
}: InteriorArchitectChatProps) {
  const [input, setInput] = useState("");
  const [resByProposal, setResByProposal] = useState<Record<string, InteriorResolution>>({});
  const listRef = useRef<HTMLDivElement | null>(null);
  const pinnedRef = useRef(true);

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;
    pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
  };

  useEffect(() => {
    const el = listRef.current;
    if (!el || !pinnedRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, sending]);

  const submit = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || sending || offline) return;
    setInput("");
    await onSend(trimmed);
  };

  return (
    <section className={styles.architectPane} aria-label="Architecte d'intérieur IA">
      <div className={styles.architectHeader}>
        <div className={styles.architectTitleGroup}>
          <Sparkles size={15} />
          <span>Architecte IA</span>
        </div>
        <div className={styles.architectHeaderRight}>
          <AiPremiumToggle scope="interior" compact />
          {messages.length > 0 && (
            <button
              type="button"
              className={styles.iconTinyBtn}
              onClick={() => void onClear()}
              title="Effacer la conversation de cette pièce"
              aria-label="Effacer la conversation"
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </div>

      <div ref={listRef} className={styles.chatScroll} onScroll={handleScroll}>
        {messages.length === 0 ? (
          <div className={styles.chatEmpty}>
            <p className={styles.chatEmptyTitle}>Discute avec ton Architecte d&apos;Intérieur</p>
            <p className={styles.chatEmptyDesc}>
              Il observe tes photos, ton plan 2D, ta roue chromatique et ta matériauthèque pour te proposer des aménagements cliquables.
            </p>
            <div className={styles.quickPromptsList}>
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  className={styles.quickPromptBtn}
                  disabled={offline || sending}
                  onClick={() => void submit(q)}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`${styles.chatBubble} ${
                msg.role === "user" ? styles.chatBubbleUser : styles.chatBubbleAssistant
              }`}
            >
              <div className={styles.chatContent}>
                {msg.role === "assistant" ? stripResidualProposalsJson(msg.content) : msg.content}
              </div>
              {msg.proposals && msg.proposals.length > 0 && (
                <div className={styles.proposalsStack}>
                  {msg.proposals.map((prop) => {
                    const chosenRes = resByProposal[prop.id] || prop.recommended_resolution || "1K";
                    return (
                      <div key={prop.id} className={styles.proposalCard}>
                        <div className={styles.proposalTop}>
                          <strong className={styles.proposalTitle}>{prop.title}</strong>
                          <span className={styles.proposalModeTag}>
                            {prop.edit_mode === "targeted" ? "Retouche ciblée" : "Réaménagement complet"}
                          </span>
                        </div>
                        {prop.summary && <p className={styles.proposalSummary}>{prop.summary}</p>}
                        {prop.palette_hex.length > 0 && (
                          <div className={styles.proposalSwatches}>
                            {prop.palette_hex.map((hex) => (
                              <span
                                key={hex}
                                className={styles.proposalSwatch}
                                style={{ backgroundColor: hex }}
                                title={hex}
                              />
                            ))}
                          </div>
                        )}
                        <div className={styles.proposalActions}>
                          <div className={styles.resToggleGroup}>
                            {(["1K", "2K", "4K"] as const).map((res) => (
                              <button
                                key={res}
                                type="button"
                                className={`${styles.resMiniBtn} ${chosenRes === res ? styles.resMiniBtnActive : ""}`}
                                onClick={() => setResByProposal((prev) => ({ ...prev, [prop.id]: res }))}
                              >
                                {res}
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            className={styles.renderProposalBtn}
                            disabled={offline || rendering || !hasRoomPhoto}
                            title={!hasRoomPhoto ? "Ajoute d'abord une photo de la pièce" : "Générer ce rendu"}
                            onClick={() => void onRenderProposal(prop, chosenRes)}
                          >
                            {rendering ? <Loader2 size={13} className={styles.spin} /> : <Wand2 size={13} />}
                            Générer ce rendu
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ))
        )}
        {sending && (
          <div className={`${styles.chatBubble} ${styles.chatBubbleAssistant}`}>
            <span className={styles.thinkingRow}>
              <Loader2 size={14} className={styles.spin} /> L&apos;architecte analyse la pièce...
            </span>
          </div>
        )}
      </div>

      <form
        className={styles.chatComposer}
        onSubmit={(e) => {
          e.preventDefault();
          void submit(input);
        }}
      >
        <textarea
          className={styles.chatTextarea}
          rows={2}
          placeholder={
            offline
              ? "Mode hors-ligne actif — passe en ligne pour consulter l'Architecte."
              : "Ex. Garde ce canapé, mets ce carrelage au sol et passe le mur du fond en vert sauge..."
          }
          value={input}
          disabled={offline || sending}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void submit(input);
            }
          }}
        />
        <button
          type="submit"
          className={styles.sendBtn}
          disabled={offline || sending || !input.trim()}
          aria-label="Envoyer à l'Architecte"
        >
          {sending ? <Loader2 size={15} className={styles.spin} /> : <Send size={15} />}
        </button>
      </form>
    </section>
  );
}
