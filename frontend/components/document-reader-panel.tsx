"use client";

import { AiPremiumToggle } from "@/components/ai-premium-toggle";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle,
  BookOpen,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderUp,
  ListTree,
  LoaderCircle,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";

import {
  DOC_READER_ACCEPT,
  addDocReaderRoot,
  buildDocReaderFileUrl,
  deleteDocReaderRoot,
  fetchDocReaderContent,
  fetchDocReaderPdfMeta,
  fetchDocReaderRoots,
  fetchDocReaderTree,
  formatFileSize,
  parseLocalUploadedDoc,
  sendLibraryDocToBrain,
  sendUploadDocToBrain,
  type BrainHtmlTheme,
  type DocContentKind,
  type DocContentResponse,
  type DocReaderOcrMode,
  type DocReaderRoot,
  type DocTreeNode,
  type PdfMetaResponse,
  type PdfOutlineItem,
  type SendToBrainResponse,
} from "@/lib/doc-reader-api";
import { buildStandaloneStudioHref } from "@/lib/studio-standalone-registry";
import { useOfflineMode } from "@/lib/offline-mode";
import { DocReaderSummaryDrawer, type SummaryDocTarget } from "@/components/doc-reader-summary-drawer";
import styles from "./document-reader-panel.module.css";

export interface ExternalDocumentSource {
  id: string;
  title: string;
  filename?: string;
  kind: "pdf" | "text" | "markdown";
  url?: string;
  text?: string;
}

export interface DocumentReaderPanelProps {
  initialRoot?: string;
  initialPath?: string | null;
  initialExternalDoc?: ExternalDocumentSource | null;
  compact?: boolean;
  hideOpenInTab?: boolean;
}

type ActiveDocState =
  | {
      source: "library";
      root: string;
      path: string;
      name: string;
      ext: string;
      sizeBytes?: number;
      pdfUrl: string | null;
      downloadUrl: string;
      content: DocContentResponse | null;
    }
  | {
      source: "local";
      id: string;
      name: string;
      ext: string;
      sizeBytes: number;
      pdfUrl: string | null;
      file: File;
      content: DocContentResponse | null;
    }
  | {
      source: "external";
      id: string;
      name: string;
      ext: string;
      pdfUrl: string | null;
      content: DocContentResponse | null;
    };

type PaperTheme = "auto" | "sepia" | "night";

