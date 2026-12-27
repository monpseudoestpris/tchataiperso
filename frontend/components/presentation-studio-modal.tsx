"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FolderKanban,
  LoaderCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Presentation as PresentationIcon,
  Trash2,
  X,
} from "lucide-react";
import {
  addPresentationSlide,
  createPresentationPlan,
  deletePresentation,
  deletePresentationSlide,
  errorMessage,
  fetchPresentation,
  fetchPresentationPresets,
  fetchPresentations,
  fetchSavedVideos,
  listVisualDocs,
  regeneratePresentationSlide,
  reorderPresentationSlides,
  streamPresentationGeneration,
  streamPresentationRender,
  updatePresentationSlide,
  uploadPresentationSource,
  type Attachment,
  type ImageModel,
  type Model,
  type PresentationCreatePayload,
  type PresentationDeckFormat,
  type PresentationDetail,
  type PresentationLengthPreset,
  type PresentationPresetCatalog,
  type PresentationRenderMode,
  type PresentationSlideType,
  type PresentationSummary,
  type SavedVideoSummary,
  type VisualDocSummary,
} from "@/lib/api";
import { ImageModelModal } from "@/components/image-model-modal";
import { ModelPickerModal } from "@/components/model-picker-modal";
import {
  PresentationSourcesPanel,
  type LocalTextBlock,
} from "@/components/presentation-sources-panel";
import { PresentationStageViewer } from "@/components/presentation-stage-viewer";
import { StudioFullscreenButton, useStudioFullscreen } from "@/components/studio-modal-controls";
import { AiPremiumToggle } from "@/components/ai-premium-toggle";
import { OfflineModeToggle } from "@/components/offline-mode-toggle";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import styles from "./presentation-studio-modal.module.css";

const DEFAULT_NANO_BANANA_PRO = "google/gemini-3-pro-image";

export type PresentationStudioModalProps = {
  isOpen: boolean;
  onClose: () => void;
  initialPrompt?: string;
  initialPresentationId?: string | null;
  initialStylePreset?: string | null;
  initialLengthPreset?: PresentationLengthPreset | null;
  initialRenderMode?: PresentationRenderMode | null;
  models: Model[];
  imageModels: ImageModel[];
  currentTextModel: string;
  onRefreshModels?: () => Promise<void>;
  onCountChange?: (count: number) => void;
};

