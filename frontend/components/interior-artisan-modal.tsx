"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, CheckCircle2, ClipboardCheck, HardHat, MessageSquarePlus, ShieldAlert, Wrench, X } from "lucide-react";
import type { InteriorArtisanAudit } from "@/lib/interior-api";
import styles from "./interior-studio-modal.module.css";

interface InteriorArtisanModalProps {
  open: boolean;
  roomName: string;
  targetTitle: string;
  audit: InteriorArtisanAudit | null;
  onClose: () => void;
  onSendToArchitect?: (summaryPrompt: string) => void;
}

const SEVERITY_LABELS: Readonly<Record<"low" | "medium" | "high", string>> = {
  low: "Point mineur",
  medium: "Vigilance",
  high: "Point critique",
};

export function InteriorArtisanModal({
  open,
  roomName,
  targetTitle,
  audit,
  onClose,
  onSendToArchitect,
}: InteriorArtisanModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, open]);

  if (!open || !audit || typeof document === "undefined") return null;

  const verdictToneClass =
    audit.verdict === "easy"
      ? styles.verdictEasy
      : audit.verdict === "feasible_with_care"
        ? styles.verdictCare
        : audit.verdict === "complex"
          ? styles.verdictComplex
          : styles.verdictRisky;

  const buildArchitectHandoffPrompt = () => {
    const keyPoints = audit.issues
      .slice(0, 4)
      .map((i) => `- ${i.trade} (${i.title}) : ${i.solution}`)
      .join("\n");
    return `Prends en compte l'avis technique de l'Artisan sur « ${targetTitle} » et propose une variante plus simple / réaliste techniquement en appliquant ces solutions :\n${keyPoints}`;
  };

  return createPortal(
    <div
      className={styles.floorplanBackdrop}
      role="dialog"
      aria-modal="true"
      aria-label="Avis technique Artisan"
    >
      <div className={styles.artisanModal}>
        <div className={styles.floorplanHeader}>
          <div className={styles.topBarLeft}>
            <HardHat size={18} />
            <strong>Avis Artisan &amp; Faisabilité — {roomName}</strong>
            <span className={styles.stageSubtle}>({targetTitle})</span>
          </div>
          <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Fermer l'avis Artisan">
            <X size={16} />
          </button>
        </div>

        <div className={styles.artisanBody}>
          <div className={`${styles.artisanVerdictBar} ${verdictToneClass}`}>
            <div className={styles.artisanVerdictMain}>
              {audit.verdict === "easy" ? (
                <CheckCircle2 size={20} />
              ) : audit.verdict === "risky" ? (
                <ShieldAlert size={20} />
              ) : (
                <AlertTriangle size={20} />
              )}
              <div>
                <div className={styles.artisanVerdictTitle}>{audit.verdict_label}</div>
                <div className={styles.artisanVerdictMeta}>
                  Niveau : {audit.work_level} {audit.budget_hint ? ` · ${audit.budget_hint}` : ""}
                </div>
              </div>
            </div>
            <div className={styles.artisanScoreBadge}>
              <span>{audit.feasibility_score}</span>
              <small>/10</small>
            </div>
          </div>

          {audit.summary && <p className={styles.artisanSummary}>{audit.summary}</p>}

          <div className={styles.artisanSectionTitle}>
            <Wrench size={14} /> Difficultés techniques &amp; solutions ({audit.issues.length})
          </div>
          <div className={styles.artisanIssuesGrid}>
            {audit.issues.map((issue, idx) => (
              <div key={`${issue.trade}-${idx}`} className={styles.artisanIssueCard}>
                <div className={styles.artisanIssueHeader}>
                  <span className={styles.artisanTradePill}>{issue.trade}</span>
                  <span
                    className={`${styles.artisanSevPill} ${
                      issue.severity === "high"
                        ? styles.sevHigh
                        : issue.severity === "medium"
                          ? styles.sevMed
                          : styles.sevLow
                    }`}
                  >
                    {SEVERITY_LABELS[issue.severity]}
                  </span>
                </div>
                <strong className={styles.artisanIssueTitle}>{issue.title}</strong>
                {issue.problem && (
                  <p className={styles.artisanIssueText}>
                    <strong>Difficulté :</strong> {issue.problem}
                  </p>
                )}
                {issue.solution && (
                  <p className={styles.artisanSolutionText}>
                    <strong>Solution :</strong> {issue.solution}
                  </p>
                )}
              </div>
            ))}
          </div>

          {audit.work_order.length > 0 && (
            <div className={styles.artisanOrderBox}>
              <div className={styles.artisanSectionTitle}>
                <ClipboardCheck size={14} /> Ordre logique du chantier
              </div>
              <ol className={styles.artisanOrderList}>
                {audit.work_order.map((step, i) => (
                  <li key={i}>{step.replace(/^\d+\.\s*/, "")}</li>
                ))}
              </ol>
            </div>
          )}
        </div>

        <div className={styles.floorplanFooter}>
          <span className={styles.stageSubtle}>
            Avis indicatif généré par IA — faites confirmer tout mur porteur ou réseau sensible par un pro sur place.
          </span>
          <div className={styles.topBarRight}>
            {onSendToArchitect && (
              <button
                type="button"
                className={styles.miniActionBtn}
                onClick={() => {
                  onSendToArchitect(buildArchitectHandoffPrompt());
                  onClose();
                }}
              >
                <MessageSquarePlus size={13} /> Adapter avec l&apos;Architecte
              </button>
            )}
            <button type="button" className={styles.renderSubmitBtn} onClick={onClose}>
              Fermer
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