function renderHighlightedText(text: string, query: string): React.ReactNode {
  const needle = query.trim();
  if (!needle) return text;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(${escaped})`, "gi");
  const parts = text.split(regex);
  return parts.map((part, idx) =>
    part.toLowerCase() === needle.toLowerCase() ? (
      <mark key={`${idx}-${part.length}`} className={styles.markHit}>
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

function inferClientTextKind(ext: string): DocContentKind | null {
  switch (ext) {
    case "md":
      return "markdown";
    case "csv":
      return "csv";
    case "json":
      return "json";
    case "html":
    case "htm":
      return "html";
    case "txt":
    case "itf":
    case "log":
      return "text";
    default:
      return null;
  }
}

function parseSimpleCsv(raw: string): string[][] {
  const lines = raw.split(/\r?\n/).filter((l) => l.length > 0).slice(0, 2000);
  if (lines.length === 0) return [];
  const delim = (lines[0].match(/;/g)?.length ?? 0) > (lines[0].match(/,/g)?.length ?? 0) ? ";" : ",";
  return lines.map((line) => line.split(delim).map((cell) => cell.replace(/^"|"$/g, "").trim()));
}

function fileIconForExt(ext: string) {
  if (ext === "csv") return <FileSpreadsheet size={14} />;
  if (ext === "json" || ext === "itf" || ext === "html" || ext === "htm") return <FileCode2 size={14} />;
  return <FileText size={14} />;
}

/**
 * Composant autonome et réutilisable « Lecteur de Documents » :
 * - Parcourt la bibliothèque locale en lecture seule (ex. /home/chabert/Documents/Bourse)
 * - Permet d'ouvrir n'importe quel fichier local du PC (.pdf, .doc, .docx, .rtf, .txt, .md, .csv, .json, .html, .itf)
 * - 100 % fonctionnel en Mode Hors-Ligne.
 */
export function DocumentReaderPanel({
  initialRoot = "bourse",
  initialPath = null,
  initialExternalDoc = null,
  compact = false,
  hideOpenInTab = false,
}: DocumentReaderPanelProps) {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [roots, setRoots] = useState<DocReaderRoot[]>([]);
  const [selectedRoot, setSelectedRoot] = useState(initialRoot);
  const [treeEntries, setTreeEntries] = useState<DocTreeNode[]>([]);
  const [treeTotal, setTreeTotal] = useState(0);
  const [treeLoading, setTreeLoading] = useState(false);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [dragActive, setDragActive] = useState(false);

  const [selectedDoc, setSelectedDoc] = useState<ActiveDocState | null>(null);
  const [docLoading, setDocLoading] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);
  const [pdfViewMode, setPdfViewMode] = useState<"pdf" | "text">("pdf");
  const [findQuery, setFindQuery] = useState("");
  const [fontSizePx, setFontSizePx] = useState(15);
  const [paperTheme, setPaperTheme] = useState<PaperTheme>("auto");
  const [copied, setCopied] = useState(false);
  const [recentLocals, setRecentLocals] = useState<Array<{ id: string; file: File }>>([]);

  // Ajout / suppression de dossiers locaux persistés
  const [showAddRoot, setShowAddRoot] = useState(false);
  const [newRootLabel, setNewRootLabel] = useState("");
  const [newRootPath, setNewRootPath] = useState("");
  const [addingRoot, setAddingRoot] = useState(false);
  const [addRootError, setAddRootError] = useState<string | null>(null);
  const [confirmDeleteRootId, setConfirmDeleteRootId] = useState<string | null>(null);

  // Envoi vers le 2e Cerveau (Page HTML5)
  const [showBrainExport, setShowBrainExport] = useState(false);
  const [brainFolder, setBrainFolder] = useState("Bourse");
  const [brainTheme, setBrainTheme] = useState<BrainHtmlTheme>("editorial");
  const [brainPageStart, setBrainPageStart] = useState(1);
  const [brainPageEnd, setBrainPageEnd] = useState(30);
  const [brainChapterTitle, setBrainChapterTitle] = useState("");
  const [brainOcrMode, setBrainOcrMode] = useState<DocReaderOcrMode>("none");
  const [sendingToBrain, setSendingToBrain] = useState(false);
  const [brainError, setBrainError] = useState<string | null>(null);
  const [brainSuccess, setBrainSuccess] = useState<SendToBrainResponse | null>(null);
  const [ocrFallbackModalMsg, setOcrFallbackModalMsg] = useState<string | null>(null);
  const { isOffline } = useOfflineMode();

  // Métadonnées & Sommaire pour les PDF géants (ex. 10 000 pages)
  const [pdfMeta, setPdfMeta] = useState<PdfMetaResponse | null>(null);
  const [showOutline, setShowOutline] = useState(false);
  const [outlineFilter, setOutlineFilter] = useState("");
  const [pdfHashPage, setPdfHashPage] = useState<number | null>(null);
  const [jumpPageInput, setJumpPageInput] = useState("");
  const [showSummary, setShowSummary] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const reqIdRef = useRef(0);
  const autoOpenedPathRef = useRef<string | null>(null);

  const revokeBlobUrl = useCallback(() => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
  }, []);

  useEffect(() => () => revokeBlobUrl(), [revokeBlobUrl]);

  // Chargement des racines configurées
  useEffect(() => {
    const controller = new AbortController();
    fetchDocReaderRoots(controller.signal)
      .then((list) => {
        setRoots(list);
        if (list.length > 0 && !list.some((r) => r.id === selectedRoot)) {
          setSelectedRoot(list[0].id);
        }
      })
      .catch(() => {
        // géré par l'état arbre ci-dessous
      });
    return () => controller.abort();
  }, [selectedRoot]);

  const loadTree = useCallback(async (rootId: string, query: string, signal?: AbortSignal) => {
    setTreeLoading(true);
    setTreeError(null);
    try {
      const data = await fetchDocReaderTree(rootId, query, signal);
      setTreeEntries(data.entries);
      setTreeTotal(data.total_files);
      // Déplier automatiquement les dossiers de niveau 1 et 2 pour un accès immédiat
      setExpandedDirs((prev) => {
        const next = { ...prev };
        for (const node of data.entries) {
          if (node.type === "dir") {
            if (next[node.path] === undefined) next[node.path] = true;
            for (const sub of node.children) {
              if (sub.type === "dir" && next[sub.path] === undefined) {
                next[sub.path] = true;
              }
            }
          }
        }
        return next;
      });
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setTreeError(err instanceof Error ? err.message : "Impossible de lister les documents.");
    } finally {
      setTreeLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadTree(selectedRoot, searchQuery, controller.signal);
    }, searchQuery ? 180 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [selectedRoot, searchQuery, loadTree]);

  const openLibraryFile = useCallback(
    async (rootId: string, relPath: string, name: string, ext: string, sizeBytes?: number) => {
      const reqId = ++reqIdRef.current;
      revokeBlobUrl();
      setDocError(null);
      setFindQuery("");
      const cleanExt = ext.toLowerCase().replace(/^\./, "");
      const inlineUrl = buildDocReaderFileUrl(rootId, relPath, false);
      const downloadUrl = buildDocReaderFileUrl(rootId, relPath, true);

      if (cleanExt === "pdf") {
        setPdfViewMode("pdf");
        setPdfMeta(null);
        setShowOutline(false);
        setOutlineFilter("");
        setPdfHashPage(null);
        setBrainPageStart(1);
        setBrainPageEnd(30);
        setBrainChapterTitle("");
        setSelectedDoc({
          source: "library",
          root: rootId,
          path: relPath,
          name,
          ext: cleanExt,
          sizeBytes,
          pdfUrl: inlineUrl,
          downloadUrl,
          content: null,
        });
        setDocLoading(false);
        fetchDocReaderPdfMeta(rootId, relPath)
          .then((meta) => {
            if (reqId !== reqIdRef.current) return;
            setPdfMeta(meta);
            setBrainPageStart(1);
            setBrainPageEnd(Math.min(meta.page_count, 30));
          })
          .catch(() => {
            // métadonnées optionnelles
          });
        return;
      }
      setPdfMeta(null);
      setShowOutline(false);
      setPdfHashPage(null);

      setDocLoading(true);
      setSelectedDoc({
        source: "library",
        root: rootId,
        path: relPath,
        name,
        ext: cleanExt,
        sizeBytes,
        pdfUrl: null,
        downloadUrl,
        content: null,
      });
      try {
        const content = await fetchDocReaderContent(rootId, relPath);
        if (reqId !== reqIdRef.current) return;
        setSelectedDoc({
          source: "library",
          root: rootId,
          path: relPath,
          name,
          ext: cleanExt,
          sizeBytes: content.size_bytes,
          pdfUrl: null,
          downloadUrl,
          content,
        });
      } catch (err) {
        if (reqId !== reqIdRef.current) return;
        setDocError(err instanceof Error ? err.message : "Impossible de lire ce document.");
      } finally {
        if (reqId === reqIdRef.current) setDocLoading(false);
      }
    },
    [revokeBlobUrl],
  );

  const externalActiveDoc = useMemo<ActiveDocState | null>(() => {
    if (!initialExternalDoc) return null;
    return {
      source: "external",
      id: initialExternalDoc.id,
      name: initialExternalDoc.title,
      ext: initialExternalDoc.kind === "pdf" ? "pdf" : initialExternalDoc.kind === "markdown" ? "md" : "txt",
      pdfUrl: initialExternalDoc.kind === "pdf" ? (initialExternalDoc.url ?? null) : null,
      content:
        initialExternalDoc.text !== undefined
          ? {
              filename: initialExternalDoc.filename ?? initialExternalDoc.title,
              title: initialExternalDoc.title,
              ext: initialExternalDoc.kind === "markdown" ? "md" : "txt",
              size_bytes: initialExternalDoc.text.length,
              truncated: false,
              kind: initialExternalDoc.kind === "markdown" ? "markdown" : "text",
              text: initialExternalDoc.text,
            }
          : null,
    };
  }, [initialExternalDoc]);

  const activeDoc = selectedDoc ?? externalActiveDoc;

  // Ouverture automatique si initialPath est fourni (sans externalDoc)
  useEffect(() => {
    if (initialExternalDoc || !initialPath) return;
    const targetKey = `${initialRoot}:${initialPath}`;
    if (autoOpenedPathRef.current === targetKey) return;
    autoOpenedPathRef.current = targetKey;
    const base = initialPath.split("/").pop() || initialPath;
    const ext = base.includes(".") ? base.split(".").pop() || "pdf" : "pdf";
    const timer = window.setTimeout(() => {
      void openLibraryFile(initialRoot, initialPath, base, ext);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [initialExternalDoc, initialPath, initialRoot, openLibraryFile]);

  const openLocalPcFile = useCallback(
    async (file: File) => {
      const reqId = ++reqIdRef.current;
      revokeBlobUrl();
      setDocError(null);
      setFindQuery("");

      const ext = (file.name.includes(".") ? file.name.split(".").pop() : "")?.toLowerCase() || "txt";
      const localId = `${file.name}:${file.size}:${file.lastModified}`;
      setRecentLocals((prev) => {
        const filtered = prev.filter((item) => item.id !== localId);
        return [{ id: localId, file }, ...filtered].slice(0, 8);
      });

      if (ext === "pdf") {
        const url = URL.createObjectURL(file);
        blobUrlRef.current = url;
        setPdfViewMode("pdf");
        setSelectedDoc({
          source: "local",
          id: localId,
          name: file.name,
          ext,
          sizeBytes: file.size,
          pdfUrl: url,
          file,
          content: null,
        });
        setDocLoading(false);
        return;
      }

      const clientKind = inferClientTextKind(ext);
      if (clientKind) {
        setDocLoading(true);
        try {
          const rawText = await file.text();
          if (reqId !== reqIdRef.current) return;
          let text = rawText;
          let rows: string[][] | undefined;
          if (clientKind === "json") {
            try {
              text = JSON.stringify(JSON.parse(rawText), null, 2);
            } catch {
              text = rawText;
            }
          } else if (clientKind === "csv") {
            rows = parseSimpleCsv(rawText);
          }
          setSelectedDoc({
            source: "local",
            id: localId,
            name: file.name,
            ext,
            sizeBytes: file.size,
            pdfUrl: null,
            file,
            content: {
              filename: file.name,
              title: file.name.replace(/\.[^.]+$/, ""),
              ext,
              size_bytes: file.size,
              truncated: false,
              kind: clientKind,
              text,
              rows,
            },
          });
        } catch (err) {
          if (reqId !== reqIdRef.current) return;
          setDocError(err instanceof Error ? err.message : "Lecture du fichier local impossible.");
        } finally {
          if (reqId === reqIdRef.current) setDocLoading(false);
        }
        return;
      }

      // .doc, .docx, .rtf -> parsing stateless côté backend (100 % hors-ligne)
      setDocLoading(true);
      setSelectedDoc({
        source: "local",
        id: localId,
        name: file.name,
        ext,
        sizeBytes: file.size,
        pdfUrl: null,
        file,
        content: null,
      });
      try {
        const content = await parseLocalUploadedDoc(file);
        if (reqId !== reqIdRef.current) return;
        setSelectedDoc({
          source: "local",
          id: localId,
          name: file.name,
          ext,
          sizeBytes: file.size,
          pdfUrl: null,
          file,
          content,
        });
      } catch (err) {
        if (reqId !== reqIdRef.current) return;
        setDocError(err instanceof Error ? err.message : "Conversion du document impossible.");
      } finally {
        if (reqId === reqIdRef.current) setDocLoading(false);
      }
    },
    [revokeBlobUrl],
  );

  const loadLibraryPdfRange = useCallback(
    async (rootId: string, relPath: string, pageStart: number, pageEnd: number) => {
      const reqId = ++reqIdRef.current;
      setDocLoading(true);
      setDocError(null);
      try {
        const content = await fetchDocReaderContent(rootId, relPath, undefined, { pageStart, pageEnd });
        if (reqId !== reqIdRef.current) return;
        setSelectedDoc((prev) => (prev ? { ...prev, content } : prev));
      } catch (err) {
        if (reqId !== reqIdRef.current) return;
        setDocError(err instanceof Error ? err.message : "Extraction texte du PDF impossible.");
      } finally {
        if (reqId === reqIdRef.current) setDocLoading(false);
      }
    },
    [],
  );

  const handleSelectOutlineChapter = useCallback(
    (item: PdfOutlineItem) => {
      setPdfHashPage(item.page);
      setBrainPageStart(item.page);
      const cappedEnd = Math.min(item.end_page || item.page + 29, item.page + 79);
      setBrainPageEnd(Math.max(item.page, cappedEnd));
      setBrainChapterTitle(item.title);
      setShowOutline(false);
      if (pdfViewMode === "text" && activeDoc?.source === "library") {
        void loadLibraryPdfRange(
          activeDoc.root,
          activeDoc.path,
          item.page,
          Math.min(item.end_page || item.page + 24, item.page + 24),
        );
      }
    },
    [activeDoc, loadLibraryPdfRange, pdfViewMode],
  );

  const handleTogglePdfMode = useCallback(
    async (mode: "pdf" | "text") => {
      setPdfViewMode(mode);
      if (mode !== "text" || !activeDoc || activeDoc.content) return;
      const reqId = ++reqIdRef.current;
      setDocLoading(true);
      setDocError(null);
      try {
        if (activeDoc.source === "library") {
          const start = pdfHashPage || 1;
          const content = await fetchDocReaderContent(activeDoc.root, activeDoc.path, undefined, {
            pageStart: start,
            pageEnd: start + 24,
          });
          if (reqId !== reqIdRef.current) return;
          setSelectedDoc((prev) => (prev ? { ...prev, content } : prev));
        } else if (activeDoc.source === "local") {
          const content = await parseLocalUploadedDoc(activeDoc.file);
          if (reqId !== reqIdRef.current) return;
          setSelectedDoc((prev) => (prev ? { ...prev, content } : prev));
        }
      } catch (err) {
        if (reqId !== reqIdRef.current) return;
        setDocError(err instanceof Error ? err.message : "Extraction texte du PDF impossible.");
      } finally {
        if (reqId === reqIdRef.current) setDocLoading(false);
      }
    },
    [activeDoc, pdfHashPage],
  );

  const matchCount = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    const txt = activeDoc?.content?.text;
    if (!q || !txt) return 0;
    let count = 0;
    let pos = 0;
    const lower = txt.toLowerCase();
    while ((pos = lower.indexOf(q, pos)) !== -1) {
      count += 1;
      pos += q.length;
    }
    return count;
  }, [activeDoc?.content?.text, findQuery]);

  const handleCopyText = useCallback(async () => {
    const txt = activeDoc?.content?.text;
    if (!txt || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(txt);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard permission errors
    }
  }, [activeDoc?.content?.text]);

  const renderTree = (nodes: DocTreeNode[], depth = 0): React.ReactNode =>
    nodes.map((node) => {
      if (node.type === "dir") {
        const isOpen = Boolean(expandedDirs[node.path] || searchQuery.trim());
        return (
          <div key={`dir:${node.path}`}>
            <button
              type="button"
              className={styles.dirBtn}
              style={{ paddingLeft: 8 + depth * 14 }}
              onClick={() => setExpandedDirs((prev) => ({ ...prev, [node.path]: !isOpen }))}
            >
              {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              {isOpen ? <FolderOpen size={14} /> : <Folder size={14} />}
              <span className={styles.fileName}>{node.name}</span>
              <span className={styles.countBadge}>{node.file_count}</span>
            </button>
            {isOpen && renderTree(node.children, depth + 1)}
          </div>
        );
      }
      const isSelected =
        activeDoc?.source === "library" &&
        activeDoc.root === selectedRoot &&
        activeDoc.path === node.path;
      const extClass =
        node.ext === "pdf"
          ? `${styles.extBadge} ${styles.extPdf}`
          : node.ext === "doc" || node.ext === "docx" || node.ext === "rtf"
            ? `${styles.extBadge} ${styles.extDoc}`
            : styles.extBadge;
      return (
        <button
          key={`file:${node.path}`}
          type="button"
          className={`${styles.fileBtn} ${isSelected ? styles.fileBtnActive : ""}`}
          style={{ paddingLeft: 14 + depth * 14 }}
          title={`${node.name} (${formatFileSize(node.size_bytes)})`}
          onClick={() => void openLibraryFile(selectedRoot, node.path, node.name, node.ext, node.size_bytes)}
        >
          {fileIconForExt(node.ext)}
          <span className={styles.fileName}>{node.name}</span>
          <span className={extClass}>{node.ext}</span>
        </button>
      );
    });

  const standaloneHref = useMemo(() => {
    if (activeDoc?.source === "library") {
      return buildStandaloneStudioHref("doc-reader", {
        tab: activeDoc.root,
        q: activeDoc.path,
      });
    }
    return buildStandaloneStudioHref("doc-reader", { tab: selectedRoot });
  }, [activeDoc, selectedRoot]);

  const paperClass =
    paperTheme === "sepia"
      ? `${styles.readerScroll} ${styles.paperSepia}`
      : paperTheme === "night"
        ? `${styles.readerScroll} ${styles.paperNight}`
        : styles.readerScroll;

  const handleAddCustomRoot = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!newRootPath.trim()) return;
      setAddingRoot(true);
      setAddRootError(null);
      try {
        const res = await addDocReaderRoot(newRootLabel.trim(), newRootPath.trim());
        setRoots(res.roots);
        setSelectedRoot(res.root.id);
        setShowAddRoot(false);
        setNewRootLabel("");
        setNewRootPath("");
      } catch (err) {
        setAddRootError(err instanceof Error ? err.message : "Impossible d'ajouter ce dossier.");
      } finally {
        setAddingRoot(false);
      }
    },
    [newRootLabel, newRootPath],
  );

  const handleDeleteSelectedRoot = useCallback(async () => {
    const current = roots.find((r) => r.id === selectedRoot);
    if (!current || current.builtin !== false) return;
    if (confirmDeleteRootId !== current.id) {
      setConfirmDeleteRootId(current.id);
      return;
    }
    try {
      const updated = await deleteDocReaderRoot(current.id);
      setRoots(updated);
      setConfirmDeleteRootId(null);
      setSelectedRoot(updated[0]?.id ?? "bourse");
    } catch (err) {
      setAddRootError(err instanceof Error ? err.message : "Suppression impossible.");
    }
  }, [confirmDeleteRootId, roots, selectedRoot]);

  const handleSendToBrain = useCallback(async () => {
    if (!activeDoc || activeDoc.source === "external") return;
    setSendingToBrain(true);
    setBrainError(null);
    setBrainSuccess(null);
    try {
      const folder = brainFolder.trim() || "Documents";
      const spanPages = Math.max(1, brainPageEnd - brainPageStart + 1);
      const effectiveOcrMode: DocReaderOcrMode =
        !isOffline && activeDoc.ext === "pdf" && spanPages <= 40 ? brainOcrMode : "none";
      const res =
        activeDoc.source === "library"
          ? await sendLibraryDocToBrain({
              root: activeDoc.root,
              path: activeDoc.path,
              folder,
              theme: brainTheme,
              ocr_mode: effectiveOcrMode,
              use_ocr: effectiveOcrMode !== "none",
              ...(activeDoc.ext === "pdf" && pdfMeta && pdfMeta.page_count > 1
                ? {
                    page_start: Math.max(1, brainPageStart),
                    page_end: Math.max(Math.max(1, brainPageStart), brainPageEnd),
                    chapter_title: brainChapterTitle.trim() || undefined,
                  }
                : {}),
            })
          : await sendUploadDocToBrain(activeDoc.file, folder, brainTheme, effectiveOcrMode);
      setBrainSuccess(res);
      setShowBrainExport(false);
      if (res.ocr_fallback_warning) {
        setOcrFallbackModalMsg(res.ocr_fallback_warning);
      }
    } catch (err) {
      setBrainError(err instanceof Error ? err.message : "Envoi vers le 2ᵉ Cerveau impossible.");
    } finally {
      setSendingToBrain(false);
    }
  }, [activeDoc, brainChapterTitle, brainFolder, brainOcrMode, brainPageEnd, brainPageStart, brainTheme, isOffline, pdfMeta]);

  const selectedRootMeta = useMemo(
    () => roots.find((r) => r.id === selectedRoot) ?? null,
    [roots, selectedRoot],
  );

  const isPdfActive = Boolean(activeDoc?.pdfUrl);
  const showTextToolbar = Boolean(activeDoc && (!isPdfActive || pdfViewMode === "text"));

  const summaryDocTarget = useMemo<SummaryDocTarget | null>(() => {
    if (!activeDoc) return null;
    if (activeDoc.source === "library") {
      return {
        docId: `lib:${activeDoc.root}:${activeDoc.path}`,
        source: "library",
        name: activeDoc.name,
        ext: activeDoc.ext,
        root: activeDoc.root,
        path: activeDoc.path,
      };
    }
    if (activeDoc.source === "local") {
      return {
        docId: `local:${activeDoc.id}`,
        source: "local",
        name: activeDoc.name,
        ext: activeDoc.ext,
        file: activeDoc.file,
      };
    }
    return {
      docId: `ext:${activeDoc.id}`,
      source: "external",
      name: activeDoc.name,
      ext: activeDoc.ext,
      pdfUrl: activeDoc.pdfUrl,
      text: activeDoc.content?.text ?? null,
    };
  }, [activeDoc]);

  return (
    <div
      className={styles.shell}
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        const dropped = e.dataTransfer.files?.[0];
        if (dropped) void openLocalPcFile(dropped);
      }}
    >
      <div className={`${styles.body} ${!sidebarOpen ? styles.bodyNoSidebar : ""}`}>
        {sidebarOpen && (
          <aside className={styles.sidebar} aria-label="Explorateur de documents">
            <div className={styles.sidebarHead}>
              <div className={styles.rootRow}>
                <select
                  aria-label="Bibliothèque locale"
                  className={styles.rootSelect}
                  value={selectedRoot}
                  onChange={(e) => setSelectedRoot(e.target.value)}
                >
                  {roots.length === 0 ? (
                    <option value="bourse">Bibliothèque Bourse</option>
                  ) : (
                    roots.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label} ({r.file_count})
                      </option>
                    ))
                  )}
                </select>
                <button
                  type="button"
                  className={styles.toolBtn}
                  title="Ajouter un dossier local persisté"
                  onClick={() => {
                    setShowAddRoot((v) => !v);
                    setAddRootError(null);
                  }}
                >
                  <FolderPlus size={13} />
                </button>
                {selectedRootMeta && selectedRootMeta.builtin === false && (
                  <button
                    type="button"
                    className={styles.toolBtn}
                    title={
                      confirmDeleteRootId === selectedRootMeta.id
                        ? "Cliquer à nouveau pour confirmer le retrait"
                        : "Retirer ce dossier personnalisé"
                    }
                    onClick={() => void handleDeleteSelectedRoot()}
                    style={
                      confirmDeleteRootId === selectedRootMeta.id
                        ? { borderColor: "#dc2626", color: "#dc2626" }
                        : undefined
                    }
                  >
                    <Trash2 size={13} />
                  </button>
                )}
                <button
                  type="button"
                  className={styles.toolBtn}
                  title="Actualiser la liste"
                  onClick={() => void loadTree(selectedRoot, searchQuery)}
                >
                  <RefreshCw size={13} />
                </button>
              </div>

              {showAddRoot && (
                <form className={styles.inlineCard} onSubmit={(e) => void handleAddCustomRoot(e)}>
                  <strong>Ajouter un dossier local (persisté)</strong>
                  <input
                    type="text"
                    className={styles.inlineInput}
                    placeholder="Nom affiché (ex. Rapports Annuels)"
                    value={newRootLabel}
                    onChange={(e) => setNewRootLabel(e.target.value)}
                  />
                  <input
                    type="text"
                    className={styles.inlineInput}
                    placeholder="Chemin absolu (ex. /home/chabert/Documents/...)"
                    value={newRootPath}
                    onChange={(e) => setNewRootPath(e.target.value)}
                    required
                  />
                  {addRootError && <span className={styles.inlineError}>{addRootError}</span>}
                  <div className={styles.inlineCardRow}>
                    <button
                      type="submit"
                      className={`${styles.toolBtn} ${styles.toolBtnActive}`}
                      disabled={addingRoot}
                    >
                      {addingRoot ? "Ajout…" : "Ajouter & lister"}
                    </button>
                    <button
                      type="button"
                      className={styles.toolBtn}
                      onClick={() => setShowAddRoot(false)}
                    >
                      Annuler
                    </button>
                  </div>
                </form>
              )}

              <div className={styles.searchWrap}>
                <Search size={14} className={styles.searchIcon} />
                <input
                  type="search"
                  className={styles.searchInput}
                  placeholder="Filtrer un PDF, dossier, doc…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept={DOC_READER_ACCEPT}
                hidden
                onChange={(e) => {
                  const picked = e.target.files?.[0];
                  if (picked) void openLocalPcFile(picked);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                className={`${styles.dropZone} ${dragActive ? styles.dropZoneActive : ""}`}
                onClick={() => fileInputRef.current?.click()}
              >
                <FolderUp size={15} />
                <span>Ouvrir un fichier local (.pdf, .doc, .txt…)</span>
              </button>
            </div>

            <div className={styles.treeScroll}>
              {recentLocals.length > 0 && (
                <div>
                  <div className={styles.sectionLabel}>Ouverts depuis votre PC</div>
                  {recentLocals.map((item) => {
                    const ext = (item.file.name.split(".").pop() || "txt").toLowerCase();
                    const isSelected = activeDoc?.source === "local" && activeDoc.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`${styles.fileBtn} ${isSelected ? styles.fileBtnActive : ""}`}
                        onClick={() => void openLocalPcFile(item.file)}
                      >
                        {fileIconForExt(ext)}
                        <span className={styles.fileName}>{item.file.name}</span>
                        <span className={styles.extBadge}>{ext}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className={styles.sectionLabel}>
                Bibliothèque locale ({treeTotal} {treeTotal > 1 ? "docs" : "doc"})
              </div>

              {treeLoading && treeEntries.length === 0 ? (
                <div className={styles.loadingState}>
                  <LoaderCircle size={18} className="animate-spin" />
                  <span>Chargement de la bibliothèque…</span>
                </div>
              ) : treeError ? (
                <div className={styles.errorState}>
                  <AlertTriangle size={18} />
                  <span>{treeError}</span>
                </div>
              ) : treeEntries.length === 0 ? (
                <div className={styles.emptyState}>
                  <span>Aucun document trouvé dans ce dossier.</span>
                </div>
              ) : (
                renderTree(treeEntries)
              )}
            </div>
          </aside>
        )}

        <section className={styles.viewer} aria-label="Visionneuse de document">
          <div className={styles.toolbar}>
            <button
              type="button"
              className={styles.toolBtn}
              title={sidebarOpen ? "Masquer l'explorateur" : "Afficher l'explorateur"}
              onClick={() => setSidebarOpen((v) => !v)}
            >
              {sidebarOpen ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
            </button>

            <div className={styles.docTitleGroup}>
              <BookOpen size={15} />
              <span className={styles.docTitle}>
                {activeDoc ? activeDoc.name : "Sélectionnez un document ou glissez un fichier ici"}
              </span>
              {activeDoc && "sizeBytes" in activeDoc && activeDoc.sizeBytes ? (
                <span className={styles.docMeta}>
                  {formatFileSize(activeDoc.sizeBytes)}
                  {pdfMeta ? ` · ${pdfMeta.page_count.toLocaleString("fr-FR")} p.` : ""}
                </span>
              ) : null}
            </div>

            <div className={styles.toolbarActions}>
              <AiPremiumToggle scope="doc-reader" compact />
              {pdfMeta && pdfMeta.outline.length > 0 && (
                <button
                  type="button"
                  className={`${styles.toolBtn} ${showOutline ? styles.toolBtnActive : ""}`}
                  onClick={() => setShowOutline((v) => !v)}
                  title="Ouvrir le sommaire / chapitres intégrés du PDF"
                >
                  <ListTree size={13} />
                  <span>Sommaire ({pdfMeta.outline.length})</span>
                </button>
              )}
              {isPdfActive && activeDoc?.source !== "external" && (
                <>
                  <button
                    type="button"
                    className={`${styles.toolBtn} ${pdfViewMode === "pdf" ? styles.toolBtnActive : ""}`}
                    onClick={() => void handleTogglePdfMode("pdf")}
                  >
                    Vue PDF
                  </button>
                  <button
                    type="button"
                    className={`${styles.toolBtn} ${pdfViewMode === "text" ? styles.toolBtnActive : ""}`}
                    onClick={() => void handleTogglePdfMode("text")}
                  >
                    Texte extrait
                  </button>
                </>
              )}

              {showTextToolbar && (
                <>
                  <input
                    type="search"
                    aria-label="Rechercher dans le document"
                    className={styles.findInput}
                    placeholder="Chercher dans le doc…"
                    value={findQuery}
                    onChange={(e) => setFindQuery(e.target.value)}
                  />
                  {findQuery.trim() && (
                    <span className={styles.docMeta}>{matchCount} rés.</span>
                  )}
                  <button
                    type="button"
                    className={styles.toolBtn}
                    title="Réduire la police"
                    onClick={() => setFontSizePx((s) => Math.max(12, s - 1))}
                  >
                    A−
                  </button>
                  <button
                    type="button"
                    className={styles.toolBtn}
                    title="Agrandir la police"
                    onClick={() => setFontSizePx((s) => Math.min(22, s + 1))}
                  >
                    A+
                  </button>
                  <button
                    type="button"
                    className={styles.toolBtn}
                    title="Changer l'ambiance de lecture"
                    onClick={() =>
                      setPaperTheme((t) => (t === "auto" ? "sepia" : t === "sepia" ? "night" : "auto"))
                    }
                  >
                    {paperTheme === "auto" ? "Auto" : paperTheme === "sepia" ? "Sépia" : "Nuit"}
                  </button>
                  {activeDoc?.content?.text && (
                    <button type="button" className={styles.toolBtn} onClick={() => void handleCopyText()}>
                      {copied ? <Check size={13} /> : <Copy size={13} />}
                      <span>{copied ? "Copié" : "Copier"}</span>
                    </button>
                  )}
                </>
              )}

              {activeDoc && (
                <button
                  type="button"
                  className={`${styles.toolBtn} ${showSummary ? styles.toolBtnActive : ""}`}
                  title={
                    isOffline
                      ? "Ouvrir le résumé IA (consulte le résumé déjà en cache ; génération désactivée hors-ligne)"
                      : "Extraction texte rapide & résumé / analyse par modèle rapide"
                  }
                  onClick={() => setShowSummary((v) => !v)}
                >
                  <Sparkles size={13} />
                  <span>Résumé IA</span>
                </button>
              )}

              {activeDoc && activeDoc.source !== "external" && (
                <button
                  type="button"
                  className={`${styles.toolBtn} ${showBrainExport ? styles.toolBtnActive : ""}`}
                  title="Envoyer ce document vers le Deuxième Cerveau et générer une page HTML5"
                  onClick={() => {
                    setShowBrainExport((v) => !v);
                    setBrainError(null);
                    setBrainSuccess(null);
                    if (activeDoc.source === "library" && activeDoc.root === "bourse") {
                      setBrainFolder("Bourse");
                    } else {
                      setBrainFolder("Documents");
                    }
                  }}
                >
                  <Brain size={13} />
                  <span>→ 2ᵉ Cerveau (HTML)</span>
                </button>
              )}

              {activeDoc?.source === "library" && (
                <a
                  href={activeDoc.downloadUrl}
                  download={activeDoc.name}
                  className={styles.toolBtn}
                  title="Télécharger le document"
                >
                  <Download size={13} />
                </a>
              )}

              {isPdfActive && activeDoc?.pdfUrl && (
                <a
                  href={activeDoc.pdfUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.toolBtn}
                  title="Ouvrir le PDF brut dans un onglet navigateur"
                >
                  <ExternalLink size={13} />
                  <span>PDF</span>
                </a>
              )}

              {!hideOpenInTab && (
                <a
                  href={standaloneHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.toolBtn}
                  title="Ouvrir le Lecteur de Documents dans son propre onglet"
                >
                  <ExternalLink size={13} />
                  <span>{compact ? "Ouvrir l'onglet Lecteur" : "Nouvel onglet"}</span>
                </a>
              )}
            </div>
          </div>

          {showBrainExport && activeDoc && activeDoc.source !== "external" && (
            <div className={styles.brainBar}>
              <Brain size={14} />
              <strong>Envoyer vers 2ᵉ Cerveau + Page HTML5 :</strong>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <span>Dossier</span>
                <input
                  type="text"
                  className={styles.findInput}
                  style={{ width: 120 }}
                  value={brainFolder}
                  onChange={(e) => setBrainFolder(e.target.value)}
                />
              </label>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <span>Thème HTML</span>
                <select
                  className={styles.findInput}
                  style={{ width: 120 }}
                  value={brainTheme}
                  onChange={(e) => setBrainTheme(e.target.value as BrainHtmlTheme)}
                >
                  <option value="editorial">Éditorial</option>
                  <option value="dark">Sombre</option>
                  <option value="sepia">Sépia</option>
                  <option value="magazine">Magazine</option>
                  <option value="minimal">Minimaliste</option>
                </select>
              </label>
              {activeDoc.source === "library" && activeDoc.ext === "pdf" && pdfMeta && pdfMeta.page_count > 1 && (
                <>
                  {pdfMeta.outline.length > 0 && (
                    <select
                      aria-label="Choisir un chapitre du PDF"
                      className={styles.findInput}
                      style={{ width: 190 }}
                      value={brainChapterTitle}
                      onChange={(e) => {
                        const chosen = pdfMeta.outline.find((o) => o.title === e.target.value);
                        if (chosen) {
                          setBrainChapterTitle(chosen.title);
                          setBrainPageStart(chosen.page);
                          setBrainPageEnd(Math.min(chosen.end_page, chosen.page + 79));
                        } else {
                          setBrainChapterTitle("");
                        }
                      }}
                    >
                      <option value="">Chapitre (optionnel)…</option>
                      {pdfMeta.outline.map((item, idx) => (
                        <option key={`${idx}-${item.page}`} value={item.title}>
                          p.{item.page} · {item.title.slice(0, 48)}
                        </option>
                      ))}
                    </select>
                  )}
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <span>Pages</span>
                    <input
                      type="number"
                      min={1}
                      max={pdfMeta.page_count}
                      className={styles.findInput}
                      style={{ width: 68 }}
                      value={brainPageStart}
                      onChange={(e) => setBrainPageStart(Math.max(1, Number(e.target.value) || 1))}
                    />
                    <span>à</span>
                    <input
                      type="number"
                      min={brainPageStart}
                      max={pdfMeta.page_count}
                      className={styles.findInput}
                      style={{ width: 68 }}
                      value={brainPageEnd}
                      onChange={(e) => setBrainPageEnd(Math.max(brainPageStart, Number(e.target.value) || brainPageStart))}
                    />
                    <span className={styles.docMeta}>(max 80 p.)</span>
                  </label>
                </>
              )}
              {activeDoc.ext === "pdf" && (
                <label
                  style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
                  title={
                    isOffline
                      ? "Mode Hors-Ligne : extraction texte locale uniquement"
                      : brainPageEnd - brainPageStart + 1 > 40
                        ? "Tranche > 40 pages : extraction texte locale uniquement"
                        : "Choisir le moteur d'extraction (≤ 40 pages)"
                  }
                >
                  <span>Extraction</span>
                  <select
                    aria-label="Mode d'extraction PDF"
                    className={styles.findInput}
                    style={{ width: 225 }}
                    value={isOffline || brainPageEnd - brainPageStart + 1 > 40 ? "none" : brainOcrMode}
                    disabled={isOffline || brainPageEnd - brainPageStart + 1 > 40}
                    onChange={(e) => setBrainOcrMode(e.target.value as DocReaderOcrMode)}
                  >
                    <option value="none">Extraction texte (local, gratuit)</option>
                    <option value="vertex">Extraction avec description des images (Vertex AI · ≤ 40 p.)</option>
                    <option value="mistral">Extraction avec les images (Mistral OCR · repli Vertex)</option>
                  </select>
                </label>
              )}
              <button
                type="button"
                className={`${styles.toolBtn} ${styles.toolBtnActive}`}
                disabled={sendingToBrain}
                onClick={() => void handleSendToBrain()}
              >
                {sendingToBrain ? (
                  <>
                    <LoaderCircle size={13} className="animate-spin" />
                    <span>Création HTML…</span>
                  </>
                ) : (
                  <span>Créer dans le 2ᵉ Cerveau</span>
                )}
              </button>
              <button
                type="button"
                className={styles.toolBtn}
                onClick={() => setShowBrainExport(false)}
              >
                Annuler
              </button>
              {brainError && <span className={styles.inlineError}>{brainError}</span>}
            </div>
          )}

          {brainSuccess && (
            <div className={styles.brainSuccessBar}>
              <Check size={14} />
              <span>
                Note &amp; page HTML <strong>{brainSuccess.html_filename || brainSuccess.title}</strong> créées dans{" "}
                <strong>2ᵉ Cerveau / {brainSuccess.folder}</strong>
                {brainSuccess.images_count && brainSuccess.images_count > 0
                  ? ` (${brainSuccess.images_count} ${brainSuccess.images_count > 1 ? "figures incluses" : "figure incluse"}${brainSuccess.ocr_used ? " · OCR" : ""})`
                  : brainSuccess.ocr_used
                    ? " (OCR)"
                    : ""}
                .
              </span>
              <a
                href={brainSuccess.brain_url}
                target="_blank"
                rel="noopener noreferrer"
                className={`${styles.toolBtn} ${styles.toolBtnActive}`}
              >
                <ExternalLink size={13} />
                <span>Ouvrir dans le 2ᵉ Cerveau</span>
              </a>
              <button
                type="button"
                className={styles.toolBtn}
                onClick={() => setBrainSuccess(null)}
              >
                Fermer
              </button>
            </div>
          )}

          {showOutline && pdfMeta && pdfMeta.outline.length > 0 && (
            <div className={styles.outlineBar}>
              <div className={styles.inlineCardRow}>
                <strong>Sommaire du PDF ({pdfMeta.outline.length} chapitres)</strong>
                <input
                  type="search"
                  className={styles.findInput}
                  style={{ width: 220 }}
                  placeholder="Filtrer un chapitre ou une année…"
                  value={outlineFilter}
                  onChange={(e) => setOutlineFilter(e.target.value)}
                />
                <button type="button" className={styles.toolBtn} onClick={() => setShowOutline(false)}>
                  Fermer
                </button>
              </div>
              <div className={styles.outlineList}>
                {pdfMeta.outline
                  .filter((o) => !outlineFilter.trim() || o.title.toLowerCase().includes(outlineFilter.trim().toLowerCase()))
                  .map((item, idx) => (
                    <button
                      key={`out-${idx}-${item.page}`}
                      type="button"
                      className={styles.outlineItem}
                      style={{ paddingLeft: 8 + Math.min(item.level, 3) * 14 }}
                      onClick={() => handleSelectOutlineChapter(item)}
                    >
                      <span className={styles.fileName}>{item.title}</span>
                      <span className={styles.docMeta}>
                        p. {item.page}–{item.end_page}
                      </span>
                    </button>
                  ))}
              </div>
            </div>
          )}

          {isPdfActive &&
            pdfViewMode === "text" &&
            activeDoc?.source === "library" &&
            activeDoc.content?.page_count &&
            activeDoc.content.page_count > 1 && (
              <div className={styles.paginationBar}>
                <button
                  type="button"
                  className={styles.toolBtn}
                  disabled={(activeDoc.content.page_start ?? 1) <= 1 || docLoading}
                  onClick={() => {
                    const prevEnd = Math.max(1, (activeDoc.content?.page_start ?? 1) - 1);
                    const prevStart = Math.max(1, prevEnd - 24);
                    void loadLibraryPdfRange(activeDoc.root, activeDoc.path, prevStart, prevEnd);
                  }}
                >
                  ◀ 25 p. préc.
                </button>
                <strong>
                  Pages {activeDoc.content.page_start ?? 1}–{activeDoc.content.page_end ?? 1} /{" "}
                  {activeDoc.content.page_count.toLocaleString("fr-FR")}
                </strong>
                <button
                  type="button"
                  className={styles.toolBtn}
                  disabled={(activeDoc.content.page_end ?? 1) >= activeDoc.content.page_count || docLoading}
                  onClick={() => {
                    const nextStart = Math.min(
                      activeDoc.content?.page_count ?? 1,
                      (activeDoc.content?.page_end ?? 1) + 1,
                    );
                    const nextEnd = Math.min(activeDoc.content?.page_count ?? 1, nextStart + 24);
                    void loadLibraryPdfRange(activeDoc.root, activeDoc.path, nextStart, nextEnd);
                  }}
                >
                  25 p. suiv. ▶
                </button>
                <form
                  style={{ display: "inline-flex", alignItems: "center", gap: 5, marginLeft: "auto" }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const p = Math.max(1, Math.min(activeDoc.content?.page_count ?? 1, Number(jumpPageInput) || 1));
                    void loadLibraryPdfRange(
                      activeDoc.root,
                      activeDoc.path,
                      p,
                      Math.min(activeDoc.content?.page_count ?? p, p + 24),
                    );
                    setPdfHashPage(p);
                  }}
                >
                  <span>Aller page</span>
                  <input
                    type="number"
                    min={1}
                    max={activeDoc.content.page_count}
                    className={styles.findInput}
                    style={{ width: 74 }}
                    placeholder={String(activeDoc.content.page_start ?? 1)}
                    value={jumpPageInput}
                    onChange={(e) => setJumpPageInput(e.target.value)}
                  />
                  <button type="submit" className={styles.toolBtn}>
                    OK
                  </button>
                </form>
              </div>
            )}

          <div className={`${styles.stage} ${showSummary && summaryDocTarget ? styles.stageWithSummary : ""}`}>
            <div className={styles.stageMain}>
            {!activeDoc ? (
              <div className={styles.emptyState}>
                <BookOpen size={34} />
                <strong>Lecteur de Documents multi-formats (100 % hors-ligne)</strong>
                <p style={{ maxWidth: "52ch", margin: 0, fontSize: "0.86rem" }}>
                  Cliquez sur un PDF ou document de votre bibliothèque locale à gauche, ou glissez-déposez un fichier
                  depuis votre ordinateur (<code>.pdf</code>, <code>.doc</code>, <code>.docx</code>, <code>.rtf</code>,{" "}
                  <code>.txt</code>, <code>.md</code>, <code>.csv</code>, <code>.json</code>, <code>.itf</code>).
                </p>
                <button
                  type="button"
                  className={`${styles.toolBtn} ${styles.toolBtnActive}`}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <FolderUp size={14} /> Ouvrir un fichier depuis mon PC
                </button>
              </div>
            ) : docLoading ? (
              <div className={styles.loadingState}>
                <LoaderCircle size={24} className="animate-spin" />
                <span>Chargement du document…</span>
              </div>
            ) : docError ? (
              <div className={styles.errorState}>
                <AlertTriangle size={24} />
                <strong>Impossible d&apos;afficher ce document</strong>
                <span>{docError}</span>
              </div>
            ) : isPdfActive && pdfViewMode === "pdf" && activeDoc.pdfUrl ? (
              <iframe
                key={`${activeDoc.pdfUrl}#page=${pdfHashPage ?? 1}`}
                src={pdfHashPage ? `${activeDoc.pdfUrl}#page=${pdfHashPage}` : activeDoc.pdfUrl}
                title={activeDoc.name}
                className={styles.pdfFrame}
              />
            ) : activeDoc.content?.kind === "html" ? (
              <iframe
                key={`html:${activeDoc.name}`}
                srcDoc={activeDoc.content.text}
                sandbox=""
                title={activeDoc.name}
                className={styles.pdfFrame}
                style={{ background: "#ffffff" }}
              />
            ) : activeDoc.content?.kind === "csv" && activeDoc.content.rows ? (
              <div className={paperClass}>
                <div className={styles.csvWrap}>
                  <table className={styles.csvTable}>
                    {activeDoc.content.rows.length > 0 && (
                      <thead>
                        <tr>
                          {activeDoc.content.rows[0].map((cell, ci) => (
                            <th key={`h-${ci}`}>{renderHighlightedText(cell, findQuery)}</th>
                          ))}
                        </tr>
                      </thead>
                    )}
                    <tbody>
                      {activeDoc.content.rows.slice(1).map((row, ri) => (
                        <tr key={`r-${ri}`}>
                          {row.map((cell, ci) => (
                            <td key={`c-${ri}-${ci}`}>{renderHighlightedText(cell, findQuery)}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : activeDoc.content?.kind === "markdown" && !findQuery.trim() ? (
              <div className={paperClass}>
                <div className={styles.readerPaper} style={{ fontSize: `${fontSizePx}px` }}>
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{activeDoc.content.text}</ReactMarkdown>
                </div>
              </div>
            ) : activeDoc.content ? (
              <div className={paperClass}>
                <div className={styles.readerPaper} style={{ fontSize: `${fontSizePx}px` }}>
                  {activeDoc.content.truncated && (
                    <p style={{ fontSize: "0.8rem", opacity: 0.75 }}>
                      Aperçu tronqué aux premiers 300 000 caractères pour préserver la fluidité.
                    </p>
                  )}
                  {activeDoc.content.kind === "json" || activeDoc.ext === "itf" ? (
                    <pre>{renderHighlightedText(activeDoc.content.text, findQuery)}</pre>
                  ) : (
                    <div style={{ whiteSpace: "pre-wrap" }}>
                      {renderHighlightedText(
                        activeDoc.content.text || "(Aucun texte extractible — utilisez la Vue PDF.)",
                        findQuery,
                      )}
                    </div>
                  )}
                  {activeDoc.content.tables && activeDoc.content.tables.length > 0 && (
                    <div style={{ marginTop: 24, display: "flex", flexDirection: "column", gap: 16 }}>
                      {activeDoc.content.tables.map((tbl, ti) => (
                        <div key={`tbl-${ti}`} className={styles.csvWrap}>
                          <table className={styles.csvTable}>
                            <tbody>
                              {tbl.map((row, ri) => (
                                <tr key={`tr-${ti}-${ri}`}>
                                  {row.map((cell, ci) => (
                                    <td key={`td-${ti}-${ri}-${ci}`}>
                                      {renderHighlightedText(cell, findQuery)}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : null}
            </div>
            {showSummary && summaryDocTarget && (
              <DocReaderSummaryDrawer
                doc={summaryDocTarget}
                pdfMeta={activeDoc?.source === "library" ? pdfMeta : null}
                pdfHashPage={pdfHashPage}
                isOffline={isOffline}
                onClose={() => setShowSummary(false)}
              />
            )}
          </div>
        </section>
      </div>

      {ocrFallbackModalMsg && (
        <div
          className="finance-submodal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Repli OCR sur Vertex AI"
          onClick={() => setOcrFallbackModalMsg(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: 480,
              width: "92vw",
              borderRadius: 14,
              padding: "20px 22px",
              background: "var(--bg-surface, var(--card, #ffffff))",
              color: "var(--ink-primary, var(--foreground, #0f172a))",
              border: "1px solid var(--border-subtle, var(--border, #cbd5e1))",
              boxShadow: "0 20px 50px rgba(15, 23, 42, 0.25)",
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: "0.96rem" }}>
              <AlertTriangle size={18} style={{ color: "#d97706", flexShrink: 0 }} />
              <span>Bascule OCR : Mistral → Vertex AI</span>
            </div>
            <p style={{ margin: 0, fontSize: "0.86rem", lineHeight: 1.55 }}>{ocrFallbackModalMsg}</p>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
              {brainSuccess?.brain_url && (
                <a
                  href={brainSuccess.brain_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${styles.toolBtn} ${styles.toolBtnActive}`}
                  onClick={() => setOcrFallbackModalMsg(null)}
                >
                  <ExternalLink size={13} />
                  <span>Ouvrir dans le 2ᵉ Cerveau</span>
                </a>
              )}
              <button
                type="button"
                className={styles.toolBtn}
                onClick={() => setOcrFallbackModalMsg(null)}
              >
                Compris
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
