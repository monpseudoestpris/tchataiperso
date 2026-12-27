"use client";

import React, { useEffect, useRef } from "react";
import { ChevronDown, ChevronRight, GitBranch, Sparkles, X } from "lucide-react";
import {
  stripLatexForPlainDisplay,
  type PositionedMindmapNode,
} from "@/lib/flashback/mindmapLayout";
import { MathText } from "./RichMarkdownMath";
import styles from "./MindmapNodeModal.module.css";

const HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;

export interface MindmapNodeModalProps {
  node: PositionedMindmapNode;
  categoryLabel: string | null;
  onClose: () => void;
  onToggleBranch: (nodeId: string) => void;
}

export function MindmapNodeModal({
  node,
  categoryLabel,
  onClose,
  onToggleBranch,
}: MindmapNodeModalProps) {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const safeColor = node.color && HEX_COLOR_RE.test(node.color.trim()) ? node.color.trim() : null;
  const hasEmoji = Boolean(node.emoji && node.emoji !== "◦");

  useEffect(() => {
    closeBtnRef.current?.focus({ preventScroll: true });
  }, [node.id]);

  useEffect(() => {
    function handleKeyDown(ev: KeyboardEvent) {
      if (ev.code === "Escape") {
        ev.stopPropagation();
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [onClose]);

  const accentStyle = safeColor
    ? ({ "--node-accent": safeColor } as React.CSSProperties)
    : undefined;

  return (
    <div
      className={styles.backdrop}
      style={accentStyle}
      onPointerDown={(ev) => ev.stopPropagation()}
      onWheel={(ev) => ev.stopPropagation()}
      onClick={onClose}
    >
      <div
        key={node.id}
        role="dialog"
        aria-modal="true"
        aria-labelledby="mindmap-node-modal-title"
        className={`${styles.modalCard} ${
          safeColor ? styles.modalColorAccent : styles.modalDefaultAccent
        }`}
        onClick={(ev) => ev.stopPropagation()}
      >
        <header className={styles.modalHeader}>
          <div className={styles.headerMain}>
            <span className={styles.emojiMedallion} aria-hidden="true">
              {hasEmoji ? node.emoji : <GitBranch size={20} strokeWidth={2.2} />}
            </span>
            <div className={styles.headerText}>
              <h3 id="mindmap-node-modal-title" className={styles.modalTitle}>
                <MathText text={node.cleanLabel} />
              </h3>
              {(categoryLabel || node.parentLabel) && (
                <div className={styles.headerMeta}>
                  {categoryLabel && (
                    <span className={styles.categoryPill}>
                      <Sparkles size={11} strokeWidth={2.2} aria-hidden="true" />
                      {categoryLabel}
                    </span>
                  )}
                  {node.parentLabel && (
                    <span className={styles.parentCrumb}>
                      ↳ {stripLatexForPlainDisplay(node.parentLabel).slice(0, 38)}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            className={styles.closeBtn}
            aria-label="Fermer le détail du nœud"
            title="Fermer (Échap)"
            onClick={onClose}
          >
            <X size={16} strokeWidth={2.4} aria-hidden="true" />
          </button>
        </header>

        <div className={styles.modalBody}>
          {node.relation && (
            <div className={styles.relationRow}>
              <span className={styles.relationLabel}>Lien logique</span>
              <span className={styles.relationPill}>{node.relation}</span>
            </div>
          )}

          <div className={styles.summaryWell}>
            <p className={styles.summaryText}>
              {node.summary ? (
                <MathText text={node.summary} />
              ) : (
                <span className={styles.summaryFallback}>
                  Régénère la Mindmap pour obtenir une explication autonome détaillée et les liens
                  sémantiques sur chaque nœud.
                </span>
              )}
            </p>
          </div>
        </div>

        <footer className={styles.modalFooter}>
          {node.hasChildren ? (
            <button
              type="button"
              className={styles.branchBtn}
              onClick={() => onToggleBranch(node.id)}
            >
              {node.isExpanded ? (
                <>
                  <ChevronDown size={15} strokeWidth={2.3} aria-hidden="true" />
                  Replier cette branche
                </>
              ) : (
                <>
                  <ChevronRight size={15} strokeWidth={2.3} aria-hidden="true" />
                  Déplier ({node.childCount} sous-notions)
                </>
              )}
            </button>
          ) : (
            <span className={styles.leafBadge}>Notion finale</span>
          )}

          <button type="button" className={styles.dismissBtn} onClick={onClose}>
            Fermer
          </button>
        </footer>
      </div>
    </div>
  );
}
