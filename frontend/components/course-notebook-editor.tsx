"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Bold,
  BookOpen,
  Calendar,
  Check,
  Clock,
  Code,
  Columns,
  Download,
  Edit3,
  Eye,
  FileText,
  GraduationCap,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  LoaderCircle,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  Plus,
  Quote,
  RotateCcw,
  Save,
  Sigma,
  Sparkles,
  StickyNote,
  Trash2,
  Underline,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { MathMarkdown } from "@/components/math-markdown";
import {
  deleteCourseDocument,
  patchCourseDocument,
  reocrCourseDocument,
  restoreCourseDocument,
  updateCourse,
  uploadCourseDocument,
  type CourseBlock,
  type CourseDetail,
  type CourseDocumentItem,
} from "@/lib/courses-api";
import { getThemeTone, type ThemeTone } from "@/lib/course-theme-cloud";
import styles from "./course-studio-modal.module.css";

const CANVAS_TONE_CLASS: Record<ThemeTone, string> = {
  stem: styles.courseCanvasStem,
  humanities: styles.courseCanvasHumanities,
  economics: styles.courseCanvasEconomics,
  science: styles.courseCanvasScience,
  arts: styles.courseCanvasArts,
  neutral: styles.courseCanvasNeutral,
};

interface CourseNotebookEditorProps {
  course: CourseDetail;
  documents: CourseDocumentItem[];
  onUpdated: () => Promise<void>;
}

