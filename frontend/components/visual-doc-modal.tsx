"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  AudioLines,
  BookOpen,
  Camera,
  Check,
  CircleAlert,
  Code2,
  Copy,
  ExternalLink,
  Eye,
  FileImage,
  FileText,
  Globe,
  Image as ImageIcon,
  Languages,
  Layers,
  Link2,
  LoaderCircle,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  Save,
  Send,
  Sparkles,
  Trash2,
  Unlink,
  Upload,
  Users,
  X,
} from "lucide-react";
import {
  deleteVisualDoc,
  errorMessage,
  getFamilyGroup,
  getVisualDoc,
  ingestVisualDoc,
  listVisualDocs,
  renameVisualDocLink,
  resumeVisualDocIngest,
  shareVisualDocWithFamily,
  translateVisualDoc,
  updateVisualDoc,
  uploadVisualDocCover,
  VISUAL_DOC_CATEGORIES,
  VISUAL_DOC_LANGUAGES,
  type FamilyMember,
  type VisualDocCategoryId,
  type VisualDocDetail,
  type VisualDocLanguageId,
  type VisualDocSummary,
  type VisualDocVisionMode,
} from "@/lib/api";
import { VisualDocBookReader } from "./visual-doc-book-reader";
import { VisualDocGallery } from "./visual-doc-gallery";
import { VisualDocIngestProgress, isVisualDocIngestActive } from "./visual-doc-ingest-progress";
import { VisualDocQaPanel } from "./visual-doc-qa-panel";
import { VisualDocLinksPanel } from "./visual-doc-links-panel";
import { slicePagesForMarkdownView } from "@/lib/visual-doc-book-nav";
import styles from "./visual-doc-modal.module.css";
import { StudioFullscreenButton, useStudioFullscreen } from "./studio-modal-controls";
import { OfflineModeToggle } from "./offline-mode-toggle";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";

const VISUAL_DOC_MODEL_STORAGE_KEY = "clair_visual_doc_model";

function toCompactVisualDocSummary(doc: VisualDocSummary): VisualDocSummary {
  return {
    id: doc.id,
    slug: doc.slug,
    title: doc.title,
    filename: doc.filename,
    source_type: doc.source_type,
    doc_category: doc.doc_category,
    doc_category_label: doc.doc_category_label,
    work_language: doc.work_language,
    work_language_label: doc.work_language_label,
    forum_label: doc.forum_label,
    ocr_model: doc.ocr_model,
    vision_enriched: doc.vision_enriched,
    vision_mode: doc.vision_mode,
    ingest_status: doc.ingest_status,
    ingest_stage: doc.ingest_stage,
    ingest_done: doc.ingest_done,
    ingest_total: doc.ingest_total,
    ingest_error: doc.ingest_error,
    page_count: doc.page_count,
    figure_count: doc.figure_count,
    link_count: doc.link_count,
    supplementary_docs: doc.supplementary_docs,
    has_custom_cover: doc.has_custom_cover,
    cover_url: doc.cover_url,
    compiled_chars: doc.compiled_chars,
    warnings: doc.warnings,
    created_at: doc.created_at,
    updated_at: doc.updated_at,
  };
}

const VISUAL_DOC_ANALYSIS_MODELS = [
  { id: "google/gemini-3.8-flash", label: "Gemini 3.8 Flash", hint: "Rapide & économique · 1M" },
  { id: "google/gemini-4-hydrogen", label: "Gemini 4 Hydrogen", hint: "Raisonnement poussé · 1M" },
  { id: "google/gemini-4-neon", label: "Gemini 4 Neon", hint: "Analyse experte · 1M" },
] as const;

export interface VisualDocModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeConversationId?: string | null;
  attachedDocIds: string[];
  onAttachToConversation?: (doc: VisualDocSummary) => Promise<void> | void;
  onDetachFromConversation?: (docId: string) => Promise<void> | void;
  onStartChatWithDoc: (doc: VisualDocSummary, modelId?: string) => Promise<void> | void;
  onStartVoiceWithDoc?: (doc: VisualDocSummary, modelId?: string) => Promise<void> | void;
  initialDocId?: string | null;
  initialTab?: "library" | "ingest";
  ocrEnabled?: boolean;
  demoMode?: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

function guessCategoryFromName(name: string): VisualDocCategoryId | null {
  const low = name.toLowerCase();
  if (/\b(regles?|règles?|rulebook|rules|plateau|cartes|extension|bgg)\b/.test(low)) return "boardgame";
  if (/\b(jdr|ttrpg|donjons?|campagne|bestiaire|pathfinder|cthulhu)\b/.test(low)) return "rpg_lore";
  if (/\b(semestriel|trimestriel|annuel|urd|10-k|10-q|earnings|financier|bilan)\b/.test(low)) return "financial";
  if (/\b(arxiv|étude|etude|study|thesis|thèse|pubmed|preprint|scientifique)\b/.test(low)) return "scientific";
  if (/\b(contrat|bail|cgv|cgu|juridique|décret|decret|assurance)\b/.test(low)) return "legal";
  if (/\b(posologie|clinique|protocole|médical|medical|notice|patient)\b/.test(low)) return "medical";
  if (/\b(cours|chapitre|exercice|examen|corrigé|corrige|td|tp)\b/.test(low)) return "educational";
  if (/\b(datasheet|installation|câblage|cablage|firmware|api|manuel)\b/.test(low)) return "technical";
  return null;
}

function findCategorySpec(catId?: string) {
  return VISUAL_DOC_CATEGORIES.find((c) => c.id === catId) || VISUAL_DOC_CATEGORIES[VISUAL_DOC_CATEGORIES.length - 1];
}

