"use client";

import React, { useState } from "react";
import { BookMarked, FileUp, Link2, Sparkles, Wand2 } from "lucide-react";
import {
  backgroundJobsStore,
  taskKeys,
  useBackgroundTask,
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
import { ImportProgressCard } from "./ImportProgressCard";
import { RichMarkdownMath } from "./RichMarkdownMath";
import styles from "./StudioShell.module.css";

export interface AutoClassifiedMeta {
  subjectId: string | null;
  themeId: string | null;
  subjectName: string | null;
  themeTitle: string | null;
}

export interface ImportAndMemoBarProps {
  themeId: string | null;
  defaultCourseMode: CourseMode;
  defaultNativeLanguage: string;
  defaultTargetLanguage: string | null;
  onCourseReady: (courseId: string, meta?: AutoClassifiedMeta) => void;
  onOpenCourseBuilder?: () => void;
  onError: (msg: string) => void;
}

export function ImportAndMemoBar({
  themeId,
  defaultCourseMode,
  defaultNativeLanguage,
  defaultTargetLanguage,
  onCourseReady,
  onOpenCourseBuilder,
  onError,
}: ImportAndMemoBarProps) {
  const defaultsSig = `${themeId ?? ""}::${defaultCourseMode}::${defaultNativeLanguage}::${defaultTargetLanguage ?? ""}`;
  const [modeOverride, setModeOverride] = useState<{ sig: string; value: CourseMode } | null>(null);
  const [targetOverride, setTargetOverride] = useState<{ sig: string; value: string } | null>(null);

  const courseMode: CourseMode =
    modeOverride && modeOverride.sig === defaultsSig ? modeOverride.value : defaultCourseMode;
  const nativeLang = defaultNativeLanguage || "fr";
  const targetLang =
    targetOverride && targetOverride.sig === defaultsSig
      ? targetOverride.value
      : defaultTargetLanguage || "en";

  const scopeKey = taskKeys.importScope(themeId);
  const importState = useImportPollingState(scopeKey);
  const activeSourceId = importState.activeSourceId;
  const liveStatus = importState.liveStatus;
  const [uploading, setUploading] = useState(false);

  const [urlDialog, setUrlDialog] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [urlKind, setUrlKind] = useState<UrlSourceKind>("web_url");

  const [genDialog, setGenDialog] = useState(false);
  const [genTitle, setGenTitle] = useState("");
  const [genInstruction, setGenInstruction] = useState("");

  const memoTaskKey = taskKeys.memo(themeId ?? "__none__");
  const customCourseTaskKey = taskKeys.customCourse(themeId ?? "__none__");
  const memoTask = useBackgroundTask<string>(memoTaskKey);
  const customCourseTask = useBackgroundTask<string>(customCourseTaskKey);
  const memoMarkdown = themeId ? memoTask.data : null;
  const memoLoading = memoTask.status === "running";
  const genLoading = customCourseTask.status === "running";

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (selected.length === 0 || uploading) {
      return;
    }
    setUploading(true);
    try {
      const data = await uploadVaultFilesBatch({
        files: selected,
        themeId,
        courseMode,
        nativeLanguage: nativeLang,
        targetLanguage: courseMode === "language" ? targetLang : null,
      });
      backgroundJobsStore.startImportPolling(scopeKey, data.source_id, (cid, meta) => {
        onCourseReady(cid, meta);
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : "Erreur lors de l'import.");
    } finally {
      setUploading(false);
    }
  }

  async function handleUrlImport(e: React.FormEvent) {
    e.preventDefault();
    if (!urlInput.trim()) {
      return;
    }
    try {
      const detectedKind: UrlSourceKind = isYoutubeUrl(urlInput) ? "youtube" : urlKind;
      const data = await enqueueUrlImport({
        url: urlInput,
        sourceKind: detectedKind,
        themeId,
        courseMode,
        nativeLanguage: nativeLang,
        targetLanguage: courseMode === "language" ? targetLang : null,
      });
      setUrlDialog(false);
      setUrlInput("");
      backgroundJobsStore.startImportPolling(scopeKey, data.source_id, (cid, meta) => {
        onCourseReady(cid, meta);
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : "Erreur import lien.");
    }
  }

  async function handleRetryFailedJob() {
    const jobId = liveStatus?.job?.job_id;
    const srcId = liveStatus?.source_id;
    if (!jobId || !srcId) {
      return;
    }
    try {
      await retryIngestionJob(jobId);
      backgroundJobsStore.startImportPolling(scopeKey, srcId, (cid, meta) => {
        onCourseReady(cid, meta);
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : "Erreur lors de la relance.");
    }
  }

  function handleGenerateMemo() {
    if (memoLoading || !themeId) {
      return;
    }
    const targetThemeId = themeId;
    void backgroundJobsStore.runTask<string>(
      memoTaskKey,
      async () => {
        const resp = await fetch(`/api/flashback/themes/${targetThemeId}/memo-sheet`, {
          method: "POST",
        });
        if (!resp.ok) {
          throw new Error("Impossible d'extraire la Fiche Mémo.");
        }
        const data = (await resp.json()) as { content_markdown: string };
        return data.content_markdown;
      },
      { onError },
    );
  }

  function handleGenerateCustomCourse(e: React.FormEvent) {
    e.preventDefault();
    if (genLoading || !themeId || !genTitle.trim() || !genInstruction.trim()) {
      return;
    }
    const targetThemeId = themeId;
    const title = genTitle.trim();
    const instruction = genInstruction.trim();
    setGenDialog(false);
    setGenTitle("");
    setGenInstruction("");
    void backgroundJobsStore.runTask<string>(
      customCourseTaskKey,
      async () => {
        const resp = await fetch(`/api/flashback/themes/${targetThemeId}/generate-course`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title, instruction }),
        });
        if (!resp.ok) {
          throw new Error("Échec de génération du support sur mesure.");
        }
        const data = (await resp.json()) as { course_id: string };
        return data.course_id;
      },
      {
        onSuccess: (courseId) => onCourseReady(courseId),
        onError,
      },
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.55rem" }}>
      <div
        style={{
          padding: "0.55rem 0.85rem",
          borderRadius: "var(--radius-md)",
          backgroundColor: "var(--bg-elevated)",
          border: "1px solid var(--border-subtle)",
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "0.55rem",
        }}
      >
        <div className={styles.topbarActions}>
          <select
            className={styles.selectInput}
            style={{ width: "auto" }}
            value={courseMode}
            onChange={(e) =>
              setModeOverride({ sig: defaultsSig, value: e.target.value as CourseMode })
            }
            aria-label="Mode du cours importé"
          >
            <option value="standard">Import : Cours normal ({nativeLang})</option>
            <option value="language">Import : Cours de langue ({nativeLang} + cible)</option>
          </select>

          {courseMode === "language" && (
            <select
              className={styles.selectInput}
              style={{ width: "auto" }}
              value={targetLang}
              onChange={(e) => setTargetOverride({ sig: defaultsSig, value: e.target.value })}
              aria-label="Langue apprise"
            >
              <option value="en">Anglais (en)</option>
              <option value="es">Espagnol (es)</option>
              <option value="de">Allemand (de)</option>
              <option value="ja">Japonais (ja)</option>
              <option value="it">Italien (it)</option>
              <option value="zh">Mandarin (zh)</option>
            </select>
          )}

          <label className={styles.btnPrimary} style={{ cursor: "pointer" }}>
            <FileUp size={15} strokeWidth={1.75} />
            {uploading ? "Envoi coffre SHA-256..." : "Importer PDF / DOC / DOCX / PPTX / Audio"}
            <input
              type="file"
              hidden
              multiple
              accept={ACCEPTED_COURSE_FILE_TYPES}
              onChange={(e) => void handleFileSelect(e)}
            />
          </label>

          <button
            type="button"
            className={styles.btnSecondary}
            onClick={() => setUrlDialog(true)}
          >
            <Link2 size={15} strokeWidth={1.75} />
            Web / YouTube
          </button>
        </div>

        {themeId ? (
          <div className={styles.topbarActions}>
            <button
              type="button"
              className={styles.btnSecondary}
              onClick={() => void handleGenerateMemo()}
              disabled={memoLoading}
            >
              <BookMarked size={15} strokeWidth={1.75} aria-hidden="true" />
              {memoLoading ? "Extraction..." : "Fiche Mémo Express"}
            </button>
            <button
              type="button"
              className={styles.btnSecondary}
              onClick={() => {
                if (onOpenCourseBuilder) {
                  onOpenCourseBuilder();
                } else {
                  setGenDialog(true);
                }
              }}
              disabled={genLoading}
            >
              <Wand2 size={15} strokeWidth={1.75} aria-hidden="true" />
              {genLoading ? "Rédaction en cours..." : "Créer un cours de zéro"}
            </button>
          </div>
        ) : (
          <span className={styles.modeChip}>
            <Sparkles size={14} strokeWidth={1.75} aria-hidden="true" />
            Classement Auto IA (Matière + Thème + Cours)
          </span>
        )}
      </div>

      {(uploading ||
        activeSourceId ||
        (liveStatus && liveStatus.ingestion_status !== "completed")) && (
        <ImportProgressCard
          uploading={uploading}
          liveStatus={liveStatus}
          onRetry={() => void handleRetryFailedJob()}
        />
      )}

      {memoMarkdown && (
        <section
          style={{
            padding: "1.15rem 1.35rem",
            borderRadius: "var(--radius-lg)",
            backgroundColor: "var(--subj-amber-bg)",
            border: "1px solid var(--subj-amber-border)",
            color: "var(--subj-amber-ink)",
          }}
        >
          <div className={styles.sectionHeader}>
            <strong>Fiche Mémo Haute Densité</strong>
            <button
              type="button"
              className={styles.btnGhost}
              onClick={() => backgroundJobsStore.setTaskData<string>(memoTaskKey, null)}
            >
              Fermer
            </button>
          </div>
          <div style={{ marginTop: "0.75rem" }}>
            <RichMarkdownMath markdown={memoMarkdown} compact />
          </div>
        </section>
      )}

      {urlDialog && (
        <AccessibleDialog labelledBy="import-url-dialog-title" onClose={() => setUrlDialog(false)}>
          <form className={styles.dialogCard} onSubmit={handleUrlImport}>
            <h3 id="import-url-dialog-title" className={styles.sectionHeading}>
              Importer un article Web ou une vidéo YouTube
            </h3>
            <label className={styles.fieldLabel}>
              Source
              <select
                className={styles.selectInput}
                value={urlKind}
                onChange={(e) => setUrlKind(e.target.value as "web_url" | "youtube")}
              >
                <option value="web_url">Article / Page Web</option>
                <option value="youtube">Vidéo YouTube</option>
              </select>
            </label>
            <label className={styles.fieldLabel}>
              Adresse du lien public
              <input
                type="url"
                required
                autoFocus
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
              <button type="submit" className={styles.btnPrimary}>
                Lancer l&apos;import
              </button>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setUrlDialog(false)}
              >
                Annuler
              </button>
            </div>
          </form>
        </AccessibleDialog>
      )}

      {genDialog && (
        <AccessibleDialog labelledBy="gen-course-dialog-title" onClose={() => setGenDialog(false)}>
          <form className={styles.dialogCard} onSubmit={handleGenerateCustomCourse}>
            <h3 id="gen-course-dialog-title" className={styles.sectionHeading}>
              Générateur de Support de Cours sur Mesure
            </h3>
            <label className={styles.fieldLabel}>
              Titre du support
              <input
                required
                autoFocus
                className={styles.textInput}
                value={genTitle}
                onChange={(e) => setGenTitle(e.target.value)}
                placeholder="Ex. Synthèse complète sur les intégrales impropres"
              />
            </label>
            <label className={styles.fieldLabel}>
              Consigne pédagogique
              <textarea
                required
                rows={4}
                className={styles.textInput}
                value={genInstruction}
                onChange={(e) => setGenInstruction(e.target.value)}
                placeholder="Ex. Explique pas à pas avec 3 exemples types concours et rappels de théorèmes..."
              />
            </label>
            <div className={styles.topbarActions}>
              <button type="submit" className={styles.btnPrimary} disabled={genLoading}>
                {genLoading ? "Rédaction..." : "Générer & indexer dans le thème"}
              </button>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setGenDialog(false)}
              >
                Annuler
              </button>
            </div>
          </form>
        </AccessibleDialog>
      )}
    </div>
  );
}
