"use client";

import React, { useRef, useState } from "react";
import { FileUp, Link2, Sparkles, X } from "lucide-react";
import {
  backgroundJobsStore,
  taskKeys,
  useImportPollingState,
} from "@/lib/flashback/backgroundJobsStore";
import {
  ACCEPTED_COURSE_FILE_TYPES,
  enqueueUrlImport,
  isYoutubeUrl,
  retryIngestionJob,
  uploadVaultFilesBatch,
  type UrlSourceKind,
} from "@/lib/flashback/ingestionApi";
import type { CourseMode } from "@/lib/flashback/localFirstStore";
import { AccessibleDialog } from "./AccessibleDialog";
import type { AutoClassifiedMeta } from "./ImportAndMemoBar";
import { ImportProgressCard } from "./ImportProgressCard";
import dialogStyles from "./MagicImportDialog.module.css";
import styles from "./StudioShell.module.css";

export interface MagicImportDialogProps {
  defaultNativeLanguage: string;
  onCourseReady: (courseId: string, meta?: AutoClassifiedMeta) => void;
  onClose: () => void;
  onError: (msg: string) => void;
}

type ImportChannel = "file" | "url";

export function MagicImportDialog({
  defaultNativeLanguage,
  onCourseReady,
  onClose,
  onError,
}: MagicImportDialogProps) {
  const nativeLang = defaultNativeLanguage || "fr";
  const [courseMode, setCourseMode] = useState<CourseMode>("standard");
  const [targetLang, setTargetLang] = useState("en");
  const [channel, setChannel] = useState<ImportChannel>("file");
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [submittingUrl, setSubmittingUrl] = useState(false);
  const [urlKind, setUrlKind] = useState<UrlSourceKind>("web_url");
  const [urlInput, setUrlInput] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const scopeKey = taskKeys.importScope(null);
  const importState = useImportPollingState(scopeKey);
  const activeSourceId = importState.activeSourceId;
  const liveStatus = importState.liveStatus;

  async function submitFiles(files: File[]) {
    if (uploading || files.length === 0) {
      return;
    }
    setLocalError(null);
    setUploading(true);
    try {
      const data = await uploadVaultFilesBatch({
        files,
        themeId: null,
        courseMode,
        nativeLanguage: nativeLang,
        targetLanguage: courseMode === "language" ? targetLang : null,
      });
      backgroundJobsStore.startImportPolling(scopeKey, data.source_id, (cid, meta) => {
        onCourseReady(cid, meta);
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erreur lors de l'import.";
      setLocalError(msg);
      onError(msg);
    } finally {
      setUploading(false);
    }
  }

  function handleFileInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (selected.length > 0) {
      void submitFiles(selected);
    }
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const dropped = Array.from(e.dataTransfer.files ?? []);
    if (dropped.length > 0) {
      void submitFiles(dropped);
    }
  }

  async function handleUrlSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submittingUrl || !urlInput.trim()) {
      return;
    }
    setLocalError(null);
    setSubmittingUrl(true);
    try {
      const detectedKind: UrlSourceKind = isYoutubeUrl(urlInput) ? "youtube" : urlKind;
      const data = await enqueueUrlImport({
        url: urlInput,
        sourceKind: detectedKind,
        themeId: null,
        courseMode,
        nativeLanguage: nativeLang,
        targetLanguage: courseMode === "language" ? targetLang : null,
      });
      setUrlInput("");
      backgroundJobsStore.startImportPolling(scopeKey, data.source_id, (cid, meta) => {
        onCourseReady(cid, meta);
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erreur lors de l'import du lien.";
      setLocalError(msg);
      onError(msg);
    } finally {
      setSubmittingUrl(false);
    }
  }

  async function handleRetryFailedJob() {
    const jobId = liveStatus?.job?.job_id;
    const srcId = liveStatus?.source_id;
    if (!jobId || !srcId) {
      return;
    }
    setLocalError(null);
    try {
      await retryIngestionJob(jobId);
      backgroundJobsStore.startImportPolling(scopeKey, srcId, (cid, meta) => {
        onCourseReady(cid, meta);
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erreur lors de la relance.";
      setLocalError(msg);
      onError(msg);
    }
  }

  const showLiveStatus =
    Boolean(activeSourceId) ||
    (liveStatus !== null && liveStatus.ingestion_status !== "completed");

  return (
    <AccessibleDialog labelledBy="magic-import-dialog-title" onClose={onClose}>
      <div className={`${styles.dialogCard} ${dialogStyles.dialogPanel}`}>
        <div className={dialogStyles.headerRow}>
          <div className={dialogStyles.titleGroup}>
            <span className={dialogStyles.badgeIcon} aria-hidden="true">
              <Sparkles size={18} strokeWidth={1.85} />
            </span>
            <div style={{ minWidth: 0 }}>
              <h3 id="magic-import-dialog-title" className={styles.sectionHeading}>
                Import Magique · Classement Auto IA
              </h3>
              <p className={dialogStyles.subtitle}>
                Dépose un document ou un lien Web/YouTube : l&apos;Agent Bibliothécaire détecte la
                matière, relie 2 thèmes et génère la Triple Vue automatiquement.
              </p>
            </div>
          </div>
          <button
            type="button"
            className={`${styles.btnGhost} ${dialogStyles.closeBtn}`}
            onClick={onClose}
            aria-label="Fermer l'Import Magique"
          >
            <X size={18} strokeWidth={1.85} aria-hidden="true" />
          </button>
        </div>

        <div className={dialogStyles.modeRow}>
          <label className={`${styles.fieldLabel} ${dialogStyles.modeField}`}>
            Mode du cours
            <select
              className={styles.selectInput}
              value={courseMode}
              onChange={(e) => setCourseMode(e.target.value as CourseMode)}
            >
              <option value="standard">Cours normal ({nativeLang})</option>
              <option value="language">Cours de langue ({nativeLang} + cible)</option>
            </select>
          </label>

          {courseMode === "language" && (
            <label className={`${styles.fieldLabel} ${dialogStyles.modeField}`}>
              Langue apprise
              <select
                className={styles.selectInput}
                value={targetLang}
                onChange={(e) => setTargetLang(e.target.value)}
              >
                <option value="en">Anglais (en)</option>
                <option value="es">Espagnol (es)</option>
                <option value="de">Allemand (de)</option>
                <option value="ja">Japonais (ja)</option>
                <option value="it">Italien (it)</option>
                <option value="zh">Mandarin (zh)</option>
              </select>
            </label>
          )}
        </div>

        <div className={dialogStyles.channelTabs} role="tablist" aria-label="Source d'import">
          <button
            type="button"
            role="tab"
            aria-selected={channel === "file"}
            className={`${dialogStyles.channelTab} ${channel === "file" ? dialogStyles.channelTabActive : ""}`}
            onClick={() => setChannel("file")}
          >
            <FileUp size={15} strokeWidth={1.8} aria-hidden="true" />
            Fichiers (PDF, DOC, DOCX, PPTX, Audio .wav/.mp3, Images)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={channel === "url"}
            className={`${dialogStyles.channelTab} ${channel === "url" ? dialogStyles.channelTabActive : ""}`}
            onClick={() => setChannel("url")}
          >
            <Link2 size={15} strokeWidth={1.8} aria-hidden="true" />
            Lien Web / YouTube
          </button>
        </div>

        {channel === "file" ? (
          <div
            className={`${dialogStyles.dropZone} ${dragActive ? dialogStyles.dropZoneActive : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDragActive(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDragActive(false);
            }}
            onDrop={handleDrop}
          >
            <input
              ref={fileInputRef}
              type="file"
              hidden
              multiple
              accept={ACCEPTED_COURSE_FILE_TYPES}
              onChange={handleFileInputChange}
            />
            <button
              type="button"
              className={styles.btnPrimary}
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              <FileUp size={16} strokeWidth={1.8} aria-hidden="true" />
              {uploading
                ? "Envoi coffre SHA-256..."
                : "Choisir un ou plusieurs fichiers (PDF, DOC, DOCX, PPTX, Audio)"}
            </button>
            <p className={dialogStyles.dropHint}>
              Ou glisse-dépose plusieurs documents ensemble : ils seront tous regroupés dans un
              seul cours unifié (tu peux lancer d&apos;autres imports en parallèle dans l&apos;Inbox).
            </p>
          </div>
        ) : (
          <form className={dialogStyles.urlForm} onSubmit={(e) => void handleUrlSubmit(e)}>
            <label className={styles.fieldLabel}>
              Type de source
              <select
                className={styles.selectInput}
                value={urlKind}
                onChange={(e) => setUrlKind(e.target.value as UrlSourceKind)}
              >
                <option value="web_url">Article / Page Web</option>
                <option value="youtube">Vidéo YouTube (transcript horodaté auto)</option>
              </select>
            </label>
            <label className={styles.fieldLabel}>
              Adresse du lien public
              <input
                type="url"
                required
                className={styles.textInput}
                value={urlInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setUrlInput(val);
                  if (isYoutubeUrl(val)) {
                    setUrlKind("youtube");
                  }
                }}
                placeholder="https://www.youtube.com/watch?v=... ou https://..."
              />
            </label>
            <div className={styles.topbarActions}>
              <button type="submit" className={styles.btnPrimary} disabled={submittingUrl}>
                <Sparkles size={15} strokeWidth={1.8} aria-hidden="true" />
                {submittingUrl ? "Planification..." : "Lancer l'import auto-classé"}
              </button>
            </div>
          </form>
        )}

        {localError && (
          <div className={dialogStyles.inlineError} role="alert">
            <span>{localError}</span>
            <button
              type="button"
              className={styles.btnGhost}
              style={{ padding: "0.2rem 0.5rem", fontSize: "0.8rem" }}
              onClick={() => setLocalError(null)}
            >
              Fermer
            </button>
          </div>
        )}

        {(uploading || submittingUrl || showLiveStatus) && (
          <ImportProgressCard
            uploading={uploading || submittingUrl}
            liveStatus={liveStatus}
            backgroundNote="Tu peux fermer cette fenêtre : le traitement continue en arrière-plan et le cours s'ouvrira automatiquement."
            onRetry={() => void handleRetryFailedJob()}
          />
        )}
      </div>
    </AccessibleDialog>
  );
}
