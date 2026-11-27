"use client";

import { useRef, type TouchEvent } from "react";
import { ChevronDown, ChevronUp, Square } from "lucide-react";
import styles from "./composer-collapse-bar.module.css";

export function formatCollapsedDraftPreview(draft: string, maxChars = 48): string | null {
  const normalized = draft.replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

export function buildCollapsedStatusBadges(opts: {
  attachmentCount: number;
  visualDocCount: number;
  activeModes: string[];
}): string[] {
  const badges: string[] = [];
  const totalFiles = opts.attachmentCount + opts.visualDocCount;
  if (totalFiles > 0) {
    badges.push(totalFiles === 1 ? "1 pièce" : `${totalFiles} pièces`);
  }
  for (const mode of opts.activeModes) {
    if (mode) badges.push(mode);
  }
  return badges;
}

type ComposerCollapseHandleProps = {
  onCollapse: () => void;
};

export function ComposerCollapseHandle({ onCollapse }: ComposerCollapseHandleProps) {
  const touchStartYRef = useRef<number | null>(null);

  function handleTouchStart(event: TouchEvent<HTMLButtonElement>) {
    touchStartYRef.current = event.touches[0]?.clientY ?? null;
  }

  function handleTouchEnd(event: TouchEvent<HTMLButtonElement>) {
    if (touchStartYRef.current === null) return;
    const endY = event.changedTouches[0]?.clientY;
    const startY = touchStartYRef.current;
    touchStartYRef.current = null;
    if (typeof endY === "number" && endY - startY > 28) {
      onCollapse();
    }
  }

  return (
    <div className={styles.handleRow}>
      <button
        type="button"
        className={styles.handleButton}
        onClick={onCollapse}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        aria-label="Réduire la zone de saisie"
        aria-expanded={true}
        title="Réduire la zone de saisie pour lire l’écran"
      >
        <span className={styles.grabberPill} aria-hidden="true" />
        <ChevronDown size={14} aria-hidden="true" />
        <span className={styles.handleLabel}>Réduire</span>
      </button>
    </div>
  );
}

type ComposerCollapsedDockProps = {
  draft: string;
  attachmentCount: number;
  visualDocCount: number;
  activeModes: string[];
  isStreaming: boolean;
  disabled?: boolean;
  onExpand: () => void;
  onStopStreaming: () => void;
};

export function ComposerCollapsedDock({
  draft,
  attachmentCount,
  visualDocCount,
  activeModes,
  isStreaming,
  disabled = false,
  onExpand,
  onStopStreaming,
}: ComposerCollapsedDockProps) {
  const touchStartYRef = useRef<number | null>(null);
  const draftPreview = formatCollapsedDraftPreview(draft);
  const badges = buildCollapsedStatusBadges({
    attachmentCount,
    visualDocCount,
    activeModes,
  });

  function handleTouchStart(event: TouchEvent<HTMLDivElement>) {
    touchStartYRef.current = event.touches[0]?.clientY ?? null;
  }

  function handleTouchEnd(event: TouchEvent<HTMLDivElement>) {
    if (touchStartYRef.current === null) return;
    const endY = event.changedTouches[0]?.clientY;
    const startY = touchStartYRef.current;
    touchStartYRef.current = null;
    if (typeof endY === "number" && startY - endY > 24) {
      onExpand();
    }
  }

  return (
    <div
      className={styles.collapsedDock}
      role="region"
      aria-label="Zone de saisie réduite"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      <button
        type="button"
        className={styles.expandButton}
        onClick={onExpand}
        disabled={disabled}
        aria-expanded={false}
        aria-label="Afficher la zone de saisie"
        title="Afficher la zone de saisie"
      >
        <ChevronUp size={16} className={styles.expandIcon} aria-hidden="true" />
        <span className={draftPreview ? styles.draftPreview : styles.placeholderLabel}>
          {draftPreview ? `Brouillon : ${draftPreview}` : "Écrire un message…"}
        </span>
        {badges.length > 0 && (
          <span className={styles.badges}>
            {badges.slice(0, 2).map((badge) => (
              <span key={badge} className={styles.badge}>
                {badge}
              </span>
            ))}
            {badges.length > 2 && (
              <span className={styles.badge}>+{badges.length - 2}</span>
            )}
          </span>
        )}
      </button>
      {isStreaming && (
        <button
          type="button"
          className={styles.stopButton}
          onClick={onStopStreaming}
          aria-label="Interrompre la génération"
          title="Interrompre la génération"
        >
          <Square size={13} fill="currentColor" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