export function CourseNotebookEditor({
  course,
  documents,
  onUpdated,
}: CourseNotebookEditorProps) {
  const [blocks, setBlocks] = useState<CourseBlock[]>(course.blocks || []);
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);
  const [editorPreviewMode, setEditorPreviewMode] = useState<"split" | "edit" | "preview">("split");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [reocrDocId, setReocrDocId] = useState<string | null>(null);
  const [ocrMode, setOcrMode] = useState<"auto" | "mistral" | "google_vertex">("auto");
  const [docViewTab, setDocViewTab] = useState<Record<string, "preview" | "ocr" | "split">>({});
  const [docHeightExpanded, setDocHeightExpanded] = useState<Record<string, boolean>>({});
  const [docImageZoom, setDocImageZoom] = useState<Record<string, number>>({});
  const [fullscreenDocId, setFullscreenDocId] = useState<string | null>(null);
  const [fullscreenMode, setFullscreenMode] = useState<"preview" | "ocr" | "split">("split");
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const textareaRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});

  const docsById = new Map<string, CourseDocumentItem>();
  for (const d of documents) docsById.set(d.id, d);
  const activeDocs = documents.filter((d) => !d.is_deleted);
  const deletedDocs = documents.filter((d) => d.is_deleted);
  const fullscreenDoc = fullscreenDocId ? docsById.get(fullscreenDocId) ?? null : null;

  useEffect(() => {
    if (!fullscreenDocId) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        setFullscreenDocId(null);
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [fullscreenDocId]);

  function applyRichFormat(
    blockId: string,
    kind:
      | "bold"
      | "italic"
      | "underline"
      | "h2"
      | "h3"
      | "ul"
      | "ol"
      | "quote"
      | "tip"
      | "math"
      | "code",
  ) {
    const el = textareaRefs.current[blockId];
    const blk = blocks.find((b) => b.id === blockId);
    if (!blk) return;
    const text = blk.content_markdown || "";
    const start = el ? el.selectionStart : text.length;
    const end = el ? el.selectionEnd : text.length;
    const selected = text.slice(start, end);

    let replacement = "";
    let cursorOffset = 0;

    switch (kind) {
      case "bold": {
        const inner = selected || "texte en gras";
        replacement = `**${inner}**`;
        cursorOffset = selected ? replacement.length : 2 + inner.length;
        break;
      }
      case "italic": {
        const inner = selected || "texte en italique";
        replacement = `*${inner}*`;
        cursorOffset = selected ? replacement.length : 1 + inner.length;
        break;
      }
      case "underline": {
        const inner = selected || "texte souligné";
        replacement = `<u>${inner}</u>`;
        cursorOffset = replacement.length;
        break;
      }
      case "h2": {
        const inner = selected || "Titre de section";
        replacement = `\n## ${inner}\n`;
        cursorOffset = replacement.length;
        break;
      }
      case "h3": {
        const inner = selected || "Sous-titre";
        replacement = `\n### ${inner}\n`;
        cursorOffset = replacement.length;
        break;
      }
      case "ul": {
        const lines = (selected || "Élément de liste").split("\n");
        replacement = `\n${lines.map((l) => `- ${l}`).join("\n")}\n`;
        cursorOffset = replacement.length;
        break;
      }
      case "ol": {
        const lines = (selected || "Première étape").split("\n");
        replacement = `\n${lines.map((l, i) => `${i + 1}. ${l}`).join("\n")}\n`;
        cursorOffset = replacement.length;
        break;
      }
      case "quote": {
        const inner = selected || "Définition ou propriété importante à retenir";
        replacement = `\n> ${inner}\n`;
        cursorOffset = replacement.length;
        break;
      }
      case "tip": {
        const inner = selected || "Astuce ou piège classique à vérifier en contrôle !";
        replacement = `\n> **Astuce de contrôle :** ${inner}\n`;
        cursorOffset = replacement.length;
        break;
      }
      case "math": {
        const inner = selected || "\\overrightarrow{AB} = \\overrightarrow{CD}";
        replacement = `$${inner}$`;
        cursorOffset = replacement.length - 1;
        break;
      }
      case "code": {
        const inner = selected || "formule / code";
        replacement = `\`${inner}\``;
        cursorOffset = replacement.length;
        break;
      }
    }

    const nextContent = text.slice(0, start) + replacement + text.slice(end);
    setBlocks((prev) =>
      prev.map((item) => (item.id === blockId ? { ...item, content_markdown: nextContent } : item)),
    );

    requestAnimationFrame(() => {
      const targetEl = textareaRefs.current[blockId];
      if (targetEl) {
        targetEl.focus();
        const pos = start + cursorOffset;
        targetEl.setSelectionRange(pos, pos);
      }
    });
  }

  async function persistBlocks(nextBlocks: CourseBlock[]) {
    setBlocks(nextBlocks);
    setSaving(true);
    setError(null);
    try {
      await updateCourse(course.id, { blocks: nextBlocks });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1800);
      await onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur de sauvegarde.");
    } finally {
      setSaving(false);
    }
  }

  function moveBlock(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= blocks.length) return;
    const next = [...blocks];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    void persistBlocks(next);
  }

  function addBlock(type: "section" | "note") {
    const newBlock: CourseBlock = {
      id: `blk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type,
      title: type === "note" ? "Note personnelle" : "Nouvelle section",
      content_markdown: "",
      comments: [],
    };
    const next = [...blocks, newBlock];
    setBlocks(next);
    setEditingBlockId(newBlock.id);
  }

  function deleteBlock(blockId: string) {
    const next = blocks.filter((b) => b.id !== blockId);
    void persistBlocks(next);
  }

  function addBlockComment(blockId: string) {
    const text = (commentDrafts[blockId] || "").trim();
    if (!text) return;
    const next = blocks.map((b) =>
      b.id === blockId
        ? {
            ...b,
            comments: [
              ...(b.comments || []),
              {
                id: `c-${Date.now()}`,
                author: "Moi",
                text,
                created_at: new Date().toISOString(),
              },
            ],
          }
        : b,
    );
    setCommentDrafts((prev) => ({ ...prev, [blockId]: "" }));
    void persistBlocks(next);
  }

  async function handleAddDocComment(docId: string) {
    const key = `doc:${docId}`;
    const text = (commentDrafts[key] || "").trim();
    if (!text) return;
    setError(null);
    try {
      await patchCourseDocument(course.id, docId, { add_comment: text });
      setCommentDrafts((prev) => ({ ...prev, [key]: "" }));
      await onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur d'ajout du commentaire.");
    }
  }

  async function handleUploadDoc(file: File | null) {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const res = await uploadCourseDocument(course.id, file, ocrMode, true);
      setBlocks(res.blocks);
      await onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur d'import du document.");
    } finally {
      setUploading(false);
    }
  }

  async function handleReocrDoc(docId: string) {
    setReocrDocId(docId);
    setError(null);
    try {
      await reocrCourseDocument(course.id, docId, ocrMode);
      await onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur lors de la relance de l'OCR.");
    } finally {
      setReocrDocId(null);
    }
  }

  const courseTone = getThemeTone(course.theme);
  const totalWords = blocks.reduce(
    (acc, b) => acc + ((b.content_markdown || "").trim().split(/\s+/).filter(Boolean).length || 0),
    0,
  );
  const readingMinutes = Math.max(1, Math.round(totalWords / 190));

  return (
    <div className={`${styles.notebookGrid} ${CANVAS_TONE_CLASS[courseTone]}`}>
      <div>
        {error && (
          <div className={styles.errorBanner}>
            <span>{error}</span>
            <button type="button" className={styles.btn} onClick={() => setError(null)}>
              Fermer
            </button>
          </div>
        )}

        {/* Bannière éditoriale du cours */}
        <header className={styles.courseEditorialHero}>
          <div className={styles.courseEditorialEyebrow}>
            <BookOpen size={13} />
            <span>{course.theme || "Cours"}</span>
            {course.class_level && (
              <>
                <span>·</span>
                <GraduationCap size={13} />
                <span>{course.class_level}</span>
              </>
            )}
          </div>
          <h1 className={styles.courseEditorialTitle}>{course.title}</h1>
          <div className={styles.courseEditorialMeta}>
            <span>
              <Calendar size={12} style={{ display: "inline", marginRight: 4 }} />
              {new Date(course.created_at).toLocaleDateString("fr-FR", {
                day: "numeric",
                month: "long",
                year: "numeric",
              })}
            </span>
            <span>·</span>
            <span>
              <Clock size={12} style={{ display: "inline", marginRight: 4 }} />
              ~{readingMinutes} min de lecture
            </span>
            <span>·</span>
            <span>{blocks.length} bloc(s)</span>
            {activeDocs.length > 0 && (
              <>
                <span>·</span>
                <span>{activeDocs.length} source(s) intégrée(s)</span>
              </>
            )}
          </div>
        </header>

        <div className={styles.cardHeader}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className={styles.btn} onClick={() => addBlock("section")}>
              <Plus size={15} /> Section de cours
            </button>
            <button type="button" className={styles.btn} onClick={() => addBlock("note")}>
              <StickyNote size={15} /> Note perso
            </button>
            <label className={styles.btn} style={{ cursor: "pointer" }}>
              {uploading ? <LoaderCircle size={15} className="animate-spin" /> : <Upload size={15} />}
              Intégrer un doc
              <input
                type="file"
                hidden
                accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.md,.txt,.csv"
                disabled={uploading}
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  e.target.value = "";
                  void handleUploadDoc(f);
                }}
              />
            </label>
            <select
              className={styles.select}
              style={{ width: "auto" }}
              value={ocrMode}
              onChange={(e) => setOcrMode(e.target.value as "auto" | "mistral" | "google_vertex")}
              aria-label="Moteur OCR pour l'import"
            >
              <option value="auto">OCR Auto (Mistral 4.1 + Vision Manuscrit)</option>
              <option value="mistral">Mistral OCR 4.1</option>
              <option value="google_vertex">Google Vertex Vision (Manuscrit pur)</option>
            </select>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {savedNotice && (
              <span className={`${styles.badge} ${styles.badgeSuccess}`}>
                <Check size={12} /> Sauvegardé
              </span>
            )}
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              disabled={saving}
              onClick={() => void persistBlocks(blocks)}
            >
              {saving ? <LoaderCircle size={15} className="animate-spin" /> : <Save size={15} />}
              Enregistrer
            </button>
          </div>
        </div>

        {blocks.length === 0 ? (
          <div className={styles.emptyState}>
            <FileText size={28} />
            <p>Ce cours ne contient aucun bloc. Ajoutez une section ou intégrez un document.</p>
          </div>
        ) : (
          blocks.map((blk, idx) => {
            const doc = blk.document_id ? docsById.get(blk.document_id) : undefined;
            const isEditing = editingBlockId === blk.id;
            const viewMode = doc ? docViewTab[doc.id] || "preview" : "preview";

            const cardClass =
              blk.type === "note"
                ? styles.courseNoteCard
                : blk.type === "section"
                  ? styles.courseSectionCard
                  : styles.card;
            const sectionNum = String(idx + 1).padStart(2, "0");

            return (
              <div key={blk.id} className={cardClass}>
                <div className={styles.cardHeader}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                    {blk.type === "section" ? (
                      <span className={styles.courseSectionNum}>{sectionNum}</span>
                    ) : (
                      <span className={`${styles.badge} ${blk.type === "document" ? styles.badgePrimary : styles.badgeWarn}`}>
                        {blk.type === "document" ? "Document intégré" : "Note perso"}
                      </span>
                    )}
                    {isEditing ? (
                      <input
                        className={styles.input}
                        value={blk.title}
                        onChange={(e) =>
                          setBlocks((prev) =>
                            prev.map((item) => (item.id === blk.id ? { ...item, title: e.target.value } : item)),
                          )
                        }
                      />
                    ) : (
                      <h3 className={styles.courseSectionTitle}>{blk.title || "Sans titre"}</h3>
                    )}
                  </div>
                  <div style={{ display: "flex", gap: 4 }}>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnIcon}`}
                      aria-label="Monter le bloc"
                      disabled={idx === 0}
                      onClick={() => moveBlock(idx, -1)}
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnIcon}`}
                      aria-label="Descendre le bloc"
                      disabled={idx === blocks.length - 1}
                      onClick={() => moveBlock(idx, 1)}
                    >
                      <ArrowDown size={14} />
                    </button>
                    {blk.type !== "document" && (
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnIcon}`}
                        aria-label="Éditer le bloc"
                        onClick={() => setEditingBlockId(isEditing ? null : blk.id)}
                      >
                        <Edit3 size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnIcon} ${styles.btnDanger}`}
                      aria-label="Retirer ce bloc"
                      onClick={() => deleteBlock(blk.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                {blk.type === "document" && doc ? (
                  <div>
                    <div className={styles.docViewerToolbar}>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                        <button
                          type="button"
                          className={`${styles.pill} ${viewMode === "preview" ? styles.pillActive : ""}`}
                          onClick={() => setDocViewTab((p) => ({ ...p, [doc.id]: "preview" }))}
                        >
                          <Eye size={12} /> Document original
                        </button>
                        <button
                          type="button"
                          className={`${styles.pill} ${viewMode === "ocr" ? styles.pillActive : ""}`}
                          onClick={() => setDocViewTab((p) => ({ ...p, [doc.id]: "ocr" }))}
                        >
                          <FileText size={12} /> Texte OCR ({doc.ocr_engine})
                        </button>
                        <button
                          type="button"
                          className={`${styles.pill} ${viewMode === "split" ? styles.pillActive : ""}`}
                          onClick={() => setDocViewTab((p) => ({ ...p, [doc.id]: "split" }))}
                        >
                          <Columns size={12} /> Côte à côte (Doc + OCR)
                        </button>
                      </div>

                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                        {doc.mime_type.startsWith("image/") && viewMode !== "ocr" && (
                          <>
                            <button
                              type="button"
                              className={styles.pill}
                              aria-label="Dézoomer l'image"
                              onClick={() =>
                                setDocImageZoom((p) => ({
                                  ...p,
                                  [doc.id]: Math.max(50, (p[doc.id] || 100) - 25),
                                }))
                              }
                            >
                              <ZoomOut size={12} />
                            </button>
                            <span style={{ fontSize: 11, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                              {docImageZoom[doc.id] || 100}%
                            </span>
                            <button
                              type="button"
                              className={styles.pill}
                              aria-label="Zoomer l'image"
                              onClick={() =>
                                setDocImageZoom((p) => ({
                                  ...p,
                                  [doc.id]: Math.min(250, (p[doc.id] || 100) + 25),
                                }))
                              }
                            >
                              <ZoomIn size={12} />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className={styles.pill}
                          disabled={reocrDocId === doc.id}
                          title="Relancer l'OCR avec Mistral 4.1 + Vision Manuscrit"
                          onClick={() => void handleReocrDoc(doc.id)}
                        >
                          {reocrDocId === doc.id ? (
                            <LoaderCircle size={12} className="animate-spin" />
                          ) : (
                            <Sparkles size={12} />
                          )}
                          Relancer OCR
                        </button>
                        <button
                          type="button"
                          className={styles.pill}
                          onClick={() => setDocHeightExpanded((p) => ({ ...p, [doc.id]: !p[doc.id] }))}
                        >
                          {docHeightExpanded[doc.id] ? "Hauteur compacte" : "Agrandir hauteur"}
                        </button>
                        <button
                          type="button"
                          className={`${styles.pill} ${styles.pillActive}`}
                          onClick={() => {
                            setFullscreenDocId(doc.id);
                            setFullscreenMode(viewMode === "ocr" ? "ocr" : "split");
                          }}
                        >
                          <Maximize2 size={12} /> Plein écran
                        </button>
                        <a
                          className={styles.pill}
                          href={doc.raw_url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <Download size={12} /> Télécharger
                        </a>
                      </div>
                    </div>

                    {viewMode === "split" ? (
                      <div className={styles.docSplitGrid}>
                        <div className={styles.docSplitPane}>
                          {doc.mime_type.startsWith("image/") ? (
                            <div className={styles.docImageScrollBox}>
                              <img
                                src={doc.raw_url}
                                alt={doc.filename}
                                className={styles.docPreviewImg}
                                style={{
                                  maxHeight: docHeightExpanded[doc.id] ? 820 : 480,
                                  transform: `scale(${(docImageZoom[doc.id] || 100) / 100})`,
                                  transformOrigin: "top center",
                                }}
                              />
                            </div>
                          ) : doc.mime_type === "application/pdf" ? (
                            <iframe
                              title={doc.filename}
                              src={doc.raw_url}
                              className={styles.docPreviewFrame}
                              style={{ height: docHeightExpanded[doc.id] ? 780 : 480 }}
                            />
                          ) : (
                            <MathMarkdown
                              className={styles.courseProse}
                              content={doc.ocr_text || doc.description_markdown || "*Fichier stocké en base.*"}
                            />
                          )}
                        </div>
                        <div
                          className={styles.docSplitOcrPane}
                          style={{ maxHeight: docHeightExpanded[doc.id] ? 780 : 480 }}
                        >
                          <div className={styles.docOcrPaneHeader}>Transcription OCR & Formules</div>
                          <MathMarkdown
                            className={styles.courseProse}
                            content={doc.ocr_text || "*Aucun texte OCR extrait.*"}
                          />
                        </div>
                      </div>
                    ) : viewMode === "preview" ? (
                      doc.mime_type.startsWith("image/") ? (
                        <div className={styles.docImageScrollBox}>
                          <img
                            src={doc.raw_url}
                            alt={doc.filename}
                            className={styles.docPreviewImg}
                            style={{
                              maxHeight: docHeightExpanded[doc.id] ? 820 : 480,
                              transform: `scale(${(docImageZoom[doc.id] || 100) / 100})`,
                              transformOrigin: "top center",
                            }}
                          />
                        </div>
                      ) : doc.mime_type === "application/pdf" ? (
                        <iframe
                          title={doc.filename}
                          src={doc.raw_url}
                          className={styles.docPreviewFrame}
                          style={{ height: docHeightExpanded[doc.id] ? 780 : 480 }}
                        />
                      ) : (
                        <MathMarkdown
                          className={styles.courseProse}
                          content={doc.ocr_text || doc.description_markdown || "*Fichier stocké en base.*"}
                        />
                      )
                    ) : (
                      <div className={styles.docOcrStandalone}>
                        <MathMarkdown
                          className={styles.courseProse}
                          content={doc.ocr_text || "*Aucun texte OCR extrait.*"}
                        />
                      </div>
                    )}

                    {/* Commentaires attachés au document */}
                    <div className={styles.commentsList}>
                      <strong style={{ fontSize: 12 }}>Commentaires sur ce document ({doc.comments.length})</strong>
                      {doc.comments.map((c) => (
                        <div key={c.id} className={styles.commentRow}>
                          <span>{c.text}</span>
                          <span style={{ color: "var(--muted)", fontSize: 11 }}>
                            {new Date(c.created_at).toLocaleDateString("fr-FR")}
                          </span>
                        </div>
                      ))}
                      <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                        <input
                          className={styles.input}
                          placeholder="Ajouter une annotation sur ce document..."
                          value={commentDrafts[`doc:${doc.id}`] || ""}
                          onChange={(e) => setCommentDrafts((p) => ({ ...p, [`doc:${doc.id}`]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void handleAddDocComment(doc.id);
                          }}
                        />
                        <button
                          type="button"
                          className={styles.btn}
                          aria-label="Ajouter l'annotation sur ce document"
                          title="Ajouter l'annotation"
                          onClick={() => void handleAddDocComment(doc.id)}
                        >
                          <MessageSquarePlus size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                ) : isEditing ? (
                  <div className={styles.richEditorBox}>
                    <div className={styles.richEditorToolbar} role="toolbar" aria-label="Mise en forme du texte">
                      <div className={styles.richToolbarGroup}>
                        <button
                          type="button"
                          className={styles.richToolBtn}
                          title="Gras (**texte**)"
                          onClick={() => applyRichFormat(blk.id, "bold")}
                        >
                          <Bold size={14} /> <span>G</span>
                        </button>
                        <button
                          type="button"
                          className={styles.richToolBtn}
                          title="Italique (*texte*)"
                          onClick={() => applyRichFormat(blk.id, "italic")}
                        >
                          <Italic size={14} /> <span>I</span>
                        </button>
                        <button
                          type="button"
                          className={styles.richToolBtn}
                          title="Souligné"
                          onClick={() => applyRichFormat(blk.id, "underline")}
                        >
                          <Underline size={14} /> <span>S</span>
                        </button>
                      </div>

                      <div className={styles.richToolbarGroup}>
                        <button
                          type="button"
                          className={styles.richToolBtn}
                          title="Grand titre (##)"
                          onClick={() => applyRichFormat(blk.id, "h2")}
                        >
                          <Heading2 size={14} /> <span>Titre</span>
                        </button>
                        <button
                          type="button"
                          className={styles.richToolBtn}
                          title="Sous-titre (###)"
                          onClick={() => applyRichFormat(blk.id, "h3")}
                        >
                          <Heading3 size={14} /> <span>Sous-titre</span>
                        </button>
                      </div>

                      <div className={styles.richToolbarGroup}>
                        <button
                          type="button"
                          className={styles.richToolBtn}
                          title="Liste à puces"
                          onClick={() => applyRichFormat(blk.id, "ul")}
                        >
                          <List size={14} /> <span>Puces</span>
                        </button>
                        <button
                          type="button"
                          className={styles.richToolBtn}
                          title="Liste numérotée"
                          onClick={() => applyRichFormat(blk.id, "ol")}
                        >
                          <ListOrdered size={14} /> <span>1. 2.</span>
                        </button>
                        <button
                          type="button"
                          className={styles.richToolBtn}
                          title="Définition / Citation (>)"
                          onClick={() => applyRichFormat(blk.id, "quote")}
                        >
                          <Quote size={14} /> <span>Définition</span>
                        </button>
                        <button
                          type="button"
                          className={styles.richToolBtn}
                          title="Encadré Astuce / Piège de contrôle"
                          onClick={() => applyRichFormat(blk.id, "tip")}
                        >
                          <Sparkles size={14} /> <span>Astuce</span>
                        </button>
                      </div>

                      <div className={styles.richToolbarGroup}>
                        <button
                          type="button"
                          className={styles.richToolBtn}
                          title="Formule mathématique LaTeX ($...$)"
                          onClick={() => applyRichFormat(blk.id, "math")}
                        >
                          <Sigma size={14} /> <span>Maths $</span>
                        </button>
                        <button
                          type="button"
                          className={styles.richToolBtn}
                          title="Code ou formule courte"
                          onClick={() => applyRichFormat(blk.id, "code")}
                        >
                          <Code size={14} />
                        </button>
                      </div>

                      <div className={styles.richToolbarModes}>
                        <button
                          type="button"
                          className={`${styles.pill} ${editorPreviewMode === "edit" ? styles.pillActive : ""}`}
                          onClick={() => setEditorPreviewMode("edit")}
                        >
                          Éditeur
                        </button>
                        <button
                          type="button"
                          className={`${styles.pill} ${editorPreviewMode === "split" ? styles.pillActive : ""}`}
                          onClick={() => setEditorPreviewMode("split")}
                        >
                          <Columns size={11} /> Direct
                        </button>
                        <button
                          type="button"
                          className={`${styles.pill} ${editorPreviewMode === "preview" ? styles.pillActive : ""}`}
                          onClick={() => setEditorPreviewMode("preview")}
                        >
                          <Eye size={11} /> Aperçu
                        </button>
                      </div>
                    </div>

                    <div
                      className={
                        editorPreviewMode === "split"
                          ? styles.richEditorSplitGrid
                          : styles.richEditorSingle
                      }
                    >
                      {editorPreviewMode !== "preview" && (
                        <textarea
                          ref={(el) => {
                            textareaRefs.current[blk.id] = el;
                          }}
                          className={styles.richEditorTextarea}
                          rows={10}
                          placeholder="Écris ton cours ou ta note ici... Utilise les boutons G, I, Titre, Puces ou Maths $ ci-dessus."
                          value={blk.content_markdown}
                          onChange={(e) =>
                            setBlocks((prev) =>
                              prev.map((item) =>
                                item.id === blk.id ? { ...item, content_markdown: e.target.value } : item,
                              ),
                            )
                          }
                        />
                      )}
                      {editorPreviewMode !== "edit" && (
                        <div className={styles.richEditorLivePreview}>
                          <div className={styles.richEditorPreviewLabel}>Aperçu du rendu (avec formules Maths)</div>
                          <MathMarkdown
                            className={styles.courseProse}
                            content={blk.content_markdown || "*Ton texte mis en forme s'affichera ici en direct...*"}
                          />
                        </div>
                      )}
                    </div>

                    <div className={styles.richEditorFooter}>
                      <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
                        Astuce : sélectionne un mot puis clique sur <strong>G</strong> (Gras), <strong>I</strong> (Italique) ou <strong>Titre</strong>.
                      </span>
                      <div style={{ display: "flex", gap: 8 }}>
                        <button
                          type="button"
                          className={styles.btn}
                          onClick={() => setEditingBlockId(null)}
                        >
                          Fermer l&apos;éditeur
                        </button>
                        <button
                          type="button"
                          className={`${styles.btn} ${styles.btnPrimary}`}
                          disabled={saving}
                          onClick={() => {
                            setEditingBlockId(null);
                            void persistBlocks(blocks);
                          }}
                        >
                          <Check size={14} /> Valider & Enregistrer
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div
                    onDoubleClick={() => setEditingBlockId(blk.id)}
                    title="Double-cliquez ou cliquez sur le crayon pour modifier ce texte"
                  >
                    <MathMarkdown
                      className={styles.courseProse}
                      content={blk.content_markdown || "*Section vide — cliquez sur le crayon pour éditer.*"}
                    />
                  </div>
                )}

                {blk.type !== "document" && (
                  <div className={styles.commentsList}>
                    <strong style={{ fontSize: 12 }}>Annotations ({(blk.comments || []).length})</strong>
                    {(blk.comments || []).map((c) => (
                      <div key={c.id} className={styles.commentRow}>
                        <span>{c.text}</span>
                        <span style={{ color: "var(--muted)", fontSize: 11 }}>
                          {new Date(c.created_at).toLocaleDateString("fr-FR")}
                        </span>
                      </div>
                    ))}
                    <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                      <input
                        className={styles.input}
                        placeholder="Commenter ce bloc..."
                        value={commentDrafts[blk.id] || ""}
                        onChange={(e) => setCommentDrafts((p) => ({ ...p, [blk.id]: e.target.value }))}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") addBlockComment(blk.id);
                        }}
                      />
                      <button
                        type="button"
                        className={styles.btn}
                        aria-label="Ajouter le commentaire sur ce bloc"
                        title="Ajouter le commentaire"
                        onClick={() => addBlockComment(blk.id)}
                      >
                        <MessageSquarePlus size={14} />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Tiroir Sources latéral */}
      <aside className={styles.card}>
        <h4 className={styles.cardTitle} style={{ marginBottom: 10 }}>
          Tiroir Sources ({activeDocs.length})
        </h4>
        <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 0 }}>
          Tous vos fichiers sont sauvegardés en binaire directement en base de données (SHA-256).
        </p>
        {activeDocs.length === 0 ? (
          <p style={{ fontSize: 12, color: "var(--muted)" }}>Aucun fichier attaché à ce cours.</p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {activeDocs.map((doc) => (
              <div
                key={doc.id}
                style={{
                  padding: 10,
                  borderRadius: 10,
                  border: "1px solid var(--line)",
                  background: "var(--bg)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <div style={{ fontSize: 12.5, fontWeight: 600, wordBreak: "break-word" }}>{doc.filename}</div>
                <div style={{ fontSize: 11, color: "var(--muted)" }}>
                  {Math.max(1, Math.round(doc.size_bytes / 1024))} Ko · {doc.ocr_engine}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className={`${styles.pill} ${styles.pillActive}`}
                    onClick={() => {
                      setFullscreenDocId(doc.id);
                      setFullscreenMode("split");
                    }}
                  >
                    <Maximize2 size={11} /> Visionneuse
                  </button>
                  <button
                    type="button"
                    className={styles.pill}
                    disabled={reocrDocId === doc.id}
                    onClick={() => void handleReocrDoc(doc.id)}
                  >
                    {reocrDocId === doc.id ? (
                      <LoaderCircle size={11} className="animate-spin" />
                    ) : (
                      <Sparkles size={11} />
                    )}
                    Relancer OCR
                  </button>
                  <a className={styles.pill} href={doc.raw_url} target="_blank" rel="noopener noreferrer">
                    <Download size={11} /> Fichier
                  </a>
                  <button
                    type="button"
                    className={styles.pill}
                    onClick={async () => {
                      await deleteCourseDocument(course.id, doc.id);
                      await onUpdated();
                    }}
                  >
                    <Trash2 size={11} /> Corbeille
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {deletedDocs.length > 0 && (
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--line)" }}>
            <strong style={{ fontSize: 12, color: "var(--muted)" }}>Corbeille docs ({deletedDocs.length})</strong>
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 6 }}>
              {deletedDocs.map((doc) => (
                <div key={doc.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                  <span style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis" }}>{doc.filename}</span>
                  <button
                    type="button"
                    className={styles.pill}
                    onClick={async () => {
                      await restoreCourseDocument(course.id, doc.id);
                      await onUpdated();
                    }}
                  >
                    <RotateCcw size={11} /> Restaurer
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </aside>

      {/* Modale Visionneuse Plein Écran (Full Screen ou Côte à Côte) */}
      {fullscreenDoc && (
        <div
          className={styles.docFullscreenOverlay}
          role="dialog"
          aria-modal="true"
          aria-label={`Visionneuse : ${fullscreenDoc.filename}`}
        >
          <div className={styles.docFullscreenHeader}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
              <FileText size={18} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {fullscreenDoc.filename}
                </div>
                <div style={{ fontSize: 11.5, color: "var(--muted)" }}>
                  {Math.max(1, Math.round(fullscreenDoc.size_bytes / 1024))} Ko · Moteur OCR : {fullscreenDoc.ocr_engine}
                </div>
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className={`${styles.pill} ${fullscreenMode === "preview" ? styles.pillActive : ""}`}
                onClick={() => setFullscreenMode("preview")}
              >
                <Eye size={13} /> Document seul
              </button>
              <button
                type="button"
                className={`${styles.pill} ${fullscreenMode === "split" ? styles.pillActive : ""}`}
                onClick={() => setFullscreenMode("split")}
              >
                <Columns size={13} /> Côte à côte (Doc + OCR)
              </button>
              <button
                type="button"
                className={`${styles.pill} ${fullscreenMode === "ocr" ? styles.pillActive : ""}`}
                onClick={() => setFullscreenMode("ocr")}
              >
                <FileText size={13} /> Texte OCR seul
              </button>

              {fullscreenDoc.mime_type.startsWith("image/") && fullscreenMode !== "ocr" && (
                <>
                  <button
                    type="button"
                    className={styles.pill}
                    aria-label="Dézoomer"
                    onClick={() =>
                      setDocImageZoom((p) => ({
                        ...p,
                        [fullscreenDoc.id]: Math.max(50, (p[fullscreenDoc.id] || 100) - 25),
                      }))
                    }
                  >
                    <ZoomOut size={13} />
                  </button>
                  <span style={{ fontSize: 12, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                    {docImageZoom[fullscreenDoc.id] || 100}%
                  </span>
                  <button
                    type="button"
                    className={styles.pill}
                    aria-label="Zoomer"
                    onClick={() =>
                      setDocImageZoom((p) => ({
                        ...p,
                        [fullscreenDoc.id]: Math.min(300, (p[fullscreenDoc.id] || 100) + 25),
                      }))
                    }
                  >
                    <ZoomIn size={13} />
                  </button>
                </>
              )}

              <button
                type="button"
                className={styles.pill}
                disabled={reocrDocId === fullscreenDoc.id}
                onClick={() => void handleReocrDoc(fullscreenDoc.id)}
              >
                {reocrDocId === fullscreenDoc.id ? (
                  <LoaderCircle size={13} className="animate-spin" />
                ) : (
                  <Sparkles size={13} />
                )}
                Relancer OCR (Mistral 4.1)
              </button>
              <a
                className={styles.pill}
                href={fullscreenDoc.raw_url}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Download size={13} /> Télécharger
              </a>
              <button
                type="button"
                className={styles.closeBtn}
                onClick={() => setFullscreenDocId(null)}
                aria-label="Quitter le plein écran"
              >
                <Minimize2 size={15} />
                <span>Quitter plein écran</span>
                <X size={14} />
              </button>
            </div>
          </div>

          <div
            className={
              fullscreenMode === "split"
                ? styles.docFullscreenBodySplit
                : styles.docFullscreenBodySingle
            }
          >
            {fullscreenMode !== "ocr" && (
              <div className={styles.docFullscreenPreviewPane}>
                {fullscreenDoc.mime_type.startsWith("image/") ? (
                  <div className={styles.docFullscreenImageWrap}>
                    <img
                      src={fullscreenDoc.raw_url}
                      alt={fullscreenDoc.filename}
                      className={styles.docFullscreenImg}
                      style={{
                        transform: `scale(${(docImageZoom[fullscreenDoc.id] || 100) / 100})`,
                        transformOrigin: "top center",
                      }}
                    />
                  </div>
                ) : fullscreenDoc.mime_type === "application/pdf" ? (
                  <iframe
                    title={fullscreenDoc.filename}
                    src={fullscreenDoc.raw_url}
                    className={styles.docFullscreenIframe}
                  />
                ) : (
                  <div style={{ padding: 24, overflowY: "auto", height: "100%" }}>
                    <MathMarkdown
                      className={styles.courseProse}
                      content={
                        fullscreenDoc.ocr_text ||
                        fullscreenDoc.description_markdown ||
                        "*Fichier stocké en base.*"
                      }
                    />
                  </div>
                )}
              </div>
            )}

            {fullscreenMode !== "preview" && (
              <div className={styles.docFullscreenOcrPane}>
                <div className={styles.docOcrPaneHeader}>
                  Transcription OCR & Formules ({fullscreenDoc.ocr_engine})
                </div>
                <MathMarkdown
                  className={styles.courseProse}
                  content={fullscreenDoc.ocr_text || "*Aucun texte OCR extrait pour ce document.*"}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
