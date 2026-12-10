"use client";

import { ExternalLink, Maximize2, Minimize2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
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
      data-studio-fullscreen-btn="true"
      onClick={onToggle}
      aria-label={label}
      aria-pressed={isFullscreen}
      title={label}
    >
      {isFullscreen ? <Minimize2 size={size} /> : <Maximize2 size={size} />}
    </button>
  );
}

export function isStandaloneStudioLocation(): boolean {
  if (typeof window === "undefined") return false;
  return window.location.pathname.startsWith("/studio/");
}

export function useModalEscape(
  isOpen: boolean,
  onClose: () => void,
  options?: { disabled?: boolean },
): void {
  const disabled = Boolean(options?.disabled);
  useEffect(() => {
    if (!isOpen || disabled) return;
    if (isStandaloneStudioLocation()) return;
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.code === "Escape") {
        if (ev.defaultPrevented) return;
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose, disabled]);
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
  const modalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (ev: KeyboardEvent) => {
      if (ev.code === "Escape") {
        onClose();
        return;
      }
      if (ev.code === "Tab" && modalRef.current) {
        const focusables = modalRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (ev.shiftKey && document.activeElement === first) {
          ev.preventDefault();
          last.focus();
        } else if (!ev.shiftKey && document.activeElement === last) {
          ev.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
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
        ref={modalRef}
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
