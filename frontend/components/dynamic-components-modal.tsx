"use client";

import {
  ArrowLeft,
  ChevronDown,
  Copy,
  Download,
  Eye,
  LoaderCircle,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pin,
  Play,
  Plus,
  Star,
  Trash2,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { BrainInlineDialog, type BrainInlineDialogSpec } from "./brain-inline-dialog";
import { OfflineModeToggle } from "./offline-mode-toggle";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import { useModalEscape } from "./studio-modal-controls";
import { ModelModal } from "./model-modal";
import { useModelFavorites } from "@/lib/model-favorites";
import {
  cloneDynamicComponent,
  COMPONENT_CATEGORIES,
  createDynamicComponent,
  createEmptyManifest,
  deleteDynamicComponent,
  errorMessage,
  exportDynamicComponentRecipe,
  fetchComponentRuns,
  fetchDynamicComponent,
  fetchDynamicComponents,
  generateComponentCustomUi,
  importDynamicComponentRecipe,
  updateDynamicComponent,
  type DynamicComponentDetail,
  type DynamicComponentRun,
  type DynamicComponentSummary,
  type Model,
  type SharedComponentTemplate,
  type StarterComponentTemplate,
} from "@/lib/api";
import {
  DynamicComponentBuilder,
  type EditableComponentDraft,
} from "./dynamic-component-builder";
import {
  ComponentIcon,
  DynamicComponentRenderer,
} from "./dynamic-component-renderer";
import { ComponentCustomLogo } from "./dynamic-component-theme";
import styles from "./dynamic-components-modal.module.css";

export type StudioPosture = "library" | "use" | "design";

export interface DynamicComponentsModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialPosture?: StudioPosture;
  initialComponentId?: string | null;
  initialBuilderMode?: "wizard" | "bricks";
  initialPrompt?: string;
  initialSearchQuery?: string;
  conversationId?: string | null;
  models?: Model[];
  currentModel?: string;
  onRefreshModels?: () => Promise<void>;
  onComponentsChanged?: (items: DynamicComponentSummary[]) => void;
  onOpenBridgedResource?: (res: {
    target: "chat" | "page" | "presentation";
    conversation_id?: string;
    page_id?: string;
    presentation_id?: string;
  }) => void;
}

function makeFreshDraft(prompt = ""): EditableComponentDraft {
  return {
    name: "Nouveau composant",
    tagline: "",
    description: "",
    category: "productivite",
    icon: "puzzle",
    accent_tone: "accent",
    mission: prompt,
    system_prompt: "",
    model: "auto",
    creativity: 0.35,
    render_mode: "native",
    is_reusable_card: false,
    is_shared_template: false,
    manifest: createEmptyManifest(),
  };
}

function detailToDraft(detail: DynamicComponentDetail): EditableComponentDraft {
  return {
    name: detail.name,
    tagline: detail.tagline,
    description: detail.description,
    category: detail.category,
    icon: detail.icon,
    accent_tone: detail.accent_tone,
    mission: detail.mission,
    system_prompt: detail.system_prompt,
    model: detail.model,
    creativity: detail.creativity,
    render_mode: detail.render_mode,
    is_reusable_card: detail.is_reusable_card,
    is_shared_template: detail.is_shared_template,
    manifest: detail.manifest,
  };
}

export function DynamicComponentsModal(props: DynamicComponentsModalProps) {
  if (!props.isOpen) return null;
  return <DynamicComponentsModalInner {...props} />;
}

