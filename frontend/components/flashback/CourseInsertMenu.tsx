"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  FileAudio,
  FileText,
  Globe,
  Image as ImageIcon,
  Plus,
  Video,
  Wand2,
} from "lucide-react";
import menuStyles from "./CourseInsertMenu.module.css";
import styles from "./StudioShell.module.css";

export interface CourseInsertActions {
  onAddYoutubeVideo: () => void;
  onAddAudioFile: () => void;
  onAddDocumentFile: () => void;
  onAddImageFile: () => void;
  onAddWebUrl: () => void;
  onAddAiSections?: () => void;
}

export interface CourseInsertMenuProps {
  actions: CourseInsertActions;
  busy?: boolean;
  label?: string;
  align?: "start" | "end";
  variant?: "primary" | "chip";
}

export function CourseInsertMenu({
  actions,
  busy = false,
  label = "Ajouter",
  align = "end",
  variant = "chip",
}: CourseInsertMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const onAddAiSections = actions.onAddAiSections;

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (target && rootRef.current && !rootRef.current.contains(target)) {
        setOpen(false);
      }
    };
    const onWindowKeyDown = (ev: KeyboardEvent) => {
      if (ev.code === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onWindowKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onWindowKeyDown);
    };
  }, [open]);

  function trigger(fn: () => void) {
    setOpen(false);
    fn();
  }

  return (
    <div ref={rootRef} className={menuStyles.menuRoot}>
      <button
        type="button"
        className={variant === "primary" ? styles.btnPrimary : styles.btnSecondary}
        style={
          variant === "chip"
            ? { padding: "0.3rem 0.68rem", fontSize: "0.78rem", minHeight: "32px" }
            : undefined
        }
        disabled={busy}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <Plus size={14} strokeWidth={2} aria-hidden="true" />
        <span>{busy ? "Envoi..." : label}</span>
        <ChevronDown size={13} strokeWidth={1.9} aria-hidden="true" />
      </button>

      {open && (
        <div
          className={`${menuStyles.popover} ${
            align === "start" ? menuStyles.alignStart : menuStyles.alignEnd
          }`}
          role="menu"
          aria-label="Ajouter un document ou média à ce cours"
        >
          <div className={menuStyles.sectionTitle}>Vidéo &amp; Audio</div>
          <button
            type="button"
            role="menuitem"
            className={menuStyles.menuItem}
            onClick={() => trigger(actions.onAddYoutubeVideo)}
          >
            <Video size={15} className={menuStyles.itemIcon} aria-hidden="true" />
            <div className={menuStyles.itemText}>
              <span>Vidéo YouTube</span>
              <small>Récupère le transcript horodaté + lecteur vidéo</small>
            </div>
          </button>

          <button
            type="button"
            role="menuitem"
            className={menuStyles.menuItem}
            onClick={() => trigger(actions.onAddAudioFile)}
          >
            <FileAudio size={15} className={menuStyles.itemIcon} aria-hidden="true" />
            <div className={menuStyles.itemText}>
              <span>Son (.wav, .mp3, .m4a, .ogg)</span>
              <small>Transcription IA + lecteur audio dans le cours</small>
            </div>
          </button>

          <div className={menuStyles.sectionTitle}>Documents &amp; Web</div>
          <button
            type="button"
            role="menuitem"
            className={menuStyles.menuItem}
            onClick={() => trigger(actions.onAddDocumentFile)}
          >
            <FileText size={15} className={menuStyles.itemIcon} aria-hidden="true" />
            <div className={menuStyles.itemText}>
              <span>Document (.pdf, .doc, .docx, .pptx)</span>
              <small>1 ou plusieurs fichiers fusionnés dans ce cours</small>
            </div>
          </button>

          <button
            type="button"
            role="menuitem"
            className={menuStyles.menuItem}
            onClick={() => trigger(actions.onAddImageFile)}
          >
            <ImageIcon size={15} className={menuStyles.itemIcon} aria-hidden="true" />
            <div className={menuStyles.itemText}>
              <span>Image / Scan de cours</span>
              <small>Photo de cahier, tableau ou fiche papier</small>
            </div>
          </button>

          <button
            type="button"
            role="menuitem"
            className={menuStyles.menuItem}
            onClick={() => trigger(actions.onAddWebUrl)}
          >
            <Globe size={15} className={menuStyles.itemIcon} aria-hidden="true" />
            <div className={menuStyles.itemText}>
              <span>Article / Page Web</span>
              <small>Extraction sans perte dans ce même cours</small>
            </div>
          </button>

          {onAddAiSections && (
            <>
              <div className={menuStyles.sectionTitle}>Rédaction IA</div>
              <button
                type="button"
                role="menuitem"
                className={menuStyles.menuItem}
                onClick={() => trigger(onAddAiSections)}
              >
                <Wand2 size={15} className={menuStyles.itemIcon} aria-hidden="true" />
                <div className={menuStyles.itemText}>
                  <span>Générer de nouvelles parties</span>
                  <small>Plan validé puis rédaction partie par partie</small>
                </div>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
