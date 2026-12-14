"use client";

import React, { useState } from "react";
import { History, Trash2 } from "lucide-react";
import styles from "./GenerationHistoryPicker.module.css";

export interface GenerationHistoryItem {
  id: string;
  label: string;
  meta?: string;
  /** false pour les entrées virtuelles (« Toutes les cartes »…) qu'on ne peut pas supprimer. */
  deletable?: boolean;
}

/**
 * Sélecteur d'historique commun (slides, podcasts, carte mentale, quiz…) :
 * reprendre une ancienne génération en un clic, supprimer avec confirmation en ligne.
 */
export function GenerationHistoryPicker({
  title,
  items,
  activeId,
  onSelect,
  onDelete,
}: {
  title: string;
  items: GenerationHistoryItem[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onDelete?: (id: string) => void;
}) {
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  if (items.length === 0 || (items.length === 1 && !onDelete)) {
    return null;
  }

  return (
    <div className={styles.wrap} role="group" aria-label={title}>
      <span className={styles.title}>
        <History size={14} strokeWidth={2} aria-hidden="true" />
        {title} ({items.length})
      </span>
      <div className={styles.list}>
        {items.map((item) => {
          const isActive = item.id === activeId;
          const isConfirming = confirmingId === item.id;
          return (
            <div key={item.id} className={`${styles.chip} ${isActive ? styles.chipActive : ""}`}>
              {isConfirming ? (
                <>
                  <span className={styles.confirmText}>Supprimer « {item.label} » ?</span>
                  <button
                    type="button"
                    className={styles.confirmBtn}
                    onClick={() => {
                      setConfirmingId(null);
                      onDelete?.(item.id);
                    }}
                  >
                    Supprimer
                  </button>
                  <button type="button" className={styles.cancelBtn} onClick={() => setConfirmingId(null)} autoFocus>
                    Garder
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className={styles.selectBtn}
                    aria-pressed={isActive}
                    onClick={() => onSelect(item.id)}
                    title={item.meta ? `${item.label} — ${item.meta}` : item.label}
                  >
                    <span className={styles.label}>{item.label}</span>
                    {item.meta && <span className={styles.meta}>{item.meta}</span>}
                  </button>
                  {onDelete && item.deletable !== false && (
                    <button
                      type="button"
                      className={styles.deleteBtn}
                      onClick={() => setConfirmingId(item.id)}
                      aria-label={`Supprimer ${item.label}`}
                      title="Supprimer"
                    >
                      <Trash2 size={13} strokeWidth={1.9} aria-hidden="true" />
                    </button>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Date courte lisible (« 6 déc., 19:42 ») pour les métadonnées d'historique. */
export function formatHistoryDate(iso: string | null | undefined): string {
  if (!iso) {
    return "";
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return "";
  }
  return d.toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
