"use client";

import React from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import styles from "./StudioNoticeToast.module.css";

export interface StudioNoticeToastProps {
  notice: string | null;
  error: string | null;
  onAcknowledgeNotice: () => void;
  onAcknowledgeError: () => void;
}

export function StudioNoticeToast({
  notice,
  error,
  onAcknowledgeNotice,
  onAcknowledgeError,
}: StudioNoticeToastProps) {
  if (!notice && !error) {
    return null;
  }

  return (
    <div className={styles.toastRegion} aria-label="Notifications du Studio Cours">
      {error && (
        <div
          className={`${styles.toastCard} ${styles.toastCardError}`}
          role="alert"
          aria-live="assertive"
          onClick={onAcknowledgeError}
        >
          <span className={`${styles.iconWrap} ${styles.iconError}`} aria-hidden="true">
            <AlertTriangle size={17} strokeWidth={2} />
          </span>
          <div className={styles.body}>
            <span className={styles.heading}>Action requise</span>
            <p className={styles.message}>{error}</p>
          </div>
          <div className={styles.actions}>
            <button
              type="button"
              className={`${styles.okBtn} ${styles.okBtnError}`}
              onClick={(ev) => {
                ev.stopPropagation();
                onAcknowledgeError();
              }}
            >
              OK
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div
          className={`${styles.toastCard} ${styles.toastCardNotice}`}
          role="status"
          aria-live="polite"
          onClick={onAcknowledgeNotice}
        >
          <span className={`${styles.iconWrap} ${styles.iconNotice}`} aria-hidden="true">
            <CheckCircle2 size={17} strokeWidth={2} />
          </span>
          <div className={styles.body}>
            <span className={styles.heading}>Notification</span>
            <p className={styles.message}>{notice}</p>
          </div>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.okBtn}
              onClick={(ev) => {
                ev.stopPropagation();
                onAcknowledgeNotice();
              }}
            >
              OK
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
