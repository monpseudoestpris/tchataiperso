"use client";

import { ChevronDown, ClipboardPaste, Clock, FileAudio, Mic, Paperclip, PenTool, Plus, Video } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import styles from "./brain-studio.module.css";

export interface BrainInsertMenuProps {
  attaching: boolean;
  onAttachDoc: () => void;
  onAttachAudioFile: () => void;
  onOpenLiveAudio: () => void;
  onAttachUrl: () => void;
  onPasteText: () => void;
  onOpenHandwriting: () => void;
  onInsertTimestamp?: () => void;
}

export function BrainInsertMenu({
  attaching,
  onAttachDoc,
  onAttachAudioFile,
  onOpenLiveAudio,
  onAttachUrl,
  onPasteText,
  onOpenHandwriting,
  onInsertTimestamp,
}: BrainInsertMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const trigger = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <div ref={rootRef} className={styles.insertMenuWrap}>
      <button
        type="button"
        className={`${styles.ghostIconBtn} ${open ? styles.ghostIconBtnActive : ""}`}
        style={{ padding: "2px 7px", minHeight: 24 }}
        onClick={() => setOpen((v) => !v)}
        disabled={attaching}
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <Plus size={12} aria-hidden="true" />
        <span>{attaching ? "Import…" : "Insérer"}</span>
        <ChevronDown size={11} aria-hidden="true" />
      </button>

      {open && (
        <div className={styles.insertMenuPopover} role="menu" aria-label="Insérer dans la note">
          <button
            type="button"
            role="menuitem"
            className={styles.insertMenuItem}
            onClick={() => trigger(onOpenLiveAudio)}
          >
            <Mic size={14} aria-hidden="true" />
            <div className={styles.insertMenuText}>
              <span>Audio temps réel (micro)</span>
              <small>Dicter en direct + joindre la piste audio ici</small>
            </div>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.insertMenuItem}
            onClick={() => trigger(onAttachAudioFile)}
          >
            <FileAudio size={14} aria-hidden="true" />
            <div className={styles.insertMenuText}>
              <span>Fichier audio enregistré</span>
              <small>MP3, WAV, M4A, OGG, WebM → transcrit + lecteur</small>
            </div>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.insertMenuItem}
            onClick={() => trigger(onAttachDoc)}
          >
            <Paperclip size={14} aria-hidden="true" />
            <div className={styles.insertMenuText}>
              <span>Document ou image</span>
              <small>PDF, DOCX, HTML, image avec OCR</small>
            </div>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.insertMenuItem}
            onClick={() => trigger(onAttachUrl)}
          >
            <Video size={14} aria-hidden="true" />
            <div className={styles.insertMenuText}>
              <span>Lien web ou vidéo YouTube</span>
              <small>Synthèse détaillée + transcript intégral</small>
            </div>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.insertMenuItem}
            onClick={() => trigger(onPasteText)}
          >
            <ClipboardPaste size={14} aria-hidden="true" />
            <div className={styles.insertMenuText}>
              <span>Coller du texte</span>
              <small>Depuis le presse-papiers</small>
            </div>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.insertMenuItem}
            onClick={() => trigger(onOpenHandwriting)}
          >
            <PenTool size={14} aria-hidden="true" />
            <div className={styles.insertMenuText}>
              <span>Note manuscrite / Croquis</span>
              <small>Stylet, souris ou tactile + OCR</small>
            </div>
          </button>

          {onInsertTimestamp && (
            <button
              type="button"
              role="menuitem"
              className={styles.insertMenuItem}
              onClick={() => trigger(onInsertTimestamp)}
            >
              <Clock size={14} aria-hidden="true" />
              <div className={styles.insertMenuText}>
                <span>Horodater la vidéo</span>
                <small>Insérer un repère cliquable [t:MM:SS]</small>
              </div>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