export function VisualDocModal({
  isOpen,
  onClose,
  activeConversationId,
  attachedDocIds,
  onAttachToConversation,
  onDetachFromConversation,
  onStartChatWithDoc,
  onStartVoiceWithDoc,
  initialDocId = null,
  initialTab = "library",
  ocrEnabled = true,
  demoMode = false,
}: VisualDocModalProps) {
  const { isFullscreen, toggleFullscreen, backdropFsAttr, modalFsAttr } = useStudioFullscreen(false);
  const { isOffline } = useOfflineMode();
  const [tab, setTab] = useState<"library" | "ingest">(isOffline ? "library" : initialTab);
  const [analysisModel, setAnalysisModel] = useState<string>(() => {
    if (typeof window !== "undefined") {
      const saved = window.localStorage.getItem(VISUAL_DOC_MODEL_STORAGE_KEY);
      if (saved && VISUAL_DOC_ANALYSIS_MODELS.some((m) => m.id === saved)) {
        return saved;
      }
    }
    return VISUAL_DOC_ANALYSIS_MODELS[0].id;
  });
  const [docs, setDocs] = useState<VisualDocSummary[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(initialDocId);
  const [detail, setDetail] = useState<VisualDocDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailSubTab, setDetailSubTab] = useState<"book" | "links" | "figures" | "pages" | "markdown">("book");
  const [activeVolumeId, setActiveVolumeId] = useState<string | null>(null);
  const [markdownDraft, setMarkdownDraft] = useState("");
  const [markdownEditMode, setMarkdownEditMode] = useState(false);
  const [mdSliceIndex, setMdSliceIndex] = useState(0);
  const [showAllMdPages, setShowAllMdPages] = useState(false);
  const [visibleFiguresCount, setVisibleFiguresCount] = useState(60);
  const [visiblePagesCount, setVisiblePagesCount] = useState(60);
  const [savingMd, setSavingMd] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);
  const [error, setError] = useState("");
  const [statusNotice, setStatusNotice] = useState("");
  const [busyAction, setBusyAction] = useState(false);
  const [translatingDoc, setTranslatingDoc] = useState(false);
  const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>([]);
  const [familyGroupName, setFamilyGroupName] = useState<string | null>(null);
  const [familyShareDoc, setFamilyShareDoc] = useState<VisualDocSummary | null>(null);
  const [familyShareMode, setFamilyShareMode] = useState<"copy" | "move">("copy");
  const [familySelectedIds, setFamilySelectedIds] = useState<string[]>([]);
  const [sharingFamily, setSharingFamily] = useState(false);

  // État d'ingestion
  const [queuedFiles, setQueuedFiles] = useState<File[]>([]);
  const [queuedSuppFiles, setQueuedSuppFiles] = useState<File[]>([]);
  const [coverFileInput, setCoverFileInput] = useState<File | null>(null);
  const [titleInput, setTitleInput] = useState("");
  const [categoryInput, setCategoryInput] = useState<VisualDocCategoryId>("boardgame");
  const [workLanguageInput, setWorkLanguageInput] = useState<VisualDocLanguageId>("fr");
  const [queuedLinks, setQueuedLinks] = useState<string[]>([]);
  const [linkDraftInput, setLinkDraftInput] = useState("");
  const [visionMode, setVisionMode] = useState<VisualDocVisionMode>("smart");
  const [ingesting, setIngesting] = useState(false);
  const [resumingDocId, setResumingDocId] = useState<string | null>(null);
  const [uploadingDetailCover, setUploadingDetailCover] = useState(false);
  const [renamingDetail, setRenamingDetail] = useState(false);
  const [detailTitleDraft, setDetailTitleDraft] = useState("");
  const [renamingVolumeId, setRenamingVolumeId] = useState<string | null>(null);
  const [volumeTitleDraft, setVolumeTitleDraft] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const [primarySourceMode, setPrimarySourceMode] = useState<"files" | "youtube">("files");
  const [primaryYoutubeUrl, setPrimaryYoutubeUrl] = useState("");
  const [showPrimaryYtEmbed, setShowPrimaryYtEmbed] = useState(false);
  const [zoomedAsset, setZoomedAsset] = useState<{ src: string; caption: string } | null>(null);

  const pdfInputRef = useRef<HTMLInputElement>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const suppIngestInputRef = useRef<HTMLInputElement>(null);
  const ingestCoverInputRef = useRef<HTMLInputElement>(null);
  const detailCoverInputRef = useRef<HTMLInputElement>(null);

  // Aperçus miniatures temporaires pour la file d'images à ingérer
  const previewUrls = useMemo(
    () => queuedFiles.map((file) => (file.type.startsWith("image/") ? URL.createObjectURL(file) : null)),
    [queuedFiles],
  );
  useEffect(() => {
    return () => {
      for (const u of previewUrls) {
        if (u) URL.revokeObjectURL(u);
      }
    };
  }, [previewUrls]);

  // Chargement de la bibliothèque et du foyer familial à l'ouverture
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    (async () => {
      setError("");
      setStatusNotice("");
      setTab(initialTab);
      setLoadingList(true);
      try {
        const [items, fam] = await Promise.all([
          listVisualDocs(),
          getFamilyGroup().catch(() => null),
        ]);
        if (cancelled) return;
        setDocs(items);
        if (fam && fam.id) {
          setFamilyGroupName(fam.name || null);
          setFamilyMembers((fam.members || []).filter((m) => !m.is_current && m.active));
        } else {
          setFamilyGroupName(null);
          setFamilyMembers([]);
        }
        if (initialDocId && items.some((d) => d.id === initialDocId)) {
          setSelectedDocId(initialDocId);
        } else {
          setSelectedDocId(null);
          if (items.length === 0) {
            setTab("ingest");
          }
        }
      } catch (err) {
        if (!cancelled) setError(errorMessage(err));
      } finally {
        if (!cancelled) setLoadingList(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen, initialDocId, initialTab]);

  // Chargement du détail du document sélectionné
  useEffect(() => {
    if (!isOpen || !selectedDocId) return;
    let cancelled = false;
    (async () => {
      setLoadingDetail(true);
      try {
        const loaded = await getVisualDoc(selectedDocId);
        if (cancelled) return;
        setDetail(loaded);
        setActiveVolumeId(null);
        setMarkdownDraft(loaded.compiled_markdown || "");
        setMdSliceIndex(0);
        setShowAllMdPages(false);
        setVisibleFiguresCount(60);
        setVisiblePagesCount(60);
        setDetailSubTab("book");
      } catch (err) {
        if (!cancelled) setError(errorMessage(err));
      } finally {
        if (!cancelled) setLoadingDetail(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen, selectedDocId]);

  useEffect(() => {
    if (!isOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (zoomedAsset) setZoomedAsset(null);
        else if (!ingesting) onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, zoomedAsset, ingesting, onClose]);

  const activeDetail = selectedDocId && detail?.id === selectedDocId ? detail : null;
  const hasActiveIngest = useMemo(
    () =>
      docs.some((d) => isVisualDocIngestActive(d.ingest_status)) ||
      isVisualDocIngestActive(detail?.ingest_status),
    [docs, detail?.ingest_status],
  );

  // Polling léger actif uniquement tant qu'au moins un document est en ingestion asynchrone
  useEffect(() => {
    if (!isOpen || !hasActiveIngest) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const [items, refreshedDetail] = await Promise.all([
          listVisualDocs(),
          selectedDocId ? getVisualDoc(selectedDocId).catch(() => null) : Promise.resolve(null),
        ]);
        if (cancelled) return;
        setDocs(items);
        if (refreshedDetail && refreshedDetail.id === selectedDocId) {
          setDetail(refreshedDetail);
          if (!markdownEditMode) {
            setMarkdownDraft(refreshedDetail.compiled_markdown || "");
          }
        }
      } catch {
        // Ignorer une erreur réseau transitoire durant le polling
      }
    }, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isOpen, hasActiveIngest, selectedDocId, markdownEditMode]);

  const supplementaryDocs = useMemo(() => {
    if (!activeDetail?.external_links) return [];
    return activeDetail.external_links.filter((l) => l.link_type === "document");
  }, [activeDetail]);

  const activeSuppDoc = useMemo(() => {
    if (!activeVolumeId) return null;
    return supplementaryDocs.find((s) => s.id === activeVolumeId) || null;
  }, [activeVolumeId, supplementaryDocs]);

  const displayedDoc = useMemo<VisualDocDetail | null>(() => {
    if (!activeDetail) return null;
    if (!activeSuppDoc) return activeDetail;
    const suppMd = activeSuppDoc.compiled_markdown || activeSuppDoc.extracted_text || activeSuppDoc.summary_markdown || "";
    const suppPages =
      Array.isArray(activeSuppDoc.pages) && activeSuppDoc.pages.length > 0
        ? activeSuppDoc.pages
        : [
            {
              page: 1,
              page_image: "",
              page_image_url: "",
              compiled_markdown: `## [p. 1]\n\n${suppMd}`,
              figures: [],
            },
          ];
    return {
      ...activeDetail,
      id: `${activeDetail.id}:${activeSuppDoc.id}`,
      title: `${activeSuppDoc.title}${activeSuppDoc.doc_role_label ? ` — ${activeSuppDoc.doc_role_label}` : ""}`,
      page_count: activeSuppDoc.page_count || suppPages.length,
      figure_count: activeSuppDoc.figure_count || suppPages.reduce((acc, p) => acc + (p.figures?.length || 0), 0),
      compiled_markdown: suppMd,
      pages: suppPages,
    };
  }, [activeDetail, activeSuppDoc]);

  const allFigures = useMemo(() => {
    if (!displayedDoc?.pages) return [];
    return displayedDoc.pages.flatMap((p) => (p.figures || []).map((fig) => ({ ...fig, page: p.page })));
  }, [displayedDoc]);

  if (!isOpen) return null;

  function addFiles(fileList: FileList | File[] | null) {
    if (!fileList) return;
    const incoming = Array.from(fileList);
    if (!incoming.length) return;
    setError("");

    const pdf = incoming.find((f) => f.name.toLowerCase().endsWith(".pdf") || f.type === "application/pdf");
    if (pdf) {
      setQueuedFiles([pdf]);
      const cleanedTitle = pdf.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").trim();
      if (!titleInput.trim()) {
        setTitleInput(cleanedTitle);
      }
      const guessed = guessCategoryFromName(cleanedTitle);
      if (guessed) setCategoryInput(guessed);
      return;
    }

    const images = incoming.filter((f) => /\.(png|jpe?g|webp)$/i.test(f.name) || f.type.startsWith("image/"));
    if (!images.length) {
      setError("Formats acceptés : 1 fichier PDF ou une série d'images PNG, JPEG ou WebP.");
      return;
    }
    setQueuedFiles((prev) => {
      const base = prev.length === 1 && prev[0].name.toLowerCase().endsWith(".pdf") ? [] : prev;
      return [...base, ...images].slice(0, 100);
    });
    if (images[0]) {
      const cleanedImgTitle = images[0].name.replace(/\.(png|jpe?g|webp)$/i, "").replace(/[_-]+/g, " ").trim();
      if (!titleInput.trim()) {
        setTitleInput(cleanedImgTitle);
      }
      const guessed = guessCategoryFromName(cleanedImgTitle);
      if (guessed) setCategoryInput(guessed);
    }
  }

  function moveQueuedFile(index: number, delta: -1 | 1) {
    setQueuedFiles((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  }

  function removeQueuedFile(index: number) {
    setQueuedFiles((prev) => prev.filter((_, idx) => idx !== index));
  }

  function addQueuedLinksFromDraft() {
    const incoming = linkDraftInput
      .split(/[\r\n,\s]+/)
      .map((u) => u.trim())
      .filter((u) => /^https?:\/\//i.test(u));
    if (!incoming.length) return;
    setQueuedLinks((prev) => Array.from(new Set([...prev, ...incoming])).slice(0, 25));
    setLinkDraftInput("");
  }

  async function handleIngestSubmit(e: React.FormEvent) {
    e.preventDefault();
    const isYoutubePrimary = primarySourceMode === "youtube";
    const trimmedYtUrl = primaryYoutubeUrl.trim();
    if (ingesting) return;
    if (isYoutubePrimary ? !trimmedYtUrl : !queuedFiles.length) return;
    setIngesting(true);
    setError("");
    const pendingDraftUrls = linkDraftInput
      .split(/[\r\n,\s]+/)
      .map((u) => u.trim())
      .filter((u) => /^https?:\/\//i.test(u));
    const allInitialLinks = Array.from(new Set([...queuedLinks, ...pendingDraftUrls])).slice(0, 25);
    try {
      const created = await ingestVisualDoc({
        files: isYoutubePrimary ? undefined : queuedFiles,
        youtubeUrl: isYoutubePrimary ? trimmedYtUrl : undefined,
        supplementaryFiles: queuedSuppFiles.length > 0 ? queuedSuppFiles : undefined,
        coverImage: coverFileInput,
        title: titleInput.trim() || undefined,
        docCategory: categoryInput,
        workLanguage: workLanguageInput,
        links: allInitialLinks.length > 0 ? allInitialLinks : undefined,
        visionMode,
        asyncIngest: !isYoutubePrimary,
      });
      setDocs((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
      setSelectedDocId(created.id);
      setDetail(created);
      setShowPrimaryYtEmbed(false);
      setMarkdownDraft(created.compiled_markdown || "");
      setDetailSubTab("book");
      setQueuedFiles([]);
      setPrimaryYoutubeUrl("");
      setQueuedSuppFiles([]);
      setCoverFileInput(null);
      setQueuedLinks([]);
      setLinkDraftInput("");
      setTitleInput("");
      setTab("library");
      if (isVisualDocIngestActive(created.ingest_status)) {
        setStatusNotice("Ingestion grand format lancée en arrière-plan : progression suivie en direct.");
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setIngesting(false);
    }
  }

  async function handleResumeIngest(docId: string) {
    if (resumingDocId) return;
    setResumingDocId(docId);
    setError("");
    setStatusNotice("");
    try {
      const resumed = await resumeVisualDocIngest(docId);
      setDocs((prev) => prev.map((d) => (d.id === resumed.id ? { ...d, ...resumed } : d)));
      if (detail?.id === resumed.id) {
        setDetail(resumed);
      }
      setStatusNotice("Reprise de l'ingestion lancée à partir du dernier checkpoint.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setResumingDocId(null);
    }
  }

  async function handleSaveMarkdown() {
    if (!detail || savingMd) return;
    setSavingMd(true);
    setError("");
    try {
      const updated = await updateVisualDoc(detail.id, { compiled_markdown: markdownDraft });
      setDetail(updated);
      setDocs((prev) => prev.map((d) => (d.id === updated.id ? { ...d, ...updated } : d)));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSavingMd(false);
    }
  }

  async function handleChangeCategory(docId: string, nextCategory: string) {
    setError("");
    try {
      const updated = await updateVisualDoc(docId, { doc_category: nextCategory });
      setDetail(updated);
      setDocs((prev) => prev.map((d) => (d.id === updated.id ? { ...d, ...updated } : d)));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function handleChangeWorkLanguage(docId: string, nextLang: string) {
    setError("");
    setStatusNotice("");
    try {
      const updated = await updateVisualDoc(docId, { work_language: nextLang });
      setDetail(updated);
      setDocs((prev) => prev.map((d) => (d.id === updated.id ? { ...d, ...updated } : d)));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function handleTranslateDoc(doc: VisualDocDetail) {
    const targetLang = doc.work_language || "fr";
    if (targetLang === "auto" || translatingDoc) return;
    setTranslatingDoc(true);
    setError("");
    setStatusNotice("");
    try {
      const updated = await translateVisualDoc(doc.id, targetLang);
      setDetail(updated);
      setMarkdownDraft(updated.compiled_markdown || "");
      setDocs((prev) => prev.map((d) => (d.id === updated.id ? { ...d, ...updated } : d)));
      const langLabel = updated.work_language_label || targetLang;
      setStatusNotice(`Document traduit intégralement en ${langLabel} (images WebP conservées).`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setTranslatingDoc(false);
    }
  }

  function openFamilyShare(doc: VisualDocSummary) {
    setError("");
    setStatusNotice("");
    setFamilyShareDoc(doc);
    setFamilyShareMode("copy");
    setFamilySelectedIds(familyMembers.length === 1 ? [familyMembers[0].id] : familyMembers.map((m) => m.id));
  }

  function toggleFamilyRecipient(memberId: string) {
    if (familyShareMode === "move") {
      setFamilySelectedIds([memberId]);
      return;
    }
    setFamilySelectedIds((prev) =>
      prev.includes(memberId) ? prev.filter((id) => id !== memberId) : [...prev, memberId],
    );
  }

  async function handleConfirmFamilyShare(e: React.FormEvent) {
    e.preventDefault();
    if (!familyShareDoc || !familySelectedIds.length || sharingFamily) return;
    setSharingFamily(true);
    setError("");
    setStatusNotice("");
    try {
      const res = await shareVisualDocWithFamily(familyShareDoc.id, {
        targetUserIds: familyShareMode === "move" ? [familySelectedIds[0]] : familySelectedIds,
        mode: familyShareMode,
      });
      const names = res.recipients.map((r) => r.username).join(", ");
      if (res.mode === "move") {
        setDocs((prev) => prev.filter((d) => d.id !== familyShareDoc.id));
        if (selectedDocId === familyShareDoc.id) {
          setSelectedDocId(null);
          setDetail(null);
        }
        if (attachedDocIds.includes(familyShareDoc.id) && onDetachFromConversation) {
          await onDetachFromConversation(familyShareDoc.id);
        }
        setStatusNotice(`« ${familyShareDoc.title} » a été transféré à ${names}.`);
      } else {
        setStatusNotice(
          `Copie de « ${familyShareDoc.title} » envoyée à ${names} (sans relancer l'OCR).`,
        );
      }
      setFamilyShareDoc(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSharingFamily(false);
    }
  }

  async function handleDeleteDoc(docId: string) {
    if (busyAction) return;
    setBusyAction(true);
    setError("");
    try {
      await deleteVisualDoc(docId);
      const remaining = docs.filter((d) => d.id !== docId);
      setDocs(remaining);
      if (selectedDocId === docId) {
        setSelectedDocId(null);
        setDetail(null);
      }
      if (attachedDocIds.includes(docId) && onDetachFromConversation) {
        await onDetachFromConversation(docId);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyAction(false);
    }
  }

  const isSelectedAttached = Boolean(activeDetail && attachedDocIds.includes(activeDetail.id));

  return (
    <div
      className={styles.backdrop}
      data-studio-backdrop-fullscreen={backdropFsAttr}
      role="dialog"
      aria-modal="true"
      aria-labelledby="visual-doc-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !ingesting) onClose();
      }}
    >
      <div
        className={styles.modal}
        data-studio-modal-fullscreen={modalFsAttr}
        onClick={(e) => e.stopPropagation()}
      >
        <header className={styles.header}>
          <div className={styles.headerLeft}>
            <div className={styles.headerIcon}>
              <BookOpen size={20} />
            </div>
            <div>
              <h2 id="visual-doc-modal-title" className={styles.headerTitle}>
                Documents Illustrés · Règles &amp; Manuels (Mistral OCR)
              </h2>
              <p className={styles.headerSubtitle}>
                Compile un PDF ou une liste d&apos;images en Markdown enrichi avec schémas WebP cliquables et pages de secours `[p. X]`.
              </p>
            </div>
          </div>
          <div className={styles.headerRight}>
            <label
              className={styles.analysisModelPicker}
              title="Modèle Google utilisé pour l'analyse et les questions sur vos documents"
            >
              <Sparkles size={13} />
              <select
                className={styles.analysisModelSelect}
                value={analysisModel}
                onChange={(e) => {
                  const next = e.target.value;
                  setAnalysisModel(next);
                  try {
                    window.localStorage.setItem(VISUAL_DOC_MODEL_STORAGE_KEY, next);
                  } catch {
                    // ignore storage errors
                  }
                }}
                aria-label="Modèle IA pour l'analyse de documents"
              >
                {VISUAL_DOC_ANALYSIS_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} ({m.hint})
                  </option>
                ))}
              </select>
            </label>
            <div className={styles.modeTabs} role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "library"}
                className={`${styles.modeTab} ${tab === "library" ? styles.modeTabActive : ""}`}
                onClick={() => {
                  setTab("library");
                  setSelectedDocId(null);
                }}
                disabled={ingesting}
              >
                <Layers size={14} />
                <span>Bibliothèque ({docs.length})</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "ingest"}
                className={`${styles.modeTab} ${tab === "ingest" ? styles.modeTabActive : ""}`}
                onClick={() => setTab("ingest")}
                disabled={ingesting || isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
              >
                <Plus size={14} />
                <span>Ingérer un document</span>
              </button>
            </div>
            <OfflineModeToggle variant="compact" />
            <StudioFullscreenButton
              isFullscreen={isFullscreen}
              onToggle={toggleFullscreen}
              className={styles.closeBtn}
              size={16}
            />
            <button
              type="button"
              className={styles.closeBtn}
              onClick={onClose}
              disabled={ingesting}
              aria-label="Fermer les documents illustrés"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        {error && (
          <div className={styles.errorBanner} role="alert">
            <CircleAlert size={16} />
            <span>{error}</span>
          </div>
        )}

        {statusNotice && (
          <div className={styles.successBanner} role="status">
            <Check size={16} />
            <span>{statusNotice}</span>
            <button
              type="button"
              className={styles.bannerDismissBtn}
              onClick={() => setStatusNotice("")}
              aria-label="Fermer la notification"
            >
              <X size={13} />
            </button>
          </div>
        )}

        {!ocrEnabled && !demoMode && (
          <div className={styles.errorBanner} role="status">
            <CircleAlert size={16} />
            <span>
              <code>MISTRAL_API_KEY</code> n&apos;est pas configurée côté serveur : configurez-la dans <code>.env</code> pour lancer l&apos;ingestion Mistral OCR.
            </span>
          </div>
        )}

        <div className={styles.body}>
          {tab === "ingest" ? (
            <form className={styles.ingestWrap} onSubmit={(e) => void handleIngestSubmit(e)}>
              <div style={{ display: "flex", gap: 8, marginBottom: 10 }} role="tablist" aria-label="Source principale">
                <button
                  type="button"
                  role="tab"
                  aria-selected={primarySourceMode === "files"}
                  disabled={ingesting}
                  className={primarySourceMode === "files" ? styles.primaryBtn : styles.secondaryBtn}
                  onClick={() => setPrimarySourceMode("files")}
                >
                  <FileText size={14} />
                  <span>PDF / Images</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={primarySourceMode === "youtube"}
                  disabled={ingesting}
                  className={primarySourceMode === "youtube" ? styles.primaryBtn : styles.secondaryBtn}
                  onClick={() => setPrimarySourceMode("youtube")}
                >
                  <Play size={14} />
                  <span>Vidéo YouTube</span>
                </button>
              </div>
              <input
                ref={pdfInputRef}
                type="file"
                accept=".pdf,application/pdf"
                style={{ display: "none" }}
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <input
                ref={imgInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                multiple
                style={{ display: "none" }}
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = "";
                }}
              />

              {primarySourceMode === "youtube" ? (
                <div className={styles.workLanguageCard} style={{ marginBottom: 12 }}>
                  <div className={styles.field}>
                    <label htmlFor="vdoc-primary-youtube-url">
                      URL de la vidéo YouTube principale (transcript horodaté extrait automatiquement)
                    </label>
                    <input
                      id="vdoc-primary-youtube-url"
                      type="url"
                      className={styles.textInput}
                      value={primaryYoutubeUrl}
                      onChange={(e) => setPrimaryYoutubeUrl(e.target.value)}
                      placeholder="https://www.youtube.com/watch?v=... ou https://youtu.be/..."
                      disabled={ingesting}
                    />
                  </div>
                  <small className={styles.workLanguageHint}>
                    L&apos;agent IA exploitera le transcript complet ainsi que tous vos documents complémentaires (PDF, FAQ, autres vidéos) en donnant des liens directs vers la minute exacte de la vidéo.
                  </small>
                </div>
              ) : (
                <div
                  className={`${styles.dropzone} ${dragActive ? styles.dropzoneActive : ""}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                    addFiles(e.dataTransfer.files);
                  }}
                  onClick={() => pdfInputRef.current?.click()}
                >
                  <div className={styles.dropzoneIcon}>
                    <Upload size={22} />
                  </div>
                  <h3>Glissez un livret PDF ou une série de photos de pages</h3>
                  <p>
                    Jusqu&apos;à <strong>400 pages · 150 Mo</strong> : Mistral OCR découpe par lots, extrait les schémas en <code>.webp</code> et sauvegarde chaque page en secours avec reprise sur erreur.
                  </p>
                  <div className={styles.dropzoneActions} onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      disabled={ingesting}
                      onClick={() => pdfInputRef.current?.click()}
                    >
                      <FileText size={14} />
                      <span>Choisir un PDF</span>
                    </button>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      disabled={ingesting}
                      onClick={() => imgInputRef.current?.click()}
                    >
                      <FileImage size={14} />
                      <span>Choisir une liste d&apos;images</span>
                    </button>
                  </div>
                </div>
              )}

              {primarySourceMode === "files" && queuedFiles.length > 0 && (
                <div className={styles.selectedFiles}>
                  <div className={styles.selectedFilesHeader}>
                    <span>
                      {queuedFiles.length === 1 && queuedFiles[0].name.toLowerCase().endsWith(".pdf")
                        ? "PDF prêt à être compilé"
                        : `${queuedFiles.length} page${queuedFiles.length > 1 ? "s" : ""} image${queuedFiles.length > 1 ? "s" : ""} (ordre de lecture respecté)`}
                    </span>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      disabled={ingesting}
                      onClick={() => setQueuedFiles([])}
                    >
                      Tout effacer
                    </button>
                  </div>
                  <div className={styles.fileQueue}>
                    {queuedFiles.map((file, idx) => (
                      <div key={`${file.name}-${idx}`} className={styles.fileRow}>
                        <span className={styles.filePageNum}>
                          {file.name.toLowerCase().endsWith(".pdf") ? "PDF" : `Page ${idx + 1}`}
                        </span>
                        {previewUrls[idx] ? (
                          <img src={previewUrls[idx]!} alt={file.name} className={styles.fileThumb} />
                        ) : (
                          <FileText size={18} />
                        )}
                        <span className={styles.fileName} title={file.name}>
                          {file.name}
                        </span>
                        <span className={styles.fileSize}>{formatBytes(file.size)}</span>
                        {queuedFiles.length > 1 && (
                          <div className={styles.fileRowBtns}>
                            <button
                              type="button"
                              className={styles.miniIconBtn}
                              disabled={idx === 0 || ingesting}
                              onClick={() => moveQueuedFile(idx, -1)}
                              title="Monter cette page"
                            >
                              <ArrowUp size={13} />
                            </button>
                            <button
                              type="button"
                              className={styles.miniIconBtn}
                              disabled={idx === queuedFiles.length - 1 || ingesting}
                              onClick={() => moveQueuedFile(idx, 1)}
                              title="Descendre cette page"
                            >
                              <ArrowDown size={13} />
                            </button>
                          </div>
                        )}
                        <button
                          type="button"
                          className={styles.miniIconBtn}
                          disabled={ingesting}
                          onClick={() => removeQueuedFile(idx)}
                          title="Retirer"
                        >
                          <X size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className={styles.categoryPickerBlock}>
                <div className={styles.categoryPickerHeader}>
                  <label>Type de document &amp; Forums spécialisés associés</label>
                  <span className={styles.categoryForumHint}>
                    <Globe size={12} />
                    <span>
                      Sources interrogées en renfort :{" "}
                      <strong>{findCategorySpec(categoryInput).forumLabel}</strong>
                    </span>
                  </span>
                </div>
                <div className={styles.categoryGrid} role="radiogroup" aria-label="Type de document">
                  {VISUAL_DOC_CATEGORIES.map((cat) => {
                    const active = categoryInput === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        disabled={ingesting}
                        className={`${styles.categoryChip} ${active ? styles.categoryChipActive : ""}`}
                        onClick={() => setCategoryInput(cat.id)}
                        title={`${cat.label} — Forums : ${cat.forumLabel}`}
                      >
                        <span className={styles.categoryEmoji}>{cat.emoji}</span>
                        <span className={styles.categoryChipText}>
                          <strong>{cat.shortLabel}</strong>
                          <small>{cat.forumLabel}</small>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className={styles.workLanguageCard}>
                <div className={styles.workLanguageHeader}>
                  <label htmlFor="vdoc-work-language" className={styles.workLanguageLabel}>
                    <Languages size={14} />
                    <span>Langue de travail sur ce document</span>
                  </label>
                  <select
                    id="vdoc-work-language"
                    className={styles.workLanguageSelect}
                    value={workLanguageInput}
                    onChange={(e) => setWorkLanguageInput(e.target.value as VisualDocLanguageId)}
                    disabled={ingesting}
                  >
                    {VISUAL_DOC_LANGUAGES.map((lang) => (
                      <option key={lang.id} value={lang.id}>
                        {lang.flag} {lang.label}
                        {lang.nativeLabel !== lang.label && lang.id !== "auto" ? ` (${lang.nativeLabel})` : ""}
                      </option>
                    ))}
                  </select>
                </div>
                <small className={styles.workLanguageHint}>
                  Ex. importez un document en anglais et choisissez <strong>Français</strong> : descriptions de schémas, synthèses et réponses IA seront en français tout en conservant les termes exacts originaux en référence.
                </small>
              </div>

              <div className={styles.formGrid}>
                <div className={styles.field}>
                  <label htmlFor="vdoc-title">Nom du document / jeu / étude (recommandé pour cibler les forums)</label>
                  <input
                    id="vdoc-title"
                    type="text"
                    className={styles.textInput}
                    value={titleInput}
                    onChange={(e) => setTitleInput(e.target.value)}
                    placeholder="Ex : Res Arcana, Wingspan, Air Liquide S1 2026, Étude CRISPR…"
                    maxLength={200}
                    disabled={ingesting}
                  />
                </div>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <input
                    ref={ingestCoverInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                    style={{ display: "none" }}
                    onChange={(e) => {
                      if (e.target.files?.[0]) setCoverFileInput(e.target.files[0]);
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    disabled={ingesting}
                    onClick={() => ingestCoverInputRef.current?.click()}
                    title="Choisir une image de couverture personnalisée pour la carte de la bibliothèque"
                  >
                    <Camera size={14} />
                    <span>{coverFileInput ? `Image : ${coverFileInput.name.slice(0, 18)}` : "Image de couverture"}</span>
                  </button>
                  <button
                    type="submit"
                    className={styles.primaryBtn}
                    title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                    disabled={
                      ingesting ||
                      isOffline ||
                      (primarySourceMode === "youtube" ? !primaryYoutubeUrl.trim() : !queuedFiles.length)
                    }
                  >
                    {ingesting ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}
                    <span>
                      {ingesting
                        ? primarySourceMode === "youtube"
                          ? "Extraction du transcript YouTube…"
                          : "Compilation Mistral OCR + WebP…"
                        : primarySourceMode === "youtube"
                          ? "Importer la vidéo & transcript"
                          : "Ingérer & Compiler"}
                    </span>
                  </button>
                </div>
              </div>

              <div className={styles.ingestLinksBox}>
                <input
                  ref={suppIngestInputRef}
                  type="file"
                  multiple
                  accept=".pdf,.docx,.txt,.md,.csv,.json,.png,.jpg,.jpeg,.webp"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      const incoming = Array.from(e.target.files);
                      setQueuedSuppFiles((prev) => [...prev, ...incoming].slice(0, 15));
                    }
                    e.target.value = "";
                  }}
                />
                <div className={styles.categoryPickerHeader}>
                  <label htmlFor="vdoc-initial-links">
                    Documents complémentaires (FAQ, Errata, Extension…) &amp; Liens (Forums, YouTube) — Optionnel, ajoutable aussi après coup
                  </label>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    disabled={ingesting}
                    onClick={() => suppIngestInputRef.current?.click()}
                  >
                    <Plus size={13} />
                    <span>Joindre FAQ / Doc (PDF, Word, MD…)</span>
                  </button>
                </div>
                <div className={styles.ingestLinksInputRow}>
                  <input
                    id="vdoc-initial-links"
                    type="text"
                    className={styles.textInput}
                    value={linkDraftInput}
                    onChange={(e) => setLinkDraftInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addQueuedLinksFromDraft();
                      }
                    }}
                    placeholder="Ou collez un lien BoardGameGeek, site ou vidéo YouTube (https://…) puis Entrée"
                    disabled={ingesting}
                  />
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    disabled={!linkDraftInput.trim() || ingesting}
                    onClick={addQueuedLinksFromDraft}
                  >
                    <Plus size={14} />
                    <span>Ajouter le lien</span>
                  </button>
                </div>
                {(queuedSuppFiles.length > 0 || queuedLinks.length > 0) && (
                  <div className={styles.queuedLinksPills}>
                    {queuedSuppFiles.map((sf, idx) => (
                      <span key={`sf-${sf.name}-${idx}`} className={styles.queuedLinkChip} title={sf.name}>
                        <span>📜</span>
                        <span className={styles.queuedLinkUrl}>
                          {sf.name} ({formatBytes(sf.size)})
                        </span>
                        <button
                          type="button"
                          onClick={() => setQueuedSuppFiles((prev) => prev.filter((_, i) => i !== idx))}
                          disabled={ingesting}
                          aria-label="Retirer ce document complémentaire"
                        >
                          <X size={12} />
                        </button>
                      </span>
                    ))}
                    {queuedLinks.map((u, idx) => {
                      const isYt = /youtube\.com|youtu\.be/i.test(u);
                      const isForum = /boardgamegeek|reddit|trictrac|cwowd|stackoverflow|stackexchange|forum|thread/i.test(u);
                      return (
                        <span key={u} className={styles.queuedLinkChip} title={u}>
                          <span>{isYt ? "🎬" : isForum ? "💬" : "🌐"}</span>
                          <span className={styles.queuedLinkUrl}>{u}</span>
                          <button
                            type="button"
                            onClick={() => setQueuedLinks((prev) => prev.filter((_, i) => i !== idx))}
                            disabled={ingesting}
                            aria-label="Retirer ce lien"
                          >
                            <X size={12} />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className={styles.workLanguageCard}>
                <div className={styles.workLanguageHeader}>
                  <label htmlFor="vdoc-vision-mode" className={styles.workLanguageLabel}>
                    <Sparkles size={14} />
                    <span>Enrichissement Vision IA des illustrations</span>
                  </label>
                  <select
                    id="vdoc-vision-mode"
                    className={styles.workLanguageSelect}
                    value={visionMode}
                    onChange={(e) => setVisionMode(e.target.value as VisualDocVisionMode)}
                    disabled={ingesting}
                  >
                    <option value="smart">Schémas &amp; tableaux uniquement (Recommandé · rapide)</option>
                    <option value="all">Toutes les images (inclut artworks décoratifs)</option>
                    <option value="none">Désactivé (Mistral OCR seul)</option>
                  </select>
                </div>
                <small className={styles.workLanguageHint}>
                  Toutes les figures restent extraites en WebP ; le mode recommandé ignore uniquement les artworks purement décoratifs pour accélérer les livres de 250–400 pages.
                </small>
              </div>

              {ingesting && (
                <div className={styles.ingestingBox} role="status">
                  <LoaderCircle size={22} className="spin" />
                  <div>
                    <strong>Ingestion en cours…</strong>
                    <p>
                      Rendu des pages complètes en WebP (`pypdfium2`), appel Mistral OCR avec extraction des figures et compilation du Markdown enrichi.
                    </p>
                  </div>
                </div>
              )}
            </form>
          ) : !selectedDocId ? (
            <VisualDocGallery
              docs={docs}
              loading={loadingList}
              attachedDocIds={attachedDocIds}
              onSelectDoc={(docId) => setSelectedDocId(docId)}
              onStartChatWithDoc={async (doc) => {
                await onStartChatWithDoc(toCompactVisualDocSummary(doc), analysisModel);
                onClose();
              }}
              onStartVoiceWithDoc={
                onStartVoiceWithDoc
                  ? async (doc) => {
                      await onStartVoiceWithDoc(toCompactVisualDocSummary(doc), analysisModel);
                      onClose();
                    }
                  : undefined
              }
              onDeleteDoc={handleDeleteDoc}
              onResumeIngest={handleResumeIngest}
              resumingDocId={resumingDocId}
              onDocCoverUpdated={(updated) => {
                setDocs((prev) => prev.map((d) => (d.id === updated.id ? { ...d, ...updated } : d)));
                if (detail?.id === updated.id) setDetail(updated);
              }}
              hasFamilyMembers={familyMembers.length > 0}
              onShareWithFamily={openFamilyShare}
              onOpenIngest={() => setTab("ingest")}
              onError={setError}
            />
          ) : (
            <div className={styles.fullDetailLayout}>
              <input
                ref={detailCoverInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                style={{ display: "none" }}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f || !activeDetail) return;
                  setUploadingDetailCover(true);
                  setError("");
                  try {
                    const updated = await uploadVisualDocCover(activeDetail.id, f);
                    setDetail(updated);
                    setDocs((prev) => prev.map((d) => (d.id === updated.id ? { ...d, ...updated } : d)));
                  } catch (err) {
                    setError(errorMessage(err));
                  } finally {
                    setUploadingDetailCover(false);
                    if (detailCoverInputRef.current) detailCoverInputRef.current.value = "";
                  }
                }}
              />
              <section className={styles.detailPane}>
                {loadingDetail ? (
                  <div className={styles.emptyState}>
                    <LoaderCircle size={22} className="spin" />
                    <span>Chargement du document compilé…</span>
                  </div>
                ) : !activeDetail ? (
                  <div className={styles.emptyState}>
                    <BookOpen size={28} />
                    <p>Document introuvable.</p>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      onClick={() => setSelectedDocId(null)}
                    >
                      <ArrowLeft size={14} />
                      <span>Retour à la bibliothèque</span>
                    </button>
                  </div>
                ) : (
                  <>
                    <div className={styles.detailHeader}>
                      <div className={styles.detailTitleRow}>
                        <button
                          type="button"
                          className={styles.backToGalleryBtn}
                          onClick={() => setSelectedDocId(null)}
                          title="Revenir à la galerie des documents"
                        >
                          <ArrowLeft size={15} />
                          <span>Bibliothèque</span>
                        </button>
                        <div className={styles.detailTitleBlock}>
                          {renamingDetail ? (
                            <form
                              className={styles.detailRenameForm}
                              onSubmit={async (e) => {
                                e.preventDefault();
                                const cleaned = detailTitleDraft.trim();
                                if (!cleaned || busyAction) return;
                                setBusyAction(true);
                                setError("");
                                try {
                                  const updated = await updateVisualDoc(activeDetail.id, { title: cleaned });
                                  setDetail(updated);
                                  setDocs((prev) =>
                                    prev.map((d) => (d.id === updated.id ? { ...d, ...updated } : d)),
                                  );
                                  setRenamingDetail(false);
                                } catch (err) {
                                  setError(errorMessage(err));
                                } finally {
                                  setBusyAction(false);
                                }
                              }}
                            >
                              <input
                                type="text"
                                className={styles.detailRenameInput}
                                value={detailTitleDraft}
                                onChange={(e) => setDetailTitleDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Escape") {
                                    setRenamingDetail(false);
                                    setDetailTitleDraft("");
                                  }
                                }}
                                autoFocus
                                maxLength={200}
                                aria-label="Nouveau nom du document"
                              />
                              <button
                                type="submit"
                                className={styles.detailRenameSaveBtn}
                                disabled={busyAction || !detailTitleDraft.trim()}
                                title="Enregistrer le nouveau nom"
                              >
                                <Check size={14} />
                              </button>
                              <button
                                type="button"
                                className={styles.detailRenameCancelBtn}
                                onClick={() => {
                                  setRenamingDetail(false);
                                  setDetailTitleDraft("");
                                }}
                                title="Annuler"
                              >
                                <X size={14} />
                              </button>
                            </form>
                          ) : (
                            <div className={styles.detailTitleHeadingRow}>
                              <h3>{activeDetail.title}</h3>
                              <button
                                type="button"
                                className={styles.detailRenameTrigger}
                                onClick={() => {
                                  setDetailTitleDraft(activeDetail.title);
                                  setRenamingDetail(true);
                                }}
                                title="Renommer ce document"
                                aria-label="Renommer ce document"
                              >
                                <Pencil size={13} />
                              </button>
                            </div>
                          )}
                          <div className={styles.detailSubMetaRow}>
                            <select
                              className={styles.categorySelectInline}
                              value={activeDetail.doc_category || "general"}
                              onChange={(e) => void handleChangeCategory(activeDetail.id, e.target.value)}
                              aria-label="Type du document illustré"
                              title="Changer le type du document et les forums spécialisés interrogés"
                            >
                              {VISUAL_DOC_CATEGORIES.map((cat) => (
                                <option key={cat.id} value={cat.id}>
                                  {cat.emoji} {cat.shortLabel}
                                </option>
                              ))}
                            </select>
                            <select
                              className={styles.categorySelectInline}
                              value={activeDetail.work_language || "fr"}
                              onChange={(e) => void handleChangeWorkLanguage(activeDetail.id, e.target.value)}
                              aria-label="Langue de travail sur ce document"
                              title="Langue dans laquelle l'IA explique, résume et répond sur ce document (modifiable à tout moment)"
                              disabled={translatingDoc}
                            >
                              {VISUAL_DOC_LANGUAGES.map((lang) => (
                                <option key={lang.id} value={lang.id}>
                                  {lang.flag} {lang.label}
                                </option>
                              ))}
                            </select>
                            {(activeDetail.work_language || "fr") !== "auto" && (
                              <button
                                type="button"
                                className={styles.translateInlineBtn}
                                disabled={translatingDoc || busyAction || isVisualDocIngestActive(activeDetail.ingest_status)}
                                onClick={() => void handleTranslateDoc(activeDetail)}
                                title="Traduire intégralement tout le texte compilé et les légendes de ce document dans la langue choisie (les images WebP restent intactes)"
                              >
                                {translatingDoc ? (
                                  <LoaderCircle size={12} className="spin" />
                                ) : (
                                  <Languages size={12} />
                                )}
                                <span>{translatingDoc ? "Traduction en cours…" : "Traduire le livre"}</span>
                              </button>
                            )}
                            <small>
                              {activeDetail.page_count} page{activeDetail.page_count > 1 ? "s" : ""} ·{" "}
                              {activeDetail.figure_count} schéma{activeDetail.figure_count > 1 ? "s" : ""} ·{" "}
                              <span className={styles.forumInlinePill}>
                                <Globe size={11} />
                                <span>{activeDetail.forum_label || findCategorySpec(activeDetail.doc_category).forumLabel}</span>
                              </span>
                            </small>
                          </div>
                        </div>
                      </div>
                      <div className={styles.detailActions}>
                        {familyMembers.length > 0 && (
                          <button
                            type="button"
                            className={styles.secondaryBtn}
                            disabled={busyAction || translatingDoc || isVisualDocIngestActive(activeDetail.ingest_status)}
                            onClick={() => openFamilyShare(activeDetail)}
                            title="Envoyer une copie ou transférer ce document à un membre de la famille"
                          >
                            <Users size={14} />
                            <span>Famille</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          disabled={uploadingDetailCover}
                          onClick={() => detailCoverInputRef.current?.click()}
                          title="Ajouter ou changer l'image de couverture de ce document"
                        >
                          {uploadingDetailCover ? <LoaderCircle size={14} className="spin" /> : <Camera size={14} />}
                          <span>Couverture</span>
                        </button>
                        <button
                          type="button"
                          className={styles.primaryBtn}
                          disabled={busyAction || isVisualDocIngestActive(activeDetail.ingest_status)}
                          onClick={async () => {
                            setBusyAction(true);
                            try {
                              await onStartChatWithDoc(toCompactVisualDocSummary(activeDetail), analysisModel);
                              onClose();
                            } finally {
                              setBusyAction(false);
                            }
                          }}
                        >
                          <MessageSquare size={14} />
                          <span>Poser des questions</span>
                        </button>
                        {onStartVoiceWithDoc && (
                          <button
                            type="button"
                            className={styles.secondaryBtn}
                            disabled={busyAction || isVisualDocIngestActive(activeDetail.ingest_status)}
                            title="Interagir avec ce document en Mode Vocal Plein Écran (mains-libres + clavier)"
                            onClick={async () => {
                              setBusyAction(true);
                              try {
                                await onStartVoiceWithDoc(toCompactVisualDocSummary(activeDetail), analysisModel);
                                onClose();
                              } finally {
                                setBusyAction(false);
                              }
                            }}
                          >
                            <AudioLines size={14} />
                            <span>Vocal Plein Écran</span>
                          </button>
                        )}
                        {activeConversationId && onAttachToConversation && onDetachFromConversation && (
                          <button
                            type="button"
                            className={styles.secondaryBtn}
                            disabled={busyAction}
                            onClick={async () => {
                              setBusyAction(true);
                              try {
                                if (isSelectedAttached) {
                                  await onDetachFromConversation(activeDetail.id);
                                } else {
                                  await onAttachToConversation(activeDetail);
                                }
                              } finally {
                                setBusyAction(false);
                              }
                            }}
                          >
                            {isSelectedAttached ? <Unlink size={14} /> : <Link2 size={14} />}
                            <span>{isSelectedAttached ? "Détacher du tchat" : "Lier au tchat actif"}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className={styles.dangerBtn}
                          disabled={busyAction}
                          onClick={() => void handleDeleteDoc(activeDetail.id)}
                          title="Supprimer ce document compilé et ses images WebP"
                        >
                          <Trash2 size={13} />
                          <span>Supprimer</span>
                        </button>
                      </div>
                    </div>

                    <div className={styles.subTabs}>
                      <button
                        type="button"
                        className={`${styles.subTab} ${detailSubTab === "book" ? styles.subTabActive : ""}`}
                        onClick={() => setDetailSubTab("book")}
                      >
                        📖 Liseuse 3D ({displayedDoc?.pages.length ?? activeDetail.pages.length} p.)
                      </button>
                      <button
                        type="button"
                        className={`${styles.subTab} ${detailSubTab === "links" ? styles.subTabActive : ""}`}
                        onClick={() => setDetailSubTab("links")}
                      >
                        📎 Docs, FAQ &amp; Liens ({activeDetail.external_links?.length ?? activeDetail.link_count ?? 0})
                      </button>
                      <button
                        type="button"
                        className={`${styles.subTab} ${detailSubTab === "figures" ? styles.subTabActive : ""}`}
                        onClick={() => setDetailSubTab("figures")}
                      >
                        Schémas extraits ({allFigures.length})
                      </button>
                      <button
                        type="button"
                        className={`${styles.subTab} ${detailSubTab === "pages" ? styles.subTabActive : ""}`}
                        onClick={() => setDetailSubTab("pages")}
                      >
                        Pages originales ({displayedDoc?.pages.filter((p) => Boolean(p.page_image_url)).length ?? activeDetail.pages.length})
                      </button>
                      <button
                        type="button"
                        className={`${styles.subTab} ${detailSubTab === "markdown" ? styles.subTabActive : ""}`}
                        onClick={() => setDetailSubTab("markdown")}
                      >
                        Markdown compilé
                      </button>
                    </div>

                    {supplementaryDocs.length > 0 && detailSubTab !== "links" && (
                      <div className={styles.volumeBar} role="tablist" aria-label="Choisir le volume à consulter">
                        <span className={styles.volumeBarLabel}>Volume affiché :</span>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={!activeSuppDoc}
                          className={`${styles.volumePill} ${!activeSuppDoc ? styles.volumePillActive : ""}`}
                          onClick={() => setActiveVolumeId(null)}
                        >
                          <span>📘 {activeDetail.title}</span>
                          <small>{activeDetail.page_count} p.</small>
                        </button>
                        {supplementaryDocs.map((sDoc) => {
                          const isCurrent = activeSuppDoc?.id === sDoc.id;
                          if (renamingVolumeId === sDoc.id) {
                            return (
                              <form
                                key={sDoc.id}
                                className={styles.volumeRenameForm}
                                onSubmit={async (e) => {
                                  e.preventDefault();
                                  const cleaned = volumeTitleDraft.trim();
                                  if (!cleaned || busyAction) return;
                                  setBusyAction(true);
                                  setError("");
                                  try {
                                    const updated = await renameVisualDocLink(activeDetail.id, sDoc.id, {
                                      title: cleaned,
                                    });
                                    setDetail(updated);
                                    setDocs((prev) =>
                                      prev.map((d) => (d.id === updated.id ? { ...d, ...updated } : d)),
                                    );
                                    setRenamingVolumeId(null);
                                    setVolumeTitleDraft("");
                                  } catch (err) {
                                    setError(errorMessage(err));
                                  } finally {
                                    setBusyAction(false);
                                  }
                                }}
                              >
                                <input
                                  type="text"
                                  className={styles.volumeRenameInput}
                                  value={volumeTitleDraft}
                                  onChange={(e) => setVolumeTitleDraft(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Escape") {
                                      setRenamingVolumeId(null);
                                      setVolumeTitleDraft("");
                                    }
                                  }}
                                  autoFocus
                                  maxLength={200}
                                  aria-label="Nouveau nom du document complémentaire"
                                />
                                <button
                                  type="submit"
                                  className={styles.volumeRenameSaveBtn}
                                  disabled={busyAction || !volumeTitleDraft.trim()}
                                  title="Enregistrer"
                                >
                                  <Check size={12} />
                                </button>
                                <button
                                  type="button"
                                  className={styles.volumeRenameCancelBtn}
                                  onClick={() => {
                                    setRenamingVolumeId(null);
                                    setVolumeTitleDraft("");
                                  }}
                                  title="Annuler"
                                >
                                  <X size={12} />
                                </button>
                              </form>
                            );
                          }
                          return (
                            <div
                              key={sDoc.id}
                              className={`${styles.volumePillGroup} ${isCurrent ? styles.volumePillGroupActive : ""}`}
                            >
                              <button
                                type="button"
                                role="tab"
                                aria-selected={isCurrent}
                                className={`${styles.volumePill} ${styles.volumePillInner} ${isCurrent ? styles.volumePillActive : ""}`}
                                onClick={() => setActiveVolumeId(sDoc.id)}
                                title={sDoc.doc_role_label || sDoc.filename}
                              >
                                <span>📜 {sDoc.title}</span>
                                {sDoc.page_count ? <small>{sDoc.page_count} p.</small> : null}
                              </button>
                              <button
                                type="button"
                                className={styles.volumeRenameTrigger}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setRenamingVolumeId(sDoc.id);
                                  setVolumeTitleDraft(sDoc.title || sDoc.filename || "");
                                }}
                                title="Renommer ce document complémentaire"
                                aria-label={`Renommer ${sDoc.title}`}
                              >
                                <Pencil size={11} />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className={`${styles.detailContent} ${detailSubTab === "book" ? styles.detailContentBook : ""}`}>
                      {activeDetail.ingest_status && activeDetail.ingest_status !== "ready" && (
                        <VisualDocIngestProgress
                          doc={activeDetail}
                          resuming={resumingDocId === activeDetail.id}
                          onResume={handleResumeIngest}
                        />
                      )}
                      {activeDetail.source_type === "youtube" && activeDetail.youtube_video_id && detailSubTab === "book" && (
                        <div className={styles.workLanguageCard} style={{ marginBottom: 12 }}>
                          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                              <Play size={15} />
                              <strong>Vidéo YouTube principale</strong>
                              {activeDetail.youtube_author ? <span>· {activeDetail.youtube_author}</span> : null}
                              {activeDetail.youtube_duration ? <span>· {activeDetail.youtube_duration}</span> : null}
                            </div>
                            <div style={{ display: "flex", gap: 8 }}>
                              <button
                                type="button"
                                className={styles.secondaryBtn}
                                disabled={isOffline}
                                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                                onClick={() => setShowPrimaryYtEmbed((v) => !v)}
                              >
                                <Play size={13} />
                                <span>{isOffline ? "Lecteur YouTube hors-ligne (transcript disponible)" : showPrimaryYtEmbed ? "Masquer le lecteur" : "Lire la vidéo ici"}</span>
                              </button>
                              <a
                                href={activeDetail.youtube_url || `https://www.youtube.com/watch?v=${activeDetail.youtube_video_id}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={styles.secondaryBtn}
                              >
                                <ExternalLink size={13} />
                                <span>Ouvrir sur YouTube</span>
                              </a>
                            </div>
                          </div>
                          {!isOffline && showPrimaryYtEmbed && /^[A-Za-z0-9_-]{11}$/.test(activeDetail.youtube_video_id) && (
                            <div style={{ marginTop: 10, position: "relative", paddingTop: "56.25%", borderRadius: 10, overflow: "hidden", background: "#000" }}>
                              <iframe
                                src={`https://www.youtube-nocookie.com/embed/${activeDetail.youtube_video_id}?rel=0`}
                                title={activeDetail.title}
                                sandbox="allow-scripts allow-same-origin allow-presentation"
                                referrerPolicy="strict-origin-when-cross-origin"
                                style={{ position: "absolute", inset: 0, width: "100%", height: "100%", border: 0 }}
                                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                                allowFullScreen
                              />
                            </div>
                          )}
                        </div>
                      )}
                      {detailSubTab === "book" && displayedDoc && (
                        <VisualDocBookReader
                          key={displayedDoc.id}
                          doc={displayedDoc}
                          onZoomImage={(asset) => setZoomedAsset(asset)}
                        />
                      )}

                      {detailSubTab === "links" && (
                        <VisualDocLinksPanel
                          doc={activeDetail}
                          onDocUpdated={(updated) => {
                            setDetail(updated);
                            setDocs((prev) => prev.map((d) => (d.id === updated.id ? { ...d, ...updated } : d)));
                          }}
                          onError={setError}
                          onOpenInBookReader={(linkId) => {
                            setActiveVolumeId(linkId);
                            setDetailSubTab("book");
                          }}
                          onOpenInMarkdown={(linkId) => {
                            setActiveVolumeId(linkId);
                            setMarkdownEditMode(false);
                            setDetailSubTab("markdown");
                          }}
                        />
                      )}

                      {detailSubTab === "figures" && (
                        allFigures.length === 0 ? (
                          <div className={styles.emptyState}>
                            <ImageIcon size={24} />
                            <p>
                              Aucun schéma isolé n&apos;a été découpé sur ce document. Les pages originales complètes restent disponibles dans l&apos;onglet « Pages originales » et via les citations <code>[p. X]</code>.
                            </p>
                          </div>
                        ) : (
                          <>
                            <div className={styles.figuresGrid}>
                              {allFigures.slice(0, visibleFiguresCount).map((fig) => (
                                <article key={fig.id} className={styles.figureCard}>
                                  <button
                                    type="button"
                                    className={styles.figureImgBtn}
                                    onClick={() => setZoomedAsset({ src: fig.url, caption: fig.alt })}
                                    title="Cliquer pour agrandir ce schéma"
                                  >
                                    <img src={fig.url} alt={fig.short_title} className={styles.figureImg} loading="lazy" />
                                  </button>
                                  <div className={styles.figureMeta}>
                                    <div className={styles.figureMetaTop}>
                                      <span className={styles.badge}>p. {fig.page}</span>
                                      <code>{fig.filename}</code>
                                    </div>
                                    <p className={styles.figureAlt}>{fig.alt}</p>
                                  </div>
                                </article>
                              ))}
                            </div>
                            {allFigures.length > visibleFiguresCount && (
                              <div style={{ display: "flex", justifyContent: "center", marginTop: 14 }}>
                                <button
                                  type="button"
                                  className={styles.secondaryBtn}
                                  onClick={() => setVisibleFiguresCount((c) => c + 60)}
                                >
                                  Afficher 60 schémas de plus ({Math.min(visibleFiguresCount, allFigures.length)} / {allFigures.length})
                                </button>
                              </div>
                            )}
                          </>
                        )
                      )}

                      {detailSubTab === "pages" && displayedDoc && (
                        (() => {
                          const pagesWithImages = displayedDoc.pages.filter((p) => Boolean(p.page_image_url));
                          if (pagesWithImages.length === 0) {
                            return (
                              <div className={styles.emptyState}>
                                <FileText size={24} />
                                <p>
                                  Ce document complémentaire est au format texte/Word (sans planches PDF scannées). Utilisez l&apos;onglet <strong>📖 Liseuse 3D</strong> pour le feuilleter en livre ou <strong>Markdown compilé</strong> pour le lire d&apos;un bloc.
                                </p>
                              </div>
                            );
                          }
                          return (
                            <>
                              <div className={styles.pagesGrid}>
                                {pagesWithImages.slice(0, visiblePagesCount).map((p) => (
                                  <button
                                    key={p.page}
                                    type="button"
                                    className={styles.pageCard}
                                    onClick={() =>
                                      setZoomedAsset({
                                        src: p.page_image_url,
                                        caption: `${displayedDoc.title} — Page ${p.page} (original de secours)`,
                                      })
                                    }
                                  >
                                    <img
                                      src={p.page_image_url}
                                      alt={`Page ${p.page}`}
                                      className={styles.pageThumb}
                                      loading="lazy"
                                    />
                                    <div className={styles.pageLabel}>
                                      <span>Page {p.page}</span>
                                      <span>{p.figures.length} fig.</span>
                                    </div>
                                  </button>
                                ))}
                              </div>
                              {pagesWithImages.length > visiblePagesCount && (
                                <div style={{ display: "flex", justifyContent: "center", marginTop: 14 }}>
                                  <button
                                    type="button"
                                    className={styles.secondaryBtn}
                                    onClick={() => setVisiblePagesCount((c) => c + 60)}
                                  >
                                    Afficher 60 pages de plus ({Math.min(visiblePagesCount, pagesWithImages.length)} / {pagesWithImages.length})
                                  </button>
                                </div>
                              )}
                            </>
                          );
                        })()
                      )}

                      {detailSubTab === "markdown" && displayedDoc && (() => {
                        const rawFullMd = activeSuppDoc ? displayedDoc.compiled_markdown : markdownDraft;
                        const isLargeMd = !markdownEditMode && !showAllMdPages && (displayedDoc.pages?.length ?? 0) > 40;
                        const mdSlice = isLargeMd
                          ? slicePagesForMarkdownView(displayedDoc.pages, rawFullMd, mdSliceIndex, 25)
                          : null;
                        const renderedMd = mdSlice ? mdSlice.content : rawFullMd;
                        return (
                        <div>
                          <div className={styles.markdownToolbar}>
                            <small>
                              {activeSuppDoc
                                ? `Markdown compilé du document complémentaire « ${activeSuppDoc.title} » (${displayedDoc.page_count} p.).`
                                : markdownEditMode
                                  ? "Mode édition source : vous pouvez modifier une description puis enregistrer."
                                  : "Rendu stylisé du document compilé (titres, gras, tableaux et descriptions anatomiques des images)."}
                            </small>
                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                              {!activeSuppDoc && (
                                <button
                                  type="button"
                                  className={styles.secondaryBtn}
                                  onClick={() => setMarkdownEditMode((v) => !v)}
                                >
                                  {markdownEditMode ? <Eye size={13} /> : <Code2 size={13} />}
                                  <span>{markdownEditMode ? "Vue stylisée" : "Éditer le code source"}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                className={styles.secondaryBtn}
                                onClick={() => {
                                  const toCopy = activeSuppDoc ? displayedDoc.compiled_markdown : markdownDraft;
                                  navigator.clipboard?.writeText(toCopy).then(() => {
                                    setCopiedMd(true);
                                    setTimeout(() => setCopiedMd(false), 1800);
                                  });
                                }}
                              >
                                {copiedMd ? <Check size={13} /> : <Copy size={13} />}
                                <span>{copiedMd ? "Copié" : "Copier"}</span>
                              </button>
                              {!activeSuppDoc && markdownEditMode && (
                                <button
                                  type="button"
                                  className={styles.primaryBtn}
                                  disabled={savingMd || markdownDraft === activeDetail.compiled_markdown}
                                  onClick={() => void handleSaveMarkdown()}
                                >
                                  {savingMd ? <LoaderCircle size={14} className="spin" /> : <Save size={14} />}
                                  <span>Enregistrer</span>
                                </button>
                              )}
                            </div>
                          </div>
                          {!markdownEditMode && (displayedDoc.pages?.length ?? 0) > 40 && (
                            <div
                              style={{
                                display: "flex",
                                flexWrap: "wrap",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: 8,
                                padding: "8px 10px",
                                marginBottom: 10,
                                borderRadius: 9,
                                border: "1px solid var(--border, rgba(148, 163, 184, 0.25))",
                                fontSize: 12,
                              }}
                            >
                              {mdSlice ? (
                                <>
                                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                    <button
                                      type="button"
                                      className={styles.secondaryBtn}
                                      disabled={mdSlice.sliceIndex <= 0}
                                      onClick={() => setMdSliceIndex((i) => Math.max(0, i - 1))}
                                    >
                                      Précédent
                                    </button>
                                    <select
                                      aria-label="Tranche de pages Markdown"
                                      className={styles.categorySelectInline}
                                      value={mdSlice.sliceIndex}
                                      onChange={(e) => setMdSliceIndex(Number(e.target.value))}
                                      style={{ fontVariantNumeric: "tabular-nums" }}
                                    >
                                      {mdSlice.ranges.map((r) => (
                                        <option key={r.index} value={r.index}>
                                          Pages {r.startPage}–{r.endPage}
                                        </option>
                                      ))}
                                    </select>
                                    <button
                                      type="button"
                                      className={styles.secondaryBtn}
                                      disabled={mdSlice.sliceIndex >= mdSlice.totalSlices - 1}
                                      onClick={() => setMdSliceIndex((i) => Math.min(mdSlice.totalSlices - 1, i + 1))}
                                    >
                                      Suivant
                                    </button>
                                  </div>
                                  <button
                                    type="button"
                                    className={styles.secondaryBtn}
                                    onClick={() => setShowAllMdPages(true)}
                                  >
                                    Tout afficher ({displayedDoc.pages.length} p.)
                                  </button>
                                </>
                              ) : (
                                <>
                                  <span>Affichage intégral des {displayedDoc.pages.length} pages.</span>
                                  <button
                                    type="button"
                                    className={styles.secondaryBtn}
                                    onClick={() => setShowAllMdPages(false)}
                                  >
                                    Repaginer par 25 pages
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                          {!activeSuppDoc && markdownEditMode ? (
                            <textarea
                              className={styles.markdownEditor}
                              value={markdownDraft}
                              onChange={(e) => setMarkdownDraft(e.target.value)}
                              spellCheck={false}
                            />
                          ) : (
                            <div className={styles.styledMarkdownDoc}>
                              <ReactMarkdown
                                remarkPlugins={[remarkGfm]}
                                components={{
                                  img: ({ src, alt }) => {
                                    const imgSrc = typeof src === "string" ? src : "";
                                    const imgAlt = alt || "Illustration";
                                    if (!imgSrc) return null;
                                    const shortTitle =
                                      imgAlt.split(" : ")[0]?.split(" — ")[0]?.slice(0, 120) || "Illustration";
                                    return (
                                      <aside className={styles.styledDocFigureCard}>
                                        <button
                                          type="button"
                                          className={styles.styledDocFigureThumbBtn}
                                          onClick={() => setZoomedAsset({ src: imgSrc, caption: imgAlt })}
                                          title="Cliquer pour agrandir"
                                        >
                                          <img
                                            src={imgSrc}
                                            alt={shortTitle}
                                            className={styles.styledDocFigureThumb}
                                            loading="lazy"
                                          />
                                        </button>
                                        <div className={styles.styledDocFigureBody}>
                                          <strong className={styles.styledDocFigureTitle}>{shortTitle}</strong>
                                          <p className={styles.styledDocFigureDesc}>{imgAlt}</p>
                                        </div>
                                      </aside>
                                    );
                                  },
                                }}
                              >
                                {renderedMd}
                              </ReactMarkdown>
                            </div>
                          )}
                        </div>
                        );
                      })()}
                      <VisualDocQaPanel docId={activeDetail.id} onError={setError} />
                    </div>
                  </>
                )}
              </section>
            </div>
          )}
        </div>
      </div>

      {familyShareDoc && (
        <div
          className={styles.familyShareBackdrop}
          role="dialog"
          aria-modal="true"
          aria-labelledby="family-share-doc-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !sharingFamily) setFamilyShareDoc(null);
          }}
        >
          <form
            className={styles.familyShareDialog}
            onSubmit={(e) => void handleConfirmFamilyShare(e)}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.familyShareHeader}>
              <div>
                <h3 id="family-share-doc-title" className={styles.familyShareTitle}>
                  <Users size={16} />
                  <span>Partager avec la famille{familyGroupName ? ` · ${familyGroupName}` : ""}</span>
                </h3>
                <p className={styles.familyShareDocName}>{familyShareDoc.title}</p>
              </div>
              <button
                type="button"
                className={styles.closeBtn}
                disabled={sharingFamily}
                onClick={() => setFamilyShareDoc(null)}
                aria-label="Fermer le partage famille"
              >
                <X size={16} />
              </button>
            </div>

            <div className={styles.familyModeToggle} role="radiogroup" aria-label="Mode d'envoi">
              <button
                type="button"
                role="radio"
                aria-checked={familyShareMode === "copy"}
                disabled={sharingFamily}
                className={`${styles.familyModeOption} ${familyShareMode === "copy" ? styles.familyModeOptionActive : ""}`}
                onClick={() => {
                  setFamilyShareMode("copy");
                  if (familySelectedIds.length === 0 && familyMembers.length > 0) {
                    setFamilySelectedIds(familyMembers.map((m) => m.id));
                  }
                }}
              >
                <strong>Envoyer une copie (Recommandé)</strong>
                <small>Vous gardez le document ; chaque membre reçoit sa propre copie (0 coût OCR).</small>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={familyShareMode === "move"}
                disabled={sharingFamily}
                className={`${styles.familyModeOption} ${familyShareMode === "move" ? styles.familyModeOptionActive : ""}`}
                onClick={() => {
                  setFamilyShareMode("move");
                  setFamilySelectedIds((prev) =>
                    prev.length > 0 ? [prev[0]] : familyMembers[0] ? [familyMembers[0].id] : [],
                  );
                }}
              >
                <strong>Transférer la propriété</strong>
                <small>Le document quitte votre bibliothèque et passe définitivement dans la sienne.</small>
              </button>
            </div>

            <div className={styles.familyMembersSection}>
              <div className={styles.familyMembersTopRow}>
                <span>
                  {familyShareMode === "copy" ? "Destinataire(s) :" : "Nouveau propriétaire :"}
                </span>
                {familyShareMode === "copy" && familyMembers.length > 1 && (
                  <button
                    type="button"
                    className={styles.familySelectAllBtn}
                    disabled={sharingFamily}
                    onClick={() => {
                      if (familySelectedIds.length === familyMembers.length) {
                        setFamilySelectedIds([]);
                      } else {
                        setFamilySelectedIds(familyMembers.map((m) => m.id));
                      }
                    }}
                  >
                    {familySelectedIds.length === familyMembers.length ? "Tout désélectionner" : "Toute la famille"}
                  </button>
                )}
              </div>
              <div className={styles.familyMembersList}>
                {familyMembers.map((member) => {
                  const checked = familySelectedIds.includes(member.id);
                  return (
                    <label
                      key={member.id}
                      className={`${styles.familyMemberRow} ${checked ? styles.familyMemberRowSelected : ""}`}
                    >
                      <input
                        type={familyShareMode === "move" ? "radio" : "checkbox"}
                        name="family-recipient"
                        checked={checked}
                        disabled={sharingFamily}
                        onChange={() => toggleFamilyRecipient(member.id)}
                      />
                      <span className={styles.familyMemberAvatar}>
                        {member.username.slice(0, 1).toUpperCase()}
                      </span>
                      <span className={styles.familyMemberName}>{member.username}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className={styles.familyShareFooter}>
              <button
                type="button"
                className={styles.secondaryBtn}
                disabled={sharingFamily}
                onClick={() => setFamilyShareDoc(null)}
              >
                Annuler
              </button>
              <button
                type="submit"
                className={styles.primaryBtn}
                disabled={sharingFamily || familySelectedIds.length === 0}
              >
                {sharingFamily ? <LoaderCircle size={14} className="spin" /> : <Send size={14} />}
                <span>
                  {sharingFamily
                    ? "Envoi en cours…"
                    : familyShareMode === "move"
                      ? "Transférer le document"
                      : familySelectedIds.length > 1
                        ? `Envoyer à ${familySelectedIds.length} membres`
                        : "Envoyer la copie"}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {zoomedAsset && (
        <div
          className={styles.zoomOverlay}
          role="dialog"
          aria-modal="true"
          onClick={() => setZoomedAsset(null)}
        >
          <img src={zoomedAsset.src} alt={zoomedAsset.caption} className={styles.zoomImg} />
          <p className={styles.zoomCaption}>{zoomedAsset.caption}</p>
        </div>
      )}
    </div>
  );
}
