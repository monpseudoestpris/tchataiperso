"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Clock,
  Coins,
  Eye,
  ImagePlus,
  Layers,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  WandSparkles,
  X,
} from "lucide-react";
import type { ImageModel } from "@/lib/api";
import {
  beginCatalogRefresh,
  completeCatalogRefresh,
  formatModelReleaseDate,
  getLastRefreshOutcome,
  hasPendingCatalogRefresh,
  type RefreshReconcileOutcome,
  useModelCatalogTracker,
} from "@/lib/model-catalog-diff";
import { useModelFavorites } from "@/lib/model-favorites";
import {
  getEffectiveModelProfile,
  ModelProfileCardSection,
  modelProfileMatchesQuery,
  triggerBackgroundModelEnrichment,
} from "./model-profile-card-section";
import updateStyles from "./model-modal-updates.module.css";

type ImageModelModalProps = {
  currentModel: string;
  models: ImageModel[];
  onSelectModel: (modelId: string) => void;
  onClose: () => void;
  onRefreshModels?: () => Promise<void>;
};

type SortOption = "recommended" | "created_desc" | "name_asc";

type RefreshFeedback =
  | { kind: "outcome"; outcome: RefreshReconcileOutcome; previousSort: SortOption }
  | { kind: "error"; message: string };

const IMAGE_PROVIDERS = [
  { id: "all", label: "Tous" },
  { id: "favorites", label: "Favoris" },
  { id: "new", label: "Nouveaux" },
  { id: "editing", label: "Édition (Ideogram)" },
  { id: "top", label: "Top Collection" },
  { id: "ideogram", label: "Ideogram" },
  { id: "google", label: "Google" },
  { id: "openai", label: "OpenAI" },
  { id: "bytedance", label: "ByteDance" },
  { id: "black-forest-labs", label: "FLUX / BFL" },
  { id: "recraft", label: "Recraft" },
  { id: "other", label: "Autres" },
];

function providerColor(id: string): string {
  const p = id.split("/")[0].toLowerCase();
  switch (p) {
    case "google":
      return "#2563eb";
    case "openai":
      return "#10a37f";
    case "bytedance-seed":
    case "bytedance":
      return "#0284c7";
    case "black-forest-labs":
      return "#7c3aed";
    case "recraft":
      return "#ea580c";
    case "ideogram":
      return "#db2777";
    case "meta":
      return "#0284c7";
    case "tencent":
      return "#059669";
    case "krea":
      return "#d97706";
    default:
      return "#64748b";
  }
}

