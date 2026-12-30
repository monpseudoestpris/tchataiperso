"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  FileAudio,
  FileCode2,
  FileText,
  Globe,
  Image as ImageIcon,
  Layers,
  MoveHorizontal,
  Play,
  ScanText,
  Sparkles,
  Star,
  Trash2,
  Video,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  type CourseDocumentRecord,
  type ReorderCourseDocumentItem,
  countOcrWords,
  getDocumentImportance,
  parseTranscriptTimestamps,
  pickEvenlySpaced,
  resolveSwipeDirection,
} from "@/lib/flashback/courseDocuments";
import { extractYoutubeVideoId } from "@/lib/flashback/ingestionApi";
import { SyncedLectureAudioPlayer } from "./AudioRecorderPanel";
import { CourseDocumentsOrderPanel } from "./CourseDocumentsOrderPanel";
import { VideoChapterExportButton } from "./VideoChapterExportButton";
import { RichMarkdownMath } from "./RichMarkdownMath";
import carouselStyles from "./OriginalSourceViewer.module.css";
import styles from "./StudioShell.module.css";

export type ViewerMediaKind = "youtube" | "pdf" | "image" | "audio" | "markdown_doc" | "other";
export type OcrDisplayMode = "doc" | "ocr" | "split";

function supportsOcrToggle(kind: ViewerMediaKind): boolean {
  return kind === "pdf" || kind === "image" || kind === "other";
}

export function inferDocViewerKind(doc: CourseDocumentRecord): ViewerMediaKind {
  if (doc.doc_kind === "generated_section" || doc.doc_kind === "manual_note") {
    return "markdown_doc";
  }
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
  if (
    mime.startsWith("audio/") ||
    doc.source_kind === "audio" ||
    /\.(webm|mp3|wav|m4a|ogg|flac)$/.test(name)
  ) {
    return "audio";
  }
  if (mime === "application/pdf" || doc.source_kind === "pdf" || name.endsWith(".pdf")) {
    return "pdf";
  }
  if (
    !doc.source_id ||
    mime === "text/uri-list" ||
    mime === "application/msword" ||
    mime === "application/rtf" ||
    mime === "text/rtf" ||
    doc.source_kind === "docx" ||
    doc.source_kind === "pptx" ||
    doc.source_kind === "web_url" ||
    /\.(doc|docx|rtf|pptx|md|txt)$/.test(name)
  ) {
    return "markdown_doc";
  }
  if (!mime && !name) {
    return "pdf";
  }
  return "other";
}

function renderMediaKindIcon(kind: ViewerMediaKind, docKind: string) {
  if (docKind === "generated_section") {
    return <Sparkles size={14} strokeWidth={1.8} aria-hidden="true" />;
  }
  switch (kind) {
    case "youtube":
      return <Video size={14} strokeWidth={1.8} aria-hidden="true" />;
    case "audio":
      return <FileAudio size={14} strokeWidth={1.8} aria-hidden="true" />;
    case "image":
      return <ImageIcon size={14} strokeWidth={1.8} aria-hidden="true" />;
    default:
      return <FileText size={14} strokeWidth={1.8} aria-hidden="true" />;
  }
}

