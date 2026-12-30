"use client";

import React, { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Eye,
  FileAudio,
  FileText,
  GripVertical,
  Image as ImageIcon,
  Loader2,
  Sparkles,
  Star,
  Video,
  X,
} from "lucide-react";
import {
  type CourseDocumentImportance,
  type CourseDocumentRecord,
  type ReorderCourseDocumentItem,
  countOcrWords,
  getDocumentImportance,
  moveDocumentInList,
} from "@/lib/flashback/courseDocuments";
import { extractYoutubeVideoId } from "@/lib/flashback/ingestionApi";
import { AccessibleDialog } from "./AccessibleDialog";
import pStyles from "./CourseDocumentsOrderPanel.module.css";
import styles from "./StudioShell.module.css";

interface DraftEntry {
  doc: CourseDocumentRecord;
  importance: CourseDocumentImportance;
}

type PreviewKind = "pdf" | "image" | "youtube" | "audio" | "text";

const IMPORTANCE_OPTIONS: {
  value: CourseDocumentImportance;
  label: string;
  hint: string;
}[] = [
  {
    value: "primary",
    label: "Principal",
    hint: "Document pilier : structure directrice du cours et priorité maximale",
  },
  {
    value: "standard",
    label: "Standard",
    hint: "Intégré intégralement dans la continuité du cours",
  },
  {
    value: "secondary",
    label: "Complément",
    hint: "Document annexe : synthétisé en complément sans diluer le cœur",
  },
];

function inferPreviewKind(doc: CourseDocumentRecord): PreviewKind {
  const ytFromMeta =
    typeof doc.section_meta?.youtube_video_id === "string"
      ? doc.section_meta.youtube_video_id
      : typeof doc.section_meta?.youtube_url === "string"
        ? doc.section_meta.youtube_url
        : null;
  if (
    doc.source_kind === "youtube" ||
    Boolean(extractYoutubeVideoId(ytFromMeta || doc.filename || doc.title))
  ) {
    return "youtube";
  }
  const mime = (doc.mime_type ?? "").toLowerCase();
  const name = (doc.filename ?? doc.title ?? "").toLowerCase();
  if (mime.startsWith("image/") || doc.source_kind === "image" || /\.(png|jpe?g|webp|gif)$/.test(name)) {
    return "image";
  }
  if (mime === "application/pdf" || doc.source_kind === "pdf" || name.endsWith(".pdf")) {
    return "pdf";
  }
  if (mime.startsWith("audio/") || doc.source_kind === "audio" || /\.(webm|mp3|wav|m4a|ogg|flac)$/.test(name)) {
    return "audio";
  }
  return "text";
}

function renderKindIcon(kind: PreviewKind, docKind: string) {
  if (docKind === "generated_section") {
    return <Sparkles size={13} strokeWidth={1.9} aria-hidden="true" />;
  }
  switch (kind) {
    case "image":
      return <ImageIcon size={13} strokeWidth={1.9} aria-hidden="true" />;
    case "youtube":
      return <Video size={13} strokeWidth={1.9} aria-hidden="true" />;
    case "audio":
      return <FileAudio size={13} strokeWidth={1.9} aria-hidden="true" />;
    default:
      return <FileText size={13} strokeWidth={1.9} aria-hidden="true" />;
  }
}

function kindLabel(kind: PreviewKind): string {
  switch (kind) {
    case "pdf":
      return "PDF";
    case "image":
      return "Image";
    case "youtube":
      return "YouTube";
    case "audio":
      return "Audio";
    default:
      return "Document";
  }
}

function buildCleanExcerpt(markdown: string | null | undefined, maxChars = 650): string {
  const raw = (markdown ?? "").trim();
  if (!raw) {
    return "Aucun texte OCR extrait pour ce document.";
  }
  const cleaned = raw.replace(/\n{3,}/g, "\n\n").trim();
  if (cleaned.length <= maxChars) {
    return cleaned;
  }
  return `${cleaned.slice(0, maxChars).trimEnd()}…`;
}

