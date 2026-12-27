"use client";

import { ExternalLink, MoreHorizontal } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import styles from "./finance-header-tools-menu.module.css";

type FinanceHeaderToolsMenuProps = {
  themeControl: ReactNode;
  offlineControl: ReactNode;
  quitControl: ReactNode;
  standaloneHref?: string | null;
  fullscreenControl?: ReactNode;
};

/**
 * Menu compact « ⋯ Outils » regroupant les contrôles secondaires de l'en-tête Finance
 * (thème, mode hors-ligne, onglet indépendant, plein écran, quitter) afin d'alléger la barre haute.
 */
export function FinanceHeaderToolsMenu({
  themeControl,
  offlineControl,
  quitControl,
  standaloneHref,
  fullscreenControl,
}: FinanceHeaderToolsMenuProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.code === "Escape") {
        ev.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className={styles.wrap} ref={wrapRef}>
      <button
        type="button"
        className={`${styles.trigger} ${open ? styles.isOpen : ""}`}
        onClick={() => setOpen(prev => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Outils et réglages Finance"
        title="Outils : Thème, Mode Hors-Ligne, Onglet indépendant, Plein écran, Quitter"
      >
        <MoreHorizontal size={15} />
        <span className={styles.triggerLabel}>Outils</span>
      </button>

      {open && (
        <div className={styles.menu} role="menu" aria-label="Outils et préférences Finance">
          <div className={styles.sectionLabel}>Apparence &amp; Fenêtre</div>
          <div className={styles.slotRow}>
            <span className={styles.slotLabel}>Thème</span>
            {themeControl}
          </div>
          {standaloneHref && (
            <a
              href={standaloneHref}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.linkRow}
              role="menuitem"
              onClick={() => setOpen(false)}
            >
              <span className={styles.linkRowLeft}>
                <ExternalLink size={14} />
                <span>Ouvrir dans un onglet</span>
              </span>
            </a>
          )}
          {fullscreenControl && (
            <div className={styles.slotRow}>
              <span className={styles.slotLabel}>Plein écran</span>
              {fullscreenControl}
            </div>
          )}

          <div className={styles.divider} role="separator" />
          <div className={styles.sectionLabel}>Connexion &amp; Session</div>
          <div className={styles.slotRow}>
            <span className={styles.slotLabel}>Mode réseau</span>
            {offlineControl}
          </div>
          <div className={styles.slotRow}>
            <span className={styles.slotLabel}>Application</span>
            {quitControl}
          </div>
        </div>
      )}
    </div>
  );
}
