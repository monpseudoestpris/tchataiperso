"use client";

import {
  AlertCircle,
  BookOpen,
  Clock,
  Columns2,
  FileUp,
  Globe,
  Kanban,
  LayoutGrid,
  Link2,
  Network,
  PanelLeft,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  StickyNote,
  Table2,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  attachBrainFileToNote,
  attachBrainUrlToNote,
  createBrainNote,
  deleteBrainNote,
  extractBrainKnowledge,
  extractBrainNoteDocs,
  fetchBrainBriefing,
  fetchBrainConnections,
  fetchBrainJobs,
  fetchBrainNote,
  fetchBrainNoteHistory,
  fetchBrainNoteHtml,
  fetchBrainNotes,
  fetchBrainTree,
  generateBrainNoteFlashcards,
  importBrainFile,
  importBrainZip,
  openOrCreateDailyNote,
  patchBrainAttachmentStatus,
  patchBrainNoteProperty,
  restoreBrainNoteCommit,
  retryBrainJob,
  runBrainFolderTableCommand,
  updateBrainNote,
  type BrainAttachedDoc,
  type BrainBriefing,
  type BrainConnections,
  type BrainGitCommit,
  type BrainJob,
  type BrainNoteDetail,
  type BrainNoteSummary,
  type BrainTreeSummary,
  type EpistemicStatus,
} from "@/lib/brain-api";
import { BrainAnalyzeModal } from "./brain-analyze-modal";
import { BrainCanvasView } from "./brain-canvas-view";
import { BrainCaptureModal } from "./brain-capture-modal";
import { BrainCommandPalette } from "./brain-command-palette";
import { BrainDocInlineStrip, BrainDocStack } from "./brain-doc-stack";
import { BrainEditor } from "./brain-editor";
import { BrainFolderTableView } from "./brain-folder-table-view";
import {
  BrainContextSwitcher,
  BrainGalleryView,
  filterNotesByContextMode,
  type BrainContextMode,
} from "./brain-gallery-view";
import { BrainGraphView } from "./brain-graph-view";
import { BrainHandwritingModal } from "./brain-handwriting-modal";
import { BrainHtmlModal } from "./brain-html-modal";
import { BrainInlineDialog, type BrainInlineDialogSpec } from "./brain-inline-dialog";
import { BrainInsertMenu, type BrainResourceAddActions } from "./brain-insert-menu";
import { BrainInspectorDrawer } from "./brain-inspector-drawer";
import { BrainKanbanView } from "./brain-kanban-view";
import { BrainKnowledgeView } from "./brain-knowledge-view";
import { BrainLiveBlocks } from "./brain-live-blocks";
import { BrainMarginResurface } from "./brain-margin-resurface";
import { BrainFluxView, BrainReviewModeView } from "./brain-modes-views";
import { BrainNoteAudioModal } from "./brain-note-audio-modal";
import { BrainEmptySheetState, BrainMorningBriefing, BrainNotePropsDrawer } from "./brain-note-overlays";
import { BrainNoteWebPane, type BrainNoteWebHtml } from "./brain-note-web-pane";
import { BrainSavedVideosModal } from "./brain-saved-videos-modal";
import { BrainSidebar, type BrainMainMode } from "./brain-sidebar";
import { BrainSynthesisModal } from "./brain-synthesis-modal";
import { BrainTimelineView } from "./brain-timeline-view";
import { BrainZoomBar, BrainZoomReaderPane, type BrainZoomLevel } from "./brain-zoom-reader";
import { OfflineModeToggle } from "./offline-mode-toggle";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import styles from "./brain-studio.module.css";

type BrainDynamicView = "knowledge" | "table" | "gallery" | "kanban" | "graph" | "canvas" | "timeline";

export interface BrainStudioProps {
  initialTab?: string | null;
  initialNoteId?: string | null;
  initialQuery?: string | null;
}

function resolveInitialState(tab: string | null | undefined): {
  mode: BrainMainMode;
  dynView: BrainDynamicView;
} {
  if (tab === "flux" || tab === "inbox") return { mode: "flux", dynView: "knowledge" };
  if (tab === "review" || tab === "revision") return { mode: "review", dynView: "knowledge" };
  if (tab === "knowledge" || tab === "connaissances" || tab === "table" || tab === "gallery" || tab === "kanban" || tab === "graph" || tab === "canvas" || tab === "timeline") {
    return { mode: "views", dynView: tab === "connaissances" ? "knowledge" : tab };
  }
  return { mode: "workspace", dynView: "knowledge" };
}

