"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import {
  BookOpen,
  Brain,
  Check,
  Columns2,
  Compass,
  FileAudio,
  FileText,
  FolderSync,
  Image as ImageIcon,
  LifeBuoy,
  ListChecks,
  Loader2,
  MessageSquarePlus,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Terminal,
  Trash2,
  Users,
  Video,
  X,
} from "lucide-react";
import { backgroundJobsStore, taskKeys } from "@/lib/flashback/backgroundJobsStore";
import { type CourseAiDigestDto } from "@/lib/flashback/courseDocuments";
import { formatCourseAddedDate } from "@/lib/flashback/courseCatalog";
import { uploadVaultFilesBatch, type UrlSourceKind } from "@/lib/flashback/ingestionApi";
import type { CourseRecord } from "@/lib/flashback/localFirstStore";
import type { ThemeId } from "@/lib/flashback/themes";
import { CourseDigestDebugModal } from "./CourseDigestDebugModal";
import { CourseInsertMenu } from "./CourseInsertMenu";
import { CourseSynthesisTfPanel } from "./CourseSynthesisTfPanel";
import { CourseWhyItMattersCard } from "./CourseWhyItMattersCard";
import { HybridCourseEditor } from "./HybridCourseEditor";
import { inferDocViewerKind, OriginalSourceViewer } from "./OriginalSourceViewer";
import { PrestigeCourseHtmlView } from "./PrestigeCourseHtmlView";
import styles from "./StudioShell.module.css";

type TripleViewTab = "styled_html" | "ocr_markdown" | "original" | "split_view";

const SAFE_ANCHOR_ATTR_RE = /^[A-Z0-9_-]{3,32}$/;

export interface CourseViewerJumpTarget {
  courseId: string;
  anchorCode?: string;
  pageNumber?: number | null;
  nonce: number;
}

export interface CourseTripleViewerProps {
  visibleCourses: CourseRecord[];
  activeCourse: CourseRecord | null;
  subjectLabel?: string;
  themeId: ThemeId;
  jumpTarget?: CourseViewerJumpTarget | null;
  regenerating?: boolean;
  regenerationProgress?: { pct: number; message: string } | null;
  onBackToCatalog?: () => void;
  onSelectCourse: (courseId: string) => void;
  onSoftDeleteCourse: (courseId: string) => void;
  onAutoClassifyCourse?: (courseId: string) => Promise<void> | void;
  onRegenerateCourse?: (courseId: string) => Promise<void> | void;
  onRenameCourseTitle?: (courseId: string, nextTitle: string) => Promise<void> | void;
  onOpenAppendDialog?: (
    course: CourseRecord,
    opts?: { channel?: "file" | "url"; urlKind?: UrlSourceKind },
  ) => void;
  onOpenCourseBuilderAppend?: (course: CourseRecord) => void;
  onCourseRefreshRequested?: (courseId: string) => void;
  onDeleteDocument?: (courseId: string, docId: string) => Promise<void> | void;
  onChangeMarkdown: (markdown: string, reason?: string) => void;
  onRestoredFromServer: (markdown: string, htmlDoc: string) => void;
  onDigestUpdated?: (courseId: string, digest: CourseAiDigestDto) => void;
  onSendCourseToChat?: (course: CourseRecord) => void;
  onOpenOscours?: (course: CourseRecord) => void;
  onExportCourseToBrain?: (course: CourseRecord) => void;
  onShareCourseWithFamily?: (course: CourseRecord) => void;
  onError: (msg: string) => void;
}

