"use client";

import React, { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Loader2, MessageSquare, Send, Sparkles } from "lucide-react";

import type { WritingReview, WritingReviewFocus, WritingWriter } from "@/lib/writing-api";
import styles from "./writing-studio.module.css";

interface WritingReviewPanelProps {
  reviews: WritingReview[];
  writers: WritingWriter[];
  pendingExcerpt: string;
  offlineMode: boolean;
  busy: boolean;
  onClearExcerpt: () => void;
  onRunReview: (opts: {
    reviewer_kind: "editor" | "writer";
    writer_id?: string | null;
    focus: WritingReviewFocus;
    selected_excerpt?: string;
  }) => Promise<void>;
  onReplyReview: (reviewId: string, message: string) => Promise<void>;
  onFocusQuote: (quote: string) => void;
}

const FOCUS_OPTIONS: { id: WritingReviewFocus; label: string }[] = [
  { id: "global", label: "Bilan global" },
  { id: "rhythm", label: "Rythme & tension" },
  { id: "style", label: "Style & répétitions" },
  { id: "dialogue", label: "Dialogues" },
  { id: "show_dont_tell", label: "Show don't tell" },
  { id: "spelling", label: "Ortho & syntaxe" },
];

export function WritingReviewPanel({
  reviews,
  writers,
  pendingExcerpt,
  offlineMode,
  busy,
  onClearExcerpt,
  onRunReview,
  onReplyReview,
  onFocusQuote,
}: WritingReviewPanelProps) {
  const [focus, setFocus] = useState<WritingReviewFocus>("global");
  const [selectedReviewer, setSelectedReviewer] = useState<string>("editor");
  const [activeReviewId, setActiveReviewId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");

  const activeReview = reviews.find((r) => r.id === activeReviewId) ?? reviews[0] ?? null;

  const handleLaunch = async () => {
    if (selectedReviewer === "editor") {
      await onRunReview({ reviewer_kind: "editor", focus, selected_excerpt: pendingExcerpt });
    } else {
      await onRunReview({ reviewer_kind: "writer", writer_id: selectedReviewer, focus, selected_excerpt: pendingExcerpt });
    }
  };

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeReview || !replyText.trim()) return;
    const msg = replyText.trim();
    setReplyText("");
    await onReplyReview(activeReview.id, msg);
  };

  return (
    <div className={styles.scrollPane}>
      <div className={styles.card}>
        <div style={{ fontWeight: 700, fontSize: "0.84rem", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span>Relecture IA (Gemini 4 Neon)</span>
          {offlineMode && <span className={`${styles.badge} ${styles.badgeOffline}`}>Hors-ligne</span>}
        </div>

        {pendingExcerpt && (
          <div className={styles.cardMuted} style={{ fontSize: "0.76rem", display: "flex", justifyContent: "space-between", gap: 6 }}>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              Passage ciblé : « {pendingExcerpt} »
            </span>
            <button type="button" className={styles.iconBtn} style={{ padding: 2 }} onClick={onClearExcerpt}>×</button>
          </div>
        )}

        <select className={styles.select} value={selectedReviewer} onChange={(e) => setSelectedReviewer(e.target.value)}>
          <option value="editor">Éditeur littéraire IA</option>
          {writers.map((w) => (
            <option key={w.id} value={w.id}>
              Avis de {w.name}
            </option>
          ))}
        </select>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
          {FOCUS_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`${styles.chip} ${focus === opt.id ? styles.subTabActive : ""}`}
              onClick={() => setFocus(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <button type="button" className={styles.primaryBtn} disabled={busy || offlineMode} onClick={() => void handleLaunch()}>
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
          {pendingExcerpt ? "Relire ce passage" : "Relire ce chapitre"}
        </button>
      </div>

      {reviews.length > 1 && (
        <select
          className={styles.select}
          value={activeReview?.id ?? ""}
          onChange={(e) => setActiveReviewId(e.target.value)}
          aria-label="Historique des relectures"
        >
          {reviews.map((r) => (
            <option key={r.id} value={r.id}>
              {r.reviewer_name} · {r.focus} ({r.annotations.length} annotations)
            </option>
          ))}
        </select>
      )}

      {activeReview && (
        <>
          <div className={styles.card}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
              <strong style={{ fontSize: "0.86rem" }}>{activeReview.reviewer_name}</strong>
              <span className={styles.badge}>{activeReview.focus}</span>
            </div>
            <div className={styles.markdownRich}>
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{activeReview.summary_md}</ReactMarkdown>
            </div>
          </div>

          {activeReview.annotations.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
              <div style={{ fontSize: "0.78rem", fontWeight: 700, color: "var(--w-muted)" }}>
                Annotations ancrées ({activeReview.annotations.length}) — clique pour localiser :
              </div>
              {activeReview.annotations.map((ann, idx) => (
                <button
                  key={`${ann.quote}-${idx}`}
                  type="button"
                  className={styles.card}
                  style={{ textAlign: "left", cursor: "pointer" }}
                  onClick={() => onFocusQuote(ann.quote)}
                >
                  {ann.quote && (
                    <div style={{ fontSize: "0.76rem", fontStyle: "italic", color: "var(--w-accent)", borderLeft: "2px solid var(--w-accent)", paddingLeft: 7 }}>
                      « {ann.quote} »
                    </div>
                  )}
                  <div style={{ fontSize: "0.8rem" }}>{ann.comment}</div>
                  {ann.suggestion && (
                    <div style={{ fontSize: "0.75rem", color: "var(--w-muted)" }}>Piste : {ann.suggestion}</div>
                  )}
                </button>
              ))}
            </div>
          )}

          <div className={styles.card}>
            <div style={{ fontSize: "0.8rem", fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
              <MessageSquare size={13} /> Discuter avec {activeReview.reviewer_name}
            </div>
            {activeReview.messages.map((m, idx) => (
              <div
                key={idx}
                className={m.role === "user" ? styles.cardMuted : styles.card}
                style={{ fontSize: "0.8rem", whiteSpace: "pre-wrap" }}
              >
                <strong>{m.role === "user" ? "Moi" : activeReview.reviewer_name} :</strong> {m.content}
              </div>
            ))}
            <form onSubmit={handleReply} style={{ display: "flex", gap: 6 }}>
              <input
                className={styles.input}
                placeholder={`Poser une question à ${activeReview.reviewer_name}…`}
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                disabled={busy || offlineMode}
              />
              <button type="submit" className={styles.primaryBtn} disabled={busy || offlineMode || !replyText.trim()}>
                <Send size={13} />
              </button>
            </form>
          </div>
        </>
      )}
    </div>
  );
}
