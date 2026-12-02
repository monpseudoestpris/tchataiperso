"use client";

/**
 * Modale Audio dédiée à la note active (ouverte depuis `+ Insérer → Audio temps réel (micro)`).
 * Permet de dicter en temps réel, réécouter, affiner via Voxtral, ou importer un fichier audio
 * enregistré pour l'insérer et le joindre directement à la note en cours.
 */

import { Check, Mic, X } from "lucide-react";
import { useEffect, useState } from "react";
import { attachBrainFileToNote } from "@/lib/brain-api";
import { BrainAudioRecorder } from "./brain-audio-recorder";
import styles from "./brain-studio.module.css";

export interface BrainNoteAudioModalProps {
  open: boolean;
  noteId: string | null;
  noteTitle: string;
  onClose: () => void;
  onInserted: (payload: { transcript: string; audioAttached: boolean; noteRefreshed?: boolean }) => Promise<void>;
}

export function BrainNoteAudioModal({
  open,
  noteId,
  noteTitle,
  onClose,
  onInserted,
}: BrainNoteAudioModalProps) {
  const [transcript, setTranscript] = useState("");
  const [recordedFile, setRecordedFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || !noteId) return null;

  const resetAndClose = () => {
    setTranscript("");
    setRecordedFile(null);
    setError(null);
    onClose();
  };

  const handleUploadAudioToThisNote = async (file: File) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await attachBrainFileToNote(noteId, file, true);
      await onInserted({ transcript: "", audioAttached: true, noteRefreshed: true });
      resetAndClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'ajouter ce fichier audio à la note.");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = async () => {
    const clean = transcript.trim();
    if ((!clean && !recordedFile) || busy) return;
    setBusy(true);
    setError(null);
    try {
      let attached = false;
      if (recordedFile) {
        await attachBrainFileToNote(noteId, recordedFile, false);
        attached = true;
      }
      await onInserted({ transcript: clean, audioAttached: attached, noteRefreshed: attached });
      resetAndClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'insérer l'audio dans la note.");
    } finally {
      setBusy(false);
    }
  };

  const hasDraft = Boolean(transcript.trim() || recordedFile);

  return (
    <div
      className={styles.modalBackdrop}
      onClick={() => {
        if (!hasDraft && !busy) resetAndClose();
      }}
    >
      <div
        className={styles.modalCard}
        role="dialog"
        aria-modal="true"
        aria-label="Insérer un audio dans cette note"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.modalHeader}>
          <span className={styles.modalTitle}>
            <Mic size={15} className={styles.inboxIcon} aria-hidden="true" />
            <span>Audio temps réel &amp; enregistré</span>
          </span>
          <button type="button" className={styles.ghostIconBtn} onClick={resetAndClose} aria-label="Fermer">
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <p className={styles.modalSub}>
          S&apos;ajoute directement dans <strong>{noteTitle || "cette note"}</strong> : la transcription est insérée dans le texte et le fichier audio est joint dans l&apos;onglet <strong>Document</strong> (réécoutable).
        </p>

        <BrainAudioRecorder
          disabled={busy}
          onLiveTranscriptAppend={(chunk) =>
            setTranscript((prev) => (prev ? `${prev.trimEnd()} ${chunk}` : chunk))
          }
          onReplaceOrAppendTranscript={(txt, mode) =>
            setTranscript((prev) => (mode === "replace" || !prev.trim() ? txt : `${prev.trimEnd()}\n${txt}`))
          }
          onRecordedFileChange={setRecordedFile}
          onUploadRecordedAudioFile={handleUploadAudioToThisNote}
          onError={setError}
        />

        <textarea
          className={styles.captureTextarea}
          rows={5}
          placeholder="La transcription en direct apparaît ici (vous pouvez aussi la corriger avant insertion)…"
          value={transcript}
          onChange={(e) => setTranscript(e.target.value)}
        />

        {error && <div className={styles.modalError}>{error}</div>}

        <div className={styles.modalFooter}>
          <button type="button" className={styles.iconBtn} onClick={resetAndClose} disabled={busy}>
            Annuler
          </button>
          <button
            type="button"
            className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
            onClick={() => void handleConfirm()}
            disabled={busy || (!transcript.trim() && !recordedFile)}
          >
            <Check size={14} aria-hidden="true" />
            <span>{busy ? "Insertion…" : "Insérer dans cette note"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