function DynamicComponentsModalInner({
  onClose,
  initialPosture = "library",
  initialComponentId = null,
  initialBuilderMode = "wizard",
  initialPrompt = "",
  initialSearchQuery = "",
  conversationId,
  models = [],
  currentModel,
  onRefreshModels,
  onComponentsChanged,
  onOpenBridgedResource,
}: DynamicComponentsModalProps) {
  const [selectedExecModel, setSelectedExecModel] = useState<string>(
    currentModel || models[0]?.id || "",
  );
  const [headerModelModalOpen, setHeaderModelModalOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(true);
  const [builderCollapsed, setBuilderCollapsed] = useState(false);
  const [confirmSpec, setConfirmSpec] = useState<BrainInlineDialogSpec | null>(null);
  useModalEscape(true, onClose, { disabled: Boolean(confirmSpec) || headerModelModalOpen });
  const { isFavorite } = useModelFavorites("llm");
  const { isOffline } = useOfflineMode();
  const headerModelInfo = useMemo(
    () => models.find((m) => m.id === selectedExecModel) ?? null,
    [models, selectedExecModel],
  );
  const headerModelPriceTag = useMemo(() => {
    if (!headerModelInfo) return null;
    if (headerModelInfo.prompt_price_1m === 0) return "Gratuit";
    if (headerModelInfo.prompt_price_1m !== undefined) {
      const val = headerModelInfo.prompt_price_1m;
      return val < 0.01 ? "<$0.01/M" : val < 1 ? `$${val.toFixed(2)}/M` : `$${val.toFixed(1)}/M`;
    }
    return null;
  }, [headerModelInfo]);
  const [posture, setPosture] = useState<StudioPosture>(() => {
    if (initialComponentId) {
      return initialPosture === "design" ? "design" : "use";
    }
    if (initialPrompt.trim() || initialPosture === "design") {
      return "design";
    }
    return "library";
  });
  const [builderMode, setBuilderMode] = useState<"wizard" | "bricks">(
    initialPrompt.trim() ? "wizard" : initialBuilderMode,
  );

  const [components, setComponents] = useState<DynamicComponentSummary[]>([]);
  const [starterTemplates, setStarterTemplates] = useState<StarterComponentTemplate[]>([]);
  const [sharedTemplates, setSharedTemplates] = useState<SharedComponentTemplate[]>([]);
  const [selectedDetail, setSelectedDetail] = useState<DynamicComponentDetail | null>(null);
  const [runs, setRuns] = useState<DynamicComponentRun[]>([]);
  const [draft, setDraft] = useState<EditableComponentDraft>(() =>
    makeFreshDraft(initialPrompt),
  );

  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>(initialSearchQuery);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [generatingUi, setGeneratingUi] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetchDynamicComponents();
        if (cancelled) return;
        setComponents(res.components);
        setStarterTemplates(res.starter_templates);
        setSharedTemplates(res.shared_templates);
        onComponentsChanged?.(res.components);

        if (initialComponentId) {
          const [full, compRuns] = await Promise.all([
            fetchDynamicComponent(initialComponentId),
            fetchComponentRuns(initialComponentId),
          ]);
          if (cancelled) return;
          setSelectedDetail(full);
          setRuns(compRuns);
          setDraft(detailToDraft(full));
          setPosture(initialPosture === "design" ? "design" : "use");
        }
      } catch (err) {
        if (!cancelled) setError(errorMessage(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialComponentId, initialPosture, onComponentsChanged]);

  const reusableComponents = useMemo(
    () => components.filter((c) => c.is_reusable_card),
    [components],
  );

  const filteredComponents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return components.filter((c) => {
      if (categoryFilter !== "all" && c.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.tagline.toLowerCase().includes(q) ||
        c.mission.toLowerCase().includes(q)
      );
    });
  }, [categoryFilter, components, searchQuery]);

  async function openExistingComponent(id: string, targetPosture: "use" | "design") {
    setLoading(true);
    setError(null);
    try {
      const [full, compRuns] = await Promise.all([
        fetchDynamicComponent(id),
        fetchComponentRuns(id),
      ]);
      setSelectedDetail(full);
      setRuns(compRuns);
      setDraft(detailToDraft(full));
      setBuilderMode("bricks");
      setPosture(targetPosture);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  function startNewComponent(startMode: "wizard" | "bricks") {
    setSelectedDetail(null);
    setRuns([]);
    setDraft(makeFreshDraft(""));
    setBuilderMode(startMode);
    setPosture("design");
    setError(null);
  }

  async function handleSaveDraft(
    overrideDraft?: EditableComponentDraft,
  ): Promise<DynamicComponentDetail | null> {
    const target = overrideDraft ?? draft;
    setSaving(true);
    setError(null);
    try {
      const saved = selectedDetail
        ? await updateDynamicComponent(selectedDetail.id, target)
        : await createDynamicComponent(target);
      setSelectedDetail(saved);
      setDraft(detailToDraft(saved));
      const lib = await fetchDynamicComponents();
      setComponents(lib.components);
      onComponentsChanged?.(lib.components);
      return saved;
    } catch (err) {
      setError(errorMessage(err));
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function ensureSavedBeforePreviewExecute(): Promise<string | null> {
    if (!selectedDetail) {
      const created = await handleSaveDraft();
      return created?.id ?? null;
    }
    const isDirty = JSON.stringify(draft) !== JSON.stringify(detailToDraft(selectedDetail));
    if (isDirty) {
      const updated = await handleSaveDraft();
      return updated?.id ?? selectedDetail.id;
    }
    return selectedDetail.id;
  }

  async function handleGenerateCustomUi(notes: string) {
    if (!selectedDetail) return;
    setGeneratingUi(true);
    setError(null);
    try {
      const updated = await generateComponentCustomUi(selectedDetail.id, {
        design_notes: notes,
        model: draft.model === "auto" ? currentModel : draft.model,
      });
      setSelectedDetail(updated);
      setDraft(detailToDraft(updated));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setGeneratingUi(false);
    }
  }

  async function handleRestoreVersion(ver: number) {
    if (!selectedDetail) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await updateDynamicComponent(selectedDetail.id, {
        restore_version: ver,
      });
      setSelectedDetail(updated);
      setDraft(detailToDraft(updated));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleTogglePin(comp: DynamicComponentSummary) {
    try {
      const updated = await updateDynamicComponent(comp.id, {
        is_pinned: !comp.is_pinned,
      });
      if (selectedDetail?.id === comp.id) {
        setSelectedDetail(updated);
      }
      const nextList = components
        .map((c) => (c.id === comp.id ? { ...c, is_pinned: updated.is_pinned } : c))
        .sort((a, b) => Number(b.is_pinned) - Number(a.is_pinned));
      setComponents(nextList);
      onComponentsChanged?.(nextList);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function handleClone(idOrTemplateId: string) {
    setLoading(true);
    setError(null);
    try {
      const cloned = await cloneDynamicComponent(idOrTemplateId);
      const lib = await fetchDynamicComponents();
      setComponents(lib.components);
      onComponentsChanged?.(lib.components);
      setSelectedDetail(cloned);
      setRuns([]);
      setDraft(detailToDraft(cloned));
      setPosture("use");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  async function handleExportJson(comp: DynamicComponentSummary) {
    try {
      const recipe = await exportDynamicComponentRecipe(comp.id);
      const blob = new Blob([JSON.stringify(recipe, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${comp.slug || "composant"}.clair-component.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function handleImportJson(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setLoading(true);
    setError(null);
    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const imported = await importDynamicComponentRecipe(parsed);
      const lib = await fetchDynamicComponents();
      setComponents(lib.components);
      onComponentsChanged?.(lib.components);
      setSelectedDetail(imported);
      setRuns([]);
      setDraft(detailToDraft(imported));
      setPosture("use");
    } catch (err) {
      setError(`Import JSON invalide : ${errorMessage(err)}`);
    } finally {
      setLoading(false);
    }
  }

  function handleDelete(comp: DynamicComponentSummary) {
    setConfirmSpec({
      mode: "confirm",
      title: "Supprimer le composant",
      description: `Supprimer définitivement le composant « ${comp.name} » et son historique ?`,
      confirmLabel: "Supprimer le composant",
      cancelLabel: "Conserver le composant",
      danger: true,
      onConfirm: async () => {
        try {
          await deleteDynamicComponent(comp.id);
          const nextList = components.filter((c) => c.id !== comp.id);
          setComponents(nextList);
          onComponentsChanged?.(nextList);
          if (selectedDetail?.id === comp.id) {
            setSelectedDetail(null);
            setPosture("library");
          }
        } catch (err) {
          setError(errorMessage(err));
        }
      },
    });
  }

  // Build live preview object during Split-Screen design
  const previewDetail: DynamicComponentDetail = useMemo(
    () => ({
      id: selectedDetail?.id ?? "",
      slug: selectedDetail?.slug ?? "apercu",
      name: draft.name || "Nouveau composant",
      tagline: draft.tagline,
      description: draft.description,
      category: draft.category,
      icon: draft.icon,
      accent_tone: draft.accent_tone,
      mission: draft.mission,
      system_prompt: draft.system_prompt,
      model: draft.model,
      creativity: draft.creativity,
      render_mode: draft.render_mode,
      is_pinned: selectedDetail?.is_pinned ?? false,
      is_reusable_card: draft.is_reusable_card,
      is_shared_template: draft.is_shared_template,
      version_number: selectedDetail?.version_number ?? 1,
      inputs_count: draft.manifest.input_bricks.length,
      capabilities: draft.manifest.capability_bricks.map((c) => c.id),
      ui_kinds: draft.manifest.ui_bricks.map((u) => u.kind),
      chat_enabled: draft.manifest.chat_config.enabled,
      state_enabled: draft.manifest.state_config.enabled,
      manifest: draft.manifest,
      custom_html: selectedDetail?.custom_html ?? "",
      canvas_files: selectedDetail?.canvas_files ?? [],
      user_state_json: selectedDetail?.user_state_json ?? {},
      versions_history: selectedDetail?.versions_history ?? [],
    }),
    [draft, selectedDetail],
  );

  return (
    <div
      className={`${styles.backdrop} ${isFullscreen ? styles.backdropFullscreen : ""}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="dynamic-components-modal-title"
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
      onKeyDown={(ev) => {
        if (ev.key === "Escape" && !headerModelModalOpen) onClose();
      }}
    >
      <div
        className={`${styles.modal} ${isFullscreen ? styles.modalFullscreen : ""}`}
        onClick={(ev) => ev.stopPropagation()}
      >
        <header className={styles.header}>
          <div className={styles.headerLeft}>
            {posture !== "library" && (
              <button
                type="button"
                className={styles.btn}
                onClick={() => setPosture("library")}
              >
                <ArrowLeft size={15} />
                <span>Bibliothèque</span>
              </button>
            )}
            <div className={styles.headerIcon}>
              {posture !== "library" && draft.manifest.design_config?.custom_logo_svg ? (
                <ComponentCustomLogo
                  svg={draft.manifest.design_config.custom_logo_svg}
                  size={38}
                  fallback={<ComponentIcon icon={draft.icon} size={19} />}
                />
              ) : (
                <ComponentIcon
                  icon={posture === "library" ? "puzzle" : draft.icon}
                  size={19}
                />
              )}
            </div>
            <div style={{ minWidth: 0 }}>
              <h2 id="dynamic-components-modal-title" className={styles.headerTitle}>
                {posture === "library"
                  ? "Mes Composants Dynamiques"
                  : draft.name || "Nouveau composant"}
              </h2>
              <p className={styles.headerSub}>
                {posture === "library"
                  ? "Créez vos propres outils IA réutilisables (Briques Lego ou Mode Wizard) connectés à tout monClair."
                  : posture === "use"
                    ? draft.tagline || draft.mission || "Mode Utilisation"
                    : "Atelier Split-Screen · Wizard & Briques à gauche, Aperçu interactif à droite"}
              </p>
            </div>
          </div>

          <div className={styles.headerActions}>
            {models.length > 0 && (
              <div className="model-select-wrap">
                <button
                  type="button"
                  className="model-selector-btn"
                  onClick={() => setHeaderModelModalOpen(true)}
                  title="Changer de modèle IA (voir tous les modèles, favoris, prix, contexte, vision)"
                  aria-label="Changer de modèle IA"
                >
                  <span className="model-indicator" />
                  {selectedExecModel && isFavorite(selectedExecModel) && (
                    <span className="model-topbar-pill favorite" title="Modèle favori">
                      <Star size={11} fill="currentColor" />
                    </span>
                  )}
                  <span className="model-current-name">
                    {headerModelInfo?.name || selectedExecModel || "Modèle IA"}
                  </span>
                  {headerModelInfo?.vision && (
                    <span className="model-topbar-pill vision">
                      <Eye size={11} />
                      <span>Vision</span>
                    </span>
                  )}
                  {headerModelPriceTag && (
                    <span
                      className={`model-topbar-pill price ${
                        headerModelPriceTag === "Gratuit" ? "is-free" : ""
                      }`}
                    >
                      {headerModelPriceTag}
                    </span>
                  )}
                  <ChevronDown size={14} className="model-chevron" />
                </button>
              </div>
            )}

            {posture !== "library" && selectedDetail && (
              <>
                <div className={styles.segmented} role="group" aria-label="Posture du composant">
                  <button
                    type="button"
                    className={`${styles.segBtn} ${posture === "use" ? styles.segBtnActive : ""}`}
                    onClick={() => setPosture("use")}
                  >
                    <Play size={13} />
                    <span>Utiliser</span>
                  </button>
                  <button
                    type="button"
                    className={`${styles.segBtn} ${posture === "design" ? styles.segBtnActive : ""}`}
                    onClick={() => setPosture("design")}
                  >
                    <Pencil size={13} />
                    <span>Concevoir / Briques</span>
                  </button>
                </div>

                <button
                  type="button"
                  className={`${styles.btn} ${selectedDetail.is_pinned ? styles.btnPrimary : ""}`}
                  onClick={() => void handleTogglePin(selectedDetail)}
                  title="Épingler comme outil direct dans la Boîte à outils"
                >
                  <Pin size={14} />
                  <span>{selectedDetail.is_pinned ? "Épinglé" : "Épingler"}</span>
                </button>
              </>
            )}

            {posture === "library" && (
              <>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnPrimary}`}
                  disabled={isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                  onClick={() => startNewComponent("wizard")}
                >
                  <Wand2 size={14} />
                  <span>Nouveau (Wizard)</span>
                </button>
                <button
                  type="button"
                  className={styles.btn}
                  onClick={() => startNewComponent("bricks")}
                >
                  <Plus size={14} />
                  <span>Nouveau (Briques)</span>
                </button>
                <label className={styles.btn}>
                  <Upload size={14} />
                  <span>Importer .json</span>
                  <input
                    type="file"
                    accept=".json,application/json"
                    style={{ display: "none" }}
                    onChange={(ev) => void handleImportJson(ev)}
                  />
                </label>
              </>
            )}

            <OfflineModeToggle variant="compact" />
            <button
              type="button"
              className={styles.btn}
              aria-label={isFullscreen ? "Réduire en fenêtre" : "Passer en plein écran"}
              title={isFullscreen ? "Réduire en fenêtre" : "Passer en plein écran"}
              onClick={() => setIsFullscreen((prev) => !prev)}
            >
              {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>

            <button
              type="button"
              className={styles.btn}
              aria-label="Fermer Mes Composants"
              onClick={onClose}
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {error && (
          <div
            style={{
              margin: "12px 20px 0",
              padding: "10px 14px",
              borderRadius: 10,
              border: "1px solid rgba(239,68,68,0.45)",
              color: "#ef4444",
              fontSize: 12.5,
            }}
            role="alert"
          >
            {error}
          </div>
        )}

        {loading && posture === "library" ? (
          <div className={styles.body} style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <LoaderCircle size={18} className={styles.spin} />
            <span>Chargement de votre bibliothèque de composants…</span>
          </div>
        ) : posture === "library" ? (
          <div className={styles.body}>
            <div className={styles.libraryToolbar}>
              <div className={styles.filterChips}>
                <button
                  type="button"
                  className={`${styles.chip} ${categoryFilter === "all" ? styles.chipActive : ""}`}
                  onClick={() => setCategoryFilter("all")}
                >
                  Tous ({components.length})
                </button>
                {COMPONENT_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    className={`${styles.chip} ${categoryFilter === cat.id ? styles.chipActive : ""}`}
                    onClick={() => setCategoryFilter(cat.id)}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
              <input
                type="search"
                className={styles.input}
                style={{ maxWidth: 270 }}
                placeholder="Rechercher un composant…"
                value={searchQuery}
                onChange={(ev) => setSearchQuery(ev.target.value)}
              />
            </div>

            <h3 className={styles.sectionHeading}>
              Ma Bibliothèque ({filteredComponents.length})
            </h3>
            {filteredComponents.length === 0 ? (
              <div className={styles.legoSection} style={{ marginBottom: 24 }}>
                <strong>Aucun composant enregistré dans cette vue.</strong>
                <p style={{ margin: 0, fontSize: 13, color: "var(--ink-muted)" }}>
                  Lancez le <strong>Mode Wizard</strong> pour créer un outil sur-mesure en 30 secondes, assemblez vos propres <strong>Briques Lego</strong>, ou clonez un modèle ci-dessous.
                </p>
              </div>
            ) : (
              <div className={styles.cardsGrid}>
                {filteredComponents.map((comp) => {
                  const cardAccent =
                    comp.design_config?.accent_color &&
                    /^#[0-9a-fA-F]{6}$/.test(comp.design_config.accent_color)
                      ? comp.design_config.accent_color
                      : undefined;
                  return (
                  <article
                    key={comp.id}
                    className={styles.compCard}
                    style={
                      cardAccent
                        ? { borderTop: `3px solid ${cardAccent}` }
                        : undefined
                    }
                  >
                    <div>
                      <div className={styles.compCardTop}>
                        <div style={{ display: "flex", gap: 10, minWidth: 0 }}>
                          <span className={styles.compIconWrap}>
                            <ComponentCustomLogo
                              svg={comp.design_config?.custom_logo_svg}
                              size={36}
                              fallback={<ComponentIcon icon={comp.icon} size={18} />}
                            />
                          </span>
                          <div style={{ minWidth: 0 }}>
                            <h4 className={styles.compName}>{comp.name}</h4>
                            <p className={styles.compTagline}>
                              {comp.tagline || comp.mission || "Composant dynamique"}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`${styles.btn} ${comp.is_pinned ? styles.btnPrimary : ""}`}
                          style={{ minHeight: 30, padding: "4px 8px" }}
                          title={
                            comp.is_pinned
                              ? "Retirer de la Boîte à outils"
                              : "Épingler dans la Boîte à outils"
                          }
                          aria-label={`Épingler ${comp.name}`}
                          onClick={() => void handleTogglePin(comp)}
                        >
                          <Pin size={13} />
                        </button>
                      </div>

                      <div className={styles.pillRow} style={{ marginTop: 10 }}>
                        <span className={styles.pill}>v{comp.version_number}</span>
                        <span className={styles.pill}>{comp.inputs_count} entrée(s)</span>
                        {comp.chat_enabled && <span className={styles.pill}>Tchat</span>}
                        {comp.state_enabled && <span className={styles.pill}>Mémoire</span>}
                        {comp.is_reusable_card && <span className={styles.pill}>Sous-carte</span>}
                        {comp.render_mode === "custom_html" && (
                          <span className={styles.pill}>UI HTML</span>
                        )}
                      </div>
                    </div>

                    <div className={styles.cardFooter}>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          className={`${styles.btn} ${styles.btnPrimary}`}
                          onClick={() => void openExistingComponent(comp.id, "use")}
                        >
                          <Play size={13} />
                          <span>Ouvrir</span>
                        </button>
                        <button
                          type="button"
                          className={styles.btn}
                          onClick={() => void openExistingComponent(comp.id, "design")}
                          aria-label={`Modifier ${comp.name}`}
                        >
                          <Pencil size={13} />
                        </button>
                      </div>
                      <div style={{ display: "flex", gap: 4 }}>
                        <button
                          type="button"
                          className={styles.btn}
                          style={{ minHeight: 32, padding: "4px 8px" }}
                          title="Dupliquer"
                          aria-label={`Dupliquer ${comp.name}`}
                          onClick={() => void handleClone(comp.id)}
                        >
                          <Copy size={13} />
                        </button>
                        <button
                          type="button"
                          className={styles.btn}
                          style={{ minHeight: 32, padding: "4px 8px" }}
                          title="Exporter la recette .json"
                          aria-label={`Exporter ${comp.name}`}
                          onClick={() => void handleExportJson(comp)}
                        >
                          <Download size={13} />
                        </button>
                        <button
                          type="button"
                          className={`${styles.btn} ${styles.btnDanger}`}
                          style={{ minHeight: 32, padding: "4px 8px" }}
                          title="Supprimer"
                          aria-label={`Supprimer ${comp.name}`}
                          onClick={() => void handleDelete(comp)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  </article>
                  );
                })}
              </div>
            )}

            <h3 className={styles.sectionHeading}>
              Galerie de Modèles Prêts à Cloner ({starterTemplates.length + sharedTemplates.length})
            </h3>
            <div className={styles.cardsGrid}>
              {starterTemplates.map((tpl) => (
                <article key={tpl.template_id} className={styles.compCard}>
                  <div>
                    <div className={styles.compCardTop}>
                      <div style={{ display: "flex", gap: 10 }}>
                        <span className={styles.compIconWrap}>
                          <ComponentIcon icon={tpl.icon} size={18} />
                        </span>
                        <div>
                          <h4 className={styles.compName}>{tpl.name}</h4>
                          <p className={styles.compTagline}>{tpl.tagline}</p>
                        </div>
                      </div>
                    </div>
                    <div className={styles.pillRow} style={{ marginTop: 10 }}>
                      <span className={styles.pill}>Modèle officiel</span>
                      {tpl.is_reusable_card && <span className={styles.pill}>Sous-carte</span>}
                    </div>
                  </div>
                  <div className={styles.cardFooter}>
                    <span style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                      100 % personnalisable
                    </span>
                    <button
                      type="button"
                      className={styles.btn}
                      onClick={() => void handleClone(tpl.template_id)}
                    >
                      <Plus size={13} />
                      <span>Ajouter à ma bibliothèque</span>
                    </button>
                  </div>
                </article>
              ))}

              {sharedTemplates.map((sh) => (
                <article key={sh.id} className={styles.compCard}>
                  <div>
                    <div className={styles.compCardTop}>
                      <div style={{ display: "flex", gap: 10 }}>
                        <span className={styles.compIconWrap}>
                          <ComponentIcon icon={sh.icon} size={18} />
                        </span>
                        <div>
                          <h4 className={styles.compName}>{sh.name}</h4>
                          <p className={styles.compTagline}>{sh.tagline}</p>
                        </div>
                      </div>
                    </div>
                    <div className={styles.pillRow} style={{ marginTop: 10 }}>
                      <span className={styles.pill}>Partagé par {sh.owner_username}</span>
                    </div>
                  </div>
                  <div className={styles.cardFooter}>
                    <span style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                      Recette isolée
                    </span>
                    <button
                      type="button"
                      className={styles.btn}
                      onClick={() => void handleClone(sh.id)}
                    >
                      <Copy size={13} />
                      <span>Cloner</span>
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </div>
        ) : posture === "use" && selectedDetail ? (
          <div className={styles.body}>
            <DynamicComponentRenderer
              key={selectedDetail.id}
              component={selectedDetail}
              runs={runs}
              conversationId={conversationId}
              currentModel={
                selectedDetail.model === "auto"
                  ? selectedExecModel || currentModel
                  : selectedDetail.model
              }
              onRunRecorded={(newRun, nextState) => {
                setRuns((prev) => [newRun, ...prev.filter((r) => r.id !== newRun.id)]);
                setSelectedDetail((prev) =>
                  prev ? { ...prev, user_state_json: nextState } : prev,
                );
              }}
              onRunDeleted={(rid) =>
                setRuns((prev) => prev.filter((r) => r.id !== rid))
              }
              onArtifactUpdated={(updatedDetail) => {
                setSelectedDetail(updatedDetail);
                setDraft(detailToDraft(updatedDetail));
              }}
              onBridgeCreated={(res) => onOpenBridgedResource?.(res)}
            />
          </div>
        ) : (
          <div
            className={`${styles.splitWorkspace} ${
              builderCollapsed ? styles.splitWorkspaceCollapsed : ""
            }`}
          >
            {!builderCollapsed && (
              <aside className={styles.builderPane}>
                <DynamicComponentBuilder
                  draft={draft}
                  savedComponent={selectedDetail}
                  initialMode={builderMode}
                  initialWizardPrompt={initialPrompt}
                  reusableComponents={reusableComponents}
                  models={models}
                  currentModel={selectedExecModel || currentModel}
                  onRefreshModels={onRefreshModels}
                  saving={saving}
                  generatingUi={generatingUi}
                  onChange={setDraft}
                  onSave={handleSaveDraft}
                  onGenerateCustomUi={async (notes) => {
                    if (isOffline) {
                      setError(OFFLINE_DISABLED_REASON);
                      return;
                    }
                    await handleGenerateCustomUi(notes);
                  }}
                  onRestoreVersion={handleRestoreVersion}
                />
              </aside>
            )}
            <main className={styles.previewPane}>
              <div className={styles.previewToolbar}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <button
                    type="button"
                    className={styles.btn}
                    style={{ minHeight: 32, padding: "4px 10px" }}
                    onClick={() => setBuilderCollapsed((prev) => !prev)}
                    aria-label={
                      builderCollapsed
                        ? "Afficher le panneau d'édition"
                        : "Masquer le panneau d'édition"
                    }
                  >
                    {builderCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
                    <span>{builderCollapsed ? "Afficher les briques" : "Agrandir l'aperçu"}</span>
                  </button>
                  <span className={styles.sectionHeading} style={{ margin: 0 }}>
                    Aperçu Interactif en Direct
                  </span>
                </div>
                {!selectedDetail && (
                  <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                    Cliquez sur « Créer le composant » à gauche (ou validez le Wizard) pour activer l&apos;exécution réelle.
                  </span>
                )}
              </div>
              <DynamicComponentRenderer
                key={`${selectedDetail?.id ?? "draft"}-${draft.manifest.input_bricks.length}`}
                component={previewDetail}
                manifestOverride={draft.manifest}
                runs={runs}
                conversationId={conversationId}
                currentModel={
                  draft.model === "auto"
                    ? selectedExecModel || currentModel
                    : draft.model
                }
                compactPreview={false}
                onEnsureSavedBeforeExecute={ensureSavedBeforePreviewExecute}
                onRunRecorded={(newRun, nextState) => {
                  setRuns((prev) => [newRun, ...prev.filter((r) => r.id !== newRun.id)]);
                  setSelectedDetail((prev) =>
                    prev ? { ...prev, user_state_json: nextState } : prev,
                  );
                }}
                onRunDeleted={(rid) =>
                  setRuns((prev) => prev.filter((r) => r.id !== rid))
                }
                onBridgeCreated={(res) => onOpenBridgedResource?.(res)}
              />
            </main>
          </div>
        )}
      </div>

      {headerModelModalOpen && (
        <ModelModal
          currentModel={selectedExecModel}
          models={models}
          onSelectModel={(id) => {
            setSelectedExecModel(id);
            setHeaderModelModalOpen(false);
          }}
          onClose={() => setHeaderModelModalOpen(false)}
          onRefreshModels={onRefreshModels}
        />
      )}
      <BrainInlineDialog spec={confirmSpec} onClose={() => setConfirmSpec(null)} />
    </div>
  );
}
