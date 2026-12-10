"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronDown, Sparkles } from "lucide-react";
import { ThinkingIndicator } from "@/components/ui/thinking-indicator";
import { spring } from "@/lib/springs";
import styles from "./spatial-thinking-card.module.css";

export function SpatialThinkingLive() {
  return (
    <div className={styles.liveWrap} aria-label="Réponse en cours">
      <ThinkingIndicator size="compact" className={styles.liveIndicator} />
    </div>
  );
}

export interface SpatialThoughtPanelProps {
  thought: string;
  isStreaming?: boolean;
}

export function SpatialThoughtPanel({ thought, isStreaming = false }: SpatialThoughtPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const isOpen = expanded || isStreaming;

  return (
    <div className={styles.thoughtCard} data-streaming={isStreaming ? "true" : "false"}>
      <button
        type="button"
        className={styles.thoughtHeader}
        aria-expanded={isOpen}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <span className={styles.thoughtTitleGroup}>
          {isStreaming ? (
            <ThinkingIndicator size="compact" className={styles.inlineIndicator} />
          ) : (
            <>
              <Sparkles size={13} className={styles.thoughtIcon} aria-hidden="true" />
              <span className={styles.thoughtLabel}>Raisonnement IA</span>
            </>
          )}
        </span>
        <ChevronDown
          size={14}
          className={isOpen ? `${styles.chevron} ${styles.chevronOpen}` : styles.chevron}
          aria-hidden="true"
        />
      </button>

      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            key="thought-body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={spring.moderate}
            className={styles.thoughtBodyMotion}
          >
            <div className={styles.thoughtBody}>{thought}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
