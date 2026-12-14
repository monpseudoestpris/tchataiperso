"use client";

import React, { useRef } from "react";
import { ArrowDown, ArrowUp, Play, Plus, RefreshCw, Trash2 } from "lucide-react";
import modalStyles from "./CourseBuilderModal.module.css";
import styles from "./StudioShell.module.css";

export interface EditableOutlinePart {
  id?: string;
  title: string;
  objective: string;
  pointsText: string;
}

export interface CourseBuilderOutlineStepProps {
  editTitle: string;
  setEditTitle: (v: string) => void;
  editSubtitle: string;
  setEditSubtitle: (v: string) => void;
  editObjectives: string;
  setEditObjectives: (v: string) => void;
  editParts: EditableOutlinePart[];
  setEditParts: React.Dispatch<React.SetStateAction<EditableOutlinePart[]>>;
  aiFeedback: string;
  setAiFeedback: (v: string) => void;
  busyAction: string | null;
  onRefineWithAi: () => void;
  onValidateAndStart: () => void;
  onBackToBrief: () => void;
}

export function CourseBuilderOutlineStep({
  editTitle,
  setEditTitle,
  editSubtitle,
  setEditSubtitle,
  editObjectives,
  setEditObjectives,
  editParts,
  setEditParts,
  aiFeedback,
  setAiFeedback,
  busyAction,
  onRefineWithAi,
  onValidateAndStart,
  onBackToBrief,
}: CourseBuilderOutlineStepProps) {
  const nextPartSeqRef = useRef(1);

  function handleMovePart(idx: number, delta: -1 | 1) {
    const target = idx + delta;
    if (target < 0 || target >= editParts.length) {
      return;
    }
    setEditParts((prev) => {
      const next = [...prev];
      const itemA = next[idx];
      const itemB = next[target];
      if (!itemA || !itemB) {
        return prev;
      }
      next[idx] = itemB;
      next[target] = itemA;
      return next;
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
      <label className={styles.fieldLabel}>
        Titre du cours
        <input
          className={styles.textInput}
          value={editTitle}
          onChange={(e) => setEditTitle(e.target.value)}
        />
      </label>
      <label className={styles.fieldLabel}>
        Sous-titre / promesse pédagogique
        <input
          className={styles.textInput}
          value={editSubtitle}
          onChange={(e) => setEditSubtitle(e.target.value)}
        />
      </label>
      <label className={styles.fieldLabel}>
        Objectifs d&apos;apprentissage (1 par ligne)
        <textarea
          rows={3}
          className={styles.textInput}
          value={editObjectives}
          onChange={(e) => setEditObjectives(e.target.value)}
        />
      </label>

      <div className={modalStyles.refineBox}>
        <input
          className={styles.textInput}
          style={{ flex: 1, minWidth: "220px" }}
          value={aiFeedback}
          onChange={(e) => setAiFeedback(e.target.value)}
          placeholder="Demander à l'IA d'ajuster le plan (ex. Ajoute une partie exercices types)..."
        />
        <button
          type="button"
          className={styles.btnSecondary}
          disabled={!aiFeedback.trim() || Boolean(busyAction)}
          onClick={onRefineWithAi}
        >
          <RefreshCw size={14} strokeWidth={1.8} aria-hidden="true" />
          {busyAction === "refine" ? "Ajustement..." : "Ajuster avec l'IA"}
        </button>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "0.65rem" }}>
        <div className={modalStyles.partHeader}>
          <strong>Parties du cours ({editParts.length})</strong>
          <button
            type="button"
            className={styles.btnSecondary}
            onClick={() => {
              const seq = nextPartSeqRef.current++;
              setEditParts((prev) => [
                ...prev,
                {
                  id: `part-added-${seq}`,
                  title: `Partie ${prev.length + 1}`,
                  objective: "",
                  pointsText: "Définition\nExemple concret",
                },
              ]);
            }}
          >
            <Plus size={14} strokeWidth={1.8} />
            Ajouter une partie
          </button>
        </div>

        {editParts.map((p, idx) => (
          <div key={p.id ?? `part-edit-${idx}`} className={modalStyles.partCard}>
            <div className={modalStyles.partHeader}>
              <span className={modalStyles.partNumBadge}>#{idx + 1}</span>
              <div className={styles.topbarActions}>
                <button
                  type="button"
                  className={modalStyles.smallIconBtn}
                  disabled={idx === 0}
                  onClick={() => handleMovePart(idx, -1)}
                  aria-label={`Monter la partie ${idx + 1}`}
                >
                  <ArrowUp size={14} />
                </button>
                <button
                  type="button"
                  className={modalStyles.smallIconBtn}
                  disabled={idx >= editParts.length - 1}
                  onClick={() => handleMovePart(idx, 1)}
                  aria-label={`Descendre la partie ${idx + 1}`}
                >
                  <ArrowDown size={14} />
                </button>
                <button
                  type="button"
                  className={modalStyles.smallIconBtn}
                  disabled={editParts.length <= 1}
                  onClick={() => setEditParts((prev) => prev.filter((_, i) => i !== idx))}
                  aria-label={`Supprimer la partie ${idx + 1}`}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
            <input
              className={styles.textInput}
              value={p.title}
              onChange={(e) =>
                setEditParts((prev) =>
                  prev.map((item, i) => (i === idx ? { ...item, title: e.target.value } : item)),
                )
              }
              placeholder="Titre de la partie"
            />
            <input
              className={styles.textInput}
              value={p.objective}
              onChange={(e) =>
                setEditParts((prev) =>
                  prev.map((item, i) =>
                    i === idx ? { ...item, objective: e.target.value } : item,
                  ),
                )
              }
              placeholder="Objectif pédagogique de cette partie"
            />
            <textarea
              rows={2}
              className={styles.textInput}
              value={p.pointsText}
              onChange={(e) =>
                setEditParts((prev) =>
                  prev.map((item, i) =>
                    i === idx ? { ...item, pointsText: e.target.value } : item,
                  ),
                )
              }
              placeholder="Notions clés (1 par ligne)"
            />
          </div>
        ))}
      </div>

      <div className={styles.topbarActions}>
        <button
          type="button"
          className={styles.btnPrimary}
          disabled={Boolean(busyAction)}
          onClick={onValidateAndStart}
        >
          <Play size={15} strokeWidth={1.85} aria-hidden="true" />
          {busyAction === "validate"
            ? "Validation..."
            : "Valider ce plan & rédiger partie par partie"}
        </button>
        <button type="button" className={styles.btnSecondary} onClick={onBackToBrief}>
          Retour au brief
        </button>
      </div>
    </div>
  );
}