export function OriginalSourceViewer({
  courseId,
  sourceId,
  sourceMimeType,
  sourceFilename,
  documents,
  fallbackOcrMarkdown,
  compact = false,
  focusedIndex,
  onChangeFocusedIndex,
  insertMenuSlot,
  onDeleteDocument,
  onReorderDocuments,
}: {
  courseId: string;
  sourceId: string | null;
  sourceMimeType?: string | null;
  sourceFilename?: string | null;
  documents?: CourseDocumentRecord[];
  fallbackOcrMarkdown?: string;
  compact?: boolean;
  focusedIndex?: number;
  onChangeFocusedIndex?: (idx: number) => void;
  insertMenuSlot?: React.ReactNode;
  onDeleteDocument?: (docId: string) => void;
  onReorderDocuments?: (items: ReorderCourseDocumentItem[], regenerate: boolean) => Promise<void> | void;
}) {
  const [internalNav, setInternalNav] = useState<{ courseScope: string; index: number }>({
    courseScope: courseId,
    index: 0,
  });
  const internalIndex = internalNav.courseScope === courseId ? internalNav.index : 0;
  const activeIndex = focusedIndex !== undefined ? focusedIndex : internalIndex;

  const zoomScope = `${courseId}:${activeIndex}`;
  const [zoomState, setZoomState] = useState<{ scope: string; value: number }>({
    scope: zoomScope,
    value: 100,
  });
  const imageZoom = zoomState.scope === zoomScope ? zoomState.value : 100;
  const updateImageZoom = (next: number | ((prev: number) => number)) => {
    setZoomState((prev) => {
      const current = prev.scope === zoomScope ? prev.value : 100;
      const value = typeof next === "function" ? next(current) : next;
      return { scope: zoomScope, value };
    });
  };

  const [dragOffsetX, setDragOffsetX] = useState<number>(0);
  const [playingYoutubeByDoc, setPlayingYoutubeByDoc] = useState<Record<string, boolean>>({});
  const [ytStartSecondsByDoc, setYtStartSecondsByDoc] = useState<Record<string, number>>({});
  const [ocrModeByDoc, setOcrModeByDoc] = useState<Record<string, OcrDisplayMode>>({});
  const [ocrRawByDoc, setOcrRawByDoc] = useState<Record<string, boolean>>({});
  const [stackedOcrOpenByDoc, setStackedOcrOpenByDoc] = useState<Record<string, boolean>>({});
  const [copiedOcrDocId, setCopiedOcrDocId] = useState<string | null>(null);
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);

  const setActiveIndex = (next: number | ((prev: number) => number)) => {
    const resolved = typeof next === "function" ? next(activeIndex) : next;
    if (onChangeFocusedIndex) {
      onChangeFocusedIndex(resolved);
    } else {
      setInternalNav({ courseScope: courseId, index: resolved });
    }
  };

  const slides: CourseDocumentRecord[] = useMemo(() => {
    if (documents && documents.length > 0) {
      return [...documents].sort((a, b) => a.position - b.position);
    }
    if (sourceId) {
      return [
        {
          id: `legacy-${sourceId}`,
          position: 0,
          doc_kind: "imported_source",
          title: sourceFilename || "Document source original",
          source_id: sourceId,
          raw_url: `/api/flashback/vault/sources/${sourceId}/raw`,
          mime_type: sourceMimeType ?? null,
          filename: sourceFilename ?? null,
          markdown_content: fallbackOcrMarkdown ?? "",
          created_at: "",
        },
      ];
    }
    return [];
  }, [documents, sourceId, sourceMimeType, sourceFilename, fallbackOcrMarkdown]);

  const showAllStacked = activeIndex === -1 && slides.length > 1;
  const safeIndex =
    slides.length === 0 ? 0 : activeIndex < 0 ? 0 : Math.min(activeIndex, slides.length - 1);

  if (slides.length === 0) {
    return (
      <div
        style={{
          padding: "1.5rem",
          borderRadius: "var(--radius-md)",
          border: "1px dashed var(--border-subtle)",
          backgroundColor: "var(--bg-canvas)",
          color: "var(--ink-secondary)",
        }}
      >
        <p style={{ margin: 0 }}>
          Ce cours a été rédigé directement dans l&apos;éditeur (aucun fichier PDF, image, audio ou
          vidéo YouTube rattaché).
        </p>
      </div>
    );
  }

  const currentDoc = slides[safeIndex];
  if (!currentDoc) {
    return null;
  }
  const currentKind = inferDocViewerKind(currentDoc);
  const currentSupportsOcr = supportsOcrToggle(currentKind);
  const currentOcrMode: OcrDisplayMode = currentSupportsOcr
    ? (() => {
        const stored = ocrModeByDoc[currentDoc.id] ?? "doc";
        return compact && stored === "split" ? "ocr" : stored;
      })()
    : "doc";
  const currentOcrWords = countOcrWords(currentDoc.markdown_content);
  const currentRawUrl = currentDoc.source_id
    ? `/api/flashback/vault/sources/${currentDoc.source_id}/raw`
    : null;
  const frameHeight = compact ? "64vh" : "70vh";

  async function handleCopyOcr(doc: CourseDocumentRecord) {
    const text = (doc.markdown_content ?? "").trim();
    if (!text) {
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopiedOcrDocId(doc.id);
      window.setTimeout(() => {
        setCopiedOcrDocId((prev) => (prev === doc.id ? null : prev));
      }, 1800);
    } catch {
      // Silencieux si le navigateur refuse l'accès presse-papiers
    }
  }

  function renderImportanceBadge(doc: CourseDocumentRecord) {
    const imp = getDocumentImportance(doc);
    if (imp === "primary") {
      return (
        <span className={carouselStyles.importanceBadgePrimary} title="Document principal (prioritaire)">
          <Star size={10} aria-hidden="true" />
          Principal
        </span>
      );
    }
    if (imp === "secondary") {
      return (
        <span className={carouselStyles.importanceBadgeSecondary} title="Document complémentaire">
          Complément
        </span>
      );
    }
    return null;
  }

  function renderOcrPanel(doc: CourseDocumentRecord) {
    const ocrText = (doc.markdown_content ?? "").trim();
    const wordCount = countOcrWords(ocrText);
    const showRaw = Boolean(ocrRawByDoc[doc.id]);
    const isCopied = copiedOcrDocId === doc.id;

    return (
      <div className={carouselStyles.ocrPanel} aria-label={`OCR généré de ${doc.filename || doc.title}`}>
        <div className={carouselStyles.ocrPanelHeader}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", fontSize: "0.84rem", fontWeight: 700 }}>
            <ScanText size={14} aria-hidden="true" />
            <span>OCR généré</span>
            <span className="tabular-nums" style={{ fontSize: "0.75rem", fontWeight: 500, color: "var(--ink-muted)" }}>
              {wordCount > 0 ? `${wordCount.toLocaleString("fr-FR")} mots` : "Vide"}
            </span>
          </span>
          <div style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", flexWrap: "wrap" }}>
            <button
              type="button"
              className={styles.btnGhost}
              style={{ fontSize: "0.75rem", padding: "0.2rem 0.5rem" }}
              onClick={() =>
                setOcrRawByDoc((prev) => ({ ...prev, [doc.id]: !prev[doc.id] }))
              }
            >
              <FileCode2 size={12} aria-hidden="true" />
              {showRaw ? "Rendu formaté" : "Texte brut"}
            </button>
            <button
              type="button"
              className={styles.btnSecondary}
              style={{ fontSize: "0.75rem", padding: "0.2rem 0.55rem" }}
              disabled={!ocrText}
              onClick={() => void handleCopyOcr(doc)}
            >
              {isCopied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
              {isCopied ? "Copié" : "Copier"}
            </button>
          </div>
        </div>
        <div className={carouselStyles.ocrPanelBody}>
          {!ocrText ? (
            <p className={carouselStyles.ocrEmptyState}>
              Aucun texte OCR extrait pour ce document.
            </p>
          ) : showRaw ? (
            <pre className={carouselStyles.ocrRawPre}>{ocrText}</pre>
          ) : (
            <RichMarkdownMath markdown={ocrText} compact />
          )}
        </div>
      </div>
    );
  }

  function goPrev() {
    setActiveIndex((idx) => (idx <= 0 ? slides.length - 1 : idx - 1));
    updateImageZoom(100);
  }

  function goNext() {
    setActiveIndex((idx) => (idx < 0 || idx >= slides.length - 1 ? 0 : idx + 1));
    updateImageZoom(100);
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (showAllStacked || slides.length <= 1 || (e.pointerType === "mouse" && e.button !== 0)) {
      return;
    }
    pointerStartRef.current = { x: e.clientX, y: e.clientY };
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (showAllStacked || !pointerStartRef.current || slides.length <= 1) {
      return;
    }
    const dx = e.clientX - pointerStartRef.current.x;
    const dy = e.clientY - pointerStartRef.current.y;
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 10) {
      setDragOffsetX(Math.max(-64, Math.min(64, dx * 0.35)));
    }
  }

  function handlePointerEnd(e: React.PointerEvent<HTMLDivElement>) {
    if (!pointerStartRef.current) {
      return;
    }
    const dx = e.clientX - pointerStartRef.current.x;
    const dy = e.clientY - pointerStartRef.current.y;
    pointerStartRef.current = null;
    setDragOffsetX(0);
    const dir = resolveSwipeDirection(dx, dy);
    if (dir === "next") {
      goNext();
    } else if (dir === "prev") {
      goPrev();
    }
  }

  function renderSingleDocumentBody(doc: CourseDocumentRecord, idxForLabel: number) {
    const kind = inferDocViewerKind(doc);
    const rawUrl = doc.source_id ? `/api/flashback/vault/sources/${doc.source_id}/raw` : null;

    if (kind === "youtube") {
      const metaYtId =
        typeof doc.section_meta?.youtube_video_id === "string"
          ? doc.section_meta.youtube_video_id
          : typeof doc.section_meta?.youtube_url === "string"
            ? doc.section_meta.youtube_url
            : null;
      const ytId = extractYoutubeVideoId(metaYtId || doc.filename || doc.title);
      const watchHref =
        typeof doc.section_meta?.youtube_url === "string"
          ? doc.section_meta.youtube_url
          : ytId
            ? `https://www.youtube.com/watch?v=${ytId}`
            : null;
      const isPlaying = Boolean(playingYoutubeByDoc[doc.id]) || showAllStacked;
      const startSec = ytStartSecondsByDoc[doc.id] ?? 0;
      const timestamps = pickEvenlySpaced(parseTranscriptTimestamps(doc.markdown_content || ""), 24);

      return (
        <div>
          {ytId &&
            (isPlaying ? (
              <div>
                {slides.length > 1 && !showAllStacked && (
                  <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "0.4rem" }}>
                    <button
                      type="button"
                      className={styles.btnGhost}
                      style={{ fontSize: "0.78rem", padding: "0.25rem 0.6rem" }}
                      onClick={() =>
                        setPlayingYoutubeByDoc((prev) => ({ ...prev, [doc.id]: false }))
                      }
                    >
                      <MoveHorizontal size={13} aria-hidden="true" />
                      Revenir à l&apos;aperçu glissable
                    </button>
                  </div>
                )}
                <iframe
                  key={`${doc.id}-${ytId}-${startSec}`}
                  src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(ytId)}?${
                    startSec > 0 ? `start=${startSec}&autoplay=1` : "autoplay=1"
                  }`}
                  title={doc.title || doc.filename || "Vidéo YouTube"}
                  className={carouselStyles.youtubeIframe}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              </div>
            ) : (
              <div className={carouselStyles.youtubePosterStage}>
                <img
                  src={`https://i.ytimg.com/vi/${encodeURIComponent(ytId)}/hqdefault.jpg`}
                  alt={doc.title}
                  draggable={false}
                  className={carouselStyles.youtubePosterImg}
                />
                <div className={carouselStyles.youtubeOverlay} />
                <button
                  type="button"
                  className={carouselStyles.youtubePlayBtn}
                  onClick={() =>
                    setPlayingYoutubeByDoc((prev) => ({ ...prev, [doc.id]: true }))
                  }
                >
                  <Play size={22} fill="currentColor" aria-hidden="true" />
                  <span>Lire la vidéo</span>
                </button>
                <div className={carouselStyles.youtubeBottomBar}>
                  <span>
                    {slides.length > 1
                      ? `Vidéo ${idxForLabel + 1}/${slides.length} · Glisse pour changer`
                      : "Vidéo YouTube · Transcript extrait"}
                  </span>
                  {watchHref && (
                    <a
                      href={watchHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "#ffffff", display: "inline-flex", alignItems: "center", gap: 4 }}
                    >
                      <Globe size={12} aria-hidden="true" />
                      Ouvrir sur YouTube
                    </a>
                  )}
                </div>
              </div>
            ))}

          <div className={carouselStyles.transcriptSection}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
              <strong style={{ fontSize: "0.88rem" }}>
                Transcript horodaté de la vidéo
              </strong>
              <span style={{ display: "inline-flex", alignItems: "flex-start", gap: "0.4rem", flexWrap: "wrap" }}>
                {ytId && timestamps.length > 0 && (
                  <VideoChapterExportButton
                    docId={doc.id}
                    videoId={ytId}
                    title={doc.title || doc.filename || "Vidéo"}
                  />
                )}
                {watchHref && (
                  <a
                    href={watchHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles.btnGhost}
                    style={{ fontSize: "0.78rem", padding: "0.22rem 0.55rem" }}
                  >
                    <ExternalLink size={12} aria-hidden="true" />
                    YouTube
                  </a>
                )}
              </span>
            </div>

            {timestamps.length > 0 && (
              <div className={carouselStyles.timestampPills} aria-label="Repères temporels cliquables">
                {timestamps.map((entry, tIdx) => (
                  <button
                    key={`${doc.id}-ts-${entry.seconds}-${tIdx}`}
                    type="button"
                    className={carouselStyles.timestampBtn}
                    title={entry.text.slice(0, 140)}
                    onClick={() => {
                      setYtStartSecondsByDoc((prev) => ({ ...prev, [doc.id]: entry.seconds }));
                      setPlayingYoutubeByDoc((prev) => ({ ...prev, [doc.id]: true }));
                    }}
                  >
                    <Play size={11} aria-hidden="true" />
                    {entry.label}
                  </button>
                ))}
              </div>
            )}

            <RichMarkdownMath
              markdown={doc.markdown_content || "Transcript en cours de traitement."}
              compact
            />
          </div>
        </div>
      );
    }

    if (kind === "audio" && rawUrl) {
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.9rem" }}>
          <SyncedLectureAudioPlayer
            courseId={courseId}
            rawAudioUrl={rawUrl}
            sourceId={doc.source_id}
          />
          {doc.markdown_content && (
            <div className={carouselStyles.transcriptSection}>
              <strong style={{ fontSize: "0.88rem" }}>
                Transcription du fichier audio ({doc.filename || doc.title})
              </strong>
              <RichMarkdownMath markdown={doc.markdown_content} compact />
            </div>
          )}
        </div>
      );
    }

    if (kind === "image" && rawUrl) {
      return (
        <div
          style={{
            maxHeight: frameHeight,
            overflow: "auto",
            padding: "1rem",
            borderRadius: "var(--radius-md)",
            border: "1px solid var(--border-subtle)",
            backgroundColor: "var(--bg-canvas)",
            display: "flex",
            justifyContent: "center",
          }}
        >
          <img
            src={rawUrl}
            alt={doc.filename || doc.title || "Document original"}
            style={{
              width: `${imageZoom}%`,
              maxWidth: "none",
              height: "auto",
              borderRadius: "var(--radius-sm)",
              objectFit: "contain",
              backgroundColor: "#ffffff",
            }}
          />
        </div>
      );
    }

    if (kind === "pdf" && rawUrl) {
      return (
        <object
          data={`${rawUrl}#view=FitH`}
          type="application/pdf"
          aria-label={doc.filename || doc.title || "Document PDF original"}
          style={{
            width: "100%",
            height: frameHeight,
            minHeight: compact ? "460px" : "560px",
            borderRadius: "var(--radius-md)",
            border: "1px solid var(--border-subtle)",
            backgroundColor: "var(--bg-canvas)",
          }}
        >
          <iframe
            src={rawUrl}
            title={doc.filename || doc.title || "Document original"}
            style={{
              width: "100%",
              height: frameHeight,
              minHeight: compact ? "460px" : "560px",
              border: "none",
              borderRadius: "var(--radius-md)",
            }}
          />
        </object>
      );
    }

    if (kind === "markdown_doc") {
      return (
        <div className={carouselStyles.generatedDocBox}>
          {rawUrl && (
            <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "0.65rem" }}>
              <a
                href={rawUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.btnSecondary}
                style={{ fontSize: "0.78rem", padding: "0.28rem 0.65rem" }}
              >
                <Download size={13} strokeWidth={1.8} aria-hidden="true" />
                Télécharger l&apos;original ({doc.filename || "fichier"})
              </a>
            </div>
          )}
          <RichMarkdownMath
            markdown={doc.markdown_content || "Contenu extrait vide."}
            title={doc.title}
            compact
          />
        </div>
      );
    }

    return (
      <div
        style={{
          padding: "1.35rem",
          borderRadius: "var(--radius-md)",
          border: "1px solid var(--border-subtle)",
          backgroundColor: "var(--bg-canvas)",
          color: "var(--ink-secondary)",
        }}
      >
        <p style={{ marginTop: 0 }}>
          Ce format de fichier (<code>{doc.mime_type || "binaire"}</code>) ne dispose pas de
          visionneuse native dans le navigateur. Utilise le bouton « Ouvrir en plein écran »
          ci-dessus pour le consulter ou le télécharger.
        </p>
      </div>
    );
  }

  return (
    <div
      className={carouselStyles.carouselRoot}
      aria-label="Visionneuse des documents du cours"
    >
      <div className={carouselStyles.carouselHeader}>
        <span className={carouselStyles.docMeta}>
          {showAllStacked ? (
            <Layers size={15} strokeWidth={1.8} aria-hidden="true" />
          ) : (
            renderMediaKindIcon(currentKind, currentDoc.doc_kind)
          )}
          <span className={styles.truncateLabel}>
            {showAllStacked
              ? `Toutes les ressources du cours (${slides.length})`
              : currentDoc.filename || currentDoc.title || "Document du cours"}
          </span>
          {slides.length > 1 && !showAllStacked && (
            <span className={carouselStyles.counterBadge}>
              {safeIndex + 1} / {slides.length}
            </span>
          )}
        </span>

        <div className={carouselStyles.navGroup}>
          {slides.length > 1 && !showAllStacked && (
            <>
              <button
                type="button"
                className={carouselStyles.navBtn}
                onClick={goPrev}
                aria-label="Document précédent"
              >
                <ChevronLeft size={16} strokeWidth={2} />
              </button>
              <button
                type="button"
                className={carouselStyles.navBtn}
                onClick={goNext}
                aria-label="Document suivant"
              >
                <ChevronRight size={16} strokeWidth={2} />
              </button>
            </>
          )}

          {!showAllStacked && currentSupportsOcr && (
            <div
              className={carouselStyles.ocrSwitchGroup}
              role="group"
              aria-label="Mode d'affichage du document et de son OCR"
            >
              <button
                type="button"
                aria-pressed={currentOcrMode === "doc"}
                className={`${carouselStyles.ocrSwitchBtn} ${
                  currentOcrMode === "doc" ? carouselStyles.ocrSwitchBtnActive : ""
                }`}
                onClick={() =>
                  setOcrModeByDoc((prev) => ({ ...prev, [currentDoc.id]: "doc" }))
                }
              >
                <FileText size={12} aria-hidden="true" />
                Document
              </button>
              <button
                type="button"
                aria-pressed={currentOcrMode === "ocr"}
                className={`${carouselStyles.ocrSwitchBtn} ${
                  currentOcrMode === "ocr" ? carouselStyles.ocrSwitchBtnActive : ""
                }`}
                onClick={() =>
                  setOcrModeByDoc((prev) => ({ ...prev, [currentDoc.id]: "ocr" }))
                }
                title="Voir le texte OCR généré pour ce document"
              >
                <ScanText size={12} aria-hidden="true" />
                <span>
                  OCR{currentOcrWords > 0 ? ` (${currentOcrWords.toLocaleString("fr-FR")})` : ""}
                </span>
              </button>
              {!compact && (
                <button
                  type="button"
                  aria-pressed={currentOcrMode === "split"}
                  className={`${carouselStyles.ocrSwitchBtn} ${
                    currentOcrMode === "split" ? carouselStyles.ocrSwitchBtnActive : ""
                  }`}
                  onClick={() =>
                    setOcrModeByDoc((prev) => ({ ...prev, [currentDoc.id]: "split" }))
                  }
                  title="Comparer le document original et son OCR côte à côte"
                >
                  <Columns2 size={12} aria-hidden="true" />
                  Côte à côte
                </button>
              )}
            </div>
          )}

          {!showAllStacked && currentKind === "image" && currentOcrMode !== "ocr" && (
            <>
              <button
                type="button"
                className={styles.btnGhost}
                onClick={() => updateImageZoom((z) => Math.max(50, z - 25))}
                aria-label="Dézoomer l'image"
              >
                <ZoomOut size={14} strokeWidth={1.75} />
              </button>
              <span className="tabular-nums" style={{ fontSize: "0.82rem", color: "var(--ink-muted)" }}>
                {imageZoom}%
              </span>
              <button
                type="button"
                className={styles.btnGhost}
                onClick={() => updateImageZoom((z) => Math.min(250, z + 25))}
                aria-label="Zoomer l'image"
              >
                <ZoomIn size={14} strokeWidth={1.75} />
              </button>
            </>
          )}

          {!showAllStacked && currentRawUrl && currentKind !== "youtube" && (
            <a
              href={currentRawUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.btnSecondary}
            >
              <ExternalLink size={14} strokeWidth={1.75} aria-hidden="true" />
              Ouvrir en plein écran
            </a>
          )}

          {!showAllStacked &&
            slides.length > 1 &&
            onDeleteDocument &&
            !currentDoc.id.startsWith("legacy-") && (
              <button
                type="button"
                className={styles.btnGhost}
                onClick={() => onDeleteDocument(currentDoc.id)}
                title="Retirer ce document du cours (recompile le cours)"
                aria-label={`Retirer le document ${currentDoc.title}`}
              >
                <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}
        </div>
      </div>

      {(slides.length > 1 || insertMenuSlot) && (
        <div className={carouselStyles.pillsBar}>
          <div className={carouselStyles.pillsRow} role="tablist" aria-label="Sélectionner un document">
            {slides.length > 1 && (
              <button
                type="button"
                role="tab"
                aria-selected={showAllStacked}
                className={`${carouselStyles.docPill} ${
                  showAllStacked ? carouselStyles.docPillActive : ""
                }`}
                onClick={() => setActiveIndex(-1)}
              >
                <Layers size={13} strokeWidth={1.8} aria-hidden="true" />
                <span>Tous ({slides.length})</span>
              </button>
            )}
            {slides.map((doc, idx) => {
              const docMediaKind = inferDocViewerKind(doc);
              return (
                <button
                  key={doc.id}
                  type="button"
                  role="tab"
                  aria-selected={!showAllStacked && idx === safeIndex}
                  className={`${carouselStyles.docPill} ${
                    !showAllStacked && idx === safeIndex ? carouselStyles.docPillActive : ""
                  }`}
                  onClick={() => {
                    setActiveIndex(idx);
                    updateImageZoom(100);
                  }}
                >
                  {renderMediaKindIcon(docMediaKind, doc.doc_kind)}
                  <span className="tabular-nums">{idx + 1}.</span>
                  <span>{doc.filename || doc.title}</span>
                  {renderImportanceBadge(doc)}
                </button>
              );
            })}
          </div>
          {slides.length > 1 && onReorderDocuments && !slides.some((d) => d.id.startsWith("legacy-")) && (
            <button
              type="button"
              className={styles.btnSecondary}
              style={{ fontSize: "0.78rem", padding: "0.28rem 0.65rem", flexShrink: 0 }}
              onClick={() => setOrderModalOpen(true)}
              title="Classer les documents par ordre et niveau d'importance"
            >
              <ArrowUpDown size={13} strokeWidth={1.85} aria-hidden="true" />
              <span>Classer / Importance</span>
            </button>
          )}
          {insertMenuSlot}
        </div>
      )}

      {showAllStacked ? (
        <div className={carouselStyles.stackedDocsList}>
          {slides.map((doc, idx) => {
            const docMediaKind = inferDocViewerKind(doc);
            return (
              <section key={doc.id} className={carouselStyles.stackedDocCard}>
                <div className={carouselStyles.stackedDocCardHeader}>
                  <span className={carouselStyles.docMeta}>
                    {renderMediaKindIcon(docMediaKind, doc.doc_kind)}
                    <span>
                      {idx + 1}. {doc.filename || doc.title}
                    </span>
                    {renderImportanceBadge(doc)}
                  </span>
                  <div style={{ display: "inline-flex", gap: "0.35rem", flexWrap: "wrap" }}>
                    {supportsOcrToggle(docMediaKind) && (
                      <button
                        type="button"
                        className={stackedOcrOpenByDoc[doc.id] ? styles.btnSecondary : styles.btnGhost}
                        style={{ fontSize: "0.78rem", padding: "0.22rem 0.55rem" }}
                        aria-expanded={Boolean(stackedOcrOpenByDoc[doc.id])}
                        onClick={() =>
                          setStackedOcrOpenByDoc((prev) => ({ ...prev, [doc.id]: !prev[doc.id] }))
                        }
                      >
                        <ScanText size={12} aria-hidden="true" />
                        {stackedOcrOpenByDoc[doc.id] ? "Masquer l'OCR" : "Voir l'OCR"}
                      </button>
                    )}
                    <button
                      type="button"
                      className={styles.btnGhost}
                      style={{ fontSize: "0.78rem", padding: "0.22rem 0.55rem" }}
                      onClick={() => setActiveIndex(idx)}
                    >
                      Focus seul
                    </button>
                    {slides.length > 1 &&
                      onDeleteDocument &&
                      !doc.id.startsWith("legacy-") && (
                        <button
                          type="button"
                          className={styles.btnGhost}
                          onClick={() => onDeleteDocument(doc.id)}
                          aria-label={`Retirer le document ${doc.title}`}
                        >
                          <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
                        </button>
                      )}
                  </div>
                </div>
                {renderSingleDocumentBody(doc, idx)}
                {supportsOcrToggle(docMediaKind) && stackedOcrOpenByDoc[doc.id] && renderOcrPanel(doc)}
              </section>
            );
          })}
        </div>
      ) : (
        <div
          className={carouselStyles.swipeViewport}
          style={dragOffsetX !== 0 ? { transform: `translateX(${dragOffsetX}px)` } : undefined}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
        >
          {slides.length > 1 && (currentKind === "pdf" || currentKind === "youtube") && (
            <>
              <div className={carouselStyles.swipeEdgeLeft} aria-hidden="true" />
              <div className={carouselStyles.swipeEdgeRight} aria-hidden="true" />
            </>
          )}
          {currentSupportsOcr && currentOcrMode === "ocr" ? (
            renderOcrPanel(currentDoc)
          ) : currentSupportsOcr && currentOcrMode === "split" ? (
            <div className={carouselStyles.ocrSplitGrid}>
              <div style={{ minWidth: 0 }}>{renderSingleDocumentBody(currentDoc, safeIndex)}</div>
              {renderOcrPanel(currentDoc)}
            </div>
          ) : (
            renderSingleDocumentBody(currentDoc, safeIndex)
          )}
        </div>
      )}

      {orderModalOpen && onReorderDocuments && (
        <CourseDocumentsOrderPanel
          documents={slides}
          onSave={onReorderDocuments}
          onClose={() => setOrderModalOpen(false)}
        />
      )}

      {slides.length > 1 && !showAllStacked && (
        <p className={carouselStyles.swipeHint}>
          Glisse horizontalement (swipe) ou clique sur les onglets numérotés / « Tous » pour
          consulter chaque document, audio ou vidéo YouTube séparément dans ce cours.
        </p>
      )}
    </div>
  );
}
