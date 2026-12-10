"use client";

/**
 * Boîte de dialogue thémée légère (remplace les `window.prompt` et `window.confirm` natifs).
 * Respecte Bastien & Scapin (auto-focus, Escape, Enter, boutons verbe+objet, zéro perte accidentelle).
 */

import { AlertTriangle, Check, X } from "lucide-react";
import { useEffect, useState } from "react";
import styles from "./brain-studio.module.css";

export interface BrainInlineDialogSpec {
  mode: "confirm" | "prompt";
  title: string;
  description?: string;
  placeholder?: string;
  defaultValue?: string;
  inputType?: "text" | "password";
  multiline?: boolean;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: (value: string) => void | Promise<void>;
}

export interface BrainInlineDialogProps {
  spec: BrainInlineDialogSpec | null;
  onClose: () => void;
}

export function BrainInlineDialog({ spec, onClose }: BrainInlineDialogProps) {
  if (!spec) return null;
  return (
    <BrainInlineDialogInner
      key={`${spec.mode}-${spec.title}-${spec.defaultValue ?? ""}`}
      spec={spec}
      onClose={onClose}
    />
  );
}

function BrainInlineDialogInner({
  spec,
  onClose,
}: {
  spec: BrainInlineDialogSpec;
  onClose: () => void;
}) {
  const [value, setValue] = useState(spec.defaultValue ?? "");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, onClose]);

  const handleSubmit = async () => {
    if (busy) return;
    if (spec.mode === "prompt" && !value.trim() && spec.defaultValue === undefined) {
      return;
    }
    setBusy(true);
    try {
      await spec.onConfirm(value);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={styles.modalBackdrop}
      style={{ zIndex: 220 }}
      onClick={() => {
        if (!busy && (spec.mode === "confirm" || !value.trim())) onClose();
      }}
    >
      <div
        className={styles.modalCard}
        style={{ maxWidth: 460 }}
        role="dialog"
        aria-modal="true"
        aria-label={spec.title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.modalHeader}>
          <span className={styles.modalTitle}>
              {spec.danger ? (
              <AlertTriangle size={15} style={{ color: "var(--status-danger-ink, #dc2626)" }} aria-hidden="true" />
            ) : null}
            <span>{spec.title}</span>
          </span>
          <button
            type="button"
            className={styles.ghostIconBtn}
            onClick={onClose}
            disabled={busy}
            aria-label="Fermer"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        {spec.description && <p className={styles.modalSub}>{spec.description}</p>}

        {spec.mode === "prompt" &&
          (spec.multiline ? (
            <textarea
              className={styles.captureTextarea}
              rows={5}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={spec.placeholder}
              autoFocus
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.code === "Enter") {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
            />
          ) : (
            <input
              type={spec.inputType ?? "text"}
              className={styles.propInput}
              style={{ width: "100%", padding: "9px 11px", fontSize: "0.88rem" }}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={spec.placeholder}
              autoFocus
              onKeyDown={(e) => {
                if (e.code === "Enter") {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
            />
          ))}

        <div className={styles.modalFooter}>
          <button type="button" className={styles.iconBtn} onClick={onClose} disabled={busy}>
            {spec.cancelLabel ?? "Conserver / Annuler"}
          </button>
          <button
            type="button"
            className={`${styles.iconBtn} ${spec.danger ? styles.iconBtnDanger : styles.iconBtnPrimary}`}
            style={
              spec.danger
                ? {
                    background: "#dc2626",
                    borderColor: "#b91c1c",
                    color: "#ffffff",
                  }
                : undefined
            }
            onClick={() => void handleSubmit()}
            disabled={busy}
          >
            <Check size={14} aria-hidden="true" />
            <span>{busy ? "En cours…" : spec.confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
