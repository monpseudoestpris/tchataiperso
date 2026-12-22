"use client";

import React, { useState } from "react";
import { Loader2, Plus, Sparkles, Trash2 } from "lucide-react";

import type { WritingWriter } from "@/lib/writing-api";
import styles from "./writing-studio.module.css";

interface WritingWritersPanelProps {
  writers: WritingWriter[];
  offlineMode: boolean;
  busy: boolean;
  onAskWriterReview: (writerId: string) => Promise<void>;
  onCreateCustomWriter: (payload: {
    name: string;
    tagline: string;
    style_focus: string;
    voice_instructions: string;
    priorities: string[];
  }) => Promise<void>;
  onDeleteCustomWriter: (writerId: string) => Promise<void>;
}

export function WritingWritersPanel({
  writers,
  offlineMode,
  busy,
  onAskWriterReview,
  onCreateCustomWriter,
  onDeleteCustomWriter,
}: WritingWritersPanelProps) {
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState("");
  const [tagline, setTagline] = useState("");
  const [voice, setVoice] = useState("");
  const [prioritiesText, setPrioritiesText] = useState("");

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await onCreateCustomWriter({
      name: name.trim(),
      tagline: tagline.trim(),
      style_focus: tagline.trim(),
      voice_instructions: voice.trim() || `Adopte la voix et les priorités littéraires de ${name.trim()}.`,
      priorities: prioritiesText.split("\n").map((s) => s.trim()).filter(Boolean),
    });
    setName("");
    setTagline("");
    setVoice("");
    setPrioritiesText("");
    setShowAdd(false);
  };

  return (
    <div className={styles.scrollPane}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <span style={{ fontWeight: 700, fontSize: "0.84rem" }}>Salon des Écrivains ({writers.length})</span>
        <button type="button" className={styles.secondaryBtn} style={{ padding: "4px 9px", fontSize: "0.76rem" }} onClick={() => setShowAdd((v) => !v)}>
          <Plus size={13} /> Ajouter
        </button>
      </div>

      {showAdd && (
        <form onSubmit={handleAdd} className={styles.cardMuted} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <input className={styles.input} placeholder="Nom de l'écrivain…" value={name} onChange={(e) => setName(e.target.value)} required />
          <input className={styles.input} placeholder="Accroche / style (ex. Polar noir incisif)…" value={tagline} onChange={(e) => setTagline(e.target.value)} />
          <textarea className={styles.textarea} style={{ minHeight: 54 }} placeholder="Instructions de voix…" value={voice} onChange={(e) => setVoice(e.target.value)} />
          <textarea className={styles.textarea} style={{ minHeight: 48 }} placeholder="Priorités (1 par ligne)…" value={prioritiesText} onChange={(e) => setPrioritiesText(e.target.value)} />
          <div style={{ display: "flex", gap: 6 }}>
            <button type="submit" className={styles.primaryBtn} style={{ flex: 1 }}>Enregistrer</button>
            <button type="button" className={styles.secondaryBtn} onClick={() => setShowAdd(false)}>Annuler</button>
          </div>
        </form>
      )}

      {writers.map((w) => (
        <div key={w.id} className={styles.card}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: "50%",
                  background: w.accent_color || "var(--w-accent)",
                  color: "#fff",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "0.76rem",
                  fontWeight: 700,
                  flexShrink: 0,
                }}
              >
                {w.avatar_initials}
              </span>
              <div>
                <div style={{ fontWeight: 700, fontSize: "0.85rem" }}>{w.name}</div>
                <div style={{ fontSize: "0.74rem", color: "var(--w-muted)" }}>{w.genres.join(" · ")}</div>
              </div>
            </div>
            {w.is_custom && (
              <button type="button" className={styles.iconBtn} onClick={() => void onDeleteCustomWriter(w.id)} title="Supprimer">
                <Trash2 size={13} />
              </button>
            )}
          </div>
          <div style={{ fontSize: "0.78rem", color: "var(--w-muted)" }}>{w.tagline}</div>
          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={busy || offlineMode}
            onClick={() => void onAskWriterReview(w.id)}
          >
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
            Demander son avis (Neon)
          </button>
        </div>
      ))}
    </div>
  );
}
