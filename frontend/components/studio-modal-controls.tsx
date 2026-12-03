"use client";

import { ExternalLink, Maximize2, Minimize2, X } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  buildStandaloneStudioHref,
  type StandaloneStudioSlug,
} from "@/lib/studio-standalone-registry";
import styles from "./studio-modal-controls.module.css";

export interface UseStudioFullscreenResult {
  isFullscreen: boolean;
  setIsFullscreen: (next: boolean) => void;
  toggleFullscreen: () => void;
  backdropFsAttr: "true" | undefined;
  modalFsAttr: "true" | undefined;
}

export function useStudioFullscreen(defaultFullscreen = false): UseStudioFullscreenResult {
  const [isFullscreen, setIsFullscreen] = useState(defaultFullscreen);
  const toggleFullscreen = useCallback(() => {
    setIsFullscreen((prev) => !prev);
  }, []);

  return {
    isFullscreen,
    setIsFullscreen,
    toggleFullscreen,
    backdropFsAttr: isFullscreen ? "true" : undefined,
    modalFsAttr: isFullscreen ? "true" : undefined,
  };
}

export interface StudioFullscreenButtonProps {
  isFullscreen: boolean;
  onToggle: () => void;
  className?: string;
  size?: number;
}

export function StudioFullscreenButton({
  isFullscreen,
  onToggle,
  className,
  size = 16,
}: StudioFullscreenButtonProps) {
  const label = isFullscreen ? "Réduire en fenêtre" : "Passer en plein écran";
  const resolvedClass = className
    ? className
    : `${styles.fsBtn} ${isFullscreen ? styles.fsBtnActive : ""}`;

  return (
    <button
      type="button"
      className={resolvedClass}
      onClick={onToggle}
      aria-label={label}
      aria-pressed={isFullscreen}
      title={label}
    >
      {isFullscreen ? <Minimize2 size={size} /> : <Maximize2 size={size} />}
    </button>
  );
}

export interface StudioOverlayModalProps {
  isOpen: boolean;
  title: string;
  standaloneSlug?: StandaloneStudioSlug;
  onClose: () => void;
  children: ReactNode;
}

export function StudioOverlayModal({
  isOpen,
  title,
  standaloneSlug,
  onClose,
  children,
}: StudioOverlayModalProps) {
  const { isFullscreen, toggleFullscreen, backdropFsAttr, modalFsAttr } = useStudioFullscreen(false);

  useEffect(() => {
    if (!isOpen) return;
    const handleEscape = (ev: KeyboardEvent) => {
      if (ev.code === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className={styles.overlayBackdrop}
      data-studio-backdrop-fullscreen={backdropFsAttr}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
    >
      <div
        className={styles.overlayModal}
        data-studio-modal-fullscreen={modalFsAttr}
        onClick={(ev) => ev.stopPropagation()}
      >
        <header className={styles.overlayHeader}>
          <h2 className={styles.overlayTitle}>{title}</h2>
          <div className={styles.overlayActions}>
            {standaloneSlug && (
              <a
                href={buildStandaloneStudioHref(standaloneSlug)}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.overlayNewTabLink}
                title={`Ouvrir ${title} dans un nouvel onglet`}
                aria-label={`Ouvrir ${title} dans un nouvel onglet`}
              >
                <span>Onglet</span>
                <ExternalLink size={12} />
              </a>
            )}
            <StudioFullscreenButton
              isFullscreen={isFullscreen}
              onToggle={toggleFullscreen}
              className={styles.overlayActionBtn}
              size={15}
            />
            <button
              type="button"
              className={styles.overlayActionBtn}
              onClick={onClose}
              aria-label={`Fermer ${title}`}
              title="Quitter (Échap)"
            >
              <X size={16} />
            </button>
          </div>
        </header>
        <div className={styles.overlayViewport}>{children}</div>
      </div>
    </div>
  );
}