export interface CourseDocumentsOrderPanelProps {
  documents: CourseDocumentRecord[];
  onSave: (items: ReorderCourseDocumentItem[], regenerate: boolean) => Promise<void> | void;
  onClose: () => void;
}

export function CourseDocumentsOrderPanel({
  documents,
  onSave,
  onClose,
}: CourseDocumentsOrderPanelProps) {
  const [entries, setEntries] = useState<DraftEntry[]>(() =>
    [...documents]
      .sort((a, b) => a.position - b.position)
      .map((doc) => ({
        doc,
        importance: getDocumentImportance(doc),
      })),
  );
  const [previewDocId, setPreviewDocId] = useState<string | null>(
    () => [...documents].sort((a, b) => a.position - b.position)[0]?.id ?? null,
  );
  const [regenerate, setRegenerate] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [failedPreviewIds, setFailedPreviewIds] = useState<Record<string, boolean>>({});

  const previewIndex = Math.max(
    0,
    entries.findIndex((e) => e.doc.id === previewDocId),
  );
  const previewEntry = entries[previewIndex] ?? entries[0] ?? null;

  function moveEntry(fromIdx: number, toIdx: number) {
    setEntries((prev) => moveDocumentInList(prev, fromIdx, toIdx));
  }

  function setImportance(docId: string, importance: CourseDocumentImportance) {
    setEntries((prev) =>
      prev.map((item) => (item.doc.id === docId ? { ...item, importance } : item)),
    );
  }

  async function handleSubmit() {
    if (saving || entries.length === 0) {
      return;
    }
    setSaving(true);
    try {
      const payload: ReorderCourseDocumentItem[] = entries.map((e) => ({
        doc_id: e.doc.id,
        importance: e.importance,
      }));
      await onSave(payload, regenerate);
      onClose();
    } finally {
      setSaving(false);
    }
  }

  const previewKind = previewEntry ? inferPreviewKind(previewEntry.doc) : "text";
  const previewRawUrl = previewEntry?.doc.source_id
    ? `/api/flashback/vault/sources/${previewEntry.doc.source_id}/raw`
    : null;
  const previewImageUrl = previewEntry?.doc.source_id
    ? `/api/flashback/vault/sources/${previewEntry.doc.source_id}/preview-image`
    : null;
  const previewImgFailed = Boolean(previewEntry && failedPreviewIds[previewEntry.doc.id]);
  const previewYtId =
    previewEntry && previewKind === "youtube"
      ? extractYoutubeVideoId(
          (typeof previewEntry.doc.section_meta?.youtube_video_id === "string"
            ? previewEntry.doc.section_meta.youtube_video_id
            : typeof previewEntry.doc.section_meta?.youtube_url === "string"
              ? previewEntry.doc.section_meta.youtube_url
              : null) ||
            previewEntry.doc.filename ||
            previewEntry.doc.title,
        )
      : null;

  return (
    <AccessibleDialog labelledBy="course-doc-order-title" onClose={onClose}>
      <div className={`${styles.dialogCard} ${pStyles.modalCard}`}>
        <div className={pStyles.headerRow}>
          <div className={pStyles.titleWrap}>
            <span className={pStyles.titleIcon} aria-hidden="true">
              <Star size={17} strokeWidth={2} />
            </span>
            <div style={{ minWidth: 0 }}>
              <h3 id="course-doc-order-title" className={styles.sectionHeading}>
                Ordre &amp; importance des documents
              </h3>
              <p className={pStyles.subtitle}>
                Glisse les documents pour les classer et passe la souris dessus pour afficher leur
                aperçu instantané. Cette hiérarchie guide le cours HTML et le condensé IA.
              </p>
            </div>
          </div>
          <button
            type="button"
            className={styles.btnGhost}
            onClick={onClose}
            disabled={saving}
            aria-label="Fermer"
            style={{ padding: "0.28rem 0.45rem" }}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className={pStyles.splitBody}>
          <div
            className={pStyles.listCol}
            role="list"
            aria-label="Liste ordonnée des documents du cours"
          >
            {entries.map((entry, idx) => {
              const kind = inferPreviewKind(entry.doc);
              const words = countOcrWords(entry.doc.markdown_content);
              const isDragging = dragIndex === idx;
              const isPreviewed = previewEntry?.doc.id === entry.doc.id;
              const showDropBefore =
                dragIndex !== null && dragOverIndex === idx && dragIndex > idx;
              const showDropAfter =
                dragIndex !== null && dragOverIndex === idx && dragIndex < idx;

              return (
                <div
                  key={entry.doc.id}
                  role="listitem"
                  draggable={!saving}
                  onMouseEnter={() => setPreviewDocId(entry.doc.id)}
                  onFocus={() => setPreviewDocId(entry.doc.id)}
                  onDragStart={(ev) => {
                    ev.dataTransfer.effectAllowed = "move";
                    setDragIndex(idx);
                    setPreviewDocId(entry.doc.id);
                  }}
                  onDragOver={(ev) => {
                    ev.preventDefault();
                    ev.dataTransfer.dropEffect = "move";
                    if (dragOverIndex !== idx) {
                      setDragOverIndex(idx);
                    }
                  }}
                  onDragLeave={() => {
                    if (dragOverIndex === idx) {
                      setDragOverIndex(null);
                    }
                  }}
                  onDrop={(ev) => {
                    ev.preventDefault();
                    if (dragIndex !== null && dragIndex !== idx) {
                      moveEntry(dragIndex, idx);
                    }
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  onDragEnd={() => {
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  className={[
                    pStyles.docCard,
                    entry.importance === "primary" ? pStyles.docCardPrimary : "",
                    isPreviewed ? pStyles.docCardPreviewed : "",
                    isDragging ? pStyles.docCardDragging : "",
                    showDropBefore ? pStyles.docCardDropBefore : "",
                    showDropAfter ? pStyles.docCardDropAfter : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  <div className={pStyles.cardTopRow}>
                    <GripVertical size={15} className={pStyles.gripIcon} aria-hidden="true" />
                    <span
                      className={`${pStyles.rankBadge} ${
                        entry.importance === "primary" ? pStyles.rankBadgePrimary : ""
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <div className={pStyles.docTitleBlock}>
                      <span
                        className={pStyles.docTitle}
                        title={entry.doc.filename || entry.doc.title}
                      >
                        {entry.doc.filename || entry.doc.title}
                      </span>
                      <span className={pStyles.docSubMeta}>
                        {renderKindIcon(kind, entry.doc.doc_kind)}
                        <span>{kindLabel(kind)}</span>
                        {words > 0 && <span>· {words.toLocaleString("fr-FR")} mots</span>}
                      </span>
                    </div>
                  </div>

                  <div className={pStyles.cardBottomRow}>
                    <div
                      className={pStyles.importanceGroup}
                      role="group"
                      aria-label={`Importance de ${entry.doc.filename || entry.doc.title}`}
                    >
                      {IMPORTANCE_OPTIONS.map((opt) => {
                        const active = entry.importance === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            disabled={saving}
                            aria-pressed={active}
                            title={opt.hint}
                            onClick={() => setImportance(entry.doc.id, opt.value)}
                            className={`${pStyles.importanceBtn} ${
                              active ? pStyles.importanceBtnActive : ""
                            }`}
                          >
                            {opt.value === "primary" && <Star size={11} aria-hidden="true" />}
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className={pStyles.moveBtns}>
                      <button
                        type="button"
                        className={pStyles.moveBtn}
                        disabled={saving || idx === 0}
                        onClick={() => moveEntry(idx, idx - 1)}
                        aria-label={`Monter ${entry.doc.filename || entry.doc.title}`}
                        title="Monter"
                      >
                        <ArrowUp size={13} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className={pStyles.moveBtn}
                        disabled={saving || idx === entries.length - 1}
                        onClick={() => moveEntry(idx, idx + 1)}
                        aria-label={`Descendre ${entry.doc.filename || entry.doc.title}`}
                        title="Descendre"
                      >
                        <ArrowDown size={13} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {previewEntry && (
            <aside
              className={pStyles.previewCol}
              aria-label={`Aperçu du document ${previewEntry.doc.filename || previewEntry.doc.title}`}
            >
              <div className={pStyles.previewHeader}>
                <div style={{ minWidth: 0 }}>
                  <p className={pStyles.previewTitle} title={previewEntry.doc.filename || previewEntry.doc.title}>
                    {previewEntry.doc.filename || previewEntry.doc.title}
                  </p>
                  <div className={pStyles.previewMetaLine}>
                    <Eye size={12} aria-hidden="true" />
                    <span>Aperçu · Rang #{previewIndex + 1}</span>
                    <span>· {kindLabel(previewKind)}</span>
                    {countOcrWords(previewEntry.doc.markdown_content) > 0 && (
                      <span className="tabular-nums">
                        · {countOcrWords(previewEntry.doc.markdown_content).toLocaleString("fr-FR")} mots
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className={pStyles.previewStage}>
                {previewKind === "image" && previewRawUrl && !previewImgFailed ? (
                  <img
                    key={previewEntry.doc.id}
                    src={previewRawUrl}
                    alt={previewEntry.doc.filename || previewEntry.doc.title}
                    className={pStyles.previewImg}
                    onError={() =>
                      setFailedPreviewIds((prev) => ({ ...prev, [previewEntry.doc.id]: true }))
                    }
                  />
                ) : previewKind === "pdf" && previewImageUrl && !previewImgFailed ? (
                  <img
                    key={previewEntry.doc.id}
                    src={previewImageUrl}
                    alt={`Aperçu de la page 1 de ${previewEntry.doc.filename || previewEntry.doc.title}`}
                    className={pStyles.previewImg}
                    onError={() =>
                      setFailedPreviewIds((prev) => ({ ...prev, [previewEntry.doc.id]: true }))
                    }
                  />
                ) : previewKind === "youtube" && previewYtId ? (
                  <img
                    src={`https://i.ytimg.com/vi/${encodeURIComponent(previewYtId)}/hqdefault.jpg`}
                    alt={previewEntry.doc.title}
                    className={pStyles.previewYoutubeImg}
                  />
                ) : (
                  <div className={pStyles.previewFallback}>
                    {renderKindIcon(previewKind, previewEntry.doc.doc_kind)}
                    <span>{kindLabel(previewKind)} · Aperçu du texte ci-dessous</span>
                  </div>
                )}
              </div>

              <div className={pStyles.previewExcerptBox}>
                <span className={pStyles.previewExcerptLabel}>Extrait OCR / Contenu</span>
                <p className={pStyles.previewExcerptText}>
                  {buildCleanExcerpt(previewEntry.doc.markdown_content)}
                </p>
              </div>
            </aside>
          )}
        </div>

        <div className={pStyles.footerRow}>
          <label className={pStyles.regenToggle}>
            <input
              type="checkbox"
              checked={regenerate}
              disabled={saving}
              onChange={(ev) => setRegenerate(ev.target.checked)}
            />
            <Sparkles size={14} aria-hidden="true" style={{ color: "var(--accent-primary)" }} />
            <span>Régénérer automatiquement le cours illustré HTML &amp; le condensé IA</span>
          </label>

          <div className={pStyles.footerActions}>
            <button type="button" className={styles.btnGhost} onClick={onClose} disabled={saving}>
              Annuler
            </button>
            <button
              type="button"
              className={styles.btnPrimary}
              disabled={saving}
              onClick={() => void handleSubmit()}
            >
              {saving && <Loader2 size={14} className={styles.spinIcon} aria-hidden="true" />}
              {saving
                ? "Enregistrement…"
                : regenerate
                  ? "Enregistrer et régénérer"
                  : "Enregistrer l'ordre"}
            </button>
          </div>
        </div>
      </div>
    </AccessibleDialog>
  );
}