export function BrainStudio({ initialTab, initialNoteId, initialQuery }: BrainStudioProps) {
  const initialResolved = resolveInitialState(initialTab);
  const [mainMode, setMainMode] = useState<BrainMainMode>(initialResolved.mode);
  const [dynamicView, setDynamicView] = useState<BrainDynamicView>(initialResolved.dynView);
  const [contextMode, setContextMode] = useState<BrainContextMode>("all");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const { isOffline } = useOfflineMode();
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const [propsOpen, setPropsOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(Boolean(initialQuery));
  const [handwritingOpen, setHandwritingOpen] = useState(false);
  const [audioModalOpen, setAudioModalOpen] = useState(false);
  const [savedVideosModalTarget, setSavedVideosModalTarget] = useState<"note" | "new" | null>(null);
  const [dialogSpec, setDialogSpec] = useState<BrainInlineDialogSpec | null>(null);
  const [extractKnBusy, setExtractKnBusy] = useState(false);
  const [synthesisOpen, setSynthesisOpen] = useState(false);
  const [htmlModalScope, setHtmlModalScope] = useState<"note" | "folder" | "all" | null>(null);
  const [analyzeNoteId, setAnalyzeNoteId] = useState<string | null>(null);
  const [briefingDismissed, setBriefingDismissed] = useState(false);

  const [tree, setTree] = useState<BrainTreeSummary | null>(null);
  const [notes, setNotes] = useState<BrainNoteSummary[]>([]);
  const [jobs, setJobs] = useState<BrainJob[]>([]);
  const [activeFolder, setActiveFolder] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [docViewMode, setDocViewMode] = useState<"ocr" | "doc" | "split" | "web">("ocr");
  const [focusedDocIdx, setFocusedDocIdx] = useState<number>(0);
  const [zoomLevel, setZoomLevel] = useState<BrainZoomLevel>(1);
  const [genFlashcardsBusy, setGenFlashcardsBusy] = useState(false);
  const [activeAnchor, setActiveAnchor] = useState<string | null>(null);
  const [activeParagraph, setActiveParagraph] = useState<string>("");
  const [noteWebHtml, setNoteWebHtml] = useState<BrainNoteWebHtml | null>(null);
  const [attaching, setAttaching] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const attachInputRef = useRef<HTMLInputElement | null>(null);
  const videoAttachInputRef = useRef<HTMLInputElement | null>(null);
  const audioAttachInputRef = useRef<HTMLInputElement | null>(null);
  const imageAttachInputRef = useRef<HTMLInputElement | null>(null);

  const [activeNoteId, setActiveNoteId] = useState<string | null>(initialNoteId ?? null);
  const [activeNote, setActiveNote] = useState<BrainNoteDetail | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [draftFolder, setDraftFolder] = useState("");
  const [draftStatus, setDraftStatus] = useState<EpistemicStatus>("seed");
  const [draftTagsText, setDraftTagsText] = useState("");
  const [saving, setSaving] = useState(false);
  const draftStateRef = useRef({ version: 0, noteId: initialNoteId ?? null as string | null });
  useEffect(() => { draftStateRef.current.noteId = activeNoteId; }, [activeNoteId]);
  useEffect(() => { draftStateRef.current.version += 1; }, [draftTitle, draftBody, draftFolder, draftStatus, draftTagsText]);

  const [connections, setConnections] = useState<BrainConnections | null>(null);
  const [connectionsBusy, setConnectionsBusy] = useState(false);
  const [commits, setCommits] = useState<BrainGitCommit[]>([]);
  const [briefing, setBriefing] = useState<BrainBriefing | null>(null);

  // Raccourcis globaux : Ctrl+K / Cmd+K (Barre magique) et Alt+N (Capture Express)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.code === "KeyK") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (e.altKey && e.code === "KeyN") {
        e.preventDefault();
        setCaptureOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const hydrateNote = useCallback((detail: BrainNoteDetail) => {
    setActiveNote(detail);
    setDraftTitle(detail.title);
    setDraftBody(detail.body);
    setDraftFolder(detail.folder);
    setDraftStatus(detail.status);
    setDraftTagsText(detail.tags.join(", "));
  }, []);

  const refreshAll = useCallback(async (signal?: AbortSignal) => {
    try {
      const [treeData, notesData, jobsData] = await Promise.all([
        fetchBrainTree(signal),
        fetchBrainNotes({ limit: 300 }, signal),
        fetchBrainJobs(25, signal).catch(() => ({ jobs: [] as BrainJob[], active_count: 0 })),
      ]);
      if (signal?.aborted) return;
      setTree(treeData);
      setNotes(notesData.notes);
      setJobs(jobsData.jobs);
      setError(null);
    } catch (err) {
      if (signal?.aborted) return;
      setError(err instanceof Error ? err.message : "Impossible de charger vos notes.");
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      fetchBrainTree(controller.signal),
      fetchBrainNotes({ limit: 300 }, controller.signal),
    ])
      .then(([treeData, notesData]) => {
        if (controller.signal.aborted) return;
        setTree(treeData);
        setNotes(notesData.notes);
        setError(null);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Impossible de charger vos notes.");
      });
    void fetchBrainBriefing(controller.signal)
      .then((b) => {
        if (!controller.signal.aborted) setBriefing(b);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  // Ouvrir automatiquement la première note ou la Note du jour si aucune note n'est active
  useEffect(() => {
    if (activeNoteId) return;
    if (notes.length > 0) {
      const timer = window.setTimeout(() => setActiveNoteId(notes[0].note_id), 0);
      return () => window.clearTimeout(timer);
    }
  }, [activeNoteId, notes]);

  // Charger la note active + ses 3 connexions auto + historique Git
  useEffect(() => {
    if (!activeNoteId) return;
    const controller = new AbortController();
    void Promise.all([
      fetchBrainNote(activeNoteId, controller.signal),
      fetchBrainConnections(activeNoteId, controller.signal).catch(() => null),
      fetchBrainNoteHistory(activeNoteId, controller.signal).catch(() => ({ commits: [] as BrainGitCommit[] })),
      fetchBrainNoteHtml(activeNoteId, controller.signal).catch(() => ({ exists: false, html: null, filename: null, title: null })),
    ])
      .then(([detail, conn, hist, webRes]) => {
        if (controller.signal.aborted) return;
        hydrateNote(detail);
        setFocusedDocIdx(0);
        const docsOfNote = extractBrainNoteDocs(detail);
        const hasStudyMedia = docsOfNote.some(
          (d) =>
            Boolean(d.video_id) ||
            d.mime.startsWith("video/") ||
            d.mime.startsWith("audio/") ||
            d.mime === "application/pdf" ||
            d.filename.toLowerCase().endsWith(".pdf"),
        );
        setDocViewMode((prev) => (hasStudyMedia ? "split" : prev === "split" || prev === "doc" ? "ocr" : prev));
        setConnections(conn);
        setCommits(hist.commits);
        setNoteWebHtml(
          webRes.exists && webRes.html
            ? { html: webRes.html, filename: webRes.filename ?? "page.html", title: webRes.title ?? detail.title }
            : null,
        );
        setError(null);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Impossible d'ouvrir cette note.");
      });
    return () => controller.abort();
  }, [activeNoteId, hydrateNote]);

  const isDirty = useMemo(() => {
    if (!activeNote) return false;
    const normTags = draftTagsText
      .split(",")
      .map((t) => t.trim().replace(/^#/, "").toLowerCase())
      .filter(Boolean)
      .sort()
      .join(",");
    const origTags = [...activeNote.tags].sort().join(",");
    return (
      draftTitle !== activeNote.title ||
      draftBody !== activeNote.body ||
      draftFolder !== activeNote.folder ||
      draftStatus !== activeNote.status ||
      normTags !== origTags
    );
  }, [activeNote, draftTitle, draftBody, draftFolder, draftStatus, draftTagsText]);

  const hasActiveJobs = useMemo(
    () => jobs.some((j) => j.status === "pending" || j.status === "running"),
    [jobs],
  );

  // Polling léger uniquement tant qu'un job d'arrière-plan tourne et que l'onglet est visible
  useEffect(() => {
    if (!hasActiveJobs) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void refreshAll().then(() => {
        if (activeNoteId) {
          void fetchBrainNote(activeNoteId)
            .then((fresh) => {
              if (!isDirty) hydrateNote(fresh);
            })
            .catch(() => {});
        }
      });
    }, 2500);
    return () => window.clearInterval(interval);
  }, [hasActiveJobs, refreshAll, activeNoteId, isDirty, hydrateNote]);

  const saveCurrentNote = useCallback(async () => {
    if (!activeNote || !isDirty || saving) return;
    const { version: saveVersion } = draftStateRef.current;
    const targetNoteId = activeNote.note_id;
    setSaving(true);
    try {
      const tags = draftTagsText.split(",").map((t) => t.trim().replace(/^#/, "").toLowerCase()).filter(Boolean);
      const updated = await updateBrainNote(targetNoteId, {
        title: draftTitle.trim() || "Sans titre",
        body: draftBody,
        folder: draftFolder.trim(),
        status: draftStatus,
        tags,
      });
      if (draftStateRef.current.noteId === targetNoteId) {
        if (draftStateRef.current.version === saveVersion) hydrateNote(updated);
        else setActiveNote(updated);
      }
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de l'enregistrement.");
    } finally {
      setSaving(false);
    }
  }, [activeNote, isDirty, saving, draftTagsText, draftTitle, draftBody, draftFolder, draftStatus, hydrateNote, refreshAll]);

  // Auto-save discret après 900 ms d'inactivité
  useEffect(() => {
    if (!isDirty || saving) return;
    const timer = window.setTimeout(() => {
      void saveCurrentNote();
    }, 900);
    return () => window.clearTimeout(timer);
  }, [isDirty, saving, saveCurrentNote]);

  const handleRefreshConnections = useCallback(async () => {
    if (!activeNote || connectionsBusy) return;
    setConnectionsBusy(true);
    try {
      if (isDirty) {
        await saveCurrentNote();
      }
      const conn = await fetchBrainConnections(activeNote.note_id);
      setConnections(conn);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'analyser les connexions.");
    } finally {
      setConnectionsBusy(false);
    }
  }, [activeNote, connectionsBusy, isDirty, saveCurrentNote]);

  const handleInsertLinkFromConnection = async (title: string, rel = "references", commonTheme = "") => {
    const suffix = rel && rel !== "references" ? `::${rel}` : "";
    setDraftBody((prev) => `${prev.trimEnd()}${prev.trim() ? "\n\n" : ""}Voir aussi : [[${title}${suffix}]]\n`);

    const targetNote = notes.find((n) => n.title.toLowerCase() === title.trim().toLowerCase());
    const cleanTheme = commonTheme.trim().replace(/^#/, "").toLowerCase();
    const inferredTheme =
      cleanTheme ||
      (activeNote?.tags.find((t) => targetNote?.tags.includes(t)) ??
        targetNote?.tags[0] ??
        activeNote?.tags[0] ??
        "");

    if (inferredTheme) {
      // Ajouter le thème commun sur la note active (brouillon)
      const currentTags = draftTagsText
        .split(",")
        .map((t) => t.trim().replace(/^#/, "").toLowerCase())
        .filter(Boolean);
      if (!currentTags.includes(inferredTheme)) {
        setDraftTagsText([...currentTags, inferredTheme].join(", "));
      }
      // Ajouter le thème commun sur la note liée si elle ne l'a pas encore
      if (targetNote && !targetNote.tags.includes(inferredTheme)) {
        try {
          await updateBrainNote(targetNote.note_id, {
            tags: [...targetNote.tags, inferredTheme],
            commit_message: `Thème commun ajouté : #${inferredTheme}`,
          });
          await refreshAll();
        } catch {
          // non bloquant
        }
      }
      setToast(`Lien [[${title}${suffix}]] ajouté dans le thème « ${inferredTheme} ».`);
      return;
    }
    setToast(`Lien [[${title}${suffix}]] ajouté à la note.`);
  };

  const handleOpenDaily = async () => {
    try {
      const daily = await openOrCreateDailyNote();
      setActiveNoteId(daily.note_id);
      hydrateNote(daily);
      setBriefing(daily.briefing);
      setBriefingDismissed(false);
      setMainMode("workspace");
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'ouvrir la Note du jour.");
    }
  };

  const handleCreateNote = async (title = "Sans titre") => {
    try {
      const created = await createBrainNote({
        title,
        folder: activeFolder,
        body: "",
        status: "seed",
      });
      setActiveNoteId(created.note_id);
      hydrateNote(created);
      setMainMode("workspace");
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de créer la note.");
    }
  };

  const handleToggleFavorite = async () => {
    if (!activeNote) return;
    const nextPinned = !Boolean(activeNote.frontmatter?.pinned);
    await patchBrainNoteProperty(activeNote.note_id, "pinned", nextPinned);
    const refreshed = await fetchBrainNote(activeNote.note_id);
    hydrateNote(refreshed);
    await refreshAll();
  };

  const handleDeleteNote = () => {
    if (!activeNote) return;
    const target = activeNote;
    setDialogSpec({
      mode: "confirm",
      title: `Supprimer « ${target.title} » ?`,
      description: "Cette note sera retirée de votre coffre (l'historique Git conserve une copie si activé).",
      confirmLabel: "Supprimer la note",
      danger: true,
      onConfirm: async () => {
        await deleteBrainNote(target.note_id);
        setActiveNote(null);
        setActiveNoteId(null);
        await refreshAll();
        setToast(`Note « ${target.title} » supprimée.`);
      },
    });
  };

  const handleImportFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    try {
      let lastId: string | null = null;
      let count = 0;
      for (const file of Array.from(fileList)) {
        if (file.name.toLowerCase().endsWith(".zip")) {
          const z = await importBrainZip(file, activeFolder || "Import");
          count += z.imported_notes;
        } else {
          const res = await importBrainFile(file, activeFolder || "Sources");
          lastId = res.note_id;
          count += 1;
        }
      }
      await refreshAll();
      if (lastId) {
        setActiveNoteId(lastId);
        setMainMode("workspace");
        setAnalyzeNoteId(lastId);
      }
      setToast(`${count} fichier(s) importé(s) et indexé(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de l'import.");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleNavigateLink = useCallback(
    (targetRaw: string) => {
      const [notePart, anchorPart] = targetRaw.split("#", 2);
      const lower = notePart.trim().toLowerCase();
      const match = notes.find(
        (n) => n.title.toLowerCase() === lower || n.rel_path.toLowerCase().replace(/\.md$/, "") === lower,
      );
      if (match) {
        setActiveNoteId(match.note_id);
        setMainMode("workspace");
        setActiveAnchor(anchorPart ?? null);
        if (anchorPart && (anchorPart.startsWith("page=") || anchorPart.startsWith("t="))) {
          setDocViewMode("split");
        }
      }
    },
    [notes],
  );

  const handlePasteTextButton = async () => {
    if (!activeNote) return;
    let pasted = "";
    try {
      if (navigator.clipboard?.readText) {
        pasted = (await navigator.clipboard.readText()).trim();
      }
    } catch {
      // Fallback prompt si le navigateur bloque la lecture presse-papiers
    }
    if (!pasted) {
      setDialogSpec({
        mode: "prompt",
        title: "Coller du texte dans la note",
        placeholder: "Collez votre texte ici (Ctrl+V)…",
        multiline: true,
        confirmLabel: "Insérer le texte",
        onConfirm: (val) => {
          const clean = val.trim();
          if (!clean) return;
          setDraftBody((prev) => (prev.trim() ? `${clean}\n\n${prev}` : clean));
          if (docViewMode === "doc") setDocViewMode("split");
          setToast("Texte collé dans la note.");
        },
      });
      return;
    }
    if (!pasted) return;
    setDraftBody((prev) => (prev.trim() ? `${pasted}\n\n${prev}` : pasted));
    if (docViewMode === "doc") setDocViewMode("split");
    setToast("Texte collé dans la note.");
  };

  const handlePasteImage = useCallback(
    async (file: File) => {
      if (!activeNote || attaching) return;
      setAttaching(true);
      try {
        const res = await attachBrainFileToNote(activeNote.note_id, file, false);
        hydrateNote(res.note);
        await refreshAll();
        setToast("Image collée dans la note.");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Impossible de coller l'image.");
      } finally {
        setAttaching(false);
      }
    },
    [activeNote, attaching, hydrateNote, refreshAll],
  );

  const handleAttachUrl = (urlKind: "youtube" | "web" = "youtube") => {
    if (!activeNote || attaching) return;
    const targetId = activeNote.note_id;
    const isYtPrompt = urlKind === "youtube";
    setDialogSpec({
      mode: "prompt",
      title: isYtPrompt ? "Ajouter une vidéo YouTube" : "Ajouter un lien web ou article",
      description: isYtPrompt
        ? "Collez un lien YouTube pour intégrer le lecteur vidéo, le transcript horodaté et la synthèse."
        : "Extrait automatiquement le contenu de la page web avec sauvegarde locale anti-link-rot.",
      placeholder: isYtPrompt ? "https://www.youtube.com/watch?v=… ou https://youtu.be/…" : "https://…",
      confirmLabel: isYtPrompt ? "Ajouter la vidéo" : "Extraire et joindre",
      onConfirm: async (raw) => {
        const url = raw.trim();
        if (!url) return;
        setAttaching(true);
        setError(null);
        try {
          const res = await attachBrainUrlToNote(targetId, url);
          hydrateNote(res.note);
          const nextDocs = extractBrainNoteDocs(res.note);
          if (nextDocs.length > 0) setFocusedDocIdx(nextDocs.length - 1);
          setDocViewMode((prev) => (prev === "doc" ? "doc" : "split"));
          setAnalyzeNoteId(res.note.note_id);
          await refreshAll();
          setToast(res.attachment.video_id ? "Vidéo YouTube intégrée et transcrite." : "Lien web extrait et ajouté.");
        } catch (err) {
          setError(err instanceof Error ? err.message : "Impossible d'extraire ce lien ou cette vidéo.");
        } finally {
          setAttaching(false);
        }
      },
    });
  };

  const handleAttachFiles = async (fileList: FileList | null) => {
    if (!activeNote || !fileList || fileList.length === 0 || attaching) return;
    setAttaching(true);
    setError(null);
    try {
      let latest = activeNote;
      for (const file of Array.from(fileList)) {
        const res = await attachBrainFileToNote(latest.note_id, file, true);
        latest = res.note;
      }
      hydrateNote(latest);
      const nextDocs = extractBrainNoteDocs(latest);
      if (nextDocs.length > 0) setFocusedDocIdx(nextDocs.length - 1);
      setDocViewMode((prev) => (prev === "doc" ? "doc" : "split"));
      setAnalyzeNoteId(latest.note_id);
      await refreshAll();
      setToast("Ressource ajoutée à la note.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de joindre ce fichier.");
    } finally {
      setAttaching(false);
      if (attachInputRef.current) attachInputRef.current.value = "";
      if (videoAttachInputRef.current) videoAttachInputRef.current.value = "";
      if (audioAttachInputRef.current) audioAttachInputRef.current.value = "";
      if (imageAttachInputRef.current) imageAttachInputRef.current.value = "";
    }
  };

  const noteDocs = useMemo<BrainAttachedDoc[]>(() => extractBrainNoteDocs(activeNote), [activeNote]);
  const hasDocs = noteDocs.length > 0;
  const hasVideoDoc = useMemo(
    () => noteDocs.some((d) => Boolean(d.video_id) || d.mime.startsWith("video/")),
    [noteDocs],
  );

  const handleSeekTimestamp = useCallback(
    (seconds: number) => {
      const cur = noteDocs[focusedDocIdx];
      if (!cur || (!cur.video_id && !cur.mime.startsWith("video/"))) {
        const vidIdx = noteDocs.findIndex((d) => Boolean(d.video_id) || d.mime.startsWith("video/"));
        if (vidIdx >= 0) setFocusedDocIdx(vidIdx);
      }
      setActiveAnchor(`t=${Math.max(0, Math.floor(seconds))}`);
      setDocViewMode((prev) => (prev === "doc" ? "doc" : "split"));
    },
    [noteDocs, focusedDocIdx],
  );

  const handleChangeDocStatus = useCallback(
    async (assetUrl: string, nextStatus: "à voir" | "en cours" | "terminé") => {
      if (!activeNote) return;
      try {
        const res = await patchBrainAttachmentStatus(activeNote.note_id, assetUrl, nextStatus);
        hydrateNote(res.note);
        await refreshAll();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Impossible de changer le statut de la ressource.");
      }
    },
    [activeNote, hydrateNote, refreshAll],
  );

  const docAddActions: BrainResourceAddActions = {
    onOpenSavedVideos: () => setSavedVideosModalTarget("note"),
    onAddYoutubeVideo: () => handleAttachUrl("youtube"),
    onAddVideoFile: () => videoAttachInputRef.current?.click(),
    onOpenLiveAudio: () => setAudioModalOpen(true),
    onAddAudioFile: () => audioAttachInputRef.current?.click(),
    onAddDocument: () => attachInputRef.current?.click(),
    onAddImage: () => imageAttachInputRef.current?.click(),
    onAddWebUrl: () => handleAttachUrl("web"),
    onOpenHandwriting: () => setHandwritingOpen(true),
  };

  const toolbarInsertActions: BrainResourceAddActions = {
    ...docAddActions,
    onPasteText: () => void handlePasteTextButton(),
    onInsertTimestamp: hasVideoDoc
      ? () =>
          setDialogSpec({
            mode: "prompt",
            title: "Insérer un horodatage vidéo",
            placeholder: "MM:SS (ex. 02:30)",
            defaultValue: "02:30",
            confirmLabel: "Insérer le repère",
            onConfirm: (rawTs) => {
              if (!rawTs.trim()) return;
              setDraftBody((prev) => `${prev.trimEnd()}${prev.trim() ? "\n\n" : ""}[t:${rawTs.trim()}] `);
              setDocViewMode("split");
            },
          })
      : undefined,
  };

  const contextNotes = useMemo(() => filterNotesByContextMode(notes, contextMode), [notes, contextMode]);
  const favorites = useMemo(() => contextNotes.filter((n) => n.pinned), [contextNotes]);
  const folderNotes = useMemo(
    () =>
      activeFolder
        ? contextNotes.filter((n) => n.folder === activeFolder || n.folder.startsWith(`${activeFolder}/`))
        : contextNotes,
    [contextNotes, activeFolder],
  );
  // Groupement par Thèmes (une même note peut apparaître dans plusieurs thèmes)
  const themeGroups = useMemo(() => {
    const map = new Map<string, BrainNoteSummary[]>();
    for (const n of contextNotes) {
      const noteThemes = (n.tags ?? []).filter((t) => t && t !== "import" && t !== "inbox" && t !== "journal");
      for (const rawTheme of noteThemes) {
        const key = rawTheme.trim().toLowerCase();
        if (!key) continue;
        const list = map.get(key) ?? [];
        if (!list.some((x) => x.note_id === n.note_id)) {
          list.push(n);
        }
        map.set(key, list);
      }
    }
    return Array.from(map.entries())
      .map(([slug, items]) => ({
        slug,
        label: slug.charAt(0).toUpperCase() + slug.slice(1).replace(/[-_]+/g, " "),
        items,
      }))
      .sort((a, b) => b.items.length - a.items.length || a.label.localeCompare(b.label));
  }, [contextNotes]);
  const inboxCount = useMemo(
    () => notes.filter((n) => n.folder.toLowerCase() === "inbox" || n.folder === "").length,
    [notes],
  );
  const reviewCount = useMemo(
    () => notes.filter((n) => n.status === "seed" || n.status === "sprout").length,
    [notes],
  );
  const isDailyNote = activeNote?.folder === "Journal";
  const hasBriefingContent = Boolean(
    briefing && (briefing.overdue_tasks.length > 0 || briefing.today_notes.length > 0 || briefing.reading_reminder),
  );

  return (
    <div className={styles.backdrop}>
      <div
        className={styles.shell}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) {
            e.preventDefault();
            setDraggingFiles(true);
          }
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDraggingFiles(false);
        }}
        onDrop={(e) => {
          setDraggingFiles(false);
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            e.preventDefault();
            void handleImportFiles(e.dataTransfer.files);
          }
        }}
      >
        <input ref={fileInputRef} type="file" multiple accept=".pdf,.docx,.doc,.html,.htm,.txt,.md,.csv,.json,.png,.jpg,.jpeg,.webp,.gif,.zip,.mp3,.wav,.m4a,.ogg,.webm,.flac,.mp4,.mov,.m4v,.ogv" style={{ display: "none" }} onChange={(e) => void handleImportFiles(e.target.files)} />
        <input ref={attachInputRef} type="file" multiple accept=".pdf,.docx,.doc,.html,.htm,.txt,.md,.csv,.json,.yaml,.yml" style={{ display: "none" }} onChange={(e) => void handleAttachFiles(e.target.files)} />
        <input ref={videoAttachInputRef} type="file" multiple accept=".mp4,.webm,.mov,.m4v,.ogv,video/*" style={{ display: "none" }} onChange={(e) => void handleAttachFiles(e.target.files)} />
        <input ref={audioAttachInputRef} type="file" multiple accept=".mp3,.wav,.m4a,.ogg,.webm,.flac,audio/*" style={{ display: "none" }} onChange={(e) => void handleAttachFiles(e.target.files)} />
        <input ref={imageAttachInputRef} type="file" multiple accept=".png,.jpg,.jpeg,.webp,.gif,image/*" style={{ display: "none" }} onChange={(e) => void handleAttachFiles(e.target.files)} />

        {draggingFiles && (
          <div className={styles.dropOverlay}>
            <FileUp size={28} aria-hidden="true" />
            <span>Déposez vos PDF, DOCX, audio (MP3, WAV, M4A…), images ou ZIP…</span>
          </div>
        )}

        {/* Barre supérieure ultra-discrète */}
        <header className={styles.minimalBar}>
          <div className={styles.minimalBarLeft}>
            <button
              type="button"
              className={styles.ghostIconBtn}
              onClick={() => setSidebarOpen((v) => !v)}
              title="Afficher / masquer l'explorateur"
              aria-label="Afficher ou masquer la barre latérale"
            >
              <PanelLeft size={16} aria-hidden="true" />
            </button>
            <span className={styles.breadcrumb}>
              {activeFolder || "Toutes les notes"}
              {activeNote ? ` / ${activeNote.title}` : ""}
            </span>
          </div>

          <div className={styles.minimalBarRight}>
            <BrainContextSwitcher value={contextMode} onChange={setContextMode} />

            {mainMode === "views" ? (
              <nav className={styles.viewTabs} aria-label="Vues dynamiques">
                {(
                  [
                    { id: "knowledge", label: "Connaissances", icon: BookOpen },
                    { id: "table", label: "Tableau", icon: Table2 },
                    { id: "gallery", label: "Galerie", icon: LayoutGrid },
                    { id: "kanban", label: "Kanban", icon: Kanban },
                    { id: "graph", label: "Graphe", icon: Network },
                    { id: "canvas", label: "Canvas", icon: StickyNote },
                    { id: "timeline", label: "Frise", icon: Clock },
                  ] as const
                ).map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    className={`${styles.viewTab} ${dynamicView === id ? styles.viewTabActive : ""}`}
                    onClick={() => setDynamicView(id)}
                  >
                    <Icon size={13} aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                ))}
              </nav>
            ) : (
              <button
                type="button"
                className={styles.ghostIconBtn}
                onClick={() => {
                  setDynamicView("knowledge");
                  setMainMode("views");
                }}
                title="Ouvrir la Base de Connaissances par thèmes et les vues (Tableau, Galerie, Kanban, Graphe…)"
              >
                <BookOpen size={14} aria-hidden="true" />
                <span>Connaissances</span>
              </button>
            )}

            <OfflineModeToggle variant="compact" />
            <button
              type="button"
              className={styles.kbdBtn}
              onClick={() => setPaletteOpen(true)}
              title="Barre magique : chercher, créer ou demander à l'IA"
            >
              <Search size={13} aria-hidden="true" />
              <span className={styles.kbdBadge}>Ctrl+K</span>
            </button>

            <button
              type="button"
              className={`${styles.ghostIconBtn} ${connectionsOpen ? styles.ghostIconBtnActive : ""}`}
              onClick={() => setConnectionsOpen((v) => !v)}
              title="Afficher les 3 connexions automatiques et l'historique"
            >
              <Link2 size={15} aria-hidden="true" />
              <span>Connexions</span>
            </button>
          </div>
        </header>

        {toast && (
          <div className={styles.statusToast} role="status">
            <span>{toast}</span>
            <button type="button" className={styles.ghostIconBtn} onClick={() => setToast(null)}>
              Fermer
            </button>
          </div>
        )}

        {error && (
          <div className={styles.errorBanner} role="alert">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <AlertCircle size={15} aria-hidden="true" />
              {error}
            </span>
            <button type="button" className={styles.ghostIconBtn} onClick={() => setError(null)}>
              Fermer
            </button>
          </div>
        )}

        <div className={styles.workspace}>
          {/* Sidebar gauche : 4 modes cognitifs + Thèmes/Dossiers/Pages */}
          {sidebarOpen && (
            <BrainSidebar
              mainMode={mainMode}
              onSelectMainMode={setMainMode}
              inboxCount={inboxCount}
              reviewCount={reviewCount}
              activeNoteId={activeNoteId}
              activeFolder={activeFolder}
              notes={contextNotes}
              favorites={favorites}
              folderNotes={folderNotes}
              themeGroups={themeGroups}
              tree={tree}
              onOpenCapture={() => setCaptureOpen(true)}
              onCreateNote={() => void handleCreateNote()}
              onOpenDaily={() => void handleOpenDaily()}
              onSelectFolder={(folder) => {
                setActiveFolder(folder);
                if (mainMode === "flux" || mainMode === "review") setMainMode("workspace");
              }}
              onSelectNote={(id) => {
                setActiveNoteId(id);
                setMainMode("workspace");
              }}
              onExportAllHtml={() => setHtmlModalScope("all")}
              onOpenSynthesis={() => setSynthesisOpen(true)}
            />
          )}

          {/* Zone centrale : Flux | Révision | Vues dynamiques (5) | Espace Feuille blanche */}
          {mainMode === "flux" ? (
            <BrainFluxView
              notes={notes}
              jobs={jobs}
              folders={(tree?.folders ?? []).map((f) => f.path).filter(Boolean)}
              onOpenCapture={() => setCaptureOpen(true)}
              onOpenNote={(id) => {
                setActiveNoteId(id);
                setMainMode("workspace");
              }}
              onAnalyzeNote={(id) => setAnalyzeNoteId(id)}
              onMoveNoteToFolder={async (id, targetFolder) => {
                await updateBrainNote(id, { folder: targetFolder, commit_message: `Classée dans ${targetFolder}` });
                if (activeNote?.note_id === id) {
                  const refreshed = await fetchBrainNote(id);
                  hydrateNote(refreshed);
                }
                await refreshAll();
                setToast(`Classée dans « ${targetFolder} ».`);
              }}
              onArchiveNote={async (id) => {
                await updateBrainNote(id, { status: "archive", folder: "Archives", commit_message: "Mise au compost" });
                await refreshAll();
                setToast("Note déplacée au compost (Archives).");
              }}
              onRetryJob={async (jobId) => {
                await retryBrainJob(jobId);
                await refreshAll();
                setToast("Traitement relancé en arrière-plan.");
              }}
              onGardenerMutated={async (msg) => {
                await refreshAll();
                if (activeNoteId) {
                  void fetchBrainNote(activeNoteId)
                    .then((fresh) => {
                      if (!isDirty) hydrateNote(fresh);
                    })
                    .catch(() => {});
                }
                if (msg) setToast(msg);
              }}
            />
          ) : mainMode === "review" ? (
            <BrainReviewModeView
              notes={notes}
              onOpenNote={(id) => {
                setActiveNoteId(id);
                setMainMode("workspace");
              }}
              onAnalyzeNote={(id) => setAnalyzeNoteId(id)}
              onMutated={async (msg) => {
                await refreshAll();
                if (activeNoteId) {
                  void fetchBrainNote(activeNoteId)
                    .then((fresh) => {
                      if (!isDirty) hydrateNote(fresh);
                    })
                    .catch(() => {});
                }
                if (msg) setToast(msg);
              }}
            />
          ) : mainMode === "views" && dynamicView === "knowledge" ? (
            <BrainKnowledgeView
              notes={notes}
              activeNoteId={activeNoteId}
              activeFolder={activeFolder}
              onOpenNote={(id) => { setActiveNoteId(id); setMainMode("workspace"); }}
            />
          ) : mainMode === "views" && dynamicView === "table" ? (
            <BrainFolderTableView folder={activeFolder} onOpenNote={(id) => { setActiveNoteId(id); setMainMode("workspace"); }} />
          ) : mainMode === "views" && dynamicView === "gallery" ? (
            <BrainGalleryView notes={folderNotes} onOpenNote={(id) => { setActiveNoteId(id); setMainMode("workspace"); }} />
          ) : mainMode === "views" && dynamicView === "kanban" ? (
            <BrainKanbanView
              notes={folderNotes}
              onOpenNote={(id) => { setActiveNoteId(id); setMainMode("workspace"); }}
              onMutated={async () => { await refreshAll(); }}
            />
          ) : mainMode === "views" && dynamicView === "graph" ? (
            <BrainGraphView centerNoteId={activeNoteId} onOpenNote={(id) => { setActiveNoteId(id); setMainMode("workspace"); }} />
          ) : mainMode === "views" && dynamicView === "canvas" ? (
            <BrainCanvasView notes={notes} onOpenNote={(id) => { setActiveNoteId(id); setMainMode("workspace"); }} />
          ) : mainMode === "views" && dynamicView === "timeline" ? (
            <BrainTimelineView notes={folderNotes} onOpenNote={(id) => { setActiveNoteId(id); setMainMode("workspace"); }} />
          ) : (
            <main className={styles.paperPane}>
              {isDailyNote && hasBriefingContent && !briefingDismissed && briefing && (
                <BrainMorningBriefing
                  briefing={briefing}
                  onDismiss={() => setBriefingDismissed(true)}
                  onOpenNote={(id) => setActiveNoteId(id)}
                />
              )}

              {!activeNote ? (
                <BrainEmptySheetState
                  onCreateNote={() => void handleCreateNote()}
                  onOpenCapture={() => setCaptureOpen(true)}
                  onOpenSavedVideos={() => setSavedVideosModalTarget("new")}
                />
              ) : (
                <>
                  <div className={styles.paperHeader}>
                    <div className={styles.paperTitleRow}>
                      <input
                        type="text"
                        className={styles.paperTitleInput}
                        value={draftTitle}
                        onChange={(e) => setDraftTitle(e.target.value)}
                        placeholder="Sans titre"
                        aria-label="Titre de la page"
                      />
                      <button
                        type="button"
                        className={`${styles.ghostIconBtn} ${activeNote.frontmatter?.pinned ? styles.ghostIconBtnActive : ""}`}
                        onClick={() => void handleToggleFavorite()}
                        title="Ajouter / retirer des Favoris"
                        aria-label="Favori"
                      >
                        <Star size={16} aria-hidden="true" />
                      </button>
                    </div>
                    <div className={styles.paperSubRow}>
                      <span>{saving ? "Enregistrement…" : isDirty ? "Modification…" : "Enregistré"}</span>
                      <span>·</span>
                      <button
                        type="button"
                        className={styles.ghostIconBtn}
                        style={{ padding: "2px 6px", minHeight: 24 }}
                        onClick={() => setPropsOpen((v) => !v)}
                      >
                        <SlidersHorizontal size={12} aria-hidden="true" />
                        <span>{propsOpen ? "Masquer propriétés" : "Propriétés"}</span>
                      </button>

                      <BrainInsertMenu attaching={attaching} label="Insérer" actions={toolbarInsertActions} />

                      <button
                        type="button"
                        className={styles.ghostIconBtn}
                        style={{ padding: "2px 6px", minHeight: 24 }}
                        disabled={isOffline}
                        onClick={() => {
                          void (async () => {
                            if (isDirty) await saveCurrentNote();
                            setAnalyzeNoteId(activeNote.note_id);
                          })();
                        }}
                        title={isOffline ? OFFLINE_DISABLED_REASON : "Analyser cette note avec Gemini 4 Hydrogen (propose titre, tags et liens)"}
                      >
                        <Sparkles size={12} aria-hidden="true" />
                        <span>Analyser</span>
                      </button>

                      <div className={styles.docModeSwitch} role="group" aria-label="Basculer entre Texte OCR, Documents et Page Web">
                        <button
                          type="button"
                          className={`${styles.docModeBtn} ${docViewMode === "ocr" ? styles.docModeBtnActive : ""}`}
                          onClick={() => setDocViewMode("ocr")}
                        >
                          Texte OCR
                        </button>
                        {hasDocs && (
                          <>
                            <button
                              type="button"
                              className={`${styles.docModeBtn} ${docViewMode === "doc" ? styles.docModeBtnActive : ""}`}
                              onClick={() => setDocViewMode("doc")}
                            >
                              {noteDocs.length > 1 ? `Documents (${noteDocs.length})` : "Document"}
                            </button>
                            <button
                              type="button"
                              className={`${styles.docModeBtn} ${docViewMode === "split" ? styles.docModeBtnActive : ""}`}
                              onClick={() => setDocViewMode("split")}
                              title="Afficher tous les documents et le texte OCR côte à côte"
                            >
                              <Columns2 size={12} aria-hidden="true" />
                              <span>Côte à côte</span>
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className={`${styles.docModeBtn} ${docViewMode === "web" ? styles.docModeBtnActive : ""}`}
                          onClick={() => setDocViewMode("web")}
                          title="Afficher la version mise en page HTML éditoriale de cette note"
                        >
                          <Globe size={12} aria-hidden="true" />
                          <span>Page Web</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        className={`${styles.ghostIconBtn} ${styles.iconBtnDanger}`}
                        style={{ padding: "4px 8px", minHeight: 30, marginLeft: "auto" }}
                        onClick={() => handleDeleteNote()}
                        aria-label="Supprimer cette page"
                        title="Supprimer cette page"
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {propsOpen && (
                    <BrainNotePropsDrawer
                      folder={draftFolder}
                      status={draftStatus}
                      tagsText={draftTagsText}
                      existingThemes={themeGroups.map((g) => g.slug)}
                      onChangeFolder={setDraftFolder}
                      onChangeStatus={setDraftStatus}
                      onChangeTagsText={setDraftTagsText}
                    />
                  )}

                  {(docViewMode === "ocr" || docViewMode === "split") && (
                    <BrainMarginResurface
                      noteId={activeNote.note_id}
                      activeParagraph={activeParagraph}
                      onOpenNote={(id, anchor) => {
                        setActiveNoteId(id);
                        setMainMode("workspace");
                        setActiveAnchor(anchor ?? null);
                        if (anchor && (anchor.startsWith("page=") || anchor.startsWith("t="))) {
                          setDocViewMode("split");
                        }
                      }}
                      onInsertCitation={(wikilink) => {
                        setDraftBody((prev) => `${prev.trimEnd()}${prev.trim() ? "\n\n" : ""}Voir aussi : ${wikilink}\n`);
                        setToast(`Citation ${wikilink} insérée.`);
                      }}
                    />
                  )}

                  {(docViewMode === "ocr" || docViewMode === "split") && (
                    <BrainZoomBar
                      zoomLevel={zoomLevel}
                      onChangeZoom={setZoomLevel}
                      generatingFlashcards={genFlashcardsBusy}
                      onGenerateFlashcards={
                        isOffline
                          ? undefined
                          : () => {
                              void (async () => {
                                if (genFlashcardsBusy) return;
                                setGenFlashcardsBusy(true);
                                try {
                                  if (isDirty) await saveCurrentNote();
                                  const res = await generateBrainNoteFlashcards(activeNote.note_id, 5);
                                  hydrateNote(res.note);
                                  await refreshAll();
                                  setToast(`${res.added_count} carte(s) mémoire ajoutée(s) à la note (mode Révision).`);
                                } catch (err) {
                                  setError(err instanceof Error ? err.message : "Impossible de générer des cartes mémoire.");
                                } finally {
                                  setGenFlashcardsBusy(false);
                                }
                              })();
                            }
                      }
                      extractingKnowledge={extractKnBusy}
                      onExtractKnowledge={
                        isOffline
                          ? undefined
                          : () => {
                              void (async () => {
                                if (extractKnBusy) return;
                                setExtractKnBusy(true);
                                try {
                                  if (isDirty) await saveCurrentNote();
                                  const res = await extractBrainKnowledge({ note_id: activeNote.note_id });
                                  setToast(`${res.extracted_count} enseignement(s) extrait(s) dans la Base de Connaissances.`);
                                } catch (err) {
                                  setError(err instanceof Error ? err.message : "Extraction des connaissances impossible.");
                                } finally {
                                  setExtractKnBusy(false);
                                }
                              })();
                            }
                      }
                    />
                  )}

                  {docViewMode === "ocr" && zoomLevel !== 1 ? (
                    <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
                      <BrainZoomReaderPane
                        noteId={activeNote.note_id}
                        zoomLevel={zoomLevel}
                        onResetZoom={() => setZoomLevel(1)}
                      />
                    </div>
                  ) : docViewMode === "web" ? (
                    <BrainNoteWebPane
                      noteId={activeNote.note_id}
                      noteWebHtml={noteWebHtml}
                      onUpdatedHtml={(next) => setNoteWebHtml(next)}
                      onError={(msg) => setError(msg)}
                    />
                  ) : hasDocs && docViewMode === "doc" ? (
                    <BrainDocStack
                      docs={noteDocs}
                      activeAnchor={activeAnchor}
                      focusIdx={focusedDocIdx}
                      onChangeFocusIdx={setFocusedDocIdx}
                      addActions={docAddActions}
                      onChangeDocStatus={(url, st) => void handleChangeDocStatus(url, st)}
                      attaching={attaching}
                    />
                  ) : hasDocs && docViewMode === "split" ? (
                    <div className={styles.docSplitGrid}>
                      <div className={styles.docViewerPane}>
                        <BrainDocStack
                          docs={noteDocs}
                          activeAnchor={activeAnchor}
                          focusIdx={focusedDocIdx}
                          onChangeFocusIdx={setFocusedDocIdx}
                          addActions={docAddActions}
                          onChangeDocStatus={(url, st) => void handleChangeDocStatus(url, st)}
                          attaching={attaching}
                        />
                      </div>
                      <div className={styles.docEditorHalf} style={zoomLevel !== 1 ? { overflowY: "auto" } : undefined}>
                        {zoomLevel !== 1 ? (
                          <BrainZoomReaderPane
                            noteId={activeNote.note_id}
                            zoomLevel={zoomLevel}
                            onResetZoom={() => setZoomLevel(1)}
                          />
                        ) : (
                          <BrainEditor
                            value={draftBody}
                            onChange={setDraftBody}
                            onSave={() => void saveCurrentNote()}
                            onNavigateLink={handleNavigateLink}
                            onActiveParagraphChange={setActiveParagraph}
                            onSeekTimestamp={handleSeekTimestamp}
                            onRequestUpload={() => attachInputRef.current?.click()}
                            onRequestHandwriting={() => setHandwritingOpen(true)}
                            onRequestAiPrompt={() => setPaletteOpen(true)}
                            onPasteImage={(file) => void handlePasteImage(file)}
                            allNotes={notes}
                          />
                        )}
                      </div>
                    </div>
                  ) : (
                    <>
                      {hasDocs && (
                        <BrainDocInlineStrip
                          docs={noteDocs}
                          attaching={attaching}
                          onOpenDocAt={(idx) => {
                            setFocusedDocIdx(idx);
                            setDocViewMode("split");
                          }}
                          addActions={docAddActions}
                        />
                      )}
                      <BrainEditor
                        value={draftBody}
                        onChange={setDraftBody}
                        onSave={() => void saveCurrentNote()}
                        onNavigateLink={handleNavigateLink}
                        onActiveParagraphChange={setActiveParagraph}
                        onSeekTimestamp={handleSeekTimestamp}
                        onRequestUpload={() => attachInputRef.current?.click()}
                        onRequestHandwriting={() => setHandwritingOpen(true)}
                        onRequestAiPrompt={() => setPaletteOpen(true)}
                        onPasteImage={(file) => void handlePasteImage(file)}
                        allNotes={notes}
                      />
                      <BrainLiveBlocks
                        body={draftBody}
                        onOpenNote={(id) => {
                          setActiveNoteId(id);
                          setMainMode("workspace");
                        }}
                      />
                    </>
                  )}
                </>
              )}
            </main>
          )}

          {/* Panneau discret Connexions (fermé par défaut) */}
          {connectionsOpen && activeNote && (
            <BrainInspectorDrawer
              activeNoteId={activeNote.note_id}
              notes={notes}
              connections={connections}
              connectionsBusy={connectionsBusy}
              commits={commits}
              onRefreshConnections={() => void handleRefreshConnections()}
              onInsertLink={(title, rel, theme) => void handleInsertLinkFromConnection(title, rel, theme)}
              onOpenNote={(id) => {
                setActiveNoteId(id);
                setMainMode("workspace");
              }}
              onRestoreCommit={async (sha) => {
                const restored = await restoreBrainNoteCommit(activeNote.note_id, sha);
                hydrateNote(restored);
                setToast("Version restaurée.");
              }}
            />
          )}
        </div>

        <BrainCaptureModal
          open={captureOpen}
          onClose={() => setCaptureOpen(false)}
          onOpenSavedVideos={() => setSavedVideosModalTarget("new")}
          onCaptured={async (noteId, summary, isAsync) => {
            await refreshAll();
            if (isAsync) {
              setMainMode("flux");
              if (noteId) setActiveNoteId(noteId);
            } else if (noteId) {
              setActiveNoteId(noteId);
              setMainMode("workspace");
              setAnalyzeNoteId(noteId);
            }
            setToast(summary);
          }}
        />

        <BrainAnalyzeModal
          noteId={analyzeNoteId}
          allNotes={notes}
          existingThemes={themeGroups.map((g) => g.slug)}
          onClose={() => setAnalyzeNoteId(null)}
          onApplied={async (updated) => {
            hydrateNote(updated);
            await refreshAll();
            setToast("Titre, tags et liens appliqués.");
          }}
        />

        <BrainCommandPalette
          open={paletteOpen}
          activeFolder={activeFolder}
          onClose={() => setPaletteOpen(false)}
          onOpenNote={(id, anchor) => {
            setActiveNoteId(id);
            setMainMode("workspace");
            setActiveAnchor(anchor ?? null);
            if (anchor && (anchor.startsWith("page=") || anchor.startsWith("t="))) {
              setDocViewMode("split");
            }
          }}
          onCreateNote={async (title) => {
            await handleCreateNote(title);
          }}
          onRunTableCommand={async (cmd) => {
            await runBrainFolderTableCommand(activeFolder, cmd);
            setMainMode("views");
            setDynamicView("table");
            setToast("Tableau mis à jour.");
          }}
        />
        <BrainHandwritingModal
          open={handwritingOpen}
          noteId={activeNote?.note_id ?? null}
          onClose={() => setHandwritingOpen(false)}
          onSaved={async (updated, withOcr) => {
            hydrateNote(updated);
            const nextDocs = extractBrainNoteDocs(updated);
            if (nextDocs.length > 0) setFocusedDocIdx(nextDocs.length - 1);
            setDocViewMode((prev) => (prev === "doc" ? "doc" : "split"));
            await refreshAll();
            setToast(withOcr ? "Note manuscrite intégrée et transcrite (OCR)." : "Croquis manuscrit intégré à la note.");
          }}
        />

        <BrainHtmlModal
          open={htmlModalScope !== null}
          activeNoteId={activeNote?.note_id ?? null}
          activeNoteTitle={activeNote?.title ?? ""}
          activeFolder={activeFolder}
          initialScope={htmlModalScope ?? "note"}
          onClose={() => setHtmlModalScope(null)}
        />

        <BrainNoteAudioModal
          open={audioModalOpen}
          noteId={activeNote?.note_id ?? null}
          noteTitle={draftTitle || activeNote?.title || ""}
          onClose={() => setAudioModalOpen(false)}
          onInserted={async ({ transcript: tr, audioAttached, noteRefreshed }) => {
            if (noteRefreshed && activeNote) {
              const fresh = await fetchBrainNote(activeNote.note_id);
              hydrateNote(fresh);
              const nextDocs = extractBrainNoteDocs(fresh);
              if (nextDocs.length > 0) setFocusedDocIdx(nextDocs.length - 1);
            }
            if (tr) setDraftBody((prev) => `${prev.trimEnd()}${prev.trim() ? "\n\n" : ""}${tr}\n`);
            if (audioAttached) setDocViewMode((prev) => (prev === "doc" ? "doc" : "split"));
            await refreshAll();
            setToast(audioAttached ? "Audio joint et transcription ajoutée à la note." : "Transcription ajoutée à la note.");
          }}
        />

        <BrainSynthesisModal
          open={synthesisOpen}
          notes={notes}
          onClose={() => setSynthesisOpen(false)}
          onSynthesized={async (noteId, synthTitle) => {
            await refreshAll();
            setActiveNoteId(noteId);
            setMainMode("workspace");
            setToast(`Dossier de synthèse « ${synthTitle} » généré.`);
          }}
        />
        <BrainSavedVideosModal open={savedVideosModalTarget !== null} targetNoteId={savedVideosModalTarget === "note" ? (activeNote?.note_id ?? null) : null} targetNoteTitle={draftTitle || activeNote?.title || ""} defaultFolder={activeFolder || "Vidéos"} onClose={() => setSavedVideosModalTarget(null)} onImported={async (importedNote, addedCount) => { hydrateNote(importedNote); setActiveNoteId(importedNote.note_id); setMainMode("workspace"); const nextDocs = extractBrainNoteDocs(importedNote); if (nextDocs.length > 0) setFocusedDocIdx(nextDocs.length - 1); setDocViewMode((prev) => (prev === "doc" ? "doc" : "split")); await refreshAll(); setToast(addedCount > 0 ? `${addedCount} vidéo(s) de « Mes Vidéos » ajoutée(s) à la note.` : "Vidéo déjà présente dans cette note."); }} />
        <BrainInlineDialog spec={dialogSpec} onClose={() => setDialogSpec(null)} />
      </div>
    </div>
  );
}
