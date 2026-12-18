"use client";

import {
  BookOpen,
  Brain,
  Check,
  CircleAlert,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Film,
  GraduationCap,
  Languages,
  Layers,
  ListOrdered,
  LoaderCircle,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  Search,
  Sparkles,
  Square,
  SquarePlay,
  Trash2,
  Tv,
  X,
} from "lucide-react";
import { BrainInlineDialog, type BrainInlineDialogSpec } from "./brain-inline-dialog";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  attachSavedVideoToChat,
  deleteSavedVideo,
  errorMessage,
  fetchSavedVideo,
  fetchSavedVideos,
  fetchYoutubeChannels,
  generateSavedVideoAnalysis,
  importSavedVideo,
  isAbortError,
  updateSavedVideo,
  type Attachment,
  type SavedVideoDetail,
  type SavedVideoSummary,
  type YouTubeChannelSubscription,
} from "@/lib/api";
import {
  YOUTUBE_TRANSCRIPT_ACTIONS,
  injectTimestampLinks,
  parseTimestampToSeconds,
  type YoutubeTranscriptAction,
} from "@/lib/youtube-actions";
import { VideoChannelsBar } from "./video-channels-bar";
import { VideoSendToBrainBar } from "./video-send-to-brain-bar";
import styles from "./video-library-modal.module.css";
import { StudioFullscreenButton, useStudioFullscreen } from "./studio-modal-controls";
import { OfflineModeToggle } from "./offline-mode-toggle";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";

type ImportActionOption = "none" | YoutubeTranscriptAction | "custom";

function formatShortDate(iso?: string): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString("fr-FR", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return "";
  }
}

function ActionMiniIcon({ id }: { id: YoutubeTranscriptAction }) {
  switch (id) {
    case "summarize_and_analyze":
      return <Layers size={13} />;
    case "analyze":
      return <Brain size={13} />;
    case "key_points":
      return <ListOrdered size={13} />;
    case "study":
      return <GraduationCap size={13} />;
    case "translate_fr":
      return <Languages size={13} />;
    case "summarize":
    default:
      return <Sparkles size={13} />;
  }
}

