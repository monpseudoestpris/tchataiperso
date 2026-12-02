"use client";

import {
  ChevronDown,
  ClipboardPaste,
  Clock,
  FileText,
  Film,
  Globe,
  Headphones,
  Image as ImageIcon,
  Mic,
  PenTool,
  Plus,
  Tv,
  Video,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import styles from "./brain-studio.module.css";

export interface BrainResourceAddActions {
  onOpenSavedVideos?: () => void;
  onAddYoutubeVideo: () => void;
  onAddVideoFile: () => void;
  onOpenLiveAudio: () => void;
  onAddAudioFile: () => void;
  onAddDocument: () => void;
  onAddImage: () => void;
  onAddWebUrl: () => void;
  onOpenHandwriting: () => void;
  onPasteText?: () => void;
  onInsertTimestamp?: () => void;
}

export interface BrainInsertMenuProps {
  attaching: boolean;
  actions: BrainResourceAddActions;
  variant?: "toolbar" | "chip";
  label?: string;
  align?: "start" | "end";
}

interface PopoverCoords {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

function computePopoverCoords(triggerEl: HTMLElement | null, align: "start" | "end"): PopoverCoords {
  if (!triggerEl || typeof window === "undefined") {
    return { left: 12, top: 48, width: 292, maxHeight: 420 };
  }
  const rect = triggerEl.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(296, Math.max(220, vw - 16));
  const rawLeft = align === "end" ? rect.right - width : rect.left;
  const left = Math.max(8, Math.min(rawLeft, vw - width - 8));
  const spaceBelow = vh - rect.bottom - 12;
  const spaceAbove = rect.top - 12;

  if (spaceBelow < 260 && spaceAbove > spaceBelow) {
    return {
      left,
      width,
      bottom: Math.max(8, vh - rect.top + 6),
      maxHeight: Math.max(180, spaceAbove - 6),
    };
  }
  return {
    left,
    width,
    top: Math.max(8, rect.bottom + 6),
    maxHeight: Math.max(180, spaceBelow - 6),
  };
}

export function BrainInsertMenu({
  attaching,
  actions,
  variant = "toolbar",
  label,
  align = "start",
}: BrainInsertMenuProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords>({ left: 12, top: 48, width: 296, maxHeight: 440 });
  const rootRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const refreshPosition = useCallback(() => {
    setCoords(computePopoverCoords(btnRef.current, align));
  }, [align]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (rootRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Escape") {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    const onViewportChange = () => refreshPosition();

    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [open, refreshPosition]);

  const toggleOpen = () => {
    if (attaching) return;
    if (!open) {
      setCoords(computePopoverCoords(btnRef.current, align));
    }
    setOpen((v) => !v);
  };

  const trigger = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  const displayLabel = label ?? (variant === "chip" ? "Ajouter" : "Ajouter");

  const popoverNode =
    open && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={popoverRef}
            className={styles.insertMenuPopoverFixed}
            style={{
              left: coords.left,
              width: coords.width,
              top: coords.top,
              bottom: coords.bottom,
              maxHeight: coords.maxHeight,
            }}
            role="menu"
            aria-label="Choisir le type de ressource à ajouter à la note"
          >
            <div className={styles.insertMenuSectionTitle}>Vidéo &amp; Son</div>

            {actions.onOpenSavedVideos && (
              <button
                type="button"
                role="menuitem"
                className={styles.insertMenuItem}
                onClick={() => trigger(actions.onOpenSavedVideos!)}
              >
                <Tv size={15} aria-hidden="true" />
                <div className={styles.insertMenuText}>
                  <span>Depuis « Mes Vidéos »</span>
                  <small>Importer 1 ou plusieurs vidéos déjà enregistrées</small>
                </div>
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              className={styles.insertMenuItem}
              onClick={() => trigger(actions.onAddYoutubeVideo)}
            >
              <Video size={15} aria-hidden="true" />
              <div className={styles.insertMenuText}>
                <span>Vidéo YouTube</span>
                <small>Lien YouTube → lecteur + synthèse &amp; transcript</small>
              </div>
            </button>

            <button
              type="button"
              role="menuitem"
              className={styles.insertMenuItem}
              onClick={() => trigger(actions.onAddVideoFile)}
            >
              <Film size={15} aria-hidden="true" />
              <div className={styles.insertMenuText}>
                <span>Fichier vidéo</span>
                <small>MP4, WebM, MOV depuis votre appareil</small>
              </div>
            </button>

            <button
              type="button"
              role="menuitem"
              className={styles.insertMenuItem}
              onClick={() => trigger(actions.onOpenLiveAudio)}
            >
              <Mic size={15} aria-hidden="true" />
              <div className={styles.insertMenuText}>
                <span>Son — Micro en direct</span>
                <small>Dicter en temps réel + joindre la piste audio</small>
              </div>
            </button>

            <button
              type="button"
              role="menuitem"
              className={styles.insertMenuItem}
              onClick={() => trigger(actions.onAddAudioFile)}
            >
              <Headphones size={15} aria-hidden="true" />
              <div className={styles.insertMenuText}>
                <span>Son — Fichier audio</span>
                <small>MP3, WAV, M4A, OGG, FLAC → lecteur + transcript</small>
              </div>
            </button>

            <div className={styles.insertMenuDivider} role="separator" />
            <div className={styles.insertMenuSectionTitle}>Documents, Images &amp; Web</div>

            <button
              type="button"
              role="menuitem"
              className={styles.insertMenuItem}
              onClick={() => trigger(actions.onAddDocument)}
            >
              <FileText size={15} aria-hidden="true" />
              <div className={styles.insertMenuText}>
                <span>Document (PDF, Word, Texte)</span>
                <small>PDF, DOCX, HTML, Markdown, CSV avec OCR</small>
              </div>
            </button>

            <button
              type="button"
              role="menuitem"
              className={styles.insertMenuItem}
              onClick={() => trigger(actions.onAddImage)}
            >
              <ImageIcon size={15} aria-hidden="true" />
              <div className={styles.insertMenuText}>
                <span>Image ou Photo</span>
                <small>PNG, JPG, WebP, GIF avec OCR / Vision</small>
              </div>
            </button>

            <button
              type="button"
              role="menuitem"
              className={styles.insertMenuItem}
              onClick={() => trigger(actions.onAddWebUrl)}
            >
              <Globe size={15} aria-hidden="true" />
              <div className={styles.insertMenuText}>
                <span>Lien Web / Article</span>
                <small>Page web archivée localement + résumé</small>
              </div>
            </button>

            <button
              type="button"
              role="menuitem"
              className={styles.insertMenuItem}
              onClick={() => trigger(actions.onOpenHandwriting)}
            >
              <PenTool size={15} aria-hidden="true" />
              <div className={styles.insertMenuText}>
                <span>Croquis / Note manuscrite</span>
                <small>Stylet, tactile ou souris + OCR</small>
              </div>
            </button>

            {(actions.onPasteText || actions.onInsertTimestamp) && (
              <>
                <div className={styles.insertMenuDivider} role="separator" />
                {actions.onPasteText && (
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.insertMenuItem}
                    onClick={() => trigger(actions.onPasteText!)}
                  >
                    <ClipboardPaste size={15} aria-hidden="true" />
                    <div className={styles.insertMenuText}>
                      <span>Coller du texte</span>
                      <small>Insérer depuis le presse-papiers</small>
                    </div>
                  </button>
                )}
                {actions.onInsertTimestamp && (
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.insertMenuItem}
                    onClick={() => trigger(actions.onInsertTimestamp!)}
                  >
                    <Clock size={15} aria-hidden="true" />
                    <div className={styles.insertMenuText}>
                      <span>Horodater la vidéo</span>
                      <small>Insérer un repère cliquable [t:MM:SS]</small>
                    </div>
                  </button>
                )}
              </>
            )}
          </div>,
          document.body,
        )
      : null;

  return (
    <div ref={rootRef} className={styles.insertMenuWrap}>
      {variant === "chip" ? (
        <button
          ref={btnRef}
          type="button"
          className={`${styles.docChipAdd} ${open ? styles.docChipActive : ""}`}
          onClick={toggleOpen}
          disabled={attaching}
          aria-expanded={open}
          aria-haspopup="menu"
          title="Ajouter une ressource : vidéo, son, document, image, lien web ou croquis"
        >
          <Plus size={12} aria-hidden="true" />
          <span>{attaching ? "Import…" : displayLabel}</span>
          <ChevronDown size={11} aria-hidden="true" />
        </button>
      ) : (
        <button
          ref={btnRef}
          type="button"
          className={`${styles.ghostIconBtn} ${open ? styles.ghostIconBtnActive : ""}`}
          style={{ padding: "2px 7px", minHeight: 24 }}
          onClick={toggleOpen}
          disabled={attaching}
          aria-expanded={open}
          aria-haspopup="menu"
          title="Ajouter une vidéo, un son, un document, une image, un lien web ou un croquis"
        >
          <Plus size={12} aria-hidden="true" />
          <span>{attaching ? "Import…" : displayLabel}</span>
          <ChevronDown size={11} aria-hidden="true" />
        </button>
      )}
      {popoverNode}
    </div>
  );
}
