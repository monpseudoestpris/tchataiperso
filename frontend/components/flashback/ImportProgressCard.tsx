"use client";

import React from "react";
import { AlertTriangle, Check, Loader2, RotateCcw } from "lucide-react";
import type { SourceStatusDto } from "@/lib/flashback/backgroundJobsStore";
import {
  deriveImportProgressDisplay,
  IMPORT_STAGE_LABELS,
} from "@/lib/flashback/importProgress";
import cardStyles from "./ImportProgressCard.module.css";
import styles from "./StudioShell.module.css";

export interface ImportProgressCardProps {
  uploading?: boolean;
  liveStatus: SourceStatusDto | null;
  backgroundNote?: string;
  onRetry?: () => void;
}

export function ImportProgressCard({
  uploading = false,
  liveStatus,
  backgroundNote,
  onRetry,
}: ImportProgressCardProps) {
  const display = deriveImportProgressDisplay({ uploading, liveStatus });

  return (
    <section
      className={`${cardStyles.card} ${display.isFailed ? cardStyles.cardFailed : ""}`}
      aria-live="polite"
      aria-busy={!display.isFailed}
    >
      <div className={cardStyles.headerRow}>
        <span className={cardStyles.headlineGroup}>
          {display.isFailed ? (
            <AlertTriangle size={17} strokeWidth={1.9} aria-hidden="true" />
          ) : (
            <Loader2
              size={17}
              strokeWidth={2.2}
              className={cardStyles.spinner}
              aria-hidden="true"
            />
          )}
          <span>{display.headline}</span>
        </span>
        <span className={cardStyles.percentBadge}>
          {display.isIndeterminate ? "Envoi..." : `${display.percent} %`}
        </span>
      </div>

      {!display.isFailed && (
        <div
          className={cardStyles.progressTrack}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={display.isIndeterminate ? undefined : display.percent}
          aria-label="Progression de l'import"
        >
          {display.isIndeterminate ? (
            <div className={cardStyles.progressIndeterminate} />
          ) : (
            <div
              className={cardStyles.progressFill}
              style={{ width: `${Math.max(6, display.percent)}%` }}
            />
          )}
        </div>
      )}

      <p className={cardStyles.stepMessage}>{display.stepMessage}</p>

      {!display.isFailed && (
        <div className={cardStyles.stagesRow} aria-label="Étapes de l'import">
          {IMPORT_STAGE_LABELS.map((label, idx) => {
            const isDone = idx < display.stageIndex;
            const isActive = idx === display.stageIndex;
            return (
              <span
                key={label}
                className={`${cardStyles.stageChip} ${
                  isActive
                    ? cardStyles.stageChipActive
                    : isDone
                      ? cardStyles.stageChipDone
                      : ""
                }`}
              >
                {isDone && <Check size={12} strokeWidth={2.5} aria-hidden="true" />}
                {label}
              </span>
            );
          })}
        </div>
      )}

      {display.isFailed ? (
        liveStatus?.job?.job_id &&
        onRetry && (
          <div className={styles.topbarActions}>
            <button type="button" className={styles.btnPrimary} onClick={onRetry}>
              <RotateCcw size={14} strokeWidth={1.75} aria-hidden="true" />
              Relancer l&apos;import
            </button>
          </div>
        )
      ) : (
        <>
          {backgroundNote && <p className={cardStyles.note}>{backgroundNote}</p>}
          {liveStatus?.import_teaser && (
            <>
              <p style={{ margin: 0, fontSize: "0.85rem" }}>
                {liveStatus.import_teaser.fun_hook}
              </p>
              <ul className={cardStyles.warmupList}>
                {liveStatus.import_teaser.warmup_questions.map((q) => (
                  <li key={q}>{q}</li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}
