"use client";

import React, { useEffect, useRef } from "react";
import styles from "./StudioShell.module.css";

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([hidden]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface AccessibleDialogProps {
  labelledBy: string;
  role?: "dialog" | "alertdialog";
  onClose: () => void;
  closeOnBackdrop?: boolean;
  children: React.ReactNode;
}

export function AccessibleDialog({
  labelledBy,
  role = "dialog",
  onClose,
  closeOnBackdrop = true,
  children,
}: AccessibleDialogProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previouslyFocused =
      typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;

    const root = containerRef.current;
    if (root && !root.contains(document.activeElement)) {
      const firstFocusable = root.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      firstFocusable?.focus();
    }

    function handleKeyDown(ev: KeyboardEvent) {
      if (ev.code === "Escape") {
        ev.preventDefault();
        onCloseRef.current();
        return;
      }
      if (ev.code !== "Tab" || !containerRef.current) {
        return;
      }
      const focusables = Array.from(
        containerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      );
      if (focusables.length === 0) {
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!first || !last) {
        return;
      }
      if (ev.shiftKey && document.activeElement === first) {
        ev.preventDefault();
        last.focus();
      } else if (!ev.shiftKey && document.activeElement === last) {
        ev.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      previouslyFocused?.focus();
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={styles.dialogBackdrop}
      role={role}
      aria-modal="true"
      aria-labelledby={labelledBy}
      onClick={(ev) => {
        if (closeOnBackdrop && ev.target === ev.currentTarget) {
          onClose();
        }
      }}
    >
      {children}
    </div>
  );
}
