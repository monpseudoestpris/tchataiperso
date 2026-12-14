"use client";

import React, { useRef, useState } from "react";
import { FileUp, Link2, Sparkles, Wand2, X } from "lucide-react";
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
import type { CourseRecord } from "@/lib/flashback/localFirstStore";
import { AccessibleDialog } from "./AccessibleDialog";
import { ImportProgressCard } from "./ImportProgressCard";
import dialogStyles from "./MagicImportDialog.module.css";
import styles from "./StudioShell.module.css";

export interface CourseAppendDialogProps {
  course: CourseRecord;
  initialChannel?: "file" | "url";
  initialUrlKind?: UrlSourceKind;
  onOpenInbox?: () => void;
  onCourseUpdated: (courseId: string) => void;
  onSwitchToAiBuilder: (course: CourseRecord) => void;
  onClose: () => void;
  onError: (msg: string) => void;
}

export function CourseAppendDialog({
  course,
  initialChannel = "file",
  initialUrlKind = "web_url",
  onOpenInbox,
  onCourseUpdated,
  onSwitchToAiBuilder,
  onClose,
  onError,
}: CourseAppendDialogProps) {
  const [channel, setChannel] = useState<"file" | "url">(initialChannel);
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [submittingUrl, setSubmittingUrl] = useState(false);
  const [urlKind, setUrlKind] = useState<UrlSourceKind>(initialUrlKind);
  const [urlInput, setUrlInput] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const scopeKey = taskKeys.importScope(`course-${course.id}`);
  const importState = useImportPollingState(scopeKey);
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
        themeId: course.theme_id,
        targetCourseId: course.id,
        courseMode: course.course_mode,
        nativeLanguage: course.native_language,
        targetLanguage: course.target_language,
      });
      backgroundJobsStore.startImportPolling(scopeKey, data.source_id, () => {
        onCourseUpdated(course.id);
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erreur lors de l'ajout du document.";
      setLocalError(msg);
      onError(msg);
    } finally {
      setUploading(false);
    }
  }

  async function handleUrlSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!urlInput.trim() || submittingUrl) {
      return;
    }
    setLocalError(null);
    setSubmittingUrl(true);
    try {
      const detectedKind: UrlSourceKind = isYoutubeUrl(urlInput) ? "youtube" : urlKind;
      const data = await enqueueUrlImport({
        url: urlInput,
        sourceKind: detectedKind,
        themeId: course.theme_id,
        targetCourseId: course.id,
        courseMode: course.course_mode,
        nativeLanguage: course.native_language,
        targetLanguage: course.target_language,
      });
      setUrlInput("");
      backgroundJobsStore.startImportPolling(scopeKey, data.source_id, () => {
        onCourseUpdated(course.id);
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Lien refusé.";
      setLocalError(msg);
      onError(msg);
    } finally {
      setSubmittingUrl(false);
    }
  }

  async function handleRetry() {
    const jobId = liveStatus?.job?.job_id;
    const srcId = liveStatus?.source_id;
    if (!jobId || !srcId) {
      return;
    }
    try {
      await retryIngestionJob(jobId);
      backgroundJobsStore.startImportPolling(scopeKey, srcId, () => {
        onCourseUpdated(course.id);
        onClose();
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Relance impossible.";
      setLocalError(msg);
      onError(msg);
    }
  }

  return (
    <AccessibleDialog labelledBy="course-append-title" onClose={onClose}>
      <div className={`${styles.dialogCard} ${dialogStyles.dialogPanel}`}>
        <div className={dialogStyles.headerRow}>
          <div className={dialogStyles.titleGroup}>
            <span className={dialogStyles.badgeIcon} aria-hidden="true">
              <Sparkles size={18} strokeWidth={1.85} />
            </span>
            <div>
              <h3 id="course-append-title" className={styles.sectionHeading}>
                Ajouter du contenu dans « {course.title} »
              </h3>
              <p className={dialogStyles.subtitle}>
                Importe un document complémentaire (PDF, photo, DOCX, PPTX, audio, lien) ou génère
                de nouveaux chapitres IA de zéro : la page HTML unifiée sera recompilée et chaque
                document restera consultable en swipant.
              </p>
            </div>
          </div>
          <button
            type="button"
            className={`${styles.btnGhost} ${dialogStyles.closeBtn}`}
            onClick={onClose}
            aria-label="Fermer"
          >
            <X size={16} strokeWidth={2} />
          </button>
        </div>

        <button
          type="button"
          className={styles.btnPrimary}
          onClick={() => {
            onClose();
            onSwitchToAiBuilder(course);
          }}
        >
          <Wand2 size={15} strokeWidth={1.85} aria-hidden="true" />
          Générer de nouvelles parties de zéro avec l&apos;IA
        </button>

        <div className={dialogStyles.channelTabs} role="tablist" aria-label="Canal d'ajout">
          <button
            type="button"
            role="tab"
            aria-selected={channel === "file"}
            className={`${dialogStyles.channelTab} ${
              channel === "file" ? dialogStyles.channelTabActive : ""
            }`}
            onClick={() => setChannel("file")}
          >
            <FileUp size={15} strokeWidth={1.85} aria-hidden="true" />
            Importer un fichier
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={channel === "url"}
            className={`${dialogStyles.channelTab} ${
              channel === "url" ? dialogStyles.channelTabActive : ""
            }`}
            onClick={() => setChannel("url")}
          >
            <Link2 size={15} strokeWidth={1.85} aria-hidden="true" />
            Lien Web / YouTube
          </button>
        </div>

        {localError && (
          <div className={dialogStyles.inlineError} role="alert">
            <span>{localError}</span>
          </div>
        )}

        {channel === "file" ? (
          <div
            className={`${dialogStyles.dropZone} ${
              dragActive ? dialogStyles.dropZoneActive : ""
            }`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              const dropped = Array.from(e.dataTransfer.files ?? []);
              if (dropped.length > 0) {
                void submitFiles(dropped);
              }
            }}
          >
            <FileUp size={24} strokeWidth={1.75} aria-hidden="true" />
            <strong>Glisse un ou plusieurs documents ici ou parcours tes fichiers</strong>
            <p className={dialogStyles.dropHint}>
              PDF, scans/photos, DOC, DOCX, PPTX, audio (.wav, .mp3, .m4a, .ogg) ou YouTube — tous
              ajoutés à ce même cours (page HTML recompilée + consultation en swipant).
            </p>
            <button
              type="button"
              className={styles.btnSecondary}
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              {uploading ? "Envoi..." : "Choisir un ou plusieurs fichiers"}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              hidden
              multiple
              accept={ACCEPTED_COURSE_FILE_TYPES}
              onChange={(e) => {
                const selected = Array.from(e.target.files ?? []);
                e.target.value = "";
                if (selected.length > 0) {
                  void submitFiles(selected);
                }
              }}
            />
          </div>
        ) : (
          <form className={dialogStyles.urlForm} onSubmit={(e) => void handleUrlSubmit(e)}>
            <label className={styles.fieldLabel}>
              Type de lien
              <select
                className={styles.selectInput}
                value={urlKind}
                onChange={(e) => setUrlKind(e.target.value as UrlSourceKind)}
              >
                <option value="web_url">Article / Page Web</option>
                <option value="youtube">Vidéo YouTube (transcript récupéré automatiquement)</option>
              </select>
            </label>
            <label className={styles.fieldLabel}>
              Adresse URL publique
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
            <button type="submit" className={styles.btnPrimary} disabled={submittingUrl}>
              {submittingUrl ? "Envoi..." : "Importer dans ce cours"}
            </button>
          </form>
        )}

        {(uploading ||
          submittingUrl ||
          importState.isPolling ||
          liveStatus?.ingestion_status === "failed") && (
          <>
            <ImportProgressCard
              uploading={uploading || submittingUrl}
              liveStatus={liveStatus}
              backgroundNote="Tu peux lancer d'autres ajouts ou fermer cette fenêtre : tout continue dans l'Inbox."
              onRetry={() => void handleRetry()}
            />
            {onOpenInbox && (
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button type="button" className={styles.btnSecondary} onClick={onOpenInbox}>
                  Suivre tous les imports dans l&apos;Inbox
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </AccessibleDialog>
  );
}