export function PresentationStudioModal({
  isOpen,
  onClose,
  initialPrompt = "",
  initialPresentationId = null,
  initialStylePreset = null,
  initialLengthPreset = null,
  initialRenderMode = null,
  models,
  imageModels,
  currentTextModel,
  onRefreshModels,
  onCountChange,
}: PresentationStudioModalProps) {
  const { isFullscreen, toggleFullscreen, backdropFsAttr, modalFsAttr } = useStudioFullscreen(false);
  const { isOffline } = useOfflineMode();
  const [presets, setPresets] = useState<PresentationPresetCatalog | null>(null);
  const [presentations, setPresentations] = useState<PresentationSummary[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [librarySearch, setLibrarySearch] = useState("");
  const [libraryOpen, setLibraryOpen] = useState(true);
  const [mobilePane, setMobilePane] = useState<"library" | "sources" | "stage">("sources");

  const [prompt, setPrompt] = useState(initialPrompt);
  const [textBlocks, setTextBlocks] = useState<LocalTextBlock[]>([]);
  const [uploadedFiles, setUploadedFiles] = useState<Attachment[]>([]);
  const [uploadingFiles, setUploadingFiles] = useState(false);

  const [availableVisualDocs, setAvailableVisualDocs] = useState<VisualDocSummary[]>([]);
  const [selectedVisualDocIds, setSelectedVisualDocIds] = useState<string[]>([]);
  const [availableVideos, setAvailableVideos] = useState<SavedVideoSummary[]>([]);
  const [selectedVideoIds, setSelectedVideoIds] = useState<string[]>([]);

  const [renderMode, setRenderMode] = useState<PresentationRenderMode>("visual_deck");
  const [deckFormat, setDeckFormat] = useState<PresentationDeckFormat>("presenter");
  const [lengthPreset, setLengthPreset] = useState<PresentationLengthPreset>("standard");
  const [language, setLanguage] = useState("fr");
  const [stylePreset, setStylePreset] = useState("notebook_editorial");
  const [customStyle, setCustomStyle] = useState("");

  const [selectedImageModel, setSelectedImageModel] = useState(DEFAULT_NANO_BANANA_PRO);
  const [selectedTextModel, setSelectedTextModel] = useState(currentTextModel);
  const [showImageModelModal, setShowImageModelModal] = useState(false);
  const [showTextModelModal, setShowTextModelModal] = useState(false);

  const [activePresentation, setActivePresentation] = useState<PresentationDetail | null>(null);
  const [activeSlideIndex, setActiveSlideIndex] = useState(0);
  const [stageTab, setStageTab] = useState<"deck" | "outline">("deck");
  const [presenterOpen, setPresenterOpen] = useState(false);

  const openSyncKey = `${isOpen}:${initialPresentationId ?? ""}:${initialPrompt}:${initialStylePreset ?? ""}:${initialLengthPreset ?? ""}:${initialRenderMode ?? ""}`;
  const [prevOpenSyncKey, setPrevOpenSyncKey] = useState(openSyncKey);
  if (openSyncKey !== prevOpenSyncKey) {
    setPrevOpenSyncKey(openSyncKey);
    if (isOpen) {
      if (initialPrompt) setPrompt(initialPrompt);
      if (initialStylePreset) setStylePreset(initialStylePreset);
      if (initialLengthPreset) setLengthPreset(initialLengthPreset);
      if (initialRenderMode) setRenderMode(initialRenderMode);
      if (!initialPresentationId && initialPrompt) {
        setActivePresentation(null);
        setMobilePane("sources");
      }
    }
  }

  const [busyState, setBusyState] = useState<"idle" | "planning" | "streaming">("idle");
  const [streamStatusText, setStreamStatusText] = useState("");
  const [regeneratingSlideId, setRegeneratingSlideId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const streamAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);

  const refreshList = useCallback(async () => {
    setListLoading(true);
    try {
      const list = await fetchPresentations();
      setPresentations(list);
      onCountChange?.(list.length);
    } catch {
      // Silencieux au chargement initial de liste
    } finally {
      setListLoading(false);
    }
  }, [onCountChange]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    async function bootstrap() {
      setListLoading(true);
      try {
        const [presetCat, list, vdocs, vids] = await Promise.all([
          fetchPresentationPresets(),
          fetchPresentations(),
          listVisualDocs().catch(() => [] as VisualDocSummary[]),
          fetchSavedVideos().catch(() => [] as SavedVideoSummary[]),
        ]);
        if (cancelled) return;
        setPresets(presetCat);
        setPresentations(list);
        onCountChange?.(list.length);
        setAvailableVisualDocs(vdocs);
        setAvailableVideos(vids);

        // Pré-sélection prioritaire Nano Banana Pro lorsqu'il est disponible
        if (presetCat.preferred_image_model) {
          setSelectedImageModel(presetCat.preferred_image_model);
        }
        if (!selectedTextModel && presetCat.preferred_text_model) {
          setSelectedTextModel(presetCat.preferred_text_model);
        }
        if (initialPresentationId) {
          const detail = await fetchPresentation(initialPresentationId).catch(() => null);
          if (!cancelled && detail) {
            setActivePresentation(detail);
            setActiveSlideIndex(0);
            setStageTab(detail.status === "draft_plan" ? "outline" : "deck");
            setMobilePane("stage");
          }
        }
      } catch (err) {
        if (!cancelled) setError(errorMessage(err));
      } finally {
        if (!cancelled) setListLoading(false);
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
      streamAbortRef.current?.abort();
      detailAbortRef.current?.abort();
    };
  }, [isOpen, initialPresentationId, onCountChange, selectedTextModel]);

  const filteredPresentations = useMemo(() => {
    const q = librarySearch.trim().toLowerCase();
    if (!q) return presentations;
    return presentations.filter(
      (p) => p.title.toLowerCase().includes(q) || p.subtitle.toLowerCase().includes(q),
    );
  }, [presentations, librarySearch]);

  if (!isOpen) return null;

  function buildPayload(): PresentationCreatePayload {
    return {
      prompt: prompt.trim(),
      render_mode: renderMode,
      deck_format: deckFormat,
      length_preset: lengthPreset,
      style_preset: stylePreset,
      custom_style: customStyle.trim(),
      language,
      text_model: selectedTextModel || currentTextModel,
      image_model: selectedImageModel || DEFAULT_NANO_BANANA_PRO,
      text_blocks: textBlocks
        .filter((b) => b.content.trim().length > 0)
        .map((b, idx) => ({
          title: b.title.trim() || `Note ${idx + 1}`,
          content: b.content.trim(),
        })),
      attachment_ids: uploadedFiles.map((f) => f.id),
      visual_doc_ids: selectedVisualDocIds,
      saved_video_ids: selectedVideoIds,
    };
  }

  async function handleSelectExisting(id: string) {
    if (busyState !== "idle") return;
    detailAbortRef.current?.abort();
    const ctrl = new AbortController();
    detailAbortRef.current = ctrl;
    setError("");
    try {
      const detail = await fetchPresentation(id, ctrl.signal);
      setActivePresentation(detail);
      setActiveSlideIndex(0);
      setStageTab(detail.status === "draft_plan" ? "outline" : "deck");
      setMobilePane("stage");
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") return;
      setError(errorMessage(err));
    }
  }

  function handleStartFresh() {
    if (busyState !== "idle") return;
    setActivePresentation(null);
    setActiveSlideIndex(0);
    setError("");
    setMobilePane("sources");
  }

  async function handleUploadFiles(files: File[]) {
    setUploadingFiles(true);
    setError("");
    try {
      const uploaded: Attachment[] = [];
      for (const file of files) {
        const att = await uploadPresentationSource(file);
        uploaded.push(att);
      }
      setUploadedFiles((prev) => [...prev, ...uploaded]);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploadingFiles(false);
    }
  }

  async function handleGeneratePlanOnly() {
    if (isOffline) {
      setError(OFFLINE_DISABLED_REASON);
      return;
    }
    setBusyState("planning");
    setStreamStatusText("Analyse des sources et rédaction du plan des diapositives…");
    setError("");
    try {
      const created = await createPresentationPlan(buildPayload());
      setActivePresentation(created);
      setActiveSlideIndex(0);
      setStageTab("outline");
      setMobilePane("stage");
      await refreshList();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyState("idle");
      setStreamStatusText("");
    }
  }

  async function handleGenerateFullDeck() {
    if (isOffline) {
      setError(OFFLINE_DISABLED_REASON);
      return;
    }
    streamAbortRef.current?.abort();
    const ctrl = new AbortController();
    streamAbortRef.current = ctrl;
    setBusyState("streaming");
    setStreamStatusText("Conception du storyboard à partir de vos sources…");
    setError("");
    setMobilePane("stage");

    try {
      await streamPresentationGeneration(buildPayload(), ctrl.signal, (ev) => {
        if (ev.type === "status") {
          setStreamStatusText(ev.data.message ?? "Analyse en cours…");
        } else if (ev.type === "plan_ready") {
          setActivePresentation(ev.data.presentation);
          setActiveSlideIndex(0);
          setStageTab("deck");
          setStreamStatusText("Plan prêt — génération des planches 16:9…");
        } else if (ev.type === "slide_started") {
          setStreamStatusText(
            `Rendu 16:9 de la slide ${ev.data.position + 1}/${ev.data.total} : « ${ev.data.title} »…`,
          );
        } else if (ev.type === "slide_ready") {
          setActivePresentation((prev) => {
            if (!prev) return prev;
            const nextSlides = prev.slides.map((s) =>
              s.id === ev.data.slide.id ? ev.data.slide : s,
            );
            const readyCount = nextSlides.filter((s) => s.image_status === "ready").length;
            return { ...prev, slides: nextSlides, ready_images_count: readyCount };
          });
        } else if (ev.type === "slide_error") {
          setActivePresentation((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              slides: prev.slides.map((s) =>
                s.id === ev.data.slide_id
                  ? { ...s, image_status: "error", image_error: ev.data.error }
                  : s,
              ),
            };
          });
        } else if (ev.type === "done") {
          setActivePresentation(ev.data.presentation);
        }
      });
      await refreshList();
    } catch (err) {
      if ((err as { name?: string })?.name !== "AbortError") {
        setError(errorMessage(err));
      }
    } finally {
      setBusyState("idle");
      setStreamStatusText("");
    }
  }

  async function handleRenderExistingSlides(onlyMissing: boolean) {
    if (!activePresentation) return;
    streamAbortRef.current?.abort();
    const ctrl = new AbortController();
    streamAbortRef.current = ctrl;
    setBusyState("streaming");
    setStreamStatusText("Lancement du rendu des diapositives 16:9…");
    setError("");
    setStageTab("deck");

    try {
      await streamPresentationRender(
        activePresentation.id,
        { only_missing: onlyMissing, image_model: selectedImageModel },
        ctrl.signal,
        (ev) => {
          if (ev.type === "status") {
            setStreamStatusText(ev.data.message ?? "Rendu en cours…");
          } else if (ev.type === "slide_started") {
            setStreamStatusText(
              `Rendu 16:9 de la slide ${ev.data.position + 1}/${ev.data.total} : « ${ev.data.title} »…`,
            );
          } else if (ev.type === "slide_ready") {
            setActivePresentation((prev) => {
              if (!prev) return prev;
              const nextSlides = prev.slides.map((s) =>
                s.id === ev.data.slide.id ? ev.data.slide : s,
              );
              const readyCount = nextSlides.filter((s) => s.image_status === "ready").length;
              return { ...prev, slides: nextSlides, ready_images_count: readyCount };
            });
          } else if (ev.type === "slide_error") {
            setActivePresentation((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                slides: prev.slides.map((s) =>
                  s.id === ev.data.slide_id
                    ? { ...s, image_status: "error", image_error: ev.data.error }
                    : s,
                ),
              };
            });
          } else if (ev.type === "done") {
            setActivePresentation(ev.data.presentation);
          }
        },
      );
      await refreshList();
    } catch (err) {
      if ((err as { name?: string })?.name !== "AbortError") {
        setError(errorMessage(err));
      }
    } finally {
      setBusyState("idle");
      setStreamStatusText("");
    }
  }

  async function handleSaveSlide(
    slideId: string,
    patch: {
      slide_type?: PresentationSlideType;
      title?: string;
      subtitle?: string;
      speaker_notes?: string;
      image_prompt?: string;
    },
  ) {
    if (!activePresentation) return;
    setError("");
    try {
      const updatedSlide = await updatePresentationSlide(activePresentation.id, slideId, patch);
      setActivePresentation((prev) =>
        prev
          ? {
              ...prev,
              slides: prev.slides.map((s) => (s.id === updatedSlide.id ? updatedSlide : s)),
            }
          : prev,
      );
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function handleAddSlide() {
    if (!activePresentation) return;
    try {
      const updated = await addPresentationSlide(activePresentation.id, {
        slide_type: "bullets",
        title: `Nouvelle diapositive ${activePresentation.slides.length + 1}`,
        speaker_notes: "",
      });
      setActivePresentation(updated);
      await refreshList();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function handleDeleteSlide(slideId: string) {
    if (!activePresentation) return;
    try {
      const updated = await deletePresentationSlide(activePresentation.id, slideId);
      setActivePresentation(updated);
      setActiveSlideIndex((idx) => Math.max(0, Math.min(idx, updated.slides.length - 1)));
      await refreshList();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function handleMoveSlide(index: number, direction: -1 | 1) {
    if (!activePresentation) return;
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= activePresentation.slides.length) return;
    const ids = activePresentation.slides.map((s) => s.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(targetIdx, 0, moved);
    try {
      const updated = await reorderPresentationSlides(activePresentation.id, ids);
      setActivePresentation(updated);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function handleRegenerateSingleSlide(slideId: string, customPrompt: string) {
    if (!activePresentation) return;
    setRegeneratingSlideId(slideId);
    setError("");
    try {
      const updatedSlide = await regeneratePresentationSlide(activePresentation.id, slideId, {
        image_prompt: customPrompt,
        image_model: selectedImageModel,
      });
      setActivePresentation((prev) => {
        if (!prev) return prev;
        const nextSlides = prev.slides.map((s) => (s.id === updatedSlide.id ? updatedSlide : s));
        const readyCount = nextSlides.filter((s) => s.image_status === "ready").length;
        return { ...prev, slides: nextSlides, ready_images_count: readyCount };
      });
      await refreshList();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRegeneratingSlideId(null);
    }
  }

  async function handleDeletePresentation(id: string) {
    if (busyState !== "idle") return;
    try {
      await deletePresentation(id);
      if (activePresentation?.id === id) {
        setActivePresentation(null);
      }
      await refreshList();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div
      className={styles.backdrop}
      data-studio-backdrop-fullscreen={backdropFsAttr}
      role="dialog"
      aria-modal="true"
      aria-labelledby="presentation-studio-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && busyState === "idle") onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !presenterOpen && !showImageModelModal && !showTextModelModal && busyState === "idle") {
          onClose();
        }
      }}
    >
      <div
        className={styles.modal}
        data-studio-modal-fullscreen={modalFsAttr}
        onClick={(e) => e.stopPropagation()}
      >
        <header className={styles.header}>
          <div className={styles.headerLeft}>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => setLibraryOpen((v) => !v)}
              aria-label={libraryOpen ? "Masquer la bibliothèque" : "Afficher la bibliothèque"}
              title={libraryOpen ? "Masquer la bibliothèque" : "Afficher la bibliothèque"}
            >
              {libraryOpen ? <PanelLeftClose size={17} /> : <PanelLeftOpen size={17} />}
            </button>
            <div className={styles.headerIcon}>
              <PresentationIcon size={19} />
            </div>
            <div>
              <h2 id="presentation-studio-title" className={styles.headerTitle}>
                Studio Présentations
                <span className={styles.headerTag}>NotebookLM · Nano Banana Pro</span>
              </h2>
              <p className={styles.headerSubtitle}>
                Transformez vos notes, PDF et fichiers Word (.doc / .docx) en présentations 16:9 illustrées et cohérentes.
              </p>
            </div>
          </div>

          <div className={styles.headerRight}>
            <AiPremiumToggle scope="presentations" compact />
            <OfflineModeToggle variant="compact" />
            <button
              type="button"
              className={styles.newDeckBtn}
              disabled={busyState !== "idle" || isOffline}
              title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
              onClick={handleStartFresh}
            >
              <Plus size={14} />
              <span>Nouvelle présentation</span>
            </button>
            <StudioFullscreenButton
              isFullscreen={isFullscreen}
              onToggle={toggleFullscreen}
              className={styles.iconBtn}
              size={16}
            />
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => {
                streamAbortRef.current?.abort();
                onClose();
              }}
              aria-label="Fermer le Studio Présentations"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        {/* Onglets mobiles (375px–1120px) */}
        <div className={styles.mobileTabs}>
          <button
            type="button"
            className={`${styles.mobileTabBtn} ${mobilePane === "library" ? styles.mobileTabBtnActive : ""}`}
            onClick={() => setMobilePane("library")}
          >
            Bibliothèque ({presentations.length})
          </button>
          <button
            type="button"
            className={`${styles.mobileTabBtn} ${mobilePane === "sources" ? styles.mobileTabBtnActive : ""}`}
            onClick={() => setMobilePane("sources")}
          >
            Sources & Studio
          </button>
          <button
            type="button"
            className={`${styles.mobileTabBtn} ${mobilePane === "stage" ? styles.mobileTabBtnActive : ""}`}
            onClick={() => setMobilePane("stage")}
          >
            Diaporama
          </button>
        </div>

        <div className={`${styles.workspace} ${!libraryOpen ? styles.workspaceCollapsedLib : ""}`}>
          {libraryOpen && (
            <aside
              className={`${styles.libraryPane} ${mobilePane !== "library" ? styles.hiddenMobilePane : ""}`}
              aria-label="Bibliothèque des présentations sauvegardées"
            >
              <div className={styles.paneHeader}>
                <span className={styles.paneTitle}>
                  <FolderKanban size={14} />
                  <span>Mes Decks</span>
                </span>
                <span className={styles.numericBadge}>{presentations.length}</span>
              </div>

              <div className={styles.librarySearchWrap}>
                <input
                  type="search"
                  className={styles.searchInput}
                  placeholder="Rechercher un deck…"
                  value={librarySearch}
                  onChange={(e) => setLibrarySearch(e.target.value)}
                />
              </div>

              <div className={styles.libraryList}>
                {listLoading ? (
                  <div style={{ padding: 16, display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
                    <LoaderCircle size={14} className={styles.spin} />
                    <span>Chargement…</span>
                  </div>
                ) : filteredPresentations.length === 0 ? (
                  <div style={{ padding: 14, fontSize: 12, color: "var(--ink-muted)", lineHeight: 1.5 }}>
                    Aucune présentation enregistrée pour le moment.
                  </div>
                ) : (
                  filteredPresentations.map((item) => (
                    <div
                      key={item.id}
                      className={`${styles.deckCard} ${
                        activePresentation?.id === item.id ? styles.deckCardActive : ""
                      }`}
                    >
                      <div className={styles.deckCardTop}>
                        <button
                          type="button"
                          style={{
                            background: "transparent",
                            textAlign: "left",
                            padding: 0,
                            flex: 1,
                            minWidth: 0,
                          }}
                          onClick={() => void handleSelectExisting(item.id)}
                        >
                          <div className={styles.deckCardTitle}>{item.title}</div>
                        </button>
                        <button
                          type="button"
                          className={styles.deckDeleteBtn}
                          disabled={busyState !== "idle"}
                          onClick={() => void handleDeletePresentation(item.id)}
                          aria-label={`Supprimer ${item.title}`}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                      <div className={styles.deckCardMeta}>
                        <span>
                          {item.ready_images_count}/{item.slides_count} slides
                        </span>
                        <span>{item.render_mode === "visual_deck" ? "Visuel 16:9" : "Hybride"}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </aside>
          )}

          <PresentationSourcesPanel
            presets={presets}
            prompt={prompt}
            onChangePrompt={setPrompt}
            textBlocks={textBlocks}
            onAddTextBlock={() =>
              setTextBlocks((prev) => [
                ...prev,
                { id: `tb-${Date.now()}-${prev.length}`, title: `Note ${prev.length + 1}`, content: "" },
              ])
            }
            onUpdateTextBlock={(id, patch) =>
              setTextBlocks((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)))
            }
            onRemoveTextBlock={(id) => setTextBlocks((prev) => prev.filter((b) => b.id !== id))}
            uploadedFiles={uploadedFiles}
            uploadingFiles={uploadingFiles}
            onUploadFiles={(files) => void handleUploadFiles(files)}
            onRemoveUploadedFile={(id) => setUploadedFiles((prev) => prev.filter((f) => f.id !== id))}
            availableVisualDocs={availableVisualDocs}
            selectedVisualDocIds={selectedVisualDocIds}
            onToggleVisualDoc={(id) =>
              setSelectedVisualDocIds((prev) =>
                prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
              )
            }
            availableVideos={availableVideos}
            selectedVideoIds={selectedVideoIds}
            onToggleVideo={(id) =>
              setSelectedVideoIds((prev) =>
                prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
              )
            }
            renderMode={renderMode}
            onChangeRenderMode={setRenderMode}
            deckFormat={deckFormat}
            onChangeDeckFormat={setDeckFormat}
            lengthPreset={lengthPreset}
            onChangeLengthPreset={setLengthPreset}
            language={language}
            onChangeLanguage={setLanguage}
            stylePreset={stylePreset}
            onChangeStylePreset={setStylePreset}
            customStyle={customStyle}
            onChangeCustomStyle={setCustomStyle}
            imageModel={selectedImageModel}
            imageModels={imageModels}
            onOpenImageModelPicker={() => setShowImageModelModal(true)}
            textModel={selectedTextModel}
            textModels={models}
            onOpenTextModelPicker={() => setShowTextModelModal(true)}
            busyState={busyState}
            onGeneratePlanOnly={() => void handleGeneratePlanOnly()}
            onGenerateFullDeck={() => void handleGenerateFullDeck()}
            onAbortStream={() => streamAbortRef.current?.abort()}
            hiddenOnMobile={mobilePane !== "sources"}
          />

          <PresentationStageViewer
            presentation={activePresentation}
            presets={presets}
            activeSlideIndex={activeSlideIndex}
            onSelectSlideIndex={setActiveSlideIndex}
            stageTab={stageTab}
            onChangeStageTab={setStageTab}
            busyState={busyState}
            streamStatusText={streamStatusText}
            regeneratingSlideId={regeneratingSlideId}
            error={error}
            onDismissError={() => setError("")}
            onRenderSlides={(onlyMissing) => void handleRenderExistingSlides(onlyMissing)}
            onSaveSlide={handleSaveSlide}
            onAddSlide={handleAddSlide}
            onDeleteSlide={handleDeleteSlide}
            onMoveSlide={handleMoveSlide}
            onRegenerateSlide={handleRegenerateSingleSlide}
            presenterOpen={presenterOpen}
            onTogglePresenter={setPresenterOpen}
            hiddenOnMobile={mobilePane !== "stage"}
          />
        </div>
      </div>

      {showImageModelModal && (
        <ImageModelModal
          currentModel={selectedImageModel}
          models={imageModels}
          onSelectModel={(mid) => {
            setSelectedImageModel(mid);
            setShowImageModelModal(false);
          }}
          onClose={() => setShowImageModelModal(false)}
          onRefreshModels={onRefreshModels}
        />
      )}

      <ModelPickerModal
        isOpen={showTextModelModal}
        onClose={() => setShowTextModelModal(false)}
        models={models}
        selectedModelId={selectedTextModel}
        onSelectModel={(mid) => {
          setSelectedTextModel(mid);
          setShowTextModelModal(false);
        }}
        onRefreshModels={onRefreshModels}
      />
    </div>
  );
}