export function CourseTripleViewer({
  visibleCourses,
  activeCourse,
  jumpTarget,
  regenerating = false,
  regenerationProgress = null,
  onSelectCourse,
  onSoftDeleteCourse,
  onAutoClassifyCourse,
  onRegenerateCourse,
  onRenameCourseTitle,
  onOpenAppendDialog,
  onOpenCourseBuilderAppend,
  onCourseRefreshRequested,
  onDeleteDocument,
  onChangeMarkdown,
  onRestoredFromServer,
  onDigestUpdated,
  onSendCourseToChat,
  onOpenOscours,
  onExportCourseToBrain,
  onShareCourseWithFamily,
  onError,
}: CourseTripleViewerProps) {
  const activeJumpNonce =
    jumpTarget && activeCourse && jumpTarget.courseId === activeCourse.id ? jumpTarget.nonce : 0;

  const [tabState, setTabState] = useState<{ tab: TripleViewTab; seenJumpNonce: number }>({
    tab: "styled_html",
    seenJumpNonce: 0,
  });
  const activeTab: TripleViewTab =
    activeJumpNonce > 0 && tabState.seenJumpNonce !== activeJumpNonce
      ? "styled_html"
      : tabState.tab;
  const selectTab = (nextTab: TripleViewTab) => {
    setTabState({ tab: nextTab, seenJumpNonce: activeJumpNonce });
  };

  const activeCourseId = activeCourse?.id ?? null;
  const [docFocusState, setDocFocusState] = useState<{
    courseId: string | null;
    index: number;
  }>({
    courseId: null,
    index: 0,
  });
  const focusedDocIndex = docFocusState.courseId === activeCourseId ? docFocusState.index : 0;
  const setFocusedDocIndex = (nextIndex: number) => {
    setDocFocusState({ courseId: activeCourseId, index: nextIndex });
  };

  const [reclassifying, setReclassifying] = useState(false);
  const [quickAttaching, setQuickAttaching] = useState(false);
  const [editingCourseId, setEditingCourseId] = useState<string | null>(null);
  const editingTitle = Boolean(activeCourseId && editingCourseId === activeCourseId);
  const [titleDraft, setTitleDraft] = useState("");
  const [savingTitle, setSavingTitle] = useState(false);
  const [digestDebugOpen, setDigestDebugOpen] = useState(false);
  const [whyOpen, setWhyOpen] = useState(false);
  const [synthesisTfOpen, setSynthesisTfOpen] = useState(false);
  const styledScrollRef = useRef<HTMLDivElement | null>(null);
  const inputBaseId = useId();
  const quickDocInputId = `${inputBaseId}-quick-doc`;
  const quickAudioInputId = `${inputBaseId}-quick-audio`;
  const quickImageInputId = `${inputBaseId}-quick-image`;

  useEffect(() => {
    if (!jumpTarget || !activeCourse || jumpTarget.courseId !== activeCourse.id) {
      return;
    }
    if (activeTab !== "styled_html") {
      return;
    }
    const container = styledScrollRef.current;
    if (!container) {
      return;
    }
    let targetEl: Element | null = null;
    if (jumpTarget.anchorCode && SAFE_ANCHOR_ATTR_RE.test(jumpTarget.anchorCode)) {
      targetEl = container.querySelector(`[data-anchor-code="${jumpTarget.anchorCode}"]`);
    }
    if (!targetEl && jumpTarget.pageNumber != null && Number.isInteger(jumpTarget.pageNumber)) {
      targetEl = container.querySelector(`[data-page-number="${jumpTarget.pageNumber}"]`);
    }
    if (targetEl instanceof HTMLElement) {
      targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [jumpTarget, activeCourse, activeTab]);

  async function handleCommitTitle() {
    if (!activeCourse || !onRenameCourseTitle || savingTitle) {
      return;
    }
    const trimmed = titleDraft.trim();
    if (trimmed.length < 2) {
      onError("Le titre du cours doit contenir au moins 2 caractères.");
      return;
    }
    if (trimmed === activeCourse.title) {
      setEditingCourseId(null);
      return;
    }
    setSavingTitle(true);
    try {
      await onRenameCourseTitle(activeCourse.id, trimmed);
      setEditingCourseId(null);
    } finally {
      setSavingTitle(false);
    }
  }

  async function handleReclassify() {
    if (!activeCourse || !onAutoClassifyCourse || reclassifying) {
      return;
    }
    setReclassifying(true);
    try {
      await onAutoClassifyCourse(activeCourse.id);
    } finally {
      setReclassifying(false);
    }
  }

  async function handleQuickFilesUpload(files: File[]) {
    if (!activeCourse || quickAttaching || files.length === 0) {
      return;
    }
    setQuickAttaching(true);
    try {
      const targetCourseId = activeCourse.id;
      const data = await uploadVaultFilesBatch({
        files,
        themeId: activeCourse.theme_id,
        targetCourseId,
        courseMode: activeCourse.course_mode,
        nativeLanguage: activeCourse.native_language,
        targetLanguage: activeCourse.target_language,
      });
      backgroundJobsStore.startImportPolling(
        taskKeys.importScope(`course-${targetCourseId}`),
        data.source_id,
        () => {
          onCourseRefreshRequested?.(targetCourseId);
        },
      );
      onCourseRefreshRequested?.(targetCourseId);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Erreur lors de l'ajout au cours.");
    } finally {
      setQuickAttaching(false);
    }
  }

  const courseDocs = activeCourse?.documents ?? [];
  const openHiddenInput = (elementId: string) => {
    const el = typeof document !== "undefined" ? document.getElementById(elementId) : null;
    if (el instanceof HTMLInputElement) {
      el.click();
    }
  };
  const insertActions = activeCourse
    ? {
        onAddYoutubeVideo: () =>
          onOpenAppendDialog?.(activeCourse, { channel: "url", urlKind: "youtube" }),
        onAddAudioFile: () => openHiddenInput(quickAudioInputId),
        onAddDocumentFile: () => openHiddenInput(quickDocInputId),
        onAddImageFile: () => openHiddenInput(quickImageInputId),
        onAddWebUrl: () =>
          onOpenAppendDialog?.(activeCourse, { channel: "url", urlKind: "web_url" }),
        onAddAiSections: onOpenCourseBuilderAppend
          ? () => onOpenCourseBuilderAppend(activeCourse)
          : undefined,
      }
    : null;

  const addedDate = activeCourse
    ? formatCourseAddedDate(activeCourse.created_at, activeCourse.updated_at)
    : null;

  return (
    <div className={`${styles.courseWorkbench} ${styles.courseWorkbenchExpanded}`}>
      {activeCourse && (
        <article className={styles.viewerSheet}>
          <input
            id={quickDocInputId}
            type="file"
            hidden
            multiple
            accept=".pdf,.doc,.docx,.rtf,.pptx"
            onChange={(e) => {
              const selected = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (selected.length > 0) {
                void handleQuickFilesUpload(selected);
              }
            }}
          />
          <input
            id={quickAudioInputId}
            type="file"
            hidden
            multiple
            accept=".wav,.mp3,.m4a,.ogg,.webm,.flac,audio/*"
            onChange={(e) => {
              const selected = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (selected.length > 0) {
                void handleQuickFilesUpload(selected);
              }
            }}
          />
          <input
            id={quickImageInputId}
            type="file"
            hidden
            multiple
            accept="image/*"
            onChange={(e) => {
              const selected = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (selected.length > 0) {
                void handleQuickFilesUpload(selected);
              }
            }}
          />

          <div
            className={styles.sectionHeader}
            style={{ flexWrap: "wrap", gap: "0.4rem 0.6rem", alignItems: "center" }}
          >
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: "0.45rem",
                minWidth: 0,
              }}
            >
              <div className={styles.tripleViewTabs} role="tablist" aria-label="Triple vue du cours">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "styled_html"}
                  className={`${styles.tabBtn} ${
                    activeTab === "styled_html" ? styles.tabBtnActive : ""
                  }`}
                  onClick={() => selectTab("styled_html")}
                >
                  <Sparkles size={13} strokeWidth={1.75} aria-hidden="true" />
                  HTML
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "ocr_markdown"}
                  className={`${styles.tabBtn} ${
                    activeTab === "ocr_markdown" ? styles.tabBtnActive : ""
                  }`}
                  onClick={() => selectTab("ocr_markdown")}
                >
                  <FileText size={13} strokeWidth={1.75} aria-hidden="true" />
                  Markdown
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "original"}
                  className={`${styles.tabBtn} ${
                    activeTab === "original" ? styles.tabBtnActive : ""
                  }`}
                  onClick={() => selectTab("original")}
                >
                  <BookOpen size={13} strokeWidth={1.75} aria-hidden="true" />
                  Original
                  {(activeCourse.documents?.length ?? activeCourse.document_count ?? 1) > 1 && (
                    <span style={{ fontSize: "0.72rem", opacity: 0.85 }}>
                      ({activeCourse.documents?.length ?? activeCourse.document_count})
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "split_view"}
                  className={`${styles.tabBtn} ${
                    activeTab === "split_view" ? styles.tabBtnActive : ""
                  }`}
                  onClick={() => selectTab("split_view")}
                >
                  <Columns2 size={13} strokeWidth={1.75} aria-hidden="true" />
                  Côte-à-côte
                </button>
              </div>

              {editingTitle && onRenameCourseTitle ? (
                <form
                  onSubmit={(ev) => {
                    ev.preventDefault();
                    void handleCommitTitle();
                  }}
                  style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem", flexWrap: "wrap" }}
                >
                  <input
                    type="text"
                    value={titleDraft}
                    onChange={(ev) => setTitleDraft(ev.target.value)}
                    onKeyDown={(ev) => {
                      if (ev.code === "Escape") {
                        setEditingCourseId(null);
                      }
                    }}
                    maxLength={180}
                    autoFocus
                    aria-label="Nouveau titre du cours"
                    style={{
                      padding: "0.24rem 0.55rem",
                      borderRadius: "var(--radius-sm)",
                      border: "1px solid var(--accent-primary)",
                      background: "var(--bg-panel)",
                      color: "var(--ink-primary)",
                      fontSize: "0.86rem",
                      fontWeight: 700,
                      minWidth: "200px",
                      maxWidth: "360px",
                    }}
                  />
                  <button
                    type="submit"
                    className={styles.btnPrimary}
                    style={{ padding: "0.26rem 0.45rem", fontSize: "0.76rem" }}
                    disabled={savingTitle}
                    title="Enregistrer le nouveau titre"
                    aria-label="Enregistrer le nouveau titre"
                  >
                    <Check size={13} strokeWidth={2.2} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={styles.btnGhost}
                    style={{ padding: "0.26rem 0.42rem" }}
                    onClick={() => setEditingCourseId(null)}
                    disabled={savingTitle}
                    title="Annuler"
                    aria-label="Annuler la modification du titre"
                  >
                    <X size={13} strokeWidth={2} aria-hidden="true" />
                  </button>
                </form>
              ) : (
                <span style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem", minWidth: 0 }}>
                  <h3
                    className={styles.sectionHeading}
                    style={{
                      fontSize: "0.92rem",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      maxWidth: "340px",
                    }}
                    onDoubleClick={() => {
                      if (onRenameCourseTitle) {
                        setTitleDraft(activeCourse.title);
                        setEditingCourseId(activeCourse.id);
                      }
                    }}
                    title={
                      onRenameCourseTitle
                        ? `${activeCourse.title} (double-cliquer pour renommer)`
                        : activeCourse.title
                    }
                  >
                    {activeCourse.title}
                  </h3>
                  {onRenameCourseTitle && (
                    <button
                      type="button"
                      className={styles.btnGhost}
                      style={{ padding: "0.2rem 0.28rem" }}
                      onClick={() => {
                        setTitleDraft(activeCourse.title);
                        setEditingCourseId(activeCourse.id);
                      }}
                      title="Modifier le titre du cours"
                      aria-label={`Renommer le cours ${activeCourse.title}`}
                    >
                      <Pencil size={12} strokeWidth={1.9} aria-hidden="true" />
                    </button>
                  )}
                </span>
              )}

              {visibleCourses.length > 1 && (
                <select
                  aria-label="Changer de cours dans ce thème"
                  value={activeCourse.id}
                  onChange={(ev) => onSelectCourse(ev.target.value)}
                  style={{
                    padding: "0.22rem 0.5rem",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--border-subtle)",
                    background: "var(--bg-panel)",
                    color: "var(--ink-primary)",
                    fontSize: "0.76rem",
                    maxWidth: "200px",
                  }}
                >
                  {visibleCourses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className={styles.topbarActions}>
              <button
                type="button"
                className={whyOpen ? styles.btnSecondary : styles.btnGhost}
                style={{ padding: "0.26rem 0.5rem", fontSize: "0.75rem" }}
                aria-expanded={whyOpen}
                onClick={() => {
                  setWhyOpen((v) => {
                    const next = !v;
                    if (next) setSynthesisTfOpen(false);
                    return next;
                  });
                }}
                title="Le problème sans ce cours, usages concrets, contrôle et grosse analogie"
              >
                <Compass size={13} strokeWidth={1.85} aria-hidden="true" />
                <span>À quoi ça sert ?</span>
              </button>
              <button
                type="button"
                className={synthesisTfOpen ? styles.btnSecondary : styles.btnGhost}
                style={{ padding: "0.26rem 0.5rem", fontSize: "0.75rem" }}
                aria-expanded={synthesisTfOpen}
                onClick={() => {
                  setSynthesisTfOpen((v) => {
                    const next = !v;
                    if (next) setWhyOpen(false);
                    return next;
                  });
                }}
                title="20 questions Vrai/Faux exigeantes (Neon High) : valide tout et trouve tes erreurs en relisant le cours"
              >
                <ListChecks size={13} strokeWidth={1.85} aria-hidden="true" />
                <span>Synthèse V/F</span>
              </button>
              {onOpenOscours && (
                <button
                  type="button"
                  className={styles.btnGhost}
                  style={{ padding: "0.26rem 0.5rem", fontSize: "0.75rem" }}
                  onClick={() => onOpenOscours(activeCourse)}
                  title="Reprendre les bases de ce cours pas-à-pas sans jargon"
                  aria-label={`Ouvrir Oscours sur ${activeCourse.title}`}
                >
                  <LifeBuoy size={13} strokeWidth={1.85} aria-hidden="true" />
                  <span>Oscours !</span>
                </button>
              )}
              {onSendCourseToChat && (
                <button
                  type="button"
                  className={styles.btnGhost}
                  style={{ padding: "0.26rem 0.5rem", fontSize: "0.75rem" }}
                  onClick={() => onSendCourseToChat(activeCourse)}
                  title="Ouvrir une conversation monClair ancrée sur ce cours"
                  aria-label={`Discuter dans monClair à propos de ${activeCourse.title}`}
                >
                  <MessageSquarePlus size={13} strokeWidth={1.85} aria-hidden="true" />
                  <span>Discuter dans monClair</span>
                </button>
              )}
              {onExportCourseToBrain && (
                <button
                  type="button"
                  className={styles.btnGhost}
                  style={{ padding: "0.26rem 0.5rem", fontSize: "0.75rem" }}
                  onClick={() => onExportCourseToBrain(activeCourse)}
                  title="Exporter ce cours vers la base de connaissances Brain"
                  aria-label={`Exporter le cours ${activeCourse.title} vers Brain`}
                >
                  <Brain size={13} strokeWidth={1.85} aria-hidden="true" />
                  <span>Exporter vers Brain</span>
                </button>
              )}
              {onShareCourseWithFamily && (
                <button
                  type="button"
                  className={styles.btnGhost}
                  style={{ padding: "0.26rem 0.5rem", fontSize: "0.75rem" }}
                  onClick={() => onShareCourseWithFamily(activeCourse)}
                  title="Partager ce cours avec les membres de la Famille"
                  aria-label={`Partager le cours ${activeCourse.title} avec la Famille`}
                >
                  <Users size={13} strokeWidth={1.85} aria-hidden="true" />
                  <span>Partager Famille</span>
                </button>
              )}
              {insertActions && (
                <CourseInsertMenu
                  actions={insertActions}
                  busy={quickAttaching}
                  label="Ajouter"
                  variant="primary"
                  align="end"
                />
              )}
              {onOpenAppendDialog && (
                <button
                  type="button"
                  className={styles.btnSecondary}
                  style={{ padding: "0.26rem 0.48rem", fontSize: "0.76rem" }}
                  onClick={() => onOpenAppendDialog(activeCourse)}
                  title="Importer plusieurs fichiers, liens ou sections IA"
                  aria-label="Importer plusieurs"
                >
                  <Plus size={14} strokeWidth={1.85} aria-hidden="true" />
                  Multi
                </button>
              )}
              {onRegenerateCourse && (
                <button
                  type="button"
                  className={styles.btnSecondary}
                  style={{ padding: "0.26rem 0.48rem", fontSize: "0.76rem" }}
                  onClick={() => void onRegenerateCourse(activeCourse.id)}
                  disabled={regenerating}
                  title="Fusionner et régénérer le cours HTML complet en arrière-plan"
                  aria-label="Régénérer le cours"
                >
                  <RefreshCw
                    size={13}
                    strokeWidth={1.85}
                    className={regenerating ? styles.spinIcon : undefined}
                    aria-hidden="true"
                  />
                  {regenerating ? "Régén…" : "Régénérer"}
                </button>
              )}
              {onAutoClassifyCourse && (
                <button
                  type="button"
                  className={styles.btnGhost}
                  style={{ padding: "0.26rem 0.42rem" }}
                  onClick={() => void handleReclassify()}
                  disabled={reclassifying}
                  title="Reclasser automatiquement ce cours dans la bonne matière"
                  aria-label="Reclasser ce cours"
                >
                  <FolderSync size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                className={styles.btnGhost}
                style={{ padding: "0.26rem 0.42rem" }}
                onClick={() => setDigestDebugOpen(true)}
                title="Debug : Condensé IA haute densité (économie de tokens)"
                aria-label="Debug : Condensé IA"
              >
                <Terminal size={14} strokeWidth={1.85} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={styles.btnGhost}
                style={{ padding: "0.26rem 0.42rem" }}
                onClick={() => onSoftDeleteCourse(activeCourse.id)}
                title="Supprimer ce cours (confirmation demandée)"
                aria-label={`Supprimer le cours ${activeCourse.title}`}
              >
                <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          </div>

          <CourseWhyItMattersCard
            themeId={activeCourse.theme_id}
            open={whyOpen}
            onClose={() => setWhyOpen(false)}
            onError={onError}
          />
          <CourseSynthesisTfPanel
            themeId={activeCourse.theme_id}
            open={synthesisTfOpen}
            onClose={() => setSynthesisTfOpen(false)}
            onError={onError}
          />

          {courseDocs.length > 0 && (activeTab === "original" || activeTab === "split_view") && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.35rem",
                overflowX: "auto",
                paddingBottom: "0.15rem",
              }}
              aria-label="Ressources du cours (cliquer pour consulter séparément)"
            >
              {courseDocs.map((doc, idx) => {
                const kind = inferDocViewerKind(doc);
                return (
                  <button
                    key={doc.id}
                    type="button"
                    className={styles.modeChip}
                    style={{
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                      borderColor:
                        focusedDocIndex === idx ? "var(--accent-primary)" : undefined,
                    }}
                    onClick={() => setFocusedDocIndex(idx)}
                    title={`Ouvrir ${doc.filename || doc.title} dans ce cours`}
                  >
                    {kind === "youtube" ? (
                      <Video size={13} aria-hidden="true" />
                    ) : kind === "audio" ? (
                      <FileAudio size={13} aria-hidden="true" />
                    ) : kind === "image" ? (
                      <ImageIcon size={13} aria-hidden="true" />
                    ) : doc.doc_kind === "generated_section" ? (
                      <Sparkles size={13} aria-hidden="true" />
                    ) : (
                      <FileText size={13} aria-hidden="true" />
                    )}
                    <span>{doc.filename || doc.title}</span>
                  </button>
                );
              })}
            </div>
          )}

          {activeTab === "styled_html" && (
            <>
              {regenerating && (
                <div className={styles.bannerNotice} role="status" style={{ marginBottom: "0.2rem" }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem" }}>
                    <Loader2 size={14} strokeWidth={2.1} className={styles.spinIcon} aria-hidden="true" />
                    <span>
                      {regenerationProgress?.message || "Synthèse complète du cours en cours en arrière-plan…"}
                      {typeof regenerationProgress?.pct === "number"
                        ? ` (${regenerationProgress.pct} %)`
                        : ""}
                    </span>
                  </span>
                </div>
              )}
              <div
                ref={styledScrollRef}
                style={{
                  flex: 1,
                  minHeight: 0,
                  padding: "0.65rem 0.95rem",
                  borderRadius: "var(--radius-md)",
                  border: "1px solid var(--border-subtle)",
                  backgroundColor: "var(--bg-canvas)",
                  overflowY: "auto",
                  scrollBehavior: "smooth",
                }}
                aria-label={`Mise en forme éditoriale de ${activeCourse.title}`}
              >
                <PrestigeCourseHtmlView
                  courseId={activeCourse.id}
                  title={activeCourse.title}
                  styledHtml={activeCourse.styled_html}
                  ocrMarkdown={activeCourse.ocr_markdown}
                  addedDateLabel={addedDate?.shortLabel}
                  addedDateFullLabel={addedDate?.fullLabel}
                  regenerating={regenerating}
                  onRegenerateCourse={
                    onRegenerateCourse ? () => void onRegenerateCourse(activeCourse.id) : undefined
                  }
                  scrollContainerRef={styledScrollRef}
                />
              </div>
            </>
          )}

          {activeTab === "ocr_markdown" && (
            <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
              <HybridCourseEditor
                courseId={activeCourse.id}
                markdown={activeCourse.ocr_markdown}
                onChangeMarkdown={onChangeMarkdown}
                onRestoredFromServer={onRestoredFromServer}
                onError={onError}
              />
            </div>
          )}

          {activeTab === "split_view" && (
            <div
              style={{
                flex: 1,
                minHeight: 0,
                overflowY: "auto",
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 340px), 1fr))",
                gap: "0.85rem",
                alignItems: "start",
              }}
            >
              <div
                style={{
                  padding: "0.75rem",
                  borderRadius: "var(--radius-md)",
                  border: "1px solid var(--border-subtle)",
                  backgroundColor: "var(--bg-canvas)",
                  minWidth: 0,
                }}
              >
                <OriginalSourceViewer
                  courseId={activeCourse.id}
                  sourceId={activeCourse.source_id}
                  sourceMimeType={activeCourse.source_mime_type}
                  sourceFilename={activeCourse.source_filename}
                  documents={activeCourse.documents}
                  focusedIndex={focusedDocIndex}
                  onChangeFocusedIndex={setFocusedDocIndex}
                  onDeleteDocument={
                    onDeleteDocument
                      ? (docId) => void onDeleteDocument(activeCourse.id, docId)
                      : undefined
                  }
                  compact
                />
              </div>
              <div
                style={{
                  padding: "0.75rem 0.9rem",
                  borderRadius: "var(--radius-md)",
                  border: "1px solid var(--border-subtle)",
                  backgroundColor: "var(--bg-canvas)",
                  height: "100%",
                  minHeight: "420px",
                  overflowY: "auto",
                  minWidth: 0,
                }}
                aria-label={`Vue éditoriale de ${activeCourse.title}`}
              >
                <PrestigeCourseHtmlView
                  courseId={activeCourse.id}
                  title={activeCourse.title}
                  styledHtml={activeCourse.styled_html}
                  ocrMarkdown={activeCourse.ocr_markdown}
                  compact
                />
              </div>
            </div>
          )}

          {activeTab === "original" && (
            <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
              <OriginalSourceViewer
                courseId={activeCourse.id}
                sourceId={activeCourse.source_id}
                sourceMimeType={activeCourse.source_mime_type}
                sourceFilename={activeCourse.source_filename}
                documents={activeCourse.documents}
                focusedIndex={focusedDocIndex}
                onChangeFocusedIndex={setFocusedDocIndex}
                onDeleteDocument={
                  onDeleteDocument
                    ? (docId) => void onDeleteDocument(activeCourse.id, docId)
                    : undefined
                }
              />
            </div>
          )}
        </article>
      )}
      {activeCourse && (
        <CourseDigestDebugModal
          open={digestDebugOpen}
          courseId={activeCourse.id}
          courseTitle={activeCourse.title}
          initialDigest={activeCourse.ai_digest}
          onDigestUpdated={(next) => onDigestUpdated?.(activeCourse.id, next)}
          onClose={() => setDigestDebugOpen(false)}
          onError={onError}
        />
      )}
    </div>
  );
}
