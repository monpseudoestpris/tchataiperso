"use client";

import { useEffect, useState } from "react";
import { LoaderCircle, RotateCcw, Send, Sparkles } from "lucide-react";
import { MathMarkdown } from "@/components/math-markdown";
import { VoiceRecorderButton } from "@/components/voice-recorder-button";
import {
  formatVertexModelShort,
  resetTutorThread,
  sendTutorMessage,
  type CourseDetail,
  type CourseTutorThreadItem,
} from "@/lib/courses-api";
import styles from "./course-studio-modal.module.css";

interface TutorPersonaInfo {
  id: string;
  name: string;
  tagline: string;
}

interface CourseTutorsPanelProps {
  course: CourseDetail;
  personas: TutorPersonaInfo[];
  threads: CourseTutorThreadItem[];
  overrideModel: string;
  sttEnabled?: boolean;
  onUpdated: () => Promise<void>;
  onPendingChange?: (count: number) => void;
}

export function CourseTutorsPanel({
  course,
  personas,
  threads,
  overrideModel,
  sttEnabled = true,
  onUpdated,
  onPendingChange,
}: CourseTutorsPanelProps) {
  const [selectedPersona, setSelectedPersona] = useState<string>(personas[0]?.id || "feynman");
  const [draftByPersona, setDraftByPersona] = useState<Record<string, string>>({});
  const [pendingPersonas, setPendingPersonas] = useState<Record<string, boolean>>({});
  const [routingHintByPersona, setRoutingHintByPersona] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const pendingCount = Object.values(pendingPersonas).filter(Boolean).length;
  useEffect(() => {
    onPendingChange?.(pendingCount);
  }, [pendingCount, onPendingChange]);

  const activePersona = personas.find((p) => p.id === selectedPersona) || personas[0];
  const activeThread = threads.find((t) => t.persona === selectedPersona);
  const messages = activeThread?.messages || [];
  const draft = draftByPersona[selectedPersona] || "";
  const isCurrentPending = Boolean(pendingPersonas[selectedPersona]);

  async function handleSend() {
    const personaToSend = selectedPersona;
    const text = (draftByPersona[personaToSend] || "").trim();
    if (!text || pendingPersonas[personaToSend]) return;

    setPendingPersonas((prev) => ({ ...prev, [personaToSend]: true }));
    setDraftByPersona((prev) => ({ ...prev, [personaToSend]: "" }));
    setError(null);
    try {
      const res = await sendTutorMessage(course.id, personaToSend, text, overrideModel);
      setRoutingHintByPersona((prev) => ({ ...prev, [personaToSend]: res.routing_reason }));
      await onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur d'envoi au prof IA.");
      setDraftByPersona((prev) => ({ ...prev, [personaToSend]: text }));
    } finally {
      setPendingPersonas((prev) => ({ ...prev, [personaToSend]: false }));
    }
  }

  return (
    <div>
      {error && (
        <div className={styles.errorBanner}>
          <span>{error}</span>
          <button type="button" className={styles.btn} onClick={() => setError(null)}>
            Fermer
          </button>
        </div>
      )}

      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <div className={styles.navPills}>
            {personas.map((p) => {
              const busy = Boolean(pendingPersonas[p.id]);
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`${styles.pill} ${selectedPersona === p.id ? styles.pillActive : ""}`}
                  onClick={() => setSelectedPersona(p.id)}
                >
                  {busy && <LoaderCircle size={11} className="animate-spin" />}
                  {p.name}
                </button>
              );
            })}
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            {activeThread?.model_used && (
              <span
                className={styles.modelTagDiscrete}
                title={routingHintByPersona[selectedPersona] || activeThread.model_used}
              >
                <Sparkles size={11} /> {formatVertexModelShort(activeThread.model_used)}
              </span>
            )}
            <button
              type="button"
              className={styles.btn}
              disabled={messages.length === 0 || isCurrentPending}
              onClick={async () => {
                await resetTutorThread(course.id, selectedPersona);
                await onUpdated();
              }}
            >
              <RotateCcw size={14} /> Réinitialiser
            </button>
          </div>
        </div>

        {activePersona && (
          <p style={{ fontSize: 13, color: "var(--muted)", margin: "0 0 12px" }}>
            <strong>{activePersona.name}</strong> — {activePersona.tagline}
          </p>
        )}

        <div className={styles.chatBox}>
          {messages.length === 0 && !isCurrentPending ? (
            <div className={styles.emptyState} style={{ padding: "24px 12px" }}>
              <p style={{ margin: 0 }}>
                Démarrez la séance avec <strong>{activePersona?.name}</strong> (à l&apos;écrit ou au micro).
              </p>
            </div>
          ) : (
            <>
              {messages.map((m, i) => (
                <div
                  key={`${selectedPersona}-${i}-${m.created_at || i}`}
                  className={m.role === "user" ? styles.chatMsgUser : styles.chatMsgAssistant}
                >
                  <MathMarkdown className={styles.prose} content={m.content} />
                  {m.role === "assistant" && m.model_used && (
                    <div style={{ marginTop: 6, display: "flex", justifyContent: "flex-end" }}>
                      <span className={styles.modelTagDiscrete} title={m.model_used}>
                        <Sparkles size={10} /> {formatVertexModelShort(m.model_used)}
                      </span>
                    </div>
                  )}
                </div>
              ))}
              {isCurrentPending && (
                <div className={styles.chatMsgAssistant} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <LoaderCircle size={14} className="animate-spin" />
                  <span style={{ fontSize: 13, color: "var(--muted)" }}>
                    {activePersona?.name} rédige sa réponse…
                  </span>
                  <span className={styles.modelTagDiscrete}>
                    <Sparkles size={10} /> {formatVertexModelShort(overrideModel || activeThread?.model_used || course.auto_model_last)}
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        <div style={{ display: "flex", gap: 8, marginTop: 12, alignItems: "flex-end" }}>
          <textarea
            className={styles.textarea}
            style={{ minHeight: 54 }}
            rows={2}
            placeholder={`Parlez à ${activePersona?.name || "votre prof"}...`}
            value={draft}
            onChange={(e) =>
              setDraftByPersona((prev) => ({ ...prev, [selectedPersona]: e.target.value }))
            }
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
          />
          <VoiceRecorderButton
            sttEnabled={sttEnabled}
            disabled={isCurrentPending}
            onTranscribed={(txt) =>
              setDraftByPersona((prev) => ({
                ...prev,
                [selectedPersona]: prev[selectedPersona] ? `${prev[selectedPersona]} ${txt}` : txt,
              }))
            }
            onError={(msg) => setError(msg)}
          />
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={!draft.trim() || isCurrentPending}
            onClick={() => void handleSend()}
          >
            {isCurrentPending ? <LoaderCircle size={15} className="animate-spin" /> : <Send size={15} />}
            Envoyer
          </button>
        </div>
      </div>
    </div>
  );
}
