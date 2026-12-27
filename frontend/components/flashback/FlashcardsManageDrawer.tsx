"use client";

import React from "react";
import { Plus, Target, Trash2, X } from "lucide-react";
import { OFFLINE_DISABLED_REASON } from "@/lib/offline-mode";
import { DifficultySlider10 } from "./DifficultySlider10";
import styles from "./StudioShell.module.css";

export interface FlashcardSetSummary {
  id: string;
  label: string;
  created_at?: string | null;
  card_count?: number | null;
  difficulty_tier?: string | null;
}

export interface FlashcardsManageDrawerProps {
  themeId: string;
  targetCount: number;
  countOptions: readonly number[];
  difficultyLevel: number;
  focusPrompt: string;
  fcLoading: boolean;
  fcProgressLabel: string;
  isOffline: boolean;
  totalCards: number;
  cardSets: FlashcardSetSummary[];
  activeSetFilter: string;
  formatHistoryDate: (iso: string | null | undefined) => string;
  onChangeTargetCount: (n: number) => void;
  onChangeDifficulty: (n: number) => void;
  onClearFocusPrompt: () => void;
  onOpenFocusModal: () => void;
  onGenerateNewSet: () => void;
  onToggleManualCard: () => void;
  onSelectSet: (setId: string) => void;
  onRequestDeleteSet: (set: FlashcardSetSummary) => void;
  onRequestClearAll: () => void;
  onClose: () => void;
}

export function FlashcardsManageDrawer({
  themeId,
  targetCount,
  countOptions,
  difficultyLevel,
  focusPrompt,
  fcLoading,
  fcProgressLabel,
  isOffline,
  totalCards,
  cardSets,
  activeSetFilter,
  formatHistoryDate,
  onChangeTargetCount,
  onChangeDifficulty,
  onClearFocusPrompt,
  onOpenFocusModal,
  onGenerateNewSet,
  onToggleManualCard,
  onSelectSet,
  onRequestDeleteSet,
  onRequestClearAll,
  onClose,
}: FlashcardsManageDrawerProps) {
  return (
    <div
      role="region"
      aria-label="Créer ou gérer les cartes mémoire"
      style={{
        padding: "0.85rem 1rem",
        borderRadius: "var(--radius-md)",
        border: "1px solid var(--border-subtle)",
        background: "var(--bg-panel)",
        display: "flex",
        flexDirection: "column",
        gap: "0.75rem",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
        <strong style={{ fontSize: "0.88rem", color: "var(--ink-primary)" }}>
          Créer ou gérer mes cartes mémoire
        </strong>
        <button
          type="button"
          className={styles.btnGhost}
          style={{ padding: "0.24rem 0.45rem" }}
          onClick={onClose}
          aria-label="Fermer le panneau de gestion des cartes"
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" }}>
        <button
          type="button"
          className={`${styles.btnPrimary} tabular-nums`}
          onClick={onGenerateNewSet}
          disabled={fcLoading || isOffline}
          title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
        >
          <Plus size={15} strokeWidth={1.85} aria-hidden="true" />
          {fcLoading ? fcProgressLabel : `Générer +${targetCount} cartes`}
        </button>

        <button
          type="button"
          className={styles.btnSecondary}
          onClick={onToggleManualCard}
          title="Créer une carte mémoire manuellement (100 % hors-ligne)"
        >
          <Plus size={14} strokeWidth={1.9} aria-hidden="true" />
          Carte manuelle
        </button>

        <button
          type="button"
          className={styles.btnSecondary}
          onClick={onOpenFocusModal}
          disabled={fcLoading || isOffline}
          title={
            isOffline
              ? OFFLINE_DISABLED_REASON
              : "Cibler une partie précise du cours"
          }
        >
          <Target size={14} strokeWidth={1.9} aria-hidden="true" />
          Cibler une partie…
        </button>

        <select
          className={styles.selectInput}
          style={{ width: "auto", padding: "0.38rem 0.65rem", fontSize: "0.82rem" }}
          value={targetCount}
          onChange={(e) => onChangeTargetCount(Number(e.target.value))}
          aria-label="Nombre de cartes à générer"
        >
          {countOptions.map((n) => (
            <option key={n} value={n}>
              {n} cartes
            </option>
          ))}
        </select>

        <DifficultySlider10
          id={`workshop-difficulty-fc-${themeId}`}
          value={difficultyLevel}
          onChange={onChangeDifficulty}
          compact
        />
      </div>

      {focusPrompt.trim() && (
        <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
          <span className={styles.modeChip} title={focusPrompt}>
            Cible : {focusPrompt.trim().slice(0, 48)}
            {focusPrompt.trim().length > 48 ? "…" : ""}
            <button
              type="button"
              onClick={onClearFocusPrompt}
              aria-label="Retirer le ciblage"
              style={{
                background: "transparent",
                border: "none",
                color: "inherit",
                cursor: "pointer",
                padding: 0,
                display: "inline-flex",
              }}
            >
              <X size={12} />
            </button>
          </span>
        </div>
      )}

      {cardSets.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem" }}>
          <span style={{ fontSize: "0.75rem", fontWeight: 700, color: "var(--ink-secondary)" }}>
            Mes paquets ({cardSets.length})
          </span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
            {cardSets.map((set) => {
              const isSelected = activeSetFilter === set.id;
              return (
                <div
                  key={set.id}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.35rem",
                    padding: "0.3rem 0.55rem",
                    borderRadius: "var(--radius-sm)",
                    border: isSelected
                      ? "1px solid var(--accent-primary)"
                      : "1px solid var(--border-subtle)",
                    background: isSelected ? "var(--accent-soft-bg)" : "var(--bg-canvas)",
                    fontSize: "0.78rem",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onSelectSet(set.id)}
                    style={{
                      border: "none",
                      background: "transparent",
                      color: "var(--ink-primary)",
                      fontWeight: isSelected ? 700 : 500,
                      cursor: "pointer",
                      padding: 0,
                      textAlign: "left",
                    }}
                  >
                    {set.label} ({set.card_count ?? 0})
                    {set.created_at ? ` · ${formatHistoryDate(set.created_at)}` : ""}
                  </button>
                  <button
                    type="button"
                    onClick={() => onRequestDeleteSet(set)}
                    aria-label={`Supprimer le paquet ${set.label}`}
                    title={`Supprimer le paquet ${set.label}`}
                    style={{
                      border: "none",
                      background: "transparent",
                      color: "var(--ink-muted)",
                      cursor: "pointer",
                      padding: "0.1rem",
                      display: "inline-flex",
                    }}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {totalCards > 0 && (
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            paddingTop: "0.4rem",
            borderTop: "1px solid var(--border-subtle)",
          }}
        >
          <button
            type="button"
            className={styles.btnGhost}
            style={{ color: "var(--status-err-ink, #dc2626)", fontSize: "0.78rem" }}
            onClick={onRequestClearAll}
          >
            <Trash2 size={13} strokeWidth={1.85} aria-hidden="true" />
            Supprimer toutes les cartes ({totalCards})
          </button>
        </div>
      )}
    </div>
  );
}