export function VideoLibraryModal({
  open,
  defaultModel,
  initialVideoId = null,
  initialSearchQuery = "",
  onClose,
  onAttachToChat,
  onCountChange,
}: {
  open: boolean;
  defaultModel?: string;
  initialVideoId?: string | null;
  initialSearchQuery?: string;
  onClose: () => void;
  onAttachToChat: (attachment: Attachment) => void;
  onCountChange?: (count: number) => void;
}) {
  const { isFullscreen, toggleFullscreen, backdropFsAttr, modalFsAttr } = useStudioFullscreen(false);
  const { isOffline } = useOfflineMode();
  const [videos, setVideos] = useState<SavedVideoSummary[]>([]);
  const [channels, setChannels] = useState<YouTubeChannelSubscription[]>([]);
  const [sidebarMode, setSidebarMode] = useState<"videos" | "channels">("videos");
  const [videoScope, setVideoScope] = useState<"all" | "standalone">("all");
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const [selectedId, setSelectedId] = useState<string | null>(initialVideoId);
  const [detail, setDetail] = useState<SavedVideoDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState("");

  const syncKey = `${open}:${initialVideoId ?? ""}:${initialSearchQuery}`;
  const [prevSyncKey, setPrevSyncKey] = useState(syncKey);
  if (syncKey !== prevSyncKey) {
    setPrevSyncKey(syncKey);
    if (open) {
      setSearchQuery(initialSearchQuery);
      if (initialVideoId) setSelectedId(initialVideoId);
    }
  }

  const [activeTab, setActiveTab] = useState<"summary" | "transcript">("summary");
  const [selectedAnalysisId, setSelectedAnalysisId] = useState<string | null>(null);
  const [rawTranscript, setRawTranscript] = useState(true);
  const [transcriptFilter, setTranscriptFilter] = useState("");
  const [showEmbed, setShowEmbed] = useState(false);
  const [embedStartSec, setEmbedStartSec] = useState<number | null>(null);

  const [showImportBar, setShowImportBar] = useState(false);
  const [importUrl, setImportUrl] = useState("");
  const [importAction, setImportAction] = useState<ImportActionOption>("summarize");
  const [importCustomPrompt, setImportCustomPrompt] = useState("");
  const [importing, setImporting] = useState(false);

  const [generatingAction, setGeneratingAction] = useState<string | null>(null);
  const [customActionDraft, setCustomActionDraft] = useState("");
  const [showCustomInput, setShowCustomInput] = useState(false);

  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const [attaching, setAttaching] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [showBrainBar, setShowBrainBar] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmSpec, setConfirmSpec] = useState<BrainInlineDialogSpec | null>(null);
  const videoAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      videoAbortRef.current?.abort();
    };
  }, []);

  function cancelVideoJob() {
    videoAbortRef.current?.abort();
    videoAbortRef.current = null;
    setImporting(false);
    setGeneratingAction(null);
  }

  const loadList = useCallback(
    async (keepSelectionId?: string | null) => {
      setListLoading(true);
      setError("");
      try {
        const items = await fetchSavedVideos();
        setVideos(items);
        onCountChange?.(items.length);
        const preferred = keepSelectionId !== undefined ? keepSelectionId : selectedId;
        if (preferred && items.some((v) => v.id === preferred)) {
          setSelectedId(preferred);
        } else {
          setSelectedId(items[0]?.id ?? null);
        }
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setListLoading(false);
      }
    },
    [onCountChange, selectedId],
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void fetchYoutubeChannels()
      .then(async (channelItems) => {
        const items = await fetchSavedVideos();
        if (cancelled) return;
        setChannels(channelItems);
        setVideos(items);
        setError("");
        onCountChange?.(items.length);
        setSelectedId((prev) => {
          if (initialVideoId && items.some((v) => v.id === initialVideoId)) return initialVideoId;
          return prev && items.some((v) => v.id === prev) ? prev : (items[0]?.id ?? null);
        });
        setSelectedChannelId((prev) => {
          if (prev && channelItems.some((c) => c.channel_id === prev)) return prev;
          const withVideos = channelItems.find((c) => items.some((v) => v.channel_id === c.channel_id));
          return withVideos?.channel_id ?? channelItems[0]?.channel_id ?? null;
        });
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setListLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, initialVideoId, onCountChange]);

  useEffect(() => {
    if (!open || !selectedId) return;
    let cancelled = false;
    void fetchSavedVideo(selectedId)
      .then((loaded) => {
        if (cancelled) return;
        setDetail(loaded);
        setError("");
        setShowEmbed(false);
        setEmbedStartSec(null);
        setRenaming(false);
        setSelectedAnalysisId(null);
        setVideos((old) => {
          const target = old.find((v) => v.id === loaded.id);
          if (!target || !target.is_unread) return old;
          if (target.channel_id) {
            setChannels((prevChannels) =>
              prevChannels.map((ch) =>
                ch.channel_id === target.channel_id
                  ? { ...ch, unread_count: Math.max(0, ch.unread_count - 1) }
                  : ch,
              ),
            );
          }
          return old.map((v) => (v.id === loaded.id ? { ...v, is_unread: false } : v));
        });
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, selectedId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !importing && !generatingAction) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, importing, generatingAction, onClose]);

  const followedChannelIds = useMemo(
    () => new Set(channels.map((ch) => ch.channel_id)),
    [channels],
  );

  const standaloneCount = useMemo(
    () => videos.filter((v) => !v.channel_id || !followedChannelIds.has(v.channel_id)).length,
    [videos, followedChannelIds],
  );

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return videos.filter((v) => {
      if (videoScope === "standalone" && v.channel_id && followedChannelIds.has(v.channel_id)) {
        return false;
      }
      if (!q) return true;
      return (
        v.title.toLowerCase().includes(q) ||
        v.author.toLowerCase().includes(q) ||
        v.url.toLowerCase().includes(q)
      );
    });
  }, [videos, searchQuery, videoScope, followedChannelIds]);

  const totalUnreadCount = useMemo(
    () => channels.reduce((acc, ch) => acc + (ch.unread_count || 0), 0),
    [channels],
  );

  const filteredTranscriptInfo = useMemo(() => {
    const full = detail?.transcript_markdown || "";
    const q = transcriptFilter.trim();
    if (!q) return { text: full, matchCount: 0 };
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const matches = full.match(new RegExp(escaped, "gi"));
    const lines = full
      .split("\n")
      .filter((line) => line.toLowerCase().includes(q.toLowerCase()));
    return {
      text: lines.length > 0 ? lines.join("\n\n") : `Aucune occurrence trouvée pour « ${q} ».`,
      matchCount: matches ? matches.length : 0,
    };
  }, [detail?.transcript_markdown, transcriptFilter]);

  if (!open) return null;

  function handleSeekToSeconds(sec: number) {
    if (!Number.isFinite(sec) || sec < 0) return;
    setEmbedStartSec(Math.floor(sec));
    setShowEmbed(true);
  }

  function handleSeekToTimestamp(label: string) {
    const sec = parseTimestampToSeconds(label);
    if (sec !== null) {
      handleSeekToSeconds(sec);
    }
  }

  function selectChannelAndPreview(channelId: string | null) {
    setSelectedChannelId(channelId);
    if (!channelId) return;
    const channelVids = videos
      .filter((v) => v.channel_id === channelId)
      .sort((a, b) => (b.published_at || b.updated_at || "").localeCompare(a.published_at || a.updated_at || ""));
    const currentInChannel = channelVids.some((v) => v.id === selectedId);
    if (!currentInChannel && channelVids[0]) {
      setDetailLoading(true);
      setSelectedId(channelVids[0].id);
    }
  }

  function handleSwitchSidebarMode(mode: "videos" | "channels") {
    setSidebarMode(mode);
    if (mode === "channels") {
      const targetCid =
        (selectedChannelId && channels.some((c) => c.channel_id === selectedChannelId)
          ? selectedChannelId
          : null) ??
        channels.find((c) => videos.some((v) => v.channel_id === c.channel_id))?.channel_id ??
        channels[0]?.channel_id ??
        null;
      selectChannelAndPreview(targetCid);
    }
  }

  async function handleCopy(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((old) => (old === key ? null : old)), 1800);
    } catch {
      /* ignore clipboard error */
    }
  }

  function handleDownloadTranscript(video: SavedVideoDetail) {
    const slug =
      video.title
        .replace(/[^a-zA-Z0-9\u00C0-\u017F_-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 80) || "transcript-youtube";
    const blob = new Blob([video.transcript_markdown || ""], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slug}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function handleImportSubmit(event: FormEvent) {
    event.preventDefault();
    const clean = importUrl.trim();
    if (!clean || importing) return;
    if (importAction === "custom" && !importCustomPrompt.trim()) return;
    setImporting(true);
    setError("");
    videoAbortRef.current?.abort();
    const controller = new AbortController();
    videoAbortRef.current = controller;
    try {
      const created = await importSavedVideo(
        {
          url: clean,
          action: importAction,
          custom_prompt: importCustomPrompt.trim(),
          model: defaultModel || undefined,
        },
        { signal: controller.signal },
      );
      setImportUrl("");
      setImportCustomPrompt("");
      setShowImportBar(false);
      setDetail(created);
      setSelectedId(created.id);
      setActiveTab(created.has_summary ? "summary" : "transcript");
      await loadList(created.id);
    } catch (err) {
      if (isAbortError(err)) return;
      setError(errorMessage(err));
    } finally {
      if (videoAbortRef.current === controller) videoAbortRef.current = null;
      setImporting(false);
    }
  }

  async function handleGenerateAnalysis(action: YoutubeTranscriptAction | "custom", customPromptText = "") {
    if (!detail || generatingAction) return;
    if (action === "custom" && !customPromptText.trim()) return;
    setGeneratingAction(action);
    setError("");
    videoAbortRef.current?.abort();
    const controller = new AbortController();
    videoAbortRef.current = controller;
    try {
      const updated = await generateSavedVideoAnalysis(
        detail.id,
        {
          action,
          custom_prompt: customPromptText.trim(),
          model: defaultModel || undefined,
        },
        { signal: controller.signal },
      );
      setDetail(updated);
      setSelectedAnalysisId(updated.analyses[0]?.id ?? null);
      setActiveTab("summary");
      setShowCustomInput(false);
      setCustomActionDraft("");
      setVideos((old) =>
        old.map((v) =>
          v.id === updated.id
            ? {
                ...v,
                has_summary: updated.has_summary,
                summary_action: updated.summary_action,
                summary_preview: updated.summary_preview,
                analyses_count: updated.analyses_count,
                updated_at: updated.updated_at,
              }
            : v,
        ),
      );
    } catch (err) {
      if (isAbortError(err)) return;
      setError(errorMessage(err));
    } finally {
      if (videoAbortRef.current === controller) videoAbortRef.current = null;
      setGeneratingAction(null);
    }
  }

  async function handleCommitRename(event: FormEvent) {
    event.preventDefault();
    if (!detail || !renameDraft.trim()) return;
    setError("");
    try {
      const updated = await updateSavedVideo(detail.id, { title: renameDraft.trim() });
      setDetail(updated);
      setRenaming(false);
      setVideos((old) => old.map((v) => (v.id === updated.id ? { ...v, title: updated.title } : v)));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function handleAttachToChat() {
    if (!detail || attaching) return;
    setAttaching(true);
    setError("");
    try {
      const att = await attachSavedVideoToChat(detail.id);
      onAttachToChat(att);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setAttaching(false);
    }
  }

  function handleDeleteVideo() {
    if (!detail || deleting) return;
    const targetVideo = detail;
    setConfirmSpec({
      mode: "confirm",
      title: "Supprimer la vidéo sauvegardée",
      description: `Supprimer « ${targetVideo.title} » de votre espace Mes Vidéos ?`,
      confirmLabel: "Supprimer la vidéo",
      cancelLabel: "Conserver la vidéo",
      danger: true,
      onConfirm: async () => {
        setDeleting(true);
        setError("");
        try {
          await deleteSavedVideo(targetVideo.id);
          const remaining = videos.filter((v) => v.id !== targetVideo.id);
          setVideos(remaining);
          onCountChange?.(remaining.length);
          setSelectedId(remaining[0]?.id ?? null);
          if (remaining.length === 0) setDetail(null);
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setDeleting(false);
        }
      },
    });
  }

  const activeDetail = selectedId && detail?.id === selectedId ? detail : null;
  const activeAnalysis =
    activeDetail?.analyses?.find((a) => a.id === selectedAnalysisId) ||
    activeDetail?.analyses?.[0] ||
    null;
  const displayedSummary = activeAnalysis?.markdown || activeDetail?.summary_markdown || "";

  return (
    <div
      className={styles.backdrop}
      data-studio-backdrop-fullscreen={backdropFsAttr}
      onClick={(event) => {
        if (event.target === event.currentTarget && !importing && !generatingAction) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="video-library-title"
    >
      <div
        className={styles.modal}
        data-studio-modal-fullscreen={modalFsAttr}
        onClick={(e) => e.stopPropagation()}
      >
        <header className={styles.header}>
          <div className={styles.headerLeft}>
            <span className={styles.headerIcon}>
              <Film size={20} />
            </span>
            <div>
              <h2 id="video-library-title" className={styles.headerTitle}>
                Mes Vidéos
                <span className={styles.countBadge}>{videos.length}</span>
              </h2>
              <p className={styles.headerSubtitle}>
                Vos vidéos YouTube sauvegardées : liens, transcriptions intégrales et résumés IA.
              </p>
            </div>
          </div>
          <div className={styles.headerRight}>
            <OfflineModeToggle variant="compact" />
            <button
              type="button"
              className={styles.importToggleBtn}
              onClick={() => setShowImportBar((old) => !old)}
              disabled={importing || isOffline}
              title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
            >
              <Plus size={15} />
              <span>Importer une vidéo</span>
            </button>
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
              disabled={importing || Boolean(generatingAction)}
              aria-label="Fermer Mes Vidéos"
              title="Fermer"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        {showImportBar && (
          <form className={styles.importBar} onSubmit={(e) => void handleImportSubmit(e)}>
            <div className={styles.importRow}>
              <input
                type="url"
                className={styles.importInput}
                value={importUrl}
                onChange={(e) => setImportUrl(e.target.value)}
                placeholder="https://www.youtube.com/watch?v=... ou https://youtu.be/..."
                disabled={importing}
                required
                autoFocus
              />
              <select
                className={styles.importSelect}
                value={importAction}
                onChange={(e) => setImportAction(e.target.value as ImportActionOption)}
                disabled={importing}
                aria-label="Action après import"
              >
                <option value="summarize">Importer + Résumer</option>
                <option value="summarize_and_analyze">Importer + Résumer &amp; Analyser</option>
                <option value="analyze">Importer + Analyser</option>
                <option value="key_points">Importer + Points clés &amp; Chapitres</option>
                <option value="study">Importer + Fiche &amp; Quiz</option>
                <option value="translate_fr">Importer + Traduire en français</option>
                <option value="custom">Importer + Consigne libre…</option>
                <option value="none">Transcript intégral uniquement</option>
              </select>
              {importing ? (
                <button
                  type="button"
                  className={styles.importSubmitBtn}
                  onClick={cancelVideoJob}
                  aria-label="Interrompre l'extraction de la vidéo"
                >
                  <Square size={13} />
                  <span>Interrompre</span>
                </button>
              ) : (
                <button
                  type="submit"
                  className={styles.importSubmitBtn}
                  disabled={!importUrl.trim() || (importAction === "custom" && !importCustomPrompt.trim())}
                >
                  <SquarePlay size={14} />
                  <span>Importer</span>
                </button>
              )}
            </div>
            {importAction === "custom" && (
              <input
                type="text"
                className={styles.importInput}
                value={importCustomPrompt}
                onChange={(e) => setImportCustomPrompt(e.target.value)}
                placeholder="Votre consigne sur la vidéo (ex. Extrais toutes les recommandations)…"
                disabled={importing}
                required
              />
            )}
          </form>
        )}

        {error && (
          <div className={styles.errorBanner} role="alert">
            <CircleAlert size={15} />
            <span>{error}</span>
          </div>
        )}

        <div className={styles.body}>
          {/* Colonne gauche : Onglets Mes Vidéos / Chaînes suivies */}
          <aside className={styles.sidebar} aria-label="Liste de mes vidéos et chaînes suivies">
            <div className={styles.sidebarTabs} role="tablist" aria-label="Navigation vidéothèque">
              <button
                type="button"
                role="tab"
                aria-selected={sidebarMode === "videos"}
                className={`${styles.sidebarTabBtn} ${sidebarMode === "videos" ? styles.sidebarTabBtnActive : ""}`}
                onClick={() => handleSwitchSidebarMode("videos")}
              >
                <Film size={13} />
                <span>Mes vidéos</span>
                <span className={styles.sidebarTabCount}>{videos.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sidebarMode === "channels"}
                className={`${styles.sidebarTabBtn} ${sidebarMode === "channels" ? styles.sidebarTabBtnActive : ""}`}
                onClick={() => handleSwitchSidebarMode("channels")}
              >
                <Tv size={13} />
                <span>Chaînes suivies</span>
                <span className={styles.sidebarTabCount}>{channels.length}</span>
                {totalUnreadCount > 0 && (
                  <span className={styles.unreadPill}>{totalUnreadCount}</span>
                )}
              </button>
            </div>

            {sidebarMode === "channels" ? (
              <VideoChannelsBar
                channels={channels}
                videos={videos}
                selectedChannelId={selectedChannelId}
                selectedVideoId={selectedId}
                defaultModel={defaultModel}
                onSelectChannel={selectChannelAndPreview}
                onSelectVideo={(vidId) => {
                  if (vidId !== selectedId) {
                    setDetailLoading(true);
                    setSelectedId(vidId);
                  }
                }}
                onChannelsUpdated={setChannels}
                onVideosChanged={async (selectVideoId) => {
                  await loadList(selectVideoId);
                }}
                onError={setError}
              />
            ) : (
              <>
                <div className={styles.searchWrap}>
                  <Search size={14} />
                  <input
                    type="search"
                    className={styles.searchInput}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filtrer par titre ou chaîne…"
                    aria-label="Rechercher dans mes vidéos"
                  />
                </div>

                {channels.length > 0 && (
                  <div className={styles.scopeFilterRow} role="group" aria-label="Périmètre des vidéos">
                    <button
                      type="button"
                      className={`${styles.scopePill} ${videoScope === "all" ? styles.scopePillActive : ""}`}
                      onClick={() => setVideoScope("all")}
                    >
                      Toutes ({videos.length})
                    </button>
                    <button
                      type="button"
                      className={`${styles.scopePill} ${videoScope === "standalone" ? styles.scopePillActive : ""}`}
                      onClick={() => setVideoScope("standalone")}
                      title="Masquer les vidéos issues des chaînes suivies"
                    >
                      Hors chaînes ({standaloneCount})
                    </button>
                  </div>
                )}

                {listLoading && videos.length === 0 ? (
                  <div className={styles.emptyState}>
                    <LoaderCircle size={18} className="spin" />
                    <span>Chargement de vos vidéos…</span>
                  </div>
                ) : filteredVideos.length === 0 ? (
                  <div className={styles.emptyState}>
                    <SquarePlay size={24} />
                    <strong>{videos.length === 0 ? "Aucune vidéo enregistrée" : "Aucun résultat"}</strong>
                    <p>
                      {videos.length === 0
                        ? "Importez une vidéo YouTube depuis ici ou depuis le tchat : son titre, son lien, son transcript intégral et son résumé seront conservés."
                        : "Essayez un autre mot-clé ou changez de filtre."}
                    </p>
                  </div>
                ) : (
                  <ul className={styles.videoList}>
                    {filteredVideos.map((vid) => {
                      const isActive = vid.id === selectedId;
                      return (
                        <li key={vid.id}>
                          <button
                            type="button"
                            className={`${styles.videoItem} ${isActive ? styles.videoItemActive : ""}`}
                            onClick={() => {
                              if (vid.id !== selectedId) {
                                setDetailLoading(true);
                                setSelectedId(vid.id);
                              }
                            }}
                            title={vid.title}
                          >
                            <div className={styles.videoItemTitle}>{vid.title}</div>
                            <div className={styles.videoItemMeta}>
                              <span>{vid.author || "YouTube"}</span>
                              {vid.duration && <span>· {vid.duration}</span>}
                              <span>· {formatShortDate(vid.published_at || vid.updated_at)}</span>
                            </div>
                            <div className={styles.videoItemBadges}>
                              {vid.is_unread && (
                                <span className={`${styles.badge} ${styles.badgeUnread}`}>Nouveau</span>
                              )}
                              {vid.has_summary ? (
                                <span className={`${styles.badge} ${styles.badgeSummary}`}>Résumé prêt</span>
                              ) : (
                                <span className={`${styles.badge} ${styles.badgePending}`}>Sans résumé</span>
                              )}
                              <span className={styles.badge}>
                                {vid.transcript_chars.toLocaleString("fr-FR")} car.
                              </span>
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
          </aside>

          {/* Volet droit : Détail de la vidéo sélectionnée */}
          <section className={styles.detailPane} aria-label="Détails de la vidéo">
            {detailLoading ? (
              <div className={styles.emptyState}>
                <LoaderCircle size={20} className="spin" />
                <span>Chargement du transcript et du résumé…</span>
              </div>
            ) : !detail ? (
              <div className={styles.emptyState}>
                <Film size={28} />
                <strong>Sélectionnez une vidéo</strong>
                <p>Consultez son lien YouTube, son résumé structuré et l’intégralité de son transcript.</p>
              </div>
            ) : (
              <>
                <div className={styles.detailHeader}>
                  <div className={styles.detailTitleBlock}>
                    {renaming ? (
                      <form className={styles.renameForm} onSubmit={(e) => void handleCommitRename(e)}>
                        <input
                          type="text"
                          className={styles.renameInput}
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          maxLength={255}
                          autoFocus
                        />
                        <button type="submit" className={styles.miniBtn} aria-label="Enregistrer le titre" title="Enregistrer">
                          <Check size={14} />
                        </button>
                        <button
                          type="button"
                          className={styles.miniBtn}
                          onClick={() => setRenaming(false)}
                          aria-label="Annuler le renommage"
                          title="Annuler"
                        >
                          <X size={14} />
                        </button>
                      </form>
                    ) : (
                      <div className={styles.detailTitleRow}>
                        <h3>{detail.title}</h3>
                        <button
                          type="button"
                          className={styles.miniBtn}
                          onClick={() => {
                            setRenameDraft(detail.title);
                            setRenaming(true);
                          }}
                          title="Renommer cette vidéo"
                          aria-label="Renommer cette vidéo"
                        >
                          <Pencil size={13} />
                        </button>
                      </div>
                    )}
                    <div className={styles.detailMetaLine}>
                      <span>{detail.author || "YouTube"}</span>
                      {detail.duration && <span>· ⏱ {detail.duration}</span>}
                      {detail.lang_label && <span>· {detail.lang_label}</span>}
                      <span>· {detail.transcript_chars.toLocaleString("fr-FR")} car.</span>
                    </div>
                  </div>

                  <div className={styles.detailActions}>
                    <a
                      href={detail.url}
                      target="_blank"
                      rel="noreferrer"
                      className={styles.ytLinkBtn}
                      title="Ouvrir la vidéo sur YouTube"
                    >
                      <SquarePlay size={14} />
                      <span>YouTube</span>
                      <ExternalLink size={12} />
                    </a>
                    {detail.video_id && (
                      <button
                        type="button"
                        className={styles.miniBtn}
                        onClick={() => setShowEmbed((old) => !old)}
                        title="Afficher ou masquer le lecteur vidéo intégré"
                      >
                        <Play size={13} />
                        <span>{showEmbed ? "Masquer" : "Lecteur"}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className={`${styles.brainBtn} ${showBrainBar ? styles.brainBtnActive : ""}`}
                      onClick={() => setShowBrainBar((old) => !old)}
                      title="Envoyer cette vidéo (résumé + transcript + lecteur) dans une note du Deuxième Cerveau"
                    >
                      <Brain size={13} />
                      <span>2ᵉ Cerveau</span>
                    </button>
                    <button
                      type="button"
                      className={styles.chatBtn}
                      disabled={attaching}
                      onClick={() => void handleAttachToChat()}
                      title="Joindre immédiatement ce transcript au tchat pour en discuter"
                    >
                      {attaching ? <LoaderCircle size={13} className="spin" /> : <MessageSquare size={13} />}
                      <span>Discuter</span>
                    </button>
                    <button
                      type="button"
                      className={`${styles.miniBtn} ${styles.dangerBtn}`}
                      disabled={deleting}
                      onClick={() => void handleDeleteVideo()}
                      title="Supprimer cette vidéo de Mes Vidéos"
                      aria-label="Supprimer cette vidéo"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                <VideoSendToBrainBar
                  key={detail.id}
                  open={showBrainBar}
                  video={detail}
                  onClose={() => setShowBrainBar(false)}
                />

                {!isOffline && showEmbed && detail.video_id && (
                  <div className={styles.embedBox}>
                    <iframe
                      key={`${detail.video_id}:${embedStartSec ?? "init"}`}
                      src={`https://www.youtube-nocookie.com/embed/${detail.video_id}${embedStartSec !== null ? `?start=${embedStartSec}&autoplay=1` : ""}`}
                      title={detail.title}
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                    />
                  </div>
                )}

                <div className={styles.tabsBar} role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "summary"}
                    className={`${styles.tabBtn} ${activeTab === "summary" ? styles.tabBtnActive : ""}`}
                    onClick={() => setActiveTab("summary")}
                  >
                    <Sparkles size={14} />
                    <span>Résumé &amp; Analyses</span>
                    {detail.analyses.length > 0 && (
                      <span className={styles.tabCount}>{detail.analyses.length}</span>
                    )}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "transcript"}
                    className={`${styles.tabBtn} ${activeTab === "transcript" ? styles.tabBtnActive : ""}`}
                    onClick={() => setActiveTab("transcript")}
                  >
                    <FileText size={14} />
                    <span>Transcript intégral</span>
                  </button>
                </div>

                {activeTab === "summary" ? (
                  <div className={styles.tabContent}>
                    <div className={styles.actionToolbar}>
                      {YOUTUBE_TRANSCRIPT_ACTIONS.map((act) => (
                        <button
                          key={act.id}
                          type="button"
                          className={styles.genActionBtn}
                          disabled={Boolean(generatingAction) || isOffline}
                          onClick={() => void handleGenerateAnalysis(act.id)}
                          title={isOffline ? OFFLINE_DISABLED_REASON : act.description}
                        >
                          {generatingAction === act.id ? (
                            <LoaderCircle size={13} className="spin" />
                          ) : (
                            <ActionMiniIcon id={act.id} />
                          )}
                          <span>{act.shortLabel}</span>
                        </button>
                      ))}
                      <button
                        type="button"
                        className={styles.genActionBtn}
                        disabled={Boolean(generatingAction) || isOffline}
                        title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                        onClick={() => setShowCustomInput((old) => !old)}
                      >
                        <Pencil size={13} />
                        <span>Consigne libre</span>
                      </button>
                      {generatingAction && (
                        <button
                          type="button"
                          className={styles.miniBtn}
                          onClick={cancelVideoJob}
                          aria-label="Interrompre l'analyse en cours"
                        >
                          <Square size={12} />
                          <span>Interrompre</span>
                        </button>
                      )}
                      {displayedSummary && (
                        <button
                          type="button"
                          className={styles.miniBtn}
                          onClick={() => void handleCopy("summary", displayedSummary)}
                          style={{ marginLeft: "auto" }}
                        >
                          {copiedKey === "summary" ? <Check size={13} /> : <Copy size={13} />}
                          <span>{copiedKey === "summary" ? "Copié" : "Copier"}</span>
                        </button>
                      )}
                    </div>

                    {showCustomInput && (
                      <form
                        className={styles.customActionForm}
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleGenerateAnalysis("custom", customActionDraft);
                        }}
                      >
                        <input
                          type="text"
                          className={styles.importInput}
                          value={customActionDraft}
                          onChange={(e) => setCustomActionDraft(e.target.value)}
                          placeholder="Votre question ou consigne sur l'intégralité de la vidéo…"
                          disabled={Boolean(generatingAction)}
                          autoFocus
                        />
                        <button
                          type="submit"
                          className={styles.importSubmitBtn}
                          disabled={Boolean(generatingAction) || !customActionDraft.trim()}
                        >
                          {generatingAction === "custom" ? <LoaderCircle size={13} className="spin" /> : <Sparkles size={13} />}
                          <span>Lancer</span>
                        </button>
                      </form>
                    )}

                    {detail.analyses.length > 1 && (
                      <div className={styles.analysesSwitcher}>
                        {detail.analyses.map((entry) => {
                          const isCurrent = (activeAnalysis?.id || "") === entry.id;
                          return (
                            <button
                              key={entry.id}
                              type="button"
                              className={`${styles.analysisChip} ${isCurrent ? styles.analysisChipActive : ""}`}
                              onClick={() => setSelectedAnalysisId(entry.id)}
                            >
                              <span>{entry.label}</span>
                              <small>{formatShortDate(entry.created_at)}</small>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {displayedSummary ? (
                      <div className={`${styles.markdownBody} markdown`}>
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          components={{
                            a: ({ href, children }) => {
                              if (href && href.startsWith("#yt-seek-")) {
                                const sec = Number.parseInt(href.slice("#yt-seek-".length), 10);
                                return (
                                  <button
                                    type="button"
                                    className={styles.timestampBtn}
                                    onClick={() => handleSeekToSeconds(sec)}
                                    title="Ouvrir le lecteur YouTube à ce repère"
                                  >
                                    {children}
                                  </button>
                                );
                              }
                              return (
                                <a href={href} target="_blank" rel="noopener noreferrer">
                                  {children}
                                </a>
                              );
                            },
                          }}
                        >
                          {injectTimestampLinks(displayedSummary)}
                        </ReactMarkdown>
                      </div>
                    ) : (
                      <div className={styles.emptySummaryBox}>
                        <Sparkles size={20} />
                        <p>
                          Aucun résumé enregistré pour le moment. Cliquez sur <strong>Résumer</strong> ou{" "}
                          <strong>Analyser</strong> ci-dessus pour générer une synthèse complète à partir du
                          transcript intégral.
                        </p>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className={styles.tabContent}>
                    <div className={styles.transcriptToolbar}>
                      <div className={styles.transcriptSearchWrap}>
                        <Search size={13} />
                        <input
                          type="search"
                          className={styles.transcriptSearchInput}
                          value={transcriptFilter}
                          onChange={(e) => setTranscriptFilter(e.target.value)}
                          placeholder="Rechercher dans le transcript…"
                        />
                        {transcriptFilter.trim() && (
                          <span className={styles.matchBadge}>
                            {filteredTranscriptInfo.matchCount} occ.
                          </span>
                        )}
                      </div>
                      <div className={styles.transcriptToolbarBtns}>
                        <button
                          type="button"
                          className={`${styles.miniBtn} ${rawTranscript ? styles.miniBtnActive : ""}`}
                          onClick={() => setRawTranscript(true)}
                        >
                          <FileText size={13} />
                          <span>Brut</span>
                        </button>
                        <button
                          type="button"
                          className={`${styles.miniBtn} ${!rawTranscript ? styles.miniBtnActive : ""}`}
                          onClick={() => setRawTranscript(false)}
                        >
                          <BookOpen size={13} />
                          <span>Formaté</span>
                        </button>
                        <button
                          type="button"
                          className={styles.miniBtn}
                          onClick={() => void handleCopy("transcript", detail.transcript_markdown || "")}
                        >
                          {copiedKey === "transcript" ? <Check size={13} /> : <Copy size={13} />}
                          <span>{copiedKey === "transcript" ? "Copié" : "Copier"}</span>
                        </button>
                        <button
                          type="button"
                          className={styles.miniBtn}
                          onClick={() => handleDownloadTranscript(detail)}
                          title="Télécharger toute la transcription en Markdown"
                        >
                          <Download size={13} />
                          <span>.md</span>
                        </button>
                      </div>
                    </div>

                    {rawTranscript ? (
                      <div className={styles.transcriptPre}>
                        {filteredTranscriptInfo.text.split("\n").map((line, idx) => {
                          const match = line.match(/^\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*(.*)$/);
                          if (!match) {
                            return (
                              <div key={idx} className={styles.transcriptLine}>
                                {line || "\u00A0"}
                              </div>
                            );
                          }
                          return (
                            <div key={idx} className={styles.transcriptLine}>
                              <button
                                type="button"
                                className={styles.timestampBtn}
                                onClick={() => handleSeekToTimestamp(match[1])}
                                title={`Lire à ${match[1]}`}
                              >
                                [{match[1]}]
                              </button>{" "}
                              <span>{match[2]}</span>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className={`${styles.markdownBody} markdown`}>
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          components={{
                            a: ({ href, children }) => {
                              if (href && href.startsWith("#yt-seek-")) {
                                const sec = Number.parseInt(href.slice("#yt-seek-".length), 10);
                                return (
                                  <button
                                    type="button"
                                    className={styles.timestampBtn}
                                    onClick={() => handleSeekToSeconds(sec)}
                                    title="Ouvrir le lecteur YouTube à ce repère"
                                  >
                                    {children}
                                  </button>
                                );
                              }
                              return (
                                <a href={href} target="_blank" rel="noopener noreferrer">
                                  {children}
                                </a>
                              );
                            },
                          }}
                        >
                          {injectTimestampLinks(filteredTranscriptInfo.text)}
                        </ReactMarkdown>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      </div>
      <BrainInlineDialog spec={confirmSpec} onClose={() => setConfirmSpec(null)} />
    </div>
  );
}
