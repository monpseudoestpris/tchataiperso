"use client";

import { Check, Trash2, X } from "lucide-react";
import { useState } from "react";

import styles from "./finance-confirm-delete-button.module.css";

type FinanceConfirmDeleteButtonProps = {
  /** Libellé accessible et info-bulle décrivant précisément l'objet supprimé (ex. "Supprimer la liste"). */
  label: string;
  /** Texte court du bouton de confirmation (ex. "Supprimer ?"). */
  confirmLabel?: string;
  /** Texte visible en mode normal si non icône seule. */
  buttonText?: string;
  disabled?: boolean;
  compact?: boolean;
  onConfirm: () => void | Promise<void>;
};

/**
 * Bouton de suppression sécurisé à 2 temps (confirmation inline non bloquante).
 * Conforme Bastien & Scapin (Contrôle explicite, Loi de Fitts) et zéro `window.confirm`.
 */
export function FinanceConfirmDeleteButton({
  label,
  confirmLabel = "Confirmer",
  buttonText,
  disabled = false,
  compact = true,
  onConfirm,
}: FinanceConfirmDeleteButtonProps) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);

  if (armed) {
    return (
      <span
        className={styles.confirmGroup}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className={styles.confirmBtn}
          disabled={disabled || busy}
          aria-label={`Confirmer : ${label}`}
          onClick={async (e) => {
            e.stopPropagation();
            setBusy(true);
            try {
              await onConfirm();
            } finally {
              setBusy(false);
              setArmed(false);
            }
          }}
        >
          <Check size={12} />
          <span>{confirmLabel}</span>
        </button>
        <button
          type="button"
          className={styles.cancelBtn}
          disabled={busy}
          aria-label="Conserver"
          title="Conserver"
          onClick={(e) => {
            e.stopPropagation();
            setArmed(false);
          }}
        >
          <X size={12} />
        </button>
      </span>
    );
  }

  return (
    <button
      type="button"
      className={compact ? styles.triggerCompact : styles.triggerBtn}
      disabled={disabled}
      title={label}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        setArmed(true);
      }}
    >
      <Trash2 size={compact ? 12 : 13} />
      {buttonText && <span>{buttonText}</span>}
    </button>
  );
}
