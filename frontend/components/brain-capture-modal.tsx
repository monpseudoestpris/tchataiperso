"use client";

import { Check, Folder, Sparkles, Tv, Upload, X, Zap } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  analyzeExpressCapture,
  attachBrainFileToNote,
  confirmExpressCapture,
  enqueueBrainAsyncCapture,
  extractBrainKnowledge,
  importBrainFile,
  importBrainZip,
  type BrainTriageProposal,
} from "@/lib/brain-api";
import { getBrainThemeColor } from "@/lib/brain-theme-colors";
import { BrainAudioRecorder } from "./brain-audio-recorder";
import styles from "./brain-studio.module.css";

export interface BrainCaptureModalProps {
  open: boolean;
  onClose: () => void;
  onCaptured: (noteId: string | null, summary: string, isAsync?: boolean) => Promise<void>;
  onOpenSavedVideos?: () => void;
}

export function BrainCaptureModal({ open, onClose, onCaptured, onOpenSavedVideos }: BrainCaptureModalProps) {
  const [text, setText] = useState("");
  const [previewBeforeSave, setPreviewBeforeSave] = useState(false);
  const [usePara, setUsePara] = useState(false);
  const [extractKnowledgeOnSave, setExtractKnowledgeOnSave] = useState(false);
  const [hasVoiceMemo, setHasVoiceMemo] = useState(false);
  const [recordedAudioFile, setRecordedAudioFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<BrainTriageProposal | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editFolder, setEditFolder] = useState("");

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const resetAndClose = () => {
    setText("");
    setHasVoiceMemo(false);
    setRecordedAudioFile(null);
    setProposal(null);
    setError(null);
    onClose();
  };

  const attachAudioAndMaybeExtract = async (noteId: string | null) => {
    if (!noteId) return;
    if (recordedAudioFile) {
      await attachBrainFileToNote(noteId, recordedAudioFile, false).catch(() => {});
    }
    if (extractKnowledgeOnSave) {
      await extractBrainKnowledge({ note_id: noteId }).catch(() => {});
    }
  };

  const handleCapture = async () => {
    const clean = text.trim();
    if (!clean || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (!previewBeforeSave) {
        const queued = await enqueueBrainAsyncCapture({
          text: clean,
          is_voice_memo: hasVoiceMemo || Boolean(recordedAudioFile),
          use_para: usePara,
        });
        await attachAudioAndMaybeExtract(queued.note_id);
        await onCaptured(
          queued.note_id,
          hasVoiceMemo || recordedAudioFile
            ? "Audio & mémo vocal capturés — résumé, piste audio et structuration en cours…"
            : "Capturé en < 1 s dans le Flux — structuration en arrière-plan…",
          true,
        );
        resetAndClose();
        return;
      }

      const res = await analyzeExpressCapture({ text: clean, auto_file: false });
      setProposal(res.proposal);
      setEditTitle(res.proposal.title);
      setEditFolder(res.proposal.folder);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur lors de la capture.");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = async () => {
    if (!proposal || busy) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await confirmExpressCapture({
        title: editTitle.trim() || proposal.title,
        folder: editFolder.trim() || proposal.folder || "Inbox",
        body: proposal.cleaned_body,
        tags: proposal.tags,
        date: proposal.date,
        category: proposal.category,
        properties: proposal.properties,
      });
      await attachAudioAndMaybeExtract(saved.note_id);
      await onCaptured(saved.note_id, `Rangé dans « ${saved.folder} »`, false);
      resetAndClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'enregistrer.");
    } finally {
      setBusy(false);
    }
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      let lastId: string | null = null;
      let count = 0;
      for (const file of Array.from(files)) {
        if (file.name.toLowerCase().endsWith(".zip")) {
          const z = await importBrainZip(file, "Import");
          count += z.imported_notes;
        } else {
          const res = await importBrainFile(file, "Inbox");
          lastId = res.note_id;
          count += 1;
          if (extractKnowledgeOnSave && res.note_id) {
            await extractBrainKnowledge({ note_id: res.note_id }).catch(() => {});
          }
        }
      }
      await onCaptured(lastId, `${count} fichier(s) importé(s) (OCR / Audio / Vision)`, false);
      resetAndClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de l'import.");
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleUploadAudioFile = async (file: File) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await importBrainFile(file, "Inbox");
      if (extractKnowledgeOnSave && res.note_id) {
        await extractBrainKnowledge({ note_id: res.note_id }).catch(() => {});
      }
      await onCaptured(res.note_id, `Audio « ${file.name} » importé et transcrit`, false);
      resetAndClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de l'import audio.");
    } finally {
      setBusy(false);
    }
  };

  const hasDraft = Boolean(text.trim() || recordedAudioFile);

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
        aria-label="Capture Express"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.modalHeader}>
          <span className={styles.modalTitle}>
            <Sparkles size={15} className={styles.inboxIcon} aria-hidden="true" />
            <span>Capture Express</span>
            {hasVoiceMemo && (
              <span className={styles.relBadge} style={{ marginLeft: 6 }}>
                Mémo vocal structuré
              </span>
            )}
          </span>
          <button type="button" className={styles.ghostIconBtn} onClick={resetAndClose} aria-label="Fermer">
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <p className={styles.modalSub}>
          Jetez une idée, une URL YouTube/web, un mémo vocal ou un PDF — enregistré instantanément dans votre Flux pendant que l&apos;IA extrait et structure en arrière-plan.
        </p>

        <textarea
          className={styles.captureTextarea}
          rows={5}
          placeholder="Écrivez en vrac, dictez ou collez une URL (https://…)…"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (proposal) setProposal(null);
          }}
          autoFocus
        />

        <BrainAudioRecorder
          disabled={busy}
          onLiveTranscriptAppend={(chunk) => {
            setHasVoiceMemo(true);
            setText((prev) => (prev ? `${prev.trimEnd()} ${chunk}` : chunk));
          }}
          onReplaceOrAppendTranscript={(transcript, mode) => {
            setHasVoiceMemo(true);
            setText((prev) => (mode === "replace" || !prev.trim() ? transcript : `${prev.trimEnd()}\n${transcript}`));
          }}
          onRecordedFileChange={(file) => {
            setRecordedAudioFile(file);
            if (file) setHasVoiceMemo(true);
          }}
          onUploadRecordedAudioFile={handleUploadAudioFile}
          onError={setError}
        />

        <div className={styles.captureActionsRow} style={{ flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.docx,.doc,.html,.htm,.txt,.md,.csv,.json,.png,.jpg,.jpeg,.webp,.gif,.zip,.mp3,.wav,.m4a,.ogg,.webm,.flac,.mp4,.mov,.m4v,.ogv"
              style={{ display: "none" }}
              onChange={(e) => void handleFiles(e.target.files)}
            />
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => fileInputRef.current?.click()}
              disabled={busy}
            >
              <Upload size={14} aria-hidden="true" />
              <span>PDF / Doc / Image / Audio / Vidéo</span>
            </button>
            {onOpenSavedVideos && (
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => {
                  resetAndClose();
                  onOpenSavedVideos();
                }}
                disabled={busy}
                title="Créer une note à partir d'une ou plusieurs vidéos de Mes Vidéos"
              >
                <Tv size={14} aria-hidden="true" />
                <span>Depuis Mes Vidéos</span>
              </button>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <label className={styles.autoFileToggle} title="Extraire immédiatement les enseignements clés dans la Base de Connaissances">
              <input
                type="checkbox"
                checked={extractKnowledgeOnSave}
                onChange={(e) => setExtractKnowledgeOnSave(e.target.checked)}
              />
              <span>Extraire connaissances</span>
            </label>
            <label className={styles.autoFileToggle} title="Classer automatiquement selon Projets / Domaines / Ressources / Archives">
              <input type="checkbox" checked={usePara} onChange={(e) => setUsePara(e.target.checked)} />
              <span>PARA</span>
            </label>
            <label className={styles.autoFileToggle} title="Attendre et modifier la proposition avant d'enregistrer">
              <input
                type="checkbox"
                checked={previewBeforeSave}
                onChange={(e) => setPreviewBeforeSave(e.target.checked)}
              />
              <span>Prévisualiser</span>
            </label>
          </div>
        </div>

        {error && <div className={styles.modalError}>{error}</div>}

        {proposal ? (
          <div className={styles.triageBox}>
            <div className={styles.triageRow}>
              <input
                type="text"
                className={styles.propInput}
                style={{ flex: 1 }}
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                aria-label="Titre proposé"
              />
              <span className={styles.folderBadge}>
                <Folder size={13} aria-hidden="true" />
                <input
                  type="text"
                  className={styles.folderInlineInput}
                  value={editFolder}
                  onChange={(e) => setEditFolder(e.target.value)}
                  aria-label="Dossier proposé"
                />
              </span>
            </div>
            {proposal.tags.length > 0 && (
              <div className={styles.tagCloud}>
                {proposal.tags.map((t) => {
                  const tone = getBrainThemeColor(t);
                  return (
                    <span
                      key={t}
                      className={styles.tagChip}
                      style={{
                        color: tone,
                        borderColor: `color-mix(in srgb, ${tone} 40%, transparent)`,
                        background: `color-mix(in srgb, ${tone} 10%, transparent)`,
                      }}
                    >
                      {t}
                    </span>
                  );
                })}
              </div>
            )}
            <div className={styles.modalFooter}>
              <button type="button" className={styles.iconBtn} onClick={() => setProposal(null)}>
                Modifier le texte
              </button>
              <button
                type="button"
                className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
                onClick={() => void handleConfirm()}
                disabled={busy}
              >
                <Check size={14} aria-hidden="true" />
                <span>Valider dans « {editFolder || "Inbox"} »</span>
              </button>
            </div>
          </div>
        ) : (
          <div className={styles.modalFooter}>
            <button type="button" className={styles.iconBtn} onClick={resetAndClose}>
              Annuler
            </button>
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
              onClick={() => void handleCapture()}
              disabled={busy || !text.trim()}
            >
              {previewBeforeSave ? <Sparkles size={14} aria-hidden="true" /> : <Zap size={14} aria-hidden="true" />}
              <span>
                {busy
                  ? previewBeforeSave
                    ? "Analyse…"
                    : "Envoi…"
                  : previewBeforeSave
                    ? "Analyser avant enregistrement"
                    : "Capturer instantanément"}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
