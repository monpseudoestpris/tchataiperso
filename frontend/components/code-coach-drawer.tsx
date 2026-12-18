"use client";

import { LoaderCircle, MessageSquareCode, Send } from "lucide-react";
import { useState, type FormEvent } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { askCodeCoach, type CodeCoachMessage } from "@/lib/code-api";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import styles from "./code-studio.module.css";

interface CodeCoachDrawerProps {
  exerciseId: string;
  currentCode: string;
  messages: CodeCoachMessage[];
  onMessagesChange: (next: CodeCoachMessage[]) => void;
}

const QUICK_QUESTIONS = [
  "Explique-moi le piège principal",
  "Pourquoi mon code bloque ?",
  "Comment rendre ça plus idiomatique ?",
];

export function CodeCoachDrawer({
  exerciseId,
  currentCode,
  messages,
  onMessagesChange,
}: CodeCoachDrawerProps) {
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { isOffline } = useOfflineMode();

  async function submitQuestion(text: string) {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await askCodeCoach(exerciseId, trimmed, currentCode);
      onMessagesChange(res.coach_messages);
      setQuestion("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur du Coach.");
    } finally {
      setSending(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void submitQuestion(question);
  }

  return (
    <div className={styles.coachBox}>
      <div className={styles.solutionHeader}>
        <span className={styles.row}>
          <MessageSquareCode size={14} />
          Coach Socratique (lit ton code actuel sans spoiler)
        </span>
      </div>

      {messages.length > 0 ? (
        <div className={styles.coachMessages}>
          {messages.map((msg, idx) => (
            <div
              key={`${msg.role}-${idx}-${msg.content.slice(0, 16)}`}
              className={msg.role === "user" ? styles.coachMsgUser : styles.coachMsgBot}
            >
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
            </div>
          ))}
        </div>
      ) : (
        <div style={{ padding: "10px 12px" }} className={styles.row}>
          {QUICK_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              className={styles.btn}
              disabled={sending || isOffline}
              title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
              onClick={() => void submitQuestion(q)}
            >
              {q}
            </button>
          ))}
        </div>
      )}

      {error && (
        <div style={{ padding: "0 12px 6px", fontSize: 12, color: "#ef4444" }} role="alert">
          {error}
        </div>
      )}

      <form className={styles.coachForm} onSubmit={handleSubmit}>
        <input
          type="text"
          className={styles.input}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={isOffline ? OFFLINE_DISABLED_REASON : "Pose une question sur ton code..."}
          disabled={sending || isOffline}
          aria-label="Question au Coach Socratique"
        />
        <button
          type="submit"
          className={styles.btnPrimary}
          disabled={sending || !question.trim() || isOffline}
          title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
        >
          {sending ? <LoaderCircle size={14} className="animate-spin" /> : <Send size={14} />}
          Demander
        </button>
      </form>
    </div>
  );
}
