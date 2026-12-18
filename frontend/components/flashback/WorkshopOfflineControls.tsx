"use client";

import React, { useState } from "react";
import { Check, Pencil, Plus, X } from "lucide-react";
import styles from "./StudioShell.module.css";
import wStyles from "./WorkshopsPanel.module.css";

export interface ManualFlashcardDrawerProps {
  mode: "create" | "edit";
  initialFront?: string;
  initialBack?: string;
  busy?: boolean;
  onSave: (frontMarkdown: string, backMarkdown: string) => Promise<void>;
  onCancel: () => void;
}

export function ManualFlashcardDrawer({
  mode,
  initialFront = "",
  initialBack = "",
  busy = false,
  onSave,
  onCancel,
}: ManualFlashcardDrawerProps) {
  const [front, setFront] = useState<string>(initialFront);
  const [back, setBack] = useState<string>(initialBack);
  const canSubmit = !busy && front.trim().length > 0 && back.trim().length > 0;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    await onSave(front.trim(), back.trim());
  }

  return (
    <form
      className={wStyles.checkPanel}
      onSubmit={(e) => void handleSubmit(e)}
      aria-label={mode === "create" ? "Créer une flashcard manuelle" : "Modifier cette flashcard"}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
        <strong style={{ display: "inline-flex", alignItems: "center", gap: "0.38rem", fontSize: "0.84rem" }}>
          {mode === "create" ? <Plus size={14} /> : <Pencil size={14} />}
          {mode === "create"
            ? "Nouvelle flashcard FSRS manuelle (100 % locale, Markdown & LaTeX $...$ supportés)"
            : "Modifier le recto et le verso de cette flashcard"}
        </strong>
        <button
          type="button"
          className={styles.btnGhost}
          onClick={onCancel}
          disabled={busy}
          aria-label="Fermer l'éditeur de carte"
        >
          <X size={14} />
        </button>
      </div>

      <div style={{ display: "grid", gap: "0.55rem", marginTop: "0.45rem" }}>
        <label style={{ display: "grid", gap: "0.22rem", fontSize: "0.78rem", fontWeight: 600 }}>
          <span>Recto (question / problème autonome)</span>
          <textarea
            className={styles.textInput}
            rows={3}
            value={front}
            onChange={(e) => setFront(e.target.value)}
            placeholder="Ex. : Quelle est la dérivée de $f(x) = \ln(x^2 + 1)$ sur $\mathbb{R}$ ?"
            maxLength={8000}
            disabled={busy}
          />
        </label>
        <label style={{ display: "grid", gap: "0.22rem", fontSize: "0.78rem", fontWeight: 600 }}>
          <span>Verso (réponse / démonstration concise)</span>
          <textarea
            className={styles.textInput}
            rows={3}
            value={back}
            onChange={(e) => setBack(e.target.value)}
            placeholder="Ex. : Par composition $(u'/u)$, $f'(x) = \dfrac{2x}{x^2 + 1}$."
            maxLength={12000}
            disabled={busy}
          />
        </label>
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.45rem", marginTop: "0.5rem" }}>
        <button type="button" className={styles.btnGhost} onClick={onCancel} disabled={busy}>
          Annuler
        </button>
        <button type="submit" className={styles.btnPrimary} disabled={!canSubmit}>
          <Check size={14} />
          <span>{busy ? "Enregistrement…" : mode === "create" ? "Ajouter au paquet FSRS" : "Enregistrer la carte"}</span>
        </button>
      </div>
    </form>
  );
}