export function ImageModelModal({
  currentModel,
  models,
  onSelectModel,
  onClose,
  onRefreshModels,
}: ImageModelModalProps) {
  const { favoritesSet, isFavorite, toggleFavorite } = useModelFavorites("image");
  const { referenceNowMs, newModelIdsSet, recentModelIdsSet, isNewModel, isRecentModel } =
    useModelCatalogTracker("image", models);
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState<string>("all");
  const [sort, setSort] = useState<SortOption>("recommended");
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshFeedback, setRefreshFeedback] = useState<RefreshFeedback | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);
  const latestModelsRef = useRef<ImageModel[]>(models);

  useEffect(() => {
    latestModelsRef.current = models;
  }, [models]);

  useEffect(() => {
    if (typeof window !== "undefined" && window.matchMedia?.("(pointer: fine)").matches) {
      searchInputRef.current?.focus();
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const hasNewCatalogItems = newModelIdsSet.size > 0;
  const newTabTargetSet = hasNewCatalogItems ? newModelIdsSet : recentModelIdsSet;

  async function handleRefresh() {
    if (!onRefreshModels || isRefreshing) return;
    const prevSort = sort;
    const startedAt = Date.now();
    beginCatalogRefresh(models, "image");
    setIsRefreshing(true);
    setRefreshFeedback(null);
    try {
      await onRefreshModels();
      let outcome = getLastRefreshOutcome("image");
      if (!outcome || outcome.completedAt < startedAt) {
        if (hasPendingCatalogRefresh("image")) {
          outcome = completeCatalogRefresh(latestModelsRef.current, "image");
        }
      }
      if (outcome) {
        setRefreshFeedback({ kind: "outcome", outcome, previousSort: prevSort });
        if (outcome.activeNewIds.length > 0) {
          setQuery("");
          setActiveTab("new");
          setSort("created_desc");
          void triggerBackgroundModelEnrichment(outcome.addedNowIds, "image", 2);
        } else if (outcome.recentIds.length > 0) {
          setQuery("");
          if (activeTab !== "new") setActiveTab("all");
          setSort("created_desc");
        }
        listContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Impossible d'actualiser la liste des modèles d'image.";
      setRefreshFeedback({ kind: "error", message: msg });
    } finally {
      setIsRefreshing(false);
    }
  }

  const filteredModels = useMemo(() => {
    const q = query.trim().toLowerCase();

    return models.filter(item => {
      // Tab filter
      if (activeTab === "favorites" && !favoritesSet.has(item.id)) return false;
      if (activeTab === "new" && !newTabTargetSet.has(item.id)) return false;
      if (activeTab === "editing" && !item.supports_image_editing) return false;
      if (activeTab === "top" && !item.is_top) return false;
      if (activeTab === "google" && !item.id.toLowerCase().startsWith("google/")) return false;
      if (activeTab === "openai" && !item.id.toLowerCase().startsWith("openai/")) return false;
      if (
        activeTab === "bytedance" &&
        !item.id.toLowerCase().startsWith("bytedance")
      ) {
        return false;
      }
      if (
        activeTab === "black-forest-labs" &&
        !item.id.toLowerCase().startsWith("black-forest-labs")
      ) {
        return false;
      }
      if (activeTab === "recraft" && !item.id.toLowerCase().startsWith("recraft")) return false;
      if (activeTab === "ideogram" && item.provider !== "ideogram" && !item.id.startsWith("ideogram")) return false;
      if (activeTab === "other") {
        const p = item.id.split("/")[0].toLowerCase();
        if (
          item.provider === "ideogram" ||
          item.id.startsWith("ideogram") ||
          ["google", "openai", "bytedance-seed", "black-forest-labs", "recraft", "ideogram"].includes(p)
        ) {
          return false;
        }
      }

      // Text query filter
      if (q) {
        const idMatch = item.id.toLowerCase().includes(q);
        const nameMatch = item.name.toLowerCase().includes(q);
        const descMatch = (item.description || "").toLowerCase().includes(q);
        const priceMatch = (item.pricing_text || "").toLowerCase().includes(q);
        const profileMatch = modelProfileMatchesQuery(
          getEffectiveModelProfile(item, "image"),
          q,
        );
        if (!idMatch && !nameMatch && !descMatch && !priceMatch && !profileMatch) {
          return false;
        }
      }

      return true;
    });
  }, [models, query, activeTab, favoritesSet, newTabTargetSet]);

  // Sort models: favorites appear at the top except when sorting explicitly by newest releases
  const sortedModels = useMemo(() => {
    const list = [...filteredModels];
    return list.sort((a, b) => {
      if (sort === "created_desc" || activeTab === "new") {
        const aNew = newModelIdsSet.has(a.id);
        const bNew = newModelIdsSet.has(b.id);
        if (aNew && !bNew) return -1;
        if (!aNew && bNew) return 1;

        const aCreated = a.created ?? 0;
        const bCreated = b.created ?? 0;
        if (aCreated !== bCreated) return bCreated - aCreated;

        return a.name.localeCompare(b.name);
      }

      // 1. Favorites always first
      const aFav = favoritesSet.has(a.id);
      const bFav = favoritesSet.has(b.id);
      if (aFav && !bFav) return -1;
      if (!aFav && bFav) return 1;

      // 2. Active model first within its tier
      if (a.id === currentModel) return -1;
      if (b.id === currentModel) return 1;

      const aNew = newModelIdsSet.has(a.id);
      const bNew = newModelIdsSet.has(b.id);
      if (aNew && !bNew) return -1;
      if (!aNew && bNew) return 1;

      // 3. User sort selection
      if (sort === "name_asc") {
        return a.name.localeCompare(b.name);
      }
      const ideogramOrder: Record<string, number> = {
        "ideogram-4-5": -5,
        "ideogram-4": -4,
        "ideogram": -3,
        "ideogram-3": -2,
        "ideogram-3-transparent": -1,
      };
      const aIdeo = ideogramOrder[a.id];
      const bIdeo = ideogramOrder[b.id];
      if (aIdeo !== undefined && bIdeo !== undefined) return aIdeo - bIdeo;
      if (aIdeo !== undefined) return -1;
      if (bIdeo !== undefined) return 1;
      if (a.is_top && !b.is_top) return -1;
      if (!a.is_top && b.is_top) return 1;
      return a.name.localeCompare(b.name);
    });
  }, [filteredModels, sort, activeTab, currentModel, favoritesSet, newModelIdsSet]);

  const activeModelObj = models.find(m => m.id === currentModel) || models[0];

  const visibleProviders = useMemo(
    () =>
      IMAGE_PROVIDERS.filter(
        (p) => p.id !== "new" || newTabTargetSet.size > 0 || activeTab === "new",
      ),
    [newTabTargetSet.size, activeTab],
  );

  return (
    <div
      className="model-modal-overlay image-model-modal-overlay"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Sélection du modèle de génération d'image & vision"
    >
      <div className="model-modal-container image-model-modal-container" onClick={e => e.stopPropagation()}>
        {/* En-tête de la modale */}
        <header className="model-modal-header">
          <div className="model-modal-header-left">
            <div className="model-modal-badge-icon" style={{ background: "linear-gradient(135deg, #ec4899 0%, #8b5cf6 50%, #6366f1 100%)" }}>
              <ImagePlus size={20} />
            </div>
            <div>
              <div className="model-modal-title-row">
                <h2>Sélection du modèle d&apos;image & vision</h2>
                <span className="model-count-pill">{models.length} modèles disponibles</span>
              </div>
              <p>Modèles officiels Ideogram v2, Google Cloud (Vertex AI) &amp; OpenRouter Image API avec tarifs, résolutions et capacités.</p>
            </div>
          </div>
          <div className="model-modal-header-right">
            {onRefreshModels && (
              <button
                type="button"
                className="model-refresh-btn"
                onClick={handleRefresh}
                disabled={isRefreshing}
                aria-label="Actualiser la liste des modèles d'image"
                title="Actualiser les modèles et tarifs en temps réel et afficher les nouveautés"
              >
                <RefreshCw size={14} className={isRefreshing ? "spin-icon" : ""} />
                <span>{isRefreshing ? "Actualisation…" : "Actualiser"}</span>
              </button>
            )}
            <button
              type="button"
              className="model-modal-close"
              onClick={onClose}
              aria-label="Fermer la modale"
            >
              <X size={19} />
            </button>
          </div>
        </header>

        {/* Bandeau de résultat d'actualisation */}
        {refreshFeedback?.kind === "error" && (
          <div className={`${updateStyles.refreshBanner} ${updateStyles.refreshBannerError}`} role="alert">
            <div className={updateStyles.bannerLeft}>
              <span className={updateStyles.bannerIcon}>
                <CircleAlert size={15} />
              </span>
              <span className={updateStyles.bannerText}>{refreshFeedback.message}</span>
            </div>
            <div className={updateStyles.bannerActions}>
              <button
                type="button"
                className={updateStyles.bannerActionBtn}
                onClick={() => void handleRefresh()}
              >
                <RefreshCw size={12} />
                <span>Réessayer</span>
              </button>
              <button
                type="button"
                className={updateStyles.bannerDismissBtn}
                onClick={() => setRefreshFeedback(null)}
                aria-label="Masquer le message d'actualisation"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        )}

        {refreshFeedback?.kind === "outcome" && (() => {
          const { outcome, previousSort } = refreshFeedback;
          const hasNew = outcome.activeNewIds.length > 0;
          const previewList = (
            outcome.addedNowNames.length > 0 ? outcome.addedNowNames : outcome.activeNewNames
          ).slice(0, 3);
          const extraCount = Math.max(0, outcome.activeNewIds.length - previewList.length);

          return (
            <div
              className={`${updateStyles.refreshBanner} ${hasNew ? updateStyles.refreshBannerNew : ""}`}
              role="status"
              aria-live="polite"
            >
              <div className={updateStyles.bannerLeft}>
                <span className={updateStyles.bannerIcon}>
                  {hasNew ? <Sparkles size={15} /> : <CheckCircle2 size={15} />}
                </span>
                <span className={updateStyles.bannerText}>
                  {outcome.status === "found_new" ? (
                    <>
                      <strong>
                        {outcome.addedNowIds.length}{" "}
                        {outcome.addedNowIds.length > 1
                          ? "nouveaux modèles d'image ajoutés"
                          : "nouveau modèle d'image ajouté"}
                      </strong>
                      {previewList.length > 0 && (
                        <span className={updateStyles.bannerPreviewNames}>
                          — {previewList.join(", ")}
                          {extraCount > 0 ? ` (+${extraCount})` : ""}
                        </span>
                      )}
                    </>
                  ) : outcome.status === "found_session_new" ? (
                    <>
                      <strong>
                        Catalogue à jour · {outcome.activeNewIds.length}{" "}
                        {outcome.activeNewIds.length > 1
                          ? "nouveaux modèles détectés récemment"
                          : "nouveau modèle détecté récemment"}
                      </strong>
                      {previewList.length > 0 && (
                        <span className={updateStyles.bannerPreviewNames}>
                          — {previewList.join(", ")}
                          {extraCount > 0 ? ` (+${extraCount})` : ""}
                        </span>
                      )}
                    </>
                  ) : outcome.recentIds.length > 0 ? (
                    <>
                      <strong>Catalogue à jour</strong> — aucun ajout inédit depuis la dernière synchro ; les{" "}
                      <strong>{outcome.recentIds.length} dernières sorties</strong> sont affichées en tête.
                    </>
                  ) : (
                    <>
                      <strong>Catalogue actualisé</strong> ({outcome.totalCount} modèles disponibles) — aucun nouveau modèle détecté.
                    </>
                  )}
                </span>
              </div>
              <div className={updateStyles.bannerActions}>
                {hasNew ? (
                  activeTab === "new" ? (
                    <button
                      type="button"
                      className={updateStyles.bannerActionBtn}
                      onClick={() => {
                        setActiveTab("all");
                        setSort(previousSort);
                      }}
                    >
                      <span>Voir tous ({models.length})</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={updateStyles.bannerActionBtn}
                      onClick={() => {
                        setQuery("");
                        setActiveTab("new");
                      }}
                    >
                      <span>Voir les nouveaux ({outcome.activeNewIds.length})</span>
                    </button>
                  )
                ) : outcome.recentIds.length > 0 && sort === "created_desc" && previousSort !== "created_desc" ? (
                  <button
                    type="button"
                    className={updateStyles.bannerActionBtn}
                    onClick={() => setSort(previousSort)}
                  >
                    <span>Tri habituel</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  className={updateStyles.bannerDismissBtn}
                  onClick={() => setRefreshFeedback(null)}
                  aria-label="Fermer la notification d'actualisation"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          );
        })()}

        {/* Bannière du modèle actif */}
        {activeModelObj && (
          <div className="model-active-banner">
            <div className="model-active-banner-left">
              <span className="model-active-dot" />
              <span>Modèle sélectionné :</span>
              <strong>{activeModelObj.name}</strong>
              <code className="model-id-pill">{activeModelObj.id}</code>
              <button
                type="button"
                className={`model-favorite-toggle-banner ${isFavorite(activeModelObj.id) ? "is-favorite" : ""}`}
                onClick={() => toggleFavorite(activeModelObj.id)}
                title={isFavorite(activeModelObj.id) ? "Retirer ce modèle des favoris" : "Ajouter ce modèle aux favoris"}
                aria-label={isFavorite(activeModelObj.id) ? "Retirer ce modèle des favoris" : "Ajouter ce modèle aux favoris"}
              >
                <Star
                  size={14}
                  fill={isFavorite(activeModelObj.id) ? "#f59e0b" : "none"}
                  color={isFavorite(activeModelObj.id) ? "#f59e0b" : "#94a3b8"}
                />
                <span>{isFavorite(activeModelObj.id) ? "Favori" : "Mettre en favori"}</span>
              </button>
            </div>
            <div className="model-active-banner-right">
              {activeModelObj.supports_image_editing && (
                <span className="model-tag-pill vision" style={{ background: "#f3e8ff", color: "#6d28d9", borderColor: "#ddd6fe" }}>
                  <WandSparkles size={11} />
                  <span>Édition (Ideogram)</span>
                </span>
              )}
              {activeModelObj.is_top && (
                <span className="model-tag-pill vision" style={{ background: "#fef3c7", color: "#b45309", borderColor: "#fde68a" }}>
                  <Sparkles size={11} />
                  <span>Top Collection</span>
                </span>
              )}
              {activeModelObj.pricing_text && (
                <span className="model-tag-pill price">
                  <Coins size={12} />
                  <span>{activeModelObj.pricing_text}</span>
                </span>
              )}
              {activeModelObj.supported_resolutions && activeModelObj.supported_resolutions.length > 0 && (
                <span className="model-tag-pill context">
                  <Layers size={12} />
                  <span>Max : {activeModelObj.supported_resolutions[activeModelObj.supported_resolutions.length - 1]}</span>
                </span>
              )}
            </div>
          </div>
        )}

        {/* Barre d'outils : Recherche et Tri */}
        <div className="model-modal-toolbar">
          <div className="model-search-box">
            <Search size={16} className="model-search-icon" />
            <input
              ref={searchInputRef}
              type="text"
              placeholder="Rechercher par nom (ex: Banana, Sunburst, Flux, Seedream, Recraft, 4K)..."
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="model-search-clear"
                onClick={() => setQuery("")}
                aria-label="Effacer la recherche"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <div className="model-sort-box">
            <label htmlFor="image-model-sort-select">Trier par :</label>
            <div className="model-sort-select-wrap">
              <select
                id="image-model-sort-select"
                value={sort}
                onChange={e => setSort(e.target.value as SortOption)}
              >
                <option value="recommended">Recommandés (Top Collection)</option>
                <option value="created_desc">Plus récents (Nouveautés)</option>
                <option value="name_asc">Nom alphabétique (A-Z)</option>
              </select>
              <ChevronDown size={14} />
            </div>
          </div>
        </div>

        {/* Onglets de filtrage par famille / provider */}
        <div className="model-filter-tabs">
          {visibleProviders.map(provider => {
            const isSelected = activeTab === provider.id;
            const tabLabel =
              provider.id === "favorites"
                ? `Favoris (${favoritesSet.size})`
                : provider.id === "new"
                  ? hasNewCatalogItems
                    ? `Nouveaux (${newModelIdsSet.size})`
                    : `Récents (${recentModelIdsSet.size})`
                  : provider.label;
            const tabIcon =
              provider.id === "favorites" ? <Star size={13} /> :
              provider.id === "new" ? <Sparkles size={13} /> :
              provider.id === "editing" ? <WandSparkles size={13} /> :
              provider.id === "top" ? <Sparkles size={13} /> : null;
            return (
              <button
                key={provider.id}
                type="button"
                className={`model-filter-tab ${isSelected ? "is-active" : ""}`}
                onClick={() => setActiveTab(provider.id)}
              >
                {tabIcon}
                <span>{tabLabel}</span>
              </button>
            );
          })}
        </div>

        {/* Liste des cartes de modèles */}
        <div className="model-modal-list" ref={listContainerRef}>
          {sortedModels.length === 0 ? (
            <div className="model-empty-state">
              <CircleAlert size={36} />
              <h3>Aucun modèle d&apos;image ne correspond à votre recherche</h3>
              <p>Modifiez vos termes de recherche ou choisissez l&apos;onglet « Tous ».</p>
              <button
                type="button"
                className="model-reset-search-btn"
                onClick={() => {
                  setQuery("");
                  setActiveTab("all");
                }}
              >
                Réinitialiser les filtres
              </button>
            </div>
          ) : (
            <div className="model-grid">
              {sortedModels.map(item => {
                const isSelected = item.id === currentModel;
                const isFav = isFavorite(item.id);
                const isNew = isNewModel(item.id);
                const isRecent = isRecentModel(item.id);
                const releaseLabel =
                  isNew || isRecent || sort === "created_desc"
                    ? formatModelReleaseDate(item.created, referenceNowMs)
                    : null;
                const pColor = providerColor(item.id);
                const isGoogleCloud = item.routed_via === "google_cloud" || item.provider === "google";
                const providerLabel =
                  item.provider === "ideogram"
                    ? "Ideogram v2"
                    : isGoogleCloud
                      ? "Google Cloud · Vertex AI"
                      : item.id.split("/")[0].replace("-", " ").toUpperCase();

                return (
                  <div
                    key={item.id}
                    className={`model-card ${isSelected ? "is-selected" : ""} ${isFav ? "is-favorite" : ""} ${isNew && !isSelected ? updateStyles.newCardHighlight : ""}`}
                    onClick={() => {
                      onSelectModel(item.id);
                      onClose();
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={e => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectModel(item.id);
                        onClose();
                      }
                    }}
                  >
                    {/* En-tête de la carte */}
                    <div className="model-card-header">
                      <div className="model-card-title-group">
                        <span
                          className="model-provider-badge"
                          style={{
                            backgroundColor: `${pColor}15`,
                            color: pColor,
                            borderColor: `${pColor}30`,
                          }}
                        >
                          {providerLabel}
                        </span>
                        <h4 className="model-card-name" title={item.name}>
                          {item.name}
                        </h4>
                      </div>
                      <div className="model-card-actions">
                        <button
                          type="button"
                          className={`model-favorite-btn ${isFav ? "is-favorite" : ""}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleFavorite(item.id);
                          }}
                          title={isFav ? "Retirer des favoris" : "Ajouter aux favoris"}
                          aria-label={isFav ? "Retirer des favoris" : "Ajouter aux favoris"}
                        >
                          <Star
                            size={16}
                            fill={isFav ? "#f59e0b" : "none"}
                            color={isFav ? "#f59e0b" : "#94a3b8"}
                          />
                        </button>
                        {isSelected ? (
                          <span className="model-active-badge">
                            <Check size={13} />
                            <span>Actif</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="model-select-action-btn"
                            onClick={e => {
                              e.stopPropagation();
                              onSelectModel(item.id);
                              onClose();
                            }}
                          >
                            Choisir
                          </button>
                        )}
                      </div>
                    </div>

                    {/* ID du modèle & Top badge */}
                    <div className="model-card-id-row">
                      <code className="model-card-id">{item.id}</code>
                      {isNew && (
                        <span className={updateStyles.newBadge} title="Nouveau modèle d'image ajouté au catalogue">
                          <Sparkles size={10} />
                          <span>Nouveau</span>
                        </span>
                      )}
                      {!isNew && isRecent && releaseLabel && (
                        <span className={updateStyles.recentBadge} title="Modèle d'image sorti récemment">
                          <Clock size={10} />
                          <span>{releaseLabel}</span>
                        </span>
                      )}
                      {isFav && (
                        <span
                          className="image-model-top-badge"
                          style={{ fontSize: "10px", padding: "1px 6px", background: "#fef3c7", color: "#b45309", borderColor: "#fde68a" }}
                          title="Modèle dans vos favoris"
                        >
                          <Star size={10} fill="currentColor" />
                          <span>Favori</span>
                        </span>
                      )}
                      {item.is_top && (
                        <span
                          className="image-model-top-badge"
                          style={{ fontSize: "10px", padding: "1px 6px" }}
                          title="Fait partie du Top 12 d'OpenRouter Image Models"
                        >
                          <Sparkles size={10} />
                          <span>Top Collection</span>
                        </span>
                      )}
                      {item.supports_image_editing && (
                        <span
                          className="image-model-edit-badge"
                          title="Prend en charge l'import, la retouche et l'inpainting d'images (Ideogram uniquement)"
                        >
                          <WandSparkles size={10} />
                          <span>Édition</span>
                        </span>
                      )}
                    </div>

                    {/* Spécifications : Tarif, Résolution, Ratios */}
                    <div className="model-card-specs">
                      {item.pricing_text && (
                        <span className="model-spec-badge price" style={{ background: "#ecfdf5", color: "#065f46", borderColor: "#a7f3d0" }} title="Tarif de génération">
                          <Coins size={12} />
                          <strong>{item.pricing_text}</strong>
                        </span>
                      )}
                      {item.supported_resolutions && item.supported_resolutions.length > 0 && (
                        <span className="model-spec-badge context" title="Résolutions supportées">
                          <Layers size={12} />
                          <span>Max : {item.supported_resolutions[item.supported_resolutions.length - 1]}</span>
                        </span>
                      )}
                      {item.supported_aspect_ratios && item.supported_aspect_ratios.length > 0 && (
                        <span className="model-spec-badge vision" title="Formats d'aspect pris en charge">
                          <Eye size={12} />
                          <span>{item.supported_aspect_ratios.length} formats</span>
                        </span>
                      )}
                    </div>

                    {/* Fiche francophone : usages, benchmarks, concurrents & SearXNG */}
                    <ModelProfileCardSection
                      model={item}
                      category="image"
                      onFilterCompetitor={(comp) => {
                        setActiveTab("all");
                        setQuery(comp.split("(")[0]?.trim() || comp);
                      }}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Pied de page */}
        <footer className="model-modal-footer">
          <div className="model-modal-footer-left">
            <span>
              {sortedModels.length} modèle{sortedModels.length > 1 ? "s" : ""} affiché{sortedModels.length > 1 ? "s" : ""}
            </span>
          </div>
          <div className="model-modal-footer-right">
            <button type="button" className="model-footer-close-btn" onClick={onClose}>
              Fermer
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
