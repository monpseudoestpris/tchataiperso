"use client";

import { ChevronDown, ChevronRight, HelpCircle } from "lucide-react";
import { useState } from "react";

import { FinanceIndicatorHelpButton } from "@/components/finance-info-tip";
import styles from "./finance-help-banner.module.css";

export type HelpBannerPoint = {
  label: string;
  text: string;
  termKey?: string;
};

type FinanceHelpBannerProps = {
  storageId: string;
  title: string;
  summary: string;
  points: readonly HelpBannerPoint[];
  warning?: string;
  defaultOpen?: boolean;
};

/**
 * Bandeau pédagogique discret et repliable (« Comprendre cet écran »).
 * Mémorise l'état ouvert/fermé par écran afin de guider les débutants sans encombrer les experts.
 */
export function FinanceHelpBanner({
  storageId,
  title,
  summary,
  points,
  warning,
  defaultOpen = false,
}: FinanceHelpBannerProps) {
  const prefName = `clair_fin_help_banner_${storageId}`;
  const [open, setOpen] = useState<boolean>(() => {
    if (typeof window === "undefined") return defaultOpen;
    try {
      const saved = window.localStorage.getItem(prefName);
      if (saved === "1") return true;
      if (saved === "0") return false;
    } catch {
      // ignore storage errors
    }
    return defaultOpen;
  });

  function toggle() {
    setOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(prefName, next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  }

  return (
    <aside className={styles.banner} aria-label={title}>
      <button
        type="button"
        className={styles.toggleBtn}
        onClick={toggle}
        aria-expanded={open}
      >
        <HelpCircle size={14} />
        <strong className={styles.title}>{title}</strong>
        <span className={styles.summary}>{summary}</span>
        <span className={styles.chevron}>
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </span>
      </button>

      {open && (
        <div className={styles.body}>
          <div className={styles.pointsGrid}>
            {points.map((pt) => (
              <div key={pt.label} className={styles.pointCard}>
                <div className={styles.pointHead}>
                  <strong>{pt.label}</strong>
                  {pt.termKey && <FinanceIndicatorHelpButton termKey={pt.termKey} />}
                </div>
                <p className={styles.pointText}>{pt.text}</p>
              </div>
            ))}
          </div>
          {warning && <div className={styles.warningBox}>{warning}</div>}
        </div>
      )}
    </aside>
  );
}
