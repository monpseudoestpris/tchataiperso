"use client";

import { BookOpen, ExternalLink, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MiniaturePaintTabId } from "./miniature-paint-modal";
import {
  MINIATURE_PAINT_GUIDES,
  MINIATURE_PAINT_GUIDE_ORDER,
} from "@/lib/miniature-paint-guides";
import styles from "./miniature-paint-modal.module.css";

export interface MiniaturePaintHelpModalProps {
  initialTab: MiniaturePaintTabId;
  onClose: () => void;
}

function detectDocumentTheme(): "light" | "dark" {
  if (typeof document === "undefined") return "light";
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "dark" || document.documentElement.classList.contains("dark")) {
    return "dark";
  }
  return "light";
}

export function MiniaturePaintHelpModal({
  initialTab,
  onClose,
}: MiniaturePaintHelpModalProps) {
  const [selectedTab, setSelectedTab] = useState<MiniaturePaintTabId>(initialTab);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const guide = MINIATURE_PAINT_GUIDES[selectedTab];

  const syncIframeTheme = useCallback(() => {
    try {
      const doc = iframeRef.current?.contentDocument;
      if (doc?.documentElement) {
        doc.documentElement.setAttribute("data-theme", detectDocumentTheme());
      }
    } catch {
      // Cross-origin guard (même origine ici, repli silencieux)
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  return (
    <div
      className={styles.helpBackdrop}
      role="dialog"
      aria-modal="true"
      aria-label={guide.title}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={styles.helpModal} onClick={(e) => e.stopPropagation()}>
        <header className={styles.helpHeader}>
          <div className={styles.helpTitleGroup}>
            <BookOpen size={17} style={{ color: "var(--accent-primary)", flexShrink: 0 }} />
            <strong className={styles.helpTitle}>{guide.title}</strong>
          </div>

          <div className={styles.helpActions}>
            <a
              href={guide.src}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.actionBtn}
              title="Ouvrir ce guide HTML dans un nouvel onglet"
            >
              <span>Ouvrir en HTML</span>
              <ExternalLink size={13} />
            </a>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={onClose}
              aria-label="Fermer l'aide"
              title="Fermer (Échap)"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        <nav
          className={styles.helpTabStrip}
          role="tablist"
          aria-label="Guides d'aide des 7 sous-onglets de peinture"
        >
          {MINIATURE_PAINT_GUIDE_ORDER.map((tid) => {
            const item = MINIATURE_PAINT_GUIDES[tid];
            return (
              <button
                key={tid}
                type="button"
                role="tab"
                aria-selected={selectedTab === tid}
                className={styles.pillBtn}
                data-active={selectedTab === tid}
                onClick={() => setSelectedTab(tid)}
                title={item.shortDesc}
              >
                {item.shortLabel}
              </button>
            );
          })}
        </nav>

        <iframe
          ref={iframeRef}
          key={guide.src}
          src={guide.src}
          title={guide.title}
          className={styles.helpIframe}
          onLoad={syncIframeTheme}
        />
      </div>
    </div>
  );
}
